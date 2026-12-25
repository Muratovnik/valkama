"""Where work put off goes once its condition comes, line by line of the rule.

The expectations are the owner's rule for returns: what was put off before the choice was
kept comes back as it did then; `ask` asks the owner; `work` gives accepted work back to
the queue on the acceptance it had, and work never accepted to triage. Work under goals and
stages all accepted counts as accepted while the owner leaves such tasks to the agent. A
condition that came is no word of the owner's: it lifts no wait for their word, answers no
question they are asked, and takes no findings on that they keep for themselves.

Each case also reads what the record said beforehand (`comes_back`): it must be what then
happened, and a person reads it on the card.
"""

from __future__ import annotations

import json
import unittest

from server.planning import participation, requests, service, sweep
from tests.test_planning_closing import APPLY, AS_A, AS_B, DONE
from tests.test_planning_deferral import CAME, TOMORROW, WHY, Deferral

#: When the owner accepted an item, long before the return: a basis given anew says now.
LONG_AGO = "2026-01-02T03:04:05Z"
GO_ON_WORD = {"when": "word", "words": "Take it on, start when I say"}


class Returns(Deferral):
    def setting(self, point: str, value: str) -> None:
        participation.write_value(self.conn, None, point, value)
        self.conn.commit()

    def accepted(self, reference: str) -> tuple | None:
        """The basis the item stands accepted on and since when; None for one not accepted."""

        found = self.conn.execute(
            "SELECT acceptance, accepted_at FROM work_items WHERE work_item_id = ?",
            (self.identity(reference),),
        ).fetchone()
        return None if found[0] is None else tuple(found)

    def long_ago(self, reference: str) -> tuple | None:
        self.conn.execute(
            "UPDATE work_items SET accepted_at = ? WHERE work_item_id = ?",
            (LONG_AGO, self.identity(reference)),
        )
        self.conn.commit()
        return self.accepted(reference)

    def row(self, reference: str, **columns: object) -> None:
        """Set columns of the item's condition as another write left them."""

        for column, value in columns.items():
            self.conn.execute(
                f"UPDATE work_item_deferrals SET {column} = ? WHERE work_item_id = ?",
                (value, self.identity(reference)),
            )
        self.conn.commit()

    def not_accepted(self, title: str, kind: str = "task", parent: str | None = None) -> str:
        """An item lying in triage, which nobody accepted."""

        filed: dict = {"space": "MAIN", "title": title, "kind": kind}
        if parent is not None:
            filed["parent"] = parent
        reference = str(self.agent("create_work_item", AS_B, **filed)["reference"])
        self.assertIsNone(self.accepted(reference))
        return reference

    def stands(self, reference: str) -> str:
        """Where the item stands: its category, or `open` for an accepted goal or stage."""

        record = service.get_work_item(self.conn, reference)
        return "open" if record["state"] is None else str(record["state"]["category"])

    def comes(self, reference: str) -> str:
        """Bring the item's condition; what its record said would happen then."""

        said = str(service.get_work_item(self.conn, reference)["deferred"]["comes_back"])
        self.assertEqual({sweep.RETURNS: 1}, self.sweep())
        return said

    def asked(self, reference: str) -> list[str]:
        """The purposes of the open questions to the owner on the item."""

        return [
            str(row[0])
            for row in self.conn.execute(
                "SELECT purpose FROM work_item_requests"
                " WHERE work_item_id = ? AND status = 'pending' AND purpose IS NOT NULL",
                (self.identity(reference),),
            )
        ]

    def then(self, reference: str) -> str | None:
        found = service.get_work_item(self.conn, reference)["deferred"]["then"]
        return None if found is None else str(found)


