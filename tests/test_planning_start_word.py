"""An accepted goal that waits for the owner's word to start.

The expectations come from the contract of the hold. The owner's answer `do` with `start:
word`, or an agent's step `start` quoting the owner, holds an accepted open goal or stage.
While it holds, the queue gives nothing under it at any depth and an agent starts nothing
there, whatever `force` says, while work already held and a person's own acts go on. Only
the owner's answer, or an agent's step quoting them, lifts it. It is no question waiting
for the owner: no count, alert, lease or guard sees one. It ends once the goal no longer
stands accepted and open, a goal holds once at most, and no merge or conversion loses a
hold silently.
"""

from __future__ import annotations

import functools
import unittest
from typing import Any
from unittest import mock

from server.alerts import emit
from server.planning import (
    api,
    calls,
    display_writes,
    model,
    participation,
    person_events,
    questions,
    requests,
    service,
    start_word,
    stream,
)
from tests.test_planning_pending_actions import AGENT, OTHER, SUBAGENT, UNTIL
from tests.test_planning_triage_groups import GroupHarness

#: What the owner said, as an agent quotes it.
SAID = "Good plan. Do not start it until I say so."
GO = "Go ahead now."
APPLY = "/api/planning/work-item/apply"
CLAIM = "/api/planning/work-item/claim"
#: The field a question whether to take a goal on gains.
START_FIELD = {
    "id": "start",
    "label": "When to start",
    "type": "choice",
    "required": False,
    "options": [{"id": "now", "label": "At once"}, {"id": "word", "label": "On my word"}],
    "under": {"field": "answer", "option": "do"},
}


class HoldHarness(GroupHarness):
    def tree(self) -> tuple[str, str, str]:
        """An accepted goal with a stage and a ready task under the stage."""

        goal = self.filed("A goal", kind="goal", by=calls.browser())
        stage = self.filed("A stage", kind="stage", parent=goal, by=calls.browser())
        return goal, stage, self.filed("A task", parent=stage, by=calls.browser())

    def start(self, on: str, when: str, words: str = SAID, by: calls.Identity = AGENT) -> dict:
        step = {"when": when, "words": words}
        return self.tool("apply_work_item_changes", by=by, id=on, start=step)

    def held(self) -> tuple[str, str, str]:
        goal, stage, task = self.tree()
        self.start(goal, "word")
        return goal, stage, task

    def hold(self, on: str) -> str:
        """The id of the open hold on a goal or stage."""

        return str(self.card(on)["start_on_word"]["request_id"])

    def refused(self, write: functools.partial) -> str:
        """The text of a hold's refusal, which writes nothing."""

        before = self.counts()
        status, code, text = self.refusal(write)
        self.conn.rollback()
        self.assertEqual((409, "workflow_guard"), (status, code), text)
        self.assertIn("[start_on_word]", text)
        self.assertEqual(before, self.counts())
        return text

    def given(self) -> str | None:
        with calls.bind(AGENT, "claim_ready_work_item"):
            taken = service.claim_ready_work_item(self.conn, space="ALPHA", author="claude")
        self.conn.commit()
        return None if taken is None else str(taken["reference"])

    def answer_hold(self, question: str, **more: object) -> dict:
        path = "/api/planning/request/answer"
        payload = {
            "id": question,
            "expected_revision": int(self.request(question)["revision"]),
            "answers": {"start_on_word": "start"},
            **more,
        }
        with calls.bind(calls.browser(), path):
            answered = api.handle_post(self.conn, path, payload)
        self.conn.commit()
        assert answered is not None
        return answered[1]


