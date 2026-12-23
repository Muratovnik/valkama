"""The read of the questions waiting for the owner, narrowed as a space's board holds it.

The registry binds `app` to MAIN and `lib` to ALPHA (`test_planning_volumes`). A question
waits on each of: MAIN's card naming `app`, MAIN's card naming `lib`, MAIN's card naming
no project, ALPHA's card naming `app` (MAIN's project) and ALPHA's card naming none. A
card of each space waits in triage with no question, ALPHA's naming `app`, and one card in
the stack is enough for a space's line that its triage is due. The
Volumes read counts «Waiting for me» over what the space's board holds, narrowed by the
project; the questions section opened from that number reads `other_spaces=true` and the
project, and each expected set is counted here from the tables by the rule the contract
states, never taken from the read under test.
"""

from __future__ import annotations

import json
import os
import sqlite3
import unittest
from contextlib import closing
from unittest import mock

from server import store
from server.planning import api, interactions, participation, requests
from server.planning.routing import PlanningRouting
from server.projects import scopes
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
from tests.planning_tree import Tree
from tests.registry_fixtures import project_entry, registry_bytes
from tests.test_planning_volumes import PERIOD, VolumesCase


class SpaceQuestionsTests(VolumesCase):
    def setUp(self) -> None:
        super().setUp()
        self.place("MAIN", "app", projects=("app",))
        self.place("MAIN", "lib", projects=("lib",))
        self.place("MAIN", "none")
        self.place("ALPHA", "app", projects=("app",))
        self.place("ALPHA", "none")
        self.place("MAIN", "quiet")
        self.place("ALPHA", "quiet", projects=("app",))
        participation.write_value(self.conn, None, "triage_count", 1)
        self.asked = {
            name: self.question(name, f"2026-11-0{day}T09:00:00.000Z")
            for day, name in enumerate(
                ("MAIN:app", "MAIN:lib", "MAIN:none", "ALPHA:app", "ALPHA:none"), start=1
            )
        }
        self.conn.commit()

    def listed(self, space: str | None, **narrowed: str) -> dict:
        """The window's read of the open questions, every space's or one space's."""

        routing = PlanningRouting(self.conn, str(self.primary))
        parameters = {"scope_kind": "global", "status": "pending"}
        if space is not None:
            parameters |= {"scope_kind": "space", "data_scope_id": self.scope_id}
            parameters |= {"space_key": space, **narrowed}
        return interactions.request_list(
            routing, {key: [value] for key, value in parameters.items()}
        )

    def names(self, answer: dict) -> set[str]:
        by_id = {identity: name for name, identity in self.asked.items()}
        return {by_id[entry["request"]["request_id"]] for entry in answer["items"]}

    def expected(self, space: str | None, project: str | None = None) -> set[str]:
        """The questions on what the space's board holds, chosen from the tables."""

        held = self.board_set(space, project)
        return {name for name in self.asked if self.ids(name) <= held}

    def test_pending_poll_skips_closed_history_and_reads_both_stacks_once(self) -> None:
        before = self.listed(None)
        for index, status in enumerate(("answered", "declined", "expired")):
            self.question("MAIN:app", f"2026-11-12T09:00:0{index}.000Z", status=status)
        self.question("ALPHA:app", "2026-11-13T09:00:00.000Z", expires_at="2000-01-01T00:00:00Z")
        self.conn.commit()
        statements: list[str] = []
        self.conn.set_trace_callback(statements.append)
        try:
            with mock.patch.object(requests, "_present", wraps=requests._present) as present:
                self.assertEqual(before, self.listed(None))
        finally:
            self.conn.set_trace_callback(None)
        self.assertLessEqual(present.call_count, len(self.asked) + 1)
        self.assertEqual(2, len(before["triage_due"]))
        self.assertEqual(1, sum("triage_marks" in sql for sql in statements))

    def test_one_unreadable_question_leaves_other_spaces_searchable(self) -> None:
        present = requests._present

        def read(conn: sqlite3.Connection, row: sqlite3.Row, at: str) -> dict:
            if row["request_id"] == self.asked["MAIN:app"]:
                raise ValueError("unreadable fields")
            return present(conn, row, at)

        with mock.patch.object(requests, "_present", read):
            page = self.listed(None)
        self.assertEqual({"ALPHA:app", "ALPHA:none"}, self.names(page))
        self.assertEqual(
            {"ALPHA": "searched", "MAIN": "unavailable"},
            {entry["space_ref"]["space_key"]: entry["status"] for entry in page["coverage"]},
        )
        self.assertEqual(["ALPHA"], [line["space"]["key"] for line in page["triage_due"]])

    def test_multiple_pages_project_each_request_once_per_source(self) -> None:
        for count in (203, 403):
            with self.subTest(count=count):
                previous = self.conn.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[
                    0
                ]
                for index in range(previous, count):
                    self.question("MAIN:app", f"2026-11-11T09:00:00.{index:03d}Z")
                self.conn.commit()
                with mock.patch.object(requests, "_present", wraps=requests._present) as present:
                    found = interactions._every_request(self.conn, "MAIN", "pending", None)
                self.assertEqual(count - 2, len(found))
                self.assertEqual(len(found), len({one["request_id"] for one in found}))
                self.assertEqual(len(found), present.call_count)

    def test_the_window_lists_exactly_the_questions_the_number_counts(self) -> None:
        for space, project in (
            ("MAIN", None),
            ("MAIN", "app"),
            ("MAIN", "lib"),
            ("ALPHA", None),
            ("ALPHA", "lib"),
        ):
            with self.subTest(space=space, project=project):
                narrowed = {"other_spaces": "true"}
                if project is not None:
                    narrowed["project_id"] = project
                answer = self.listed(space, **narrowed)
                counted = self.volumes(space, project)["counts"]["waiting_owner"]["count"]
                self.assertEqual(self.expected(space, project), self.names(answer))
                self.assertEqual(counted, answer["total"])
        # The case is what it says: MAIN's board holds ALPHA's card naming its project, and
        # narrowed to `app` it leaves out MAIN's own card of `lib`; a project of another
        # space that MAIN's cards name keeps MAIN's own card alone.
        self.assertEqual(
            {"MAIN:app", "MAIN:lib", "MAIN:none", "ALPHA:app"},
            self.names(self.listed("MAIN", other_spaces="true")),
        )
        self.assertEqual(
            {"MAIN:app", "ALPHA:app"},
            self.names(self.listed("MAIN", other_spaces="true", project_id="app")),
        )
        self.assertEqual(
            {"MAIN:lib"}, self.names(self.listed("MAIN", other_spaces="true", project_id="lib"))
        )

    def test_every_space_is_every_question_and_a_space_alone_its_own_cards(self) -> None:
        everywhere = self.listed(None)
        self.assertEqual(set(self.asked), self.names(everywhere))
        self.assertEqual(self.volumes()["counts"]["waiting_owner"]["count"], everywhere["total"])
        # Without the narrowing a space is read as a source: the questions on its own cards.
        self.assertEqual({"MAIN:app", "MAIN:lib", "MAIN:none"}, self.names(self.listed("MAIN")))
        self.assertEqual({"MAIN:app"}, self.names(self.listed("MAIN", project_id="app")))

    def test_a_card_of_another_space_is_that_spaces_to_open(self) -> None:
        answer = self.listed("MAIN", other_spaces="true")
        targets = {
            self.names({"items": [entry]}).pop(): entry["target"]["space_ref"]
            for entry in answer["items"]
        }
        own = {"data_scope_id": self.scope_id, "space_key": "MAIN"}
        self.assertEqual(own, targets["MAIN:none"])
        self.assertEqual(
            {"data_scope_id": self.scope_id, "space_key": "ALPHA"}, targets["ALPHA:app"]
        )
        # The source the read names is the space asked for, and its triage line is its own:
        # the stack of MAIN's own cards, whole, however the questions beside it are narrowed.
        self.assertEqual([own], [entry["space_ref"] for entry in answer["coverage"]])
        line = self.listed("MAIN")["triage_due"]
        self.assertEqual([(own, 1)], [(entry["space_ref"], entry["count"]) for entry in line])
        narrowed = self.listed("MAIN", other_spaces="true", project_id="app")
        for read in (answer, narrowed):
            self.assertEqual(line, read["triage_due"])

    def test_a_narrowing_that_cannot_be_read_is_refused(self) -> None:
        for narrowed in (
            {"other_spaces": "false"},
            {"other_spaces": "true", "reference": "MAIN-1"},
            {"project_id": ""},
        ):
            with (
                self.subTest(narrowed=narrowed),
                self.assertRaises(api.PlanningHttpError) as caught,
            ):
                self.listed("MAIN", **narrowed)
            self.assertEqual(400, caught.exception.status)


