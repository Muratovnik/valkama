"""`launcher ensure-listener`: the one decision the desktop app and the tray act on.

Both used to decide for themselves, from the same launcher questions, and the
copies drifted. These tests hold the decision where it now lives: what is reused,
started, offered a restart or refused, which process may be stopped and when, and
what the command prints for its two callers.
"""

from __future__ import annotations

import contextlib
import io
import json
import shutil
import socket
import subprocess
import tempfile
import threading
import unittest
from collections.abc import Iterator
from pathlib import Path
from unittest import mock

from server import cli, launcher, launcher_queries, listener_ensure
from server.listener_ensure import Probe, Started
from server.ops import configuration
from tests.test_launcher import commit, make_checkout

DESKTOP = Path(__file__).resolve().parent.parent / "desktop"

PORT = 9011
EXPECTED: dict[str, object] = {
    "interface_version": "runtime",
    "identity": "a" * 64,
    "static": {"sha256": "s1"},
    "backend": {"sha256": "b1"},
}
CURRENT = Probe(reachable=True, incomplete=False, payload=EXPECTED)
SILENT = Probe(reachable=False, incomplete=False, payload=None)
LOADING = Probe(reachable=True, incomplete=True, payload=None)


def drifted(**halves: str) -> Probe:
    """A listener of another runtime, drifted in whichever half is named."""
    payload: dict[str, object] = {
        "interface_version": "runtime",
        "identity": "b" * 64,
        "static": {"sha256": halves.get("static", "s1")},
        "backend": {"sha256": halves.get("backend", "b1")},
    }
    return Probe(reachable=True, incomplete=False, payload=payload)


def managed(pid: int = 77) -> dict[str, object]:
    return {
        "state": "managed",
        "port": PORT,
        "pid": pid,
        "executable_path": r"C:\Python\python.exe",
        "process_identity": f"created-{pid}",
    }


FREE = {"state": "free", "port": PORT, "pid": None}
FOREIGN = {"state": "foreign", "port": PORT, "pid": 5, "detail": "port 9011 is held by other.exe"}
UNREADABLE = {"state": "foreign", "port": PORT, "pid": None, "unreadable": True, "detail": "?"}


class Machine:
    """Scripted readings of one port; every effect is recorded, nothing touches the host.

    `owners` and `probes` are consumed one per read; the last one repeats.
    """

    def __init__(
        self,
        owners: list[object],
        probes: list[Probe] | None = None,
        *,
        stop: dict[str, object] | None = None,
        start: list[Started | None] | None = None,
        after_stop: list[object] | None = None,
        after_start: list[object] | None = None,
        answers_after: tuple[float, Probe] | None = None,
    ) -> None:
        #: The moment the listener serves, and what a probe that gives up before it sees.
        self.answers_after = answers_after
        self.owners = list(owners)
        self.probes = list(probes or [CURRENT])
        self.stop_answer = stop or {"state": "stopped", "port": PORT, "pid": 77}
        self.starts = list(start if start is not None else [Started(pid=500, alive=lambda: True)])
        self.after_stop = after_stop
        self.after_start = after_start
        self.effects: list[str] = []
        self.probe_timeouts: list[float] = []
        self.stopped_with: list[dict[str, object]] = []
        self.now = 0.0

    @staticmethod
    def _next(queue: list):
        return queue.pop(0) if len(queue) > 1 else queue[0]

    def read_owner(self) -> dict[str, object]:
        reading = self._next(self.owners)
        if isinstance(reading, Exception):
            raise reading
        return dict(reading)

    def probe(self, timeout: float) -> Probe:
        self.probe_timeouts.append(timeout)
        if self.answers_after is not None:
            serves, silence = self.answers_after
            waited = min(timeout, max(0.0, serves - self.now))
            self.now += waited
            return silence if self.now < serves else CURRENT
        return self._next(self.probes)

    def stop(self, owner: dict[str, object]) -> dict[str, object]:
        self.effects.append("stop")
        self.stopped_with.append(owner)
        if self.after_stop is not None:
            self.owners = list(self.after_stop)
        return self.stop_answer

    def start(self) -> Started | None:
        self.effects.append("start")
        started = self._next(self.starts)
        if self.after_start is not None:
            self.owners = list(self.after_start)
        return started

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def clock(self) -> float:
        return self.now

    def as_effects(self) -> listener_ensure.Effects:
        return listener_ensure.Effects(
            read_owner=self.read_owner,
            probe=self.probe,
            stop=self.stop,
            start=self.start,
            sleep=self.sleep,
            clock=self.clock,
        )


