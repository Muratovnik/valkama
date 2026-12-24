"""Review: work enters it with the question of what the owner is to check, and leaves it by the answer.

A move into review asks for every step ticked, a summary and `to_check`, and
writes `to_check` as the owner's question on the item in the same write. Only the
owner answers it, accepting the work or returning it; only the session that asked
withdraws it. While a question to the owner is open on an item, an agent neither
completes it nor takes it out of review, except to cancel it, and `force` does not
carry it past; a person is not held to that.

The writes go through the HTTP paths every surface reaches, bound as the agent
session or the person makes them, and the answers through the MCP tool where the
refusal's code is what an agent reads.
"""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from collections.abc import Mapping
from unittest import mock

from server import mcp_surface, store
from server.planning import api, calls, model, questions, requests, service

SESSION_A = "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e"
SESSION_B = "019a3c2e-6c8e-7c11-9e0f-2f4b6d8a1c3e"
A = calls.Identity(state=calls.CONFIRMED, source=calls.CODEX_META, session_id=SESSION_A)
B = calls.Identity(state=calls.CONFIRMED, source=calls.CODEX_META, session_id=SESSION_B)
PERSON = calls.browser()
TO_CHECK = "Run the parser over the fixtures and read the three new cases."
OWN_CHECK = "Open the export and compare it with the sample file."
APPLY = "/api/planning/work-item/apply"
TRANSITION = "/api/planning/work-item/transition"
ANSWER = "/api/planning/request/answer"
CHANGE = "/api/planning/request/change"
DECLINE = "/api/planning/request/decline"
EXPIRE = "/api/planning/request/expire"
FIELD = {"id": "answer", "label": "Answer", "type": "text", "required": True, "options": []}


class ReviewHarness(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        environment = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "review.sqlite3")}
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Alpha", key="ALPHA")
        self.conn.commit()
        self.ref = self.done_at_work("Parse the new format")

    def done_at_work(self, title: str) -> str:
        """A task session A holds at work, its one step ticked and its summary written."""

        created = service.create_work_item(
            self.conn, space="ALPHA", title=title, state="ready", acceptance="assignment"
        )
        reference = str(created["reference"])
        self.write(
            A,
            APPLY,
            {
                "id": reference,
                "claim": True,
                "checklist": [{"text": "parse it", "done": True}],
                "summary": {"done": "parsed", "next": "nothing"},
            },
        )
        return reference

    def write(self, identity: calls.Identity, path: str, payload: Mapping[str, object]) -> dict:
        with calls.bind(identity, path):
            answer = api.handle_post(self.conn, path, payload)
            self.conn.commit()
        assert answer is not None
        return answer[1]

    def refused(
        self, identity: calls.Identity, path: str, payload: Mapping[str, object]
    ) -> tuple[int, dict]:
        """The status and error a write is refused with; a write that passes fails the test."""

        with calls.bind(identity, path):
            try:
                api.handle_post(self.conn, path, payload)
            except (model.PlanningError, api.PlanningHttpError) as error:
                self.conn.rollback()
                status, body = api.error_response(error)
                return status, body["error"]
        self.conn.rollback()
        raise AssertionError(f"{path} passed: {payload}")

    def move(self, identity: calls.Identity, state: str, reference: str = "", **fields: object):
        return self.write(
            identity,
            APPLY,
            {"id": reference or self.ref, "transition": {"state": state, **fields}},
        )

    def to_review(self, reference: str = "") -> str:
        answer = self.move(A, "review", reference, to_check=TO_CHECK)
        return str(answer["applied"]["transition"]["review_request_id"])

    def item(self, reference: str = "") -> dict:
        return service.get_work_item(self.conn, reference or self.ref)

    def state(self, reference: str = "") -> str:
        return str(self.item(reference)["state"]["key"])

    def questions(self, reference: str = "") -> dict[str, int]:
        return requests.question_counts(self.conn, str(self.item(reference)["work_item_id"]))

    def request(self, request_id: str) -> dict:
        return requests.get(self.conn, request_id)

    def answer(self, request_id: str, **fields: object) -> dict:
        """The body of an answer, a decline or a withdrawal, at the request's revision."""

        return {
            "id": request_id,
            "expected_revision": self.request(request_id)["revision"],
            **fields,
        }

    def tool(self, agent: calls.Identity, name: str) -> dict:
        """What a tool on the item answers an agent."""

        found = mcp_surface.run_tool_call(
            self.conn, name, {"id": self.ref}, meta={"sessionId": agent.session_id}
        )
        self.conn.commit()
        assert isinstance(found, dict)
        return found

    def card(self, reader: calls.Identity) -> dict:
        return self.tool(reader, "get_work_item")

    def started_at(self, reference: str = "") -> str | None:
        row = self.conn.execute(
            "SELECT started_at FROM work_items WHERE work_item_id = ?",
            (self.item(reference)["work_item_id"],),
        ).fetchone()
        return None if row[0] is None else str(row[0])

    def last_move(self, reference: str = "") -> tuple[str, str]:
        row = self.conn.execute(
            "SELECT detail, author FROM work_item_events WHERE work_item_id = ?"
            " AND action = 'transitioned' ORDER BY id DESC LIMIT 1",
            (self.item(reference)["work_item_id"],),
        ).fetchone()
        return str(row[0]), str(row[1])