class StartHoldsTests(VolumesCase):
    """What waits for the owner's word to start, beside the questions.

    MAIN's goal `G` waits with its stage `S`. Two open tasks stand under them, one in each,
    beside one done and one cancelled. ALPHA's goal `A` waits with a task naming `app`,
    MAIN's project, so MAIN's board holds it. MAIN's goal `Free` waits for nothing, and
    ALPHA's `Begun` was started already.
    """

    def setUp(self) -> None:
        super().setUp()
        self.place("MAIN", "G", kind="goal", state="container")
        self.place("MAIN", "S", kind="stage", state="container", parent="G")
        self.place("MAIN", "ready", state="ready", parent="G")
        self.place("MAIN", "cut", state="cancelled", parent="G")
        self.place("MAIN", "work", state="dev", parent="S")
        self.place("MAIN", "done", state="done", parent="S")
        self.place("MAIN", "Free", kind="goal", state="container")
        self.place("ALPHA", "A", kind="goal", state="container")
        self.place("ALPHA", "app", state="ready", parent="A", projects=("app",))
        self.place("ALPHA", "Begun", kind="goal", state="container")
        self.hold("MAIN:S", 1)
        self.hold("MAIN:G", 2)
        self.hold("ALPHA:A", 3)
        self.hold("ALPHA:Begun", 4, status="expired")
        self.conn.commit()

    def hold(self, name: str, day: int, status: str = "pending") -> None:
        identity = self.question(name, f"2026-11-{day:02d}T09:00:00.000Z", status=status)
        self.conn.execute(
            "UPDATE work_item_requests SET fields_json = ? WHERE request_id = ?",
            (json.dumps([{"id": "start_on_word"}]), identity),
        )

    def read(self, space: str | None = None, **more: str) -> dict:
        parameters = {"scope_kind": "global", "status": "pending", **more}
        if space is not None:
            parameters |= {"scope_kind": "space", "data_scope_id": self.scope_id}
            parameters |= {"space_key": space}
        return interactions.request_list(
            PlanningRouting(self.conn, str(self.primary)),
            {key: [value] for key, value in parameters.items()},
        )

    def held(self, space: str | None = None, **more: str) -> list[str]:
        """The goals and stages listed, in order, each by the space of its target."""

        names = {
            (tree.key, reference): f"{tree.key}:{name}"
            for tree in self.trees.values()
            for name, reference in tree.refs.items()
        }
        return [
            names[row["target"]["space_ref"]["space_key"], row["target"]["reference"]]
            for row in self.read(space, **more)["start_holds"]
        ]

    def test_each_says_its_open_tasks_at_any_depth_and_the_one_over_it_that_waits_too(self) -> None:
        goal = self.trees["MAIN"].refs["G"]
        self.assertEqual(["MAIN:S", "MAIN:G", "ALPHA:A"], self.held())
        self.assertEqual(
            [
                ("stage", 1, goal, "2026-11-01T09:00:00.000Z"),
                ("goal", 2, None, "2026-11-02T09:00:00.000Z"),
                ("goal", 1, None, "2026-11-03T09:00:00.000Z"),
            ],
            [
                (row["kind"], row["open_tasks"], row["waits_on"], row["since"])
                for row in self.read()["start_holds"]
            ],
        )

    def test_none_of_them_is_a_question_or_in_a_number(self) -> None:
        for space in (None, "MAIN", "ALPHA"):
            with self.subTest(space=space):
                answer = self.read(space)
                self.assertTrue(answer["start_holds"])
                self.assertEqual(([], 0), (answer["items"], answer["total"]))
                self.assertEqual(0, answer["waiting"]["count"])
                self.assertEqual(0, self.volumes(space)["counts"]["waiting_owner"]["count"])

    def test_a_scope_keeps_them_as_it_keeps_the_questions(self) -> None:
        self.assertEqual(["MAIN:S", "MAIN:G"], self.held("MAIN"))
        self.assertEqual(["MAIN:S", "MAIN:G", "ALPHA:A"], self.held("MAIN", other_spaces="true"))
        self.assertEqual(["ALPHA:A"], self.held("MAIN", other_spaces="true", project_id="app"))
        self.assertEqual([], self.held("MAIN", other_spaces="true", project_id="lib"))
        # A filter of tasks keeps no goal, its question or its wait.
        self.assertEqual([], self.held(task_kind="task"))

    def test_only_the_read_of_what_waits_carries_them(self) -> None:
        self.assertEqual([], self.held(offset="1"))
        self.assertEqual([], self.held(status="answered"))
        self.assertEqual([], self.held("MAIN", reference=self.trees["MAIN"].refs["G"]))

    def test_more_of_them_cost_no_more_statements(self) -> None:
        def statements() -> int:
            seen: list[str] = []
            self.conn.set_trace_callback(seen.append)
            try:
                self.read()
            finally:
                self.conn.set_trace_callback(None)
            return len(seen)

        self.read()
        few = statements()
        for index in range(12):
            self.place("MAIN", f"More {index}", kind="stage", state="container", parent="G")
            self.place("MAIN", f"task {index}", state="ready", parent=f"More {index}")
            self.hold(f"MAIN:More {index}", 5 + index)
        self.conn.commit()
        self.assertEqual(15, len(self.held()))
        self.assertEqual(few, statements())


