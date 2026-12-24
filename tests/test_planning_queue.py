"""What the take-next queue gives, and why a record says it gives no other.

Each case is one condition of the queue's rule, worked by hand from the rule, not
from the code: a task in a ready state is given when nobody holds it or a step of
it, nothing unfinished blocks it, no question to the owner waits on it, its
workflow leads from its state into work, and no goal or stage over it stands in
triage or deferred, waits for the owner's word to start, waits to be cancelled, waits
on a blocker or is closed. A record names every condition that fails in `withheld`, in one fixed order, and reads `workable`
exactly when it names none.

Every case is read three ways that must agree — a list of its space, which loads
the space's tree once, one item's record, which loads only what is over the item,
and the queue itself — and each case stands in a space of its own, so the queue
answering nothing there says the case is not given. The trees are placed in SQL
(`tests.planning_tree`): the writes that accept, start and move work have rules
of their own.
"""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import mcp_surface, sessions, store
from server.planning import (
    api,
    calls,
    chain,
    model,
    pending,
    request_model,
    requests,
    service,
    start_word,
    views,
)
from server.projects import project_registry
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
from tests.planning_tree import Tree
from tests.registry_fixtures import project_binding, project_entry, registry_bytes

#: The one field of a question to the owner.
FIELD = {"id": "answer", "label": "Answer", "type": "text", "required": True, "options": []}
#: The agent whose cancel waits.
AGENT = calls.Identity(calls.CONFIRMED, calls.CLAUDE_PAIR, session_id="session-a")


