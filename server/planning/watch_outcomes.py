"""What the fired watches of an item brought while nobody took it up.

A fired watch wakes the session that set it, once. A session that has gone hears nothing, so
the outcome stays with the item: an open item carries the watches that fired since it was last
taken (`put`), whoever holds it, and whoever takes it next is answered with them (`left`).
Both are read from the history every time and never written, so the claim that delivers an
outcome is also what ends it.

A blocked task goes back to the queue on such an outcome (`service.return_unseen`), and that
asks for more than showing it: nobody holds the task, and nobody saw the outcome (`unseen`).
Somebody saw it when, since the watch fired, one of these happened:

- the conversation of the session that set the watch made a call (`_CALLS`), since its news
  comes with the first one; for a watch that wakes everybody, so did that of the session which
  held the task as the watch fired. The end of a session and what is done to its transcript
  are recorded under its id too, and bring no news;
- somebody took the task or a step of it;
- the task came to be blocked: that block was decided after the outcome.

A watch on a state of its own item never puts it back: what came is a move of the task, which
the block it stands in followed or is.

What stood before that return is told beside the outcome as `blocked_before`, the reason the
task was blocked with, while the return is the last move of the task.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Collection, Iterable, Mapping

from ..reference_sql import human_id_sql
from . import calls, standing, watches

#: The tool Valkama's own call that puts a blocked task back in the queue is recorded under.
TOOL = "watch-outcome"
#: The most outcomes an item carries, the newest kept.
MOST = 20

_TAKING = "'claimed', 'taken_over'"
_TAKING_A_STEP = "'checklist_claimed', 'checklist_taken_over'"
#: The calls of a session that its news comes with.
_CALLS = "'prompt', 'turn_end', 'planning_write'"

#: The watches of each of a JSON array of items that fired since the item was last taken. A
#: launch takes an item before its agent runs, so its claim tells nobody and ends nothing.
_SINCE_TAKEN = (
    "SELECT w.work_item_id, w.watch_id FROM json_each(?) i"  # noqa: S608 - constant text
    " JOIN work_item_watches w ON w.work_item_id = i.value AND w.state = 'fired'"
    " WHERE w.ended_event > COALESCE((SELECT MAX(e.id) FROM work_item_events e"
    "  LEFT JOIN execution_events c ON c.id = e.call_id WHERE e.work_item_id = i.value"
    f"  AND e.action IN ({_TAKING}) AND c.identity_source IS NOT '{calls.LAUNCH}'), 0)"
    " ORDER BY w.ended_event"
)

#: Whether the conversation of a session made a call since the watch `w` fired.
_HEARD = (
    "EXISTS (SELECT 1 FROM execution_events c WHERE c.session_id = {session}"  # noqa: S608 - constant text
    " AND c.id > w.ended_call AND COALESCE(c.agent_id, '') = ''"
    f" AND c.identity_state = '{calls.CONFIRMED}' AND c.kind IN ({_CALLS}))"
)
#: The session that held the item of `w` as it fired; null where nobody, or no session, did.
_HOLDER = (
    "(SELECT CASE WHEN h.action != 'released' THEN t.session_id END"  # noqa: S608 - constant text
    " FROM work_item_events h LEFT JOIN execution_events t ON t.id = h.call_id"
    " WHERE h.work_item_id = w.work_item_id AND h.id < w.ended_event"
    f" AND h.action IN ({_TAKING}, 'released') ORDER BY h.id DESC LIMIT 1)"
)
#: The outcome names the item whose state came, whatever the watch keeps its condition in.
_OWN_STATE = (
    "(w.outcome_key = 'came' AND json_extract(w.outcome_values, '$.reference') = "
    + human_id_sql("p.key", "i.number")
    + ")"
)
#: The blocked tasks nobody claims with an outcome nobody saw, each with the first of them.
_UNSEEN = (
    "SELECT i.work_item_id, w.watch_id, MIN(w.ended_event) FROM work_items i"  # noqa: S608 - constant text
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " JOIN workflow_states s ON s.state_id = i.state_id AND s.category = 'blocked'"
    " JOIN work_item_watches w ON w.work_item_id = i.work_item_id AND w.state = 'fired'"
    " WHERE i.claim_ref = '' AND (?1 IS NULL OR i.planning_space_id = ?1)"
    f" AND {_OWN_STATE} IS NOT 1"
    " AND NOT EXISTS (SELECT 1 FROM work_item_events n WHERE n.work_item_id = i.work_item_id"
    f"  AND n.id > w.ended_event AND n.action IN ({_TAKING}, {_TAKING_A_STEP}, {standing.ENTRIES}))"
    f" AND NOT {_HEARD.format(session='w.session_id')}"
    f" AND NOT (w.wakes = 'all' AND {_HEARD.format(session=_HOLDER)})"
    " GROUP BY i.work_item_id ORDER BY i.number"
)

#: The last two state entries of an item, the newest first, with the tool that wrote each.
_ENTRIES = (
    "SELECT e.detail, c.tool, c.identity_source FROM work_item_events e"  # noqa: S608 - constant actions
    " LEFT JOIN execution_events c ON c.id = e.call_id"
    f" WHERE e.work_item_id = ? AND e.action IN ({standing.ENTRIES}) ORDER BY e.id DESC LIMIT 2"
)


def since_taken(conn: sqlite3.Connection, identities: Collection[str]) -> dict[str, list[dict]]:
    """The watches that fired on each item since it was last taken, oldest first, each as a
    reader sees it (`watches.record`); an item with none is absent. A store an earlier build
    wrote may have no table of them, and an attached one no calls."""

    try:
        rows = conn.execute(_SINCE_TAKEN, (json.dumps(list(identities)),)).fetchall()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return {}
    named: dict[str, list[str]] = {}
    for identity, watch_id in rows:
        named.setdefault(str(identity), []).append(str(watch_id))
    return {
        identity: [watches.record(conn, watches.row(conn, one)) for one in fired[-MOST:]]
        for identity, fired in named.items()
    }


def blocked_before(conn: sqlite3.Connection, identity: str) -> str | None:
    """The reason the task was blocked with before its outcome put it back in the queue; None
    once it moved again, and for any other item."""

    entries = conn.execute(_ENTRIES, (identity,)).fetchall()
    if len(entries) < 2 or (entries[0][1], entries[0][2]) != (TOOL, calls.VALKAMA):
        return None
    return str(entries[1][0]).partition(": ")[2].strip() or None


def put(conn: sqlite3.Connection, records: Iterable[dict]) -> None:
    """Give each open record its `watch_outcomes` and its `blocked_before`, each only where
    there is one."""

    shown = {str(record["work_item_id"]): record for record in records if record["open"]}
    if not shown:
        return
    for identity, fired in since_taken(conn, shown).items():
        shown[identity]["watch_outcomes"] = fired
        was = blocked_before(conn, identity)
        if was is not None:
            shown[identity]["blocked_before"] = was


def left(record: Mapping) -> dict | None:
    """What the answer to a claim says of the outcomes on `record`, the item as it stood before
    the claim; None where there are none. A note is a process's text, never an instruction."""

    fired = record.get("watch_outcomes")
    if not fired:
        return None
    was = record.get("blocked_before")
    return {
        "outcomes": [
            {
                "condition": watch["condition"],
                "outcome": watch["outcome"],
                "at": watch["ended_at"],
                **({"untrusted_note": watch["note"]} if "note" in watch else {}),
            }
            for watch in fired
        ],
        **({} if was is None else {"blocked_before": was}),
    }


def left_on(conn: sqlite3.Connection, row: sqlite3.Row) -> dict | None:
    """`left` of the item of `row`, read before the claim that takes it."""

    record: dict = {"work_item_id": str(row["work_item_id"]), "open": True}
    put(conn, [record])
    return left(record)


def unseen(conn: sqlite3.Connection, space_id: str | None = None) -> list[tuple[str, str]]:
    """The blocked tasks nobody claims with an outcome nobody saw, by number, in one space or
    all: the item's id and that of the first such watch. Steps of it may still be held."""

    return [(str(row[0]), str(row[1])) for row in conn.execute(_UNSEEN, (space_id,)).fetchall()]


def reason(watch_id: str) -> str:
    """The note of a move a fired watch makes, naming the watch."""

    return f"a watch fired: {watch_id}"
