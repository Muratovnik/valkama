"""`valkama hook`: what a client hook records, where it goes when it cannot, and what it prints.

The contract with the client is the strictest one in the product: exit 0 and
print nothing but a notice or a resume note, whatever arrives on stdin and
whatever state the store is in.
The cases that state it run the real entry point in a child process, because
an exit status and a stdout are properties of a process. The rest drive the
modules in-process against throwaway stores.

The expected session states come from the session lifecycle the HTTP ingest
path already implements (`sessions.op_ingest_session_event`) and from the
spool rules of the hook contract: a replay inserts nothing, and an event older
than what the store already knows is history only.
"""

from __future__ import annotations

import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from dataclasses import replace
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import housekeeping, mcp_surface, sessions, store, transcripts
from server.hooks import entry, held_note, ingest, normalize, pairs, spool
from server.planning import service

UID_A = "00000000-0000-4000-8000-00000000000a"
UID_B = "00000000-0000-4000-8000-00000000000b"
UID_C = "00000000-0000-4000-8000-00000000000c"

#: The PreToolUse input Claude Code sent in the identity prototype, trimmed to
#: the fields this transform reads plus the ones it must leave alone.
P1_PRE_TOOL_USE = {
    "session_id": "6f1c2a8e-0000-4000-8000-000000000001",
    "prompt_id": "550e8400-e29b-41d4-a716-446655440000",
    "transcript_path": "D:/transcripts/6f1c.jsonl",
    "cwd": "C:/work",
    "permission_mode": "default",
    "hook_event_name": "PreToolUse",
    "tool_name": "mcp__valkama__claim_work_item",
    "tool_input": {"reference": "переход → готово", "author": "agent", "nested": {"keep": [1, 2]}},
    "tool_use_id": "toolu_01ABC",
    "mcp_server": "valkama",
}


def lifecycle(
    client: str = "claude",
    event: str = "session-start",
    *,
    uid: str = UID_A,
    at: str = "2026-10-31T10:00:00.000Z",
    **payload: object,
) -> normalize.HookEvent:
    payload.setdefault("session_id", "S")
    record = normalize.lifecycle_event(client, event, payload, event_uid=uid, occurred_at=at)
    assert record is not None
    return record


def numbered_uid(round_: int, step: int) -> str:
    """An event's own id in a test that delivers several rounds of events to one store."""

    return f"00000000-0000-4000-8{round_:03x}-{step:012x}"


class StoreCase(unittest.TestCase):
    """A throwaway store at the current schema, and the spool beside it."""

    def setUp(self) -> None:
        self.home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.home.cleanup)
        self.path = os.path.join(self.home.name, "store", "valkama.sqlite3")
        patch = mock.patch.dict(
            os.environ,
            {"VALKAMA_DB": self.path, "HOME": self.home.name, "USERPROFILE": self.home.name},
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.spool = spool.directory(self.path)

    def light(self) -> sqlite3.Connection:
        conn = ingest.open_light(self.path, store.STORE_SCHEMA_VERSION)
        self.addCleanup(conn.close)
        return conn

    def session(self, session_id: str = "S") -> sqlite3.Row | None:
        return self.conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()

    def events(self) -> list[sqlite3.Row]:
        return self.conn.execute("SELECT * FROM execution_events ORDER BY id").fetchall()

    def spool_event(self, record: normalize.HookEvent, reason: str = "busy") -> str:
        return spool.write(
            self.spool,
            record,
            occurred_ns=int(record.occurred_at[17:19]) * 10**9 + 1,
            spooled_at="2026-10-31T11:00:00.000Z",
            reason=reason,
        )


class NormalizeTests(unittest.TestCase):
    def test_a_lifecycle_input_keeps_only_the_allowlisted_fields(self) -> None:
        private = "do-not-store-this"
        record = normalize.lifecycle_event(
            "codex",
            "user-prompt-submit",
            {
                "session_id": "thread-1",
                "turn_id": "turn_9",
                "cwd": "C:/work",
                "model": "gpt-x",
                "permission_mode": "default",
                "hook_event_name": "UserPromptSubmit",
                "prompt": private,
                "tool_input": {"command": private},
                "last_assistant_message": private,
                "x-codex-turn-metadata": {"workspaces": [private]},
            },
            event_uid=UID_A,
            occurred_at="2026-10-31T10:00:00.000Z",
        )
        assert record is not None
        self.assertEqual(("prompt", "UserPromptSubmit"), (record.kind, record.hook_event))
        self.assertEqual(
            ("thread-1", "turn_9", "gpt-x"), (record.session_id, record.turn_id, record.model)
        )
        line = normalize.spool_line(record, spooled_at="2026-10-31T10:00:01.000Z", reason="busy")
        self.assertNotIn(private.encode(), line)

    def test_claude_reports_its_turn_as_the_prompt_id(self) -> None:
        record = lifecycle("claude", "stop", prompt_id="p-1", turn_id="ignored")
        self.assertEqual("p-1", record.turn_id)

    def test_each_kind_keeps_its_own_extra_field(self) -> None:
        self.assertEqual("resume", lifecycle(event="session-start", source="resume").source)
        self.assertEqual("clear", lifecycle(event="session-end", reason="clear").reason)
        stopped = lifecycle(
            event="subagent-stop", agent_id="a1", agent_transcript_path="C:/t/agent.jsonl"
        )
        self.assertEqual("C:/t/agent.jsonl", stopped.agent_transcript_path)
        # A field outside the event's own list is not read even when present.
        self.assertIsNone(lifecycle(event="stop", source="resume", reason="x").source)

    def test_nothing_is_recorded_without_an_attributable_session(self) -> None:
        make = normalize.lifecycle_event
        cases = {
            "no session id": ("claude", "stop", {"cwd": "C:/w"}),
            "blank session id": ("claude", "stop", {"session_id": " \x01 "}),
            "over-long session id": ("claude", "stop", {"session_id": "s" * 129}),
            "codex has no Notification": ("codex", "notification", {"session_id": "S"}),
            "unknown client": ("cursor", "stop", {"session_id": "S"}),
            "input names another hook": (
                "claude",
                "stop",
                {"session_id": "S", "hook_event_name": "SessionEnd"},
            ),
        }
        for name, (client, event, payload) in cases.items():
            with self.subTest(name):
                self.assertIsNone(
                    make(
                        client,
                        event,
                        payload,
                        event_uid=UID_A,
                        occurred_at="2026-10-31T10:00:00.000Z",
                    )
                )

    def test_control_characters_are_dropped_and_extended_paths_normalized(self) -> None:
        record = lifecycle(
            session_id="S\x00\x1b",
            cwd="\\\\?\\C:\\work",
            transcript_path="\\\\?\\UNC\\host\\share\\t.jsonl",
        )
        self.assertEqual("S", record.session_id)
        self.assertEqual("C:\\work", record.cwd)
        self.assertEqual("\\\\host\\share\\t.jsonl", record.transcript_path)

    def test_a_spool_line_reads_back_as_the_same_event(self) -> None:
        record = lifecycle(agent_id="a1", agent_type="Explore", cwd="C:/w", source="startup")
        line = json.loads(
            normalize.spool_line(record, spooled_at="2026-10-31T10:00:01.000Z", reason="busy")
        )
        self.assertEqual((record, "2026-10-31T10:00:01.000Z"), normalize.read_spool_line(line))

    def test_a_stored_line_of_another_shape_is_refused(self) -> None:
        record = lifecycle()
        good = json.loads(
            normalize.spool_line(record, spooled_at="2026-10-31T10:00:01.000Z", reason="busy")
        )
        changes = {
            "unknown version": {"v": 3},
            "unknown key": {"prompt": "x"},
            "kind does not match the hook": {"kind": "session_end"},
            "unknown client": {"client": "cursor"},
            "bad uid": {"event_uid": "1"},
            "bad time": {"occurred_at": "yesterday"},
            "bad spooled_at": {"spooled_at": 5},
            "no reason": {"spool_reason": None},
            "wrong type": {"cwd": 5},
            "empty session": {"session_id": ""},
            "missing field": {"session_id": None},
            # Unhashable values used to reach a dictionary lookup and raise.
            "client is a list": {"client": ["x"]},
            "hook_event is an object": {"hook_event": {}},
            "kind is a list": {"kind": ["turn_end"]},
            "version is a boolean": {"v": True},
            "version is a list": {"v": [1]},
        }
        for name, change in changes.items():
            with self.subTest(name):
                line = {**good, **change}
                if change.get("session_id", "") is None:
                    del line["session_id"]
                self.assertIsNone(normalize.read_spool_line(line))

    def test_parse_input_answers_only_a_json_object(self) -> None:
        self.assertEqual({"a": 1}, normalize.parse_input(b'{"a": 1}'))
        for raw in (b"", b"\xff\xfe", b"[1]", b"not json", b'"text"'):
            with self.subTest(raw=raw):
                self.assertIsNone(normalize.parse_input(raw))


class CallPairTests(unittest.TestCase):
    """What the `PreToolUse` hook records for one call: the `_identity` contract, from the input."""

    def test_the_pair_names_the_call_and_its_session(self) -> None:
        self.assertEqual(
            {"session_id": P1_PRE_TOOL_USE["session_id"], "tool_use_id": "toolu_01ABC"},
            normalize.call_pair(json.loads(json.dumps(P1_PRE_TOOL_USE))),
        )

    def test_inside_a_subagent_the_agent_is_named(self) -> None:
        pair = normalize.call_pair({**P1_PRE_TOOL_USE, "agent_id": "a7", "agent_type": "Explore"})
        assert pair is not None
        self.assertEqual(("a7", "Explore"), (pair["agent_id"], pair["agent_type"]))

    def test_the_call_s_arguments_are_never_read(self) -> None:
        # What the model wrote, an `_identity` included, says nothing about who
        # made the call, and arguments of any shape leave the pair as it is.
        for arguments in ({"_identity": {"session_id": "someone-else"}}, ["x"], None):
            with self.subTest(arguments=arguments):
                pair = normalize.call_pair({**P1_PRE_TOOL_USE, "tool_input": arguments})
                assert pair is not None
                self.assertEqual(P1_PRE_TOOL_USE["session_id"], pair["session_id"])

    def test_malformed_input_gives_no_pair(self) -> None:
        cases = {
            "not an MCP tool": {"tool_name": "Bash"},
            "no tool use id": {"tool_use_id": ""},
            "no session": {"session_id": None},
            "another hook": {"hook_event_name": "PostToolUse"},
        }
        for name, change in cases.items():
            with self.subTest(name):
                self.assertIsNone(normalize.call_pair({**P1_PRE_TOOL_USE, **change}))


class PairFileTests(unittest.TestCase):
    """The pair's file beside the store: written whole, taken once, pruned when nobody came."""

    def setUp(self) -> None:
        self.home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.home.cleanup)
        self.path = os.path.join(self.home.name, "store", "valkama.sqlite3")
        os.makedirs(os.path.dirname(self.path))
        self.folder = pairs.directory(self.path)
        self.addCleanup(setattr, pairs, "_pruned_at", pairs._pruned_at)
        pairs._pruned_at = None

    def take(self, tool_use_id: str, now: float = 1_000_000.0) -> object:
        return pairs.take(self.path, tool_use_id, now=now, monotonic=now)

    def test_a_pair_is_taken_once(self) -> None:
        written = pairs.write(self.path, "toolu_01ABC", b'{"session_id": "S"}')
        self.assertEqual(os.path.join(self.folder, "toolu_01ABC.json"), written)
        self.assertEqual({"session_id": "S"}, self.take("toolu_01ABC"))
        self.assertIsNone(self.take("toolu_01ABC"))
        self.assertEqual([], os.listdir(self.folder))

    def test_an_id_that_cannot_name_a_file_and_a_missing_store_directory_leave_nothing(
        self,
    ) -> None:
        for odd in ("", "../toolu", "toolu_01/x", "t" * 129, "toolu 1"):
            with self.subTest(odd=odd):
                self.assertIsNone(pairs.write(self.path, odd, b"{}"))
                self.assertIsNone(self.take(odd))
        absent = os.path.join(self.home.name, "absent", "valkama.sqlite3")
        self.assertIsNone(pairs.write(absent, "toolu_01ABC", b"{}"))
        self.assertFalse(os.path.exists(os.path.dirname(absent)))
        self.assertFalse(os.path.exists(self.folder))

    def test_a_file_that_is_not_a_pair_is_taken_as_nothing(self) -> None:
        for content in (b"not json", b"\xff\xfe", b"[" * (5000)):
            with self.subTest(content=content[:10]):
                pairs.write(self.path, "toolu_01ABC", content)
                self.assertIsNone(self.take("toolu_01ABC"))
                self.assertFalse(os.path.exists(os.path.join(self.folder, "toolu_01ABC.json")))

    def test_pairs_nobody_took_are_counted_and_then_pruned(self) -> None:
        now = 1_000_000.0
        for name, age in (("fresh", 5), ("late", 120), ("old", pairs.STALE_SECONDS + 1)):
            path = pairs.write(self.path, f"toolu_{name}", b"{}")
            assert path is not None
            os.utime(path, (now - age, now - age))
        self.assertEqual(
            {"unclaimed": 2, "newest_age_seconds": 120}, pairs.summary(self.path, now=now)
        )
        # The first take of a process prunes; one within the interval does not,
        # however old the pairs have grown, and the next one after it does.
        self.take("toolu_other", now)
        self.assertEqual(["toolu_fresh.json", "toolu_late.json"], sorted(os.listdir(self.folder)))
        much_later = now + 2 * pairs.STALE_SECONDS
        pairs.take(
            self.path, "toolu_other", now=much_later, monotonic=now + pairs.PRUNE_EVERY_SECONDS - 1
        )
        self.assertEqual(2, len(os.listdir(self.folder)))
        pairs.take(
            self.path, "toolu_other", now=much_later, monotonic=now + pairs.PRUNE_EVERY_SECONDS
        )
        self.assertEqual([], os.listdir(self.folder))


