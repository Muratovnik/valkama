"""Writes that wait for the owner: how one is asked, read, answered, and how it ends.

The expectations come from the contract of a waiting action: one open per item and
point, the same one sent again answering the same wait and another refused with
`[participation]`; the asking agent's session following the item and Valkama's asking
making no follower; the `action` of the question read whole and its point in the
compact form; an answer ending the action before its write is made, an action that no
longer applies dropped with the answer standing; and a merge, a close or a delete of
its item taking it. The cancel list a question shows is held to the one a cancel's
own refusal hands over, not to the module that builds both.
"""

from __future__ import annotations

import functools
import json
import os
import sqlite3
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from unittest import mock

from server import store
from server.planning import (
    api,
    calls,
    closing,
    commits,
    decisions,
    leases,
    model,
    participation,
    pending,
    person_events,
    proposals,
    questions,
    read_model,
    request_model,
    requests,
    service,
    sweep,
    tools,
)
from server.planning import store as planning_store
from tests.web_lists import WEB_API, web_list

AGENT = calls.Identity(calls.CONFIRMED, calls.CLAUDE_PAIR, session_id="session-a")
#: A subagent of the same session: what it asks, the session's conversation follows.
SUBAGENT = calls.Identity(
    calls.CONFIRMED, calls.CLAUDE_PAIR, session_id="session-a", agent_id="worker-a"
)
OTHER = calls.Identity(calls.CONFIRMED, calls.CLAUDE_PAIR, session_id="session-b")
#: How the question names the agent that asked: as a holder is named.
ASKER = "claude (session session-a)"
FIELDS = [
    {
        "id": "answer",
        "label": "Answer",
        "type": "choice",
        "required": True,
        "options": [{"id": "do", "label": "Do it"}, {"id": "drop", "label": "Drop it"}],
    }
]
GOAL = pending.Proposal("accept", {"basis": "owner"}, "accept the goal", reason="the plan needs it")


class Harness(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": path})
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Alpha", key="ALPHA")
        self.conn.commit()

    # -- writes ---------------------------------------------------------------------

    def filed(
        self,
        title: str,
        *,
        kind: str = "task",
        parent: str | None = None,
        by: calls.Identity = AGENT,
    ) -> str:
        """An item filed by `by`: an agent's lies in triage, the owner's is accepted.

        An agent's goal with no parent is filed outside any call, so it lies in triage
        with nothing asked about it, for the action a test asks on it: in a call, the
        goal an agent proposes meets the owner's setting (`ProposedGoalTests`).
        """

        create = functools.partial(
            service.create_work_item,
            self.conn,
            space="ALPHA",
            title=title,
            kind=kind,
            parent=parent,
        )
        if kind == "goal" and parent is None and by.source not in (calls.BROWSER, calls.VALKAMA):
            created = create()
        else:
            with calls.bind(by, "create_work_item"):
                created = create()
        self.conn.commit()
        return str(created["reference"])

    def ask(
        self,
        reference: str,
        proposal: pending.Proposal = GOAL,
        *,
        point: str = "proposed_goal",
        purpose: str = "goal",
        by: calls.Identity = AGENT,
        tool: str = "create_work_item",
    ) -> pending.Waiting:
        try:
            with calls.bind(by, tool):
                waiting = pending.ask(
                    self.conn,
                    self.item_id(reference),
                    point,
                    proposal,
                    purpose=purpose,
                    prompt="Take it on?",
                    fields=request_model.fields(FIELDS),
                    author="claude",
                )
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        return waiting

    def answer(
        self, question: str, choice: str, by: calls.Identity | None = None, **more: object
    ) -> dict:
        row = self.request(question)
        try:
            with calls.bind(by or calls.browser(), "/api/planning/request/resolve"):
                record = requests.resolve(
                    self.conn,
                    question,
                    status="answered",
                    expected_revision=int(row["revision"]),
                    answers={"answer": choice, **more},
                    author="user",
                )
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        return record

    def withdraw(self, question: str, by: calls.Identity = AGENT) -> dict:
        row = self.request(question)
        try:
            with calls.bind(by, "expire_work_item_request"):
                record = requests.resolve(
                    self.conn,
                    question,
                    status="expired",
                    expected_revision=int(row["revision"]),
                    author="claude",
                )
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        return record

    def person(self, path: str, **payload: object) -> dict:
        with calls.bind(calls.browser(), path):
            answer = api.handle_post(self.conn, path, payload)
        self.conn.commit()
        assert answer is not None
        return answer[1]

    # -- reads ----------------------------------------------------------------------

    def item_id(self, reference: str) -> str:
        return str(service.get_work_item(self.conn, reference)["work_item_id"])

    def row(self, reference: str) -> sqlite3.Row:
        return self.conn.execute(
            "SELECT * FROM work_items WHERE work_item_id = ?", (self.item_id(reference),)
        ).fetchone()

    def request(self, question: str) -> sqlite3.Row:
        return self.conn.execute(
            "SELECT * FROM work_item_requests WHERE request_id = ?", (question,)
        ).fetchone()

    def action(self, identity: str) -> sqlite3.Row:
        return self.conn.execute(
            "SELECT * FROM pending_actions WHERE action_id = ?", (identity,)
        ).fetchone()

    def counts(self) -> tuple[int, int, int, int]:
        return tuple(  # type: ignore[return-value]
            int(self.conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])
            for table in (
                "pending_actions",
                "work_item_requests",
                "work_item_events",
                "work_item_subscriptions",
            )
        )

    def events(self, reference: str, action: str) -> list[str]:
        return [
            str(row[0])
            for row in self.conn.execute(
                "SELECT detail FROM work_item_events WHERE work_item_id = ? AND action = ?"
                " ORDER BY id",
                (self.item_id(reference), action),
            )
        ]

    def followers(self, reference: str) -> list[tuple]:
        return [
            tuple(row)
            for row in self.conn.execute(
                "SELECT session_id, agent_id, follows FROM work_item_subscriptions"
                " WHERE work_item_id = ? ORDER BY session_id, agent_id",
                (self.item_id(reference),),
            )
        ]

    def told_of(self, question: str) -> str:
        """What the notice of the owner's answer says, which an agent's two reads of the
        question say as `decided` when it carries a proposal, and the interface's never."""

        item = str(self.request(question)["work_item_id"])
        [text] = [
            entry["text"]
            for _call, entry in person_events.since_call(self.conn, item, 0)
            if entry["kind"] == "question_answered" and entry["request_id"] == question
        ]
        self.assertNotIn("decided", requests.get(self.conn, question))
        [compact] = [
            entry
            for entry in requests.item_questions(self.conn, item)["items"]
            if entry["id"] == question
        ]
        decided = requests.get(self.conn, question, replies=True).get("decided")
        self.assertEqual(decided, compact.get("decided"))
        self.assertEqual(decided is not None, text.startswith("The owner "), text)
        if decided is not None:
            self.assertTrue(text.startswith(decided), (text, decided))
        return str(text)

    def applies(self, waiting: pending.Waiting) -> str | None:
        return pending.inapplicable(self.conn, pending.get(self.conn, waiting.action))


class AskTests(Harness):
    def test_an_agents_action_waits_on_its_question_and_its_session_follows(self) -> None:
        goal = self.filed("A goal of the agent's own", kind="goal", by=OTHER)
        self.assertEqual([], self.followers(goal))
        waiting = self.ask(goal, by=SUBAGENT)

        question = self.request(waiting.question)
        self.assertEqual(
            {
                "action": waiting.action,
                "point": "proposed_goal",
                "question": waiting.question,
                "what": "accept the goal",
            },
            waiting.answer(),
        )
        self.assertEqual(
            ("goal", waiting.action, None),
            (question["purpose"], question["action_id"], question["addressee"]),
        )
        stored = self.action(waiting.action)
        asked_by = self.conn.execute(
            "SELECT session_id, agent_id FROM execution_events WHERE id = ?",
            (stored["asked_call"],),
        ).fetchone()
        self.assertEqual(("session-a", "worker-a"), tuple(asked_by))
        self.assertEqual(
            ("proposed_goal", None, None), (stored["point"], stored["outcome"], stored["ended_at"])
        )
        # The session's own conversation follows the goal, though its subagent asked.
        self.assertEqual([("session-a", "", 1)], self.followers(goal))
        self.assertEqual(
            ["request_created"],
            [
                str(row[0])
                for row in self.conn.execute(
                    "SELECT action FROM work_item_events WHERE work_item_id = ? AND id >"
                    " (SELECT MAX(id) FROM work_item_events WHERE work_item_id = ? AND action = 'created')",
                    (self.item_id(goal), self.item_id(goal)),
                )
            ],
        )
        self.assertEqual(["triage"], [service.get_work_item(self.conn, goal)["state"]["category"]])

    def test_the_same_action_again_answers_the_same_wait_and_writes_nothing(self) -> None:
        goal = self.filed("Asked twice", kind="goal")
        first = self.ask(goal)
        before = self.counts()
        again = self.ask(goal, pending.Proposal("accept", {"basis": "owner"}, "accept the goal"))
        self.assertEqual(first, again)
        self.assertEqual(before, self.counts())

    def test_another_action_of_the_point_is_refused_and_another_point_waits_beside_it(
        self,
    ) -> None:
        goal = self.filed("One wait a point", kind="goal")
        self.ask(goal)
        before = self.counts()
        with self.assertRaises(model.PlanningError) as refused:
            self.ask(goal, pending.Proposal("accept", {"basis": "assignment"}, "accept it"))
        self.assertEqual(
            "[participation] ALPHA-1 already waits for the owner on proposed_goal:"
            " withdraw that question first",
            str(refused.exception),
        )
        self.assertEqual(
            (400, "invalid_request"),
            (
                api.error_response(refused.exception)[0],
                api.error_response(refused.exception)[1]["error"]["code"],
            ),
        )
        self.assertEqual(before, self.counts())
        beside = self.ask(
            goal,
            pending.Proposal("defer", {"until": "2026-12-01"}, "put it off"),
            point="goal_defer",
        )
        self.assertEqual(2, len(pending.open_on(self.conn, self.item_id(goal))))
        self.assertEqual("goal_defer", beside.point)

    def test_a_question_valkama_asked_subscribes_nobody(self) -> None:
        goal = self.filed("Came back", kind="goal", by=OTHER)
        before = self.followers(goal)
        waiting = self.ask(goal, by=calls.valkama(), tool="deferral-return")
        self.assertEqual(before, self.followers(goal))
        part = requests.get(self.conn, waiting.question)["action"]
        self.assertEqual("Valkama", part["asked_by"])

    def test_the_holder_that_asks_is_not_made_a_follower(self) -> None:
        task = self.filed("Held by its asker")
        with calls.bind(AGENT, "claim_work_item"):
            service.claim_work_item(self.conn, task, author="claude")
        self.conn.commit()
        self.ask(
            task,
            pending.Proposal("transition", {"state": "cancelled"}, f"cancel {task}"),
            point="cancel_outside",
            purpose="cancel",
        )
        self.assertEqual([], self.followers(task))


class ReadTests(Harness):
    def test_the_question_carries_the_action_whole_and_its_point_compact(self) -> None:
        goal = self.filed("Owner's goal", kind="goal", by=calls.browser())
        self.filed("Work under it", parent=goal, by=calls.browser())
        waiting = self.ask(
            goal,
            pending.Proposal(
                "transition",
                {"state": "cancelled"},
                f"cancel {goal}",
                seen=pending.cancel_seen(self.conn, self.row(goal)),
                reason="superseded by another plan",
                proposed={"state": "cancelled"},
            ),
            point="cancel_outside",
            purpose="cancel",
        )
        # The list and token a cancel of the goal is refused with, read apart.
        with self.assertRaises(api.PlanningHttpError) as caught:
            self.person(
                "/api/planning/work-item/apply",
                id=goal,
                summary={"done": "Not needed", "next": "Nothing"},
                transition={"state": "cancelled", "reason": "not needed"},
            )
        self.conn.rollback()
        status, body = api.error_response(caught.exception)
        self.assertEqual((409, "cancel_list"), (status, body["error"]["code"]))
        listed = body["error"]
        record = requests.get(self.conn, waiting.question)
        part = record["action"]
        self.assertEqual(
            {
                "id": waiting.action,
                "point": "cancel_outside",
                "asked_by": ASKER,
                "reason": "superseded by another plan",
                "proposed": {"state": "cancelled"},
                "outcome": None,
                "cancel_list": {
                    "cancels": listed["cancels"],
                    "dependents": listed["dependents"],
                    "list_token": listed["list_token"],
                },
            },
            {name: value for name, value in part.items() if name != "asked_at"},
        )
        self.assertEqual(str(self.action(waiting.action)["created_at"]), part["asked_at"])
        self.assertEqual("cancel", record["purpose"])
        [compact] = requests.item_questions(self.conn, self.item_id(goal))["items"]
        self.assertEqual(
            ({"point": "cancel_outside"}, "cancel"), (compact["action"], compact["purpose"])
        )

    def test_a_question_about_no_action_reads_as_before(self) -> None:
        task = self.filed("Asked plainly")
        with calls.bind(AGENT, "create_work_item_request"):
            record = requests.create(
                self.conn, task, kind="question", prompt="Which road?", fields=FIELDS
            )
        self.conn.commit()
        self.assertNotIn("action", record)
        [compact] = requests.item_questions(self.conn, self.item_id(task))["items"]
        self.assertNotIn("action", compact)


class ProposedChoiceTests(unittest.TestCase):
    def test_the_choice_told_as_approved_is_the_one_that_makes_the_write(self) -> None:
        self.assertEqual(
            {
                point: [
                    choice
                    for choice, outcome in carrier.outcomes.items()
                    if outcome == pending.CARRIED_OUT
                ]
                for point, carrier in requests.CARRIERS.items()
            },
            {point: [choice] for point, choice in proposals.CHOICES.items()},
        )
        for point, carrier in requests.CARRIERS.items():
            for choice in carrier.outcomes:
                with self.subTest(point=point, choice=choice):
                    self.assertIsNotNone(proposals.told(point, {}, None, {"answer": choice}))

    def test_a_move_kept_without_its_state_reads_as_taking_the_task_on(self) -> None:
        self.assertEqual(
            "The owner approved the proposal: take the task on in the goal.",
            proposals.told(
                "task_in_goal", {"kind": "transition", "params": {}}, None, {"answer": "do"}
            ),
        )


