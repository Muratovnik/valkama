"""What a put-off item keeps through every write that changes it before its condition comes.

Put off, an item stands without its acceptance and its wait for the owner's word, which are
kept aside: the acceptance and the choice of what is done then beside its condition, the wait
in the hold that ended unanswered. The expectations are the owner's: what they were asked
or said about the work outlives a merge, a split, a conversion and a move, and no such write
by an agent, nor a condition that comes, takes work up that waits for them.
"""

from __future__ import annotations

import unittest
from datetime import datetime

from server.planning import service
from tests.test_planning_closing import APPLY, AS_A, AS_B
from tests.test_planning_deferral import CAME, TOMORROW
from tests.test_planning_put_off_returns import GO_ON_WORD, Returns

#: A day later than `TOMORROW`, and the pass that finds it come.
LATER = "2026-11-20"
LATER_CAME: datetime = CAME.replace(day=20)


class Carried(Returns):
    def merge(self, survivor: str, merged: str) -> dict:
        """An agent's merge, over what the owner did there that it was not told of."""

        return self.agent("merge_work_items", AS_A, id=survivor, items=[merged], force=True)

    def owners(self, reference: str) -> bool:
        """Whether what is done then is the owner's choice: an agent does not change it."""

        _status, error = self.refused(
            lambda: self.agent(
                "apply_work_item_changes", AS_B, id=reference, defer={"then": "work"}
            )
        )
        return "the owner chose" in error["message"]

    def waits_for_word(self, reference: str) -> bool:
        return service.get_work_item(self.conn, reference)["start_on_word"] is not None

    def held_goal(self, title: str, kind: str = "goal", parent: str | None = None) -> str:
        reference = self.made(title, kind, parent)
        self.person(APPLY, id=reference, start=GO_ON_WORD)
        return reference


class MergedTests(Carried):
    def test_the_owners_ask_goes_on_with_the_work(self) -> None:
        """Merged into work that would go back by itself, or that another agent asks about."""

        for then in ("work", "ask"):
            with self.subTest(survivor=then):
                merged, survivor = self.made("One"), self.made("The same")
                self.defer(merged, then="ask")
                self.defer(survivor, until=LATER, meta=AS_B, then=then)
                self.merge(survivor, merged)
                self.assertEqual("ask", self.then(survivor))
                self.assertTrue(self.owners(survivor))
                self.sweep(LATER_CAME)
                self.assertEqual(
                    ("deferred", ["return"]), (self.stands(survivor), self.asked(survivor))
                )

    def test_work_merged_into_work_the_owner_is_asked_about_first_leaves_that_choice(self) -> None:
        merged, survivor = self.made("One"), self.made("The same")
        self.defer(merged, meta=AS_B, then="work")
        self.defer(survivor, until=LATER, then="ask")
        self.merge(survivor, merged)
        self.assertEqual("ask", self.then(survivor))
        self.assertTrue(self.owners(survivor))

    def test_an_open_question_holds_the_survivor_until_it_is_answered(self) -> None:
        for then in ("ask", "work"):
            with self.subTest(merged=then):
                # `work` is asked about too where the owner keeps tasks in goals for themselves.
                self.setting("task_in_goal", "human")
                merged = self.made("One", parent=self.goal)
                survivor = self.made("The same", parent=self.goal)
                self.defer(merged, then=then)
                if then == "work":
                    self.row(merged, accepted_basis=None, accepted_at=None)
                self.defer(survivor, until=LATER, meta=AS_B, then="work")
                self.sweep()
                [question] = self.returns(merged)
                self.merge(survivor, merged)
                part = str(
                    self.agent("create_work_item", AS_A, split_from=survivor, title="A part of it")[
                        "reference"
                    ]
                )
                self.sweep(LATER_CAME)
                self.assertEqual("deferred", self.stands(survivor))
                [asked] = self.returns(survivor)
                self.assertEqual(
                    (question["request_id"], "pending"), (asked["request_id"], asked["status"])
                )
                self.assertEqual("deferred", self.stands(part), "a part of it is asked about too")
                self.answer(asked, "do")
                self.assertEqual("ready", self.stands(survivor))

    def test_two_questions_about_one_work_become_one(self) -> None:
        merged, survivor = self.made("One"), self.made("The same")
        for reference in (merged, survivor):
            self.defer(reference, then="ask")
        self.sweep()
        [kept] = self.returns(survivor)
        self.merge(survivor, merged)
        asked = [row for row in self.returns(survivor) if row["status"] == "pending"]
        self.assertEqual([kept["request_id"]], [row["request_id"] for row in asked])

    def test_a_put_off_goal_that_waited_for_the_word_makes_an_open_survivor_wait(self) -> None:
        merged, survivor = self.held_goal("One"), self.made("The same", "goal")
        task = self.made("Its task", parent=survivor)
        self.defer(merged, meta=AS_B)
        self.merge(survivor, merged)
        self.assertTrue(self.waits_for_word(survivor))
        self.assertIn(
            "[start_on_word]",
            self.refused(lambda: self.agent("claim_work_item", AS_A, id=task))[1]["message"],
        )

    def test_it_is_not_merged_where_the_wait_would_be_lost(self) -> None:
        merged = self.held_goal("One")
        self.defer(merged, meta=AS_B)
        put_off = self.made("Put off", "goal")
        self.defer(put_off)
        for survivor in (put_off, self.not_accepted("Proposed", "goal")):
            with self.subTest(survivor=self.stands(survivor)):
                status, error = self.refused(lambda survivor=survivor: self.merge(survivor, merged))
                self.assertEqual(409, status)
                self.assertIn("[start_on_word]", error["message"])

    def test_a_started_goal_merged_in_does_not_start_the_survivor(self) -> None:
        survivor, merged = self.held_goal("Waits"), self.held_goal("Started")
        [hold] = [
            dict(row)
            for row in self.conn.execute(
                "SELECT request_id, revision FROM work_item_requests WHERE work_item_id = ?",
                (self.identity(merged),),
            )
        ]
        self.person(
            "/api/planning/request/answer",
            id=hold["request_id"],
            expected_revision=hold["revision"],
            answers={"start_on_word": "start"},
        )
        self.defer(survivor, meta=AS_B)
        self.merge(survivor, merged)
        self.assertEqual("ready", self.comes(survivor))
        self.assertTrue(self.waits_for_word(survivor))


