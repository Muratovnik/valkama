"""`launcher ensure-listener`: the one place that decides how a window gets a server.

The desktop app and the tray both need the same answer before they show Valkama:
is the managed server on the port, is it the current runtime, may it be reused,
must it be restarted, may it be started. Each used to work that out for itself, in
JavaScript and in PowerShell, from the same three launcher questions, and the two
copies drifted apart. The answer is decided here now, and both callers act on it.

The decision reads the process that holds the port (`launcher.listener_status`,
never an HTTP answer, which anything can give) and asks that process for its
`/api/runtime` only to learn whether it is current. A stop is the launcher's
`stop_listener`, which re-reads the process identity under a held handle before it
ends anything, and is taken only when the caller asked for a restart.

What the caller is told is one outcome:

  reused    the managed listener has the current runtime
  started   a server started here is ready (`start_detached`)
  serving   this process holds the port and serves next (`--serve`)
  stale     a managed listener that is not known to be current, with the `reasons`:
            another runtime (front-end, server-code, identity), an answer that names
            none (unreadable), or no answer at all (silent); a restart is offered,
            not taken
  failed    with a `kind` the caller words: foreign, unverified, stop-failed,
            server-exited, timeout, launcher or runtime

What happens on the way is reported as events, for a log: who held the port,
what was decided, what was stopped and started.

The shim's hash is not checked here. That check is the trust root of the code
that runs this module, so it stays with each caller, before the call.
"""

from __future__ import annotations

import http.client
import json
import os
import time
from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple

from . import launcher, processes, static_assets

#: How long the first runtime probe may take, and any later one at least.
HTTP_PROBE_SECONDS = 0.7
#: How long a managed listener that says nothing is taken to be loading. One that
#: holds the port on demand loads the whole server on its first connection: a second or
#: two on an idle machine, over five on a busy one.
LOADING_SECONDS = 20.0
#: The same once a person asked for the restart: a last look, not another wait.
RESTART_LOOK_SECONDS = 2.0
#: How long a server this decision started has to answer with the current runtime.
READY_TIMEOUT_SECONDS = 60.0
#: Between two reads of a port that is changing hands.
TRANSITION_WAIT_SECONDS = 0.4
#: How long a stopped listener gets to release the port, in checks this far apart.
RELEASE_CHECKS = 25
RELEASE_WAIT_SECONDS = 0.2
#: Between two readiness checks of a server started here.
READY_POLL_SECONDS = 0.3
#: A runtime answer is a few hundred bytes; anything past this is not one.
_MOST_RUNTIME_BYTES = 1024 * 1024

#: The values `--restart` takes. `stale` restarts only a listener of another runtime,
#: which is what a person asked for on the app's out-of-date page; `always` restarts
#: the managed listener whatever it serves, which is the tray's "Restart the server".
RESTART_POLICIES = ("stale", "always")


class Probe(NamedTuple):
    """What the listener said to `GET /api/runtime`."""

    reachable: bool
    #: Connected, but no whole answer arrived: a server that is still loading.
    incomplete: bool
    payload: dict[str, object] | None


class Started(NamedTuple):
    """A server this decision started, and how to tell that it still runs."""

    pid: int
    alive: Callable[[], bool]
    #: This process holds the port itself and serves it once the decision returns.
    serves_here: bool = False


class Effects(NamedTuple):
    """Everything the decision does to the machine; a test passes its own."""

    #: The launcher's reading of the port. Raises `launcher.LauncherError`.
    read_owner: Callable[[], dict[str, object]]
    #: The listener's runtime answer, within a timeout in seconds.
    probe: Callable[[float], Probe]
    #: `launcher.stop_listener`, narrowed to the given earlier reading.
    stop: Callable[[dict[str, object]], dict[str, object]]
    #: Start a server on the port; None when the port was taken as it was bound.
    start: Callable[[], Started | None]
    sleep: Callable[[float], None] = time.sleep
    clock: Callable[[], float] = time.monotonic


def runtime_matches(expected: object, actual: object) -> bool:
    """Whether a listener's runtime answer is the one a new server would give."""

    return (
        isinstance(expected, dict)
        and isinstance(actual, dict)
        and expected.get("interface_version") == static_assets.RUNTIME_INTERFACE_VERSION
        and actual.get("interface_version") == static_assets.RUNTIME_INTERFACE_VERSION
        and isinstance(expected.get("identity"), str)
        and len(str(expected["identity"])) == 64
        and expected["identity"] == actual.get("identity")
    )


def _half(runtime: dict[str, object], name: str) -> object:
    part = runtime.get(name)
    return part.get("sha256") if isinstance(part, dict) else None


def stale_reasons(expected: dict[str, object], actual: dict[str, object] | None) -> list[str]:
    """Which half of a managed listener drifted from the runtime a new server would have.

    A bare "identity differs" left the owner unable to tell a rebuilt front end from
    changed server code, and only one of those is usually theirs to expect.
    """

    if actual is None:
        return ["unreadable"]
    if actual.get("interface_version") != static_assets.RUNTIME_INTERFACE_VERSION:
        return ["identity"]
    reasons = []
    if _half(expected, "static") != _half(actual, "static"):
        reasons.append("front-end")
    if _half(expected, "backend") != _half(actual, "backend"):
        reasons.append("server-code")
    return reasons or ["identity"]


