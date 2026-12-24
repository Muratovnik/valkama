"""`serve --on-demand`: one process that holds the port and becomes the server on one socket."""

from __future__ import annotations

import http.client
import json
import os
import runpy
import select
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from server import launcher, on_demand, processes, store
from server.ops import configuration, doctor
from server.planning import service
from tests.test_launcher import ARCHIVED, unpack_archive

ROOT = Path(__file__).resolve().parents[1]


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def _get(port: int, path: str = "/api/runtime", timeout: float = 60.0) -> tuple[int, str, bytes]:
    client = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        client.request("GET", path)
        response = client.getresponse()
        return response.status, response.getheader("Content-Type") or "", response.read()
    finally:
        client.close()


def _log_file(home: Path) -> Path:
    """Where the log of a process with this home and `LOCALAPPDATA` beneath it is."""

    if os.name == "nt":
        return home / "local" / "Valkama" / "on-demand.log"
    return home / ".local" / "share" / "valkama" / "on-demand.log"


def _wait_for_log(home: Path, text: str, *, seconds: float = 30.0) -> str:
    """Until the process has said `text`. A probe of the port would race its bind."""

    log = _log_file(home)
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if log.exists():
            written = log.read_text(encoding="utf-8")
            if text in written:
                return written
        time.sleep(0.02)
    raise AssertionError(f"never logged {text!r}: {log.exists() and log.read_text('utf-8')}")


def _run_with_client(home: Path, load: on_demand.Load) -> tuple[int, int]:
    """Queue a real client before entering the synchronous server loop.

    A failed log assertion in a connector thread must not leave the test thread
    waiting forever. Check the log after the handoff and bound the socket wait.
    """

    def bounded_poll(readers, writers, errors, timeout):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise AssertionError("the listener did not hand off the first connection")
        ready = select.select(readers, writers, errors, min(timeout, remaining))
        if timeout and not ready[0]:
            raise AssertionError("the queued connection was not accepted")
        return ready

    with (
        on_demand.bind(0) as listener,
        socket.create_connection(listener.getsockname(), timeout=5) as client,
        mock.patch.object(on_demand, "bind", return_value=listener),
        mock.patch.object(on_demand, "select") as polling,
    ):
        client.sendall(b"GET / HTTP/1.1\r\n\r\n")
        deadline = time.monotonic() + 5
        polling.select.side_effect = bounded_poll
        port = listener.getsockname()[1]
        status = on_demand.run(port, load=load)
        if listener.fileno() != -1:
            raise AssertionError("the server left its listening socket open")
    _wait_for_log(home, f"holding port {port}", seconds=1)
    return status, port


class AgreementTests(unittest.TestCase):
    """What this module spells itself, because importing the owner is what it avoids."""

    def test_its_constants_are_their_owners(self) -> None:
        self.assertEqual(configuration.DEFAULT_LISTENER_PORT, on_demand.DEFAULT_PORT)
        self.assertEqual(launcher.LAUNCHER_ENV, on_demand._LAUNCHER_ENV)
        self.assertEqual(launcher.MANIFEST_NAME, on_demand._MANIFEST_NAME)
        self.assertEqual(launcher.SCHEMA_VERSION, on_demand._LAUNCHER_SCHEMA_VERSION)
        self.assertEqual(launcher.SHIM_NAME, on_demand._SHIM_NAME)

    def test_its_failure_page_may_not_be_framed_any_more_than_the_app_s(self) -> None:
        from server import http_surface

        head = on_demand._LOAD_FAILED.split(b"\r\n\r\n", 1)[0].decode("ascii")
        fields = dict(line.split(": ", 1) for line in head.split("\r\n")[1:])
        self.assertTrue(http_surface._NOT_FRAMED)
        for name, value in http_surface._NOT_FRAMED.items():
            self.assertEqual(value, fields.get(name), name)

    def test_only_a_complete_local_presence_read_can_avoid_loading(self) -> None:
        request = b"GET /api/alerts/presence?hub=1&work_item=a HTTP/1.1\r\n"
        host = b"hOsT: 127.0.0.1:8673\r\n"
        complete = request + host + b"\r\n"
        self.assertTrue(on_demand._asks_presence(complete, 8673))
        for refused in (
            complete[:-1],
            complete.replace(b"GET ", b"POST "),
            complete.replace(b"HTTP/1.1", b"HTTP/1.0"),
            complete.replace(b"presence?", b"presence/other?"),
            complete.replace(b"work_item=a", b"work_item="),
            complete.replace(b"work_item=a", b"other_work_item=a"),
            complete.replace(b"8673", b"8688"),
            request + b"\r\n",
            request + host + host + b"\r\n",
        ):
            with self.subTest(refused=refused):
                self.assertFalse(on_demand._asks_presence(refused, 8673))

    def test_a_blank_first_item_is_left_to_the_server_for_refusal(self) -> None:
        for query in (
            b"work_item=&work_item=a",
            b"work%5Fitem=&work_item=a",
            b"work_item&work_item=a",
            b"work_item=#a",
        ):
            with self.subTest(query=query):
                request = (
                    b"GET /api/alerts/presence?" + query + b" HTTP/1.1\r\n"
                    b"Host: 127.0.0.1:8673\r\n\r\n"
                )
                self.assertFalse(on_demand._asks_presence(request, 8673))

    def test_only_its_exact_command_line_is_answered_here(self) -> None:
        with mock.patch.object(on_demand, "run", return_value=0) as run:
            self.assertEqual(0, on_demand.main(["--on-demand"]))
            run.assert_called_with(on_demand.DEFAULT_PORT, collect=False)
            self.assertEqual(0, on_demand.main(["--on-demand", "--port", "8673"]))
            run.assert_called_with(8673, collect=False)
            self.assertEqual(0, on_demand.main(["--on-demand", "--collect", "--port", "8673"]))
            run.assert_called_with(8673, collect=True)
            self.assertEqual(0, on_demand.main(["--port=8673", "--on-demand"]))
            run.assert_called_with(8673, collect=False)
            run.reset_mock()
            for refused in (
                ["--on-demand", "--port"],
                ["--on-demand", "--port", "x"],
                ["--on-demand", "--development-origin", "http://127.0.0.1:5173"],
                ["--on-demand", "--on-demand"],
                ["--on-demand", "--collect", "--collect"],
                ["--collect"],
            ):
                self.assertIsNone(on_demand.main(refused), refused)
            run.assert_not_called()


