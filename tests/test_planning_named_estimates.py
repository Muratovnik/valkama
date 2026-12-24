"""An estimate named as an agent takes work, and the refusal where the owner requires one.

Every case goes through the door a client uses: the MCP call, or the HTTP write under the
identity of the agent, the person or the launch that makes it. The requirement is off until
the owner turns it on, so the cases of the refusal turn it on first. A refused call is
committed, as the HTTP surface commits whatever a handler leaves.
"""

from __future__ import annotations

import os
import tempfile
import unittest
from typing import Any
from unittest import mock

from server import mcp_surface, store
from server.planning import api, calls, model, participation, service
from tests.planning_fixtures import standing_in

SESSION = "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e"
OTHER = "019a3c2e-9999-7c11-9e0f-2f4b6d8a1c3e"
CLAIM = "/api/planning/work-item/claim"
#: A refusal, raised as it is or, by a batch, with the group it came from.
REFUSED = (model.WorkflowGuardError, api.PlanningHttpError)


def session(name: str = SESSION, agent: str | None = None) -> calls.Identity:
    """A session proved by its client, or a subagent of it."""

    return calls.Identity(
        state=calls.CONFIRMED,
        source=calls.CLAUDE_HOOK,
        session_id=name,
        agent_id=agent,
        tool_use_id="t",
        client="claude",
    )


class EstimateCase(unittest.TestCase):
    required = True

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
        service.create_planning_space(self.conn, name="Estimates", key="EST")
        if self.required:
            with calls.bind(calls.browser(), "participation"):
                participation.write_value(self.conn, None, "estimate_required", "on")
        self.task = self.item("ready")
        self.conn.commit()

    def item(self, state: str = "ready", *steps: str) -> str:
        reference = str(standing_in(self.conn, state, space="EST", title="Work")["reference"])
        if steps:
            service.set_checklist(self.conn, reference, list(steps))
        self.conn.commit()
        return reference

    def step(self, reference: str, index: int = 0) -> str:
        return str(service.get_work_item(self.conn, reference)["checklist"][index]["id"])

    # -- the two doors ---------------------------------------------------------

    def tool(self, name: str, who: str = SESSION, **arguments: object) -> dict:
        answer = mcp_surface.run_tool_call(self.conn, name, arguments, meta={"sessionId": who})
        self.conn.commit()
        assert isinstance(answer, dict)
        return answer

    def post(self, who: calls.Identity, path: str, **payload: object) -> dict:
        with calls.bind(who, path):
            found = api.handle_post(self.conn, path, payload)
        self.conn.commit()
        assert found is not None
        return found[1]

    def refused(self, name: str, who: str = SESSION, **arguments: object) -> str:
        with self.assertRaises(REFUSED) as caught:
            self.tool(name, who, **arguments)
        self.conn.commit()
        self.assertIn("[estimate]", str(caught.exception))
        return str(caught.exception)

    def denied(self, who: calls.Identity, path: str, **payload: object) -> str:
        with self.assertRaises(REFUSED) as caught:
            self.post(who, path, **payload)
        self.conn.commit()
        self.assertIn("[estimate]", str(caught.exception))
        return str(caught.exception)

    # -- what is left ----------------------------------------------------------

    def named(self, reference: str) -> list[tuple[int, bool]]:
        """The item's estimates in order: the minutes, and whether of a step."""

        identity = service.get_work_item(self.conn, reference)["work_item_id"]
        return [
            (int(row[0]), bool(row[1]))
            for row in self.conn.execute(
                "SELECT minutes, step_id IS NOT NULL FROM work_item_estimates"
                " WHERE work_item_id = ? ORDER BY estimate_id",
                (identity,),
            )
        ]

    def history(self, reference: str) -> list[tuple[str, str]]:
        return [
            (str(event["action"]), str(event["detail"]))
            for event in service.get_work_item(self.conn, reference)["events"]
        ]

    def written(self) -> tuple:
        """What a refused call must leave as it was: the items, the history and the calls."""

        return tuple(
            tuple(tuple(row) for row in self.conn.execute(f"SELECT * FROM {table}"))
            for table in ("work_items", "work_item_events", "work_item_estimates")
        )


