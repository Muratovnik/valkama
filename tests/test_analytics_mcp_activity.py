"""Observed MCP calls remain countable independently of transcript coverage and identity."""

from __future__ import annotations

import datetime as dt
import json
import uuid
from unittest import mock

from server import mcp_surface
from server.analytics import api, usage
from server.planning import calls
from server.planning import service as planning
from server.projects import project_registry
from tests.analytics_fixtures import DAY, START, UsageStore, day, stamp
from tests.registry_fixtures import registry_bytes, space_entry


class McpActivityTests(UsageStore):
    def write(
        self,
        second: float,
        session: str | None,
        item: str | None = None,
        *,
        transport: str | None = None,
        identity: str = calls.CLAUDE_PAIR,
        tool: str = "update_work_item",
        client: str | None = "example-client",
    ) -> None:
        unconfirmed = identity in (calls.MCP, calls.CODEX_META_MISMATCH)
        state = calls.UNCONFIRMED if unconfirmed else calls.CONFIRMED
        self.conn.execute(
            "INSERT INTO execution_events(event_uid,kind,identity_state,identity_source,"
            "received_at,client,tool,session_id,source,work_item_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                str(uuid.uuid4()),
                calls.KIND,
                state,
                identity,
                stamp(second),
                client,
                tool,
                session,
                transport,
                item,
            ),
        )

    def activity(self, **filters: str) -> dict:
        query = {"from": day(0), "to": day(1), **filters}
        parameters = {key: [value] for key, value in query.items()}
        answer = api.handle_get(self.conn, api.MCP_ACTIVITY_PATH, parameters)
        assert answer is not None
        status, body = answer
        self.assertEqual(200, status)
        self.assertEqual(api.ANALYTICS_API_INTERFACE, body["interface_version"])
        return body["activity"]

    def test_only_mcp_writes_count_and_unproved_names_never_become_sessions(self) -> None:
        ref, item = self.item()
        self.write(0, "observed", item, transport="mcp-tunnel")
        self.write(1, "observed", item, client="other-client")
        self.write(2, "claimed-private-id", item, identity=calls.CODEX_META_MISMATCH)
        self.write(3, None, identity=calls.MCP, transport="mcp-tunnel", client=None)
        for source in (calls.BROWSER, calls.CLI, calls.VALKAMA, calls.LAUNCH):
            self.write(4, "unrelated", item, identity=source, tool="ignored")
        self.write(DAY, "next-day", item)
        report = self.activity()
        self.assertEqual(
            {
                "writes": 4,
                "sessions": 1,
                "pairs": 1,
                "measured_pairs": 0,
                "partial_sessions": 0,
                "without_usage": 1,
                "unconfirmed_writes": 2,
                "tunnel_writes": 2,
                "first_at": stamp(0),
                "last_at": stamp(3),
            },
            report["total"],
        )
        self.assertEqual([{"tool": "update_work_item", "writes": 4}], report["tools"])
        self.assertNotIn("claimed-private-id", json.dumps(report))
        self.assertEqual(
            [(None, None, None, 1), (None, ref, "example-client", 1), ("observed", ref, None, 2)],
            [
                (row["session_id"], row["reference"], row["client"], row["writes"])
                for row in report["rows"]
            ],
        )
        self.assertEqual(0, self.activity(executor="claimed-private-id")["total"]["writes"])
        self.assertEqual(2, self.activity(none="executor")["total"]["writes"])

    def test_unverified_calls_in_one_task_keep_their_writes_without_creating_a_session(
        self,
    ) -> None:
        _, item = self.item()
        self.write(1, None, item, identity=calls.MCP, client=None)
        self.write(1, "claimed", item, identity=calls.CODEX_META_MISMATCH, client="example")
        report = self.activity(none="executor")
        (row,) = report["rows"]
        self.assertEqual((None, None), (row["session_id"], row["client"]))
        self.assertEqual(0, row["sessions"])
        self.assertEqual(0, row["without_usage"])
        self.assertEqual(2, row["unconfirmed_writes"])
        self.assertEqual(2, row["writes"])

    def test_late_journal_matches_only_the_same_session_item_and_period(self) -> None:
        _, item = self.item()
        _, other = self.item()
        self.write(10, "morning", item, transport="mcp-tunnel")
        self.write(20, "morning", other)
        self.write(30, "afternoon", item)
        self.segment("morning", -10, 0, item=item)
        self.segment("morning", DAY, DAY + 10, item=item)
        self.segment("morning", 10, 11)
        self.segment("unrelated", 10, 11, item=item)
        self.assertEqual(2, self.activity()["total"]["without_usage"])

        measured = self.segment("morning", 0, 0, item=item)
        same = self.segment("morning", 10, 11, item=item)
        report = self.activity()
        self.assertEqual(3, report["total"]["writes"])
        self.assertEqual(1, report["total"]["without_usage"])
        self.assertEqual(3, report["total"]["pairs"])
        self.assertEqual(1, report["total"]["measured_pairs"])
        self.assertEqual(1, report["total"]["partial_sessions"])
        rows = {(row["session_id"], row["work_item_id"]): row for row in report["rows"]}
        self.assertEqual(0, rows["morning", item]["without_usage"])
        self.assertEqual(1, rows["morning", other]["without_usage"])
        self.assertEqual(1, self.activity(work_item=other)["total"]["without_usage"])

        self.conn.execute("DELETE FROM usage_segments WHERE id IN (?, ?)", (same, measured))
        self.assertEqual(2, self.activity()["total"]["without_usage"])
        self.assertEqual(3, self.activity()["total"]["writes"])

    def test_filters_use_the_tasks_projects_and_only_a_proven_cardless_place(self) -> None:
        _, goal = self.item("Goal", kind="goal")
        _, alpha = self.item(projects=["alpha"], parent=goal)
        _, beta = self.item(projects=["beta"])
        _, bare = self.item()
        self.session("placed", self.alpha_root, client="codex")
        self.write(1, "one", alpha)
        self.write(2, "two", beta)
        self.write(3, "three", bare)
        self.write(4, "placed")
        self.write(5, "placed", identity=calls.CODEX_META_MISMATCH)
        self.write(6, None, "missing-card", identity=calls.MCP)
        self.assertEqual(2, self.activity(project="alpha")["total"]["writes"])
        self.assertEqual(3, self.activity(project="alpha,beta")["total"]["writes"])
        self.assertEqual(1, self.activity(none="project")["total"]["writes"])
        self.assertEqual(2, self.activity(none="work_item")["total"]["writes"])
        self.assertEqual(1, self.activity(executor="placed", none="work_item")["total"]["writes"])
        self.assertEqual(1, self.activity(project="alpha", work_item=alpha)["total"]["writes"])
        self.assertEqual(0, self.activity(project="beta", work_item=alpha)["total"]["writes"])
        self.assertEqual(1, self.activity(work_item=goal)["total"]["writes"])
        self.assertEqual(3, self.activity(space="MAIN")["total"]["writes"])
        self.assertEqual(1, self.activity(space="MAIN", project="alpha")["total"]["writes"])
        with self.assertRaises(usage.UsageQueryError):
            self.activity(space="missing-space")

    def test_a_space_includes_linked_projects_but_never_an_unproved_place(self) -> None:
        planning.create_planning_space(self.conn, name="Beta", key="BETA")
        alpha = space_entry(self.conn, "alpha", self.alpha_root, "MAIN")
        beta = space_entry(self.conn, "beta", self.beta_root, "BETA")
        listed = registry_bytes([alpha, beta])
        with mock.patch.object(project_registry, "_read_registry_bytes", return_value=listed):
            foreign = planning.create_work_item(self.conn, space="BETA", title="Foreign")
            planning.update_work_item(
                self.conn, foreign["work_item_id"], projects=["alpha", "beta"]
            )
            self.session("alpha-place", self.alpha_root, client="codex")
            self.session("beta-place", self.beta_root, client="codex")
            self.write(0, "observed", foreign["work_item_id"])
            self.write(1, "alpha-place")
            self.write(2, "beta-place")
            self.write(3, "alpha-place", identity=calls.CODEX_META_MISMATCH)
            report = self.activity(space="MAIN")
            self.assertEqual(2, report["total"]["writes"])
            visible = {row["session_id"] for row in report["rows"]}
            self.assertEqual({"observed", "alpha-place"}, visible)
            self.assertEqual(2, self.activity(space="MAIN", project="alpha")["total"]["writes"])
            self.assertEqual(0, self.activity(space="MAIN", project="beta")["total"]["writes"])

    def test_the_period_uses_the_callers_midnight_and_includes_only_its_left_edge(self) -> None:
        self.write(-3600.001, "prior")
        self.write(-3600, "opening")
        self.write(DAY - 3600 - 0.001, "closing")
        self.write(DAY - 3600, "next")
        report = self.activity(utc_offset="60")
        self.assertEqual(
            {"from": day(0) + "T00:00:00+01:00", "to": day(1) + "T00:00:00+01:00"},
            report["period"],
        )
        self.assertEqual(["closing", "opening"], [row["session_id"] for row in report["rows"]])
        narrow = {"from": stamp(-3600).replace(".000Z", ".000001Z"), "to": stamp(-3599)}
        self.assertEqual(0, self.activity(**narrow)["total"]["writes"])

    def test_legacy_child_resolves_only_when_its_parent_is_unambiguous(self) -> None:
        ref, item = self.item()
        self.write(1, "child", item, identity=calls.CODEX_META)
        self.write(2, "child", item, identity=calls.CLAUDE_PAIR)
        self.segment("parent", 2, 3, item=item, agent="child")
        self.conn.execute("UPDATE usage_runs SET client='codex'")
        report = self.activity(executor="parent")
        self.assertEqual(1, report["total"]["measured_pairs"])
        self.assertEqual([{"id": item, "reference": ref}], report["choices"]["items"])
        self.assertEqual(1, self.activity(executor="child")["total"]["writes"])
        self.add_run("sibling", "child")
        self.conn.execute("UPDATE usage_runs SET client='codex'")
        self.assertEqual(0, self.activity(executor="parent")["total"]["writes"])

    def test_only_tasks_with_evidence_of_change_count_once_per_period(self) -> None:
        ref, _ = self.item()
        meta = {"sessionId": "test", "callId": "same"}
        for _ in range(2):
            mcp_surface.run_tool_call(
                self.conn,
                "apply_work_item_changes",
                {"id": ref, "author": "Tester", "comment": {"body": "ok"}},
                meta=meta,
            )
        for _ in range(2):
            attempt = mcp_surface.run_tool_call(
                self.conn,
                "claim_ready_work_item",
                {"space": "MAIN", "label": "not-on-any-task", "author": "Agent"},
                meta=meta,
                via_tunnel=True,
            )
            assert isinstance(attempt, dict)
            self.assertIsNone(attempt["work_item"])
        now = dt.date.fromisoformat(
            self.conn.execute(
                "SELECT substr(min(received_at),1,10) FROM execution_events WHERE session_id='test'"
            ).fetchone()[0]
        )
        report = self.activity(
            **{"from": now.isoformat(), "to": (now + dt.timedelta(days=2)).isoformat()}
        )
        self.assertEqual(4, report["total"]["writes"])
        self.assertEqual(2, report["total"]["tunnel_writes"])
        self.assertEqual(1, report["changed_items"])
        self.assertEqual(1, report["total"]["pairs"])
        for row in report["rows"]:
            self.assertIsNone(row["client"])
        self.assertEqual(0, self.activity()["changed_items"])

    def test_a_session_level_measurement_does_not_cover_a_task(self) -> None:
        _, item = self.item()
        self.write(1, "both", item)
        self.write(2, "both")
        self.segment("both", 0, 4)
        total = self.activity()["total"]
        self.assertEqual(
            (1, 0, 1), (total["pairs"], total["measured_pairs"], total["without_usage"])
        )

    def test_another_client_with_the_same_id_cannot_cover_a_task(self) -> None:
        _, item = self.item()
        self.write(0, "collision", item, identity=calls.CODEX_META)
        self.segment("collision", 0, 1, item=item)
        self.assertEqual(0, self.activity()["total"]["measured_pairs"])
        self.conn.execute("UPDATE usage_runs SET client='codex'")
        self.assertEqual(1, self.activity()["total"]["measured_pairs"])

    def test_both_client_families_on_one_task_need_their_own_usage(self) -> None:
        _, item = self.item()
        self.write(0, "collision", item, identity=calls.CODEX_META)
        self.write(1, "collision", item, identity=calls.CLAUDE_PAIR)
        self.segment("collision", 0, 1, item=item)
        report = self.activity()
        self.assertEqual(1, len(report["rows"]))
        for record in (report["total"], report["rows"][0]):
            self.assertEqual(2, record["pairs"])
            self.assertEqual(1, record["measured_pairs"])
            self.assertEqual(1, record["partial_sessions"])

    def test_tunnel_reads_require_whole_global_minutes(self) -> None:
        self.assertEqual(0, self.activity()["tunnel_reads"])
        self.assertEqual(0, self.activity()["tunnel_missed"])
        with mock.patch("server.analytics.uses.tunnel_missed", return_value=2):
            self.assertEqual(2, self.activity()["tunnel_missed"])
            self.assertIsNone(self.activity(executor="named")["tunnel_missed"])
        first = int(START.timestamp()) // 60
        self.conn.executemany(
            "INSERT INTO analytics_tunnel_reads(minute, count) VALUES (?, ?)",
            ((first - 1, 13), (first, 2), (first + 1, 3), (first + DAY // 60, 7)),
        )
        self.assertEqual(5, self.activity()["tunnel_reads"])
        self.assertEqual(2, self.activity(**{"from": stamp(0), "to": stamp(60)})["tunnel_reads"])
        for filters in (
            {"space": "MAIN"},
            {"project": "alpha"},
            {"work_item": "unknown"},
            {"executor": "named"},
            {"none": "executor"},
            {"from": stamp(0.001)},
            {"to": stamp(DAY - 0.001)},
        ):
            with self.subTest(filters=filters):
                self.assertIsNone(self.activity(**filters)["tunnel_reads"])

    def test_limit_is_on_group_rows_only_and_invalid_filters_are_refused(self) -> None:
        for index in range(102):
            self.write(index, f"actor-{index}", tool="observe" if index % 2 else "change")
        report = self.activity()
        self.assertTrue(report["truncated"])
        self.assertIn("actor-0", report["choices"]["executors"])
        self.assertEqual(102, report["total"]["writes"])
        self.assertEqual(102, report["total"]["sessions"])
        self.assertEqual(102, report["total"]["without_usage"])
        self.assertEqual(100, len(report["rows"]))
        self.assertEqual("actor-101", report["rows"][0]["session_id"])
        self.assertEqual("actor-2", report["rows"][-1]["session_id"])
        self.assertEqual(
            [{"tool": "change", "writes": 51}, {"tool": "observe", "writes": 51}], report["tools"]
        )
        selected = self.activity(executor="actor-0")
        self.assertFalse(selected["truncated"])
        self.assertEqual(1, selected["total"]["writes"])
        self.assertEqual(report["choices"], selected["choices"])
        for invalid in (
            {"model": "unobservable"},
            {"none": "model"},
            {"project": "a,"},
            {"data_scope_id": "other"},
        ):
            errors = (api.AnalyticsHttpError, usage.UsageQueryError)
            with self.subTest(invalid=invalid), self.assertRaises(errors):
                self.activity(**invalid)