class CarryOutTests(Harness):
    def setUp(self) -> None:
        super().setUp()
        self.ran: list[tuple[str, str | None]] = []

        def run(conn, _row, action, answers, _note, _author):  # type: ignore[no-untyped-def]
            # What the write would find: the action already ended.
            self.ran.append((answers["answer"], pending.get(conn, action.id).outcome))

        carriers = mock.patch.dict(
            requests.CARRIERS,
            {
                "proposed_goal": requests.Carrier(
                    {"do": pending.CARRIED_OUT, "drop": pending.DECLINED}, run
                )
            },
        )
        carriers.start()
        self.addCleanup(carriers.stop)
        self.goal = self.filed("Proposed by the agent", kind="goal")

    def ended(self, waiting: pending.Waiting) -> tuple:
        row = self.action(waiting.action)
        return (row["outcome"], row["ended_call"] is not None, row["ended_at"] is not None)

    def test_the_owners_choice_ends_the_action_before_its_write_is_made(self) -> None:
        for choice, outcome in (("do", "carried_out"), ("drop", "declined")):
            with self.subTest(choice=choice):
                goal = self.filed(f"Answered {choice}", kind="goal")
                waiting = self.ask(goal)
                record = self.answer(waiting.question, choice)
                self.assertEqual(outcome, record["carried_out"])
                self.assertEqual((outcome, True, True), self.ended(waiting))
                self.assertEqual((choice, outcome), self.ran[-1])
                self.assertEqual([], pending.open_on(self.conn, self.item_id(goal)))

    def test_an_own_variant_or_a_point_nothing_carries_is_refused_and_nothing_written(
        self,
    ) -> None:
        waiting = self.ask(self.goal)
        before = self.counts()
        with self.assertRaises(model.PlanningError) as refused:
            self.answer(waiting.question, "maybe")
        self.assertEqual("answer answer does not match its field", str(refused.exception))
        self.assertEqual(before, self.counts())
        self.assertEqual((None, False, False), self.ended(waiting))
        # A point a build has no carrier for refuses the answer, writing nothing.
        other = self.ask(self.filed("Nothing carries this point", kind="goal"))
        before = self.counts()
        with (
            mock.patch.dict(requests.CARRIERS, clear=True),
            self.assertRaises(model.PlanningError) as nothing,
        ):
            self.answer(other.question, "do")
        self.assertEqual(before, self.counts())
        self.assertIsNone(self.action(other.action)["outcome"])
        self.assertTrue(
            str(nothing.exception).startswith(
                "[purpose] this build carries out no answer on proposed_goal"
            )
        )
        self.assertEqual("pending", self.request(other.question)["status"])
        self.assertEqual([], self.ran)

    def test_an_action_that_no_longer_applies_is_dropped_and_the_answer_stands(self) -> None:
        # The owner is asked about a task an agent files in the owner's goal, and then puts
        # the goal off: the task still waits, but the goal it was to be taken on in is no
        # longer accepted, so the answer takes nothing on.
        participation.write_set(
            self.conn, read_model.space_identity(self.conn, "ALPHA"), participation.MANUAL
        )
        goal = self.filed("The owner's goal", kind="goal", by=calls.browser())
        with calls.bind(AGENT, "create_work_item"):
            filed = tools.OPS["create_work_item"](
                self.conn, {"space": "ALPHA", "title": "A task in it", "parent": goal}
            )
        self.conn.commit()
        task = str(filed["reference"])
        question = str(filed["waits_for_owner"]["question"])
        [action] = pending.open_on(self.conn, self.item_id(task))
        with mock.patch.object(leases, "utc_now", lambda: NOW):
            self.person("/api/planning/work-item/defer", id=goal, until=UNTIL, reason="later")
        self.assertEqual("pending", self.request(question)["status"])
        record = self.answer(question, "do")
        self.assertEqual("dropped", record["carried_out"])
        self.assertEqual(["the goal is not accepted"], record["warnings"])
        stored = self.request(question)
        self.assertEqual(
            ("answered", {"answer": "do"}), (stored["status"], json.loads(stored["answers_json"]))
        )
        ended = self.action(action.id)
        self.assertEqual(
            ("dropped", True, True),
            (ended["outcome"], ended["ended_call"] is not None, ended["ended_at"] is not None),
        )
        self.assertEqual(
            ["task_in_goal: the goal is not accepted"], self.events(task, "action_dropped")
        )
        card = service.get_work_item(self.conn, task)
        self.assertEqual(("triage", None), (card["state"]["category"], card["acceptance"]))
        self.assertEqual([], self.ran)

    def test_the_asker_withdraws_the_action_with_every_question_of_it(self) -> None:
        waiting = self.ask(self.goal)
        # A request of the same action asked of another session ends with it; that
        # session has made a call, so it can be addressed.
        with calls.bind(OTHER, "claim_ready_work_item"):
            calls.call_id(self.conn, None)
        with calls.bind(AGENT, "create_work_item"):
            asked = questions.ask(
                self.conn,
                self.item_id(self.goal),
                kind="question",
                prompt="Do you agree?",
                fields=request_model.fields(FIELDS),
                author="claude",
                purpose="consent",
                addressee="session-b",
                action_id=waiting.action,
            )
        self.conn.commit()
        record = self.withdraw(waiting.question)
        self.assertEqual("withdrawn", record["carried_out"])
        self.assertEqual(("withdrawn", True, True), self.ended(waiting))
        self.assertEqual(
            ("expired", "withdrawn"),
            tuple(self.request(asked)[name] for name in ("status", "expired_reason")),
        )
        self.assertEqual([], self.events(self.goal, "action_dropped"))
        with self.assertRaises(model.NotAskerError):
            self.withdraw(self.ask(self.filed("Another", kind="goal")).question, by=OTHER)


class ApplicabilityTests(Harness):
    def test_a_proposed_goal_applies_while_it_lies_unaccepted_in_triage(self) -> None:
        goal = self.filed("Proposed", kind="goal")
        waiting = self.ask(goal)
        self.assertIsNone(self.applies(waiting))
        self.person("/api/planning/work-item/apply", id=goal, transition={"state": "ready"})
        self.assertIsNotNone(self.applies(waiting))

    def test_a_task_in_a_goal_applies_while_the_goal_is_accepted_and_the_task_stayed(
        self,
    ) -> None:
        accepted = self.filed("Accepted goal", kind="goal", by=calls.browser())
        proposed = self.filed("Proposed goal", kind="goal")
        task = self.filed("A finding")
        before = service.get_work_item(self.conn, task)["parent_id"]
        moving = self.ask(
            task,
            pending.Proposal(
                "parent",
                {"parent": self.item_id(accepted)},
                f"move {task} under {accepted}",
                seen={"parent": before},
            ),
            point="task_in_goal",
            purpose="task",
        )
        self.assertIsNone(self.applies(moving))
        self.person("/api/planning/work-item/update", id=task, parent=proposed)
        self.assertEqual("the task moved", self.applies(moving))
        other = self.filed("Another finding")
        under = self.ask(
            other,
            pending.Proposal("parent", {"parent": self.item_id(proposed)}, f"move {other}"),
            point="task_in_goal",
            purpose="task",
        )
        self.assertEqual("the goal is not accepted", self.applies(under))

    def test_a_cancel_applies_while_nothing_new_or_changed_stands_in_what_it_closes(
        self,
    ) -> None:
        goal = self.filed("Goal to cancel", kind="goal", by=calls.browser())
        first = self.filed("First under it", parent=goal, by=calls.browser())
        self.filed("Second under it", parent=goal, by=calls.browser())
        row = self.row(goal)
        waiting = self.ask(
            goal,
            pending.Proposal(
                "transition",
                {"state": "cancelled"},
                f"cancel {goal}",
                seen=pending.cancel_seen(self.conn, row),
            ),
            point="cancel_outside",
            purpose="cancel",
        )
        self.assertIsNone(self.applies(waiting))
        # Work that left the list does not stand in the way.
        self.person(
            "/api/planning/work-item/apply",
            id=first,
            summary={"done": "Not needed", "next": "Nothing"},
            transition={"state": "cancelled", "reason": "covered elsewhere"},
        )
        self.assertIsNone(self.applies(waiting))
        # New work under it does.
        self.filed("Third under it", parent=goal, by=calls.browser())
        self.assertEqual("the work it cancels changed since", self.applies(waiting))

    def test_a_condition_applies_while_each_step_it_changes_stands_as_asked(self) -> None:
        goal = self.filed("Goal with conditions", kind="goal", by=calls.browser())
        self.person("/api/planning/work-item/apply", id=goal, checklist=["X", "Y"])
        steps = service.get_work_item(self.conn, goal)["checklist"]
        waiting = self.ask(
            goal,
            pending.Proposal(
                "checklist",
                {"remove": [steps[0]["id"]]},
                "remove a step",
                proposed={
                    "removed": [{"id": steps[0]["id"], "text": "X"}],
                    "rewritten": [{"id": steps[1]["id"], "from": "Y", "to": "Y, said better"}],
                },
            ),
            point="condition",
            purpose="condition",
        )
        self.assertIsNone(self.applies(waiting))
        # The owner rewrites the step the action would rewrite.
        self.person("/api/planning/work-item/apply", id=goal, checklist=["X", "Y2"])
        self.assertEqual("a step it changes was changed since", self.applies(waiting))

    def test_putting_off_a_goal_applies_while_it_is_accepted(self) -> None:
        accepted = self.filed("Accepted", kind="goal", by=calls.browser())
        proposed = self.filed("Proposed", kind="goal")
        defer = pending.Proposal("defer", {"until": "2026-12-01T00:00:00Z"}, "put it off")
        self.assertIsNone(self.applies(self.ask(accepted, defer, point="goal_defer")))
        self.assertEqual(
            "it is not accepted", self.applies(self.ask(proposed, defer, point="goal_defer"))
        )

    def test_a_goals_close_applies_while_it_awaits_confirmation(self) -> None:
        goal = self.filed("Goal closing", kind="goal", by=calls.browser())
        task = self.filed("Its one task", parent=goal, by=calls.browser())
        close = pending.Proposal("transition", {"state": "done"}, f"close {goal}")
        waiting = self.ask(goal, close, point="goal_close", purpose="confirm")
        self.assertEqual("it no longer awaits confirmation", self.applies(waiting))
        self.person(
            "/api/planning/work-item/apply",
            id=task,
            summary={"done": "Done", "next": "Nothing"},
            transition={"state": "done"},
        )
        self.assertIsNone(self.applies(waiting))


class EndTests(Harness):
    def setUp(self) -> None:
        super().setUp()
        self.survivor = self.filed("The one that stays")
        self.merged = self.filed("Its duplicate")
        self.waiting = self.ask(
            self.merged,
            pending.Proposal("transition", {"state": "cancelled"}, "cancel the duplicate"),
            point="cancel_outside",
            purpose="cancel",
        )
        with calls.bind(AGENT, "create_work_item_request"):
            self.plain = requests.create(
                self.conn, self.merged, kind="question", prompt="Which road?", fields=FIELDS
            )["request_id"]
        self.conn.commit()

    def test_a_merge_drops_the_action_and_ends_its_question_where_it_was(self) -> None:
        self.person(
            "/api/planning/work-item/merge", id=self.survivor, items=[self.merged], reason="one"
        )
        row = self.action(self.waiting.action)
        self.assertEqual(
            ("dropped", self.item_id(self.merged)), (row["outcome"], row["work_item_id"])
        )
        self.assertEqual(
            ["cancel_outside: merged into ALPHA-1"], self.events(self.merged, "action_dropped")
        )
        question = self.request(self.waiting.question)
        self.assertEqual(
            ("expired", "item_cancelled", self.item_id(self.merged)),
            (question["status"], question["expired_reason"], question["work_item_id"]),
        )
        self.assertIn(self.waiting.question, self.events(self.merged, "request_expired"))
        # The question about the work itself moves to the survivor and waits there.
        plain = self.request(self.plain)
        self.assertEqual(
            ("pending", self.item_id(self.survivor)), (plain["status"], plain["work_item_id"])
        )
        # What the person's merge said of the duplicate: the dropped action beside the
        # withdrawn question, the one told as news, not as where the work stands.
        told = {
            entry["kind"]
            for entry in person_events.since_last_agent_write(self.conn, self.item_id(self.merged))
        }
        self.assertLessEqual({"action_dropped", "question_withdrawn"}, told)
        self.assertNotIn("action_dropped", person_events.WORK_KINDS)

    def test_a_close_drops_the_action_and_its_question_ends_as_the_item_closed(self) -> None:
        self.person(
            "/api/planning/work-item/apply",
            id=self.merged,
            summary={"done": "Not needed", "next": "Nothing"},
            transition={"state": "cancelled", "reason": "not needed"},
        )
        self.assertEqual("dropped", self.action(self.waiting.action)["outcome"])
        self.assertEqual(
            ["cancel_outside: the item closed in cancelled"],
            self.events(self.merged, "action_dropped"),
        )
        self.assertEqual(
            ("expired", "item_cancelled"),
            tuple(
                self.request(self.waiting.question)[name] for name in ("status", "expired_reason")
            ),
        )

    def test_a_delete_takes_the_action_and_its_questions_with_the_item(self) -> None:
        identity = self.item_id(self.merged)
        with calls.bind(calls.browser(), "/api/planning/work-item/delete"):
            service.delete_work_item(self.conn, self.merged)
        self.conn.commit()
        for table in ("pending_actions", "work_item_requests"):
            found = self.conn.execute(
                f"SELECT COUNT(*) FROM {table} WHERE work_item_id = ?", (identity,)
            ).fetchone()[0]
            self.assertEqual(0, found, table)


#: The clock these scenarios run at, the day a goal is put off until, and a moment
#: after it has come, when the sweep brings the goal back.
NOW = datetime(2026, 11, 17, 9, 30, tzinfo=UTC)
UNTIL = "2026-11-18"
CAME = datetime(2026, 11, 18, 0, 0, 1, tzinfo=UTC)


def then_not_chosen(conn: sqlite3.Connection, work_item_id: str) -> None:
    """Leave the item's condition as one written before what is done then could be chosen."""

    conn.execute(
        "UPDATE work_item_deferrals SET then_action = NULL, then_call = NULL"
        " WHERE work_item_id = ?",
        (work_item_id,),
    )
    conn.commit()


class SettingHarness(Harness):
    """Scenarios at a setting of the space, at a fixed clock, through the agent's tools."""

    def setUp(self) -> None:
        super().setUp()
        clock = mock.patch.object(leases, "utc_now", lambda: NOW)
        clock.start()
        self.addCleanup(clock.stop)
        self.space = read_model.space_identity(self.conn, "ALPHA")

    def at(self, name: str) -> None:
        participation.write_set(self.conn, self.space, name)
        self.conn.commit()

    def tool(self, name: str, by: calls.Identity = AGENT, **arguments: object) -> dict:
        """The agent's call of a planning tool, and its answer."""

        try:
            with calls.bind(by, name):
                answer = tools.OPS[name](self.conn, arguments)
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        assert isinstance(answer, dict)
        return answer

    def propose(self, title: str = "A goal of the agent's own", **arguments: object) -> dict:
        """The agent files a goal with no parent through its tool, and the answer."""

        return self.tool("create_work_item", space="ALPHA", title=title, kind="goal", **arguments)

    def awaiting(self, title: str = "The owner's goal") -> str:
        """A goal of the owner's with one step, whose one task is done: it awaits confirmation."""

        goal = self.filed(title, kind="goal", by=calls.browser())
        self.person("/api/planning/work-item/apply", id=goal, checklist=["Ship it"])
        task = self.filed("Its one task", parent=goal, by=calls.browser())
        self.person(
            "/api/planning/work-item/apply",
            id=task,
            summary={"done": "Done", "next": "Nothing"},
            transition={"state": "completed"},
        )
        self.assertEqual("awaiting_confirmation", self.card(goal)["container_state"])
        return goal

    def confirm(self, goal: str) -> dict:
        """The agent ticks the goal's step, which answers what the owner wrote to it, then
        writes its summary and completes it in one call."""

        [step] = self.card(goal)["checklist"]
        self.tool("apply_work_item_changes", id=goal, checklist_ticks=[{"item_id": step["id"]}])
        return self.tool(
            "apply_work_item_changes",
            id=goal,
            summary=CLOSE_SUMMARY,
            transition={"state": "completed"},
        )

    def card(self, reference: str) -> dict:
        return service.get_work_item(self.conn, reference)

    def decided(self) -> list[tuple[str, str, str]]:
        return [
            (entry["point"], entry["item"]["reference"], entry["what"])
            for entry in decisions.page(self.conn, space=self.space)["items"]
        ]

    def marked(self, reference: str) -> list[tuple[str, str, str]]:
        """The marks of the summary of decisions on the item's events: point, action, detail."""

        return [
            tuple(row)
            for row in self.conn.execute(
                "SELECT d.point, e.action, e.detail FROM agent_decisions d"
                " JOIN work_item_events e ON e.id = d.event_id WHERE e.work_item_id = ?"
                " ORDER BY e.id",
                (self.item_id(reference),),
            )
        ]

    def owners_question(
        self, on: str, by: calls.Identity | None = None, prompt: str = "Which road?"
    ) -> str:
        """A question on `on`, answered by `by`, a person when not given; its id."""

        with calls.bind(AGENT, "create_work_item_request"):
            question = str(
                requests.create(self.conn, on, kind="question", prompt=prompt, fields=FIELDS)[
                    "request_id"
                ]
            )
        self.conn.commit()
        if by is None:
            self.answer(question, "drop")
            return question
        with calls.bind(by, "answer_work_item_request"):
            requests.resolve(
                self.conn,
                question,
                status="answered",
                expected_revision=int(self.request(question)["revision"]),
                answers={"answer": "drop"},
                author="claude",
            )
        self.conn.commit()
        return question

    def waiting_on(self, reference: str) -> list[pending.Action]:
        return pending.open_on(self.conn, self.item_id(reference))

    def owners_list(self) -> list[str]:
        """The questions waiting for the owner's answer, everywhere."""

        return [str(row["request_id"]) for row in questions.open_rows(self.conn)]

    def returned_goal(self) -> tuple[str, str]:
        """An accepted goal with a task under it that B works on, put off by A and
        brought back to triage by the sweep after its day, as one put off before what is
        done then could be chosen: the goal and the task."""

        goal = self.filed("A goal put off", kind="goal", by=calls.browser())
        task = self.filed("Work going on under it", parent=goal, by=calls.browser())
        self.person("/api/planning/work-item/apply", id=task, checklist=["X"])
        with calls.bind(OTHER, "claim_work_item"):
            service.claim_work_item(self.conn, task, author="claude")
        with calls.bind(AGENT, "apply_work_item_changes"):
            service.defer_work_item(
                self.conn, goal, until=UNTIL, reason="waits for the next release", author="claude"
            )
        then_not_chosen(self.conn, self.item_id(goal))
        self.before_return = self.followers(goal)
        with mock.patch.object(leases, "utc_now", lambda: CAME):
            done = sweep.run_pass(self.conn)
        self.assertEqual({sweep.RETURNS: 1}, done.changed)
        card = self.card(goal)
        self.assertEqual("triage", card["state"]["category"])
        self.assertEqual(1, len(self.events(goal, "returned")))
        return goal, task


