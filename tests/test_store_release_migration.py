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
import re
import shutil
import sqlite3
import tempfile
import time
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest import mock

from server import cli, store, store_servers, store_steps
from server.analytics import store as analytics_store
from server.analytics import uses
from server.hooks import light
from server.ops import doctor
from server.planning import service
from server.planning import store as planning_store
from server.telemetry import liveness, usage_reread, usage_store
from tests import schema17, schema25, schema30
from tests.test_store_schema_pin import declaration_digest

DAY = "2030-03-04"
FIXTURES = Path(__file__).parent / "fixtures"
#: The declaration schema 35 was pinned to (`test_store_schema_pin`), its last build's word.
SCHEMA_35_DIGEST = "0d8ff1d972e88d72511cc8a1e1af252246dc3cf570ddaa437f0d5b3a4ed95697"


def step_result(report: dict, name: str) -> dict:
    [step] = [step for step in report["steps"] if step["name"] == name]
    return step["result"]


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

    def test_a_foreign_store_cannot_be_migrated_or_snapshotted(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("UPDATE platform_store_metadata SET owner_id='another-product'")
            conn.commit()
        before = self.digest()
        with self.assertRaisesRegex(sqlite3.OperationalError, "metadata"):
            store.migrate_release_3_1()
        self.assertEqual(before, self.digest())
        self.assertFalse(os.path.exists(os.path.join(self.home, "backups")))

    def test_doctor_names_the_migration_for_the_older_store(self) -> None:
        check = next(row for row in doctor._store_checks() if row["id"] == "store-schema")
        self.assertEqual("warn", check["status"])
        self.assertIn("valkama migrate 3.1", check["fix"])

    def test_a_store_3_0_left_is_refused_untouched_until_the_migration(self) -> None:
        before = self.digest()
        with self.assertRaises(store.ReleaseMigrationRequiredError) as raised:
            store.connect()
        self.assertEqual(
            "this store is at schema 25; run `valkama migrate 3.1` once with its servers"
            " stopped (`--stop-servers` does that on Windows, clients left open);"
            " it takes a verified recovery point first",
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
                "watches",
                "option-results",
                "watch-outcomes",
                "check-receipts",
                "description-versions",
                "mcp-activity",
                "discussion-history",
                "named-estimates",
                "closing-indexes",
                "quota-sources",
                "conditions",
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
        self.assertEqual(["analytics_tunnel_reads"], steps["mcp-activity"]["result"]["tables"])
        self.assertEqual([(0,)], self.read("SELECT count(*) FROM analytics_tunnel_reads"))
        self.assertEqual(
            [("execution_events_write_item",), ("execution_events_write_time",)],
            self.read(
                "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='execution_events'"
                " AND name GLOB 'execution_events_write_*' ORDER BY name"
            ),
        )
        self.assertEqual(
            {"tables": ["work_item_watches"], "events": "widened"}, steps["watches"]["result"]
        )
        self.assertEqual(
            {"columns": ["work_item_requests.option_results"], "events": "widened"},
            steps["option-results"]["result"],
        )
        # The watches' step made the table whole, so nothing is left for the later ones.
        self.assertFalse(steps["watch-outcomes"]["needed"])
        self.assertEqual([(store.STORE_SCHEMA_VERSION,)], self.read("PRAGMA user_version"))
        self.assertEqual(
            {"counts": 1},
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
            "work_item_watches",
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
        self.assertFalse(analytics_store.kinds_listed(conn))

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


class Release32MigrationTests(unittest.TestCase):
    """`valkama migrate 3.2`: a store Valkama 3.1.0 left, at schema 30, carried here once."""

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
        schema30.build(self.path)
        self.seed(self.path)

    def seed(self, path: str) -> None:
        with contextlib.closing(sqlite3.connect(path)) as conn:
            conn.execute(
                "INSERT INTO planning_spaces(planning_space_id, name, key) VALUES ('s1', 'Main', 'MAIN')"
            )
            conn.execute(
                "INSERT INTO workflows(workflow_id, planning_space_id, name, initial_state_id)"
                " VALUES ('w1', 's1', 'default', 'st1')"
            )
            conn.execute(
                "INSERT INTO workflow_states(state_id, workflow_id, key, name, category, position)"
                " VALUES ('st1', 'w1', 'triage', 'Triage', 'triage', 0)"
            )
            conn.execute(
                "INSERT INTO work_items(work_item_id, planning_space_id, number, workflow_id,"
                " state_id, title) VALUES ('i1', 's1', 1, 'w1', 'st1', 'one')"
            )
            conn.execute(
                "INSERT INTO work_item_events(work_item_id, action, detail) VALUES"
                " ('i1', 'created', ''), ('i1', 'triage_seen', 'seen')"
            )
            # A count of a kind 3.1.0 added, which a store before 30 refused.
            conn.execute(
                "INSERT INTO analytics_surface_uses(day, kind, count) VALUES"
                " ('2030-03-04', 'waits_open', 3)"
            )
            conn.commit()

    def digest(self) -> str:
        with open(self.path, "rb") as handle:
            return hashlib.sha256(handle.read()).hexdigest()

    def read(self, sql: str) -> list[tuple]:
        with store.read_only(self.path) as conn:
            return [tuple(row) for row in conn.execute(sql)]

    def test_missing_picture_stops_migration_and_repaired_source_restores(self) -> None:
        from tests.test_planning_images import png

        data = png(5)
        digest = hashlib.sha256(data).hexdigest()
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute(
                "INSERT INTO work_item_images(work_item_id, sha256, media_type, size)"
                " VALUES('i1', ?, 'image/png', ?)",
                (digest, len(data)),
            )
            conn.commit()
        folder = Path(self.home, "images")
        folder.mkdir()
        [(scope,)] = self.read("SELECT data_scope_id FROM platform_store_metadata")
        (folder / ".store").write_text(scope, encoding="utf-8")
        before = self.digest()
        with self.assertRaisesRegex(RuntimeError, "image"):
            store.migrate_release_3_2(self.path)
        self.assertEqual(before, self.digest())
        self.assertEqual([(30,)], self.read("PRAGMA user_version"))
        self.assertEqual([], list(Path(self.home, "backups").glob("*.sqlite3")))

        (folder / digest).write_bytes(data)
        result = store.migrate_release_3_2(self.path)
        point = Path(result["recovery_point"])
        pictures = point.with_suffix(".images")
        self.assertEqual(data, (pictures / digest).read_bytes())
        self.assertEqual(
            "backups-available", doctor._backup_check(self.path)["presentation"]["code"]
        )
        for broken in (b"corrupt", None):
            with self.subTest(broken=broken):
                if broken is None:
                    (pictures / digest).unlink()
                else:
                    (pictures / digest).write_bytes(broken)
                self.assertEqual(
                    "backups-unreadable", doctor._backup_check(self.path)["presentation"]["code"]
                )

    def test_doctor_rejects_another_stores_copy_or_a_wrong_schema(self) -> None:
        result = store.migrate_release_3_2(self.path)
        point = Path(result["recovery_point"])
        self.assertEqual(
            "backups-available", doctor._backup_check(self.path)["presentation"]["code"]
        )
        with contextlib.closing(sqlite3.connect(point)) as conn:
            conn.execute("PRAGMA user_version=25")
        self.assertEqual(
            "backups-unreadable", doctor._backup_check(self.path)["presentation"]["code"]
        )
        with contextlib.closing(sqlite3.connect(point)) as conn:
            conn.execute("PRAGMA user_version=30")
            conn.execute(
                "UPDATE platform_store_metadata SET data_scope_id='54ec1344-049b-4dc7-ae47-ce4d691427cb'"
            )
            conn.commit()
        self.assertEqual(
            "backups-unreadable", doctor._backup_check(self.path)["presentation"]["code"]
        )

    def test_missing_snapshot_after_upgrade_and_a_restore_to_the_old_generation(self) -> None:
        result = store.migrate_release_3_2(self.path)
        self.assertEqual("migrated", result["status"])
        self.assertEqual(
            "backups-available", doctor._backup_check(self.path)["presentation"]["code"]
        )
        point = Path(result["recovery_point"])
        saved = Path(self.home, "untouched.sqlite3")
        shutil.copyfile(point, saved)
        shutil.rmtree(point.parent)
        check = doctor._backup_check(self.path)
        self.assertEqual(
            ("warn", "backups-missing"), (check["status"], check["presentation"]["code"])
        )
        shutil.copyfile(saved, self.path)
        self.assertEqual("3.1", store.store_generation(self.path))
        self.assertEqual(
            "backups-history-unknown", doctor._backup_check(self.path)["presentation"]["code"]
        )

    def test_original_schema_30_backed_up_restored_and_reopened(self) -> None:
        self.migrate_30_with_checklist(early=True)

    def test_schema_30_with_context_counts_backed_up_restored_and_reopened(self) -> None:
        self.migrate_30_with_checklist(early=False)

    def migrate_30_with_checklist(self, *, early: bool) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            if early:
                # The earlier schema-30 build did not yet count context CLI and MCP reads.
                sql = conn.execute(
                    "SELECT sql FROM sqlite_master WHERE name='analytics_surface_uses'"
                ).fetchone()[0]
                conn.execute("ALTER TABLE analytics_surface_uses RENAME TO old_counts")
                conn.execute(sql.replace(", 'context_cli', 'context_mcp'", ""))
                conn.execute("INSERT INTO analytics_surface_uses SELECT * FROM old_counts")
                conn.execute("DROP TABLE old_counts")
            checklist = '[{"id":1,"text":"Writes the result","done":false}]'
            conn.execute("UPDATE work_items SET checklist=? WHERE work_item_id='i1'", (checklist,))
            conn.commit()
            expected = (
                "d3132ccf10a8630eb810df39c892db306436d8ef1ff6b348751dd96fed89006b"
                if early
                else "4635aa19a62b6eace50d004ac8185ebe659869b7aa32d3b58676fba53042c3ed"
            )
            self.assertEqual(expected, declaration_digest(conn))
        report = store.migrate_release_3_2(self.path)
        self.assertEqual({"from": 30, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        self.assertNotIn("read_again", report)
        self.assertEqual([(checklist,)], self.read("SELECT checklist FROM work_items"))
        self.assertEqual([(3,)], self.read("SELECT count FROM analytics_surface_uses"))
        self.assertEqual([(0,)], self.read("SELECT count(*) FROM work_item_check_receipts"))
        self.assertEqual("current", store.migrate_release_3_2(self.path)["status"])
        restored = self.path + "-restored"
        shutil.copyfile(report["recovery_point"], restored)
        self.assertEqual("3.1", store.store_generation(restored))
        with store.read_only(restored) as conn:
            self.assertEqual(
                checklist, conn.execute("SELECT checklist FROM work_items").fetchone()[0]
            )
        self.assertEqual("migrated", store.migrate_release_3_2(restored)["status"])

    def test_schema_33_preserves_watch_and_answer_history_after_rollback_and_retry(self) -> None:
        preview = os.path.join(self.home, "preview.sqlite3")
        fixture = FIXTURES / "store-schema-33.sql"
        schema25.build(preview, fixture=fixture, version=33)
        self.seed(preview)
        result = '[{"status":"applied","option_id":"one"}]'
        with contextlib.closing(sqlite3.connect(preview)) as conn:
            self.assertEqual(
                "2d09b986b83b0a57f53836ac4482cb5d5c43a0438755d86fd0b8f2664bd886a8",
                declaration_digest(conn),
            )
            conn.execute(
                "INSERT INTO work_item_requests(request_id, work_item_id, kind, prompt, fields_json,"
                " author, created_at, status, option_results)"
                " VALUES('q1','i1','question','Keep it?','[]','owner',?,'answered',?)",
                (DAY, result),
            )
            conn.execute(
                "INSERT INTO work_item_watches(watch_id, work_item_id, condition, request_id,"
                " action, wakes, session_id, since, expires_at, state, ended_at, outcome_key,"
                " outcome_values) VALUES('w1','i1','answer','q1','wake','all','session',"
                " ?,?,'fired',?,'old-key','{}')",
                (DAY, DAY, DAY),
            )
            conn.commit()
        self.assertEqual("3.2 preview", store.store_generation(preview))
        with self.assertRaises(store.Release32MigrationRequiredError):
            store.connect(preview)
        without_history = tuple(s for s in store.LINE_3_2_STEPS if s.name != "description-versions")
        with (
            mock.patch.object(store, "LINE_3_2_STEPS", without_history),
            self.assertRaises(store_steps.RunFailedError),
        ):
            store.migrate_release_3_2(preview)
        with store.read_only(preview) as conn:
            self.assertEqual(33, conn.execute("PRAGMA user_version").fetchone()[0])
            self.assertIsNone(
                conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE name='work_item_check_receipts'"
                ).fetchone()
            )
        report = store.migrate_release_3_2(preview)
        self.assertEqual({"from": 33, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        self.assertEqual(
            {
                "analytics-kinds",
                "check-receipts",
                "description-versions",
                "mcp-activity",
                "discussion-history",
                "named-estimates",
                "closing-indexes",
                "quota-sources",
                "conditions",
            },
            {s["name"] for s in report["steps"] if s["needed"] and s["name"] != "rows-before"},
        )
        self.assertEqual("current", store.migrate_release_3_2(preview)["status"])
        restored = preview + "-restored"
        shutil.copyfile(report["recovery_point"], restored)
        for path, version in ((preview, store.STORE_SCHEMA_VERSION), (restored, 33)):
            with self.subTest(version=version), store.read_only(path) as conn:
                self.assertEqual(version, conn.execute("PRAGMA user_version").fetchone()[0])
                self.assertEqual(
                    ("fired", "old-key", "{}"),
                    conn.execute(
                        "SELECT state,outcome_key,outcome_values FROM work_item_watches"
                    ).fetchone(),
                )
                self.assertEqual(
                    result,
                    conn.execute("SELECT option_results FROM work_item_requests").fetchone()[0],
                )
        self.assertEqual("migrated", store.migrate_release_3_2(restored)["status"])

    def discussion_store(self) -> str:
        path = os.path.join(self.home, "discussion.sqlite3")
        # Schema 34 added three tables and the call indexes to the preview.
        # Pin the complete source declaration independently of this build.
        fixture = FIXTURES / "store-schema-33.sql"
        schema25.build(path, fixture=fixture, version=34)
        with contextlib.closing(sqlite3.connect(path)) as conn:
            for step in (store.CHECK_RECEIPTS, store.DESCRIPTION_VERSIONS, store.MCP_ACTIVITY):
                step.run(conn, store_steps.Context(now=DAY))
            self.assertEqual(
                "e905bb8703b9aafc86111f8576d5a0e3733a2f56121cea1eda2edc8e929b6162",
                declaration_digest(conn),
            )
            conn.commit()
        self.seed(path)
        with contextlib.closing(sqlite3.connect(path)) as conn:
            conn.executescript("""
                INSERT INTO execution_events(id,event_uid,kind,identity_state,identity_source)
                  VALUES (7,'a','planning_write','confirmed','browser'),
                         (8,'b','planning_write','confirmed','browser');
                INSERT INTO work_item_comments(id,work_item_id,body,created_at,awaits_reply,reply_to)
                  VALUES (11,'i1','First','2030-03-04T10:00:00Z',1,NULL),
                         (12,'i1','Second','2030-03-04T10:00:00Z',0,NULL),
                         (13,'i1','Third','2030-03-04T10:00:00Z',1,NULL),
                         (14,'i1','Reply','2030-03-04T10:00:00Z',1,12);
                UPDATE work_item_comments SET resolved_by='Lee', resolved_call_id=8,
                  resolved_at='2030-03-04T10:01:00.654321Z' WHERE id IN (11,12);
                UPDATE work_item_comments SET resolution='Final: keep' WHERE id=11;
                INSERT INTO work_item_events(work_item_id,action,detail,author,created_at,call_id)
                  VALUES ('i1','comment_resolved','11: Earlier','Sam','2030-03-04T10:01:00Z',7),
                         ('i1','comment_resolved','13: Initially','Kim','2030-03-04T10:01:00Z',7),
                         ('i1','comment_reopened','13','Kim','2030-03-04T10:01:00Z',7),
                         ('i1','comment_resolved','12','Lee','2030-03-04T10:01:00Z',8),
                         ('i1','comment_resolved','11','Lee','2030-03-04T10:01:00Z',8);
            """)
        return path

    def test_schema_34_decisions_survive_the_upgrade_restore_and_reopen(self) -> None:
        path = self.discussion_store()
        with self.assertRaises(store.Release32MigrationRequiredError):
            store.connect(path)
        with store.read_only(path) as conn:
            before = store.store_backups.logical_identity(conn)
            rows = [
                tuple(row) for row in conn.execute("SELECT * FROM work_item_events ORDER BY id")
            ]
        report = store.migrate_release_3_2(path)
        self.assertEqual({"from": 34, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        self.assertEqual(
            {"marks": 2, "events": 5, "decisions_filled": 1},
            step_result(report, "discussion-history"),
        )
        point = report["recovery_point"]
        self.assertIn("pre3.2", os.path.basename(point))
        with store.read_only(point) as conn:
            self.assertEqual(before, store.store_backups.logical_identity(conn))
        self.assertEqual("backups-available", doctor._backup_check(path)["presentation"]["code"])
        restored = path + "-restored"
        shutil.copyfile(point, restored)
        self.assertEqual("3.2", store.store_generation(restored))
        # Reuse of the same snapshot label must not restore a later source
        # to an earlier revision.
        with contextlib.closing(sqlite3.connect(restored)) as conn:
            conn.execute(
                "UPDATE work_item_events SET detail='11: Final: keep' WHERE id=?", (rows[-1][0],)
            )
            conn.commit()
        replay = store.migrate_release_3_2(restored)
        self.assertNotEqual(point, replay["recovery_point"])
        self.assertEqual(0, step_result(replay, "discussion-history")["decisions_filled"])
        precise = "2030-03-04T10:01:00.654321Z"
        for index, detail in ((-2, "12"), (-1, "11: Final: keep")):
            event = rows[index]
            rows[index] = (*event[:3], detail, event[4], precise, event[6])
        for upgraded in (path, restored):
            self.assertEqual("current", store.migrate_release_3_2(upgraded)["status"])
            with contextlib.closing(store.connect(upgraded)) as conn:
                self.assertEqual(
                    rows,
                    [
                        tuple(row)
                        for row in conn.execute("SELECT * FROM work_item_events ORDER BY id")
                    ],
                )
                fields = {row[1] for row in conn.execute("PRAGMA table_info(work_item_comments)")}
                self.assertFalse(
                    fields & {"resolved_at", "resolved_by", "resolution", "resolved_call_id"}
                )
                item = service.get_work_item(conn, "MAIN-1")
                self.assertEqual(
                    ("Lee", precise, "11: Final: keep"),
                    tuple(item["events"][-1][k] for k in ("author", "at", "detail")),
                )
                waits = {
                    c["id"]: (c["answered"], c.get("wait_ended"))
                    for c in item["comments"]
                    if c.get("awaits_reply")
                }
                self.assertEqual({11: (False, True), 13: (False, None), 14: (False, True)}, waits)

    def schema_35_store(self) -> str:
        path = os.path.join(self.home, "schema-35.sqlite3")
        Path(path).unlink(missing_ok=True)
        fixture = FIXTURES / "store-schema-35.sql"
        schema25.build(path, fixture=fixture, version=35)
        self.seed(path)
        with contextlib.closing(sqlite3.connect(path)) as conn:
            self.assertEqual(SCHEMA_35_DIGEST, declaration_digest(conn))
            conn.executescript("""
                INSERT INTO work_item_events(work_item_id,action,detail)
                  VALUES ('i1','claimed',''), ('i1','released','claude');
                INSERT INTO participation_settings(key,value,updated_at)
                  VALUES ('finding','agent','2030-03-04T10:00:00Z');
                INSERT INTO analytics_surface_uses(day,kind,count)
                  VALUES ('2030-03-04','page_open',12), ('2030-03-05','context_mcp',7);
                INSERT INTO quota_samples(id,at,source,organization,account_uuid,kind,percent)
                  VALUES (3,'2030-03-04T10:00:00.000Z','import','acc','acc','week',40),
                         (9,'2030-03-04T11:00:00.000Z','poll','org',NULL,'week',41);
                INSERT INTO work_item_watches(watch_id,work_item_id,condition,signal,action,wakes,
                    session_id,since,expires_at,state,ended_at,outcome,outcome_key,outcome_values)
                  VALUES ('wa','i1','signal','go','wake','all','s','t','t','waiting',
                          NULL,NULL,NULL,NULL),
                         ('wb','i1','signal','no','wake','setter','s','t','t','expired',
                          't','the time ran out','ran_out','{}');
            """)
        return path

    def test_schema_35_gains_the_estimates_and_keeps_every_row_through_a_restore(self) -> None:
        path = self.schema_35_store()
        self.assertEqual("3.2 at schema 35", store.store_generation(path))
        with self.assertRaises(store.Release32MigrationRequiredError):
            store.connect(path)
        tables = (
            "work_item_events",
            "participation_settings",
            "quota_samples",
            "analytics_surface_uses",
        )
        watched = "SELECT * FROM work_item_watches ORDER BY watch_id"

        def watches() -> list[dict[str, object]]:
            with store.read_only(path) as conn:
                found = conn.execute(watched)
                names = [column[0] for column in found.description]
                return [dict(zip(names, row, strict=True)) for row in found]

        waiting = watches()
        self.assertEqual(["wa", "wb"], [watch["watch_id"] for watch in waiting])

        def rows(found: str) -> list[list[tuple]]:
            with store.read_only(found) as conn:
                return [
                    [tuple(row) for row in conn.execute(f"SELECT * FROM {table} ORDER BY 1, 2")]
                    for table in tables
                ]

        before = rows(path)
        self.assertEqual([4, 1, 2, 3], [len(found) for found in before])
        report = store.migrate_release_3_2(path)
        self.assertEqual({"from": 35, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        self.assertEqual(
            [
                "rows-before",
                "analytics-kinds",
                "named-estimates",
                "closing-indexes",
                "quota-sources",
                "conditions",
            ],
            [step["name"] for step in report["steps"] if step["needed"]],
        )
        self.assertEqual(before, rows(path))
        # The watches' table is built again: a signal is a parameter, the rest is as it was.
        now = watches()
        self.assertEqual(
            [("signal", {"signal": "go"}), ("signal", {"signal": "no"})],
            [(watch["condition"], json.loads(str(watch["params"]))) for watch in now],
        )
        for former_row, row in zip(waiting, now, strict=True):
            kept = former_row.keys() & row.keys()
            self.assertEqual({k: former_row[k] for k in kept}, {k: row[k] for k in kept})
        restored = path + "-restored"
        shutil.copyfile(report["recovery_point"], restored)
        self.assertEqual("3.2 at schema 35", store.store_generation(restored))
        self.assertEqual(before, rows(restored))
        self.assertEqual("migrated", store.migrate_release_3_2(restored)["status"])
        writes = (
            "INSERT INTO work_item_estimates(work_item_id,minutes,named_at) VALUES('i1',45,'x')",
            "INSERT INTO work_item_events(work_item_id,action,detail) VALUES('i1','estimated','45')",
            "INSERT INTO participation_settings(key,value,updated_at)"
            " VALUES('estimate_required','on','x')",
            "INSERT INTO quota_samples(at,source,organization,kind,percent)"
            " VALUES('x','rollout','acc','week',42)",
            "INSERT INTO watch_runner(id,process_id,started_at,passed_at) VALUES(1,7,'x','x')",
            "INSERT INTO analytics_surface_uses(day,kind,count)"
            " VALUES('2030-03-05','by_model_open',1)",
        )
        with contextlib.closing(store.connect(path)) as conn:
            for write in writes:
                conn.execute(write)
        former = self.schema_35_store()
        with contextlib.closing(sqlite3.connect(former)) as conn:
            for write in writes:
                with self.subTest(write=write), self.assertRaises(sqlite3.Error):
                    conn.execute(write)

    def test_a_schema_35_stamp_without_its_tables_is_refused_before_backup(self) -> None:
        path = self.schema_35_store()
        with contextlib.closing(sqlite3.connect(path)) as conn:
            conn.execute("DROP TABLE work_item_check_receipts")
        with self.assertRaisesRegex(sqlite3.OperationalError, "schema-35 declaration"):
            store.migrate_release_3_2(path)
        self.assertFalse(os.path.exists(os.path.join(self.home, "backups")))

    def test_empty_detail_and_two_decisions_in_the_same_call(self) -> None:
        path = self.discussion_store()
        with contextlib.closing(sqlite3.connect(path)) as conn:
            conn.executescript("""
                UPDATE work_item_events SET detail='11: ' WHERE detail='11';
                UPDATE work_item_events SET call_id=8, author='Lee' WHERE detail='11: Earlier';
                UPDATE work_item_comments SET resolution='Final:  keep — без изменений' WHERE id=11;
            """)
        report = store.migrate_release_3_2(path)
        self.assertEqual(1, step_result(report, "discussion-history")["decisions_filled"])
        with store.read_only(path) as conn:
            rows = conn.execute(
                "SELECT detail,created_at FROM work_item_events WHERE detail LIKE '11: %' ORDER BY id"
            )
            self.assertEqual(
                [
                    ("11: Earlier", "2030-03-04T10:01:00Z"),
                    ("11: Final:  keep — без изменений", "2030-03-04T10:01:00.654321Z"),
                ],
                [tuple(row) for row in rows],
            )

    def test_an_event_a_second_after_its_mark_is_kept_when_one_call_wrote_both(self) -> None:
        # The former writer stamped the mark in Python and SQLite stamped the event
        # after it, so a second boundary between them leaves this pair.
        path = self.discussion_store()
        mark = "2030-03-04T10:01:00.999999Z"
        with contextlib.closing(sqlite3.connect(path)) as conn:
            conn.execute("UPDATE work_item_comments SET resolved_at=? WHERE id=11", (mark,))
            conn.execute(
                "UPDATE work_item_events SET created_at='2030-03-04T10:01:01Z' WHERE detail='11'"
            )
            conn.commit()
        foreign = path + "-foreign"
        shutil.copyfile(path, foreign)
        report = store.migrate_release_3_2(path)
        self.assertEqual(2, step_result(report, "discussion-history")["marks"])
        with store.read_only(path) as conn:
            self.assertEqual(
                [("Lee", mark, 8)],
                [
                    tuple(row)
                    for row in conn.execute(
                        "SELECT author,created_at,call_id FROM work_item_events"
                        " WHERE detail='11: Final: keep'"
                    )
                ],
            )
        # The same pair a microsecond apart, of two calls and of none.
        for marked, logged in ((8, 7), (None, None)):
            with self.subTest(marked=marked, logged=logged):
                candidate = f"{foreign}-{logged}"
                shutil.copyfile(foreign, candidate)
                with contextlib.closing(sqlite3.connect(candidate)) as conn:
                    conn.execute(
                        "UPDATE work_item_comments SET resolved_call_id=? WHERE id=11", (marked,)
                    )
                    conn.execute(
                        "UPDATE work_item_events SET call_id=? WHERE detail='11'", (logged,)
                    )
                    conn.commit()
                with self.assertRaisesRegex(
                    store_steps.RunFailedError,
                    r"comment 11 contradicts discussion event \d+: .*time",
                ):
                    store.migrate_release_3_2(candidate)

    def test_the_command_clears_the_servers_first_and_reports_each_outcome_apart(self) -> None:
        self.enterContext(mock.patch.dict(os.environ, {"VALKAMA_DB": self.path}))
        before = self.digest()

        def run(clear: mock.Mock) -> tuple[object, dict, str]:
            output, said = io.StringIO(), io.StringIO()
            code: object = 0
            with (
                mock.patch.object(store_servers, "clear", clear),
                contextlib.redirect_stdout(output),
                contextlib.redirect_stderr(said),
            ):
                try:
                    cli.main(["migrate", "3.2", "--stop-servers"])
                except SystemExit as ended:
                    code = ended.code
            return code, json.loads(output.getvalue()), said.getvalue()

        def busy(_path: str, _say: object) -> dict:
            raise store_servers.NotClearedError("editor.exe (process 7) holds the store")

        code, report, _ = run(mock.Mock(side_effect=busy))
        self.assertEqual("editor.exe (process 7) holds the store; nothing was written", code)
        self.assertEqual("refused", report["status"])
        self.assertEqual(before, self.digest())

        def cleared(_path: str, say: Callable[[str], None]) -> dict:
            say("stopped the MCP server 7")
            return {"stopped": [{"pid": 7, "role": "mcp"}], "seconds": 1.0}

        code, report, said = run(mock.Mock(side_effect=cleared))
        self.assertEqual((0, "migrated"), (code, report["status"]))
        self.assertEqual([{"pid": 7, "role": "mcp"}], report["servers"]["stopped"])
        self.assertIn("launcher install", said)

    def test_a_server_that_ticked_after_the_clearing_still_refuses(self) -> None:
        liveness.tick(self.path, time.time())
        with self.assertRaises(store.WorkModelPreconditionError):
            store.migrate_release_3_2(self.path, clear=lambda _path: {"stopped": []})

    def test_schema_34_conflicts_roll_back_without_reassigning_decisions(self) -> None:
        path = self.discussion_store()
        for change in (
            "author='Rae'",
            "detail='11: Other'",
            "detail='11:  Final: keep'",
            "detail='11: Final: keep '",
            "detail='11: Final:' || char(10) || 'keep'",
            "call_id=7",
            "created_at='2030-03-04T10:01:01Z', call_id=7",
            "created_at='2030-03-04T10:01:01Z', call_id=NULL",
            "created_at='2030-03-04T10:01:01Z', author='Rae'",
            "created_at='2030-03-04T10:01:01.000001Z'",
            "created_at='2030-03-04T10:00:59Z'",
            "created_at='2030-03-04T10:01:00.000123Z'",
            "action='comment_reopened'",
            "detail='14'",
            "detail='not a root'",
            "work_item_id='i2'",
        ):
            with self.subTest(change=change):
                candidate = path + "-candidate"
                shutil.copyfile(path, candidate)
                with contextlib.closing(sqlite3.connect(candidate)) as conn:
                    conn.execute(
                        "INSERT INTO work_items(work_item_id,planning_space_id,number,workflow_id,state_id,title)"
                        " VALUES('i2','s1',2,'w1','st1','Other')"
                    )
                    conn.execute(f"UPDATE work_item_events SET {change} WHERE detail='11'")
                    conn.commit()
                    before = store.store_backups.logical_identity(conn)
                with self.assertRaises(store_steps.RunFailedError) as failed:
                    store.migrate_release_3_2(candidate)
                self.assertEqual(["discussion-history"], failed.exception.report["failed"])
                self.assertIn("nothing changed", failed.exception.report["steps"][-1]["error"])
                with store.read_only(candidate) as conn:
                    self.assertEqual(before, store.store_backups.logical_identity(conn))

    def test_pre32_rejects_a_schema_34_stamp_without_its_declaration(self) -> None:
        # Both generations use the pre3.2 label. A label and an owner match
        # alone cannot make a 30 snapshot stamped 34 safe to restore.
        point = store.migrate_release_3_2(self.path)["recovery_point"]
        with contextlib.closing(sqlite3.connect(point)) as conn:
            conn.execute("PRAGMA user_version=34")
        self.assertEqual(
            "backups-unreadable", doctor._backup_check(self.path)["presentation"]["code"]
        )
        with self.assertRaisesRegex(sqlite3.OperationalError, "schema-34 declaration"):
            store.store_generation(point)

    def test_schema_33_stamp_without_preview_tables_is_refused_before_backup(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("PRAGMA user_version=33")
        before = self.digest()
        with self.assertRaisesRegex(sqlite3.OperationalError, "schema-33 preview declaration"):
            store.migrate_release_3_2(self.path)
        self.assertEqual(before, self.digest())
        self.assertFalse(os.path.exists(os.path.join(self.home, "backups")))
        self.assertEqual("fail", doctor._store_checks()[0]["status"])
        with self.assertRaisesRegex(SystemExit, "schema-33 preview declaration"):
            cli.main(["migrate", "3.2", "--dry-run"])

    def test_release_report_names_the_required_migration_without_writing(self) -> None:
        before = self.digest()
        with self.assertRaisesRegex(SystemExit, "valkama migrate 3.2"):
            cli.main(["released", "--space", "MAIN", "--repo", self.home, "--range", "old..new"])
        self.assertEqual(before, self.digest())

    def test_a_store_3_1_0_left_is_refused_untouched_until_the_migration(self) -> None:
        before = self.digest()
        with self.assertRaises(store.Release32MigrationRequiredError) as raised:
            store.connect()
        self.assertEqual(
            "this store is at schema 30; run `valkama migrate 3.2` once with its servers"
            " stopped (`--stop-servers` does that on Windows, clients left open);"
            " it takes a verified recovery point first",
            str(raised.exception),
        )
        self.assertEqual("3.1", store.store_generation(self.path))
        self.assertEqual(before, self.digest())
        self.assertFalse(os.path.exists(os.path.join(self.home, "backups")))

    def test_the_migration_adds_the_watches_and_keeps_every_row(self) -> None:
        events = self.read("SELECT id, work_item_id, action, detail FROM work_item_events")

        report = store.migrate_release_3_2()

        self.assertEqual("migrated", report["status"])
        self.assertEqual({"from": 30, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        self.assertEqual(
            [
                "rows-before",
                "analytics-kinds",
                "watches",
                "option-results",
                "watch-outcomes",
                "check-receipts",
                "description-versions",
                "mcp-activity",
                "discussion-history",
                "named-estimates",
                "closing-indexes",
                "quota-sources",
                "conditions",
            ],
            [step["name"] for step in report["steps"]],
        )
        self.assertEqual(
            {"tables": ["work_item_watches"], "events": "widened"}, report["steps"][2]["result"]
        )
        self.assertEqual(
            ["fresh-shape", "integrity", "rows-kept", "second-run", "recovery-point"],
            [check["name"] for check in report["postconditions"]],
        )
        self.assertTrue(all(check["passed"] for check in report["postconditions"]))
        self.assertEqual([(store.STORE_SCHEMA_VERSION,)], self.read("PRAGMA user_version"))
        self.assertEqual(
            events, self.read("SELECT id, work_item_id, action, detail FROM work_item_events")
        )
        self.assertEqual(
            [("2030-03-04", "waits_open", 3)],
            self.read("SELECT day, kind, count FROM analytics_surface_uses"),
        )
        self.assertEqual([(0,)], self.read("SELECT COUNT(*) FROM work_item_watches"))
        # The events take a watch's now, which the store before refused.
        conn = store.connect()
        self.addCleanup(conn.close)
        conn.execute(
            "INSERT INTO work_item_events(work_item_id, action, detail) VALUES"
            " ('i1', 'watch_fired', 'w outcome')"
        )
        conn.rollback()

    def test_the_migration_adds_the_results_of_option_actions_and_their_event(self) -> None:
        """Every question keeps its row with nothing carried out, and the events take the line
        an option's action records, which the store before refused."""

        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute(
                "INSERT INTO work_item_requests(request_id, work_item_id, kind, prompt,"
                " fields_json, author, created_at) VALUES"
                " ('r1', 'i1', 'question', 'Which?', '[]', 'user', '2030-03-04T10:00:00Z')"
            )
            conn.commit()
        requests = self.read("SELECT request_id, status, fields_json FROM work_item_requests")

        report = store.migrate_release_3_2()

        [step] = [step for step in report["steps"] if step["name"] == "option-results"]
        self.assertEqual(
            {"columns": ["work_item_requests.option_results"], "events": "widened"},
            step["result"],
        )
        self.assertTrue(all(check["passed"] for check in report["postconditions"]))
        self.assertEqual(
            requests, self.read("SELECT request_id, status, fields_json FROM work_item_requests")
        )
        self.assertEqual([(None,)], self.read("SELECT option_results FROM work_item_requests"))
        conn = store.connect()
        self.addCleanup(conn.close)
        conn.execute(
            "INSERT INTO work_item_events(work_item_id, action, detail) VALUES"
            " ('i1', 'option_action', 'carried_out: Move MAIN-1 «one» to ready')"
        )
        conn.rollback()

    def test_a_watch_added_by_the_migration_holds_its_outcome_s_key_and_values_together(
        self,
    ) -> None:
        store.migrate_release_3_2()
        conn = store.connect()
        self.addCleanup(conn.close)
        watch = (
            "INSERT INTO work_item_watches(watch_id, work_item_id, condition, params, action,"
            " wakes, session_id, since, expires_at, state, ended_at, outcome, outcome_key,"
            """ outcome_values) VALUES(?, 'i1', 'signal', '{"signal":"go"}', 'wake', 'all', 's',"""
            " 't', 't', 'expired', 't', 'the time ran out; the condition did not come', ?, ?)"
        )
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute(watch, ("w1", "ran_out", "{}"))
        with self.assertRaises(sqlite3.IntegrityError):
            conn.execute(watch, ("w2", "ran_out", None))
        conn.rollback()

    def test_the_outcome_s_step_keeps_a_watch_that_ended_before_it(self) -> None:
        """A watch that ended before the outcome's columns keeps its row and its English outcome, with
        no key, so the interface shows it as its text; a second run adds nothing."""

        with contextlib.closing(sqlite3.connect(":memory:")) as conn:
            [watches] = [
                statement
                for statement in schema25.statements(FIXTURES / "store-schema-33.sql")
                if statement.startswith("CREATE TABLE work_item_watches")
            ]
            # As the first builds of schema 33 declared it: without the outcome's columns.
            conn.execute(re.sub(r"\n +outcome_(key|values) [^\n]*", "", watches))
            conn.execute(
                "INSERT INTO work_item_watches(watch_id, work_item_id, condition, signal, action,"
                " wakes, session_id, since, expires_at, state, ended_at, outcome) VALUES"
                " ('w1', 'i1', 'signal', 'go', 'wake', 'all', 's', 't', 't', 'cancelled', 't',"
                " 'cancelled by the owner')"
            )
            self.assertTrue(planning_store.watch_outcomes_missing(conn))

            added = planning_store.add_watch_outcomes(conn)

            self.assertEqual(
                {"columns": ["work_item_watches.outcome_key", "work_item_watches.outcome_values"]},
                added,
            )
            self.assertFalse(planning_store.watch_outcomes_missing(conn))
            self.assertEqual(
                [("w1", "cancelled", "cancelled by the owner", None, None)],
                conn.execute(
                    "SELECT watch_id, state, outcome, outcome_key, outcome_values"
                    " FROM work_item_watches"
                ).fetchall(),
            )
            self.assertEqual({"columns": []}, planning_store.add_watch_outcomes(conn))

    def test_the_recovery_point_restores_the_store_3_1_0_left(self) -> None:
        before = self.read("SELECT id, action FROM work_item_events")
        report = store.migrate_release_3_2()
        point = report["recovery_point"]
        self.assertIn("pre3.2", os.path.basename(point))
        self.assertEqual(os.path.join(self.home, "backups"), os.path.dirname(point))

        # Restoring is putting the point in the store's place, its journal gone.
        for suffix in ("-wal", "-shm"):
            with contextlib.suppress(FileNotFoundError):
                os.remove(self.path + suffix)
        shutil.copyfile(point, self.path)

        self.assertEqual("3.1", store.store_generation(self.path))
        self.assertEqual([(30,)], self.read("PRAGMA user_version"))
        self.assertEqual(before, self.read("SELECT id, action FROM work_item_events"))
        self.assertEqual(
            [("2030-03-04", "waits_open", 3)],
            self.read("SELECT day, kind, count FROM analytics_surface_uses"),
        )
        self.assertEqual(
            [],
            self.read("SELECT name FROM sqlite_master WHERE name = 'work_item_watches'"),
        )

    def test_a_second_run_finds_the_store_current(self) -> None:
        store.migrate_release_3_2()
        before = self.digest()
        report = store.migrate_release_3_2()
        self.assertEqual(
            ("current", "the 3.2 migration has already run"), (report["status"], report["message"])
        )
        self.assertEqual(before, self.digest())

    def test_the_other_migrations_refuse_it_and_it_refuses_theirs_untouched(self) -> None:
        before = self.digest()
        for other in (store.migrate_work_model, store.migrate_release_3_1):
            with self.assertRaises(store.WorkModelPreconditionError) as refused:
                other()
            self.assertIn("one Valkama 3.1 left", str(refused.exception))
            self.assertEqual(before, self.digest())

        os.remove(self.path)
        for suffix in ("-wal", "-shm"):
            with contextlib.suppress(FileNotFoundError):
                os.remove(self.path + suffix)
        schema25.build(self.path)
        before = self.digest()
        with self.assertRaises(store.WorkModelPreconditionError) as refused:
            store.migrate_release_3_2()
        self.assertIn("one Valkama 3.0 left", str(refused.exception))
        self.assertEqual(before, self.digest())
        self.assertFalse(os.path.exists(os.path.join(self.home, "backups")))

    def test_the_command_migrates_it(self) -> None:
        liveness.tick(self.path, time.time() - 10 * liveness.BREAK_SECONDS)
        output = io.StringIO()
        with mock.patch.dict(liveness._TAKEN, clear=True), contextlib.redirect_stdout(output):
            cli.main(["migrate", "3.2"])
        report = json.loads(output.getvalue())
        self.assertEqual(("3.2", "migrated"), (report["migration"], report["status"]))
        self.assertEqual("current", store.store_generation(self.path))

    def test_a_step_left_out_fails_the_run_and_the_store_stays_at_30(self) -> None:
        with (
            mock.patch.object(store, "LINE_3_2_STEPS", ()),
            self.assertRaises(store_steps.RunFailedError) as failed,
        ):
            store.migrate_release_3_2()
        self.assertIn("fresh-shape", failed.exception.report["failed"])
        self.assertEqual([(30,)], self.read("PRAGMA user_version"))

    def test_a_store_at_a_number_no_release_left_is_refused_untouched(self) -> None:
        """Builds of the 3.2 line before 3.1.0 stamped 29, 31 and 32 on scratch stores; none
        is a generation a command carries, so each is refused and left as it was."""

        for version in (29, 31, 32):
            with self.subTest(version=version):
                with contextlib.closing(sqlite3.connect(self.path)) as conn:
                    conn.execute(f"PRAGMA user_version={version}")
                before = self.digest()
                with self.assertRaises(store.StoreTooOldError):
                    store.connect()
                with self.assertRaises(store.StoreTooOldError) as rejected:
                    store.store_generation(self.path)
                self.assertIn("development", str(rejected.exception))
                self.assertNotIn("open it with Valkama 2.9", str(rejected.exception))
                with self.assertRaises(store.StoreTooOldError):
                    store.migrate_release_3_2(self.path)
                check = next(row for row in doctor._store_checks() if row["id"] == "store-schema")
                self.assertEqual("fail", check["status"])
                self.assertEqual("store-schema-development", check["presentation"]["code"])
                self.assertEqual(before, self.digest())


if __name__ == "__main__":
    unittest.main()
