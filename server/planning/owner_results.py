"""Turn results the owner has not opened yet, distinct from questions.

Only the latest completed top-level turn per local session is offered, and only while no newer
turn of it is under way: what the session says then is not what it came to, and its own end will
bring a result. One nobody opened within `NEWS_DAYS` is no news any more. A receipt in the
session's stream identifies the precise execution event the person opened, by the event or by the
moment up to which the conversation was seen. Neither reading the list nor opening a session
elsewhere answers a question.

A row names the task its turn wrote to most, or, when the turn wrote to none, the one the session
holds, and how many more there are.

A row is called what the live list calls the session (`live_sessions.names`), and says how the
agent's last message begins, which is read from the end of the session's journal and stored
nowhere.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from collections.abc import Mapping

from .. import utc_time
from ..reference_sql import human_id_sql
from ..sqlite_snapshot import read_snapshot
from ..store_identity.metadata import read_store_metadata
from . import held, item_projects, live_sessions, model, questions, read_model, task_filter

LIMIT = 25
#: How long an unopened result is news: older ones stay in their conversations.
NEWS_DAYS = 7
_OPENED = "owner_result_opened"
_OWN_END = "e.kind = 'turn_end' AND COALESCE(e.agent_id, '') = ''"

# Read stops in event time. The spool can deliver an older turn last, and the
# client and this machine need not have identical clocks.
_LATEST = (
    "WITH latest AS MATERIALIZED ("  # noqa: S608 - the event predicate is constant
    " SELECT s.id AS session, s.work_item_id, s.client,"
    " (SELECT e.id FROM execution_events e WHERE e.session_id = s.id"
    f" AND e.session_id IS NOT NULL AND {_OWN_END}"
    " ORDER BY julianday(coalesce(e.occurred_at, e.received_at)) DESC, e.id DESC LIMIT 1)"
    " AS event_id FROM sessions s WHERE s.parent_session_id = '')"
)

# A launch names its work item explicitly. A session started outside Valkama
# may still have written to items during the turn: the one it wrote to most is what
# the turn was about, and a finding filed on the way is not.
# Read the turn boundaries once per result. An earlier stop at or after the
# last prompt leaves us without evidence that this turn owns any writes.
_ITEMS_IN_TURN = """
    WITH boundary AS MATERIALIZED (
        SELECT max(julianday(coalesce(p.occurred_at, p.received_at)))
                   FILTER (WHERE p.kind = 'prompt') AS started,
               max(julianday(coalesce(p.occurred_at, p.received_at)))
                   FILTER (WHERE p.kind = 'turn_end') AS finished
        FROM execution_events p
        WHERE p.session_id = r.session AND p.session_id IS NOT NULL
          AND p.id != e.id AND p.kind IN ('prompt', 'turn_end')
          AND coalesce(p.agent_id, '') = ''
          AND julianday(coalesce(p.occurred_at, p.received_at))
              <= julianday(coalesce(e.occurred_at, e.received_at))
    )
    SELECT w.work_item_id
    FROM boundary CROSS JOIN execution_events w
    WHERE w.session_id = r.session AND w.session_id IS NOT NULL
      AND w.kind = 'planning_write' AND w.work_item_id IS NOT NULL
      AND w.identity_state = 'confirmed'
      AND coalesce(w.agent_id, '') = ''
      AND (boundary.finished IS NULL OR boundary.started > boundary.finished)
      AND julianday(w.received_at) <= julianday(coalesce(e.occurred_at, e.received_at))
      AND julianday(w.received_at) >= boundary.started
    GROUP BY w.work_item_id ORDER BY count(*) DESC, max(w.id) DESC