class SessionTouchTests(StoreCase):
    def test_a_new_row_starts_and_is_seen_at_the_event_time(self) -> None:
        self.assertTrue(
            sessions.touch(self.conn, "S", client="claude", at="2026-10-31T10:00:00.250Z")
        )
        row = self.session()
        assert row is not None
        self.assertEqual(("claude", "active"), (row["client"], row["status"]))
        self.assertEqual("2026-10-31T10:00:00Z", row["started_at"])
        self.assertEqual("2026-10-31T10:00:00Z", row["last_seen"])

    def test_an_older_time_is_history_and_never_moves_the_heartbeat_back(self) -> None:
        sessions.touch(self.conn, "S", client="claude", at="2026-10-31T10:05:00.000Z", cwd="C:/new")
        current = sessions.touch(
            self.conn, "S", client="claude", at="2026-10-31T10:00:00.999Z", cwd="C:/old"
        )
        self.assertFalse(current)
        row = self.session()
        assert row is not None
        self.assertEqual(("2026-10-31T10:05:00Z", "C:/new"), (row["last_seen"], row["cwd"]))

    def test_the_same_second_is_current_and_a_later_one_advances(self) -> None:
        sessions.touch(self.conn, "S", client="claude", at="2026-10-31T10:00:00.900Z")
        self.assertTrue(
            sessions.touch(self.conn, "S", client="claude", at="2026-10-31T10:00:00.100Z")
        )
        self.assertTrue(
            sessions.touch(
                self.conn, "S", client="claude", at="2026-10-31T10:00:07.000Z", cwd="C:/w"
            )
        )
        row = self.session()
        assert row is not None
        self.assertEqual(("2026-10-31T10:00:07Z", "C:/w"), (row["last_seen"], row["cwd"]))

    def test_an_event_the_stores_clock_stamped_before_its_time_still_counts(self) -> None:
        """The store's clock reads behind a hook's: an end of .900 is stamped .400.

        A start of .600 the spool delivers next happened before that end, though the end
        arrived, by the store's clock, before the start happened. The start is history.
        """

        sessions.touch(self.conn, "S", client="claude", at="2026-10-31T10:00:00.000Z")
        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " occurred_at, received_at, session_id)"
            " VALUES (?, 'session_end', 'confirmed', 'hook', ?, ?, 'S')",
            (UID_A, "2026-10-31T10:00:00.900Z", "2026-10-31T10:00:00.400Z"),
        )
        self.assertFalse(
            sessions.touch(self.conn, "S", client="claude", at="2026-10-31T10:00:00.600Z")
        )

    def test_a_time_that_is_not_a_timestamp_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            sessions.touch(self.conn, "S", client="claude", at="now")

    def test_an_unknown_transition_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            sessions.transition(self.conn, "S", "paused", at="2026-10-31T10:00:00.000Z")


