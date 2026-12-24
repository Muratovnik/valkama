"""What agents said work would take beside what it took: one task, and a scope of done ones.

The takings, the estimates, the usage rows and the closes are placed straight in SQL, each at
a moment the case names, and every figure expected is worked out by hand from them. How a
write names an estimate has its own tests (`test_planning_named_estimates`).
"""

from __future__ import annotations

import datetime
import json
from typing import Any
from unittest import mock

from server import utc
from server.planning import api, calls, model
from tests.test_planning_estimates import EstimatesCase

START = datetime.datetime(2026, 11, 10, 9, tzinfo=datetime.UTC)
#: Now, as every read of an open task here has it: a day after the start.
NOW = START + datetime.timedelta(days=1)


def at(minutes: float) -> str:
    """A moment so many minutes after the start."""

    moment = START + datetime.timedelta(minutes=minutes)
    return moment.strftime("%Y-%m-%dT%H:%M:%S") + f".{moment.microsecond // 1000:03d}Z"


class PlanFactCase(EstimatesCase):
    def setUp(self) -> None:
        super().setUp()
        clock = mock.patch.object(utc, "now", return_value=NOW)
        clock.start()
        self.addCleanup(clock.stop)
        self.calls = 0

    def call(
        self, item: str, minutes: float, *, agent: str | None = None, tool: str = "claim_work_item"
    ) -> int:
        self.calls += 1
        made = self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source, client,"
            " tool, session_id, agent_id, work_item_id, received_at)"
            " VALUES (?, 'planning_write', ?, ?, 'claude', ?, 's', ?, ?, ?)",
            (
                f"call-{self.calls}",
                calls.CONFIRMED,
                calls.CLAUDE_HOOK,
                tool,
                agent,
                item,
                at(minutes),
            ),
        ).lastrowid
        assert made is not None
        return made

    def event(self, item: str, minutes: float, action: str, detail: str, call: int) -> None:
        self.conn.execute(
            "INSERT INTO work_item_events(work_item_id, action, detail, author, created_at, call_id)"
            " VALUES (?, ?, ?, 'case', ?, ?)",
            (item, action, detail, at(minutes)[:19] + "Z", call),
        )

    def estimated(
        self, item: str, minutes: float, planned: int, call: int, step: str | None = None
    ) -> None:
        self.conn.execute(
            "INSERT INTO work_item_estimates(work_item_id, step_id, minutes, named_at, call_id)"
            " VALUES (?, ?, ?, ?, ?)",
            (item, step, planned, at(minutes), call),
        )

    def taken(self, item: str, minutes: float, planned: int | None = None) -> None:
        call = self.call(item, minutes)
        self.event(item, minutes, "claimed", "", call)
        if planned is not None:
            self.estimated(item, minutes, planned, call)

    def spent(
        self,
        item: str,
        start: float,
        minutes: float,
        *,
        agent: str = "",
        model: str = "model-a",
        effort: str | None = None,
    ) -> None:
        self.conn.execute(
            "INSERT INTO usage_segments(run_id, session_id, agent_id, model, effort, started_at,"
            " ended_at, seconds, work_item_id, input_tokens, quality)"
            " VALUES (?, 's', ?, ?, ?, ?, ?, ?, ?, 1, 'observed')",
            (self.run, agent, model, effort, at(start), at(start + minutes), minutes * 60, item),
        )

    def closed(self, item: str, minutes: float) -> None:
        self.event(item, minutes, "transitioned", "done: moved", self.call(item, minutes))

    def of_item(self, reference: str) -> dict:
        self.conn.commit()
        answer = api.handle_get(
            self.conn, "/api/planning/work-item/plan-fact", {"id": [self.ref(f"MAIN:{reference}")]}
        )
        assert answer is not None
        return answer[1]["plan_fact"]

    def compare(self, space: str | None = None, **filters: list[str]) -> dict:
        self.conn.commit()
        scope = (
            {"scope_kind": ["global"]}
            if space is None
            else {"scope_kind": ["space"], "data_scope_id": [self.scope_id], "space_key": [space]}
        )
        answer = api.handle_get(self.conn, "/api/planning/plan-fact", {**scope, **filters})
        assert answer is not None
        return answer[1]["plan_fact"]