class RequiredTests(EstimateCase):
    def test_each_way_of_taking_work_is_refused_without_an_estimate_and_passes_with_one(
        self,
    ) -> None:
        stepped = self.item("ready", "First")
        step = self.step(stepped)
        cases: list[tuple[str, dict[str, Any], bool]] = [
            ("claim_work_item", {"id": self.task}, False),
            ("claim_work_item_checklist_item", {"id": stepped, "item_id": step}, True),
            ("apply_work_item_changes", {"id": self.item(), "claim": True}, False),
            ("create_work_item", {"space": "EST", "title": "Found", "claim": True}, False),
        ]
        for name, arguments, of_step in cases:
            with self.subTest(name):
                before = self.written()
                said = self.refused(name, **arguments)
                self.assertIn('"estimate_minutes": <1-6000>', said)
                self.assertEqual(before, self.written())
                answer = self.tool(name, **arguments, estimate_minutes=45)
                reference = str(arguments.get("id") or answer["reference"])
                self.assertEqual([(45, of_step)], self.named(reference))
                self.assertIn(
                    ("estimated", "45: First" if of_step else "45"), self.history(reference)
                )
                self.assertEqual(45, answer["estimate"]["minutes"])
                if not of_step:
                    self.assertEqual(45, answer["estimate"]["plan_minutes"])

    def test_force_carries_a_takeover_but_never_the_estimate(self) -> None:
        self.tool("claim_work_item", id=self.task, estimate_minutes=30)
        self.refused("claim_work_item", OTHER, id=self.task, force=True)
        self.assertEqual(
            SESSION, service.get_work_item(self.conn, self.task)["claim"]["session_id"]
        )
        taken = self.tool("claim_work_item", OTHER, id=self.task, force=True, estimate_minutes=10)
        # The plan stays the first agent's; the new holder's number says what is left.
        self.assertEqual({"minutes": 10, "plan_minutes": 30}, taken["estimate"])
        self.assertEqual([(30, False), (10, False)], self.named(self.task))

    def test_a_held_or_closed_task_is_refused_for_that_and_not_for_the_estimate(self) -> None:
        self.tool("claim_work_item", id=self.task, estimate_minutes=30)
        for reference, guard in ((self.task, "held by"), (self.item("done"), "[closed]")):
            with self.subTest(reference), self.assertRaises(model.PlanningError) as caught:
                self.tool("claim_work_item", OTHER, id=reference)
            self.assertIn(guard, str(caught.exception))
            self.assertNotIn("[estimate]", str(caught.exception))

    def test_the_holder_claims_again_without_a_new_number_until_it_lets_go(self) -> None:
        self.tool("claim_work_item", id=self.task, estimate_minutes=30)
        again = self.tool("claim_work_item", id=self.task)
        self.assertEqual({"minutes": 30, "plan_minutes": 30}, again["estimate"])
        self.assertEqual([(30, False)], self.named(self.task))
        # Handing it back needs no number and takes none.
        self.tool("claim_work_item", id=self.task, release=True)
        with self.assertRaises(model.PlanningError):
            self.tool("claim_work_item", id=self.task, release=True, estimate_minutes=5)
        self.refused("claim_work_item", id=self.task)
        self.tool("claim_work_item", id=self.task, estimate_minutes=12)
        self.assertEqual([(30, False), (12, False)], self.named(self.task))

    def test_another_agent_of_the_session_names_its_own(self) -> None:
        self.post(session(), CLAIM, id=self.task, estimate_minutes=30)
        # The whole task handed to it: a takeover within the session.
        self.denied(session(agent="a1"), CLAIM, id=self.task, force=True)
        answer = self.post(session(agent="a1"), CLAIM, id=self.task, force=True, estimate_minutes=8)
        self.assertEqual({"minutes": 8, "plan_minutes": 30}, answer["estimate"])

    def test_a_person_takes_work_with_no_estimate_and_the_agent_after_one_names_it(self) -> None:
        answer = self.post(calls.browser(), CLAIM, id=self.task)
        self.assertNotIn("estimate_missing", answer)
        self.post(calls.browser(), CLAIM, id=self.task, release=True)
        self.refused("claim_work_item", id=self.task)
        # The person's own claim was no agent's taking, so the agent's number is the plan.
        taken = self.tool("claim_work_item", id=self.task, estimate_minutes=20)
        self.assertEqual({"minutes": 20, "plan_minutes": 20}, taken["estimate"])

    def test_steps_taken_at_once_are_each_estimated_by_their_agent(self) -> None:
        shared = self.item("ready", "First", "Second")
        path = "/api/planning/work-item/checklist/claim"
        self.post(session(), CLAIM, id=shared, estimate_minutes=60)
        for index, agent in enumerate(("a1", "a2")):
            step = self.step(shared, index)
            self.denied(session(agent=agent), path, id=shared, item_id=step)
            self.post(session(agent=agent), path, id=shared, item_id=step, estimate_minutes=15)
            # Its holder takes it again with the estimate it has.
            self.post(session(agent=agent), path, id=shared, item_id=step)
        self.assertEqual([(60, False), (15, True), (15, True)], self.named(shared))
        # The steps leave the estimate of the task as it stands.
        again = self.post(session(), CLAIM, id=shared)
        self.assertEqual({"minutes": 60, "plan_minutes": 60}, again["estimate"])

    def test_a_space_may_ask_for_none(self) -> None:
        space = str(service.get_work_item(self.conn, self.task)["planning_space_id"])
        participation.write_value(self.conn, space, "estimate_required", "off")
        self.assertTrue(self.tool("claim_work_item", id=self.task)["estimate_missing"])

    def test_the_refusal_says_how_long_done_tasks_took_once_five_are_measured(self) -> None:
        def measured(seconds: float) -> None:
            identity = service.get_work_item(self.conn, self.item("done"))["work_item_id"]
            self.conn.execute(
                "UPDATE work_items SET started_at = '2026-11-06T00:00:00Z' WHERE work_item_id = ?",
                (identity,),
            )
            self.conn.execute(
                "INSERT INTO usage_segments(run_id, session_id, model, started_at, ended_at,"
                " seconds, work_item_id, input_tokens, quality) VALUES (?, 's', 'model-a', ?, ?,"
                " ?, ?, 1, 'observed')",
                (run, "2026-11-05T00:00:00Z", "2026-11-05T00:00:00Z", seconds, identity),
            )

        run = self.conn.execute(
            "INSERT INTO usage_runs(session_id, client, path) VALUES ('s', 'claude', 'p')"
        ).lastrowid
        for minutes in (5, 10, 15, 20):
            measured(minutes * 60)
        self.assertNotIn("Done tasks here", self.refused("claim_work_item", id=self.task))
        measured(25 * 60)
        said = self.refused("claim_work_item", id=self.task)
        self.assertIn("Done tasks here took 10 to 20 minutes, 15 in the middle", said)


