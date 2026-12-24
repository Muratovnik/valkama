"""A chain of work, read through the HTTP boundary the web view and the MCP tool share.

The fixture is the shape that made a chain necessary: an epic whose children
are all planned work, items discovered from those children that landed under
another epic or under none, and one of them an epic of its own whose children
belong to the chain too. Around it sit the links that must not widen the
boundary -- relates-to, duplicates, blocks, a discovered-from pointing upstream,
and one from another space -- so a walk that follows any of them is caught.

Expected values come from the chain definition, worked by hand for this fixture,
not from the implementation.
"""

from __future__ import annotations

import os
import tempfile
import unittest
from datetime import UTC, date, datetime
from unittest import mock

from server import mcp_surface, store
from server.planning import api as planning_api
from server.planning import chain, service, usage
from tests.planning_fixtures import standing_in
from tests.planning_tree import Tree

CHAIN_PATH = "/api/planning/work-item/chain"


def at(day: str) -> datetime:
    return datetime.fromisoformat(f"{day}T12:00:00+00:00").astimezone(UTC)


class ChainFixture(unittest.TestCase):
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
        service.create_planning_space(self.conn, name="Quality", key="QA")
        service.create_planning_space(self.conn, name="Other", key="OTH")
        self.today("2026-10-31")
        self.ids: dict[str, str] = {}
        self.refs: dict[str, str] = {}

        def make(name: str, *, state: str | None = None, **fields: object) -> None:
            space = str(fields.pop("space", "QA"))
            item = standing_in(self.conn, state, space=space, title=name, **fields)
            self.ids[name] = str(item["work_item_id"])
            self.refs[name] = str(item["reference"])

        def link(source: str, target: str, kind: str) -> None:
            service.link_work_items(self.conn, self.refs[source], self.refs[target], kind)

        make("R", kind="goal")
        make("C1", parent="QA-1")
        make("C2", parent="QA-1")
        make("C3", parent="QA-1")
        # Accepted, so it is the member the queue gives once its blocker is done.
        make("D0", state="ready")
        make("D1", state="review")
        make("E", kind="goal")
        make("E1", parent=self.refs["E"])
        make("E2", state="ready", parent=self.refs["E"])
        make("O", kind="goal")
        make("F", parent=self.refs["O"])
        make("O2", parent=self.refs["O"])
        make("D2", state="cancelled")
        make("Up")
        make("Rel")
        make("Dup")
        make("Blk")
        make("Z", space="OTH")

        # What grew out of the epic.
        link("D0", "R", "discovered-from")
        link("D1", "C1", "discovered-from")
        link("E", "C2", "discovered-from")
        link("F", "D1", "discovered-from")
        link("D2", "E1", "discovered-from")
        # Links that describe the chain without extending it.
        link("C3", "E2", "blocks")
        link("C1", "D0", "blocks")
        link("C2", "D0", "relates-to")
        # Links that must not pull anything in.
        link("C2", "Up", "discovered-from")
        link("Rel", "C2", "relates-to")
        link("Dup", "C1", "duplicates")
        link("C3", "Blk", "blocks")
        link("Z", "C1", "discovered-from")

        # The claim starts C3: it moves it to Dev with its one transition.
        service.claim_work_item(self.conn, self.refs["C3"], author="one")
        for name in ("C1", "E1"):
            service.set_summary(self.conn, self.refs[name], {"done": "d", "next": "n"})
        # C1 is taken and closed; E1 is closed as work asked for, never taken.
        service.claim_work_item(self.conn, self.refs["C1"], author="two")
        service.transition_work_item(
            self.conn, self.refs["C1"], "done", force=True, acceptance="assignment"
        )
        service.transition_work_item(
            self.conn, self.refs["E1"], "done", force=True, acceptance="assignment"
        )
        service.transition_work_item(
            self.conn, self.refs["F"], "done", force=True, acceptance="assignment"
        )

        # Controlled clocks: when each item was created, its history's `created` with it,
        # when each transition happened, and the one terminal item that has no transition
        # at all, which closed when it was created.
        for name, day in {
            "C1": "2026-10-10",
            "C2": "2026-10-10",
            "C3": "2026-10-10",
            "D0": "2026-10-20",
            "D1": "2026-10-20",
            "E": "2026-10-26",
            "E1": "2026-10-26",
            "E2": "2026-10-27",
            "F": "2026-10-28",
            "D2": "2026-10-30",
        }.items():
            self.conn.execute(
                "UPDATE work_items SET created_at = ?, updated_at = ? WHERE work_item_id = ?",
                (f"{day}T08:00:00Z", f"{day}T09:30:00Z", self.ids[name]),
            )
            self.conn.execute(
                "UPDATE work_item_events SET created_at = ?"
                " WHERE work_item_id = ? AND action = 'created'",
                (f"{day}T08:00:00Z", self.ids[name]),
            )
        for name, stamps in {
            "C3": ["2026-10-12T10:00:00Z"],
            "C1": ["2026-10-15T10:00:00Z", "2026-10-20T10:00:00Z"],
            "E1": ["2026-10-29T10:00:00Z"],
            "F": ["2026-10-31T07:00:00Z"],
        }.items():
            events = [
                row[0]
                for row in self.conn.execute(
                    "SELECT id FROM work_item_events WHERE work_item_id = ?"
                    " AND action = 'transitioned' ORDER BY id",
                    (self.ids[name],),
                )
            ]
            self.assertEqual(len(stamps), len(events), name)
            for event, stamp in zip(events, stamps, strict=True):
                self.conn.execute(
                    "UPDATE work_item_events SET created_at = ? WHERE id = ?", (stamp, event)
                )
        self.conn.commit()

    def today(self, day: str) -> None:
        patch = mock.patch.object(chain, "utc_now", return_value=at(day))
        patch.start()
        self.addCleanup(patch.stop)

    def read(self, **parameters: str) -> dict:
        answer = planning_api.handle_get(
            self.conn, CHAIN_PATH, {name: [value] for name, value in parameters.items()}
        )
        assert answer is not None
        self.assertEqual(200, answer[0])
        return answer[1]["chain"]

    def refusal(self, **parameters: str) -> tuple[int, str, str]:
        try:
            planning_api.handle_get(
                self.conn, CHAIN_PATH, {name: [value] for name, value in parameters.items()}
            )
        except Exception as error:  # noqa: BLE001 -- the mapping is what is under test
            status, body = planning_api.error_response(error)
            return status, body["error"]["code"], body["error"]["message"]
        raise AssertionError("the chain read did not refuse")

    def names(self, references: list[str | None]) -> list[str | None]:
        by_reference = {reference: name for name, reference in self.refs.items()}
        return [
            by_reference[reference] if reference is not None else None for reference in references
        ]