class ConfirmedTransitionTests(ReviewHarness):
    def test_a_forced_takeover_is_only_for_the_holder_seen_before_asking(self) -> None:
        claim = "/api/planning/work-item/claim"
        asked = self.item()
        takeover = {"id": self.ref, "force": True}
        self.write(B, claim, takeover)
        current = self.item()
        self.assertNotEqual(asked["claim_ref"], current["claim_ref"])
        _, refusal = self.refused(
            PERSON, claim, {**takeover, "expected_revision": asked["revision"]}
        )
        self.assertEqual("revision_conflict", refusal["code"])
        self.assertEqual(current["claim_ref"], self.item()["claim_ref"])

    def test_a_forced_tick_cannot_take_a_step_from_its_next_holder(self) -> None:
        claim = "/api/planning/work-item/checklist/claim"
        tick = "/api/planning/work-item/checklist/tick"
        self.write(
            A, APPLY, {"id": self.ref, "checklist": [{"text": "parse it"}, {"text": "read it"}]}
        )
        step = {"id": self.ref, "item_id": self.item()["checklist"][1]["id"]}
        self.write(A, claim, step)
        asked = self.item()
        self.write(B, claim, {**step, "force": True})
        current = self.item()["checklist"][1]
        self.assertNotEqual(asked["checklist"][1]["claimed_by"], current["claimed_by"])
        _, refusal = self.refused(
            PERSON, tick, {**step, "expected_revision": asked["revision"], "force": True}
        )
        self.assertEqual("revision_conflict", refusal["code"])
        self.assertEqual(current, self.item()["checklist"][1])

    def test_an_override_does_not_cover_a_new_rule_at_the_same_revision(self) -> None:
        self.write(
            A, APPLY, {"id": self.ref, "checklist": [{"text": "parse it"}, {"text": "finish it"}]}
        )
        move = {"id": self.ref, "state": "done", "expected_revision": self.item()["revision"]}
        status, first = self.refused(PERSON, TRANSITION, move)
        self.assertEqual((409, "workflow_guard"), (status, first["code"]))
        self.assertIn("[checklist]", first["message"])
        self.assertNotIn("[transition]", first["message"])

        self.conn.execute(
            "DELETE FROM workflow_transitions WHERE to_state_id IN"
            " (SELECT state_id FROM workflow_states WHERE category = 'completed')"
        )
        self.conn.commit()
        force = {**move, "force": True, "expected_refusal": first["message"]}
        status, second = self.refused(PERSON, TRANSITION, force)
        self.assertEqual((409, "workflow_guard"), (status, second["code"]))
        self.assertIn("[transition]", second["message"])
        self.assertEqual("dev", self.state())
        self.assertEqual(move["expected_revision"], self.item()["revision"])

        self.write(PERSON, TRANSITION, {**force, "expected_refusal": second["message"]})
        self.assertEqual("done", self.state())


