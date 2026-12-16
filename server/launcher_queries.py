"""The launcher's three read-only answers, given without loading the command line.

The tray and the desktop app ask the managed launcher the same questions every
time a window opens: what runtime identity a new server would have (`runtime`),
whether the launcher is installed as its manifest says and the desktop app packs
the sources of the release it pins (`launcher status`),
who holds the port (`launcher listener status`), and, on the way to a window,
whether to reuse, start or restart the server there (`launcher ensure-listener`).
Each is a few milliseconds of work, but answering it through `cli` imported every
surface first -- the MCP catalogue, the HTTP handlers, the store -- which cost
about 150 ms per question, on the path between a click and a window. A server
this process goes on to serve imports them then, and only then.

So `valkama.py` hands these exact command lines here before it imports `cli`.
Anything that is not one of them, and any question that ends in an error,
returns None, and the full command line answers it instead: the error wording
then has one owner, and nothing here can drift from what `cli` would print.
"""

from __future__ import annotations

import contextlib
import json
import os
import sys
from collections.abc import Sequence

from . import launcher, listener_ensure, on_demand, static_assets
from .ops import configuration


def write_utf8() -> None:
    """Say what this process writes instead of letting the console decide.

    A planning space is full of Cyrillic titles and arrows. Redirect this output
    on a CP1251 console and the encoder raises on the first character it has no
    room for, which is what `summary` did from its first commit: the session
    hooks that run it were one arrow in a title away from failing.

    The same statement this project makes for authored text and for protocol
    bytes, applied to the one surface a console gets to re-encode.
    """
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            with contextlib.suppress(OSError, ValueError):
                reconfigure(encoding="utf-8", errors="strict")


def print_document(result: dict[str, object]) -> None:
    """How every launcher command prints its answer."""
    print(json.dumps(result, ensure_ascii=False, indent=1, sort_keys=True))  # noqa: T201


def print_runtime() -> None:
    """The canonical identity a new server process would expose."""
    identity = static_assets.runtime_identity(static_assets.SOURCE_ROOT, static_assets.DIST_DIR)
    print(static_assets.canonical_json(identity))  # noqa: T201


def _options(arguments: Sequence[str], allowed: frozenset[str]) -> dict[str, str] | None:
    """`--name value` and `--name=value` pairs, or None for anything else."""
    options: dict[str, str] = {}
    index = 0
    while index < len(arguments):
        argument = arguments[index]
        name, separator, value = argument.partition("=")
        if name not in allowed or name in options:
            return None
        if not separator:
            index += 1
            if index >= len(arguments) or arguments[index].startswith("--"):
                return None
            value = arguments[index]
        options[name] = value
        index += 1
    return options


def expected_owner(raw: str) -> dict[str, object]:
    """A previous listener status may narrow a stop, never authorize one."""
    owner = json.loads(raw)
    if (
        not isinstance(owner, dict)
        or owner.get("state") != "managed"
        or type(owner.get("port")) is not int
        or type(owner.get("pid")) is not int
        or owner["pid"] <= 0
        or not isinstance(owner.get("process_identity"), str)
        or not isinstance(owner.get("executable_path"), str)
        or ("on_demand" in owner and owner["on_demand"] is not True)
    ):
        raise ValueError("expected a managed launcher listener status")
    return owner


def ensure_listener(
    directory: str | None,
    port: int,
    *,
    restart: str | None,
    expected_owner: dict[str, object] | None,
    serve: bool,
) -> None:
    """One compact JSON outcome on stdout, the events on the way as JSON lines on stderr.

    With `serve` and a free port, this process binds the port, says `serving` and
    becomes the server: the desktop app starts it as a child it owns, so the server
    ends with the app and its last words reach the app's window.
    """
    bound = []

    def start_here() -> listener_ensure.Started | None:
        try:
            bound.append(on_demand.bind(port))
        except OSError:
            return None
        return listener_ensure.Started(pid=os.getpid(), alive=lambda: True, serves_here=True)

    def report(event: dict[str, object]) -> None:
        print(json.dumps(event, ensure_ascii=False, sort_keys=True), file=sys.stderr, flush=True)  # noqa: T201

    write_utf8()
    outcome = listener_ensure.ensure_listener(
        directory,
        port,
        restart=restart,
        expected_owner=expected_owner,
        start=start_here if serve else None,
        report=report,
    )
    print(json.dumps(outcome, ensure_ascii=False, sort_keys=True), flush=True)  # noqa: T201
    if bound:
        # The server, once this process is to be it, and not before.
        from .http_surface import serve_main

        serve_main(port, adopted=bound[0])


def _ensure_arguments(arguments: Sequence[str]) -> tuple[dict[str, str], bool] | None:
    """`ensure-listener`'s options and whether `--serve` was given, or None for anything else."""
    rest = list(arguments)
    serve = "--serve" in rest
    if serve:
        rest.remove("--serve")
    options = _options(rest, frozenset({"--directory", "--port", "--restart", "--expected-owner"}))
    if options is None or "--serve" in rest:
        return None
    return options, serve


def main(argv: Sequence[str]) -> int | None:
    """Answer one read-only launcher question, or None to leave it to `cli`."""
    arguments = list(argv)
    if arguments[:2] == ["launcher", "ensure-listener"]:
        return _ensure_main(arguments[2:])
    if arguments == ["runtime"]:
        write_utf8()
        print_runtime()
        return 0
    if arguments[:2] == ["launcher", "status"]:
        options = _options(arguments[2:], frozenset({"--directory"}))
    elif arguments[:3] == ["launcher", "listener", "status"]:
        options = _options(arguments[3:], frozenset({"--directory", "--port"}))
    else:
        return None
    if options is None:
        return None
    try:
        if arguments[1] == "status":
            result = launcher.report(options.get("--directory"))
        else:
            port = int(options.get("--port", "8642"))
            result = launcher.listener_status(options.get("--directory"), port=port)
    except ValueError, launcher.LauncherError:
        return None
    write_utf8()
    print_document(result)
    return 0


def _ensure_main(arguments: Sequence[str]) -> int | None:
    """`launcher ensure-listener`, or None to let `cli` word what is wrong with it."""
    parsed = _ensure_arguments(arguments)
    if parsed is None:
        return None
    options, serve = parsed
    try:
        port = int(options["--port"]) if "--port" in options else configuration.listener_port()
        owner = (
            expected_owner(options["--expected-owner"]) if "--expected-owner" in options else None
        )
    except ValueError:
        return None
    restart = options.get("--restart")
    if (
        not 1 <= port <= 65535
        or (restart is not None and restart not in listener_ensure.RESTART_POLICIES)
        or (owner is not None and owner["port"] != port)
    ):
        return None
    ensure_listener(
        options.get("--directory"), port, restart=restart, expected_owner=owner, serve=serve
    )
    return 0
