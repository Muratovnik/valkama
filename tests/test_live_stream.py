"""How the live-work frame arrives: an event of its own in a stream a page already has.

From the connection contract ("How it arrives"): a `view=planning` stream carries the
frame as `event: live` beside the space's read model, and `view=live` carries only
that event and takes no scope. A stream sends the frame when it opens and again only
when it differs from the one sent last; it computes it at most once every two seconds
and at its 60-second reread.
"""

from __future__ import annotations

import http.client
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from server import http_surface, store, watchers
from server.planning import live_frame, service, views
from server.projects import project_registry
from server.shared_reads import SharedReads
from tests.registry_fixtures import registry_bytes


class LiveFramesTests(unittest.TestCase):
    """The pacing alone, on a clock the test moves."""

    def setUp(self) -> None:
        self.now = 100.0
        self.frames = http_surface.LiveFrames(clock=lambda: self.now)
        self.payload = '{"spaces": [], "elsewhere": 0}'
        self.computed = 0

    def compute(self) -> str:
        self.computed += 1
        return self.payload

    def test_the_frame_is_sent_when_the_stream_opens(self) -> None:
        self.assertEqual(
            b'event: live\ndata: {"spaces": [], "elsewhere": 0}\n\n',
            self.frames.frame(self.compute),
        )

    def test_nothing_is_computed_until_something_changed(self) -> None:
        self.frames.frame(self.compute)
        self.now += 60
        self.assertIsNone(self.frames.frame(self.compute))
        self.assertEqual(1, self.computed)

    def test_an_unchanged_frame_is_computed_and_not_sent(self) -> None:
        self.frames.frame(self.compute)
        self.now += 60
        self.frames.changed()
        self.assertIsNone(self.frames.frame(self.compute))
        self.assertEqual(2, self.computed)

    def test_a_change_within_two_seconds_waits_for_them_and_then_sends(self) -> None:
        self.frames.frame(self.compute)
        self.payload = '{"spaces": [], "elsewhere": 1}'
        self.now += 1.9
        self.frames.changed()
        self.assertIsNone(self.frames.frame(self.compute))
        self.assertEqual(1, self.computed, "not computed sooner than two seconds after the last")
        self.now += 0.1
        self.assertIn(b'"elsewhere": 1', self.frames.frame(self.compute) or b"")
        self.assertIsNone(self.frames.frame(self.compute), "computed once for one change")
        self.assertEqual(2, self.computed)


