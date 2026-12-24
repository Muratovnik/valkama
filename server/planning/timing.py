"""When an open item last moved, as its card and its row on the board say it.

A task moves with its own history and words. A goal or a stage is moved by the work under it:
its own last entry can be weeks old, or a label taken off, on the day two of its tasks closed.
So its `last_activity_at` is the newest over everything under it now, itself among them, as its
row in Volumes counts it (`goal_volumes`), and `last_activity_of` names the item under it that
moved, null when it was the goal or the stage itself.

Reads only. It costs the moments of the finished work under the open goals beside those of the
open items, in the same indexed batch.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable

from . import item_tree, read_model, standing, usage


def moment(at: str, reference: str) -> tuple[int, int, str, str]:
    """What moments compare by: the instant, and at one instant the later number of the items
    that moved; then the instant as stored and the item's reference."""

    return usage.stored_micro(at), int(reference.rpartition("-")[2]), at, reference


def put(conn: sqlite3.Connection, items: Iterable[dict]) -> None:
    """Put on each open item `timing`: since when it stands where it is, and its last activity.

    An accepted open goal or stage derives its standing from the work under it, so it says none
    of its own.
    """

    shown = {str(item["work_item_id"]): item for item in items if item["open"]}
    goals = {identity for identity, item in shown.items() if item["kind"] in ("goal", "stage")}
    tree = item_tree.work_tree(conn, goals)
    times = standing.work_times(conn, sorted({*shown, *tree.nodes}))
    names = read_model.parent_references(conn, tree.nodes)
    newest: dict[str, tuple[int, int, str, str]] = {}
    for identity in tree.nodes:
        moved = moment(times[identity][1], names[identity])
        for over in (identity, *tree.ancestors(identity)):
            if over in goals:
                newest[over] = max(newest.get(over, moved), moved)
    for identity, item in shown.items():
        entered_at, activity_at = times[identity]
        item["timing"] = {
            "state_since": entered_at if item["state"] else None,
            "last_activity_at": activity_at,
        }
        if identity in newest:
            *_, at, reference = newest[identity]
            under = None if reference == item["reference"] else reference
            item["timing"] |= {"last_activity_at": at, "last_activity_of": under}
