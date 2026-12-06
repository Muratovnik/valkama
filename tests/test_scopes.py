"""Federation must be a read-time union that never risks the primary store."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from collections.abc import Callable
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from server import federation, store, store_lock
from server.planning import service as planning_service
from server.projects import scopes
from server.store_identity.metadata import read_store_metadata
from tests import SUITE_STORE, schema9

# The key a list entry lacks, told apart from a null record.
ABSENT = object()


class ScopeCase(unittest.TestCase):
    """A primary store and a second one beside it, each with a space."""

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.primary = os.path.join(self._dir.name, "valkama.sqlite3")
        os.environ["VALKAMA_DB"] = self.primary
        connection = store.connect()
        planning_service.create_planning_space(connection, name="Personal")
        # The planning service leaves the transaction to its caller, unlike the
        # board operations it replaced.
        connection.commit()
        connection.close()
        self.work = os.path.join(self._dir.name, "work.sqlite3")
        os.environ["VALKAMA_DB"] = self.work
        connection = store.connect()
        planning_service.create_planning_space(connection, name="Work")
        planning_service.create_work_item(connection, space="WOR", title="work item")
        connection.commit()
        connection.close()
        os.environ["VALKAMA_DB"] = self.primary

    def tearDown(self) -> None:
        os.environ["VALKAMA_DB"] = SUITE_STORE
        self._dir.cleanup()


class RegistryTests(ScopeCase):
    def test_the_primary_scope_exists_without_a_registry(self) -> None:
        listed = scopes.load(self.primary)
        self.assertEqual([scopes.PRIMARY_SCOPE], [item["name"] for item in listed])
        self.assertTrue(listed[0]["primary"])
        self.assertFalse(os.path.isfile(scopes.registry_path(self.primary)))

    def test_attach_and_detach_leave_the_files_alone(self) -> None:
        scopes.attach(self.primary, "work", self.work, label="NDA work")
        listed = scopes.load(self.primary)
        self.assertEqual(["personal", "work"], [item["name"] for item in listed])
        self.assertEqual("NDA work", listed[1]["label"])

        scopes.detach(self.primary, "work")
        self.assertEqual(["personal"], [item["name"] for item in scopes.load(self.primary)])
        self.assertTrue(os.path.isfile(self.work), "detaching never deletes a store")

    def test_the_primary_scope_cannot_be_detached_or_shadowed(self) -> None:
        with self.assertRaisesRegex(scopes.ScopeError, "cannot be detached"):
            scopes.detach(self.primary, "personal")
        with self.assertRaisesRegex(scopes.ScopeError, "always attached"):
            scopes.attach(self.primary, "personal", self.work)

    def test_duplicate_names_and_paths_are_refused(self) -> None:
        scopes.attach(self.primary, "work", self.work)
        with self.assertRaisesRegex(scopes.ScopeError, "already attached"):
            scopes.attach(self.primary, "work", self.work)
        other = os.path.join(self._dir.name, "second.sqlite3")
        os.environ["VALKAMA_DB"] = other
        store.connect().close()
        os.environ["VALKAMA_DB"] = self.primary
        with self.assertRaisesRegex(scopes.ScopeError, "another name"):
            scopes.attach(self.primary, "work2", self.work)
        scopes.attach(self.primary, "work2", other)

    def test_a_copy_of_an_attached_store_is_refused(self) -> None:
        """A copy carries the identity of its store, and one identity is read from one file."""

        copy_of_primary = store.copy_store(self.primary, os.path.join(self._dir.name, "a"))
        # The refusal names the file the store is read from without calling either a copy:
        # the files cannot tell which one is.
        with self.assertRaises(scopes.ScopeError) as refused:
            scopes.attach(self.primary, "mine", copy_of_primary)
        self.assertEqual(
            "that database file carries the same store as the main store 'personal',"
            " and one store is read from one file",
            str(refused.exception),
        )
        scopes.attach(self.primary, "work", self.work)
        copy_of_work = store.copy_store(self.work, os.path.join(self._dir.name, "b"))
        with self.assertRaises(scopes.ScopeError) as refused:
            scopes.attach(self.primary, "work2", copy_of_work)
        self.assertEqual(
            "that database file carries the same store as 'work', and one store is read from"
            " one file; if 'work' is the copy, detach it",
            str(refused.exception),
        )
        # A file not present yet names no identity to compare, and is attached as before.
        scopes.attach(self.primary, "later", os.path.join(self._dir.name, "absent.sqlite3"))
        self.assertEqual(
            ["personal", "work", "later"], [item["name"] for item in scopes.load(self.primary)]
        )

    def make_store(self, name: str) -> str:
        path = os.path.join(self._dir.name, f"{name}.sqlite3")
        os.environ["VALKAMA_DB"] = path
        store.connect().close()
        os.environ["VALKAMA_DB"] = self.primary
        return path

    @staticmethod
    def identity_of(path: str) -> str | None:
        try:
            connection = scopes.open_readonly({"name": "probe", "path": path})
        except scopes.ScopeError:
            return None
        try:
            return str(read_store_metadata(connection)["data_scope_id"])
        finally:
            connection.close()

    def written(self) -> dict[str, object]:
        """Each entry of the list as the file holds it: its record, or ABSENT for no key."""

        with open(scopes.registry_path(self.primary), encoding="utf-8") as handle:
            return {
                item["name"]: item.get("data_scope_id", ABSENT)
                for item in json.load(handle)["scopes"]
            }

    def placed(self) -> dict[str, str]:
        listed = scopes.load(self.primary)
        observed = [(scope, self.identity_of(scope["path"])) for scope in listed]
        return {
            scope["name"]: placement.status
            for scope, placement in zip(listed, scopes.place(observed), strict=True)
        }

    def test_attach_records_each_store_and_fills_in_the_entries_that_lack_one(self) -> None:
        """An entry records the store its file carried when attached; the next attach fills
        in an earlier list's entries where one file carries the store, and leaves a store
        two files carry without a record."""

        copy = store.copy_store(self.work, os.path.join(self._dir.name, "c"))
        second = self.make_store("second")
        # A list an earlier build wrote, which recorded no store.
        scopes.save(
            self.primary,
            [
                {"name": "work", "path": self.work},
                {"name": "copy", "path": copy},
                {"name": "second", "path": second},
            ],
        )
        fresh = self.make_store("fresh")

        opened: list[str] = []
        real_open = scopes.open_readonly

        def counted(scope: dict, wait: float = 5.0) -> sqlite3.Connection:
            opened.append(scope["name"])
            return real_open(scope, wait)

        with mock.patch.object(scopes, "open_readonly", side_effect=counted):
            scopes.attach(self.primary, "fresh", fresh)
        self.assertEqual(
            {
                "work": ABSENT,
                "copy": ABSENT,
                "second": self.identity_of(second),
                "fresh": self.identity_of(fresh),
            },
            self.written(),
        )
        self.assertEqual(["copy", "fresh", "personal", "second", "work"], sorted(opened))

        # The next attach opens only what records no store yet, besides its own file; a
        # file not present yet records that it could not be read.
        opened.clear()
        later = os.path.join(self._dir.name, "absent.sqlite3")
        with mock.patch.object(scopes, "open_readonly", side_effect=counted):
            scopes.attach(self.primary, "later", later)
        self.assertEqual(["copy", "later", "personal", "work"], sorted(opened))
        self.assertIsNone(self.written()["later"])
        # A detach keeps what the others record.
        before = self.written()
        scopes.detach(self.primary, "later")
        del before["later"]
        self.assertEqual(before, self.written())

    def test_an_attach_records_no_copy_listed_before_its_store(self) -> None:
        """A list without records may hold a copy before its store, as one an older build
        saved does. An attach records neither, so the order of the list still decides and
        the store is read again once it stands first."""

        copy = store.copy_store(self.work, os.path.join(self._dir.name, "c"))
        scopes.save(
            self.primary, [{"name": "copy", "path": copy}, {"name": "work", "path": self.work}]
        )
        scopes.attach(self.primary, "fresh", self.make_store("fresh"))
        written = self.written()
        self.assertEqual((ABSENT, ABSENT), (written["copy"], written["work"]))
        self.assertEqual(scopes.SET_ASIDE, self.placed()["work"])

        # A person puts the store first.
        listed = scopes.load(self.primary)[1:]
        scopes.save(self.primary, [listed[1], listed[0], listed[2]])
        self.assertEqual(
            {
                "personal": scopes.READ,
                "work": scopes.READ,
                "copy": scopes.SET_ASIDE,
                "fresh": scopes.READ,
            },
            self.placed(),
        )

    def test_a_store_that_cannot_be_read_gives_its_copy_no_record(self) -> None:
        """While a listed store with no record cannot be read, a copy of it attached then
        records nothing and a further copy is refused, so the store is read once it is
        back."""

        scopes.save(self.primary, [{"name": "work", "path": self.work}])
        copy = store.copy_store(self.work, os.path.join(self._dir.name, "c"))
        other_copy = store.copy_store(self.work, os.path.join(self._dir.name, "d"))
        away = self.work + ".away"
        os.replace(self.work, away)  # the drive is unplugged
        scopes.attach(self.primary, "copy", copy)
        fresh = self.make_store("fresh")
        scopes.attach(self.primary, "fresh", fresh)
        self.assertEqual({"work": ABSENT, "copy": ABSENT, "fresh": ABSENT}, self.written())
        with self.assertRaisesRegex(scopes.ScopeError, "same store as 'copy',"):
            scopes.attach(self.primary, "again", other_copy)

        os.replace(away, self.work)
        self.assertEqual(
            {
                "personal": scopes.READ,
                "work": scopes.READ,
                "copy": scopes.SET_ASIDE,
                "fresh": scopes.READ,
            },
            self.placed(),
        )
        # Every file reads again: the next attach records the stores one file carries.
        scopes.attach(self.primary, "later", os.path.join(self._dir.name, "absent.sqlite3"))
        self.assertEqual(
            {"work": ABSENT, "copy": ABSENT, "fresh": self.identity_of(fresh), "later": None},
            self.written(),
        )

    def test_a_file_attached_while_unreadable_holds_back_no_later_attach(self) -> None:
        scopes.attach(self.primary, "later", os.path.join(self._dir.name, "absent.sqlite3"))
        self.assertEqual({"later": None}, self.written())
        scopes.attach(self.primary, "work", self.work)
        self.assertEqual({"later": None, "work": self.identity_of(self.work)}, self.written())

    def test_a_store_set_aside_behind_its_copy_is_described_without_calling_it_a_copy(
        self,
    ) -> None:
        """A store attached while its file could not be read records none, so a copy
        attached while it still cannot be records the store, and the store's own file is
        set aside once it is back. The files cannot tell that from a copy appearing at a
        path attached before its file existed, so the detail calls neither a copy: it names
        the entry read instead and says to detach that entry if it is the copy, after which
        the store is read from its own file."""

        away = self.work + ".away"
        os.replace(self.work, away)  # the drive is unplugged
        scopes.attach(self.primary, "work", self.work)
        copy = store.copy_store(away, os.path.join(self._dir.name, "c"))
        scopes.attach(self.primary, "copy", copy)
        os.replace(away, self.work)

        listed = scopes.load(self.primary)
        observed = [(scope, self.identity_of(scope["path"])) for scope in listed]
        placements = scopes.place(observed)
        self.assertEqual(
            [scopes.READ, scopes.SET_ASIDE, scopes.READ], [item.status for item in placements]
        )
        self.assertEqual(
            "carries the same store as 'copy', which is read instead;"
            " if 'copy' is the copy, detach it",
            scopes.placement_detail(listed[1], placements[1]),
        )
        scopes.detach(self.primary, "copy")
        self.assertEqual({"personal": scopes.READ, "work": scopes.READ}, self.placed())

    def test_a_copy_without_a_record_never_takes_the_record_of_a_store_listed_after_it(
        self,
    ) -> None:
        """An attach fills in an entry without a record only for a store no entry records,
        so a copy an older list holds before its recorded store stays set aside."""

        work_id = self.identity_of(self.work)
        copy = store.copy_store(self.work, os.path.join(self._dir.name, "c"))
        scopes.save(
            self.primary,
            [
                {"name": "copy", "path": copy},
                {"name": "work", "path": self.work, "data_scope_id": work_id},
            ],
        )
        scopes.attach(self.primary, "fresh", self.make_store("fresh"))
        written = self.written()
        self.assertEqual((ABSENT, work_id), (written["copy"], written["work"]))
        placed = self.placed()
        self.assertEqual((scopes.SET_ASIDE, scopes.READ), (placed["copy"], placed["work"]))

    def test_while_the_main_store_cannot_be_read_an_attach_records_nothing(self) -> None:
        """The new file may be a copy of the main store, so it is attached without a record,
        and the main store is read in its place once it is back."""

        copy_of_primary = store.copy_store(self.primary, os.path.join(self._dir.name, "a"))
        away = self.primary + ".away"
        os.replace(self.primary, away)
        try:
            scopes.attach(self.primary, "mine", copy_of_primary)
        finally:
            os.replace(away, self.primary)
        self.assertEqual({"mine": ABSENT}, self.written())
        self.assertEqual({"personal": scopes.READ, "mine": scopes.SET_ASIDE}, self.placed())

    def test_a_record_that_is_no_identity_counts_as_none(self) -> None:
        """A hand edit can leave anything in a record; the list still loads, and that
        entry is read as one that records no store."""

        work_id = self.identity_of(self.work)
        assert work_id is not None
        second = self.make_store("second")
        with open(scopes.registry_path(self.primary), "w", encoding="utf-8") as handle:
            json.dump(
                {
                    "scopes": [
                        {"name": "work", "path": self.work, "data_scope_id": work_id.upper()},
                        {"name": "second", "path": second, "data_scope_id": "not an id"},
                    ]
                },
                handle,
            )
        listed = scopes.load(self.primary)
        self.assertEqual(["personal", "work", "second"], [scope["name"] for scope in listed])
        self.assertEqual([False, False], ["data_scope_id" in scope for scope in listed[1:]])
        self.assertEqual(
            {"personal": scopes.READ, "work": scopes.READ, "second": scopes.READ}, self.placed()
        )

    def test_the_stores_answered_from_are_those_place_reads(self) -> None:
        """A copy of a store that cannot be read adds nothing, and a replaced file adds
        neither store; both count with the stores that cannot be read."""

        primary_id = self.identity_of(self.primary)
        work_id = self.identity_of(self.work)
        gone = self.make_store("gone")
        gone_id = self.identity_of(gone)
        copy_of_gone = store.copy_store(gone, os.path.join(self._dir.name, "c"))
        os.remove(gone)
        replaced = self.make_store("replaced")
        replaced_now = self.identity_of(replaced)
        scopes.save(
            self.primary,
            [
                {"name": "work", "path": self.work, "data_scope_id": work_id},
                {"name": "gone", "path": gone, "data_scope_id": gone_id},
                {"name": "copy", "path": copy_of_gone},
                {
                    "name": "replaced",
                    "path": replaced,
                    "data_scope_id": "00000000-0000-4000-8000-000000000001",
                },
            ],
        )
        self.assertEqual((frozenset({primary_id, work_id}), 2), scopes.data_scope_ids(self.primary))
        self.assertNotIn(gone_id, scopes.data_scope_ids(self.primary)[0])
        self.assertNotIn(replaced_now, scopes.data_scope_ids(self.primary)[0])

    def test_a_locked_file_holds_the_list_only_briefly(self) -> None:
        """An attach reads each file without a record under the list's lock; one that stays
        locked is taken as unreadable after a short wait, not the five seconds another
        attach or detach waits for the list."""

        locked = self.make_store("locked")
        scopes.save(self.primary, [{"name": "locked", "path": locked}])
        # A store in WAL mode lets readers in beside a writer; a rollback journal does not.
        holder = sqlite3.connect(locked, isolation_level=None)
        try:
            holder.execute("PRAGMA journal_mode=DELETE")
            holder.execute("BEGIN EXCLUSIVE")
            started = time.monotonic()
            scopes.attach(self.primary, "work", self.work)
            took = time.monotonic() - started
        finally:
            holder.close()
        self.assertLess(took, scopes.REGISTRY_CHANGE_WAIT_SECONDS / 2)
        # The locked file may be the store the new file was copied from.
        self.assertEqual({"locked": ABSENT, "work": ABSENT}, self.written())

    def test_many_locked_files_hold_the_list_no_longer_than_one_attach_may(self) -> None:
        """The short wait is per file, so enough locked files would add up to the wait
        another attach or detach gives up after; the attach reads them all within one
        budget, and still reads its own file first, so a copy is still refused."""

        count = int(scopes.REGISTRY_CHANGE_WAIT_SECONDS / scopes.IDENTITY_READ_WAIT_SECONDS) + 1
        locked = [self.make_store(f"locked{index}") for index in range(count)]
        scopes.save(
            self.primary,
            [{"name": f"locked{index}", "path": path} for index, path in enumerate(locked)],
        )
        holders = []
        try:
            for path in locked:
                holder = sqlite3.connect(path, isolation_level=None)
                holders.append(holder)
                holder.execute("PRAGMA journal_mode=DELETE")
                holder.execute("BEGIN EXCLUSIVE")
            copy_of_primary = store.copy_store(self.primary, os.path.join(self._dir.name, "a"))
            started = time.monotonic()
            with self.assertRaisesRegex(scopes.ScopeError, "'personal'"):
                scopes.attach(self.primary, "mine", copy_of_primary)
            refused_in = time.monotonic() - started
            started = time.monotonic()
            scopes.attach(self.primary, "work", self.work)
            took = time.monotonic() - started
        finally:
            for holder in holders:
                holder.close()
        self.assertLess(max(refused_in, took), scopes.REGISTRY_CHANGE_WAIT_SECONDS / 2)
        # Files the budget left unread count as unreadable, so nothing is recorded.
        self.assertEqual(
            {**{f"locked{index}": ABSENT for index in range(count)}, "work": ABSENT},
            self.written(),
        )

    def test_bad_names_and_paths_are_refused(self) -> None:
        for name in ("9lives", "", "a" * 40, "with space"):
            with self.subTest(name=name), self.assertRaises(scopes.ScopeError):
                scopes.attach(self.primary, name, self.work)
        with self.assertRaisesRegex(scopes.ScopeError, "absolute"):
            scopes.attach(self.primary, "rel", "work.sqlite3")

    def test_a_name_is_matched_case_insensitively(self) -> None:
        # Typing "Work" must reach the same scope rather than creating a second
        # one that shadows it.
        scopes.attach(self.primary, "Work", self.work)
        self.assertEqual("work", scopes.load(self.primary)[1]["name"])
        self.assertEqual("work", scopes.find(self.primary, "WORK")["name"])

    def test_a_corrupt_registry_is_reported_not_ignored(self) -> None:
        with open(scopes.registry_path(self.primary), "w", encoding="utf-8") as handle:
            handle.write("{not json")
        with self.assertRaisesRegex(scopes.ScopeError, "cannot read"):
            scopes.load(self.primary)
        with open(scopes.registry_path(self.primary), "w", encoding="utf-8") as handle:
            json.dump({"wrong": []}, handle)
        with self.assertRaisesRegex(scopes.ScopeError, "scopes array"):
            scopes.load(self.primary)

    def test_reading_a_scope_is_read_only(self) -> None:
        scopes.attach(self.primary, "work", self.work)
        connection = scopes.open_readonly(scopes.find(self.primary, "work"))
        try:
            titles = [row["title"] for row in connection.execute("SELECT title FROM work_items")]
            self.assertEqual(["work item"], titles)
            with self.assertRaises(sqlite3.OperationalError):
                connection.execute(
                    "INSERT INTO planning_spaces(planning_space_id,project_id,name,key,position)"
                    " VALUES ('x','p','nope','NOPE',0)"
                )
        finally:
            connection.close()

    def test_an_absent_or_foreign_file_is_an_unavailable_scope(self) -> None:
        missing = {"name": "gone", "path": os.path.join(self._dir.name, "absent.sqlite3")}
        with self.assertRaisesRegex(scopes.ScopeError, "not present"):
            scopes.open_readonly(missing)
        foreign = os.path.join(self._dir.name, "foreign.sqlite3")
        import sqlite3

        connection = sqlite3.connect(foreign)
        connection.execute("CREATE TABLE unrelated(id INTEGER)")
        connection.commit()
        connection.close()
        with self.assertRaisesRegex(scopes.ScopeError, "not a Valkama store"):
            scopes.open_readonly({"name": "foreign", "path": foreign})

    def test_qualified_ids_survive_a_round_trip(self) -> None:
        self.assertEqual("work#WOR-12", scopes.qualified("work", "WOR-12"))
        self.assertEqual(("work", "WOR-12"), scopes.split_qualified("work#WOR-12"))
        # A reference is read back upper-cased, so two stores compared together
        # cannot disagree about the same item because of how it was typed.
        self.assertEqual(("work", "WOR-12"), scopes.split_qualified("Work#wor-12"))
        for bad in ("WOR-12", "work#", ""):
            with self.subTest(value=bad), self.assertRaises(scopes.ScopeError):
                scopes.split_qualified(bad)


class ConcurrentChangeTests(ScopeCase):
    """An attach or a detach changes the list another one is changing only after it.

    Each change reads the whole list, changes it and writes it whole, so a second
    change that read the list before the first one wrote it would write its own copy
    over the first one's. The first change is stopped just before it writes, and the
    second one runs in that gap.
    """

    def setUp(self) -> None:
        super().setUp()
        self.second = os.path.join(self._dir.name, "second.sqlite3")
        os.environ["VALKAMA_DB"] = self.second
        store.connect().close()
        os.environ["VALKAMA_DB"] = self.primary

    def names(self) -> list[str]:
        return [item["name"] for item in scopes.load(self.primary)]

    def in_the_gap(self, first: Callable[[], object], second: Callable[[], object]) -> dict:
        """Run `first`, and `second` once `first` has read the list and not yet written it."""

        real_save = scopes.save
        seen: dict = {}

        def save_after_second(primary_db: str, listed: list[dict]) -> str:
            if "second" not in seen:
                seen["second"] = "running"
                # A reader in the gap still finds the whole list the first change read.
                seen["read_in_gap"] = self.names()
                try:
                    second()
                except scopes.ScopeError as error:
                    seen["second"] = error
                else:
                    seen["second"] = None
            return real_save(primary_db, listed)

        with (
            mock.patch.object(scopes, "save", side_effect=save_after_second),
            mock.patch.object(scopes, "REGISTRY_CHANGE_WAIT_SECONDS", 0.0),
        ):
            first()
        return seen

    def assert_refused_for_retry(self, outcome: object) -> None:
        self.assertIsInstance(
            outcome,
            scopes.ScopeError,
            f"the change in the gap reported success and the list is now {self.names()}",
        )
        self.assertRegex(str(outcome), "try again")

    def test_an_attach_in_the_gap_of_another_is_refused_and_kept_when_tried_again(self) -> None:
        seen = self.in_the_gap(
            lambda: scopes.attach(self.primary, "work", self.work),
            lambda: scopes.attach(self.primary, "second", self.second),
        )
        self.assertEqual(["personal"], seen["read_in_gap"])
        self.assert_refused_for_retry(seen["second"])
        self.assertEqual(["personal", "work"], self.names())
        scopes.attach(self.primary, "second", self.second)
        self.assertEqual(["personal", "work", "second"], self.names())

    def test_a_detach_in_the_gap_of_an_attach_is_refused_and_kept_when_tried_again(self) -> None:
        scopes.attach(self.primary, "work", self.work)
        seen = self.in_the_gap(
            lambda: scopes.attach(self.primary, "second", self.second),
            lambda: scopes.detach(self.primary, "work"),
        )
        self.assertEqual(["personal", "work"], seen["read_in_gap"])
        self.assert_refused_for_retry(seen["second"])
        self.assertEqual(["personal", "work", "second"], self.names())
        scopes.detach(self.primary, "work")
        self.assertEqual(["personal", "second"], self.names())

    def test_an_attach_in_the_gap_of_a_detach_is_refused_and_kept_when_tried_again(self) -> None:
        scopes.attach(self.primary, "work", self.work)
        seen = self.in_the_gap(
            lambda: scopes.detach(self.primary, "work"),
            lambda: scopes.attach(self.primary, "second", self.second),
        )
        self.assert_refused_for_retry(seen["second"])
        self.assertEqual(["personal"], self.names())
        scopes.attach(self.primary, "second", self.second)
        self.assertEqual(["personal", "second"], self.names())

    def test_the_refusal_still_holds_a_duplicate_name_or_path(self) -> None:
        scopes.attach(self.primary, "work", self.work)
        with self.assertRaisesRegex(scopes.ScopeError, "already attached"):
            scopes.attach(self.primary, "work", self.second)
        with self.assertRaisesRegex(scopes.ScopeError, "another name"):
            scopes.attach(self.primary, "again", self.work)
        self.assertEqual(["personal", "work"], self.names())

    def test_a_change_waits_for_another_and_both_are_kept(self) -> None:
        """Two changes from two processes at once: the later one waits its turn."""

        real_save = scopes.save
        real_try_lock = store_lock.try_lock
        first_paused = threading.Event()
        resume_first = threading.Event()
        second_waits = threading.Event()

        def save_paused(primary_db: str, listed: list[dict]) -> str:
            if threading.current_thread().name == "first":
                first_paused.set()
                resume_first.wait(10)
            return real_save(primary_db, listed)

        def try_lock_noting_a_wait(handle) -> bool:
            taken = real_try_lock(handle)
            if not taken and threading.current_thread().name == "second":
                second_waits.set()
            return taken

        errors: list[BaseException] = []

        def run(action: Callable[[], object]) -> Callable[[], None]:
            def body() -> None:
                try:
                    action()
                except BaseException as error:  # noqa: BLE001 -- reported by the test
                    errors.append(error)

            return body

        first = threading.Thread(
            target=run(lambda: scopes.attach(self.primary, "work", self.work)), name="first"
        )
        second = threading.Thread(
            target=run(lambda: scopes.attach(self.primary, "second", self.second)), name="second"
        )
        with (
            mock.patch.object(scopes, "save", side_effect=save_paused),
            mock.patch.object(store_lock, "try_lock", side_effect=try_lock_noting_a_wait),
        ):
            first.start()
            self.assertTrue(first_paused.wait(10))
            second.start()
            waited = second_waits.wait(10)
            resume_first.set()
            first.join(10)
            second.join(10)
        self.assertTrue(waited, f"the second change did not wait; the list is {self.names()}")
        self.assertEqual([], errors)
        self.assertEqual(["personal", "work", "second"], self.names())


class FederatedSearchTests(ScopeCase):
    """One scope that cannot be read the way this build reads costs that scope's hits only."""

    def older(self) -> str:
        """A store an earlier build wrote: schema 9 before session identity, never migrated."""

        path = os.path.join(self._dir.name, "older.sqlite3")
        schema9.build(path)
        connection = sqlite3.connect(path)
        try:
            schema9.populate(connection)
            connection.commit()
        finally:
            connection.close()
        return path

    def test_a_claimed_item_in_a_scope_without_claim_calls_reads_unconfirmed(self) -> None:
        scopes.attach(self.primary, "older", self.older())
        found = federation.federated_search("Held")
        [hit] = [item for item in found["work_items"] if item["scope"] == "older"]
        self.assertEqual(("KEEP-1", "unconfirmed"), (hit["reference"], hit["claim_state"]))
        self.assertEqual([], found["skipped"])

    def test_a_scope_that_fails_is_skipped_and_named(self) -> None:
        scopes.attach(self.primary, "work", self.work)
        real = planning_service.search_work_items

        def failing(connection: sqlite3.Connection, text: str, **options: object) -> list[dict]:
            path = connection.execute("PRAGMA database_list").fetchone()[2]
            if os.path.samefile(path, self.work):
                raise IndexError("No item with that key")
            return real(connection, text, **options)  # type: ignore[arg-type]

        with mock.patch.object(planning_service, "search_work_items", side_effect=failing):
            found = federation.federated_search("item")
        self.assertEqual([], [item for item in found["work_items"] if item["scope"] == "work"])
        self.assertEqual(
            [{"scope": "work", "detail": "IndexError: No item with that key"}], found["skipped"]
        )

    def test_the_item_a_reference_names_leads_across_scopes(self) -> None:
        """The primary's item first, the attached one of the same reference next."""

        scopes.attach(self.primary, "work", self.work)
        connection = store.connect()
        planning_service.create_planning_space(connection, name="Work mirror", key="WOR")
        planning_service.create_work_item(connection, space="WOR", title="primary item")
        planning_service.create_work_item(
            connection, space="PER", title="later note", description="Depends on WOR-1."
        )
        connection.commit()
        connection.close()
        found = federation.federated_search(" wor-1 ")
        self.assertEqual(
            [("personal", "WOR-1"), ("work", "WOR-1"), ("personal", "PER-1")],
            [(item["scope"], item["reference"]) for item in found["work_items"]],
        )

    def test_the_items_a_number_names_lead_across_scopes(self) -> None:
        """`1` names each space's item 1: the primary's, then the attached one's."""

        scopes.attach(self.primary, "work", self.work)
        connection = store.connect()
        for number in range(1, 12):
            planning_service.create_work_item(connection, space="PER", title=f"note {number}")
        connection.execute(
            "UPDATE work_items SET updated_at = '2020-01-01T00:00:00Z' WHERE number = 1"
        )
        connection.commit()
        connection.close()
        found = federation.federated_search(" 1 ")
        self.assertEqual(
            [("personal", "PER-1"), ("work", "WOR-1")],
            [(item["scope"], item["reference"]) for item in found["work_items"][:2]],
        )

    def test_a_copy_of_a_store_on_the_list_is_skipped_and_named(self) -> None:
        """A copy is set aside as the planning reads set it aside, and its hits with it."""

        scopes.attach(self.primary, "work", self.work)
        copy = store.copy_store(self.work, os.path.join(self._dir.name, "c"))
        scopes.save(self.primary, [*scopes.load(self.primary), {"name": "copy", "path": copy}])
        found = federation.federated_search("item")
        self.assertEqual(
            ["work"],
            [item["scope"] for item in found["work_items"] if item["scope"] != "personal"],
        )
        detail = (
            "carries the same store as 'work', which is read instead;"
            " if 'work' is the copy, detach it"
        )
        self.assertEqual([{"scope": "copy", "detail": detail}], found["skipped"])

    def test_an_unavailable_scope_is_named_too(self) -> None:
        scopes.attach(self.primary, "work", self.work)
        os.remove(self.work)
        found = federation.federated_search("item")
        [skipped] = found["skipped"]
        self.assertEqual("work", skipped["scope"])
        self.assertIn("not present", skipped["detail"])


if __name__ == "__main__":
    unittest.main()