def decide(machine: Machine, **options) -> tuple[dict[str, object], list[dict[str, object]]]:
    events: list[dict[str, object]] = []
    outcome = listener_ensure.ensure(
        EXPECTED, machine.as_effects(), port=PORT, report=events.append, **options
    )
    return outcome, events


class DecisionTests(unittest.TestCase):
    """Reuse, start, offer a restart or refuse, from who holds the port and what it serves."""

    def test_a_free_port_starts_a_server_and_waits_for_the_current_runtime(self) -> None:
        machine = Machine([FREE], [SILENT, CURRENT], after_start=[FREE, managed(500)])
        outcome, events = decide(machine)
        self.assertEqual({"outcome": "started", "port": PORT, "pid": 500}, outcome)
        self.assertEqual(["start"], machine.effects)
        self.assertIn({"event": "decided", "action": "start"}, events)

    def test_a_managed_listener_with_the_current_runtime_is_reused(self) -> None:
        machine = Machine([managed()], [CURRENT])
        outcome, _events = decide(machine, restart="stale")
        self.assertEqual({"outcome": "reused", "port": PORT, "pid": 77}, outcome)
        self.assertEqual([], machine.effects)

    def test_a_stale_listener_is_offered_a_restart_naming_the_half_that_drifted(self) -> None:
        for probe, reasons in (
            (drifted(static="s2"), ["front-end"]),
            (drifted(backend="b2"), ["server-code"]),
            (drifted(static="s2", backend="b2"), ["front-end", "server-code"]),
            (drifted(), ["identity"]),
            (Probe(reachable=True, incomplete=False, payload=None), ["unreadable"]),
        ):
            with self.subTest(reasons=reasons):
                machine = Machine([managed()], [probe])
                outcome, _events = decide(machine)
                self.assertEqual("stale", outcome["outcome"])
                self.assertEqual(reasons, outcome["reasons"])
                self.assertEqual(managed(), outcome["owner"])
                self.assertEqual([], machine.effects, "a restart is offered, never taken unasked")

    def test_a_managed_listener_still_loading_is_waited_for_and_reused(self) -> None:
        # The listener held from login takes seconds to load; ten is a busy machine.
        for silence in (SILENT, LOADING):
            with self.subTest(silence=silence):
                machine = Machine([managed()], answers_after=(10.0, silence))
                outcome, events = decide(machine)
                self.assertEqual("reused", outcome["outcome"])
                self.assertEqual(10.0, machine.now, "the answer was not waited past")
                self.assertEqual([], machine.effects)
                self.assertEqual(1, [event["event"] for event in events].count("in-transition"))

    def test_a_listener_that_ends_while_it_loads_leaves_a_port_to_start_on(self) -> None:
        machine = Machine([managed(), FREE], [LOADING, CURRENT], after_start=[managed(500)])
        outcome, _events = decide(machine)
        self.assertEqual("started", outcome["outcome"])

    def test_a_managed_listener_that_never_answers_is_silent_not_out_of_date(self) -> None:
        for silence in (SILENT, LOADING):
            with self.subTest(silence=silence):
                machine = Machine([managed()], answers_after=(1000.0, silence))
                outcome, _events = decide(machine)
                self.assertEqual("stale", outcome["outcome"])
                self.assertEqual(["silent"], outcome["reasons"])
                self.assertAlmostEqual(listener_ensure.LOADING_SECONDS, machine.now, delta=1)

    def test_a_listener_of_another_runtime_is_named_at_once(self) -> None:
        machine = Machine([managed()], [drifted(backend="b2")])
        self.assertEqual("stale", decide(machine)[0]["outcome"])
        self.assertEqual(0.0, machine.now)

    def test_a_restart_a_person_asked_for_does_not_wait_for_the_whole_load(self) -> None:
        machine = Machine([managed()], answers_after=(1000.0, LOADING), after_stop=[FREE])
        decide(machine, restart="stale", ready_timeout=0)
        self.assertEqual(["stop", "start"], machine.effects)
        self.assertLess(machine.now, 4)

    def test_a_foreign_listener_is_refused_untouched_as_the_launcher_named_it(self) -> None:
        for restart in (None, "stale", "always"):
            with self.subTest(restart=restart):
                machine = Machine([FOREIGN], [CURRENT])
                outcome, _events = decide(machine, restart=restart)
                self.assertEqual(
                    {
                        "outcome": "failed",
                        "port": PORT,
                        "kind": "foreign",
                        "detail": FOREIGN["detail"],
                    },
                    outcome,
                )
                self.assertEqual([], machine.effects)

    def test_ownership_that_cannot_be_read_is_never_a_free_port(self) -> None:
        for reading in (launcher.LauncherError("Windows said nothing"), {"state": "odd"}):
            with self.subTest(reading=reading):
                machine = Machine([reading])
                outcome, _events = decide(machine, restart="always")
                self.assertEqual("unverified", outcome["kind"])
                self.assertEqual([], machine.effects)
        machine = Machine([launcher.LauncherError("Windows said nothing")])
        self.assertEqual("Windows said nothing", decide(machine)[0]["detail"])

    def test_an_unknown_restart_policy_is_refused_before_anything_is_read(self) -> None:
        machine = Machine([managed()])
        with self.assertRaises(ValueError):
            decide(machine, restart="maybe")
        self.assertEqual([], machine.effects)


