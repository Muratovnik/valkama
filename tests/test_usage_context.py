"""How each request splits by what its context holds, and how the split goes on across chunks.

Every transcript here is made up: ids, names and texts are invented, and every count is chosen
so the expected parts follow from the context-composition rules by hand. A rate is
characters times tokens per character (`usage_context.RATES`): a person's text of 1000
characters in a Claude run is 377 tokens.
"""

from __future__ import annotations

import json
import unittest
from collections.abc import Iterable
from dataclasses import dataclass, field
from unittest import mock

from hypothesis import HealthCheck, example, given, settings
from hypothesis import strategies as st

from server.telemetry import liveness, usage_collect
from server.telemetry.usage_collect import steps_of
from server.telemetry.usage_context import (
    INHERITED,
    NO_RECORDS,
    NOT_REREAD,
    PARTIAL_HIT,
    RATES,
    SHRUNK,
    SHRUNK_WITHOUT_EDIT,
    Context,
    PartKey,
    Share,
    Split,
    apportion,
)
from server.telemetry.usage_ledger import TOKEN_COLUMNS, Ledger, request_key
from server.telemetry.usage_prices import request_cost
from server.telemetry.usage_sources import (
    ADVISOR,
    ALL_SKILLS,
    BASE,
    CLASSES,
    COMPACTION,
    LISTING,
    OUTPUT,
    PART_BASE,
    PART_CLASSES,
    REINSERT,
    RESPONSE,
    RESULT,
    SKILL,
    SUMMARY,
    TEXT,
    TOOL,
    UNATTRIBUTED,
    USER,
    Listing,
    Source,
    SourceMemo,
)
from server.telemetry.usage_steps import REPLY, Part, Step
from server.telemetry.usage_targets import CLAUDE, CODEX, Target
from tests.property_settings import use_gate_profile
from tests.usage_fixtures import HOUR, Case

use_gate_profile()

SESSION = "0e0e0e0e-0000-4000-8000-00000000000e"
OTHER = "0f0f0f0f-0000-4000-8000-00000000000f"
STAMP = "2030-03-04T09:00:00.000Z"
MODEL = "claude-opus-5-5"
KINDS = ("input", "cached_read", "cache_write_5m", "cache_write_1h", "output", "reasoning")

OUT: PartKey = (OUTPUT, RESPONSE, RESPONSE, None)
PERSON: PartKey = (USER, TEXT, TEXT, None)
SYSTEM: PartKey = (BASE, "system", PART_BASE, None)
READ: PartKey = (TOOL, "Read", RESULT, None)


def _line(row: dict) -> bytes:
    return json.dumps(row, separators=(",", ":")).encode()


def _usage(
    *, sent: int = 0, read: int = 0, written: int = 0, output: int = 0, **more: object
) -> dict:
    return {
        "input_tokens": sent,
        "cache_read_input_tokens": read,
        "cache_creation_input_tokens": written,
        "cache_creation": {"ephemeral_5m_input_tokens": written, "ephemeral_1h_input_tokens": 0},
        "output_tokens": output,
        **more,
    }


class Lines:
    """A Claude transcript's lines, in the key order the client writes them."""

    def __init__(self, session: str = SESSION) -> None:
        self.lines: list[bytes] = []
        self.session = session
        self._uuid = 0

    def _id(self) -> str:
        self._uuid += 1
        return f"00000000-0000-4000-8000-{self._uuid:012d}"

    def record(
        self, kind: str, message: dict, *, session: str | None = None, **fields: object
    ) -> None:
        self.lines.append(
            _line(
                {
                    "parentUuid": self._id(),
                    "isSidechain": False,
                    "type": kind,
                    "message": message,
                    "uuid": self._id(),
                    "timestamp": STAMP,
                    "sessionId": session or self.session,
                    **fields,
                }
            )
        )

    def attachment(self, attachment: dict) -> None:
        self.lines.append(
            _line(
                {
                    "parentUuid": self._id(),
                    "isSidechain": False,
                    "attachment": attachment,
                    "type": "attachment",
                    "uuid": self._id(),
                    "timestamp": STAMP,
                    "sessionId": self.session,
                }
            )
        )

    def prompt(self, chars: int, *, session: str | None = None, **fields: object) -> None:
        self.record("user", {"role": "user", "content": "p" * chars}, session=session, **fields)

    def reply(
        self,
        request: str,
        spent: dict,
        *,
        tools: Iterable[tuple[str, str]] = (),
        session: str | None = None,
    ) -> None:
        blocks = [
            {"type": "tool_use", "id": ident, "name": name, "input": {}} for ident, name in tools
        ]
        self.record(
            "assistant",
            {
                "id": request,
                "role": "assistant",
                "model": MODEL,
                "content": blocks or [{"type": "text", "text": "done"}],
                "stop_reason": "tool_use" if blocks else "end_turn",
                "usage": spent,
            },
            session=session,
        )

    def result(self, ident: str, chars: int) -> None:
        content = [{"type": "tool_result", "tool_use_id": ident, "content": "r" * chars}]
        self.record("user", {"role": "user", "content": content})

    def compaction(self, chars: int) -> None:
        self.lines.append(
            _line(
                {
                    "type": "system",
                    "subtype": "compact_boundary",
                    "timestamp": STAMP,
                    "sessionId": self.session,
                }
            )
        )
        self.record("user", {"role": "user", "content": "s" * chars}, isCompactSummary=True)

    def api_request(self, *edits: str, session: str | None = None) -> None:
        params = {"model": MODEL, "context_management": {"edits": [{"type": e} for e in edits]}}
        self.lines.append(
            _line(
                {
                    "type": "api-request",
                    "sessionId": session or self.session,
                    "id": self._id(),
                    "timestamp": STAMP,
                    "params": params,
                }
            )
        )

    def listing(self, skills: dict[str, int], *, initial: bool = True) -> None:
        content = "".join(
            f"- {name}: {'d' * (chars - len(name) - 5)}\n" for name, chars in skills.items()
        )
        self.attachment(
            {
                "type": "skill_listing",
                "content": content,
                "skillCount": len(skills),
                "isInitial": initial,
                "names": list(skills),
            }
        )