class ProposedGoalTests(SettingHarness):
    """A goal an agent files with no parent, and a goal that comes back from being put
    off: by the owner's setting of its space the agent's decision stands, as the basis
    `agent` marked in the summary of decisions, or the owner is asked the question
    `goal`, whose answers `do`, `later` and `drop` take it on, put it off or cancel it."""

    # -- the goal an agent proposes ---------------------------------------------------

    def test_an_agent_goal_is_accepted_when_the_agent_decides(self) -> None:
        self.at(participation.MINIMAL)
        answer = self.propose()
        card = self.card("ALPHA-1")
        self.assertEqual(
            (None, "not_started", "agent"),
            (card["state"], card["container_state"], card["acceptance"]["basis"]),
        )
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual([], self.waiting_on("ALPHA-1"))
        self.assertEqual([], self.owners_list())
        self.assertEqual([("proposed_goal", "ALPHA-1", "accepted ALPHA-1")], self.decided())
        # The mark stands on the event that recorded the acceptance.
        [entry] = decisions.page(self.conn, space=self.space)["items"]
        marked = self.conn.execute(
            "SELECT action, detail FROM work_item_events WHERE id = ?", (entry["event_id"],)
        ).fetchone()
        self.assertEqual(("accepted", "agent"), tuple(marked))

    def test_an_agent_goal_waits_for_the_owner(self) -> None:
        answer = self.propose()
        card = self.card("ALPHA-1")
        self.assertEqual(("triage", None), (card["state"]["category"], card["acceptance"]))
        [action] = self.waiting_on("ALPHA-1")
        waits = answer["waits_for_owner"]
        self.assertEqual(
            {
                "action": action.id,
                "point": "proposed_goal",
                "question": waits["question"],
                "what": "accepted ALPHA-1",
            },
            waits,
        )
        question = self.request(waits["question"])
        self.assertEqual(
            ("goal", action.id, None, "pending"),
            (question["purpose"], question["action_id"], question["addressee"], question["status"]),
        )
        self.assertEqual([waits["question"]], self.owners_list())
        self.assertEqual(
            "An agent proposes the goal ALPHA-1: A goal of the agent's own. Take it on, put it"
            " off, or drop it.",
            question["prompt"],
        )
        [choice, until, cancels, start] = json.loads(question["fields_json"])
        self.assertEqual(
            ["Take it on", "Put it off", "Drop it"],
            [option["label"] for option in choice["options"]],
        )
        self.assertEqual(
            [("do", True), ("later", False), ("drop", False)],
            [(option["id"], bool(option.get("recommended"))) for option in choice["options"]],
        )
        self.assertEqual(
            [("until", "later"), ("cancels", "drop"), ("start", "do")],
            [(field["id"], field["under"]["option"]) for field in (until, cancels, start)],
        )
        self.assertEqual([("session-a", "", 1)], self.followers("ALPHA-1"))
        self.assertEqual([], self.decided())

    def test_an_assignment_passes_and_is_summarised(self) -> None:
        self.at(participation.MAXIMAL)
        answer = self.propose(acceptance="assignment")
        card = self.card("ALPHA-1")
        self.assertEqual(
            ("not_started", "assignment"), (card["container_state"], card["acceptance"]["basis"])
        )
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual(([], []), (self.waiting_on("ALPHA-1"), self.owners_list()))
        self.assertEqual([("assignment", "ALPHA-1", "accepted ALPHA-1")], self.decided())

    def test_the_owners_own_goal_and_a_stage_meet_no_gate(self) -> None:
        # The owner's word, and work under a goal, are no goal an agent proposes.
        goal = self.filed("The owner's goal", kind="goal", by=calls.browser())
        self.at(participation.MANUAL)
        with calls.bind(AGENT, "create_work_item"):
            stage = service.create_work_item(
                self.conn, space="ALPHA", title="A stage", kind="stage", parent=goal
            )
        self.conn.commit()
        self.assertEqual("owner", self.card(goal)["acceptance"]["basis"])
        self.assertEqual("inherited", stage["acceptance"]["basis"])
        self.assertNotIn("waits_for_owner", stage)
        self.assertEqual([], self.owners_list())

    # -- the owner's answers ----------------------------------------------------------

    def proposed_with_work(self) -> tuple[str, str]:
        """A goal waiting for the owner and a task the agent filed under it meanwhile."""

        waits = self.propose()["waits_for_owner"]
        task = self.filed("Work under the proposed goal", parent="ALPHA-1")
        self.assertEqual("triage", self.card(task)["state"]["category"])
        return waits["question"], task

    def test_do_accepts_the_goal_and_tells_the_asker(self) -> None:
        question, task = self.proposed_with_work()
        record = self.answer(question, "do")
        self.assertEqual("carried_out", record["carried_out"])
        goal = self.card("ALPHA-1")
        self.assertEqual(
            (None, "not_started", "owner"),
            (goal["state"], goal["container_state"], goal["acceptance"]["basis"]),
        )
        under = self.card(task)
        self.assertEqual(
            ("ready", "inherited"), (under["state"]["category"], under["acceptance"]["basis"])
        )
        self.assertEqual("carried_out", self.action(record["action"]["id"])["outcome"])
        # The asker follows the goal and hears the answer and the acceptance on it.
        told = {
            entry["kind"]
            for entry in person_events.since_last_agent_write(self.conn, self.item_id("ALPHA-1"))
        }
        self.assertLessEqual({"question_answered", "status"}, told)
        self.assertEqual(
            "The owner approved the proposal: take the goal on.", self.told_of(question)
        )
        self.assertIn(("session-a", "", 1), self.followers("ALPHA-1"))
        # The owner took it on: nothing goes into the summary of agent decisions.
        self.assertEqual([], self.decided())

    def test_drop_cancels_the_goal_by_its_list(self) -> None:
        question, task = self.proposed_with_work()
        before = self.counts()
        with self.assertRaises(model.PlanningError) as caught:
            self.answer(question, "drop")
        status, body = api.error_response(caught.exception)
        self.assertEqual((409, "cancel_list"), (status, body["error"]["code"]))
        self.assertEqual([task], [entry["reference"] for entry in body["error"]["cancels"]])
        self.assertEqual(before, self.counts())
        self.assertEqual("pending", self.request(question)["status"])
        token = requests.get(self.conn, question)["action"]["cancel_list"]["list_token"]
        self.assertEqual(body["error"]["list_token"], token)
        record = self.answer(question, "drop", cancels=token)
        self.assertEqual("declined", record["carried_out"])
        self.assertEqual(
            ["cancelled", "cancelled"],
            [self.card(reference)["state"]["category"] for reference in ("ALPHA-1", task)],
        )

    def test_later_puts_the_goal_off(self) -> None:
        question, _task = self.proposed_with_work()
        record = self.answer(question, "later", until=UNTIL)
        self.assertEqual("declined", record["carried_out"])
        goal = self.card("ALPHA-1")
        self.assertEqual(("deferred", None), (goal["state"]["category"], goal["acceptance"]))
        self.assertTrue(goal["deferred"]["until"].startswith(UNTIL), goal["deferred"])

    # -- the goal that comes back -----------------------------------------------------

    def test_a_returned_goal_asks_the_owner_when_proposed_goals_are_theirs(self) -> None:
        goal, task = self.returned_goal()
        [action] = self.waiting_on(goal)
        self.assertEqual(("proposed_goal", "accept"), (action.point, action.kind))
        asked = self.conn.execute(
            "SELECT identity_source, tool FROM execution_events WHERE id = ?", (action.asked_call,)
        ).fetchone()
        self.assertEqual((calls.VALKAMA, "deferral-return"), tuple(asked))
        [question] = self.owners_list()
        record = requests.get(self.conn, question)
        self.assertEqual(("goal", "Valkama"), (record["purpose"], record["action"]["asked_by"]))
        choice = json.loads(self.request(question)["fields_json"])[0]
        self.assertFalse(any(option.get("recommended") for option in choice["options"]))
        self.assertEqual(self.before_return, self.followers(goal))
        # The work under it stays accepted and held: its holder takes a step of it.
        step = self.card(task)["checklist"][0]["id"]
        with calls.bind(OTHER, "claim_work_item_checklist_item"):
            service.claim_checklist_item(self.conn, task, step, author="claude")
        self.conn.commit()
        record = self.answer(question, "do")
        self.assertEqual("carried_out", record["carried_out"])
        card = self.card(goal)
        self.assertEqual(
            (None, "in_progress", "owner"),
            (card["state"], card["container_state"], card["acceptance"]["basis"]),
        )
        self.assertEqual("carried_out", self.action(action.id)["outcome"])

    def test_the_events_an_answer_carries_out_name_who_asked(self) -> None:
        """The owner makes the write, and its history says whose ask it carried out: the
        agent's session for a goal it proposed, Valkama for a goal that came back."""

        question, task = self.proposed_with_work()
        self.answer(question, "do")
        asked = "as asked by claude (session session-a)"
        self.assertEqual([f"owner: {asked}"], self.events("ALPHA-1", "accepted"))
        self.assertEqual([asked], self.events("ALPHA-1", "opened"))
        # The task under it is taken on by the same write, so its events name the asker too.
        self.assertEqual([f"inherited: {asked}"], self.events(task, "accepted"))
        self.assertEqual(
            [f"ready: accepted with ALPHA-1; {asked}"], self.events(task, "transitioned")
        )
        # The answer itself is the owner's own event, and names the question alone.
        self.assertEqual([question], self.events("ALPHA-1", "request_answered"))
        goal, _task = self.returned_goal()
        [returned] = self.owners_list()
        self.answer(returned, "do")
        # Its first acceptance, the owner's own write in the browser, names nobody.
        self.assertEqual(["owner", "owner: as asked by Valkama"], self.events(goal, "accepted"))
        self.assertEqual("as asked by Valkama", self.events(goal, "opened")[-1])
        # Valkama proposed nothing: its question's answer reads as an answer.
        self.assertEqual("Answer: Take it on", self.told_of(returned))

    def test_a_returned_goal_waits_for_triage_when_the_agent_decides(self) -> None:
        self.at(participation.MINIMAL)
        goal, _task = self.returned_goal()
        self.assertEqual([], self.waiting_on(goal))
        self.assertEqual([], self.owners_list())
        self.assertIsNone(self.card(goal)["acceptance"])
        self.assertEqual(
            participation.AGENT, participation.load(self.conn).mode(self.space, "proposed_goal")
        )


class TaskInGoalTests(SettingHarness):
    """A task an agent files in an accepted goal, or moves there: by the owner's setting
    of its space it is accepted with the goal, `inherited` and marked `task_in_goal` in
    the summary of decisions, or the owner is asked the question `task`, whose answers
    `do`, `later`, `out` and `drop` take it on, put it off under the goal, keep it out of
    the goal or cancel it. The goal is the owner's, so it stands accepted."""

    def setUp(self) -> None:
        super().setUp()
        self.goal = self.filed("The owner's goal", kind="goal", by=calls.browser())

    def file_in_goal(self, title: str, **more: object) -> dict:
        return self.tool("create_work_item", space="ALPHA", title=title, parent=self.goal, **more)

    def ready_elsewhere(self, title: str) -> str:
        """A ready task the owner filed outside the goal."""

        task = self.filed(title, by=calls.browser())
        self.assertEqual("ready", self.card(task)["state"]["category"])
        return task

    def test_a_task_in_an_accepted_goal_is_inherited(self) -> None:
        answer = self.file_in_goal("Work inside the goal")
        task = str(answer["reference"])
        card = self.card(task)
        self.assertEqual(
            ("ready", "inherited", self.item_id(self.goal)),
            (card["state"]["category"], card["acceptance"]["basis"], card["parent_id"]),
        )
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual(([], []), (self.waiting_on(task), self.owners_list()))
        # A finding the agent moves into the goal is filed there, and summarised the same way.
        finding = self.filed("A finding")
        moved = self.tool("apply_work_item_changes", id=finding, update={"parent": self.goal})
        self.assertNotIn("waits_for_owner", moved)
        self.assertEqual(
            ("ready", "inherited"),
            (self.card(finding)["state"]["category"], self.card(finding)["acceptance"]["basis"]),
        )
        self.assertEqual(
            [
                ("task_in_goal", finding, f"accepted {finding} under {self.goal}"),
                ("task_in_goal", task, f"accepted {task} under {self.goal}"),
            ],
            self.decided(),
        )
        marked = [
            str(row[0])
            for row in self.conn.execute(
                "SELECT e.action FROM agent_decisions d JOIN work_item_events e"
                " ON e.id = d.event_id ORDER BY e.id"
            )
        ]
        self.assertEqual(["accepted", "accepted"], marked)
        # A ready task moved in was accepted before: nothing is decided, nothing marked.
        ready = self.ready_elsewhere("Ready elsewhere")
        self.tool("apply_work_item_changes", id=ready, update={"parent": self.goal})
        self.assertEqual(self.item_id(self.goal), self.card(ready)["parent_id"])
        self.assertEqual(2, len(self.decided()))

    def test_a_task_filed_in_a_goal_on_an_assignment_is_summarised_at_any_setting(self) -> None:
        for name in participation.SETS:
            with self.subTest(setting=name):
                self.at(name)
                answer = self.file_in_goal(f"Work assigned at {name}", acceptance="assignment")
                task = str(answer["reference"])
                self.assertNotIn("waits_for_owner", answer)
                # The order of bases gives the basis; the agent's word gives the mark.
                card = self.card(task)
                self.assertEqual(
                    ("ready", "inherited"),
                    (card["state"]["category"], card["acceptance"]["basis"]),
                )
                self.assertEqual([("assignment", "accepted", "inherited")], self.marked(task))
                self.assertEqual(
                    ("assignment", task, f"accepted {task} under {self.goal}"), self.decided()[0]
                )

    def manual_tasks(self) -> tuple[dict, dict, str]:
        """At the manual set: the answer filing a task in the goal, the answer moving the
        ready task u there, and u."""

        self.at(participation.MANUAL)
        filed = self.file_in_goal("A new task in the goal")
        moving = self.ready_elsewhere("Ready task u")
        moved = self.tool("apply_work_item_changes", id=moving, update={"parent": self.goal})
        return filed, moved, moving

    def test_manual_work_asks_for_every_task_in_a_goal(self) -> None:
        filed, moved, moving = self.manual_tasks()
        task = str(filed["reference"])
        card = self.card(task)
        self.assertEqual(
            ("triage", None, self.item_id(self.goal)),
            (card["state"]["category"], card["acceptance"], card["parent_id"]),
        )
        [action] = self.waiting_on(task)
        self.assertEqual(
            {
                "action": action.id,
                "point": "task_in_goal",
                "question": filed["waits_for_owner"]["question"],
                "what": f"accepted {task} under {self.goal}",
            },
            filed["waits_for_owner"],
        )
        question = self.request(filed["waits_for_owner"]["question"])
        self.assertEqual(
            ("task", action.id, None, "pending"),
            (question["purpose"], question["action_id"], question["addressee"], question["status"]),
        )
        [choice, until] = json.loads(question["fields_json"])
        self.assertEqual(
            [("do", True), ("later", False), ("out", False), ("drop", False)],
            [(option["id"], bool(option.get("recommended"))) for option in choice["options"]],
        )
        self.assertEqual(("until", "later"), (until["id"], until["under"]["option"]))
        self.assertEqual(
            f"An agent files the task {task} in {self.goal}: A new task in the goal. Take it on,"
            " put it off, move it out of the goal, or drop it.",
            question["prompt"],
        )
        self.assertEqual(
            ["Take it on", "Put it off", "Move it out of the goal", "Drop it"],
            [option["label"] for option in choice["options"]],
        )
        # The ready task moved under the goal stays where it was, and waits on its own question.
        card = self.card(moving)
        self.assertEqual(("ready", None), (card["state"]["category"], card["parent_id"]))
        waits = moved["waits_for_owner"]
        self.assertEqual(
            ("task_in_goal", f"moved {moving} under {self.goal}"), (waits["point"], waits["what"])
        )
        asked = self.request(waits["question"])
        self.assertEqual(
            ("task", "Leave it where it was"),
            (asked["purpose"], json.loads(asked["fields_json"])[0]["options"][2]["label"]),
        )
        self.assertEqual(
            f"An agent moves the task {moving} into {self.goal}: Ready task u. Take it on, put it"
            " off, leave it where it was, or drop it.",
            asked["prompt"],
        )
        self.assertEqual(
            [filed["waits_for_owner"]["question"], waits["question"]], self.owners_list()
        )
        self.assertEqual("parent", self.waiting_on(moving)[0].kind)
        # Filed with a link, the task still says what it waits for.
        linked = self.file_in_goal("A linked task", links=[{"other": task, "kind": "relates-to"}])
        self.assertEqual("task_in_goal", linked["waits_for_owner"]["point"])
        # Nothing the agent decided alone: the summary of decisions stays empty.
        self.assertEqual([], self.decided())

    def test_the_four_answers_to_a_task_in_a_goal(self) -> None:
        filed, moved, moving = self.manual_tasks()
        taken = str(filed["reference"])
        outside = self.file_in_goal("A task that belongs elsewhere")
        dropped = self.file_in_goal("A task nobody needs")
        out_task, drop_task = str(outside["reference"]), str(dropped["reference"])
        answered = {
            taken: self.answer(filed["waits_for_owner"]["question"], "do"),
            moving: self.answer(moved["waits_for_owner"]["question"], "later", until=UNTIL),
            out_task: self.answer(outside["waits_for_owner"]["question"], "out"),
            drop_task: self.answer(dropped["waits_for_owner"]["question"], "drop"),
        }
        self.assertEqual(
            {taken: "carried_out", moving: "declined", out_task: "declined", drop_task: "declined"},
            {reference: record["carried_out"] for reference, record in answered.items()},
        )
        goal = self.item_id(self.goal)
        do = self.card(taken)
        self.assertEqual(
            ("ready", "inherited", goal),
            (do["state"]["category"], do["acceptance"]["basis"], do["parent_id"]),
        )
        later = self.card(moving)
        self.assertEqual(
            ("deferred", None, goal),
            (later["state"]["category"], later["acceptance"], later["parent_id"]),
        )
        self.assertTrue(later["deferred"]["until"].startswith(UNTIL), later["deferred"])
        out = self.card(out_task)
        self.assertEqual(
            ("triage", None, None),
            (out["state"]["category"], out["acceptance"], out["parent_id"]),
        )
        self.assertIn(
            ("discovered-from", self.goal),
            {(link["kind"], link["reference"]) for link in out["links"]},
        )
        drop = self.card(drop_task)
        self.assertEqual(("cancelled", goal), (drop["state"]["category"], drop["parent_id"]))
        self.assertEqual("cancelled: owner: not needed", self.events(drop_task, "transitioned")[-1])
        otherwise = "The owner decided otherwise: the proposal was to "
        filing = "take the task on in the goal, the owner chose to"
        self.assertEqual(
            [
                "The owner approved the proposal: take the task on in the goal.",
                f"{otherwise}move the task into the goal, the owner chose to put it off until"
                f" {UNTIL}.",
                f"{otherwise}{filing} keep it out of the goal.",
                f"{otherwise}{filing} drop it.",
            ],
            [
                self.told_of(waits["waits_for_owner"]["question"])
                for waits in (filed, moved, outside, dropped)
            ],
        )
        # Every action ended with its answer, and the owner's answers are not the agent's.
        self.assertEqual(
            [], [self.waiting_on(reference) for reference in answered if self.waiting_on(reference)]
        )
        self.assertEqual([], self.owners_list())
        self.assertEqual([], self.decided())

    def test_a_task_moved_from_the_goal_before_the_answer_is_not_taken_on(self) -> None:
        self.at(participation.MANUAL)
        filed = self.file_in_goal("A task asked about in the goal")
        task, question = str(filed["reference"]), str(filed["waits_for_owner"]["question"])
        [action] = self.waiting_on(task)
        with calls.bind(calls.browser(), "create_work_item"):
            elsewhere = str(
                service.create_work_item(
                    self.conn, space="ALPHA", title="A goal in triage", kind="goal", state="triage"
                )["reference"]
            )
        self.conn.commit()
        # The agent moves the task under a goal nobody has taken on before the owner answers.
        self.tool("apply_work_item_changes", id=task, update={"parent": elsewhere})
        self.assertEqual(self.item_id(elsewhere), self.card(task)["parent_id"])
        record = self.answer(question, "do")
        self.assertEqual("dropped", record["carried_out"])
        card = self.card(task)
        self.assertEqual(
            ("triage", None, self.item_id(elsewhere)),
            (card["state"]["category"], card["acceptance"], card["parent_id"]),
        )
        stored = self.request(question)
        self.assertEqual(
            ("answered", {"answer": "do"}), (stored["status"], json.loads(stored["answers_json"]))
        )
        self.assertEqual("dropped", self.action(action.id)["outcome"])
        self.assertEqual(["task_in_goal: the task moved"], self.events(task, "action_dropped"))
        self.assertEqual([], self.owners_list())