class EnteringReviewTests(ReviewHarness):
    def test_review_without_to_check_is_refused_and_force_does_not_carry_it(self) -> None:
        # Refused without to_check; then in review, released, asked, no launch.
        for force in (False, True):
            status, error = self.refused(
                A, APPLY, {"id": self.ref, "transition": {"state": "review", "force": force}}
            )
            self.assertEqual((409, "workflow_guard"), (status, error["code"]))
            self.assertIn("[review_question]", error["message"])
            self.assertEqual("dev", self.state())

        answer = self.move(A, "review", to_check=TO_CHECK)

        moved = answer["applied"]["transition"]
        self.assertEqual("review", moved["state"])
        self.assertIn(SESSION_A, moved["released"], "entering review ends the claim")
        self.assertEqual("", self.item()["claim_ref"])
        asked = self.request(moved["review_request_id"])
        self.assertEqual(
            ("question", "review", TO_CHECK, "pending", None),
            (
                asked["kind"],
                asked["purpose"],
                asked["prompt"],
                asked["status"],
                asked["execution_id"],
            ),
        )
        self.assertEqual(
            ["accept", "return"], [option["id"] for option in asked["fields"][0]["options"]]
        )
        self.assertEqual(1, self.questions()["open"])

    def test_review_asks_what_a_completed_close_asks(self) -> None:
        # An open step, no summary, a step its lapsed holder ticked.
        open_step = self.done_at_work("With a step left")
        self.write(
            A,
            APPLY,
            {"id": open_step, "checklist": [{"text": "parse it", "done": True}, "test it"]},
        )
        no_summary = service.create_work_item(
            self.conn, space="ALPHA", title="Unsummed", state="ready", acceptance="assignment"
        )["reference"]
        self.write(A, APPLY, {"id": no_summary, "claim": True})
        lapsed = self.done_at_work("Ticked by a lapsed holder")
        steps = self.item(lapsed)["checklist"]
        steps[0][model.PREVIOUS_HOLDER] = True
        self.conn.execute(
            "UPDATE work_items SET checklist = ? WHERE work_item_id = ?",
            (model.dumps(steps), self.item(lapsed)["work_item_id"]),
        )
        self.conn.commit()

        for reference, guard in (
            (open_step, "[checklist]"),
            (no_summary, "[summary]"),
            (lapsed, "[previous_holder]"),
        ):
            status, error = self.refused(
                A,
                APPLY,
                {"id": reference, "transition": {"state": "review", "to_check": TO_CHECK}},
            )
            self.assertEqual(409, status, reference)
            self.assertIn(guard, error["message"], reference)
            self.assertEqual("dev", self.state(reference))
            self.assertEqual(0, self.questions(reference)["count"], "nothing asked")

    def test_to_check_with_a_move_that_does_not_enter_review_is_refused(self) -> None:
        status, error = self.refused(
            A, APPLY, {"id": self.ref, "transition": {"state": "done", "to_check": TO_CHECK}}
        )
        self.assertEqual(400, status)
        self.assertIn("to_check goes with a move into review", error["message"])
        self.assertEqual("dev", self.state())

    def test_a_person_moving_work_into_review_is_refused(self) -> None:
        # The board's drop into review sends no question.
        for force in (False, True):
            status, error = self.refused(
                PERSON, TRANSITION, {"id": self.ref, "state": "review", "force": force}
            )
            self.assertEqual(409, status)
            self.assertIn("[review_question]", error["message"])
        self.assertEqual("dev", self.state())