class SettingTests(HoldHarness):
    def test_the_owners_answer_takes_a_proposed_goal_on_and_holds_it(self) -> None:
        self.at(participation.MAXIMAL)
        proposed = self.propose()
        goal, question = str(proposed["reference"]), proposed["waits_for_owner"]["question"]
        self.assertEqual(START_FIELD, requests.get(self.conn, question)["fields"][-1])
        self.answer(question, "do", start="word")

        card = self.card(goal)
        self.assertEqual("not_started", card["container_state"])
        self.assertEqual("owner", card["acceptance"]["basis"])
        hold = requests.get(self.conn, self.hold(goal))
        self.assertEqual(
            {
                "request_id": hold["request_id"],
                "revision": hold["revision"],
                "since": hold["created_at"],
            },
            card["start_on_word"],
        )
        # An earlier build reads it as a plain question: nothing in it that build lacks.
        plain = ("kind", "purpose", "prompt_message", "addressee")
        self.assertEqual(("question", None, None, None), tuple(hold[name] for name in plain))
        self.assertEqual(self.request(question)["author"], hold["author"])
        self.assertNotIn("action", hold)
        self.assertEqual(
            [
                {
                    "id": "start_on_word",
                    "label": "Start",
                    "type": "choice",
                    "required": True,
                    "options": [{"id": "start", "label": "Start it"}],
                }
            ],
            hold["fields"],
        )
        self.assertEqual(
            "The owner approved the proposal: take the goal on, to start only on the owner's word.",
            self.told_of(question),
        )

    def test_at_once_and_no_answer_about_the_start_hold_nothing(self) -> None:
        self.at(participation.MAXIMAL)
        cases: tuple[dict[str, Any], ...] = ({}, {"start": "now"})
        for given in cases:
            with self.subTest(given=given):
                proposed = self.propose()
                question = proposed["waits_for_owner"]["question"]
                self.answer(question, "do", **given)
                self.assertIsNone(self.card(str(proposed["reference"]))["start_on_word"])
                self.assertEqual(
                    "The owner approved the proposal: take the goal on.", self.told_of(question)
                )

    def test_a_group_the_owner_takes_on_is_held_with_its_findings(self) -> None:
        self.at(participation.MAXIMAL)
        goal, tasks, question = self.waiting_group(2)
        self.assertEqual(START_FIELD, requests.get(self.conn, question)["fields"][-1])
        self.owner_answers(question, "do", tasks, start="word")
        self.assertEqual(["ancestor_start_on_word"], self.card(tasks[0])["withheld"])
        self.assertIsNotNone(self.card(goal)["start_on_word"])
        self.assertEqual(
            "The owner approved the proposal: take on 2 items, to start only on the owner's word.",
            self.told_of(question),
        )

    def test_a_goal_and_a_stage_that_came_back_ask_when_to_start_and_a_task_does_not(self) -> None:
        self.at(participation.MAXIMAL)
        goal, _stage, _task = self.tree()
        stage = self.filed("Put off", kind="stage", parent=goal, by=calls.browser())
        task = self.filed("Put off too", parent=goal, by=calls.browser())
        closes = self.filed("Closes first", by=calls.browser())
        for item in (stage, task):
            self.person(APPLY, id=item, defer={"until": closes, "reason": "later", "then": "ask"})
        top, _work = self.returned_goal()
        self.person(
            APPLY,
            id=closes,
            summary={"done": "Done", "next": "Nothing"},
            transition={"state": "completed"},
        )
        asked = {}
        for item in (top, stage, task):
            [row] = questions.open_rows(self.conn, self.item_id(item))
            asked[item] = str(row["request_id"])
        fields = {item: requests.get(self.conn, asked[item])["fields"] for item in asked}
        self.assertEqual(START_FIELD, fields[top][-1])
        self.assertEqual(START_FIELD, fields[stage][-1])
        self.assertNotIn("start", [field["id"] for field in fields[task]])
        for item in (top, stage):
            self.answer(asked[item], "do", start="word")
            self.assertIsNotNone(self.card(item)["start_on_word"], item)

    def test_an_agent_holds_a_goal_by_quoting_the_owner(self) -> None:
        goal, _stage, _task = self.tree()
        answer = self.start(goal, "word")
        question = self.hold(goal)
        self.assertEqual({"when": "word", "request_id": question}, answer["applied"]["start"])
        self.assertIn(SAID, requests.get(self.conn, question)["prompt"])

    def test_a_goal_is_accepted_and_held_in_one_call(self) -> None:
        goal = self.filed("Its own", kind="goal")
        self.tool(
            "apply_work_item_changes",
            id=goal,
            transition={"state": "ready", "acceptance": "assignment"},
            start={"when": "word", "words": SAID},
        )
        self.assertIsNotNone(self.card(goal)["start_on_word"])

    def test_the_step_is_refused_without_words_and_where_nothing_can_wait(self) -> None:
        goal, stage, task = self.tree()
        lying = self.filed("Not accepted", kind="goal")
        for quoted in (None, "", "   ", "x" * (start_word.WORDS_LIMIT + 1)):
            with self.subTest(words=quoted and len(quoted)):
                with (
                    calls.bind(AGENT, "apply_work_item_changes"),
                    self.assertRaisesRegex(model.PlanningError, r"start\.words"),
                ):
                    requests.set_start(
                        self.conn, goal, {"when": "word", "words": quoted}, author="claude"
                    )
                self.conn.rollback()
        self.refused(functools.partial(self.start, goal, "now"))
        self.refused(functools.partial(self.start, lying, "word"))
        self.assertEqual(400, self.refusal(functools.partial(self.start, task, "word"))[0])
        self.start(goal, "word")
        # Asked again, it changes nothing and names the hold that stands.
        again = self.start(goal, "word", "Still not yet.")["applied"]["start"]
        self.assertEqual({"when": "word", "request_id": self.hold(goal)}, again)
        self.assertEqual(1, len(questions.start_holds(self.conn, items=[self.item_id(goal)])))
        # A person needs no words.
        self.person(APPLY, id=stage, start={"when": "word"})
        self.assertEqual(start_word.PROMPT, requests.get(self.conn, self.hold(stage))["prompt"])

    def test_only_the_server_writes_the_reserved_field(self) -> None:
        goal, _stage, _task = self.tree()
        field = {"id": "start_on_word", "label": "Go?", "type": "text", "required": True}
        for by in (AGENT, calls.browser()):
            with (
                self.subTest(by=by.source),
                calls.bind(by, "create_work_item_request"),
                self.assertRaisesRegex(model.PlanningError, "start_on_word is Valkama's own"),
            ):
                requests.create(
                    self.conn,
                    goal,
                    kind="question",
                    prompt="Start?",
                    fields=[{**field, "options": []}],
                )
            self.conn.rollback()