class ConvertedTests(Carried):
    def test_a_goal_or_stage_that_waits_for_the_word_stays_one(self) -> None:
        stage = self.held_goal("A stage", "stage", self.goal)
        goal = self.held_goal("A goal")
        out = self.held_goal("Moved out", "stage", self.goal)
        for reference in (stage, goal):
            self.defer(reference, meta=AS_B)
        self.agent("apply_work_item_changes", AS_B, id=out, move_out={"reason": "not of it"})
        for reference in (stage, goal, out):
            with self.subTest(item=reference):
                status, error = self.refused(
                    lambda reference=reference: self.agent(
                        "apply_work_item_changes", AS_A, id=reference, convert={"to": "task"}
                    )
                )
                self.assertEqual(409, status)
                self.assertIn("[start_on_word]", error["message"])
                self.assertIn("ask the owner", error["message"])
                self.assertNotIn("put it off first", error["message"])

    def test_one_the_owner_started_is_converted_and_goes_back_to_work(self) -> None:
        goal = self.held_goal("A goal")
        self.defer(goal, meta=AS_B)
        self.person(APPLY, id=goal, transition={"state": "ready"})
        self.defer(goal, meta=AS_B)
        self.agent("apply_work_item_changes", AS_A, id=goal, convert={"to": "task"})
        self.assertEqual("ready", self.comes(goal))
        self.assertEqual("ready", self.stands(goal))

    def test_a_converted_item_keeps_what_was_chosen_and_its_acceptance(self) -> None:
        for kind, to in (("task", "goal"), ("goal", "task")):
            for then in ("work", "ask"):
                with self.subTest(kind=kind, then=then):
                    reference = self.made("Turned", kind)
                    accepted = self.long_ago(reference)
                    self.defer(reference, then=then)
                    self.agent("apply_work_item_changes", AS_A, id=reference, convert={"to": to})
                    self.assertEqual(then, self.then(reference))
                    self.assertEqual("ready" if then == "work" else "question",
                                     self.comes(reference))  # fmt: skip
                    if then == "work":
                        self.assertEqual(accepted, self.accepted(reference))


