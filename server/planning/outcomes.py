"""What came of the work, by the day and by the goal it belongs to: a day of the home page.

A person who was away asks what changed meanwhile. The ends of work alone, one row each, answer
with the last hour of a busy day, so a day is told as its totals and as rows of what belongs
together: the top goal a task stands under, with how many ended under it, and a task under no
goal, or alone of its goal that day, by itself. A day too long to give whole gives the rows with
the most ends, since it is read for what moved in it, not for its last minute; the rows it gives
stand by their newest end, the newest first, as the days do.

An item is told once, on the day of its newest end: a transition into a review, a completed, a
cancelled or a blocked state. A goal or stage filed is an outcome too, `filed`.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Collection, Iterator
from datetime import datetime, timedelta

from . import event_detail, model, read_model, usage

#: What an item can have come to, in the order a day's totals are read.
ENDS = ("completed", "review", "blocked", "cancelled", "filed")
MOST_DAYS = 14
MOST_ROWS = 50
#: An opened day is read whole, but for this many rows.
WHOLE_DAY = 300

_ENDS = (
    "SELECT e.work_item_id, e.action, e.created_at, i.title, i.kind, i.number, i.parent_id,"  # noqa: S608 - fixed SQL fragments, values bound separately
    " p.key, s.category FROM work_item_events e"
    " JOIN work_items i ON i.work_item_id = e.work_item_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " LEFT JOIN workflow_states s ON e.action = 'transitioned'"
    f" AND s.workflow_id = i.workflow_id AND s.key = {event_detail.STATE_KEY_SQL}"
    " WHERE ((e.action = 'transitioned'"
    " AND s.category IN ('review', 'completed', 'cancelled', 'blocked'))"
    f" OR (e.action = 'created' AND i.kind = '{model.CONTAINER_KIND}'))"
    " AND (? IS NULL OR i.planning_space_id = ?) ORDER BY e.id DESC"
)
_ABOVE = (
    "SELECT i.work_item_id, i.title, i.number, i.parent_id, p.key FROM work_items i"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " WHERE i.work_item_id = ?"
)


def _counts(ended: Collection[sqlite3.Row]) -> dict[str, int]:
    found = [_end(row) for row in ended]
    return {end: found.count(end) for end in ENDS}


def _end(row: sqlite3.Row) -> str:
    return "filed" if row["action"] == "created" else str(row["category"])


class _Tops:
    """The top goal each item stands under, each parent read once."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        self._conn = conn
        self._rows: dict[str, sqlite3.Row] = {}

    def of(self, row: sqlite3.Row) -> sqlite3.Row:
        while row["parent_id"] is not None:
            parent = str(row["parent_id"])
            if parent not in self._rows:
                self._rows[parent] = self._conn.execute(_ABOVE, (parent,)).fetchone()
            row = self._rows[parent]
        return row


def _by_day(
    rows: Iterator[sqlite3.Row], utc_offset: int, days: int
) -> tuple[dict[str, list[sqlite3.Row]], bool]:
    """The newest `days` days that saw an end, and whether an earlier one did."""

    found: dict[str, list[sqlite3.Row]] = {}
    told: set[str] = set()
    for row in rows:
        if row["work_item_id"] in told:
            continue
        moment = datetime.fromisoformat(str(row["created_at"])) + timedelta(minutes=utc_offset)
        day = moment.date().isoformat()
        if day not in found and len(found) == days:
            return found, True
        told.add(row["work_item_id"])
        found.setdefault(day, []).append(row)
    return found, False


def _row(top: sqlite3.Row, ended: list[sqlite3.Row]) -> dict:
    # Alone of its goal, a task says more by its own name than the goal by a count of one.
    shown = top if len(ended) > 1 else ended[0]
    own = next((row for row in ended if row["work_item_id"] == shown["work_item_id"]), None)
    under = [row for row in ended if row is not own]
    return {
        "reference": model.human_id(str(shown["key"]), int(shown["number"])),
        "title": shown["title"],
        "came_to": None if own is None else _end(own),
        "goal_or_stage": bool(under) or ended[0]["kind"] == model.CONTAINER_KIND,
        "under": _counts(under),
        "at": ended[0]["created_at"],
    }


def read(
    conn: sqlite3.Connection,
    *,
    utc_offset: int,
    days: int,
    rows: int,
    whole: Collection[str] = (),
    space: str | None = None,
) -> dict:
    """The newest `days` days with an end, each with its totals and its `rows` rows of most ends.

    A day named in `whole` gives every row it has. `left` says how many it did not give.
    """

    if not 1 <= days <= MOST_DAYS or not 1 <= rows <= MOST_ROWS:
        raise model.PlanningError(f"days is from 1 to {MOST_DAYS}, and rows from 1 to {MOST_ROWS}")
    if abs(utc_offset) > usage.MAX_OFFSET_MINUTES:
        raise model.PlanningError(f"utc_offset is at most {usage.MAX_OFFSET_MINUTES} minutes")
    own = None if space is None else read_model.space_identity(conn, space)
    found, more = _by_day(iter(conn.execute(_ENDS, (own, own))), utc_offset, days)
    tops = _Tops(conn)
    answer = []
    for day, ended in found.items():
        together: dict[str, tuple[sqlite3.Row, list[sqlite3.Row]]] = {}
        for row in ended:
            top = tops.of(row)
            together.setdefault(top["work_item_id"], (top, []))[1].append(row)
        # The history gave the newest first; a stable sort keeps that order among equals.
        most = sorted(together, key=lambda top: -len(together[top][1]))
        given = set(most[: WHOLE_DAY if day in whole else rows])
        shown = [pair for top, pair in together.items() if top in given]
        answer.append(
            {
                "day": day,
                "ended": _counts(ended),
                "rows": [_row(top, under) for top, under in shown],
                "left": len(together) - len(shown),
            }
        )
    return {"days": answer, "more": more}
