"""Writes an agent attaches to the options of its question, carried out by the owner's answer.

The expectations come from the contract of option actions: the line under an option is
composed by the server from the action and is what the answer carries out; an action
whose item went another way since it was asked is not made, says why, and the agent
that asked hears it; an action on another item meets every refusal that item's write
meets, and one refused leaves nothing behind while the others still run; only the
owner's answer carries anything out. The expected lines and reasons are written out
here, not rebuilt with the module's own composer.
"""

from __future__ import annotations

import json
import os
import sqlite3
import tempfile
import unittest
from collections.abc import Callable
from typing import Any
from unittest import mock

from server import store
from server.planning import calls, model, person_events, requests, service

AGENT = calls.Identity(calls.CONFIRMED, calls.CLAUDE_PAIR, session_id="session-a")
OTHER = calls.Identity(calls.CONFIRMED, calls.CLAUDE_PAIR, session_id="session-b")
ASKER = "claude (session session-a)"
SUMMARY = {"done": "Nothing: not needed any more.", "next": "Nothing."}


class Harness(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "valkama.sqlite3")}
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Alpha", key="ALPHA")
        self.conn.commit()
        self.asked = self.filed("Decide the exports")

    # -- writes ---------------------------------------------------------------------

    def call(
        self, by: calls.Identity, tool: str, write: Callable[..., Any], *args: Any, **kwargs: Any
    ) -> Any:
        try:
            with calls.bind(by, tool):
                result = write(self.conn, *args, **kwargs)
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        return result

    def filed(self, title: str, steps: list[str] | None = None) -> str:
        created = self.call(
            calls.browser(),
            "/api/planning/work-item/create",
            service.create_work_item,
            space="ALPHA",
            title=title,
        )
        reference = str(created["reference"])
        if steps:
            self.call(
                calls.browser(),
                "/api/planning/work-item/update",
                service.set_checklist,
                reference,
                steps,
            )
        return reference

    def ask(self, options: list[dict], *, by: calls.Identity = AGENT, **more: object) -> dict:
        fields = [
            {
                "id": "answer",
                "label": "Answer",
                "type": "choice",
                "required": True,
                "options": options,
            }
        ]
        return self.call(
            by,
            "create_work_item_request",
            requests.create,
            self.asked,
            kind="question",
            prompt="What becomes of these?",
            fields=fields,
            author="claude",
            **more,
        )

    def answer(self, question: dict, choice: str, *, by: calls.Identity | None = None) -> dict:
        row = self.request(question["request_id"])
        return self.call(
            by or calls.browser(),
            "/api/modules/planning/requests/answer",
            requests.resolve,
            question["request_id"],
            status="answered",
            expected_revision=int(row["revision"]),
            answers={"answer": choice},
            author="user",
        )

    def move(self, reference: str, state: str, reason: str = "") -> None:
        self.call(
            calls.browser(),
            "/api/planning/work-item/transition",
            service.transition_work_item,
            reference,
            state,
            reason=reason,
        )

    # -- reads ----------------------------------------------------------------------

    def request(self, request_id: str) -> sqlite3.Row:
        return self.conn.execute(
            "SELECT * FROM work_item_requests WHERE request_id = ?", (request_id,)
        ).fetchone()

    def item(self, reference: str) -> dict:
        return service.get_work_item(self.conn, reference)

    def state(self, reference: str) -> str:
        return str(self.item(reference)["state"]["key"])

    def events(self, reference: str, action: str) -> list[str]:
        return [
            str(row[0])
            for row in self.conn.execute(
                "SELECT detail FROM work_item_events WHERE work_item_id = ? AND action = ?"
                " ORDER BY id",
                (self.item(reference)["work_item_id"], action),
            )
        ]

    def lines(self, question: dict, option: str) -> list[str]:
        [chosen] = [o for o in question["fields"][0]["options"] if o["id"] == option]
        return [action["text"] for action in chosen["actions"]]