class RestartTests(unittest.TestCase):
    """Only a managed listener is stopped, only when asked, and only once."""

    def test_when_asked_a_stale_listener_is_stopped_then_a_server_starts(self) -> None:
        machine = Machine(
            [managed()],
            [drifted(static="s2"), CURRENT],
            after_stop=[FREE],
            after_start=[managed(500)],
        )
        outcome, events = decide(machine, restart="stale")
        self.assertEqual({"outcome": "started", "port": PORT, "pid": 500}, outcome)
        self.assertEqual(["stop", "start"], machine.effects)
        self.assertEqual([managed()], machine.stopped_with)
        actions = [event.get("action") for event in events if event["event"] == "decided"]
        self.assertEqual(["restart", "start"], actions)

    def test_the_reading_the_person_saw_is_what_the_stop_is_narrowed_to(self) -> None:
        seen = managed(76)
        machine = Machine(
            [managed()], [drifted(static="s2")], stop={"state": "refused", "detail": "changed"}
        )
        outcome, _events = decide(machine, restart="stale", expected_owner=seen)
        self.assertEqual([seen], machine.stopped_with)
        self.assertEqual({"kind": "foreign", "detail": "changed"}, _kind(outcome))
        self.assertEqual(["stop"], machine.effects, "a refused stop starts nothing")

    def test_a_current_listener_is_reused_even_when_a_restart_of_a_stale_one_was_asked(
        self,
    ) -> None:
        machine = Machine([managed()], [CURRENT])
        self.assertEqual("reused", decide(machine, restart="stale")[0]["outcome"])
        self.assertEqual([], machine.effects)

    def test_restart_always_replaces_even_a_current_listener(self) -> None:
        machine = Machine([managed()], [CURRENT], after_stop=[FREE], after_start=[managed(500)])
        outcome, _events = decide(machine, restart="always")
        self.assertEqual("started", outcome["outcome"])
        self.assertEqual(["stop", "start"], machine.effects)

    def test_a_replacement_that_took_the_port_after_the_stop_is_reused_never_stopped(
        self,
    ) -> None:
        for restart in ("stale", "always"):
            with self.subTest(restart=restart):
                # `always` stops before it asks; `stale` asks the stale listener first.
                probes = [CURRENT] if restart == "always" else [drifted(static="s2"), CURRENT]
                machine = Machine([managed()], probes, after_stop=[managed(78)])
                outcome, _events = decide(machine, restart=restart)
                self.assertEqual({"outcome": "reused", "port": PORT, "pid": 78}, outcome)
                self.assertEqual(["stop"], machine.effects)

    def test_a_stale_replacement_is_offered_never_stopped_a_second_time(self) -> None:
        machine = Machine([managed()], [drifted(static="s2")], after_stop=[managed(78)])
        outcome, _events = decide(machine, restart="stale")
        self.assertEqual("stale", outcome["outcome"])
        self.assertEqual(managed(78), outcome["owner"])
        self.assertEqual(["stop"], machine.effects)

    def test_the_original_listener_still_holding_the_port_is_a_failed_stop(self) -> None:
        machine = Machine([managed()], [drifted(static="s2")], after_stop=[managed()])
        outcome, _events = decide(machine, restart="stale")
        self.assertEqual("stop-failed", outcome["kind"])
        self.assertEqual(["stop"], machine.effects)

    def test_a_stranger_taking_the_port_after_the_stop_is_refused(self) -> None:
        machine = Machine([managed()], [drifted(static="s2")], after_stop=[FOREIGN])
        outcome, _events = decide(machine, restart="stale")
        self.assertEqual("foreign", outcome["kind"])
        self.assertEqual(["stop"], machine.effects)

    def test_a_dying_owner_nobody_can_read_is_waited_out_after_the_stop(self) -> None:
        machine = Machine(
            [managed()],
            [drifted(static="s2"), CURRENT],
            after_stop=[UNREADABLE, UNREADABLE, FREE],
            after_start=[managed(500)],
        )
        outcome, _events = decide(machine, restart="stale")
        self.assertEqual({"outcome": "started", "port": PORT, "pid": 500}, outcome)
        self.assertEqual(["stop", "start"], machine.effects)

    def test_an_owner_that_stays_unreadable_after_the_stop_starts_nothing(self) -> None:
        machine = Machine([managed()], [drifted(static="s2")], after_stop=[UNREADABLE])
        outcome, _events = decide(machine, restart="stale")
        self.assertEqual("stop-failed", outcome["kind"])
        self.assertEqual(["stop"], machine.effects)

    def test_a_stop_with_an_unknown_answer_starts_nothing(self) -> None:
        machine = Machine([managed()], [drifted(static="s2")], stop={"state": "failed"})
        outcome, _events = decide(machine, restart="stale")
        self.assertEqual("stop-failed", outcome["kind"])
        self.assertEqual(["stop"], machine.effects)