class HandedOutTests(EstimateCase):
    """A task given by the queue or a launch, which nobody could estimate before seeing it."""

    def test_the_queue_gives_a_task_whose_next_write_names_the_estimate(self) -> None:
        given = self.tool("claim_ready_work_item", space="EST")
        self.assertTrue(given["work_item"]["estimate_due"])
        before = self.written()
        self.assertIn(
            "handed to you",
            self.refused("apply_work_item_changes", id=self.task, comment={"body": "On it"}),
        )
        self.assertEqual(before, self.written())
        self.refused("claim_work_item", id=self.task)
        answer = self.tool(
            "apply_work_item_changes", id=self.task, estimate_minutes=25, comment={"body": "On it"}
        )
        self.assertEqual({"minutes": 25, "plan_minutes": 25}, answer["estimate"])
        self.tool("apply_work_item_changes", id=self.task, comment={"body": "Going on"})
        self.assertEqual([(25, False)], self.named(self.task))

    def test_a_task_the_queue_gave_goes_back_with_no_estimate(self) -> None:
        self.tool("claim_ready_work_item", space="EST")
        self.tool("claim_work_item", id=self.task, release=True)
        self.assertEqual("ready", service.get_work_item(self.conn, self.task)["state"]["key"])
        self.assertEqual([], self.named(self.task))

    def test_only_the_holder_owes_it(self) -> None:
        self.tool("claim_ready_work_item", space="EST")
        self.tool("apply_work_item_changes", OTHER, id=self.task, comment={"body": "A note"})
        self.post(calls.browser(), "/api/planning/work-item/comment", id=self.task, body="Mine")

    def test_a_launched_session_names_it_in_its_first_write(self) -> None:
        with calls.bind(calls.launch(SESSION, "claude", own_session=True), "launch"):
            service.claim_work_item(self.conn, self.task, author="launch")
        self.conn.commit()
        path = "/api/planning/work-item/comment"
        self.denied(session(), path, id=self.task, body="Started")
        answer = self.post(
            session(), "/api/planning/work-item/apply", id=self.task, estimate_minutes=40
        )
        self.assertEqual({"minutes": 40, "plan_minutes": 40}, answer["estimate"])
        self.post(session(), path, id=self.task, body="Started")


