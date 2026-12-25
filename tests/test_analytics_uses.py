"""The counts of how often each analytics surface is used: one row per day and kind.

The table's name, its columns and the kinds are stated here rather than read from
the code under test. A row is a day, a kind and a count, so nothing finer than the day
and no text of any use can be stored: the writer holds the list of kinds, and the table
what the name of one looks like.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import io
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import store, store_backups
from server.analytics import uses

TABLE = "analytics_surface_uses"
SECTIONS = (
    "overview_open",
    "token_kind_open",
    "quota_five_hour_open",
    "quota_week_open",
    "pauses_open",
    "context_open",
    "timeline_open",
    "waits_open",
    "mcp_activity_open",
    "by_seat_open",
    "by_account_open",
    "by_project_open",
    "by_work_item_open",
    "by_executor_open",
    "by_role_open",
    "by_launch_class_open",
    "by_model_open",
    "by_effort_open",
    "by_environment_open",
)
KINDS = (
    "page_open",
    "panel_open",
    "mini_open",
    "task_open",
    *SECTIONS,
    "timeline_cli",
    "waits_cli",
    "context_cli",
    "context_mcp",
)
DAY = dt.date(2030, 3, 4)


class SurfaceUseCountTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": str(self.root / "valkama.sqlite3")})
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)

    def rows(self, conn: sqlite3.Connection | None = None) -> list[tuple]:
        return [
            tuple(row)
            for row in (conn or self.conn).execute(
                f"SELECT day, kind, count FROM {TABLE} ORDER BY day, kind"
            )
        ]

    def test_a_fresh_store_holds_the_table_empty_with_a_day_a_kind_and_a_count(self) -> None:
        columns = [
            (row[1], row[2], bool(row[3]), row[5])
            for row in self.conn.execute(f"PRAGMA table_info({TABLE})")
        ]
        self.assertEqual(
            [("day", "TEXT", True, 1), ("kind", "TEXT", True, 2), ("count", "INTEGER", True, 0)],
            columns,
        )
        self.assertEqual([], self.rows())

    def test_tunnel_counter_keeps_only_the_utc_minute_and_count(self) -> None:
        instant = dt.datetime(1970, 1, 1, 0, 1, 59, tzinfo=dt.UTC)
        with mock.patch.object(
            uses, "_now", side_effect=[instant, instant, instant + dt.timedelta(seconds=1)]
        ):
            for _ in range(3):
                uses.count_read(None, tunnel_store=str(self.root / "valkama.sqlite3"))
        self.assertEqual(
            ["minute", "count"],
            [row[1] for row in self.conn.execute("PRAGMA table_info(analytics_tunnel_reads)")],
        )
        self.assertEqual(
            [(1, 2), (2, 1)],
            [
                tuple(row)
                for row in self.conn.execute("SELECT * FROM analytics_tunnel_reads ORDER BY minute")
            ],
        )

    def test_busy_minutes_are_independent_private_and_scoped_to_the_served_store(self) -> None:
        path = store.db_path()
        before = set(self.root.iterdir())
        self.assertEqual(0, uses.tunnel_missed(self.conn, 1, 3))
        self.assertEqual(before, set(self.root.iterdir()))
        moment = dt.datetime(1970, 1, 1, 0, 1, 59, tzinfo=dt.UTC)
        with (
            contextlib.closing(sqlite3.connect(path)) as lock,
            mock.patch.object(
                uses, "_now", side_effect=[moment, moment, moment + dt.timedelta(seconds=1)]
            ),
        ):
            lock.execute("BEGIN IMMEDIATE")
            for _ in range(3):
                uses.count_read(None, tunnel_store=path, serving=self.conn)
            self.assertEqual(2, uses.tunnel_missed(self.conn, 1, 2))
            self.assertEqual(1, uses.tunnel_missed(self.conn, 2, 3))
            self.assertEqual(0, uses.tunnel_missed(self.conn, 3, 4))
        self.assertEqual(3, uses.tunnel_missed(self.conn, 1, 3))
        self.assertEqual([], self.conn.execute("SELECT * FROM analytics_tunnel_reads").fetchall())
        [misses] = set(self.root.iterdir()) - before
        scope = self.conn.execute("SELECT data_scope_id FROM platform_store_metadata").fetchone()[0]
        self.assertNotIn(scope, misses.name)
        self.assertNotIn(scope.encode(), misses.read_bytes())
        with contextlib.closing(sqlite3.connect(misses)) as ledger:
            self.assertEqual(
                [("missed",)],
                ledger.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall(),
            )
            self.assertEqual(
                ["minute", "count"], [row[1] for row in ledger.execute("PRAGMA table_info(missed)")]
            )
            self.assertEqual(
                [(1, 2), (2, 1)], ledger.execute("SELECT * FROM missed ORDER BY minute").fetchall()
            )
        self.conn.close()
        Path(path).rename(self.root / "first.sqlite3")
        with contextlib.closing(store.connect(path)) as replacement:
            self.assertEqual(0, uses.tunnel_missed(replacement, 1, 3))

    def test_a_missed_read_survives_a_rollback_of_the_serving_transaction(self) -> None:
        self.conn.execute("BEGIN IMMEDIATE")
        self.conn.execute(
            "INSERT INTO analytics_surface_uses(day, kind, count) VALUES ('2030-01-01','page_open',1)"
        )
        uses.count_read(None, tunnel_store=store.db_path(), serving=self.conn)
        self.assertTrue(self.conn.in_transaction)
        self.conn.rollback()
        self.assertEqual([], self.rows())
        self.assertEqual(1, uses.tunnel_missed(self.conn, 0, 10**9))

    def test_a_replaced_store_cannot_receive_the_old_connections_read(self) -> None:
        other = store.connect(str(self.root / "replacement.sqlite3"))
        self.addCleanup(other.close)
        # Simulate a file replacement between the reply and the counter's second open.
        reopened = sqlite3.connect(self.root / "replacement.sqlite3", isolation_level=None)
        with mock.patch.object(uses.light, "open_light", return_value=reopened):
            uses.count_read(None, tunnel_store=store.db_path(), serving=self.conn)
        self.assertEqual(
            0, other.execute("SELECT COUNT(*) FROM analytics_tunnel_reads").fetchone()[0]
        )
        self.assertEqual(0, uses.tunnel_missed(other, 0, 10**9))
        self.assertEqual(1, uses.tunnel_missed(self.conn, 0, 10**9))

    def test_a_second_counter_failure_does_not_mark_a_recorded_tunnel_read_as_missed(self) -> None:
        with mock.patch.object(uses, "add", side_effect=sqlite3.OperationalError("busy")):
            uses.count_read("context_mcp", tunnel_store=store.db_path(), serving=self.conn)
        self.assertEqual(
            1, self.conn.execute("SELECT sum(count) FROM analytics_tunnel_reads").fetchone()[0]
        )
        self.assertEqual(0, uses.tunnel_missed(self.conn, 0, 10**9))

    def test_unreadable_miss_counts_are_unknown_and_never_overwritten(self) -> None:
        before = set(self.root.iterdir())
        with contextlib.closing(sqlite3.connect(store.db_path())) as lock:
            lock.execute("BEGIN IMMEDIATE")
            uses.count_read(None, tunnel_store=store.db_path(), serving=self.conn)
            [ledger] = set(self.root.iterdir()) - before
            ledger.write_bytes(b"damaged")
            self.assertIsNone(uses.tunnel_missed(self.conn, 0, 10**9))
            with contextlib.redirect_stderr(io.StringIO()) as errors:
                uses.count_read(None, tunnel_store=store.db_path(), serving=self.conn)
            self.assertIn("missed tunnel read", errors.getvalue())
            self.assertNotIn(str(self.root), errors.getvalue())
            self.assertEqual(b"damaged", ledger.read_bytes())

    def test_misses_from_separate_processes_count_once_each_while_the_store_is_busy(self) -> None:
        script = """