#: The batch an agent cancels an item with: its summary, and the move with its reason.
SUMMARY = {"done": "Nothing: another item covers it.", "next": "Nothing."}
REASON = "covered by another item"
#: How a refusal reaches a caller: a single write's, or a batch's naming its step.
REFUSED = (model.PlanningError, api.PlanningHttpError)


class CancelOutsideTests(SettingHarness):
    """An agent's cancel of an item its own work did not file: by the owner's setting of
    its space it is made and marked `cancel_outside` in the summary of decisions, or it
    waits on the owner's question `cancel`, whose answers `cancel` and `keep` make it or
    leave the item. A cancel that follows an owner's answer asks nothing. The task lies
    under the owner's accepted goal, filed there by the session `session-b`, which holds
    nothing and is no live session."""

    def setUp(self) -> None:
        super().setUp()
        self.goal = self.filed("The owner's goal", kind="goal", by=calls.browser())
        self.task = self.filed("Filed by another session", parent=self.goal, by=OTHER)

    def cancel(self, reference: str, **transition: object) -> dict:
        return self.tool(
            "apply_work_item_changes",
            id=reference,
            summary=SUMMARY,
            transition={"state": "cancelled", "reason": REASON, **transition},
        )

    def category(self, reference: str) -> str:
        return str(self.card(reference)["state"]["category"])

    def waits_at_maximal(self) -> dict:
        """At the maximal set the agent's cancel of the task waits; its `waits_for_owner`."""

        self.at(participation.MAXIMAL)
        return self.cancel(self.task)["waits_for_owner"]

    def decided(self) -> list[tuple[str, str, str]]:
        """The cancels in the summary of decisions; filing the task in the goal is there too."""

        return [entry for entry in super().decided() if entry[0] == "cancel_outside"]

    def told(self, reference: str) -> set[str]:
        return {
            entry["kind"]
            for entry in person_events.since_last_agent_write(self.conn, self.item_id(reference))
        }

    # -- the setting ------------------------------------------------------------------

    def test_cancelling_another_sessions_item_by_the_default(self) -> None:
        answer = self.cancel(self.task)
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual("cancelled", self.category(self.task))
        self.assertEqual(([], []), (self.waiting_on(self.task), self.owners_list()))
        self.assertEqual([("cancel_outside", self.task, f"cancel {self.task}")], self.decided())
        [entry] = decisions.page(self.conn, space=self.space, points=["cancel_outside"])["items"]
        marked = self.conn.execute(
            "SELECT action, detail FROM work_item_events WHERE id = ?", (entry["event_id"],)
        ).fetchone()
        self.assertEqual(("transitioned", f"cancelled: {REASON}"), tuple(marked))

    def test_a_cancel_question_closes_a_title_and_a_reason_with_one_mark(self) -> None:
        # A title or a reason that ends a sentence of its own takes no stop after it:
        # the question said «… E11..» and «… ready?.».
        asked = self.filed("Is the menu ready?", parent=self.goal, by=OTHER)
        self.at(participation.MAXIMAL)
        waits = self.tool(
            "apply_work_item_changes",
            id=asked,
            summary=SUMMARY,
            transition={"state": "cancelled", "reason": "Done in MAIN-11."},
        )["waits_for_owner"]
        self.assertEqual(
            f"An agent cancels {asked}, filed outside its own work: Is the menu ready? Its"
            " reason: Done in MAIN-11. Cancel it, or keep it.",
            self.request(waits["question"])["prompt"],
        )
        self.assertEqual(
            ["A title.", "Done?", "«Quoted.»", "Spaces."],
            [model.sentence(text) for text in ("A title", "Done?", "«Quoted.»", " Spaces. ")],
        )

    def test_cancelling_another_sessions_item_waits_at_maximal(self) -> None:
        before = self.card(self.task)
        waits = self.waits_at_maximal()
        card = self.card(self.task)
        self.assertEqual(
            (before["state"]["key"], "Nothing: another item covers it."),
            (card["state"]["key"], card["summary"]["done"]),
        )
        [action] = self.waiting_on(self.task)
        self.assertEqual(
            {
                "action": action.id,
                "point": "cancel_outside",
                "question": waits["question"],
                "what": f"cancel {self.task}",
            },
            waits,
        )
        self.assertEqual(
            ("transition", {"state": "cancelled", "reason": REASON}, REASON),
            (action.kind, action.params, action.reason),
        )
        question = self.request(waits["question"])
        self.assertEqual(
            ("cancel", action.id, None, "pending"),
            (question["purpose"], question["action_id"], question["addressee"], question["status"]),
        )
        # The prompt says the answers as the options name them, as every point's does.
        title = self.card(self.task)["title"]
        self.assertEqual(
            f"An agent cancels {self.task}, filed outside its own work: {title}. Its reason:"
            f" {REASON}. Cancel it, or keep it.",
            question["prompt"],
        )
        [choice, cancels] = json.loads(question["fields_json"])
        self.assertEqual(
            ["Cancel it", "Keep it"], [option["label"] for option in choice["options"]]
        )
        self.assertEqual(
            [("cancel", True), ("keep", False)],
            [(option["id"], bool(option.get("recommended"))) for option in choice["options"]],
        )
        self.assertEqual(("cancels", "cancel"), (cancels["id"], cancels["under"]["option"]))
        self.assertEqual([waits["question"]], self.owners_list())
        self.assertIn(("session-a", "", 1), self.followers(self.task))
        record = requests.get(self.conn, waits["question"])
        self.assertEqual(
            ("cancel_outside", {"state": "cancelled"}, REASON),
            tuple(record["action"][name] for name in ("point", "proposed", "reason")),
        )
        self.assertEqual([], self.decided())
        # The same cancel sent again answers the same wait and asks nothing more.
        asked = self.counts()[:2]
        again = self.tool(
            "apply_work_item_changes",
            id=self.task,
            transition={"state": "cancelled", "reason": REASON},
        )
        self.assertEqual(waits, again["waits_for_owner"])
        self.assertEqual(asked, self.counts()[:2])

    def test_an_item_of_the_current_work_is_cancelled_freely(self) -> None:
        self.at(participation.MANUAL)
        # Filed by a subagent of the session: the session's own work.
        own = self.filed("Filed by the agent's own work", by=SUBAGENT)
        answer = self.cancel(own)
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual("cancelled", self.category(own))
        self.assertEqual(([], [], []), (self.waiting_on(own), self.owners_list(), self.decided()))

    def test_a_persons_cancel_meets_no_gate(self) -> None:
        self.at(participation.MANUAL)
        self.person(
            "/api/planning/work-item/apply",
            id=self.task,
            summary=SUMMARY,
            transition={"state": "cancelled", "reason": REASON},
        )
        self.assertEqual("cancelled", self.category(self.task))
        self.assertEqual(([], []), (self.owners_list(), self.decided()))

    # -- the owner's answers ----------------------------------------------------------

    def test_the_owner_answers_a_cancel(self) -> None:
        waits = self.waits_at_maximal()
        record = self.answer(waits["question"], "cancel")
        self.assertEqual("carried_out", record["carried_out"])
        self.assertEqual("cancelled", self.category(self.task))
        self.assertEqual(
            f"cancelled: {REASON}; as asked by claude (session session-a)",
            self.events(self.task, "transitioned")[-1],
        )
        self.assertEqual("carried_out", self.action(waits["action"])["outcome"])
        # The asker follows the task and hears the answer and the cancel.
        self.assertLessEqual({"question_answered", "status"}, self.told(self.task))
        self.assertEqual(
            "The owner approved the proposal: cancel it.", self.told_of(waits["question"])
        )
        self.assertIn(("session-a", "", 1), self.followers(self.task))
        # The owner made it: nothing goes into the summary of agent decisions.
        self.assertEqual([], self.decided())
        # In another run the owner keeps the item.
        kept = self.filed("Another filed by another session", parent=self.goal, by=OTHER)
        question = self.cancel(kept)["waits_for_owner"]["question"]
        before = self.card(kept)["state"]
        record = self.answer(question, "keep")
        self.assertEqual("declined", record["carried_out"])
        self.assertEqual(before, self.card(kept)["state"])
        self.assertEqual(
            "The owner decided otherwise: the proposal was to cancel it, the owner chose to"
            " keep it as it is.",
            self.told_of(question),
        )
        self.assertEqual(([], []), (self.waiting_on(kept), self.owners_list()))

    def test_an_action_that_no_longer_applies_is_dropped(self) -> None:
        waits = self.waits_at_maximal()
        with calls.bind(OTHER, "claim_work_item"):
            service.claim_work_item(self.conn, self.task, author="claude")
        self.conn.commit()
        record = self.answer(waits["question"], "cancel")
        self.assertEqual("dropped", record["carried_out"])
        self.assertEqual(["the item changed since"], record["warnings"])
        stored = self.request(waits["question"])
        self.assertEqual(
            ("answered", "cancel"),
            (stored["status"], json.loads(stored["answers_json"])["answer"]),
        )
        self.assertEqual("dropped", self.action(waits["action"])["outcome"])
        self.assertEqual(
            ["cancel_outside: the item changed since"], self.events(self.task, "action_dropped")
        )
        card = self.card(self.task)
        self.assertEqual("active", card["state"]["category"])
        self.assertIn("session-b", card["claim_ref"])

    def test_a_changed_list_is_the_owners_to_confirm(self) -> None:
        # The owner's goal, with the task under it. A goal another live session filed is
        # followed by it, and a cancel of work a live session follows is that session's
        # to hear first.
        self.at(participation.MAXIMAL)
        goal, first = self.goal, self.task
        with self.assertRaises(REFUSED) as listed:
            self.cancel(goal)
        token = api.error_response(listed.exception)[1]["error"]["list_token"]
        question = self.cancel(goal, cancels=token)["waits_for_owner"]["question"]
        # Work filed under it meanwhile: the answer is refused with the list as it stands.
        second = self.filed("Filed under it meanwhile", parent=goal, by=OTHER)
        before = self.counts()
        with self.assertRaises(REFUSED) as changed:
            self.answer(question, "cancel")
        status, body = api.error_response(changed.exception)
        self.assertEqual((409, "cancel_list"), (status, body["error"]["code"]))
        self.assertEqual(
            [first, second], [entry["reference"] for entry in body["error"]["cancels"]]
        )
        self.assertEqual(before, self.counts())
        # The owner confirms the list as it stands, by the token the question reads.
        token = requests.get(self.conn, question)["action"]["cancel_list"]["list_token"]
        self.assertEqual(body["error"]["list_token"], token)
        record = self.answer(question, "cancel", cancels=token)
        self.assertEqual("carried_out", record["carried_out"])
        self.assertEqual(
            ["cancelled"] * 3, [self.category(reference) for reference in (goal, first, second)]
        )

    def test_a_list_that_stands_needs_no_token(self) -> None:
        self.at(participation.MAXIMAL)
        with self.assertRaises(REFUSED) as listed:
            self.cancel(self.goal)
        token = api.error_response(listed.exception)[1]["error"]["list_token"]
        question = self.cancel(self.goal, cancels=token)["waits_for_owner"]["question"]
        record = self.answer(question, "cancel")
        self.assertEqual("carried_out", record["carried_out"])
        self.assertEqual(
            ["cancelled", "cancelled"],
            [self.category(reference) for reference in (self.goal, self.task)],
        )

    # -- a cancel that follows the owner's answer -------------------------------------

    def test_a_cancel_following_the_owners_answer_skips_the_question(self) -> None:
        self.at(participation.MAXIMAL)
        question = self.owners_question(self.goal)
        answer = self.cancel(self.task, following=question)
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual("cancelled", self.category(self.task))
        self.assertEqual(([], []), (self.waiting_on(self.task), self.owners_list()))
        self.assertEqual(
            [("cancel_outside", self.task, f"cancel {self.task} following question {question}")],
            self.decided(),
        )

    def test_following_needs_an_answer_the_owner_gave(self) -> None:
        self.at(participation.MAXIMAL)
        by_agent = self.owners_question(self.goal, by=OTHER)
        with calls.bind(AGENT, "create_work_item_request"):
            still_open = str(
                requests.create(
                    self.conn, self.goal, kind="question", prompt="Which road?", fields=FIELDS
                )["request_id"]
            )
        self.conn.commit()
        other_goal = self.filed("Another goal", kind="goal", by=calls.browser())
        elsewhere = self.owners_question(other_goal)
        before = (self.counts(), self.card(self.task)["revision"])
        for named in (by_agent, still_open, elsewhere):
            with self.subTest(named=named):
                with self.assertRaises(REFUSED) as refused:
                    self.cancel(self.task, following=named)
                status, body = api.error_response(refused.exception)
                self.assertEqual((400, "invalid_request"), (status, body["error"]["code"]))
                self.assertEqual(
                    "transition: [participation] following names no answered question of the"
                    " owner on this item or above it",
                    body["error"]["message"],
                )
                self.assertEqual(before, (self.counts(), self.card(self.task)["revision"]))
        # Sent with any other move, it is refused as well.
        with self.assertRaises(REFUSED) as moved:
            self.tool(
                "apply_work_item_changes",
                id=self.task,
                transition={"state": "ready", "following": by_agent},
            )
        self.assertIn("[participation] following names the owner's answer", str(moved.exception))