class ChainBoundaryTests(ChainFixture):
    MEMBERS = ("C1", "C2", "C3", "D0", "D1", "E", "E1", "E2", "F", "D2")

    def test_usage_keeps_the_scope_and_work_order_after_a_child_joins(self) -> None:
        root = self.refs["R"]
        for added in (False, True):
            if added:
                service.create_work_item(
                    self.conn, space="QA", title="New", parent=root, priority="urgent"
                )
            for scope in ("tree", "chain"):
                with self.subTest(added=added, scope=scope):
                    members = self.read(id=root, scope=scope)["members"]
                    self.assertEqual(
                        (3 if scope == "tree" else len(self.MEMBERS)) + added, len(members)
                    )
                    lines = usage.for_item(self.conn, root, scope)["by_item"]
                    self.assertEqual(
                        [root, *(member["reference"] for member in members)],
                        [line["reference"] for line in lines],
                    )

    def test_the_chain_follows_discovery_and_children_downward_only(self) -> None:
        found = self.read(id=self.refs["R"])
        self.assertEqual("chain", found["scope"])
        # Who belongs; the order they come in is the order of work (ChainOrderTests).
        self.assertEqual(
            sorted(self.MEMBERS), sorted(self.names([m["reference"] for m in found["members"]]))
        )
        excluded = {"R", "O", "O2", "Up", "Rel", "Dup", "Blk", "Z"}
        self.assertFalse(excluded & set(self.names([m["reference"] for m in found["members"]])))

    def test_the_tree_scope_is_everything_under_the_root(self) -> None:
        found = self.read(id=self.refs["R"], scope="tree")
        self.assertEqual("tree", found["scope"])
        self.assertEqual(
            ["C1", "C2", "C3"], sorted(self.names([m["reference"] for m in found["members"]]))
        )
        self.assertEqual(
            (3, 1, 2, 0), (found["total"], found["closed"], found["open"], found["workable"])
        )
        self.assertEqual(
            [("R", 3, 2)],
            [
                (self.names([o["parent_reference"]])[0], o["count"], o["open"])
                for o in found["origins"]
            ],
        )

    def test_the_root_is_named_by_reference_or_by_id_and_is_never_a_member(self) -> None:
        by_reference = self.read(id=self.refs["R"])
        by_id = self.read(id=self.ids["R"])
        self.assertEqual(by_reference, by_id)
        self.assertEqual(
            {
                "work_item_id": self.ids["R"],
                "reference": self.refs["R"],
                "title": "R",
                "kind": "goal",
                "has_children": True,
                "totals": {"chain": 10, "tree": 3},
                "above": [],
            },
            by_reference["root"],
        )

    def test_the_root_names_the_goal_and_stages_over_it_from_the_goal_down(self) -> None:
        stage = service.create_work_item(
            self.conn, space="QA", title="S", kind="stage", parent=self.refs["E"]
        )
        leaf = service.create_work_item(
            self.conn, space="QA", title="L", parent=str(stage["reference"])
        )
        above = self.read(id=str(leaf["reference"]))["root"]["above"]
        self.assertEqual(
            [(self.refs["E"], "E", "goal", True), (stage["reference"], "S", "stage", True)],
            [(one["reference"], one["title"], one["kind"], one["open"]) for one in above],
        )
        # What stands over an item does not depend on the scope its chain is read in.
        tree = self.read(id=str(leaf["reference"]), scope="tree")
        self.assertEqual(above, tree["root"]["above"])
        # An accepted open goal shows no state, and says what it derives instead.
        for one in above:
            self.assertNotEqual(one["state"] is None, one["container_state"] is None)

    def test_the_root_says_what_each_scope_holds_whichever_is_asked(self) -> None:
        # R grew past its three children; O's children grew nothing; D1 has no children
        # and one item discovered from it; E's chain adds D2, found from its child E1.
        expected = {
            "R": {"chain": 10, "tree": 3},
            "O": {"chain": 2, "tree": 2},
            "D1": {"chain": 1, "tree": 0},
            "E": {"chain": 3, "tree": 2},
        }
        for name, totals in expected.items():
            for scope in ("chain", "tree"):
                with self.subTest(root=name, scope=scope):
                    found = self.read(id=self.refs[name], scope=scope)
                    self.assertEqual(totals, found["root"]["totals"])
                    self.assertEqual(totals[scope], found["total"])

    def test_a_root_without_children_still_has_what_was_discovered_from_it(self) -> None:
        found = self.read(id=self.refs["D1"])
        self.assertEqual(["F"], self.names([m["reference"] for m in found["members"]]))
        self.assertFalse(found["root"]["has_children"])
        self.assertEqual(0, self.read(id=self.refs["D1"], scope="tree")["total"])

    def test_counts_and_categories(self) -> None:
        found = self.read(id=self.refs["R"])
        self.assertEqual(
            (10, 4, 6, 1), (found["total"], found["closed"], found["open"], found["workable"])
        )
        self.assertEqual(
            {"active": 1, "triage": 2, "cancelled": 1, "completed": 3, "ready": 2, "review": 1},
            found["by_category"],
        )

    def test_origins_put_the_roots_children_first_then_the_largest_group(self) -> None:
        found = self.read(id=self.refs["R"])
        self.assertEqual(
            [("R", "R", 3, 2), (None, None, 4, 3), ("E", "E", 2, 1), ("O", "O", 1, 0)],
            [
                (
                    self.names([origin["parent_reference"]])[0],
                    origin["parent_title"],
                    origin["count"],
                    origin["open"],
                )
                for origin in found["origins"]
            ],
        )

    def test_each_member_says_where_it_stands(self) -> None:
        members = {
            self.names([m["reference"]])[0]: m for m in self.read(id=self.refs["R"])["members"]
        }
        self.assertEqual(
            {
                "C1": "2026-10-20T10:00:00Z",  # the newest of its two transitions
                "E1": "2026-10-29T10:00:00Z",
                "F": "2026-10-31T07:00:00Z",
                "D2": "2026-10-30T08:00:00Z",  # no transition: when it was created
            },
            {name: m["closed_at"] for name, m in members.items() if m["closed_at"] is not None},
        )
        # Open with a transition behind it is still open.
        self.assertIsNone(members["C3"]["closed_at"])
        self.assertEqual("2026-10-10T08:00:00Z", members["C3"]["created_at"])
        # Ready: unheld, uncontained, not started, and nothing unfinished blocks
        # it. D0's only blocker is finished; E is a container; E2 waits on C3.
        # C2 waits in triage under a goal in triage: the queue does not give it.
        self.assertEqual({"D0"}, {name for name, m in members.items() if m["workable"]})
        self.assertEqual(
            ("one", "unconfirmed"), (members["C3"]["claim_ref"], members["C3"]["claim_state"])
        )
        self.assertEqual(("", None), (members["C2"]["claim_ref"], members["C2"]["claim_state"]))
        self.assertEqual(
            {"C1": "R", "C2": "R", "C3": "R", "E1": "E", "E2": "E", "F": "O"},
            {
                name: self.names([m["parent_reference"]])[0]
                for name, m in members.items()
                if m["parent_reference"] is not None
            },
        )
        self.assertEqual(
            {"key": "dev", "name": "Dev", "category": "active", "is_terminal": False},
            members["C3"]["state"],
        )

    def test_readiness_is_the_one_the_item_record_reports(self) -> None:
        for member in self.read(id=self.refs["R"])["members"]:
            with self.subTest(member=member["reference"]):
                item = service.get_work_item(self.conn, member["reference"])
                self.assertEqual(item["workable"], member["workable"])

    def test_edges_are_the_blocks_and_discovery_links_inside_the_chain(self) -> None:
        found = self.read(id=self.refs["R"])
        by_id = {identity: name for name, identity in self.ids.items()}
        self.assertEqual(
            {
                ("D0", "R", "discovered-from"),
                ("D1", "C1", "discovered-from"),
                ("E", "C2", "discovered-from"),
                ("F", "D1", "discovered-from"),
                ("D2", "E1", "discovered-from"),
                ("C3", "E2", "blocks"),
                ("C1", "D0", "blocks"),
            },
            {(by_id[e["from"]], by_id[e["to"]], e["kind"]) for e in found["edges"]},
        )
        self.assertEqual(len(found["edges"]), 7)
        # Each names its source, as a space view's link does.
        for edge in found["edges"]:
            with self.subTest(source=by_id[edge["from"]]):
                self.assertEqual(self.refs[by_id[edge["from"]]], edge["reference"])
                self.assertIsNone(edge["state_unavailable"])

    def test_the_series_is_cumulative_over_the_days_a_task_changed(self) -> None:
        # E, a goal among the members, is counted on no day.
        self.assertEqual(
            [
                {"day": "2026-10-10", "created": 3, "closed": 0, "total": 3, "closed_total": 0},
                {"day": "2026-10-20", "created": 2, "closed": 1, "total": 5, "closed_total": 1},
                {"day": "2026-10-26", "created": 1, "closed": 0, "total": 6, "closed_total": 1},
                {"day": "2026-10-27", "created": 1, "closed": 0, "total": 7, "closed_total": 1},
                {"day": "2026-10-28", "created": 1, "closed": 0, "total": 8, "closed_total": 1},
                {"day": "2026-10-29", "created": 0, "closed": 1, "total": 8, "closed_total": 2},
                {"day": "2026-10-30", "created": 1, "closed": 1, "total": 9, "closed_total": 3},
                {"day": "2026-10-31", "created": 0, "closed": 1, "total": 9, "closed_total": 4},
            ],
            self.read(id=self.refs["R"])["series"],
        )

    def test_recent_reads_the_last_seven_days_and_names_the_trend(self) -> None:
        for today, created, closed, trend in (
            # 10-25..10-31: E1, E2, F, D2 created, E a goal; E1, D2, F closed.
            ("2026-10-31", 4, 3, "growing"),
            # 10-28..11-03: F, D2 created; E1, D2, F closed.
            ("2026-11-03", 2, 3, "converging"),
            # 10-27..11-02: E2, F, D2 created and E1, D2, F closed.
            ("2026-11-02", 3, 3, "steady"),
            # Nothing at all in the window is steady too.
            ("2026-11-20", 0, 0, "steady"),
        ):
            with self.subTest(today=today):
                self.today(today)
                self.assertEqual(
                    {"days": 7, "created": created, "closed": closed, "trend": trend},
                    self.read(id=self.refs["R"])["recent"],
                )

    def test_the_answer_has_exactly_the_published_shape(self) -> None:
        found = self.read(id=self.refs["R"])
        self.assertEqual(
            {
                "root",
                "scope",
                "total",
                "closed",
                "open",
                "workable",
                "by_category",
                "by_container_state",
                "by_project",
                "origins",
                "series",
                "recent",
                "members",
                "edges",
            },
            set(found),
        )
        self.assertEqual(
            {"parent_reference", "parent_title", "count", "open"}, set(found["origins"][0])
        )
        # No member task names a project here, so they all stand in the row of none.
        self.assertEqual(
            [{"project_id": None, "display_name": None, "count": 9}], found["by_project"]
        )
        self.assertEqual(
            {"day", "created", "closed", "total", "closed_total"}, set(found["series"][0])
        )
        for edge in found["edges"]:
            self.assertEqual(
                {
                    "from",
                    "to",
                    "kind",
                    "reference",
                    "state_name",
                    "state_category",
                    "is_terminal",
                    "state_unavailable",
                    "container_state",
                },
                set(edge),
            )
        self.assertEqual(
            {
                "work_item_id",
                "reference",
                "title",
                "kind",
                "state",
                "open",
                "container_state",
                "claim_ref",
                "claim_state",
                "parent_reference",
                "created_at",
                "closed_at",
                "workable",
                "queue_order",
            },
            set(found["members"][0]),
        )
        answer = planning_api.handle_get(self.conn, CHAIN_PATH, {"id": [self.refs["R"]]})
        assert answer is not None
        self.assertEqual({"interface_version", "chain"}, set(answer[1]))

    def test_a_bad_scope_an_unknown_item_and_no_item_are_refused(self) -> None:
        self.assertEqual(
            (400, "invalid_request", "scope must be chain or tree"),
            self.refusal(id=self.refs["R"], scope="relates"),
        )
        self.assertEqual(
            (400, "invalid_request", "scope must be chain or tree"),
            self.refusal(id=self.refs["R"], scope="Chain"),
        )
        # A blank parameter is an absent one on every read here, so it is the default.
        self.assertEqual("chain", self.read(id=self.refs["R"], scope="")["scope"])
        # A well-formed id that names nothing is not an invalid request: it has its own code.
        self.assertEqual((404, "not_found", "no work item QA-999"), self.refusal(id="QA-999"))
        self.assertEqual((400, "invalid_request", "id is required"), self.refusal())

    def test_the_list_read_keeps_only_one_items_children(self) -> None:
        answer = planning_api.handle_get(
            self.conn, "/api/planning/work-items", {"parent": [self.refs["E"]]}
        )
        assert answer is not None
        self.assertEqual(
            ["E1", "E2"],
            sorted(self.names([item["reference"] for item in answer[1]["work_items"]])),
        )
        answer = planning_api.handle_get(
            self.conn,
            "/api/planning/work-items",
            {"parent": [self.ids["R"]], "category": ["active"]},
        )
        assert answer is not None
        self.assertEqual(["C3"], self.names([i["reference"] for i in answer[1]["work_items"]]))