class QueueCase(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": str(Path(directory.name) / "valkama.sqlite3")}
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.spaces = 0

    def space(self) -> Tree:
        """A space of its own for one case, so the queue sees that case alone."""

        self.spaces += 1
        return Tree(self.conn, f"Q{self.spaces}")

    def withheld(self, tree: Tree, name: str) -> list[str]:
        """What the space's list and the item's own record say, which must agree."""

        listed = {
            item["reference"]: item
            for item in service.list_work_items(self.conn, space=tree.key, limit=None)
        }[tree.refs[name]]
        alone = service.get_work_item(self.conn, tree.refs[name])
        brief = service.get_work_item_brief(self.conn, tree.refs[name])
        for record in (listed, alone, brief):
            self.assertEqual(record["withheld"] == [], record["workable"], name)
        self.assertEqual(listed["withheld"], alone["withheld"], name)
        self.assertEqual(listed["withheld"], brief["withheld"], name)
        return list(listed["withheld"])

    def given(self, tree: Tree) -> str | None:
        """The item the queue of that space gives next, by name, claimed as the queue does."""

        taken = service.claim_ready_work_item(self.conn, space=tree.key, author="agent")
        if taken is None:
            return None
        by_reference = {reference: name for name, reference in tree.refs.items()}
        return by_reference[str(taken["reference"])]

    def ask(self, tree: Tree, name: str) -> dict:
        return requests.create(
            self.conn, tree.refs[name], kind="question", prompt="Which way?", fields=[FIELD]
        )

    def wait_to_cancel(self, tree: Tree, name: str, point: str = "cancel_outside") -> str:
        """An agent's cancel of the item, kept for the owner's answer at `point`; the action."""

        identity = str(service.get_work_item(self.conn, tree.refs[name])["work_item_id"])
        with calls.bind(AGENT, "apply_work_item_changes"):
            waiting = pending.ask(
                self.conn,
                identity,
                point,
                pending.Proposal("transition", {"state": "cancelled"}, f"cancel {name}"),
                purpose="cancel",
                prompt="Cancel it?",
                fields=request_model.fields(request_model.cancel_fields()),
                author="claude",
            )
        return waiting.action

    def register(self, *projects: tuple[str, Tree | None, bool]) -> dict[str, Path]:
        """Register projects, each with a root of its own: its id, the space it is bound to
        or None, and whether it is that space's default project. The roots by id."""

        scope = str(read_store_metadata(self.conn)["data_scope_id"])
        base = Path(os.environ["VALKAMA_DB"]).parent
        roots: dict[str, Path] = {}
        entries = []
        for project, space, default in projects:
            roots[project] = base / project
            roots[project].mkdir()
            bindings = (
                []
                if space is None
                else [
                    project_binding(
                        project,
                        planning_space_entity({"data_scope_id": scope, "space_key": space.key}),
                    )
                ]
            )
            entry = project_entry(project, roots[project], bindings=bindings)
            if entry["planning_binding"] is not None:
                entry["planning_binding"]["default"] = default
            entries.append(entry)
        reader = mock.patch.object(
            project_registry, "_read_registry_bytes", return_value=registry_bytes(entries)
        )
        reader.start()
        self.addCleanup(reader.stop)
        return roots

    def name_projects(self, tree: Tree, name: str, *projects: str) -> None:
        """The projects an item names, placed in SQL as the tree places the rest."""

        for project in projects:
            self.conn.execute(
                "INSERT INTO work_item_projects(work_item_id, project_id, source)"
                " VALUES (?, ?, 'named')",
                (tree.ids[name], project),
            )

    def session_in(self, folder: Path, index: int) -> dict:
        """A session started in `folder`; the call metadata that proves it."""

        session = f"019a3c2e-0015-7c11-9e0f-2f4b6d8a1c{index:02x}"
        sessions.touch(
            self.conn, session, client="codex", at="2026-11-16T12:00:00Z", cwd=str(folder)
        )
        return {"sessionId": session, "threadId": session, "callId": f"call_{index:04d}"}


class ConditionTests(QueueCase):
    """One condition each."""

    def test_a_ready_task_nothing_holds_up_is_given(self) -> None:
        tree = self.space()
        tree.add("t0", state="ready")
        self.assertEqual([], self.withheld(tree, "t0"))
        self.assertEqual("t0", self.given(tree))
        self.assertIsNone(self.given(tree))

    def test_a_goal_or_a_stage_is_withheld_for_its_kind_alone(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("S", kind="stage", state="container", parent="G")
        tree.add("T", kind="goal")
        for name in ("G", "S", "T"):
            with self.subTest(item=name):
                self.assertEqual(["goal_or_stage"], self.withheld(tree, name))
        self.assertIsNone(self.given(tree))

    def test_a_question_to_the_owner_on_a_goal_or_stage_is_named_after_its_kind(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("S", kind="stage", state="container", parent="G")
        tree.add("quiet", kind="stage", state="container", parent="G")
        for name in ("G", "S"):
            self.ask(tree, name)
        for name, codes in (
            ("G", ["goal_or_stage", "question"]),
            ("S", ["goal_or_stage", "question"]),
            ("quiet", ["goal_or_stage"]),
        ):
            with self.subTest(item=name):
                self.assertEqual(codes, self.withheld(tree, name))
                # The kind still comes first: a claim of it is refused for its kind alone.
                with self.assertRaisesRegex(model.WorkflowGuardError, r"^\[goal_or_stage\] "):
                    service.claim_work_item(self.conn, tree.refs[name], author="agent")
        self.assertIsNone(self.given(tree))

    def test_work_in_triage_or_deferred_is_not_ready(self) -> None:
        for state in ("triage", "deferred"):
            with self.subTest(state=state):
                tree = self.space()
                tree.add("t", state=state)
                self.assertEqual(["not_ready"], self.withheld(tree, "t"))
                self.assertIsNone(self.given(tree))
                self.assertEqual(state, self.state(tree, "t"))

    def test_a_task_at_work_is_held_by_its_claim_or_by_a_step(self) -> None:
        for how, holders in (
            ("its claim", {"holder": "codex (session another)"}),
            ("a step alone", {"step_holder": "codex (session another)"}),
        ):
            with self.subTest(held_by=how):
                tree = self.space()
                tree.add("t", state="dev", started=True, **holders)
                self.assertEqual(["not_ready", "held"], self.withheld(tree, "t"))
                self.assertIsNone(self.given(tree))

    def test_an_open_blocker_holds_a_task_until_it_is_done(self) -> None:
        tree = self.space()
        tree.add("t", state="ready")
        tree.add("B")
        tree.block("B", "t")
        self.assertEqual(["waits"], self.withheld(tree, "t"))
        self.assertIsNone(self.given(tree))
        tree.move("B", "done")
        self.assertEqual([], self.withheld(tree, "t"))
        self.assertEqual("t", self.given(tree))

    def test_an_open_question_to_the_owner_holds_a_task_until_it_is_answered(self) -> None:
        tree = self.space()
        tree.add("t", state="ready")
        asked = self.ask(tree, "t")
        self.assertEqual(["question"], self.withheld(tree, "t"))
        self.assertIsNone(self.given(tree))
        requests.resolve(
            self.conn,
            asked["request_id"],
            status="answered",
            expected_revision=asked["revision"],
            answers={"answer": "this one"},
        )
        self.assertEqual([], self.withheld(tree, "t"))
        self.assertEqual("t", self.given(tree))

    def test_a_question_past_its_deadline_holds_nothing(self) -> None:
        tree = self.space()
        tree.add("t", state="ready")
        asked = requests.create(
            self.conn,
            tree.refs["t"],
            kind="question",
            prompt="Which way?",
            fields=[FIELD],
            expires_at="2999-01-01T00:00:00Z",
        )
        self.assertEqual(["question"], self.withheld(tree, "t"))
        # Nothing writes the lapse down: the deadline alone ends the wait.
        self.conn.execute(
            "UPDATE work_item_requests SET expires_at = '2026-01-01T00:00:00Z'"
            " WHERE request_id = ?",
            (asked["request_id"],),
        )
        stored = self.conn.execute(
            "SELECT status FROM work_item_requests WHERE request_id = ?", (asked["request_id"],)
        ).fetchone()[0]
        self.assertEqual(
            ("pending", "expired"), (stored, requests.get(self.conn, asked["request_id"])["status"])
        )
        self.assertEqual([], self.withheld(tree, "t"))
        self.assertEqual("t", self.given(tree))

    def test_a_ready_task_its_workflow_cannot_start_is_not_given(self) -> None:
        tree = self.space()
        tree.add("t", state="ready")
        self.conn.execute(
            "DELETE FROM workflow_transitions WHERE workflow_id = ? AND from_state_id = ?"
            " AND to_state_id IN (SELECT state_id FROM workflow_states WHERE category = 'active')",
            (tree.workflow_id, tree.states["ready"]),
        )
        self.assertEqual(["no_start"], self.withheld(tree, "t"))
        self.assertIsNone(self.given(tree))
        self.assertEqual("ready", self.state(tree, "t"))

    def test_an_owner_accepted_task_under_a_goal_in_triage_is_not_given(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal")
        tree.add("t", state="ready", parent="G", basis="owner")
        self.assertEqual(["ancestor_triage"], self.withheld(tree, "t"))
        self.assertIsNone(self.given(tree))

    def test_a_task_under_a_deferred_stage_of_an_accepted_goal_is_not_given(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("F", kind="stage", state="deferred", parent="G")
        tree.add("t", state="ready", parent="F")
        self.assertEqual(["ancestor_deferred"], self.withheld(tree, "t"))
        self.assertIsNone(self.given(tree))

    def test_a_task_under_a_goal_whose_cancel_waits_is_given_once_the_cancel_ends(self) -> None:
        for point in ("cancel_outside", "cancel_shared"):
            with self.subTest(point=point):
                tree = self.space()
                tree.add("G", kind="goal", state="container")
                tree.add("S", kind="stage", state="container", parent="G")
                tree.add("t", state="ready", parent="S")
                tree.add("u", state="ready")
                action = self.wait_to_cancel(tree, "G", point)
                # Work over the stage and beside it: only what is under the goal waits.
                self.assertEqual(["ancestor_cancelling"], self.withheld(tree, "t"))
                self.assertEqual([], self.withheld(tree, "u"))
                self.assertEqual("u", self.given(tree))
                self.assertIsNone(self.given(tree))
                with calls.bind(AGENT, "expire_work_item_request"):
                    pending.end(
                        self.conn, pending.get(self.conn, action), pending.WITHDRAWN, author="a"
                    )
                self.assertEqual([], self.withheld(tree, "t"))
                self.assertEqual("t", self.given(tree))

    def test_a_task_under_a_stage_that_waits_is_given_once_the_blocker_is_done(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("S", kind="stage", state="container", parent="G")
        tree.add("t", state="ready", parent="S")
        tree.add("B")
        tree.block("B", "S")
        self.assertEqual(["ancestor_waits"], self.withheld(tree, "t"))
        self.assertIsNone(self.given(tree))
        tree.move("B", "done")
        self.assertEqual([], self.withheld(tree, "t"))
        self.assertEqual("t", self.given(tree))

    def test_a_blocker_over_the_goal_holds_every_task_at_any_depth(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("S", kind="stage", state="container", parent="G")
        tree.add("S2", kind="stage", state="container", parent="S")
        tree.add("t", state="ready", parent="S2")
        tree.add("B")
        tree.block("B", "G")
        self.assertEqual(["ancestor_waits"], self.withheld(tree, "t"))
        self.assertIsNone(self.given(tree))

    def test_an_open_task_under_a_closed_stage_is_not_given(self) -> None:
        # Placed in SQL: no write closes a stage with open work under it.
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("D", kind="stage", state="done", parent="G")
        tree.add("t", state="ready", parent="D")
        tree.add("d", state="done", parent="D", started=True)
        self.assertEqual(["ancestor_closed"], self.withheld(tree, "t"))
        # Closed work under it is not given for its own state, not for the stage's.
        self.assertEqual(["not_ready"], self.withheld(tree, "d"))
        self.assertIsNone(self.given(tree))

    def test_every_reason_that_holds_is_named_in_the_one_order(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal")
        tree.add("F", kind="stage", state="deferred", parent="G")
        tree.add("t", parent="F", step_holder="codex (session another)")
        tree.add("B")
        tree.block("B", "t")
        tree.block("B", "F")
        self.ask(tree, "t")
        self.wait_to_cancel(tree, "G")
        goal = service.get_work_item(self.conn, tree.refs["G"])
        start_word.put(self.conn, str(goal["work_item_id"]), "owner")
        self.assertEqual(
            [
                "not_ready",
                "held",
                "waits",
                "question",
                "ancestor_triage",
                "ancestor_deferred",
                "ancestor_start_on_word",
                "ancestor_cancelling",
                "ancestor_waits",
            ],
            self.withheld(tree, "t"),
        )

    def test_the_tool_answer_carries_withheld_beside_workable(self) -> None:
        tree = self.space()
        tree.add("t", state="ready")
        tree.add("B")
        tree.block("B", "t")
        answer = mcp_surface.call_tool(self.conn, "get_work_item", {"id": tree.refs["t"]})
        self.assertEqual((False, ["waits"]), (answer["workable"], answer["withheld"]))

    def state(self, tree: Tree, name: str) -> str:
        return str(service.get_work_item(self.conn, tree.refs[name])["state"]["key"])


class OneSpaceTests(QueueCase):
    """Every case in one space: the queue gives what reads workable, and only that."""

    def test_each_call_gives_a_task_with_nothing_withheld_until_none_is_left(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("S", kind="stage", state="container", parent="G")
        tree.add("F", kind="stage", state="deferred", parent="G")
        tree.add("D", kind="stage", state="done", parent="G")
        tree.add("T", kind="goal")
        tree.add("free", state="ready")
        tree.add("under_goal", state="ready", parent="G")
        tree.add("under_stage", state="ready", parent="S")
        tree.add("another", state="ready")
        tree.add("triaged")
        tree.add("deferred", state="deferred")
        tree.add("claimed", state="dev", started=True, holder="codex (session another)")
        tree.add("stepped", state="dev", started=True, step_holder="codex (session another)")
        tree.add("blocked", state="ready")
        tree.add("asked", state="ready")
        tree.add("in_deferred", state="ready", parent="F")
        tree.add("in_triage", state="ready", parent="T", basis="owner")
        tree.add("in_closed", state="ready", parent="D")
        tree.add("B")
        tree.block("B", "blocked")
        self.ask(tree, "asked")
        workable = {"free", "under_goal", "under_stage", "another"}

        given: list[str] = []
        while True:
            listed = service.list_work_items(self.conn, space=tree.key, limit=None)
            open_now = {
                item["reference"] for item in listed if item["withheld"] == [] and item["workable"]
            }
            name = self.given(tree)
            if name is None:
                self.assertEqual(set(), open_now, "the queue answered nothing while work was left")
                break
            self.assertIn(tree.refs[name], open_now, f"{name} was given with something withheld")
            given.append(name)
            self.assertLessEqual(len(given), len(workable), given)
        self.assertEqual(sorted(workable), sorted(given))
        # What the queue did not give still says why.
        listed = {
            item["reference"]: item["withheld"]
            for item in service.list_work_items(self.conn, space=tree.key, limit=None)
        }
        self.assertEqual(
            {
                "triaged": ["not_ready"],
                "deferred": ["not_ready"],
                "claimed": ["not_ready", "held"],
                "stepped": ["not_ready", "held"],
                "blocked": ["waits"],
                "asked": ["question"],
                "in_deferred": ["ancestor_deferred"],
                "in_triage": ["ancestor_triage"],
                "in_closed": ["ancestor_closed"],
                "B": ["not_ready"],
            },
            {
                name: listed[tree.refs[name]]
                for name in tree.refs
                if name not in workable and name not in ("G", "S", "F", "D", "T")
            },
        )
        for name in ("G", "S", "F", "D", "T"):
            self.assertEqual(["goal_or_stage"], listed[tree.refs[name]], name)


class OrderCase(QueueCase):
    def shape(self, tree: Tree, name: str, *, created: str, priority: str = "medium") -> None:
        """Give an item its age and priority, placed in SQL as the tree places the rest."""

        self.conn.execute(
            "UPDATE work_items SET created_at = ?, priority = ? WHERE work_item_id = ?",
            (created, priority, tree.ids[name]),
        )

    def names(self, tree: Tree, items: list[dict]) -> list[str]:
        by_reference = {reference: name for name, reference in tree.refs.items()}
        return [by_reference[str(item["reference"])] for item in items]

    def listed(self, tree: Tree) -> list[dict]:
        return service.list_work_items(self.conn, space=tree.key, limit=None)

    def queue_orders(self, tree: Tree) -> dict[str, int | None]:
        listed = self.listed(tree)
        return {
            name: item["queue_order"]
            for name, item in zip(self.names(tree, listed), listed, strict=True)
        }

    def walk(self, tree: Tree, between: object = None) -> list[list[dict]]:
        """Every page of three, by next_offset; `between` runs after the first page."""

        pages: list[list[dict]] = []
        offset: int | None = 0
        while offset is not None:
            page = service.list_work_items_page(self.conn, space=tree.key, limit=3, offset=offset)
            pages.append(page["work_items"])
            offset = page["next_offset"]
            if len(pages) == 1 and callable(between):
                between()
        return pages


class WorkOrderTests(OrderCase):
    """The key of work, and the number on a tie."""

    def six(self) -> Tree:
        """U urgent and newest; S low and started; T low under a stage at work; P high;
        O1 medium and oldest; O2 medium and younger. All but T under no parent."""

        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("St", kind="stage", state="container", parent="G")
        tree.add("W", state="dev", parent="St", started=True)
        tree.add("T", state="ready", parent="St")
        for name in ("U", "S", "P", "O1", "O2"):
            tree.add(name, state="ready")
        for name, created, priority in (
            ("O1", "2026-11-01T00:00:00Z", "medium"),
            ("O2", "2026-11-02T00:00:00Z", "medium"),
            ("P", "2026-11-03T00:00:00Z", "high"),
            ("S", "2026-11-04T00:00:00Z", "low"),
            ("T", "2026-11-05T00:00:00Z", "low"),
            ("U", "2026-11-06T00:00:00Z", "urgent"),
        ):
            self.shape(tree, name, created=created, priority=priority)
        # Taken and handed back: it stands in ready again, started.
        service.claim_work_item(self.conn, tree.refs["S"], author="agent")
        service.claim_work_item(self.conn, tree.refs["S"], author="agent", release=True)
        return tree

    def test_the_queue_gives_urgent_started_under_way_then_priority_then_age(self) -> None:
        tree = self.six()
        expected = ["U", "S", "T", "P", "O1", "O2"]
        self.assertEqual(
            "ready", str(service.get_work_item(self.conn, tree.refs["S"])["state"]["key"])
        )
        orders = self.queue_orders(tree)
        self.assertEqual(
            {name: place for place, name in enumerate(expected, 1)},
            {name: orders[name] for name in expected},
        )
        self.assertEqual({None}, {orders[name] for name in ("G", "St", "W")})
        # The list stands on the same key: the ready rows come in the queue's order.
        ready = [name for name in self.names(tree, self.listed(tree)) if name in expected]
        self.assertEqual(expected, ready)
        # An agent's compact row says its place, or why the queue does not give it.
        rows = {
            row["reference"]: row
            for row in mcp_surface.call_tool(self.conn, "list_work_items", {"space": tree.key})[
                "work_items"
            ]
        }
        self.assertEqual(1, rows[tree.refs["U"]]["queue_order"])
        self.assertNotIn("withheld", rows[tree.refs["U"]])
        self.assertEqual(["not_ready", "held"], rows[tree.refs["W"]]["withheld"])
        self.assertNotIn("queue_order", rows[tree.refs["W"]])
        self.assertEqual(expected, [self.given(tree) for _ in expected])
        self.assertIsNone(self.given(tree))

    def test_two_tasks_equal_on_the_whole_key_go_by_number(self) -> None:
        tree = self.space()
        tree.add("a", state="ready")
        tree.add("b", state="ready")
        for name in ("a", "b"):
            self.shape(tree, name, created="2026-11-01T00:00:00Z")
        self.assertEqual(["a", "b"], self.names(tree, self.listed(tree)))
        self.assertEqual({"a": 1, "b": 2}, self.queue_orders(tree))
        self.assertEqual(["a", "b"], [self.given(tree), self.given(tree)])

    def test_a_lowered_priority_moves_the_item_at_the_next_read_with_nothing_stored(
        self,
    ) -> None:
        tree = self.six()
        service.update_work_item(self.conn, tree.refs["P"], priority="low")
        orders = self.queue_orders(tree)
        self.assertEqual(
            {"U": 1, "S": 2, "T": 3, "O1": 4, "O2": 5, "P": 6},
            {name: orders[name] for name in ("U", "S", "T", "P", "O1", "O2")},
        )
        ready = [name for name in self.names(tree, self.listed(tree)) if orders[name]]
        self.assertEqual(["U", "S", "T", "O1", "O2", "P"], ready)
        # The order is computed: an item has no stored place to write.
        columns = {str(row[1]) for row in self.conn.execute("PRAGMA table_info(work_items)")}
        self.assertNotIn("position", columns)


class RepeatsTests(OrderCase):
    """A ready task nobody takes, and the sessions that keep coming back to it."""

    def comment(self, tree: Tree, name: str, session: str, *, state: str = calls.CONFIRMED) -> None:
        identity = calls.Identity(state, calls.CLAUDE_PAIR, session_id=session)
        with calls.bind(identity, "apply_work_item_changes"):
            service.comment_work_item(self.conn, tree.refs[name], "Met it again.", author="a")

    def pair(self) -> Tree:
        """`met` is low and younger than `other`, which is high: only repeats put it first."""

        tree = self.space()
        for name, created, priority in (
            ("other", "2026-11-01T00:00:00Z", "high"),
            ("met", "2026-11-02T00:00:00Z", "low"),
        ):
            tree.add(name, state="ready")
            self.shape(tree, name, created=created, priority=priority)
        return tree

    def repeats(self, tree: Tree, name: str) -> int | None:
        """What a list, a card, a preview and a search say, which must agree."""

        listed = {item["reference"]: item for item in self.listed(tree)}[tree.refs[name]]
        found = service.search_work_items(self.conn, tree.refs[name])[0]
        said = {
            record.get("repeats")
            for record in (
                listed,
                found,
                service.get_work_item(self.conn, tree.refs[name]),
                service.get_work_item_brief(self.conn, tree.refs[name]),
            )
        }
        self.assertEqual(1, len(said), said)
        return said.pop()

    def test_the_fifth_session_raises_the_task_over_a_higher_priority(self) -> None:
        tree = self.pair()
        for number in range(4):
            self.comment(tree, "met", f"session-{number}")
        # One session that writes much, and a call that proved none, are no new report.
        self.comment(tree, "met", "session-0")
        self.comment(tree, "met", "session-9", state=calls.UNCONFIRMED)
        self.assertIsNone(self.repeats(tree, "met"))
        self.assertEqual({"other": 1, "met": 2}, self.queue_orders(tree))
        self.comment(tree, "met", "session-4")
        self.assertEqual(5, self.repeats(tree, "met"))
        self.assertEqual({"met": 1, "other": 2}, self.queue_orders(tree))
        self.assertEqual("met", self.given(tree))

    def test_urgent_work_stays_ahead_of_a_raised_task(self) -> None:
        tree = self.pair()
        self.shape(tree, "other", created="2026-11-01T00:00:00Z", priority="urgent")
        for number in range(5):
            self.comment(tree, "met", f"session-{number}")
        self.assertEqual({"other": 1, "met": 2}, self.queue_orders(tree))

    def test_a_claim_ends_the_count_and_a_return_starts_it_anew(self) -> None:
        tree = self.pair()
        for number in range(5):
            self.comment(tree, "met", f"session-{number}")
        self.assertEqual(5, self.repeats(tree, "met"))
        # Said before the claim: the clock of the store has seconds, and a test has none.
        self.conn.execute(
            "UPDATE work_item_comments SET created_at = '2026-11-20T10:00:00Z'"
            " WHERE work_item_id = ?",
            (tree.ids["met"],),
        )
        service.claim_work_item(self.conn, tree.refs["met"], author="agent")
        self.assertIsNone(self.repeats(tree, "met"))
        service.claim_work_item(self.conn, tree.refs["met"], author="agent", release=True)
        self.assertIsNone(self.repeats(tree, "met"))

    def test_the_session_that_adds_a_repeat_hears_the_count(self) -> None:
        tree = self.pair()
        for number in range(4):
            self.comment(tree, "met", f"session-{number}")
        answer = mcp_surface.call_tool(
            self.conn,
            "apply_work_item_changes",
            {"id": tree.refs["met"], "comment": {"body": "Met it again."}},
            meta=self.session_in(Path(os.environ["VALKAMA_DB"]).parent, 5),
        )
        self.assertEqual(5, answer["repeats"])


class ListOrderTests(OrderCase):
    """One total order for every read of many items, and its pages."""

    #: The whole list, in the total order: ready by the key of work, then work at
    #: work, then the accepted goal, whose state comes last in the workflow.
    ORDER = ("t1", "t2", "t3", "t4", "t5", "t6", "t7", "a1", "a2", "G")

    def ten(self) -> Tree:
        """Seven ready tasks of different keys, two at work and an accepted goal.

        a1, at work, blocks t3, and t5 has an open question to the owner with a
        deadline. The rows are placed in an order the key reverses.
        """

        tree = self.space()
        tree.add("G", kind="goal", state="container")
        for name in ("a2", "a1"):
            tree.add(name, state="dev", started=True)
        for name in reversed(self.ORDER[:7]):
            tree.add(name, state="ready")
        for name, priority, created in (
            ("t1", "urgent", "2026-11-09T00:00:00Z"),
            ("t2", "high", "2026-11-01T00:00:00Z"),
            ("t3", "high", "2026-11-02T00:00:00Z"),
            ("t4", "medium", "2026-11-03T00:00:00Z"),
            ("t5", "medium", "2026-11-04T00:00:00Z"),
            ("t6", "low", "2026-11-05T00:00:00Z"),
            ("t7", "low", "2026-11-06T00:00:00Z"),
            ("a1", "medium", "2026-11-07T00:00:00Z"),
            ("a2", "medium", "2026-11-08T00:00:00Z"),
        ):
            self.shape(tree, name, created=created, priority=priority)
        tree.block("a1", "t3")
        self.asked = requests.create(
            self.conn,
            tree.refs["t5"],
            kind="question",
            prompt="Which way?",
            fields=[FIELD],
            expires_at="2999-01-01T00:00:00Z",
        )
        return tree

    def test_the_pages_of_one_walk_are_the_whole_list_in_the_total_order(self) -> None:
        tree = self.ten()
        pages = self.walk(tree)
        self.assertEqual([3, 3, 3, 1], [len(page) for page in pages])
        walked = [item for page in pages for item in page]
        self.assertEqual(list(self.ORDER), self.names(tree, walked))
        self.assertEqual(list(self.ORDER), self.names(tree, self.listed(tree)))
        orders = [item["queue_order"] for item in walked]
        # t3 waits and t5 is asked: each stands by its key among the given, unplaced.
        self.assertEqual([1, 2, None, 3, None, 4, 5, None, None, None], orders)
        placed = [order for order in orders if order is not None]
        self.assertEqual(sorted(placed), placed)

        # The deadline passes and nothing is written: only the places change.
        self.conn.execute(
            "UPDATE work_item_requests SET expires_at = '2026-01-01T00:00:00Z'"
            " WHERE request_id = ?",
            (self.asked["request_id"],),
        )
        again = [item for page in self.walk(tree) for item in page]
        self.assertEqual(list(self.ORDER), self.names(tree, again))
        self.assertEqual(
            [1, 2, None, 3, 4, 5, 6, None, None, None], [item["queue_order"] for item in again]
        )

    def test_a_write_between_pages_can_carry_a_row_over_the_cut(self) -> None:
        tree = self.ten()

        def raise_t6() -> None:
            service.update_work_item(self.conn, tree.refs["t6"], priority="urgent")

        pages = self.walk(tree, raise_t6)
        walked = self.names(tree, [item for page in pages for item in page])
        # t6 rose to the first page, already read, ahead of t1 as the older urgent
        # task: the walk never meets it.
        self.assertNotIn("t6", walked)
        self.assertEqual(
            ["t6", "t1", "t2"],
            self.names(
                tree, service.list_work_items_page(self.conn, space=tree.key, limit=3)["work_items"]
            ),
        )

    def test_without_a_space_rows_interleave_by_key_then_space_then_number(self) -> None:
        first, second = Tree(self.conn, "MAIN"), Tree(self.conn, "OPS")
        # OPS's task takes number 1 there, smaller than MAIN's second task.
        second.add("o1", state="ready")
        second.add("GO", kind="goal", state="container")
        for name in ("m1", "m2"):
            first.add(name, state="ready")
        first.add("GM", kind="goal", state="container")
        self.conn.execute("UPDATE work_items SET created_at = '2026-11-01T00:00:00Z'")
        listed = service.list_work_items(self.conn, limit=None)
        by_reference = {
            reference: name for tree in (first, second) for name, reference in tree.refs.items()
        }
        self.assertEqual(
            ["m1", "m2", "o1", "GM", "GO"],
            [by_reference[str(item["reference"])] for item in listed],
        )
        # Each row's place is in its own space's queue.
        self.assertEqual([1, 2, 1, None, None], [item["queue_order"] for item in listed])


class OneReadTests(OrderCase):
    """The list, the board's feed and the chain say the place the queue gives work in."""

    def test_a_record_reads_its_steps_once_for_display_and_the_queue(self) -> None:
        tree = self.space()
        tree.add("t", state="dev", started=True, step_holder="first holder")
        for read in (
            lambda: self.listed(tree)[0],
            lambda: service.get_work_item(self.conn, tree.refs["t"]),
            lambda: service.get_work_item_brief(self.conn, tree.refs["t"]),
        ):
            with mock.patch.object(model, "checklist", wraps=model.checklist) as parsed:
                record = read()
                parsed.assert_called_once()
            self.assertEqual(["not_ready", "held"], record["withheld"])
            self.assertEqual("first holder", record["checklist"][0]["claimed_by"])
            record["checklist"][0]["claimed_by"] = ""

    def test_every_read_names_first_the_task_the_queue_gives_next(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("a", state="dev", parent="G", started=True)
        tree.add("b", state="ready", parent="G")
        tree.add("c", state="ready", parent="G")
        tree.add("d", state="ready")
        tree.add("e", state="ready", parent="G")
        self.shape(tree, "c", created="2026-11-01T00:00:00Z", priority="urgent")
        self.shape(tree, "d", created="2026-11-01T00:00:00Z", priority="high")
        given: list[str] = []
        while True:
            listed = {item["reference"]: item["queue_order"] for item in self.listed(tree)}
            board = {
                item["reference"]: item["queue_order"]
                for item in views.planning_payload(self.conn, space=tree.key)["work_items"]
            }
            members = {
                member["reference"]: member["queue_order"]
                for member in chain.chain(self.conn, tree.refs["G"], "tree")["members"]
            }
            self.assertEqual(listed, board)
            self.assertEqual({reference: listed[reference] for reference in members}, members)
            name = self.given(tree)
            if name is None:
                self.assertEqual(set(), {order for order in listed.values() if order})
                break
            self.assertEqual(1, listed[tree.refs[name]], name)
            given.append(name)
        self.assertEqual(["c", "b", "e", "d"], given)


class ScopeCase(OrderCase):
    """What narrows one space's queue, read on trees built to tell a scope apart.

    Each case puts the space's own first task outside the scope, so a queue that
    ignored the scope would give that task instead, and orders the tasks inside
    it against their numbers, so a scope read by number would give them wrongly.
    """

    def taken(self, tree: Tree, **scope: object) -> str | None:
        answer = service.claim_ready_work_item(self.conn, author="agent", **scope)
        if answer is None:
            return None
        return {reference: name for name, reference in tree.refs.items()}[answer["reference"]]

    def holder(self, tree: Tree, name: str) -> str:
        return str(service.get_work_item(self.conn, tree.refs[name])["claim_ref"])

    def nested(self) -> Tree:
        """G -> S -> t1; t2 straight under G; t3 outside G, urgent: the space's first."""

        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("S", kind="stage", state="container", parent="G")
        tree.add("t1", state="ready", parent="S")
        tree.add("t2", state="ready", parent="G")
        tree.add("t3", state="ready")
        self.shape(tree, "t1", created="2026-11-01T00:00:00Z")
        self.shape(tree, "t2", created="2026-11-01T00:00:00Z", priority="high")
        self.shape(tree, "t3", created="2026-11-01T00:00:00Z", priority="urgent")
        return tree


class ScopeTests(ScopeCase):
    """The scopes `within` and `label`."""

    def test_within_gives_the_work_under_a_goal_at_any_depth_in_queue_order(self) -> None:
        tree = self.nested()
        within = tree.refs["G"]
        self.assertEqual(["t2", "t1", None], [self.taken(tree, within=within) for _ in range(3)])
        self.assertEqual("", self.holder(tree, "t3"))
        # The space read is the goal's own, named by its reference alone.
        self.assertEqual("t3", self.taken(tree, space=tree.key, within=None))

    def test_within_a_stage_gives_only_the_work_under_that_stage(self) -> None:
        tree = self.nested()
        self.assertEqual(["t1", None], [self.taken(tree, within=tree.refs["S"]) for _ in range(2)])
        self.assertEqual(("", ""), (self.holder(tree, "t2"), self.holder(tree, "t3")))

    def test_label_gives_the_tasks_that_carry_it_themselves(self) -> None:
        tree = self.space()
        tree.add("G", kind="goal", state="container")
        tree.add("t4", state="ready")
        tree.add("t5", state="ready")
        tree.add("t6", state="ready")
        tree.add("under", state="ready", parent="G")
        tree.add("first", state="ready")
        for name, labels in (("t4", ["x"]), ("t5", ["y"]), ("t6", ["x"]), ("G", ["x"])):
            self.conn.execute(
                "UPDATE work_items SET labels = ? WHERE work_item_id = ?",
                (json.dumps(labels), tree.ids[name]),
            )
        self.shape(tree, "t4", created="2026-11-01T00:00:00Z")
        self.shape(tree, "t6", created="2026-11-01T00:00:00Z", priority="high")
        self.shape(tree, "first", created="2026-11-01T00:00:00Z", priority="urgent")
        # A label on the goal over a task is not the task's: `under` is not given.
        self.assertEqual(
            ["t6", "t4", None],
            [self.taken(tree, space=tree.key, label="x") for _ in range(3)],
        )
        self.assertEqual(
            ("", "", ""), tuple(self.holder(tree, n) for n in ("t5", "under", "first"))
        )
        # A label nothing carries narrows to nothing; it is no refusal.
        self.assertIsNone(self.taken(tree, space=tree.key, label="nowhere"))

    def test_within_and_label_together_keep_what_both_keep(self) -> None:
        tree = self.nested()
        for name in ("t1", "t3"):
            self.conn.execute(
                "UPDATE work_items SET labels = '[\"x\"]' WHERE work_item_id = ?", (tree.ids[name],)
            )
        within = tree.refs["G"]
        self.assertEqual(
            ["t1", None], [self.taken(tree, within=within, label="x") for _ in range(2)]
        )


class ScopeRefusalTests(ScopeCase):
    """The refusals of the design's table, each before anything is written."""

    def assert_refused(self, text: str, **scope: object) -> None:
        before = self.conn.execute("SELECT COUNT(*) FROM work_item_events").fetchone()[0]
        with self.assertRaises(model.PlanningError) as caught:
            service.claim_ready_work_item(self.conn, author="agent", **scope)
        self.assertEqual(text, str(caught.exception))
        self.assertEqual(
            before, self.conn.execute("SELECT COUNT(*) FROM work_item_events").fetchone()[0]
        )

    def test_within_naming_a_task_is_refused(self) -> None:
        tree = self.nested()
        self.assert_refused(
            f"within names a goal or stage; {tree.refs['t1']} is a task", within=tree.refs["t1"]
        )

    def test_within_of_another_space_than_space_is_refused(self) -> None:
        tree = self.nested()
        other = self.space()
        other.add("o", state="ready")
        self.assert_refused(
            f"within {tree.refs['G']} is in space {tree.key}, not {other.key}",
            space=other.key,
            within=tree.refs["G"],
        )

    def test_a_call_that_names_no_space_is_refused_with_the_spaces(self) -> None:
        tree = self.nested()
        other = self.space()
        other.add("o", state="ready")
        text = (
            "name a space: no space's project root holds this session's folder;"
            f" the spaces are {tree.key}, {other.key}"
        )
        self.assert_refused(text)
        # Every surface refuses it the same way: the tool and the HTTP write.
        with self.assertRaises(model.PlanningError) as caught:
            mcp_surface.call_tool(self.conn, "claim_ready_work_item", {"author": "agent"})
        self.assertEqual(text, str(caught.exception))
        status, body = api.error_response(caught.exception)
        self.assertEqual((400, "invalid_request", text), (status, *body["error"].values()))
        # The goal named alone sets the space, over HTTP too.
        answer = api.handle_post(
            self.conn, "/api/planning/work-item/claim-ready", {"within": tree.refs["G"]}
        )
        assert answer is not None
        self.assertEqual((200, tree.refs["t2"]), (answer[0], answer[1]["work_item"]["reference"]))

    def test_the_tool_takes_within_and_label(self) -> None:
        tree = self.nested()
        self.conn.execute(
            "UPDATE work_items SET labels = '[\"x\"]' WHERE work_item_id = ?", (tree.ids["t1"],)
        )
        answer = mcp_surface.call_tool(
            self.conn,
            "claim_ready_work_item",
            {"within": tree.refs["G"], "label": "x", "author": "agent"},
        )
        self.assertEqual(tree.refs["t1"], answer["work_item"]["reference"])


class ProjectScopeTests(ScopeCase):
    """The scope `project`, alone, with `label` and across spaces."""

    def test_project_keeps_the_tasks_naming_it_and_never_one_naming_none(self) -> None:
        tree = self.space()
        roots = self.register(("a", tree, True), ("b", tree, False))
        for name in ("none", "tb", "ta"):
            tree.add(name, state="ready")
        self.name_projects(tree, "ta", "a")
        self.name_projects(tree, "tb", "b")
        # The space's queue gives `none`, then `tb`, then `ta`: a scope it ignored shows.
        self.conn.execute("UPDATE work_items SET created_at = '2026-11-01T00:00:00Z'")
        listed = service.list_work_items(self.conn, project="a", limit=None)
        self.assertEqual(["ta"], self.names(tree, listed))
        # The call names only the project: the space is the session's, the project's root.
        meta = self.session_in(roots["a"], 1)
        taken = [
            mcp_surface.call_tool(self.conn, "claim_ready_work_item", {"project": "a"}, meta=meta)[
                "work_item"
            ]
            for _ in range(2)
        ]
        self.assertEqual(tree.refs["ta"], taken[0]["reference"])
        # A is the space's default project, and still the task naming none is not given.
        self.assertIsNone(taken[1])
        self.assertEqual(("", ""), (self.holder(tree, "none"), self.holder(tree, "tb")))

    def test_project_and_label_together_keep_what_both_keep(self) -> None:
        tree = self.space()
        other = self.space()
        self.register(("a", tree, True))
        for name, labels in (("t4", ["x"]), ("t5", ["y"]), ("t6", ["x"])):
            tree.add(name, state="ready")
            self.conn.execute(
                "UPDATE work_items SET labels = ? WHERE work_item_id = ?",
                (json.dumps(labels), tree.ids[name]),
            )
        self.name_projects(tree, "t6", "a")
        other.add("o", state="ready")
        self.name_projects(other, "o", "a")
        self.conn.execute("UPDATE work_items SET created_at = '2026-11-01T00:00:00Z'")
        self.assertEqual(
            ["t6", None],
            [self.taken(tree, space=tree.key, label="x", project="a") for _ in range(2)],
        )
        self.assertEqual("", self.holder(tree, "t4"))
        # A project of another space gives the tasks of the call's space that name it.
        self.assertEqual("o", self.taken(other, space=other.key, project="a"))
        # A project nothing names narrows to nothing; it is no refusal.
        self.assertIsNone(self.taken(tree, space=tree.key, project="nowhere"))

    def test_a_project_list_across_spaces_keeps_the_total_order_and_own_places(self) -> None:
        first, second = Tree(self.conn, "MAIN"), Tree(self.conn, "OPS")
        self.register(("p", first, True))
        # m0 names no project: it is MAIN's first in the queue and missing from the list.
        first.add("m0", state="ready")
        first.add("m1", state="ready")
        first.add("GM", kind="goal", state="container")
        first.add("mu", state="ready", parent="GM")
        second.add("o1", state="ready")
        second.add("GO", kind="goal", state="container")
        second.add("ou", state="ready", parent="GO")
        for tree, name in ((first, "m1"), (first, "mu"), (second, "o1"), (second, "ou")):
            self.name_projects(tree, name, "p")
        self.conn.execute("UPDATE work_items SET created_at = '2026-11-01T00:00:00Z'")
        listed = service.list_work_items(self.conn, project="p", limit=None)
        by_reference = {
            reference: name for tree in (first, second) for name, reference in tree.refs.items()
        }
        # The goals name what the tasks under them name, and stand in their own state.
        self.assertEqual(
            ["m1", "mu", "o1", "ou", "GM", "GO"],
            [by_reference[str(item["reference"])] for item in listed],
        )
        # Each place is in the row's own space's whole queue, not in the project's list.
        self.assertEqual([2, 3, 1, 2, None, None], [item["queue_order"] for item in listed])


class SessionSpaceTests(ScopeCase):
    """A call naming no space takes the space of its session's project."""

    def test_a_session_in_a_bound_project_root_takes_that_space_s_work(self) -> None:
        alpha, rover = Tree(self.conn, "ALPHA"), Tree(self.conn, "ROVER")
        alpha.add("a", state="ready")
        rover.add("r", state="ready")
        roots = self.register(("rover", rover, True), ("loose", None, False))
        outside = Path(os.environ["VALKAMA_DB"]).parent / "elsewhere"
        outside.mkdir()
        refused = (
            "name a space: no space's project root holds this session's folder;"
            " the spaces are ALPHA, ROVER"
        )
        # Outside every root, and in the root of a project bound to no space: refused.
        for index, folder in ((2, outside), (3, roots["loose"])):
            meta = self.session_in(folder, index)
            with self.assertRaises(model.PlanningError) as caught:
                mcp_surface.call_tool(self.conn, "claim_ready_work_item", {}, meta=meta)
            self.assertEqual(refused, str(caught.exception))
        meta = self.session_in(roots["rover"] / "src", 1)
        answer = mcp_surface.call_tool(self.conn, "claim_ready_work_item", {}, meta=meta)
        self.assertEqual(rover.refs["r"], answer["work_item"]["reference"])
        self.assertEqual("", str(service.get_work_item(self.conn, alpha.refs["a"])["claim_ref"]))

    def test_a_registry_that_cannot_be_read_places_no_session(self) -> None:
        rover = Tree(self.conn, "ROVER")
        rover.add("r", state="ready")
        roots = self.register(("rover", rover, True))
        meta = self.session_in(roots["rover"], 1)
        unreadable = mock.patch.object(
            project_registry, "_read_registry_bytes", return_value=b"{not json"
        )
        unreadable.start()
        self.addCleanup(unreadable.stop)
        with self.assertRaises(model.PlanningError) as caught:
            mcp_surface.call_tool(self.conn, "claim_ready_work_item", {}, meta=meta)
        self.assertEqual(
            "name a space: no space's project root holds this session's folder; the spaces are ROVER",
            str(caught.exception),
        )
        self.assertEqual("", str(service.get_work_item(self.conn, rover.refs["r"])["claim_ref"]))


class OtherSpaceTests(QueueCase):
    """Another space's task a read of one space holds."""

    def two(self) -> tuple[Tree, Tree]:
        """ALPHA, whose project is `alpha`, and ROVER, whose one ready task names `alpha`."""

        alpha, rover = Tree(self.conn, "ALPHA"), Tree(self.conn, "ROVER")
        self.register(("alpha", alpha, True))
        rover.add("r", state="ready")
        self.name_projects(rover, "r", "alpha")
        return alpha, rover

    def test_a_read_of_one_space_withholds_another_space_s_task_its_own_queue_gives(
        self,
    ) -> None:
        alpha, rover = self.two()
        reference = rover.refs["r"]
        board = views.planning_payload(self.conn, space=alpha.key)["work_items"]
        for read in (
            service.list_work_items(self.conn, space=alpha.key, other_spaces=True, limit=None),
            board,
        ):
            (row,) = read
            self.assertEqual(
                (
                    reference,
                    {"key": "ROVER", "name": "Space ROVER"},
                    ["outside_space"],
                    False,
                    None,
                ),
                (
                    row["reference"],
                    row["other_space"],
                    row["withheld"],
                    row["workable"],
                    row["queue_order"],
                ),
            )
        # An agent's compact row of ALPHA says why ALPHA's queue does not give it.
        (compact,) = mcp_surface.call_tool(self.conn, "list_work_items", {"space": alpha.key})[
            "work_items"
        ]
        self.assertEqual(["outside_space"], compact["withheld"])
        self.assertNotIn("queue_order", compact)
        # Its own space's read and record give it, with nothing withheld.
        (own,) = service.list_work_items(self.conn, space=rover.key, other_spaces=True, limit=None)
        self.assertEqual(([], 1, None), (own["withheld"], own["queue_order"], own["other_space"]))
        self.assertEqual([], service.get_work_item(self.conn, reference)["withheld"])
        self.assertIsNone(service.claim_ready_work_item(self.conn, space=alpha.key, author="agent"))
        taken = service.claim_ready_work_item(self.conn, space=rover.key, author="agent")
        assert taken is not None
        self.assertEqual(reference, taken["reference"])

    def test_the_graph_of_one_space_marks_another_space_s_task_not_workable(self) -> None:
        alpha, rover = self.two()
        ready = f"  class {rover.refs['r'].replace('-', '_')} ready"
        graph = views.graph_payload(self.conn, space=alpha.key)
        (node,) = graph["nodes"]
        self.assertEqual((rover.refs["r"], False), (node["reference"], node["workable"]))
        self.assertEqual({"key": "ROVER", "name": "Space ROVER"}, node["other_space"])
        self.assertNotIn(ready, views.graph_mermaid(graph))
        # The node stands on its row of the board's feed, which says why.
        (row,) = views.planning_payload(self.conn, space=alpha.key)["work_items"]
        self.assertIn("outside_space", row["withheld"])
        graph = views.graph_payload(self.conn, space=rover.key)
        (node,) = graph["nodes"]
        self.assertTrue(node["workable"])
        self.assertIn(ready, views.graph_mermaid(graph).splitlines())


class ClaimByNumberTests(QueueCase):
    """A claim by number takes work of any space, whatever the session's."""

    def test_a_session_in_one_space_s_project_claims_another_space_s_task(self) -> None:
        alpha = Tree(self.conn, "ALPHA")
        rover = Tree(self.conn, "ROVER")
        rover.add("n", state="ready")
        root = self.register(("alpha", alpha, True))["alpha"]
        meta = self.session_in(root / "src", 0x3E)
        session = meta["sessionId"]
        # The premise: the session's folder lies in the root of the project bound to ALPHA.
        place = project_registry.place_of_folder(
            str(root / "src"),
            project_registry.read_registry(),
            str(read_store_metadata(self.conn)["data_scope_id"]),
        )
        self.assertIsNotNone(place)
        assert place is not None
        self.assertEqual(("alpha", alpha.key), (place["project_id"], place["space_key"]))
        answer = mcp_surface.call_tool(
            self.conn, "claim_work_item", {"id": rover.refs["n"], "author": "codex"}, meta=meta
        )
        taken = service.get_work_item(self.conn, rover.refs["n"])
        self.assertEqual(f"codex (session {session})", answer["claim_ref"])
        self.assertEqual(
            ("active", answer["claim_ref"]), (taken["state"]["category"], taken["claim_ref"])
        )


if __name__ == "__main__":  # pragma: no cover - unittest discovery owns this
    unittest.main()