def _read(
    lines: Iterable[bytes],
    client: str = CLAUDE,
    *,
    seen: Iterable[str] = (),
) -> tuple[Ledger, Context]:
    """Lines through the step parser, the context and a ledger, as the collector feeds them."""

    joins = SourceMemo()
    steps = steps_of(list(lines), Target(SESSION, "", client, "C:/x/main.jsonl"), {}, joins)
    context = Context(None, client)
    context.inherited = joins.inherited
    counted = {request_key(request) for request in seen}
    ledger = Ledger(
        [], {}, liveness.Coverage([]), counted.__contains__, lambda _at: (None, None), context
    )
    for step in steps:
        context.see(step)
        ledger.count(step)
    context.flush()
    return ledger, context


def _parts(ledger: Ledger) -> dict[PartKey, Share]:
    """Every row's parts, added up."""

    total: dict[PartKey, Share] = {}
    for row in [*ledger.closed, *ledger.rows]:
        for key, share in row.parts.items():
            into = total.setdefault(key, Share())
            for kind, count in share.tokens.items():
                into.tokens[kind] = into.tokens.get(kind, 0) + count
            if share.micros is not None:
                into.micros = (into.micros or 0) + share.micros
            into.estimated += share.estimated
            into.calls += share.calls
            into.chars += share.chars
            into.appended += share.appended
    return total


def _notes(ledger: Ledger) -> dict[str, int]:
    total: dict[str, int] = {}
    for row in [*ledger.closed, *ledger.rows]:
        for note, count in row.notes.items():
            total[note] = total.get(note, 0) + count
    return total


def _live(context: Context) -> dict[tuple, float]:
    return {key: round(tokens, 3) for key, (tokens, _estimated) in context.live.items()}


def _base_run() -> Lines:
    """A run's first request, 1000 characters of a person's text and no request shape, then a
    full cache hit with one Read result in its gap.

    Request 1 reads 5000 tokens of context: the text is 377 of them by its rate, and what it
    leaves is the client's own base. Request 2 grows by 5900 - 5000 - 100 = 800, the Read
    result's alone, and writes it with the previous response's 100.
    """

    run = Lines()
    run.prompt(1000, origin={"kind": "human"})
    run.reply("msg_1", _usage(sent=3, written=4997, output=100), tools=[("t1", "Read")])
    run.result("t1", 2000)
    run.reply("msg_2", _usage(read=5000, written=900, output=50))
    return run


