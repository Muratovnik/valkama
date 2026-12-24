"""Find human answers without losing the replacement or trusting an author string."""

from __future__ import annotations

import os

from server.planning import api, interactions, model, requests, service
from server.planning.routing import PlanningRouting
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

    def read(self, *refused: str, space: str | None = None, **named: str) -> list[str]:
        """The questions the interface's read of the owner's answers lists, in its order."""

        self.conn.commit()
        routing = PlanningRouting(self.conn, os.environ["VALKAMA_DB"])
        parameters = {"scope_kind": "global", "status": "answered", "decided": "true", **named}
        if space is not None:
            scope = {"data_scope_id": routing.metadata["data_scope_id"], "space_key": space}
            parameters |= {"scope_kind": "space", "other_spaces": "true", **scope}
        for name in refused:
            del parameters[name]
        answer = interactions.request_list(
            routing, {key: [value] for key, value in parameters.items()}
        )
        return [entry["request"]["request_id"] for entry in answer["items"]]

    def test_the_owners_answers_of_every_space_come_newest_first_without_an_agents_own(
        self,
    ) -> None:
        service.create_planning_space(self.conn, name="Other", key="ELSE")
        other = service.create_work_item(self.conn, space="ELSE", title="Another card")
        asked_first, asked_last = self.ask(), self.ask()
        self.answer(self.ask(), {"path": "keep"}, note="An agent's own answer")
        elsewhere = self.ask(reference=other["reference"])
        newest = [
            self.as_person("answer", request, answers={"path": "keep"}, note=note)["request_id"]
            for request, note in (
                (asked_last, "Labels in two languages"),
                (elsewhere, "One language"),
                (asked_first, "Paper"),
            )
        ][::-1]
        self.change(requests.get(self.conn, asked_first["request_id"]), {"path": "drop"})

        self.assertEqual(newest, self.read())
        self.assertEqual([newest[1]], self.read(space="ELSE"))
        # Any order and any form of the words, all of them in one answer.
        self.assertEqual(newest[1:], self.read(decision="languages"))
        self.assertEqual([newest[2]], self.read(decision="language labels"))
        self.assertEqual([], self.read(decision="labels paper"))
        self.assertEqual([newest[1]], self.read(decision=other["reference"]))
        self.assertEqual([], self.read(space="ELSE", decision="paper"))

    def test_a_read_of_answers_refuses_words_with_nothing_to_search(self) -> None:
        for refused, named in (
            (("decided",), {"decision": "paper"}),
            ((), {"decided": "no"}),
            ((), {"status": "pending"}),
            ((), {"decision": "p" * 161}),
        ):
            with self.subTest(named=named), self.assertRaises(api.PlanningHttpError):
                self.read(*refused, **named)