def _kind(outcome: dict[str, object]) -> dict[str, object]:
    return {"kind": outcome.get("kind"), "detail": outcome.get("detail")}


def _detail(outcome: dict[str, object]) -> str:
    detail = outcome["detail"]
    if not isinstance(detail, str):
        raise AssertionError(f"Expected a failure message, got {detail!r}")
    return detail


class StartTests(unittest.TestCase):
    """A start that loses the port, dies or never answers says so."""

    def test_a_start_that_lost_the_port_reuses_the_server_that_won_it(self) -> None:
        machine = Machine([FREE], [CURRENT], start=[None], after_start=[managed(78)])
        outcome, _events = decide(machine)
        self.assertEqual({"outcome": "reused", "port": PORT, "pid": 78}, outcome)
        self.assertEqual(["start"], machine.effects)

    def test_a_port_lost_twice_is_a_server_that_could_not_start(self) -> None:
        machine = Machine([FREE], start=[None])
        outcome, _events = decide(machine)
        self.assertEqual("server-exited", outcome["kind"])
        self.assertEqual(["start", "start"], machine.effects)

    def test_a_started_server_that_dies_before_it_answers_is_read_again_once(self) -> None:
        machine = Machine([FREE], [SILENT], start=[Started(pid=500, alive=lambda: False)])
        outcome, _events = decide(machine)
        self.assertEqual("server-exited", outcome["kind"])
        self.assertEqual(["start", "start"], machine.effects)

    def test_a_started_server_that_never_answers_times_out(self) -> None:
        machine = Machine([FREE], [SILENT], after_start=[managed(500)])
        outcome, _events = decide(machine, ready_timeout=3)
        self.assertEqual("timeout", outcome["kind"])
        self.assertIn("within 3 s", _detail(outcome))

    def test_a_stranger_binding_while_the_server_starts_is_refused(self) -> None:
        machine = Machine([FREE], [SILENT], after_start=[FOREIGN])
        self.assertEqual("foreign", decide(machine)[0]["kind"])

    def test_serving_here_answers_at_once_with_the_runtime_to_wait_for(self) -> None:
        machine = Machine([FREE], start=[Started(pid=42, alive=lambda: True, serves_here=True)])
        outcome, _events = decide(machine)
        self.assertEqual(
            {"outcome": "serving", "port": PORT, "pid": 42, "runtime": EXPECTED}, outcome
        )
        self.assertEqual([], machine.probe_timeouts, "this process serves only once it returns")