#: The cards of the filter's case: their kind and labels, and the projects they name.
CARDS = {
    "MAIN:t": ("task", ("ui", "api"), ()),
    "MAIN:b": ("bug", ("ui",), ()),
    "MAIN:c": ("bug", (), ()),
    "MAIN:G": ("goal", ("ui",), ()),
    "ALPHA:x": ("bug", ("ui",), ("app",)),
    "ALPHA:y": ("task", ("ui",), ()),
}


class TaskFilterQuestionsTests(VolumesCase):
    """A question waits on each card of `CARDS`: tasks that match a filter and tasks that do
    not, a goal labelled as a matching task is, and ALPHA's cards, one of which MAIN's board
    holds by naming its project. Under the Volumes page's kind and label the window reads
    the page's filter too; each expected set is chosen here from `CARDS` by the filter's
    rule, never taken from the read under test."""

    def setUp(self) -> None:
        super().setUp()
        self.asked: dict[str, str] = {}
        for day, (name, (kind, labels, projects)) in enumerate(CARDS.items(), start=1):
            space, _, short = name.partition(":")
            self.place(space, short, kind=kind, projects=projects)
            self.conn.execute(
                "UPDATE work_items SET labels = ? WHERE work_item_id = ?",
                (json.dumps(labels), *self.ids(name)),
            )
            self.asked[name] = self.question(name, f"2026-11-0{day}T09:00:00.000Z")
        self.conn.commit()

    def listed(self, space: str | None, *, board: bool = True, **narrowed: str | list[str]) -> dict:
        """The window's read, of every space or of one as its board holds it (`board`)."""

        routing = PlanningRouting(self.conn, str(self.primary))
        parameters: dict[str, str | list[str]] = {"scope_kind": "global", "status": "pending"}
        if space is not None:
            parameters |= {"scope_kind": "space", "data_scope_id": self.scope_id}
            parameters |= {"space_key": space}
            if board:
                parameters["other_spaces"] = "true"
        parameters |= narrowed
        return interactions.request_list(
            routing,
            {
                key: value if isinstance(value, list) else [value]
                for key, value in parameters.items()
            },
        )

    def names(self, answer: dict) -> set[str]:
        by_id = {identity: name for name, identity in self.asked.items()}
        return {by_id[entry["request"]["request_id"]] for entry in answer["items"]}

    def expected(self, space: str | None, kinds: list[str], labels: list[str]) -> set[str]:
        held = self.board_set(space)
        return {
            name
            for name, (kind, carried, _projects) in CARDS.items()
            if self.ids(name) <= held
            and kind in (kinds or ("task", "bug", "improvement"))
            and set(labels) <= set(carried)
        }

    def test_the_window_lists_the_questions_the_filtered_number_counts(self) -> None:
        for kinds, labels in (
            (["bug"], []),
            ([], ["ui"]),
            (["bug"], ["ui"]),
            (["bug", "task"], ["ui", "api"]),
        ):
            for space in ("MAIN", None):
                with self.subTest(space=space, kinds=kinds, labels=labels):
                    answer = self.listed(space, task_kind=kinds, task_label=labels)
                    read = self.volumes(space, kind=kinds, label=labels)
                    self.assertEqual(self.expected(space, kinds, labels), self.names(answer))
                    self.assertEqual(read["counts"]["waiting_owner"]["count"], answer["total"])
        # The case is what it says: the goal carries `ui` and is never kept, a task without
        # the label is left out, and MAIN's board holds ALPHA's bug naming its project.
        self.assertEqual(
            {"MAIN:t", "MAIN:b", "ALPHA:x"}, self.names(self.listed("MAIN", task_label="ui"))
        )
        self.assertEqual(
            {"MAIN:b", "MAIN:c", "ALPHA:x"}, self.names(self.listed("MAIN", task_kind="bug"))
        )

    def test_a_label_no_card_carries_keeps_nothing(self) -> None:
        self.assertEqual(set(), self.names(self.listed("MAIN", task_label="absent")))
        self.assertEqual(set(), self.names(self.listed(None, task_label="absent")))

    def test_a_space_read_as_a_source_keeps_its_own_cards_under_the_filter(self) -> None:
        self.assertEqual(
            {"MAIN:b", "MAIN:c"}, self.names(self.listed("MAIN", board=False, task_kind="bug"))
        )

    def test_a_filter_that_cannot_be_read_is_refused(self) -> None:
        for space, narrowed in (
            ("MAIN", {"task_kind": "goal"}),
            ("MAIN", {"task_label": ""}),
            ("MAIN", {"task_kind": "bug", "reference": "MAIN-1"}),
            (None, {"task_kind": "epic"}),
        ):
            with (
                self.subTest(space=space, narrowed=narrowed),
                self.assertRaises(api.PlanningHttpError) as caught,
            ):
                self.listed(space, board=False, **narrowed)
            self.assertEqual(400, caught.exception.status)