class TheOwnersAnswerTests(ReviewHarness):
    def test_accept_completes_the_work_as_the_owner(self) -> None:
        asked = self.to_review()
        answered = self.write(PERSON, ANSWER, self.answer(asked, answers={"answer": "accept"}))
        self.assertEqual(("answered", "completed"), (answered["status"], answered["carried_out"]))
        self.assertEqual("done", self.state())
        self.assertEqual(("done", "user"), self.last_move())

    def test_return_puts_the_work_back_in_ready_started_with_the_note_as_its_reason(self) -> None:
        started = self.started_at()
        asked = self.to_review()
        answered = self.write(
            PERSON,
            ANSWER,
            self.answer(asked, answers={"answer": "return"}, note="The third case fails"),
        )
        self.assertEqual("ready", answered["carried_out"])
        self.assertEqual("ready", self.state())
        self.assertIsNotNone(started)
        self.assertEqual(started, self.started_at(), "it stays started")
        self.assertEqual(("ready: The third case fails", "user"), self.last_move())

    def test_a_return_without_what_to_fix_is_refused_and_writes_nothing(self) -> None:
        asked = self.to_review()
        for note in (None, "", " \n "):
            with self.subTest(note=note):
                body = self.answer(asked, answers={"answer": "return"}, note=note)
                status, error = self.refused(PERSON, ANSWER, body)
                self.assertEqual(400, status)
                self.assertIn("what to fix", error["message"])
                self.assertEqual("pending", self.request(asked)["status"])
                self.assertEqual("review", self.state())

    def test_the_reason_of_a_return_reaches_the_agent_that_reads_or_takes_the_work(self) -> None:
        reason = "The third case fails"
        asked = self.to_review()
        self.assertNotIn("returned_from_review", self.card(B))
        self.write(PERSON, ANSWER, self.answer(asked, answers={"answer": "return"}, note=reason))
        returned = self.card(B)["returned_from_review"]
        self.assertEqual((asked, reason), (returned["request_id"], returned["reason"]))
        self.assertNotIn("line_remarks", returned)
        taken = self.tool(B, "claim_work_item")
        self.assertIn(reason, " ".join(entry["text"] for entry in taken["from_person"]))
        self.assertEqual(reason, self.card(A)["returned_from_review"]["reason"], "still at work")

        # Sent to review again, it is the next answer that counts.
        again = str(
            self.move(B, "review", to_check=TO_CHECK)["applied"]["transition"]["review_request_id"]
        )
        self.assertNotIn("returned_from_review", self.card(A))
        remark = {
            "project": "demo",
            "commit": "a" * 40,
            "base": "",
            "path": "parser.py",
            "side": "new",
            "start": 2,
            "end": 2,
            "comment": "Name the case",
        }
        block = "~~~valkama-review-v1\n" + json.dumps([remark]) + "\n~~~"
        self.write(PERSON, ANSWER, self.answer(again, answers={"answer": "return"}, note=block))
        by_line = self.card(A)["returned_from_review"]
        self.assertEqual(
            ("", 1, again), (by_line["reason"], by_line["line_remarks"], by_line["request_id"])
        )

    def test_line_remarks_share_one_answer_without_mentions_or_code_in_the_alert(self) -> None:
        from server.planning import person_events

        asked = self.to_review()
        anchor = {
            "project": "demo",
            "commit": "a" * 40,
            "base": "b" * 40,
            "path": "@owner.py",
            "side": "new",
            "start": 2,
            "end": 2,
        }
        notes = [
            {**anchor, "comment": "Review @person"},
            {**anchor, "comment": "Check the guard", "quote": "sensitive_value = 7"},
        ]
        note = "Please correct both lines\n\n~~~valkama-review-v1\n" + json.dumps(notes) + "\n~~~"
        body = self.answer(asked, answers={"answer": "return"}, note=note)
        self.write(PERSON, ANSWER, body)
        self.refused(PERSON, ANSWER, body)
        self.assertEqual(self.request(asked)["note"], note)
        self.assertEqual(self.last_move(), ("ready: Please correct both lines", "user"))
        events = dict(
            self.conn.execute(
                "SELECT action,count(*) FROM work_item_events WHERE work_item_id=? GROUP BY action",
                (self.item()["work_item_id"],),
            )
        )
        self.assertEqual(events["request_answered"], 1)
        self.assertNotIn("mentioned", events)
        text = person_events._request_entry(
            self.conn, "question_answered", "", "request_answered", asked
        )
        self.assertIn("Please correct both lines", text["text"])
        self.assertNotIn("sensitive_value", text["text"])
        self.assertNotIn("@person", text["text"])

    def test_a_guard_the_accepting_move_meets_refuses_the_answer(self) -> None:
        asked = self.to_review()
        # A step added in review is open, so the move to completed is refused.
        self.write(
            PERSON,
            "/api/planning/work-item/checklist",
            {"id": self.ref, "items": [{"text": "parse it", "done": True}, "and document it"]},
        )
        status, error = self.refused(
            PERSON, ANSWER, self.answer(asked, answers={"answer": "accept"})
        )
        self.assertEqual(409, status)
        self.assertIn("[checklist]", error["message"])
        self.assertEqual("pending", self.request(asked)["status"], "the answer is not written")
        self.assertEqual("review", self.state())

    def test_an_own_variant_carries_nothing_out_and_is_refused(self) -> None:
        asked = self.to_review()
        status, error = self.refused(
            PERSON, ANSWER, self.answer(asked, answers={}, own={"answer": "Half of it"})
        )
        self.assertEqual(400, status)
        self.assertIn("[purpose]", error["message"])
        self.assertEqual("pending", self.request(asked)["status"])

    def test_the_answer_is_never_declined_or_changed(self) -> None:
        asked = self.to_review()
        status, error = self.refused(PERSON, DECLINE, self.answer(asked))
        self.assertEqual(400, status)
        self.assertIn("[purpose]", error["message"])
        self.write(PERSON, ANSWER, self.answer(asked, answers={"answer": "return"}, note="Redo"))
        status, error = self.refused(
            PERSON, CHANGE, self.answer(asked, answers={"answer": "accept"})
        )
        self.assertEqual(400, status)
        self.assertIn("[purpose]", error["message"])
        self.assertEqual("ready", self.state())


class WhoAnswersTests(ReviewHarness):
    """The agents are refused, the person's answer is carried out."""

    def test_no_agent_answers_the_question_of_review(self) -> None:
        asked = self.to_review()
        for identity in (A, B):
            with self.assertRaises(model.OwnerOnlyError) as refusal:
                mcp_surface.run_tool_call(
                    self.conn,
                    "answer_work_item_request",
                    self.answer(asked, answers={"answer": "accept"}),
                    meta={"sessionId": identity.session_id},
                )
            self.conn.rollback()
            self.assertEqual(
                (403, "owner_only"), self._code(refusal.exception), "its code reaches the agent"
            )
        self.assertEqual("pending", self.request(asked)["status"])
        self.assertEqual("review", self.state())

    def test_only_the_session_that_asked_withdraws_it(self) -> None:
        asked = self.to_review()
        for identity in (B, PERSON):
            status, error = self.refused(identity, EXPIRE, self.answer(asked))
            self.assertEqual((403, "not_asker"), (status, error["code"]))
        self.assertEqual("pending", self.request(asked)["status"])
        self.assertEqual("review", self.state())

        # The asker withdraws it, and the work goes back to ready, started.
        started = self.started_at()
        withdrawn = self.write(A, EXPIRE, self.answer(asked))
        self.assertEqual(
            ("expired", "withdrawn", "ready"),
            (withdrawn["status"], withdrawn["expired_reason"], withdrawn["carried_out"]),
        )
        self.assertEqual("ready", self.state())
        self.assertEqual(started, self.started_at())

    def test_the_persons_answer_is_carried_out(self) -> None:
        asked = self.to_review()
        self.write(PERSON, ANSWER, self.answer(asked, answers={"answer": "accept"}))
        self.assertEqual("done", self.state())
        self.assertEqual("answered", self.request(asked)["status"])

    @staticmethod
    def _code(error: Exception) -> tuple[int, str]:
        status, body = api.error_response(error)
        return status, str(body["error"]["code"])