class RequestSplitTests(unittest.TestCase):
    def test_a_full_hit_reads_what_was_live_and_writes_what_is_new(self) -> None:
        ledger, _context = _read(_base_run().lines)
        parts = _parts(ledger)

        self.assertEqual({"cache_write_5m": 377, "cached_read": 377}, parts[PERSON].tokens)
        self.assertEqual(
            {"input": 3, "cache_write_5m": 4620, "cached_read": 4623}, parts[SYSTEM].tokens
        )
        # One source in a gap takes the whole growth, measured.
        self.assertEqual({"cache_write_5m": 800}, parts[READ].tokens)
        self.assertEqual(
            (0, 1, 2000, 800),
            (parts[READ].estimated, parts[READ].calls, parts[READ].chars, parts[READ].appended),
        )
        self.assertEqual({"output": 150, "cache_write_5m": 100}, parts[OUT].tokens)
        self.assertEqual(0, parts[OUT].estimated)
        # The base split by characters is an estimate, and its reads keep that basis.
        self.assertEqual(4623 + 4623, parts[SYSTEM].estimated)
        self.assertEqual({}, _notes(ledger))

    def test_a_miss_writes_the_earlier_context_again_as_an_estimate_and_says_so(self) -> None:
        run = _base_run()
        run.lines[-1] = run.lines[-1].replace(
            b'"cache_read_input_tokens":5000', b'"cache_read_input_tokens":0'
        )
        run.lines[-1] = run.lines[-1].replace(
            b'"cache_creation_input_tokens":900', b'"cache_creation_input_tokens":5900'
        )
        run.lines[-1] = run.lines[-1].replace(
            b'"ephemeral_5m_input_tokens":900', b'"ephemeral_5m_input_tokens":5900'
        )

        ledger, _context = _read(run.lines)
        parts = _parts(ledger)

        self.assertEqual({"cache_write_5m": 377 + 377}, parts[PERSON].tokens)
        self.assertEqual({"input": 3, "cache_write_5m": 4620 + 4623}, parts[SYSTEM].tokens)
        self.assertEqual({"cache_write_5m": 800}, parts[READ].tokens)
        self.assertEqual({"output": 150, "cache_write_5m": 100}, parts[OUT].tokens)
        # The rewritten text is an estimate; the Read result's growth is still measured.
        self.assertEqual(377 + 377, parts[PERSON].estimated)
        self.assertEqual(0, parts[READ].estimated)
        self.assertEqual({PARTIAL_HIT: 1}, _notes(ledger))

    def test_a_compaction_keeps_the_base_and_starts_again_from_its_summary(self) -> None:
        run = _base_run()
        run.compaction(3000)
        run.attachment(
            {
                "type": "invoked_skills",
                "skills": [{"name": "alpha", "path": "x", "content": "b" * 1000}],
            }
        )
        # 3000 characters of summary are 1131 tokens, 1000 of a skill's body 321; the base
        # of 4623 is read from the cache and nothing of the response before is left.
        run.reply("msg_3", _usage(read=4623, written=1452, output=10))

        ledger, context = _read(run.lines)
        parts = _parts(ledger)

        self.assertEqual(4623 + 4623, parts[SYSTEM].tokens["cached_read"])
        self.assertEqual(
            {"cache_write_5m": 1131}, parts[(COMPACTION, SUMMARY, SUMMARY, None)].tokens
        )
        self.assertEqual({"cache_write_5m": 321}, parts[(SKILL, "alpha", REINSERT, None)].tokens)
        self.assertEqual({"output": 160, "cache_write_5m": 100}, parts[OUT].tokens)
        self.assertEqual(
            {
                (BASE, "system", PART_BASE): 4623.0,
                (COMPACTION, SUMMARY, SUMMARY): 1131.0,
                (SKILL, "alpha", REINSERT): 321.0,
            },
            _live(context),
        )

    def _shrunk(self, *edits: str) -> tuple[Ledger, Context]:
        """`_base_run`, then a request whose context is 120 tokens less than the last one
        and its response held, 5900 + 50 - 120, all of it read from the cache."""

        run = _base_run()
        if edits:
            run.api_request(*edits)
        run.reply("msg_3", _usage(read=5830, output=5))
        return _read(run.lines)

    def test_a_shrink_by_clear_thinking_comes_off_the_responses(self) -> None:
        ledger, context = self._shrunk("clear_thinking_20251015")

        live = _live(context)
        self.assertEqual(150 - 120, live[(OUTPUT, RESPONSE, RESPONSE)])
        self.assertEqual(800, live[(TOOL, "Read", RESULT)])
        self.assertEqual(4623, live[(BASE, "system", PART_BASE)])
        self.assertEqual({SHRUNK: 1}, _notes(ledger))

    def test_a_shrink_by_clear_tool_uses_comes_off_the_tool_results(self) -> None:
        ledger, context = self._shrunk("clear_tool_uses_20250919")

        live = _live(context)
        self.assertEqual(680, live[(TOOL, "Read", RESULT)])
        self.assertEqual(150, live[(OUTPUT, RESPONSE, RESPONSE)])
        self.assertEqual(800 - 120, _parts(ledger)[READ].tokens["cached_read"])
        # One tool result gave it all: what is left of it is still measured.
        self.assertEqual(0.0, context.live[(TOOL, "Read", RESULT)][1])
        self.assertEqual({SHRUNK: 1}, _notes(ledger))

    def test_a_shrink_no_edit_names_comes_off_every_source_and_marks_the_request(self) -> None:
        ledger, context = self._shrunk()

        live = _live(context)
        whole = 377 + 4623 + 800 + 150
        for key, before in (
            ((USER, TEXT, TEXT), 377),
            ((BASE, "system", PART_BASE), 4623),
            ((TOOL, "Read", RESULT), 800),
        ):
            self.assertAlmostEqual(before - 120 * before / whole, live[key], places=2)
        # What the shrink took off the Read result is an estimate now.
        self.assertAlmostEqual(120 * 800 / whole, context.live[(TOOL, "Read", RESULT)][1], places=2)
        self.assertEqual({SHRUNK_WITHOUT_EDIT: 1}, _notes(ledger))

    def test_an_advisors_part_is_its_own_and_the_context_is_the_last_iterations(self) -> None:
        run = Lines()
        run.prompt(1000, origin={"kind": "human"})
        run.reply(
            "msg_1",
            _usage(
                sent=20,
                read=2000,
                written=200,
                output=30,
                iterations=[
                    {
                        "type": "message",
                        "input_tokens": 10,
                        "cache_read_input_tokens": 1000,
                        "output_tokens": 10,
                    },
                    {
                        "type": "advisor_message",
                        "model": "claude-fable-5-2",
                        "input_tokens": 900,
                        "output_tokens": 40,
                    },
                    {
                        "type": "message",
                        "input_tokens": 10,
                        "cache_read_input_tokens": 1000,
                        "cache_creation_input_tokens": 200,
                        "output_tokens": 20,
                    },
                ],
            ),
        )

        ledger, context = _read(run.lines)
        parts = _parts(ledger)

        self.assertEqual(
            {"input": 900, "output": 40}, parts[(ADVISOR, "claude-fable-5-2", ADVISOR, None)].tokens
        )
        self.assertEqual(0, parts[(ADVISOR, "claude-fable-5-2", ADVISOR, None)].estimated)
        # The context is the last iteration's 1210 tokens, not the 2220 both read.
        self.assertAlmostEqual(1210, sum(_live(context).values()), places=3)
        executor = {
            kind: sum(p.tokens.get(kind, 0) for k, p in parts.items() if k[0] != ADVISOR)
            for kind in KINDS
        }
        self.assertEqual(
            {
                "input": 20,
                "cached_read": 2000,
                "cache_write_5m": 200,
                "cache_write_1h": 0,
                "output": 30,
                "reasoning": 0,
            },
            executor,
        )

    def test_a_repeated_request_adds_nothing_and_neither_do_the_records_before_it(self) -> None:
        run = Lines()
        run.prompt(1000, origin={"kind": "human"})
        run.reply("msg_1", _usage(sent=3, written=4997, output=100), tools=[("t1", "Read")])
        # A resume writes an earlier request again: its result and its reply.
        run.result("t1", 2000)
        run.reply("msg_old", _usage(read=5000, written=900, output=50))
        run.prompt(400, origin={"kind": "human"})
        run.reply("msg_2", _usage(read=5000, written=251, output=10))

        ledger, _context = _read(run.lines, seen=["msg_old"])
        parts = _parts(ledger)

        self.assertNotIn(READ, parts)
        # 5251 - 5000 - 100: the new text alone, measured.
        self.assertEqual(151, parts[PERSON].appended - 377)
        self.assertEqual(377 + 151, parts[PERSON].tokens["cache_write_5m"])

    def test_a_forks_first_request_leaves_what_it_inherited_unattributed(self) -> None:
        run = Lines()
        run.prompt(5000, session=OTHER, origin={"kind": "human"})
        run.reply("msg_parent", _usage(written=2000, output=100), session=OTHER)
        run.prompt(100, origin={"kind": "human"})
        run.reply("msg_1", _usage(read=19000, written=1000, output=10))

        ledger, _context = _read(run.lines)
        parts = _parts(ledger)

        inherited = parts[(UNATTRIBUTED, INHERITED, None, None)]
        # The text is 37.7 tokens by its rate; the rest came from the session it forked.
        self.assertEqual(
            20000 - 38, sum(inherited.tokens.values()) - inherited.tokens.get("output", 0)
        )
        self.assertEqual(38, sum(parts[PERSON].tokens.values()))
        self.assertNotIn(SYSTEM, parts)

    def test_a_run_read_before_its_context_was_kept_starts_unattributed(self) -> None:
        context = Context(None, CLAUDE, cold=True)
        context.see(Step(0.0, REPLY, sources=(Source(USER, TEXT, TEXT, 1000),)))
        context.request("msg_9", [Part(MODEL, {"cached_read": 9000, "cache_write_5m": 1000}, None)])
        split = Split()
        spent = {"cached_read": 9000, "cache_write_5m": 1000}
        context.charge(split, {}, "msg_9", Part(MODEL, {}, None), spent, None, None)
        context.flush()
        parts = split.settled(spent)

        self.assertEqual(
            10000 - 377, sum(parts[(UNATTRIBUTED, NOT_REREAD, None, None)].tokens.values())
        )
        self.assertEqual(377, sum(parts[PERSON].tokens.values()))

    def test_growth_no_record_explains_is_unattributed(self) -> None:
        run = _base_run()
        run.reply("msg_3", _usage(read=5900, written=250, output=1))

        ledger, _context = _read(run.lines)

        # 6150 - 5900 - 50 = 200 tokens, and no record came between.
        self.assertEqual(
            {"cache_write_5m": 200}, _parts(ledger)[(UNATTRIBUTED, NO_RECORDS, None, None)].tokens
        )

    def test_a_codex_rollout_splits_by_its_own_rates_and_its_summary_takes_the_rest(self) -> None:
        lines: list[bytes] = []

        def row(kind: str, payload: dict) -> None:
            lines.append(_line({"timestamp": STAMP, "type": kind, "payload": payload}))

        def usage(response: str, raw: int, cached: int, output: int) -> None:
            row(
                "token_usage_record",
                {
                    "response_id": response,
                    "usage": {
                        "input_tokens": raw,
                        "cached_input_tokens": cached,
                        "output_tokens": output,
                    },
                },
            )

        row("session_meta", {"id": "thread-1", "base_instructions": {"text": "b" * 2000}})
        row("turn_context", {"model": "gpt-6.1-sol"})
        row(
            "response_item",
            {
                "type": "message",
                "role": "user",
                "content": [{"type": "input_text", "text": "u" * 1000}],
            },
        )
        # At Codex's rate of .226 the instructions are 452 tokens and the text 226.
        usage("resp_1", 678, 0, 50)
        row(
            "response_item",
            {
                "type": "custom_tool_call",
                "call_id": "c1",
                "name": "exec",
                "input": "tools.exec_command({cmd: 'ls'})",
            },
        )
        row(
            "response_item",
            {"type": "custom_tool_call_output", "call_id": "c1", "output": "o" * 1000},
        )
        # 954 - 678 - 50 = 226 tokens, the command's output alone.
        usage("resp_2", 954, 678, 20)
        row(
            "compacted",
            {
                "message": "",
                "replacement_history": [
                    {
                        "type": "message",
                        "role": "user",
                        "content": [{"type": "input_text", "text": "u" * 1000}],
                    }
                ],
            },
        )
        # The base instructions stay; the text kept is 226 tokens at Codex's rate, and the
        # encrypted summary takes what is left of 452 + 1000.
        usage("resp_3", 1452, 452, 5)

        ledger, context = _read(lines, CODEX)
        parts = _parts(ledger)

        exec_part = parts[(TOOL, "exec", RESULT, None)]
        # The compaction kept no command output, so no later request reads it.
        self.assertEqual({"input": 226}, exec_part.tokens)
        self.assertEqual(0, exec_part.estimated)
        self.assertEqual(
            {
                (BASE, "system", PART_BASE): 452.0,
                (USER, TEXT, TEXT): 226.0,
                (COMPACTION, SUMMARY, SUMMARY): 774.0,
            },
            _live(context),
        )
        self.assertEqual(774, parts[(COMPACTION, SUMMARY, SUMMARY, None)].tokens["input"])