class StandingTests(HoldHarness):
    def test_the_queue_gives_nothing_under_it_until_the_owner_says_so(self) -> None:
        goal, stage, task = self.held()
        self.assertEqual(["goal_or_stage", "start_on_word"], self.card(goal)["withheld"])
        self.assertIsNone(self.card(stage)["start_on_word"])
        self.assertEqual(["ancestor_start_on_word"], self.card(task)["withheld"])
        self.assertNotIn("start_on_word", self.card(task))
        self.assertIsNone(self.given())
        record = self.answer_hold(self.hold(goal))
        self.assertIs(True, record["by_person"])
        self.assertIsNone(self.card(goal)["start_on_word"])
        self.assertEqual([], self.card(task)["withheld"])
        self.assertEqual(task, self.given())

    def test_an_agent_starts_nothing_under_it_by_any_way_in(self) -> None:
        goal, stage, task = self.held()
        self.person(APPLY, id=task, checklist=["One"])
        [step] = self.card(task)["checklist"]
        blocked = self.filed("Blocked", parent=goal, by=calls.browser())
        self.person(APPLY, id=blocked, transition={"state": "blocked", "reason": "a key"})
        batch = functools.partial(self.tool, "apply_work_item_changes")
        ways = {
            "claim": functools.partial(self.tool, "claim_work_item", id=task),
            "forced": functools.partial(self.tool, "claim_work_item", id=task, force=True),
            "batch": functools.partial(batch, id=task, claim=True),
            "step": functools.partial(
                self.tool, "claim_work_item_checklist_item", id=task, item_id=step["id"]
            ),
            "created": functools.partial(
                self.tool, "create_work_item", title="New", parent=stage, claim=True
            ),
            "moved": functools.partial(
                batch, id=blocked, transition={"state": "active", "force": True}
            ),
        }
        for name, way in ways.items():
            with self.subTest(way=name):
                text = self.refused(way)
                self.assertIn(f"{goal} waits for the owner's word to start: do not start", text)
                self.assertIn("start {when: now, words:", text)
        self.assertEqual("ready", self.card(task)["state"]["category"])

    def test_the_nearest_held_goal_is_the_one_named(self) -> None:
        goal, stage, task = self.held()
        self.start(stage, "word")
        claim = functools.partial(self.tool, "claim_work_item", id=task)
        self.assertIn(f"{stage} waits", self.refused(claim))
        self.start(stage, "now", GO)
        self.assertIn(f"{goal} waits", self.refused(claim))

    def test_a_stage_under_a_held_goal_says_that_it_waits_too(self) -> None:
        goal, stage, task = self.held()
        self.assertEqual(["goal_or_stage", "ancestor_start_on_word"], self.card(stage)["withheld"])
        text = self.refused(functools.partial(self.start, stage, "now", GO))
        self.assertIn(f"{goal} over it does, lift it there", text)
        self.start(stage, "word")
        lifted = self.start(stage, "now", GO)["applied"]["start"]
        self.assertEqual(goal, lifted["waits_on"])
        self.assertEqual(["ancestor_start_on_word"], self.card(task)["withheld"])
        self.assertNotIn("waits_on", self.start(goal, "now", GO)["applied"]["start"])
        self.assertEqual(["goal_or_stage"], self.card(stage)["withheld"])

    def test_an_open_question_about_work_under_it_names_it(self) -> None:
        self.at(participation.MANUAL)
        goal, _stage, _task = self.tree()
        filed = self.tool("create_work_item", title="Found on the way", parent=goal)
        question = str(filed["waits_for_owner"]["question"])
        read = functools.partial(requests.get, self.conn, question)
        self.assertNotIn("waits_on", read())
        self.start(goal, "word")
        self.assertEqual(goal, read()["waits_on"])
        [listed] = requests.list_requests(self.conn, space="ALPHA")
        self.assertEqual((question, goal), (listed["request_id"], listed["waits_on"]))
        self.start(goal, "now", GO)
        self.assertNotIn("waits_on", read())

    def test_what_a_person_launched_under_it_goes_on_whatever_session_it_names(self) -> None:
        _goal, _stage, task = self.held()
        self.person(APPLY, id=task, checklist=["One"])
        [step] = self.card(task)["checklist"]
        take = functools.partial(
            self.tool, "claim_work_item_checklist_item", OTHER, id=task, item_id=step["id"]
        )
        self.refused(take)
        # Codex names its session only once it runs, so the launch claims under its own id.
        with calls.bind(calls.launch("launch-1", "codex", own_session=False), "launch_work_item"):
            service.claim_work_item(self.conn, task, author="user")
        self.conn.commit()
        self.assertEqual("live", self.card(task)["claim_state"])
        take()
        [taken] = self.card(task)["checklist"]
        self.assertTrue(taken["claimed_by"])

    def test_work_already_held_goes_on(self) -> None:
        goal, _stage, task = self.tree()
        self.person(APPLY, id=task, checklist=["One", "Two"])
        self.tool("claim_work_item", id=task)
        self.start(goal, "word")
        self.assertEqual(
            ["not_ready", "held", "ancestor_start_on_word"], self.card(task)["withheld"]
        )
        first, second = (step["id"] for step in self.card(task)["checklist"])
        self.tool("claim_work_item", id=task)
        self.tool("claim_work_item_checklist_item", by=SUBAGENT, id=task, item_id=first)
        batch = functools.partial(self.tool, "apply_work_item_changes", id=task)
        batch(transition={"state": "blocked", "reason": "x"})
        batch(transition={"state": "active"})
        # Another session is not its holder, with force or without.
        self.refused(functools.partial(self.tool, "claim_work_item", OTHER, id=task, force=True))
        batch(by=SUBAGENT, checklist_ticks=[first])
        batch(
            checklist_ticks=[second],
            summary={"done": "Done", "next": "Nothing"},
            transition={"state": "completed"},
        )
        self.assertFalse(self.card(task)["open"])

    def test_a_holder_of_a_step_alone_goes_on_with_the_item(self) -> None:
        goal, _stage, task = self.tree()
        self.person(APPLY, id=task, checklist=["One", "Two"])
        first, second = (step["id"] for step in self.card(task)["checklist"])
        step = functools.partial(self.tool, "claim_work_item_checklist_item", id=task)
        step(by=SUBAGENT, item_id=first)
        self.start(goal, "word")
        step(item_id=second)
        self.refused(functools.partial(step, by=OTHER, item_id=first, force=True))

    def test_a_person_takes_work_under_it_and_leaves_the_hold(self) -> None:
        goal, _stage, task = self.held()
        self.person(CLAIM, id=task)
        self.assertEqual("active", self.card(task)["state"]["category"])
        self.assertIsNotNone(self.card(goal)["start_on_word"])

    def test_a_list_reads_the_holds_once_however_many_items(self) -> None:
        goal, _stage, _task = self.held()
        for index in range(4):
            self.filed(f"More {index}", parent=goal, by=calls.browser())
        with mock.patch.object(questions, "start_holds", wraps=questions.start_holds) as read:
            listed = service.list_work_items(self.conn, space="ALPHA", limit=None)
        self.assertEqual(1, read.call_count)
        tasks = [item for item in listed if item["kind"] == "task"]
        self.assertEqual(5, len(tasks))
        for item in tasks:
            self.assertEqual(["ancestor_start_on_word"], item["withheld"])
        self.assertFalse(any("start_on_word" in item for item in listed))


