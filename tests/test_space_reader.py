"""Exercise the same two-space restriction through both stdio handshakes and direct calls."""

from __future__ import annotations

import io
import json
import sqlite3
import sys
from unittest import mock

from server import mcp_surface, store
from server.planning import model, service, space_reader
from tests.test_planning_card import CardCase


class ReadSpaceTests(CardCase):
    def setUp(self) -> None:
        super().setUp()
        service.create_planning_space(self.conn, key="ELSE", name="Private")
        self.other = service.create_work_item(self.conn, space="ELSE", title="Proof foreign")
        self.ref = self.item("Proof inside", description="Do not expand this")
        self.agent(
            "apply_work_item_changes",
            id=self.ref,
            links=[{"kind": "blocks", "other": self.other["reference"]}],
        )
        self.conn.commit()

    def test_fresh_and_stale_title_stems_in_a_read_only_store(self) -> None:
        from server.planning import words

        ref = self.item("Ёлочные игрушки")
        self.item("Unrelated", description="Ёлочные игрушки")
        words.bring_current(self.conn)
        self.conn.commit()
        conn = store.open_read_only()
        self.addCleanup(conn.close)
        reader = space_reader.Reader(conn, "CRD")

        def search() -> list[str]:
            page = reader.call("search_work_items", {"q": "игрушка елочная"})
            return [item["reference"] for item in page["work_items"]]

        self.assertEqual([ref], search())
        self.conn.execute("UPDATE work_items SET title='Other' WHERE title='Ёлочные игрушки'")
        fresh = self.item("Игрушки ёлочные")
        self.conn.commit()
        self.assertEqual([fresh], search())
        self.assertEqual(0, conn.total_changes)

    def test_search_links_and_writes_cannot_escape(self) -> None:
        conn = store.open_read_only()
        self.addCleanup(conn.close)
        reader = space_reader.Reader(conn, "CRD")
        card = reader.call("get_work_item", {"id": self.ref})
        self.assertEqual({"reference", "title", "priority", "revision", "state"}, set(card))
        self.assertEqual([card], reader.call("search_work_items", {"q": "proof"})["work_items"])
        rejected = [
            ("get_work_item", {"id": self.other["reference"]}),
            ("get_work_item", {"id": self.other["work_item_id"]}),
            ("get_work_item", {"id": "CRD-99999"}),
            ("get_work_item", {"id": self.ref, "parts": ["links"]}),
            ("get_work_item", {"id": self.ref, "continuation": True}),
            ("search_work_items", {"q": "Proof", "space": "ELSE"}),
            ("claim_work_item", {"id": self.ref}),
            ("apply_work_item_changes", {"id": self.ref, "claim": True}),
            ("list_planning_spaces", {}),
        ]
        for name, arguments in rejected:
            with (
                self.subTest(name=name),
                self.assertRaisesRegex(model.PlanningError, "unavailable"),
            ):
                reader.call(name, arguments)
        with self.assertRaises(sqlite3.OperationalError):
            conn.execute("DELETE FROM work_items")
        self.assertEqual("Do not expand this", self.read()["description"])

    def test_container_state_follows_work_in_the_configured_space(self) -> None:
        goal = self.item("Container status", kind="goal", acceptance="assignment")
        child = self.item("Task", parent=goal, state="ready", acceptance="assignment")
        self.conn.commit()
        conn = store.open_read_only()
        self.addCleanup(conn.close)
        reader = space_reader.Reader(conn, "CRD")

        def check(state: str) -> None:
            self.assertEqual(state, service.get_work_item(self.conn, goal)["container_state"])
            card = reader.call("get_work_item", {"id": goal})
            self.assertEqual(state, card["state"])
            found = reader.call("search_work_items", {"q": "Container status"})
            self.assertEqual([card], found["work_items"])

        check("not_started")
        self.agent("claim_work_item", id=child)
        check("in_progress")
        self.agent(
            "apply_work_item_changes",
            id=child,
            summary={"done": "Checked", "next": "Confirm"},
            transition={"state": "done"},
        )
        check("awaiting_confirmation")

    def test_derived_state_ignores_out_of_space_children_in_a_damaged_tree(self) -> None:
        goal = self.item("Empty goal", kind="goal", acceptance="assignment")
        parent = service.get_work_item(self.conn, goal)["work_item_id"]
        # The public writer refuses a cross-space parent. Simulate an older damaged store.
        self.conn.execute(
            "UPDATE work_items SET parent_id = ?, started_at = ? WHERE work_item_id = ?",
            (parent, "2026-10-01T10:00:00Z", self.other["work_item_id"]),
        )
        self.conn.commit()
        with store.read_only(store.db_path()) as conn:
            reader = space_reader.Reader(conn, "CRD")
            self.assertEqual("not_started", reader.call("get_work_item", {"id": goal})["state"])
            self.assertFalse(reader.call("search_work_items", {"q": "foreign"})["work_items"])

    def test_wire_disallows_undisclosed_writes(self) -> None:
        with store.read_only(store.db_path()) as conn:
            reader = space_reader.Reader(conn, "CRD")
            for first in ("initialize", "server/discover"):

                def frame(
                    i: int, method: str, *, handshake: str = first, **params: object
                ) -> bytes:
                    if handshake != "initialize":
                        params["_meta"] = {
                            "io.modelcontextprotocol/protocolVersion": mcp_surface.MODERN_PROTOCOL
                        }
                    return (
                        json.dumps(
                            {"jsonrpc": "2.0", "id": i, "method": method, "params": params}
                        ).encode()
                        + b"\n"
                    )

                data = (
                    frame(1, first)
                    + frame(2, "tools/list")
                    + frame(3, "tools/call", name="claim_work_item", arguments={"id": self.ref})
                    + frame(4, "tools/call", name="get_work_item", arguments={"id": self.ref})
                )
                source = mock.Mock(build_id="sample")
                source.drifted.return_value = False
                with (
                    mock.patch.object(sys, "stdin", buffer=io.BytesIO(data)),
                    mock.patch.object(mcp_surface, "_write_message") as sent,
                    mock.patch.object(mcp_surface, "run_tool_call") as unrestricted,
                    mock.patch.object(mcp_surface.tray, "start") as tray,
                ):
                    mcp_surface._mcp_loop(conn, source, space_reader.catalogue(), reader=reader)
                answers = [row.args[0] for row in sent.call_args_list]
                self.assertEqual(len(answers[1]["result"]["tools"]), 2)
                self.assertTrue(answers[2]["result"]["isError"])
                self.assertIn("Proof inside", json.dumps(answers[3]))
                self.assertNotIn("foreign", json.dumps(answers))
                unrestricted.assert_not_called()
                tray.assert_not_called()