import contextlib, sys
from server.analytics import tunnel_misses, uses
from server import store
# Long enough on a busy machine: what is asked is that no count overwrites another.
tunnel_misses.WAIT_SECONDS = 20
with store.read_only(sys.argv[1]) as serving:
    for _ in range(3):
        uses.count_read(None, tunnel_store=sys.argv[1], serving=serving)
"""
        path = store.db_path()
        with contextlib.closing(sqlite3.connect(path)) as writer, contextlib.ExitStack() as stack:
            writer.execute("BEGIN IMMEDIATE")
            workers = [
                stack.enter_context(
                    subprocess.Popen(
                        [sys.executable, "-c", script, path],
                        cwd=Path(__file__).parents[1],
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                    )
                )
                for _ in range(3)
            ]
            try:
                for worker in workers:
                    out, errors = worker.communicate(timeout=90)
                    self.assertEqual((0, b""), (worker.returncode, out), errors)
            finally:
                for worker in workers:
                    if worker.poll() is None:
                        worker.kill()
            self.assertEqual(9, uses.tunnel_missed(self.conn, 0, 10**9))
        self.assertEqual(9, uses.tunnel_missed(self.conn, 0, 10**9))

    def test_two_uses_on_one_day_are_one_row_of_two(self) -> None:
        self.assertEqual(1, uses.add(self.conn, "page_open", DAY))
        self.assertEqual(2, uses.add(self.conn, "page_open", DAY))
        self.assertEqual([("2030-03-04", "page_open", 2)], self.rows())

    def test_each_day_and_each_kind_counts_apart(self) -> None:
        for kind in KINDS:
            uses.add(self.conn, kind, DAY)
        uses.add(self.conn, "task_open", DAY + dt.timedelta(days=1))
        self.assertEqual(
            sorted([("2030-03-04", kind, 1) for kind in KINDS] + [("2030-03-05", "task_open", 1)]),
            self.rows(),
        )

    def test_a_count_is_committed_by_the_write(self) -> None:
        uses.add(self.conn, "mini_open", DAY)
        other = sqlite3.connect(store.db_path())
        self.addCleanup(other.close)
        self.assertEqual([("2030-03-04", "mini_open", 1)], self.rows(other))

    def test_an_unknown_kind_is_refused_and_writes_nothing(self) -> None:
        for kind in ("page_opened", "PAGE_OPEN", "", "page_open "):
            with self.subTest(kind=kind), self.assertRaises(uses.UseError):
                uses.add(self.conn, kind, DAY)
        self.assertEqual([], self.rows())
        self.assertFalse(self.conn.in_transaction)

    def test_the_page_reports_the_kinds_the_server_counts_its_sections_by(self) -> None:
        # The page drops a refused report without a word, so a kind spelled another way there
        # would read as a section nobody opens.
        page = Path(__file__).parents[1] / "web/src/pages/analytics/composables/useSectionUses.ts"
        reported = re.findall(r"^  \w+: '(\w+)',$", page.read_text(encoding="utf-8"), re.MULTILINE)
        self.assertEqual(list(SECTIONS), reported)
        for kind in reported:
            uses.record(self.conn, kind, 0)

    def test_a_kind_added_later_needs_no_change_of_the_table(self) -> None:
        with mock.patch.object(uses, "KINDS", (*KINDS, "by_client_open")):
            uses.add(self.conn, "by_client_open", DAY)
        self.assertEqual([("2030-03-04", "by_client_open", 1)], self.rows())

    def test_the_table_itself_refuses_what_is_no_kind_a_finer_time_and_a_non_count(self) -> None:
        for day, kind, count in (
            ("2030-03-04", "MAIN-12", 1),
            ("2030-03-04", "task_12_open", 1),
            ("2030-03-04", "Fix the export_open", 1),
            ("2030-03-04", "экспорт_open", 1),
            ("2030-03-04", "open", 1),
            ("2030-03-04", "_open", 1),
            ("2030-03-04", "a" * 36 + "_open", 1),
            ("2030-03-04T09:00", "page_open", 1),
            ("2030-03-04", "page_open", 0),
            ("2030-03-04", "page_open", "1 MAIN-12"),
        ):
            with self.subTest(day=day, kind=kind, count=count):
                with self.assertRaises(sqlite3.IntegrityError):
                    self.conn.execute(
                        f"INSERT INTO {TABLE}(day, kind, count) VALUES (?, ?, ?)",
                        (day, kind, count),
                    )
                self.conn.rollback()
        self.assertEqual([], self.rows())

    def test_a_snapshot_of_the_store_holds_the_counts(self) -> None:
        uses.add(self.conn, "page_open", DAY)
        uses.add(self.conn, "page_open", DAY)
        uses.add(self.conn, "task_open", DAY)
        snapshot = store_backups.snapshot(self.conn, store.backup_location(), "check")
        copy = sqlite3.connect(f"file:{snapshot}?mode=ro", uri=True)
        self.addCleanup(copy.close)
        self.assertEqual(
            [("2030-03-04", "page_open", 2), ("2030-03-04", "task_open", 1)], self.rows(copy)
        )


if __name__ == "__main__":
    unittest.main()