class LogTests(unittest.TestCase):
    """The file is the only witness at login, so losing a line to tidiness is the worst outcome."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        environment = mock.patch.dict(
            os.environ,
            {
                "USERPROFILE": directory.name,
                "HOME": directory.name,
                "LOCALAPPDATA": str(self.home / "local"),
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        os.environ.pop("XDG_DATA_HOME", None)

    def test_windowless_output_shares_a_line_buffered_log(self) -> None:
        process = mock.Mock(stdout=None, stderr=None)
        with mock.patch.object(on_demand, "sys", process):
            on_demand._give_output_a_home()
            with process.stderr as stream:
                self.assertIs(stream, process.stdout)
                stream.write("запуск\n")
                self.assertIn("запуск", _log_file(self.home).read_text(encoding="utf-8"))
                on_demand._give_output_a_home()
                self.assertIs(stream, process.stderr)

    def test_unavailable_log_keeps_an_existing_stream_and_redirects_the_missing_one(self) -> None:
        _log_file(self.home).mkdir(parents=True)
        for missing, existing in (("stderr", "stdout"), ("stdout", "stderr")):
            original = mock.Mock()
            process = mock.Mock(**{missing: None, existing: original})
            with self.subTest(missing=missing), mock.patch.object(on_demand, "sys", process):
                on_demand._give_output_a_home()
                with getattr(process, missing) as stream:
                    self.assertIs(original, getattr(process, existing))
                    self.assertEqual(os.devnull, stream.name)
                    stream.write("запуск\n")
                    stream.flush()
                on_demand._log("cannot write here")

    def test_it_stays_out_of_the_stores_home_and_beside_the_launchers_files(self) -> None:
        on_demand._log("said")
        self.assertIn("said", _log_file(self.home).read_text(encoding="utf-8"))
        self.assertFalse((self.home / ".valkama").exists())
        # `default_releases` resolves, which spells an 8.3 short TEMP in its long form.
        self.assertEqual(
            launcher.default_releases().parent, Path(on_demand.log_path()).parent.resolve()
        )

    def test_the_failure_page_names_a_configured_data_home_without_disclosing_it(self) -> None:
        private = self.home / "private-data"
        os.environ.pop("LOCALAPPDATA", None)
        os.environ["XDG_DATA_HOME"] = str(private)
        on_demand._log("said")
        self.assertTrue((private / "valkama" / "on-demand.log").is_file())
        # The listener builds the static error page at import, before loading
        # the server. Give it the same environment as the process writing the log.
        page = runpy.run_path(on_demand.__file__)["_LOAD_FAILED_BODY"]
        self.assertIn(b"XDG_DATA_HOME", page)
        self.assertNotIn(b"private-data", page)
        self.assertNotIn(b"~/.local/share", page)

    def test_a_long_log_moves_aside(self) -> None:
        log = _log_file(self.home)
        log.parent.mkdir(parents=True)
        log.write_bytes(b"x" * (on_demand._MAX_LOG_BYTES + 1))
        on_demand._log("after")
        self.assertEqual(
            on_demand._MAX_LOG_BYTES + 1, log.with_name(f"{log.name}.1").stat().st_size
        )
        self.assertIn("after", log.read_text(encoding="utf-8"))

    def test_a_log_that_cannot_move_still_takes_the_line(self) -> None:
        """Under `pythonw.exe` the server's stderr holds it open, and Windows refuses the move."""

        log = _log_file(self.home)
        log.parent.mkdir(parents=True)
        log.write_bytes(b"x" * (on_demand._MAX_LOG_BYTES + 1))
        with mock.patch("os.replace", side_effect=PermissionError("held")):
            on_demand._log("kept")
        self.assertIn("kept", log.read_text(encoding="utf-8"))


