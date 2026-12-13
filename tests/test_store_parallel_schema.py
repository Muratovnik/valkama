"""An equal schema number cannot make an unrelated development store writable."""

from __future__ import annotations

import contextlib
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import daily_backups, store, store_backups, store_shape
from server.hooks import held_note, light, notify
from server.planning import images, service
from server.projects import scopes
from server.store_identity import metadata
from tests.test_planning_images import png


class OtherBranchStoreTests(unittest.TestCase):
    def test_subscription_upgrade_requires_a_verified_copy_before_creation(self) -> None:
        with tempfile.TemporaryDirectory() as root:
            path = os.path.join(root, "data.sqlite3")
            with contextlib.closing(store.connect(path)) as conn:
                conn.execute("DROP TABLE work_item_subscriptions")
                conn.commit()
            with (
                mock.patch.object(
                    store.store_backups, "verified_snapshot", side_effect=OSError("no copy")
                ),
                self.assertRaisesRegex(OSError, "no copy"),
            ):
                store.connect(path).close()
            query = "SELECT 1 FROM sqlite_master WHERE name='work_item_subscriptions'"
            with contextlib.closing(sqlite3.connect(path)) as conn:
                self.assertIsNone(conn.execute(query).fetchone())
            with contextlib.closing(store.connect(path)) as conn:
                self.assertIsNotNone(conn.execute(query).fetchone())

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

    def test_the_light_check_and_the_full_catalog_cover_the_same_tables(self) -> None:
        migrations = {
            "platform_store_metadata",
            "platform_ui_prefs",
            "work_item_requests",
            "work_item_request_answers",
        }
        self.assertEqual(set(store.SCHEMA_TABLES), store_shape.HISTORY | migrations)

    def test_a_lost_history_table_cannot_be_backed_up_or_recreated_empty(self) -> None:
        for table, drop in (
            ("work_item_request_answers", "DROP TABLE work_item_request_answers"),
            ("work_item_images", "DROP TABLE work_item_images"),
            ("work_item_commits", "DROP TABLE work_item_commits"),
            ("session_events", "DROP TABLE session_events"),
            ("work_item_links", "DROP TABLE work_item_links"),
            ("work_item_projects", "DROP TABLE work_item_projects"),
            ("work_item_refs", "DROP TABLE work_item_refs"),
            ("work_item_baselines", "DROP TABLE work_item_baselines"),
            ("execution_events", "DROP TABLE execution_events"),
            ("execution_sessions", "DROP TABLE execution_sessions"),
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


class PrimaryStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        home = self.enterContext(tempfile.TemporaryDirectory())
        self.path = str(Path(home) / "store.sqlite3")
        self.enterContext(mock.patch.dict(os.environ, {"VALKAMA_DB": self.path}))
        with contextlib.closing(store.connect()) as conn:
            self.identity = metadata.read_store_metadata(conn)["data_scope_id"]
            conn.execute("PRAGMA journal_mode=DELETE")

    def assert_hook_refused(self, result: sqlite3.Connection | None) -> None:
        if result is not None:
            result.close()
            self.fail("a hook opened the refused store")

    def test_existing_store_refused_before_wal_or_any_identity_repair(self) -> None:
        original = Path(self.path).read_bytes()
        for change in (
            "DELETE FROM platform_store_metadata",
            "DROP TABLE platform_store_metadata",
            "ALTER TABLE platform_store_metadata DROP COLUMN created_at",
            "UPDATE platform_store_metadata SET owner_id='another-product'",
            "UPDATE platform_store_metadata SET is_primary=0",
            "UPDATE platform_store_metadata SET is_writable=0",
            "UPDATE platform_store_metadata SET is_primary=2",
            "UPDATE platform_store_metadata SET is_writable=-1",
            "UPDATE platform_store_metadata SET is_writable='yes'",
            "UPDATE platform_store_metadata SET data_scope_id='broken'",
            "UPDATE platform_store_metadata SET data_scope_id='123E4567-E89B-42D3-A456-426614174000'",
            "UPDATE platform_store_metadata SET data_scope_id='123e4567-e89b-72d3-a456-426614174000'",
            "UPDATE platform_store_metadata SET data_scope_id='123e4567-e89b-42d3-0456-426614174000'",
            "INSERT INTO platform_store_metadata VALUES"
            " (2,'123e4567-e89b-42d3-a456-426614174000','valkama',1,1,'2026-02-01')",
        ):
            with self.subTest(change=change):
                Path(self.path).write_bytes(original)
                with contextlib.closing(sqlite3.connect(self.path)) as conn:
                    conn.execute("PRAGMA ignore_check_constraints=ON")
                    conn.execute(change)
                    conn.commit()
                before = Path(self.path).read_bytes()
                for opener in (store.open_read_only, store.connect_for_read, store.connect):
                    with (
                        self.subTest(opener=opener.__name__),
                        self.assertRaisesRegex(sqlite3.OperationalError, "metadata"),
                    ):
                        opener().close()
                with self.assertRaisesRegex(light.UnwritableError, "metadata"):
                    light.open_light(self.path, store.STORE_SCHEMA_VERSION).close()
                self.assert_hook_refused(held_note._open(self.path))
                self.assert_hook_refused(notify.connect(self.path))
                self.assertEqual(before, Path(self.path).read_bytes())

    def test_attached_store_can_be_non_primary_and_read_only(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("UPDATE platform_store_metadata SET is_primary=0, is_writable=0")
            conn.commit()
        scope = {"name": "attached", "path": self.path}
        with contextlib.closing(scopes.open_readonly(scope)) as attached:
            self.assertEqual(self.identity, metadata.read_store_metadata(attached)["data_scope_id"])
            with self.assertRaises(sqlite3.OperationalError):
                attached.execute("DELETE FROM platform_store_metadata")

    def test_bootstrap_uses_actual_empty_schema_even_when_already_stamped(self) -> None:
        path = str(Path(self.path).with_name("empty.sqlite3"))
        with contextlib.closing(sqlite3.connect(path)) as conn:
            conn.execute(f"PRAGMA user_version={store.STORE_SCHEMA_VERSION}")
        with mock.patch.dict(os.environ, {"VALKAMA_DB": path}):
            with self.assertRaises(sqlite3.OperationalError):
                store.open_read_only().close()
            with contextlib.closing(store.connect_for_read()) as initialized:
                created = metadata.read_store_metadata(initialized)["data_scope_id"]
            with contextlib.closing(store.connect()) as reopened:
                self.assertEqual(created, metadata.read_store_metadata(reopened)["data_scope_id"])

    def test_readonly_attachment_obeys_the_suite_exclusion_for_aliases(self) -> None:
        alias = Path(self.path).with_name("also.sqlite3")
        os.link(self.path, alias)
        with mock.patch.dict(os.environ, {"VALKAMA_PROTECTED_STORE": self.path}):
            for path in (self.path, str(alias)):
                with self.subTest(path=path), self.assertRaises(scopes.ScopeError):
                    scopes.open_readonly({"path": path, "name": "other"}).close()

    def test_rename_with_an_image_requires_a_matching_recovery_point(self) -> None:
        with contextlib.closing(store.connect()) as conn:
            service.create_planning_space(conn, name="Example", key="EX")
            item = service.create_work_item(conn, space="EX", title="An image")
            reference = item["reference"]
            digest = images.store(conn, reference, png(8))["sha256"]
            conn.execute("UPDATE platform_store_metadata SET owner_id='hub'")
            conn.execute("ALTER TABLE platform_store_metadata RENAME TO hub_store_metadata")
            conn.commit()
        with mock.patch.object(store_backups, "snapshot_identity", return_value="wrong"):
            with self.assertRaisesRegex(RuntimeError, "does not match"):
                store.connect().close()
        with contextlib.closing(store.connect()) as renamed:
            self.assertEqual(self.identity, metadata.read_store_metadata(renamed)["data_scope_id"])
            self.assertEqual(png(8), images.read(renamed, digest, item=reference).data)
        [saved] = Path(self.path).parent.rglob("*-prerename-*.sqlite3")
        store_backups.verify_pictures(str(saved))
        with contextlib.closing(sqlite3.connect(saved)) as backup:
            row = backup.execute("SELECT data_scope_id FROM hub_store_metadata").fetchone()
            self.assertEqual((self.identity,), row)

    def test_rename_keeps_the_existing_identity_after_a_recovery_point(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("UPDATE platform_store_metadata SET owner_id='hub'")
            conn.execute("ALTER TABLE platform_store_metadata RENAME TO hub_store_metadata")
            conn.commit()
        with self.assertRaises(light.UnwritableError):
            light.open_light(self.path, store.STORE_SCHEMA_VERSION).close()
        with contextlib.closing(store.connect()) as renamed:
            current = metadata.read_store_metadata(renamed)
            self.assertEqual(self.identity, current["data_scope_id"])
            self.assertEqual(metadata.PLATFORM_OWNER_ID, current["owner_id"])
        self.assertTrue(list(Path(self.path).parent.rglob("*-prerename-*.sqlite3")))

    def test_explicit_hook_readers_do_not_open_a_protected_store(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_PROTECTED_STORE": self.path}):
            self.assert_hook_refused(notify.connect(self.path))
            self.assert_hook_refused(held_note._open(self.path))