class IngestTests(StoreCase):
    def write(self, *records: normalize.HookEvent) -> int:
        return ingest.write(self.light(), [(record, None) for record in records], delivery="direct")

    def test_a_hook_session_reads_like_an_http_ingested_one(self) -> None:
        self.write(lifecycle(event="session-start", session_id="hooked", cwd="C:/w"))
        sessions.op_ingest_session_event(
            self.conn,
            {"session_id": "posted", "client": "claude", "event": "session_start", "cwd": "C:/w"},
        )
        hooked = sessions.session_context(self.conn, "hooked")
        posted = sessions.session_context(self.conn, "posted")
        for key in ("resolved", "client", "client_family", "cwd", "status", "work_item"):
            with self.subTest(key=key):
                self.assertEqual(posted[key], hooked[key])
        [event] = self.events()
        self.assertEqual(
            ("session_start", "confirmed", "hook", "direct", "SessionStart", "claude"),
            (
                event["kind"],
                event["identity_state"],
                event["identity_source"],
                event["delivery"],
                event["hook_event"],
                event["client"],
            ),
        )

    def test_the_lifecycle_moves_the_session_like_http_ingest_does(self) -> None:
        self.write(lifecycle(event="session-start", uid=UID_A, at="2026-10-31T10:00:00.000Z"))
        self.write(lifecycle(event="stop", uid=UID_B, at="2026-10-31T10:01:00.000Z"))
        row = self.session()
        assert row is not None
        self.assertEqual(("active", "waiting"), (row["status"], row["attention"]))
        self.write(lifecycle(event="user-prompt-submit", uid=UID_C, at="2026-10-31T10:02:00.000Z"))
        row = self.session()
        assert row is not None
        self.assertEqual(("active", ""), (row["status"], row["attention"]))
        self.write(
            lifecycle(
                event="session-end",
                uid="00000000-0000-4000-8000-00000000000d",
                at="2026-10-31T10:03:00.000Z",
            )
        )
        row = self.session()
        assert row is not None
        self.assertEqual(
            ("ended", "ended", "2026-10-31T10:03:00Z"),
            (row["status"], row["attention"], row["ended_at"]),
        )

    def test_a_notification_marks_only_a_live_session_blocked(self) -> None:
        self.write(lifecycle(event="notification", uid=UID_A))
        row = self.session()
        assert row is not None
        self.assertEqual("blocked", row["attention"])

    def test_a_compaction_leaves_what_the_session_waits_for(self) -> None:
        # Nothing reached the person: the turn is still over, and it still waits for them.
        for round_, (event, attention) in enumerate(
            (("stop", "waiting"), ("notification", "blocked"))
        ):
            with self.subTest(event=event):
                session = f"waits-{event}"
                self.write(
                    lifecycle(
                        event="session-start",
                        session_id=session,
                        uid=numbered_uid(round_, 0),
                        source="startup",
                    ),
                    lifecycle(
                        event=event,
                        session_id=session,
                        uid=numbered_uid(round_, 1),
                        at="2026-10-31T10:01:00.000Z",
                    ),
                )
                self.conn.execute("UPDATE sessions SET attention_seen = 1 WHERE id = ?", (session,))
                self.conn.commit()
                self.write(
                    lifecycle(
                        event="session-start",
                        session_id=session,
                        uid=numbered_uid(round_, 2),
                        at="2026-10-31T10:02:00.000Z",
                        source="compact",
                    )
                )
                row = self.session(session)
                assert row is not None
                self.assertEqual(
                    ("active", attention, 1),
                    (row["status"], row["attention"], row["attention_seen"]),
                )

    def test_a_prompt_after_a_compaction_ends_the_wait(self) -> None:
        self.write(
            lifecycle(event="stop", uid=UID_A, at="2026-10-31T10:01:00.000Z"),
            lifecycle(
                event="session-start", uid=UID_B, at="2026-10-31T10:02:00.000Z", source="compact"
            ),
            lifecycle(event="user-prompt-submit", uid=UID_C, at="2026-10-31T10:03:00.000Z"),
        )
        row = self.session()
        assert row is not None
        self.assertEqual("", row["attention"])

    def test_a_real_start_clears_what_the_session_waited_for(self) -> None:
        for round_, source in enumerate(("startup", "resume", "clear", "fork", None)):
            with self.subTest(source=source):
                session = f"starts-{source}"
                named = {} if source is None else {"source": source}
                self.write(
                    lifecycle(
                        event="stop",
                        session_id=session,
                        uid=numbered_uid(round_, 0),
                        at="2026-10-31T10:01:00.000Z",
                    ),
                    lifecycle(
                        event="session-start",
                        session_id=session,
                        uid=numbered_uid(round_, 1),
                        at="2026-10-31T10:02:00.000Z",
                        **named,
                    ),
                )
                row = self.session(session)
                assert row is not None
                self.assertEqual("", row["attention"])

    def test_a_compaction_still_brings_an_ended_session_back(self) -> None:
        # The client that compacts is running, whatever the row last heard, and an ended
        # session's own mark says nothing of a person being waited for.
        self.write(
            lifecycle(event="session-end", uid=UID_A, at="2026-10-31T10:01:00.000Z"),
            lifecycle(
                event="session-start", uid=UID_B, at="2026-10-31T10:02:00.000Z", source="compact"
            ),
        )
        row = self.session()
        assert row is not None
        self.assertEqual(("active", "", None), (row["status"], row["attention"], row["ended_at"]))

    def test_the_same_event_twice_is_one_row_and_one_transition(self) -> None:
        start = lifecycle(event="session-start", at="2026-10-31T10:00:00.000Z")
        self.assertEqual(1, self.write(start))
        self.write(lifecycle(event="session-end", uid=UID_B, at="2026-10-31T10:00:01.000Z"))
        # Delivered again, the start must not reopen the session it began.
        self.assertEqual(0, self.write(start))
        self.assertEqual(2, len(self.events()))
        row = self.session()
        assert row is not None
        self.assertEqual("ended", row["status"])

    def test_within_one_second_the_order_the_events_happened_in_decides(self) -> None:
        """A start queued in the spool and drained after its session's end is history."""

        start_at, end_at = "2026-10-31T10:00:00.100Z", "2026-10-31T10:00:00.900Z"
        for round_, order in enumerate(("end first", "start first")):
            with self.subTest(order=order):
                session = f"order-{round_}"
                start = lifecycle(
                    event="session-start",
                    session_id=session,
                    uid=numbered_uid(round_, 0),
                    at=start_at,
                    source="startup",
                )
                end = lifecycle(
                    event="session-end",
                    session_id=session,
                    uid=numbered_uid(round_, 1),
                    at=end_at,
                    reason="prompt_input_exit",
                )
                if order == "end first":
                    self.write(end)
                    self.spool_event(start)
                    self.assertEqual(1, ingest.drain(self.light(), self.spool).inserted)
                else:
                    self.write(start)
                    self.write(end)
                row = self.session(session)
                assert row is not None
                self.assertEqual(
                    ("ended", "2026-10-31T10:00:00Z", "ended", "2026-10-31T10:00:00Z"),
                    (row["status"], row["ended_at"], row["attention"], row["last_seen"]),
                )
                kept = self.conn.execute(
                    "SELECT kind, occurred_at FROM execution_events WHERE session_id = ?"
                    " ORDER BY occurred_at",
                    (session,),
                ).fetchall()
                self.assertEqual(
                    [("session_start", start_at), ("session_end", end_at)],
                    [tuple(event) for event in kept],
                    "the old start stays in the history",
                )
                # The same end delivered again inserts nothing and changes nothing.
                self.assertEqual(0, self.write(end))
                again = self.session(session)
                assert again is not None
                self.assertEqual(tuple(row), tuple(again))

    def test_an_end_reported_from_inside_a_subagent_is_the_sessions_own(self) -> None:
        """A session's end carries the agent that was running when it came, at .900.

        A start is the session's whatever agent it names, and so is an end: a start of
        .500 the spool delivers next happened before the end, and reopens nothing.
        """

        self.write(
            lifecycle(event="session-start", uid=UID_A, at="2026-10-31T10:00:00.100Z"),
            lifecycle(event="session-end", uid=UID_B, at="2026-10-31T10:00:00.900Z", agent_id="a1"),
        )
        self.spool_event(lifecycle(event="session-start", uid=UID_C, at="2026-10-31T10:00:00.500Z"))
        self.assertEqual(1, ingest.drain(self.light(), self.spool).inserted)
        row = self.session()
        assert row is not None
        self.assertEqual(("ended", "2026-10-31T10:00:00Z"), (row["status"], row["ended_at"]))

    def test_a_new_start_after_the_end_reopens_the_session_in_its_second_too(self) -> None:
        for round_, resumed_at in enumerate(
            ("2026-10-31T10:00:00.950Z", "2026-10-31T10:00:03.000Z")
        ):
            with self.subTest(resumed_at=resumed_at):
                session = f"resumed-{round_}"
                self.write(
                    lifecycle(
                        event="session-start",
                        session_id=session,
                        uid=numbered_uid(round_, 0),
                        at="2026-10-31T10:00:00.100Z",
                    ),
                    lifecycle(
                        event="session-end",
                        session_id=session,
                        uid=numbered_uid(round_, 1),
                        at="2026-10-31T10:00:00.900Z",
                    ),
                    lifecycle(
                        event="session-start",
                        session_id=session,
                        uid=numbered_uid(round_, 2),
                        at=resumed_at,
                        source="resume",
                    ),
                )
                row = self.session(session)
                assert row is not None
                self.assertEqual(
                    ("active", None, resumed_at[:19] + "Z"),
                    (row["status"], row["ended_at"], row["last_seen"]),
                )

    def copied(self, session: str, at: str, agent: str | None = None, uid: str = UID_C) -> None:
        """A transcript copy Valkama recorded, stamped with the time it was made."""

        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " occurred_at, client, session_id, agent_id)"
            " VALUES (?, 'transcript_archived', 'confirmed', 'valkama', ?, 'claude', ?, ?)",
            (uid, at, session, agent),
        )
        self.conn.commit()

    def test_what_is_not_the_sessions_own_event_leaves_its_second_to_it(self) -> None:
        """A parent's turn end at .300 lands after a row of .320 that is not its own.

        A subagent's hook, its launch or a transcript copy can commit while the parent's
        hook waits for the lock. None of them says where the parent's own turn stands,
        so the turn end still makes it wait, a permission notice still blocks it, and
        the end still ends it.
        """

        at = "2026-10-31T10:00:05.320Z"
        others = {
            "a subagent's start": lambda session, uid: self.write(
                lifecycle(
                    event="subagent-start",
                    session_id=session,
                    uid=uid,
                    at=at,
                    agent_id="a1",
                    agent_type="Explore",
                )
            ),
            "a launch it reported": lambda session, uid: self.write(
                launch_event(uid, at=at, session_id=session)
            ),
            "a transcript copy": lambda session, uid: self.copied(session, at, uid=uid),
        }
        for round_, (name, other) in enumerate(others.items()):
            for step, (event, fields, expected) in enumerate(
                (
                    ("stop", {}, ("active", "waiting")),
                    (
                        "notification",
                        {"notification_type": "permission_prompt"},
                        ("active", "blocked"),
                    ),
                    ("session-end", {}, ("ended", "ended")),
                )
            ):
                with self.subTest(other=name, event=event):
                    session = f"second-{round_}-{step}"
                    case = round_ * 3 + step
                    self.write(
                        lifecycle(
                            event="session-start",
                            session_id=session,
                            uid=numbered_uid(case, 0),
                            at="2026-10-31T10:00:00.000Z",
                        ),
                        lifecycle(
                            event="user-prompt-submit",
                            session_id=session,
                            uid=numbered_uid(case, 1),
                            at="2026-10-31T10:00:05.100Z",
                        ),
                    )
                    other(session, numbered_uid(case, 2))
                    self.write(
                        lifecycle(
                            event=event,
                            session_id=session,
                            uid=numbered_uid(case, 3),
                            at="2026-10-31T10:00:05.300Z",
                            **fields,
                        )
                    )
                    row = self.session(session)
                    assert row is not None
                    self.assertEqual(expected, (row["status"], row["attention"]))

    def test_a_copy_of_its_transcript_does_not_make_a_subagents_stop_history(self) -> None:
        self.write(
            lifecycle(
                event="subagent-start",
                uid=UID_A,
                at="2026-10-31T10:00:00.000Z",
                agent_id="a1",
                agent_type="Explore",
            )
        )
        self.copied("S", "2026-10-31T10:00:09.000Z", agent="a1")
        self.write(
            lifecycle(
                event="subagent-stop", uid=UID_B, at="2026-10-31T10:00:05.000Z", agent_id="a1"
            )
        )
        row = self.session(sessions.subagent_session_id("S", "a1"))
        assert row is not None
        self.assertEqual(
            ("ended", "2026-10-31T10:00:05Z", "2026-10-31T10:00:05Z"),
            (row["status"], row["ended_at"], row["last_seen"]),
        )

    def test_the_second_is_settled_by_reading_only_what_arrived_since(self) -> None:
        """The reads walk the rows that arrived since the time they ask about, not the session.

        Rows are given the arrival time a real run gives them, an hour before the
        event; a read's cost must not grow with how many there are. The second read is
        a subagent's row whose start its launch set, before any of its own events.
        """

        reads = {
            "happened later": lambda session: sessions._happened_later(
                self.conn, session, "2026-10-31T10:00:00.500Z"
            ),
            "own event known": lambda session: sessions._own_event_known(
                self.conn, session, "a1", "2026-10-31T10:00:00.500Z", "2026-10-31T10:00:00Z"
            ),
        }

        def steps(session: str, earlier: int, read) -> int:
            self.conn.executemany(
                "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
                " received_at, occurred_at, session_id)"
                " VALUES (?, 'turn_end', 'confirmed', 'hook', ?, ?, ?)",
                [
                    (
                        f"{session}-{n}",
                        "2026-10-31T09:00:00.000Z",
                        "2026-10-31T09:00:00.000Z",
                        session,
                    )
                    for n in range(earlier)
                ],
            )
            self.conn.commit()
            counted = [0]

            def step() -> int:
                counted[0] += 1
                return 0

            self.conn.set_progress_handler(step, 1)
            try:
                self.assertFalse(read(session))
            finally:
                self.conn.set_progress_handler(None, 1)
            return counted[0]

        for name, read in reads.items():
            with self.subTest(read=name):
                few = steps(f"{name}-100", 100, read)
                many = steps(f"{name}-10000", 10_000, read)
                self.assertGreater(few, 0)
                self.assertLessEqual(
                    many, few + 20, f"{few} steps behind 100 rows, {many} behind 10 000"
                )

    def test_a_long_running_agents_stop_reads_no_more_for_how_long_it_ran(self) -> None:
        """An agent started at 08:00 stops at 10:00, after its session wrote many rows.

        Its start is known, so the stop's time cannot be its earliest: the stop must not
        read what the session wrote while the agent ran to learn that.
        """

        def steps(session: str, earlier: int) -> int:
            self.write(
                lifecycle(
                    event="subagent-start",
                    session_id=session,
                    uid=numbered_uid(earlier, 0),
                    at="2026-10-31T08:00:00.000Z",
                    agent_id="a1",
                    agent_type="Explore",
                    cwd="C:/work",
                )
            )
            self.conn.executemany(
                "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
                " received_at, occurred_at, session_id)"
                " VALUES (?, 'turn_end', 'confirmed', 'hook', ?, ?, ?)",
                [
                    (
                        f"{session}-{n}",
                        "2026-10-31T09:00:00.000Z",
                        "2026-10-31T09:00:00.000Z",
                        session,
                    )
                    for n in range(earlier)
                ],
            )
            self.conn.commit()
            counted = [0]

            def step() -> int:
                counted[0] += 1
                return 0

            self.conn.set_progress_handler(step, 1)
            try:
                current = sessions.touch(
                    self.conn,
                    sessions.subagent_session_id(session, "a1"),
                    client="claude",
                    at="2026-10-31T10:00:00.500Z",
                    parent_session_id=session,
                    agent_id="a1",
                )
            finally:
                self.conn.set_progress_handler(None, 1)
            self.conn.commit()
            self.assertTrue(current)
            row = self.session(sessions.subagent_session_id(session, "a1"))
            assert row is not None
            self.assertEqual(
                ("2026-10-31T08:00:00Z", "2026-10-31T10:00:00Z"),
                (row["started_at"], row["last_seen"]),
            )
            return counted[0]

        few = steps("long-100", 100)
        many = steps("long-10000", 10_000)
        self.assertGreater(few, 0)
        self.assertLessEqual(many, few + 20, f"{few} steps behind 100 rows, {many} behind 10 000")

    def test_a_subagent_has_its_own_row_under_its_parent(self) -> None:
        self.write(lifecycle(event="session-start", uid=UID_A, at="2026-10-31T10:00:00.000Z"))
        self.write(
            lifecycle(
                event="subagent-start",
                uid=UID_B,
                agent_id="a1",
                agent_type="Explore",
                at="2026-10-31T10:00:05.000Z",
            )
        )
        child = self.session("S:a1")
        assert child is not None
        self.assertEqual(
            ("S", "a1", "active"), (child["parent_session_id"], child["agent_id"], child["status"])
        )
        self.write(
            lifecycle(
                event="subagent-stop",
                uid=UID_C,
                agent_id="a1",
                agent_transcript_path="C:/t/agent-a1.jsonl",
                at="2026-10-31T10:00:09.000Z",
            )
        )
        child = self.session("S:a1")
        parent = self.session("S")
        assert child is not None and parent is not None
        self.assertEqual(
            ("ended", "C:/t/agent-a1.jsonl"), (child["status"], child["transcript_path"])
        )
        self.assertEqual(
            ("active", "2026-10-31T10:00:09Z"), (parent["status"], parent["last_seen"])
        )
        self.assertEqual("C:/t/agent-a1.jsonl", self.events()[-1]["transcript_path"])

    def test_an_isolated_stop_only_owes_its_own_file_to_the_archive(self) -> None:
        root, parent, child = (numbered_uid(5, n) for n in range(3))
        main, caller, own = (
            f"C:/runs/rollout-2026-10-31T10-00-00-{key}.jsonl" for key in (root, parent, child)
        )
        for index, common in enumerate((main, caller, own)):
            self.spool_event(
                lifecycle(
                    "codex",
                    "subagent-stop",
                    session_id=root,
                    agent_id=child,
                    uid=numbered_uid(6, index),
                    transcript_path=common,
                )
            )
            self.assertEqual(1, ingest.drain(self.conn, self.spool).inserted)
            self.assertEqual(
                [own] if common == own else [],
                [record.transcript_path for record in transcripts.pending(self.conn)],
            )
        parent_row = self.session(root)
        assert parent_row is not None
        self.assertEqual(main, parent_row["transcript_path"])
        self.write(
            lifecycle(
                "claude",
                "subagent-stop",
                session_id="S",
                agent_id="a1",
                uid=UID_A,
                transcript_path="C:/t/S.jsonl",
                agent_transcript_path="C:/t/special.jsonl",
            )
        )
        self.assertEqual(
            [own, "C:/t/special.jsonl"],
            [record.transcript_path for record in transcripts.pending(self.conn)],
        )

    def test_child_paths_and_folders_leave_the_codex_parent_intact(self) -> None:
        top, agent, nested = (numbered_uid(2, n) for n in range(3))
        main, child, other = (
            f"C:/runs/rollout-2026-10-31T10-00-00-{key}.jsonl" for key in (top, agent, nested)
        )
        self.write(lifecycle("codex", session_id=top, cwd="C:/repo", transcript_path=main))

        def child_event(
            index: int, kind: str, owner: str, path: str, **fields: str
        ) -> normalize.HookEvent:
            return lifecycle(
                "codex",
                kind,
                session_id=top,
                uid=numbered_uid(3, index),
                at=f"2026-10-31T10:00:0{index}.000Z",
                agent_id=owner,
                cwd="C:/task",
                transcript_path=path,
                **fields,
            )

        started = child_event(1, "subagent-start", agent, child)
        for index, event in enumerate(
            (
                started,
                child_event(2, "pre-compact", agent, child),
                child_event(3, "subagent-start", nested, other),
                child_event(4, "subagent-stop", nested, child, agent_transcript_path=other),
                child_event(5, "pre-compact", agent, other),
            ),
            1,
        ):
            self.write(event)
            parent = self.session(top)
            row = self.session(sessions.subagent_session_id(top, agent))
            assert parent is not None and row is not None
            self.assertEqual(main, parent["transcript_path"])
            self.assertEqual("C:/repo", parent["cwd"])
            self.assertEqual(f"2026-10-31T10:00:0{index}Z", parent["last_seen"])
            self.assertEqual(child, row["transcript_path"])
            self.assertEqual("C:/task", row["cwd"])
        self.spool_event(started)
        self.assertEqual(0, ingest.drain(self.conn, self.spool).inserted)
        self.spool_event(child_event(6, "pre-compact", agent, child))
        self.assertEqual(1, ingest.drain(self.conn, self.spool).inserted)
        parent = self.session(top)
        assert parent is not None
        self.assertEqual(
            (main, "2026-10-31T10:00:06Z"), (parent["transcript_path"], parent["last_seen"])
        )
        ended = self.session(sessions.subagent_session_id(top, nested))
        assert ended is not None
        self.assertEqual(("ended", other), (ended["status"], ended["transcript_path"]))

    def test_a_subagent_event_without_an_agent_leaves_the_parent_state_alone(self) -> None:
        self.write(lifecycle(event="session-end", uid=UID_A, at="2026-10-31T10:00:00.000Z"))
        self.write(lifecycle(event="subagent-start", uid=UID_B, at="2026-10-31T10:00:05.000Z"))
        row = self.session()
        assert row is not None
        self.assertEqual(("ended", "2026-10-31T10:00:05Z"), (row["status"], row["last_seen"]))

    def test_a_session_start_with_an_agent_type_but_no_agent_is_the_top_session(self) -> None:
        self.write(lifecycle(event="session-start", agent_type="reviewer"))
        self.assertIsNotNone(self.session("S"))
        self.assertEqual(1, self.conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0])


