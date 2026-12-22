"""Observed Planning writes by MCP callers, including sessions with no local usage journal."""

from __future__ import annotations

import datetime as dt
import json
import sqlite3
from collections import Counter, defaultdict
from itertools import islice

from .. import sessions
from ..planning import item_projects
from ..planning import mcp_activity as activity
from ..planning import usage as item_usage
from ..projects import project_registry
from ..reference_sql import human_id_sql
from ..sqlite_snapshot import read_snapshot
from . import space_scope, usage, uses

FILTERS = frozenset({usage.PROJECT, usage.WORK_ITEM, usage.EXECUTOR})
_ROW_LIMIT = 100

# A family name without a version can be a channel default. Keep that evidence
# for internal navigation, but do not claim a client declaration from it.
# Both joins are many-to-one. The call row remains the unit counted, including when
# several edits in one call point at it, and even when its task is gone.
_EVENTS = (
    activity.THREADS
    + f"""
SELECT e.id, e.received_at, e.identity_state, e.identity_source, e.source, e.tool, e.work_item_id, e.reason,
       CASE WHEN e.client_version IS NOT NULL OR e.client NOT IN ('codex','claude')
            THEN e.client END AS client,
       CASE WHEN e.identity_state = 'confirmed' THEN coalesce(t.parent,e.session_id) END AS session_id,
       {human_id_sql("p.key", "i.number")} AS reference
FROM execution_events e """  # noqa: S608 - fixed SQL fragments, values bound separately
    + activity.JOIN_THREADS
    + """
LEFT JOIN work_items i ON i.work_item_id = e.work_item_id
LEFT JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id
WHERE e.received_at >= :start AND e.received_at < :end AND """
)

_MEASURED = """
SELECT DISTINCT s.session_id, s.work_item_id, r.client FROM usage_segments s
JOIN usage_runs r ON r.id = s.run_id
WHERE s.session_id IN (SELECT value FROM json_each(:sessions))
  AND s.started_at < :end
  AND (ended_at > :start_floor OR (started_at = ended_at AND started_at >= :start))
"""


def _places(
    conn: sqlite3.Connection, rows: list[sqlite3.Row], request: usage.UsageQuery
) -> list[sqlite3.Row]:
    projects = request.filters.get(usage.PROJECT)
    if projects is None and request.space is None:
        return rows
    listing = project_registry.read_registry()
    space = (
        space_scope.holding(conn, request.space, projects, listing)
        if request.space is not None
        else None
    )
    items = item_projects.ids_of_items(
        conn, (row["work_item_id"] for row in rows if row["reference"] is not None)
    )
    places = sessions.session_places(
        conn,
        (row["session_id"] for row in rows if row["work_item_id"] is None and row["session_id"]),
        listing,
    )
    selected: list[sqlite3.Row] = []
    for row in rows:
        item = row["work_item_id"]
        if item is None:
            place = places.get(row["session_id"])
            held = frozenset((place["project_id"],)) if place is not None else None
            if space is not None and not space.admits_place(held):
                continue
        else:
            held = items.get(item)
            if space is not None and not space.admits_item(item):
                continue
        if projects is None or (
            held is not None and (not held.isdisjoint(projects) if held else None in projects)
        ):
            selected.append(row)
    return selected


