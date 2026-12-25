"""A remainder a worker writes as a condition of its task is not lost in silence.

A worker finished its part, saw what the change did not cover and wrote that into its
report; the agent that closed the task read the report, and the remainder went nowhere.
As an open condition it holds the close, and another agent ticks it only saying what
closes it. The cases send every write as a client does, under the identity it proved.
"""

from __future__ import annotations

import os
import tempfile
import unittest
from unittest import mock

from server import store
from server.planning import api, calls, model, service, tools

SESSION = "11111111-2222-4333-8444-555555555555"
OTHER_SESSION = "99999999-2222-4333-8444-555555555555"
REMAINDER = "The export of old reports still writes local time"


def agent(session: str = SESSION, agent_id: str | None = None) -> calls.Identity:
    return calls.Identity(
        state=calls.CONFIRMED,
        source=calls.CLAUDE_PAIR,
        session_id=session,
        agent_id=agent_id,
        client="claude",
    )


LEAD = agent()
WORKER = agent(agent_id="a7")
OTHER = agent(OTHER_SESSION)
#: A client that sent nothing its session could be proved by.
UNPROVED = calls.Identity(state=calls.UNCONFIRMED, source=calls.MCP, client="claude")
APPLY = "/api/planning/work-item/apply"


class StepAuthorTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "valkama.sqlite3")}
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Reports", key="REP")

    def tool(self, by: calls.Identity, name: str, **arguments: object) -> dict:
        try:
            with calls.bind(by, name):
                answer = tools.OPS[name](self.conn, arguments)
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        assert isinstance(answer, dict)
        return answer

    def apply(self, by: calls.Identity, reference: str, **groups: object) -> dict:
        return self.tool(by, "apply_work_item_changes", id=reference, **groups)

    def http(self, by: calls.Identity, path: str, **payload: object) -> dict:
        try:
            with calls.bind(by, path):
                handled = api.handle_post(self.conn, path, payload)
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        assert handled is not None
        return handled[1]

    def filed(self, by: calls.Identity = LEAD, *steps: str, **fields: object) -> str:
        """A task `by` files with its conditions, one unless `steps` name them."""

        answer = self.tool(
            by,
            "create_work_item",
            space="REP",
            title="Write report times in UTC",
            acceptance="assignment",
            checklist=list(steps) or ["New reports carry UTC"],
            **fields,
        )
        return str(answer["reference"])

    def step(self, reference: str, text: str = REMAINDER) -> dict:
        return next(
            step
            for step in service.get_work_item(self.conn, reference)["checklist"]
            if step["text"] == text
        )

    def added(self, reference: str, by: calls.Identity = WORKER, text: str = REMAINDER) -> str:
        """The id of a condition `by` adds to a task during the work."""

        self.apply(by, reference, checklist_add={"items": [text]})
        return str(self.step(reference, text)["id"])

    def events(self, reference: str, action: str) -> list[str]:
        return [
            event["detail"]
            for event in service.get_work_item(self.conn, reference)["events"]
            if event["action"] == action
        ]

    def refused(self, act: object, *said: str) -> None:
        """`act` is refused under `[checklist]`, says each of `said` and writes nothing."""

        before = list(self.conn.iterdump())
        with self.assertRaises((model.PlanningError, api.PlanningHttpError)) as refusal:
            act()  # type: ignore[operator]
        status, body = api.error_response(refusal.exception)
        message = body["error"]["message"]
        self.assertEqual(400, status, message)
        for part in ("[checklist]", *said):
            self.assertIn(part, message)
        self.assertEqual(before, list(self.conn.iterdump()))

    # -- the remainder ---------------------------------------------------------------

    def test_a_workers_remainder_is_closed_only_by_saying_what_closes_it(self) -> None:
        reference = self.filed()
        first = self.step(reference, "New reports carry UTC")["id"]
        self.apply(WORKER, reference, claim=True)
        remainder = self.added(reference)
        self.apply(WORKER, reference, checklist_ticks=[first])
        close = {
            "summary": {"done": "Reports carry UTC", "next": "nothing"},
            "transition": "completed",
        }
        with self.assertRaisesRegex(api.PlanningHttpError, "1 open checklist step"):
            self.apply(LEAD, reference, **close)
        shown = (REMAINDER, "claude agent a7", "checklist_ticks", remainder, '"evidence"')
        listed = [
            {"id": first, "text": "New reports carry UTC", "done": True},
            {"id": remainder, "text": REMAINDER, "done": True},
        ]
        by_text = ["New reports carry UTC", {"text": REMAINDER, "done": True}]
        tick = {"item_id": remainder, "force": True}
        for label, act in {
            "a tick": lambda: self.apply(LEAD, reference, checklist_ticks=[remainder]),
            "a forced tick": lambda: self.apply(LEAD, reference, checklist_ticks=[tick]),
            "a tick that closes": lambda: self.apply(
                LEAD, reference, checklist_ticks=[remainder], **close
            ),
            "the whole list": lambda: self.apply(LEAD, reference, checklist=listed),
            "the whole list by text": lambda: self.apply(
                LEAD, reference, checklist={"items": by_text, "force": True}
            ),
            "another session": lambda: self.apply(OTHER, reference, checklist_ticks=[remainder]),
            "an unproved session": lambda: self.apply(
                UNPROVED, reference, checklist_ticks=[remainder]
            ),
            "the HTTP tick": lambda: self.http(
                LEAD, "/api/planning/work-item/checklist/tick", id=reference, item_id=remainder
            ),
            "the HTTP list": lambda: self.http(
                LEAD, "/api/planning/work-item/checklist", id=reference, items=listed
            ),
        }.items():
            with self.subTest(label):
                self.refused(act, *shown)
        reason = {"skip": "filed as REP-9"}
        answer = self.apply(
            LEAD,
            reference,
            checklist_ticks=[{"item_id": remainder, "evidence": reason}],
            **close,
        )
        self.assertFalse(answer["open"])
        self.assertEqual({**reason, "condition": REMAINDER}, self.stored(reference, remainder))

    def stored(self, reference: str, item_id: str) -> object:
        """What the store keeps as the evidence of a condition."""

        row = self.conn.execute(
            "SELECT checklist FROM work_items WHERE work_item_id = ?",
            (service.get_work_item(self.conn, reference)["work_item_id"],),
        ).fetchone()
        return next(step for step in model.checklist(row[0]) if step["id"] == item_id).get("proof")

    def test_a_remainder_merged_into_another_task_still_asks(self) -> None:
        reference, survivor = self.filed(), self.filed(LEAD, "Dates read as UTC")
        remainder = self.added(reference)
        self.tool(LEAD, "merge_work_items", id=survivor, items=[reference])
        self.refused(lambda: self.apply(LEAD, survivor, checklist_ticks=[remainder]), REMAINDER)

    def test_a_reworded_remainder_still_asks(self) -> None:
        reference = self.filed()
        remainder = self.added(reference)
        reworded = {"id": remainder, "text": "Old reports: UTC", "clarifies": True}
        self.apply(LEAD, reference, checklist=["New reports carry UTC", reworded])
        self.refused(lambda: self.apply(LEAD, reference, checklist_ticks=[remainder]), "Old")

    def test_a_full_list_of_remainders_is_recorded_whole(self) -> None:
        reference = self.filed()
        texts = [f"Remainder {number}" for number in range(model.MAX_CHECKLIST - 1)]
        self.apply(WORKER, reference, checklist_add={"items": texts})
        last = self.step(reference, texts[-1])["id"]
        self.refused(lambda: self.apply(LEAD, reference, checklist_ticks=[last]), texts[-1])

    # -- what is ticked as ever --------------------------------------------------------

    def test_other_conditions_are_ticked_without_a_word(self) -> None:
        person = calls.browser()
        ticks = {
            "one the task was filed with": (LEAD, None, WORKER),
            "one the author of the task added": (LEAD, LEAD, WORKER),
            "one the same agent added": (LEAD, WORKER, WORKER),
            "one a person added": (LEAD, person, WORKER),
            "one with no record of who added it": (LEAD, UNPROVED, WORKER),
            "a person's tick of a worker's": (LEAD, WORKER, person),
        }
        for label, (author, adder, ticker) in ticks.items():
            for path in ("checklist_ticks", "checklist"):
                with self.subTest(label, path=path):
                    reference = self.filed(author)
                    text = "New reports carry UTC" if adder is None else REMAINDER
                    if adder is not None:
                        self.http(adder, APPLY, id=reference, checklist_add=[text])
                    step = self.step(reference, text)["id"]
                    sent: dict[str, object] = {"checklist_ticks": [step]}
                    if path == "checklist":
                        steps = service.get_work_item(self.conn, reference)["checklist"]
                        sent = {
                            path: [
                                {"id": each["id"], "text": each["text"], "done": each["id"] == step}
                                for each in steps
                            ]
                        }
                    self.http(ticker, APPLY, id=reference, **sent)
                    self.assertTrue(self.step(reference, text)["done"])

    def test_a_tick_already_made_is_confirmed_without_a_word(self) -> None:
        reference = self.filed()
        remainder = self.added(reference)
        self.apply(WORKER, reference, checklist_ticks=[remainder])
        self.apply(LEAD, reference, checklist_ticks=[remainder])
        # Reopened, it is open again, and closing it takes a word again.
        self.apply(LEAD, reference, checklist_ticks=[{"item_id": remainder, "done": False}])
        self.refused(lambda: self.apply(LEAD, reference, checklist_ticks=[remainder]), REMAINDER)

    # -- taking a condition off --------------------------------------------------------

    def test_an_agent_takes_a_condition_off_a_task_only_with_a_reason(self) -> None:
        reference = self.filed(LEAD, "New reports carry UTC", "Old reports carry UTC")
        kept, other = (
            self.step(reference, text)["id"]
            for text in ("New reports carry UTC", "Old reports carry UTC")
        )
        removal = [{"id": kept, "text": "New reports carry UTC"}]
        reword = [*removal, {"id": other, "text": "Old reports are deleted"}]
        for label, steps in {"removal": removal, "rewording": reword}.items():
            for by in (LEAD, WORKER, UNPROVED):
                with self.subTest(label, by=by.agent_id):
                    self.refused(
                        lambda steps=steps, by=by: self.apply(
                            by, reference, checklist={"items": steps, "force": True}
                        ),
                        '"checklist_reason": "',
                        "clarifies",
                    )
        self.refused(
            lambda: self.http(
                LEAD, "/api/planning/work-item/checklist", id=reference, items=removal
            )
        )
        clarified = [*removal, {"id": other, "text": "Old reports: UTC", "clarifies": True}]
        self.apply(LEAD, reference, checklist=clarified)
        self.assertEqual("2, clarified 2", self.events(reference, "checklist_replaced")[-1])
        self.apply(LEAD, reference, checklist=removal, checklist_reason="REP-9 covers it")
        self.assertEqual("1: REP-9 covers it", self.events(reference, "checklist_replaced")[-1])
        self.http(calls.browser(), APPLY, id=reference, checklist=[])
        self.assertEqual([], service.get_work_item(self.conn, reference)["checklist"])


if __name__ == "__main__":
    unittest.main()
