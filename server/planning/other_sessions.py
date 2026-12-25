"""Whether every other agent session on this machine has finished its work.

An agent waits for this before it does what would cut the others off, such as shutting the
computer down, so finishing is what has to be shown, and every doubt reads as work. A
session that ended its turn may only be waiting: for a command or a subagent it left in the
background, whose notice starts its next turn. Silence alone does not tell the two apart.

A session has finished when all of this holds at once:

- its last turn is over (`live_work`), or waits for a person in the middle: such a session
  goes no further by itself, and it is named apart (`Others.asking`);
- it has no live subagent (`live_work`), nothing in the background and no call without a
  result (`background_work`);
- nothing it waits for wakes it soon and by itself, such as a signal it set a watch on, and
  nothing just written is about to (`session_waits`);
- nothing was heard of it for `QUIET`, or for `UNSEEN_QUIET` where work it goes on with may
  be out of sight: a Codex session, which may have started a command apart from its record,
  and a turn whose end no hook told, such as one a person interrupted.

A session whose turn is over and that waits for the other sessions or a person, or for
something far off, has finished, since it goes no further while the rest are still. It is
named apart with what it waits for (`Others.expecting`), and whoever is told decides.

A session that ended needs the silence alone, since its client took its work with it. One
last heard before the machine started is of a client that is gone, and is not counted; nor
is one that had no prompt and wrote nothing, nor the session that asks, with its subagents.
One known by its writes to Planning alone, with no hook, is held to the longer silence. An
attempt Valkama itself runs counts as a session at work.

What is known may be behind: a session whose transcript the usage reader has not read to the
end, or one that waits on a condition another build wrote, makes the answer `UNREAD`, never
`FINISHED`. Agents in a cloud, and a client with neither
hooks nor calls to Valkama, are not in the store at all, and whoever is told the answer has to be told that too.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from .. import processes, utc
from . import background_work, composed, leases, live_work, participation, session_waits
from .condition_kind import Kind

#: How long a finished session has been silent. The reader of transcripts is a minute or two
#: behind, and a session answers a notice within seconds.
QUIET = timedelta(minutes=10)
#: The same where a session may go on with what the store does not show. The longest silence
#: measured before a Codex session's own command woke it was 56 minutes.
UNSEEN_QUIET = timedelta(minutes=60)
#: How far back a session is looked for when the system does not say when the machine started.
_UNKNOWN_START = timedelta(days=7)

AT_WORK, UNREAD, FINISHED = "at_work", "unread", "finished"
_CLAUDE = "claude"

#: The top-level sessions but the one that asks, heard from since the machine started by a
#: hook, a subagent's hook or their transcript, and that had a prompt or wrote to Planning;
#: each with when it was last heard from and whether a hook told of a prompt.
_SESSIONS = (
    "WITH heard AS MATERIALIZED (SELECT s.id, s.client, s.status, s.transcript_path,"
    " MAX(s.last_seen, COALESCE((SELECT MAX(a.last_seen) FROM sessions a"
    "  WHERE a.parent_session_id = s.id AND a.parent_session_id != ''), ''),"
    " COALESCE((SELECT u.last_at FROM usage_runs u"
    "  WHERE u.session_id = s.id AND u.agent_id = ''), '')) AS heard"
    " FROM sessions s WHERE s.parent_session_id = '' AND s.id != ?1)"
    " SELECT h.*, (SELECT MAX(e.kind = 'prompt') FROM execution_events e"
    "  WHERE e.session_id = h.id AND e.kind IN ('prompt', 'planning_write')"
    "  AND COALESCE(e.agent_id, '') = '') AS prompted"
    " FROM heard h WHERE h.heard >= ?2 AND prompted IS NOT NULL ORDER BY h.heard DESC, h.id"
)
#: An attempt Valkama's runner has in hand, but one the asking session goes on in.
_ATTEMPTS = (
    "SELECT 1 FROM executions x WHERE x.status IN ('starting', 'running') AND x.started_at >= ?2"
    " AND NOT EXISTS(SELECT 1 FROM execution_sessions l"
    "  WHERE l.execution_id = x.execution_id AND l.session_id = ?1) LIMIT 1"
)


@dataclass(frozen=True)
class Session:
    session_id: str
    client: str


@dataclass(frozen=True)
class Expecting:
    """A session whose turn is over, and what it waits for from others, the oldest first."""

    session: Session
    on: tuple[composed.Text, ...]


@dataclass(frozen=True)
class Others:
    """What the other sessions are doing: `AT_WORK`, `UNREAD` or `FINISHED`, with those that
    finished, those that stand in the middle of a turn for a person, and those that wait for
    others, latest heard first. Each session is in one list, and the lists are whole only
    when all have finished."""

    found: str
    finished: tuple[Session, ...] = ()
    asking: tuple[Session, ...] = ()
    expecting: tuple[Expecting, ...] = ()


def read(
    conn: sqlite3.Connection,
    asker: str,
    now: datetime,
    kinds: Mapping[str, Kind],
) -> Others:
    """What every session but `asker` is doing at `now`; `kinds` are the conditions a watch of
    theirs may wait on (`conditions.KINDS`)."""

    if not live_work.holds_everything(conn):
        return Others(UNREAD)
    booted = processes.machine_started()
    started = (now - _UNKNOWN_START).timestamp() if booted is None else booted
    since = utc.seconds(datetime.fromtimestamp(started, UTC))
    if conn.execute(_ATTEMPTS, (asker, since)).fetchone() is not None:
        return Others(AT_WORK)
    rows = conn.execute(_SESSIONS, (asker, since)).fetchall()
    left = background_work.read(conn, [str(row["id"]) for row in rows], started=started)
    seen = live_work.placed(conn, (), settings=participation.load(conn)).sessions
    if any(_at_work(row, seen.get(str(row["id"])), left.get(str(row["id"])), now) for row in rows):
        return Others(AT_WORK)
    # The client of a session that ended is gone, and nothing wakes it.
    open_ = [str(row["id"]) for row in rows if row["status"] == "active"]
    waits = session_waits.read(conn, open_, now, kinds, told_within=QUIET)
    if any(one.goes_on for one in waits.values()):
        return Others(AT_WORK)
    unread = any(one.unknown for one in waits.values())
    finished: list[Session] = []
    asking: list[Session] = []
    expecting: list[Expecting] = []
    for row in rows:
        session = str(row["id"])
        run = left.get(session)
        work = seen.get(session)
        if row["status"] == "active" and not (_unreadable(row) if run is None else run.current):
            unread = True
        named = Session(session, str(row["client"]))
        if work is not None and work.asks:
            asking.append(named)
        elif session in waits and waits[session].on:
            expecting.append(Expecting(named, tuple(waits[session].on)))
        else:
            finished.append(named)
    if unread:
        return Others(UNREAD)
    return Others(FINISHED, tuple(finished), tuple(asking), tuple(expecting))


def _unreadable(row: sqlite3.Row) -> bool:
    """Whether no hook told of the session: no transcript is known, and its silence alone says
    anything of it."""

    return not row["prompted"] and not row["transcript_path"]


def _at_work(
    row: sqlite3.Row,
    work: live_work.SessionWork | None,
    run: background_work.Left | None,
    now: datetime,
) -> bool:
    active = row["status"] == "active"
    if active and work is not None and work.state == live_work.WORKING:
        return True
    if active and run is not None and run.background:
        return True
    asks = active and work is not None and work.asks
    # The call that asks is open itself; another beside it may still be running.
    if active and run is not None and run.calls > (1 if asks else 0) and not run.asking:
        return True
    last = leases.moment(row["heard"])
    over = asks or (work is not None and work.turn is not None)
    known = str(row["client"]) == _CLAUDE and (over or not active)
    # One that ended and left no transcript, as a client's own short calls do, is not gone on with.
    never_woken = not active and run is None and not row["transcript_path"]
    return last is None or now - last < (QUIET if known or never_woken else UNSEEN_QUIET)