class LineTests(Harness):
    def test_the_line_under_an_option_is_what_its_answer_carries_out(self) -> None:
        """Several items in one option: each line the server composed is the write made."""

        two, three, four = self.filed("Two"), self.filed("Three"), self.filed("Four")
        question = self.ask(
            [
                {
                    "id": "cancel",
                    "label": "Cancel them",
                    "actions": [
                        {"do": "close", "item": two, "state": "cancelled", "summary": SUMMARY},
                        {"do": "close", "item": three, "state": "cancelled", "summary": SUMMARY},
                        {"do": "link", "item": four, "other": two, "kind": "relates-to"},
                        {
                            "do": "transition",
                            "item": four,
                            "state": "blocked",
                            "reason": "waits for the vendor",
                        },
                    ],
                },
                {"id": "keep", "label": "Keep them"},
            ]
        )
        expected = [
            f"Close {two} «Two» in cancelled, with the summary: Nothing: not needed any more.",
            f"Close {three} «Three» in cancelled, with the summary: Nothing: not needed any more.",
            f"Link {four} «Four» relates-to {two}",
            f"Move {four} «Four» to blocked: waits for the vendor",
        ]
        self.assertEqual(expected, self.lines(question, "cancel"))
        [cancel, keep] = question["fields"][0]["options"]
        self.assertEqual(
            {
                "key": "close",
                "values": {
                    "reference": two,
                    "title": "Two",
                    "state": "cancelled",
                    "summary": SUMMARY,
                },
            },
            cancel["actions"][0]["line"],
        )
        self.assertNotIn("actions", keep)

        record = self.answer(question, "cancel")

        self.assertEqual(
            {"answer": [{"outcome": "carried_out", "why": None}] * 4}, record["option_results"]
        )
        self.assertEqual(
            ("cancelled", "cancelled", "blocked"),
            (self.state(two), self.state(three), self.state(four)),
        )
        self.assertEqual(SUMMARY["done"], self.item(two)["summary"]["done"])
        self.assertEqual([f"relates-to {two}"], self.events(four, "linked"))
        self.assertEqual(
            [f"carried_out: {line}" for line in expected], self.events(self.asked, "option_action")
        )
        # The owner made the writes, as asked by the agent that asked.
        self.assertEqual(
            [f"blocked: waits for the vendor; as asked by {ASKER}"],
            self.events(four, "transitioned"),
        )
        # A read gives the same results; a choice of the option without actions runs nothing.
        self.assertEqual(
            record["option_results"],
            requests.get(self.conn, question["request_id"])["option_results"],
        )

    def test_the_history_gives_each_event_the_action_it_records(self) -> None:
        """The event's line is cut at its limit; what a person reads it from is whole."""

        two, three = self.filed("Two"), self.filed("Three")
        summary = {"done": "Not needed. " * 60, "next": "Nothing."}
        question = self.ask(
            [
                {
                    "id": "drop",
                    "label": "Drop them",
                    "actions": [
                        {"do": "close", "item": two, "state": "cancelled", "summary": summary},
                        {"do": "close", "item": three, "state": "cancelled", "summary": SUMMARY},
                    ],
                },
                {"id": "keep", "label": "Keep them"},
            ]
        )
        self.move(three, "blocked", "waits for the vendor")
        self.answer(question, "drop")

        def told() -> list[dict]:
            events = self.item(self.asked)["events"]
            return [event for event in events if event["action"] == "option_action"]

        made, left = told()
        self.assertEqual(512, len(made["detail"]))
        self.assertEqual(("carried_out", None), (made["option"]["outcome"], made["option"]["why"]))
        self.assertEqual(
            {
                "key": "close",
                "values": {
                    "reference": two,
                    "title": "Two",
                    "state": "cancelled",
                    "summary": {"done": summary["done"].strip(), "next": "Nothing."},
                },
            },
            made["option"]["line"],
        )
        self.assertEqual("inapplicable", left["option"]["outcome"])
        self.assertTrue(left["detail"].endswith(f": {left['option']['why']}"))
        # The question gone, its events stay as recorded, with nothing to read them from.
        self.conn.execute(
            "UPDATE work_item_requests SET option_results = NULL WHERE request_id = ?",
            (question["request_id"],),
        )
        self.assertEqual([False, False], ["option" in event for event in told()])

    def test_an_option_without_actions_carries_nothing_out(self) -> None:
        two = self.filed("Two")
        question = self.ask(
            [
                {
                    "id": "cancel",
                    "label": "Cancel it",
                    "actions": [
                        {"do": "close", "item": two, "state": "cancelled", "summary": SUMMARY}
                    ],
                },
                {"id": "keep", "label": "Keep it"},
            ]
        )
        record = self.answer(question, "keep")
        self.assertNotIn("option_results", record)
        self.assertEqual("ready", self.state(two))
        self.assertEqual([], self.events(self.asked, "option_action"))

    def test_a_tick_and_a_put_off_say_what_they_do(self) -> None:
        two = self.filed("Two", ["Write the note"])
        step = self.item(two)["checklist"][0]["id"]
        question = self.ask(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [
                        {"do": "tick", "item": two, "step": step[:8]},
                        {
                            "do": "defer",
                            "item": self.asked,
                            "until": "2099-01-02",
                            "reason": "after the release",
                        },
                    ],
                }
            ]
        )
        self.assertEqual(
            [
                f"Tick «Write the note» on {two} «Two»",
                f"Put {self.asked} «Decide the exports» off until 2099-01-02: after the release",
            ],
            self.lines(question, "go"),
        )
        self.answer(question, "go")
        self.assertTrue(self.item(two)["checklist"][0]["done"])
        self.assertEqual("deferred", self.state(self.asked))

    def test_a_put_off_takes_what_is_done_then_from_the_option_or_leaves_it(self) -> None:
        """Named, it is what the owner chose with the option; not named, new work goes back by
        itself and work put off already keeps what stood, and the line says which it is."""

        for standing, named, then in (
            (None, None, "work"),
            (None, "ask", "ask"),
            ("ask", None, "ask"),
            ("ask", "work", "work"),
            ("work", None, "work"),
        ):
            with self.subTest(standing=standing, named=named):
                item = self.filed("Two")
                if standing is not None:
                    self.call(
                        calls.browser(),
                        "/api/planning/work-item/defer",
                        service.defer_work_item,
                        item,
                        until="2099-01-01",
                        reason="waits",
                        then=standing,
                    )
                action = {"do": "defer", "item": item, "until": "2099-01-02", "reason": "later"}
                if named is not None:
                    action["then"] = named
                question = self.ask([{"id": "go", "label": "Go", "actions": [action]}])
                [line] = self.lines(question, "go")
                self.assertEqual(then == "ask", "then ask" in line, line)
                self.answer(question, "go")
                self.assertEqual(
                    ("2099-01-02T00:00:00Z", then),
                    (self.item(item)["deferred"]["until"], self.item(item)["deferred"]["then"]),
                )


