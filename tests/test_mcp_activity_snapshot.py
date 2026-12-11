"""A card and session read one view of a journal being collected during the request."""

from __future__ import annotations

from server import store
from server.planning import calls, model, usage
from tests.analytics_fixtures import UsageStore, stamp


class ActivitySnapshotTests(UsageStore):
    def assert_one_snapshot(self, scope: str) -> None:
        ref, item = self.item()
        session = "observed"
        self.session(session)
        run = self.add_run(session)
        self.conn.execute("UPDATE usage_runs SET client='codex' WHERE id=?", (run,))
        self.conn.commit()
        writer = store.connect_for_read()
        self.addCleanup(writer.close)
        writes: list[int] = []
        segments_read = False

        def publish_after_segments(statement: str) -> None:
            nonlocal segments_read
            if writes or not statement.lstrip().startswith("SELECT"):
                return
            if not segments_read:
                segments_read = "FROM usage_segments" in statement
                return
            with writer:
                identity = calls.verify_mcp({"sessionId": session}, None)
                with calls.bind(identity, "apply_work_item_changes"):
                    written = calls.call_id(writer, item)
                writer.execute(
                    "INSERT INTO usage_segments(run_id, session_id, agent_id, started_at,"
                    " ended_at, seconds, work_item_id, quality, provisional)"
                    " VALUES (?, ?, '', ?, ?, 1, ?, 'observed', 0)",
                    (run, session, stamp(0), stamp(1), item),
                )
            if written is not None:
                writes.append(written)

        def read() -> dict:
            if scope == "session":
                return usage.for_session(self.conn, session)
            return usage.for_item(self.conn, ref)

        self.conn.set_trace_callback(publish_after_segments)
        try:
            before = read()
        finally:
            self.conn.set_trace_callback(None)
        self.assertEqual(1, len(writes))
        self.assertFalse(self.conn.in_transaction)
        self.assertNotIn("mcp", before)
        self.assertEqual(0, before["agent_seconds"])
        after = read()
        self.assertEqual(1, after["mcp"]["writes"])
        self.assertEqual(0, after["mcp"]["without_usage"])
        self.assertEqual(1, after["agent_seconds"])

    def test_card_keeps_the_same_snapshot_while_its_writer_commits(self) -> None:
        self.assert_one_snapshot("work-item")

    def test_session_keeps_the_same_snapshot_while_its_writer_commits(self) -> None:
        self.assert_one_snapshot("session")

    def test_reads_preserve_the_callers_transaction_and_release_their_own_on_error(self) -> None:
        ref, item = self.item()
        self.conn.execute("BEGIN")
        with calls.bind(calls.verify_mcp({"sessionId": "inside"}, None), "apply_work_item_changes"):
            calls.call_id(self.conn, item)
        self.assertEqual(1, usage.for_item(self.conn, ref)["mcp"]["writes"])
        self.assertEqual(1, usage.for_session(self.conn, "inside")["mcp"]["writes"])
        with self.assertRaises(model.PlanningError):
            usage.for_item(self.conn, "missing")
        self.assertTrue(self.conn.in_transaction)
        self.conn.rollback()
        self.assertNotIn("mcp", usage.for_item(self.conn, ref))
        with self.assertRaises(model.PlanningError):
            usage.for_item(self.conn, "missing")
        self.assertFalse(self.conn.in_transaction)