class WhereItGoesTests(Returns):
    def test_put_off_before_the_choice_it_comes_back_as_it_did(self) -> None:
        inside = self.made("Under the accepted goal", parent=self.goal)
        outside = self.made("Accepted by the owner alone")
        for reference, stands, said in (
            (inside, "deferred", "question"),
            (outside, "triage", "triage"),
        ):
            with self.subTest(item=reference):
                self.defer(reference)
                self.row(reference, then_action=None, then_call=None)
                self.assertEqual(said, self.comes(reference))
                self.assertEqual((stands, None), (self.stands(reference), self.basis(reference)))
                self.assertEqual(["return"] if stands == "deferred" else [], self.asked(reference))
                self.holds()

    def test_ask_asks_the_owner_wherever_the_work_stands(self) -> None:
        for reference in (
            self.made("Under the accepted goal", parent=self.goal),
            self.made("Accepted by the owner alone"),
            self.not_accepted("Never accepted"),
            self.made("A goal", "goal"),
        ):
            with self.subTest(item=reference):
                self.defer(reference, then="ask")
                self.assertEqual("question", self.comes(reference))
                self.assertEqual("deferred", self.stands(reference))
                self.assertEqual(["return"], self.asked(reference))
                self.holds()

    def test_accepted_work_is_ready_on_the_acceptance_it_had(self) -> None:
        inside = self.made("Under the accepted goal", parent=self.goal)
        for reference, stands in (
            (inside, "ready"),
            (self.made("Accepted by the owner alone"), "ready"),
            (self.made("A stage", "stage", self.goal), "open"),
            (self.made("A goal", "goal"), "open"),
        ):
            with self.subTest(item=reference):
                had = self.long_ago(reference)
                accepted_before = len(self.events(reference, "accepted"))
                self.defer(reference)
                self.assertIsNone(self.accepted(reference), "it holds none while it waits")
                self.assertEqual("ready", self.comes(reference))
                self.assertEqual((stands, had), (self.stands(reference), self.accepted(reference)))
                self.assertEqual([], self.asked(reference))
                self.assertEqual(
                    accepted_before,
                    len(self.events(reference, "accepted")),
                    "given back, not accepted anew",
                )
                [returned] = self.events(reference, "returned")
                self.assertEqual(
                    ("date 2026-11-18", "valkama", "deferral-return"),
                    (returned[0], returned[3], returned[4]),
                )
                self.assertIsNone(self.condition(reference))
                self.holds()

    def test_work_under_accepted_goals_with_no_acceptance_of_its_own_is_the_settings(self) -> None:
        """A row whose history told no acceptance, as schema 37 found some: the goals over it
        say it is accepted, where the owner leaves the tasks in a goal to the agent."""

        for mode, kind, said, stands in (
            ("agent", "task", "ready", "ready"),
            ("agent", "stage", "ready", "open"),
            ("human", "task", "question", "deferred"),
            ("human", "stage", "question", "deferred"),
        ):
            with self.subTest(task_in_goal=mode, kind=kind):
                self.setting("task_in_goal", mode)
                reference = self.made("Told nowhere", kind, self.goal)
                self.defer(reference)
                self.row(reference, accepted_basis=None, accepted_at=None)
                self.assertEqual(said, self.comes(reference))
                self.assertEqual(stands, self.stands(reference))
                self.assertEqual(
                    (["return"], None) if mode == "human" else ([], "inherited"),
                    (self.asked(reference), self.basis(reference)),
                )
                self.holds()

    def test_work_nobody_accepted_returns_to_triage(self) -> None:
        for mode, kind, said, asked in (
            ("human", "task", "triage", []),
            ("agent", "goal", "triage", []),
            ("human", "goal", "question", ["goal"]),
        ):
            with self.subTest(proposed_goal=mode, kind=kind):
                self.setting("proposed_goal", "agent")
                reference = self.made("A finding", kind)
                self.defer(reference)
                self.row(reference, accepted_basis=None, accepted_at=None)
                self.setting("proposed_goal", mode)
                self.assertEqual(said, self.comes(reference))
                self.assertEqual(("triage", None), (self.stands(reference), self.basis(reference)))
                self.assertEqual(asked, self.asked(reference))
                self.holds()

    def test_the_record_says_where_open_work_would_go_were_it_put_off(self) -> None:
        """What the form says before the write is what the put-off then does: only another place
        than back to work is said."""

        for mode in ("agent", "human"):
            self.setting("task_in_goal", "human")
            self.setting("proposed_goal", "human")
            proposed = self.not_accepted("A goal nobody accepted", "goal")
            filed = self.not_accepted("In triage under an accepted goal", parent=self.goal)
            alone = self.not_accepted("In triage under a goal nobody accepted", parent=proposed)
            self.setting("task_in_goal", mode)
            self.setting("proposed_goal", mode)
            for reference in (
                self.made("Accepted"),
                self.made("Accepted under the goal", parent=self.goal),
                self.made("An accepted goal", "goal"),
                self.not_accepted("In triage alone"),
                alone,
                proposed,
                filed,
            ):
                with self.subTest(mode=mode, item=reference):
                    record = service.get_work_item(self.conn, reference)
                    said = str(record.get("if_put_off", "ready"))
                    self.defer(reference, then="work")
                    self.assertNotIn("if_put_off", service.get_work_item(self.conn, reference))
                    self.assertEqual(said, self.comes(reference))

    def test_what_it_came_back_with_is_kept_beside_the_event(self) -> None:
        x = self.made("x")
        dated, counted, waiting = self.made("a"), self.made("b"), self.made("c")
        self.defer(dated)
        self.defer(counted, until="1 comment")
        self.defer(waiting, until=x)
        self.person(APPLY, id=counted, comment={"body": "News"})
        self.person(APPLY, id=x, summary=DONE, transition={"state": "done"})
        self.sweep()
        for reference, key, values in (
            (dated, "put_off_date", {"until": TOMORROW}),
            (counted, "put_off_comments", {"comments": 1}),
            (waiting, "put_off_item", {"reference": x, "how": "completed"}),
        ):
            with self.subTest(key=key):
                [found] = self.conn.execute(
                    "SELECT o.outcome_key, o.outcome_values FROM work_item_return_outcomes o"
                    " JOIN work_item_events e ON e.id = o.event_id"
                    " WHERE e.work_item_id = ? AND e.action = 'returned'",
                    (self.identity(reference),),
                ).fetchall()
                self.assertEqual((key, values), (found[0], json.loads(found[1])))