class LeavingTests(HoldHarness):
    """The ways out from under a goal or stage that waits for the owner's word: an agent opens
    none of them to the queue or a claim, and tidying the work up goes on."""

    def setUp(self) -> None:
        super().setUp()
        self.goal, self.stage, self.task = self.held()
        self.other = self.filed("Another goal", kind="goal", by=calls.browser())

    def change(self, on: str, by: calls.Identity = AGENT, **groups: object) -> functools.partial:
        return functools.partial(self.tool, "apply_work_item_changes", by=by, id=on, **groups)

    def test_nothing_under_it_moves_to_a_goal_that_does_not_wait_for_that_word(self) -> None:
        waits_too = self.filed("Waits for a word of its own", kind="goal", by=calls.browser())
        self.start(waits_too, "word")
        for item in (self.task, self.stage):
            for to in (self.other, waits_too):
                with self.subTest(item=item, to=to):
                    text = self.refused(self.change(item, update={"parent": to}))
                    self.assertIn(self.goal, text)
        self.change(self.task, update={"parent": self.goal})()
        self.assertIsNone(self.given())

    def test_the_word_of_the_stage_is_not_lost_by_moving_up_to_its_goal(self) -> None:
        self.start(self.stage, "word")
        text = self.refused(self.change(self.task, update={"parent": self.goal}))
        self.assertIn(self.stage, text)

    def test_nothing_under_it_is_moved_out_to_be_taken_on_an_assignment(self) -> None:
        for item in (self.task, self.stage):
            with self.subTest(item=item):
                self.refused(self.change(item, move_out={"reason": "not of it"}))

    def test_whoever_holds_work_under_it_does_not_move_it_either(self) -> None:
        self.start(self.goal, "now", GO)
        self.tool("claim_work_item", id=self.task)
        self.start(self.goal, "word")
        self.refused(self.change(self.task, update={"parent": self.other}))
        self.refused(self.change(self.task, move_out={"reason": "not of it"}))

    def test_it_waits_on_once_the_goal_is_put_off(self) -> None:
        self.change(self.goal, defer={"until": UNTIL, "reason": "Later"})()
        self.refused(self.change(self.task, update={"parent": self.other}))
        self.refused(self.change(self.task, move_out={"reason": "not of it"}))

    def test_work_reopened_under_a_goal_that_closed_unstarted_is_not_taken(self) -> None:
        summary = {"done": "Nothing", "next": "Nothing"}
        for one in (self.task, self.stage, self.goal):
            self.change(one, summary=summary, transition={"state": "cancelled"})()
        self.change(self.task, transition={"state": "ready"})()
        self.refused(functools.partial(self.tool, "claim_work_item", id=self.task))
        self.refused(self.change(self.task, update={"parent": self.other}))
        self.assertIsNone(self.given())

    def test_a_part_split_off_and_a_task_made_a_stage_wait_as_well(self) -> None:
        part = str(
            self.tool("create_work_item", split_from=self.task, title="A part of it")["reference"]
        )
        self.change(self.task, convert={"to": "stage", "leftover": {"title": "The rest"}})()
        rest = str(
            self.conn.execute("SELECT number FROM work_items WHERE title = 'The rest'").fetchone()[
                0
            ]
        )
        for one in (part, f"ALPHA-{rest}"):
            self.refused(functools.partial(self.tool, "claim_work_item", id=one))
        self.assertIsNone(self.given())

    def merging(self, survivor: str, merged: str) -> functools.partial:
        return functools.partial(self.tool, "merge_work_items", id=survivor, items=[merged])

    def test_a_duplicate_is_merged_into_accepted_work_and_the_answer_says_what_waited(self) -> None:
        accepted = self.filed("The same", parent=self.other, by=calls.browser())
        [said] = [
            line
            for line in self.merging(accepted, self.task)()["warnings"]
            if "the owner's word" in line
        ]
        self.assertIn(self.task, said)
        self.assertIn(self.goal, said)

    def test_it_is_not_merged_into_work_nobody_accepted_but_takes_that_in(self) -> None:
        finding = self.filed("The same, found again")
        self.assertIn(f"merge {finding} into {self.task}", self.refused(
            self.merging(finding, self.task)
        ))  # fmt: skip
        self.assertNotIn("the owner's word", str(self.merging(self.task, finding)()))
        self.refused(functools.partial(self.tool, "claim_work_item", id=self.task))

    def test_work_under_it_is_cancelled_and_a_person_moves_it(self) -> None:
        second = self.filed("Another task", parent=self.stage, by=calls.browser())
        self.change(
            second,
            summary={"done": "Nothing", "next": "Nothing"},
            transition={"state": "cancelled"},
        )()
        self.change(self.task, by=calls.browser(), update={"parent": self.other})()
        self.tool("claim_work_item", id=self.task)

    def test_once_the_owner_says_start_it_moves(self) -> None:
        self.start(self.goal, "now", GO)
        self.change(self.task, update={"parent": self.other})()
        self.change(self.task, move_out={"reason": "not of it"})()


