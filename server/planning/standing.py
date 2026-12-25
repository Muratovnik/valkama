"""When an item came to stand where it is: the one rule of every read that asks it.

An item came to stand where it is at its last state entry, the last `created`,
`transitioned` or `opened` event of its history, or at its creation when the history
records none. "Last" is history order: the event written last, which has the highest id.
A stamp is not the order, since an import or a clock step can write a later event with
an earlier stamp. `ENTERED_AT` is that rule as one SQL expression over the items table
`i`, and every reader takes it, so one item has one moment in every read: the triage
stack, the Volumes read, and a finished item's `closed_at` wherever it is given, its
record and brief (`read_model.closings`) and a chain's members (`entered`). So the
Work filter's «Closed in a period» keeps exactly the cards the Volumes read counts as
closed in it.

Reads only: the module holds an expression and a read of it, and imports nothing of the
product but the vocabulary of `model`.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Mapping, Sequence

from . import model

#: The actions that say an item came to stand somewhere, as SQL lists them.
ENTRIES = ", ".join(f"'{action}'" for action in model.STATE_ENTRY_ACTIONS)
#: When the item `i` came to stand where it is: the `created_at` of its last state entry in
#: history order, or its creation when the history holds none.
ENTERED_AT = (
    "COALESCE((SELECT e.created_at FROM work_item_events e"  # noqa: S608 - constant actions
    f" WHERE e.work_item_id = i.work_item_id AND e.action IN ({ENTRIES})"
    " ORDER BY e.id DESC LIMIT 1), i.created_at)"
)


#: `ENTERED_AT` for each of a JSON array of item ids, in one statement whatever their number.
_ENTERED_OF = (
    f"SELECT i.work_item_id, {ENTERED_AT} FROM work_items i"  # noqa: S608 - constant text
    " WHERE i.work_item_id IN (SELECT value FROM json_each(?))"
)


# Entries and comments use the same UTC clock but have independent history ids.
# A poll, a lease heartbeat, an observed session and the shared triage mark do not
# describe progress. The two indexed seeks read the latest recorded work and words.
_WORK_TIMES = (
    f"SELECT i.work_item_id, {ENTERED_AT}, "  # noqa: S608 - constant state-entry actions
    "(SELECT stamp FROM (SELECT i.created_at AS stamp UNION ALL"
    " SELECT (SELECT e.created_at FROM work_item_events e WHERE e.work_item_id=i.work_item_id"
    " AND e.action NOT IN ('execution_attached','overridden','triage_seen','commit_rewritten')"
    " ORDER BY e.id DESC LIMIT 1) UNION ALL"
    " SELECT (SELECT c.created_at FROM work_item_comments c WHERE c.work_item_id=i.work_item_id"
    " ORDER BY c.id DESC LIMIT 1)) ORDER BY julianday(stamp) DESC LIMIT 1)"
    " FROM work_items i WHERE i.work_item_id IN (SELECT value FROM json_each(?))"
)


def work_times(conn: sqlite3.Connection, identities: Sequence[str]) -> dict[str, tuple[str, str]]:
    """One indexed batch for the items in the visible space, independent of their last refresh."""

    return {
        identity: (entered_at, activity_at)
        for identity, entered_at, activity_at in conn.execute(
            _WORK_TIMES, (json.dumps(identities),)
        )
    }


#: The last state entry of each of a JSON array of item ids, in history order.
_LAST_ENTRIES = (
    "SELECT e.work_item_id, e.action, e.detail FROM json_each(?) i JOIN work_item_events e"  # noqa: S608 - constant actions
    " ON e.id = (SELECT n.id FROM work_item_events n WHERE n.work_item_id = i.value"
    f" AND n.action IN ({ENTRIES}) ORDER BY n.id DESC LIMIT 1)"
)


def blocked_reasons(conn: sqlite3.Connection, blocked: Mapping[str, str]) -> dict[str, str]:
    """What was said as each item came to the blocked state it stands in, by item id.

    `blocked` names each item's state by its key, which the entry's detail opens with. An item
    whose last entry gives no reason, as one brought in from elsewhere, is absent: a reason of
    an earlier spell is never said for this one.
    """

    found = {}
    for identity, action, detail in conn.execute(_LAST_ENTRIES, (json.dumps(list(blocked)),)):
        reason = str(detail).removeprefix(f"{blocked[identity]}: ").strip()
        if action != "opened" and reason and reason != str(detail).strip():
            found[str(identity)] = reason
    return found


def entered(conn: sqlite3.Connection, rows: Sequence[sqlite3.Row]) -> dict[str, str]:
    """When each item of `rows` came to stand where it is (`ENTERED_AT`), by item id."""

    identities = json.dumps([str(row["work_item_id"]) for row in rows])
    return {
        str(identity): str(moment) for identity, moment in conn.execute(_ENTERED_OF, (identities,))
    }
