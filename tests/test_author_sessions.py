"""Discussion links follow the writing call, including after a changed answer."""

from __future__ import annotations

from pathlib import Path
from unittest import mock

from server import http_surface, mcp_surface
from server.planning import calls, interactions, live_sessions, requests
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

    def test_question_uses_a_known_local_title_only_on_the_visible_page(self) -> None:
        session = A["session_id"]
        writer = calls.Identity(
            calls.CONFIRMED, calls.CLAUDE_PAIR, session_id=session, client="claude"
        )
        with calls.bind(writer, "create_work_item_request"):
            for prompt in ("Which path?", "Which route?"):
                question = requests.create(
                    self.conn,
                    self.reference,
                    kind="question",
                    prompt=prompt,
                    fields=[CHOICE],
                    author="claude",
                )
                self.conn.commit()
        identity = question["request_id"]
        path = Path(self.path).with_name(session + ".jsonl")
        path.write_text(
            '{"type":"custom-title","customTitle":"Review the pagination"}\n',
            encoding="utf-8",
        )
        self.conn.execute("UPDATE sessions SET transcript_path=? WHERE id=?", (str(path), session))
        self.conn.commit()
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
        with mock.patch.object(live_sessions, "titles", wraps=live_sessions.titles) as read_names:
            listed = interactions.request_list(routing, {**scope, "limit": ["1"]})
        read_names.assert_called_once()
        self.assertEqual(2, listed["total"])
        [visible] = listed["items"]
        detail = interactions.request_detail(routing, {**scope, "id": [identity]})
        for answer in (visible, detail):
            actor = answer["request"]["author_session"]
            self.assertEqual("Review the pagination", actor["title"])
            self.assertNotIn(str(path), str(actor))
        self.assertNotIn("author_session", str(self.tool("get_work_item_request", id=identity)))

    def test_execution_binding_cannot_supply_identity_for_an_unproved_writer(self) -> None:
        other = self.ask()
        self.question()
        self.conn.execute(
            "UPDATE work_item_requests SET session_id=? WHERE request_id=?",
            (A["session_id"], other["request_id"]),
        )
        detail = self.read("request", id=other["request_id"])["request"]
        self.assertNotIn("author_session", detail)
