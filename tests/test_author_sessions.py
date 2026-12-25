"""Discussion links follow the writing call, including after a changed answer."""

from __future__ import annotations

from unittest import mock

from server import http_surface, mcp_surface
from server.planning import interactions
from server.planning.routing import PlanningRouting
from server.projects import project_registry
from tests.registry_fixtures import registry_bytes
from tests.test_planning_question_answers import CHOICE, AnswerCase

A = {"client": "codex", "session_id": "first-session"}
B = {"client": "codex", "session_id": "second-session"}


class BrowserAuthorTests(AnswerCase):
    def agent(self, who: dict, name: str, **args: object) -> dict:
        answer = mcp_surface.call_tool(self.conn, name, args, meta={"sessionId": who["session_id"]})
        self.conn.commit()
        assert isinstance(answer, dict)
        return answer

    def read(self, route: str, **parameters: str) -> dict:
        call = http_surface._Call(
            conn=self.conn,
            path="/api/planning/" + route,
            query="",
            parameters={key: [value] for key, value in parameters.items()},
            payload={},
        )
        answer = http_surface._planning_read(call)
        assert answer is not None and not isinstance(answer, http_surface._Raw)
        status, payload = answer
        self.assertEqual(200, status)
        return dict(payload)

    def question(self) -> dict:
        return self.agent(
            A,
            "create_work_item_request",
            id=self.reference,
            kind="question",
            prompt="Which path?",
            fields=[CHOICE],
            author="same label",
        )

    def test_confirmed_comment_and_its_reply_and_unproved_lookalike(self) -> None:
        def add(who: dict | None, **values: object) -> int:
            name = "apply_work_item_changes"
            args = {
                "id": self.reference,
                "author": "same label",
                "comment": {"body": "Hi", **values},
            }
            answer = self.agent(who, name, **args) if who else self.tool(name, **args)
            return answer["applied"]["comment"]["comment_id"]

        root = add(A)
        reply = add(B, reply_to=root)
        unknown = add(None)
        flat = self.read("work-item", id=self.reference)["work_item"]
        by_id = {row["id"]: row for row in flat["comments"]}
        self.assertEqual(A, by_id[root]["author_session"])
        self.assertEqual(B, by_id[reply]["author_session"])
        self.assertNotIn("author_session", by_id[unknown])
        grouped = self.read("work-item", id=self.reference, parts="comments")["work_item"]
        first = next(row for row in grouped["comments"] if row["id"] == root)
        self.assertEqual(B, first["last_reply"]["author_session"])
        mcp = self.tool("get_work_item", id=self.reference, parts=["comments"])
        self.assertNotIn("author_session", str(mcp))

    def test_a_mention_is_signed_by_the_call_that_wrote_the_text_naming_the_item(self) -> None:
        other = self.tool("create_work_item", title="Names it", space=self.reference.split("-")[0])[
            "reference"
        ]
        change = "apply_work_item_changes"
        named = [self.reference]
        self.agent(A, change, id=other, comment={"body": "From A", "mentions": named})
        self.agent(B, change, id=other, update={"description": "From B", "mentions": named})
        self.tool(change, id=other, comment={"body": "From nobody", "mentions": named})
        read = self.read("work-item", id=self.reference)["work_item"]["mentions"]
        self.assertEqual(
            [("comment", A), ("description", B), ("comment", None)],
            [(record["in"], record.get("author_session")) for record in read],
        )
        mcp = self.tool("get_work_item", id=self.reference, parts=["mentions"])
        self.assertEqual(3, len(mcp["mentions"]))
        self.assertNotIn("author_session", str(mcp))

    def test_question_and_answer_are_distinct_and_a_person_can_take_over(self) -> None:
        question = self.question()
        identity = question["request_id"]
        self.assertIsNone(question["session_id"])
        self.assertNotIn("author_session", question)
        detail = self.read("request", id=identity)["request"]
        self.assertEqual(A, detail["author_session"])
        self.assertNotIn("answer_session", detail)
        listed = self.read("requests", id=self.reference)["requests"]
        self.assertEqual(A, listed[0]["author_session"])
        self.assertNotIn("author_session", str(self.tool("get_work_item_request", id=identity)))
        answer = self.agent(
            B,
            "answer_work_item_request",
            id=identity,
            expected_revision=question["revision"],
            answers={"path": "keep"},
            author="same label",
        )
        answered = self.read("request", id=identity)["request"]
        self.assertEqual(A, answered["author_session"])
        self.assertEqual(B, answered["answer_session"])
        changed = self.as_person("change", answer, answers={"path": "keep"}, note="Updated")
        self.assertEqual("answered", changed["status"])
        edited = self.read("request", id=identity)["request"]
        self.assertEqual(A, edited["author_session"])
        self.assertNotIn("answer_session", edited)

    def test_waiting_for_me_and_detail_respect_provenance(self) -> None:
        identity = self.question()["request_id"]
        self.enterContext(
            mock.patch.object(
                project_registry, "_read_registry_bytes", return_value=registry_bytes([])
            )
        )
        routing = PlanningRouting(self.conn, self.path)
        scope = {
            "scope_kind": ["space"],
            "space_key": ["QST"],
            "data_scope_id": [routing.metadata["data_scope_id"]],
        }
        listing = interactions.request_list(routing, scope)
        self.assertEqual(A, listing["items"][0]["request"]["author_session"])
        args = {**scope, "id": [identity]}
        detail = interactions.request_detail(routing, args)
        self.assertEqual(A, detail["request"]["author_session"])
        self.conn.execute("UPDATE sessions SET client='claude' WHERE id=?", (A["session_id"],))
        self.assertNotIn("author_session", interactions.request_detail(routing, args)["request"])

    def test_execution_binding_cannot_supply_identity_for_an_unproved_writer(self) -> None:
        other = self.ask()
        self.question()
        self.conn.execute(
            "UPDATE work_item_requests SET session_id=? WHERE request_id=?",
            (A["session_id"], other["request_id"]),
        )
        detail = self.read("request", id=other["request_id"])["request"]
        self.assertNotIn("author_session", detail)