class NoQuestionTests(HoldHarness):
    def test_nothing_that_reads_the_owners_questions_sees_it(self) -> None:
        with mock.patch.object(emit, "_question", side_effect=AssertionError("an alert")):
            goal, _stage, _task = self.held()
        question, identity = self.hold(goal), self.item_id(goal)
        self.assertEqual([], self.owners_list())
        self.assertNotIn("question", self.card(goal)["withheld"])
        self.assertEqual(frozenset(), questions.asked(self.conn, items=[identity]))
        self.assertEqual([], list(questions.owner_history(self.conn, [identity])))
        self.assertEqual([], self.conn.execute(stream._GRAPH[-1]).fetchall())
        for lists in (True, False):
            self.assertEqual(
                [], requests.list_requests(self.conn, space="ALPHA", status="pending", lists=lists)
            )
        # The item's own list keeps it, and its counts say nobody is waited for.
        mine = requests.list_requests(self.conn, reference=goal, status="pending")
        self.assertEqual([question], [record["request_id"] for record in mine])
        counts = requests.question_counts(self.conn, identity)
        part = requests.item_questions(self.conn, identity)
        self.assertEqual((1, 0), (counts["count"], counts["open"]))
        self.assertEqual((1, 0), (part["total"], part["open"]))
        self.assertEqual([question], [entry["id"] for entry in part["items"]])

    def test_it_stops_no_agent_from_closing_the_goal(self) -> None:
        goal = self.filed("Empty", kind="goal", by=calls.browser())
        self.start(goal, "word")
        question = self.hold(goal)
        self.tool(
            "apply_work_item_changes",
            id=goal,
            summary={"done": "Done", "next": "Nothing"},
            transition={"state": "completed"},
        )
        self.assertFalse(self.card(goal)["open"])
        self.assertEqual("item_completed", self.request(question)["expired_reason"])

    def test_the_reply_list_does_not_say_the_owner_was_asked(self) -> None:
        goal, _stage, _task = self.held()
        call = self.conn.execute("SELECT MAX(id) FROM execution_events").fetchone()[0]
        rows = self.conn.execute(
            display_writes._EVENTS, (f'["{self.item_id(goal)}"]', f"[{call}]")
        ).fetchall()
        self.assertEqual([("request_created", 0)], [(row[1], row[2]) for row in rows])


