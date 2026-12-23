"""The `context` of an item's and a session's usage read: what their work's context went to.

The card shows it under the item's usage line, so the two must speak of the same work. Held
here, over made-up rows whose costs are whole millionths of a dollar, so a figure the two reads
round differently is a difference and not noise:

- the block's total is the usage read's tokens, cost and unpriced tokens: for a task, for a goal
  over everything under it, and for a session with its work on no item, never counting another
  item's work in the same hours, and whole for a stretch the day's edge cuts;
- its sources are the first five by tokens, the rest one line with their count, and a stretch
  with no parts is unattributed as not read again;
- a line is `provisional` when a stretch of a turn still running holds any of its tokens;
- in a scope the split does not count the item by, and with no work, there is no block.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from unittest import mock

from server.analytics import work_context
from server.planning import api, chain
from tests.analytics_fixtures import DAY, HOUR, UsageStore

ITEM = "/api/planning/work-item/usage"
SESSION = "/api/planning/session/usage"


def line(figures: Mapping) -> tuple:
    """What a usage line and a block's total both say: tokens, millionths, unpriced tokens."""

    cost = figures["estimated_api_cost_usd"]
    return (
        dict(figures["tokens"]),
        None if cost is None else round(cost * 1_000_000),
        figures["unpriced_tokens"],
    )


class WorkContextCase(UsageStore):
    """A task with seven sources over two stretches, one of them across a day's end, a
    stretch read before parts were kept, and another item's work in the same hours."""

    def setUp(self) -> None:
        super().setUp()
        self.session("s-1")
        self.session("s-2")
        self.reference, self.item_id = self.item("Context of a task")
        _, self.other_id = self.item("Work beside it")
        # Across midnight: the period read cuts it there, and the block still takes it whole.
        first = self.segment(
            "s-1",
            DAY - HOUR,
            DAY + HOUR,
            item=self.item_id,
            tokens=(600, 4000, 300, None, 100, 20),
            cost=0.012345,
        )
        for subject, tokens, cost in (
            ("Bash", (200, 1500, 100, 0, 0, 0), 0.004),
            ("Read", (150, 1000, 80, 0, 0, 0), 0.003),
            ("Grep", (100, 600, 50, 0, 0, 0), 0.002),
            ("Edit", (80, 400, 40, 0, 0, 0), 0.0015),
            ("Write", (40, 300, 20, 0, 0, 0), 0.0008),
            ("Glob", (30, 200, 10, 0, 0, 0), 0.0005),
        ):
            self.part(first, "tool", subject, "result", tokens=tokens, cost=cost, calls=1)
        self.part(
            first, "output", "response", "response", tokens=(0, 0, 0, 0, 100, 20), cost=0.0005
        )
        second = self.segment(
            "s-1",
            DAY + 2 * HOUR,
            DAY + 3 * HOUR,
            item=self.item_id,
            tokens=(50, 0, 0, None, 5, None),
            cost=0.000222,
        )
        self.part(second, "skill", "planning", "call", tokens=(50, 0, 0, 0, 0, 0), cost=0.0002)
        self.part(
            second, "output", "response", "response", tokens=(0, 0, 0, 0, 5, 0), cost=0.000022
        )
        # Read before parts were kept: all of it is unattributed.
        self.segment(
            "s-2",
            DAY,
            DAY + HOUR,
            item=self.item_id,
            tokens=(7, 70, 0, None, 3, None),
            cost=0.000101,
        )
        # Another item's work in the same hours, and the same session's work on no item.
        beside = self.segment(
            "s-1", DAY, DAY + HOUR, item=self.other_id, tokens=(900, 0, 0, None, 9, None), cost=0.5
        )
        self.part(beside, "tool", "Bash", "result", tokens=(900, 0, 0, 0, 9, 0), cost=0.5)
        loose = self.segment(
            "s-1", DAY + 4 * HOUR, DAY + 5 * HOUR, tokens=(3, 0, 0, None, 1, None), cost=0.000004
        )
        self.part(loose, "user", "text", "text", tokens=(3, 0, 0, 0, 1, 0), cost=0.000004)

    def item_usage(self, reference: str, scope: str = "item") -> dict:
        found = api.handle_get(
            self.conn,
            ITEM,
            {"id": [reference], "scope": [scope]},
            item_context=work_context.for_item,
        )
        assert found is not None
        self.assertEqual(200, found[0])
        return found[1]["usage"]

    def session_usage(self, session: str) -> dict:
        found = api.handle_get(
            self.conn, SESSION, {"session_id": [session]}, session_context=work_context.for_session
        )
        assert found is not None
        self.assertEqual(200, found[0])
        return found[1]["usage"]


