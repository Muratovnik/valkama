from __future__ import annotations

import json
import os
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest import mock

from server import mcp_surface, store
from server.ops import configuration
from server.planning import acknowledgements, model, service
from server.planning import api as planning_api
from server.planning import tools as planning_tools


def seed_quality_assurance(conn) -> None:
    """The space these tests call QA, holding one item, QA-1, committed."""

    service.create_planning_space(conn, name="Quality Assurance", key="QA")
    service.create_work_item(conn, space="QA", title="Carried over")
    conn.commit()


class PlanningCatalogueTests(unittest.TestCase):
    """One vocabulary, and every published tool has a handler behind it."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)

    def names(self) -> set[str]:
        return {tool["name"] for tool in mcp_surface.catalogue()}

    def test_the_work_item_vocabulary_is_the_published_one(self) -> None:
        published = self.names()
        self.assertTrue(published >= planning_tools.TOOL_NAMES)
        # The Board names are gone from the process, not merely unpublished.
        for retired in ("list_cards", "create_card", "move_card", "create_board"):
            self.assertNotIn(retired, published)

    def test_the_tools_planning_does_not_own_are_published_too(self) -> None:
        published = self.names()
        self.assertIn("list_platform_modules", published)
        self.assertNotIn("run_improvement_eval", published)

    def test_every_published_tool_has_a_handler(self) -> None:
        for tool in mcp_surface.catalogue():
            self.assertIn(tool["name"], mcp_surface._OPS, tool["name"])

    def test_the_vocabulary_belongs_to_the_planning_module(self) -> None:
        self.assertTrue(planning_tools.TOOL_NAMES <= mcp_surface._PLANNING_TOOLS)

    @staticmethod
    def edit_schema() -> dict:
        """The properties of the batch's `update`, the one MCP edit of an item's fields."""

        batch = next(t for t in planning_tools.TOOLS if t["name"] == "apply_work_item_changes")
        return dict(batch["inputSchema"]["properties"]["update"]["properties"])

    def test_the_edit_schema_accepts_source(self) -> None:
        properties = self.edit_schema()
        self.assertIn("source", properties)
        self.assertEqual("string", properties["source"]["type"])

    def test_both_write_schemas_define_every_priority_level(self) -> None:
        # A level added to model.PRIORITIES without a definition in the schema
        # fails here, on both writes that accept it.
        create = next(t for t in planning_tools.TOOLS if t["name"] == "create_work_item")
        for name, properties in (
            ("create_work_item", create["inputSchema"]["properties"]),
            ("apply_work_item_changes update", self.edit_schema()),
        ):
            with self.subTest(tool=name):
                priority = properties["priority"]
                self.assertEqual(list(model.PRIORITIES), priority["enum"])
                for level in model.PRIORITIES:
                    self.assertRegex(priority["description"], rf"\b{level}\b", msg=level)


class PlanningToolCallTests(unittest.TestCase):
    """The neutral tools must reach the same boundary the HTTP surface uses."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        seed_quality_assurance(self.conn)

    def call(self, name: str, **arguments: object) -> object:
        return mcp_surface.call_tool(self.conn, name, arguments)

    def test_a_tool_write_is_committed_and_not_only_in_this_transaction(self) -> None:
        """What the MCP loop owes a write it just made.

        Board operations committed inside themselves; the Planning service
        leaves the transaction to its caller. Without the loop's own commit
        every tool write an agent made was rolled back when the process ended,
        and only a second connection can tell the difference.
        """

        created = self.call("create_work_item", space="QA", title="Committed")
        self.conn.commit()
        fresh = store.connect()
        try:
            self.assertEqual(
                "Committed",
                fresh.execute("SELECT title FROM work_items WHERE title = 'Committed'").fetchone()[
                    0
                ],
            )
        finally:
            fresh.close()
        self.assertTrue(str(created["reference"]).startswith("QA-"))

    def test_the_whole_path_of_one_item_goes_through_the_tools(self) -> None:
        spaces = self.call("list_planning_spaces")
        self.assertEqual(1, len(spaces["planning_spaces"]))
        space = self.call("get_planning_space", space="QA")
        self.assertEqual(8, len(space["workflow"]["states"]))

        created = self.call("create_work_item", space="QA", title="Through the tools", author="one")
        self.assertEqual("QA-2", created["reference"])
        self.assertEqual(
            "QA-2", self.call("get_work_item", id=created["work_item_id"])["reference"]
        )
        self.assertEqual(2, len(self.call("list_work_items", space="QA")["work_items"]))
        self.assertEqual(
            ["QA-2"],
            [
                item["reference"]
                for item in self.call("search_work_items", query="Through the tools")["work_items"]
            ],
        )
        self.call("claim_work_item", id="QA-2", author="one")
        steps = self.call("apply_work_item_changes", id="QA-2", checklist={"items": ["write it"]})
        step = steps["applied"]["checklist"][0]["item_id"]
        self.call("claim_work_item_checklist_item", id="QA-2", item_id=step, author="one")
        self.call(
            "apply_work_item_changes", id="QA-2", checklist_ticks=[{"item_id": step}], author="one"
        )
        self.call(
            "apply_work_item_changes", id="QA-2", links=[{"other": "QA-1", "kind": "relates-to"}]
        )
        self.call(
            "apply_work_item_changes", id="QA-2", refs=[{"kind": "memory", "value": "abc1234"}]
        )
        self.call("apply_work_item_changes", id="QA-2", comment={"body": "a note"}, author="one")
        self.call(
            "apply_work_item_changes",
            id="QA-2",
            summary={"done": "through", "next": "the frontend"},
        )
        moved = self.call(
            "apply_work_item_changes", id="QA-2", transition={"state": "done"}, author="one"
        )
        self.assertTrue(moved["state"]["is_terminal"])
        self.assertEqual(
            {"done": "through", "next": "the frontend"},
            self.call("get_work_item", id="QA-2")["summary"],
        )

    def test_a_guard_refusal_reaches_the_caller(self) -> None:
        self.call("create_work_item", space="QA", title="Unclaimed")
        with self.assertRaisesRegex(Exception, r"\[executor\]"):
            self.call("apply_work_item_changes", id="QA-2", transition={"state": "dev"})

    def test_a_commit_ref_is_refused_with_the_group_that_attaches_one(self) -> None:
        refs = self.call("get_work_item", id="QA-1", parts="refs")
        with self.assertRaises(planning_api.PlanningHttpError) as refused:
            self.call(
                "apply_work_item_changes", id="QA-1", refs=[{"kind": "commit", "value": "abc1234"}]
            )
        self.assertIn(
            "work_item_ref.kind must be one of memory, session, url:"
            " commits are attached with the commits group",
            str(refused.exception),
        )
        self.conn.rollback()
        self.assertEqual(refs, self.call("get_work_item", id="QA-1", parts="refs"))
        schema = next(
            tool for tool in planning_tools.TOOLS if tool["name"] == "apply_work_item_changes"
        )["inputSchema"]["properties"]["refs"]
        self.assertEqual(
            ["memory", "session", "url"], schema["items"]["properties"]["kind"]["enum"]
        )
        self.assertTrue(schema["description"].startswith("Pointers to attach: an"))

    def test_claim_ready_answers_with_nothing_when_nothing_is_ready(self) -> None:
        self.call("claim_work_item", id="QA-1", author="one")
        self.assertIsNone(self.call("claim_ready_work_item", space="QA", author="two")["work_item"])

    def test_an_update_and_a_delete_go_through_the_same_boundary(self) -> None:
        created = self.call("create_work_item", space="QA", title="Temporary")
        renamed = self.call(
            "apply_work_item_changes",
            id=created["reference"],
            update={"title": "Renamed"},
            expected_revision=created["revision"],
        )
        self.assertEqual(["title"], renamed["applied"]["update"])
        self.assertEqual("Renamed", self.call("get_work_item", id=created["reference"])["title"])
        self.assertTrue(self.call("delete_work_item", id=created["reference"])["deleted"])
        self.assertEqual(1, len(self.call("list_work_items", space="QA")["work_items"]))

    def test_a_tool_nobody_declared_is_refused(self) -> None:
        with self.assertRaisesRegex(ValueError, "unknown tool"):
            self.call("invent_work_item")


