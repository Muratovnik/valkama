"""`GET /api/analytics/usage` on the real HTTP surface, held to the per-item read beside it."""

from __future__ import annotations

import datetime as dt
import http.client
import json
import os
import socket
import sqlite3
import threading
from typing import Any
from unittest import mock
from urllib.parse import urlencode

from server import http_surface, mcp_surface, store, store_lock
from server.analytics import api, usage
from server.projects import project_registry
from tests.analytics_fixtures import HOUR, UsageStore, day
from tests.registry_fixtures import registry_bytes, space_entry

ITEM_USAGE = "/api/planning/work-item/usage"
#: What differs between two answers for reasons that are not the route's.
_PER_ANSWER = {"date", "content-length"}


class AnalyticsHttpTests(UsageStore):
    def setUp(self) -> None:
        super().setUp()
        self.reference, item = self.item()
        self.session("s-1")
        self.segment("s-1", 0, HOUR, item=item, organization="org-a")
        self.segment("s-1", HOUR, 2 * HOUR, agent="worker")
        self.server = http_surface.PlatformHTTPServer(
            ("127.0.0.1", 0), http_surface.Handler, token_path=self.root / "installation-token"
        )
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 3)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.authority = f"127.0.0.1:{self.server.server_port}"

    def get(
        self, path: str, headers: dict[str, str] | None = None, host: str | None = None
    ) -> tuple[int, dict[str, str], dict]:
        client = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=60)
        try:
            client.putrequest("GET", path, skip_host=True)
            client.putheader("Host", self.authority if host is None else host)
            for name, value in (headers or {}).items():
                client.putheader(name, value)
            client.endheaders()
            response = client.getresponse()
            raw = response.read()
            found = {name.casefold(): value for name, value in response.getheaders()}
        finally:
            client.close()
        return response.status, found, json.loads(raw) if raw.startswith(b"{") else {}

    def browser(self) -> dict[str, str]:
        return {
            "Origin": f"http://{self.authority}",
            "Sec-Fetch-Site": "same-origin",
            "X-Valkama-Session": self.server.security_context.browser_session_token,
        }

    @staticmethod
    def usage_path(**parameters: str) -> str:
        return f"{api.USAGE_PATH}?{urlencode(parameters)}"

    def test_a_browser_and_an_agent_read_the_same_answer(self) -> None:
        path = self.usage_path(**{"from": day(0), "to": day(1), "group_by": "work_item,account"})
        browser = self.get(path, self.browser())
        agent = self.get(path)
        self.assertEqual(200, browser[0])
        self.assertEqual(200, agent[0])
        self.assertEqual(browser[2], agent[2])
        self.assertEqual(api.ANALYTICS_API_INTERFACE, agent[2]["interface_version"])
        usage = agent[2]["usage"]
        self.assertEqual(2 * HOUR, usage["total"]["agent_seconds"])
        self.assertEqual(
            {self.reference, None},
            {row["group"]["work_item"]["reference"] for row in usage["rows"]},
        )

    def test_pages_opened_together_do_not_each_wait_for_a_computation_of_their_own(self) -> None:
        path = self.usage_path(**{"from": day(0), "to": day(1), "group_by": "work_item"})
        reading, go_on = threading.Event(), threading.Event()
        collect, follow = usage._collect, self.server.shared_reads.follow
        followed = threading.Semaphore(0)
        answers: list[dict] = []

        def slow(*arguments: Any, **named: Any) -> Any:
            reading.set()
            go_on.wait(5)
            return collect(*arguments, **named)

        def counted(*arguments: Any, **named: Any) -> Any:
            followed.release()
            return follow(*arguments, **named)

        def page() -> None:
            answers.append(self.get(path)[2]["usage"]["total"])

        with (
            mock.patch.object(usage, "_collect", side_effect=slow) as collected,
            mock.patch.object(self.server.shared_reads, "follow", counted),
        ):
            pages = [threading.Thread(target=page) for _ in range(5)]
            pages[0].start()
            self.assertTrue(reading.wait(5))
            for each in pages[1:]:
                each.start()
            for _ in pages:
                self.assertTrue(followed.acquire(timeout=5))
            go_on.set()
            for each in pages:
                each.join(10)
        self.assertEqual(5, len(answers))
        self.assertEqual(2 * HOUR, answers[0]["agent_seconds"])
        self.assertTrue(all(answer == answers[0] for answer in answers))
        # Two, unless a page's thread was held up between its question and its wait.
        self.assertLess(collected.call_count, 5)

    def test_an_unavailable_socket_probe_keeps_the_requested_answer(self) -> None:
        path = self.usage_path(**{"from": day(0), "to": day(1), "group_by": "work_item"})
        headers = self.browser() | {"X-Valkama-Cancel-On-Close": "1"}
        for error in (ValueError("filedescriptor out of range"), OSError("poll unavailable")):
            with self.subTest(error=error), mock.patch.object(http_surface, "select") as probe:
                probe.select.side_effect = error
                status, _, answer = self.get(path, headers)
                probe.select.assert_called()
                self.assertEqual(200, status)
                self.assertEqual(2 * HOUR, answer["usage"]["total"]["agent_seconds"])

    def test_only_an_opted_in_read_leaves_the_queue_when_its_client_closes(self) -> None:
        path = self.usage_path(**{"from": day(0), "to": day(1), "group_by": "work_item"})
        for marker in (None, "0", "1"):
            headers = self.browser()
            if marker is not None:
                headers["X-Valkama-Cancel-On-Close"] = marker
            with (
                self.subTest(marker=marker),
                mock.patch.object(usage, "query", mock.ThreadingMock(wraps=usage.query)) as asked,
                mock.patch.object(usage, "_collect", wraps=usage._collect) as collected,
            ):
                client = http.client.HTTPConnection(self.authority, timeout=60)
                try:
                    with usage._ONE_AT_A_TIME:
                        client.request("GET", path, headers=headers)
                        asked.wait_until_called(timeout=5)
                        assert client.sock is not None
                        client.sock.shutdown(socket.SHUT_WR)
                    if marker == "1":
                        with self.assertRaises(http.client.RemoteDisconnected):
                            client.getresponse()
                        collected.assert_not_called()
                    else:
                        # A one-way shutdown can mean the caller is still reading the answer.
                        response = client.getresponse()
                        self.assertEqual(200, response.status)
                        self.assertEqual(
                            2 * HOUR, json.loads(response.read())["usage"]["total"]["agent_seconds"]
                        )
                        collected.assert_called_once()
                    collected.reset_mock()
                    self.assertEqual(200, self.get(path, headers)[0])
                    collected.assert_called_once()
                finally:
                    client.close()

    def test_a_real_mcp_edit_is_visible_to_the_browser_before_any_journal_arrives(self) -> None:
        before = dt.datetime.now(dt.UTC).replace(second=0, microsecond=0)
        mcp_surface.run_tool_call(
            self.conn,
            "apply_work_item_changes",
            {"id": self.reference, "comment": {"body": "private fixture text"}},
            meta={"sessionId": "browser-fixture-session", "callId": "one-call"},
            via_tunnel=True,
        )
        mcp_surface.run_tool_call(
            self.conn,
            "get_work_item",
            {"id": self.reference},
            meta={"sessionId": "browser-fixture-session", "callId": "read-call"},
            via_tunnel=True,
        )
        after = dt.datetime.now(dt.UTC).replace(second=0, microsecond=0) + dt.timedelta(minutes=1)
        period = urlencode({"from": before.isoformat(), "to": after.isoformat()})
        status, _, body = self.get(f"{api.MCP_ACTIVITY_PATH}?{period}", self.browser())
        self.assertEqual(200, status)
        self.assertEqual(1, body["activity"]["total"]["writes"])
        self.assertEqual(1, body["activity"]["total"]["without_usage"])
        self.assertEqual(1, body["activity"]["total"]["tunnel_writes"])
        self.assertEqual(1, body["activity"]["tunnel_reads"])
        (row,) = body["activity"]["rows"]
        self.assertEqual(
            ("browser-fixture-session", self.reference), (row["session_id"], row["reference"])
        )
        self.assertNotIn("private fixture text", json.dumps(body))

    def test_its_headers_and_its_security_are_the_per_item_reads(self) -> None:
        ours = self.usage_path(**{"from": day(0), "to": day(1)})
        theirs = f"{ITEM_USAGE}?{urlencode({'id': self.reference})}"
        for name, headers, host in (
            ("browser", self.browser(), None),
            ("agent", {}, None),
            (
                "foreign origin",
                {"Origin": "http://evil.test", "Sec-Fetch-Site": "cross-site"},
                None,
            ),
            ("foreign host", {}, "evil.test"),
            ("no host", {}, ""),
        ):
            with self.subTest(name):
                mine, neighbour = self.get(ours, headers, host), self.get(theirs, headers, host)
                self.assertEqual(neighbour[0], mine[0])
                self.assertEqual(
                    {k: v for k, v in neighbour[1].items() if k not in _PER_ANSWER},
                    {k: v for k, v in mine[1].items() if k not in _PER_ANSWER},
                )

    def test_a_refusal_has_the_neighbouring_reads_shape(self) -> None:
        neighbour = self.get(ITEM_USAGE)
        self.assertEqual(400, neighbour[0])
        for parameters in (
            {"to": day(1)},
            {"from": day(1), "to": day(0)},
            {"from": day(0), "to": day(1), "group_by": "colour"},
            {"from": day(0), "to": day(1), "utc_offset": "3h"},
        ):
            with self.subTest(parameters):
                status, headers, body = self.get(self.usage_path(**parameters))
                self.assertEqual(400, status)
                self.assertEqual(neighbour[1]["content-type"], headers["content-type"])
                self.assertEqual(set(neighbour[2]), set(body))
                self.assertEqual(set(neighbour[2]["error"]), set(body["error"]))
                self.assertEqual("invalid_request", body["error"]["code"])

    def test_a_read_writes_nothing_to_the_store(self) -> None:
        watcher = sqlite3.connect(store.db_path())
        self.addCleanup(watcher.close)

        def state() -> tuple:
            version = watcher.execute("PRAGMA data_version").fetchone()[0]
            counts = tuple(
                watcher.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                for table in ("usage_runs", "usage_segments", "sessions", "work_items")
            )
            return version, counts

        before = state()
        path = self.usage_path(
            **{"from": day(0), "to": day(1), "group_by": "project,executor", "compare": "true"}
        )
        self.assertEqual(200, self.get(path, self.browser())[0])
        self.assertEqual(200, self.get(path)[0])
        self.assertEqual(400, self.get(self.usage_path(**{"from": day(0)}))[0])
        self.assertEqual(before, state())

    def test_a_read_waits_for_no_other_open_of_the_store(self) -> None:
        """The page sends its reads at once. Each used to open the store through the
        whole bring-up under the migration lock, so they were answered one after
        another; a read of a current store now answers while that lock is held."""

        entered, release = threading.Event(), threading.Event()

        def bring_up() -> None:
            with store_lock.migration_lock(store.db_path()):
                entered.set()
                release.wait(10)

        holder = threading.Thread(target=bring_up)
        holder.start()
        try:
            self.assertTrue(entered.wait(5))
            usage = self.get(self.usage_path(**{"from": day(0), "to": day(1)}), self.browser())
            item = self.get(f"{ITEM_USAGE}?{urlencode({'id': self.reference})}")
        finally:
            release.set()
            holder.join(10)
        self.assertEqual(200, usage[0])
        self.assertEqual(2 * HOUR, usage[2]["usage"]["total"]["agent_seconds"])
        self.assertEqual(200, item[0])

    def test_skill_profile_reads_one_registered_root_for_the_browser_only(self) -> None:
        path = api.SKILL_PROFILE_PATH
        request = path + "?project=alpha"
        self.assertEqual(403, self.get(request)[0])
        self.assertEqual(403, self.get(request, {"Sec-Fetch-Site": "cross-site"})[0])
        for query in ("", "?project=", "?project=alpha&root=beta", "?project=alpha&project=beta"):
            with self.subTest(query=query):
                self.assertEqual(400, self.get(path + query, self.browser())[0])
        self.assertEqual(404, self.get(request, self.browser())[0])
        registry = registry_bytes([space_entry(self.conn, "alpha", self.alpha_root, "MAIN")])
        self.alpha_root.mkdir(parents=True)
        client = self.root / "example-client"
        client.mkdir()
        with (
            mock.patch.object(project_registry, "_read_registry_bytes", return_value=registry),
            mock.patch.dict(
                os.environ, {"CODEX_HOME": str(client), "CLAUDE_CONFIG_DIR": str(client)}
            ),
        ):
            status, headers, body = self.get(request, self.browser())
            self.assertEqual(404, self.get(path + "?project=beta", self.browser())[0])
        self.assertEqual(200, status)
        self.assertEqual("no-store", headers["cache-control"])
        self.assertEqual(api.ANALYTICS_API_INTERFACE, body["interface_version"])
        self.assertEqual("alpha", body["profile"]["project"])
        self.assertEqual(["claude", "codex"], [row["client"] for row in body["profile"]["clients"]])

    def test_another_path_under_it_is_not_found(self) -> None:
        self.assertEqual(404, self.get("/api/analytics/usage/extra")[0])
        self.assertEqual(404, self.get("/api/analytics")[0])
