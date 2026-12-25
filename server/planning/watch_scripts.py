"""The scripts conditions wait on, as the process that runs them and the readers share them.

A script runs in `server.watch_runner`, a process of its own, and nothing here starts one.
This module holds how a run went (`Run`), how the text it wrote is shown (`visible`) and
when the runner last passed (`runner`). No condition takes a script in this version
(`conditions.KINDS`), so the runner has none to run.
"""

from __future__ import annotations

import sqlite3
import unicodedata
from dataclasses import dataclass
from datetime import timedelta

from .. import utc
from . import deferral, leases

#: How much of a run's output is kept, in characters: its end.
OUTPUT_LIMIT = 4096
#: How long the runner may be silent, with a script to run, before it reads as stopped.
STALE = timedelta(minutes=5)
#: Characters that take room and show nothing, though Unicode counts them as printable.
_BLANK = frozenset("\u115f\u1160\u2800\u3164\uffa0")


def visible(output: str) -> str:
    """What a script wrote with everything a reader would miss or misread shown by its code:
    what does not print, reorders the line, as a letter written from right to left does, or
    joins the character before it. Line ends and tabs stay."""

    return "".join(
        one
        if one in "\n\t"
        or (
            one.isprintable()
            and one not in _BLANK
            and one != "\u27e8"
            and unicodedata.category(one) not in ("Mn", "Me")
            and unicodedata.bidirectional(one) not in ("R", "AL", "AN")
        )
        else f"\u27e8U+{ord(one):04X}\u27e9"
        for one in output
    )


@dataclass(frozen=True)
class Run:
    """How one run went: the exit code, or why there is none (`timeout` or `start`), and
    the end of what it wrote."""

    code: int | None
    failure: str | None = None
    output: str = ""


def passed(conn: sqlite3.Connection, process_id: int, started_at: str) -> None:
    """The runner's heartbeat: one row, written over."""

    conn.execute(
        "INSERT INTO watch_runner(id, process_id, started_at, passed_at) VALUES(1,?,?,?)"
        " ON CONFLICT(id) DO UPDATE SET process_id = excluded.process_id,"
        " started_at = excluded.started_at, passed_at = excluded.passed_at",
        (process_id, started_at, deferral.stamp(leases.utc_now())),
    )


@dataclass(frozen=True)
class Runner:
    """When the runner last passed, how many conditions wait for a script to run, and whether
    it has been silent longer than it may with one of them."""

    passed_at: str | None
    scripts: int
    stopped: bool


#: The conditions on both carriers that wait for a run: one an earlier build left has none
#: to come, and so no time for it.
_WAITING = (
    "SELECT COUNT(*), MIN(since) FROM (SELECT since FROM work_item_watches"
    " WHERE state = 'waiting' AND condition = 'script' AND next_check_at IS NOT NULL"
    " UNION ALL SELECT condition_since FROM work_item_deferrals"
    " WHERE condition = 'script' AND next_check_at IS NOT NULL)"
)


def runner(conn: sqlite3.Connection) -> Runner:
    scripts, since = conn.execute(_WAITING).fetchone()
    found = conn.execute("SELECT passed_at FROM watch_runner").fetchone()
    passed_at = None if found is None else str(found[0])
    last = max(str(since or ""), passed_at or "")
    stopped = bool(scripts) and utc.parse(last) + STALE < leases.utc_now()
    return Runner(passed_at, int(scripts), stopped)