#: A decision that recommends an answer in its one required field.
DECISION = [{**FIELDS[0], "options": [{**FIELDS[0]["options"][0], "recommended": True}]}]


class OpenDecisionTests(SettingHarness):
    def test_closing_a_task_with_an_open_question_is_refused(self) -> None:
        task = self.filed("The owner's task", by=calls.browser())
        self.tool("claim_work_item", id=task)
        asked = self.tool(
            "create_work_item_request", id=task, kind="decision", prompt="Which?", fields=DECISION
        )
        self.assertEqual([asked["request_id"]], self.owners_list())
        before = (self.counts(), self.card(task)["revision"])
        for force in (False, True):
            with self.subTest(force=force):
                with self.assertRaises(REFUSED) as refused:
                    self.tool(
                        "apply_work_item_changes",
                        id=task,
                        summary=SUMMARY,
                        transition={"state": "completed", "force": force},
                    )
                status, body = api.error_response(refused.exception)
                self.assertEqual((409, "workflow_guard"), (status, body["error"]["code"]))
                self.assertIn("[question]", body["error"]["message"])
                self.assertEqual(before, (self.counts(), self.card(task)["revision"]))
        self.assertEqual("active", self.card(task)["state"]["category"])
        self.assertEqual("pending", self.request(asked["request_id"])["status"])


#: How an agent's claim and its move of work the owner is asked whether to do are refused.
TAKE_AFTER = "take it after the answer"
WAIT_FOR = "wait for the answer; only a cancel moves it before then"


class AcceptanceQuestionTests(SettingHarness):
    """Work the owner is asked whether to do: an agent neither takes it nor moves it out of
    triage but to a cancel, while the question stands on it or, for work with no basis,
    over it; a person's claim or move is their answer. An acceptance an agent's claim or
    move makes alone is marked in the summary of decisions: an assignment, and a task in
    accepted goals that nobody triaged."""

    def setUp(self) -> None:
        super().setUp()
        self.goal = self.filed("The owner's goal", kind="goal", by=calls.browser())

    def proposed(self, title: str) -> tuple[str, str]:
        """A goal the agent proposes at a setting that keeps it for the owner, and its question."""

        answer = self.tool("create_work_item", space="ALPHA", title=title, kind="goal")
        return str(answer["reference"]), str(answer["waits_for_owner"]["question"])

    def waiting_task(self, title: str) -> tuple[str, str]:
        """At the manual set, a task the agent files in the owner's goal, and its question."""

        answer = self.tool("create_work_item", space="ALPHA", title=title, parent=self.goal)
        return str(answer["reference"]), str(answer["waits_for_owner"]["question"])

    def untriaged(self, title: str) -> str:
        """A task the owner put in their goal and left in triage: nobody triaged it."""

        with calls.bind(calls.browser(), "create_work_item"):
            created = service.create_work_item(
                self.conn, space="ALPHA", title=title, parent=self.goal, state="triage"
            )
        self.conn.commit()
        self.assertEqual(("triage", None), (created["state"]["category"], created["acceptance"]))
        return str(created["reference"])

    def refusal(self, write: functools.partial) -> tuple[int, str, str]:
        """The status, code and text a write is refused with, nothing kept."""

        with self.assertRaises(REFUSED) as refused:
            write()
        status, body = api.error_response(refused.exception)
        return status, body["error"]["code"], body["error"]["message"]

    def where(self, reference: str) -> tuple[str, str | None]:
        card = self.card(reference)
        basis = card["acceptance"]["basis"] if card["acceptance"] else None
        return card["state"]["category"], basis

    def described(self, name: str) -> str:
        [tool] = [entry for entry in tools.TOOLS if entry["name"] == name]
        return str(tool["description"])

    def test_an_item_the_owner_has_not_decided_is_not_claimed(self) -> None:
        goal, held = self.returned_goal()
        [question] = self.owners_list()
        under = self.filed("Work filed under the goal that came back", parent=goal)
        self.assertEqual(("triage", None), self.where(under))
        before = self.counts()
        for force in (False, True):
            with self.subTest(force=force):
                self.assertEqual(
                    (
                        409,
                        "workflow_guard",
                        f"[acceptance_question] the owner has not decided whether {under} is to"
                        f" be done (question {question}): {TAKE_AFTER}",
                    ),
                    self.refusal(
                        functools.partial(self.tool, "claim_work_item", id=under, force=force)
                    ),
                )
        self.assertEqual(before, self.counts(), "nothing written")
        # Accepted work under the goal stays with its holder, who takes its steps.
        step = self.card(held)["checklist"][0]["id"]
        with calls.bind(OTHER, "claim_work_item_checklist_item"):
            service.claim_checklist_item(self.conn, held, step, author="claude")
        self.conn.commit()
        self.assertEqual("inherited", self.where(held)[1])
        # Once the owner takes the goal on, the agent takes the work under it.
        self.answer(question, "do")
        claimed = self.tool("claim_work_item", id=under)
        self.assertEqual(("active", "inherited"), self.where(under))
        self.assertEqual("ready", claimed["started"]["from"])
        # The tool says so before the agent calls.
        self.assertIn(
            "Refused while the owner has not answered whether the item, or the goal or stage"
            " over an item not yet accepted, is to be done (acceptance_question).",
            self.described("claim_work_item"),
        )

    def test_a_persons_claim_is_their_answer_and_the_goals_question_stays(self) -> None:
        goal, question = self.proposed("A goal the agent proposes")
        under = self.filed("Work under the proposed goal", parent=goal)
        self.person("/api/planning/work-item/claim", id=under)
        self.assertEqual(("active", "owner"), self.where(under))
        self.assertEqual("pending", self.request(question)["status"])
        self.assertEqual([], self.events(goal, "action_dropped"))
        self.assertEqual([question], self.owners_list())

    def test_an_agent_does_not_move_an_item_the_owner_has_not_decided(self) -> None:
        self.at(participation.MANUAL)
        task, asked = self.waiting_task("A new task in the goal")
        goal, proposed = self.proposed("A goal the agent proposes")
        under = self.filed("Work under the proposed goal", parent=goal)
        before = self.counts()
        for reference, question in ((task, asked), (under, proposed)):
            for force in (False, True):
                with self.subTest(item=reference, force=force):
                    move = {"state": "ready", "acceptance": "assignment", "force": force}
                    status, code, message = self.refusal(
                        functools.partial(
                            self.tool, "apply_work_item_changes", id=reference, transition=move
                        )
                    )
                    self.assertEqual((409, "workflow_guard"), (status, code))
                    self.assertIn(
                        f"[acceptance_question] the owner has not decided whether {reference}"
                        f" is to be done (question {question}): {WAIT_FOR}",
                        message,
                    )
        self.assertEqual(before, self.counts(), "nothing written")
        # A cancel goes before the answer and ends what waited on it.
        [action] = self.waiting_on(task)
        self.tool(
            "apply_work_item_changes",
            id=task,
            summary=SUMMARY,
            transition={"state": "cancelled", "reason": REASON},
        )
        self.assertEqual("cancelled", self.where(task)[0])
        stored = self.request(asked)
        self.assertEqual(
            ("expired", "item_cancelled"), (stored["status"], stored["expired_reason"])
        )
        self.assertEqual("dropped", self.action(action.id)["outcome"])
        self.assertIn(
            "While the owner has not answered whether an item is to be done, only a cancel"
            " moves it out of triage (acceptance_question).",
            self.described("apply_work_item_changes"),
        )

    def test_an_open_question_is_the_one_refusal_and_it_says_to_wait(self) -> None:
        # The first advice of `[acceptance]` (pass an assignment) would meet this refusal
        # again, so while the question stands the refusal names only the answer to wait for.
        # The question is the owner's over the goal, which has no basis, and so over the task.
        goal, asked = self.proposed("A goal the agent proposes")
        task = self.filed("Work under the proposed goal", parent=goal)
        self.assertEqual(("triage", None), self.where(task))
        before = self.counts()
        for move in ({"state": "ready"}, {"state": "ready", "acceptance": "assignment"}):
            with self.subTest(move=move):
                status, code, message = self.refusal(
                    functools.partial(
                        self.tool, "apply_work_item_changes", id=task, transition=move
                    )
                )
                self.assertEqual((409, "workflow_guard"), (status, code))
                self.assertEqual(
                    f"transition: [acceptance_question] the owner has not decided whether {task}"
                    f" is to be done (question {asked}): {WAIT_FOR}",
                    message,
                )
        self.assertEqual(before, self.counts(), "nothing written")

    def test_no_open_question_keeps_the_acceptance_refusal_and_its_advice(self) -> None:
        # Control: with nothing asked about the item, its move to ready is refused as before.
        task = self.filed("A task nobody asked the owner about")
        self.assertEqual(("triage", None), self.where(task))
        self.assertEqual([], self.owners_list())
        status, code, message = self.refusal(
            functools.partial(
                self.tool, "apply_work_item_changes", id=task, transition={"state": "ready"}
            )
        )
        self.assertEqual((409, "workflow_guard"), (status, code))
        self.assertEqual(
            f"transition: [acceptance] {task} is not accepted: pass acceptance assignment for work"
            " you were asked to do, or leave it to the owner to accept",
            message,
        )

    def test_a_persons_move_is_their_answer(self) -> None:
        self.at(participation.MANUAL)
        task, asked = self.waiting_task("A task the owner takes on")
        [action] = self.waiting_on(task)
        self.person("/api/planning/work-item/apply", id=task, transition={"state": "ready"})
        self.assertEqual(("ready", "inherited"), self.where(task))
        stored = self.request(asked)
        self.assertEqual(("expired", "withdrawn"), (stored["status"], stored["expired_reason"]))
        self.assertEqual("dropped", self.action(action.id)["outcome"])
        self.assertEqual(
            [f"task_in_goal: {service.TAKEN_BY_OWNER}"], self.events(task, "action_dropped")
        )
        self.assertEqual([], self.owners_list())

    def settled_by_the_owner(self, task: str, asked: str, action: str) -> None:
        """The question whether to do `task` ended withdrawn, the write waiting on it dropped
        as taken by the owner, and nothing left in the owner's list."""

        stored = self.request(asked)
        self.assertEqual(("expired", "withdrawn"), (stored["status"], stored["expired_reason"]))
        self.assertEqual("dropped", self.action(action)["outcome"])
        self.assertEqual(
            [f"task_in_goal: {service.TAKEN_BY_OWNER}"], self.events(task, "action_dropped")
        )
        self.assertEqual([], self.owners_list())

    def test_a_persons_claim_of_the_task_is_their_answer(self) -> None:
        self.at(participation.MANUAL)
        task, asked = self.waiting_task("A task the owner takes")
        [action] = self.waiting_on(task)
        self.person("/api/planning/work-item/claim", id=task)
        self.assertEqual(("active", "inherited"), self.where(task))
        self.settled_by_the_owner(task, asked, action.id)

    def test_a_persons_putting_off_is_their_answer(self) -> None:
        self.at(participation.MANUAL)
        task, asked = self.waiting_task("A task the owner puts off")
        [action] = self.waiting_on(task)
        self.person("/api/planning/work-item/defer", id=task, until=UNTIL, reason="not this week")
        self.assertEqual(("deferred", None), self.where(task))
        self.settled_by_the_owner(task, asked, action.id)

    def test_a_persons_acceptance_of_the_goal_answers_the_work_it_takes_along(self) -> None:
        self.at(participation.MANUAL)
        task, asked = self.waiting_task("A task waiting in the goal")
        [action] = self.waiting_on(task)
        # The owner puts the goal off and then takes it on again: the task in triage
        # under it is accepted with it.
        self.person("/api/planning/work-item/defer", id=self.goal, until=UNTIL, reason="later")
        self.assertEqual("pending", self.request(asked)["status"])
        self.person("/api/planning/work-item/apply", id=self.goal, transition={"state": "ready"})
        self.assertEqual(("ready", "inherited"), self.where(task))
        self.settled_by_the_owner(task, asked, action.id)

    def back_in_triage(self) -> None:
        """At the manual set with the goals an agent proposes left to it: the owner's goal,
        put off before what is done then could be chosen and brought back by the sweep, lies in
        triage asked about by nobody, so an agent may take it on by an assignment."""

        participation.write_value(self.conn, self.space, "proposed_goal", participation.AGENT)
        self.conn.commit()
        self.person("/api/planning/work-item/defer", id=self.goal, until=UNTIL, reason="later")
        then_not_chosen(self.conn, self.item_id(self.goal))
        with mock.patch.object(leases, "utc_now", lambda: CAME):
            self.assertEqual({sweep.RETURNS: 1}, sweep.run_pass(self.conn).changed)
        self.conn.commit()
        self.assertEqual(("triage", None), self.where(self.goal))
        self.assertEqual([], self.waiting_on(self.goal))

    def take_on_the_goal(self) -> list[str]:
        """The agent takes the goal back in triage on by an assignment; the answer's warnings."""

        answer = self.tool(
            "apply_work_item_changes",
            id=self.goal,
            transition={"state": "ready", "acceptance": "assignment"},
        )
        self.assertEqual("assignment", self.card(self.goal)["acceptance"]["basis"])
        return list(answer.get("warnings", []))

    def test_an_agents_acceptance_of_the_goal_leaves_the_task_the_owner_is_asked_about(
        self,
    ) -> None:
        self.at(participation.MANUAL)
        task, asked = self.waiting_task("A task waiting in the goal")
        [action] = self.waiting_on(task)
        self.back_in_triage()
        self.assertEqual("pending", self.request(asked)["status"])
        beside = self.filed("Work filed in the goal while it lay in triage", parent=self.goal)
        self.assertEqual(([], ("triage", None)), (self.waiting_on(beside), self.where(beside)))
        warnings = self.take_on_the_goal()
        # The agent's word was about the goal: the task asked about waits for the answer,
        # and the work asked about by nobody is taken on with the goal.
        self.assertEqual(
            [
                f"{task} stays in triage: the owner has not decided whether it is to be done"
                f" (question {asked})"
            ],
            warnings,
        )
        self.assertEqual(("triage", None), self.where(task))
        self.assertEqual(("ready", "inherited"), self.where(beside))
        self.assertEqual("pending", self.request(asked)["status"])
        self.assertIsNone(self.action(action.id)["outcome"])
        self.assertEqual([asked], self.owners_list())
        # The owner's answer is carried out: the task is taken on in the goal.
        self.assertEqual("carried_out", self.answer(asked, "do")["carried_out"])
        self.assertEqual(("ready", "inherited"), self.where(task))
        self.assertEqual("carried_out", self.action(action.id)["outcome"])
        self.assertEqual(([], []), (self.events(task, "action_dropped"), self.owners_list()))

    def test_an_agents_acceptance_of_the_goal_stops_at_a_stage_the_owner_is_asked_about(
        self,
    ) -> None:
        self.at(participation.MANUAL)
        self.back_in_triage()
        participation.write_value(self.conn, self.space, "proposed_goal", participation.HUMAN)
        self.conn.commit()
        stage, asked = self.proposed("A goal the agent proposes and then files in the goal")
        self.tool("apply_work_item_changes", id=stage, update={"parent": self.goal})
        under = str(
            self.tool("create_work_item", space="ALPHA", title="Work in the stage", parent=stage)[
                "reference"
            ]
        )
        self.assertEqual(
            (self.item_id(self.goal), ("triage", None)),
            (self.card(stage)["parent_id"], self.where(under)),
        )
        warnings = self.take_on_the_goal()
        self.assertEqual(
            [
                f"{stage} stays in triage: the owner has not decided whether it is to be done"
                f" (question {asked})"
            ],
            warnings,
        )
        # The stage left in triage stops the descent: the work in it waits with it.
        self.assertEqual(
            (("triage", None), ("triage", None)), (self.where(stage), self.where(under))
        )
        self.assertEqual("pending", self.request(asked)["status"])
        # The owner's answer takes the stage on, and the work in it with it.
        self.assertEqual("carried_out", self.answer(asked, "do")["carried_out"])
        self.assertEqual("inherited", self.card(stage)["acceptance"]["basis"])
        self.assertEqual(("ready", "inherited"), self.where(under))
        self.assertEqual([], self.owners_list())

    def test_an_assignment_an_agent_takes_on_is_summarised(self) -> None:
        finding = self.filed("A finding the agent is asked to do")
        claimed = self.tool("claim_work_item", id=finding)
        self.assertEqual("triage", claimed["started"]["from"])
        own = self.filed("A goal of the agent's own", kind="goal")
        self.tool(
            "apply_work_item_changes",
            id=own,
            transition={"state": "ready", "acceptance": "assignment"},
        )
        self.assertEqual(("active", "assignment"), self.where(finding))
        self.assertEqual("assignment", self.card(own)["acceptance"]["basis"])
        self.assertEqual(
            [
                ("assignment", own, f"accepted {own}"),
                ("assignment", finding, f"accepted {finding}"),
            ],
            self.decided(),
        )
        marked = [
            tuple(row)
            for row in self.conn.execute(
                "SELECT e.action, e.detail FROM agent_decisions d JOIN work_item_events e"
                " ON e.id = d.event_id ORDER BY e.id"
            )
        ]
        self.assertEqual([("accepted", "assignment"), ("accepted", "assignment")], marked)

    def test_an_assignment_does_not_go_past_the_owners_question(self) -> None:
        # The agent's own goal waits for the owner: naming an assignment does not take it on.
        goal, question = self.proposed("A goal waiting for the owner")
        move = {"state": "ready", "acceptance": "assignment"}
        status, code, message = self.refusal(
            functools.partial(self.tool, "apply_work_item_changes", id=goal, transition=move)
        )
        self.assertEqual((409, "workflow_guard"), (status, code))
        self.assertIn(f"(question {question}): {WAIT_FOR}", message)
        # Nor does a claim by number of a task that waits in triage, or a claim sent
        # with the creation that leaves it waiting there.
        self.at(participation.MANUAL)
        task, asked = self.waiting_task("A task waiting for the owner")
        self.assertEqual(
            (409, "workflow_guard"),
            self.refusal(functools.partial(self.tool, "claim_work_item", id=task))[:2],
        )
        before = self.counts()
        status, code, message = self.refusal(
            functools.partial(
                self.tool,
                "create_work_item",
                space="ALPHA",
                title="Filed and claimed at once",
                parent=self.goal,
                claim=True,
            )
        )
        self.assertEqual((409, "workflow_guard"), (status, code))
        self.assertTrue(message.startswith("claim: [acceptance_question]"), message)
        self.assertIn(TAKE_AFTER, message)
        self.assertEqual(before, self.counts(), "nothing created")
        self.assertEqual([], self.decided())
        self.assertEqual("pending", self.request(asked)["status"])

    def test_a_task_nobody_triaged_waits_when_moved_into_work_at_manual(self) -> None:
        self.at(participation.MANUAL)
        task = self.untriaged("A task left in triage")
        moved = self.tool("apply_work_item_changes", id=task, transition={"state": "ready"})
        self.assertEqual(("triage", None), self.where(task))
        [action] = self.waiting_on(task)
        waits = moved["waits_for_owner"]
        self.assertEqual(
            ("task_in_goal", action.id, f"accepted {task} under {self.goal}"),
            (waits["point"], waits["action"], waits["what"]),
        )
        self.assertEqual(
            ("accept", {"parent": self.item_id(self.goal)}), (action.kind, action.params)
        )
        self.assertEqual("task", self.request(waits["question"])["purpose"])
        # Its answer takes it on with the goal.
        self.answer(waits["question"], "do")
        self.assertEqual(("ready", "inherited"), self.where(task))
        # An assignment passes the gate, and is summarised as one.
        named = self.untriaged("A task the agent was asked to do")
        answer = self.tool(
            "apply_work_item_changes",
            id=named,
            transition={"state": "ready", "acceptance": "assignment"},
        )
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual(("ready", "inherited"), self.where(named))
        assigned = ("assignment", named, f"accepted {named} under {self.goal}")
        self.assertEqual([assigned], self.decided())
        # Left to the agent, the move takes it on and is summarised.
        self.at(participation.DEFAULT)
        left = self.untriaged("A task the agent takes on")
        self.tool("apply_work_item_changes", id=left, transition={"state": "ready"})
        self.assertEqual(("ready", "inherited"), self.where(left))
        self.assertEqual(
            [("task_in_goal", left, f"accepted {left} under {self.goal}"), assigned],
            self.decided(),
        )

    def test_an_agents_move_on_an_assignment_in_a_goal_is_summarised_at_any_setting(
        self,
    ) -> None:
        for name in participation.SETS:
            with self.subTest(setting=name):
                self.at(name)
                task = self.untriaged(f"A task the agent is asked to do at {name}")
                answer = self.tool(
                    "apply_work_item_changes",
                    id=task,
                    transition={"state": "ready", "acceptance": "assignment"},
                )
                self.assertNotIn("waits_for_owner", answer)
                # The order of bases gives the basis; the agent's word gives the mark.
                self.assertEqual(("ready", "inherited"), self.where(task))
                self.assertEqual([("assignment", "accepted", "inherited")], self.marked(task))
                self.assertEqual(
                    ("assignment", task, f"accepted {task} under {self.goal}"), self.decided()[0]
                )

    def test_an_agents_claim_of_work_put_off_in_a_goal_is_summarised_at_any_setting(
        self,
    ) -> None:
        for name in participation.SETS:
            with self.subTest(setting=name):
                self.at(name)
                task = self.untriaged(f"A task the owner put off at {name}")
                self.person(
                    "/api/planning/work-item/defer", id=task, until=UNTIL, reason="not this week"
                )
                self.assertEqual(("deferred", None), self.where(task))
                claimed = self.tool("claim_work_item", id=task)
                self.assertEqual("deferred", claimed["started"]["from"])
                # A claim is the agent's assignment: inside the goal it is still one.
                self.assertEqual(("active", "inherited"), self.where(task))
                self.assertEqual([("assignment", "accepted", "inherited")], self.marked(task))
                self.assertEqual(
                    ("assignment", task, f"accepted {task} under {self.goal}"), self.decided()[0]
                )

    def test_an_agents_claim_of_a_task_nobody_triaged_is_summarised_at_any_setting(
        self,
    ) -> None:
        expected = []
        for name in (
            participation.MINIMAL,
            participation.DEFAULT,
            participation.MAXIMAL,
            participation.MANUAL,
        ):
            with self.subTest(setting=name):
                self.at(name)
                task = self.untriaged(f"A task left in triage at {name}")
                self.tool("claim_work_item", id=task)
                self.assertEqual(("active", "inherited"), self.where(task))
                expected.insert(0, ("task_in_goal", task, f"accepted {task} under {self.goal}"))
                self.assertEqual(expected, self.decided())
        # The owner's claim is no decision of an agent's.
        task = self.untriaged("A task the owner takes")
        self.person("/api/planning/work-item/claim", id=task)
        self.assertEqual(("active", "inherited"), self.where(task))
        self.assertEqual(expected, self.decided())


