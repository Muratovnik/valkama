"""An item's usage read and the analytics read say the same thing about the same rows.

The card's Agents tab reads the item's usage and links to the Analytics page filtered to
the item, a goal's with everything under it; the page reads the analytics read. Both are read here over
one fixture of made-up rows, and compared figure by figure: who spent the work, with the
class its run was launched with and the effort it ran at, and what a goal's card, its row in
Volumes and the page filtered to the goal say it took. Every time is a whole
thousandth of a second and every cost a whole millionth of a dollar, so a figure the two
reads round differently is a difference and not noise.

On fractional figures the two round differently: the item read adds a line's segments and
then rounds, the analytics read rounds each segment and then adds. The last two cases read
such figures and hold the difference to the bound the connection contract states.
"""

from __future__ import annotations

import random
from collections import Counter
from collections.abc import Iterable, Mapping

from server.analytics import context
from server.planning import api, service, split
from tests.analytics_fixtures import UsageStore, day

ITEM = "/api/planning/work-item/usage"
PERIOD = {"from": day(0), "to": day(1)}


def figures(line: Mapping) -> tuple:
    """A line's figures in whole units: milliseconds, millionths of a dollar, tokens."""

    seconds = line["agent_seconds"] if "agent_seconds" in line else line["seconds"]
    cost = line["estimated_api_cost_usd"]
    return (
        round(seconds * 1000),
        None if cost is None else round(cost * 1_000_000),
        tuple(sorted(line["tokens"].items())),
        line["unpriced_tokens"],
    )


def added(lines: Iterable[tuple[tuple, tuple]]) -> dict[tuple, tuple]:
    """Lines under one key added up, a kind or a cost nobody reported staying `None`."""

    def plus(one: int | None, other: int | None) -> int | None:
        return other if one is None else one if other is None else one + other

    found: dict[tuple, tuple] = {}
    for key, (milliseconds, micro_usd, tokens, unpriced) in lines:
        if key not in found:
            found[key] = (milliseconds, micro_usd, tokens, unpriced)
            continue
        was = found[key]
        found[key] = (
            was[0] + milliseconds,
            plus(was[1], micro_usd),
            tuple(
                (kind, plus(count, other))
                for (kind, count), (_, other) in zip(was[2], tokens, strict=True)
            ),
            was[3] + unpriced,
        )
    return found


def held(value: Mapping) -> tuple:
    return value["id"], value["unknown"]