class LeavingReviewTests(ReviewHarness):
    def test_an_agent_takes_nothing_out_of_review_but_a_cancel(self) -> None:
        asked = self.to_review()
        for state in ("ready", "done"):
            for force in (False, True):
                status, error = self.refused(
                    A, APPLY, {"id": self.ref, "transition": {"state": state, "force": force}}
                )
                self.assertEqual(409, status, state)
                self.assertIn("[question]", error["message"], state)
        self.assertEqual("review", self.state())

        self.move(A, "cancelled")
        self.assertEqual("cancelled", self.state())
        ended = self.request(asked)
        self.assertEqual(("expired", "item_cancelled"), (ended["status"], ended["expired_reason"]))

    def test_a_person_completing_the_work_ends_the_question(self) -> None:
        asked = self.to_review()
        self.write(PERSON, TRANSITION, {"id": self.ref, "state": "done"})
        self.assertEqual("done", self.state())
        ended = self.request(asked)
        self.assertEqual(("expired", "item_completed"), (ended["status"], ended["expired_reason"]))

    def test_a_person_moving_the_work_back_returns_it_with_the_reason(self) -> None:
        reason = "The third case fails"
        for state in ("ready", "triage"):
            with self.subTest(state=state):
                self.ref = self.done_at_work(f"Back to {state}")
                asked = self.to_review()
                body = {"id": self.ref, "state": state, "reason": reason}
                self.write(PERSON, TRANSITION, body)
                self.assertEqual((f"{state}: {reason}", "user"), self.last_move())
                answered = self.request(asked)
                self.assertEqual(
                    ("answered", {"answer": "return"}, reason),
                    (answered["status"], answered["answers"], answered["note"]),
                )
                returned = self.card(A)["returned_from_review"]
                self.assertEqual((asked, reason), (returned["request_id"], returned["reason"]))

    def test_a_person_moving_the_work_back_without_a_reason_is_refused(self) -> None:
        asked = self.to_review()
        for fields in ({}, {"reason": " \n "}, {"force": True}):
            with self.subTest(fields=fields):
                body = {"id": self.ref, "state": "ready", **fields}
                status, error = self.refused(PERSON, TRANSITION, body)
                self.assertEqual(400, status)
                self.assertIn("what to fix", error["message"])
        self.assertEqual("review", self.state())
        self.assertEqual("pending", self.request(asked)["status"])

    def test_a_person_moving_the_work_back_sends_the_remarks_on_lines(self) -> None:
        remark = {
            "project": "demo",
            "commit": "a" * 40,
            "base": "",
            "path": "parser.py",
            "side": "new",
            "start": 2,
            "end": 2,
            "comment": "Name the case",
        }
        block = "~~~valkama-review-v1\n" + json.dumps([remark]) + "\n~~~"
        for words in ("The third case fails", ""):
            with self.subTest(words=words):
                self.ref = self.done_at_work(f"Back with remarks {words}")
                asked = self.to_review()
                note = f"{words}\n\n{block}" if words else block
                self.write(PERSON, TRANSITION, {"id": self.ref, "state": "ready", "reason": note})
                self.assertEqual(note, self.request(asked)["note"], "the answer keeps them whole")
                self.assertEqual(
                    f"ready: {words}" if words else "ready", self.last_move()[0], "words alone"
                )
                returned = self.card(A)["returned_from_review"]
                self.assertEqual((words, 1), (returned["reason"], returned["line_remarks"]))

        self.ref = self.done_at_work("Not a return")
        asked = self.to_review()
        body = {"id": self.ref, "state": "blocked", "reason": f"The vendor is down\n\n{block}"}
        status, error = self.refused(PERSON, TRANSITION, body)
        self.assertEqual(400, status)
        self.assertIn("remarks on lines", error["message"])
        self.assertEqual(("review", "pending"), (self.state(), self.request(asked)["status"]))

    def test_a_refused_move_back_leaves_the_question_waiting(self) -> None:
        asked = self.to_review()
        stale = {"id": self.ref, "state": "ready", "reason": "Fix it", "expected_revision": 1}
        self.assertEqual(409, self.refused(PERSON, TRANSITION, stale)[0])
        self.assertEqual("pending", self.request(asked)["status"])

    def test_a_person_holding_the_work_withdraws_the_question(self) -> None:
        asked = self.to_review()
        body = {"id": self.ref, "state": "blocked", "reason": "The vendor is down"}
        self.write(PERSON, TRANSITION, body)
        ended = self.request(asked)
        self.assertEqual(("expired", "withdrawn"), (ended["status"], ended["expired_reason"]))

    def test_review_to_review_keeps_its_question(self) -> None:
        asked = self.to_review()
        self.move(A, "review")
        self.assertEqual("pending", self.request(asked)["status"])
        self.assertEqual(1, self.questions()["count"], "and asks no second one")

    def test_work_in_review_with_no_question_is_moved_out_as_before(self) -> None:
        # Work that stood in review before it took a question has none to wait for.
        self.conn.execute(
            "UPDATE work_items SET state_id = (SELECT state_id FROM workflow_states s"
            " WHERE s.workflow_id = work_items.workflow_id AND s.key = 'review'),"
            " claim_ref = '' WHERE work_item_id = ?",
            (self.item()["work_item_id"],),
        )
        self.conn.commit()
        self.move(A, "ready")
        self.assertEqual("ready", self.state())


