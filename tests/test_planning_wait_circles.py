"""Work that waits for itself: refused by every write that would close the circle, and broken by
the sweep where it arose otherwise.

The oracle is the plain meaning of the waits. An item put off until another, or blocked by
it, goes on once that one closed; a goal closes once nothing under it is open, and the work
under a goal that waits is given to nobody. Where following these waits leads back to the item
it started from, nobody is ever given any of it. The refusal names the items on the way.
"""

from __future__ import annotations

import contextlib
import time
from collections.abc import Callable
from unittest import mock

from server.planning import service, wait_circles
from tests.test_planning_closing import APPLY, AS_A, AS_B
from tests.test_planning_deferral import CAME, WHY, Deferral

CLAIM = "/api/planning/work-item/claim"


class Circles(Deferral):
    def setUp(self) -> None:
        super().setUp()
        self.a, self.b, self.c = (self.made(name) for name in "abc")

    def blocks(self, blocker: str, blocked: str) -> dict:
        return self.person(APPLY, id=blocker, links=[{"kind": "blocks", "other": blocked}])

    def move(self, reference: str, parent: str) -> dict:
        return self.person(APPLY, id=reference, update={"parent": parent})

    def assert_refused(self, write: Callable[[], object], *named: str) -> None:
        before = self.written()
        status, error = self.refused(write)
        self.assertEqual((400, "invalid_request"), (status, error["code"]))
        self.assertIn("[wait_circle]", error["message"])
        for reference in named:
            self.assertIn(reference, error["message"])
        self.assertEqual(before, self.written())

    def unchecked(self) -> contextlib.AbstractContextManager[object]:
        """The writes of an earlier build, which refused no circle."""

        return mock.patch.object(wait_circles, "refuse", lambda *_given: None)


class RefusedTests(Circles):
    def test_two_items_put_off_until_each_other(self) -> None:
        self.defer(self.a, until=self.b)
        self.assert_refused(lambda: self.defer(self.b, until=self.a), self.a, self.b)
        self.defer(self.b, until=self.c)
        self.assert_refused(lambda: self.defer(self.c, until=self.a), self.a, self.b, self.c)

    def test_a_put_off_and_a_link_in_either_order(self) -> None:
        self.blocks(self.a, self.b)
        self.assert_refused(lambda: self.defer(self.a, until=self.b), self.a, self.b)
        self.defer(self.b, until=self.c)
        self.assert_refused(lambda: self.blocks(self.b, self.c), self.b, self.c)
        self.assert_refused(lambda: self.blocks(self.b, self.a), self.a, self.b)

    def test_a_move_under_the_goal_the_item_waits_for(self) -> None:
        self.defer(self.a, until=self.goal)
        self.assert_refused(lambda: self.move(self.a, self.goal), self.a, self.goal)

    def test_a_move_out_of_the_goal_that_waits_is_no_circle(self) -> None:
        """The goal waits for G2, and so does its task until it is moved under G2."""

        other = self.made("G2", "goal")
        self.move(self.a, self.goal)
        self.blocks(other, self.goal)
        self.move(self.a, other)
        self.assertEqual(
            (self.identity(other),),
            tuple(
                self.conn.execute(
                    "SELECT parent_id FROM work_items WHERE work_item_id = ?",
                    (self.identity(self.a),),
                ).fetchone()
            ),
        )

    def test_a_goal_waits_for_its_own_work_only_while_somebody_works_on_it(self) -> None:
        self.move(self.a, self.goal)
        self.assert_refused(lambda: self.defer(self.goal, until=self.a), self.a, self.goal)
        self.person(CLAIM, id=self.a)
        self.defer(self.goal, until=self.a)
        self.assertEqual({}, self.sweep())
        self.person(CLAIM, id=self.a, release=True)
        self.assertEqual(1, self.sweep()["circles"])
        self.assertEqual("ready", self.category(self.a))
        self.assertIsNone(self.condition(self.goal))

    def test_a_merge_that_takes_over_both_waits(self) -> None:
        """b is put off until a; c, merged into a, is blocked by b."""

        self.defer(self.b, until=self.a)
        self.blocks(self.b, self.c)
        self.assert_refused(
            lambda: self.agent("merge_work_items", AS_B, id=self.a, items=[self.c], force=True),
            self.a,
            self.b,
        )

    def test_an_option_of_a_question_that_would_close_one(self) -> None:
        self.defer(self.a, until=self.b)
        option = {
            "id": "later",
            "label": "Later",
            "actions": [{"do": "defer", "item": self.b, "until": self.a, "reason": WHY}],
        }
        field = {"id": "way", "label": "Way", "type": "choice", "required": True}
        question = {
            "kind": "question",
            "prompt": "When?",
            "fields": [{**field, "options": [option, {"id": "now", "label": "Now"}]}],
        }
        self.assert_refused(
            lambda: self.agent("apply_work_item_changes", AS_A, id=self.c, questions=[question]),
            self.a,
            self.b,
        )

    def test_ordinary_waits_are_taken(self) -> None:
        """A chain, two that wait for one, a stage after a stage, and a closed item in between."""

        first, second = (self.made(name, "stage", self.goal) for name in ("S1", "S2"))
        self.blocks(first, second)
        self.move(self.a, first)
        self.move(self.b, second)
        self.defer(self.b, until=self.a)
        self.defer(self.c, until=self.goal)
        self.cancel(self.a)
        self.blocks(self.b, self.a)
        self.assertNotIn("circles", self.sweep())