#: Why the agent removes or rewrites a step of a goal in these scenarios.
STEPS_REASON = "the release covers it"


class ConditionTests(SettingHarness):
    """An agent's change of the steps of a goal: adding and ticking are free; removing or
    rewording one needs `checklist_reason`, and by the owner's setting it is made and
    marked `condition`, or it waits on the question `condition`, whose answers `allow` and
    `keep` make it or leave the steps. A step that only clarifies its wording is written at
    once at any setting and marked. The goal is the owner's, with the steps X and Y."""

    def goal(self, title: str = "The owner's goal") -> tuple[str, dict[str, str]]:
        """A goal of the owner's with the steps X and Y: its reference, and each step's id."""

        goal = self.filed(title, kind="goal", by=calls.browser())
        self.person("/api/planning/work-item/apply", id=goal, checklist=["X", "Y"])
        return goal, {step["text"]: step["id"] for step in self.card(goal)["checklist"]}

    def steps(self, reference: str) -> list[str]:
        return [str(step["text"]) for step in self.card(reference)["checklist"]]

    def edit(self, reference: str, steps: list[object], **more: object) -> dict:
        return self.tool("apply_work_item_changes", id=reference, checklist=steps, **more)

    def waiting_change(self) -> tuple[str, dict]:
        """At the default set, the agent rewords Y and adds Z: the goal and the wait."""

        self.at(participation.DEFAULT)
        goal, ids = self.goal()
        answer = self.edit(
            goal,
            [{"id": ids["Y"], "text": "Y said anew"}, "Z"],
            checklist_reason=STEPS_REASON,
        )
        return goal, answer["waits_for_owner"]

    def test_long_removals_count_hidden_lines_and_keep_the_reason(self) -> None:
        self.at(participation.DEFAULT)
        goal = self.filed("A long list", kind="goal", by=calls.browser())
        steps = [f"{i} " + "x" * 900 for i in range(12)]
        self.person("/api/planning/work-item/apply", id=goal, checklist=steps)
        waits = self.edit(goal, [], checklist_reason=STEPS_REASON)["waits_for_owner"]
        prompt = self.request(waits["question"])["prompt"]
        self.assertLessEqual(len(prompt), 8000)
        shown = [line for line in prompt.splitlines() if line.startswith("- ")]
        self.assertGreater(len(shown), 0)
        self.assertEqual([f"- remove «{text}»" for text in steps[: len(shown)]], shown)
        self.assertIn(f"({len(steps) - len(shown)} more line(s) not shown: see {goal})", prompt)
        self.assertIn(STEPS_REASON, prompt)

    def test_an_agent_removes_a_condition_when_it_decides(self) -> None:
        self.at(participation.MINIMAL)
        goal, ids = self.goal()
        answer = self.edit(goal, [{"id": ids["Y"], "text": "Y"}], checklist_reason=STEPS_REASON)
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual(["Y"], self.steps(goal))
        self.assertEqual(["X"], self.events(goal, "checklist_removed"))
        self.assertEqual(f"1: {STEPS_REASON}", self.events(goal, "checklist_replaced")[-1])
        self.assertEqual(([], []), (self.waiting_on(goal), self.owners_list()))
        self.assertEqual([("condition", goal, f"removed step «X»: {STEPS_REASON}")], self.decided())

    def test_removing_or_rewriting_a_condition_waits_and_adding_does_not(self) -> None:
        self.at(participation.DEFAULT)
        goal, ids = self.goal()
        sent = [{"id": ids["Y"], "text": "Y said anew"}, "Z"]
        # Without its reason the change is refused before anything is written.
        before = (self.counts(), self.card(goal)["revision"])
        with self.assertRaises(REFUSED) as refused:
            self.edit(goal, sent)
        status, body = api.error_response(refused.exception)
        self.assertEqual(
            (
                400,
                "checklist: [checklist] removing or rewriting a step needs checklist_reason,"
                ' such as "checklist_reason": "MAIN-12 covers it"; a step that only says the'
                ' same better goes by its id with "clarifies": true',
            ),
            (status, body["error"]["message"]),
        )
        self.assertEqual(before, (self.counts(), self.card(goal)["revision"]))
        answer = self.edit(goal, sent, checklist_reason=STEPS_REASON)
        # Z is added, X stands where it stood, and Y keeps its text until the owner answers.
        self.assertEqual(["X", "Y", "Z"], self.steps(goal))
        self.assertEqual([], self.events(goal, "checklist_removed"))
        waits = answer["waits_for_owner"]
        [action] = self.waiting_on(goal)
        self.assertEqual(
            {
                "action": action.id,
                "point": "condition",
                "question": waits["question"],
                "what": f"removed step «X»; rewrote step «Y» → «Y said anew»: {STEPS_REASON}",
            },
            waits,
        )
        self.assertEqual(STEPS_REASON, action.reason)
        question = self.request(waits["question"])
        self.assertEqual(("condition", action.id), (question["purpose"], question["action_id"]))
        for said in ("«X»", "«Y» → «Y said anew»", STEPS_REASON):
            self.assertIn(said, question["prompt"])
        [choice] = json.loads(question["fields_json"])
        self.assertEqual(
            [("allow", True), ("keep", False)],
            [(option["id"], bool(option.get("recommended"))) for option in choice["options"]],
        )
        self.assertEqual(
            {
                "removed": [{"id": ids["X"], "text": "X"}],
                "rewritten": [{"id": ids["Y"], "from": "Y", "to": "Y said anew"}],
            },
            requests.get(self.conn, waits["question"])["action"]["proposed"],
        )
        self.assertEqual([waits["question"]], self.owners_list())
        self.assertEqual([], self.decided())
        # Adding alone asks nothing and needs no reason.
        added = self.edit(goal, ["X", "Y", "Z", "W"])
        self.assertNotIn("waits_for_owner", added)
        self.assertEqual(["X", "Y", "Z", "W"], self.steps(goal))
        self.assertEqual([waits["question"]], self.owners_list())

    def test_allow_applies_the_removed_and_rewritten_steps(self) -> None:
        goal, waits = self.waiting_change()
        record = self.answer(waits["question"], "allow")
        self.assertEqual("carried_out", record["carried_out"])
        self.assertEqual(["Y said anew", "Z"], self.steps(goal))
        self.assertEqual(["X", "Y"], self.events(goal, "checklist_removed"))
        self.assertEqual(
            f"2: {STEPS_REASON}; as asked by claude (session session-a)",
            self.events(goal, "checklist_replaced")[-1],
        )
        self.assertEqual(
            "The owner approved the proposal: change the steps.", self.told_of(waits["question"])
        )
        self.assertEqual("carried_out", self.action(waits["action"])["outcome"])
        # The owner made it: nothing goes into the summary of agent decisions.
        self.assertEqual([], self.decided())
        # In another run the owner keeps the steps.
        kept, ids = self.goal("Another goal of the owner's")
        question = self.edit(
            kept,
            [{"id": ids["Y"], "text": "Y said anew"}, "Z"],
            checklist_reason=STEPS_REASON,
        )["waits_for_owner"]["question"]
        record = self.answer(question, "keep")
        self.assertEqual("declined", record["carried_out"])
        self.assertEqual(["X", "Y", "Z"], self.steps(kept))
        self.assertEqual([], self.events(kept, "checklist_removed"))
        self.assertEqual(
            "The owner decided otherwise: the proposal was to change the steps, the owner"
            " chose to keep the steps as they are.",
            self.told_of(question),
        )
        self.assertEqual(([], []), (self.waiting_on(kept), self.owners_list()))

    def test_a_clarified_condition_is_written_at_once_and_summarised(self) -> None:
        self.at(participation.MANUAL)
        goal, ids = self.goal()
        answer = self.edit(
            goal, ["X", {"id": ids["Y"], "text": "Y, said better", "clarifies": True}]
        )
        self.assertNotIn("waits_for_owner", answer)
        self.assertEqual(["X", "Y, said better"], self.steps(goal))
        self.assertEqual(([], []), (self.waiting_on(goal), self.owners_list()))
        self.assertEqual(["Y"], self.events(goal, "checklist_removed"))
        self.assertEqual("2, clarified 2", self.events(goal, "checklist_replaced")[-1])
        self.assertEqual(
            [("condition", goal, "clarified step «Y» → «Y, said better»")], self.decided()
        )
        # A step that is none of the item's, named by its id with a new text, is refused.
        before = (self.counts(), self.card(goal)["revision"])
        for sent in (
            [{"text": "X", "clarifies": True}, "Y, said better"],
            [{"id": ids["X"], "text": "X", "clarifies": True}, "Y, said better"],
            [
                "X",
                "Y, said better",
                {"id": "00000000-0000-4000-8000-000000000000", "text": "Z", "clarifies": True},
            ],
        ):
            with self.subTest(sent=sent):
                with self.assertRaises(REFUSED) as refused:
                    self.edit(goal, sent)
                self.assertEqual(
                    "checklist: [checklist] clarifies marks a step of this item named by its id"
                    " with a new text",
                    api.error_response(refused.exception)[1]["error"]["message"],
                )
                self.assertEqual(before, (self.counts(), self.card(goal)["revision"]))

    # -- a change that follows the owner's answer ------------------------------------

    def follow(self, reference: str, steps: list[object], following: str) -> dict:
        return self.tool(
            "apply_work_item_changes",
            id=reference,
            checklist={"items": steps, "following": following},
            checklist_reason=STEPS_REASON,
        )

    def test_a_removal_following_the_owners_answer_asks_nothing_again(self) -> None:
        self.at(participation.DEFAULT)
        goal, ids = self.goal()
        stage = self.filed("A stage of it", kind="stage", parent=goal, by=calls.browser())
        self.person("/api/planning/work-item/apply", id=stage, checklist=["X", "Y"])
        stage_ids = {step["text"]: step["id"] for step in self.card(stage)["checklist"]}
        elsewhere = self.filed("A review elsewhere", kind="goal", by=calls.browser())
        # On the goal itself, on the goal over the stage, and elsewhere naming the stage.
        for reference, keep, question in (
            (goal, ids["Y"], self.owners_question(goal)),
            (stage, stage_ids["Y"], self.owners_question(goal)),
            (stage, stage_ids["Y"], self.owners_question(elsewhere, prompt=f"Keep {stage}?")),
        ):
            with self.subTest(reference=reference, question=question):
                if self.steps(reference) != ["X", "Y"]:
                    self.person("/api/planning/work-item/apply", id=reference, checklist=["X", "Y"])
                    keep = {step["text"]: step["id"] for step in self.card(reference)["checklist"]}[
                        "Y"
                    ]
                answer = self.follow(reference, [{"id": keep, "text": "Y"}], question)
                self.assertNotIn("waits_for_owner", answer)
                self.assertEqual(["Y"], self.steps(reference))
                self.assertEqual(([], []), (self.waiting_on(reference), self.owners_list()))
                self.assertEqual(
                    f"1, following question {question}: {STEPS_REASON}",
                    self.events(reference, "checklist_replaced")[-1],
                )
                self.assertIn(
                    (
                        "condition",
                        reference,
                        f"removed step «X»: {STEPS_REASON} following question {question}",
                    ),
                    self.decided(),
                )

    def test_following_needs_the_owners_answer_that_covers_the_item(self) -> None:
        self.at(participation.DEFAULT)
        goal, ids = self.goal()
        elsewhere = self.filed("A review elsewhere", kind="goal", by=calls.browser())
        by_agent = self.owners_question(goal, by=OTHER)
        with calls.bind(AGENT, "create_work_item_request"):
            still_open = str(
                requests.create(
                    self.conn, goal, kind="question", prompt="Which road?", fields=FIELDS
                )["request_id"]
            )
        self.conn.commit()
        unrelated = self.owners_question(elsewhere)
        # A reference that only begins with the goal's names another item.
        longer = self.owners_question(elsewhere, prompt=f"Keep {goal}7?")
        before = (self.counts(), self.card(goal)["revision"])
        for named in (by_agent, still_open, unrelated, longer, "no-such-question"):
            with self.subTest(named=named):
                with self.assertRaises(REFUSED) as refused:
                    self.follow(goal, [{"id": ids["Y"], "text": "Y"}], named)
                status, body = api.error_response(refused.exception)
                self.assertEqual((400, "invalid_request"), (status, body["error"]["code"]))
                self.assertEqual(
                    "checklist: [participation] following names no answered question of the"
                    " owner on this item, above it or naming it",
                    body["error"]["message"],
                )
                self.assertEqual(before, (self.counts(), self.card(goal)["revision"]))
        # Beside a change that removes and rewords nothing, it is refused as well.
        answered = self.owners_question(goal)
        before = (self.counts(), self.card(goal)["revision"])
        with self.assertRaises(REFUSED) as added:
            self.follow(goal, ["X", "Y", "Z"], answered)
        self.assertIn(
            "[participation] following names the owner's answer an agent's removal",
            str(added.exception),
        )
        self.assertEqual(before, (self.counts(), self.card(goal)["revision"]))

    def test_a_tasks_steps_and_a_persons_change_never_wait_for_the_owner(self) -> None:
        self.at(participation.MANUAL)
        task = self.filed("The owner's task", by=calls.browser())
        self.person("/api/planning/work-item/apply", id=task, checklist=["X", "Y"])
        self.edit(task, ["Y"], checklist_reason=STEPS_REASON)
        self.assertEqual(["Y"], self.steps(task))
        goal, _ids = self.goal()
        self.person("/api/planning/work-item/apply", id=goal, checklist=["Y2"])
        self.assertEqual(["Y2"], self.steps(goal))
        self.assertEqual(([], []), (self.owners_list(), self.decided()))
        # The reason goes with a checklist only.
        with self.assertRaises(REFUSED) as refused:
            self.tool("apply_work_item_changes", id=goal, summary=SUMMARY, checklist_reason="why")
        self.assertIn("send it with checklist", str(refused.exception))


