"""What a step tells the timeline, and how the timeline divides the clock's time.

Every transcript here is made up: ids, times, commands and texts are invented. Records
are written in the key order the clients write them, since a hook record is read by its
keys and not parsed whole.
"""

from __future__ import annotations

import dataclasses
import datetime as dt
import itertools
import json
import re
import unittest
from collections.abc import Iterable

from server.hooks.turns import ASKS
from server.telemetry import liveness
from server.telemetry.usage_clock import BACKGROUND, GAP, LEFT_OUT, WORK, Clock
from server.telemetry.usage_collect import steps_of
from server.telemetry.usage_commands import CLASSES, LINT, PROGRAM, SEARCH, TEST, VCS
from server.telemetry.usage_ledger import Ledger
from server.telemetry.usage_pauses import requests_of
from server.telemetry.usage_steps import Call, Compaction, Hook, Ran, Step
from server.telemetry.usage_targets import CLAUDE, CODEX, Target
from server.telemetry.usage_timeline import (
    CALL,
    COMPACTION,
    HOOK,
    HUMAN_NOTICE,
    HUMAN_PARENT,
    HUMAN_PERMISSION,
    HUMAN_PROMPT,
    HUMAN_QUESTION,
    MODEL,
    STATES,
    TOOL,
    CallRow,
    SavedLayoutError,
    StateRow,
    Timeline,
)

SESSION = "0f0f0f0f-0000-4000-8000-00000000000f"
OTHER_SESSION = "0e0e0e0e-0000-4000-8000-00000000000e"
THREAD = "0a1b2c3d-0000-4000-8000-000000000001"
START = dt.datetime(2030, 3, 4, 9, 0, 0, tzinfo=dt.UTC)
#: Text no record may leave anywhere the timeline or the clock keeps it.
MARKER = "zqmarker7319"
#: Liveness from before the run to long after it, with one hole a pause lies across.
TICKS = [(-3600.0, 1200.0), (1700.0, 100_000.0)]
#: A short word as `usage_sources.subject` keeps one, with an MCP server and tool.
_WORD = re.compile(r"[A-Za-z0-9_.:/+-]{1,128}")


def at(seconds: float) -> float:
    return (START + dt.timedelta(seconds=seconds)).timestamp()


def stamp(seconds: float) -> str:
    moment = START + dt.timedelta(seconds=seconds)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _line(row: dict) -> bytes:
    return json.dumps(row, separators=(",", ":")).encode()


class Claude:
    """A Claude transcript's lines, a session's or a subagent's."""

    def __init__(self, session: str = SESSION, agent: str = "") -> None:
        self.lines: list[bytes] = []
        self.session = session
        self.agent = agent
        self._ids = 0

    def _id(self) -> str:
        self._ids += 1
        return f"00000000-0000-4000-8000-{self._ids:012d}"

    def _record(self, seconds: float, kind: str, **fields: object) -> None:
        row: dict[str, object] = {"parentUuid": self._id(), "isSidechain": bool(self.agent)}
        if self.agent:
            row["agentId"] = self.agent
        row.update(type=kind, **fields)
        row.update(uuid=self._id(), timestamp=stamp(seconds), sessionId=self.session)
        self.lines.append(_line(row))

    def prompt(self, seconds: float, text: str = "do it", origin: str | None = "human") -> None:
        fields: dict[str, object] = {"message": {"role": "user", "content": text}}
        if origin is not None:
            fields["origin"] = {"kind": origin}
        self._record(seconds, "user", **fields)

    def reply(self, seconds: float, *calls: tuple[str, str, dict], stop: str | None = None) -> None:
        content = [
            {"type": "tool_use", "id": ident, "name": name, "input": arguments}
            for ident, name, arguments in calls
        ] or [{"type": "text", "text": f"said {MARKER}"}]
        self._ids += 1
        message = {
            "id": f"msg_{self._ids}",
            "role": "assistant",
            "model": "claude-opus-5-5",
            "content": content,
            "stop_reason": stop or ("tool_use" if calls else None),
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }
        self._record(seconds, "assistant", message=message)

    def end_turn(self, seconds: float) -> None:
        self.reply(seconds, stop="end_turn")

    def result(self, seconds: float, ident: str, **result: object) -> None:
        content = [{"type": "tool_result", "tool_use_id": ident, "content": f"out {MARKER}"}]
        fields: dict[str, object] = {"message": {"role": "user", "content": content}}
        if result:
            fields["toolUseResult"] = result
        self._record(seconds, "user", **fields)

    def notice(self, seconds: float, task: str) -> None:
        text = f"<task-notification><task-id>{task}</task-id><status>completed</status>"
        self.prompt(seconds, text + "</task-notification>", origin="task-notification")

    def hook(
        self,
        seconds: float,
        name: str,
        call: str,
        milliseconds: int,
        *,
        kind: str = "hook_success",
        command: str = f"python C:/hooks/{MARKER}/guard.py --{MARKER}",
        session: str | None = None,
    ) -> None:
        attachment: dict[str, object] = {
            "type": kind,
            "hookName": name,
            "toolUseID": call,
            "hookEvent": name.split(":")[0],
        }
        if kind == "hook_cancelled":
            attachment.update(command=command, durationMs=milliseconds)
            attachment.update(timedOut=True, timeoutMs=milliseconds)
        else:
            output = {"stdout": f"said {MARKER}", "stderr": "", "exitCode": 0}
            if kind == "hook_success":
                output = {"content": MARKER, **output}
            attachment.update(output, command=command, durationMs=milliseconds)
        row = {
            "parentUuid": self._id(),
            "isSidechain": bool(self.agent),
            "attachment": attachment,
            "type": "attachment",
            "uuid": self._id(),
            "timestamp": stamp(seconds),
            "cwd": f"C:/{MARKER}",
            "sessionId": session or self.session,
        }
        self.lines.append(_line(row))

    def system(self, seconds: float, subtype: str, **fields: object) -> None:
        self._record(seconds, "system", subtype=subtype, content=MARKER, **fields)

    def target(self) -> Target:
        return Target(self.session, self.agent, CLAUDE, "C:/x/main.jsonl")