class LiveStreamTests(unittest.TestCase):
    """A real listener, read the way a browser's `EventSource` reads it."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        environment = mock.patch.dict(os.environ, {"VALKAMA_DB": str(root / "store.sqlite3")})
        environment.start()
        self.addCleanup(environment.stop)
        registry = mock.patch.object(
            project_registry, "_read_registry_bytes", return_value=registry_bytes([])
        )
        registry.start()
        self.addCleanup(registry.stop)
        conn = store.connect()
        try:
            service.create_planning_space(conn, name="Live", key="LIVE")
            self.reference = str(
                service.create_work_item(conn, space="LIVE", title="Pinned")["reference"]
            )
            service.pin_work_item(conn, self.reference, True)
            conn.commit()
        finally:
            conn.close()
        self.server = http_surface.PlatformHTTPServer(
            ("127.0.0.1", 0), http_surface.Handler, token_path=root / "installation-token"
        )
        # A stream's handler closes its store connection after it unsubscribes, so a
        # stream that has unsubscribed may still hold the store. Only non-daemon handler
        # threads make `server_close` wait for each of them to close its connection.
        self.server.daemon_threads = False
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.released)
        self.addCleanup(thread.join, 2)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def released(self) -> None:
        """The handler lets go of the store once it notices the closed socket."""

        deadline = time.monotonic() + 3
        while watchers.WATCHERS._queues and time.monotonic() < deadline:
            time.sleep(0.05)

    def open(self, path: str) -> http.client.HTTPResponse:
        client = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=60)
        self.addCleanup(client.close)
        client.request("GET", path)
        response = client.getresponse()
        self.addCleanup(response.close)
        return response

    def events(
        self, response: http.client.HTTPResponse, seconds: float
    ) -> list[tuple[str, object]]:
        """Each event the stream wrote within `seconds`, as its name and data; comments skipped."""

        found: list[tuple[str, object]] = []
        name = "message"
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            line = response.readline().decode()
            if line.startswith("event: "):
                name = line[7:].strip()
            elif line.startswith("data: "):
                found.append((name, json.loads(line[6:])))
                name = "message"
        return found

    def test_a_slow_subscriber_keeps_one_wakeup_and_hears_the_next_change(self) -> None:
        registry = watchers.Watchers()
        stream = registry.subscribe()
        for _ in range(10):
            registry.publish("changed")
        self.assertEqual("changed", stream.get_nowait())
        self.assertTrue(stream.empty())
        registry.publish("changed")
        self.assertEqual("changed", stream.get_nowait())

    def test_a_planning_stream_skips_unrelated_commits_then_sends_a_changed_item(self) -> None:
        handler = mock.Mock(headers={})
        handler.server.shared_reads = SharedReads()
        handler._open_store.return_value = store.connect()
        writer = store.connect()
        self.addCleanup(writer.close)
        ticks = iter(["unpin", "rename"])

        def wait(*, timeout: float) -> None:
            self.assertGreater(timeout, 0)
            match next(ticks, None):
                case "unpin":
                    service.pin_work_item(writer, self.reference, False)
                case "rename":
                    service.update_work_item(writer, self.reference, title="Renamed")
                case _:
                    raise BrokenPipeError
            writer.commit()

        with (
            mock.patch.object(watchers, "WATCHERS") as registry,
            mock.patch.object(views, "planning_payload", wraps=views.planning_payload) as build,
            mock.patch.object(
                http_surface, "read_model_text", wraps=http_surface.read_model_text
            ) as encode,
        ):
            registry.subscribe.return_value.get.side_effect = wait
            http_surface.Handler._stream_events(handler, "LIVE")
        models = [
            json.loads(data.split(b"data: ", 1)[1])
            for (data,), _ in handler.wfile.write.call_args_list
            if data.startswith(b"id:")
        ]
        self.assertEqual(["Pinned", "Renamed"], [m["work_items"][0]["title"] for m in models])
        self.assertEqual(2, build.call_count)
        self.assertEqual(2, encode.call_count)

    def test_two_pages_on_one_space_read_each_change_once_and_both_hear_it(self) -> None:
        with (
            mock.patch.object(views, "planning_payload", wraps=views.planning_payload) as build,
            mock.patch.object(live_frame, "frame", wraps=live_frame.frame) as live,
        ):
            pages = [self.open("/api/events?view=planning&space=LIVE") for _ in range(2)]
            for page in pages:
                self.assertEqual(["message", "live"], [n for n, _ in self.events(page, 0.8)])
            self.assertEqual((1, 1), (build.call_count, live.call_count))
            conn = store.connect()
            try:
                service.update_work_item(conn, self.reference, title="Renamed")
                conn.commit()
            finally:
                conn.close()
            for page in pages:
                heard = [data for name, data in self.events(page, 1.5) if name == "message"]
                self.assertEqual(1, len(heard))
                self.assertIn("Renamed", json.dumps(heard[0]))
            self.assertEqual(2, build.call_count)

    def test_a_live_stream_carries_only_the_frame(self) -> None:
        response = self.open("/api/events?view=live")
        self.assertEqual(200, response.status)
        ((name, frame),) = self.events(response, 1.0)
        self.assertEqual("live", name)
        assert isinstance(frame, dict)
        self.assertEqual([self.reference], [row["reference"] for row in frame["spaces"][0]["rows"]])

    def test_the_spaces_stream_names_each_space_s_projects(self) -> None:
        response = self.open("/api/events?view=spaces")
        self.assertEqual(200, response.status)
        ((_name, frame),) = self.events(response, 1.0)
        assert isinstance(frame, dict)
        (space,) = frame["planning_spaces"]
        # The registry binds no project to LIVE: none, rather than unknown.
        self.assertEqual(
            ("LIVE", [], None, "space"),
            (space["key"], space["projects"], space["default_project"], space["launch_place"]),
        )

    def test_a_live_stream_takes_no_scope(self) -> None:
        for query in ("project=live&data_scope_id=x&space_key=LIVE", "space_key=LIVE"):
            with self.subTest(query=query):
                response = self.open(f"/api/events?view=live&{query}")
                self.assertEqual(400, response.status)

    def test_a_planning_stream_carries_exactly_one_new_kind_of_event(self) -> None:
        response = self.open("/api/events?view=planning&space=LIVE")
        events = self.events(response, 1.0)
        self.assertEqual(["message", "live"], [name for name, _data in events])
        self.assertIn(self.reference, json.dumps(events[1][1]))

    def test_only_readers_asking_for_turns_receive_the_extended_frame(self) -> None:
        old: dict[str, object] = {"spaces": [], "elsewhere": []}
        extended = {**old, "turns": {"one": {"state": "working"}}}
        with mock.patch.object(http_surface.live_frame, "frame", return_value=extended):
            for view in ("live", "planning&space=LIVE"):
                for option, expected in (("", old), ("&turns=1", extended)):
                    with self.subTest(view=view, option=option):
                        response = self.open(f"/api/events?view={view}{option}")
                        self.assertEqual(expected, dict(self.events(response, 0.4))["live"])
                        response.close()

    def test_a_reread_sends_the_frame_only_when_it_changed(self) -> None:
        said = {"spaces": [], "elsewhere": 0}
        with (
            mock.patch.object(http_surface.live_frame, "frame", lambda _conn: said),
            mock.patch.object(http_surface, "STREAM_REREAD_SECONDS", 0.1),
            mock.patch.object(http_surface, "LIVE_FRAME_SECONDS", 0.1),
        ):
            response = self.open("/api/events?view=live")
            self.assertEqual([("live", said)], self.events(response, 1.5))
            said = {"spaces": [], "elsewhere": 3}
            self.assertEqual([("live", said)], self.events(response, 1.5))

    def test_a_pin_another_connection_writes_reaches_an_open_stream(self) -> None:
        response = self.open("/api/events?view=live")
        self.events(response, 0.6)
        conn = store.connect()
        try:
            service.pin_work_item(conn, self.reference, False)
            conn.commit()
        finally:
            conn.close()
        self.assertEqual([("live", {"spaces": [], "elsewhere": []})], self.events(response, 3.0))


if __name__ == "__main__":
    unittest.main()
