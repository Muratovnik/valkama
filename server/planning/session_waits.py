"""What will start a session's next turn after its last one ended, as the store knows it.

A session that ended its turn with nothing in the background may still go on: it set a watch
that wakes it, or something just written wakes it and its client has not told it yet. `read`
says both, for whoever asks whether a session still works.

Each kind of condition says by itself how it may come (`conditions.Kind.comes`), so that a
new kind has to say it too:

- `SOON`: from outside, whatever the sessions here do, and soon: a signal of a process, a
  script, a commit's checks, a moment within `NEAR`. The session goes on by itself: its wait
  is work (`Waits.goes_on`).
- `BY_OTHERS`: only the other sessions or a person bring it, such as an item's state, an
  answer or the other sessions' end. Such a wait is not work. Once all the rest have
  finished nobody but a person is left to bring it, and two sessions that wait for each
  other would otherwise each keep the other from ever counting as finished.
- `FAR`: from outside, at a time nobody here can tell or beyond `NEAR`: a later moment, a
  release of somebody's package. Not work either: a machine is not kept on for it.

A question the session asked, or a comment of its that awaits a reply, is brought by others
in the same way. What a session of the last two kinds waits for is told (`Waits.on`), since
whoever is told that it finished decides whether to wait on.

What wakes a session is told to it within seconds, so it counts as work for as long as a
finished session has to be silent, and not after: a client that is closed never hears it. It
is a watch of the session that ended, a question asked of it, an answer or a reply to its
own, anything others wrote on an item it holds or on what blocks one, and what a person or
Valkama wrote over that item or on what it follows. That is wider than what the client hook
wakes for (`hooks.notify`), which costs a wait of minutes and never an early end.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Protocol

from .. import utc
from ..hooks import notify
from . import composed, deferral, event_detail

#: How a condition may come (see the module).
SOON, BY_OTHERS, FAR = "soon", "by_others", "far"
#: How near a known moment is to be soon.
NEAR = timedelta(hours=6)

Params = Mapping[str, object]


class Kind(Protocol):
    """What is asked of a kind of condition (`conditions.Kind`)."""

    @property
    def comes(self) -> Callable[[Params, datetime], str]: ...
    @property
    def said(self) -> Callable[[sqlite3.Connection, Params], composed.Text]: ...


@dataclass
class Waits:
    """What one session waits for."""

    #: Whether something wakes it soon with no help of a person or another session.
    goes_on: bool = False
    #: Whether it waits on a condition this build cannot read.
    unknown: bool = False
    #: What else it waits for, the oldest first.
    on: list[composed.Text] = field(default_factory=list)

    def add(self, wait: composed.Text) -> None:
        if wait not in self.on:
            self.on.append(wait)


_WATCHES = (
    "SELECT session_id, work_item_id, condition, params, wakes FROM work_item_watches"
    " WHERE state = 'waiting' ORDER BY since, watch_id"
)
#: The questions these sessions asked that nobody answered, with whether a person is asked.
_QUESTIONS = (
    "SELECT c.session_id, r.request_id, r.work_item_id, r.addressee IS NULL AS of_owner"
    " FROM work_item_requests r JOIN work_item_events e ON e.work_item_id = r.work_item_id"
    " AND e.action = 'request_created' AND e.detail = r.request_id"
    " JOIN execution_events c ON c.id = e.call_id"
    " WHERE r.status = 'pending' AND r.comment_id IS NULL"
    " AND c.session_id IN (SELECT value FROM json_each(?)) ORDER BY e.id"
)
#: The comments these sessions await a reply to on open items: one that nobody answered and
#: no decision about the thread ended, a row for each item.
_UNANSWERED = (
    "SELECT c.session_id, m.work_item_id FROM work_item_comments m"  # noqa: S608 - constant text
    " JOIN execution_events c ON c.id = m.call_id"
    " JOIN work_items w ON w.work_item_id = m.work_item_id"
    " JOIN workflow_states s ON s.state_id = w.state_id"
    " WHERE m.awaits_reply = 1 AND s.is_terminal = 0"
    " AND c.session_id IN (SELECT value FROM json_each(?))"
    f" AND NOT {event_detail.ANSWERED_SQL.format(row='m', call='c')}"
    f" AND NOT COALESCE({event_detail.ENDED_WAIT_SQL.format(row='m')}, 0)"
    " GROUP BY c.session_id, m.work_item_id ORDER BY MIN(m.id)"
)
#: What woke a session by itself since a moment: its watch ended, it was asked, its question
#: was answered, or somebody wrote where it awaits a reply.
_TOLD = (
    "SELECT session_id FROM work_item_watches"
    " WHERE state IN ('fired', 'expired') AND ended_at >= ?1"
    " UNION SELECT addressee FROM work_item_requests"
    "  WHERE addressee IS NOT NULL AND status = 'pending' AND created_at >= ?1"
    " UNION SELECT c.session_id FROM work_item_requests r JOIN work_item_events e"
    "  ON e.work_item_id = r.work_item_id AND e.action = 'request_created'"
    "  AND e.detail = r.request_id JOIN execution_events c ON c.id = e.call_id"
    "  WHERE r.resolved_at >= ?1 AND c.session_id IS NOT NULL"
    " UNION SELECT c.session_id FROM work_item_comments r JOIN work_item_comments a"
    "  ON a.awaits_reply = 1 AND a.id < r.id AND (r.reply_to = COALESCE(a.reply_to, a.id)"
    "   OR r.reply_to_request = a.reply_to_request)"
    "  JOIN execution_events c ON c.id = a.call_id"
    "  WHERE r.created_at >= ?1 AND c.session_id IS NOT NULL"
)
#: Each item something was written on since a moment, with the session that wrote it, or on
#: what blocks it; and, where a person or Valkama wrote (`above`), everything under it.
_WRITTEN = (
    "WITH RECURSIVE fresh(item, call) AS (SELECT work_item_id, call_id FROM work_item_events"
    "  WHERE created_at >= ?1"
    " UNION SELECT work_item_id, call_id FROM work_item_comments WHERE created_at >= ?1),"
    " wrote(item, writer, above) AS (SELECT f.item, COALESCE(c.session_id, ''),"
    "  COALESCE(c.identity_source, '') IN ('browser', 'valkama')"
    "  FROM fresh f LEFT JOIN execution_events c ON c.id = f.call),"
    " reached(item, writer, above) AS (SELECT item, writer, above FROM wrote"
    "  UNION SELECT l.to_id, w.writer, 0 FROM wrote w"
    "   JOIN work_item_links l ON l.from_id = w.item AND l.kind = 'blocks'"
    "  UNION SELECT i.work_item_id, r.writer, 1 FROM reached r"
    "   JOIN work_items i ON i.parent_id = r.item WHERE r.above)"
    " SELECT item, writer, above FROM reached"
)
_FOLLOWERS = (
    "SELECT DISTINCT session_id FROM work_item_subscriptions"
    " WHERE follows = 1 AND work_item_id IN (SELECT value FROM json_each(?))"
)
_HOLDERS = (
    "SELECT w.work_item_id, w.checklist, c.session_id AS claimed_by FROM work_items w"
    " LEFT JOIN execution_events c ON c.id = w.claim_call_id AND w.claim_ref != ''"
    " WHERE w.work_item_id IN (SELECT value FROM json_each(?))"
)


def read(
    conn: sqlite3.Connection,
    named: Collection[str],
    now: datetime,
    kinds: Mapping[str, Kind],
    *,
    told_within: timedelta,
) -> dict[str, Waits]:
    """What each of these sessions waits for at `now`; every one of them is in the answer.

    `kinds` is the registry of conditions (`conditions.KINDS`), which reads this module's
    answer itself. What was written for a session within `told_within` is about to wake it.
    """

    found = {session: Waits() for session in named}
    if not found:
        return found
    questions = conn.execute(_QUESTIONS, (json.dumps(sorted(found)),)).fetchall()
    _watched(conn, found, now, kinds, asked={str(row["request_id"]) for row in questions})
    for row in questions:
        item = deferral.reference(conn, str(row["work_item_id"]))
        found[str(row["session_id"])].add(
            composed.wait("owner", f"the owner's answer on {item}", reference=item)
            if row["of_owner"]
            else composed.wait("session", f"another session's answer on {item}", reference=item)
        )
    for row in conn.execute(_UNANSWERED, (json.dumps(sorted(found)),)):
        item = deferral.reference(conn, str(row["work_item_id"]))
        found[str(row["session_id"])].add(
            composed.wait("reply", f"a reply on {item}", reference=item)
        )
    for session in _told(conn, found, utc.seconds(now - told_within)):
        found[session].goes_on = True
    return found


def _watched(
    conn: sqlite3.Connection,
    found: dict[str, Waits],
    now: datetime,
    kinds: Mapping[str, Kind],
    *,
    asked: Collection[str],
) -> None:
    """What the waiting watches say of these sessions. One wakes the session that set it, and,
    where it wakes all, whoever holds its item; `asked` are the questions of the sessions'
    own, which are told by whom they ask."""

    watches = conn.execute(_WATCHES).fetchall()
    held = _holders(conn, {str(row["work_item_id"]) for row in watches}, found)
    for row in watches:
        params = json.loads(str(row["params"]))
        kind = kinds.get(str(row["condition"]))
        setter = str(row["session_id"])
        others = held.get(str(row["work_item_id"]), set()) if row["wakes"] == "all" else set()
        for session in ({setter} | others) & set(found):
            if kind is None:
                found[session].unknown = True
            elif kind.comes(params, now) == SOON:
                found[session].goes_on = True
            elif session == setter and params.get("question") not in asked:
                said = kind.said(conn, params)
                found[session].add(composed.wait("condition", said.text, condition=said.message()))


def _told(conn: sqlite3.Connection, named: Collection[str], since: str) -> set[str]:
    """Which of these sessions something written since that moment is about to wake."""

    told = {str(row[0]) for row in conn.execute(_TOLD, (since,))}
    written = conn.execute(_WRITTEN, (since,)).fetchall()
    above = sorted({str(row["item"]) for row in written if row["above"]})
    told |= {str(row[0]) for row in conn.execute(_FOLLOWERS, (json.dumps(above),))}
    held = _holders(conn, {str(row["item"]) for row in written}, named)
    for row in written:
        # Nobody is woken by its own words.
        told |= held.get(str(row["item"]), set()) - {str(row["writer"])}
    return told & set(named)


def _holders(
    conn: sqlite3.Connection, items: Iterable[str], named: Collection[str]
) -> dict[str, set[str]]:
    """Which of these sessions hold each item, by its claim or an open step, their
    subagents' included."""

    suffixes = {notify.holder_suffix(session, None): session for session in named}
    found: dict[str, set[str]] = {}
    for row in conn.execute(_HOLDERS, (json.dumps(sorted(items)),)):
        steps = json.loads(str(row["checklist"]))
        holders = {
            session for suffix, session in suffixes.items() if notify.holds_open_step(steps, suffix)
        }
        if row["claimed_by"] in named:
            holders.add(str(row["claimed_by"]))
        if holders:
            found[str(row["work_item_id"])] = holders
    return found