class TaskTests(PlanFactCase):
    def test_a_task_with_no_estimate_has_none_of_the_figures(self) -> None:
        item = self.item("open", state="dev")
        self.taken(item, 0)
        self.spent(item, 0, 10)
        read = self.of_item("open")
        self.assertEqual(24 * 3600, read["calendar_seconds"])
        for name in ("plan_minutes", "spent_seconds", "left_seconds", "forecast_seconds"):
            self.assertIsNone(read[name], name)
        self.assertEqual(([], []), (read["estimates"], read["steps"]))

    def test_an_open_task_leaves_what_its_newest_estimate_does(self) -> None:
        item = self.item("open", state="dev")
        # Ten minutes on it before the plan was named are no part of the plan's fact.
        self.spent(item, -10, 10)
        self.taken(item, 0, 45)
        self.spent(item, 0, 20)
        read = self.of_item("open")
        self.assertEqual(
            (45, 1200, 1500, 2700),
            tuple(
                read[name]
                for name in ("plan_minutes", "spent_seconds", "left_seconds", "forecast_seconds")
            ),
        )
        # Named anew at 20 minutes: 40 left, 15 of them spent since, one of its subagents'.
        self.estimated(item, 20, 40, self.call(item, 20))
        self.spent(item, 20, 14)
        self.spent(item, 30, 1, agent="a1", model="model-b")
        read = self.of_item("open")
        self.assertEqual((45, 2100, 1500, 3600), (
            read["plan_minutes"],
            read["spent_seconds"],
            read["left_seconds"],
            read["forecast_seconds"],
        ))  # fmt: skip
        self.assertEqual(
            [(45, True, 2100, "model-a"), (40, False, 900, "model-a")],
            [
                (one["minutes"], one["plan"], one["spent_seconds"], one["model"])
                for one in read["estimates"]
            ],
        )
        # Past its estimate a task leaves nothing, never less.
        self.spent(item, 40, 60)
        read = self.of_item("open")
        self.assertEqual(
            (0, read["spent_seconds"]), (read["left_seconds"], read["forecast_seconds"])
        )

    def test_a_closed_task_counts_up_to_its_close(self) -> None:
        item = self.item("shut", state="done")
        self.taken(item, 0, 45)
        self.spent(item, 0, 18)
        # Half of this row lies after the close.
        self.spent(item, 110, 20)
        self.closed(item, 120)
        read = self.of_item("shut")
        self.assertEqual(
            (45, 28 * 60, None, None, 7200),
            (
                read["plan_minutes"],
                read["spent_seconds"],
                read["left_seconds"],
                read["forecast_seconds"],
                read["calendar_seconds"],
            ),
        )

    def test_a_step_is_held_against_its_own_agent_until_the_tick(self) -> None:
        item = self.item("open", state="dev")
        self.taken(item, 0, 60)
        ids = {name: model.new_id() for name in ("one", "two", "three", "four")}
        steps = [{"id": step, "text": name} for name, step in ids.items()]
        self.conn.execute(
            "UPDATE work_items SET checklist = ? WHERE work_item_id = ?", (json.dumps(steps), item)
        )
        for name, agent, start, tick in (
            ("one", "a1", 0.0, 10.0),
            ("two", "a2", 0.0, None),
            # One agent held these two at once: its time does not say which it went to.
            ("three", "a3", 0.0, 20.0),
            ("four", "a3", 10.0, 30.0),
        ):
            call = self.call(item, start, agent=agent)
            self.estimated(item, start, 15, call, ids[name])
            self.spent(item, start, 12, agent=agent)
            if tick is not None:
                ticked = self.call(item, tick, agent=agent)
                self.event(item, tick, "checklist_completed", name, ticked)
        self.assertEqual(
            [
                ("one", 15, 600, False),
                ("two", 15, None, False),
                # 12 minutes from 0, and 10 of the 12 from 10.
                ("three", 15, 1320, True),
                ("four", 15, 840, True),
            ],
            [
                (step["text"], step["minutes"], step["spent_seconds"], step["together"])
                for step in self.of_item("open")["steps"]
            ],
        )
        self.assertEqual(1, len(self.of_item("open")["estimates"]))