class LightOpenTests(StoreCase):
    def deliver(self, record: normalize.HookEvent) -> str:
        return ingest.deliver(
            record,
            store_path=self.path,
            schema_version=store.STORE_SCHEMA_VERSION,
            occurred_ns=1_793_000_000_000_000_000,
            now="2026-10-31T10:00:00.500Z",
        )

    def test_a_protected_store_takes_neither_a_direct_event_nor_a_spool_file(self) -> None:
        with mock.patch.dict(os.environ, VALKAMA_PROTECTED_STORE=self.path):
            self.assertEqual("protected", self.deliver(lifecycle()))
        self.assertEqual([], self.events())
        self.assertFalse(os.path.exists(self.spool))

    def test_with_no_server_an_event_reaches_the_store(self) -> None:
        self.assertEqual("direct", self.deliver(lifecycle()))
        self.assertEqual(1, len(self.events()))
        self.assertEqual([], spool.pending(self.spool))

    def test_a_locked_store_spools_and_the_event_lands_after_release(self) -> None:
        holder = sqlite3.connect(self.path, isolation_level=None)
        self.addCleanup(holder.close)
        holder.execute("BEGIN EXCLUSIVE")
        self.assertEqual("busy", self.deliver(lifecycle()))
        holder.execute("ROLLBACK")
        [name] = spool.pending(self.spool)
        with open(os.path.join(self.spool, name), encoding="utf-8") as handle:
            line = json.loads(handle.read())
        self.assertEqual(
            ("busy", "2026-10-31T10:00:00.500Z"), (line["spool_reason"], line["spooled_at"])
        )
        result = housekeeping.drain_spool(self.conn)
        self.assertEqual((1, 1, 0), (result.files, result.inserted, result.rejected))
        [event] = self.events()
        self.assertEqual(
            ("spooled", "2026-10-31T10:00:00.500Z"), (event["delivery"], event["spooled_at"])
        )
        self.assertEqual([], spool.pending(self.spool))

    def test_a_foreign_store_spools_without_a_direct_write(self) -> None:
        self.conn.execute("UPDATE platform_store_metadata SET owner_id='not-valkama'")
        self.conn.commit()
        self.assertEqual("schema", self.deliver(lifecycle()))
        self.assertEqual(1, len(spool.pending(self.spool)))
        self.assertEqual([], self.events())

    def test_another_schema_version_spools(self) -> None:
        reason = ingest.deliver(
            lifecycle(),
            store_path=self.path,
            schema_version=store.STORE_SCHEMA_VERSION + 1,
            occurred_ns=1,
            now="2026-10-31T10:00:00.500Z",
        )
        self.assertEqual("schema", reason)
        self.assertEqual(1, len(spool.pending(self.spool)))
        self.assertEqual([], self.events())

    def test_a_missing_store_spools_and_is_not_created(self) -> None:
        missing = os.path.join(self.home.name, "elsewhere", "valkama.sqlite3")
        os.makedirs(os.path.dirname(missing))
        reason = ingest.deliver(
            lifecycle(),
            store_path=missing,
            schema_version=store.STORE_SCHEMA_VERSION,
            occurred_ns=1,
            now="2026-10-31T10:00:00.500Z",
        )
        self.assertEqual("missing", reason)
        self.assertFalse(os.path.exists(missing))
        self.assertEqual(1, len(spool.pending(spool.directory(missing))))

    def test_a_missing_store_directory_is_never_created(self) -> None:
        # Its existence is what tells the first full open that no store from an
        # earlier product name waits to be adopted.
        root = os.path.join(self.home.name, "never-opened")
        with self.assertRaises(FileNotFoundError):
            ingest.deliver(
                lifecycle(),
                store_path=os.path.join(root, "valkama.sqlite3"),
                schema_version=store.STORE_SCHEMA_VERSION,
                occurred_ns=1,
                now="2026-10-31T10:00:00.500Z",
            )
        self.assertFalse(os.path.exists(root))

    def test_a_current_version_store_without_the_execution_tree_spools(self) -> None:
        # A schema-9 store an earlier build wrote has no `execution_events` yet.
        bare = os.path.join(self.home.name, "bare", "valkama.sqlite3")
        os.makedirs(os.path.dirname(bare))
        made = sqlite3.connect(bare)
        made.execute(f"PRAGMA user_version={store.STORE_SCHEMA_VERSION}")
        made.close()
        reason = ingest.deliver(
            lifecycle(),
            store_path=bare,
            schema_version=store.STORE_SCHEMA_VERSION,
            occurred_ns=1,
            now="2026-10-31T10:00:00.500Z",
        )
        self.assertEqual("error", reason)
        self.assertEqual(1, len(spool.pending(spool.directory(bare))))

    def test_a_direct_write_drains_what_waited(self) -> None:
        self.spool_event(lifecycle(event="session-start", uid=UID_B, at="2026-10-31T09:59:00.000Z"))
        self.assertEqual("direct", self.deliver(lifecycle(event="stop", uid=UID_A)))
        self.assertEqual({"direct", "spooled"}, {row["delivery"] for row in self.events()})
        self.assertEqual([], spool.pending(self.spool))


class DrainTests(StoreCase):
    def test_replaying_a_file_twice_inserts_nothing_new(self) -> None:
        path = self.spool_event(lifecycle())
        copy = path + ".copy"
        shutil.copyfile(path, copy)
        first = ingest.drain(self.conn, self.spool)
        os.replace(copy, path)
        second = ingest.drain(self.conn, self.spool)
        self.assertEqual((1, 0), (first.inserted, second.inserted))
        self.assertEqual(1, len(self.events()))
        self.assertEqual([], spool.pending(self.spool))

    def test_a_crash_between_commit_and_delete_replays_as_no_ops(self) -> None:
        start = lifecycle(event="session-start", uid=UID_A, at="2026-10-31T10:00:00.000Z")
        path = self.spool_event(start)
        # The drain committed this file, then died before removing it.
        ingest.write(self.conn, spool.read(path) or [], delivery="spooled")
        ingest.write(
            self.conn,
            [(lifecycle(event="session-end", uid=UID_B, at="2026-10-31T10:00:01.000Z"), None)],
            delivery="direct",
        )
        result = ingest.drain(self.conn, self.spool)
        self.assertEqual((1, 0), (result.files, result.inserted))
        row = self.session()
        assert row is not None
        self.assertEqual("ended", row["status"])

    def test_draining_old_events_never_makes_an_ended_session_live(self) -> None:
        ingest.write(
            self.conn,
            [(lifecycle(event="session-end", uid=UID_A, at="2026-10-31T12:00:00.000Z"), None)],
            delivery="direct",
        )
        self.spool_event(lifecycle(event="session-start", uid=UID_B, at="2026-10-31T10:00:00.000Z"))
        self.spool_event(
            lifecycle(event="user-prompt-submit", uid=UID_C, at="2026-10-31T10:00:30.000Z")
        )
        result = ingest.drain(self.conn, self.spool)
        self.assertEqual(2, result.inserted)
        row = self.session()
        assert row is not None
        self.assertEqual(
            ("ended", "ended", "2026-10-31T12:00:00Z"),
            (row["status"], row["attention"], row["last_seen"]),
        )

    def test_files_drain_in_the_order_they_happened(self) -> None:
        self.spool_event(lifecycle(event="session-end", uid=UID_B, at="2026-10-31T10:00:09.000Z"))
        self.spool_event(lifecycle(event="session-start", uid=UID_A, at="2026-10-31T10:00:01.000Z"))
        ingest.drain(self.conn, self.spool)
        self.assertEqual(["session_start", "session_end"], [row["kind"] for row in self.events()])
        row = self.session()
        assert row is not None
        self.assertEqual("ended", row["status"])

    def test_an_unreadable_file_is_set_aside_and_counted(self) -> None:
        os.makedirs(self.spool, exist_ok=True)
        for name, body in (
            ("00000000000000000001-a.jsonl", b"not json\n"),
            ("00000000000000000002-b.jsonl", b'{"v": 99}\n'),
            ("00000000000000000003-c.jsonl", b"\n"),
        ):
            with open(os.path.join(self.spool, name), "wb") as handle:
                handle.write(body)
        self.spool_event(lifecycle())
        result = ingest.drain(self.conn, self.spool)
        self.assertEqual((1, 1, 3), (result.files, result.inserted, result.rejected))
        self.assertEqual({"pending": 0, "oldest": None, "rejected": 3}, spool.summary(self.spool))

    def test_no_file_content_makes_a_drain_raise(self) -> None:
        good = json.loads(
            normalize.spool_line(lifecycle(), spooled_at="2026-10-31T10:00:01.000Z", reason="busy")
        )
        os.makedirs(self.spool, exist_ok=True)
        bodies = {
            "1-client.jsonl": {**good, "client": ["x"]},
            "2-hook.jsonl": {**good, "hook_event": {}},
            "3-kind.jsonl": {**good, "kind": {"a": 1}},
            "4-reason.jsonl": {**good, "spool_reason": ["busy"]},
        }
        for name, body in bodies.items():
            with open(os.path.join(self.spool, name), "wb") as handle:
                handle.write(json.dumps(body).encode("utf-8") + b"\n")
        result = ingest.drain(self.conn, self.spool)
        self.assertEqual((0, 4), (result.files, result.rejected))
        self.assertEqual({"pending": 0, "oldest": None, "rejected": 4}, spool.summary(self.spool))

    def test_an_unexpected_failure_on_one_file_sets_it_aside_and_the_drain_goes_on(self) -> None:
        self.spool_event(lifecycle(uid=UID_A, at="2026-10-31T10:00:01.000Z"))
        self.spool_event(lifecycle(uid=UID_B, at="2026-10-31T10:00:02.000Z"))
        real = ingest.record
        calls = iter([True, False])

        def flaky(conn: sqlite3.Connection, event: normalize.HookEvent, **kwargs: object) -> bool:
            if next(calls):
                raise ValueError("a value the store refused to interpret")
            return real(conn, event, **kwargs)  # type: ignore[arg-type]

        with mock.patch.object(ingest, "record", side_effect=flaky):
            result = ingest.drain(self.conn, self.spool)
        self.assertEqual((1, 1, 1), (result.files, result.inserted, result.rejected))
        self.assertFalse(self.conn.in_transaction)

    def test_a_bounded_drain_leaves_the_rest_for_later(self) -> None:
        for number, uid in enumerate((UID_A, UID_B, UID_C)):
            self.spool_event(lifecycle(uid=uid, at=f"2026-10-31T10:00:0{number}.000Z"))
        self.assertEqual(2, ingest.drain(self.conn, self.spool, max_files=2).files)
        self.assertEqual(0, ingest.drain(self.conn, self.spool, seconds=0).files)
        self.assertEqual(1, len(spool.pending(self.spool)))

    def test_a_store_error_stops_the_drain_and_keeps_the_file(self) -> None:
        self.spool_event(lifecycle())
        self.conn.execute("BEGIN")
        result = ingest.drain(self.conn, self.spool)
        # The caller's own transaction survives the refused drain.
        self.assertTrue(self.conn.in_transaction)
        self.conn.rollback()
        self.assertTrue(result.stopped)
        self.assertEqual(1, len(spool.pending(self.spool)))

    def test_the_spool_reports_its_oldest_pending_event(self) -> None:
        self.assertEqual({"pending": 0, "oldest": None, "rejected": 0}, spool.summary(self.spool))
        spool.write(
            self.spool,
            lifecycle(),
            occurred_ns=1_793_000_000_123_000_000,
            spooled_at="2026-10-31T10:00:00.000Z",
            reason="busy",
        )
        summary = spool.summary(self.spool)
        self.assertEqual(
            (1, normalize.timestamp(1_793_000_000_123_000_000)),
            (summary["pending"], summary["oldest"]),
        )
        self.assertEqual([], [name for name in os.listdir(self.spool) if name.endswith(".tmp")])