class TotalsTests(WorkContextCase):
    def test_a_tasks_block_adds_up_to_its_usage_line(self) -> None:
        usage = self.item_usage(self.reference)
        self.assertEqual(line(usage), line(usage["context"]["total"]))
        # Not the work beside it: the task's own input is 600 + 50 + 7.
        self.assertEqual(657, usage["context"]["total"]["tokens"]["input"])

    def test_a_goals_block_counts_everything_under_it(self) -> None:
        goal, goal_id = self.item("A goal", kind="goal")
        _, stage_id = self.item("A stage", kind="goal", parent=goal_id)
        _, task_id = self.item("Under the stage", parent=stage_id)
        own = self.segment(
            "s-2",
            2 * DAY,
            2 * DAY + HOUR,
            item=goal_id,
            tokens=(11, 0, 0, None, 1, None),
            cost=0.000013,
        )
        self.part(own, "user", "text", "text", tokens=(11, 0, 0, 0, 1, 0), cost=0.000013)
        under = self.segment(
            "s-2",
            2 * DAY + HOUR,
            2 * DAY + 2 * HOUR,
            item=task_id,
            tokens=(20, 5, 0, None, 2, None),
            cost=0.000031,
        )
        self.part(under, "tool", "Bash", "result", tokens=(20, 5, 0, 0, 2, 0), cost=0.000031)
        with mock.patch.object(chain, "chain", side_effect=AssertionError("full chain report")):
            usage = self.item_usage(goal, "tree")
        self.assertEqual(line(usage), line(usage["context"]["total"]))
        self.assertEqual(31, usage["context"]["total"]["tokens"]["input"])
        self.assertEqual(
            [("tool", "Bash"), ("user", "text")],
            [(source["class"], source["subject"]) for source in usage["context"]["sources"]],
        )

    def test_a_sessions_block_adds_up_to_its_usage_line(self) -> None:
        usage = self.session_usage("s-1")
        self.assertEqual(line(usage), line(usage["context"]["total"]))
        # Its work beside the task and on no item are in it: 600 + 50 + 900 + 3.
        self.assertEqual(1553, usage["context"]["total"]["tokens"]["input"])

    def test_the_block_costs_the_same_however_much_other_work_its_period_holds(self) -> None:
        def cost(read: Callable[[str], dict], reference: str) -> int:
            batches = 0

            def count() -> int:
                nonlocal batches
                batches += 1
                return 0

            self.conn.set_progress_handler(count, 100)
            try:
                self.assertIsNotNone(read(reference)["context"])
            finally:
                self.conn.set_progress_handler(None, 0)
            return batches

        asked: tuple[tuple[Callable[[str], dict], str], ...] = (
            (self.item_usage, self.reference),
            (self.session_usage, "s-1"),
        )
        before = [cost(read, name) for read, name in asked]
        for number in range(2000):
            at = DAY - HOUR + 10 * number
            self.segment(f"other-{number % 20}", at, at + 5, item=self.other_id)
        self.conn.commit()
        for (read, name), small in zip(asked, before, strict=True):
            with self.subTest(name):
                self.assertLess(cost(read, name), small + 40)


