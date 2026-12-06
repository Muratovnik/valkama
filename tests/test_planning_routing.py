"""Which store answers a read when an attached store cannot be read the way it should.

Each source is read and marked on its own: a store that fails costs its own spaces
and nothing else, whatever its place in the list of attached stores.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import store
from server.planning import exact_api, references_present, service
from server.projects import scopes
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
from server.ui_state import PlatformHttpError
from tests.registry_fixtures import project_entry, registry_bytes

SEARCH = "/api/modules/planning/search"
QUESTIONS = "/api/modules/planning/requests"


class RoutingCase(unittest.TestCase):
    """A primary store and the stores beside it, read through the exact read surface."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.primary = self.root / "primary.sqlite3"
        environment = mock.patch.dict(os.environ, {"VALKAMA_DB": str(self.primary)})
        environment.start()
        self.addCleanup(environment.stop)
        self.registry = registry_bytes([])

    def make_store(self, path: Path, key: str, title: str) -> dict:
        """A store at `path` holding the space `key` with one item, and that space's ref."""

        with mock.patch.dict(os.environ, {"VALKAMA_DB": str(path)}):
            conn = store.connect()
            try:
                service.create_planning_space(conn, name=f"{key} space", key=key)
                service.create_work_item(conn, space=key, title=title)
                conn.commit()
                return {
                    "data_scope_id": read_store_metadata(conn)["data_scope_id"],
                    "space_key": key,
                }
            finally:
                conn.close()

    def attach_in_order(self, *entries: tuple[str, Path]) -> None:
        """Write the list of attached stores in this order, as an earlier list may stand."""

        scopes.save(
            str(self.primary), [{"name": name, "path": str(path)} for name, path in entries]
        )

    def get(self, path: str, parameters: dict[str, list[str]]) -> dict:
        conn = store.connect()
        try:
            answer = exact_api.handle_get(
                conn,
                str(self.primary),
                path,
                parameters,
                item_loader=service.get_work_item,
                registry_reader=lambda: self.registry,
            )
        finally:
            conn.close()
        assert answer is not None
        return answer[1]

    def card(self, space_ref: dict, reference: str) -> dict:
        answer = self.get(
            exact_api.WORK_ITEM_PATH,
            {
                "scope_kind": ["space"],
                "data_scope_id": [space_ref["data_scope_id"]],
                "space_key": [space_ref["space_key"]],
                "reference": [reference],
            },
        )
        return answer["state"]["payload"]["work_item"]

    def linked(self, references: list[str]) -> set[str]:
        """Which of these references a text would draw as a link to a card."""

        with (
            mock.patch.object(
                references_present.project_registry,
                "read_registry",
                return_value={"status": "available"},
            ),
            contextlib.closing(store.connect()) as conn,
        ):
            return references_present.existing_references(conn, str(self.primary), references)

    @staticmethod
    def coverage(answer: dict) -> dict[tuple[str, str], tuple[str, str | None]]:
        return {
            (entry["space_ref"]["data_scope_id"], entry["space_ref"]["space_key"]): (
                entry["status"],
                entry["reason"],
            )
            for entry in answer["coverage"]
        }

    @staticmethod
    def at(space_ref: dict) -> tuple[str, str]:
        return space_ref["data_scope_id"], space_ref["space_key"]