class ListingVersionTests(unittest.TestCase):
    def test_a_delta_adds_its_lines_and_names_a_new_version(self) -> None:
        run = Lines()
        run.listing({"alpha": 100, "beta": 300})
        run.prompt(10, origin={"kind": "human"})
        run.reply("msg_1", _usage(written=1000, output=1))
        run.listing({"beta": 100}, initial=False)
        run.reply("msg_2", _usage(read=1001, written=40, output=1))

        ledger, context = _read(run.lines)

        self.assertEqual(
            [(1, {"alpha": 100, "beta": 300}), (2, {"alpha": 100, "beta": 400})], context.versions
        )
        listed = {key[3] for key in _parts(ledger) if key[:3] == (SKILL, ALL_SKILLS, LISTING)}
        self.assertEqual({1, 2}, listed)

    def test_a_full_listing_after_a_compaction_replaces_and_keeps_a_version_that_did_not_change(
        self,
    ) -> None:
        context = Context(None, CLAUDE)

        def listing(skills: dict[str, int], *, delta: bool = False) -> None:
            context.see(
                Step(
                    0.0,
                    REPLY,
                    sources=(
                        Source(SKILL, ALL_SKILLS, LISTING, 1, listing=Listing(skills, delta)),
                    ),
                )
            )

        listing({"alpha": 100, "beta": 300})
        context.see(Step(0.0, REPLY, sources=(Source(COMPACTION, SUMMARY, SUMMARY, 10),)))
        listing({"alpha": 100, "beta": 300})
        listing({"alpha": 50}, delta=True)
        context.see(Step(0.0, REPLY, sources=(Source(COMPACTION, SUMMARY, SUMMARY, 10),)))
        listing({"alpha": 100, "beta": 300})
        # A full listing with no compaction before stays beside the one in context.
        listing({"alpha": 100, "beta": 300})

        self.assertEqual(
            [
                (1, {"alpha": 100, "beta": 300}),
                (2, {"alpha": 150, "beta": 300}),
                (3, {"alpha": 100, "beta": 300}),
            ],
            context.versions,
        )
        self.assertEqual({"alpha": 200, "beta": 600}, context.skills)

    def test_the_listing_in_a_request_body_is_every_listing_record_since_the_compaction(
        self,
    ) -> None:
        """A request body is rebuilt from `api-request` records and their blobs, as the client
        writes them: the messages it keeps of the request before it, then its own."""

        run = Lines()
        listing = {"alpha": 100, "beta": 300}
        run.listing(listing)
        first = json.loads(run.lines[-1])["attachment"]["content"]
        run.lines.append(
            _line(
                {
                    "type": "api-request-blob",
                    "hash": "h1",
                    "message": {
                        "role": "system",
                        "content": [{"type": "text", "text": _wrapped(first)}],
                    },
                }
            )
        )
        run.lines.append(
            _line(
                {
                    "type": "api-request",
                    "sessionId": SESSION,
                    "id": "q1",
                    "base": None,
                    "keep": 0,
                    "tail": ["h1"],
                }
            )
        )
        run.reply("msg_1", _usage(written=1000, output=1))
        run.listing({"beta": 80}, initial=False)
        delta = json.loads(run.lines[-1])["attachment"]["content"]
        run.lines.append(
            _line(
                {
                    "type": "api-request-blob",
                    "hash": "h2",
                    "message": {
                        "role": "system",
                        "content": [{"type": "text", "text": _wrapped(delta)}],
                    },
                }
            )
        )
        run.lines.append(
            _line(
                {
                    "type": "api-request",
                    "sessionId": SESSION,
                    "id": "q2",
                    "base": "q1",
                    "keep": 1,
                    "tail": ["h2"],
                }
            )
        )
        run.reply("msg_2", _usage(read=1001, written=30, output=1))

        _ledger, context = _read(run.lines)

        self.assertEqual(_body_listing(run.lines, "q2"), context.versions[-1][1])