class LinesTests(WorkContextCase):
    def test_the_first_five_sources_by_tokens_then_the_rest_then_the_unattributed(self) -> None:
        block = self.item_usage(self.reference)["context"]
        self.assertEqual(5, block["limit"])
        self.assertEqual(
            ["Bash", "Read", "Grep", "Edit", "Write"],
            [source["subject"] for source in block["sources"]],
        )
        # Glob, the model's output and the skill.
        self.assertEqual(3, block["rest"]["count"])
        self.assertEqual(
            [("not_reread", 7)],
            [(found["reason"], found["tokens"]["input"]) for found in block["unattributed"]],
        )
        # Its own keys and no other, which the web client's schema holds it to.
        self.assertEqual(
            {
                "limit",
                "attribution_basis",
                "total",
                "provisional",
                "classes",
                "sources",
                "rest",
                "unattributed",
            },
            set(block),
        )

    def test_a_running_turn_marks_the_lines_it_holds_tokens_of(self) -> None:
        settled = self.item_usage(self.reference)["context"]
        self.assertFalse(settled["provisional"])
        self.assertEqual([False] * 5, [source["provisional"] for source in settled["sources"]])
        running = self.segment(
            "s-2",
            DAY + 5 * HOUR,
            DAY + 6 * HOUR,
            item=self.item_id,
            tokens=(1, 0, 0, None, 1, None),
            cost=0.000002,
        )
        self.part(running, "tool", "Read", "result", tokens=(1, 0, 0, 0, 0, 0), cost=0.000001)
        self.part(
            running, "output", "response", "response", tokens=(0, 0, 0, 0, 1, 0), cost=0.000001
        )
        bare = self.segment(
            "s-2",
            DAY + 6 * HOUR,
            DAY + 7 * HOUR,
            item=self.item_id,
            tokens=(2, 0, 0, None, 0, None),
            cost=0.000002,
        )
        self.conn.execute(
            "UPDATE usage_segments SET provisional = 1 WHERE id IN (?, ?)", (running, bare)
        )
        self.conn.commit()
        block = self.item_usage(self.reference)["context"]
        self.assertTrue(block["provisional"])
        self.assertEqual(
            {"Read"}, {source["subject"] for source in block["sources"] if source["provisional"]}
        )
        # The model's output stands in the rest; the stretch with no parts is not read again.
        self.assertTrue(block["rest"]["provisional"])
        self.assertEqual([True], [found["provisional"] for found in block["unattributed"]])
        self.assertEqual(
            {"tool", "output", "unattributed"},
            {found["class"] for found in block["classes"] if found["provisional"]},
        )


class NoBlockTests(WorkContextCase):
    def test_a_scope_the_split_does_not_count_by_has_no_block(self) -> None:
        goal, goal_id = self.item("A goal", kind="goal")
        _, task_id = self.item("Under it", parent=goal_id)
        self.segment("s-2", 2 * DAY, 2 * DAY + HOUR, item=goal_id, tokens=(1, 0, 0, None, 1, None))
        self.segment("s-2", 2 * DAY + HOUR, 2 * DAY + 2 * HOUR, item=task_id)
        # A goal's own rows are not what the split counts a goal by; its tree is.
        self.assertIsNone(self.item_usage(goal, "item")["context"])
        self.assertIsNotNone(self.item_usage(goal, "tree")["context"])
        self.assertIsNone(self.item_usage(self.reference, "chain")["context"])

    def test_no_work_has_no_block(self) -> None:
        reference, _ = self.item("Nothing done")
        self.assertIsNone(self.item_usage(reference)["context"])
        self.assertIsNone(self.session_usage("s-none")["context"])

    def test_without_a_reader_the_reads_have_no_context(self) -> None:
        found = api.handle_get(self.conn, ITEM, {"id": [self.reference]})
        assert found is not None
        self.assertNotIn("context", found[1]["usage"])
