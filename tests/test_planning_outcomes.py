"""What the work came to, by the day and by the goal it belongs to (`planning.outcomes`)."""

from __future__ import annotations

import unittest
from collections.abc import Collection
from typing import Any

from server.planning import model, outcomes
from tests.test_planning_work_model_history import HistoryCase

NONE = dict.fromkeys(outcomes.ENDS, 0)


class OutcomesTests(HistoryCase):
    """Two goals, one with a stage, and tasks under no goal; every end at a moment of its own."""

    def setUp(self) -> None:
        super().setUp()
        self.tree.add("G", kind="goal", state="container")
        self.tree.add("S", kind="stage", state="container", parent="G")
        self.tree.add("H", kind="goal", state="container")
        for name, parent in (("a", "G"), ("b", "S"), ("c", "H"), ("d", None), ("e", None)):
            self.tree.add(name, state="done", parent=parent)

    def ended(self, name: str, at: str, detail: str = "done", action: str = "transitioned") -> None:
        event = self.event(name, action, detail)
        self.conn.execute("UPDATE work_item_events SET created_at = ? WHERE id = ?", (at, event))

    def read(
        self,
        *,
        utc_offset: int = 0,
        days: int = 2,
        rows: int = 5,
        whole: Collection[str] = (),
        space: str | None = None,
    ) -> dict:
        return outcomes.read(
            self.conn, utc_offset=utc_offset, days=days, rows=rows, whole=whole, space=space
        )

    def told(self, day: dict) -> list[tuple]:
        """Each row by its item, what it came to itself and how much ended under it."""

        names = {reference: name for name, reference in self.tree.refs.items()}
        return [
            (
                names[row["reference"]],
                row["came_to"],
                {end: count for end, count in row["under"].items() if count},
            )
            for row in day["rows"]
        ]

    def test_a_goal_stands_for_what_ended_under_it_and_a_lone_task_for_itself(self) -> None:
        self.ended("a", "2026-11-20T08:00:00Z")
        self.ended("b", "2026-11-20T09:00:00Z", "cancelled")
        self.ended("c", "2026-11-20T10:00:00Z", "review")
        self.ended("d", "2026-11-20T11:00:00Z")
        [day] = self.read()["days"]
        self.assertEqual({**NONE, "completed": 2, "cancelled": 1, "review": 1}, day["ended"])
        # By the newest end of each; `c` ended alone under H, so it speaks for itself.
        self.assertEqual(
            [
                ("d", "completed", {}),
                ("c", "review", {}),
                ("G", None, {"completed": 1, "cancelled": 1}),
            ],
            self.told(day),
        )
        self.assertEqual("2026-11-20T09:00:00Z", day["rows"][2]["at"])
        self.assertEqual([False, False, True], [row["goal_or_stage"] for row in day["rows"]])

    def test_a_goal_that_ended_itself_says_so_and_is_not_counted_under_itself(self) -> None:
        self.ended("a", "2026-11-20T08:00:00Z")
        self.ended("G", "2026-11-20T09:00:00Z")
        self.ended("H", "2026-11-20T10:00:00Z", "container", "created")
        [day] = self.read()["days"]
        self.assertEqual([("H", "filed", {}), ("G", "completed", {"completed": 1})], self.told(day))
        self.assertEqual({**NONE, "completed": 2, "filed": 1}, day["ended"])

    def test_an_item_is_told_once_on_the_day_of_its_newest_end(self) -> None:
        self.ended("a", "2026-11-19T08:00:00Z", "review: ready to look at")
        self.ended("a", "2026-11-20T08:00:00Z")
        # Moves that are no end, and a step whose text is a state's key.
        self.ended("b", "2026-11-21T08:00:00Z", "ready")
        self.ended("b", "2026-11-21T08:00:00Z", "done", "checklist_completed")
        self.ended("b", "2026-11-21T08:00:00Z", "triage", "created")
        found = self.read()
        self.assertEqual(["2026-11-20"], [day["day"] for day in found["days"]])
        self.assertFalse(found["more"])

    def test_a_day_is_the_callers_and_the_days_without_an_end_are_not_told(self) -> None:
        self.ended("a", "2026-11-10T08:00:00Z")
        self.ended("c", "2026-11-19T22:30:00Z")
        self.ended("d", "2026-11-20T08:00:00Z")
        for offset, days in (
            (0, ["2026-11-20", "2026-11-19"]),
            (180, ["2026-11-20", "2026-11-10"]),
        ):
            with self.subTest(utc_offset=offset):
                found = self.read(utc_offset=offset)["days"]
                self.assertEqual(days, [day["day"] for day in found])
        self.assertTrue(self.read()["more"])
        self.assertFalse(self.read(days=3)["more"])

    def test_a_day_gives_the_rows_that_moved_most_by_their_time_and_says_how_many_it_left(
        self,
    ) -> None:
        for hour, name in enumerate(("a", "b", "c", "d", "e")):
            self.ended(name, f"2026-11-20T0{hour}:00:00Z")
        [brief] = self.read(rows=1)["days"]
        self.assertEqual([("G", None, {"completed": 2})], self.told(brief))
        self.assertEqual(3, brief["left"])
        # The goal of two ends and the newest of the single ones, the newest first.
        [two] = self.read(rows=2)["days"]
        self.assertEqual(["e", "G"], [row[0] for row in self.told(two)])
        [whole] = self.read(rows=1, whole=["2026-11-20"])["days"]
        self.assertEqual(["e", "d", "c", "G"], [row[0] for row in self.told(whole)])
        self.assertEqual((0, brief["ended"]), (whole["left"], whole["ended"]))

    def test_one_space_and_a_request_out_of_bounds(self) -> None:
        self.ended("a", "2026-11-20T08:00:00Z")
        key = self.tree.refs["a"].rsplit("-", 1)[0]
        self.assertEqual(1, len(self.read(space=key)["days"]))
        with self.assertRaisesRegex(model.PlanningError, "no planning space named NONE"):
            self.read(space="NONE")
        outside: list[dict[str, Any]] = [
            {"days": 0},
            {"days": 15},
            {"rows": 0},
            {"rows": 51},
            {"utc_offset": 900},
        ]
        for asked in outside:
            with self.subTest(asked=asked), self.assertRaises(model.PlanningError):
                self.read(**asked)


if __name__ == "__main__":
    unittest.main()
