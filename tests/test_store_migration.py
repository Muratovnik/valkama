"""Adopting a store written before the product was renamed.

Two renames have happened now, so adoption has a chain to walk rather than one
predecessor to assume. Every case runs against a throwaway home directory. The
real store is never a subject here: this repository can destroy the owner's
board.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import sys
import tempfile
import unittest
from collections.abc import Iterator
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from server import store, store_backups
from server.planning import service
from server.planning import words as planning_words
from server.store_identity import metadata
from tests import SUITE_STORE


class WindowsRefusalError(PermissionError):
    """What a rename raises on Windows, on any platform these tests run on."""

    def __init__(self, winerror: int) -> None:
        super().__init__(13, "Access is denied")
        self.winerror = winerror


def build_legacy_root(
    home: str,
    root_name: str = ".agent-hub",
    prefix: str = "hub",
    *,
    schema: int = store.STORE_SCHEMA_VERSION,
) -> str:
    """A store shaped exactly like the one the rename has to pick up, at `schema`.

    This build's schema by default: a store of any other is refused where it lies.
    """

    root = os.path.join(home, root_name)
    os.makedirs(os.path.join(root, "backups"))
    os.makedirs(os.path.join(root, f"{prefix}.modules"))
    database = os.path.join(root, f"{prefix}.sqlite3")
    conn = sqlite3.connect(database)
    if schema == store.STORE_SCHEMA_VERSION:
        # A current stamp cannot make an unrelated file eligible for adoption.
        # The board below is an extra payload used to prove the whole file moved.
        conn.executescript(store.SCHEMA)
        metadata.ensure_store_metadata(conn, owner_id=metadata.PLATFORM_OWNER_ID)
    conn.execute("CREATE TABLE boards(id INTEGER PRIMARY KEY, name TEXT)")
    conn.execute("INSERT INTO boards(name) VALUES ('Example Board')")
    conn.execute(f"PRAGMA user_version={schema}")
    conn.commit()
    conn.close()
    for name in (f"{prefix}.sqlite3-wal", f"{prefix}.sqlite3-shm", "routa-export.json"):
        with open(os.path.join(root, name), "w", encoding="utf-8") as handle:
            handle.write("{}")
    with open(os.path.join(root, f"{prefix}.modules", "improvements.sqlite3"), "wb") as handle:
        handle.write(b"module store")
    with open(
        os.path.join(root, "backups", f"{prefix}-pretables-20260814T163423Z-cce4c9.sqlite3"), "wb"
    ) as handle:
        handle.write(b"backup")
    return root


def build_live_legacy_root(home: str) -> str:
    """A store of this build under the former name, its last commit only in its journal.

    A store in use keeps its newest commits in the `-wal` file until a checkpoint, so
    a move that renamed the database but not its journal would lose them.
    """

    root = os.path.join(home, ".agent-hub")
    os.makedirs(root)
    conn = store.connect(os.path.join(root, "hub.sqlite3"))
    try:
        service.create_planning_space(conn, name="Old", key="OLD")
        service.create_work_item(conn, space="OLD", title="A card from before the rename")
        conn.commit()
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        service.create_work_item(conn, space="OLD", title="A card only the journal holds")
        conn.commit()
        conn.setconfig(sqlite3.SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, True)
    finally:
        conn.close()
    return root


#: Both cards of `build_live_legacy_root`, the second only in its journal.
LIVE_TITLES = ["A card from before the rename", "A card only the journal holds"]


def contents(root: str) -> dict[str, bytes | None]:
    """Every directory and file under `root` with its bytes, to show that nothing changed."""

    result: dict[str, bytes | None] = {}
    for directory, names, files in os.walk(root):
        for name in names:
            result[os.path.relpath(os.path.join(directory, name), root)] = None
        for name in files:
            path = os.path.join(directory, name)
            with open(path, "rb") as handle:
                result[os.path.relpath(path, root)] = handle.read()
    return result


def titles(conn: sqlite3.Connection) -> list[str]:
    return [row[0] for row in conn.execute("SELECT title FROM work_items ORDER BY title")]


class StoreAdoptionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.home = tempfile.TemporaryDirectory()
        self.addCleanup(self.home.cleanup)
        patch = mock.patch.dict(os.environ, {"USERPROFILE": self.home.name, "HOME": self.home.name})
        patch.start()
        self.addCleanup(patch.stop)
        # Adoption is what happens when nobody named a store, so these cases go
        # through the default deliberately. The redirected home above is what
        # keeps that default disposable.
        os.environ.pop("VALKAMA_DB", None)
        self.addCleanup(os.environ.__setitem__, "VALKAMA_DB", SUITE_STORE)

    @contextlib.contextmanager
    def own_home(self, name: str) -> Iterator[str]:
        """A home of its own for one subtest, so what one case leaves cannot decide the next."""

        home = os.path.join(self.home.name, name)
        os.makedirs(home)
        with mock.patch.dict(os.environ, {"USERPROFILE": home, "HOME": home}):
            yield home

    def test_the_whole_directory_moves_and_every_name_loses_the_old_prefix(self) -> None:
        legacy = build_legacy_root(self.home.name)
        adopted = store.adopt_legacy_store()

        self.assertEqual(os.path.join(self.home.name, ".valkama"), adopted)
        self.assertFalse(os.path.exists(legacy), "the old root is moved, not copied")
        self.assertTrue(os.path.isfile(os.path.join(adopted, "valkama.sqlite3")))
        self.assertTrue(os.path.isfile(os.path.join(adopted, "valkama.sqlite3-wal")))
        self.assertTrue(os.path.isfile(os.path.join(adopted, "valkama.sqlite3-shm")))
        self.assertTrue(
            os.path.isfile(os.path.join(adopted, "valkama.modules", "improvements.sqlite3")),
            "the sidecar module store is found by the database's stem, so it renames too",
        )
        self.assertTrue(
            os.path.isfile(
                os.path.join(
                    adopted, "backups", "valkama-pretables-20260814T163423Z-cce4c9.sqlite3"
                )
            )
        )
        self.assertTrue(
            os.path.isfile(os.path.join(adopted, "routa-export.json")),
            "a file that never carried the prefix keeps its name",
        )

    def test_a_store_that_skipped_a_rename_is_still_adopted(self) -> None:
        """A workstation last used before the middle rename has the oldest layout."""

        legacy = build_legacy_root(self.home.name, ".agent-kanban", "kanban")
        adopted = store.adopt_legacy_store()

        self.assertEqual(os.path.join(self.home.name, ".valkama"), adopted)
        self.assertFalse(os.path.exists(legacy))
        self.assertTrue(os.path.isfile(os.path.join(adopted, "valkama.sqlite3")))
        self.assertTrue(
            os.path.isfile(os.path.join(adopted, "valkama.modules", "improvements.sqlite3"))
        )

    def test_the_newest_layout_wins_when_two_generations_are_on_disk(self) -> None:
        """The abandoned older root is left where it is rather than merged in."""

        older = build_legacy_root(self.home.name, ".agent-kanban", "kanban")
        newer = build_legacy_root(self.home.name)
        conn = sqlite3.connect(os.path.join(newer, "hub.sqlite3"))
        conn.execute("INSERT INTO boards(name) VALUES ('Newer Board')")
        conn.commit()
        conn.close()

        store.adopt_legacy_store()

        self.assertFalse(os.path.exists(newer))
        self.assertTrue(os.path.isdir(older), "the skipped generation is not touched")
        conn = sqlite3.connect(store.db_path())
        try:
            names = {row[0] for row in conn.execute("SELECT name FROM boards")}
        finally:
            conn.close()
        self.assertIn("Newer Board", names)

    def test_every_hop_is_recorded_so_the_oldest_path_stays_readable(self) -> None:
        legacy = build_legacy_root(self.home.name)
        adopted = store.adopt_legacy_store()

        with open(os.path.join(adopted, "MOVED-FROM.txt"), encoding="utf-8") as note:
            self.assertEqual([legacy], note.read().split())

    def test_the_cards_survive_the_move(self) -> None:
        build_legacy_root(self.home.name)
        store.adopt_legacy_store()
        conn = sqlite3.connect(store.db_path())
        try:
            self.assertEqual(
                [("Example Board",)], conn.execute("SELECT name FROM boards").fetchall()
            )
        finally:
            conn.close()

    def test_an_existing_new_root_is_never_overwritten(self) -> None:
        build_legacy_root(self.home.name)
        current = os.path.join(self.home.name, ".valkama")
        os.makedirs(current)
        with open(os.path.join(current, "valkama.sqlite3"), "wb") as handle:
            handle.write(b"already here")

        self.assertIsNone(store.adopt_legacy_store())
        with open(os.path.join(current, "valkama.sqlite3"), "rb") as handle:
            self.assertEqual(b"already here", handle.read())

    def test_an_explicit_database_path_is_left_alone(self) -> None:
        legacy = build_legacy_root(self.home.name)
        os.environ["VALKAMA_DB"] = os.path.join(self.home.name, "throwaway.sqlite3")
        self.addCleanup(os.environ.pop, "VALKAMA_DB", None)  # setUp's default again

        self.assertIsNone(store.adopt_legacy_store())
        self.assertTrue(os.path.isdir(legacy))

    def test_nothing_to_adopt_is_not_an_error(self) -> None:
        self.assertIsNone(store.adopt_legacy_store())

    def test_snapshots_are_named_for_the_current_product_and_stay_collectable(self) -> None:
        """Generation and retention must read the same prefix.

        They did not through the last rename: both were spelled `hub-`, so the
        adopted backups the move had just renamed stopped matching the retention
        pattern while new ones kept the previous product's name.
        """

        conn = store.connect()
        self.addCleanup(conn.close)
        backups = os.path.join(store.data_root(), "backups")

        made = [
            os.path.basename(store_backups.snapshot(conn, store.backup_location(), "preupgrade"))
            for _ in range(7)
        ]

        self.assertTrue(
            all(name.startswith(f"{store.DATA_PREFIX}-preupgrade-") for name in made), made
        )
        kept = sorted(name for name in os.listdir(backups) if name.endswith(".sqlite3"))
        self.assertEqual(5, len(kept), f"retention did not collect its own files: {kept}")

    def test_a_store_that_cannot_be_moved_refuses_loudly(self) -> None:
        """The failure mode this guards is an empty board that looks like data loss."""

        legacy = build_legacy_root(self.home.name)
        with mock.patch("os.rename", side_effect=OSError("used by another process")):
            with self.assertRaisesRegex(RuntimeError, "predates the rename"):
                store.adopt_legacy_store()
        self.assertTrue(os.path.isdir(legacy), "a refusal leaves the old store exactly as it was")
        self.assertFalse(os.path.exists(os.path.join(self.home.name, ".valkama")))

    def test_a_holder_that_lets_go_by_itself_does_not_stop_the_adoption(self) -> None:
        """A scanner reading freshly written files refused this rename on a release run."""

        legacy = build_legacy_root(self.home.name)
        real_rename = os.rename
        refusals = [WindowsRefusalError(5), WindowsRefusalError(32)]

        def rename(source: str, target: str) -> None:
            if refusals:
                raise refusals.pop(0)
            real_rename(source, target)

        with (
            mock.patch("os.rename", side_effect=rename),
            mock.patch("time.sleep") as sleep,
        ):
            adopted = store.adopt_legacy_store()

        self.assertEqual(os.path.join(self.home.name, ".valkama"), adopted)
        self.assertFalse(os.path.exists(legacy))
        self.assertTrue(os.path.isfile(os.path.join(adopted, "valkama.sqlite3")))
        self.assertEqual(2, sleep.call_count)

    def test_a_holder_that_stays_is_refused_within_about_a_second(self) -> None:
        legacy = build_legacy_root(self.home.name)
        with (
            mock.patch("os.rename", side_effect=WindowsRefusalError(5)),
            mock.patch("time.sleep") as sleep,
        ):
            with self.assertRaisesRegex(RuntimeError, "predates the rename"):
                store.adopt_legacy_store()

        self.assertLessEqual(sum(call.args[0] for call in sleep.call_args_list), 1.1)
        self.assertTrue(os.path.isdir(legacy), "a refusal leaves the old store exactly as it was")
        self.assertFalse(os.path.exists(os.path.join(self.home.name, ".valkama")))

    def test_a_file_held_for_a_moment_after_the_move_still_gets_its_new_name(self) -> None:
        """After the directory moved there is no way back: a file left under its
        old name would look like an empty board at the next start."""

        build_legacy_root(self.home.name)
        real_rename = os.rename
        calls: list[str] = []
        refusals = [WindowsRefusalError(32)]

        def rename(source: str, target: str) -> None:
            calls.append(source)
            if len(calls) > 1 and refusals:  # the first call moves the directory
                raise refusals.pop(0)
            real_rename(source, target)

        with mock.patch("os.rename", side_effect=rename), mock.patch("time.sleep"):
            adopted = store.adopt_legacy_store()

        self.assertEqual([], refusals, "the refusal was never met, so this proved nothing")
        self.assertTrue(os.path.isfile(os.path.join(adopted, "valkama.sqlite3")))
        self.assertTrue(os.path.isdir(os.path.join(adopted, "valkama.modules")))
        self.assertEqual([], [n for n in os.listdir(adopted) if n.startswith("hub")])

    def test_a_failure_that_is_not_a_holder_is_refused_at_once(self) -> None:
        """A path not found does not pass with time, so no time is spent on it."""

        build_legacy_root(self.home.name)
        with (
            mock.patch("os.rename", side_effect=WindowsRefusalError(3)) as rename,
            mock.patch("time.sleep") as sleep,
        ):
            with self.assertRaisesRegex(RuntimeError, "predates the rename"):
                store.adopt_legacy_store()

        self.assertEqual(1, rename.call_count)
        sleep.assert_not_called()

    def test_a_racing_adoption_loses_loudly_without_losing_or_half_moving_data(self) -> None:
        """`os.path.exists(current)` and `os.rename(legacy, current)` are not
        atomic together, and the migration lock is only acquired later, so two
        processes opening the store for the first time can both pass the
        exists check before either renames. This pins today's honest answer
        for the loser: a loud RuntimeError, its own legacy root left exactly
        as it was, and nothing half-moved -- not a silently empty board.
        """

        legacy = build_legacy_root(self.home.name)
        current = os.path.join(self.home.name, ".valkama")
        real_rename = os.rename

        def racing_rename(src: str, dst: str) -> None:
            # Simulate a second process winning the race in the gap between
            # this process's exists() check (already passed, above) and its
            # own rename call: the destination appears out from under it.
            os.makedirs(dst)
            # The winner has moved a populated directory. POSIX rename can
            # replace an empty directory, unlike the scenario under test.
            with open(os.path.join(dst, "valkama.sqlite3"), "wb") as winner:
                winner.write(b"other store")
            real_rename(src, dst)

        with mock.patch("os.rename", side_effect=racing_rename):
            with self.assertRaisesRegex(RuntimeError, "predates the rename"):
                store.adopt_legacy_store()

        self.assertTrue(os.path.isdir(legacy), "the loser's legacy root is left untouched")
        with open(os.path.join(current, "valkama.sqlite3"), "rb") as winner:
            self.assertEqual(b"other store", winner.read())
        self.assertFalse(
            os.path.exists(os.path.join(legacy, "MOVED-FROM.txt")),
            "a refused adoption records no move",
        )

    def test_a_legacy_store_of_another_schema_is_refused_where_it_lies(self) -> None:
        """Refused before the move, the note and the renames, as it would be at its new name."""

        cases = (
            ("older", 16, False, store.StoreTooOldError),
            (
                "left by 2.9",
                store.RELEASE_2_9_SCHEMA_VERSION,
                True,
                store.WorkModelMigrationRequiredError,
            ),
            ("newer", store.STORE_SCHEMA_VERSION + 1, False, store.StoreTooNewError),
        )
        for name, schema, indexed, refusal in cases:
            with self.subTest(name), self.own_home(f"case-{schema}") as home:
                legacy = build_legacy_root(home, schema=schema)
                # A store open nowhere: the fixture's placeholder journal and index are
                # not SQLite's, and the first connection to the store replaces them.
                for sidecar in ("hub.sqlite3-wal", "hub.sqlite3-shm"):
                    os.remove(os.path.join(legacy, sidecar))
                if indexed:
                    with contextlib.closing(
                        sqlite3.connect(os.path.join(legacy, "hub.sqlite3"))
                    ) as conn:
                        conn.execute(f"CREATE TABLE {planning_words.ROWS}(id INTEGER)")
                        metadata.ensure_store_metadata(conn, owner_id=metadata.PLATFORM_OWNER_ID)
                        conn.commit()
                before = contents(legacy)

                with self.assertRaises(refusal):
                    store.connect()

                self.assertEqual(before, contents(legacy))
                self.assertFalse(os.path.exists(os.path.join(home, ".valkama")))

    def test_an_adoption_cut_short_after_the_move_is_finished_by_the_next_open(self) -> None:
        """The database is renamed after its journal, so a cut leaves it under its old
        name, and the next open finishes the move instead of starting an empty store."""

        real_rename = os.rename
        for failing in (None, "hub.sqlite3", "hub.sqlite3-wal", "hub.sqlite3-shm"):
            with self.subTest(failing=failing), self.own_home(f"cut-{failing}") as home:
                legacy = build_live_legacy_root(home)
                self.assertGreater(os.path.getsize(os.path.join(legacy, "hub.sqlite3-wal")), 0)
                current = os.path.join(home, ".valkama")

                def rename(source: str, target: str, failing: str | None = failing) -> None:
                    if os.path.basename(source) == failing:
                        raise OSError("injected: the file is held")
                    real_rename(source, target)

                if failing is not None:
                    with mock.patch("os.rename", side_effect=rename):
                        with self.assertRaises((OSError, RuntimeError)):
                            store.connect()
                    self.assertFalse(os.path.exists(legacy), "the directory itself was moved")
                    self.assertTrue(
                        os.path.isfile(os.path.join(current, "hub.sqlite3")),
                        "the database was renamed before its journal",
                    )
                    self.assertFalse(os.path.exists(os.path.join(current, "valkama.sqlite3")))

                with contextlib.closing(store.connect()) as conn:
                    self.assertEqual(LIVE_TITLES, titles(conn))
                self.assertEqual([], [n for n in os.listdir(current) if n.startswith("hub")])
                with open(os.path.join(current, "MOVED-FROM.txt"), encoding="utf-8") as note:
                    self.assertEqual([legacy], note.read().split())

    def test_an_adoption_that_still_cannot_finish_is_refused_and_opens_no_store(self) -> None:
        legacy = build_live_legacy_root(self.home.name)
        current = os.path.join(self.home.name, ".valkama")
        real_rename = os.rename

        def rename(source: str, target: str) -> None:
            if os.path.basename(source) == "hub.sqlite3":
                raise OSError("injected: the file is held")
            real_rename(source, target)

        with mock.patch("os.rename", side_effect=rename):
            with self.assertRaises((OSError, RuntimeError)):
                store.connect()
            with self.assertRaisesRegex(
                RuntimeError, r"hub\.sqlite3.*valkama\.sqlite3-wal.*either file alone"
            ):
                store.connect()

        self.assertFalse(os.path.exists(legacy))
        self.assertFalse(os.path.exists(os.path.join(current, "valkama.sqlite3")))
        with store.read_only(os.path.join(current, "hub.sqlite3"), immutable=True) as held:
            self.assertEqual(
                ["A card from before the rename"],
                titles(held),
                "the old data stays readable where the move left it",
            )


if __name__ == "__main__":
    unittest.main()


class StoreIsolationTests(unittest.TestCase):
    """A suite run must not be able to reach the owner's canonical store."""

    def test_the_suite_points_the_store_somewhere_disposable(self) -> None:
        configured = os.environ.get("VALKAMA_DB", "")
        self.assertTrue(configured, "importing tests must set VALKAMA_DB")
        canonical = os.path.join(os.path.expanduser("~"), ".valkama", "valkama.sqlite3")
        self.assertNotEqual(os.path.abspath(canonical).lower(), os.path.abspath(configured).lower())