class TheQuestionGuardTests(ReviewHarness):
    """An open question to the owner holds an agent's close, never a person's."""

    def ask_owner(self, reference: str = "") -> str:
        asked = self.write(
            A,
            "/api/planning/work-item/request",
            {
                "id": reference or self.ref,
                "kind": "question",
                "prompt": "Which?",
                "fields": [FIELD],
            },
        )
        return str(asked["request_id"])

    def test_an_agent_does_not_complete_over_the_owners_question(self) -> None:
        # The agent's refusal.
        self.ask_owner()
        for force in (False, True):
            status, error = self.refused(
                A, APPLY, {"id": self.ref, "transition": {"state": "done", "force": force}}
            )
            self.assertEqual((409, "workflow_guard"), (status, error["code"]))
            self.assertIn("[question]", error["message"])
        self.assertEqual("dev", self.state())

    def test_a_person_completes_over_it_and_ends_it(self) -> None:
        asked = self.ask_owner()
        self.write(PERSON, TRANSITION, {"id": self.ref, "state": "done"})
        self.assertEqual("done", self.state())
        self.assertEqual("item_completed", self.request(asked)["expired_reason"])

    def test_the_agent_may_still_cancel(self) -> None:
        asked = self.ask_owner()
        self.move(A, "cancelled")
        self.assertEqual("item_cancelled", self.request(asked)["expired_reason"])

    def test_withdrawing_its_own_question_lets_the_agent_complete(self) -> None:
        asked = self.ask_owner()
        self.write(A, EXPIRE, self.answer(asked))
        self.move(A, "done")
        self.assertEqual("done", self.state())

    def test_a_question_asked_of_a_session_holds_nothing(self) -> None:
        self.conn.execute("INSERT INTO sessions(id, client) VALUES(?, 'codex')", (SESSION_B,))
        self.conn.commit()
        self.write(
            A,
            "/api/planning/work-item/request",
            {
                "id": self.ref,
                "kind": "question",
                "prompt": "Agree?",
                "fields": [FIELD],
                "addressees": [SESSION_B],
            },
        )
        self.move(A, "done")
        self.assertEqual("done", self.state())

    def test_the_confirmation_question_does_not_hold_its_goals_completion(self) -> None:
        goal = service.create_work_item(
            self.conn,
            space="ALPHA",
            title="The goal",
            kind="goal",
            state="ready",
            acceptance="assignment",
        )["reference"]
        self.write(
            A,
            APPLY,
            {
                "id": goal,
                "checklist": [{"text": "it holds", "done": True}],
                "summary": {"done": "all of it", "next": "nothing"},
            },
        )
        with calls.bind(calls.valkama(), "test"):
            confirm = questions.ask(
                self.conn,
                str(self.item(goal)["work_item_id"]),
                kind="question",
                prompt="Confirm it",
                fields=[FIELD],
                author="valkama",
                purpose="confirm",
            )
            self.conn.commit()
        self.move(A, "done", goal)
        self.assertEqual("done", self.state(goal))
        self.assertEqual("item_completed", self.request(confirm)["expired_reason"])