class LiftingTests(HoldHarness):
    def test_an_agent_lifts_it_by_quoting_the_owner(self) -> None:
        goal, _stage, task = self.held()
        question = self.hold(goal)
        answer = self.start(goal, "now", GO, by=SUBAGENT)
        self.assertEqual({"when": "now", "request_id": question}, answer["applied"]["start"])
        record = requests.get(self.conn, question)
        self.assertEqual(
            ("answered", {"start_on_word": "start"}, GO, False),
            tuple(record[name] for name in ("status", "answers", "note", "by_person")),
        )
        self.assertEqual("claude agent worker-a (session session-a)", record["answered_by"])
        self.tool("claim_work_item", id=task)

    def test_no_other_call_ends_it(self) -> None:
        goal, _stage, _task = self.held()
        question = self.hold(goal)
        revision = int(self.request(question)["revision"])

        def close(by: calls.Identity, status: str) -> dict:
            with calls.bind(by, "/api/planning/request"):
                return requests.resolve(
                    self.conn,
                    question,
                    status=status,
                    expected_revision=revision,
                    answers={"start_on_word": "start"},
                )

        for by, status in (
            (AGENT, "answered"),
            (AGENT, "declined"),
            (AGENT, "expired"),
            (calls.browser(), "declined"),
            (calls.browser(), "expired"),
        ):
            with self.subTest(by=by.source, status=status):
                text = self.refused(functools.partial(close, by, status))
                self.assertIn("start {when: now,", text)
        # The owner's own words in place of the option would lift it without a "start".
        with self.assertRaisesRegex(model.PlanningError, "answer is one of start"):
            self.answer_hold(question, answers={}, own={"start_on_word": "After Monday"})
        self.conn.rollback()
        self.assertEqual(question, self.hold(goal))

    def test_the_owners_start_is_not_changed_after(self) -> None:
        goal, _stage, _task = self.held()
        question = self.hold(goal)
        self.answer_hold(question)
        with (
            calls.bind(calls.browser(), "/api/planning/request/change"),
            self.assertRaisesRegex(model.PlanningError, "carried out its answer"),
        ):
            requests.change(
                self.conn,
                question,
                expected_revision=int(self.request(question)["revision"]),
                answers={"start_on_word": "start"},
                note="again",
            )

    def test_the_owners_start_reaches_whoever_asked_about_the_goal(self) -> None:
        self.at(participation.MAXIMAL)
        proposed = self.tool(
            "create_work_item", SUBAGENT, space="ALPHA", title="Asked by a worker", kind="goal"
        )
        goal = str(proposed["reference"])
        self.answer(proposed["waits_for_owner"]["question"], "do", start="word")
        question, item = self.hold(goal), self.item_id(goal)
        self.answer_hold(question)
        entries = [entry for _call, entry in person_events.since_call(self.conn, item, 0)]
        # The answer says the goal waits: the hold is not told as a question the owner asked.
        self.assertEqual(
            ["question_answered", "question_answered"],
            [entry["kind"] for entry in entries if entry["kind"].startswith("question")],
        )
        self.assertEqual(question, entries[-1]["request_id"])
        self.assertEqual(
            ("session-a", "worker-a"), person_events.author_of(self.conn, item, entries[-1])
        )
        feed, _places = person_events.tree_since(
            self.conn, (0, 0, 0), lambda named: dict.fromkeys(named, True)
        )
        told = [entry["request_id"] for _i, _c, entry in feed if entry["kind"] == "question_asked"]
        self.assertNotIn(question, told)

    def test_a_hold_a_person_sets_alone_is_told(self) -> None:
        goal, _stage, _task = self.tree()
        self.person(APPLY, id=goal, start={"when": "word"})
        told = [
            entry["text"]
            for _call, entry in person_events.since_call(self.conn, self.item_id(goal), 0)
            if entry["kind"] == "question_asked"
        ]
        self.assertEqual([start_word.PROMPT], told)