class ProbeTests(unittest.TestCase):
    """The runtime probe tells silence, an error and an answer apart."""

    @contextlib.contextmanager
    def answering(self, response: bytes) -> Iterator[int]:
        with socket.socket() as server:
            server.bind(("127.0.0.1", 0))
            server.listen()

            def answer_once() -> None:
                connection, _ = server.accept()
                with connection:
                    connection.recv(4096)
                    connection.sendall(response)

            thread = threading.Thread(target=answer_once, daemon=True)
            thread.start()
            yield server.getsockname()[1]
            thread.join(timeout=10)

    def test_nothing_listening_is_unreachable(self) -> None:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        self.assertEqual(SILENT, listener_ensure.probe_runtime(port, 0.5))

    def test_an_http_error_still_proves_that_something_holds_the_port(self) -> None:
        response = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        with self.answering(response) as port:
            answer = listener_ensure.probe_runtime(port, 2)
        self.assertEqual(Probe(reachable=True, incomplete=False, payload=None), answer)

    def test_a_runtime_answer_is_read(self) -> None:
        body = json.dumps(EXPECTED).encode()
        response = (
            b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "
            + str(len(body)).encode()
            + b"\r\nConnection: close\r\n\r\n"
            + body
        )
        with self.answering(response) as port:
            self.assertEqual(CURRENT, listener_ensure.probe_runtime(port, 2))

    def test_a_listener_that_accepts_and_says_nothing_is_still_loading(self) -> None:
        with socket.socket() as server:
            server.bind(("127.0.0.1", 0))
            server.listen()
            answer = listener_ensure.probe_runtime(server.getsockname()[1], 0.3)
        self.assertEqual(LOADING, answer)