class AcceptedTests(EstimateCase):
    """The requirement off, as the setting starts: the field is taken and nothing refused."""

    required = False

    def test_a_claim_without_an_estimate_passes_and_says_it_is_missing(self) -> None:
        answer = self.tool("claim_work_item", id=self.task)
        self.assertTrue(answer["estimate_missing"])
        # A number named later is no plan: the work was under way.
        later = self.tool("apply_work_item_changes", id=self.task, estimate_minutes=10)
        self.assertEqual({"minutes": 10, "plan_minutes": None}, later["estimate"])

    def test_the_queue_says_it_is_due_and_a_write_before_it_leaves_no_plan(self) -> None:
        given = self.tool("claim_ready_work_item", space="EST")
        self.assertTrue(given["work_item"]["estimate_due"])
        self.tool("apply_work_item_changes", id=self.task, comment={"body": "Working"})
        answer = self.tool("apply_work_item_changes", id=self.task, estimate_minutes=10)
        self.assertEqual({"minutes": 10, "plan_minutes": None}, answer["estimate"])

    def test_the_holder_estimates_anew_and_nobody_else_does(self) -> None:
        self.tool("claim_work_item", id=self.task, estimate_minutes=30)
        for claim, minutes in ((True, 20), (False, 15)):
            self.tool(
                "apply_work_item_changes", id=self.task, claim=claim, estimate_minutes=minutes
            )
        self.assertEqual([(30, False), (20, False), (15, False)], self.named(self.task))
        self.assertIn(
            "do not hold",
            self.refused("apply_work_item_changes", OTHER, id=self.task, estimate_minutes=5),
        )

    def test_only_whole_minutes_within_the_bounds_are_an_estimate(self) -> None:
        for value in (0, 6001, -5, 1.5, "30", True):
            with self.subTest(value), self.assertRaises(model.PlanningError):
                self.post(session(), CLAIM, id=self.task, estimate_minutes=value)
            self.conn.commit()
        self.assertEqual([], self.named(self.task))

    def test_a_new_item_takes_an_estimate_only_with_its_claim(self) -> None:
        before = self.written()
        with self.assertRaises(model.PlanningError):
            self.tool("create_work_item", space="EST", title="Found", estimate_minutes=5)
        self.conn.commit()
        self.assertEqual(before, self.written())


if __name__ == "__main__":
    unittest.main()