class Codex:
    """A Codex rollout's lines."""

    def __init__(self, thread: str = THREAD, parent: str = "") -> None:
        self.lines: list[bytes] = []
        self.thread = thread
        meta: dict[str, object] = {"id": thread, "session_id": parent or thread}
        if parent:
            meta["parent_thread_id"] = parent
        self.row(0, "session_meta", meta)

    def row(self, seconds: float, kind: str, payload: dict) -> None:
        self.lines.append(
            _line({"timestamp": stamp(seconds), "ordinal": 0, "type": kind, "payload": payload})
        )

    def started(self, seconds: float, initiator: str | None = None) -> None:
        attribution = {
            "turn_trigger": "composer",
            "initiating_agent_path": initiator,
            "parent_turn_id": None,
        }
        self.row(seconds, "event_msg", {"type": "task_started", "turn_attribution": attribution})

    def complete(self, seconds: float) -> None:
        self.row(seconds, "event_msg", {"type": "task_complete", "duration_ms": 1})

    def message(self, seconds: float) -> None:
        content = [{"type": "output_text", "text": f"said {MARKER}"}]
        self.row(
            seconds, "response_item", {"type": "message", "role": "assistant", "content": content}
        )

    def call(self, seconds: float, ident: str, name: str, **fields: object) -> None:
        kind = "custom_tool_call" if name == "exec" else "function_call"
        payload = {"type": kind, "call_id": ident, "name": name, **fields}
        self.row(seconds, "response_item", payload)

    def output(self, seconds: float, ident: str, name: str = "exec") -> None:
        kind = "custom_tool_call_output" if name == "exec" else "function_call_output"
        self.row(seconds, "response_item", {"type": kind, "call_id": ident, "output": MARKER})

    def item(self, start: float, end: float, item: dict) -> None:
        payload = {
            "type": "item_completed",
            "thread_id": self.thread,
            "turn_id": "turn-1",
            "item": item,
            "started_at_ms": int(at(start) * 1000),
            "completed_at_ms": int(at(end) * 1000),
        }
        self.row(end, "event_msg", payload)

    def command(self, start: float, end: float, ident: str, argv: list[str]) -> None:
        item = {
            "type": "CommandExecution",
            "id": ident,
            "command": argv,
            "cwd": f"C:/{MARKER}",
            "aggregated_output": MARKER,
            "exit_code": 0,
        }
        self.item(start, end, item)

    def target(self, agent: str = "") -> Target:
        return Target(self.thread, agent, CODEX, "C:/x/rollout.jsonl")


@dataclasses.dataclass
class Read:
    steps: list[Step]
    clock: Clock
    ledger: Ledger
    timeline: Timeline
    heard: list[tuple[float, float, str]]