class GoalCloseTests(SettingHarness):
    """An agent's confirmation of a goal whose work is all closed: by the owner's setting
    it completes the goal, marked `goal_close`, or the steps and the summary it sent are
    written and the close waits on the owner's question `confirm` of the goal's period of
    waiting, whose answers `confirm` and `leave` make it or leave it to the next session."""

    def period(self, goal: str) -> sqlite3.Row:
        return self.conn.execute(
            "SELECT * FROM work_item_confirmations WHERE work_item_id = ?", (self.item_id(goal),)
        ).fetchone()

    def test_an_agent_confirms_a_goal_by_the_default(self) -> None:
        goal = self.awaiting()
        answer = self.confirm(goal)
        self.assertNotIn("waits_for_owner", answer)
        card = self.card(goal)
        self.assertEqual(
            ("completed", CLOSE_SUMMARY["done"]),
            (card["state"]["category"], card["summary"]["done"]),
        )
        self.assertEqual([("goal_close", goal, f"close {goal}")], self.decided())

    def test_a_goal_close_waits_for_the_owner_at_maximal(self) -> None:
        self.at(participation.MAXIMAL)
        goal = self.awaiting()
        waits = self.confirm(goal)["waits_for_owner"]
        card = self.card(goal)
        self.assertEqual(
            ("awaiting_confirmation", [True], CLOSE_SUMMARY["done"]),
            (
                card["container_state"],
                [step["done"] for step in card["checklist"]],
                card["summary"]["done"],
            ),
        )
        [action] = self.waiting_on(goal)
        self.assertEqual(
            {
                "action": action.id,
                "point": "goal_close",
                "question": waits["question"],
                "what": f"close {goal}",
            },
            waits,
        )
        question = self.request(waits["question"])
        self.assertEqual(("confirm", action.id), (question["purpose"], question["action_id"]))
        self.assertIn(CLOSE_SUMMARY["done"], question["prompt"])
        self.assertEqual(
            {"summary": CLOSE_SUMMARY},
            requests.get(self.conn, waits["question"])["action"]["proposed"],
        )
        self.assertEqual(waits["question"], self.period(goal)["request_id"])
        self.assertEqual([], self.decided())
        # Past the hold, the sweep asks no second question: the period's is asked.
        with mock.patch.object(leases, "utc_now", lambda: NOW + timedelta(days=2)):
            self.assertEqual(0, closing.sweep_confirmations(self.conn, limit=10))
        self.conn.commit()
        self.assertEqual([waits["question"]], self.owners_list())

    def test_a_goal_close_waits_on_the_question_the_sweep_asked(self) -> None:
        self.at(participation.MAXIMAL)
        goal = self.awaiting()
        with mock.patch.object(leases, "utc_now", lambda: NOW + timedelta(days=2)):
            self.assertEqual(1, closing.sweep_confirmations(self.conn, limit=10))
        self.conn.commit()
        [asked] = self.owners_list()
        waits = self.confirm(goal)["waits_for_owner"]
        self.assertEqual(asked, waits["question"])
        self.assertEqual(waits["action"], self.request(asked)["action_id"])
        self.assertEqual([asked], self.owners_list())
        record = self.answer(asked, "confirm")
        self.assertEqual("carried_out", record["carried_out"])
        self.assertEqual(CLOSE_SUMMARY["done"], self.card(goal)["summary"]["done"])

    def test_the_owner_confirms_the_agents_close(self) -> None:
        self.at(participation.MAXIMAL)
        goal = self.awaiting()
        waits = self.confirm(goal)["waits_for_owner"]
        record = self.answer(waits["question"], "confirm")
        self.assertEqual("carried_out", record["carried_out"])
        card = self.card(goal)
        self.assertEqual(
            ("completed", CLOSE_SUMMARY["done"]),
            (card["state"]["category"], card["summary"]["done"]),
        )
        self.assertEqual("carried_out", self.action(waits["action"])["outcome"])
        self.assertEqual(
            "The owner approved the proposal: complete it.", self.told_of(waits["question"])
        )
        self.assertEqual([], self.decided())
        # In another run the owner leaves it to the next session, as the sweep's question does.
        left = self.awaiting("Another goal of the owner's")
        question = self.confirm(left)["waits_for_owner"]["question"]
        record = self.answer(question, "leave")
        self.assertEqual("declined", record["carried_out"])
        self.assertEqual("awaiting_confirmation", self.card(left)["container_state"])
        self.assertEqual(
            "The owner decided otherwise: the proposal was to complete it, the owner chose to"
            " leave it open.",
            self.told_of(question),
        )
        self.assertIsNotNone(self.period(left)["left_at"])
        notices = self.conn.execute(
            "SELECT scope FROM work_item_waiting_notices WHERE work_item_id = ?"
            " AND delivered_call IS NULL",
            (self.item_id(left),),
        ).fetchall()
        self.assertIn("space", [str(row[0]) for row in notices])

    def test_a_close_that_waits_goes_when_the_goal_stops_awaiting(self) -> None:
        self.at(participation.MAXIMAL)
        goal = self.awaiting()
        waits = self.confirm(goal)["waits_for_owner"]
        self.filed("New work under it", parent=goal, by=calls.browser())
        self.assertEqual("dropped", self.action(waits["action"])["outcome"])
        self.assertEqual(
            ["goal_close: it no longer awaits confirmation"], self.events(goal, "action_dropped")
        )
        self.assertEqual("expired", self.request(waits["question"])["status"])

    def test_the_asker_withdraws_and_the_sweep_asks_again(self) -> None:
        self.at(participation.MAXIMAL)
        goal = self.awaiting()
        waits = self.confirm(goal)["waits_for_owner"]
        self.withdraw(waits["question"])
        self.assertEqual("withdrawn", self.action(waits["action"])["outcome"])
        self.assertIsNone(self.period(goal)["request_id"])
        with mock.patch.object(leases, "utc_now", lambda: NOW + timedelta(days=2)):
            self.assertEqual(1, closing.sweep_confirmations(self.conn, limit=10))

    def left_for_next(self, goal: str) -> list[tuple]:
        """The words on the goal left for the next session that takes work in its space."""

        return [
            tuple(row)
            for row in self.conn.execute(
                "SELECT notice_id, from_call FROM work_item_waiting_notices"
                " WHERE work_item_id = ? AND scope = 'space' ORDER BY notice_id",
                (self.item_id(goal),),
            )
        ]

    def empty(self, title: str) -> str:
        """An accepted goal of the owner's with one step and nothing under it."""

        goal = self.filed(title, kind="goal", by=calls.browser())
        self.person("/api/planning/work-item/apply", id=goal, checklist=["Ship it"])
        self.assertEqual("not_started", self.card(goal)["container_state"])
        return goal

    def test_a_goal_with_nothing_under_it_is_confirmed_as_any_goal(self) -> None:
        """Completing an accepted goal with nothing under it confirms it, at the same point:
        at `maximal` it waits on its own question `confirm`, with no period of waiting
        behind it, until work is filed under the goal or the owner answers; at `minimal`
        it is made and marked."""

        self.at(participation.MAXIMAL)
        goal = self.empty("A goal with nothing under it")
        with commits.closes() as windows:
            answer = self.confirm(goal)
        waits = answer["waits_for_owner"]
        self.assertNotIn("unreported_commits", answer)
        self.assertEqual([], windows, "no task under it was taken: the close has no window")
        card = self.card(goal)
        self.assertEqual(
            (None, True, "not_started", CLOSE_SUMMARY["done"]),
            (card["state"], card["open"], card["container_state"], card["summary"]["done"]),
        )
        [action] = self.waiting_on(goal)
        self.assertEqual(("goal_close", action.id), (waits["point"], waits["action"]))
        question = self.request(waits["question"])
        self.assertEqual(("confirm", action.id), (question["purpose"], question["action_id"]))
        self.assertIsNone(self.period(goal))
        self.assertEqual([], self.decided())
        # The sweep has no period to ask in: the agent's question stays the only one.
        with mock.patch.object(leases, "utc_now", lambda: NOW + timedelta(days=2)):
            self.assertEqual(0, closing.sweep_confirmations(self.conn, limit=10))
        self.conn.commit()
        self.assertEqual([waits["question"]], self.owners_list())
        # Work filed under the goal ends the close, as leaving the wait does.
        self.tool("create_work_item", space="ALPHA", title="More work", parent=goal)
        self.assertEqual("dropped", self.action(waits["action"])["outcome"])
        self.assertEqual(
            ["goal_close: it no longer awaits confirmation"], self.events(goal, "action_dropped")
        )
        self.assertEqual("expired", self.request(waits["question"])["status"])
        self.assertNotIn(waits["question"], self.owners_list())

        # In another run the owner leaves it: the goal stands as it was, nothing recorded.
        left = self.empty("Another goal with nothing under it")
        question = self.confirm(left)["waits_for_owner"]["question"]
        before = (self.card(left), self.left_for_next(left))
        record = self.answer(question, "leave")
        self.assertEqual("declined", record["carried_out"])
        after = (self.card(left), self.left_for_next(left))
        self.assertEqual(
            (before[0]["state"], before[0]["container_state"], before[0]["summary"], before[1]),
            (after[0]["state"], after[0]["container_state"], after[0]["summary"], after[1]),
        )
        self.assertIsNone(self.period(left))
        self.assertEqual([], self.waiting_on(left))

        # At `minimal` the agent's close is made and marked.
        self.at(participation.MINIMAL)
        made = self.empty("A goal the agent closes")
        self.assertNotIn("waits_for_owner", self.confirm(made))
        self.assertEqual("completed", self.card(made)["state"]["category"])
        self.assertIn(("goal_close", made, f"close {made}"), self.decided())

    def asked(self, goal: str, summary: dict | None) -> tuple[str, list[str]]:
        """The agent ticks the goal's step and completes it with `summary`, or with none,
        carried past that guard: the first line of the owner's question and the labels of
        its answers."""

        [step] = self.card(goal)["checklist"]
        self.tool("apply_work_item_changes", id=goal, checklist_ticks=[{"item_id": step["id"]}])
        sent: dict[str, object] = {"summary": summary} if summary else {}
        answer = self.tool(
            "apply_work_item_changes",
            id=goal,
            transition={"state": "completed", "force": summary is None},
            **sent,
        )
        question = self.request(answer["waits_for_owner"]["question"])
        [field] = json.loads(question["fields_json"])
        head = str(question["prompt"]).splitlines()[0]
        return head, [str(option["label"]) for option in field["options"]]

    def test_the_question_says_what_stands_under_the_goal_and_quotes_the_summary_once(
        self,
    ) -> None:
        """A goal awaiting confirmation is said to have all its work closed and is left to
        the next session; one with nothing under it is said to have nothing and is left
        open. Either quotes the summary without its own final full stop, and says nothing
        of a summary it was not given."""

        self.at(participation.MAXIMAL)
        unstopped = {**CLOSE_SUMMARY, "done": "Shipped with the release"}
        leave_next = ["Confirm it", "Leave it to the next session"]
        leave_open = ["Confirm it", "Leave it open"]
        cases = []
        for number, (summary, said) in enumerate(
            (
                (CLOSE_SUMMARY, ", and its summary says: Shipped with the release"),
                (unstopped, ", and its summary says: Shipped with the release"),
                (None, ""),
            )
        ):
            goal = self.awaiting(f"Awaiting goal {number}")
            cases.append(
                (
                    self.asked(goal, summary),
                    (
                        f"An agent confirms {goal}: all work under it is closed{said}. Confirm"
                        " it, or leave it to the next session that takes work in this space.",
                        leave_next,
                    ),
                )
            )
            goal = self.empty(f"Empty goal {number}")
            cases.append(
                (
                    self.asked(goal, summary),
                    (
                        f"An agent closes {goal}, which has nothing under it{said}. Confirm it,"
                        " or leave it open.",
                        leave_open,
                    ),
                )
            )
        for found, expected in cases:
            self.assertEqual(expected, found)


