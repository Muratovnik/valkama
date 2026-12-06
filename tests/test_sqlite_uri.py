"""A store file is read by its literal path, whatever characters a URI would read.

SQLite takes `?` as the start of a URI's parameters, `#` as its fragment and `%`
as an escape. A reader that put a path into a URI unquoted therefore opened
another file than the one it named: a recovery point under a directory with `#`
in its name failed its own verification and left a stray empty file beside it,
and an attached store named `x%20y` could not be read. Every case here runs in a
throwaway directory.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import tempfile
import unittest
import urllib.parse
from pathlib import Path

from server import sqlite_uri, store, store_backups
from server.planning import service as planning_service
from server.projects import scopes

#: The characters a URI reads, each in a directory name and a file name; the empty
#: one is the control a plain path gives.
AWKWARD = ("", "#", "%", "%20", " ", "%23")


def tree(root: Path) -> list[str]:
    """Every path under `root`, so a file a reader created shows up.

    A store's own journal and its index come and go with whoever reads it, so they
    are left out.
    """

    return sorted(
        str(path.relative_to(root))
        for path in root.rglob("*")
        if not path.name.endswith(("-wal", "-shm"))
    )


class FileUriTests(unittest.TestCase):
    def test_the_uri_quotes_a_path_as_urllib_does(self) -> None:
        for path in ("/tmp/a b/c%d?e#f.sqlite3", "/tmp/данные/v.sqlite3", "/tmp/x~y_z-1.2"):
            with self.subTest(path=path):
                absolute = os.path.abspath(path).replace(os.sep, "/")
                if not absolute.startswith("/"):
                    absolute = "/" + absolute
                expected = f"file://{urllib.parse.quote(absolute, safe='/:')}?mode=rw"
                self.assertEqual(expected, sqlite_uri.file_uri(path, "rw"))

    def test_immutable_is_a_parameter_after_the_mode(self) -> None:
        self.assertTrue(
            sqlite_uri.file_uri("/tmp/a#b.sqlite3", "ro", immutable=True).endswith(
                "/a%23b.sqlite3?mode=ro&immutable=1"
            )
        )


class LiteralPathTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()

    def make_store(self, token: str) -> Path:
        """A store at a path carrying `token` in its directory and its own name."""

        path = self.root / f"dir{token}one" / f"store{token}two.sqlite3"
        path.parent.mkdir()
        with contextlib.closing(store.connect(str(path))) as conn:
            planning_service.create_planning_space(conn, name="Example")
            conn.commit()
        return path

    def test_each_reader_opens_the_store_its_path_names_and_creates_nothing(self) -> None:
        for token in AWKWARD:
            with self.subTest(token=token):
                path = self.make_store(token)
                with contextlib.closing(sqlite3.connect(path)) as direct:
                    expected = store_backups.logical_identity(direct)
                before = tree(self.root)

                with store.read_only(str(path)) as conn:
                    self.assertEqual(
                        ["Example"],
                        [row[0] for row in conn.execute("SELECT name FROM planning_spaces")],
                    )
                self.assertEqual(expected, store_backups.snapshot_identity(str(path)))
                attached = scopes.open_readonly({"name": "attached", "path": str(path)})
                with contextlib.closing(attached):
                    self.assertEqual(
                        ["Example"],
                        [
                            row["name"]
                            for row in attached.execute("SELECT name FROM planning_spaces")
                        ],
                    )

                self.assertEqual(before, tree(self.root), "a reader created a file of its own")

    def test_a_recovery_point_under_such_a_directory_verifies(self) -> None:
        for token in AWKWARD:
            with self.subTest(token=token):
                path = self.make_store(token)
                backups = store_backups.BackupLocation(
                    str(self.root / f"backups{token}review"), "valkama"
                )
                beside = set(os.listdir(self.root))

                def locate(
                    backups: store_backups.BackupLocation = backups,
                ) -> store_backups.BackupLocation:
                    return backups

                with contextlib.closing(store.connect(str(path))) as conn:
                    snapshot, identity = store_backups.verified_snapshot(
                        conn, "preupgrade", locate=locate
                    )
                    self.assertEqual(store_backups.logical_identity(conn), identity)

                self.assertEqual(backups.directory, os.path.dirname(snapshot))
                self.assertEqual([os.path.basename(snapshot)], os.listdir(backups.directory))
                self.assertEqual(
                    beside | {os.path.basename(backups.directory)},
                    set(os.listdir(self.root)),
                    "the check created a file beside the backups directory",
                )


if __name__ == "__main__":
    unittest.main()
