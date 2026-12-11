"""Description history crosses both transports but never bypasses the edit guard."""

from __future__ import annotations

from server.planning import api, description_versions, model, service
from tests.test_planning_card import CardCase


class VersionTests(CardCase):
    def setUp(self) -> None:
        super().setUp()
        self.ref = self.item("History", description="First")
        self.conn.commit()

    def edit(self, text: str, revision: int) -> None:
        answer = api.handle_post(
            self.conn,
            "/api/planning/work-item/update",
            {
                "id": self.ref,
                "description": text,
                "author": "Editor",
                "expected_revision": revision,
            },
        )
        assert answer is not None
        self.assertEqual(200, answer[0], answer)
        self.conn.commit()

    def test_http_and_mcp_share_the_same_versions_and_guard(self) -> None:
        before = self.read()
        self.assertNotIn("description_versions", before["parts"])
        self.edit("Second", before["revision"])
        self.agent(
            "apply_work_item_changes",
            id=self.ref,
            author="Writer",
            update={"description": "Third"},
            expected_revision=self.read()["revision"],
        )
        answer = self.read(parts="description_versions")
        self.assertEqual(answer, self.http(parts="description_versions"))
        versions = answer["description_versions"]
        self.assertEqual(["Second", "First"], [x["description"] for x in versions])
        self.assertEqual(["Writer", "Editor"], [x["replaced_by"] for x in versions])
        self.assertTrue(all(x["replaced_at"] for x in versions))
        self.assertEqual(2, self.read()["parts"]["description_versions"]["count"])
        self.assertNotIn("description_versions", self.http())
        last_read = answer["revision"]
        self.edit("Another writer", last_read)
        with self.assertRaises(model.PlanningError):
            service.update_work_item(
                self.conn, self.ref, description="First", expected_revision=last_read
            )
        self.conn.rollback()
        self.assertEqual("Another writer", self.read()["description"])
        self.edit(versions[-1]["description"], self.read()["revision"])
        self.assertEqual("First", self.read()["description"])
        history = self.read(parts="description_versions")["description_versions"]
        self.assertEqual("Another writer", history[0]["description"])
        self.assertEqual(4, len(history))

    def test_noop_rollback_and_retention(self) -> None:
        self.edit("First", self.read()["revision"])
        self.assertFalse(self.read(parts="description_versions")["description_versions"])
        service.update_work_item(self.conn, self.ref, description="Uncommitted")
        self.conn.rollback()
        self.assertFalse(self.read(parts="description_versions")["description_versions"])
        for number in range(description_versions.KEEP + 2):
            service.update_work_item(self.conn, self.ref, description=str(number))
        self.conn.commit()
        history = self.read(parts="description_versions")["description_versions"]
        self.assertEqual(description_versions.KEEP, len(history))
        self.assertEqual("1", history[-1]["description"])
        self.assertNotIn("Uncommitted", [entry["description"] for entry in history])