def _wrapped(content: str) -> str:
    return f"<system-reminder>\nThe following skills are available:\n\n{content}</system-reminder>"


def _body_listing(lines: list[bytes], request: str) -> dict[str, int]:
    """Each skill's characters in the listing blocks of a request's rebuilt body."""

    rows = [json.loads(line) for line in lines]
    blobs = {row["hash"]: row["message"] for row in rows if row["type"] == "api-request-blob"}
    requests = {row["id"]: row for row in rows if row["type"] == "api-request"}

    def body(ident: str) -> list[str]:
        found = requests[ident]
        kept = body(found["base"])[: found["keep"]] if found["base"] else []
        return kept + list(found["tail"])

    skills: dict[str, int] = {}
    for blob in body(request):
        for block in blobs[blob]["content"]:
            text = block["text"]
            inner = text[text.index("\n\n") + 2 : text.rindex("</system-reminder>")]
            for entry in inner.splitlines(keepends=True):
                name = entry[2 : entry.index(":")]
                skills[name] = skills.get(name, 0) + len(entry)
    return skills


class EditsTests(unittest.TestCase):
    def test_a_reply_carries_the_edits_its_request_named(self) -> None:
        run = Lines()
        run.api_request("clear_thinking_20251015", "clear_tool_uses_20250919")
        run.reply("msg_1", _usage(written=10, output=1))
        run.api_request("clear_thinking_20251015", session=OTHER)
        run.reply("msg_2", _usage(read=11, output=1))

        steps = steps_of(run.lines, Target(SESSION, "", CLAUDE, "x"), {}, SourceMemo())

        self.assertEqual(
            [("clear_thinking", "clear_tool_uses"), ()], [step.edits for step in steps]
        )