class MovedTests(Carried):
    def test_an_agent_moving_it_into_an_accepted_goal_asks_as_for_ready_work(self) -> None:
        self.setting("task_in_goal", "human")
        for put_off in (False, True):
            for answer, stands in (("do", "ready"), ("out", "ready"), ("later", "deferred")):
                with self.subTest(put_off=put_off, answer=answer):
                    task = self.made("Outside")
                    if put_off:
                        self.defer(task, meta=AS_B)
                    moved = self.agent(
                        "apply_work_item_changes", AS_A, id=task, update={"parent": self.goal}
                    )
                    self.assertIn("waits_for_owner", moved)
                    self.assertIsNone(service.get_work_item(self.conn, task)["parent_id"])
                    self.assertEqual(["task"], self.asked(task))
                    if put_off:
                        self.assertEqual("ready", self.comes(task))
                    [asked] = [
                        dict(row)
                        for row in self.conn.execute(
                            "SELECT * FROM work_item_requests WHERE work_item_id = ?"
                            " AND status = 'pending'",
                            (self.identity(task),),
                        )
                    ]
                    more = {"until": LATER} if answer == "later" else {}
                    self.answer(asked, answer, **more)
                    self.assertEqual(stands, self.stands(task))
                    parent = service.get_work_item(self.conn, task)["parent_id"]
                    self.assertEqual(None if answer == "out" else self.identity(self.goal), parent)

    def test_accepted_work_put_off_does_not_move_under_a_goal_nobody_accepted(self) -> None:
        proposed = self.not_accepted("Proposed", "goal")
        task = self.made("Accepted")
        self.defer(task, meta=AS_B)
        _status, error = self.refused(
            lambda: self.agent(
                "apply_work_item_changes", AS_A, id=task, update={"parent": proposed}
            )
        )
        self.assertIn("[parent]", error["message"])

    def test_a_watch_does_not_answer_what_the_owner_is_asked(self) -> None:
        task = self.made("Asked about")
        self.agent("claim_work_item", AS_B, id=task)
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=task,
            watch={"on": "signal", "signal": "back", "action": "to_triage"},
        )
        self.defer(task, then="ask", meta=AS_B)
        self.sweep()
        self.agent("apply_work_item_changes", AS_A, id=task, signal={"name": "back"})
        self.assertEqual(("deferred", ["return"]), (self.stands(task), self.asked(task)))


class TakenTests(Carried):
    def test_work_under_a_goal_put_off_before_the_word_is_not_started(self) -> None:
        goal = self.held_goal("A goal")
        stage = self.made("A stage", "stage", goal)
        task = self.made("Its task", parent=stage)
        self.defer(goal, meta=AS_B)
        status, error = self.refused(lambda: self.agent("claim_work_item", AS_A, id=task))
        self.assertEqual(409, status)
        self.assertIn("[start_on_word]", error["message"])
        self.assertIn(goal, error["message"])
        self.person(APPLY, id=goal, transition={"state": "ready"})
        self.agent("claim_work_item", AS_A, id=task)

    def test_a_goal_that_never_waited_leaves_a_claim_by_number_as_it_was(self) -> None:
        goal = self.made("A goal", "goal")
        task = self.made("Its task", parent=goal)
        self.defer(goal, meta=AS_B)
        self.agent("claim_work_item", AS_A, id=task)
        self.assertEqual("active", self.stands(task))