class EntryTests(StoreCase):
    """The command in-process, for what the subprocess cases cannot measure."""

    def run_hook(self, *argv: str, stdin: bytes) -> tuple[int, bytes, str]:
        out = io.BytesIO()
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            code = entry.main(list(argv), io.BytesIO(stdin), out)
        return code, out.getvalue(), err.getvalue()

    def test_a_lifecycle_event_is_written_and_prints_nothing(self) -> None:
        code, out, _ = self.run_hook(
            "codex", "session-start", stdin=b'{"session_id": "thread-1", "cwd": "C:/w"}'
        )
        self.assertEqual((0, b""), (code, out))
        row = self.session("thread-1")
        assert row is not None
        self.assertEqual("codex", row["client"])

    def test_pre_tool_use_leaves_the_pair_beside_the_store_and_prints_nothing(self) -> None:
        payload = {**P1_PRE_TOOL_USE, "agent_id": "a7", "agent_type": "Explore"}
        code, out, _ = self.run_hook("claude", "pre-tool-use", stdin=json.dumps(payload).encode())
        # Nothing on stdout is no `updatedInput` and no permission decision: the
        # call goes out as the model wrote it.
        self.assertEqual((0, b""), (code, out))
        path = os.path.join(pairs.directory(self.path), "toolu_01ABC.json")
        with open(path, "rb") as handle:
            pair = json.loads(handle.read())
        self.assertEqual(
            {
                "session_id": P1_PRE_TOOL_USE["session_id"],
                "tool_use_id": "toolu_01ABC",
                "agent_id": "a7",
                "agent_type": "Explore",
            },
            {key: pair[key] for key in pair if key != "place"},
        )
        # A pair is not a store write: no row, nothing spooled.
        self.assertEqual([], self.events())
        self.assertEqual([], spool.pending(self.spool))

    def test_a_protected_store_gets_no_pair(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_PROTECTED_STORE": self.path}):
            code, out, _ = self.run_hook(
                "claude", "pre-tool-use", stdin=json.dumps(P1_PRE_TOOL_USE).encode()
            )
        self.assertEqual((0, b""), (code, out))
        self.assertFalse(os.path.exists(pairs.directory(self.path)))

    def test_misuse_and_garbage_print_nothing_and_exit_zero(self) -> None:
        cases = {
            "no arguments": ((), b"{}"),
            "unknown event": (("claude", "teleport"), b'{"session_id": "S"}'),
            "codex has no transform": (
                ("codex", "pre-tool-use"),
                json.dumps(P1_PRE_TOOL_USE).encode(),
            ),
            "garbage": (("claude", "session-start"), b"\x00\xff garbage"),
            "oversized": (("claude", "pre-tool-use"), b" " * (entry.MAX_INPUT_BYTES + 1)),
            "no session": (("claude", "stop"), b'{"cwd": "C:/w"}'),
        }
        for name, (argv, stdin) in cases.items():
            with self.subTest(name):
                code, out, _ = self.run_hook(*argv, stdin=stdin)
                self.assertEqual((0, b""), (code, out))
        self.assertEqual([], self.events())

    def test_an_unexpected_failure_is_reported_on_stderr_only(self) -> None:
        with mock.patch.object(ingest, "deliver", side_effect=OSError("disk full")):
            code, out, err = self.run_hook("claude", "stop", stdin=b'{"session_id": "S"}')
        self.assertEqual((0, b""), (code, out))
        self.assertIn("disk full", err)


class EntryProcessTests(unittest.TestCase):
    """The real entry point as a client runs it: exit status and stdout."""

    def setUp(self) -> None:
        self.home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.home.cleanup)
        self.path = os.path.join(self.home.name, "store", "valkama.sqlite3")
        os.makedirs(os.path.dirname(self.path))
        self.env = {
            **os.environ,
            "VALKAMA_DB": self.path,
            "HOME": self.home.name,
            "USERPROFILE": self.home.name,
        }

    def hook(self, client: str, event: str, stdin: bytes) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, os.path.join(ROOT, "valkama.py"), "hook", client, event],
            input=stdin,
            capture_output=True,
            env=self.env,
            timeout=60,
            check=False,
        )

    def test_every_lifecycle_case_exits_zero_with_empty_stdout(self) -> None:
        cases = (
            ("claude", "session-start", b'{"session_id": "S", "cwd": "C:/w"}'),
            ("codex", "stop", b'{"session_id": "S", "turn_id": "t"}'),
            ("claude", "session-end", b"\xff garbage \x00"),
            ("codex", "notification", b'{"session_id": "S"}'),
            ("claude", "stop", b""),
        )
        for client, event, stdin in cases:
            with self.subTest(client=client, event=event):
                done = self.hook(client, event, stdin)
                self.assertEqual((0, b""), (done.returncode, done.stdout), done.stderr[:400])
        # No store existed, so the two valid events wait in the spool.
        self.assertEqual(2, len(spool.pending(spool.directory(self.path))))
        self.assertFalse(os.path.exists(self.path))

    def test_pre_tool_use_prints_nothing_exits_zero_and_leaves_the_pair(self) -> None:
        done = self.hook(
            "claude", "pre-tool-use", json.dumps(P1_PRE_TOOL_USE, ensure_ascii=False).encode()
        )
        self.assertEqual((0, b""), (done.returncode, done.stdout), done.stderr[:400])
        folder = pairs.directory(self.path)
        self.assertEqual(["toolu_01ABC.json"], os.listdir(folder))
        malformed = self.hook("claude", "pre-tool-use", b'{"tool_name": "mcp__valkama__x"}')
        self.assertEqual((0, b""), (malformed.returncode, malformed.stdout))
        self.assertEqual(["toolu_01ABC.json"], os.listdir(folder))

    def test_the_call_pair_loads_no_store_and_a_hook_no_surface(self) -> None:
        script = (
            "import io, json, sys\n"
            "from server.hooks import entry\n"
            "out = io.BytesIO()\n"
            "entry.main(['claude', 'pre-tool-use'], io.BytesIO(sys.stdin.buffer.read()), out)\n"
            "transform = sorted(m for m in sys.modules if m.startswith('server.'))\n"
            "snapshot = 'ctypes' in sys.modules\n"
            "entry.main(['claude', 'stop'], io.BytesIO(b'{\"session_id\": \"S\"}'), io.BytesIO())\n"
            "lifecycle = sorted(m for m in sys.modules if m.startswith('server.'))\n"
            "sys.stdout.write(json.dumps([out.getvalue().decode(), transform, snapshot, lifecycle]))\n"
        )
        done = subprocess.run(
            [sys.executable, "-c", script],
            input=json.dumps(P1_PRE_TOOL_USE).encode(),
            capture_output=True,
            cwd=ROOT,
            env=self.env,
            timeout=60,
            check=True,
        )
        answered, transform, snapshot, lifecycle_modules = json.loads(done.stdout)
        self.assertEqual("", answered)
        self.assertTrue(
            os.path.isfile(os.path.join(pairs.directory(self.path), "toolu_01ABC.json"))
        )
        self.assertNotIn("server.store", transform)
        # The pair reads where the session is open from variables alone: the
        # process snapshot belongs to a session start, never to a tool call. The
        # store's path comes from `notify.settings`, as the status line's does.
        self.assertEqual(
            {
                "server.hooks",
                "server.hooks.entry",
                "server.hooks.marks",
                "server.hooks.normalize",
                "server.hooks.notify",
                "server.hooks.light_json",
                "server.reference_sql",
                "server.hooks.pairs",
                "server.atomic_files",
                "server.hooks.place",
                "server.hooks.turns",
            },
            set(transform),
        )
        self.assertFalse(snapshot)
        self.assertIn("server.store", lifecycle_modules)
        for surface in ("server.cli", "server.mcp_surface", "server.http_surface"):
            self.assertNotIn(surface, lifecycle_modules)


#: The store a test must never touch: the default one, read before a test moves the home.
LIVE_STORE = os.path.join(os.path.expanduser("~"), ".valkama", "valkama.sqlite3")
NOTE_SESSION = "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e"


class SessionStartNoteCase(StoreCase):
    """A store where one session holds one item, claimed through the tools as an agent does."""

    def setUp(self) -> None:
        super().setUp()
        patch = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_PROTECTED_STORE": LIVE_STORE,
                # No registry there: the note reads no project root of this machine.
                "LOCALAPPDATA": os.path.join(self.home.name, "local"),
            },
        )
        patch.start()
        self.addCleanup(patch.stop)
        service.create_planning_space(self.conn, name="Note", key="NT")
        self.reference = str(
            service.create_work_item(self.conn, space="NT", title="Held over a compaction")[
                "reference"
            ]
        )
        meta = {"sessionId": NOTE_SESSION, "threadId": NOTE_SESSION}
        mcp_surface.call_tool(self.conn, "claim_work_item", {"id": self.reference}, meta=meta)
        self.conn.commit()

    def start(self, source: str | None, session: str = NOTE_SESSION) -> bytes:
        payload = {"session_id": session, "cwd": "C:/w", "hook_event_name": "SessionStart"}
        if source is not None:
            payload["source"] = source
        return json.dumps(payload).encode()

    def starts_recorded(self) -> int:
        found = self.conn.execute(
            "SELECT COUNT(*) FROM execution_events WHERE kind = 'session_start'"
        ).fetchone()
        return int(found[0])