class RatesTests(unittest.TestCase):
    def test_the_rates_stay_within_fifteen_percent_of_the_measured_medians(self) -> None:
        measured = {
            CLAUDE: {
                "shell": 0.426,
                "read": 0.403,
                "edit": 0.421,
                "mcp": 0.507,
                "skill": 0.321,
                "hook": 0.286,
            },
            CODEX: {"shell": 0.226, "mcp": 0.300, "skill": 0.213},
        }
        for client, medians in measured.items():
            for kind, median in medians.items():
                with self.subTest(client=client, kind=kind):
                    self.assertLessEqual(abs(RATES[client][kind] - median), 0.15 * median)


class ApportionTests(unittest.TestCase):
    def test_whole_units_add_up_and_the_largest_remainders_take_the_odd_ones(self) -> None:
        self.assertEqual([0, 3], apportion(3, [377, 4623]))
        self.assertEqual([1, 1, 1], apportion(3, [1, 1, 1]))
        self.assertEqual([-2, -1], apportion(-3, [2, 1]))
        self.assertEqual([0, 5], apportion(5, [0, 1]))


#: Sources a gap can bring, without output: a response's tokens stand for it.
_GAP_CLASSES = sorted(CLASSES - {OUTPUT})
_sources = st.lists(
    st.builds(
        Source,
        st.sampled_from(_GAP_CLASSES),
        st.sampled_from(
            [None, "Read", "Bash", "mcp:desk/open", "system", "tools:builtin", "alpha"]
        ),
        st.sampled_from([None, RESULT, TEXT, SUMMARY, PART_BASE, LISTING]),
        st.integers(0, 40_000),
        st.booleans(),
        st.one_of(
            st.none(),
            st.builds(
                Listing,
                st.dictionaries(
                    st.sampled_from(["alpha", "beta", "gamma"]), st.integers(1, 500), min_size=1
                ),
                st.booleans(),
            ),
        ),
    ),
    max_size=4,
)
_usage_kinds = st.fixed_dictionaries(
    {
        "input": st.integers(0, 5_000),
        "cached_read": st.integers(0, 300_000),
        "cache_write_5m": st.integers(0, 30_000),
        "cache_write_1h": st.integers(0, 5_000),
        "output": st.integers(0, 8_000),
    }
)
_request = st.fixed_dictionaries(
    {
        "model": st.sampled_from([MODEL, "claude-haiku-5-5", "gpt-6.1-sol", "made-up-model"]),
        "tokens": _usage_kinds,
        "records": st.integers(1, 3),
        "advisor": st.booleans(),
        "edits": st.lists(st.sampled_from(["clear_thinking", "clear_tool_uses"]), max_size=2),
        "anonymous": st.booleans(),
        "iterations": st.booleans(),
        "new_row": st.booleans(),
        "check": st.booleans(),
    }
)
_event = st.one_of(
    st.tuples(st.just("gap"), _sources),
    st.tuples(st.just("request"), _request),
    st.tuples(st.just("compaction"), st.integers(0, 9_000)),
    st.tuples(st.just("repeat"), st.just(None)),
    st.tuples(st.just("chunk"), st.just(None)),
)


def _made(tokens: dict[str, int], iterations: bool) -> dict:
    """A request of one record with no advisor, edit or check: only its tokens vary."""

    return {
        "model": MODEL,
        "tokens": tokens,
        "records": 1,
        "advisor": False,
        "edits": [],
        "anonymous": False,
        "iterations": iterations,
        "new_row": False,
        "check": False,
    }


#: A row where each kind's whole tokens and the estimate, rounded apart, once gave a part an
#: estimate past its tokens: the generation finds it only with some modules loaded, as
#: Hypothesis draws constants from the modules it finds loaded.
_ESTIMATE_PAST_TOKENS = [
    (
        "request",
        _made(
            {
                "input": 0,
                "cached_read": 0,
                "cache_write_5m": 392,
                "cache_write_1h": 5000,
                "output": 1024,
            },
            True,
        ),
    ),
    (
        "gap",
        [
            Source(BASE, None, None, 244, False, None),
            Source(BASE, None, None, 1060, False, None),
            Source(BASE, None, RESULT, 202, False, None),
            Source(BASE, None, TEXT, 169, False, None),
        ],
    ),
    (
        "request",
        _made(
            {
                "input": 467,
                "cached_read": 49682,
                "cache_write_5m": 56,
                "cache_write_1h": 1441,
                "output": 0,
            },
            False,
        ),
    ),
]