def _tunnel_reads(conn: sqlite3.Connection, request: usage.UsageQuery) -> dict:
    """Minute buckets carry no session or task identity and cannot be split across an edge."""

    minute = 60_000_000
    scoped = request.space is not None or bool(request.filters)
    if scoped or request.start % minute or request.end % minute:
        return {"tunnel_reads": None, "tunnel_missed": None}
    row = conn.execute(
        "SELECT coalesce(sum(count), 0) FROM analytics_tunnel_reads"
        " WHERE minute >= ? AND minute < ?",
        (request.start // minute, request.end // minute),
    ).fetchone()
    return {
        "tunnel_reads": int(row[0]),
        "tunnel_missed": uses.tunnel_missed(conn, request.start // minute, request.end // minute),
    }


_CHANGES = """
SELECT work_item_id,call_id FROM work_item_events
 WHERE work_item_id IN (SELECT value FROM json_each(:items))
 AND call_id IN (SELECT value FROM json_each(:calls))
UNION ALL
SELECT work_item_id,call_id FROM work_item_comments
 WHERE work_item_id IN (SELECT value FROM json_each(:items))
 AND call_id IN (SELECT value FROM json_each(:calls))
"""


def _changed(conn: sqlite3.Connection, events: list[sqlite3.Row]) -> int:
    """Count distinct primary tasks with saved evidence, not attempts or changed fields."""
    items = {row["id"]: row["work_item_id"] for row in events if row["work_item_id"]}
    if not items:
        return 0
    changed = {
        row["work_item_id"]
        for row in events
        if row["id"] in items and (row["reason"] or row["tool"] == "delete_work_item")
    }
    params = {"items": json.dumps(sorted(set(items.values()))), "calls": json.dumps(list(items))}
    changed.update(item for item, call in conn.execute(_CHANGES, params) if items.get(call) == item)
    return len(changed)


def _report(conn: sqlite3.Connection, request: usage.UsageQuery) -> dict:
    parameters = {
        "start": usage.stored_bound(request.start, up=True),
        "start_floor": usage.stored_bound(request.start, up=False),
        "end": usage.stored_bound(request.end, up=True),
    }
    # The chooser needs the full period in the same project and space, including
    # values outside the 100 visible rows and peers of an already selected value.
    query = _EVENTS + activity.WHERE + " ORDER BY e.received_at DESC, e.id DESC"
    available = _places(conn, conn.execute(query, parameters).fetchall(), request)
    items = usage.admitted_values(conn, request).get(usage.WORK_ITEM)
    executors = request.filters.get(usage.EXECUTOR)
    events = [
        event
        for event in available
        if (items is None or event["work_item_id"] in items)
        and (executors is None or event["session_id"] in executors)
    ]
    confirmed = sorted({row["session_id"] for row in events if row["session_id"]})
    parameters["sessions"] = json.dumps(confirmed)
    measured = (
        {(row[0], row[1], row[2]) for row in conn.execute(_MEASURED, parameters)}
        if confirmed
        else set()
    )

    groups: dict[tuple[str | None, str | None], list[sqlite3.Row]] = defaultdict(list)
    tools: Counter[str] = Counter()
    for event in events:
        groups[event["session_id"], event["work_item_id"]].append(event)
        if event["tool"]:
            tools[event["tool"]] += 1
    rows = []
    for group in islice(groups.values(), _ROW_LIMIT):
        first = group[0]
        clients = {row["client"] for row in group}
        rows.append(
            {
                "session_id": first["session_id"],
                "work_item_id": first["work_item_id"],
                "reference": first["reference"],
                "client": first["client"] if len(clients) == 1 else None,
                **activity.counts(group, measured),
            }
        )
    zone = dt.timezone(dt.timedelta(minutes=request.utc_offset))
    return {
        "period": {
            "from": item_usage.at(request.start, zone),
            "to": item_usage.at(request.end, zone),
        },
        "total": activity.counts(events, measured),
        "changed_items": _changed(conn, events),
        "choices": {
            "executors": sorted({row["session_id"] for row in available if row["session_id"]}),
            "items": [
                {"id": item, "reference": reference}
                for item, reference in dict.fromkeys(
                    (event["work_item_id"], event["reference"])
                    for event in available
                    if event["work_item_id"]
                )
            ],
        },
        **_tunnel_reads(conn, request),
        "tools": [
            {"tool": tool, "writes": count}
            for tool, count in sorted(tools.items(), key=lambda entry: (-entry[1], entry[0]))
        ],
        "rows": rows,
        "truncated": len(groups) > _ROW_LIMIT,
    }


def read(conn: sqlite3.Connection, request: usage.UsageQuery) -> dict:
    """Read call facts and matching journal coverage at the same store revision."""

    with read_snapshot(conn):
        return _report(conn, request)