"""
#: How many items one result's turn wrote to.
_COUNT_OF = (
    f"SELECT (SELECT count(*) FROM ({_ITEMS_IN_TURN}))"  # noqa: S608 - constant text
    " FROM (SELECT ? AS session) r JOIN execution_events e ON e.id = ?"
)
#: The newest turn of a session is over: nothing was asked of it since it ended.
_AT_REST = (
    "NOT EXISTS (SELECT 1 FROM execution_events later WHERE later.session_id = r.session"
    " AND later.session_id IS NOT NULL AND later.kind = 'prompt'"
    " AND COALESCE(later.agent_id, '') = ''"
    " AND julianday(coalesce(later.occurred_at, later.received_at))"
    " > julianday(coalesce(e.occurred_at, e.received_at)))"
)


def _validate(parameters: Mapping[str, list[str]], *extra: str) -> None:
    single = {"data_scope_id", "space_key", "project_id", *extra}
    for key, values in parameters.items():
        if key not in single | {"task_kind", "task_label"}:
            raise model.PlanningError("unknown activity filter")
        if not values or any(not value.strip() for value in values):
            raise model.PlanningError("empty activity parameter")
        if (key in single and len(values) != 1) or len(set(values)) != len(values):
            raise model.PlanningError("repeated activity parameter")
    if "task_label" in parameters:
        model.labels(parameters["task_label"], "task_label")


def listing(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    _validate(parameters, "before")
    filters = task_filter.named(parameters.get("task_kind", []), parameters.get("task_label", []))
    scope, space_key, project = (
        parameters.get(key, [""])[0] for key in ("data_scope_id", "space_key", "project_id")
    )
    if bool(scope) != bool(space_key) or (project and not space_key):
        raise model.PlanningError("a filtered space needs its exact store and key")
    if scope and scope != read_store_metadata(conn)["data_scope_id"]:
        return {"items": [], "has_more": False}
    space = read_model.space_by_key(conn, space_key) if space_key else None
    conditions, args = item_projects.space_read(conn, space, project or None)
    if "before" in parameters:
        raw = parameters["before"][0]
        if not re.fullmatch(r"[1-9][0-9]{0,15}", raw) or int(raw) > 2**53 - 1:
            raise model.PlanningError("invalid turn result position")
        # A receipt or a newer turn can hide the boundary, but its event is immutable.
        boundary = conn.execute(
            "SELECT julianday(coalesce(e.occurred_at, e.received_at)) FROM execution_events e"  # noqa: S608 - constant predicate
            f" WHERE e.id = ? AND {_OWN_END}",
            (int(raw),),
        ).fetchone()
        if boundary is None:
            raise model.PlanningError("unknown turn result position")
        conditions.append("(julianday(coalesce(e.occurred_at, e.received_at)), e.id) < (?, ?)")
        args.extend((boundary[0], int(raw)))
    if filters:
        extra, values = filters.condition()
        conditions.extend(extra)
        args.extend(values)
    check = "".join(f" AND ({condition})" for condition in conditions)
    query = (
        f"{_LATEST} SELECT r.session, e.id AS event_id,"  # noqa: S608 - fixed SQL and bound filters
        " COALESCE(e.occurred_at, e.received_at) AS at,"
        " r.client, i.title AS task,"
        f" CASE WHEN i.number IS NOT NULL THEN {human_id_sql('p.key', 'i.number')} END"
        " AS reference FROM latest r JOIN execution_events e ON e.id = r.event_id"
        " LEFT JOIN work_items i ON i.work_item_id ="
        f" COALESCE(r.work_item_id, ({_ITEMS_IN_TURN} LIMIT 1))"
        " LEFT JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
        " WHERE NOT EXISTS (SELECT 1 FROM session_events seen WHERE seen.session_id = r.session"
        " AND seen.kind = ? AND seen.detail = CAST(e.id AS TEXT))"
        f" AND {_AT_REST} AND julianday(coalesce(e.occurred_at, e.received_at))"
        f" > julianday('now', '-{NEWS_DAYS} days')"
        + check
        + " ORDER BY julianday(at) DESC, event_id DESC LIMIT ?"
    )
    rows = conn.execute(query, (_OPENED, *args, LIMIT + 1)).fetchall()
    return {"items": _named(conn, rows[:LIMIT]), "has_more": len(rows) > LIMIT}


def _named(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict]:
    # The journal's reader stands on this package, so it cannot be imported with it.
    from .. import session_transcript

    names = live_sessions.names(conn, (row["session"] for row in rows))
    return [
        {
            **dict(row),
            **_tasks(conn, row),
            "title": names[row["session"]].title,
            "folder": names[row["session"]].folder,
            "message": session_transcript.last_message(conn, row["session"]),
        }
        for row in rows
    ]


def _tasks(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    """The task the result is about, and how many more its turn wrote to or its session holds."""

    if row["reference"] is not None:
        wrote = conn.execute(_COUNT_OF, (row["session"], row["event_id"])).fetchone()[0]
        return {"more_tasks": max(0, int(wrote) - 1)}
    holds = held.held_by_session(conn, row["session"])["items"]
    if not holds:
        return {"more_tasks": 0}
    first = holds[0]
    return {
        "reference": first["reference"],
        "task": first["title"],
        "more_tasks": len(holds) - 1,
    }


def changes(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    """One page from the planning journal, of one space or of every space of this store.

    A first read, with no position to go on from, establishes the baseline and lists
    nothing; with `recent` it starts a day back instead, so there is something to read.
    """

    with read_snapshot(conn):
        return _page(conn, parameters)


#: The newest event older than a day: where a first read of what is new starts from.
_BEFORE_RECENT = (
    "SELECT COALESCE(MAX(id), 0) FROM work_item_events"  # noqa: S608 - constant text
    f" WHERE created_at < strftime('{utc_time.SQL_MILLISECONDS}', 'now', '-1 day')"
)


def _anchor(conn: sqlite3.Connection, scope: str, cursor: int) -> str | None:
    """A restored store or a deleted item can put different news at the same rowid."""
    row = conn.execute(
        "SELECT work_item_id, action, detail, created_at, call_id FROM work_item_events WHERE id=?",
        (cursor,),
    ).fetchone()
    if cursor and row is None:
        return None
    payload = json.dumps((scope, cursor, tuple(row or ())), ensure_ascii=True)
    return hashlib.sha256(payload.encode("ascii")).hexdigest()


def _page(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    _validate(parameters, "after", "anchor", "anchored", "recent")
    raw = parameters.get("after", [""])[0]
    if raw and (not raw.isascii() or not raw.isdecimal() or len(raw) > 16 or int(raw) > 2**53 - 1):
        raise model.PlanningError("invalid activity position")
    anchor = parameters.get("anchor", [""])[0]
    if anchor and (not raw or not re.fullmatch(r"[a-f0-9]{64}", anchor)):
        raise model.PlanningError("invalid activity anchor")
    if parameters.get("anchored", ["1"]) != ["1"]:
        raise model.PlanningError("invalid activity mode")
    anchored = "anchored" in parameters or bool(anchor)
    recent = "recent" in parameters
    if recent and (raw or parameters["recent"] != ["1"]):
        raise model.PlanningError("a recent read starts with no position")
    scope_id = read_store_metadata(conn)["data_scope_id"]
    scope = parameters.get("data_scope_id", [""])[0]
    key = parameters.get("space_key", [""])[0]
    project = parameters.get("project_id", [""])[0]
    if (scope or key or project) and (scope != scope_id or not key):
        raise model.PlanningError("activity needs the exact primary space")
    space = read_model.space_by_key(conn, key) if key else None
    conditions, args = item_projects.space_read(conn, space, project or None)
    filters = task_filter.named(parameters.get("task_kind", []), parameters.get("task_label", []))
    if filters:
        extra, values = filters.condition()
        conditions.extend(extra)
        args.extend(values)
    # A tag or project can be added later. The visit covers the journal as it
    # stood at that instant, including rows which did not match the filter yet.
    end = int(conn.execute("SELECT COALESCE(MAX(id), 0) FROM work_item_events").fetchone()[0])

    def page(cursor: int, items: list[dict], more: bool = False, *, reset: bool = False) -> dict:
        result = {"items": items, "cursor": cursor, "has_more": more}
        if anchored:
            result.update(anchor=_anchor(conn, scope_id, cursor), reset=reset)
        return result

    if recent:
        cursor = int(conn.execute(_BEFORE_RECENT).fetchone()[0])
    elif not raw:
        return page(end, [])
    else:
        cursor = int(raw)
    if raw and anchored and (cursor or anchor) and anchor != _anchor(conn, scope_id, cursor):
        return page(0, [], reset=True)
    check = "".join(f" AND ({condition})" for condition in conditions)
    query = (
        "SELECT e.id AS event_id, e.action, e.created_at AS at,"  # noqa: S608 - bound filters
        f" {human_id_sql('p.key', 'i.number')} AS reference"
        " FROM work_item_events e JOIN work_items i ON i.work_item_id = e.work_item_id"
        " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
        " WHERE e.action IN ('request_created','request_answered','request_changed',"
        " 'request_declined','commit_attached') AND (? IS NULL OR i.planning_space_id = ?)"
        " AND (e.action = 'commit_attached' OR EXISTS (SELECT 1 FROM work_item_requests r"
        " WHERE r.request_id = e.detail AND r.work_item_id = i.work_item_id AND r.addressee IS NULL"
        f" AND NOT (e.action = 'request_created' AND {questions.START_HOLD})))" + check
    )
    own = None if space is None else space["planning_space_id"]
    bound = (own, own, *args)
    rows = conn.execute(
        query + " AND e.id > ? AND e.id <= ? ORDER BY e.id LIMIT ?",
        (*bound, cursor, end, LIMIT + 1),
    ).fetchall()
    items = [
        {
            "event_id": row["event_id"],
            "action": row["action"],
            "at": row["at"],
            "reference": row["reference"],
        }
        for row in rows[:LIMIT]
    ]
    more = len(rows) > LIMIT
    return page(items[-1]["event_id"] if more else max(cursor, end), items, more)


#: The turn of a session that ended last by a moment, both to the second: the live reading, which
#: a reader's page takes the moment from, says when a turn ended without its milliseconds. Compared
#: to the millisecond, no turn had ended by then, or only the one before, so an answer read in its
#: conversation stayed among those not read.
_ENDED_BY = (
    f"SELECT e.id FROM execution_events e WHERE e.session_id = ? AND {_OWN_END}"  # noqa: S608 - constant predicate
    " AND strftime('%s', coalesce(e.occurred_at, e.received_at)) <= strftime('%s', ?)"
    " ORDER BY julianday(coalesce(e.occurred_at, e.received_at)) DESC, e.id DESC LIMIT 1"
)


def opened(conn: sqlite3.Connection, payload: Mapping[str, object]) -> dict:
    """Keep that a person opened a turn's result, named by its event or, by a reader who had
    the conversation in sight, by the moment it was seen up to (`until`)."""

    session = payload.get("session")
    if not isinstance(session, str) or not 1 <= len(session) <= 128:
        raise model.PlanningError("a turn result needs its event_id and session")
    event = payload.get("event_id")
    if set(payload) == {"session", "until"}:
        until = model.text_field(payload["until"], "until", limit=64)
        ended = conn.execute(_ENDED_BY, (session, until)).fetchone()
        if ended is None:
            raise model.PlanningError("unknown turn result")
        event = int(ended[0])
    elif set(payload) != {"event_id", "session"}:
        raise model.PlanningError("a turn result needs its event_id and session")
    if type(event) is not int or not 1 <= event <= 2**53 - 1:
        raise model.PlanningError("a turn result needs its event_id and session")
    found = conn.execute(
        "SELECT 1 FROM execution_events e JOIN sessions s ON s.id = e.session_id"
        " WHERE e.id = ? AND s.id = ? AND s.parent_session_id = ''"
        " AND e.kind = 'turn_end' AND coalesce(e.agent_id, '') = ''",
        (event, session),
    ).fetchone()
    if found is None:
        raise model.PlanningError("unknown turn result")
    conn.execute(
        "INSERT INTO session_events(session_id, klass, kind, detail)"
        " SELECT ?, 'stream', ?, ? WHERE NOT EXISTS (SELECT 1 FROM session_events"
        " WHERE session_id = ? AND kind = ? AND detail = ?)",
        (session, _OPENED, str(event), session, _OPENED, str(event)),
    )
    return {"event_id": event}
