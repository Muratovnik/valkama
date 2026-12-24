"""The background reader reads stale runs again, after what is new and inside its budget.

Time inside a pass is a clock the test moves: one second per run read again, none for
anything else, so a pass of 2.5 seconds starts exactly three. A large run is read in
chunks the clock counts instead. A run is made stale the way the schema-16 upgrade
leaves every run, by its `reading` at 0.
"""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import unittest
from typing import BinaryIO
from unittest import mock

from server import store, store_backups, transcript_roots
from server.ops import doctor
from server.telemetry import (
    liveness,
    rollouts,
    usage_collect,
    usage_prices,
    usage_rebuild,
    usage_reread,
    usage_steps,
    usage_timeline,
)
from server.telemetry.usage_store import READING
from tests.usage_fixtures import HOUR, ORG_A, Case, ClaudeRun, CodexRun, advised, made, stamp, usage

#: A pass's budget: at one second per run it starts three.
BUDGET = 2.5


#: More passes than any test here needs; a reader still busy after them never ends.
MOST_PASSES = 20


def drain(reader: usage_reread.Reader, seconds: float = BUDGET) -> None:
    """Run passes until nothing is left, and fail the test when that never comes."""

    for _ in range(MOST_PASSES):
        if not reader.run_pass(lambda _line: None, seconds):
            return
    raise AssertionError(f"the reader still had work after {MOST_PASSES} passes")


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class RereadCase(Case):
    #: What the clock moves for each run read again or gone on with.
    RUN_SECONDS = 1.0

    def setUp(self) -> None:
        super().setUp()
        self.ticks((0, 3 * HOUR))
        self.history = usage_reread.Reader(self.reader, self.store_path)
        self.clock = Clock()
        patch = mock.patch("time.monotonic", self.clock)
        patch.start()
        self.addCleanup(patch.stop)
        self.attempts: list[int] = []
        real = usage_rebuild.rebuild_run

        def one_second(collector, run, *rest, **options):  # type: ignore[no-untyped-def]
            self.attempts.append(int(run["id"]))
            self.clock.now += self.RUN_SECONDS
            return real(collector, run, *rest, **options)

        patch = mock.patch.object(usage_rebuild, "rebuild_run", one_second)
        patch.start()
        self.addCleanup(patch.stop)

    def sessions(self, count: int) -> list[ClaudeRun]:
        runs = []
        for number in range(count):
            run = self.session(f"done-{number}")
            run.prompt(number * 100)
            run.end_turn(number * 100 + 30)
            runs.append(run)
        self.read()
        return runs

    def pass_(self) -> bool:
        return self.history.run_pass(self.said.append, BUDGET)

    def make_stale(self) -> None:
        self.reader.execute("UPDATE usage_runs SET reading = 0")

    def stale(self) -> set[int]:
        return {
            int(row[0])
            for row in self.reader.execute(
                "SELECT id FROM usage_runs WHERE reading < ?", (READING,)
            )
        }

    def snapshots(self) -> list[str]:
        backups = os.path.join(os.path.dirname(self.store_path), "backups")
        if not os.path.isdir(backups):
            return []
        return sorted(
            name
            for name in os.listdir(backups)
            if usage_rebuild.SNAPSHOT_LABEL in name and name.endswith(".sqlite3")
        )

    def doctor_check(self) -> dict:
        (found,) = [check for check in doctor._store_checks() if check["id"] == "usage-reading"]
        return found