def read(
    lines: list[bytes],
    target: Target,
    *,
    child: bool = False,
    attention: Iterable[tuple[float, str | None]] = (),
    ticks: list[tuple[float, float]] | None = None,
) -> Read:
    """The lines read as the collector reads them, with a timeline on the clock."""

    steps = steps_of(lines, target, {})
    seen = [(at(start), at(end)) for start, end in (TICKS if ticks is None else ticks)]
    coverage = liveness.Coverage(seen)
    ledger = Ledger([], {}, coverage, frozenset().__contains__, lambda _at: (None, None))
    clock = Clock({}, coverage, ledger, lambda _agent: True, child=child)
    timeline = Timeline(clock)
    heard: list[tuple[float, float, str]] = []

    def sink(start: float, end: float, klass: str) -> None:
        heard.append((start, end, klass))
        timeline.span(start, end, klass)

    clock.sink = sink
    events = sorted((at(seconds), reason) for seconds, reason in attention)
    for step in steps:
        while events and events[0][0] <= step.at:
            moment, reason = events.pop(0)
            # As the collector marks the clock: a notice with no type or a waiting one.
            if reason is None or reason in ASKS:
                timeline.attention(reason)
                clock.mark_attention(moment)
        clock.feed(step)
        timeline.step(step)
    return Read(steps, clock, ledger, timeline, heard)


def _relative(rows: list[StateRow]) -> list[tuple[float, float, str]]:
    base = START.timestamp()
    return [(round(row.start - base, 3), round(row.end - base, 3), row.state) for row in rows]


def _calls(timeline: Timeline) -> dict[str | None, CallRow]:
    return {row.ident: row for row in timeline.calls() if row.kind == CALL}


def claude_run() -> Claude:
    """A session that goes through every state Claude Code has (see `CLAUDE_STATES`)."""

    run = Claude()
    run.prompt(0)
    run.reply(10, ("call-test", "Bash", {"command": f"cd C:/{MARKER} && pytest -q {MARKER}"}))
    run.hook(11, "PreToolUse:Bash", "call-test", 500)
    run.result(40, "call-test")
    run.hook(41, "PostToolUse:Bash", "call-test", 300, kind="hook_cancelled")
    run.system(70, "compact_boundary", compactMetadata={"trigger": "auto", "durationMs": 20000})
    run.reply(80, ("call-ask", "AskUserQuestion", {"questions": [MARKER]}))
    run.result(180, "call-ask")
    run.reply(190, ("call-push", "Bash", {"command": f"git push {MARKER}"}))
    run.result(260, "call-push")
    run.reply(270, ("call-list", "PowerShell", {"command": f"Get-ChildItem {MARKER}"}))
    run.result(330, "call-list")
    run.reply(340, ("call-agent", "Agent", {"prompt": MARKER}))
    run.result(600, "call-agent")
    bash = {"command": f"sleep 100; echo {MARKER}", "run_in_background": True}
    run.reply(610, ("call-wait", "Bash", bash))
    run.result(612, "call-wait", backgroundTaskId="task-1", stdout="", stderr="")
    run.end_turn(620)
    run.notice(900, "task-1")
    run.end_turn(910)
    run.prompt(2000)
    run.end_turn(2800)
    run.hook(2805, "Stop", "not-a-call", 400, kind="hook_non_blocking_error")
    run.system(2806, "stop_hook_summary")
    return run


#: Attention for `claude_run`: a permission prompt, then a notice with no type.
CLAUDE_ATTENTION: list[tuple[float, str | None]] = [(195, "permission_prompt"), (275, None)]

#: What `claude_run` is, stretch by stretch.
CLAUDE_STATES = [
    (0, 10, MODEL),
    (10, 40, TOOL),
    (40, 50, MODEL),
    (50, 70, COMPACTION),
    (70, 80, MODEL),
    (80, 180, HUMAN_QUESTION),
    (180, 190, MODEL),
    (190, 195, TOOL),
    (195, 260, HUMAN_PERMISSION),
    (260, 270, MODEL),
    (270, 275, TOOL),
    (275, 330, HUMAN_NOTICE),
    (330, 340, MODEL),
    (340, 600, "subagent"),
    (600, 610, MODEL),
    (610, 612, TOOL),
    (612, 620, MODEL),
    (620, 900, BACKGROUND),
    (900, 910, MODEL),
    (910, 1200, HUMAN_PROMPT),
    (1200, 1700, GAP),
    (1700, 2000, HUMAN_PROMPT),
    (2000, 2800, "external"),
    (2800, 2806, MODEL),
]


def codex_run() -> Codex:
    """A rollout that goes through every state Codex has (see `CODEX_STATES`)."""

    run = Codex()
    run.started(0)
    run.call(10, "call-exec", "exec", input=f"run('{MARKER}')")
    run.command(12, 30, "cmd-test", ["bash", "-lc", f"pytest -q {MARKER}"])
    run.command(15, 38, "cmd-lint", ["pwsh", "-Command", f"ruff check {MARKER}"])
    run.item(31, 35, {"type": "McpToolCall", "id": "mcp-1", "server": "kb", "tool": "find"})
    run.output(40, "call-exec")
    run.item(50, 60, {"type": "ContextCompaction", "id": "compact-1"})
    run.message(70)
    run.call(80, "call-ask", "request_user_input", arguments=json.dumps({"q": MARKER}))
    run.output(200, "call-ask", "request_user_input")
    run.call(210, "call-agent", "wait_agent", arguments="{}")
    run.output(400, "call-agent", "wait_agent")
    run.complete(410)
    run.started(2000)
    run.message(2800)
    run.complete(2810)
    return run