class EndingTests(HoldHarness):
    def test_it_ends_when_the_stage_is_put_off_or_moved_back_to_triage(self) -> None:
        ways: dict[str, dict] = {
            "defer": {"until": UNTIL, "reason": "later"},
            "move_out": {"reason": "its own work"},
        }
        for group, step in ways.items():
            with self.subTest(way=group):
                _goal, stage, _task = self.tree()
                self.start(stage, "word")
                question = self.hold(stage)
                self.person(APPLY, id=stage, **{group: step})
                row = self.request(question)
                self.assertEqual(("expired", "withdrawn"), (row["status"], row["expired_reason"]))
                self.assertIsNone(self.card(stage)["start_on_word"])

    def test_a_cancelled_goal_takes_its_hold_along(self) -> None:
        goal = self.filed("Dropped", kind="goal", by=calls.browser())
        self.start(goal, "word")
        question = self.hold(goal)
        self.person(
            APPLY,
            id=goal,
            summary={"done": "Nothing", "next": "Nothing"},
            transition={"state": "cancelled"},
        )
        self.assertEqual("item_cancelled", self.request(question)["expired_reason"])

    def reopened(self, held: str, away: dict, by: calls.Identity = AGENT) -> dict:
        """A held goal or stage closed, put off or moved out, and taken back up by `by`."""

        self.tool("apply_work_item_changes", id=held, **away)
        self.assertIsNone(self.card(held).get("start_on_word"))
        back = {"state": "ready", "acceptance": "assignment"}
        return self.tool("apply_work_item_changes", by=by, id=held, transition=back, verbose=True)

    def test_an_agent_that_takes_it_back_up_finds_it_held_as_before(self) -> None:
        dropped = {"done": "Not needed", "next": "Nothing"}
        ways: dict[str, dict] = {
            "cancelled": {"summary": dropped, "transition": {"state": "cancelled"}},
            "put off": {"defer": {"until": UNTIL, "reason": "later"}},
            "moved out": {"move_out": {"reason": "its own work"}},
        }
        for name, away in ways.items():
            with self.subTest(way=name):
                goal = self.filed("A goal", kind="goal", by=calls.browser())
                stage = self.filed("A stage", kind="stage", parent=goal, by=calls.browser())
                self.start(stage, "word")
                first = self.hold(stage)
                answer = self.reopened(stage, away)
                self.assertNotEqual(first, self.hold(stage))
                held = requests.get(self.conn, self.hold(stage))
                self.assertIn(SAID, held["prompt"])
                self.assertIn("as it did before", " ".join(answer["warnings"]))

    def test_what_the_owner_started_or_takes_back_up_is_not_held_again(self) -> None:
        dropped = {"done": "Not needed", "next": "Nothing"}
        away: dict = {"summary": dropped, "transition": {"state": "cancelled"}}
        started = self.filed("Started", kind="goal", by=calls.browser())
        self.start(started, "word")
        self.start(started, "now", GO)
        self.reopened(started, away)
        self.assertIsNone(self.card(started)["start_on_word"])
        taken = self.filed("Taken up by a person", kind="goal", by=calls.browser())
        self.start(taken, "word")
        self.tool("apply_work_item_changes", id=taken, **away)
        self.person(APPLY, id=taken, transition={"state": "ready"})
        self.assertIsNone(self.card(taken)["start_on_word"])

    def test_one_call_takes_it_back_up_with_the_owners_word_on_the_start(self) -> None:
        for when, stands in (("word", True), ("now", False)):
            with self.subTest(when=when):
                goal = self.filed("A goal", kind="goal", by=calls.browser())
                self.start(goal, "word")
                self.tool(
                    "apply_work_item_changes", id=goal, defer={"until": UNTIL, "reason": "later"}
                )
                back = {"state": "ready", "acceptance": "assignment"}
                self.tool(
                    "apply_work_item_changes",
                    id=goal,
                    transition=back,
                    start={"when": when, "words": GO},
                )
                self.assertEqual(stands, self.card(goal)["start_on_word"] is not None)

    def merge(self, survivor: str, merged: str) -> dict:
        return self.tool("merge_work_items", id=survivor, items=[merged], verbose=True)

    def test_a_merge_moves_the_hold_to_an_accepted_survivor(self) -> None:
        survivor, _stage, task = self.tree()
        merged = self.filed("The same", kind="goal", by=calls.browser())
        self.start(merged, "word")
        question = self.hold(merged)
        answer = self.merge(survivor, merged)
        self.assertEqual(question, self.hold(survivor))
        self.assertIn(
            f"{merged} waited for the owner's word to start: {survivor} now does",
            answer["warnings"],
        )
        self.assertEqual(["ancestor_start_on_word"], self.card(task)["withheld"])

    def test_a_merge_of_two_held_goals_keeps_the_survivors_hold_alone(self) -> None:
        survivor, _stage, _task = self.held()
        merged = self.filed("The same", kind="goal", by=calls.browser())
        self.start(merged, "word")
        kept, gone = self.hold(survivor), self.hold(merged)
        self.merge(survivor, merged)
        held = questions.start_holds(self.conn, spaces=[self.space])
        self.assertEqual([kept], [row["request_id"] for row in held])
        self.assertEqual("withdrawn", self.request(gone)["expired_reason"])

    def test_a_merge_that_would_lose_the_hold_is_refused(self) -> None:
        survivor = self.filed("Not accepted", kind="goal")
        merged = self.filed("Held", kind="goal", by=calls.browser())
        self.start(merged, "word")
        self.refused(functools.partial(self.merge, survivor, merged))
        self.assertIsNotNone(self.card(merged)["start_on_word"])

    def test_a_held_goal_is_not_made_a_task_by_anyone(self) -> None:
        goal = self.filed("Empty", kind="goal", by=calls.browser())
        self.start(goal, "word")
        convert = functools.partial(self.tool, "apply_work_item_changes", id=goal)
        for by in (AGENT, calls.browser()):
            with self.subTest(by=by.source):
                self.refused(functools.partial(convert, by=by, convert={"to": "task"}))
        self.assertIsNotNone(self.card(goal)["start_on_word"])


if __name__ == "__main__":
    unittest.main()
