"""`valkama migrate 3.1`: a store Valkama 3.0 left, at schema 25, carried to this build once.

The store is built from the catalog 3.0 itself created (`schema25`), so what the steps
meet is that release's declaration rather than this build's restated. Each case runs on a
throwaway store in a temporary home.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import hashlib
import io
import json
import os
import shutil
import sqlite3
import tempfile
import time
import unittest
from unittest import mock

from server import cli, store, store_steps
from server.analytics import store as analytics_store
from server.analytics import uses
from server.hooks import light
from server.telemetry import liveness, usage_reread, usage_store
from tests import schema17, schema25

DAY = "2030-03-04"


class ReleaseMigrationTests(unittest.TestCase):
    def setUp(self) -> None:
        home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(home.cleanup)
        self.home = home.name
        self.path = os.path.join(self.home, "valkama.sqlite3")
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": self.path, "USERPROFILE": self.home, "HOME": self.home}
        )
        patch.start()
        self.addCleanup(patch.stop)
        schema25.build(self.path)
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute(
                "INSERT INTO usage_runs(id, session_id, client, path, reading, human_seconds)"
                " VALUES (1, 's-one', 'claude', 'one.jsonl', 4, 12.5)"
            )
            conn.execute(
                "INSERT INTO usage_segments(run_id, session_id, started_at, ended_at, seconds,"
                " quality, input_tokens, output_tokens) VALUES (1, 's-one',"
                " '2030-03-04T10:00:00.000Z', '2030-03-04T10:01:00.000Z', 60, 'observed', 40, 7)"
            )
            conn.execute(
                "INSERT INTO analytics_surface_uses(day, kind, count) VALUES (?, 'page_open', 3)",
                (DAY,),
            )
            conn.commit()

    def digest(self) -> str:
        with open(self.path, "rb") as handle:
            return hashlib.sha256(handle.read()).hexdigest()

    def read(self, sql: str) -> list[tuple]:
        with store.read_only(self.path) as conn:
            return [tuple(row) for row in conn.execute(sql)]

    def test_a_store_3_0_left_is_refused_untouched_until_the_migration(self) -> None:
        before = self.digest()
        with self.assertRaises(store.ReleaseMigrationRequiredError) as raised:
            store.connect()
        self.assertEqual(
            "this store is at schema 25; run `valkama migrate 3.1` once with every session"
            " stopped; it takes a verified recovery point first",
            str(raised.exception),
        )
        self.assertEqual("3.0", store.store_generation(self.path))
        self.assertEqual(before, self.digest())
        self.assertFalse(os.path.exists(os.path.join(self.home, "backups")))

    def test_the_migration_carries_it_to_this_build_and_keeps_every_row(self) -> None:
        report = store.migrate_release_3_1()

        self.assertEqual("migrated", report["status"])
        self.assertEqual({"from": 25, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        steps = {step["name"]: step for step in report["steps"]}
        self.assertEqual(
            [
                "rows-before",
                "usage-columns",
                "usage-context",
                "analytics-kinds",
                "usage-timeline",
                "usage-holds",
            ],
            list(steps),
        )
        self.assertEqual(
            [
                "usage_runs.parent_seconds",
                "usage_runs.background_seconds",
                "usage_runs.parent_run_id",
                "usage_runs.launch_call_id",
            ],
            steps["usage-columns"]["result"]["columns"],
        )
        self.assertEqual(
            list(usage_store.CONTEXT_TABLES), steps["usage-context"]["result"]["tables"]
        )
        self.assertEqual(
            ["usage_run_states", "usage_run_calls"], steps["usage-timeline"]["result"]["tables"]
        )
        self.assertEqual(["usage_run_call_holds"], steps["usage-holds"]["result"]["tables"])
        self.assertEqual([(30,)], self.read("PRAGMA user_version"))
        self.assertEqual(
            {
                "kinds": [
                    "context_open",
                    "timeline_open",
                    "waits_open",
                    "timeline_cli",
                    "waits_cli",
                    "context_cli",
                    "context_mcp",
                ],
                "counts": 1,
            },
            steps["analytics-kinds"]["result"],
        )
        self.assertEqual(
            ["fresh-shape", "integrity", "rows-kept", "second-run", "recovery-point"],
            [check["name"] for check in report["postconditions"]],
        )
        self.assertTrue(all(check["passed"] for check in report["postconditions"]))
        self.assertEqual(
            [(12.5, 0.0, 0.0, 4)],
            self.read(
                "SELECT human_seconds, parent_seconds, background_seconds, reading FROM usage_runs"
            ),
        )
        self.assertEqual(
            [(40, 7)], self.read("SELECT input_tokens, output_tokens FROM usage_segments")
        )
        for table in (
            *usage_store.CONTEXT_TABLES,
            *usage_store.TIMELINE_TABLES,
            *usage_store.HOLD_TABLES,
        ):
            self.assertEqual([(0,)], self.read(f"SELECT COUNT(*) FROM {table}"))
        # The run read before keeps its place and its rows, with no launching run named.
        self.assertEqual(
            [(None, None)], self.read("SELECT parent_run_id, launch_call_id FROM usage_runs")
        )

        conn = store.connect()
        self.addCleanup(conn.close)
        uses.add(conn, "context_open", dt.date.fromisoformat(DAY))
        self.assertEqual(
            [(DAY, "context_open", 1), (DAY, "page_open", 3)],
            [
                tuple(row)
                for row in conn.execute("SELECT * FROM analytics_surface_uses ORDER BY kind")
            ],
        )
        self.assertEqual([], analytics_store.kinds_refused(conn))

    def test_the_recovery_point_restores_the_store_3_0_left(self) -> None:
        before = self.read("SELECT * FROM usage_segments")
        report = store.migrate_release_3_1()
        point = report["recovery_point"]
        self.assertIn("pre3.1", os.path.basename(point))
        self.assertEqual(os.path.join(self.home, "backups"), os.path.dirname(point))

        # Restoring is putting the point in the store's place, its journal gone.
        for suffix in ("-wal", "-shm"):
            with contextlib.suppress(FileNotFoundError):
                os.remove(self.path + suffix)
        shutil.copyfile(point, self.path)

        self.assertEqual("3.0", store.store_generation(self.path))
        self.assertEqual(before, self.read("SELECT * FROM usage_segments"))
        self.assertEqual([(DAY, "page_open", 3)], self.read("SELECT * FROM analytics_surface_uses"))

    def test_a_store_at_27_is_refused_untouched(self) -> None:
        """A store a build at 27 made lacks the timeline's tracks; this build refuses it rather
        than read it as current. Only a store 3.0 left is migrated: 27 was never released."""

        os.remove(self.path)
        store.connect().close()
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            for table in ("usage_run_states", "usage_run_calls"):
                conn.execute(f"DROP TABLE IF EXISTS {table}")
            conn.execute("PRAGMA user_version = 27")
        before = self.digest()
        with self.assertRaises(store.StoreTooOldError):
            store.connect()
        self.assertEqual(before, self.digest())

    def test_a_second_run_finds_the_store_current(self) -> None:
        store.migrate_release_3_1()
        before = self.digest()
        report = store.migrate_release_3_1()
        self.assertEqual(
            ("current", "the 3.1 migration has already run"), (report["status"], report["message"])
        )
        self.assertEqual(before, self.digest())

    def test_each_migration_refuses_the_other_release_s_store_untouched(self) -> None:
        before = self.digest()
        with self.assertRaises(store.WorkModelPreconditionError) as refused:
            store.migrate_work_model()
        self.assertIn("one Valkama 3.0 left", str(refused.exception))
        self.assertEqual(before, self.digest())

        os.remove(self.path)
        for suffix in ("-wal", "-shm"):
            with contextlib.suppress(FileNotFoundError):
                os.remove(self.path + suffix)
        schema17.build_2_9(self.path)
        before = self.digest()
        with self.assertRaises(store.WorkModelPreconditionError) as refused:
            store.migrate_release_3_1()
        self.assertIn("one Valkama 2.9 left", str(refused.exception))
        self.assertEqual(before, self.digest())
        self.assertFalse(os.path.exists(os.path.join(self.home, "backups")))

    def command(self, *arguments: str) -> tuple[dict, list[str]]:
        """`valkama migrate 3.1` as a new process runs it: its report, and what it said."""

        output, said = io.StringIO(), io.StringIO()
        with (
            mock.patch.dict(liveness._TAKEN, clear=True),
            contextlib.redirect_stdout(output),
            contextlib.redirect_stderr(said),
        ):
            cli.main(["migrate", "3.1", *arguments])
        return json.loads(output.getvalue()), said.getvalue().splitlines()

    def snapshots(self) -> list[str]:
        backups = os.path.join(self.home, "backups")
        return sorted(name for name in os.listdir(backups) if name.endswith(".sqlite3"))

    def test_the_command_reads_every_run_again_before_it_lets_the_store_go(self) -> None:
        # Seen running long enough ago that no server may still hold the store.
        liveness.tick(self.path, time.time() - 10 * liveness.BREAK_SECONDS)

        report, said = self.command()

        self.assertEqual("migrated", report["status"])
        again = report["read_again"]
        self.assertEqual(
            (True, None, 0, 1),
            tuple(again[key] for key in ("finished", "stopped", "rebuilt", "refused")),
        )
        # The one run's transcript is not there: refused, so nothing is left waiting.
        self.assertEqual(
            {"current": 0, "waiting": 0, "reread": 0, "refused": {"no-transcript": 1}},
            again["standing"],
        )
        self.assertIn("read_again", [phase["name"] for phase in report["phases"]])
        self.assertEqual(
            "reading what is new, then again 1 run(s) that wait, with no pause between passes",
            said[0],
        )
        self.assertEqual(again["summary"], said[-1])
        # The migration's point is the only snapshot, and a server started after it, a
        # process of its own, finds no run to read again and takes none.
        self.assertEqual([os.path.basename(report["recovery_point"])], self.snapshots())
        with (
            mock.patch.dict(liveness._TAKEN, clear=True),
            contextlib.closing(light.open_light(self.path, store.STORE_SCHEMA_VERSION)) as conn,
        ):
            self.assertFalse(usage_reread.Reader(conn, self.path).run_pass(said.append))
        self.assertEqual([os.path.basename(report["recovery_point"])], self.snapshots())

    def test_a_dry_run_reads_nothing_again(self) -> None:
        liveness.tick(self.path, time.time() - 10 * liveness.BREAK_SECONDS)

        report, said = self.command("--dry-run")

        self.assertEqual("migrated", report["status"])
        self.assertNotIn("read_again", report)
        self.assertEqual([], said)
        self.assertEqual([(1, 4)], self.read("SELECT id, reading FROM usage_runs"))

    def test_a_step_left_out_fails_the_run_and_the_store_stays_at_25(self) -> None:
        """Without widening the open counts' kinds the store keeps 3.0's `CHECK`: the probes
        of `fresh-shape` find a kind a fresh store takes refused, and nothing is kept."""

        narrowed = (store.USAGE_COLUMNS, store.USAGE_CONTEXT)
        with (
            mock.patch.object(store, "LINE_3_1_STEPS", narrowed),
            self.assertRaises(store_steps.RunFailedError) as failed,
        ):
            store.migrate_release_3_1()
        self.assertEqual(["fresh-shape"], failed.exception.report["failed"])
        self.assertEqual([(25,)], self.read("PRAGMA user_version"))
        self.assertEqual(
            ["background_seconds", "parent_seconds"],
            sorted(
                {"parent_seconds", "background_seconds"}
                - {row[1] for row in self.read("PRAGMA table_info(usage_runs)")}
            ),
        )


if __name__ == "__main__":
    unittest.main()