def _records(request: dict) -> list[dict[str, int]]:
    """A request's records, each with its usage so far: the output grows record by record."""

    whole = request["tokens"]
    count = request["records"]
    records = []
    for index in range(1, count + 1):
        tokens = dict(whole)
        tokens["output"] = whole["output"] * index // count
        tokens["reasoning"] = tokens["output"] // 3
        records.append(tokens)
    return records


class SplitPropertyTests(unittest.TestCase):
    """For any sequence of requests, through compactions, shrinks, replays, advisors and
    chunk boundaries: each row's whole parts add up to the row, kind by kind and in cost, and
    each request's parts, in fractions of a token, add up to the request."""

    @settings(max_examples=200, suppress_health_check=[HealthCheck.too_slow])
    @given(st.sampled_from([CLAUDE, CODEX]), st.lists(_event, max_size=30))
    @example(CODEX, _ESTIMATE_PAST_TOKENS)
    def test_the_parts_of_every_row_and_request_add_up_to_it(
        self, client: str, events: list
    ) -> None:
        context = Context(None, client)
        rows: list[_Row] = []
        number = 0
        last: str | None = None
        for kind, value in events:
            if kind == "gap":
                context.see(Step(0.0, REPLY, sources=tuple(value)))
            elif kind == "compaction":
                context.see(
                    Step(0.0, REPLY, sources=(Source(COMPACTION, SUMMARY, SUMMARY, value),))
                )
            elif kind == "repeat" and last is not None:
                context.replayed()
            elif kind == "chunk":
                context = Context(json.loads(json.dumps(context.state())), client)
            elif kind == "request":
                number += 1
                last = None if value["anonymous"] else f"req_{number}"
                if not rows or value["new_row"]:
                    rows.append(_Row())
                self._charge_request(context, rows[-1], last, value)
            for tokens, _estimated in context.live.values():
                self.assertGreaterEqual(tokens, -1e-6)
        context.flush()
        for row in rows:
            parts = row.split.settled(row.totals)
            for kind in KINDS:
                self.assertEqual(
                    row.totals.get(kind, 0),
                    sum(share.tokens.get(kind, 0) for share in parts.values()),
                    kind,
                )
            micros = [share.micros for share in parts.values() if share.micros is not None]
            if row.micros is None:
                self.assertEqual([], micros)
            else:
                self.assertEqual(row.micros, sum(micros))
            self.assertLessEqual({key[0] for key in parts}, PART_CLASSES)
            for share in parts.values():
                # Estimated tokens are some of the part's own; `reasoning` is part of `output`.
                whole = sum(n for kind, n in share.tokens.items() if kind != "reasoning")
                self.assertLessEqual(share.estimated, whole)

    def _charge_request(
        self, context: Context, row: _Row, request: str | None, value: dict
    ) -> None:
        """One request's records into `row`; with `check`, the request's own fractions of a
        token, read by flushing before and after it, add up to it."""

        model = value["model"]
        records = _records(value)
        before: dict[str, int] = {}
        before_cost: float | None = None
        adviser = {"input": 300, "output": 20}
        advised = Split()
        if value["check"]:
            context.flush()
        held = _float_totals(row.split)
        for index, tokens in enumerate(records):
            sent = (
                tokens["input"]
                + tokens["cached_read"]
                + tokens["cache_write_5m"]
                + tokens["cache_write_1h"]
            )
            last_context = sent // 2 if value["iterations"] else None
            executor = Part(model, tokens, request_cost(model, tokens), context=last_context)
            advisor = Part(
                "claude-fable-5-2", adviser, request_cost("claude-fable-5-2", adviser), True
            )
            spent = [executor, advisor] if value["advisor"] else [executor]
            if index == 0:
                context.request(request, spent, value["edits"])
            delta = {kind: count - before.get(kind, 0) for kind, count in tokens.items()}
            context.charge(row.split, {}, request, executor, delta, executor.cost, before_cost)
            if value["advisor"] and index == 0:
                context.charge(advised, {}, request, advisor, adviser, advisor.cost, None)
            before, before_cost = tokens, executor.cost
        final = records[-1]
        for kind, count in final.items():
            row.totals[kind] = row.totals.get(kind, 0) + count
        cost = request_cost(model, final)
        if cost is not None:
            row.micros = (row.micros or 0) + round(cost * 1_000_000)
        if value["check"]:
            context.flush()
            grown = _float_totals(row.split)
            for kind in KINDS:
                self.assertAlmostEqual(
                    final[kind],
                    grown.get(kind, 0.0) - held.get(kind, 0.0),
                    delta=1e-6 * max(1, final[kind]) + 1e-6,
                    msg=kind,
                )
        if value["advisor"]:
            self.assertEqual(
                {(ADVISOR, "claude-fable-5-2", ADVISOR, None): adviser},
                {key: share.tokens for key, share in advised.settled(adviser).items()},
            )

    @settings(max_examples=60, suppress_health_check=[HealthCheck.too_slow])
    @given(st.lists(st.tuples(_sources, _request, st.booleans()), min_size=1, max_size=12))
    def test_every_rows_parts_add_up_to_its_tokens_through_the_ledger(self, requests: list) -> None:
        """A request's records may land on two rows, when what the work runs under changes
        between them: each row's parts are its own tokens and its own cost in whole
        millionths, as the store keeps it, and the rows' cost is the requests'."""

        context = Context(None, CLAUDE)
        ledger = Ledger(
            [], {}, liveness.Coverage([]), lambda _n: False, lambda _at: (None, None), context
        )
        whole_cost = 0.0
        for index, (sources, value, cut) in enumerate(requests):
            context.see(Step(0.0, REPLY, sources=tuple(sources)))
            records = _records(value)
            for record, tokens in enumerate(records):
                if cut and record == 1:
                    ledger.configure({"effort": f"e{index}"})
                step = Step(
                    float(index),
                    REPLY,
                    request=f"req_{index}",
                    parts=[Part(value["model"], tokens, request_cost(value["model"], tokens))],
                    edits=tuple(value["edits"]),
                )
                ledger.count(step)
            cost = request_cost(value["model"], records[-1])
            whole_cost += cost or 0.0
        context.flush()
        rows = [*ledger.closed, *ledger.rows]
        self.assertTrue(rows)
        for row in rows:
            parts = row.parts
            for kind in KINDS:
                self.assertEqual(
                    row.tokens.get(kind, 0),
                    sum(share.tokens.get(kind, 0) for share in parts.values()),
                )
            if row.cost is not None and parts:
                self.assertEqual(
                    round(row.cost * 1_000_000), sum(share.micros or 0 for share in parts.values())
                )
        self.assertAlmostEqual(whole_cost, sum(row.cost or 0.0 for row in rows), delta=1e-9)