#: The cards of the attached case, each with a question waiting on it: its kind and labels.
SIDE_CARDS = {
    "MAIN:b": ("bug", ["ui"]),
    "BETA:b": ("bug", ["ui"]),
    "BETA:t": ("task", ["api"]),
}


class AttachedStoreQuestionsTests(VolumesCase):
    """MAIN is a space of the primary store and BETA one of a store attached beside it; a
    question waits on each card of `SIDE_CARDS`, every card in triage, BETA's asked first.
    «Waiting for me» at the top of Volumes opens the questions section at the top, under the
    page's kind and label or with none: the section lists what the number counts, and every
    number at the top counts both stores. Each expected count is chosen here from
    `SIDE_CARDS`, never taken from a read under test."""

    def setUp(self) -> None:
        super().setUp()
        main = self.place("MAIN", "b", kind="bug")
        self.label(self.conn, main, SIDE_CARDS["MAIN:b"][1])
        self.question("MAIN:b", "2026-11-03T09:00:00.000Z")
        self.conn.commit()
        self.side = self.root / "side.sqlite3"
        with mock.patch.dict(os.environ, {"VALKAMA_DB": str(self.side)}):
            other = store.connect()
        try:
            self.side_scope = str(read_store_metadata(other)["data_scope_id"])
            beta = Tree(other, "BETA")
            for day, short in enumerate(("b", "t"), start=1):
                kind, labels = SIDE_CARDS[f"BETA:{short}"]
                identity = beta.add(short, kind=kind)
                self.label(other, identity, labels)
                other.execute(
                    "INSERT INTO work_item_requests(request_id, work_item_id, kind, prompt,"
                    " fields_json, status, author, created_at)"
                    " VALUES (?, ?, 'question', 'Which way?', '[]', 'pending', 'asking-agent', ?)",
                    (f"side-{day}", identity, f"2026-11-0{day}T09:00:00.000Z"),
                )
            other.commit()
        finally:
            other.close()

    def attach(self) -> None:
        scopes.attach(str(self.primary), "side", str(self.side))

    @staticmethod
    def label(conn: sqlite3.Connection, identity: str, labels: list[str]) -> None:
        conn.execute(
            "UPDATE work_items SET labels = ? WHERE work_item_id = ?",
            (json.dumps(labels), identity),
        )

    def listed(self, **narrowed: list[str]) -> dict:
        """The window's read at the top, as the page opens it under its kind and label."""

        routing = PlanningRouting(self.conn, str(self.primary))
        kept = {name: values for name, values in narrowed.items() if values}
        parameters = {"scope_kind": ["global"], "status": ["pending"], **kept}
        return interactions.request_list(routing, parameters)

    @staticmethod
    def expected(kinds: list[str], labels: list[str], *, attached: bool = True) -> int:
        return sum(
            1
            for name, (kind, carried) in SIDE_CARDS.items()
            if (attached or name.startswith("MAIN:"))
            and (not kinds or kind in kinds)
            and set(labels) <= set(carried)
        )

    def triage_tasks(self, read: dict) -> int:
        (triage,) = [row for row in read["categories"] if row["category"] == "triage"]
        return int(triage["tasks"])

    def test_every_number_at_the_top_counts_the_attached_store_too(self) -> None:
        self.attach()
        # The case is what it says: the attached store holds open questions of its own.
        with closing(sqlite3.connect(self.side)) as side:
            waiting = side.execute(
                "SELECT COUNT(*) FROM work_item_requests WHERE status = 'pending'"
            ).fetchone()[0]
        self.assertEqual(2, waiting)
        for kinds, labels in (([], []), (["bug"], []), ([], ["ui"]), ([], ["api"])):
            with self.subTest(kinds=kinds, labels=labels):
                answer = self.listed(task_kind=kinds, task_label=labels)
                counts = self.volumes(kind=kinds, label=labels)["counts"]
                self.assertEqual(self.expected(kinds, labels), answer["total"])
                self.assertEqual(answer["total"], counts["waiting_owner"]["count"])
                self.assertEqual(self.expected(kinds, labels), self.triage_tasks(counts))
        # The question asked first is the attached store's, and it is said by its card.
        oldest = self.volumes()["counts"]["waiting_owner"]["oldest"]
        self.assertEqual(("side-1", "BETA-1"), (oldest["request_id"], oldest["reference"]))

    def test_a_space_counts_its_own_store_alone(self) -> None:
        self.attach()
        counts = self.volumes("MAIN")["counts"]
        self.assertEqual(1, counts["waiting_owner"]["count"])
        self.assertEqual(1, self.triage_tasks(counts))
        # A label only the attached store carries is no label of MAIN's store.
        self.assertEqual(
            "no work item carries label api",
            self.refused(
                {
                    **PERIOD,
                    "scope_kind": "space",
                    "data_scope_id": self.scope_id,
                    "space_key": "MAIN",
                    "label": "api",
                }
            ),
        )

    def test_without_an_attached_store_the_top_counts_the_primary_alone(self) -> None:
        for kinds, labels in (([], []), (["bug"], []), ([], ["ui"])):
            with self.subTest(kinds=kinds, labels=labels):
                answer = self.listed(task_kind=kinds, task_label=labels)
                counts = self.volumes(kind=kinds, label=labels)["counts"]
                expected = self.expected(kinds, labels, attached=False)
                self.assertEqual(expected, answer["total"])
                self.assertEqual(expected, counts["waiting_owner"]["count"])
                self.assertEqual(expected, self.triage_tasks(counts))

    # -- what the top covers -----------------------------------------------------

    def bind_beta(self) -> None:
        """Bind a project to BETA in the attached store, beside the case's own bindings: a store
        that does not open names no identity, and the binding is what names its space."""

        entries = []
        for project, space_ref in (
            ("app", {"data_scope_id": self.scope_id, "space_key": "MAIN"}),
            ("lib", {"data_scope_id": self.scope_id, "space_key": "ALPHA"}),
            ("beta", {"data_scope_id": self.side_scope, "space_key": "BETA"}),
        ):
            entry = project_entry(project, self.root / project)
            entry["planning_binding"] = {**planning_space_entity(space_ref), "default": True}
            entries.append(entry)
        registry = self.root / "local" / "Valkama" / "projects.json"
        registry.write_bytes(registry_bytes(entries))

    def sources(self, answer: dict) -> list[tuple[str, str, str, str | None]]:
        """Each source a coverage names: whose store, the space, whether read and why not."""

        stores = {self.scope_id: "primary", self.side_scope: "attached"}
        return [
            (
                stores[entry["space_ref"]["data_scope_id"]],
                entry["space_ref"]["space_key"],
                entry["status"],
                entry["reason"],
            )
            for entry in answer["coverage"]
        ]

    def test_a_store_that_does_not_open_is_named_as_the_questions_window_names_it(self) -> None:
        self.attach()
        self.bind_beta()
        self.side.rename(self.root / "gone.sqlite3")
        read = self.volumes()
        # The primary store's spaces by key, then the space the registry binds in the store
        # that did not open, with the code the window gives it.
        expected = [
            ("primary", "ALPHA", "searched", None),
            ("primary", "MAIN", "searched", None),
            ("attached", "BETA", "unavailable", "store_unreadable"),
        ]
        self.assertEqual(expected, self.sources(read))
        self.assertEqual(self.listed()["coverage"], read["coverage"])
        # The numbers count what was read, as the window lists it: MAIN's question alone.
        self.assertEqual(1, read["counts"]["waiting_owner"]["count"])
        self.assertFalse(read["attached_work"])

    def test_every_source_read_is_named_as_read(self) -> None:
        self.attach()
        self.bind_beta()
        read = self.volumes()
        self.assertEqual(
            [
                ("primary", "ALPHA", "searched", None),
                ("primary", "MAIN", "searched", None),
                ("attached", "BETA", "searched", None),
            ],
            self.sources(read),
        )
        self.assertEqual(self.listed()["coverage"], read["coverage"])

    def test_a_store_without_questions_is_named_as_the_window_names_it(self) -> None:
        self.attach()
        self.bind_beta()
        with closing(sqlite3.connect(self.side)) as side:
            side.execute("DROP TABLE work_item_requests")
            side.commit()
        read = self.volumes()
        self.assertEqual(
            ("attached", "BETA", "unavailable", "requests_unavailable"), self.sources(read)[-1]
        )
        self.assertEqual(self.listed()["coverage"], read["coverage"])

    def test_the_top_says_an_attached_store_holds_work_the_sections_do_not_read(self) -> None:
        self.assertFalse(self.volumes()["attached_work"])
        self.attach()
        self.assertTrue(self.volumes()["attached_work"])
        # A space's read is of its own store, the sections with it: nothing to say.
        self.assertFalse(self.volumes("MAIN")["attached_work"])

    def test_an_attached_store_with_no_work_says_nothing(self) -> None:
        with closing(sqlite3.connect(self.side)) as side:
            side.execute("DELETE FROM work_item_requests")
            side.execute("DELETE FROM work_items")
            side.commit()
        self.attach()
        read = self.volumes()
        # The case is what it says: the store is read, and it holds nothing.
        self.assertIn(("attached", "BETA", "searched", None), self.sources(read))
        self.assertFalse(read["attached_work"])

    def test_a_space_read_names_the_one_space_it_read(self) -> None:
        self.attach()
        read = self.volumes("MAIN")
        self.assertEqual([("primary", "MAIN", "searched", None)], self.sources(read))


if __name__ == "__main__":
    unittest.main()