class WorkOffTests(RereadCase):
    def test_every_stale_run_is_read_again_while_a_growing_file_goes_on(self) -> None:
        self.sessions(5)
        live = self.session("live")
        live.prompt(0)
        live.end_turn(20)
        self.read()
        totals = self.reader.execute("SELECT ROUND(SUM(seconds), 3) FROM usage_segments").fetchone()
        self.make_stale()
        self.assertEqual(6, len(self.stale()))
        rounds = []
        for number in range(4):
            at = HOUR + number * 600
            live.prompt(at)
            live.end_turn(at + 30)
            before = len(self.attempts)
            more = self.pass_()
            rounds.append((len(self.attempts) - before, len(self.stale()), more))
            # The new turn was read in the same pass.
            self.assertEqual(os.path.getsize(live.path), self.run_row("live")["read_offset"])
        self.assertEqual([(3, 3, True), (3, 0, False), (0, 0, False), (0, 0, False)], rounds)
        added = 4 * 30.0
        self.assertEqual(
            round(float(totals[0]) + added, 3),
            self.reader.execute("SELECT ROUND(SUM(seconds), 3) FROM usage_segments").fetchone()[0],
        )
        rows = self.reader.execute("SELECT reading, reread_at FROM usage_runs").fetchall()
        self.assertTrue(all(row[0] == READING and row[1] for row in rows))

    def test_a_session_s_main_run_is_read_again_before_its_subagents_each_once(self) -> None:
        main = self.session("sess-1")
        inner = self.subagent("sess-1", "a-inner")
        main.prompt(0)
        main.skill(10, "s1", "review")
        main.skill_loaded(20, "s1", "review")
        main.reply(30, tools=(("t1", "Agent"),))
        inner.prompt(31, origin=None)
        inner.end_turn(40)
        main.agent_done(50, "t1", "a-inner")
        main.end_turn(60)
        self.sessions(1)
        ids = {
            row["agent_id"]: row["id"]
            for row in self.reader.execute(
                "SELECT id, agent_id FROM usage_runs WHERE session_id = 'sess-1'"
            )
        }
        # As a reading before the windows left it: the subagent came later, and the main run's
        # state names no launch.
        self.assertLess(ids[""], ids["a-inner"])
        self.make_stale()
        self.reader.execute(
            "UPDATE usage_runs SET state = json_remove(state, '$.ledger.launched')"
            " WHERE agent_id = ''"
        )
        drain(self.history)

        # Each of the three runs once: none read twice.
        self.assertEqual((3, 3), (len(self.attempts), len(set(self.attempts))))
        self.assertLess(self.attempts.index(ids[""]), self.attempts.index(ids["a-inner"]))
        self.assertEqual(
            ["review"],
            json.loads(self.run_row("sess-1", "a-inner")["state"])["ledger"]["inherited"],
        )

    def test_nothing_is_read_again_while_something_new_is_left(self) -> None:
        self.sessions(2)
        self.make_stale()
        with mock.patch.object(self.history.collector, "run_pass", return_value=True):
            self.assertTrue(self.pass_())
        self.assertEqual([], self.attempts)

    def test_history_has_its_own_time_after_a_live_reading_that_used_all_of_its(self) -> None:
        self.sessions(5)
        self.make_stale()

        def all_of_it(_report, seconds):
            self.clock.now += seconds
            return False

        with mock.patch.object(self.history.collector, "run_pass", all_of_it):
            self.assertTrue(self.pass_())
        self.assertEqual(3, len(self.attempts))

    def test_the_waiting_runs_are_looked_up_once_for_many_passes(self) -> None:
        self.sessions(7)
        self.make_stale()
        lookups: list[str] = []
        self.reader.set_trace_callback(
            lambda sql: lookups.append(sql) if "ORDER BY COALESCE((SELECT main.id" in sql else None
        )
        self.addCleanup(self.reader.set_trace_callback, None)
        self.assertTrue(self.pass_())
        # Two runs the list still names: one no longer waits, and one read already waits anew.
        current, anew = sorted(self.stale())[0], self.attempts[0]
        self.reader.execute("UPDATE usage_runs SET reading = ? WHERE id = ?", (READING, current))
        self.reader.execute("UPDATE usage_runs SET reading = 0 WHERE id = ?", (anew,))
        self.assertTrue(self.pass_())
        self.assertEqual(1, len(lookups))
        drain(self.history)
        self.assertEqual(set(), self.stale())
        self.assertNotIn(current, self.attempts)
        self.assertEqual((2, 7), (self.attempts.count(anew), len(self.attempts)))

    def test_a_run_stale_meanwhile_joins_the_queue_within_a_minute(self) -> None:
        self.sessions(7)
        self.make_stale()
        self.assertTrue(self.pass_())
        newest = self.attempts[0]
        self.reader.execute("UPDATE usage_runs SET reading = 0 WHERE id = ?", (newest,))
        self.clock.now += usage_reread.WAITING_SECONDS
        self.assertTrue(self.pass_())
        self.assertEqual(newest, self.attempts[3])

    def slow_discovery(self) -> None:
        """Only history's discovery costs more than a pass, every time."""

        real = usage_collect.Finder.targets

        def slow(finder, moved, **options):
            if finder is not self.history.collector.finder:
                self.clock.now += BUDGET + 0.1
            yield from real(finder, moved, **options)

        patch = mock.patch.object(usage_collect.Finder, "targets", slow)
        patch.start()
        self.addCleanup(patch.stop)

    def test_discovery_can_spend_a_pass_without_starving_every_run(self) -> None:
        self.sessions(2)
        self.make_stale()
        self.slow_discovery()
        first, second = sorted(self.stale(), reverse=True)
        self.assertTrue(self.pass_())
        self.assertEqual([], self.attempts, "the pass expired during discovery")
        self.assertTrue(self.pass_())
        self.assertEqual([first], self.attempts)
        drain(self.history)
        self.assertEqual([first, second], self.attempts)
        self.assertEqual(set(), self.stale())
        self.assertEqual(0, self.history.refused)

    def test_a_prepared_run_cannot_bypass_new_transcript_bounds(self) -> None:
        self.sessions(1)
        self.make_stale()
        self.slow_discovery()
        self.assertTrue(self.pass_())
        with mock.patch.object(transcript_roots, "read_roots", return_value=(self.store_path,)):
            self.assertTrue(self.pass_())
            self.assertEqual([], self.attempts)
            drain(self.history)
        self.assertEqual(0, self.history.rebuilt)
        self.assertEqual("no-transcript", self.run_row("done-0")["reread_refused"])

    def test_a_prepared_run_that_grew_is_discovered_again(self) -> None:
        (run,) = self.sessions(1)
        self.make_stale()
        self.slow_discovery()
        self.assertTrue(self.pass_())
        run.prompt(HOUR)
        run.end_turn(HOUR + 30)
        self.assertTrue(self.pass_())
        self.assertEqual([], self.attempts)
        self.assertEqual(run.path.stat().st_size, self.run_row("done-0")["read_offset"])
        drain(self.history)
        self.assertEqual(1, self.history.rebuilt)
        self.assertEqual(0, self.history.refused)

    def test_no_run_starts_after_the_deadline(self) -> None:
        self.sessions(2)
        self.make_stale()
        # Nothing new is left, so only the deadline holds the stale runs back.
        with mock.patch.object(self.history.collector, "run_pass", return_value=False):
            self.assertTrue(self.history.run_pass(self.said.append, 0.0))
        self.assertEqual([], self.attempts)
        # Nor is a recovery point taken for a pass with no time to use it.
        self.assertEqual([], self.snapshots())


class RefusalTests(RereadCase):
    def test_a_refused_run_is_tried_once_and_listed_by_reason(self) -> None:
        runs = self.sessions(3)
        runs[0].path.unlink()
        self.make_stale()
        gone = self.run_row("done-0")["id"]
        for _ in range(3):
            self.pass_()
        self.assertEqual(1, self.attempts.count(gone))
        row = self.run_row("done-0")
        self.assertEqual(
            ("missing", READING, 0),
            tuple(row[k] for k in ("reread_refused", "refused_reading", "reading")),
        )
        # A new reader, as after a restart, does not try it again either.
        usage_reread.Reader(self.reader, self.store_path).run_pass(self.said.append, BUDGET)
        self.assertEqual(1, self.attempts.count(gone))
        check = self.doctor_check()
        self.assertEqual("ok", check["status"])
        self.assertEqual(
            {"current": 2, "waiting": 0, "reread": 2, "refused": "missing 1"},
            check["presentation"]["parameters"],
        )

    def test_a_run_moved_meanwhile_is_tried_again_and_not_recorded(self) -> None:
        self.sessions(1)
        self.make_stale()
        real = usage_rebuild.rebuild_run
        calls: list[str] = []

        def moved_once(collector, run, *rest, **options):  # type: ignore[no-untyped-def]
            calls.append("x")
            if len(calls) == 1:
                line = usage_rebuild.RunReport(int(run["id"]), "", "", "claude")
                line.reason = "moved"
                return line
            return real(collector, run, *rest, **options)

        with mock.patch.object(usage_rebuild, "rebuild_run", moved_once):
            self.assertTrue(self.pass_())
            self.assertIsNone(self.run_row("done-0")["reread_refused"])
            self.assertFalse(self.pass_())
        self.assertEqual(2, len(calls))
        self.assertEqual(set(), self.stale())

    def test_the_command_keeps_a_refusal_too(self) -> None:
        runs = self.sessions(2)
        runs[0].path.unlink()
        self.make_stale()
        report = usage_rebuild.rebuild(self.reader, self.store_path)
        self.assertEqual(
            ["missing"],
            [line.reason for line in report.runs if line.outcome == usage_rebuild.REFUSED],
        )
        self.assertEqual(
            {"current": 1, "waiting": 0, "reread": 1, "refused": "missing 1"},
            self.doctor_check()["presentation"]["parameters"],
        )


#: A chunk of a large run, as small as a test can make one, and what reading it costs.
CHUNK = 1500
CHUNK_SECONDS = 0.25
#: A pass's budget for a large run: four chunks.
SLICE_BUDGET = 1.0


