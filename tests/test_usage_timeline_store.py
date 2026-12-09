"""A run's timeline as the store keeps it: both tracks, written with the run's segments.

The transcripts are the made-up ones of `test_usage_timeline` and `usage_fixtures`, read by
the collector into a store of their own, so what is checked is what a reader of the store
finds: the state track against the segments and the run's row, the call track against the
state track, and the rows a second reading gives against the first.
"""

from __future__ import annotations

import itertools
import json
import sqlite3
from collections.abc import Iterator
from pathlib import Path
from unittest import mock

from server.telemetry import usage_collect, usage_rebuild
from server.telemetry.usage_commands import CLASSES, PROGRAM
from server.telemetry.usage_ledger import moment
from server.telemetry.usage_sources import STAND_IN
from server.telemetry.usage_states import (
    BACKGROUND,
    COMPACTION,
    EXTERNAL,
    GAP,
    HOOK,
    HUMAN_PARENT,
    MODEL,
    STATES,
    SUBAGENT,
    TOOL,
)
from server.telemetry.usage_timeline import CALL_ID
from tests.test_usage_timeline import (
    _WORD,
    CLAUDE_ATTENTION,
    CLAUDE_STATES,
    CODEX_STATES,
    MARKER,
    SESSION,
    THREAD,
    Claude,
    Codex,
    claude_run,
    codex_run,
)
from tests.usage_fixtures import START, Case, ClaudeRun, CodexRun, stamp

#: The states that are work: the segments' time, laid over by hooks.
WORK = (MODEL, TOOL, COMPACTION)
#: A text a record writes where its client writes an id: it holds the marker and a space and
#: a slash, so it is no token any pattern of ids takes.
_TEXT = f"{MARKER} id/"
#: A second Codex thread, whose ids are such texts.
OTHER_THREAD = "0a1b2c3d-0000-4000-8000-000000000002"
#: The column of a run's row that holds each state's time, a person's states together.
COLUMNS = {
    SUBAGENT: "subagent_seconds",
    BACKGROUND: "background_seconds",
    EXTERNAL: "external_seconds",
    GAP: "gap_seconds",
    HUMAN_PARENT: "parent_seconds",
}


def relative(text: str) -> float:
    return round(moment(text) - START.timestamp(), 3)