class ChainBlockerSourceTests(ChainFixture):
    """A member waits on its blocker wherever that blocker lives, and the chain says so.

    The chain used to answer an edge only when both ends were in it, so a member
    blocked from outside -- from another space, or from its own space but not the
    chain -- had nothing to say what it waited on, while its readiness counted
    the block. Expected values follow the link contract a space view keeps: a
    `blocks` link names its source's reference and state, unknown when the store
    cannot resolve it, never open.
    """

    def blockers_of(self, target: str) -> list[tuple]:
        found = self.read(id=self.refs["R"])
        return [
            (
                edge["reference"],
                edge["state_name"],
                edge["state_category"],
                edge["is_terminal"],
                edge["state_unavailable"],
            )
            for edge in found["edges"]
            if edge["to"] == self.ids[target]
            and edge["kind"] == "blocks"
            # The fixture's own block from inside the chain is covered above.
            and edge["from"] != self.ids["C1"]
        ]

    def ready(self, name: str) -> bool:
        (member,) = [
            member
            for member in self.read(id=self.refs["R"])["members"]
            if member["reference"] == self.refs[name]
        ]
        # Readiness and the edges must tell one story: the item record is the oracle.
        self.assertEqual(
            service.get_work_item(self.conn, self.refs[name])["workable"], member["workable"]
        )
        return bool(member["workable"])

    def edge_kinds(self) -> set[tuple[str, str, str]]:
        by_id = {identity: name for name, identity in self.ids.items()}
        return {
            (by_id[edge["from"]], by_id[edge["to"]], edge["kind"])
            for edge in self.read(id=self.refs["R"])["edges"]
        }

    def test_chain_keeps_two_independent_blocks_and_all_queue_reasons(self) -> None:
        for name in ("Z", "Blk"):
            service.link_work_items(self.conn, self.refs[name], self.refs["D0"], "blocks")
        result = self.read(id=self.refs["R"], member_reasons="true")
        task = next(m for m in result["members"] if m["reference"] == self.refs["D0"])
        expected = service.get_work_item(self.conn, self.refs["D0"])["withheld"]
        self.assertEqual(expected, task["withheld"])
        self.assertIn("waits", task["withheld"])
        self.assertEqual(
            {self.refs["Z"], self.refs["Blk"]},
            {
                edge["reference"]
                for edge in result["edges"]
                if edge["to"] == self.ids["D0"]
                and edge["kind"] == "blocks"
                and edge["is_terminal"] is False
            },
        )

    def test_a_member_blocked_from_another_space_names_its_blocker_open_or_finished(self) -> None:
        service.link_work_items(self.conn, self.refs["Z"], self.refs["D0"], "blocks")
        self.assertEqual("OTH-1", self.refs["Z"])
        blocker = next(
            edge
            for edge in self.read(id=self.refs["R"], blocker_titles="true")["edges"]
            if edge["reference"] == "OTH-1" and edge["kind"] == "blocks"
        )
        self.assertEqual(service.get_work_item(self.conn, "OTH-1")["title"], blocker["title"])
        self.assertEqual([("OTH-1", "Triage", "triage", False, None)], self.blockers_of("D0"))
        self.assertFalse(self.ready("D0"))
        # Its discovery link into the chain still does not widen it.
        self.assertNotIn(("Z", "C1", "discovered-from"), self.edge_kinds())

        service.set_summary(self.conn, self.refs["Z"], {"done": "d", "next": "n"})
        service.transition_work_item(
            self.conn, self.refs["Z"], "done", force=True, acceptance="assignment"
        )
        self.assertEqual([("OTH-1", "Done", "completed", True, None)], self.blockers_of("D0"))
        self.assertTrue(self.ready("D0"))

    def test_a_member_blocked_by_an_item_of_its_space_outside_the_chain_names_it(self) -> None:
        service.link_work_items(self.conn, self.refs["Blk"], self.refs["D0"], "blocks")
        self.assertEqual(
            [(self.refs["Blk"], "Triage", "triage", False, None)], self.blockers_of("D0")
        )
        self.assertFalse(self.ready("D0"))
        # A member blocking work outside the chain is that work's to show.
        self.assertNotIn(("C3", "Blk", "blocks"), self.edge_kinds())

    def test_the_root_drawn_with_its_chain_names_its_blocker_too(self) -> None:
        service.link_work_items(self.conn, self.refs["Z"], self.refs["R"], "blocks")
        self.assertEqual([("OTH-1", "Triage", "triage", False, None)], self.blockers_of("R"))

    def test_a_blocker_whose_state_cannot_be_read_is_unknown_and_blocks_nothing(self) -> None:
        service.link_work_items(self.conn, self.refs["Blk"], self.refs["D0"], "blocks")
        # The pragma is ignored inside a transaction.
        self.conn.commit()
        self.conn.execute("PRAGMA foreign_keys=OFF")
        self.conn.execute(
            "UPDATE work_items SET state_id = ? WHERE work_item_id = ?",
            ("00000000-0000-4000-8000-000000000000", self.ids["Blk"]),
        )
        self.assertEqual(
            [(self.refs["Blk"], None, None, None, "state_missing")], self.blockers_of("D0")
        )
        self.assertTrue(self.ready("D0"))


