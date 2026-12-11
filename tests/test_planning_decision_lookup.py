"""Find human answers without losing the replacement or trusting an author string."""

from __future__ import annotations

from server.planning import model, requests, service
from tests.test_planning_question_answers import AnswerCase


class DecisionLookupTests(AnswerCase):
    def test_search_old_words_returns_the_current_answer_with_its_source(self) -> None:
        first = self.as_person("answer", self.ask(), answers={"path": "keep"}, note="Испытание")
        changed = self.change(first, {"path": "drop"}, note="Changed by agent")
        [result] = self.tool(
            "list_work_item_requests", id=self.reference, decision="ИСПЫТАНИЕ", full=True
        )["requests"]
        self.assertEqual(changed["request_id"], result["request_id"])
        self.assertFalse(result["by_person"])
        self.assertEqual("drop", result["answers"]["path"])
        self.assertEqual("Испытание", result["history"][0]["note"])
        self.assertTrue(result["history"][0]["by_person"])
        self.assertFalse(
            self.tool("list_work_item_requests", space="QST", decision="Changed by agent")[
                "requests"
            ]
        )

    def test_chosen_labels_follow_owner_versions_and_exclude_other_options(self) -> None:
        fields = [
            {
                "id": key,
                "label": key,
                "type": kind,
                "required": True,
                "options": [{"id": option, "label": label} for option, label in options],
            }
            for key, kind, options in [
                ("path", "choice", [("r", "Переиспользовать модуль"), ("n", "Переписать блок")]),
                ("areas", "multi_choice", [("f", "Интерфейс"), ("s", "Хранилище")]),
            ]
        ]
        first = self.as_person("answer", self.ask(fields), answers={"path": "r", "areas": ["f"]})
        changed = self.change(first, {"path": "n", "areas": ["s"]})
        for term, expected in [
            ("ПЕРЕИСПОЛЬЗОВАТЬ", True),
            ("Интерфейс", True),
            ("Переписать блок", False),
            ("Хранилище", False),
        ]:
            with self.subTest(term=term):
                found = self.tool(
                    "list_work_item_requests", id=self.reference, decision=term, full=True
                )["requests"]
                self.assertEqual(
                    [changed["request_id"]] if expected else [],
                    [row["request_id"] for row in found],
                )

    def test_exact_scope_and_no_implicit_grant(self) -> None:
        service.create_planning_space(self.conn, name="Other", key="ELSE")
        self.as_person("answer", self.ask(), answers={"path": "keep"}, note="No repeats")
        found = self.tool("list_work_item_requests", space="QST", decision="repeats")["requests"]
        self.assertEqual(1, len(found))
        self.assertTrue(found[0]["by_person"])
        self.assertFalse(
            self.tool("list_work_item_requests", space="ELSE", decision="repeats")["requests"]
        )
        with self.assertRaises(model.PlanningError):
            requests.list_page(self.conn, decision="repeats")
        with self.assertRaises(model.PlanningError):
            requests.list_page(self.conn, decision="repeats", space="QST", addressed=True)