class SweptTests(Circles):
    def test_a_put_off_of_the_circle_comes_back_to_an_agent_with_the_reason(self) -> None:
        self.blocks(self.a, self.b)
        with self.unchecked():
            self.defer(self.a, until=self.b, then="ask")
        self.assertEqual(1, self.sweep()["circles"])
        self.assertEqual("triage", self.category(self.a))
        self.assertEqual([], self.returns(self.a), "the owner is asked nothing")
        [came] = service.get_work_item(self.conn, self.a)["wait_outcomes"]
        self.assertEqual(
            {"key": "circle", "values": {"circle": [self.a, self.b]}}, came["outcome_message"]
        )
        self.assertIn(f"{self.a} is put off until {self.b} closes", came["outcome"])
        self.assertEqual("ready", self.category(self.b))
        self.assertEqual({}, self.sweep())

    def test_the_put_off_set_last_goes_and_the_other_still_waits(self) -> None:
        self.defer(self.a, until=self.b)
        with self.unchecked():
            self.defer(self.b, until=self.a)
        self.assertEqual(1, self.sweep()["circles"])
        self.assertEqual(
            ("deferred", "ready"), (self.category(self.a), self.category(self.b)), "b goes on"
        )

    def test_links_alone_lose_the_newest_and_a_comment_says_why(self) -> None:
        self.blocks(self.a, self.b)
        self.blocks(self.b, self.c)
        with self.unchecked():
            self.blocks(self.c, self.a)
        self.assertEqual(1, self.sweep()["circles"])
        record = service.get_work_item(self.conn, self.a)
        self.assertEqual([], record["waits_for"])
        self.assertIn(self.c, record["comments"][-1]["body"])
        self.assertEqual([self.a], service.get_work_item(self.conn, self.b)["waits_for"])
        self.assertEqual({}, self.sweep())

    def test_a_reopened_item_that_closes_a_circle_is_found(self) -> None:
        self.cancel(self.b)
        self.blocks(self.b, self.a)
        self.blocks(self.a, self.b)
        self.assertEqual({}, self.sweep())
        self.person(APPLY, id=self.b, transition={"state": "ready", "acceptance": "assignment"})
        self.assertEqual(1, self.sweep(CAME)["circles"])


class CostTests(Circles):
    def test_a_write_reads_what_its_item_waits_for_and_not_the_store(self) -> None:
        """A thousand items beside the one asked about add no statement, and a goal over them
        is read level by level, not item by item."""

        def statements() -> int:
            said: list[str] = []
            self.conn.set_trace_callback(said.append)
            try:
                wait_circles.of(self.conn, wait_circles.Change(self.a, blocker=self.goal))
            finally:
                self.conn.set_trace_callback(None)
            return len(said)

        self.move(self.b, self.goal)
        alone = statements()
        row = self.conn.execute(
            "SELECT * FROM work_items WHERE work_item_id = ?", (self.identity(self.b),)
        ).fetchone()
        names = [name for name in row.keys() if name not in ("work_item_id", "number")]  # noqa: SIM118 - a Row's names
        self.conn.executemany(
            f"INSERT INTO work_items(work_item_id, number, {', '.join(names)})"
            f" SELECT ?, ?, {', '.join(names)} FROM work_items WHERE work_item_id = ?",
            [(f"many-{n}", 1000 + n, row["work_item_id"]) for n in range(1000)],
        )
        self.assertEqual(alone, statements())
        started = time.perf_counter()
        self.assertIsNone(wait_circles.first(self.conn))
        self.assertLess(time.perf_counter() - started, 5.0)