class UnreadableAttachedStoreTests(RoutingCase):
    """A store with a space table and no identity, attached before or after a healthy one."""

    def setUp(self) -> None:
        super().setUp()
        self.main = self.make_store(self.primary, "MAIN", "main needle")
        self.good_path = self.root / "good.sqlite3"
        self.good = self.make_store(self.good_path, "GOOD", "good needle")
        # Opens as a store, since it has a space table, but names no identity.
        self.broken_path = self.root / "broken.sqlite3"
        conn = sqlite3.connect(self.broken_path)
        try:
            conn.execute("CREATE TABLE planning_spaces(key TEXT, name TEXT)")
            conn.execute("INSERT INTO planning_spaces VALUES ('LOST', 'Lost space')")
            conn.commit()
        finally:
            conn.close()
        # A project bound to a space no readable store holds: the unread store may be
        # the one holding it, so that space is where the failure is named.
        self.elsewhere = {
            "data_scope_id": "11111111-1111-4111-8111-111111111111",
            "space_key": "AWAY",
        }
        entry = project_entry("away-project", self.root / "away")
        entry["planning_binding"] = planning_space_entity(self.elsewhere)
        self.registry = registry_bytes([entry])

    def test_a_store_with_no_identity_costs_a_healthy_store_nothing_in_either_order(self) -> None:
        broken = ("broken", self.broken_path)
        good = ("good", self.good_path)
        for order in ((broken, good), (good, broken)):
            with self.subTest(first=order[0][0]):
                self.attach_in_order(*order)
                expected = {
                    self.at(self.main): ("searched", None),
                    self.at(self.good): ("searched", None),
                    self.at(self.elsewhere): ("unavailable", "store_unreadable"),
                }

                found = self.get(SEARCH, {"q": ["needle"]})
                self.assertEqual(
                    ["good needle", "main needle"],
                    sorted(entry["item"]["title"] for entry in found["items"]),
                )
                self.assertEqual(expected, self.coverage(found))

                questions = self.get(QUESTIONS, {"scope_kind": ["global"], "status": ["pending"]})
                self.assertEqual(expected, self.coverage(questions))

                self.assertEqual("good needle", self.card(self.good, "GOOD-1")["title"])

                listed = self.get(exact_api.PORTFOLIO_PATH, {"scope_kind": ["global"]})
                self.assertEqual(
                    [(self.at(self.main), 1), (self.at(self.good), 1)],
                    [
                        (self.at(space["space_ref"]), space["work_item_count"])
                        for space in listed["state"]["payload"]["spaces"]
                    ],
                )


class OneIdentityInTwoFilesTests(RoutingCase):
    """A copy of a store carries its identity: one identity is still read from one file."""

    def spaces(self) -> dict[str, list[str]]:
        """Each space the directory lists, by key, with the titles its own read gives."""

        listed = self.get(exact_api.PORTFOLIO_PATH, {"scope_kind": ["global"]})["state"]
        counts = {
            space["space_ref"]["space_key"]: space["work_item_count"]
            for space in listed["payload"]["spaces"]
        }
        titles = {
            space["space_ref"]["space_key"]: sorted(item["title"] for item in space["work_items"])
            for space in listed["payload"]["planning_spaces"]
        }
        self.assertEqual({key: len(found) for key, found in titles.items()}, counts)
        return titles

    def test_a_copy_of_the_primary_store_hides_none_of_its_spaces(self) -> None:
        old = self.make_store(self.primary, "OLD", "old needle")
        copy = store.copy_store(str(self.primary), str(self.root / "copy"))
        new = self.make_store(self.primary, "NEW", "new needle")
        self.attach_in_order(("copy", Path(copy)))

        self.assertEqual({"NEW": ["new needle"], "OLD": ["old needle"]}, self.spaces())
        found = self.get(SEARCH, {"q": ["needle"]})
        self.assertEqual(
            ["new needle", "old needle"],
            sorted(entry["item"]["title"] for entry in found["items"]),
        )
        self.assertEqual(
            {self.at(old): ("searched", None), self.at(new): ("searched", None)},
            self.coverage(found),
        )
        self.assertEqual("new needle", self.card(new, "NEW-1")["title"])

    def test_two_attached_files_with_one_identity_are_read_from_the_first(self) -> None:
        self.make_store(self.primary, "MAIN", "main needle")
        first = self.root / "first.sqlite3"
        shared = self.make_store(first, "SHARED", "shared needle")
        copy = Path(store.copy_store(str(first), str(self.root / "copy")))
        # The two files part ways after the copy: each gains a space the other lacks.
        only_first = self.make_store(first, "FIRST", "first needle")
        only_copy = self.make_store(copy, "COPY", "copy needle")
        for order, read, aside in (
            ((("first", first), ("copy", copy)), only_first, only_copy),
            ((("copy", copy), ("first", first)), only_copy, only_first),
        ):
            with self.subTest(first=order[0][0]):
                self.attach_in_order(*order)
                read_title = f"{read['space_key'].lower()} needle"
                self.assertEqual(
                    {
                        "MAIN": ["main needle"],
                        "SHARED": ["shared needle"],
                        read["space_key"]: [read_title],
                    },
                    self.spaces(),
                )
                found = self.get(SEARCH, {"q": ["needle"]})
                self.assertEqual(
                    sorted(["main needle", "shared needle", read_title]),
                    sorted(entry["item"]["title"] for entry in found["items"]),
                )
                coverage = self.coverage(found)
                self.assertEqual(("searched", None), coverage[self.at(shared)])
                self.assertEqual(("searched", None), coverage[self.at(read)])
                # The space only the set-aside file holds is named, not silently dropped.
                self.assertEqual(("unavailable", "store_ambiguous"), coverage[self.at(aside)])
                self.assertEqual(read_title, self.card(read, f"{read['space_key']}-1")["title"])
                # A text links only what that read opens: never the set-aside file's item.
                self.assertEqual(
                    {"MAIN-1", "SHARED-1", f"{read['space_key']}-1"},
                    self.linked(["MAIN-1", "SHARED-1", "FIRST-1", "COPY-1"]),
                )
                with self.assertRaises(PlatformHttpError) as refused:
                    self.card(aside, f"{aside['space_key']}-1")
                self.assertEqual(409, refused.exception.status)

    def test_two_stores_with_one_space_key_are_each_read(self) -> None:
        main = self.make_store(self.primary, "SAME", "main needle")
        other_path = self.root / "other.sqlite3"
        other = self.make_store(other_path, "SAME", "other needle")
        self.attach_in_order(("other", other_path))

        found = self.get(SEARCH, {"q": ["needle"]})
        self.assertEqual(
            ["main needle", "other needle"],
            sorted(entry["item"]["title"] for entry in found["items"]),
        )
        self.assertEqual(
            {self.at(main): ("searched", None), self.at(other): ("searched", None)},
            self.coverage(found),
        )
        self.assertEqual("main needle", self.card(main, "SAME-1")["title"])
        self.assertEqual("other needle", self.card(other, "SAME-1")["title"])


