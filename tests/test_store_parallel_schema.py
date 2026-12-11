"""An equal schema number cannot make an unrelated development store writable."""

from __future__ import annotations

import contextlib
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import daily_backups, store
from server.hooks import held_note, light


class OtherBranchStoreTests(unittest.TestCase):
    def test_only_an_empty_database_can_lack_the_planning_tables(self) -> None:
        self.check_refusal(["CREATE TABLE third_party(id INTEGER PRIMARY KEY)"])

    def test_names_alone_do_not_prove_the_tables_compatible(self) -> None:
        self.check_refusal(
            [
                "CREATE TABLE work_items(work_item_id TEXT PRIMARY KEY)",
                "CREATE TABLE work_item_check_receipts(id INTEGER)",
                "CREATE TABLE work_item_description_versions(id INTEGER)",
            ]
        )

    def test_coordination_tables_alone_do_not_prove_the_preview_contract(self) -> None:
        self.check_refusal(
            [
                "CREATE TABLE analytics_tunnel_reads(minute INTEGER PRIMARY KEY,"
                " count INTEGER NOT NULL CHECK(typeof(count) = 'integer' AND count > 0)) WITHOUT ROWID",
                "CREATE TABLE work_items(work_item_id TEXT PRIMARY KEY)",
                "CREATE TABLE work_item_check_receipts(work_item_id, revision, fingerprint, conditions)",
                "CREATE TABLE work_item_description_versions(work_item_id, revision, description,"
                " replaced_by, replaced_at)",
                "CREATE TABLE work_item_watches(outcome_key, outcome_values)",
                "CREATE TABLE work_item_requests(request_id)",
                "CREATE TABLE work_item_request_answers(request_id, version, answers_json)",
                "CREATE TABLE work_item_images(work_item_id, sha256)",
            ]
        )

    def test_a_lost_history_table_cannot_be_backed_up_or_recreated_empty(self) -> None:
        for table, drop in (
            ("work_item_request_answers", "DROP TABLE work_item_request_answers"),
            ("work_item_images", "DROP TABLE work_item_images"),
        ):
            with self.subTest(table=table), tempfile.TemporaryDirectory() as home:
                path = str(Path(home) / "example.sqlite3")
                with contextlib.closing(store.connect(path)) as conn:
                    conn.execute(drop)
                    conn.commit()
                before = Path(path).read_bytes()
                with mock.patch.dict(os.environ, {"VALKAMA_DB": path}):
                    with self.subTest(opener="daily"):
                        with self.assertRaisesRegex(RuntimeError, table):
                            daily_backups.run(path)
                        self.assertIsNone(daily_backups.status(path)["snapshot"])
                    for opener in (store.connect, store.connect_for_read, store.open_read_only):
                        with (
                            self.subTest(opener=opener.__name__),
                            self.assertRaisesRegex(sqlite3.OperationalError, table),
                        ):
                            opener().close()
                    with self.assertRaisesRegex(light.UnwritableError, table):
                        light.open_light(path, store.STORE_SCHEMA_VERSION).close()
                    self.assertEqual(before, Path(path).read_bytes())

    def test_minute_upsert_needs_a_unique_key_even_with_every_column_present(self) -> None:
        with tempfile.TemporaryDirectory() as home:
            path = str(Path(home) / "example.sqlite3")
            with mock.patch.dict(os.environ, {"VALKAMA_DB": path}):
                conn = store.connect()
                try:
                    conn.execute("DROP TABLE analytics_tunnel_reads")
                    conn.execute(
                        "CREATE TABLE analytics_tunnel_reads(minute INTEGER, count INTEGER)"
                    )
                    conn.commit()
                finally:
                    conn.close()
                with self.assertRaisesRegex(sqlite3.OperationalError, "different declaration"):
                    store.connect().close()
                with self.assertRaises(light.UnwritableError):
                    light.open_light(path, store.STORE_SCHEMA_VERSION).close()

    def test_no_read_or_bootstrap_on_a_parallel_schema(self) -> None:
        self.check_refusal(
            [
                "CREATE TABLE work_items(id INTEGER PRIMARY KEY)",
                "CREATE TABLE unrelated_watches(id TEXT)",
            ]
        )

    def check_refusal(self, declarations: list[str]) -> None:
        with tempfile.TemporaryDirectory() as home:
            path = str(Path(home) / "other.sqlite3")
            conn = sqlite3.connect(path)
            for statement in declarations:
                conn.execute(statement)
            conn.execute(f"PRAGMA user_version={store.STORE_SCHEMA_VERSION}")
            conn.commit()
            conn.close()
            before = Path(path).read_bytes()
            with mock.patch.dict(os.environ, {"VALKAMA_DB": path}):
                for opener in (store.connect, store.connect_for_read, store.open_read_only):
                    with self.subTest(opener=opener.__name__):
                        with self.assertRaisesRegex(
                            sqlite3.OperationalError, "different declaration"
                        ):
                            opener().close()
                with self.assertRaises(light.UnwritableError) as caught:
                    light.open_light(path, store.STORE_SCHEMA_VERSION).close()
                self.assertEqual("schema", caught.exception.reason)
                self.assertIsNone(held_note._open(path))
                self.assertEqual(before, Path(path).read_bytes())