#: Everything a full record carries that an acknowledgement leaves to a read.
FULL_ONLY = (
    "description",
    "summary",
    "links",
    "refs",
    "comments",
    "events",
    "checklist",
    "labels",
    "source",
    "created_at",
    "updated_at",
)

ACKNOWLEDGED = (
    "create_work_item",
    "claim_work_item",
    "claim_work_item_checklist_item",
    "apply_work_item_changes",
    "merge_work_items",
)


#: The two reads that answer in rows and so publish `verbose` too.
ROW_READS = ("list_work_items", "search_work_items")


class PlanningAuthorDefaultTests(unittest.TestCase):
    """A tool write that names no author is signed with the configured one.

    The MCP surface resolves the setting and hands the boundary a value; Planning
    keeps its own `agent` default, so the domain never reads the environment.
    """

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.config = os.path.join(directory.name, "config.json")
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "valkama.sqlite3")}
        )
        patch.start()
        self.addCleanup(patch.stop)
        # The owner's own environment and ~/.valkama must not decide these answers.
        os.environ.pop("VALKAMA_AUTHOR", None)
        patch_config = mock.patch.object(configuration, "config_path", return_value=self.config)
        patch_config.start()
        self.addCleanup(patch_config.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        seed_quality_assurance(self.conn)

    def call(self, name: str, **arguments: object) -> dict:
        answer = mcp_surface.call_tool(self.conn, name, arguments)
        assert isinstance(answer, dict)
        return answer

    def write_file(self, value: dict) -> None:
        Path(self.config).write_text(json.dumps(value), encoding="utf-8", newline="\n")

    def authors(self, reference: str) -> set[str]:
        events = service.get_work_item(self.conn, reference)["events"]
        return {event["author"] for event in events}

    def test_the_environment_signs_a_write_that_names_no_author(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_AUTHOR": "codex"}):
            created = self.call("create_work_item", space="QA", title="Signed by the client")
            claimed = self.call("claim_work_item", id=created["reference"])
        self.assertEqual("codex", claimed["claim_ref"])
        self.assertEqual({"codex"}, self.authors(created["reference"]))

    def test_the_file_signs_a_write_when_the_environment_does_not(self) -> None:
        self.write_file({"author": "from-file"})
        created = self.call("create_work_item", space="QA", title="Signed by the file")
        claimed = self.call("claim_work_item", id=created["reference"])
        self.assertEqual("from-file", claimed["claim_ref"])
        self.assertEqual({"from-file"}, self.authors(created["reference"]))

    def test_the_environment_beats_the_file_for_an_unsigned_write(self) -> None:
        self.write_file({"author": "from-file"})
        with mock.patch.dict(os.environ, {"VALKAMA_AUTHOR": "codex"}):
            claimed = self.call("claim_work_item", id="QA-1")
        self.assertEqual("codex", claimed["claim_ref"])

    def test_an_explicit_author_beats_the_configured_one(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_AUTHOR": "codex"}):
            created = self.call("create_work_item", space="QA", title="Named by the caller")
            claimed = self.call("claim_work_item", id=created["reference"], author="one")
        self.assertEqual("one", claimed["claim_ref"])
        # The create named no author, so it is the configured one; only the claim
        # the caller signed carries theirs.
        self.assertEqual({"codex", "one"}, self.authors(created["reference"]))

    def test_without_any_configuration_an_unsigned_write_is_signed_agent(self) -> None:
        created = self.call("create_work_item", space="QA", title="Signed by nobody")
        claimed = self.call("claim_work_item", id=created["reference"])
        self.assertEqual("agent", claimed["claim_ref"])
        self.assertEqual({"agent"}, self.authors(created["reference"]))


class PlanningAcknowledgementTests(unittest.TestCase):
    """A write answers briefly by default and in full on request."""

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
        seed_quality_assurance(self.conn)
        # An item that carries every part of a full record, so that a field
        # missing from an acknowledgement is missing by design.
        item = self.call(
            "create_work_item",
            space="QA",
            title="Busy item",
            description="a long description",
            labels=["one"],
            source="docs/plan.md#kb:a7f3",
        )
        self.ref = item["reference"]
        self.call("apply_work_item_changes", id=self.ref, checklist={"items": ["first", "second"]})
        self.call("apply_work_item_changes", id=self.ref, comment={"body": "a note"}, author="one")
        self.call(
            "apply_work_item_changes", id=self.ref, refs=[{"kind": "session", "value": "abc1234"}]
        )
        self.call(
            "apply_work_item_changes", id=self.ref, links=[{"other": "QA-1", "kind": "relates-to"}]
        )

    def call(self, name: str, **arguments: object) -> dict:
        answer = mcp_surface.call_tool(self.conn, name, arguments)
        assert isinstance(answer, dict)
        return answer

    def full(self, reference: str) -> dict:
        """The complete item as every write's full answer carries it, with its address.

        The record is the one the HTTP read gives without parts; `url` is what the
        tools add to it for an agent.
        """

        record = service.get_work_item(self.conn, reference)
        return {**record, "url": acknowledgements.work_item_url(str(record["reference"]))}

    @property
    def step(self) -> str:
        """The first step as it stands now; a checklist write with new texts mints new ids."""

        return str(self.call("get_work_item", id=self.ref)["checklist"][0]["id"])

    def arguments_for(self, tool: str) -> dict:
        ref, step = self.ref, self.step
        if tool == "merge_work_items":
            twin = self.call("create_work_item", space="QA", title="Twin", author="one")
            self.call(
                "apply_work_item_changes", id=twin["reference"], comment={"body": "same cause"}
            )
            return {
                "id": ref,
                "items": [twin["reference"]],
                "reason": "one change",
                "author": "one",
            }
        return {
            "create_work_item": {"space": "QA", "title": "Another", "author": "one"},
            "claim_work_item": {"id": ref, "author": "one"},
            "claim_work_item_checklist_item": {"id": ref, "item_id": step, "author": "one"},
            "apply_work_item_changes": {"id": ref, "comment": {"body": "batched"}},
        }[tool]

    def test_exactly_the_acknowledged_tools_publish_verbose_as_a_boolean(self) -> None:
        said = {
            **dict.fromkeys(
                ACKNOWLEDGED, "Answer with the item's card instead of the short acknowledgement."
            ),
            "list_work_items": "Answer with each item's list record instead of one compact"
            " row per item. Without it the answer holds at most limit rows (default 50).",
            # A search's default page is smaller, and holds that many rows a query.
            "search_work_items": "Answer with each item's list record instead of one compact"
            " row per item. Without it the answer holds at most limit rows a query (default 10).",
        }
        for tool in planning_tools.TOOLS:
            schema = tool["inputSchema"]
            if tool["name"] in ACKNOWLEDGED or tool["name"] in ROW_READS:
                self.assertEqual("boolean", schema["properties"]["verbose"]["type"], tool["name"])
                self.assertEqual(
                    said[tool["name"]], schema["properties"]["verbose"]["description"], tool["name"]
                )
                self.assertNotIn("verbose", schema.get("required", []), tool["name"])
            else:
                self.assertNotIn("verbose", schema["properties"], tool["name"])

    def test_the_default_answer_is_the_short_acknowledgement(self) -> None:
        for tool in ACKNOWLEDGED:
            with self.subTest(tool):
                answer = self.call(tool, **self.arguments_for(tool))
                stored = self.full(answer["reference"])
                for key in ("reference", "work_item_id", "revision", "state", "claim_ref"):
                    self.assertIn(key, answer)
                self.assertEqual(stored["revision"], answer["revision"])
                self.assertEqual(stored["url"], answer["url"])
                self.assertEqual(stored["work_item_id"], answer["work_item_id"])
                self.assertEqual(stored["claim_ref"], answer["claim_ref"])
                self.assertEqual(
                    {
                        "key": stored["state"]["key"],
                        "name": stored["state"]["name"],
                        "is_terminal": stored["state"]["is_terminal"],
                    },
                    answer["state"],
                )
                for key in FULL_ONLY:
                    self.assertNotIn(key, answer)

    def test_a_verbose_answer_is_the_card_and_what_the_write_reports(self) -> None:
        # What each write says beside the item: a creation the items reading like
        # it, a claim the state it started the item in, that no session confirmed
        # the holder, that it named no estimate and its projects' roots, a batch what
        # each of its groups changed, a merge what each merged item handed over.
        reports = {
            "create_work_item": {"similar"},
            "claim_work_item": {"started", "warnings", "estimate_missing", "project_roots"},
            "claim_work_item_checklist_item": {"estimate_missing"},
            "apply_work_item_changes": {"applied"},
            "merge_work_items": {"merged"},
        }
        for tool in ACKNOWLEDGED:
            with self.subTest(tool):
                answer = self.call(tool, verbose=True, **self.arguments_for(tool))
                card = self.call("get_work_item", id=answer["reference"])
                self.assertEqual(self.full(answer["reference"])["revision"], answer["revision"])
                self.assertEqual(card, {name: answer[name] for name in card if name in answer})
                self.assertEqual(reports[tool], set(answer) - set(card))
                for name in ("events", "comments", "links", "refs", "mentions", "work_item_id"):
                    self.assertNotIn(name, answer)

    def test_a_verbose_creation_names_the_items_reading_like_it(self) -> None:
        brief = self.call("create_work_item", space="QA", title="Busy item twice")
        verbose = self.call("create_work_item", space="QA", title="Busy item again", verbose=True)
        self.assertNotIn("work_item_id", verbose)
        similar = [entry["reference"] for entry in verbose["similar"]]
        self.assertIn(self.ref, similar)
        self.assertIn(brief["reference"], similar)
        self.assertNotIn(verbose["reference"], similar)

    def test_verbose_false_is_the_default_and_anything_else_is_refused(self) -> None:
        arguments = self.arguments_for("claim_work_item")
        explicit = self.call("claim_work_item", verbose=False, **arguments)
        self.assertNotIn("events", explicit)
        with self.assertRaisesRegex(planning_api.PlanningHttpError, "verbose must be a boolean"):
            self.call("claim_work_item", verbose="yes", **arguments)

    def test_what_each_write_reports_is_what_it_changed(self) -> None:
        created = self.call("create_work_item", **self.arguments_for("create_work_item"))
        self.assertEqual(
            {"title": "Another", "kind": "task", "priority": "medium"},
            {name: created[name] for name in ("title", "kind", "priority")},
        )

        edited = self.call(
            "apply_work_item_changes",
            id=self.ref,
            update={"title": "Edited", "labels": ["two"]},
        )
        self.assertEqual(["title", "labels"], edited["applied"]["update"])
        untouched = self.call("apply_work_item_changes", id=self.ref, update={})
        self.assertEqual([], untouched["applied"]["update"])
        self.assertEqual(edited["revision"], untouched["revision"])

        claimed = self.call("claim_work_item", **self.arguments_for("claim_work_item"))
        self.assertEqual("one", claimed["claim_ref"])

        replaced = self.call(
            "apply_work_item_changes",
            id=self.ref,
            checklist={"items": ["x", "y"], "force": True},
            checklist_reason="The work was cut anew",
        )["applied"]["checklist"]
        stored = self.call("get_work_item", id=self.ref)["checklist"]
        self.assertEqual(
            [
                {"item_id": step["id"], "text": step["text"], "done": step["done"]}
                for step in stored
            ],
            replaced,
        )
        self.assertEqual(["x", "y"], [step["text"] for step in replaced])

        step = replaced[0]["item_id"]
        held = self.call("claim_work_item_checklist_item", id=self.ref, item_id=step, author="two")
        self.assertEqual(
            {
                "item_id": step,
                "done": False,
                "claimed_by": "two",
                "done_by": "",
                "by_previous_holder": False,
            },
            held["step"],
        )
        ticked = self.call(
            "apply_work_item_changes",
            id=self.ref,
            checklist_ticks=[{"item_id": step}],
            author="two",
        )
        self.assertEqual([{"item_id": step, "done": True}], ticked["applied"]["checklist_ticks"])
        [first] = [
            s for s in self.call("get_work_item", id=self.ref)["checklist"] if s["id"] == step
        ]
        # The card names only the holder a step has: its claim ended with the tick.
        self.assertEqual((None, "two"), (first.get("claimed_by"), first["done_by"]))
        reopened = self.call(
            "apply_work_item_changes",
            id=self.ref,
            checklist_ticks=[{"item_id": step, "done": False}],
            author="two",
        )
        self.assertEqual([{"item_id": step, "done": False}], reopened["applied"]["checklist_ticks"])

        summarized = self.call(
            "apply_work_item_changes", id=self.ref, summary={"done": "d", "next": "n"}
        )
        stored_item = service.get_work_item(self.conn, self.ref)
        self.assertEqual(
            stored_item["summary_comment_id"],
            summarized["applied"]["summary"]["summary_comment_id"],
        )

    def test_a_forced_transition_still_reports_the_override(self) -> None:
        forced = self.call(
            "apply_work_item_changes",
            id=self.ref,
            transition={"state": "blocked", "force": True, "acceptance": "assignment"},
        )
        self.assertEqual("blocked", forced["state"]["key"])
        self.assertIn("blocker", forced["overridden"])
        # The busy item carries a session ref; a bare one entering review does not.
        bare = self.call("create_work_item", space="QA", title="Bare")["reference"]
        warned = self.call(
            "apply_work_item_changes",
            id=bare,
            transition={
                "state": "review",
                "force": True,
                "acceptance": "assignment",
                "to_check": "The bare item.",
            },
        )
        self.assertRegex(warned["warnings"][0], "no session ref or attached commit")
        clean = self.call(
            "apply_work_item_changes",
            id=self.ref,
            checklist={"items": [{"text": t, "done": True} for t in ("first", "second")]},
            summary={"done": "Both steps.", "next": "Nothing."},
            transition={"state": "review", "to_check": "Both steps."},
        )
        self.assertNotIn("overridden", clean)
        self.assertNotIn("warnings", clean)

    def test_a_revision_taken_from_an_acknowledgement_is_accepted_by_the_next_write(self) -> None:
        first = self.call("claim_work_item", id=self.ref, author="one")
        second = self.call(
            "apply_work_item_changes",
            id=self.ref,
            checklist_ticks=[{"item_id": self.step}],
            author="one",
            expected_revision=first["revision"],
        )
        self.assertEqual(first["revision"] + 1, second["revision"])
        with self.assertRaises(model.RevisionConflictError):
            self.call(
                "apply_work_item_changes",
                id=self.ref,
                update={"title": "Late"},
                expected_revision=first["revision"],
            )
        third = self.call(
            "apply_work_item_changes",
            id=self.ref,
            update={"title": "On time"},
            expected_revision=second["revision"],
        )
        self.assertEqual(second["revision"] + 1, third["revision"])

    def test_a_link_a_ref_and_a_comment_are_named_in_applied(self) -> None:
        other = self.call("create_work_item", space="QA", title="Other")["reference"]
        link = self.call(
            "apply_work_item_changes", id=self.ref, links=[{"other": other, "kind": "relates-to"}]
        )
        self.assertEqual({"links": 1}, link["applied"])
        ref = self.call(
            "apply_work_item_changes", id=self.ref, refs=[{"kind": "memory", "value": "def5678"}]
        )
        self.assertEqual({"refs": 1}, ref["applied"])
        comment = self.call("apply_work_item_changes", id=self.ref, comment={"body": "again"})
        written = comment["applied"]["comment"]
        self.assertEqual({"comment_id", "reply_to", "reply_to_request"}, set(written))
        # A new root names no parent.
        self.assertEqual((None, None), (written["reply_to"], written["reply_to_request"]))

    def test_the_parts_answer_in_full_and_the_take_next_queue_with_the_card(self) -> None:
        read = self.call(
            "get_work_item", id=self.ref, parts=["card", "comments", "events", "links", "refs"]
        )
        # The card carries a summary only once the item has one.
        self.assertNotIn("summary", read)
        for key in FULL_ONLY:
            if key != "summary":
                self.assertIn(key, read)
        listed = self.call("list_work_items", space="QA", verbose=True)["work_items"]
        self.assertTrue(all("comment_count" in item and "events" not in item for item in listed))
        self.call(
            "apply_work_item_changes",
            id=self.ref,
            transition={"state": "ready", "acceptance": "assignment"},
        )
        taken = self.call("claim_ready_work_item", space="QA", author="one")["work_item"]
        card = self.call("get_work_item", id=taken["reference"])
        self.assertEqual(card, {name: taken[name] for name in card if name in taken})
        # The queue started what it handed over under a holder no session confirmed,
        # and says both beside the card, with the estimate its next write is to name.
        self.assertEqual({"started", "warnings", "estimate_due"}, set(taken) - set(card))
        for key in ("events", "comments", "links", "refs", "work_item_id"):
            self.assertNotIn(key, taken)

    def test_the_http_boundary_still_answers_with_the_full_item(self) -> None:
        for path, payload in (
            (
                "/api/planning/work-item/checklist/tick",
                {"id": self.ref, "item_id": self.step, "author": "one"},
            ),
            ("/api/planning/work-item/claim", {"id": self.ref, "author": "one"}),
            ("/api/planning/work-item/transition", {"id": self.ref, "state": "ready"}),
        ):
            with self.subTest(path):
                handled = planning_api.handle_post(self.conn, path, payload)
                assert handled is not None
                status, body = handled
                self.assertEqual(200, status)
                # `url`, `questions` and `images` are what the tools add for an agent;
                # the boundary has none of them.
                for added in ("url", "questions", "images"):
                    self.assertNotIn(added, body)
                stored = {k: v for k, v in self.full(self.ref).items() if k != "url"}
                self.assertEqual(
                    stored,
                    # `released` names who the write let go: no field of the item.
                    {k: v for k, v in body.items() if k not in ("warnings", "started", "released")},
                )


class PlanningCompactReadTests(unittest.TestCase):
    """A list or a search answers in rows unless the caller asks for the items."""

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
        service.create_planning_space(self.conn, name="Quality", key="QA")
        # Filed on the owner's word, so the work under it is accepted and taken.
        self.epic = self.call(
            "create_work_item", space="QA", title="Umbrella", kind="goal", acceptance="assignment"
        )
        self.child = self.call(
            "create_work_item",
            space="QA",
            title="Child of the umbrella",
            parent=self.epic["reference"],
            priority="high",
            description="a long description",
            labels=["one"],
        )
        self.call("claim_work_item", id=self.child["reference"], author="one")
        self.call(
            "apply_work_item_changes", id=self.child["reference"], checklist={"items": ["a", "b"]}
        )

    def call(self, name: str, **arguments: object) -> dict:
        answer = mcp_surface.call_tool(self.conn, name, arguments)
        assert isinstance(answer, dict)
        return answer

    def fill(self, count: int) -> None:
        for number in range(count):
            self.call("create_work_item", space="QA", title=f"Filler {number}")

    def test_a_list_answers_one_compact_row_per_item(self) -> None:
        answer = self.call("list_work_items", space="QA")
        rows = {row["reference"]: row for row in answer["work_items"]}
        self.assertFalse(answer["truncated"])
        self.assertEqual(
            {
                "reference": self.child["reference"],
                "title": "Child of the umbrella",
                "kind": "task",
                # The claim in setUp started it.
                "state": "dev",
                "priority": "high",
                "labels": ["one"],
                "parent": self.epic["reference"],
                "claim_ref": "one",
                # The call carried no identity, so nothing confirms the holder.
                "claim_state": "unconfirmed",
                # Why the queue does not give it; a row it gives says its place instead.
                "withheld": ["not_ready", "held"],
                # Nothing shows the work of a holder nobody confirmed, so it is not judged.
                "work": {"working": True},
            },
            rows[self.child["reference"]],
        )
        self.assertNotIn("queue_order", rows[self.child["reference"]])
        self.assertIsNone(rows[self.epic["reference"]]["parent"])
        self.assertEqual("", rows[self.epic["reference"]]["claim_ref"])
        self.assertIsNone(rows[self.epic["reference"]]["claim_state"])
        # A row names labels only when the item carries some.
        self.assertNotIn("labels", rows[self.epic["reference"]])

    def test_verbose_answers_exactly_what_the_boundary_answers(self) -> None:
        answer = self.call("list_work_items", space="QA", verbose=True)
        direct = planning_api.handle_get(
            self.conn, "/api/planning/work-items", {"space": ["QA"], "work": ["true"]}
        )
        assert direct is not None
        self.assertEqual(direct[1], answer)
        # The boundary itself now says whether its page was the whole answer.
        self.assertEqual((False, None), (answer["truncated"], answer["next_offset"]))
        found = self.call("search_work_items", query="Umbrella", verbose=True)
        searched = planning_api.handle_get(self.conn, "/api/planning/search", {"q": ["Umbrella"]})
        assert searched is not None
        self.assertEqual(searched[1], found)

    def test_a_list_is_capped_by_default_and_says_so(self) -> None:
        self.fill(planning_tools.COMPACT_LIMIT + 5)
        answer = self.call("list_work_items", space="QA")
        self.assertEqual(planning_tools.COMPACT_LIMIT, len(answer["work_items"]))
        self.assertTrue(answer["truncated"])
        verbose = self.call("list_work_items", space="QA", verbose=True)
        self.assertEqual(planning_tools.COMPACT_LIMIT + 7, len(verbose["work_items"]))

    def test_an_explicit_limit_wins_and_the_cut_is_exact(self) -> None:
        self.fill(planning_tools.COMPACT_LIMIT + 5)
        total = planning_tools.COMPACT_LIMIT + 7
        for limit, shown, cut in (
            (3, 3, True),
            (total - 1, total - 1, True),
            (total, total, False),
        ):
            with self.subTest(limit=limit):
                answer = self.call("list_work_items", space="QA", limit=limit)
                self.assertEqual((shown, cut), (len(answer["work_items"]), answer["truncated"]))

    def test_a_limit_that_is_not_a_number_is_refused(self) -> None:
        with self.assertRaisesRegex(planning_api.PlanningHttpError, "limit must be an integer"):
            self.call("list_work_items", space="QA", limit="many")

    def test_verbose_must_be_a_boolean_on_a_read_too(self) -> None:
        for tool, arguments in (
            ("list_work_items", {"space": "QA"}),
            ("search_work_items", {"query": "Umbrella"}),
        ):
            with (
                self.subTest(tool),
                self.assertRaisesRegex(planning_api.PlanningHttpError, "verbose must be a boolean"),
            ):
                self.call(tool, verbose="yes", **arguments)

    def test_a_search_answers_rows_and_keeps_why_each_matched(self) -> None:
        self.call(
            "apply_work_item_changes",
            id=self.child["reference"],
            comment={"body": "the needle is here"},
        )
        answer = self.call("search_work_items", query="needle")
        [row] = answer["work_items"]
        self.assertEqual(self.child["reference"], row["reference"])
        self.assertEqual("the needle is here", row["comment_hit"])
        self.assertNotIn("checklist", row)
        self.assertFalse(answer["truncated"])

    def test_a_search_row_carries_only_what_tells_the_item_apart(self) -> None:
        closed = self.call("create_work_item", space="QA", title="Umbrella stand, retired")
        self.call(
            "apply_work_item_changes",
            id=closed["reference"],
            summary={"done": "gone", "next": "nothing"},
            transition={"state": "cancelled"},
        )
        rows = {
            row["reference"]: row
            for row in self.call("search_work_items", query="umbrella")["work_items"]
        }
        self.assertEqual(3, len(rows))
        # Closed: nobody holds it and the queue never gives it, so neither is said.
        self.assertEqual(
            {"reference": closed["reference"], "title": "Umbrella stand, retired"},
            {k: v for k, v in rows[closed["reference"]].items() if k not in ("kind", "state")},
        )
        # Open and held: the same row as the list's but for who works on it, the holder's
        # state kept while it is not live.
        listed = {
            row["reference"]: row for row in self.call("list_work_items", space="QA")["work_items"]
        }
        del listed[self.child["reference"]]["work"]
        self.assertEqual(listed[self.child["reference"]], rows[self.child["reference"]])
        self.assertEqual("unconfirmed", rows[self.child["reference"]]["claim_state"])
        # An open goal nobody holds and with no parent names neither.
        for empty in ("parent", "claim_ref", "claim_state"):
            self.assertNotIn(empty, rows[self.epic["reference"]])

    def test_a_live_claim_is_said_by_its_holder_alone(self) -> None:
        item = {"open": True}
        with mock.patch.object(
            planning_tools,
            "_compact_row",
            return_value={"reference": "QA-9", "claim_ref": "one", "claim_state": "live"},
        ):
            row = planning_tools._search_row(self.conn, item)
        self.assertEqual({"reference": "QA-9", "claim_ref": "one"}, row)

    def test_a_search_takes_several_queries_and_names_what_found_each_row(self) -> None:
        answer = self.call("search_work_items", query="umbrella", queries=["child"])
        rows = {row["reference"]: row["found_by"] for row in answer["work_items"]}
        self.assertEqual(
            {
                self.epic["reference"]: ["umbrella"],
                self.child["reference"]: ["umbrella", "child"],
            },
            rows,
        )
        alone = self.call("search_work_items", queries=["child"])
        self.assertEqual([self.child["reference"]], [r["reference"] for r in alone["work_items"]])
        for arguments, said in (
            ({}, "query or queries is required"),
            ({"queries": "umbrella"}, "queries must be a list of strings"),
            ({"queries": ["umbrella", 3]}, "queries must be a list of strings"),
        ):
            with (
                self.subTest(arguments),
                self.assertRaisesRegex(planning_api.PlanningHttpError, said),
            ):
                self.call("search_work_items", **arguments)

    def test_paging_several_queries_answers_each_item_once_through_both_entries(self) -> None:
        """An item two queries rank differently comes once over the whole walk, naming
        both queries, whether the tool or the HTTP read pages it."""

        for title in ("Cedar", "Cedar birch"):
            self.call("create_work_item", space="QA", title=title)

        def by_tool(queries: list[str], offset: int) -> dict:
            return self.call("search_work_items", queries=queries, limit=1, offset=offset)

        def by_http(queries: list[str], offset: int) -> dict:
            status, answer = planning_api.handle_get(
                self.conn,
                "/api/planning/search",
                {"q": queries, "limit": ["1"], "offset": [str(offset)]},
            )
            self.assertEqual(200, status)
            return answer

        def walk(read: Callable[[list[str], int], dict], queries: list[str]) -> list[dict]:
            rows: list[dict] = []
            offset: int | None = 0
            while offset is not None:
                answer = read(queries, offset)
                rows.extend(answer["work_items"])
                offset = answer["next_offset"]
            return rows

        for entry, read in (("tool", by_tool), ("http", by_http)):
            with self.subTest(entry):
                # The controls: each query alone.
                alone = {
                    query: [row["reference"] for row in walk(read, [query])]
                    for query in ("cedar", "birch")
                }
                self.assertEqual(2, len(alone["cedar"]))
                self.assertEqual(1, len(alone["birch"]))
                rows = walk(read, ["cedar", "birch"])
                self.assertEqual(sorted(alone["cedar"]), sorted(row["reference"] for row in rows))
                self.assertEqual(
                    {reference: ["cedar"] for reference in alone["cedar"]}
                    | {alone["birch"][0]: ["cedar", "birch"]},
                    {row["reference"]: row["found_by"] for row in rows},
                )

    def test_a_search_adds_the_pick_by_any_word_as_rows(self) -> None:
        answer = self.call("search_work_items", query="umbrella stand")
        self.assertEqual([], answer["work_items"])
        self.assertEqual(
            [self.epic["reference"], self.child["reference"]],
            [row["reference"] for row in answer["any_word"]],
        )
        self.assertNotIn("checklist", answer["any_word"][0])

    def test_similar_answers_the_pick_for_a_title_not_yet_filed(self) -> None:
        answer = self.call("search_work_items", query="Umbrella repair kit", similar=True)
        self.assertEqual(
            [self.epic["reference"], self.child["reference"]],
            [row["reference"] for row in answer["work_items"]],
        )
        self.assertNotIn("any_word", answer)

    def test_a_search_for_a_reference_answers_that_item_first(self) -> None:
        """The item a query names leads the first page; the rest keep their order.

        Here it is the oldest match and every other match only mentions it, so
        newest-first put it past the end of a page.
        """

        target = self.call("create_work_item", space="QA", title="The one asked for")
        self.conn.execute(
            "UPDATE work_items SET updated_at = '2020-01-01T00:00:00Z' WHERE work_item_id = ?",
            (target["work_item_id"],),
        )
        for number in range(3):
            self.call(
                "create_work_item",
                space="QA",
                title=f"Mention {number}",
                description=f"Follows up {target['reference']}.",
            )
        mentions = [
            row["reference"]
            for row in self.call("search_work_items", query="Follows up")["work_items"]
        ]
        answer = self.call("search_work_items", query=f"  {target['reference'].lower()} ", limit=2)
        self.assertEqual(
            [target["reference"], mentions[0]],
            [row["reference"] for row in answer["work_items"]],
        )
        self.assertTrue(answer["truncated"])
        rest = self.call(
            "search_work_items", query=target["reference"], limit=2, offset=answer["next_offset"]
        )
        self.assertEqual(mentions[1:], [row["reference"] for row in rest["work_items"]])
        # A space filter keeps the rule: the item still leads inside its space.
        scoped = self.call("search_work_items", query=target["reference"], space="QA", limit=1)
        self.assertEqual([target["reference"]], [row["reference"] for row in scoped["work_items"]])

    def test_a_search_for_a_number_in_a_space_answers_that_item_first(self) -> None:
        """An agent asking a space for `1` gets QA-1, not the newest of QA-10 and up."""

        self.fill(12)
        self.conn.execute(
            "UPDATE work_items SET updated_at = '2020-01-01T00:00:00Z' WHERE work_item_id = ?",
            (self.epic["work_item_id"],),
        )
        answer = self.call("search_work_items", query="1", space="QA", limit=1)
        self.assertEqual(
            [self.epic["reference"]], [row["reference"] for row in answer["work_items"]]
        )
        self.assertTrue(answer["truncated"])

    def test_a_search_is_capped_by_default_and_says_so(self) -> None:
        self.fill(planning_tools.COMPACT_LIMIT + 5)
        answer = self.call("search_work_items", query="Filler")
        self.assertEqual(planning_tools.COMPACT_SEARCH_LIMIT, len(answer["work_items"]))
        self.assertEqual(
            (True, planning_tools.COMPACT_SEARCH_LIMIT),
            (answer["truncated"], answer["next_offset"]),
        )
        two = self.call("search_work_items", query="Filler", limit=2)
        self.assertEqual((2, True), (len(two["work_items"]), two["truncated"]))
        # The boundary's own default is the list's, which a screen reads.
        verbose = self.call("search_work_items", query="Filler", verbose=True)
        self.assertEqual(planning_tools.COMPACT_LIMIT, len(verbose["work_items"]))


if __name__ == "__main__":  # pragma: no cover - unittest discovery owns this
    unittest.main()