class RecordedIdentityTests(RoutingCase):
    """The list records which store a file was when it was attached, and the store is
    read from that entry: a copy is never read in its place, wherever it stands."""

    def titles(self, found: dict) -> list[str]:
        return sorted(entry["item"]["title"] for entry in found["items"])

    def test_a_copy_is_not_read_while_the_first_file_cannot_be(self) -> None:
        self.make_store(self.primary, "MAIN", "main needle")
        first = self.root / "first.sqlite3"
        shared = self.make_store(first, "SHARED", "shared needle")
        copy = Path(store.copy_store(str(first), str(self.root / "copy")))
        only_copy = self.make_store(copy, "COPY", "copy needle")
        other = self.root / "other.sqlite3"
        self.make_store(other, "OTHER", "other needle")
        # The store records its identity when attached; its copy joins the list with no
        # record, as an older build or a hand edit leaves it, and one attach follows.
        scopes.attach(str(self.primary), "first", str(first))
        scopes.save(
            str(self.primary),
            [*scopes.load(str(self.primary)), {"name": "copy", "path": str(copy)}],
        )
        scopes.attach(str(self.primary), "other", str(other))
        real_open = scopes.open_readonly

        def busy(scope: dict) -> sqlite3.Connection:
            if scope["name"] == "first":
                raise scopes.ScopeError("database is locked")
            return real_open(scope)

        with mock.patch.object(scopes, "open_readonly", side_effect=busy):
            found = self.get(SEARCH, {"q": ["needle"]})
            self.assertEqual(["main needle", "other needle"], self.titles(found))
            coverage = self.coverage(found)
            # The store's spaces wait for its own file; the copy answers for none of them.
            self.assertEqual(("unavailable", "store_unreadable"), coverage[self.at(shared)])
            self.assertEqual(("unavailable", "store_unreadable"), coverage[self.at(only_copy)])
            with self.assertRaises(PlatformHttpError) as refused:
                self.card(shared, "SHARED-1")
            self.assertEqual(409, refused.exception.status)

        # The first file reads again: it answers, and the copy stays aside.
        found = self.get(SEARCH, {"q": ["needle"]})
        self.assertEqual(["main needle", "other needle", "shared needle"], self.titles(found))
        self.assertEqual(("searched", None), self.coverage(found)[self.at(shared)])
        self.assertEqual(
            ("unavailable", "store_ambiguous"), self.coverage(found)[self.at(only_copy)]
        )

    def test_a_copy_that_appears_at_a_path_attached_earlier_is_set_aside(self) -> None:
        self.make_store(self.primary, "MAIN", "main needle")
        later = self.root / "later" / "valkama.sqlite3"
        # Attached while nothing is there yet, so it records no store.
        scopes.attach(str(self.primary), "later", str(later))
        work = self.root / "work.sqlite3"
        shared = self.make_store(work, "SHARED", "shared needle")
        scopes.attach(str(self.primary), "work", str(work))
        store.copy_store(str(work), str(later.parent))
        stale = self.make_store(later, "STALE", "stale needle")
        fresh = self.make_store(work, "FRESH", "fresh needle")
        # An attach since fills in what each file is, and does not give the copy the store.
        other = self.root / "other.sqlite3"
        self.make_store(other, "OTHER", "other needle")
        scopes.attach(str(self.primary), "other", str(other))

        found = self.get(SEARCH, {"q": ["needle"]})
        self.assertEqual(
            ["fresh needle", "main needle", "other needle", "shared needle"], self.titles(found)
        )
        coverage = self.coverage(found)
        self.assertEqual(("searched", None), coverage[self.at(shared)])
        self.assertEqual(("searched", None), coverage[self.at(fresh)])
        self.assertEqual(("unavailable", "store_ambiguous"), coverage[self.at(stale)])
        self.assertEqual("fresh needle", self.card(fresh, "FRESH-1")["title"])

    def test_a_file_replaced_by_another_store_is_read_as_neither(self) -> None:
        main = self.make_store(self.primary, "MAIN", "main needle")
        work = self.root / "work.sqlite3"
        was = self.make_store(work, "WAS", "was needle")
        scopes.attach(str(self.primary), "work", str(work))
        other = self.root / "other.sqlite3"
        self.make_store(other, "NOW", "now needle")
        os.replace(other, work)
        entry = project_entry("was-project", self.root / "was")
        entry["planning_binding"] = planning_space_entity(was)
        self.registry = registry_bytes([entry])

        found = self.get(SEARCH, {"q": ["needle"]})
        self.assertEqual(["main needle"], self.titles(found))
        self.assertEqual(
            {self.at(main): ("searched", None), self.at(was): ("unavailable", "store_unreadable")},
            self.coverage(found),
        )

    def test_a_list_that_records_no_store_is_read_in_its_own_order(self) -> None:
        """A list an earlier build wrote loads as it is: the first file read is the store's."""

        self.make_store(self.primary, "MAIN", "main needle")
        first = self.root / "first.sqlite3"
        self.make_store(first, "SHARED", "shared needle")
        copy = Path(store.copy_store(str(first), str(self.root / "copy")))
        only_first = self.make_store(first, "FIRST", "first needle")
        only_copy = self.make_store(copy, "COPY", "copy needle")
        self.attach_in_order(("first", first), ("copy", copy))
        self.assertEqual(
            [False, False],
            ["data_scope_id" in entry for entry in scopes.load(str(self.primary))[1:]],
        )

        found = self.get(SEARCH, {"q": ["needle"]})
        self.assertEqual(["first needle", "main needle", "shared needle"], self.titles(found))
        self.assertEqual(("searched", None), self.coverage(found)[self.at(only_first)])
        self.assertEqual(
            ("unavailable", "store_ambiguous"), self.coverage(found)[self.at(only_copy)]
        )


if __name__ == "__main__":
    unittest.main()