#: The summary the agent confirms a goal with.
CLOSE_SUMMARY = {"done": "Shipped with the release.", "next": "Nothing."}
#: The day the agent puts a goal off until, and the one the owner's answer names instead.
PUT_OFF_UNTIL = "2026-12-01"
OWNERS_UNTIL = "2026-12-05"
PUT_OFF_REASON = "waits for the next release"


class GoalDeferTests(SettingHarness):
    """An agent's putting off of an accepted goal, which takes back the owner's acceptance:
    by the owner's setting it is made and marked `goal_defer`, or it waits on the question
    `goal`, whose answers `do`, `later` and `drop` keep the goal, put it off or cancel it."""

    def accepted(self) -> tuple[str, str]:
        """A goal of the owner's with a task under it: both references."""

        goal = self.filed("The owner's goal", kind="goal", by=calls.browser())
        return goal, self.filed("Work under it", parent=goal, by=calls.browser())

    def put_off(self, goal: str) -> dict:
        return self.tool(
            "apply_work_item_changes",
            id=goal,
            defer={"until": PUT_OFF_UNTIL, "reason": PUT_OFF_REASON},
        )

    def waits_at_maximal(self) -> tuple[str, str, dict]:
        self.at(participation.MAXIMAL)
        goal, task = self.accepted()
        return goal, task, self.put_off(goal)["waits_for_owner"]

    def test_an_agent_puts_off_a_goal_by_the_default(self) -> None:
        goal, _task = self.accepted()
        answer = self.put_off(goal)
        self.assertNotIn("waits_for_owner", answer)
        card = self.card(goal)
        self.assertEqual(("deferred", None), (card["state"]["category"], card["acceptance"]))
        self.assertEqual(
            [("goal_defer", goal, f"put off {goal} until {PUT_OFF_UNTIL}: {PUT_OFF_REASON}")],
            self.decided(),
        )

    def test_putting_off_a_goal_waits_at_maximal(self) -> None:
        self.at(participation.MAXIMAL)
        goal, _task = self.accepted()
        before = self.card(goal)
        answer = self.put_off(goal)
        waits = answer["waits_for_owner"]
        card = self.card(goal)
        self.assertEqual(
            (before["state"], before["container_state"], before["acceptance"]),
            (card["state"], card["container_state"], card["acceptance"]),
        )
        self.assertNotIn("deferred", answer["applied"]["defer"])
        [action] = self.waiting_on(goal)
        self.assertEqual(("goal_defer", "defer"), (action.point, action.kind))
        self.assertEqual("goal_defer", waits["point"])
        question = self.request(waits["question"])
        self.assertEqual(("goal", action.id), (question["purpose"], question["action_id"]))
        self.assertIn(PUT_OFF_REASON, question["prompt"])
        choice, until, cancels = json.loads(question["fields_json"])
        self.assertEqual(
            [("do", False), ("later", True), ("drop", False)],
            [(option["id"], bool(option.get("recommended"))) for option in choice["options"]],
        )
        self.assertEqual(
            ("until", False, "later"), (until["id"], until["required"], until["under"]["option"])
        )
        self.assertIn(PUT_OFF_UNTIL, until["description"])
        self.assertEqual("cancels", cancels["id"])
        read = requests.get(self.conn, waits["question"])["action"]
        self.assertEqual({"until": PUT_OFF_UNTIL}, read["proposed"])
        self.assertIn("list_token", read["cancel_list"])
        self.assertEqual([], self.decided())
        # A task, and a goal nobody accepted, the agent puts off at any setting.
        task = self.filed("The owner's task", by=calls.browser())
        self.assertNotIn("waits_for_owner", self.put_off(task))
        self.assertEqual("deferred", self.card(task)["state"]["category"])

    def test_the_three_answers_to_putting_off_a_goal(self) -> None:
        goal, _task, waits = self.waits_at_maximal()
        record = self.answer(waits["question"], "do")
        self.assertEqual("declined", record["carried_out"])
        card = self.card(goal)
        self.assertEqual(("owner", None), (card["acceptance"]["basis"], card["state"]))
        # `do` on this question refuses what the agent asked for.
        self.assertEqual(
            f"The owner decided otherwise: the proposal was to put it off until {PUT_OFF_UNTIL},"
            " the owner chose to keep it accepted, not put off.",
            self.told_of(waits["question"]),
        )
        # A second run: the owner puts it off until the day the answer names.
        later, _task, waits = self.waits_at_maximal()
        record = self.answer(waits["question"], "later", until=OWNERS_UNTIL)
        self.assertEqual("carried_out", record["carried_out"])
        card = self.card(later)
        self.assertEqual(("deferred", None), (card["state"]["category"], card["acceptance"]))
        self.assertTrue(card["deferred"]["until"].startswith(OWNERS_UNTIL), card["deferred"])
        self.assertEqual(PUT_OFF_REASON, card["deferred"]["reason"])
        self.assertEqual(
            "The owner approved the proposal with a change: put it off until"
            f" {OWNERS_UNTIL}, not until {PUT_OFF_UNTIL}.",
            self.told_of(waits["question"]),
        )
        # The day is the owner's, so the move is not what the agent asked for.
        self.assertEqual(
            f"deferred: until {OWNERS_UNTIL}: {PUT_OFF_REASON}",
            self.events(later, "transitioned")[-1],
        )
        # A third run: the owner drops it, by the list the question shows.
        dropped, task, waits = self.waits_at_maximal()
        token = requests.get(self.conn, waits["question"])["action"]["cancel_list"]["list_token"]
        record = self.answer(waits["question"], "drop", cancels=token)
        self.assertEqual("declined", record["carried_out"])
        self.assertEqual(
            ["cancelled", "cancelled"],
            [self.card(reference)["state"]["category"] for reference in (dropped, task)],
        )
        self.assertEqual(
            f"The owner decided otherwise: the proposal was to put it off until {PUT_OFF_UNTIL},"
            " the owner chose to drop it.",
            self.told_of(waits["question"]),
        )
        self.assertEqual([], self.decided())

    def test_the_agents_day_left_or_named_again_is_the_agents_proposal(self) -> None:
        for named in ({}, {"until": PUT_OFF_UNTIL}, {"until": f"{PUT_OFF_UNTIL}T00:00:00Z"}):
            with self.subTest(named=named):
                goal, _task, waits = self.waits_at_maximal()
                self.answer(waits["question"], "later", **named)
                self.assertTrue(self.card(goal)["deferred"]["until"].startswith(PUT_OFF_UNTIL))
                self.assertTrue(
                    self.told_of(waits["question"]).startswith(
                        f"The owner approved the proposal: put it off until {PUT_OFF_UNTIL}"
                    )
                )
                self.assertEqual(
                    f"deferred: until {PUT_OFF_UNTIL}: {PUT_OFF_REASON}; as asked by {ASKER}",
                    self.events(goal, "transitioned")[-1],
                )


class CloseWithWaitingTests(SettingHarness):
    def test_a_batch_that_closes_beside_a_waiting_action_writes_nothing(self) -> None:
        goal = self.filed("The owner's goal", kind="goal", by=calls.browser())
        stage = self.filed("A stage of the agent's", kind="stage", parent=goal)
        self.assertIsNotNone(self.card(stage)["acceptance"])
        self.tool("apply_work_item_changes", id=stage, checklist=["X"])
        task = self.filed("Its one task", parent=stage, by=calls.browser())
        self.person(
            "/api/planning/work-item/apply",
            id=task,
            summary={"done": "Done", "next": "Nothing"},
            transition={"state": "completed"},
        )
        before = (self.counts(), self.card(stage))
        for move in ({"state": "completed"}, {"state": "cancelled", "reason": REASON}):
            with self.subTest(move=move["state"]):
                with self.assertRaises(REFUSED) as refused:
                    self.tool(
                        "apply_work_item_changes",
                        id=stage,
                        checklist=[],
                        checklist_reason=STEPS_REASON,
                        summary=SUMMARY,
                        transition=move,
                    )
                status, body = api.error_response(refused.exception)
                self.assertEqual(
                    (
                        409,
                        "close_with_waiting",
                        "transition: the checklist change in this call waits for the owner,"
                        " so the item cannot close in it: close it after the answer, or send"
                        " the change in another call",
                        {"group": "transition", "index": 0},
                    ),
                    (
                        status,
                        body["error"]["code"],
                        body["error"]["message"],
                        body["error"]["step"],
                    ),
                )
                self.assertEqual(before, (self.counts(), self.card(stage)))
                self.assertEqual(["X"], [step["text"] for step in self.card(stage)["checklist"]])
                self.assertEqual([], self.owners_list())


class WhoAnswersTests(SettingHarness):
    """Who closes a question a waiting write carries: only a person answers it, whatever
    its purpose, and only the session that asked withdraws it; an answer carried out is
    neither changed nor declined."""

    def refusal(self, by: calls.Identity, path: str, **payload: object) -> tuple[int, str, str]:
        """The status, code and message a refused write answers with, written nowhere."""

        with self.assertRaises(REFUSED) as refused:
            try:
                with calls.bind(by, path):
                    api.handle_post(self.conn, path, payload)
            finally:
                self.conn.rollback()
        status, body = api.error_response(refused.exception)
        return status, str(body["error"]["code"]), str(body["error"]["message"])

    def asked(self, question: str, **payload: object) -> dict[str, object]:
        return {
            "id": question,
            "expected_revision": int(self.request(question)["revision"]),
            **payload,
        }

    def as_it_stands(self, *pairs: tuple[str, str]) -> list[tuple]:
        """Each item's card and each question and action as stored, for a pair of an item
        and its question."""

        found: list[tuple] = []
        for reference, question in pairs:
            action = str(self.request(question)["action_id"])
            found.append(
                (self.card(reference), tuple(self.request(question)), tuple(self.action(action)))
            )
        return found

    def test_only_a_person_answers_and_the_asker_withdraws(self) -> None:
        self.at(participation.MAXIMAL)
        proposed = self.propose()
        goal, goal_question = proposed["reference"], proposed["waits_for_owner"]["question"]
        closed = self.awaiting()
        close_question = self.confirm(closed)["waits_for_owner"]["question"]
        before = self.as_it_stands((goal, goal_question), (closed, close_question))
        answer = "/api/planning/request/answer"
        for by in (OTHER, AGENT):
            for question, choice in ((goal_question, "do"), (close_question, "confirm")):
                with self.subTest(by=by.session_id, question=question):
                    status, code, message = self.refusal(
                        by, answer, **self.asked(question, answers={"answer": choice})
                    )
                    self.assertEqual(
                        (403, "owner_only", "this is the owner's to answer, in Valkama"),
                        (status, code, message),
                    )
        status, code, _message = self.refusal(
            OTHER, "/api/planning/request/expire", **self.asked(goal_question)
        )
        self.assertEqual((403, "not_asker"), (status, code))
        # The goal lies in triage unaccepted, the other awaits confirmation, both still wait.
        self.assertEqual(before, self.as_it_stands((goal, goal_question), (closed, close_question)))
        withdrawn = self.tool(
            "expire_work_item_request", **self.asked(goal_question, author="claude")
        )
        self.assertEqual(
            ("expired", "withdrawn", "withdrawn"),
            (withdrawn["status"], withdrawn["expired_reason"], withdrawn["carried_out"]),
        )
        self.assertEqual("withdrawn", self.action(withdrawn["action"]["id"])["outcome"])
        self.assertEqual(
            ("triage", None), (self.card(goal)["state"]["category"], self.card(goal)["acceptance"])
        )
        self.assertIsNone(self.action(str(self.request(close_question)["action_id"]))["outcome"])

    def test_a_question_a_waiting_write_carries_is_the_owners_whatever_its_purpose(self) -> None:
        # Every question an action asks today names a purpose; the rule stands on the action.
        goal = self.filed("Proposed", kind="goal")
        waiting = self.ask(goal)
        self.conn.execute(
            "UPDATE work_item_requests SET purpose = NULL WHERE request_id = ?",
            (waiting.question,),
        )
        self.conn.commit()
        status, code, _message = self.refusal(
            AGENT,
            "/api/planning/request/answer",
            **self.asked(waiting.question, answers={"answer": "do"}),
        )
        self.assertEqual((403, "owner_only"), (status, code))

    def test_an_answer_carried_out_is_not_changed(self) -> None:
        question = self.propose()["waits_for_owner"]["question"]
        self.answer(question, "do")
        goal = "ALPHA-1"
        self.assertEqual("owner", self.card(goal)["acceptance"]["basis"])
        before = self.as_it_stands((goal, question))
        for path, payload in (
            ("/api/planning/request/change", {"answers": {"answer": "drop"}}),
            ("/api/planning/request/decline", {}),
        ):
            with self.subTest(path=path):
                status, code, message = self.refusal(
                    calls.browser(), path, **self.asked(question, **payload)
                )
                self.assertEqual((400, "invalid_request"), (status, code))
                self.assertTrue(message.startswith("[purpose]"), message)
        self.assertEqual(before, self.as_it_stands((goal, question)))


#: What a refused write raises, through the service or the HTTP layer.
REFUSED = (model.PlanningError, api.PlanningHttpError)


class DescriptionTests(unittest.TestCase):
    def test_the_tools_say_who_answers_and_who_withdraws(self) -> None:
        described = {entry["name"]: entry["description"] for entry in tools.TOOLS}
        self.assertIn(
            "A question with a purpose (review, confirm, return, goal, task, cancel, condition),"
            " or one a waiting write carries, carries its answer out in the same write, and is"
            " never declined or changed. Only the owner answers it, in Valkama (owner_only), and"
            " only the session that asked withdraws it (not_asker). A consent request is"
            " answered once, by the session it asks.",
            described["answer_work_item_request"],
        )
        self.assertIn(
            "Expiring the question of a write that waits for the owner takes that write back;"
            " only the session that asked can.",
            described["expire_work_item_request"],
        )

    def test_the_batch_says_what_waits_and_what_a_step_change_needs(self) -> None:
        [tool] = [entry for entry in tools.TOOLS if entry["name"] == "apply_work_item_changes"]
        for sentence in (
            "A call that closes the item while another of its writes waits is refused whole.",
            "checklist_reason says why a step is removed or rewritten; a step"
            " sent by its id with clarifies: true only clarifies its wording and is written at"
            " once.",
        ):
            self.assertIn(sentence, tool["description"])
        schema = tool["inputSchema"]["properties"]
        self.assertEqual(500, schema["checklist_reason"]["maxLength"])
        step = schema["checklist"]["properties"]["items"]["items"]["anyOf"][1]
        self.assertEqual({"id", "text", "done", "clarifies"}, set(step["properties"]))


class WebListTests(unittest.TestCase):
    """The web's strict reader of a question refuses a purpose, a point or an outcome its
    lists lack, and with it the whole list of questions: its lists are the store's."""

    def test_the_web_reads_every_purpose_a_question_has(self) -> None:
        listed = web_list(WEB_API / "inputRequestModel.ts", "REQUEST_PURPOSES")
        self.assertEqual(list(request_model.PURPOSES), listed)

    def test_the_web_reads_every_point_and_outcome_of_a_waiting_write(self) -> None:
        path = WEB_API / "inputRequestAction.ts"
        self.assertEqual(list(planning_store.PENDING_POINTS), web_list(path, "ACTION_POINTS"))
        self.assertEqual(list(planning_store.PENDING_OUTCOMES), web_list(path, "ACTION_OUTCOMES"))


if __name__ == "__main__":
    unittest.main()