class PutOffAgainTests(Returns):
    def counted(self, reference: str) -> tuple:
        return tuple(
            self.conn.execute(
                "SELECT until_at, until_comments, comments_after, reason, call_id, since,"
                " accepted_basis, accepted_at FROM work_item_deferrals WHERE work_item_id = ?",
                (self.identity(reference),),
            ).fetchone()
        )

    def change(self, reference: str, meta: object = None, **named: object) -> dict:
        if meta is None:
            return self.person(APPLY, id=reference, defer=named)
        return self.agent("apply_work_item_changes", meta, id=reference, defer=named)

    def test_the_acceptance_outlives_a_second_put_off(self) -> None:
        t = self.made("t")
        had = self.long_ago(t)
        self.defer(t, until="2026-12-01")
        self.change(t, until=TOMORROW)
        self.assertEqual("ready", self.comes(t))
        self.assertEqual(("ready", had), (self.stands(t), self.accepted(t)))

    def test_only_what_is_named_changes(self) -> None:
        t = self.made("t")
        self.defer(t, until=f"{TOMORROW} or 3 comments", meta=AS_B)
        self.person(APPLY, id=t, comment={"body": "One of three"})
        before = self.counted(t)
        self.assertEqual("work", self.then(t))
        self.change(t, AS_B, then="ask")
        self.assertEqual((before, "ask"), (self.counted(t), self.then(t)))
        self.change(t, AS_B, reason="waits for the printer")
        now = self.counted(t)
        self.assertEqual((before[:3], "waits for the printer"), (now[:3], now[3]))
        self.assertEqual("ask", self.then(t))
        self.person(APPLY, id=t, comment={"body": "Two of three"})
        self.change(t, AS_B, until="2 comments")
        after = self.counted(t)
        self.assertEqual((None, 2, "waits for the printer"), (after[0], after[1], after[3]))
        self.assertGreater(after[2], before[2], "a new count starts now")

    def test_what_names_nothing_or_no_choice_is_refused(self) -> None:
        t, waiting = self.made("t"), self.made("waiting")
        self.defer(waiting)
        before = self.written()
        for reference, named, says in (
            (t, {"then": "ask"}, "[deferral] defer needs reason"),
            (t, {"then": "ask", "reason": WHY}, "[deferral] defer needs until"),
            (waiting, {}, "name what changes"),
            (waiting, {"then": "start"}, "[deferral] then is work"),
            (waiting, {"until": ""}, "[deferral] defer needs until"),
        ):
            with self.subTest(defer=named):
                status, error = self.refused(
                    lambda reference=reference, named=named: self.change(reference, **named)
                )
                self.assertEqual((400, "invalid_request"), (status, error["code"]))
                self.assertIn(says, error["message"])
        self.assertEqual(before, self.written())

    def test_an_agent_does_not_change_what_the_owner_chose(self) -> None:
        for chosen, other in (("ask", "work"), ("work", "ask")):
            with self.subTest(owner=chosen):
                t = self.made("t")
                self.defer(t, then=chosen)
                for named in ({"then": other}, {"then": other, "until": "2026-12-01"}):
                    status, error = self.refused(
                        lambda t=t, named=named: self.change(t, AS_B, **named)
                    )
                    self.assertEqual((400, "invalid_request"), (status, error["code"]))
                    self.assertIn("the owner chose what is done once", error["message"])
                # The rest of the condition stays the agent's to move.
                self.change(t, AS_B, until="2026-12-01", then=chosen)
                self.assertEqual(chosen, self.then(t))
                self.change(t, then=other)
                self.assertEqual(other, self.then(t))

    def test_an_agents_choice_the_owner_repeats_is_the_owners(self) -> None:
        t = self.made("t")
        self.defer(t, meta=AS_B)
        self.change(t, then="work")
        status, _error = self.refused(lambda: self.change(t, AS_B, then="ask"))
        self.assertEqual(400, status)

    def test_later_asks_again_and_an_agent_does_not_undo_it(self) -> None:
        t = self.made("t", parent=self.goal)
        self.defer(t)
        self.row(t, then_action=None, then_call=None)
        self.sweep()
        [asked] = self.returns(t)
        self.answer(asked, "later", until="2026-12-01")
        self.assertEqual("ask", self.then(t))
        status, _error = self.refused(lambda: self.change(t, AS_B, then="work"))
        self.assertEqual(400, status)

    def test_later_about_a_proposed_goal_and_a_task_in_a_goal_asks_again(self) -> None:
        for point, kind, parent, purpose in (
            ("proposed_goal", "goal", None, "goal"),
            ("task_in_goal", "task", self.goal, "task"),
        ):
            with self.subTest(point=point):
                self.setting(point, "human")
                filed = self.not_accepted("Proposed", kind, parent)
                [row] = self.conn.execute(
                    "SELECT * FROM work_item_requests WHERE work_item_id = ? AND purpose = ?"
                    " AND status = 'pending'",
                    (self.identity(filed), purpose),
                ).fetchall()
                self.answer(dict(row), "later", until=TOMORROW)
                self.assertEqual("ask", self.then(filed))

    def test_the_owner_sends_work_they_are_asked_about_back_without_the_question(self) -> None:
        t = self.made("t", parent=self.goal)
        had = self.long_ago(t)
        self.defer(t, then="ask")
        self.sweep()
        [asked] = self.returns(t)
        self.change(t, then="ask")
        self.change(t, reason="another reason")
        self.assertEqual("pending", self.returns(t)[0]["status"], "asked still, and once")
        self.assertEqual({}, self.sweep())
        # The question is the owner's to answer, so an agent does not end it this way.
        status, error = self.refused(lambda: self.change(t, AS_B, until="2026-12-01"))
        self.assertEqual((409, "workflow_guard"), (status, error["code"]))
        self.change(t, then="work")
        self.assertEqual(
            (asked["request_id"], "withdrawn"),
            (self.returns(t)[0]["request_id"], self.returns(t)[0]["expired_reason"]),
        )
        self.assertEqual("ready", self.comes(t))
        self.assertEqual(("ready", had), (self.stands(t), self.accepted(t)))

    def test_an_item_asked_about_stays_asked_when_what_it_waited_on_closes_again(self) -> None:
        """The setting that made it a question was changed since: the question still stands."""

        x = self.made("x")
        self.setting("task_in_goal", "human")
        t = self.made("t", parent=self.goal)
        self.defer(t, until=x)
        self.row(t, accepted_basis=None, accepted_at=None)
        self.person(APPLY, id=x, summary=DONE, transition={"state": "done"})
        self.assertEqual(["return"], self.asked(t))
        self.setting("task_in_goal", "agent")
        self.person(APPLY, id=x, transition={"state": "triage"})
        self.cancel(x)
        self.assertEqual(("deferred", ["return"]), (self.stands(t), self.asked(t)))

    def test_a_put_off_the_owner_decides_on_keeps_what_the_agent_chose(self) -> None:
        self.setting("goal_defer", "human")
        for then in ("work", "ask"):
            with self.subTest(then=then):
                goal = self.made("A goal", "goal")
                answer = self.defer(goal, meta=AS_B, then=then)
                question = answer["waits_for_owner"]
                request = requests.get(self.conn, question["question"])
                self.assertEqual(then == "ask", "you are asked again" in request["prompt"])
                self.assertEqual(then, request["prompt_message"]["values"]["then"])
                self.answer(request, "later")
                self.assertEqual(then, self.then(goal))