@dataclass
class _Row:
    """A row as the property check keeps it: its split and what its requests added up to."""

    split: Split = field(default_factory=Split)
    totals: dict[str, int] = field(default_factory=dict)
    micros: int | None = None


def _float_totals(split: Split) -> dict[str, float]:
    totals: dict[str, float] = {}
    for spent in split.amounts().values():
        for kind, amount in spent.items():
            totals[kind] = totals.get(kind, 0.0) + amount
    return totals


#: The columns of `usage_context_parts` as `Case.parts` gives them, without the segment's.
PART_COLUMNS = (
    "class",
    "subject",
    "part",
    "listing_version",
    "calls",
    "chars",
    "appended_tokens",
    *TOKEN_COLUMNS.values(),
    "estimated_api_cost_usd",
    "estimated_tokens",
)


class ChunkBoundaryTests(Case):
    """What the reader keeps between two chunks of a transcript, read from the run's row."""

    def _context(self) -> dict:
        return json.loads(self.run_row()["state"])["context"]

    def test_a_result_whose_call_is_in_an_earlier_chunk_keeps_the_tools_name(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.reply(10, tools=(("t1", "Read"),))
        # Every line its own chunk: the call and its result are read in two.
        with mock.patch.object(usage_collect, "CHUNK_BYTES", 1):
            self.read()
            run.result(20, "t1")
            run.end_turn(30)
            self.read()

        live = {tuple(entry[:3]) for entry in self._context()["live"]}
        self.assertIn((TOOL, "Read", RESULT), live)
        self.assertNotIn((TOOL, None, RESULT), live)

    def test_a_run_read_before_its_context_was_kept_goes_on_unattributed(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(10)
        self.read()
        state = json.loads(self.run_row()["state"])
        del state["context"], state["sources"]
        self.conn.execute("UPDATE usage_runs SET state = ?", (json.dumps(state),))
        self.conn.commit()
        run.prompt(100)
        run.end_turn(110)
        self.read()

        live = {tuple(entry[:3]) for entry in self._context()["live"]}
        self.assertIn((UNATTRIBUTED, NOT_REREAD, None), live)
        self.assertNotIn((BASE, "system", PART_BASE), live)

    def _turn_read_in_two_passes(self, *, forget_splits: bool) -> tuple[dict, list[tuple]]:
        """One turn whose row the second pass continues: the tokens the first pass gave
        the row, and the row's parts after the second. With `forget_splits` the memo is as
        a reader before parts were kept left it."""

        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),))
        run.result(20, "t1")
        self.read()
        (first,) = [row for row in self.segments() if row["input_tokens"]]
        spent = {kind: first[column] for kind, column in TOKEN_COLUMNS.items() if first[column]}
        if forget_splits:
            state = json.loads(self.run_row()["state"])
            del state["ledger"]["splits"]
            self.conn.execute("UPDATE usage_runs SET state = ?", (json.dumps(state),))
            self.conn.commit()
        run.reply(30, tools=(("t2", "Read"),))
        run.result(40, "t2")
        run.end_turn(50)
        self.read()
        (row,) = [row for row in self.segments() if row["id"] == first["id"]]
        self.assertGreater(row["input_tokens"] + row["cached_read_tokens"], first["input_tokens"])
        self.assert_parts_add_up()
        return spent, self.parts(first["id"])

    def test_a_row_continued_in_the_next_chunk_keeps_its_earlier_requests_parts(self) -> None:
        _spent, parts = self._turn_read_in_two_passes(forget_splits=False)
        self.assertIn((TOOL, "Bash", RESULT), {part[:3] for part in parts})
        self.assertNotIn(NOT_REREAD, {part[1] for part in parts})

    def test_a_row_a_reader_before_parts_wrote_goes_on_with_its_tokens_not_read_again(
        self,
    ) -> None:
        spent, parts = self._turn_read_in_two_passes(forget_splits=True)
        (unread,) = [part for part in parts if part[:3] == (UNATTRIBUTED, NOT_REREAD, None)]
        columns = dict(zip(PART_COLUMNS, unread, strict=True))
        self.assertEqual(
            spent,
            {kind: columns[column] for kind, column in TOKEN_COLUMNS.items() if columns[column]},
        )


if __name__ == "__main__":
    unittest.main()
