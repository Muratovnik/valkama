"""The reads of saved tracks over a pool of processes answer what one process reads."""

import multiprocessing
import os
import sqlite3
import time
import unittest
from collections.abc import Callable
from concurrent import futures
from functools import partial
from typing import Any
from unittest import mock

from server.analytics import timeline, usage, waits, workers
from server.telemetry.usage_states import (
    BACKGROUND,
    CALL,
    HOOK,
    HUMAN_PROMPT,
    HUMAN_QUESTION,
    MODEL,
    TOOL,
)
from server.telemetry.usage_store import READING
from tests.analytics_fixtures import UsageStore, stamp


def die(_conn: sqlite3.Connection, _piece: int) -> int:
    """A piece whose process ends without an answer, as one the system stops does."""

    os._exit(1)


def count_items(conn: sqlite3.Connection, piece: int) -> tuple[int, int]:
    return piece, conn.execute("SELECT COUNT(*) FROM work_items").fetchone()[0]


def linger(_conn: sqlite3.Connection, seconds: float) -> None:
    time.sleep(seconds)


def children_gone(within: float = 15.0) -> bool:
    ends = time.monotonic() + within
    while multiprocessing.active_children():
        if time.monotonic() > ends:
            return False
        time.sleep(0.05)
    return True


class PooledReadsTests(UsageStore):
    def setUp(self) -> None:
        super().setUp()
        self.pool = workers.Workers(most=2)
        self.addCleanup(self.pool.close)
        self.goal, _ = self.item("Goal", kind="goal")
        _, mine = self.item("Mine", parent=self.goal)
        _, other = self.item("Another goal's")
        for index in range(6):
            session, item = f"session-{index}", (mine, other, None)[index % 3]
            self.segment(session, index, 90 + index, item=item)
            run = self.runs[session, ""]
            self.conn.execute("UPDATE usage_runs SET reading = ? WHERE id = ?", (READING, run))
            rows = (
                (MODEL, 0, 10.5),
                (TOOL, 10.5, 30.25),
                (HUMAN_QUESTION, 30.25, 40),
                (TOOL, 40, 60.1),
                (BACKGROUND, 60.1, 70),
                (HUMAN_PROMPT, 70, 90),
            )
            self.conn.executemany(
                "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds,"
                " work_item_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                [
                    (run, at, state, stamp(start + index), stamp(end + index), end - start, item)
                    for at, (state, start, end) in enumerate(rows)
                ],
            )
            self.conn.executemany(
                "INSERT INTO usage_run_calls(run_id, ordinal, kind, call_id, started_at, ended_at,"
                " tool, program, hook_event, held_seconds, ran_seconds, work_item_id)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (run, 0, CALL, "a", stamp(11), stamp(20), "exec", "git", None, 9, 9, item),
                    (
                        run,
                        1,
                        HOOK,
                        None,
                        stamp(20),
                        stamp(22),
                        None,
                        None,
                        "PreToolUse",
                        0,
                        2,
                        item,
                    ),
                    (
                        run,
                        2,
                        CALL,
                        "b",
                        stamp(41),
                        stamp(50 + index),
                        "read",
                        None,
                        None,
                        9,
                        8,
                        item,
                    ),
                ],
            )
            self.conn.executemany(
                "INSERT INTO usage_run_call_holds(run_id, call_ordinal, ordinal, state, started_at,"
                " ended_at, seconds, work_item_id) VALUES (?, ?, 0, ?, ?, ?, ?, ?)",
                [
                    (run, 0, TOOL, stamp(11), stamp(20), 9, item),
                    (run, 2, TOOL, stamp(41), stamp(50 + index), 9 + index, item),
                ],
            )
        self.conn.commit()

    def pooled(self, read: Callable[[], dict]) -> tuple[dict, int]:
        """What `read` answers with the pool in reach of any read, and its pieces."""

        sent: list[int] = []

        def over(path: str, task: Callable, pieces: list, **options: Any) -> list | None:
            sent.append(len(pieces))
            return self.pool.map(path, task, pieces, **options)

        with (
            mock.patch.object(timeline, "POOL_ROWS", 1),
            mock.patch.object(timeline, "_PIECE_ROWS", 1),
            mock.patch.object(usage, "APART_STRETCHES", 1),
            mock.patch.object(workers.WORKERS, "map", side_effect=over),
        ):
            return read(), sum(sent)

    def test_a_report_worked_out_apart_says_what_this_process_would(self) -> None:
        # The oracle is the same report worked out here, which its fewer stretches keep here.
        for by, compare, filters in (
            ([], True, {}),
            (["work_item"], True, {}),
            (["context_source"], False, {}),
            (["project", "model"], False, {usage.ROLE: ["main"]}),
        ):
            request = usage.query(
                start=stamp(5), end=stamp(80), group_by=by, compare=compare, filters=filters
            )
            read = partial(usage.read, self.conn, request, share_segments=True)
            with self.subTest(by=by):
                here = read()
                self.assertGreater(here["total"]["agent_seconds"], 0)
                self.assertEqual((here, 1), self.pooled(read))

    def test_a_report_of_one_work_is_worked_out_here(self) -> None:
        request = usage.query(
            start=stamp(5), end=stamp(80), filters={usage.EXECUTOR: ["session-1"]}
        )
        read = partial(usage.read, self.conn, request, share_segments=True)
        self.assertEqual((read(), 0), self.pooled(read))

    def test_a_report_nobody_waits_for_is_left(self) -> None:
        left = mock.Mock(side_effect=[None, None, RuntimeError("abandoned")])
        path = workers.store_path(self.conn)
        assert path is not None
        with self.assertRaisesRegex(RuntimeError, "abandoned"):
            self.pool.map(path, linger, [2.0], checkpoint=left)

    def test_every_grouping_and_the_timeline_answer_alike_over_the_pool(self) -> None:
        # The oracle is the same store read by one process, which the pool's threshold keeps here.
        period = usage.query(start=stamp(5), end=stamp(80))
        filtered = usage.query(
            start=stamp(5), end=stamp(80), filters={usage.EXECUTOR: ["session-1"]}
        )
        reads: dict[str, Callable[[], dict]] = {}
        for by in waits.BY:
            for scope, request in {
                "all": waits.query(period, by=by, limit=2),
                "goal": waits.query(period, by=by, limit=2, scope="goal", references=[self.goal]),
                "filtered": waits.query(filtered, by=by, limit=2),
            }.items():
                reads[f"{by} {scope}"] = partial(waits.read, self.conn, request)
        for scope, reference in (("goal", self.goal), ("session", "session-0")):
            drawn = timeline.query(
                scope=scope, references=[reference], start=stamp(5), end=stamp(80), width=50
            )
            reads[f"timeline {scope}"] = partial(timeline.read, self.conn, drawn)
        for name, read in reads.items():
            with self.subTest(name):
                alone = read()
                answer, pieces = self.pooled(read)
                self.assertEqual(alone, answer)
                self.assertTrue(alone["seconds_by_state"])
                # A session alone is one run and so one piece; every other read is cut.
                self.assertGreaterEqual(pieces, 1 if name == "timeline session" else 2)

    def test_rows_only_this_connection_holds_are_read_here(self) -> None:
        period = usage.query(start=stamp(0), end=stamp(200))
        self.conn.execute("UPDATE usage_run_states SET state = ? WHERE state = ?", (TOOL, MODEL))
        answer, pieces = self.pooled(lambda: waits.read(self.conn, waits.query(period)))
        self.assertEqual(0, pieces)
        self.assertNotIn(MODEL, answer["seconds_by_state"])

    def test_a_pool_that_cannot_start_or_dies_leaves_the_read_to_this_process(self) -> None:
        path = workers.store_path(self.conn)
        assert path is not None
        self.assertIsNone(self.pool.map(path, die, [1]))
        # The dead pool is not kept: the next read starts one of its own.
        self.assertEqual([(1, 3), (2, 3)], self.pool.map(path, count_items, [1, 2]))
        self.pool.close()
        with mock.patch.object(futures, "ProcessPoolExecutor", side_effect=OSError("no process")):
            period = usage.query(start=stamp(0), end=stamp(200))
            answer, _ = self.pooled(lambda: waits.read(self.conn, waits.query(period)))
        self.assertEqual(waits.read(self.conn, waits.query(period)), answer)

    def test_an_idle_pool_ends_and_a_closed_one_leaves_no_process(self) -> None:
        path = workers.store_path(self.conn)
        assert path is not None
        brief = workers.Workers(most=2, keep_seconds=0.05)
        self.addCleanup(brief.close)
        self.assertEqual([(7, 3)], brief.map(path, count_items, [7]))
        self.assertTrue(children_gone())
        self.pool.map(path, count_items, [1, 2])
        self.assertTrue(multiprocessing.active_children())
        self.pool.close()
        self.assertEqual([], multiprocessing.active_children())


class StretchTests(unittest.TestCase):
    def test_only_touching_rows_of_one_run_on_one_item_become_one(self) -> None:
        rows = [
            (1, "a", "s", "", MODEL, stamp(0), stamp(1)),
            (1, "a", "s", "", TOOL, stamp(1), stamp(2)),
            (1, "a", "s", "", TOOL, stamp(3), stamp(4)),
            (1, "b", "s", "", TOOL, stamp(4), stamp(5)),
            (2, "b", "t", "", TOOL, stamp(5), stamp(6)),
        ]
        self.assertEqual(
            [
                ("a", "s", stamp(0), stamp(2)),
                ("a", "s", stamp(3), stamp(4)),
                ("b", "s", stamp(4), stamp(5)),
                ("b", "t", stamp(5), stamp(6)),
            ],
            [
                (row["work_item_id"], row["session_id"], row["started_at"], row["ended_at"])
                for row in timeline._stretches(rows)
            ],
        )


if __name__ == "__main__":
    unittest.main()
