"""When a person or an agent last did something on an item: what a silence is counted from.

One rule for whoever asks how long nobody touched an item. What Valkama writes on its own --
a hold it took back, work it put off or brought back, a watch it ended, a question it asked --
is no sign that anybody looked at the item, so it breaks no silence. A commit does: Valkama
attaches it, but an agent or a person made it.
"""

from __future__ import annotations

import sqlite3

from . import calls, leases

#: What wrote history before a call had a row of its own, and was no agent.
_NOBODY = (leases.EXPIRY_AUTHOR, "work-model migration")
#: The newest event, comment and call on the item by anybody but Valkama. The calls are read
#: beside the events because an edit of a description records no event.
_LAST = f"""
SELECT MAX(at) FROM (
    SELECT MAX(e.created_at) AS at FROM work_item_events e
        LEFT JOIN execution_events c ON c.id = e.call_id
        WHERE e.work_item_id = ?1 AND (e.action = 'commit_attached'
            OR c.identity_source <> '{calls.VALKAMA}'
            OR (c.id IS NULL AND e.author NOT IN (?2, ?3)))
    UNION ALL SELECT MAX(m.created_at) FROM work_item_comments m
        LEFT JOIN execution_events c ON c.id = m.call_id
        WHERE m.work_item_id = ?1 AND (c.identity_source <> '{calls.VALKAMA}'
            OR (c.id IS NULL AND m.author NOT IN (?2, ?3)))
    UNION ALL SELECT MAX(received_at) FROM execution_events
        WHERE work_item_id = ?1 AND kind = '{calls.KIND}'
            AND identity_source <> '{calls.VALKAMA}'
)"""  # noqa: S608 - constant words of this package


def last_act(conn: sqlite3.Connection, work_item_id: str) -> str | None:
    """The moment of the last act of a person or an agent on the item, to the second in UTC,
    or None when nobody did anything on it."""

    (at,) = conn.execute(_LAST, (work_item_id, *_NOBODY)).fetchone()
    return None if at is None else str(at)[:19] + "Z"