class GoalReturnTests(Returns):
    """A goal whose condition came opens again with no word of the owner's."""

    def proposed(self, parent: str, kind: str = "task") -> str:
        """An item in triage under `parent`, which the owner was not asked about."""

        reference = self.made("Found meanwhile", kind, parent)
        self.conn.execute(
            "UPDATE work_items SET acceptance = NULL, accepted_at = NULL, state_id ="
            " (SELECT s.state_id FROM workflow_states s WHERE s.workflow_id = work_items.workflow_id"
            "  AND s.category = 'triage') WHERE work_item_id = ?",
            (self.identity(reference),),
        )
        self.conn.commit()
        return reference

    def test_work_the_owner_is_asked_about_stays_asked_about(self) -> None:
        for stage in (False, True):
            with self.subTest(under_a_stage=stage):
                self.setting("task_in_goal", "human")
                goal = self.made("A goal", "goal")
                over = self.made("A stage", "stage", goal) if stage else goal
                filed = self.not_accepted("The owner decides", parent=over)
                self.assertEqual(["task"], self.asked(filed))
                self.setting("task_in_goal", "agent")
                self.defer(goal)
                self.assertEqual("ready", self.comes(goal))
                self.assertEqual("open", self.stands(goal))
                self.assertEqual(("triage", ["task"]), (self.stands(filed), self.asked(filed)))

    def test_the_rest_in_triage_is_taken_on_only_where_the_agent_decides_on_it(self) -> None:
        for mode, stands, basis in (
            ("agent", ("open", "ready", "ready"), "inherited"),
            ("human", ("triage", "triage", "triage"), None),
        ):
            with self.subTest(task_in_goal=mode):
                self.setting("task_in_goal", mode)
                goal = self.made("A goal", "goal")
                self.defer(goal)
                stage = self.proposed(goal, "stage")
                items = (stage, self.proposed(stage), self.proposed(goal))
                self.assertEqual("ready", self.comes(goal))
                self.assertEqual("open", self.stands(goal))
                self.assertEqual(stands, tuple(self.stands(item) for item in items))
                self.assertEqual({basis}, {self.basis(item) for item in items})

    def test_an_agent_that_opens_it_takes_the_rest_on_by_the_same_setting(self) -> None:
        """Opened by hand before its condition comes, or moved out of triage under the goal, a
        stage is no one's word on what lies under it either; an assignment is."""

        for mode, sent, stands in (
            ("agent", {}, "ready"),
            ("human", {}, "triage"),
            ("human", {"acceptance": "assignment"}, "ready"),
        ):
            for put_off in (True, False):
                with self.subTest(task_in_goal=mode, sent=sent, put_off=put_off):
                    self.setting("task_in_goal", mode)
                    goal = self.made("A goal", "goal")
                    stage = self.made("A stage", "stage", goal)
                    if put_off:
                        self.defer(stage)
                        found = self.proposed(stage)
                    else:
                        stage = self.proposed(goal, "stage")
                        found = self.proposed(stage)
                    answer = self.agent(
                        "apply_work_item_changes",
                        AS_A,
                        id=stage,
                        transition={"state": "ready", **sent},
                    )
                    self.assertEqual(("open", stands), (self.stands(stage), self.stands(found)))
                    said = str(answer.get("warnings", "")) + str(answer["applied"]["transition"])
                    self.assertEqual(stands == "triage", "1 item stays in triage under" in said)

    def test_it_waits_for_the_owners_word_as_before(self) -> None:
        goal = self.made("A goal", "goal")
        task = self.made("Its task", parent=goal)
        self.person(APPLY, id=goal, start=GO_ON_WORD)
        self.defer(goal)
        self.assertIsNone(service.get_work_item(self.conn, goal)["start_on_word"])
        self.assertEqual("ready", self.comes(goal))
        self.assertIsNotNone(service.get_work_item(self.conn, goal)["start_on_word"])
        status, error = self.refused(lambda: self.agent("claim_work_item", AS_A, id=task))
        self.assertEqual(409, status)
        self.assertIn("[start_on_word]", error["message"])

    def test_one_the_owner_took_up_to_start_at_once_does_not_wait_again(self) -> None:
        """It waited for their word once, was put off, and they answered `do`: that was it."""

        goal = self.made("A goal", "goal")
        self.person(APPLY, id=goal, start=GO_ON_WORD)
        self.defer(goal, then="ask")
        self.sweep()
        [asked] = self.returns(goal)
        self.answer(asked, "do", start="now")
        self.defer(goal, until="2026-11-19", meta=AS_B)
        self.assertEqual({sweep.RETURNS: 1}, self.sweep(CAME.replace(day=19)))
        self.assertEqual("open", self.stands(goal))
        self.assertIsNone(service.get_work_item(self.conn, goal)["start_on_word"])

    def test_a_goal_a_person_takes_up_answers_what_they_were_asked_under_it(self) -> None:
        """The other side of the rule: a person's own move is their word."""

        self.setting("task_in_goal", "human")
        goal = self.made("A goal", "goal")
        filed = self.not_accepted("The owner decides", parent=goal)
        self.defer(goal)
        self.person(APPLY, id=goal, transition={"state": "ready"})
        self.assertEqual(("ready", []), (self.stands(filed), self.asked(filed)))


if __name__ == "__main__":
    unittest.main()
