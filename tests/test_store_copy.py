"""`store.copy_store`: a copy holds every commit and leaves the source as it found it.

Each case copies a throwaway store in WAL mode, as the product keeps its own.
"""

from __future__ import annotations

import contextlib
import hashlib
import os
import sqlite3
import tempfile
import unittest
from collections.abc import Callable, Iterator
from pathlib import Path
from unittest import mock

from server import store
from server.planning import images as planning_images
from server.store_identity import metadata


class CopyStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.source = self.root / "source" / "valkama.sqlite3"
        self.source.parent.mkdir()
        self.target = self.root / "copy"
        with contextlib.closing(sqlite3.connect(self.source)) as connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("CREATE TABLE notes (value TEXT)")
            connection.execute("INSERT INTO notes VALUES ('committed')")
            connection.commit()

    def copied_notes(self, copy: str) -> list[str]:
        with contextlib.closing(
            sqlite3.connect(f"{Path(copy).as_uri()}?mode=ro", uri=True)
        ) as held:
            return [row[0] for row in held.execute("SELECT value FROM notes ORDER BY rowid")]

    def test_a_store_open_nowhere_is_copied_and_left_without_a_journal(self) -> None:
        self.assertEqual(["valkama.sqlite3"], os.listdir(self.source.parent))
        before = self.source.read_bytes()

        copy = store.copy_store(str(self.source), str(self.target))

        self.assertEqual(["committed"], self.copied_notes(copy))
        self.assertEqual(["valkama.sqlite3"], os.listdir(self.source.parent))
        self.assertEqual(before, self.source.read_bytes())

    def test_a_store_open_elsewhere_is_copied_with_the_commits_only_its_journal_holds(
        self,
    ) -> None:
        writer = sqlite3.connect(self.source)
        self.addCleanup(writer.close)
        writer.execute("PRAGMA wal_autocheckpoint=0")
        writer.execute("INSERT INTO notes VALUES ('in the journal')")
        writer.commit()
        self.assertTrue(Path(f"{self.source}-wal").stat().st_size > 0)

        copy = store.copy_store(str(self.source), str(self.target))

        self.assertEqual(["committed", "in the journal"], self.copied_notes(copy))

    def test_a_dangling_link_cannot_redirect_a_trial_copy(self) -> None:
        self.target.mkdir()
        outside = self.root / "outside.sqlite3"
        link = self.target / "valkama.sqlite3"
        try:
            link.symlink_to(outside)
        except OSError as error:
            self.skipTest(f"symbolic links unavailable: {error}")
        with self.assertRaises(FileExistsError):
            store.copy_store(str(self.source), str(self.target))
        self.assertTrue(link.is_symlink())
        self.assertFalse(outside.exists())

    def test_unclaimed_journals_in_the_target_stay_untouched(self) -> None:
        for suffix in ("-wal", "-shm", "-journal"):
            with self.subTest(suffix=suffix):
                folder = self.target / suffix
                folder.mkdir(parents=True)
                journal = folder / f"valkama.sqlite3{suffix}"
                journal.write_bytes(b"keep")
                with self.assertRaises(FileExistsError):
                    store.copy_store(str(self.source), str(folder))
                self.assertEqual(b"keep", journal.read_bytes())
                self.assertEqual([journal], list(folder.iterdir()))

    def test_a_store_written_while_it_was_copied_is_refused_and_no_copy_is_left(self) -> None:
        stamps = iter([(1, 1), (2, 2)])
        with (
            mock.patch.object(store, "_stamp", side_effect=lambda _path: next(stamps)),
            self.assertRaisesRegex(RuntimeError, "opened while it was copied"),
        ):
            store.copy_store(str(self.source), str(self.target))

        self.assertFalse((self.target / "valkama.sqlite3").exists())