class SessionStartNoteTests(SessionStartNoteCase):
    """When a session start is silent; the event is recorded every time."""

    def run_hook(self, client: str, stdin: bytes) -> tuple[int, bytes, str]:
        out = io.BytesIO()
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            code = entry.main([client, "session-start"], io.BytesIO(stdin), out)
        return code, out.getvalue(), err.getvalue()

    def test_a_start_with_a_new_id_or_with_nothing_held_prints_nothing(self) -> None:
        cases = [
            (client, self.start(source))
            for client in ("claude", "codex")
            for source in ("startup", "clear", "fork", None)
        ]
        cases += [
            ("claude", self.start("compact", session="holds-nothing")),
            ("codex", self.start("resume", session="holds-nothing")),
        ]
        for number, (client, stdin) in enumerate(cases, start=1):
            with self.subTest(client=client, stdin=stdin):
                code, out, err = self.run_hook(client, stdin)
                self.assertEqual((0, b"", ""), (code, out, err))
                self.assertEqual(number, self.starts_recorded())

    def test_switched_off_notices_give_no_note(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_NOTIFY": "off"}):
            code, out, _ = self.run_hook("claude", self.start("compact"))
        self.assertEqual((0, b""), (code, out))
        self.assertEqual(1, self.starts_recorded())
        # The same start with notices on is told.
        self.assertIn(self.reference.encode(), self.run_hook("claude", self.start("compact"))[1])

    def test_a_missing_store_or_one_at_another_schema_gives_no_note(self) -> None:
        other = os.path.join(self.home.name, "other", "valkama.sqlite3")
        os.makedirs(os.path.dirname(other))
        older = sqlite3.connect(other)
        older.execute(f"PRAGMA user_version = {store.STORE_SCHEMA_VERSION - 1}")
        older.close()
        missing = os.path.join(self.home.name, "missing", "valkama.sqlite3")
        os.makedirs(os.path.dirname(missing))
        for path in (missing, other):
            with self.subTest(path=path), mock.patch.dict(os.environ, {"VALKAMA_DB": path}):
                code, out, err = self.run_hook("codex", self.start("resume"))
                # No note is tried, so no failed read is reported either.
                self.assertEqual((0, b"", ""), (code, out, err))
                # The store cannot take the event, so it waits in the spool.
                self.assertEqual(1, len(spool.pending(spool.directory(path))))
        self.assertFalse(os.path.exists(missing))

    def test_a_resume_after_an_exit_is_told_what_the_sweep_took_meanwhile(self) -> None:
        meta = {"sessionId": NOTE_SESSION, "threadId": NOTE_SESSION}
        stepped = str(service.create_work_item(self.conn, space="NT", title="Stepped")["reference"])
        applied = mcp_surface.call_tool(
            self.conn,
            "apply_work_item_changes",
            {"id": stepped, "checklist": {"items": ["Only step"]}},
            meta=meta,
        )
        step = applied["applied"]["checklist"][0]["item_id"]
        mcp_surface.call_tool(
            self.conn, "claim_work_item_checklist_item", {"id": stepped, "item_id": step}, meta=meta
        )
        self.conn.commit()
        ended = {"session_id": NOTE_SESSION, "hook_event_name": "SessionEnd", "reason": "other"}
        stdin = io.BytesIO(json.dumps(ended).encode())
        self.assertEqual(0, entry.main(["claude", "session-end"], stdin, io.BytesIO()))
        self.assertEqual("ended", self.session(NOTE_SESSION)["status"])
        # The exit was long enough ago for the sweep to release what the session held.
        self.conn.execute(
            "UPDATE sessions SET ended_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-13 hours')"
            " WHERE id = ?",
            (NOTE_SESSION,),
        )
        self.assertEqual(2, service.expire_leases(self.conn))
        self.conn.commit()

        code, out, err = self.run_hook("claude", self.start("resume"))
        self.assertEqual((0, ""), (code, err))
        self.assertEqual(
            "\n".join(
                (
                    "Valkama now: this session holds no open item.",
                    f"No longer held by you: {stepped} and {self.reference}.",
                    "Current: read an item only for what this note leaves out.",
                )
            ),
            json.loads(out)["hookSpecificOutput"]["additionalContext"],
        )
        # The start was recorded before the note was read, and still the losses stand.
        self.assertEqual(1, self.starts_recorded())
        # Once the session calls again, what it lost is behind that call.
        mcp_surface.call_tool(
            self.conn,
            "apply_work_item_changes",
            {"id": stepped, "comment": {"body": "Back to it"}},
            meta=meta,
        )
        self.conn.commit()
        self.assertEqual((0, b""), self.run_hook("claude", self.start("compact"))[:2])

    def test_a_note_that_fails_costs_only_the_note(self) -> None:
        with mock.patch.object(held_note, "note", side_effect=sqlite3.OperationalError("busy")):
            code, out, err = self.run_hook("claude", self.start("resume"))
        self.assertEqual((0, b""), (code, out))
        self.assertIn("busy", err)
        self.assertEqual(1, self.starts_recorded())


class SessionStartNoteProcessTests(SessionStartNoteCase):
    """The note as a client reads it, from the real entry point."""

    def hook(self, client: str, stdin: bytes) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, os.path.join(ROOT, "valkama.py"), "hook", client, "session-start"],
            input=stdin,
            capture_output=True,
            env={**os.environ},
            timeout=60,
            check=False,
        )

    def test_a_resume_or_a_compaction_prints_the_note_as_one_json_answer(self) -> None:
        cases = [
            (client, source) for client in ("claude", "codex") for source in ("resume", "compact")
        ]
        for number, (client, source) in enumerate(cases, start=1):
            with self.subTest(client=client, source=source):
                done = self.hook(client, self.start(source))
                self.assertEqual(0, done.returncode, done.stderr[:400])
                self.assertEqual(b"", done.stderr)
                answer = json.loads(done.stdout)
                self.assertEqual({"hookSpecificOutput"}, set(answer))
                self.assertEqual(
                    {"hookEventName", "additionalContext"}, set(answer["hookSpecificOutput"])
                )
                self.assertEqual("SessionStart", answer["hookSpecificOutput"]["hookEventName"])
                text = answer["hookSpecificOutput"]["additionalContext"]
                self.assertLessEqual(len(text), 600)
                self.assertIn(f"- {self.reference} «Held over a compaction», Dev.", text)
                self.assertEqual(number, self.starts_recorded())

    def end(self, client: str, session: str = NOTE_SESSION) -> None:
        """The session end every normal exit fires before a later `--resume`."""

        payload = {"session_id": session, "hook_event_name": "SessionEnd", "reason": "other"}
        done = subprocess.run(
            [sys.executable, os.path.join(ROOT, "valkama.py"), "hook", client, "session-end"],
            input=json.dumps(payload).encode(),
            capture_output=True,
            env={**os.environ},
            timeout=60,
            check=False,
        )
        self.assertEqual((0, b"", b""), (done.returncode, done.stdout, done.stderr))

    def test_a_session_that_ended_is_told_at_its_first_resume(self) -> None:
        # Besides the claim, the session holds a step of another item, by its own call.
        meta = {"sessionId": NOTE_SESSION, "threadId": NOTE_SESSION}
        stepped = str(
            service.create_work_item(self.conn, space="NT", title="Held by a step")["reference"]
        )
        applied = mcp_surface.call_tool(
            self.conn,
            "apply_work_item_changes",
            {"id": stepped, "checklist": {"items": ["First step", "Second step"]}},
            meta=meta,
        )
        step = applied["applied"]["checklist"][0]["item_id"]
        mcp_surface.call_tool(
            self.conn, "claim_work_item_checklist_item", {"id": stepped, "item_id": step}, meta=meta
        )
        self.conn.commit()
        for client in ("claude", "codex"):
            with self.subTest(client=client):
                self.end(client)
                # The end leaves the session `ended`, so its lease reads stale until it is back.
                self.assertEqual("ended", self.session(NOTE_SESSION)["status"])
                done = self.hook(client, self.start("resume"))
                self.assertEqual((0, b""), (done.returncode, done.stderr))
                self.assertNotEqual(b"", done.stdout, "the first resume after an end is told")
                text = json.loads(done.stdout)["hookSpecificOutput"]["additionalContext"]
                self.assertIn("this session holds 2 open items:", text)
                self.assertIn(f"- {self.reference} «Held over a compaction», Dev.", text)
                self.assertIn(f"- {stepped} «Held by a step»", text)
                self.assertIn("held by a condition. Next condition 0/2: «First step».", text)
                self.assertEqual("active", self.session(NOTE_SESSION)["status"])

    def test_a_session_that_ended_holding_nothing_is_not_told_at_its_resume(self) -> None:
        for client in ("claude", "codex"):
            with self.subTest(client=client):
                self.end(client, session="holds-nothing")
                self.assertEqual("ended", self.session("holds-nothing")["status"])
                done = self.hook(client, self.start("resume", session="holds-nothing"))
                self.assertEqual((0, b"", b""), (done.returncode, done.stdout, done.stderr))
                self.assertEqual("active", self.session("holds-nothing")["status"])

    def test_only_a_start_that_gets_a_note_loads_what_the_note_reads(self) -> None:
        script = (
            "import io, json, sys\n"
            "from server.hooks import entry\n"
            "def loaded(event, **fields):\n"
            "    given = {'session_id': sys.argv[1], 'cwd': 'C:/w', **fields}\n"
            "    out = io.BytesIO()\n"
            "    entry.main(['claude', event], io.BytesIO(json.dumps(given).encode()), out)\n"
            "    return out.getvalue().decode(), sorted(m for m in sys.modules if m.startswith('server.'))\n"
            "sys.stdout.write(json.dumps([\n"
            "    loaded('post-tool-use', tool_name='Read'),\n"
            "    loaded('session-start', source='startup'),\n"
            "    loaded('session-start', source='compact'),\n"
            "]))\n"
        )
        done = subprocess.run(
            [sys.executable, "-c", script, NOTE_SESSION],
            capture_output=True,
            cwd=ROOT,
            env={**os.environ},
            timeout=60,
            check=True,
        )
        (_, at_call), (quiet, at_startup), (told, at_compact) = json.loads(done.stdout)
        # The lifecycle write loads the store, and planning's own store modules with
        # it; what only the note reads loads for a start the note answers.
        self.assertNotIn("server.planning.held", at_call)
        self.assertNotIn("server.planning.held", at_startup)
        self.assertIn("server.planning.held", at_compact)
        self.assertNotIn("server.hooks.held_note", at_call)
        self.assertEqual("", quiet)
        self.assertIn(self.reference, told)
        for surface in ("server.cli", "server.mcp_surface", "server.http_surface"):
            self.assertNotIn(surface, at_compact)


def agent_launch(**overrides: object) -> dict:
    """A `PostToolUse` input for the Agent tool, as the hook reference documents it.

    The background shape: the tool answers at launch with `async_launched`, and
    both the prompt and the description are in the input twice.
    """

    payload: dict = {
        "session_id": "S",
        "prompt_id": "550e8400-e29b-41d4-a716-446655440000",
        "transcript_path": "D:/transcripts/S.jsonl",
        "cwd": "C:/work",
        "permission_mode": "default",
        "hook_event_name": "PostToolUse",
        "tool_name": "Agent",
        "tool_use_id": "toolu_01ABC",
        "tool_input": {
            "description": "Проверить экспорт",
            "prompt": "prompt-needle",
            "subagent_type": "Explore",
        },
        "tool_response": {
            "status": "async_launched",
            "agentId": "a4d2c8f1e0b3a297",
            "description": "description-from-the-answer",
            "prompt": "prompt-needle",
            "outputFile": "D:/output-needle",
        },
    }
    payload.update(overrides)
    return payload


#: The answer of an Agent call the session waited for: it comes once the agent stopped.
FOREGROUND = {"status": "completed", "agentId": "a4d2c8f1e0b3a297"}


def launch_event(uid: str = UID_A, at: str = "2026-10-31T10:00:00.000Z", **overrides: object):
    return normalize.lifecycle_event(
        "claude", "post-tool-use", agent_launch(**overrides), event_uid=uid, occurred_at=at
    )


