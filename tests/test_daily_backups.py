"""Daily recovery points must restore actual item text and image bytes together."""

from __future__ import annotations

import contextlib
import datetime as dt
import hashlib
import os
import shutil
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from server import daily_backups, housekeeping, store, store_backups, utc
from server.planning import images, service
from tests.test_planning_images import png


class DailyBackupsTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.path = str(self.root / "valkama.sqlite3")
        self.now = dt.datetime(2026, 1, 1, tzinfo=dt.UTC)
        with contextlib.closing(store.connect(self.path)) as conn:
            service.create_planning_space(conn, name="Example", key="EX")
            item = service.create_work_item(conn, space="EX", title="A note with an image")
            self.reference = item["reference"]
            self.digest = images.store(conn, self.reference, png(7))["sha256"]

    def test_a_verified_snapshot_cannot_hide_a_store_that_is_no_longer_writable(self) -> None:
        previous = daily_backups.run(self.path)
        snapshot = Path(previous["directory"], previous["snapshot"])
        before = snapshot.read_bytes()
        self.assertFalse(daily_backups.status(self.path)["due"])
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("UPDATE platform_store_metadata SET is_writable=0")
            conn.commit()
        status = daily_backups.status(self.path)
        self.assertTrue(status["due"])
        self.assertIsNone(status["snapshot"])
        self.assertIn("metadata", status["error"])
        with self.assertRaisesRegex(RuntimeError, "metadata"):
            daily_backups.run(self.path)
        self.assertEqual(before, snapshot.read_bytes())

    def test_an_explicit_protected_store_creates_no_backup_directory_or_lock(self) -> None:
        before = set(self.root.rglob("*"))
        with mock.patch.dict(os.environ, {"VALKAMA_PROTECTED_STORE": self.path}):
            with self.assertRaises(RuntimeError):
                daily_backups.run(self.path, force=True, now=self.now)
        self.assertEqual(before, set(self.root.rglob("*")))

    def test_restore_one_pair_and_catch_up_only_once(self) -> None:
        self.assertTrue(daily_backups.status(self.path)["due"])
        report = daily_backups.run(self.path, now=self.now)
        self.assertIsNone(report["error"])
        folder = Path(report["directory"])
        snapshot = folder / report["snapshot"]
        restored = self.root / "recovered" / "valkama.sqlite3"
        restored.parent.mkdir()
        shutil.copyfile(snapshot, restored)
        shutil.copytree(
            store_backups.images_beside(str(snapshot)), images.directory_beside(str(restored))
        )
        with contextlib.closing(store.connect(str(restored))) as conn:
            title = conn.execute("SELECT title FROM work_items").fetchone()[0]
            self.assertEqual("A note with an image", title)
            self.assertEqual(png(7), images.read(conn, self.digest, item=self.reference)[2])
        later = self.now + dt.timedelta(days=4)
        take = store_backups.live_snapshot
        with mock.patch.object(store_backups, "live_snapshot", wraps=take) as verify:
            latest = daily_backups.run(self.path, now=later)
            self.assertEqual(3, latest["missed"])
            self.assertEqual(latest, daily_backups.run(self.path, now=later))
            self.assertEqual(1, verify.call_count)

    def test_an_empty_neighbour_restores_without_claiming_the_wrong_images(self) -> None:
        other = str(self.root / "second.sqlite3")
        with contextlib.closing(store.connect(other)) as conn:
            service.create_planning_space(conn, name="Other", key="SECOND")
            item = service.create_work_item(conn, space="SECOND", title="Second database")
            conn.commit()
        result = daily_backups.run(other)
        snapshot = Path(result["directory"]) / result["snapshot"]
        self.assertFalse(Path(store_backups.images_beside(str(snapshot))).exists())
        restored = self.root / "restored" / "second.sqlite3"
        restored.parent.mkdir()
        shutil.copyfile(snapshot, restored)
        with contextlib.closing(store.connect(str(restored))) as conn:
            added = images.store(conn, item["reference"], png(9))
            self.assertEqual(png(9), images.read(conn, added["sha256"], item=item["reference"])[2])
        self.assertEqual(png(7), (self.root / "images" / self.digest).read_bytes())

    def test_replacing_the_store_requires_a_new_snapshot_even_on_the_same_day(self) -> None:
        first = daily_backups.run(self.path, now=self.now)
        old = Path(first["directory"]) / first["snapshot"]
        Path(self.path).rename(self.root / "previous.sqlite3")
        with contextlib.closing(store.connect(self.path)) as conn:
            service.create_planning_space(conn, name="Second", key="SC")
            service.create_work_item(conn, space="SC", title="Still needs a backup")
            conn.commit()
        self.assertIsNone(daily_backups.status(self.path)["snapshot"])
        second = daily_backups.run(self.path, now=self.now)
        self.assertFalse(second["due"])
        self.assertEqual(0, second["missed"])
        recent = Path(second["directory"]) / second["snapshot"]
        self.assertNotEqual(old, recent)
        with store.read_only(str(recent)) as conn:
            self.assertEqual(
                [("Still needs a backup",)], conn.execute("SELECT title FROM work_items").fetchall()
            )
        self.assertTrue(old.is_file())

    def test_a_changed_title_after_a_nul_reaches_the_restored_file(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as live:
            live.execute("UPDATE work_items SET title=?", ("title\0old",))
            live.commit()
            first = daily_backups.run(self.path)
            live.execute("UPDATE work_items SET title=?", ("title\0new",))
            live.commit()
            fresh = daily_backups.run(self.path, force=True)
        self.assertNotEqual(first["snapshot"], fresh["snapshot"])
        snapshot = Path(fresh["directory"], fresh["snapshot"])
        with store.read_only(str(snapshot), immutable=True) as restored:
            self.assertEqual(
                "title\0new", restored.execute("SELECT title FROM work_items").fetchone()[0]
            )

    def test_a_backup_cannot_depend_on_a_wal_the_restore_will_not_copy(self) -> None:
        first = daily_backups.run(self.path)
        old = Path(first["directory"], first["snapshot"])
        with (
            contextlib.closing(sqlite3.connect(old)) as editing,
            contextlib.closing(sqlite3.connect(self.path)) as live,
        ):
            editing.execute("PRAGMA journal_mode=WAL")
            for conn in (editing, live):
                conn.execute("UPDATE work_items SET title='only in the journal'")
                conn.commit()
            self.assertGreater(Path(str(old) + "-wal").stat().st_size, 0)
            fresh = daily_backups.run(self.path, force=True)
            restored = self.root / "restored.sqlite3"
            shutil.copyfile(Path(fresh["directory"], fresh["snapshot"]), restored)
            with store.read_only(str(restored), immutable=True) as held:
                self.assertEqual(
                    "only in the journal",
                    held.execute("SELECT title FROM work_items").fetchone()[0],
                )
            self.assertEqual(
                "only in the journal", editing.execute("SELECT title FROM work_items").fetchone()[0]
            )
            self.assertTrue(old.exists())

    def test_dangling_rows_cannot_replace_the_verified_copy(self) -> None:
        report = daily_backups.run(self.path)
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("PRAGMA foreign_keys=OFF")
            conn.execute("UPDATE work_item_images SET work_item_id='missing'")
            conn.commit()
            self.assertEqual("ok", conn.execute("PRAGMA integrity_check").fetchone()[0])
            self.assertIsNotNone(conn.execute("PRAGMA foreign_key_check").fetchone())
        with self.assertRaisesRegex(RuntimeError, "foreign key"):
            daily_backups.run(self.path, force=True)
        self.assertEqual(report["snapshot"], daily_backups.status(self.path)["snapshot"])
        self.assertEqual(1, len(list(Path(report["directory"]).glob("*.sqlite3"))))

    def test_a_missing_image_table_is_not_an_empty_image_collection(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("DROP TABLE work_item_images")
        with self.assertRaisesRegex(RuntimeError, "image"):
            daily_backups.run(self.path)
        self.assertIsNone(daily_backups.status(self.path)["verified_at"])
        self.assertEqual(png(7), (self.root / "images" / self.digest).read_bytes())

    def test_a_restamped_snapshot_cannot_be_reused_for_identical_rows(self) -> None:
        report = daily_backups.run(self.path)
        first = Path(report["directory"], report["snapshot"])
        with contextlib.closing(sqlite3.connect(first)) as conn:
            conn.execute("PRAGMA user_version=30")
        self.assertTrue(daily_backups.status(self.path)["due"])
        refreshed = daily_backups.run(self.path)
        second = Path(refreshed["directory"], refreshed["snapshot"])
        self.assertNotEqual(first, second)
        with store.read_only(str(second), immutable=True) as conn:
            self.assertEqual(
                store.STORE_SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0]
            )

    def test_unreferenced_image_is_excluded_and_a_foreign_marker_blocks_backup(self) -> None:
        original = self.root / "images"
        extra = original / hashlib.sha256(b"unrelated").hexdigest()
        extra.write_bytes(b"unrelated")
        first = daily_backups.run(self.path)
        snapshot = Path(first["directory"]) / first["snapshot"]
        copies = Path(store_backups.images_beside(str(snapshot)))
        self.assertEqual({images.MARKER, self.digest}, {f.name for f in copies.iterdir()})
        self.assertEqual(b"unrelated", extra.read_bytes())
        (original / images.MARKER).write_text("other", encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "owner"):
            daily_backups.run(self.path, force=True)
        self.assertTrue(snapshot.is_file())
        self.assertEqual(png(7), (copies / self.digest).read_bytes())

    def test_status_checks_the_snapshot_marker_and_rejects_extra_files_before_reuse(self) -> None:
        for defect in ("marker", "extra"):
            with self.subTest(defect=defect):
                result = daily_backups.run(self.path)
                snapshot = Path(result["directory"]) / result["snapshot"]
                copies = Path(store_backups.images_beside(str(snapshot)))
                if defect == "marker":
                    (copies / images.MARKER).write_text("other", encoding="utf-8")
                else:
                    (copies / "unexpected").write_bytes(b"foreign")
                self.assertTrue(daily_backups.status(self.path)["due"])
                next_run = daily_backups.run(self.path)
                self.assertNotEqual(result["snapshot"], next_run["snapshot"])
                self.assertFalse(next_run["due"])

    def test_missing_original_never_counts_as_a_success_and_a_retry_recovers(self) -> None:
        picture = Path(images.directory_beside(self.path)) / self.digest
        picture.unlink()
        with self.assertRaisesRegex(RuntimeError, "image"):
            daily_backups.run(self.path)
        failed = daily_backups.status(self.path)
        self.assertIsNone(failed["verified_at"])
        self.assertIn("image", failed["error"])
        picture.write_bytes(png(7))
        recovered = daily_backups.run(self.path)
        self.assertIsNone(recovered["error"])
        self.assertFalse(recovered["due"])

    def test_missing_picture_in_the_copy_is_detected_and_repaired_the_same_day(self) -> None:
        # Keep a second picture in the archive: an existing .images directory is insufficient.
        with contextlib.closing(store.connect(self.path)) as conn:
            second = images.store(conn, self.reference, png(8))["sha256"]
        first = daily_backups.run(self.path)
        folder = Path(first["directory"])
        original = folder / first["snapshot"]
        pictures = Path(store_backups.images_beside(str(original)))
        (pictures / self.digest).unlink()
        with (
            mock.patch.object(
                store_backups, "verify_pictures", side_effect=AssertionError("rehash")
            ),
            mock.patch.object(store_backups, "live_snapshot", side_effect=AssertionError("copy")),
        ):
            damaged = daily_backups.status(self.path)
        self.assertTrue(damaged["due"])
        self.assertIn("image", damaged["error"])
        self.assertEqual(first["verified_at"], damaged["verified_at"])

        recovered = daily_backups.run(self.path)
        self.assertFalse(recovered["due"])
        self.assertIsNone(recovered["error"])
        self.assertNotEqual(first["snapshot"], recovered["snapshot"])
        repaired = Path(store_backups.images_beside(str(folder / recovered["snapshot"])))
        self.assertEqual(png(7), (repaired / self.digest).read_bytes())
        self.assertEqual(png(8), (repaired / second).read_bytes())
        self.assertTrue(Path(str(original) + store_backups.UNVERIFIED_SUFFIX).is_file())
        saved_pictures = Path(str(pictures) + store_backups.UNVERIFIED_SUFFIX)
        self.assertEqual(png(8), (saved_pictures / second).read_bytes())
        self.assertFalse(daily_backups.status(self.path)["due"])

    def test_a_pre_migration_snapshot_cannot_silently_drop_the_image_inventory(self) -> None:
        location = store.backup_location(self.path)
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("PRAGMA user_version=30")
            conn.execute("DROP TABLE work_item_images")
            with self.assertRaisesRegex(RuntimeError, "missing its image table"):
                store_backups.verified_snapshot(conn, "pre3.2", locate=lambda: location)
        self.assertFalse(Path(location.directory).exists())
        self.assertEqual(png(7), (self.root / "images" / self.digest).read_bytes())

    def test_a_picture_needs_a_directory_a_regular_marker_and_a_known_store(self) -> None:
        location = store.backup_location(self.path)
        marker = self.root / "images" / images.MARKER
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            with self.assertRaisesRegex(RuntimeError, "no image directory"):
                store_backups.snapshot(conn, location._replace(images=""), "manual")
            marker.rename(self.root / "marker")
            marker.mkdir()
            with self.assertRaisesRegex(RuntimeError, "no valid owner marker"):
                store_backups.snapshot(conn, location, "manual")
            marker.rmdir()
            (self.root / "marker").rename(marker)
            conn.execute("DROP TABLE platform_store_metadata")
            with self.assertRaisesRegex(RuntimeError, "image owner is unknown"):
                store_backups.snapshot(conn, location, "manual")
        self.assertFalse(Path(location.directory).exists())
        self.assertEqual(png(7), (self.root / "images" / self.digest).read_bytes())

    def test_losing_a_file_during_copy_preserves_the_last_restorable_pair(self) -> None:
        previous = daily_backups.run(self.path)
        folder = Path(previous["directory"])
        old = folder / previous["snapshot"]
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("UPDATE work_items SET title='New title'")
            conn.commit()
        source = self.root / "images" / self.digest
        held = self.root / "held"
        copy = shutil.copyfile

        def disappear(original: Path, destination: Path) -> Path:
            if original == source:
                source.rename(held)
            return copy(original, destination)

        with (
            mock.patch.object(shutil, "copyfile", disappear),
            self.assertRaisesRegex(RuntimeError, "disappeared"),
        ):
            daily_backups.run(self.path, force=True)
        failed = daily_backups.status(self.path)
        self.assertEqual(previous["snapshot"], failed["snapshot"])
        self.assertEqual(previous["verified_at"], failed["verified_at"])
        self.assertIn("disappeared", failed["error"])
        # The pictures are copied first, so no row was: nothing of the attempt is worth keeping.
        self.assertEqual(
            {old, Path(store_backups.images_beside(str(old)))}, set(folder.glob("valkama-*"))
        )

        restored = self.root / "restored" / "valkama.sqlite3"
        restored.parent.mkdir()
        shutil.copyfile(old, restored)
        shutil.copytree(store_backups.images_beside(str(old)), restored.parent / "images")
        with contextlib.closing(store.connect(str(restored))) as conn:
            self.assertEqual(
                "A note with an image", conn.execute("SELECT title FROM work_items").fetchone()[0]
            )
            self.assertEqual(png(7), images.read(conn, self.digest, item=self.reference)[2])
        held.rename(source)
        retry = daily_backups.run(self.path, force=True)
        self.assertIsNone(retry["error"])
        self.assertNotEqual(previous["snapshot"], retry["snapshot"])
        store_backups.verify_pictures(str(folder / retry["snapshot"]))

    def test_others_write_while_the_rows_are_copied_and_the_copy_keeps_its_moment(self) -> None:
        identity = store_backups.logical_identity
        writes: list[str] = []

        def written_meanwhile(conn: sqlite3.Connection) -> str:
            # A write that would have to wait is refused at once.
            if not writes:
                with contextlib.closing(sqlite3.connect(self.path, timeout=0)) as other:
                    other.execute("UPDATE work_items SET title='Written meanwhile'")
                    other.execute("DELETE FROM work_item_images")
                    other.commit()
                (self.root / "images" / self.digest).unlink()
                writes.append("done")
            return identity(conn)

        with mock.patch.object(store_backups, "logical_identity", written_meanwhile):
            report = daily_backups.run(self.path)
        self.assertEqual(["done"], writes)
        self.assertIsNone(report["error"])
        snapshot = str(Path(report["directory"], report["snapshot"]))
        store_backups.verify_pictures(snapshot)
        with store.read_only(snapshot, immutable=True) as conn:
            self.assertEqual(
                "A note with an image", conn.execute("SELECT title FROM work_items").fetchone()[0]
            )
            self.assertEqual({self.digest}, store_backups.picture_names(conn))
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            self.assertEqual(
                "Written meanwhile", conn.execute("SELECT title FROM work_items").fetchone()[0]
            )

    def test_a_failed_sqlite_check_cannot_publish_a_new_snapshot(self) -> None:
        previous = daily_backups.run(self.path)
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("PRAGMA ignore_check_constraints=ON")
            conn.execute("UPDATE work_item_images SET size=0")
            conn.commit()
        with self.assertRaisesRegex(RuntimeError, "source store integrity check failed"):
            daily_backups.run(self.path, force=True)
        self.assertEqual(previous["snapshot"], daily_backups.status(self.path)["snapshot"])
        self.assertEqual(1, len(list(Path(previous["directory"]).glob("*.sqlite3"))))

    def test_a_different_but_readable_copy_is_quarantined_with_its_images(self) -> None:
        verify = store_backups.verify_pictures

        def changed(path: str) -> None:
            verify(path)
            with contextlib.closing(sqlite3.connect(path)) as conn:
                conn.execute("UPDATE work_items SET title='Foreign change'")
                conn.commit()

        with (
            mock.patch.object(store_backups, "verify_pictures", changed),
            self.assertRaisesRegex(RuntimeError, "does not match"),
        ):
            daily_backups.run(self.path)
        failed = daily_backups.status(self.path)
        self.assertIsNone(failed["snapshot"])
        self.assertIsNone(failed["verified_at"])
        folder = Path(failed["directory"])
        self.assertEqual([], list(folder.glob("*.sqlite3")))
        (held,) = folder.glob("*.sqlite3.unverified")
        (pictures,) = folder.glob("*.images.unverified")
        with store.read_only(str(held), immutable=True) as conn:
            self.assertEqual(
                "Foreign change", conn.execute("SELECT title FROM work_items").fetchone()[0]
            )
        self.assertEqual(png(7), (pictures / self.digest).read_bytes())
        retry = daily_backups.run(self.path)
        with store.read_only(str(folder / retry["snapshot"]), immutable=True) as conn:
            self.assertEqual(
                "A note with an image", conn.execute("SELECT title FROM work_items").fetchone()[0]
            )

    def test_a_blocked_quarantine_preserves_both_parts_and_allows_a_fresh_copy(self) -> None:
        current = daily_backups.run(self.path)
        folder = Path(current["directory"])
        rename = os.rename
        for blocked in ("pictures", "database"):
            with self.subTest(blocked=blocked):
                damaged = folder / current["snapshot"]
                pictures = Path(store_backups.images_beside(str(damaged)))
                damaged.write_bytes(b"torn copy")
                locked = damaged if blocked == "database" else pictures

                def deny(source: str, target: str, locked: Path = locked) -> None:
                    if Path(source) == locked:
                        raise PermissionError("held open")
                    rename(source, target)

                with mock.patch.object(os, "rename", deny):
                    current = daily_backups.run(self.path, force=True)
                kept = damaged if blocked == "database" else Path(str(damaged) + ".unverified")
                self.assertTrue(kept.is_file())
                self.assertEqual(b"torn copy", kept.read_bytes())
                self.assertEqual(png(7), (pictures / self.digest).read_bytes())
                fresh = folder / current["snapshot"]
                self.assertNotEqual(damaged, fresh)
                self.assertIsNone(current["error"])
                store_backups.verify_pictures(str(fresh))

    def test_quarantining_the_same_name_twice_keeps_both_recovery_points(self) -> None:
        path = self.root / "retry.sqlite3"
        pictures = Path(store_backups.images_beside(str(path)))
        for data in (b"first", b"second"):
            path.write_bytes(data)
            pictures.mkdir()
            (pictures / "proof").write_bytes(data)
            store_backups.set_aside(str(path))
        self.assertEqual(b"first", Path(str(path) + store_backups.UNVERIFIED_SUFFIX).read_bytes())
        copies = list(self.root.glob("retry.sqlite3*"))
        self.assertEqual({b"first", b"second"}, {p.read_bytes() for p in copies})
        for copy in copies:
            suffix = copy.name.removeprefix(path.name)
            self.assertEqual(
                copy.read_bytes(), (Path(str(pictures) + suffix) / "proof").read_bytes()
            )

    def test_rotation_does_not_touch_the_migration_or_a_hand_made_copy(self) -> None:
        with contextlib.closing(store.connect(self.path)) as conn:
            old = store_backups.snapshot(conn, store.backup_location(self.path), "preupgrade")
            extra = Path(old).with_name("notes.sqlite3")
            extra.write_bytes(b"hand-made")
            for i in range(6):
                service.create_work_item(conn, space="EX", title=f"Task {i}")
                conn.commit()
                result = daily_backups.run(self.path, now=self.now + dt.timedelta(days=i))
        self.assertTrue(Path(old).is_file())
        self.assertEqual(b"hand-made", extra.read_bytes())
        self.assertEqual(5, len(list(Path(result["directory"]).glob("*.sqlite3"))))

    def _aged(self, label: str, days: float, *, path: str = "", schema: int | None = None) -> str:
        """One copy taken before an upgrade, as it stands `days` later."""

        with contextlib.closing(store.connect(path or self.path)) as conn:
            copy = store_backups.snapshot(conn, store.backup_location(self.path), label)
        if schema is not None:
            with contextlib.closing(sqlite3.connect(copy)) as conn:
                conn.execute(f"PRAGMA user_version={schema}")
        taken = utc.now().timestamp() - days * 86400
        os.utime(copy, (taken, taken))
        return copy

    def _left(self, *copies: str) -> list[bool]:
        self.assertEqual(
            [os.path.isfile(copy) for copy in copies],
            [os.path.isdir(store_backups.images_beside(copy)) for copy in copies],
        )
        return [os.path.isfile(copy) for copy in copies]

    def test_copies_of_every_label_share_one_limit(self) -> None:
        other = str(self.root / "other.sqlite3")
        store.connect(other).close()
        foreign = self._aged("pre1.0", 40, path=other)
        named = Path(foreign).with_name("valkama-before-the-move.sqlite3")
        shutil.copyfile(foreign, named)
        copies = [self._aged(f"pre1.{i}", 30 - i) for i in range(5)]
        last = self._aged("pre2.0", 0)
        self.assertEqual([False, False, False, True, True, True], self._left(*copies, last))
        self.assertTrue(os.path.isfile(foreign))
        self.assertTrue(named.is_file())

    def test_the_way_back_from_the_last_migration_outlives_the_limit(self) -> None:
        earlier = [self._aged("pre1.0", 30 - i, schema=1) for i in range(2)]
        later = [self._aged(f"pre2.{i}", 20 - i) for i in range(4)]
        last = self._aged("pre3.0", 0)
        self.assertEqual(
            [False, True, False, False, True, True, True], self._left(*earlier, *later, last)
        )

    def test_one_upgrade_keeps_a_copy_before_each_of_its_steps(self) -> None:
        repeated = self._aged("step-0", 0.4)
        steps = [self._aged(f"step-{i}", 0.3 - i / 20) for i in range(5)]
        last = self._aged("step-5", 0)
        self.assertEqual([False] + [True] * 6, self._left(repeated, *steps, last))

    def test_status_does_not_create_a_missing_database(self) -> None:
        absent = self.root / "missing.sqlite3"
        self.assertTrue(daily_backups.status(str(absent))["due"])
        with self.assertRaises(FileNotFoundError):
            daily_backups.run(str(absent))
        self.assertFalse(absent.exists())

    def test_listener_runs_once_on_start_only_when_enabled(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_DAILY_BACKUPS": "off"}):
            self.assertIsNone(housekeeping.start_backups(self.fail))
        checked = threading.Event()
        with (
            mock.patch.dict(os.environ, {"VALKAMA_DAILY_BACKUPS": "on", "VALKAMA_DB": self.path}),
            mock.patch.object(daily_backups, "run", side_effect=lambda _: checked.set()) as run,
        ):
            loop = housekeeping.start_backups(self.fail)
            assert loop is not None
            try:
                self.assertTrue(checked.wait(3))
            finally:
                loop.stop()
            run.assert_called_once_with(self.path)