class CopiedPicturesTests(unittest.TestCase):
    """A copy's pictures come from the state its rows were copied in, with a writer at work.

    The source is open elsewhere, as a dry run beside a running server finds it, and
    the writer's change lands between the copy of the rows and that of the files.
    """

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        root = Path(directory.name).resolve()
        self.source = root / "source" / "valkama.sqlite3"
        self.source.parent.mkdir()
        self.target = root / "copy"
        self.pictures = Path(planning_images.directory_beside(str(self.source)))
        self.pictures.mkdir()
        self.writer = sqlite3.connect(self.source)
        self.addCleanup(self.writer.close)
        self.writer.execute("PRAGMA journal_mode=WAL")
        self.writer.execute("CREATE TABLE work_item_images (work_item_id TEXT, sha256 TEXT)")
        identity = metadata.ensure_store_metadata(self.writer, owner_id=metadata.PLATFORM_OWNER_ID)
        self.scope = identity["data_scope_id"]
        (self.pictures / planning_images.MARKER).write_text(self.scope, encoding="utf-8")
        self.kept = self.add(b"a kept picture", "EX-1")
        self.taken = self.add(b"a picture taken back", "EX-2")

    def add(self, data: bytes, item: str) -> str:
        """A picture stored as the product stores one: its file, then the row naming it."""

        sha = hashlib.sha256(data).hexdigest()
        (self.pictures / sha).write_bytes(data)
        self.writer.execute("INSERT INTO work_item_images VALUES (?, ?)", (item, sha))
        self.writer.commit()
        return sha

    def take_back(self, sha: str) -> None:
        """A picture removed as the product removes one: its row, then its file."""

        self.writer.execute("DELETE FROM work_item_images WHERE sha256 = ?", (sha,))
        self.writer.commit()
        (self.pictures / sha).unlink()

    @contextlib.contextmanager
    def after_the_rows(self, write: Callable[[], object]) -> Iterator[None]:
        """Run `write` once, when the first read of the source -- the copy of its rows -- ends."""

        real = store.read_only
        ran: list[bool] = []

        @contextlib.contextmanager
        def read_only(path: str, *, immutable: bool = False) -> Iterator[sqlite3.Connection]:
            with real(path, immutable=immutable) as conn:
                yield conn
            if not ran:
                ran.append(True)
                write()

        with mock.patch.object(store, "read_only", read_only):
            yield
        self.assertTrue(ran, "the write never ran, so this proved nothing")

    def copied(self, copy: str) -> tuple[set[str], set[str]]:
        """The pictures the copy's rows name, and the picture files beside the copy."""

        with contextlib.closing(
            sqlite3.connect(f"{Path(copy).as_uri()}?mode=ro", uri=True)
        ) as held:
            named = {row[0] for row in held.execute("SELECT sha256 FROM work_item_images")}
        folder = Path(planning_images.directory_beside(copy))
        files = {path.name for path in folder.iterdir() if path.name != planning_images.MARKER}
        return named, files

    def source_state(self) -> tuple[int, list[tuple[str, str]], list[str]]:
        rows = self.writer.execute("SELECT * FROM work_item_images ORDER BY 1").fetchall()
        version = int(self.writer.execute("PRAGMA user_version").fetchone()[0])
        return version, rows, sorted(path.name for path in self.pictures.iterdir())

    def test_without_a_writer_the_copy_holds_every_picture_and_the_source_is_unchanged(
        self,
    ) -> None:
        before = self.source_state()

        copy = store.copy_store(str(self.source), str(self.target))

        self.assertEqual(({self.kept, self.taken}, {self.kept, self.taken}), self.copied(copy))
        marker = Path(planning_images.directory_beside(copy)) / planning_images.MARKER
        self.assertEqual(self.scope, marker.read_text(encoding="utf-8"))
        self.assertEqual(before, self.source_state())

    def test_a_foreign_marker_refuses_the_copy_before_reading_files(self) -> None:
        (self.pictures / planning_images.MARKER).write_text("foreign", encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "owner"):
            store.copy_store(str(self.source), str(self.target))
        self.assertEqual([], list(self.target.iterdir()))
        self.assertEqual(b"a kept picture", (self.pictures / self.kept).read_bytes())

    def test_a_malformed_row_cannot_name_a_path_outside_the_copy(self) -> None:
        self.writer.execute(
            "UPDATE work_item_images SET sha256 = '../elsewhere' WHERE work_item_id='EX-1'"
        )
        self.writer.commit()
        with self.assertRaisesRegex(RuntimeError, "digest"):
            store.copy_store(str(self.source), str(self.target))
        self.assertEqual([], list(self.target.iterdir()))

    def test_a_directory_claimed_mid_copy_must_not_be_removed(self) -> None:
        folder = self.target / "images"

        def claim() -> None:
            folder.mkdir()
            (folder / "keep").write_bytes(b"other")

        with self.after_the_rows(claim), self.assertRaises(FileExistsError):
            store.copy_store(str(self.source), str(self.target))
        self.assertEqual(b"other", (folder / "keep").read_bytes())

    def test_a_picture_taken_back_while_the_store_is_copied_refuses_the_copy(self) -> None:
        with (
            self.after_the_rows(lambda: self.take_back(self.taken)),
            self.assertRaisesRegex(RuntimeError, "copy it again"),
        ):
            store.copy_store(str(self.source), str(self.target))

        self.assertEqual([], sorted(path.name for path in self.target.iterdir()))

    def test_a_picture_added_while_the_store_is_copied_leaves_rows_and_files_alike(
        self,
    ) -> None:
        with self.after_the_rows(lambda: self.add(b"a picture added meanwhile", "EX-3")):
            copy = store.copy_store(str(self.source), str(self.target))

        self.assertEqual(({self.kept, self.taken}, {self.kept, self.taken}), self.copied(copy))

    def test_a_copy_into_the_source_s_own_directory_is_refused_and_removes_nothing(
        self,
    ) -> None:
        """A store kept under another name shares its directory's pictures with a copy there."""

        named = self.source.parent / "main.sqlite3"
        self.writer.close()
        self.source.rename(named)
        before = sorted(path.name for path in self.pictures.iterdir())

        with self.assertRaises(FileExistsError):
            store.copy_store(str(named), str(self.source.parent))

        self.assertEqual(before, sorted(path.name for path in self.pictures.iterdir()))
        self.assertFalse(self.source.exists(), "no copy was left beside the source")

    def test_a_pictures_directory_already_in_the_target_is_refused_and_kept(self) -> None:
        kept = self.target / planning_images.DIRECTORY
        kept.mkdir(parents=True)
        (kept / "someone-else-s").write_bytes(b"not the copy's")

        with self.assertRaises(FileExistsError):
            store.copy_store(str(self.source), str(self.target))

        self.assertEqual(["someone-else-s"], sorted(path.name for path in kept.iterdir()))
        self.assertEqual([planning_images.DIRECTORY], [p.name for p in self.target.iterdir()])

    def test_a_picture_the_source_itself_lacks_is_carried_as_the_source_has_it(self) -> None:
        """Not a write during the copy: the copy is as whole as its source, and no less."""

        (self.pictures / self.taken).unlink()

        copy = store.copy_store(str(self.source), str(self.target))

        self.assertEqual(({self.kept, self.taken}, {self.kept}), self.copied(copy))


if __name__ == "__main__":
    unittest.main()