class InapplicableTests(Harness):
    def test_an_inapplicable_action_is_not_made_and_the_agent_hears_why(self) -> None:
        two, three = self.filed("Two"), self.filed("Three")
        question = self.ask(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [
                        {"do": "transition", "item": two, "state": "triage"},
                        {"do": "transition", "item": three, "state": "triage"},
                    ],
                }
            ]
        )
        self.move(
            two, "blocked", reason="waits for the vendor"
        )  # It went another way before the owner answered.

        record = self.answer(question, "go")

        why = f"{two} moved from ready to blocked since"
        self.assertEqual(
            [{"outcome": "inapplicable", "why": why}, {"outcome": "carried_out", "why": None}],
            record["option_results"]["answer"],
        )
        self.assertEqual(("blocked", "triage"), (self.state(two), self.state(three)))
        self.assertEqual(
            [
                f"inapplicable: Move {two} «Two» to triage: {why}",
                f"carried_out: Move {three} «Three» to triage",
            ],
            self.events(self.asked, "option_action"),
        )
        # The agent that asked follows the item it does not hold, and is told what the
        # answer did there, the reason with it, as it is told what a person did.
        item_id = self.item(self.asked)["work_item_id"]
        self.assertIn(
            "session-a",
            [
                row[0]
                for row in self.conn.execute(
                    "SELECT session_id FROM work_item_subscriptions WHERE work_item_id = ?",
                    (item_id,),
                )
            ],
        )
        told = person_events.since_last_agent_write(self.conn, item_id)
        self.assertEqual(
            [
                f"inapplicable: Move {two} «Two» to triage: {why}",
                f"carried_out: Move {three} «Three» to triage",
            ],
            [entry["text"] for entry in told if entry["kind"] == "option_action"],
        )
        self.assertIn("question_answered", [entry["kind"] for entry in told])

    def test_a_tick_finds_its_step_ticked_and_a_link_finds_it_there(self) -> None:
        two, three = self.filed("Two", ["Write the note"]), self.filed("Three")
        step = self.item(two)["checklist"][0]["id"]
        question = self.ask(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [
                        {"do": "tick", "item": two, "step": step},
                        {"do": "link", "item": two, "other": three, "kind": "blocks"},
                    ],
                }
            ]
        )
        self.call(
            calls.browser(), "/api/planning/work-item/tick", service.tick_checklist_item, two, step
        )
        self.call(
            calls.browser(),
            "/api/planning/work-item/link",
            service.link_work_items,
            two,
            three,
            "blocks",
        )
        record = self.answer(question, "go")
        self.assertEqual(
            [
                {"outcome": "inapplicable", "why": f"the step of {two} was ticked since"},
                {"outcome": "inapplicable", "why": f"{two} got the link blocks {three} since"},
            ],
            record["option_results"]["answer"],
        )