class ChainOrderTests(unittest.TestCase):
    """Members in the order of work, open members by group in that order."""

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
        # G at work through t1; t2 urgent with a greater number than t3; t4 waits on
        # B, outside the goal; t5 closed. Placed in SQL as the queue's cases are.
        self.tree = Tree(self.conn, "CH")
        self.tree.add("G", kind="goal", state="container")
        self.tree.add("t1", state="dev", parent="G", started=True)
        self.tree.add("t3", state="ready", parent="G")
        self.tree.add("t2", state="ready", parent="G")
        self.tree.add("t4", state="ready", parent="G")
        self.tree.add("t5", state="done", parent="G", started=True)
        self.tree.add("B")
        self.tree.block("B", "t4")
        self.conn.execute("UPDATE work_items SET created_at = '2026-11-01T00:00:00Z'")
        self.conn.execute(
            "UPDATE work_items SET priority = 'urgent' WHERE work_item_id = ?",
            (self.tree.ids["t2"],),
        )

    def names(self, references: list[str]) -> list[str]:
        by_reference = {reference: name for name, reference in self.tree.refs.items()}
        return [by_reference[reference] for reference in references]

    def test_members_come_in_the_order_of_work_with_their_place_in_the_queue(self) -> None:
        answer = planning_api.handle_get(self.conn, CHAIN_PATH, {"id": [self.tree.refs["G"]]})
        assert answer is not None
        members = answer[1]["chain"]["members"]
        # Ready by the key of work, then work at work, then what is closed.
        self.assertEqual(
            ["t2", "t3", "t4", "t1", "t5"], self.names([m["reference"] for m in members])
        )
        self.assertEqual(
            {"t2": 1, "t3": 2, "t4": None, "t1": None, "t5": None},
            {
                name: member["queue_order"]
                for name, member in zip(
                    self.names([m["reference"] for m in members]), members, strict=True
                )
            },
        )
        self.assertFalse(any("rank" in member for member in members))
        # The places are the queue's own.
        self.assertEqual(
            self.tree.refs["t2"],
            service.claim_ready_work_item(self.conn, space="CH", author="agent")["reference"],
        )

    def test_open_members_go_by_group_and_inside_one_in_the_members_order(self) -> None:
        rows = mcp_surface.call_tool(self.conn, "get_work_item_chain", {"id": self.tree.refs["G"]})[
            "open_members"
        ]
        self.assertEqual(["t1", "t2", "t3", "t4"], self.names([row["reference"] for row in rows]))
        self.assertEqual([None, 1, 2, None], [row["queue_order"] for row in rows])
        self.assertFalse(any("rank" in row for row in rows))