class ItemAndAnalyticsTests(UsageStore):
    def item_usage(self, reference: str, scope: str = "item") -> dict:
        status, body = api.handle_get(self.conn, ITEM, {"id": [reference], "scope": [scope]})
        self.assertEqual(200, status, body)
        return body["usage"]

    def context(self, reference: str) -> dict:
        """What the context read says the item's work took, which counts no time of its own."""

        asked = context.query(since=day(0), until=day(1), item=reference)
        total = context.read(self.conn, asked)["total"]
        return {"agent_seconds": self.item_usage(reference, "tree")["agent_seconds"], **total}

    def test_who_spent_it_is_one_rule_in_both_reads(self) -> None:
        reference, item = self.item()
        self.session("s1")
        # The session's own agent and its adviser; a subagent of a class and its adviser,
        # which keeps that class; a subagent whose class nobody recorded, at an effort
        # nobody recorded; a third at another class. Work on another item stays out.
        self.segment("s1", 0, 100, item=item, effort="high", cost=0.012345)
        self.segment("s1", 100, 100, item=item, effort="high", cost=0.02, advisor=True)
        self.segment(
            "s1", 0, 200, agent="w1", launch_class="build", item=item, effort="medium", cost=0.03
        )
        self.segment(
            "s1",
            200,
            230,
            agent="w1",
            launch_class="build",
            item=item,
            effort="medium",
            cost=0.004,
            advisor=True,
        )
        self.segment("s1", 300, 350, agent="w2", item=item, cost=None, model="claude-new-9")
        self.segment("s1", 400, 500, agent="w3", launch_class="rev", item=item, effort="low")
        _, other = self.item("Other work")
        self.segment("s1", 600, 700, item=other, effort="high")
        roles = self.item_usage(reference)["roles"]
        # The rule itself, so a read that agrees with the other on a wrong rule still fails.
        self.assertEqual(
            {
                ("main", (None, False), ("high", False)),
                ("advisor", (None, False), ("high", False)),
                ("subagent", ("build", False), ("medium", False)),
                ("advisor", ("build", False), ("medium", False)),
                ("subagent", (None, True), (None, True)),
                ("subagent", ("rev", False), ("low", False)),
            },
            {(r["role"], held(r["launch_class"]), held(r["effort"])) for r in roles},
        )
        for second in ("launch_class", "effort"):
            with self.subTest(second):
                analytics = self.read(**PERIOD, group_by=f"role,{second}", work_item=item)
                self.assertEqual(
                    added(((r["role"], held(r[second])), figures(r)) for r in roles),
                    {
                        (row["group"]["role"]["id"], held(row["group"][second])): figures(row)
                        for row in analytics["rows"]
                    },
                )

    def test_a_goal_spent_the_same_on_its_card_in_volumes_and_in_analytics(self) -> None:
        goal_reference, goal = self.item("Goal", kind="goal")
        stage_reference, stage = self.item("Stage", kind="stage", parent=goal)
        _, inner = self.item("Inner stage", kind="stage", parent=stage)
        _, shallow = self.item("Under the goal", parent=goal)
        _, deep = self.item("Under the inner stage", parent=inner)
        dropped_reference, dropped = self.item("Cancelled", parent=stage)
        moved_reference, moved = self.item("Moved out", parent=stage)
        _, outside = self.item("Outside")
        self.session("s1")
        self.session("s2")
        self.segment("s1", 0, 60, item=goal, cost=0.001)
        # One session on two tasks of the goal, then on one outside it.
        self.segment("s1", 60, 180, item=shallow, cost=0.002)
        self.segment("s1", 100, 400, agent="w1", launch_class="build", item=deep, cost=0.004)
        self.segment("s1", 400, 450, item=deep, cost=None, model="claude-new-9")
        self.segment("s1", 500, 900, item=outside, cost=0.5)
        self.segment("s2", 0, 20, item=dropped, cost=0.008)
        self.segment("s2", 20, 320, item=moved, cost=0.016)
        split.move_out(self.conn, moved_reference, reason="It is another goal's work")
        service.set_summary(self.conn, dropped_reference, {"done": "Nothing", "next": "Nothing"})
        service.transition_work_item(self.conn, dropped_reference, "cancelled")
        self.conn.commit()

        def read(reference: str, identity: str) -> tuple[dict, dict, dict]:
            volumes = api.handle_get(self.conn, "/api/planning/goal-volumes", {"id": [reference]})
            assert volumes is not None
            page = self.read(**PERIOD, group_by="work_item", work_item=identity)
            return self.item_usage(reference, "tree"), volumes[1]["goals"][0], page

        # The goal's own minute, both tasks at their depths and the cancelled one; the stage's
        # without the goal and the task beside it. What moved out counts to neither.
        for reference, identity, expected, items in (
            (goal_reference, goal, (550_000, 15_000), {goal, shallow, deep, dropped}),
            (stage_reference, stage, (370_000, 12_000), {deep, dropped}),
        ):
            card, volumes, page = read(reference, identity)
            with self.subTest(reference=reference):
                self.assertEqual(expected, figures(card)[:2])
                self.assertEqual(figures(card), figures(volumes["spent_with_cancelled"]))
                self.assertEqual(figures(card), figures(page["total"]))
                rows = {row["group"]["work_item"]["id"]: figures(row) for row in page["rows"]}
                self.assertEqual(items, set(rows))
                # A session on two items gives each its own stretches, so the items add up.
                self.assertEqual(expected[0], sum(row[0] for row in rows.values()))
                self.assertEqual(expected, figures(self.context(reference))[:2])

        # Without the cancelled task, as Volumes says beside it.
        _, volumes, _ = read(goal_reference, goal)
        self.assertEqual((530_000, 7_000), figures(volumes["spent"])[:2])
        self.assertEqual(2, volumes["sessions"])
        # The moved task keeps what it spent, on its own.
        self.assertEqual(300.0, self.read(**PERIOD, work_item=moved)["total"]["agent_seconds"])

    def test_a_filter_by_a_goal_names_it_and_can_take_it_alone(self) -> None:
        reference, goal = self.item("Goal", kind="goal")
        task_reference, task = self.item("Task", parent=goal)
        self.session("s1")
        self.segment("s1", 0, 60, item=goal)
        self.segment("s1", 60, 180, item=task)
        self.segment("s1", 180, 200, item="gone")
        whole = self.read(**PERIOD, work_item=f"gone,{goal}")
        self.assertEqual(200.0, whole["total"]["agent_seconds"])
        named = {"unknown": False, "title": "Goal", "kind": "goal", "reference": reference}
        self.assertEqual(
            [
                {"id": goal, **named},
                {"id": "gone", **dict.fromkeys(("reference", "title", "kind")), "unknown": False},
            ],
            sorted(whole["filter_items"], key=lambda item: item["id"] == "gone"),
        )
        alone = self.read(**PERIOD, work_item=goal, work_item_scope="item")
        self.assertEqual(60.0, alone["total"]["agent_seconds"])
        only_task = self.read(**PERIOD, work_item=task)
        self.assertEqual(120.0, only_task["total"]["agent_seconds"])
        self.assertEqual(task_reference, only_task["filter_items"][0]["reference"])
        self.assertNotIn("filter_items", self.read(**PERIOD, none="work_item"))
        status, body = self.answer(**PERIOD, work_item=goal, work_item_scope="chain")
        self.assertEqual(400, status)
        self.assertEqual("work_item_scope is one of tree, item", body["error"]["message"])

    def test_a_goal_with_no_work_of_its_own_is_named_over_the_work_under_it(self) -> None:
        _, idle = self.item("Goal", kind="goal")
        stage_reference, stage = self.item("Stage", kind="stage", parent=idle)
        _, first = self.item("First", parent=stage)
        _, second = self.item("Second", parent=stage)
        _, busy = self.item("Busy goal", kind="goal")
        _, third = self.item("Third", parent=busy)
        self.item("Goal with no work", kind="goal")
        self.session("s1")
        for start, end, item in ((0, 60, first), (60, 180, second), (180, 200, third)):
            self.segment("s1", start, end, item=item)
        self.segment("s1", 200, 230, item=busy)
        trees = self.read(**PERIOD, group_by="work_item")["trees"]
        # The goal that worked itself is a row already, and an empty one spent nothing.
        self.assertEqual(
            {idle: 180.0, stage: 180.0},
            {tree["item"]["id"]: tree["agent_seconds"] for tree in trees},
        )
        [named] = [tree["item"] for tree in trees if tree["item"]["id"] == stage]
        self.assertEqual((stage_reference, "stage"), (named["reference"], named["kind"]))
        self.assertNotIn("trees", self.read(**PERIOD, group_by="project"))

    def test_a_goal_of_hundreds_of_items_costs_the_statements_of_a_small_one(self) -> None:
        def statements(tasks: int) -> int:
            _, goal = self.item("Goal", kind="goal")
            last = goal
            for number in range(tasks):
                _, last = self.item(f"Task {number}", parent=goal)
            self.segment("s1", 0, 60, item=last)
            count = 0

            def trace(_statement: str) -> None:
                nonlocal count
                count += 1

            self.conn.set_trace_callback(trace)
            try:
                read = self.read(**PERIOD, group_by="work_item", work_item=goal)
            finally:
                self.conn.set_trace_callback(None)
            self.assertEqual(60.0, read["total"]["agent_seconds"])
            return count

        self.session("s1")
        self.assertEqual(statements(2), statements(200))

    def test_the_item_read_rounds_a_sum_and_the_analytics_read_each_segment(self) -> None:
        reference, item = self.item()
        self.session("s1")
        for start in (0, 20, 40):
            self.segment(
                "s1", start, start + 10, seconds=10.0004, item=item, effort="high", cost=0.0000304
            )
        roles = self.item_usage(reference)["roles"]
        # 30.0012 s and $0.0000912, rounded once.
        self.assertEqual(
            [(30.001, 0.000091)], [(r["seconds"], r["estimated_api_cost_usd"]) for r in roles]
        )
        rows = self.read(**PERIOD, group_by="role,effort", work_item=item)["rows"]
        # 10.000 s and $0.000030 three times.
        self.assertEqual(
            [(30.0, 0.00009)], [(r["agent_seconds"], r["estimated_api_cost_usd"]) for r in rows]
        )

    def test_on_fractional_figures_the_reads_differ_within_the_stated_bound(self) -> None:
        """A group of the analytics read made of `m` lines of `roles` over `n` segments differs
        from those lines added up by no more than `m + n / 2` units, a thousandth of a second
        and a millionth of a dollar; the tokens are equal."""

        self.session("s1")
        # Each kind of segment with the group it falls in by role and launch class, and by role
        # and effort.
        kinds = [
            ("", None, False, "high", ("main", (None, False)), ("main", ("high", False))),
            ("", None, False, "low", ("main", (None, False)), ("main", ("low", False))),
            ("", None, True, "high", ("advisor", (None, False)), ("advisor", ("high", False))),
            (
                "w1",
                "build",
                False,
                "high",
                ("subagent", ("build", False)),
                ("subagent", ("high", False)),
            ),
            (
                "w1",
                "build",
                False,
                "low",
                ("subagent", ("build", False)),
                ("subagent", ("low", False)),
            ),
            (
                "w1",
                "build",
                True,
                "low",
                ("advisor", ("build", False)),
                ("advisor", ("low", False)),
            ),
            ("w2", None, False, None, ("subagent", (None, True)), ("subagent", (None, True))),
        ]
        differed = 0
        for seed in range(6):
            reference, item = self.item(f"Work {seed}")
            draw = random.Random(seed)  # noqa: S311 - made-up rows, not a secret
            segments: dict[str, Counter] = {"launch_class": Counter(), "effort": Counter()}
            for index in range(30):
                agent, launched, advisor, effort, by_class, by_effort = draw.choice(kinds)
                self.segment(
                    "s1",
                    index * 60,
                    index * 60 + 30,
                    agent=agent,
                    launch_class=launched,
                    advisor=advisor,
                    effort=effort,
                    seconds=draw.uniform(0, 30),
                    cost=draw.uniform(0, 0.001),
                    item=item,
                )
                segments["launch_class"][by_class] += 1
                segments["effort"][by_effort] += 1
            roles = self.item_usage(reference)["roles"]
            for second, counted in segments.items():
                with self.subTest(seed=seed, second=second):
                    lines = Counter((r["role"], held(r[second])) for r in roles)
                    tab = added(((r["role"], held(r[second])), figures(r)) for r in roles)
                    rows = self.read(**PERIOD, group_by=f"role,{second}", work_item=item)["rows"]
                    page = {
                        (row["group"]["role"]["id"], held(row["group"][second])): figures(row)
                        for row in rows
                    }
                    self.assertEqual(set(counted), set(page))
                    self.assertEqual(set(counted), set(tab))
                    for group, (milliseconds, micro_usd, tokens, unpriced) in page.items():
                        bound = lines[group] + counted[group] / 2
                        self.assertLessEqual(abs(tab[group][0] - milliseconds), bound, group)
                        self.assertLessEqual(abs(tab[group][1] - micro_usd), bound, group)
                        self.assertEqual((tokens, unpriced), tab[group][2:], group)
                        differed += tab[group][:2] != (milliseconds, micro_usd)
        # The figures do differ, so it is the bound that holds them and not equality.
        self.assertGreater(differed, 0)
