"""What a session left running outside its turn, and whether what is known of it is up to date.

A turn that ended says nothing of the command or the subagent it started in the background.
The usage reader keeps those: `usage_runs.state` of a session's own run holds, in
`clock.background`, each background command, monitor and subagent from its start to the
notice of its end, and in `clock.open` each call with no result yet (`telemetry.usage_clock`).
`read` is the one reading of them, for whoever asks whether a session still works.

- **Up to date.** The reader follows the transcript a pass behind. A run is `current` only
  when it was read to the last byte its transcript holds now, by the reading this build
  makes. Of any other nothing may be concluded: what it says is running may have ended, and
  what started since is not in it.
- **A machine that was off** ended every process on it, and no notice says so. What started
  before `started`, the moment the machine started, is left out.
- **What it cannot see**: a command a client started apart from its own record, as a Codex
  skill that queues a message for later does, and one a subagent left running, which stands
  in the subagent's run and whose end that run may never hear.
"""

from __future__ import annotations

import json
import os
import sqlite3
from collections.abc import Collection
from dataclasses import dataclass

from ..telemetry import rollouts
from ..telemetry.usage_steps import ASKING
from ..telemetry.usage_store import READING

_RUNS = (
    "SELECT s.id, s.transcript_path, u.path, u.status, u.reading, u.read_offset,"
    " CASE WHEN json_valid(u.state) THEN json_extract(u.state, '$.clock.background') END AS left,"
    " CASE WHEN json_valid(u.state) THEN json_extract(u.state, '$.clock.open') END AS open"
    " FROM sessions s JOIN usage_runs u ON u.session_id = s.id AND u.agent_id = ''"
    " WHERE s.id IN (SELECT value FROM json_each(?))"
)


@dataclass(frozen=True)
class Left:
    """What one session's own run says is under way."""

    #: Whether the run was read to the end of its transcript.
    current: bool
    #: How many commands, monitors and subagents run in the background.
    background: int
    #: How many calls have no result yet, and whether every one of them asks a person.
    calls: int
    asking: bool


def read(conn: sqlite3.Connection, named: Collection[str], *, started: float) -> dict[str, Left]:
    """What each of these sessions left running, by its id; none for one with no run read.

    `started` is when the machine started, in seconds since the epoch.
    """

    found: dict[str, Left] = {}
    for row in conn.execute(_RUNS, (json.dumps(sorted(named)),)):
        left = json.loads(row["left"] or "{}")
        calls = json.loads(row["open"] or "{}")
        found[str(row["id"])] = Left(
            current=_current(row),
            background=sum(1 for one in left.values() if float(one["at"]) >= started),
            calls=len(calls),
            asking=bool(calls) and set(calls.values()) == {ASKING},
        )
    return found


def _current(row: sqlite3.Row) -> bool:
    if row["status"] != "reading" or int(row["reading"]) < READING:
        return False
    path, reported = str(row["path"]), str(row["transcript_path"] or "")
    located = rollouts.located(path)
    try:
        # A session that went on in another file is read from the old one until the next pass.
        if located and os.path.isfile(reported) and not os.path.samefile(reported, located):
            return False
        return located is not None and rollouts.size(located) == int(row["read_offset"])
    except (OSError, *rollouts.DAMAGED):
        return False
