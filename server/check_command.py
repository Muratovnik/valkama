"""`valkama check add`: an agent registers a script of its own as a condition to wait for.

The command is the one way to register a script. Whoever can give it already starts programs
with the owner's rights, so nobody is asked; a client without a shell gains no such right,
because no tool and no address does this, and the import contracts in `pyproject.toml` keep
this module out of every process that serves one.

A script is run at once, as the runner will run it later (`watch_runner.run`), and registered
only when it answers "not yet". One that has its answer already leaves nothing to wait for, and
one that could not answer would not later either. Nothing is written before that, and a store
that cannot be written, as from inside a client's sandbox, is found out before the script runs.
"""

from __future__ import annotations

import contextlib
import json
import os
import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass

from . import launcher, script_files, store, watch_runner
from .planning import calls, composed, watch_scripts
from .planning.condition_kind import CAME, LEAST_MINUTES, MOST_MINUTES, NEVER, NOT_YET
from .sqlite_snapshot import immediate_write

#: How often a script runs unless told, in minutes.
DEFAULT_MINUTES = 30
#: The tool the write is recorded under, and who a command line is: nobody proved it.
TOOL = "check add"
_IDENTITY = calls.Identity(state=calls.UNCONFIRMED, source=calls.CLI, client=calls.CLI)


class RefusedError(Exception):
    """Nothing was registered; the message says why and what to do."""


@dataclass(frozen=True)
class Added:
    """A registered script: its id, how often it runs, and what it wrote as it was tried."""

    check_id: str
    every_minutes: int
    output: str

    def lines(self) -> list[str]:
        named = json.dumps({"on": "script", "check": self.check_id})
        return [
            f"registered {self.check_id}: the script ran and answered not yet (exit code 10)",
            *_quoted(self.output),
            f"It runs every {self.every_minutes} min while a condition waits for it. Set one now:"
            f" {named} in watch, to be woken, or in the when of defer, to have the work come back.",
        ]


def add(argv: Sequence[str], cwd: str, *, every: int, timeout: int) -> Added:
    """Run the command `argv` in `cwd` and register it, or refuse."""

    _within("--every", every, LEAST_MINUTES, MOST_MINUTES)
    _within("--timeout", timeout, *watch_scripts.TIMEOUT[:2])
    _runnable()
    with contextlib.closing(_store()) as conn:
        if not watch_scripts.allowed(conn):
            raise RefusedError(
                "the owner turned the scripts of agents off in Valkama's settings. Wait for"
                " github, package, http or a signal instead"
            )
        try:
            fixed = script_files.fix(argv, cwd)
            output = _tried(fixed, timeout)
        except script_files.UnfitError as error:
            raise RefusedError(str(error)) from error
        with immediate_write(conn), calls.bind(_IDENTITY, TOOL):
            check_id = watch_scripts.keep(conn, fixed.argv, fixed.cwd, fixed.files, every, timeout)
    return Added(check_id, every, output)


def _within(name: str, value: int, least: int, most: int) -> None:
    if not least <= value <= most:
        raise RefusedError(f"{name} is a whole number from {least} to {most}")


def _runnable() -> None:
    """Refuse where nothing would ever run the script."""

    directory = os.environ.get(launcher.LAUNCHER_ENV)
    if not directory:
        raise RefusedError(
            "only the installed valkama command registers a script, because the process that"
            " runs it later is started through it: this is a checkout's own run"
        )
    try:
        launcher.watch_runner_command(directory)
    except launcher.LauncherError as error:
        raise RefusedError(
            f"nothing here can start the process that would run the script later: {error}."
            " Run your own process instead and have it send a signal"
        ) from error


def _store() -> sqlite3.Connection:
    """The store, proved to take a write from this process."""

    conn: sqlite3.Connection | None = None
    try:
        conn = store.connect()
        # Taking the write lock is what a file or a folder closed to writes refuses.
        with immediate_write(conn):
            pass
    except (sqlite3.Error, OSError) as error:
        if conn is not None:
            conn.close()
        busy = getattr(error, "sqlite_errorcode", 0) & 0xFF in (
            sqlite3.SQLITE_BUSY,
            sqlite3.SQLITE_LOCKED,
        )
        if busy:
            raise RefusedError(
                f"another process is writing the store ({error}): run this again in a minute"
            ) from error
        raise RefusedError(
            f"Valkama's store cannot be written from here ({error}), most likely because your"
            " client's sandbox forbids it. The script was not run. Run this same command outside"
            " the sandbox, the way your client asks for that; if it cannot, wait for github,"
            " package, http or a signal, which need no command"
        ) from error
    return conn


def _tried(fixed: script_files.Fixed, timeout: int) -> str:
    """What the script wrote as it answered "not yet"; any other end is refused."""

    ran = watch_runner.run(fixed.argv, fixed.cwd, timeout, lambda: True)
    assert ran is not None  # noqa: S101 - nothing stops this run but its time
    answer = watch_scripts.answer(ran, timeout)
    wrote = "".join(f"\n{line}" for line in _quoted(ran.output))
    if answer.found in (CAME, NEVER):
        said = "it has come" if answer.found == CAME else "it will not come"
        raise RefusedError(
            f"the condition is settled already: the script exited {ran.code}, {said}. There is"
            f" nothing to wait for, so nothing was registered{wrote}"
        )
    if answer.found != NOT_YET:
        raise RefusedError(
            f"nothing was registered: {_error(answer.error)}. A script answers by its exit code:"
            " 0, it came; 10, not yet; 20, it never will. It ran as it would later, with the PATH"
            " of your account and no variable of your shell, no token among them, in"
            f" {fixed.cwd}{wrote}"
        )
    changed = script_files.changed(fixed.files)
    if changed:
        raise RefusedError(
            f"nothing was registered: the run changed {', '.join(changed)}, and a change of the"
            " script's own files stops the check. Have it write in a folder other than its own"
        )
    return ran.output


def _error(error: composed.Text | None) -> str:
    return "the script gave no answer" if error is None else error.text


def _quoted(output: str) -> list[str]:
    """What the script wrote, set in so that nothing in it reads as a line of this command."""

    return [f"  | {line}" for line in output.splitlines()]
