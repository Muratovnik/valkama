"""Reading transcripts a bounded amount at a time, from a saved place, whatever they do."""

from __future__ import annotations

import os
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from server import housekeeping
from server.telemetry import usage_collect, usage_targets
from tests.usage_fixtures import HOUR, Case, ClaudeRun


class ReadingTests(Case):
    def test_a_second_read_of_the_same_bytes_adds_nothing(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(30)
        self.read()
        before = [dict(row) for row in self.segments()]
        offset = self.run_row()["read_offset"]
        self.read()
        self.assertEqual(before, [dict(row) for row in self.segments()])
        self.assertEqual(offset, self.run_row()["read_offset"])
        self.assertEqual(os.path.getsize(run.path), offset)

    def test_reading_on_from_the_saved_place_gives_what_one_read_would(self) -> None:
        reference, _ = self.item()
        whole = self.session("whole")
        split = self.session("split")
        self.ticks((0, HOUR))
        for run in (whole, split):
            run.prompt(0)
            run.reply(10, tools=(("w1", "x"),))
        self.write("split", reference, 15)
        self.write("whole", reference, 15)
        self.read()
        for run in (split,):
            run.result(20, "w1")
        self.read()
        whole.result(20, "w1")
        for run in (whole, split):
            run.reply(40, stop="end_turn")
            run.prompt(100)
            run.end_turn(130)
        self.read()
        shape = lambda name: [  # noqa: E731
            (r["started_at"], r["ended_at"], r["work_item_id"], r["signal"], r["output_tokens"])
            for r in self.segments(name)
        ]
        self.assertEqual(shape("whole"), shape("split"))

    def test_a_new_collector_goes_on_where_the_last_one_stopped(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        self.read()
        self.collector = usage_collect.Collector(self.reader, self.store_path)
        run.enqueue(1000, tool="b1", task="task-1")
        run.notice(1001, tool="b1", task="task-1")
        run.end_turn(1010)
        self.read()
        # The new collector still holds the command the last one read the start of, so its
        # notice ends the pause as the run's background work.
        self.assertEqual(20 + 9, round(self.seconds()))
        self.assertEqual(1000 - 20, round(self.run_row()["background_seconds"]))

    def test_two_readers_of_one_store_count_once(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(30)
        other = usage_collect.Collector(self.reader, self.store_path)
        self.read()
        other.run_pass(self.said.append, 30.0)
        self.read()
        self.assertEqual(30.0, self.seconds())
        self.assertEqual(5, self.tokens("output_tokens"))

    def test_an_unfinished_line_is_left_for_later(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        written = os.path.getsize(run.path)
        run.raw('{"type":"assistant","timestamp":"')
        self.read()
        self.assertEqual(written, self.run_row()["read_offset"])
        with run.path.open("r+b") as handle:
            handle.truncate(written)
        run.end_turn(30)
        self.read()
        self.assertEqual(30.0, self.seconds())

    def test_a_bad_line_costs_only_itself(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.raw("{not json at all\n")
        run.raw("[1, 2, 3]\n")
        run.end_turn(30)
        self.read()
        self.assertEqual(30.0, self.seconds())

    def test_a_file_that_got_shorter_marks_its_run_and_keeps_its_numbers(self) -> None:
        run = self.session()
        healthy = self.session("sess-2")
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(30)
        healthy.prompt(0)
        self.read()
        with run.path.open("r+b") as handle:
            handle.truncate(10)
        healthy.end_turn(40)
        self.read()
        self.assertEqual("truncated", self.run_row()["status"])
        self.assertEqual(30.0, self.seconds())
        self.assertEqual(40.0, self.seconds("sess-2"))
        self.assertEqual([], self.said)

    def test_a_file_that_is_gone_marks_its_run_and_the_pass_goes_on(self) -> None:
        self.session()
        healthy = self.session("sess-2")
        healthy.prompt(0)
        healthy.end_turn(40)
        self.ticks((0, HOUR))
        self.read()
        self.assertEqual("missing", self.run_row()["status"])
        self.assertEqual(40.0, self.seconds("sess-2"))

    def archive(self, run: ClaudeRun) -> Path:
        """The archived copy of a session's transcript as it is now, which its client then deletes."""

        archived = self.root / "transcripts" / run.session / "main-abc.jsonl"
        archived.parent.mkdir(parents=True)
        archived.write_bytes(run.path.read_bytes())
        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, archive_path) VALUES ('x', 'transcript_archived', 'confirmed', 'valkama', ?, ?)",
            (run.session, f"{run.session}/{archived.name}"),
        )
        self.conn.commit()
        return archived

    def test_a_deleted_transcript_is_read_on_from_its_archive(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        self.read()
        run.end_turn(30)
        archived = self.archive(run)
        run.path.unlink()
        self.read()
        self.assertEqual(30.0, self.seconds())
        self.assertEqual(str(archived), self.run_row()["path"])

    def test_an_archive_shorter_than_what_was_read_is_written_down_once(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        archived = self.archive(run)
        run.end_turn(30)
        self.read()
        run.path.unlink()
        self.read()
        row = self.run_row()
        self.assertEqual(("truncated", str(archived)), (row["status"], row["path"]))
        writes = self.collector.conn.total_changes
        self.read()
        self.assertEqual(writes, self.collector.conn.total_changes)
        self.assertEqual(30.0, self.seconds())

    def test_a_budget_spent_leaves_the_rest_and_says_so(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(30)
        self.assertTrue(self.read(seconds=0.0))
        self.assertEqual([], self.segments())
        self.assertFalse(self.read())
        self.assertEqual(30.0, self.seconds())

    def test_permission_lost_after_discovery_prevents_reading_the_file(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(10)
        real = usage_collect.Collector._read

        def restrict(collector, target, work):
            with mock.patch.dict(
                os.environ, {"VALKAMA_TRANSCRIPT_ROOTS": str(self.root / "other")}
            ):
                real(collector, target, work)

        with mock.patch.object(usage_collect.Collector, "_read", restrict):
            self.read()
        self.assertEqual([], self.segments())
        self.read()
        self.assertEqual(10, self.seconds())

    def test_short_passes_reach_every_active_session_and_return_to_the_first(self) -> None:
        runs = [self.session(name) for name in ("alpha", "beta", "gamma")]
        self.ticks((0, HOUR))
        for run in runs:
            run.prompt(0)
            run.end_turn(10)
        real = usage_collect.Collector._read

        def one(collector, target, work):
            real(collector, target, work)
            work.deadline = 0.0

        with mock.patch.object(usage_collect.Collector, "_read", one):
            for _ in runs:
                self.read()
        for name in ("alpha", "beta", "gamma"):
            self.assertEqual(10, self.seconds(name))
        for run in runs:
            run.prompt(30)
            run.end_turn(35)
        self.read()
        for name in ("alpha", "beta", "gamma"):
            self.assertEqual(15, self.seconds(name))

    def test_a_budget_spent_between_a_session_and_its_subagents_loses_neither(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(10)
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.end_turn(30)
        self.conn.execute(
            "UPDATE sessions SET status = 'ended', last_seen = '2020-01-01T00:00:00Z' WHERE id = 'sess-1'"
        )
        self.conn.commit()
        real = usage_collect.Collector._read

        def spend_it_all(collector: object, target: object, work: usage_collect._Pass) -> None:
            real(collector, target, work)
            work.deadline = 0.0

        with mock.patch.object(usage_collect.Collector, "_read", spend_it_all):
            self.read()
        self.assertEqual([], self.segments("sess-1", "worker"))
        self.read()
        self.assertEqual(30.0, self.seconds("sess-1", "worker"))

    def test_a_session_that_ended_is_read_again_when_it_is_heard_from(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(10)
        self.conn.execute(
            "UPDATE sessions SET status = 'ended', last_seen = '2020-01-01T00:00:00Z' WHERE id = 'sess-1'"
        )
        self.conn.commit()
        self.read()
        self.read()
        run.prompt(100)
        run.end_turn(110)
        self.conn.execute("UPDATE sessions SET last_seen = ? WHERE id = 'sess-1'", ("2031",))
        self.conn.commit()
        self.read()
        self.assertEqual(20.0, self.seconds())

    def test_an_open_session_long_silent_is_looked_at_now_and_then(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(10)
        self.conn.execute("UPDATE sessions SET last_seen = '2020-01-01T00:00:00Z'")
        self.conn.commit()
        with mock.patch("time.monotonic", return_value=1000.0) as clock:
            self.read()
            self.read()
            run.prompt(100)
            run.end_turn(110)
            self.read()
            self.assertEqual(10.0, self.seconds(), "settled")
            clock.return_value += usage_targets.QUIET_LOOK_SECONDS
            self.read()
            self.assertEqual(20.0, self.seconds(), "looked at again")
            self.read()
            run.prompt(200)
            run.end_turn(210)
            self.conn.execute("UPDATE sessions SET last_seen = '2020-01-02T00:00:00Z'")
            self.conn.commit()
            self.read()
            self.assertEqual(30.0, self.seconds(), "heard from")

    def test_a_reader_that_lost_the_race_writes_nothing(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(30)
        other = usage_collect.Collector(self.reader, self.store_path)
        real = usage_collect.Collector._steps
        raced: list[bool] = []

        def lose_while_parsing(collector: object, *arguments: object) -> list:
            # Parsing runs outside the transaction, so this is when another reader can win.
            if not raced:
                raced.append(True)
                other.run_pass(self.said.append, 30.0)
            return real(collector, *arguments)

        with mock.patch.object(usage_collect.Collector, "_steps", lose_while_parsing):
            self.read()
        self.assertEqual(30.0, self.seconds())
        self.assertEqual(5, self.tokens("output_tokens"))
        self.assertEqual(1, len(self.segments()))

    def test_only_a_chunk_is_read_at_a_time(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        for second in range(50):
            run.prompt(second * 2)
            run.end_turn(second * 2 + 1)
        original = usage_collect.CHUNK_BYTES
        self.addCleanup(setattr, usage_collect, "CHUNK_BYTES", original)
        usage_collect.CHUNK_BYTES = 1024
        self.read()
        self.assertEqual(50.0, self.seconds())
        self.assertEqual(os.path.getsize(run.path), self.run_row()["read_offset"])


class BackgroundThreadTests(Case):
    def quick(self) -> None:
        for name, value in (("USAGE_START_SECONDS", 0.0), ("USAGE_PAUSE_SECONDS", 0.01)):
            patch = mock.patch.object(housekeeping, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def test_the_thread_reads_a_transcript_into_rows(self) -> None:
        self.quick()
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(30)
        stop = housekeeping.start_usage(self.said.append)
        self.addCleanup(stop.set)
        deadline = time.monotonic() + 20
        while not self.segments() and time.monotonic() < deadline:
            time.sleep(0.05)
        stop.set()
        self.assertEqual(30.0, self.seconds())
        self.assertEqual([], self.said)

    def test_a_pass_that_fails_is_said_once_and_the_next_one_runs(self) -> None:
        self.quick()
        passes: list[int] = []
        healthy = threading.Event()

        def run_pass(_self: object, _report: object, _seconds: float = 1.0) -> bool:
            passes.append(1)
            if len(passes) < 3:
                raise RuntimeError("a defect nobody foresaw")
            healthy.set()
            return False

        with mock.patch.object(usage_collect.Collector, "run_pass", run_pass):
            stop = housekeeping.start_usage(self.said.append)
            self.addCleanup(stop.set)
            self.assertTrue(healthy.wait(20), "the thread did not go on")
            stop.set()
        self.assertEqual(1, len(self.said))
        self.assertIn("a defect nobody foresaw", self.said[0])


if __name__ == "__main__":
    unittest.main()
