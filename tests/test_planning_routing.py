"""Which store answers a read when an attached store cannot be read the way it should.

Each source is read and marked on its own: a store that fails costs its own spaces
and nothing else, whatever its place in the list of attached stores.
"""

from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import store
from server.planning import exact_api, service
from server.projects import scopes
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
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


if __name__ == "__main__":
    unittest.main()
