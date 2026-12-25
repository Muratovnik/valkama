"""The condition `script`: a script an agent registered in its shell exits 0.

A call names the script by the id `valkama check add` gave it (`watch_scripts`) and can name
nothing else of it: no tool and no address registers one. The row keeps the id beside the
command and the interval as they were registered, so the condition can be read once the
script is registered no more. A row an earlier build wrote holds the command alone; it is
shown, and never run.
"""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Mapping
from datetime import datetime

from .. import own_command
from . import composed, model, watch_scripts
from .condition_kind import (
    BY_OTHERS,
    DEFER,
    SOON,
    TAG,
    WAITS,
    WATCH,
    Answer,
    Asked,
    Kind,
    Params,
    Usage,
    Wait,
    impossible,
    text,
)

NAME = "script"
#: The most characters of a script's command a card shows.
_COMMAND_LIMIT = 160


def _first() -> str:
    """What registers a script, as a refusal gives it."""

    command = own_command.line("check", "add", "--every", "30", "--", "python", "C:/path/check.py")
    return f"Register the script in your shell first: `{command}` prints the id to name"


def _parse(asked: Asked, entry: Mapping[str, object]) -> dict[str, object]:
    if "check" not in entry:
        raise model.PlanningError(f"{TAG} check names a registered script. {_first()}")
    check_id = text(entry, "check")
    if not watch_scripts.allowed(asked.conn):
        raise impossible(
            "the owner turned the scripts of agents off, so none runs: wait for github, package,"
            " http or a signal instead"
        )
    found = watch_scripts.registered(asked.conn, check_id)
    if found is None:
        raise model.PlanningError(
            f"{TAG} no script is registered as {check_id} in check. {_first()}"
        )
    return {
        "check": found.check_id,
        "argv": list(found.argv),
        "every_minutes": found.every_minutes,
    }


def _read(_conn: sqlite3.Connection, _wait: Wait, _now: datetime) -> Answer:
    """The process that runs the script says when it came."""

    return WAITS


def _said(_conn: sqlite3.Connection, params: Params) -> composed.Text:
    """The script by its command: what does not print is shown by its code, and no argument
    closes the marks around the line."""

    argv = params["argv"]
    program, *given = [str(one) for one in argv] if isinstance(argv, list) else [str(argv)]
    line = " ".join((os.path.basename(program.replace("\\", "/")), *given)).replace("`", "'")
    line = "".join(one if one.isprintable() else f"\u27e8U+{ord(one):04X}\u27e9" for one in line)
    if len(line) > _COMMAND_LIMIT:
        line = line[: _COMMAND_LIMIT - 1] + "\u2026"
    every = _every(params)
    return composed.watch(
        "script", f"when `{line}` exits 0, run every {every} min", command=line, every=every
    )


def _comes(conn: sqlite3.Connection, _wait: Wait, _now: datetime) -> str:
    """By itself, unless the owner keeps the scripts of agents from running."""

    return SOON if watch_scripts.allowed(conn) else BY_OTHERS


def _every(params: Params) -> int:
    return int(str(params["every_minutes"]))


KIND = Kind(
    NAME,
    frozenset({"check"}),
    _parse,
    _read,
    _said,
    _comes,
    carriers=frozenset({WATCH, DEFER}),
    every=_every,
    first=_first,
    usage=(
        Usage(
            "`check`",
            "the script you registered as `check` with `valkama check add` in your shell exits 0",
        ),
    ),
)