class TimelineCase(Case):
    def setUp(self) -> None:
        super().setUp()
        self.ticks((-3600, 1200), (1700, 3000))

    def claude(self, run: Claude, session: str = SESSION) -> Path:
        """`run`'s lines as the transcript of a session of its own."""

        path = self.session(session).path
        path.write_bytes(b"".join(line + b"\n" for line in run.lines))
        return path

    def attention(self, session: str, marks: list[tuple[float, str | None]]) -> None:
        for number, (seconds, reason) in enumerate(marks):
            self.conn.execute(
                "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
                " session_id, received_at, reason)"
                " VALUES (?, 'attention', 'confirmed', 'hook', ?, ?, ?)",
                (f"notice-{session}-{number}", session, stamp(seconds), reason),
            )
        self.conn.commit()

    def codex(self, run: Codex, thread: str = THREAD) -> Path:
        path = self.root / "codex" / "2030/03/04" / f"rollout-{thread}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"".join(line + b"\n" for line in run.lines))
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES (?, 'codex', ?, 'active', ?, ?)",
            (thread, str(path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        return path

    def run_id(self, session: str, agent: str = "") -> int:
        return int(self.run_row(session, agent)["id"])

    def states(self, session: str, agent: str = "") -> list[sqlite3.Row]:
        self.reader.row_factory = sqlite3.Row
        return self.reader.execute(
            "SELECT * FROM usage_run_states WHERE run_id = ? ORDER BY ordinal",
            (self.run_id(session, agent),),
        ).fetchall()

    def calls(self, session: str, agent: str = "") -> list[sqlite3.Row]:
        self.reader.row_factory = sqlite3.Row
        return self.reader.execute(
            "SELECT * FROM usage_run_calls WHERE run_id = ? ORDER BY ordinal",
            (self.run_id(session, agent),),
        ).fetchall()

    def track(self, session: str, agent: str = "") -> list[tuple[float, float, str]]:
        return [
            (relative(row["started_at"]), relative(row["ended_at"]), row["state"])
            for row in self.states(session, agent)
        ]

    def both(self, session: str, agent: str = "") -> tuple[list[tuple], list[tuple]]:
        """Both tracks as they are, but for the run's id."""

        return (
            [tuple(row)[1:] for row in self.states(session, agent)],
            [tuple(row)[1:] for row in self.calls(session, agent)],
        )

    def seconds_in(self, session: str, agent: str, states: tuple[str, ...]) -> float:
        return sum(
            float(row["seconds"]) for row in self.states(session, agent) if row["state"] in states
        )

    def assert_covers(self, session: str, agent: str = "") -> None:
        """O3: the rows do not overlap and cover the run's first record to its last."""

        rows = self.states(session, agent)
        run = self.run_row(session, agent)
        if not rows:
            self.assertEqual(run["first_at"], run["last_at"])
            return
        self.assertEqual(rows[0]["started_at"], run["first_at"])
        self.assertEqual(rows[-1]["ended_at"], run["last_at"])
        for before, after in itertools.pairwise(rows):
            self.assertEqual(before["ended_at"], after["started_at"])
        for row in rows:
            self.assertLessEqual(row["started_at"], row["ended_at"])

    def assert_work_is_the_segments(self, session: str, agent: str = "") -> None:
        """O1: the work states are the segments' time. A hook can relabel work it intersects."""

        work = self.seconds_in(session, agent, WORK)
        self.assertAlmostEqual(self.seconds(session, agent), work, delta=0.001)

    def assert_left_out_is_the_run_s(self, session: str, agent: str = "") -> None:
        """O2: each state that is no work is its column of the run's row."""

        run = self.run_row(session, agent)
        people = tuple(
            state for state in STATES if state.startswith("human.") and state != HUMAN_PARENT
        )
        self.assertAlmostEqual(
            float(run["human_seconds"]), self.seconds_in(session, agent, people), delta=0.001
        )
        for state, column in COLUMNS.items():
            with self.subTest(state=state):
                self.assertAlmostEqual(
                    float(run[column]), self.seconds_in(session, agent, (state,)), delta=0.001
                )


class TracksAddUpTests(TimelineCase):
    """O1, O2 and O3 for a main run of each client and for a child run."""

    def test_startup_hooks_before_a_single_record_leave_a_zero_length_state_track(self) -> None:
        run = Claude()
        run.hook(5, "SessionStart", "not-a-call", 1000)
        run.end_turn(10)
        self.claude(run)
        self.read()

        bounds = self.run_row(SESSION)
        self.assertEqual((stamp(10), stamp(10)), (bounds["first_at"], bounds["last_at"]))
        self.assertEqual([], self.track(SESSION))
        (hook,) = self.calls(SESSION)
        self.assertEqual(
            (HOOK, stamp(4), stamp(5)), (hook["kind"], hook["started_at"], hook["ended_at"])
        )
        self.assert_covers(SESSION)
        self.assert_work_is_the_segments(SESSION)

    def test_prompt_hooks_in_a_persons_pause_keep_the_pause_whole(self) -> None:
        run = Claude()
        run.end_turn(10)
        run.hook(12, "UserPromptSubmit", "not-a-call", 1000)
        run.prompt(15)
        self.claude(run)
        self.read()

        self.assertEqual([(10, 15, "human.prompt")], self.track(SESSION))
        (hook,) = self.calls(SESSION)
        self.assertEqual((HOOK, 1.0), (hook["kind"], hook["ran_seconds"]))
        self.assert_covers(SESSION)
        self.assert_work_is_the_segments(SESSION)
        self.assert_left_out_is_the_run_s(SESSION)

    def test_a_claude_session_s_tracks_are_its_segments_and_its_row(self) -> None:
        self.claude(claude_run())
        self.attention(SESSION, CLAUDE_ATTENTION)
        self.read()
        self.assertEqual(CLAUDE_STATES, self.track(SESSION))
        self.assert_covers(SESSION)
        self.assert_work_is_the_segments(SESSION)
        self.assert_left_out_is_the_run_s(SESSION)
        # The background pause and the subagent's wait are in the row, not only in the track.
        self.assertEqual(280, self.run_row(SESSION)["background_seconds"])
        self.assertEqual(260, self.run_row(SESSION)["subagent_seconds"])

    def test_a_codex_thread_s_tracks_are_its_segments_and_its_row(self) -> None:
        self.codex(codex_run())
        self.read()
        self.assertEqual(CODEX_STATES, self.track(THREAD))
        self.assert_covers(THREAD)
        self.assert_work_is_the_segments(THREAD)
        self.assert_left_out_is_the_run_s(THREAD)

    def test_a_child_thread_s_wait_for_its_parent_is_its_row_s(self) -> None:
        parent = CodexRun(self.root / "codex" / "2030/03/04" / "rollout-sess-1.jsonl", "sess-1")
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES ('sess-1', 'codex', ?, 'active', ?, ?)",
            (str(parent.path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        parent.started(1)
        parent.complete(10)
        child = CodexRun(self.root / "codex" / "2030/03/04" / "rollout-kid.jsonl", "kid", "sess-1")
        child.started(1, initiator="/main", parent_turn="turn-p1")
        child.usage_record(5, input_tokens=9, cached=0, output=1)
        child.complete(20)
        child.started(620, initiator="/main", parent_turn="turn-p2")
        child.usage_record(625, input_tokens=9, cached=0, output=1)
        child.complete(640)
        self.read()
        self.assertEqual(
            [(1, 20, MODEL), (20, 620, HUMAN_PARENT), (620, 640, MODEL)],
            self.track("sess-1", "kid"),
        )
        self.assert_covers("sess-1", "kid")
        self.assert_work_is_the_segments("sess-1", "kid")
        self.assert_left_out_is_the_run_s("sess-1", "kid")
        self.assertEqual(600, self.run_row("sess-1", "kid")["parent_seconds"])

    def test_a_claude_subagent_s_tracks_are_its_segments_and_its_row(self) -> None:
        main = ClaudeRun(self.session("sess-1").path, "sess-1")
        child = self.subagent("sess-1", "a1b2c3")
        main.prompt(0)
        main.reply(10, tools=(("call-run", "Agent"),))
        main.agent_done(60, "call-run", "a1b2c3")
        main.end_turn(70)
        child.prompt(12, origin=None)
        child.reply(20, tools=(("call-read", "Read"),))
        child.result(30, "call-read")
        child.end_turn(50)
        self.read()
        self.assertEqual(
            [(12, 20, MODEL), (20, 30, TOOL), (30, 50, MODEL)], self.track("sess-1", "a1b2c3")
        )
        for agent in ("", "a1b2c3"):
            with self.subTest(agent=agent):
                self.assert_covers("sess-1", agent)
                self.assert_work_is_the_segments("sess-1", agent)
                self.assert_left_out_is_the_run_s("sess-1", agent)
        self.assertEqual(50, self.run_row("sess-1")["subagent_seconds"])


class CallsHoldTests(TimelineCase):
    """O4: what the calls held adds up to the time of `tool` and of `background`."""

    def test_the_calls_hold_the_tool_time_and_the_background_time(self) -> None:
        self.claude(claude_run())
        self.attention(SESSION, CLAUDE_ATTENTION)
        self.read()
        calls = [row for row in self.calls(SESSION) if row["kind"] == "call"]
        # Summed over the rows themselves: keyed by id, two rows of one id would count once.
        self.assertEqual(len(calls), len({row["call_id"] for row in calls}))
        self.assertNotIn(None, [row["call_id"] for row in calls])
        self.assertAlmostEqual(
            sum(float(row["held_seconds"]) for row in calls),
            self.seconds_in(SESSION, "", (TOOL,)),
            delta=0.001,
        )
        self.assertAlmostEqual(
            sum(float(row["held_background_seconds"]) for row in calls),
            self.seconds_in(SESSION, "", (BACKGROUND,)),
            delta=0.001,
        )
        rows = {row["call_id"]: row for row in calls}
        self.assertEqual(280, rows["call-wait"]["held_background_seconds"])
        self.assertEqual(
            (500, 300, 1),
            tuple(
                rows["call-test"][key]
                for key in ("hook_before_ms", "hook_after_ms", "hook_timed_out")
            ),
        )

    def test_of_two_parallel_calls_the_one_that_ends_later_holds_both(self) -> None:
        run = Claude()
        run.prompt(0)
        run.reply(10, ("long", "Bash", {"command": "sleep 40"}), ("short", "Read", {}))
        run.result(20, "short")
        run.result(50, "long")
        run.end_turn(60)
        self.claude(run)
        self.read()
        rows = {row["call_id"]: row for row in self.calls(SESSION)}
        self.assertEqual(
            {"long": (40.0, 40.0, "wait", "sleep"), "short": (0.0, 10.0, None, None)},
            {
                ident: (
                    row["held_seconds"],
                    row["ran_seconds"],
                    row["command_class"],
                    row["program"],
                )
                for ident, row in rows.items()
            },
        )
        self.assertEqual(40.0, self.seconds_in(SESSION, "", (TOOL,)))


class ReadAgainTests(TimelineCase):
    """O7: two readings that reach the same place give the same rows, and what a later
    record says changes no row already settled."""

    def test_a_reading_in_small_chunks_and_passes_gives_the_rows_of_a_whole_one(self) -> None:
        whole, parts = (
            "0b0b0b0b-0000-4000-8000-00000000000b",
            "0c0c0c0c-0000-4000-8000-00000000000c",
        )
        lines = claude_run().lines
        for session in (whole, parts):
            self.attention(session, CLAUDE_ATTENTION)
        self.claude(_as_session(lines, whole), whole)
        self.read()
        path = self.claude(_as_session(lines[:9], parts), parts)
        with mock.patch.object(usage_collect, "CHUNK_BYTES", 1):
            self.read()
            with path.open("ab") as handle:
                handle.write(b"".join(line + b"\n" for line in _as_session(lines, parts).lines[9:]))
            self.read()
        self.assertEqual(self.both(whole), self.both(parts))
        self.assertEqual(CLAUDE_STATES, self.track(parts))

        usage_rebuild.rebuild(self.reader, self.store_path, session=parts)
        self.assertEqual(self.both(whole), self.both(parts))

    def test_a_late_notice_of_a_background_command_rewrites_no_settled_row(self) -> None:
        run = ClaudeRun(self.session("sess-1").path, "sess-1")
        run.prompt(0)
        run.reply(10, tools=(("bg1", "Bash"), ("bg2", "Bash")), background=True)
        run.background_result(11, "bg1", "task-1")
        run.background_result(12, "bg2", "task-2")
        run.end_turn(20)
        run.notice(100, tool="Bash", task="task-1")
        run.end_turn(110)
        run.prompt(400)
        run.end_turn(410)
        self.read()
        settled, settled_calls = json.loads(self.run_row()["state"])["timeline"]["numbered"]
        self.assertGreater(settled, 0)
        self.assertGreater(settled_calls, 0)
        before = self.both("sess-1")
        background = self.run_row()["background_seconds"]
        run.notice(900, tool="Bash", task="task-2")
        run.end_turn(910)
        self.read()
        after = self.both("sess-1")
        self.assertEqual(before[0][:settled], after[0][:settled])
        self.assertEqual(before[1][:settled_calls], after[1][:settled_calls])
        # The figures agree with the tracks after the late notice as well, and the pause
        # before it stays a person's: the run gains the late command's own wait alone.
        self.assert_work_is_the_segments("sess-1")
        self.assert_left_out_is_the_run_s("sess-1")
        self.assertEqual((80.0, 570.0), (background, self.run_row()["background_seconds"]))
        # The first command held the pause its notice ended, and the late one only what
        # came after its own turn.
        held = {row["call_id"]: row["held_background_seconds"] for row in self.calls("sess-1")}
        self.assertEqual({"bg1": 80.0, "bg2": 490.0}, held)

    def test_a_run_read_before_tracks_were_kept_has_none_until_it_is_read_again(self) -> None:
        self.claude(claude_run())
        self.attention(SESSION, CLAUDE_ATTENTION)
        self.read()
        expected = self.both(SESSION)
        # As a build before the tracks left it: its state names no timeline.
        run_id = self.run_id(SESSION)
        self.conn.execute(
            "UPDATE usage_runs SET state = json_remove(state, '$.timeline') WHERE id = ?", (run_id,)
        )
        self.conn.execute("DELETE FROM usage_run_states WHERE run_id = ?", (run_id,))
        self.conn.execute("DELETE FROM usage_run_calls WHERE run_id = ?", (run_id,))
        self.conn.commit()
        segments = self.seconds(SESSION)
        more = Claude()
        more.prompt(2900)
        more.end_turn(2910)
        with (self.root / "projects" / f"{SESSION}.jsonl").open("ab") as handle:
            handle.write(b"".join(line + b"\n" for line in more.lines))
        self.read()
        self.assertEqual(([], []), self.both(SESSION))
        self.assertGreater(self.seconds(SESSION), segments)

        report = usage_rebuild.rebuild(self.reader, self.store_path, session=SESSION)
        self.assertEqual([usage_rebuild.REBUILT], [line.outcome for line in report.runs])
        states, calls = self.both(SESSION)
        # The same rows but for `provisional`: the turn read later placed the last ones.
        self.assertEqual(
            [row[:-1] for row in expected[0][:-1]],
            [row[:-1] for row in states[: len(expected[0]) - 1]],
        )
        self.assertEqual(len(expected[1]), len(calls))
        self.assert_covers(SESSION)
        self.assert_work_is_the_segments(SESSION)

    def test_a_run_whose_kept_timeline_has_another_layout_is_read_again_whole(self) -> None:
        whole, parts = (
            "0d0d0d0d-0000-4000-8000-00000000000d",
            "0e0e0e0e-0000-4000-8000-00000000000e",
        )
        run = Claude()
        run.prompt(0)
        run.reply(10, ("long", "Bash", {"command": "sleep 40"}))
        first = len(run.lines)
        run.result(50, "long")
        run.end_turn(60)
        run.prompt(100)
        run.end_turn(110)
        self.claude(_as_session(run.lines, whole), whole)
        path = self.claude(_as_session(run.lines[:first], parts), parts)
        self.read()
        # As a build whose rows keep one field more left the run: its call is open.
        run_id = self.run_id(parts)
        state = json.loads(self.run_row(parts)["state"])
        self.assertEqual(["long"], state["timeline"]["open"])
        state["timeline"]["rows"] = [[*row, None] for row in state["timeline"]["rows"]]
        self.conn.execute(
            "UPDATE usage_runs SET state = ? WHERE id = ?", (json.dumps(state), run_id)
        )
        self.conn.commit()
        segments = self.seconds(parts)
        with path.open("ab") as handle:
            handle.write(
                b"".join(line + b"\n" for line in _as_session(run.lines, parts).lines[first:])
            )
        self.read()
        # The rest is read without tracks, and the run waits to be read again whole.
        self.assertEqual([], self.said)
        self.assertEqual(0, self.run_row(parts)["reading"])
        self.assertNotIn("timeline", json.loads(self.run_row(parts)["state"]))
        self.assertEqual(([], []), self.both(parts))
        self.assertGreater(self.seconds(parts), segments)

        report = usage_rebuild.rebuild(self.reader, self.store_path, session=parts)
        self.assertEqual([usage_rebuild.REBUILT], [line.outcome for line in report.runs])
        self.assertEqual(self.both(whole), self.both(parts))
        held = {row["call_id"]: row["held_seconds"] for row in self.calls(parts)}
        self.assertEqual({"long": 40.0}, held)
        self.assert_covers(parts)
        self.assert_work_is_the_segments(parts)
        self.assert_left_out_is_the_run_s(parts)


class NoTextTests(TimelineCase):
    """O10: no text of a record is in any table or in any run's state, and every word kept
    passes its pattern."""

    def test_no_table_and_no_run_s_state_holds_a_records_text(self) -> None:
        self.claude(claude_run())
        self.attention(SESSION, CLAUDE_ATTENTION)
        self.codex(codex_run())
        self.claude_with_texts_for_ids()
        self.codex(codex_with_texts_for_ids(), OTHER_THREAD)
        self.read()
        self.assertGreater(len(self.calls(SESSION)), 3)
        tables = [
            str(row[0])
            for row in self.reader.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        ]
        for table in tables:
            for row in self.reader.execute(f"SELECT * FROM {table}"):
                for value in tuple(row):
                    if isinstance(value, str):
                        self.assertNotIn(MARKER, value, table)
        runs = self.reader.execute("SELECT session_id, state FROM usage_runs").fetchall()
        self.assertEqual(4, len(runs))
        for session, state in runs:
            words = list(_strings(json.loads(state)))
            with self.subTest(session=session):
                # Every string of the state, its keys too: a word or an id's stand-in.
                for word in words:
                    self.assertNotIn(MARKER, word)
                    if not STAND_IN.fullmatch(word):
                        self.assertRegex(word, _WORD)
                # The ids that were no tokens reached the state as their stand-ins.
                stand_ins = {word for word in words if STAND_IN.fullmatch(word)}
                self.assertEqual(session in ("sess-1", OTHER_THREAD), bool(stand_ins))
        # A stand-in still pairs a call with what ends it: the background command held the
        # pause its notice ended, and no table keeps the stand-in as a client's id.
        (command,) = [row for row in self.calls("sess-1") if row["tool"] == "Bash"]
        self.assertEqual((None, 80.0), (command["call_id"], command["held_background_seconds"]))
        for session in (SESSION, THREAD):
            for row in self.calls(session):
                with self.subTest(session=session, ordinal=row["ordinal"]):
                    for word in (row["tool"], row["hook_matcher"]):
                        if word is not None:
                            self.assertRegex(word, _WORD)
                    if row["call_id"] is not None:
                        self.assertRegex(row["call_id"], CALL_ID)
                    if row["command_class"] is not None:
                        self.assertIn(row["command_class"], CLASSES)
                    if row["program"] is not None:
                        self.assertRegex(row["program"], PROGRAM)

    def claude_with_texts_for_ids(self) -> None:
        """A session whose every id is a text with the marker in it, of each kind a record
        names: a call left open at the end, a background command and its task, a subagent
        launched in the background, and a request."""

        run = ClaudeRun(self.session("sess-1").path, "sess-1")
        run.prompt(0)
        run.reply(10, tools=((f"{_TEXT}bash", "Bash"),), background=True, request=f"{_TEXT}req")
        run.background_result(11, f"{_TEXT}bash", f"{_TEXT}task")
        run.end_turn(20)
        run.notice(100, tool=f"{_TEXT}bash", task=f"{_TEXT}task")
        run.end_turn(110)
        run.prompt(190)
        run.reply(200, tools=((f"{_TEXT}agent", "Agent"),))
        run.agent_launched(201, f"{_TEXT}agent", f"{_TEXT}subagent")
        run.end_turn(210)
        run.prompt(300)
        run.reply(310, tools=((f"{_TEXT}open", "Read"),))


class LaunchTests(TimelineCase):
    """D6: a subagent's or a child thread's run names the run and the call that launched it."""

    def launched(self, session: str, agent: str) -> tuple[int | None, str | None]:
        row = self.run_row(session, agent)
        return row["parent_run_id"], row["launch_call_id"]

    def test_a_claude_subagent_names_the_call_that_ran_it_in_either_order(self) -> None:
        for first in ("parent", "child"):
            with self.subTest(first=first):
                session = f"sess-{first}"
                main = ClaudeRun(self.session(session).path, session)
                children = (self.subagent(session, "a1b2c3"), self.subagent(session, "d4e5f6"))
                for name in (first, "child" if first == "parent" else "parent"):
                    if name == "parent":
                        _launch_both(main)
                    else:
                        for child, ends in zip(children, (50, 40), strict=True):
                            child.prompt(12, origin=None)
                            child.end_turn(ends)
                    self.read()
                main_id = self.run_id(session)
                self.assertEqual((main_id, "call-run"), self.launched(session, "a1b2c3"))
                self.assertEqual((main_id, "call-bg"), self.launched(session, "d4e5f6"))
                self.assertEqual((None, None), self.launched(session, ""))

    def test_a_subagent_named_again_by_a_later_result_keeps_the_call_that_launched_it(
        self,
    ) -> None:
        for chunks in (False, True):
            with self.subTest(chunks=chunks):
                session = f"sess-{int(chunks)}"
                main = ClaudeRun(self.session(session).path, session)
                child = self.subagent(session, "a1b2c3")
                child.prompt(12, origin=None)
                child.end_turn(50)
                main.prompt(0)
                main.reply(10, tools=(("call-first", "Agent"),))
                main.agent_done(60, "call-first", "a1b2c3")
                main.end_turn(70)
                if chunks:
                    self.read()
                main.prompt(100)
                main.reply(110, tools=(("call-again", "Agent"),))
                main.agent_done(160, "call-again", "a1b2c3")
                main.end_turn(170)
                self.read()
                self.assertEqual(
                    (self.run_id(session), "call-first"), self.launched(session, "a1b2c3")
                )

    def test_a_subagent_whose_launch_never_returned_is_named_by_the_call_its_metadata_names(
        self,
    ) -> None:
        for first in ("parents", "children"):
            with self.subTest(first=first):
                session = f"sess-{first}"
                main = ClaudeRun(self.session(session).path, session)
                outer, inner, stray = (
                    self.subagent(session, agent) for agent in ("a1b2c3", "d4e5f6", "a7b8c9")
                )
                # A subagent the main run launched, and one that subagent launched in turn:
                # neither call returned, and only the client's metadata names each.
                _meta(outer, "call-out")
                _meta(inner, "call-in")
                for name in (first, "children" if first == "parents" else "parents"):
                    if name == "parents":
                        main.prompt(0)
                        main.reply(10, tools=(("call-out", "Agent"),))
                        outer.prompt(12, origin=None)
                        outer.reply(20, tools=(("call-in", "Agent"),))
                    else:
                        inner.prompt(22, origin=None)
                        inner.end_turn(40)
                        stray.prompt(22, origin=None)
                        stray.end_turn(30)
                    self.read()
                expected = {
                    "a1b2c3": (self.run_id(session), "call-out"),
                    "d4e5f6": (self.run_id(session, "a1b2c3"), "call-in"),
                    # Nothing names the call that launched it: its parent stays unknown.
                    "a7b8c9": (None, None),
                }
                self.assertEqual(
                    expected, {agent: self.launched(session, agent) for agent in expected}
                )
                # Read again whole, as `migrate 3.1` reads a store whose runs name no parent.
                self.conn.execute(
                    "UPDATE usage_runs SET parent_run_id = NULL, launch_call_id = NULL"
                    " WHERE session_id = ?",
                    (session,),
                )
                self.conn.commit()
                # The main run first, then its subagents the latest first (`usage_reread`).
                for (agent,) in self.reader.execute(
                    "SELECT agent_id FROM usage_runs WHERE session_id = ?"
                    " ORDER BY agent_id != '', id DESC",
                    (session,),
                ).fetchall():
                    usage_rebuild.rebuild(
                        self.reader, self.store_path, session=session, agent=agent
                    )
                self.assertEqual(
                    expected, {agent: self.launched(session, agent) for agent in expected}
                )

    def test_a_codex_child_names_its_parent_by_its_first_line_and_the_call_by_the_parents(
        self,
    ) -> None:
        parent = CodexRun(self.root / "codex" / "2030/03/04" / "rollout-sess-1.jsonl", "sess-1")
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES ('sess-1', 'codex', ?, 'active', ?, ?)",
            (str(parent.path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        parent.started(1)
        parent.call(2, "call-spawn", "spawn_agent")
        parent.spawned(3, "call-spawn", "kid")
        parent.output(4, "call-spawn")
        parent.complete(10)
        for thread in ("kid", "stray"):
            child = CodexRun(
                self.root / "codex" / "2030/03/04" / f"rollout-{thread}.jsonl", thread, "sess-1"
            )
            child.started(2, initiator="/main")
            child.complete(8)
        self.read()
        main_id = self.run_id("sess-1")
        self.assertEqual((main_id, "call-spawn"), self.launched("sess-1", "kid"))
        # A child no record of its parent's names: the parent its first line names, no call.
        self.assertEqual((main_id, None), self.launched("sess-1", "stray"))


def codex_with_texts_for_ids() -> Codex:
    """A rollout whose every id is a text with the marker in it: a call that runs a command,
    and a call that starts a child thread, left open with what reports it waiting for a step
    the rollout does not reach."""

    run = Codex(OTHER_THREAD)
    run.started(0)
    run.call(10, f"{_TEXT}exec", "exec", input="run()")
    run.command(12, 20, f"{_TEXT}cmd", ["bash", "-lc", "ls"])
    run.output(30, f"{_TEXT}exec")
    run.complete(40)
    run.started(100)
    run.call(110, f"{_TEXT}spawn", "spawn_agent")
    started = {"type": "SubAgentActivity", "kind": "started", "id": f"{_TEXT}spawn"}
    run.item(111, 112, {**started, "agent_thread_id": f"{_TEXT}thread"})
    run.command(113, 114, f"{_TEXT}late", ["ls"])
    return run


def _strings(value: object) -> Iterator[str]:
    """Every string a JSON value holds, the keys of its objects among them."""

    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, inner in value.items():
            yield key
            yield from _strings(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from _strings(inner)


def _meta(run: ClaudeRun, call: str) -> None:
    """The metadata the client keeps beside a subagent's transcript, naming the call that
    launched it."""

    meta = {"agentType": "general-purpose", "description": "do it", "toolUseId": call}
    run.path.parent.mkdir(parents=True, exist_ok=True)
    run.path.with_name(f"{run.path.stem}.meta.json").write_text(json.dumps(meta), encoding="utf-8")


def _launch_both(main: ClaudeRun) -> None:
    """A turn that runs one subagent to its end and launches another in the background."""

    main.prompt(0)
    main.reply(10, tools=(("call-run", "Agent"), ("call-bg", "Agent")))
    main.agent_launched(11, "call-bg", "d4e5f6")
    main.agent_done(60, "call-run", "a1b2c3")
    main.end_turn(70)


def _as_session(lines: list[bytes], session: str) -> Claude:
    """`lines` of `SESSION` written as another session's."""

    run = Claude(session)
    run.lines = [line.replace(SESSION.encode(), session.encode()) for line in lines]
    return run