class CommandTests(unittest.TestCase):
    """What the command prints: one outcome line on stdout, events on stderr."""

    def setUp(self) -> None:
        self.machine = Machine([managed()], [CURRENT])
        self.patches = contextlib.ExitStack()
        self.addCleanup(self.patches.close)

        def effects(_directory, _port, *, start=None) -> listener_ensure.Effects:
            made = self.machine.as_effects()
            return made if start is None else made._replace(start=start)

        self.patches.enter_context(
            mock.patch.object(listener_ensure, "machine_effects", side_effect=effects)
        )
        self.patches.enter_context(
            mock.patch.object(
                listener_ensure.static_assets, "runtime_identity", return_value=EXPECTED
            )
        )

    def early(self, *arguments: str) -> tuple[int | None, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            answered = launcher_queries.main(["launcher", "ensure-listener", *arguments])
        return answered, out.getvalue(), err.getvalue()

    def test_the_outcome_is_one_line_and_the_events_are_lines_of_their_own(self) -> None:
        answered, printed, events = self.early("--port", str(PORT))
        self.assertEqual(0, answered)
        self.assertEqual([{"outcome": "reused", "pid": 77, "port": PORT}], _lines(printed))
        self.assertIn({"event": "probed", "owner": "managed"}, _lines(events))

    def test_the_port_defaults_to_the_one_configuration_names(self) -> None:
        self.machine = Machine([dict(managed(), port=9123)], [CURRENT])
        with mock.patch.dict("os.environ", {"VALKAMA_PORT": "9123"}):
            _answered, printed, _events = self.early()
        self.assertEqual(9123, _lines(printed)[0]["port"])

    def test_the_command_line_answers_the_same_as_the_early_path(self) -> None:
        argv = ["launcher", "ensure-listener", "--port", str(PORT), "--restart", "stale"]
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            cli.main(argv)
        self.assertEqual(self.early("--port", str(PORT), "--restart", "stale")[1], out.getvalue())

    def test_a_malformed_request_is_left_to_the_command_line_that_refuses_it(self) -> None:
        owner = json.dumps(managed())
        for arguments in (
            ["--port", "0"],
            ["--port", "x"],
            ["--restart", "maybe"],
            ["--port", "9012", "--expected-owner", owner],
            ["--expected-owner", json.dumps({**managed(), "state": "foreign"})],
            ["--force"],
        ):
            with self.subTest(arguments=arguments):
                self.assertEqual((None, "", ""), self.early(*arguments))
                with (
                    contextlib.redirect_stderr(io.StringIO()),
                    self.assertRaises(SystemExit) as refused,
                ):
                    cli.main(["launcher", "ensure-listener", *arguments])
                self.assertEqual(2, refused.exception.code)
        self.assertEqual([], self.machine.effects)

    def test_serve_holds_the_free_port_says_so_and_then_serves_it(self) -> None:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        self.machine = Machine([FREE])
        served: list[tuple[int, int]] = []

        def serve_main(at: int, *, adopted: socket.socket) -> None:
            served.append((at, adopted.getsockname()[1]))
            adopted.close()

        with mock.patch("server.http_surface.serve_main", side_effect=serve_main):
            answered, printed, _events = self.early("--port", str(port), "--serve")
        self.assertEqual(0, answered)
        outcome = _lines(printed)[0]
        self.assertEqual("serving", outcome["outcome"])
        self.assertEqual(EXPECTED, outcome["runtime"])
        self.assertEqual([(port, port)], served)

    def test_serve_on_a_port_someone_else_bound_reads_the_port_again(self) -> None:
        with socket.socket() as holder:
            holder.bind(("127.0.0.1", 0))
            holder.listen()
            port = holder.getsockname()[1]
            self.machine = Machine([FREE, dict(managed(), port=port)], [CURRENT])
            with mock.patch("server.http_surface.serve_main") as serve_main:
                _answered, printed, _events = self.early("--port", str(port), "--serve")
        self.assertEqual("reused", _lines(printed)[0]["outcome"])
        serve_main.assert_not_called()


class PortAgreementTests(unittest.TestCase):
    """The window reads its port before the launcher can answer; both read it alike.

    The launcher resolves the port it acts on (`configuration.listener_port`), and the
    app refuses an answer for another port. That refusal is a backstop: a value the two
    read differently would leave the app unable to start at all.
    """

    def test_the_app_and_the_launcher_read_the_same_port_from_the_same_value(self) -> None:
        node = shutil.which("node")
        if node is None:
            self.skipTest("node is not installed")
        values = ["1", "00420", "65535", "65536", "0", "1e4", "-1", " 8675", "000001", "", "١٢٣"]
        script = (
            "const { configuredPort } = require(process.argv[1]);"
            "const values = JSON.parse(process.argv[2]);"
            "console.log(JSON.stringify(values.map((v) => configuredPort({ VALKAMA_PORT: v }))))"
        )
        done = subprocess.run(
            [node, "-e", script, str(DESKTOP / "runtime_contract.js"), json.dumps(values)],
            capture_output=True,
            timeout=60,
            check=True,
        )
        app = json.loads(done.stdout.decode("utf-8"))
        launcher_side = [configuration.listener_port({"VALKAMA_PORT": value}) for value in values]
        self.assertEqual(launcher_side, app)
        self.assertEqual([1, 420, 65535, 8642, 8642], launcher_side[:5])


class MachineTests(unittest.TestCase):
    def test_a_launcher_that_is_not_installed_is_a_launcher_failure(self) -> None:
        with tempfile.TemporaryDirectory() as missing:
            outcome = listener_ensure.ensure_listener(Path(missing) / "bin", PORT)
        self.assertEqual("launcher", outcome["kind"])
        self.assertIn("not installed", _detail(outcome))

    def test_only_the_installed_release_acts_on_the_port(self) -> None:
        """Another copy of the code is sent to the installed command, the port untouched."""

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
            root = Path(directory).resolve()
            checkout = make_checkout(root / "checkout")
            installed = launcher.install(
                root / "bin",
                checkout=checkout,
                releases=root / "releases",
                effects=launcher.ListenerEffects(process_reader=lambda _port: []),
            )
            release = Path(str(installed["source_script"]))

            def ask(source: Path) -> dict[str, object]:
                with mock.patch.object(launcher, "source_script", return_value=source):
                    return listener_ensure.ensure_listener(root / "bin", PORT, restart="stale")

            with (
                mock.patch.object(launcher, "listener_status", return_value=managed()) as read,
                mock.patch.object(launcher, "stop_listener") as stop,
                mock.patch.object(listener_ensure, "probe_runtime", return_value=CURRENT),
                mock.patch.object(
                    listener_ensure.static_assets, "runtime_identity", return_value=EXPECTED
                ),
            ):
                same_commit = ask(checkout / "valkama.py")
                commit(checkout, "print('newer')\n", "newer")
                other_commit = ask(checkout / "valkama.py")
                read.assert_not_called()
                self.assertEqual("reused", ask(release)["outcome"])
                stop.assert_not_called()
        for outcome in (same_commit, other_commit):
            self.assertEqual("launcher", outcome["kind"])
            self.assertIn(str(installed["command"]), _detail(outcome))
            self.assertIn(str(installed["revision"]), _detail(outcome))


def _lines(text: str) -> list[dict[str, object]]:
    return [json.loads(line) for line in text.splitlines() if line.strip()]


if __name__ == "__main__":
    unittest.main()