def _failed(port: int, kind: str, detail: object) -> dict[str, object]:
    return {"outcome": "failed", "port": port, "kind": kind, "detail": str(detail or "").strip()}


def ensure(
    expected: dict[str, object],
    effects: Effects,
    *,
    port: int,
    restart: str | None = None,
    expected_owner: dict[str, object] | None = None,
    report: Callable[[dict[str, object]], None] = lambda _event: None,
    ready_timeout: float = READY_TIMEOUT_SECONDS,
) -> dict[str, object]:
    """Reuse, start, restart or refuse the listener on `port`; the outcome.

    `restart` is None (never stop anything), `stale` or `always`, and a restart
    happens at most once. `expected_owner` is the reading a person saw when they
    asked for it: the stop is refused when the port changed hands since.
    """

    if restart is not None and restart not in RESTART_POLICIES:
        raise ValueError(f"unknown restart policy {restart!r}")

    unverified = ["could not verify the process listening on the port"]

    def read() -> dict[str, object] | None:
        try:
            return effects.read_owner()
        except launcher.LauncherError as error:
            unverified[0] = str(error)
            return None

    owner = read()
    report({"event": "probed", "owner": owner and owner.get("state")})
    restarted = respawned = False
    silent_since: float | None = None
    while True:
        if owner is None:
            return _failed(port, "unverified", unverified[0])
        state = owner.get("state")
        if state == "foreign":
            return _failed(port, "foreign", owner.get("detail"))
        if state == "free":
            outcome = _start(expected, effects, port, report, ready_timeout)
            if outcome is not None:
                return outcome
            if respawned:
                return _failed(port, "server-exited", "another start took the port as it was bound")
            # The port was free when read and taken when bound: another start won
            # the race. Read it again once; that server may be the one to reuse.
            respawned = True
            report({"event": "in-transition", "reason": "the port was taken as it was bound"})
            owner = read()
            continue
        if state != "managed":
            return _failed(port, "unverified", unverified[0])
        if restart != "always" or restarted:
            patience = LOADING_SECONDS if restart is None or restarted else RESTART_LOOK_SECONDS
            asked = effects.clock()
            left = 0.0 if silent_since is None else silent_since + patience - asked
            observed = effects.probe(max(HTTP_PROBE_SECONDS, left))
            silent = not observed.reachable or observed.incomplete
            if silent and silent_since is None:
                silent_since = asked
                report({"event": "in-transition", "reason": "the managed listener did not answer"})
            if silent_since is not None and silent and effects.clock() < silent_since + patience:
                # A server of another runtime answers at once and says so. One that
                # accepts the connection and says nothing is loading, and the probe
                # waiting in its queue is answered the moment it serves.
                effects.sleep(TRANSITION_WAIT_SECONDS)
                owner = read()
                continue
            if observed.reachable and runtime_matches(expected, observed.payload):
                report({"event": "decided", "action": "reuse", "pid": owner.get("pid")})
                return {"outcome": "reused", "port": port, "pid": owner.get("pid")}
            if restart is None or restarted:
                report({"event": "decided", "action": "offer-restart", "pid": owner.get("pid")})
                return {
                    "outcome": "stale",
                    "port": port,
                    "owner": owner,
                    "reasons": ["silent"] if silent else stale_reasons(expected, observed.payload),
                    "detail": f"the managed listener holds the port and did not answer within {patience:g} s"
                    if silent
                    else "the managed listener has a stale or unreadable runtime identity",
                }
        # The owner asked. An HTTP answer is never stop authority: the launcher
        # re-reads the listener's process identity under a held handle first.
        restarted = True
        target = expected_owner or owner
        report({"event": "decided", "action": "restart", "pid": target.get("pid")})
        stopped = effects.stop(target)
        report({"event": "stopped", "state": stopped.get("state"), "pid": stopped.get("pid")})
        if stopped.get("state") not in {"stopped", "free"}:
            return _failed(
                port,
                "foreign" if stopped.get("state") == "refused" else "stop-failed",
                stopped.get("detail") or "the managed listener could not be stopped safely",
            )
        released = _released(effects, port, target, read)
        if "outcome" in released:
            return released
        owner = released
        silent_since = None


def _released(
    effects: Effects,
    port: int,
    stopped: dict[str, object],
    read: Callable[[], dict[str, object] | None],
) -> dict[str, object]:
    """The reading once the stopped listener let go of the port, or a failure."""

    for _check in range(RELEASE_CHECKS):
        effects.sleep(RELEASE_WAIT_SECONDS)
        reading = read()
        if reading is None:
            return _failed(
                port, "unverified", "listener ownership could not be verified after stop"
            )
        # Another client can bind between two reads. A reused process id alone
        # cannot show that the process stopped here is still holding the port.
        now = launcher.after_stop(stopped, reading)
        if now == "taken" and reading["state"] != "managed":
            return _failed(port, "foreign", reading.get("detail"))
        if now != "releasing":
            return reading
    return _failed(port, "stop-failed", "the managed listener did not release the port")