class ChainDayTests(unittest.TestCase):
    """The day a stamp falls on is the caller's: its UTC time moved by the offset."""

    def test_an_offset_moves_an_event_across_midnight_in_the_series(self) -> None:
        found = [{"created_at": "2026-03-01T22:30:00Z", "closed_at": None}]
        self.assertEqual(
            [{"day": "2026-03-01", "created": 1, "closed": 0, "total": 1, "closed_total": 0}],
            chain.series(found, utc_offset=0),
        )
        self.assertEqual(
            [{"day": "2026-03-02", "created": 1, "closed": 0, "total": 1, "closed_total": 0}],
            chain.series(found, utc_offset=180),
        )

    def test_an_offset_moves_a_closing_across_midnight_in_the_series(self) -> None:
        found = [{"created_at": "2026-02-20T12:00:00Z", "closed_at": "2026-03-01T22:30:00Z"}]
        self.assertEqual(
            [
                {"day": "2026-02-20", "created": 1, "closed": 0, "total": 1, "closed_total": 0},
                {"day": "2026-03-01", "created": 0, "closed": 1, "total": 1, "closed_total": 1},
            ],
            chain.series(found, utc_offset=0),
        )
        self.assertEqual(
            [
                {"day": "2026-02-20", "created": 1, "closed": 0, "total": 1, "closed_total": 0},
                {"day": "2026-03-02", "created": 0, "closed": 1, "total": 1, "closed_total": 1},
            ],
            chain.series(found, utc_offset=180),
        )

    def test_an_offset_moves_an_event_across_midnight_in_the_recent_window(self) -> None:
        found = [{"created_at": "2026-03-01T22:30:00Z", "closed_at": None}]
        # The window is seven days, today included: 02-23..03-01 for the first day here,
        # and 03-02..03-08 for the last. Offset 0 puts the event on 03-01, offset 180 on 03-02.
        for today, utc_offset, created, trend in (
            (date(2026, 3, 1), 0, 1, "growing"),
            (date(2026, 3, 1), 180, 0, "steady"),
            (date(2026, 3, 8), 0, 0, "steady"),
            (date(2026, 3, 8), 180, 1, "growing"),
        ):
            with self.subTest(today=today.isoformat(), utc_offset=utc_offset):
                self.assertEqual(
                    {"days": 7, "created": created, "closed": 0, "trend": trend},
                    chain.recent(found, today, utc_offset=utc_offset),
                )

    def test_a_negative_offset_moves_a_stamp_after_midnight_back_a_day(self) -> None:
        found = [{"created_at": "2026-03-02T00:30:00Z", "closed_at": None}]
        self.assertEqual(
            [{"day": "2026-03-02", "created": 1, "closed": 0, "total": 1, "closed_total": 0}],
            chain.series(found, utc_offset=0),
        )
        self.assertEqual(
            [{"day": "2026-03-01", "created": 1, "closed": 0, "total": 1, "closed_total": 0}],
            chain.series(found, utc_offset=-300),
        )


if __name__ == "__main__":  # pragma: no cover - unittest discovery owns this
    unittest.main()