CODEX_STATES = [
    (0, 10, MODEL),
    (10, 40, TOOL),
    (40, 50, MODEL),
    (50, 60, COMPACTION),
    (60, 80, MODEL),
    (80, 200, HUMAN_QUESTION),
    (200, 210, MODEL),
    (210, 400, "subagent"),
    (400, 410, MODEL),
    (410, 1200, HUMAN_PROMPT),
    (1200, 1700, GAP),
    (1700, 2000, HUMAN_PROMPT),
    (2000, 2800, "external"),
    (2800, 2810, MODEL),
]


def both_runs() -> list[tuple[str, Claude | Codex, list[tuple[float, str | None]]]]:
    """Each client's run of every state, with the notices it is marked with."""

    return [("claude", claude_run(), CLAUDE_ATTENTION), ("codex", codex_run(), [])]


class StepTest(unittest.TestCase):
    """What a step carries for the timeline: the call, its command's class, hooks, compaction."""

    def test_a_claude_call_carries_its_tool_and_a_shell_command_its_class_and_program(
        self,
    ) -> None:
        run = Claude()
        run.reply(
            1,
            ("a", "Bash", {"command": "git status"}),
            ("b", "PowerShell", {"command": "Get-ChildItem -Recurse"}),
            ("c", "Read", {"file_path": "C:/x.txt"}),
            ("d", "mcp__kb__find", {"query": "x"}),
        )
        (step,) = steps_of(run.lines, run.target(), {})
        self.assertEqual(list(step.calls), ["a", "b", "c", "d"])
        self.assertEqual(
            step.tools,
            (
                Call("Bash", VCS, "git"),
                Call("PowerShell", SEARCH, "get-childitem"),
                Call("Read"),
                Call("mcp:kb/find"),
            ),
        )

    def test_a_hook_record_is_a_mark_of_the_next_step(self) -> None:
        run = Claude()
        run.reply(1, ("a", "Bash", {"command": "ls"}))
        run.hook(2, "PreToolUse:Bash", "a", 250)
        run.hook(3, "PostToolUse:Bash", "a", 1500, kind="hook_cancelled")
        run.hook(4, "PostToolUse:Bash", "a", 70, kind="hook_non_blocking_error")
        run.hook(4.5, "PreToolUse:Bash", "a", 9, session=OTHER_SESSION)
        run.result(5, "a")
        first, second = steps_of(run.lines, run.target(), {})
        self.assertEqual(first.marks, ())
        self.assertEqual(
            second.marks,
            (
                Hook(at(2), 250, "PreToolUse", "Bash", "guard", False, "a"),
                Hook(at(3), 1500, "PostToolUse", "Bash", "guard", True, "a"),
                Hook(at(4), 70, "PostToolUse", "Bash", "guard", False, "a"),
            ),
        )

    def test_a_hook_record_in_another_key_order_is_read_by_its_keys(self) -> None:
        run = Claude()
        attachment = {
            "type": "hook_cancelled",
            "hookEvent": "PreToolUse",
            "toolUseID": "a",
            "hookName": "PreToolUse:Bash",
            "command": "node hooks/check.js",
            "durationMs": 40,
            "timedOut": True,
        }
        row = {
            "attachment": attachment,
            "type": "attachment",
            "sessionId": SESSION,
            "timestamp": stamp(2),
        }
        run.lines.append(_line(row))
        run.prompt(3)
        (step,) = steps_of(run.lines, run.target(), {})
        self.assertEqual(step.marks, (Hook(at(2), 40, "PreToolUse", "Bash", "check", True, "a"),))

    def test_a_hook_without_a_zone_uses_the_journal_clock(self) -> None:
        run = Claude()
        run.hook(2, "PreToolUse:Bash", "a", 40)
        row = json.loads(run.lines[-1])
        row["timestamp"] = stamp(2).removesuffix("Z")
        run.lines[-1] = _line(row)
        run.prompt(3)
        (step,) = steps_of(run.lines, run.target(), {})
        self.assertEqual(step.marks, (Hook(at(2), 40, "PreToolUse", "Bash", "guard", False, "a"),))

    def test_a_hook_record_with_no_duration_is_no_mark(self) -> None:
        run = Claude()
        attachment = {"type": "hook_success", "hookName": "Stop", "toolUseID": "x"}
        run.lines.append(
            _line(
                {
                    "attachment": attachment,
                    "type": "attachment",
                    "timestamp": stamp(1),
                    "sessionId": SESSION,
                }
            )
        )
        run.prompt(2)
        (step,) = steps_of(run.lines, run.target(), {})
        self.assertEqual(step.marks, ())

    def test_a_compact_boundary_is_a_compaction_up_to_its_moment(self) -> None:
        run = Claude()
        run.system(100, "compact_boundary", compactMetadata={"durationMs": 30000})
        (step,) = steps_of(run.lines, run.target(), {})
        self.assertEqual(step.marks, (Compaction(at(70), at(100)),))

    def test_codex_items_are_whole_calls_and_compactions(self) -> None:
        run = Codex()
        run.started(0)
        run.command(1, 3, "cmd-1", ["bash", "-lc", "npx eslint src"])
        run.item(4, 5, {"type": "McpToolCall", "id": "mcp-1", "server": "kb", "tool": "find"})
        run.item(6, 8, {"type": "ContextCompaction", "id": "c-1"})
        run.item(6, 8, {"type": "Reasoning", "id": "r-1"})
        run.message(9)
        steps = steps_of(run.lines, run.target(), {})
        self.assertEqual(
            steps[-1].marks,
            (
                Ran("cmd-1", Call("exec_command", LINT, "eslint"), at(1), at(3)),
                Ran("mcp-1", Call("mcp:kb/find"), at(4), at(5)),
                Compaction(at(6), at(8)),
            ),
        )

    def test_an_older_codex_shell_call_carries_its_commands_class(self) -> None:
        run = Codex()
        run.call(1, "c1", "shell", arguments=json.dumps({"command": ["bash", "-lc", "pytest"]}))
        run.call(2, "c2", "exec", input="run()")
        first, second = steps_of(run.lines, run.target(), {})[-2:]
        self.assertEqual(first.tools, (Call("shell", TEST, "pytest"),))
        self.assertEqual(second.tools, (Call("exec"),))

    def test_no_text_of_a_record_stays_and_each_kept_word_passes_its_pattern(self) -> None:
        for name, run, attention in both_runs():
            with self.subTest(name):
                self.assertTrue(any(MARKER.encode() in line for line in run.lines))
                done = read(run.lines, run.target(), attention=attention)
                kept = [
                    repr(done.steps),
                    json.dumps(done.clock.state()),
                    repr(done.ledger.memo()),
                    repr(done.timeline.states()),
                    repr(done.timeline.calls()),
                ]
                for text in kept:
                    self.assertNotIn(MARKER, text)
                rows = done.timeline.calls()
                self.assertGreater(len(rows), 3)
                for row in rows:
                    for word in (row.tool, row.hook_event, row.hook_matcher):
                        if word is not None:
                            self.assertRegex(word, _WORD)
                    if row.command_class is not None:
                        self.assertIn(row.command_class, CLASSES)
                    if row.program is not None:
                        self.assertRegex(row.program, PROGRAM)