def _start(
    expected: dict[str, object],
    effects: Effects,
    port: int,
    report: Callable[[dict[str, object]], None],
    ready_timeout: float,
) -> dict[str, object] | None:
    """Start a server on the free port and wait for it; None when it lost the port."""

    report({"event": "decided", "action": "start"})
    started = effects.start()
    if started is None:
        return None
    report({"event": "started", "pid": started.pid})
    if started.serves_here:
        return {"outcome": "serving", "port": port, "pid": started.pid, "runtime": expected}
    deadline = effects.clock() + ready_timeout
    while effects.clock() < deadline:
        effects.sleep(READY_POLL_SECONDS)
        if not started.alive():
            return None
        try:
            owner = effects.read_owner()
        except launcher.LauncherError:
            continue
        if owner.get("state") == "foreign":
            return _failed(port, "foreign", owner.get("detail"))
        if owner.get("state") != "managed":
            continue
        observed = effects.probe(HTTP_PROBE_SECONDS)
        if observed.reachable and runtime_matches(expected, observed.payload):
            return {"outcome": "started", "port": port, "pid": owner.get("pid")}
    return _failed(
        port,
        "timeout",
        f"the Valkama server did not expose the expected runtime identity within {round(ready_timeout)} s",
    )


def probe_runtime(port: int, timeout: float) -> Probe:
    """`GET /api/runtime` on the loopback listener, held to one deadline."""

    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        connection.connect()
    except OSError:
        connection.close()
        return Probe(reachable=False, incomplete=False, payload=None)
    try:
        connection.request("GET", "/api/runtime")
        response = connection.getresponse()
        body = response.read(_MOST_RUNTIME_BYTES + 1)
    except OSError, http.client.HTTPException:
        return Probe(reachable=True, incomplete=True, payload=None)
    finally:
        connection.close()
    if response.status != 200 or len(body) > _MOST_RUNTIME_BYTES:
        # An error still proves that something owns the port.
        return Probe(reachable=True, incomplete=False, payload=None)
    try:
        payload = json.loads(body.decode("utf-8"))
    except ValueError:
        payload = None
    return Probe(
        reachable=True, incomplete=False, payload=payload if isinstance(payload, dict) else None
    )


def _serve_arguments(current: dict[str, object], port: int) -> list[str]:
    return [str(current["python"]), str(current["shim"]), "serve", "--port", str(port)]


def machine_effects(
    directory: str | os.PathLike[str] | None,
    port: int,
    *,
    start: Callable[[], Started | None] | None = None,
) -> Effects:
    """The effects on this machine. `start` replaces the detached server start.

    Only the installed release may act on its port. A runtime identity names the
    directory it runs from, so to any other copy of the code, the same commit
    included, the installed server looks stale: it would be stopped, and the one
    started in its place, the same release again, would never match either.
    """

    current = launcher.managed_status(directory)
    if Path(str(current["source_script"])) != launcher.source_script():
        raise launcher.LauncherError(
            f"this command runs from {launcher.source_script().parent}, not from the installed "
            f"release {current.get('revision')}; nothing was stopped or started. Run it with "
            f"the same options through the installed command: "
            f'"{current["command"]}" launcher ensure-listener --port {port}'
        )

    def start_detached() -> Started | None:
        environment = dict(os.environ)
        environment["VALKAMA_PORT"] = str(port)
        environment.pop("ELECTRON_RUN_AS_NODE", None)
        child = processes.start_detached_process(
            _serve_arguments(current, port),
            cwd=Path(str(current["directory"])),
            env=environment,
        )
        return Started(pid=child.pid, alive=lambda: child.poll() is None)

    return Effects(
        read_owner=lambda: launcher.listener_status(directory, port=port),
        probe=lambda timeout: probe_runtime(port, timeout),
        stop=lambda owner: launcher.stop_listener(directory, port=port, expected=owner),
        start=start or start_detached,
    )


def ensure_listener(
    directory: str | os.PathLike[str] | None,
    port: int,
    *,
    restart: str | None = None,
    expected_owner: dict[str, object] | None = None,
    start: Callable[[], Started | None] | None = None,
    report: Callable[[dict[str, object]], None] = lambda _event: None,
) -> dict[str, object]:
    """`ensure` on this machine, for the launcher in `directory`."""

    try:
        effects = machine_effects(directory, port, start=start)
    except launcher.LauncherError as error:
        return _failed(port, "launcher", error)
    try:
        expected = static_assets.runtime_identity(static_assets.SOURCE_ROOT, static_assets.DIST_DIR)
    except (OSError, ValueError) as error:
        return _failed(
            port, "runtime", f"could not calculate the managed runtime identity: {error}"
        )
    return ensure(
        expected, effects, port=port, restart=restart, expected_owner=expected_owner, report=report
    )
