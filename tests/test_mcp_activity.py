"""The same confirmed call in an item, a tree and a session, before and after collection."""

from __future__ import annotations

from server import mcp_surface
from server.planning import api, calls
from tests.analytics_fixtures import UsageStore


class ActivityTests(UsageStore):
    def read_usage(self, path: str, **args: str) -> dict:
        result = api.handle_get(
            self.conn, f"/api/planning/{path}/usage", {key: [v] for key, v in args.items()}
        )
        assert result is not None
        self.assertEqual(200, result[0])
        return result[1]["usage"]

    def write(self, ref: str, session: str | None, *, tunnel: bool = False) -> None:
        mcp_surface.run_tool_call(
            self.conn,
            "apply_work_item_changes",
            {
                "id": ref,
                "author": "Agent",
                "comment": {"body": "Private message"},
                "summary": {"done": "First pass", "next": "Second pass"},
            },
            meta={"sessionId": session} if session else None,
            via_tunnel=tunnel,
        )

    def test_one_call_is_one_write_even_when_several_fields_change(self) -> None:
        ref, item = self.item()
        self.assertNotIn("mcp", self.read_usage("work-item", id=ref))
        self.write(ref, "observed", tunnel=True)
        mcp_surface.run_tool_call(
            self.conn, "get_work_item", {"id": ref}, meta={"sessionId": "observed"}
        )
        with calls.bind(calls.browser(), "edit"):
            calls.call_id(self.conn, item)
        self.conn.commit()
        before = self.conn.total_changes
        card = self.read_usage("work-item", id=ref)
        session = self.read_usage("session", session_id="observed")
        self.assertEqual(before, self.conn.total_changes)
        activity = card["mcp"]
        self.assertEqual(activity, session["mcp"])
        self.assertEqual(1, activity["writes"])
        self.assertEqual(1, activity["sessions"])
        self.assertEqual(1, activity["tunnel_writes"])
        self.assertEqual(0, activity["unconfirmed_writes"])
        self.assertEqual(1, activity["without_usage"])
        self.assertEqual(activity["first_at"], activity["last_at"])
        self.assertNotIn("Private message", str(activity))
        self.assertIsNone(session["first_at"])
        self.assertIsNone(session["last_at"])
        self.assertEqual([], session["runs"])
        self.assertIsNone(card["estimated_api_cost_usd"])
        self.assertIsNone(card["tokens"]["input"])

    def test_late_collection_needs_the_same_item_and_session_and_adds_cost_once(self) -> None:
        ref, item = self.item()
        _, other = self.item("Elsewhere")
        self.write(ref, "observed")
        self.write(ref, "observed", tunnel=True)
        self.session("unrelated")
        self.segment("unrelated", 0, 5, item=item, cost=0.01)
        self.segment("observed", 0, 6, item=other, cost=0.02)
        unmeasured = self.read_usage("work-item", id=ref)["mcp"]
        self.assertEqual(2, unmeasured["writes"])
        self.assertEqual(1, unmeasured["tunnel_writes"])
        self.assertEqual(1, unmeasured["sessions"])
        self.assertEqual(1, unmeasured["without_usage"])
        self.assertEqual(unmeasured, self.read_usage("session", session_id="observed")["mcp"])
        self.segment("observed", 10, 22, item=item, cost=0.04)
        self.assertEqual(unmeasured, self.read_usage("work-item", id=ref)["mcp"])
        self.conn.execute("UPDATE usage_runs SET client='codex' WHERE session_id='observed'")
        card = self.read_usage("work-item", id=ref)
        session = self.read_usage("session", session_id="observed")
        self.assertEqual({**unmeasured, "without_usage": 0, "measured_pairs": 1}, card["mcp"])
        self.assertEqual(card["mcp"], session["mcp"])
        self.assertEqual(17, card["agent_seconds"])
        self.assertEqual(18, session["agent_seconds"])
        self.assertEqual(0.05, card["estimated_api_cost_usd"])
        self.assertEqual(0.06, session["estimated_api_cost_usd"])

    def test_tree_uses_only_its_members_and_never_attaches_unverified_calls(self) -> None:
        root, _ = self.item("Goal", kind="goal")
        child, _ = self.item("Child", parent=root)
        other, _ = self.item("Other")
        self.write(child, "observed")
        self.write(child, None, tunnel=True)
        self.write(other, "unrelated")
        self.assertNotIn("mcp", self.read_usage("work-item", id=root))
        tree = self.read_usage("work-item", id=root, scope="tree")["mcp"]
        self.assertEqual(self.read_usage("work-item", id=child)["mcp"], tree)
        self.assertEqual(2, tree["writes"])
        self.assertEqual(1, tree["unconfirmed_writes"])
        self.assertEqual(1, tree["sessions"])
        self.assertEqual(1, self.read_usage("session", session_id="observed")["mcp"]["writes"])
        self.assertNotIn("mcp", self.read_usage("session", session_id="missing"))