class SlicedTests(RereadCase):
    """A stale run too large for one pass is read in slices across passes and resumed."""

    RUN_SECONDS = 0.0

    def setUp(self) -> None:
        super().setUp()
        self.big = self.session("big")
        for number in range(40):
            self.big.prompt(number * 60)
            self.big.end_turn(number * 60 + 20)
        self.live = self.session("live")
        self.live.prompt(0)
        self.live.end_turn(10)
        self.read()
        self.reader.execute("UPDATE usage_runs SET reading = 0 WHERE session_id = 'big'")
        #: Where each chunk of the large run's file was read from, in order.
        self.chunks: list[int] = []
        real = usage_collect._read_lines
        big = os.path.normcase(os.path.abspath(self.big.path))

        def timed(handle: BinaryIO, offset: int, limit: int) -> tuple[list[bytes], int, bool]:
            if os.path.normcase(os.path.abspath(handle.name)) == big:
                self.chunks.append(offset)
                self.clock.now += CHUNK_SECONDS
            return real(handle, offset, limit)

        for patch in (
            mock.patch.object(usage_collect, "CHUNK_BYTES", CHUNK),
            mock.patch.object(usage_collect, "_read_lines", timed),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.assertGreater(os.path.getsize(self.big.path), 12 * CHUNK)

    def big_segments(self) -> list[tuple]:
        rows = self.reader.execute("SELECT * FROM usage_segments WHERE session_id = 'big'")
        return sorted(
            (tuple(value for key, value in dict(row).items() if key != "id") for row in rows),
            key=repr,
        )

    def assert_as_one_go(self) -> None:
        """The run is current, and a rebuild of the same bytes in one go makes its rows."""

        self.assertEqual(READING, self.run_row("big")["reading"])
        sliced = self.big_segments()
        self.reader.execute("UPDATE usage_runs SET reading = 0 WHERE session_id = 'big'")
        report = usage_rebuild.rebuild(self.reader, self.store_path, session="big")
        self.assertFalse(report.failed, usage_rebuild.render(report))
        self.assertEqual(sliced, self.big_segments())

    def test_each_pass_stops_at_its_deadline_and_the_next_goes_on(self) -> None:
        per_pass = []
        for number in range(MOST_PASSES):
            at = HOUR + number * 60
            self.live.prompt(at)
            self.live.end_turn(at + 20)
            before = len(self.chunks)
            more = self.history.run_pass(self.said.append, SLICE_BUDGET)
            per_pass.append(len(self.chunks) - before)
            # The growing file was read in the same pass.
            self.assertEqual(os.path.getsize(self.live.path), self.run_row("live")["read_offset"])
            if not more:
                break
        else:
            self.fail("the large run was never read to its end")
        self.assertGreaterEqual(len(per_pass), 3)
        self.assertEqual([4] * (len(per_pass) - 1), per_pass[:-1])
        self.assertTrue(0 < per_pass[-1] <= 4, per_pass)
        # Resumed, never begun again.
        self.assertEqual(1, self.chunks.count(0))
        self.assertEqual(sorted(self.chunks), self.chunks)
        self.assert_as_one_go()

    def test_settings_said_on_a_slice_border_read_as_in_one_go(self) -> None:
        # Slices of one record each, a pass of four: every record that says what the work
        # after it runs under ends a slice, and some end a pass.
        run = self.session("turns")
        for number in range(6):
            at = 2 * HOUR + number * 60
            run.prompt(at)
            run.reply(at + 5, tools=((f"t{number}", "Bash"),), effort=("high", "low")[number % 2])
            run.credential(at + 10, (ORG_A, "org-0002")[number % 2])
            run.result(at + 15, f"t{number}")
            run.end_turn(at + 20, effort=("high", "low")[number % 2], perTurnEffort="max")
        with mock.patch.object(usage_collect, "CHUNK_BYTES", 1 << 30):
            self.read()
        one_go = self.segments_of("turns")
        self.assertEqual({ORG_A, "org-0002"}, {row[3] for row in one_go} - {None})
        self.reader.execute(
            "UPDATE usage_runs SET reading = ? WHERE session_id = 'big'", (READING,)
        )
        self.reader.execute("UPDATE usage_runs SET reading = 0 WHERE session_id = 'turns'")
        timed = usage_collect._read_lines
        turns = os.path.normcase(os.path.abspath(run.path))
        lines: list[int] = []

        def one_record(handle: BinaryIO, offset: int, limit: int) -> tuple[list[bytes], int, bool]:
            if os.path.normcase(os.path.abspath(handle.name)) == turns:
                lines.append(offset)
                self.clock.now += CHUNK_SECONDS
            return timed(handle, offset, limit)

        with (
            mock.patch.object(usage_collect, "CHUNK_BYTES", 1),
            mock.patch.object(usage_collect, "_read_lines", one_record),
        ):
            drain(self.history, SLICE_BUDGET)
        records = run.path.read_bytes().count(b"\n")
        self.assertEqual(records, len(set(lines)))
        self.assertEqual(READING, self.run_row("turns")["reading"])
        self.assertEqual(one_go, self.segments_of("turns"))

    def segments_of(self, session: str) -> list[tuple]:
        rows = self.reader.execute(
            "SELECT started_at, ended_at, seconds, organization, environment, effort, advisor,"
            " advisor_model, model, input_tokens, output_tokens FROM usage_segments"
            " WHERE session_id = ? ORDER BY started_at, advisor",
            (session,),
        )
        return [tuple(row) for row in rows]

    def test_a_run_that_moved_drops_its_reading_and_begins_again(self) -> None:
        self.assertTrue(self.history.run_pass(self.said.append, SLICE_BUDGET))
        self.assertEqual(4, len(self.chunks))
        # The client writes to the large transcript: the live reading moves the run.
        self.big.prompt(HOUR)
        self.big.end_turn(HOUR + 20)
        self.history.run_pass(self.said.append, SLICE_BUDGET)
        row = self.run_row("big")
        self.assertEqual(os.path.getsize(self.big.path), row["read_offset"])
        self.assertEqual(
            (0, None, None),
            (row["reading"], row["reread_refused"], row["reread_at"]),
            "nothing of the reading in part was written, and nothing was refused",
        )
        drain(self.history, SLICE_BUDGET)
        self.assertEqual(2, self.chunks.count(0))
        self.assert_as_one_go()

    def test_no_other_run_starts_in_a_pass_whose_time_the_large_run_used_up(self) -> None:
        # A pass of one chunk: the large run takes all of it, the last pass included.
        self.assertTrue(self.history.run_pass(self.said.append, CHUNK_SECONDS))
        self.reader.execute("UPDATE usage_runs SET reading = 0 WHERE session_id = 'live'")
        other = self.run_row("live")["id"]
        for _ in range(10 * MOST_PASSES):
            self.assertTrue(self.history.run_pass(self.said.append, CHUNK_SECONDS))
            self.assertNotIn(other, self.attempts)
            if self.run_row("big")["reading"] == READING:
                break
        else:
            self.fail("the large run was never read to its end")
        self.assertFalse(self.history.run_pass(self.said.append, CHUNK_SECONDS))
        self.assertIn(other, self.attempts)
        self.assertEqual(READING, self.run_row("live")["reading"])

    def part_read(self) -> tuple:
        """The large run read again for one chunk, with what going on with it takes."""

        collector = usage_collect.Collector(self.reader, self.store_path)
        (target,) = [t for t in collector.finder.targets(set()) if t.session == "big"]
        coverage = liveness.Coverage(liveness.intervals(self.store_path))
        line = usage_rebuild.rebuild_run(
            collector, self.run_row("big"), target, coverage, deadline=0.0
        )
        self.assertEqual(usage_rebuild.UNFINISHED, line.outcome)
        return collector, target, coverage, line.rereading

    def go_on(self, part: tuple) -> usage_rebuild.RunReport:
        collector, target, coverage, again = part
        return usage_rebuild.rebuild_run(
            collector, self.run_row("big"), target, coverage, resume=again
        )

    def assert_dropped(self, line: usage_rebuild.RunReport) -> None:
        self.assertEqual((usage_rebuild.REFUSED, "moved"), (line.outcome, line.reason))
        row = self.run_row("big")
        self.assertEqual((0, None), (row["reading"], row["reread_at"]), "nothing was written")

    def replace_big(self) -> None:
        """A different transcript at the same path, with the same length and mtime."""

        path = self.big.path
        old = path.stat()
        other = path.with_suffix(".new")
        data = path.read_bytes()
        self.assertEqual(40, data.count(b'"output_tokens":5'))
        other.write_bytes(data.replace(b'"output_tokens":5', b'"output_tokens":9'))
        os.utime(other, ns=(old.st_atime_ns, old.st_mtime_ns))
        other.replace(path)

    def test_a_replacement_between_passes_is_read_afresh_from_its_start(self) -> None:
        part = self.part_read()
        before = self.reader.total_changes
        self.replace_big()
        self.assert_dropped(self.go_on(part))
        self.assertEqual(before, self.reader.total_changes)
        self.assertEqual([0], self.chunks, "no bytes of the replacement were mixed in")
        drain(self.history, SLICE_BUDGET)
        self.assertEqual(40 * 9, self.tokens("output_tokens", session="big"))
        self.assert_as_one_go()

    def test_a_replacement_between_the_check_and_open_is_not_read(self) -> None:
        part = self.part_read()
        original = rollouts.open_bytes

        def replaced(path: str) -> BinaryIO:
            self.replace_big()
            return original(path)

        with mock.patch.object(rollouts, "open_bytes", replaced):
            self.assert_dropped(self.go_on(part))
        self.assertEqual([0], self.chunks)

    def test_a_larger_replacement_is_not_an_append(self) -> None:
        part = self.part_read()
        self.replace_big()
        self.big.prompt(HOUR)
        self.assert_dropped(self.go_on(part))
        self.assertEqual([0], self.chunks)

    def test_a_replacement_after_the_last_chunk_discards_the_reading(self) -> None:
        part = self.part_read()
        collector = part[0]
        original = collector.read_more

        def replaced(again: usage_collect.Rereading, deadline: float) -> bool:
            result = original(again, deadline)
            self.replace_big()
            return result

        with mock.patch.object(collector, "read_more", replaced):
            self.assert_dropped(self.go_on(part))

    def test_a_same_length_rewrite_in_place_discards_the_reading(self) -> None:
        part = self.part_read()
        path = self.big.path
        old = path.stat()
        path.write_bytes(path.read_bytes().replace(b'"output_tokens":5', b'"output_tokens":9'))
        os.utime(path, ns=(old.st_atime_ns, old.st_mtime_ns + 2_000_000_000))
        self.assert_dropped(self.go_on(part))

    def test_appending_to_the_same_file_keeps_the_original_read_limit(self) -> None:
        part = self.part_read()
        self.big.prompt(HOUR)
        self.big.end_turn(HOUR + 20)
        self.assertEqual(usage_rebuild.REBUILT, self.go_on(part).outcome)
        self.assertEqual(part[3].end, self.run_row("big")["read_offset"])
        self.assertEqual(40 * 5, self.tokens("output_tokens", session="big"))
        self.read()
        self.assertEqual(41 * 5, self.tokens("output_tokens", session="big"))

    def test_a_reading_in_part_goes_on_only_while_its_run_stands_where_it_started(self) -> None:
        with self.subTest("nothing changed"):
            self.assertEqual(usage_rebuild.REBUILT, self.go_on(self.part_read()).outcome)
            self.reader.execute(
                "UPDATE usage_runs SET reading = 0, reread_at = NULL WHERE session_id = 'big'"
            )
        with self.subTest("the run is read from another file since"):
            elsewhere = self.big.path.with_name("elsewhere.jsonl")
            shutil.copyfile(self.big.path, elsewhere)
            part = self.part_read()
            with mock.patch.object(usage_collect, "source", return_value=str(elsewhere)):
                self.assert_dropped(self.go_on(part))
        with self.subTest("the file went between the check and the read"):
            part = self.part_read()
            with mock.patch.object(usage_collect, "_read_lines", side_effect=FileNotFoundError):
                self.assert_dropped(self.go_on(part))
        with self.subTest("the reader marked the run"):
            part = self.part_read()
            self.reader.execute("UPDATE usage_runs SET status = 'missing' WHERE session_id = 'big'")
            self.assert_dropped(self.go_on(part))
            self.reader.execute("UPDATE usage_runs SET status = 'reading' WHERE session_id = 'big'")
        with self.subTest("the file is shorter now"):
            part = self.part_read()
            os.truncate(self.big.path, part[3].end - 1)
            self.assert_dropped(self.go_on(part))

    def test_a_partial_reading_is_discarded_when_transcript_bounds_change(self) -> None:
        self.assertTrue(self.history.run_pass(self.said.append, SLICE_BUDGET))
        before = list(self.chunks)
        self.assertTrue(before)
        with mock.patch.object(transcript_roots, "read_roots", return_value=(self.store_path,)):
            self.history.run_pass(self.said.append, SLICE_BUDGET)
        self.assertEqual(before, self.chunks, "no more bytes may be read from the previous source")
        self.assertEqual("no-transcript", self.run_row("big")["reread_refused"])

    def test_a_transcript_gone_between_passes_is_refused_as_missing_not_as_failed(self) -> None:
        self.assertTrue(self.history.run_pass(self.said.append, SLICE_BUDGET))
        self.big.path.unlink()
        drain(self.history, SLICE_BUDGET)
        row = self.run_row("big")
        self.assertEqual(("missing", 0), (row["reread_refused"], row["reading"]))
        self.assertEqual("ok", self.doctor_check()["status"])


class LivenessTests(RereadCase):
    def test_without_the_liveness_file_nothing_is_read_again(self) -> None:
        self.sessions(2)
        self.make_stale()
        os.remove(liveness.path_for(self.store_path))
        for _ in range(2):
            self.assertFalse(self.pass_())
        self.assertEqual([], self.attempts)
        self.assertEqual([], self.snapshots())
        self.assertEqual(2, len(self.stale()))


class RecoveryPointTests(RereadCase):
    def test_one_snapshot_with_its_liveness_copy_for_every_run(self) -> None:
        self.sessions(7)
        self.make_stale()
        drain(self.history)
        self.assertEqual(7, len(set(self.attempts)))
        [snapshot] = self.snapshots()
        backups = os.path.join(os.path.dirname(self.store_path), "backups")
        self.assertTrue(os.path.isfile(liveness.path_for(os.path.join(backups, snapshot))))
        # A later staleness in the same process takes none either.
        self.make_stale()
        drain(self.history)
        self.assertEqual([snapshot], self.snapshots())


class ReadAllTests(RereadCase):
    """`read_all`, as `migrate 3.1` runs it once its recovery point is taken."""

    def setUp(self) -> None:
        super().setUp()
        self.lines: list[str] = []

    def migration_point(self) -> str:
        """The recovery point as the migration takes it in this process, liveness beside it."""

        point, _identity = store_backups.verified_snapshot(
            self.reader, "pre3.1", locate=lambda: store.backup_location(self.store_path)
        )
        self.assertTrue(liveness.copy_beside(self.store_path, point, store.DATA_PREFIX))
        return point

    def read_all(self) -> dict:
        return usage_reread.read_all(self.store_path, self.lines.append, seconds=BUDGET)

    def segments(self) -> list[tuple]:
        return [
            tuple(row)
            for row in self.reader.execute(
                "SELECT run_id, started_at, seconds, quality FROM usage_segments"
                " ORDER BY run_id, started_at"
            )
        ]

    def test_every_waiting_run_is_read_to_the_end_under_the_migration_s_point(self) -> None:
        self.sessions(7)
        self.make_stale()
        self.migration_point()

        report = self.read_all()

        self.assertEqual(set(), self.stale())
        self.assertEqual(
            (True, None, 3, 7, 0),
            tuple(report[key] for key in ("finished", "stopped", "passes", "rebuilt", "refused")),
        )
        # One line a pass; the clock moves a second for each run read.
        self.assertEqual(
            [
                "reading what is new, then again 7 run(s) that wait, with no pause between passes",
                "read again 3 run(s), 4 waiting, 0 refused, 3 s",
                "read again 6 run(s), 1 waiting, 0 refused, 6 s",
                "read again 7 run(s), 0 waiting, 0 refused, 7 s",
                self.doctor_check()["detail"],
            ],
            self.lines,
        )
        self.assertEqual(self.doctor_check()["detail"], report["summary"])
        # The migration's point is this process's: no second snapshot.
        self.assertEqual([], self.snapshots())
        # A server started after it is a process of its own, and finds nothing to read.
        with mock.patch.dict(liveness._TAKEN, clear=True):
            reader = usage_reread.Reader(self.reader, self.store_path)
            self.assertFalse(reader.run_pass(self.said.append, BUDGET))
        self.assertEqual(7, len(self.attempts))
        self.assertEqual([], self.snapshots())

    def test_ctrl_c_mid_run_keeps_the_runs_read_and_leaves_the_rest_to_the_server(self) -> None:
        self.sessions(5)
        before = self.segments()
        self.make_stale()
        self.migration_point()
        real = usage_rebuild.write_rows

        def fourth_interrupted(conn, run_id, *rest):  # type: ignore[no-untyped-def]
            # Inside the run's transaction, once its old rows are deleted.
            if len(self.attempts) == 4:
                raise KeyboardInterrupt
            return real(conn, run_id, *rest)

        with mock.patch.object(usage_rebuild, "write_rows", fourth_interrupted):
            report = self.read_all()

        self.assertEqual(("interrupted", 3), (report["stopped"], report["rebuilt"]))
        self.assertFalse(report["finished"])
        self.assertEqual(2, len(self.stale()))
        # The interrupted run's transaction is gone whole: its rows are the ones it had.
        self.assertEqual(before, self.segments())
        self.assertIn("stopped (interrupted)", self.lines[-2])
        self.assertIn("the server reads the 2 left at its pace", self.lines[-2])
        # The server's reader takes the rest, still under the same point.
        drain(usage_reread.Reader(self.reader, self.store_path))
        self.assertEqual(set(), self.stale())
        self.assertEqual(before, self.segments())
        self.assertEqual([], self.snapshots())

    def test_a_failure_between_passes_stops_it_and_says_so(self) -> None:
        self.sessions(5)
        self.make_stale()
        self.migration_point()
        real = usage_reread.Reader.run_pass
        passes: list[int] = []

        def locked_second(reader, *arguments, **options):  # type: ignore[no-untyped-def]
            passes.append(1)
            if len(passes) == 2:
                raise sqlite3.OperationalError("database is locked")
            return real(reader, *arguments, **options)

        with mock.patch.object(usage_reread.Reader, "run_pass", locked_second):
            report = self.read_all()

        self.assertEqual(
            ("OperationalError: database is locked", 1, 3),
            (report["stopped"], report["passes"], report["rebuilt"]),
        )
        self.assertEqual(2, len(self.stale()))
        self.assertEqual(2, report["standing"]["waiting"])

    def test_without_the_liveness_file_it_reads_nothing_and_says_why(self) -> None:
        self.sessions(2)
        self.make_stale()
        os.remove(liveness.path_for(self.store_path))

        report = self.read_all()

        self.assertEqual(("no-liveness", 0), (report["stopped"], report["passes"]))
        self.assertEqual([], self.attempts)
        self.assertEqual(
            "no liveness file beside the store: 2 run(s) wait, and nothing reads them again",
            self.lines[0],
        )
        self.assertEqual(2, len(self.stale()))


class MisnamedQuestionTests(RereadCase):
    """A run whose timeline calls a question a permission is read again, and no other."""

    def setUp(self) -> None:
        super().setUp()
        self.asked("question", "AskUserQuestion")
        self.asked("gone", "AskUserQuestion")
        self.asked("permission", "Bash")
        # What the reader wrote before it told a question from a permission.
        with mock.patch.object(usage_timeline, "QUESTION_TOOL", "no such tool"):
            self.read()
        for session in ("question", "gone", "permission"):
            self.assertEqual("human.permission", self.waits(session)[-1])

    def asked(self, session: str, tool: str) -> ClaudeRun:
        run = self.session(session)
        run.prompt(0)
        run.reply(10, tools=(("t1", tool),))
        run.result(610, "t1")
        run.end_turn(620)
        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, received_at, reason)"
            " VALUES (?, 'attention', 'confirmed', 'hook', ?, ?, 'permission_prompt')",
            (f"notice-{session}", session, stamp(16)),
        )
        self.conn.commit()
        return run

    def waits(self, session: str) -> list[str]:
        return [
            str(row[0])
            for row in self.reader.execute(
                "SELECT state FROM usage_run_states WHERE run_id = ? AND state LIKE 'human.%'"
                " ORDER BY ordinal",
                (self.run_row(session)["id"],),
            )
        ]

    def test_only_runs_that_can_be_read_again_are_and_once(self) -> None:
        os.unlink(self.run_row("gone")["path"])
        for _ in range(2):
            # Each reader is a start of its own.
            drain(usage_reread.Reader(self.reader, self.store_path))
        self.assertEqual([self.run_row("question")["id"]], self.attempts)
        self.assertEqual(["human.question"], self.waits("question"))
        self.assertEqual(["human.permission"], self.waits("permission"))
        # A run whose transcript is gone keeps the timeline it has.
        self.assertEqual(READING, self.run_row("gone")["reading"])
        self.assertEqual("human.permission", self.waits("gone")[-1])