class SinkTest(unittest.TestCase):
    """The clock tells its sink each stretch it decides, and keeps what it kept before."""

    def test_what_the_sink_hears_adds_up_to_what_the_clock_and_ledger_keep(self) -> None:
        hole = claude_run()
        for name, run, attention in [
            *both_runs(),
            ("claude, a hole in the work", hole, CLAUDE_ATTENTION),
        ]:
            ticks = [(-3600.0, 400.0), (700.0, 100_000.0)] if run is hole else None
            with self.subTest(name):
                done = read(run.lines, run.target(), attention=attention, ticks=ticks)
                heard: dict[str, float] = {}
                for start, end, klass in done.heard:
                    self.assertLess(start, end)
                    heard[klass] = heard.get(klass, 0.0) + end - start
                for klass in LEFT_OUT:
                    self.assertAlmostEqual(heard.get(klass, 0.0), done.clock.left_out[klass])
                rows = done.ledger.closed + done.ledger.rows
                self.assertAlmostEqual(heard[WORK], sum(row.seconds for row in rows))
                self.assertGreater(done.clock.left_out[GAP], 0)
                # The stretches follow each other with nothing missing between them.
                for before, after in itertools.pairwise(done.heard):
                    self.assertEqual(before[1], after[0])
                assert done.clock.first is not None and done.clock.high is not None
                self.assertEqual(done.heard[0][0], done.clock.first)
                self.assertEqual(done.heard[-1][1], done.clock.high)

    def test_a_clock_with_no_sink_reads_the_same(self) -> None:
        run = claude_run()
        steps = steps_of(run.lines, run.target(), {})
        kept = []
        for sink in (None, lambda _start, _end, _klass: None):
            coverage = liveness.Coverage([(at(a), at(b)) for a, b in TICKS])
            ledger = Ledger([], {}, coverage, frozenset().__contains__, lambda _at: (None, None))
            clock = Clock({}, coverage, ledger, lambda _agent: True, sink=sink)
            for step in steps:
                clock.feed(step)
            rows = ledger.closed + ledger.rows
            kept.append((clock.state(), [dataclasses.astuple(row) for row in rows]))
        self.assertEqual(kept[0], kept[1])

    def test_the_holes_of_a_stretch_add_up_to_what_holes_within_counts(self) -> None:
        coverage = liveness.Coverage([(0.0, 100.0), (400.0, 500.0), (520.0, 1000.0)])
        for start, end in [(50.0, 900.0), (-50.0, 450.0), (410.0, 600.0), (-90.0, -10.0)]:
            with self.subTest((start, end)):
                holes = coverage.holes(start, end)
                total = sum(hole_end - hole_start for hole_start, hole_end in holes)
                self.assertAlmostEqual(total, coverage.holes_within(start, end))
        self.assertEqual(coverage.holes(50.0, 900.0), [(100.0, 400.0)])
        self.assertEqual(liveness.Coverage([]).holes(0.0, 1000.0), [])