class MergingReviewTests(ReviewHarness):
    """A merge folds work in review into another item: only the survivor's own review stands.

    The question of review asks about the work as it stood in its own item. The
    merged item closes, so its question ends withdrawn and moves to the survivor as
    history; an answer to it moves nothing, and only a review the survivor entered
    itself completes or returns the survivor.
    """

    MERGE = "/api/planning/work-item/merge"

    def in_ready(self, title: str) -> str:
        """A task in ready with nothing left open on it, which a completing move would pass."""

        reference = str(
            service.create_work_item(
                self.conn, space="ALPHA", title=title, state="ready", acceptance="assignment"
            )["reference"]
        )
        self.write(A, APPLY, {"id": reference, "summary": {"done": "planned", "next": "the work"}})
        return reference

    def merge(self, survivor: str, *merged: str) -> dict:
        return self.write(A, self.MERGE, {"id": survivor, "items": list(merged)})

    def pending_review(self, reference: str) -> list[str]:
        return [
            str(row[0])
            for row in self.conn.execute(
                "SELECT request_id FROM work_item_requests WHERE work_item_id = ?"
                " AND purpose = 'review' AND status = 'pending' ORDER BY created_at, request_id",
                (self.item(reference)["work_item_id"],),
            )
        ]

    def assert_withdrawn_on(self, request_id: str, reference: str) -> None:
        ended = self.request(request_id)
        self.assertEqual(
            ("expired", "withdrawn", self.item(reference)["work_item_id"]),
            (ended["status"], ended["expired_reason"], ended["work_item_id"]),
            "it ends withdrawn and stays in the survivor's history",
        )

    def test_a_merge_into_work_in_ready_leaves_no_review_to_answer(self) -> None:
        theirs = self.to_review()
        survivor = self.in_ready("The same change")

        merged = self.merge(survivor, self.ref)

        # The owner's accept finds nothing to answer and leaves the survivor in ready.
        status, error = self.refused(
            PERSON, ANSWER, self.answer(theirs, answers={"answer": "accept"})
        )
        self.assertEqual(409, status)
        self.assertIn("no longer pending", error["message"])
        self.assertEqual("ready", self.state(survivor))
        self.assert_withdrawn_on(theirs, survivor)
        self.assertEqual([], self.pending_review(survivor))
        self.assertEqual(0, self.questions(survivor)["open"])
        self.assertIn(f"{self.ref}'s review question ended withdrawn", " ".join(merged["warnings"]))

    def left_on(self, request_id: str, reference: str) -> None:
        """Re-point a pending question to another item, as a merge by an earlier build did:
        the row moves and its `request_created` stays on the item that asked it."""

        self.conn.execute(
            "UPDATE work_item_requests SET work_item_id = ? WHERE request_id = ?",
            (self.item(reference)["work_item_id"], request_id),
        )
        self.conn.commit()

    def assert_moved_nothing(self, answered: dict) -> None:
        self.assertNotIn("carried_out", answered)
        self.assertEqual(1, len(answered["warnings"]), answered.get("warnings"))
        self.assertIn("this review question no longer applies", answered["warnings"][0])

    def test_a_merge_of_two_reviews_asks_one_question_for_both(self) -> None:
        theirs = self.to_review()
        survivor = self.done_at_work("The same change")
        own = self.move(A, "review", survivor, to_check=OWN_CHECK)["applied"]["transition"][
            "review_request_id"
        ]

        merged = self.merge(survivor, self.ref)

        # Both earlier questions stay, ended, as the survivor's history.
        self.assert_withdrawn_on(theirs, survivor)
        self.assert_withdrawn_on(own, survivor)
        (asked,) = self.pending_review(survivor)
        self.assertNotIn(asked, (theirs, own))
        self.assertEqual(1, self.questions(survivor)["open"], "one confirmation is offered")
        self.assertEqual(
            f"{survivor}:\n{OWN_CHECK}\n\n{self.ref}:\n{TO_CHECK}", self.request(asked)["prompt"]
        )
        self.assertEqual("review", self.state(survivor))
        warned = " ".join(merged["warnings"])
        self.assertIn(f"{self.ref}'s review question ended withdrawn", warned)
        self.assertIn(f"{survivor} asks one new review question", warned)
        for ended in (theirs, own):
            status, error = self.refused(
                PERSON, ANSWER, self.answer(ended, answers={"answer": "accept"})
            )
            self.assertEqual(409, status)
            self.assertIn("no longer pending", error["message"])
        self.assertEqual("review", self.state(survivor))
        # The one question asked for the merged work decides it.
        answered = self.write(PERSON, ANSWER, self.answer(asked, answers={"answer": "accept"}))
        self.assertEqual("completed", answered["carried_out"])
        self.assertEqual("done", self.state(survivor))

    def test_a_merge_takes_checks_up_to_what_one_question_holds(self) -> None:
        # The joined to_check is each item's reference, a colon and a line break, then its
        # to_check, the items apart by a blank line: sized here to the limit and one past it.
        for over in (0, 1):
            with self.subTest(over=over):
                theirs = self.done_at_work(f"Theirs {over}")
                survivor = self.done_at_work(f"Survivor {over}")
                frame = len(f"{survivor}:\n") + len("\n\n") + len(f"{theirs}:\n")
                room = service.TO_CHECK_LIMIT - frame + over
                self.move(A, "review", theirs, to_check="x" * (room // 2))
                own = self.move(A, "review", survivor, to_check="y" * (room - room // 2))
                own_id = own["applied"]["transition"]["review_request_id"]
                if over:
                    status, error = self.refused(A, self.MERGE, {"id": survivor, "items": [theirs]})
                    self.assertEqual(400, status)
                    self.assertIn("holds at most", error["message"])
                    self.assertEqual([own_id], self.pending_review(survivor), "nothing written")
                    self.assertEqual("review", self.state(theirs))
                else:
                    self.merge(survivor, theirs)
                    (asked,) = self.pending_review(survivor)
                    prompt = self.request(asked)["prompt"]
                    self.assertEqual(service.TO_CHECK_LIMIT, len(prompt))

    def test_a_merge_of_work_out_of_review_keeps_the_survivors_question(self) -> None:
        survivor = self.done_at_work("The same change")
        own = self.move(A, "review", survivor, to_check=OWN_CHECK)["applied"]["transition"][
            "review_request_id"
        ]
        planned = self.in_ready("Planned beside it")

        merged = self.merge(survivor, planned)

        # Nothing in review joined it, so the question the owner has stands as it was asked.
        self.assertEqual([own], self.pending_review(survivor))
        self.assertEqual(OWN_CHECK, self.request(own)["prompt"])
        self.assertNotIn("asks one new review question", " ".join(merged.get("warnings", [])))

    def test_each_merged_items_warning_says_where_its_check_went(self) -> None:
        survivor = self.done_at_work("The same change")
        self.move(A, "review", survivor, to_check=OWN_CHECK)
        self.to_review()
        # Work in ready carrying a question an earlier merge left on it.
        planned = self.in_ready("Planned beside it")
        elsewhere = self.done_at_work("Reviewed elsewhere")
        self.left_on(self.to_review(elsewhere), planned)

        merged = self.merge(survivor, self.ref, planned)

        (asked,) = self.pending_review(survivor)
        self.assertNotIn(planned, self.request(asked)["prompt"])
        warned = merged["warnings"]
        self.assertIn(
            f"{self.ref}'s review question ended withdrawn: its to_check stands in"
            f" {survivor}'s new review question",
            warned,
        )
        self.assertIn(
            f"{planned}'s review question ended withdrawn: {survivor}'s own review is the one"
            " the owner answers for the merged work",
            warned,
        )

    def test_a_review_question_left_on_work_out_of_review_moves_nothing(self) -> None:
        # The state an earlier merge left: a pending review question on work in ready.
        for given in ({"answers": {"answer": "accept"}}, None):
            with self.subTest(given=given):
                reference = self.done_at_work(f"Reviewed {given is None}")
                asked = self.to_review(reference)
                survivor = self.in_ready(f"Kept {given is None}")
                self.left_on(asked, survivor)
                if given is None:
                    ended = self.write(A, EXPIRE, self.answer(asked))
                    self.assertEqual(
                        ("expired", "withdrawn"), (ended["status"], ended["expired_reason"])
                    )
                else:
                    ended = self.write(PERSON, ANSWER, self.answer(asked, **given))
                    self.assertEqual("answered", ended["status"])
                self.assert_moved_nothing(ended)
                self.assertEqual("ready", self.state(survivor))

    def test_a_survivor_left_a_question_answers_only_the_one_it_asks_entering_review(
        self,
    ) -> None:
        old = self.to_review()
        survivor = self.in_ready("Kept")
        self.left_on(old, survivor)

        self.write(A, APPLY, {"id": survivor, "claim": True})
        asked = self.move(A, "review", survivor, to_check=OWN_CHECK)["applied"]["transition"][
            "review_request_id"
        ]

        # Entering review ended the question left on it, which now moves nothing.
        self.assertEqual([asked], self.pending_review(survivor))
        self.assert_withdrawn_on(old, survivor)
        status, error = self.refused(PERSON, ANSWER, self.answer(old, answers={"answer": "accept"}))
        self.assertEqual(409, status)
        self.assertIn("no longer pending", error["message"])
        self.assertEqual("review", self.state(survivor))
        answered = self.write(PERSON, ANSWER, self.answer(asked, answers={"answer": "accept"}))
        self.assertEqual("completed", answered["carried_out"])
        self.assertEqual("done", self.state(survivor))

    def test_a_survivor_in_review_left_two_questions_answers_only_its_own(self) -> None:
        survivor = self.done_at_work("The same change")
        own = self.move(A, "review", survivor, to_check=OWN_CHECK)["applied"]["transition"][
            "review_request_id"
        ]
        # Asked after the survivor's own, so the newer question is the one left on it.
        theirs = self.to_review()
        self.left_on(theirs, survivor)
        self.assertEqual({own, theirs}, set(self.pending_review(survivor)))

        answered = self.write(PERSON, ANSWER, self.answer(theirs, answers={"answer": "accept"}))

        self.assertEqual("answered", answered["status"])
        self.assert_moved_nothing(answered)
        self.assertEqual("review", self.state(survivor))
        answered = self.write(PERSON, ANSWER, self.answer(own, answers={"answer": "accept"}))
        self.assertEqual("completed", answered["carried_out"])
        self.assertEqual("done", self.state(survivor))


if __name__ == "__main__":
    unittest.main()