class AgentLaunchNormalizeTests(unittest.TestCase):
    """What the launch of an agent keeps: its short description and its id, in one input."""

    def test_the_description_and_the_agent_id_come_from_one_input(self) -> None:
        record = launch_event()
        assert record is not None
        self.assertEqual("agent_launch", record.kind)
        self.assertEqual("PostToolUse", record.hook_event)
        self.assertEqual("a4d2c8f1e0b3a297", record.agent_id)
        self.assertEqual("Проверить экспорт", record.label)
        self.assertEqual("Explore", record.agent_type)

    def test_the_prompt_and_the_answer_are_never_kept(self) -> None:
        record = launch_event()
        assert record is not None
        line = normalize.spool_line(record, spooled_at="2026-10-31T11:00:00.000Z", reason="busy")
        self.assertNotIn(b"needle", line)
        self.assertNotIn(b"description-from-the-answer", line)

    def test_a_nested_launch_names_the_child_not_the_agent_that_spawned_it(self) -> None:
        record = launch_event(agent_id="the-spawner", agent_type="the-spawner-type")
        assert record is not None
        self.assertEqual("a4d2c8f1e0b3a297", record.agent_id)
        self.assertEqual("Explore", record.agent_type)

    def test_a_foreground_answer_binds_the_same_way(self) -> None:
        record = launch_event(tool_response={"status": "completed", "agentId": "fore"})
        assert record is not None
        self.assertEqual(("fore", "Проверить экспорт"), (record.agent_id, record.label))

    def test_the_answers_status_is_kept_only_as_one_it_reads(self) -> None:
        """`completed` says the agent stopped, `async_launched` that it runs on."""

        for status, kept in {
            "completed": "completed",
            "async_launched": "async_launched",
            "remote_launched": None,
            "Completed": None,
            None: None,
            7: None,
        }.items():
            with self.subTest(repr(status)):
                record = launch_event(tool_response={"status": status, "agentId": "a1"})
                assert record is not None
                self.assertEqual(kept, record.reason)

    def test_the_former_tool_name_is_the_same_tool(self) -> None:
        record = launch_event(tool_name="Task")
        assert record is not None
        self.assertEqual("a4d2c8f1e0b3a297", record.agent_id)

    def test_an_input_that_does_not_name_an_agent_records_nothing(self) -> None:
        cases: dict[str, dict] = {
            "another tool": {"tool_name": "Bash"},
            "no response": {"tool_response": None},
            "a text response": {"tool_response": "done"},
            "no id": {"tool_response": {"status": "async_launched"}},
            "an id that is not text": {"tool_response": {"agentId": 7}},
            "another hook": {"hook_event_name": "PreToolUse"},
            "no session": {"session_id": None},
        }
        for name, overrides in cases.items():
            with self.subTest(name):
                self.assertIsNone(launch_event(**overrides))

    def test_a_launch_with_no_usable_description_still_names_the_agent(self) -> None:
        for name, tool_input in {
            "no input": None,
            "not text": {"description": 7},
            "only space": {"description": " \n\t "},
        }.items():
            with self.subTest(name):
                record = launch_event(tool_input=tool_input)
                assert record is not None
                self.assertEqual("a4d2c8f1e0b3a297", record.agent_id)
                self.assertIsNone(record.label)

    def test_codex_has_no_such_event(self) -> None:
        self.assertIsNone(
            normalize.lifecycle_event(
                "codex",
                "post-tool-use",
                agent_launch(),
                event_uid=UID_A,
                occurred_at="2026-10-31T10:00:00.000Z",
            )
        )


class AgentLabelTextTests(unittest.TestCase):
    """A label is one short line whatever the description held."""

    def test_line_breaks_become_one_space_and_controls_disappear(self) -> None:
        self.assertEqual("one two three", normalize.agent_label("  one\r\ntwo\t\x07three\n"))

    def test_line_separators_and_invisible_format_marks_are_gone(self) -> None:
        self.assertEqual("a b c", normalize.agent_label("a\u2028b\u2029c"))
        self.assertEqual("abc", normalize.agent_label("a\u202eb\u200dc"))

    def test_a_lone_surrogate_cannot_reach_the_store(self) -> None:
        self.assertEqual("ab", normalize.agent_label("a\ud800b"))

    def test_a_long_description_is_cut_and_says_so(self) -> None:
        label = normalize.agent_label("x" * 300)
        assert label is not None
        self.assertEqual(normalize.LIMITS["label"], len(label))
        self.assertEqual("x" * (normalize.LIMITS["label"] - 1) + "…", label)

    def test_a_description_at_the_limit_is_whole(self) -> None:
        whole = "x" * normalize.LIMITS["label"]
        self.assertEqual(whole, normalize.agent_label(whole))

    def test_nothing_readable_is_no_label(self) -> None:
        for value in ("", " \n ", "\x07", None, 7, ["a"]):
            with self.subTest(repr(value)):
                self.assertIsNone(normalize.agent_label(value))


