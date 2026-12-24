"""How many sessions came back to a task that stands ready and that nobody takes.

An agent that meets a known defect again adds its case to the open task instead of
filing another. While nobody holds the task those cases change nothing about it, so a
cheap task everyone keeps running into can stand behind untouched work for weeks. The
count of the sessions that wrote on it is that signal.

It counts sessions and not comments: one session that measures a thing five times is one
report. Only a session its client proved counts, a subagent under its session. The count
starts again whenever the task comes to stand in a ready state, since whoever had it
before read what was written.

Below `RAISED_AT` the count says nothing and is not given: two or three sessions on one
task is ordinary talk. From there on the task goes ahead in the queue
(`queue.work_key`) and its record says the count. Nothing is stored and nobody is asked.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable

from . import calls, model, standing

#: From how many sessions on a task counts as raised.
RAISED_AT = 5

#: The comments are counted by their index alone first, and only a task with enough of
#: them has its entry, its comments and their calls read.
_READY = (
    "SELECT i.work_item_id, {entered} AS since FROM {items}"
    " AND s.category IN (SELECT value FROM json_each(:ready))"
    " AND i.kind != :container AND i.claim_ref = ''"
    " AND (SELECT COUNT(*) FROM work_item_comments n"
    "  WHERE n.work_item_id = i.work_item_id) >= :least"
)
#: The ready tasks are kept as a table of their own, or the entry is read once a
#: comment, and the joins go from them, or every comment of the store is read.
_COUNTED = (
    "WITH t AS MATERIALIZED ({ready})"
    " SELECT m.work_item_id, COUNT(DISTINCT c.session_id) FROM t"
    " CROSS JOIN work_item_comments m ON m.work_item_id = t.work_item_id AND m.created_at >= t.since"
    " CROSS JOIN execution_events c ON c.id = m.call_id"
    " WHERE c.identity_state = :confirmed AND COALESCE(c.session_id, '') != ''"
    " GROUP BY m.work_item_id HAVING COUNT(DISTINCT c.session_id) >= :least"
)
#: The state goes first, by its index: nearly every item of a grown space is closed.
_IN_SPACES = _COUNTED.format(
    ready=_READY.format(
        entered=standing.ENTERED_AT,
        items="workflow_states s CROSS JOIN work_items i ON i.state_id = s.state_id"
        " WHERE i.planning_space_id IN (SELECT value FROM json_each(:named))",
    )
)
_ON_ITEMS = _COUNTED.format(
    ready=_READY.format(
        entered=standing.ENTERED_AT,
        items="work_items i CROSS JOIN workflow_states s ON s.state_id = i.state_id"
        " WHERE i.work_item_id IN (SELECT value FROM json_each(:named))",
    )
)


def raised(
    conn: sqlite3.Connection,
    *,
    spaces: Iterable[str] | None = None,
    items: Iterable[str] = (),
) -> dict[str, int]:
    """The raised tasks of these spaces, or of these items, each with its sessions, in one read.

    A store an earlier build wrote may not say which call wrote a comment; read as it is,
    it raises nothing.
    """

    named = sorted(set(items if spaces is None else spaces))
    try:
        rows = conn.execute(
            _ON_ITEMS if spaces is None else _IN_SPACES,
            {
                "ready": json.dumps(model.WORKABLE_CATEGORIES),
                "named": json.dumps(named),
                "container": model.CONTAINER_KIND,
                "least": RAISED_AT,
                "confirmed": calls.CONFIRMED,
            },
        ).fetchall()
    except sqlite3.OperationalError as error:
        if not str(error).startswith(("no such table", "no such column")):
            raise
        return {}
    return {str(row[0]): int(row[1]) for row in rows}