class TakenUpTests(Carried):
    """An agent takes up work the owner put off, before what it was put off until came."""

    def ready(self, reference: str, **transition: object) -> dict:
        return self.agent(
            "apply_work_item_changes",
            AS_A,
            id=reference,
            transition={"state": "ready", **transition},
        )

    def put_off_unaccepted(self) -> str:
        """A task an agent filed in the accepted goal, which the owner answered `later`."""

        task = self.not_accepted("Filed in the goal", parent=self.goal)
        [asked] = self.questions(task, "task")
        self.answer(asked, "later", until=TOMORROW)
        self.assertEqual("deferred", self.stands(task))
        return task

    def questions(self, reference: str, purpose: str) -> list[dict]:
        return [
            dict(row)
            for row in self.conn.execute(
                "SELECT * FROM work_item_requests WHERE work_item_id = ? AND purpose = ?"
                " AND status = 'pending'",
                (self.identity(reference), purpose),
            )
        ]

    def test_the_owner_who_said_later_is_asked_before_it_is_ready(self) -> None:
        self.setting("task_in_goal", "human")
        for given, stands in (("do", "ready"), ("later", "deferred"), ("drop", "cancelled")):
            with self.subTest(answer=given):
                task = self.put_off_unaccepted()
                waits = self.ready(task)["waits_for_owner"]
                [asked] = self.questions(task, "return")
                self.assertEqual(
                    (asked["request_id"], "task_in_goal"), (waits["question"], waits["point"])
                )
                self.assertEqual(("deferred", None), (self.stands(task), self.accepted(task)))
                self.assertIn(
                    "[acceptance_question]",
                    self.refused(lambda task=task: self.agent("claim_work_item", AS_A, id=task))[1][
                        "message"
                    ],
                )
                self.sweep()
                self.assertEqual(1, len(self.questions(task, "return")), "asked once for both")
                self.answer(asked, given, **({"until": LATER} if given == "later" else {}))
                self.assertEqual(stands, self.stands(task))
                if given == "later":
                    self.sweep(LATER_CAME)
                    self.assertEqual(1, len(self.questions(task, "return")))

    def test_what_the_owner_dropped_is_not_taken_up_on_the_goal_alone(self) -> None:
        self.setting("task_in_goal", "human")
        task = self.not_accepted("Filed in the goal", parent=self.goal)
        [asked] = self.questions(task, "task")
        self.answer(asked, "drop")
        _status, error = self.refused(lambda: self.ready(task))
        self.assertIn("[acceptance]", error["message"])
        self.assertEqual("cancelled", self.stands(task))

    def test_left_to_the_agent_or_on_an_assignment_it_is_ready_at_once(self) -> None:
        self.setting("task_in_goal", "human")
        assigned, left = self.put_off_unaccepted(), self.put_off_unaccepted()
        self.assertNotIn("waits_for_owner", self.ready(assigned, acceptance="assignment"))
        self.setting("task_in_goal", "agent")
        self.assertNotIn("waits_for_owner", self.ready(left))
        self.assertEqual(["ready", "ready"], [self.stands(assigned), self.stands(left)])

    def test_a_claim_says_that_the_owners_word_was_awaited_and_why(self) -> None:
        for way in ("item", "step", "batch"):
            with self.subTest(way=way):
                task = self.made("Until the owner asks for it", steps=["One"])
                self.defer(task, then="ask", reason="when the owner comes back to it")
                if way == "item":
                    told = self.agent("claim_work_item", AS_A, id=task)
                elif way == "batch":
                    told = self.agent("apply_work_item_changes", AS_A, id=task, claim=True)
                else:
                    [step] = service.get_work_item(self.conn, task)["checklist"]
                    told = self.agent(
                        "claim_work_item_checklist_item", AS_A, id=task, item_id=step["id"]
                    )
                self.assertEqual(
                    "when the owner comes back to it", told["ask_owner_first"]["reason"]
                )
                self.assertEqual("active", self.stands(task))

    def test_a_claim_of_work_that_waited_for_a_fact_says_nothing_of_the_owner(self) -> None:
        task = self.made("Until a day")
        self.defer(task, then="work")
        self.assertNotIn("ask_owner_first", self.agent("claim_work_item", AS_A, id=task))

    def test_a_move_to_ready_says_that_nobody_asks_the_owner_any_more(self) -> None:
        for then, said in (("ask", 1), ("work", 0)):
            with self.subTest(then=then):
                task = self.made("Accepted", parent=self.goal)
                self.defer(task, then=then, reason="when the owner comes back to it")
                warned = [
                    line
                    for line in self.ready(task).get("warnings", [])
                    if "when the owner comes back to it" in line
                ]
                self.assertEqual((said, "ready"), (len(warned), self.stands(task)))


class NoWayToReadyTests(Carried):
    """A workflow that lets put-off work go nowhere to be taken up."""

    def test_the_owner_is_asked_and_do_takes_it_up(self) -> None:
        for kind, stands in (("task", "ready"), ("goal", "open")):
            with self.subTest(kind=kind):
                reference = self.made("No way back", kind)
                self.defer(reference)
                self.conn.execute(
                    "DELETE FROM workflow_transitions WHERE from_state_id ="
                    " (SELECT state_id FROM work_items WHERE work_item_id = ?) AND to_state_id IN"
                    " (SELECT state_id FROM workflow_states"
                    "  WHERE category NOT IN ('triage', 'cancelled'))",
                    (self.identity(reference),),
                )
                self.conn.commit()
                self.assertEqual("question", self.comes(reference))
                self.assertEqual("deferred", self.stands(reference))
                [asked] = self.returns(reference)
                self.answer(asked, "do")
                self.assertEqual((stands, []), (self.stands(reference), self.asked(reference)))


if __name__ == "__main__":
    unittest.main()