class RefusalTests(Harness):
    def test_an_action_on_another_item_meets_that_items_refusals(self) -> None:
        """Another session holds the item put off: refused as the owner's own put-off would
        be, with nothing left of it, while the next action is made."""

        held, three = self.filed("Held"), self.filed("Three")
        self.call(OTHER, "claim_work_item", service.claim_work_item, held, author="claude")
        question = self.ask(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [
                        {"do": "defer", "item": held, "until": "2099-01-02", "reason": "later"},
                        {"do": "close", "item": three, "state": "cancelled", "summary": SUMMARY},
                    ],
                }
            ]
        )
        record = self.answer(question, "go")
        why = f"{held} is held by claude (session session-b); pass force to put it off anyway"
        self.assertEqual(
            [{"outcome": "refused", "why": why}, {"outcome": "carried_out", "why": None}],
            record["option_results"]["answer"],
        )
        self.assertEqual(("dev", "cancelled"), (self.state(held), self.state(three)))
        self.assertEqual("claude (session session-b)", self.item(held)["claim_ref"])
        self.assertEqual(
            f"refused: Put {held} «Held» off until 2099-01-02: later: {why}",
            self.events(self.asked, "option_action")[0],
        )

    def test_a_refused_close_leaves_no_summary_behind(self) -> None:
        """Its guard refuses the move after the summary was written: both go."""

        open_step = self.filed("Open step", ["Still to do"])
        question = self.ask(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [
                        {"do": "close", "item": open_step, "state": "done", "summary": SUMMARY}
                    ],
                }
            ]
        )
        [result] = self.answer(question, "go")["option_results"]["answer"]
        self.assertEqual("refused", result["outcome"])
        self.assertIsNone(self.item(open_step)["summary"])
        self.assertEqual("ready", self.state(open_step))


