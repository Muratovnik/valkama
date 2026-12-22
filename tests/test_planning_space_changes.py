"""The activity position is an event id, not a rounded wall clock."""

from __future__ import annotations

from server.planning import api, model, requests, service
from server.store_identity.metadata import read_store_metadata
from tests.test_planning_card import CardCase
from tests.test_planning_held import FIELD


class SpaceChangesTests(CardCase):
    def page(self, after: str = "", **filters: str) -> dict:
        params = {
            "space_key": ["CRD"],
            "data_scope_id": [read_store_metadata(self.conn)["data_scope_id"]],
            **{key: [value] for key, value in filters.items()},
        }
        if after:
            params["after"] = [after]
        response = api.handle_get(self.conn, "/api/planning/space-changes", params)
        assert response is not None
        return response[1]

    def test_first_visit_another_space_same_second_and_an_exact_resume(self) -> None:
        self.ref = self.item("Proof")
        requests.create(self.conn, self.ref, kind="question", prompt="Prior", fields=[FIELD])
        start = self.page()
        self.assertFalse(start["items"])
        self.assertGreater(start["cursor"], 0)
        service.create_planning_space(self.conn, name="Other", key="NOT")
        foreign = service.create_work_item(self.conn, space="NOT", title="Separate")["reference"]
        for ref in [self.ref, foreign, self.item("Proof two")]:
            requests.create(self.conn, ref, kind="question", prompt="Next", fields=[FIELD])
        self.conn.execute(
            "UPDATE work_item_events SET created_at='2026-01-01T12:00:00Z' WHERE action='request_created'"
        )
        page = self.page(str(start["cursor"]))
        self.assertEqual([self.ref, "CRD-2"], [item["reference"] for item in page["items"]])
        self.assertFalse(self.page(str(page["cursor"]))["items"])
        with self.assertRaises(model.PlanningError):
            self.page(data_scope_id="mismatch")

    def everywhere(self, **parameters: str) -> dict:
        named = {key: [value] for key, value in parameters.items()}
        response = api.handle_get(self.conn, "/api/planning/space-changes", named)
        assert response is not None
        return response[1]

    def test_every_space_is_read_at_once_from_a_day_back(self) -> None:
        service.create_planning_space(self.conn, name="Other", key="NOT")
        here = self.item("Here")
        there = str(service.create_work_item(self.conn, space="NOT", title="There")["reference"])
        for prompt, ref in (("Old", here), ("New", here), ("Beside", there)):
            requests.create(self.conn, ref, kind="question", prompt=prompt, fields=[FIELD])
        self.conn.execute(
            "UPDATE work_item_events SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 days')"
            " WHERE id <= (SELECT MIN(id) FROM work_item_events WHERE action = 'request_created')"
        )
        page = self.everywhere(recent="1", anchored="1")
        self.assertEqual([here, there], [entry["reference"] for entry in page["items"]])
        self.assertFalse(page["reset"])
        # One space's read of the same day keeps its own alone.
        self.assertEqual([here], [entry["reference"] for entry in self.page(recent="1")["items"]])
        # The position goes on for every space, and nothing is listed twice.
        requests.create(self.conn, there, kind="question", prompt="Later", fields=[FIELD])
        resumed = self.everywhere(after=str(page["cursor"]), anchor=page["anchor"])
        self.assertEqual([there], [entry["reference"] for entry in resumed["items"]])

    def test_a_recent_read_takes_no_position_and_half_a_space_is_refused(self) -> None:
        for parameters in (
            {"recent": "1", "after": "1"},
            {"recent": "0"},
            {"space_key": "CRD"},
            {"project_id": "app"},
        ):
            with self.subTest(parameters=parameters), self.assertRaises(model.PlanningError):
                self.everywhere(**parameters)

    def test_changing_membership_does_not_make_old_questions_new(self) -> None:
        earlier = self.item("Originally outside the filter")
        requests.create(self.conn, earlier, kind="question", prompt="Old", fields=[FIELD])
        start = self.page(task_label="today")
        service.update_work_item(self.conn, earlier, labels_add=["today"])
        self.assertFalse(self.page(str(start["cursor"]), task_label="today")["items"])

        requests.create(self.conn, earlier, kind="question", prompt="New", fields=[FIELD])
        another = self.item("Another outside the filter")
        requests.create(
            self.conn, another, kind="question", prompt="Old at next visit", fields=[FIELD]
        )
        visible = self.page(str(start["cursor"]), task_label="today")
        self.assertEqual([earlier], [entry["reference"] for entry in visible["items"]])
        service.update_work_item(self.conn, another, labels_add=["today"])
        self.assertFalse(self.page(str(visible["cursor"]), task_label="today")["items"])

    def test_reused_or_missing_position_offers_replay_without_advancing(self) -> None:
        first = self.item("First")
        gone = self.item("Last")
        start = self.page(anchored="1")
        service.delete_work_item(self.conn, gone)
        cursor = str(start["cursor"])
        self.assertTrue(self.page(cursor, anchor=start["anchor"]).get("reset"))
        requests.create(self.conn, first, kind="question", prompt="Next", fields=[FIELD])
        self.assertEqual(start["cursor"], self.page()["cursor"])
        resumed = self.page(cursor, anchor=start["anchor"])
        self.assertTrue(resumed["reset"])
        self.assertEqual([first], [row["reference"] for row in self.page("0")["items"]])
        now = self.page(anchored="1")
        valid = self.page(cursor, anchor=now["anchor"])
        self.assertFalse(valid["reset"])
        self.assertEqual([], valid["items"])
        self.assertTrue(self.page(cursor, anchored="1")["reset"])
        with self.assertRaises(model.PlanningError):
            self.page(cursor, anchor="invalid")

    def test_malformed_and_repeated_activity_parameters_are_rejected(self) -> None:
        space = {
            "space_key": ["CRD"],
            "data_scope_id": [read_store_metadata(self.conn)["data_scope_id"]],
        }
        for key, values in (
            ("anchored", ["0"]),
            ("anchored", ["1", "1"]),
            ("anchor", ["a" * 64]),
            ("anchor", ["a" * 64, "b" * 64]),
            ("after", ["3", "4"]),
            ("after", [""]),
            ("project_id", [""]),
            ("project_id", ["a", "b"]),
        ):
            with self.subTest(key=key, values=values):
                with self.assertRaises(model.PlanningError):
                    api.handle_get(self.conn, "/api/planning/space-changes", {**space, key: values})

    def test_activity_filters_require_a_key_even_when_a_name_matches(self) -> None:
        service.create_planning_space(self.conn, name="GONE", key="HERE")
        scope = read_store_metadata(self.conn)["data_scope_id"]
        for path in ("/api/planning/turn-results", "/api/planning/space-changes"):
            with self.subTest(path=path):
                valid = {"data_scope_id": [scope], "space_key": ["HERE"]}
                status, _ = api.handle_get(self.conn, path, valid) or (0, {})
                self.assertEqual(200, status)
                with self.assertRaisesRegex(model.PlanningError, "key GONE"):
                    api.handle_get(self.conn, path, {**valid, "space_key": ["GONE"]})

    def test_long_page_does_not_skip_the_next_event(self) -> None:
        row = service.get_work_item(self.conn, self.item("Work"))
        self.conn.executemany(
            "INSERT INTO work_item_events(work_item_id, action, detail, author)"
            " VALUES(?, 'commit_attached', ?, 'test')",
            [(row["work_item_id"], str(i)) for i in range(27)],
        )
        first = self.page("0")
        self.assertTrue(first["has_more"])
        second = self.page(str(first["cursor"]))
        self.assertEqual(2, len(second["items"]))
        self.assertFalse(second["has_more"])