class TimelineTest(unittest.TestCase):
    def test_every_state_of_claude_code(self) -> None:
        run = claude_run()
        done = read(run.lines, run.target(), attention=CLAUDE_ATTENTION)
        self.assertEqual(_relative(done.timeline.states()), CLAUDE_STATES)

    def test_every_state_of_codex(self) -> None:
        run = codex_run()
        done = read(run.lines, run.target())
        self.assertEqual(_relative(done.timeline.states()), CODEX_STATES)

    def test_a_pause_before_a_turn_the_main_agent_started_is_waiting_for_it(self) -> None:
        claude = Claude(agent="a0a0a0a0a0a0a0a0a")
        claude.prompt(0, origin=None)
        claude.end_turn(10)
        claude.prompt(500, "go on", origin="coordinator")
        claude.end_turn(510)
        codex = Codex("0a1b2c3d-0000-4000-8000-000000000002", parent=THREAD)
        codex.started(0, initiator="/main")
        codex.complete(10)
        codex.started(500, initiator="/main")
        codex.message(510)
        for name, lines, target in [
            ("claude", claude.lines, claude.target()),
            ("codex", codex.lines, codex.target(agent=codex.thread)),
        ]:
            with self.subTest(name):
                done = read(lines, target, child=True)
                self.assertEqual(
                    _relative(done.timeline.states()),
                    [(0, 10, MODEL), (10, 500, HUMAN_PARENT), (500, 510, MODEL)],
                )

    def test_a_notice_of_a_type_that_waits_for_nobody_stops_nothing(self) -> None:
        run = Claude()
        run.prompt(0)
        run.reply(10, ("a", "Bash", {"command": "ls"}))
        run.result(60, "a")
        done = read(run.lines, run.target(), attention=[(20, "idle_prompt")])
        self.assertEqual(_relative(done.timeline.states()), [(0, 10, MODEL), (10, 60, TOOL)])

    def test_a_notice_about_a_question_alone_is_the_question(self) -> None:
        # Claude Code sends a `permission_prompt` some seconds after it asks. With another
        # call open beside the question it may be about either and stays a permission.
        question: tuple[str, str, dict] = ("ask", "AskUserQuestion", {"questions": []})
        beside = ("run", "Bash", {"command": "ls"})
        plan: tuple[str, str, dict] = ("plan", "ExitPlanMode", {})
        for calls, reason, noticed in (
            ((question,), "permission_prompt", HUMAN_QUESTION),
            ((question,), None, HUMAN_NOTICE),
            ((question, beside), "permission_prompt", HUMAN_PERMISSION),
            ((beside,), "permission_prompt", HUMAN_PERMISSION),
            ((plan,), "permission_prompt", HUMAN_PERMISSION),
        ):
            with self.subTest(calls=[call[1] for call in calls], reason=reason):
                run = Claude()
                run.prompt(0)
                run.reply(10, *calls)
                for call in calls:
                    run.result(100, call[0])
                done = read(run.lines, run.target(), attention=[(16, reason)])
                *_, last = _relative(done.timeline.states())
                self.assertEqual(last[1:], (100, noticed))

    def test_the_state_track_covers_every_state_and_the_clocks_whole_time(self) -> None:
        seen: set[str] = set()
        for _name, run, attention in both_runs():
            done = read(run.lines, run.target(), attention=attention)
            rows = done.timeline.states()
            seen.update(row.state for row in rows)
            assert done.clock.first is not None and done.clock.high is not None
            self.assertEqual(rows[0].start, done.clock.first)
            self.assertEqual(rows[-1].end, done.clock.high)
            for before, after in itertools.pairwise(rows):
                self.assertEqual(before.end, after.start)
                self.assertNotEqual(before.state, after.state)
        # A main agent's wait is a child run's, which the test above reads.
        self.assertEqual(seen, set(STATES) - {HUMAN_PARENT})

    def test_each_hook_has_its_measured_extent_and_keeps_its_call_id(self) -> None:
        run = claude_run()
        rows = read(run.lines, run.target(), attention=CLAUDE_ATTENTION).timeline.calls()
        tested = _calls_by_ident(rows)["call-test"]
        self.assertEqual((tested.hook_before_ms, tested.hook_after_ms), (500, 300))
        self.assertTrue(tested.hook_timed_out)
        before, after, hook = [row for row in rows if row.kind == HOOK]
        self.assertEqual((before.hook_event, before.ident), ("PreToolUse", "call-test"))
        self.assertEqual((before.start, before.end), (at(10.5), at(11)))
        self.assertEqual((after.hook_event, after.ident), ("PostToolUse", "call-test"))
        self.assertAlmostEqual(after.start, at(40.7))
        self.assertEqual(after.end, at(41))
        self.assertEqual(
            (hook.hook_event, hook.hook_matcher, hook.program, hook.hook_timed_out),
            ("Stop", None, "guard", False),
        )
        self.assertAlmostEqual(hook.start, at(2804.6))
        self.assertEqual(hook.end, at(2805))

    def test_each_call_row_says_what_it_is_and_how_long_it_ran(self) -> None:
        run = claude_run()
        calls = _calls(read(run.lines, run.target(), attention=CLAUDE_ATTENTION).timeline)
        tested = calls["call-test"]
        self.assertEqual(
            (tested.tool, tested.command_class, tested.program), ("Bash", TEST, "pytest")
        )
        self.assertEqual((tested.start, tested.end, tested.ran_seconds), (at(10), at(40), 30))
        self.assertEqual(
            (calls["call-list"].command_class, calls["call-list"].program),
            (SEARCH, "get-childitem"),
        )
        self.assertEqual(
            (calls["call-ask"].tool, calls["call-ask"].command_class), ("AskUserQuestion", None)
        )
        self.assertTrue(calls["call-wait"].background)
        self.assertEqual(calls["call-wait"].background_end, at(900))

    def test_a_kept_timeline_of_another_layout_is_refused_before_the_clock_hears_it(
        self,
    ) -> None:
        run = Claude()
        run.prompt(0)
        run.reply(10, ("long", "Bash", {"command": "sleep 40"}))
        kept = read(run.lines, run.target()).timeline.saved()
        self.assertEqual(["long"], kept["open"])
        self.assertTrue(kept["pieces"])
        layouts = {
            "a row of one field more": {**kept, "rows": [[*row, None] for row in kept["rows"]]},
            "a row of one field less": {**kept, "rows": [row[:-1] for row in kept["rows"]]},
            "a piece of one field more": {
                **kept,
                "pieces": [[*piece, None] for piece in kept["pieces"]],
            },
            "an open call with no row": {**kept, "rows": []},
        }
        for name, saved in layouts.items():
            with self.subTest(name):
                clock = _clock()
                with self.assertRaises(SavedLayoutError):
                    Timeline(clock, saved)
                self.assertIsNone(clock.sink)
                self.assertIsNone(clock.ledger.on_close)
        # The layout it keeps itself is the one it goes on from.
        clock = _clock()
        self.assertEqual(kept, Timeline(clock, json.loads(json.dumps(kept))).saved())
        self.assertIsNotNone(clock.sink)