class ScopeTests(PlanFactCase):
    def pair(self, name: str, fact: float, hours: float, **fields: object) -> str:
        """A done task planned at ten minutes, its work, and when it closed."""

        model = str(fields.pop("model", "model-a"))
        effort = str(fields.pop("effort", "")) or None
        item = self.item(name, state="done", **fields)  # type: ignore[arg-type]
        self.taken(item, 0, 10)
        self.spent(item, 0, fact, model=model, effort=effort)
        self.closed(item, hours * 60)
        return item

    def test_no_estimate_in_the_store_gives_an_empty_comparison(self) -> None:
        item = self.item("shut", state="done")
        self.taken(item, 0)
        self.closed(item, 60)
        read = self.compare()
        self.assertEqual((None, 0, 0), (read["since"], read["without_plan"], read["after_work"]))
        self.assertEqual(0, read["total"]["pairs"])
        self.assertEqual(([], []), (read["by_model"], read["by_project_kind"]))

    def test_twenty_pairs_say_how_far_the_plans_went(self) -> None:
        # Ten took half the plan and ten three times it, and they closed after 1 … 20 hours.
        for index in range(1, 21):
            self.pair(
                f"t{index}",
                5 if index % 2 else 30,
                index,
                model="model-a" if index < 20 else "model-b",
                effort="" if index == 20 else "high" if index < 16 else "low",
                labels=("ui",) if index == 1 else (),
            )
        # Not pairs: no plan; the work done before the plan; not completed; still open.
        bare = self.item("bare", state="done")
        self.taken(bare, 1)
        self.closed(bare, 60)
        late = self.item("late", state="done")
        self.spent(late, -30, 30)
        self.taken(late, 1, 10)
        self.closed(late, 2)
        for name, state in (("dropped", "cancelled"), ("open", "dev")):
            item = self.item(name, state=state)
            self.taken(item, 1, 10)
            self.spent(item, 1, 1000)
        # Taken before anybody named an estimate: from before the field, not without a plan.
        early = self.item("early", state="done")
        self.taken(early, -60)
        self.closed(early, 60)

        read = self.compare("MAIN")
        self.assertEqual((at(0), 1, 1), (read["since"], read["without_plan"], read["after_work"]))
        whole = {
            "pairs": 20,
            # Half of the ratios are 0.5 and half 3.
            "fact_to_plan": 1.75,
            "within_twice": 0.5,
            # Off by two times and by three.
            "typical_miss": 2.5,
            # Between the 17th and the 18th hour, 17.15 h.
            "calendar_seconds": {"median": 10.5 * 3600, "p85": 61740.0},
        }
        self.assertEqual(whole, read["total"])
        few = dict.fromkeys(("fact_to_plan", "within_twice", "typical_miss", "calendar_seconds"))
        self.assertEqual(
            [
                {"model": "model-a", "effort": "high", "pairs": 15, **few},
                {"model": "model-a", "effort": "low", "pairs": 4, **few},
                {"model": "model-b", "effort": None, "pairs": 1, **few},
            ],
            read["by_model"],
        )
        [row] = read["by_project_kind"]
        self.assertEqual("task", row["kind"])
        self.assertEqual(whole, {name: row[name] for name in whole})
        # The scope and the filter of the page narrow it.
        self.assertEqual(0, self.compare("ALPHA")["total"]["pairs"])
        self.assertEqual(1, self.compare(label=["ui"])["total"]["pairs"])
        self.assertEqual(0, self.compare(kind=["bug"])["total"]["pairs"])

    def test_a_plan_is_of_the_effort_its_model_worked_at_longest(self) -> None:
        # The agent went over to a lower effort for most of its work; another model worked at
        # the highest one for less time than either.
        item = self.pair("mixed", 5, 2, effort="high")
        self.spent(item, 5, 20, effort="low")
        self.spent(item, 25, 4, model="model-b", effort="max")
        [row] = self.compare()["by_model"]
        self.assertEqual(("model-a", "low", 1), (row["model"], row["effort"], row["pairs"]))

    def test_the_read_refuses_what_is_no_task_kind_and_a_period(self) -> None:
        cases: list[dict[str, Any]] = [
            {"kind": ["goal"]},
            {"kind": ["epic"]},
            {"from": ["2026-11-01"]},
        ]
        for parameters in cases:
            with self.subTest(parameters), self.assertRaises(Exception) as refused:
                self.compare(**parameters)
            status, body = api.error_response(refused.exception)
            self.assertEqual((400, "invalid_request"), (status, body["error"]["code"]))