class RealProcessTests(unittest.TestCase):
    """The entry point as the shim runs it, with a throwaway home and store."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.imports = self.home / "imports.log"
        self.port = _free_port()
        self.environment = {
            **os.environ,
            "USERPROFILE": str(self.home),
            "HOME": str(self.home),
            "LOCALAPPDATA": str(self.home / "local"),
            "VALKAMA_DB": str(self.home / "store.sqlite3"),
            "VALKAMA_NO_TRAY": "1",
        }
        self.environment.pop(launcher.LAUNCHER_ENV, None)
        self.environment.pop("XDG_DATA_HOME", None)

    def start(self) -> subprocess.Popen:
        # `-X importtime` writes each module as it is imported, which is the record of
        # what the process has loaded at any moment without connecting to it.
        with self.imports.open("wb") as stream:
            process = subprocess.Popen(
                [
                    sys.executable,
                    "-X",
                    "importtime",
                    str(ROOT / "valkama.py"),
                    "serve",
                    "--on-demand",
                    "--port",
                    str(self.port),
                ],
                stdout=subprocess.DEVNULL,
                stderr=stream,
                env=self.environment,
                cwd=self.home,
            )
        self.addCleanup(process.wait, timeout=10)
        self.addCleanup(process.kill)
        return process

    def loaded(self) -> str:
        return self.imports.read_text(encoding="utf-8", errors="replace")

    def test_a_store_under_an_earlier_name_is_adopted_with_this_process_first(self) -> None:
        """A home made for this process would read as a store already adopted: an empty board."""

        with mock.patch.dict(os.environ, {"VALKAMA_DB": str(self.home / "seed" / "hub.sqlite3")}):
            (self.home / "seed").mkdir()
            conn = store.connect()
            service.create_planning_space(conn, name="Old", key="OLD")
            service.create_work_item(conn, space="OLD", title="A card from before the rename")
            conn.commit()
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            conn.close()
        (self.home / "seed").rename(self.home / ".agent-hub")
        del self.environment["VALKAMA_DB"]

        process = self.start()
        _wait_for_log(self.home, f"holding port {self.port}")
        self.assertFalse((self.home / ".valkama").exists())
        self.assertEqual(200, _get(self.port)[0])

        self.assertFalse((self.home / ".agent-hub").exists())
        adopted = self.home / ".valkama" / "valkama.sqlite3"
        reader = sqlite3.connect(f"file:{adopted.as_posix()}?mode=ro", uri=True)
        self.addCleanup(reader.close)
        titles = [row[0] for row in reader.execute("SELECT title FROM work_items")]
        self.assertEqual(["A card from before the rename"], titles)
        process.kill()

    def test_nothing_of_the_server_loads_until_the_first_connection(self) -> None:
        self.start()
        _wait_for_log(self.home, f"holding port {self.port}")
        time.sleep(0.2)
        before = self.loaded()
        self.assertIn("server.on_demand", before)
        for module in ("server.http_surface", "server.cli", "server.store", "server.launcher"):
            self.assertNotIn(module, before)

        status, kind, body = _get(self.port)
        self.assertEqual(200, status)
        self.assertIn("application/json", kind)
        self.assertIn("identity", json.loads(body))
        self.assertIn("server.http_surface", self.loaded())
        # It is now an ordinary server on the same socket, and the log says how long that took.
        self.assertEqual(200, _get(self.port)[0])
        _wait_for_log(self.home, "serving after")

    def test_a_sender_asking_about_presence_leaves_it_holding_the_port(self) -> None:
        """What each toast does to this port. A wake here costs megabytes until logout."""

        self.start()
        _wait_for_log(self.home, f"holding port {self.port}")
        reads = ("/api/alerts/presence?work_item=abc", "/api/alerts/presence?work_item=a&hub=1")
        for path in reads:
            status, kind, body = _get(self.port, path, timeout=5.0)
            self.assertEqual(200, status)
            self.assertIn("application/json", kind)
            self.assertIs(False, json.loads(body)["visible"])
        time.sleep(0.2)
        self.assertNotIn("server.http_surface", self.loaded())
        self.assertFalse((self.home / "store.sqlite3").exists())

        # The loaded server gives the same answer to the same read.
        self.assertEqual(200, _get(self.port)[0])
        self.assertEqual(body, _get(self.port, reads[-1])[2])

    def test_any_other_request_still_loads_the_server_and_gets_its_answer(self) -> None:
        """The stub's one exception must not swallow what the server has to refuse."""

        own_host = b"Host: 127.0.0.1:{port}\r\n"
        cases: tuple[tuple[bytes, int], ...] = (
            (b"GET /api/runtime HTTP/1.1\r\n" + own_host + b"\r\n", 200),
            (b"GET /api/alerts/presence HTTP/1.1\r\n" + own_host + b"\r\n", 400),
            (b"GET /api/alerts/presence?work_item= HTTP/1.1\r\n" + own_host + b"\r\n", 400),
            (b"GET /api/alerts/presence?work_item=a HTTP/1.1\r\nHost: evil.example\r\n\r\n", 400),
            (b"GET /api/alerts/presence?work_item=a HTTP/1.1\r\n\r\n", 400),
            (
                b"GET /api/alerts/presence?work_item=a HTTP/1.1\r\n"
                + own_host
                + b"Host: 127.0.0.1:1\r\n\r\n",
                400,
            ),
        )
        for request, status in cases:
            with self.subTest(request=request):
                self.port = _free_port()
                self.imports = self.home / f"imports-{self.port}.log"
                process = self.start()
                _wait_for_log(self.home, f"holding port {self.port}")
                with socket.create_connection(("127.0.0.1", self.port), timeout=60) as client:
                    client.sendall(request.replace(b"{port}", str(self.port).encode()))
                    answer = client.makefile("rb").readline()
                self.assertEqual(status, int(answer.split()[1]), answer)
                self.assertIn("server.http_surface", self.loaded())
                process.kill()
                process.wait(timeout=10)

    def test_a_connection_that_says_nothing_at_first_is_still_served(self) -> None:
        """A browser's preconnect: it wakes the server, which reads it when it speaks."""

        self.start()
        _wait_for_log(self.home, f"holding port {self.port}")
        with socket.create_connection(("127.0.0.1", self.port), timeout=60) as client:
            _wait_for_log(self.home, "serving after", seconds=60)
            client.sendall(
                f"GET /api/runtime HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\n\r\n".encode()
            )
            self.assertIn(b" 200 ", client.makefile("rb").readline())

    def test_every_connection_that_arrives_while_it_loads_is_answered(self) -> None:
        self.start()
        _wait_for_log(self.home, f"holding port {self.port}")
        answers: list[int] = []

        def ask() -> None:
            answers.append(_get(self.port)[0])

        threads = [threading.Thread(target=ask) for _ in range(5)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(90)
        self.assertEqual([200] * 5, answers)

    def test_a_taken_port_is_waited_for_and_its_holder_is_left_alone(self) -> None:
        holder = socket.socket()
        self.addCleanup(holder.close)
        holder.bind(("127.0.0.1", self.port))
        holder.listen(1)
        process = self.start()
        _wait_for_log(self.home, "is taken")
        self.assertIsNone(process.poll())
        client = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        client.close()
        accepted, _address = holder.accept()
        accepted.close()


class PeekTests(unittest.TestCase):
    def test_a_request_that_arrives_in_pieces_is_read_whole(self) -> None:
        listening, asking = socket.socketpair()
        self.addCleanup(listening.close)
        self.addCleanup(asking.close)
        first = b"GET /api/alerts/presence?work_item=a HTTP/1.1\r\n"
        rest = b"Host: 127.0.0.1:8642\r\n\r\n"
        asking.sendall(first)
        pieces = [rest]

        def send_the_rest(_seconds: float) -> None:
            # The peek waits only once it has met the first piece and nothing after it.
            if pieces:
                asking.sendall(pieces.pop())

        with (
            mock.patch.object(on_demand, "_REQUEST_WAIT_SECONDS", 30.0),
            mock.patch("server.on_demand.time.sleep", side_effect=send_the_rest),
        ):
            request = on_demand._peek_request(listening)
        self.assertEqual(first + rest, request)
        self.assertTrue(on_demand._asks_presence(request, 8642))


class LoadFailureTests(unittest.TestCase):
    """The caller of a failed load gets an answer; the log gets the reason."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        environment = mock.patch.dict(
            os.environ,
            {
                "USERPROFILE": directory.name,
                "HOME": directory.name,
                "LOCALAPPDATA": str(self.home / "local"),
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        os.environ.pop(launcher.LAUNCHER_ENV, None)
        os.environ.pop("XDG_DATA_HOME", None)
        self.port = _free_port()

    def run_with(self, load: on_demand.Load) -> threading.Thread:
        """Hold the port in a thread; `load` ends it by serving the one call and closing."""

        thread = threading.Thread(
            target=on_demand.run, args=(self.port,), kwargs={"load": load}, daemon=True
        )
        thread.start()
        self.addCleanup(thread.join, 10)
        _wait_for_log(self.home, f"holding port {self.port}")
        return thread

    def assert_told_it_failed(self) -> None:
        status, kind, body = _get(self.port)
        self.assertEqual(503, status)
        self.assertIn("text/html", kind)
        self.assertIn(b"on-demand.log", body)
        self.assertIn(b"Valkama did not start", body)

    @staticmethod
    def serve_one(listener: socket.socket, waiting: on_demand.Waiting | None) -> None:
        assert waiting is not None
        connection, _address = waiting
        with connection:
            connection.recv(65536)
            connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        listener.close()

    def test_an_inaccessible_store_preserves_the_listener_and_answers_the_pending_request(
        self,
    ) -> None:
        from server import http_surface

        attempts = []

        def load(
            listener: socket.socket,
            _port: int,
            _origin: str | None,
            waiting: on_demand.Waiting | None,
        ) -> None:
            attempts.append(listener)
            if len(attempts) == 1:
                with mock.patch.object(http_surface, "connect", side_effect=RuntimeError("store")):
                    http_surface.serve_main(self.port, adopted=listener, waiting=waiting)
            else:
                self.serve_one(listener, waiting)

        with mock.patch.object(on_demand, "RELOAD_AFTER_SECONDS", 0):
            thread = self.run_with(load)
            self.assert_told_it_failed()
            self.assertEqual(200, _get(self.port)[0])
            thread.join(5)
            self.assertFalse(thread.is_alive())
            self.assertEqual(2, len(attempts))
            self.assertIs(attempts[0], attempts[1])

    def test_every_way_a_load_can_fail_answers_the_caller_and_logs_the_reason(self) -> None:
        for failure in (
            ImportError("no module named the server"),
            SystemExit("the store is too new"),
            ValueError("store refused"),
        ):
            with self.subTest(failure=failure):
                self.port = _free_port()
                attempts: list[int] = []

                def fails_once(
                    listener: socket.socket,
                    _port: int,
                    _origin: str | None,
                    waiting: on_demand.Waiting | None,
                    reason: BaseException = failure,
                    attempts: list[int] = attempts,
                ) -> None:
                    attempts.append(1)
                    if len(attempts) == 1:
                        raise reason
                    self.serve_one(listener, waiting)

                with mock.patch.object(on_demand, "RELOAD_AFTER_SECONDS", 0.0):
                    thread = self.run_with(fails_once)
                    self.assert_told_it_failed()
                    self.assertIn(str(failure), _wait_for_log(self.home, str(failure)))
                    self.assertEqual(200, _get(self.port)[0])
                    thread.join(10)
                self.assertFalse(thread.is_alive())

    def test_a_queued_retry_is_served_after_the_pause_expires(self) -> None:
        # Queue the next request before the first failure. Draining the entire
        # queue without rechecking the deadline would send a second 503.
        queued: list[socket.socket] = []

        def fails_once(
            listener: socket.socket,
            _port: int,
            _origin: str | None,
            waiting: on_demand.Waiting | None,
        ) -> None:
            if not queued:
                client = socket.create_connection(listener.getsockname(), timeout=5)
                self.addCleanup(client.close)
                queued.append(client)
                client.sendall(b"GET / HTTP/1.1\r\n\r\n")
                raise RuntimeError("first load")
            self.serve_one(listener, waiting)

        with mock.patch.object(on_demand, "RELOAD_AFTER_SECONDS", 0.0):
            status, _port = _run_with_client(self.home, fails_once)
        self.assertEqual(0, status)
        with queued[0].makefile("rb") as response:
            self.assertIn(b" 200 ", response.readline())

    def test_a_load_is_tried_again_only_after_a_pause(self) -> None:
        attempts: list[int] = []

        def fails_once(
            listener: socket.socket,
            _port: int,
            _origin: str | None,
            waiting: on_demand.Waiting | None,
        ) -> None:
            attempts.append(1)
            if len(attempts) == 1:
                raise ValueError("not yet")
            self.serve_one(listener, waiting)

        with mock.patch.object(on_demand, "RELOAD_AFTER_SECONDS", 1.5):
            self.run_with(fails_once)
            self.assert_told_it_failed()
            self.assert_told_it_failed()  # within the pause: answered without another load
            self.assertEqual(1, len(attempts))
            time.sleep(1.6)
            self.assertEqual(200, _get(self.port)[0])
        self.assertEqual(2, len(attempts))

    def test_collecting_loads_at_once_and_a_failed_load_still_waits_for_a_connection(self) -> None:
        attempts: list[on_demand.Waiting | None] = []
        loaded = threading.Event()

        def fails_once(
            listener: socket.socket,
            _port: int,
            _origin: str | None,
            waiting: on_demand.Waiting | None,
        ) -> None:
            attempts.append(waiting)
            loaded.set()
            if waiting is None:
                raise ValueError("the store is busy")
            self.serve_one(listener, waiting)

        thread = threading.Thread(
            target=on_demand.run,
            args=(self.port,),
            kwargs={"load": fails_once, "collect": True},
            daemon=True,
        )
        thread.start()
        self.assertTrue(loaded.wait(10), "nothing loaded until somebody connected")
        self.assertEqual(200, _get(self.port)[0])
        thread.join(10)
        self.assertFalse(thread.is_alive())
        self.assertEqual(2, len(attempts))

    def test_a_server_that_took_the_socket_and_died_ends_the_process(self) -> None:
        def dies(
            listener: socket.socket,
            _port: int,
            _origin: str | None,
            waiting: on_demand.Waiting | None,
        ) -> None:
            assert waiting is not None
            waiting[0].close()
            listener.close()
            raise RuntimeError("the server crashed")

        with mock.patch.object(sys, "stderr", mock.Mock()):
            status, _port = _run_with_client(self.home, dies)
        self.assertEqual(1, status)


class FollowReleaseTests(unittest.TestCase):
    """A process of an older release must not go on to serve that release's code."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name) / "custom bin"
        self.directory.mkdir()
        environment = mock.patch.dict(
            os.environ,
            {
                launcher.LAUNCHER_ENV: str(self.directory),
                "USERPROFILE": str(self.directory),
                "HOME": str(self.directory),
                "LOCALAPPDATA": str(self.directory / "local"),
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        os.environ.pop("XDG_DATA_HOME", None)

    def name_release(self, source: str) -> None:
        (self.directory / on_demand._MANIFEST_NAME).write_text(
            json.dumps({"schema_version": 1, "source_script": source}), encoding="utf-8"
        )

    def pin(self, revision: str, *, python: Path | None = None) -> Path:
        root = self.directory.parent
        archive = unpack_archive(root / revision, revision, ARCHIVED)
        installed = launcher.install(
            self.directory,
            python=python,
            checkout=archive,
            releases=root / "releases",
            effects=launcher.ListenerEffects(process_reader=lambda _port: []),
        )
        return Path(str(installed["source_script"]))

    def test_the_manifest_cannot_redirect_a_shim_to_another_existing_release(self) -> None:
        older = self.pin("a" * 40)
        running = self.pin("b" * 40)
        manifest = self.directory / launcher.MANIFEST_NAME
        original = json.loads(manifest.read_bytes())
        for revision in (original["revision"], older.parent.name):
            with self.subTest(revision=revision):
                document = {**original, "revision": revision, "source_script": str(older)}
                manifest.write_text(json.dumps(document), encoding="utf-8")
                with (
                    on_demand.bind(0) as listener,
                    mock.patch.object(on_demand, "_OWN_ENTRY", str(running)),
                    mock.patch.object(launcher, "start_on_demand_listener") as start,
                ):
                    port = listener.getsockname()[1]
                    self.assertFalse(on_demand._follow_release(port, listener, was_pinned=True))
                    self.assertEqual(port, listener.getsockname()[1])
                    start.assert_not_called()
                    self.assertEqual("drifted", launcher.status(self.directory)["state"])

    def test_handover_keeps_the_port_until_the_new_process_can_start(self) -> None:
        python = self.directory / "python.exe"
        python.touch()
        self.pin("b" * 40, python=python)
        with (
            on_demand.bind(0) as listener,
            mock.patch.object(launcher, "ntpath", os.path),
            mock.patch.object(
                launcher, "_spawn_detached", side_effect=[PermissionError(), 555]
            ) as spawn,
        ):
            port = listener.getsockname()[1]
            self.assertFalse(on_demand._follow_release(port, listener, was_pinned=True))
            self.assertEqual(port, listener.getsockname()[1])
            spawn.assert_not_called()
            python.with_name(launcher.WINDOWED_PYTHON).touch()
            self.assertFalse(on_demand._follow_release(port, listener, was_pinned=True))
            self.assertEqual(port, listener.getsockname()[1])
            self.assertTrue(on_demand._follow_release(port, listener, was_pinned=True))
            self.assertEqual(-1, listener.fileno())
            self.assertEqual(2, spawn.call_count)

    def test_a_failed_handover_refuses_the_request_instead_of_loading_the_old_release(self) -> None:
        self.pin("b" * 40)
        load = mock.Mock()
        with (
            on_demand.bind(0) as listener,
            socket.create_connection(listener.getsockname(), timeout=5) as first,
            socket.create_connection(listener.getsockname(), timeout=5) as second,
            mock.patch.object(on_demand, "bind", return_value=listener),
            mock.patch.object(on_demand, "select") as polling,
            mock.patch.object(on_demand, "RELOAD_AFTER_SECONDS", 0.0),
            mock.patch.object(
                launcher, "start_on_demand_listener", side_effect=[OSError(), OSError(), 555]
            ),
        ):
            first.sendall(b"GET / HTTP/1.1\r\n\r\n")
            second.sendall(b"GET / HTTP/1.1\r\n\r\n")
            polling.select.side_effect = [([listener], [], []), ([listener], [], [])]
            self.assertEqual(0, on_demand.run(listener.getsockname()[1], load=load))
            self.assertIn(b"503", first.recv(256))
            self.assertEqual(-1, listener.fileno())
        load.assert_not_called()

    def test_invalid_manifest_cannot_handover_or_retire_a_listener(self) -> None:
        replacement = self.pin("b" * 40)
        manifest = self.directory / launcher.MANIFEST_NAME
        original = json.loads(manifest.read_bytes())
        for case, raw in (
            ("boolean schema", json.dumps({**original, "schema_version": True})),
            ("floating schema", json.dumps({**original, "schema_version": 1.0})),
            ("unknown schema", json.dumps({**original, "schema_version": 2})),
            ("relative interpreter", json.dumps({**original, "python": "python.exe"})),
            (
                "missing ownership",
                json.dumps({"schema_version": 1, "source_script": str(replacement)}),
            ),
            (
                "missing script",
                json.dumps({**original, "source_script": str(self.directory / "missing.py")}),
            ),
            ("long number", "9" * 5000),
            ("deep array", "[" * 150_000 + "]" * 150_000),
        ):
            with self.subTest(case=case):
                manifest.write_text(raw, encoding="utf-8")
                with (
                    on_demand.bind(0) as listener,
                    mock.patch.object(launcher, "start_on_demand_listener") as start,
                ):
                    port = listener.getsockname()[1]
                    self.assertFalse(on_demand._follow_release(port, listener, was_pinned=True))
                    self.assertEqual(port, listener.getsockname()[1])
                    start.assert_not_called()

    def test_a_second_repin_before_verification_still_follows_the_latest_release(self) -> None:
        self.pin("b" * 40)
        read = on_demand._named_release

        def repin():
            first = read()
            self.pin("c" * 40)
            return first

        with (
            mock.patch.object(on_demand, "_named_release", side_effect=repin),
            mock.patch.object(launcher, "start_on_demand_listener") as start,
        ):
            self.assertTrue(on_demand._follow_release(8673))
        start.assert_called_once_with(str(self.directory), 8673)

    def test_its_own_release_stays(self) -> None:
        self.name_release(on_demand._OWN_ENTRY)
        with (
            mock.patch.object(launcher, "status", side_effect=AssertionError("unnecessary check")),
            mock.patch.object(launcher, "start_on_demand_listener") as start,
        ):
            self.assertFalse(on_demand._follow_release(8673))
        start.assert_not_called()

    def test_no_manifest_means_no_opinion(self) -> None:
        with (
            mock.patch.object(launcher, "status", side_effect=AssertionError("unnecessary check")),
            mock.patch.object(launcher, "start_on_demand_listener") as start,
        ):
            self.assertFalse(on_demand._follow_release(8673))
        start.assert_not_called()

    def test_another_release_takes_over_on_the_first_connection(self) -> None:
        previous = self.pin("a" * 40)
        peek = on_demand._peek_request

        def repin(connection):
            request = peek(connection)
            previous.unlink()
            self.pin("b" * 40)
            return request

        load = mock.Mock()
        with (
            mock.patch.object(on_demand, "_OWN_ENTRY", str(previous)),
            mock.patch.object(on_demand, "_peek_request", side_effect=repin),
            mock.patch.object(launcher, "start_on_demand_listener") as start,
        ):
            status, port = _run_with_client(self.directory, load)
        self.assertEqual(0, status)
        load.assert_not_called()
        start.assert_called_once_with(str(self.directory), port)
        # A replacement listener must be able to serve here. Match its socket
        # policy: a plain bind on POSIX can fail until TIME_WAIT expires even
        # though the old listener closed and the replacement can already listen.
        with on_demand.bind(port) as replacement:
            self.assertEqual(("127.0.0.1", port), replacement.getsockname())
            with socket.create_connection(replacement.getsockname(), timeout=2):
                pass

    def test_a_process_waiting_for_a_taken_port_follows_too(self) -> None:
        self.pin("b" * 40)
        holder = socket.socket()
        self.addCleanup(holder.close)
        holder.bind(("127.0.0.1", 0))
        holder.listen(1)
        load = mock.Mock()
        with mock.patch.object(launcher, "start_on_demand_listener") as start:
            # In a thread: a process that never follows would wait for this port forever.
            thread = threading.Thread(
                target=on_demand.run,
                args=(holder.getsockname()[1],),
                kwargs={"load": load, "retry_seconds": 0.01},
                daemon=True,
            )
            thread.start()
            thread.join(10)
        self.assertFalse(thread.is_alive())
        load.assert_not_called()
        start.assert_called_once()

    def test_uninstall_during_bind_retires_the_waiter_before_loading(self) -> None:
        self.check_uninstall("/", during_bind=True)

    def test_uninstall_before_a_presence_answer_retires_the_waiter_too(self) -> None:
        self.check_uninstall("/api/alerts/presence?work_item=a", during_bind=False)

    def check_uninstall(self, path: str, *, during_bind: bool) -> None:
        self.name_release(on_demand._OWN_ENTRY)
        shim = self.directory / launcher.SHIM_NAME
        shim.touch()

        def uninstall() -> None:
            shim.unlink()
            (self.directory / launcher.MANIFEST_NAME).unlink()

        def bind(_port):
            if during_bind:
                uninstall()
            return listener

        peek = on_demand._peek_request

        def read(connection):
            request = peek(connection)
            if not during_bind:
                uninstall()
            return request

        load = mock.Mock(side_effect=lambda *args: args[-1][0].close())
        with (
            on_demand.bind(0) as listener,
            socket.create_connection(listener.getsockname(), timeout=5) as client,
            mock.patch.object(on_demand, "bind", side_effect=bind),
            mock.patch.object(on_demand, "_peek_request", side_effect=read) as received,
            mock.patch.object(
                on_demand, "_answer_presence", wraps=on_demand._answer_presence
            ) as answer,
            mock.patch.object(launcher, "start_on_demand_listener") as start,
            mock.patch.object(on_demand, "select") as polling,
        ):
            port = listener.getsockname()[1]
            client.sendall(f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n".encode())
            polling.select.side_effect = [([listener], [], []), AssertionError("still waiting")]
            self.assertEqual(0, on_demand.run(port, load=load))
            self.assertEqual(int(not during_bind), received.call_count)
            load.assert_not_called()
            answer.assert_not_called()
            start.assert_not_called()
            self.assertEqual(-1, listener.fileno())

    def test_a_waiter_cannot_reclaim_the_port_after_uninstall(self) -> None:
        self.name_release(on_demand._OWN_ENTRY)
        shim = self.directory / launcher.SHIM_NAME
        shim.touch()
        port = 8673

        def uninstall(_delay):
            shim.unlink()
            (self.directory / launcher.MANIFEST_NAME).unlink()

        with (
            mock.patch.object(
                on_demand,
                "bind",
                side_effect=[OSError("taken"), AssertionError("binding after uninstall")],
            ),
            mock.patch.object(on_demand.time, "sleep", side_effect=uninstall),
            mock.patch.object(launcher, "start_on_demand_listener") as start,
        ):
            self.assertEqual(0, on_demand.run(port, retry_seconds=0.01))
        start.assert_not_called()


class ChildWindowTests(unittest.TestCase):
    """Under `pythonw.exe` a console child opens a window on the owner's screen unless told.

    That every child the server starts is told is a source guard over all of
    `server/`, in `tests/test_subprocess_encoding.py` beside the other guards of
    the subprocess boundary.
    """

    def test_the_flag_is_the_one_windows_reads(self) -> None:
        self.assertEqual(0x08000000 if os.name == "nt" else 0, processes.NO_WINDOW)

    def test_a_captured_command_reaches_windows_with_it(self) -> None:
        with mock.patch.object(processes.subprocess, "run") as run:
            run.return_value = mock.Mock(returncode=0, stdout=b"", stderr=b"")
            processes.run_text(["git", "status"])
        self.assertEqual(processes.NO_WINDOW, run.call_args.kwargs["creationflags"])


class DoctorTests(unittest.TestCase):
    def test_one_line_says_whether_login_starts_the_listener(self) -> None:
        for state, status, code in (
            ("disabled", "off", "autostart-off"),
            ("enabled", "ok", "autostart-on"),
            ("stale", "warn", "autostart-stale"),
            ("foreign", "warn", "autostart-foreign"),
        ):
            with (
                self.subTest(state=state),
                mock.patch.object(
                    launcher, "autostart_status", return_value={"state": state, "port": 8673}
                ),
            ):
                [check] = doctor._autostart_check()
                self.assertEqual(("autostart", status), (check["id"], check["status"]))
                self.assertEqual(code, check["presentation"]["code"])

    def test_a_platform_without_autostart_has_no_line(self) -> None:
        with mock.patch.object(
            launcher, "autostart_status", return_value={"state": "unsupported", "port": None}
        ):
            self.assertEqual([], doctor._autostart_check())

    def test_a_listener_still_loading_is_waited_for_not_called_absent(self) -> None:
        identity = {"identity": "abc"}
        answers: list[object] = [TimeoutError("still loading"), identity]
        timeouts: list[float] = []

        def read(_port: int, timeout: float) -> object:
            timeouts.append(timeout)
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        with (
            mock.patch.object(doctor, "_read_listener_identity", read),
            mock.patch.object(
                launcher,
                "listener_status",
                return_value={"state": "managed", "on_demand": True},
            ),
        ):
            check = doctor._listener_check(8673, identity)
        self.assertEqual("ok", check["status"])
        self.assertEqual([doctor.PROBE_TIMEOUT, doctor.ON_DEMAND_LOAD_TIMEOUT], timeouts)

    def test_any_other_silent_port_is_reported_after_one_probe(self) -> None:
        timeouts: list[float] = []

        def read(_port: int, timeout: float) -> object:
            timeouts.append(timeout)
            raise TimeoutError("nothing there")

        with (
            mock.patch.object(doctor, "_read_listener_identity", read),
            mock.patch.object(launcher, "listener_status", return_value={"state": "free"}),
        ):
            check = doctor._listener_check(8673, {"identity": "abc"})
        self.assertEqual("warn", check["status"])
        self.assertEqual([doctor.PROBE_TIMEOUT], timeouts)


if __name__ == "__main__":
    unittest.main()