class AgentLaunchIngestTests(StoreCase):
    """What a launch does to the rows: a label on the agent's row and nothing else."""

    def write(self, *records: normalize.HookEvent | None) -> None:
        events = [(record, None) for record in records if record is not None]
        ingest.write(self.light(), events, delivery="direct")
        self.conn.commit()

    def start(
        self, uid: str = UID_B, at: str = "2026-10-31T10:00:01.000Z", agent: str = ""
    ) -> None:
        self.write(
            lifecycle(
                event="subagent-start",
                uid=uid,
                at=at,
                agent_id=agent or "a4d2c8f1e0b3a297",
                agent_type="Explore",
            )
        )

    def row(self, agent: str = "a4d2c8f1e0b3a297") -> sqlite3.Row | None:
        return self.session(sessions.subagent_session_id("S", agent))

    def test_the_label_lands_on_the_agents_row(self) -> None:
        self.start()
        self.write(launch_event())
        row = self.row()
        assert row is not None
        self.assertEqual("Проверить экспорт", row["label"])
        self.assertEqual(("active", "S"), (row["status"], row["parent_session_id"]))

    def test_parallel_launches_each_keep_their_own_label(self) -> None:
        self.start(UID_B, agent="one")
        self.start(UID_C, agent="two")
        # The answers arrive the other way round: nothing here depends on order.
        self.write(
            launch_event(
                "00000000-0000-4000-8000-0000000000d1",
                tool_input={"description": "second"},
                tool_response={"status": "async_launched", "agentId": "two"},
            ),
            launch_event(
                "00000000-0000-4000-8000-0000000000d2",
                tool_input={"description": "first"},
                tool_response={"status": "async_launched", "agentId": "one"},
            ),
        )
        one, two = self.row("one"), self.row("two")
        assert one is not None and two is not None
        self.assertEqual(("first", "second"), (one["label"], two["label"]))

    def test_a_label_arriving_first_makes_the_row_the_start_then_finds(self) -> None:
        self.write(launch_event())
        row = self.row()
        assert row is not None
        self.assertEqual(("Проверить экспорт", "a4d2c8f1e0b3a297"), (row["label"], row["agent_id"]))
        self.assertEqual(("S", "active"), (row["parent_session_id"], row["status"]))
        self.start()
        row = self.row()
        assert row is not None
        self.assertEqual("Проверить экспорт", row["label"])

    def test_a_late_label_is_kept_and_moves_no_time(self) -> None:
        """The launch is the parent's act: a spooled one drained later still names the agent."""

        self.start(at="2026-10-31T10:05:00.000Z")
        self.write(launch_event(at="2026-10-31T10:00:00.000Z"))
        row = self.row()
        assert row is not None
        self.assertEqual("Проверить экспорт", row["label"])
        self.assertEqual("2026-10-31T10:05:00Z", row["last_seen"])

    def test_a_label_after_the_agent_ended_keeps_it_ended_at_its_own_time(self) -> None:
        """A foreground agent's answer comes after its stop and is not a sign of its life."""

        self.start(at="2026-10-31T10:00:00.000Z")
        self.write(
            lifecycle(
                event="subagent-stop",
                uid=UID_C,
                at="2026-10-31T10:04:00.000Z",
                agent_id="a4d2c8f1e0b3a297",
            )
        )
        self.write(launch_event(at="2026-10-31T10:04:02.000Z", tool_response=FOREGROUND))
        row = self.row()
        assert row is not None
        self.assertEqual("Проверить экспорт", row["label"])
        self.assertEqual("ended", row["status"])
        self.assertEqual("2026-10-31T10:04:00Z", row["ended_at"])
        self.assertEqual("2026-10-31T10:04:00Z", row["last_seen"])

    def test_a_label_delivered_before_the_agents_own_events_leaves_them_their_say(self) -> None:
        """A foreground agent's answer names it at 10:04:02; its own start and stop wait.

        The spool delivers them in the order they happened; a direct stop can still
        land before a start the spool held, so both orders are taken. How an event
        arrives changes nothing in what it does, so each is written as it comes.
        """

        agent = "a4d2c8f1e0b3a297"
        for round_, start_first in enumerate((True, False)):
            with self.subTest(start_first=start_first):
                session = f"fore-{round_}"
                start = lifecycle(
                    event="subagent-start",
                    session_id=session,
                    uid=numbered_uid(round_, 1),
                    at="2026-10-31T10:00:00.000Z",
                    agent_id=agent,
                    agent_type="Explore",
                )
                stop = lifecycle(
                    event="subagent-stop",
                    session_id=session,
                    uid=numbered_uid(round_, 2),
                    at="2026-10-31T10:04:00.000Z",
                    agent_id=agent,
                )
                self.write(
                    launch_event(
                        numbered_uid(round_, 0),
                        at="2026-10-31T10:04:02.000Z",
                        session_id=session,
                        tool_response=FOREGROUND,
                    )
                )
                row_id = sessions.subagent_session_id(session, agent)
                for record in (start, stop) if start_first else (stop, start):
                    self.write(record)
                    row = self.session(row_id)
                    assert row is not None
                    # Between its two events the agent is still not running: the
                    # answer said it had stopped by 10:04:02.
                    self.assertEqual("ended", row["status"])
                row = self.session(row_id)
                assert row is not None
                self.assertEqual(
                    (
                        "Проверить экспорт",
                        "ended",
                        "2026-10-31T10:00:00Z",
                        "2026-10-31T10:04:00Z",
                        "2026-10-31T10:04:00Z",
                    ),
                    (
                        row["label"],
                        row["status"],
                        row["started_at"],
                        row["ended_at"],
                        row["last_seen"],
                    ),
                )

    def test_a_foreground_label_whose_agents_stop_is_lost_never_shows_it_running(self) -> None:
        """The answer says the agent stopped; a start that happened before it reopens nothing.

        The start is taken a second before the answer and inside the answer's own second,
        where only the events' milliseconds tell which came first.
        """

        agent = "a4d2c8f1e0b3a297"
        for round_, started in enumerate(("2026-10-31T10:04:01.000Z", "2026-10-31T10:04:02.100Z")):
            with self.subTest(started=started):
                session = f"lost-{round_}"
                row_id = sessions.subagent_session_id(session, agent)
                self.write(
                    launch_event(
                        numbered_uid(round_, 0),
                        at="2026-10-31T10:04:02.400Z",
                        session_id=session,
                        tool_response=FOREGROUND,
                    )
                )
                row = self.session(row_id)
                assert row is not None
                self.assertEqual(
                    ("ended", "2026-10-31T10:04:02Z"), (row["status"], row["ended_at"])
                )
                self.write(
                    lifecycle(
                        event="subagent-start",
                        session_id=session,
                        uid=numbered_uid(round_, 1),
                        at=started,
                        agent_id=agent,
                        agent_type="Explore",
                    )
                )
                row = self.session(row_id)
                assert row is not None
                self.assertEqual(
                    ("Проверить экспорт", "ended", started[:19] + "Z", started[:19] + "Z"),
                    (row["label"], row["status"], row["started_at"], row["last_seen"]),
                )

    def test_a_foreground_answer_ends_a_running_agent_whose_stop_was_lost(self) -> None:
        """The agent's start went in directly; its stop is lost or still in the spool.

        The answer of 10:04:02.400 says the agent had stopped by then, so its row ends at
        that time, and a stop delivered later still says when it ended. An agent one of
        whose own events happened after the answer was continued, and still runs.
        """

        agent = "a4d2c8f1e0b3a297"
        for round_, continued in enumerate((False, True)):
            with self.subTest(continued=continued):
                session = f"running-{round_}"
                row_id = sessions.subagent_session_id(session, agent)
                self.write(
                    lifecycle(
                        event="subagent-start",
                        session_id=session,
                        uid=numbered_uid(round_, 0),
                        at="2026-10-31T10:00:01.000Z",
                        agent_id=agent,
                        agent_type="Explore",
                    )
                )
                if continued:
                    self.write(
                        lifecycle(
                            event="notification",
                            session_id=session,
                            uid=numbered_uid(round_, 1),
                            at="2026-10-31T10:04:02.600Z",
                            agent_id=agent,
                            notification_type="permission_prompt",
                        )
                    )
                self.write(
                    launch_event(
                        numbered_uid(round_, 2),
                        at="2026-10-31T10:04:02.400Z",
                        session_id=session,
                        tool_response=FOREGROUND,
                    )
                )
                row = self.session(row_id)
                assert row is not None
                expected = ("active", None) if continued else ("ended", "2026-10-31T10:04:02Z")
                self.assertEqual(
                    ("Проверить экспорт", *expected), (row["label"], row["status"], row["ended_at"])
                )
                if continued:
                    continue
                self.write(
                    lifecycle(
                        event="subagent-stop",
                        session_id=session,
                        uid=numbered_uid(round_, 3),
                        at="2026-10-31T10:04:00.000Z",
                        agent_id=agent,
                    )
                )
                row = self.session(row_id)
                assert row is not None
                self.assertEqual(
                    ("ended", "2026-10-31T10:04:00Z", "2026-10-31T10:00:01Z"),
                    (row["status"], row["ended_at"], row["started_at"]),
                )

    def test_a_start_after_a_foreground_answer_is_a_run_of_its_own(self) -> None:
        """An agent continued after its call answered runs again: the answer was before it."""

        self.write(launch_event(at="2026-10-31T10:04:02.000Z", tool_response=FOREGROUND))
        self.start(at="2026-10-31T10:06:00.000Z")
        row = self.row()
        assert row is not None
        self.assertEqual(("active", None), (row["status"], row["ended_at"]))

    def test_a_launch_with_no_status_it_reads_prepares_the_row_as_before(self) -> None:
        """Only `completed` says the agent stopped; a line an earlier build spooled has none."""

        self.write(launch_event(tool_response={"agentId": "a4d2c8f1e0b3a297"}))
        row = self.row()
        assert row is not None
        self.assertEqual("active", row["status"])

    def test_a_background_launch_named_before_its_start_runs_and_ends_by_its_own_events(
        self,
    ) -> None:
        self.write(launch_event(at="2026-10-31T10:00:00.400Z"))
        row = self.row()
        assert row is not None
        self.assertEqual(("active", None), (row["status"], row["ended_at"]))
        self.start(at="2026-10-31T10:00:00.700Z")
        row = self.row()
        assert row is not None
        self.assertEqual(
            ("Проверить экспорт", "active", None, "2026-10-31T10:00:00Z"),
            (row["label"], row["status"], row["ended_at"], row["last_seen"]),
        )
        self.write(
            lifecycle(
                event="subagent-stop",
                uid=UID_C,
                at="2026-10-31T10:03:00.000Z",
                agent_id="a4d2c8f1e0b3a297",
            )
        )
        row = self.row()
        assert row is not None
        self.assertEqual(
            ("Проверить экспорт", "ended", "2026-10-31T10:00:00Z", "2026-10-31T10:03:00Z"),
            (row["label"], row["status"], row["started_at"], row["ended_at"]),
        )

    def test_an_agents_start_is_its_own_earliest_event_not_its_labels_time(self) -> None:
        """A background launch at 09:59:59.950 names an agent that starts at 10:00:00.050.

        The launch's second says when the parent reported it, not when the agent ran:
        it stands only until one of the agent's own events is known. Taken in each order
        the launch and the start reach the store: a stop after a known start leaves the
        start's time, and a start the spool held behind its stop still moves it back.
        """

        agent = "a4d2c8f1e0b3a297"
        orders = (
            ("launch", "start", "stop"),
            ("start", "launch"),
            ("launch", "stop", "start"),
        )
        for round_, order in enumerate(orders):
            with self.subTest(order=order):
                session = f"early-{round_}"
                records = {
                    "launch": launch_event(
                        numbered_uid(round_, 0), at="2026-10-31T09:59:59.950Z", session_id=session
                    ),
                    "start": lifecycle(
                        event="subagent-start",
                        session_id=session,
                        uid=numbered_uid(round_, 1),
                        at="2026-10-31T10:00:00.050Z",
                        agent_id=agent,
                        agent_type="Explore",
                    ),
                    "stop": lifecycle(
                        event="subagent-stop",
                        session_id=session,
                        uid=numbered_uid(round_, 2),
                        at="2026-10-31T10:03:00.000Z",
                        agent_id=agent,
                    ),
                }
                row_id = sessions.subagent_session_id(session, agent)
                started = []
                for name in order:
                    self.write(records[name])
                    row = self.session(row_id)
                    assert row is not None
                    started.append(row["started_at"])
                if order[0] == "launch":
                    # Before any of its own events, the launch's time is all there is.
                    self.assertEqual("2026-10-31T09:59:59Z", started[0])
                self.assertEqual(
                    ("Проверить экспорт", "2026-10-31T10:00:00Z"), (row["label"], started[-1])
                )

    def test_a_top_level_launch_restores_only_the_callers_session_location(self) -> None:
        self.write(launch_event())
        parent = self.session("S")
        assert parent is not None
        self.assertEqual(
            ("D:/transcripts/S.jsonl", "C:/work"), (parent["transcript_path"], parent["cwd"])
        )
        self.write(
            launch_event(
                UID_B,
                at="2026-10-31T10:00:01.000Z",
                transcript_path="D:/second/S.jsonl",
                cwd="D:/second",
            )
        )
        for index, path in enumerate(
            ("D:/second/S/subagents/agent-worker.jsonl", "D:/second/S.jsonl"), 2
        ):
            nested = launch_event(
                numbered_uid(4, index),
                at=f"2026-10-31T10:00:0{index}.000Z",
                agent_id="worker",
                cwd="D:/child",
                transcript_path=path,
            )
            assert nested is not None
            self.spool_event(nested)
            self.assertEqual(1, ingest.drain(self.conn, self.spool).inserted)
            parent = self.session("S")
            assert parent is not None
            self.assertEqual(
                ("D:/second/S.jsonl", "D:/second"), (parent["transcript_path"], parent["cwd"])
            )
            self.assertEqual(f"2026-10-31T10:00:0{index}Z", parent["last_seen"])

    def test_a_legacy_launch_in_the_spool_does_not_assign_the_unknown_callers_folder(self) -> None:
        self.write(launch_event())
        launch = launch_event(UID_B, at="2026-10-31T10:00:02.000Z", cwd="D:/second")
        assert launch is not None
        self.spool_event(launch)
        self.assertEqual(1, ingest.drain(self.conn, self.spool).inserted)
        parent = self.session("S")
        assert parent is not None
        self.assertEqual("D:/second", parent["cwd"])
        # Before the original caller was distinguished, only the id of the
        # launched agent and the caller's location survived in a spool line.
        old = launch_event(UID_C, at="2026-10-31T10:00:03.000Z", cwd="D:/child")
        assert old is not None
        self.spool_event(replace(old, source=None))
        self.assertEqual(1, ingest.drain(self.conn, self.spool).inserted)
        parent = self.session("S")
        assert parent is not None
        self.assertEqual(
            ("D:/second", "2026-10-31T10:00:03Z"), (parent["cwd"], parent["last_seen"])
        )

    def test_a_child_stop_can_supply_its_missing_parents_journal_but_not_its_folder(self) -> None:
        self.write(
            lifecycle(
                "claude",
                "subagent-stop",
                session_id="S",
                agent_id="worker",
                cwd="D:/child",
                transcript_path="D:/second/S.jsonl",
                agent_transcript_path="D:/second/S/subagents/agent-worker.jsonl",
            )
        )
        parent = self.session("S")
        assert parent is not None
        self.assertEqual(("D:/second/S.jsonl", ""), (parent["transcript_path"], parent["cwd"]))

    def test_a_launch_is_a_sign_of_life_of_the_parent(self) -> None:
        self.write(launch_event())
        parent = self.session("S")
        assert parent is not None
        self.assertEqual("2026-10-31T10:00:00Z", parent["last_seen"])

    def test_no_label_leaves_the_row_alone(self) -> None:
        self.start()
        self.write(launch_event(tool_input={"description": "named"}))
        self.write(launch_event(UID_C, tool_input=None))
        row = self.row()
        assert row is not None
        self.assertEqual("named", row["label"])

    def test_the_append_only_history_never_holds_the_label(self) -> None:
        """A label may carry private data, and `execution_events` can never be edited."""

        self.write(launch_event())
        for event in self.events():
            self.assertNotIn("Проверить экспорт", [str(value) for value in tuple(event)])
        launched = [event for event in self.events() if event["kind"] == "agent_launch"]
        self.assertEqual(["a4d2c8f1e0b3a297"], [event["agent_id"] for event in launched])

    def test_a_replay_changes_nothing(self) -> None:
        self.start()
        self.write(launch_event())
        self.conn.execute(
            "UPDATE sessions SET label = 'kept' WHERE id = ?",
            (sessions.subagent_session_id("S", "a4d2c8f1e0b3a297"),),
        )
        self.conn.commit()
        self.write(launch_event())
        row = self.row()
        assert row is not None
        self.assertEqual("kept", row["label"])

    def test_a_spooled_launch_is_delivered_with_its_label(self) -> None:
        record = launch_event()
        assert record is not None
        self.spool_event(record)
        result = ingest.drain(self.light(), self.spool)
        self.conn.commit()
        self.assertEqual((1, 0), (result.inserted, result.rejected))
        row = self.row()
        assert row is not None
        self.assertEqual("Проверить экспорт", row["label"])

    def test_a_spool_line_without_a_label_still_reads(self) -> None:
        record = lifecycle(event="subagent-start", agent_id="a4d2c8f1e0b3a297")
        line = json.loads(
            normalize.spool_line(record, spooled_at="2026-10-31T11:00:00.000Z", reason="busy")
        )
        line.pop("label", None)
        self.assertIsNotNone(normalize.read_spool_line(line))

    def test_a_label_that_could_not_have_been_written_is_set_aside(self) -> None:
        record = launch_event()
        assert record is not None
        line = json.loads(
            normalize.spool_line(record, spooled_at="2026-10-31T11:00:00.000Z", reason="busy")
        )
        for name, value in {
            "two lines": "one\ntwo",
            "too long": "x" * (normalize.LIMITS["label"] + 1),
            "not text": ["x"],
        }.items():
            with self.subTest(name):
                self.assertIsNone(normalize.read_spool_line({**line, "label": value}))

    def test_a_launch_status_reads_back_and_one_it_could_not_write_is_set_aside(self) -> None:
        record = launch_event(tool_response={"status": "completed", "agentId": "a1"})
        assert record is not None
        line = json.loads(
            normalize.spool_line(record, spooled_at="2026-10-31T11:00:00.000Z", reason="busy")
        )
        self.assertEqual((record, "2026-10-31T11:00:00.000Z"), normalize.read_spool_line(line))
        self.assertIsNotNone(normalize.read_spool_line({**line, "reason": None}))
        self.assertIsNone(normalize.read_spool_line({**line, "reason": "remote_launched"}))


class AgentLaunchEntryTests(StoreCase):
    def test_the_hook_prints_nothing_and_says_nothing_of_the_label(self) -> None:
        out, err = io.BytesIO(), io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            code = entry.main(
                ["claude", "post-tool-use"],
                io.BytesIO(json.dumps(agent_launch()).encode("utf-8")),
                out,
            )
        self.assertEqual((0, b"", ""), (code, out.getvalue(), err.getvalue()))
        self.conn.commit()
        row = self.session(sessions.subagent_session_id("S", "a4d2c8f1e0b3a297"))
        assert row is not None
        self.assertEqual("Проверить экспорт", row["label"])

    def test_a_failure_while_recording_does_not_repeat_the_label(self) -> None:
        err = io.StringIO()
        with (
            mock.patch.object(sys, "stderr", err),
            mock.patch.object(ingest, "deliver", side_effect=OSError("disk full")),
        ):
            entry.main(
                ["claude", "post-tool-use"],
                io.BytesIO(json.dumps(agent_launch()).encode("utf-8")),
                io.BytesIO(),
            )
        self.assertIn("disk full", err.getvalue())
        self.assertNotIn("Проверить экспорт", err.getvalue())


if __name__ == "__main__":
    unittest.main()
