"""When an open item last moved, as its card and its row on the board say it.

Reads only.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable

from . import standing


def put(conn: sqlite3.Connection, items: Iterable[dict]) -> None:
    """Put on each open item `timing`: since when it stands where it is, and its last activity.

    An accepted open goal or stage derives its standing from the work under it, so it says none
    of its own.
    """

    shown = {str(item["work_item_id"]): item for item in items if item["open"]}
    times = standing.work_times(conn, sorted(shown))
    for identity, item in shown.items():
        entered_at, activity_at = times[identity]
        item["timing"] = {
            "state_since": entered_at if item["state"] else None,
            "last_activity_at": activity_at,
        }