class CopiedHistoryTests(RereadCase):
    """A Codex run that counted the thread it was forked from is read again, and no other."""

    def setUp(self) -> None:
        super().setUp()
        runs = {name: self.forked(name) for name in ("forked", "cold", "gone")}
        self.forked("whole", copied=False)
        # What the reader wrote before it told a copied history from the thread's own.
        with mock.patch.object(usage_steps, "_copied", lambda _at, _memo: False):
            self.read()
        self.reader.execute("UPDATE usage_runs SET state = json_remove(state, '$.codex.copy')")
        for name in runs:
            self.assertEqual(90_040, self.tokens("input_tokens", name))
        # Codex compresses a cold rollout: fewer bytes on disk than were read from it.
        packed = runs["cold"].compress()
        self.assertLess(packed.stat().st_size, self.run_row("cold")["read_offset"])
        runs["gone"].path.unlink()

    def forked(self, name: str, *, copied: bool = True) -> CodexRun:
        path = self.root / "codex" / "2030/03/04" / f"rollout-{name}.jsonl"
        run = CodexRun(path, name, forked_from_id="earlier")
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES (?, 'codex', ?, 'active', ?, ?)",
            (name, str(path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        if copied:
            run.token_count(0.1, {"input_tokens": 90_000}, {"input_tokens": 90_000})
        run.settings(3)
        run.started(3)
        run.token_count(20, {"input_tokens": 90_040}, {"input_tokens": 40})
        run.complete(21)
        return run

    def test_only_the_runs_that_can_be_read_again_are_and_once(self) -> None:
        for _ in range(2):
            # Each reader is a start of its own.
            drain(usage_reread.Reader(self.reader, self.store_path))
        self.assertEqual(
            sorted(self.run_row(name)["id"] for name in ("forked", "cold")), sorted(self.attempts)
        )
        for name, tokens in (("forked", 40), ("cold", 40), ("gone", 90_040), ("whole", 40)):
            with self.subTest(run=name):
                self.assertEqual(tokens, self.tokens("input_tokens", name))
                self.assertEqual(READING, self.run_row(name)["reading"])


class RewrittenRolloutTests(RereadCase):
    """A Codex run whose rollout was rewritten under one time is read again, and no other."""

    def turn(self, name: str, ended: float) -> None:
        path = self.root / "codex" / "2030/03/04" / f"rollout-{name}.jsonl"
        run = CodexRun(path, name)
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES (?, 'codex', ?, 'active', ?, ?)",
            (name, str(path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        run.started(1, turn=made(1))
        run.usage_record(ended, input_tokens=100, cached=0, output=900)
        run.complete(ended, ran=300)

    def test_the_time_of_a_flat_turn_comes_back_once(self) -> None:
        self.turn("flat", 1)
        self.turn("true", 301)
        with mock.patch.object(usage_steps, "_codex_time", lambda at, *_rest: at):
            self.read()
        self.assertEqual(0, self.seconds("flat"))
        for _ in range(2):
            drain(usage_reread.Reader(self.reader, self.store_path))
        self.assertEqual([self.run_row("flat")["id"]], self.attempts)
        self.assertEqual((300, 300), (self.seconds("flat"), self.seconds("true")))


#: A model the price table did not list when its tokens were read.
NEW_MODEL = "claude-unlisted-9"
#: The price table that lists it.
NEW_BOOK = "2099-01-01"


class PricedTests(RereadCase):
    """A run holding tokens without a cost is read again once a table prices its model."""

    def setUp(self) -> None:
        super().setUp()
        self.sessions(2)
        self.unpriced = unpriced = self.session("unpriced")
        unpriced.model = NEW_MODEL
        unpriced.prompt(0)
        unpriced.end_turn(30, spent=usage(output=1000))
        self.read()
        # Live reading has nothing stale to read again.
        self.assertFalse(self.pass_())
        self.assertEqual([], self.attempts)
        self.assertEqual((None, None), self.costs())

    def costs(self) -> tuple[object, object]:
        row = self.reader.execute(
            "SELECT SUM(estimated_api_cost_usd), MAX(price_book) FROM usage_segments s"
            " JOIN usage_runs r ON r.id = s.run_id WHERE r.session_id = 'unpriced'"
            " AND s.output_tokens > 0"
        ).fetchone()
        return row[0], row[1]

    def new_table(self) -> None:
        """This build's table: the model listed, under a new date."""

        rates = usage_prices._ANTHROPIC["claude-opus-5-5"]
        for patch in (
            mock.patch.dict(usage_prices._ANTHROPIC, {NEW_MODEL: rates}),
            mock.patch.object(usage_prices, "PRICE_BOOK", NEW_BOOK),
            mock.patch.object(usage_prices, "_BOOK", NEW_BOOK),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def test_the_runs_of_a_newly_priced_model_are_read_again_and_no_other(self) -> None:
        self.new_table()
        reader = usage_reread.Reader(self.reader, self.store_path)
        drain(reader)
        cost, book = self.costs()
        self.assertGreater(float(cost), 0.0)  # type: ignore[arg-type]
        self.assertEqual(NEW_BOOK, book)
        self.assertEqual([self.run_row("unpriced")["id"]], self.attempts)
        rows = self.reader.execute(
            "SELECT session_id, reread_at IS NOT NULL, reading FROM usage_runs ORDER BY id"
        ).fetchall()
        self.assertEqual(
            [("done-0", 0, READING), ("done-1", 0, READING), ("unpriced", 1, READING)],
            [tuple(row) for row in rows],
        )

    def test_a_run_refused_is_not_marked_again_under_the_same_table(self) -> None:
        self.new_table()
        self.unpriced.path.unlink()
        for _ in range(2):
            # Each reader is a start of its own.
            reader = usage_reread.Reader(self.reader, self.store_path)
            drain(reader)
        self.assertEqual([self.run_row("unpriced")["id"]], self.attempts)
        self.assertEqual("missing", self.run_row("unpriced")["reread_refused"])

    def test_without_a_new_price_nothing_is_marked(self) -> None:
        with mock.patch.object(usage_prices, "_BOOK", NEW_BOOK):
            self.assertEqual(0, usage_reread.mark_priced(self.reader))
        self.assertEqual(set(), self.stale())


class DoctorTests(RereadCase):
    def test_the_summary_says_what_the_runs_say(self) -> None:
        runs = self.sessions(5)
        # The newest run is read again first.
        runs[4].path.unlink()
        self.make_stale()
        self.pass_()
        # One pass: three runs started; one of them refused, the rest wait.
        counts = dict(
            self.reader.execute(
                "SELECT CASE WHEN reading >= ? THEN 'current' WHEN reread_refused IS NOT NULL"
                " THEN 'refused' ELSE 'waiting' END, COUNT(*) FROM usage_runs GROUP BY 1",
                (READING,),
            ).fetchall()
        )
        reread = self.reader.execute(
            "SELECT COUNT(*) FROM usage_runs WHERE reread_at IS NOT NULL"
        ).fetchone()[0]
        check = self.doctor_check()
        parameters = check["presentation"]["parameters"]
        self.assertEqual(
            (counts.get("current", 0), counts.get("waiting", 0), reread),
            (parameters["current"], parameters["waiting"], parameters["reread"]),
        )
        self.assertEqual(f"missing {counts['refused']}", parameters["refused"])
        self.assertEqual(5, sum(counts.values()))
        self.assertGreater(parameters["waiting"], 0)
        self.assertIn(f"{parameters['current']} usage run(s) current", check["detail"])

    def test_a_failed_reading_again_warns(self) -> None:
        self.sessions(1)
        self.make_stale()
        with mock.patch.object(
            usage_rebuild, "_replace", side_effect=sqlite3.OperationalError("disk I/O error")
        ):
            self.pass_()
        check = self.doctor_check()
        self.assertEqual(
            ("warn", "usage-reading-failed"), (check["status"], check["presentation"]["code"])
        )
        self.assertIn("failed 1", check["detail"])


class SecondReadingTests(RereadCase):
    """The runs reading 1 wrote: no setting on a segment, and an advisor of the executor's
    model counted over with each record of its request."""

    def test_the_runs_reading_one_wrote_are_read_again_and_filled(self) -> None:
        run = self.session("advised")
        run.entrypoint = "claude-vscode"
        run.credential(0, ORG_A)
        run.prompt(0)
        for record in range(3):
            run.reply(10 + record, request="m1", spent=advised(run.model), advisorModel=run.model)
        run.end_turn(20, effort="high")
        worker = self.subagent("advised", "w1", label="code: build it")
        worker.prompt(12, "build it", origin=None)
        worker.end_turn(18)
        self.read()
        # As reading 1 left them.
        self.reader.execute(
            "UPDATE usage_segments SET organization = NULL, environment = NULL, effort = NULL,"
            " advisor = 0, advisor_model = NULL, input_tokens = -100 WHERE input_tokens = 100"
        )
        self.reader.execute("UPDATE usage_runs SET reading = 1, launch_class = NULL")
        self.assertEqual(2, len(self.stale()))
        drain(self.history)
        self.assertEqual(set(), self.stale())
        self.assertEqual(
            [
                (ORG_A, "ide", None, 0, run.model, 4),
                (ORG_A, "ide", None, 1, run.model, 100),
                (ORG_A, "ide", "high", 0, None, 10),
            ],
            [
                (
                    row["organization"],
                    row["environment"],
                    row["effort"],
                    row["advisor"],
                    row["advisor_model"],
                    row["input_tokens"],
                )
                # The later records of the request add no row of their own.
                for row in self.segments("advised")
            ],
        )
        self.assertEqual("code", self.run_row("advised", "w1")["launch_class"])


class FourthReadingTests(RereadCase):
    """A run reading 3 wrote kept what its turns left out while a background command ran
    (`pending`), to give it back as work at the command's notice. Read again, nothing of
    that is read: the run's totals are those of a fresh read."""

    def test_a_run_read_at_three_reads_again_to_a_fresh_reads_totals(self) -> None:
        run = self.session("waited")
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.enqueue(HOUR, tool="b1", task="task-1")
        run.notice(HOUR, tool="b1", task="task-1")
        run.end_turn(HOUR + 10)
        self.read()

        def totals() -> tuple:
            row = self.run_row("waited")
            left = tuple(
                row[f"{name}_seconds"]
                for name in ("human", "subagent", "parent", "background", "external", "gap")
            )
            return self.seconds("waited"), left

        fresh = totals()
        self.assertEqual((30.0, (0, 0, 0, HOUR - 20, 0, 0)), fresh)
        # As reading 3 left it: the wait kept in `pending` and counted as a person's.
        state = json.loads(self.run_row("waited")["state"])
        state["clock"]["pending"] = [[20.0, float(HOUR), "human"]]
        self.reader.execute(
            "UPDATE usage_runs SET reading = 3, state = ?, human_seconds = ?,"
            " background_seconds = 0 WHERE session_id = 'waited'",
            (json.dumps(state), HOUR - 20),
        )
        drain(self.history)
        self.assertEqual(set(), self.stale())
        self.assertEqual(fresh, totals())
        self.assertNotIn("pending", json.loads(self.run_row("waited")["state"])["clock"])


class SeventhReadingTests(RereadCase):
    """The runs reading 6 wrote: no tracks of their timeline and no parent for a subagent
    whose launching call never returned. Read again in the background, as `migrate 3.1`
    reads them, each gets the tracks and the parent a fresh reading gives."""

    def timeline(self) -> tuple[list[tuple], list[tuple], list[tuple]]:
        """Both tracks of every run, and each run's parent and launching call."""

        return (
            [
                tuple(row)
                for row in self.reader.execute(
                    "SELECT * FROM usage_run_states ORDER BY run_id, ordinal"
                )
            ],
            [
                tuple(row)
                for row in self.reader.execute(
                    "SELECT * FROM usage_run_calls ORDER BY run_id, ordinal"
                )
            ],
            [
                tuple(row)
                for row in self.reader.execute(
                    "SELECT agent_id, parent_run_id, launch_call_id FROM usage_runs ORDER BY id"
                )
            ],
        )

    def test_a_run_read_at_six_reads_again_into_both_tracks_and_finds_its_parent(
        self,
    ) -> None:
        run = self.session("tracked")
        run.prompt(0)
        run.reply(10, tools=(("call-out", "Agent"),))
        worker = self.subagent("tracked", "w1")
        worker.path.parent.mkdir(parents=True, exist_ok=True)
        worker.path.with_name("agent-w1.meta.json").write_text(
            json.dumps({"description": "do it", "toolUseId": "call-out"}), encoding="utf-8"
        )
        worker.prompt(12, "build it", origin=None)
        worker.reply(14, tools=(("call-read", "Read"),))
        worker.result(16, "call-read")
        worker.end_turn(18)
        self.read()
        fresh = self.timeline()
        main = int(self.run_row("tracked")["id"])
        self.assertEqual([("", None, None), ("w1", main, "call-out")], fresh[2])
        self.assertEqual({main, main + 1}, {row[0] for row in fresh[0]})
        # As reading 6 left them: no timeline in the state, no tracks and no parent.
        self.reader.execute(
            "UPDATE usage_runs SET reading = 6, state = json_remove(state, '$.timeline'),"
            " parent_run_id = NULL, launch_call_id = NULL"
        )
        self.reader.execute("DELETE FROM usage_run_states")
        self.reader.execute("DELETE FROM usage_run_calls")
        self.assertEqual({main, main + 1}, self.stale())
        drain(self.history)
        self.assertEqual(set(), self.stale())
        self.assertEqual(fresh, self.timeline())


class OrganizationShareTests(RereadCase):
    def check(self) -> dict:
        (found,) = [c for c in doctor._store_checks() if c["id"] == "usage-organization"]
        return found

    def test_the_doctor_says_what_share_names_its_organization(self) -> None:
        named = self.session("named")
        named.prompt(0)
        named.credential(1, ORG_A)
        named.end_turn(10)
        unnamed = self.session("unnamed")
        unnamed.prompt(100)
        unnamed.end_turn(130)
        self.read()
        check = self.check()
        # Three segments: the second before the attachment and nine after it, and thirty.
        self.assertEqual(
            ("ok", "usage-organization"), (check["status"], check["presentation"]["code"])
        )
        self.assertEqual(
            {
                "segments": 3,
                "known": 1,
                "seconds": 40.0,
                "known_seconds": 9.0,
                "share": 33.3,
                "seconds_share": 22.5,
            },
            check["presentation"]["parameters"],
        )
        self.assertIn("1 of 3 usage segment(s) (33.3%) and 9 of 40 second(s)", check["detail"])
        self.reader.execute("UPDATE usage_segments SET organization = NULL")
        check = self.check()
        self.assertEqual(
            ("warn", "usage-organization-none"), (check["status"], check["presentation"]["code"])
        )


class ContextCompositionCheckTests(RereadCase):
    def check(self) -> dict:
        (found,) = [c for c in doctor._store_checks() if c["id"] == "usage-context"]
        return found

    def context_tokens(self, *, unattributed: bool) -> int:
        """The context tokens of every part read, or of the `unattributed` ones alone, but
        the parts not read again, summed here rather than by the check's query."""

        total = 0
        for klass, subject, _part, *_rest, read, sent, five, hour, _o, _r, _c, _e in (
            part for row in self.segments("versioned") for part in self.parts(row["id"])
        ):
            if (klass, subject) == ("unattributed", "not_reread"):
                continue
            if klass == "unattributed" or not unattributed:
                total += read + sent + five + hour
        return total

    def test_client_versions_fit_one_presentation_list_without_dropping_the_check(self) -> None:
        for index in range(37):
            run = self.session(f"bounded-{index}")
            run.prompt(0)
            run.reply(10, version=f"1.0.{index}")
            run.end_turn(20)
        self.read()
        check = self.check()
        clients = check["presentation"]["parameters"]["clients"]
        self.assertEqual("ok", check["status"])
        self.assertEqual(32, len(clients))
        self.assertEqual(32, len({row["version"] for row in clients}))

    def test_the_doctor_says_the_unattributed_share_by_client_version(self) -> None:
        run = self.session("versioned")
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),), version="9.8.6")
        run.result(20, "t1")
        run.reply(30, version="9.8.7")
        # A version that is no short label of numbers names nothing: the one before stands.
        run.end_turn(40, version="nine; rm -rf")
        self.read()
        # One part as a run not read again holds it: left out of the share.
        self.reader.execute(
            "UPDATE usage_context_parts SET class = 'unattributed', subject = 'not_reread',"
            " part = NULL WHERE rowid = (SELECT MIN(rowid) FROM usage_context_parts"
            " WHERE input_tokens + cached_read_tokens > 0)"
        )
        # And one as growth no record explains: counted.
        self.reader.execute(
            "UPDATE usage_context_parts SET class = 'unattributed', subject = 'no_records',"
            " part = NULL WHERE rowid = (SELECT MAX(rowid) FROM usage_context_parts"
            " WHERE input_tokens + cached_read_tokens > 0 AND class != 'unattributed')"
        )
        tokens = self.context_tokens(unattributed=False)
        unattributed = self.context_tokens(unattributed=True)
        self.assertGreater(tokens, unattributed)
        self.assertGreater(unattributed, 0)

        check = self.check()

        self.assertEqual(("ok", "usage-context"), (check["status"], check["presentation"]["code"]))
        parameters = check["presentation"]["parameters"]
        self.assertEqual(
            [
                {
                    "client": "claude",
                    "version": "9.8.7",
                    "tokens": tokens,
                    "unattributed": unattributed,
                    "share": round(100.0 * unattributed / tokens, 2),
                }
            ],
            parameters["clients"],
        )
        self.assertEqual((0, 0), (parameters["uneven"], parameters["missing"]))
        self.assertIn("claude 9.8.7", check["detail"])

    def test_parts_that_do_not_add_up_warn(self) -> None:
        run = self.session("versioned")
        run.prompt(0)
        run.end_turn(10)
        self.read()
        # A cost of an odd half millionth: the parts hold it rounded half to even, which
        # SQLite's `ROUND` takes up. No difference yet.
        (segment,) = [row["id"] for row in self.segments("versioned") if row["output_tokens"]]
        self.reader.execute(
            "UPDATE usage_segments SET estimated_api_cost_usd = 0.0000025 WHERE id = ?",
            (segment,),
        )
        self.reader.execute(
            "UPDATE usage_context_parts SET estimated_api_cost_usd ="
            " CASE WHEN rowid = (SELECT MIN(rowid) FROM usage_context_parts WHERE segment_id = ?)"
            " THEN 0.000002 ELSE 0 END WHERE segment_id = ?",
            (segment, segment),
        )
        self.assertEqual(round(0.0000025 * 1_000_000), 2)
        self.assertEqual(
            ("ok", 0),
            (self.check()["status"], self.check()["presentation"]["parameters"]["uneven"]),
        )
        self.reader.execute(
            "UPDATE usage_context_parts SET output_tokens = output_tokens + 1"
            " WHERE rowid = (SELECT MIN(rowid) FROM usage_context_parts)"
        )
        check = self.check()
        self.assertEqual(
            ("warn", "usage-context-uneven"), (check["status"], check["presentation"]["code"])
        )
        self.assertEqual(1, check["presentation"]["parameters"]["uneven"])


if __name__ == "__main__":
    unittest.main()
