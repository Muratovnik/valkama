"""The process that runs the scripts conditions wait on, and the only one that does.

`valkama watch-runner` is one process per store, held to that by a lease, started at login
(`launcher watch-runner enable`) or by hand. The MCP server and the listener never load
this module; the import contracts in `pyproject.toml` hold them to it. No condition takes a
script in this version, so a pass runs none (`one_pass`).

A script runs with the owner's rights and nobody at the keyboard (`execute`):

- It starts as a list of arguments with no shell, with an environment of named variables
  only (`environment`): no token, nothing of Valkama's or a client's, and of the work the
  item's number alone.
- Its whole tree ends with it (`processes.contained`), at its time limit, when it may not
  run any longer, and on Windows when this process dies.

The store is opened for each pass and closed after it, so a migration waits for no idle
runner, and a store this build does not open is met by waiting, never by running anything.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from typing import IO

from . import launcher, processes, store, store_lock, utc
from .planning import watch_scripts
from .sqlite_snapshot import immediate_write

#: Between two passes, and between two looks at a script that runs.
PASS_SECONDS = 60.0
_LOOK_SECONDS = 1.0
#: The variable that names the item to the script: all it learns of the work.
ITEM_VARIABLE = "WATCH_ITEM"
#: What a script gets of this process's environment: where the system, its programs and
#: the user's own folders are. A name not here is not passed, whatever it holds.
_PASSED = frozenset(
    {
        "APPDATA",
        "COMMONPROGRAMFILES",
        "COMMONPROGRAMFILES(X86)",
        "COMPUTERNAME",
        "COMSPEC",
        "HOME",
        "HOMEDRIVE",
        "HOMEPATH",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "LOCALAPPDATA",
        "LOGNAME",
        "NUMBER_OF_PROCESSORS",
        "OS",
        "PATH",
        "PATHEXT",
        "PROCESSOR_ARCHITECTURE",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "TMPDIR",
        "TZ",
        "USER",
        "USERDOMAIN",
        "USERNAME",
        "USERPROFILE",
        "WINDIR",
    }
)


def environment(
    reference: str, *, cache: str, given: Mapping[str, str] | None = None
) -> dict[str, str]:
    """The environment of one run. Python writes no compiled files and looks for them in
    `cache`, an empty folder, not beside the script, so a run leaves nothing there."""

    source = os.environ if given is None else given
    passed = {name: value for name, value in source.items() if name.upper() in _PASSED}
    passed[ITEM_VARIABLE] = reference
    passed["PYTHONDONTWRITEBYTECODE"] = "1"
    passed["PYTHONPYCACHEPREFIX"] = cache
    return passed


def execute(
    argv: Sequence[str],
    cwd: str,
    env: Mapping[str, str],
    timeout: float,
    allowed: Callable[[], bool],
) -> watch_scripts.Run | None:
    """Run one script to its end, its limit or the moment `allowed` says no; how it went, or
    None when it was stopped because it may not run any longer."""

    if not allowed():
        return None
    tail = bytearray()
    code: int | None = None
    failure: str | None = "timeout"
    try:
        with processes.contained(
            list(argv),
            allow_breakaway=False,
            cwd=cwd,
            env=dict(env),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            creationflags=processes.NO_WINDOW,
        ) as process:
            reader = threading.Thread(target=_keep, args=(process.stdout, tail), daemon=True)
            reader.start()
            deadline = time.monotonic() + timeout
            while (left := deadline - time.monotonic()) > 0:
                try:
                    code = process.wait(timeout=min(_LOOK_SECONDS, left))
                except subprocess.TimeoutExpired:
                    if not allowed():
                        return None
                else:
                    failure = None
                    break
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        return watch_scripts.Run(None, "start", _said(str(error)))
    # The tree is gone, so the pipe has closed; a reader that lags is not waited for.
    reader.join(timeout=5)
    return watch_scripts.Run(code, failure, _said(bytes(tail).decode("utf-8", "replace")))


def _keep(stream: IO[bytes] | None, tail: bytearray) -> None:
    """Read all a script writes and keep its end."""

    if stream is None:
        return
    with contextlib.suppress(OSError, ValueError), stream:
        while chunk := os.read(stream.fileno(), 65_536):
            tail += chunk
            del tail[: -watch_scripts.OUTPUT_LIMIT]


def _said(output: str) -> str:
    lines = output.replace("\r\n", "\n").strip()
    return watch_scripts.visible(lines)[-watch_scripts.OUTPUT_LIMIT :]


def one_pass(conn: sqlite3.Connection, started_at: str) -> None:
    """Note that the runner passed, only with a condition waiting for a script, so an idle
    runner changes nothing in the store."""

    if watch_scripts.runner(conn).scripts:
        with immediate_write(conn):
            watch_scripts.passed(conn, os.getpid(), started_at)


def _superseded(current: Callable[[], str | None] | None) -> bool:
    """Whether the launcher names another release than the one this process runs."""

    if current is None:
        return False
    named = current()
    return named is not None and os.path.realpath(named) != str(launcher.source_script())


def serve(*, at_login: bool = False, pause: Callable[[float], None] = time.sleep) -> int:
    """Pass over the store until the login entry goes (`at_login`) or another release takes
    over; the exit code. A second runner of the same store leaves at once."""

    current = launcher.pinned_source_reader()
    started_at = utc.seconds(utc.now())
    with store_lock.listener_lease(store.db_path(), role="watch-runner") as held:
        if not held:
            _tell("another process runs the scripts of this store already")
            return 0
        while not _superseded(current):
            if at_login and launcher.WATCH_RUNNER_STORE.read() is None:
                return 0
            try:
                with contextlib.closing(store.connect()) as conn:
                    one_pass(conn, started_at)
            except (sqlite3.Error, OSError, RuntimeError, ValueError) as error:
                # A busy store, one of another build during an install, a write refused:
                # nothing more runs in this pass, and the next one starts anew.
                _tell(f"this pass stopped: {error}")
            pause(PASS_SECONDS)
    if at_login:
        # The lease is free by now, so the runner of the new release takes it.
        launcher.start_watch_runner(os.environ.get(launcher.LAUNCHER_ENV))
    return 0


def _tell(line: str) -> None:
    # The runner login starts has no console, and so no stderr.
    if sys.stderr is not None:
        sys.stderr.write(f"valkama watch-runner: {line}\n")
        sys.stderr.flush()