def _clock() -> Clock:
    coverage = liveness.Coverage([(at(start), at(end)) for start, end in TICKS])
    ledger = Ledger([], {}, coverage, frozenset().__contains__, lambda _at: (None, None))
    return Clock({}, coverage, ledger, lambda _agent: True)


def _calls_by_ident(rows: list[CallRow]) -> dict[str | None, CallRow]:
    return {row.ident: row for row in rows if row.kind == CALL}


class HeldTest(unittest.TestCase):
    """Each moment of `tool` goes to the open call that ends last (O4)."""

    def _held(self, done: Read) -> dict[str | None, float]:
        return {row.ident: row.held_seconds for row in done.timeline.calls() if row.kind == CALL}

    def _tool_seconds(self, done: Read) -> float:
        return sum(row.end - row.start for row in done.timeline.states() if row.state == TOOL)

    def test_of_two_parallel_calls_the_one_that_ends_later_holds_them_both(self) -> None:
        run = Claude()
        run.prompt(0)
        run.reply(10, ("short", "Read", {}), ("long", "Bash", {"command": "pytest"}))
        run.result(20, "short")
        run.result(50, "long")
        done = read(run.lines, run.target())
        self.assertEqual(self._held(done), {"short": 0.0, "long": 40.0})
        self.assertEqual(done.timeline.unheld[TOOL], 0.0)
        self.assertEqual(sum(self._held(done).values()), self._tool_seconds(done))
        # "Ran" is each call's own time, which parallel calls spend together.
        calls = _calls(done.timeline)
        self.assertEqual((calls["short"].ran_seconds, calls["long"].ran_seconds), (10, 40))
        self.assertEqual(calls["short"].holds, [])
        self.assertEqual(
            [(span.start, span.end, span.state) for span in calls["long"].holds],
            [(at(10), at(50), TOOL)],
        )

    def test_of_two_calls_that_end_together_the_earlier_started_holds(self) -> None:
        run = Claude()
        run.prompt(0)
        run.reply(10, ("first", "Bash", {"command": "ls"}))
        run.reply(15, ("second", "Bash", {"command": "ls"}))
        content = [
            {"type": "tool_result", "tool_use_id": "first", "content": "ok"},
            {"type": "tool_result", "tool_use_id": "second", "content": "ok"},
        ]
        run._record(30, "user", message={"role": "user", "content": content})
        done = read(run.lines, run.target())
        self.assertEqual(self._held(done), {"first": 20.0, "second": 0.0})

    def test_a_codex_command_holds_the_call_that_runs_it(self) -> None:
        run = codex_run()
        done = read(run.lines, run.target())
        held = self._held(done)
        # exec runs 10..40: its commands 12..30 and 15..38 and an MCP call 31..35.
        self.assertEqual(
            held,
            {
                "call-exec": 2.0 + 2.0,
                "cmd-test": 3.0,
                "cmd-lint": 23.0,
                "mcp-1": 0.0,
                "call-ask": 0.0,
                "call-agent": 0.0,
            },
        )
        self.assertEqual(sum(held.values()) + done.timeline.unheld[TOOL], self._tool_seconds(done))
        calls = _calls(done.timeline)
        self.assertEqual(
            (calls["cmd-lint"].command_class, calls["cmd-lint"].program), (LINT, "ruff")
        )
        self.assertEqual(calls["cmd-lint"].ran_seconds, 23.0)
        self.assertTrue(calls["cmd-lint"].nested)

    def test_late_completion_and_repeated_notice_end_the_same_call_once(self) -> None:
        run = Claude()
        run.prompt(0)
        run.reply(10, ("one", "Bash", {"run_in_background": True}))
        run.result(12, "one", backgroundTaskId="task-1")
        run.end_turn(200)
        notice = "<task-notification><task-id>task-1</task-id><status>completed</status></task-notification>"
        run._record(30, "queue-operation", operation="enqueue", content=notice)
        run.prompt(210)
        run.end_turn(220)
        run.notice(230, "task-1")
        done = read(run.lines, run.target())
        self.assertEqual(done.clock.background, {})
        self.assertEqual(_calls(done.timeline)["one"].background_end, at(30))
        self.assertEqual([r.background for r in requests_of(done.steps)], [False, True, False])

    def test_background_time_goes_to_the_task_whose_notice_ended_it(self) -> None:
        run = Claude()
        run.prompt(0)
        background = {"command": "sleep 500", "run_in_background": True}
        run.reply(10, ("one", "Bash", background), ("two", "Bash", background))
        run.result(12, "one", backgroundTaskId="task-1", stdout="", stderr="")
        run.result(13, "two", backgroundTaskId="task-2", stdout="", stderr="")
        run.end_turn(20)
        run.notice(300, "task-2")
        run.end_turn(310)
        run.notice(800, "task-1")
        run.end_turn(810)
        done = read(run.lines, run.target())
        calls = _calls(done.timeline)
        self.assertEqual(calls["two"].held_background_seconds, 280.0)
        self.assertEqual(calls["one"].held_background_seconds, 490.0)
        for call, expected in (("two", (20, 300)), ("one", (310, 800))):
            held = [
                (span.start, span.end) for span in calls[call].holds if span.state == BACKGROUND
            ]
            self.assertEqual(held, [tuple(map(at, expected))])
        self.assertEqual(done.timeline.unheld[BACKGROUND], 0.0)
        background_seconds = sum(
            row.end - row.start for row in done.timeline.states() if row.state == BACKGROUND
        )
        self.assertEqual(background_seconds, done.clock.left_out[BACKGROUND])
        self.assertEqual(background_seconds, 770.0)


if __name__ == "__main__":
    unittest.main()
