"""Observed Planning writes over MCP, independent of local usage collection.

One committed call leaves one execution event, even if it changes several fields.
A usage segment establishes measurement for a session and item, never the cost of
an individual call. No stored call can establish what a read or another server did.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Mapping

from . import calls

# Only server-owned constants enter this predicate. New origins need a decision
# here before they can be counted as MCP. The event table always has alias e.
_ORIGINS = (
    calls.CODEX_META,
    calls.CODEX_META_MISMATCH,
    calls.CLAUDE_PAIR,
    calls.CLAUDE_NO_PAIR,
    calls.CLAUDE_HOOK,
    calls.CLAUDE_HOOK_UNVERIFIED,
    calls.CLAUDE_HOOK_MISMATCH,
    calls.MCP,
)
WHERE = (
    f"e.kind = '{calls.KIND}' AND e.identity_source IN ("
    + ", ".join(f"'{origin}'" for origin in _ORIGINS)
    + ")"
)


# A historical Codex thread sometimes named itself as the session. Only a single
# parent in the collected runs, with no standalone run under that id, can resolve
# the alias. Never rewrite the source identity or borrow a Claude session.
THREADS = """
WITH thread_parents AS (
    SELECT agent_id, min(session_id) AS parent
    FROM usage_runs
    WHERE client = 'codex' AND agent_id != ''
      AND NOT EXISTS (SELECT 1 FROM usage_runs root
                      WHERE root.session_id = usage_runs.agent_id AND root.agent_id = '')
    GROUP BY agent_id HAVING count(*) = 1
)
"""
JOIN_THREADS = (
    " LEFT JOIN thread_parents t ON t.agent_id = e.session_id"
    " AND coalesce(e.agent_id, '') = '' AND e.identity_state = 'confirmed'"
    f" AND e.identity_source = '{calls.CODEX_META}' "
)


def counts(
    events: Iterable[sqlite3.Row | Mapping],
    measured: set[tuple[str, str | None, str]],
) -> dict:
    """Count confirmed sessions once. Keep unverified calls out of every session."""

    sessions: set[str] = set()
    pairs: set[tuple[str, str, str]] = set()
    writes = tunnel = unconfirmed = 0
    first = last = None
    for row in events:
        writes += 1
        if row["source"] == calls.TUNNEL_SOURCE:
            tunnel += 1
        stamp = row["received_at"]
        if first is None or stamp < first:
            first = stamp
        if last is None or stamp > last:
            last = stamp
        session = row["session_id"]
        if row["identity_state"] != calls.CONFIRMED or not session:
            unconfirmed += 1
            continue
        sessions.add(session)
        if row["work_item_id"] is not None:
            family = "codex" if row["identity_source"] == calls.CODEX_META else "claude"
            pairs.add((session, row["work_item_id"], family))

    matched = pairs.intersection(measured)
    covered = {key[0] for key in matched}
    partially = covered & {key[0] for key in pairs - matched}
    return {
        "pairs": len(pairs),
        "measured_pairs": len(matched),
        "partial_sessions": len(partially),
        "writes": writes,
        "tunnel_writes": tunnel,
        "unconfirmed_writes": unconfirmed,
        "sessions": len(sessions),
        "without_usage": len(sessions - covered),
        "first_at": first,
        "last_at": last,
    }


_EVENTS = (
    THREADS
    + """
SELECT coalesce(t.parent, e.session_id) AS session_id,
       e.work_item_id, e.identity_state, e.identity_source, e.source, e.received_at
FROM execution_events e """
    + JOIN_THREADS
    + " WHERE "
)
_ITEM_FILTER = " AND e.work_item_id IN (SELECT value FROM json_each(?))"
_BY_ITEM = _EVENTS + WHERE + _ITEM_FILTER
_BY_SESSION = _EVENTS + WHERE + " AND coalesce(t.parent,e.session_id) = ? AND e.identity_state = ?"


def _summary(events: sqlite3.Cursor, rows: Iterable[sqlite3.Row]) -> dict:
    activity = counts(
        events, {(row["session_id"], row["work_item_id"], row["run_client"]) for row in rows}
    )
    return {"mcp": activity} if activity["writes"] else {}


def for_items(conn: sqlite3.Connection, items: list[str], rows: Iterable[sqlite3.Row]) -> dict:
    """Same ordered set of item ids and same measurements as the item usage read."""

    return _summary(conn.execute(_BY_ITEM, (json.dumps(items),)), rows)


def for_session(conn: sqlite3.Connection, session: str, rows: Iterable[sqlite3.Row]) -> dict:
    """A claimed but unverified id is never sufficient to attach a call to a session."""

    return _summary(conn.execute(_BY_SESSION, (session, calls.CONFIRMED)), rows)