class AskingTests(Harness):
    def refused(self, options: list[dict], expected: str, **more: Any) -> None:
        before = self.conn.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[0]
        with self.assertRaises(model.PlanningError) as refusal:
            self.ask(options, **more)
        self.assertIn(expected, str(refusal.exception))
        after = self.conn.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[0]
        self.assertEqual(before, after)

    def test_only_the_closed_set_of_writes_is_taken(self) -> None:
        two = self.filed("Two")
        self.refused(
            [{"id": "go", "label": "Go", "actions": [{"do": "run", "command": "rm -rf /"}]}],
            "option go: do is one of transition, close, tick, defer, link, unlink",
        )
        self.refused(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [
                        {"do": "transition", "item": two, "state": "ready", "command": "x"}
                    ],
                }
            ],
            "option go: transition takes state, and may add reason",
        )

    def test_each_action_is_checked_as_its_write_would_be(self) -> None:
        two = self.filed("Two")
        cases = [
            ({"do": "transition", "item": two, "state": "nowhere"}, "nowhere"),
            ({"do": "transition", "item": two, "state": "done"}, "done closes the item"),
            ({"do": "transition", "item": two, "state": "ready"}, "stands in ready already"),
            (
                {"do": "close", "item": two, "state": "triage", "summary": SUMMARY},
                "triage does not close the item",
            ),
            ({"do": "close", "item": two, "summary": {"done": "x"}}, "summary.next"),
            ({"do": "defer", "item": two, "until": "someday", "reason": "x"}, "until someday"),
            ({"do": "link", "item": two, "other": two, "kind": "blocks"}, "linked to itself"),
            (
                {"do": "unlink", "item": two, "other": self.asked, "kind": "blocks"},
                "has no link blocks",
            ),
            ({"do": "close", "item": "ALPHA-99", "summary": SUMMARY}, "ALPHA-99"),
        ]
        for action, expected in cases:
            with self.subTest(action=action):
                self.refused([{"id": "go", "label": "Go", "actions": [action]}], expected)

    def test_one_option_moves_one_item_once(self) -> None:
        two = self.filed("Two")
        self.refused(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [
                        {"do": "transition", "item": two, "state": "triage"},
                        {"do": "close", "item": two, "summary": SUMMARY},
                    ],
                }
            ],
            f"moves {two} more than once",
        )

    def test_actions_ride_only_a_question_the_owner_answers_with_one_option(self) -> None:
        two = self.filed("Two")
        action = {"do": "transition", "item": two, "state": "triage"}
        with self.assertRaises(model.PlanningError) as refusal:
            self.call(
                AGENT,
                "create_work_item_request",
                requests.create,
                self.asked,
                kind="question",
                prompt="Which?",
                author="claude",
                fields=[
                    {
                        "id": "pick",
                        "label": "Pick",
                        "type": "multi_choice",
                        "required": False,
                        "options": [{"id": "a", "label": "A", "actions": [action]}],
                    }
                ],
            )
        self.assertIn("actions go on the options of a choice field", str(refusal.exception))


class OwnerOnlyTests(Harness):
    def setUp(self) -> None:
        super().setUp()
        self.two = self.filed("Two")
        self.question = self.ask(
            [
                {
                    "id": "go",
                    "label": "Go",
                    "actions": [{"do": "transition", "item": self.two, "state": "triage"}],
                }
            ]
        )

    def test_an_agent_cannot_answer_it_and_nobody_declines_it(self) -> None:
        with self.assertRaises(model.OwnerOnlyError):
            self.answer(self.question, "go", by=OTHER)
        row = self.request(self.question["request_id"])
        with self.assertRaises(model.PlanningError) as refusal:
            self.call(
                calls.browser(),
                "/api/modules/planning/requests/decline",
                requests.resolve,
                self.question["request_id"],
                status="declined",
                expected_revision=int(row["revision"]),
            )
        self.assertIn("never declined", str(refusal.exception))
        self.assertEqual("ready", self.state(self.two))

    def test_a_withdrawn_question_carries_nothing_out(self) -> None:
        row = self.request(self.question["request_id"])
        self.call(
            AGENT,
            "expire_work_item_request",
            requests.resolve,
            self.question["request_id"],
            status="expired",
            expected_revision=int(row["revision"]),
            author="claude",
        )
        self.assertEqual("ready", self.state(self.two))
        self.assertIsNone(self.request(self.question["request_id"])["option_results"])

    def test_its_answer_is_not_changed(self) -> None:
        self.answer(self.question, "go")
        row = self.request(self.question["request_id"])
        with self.assertRaises(model.PlanningError) as refusal:
            self.call(
                calls.browser(),
                "/api/modules/planning/requests/change",
                requests.change,
                self.question["request_id"],
                expected_revision=int(row["revision"]),
                answers={"answer": "go"},
            )
        self.assertIn("[purpose]", str(refusal.exception))
        self.assertEqual(
            json.loads(row["option_results"]), {"answer": [{"outcome": "carried_out", "why": None}]}
        )


if __name__ == "__main__":
    unittest.main()
