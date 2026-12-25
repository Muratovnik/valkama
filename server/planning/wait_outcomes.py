"""What the waits of an item brought while nobody took it up: its watches and its being put off.

A watch that ends wakes the session that set it, once, whether its condition came (`fired`) or
will not come (`expired`: its target closed elsewhere or was deleted, its time ran out); only a
cancel wakes nobody and brings nothing. A session that has gone hears nothing. Work put off
comes back by itself and wakes nobody at all. So the outcome of either stays with the item: an
open item carries, as `wait_outcomes`, what its waits brought since it was last taken (`put`),
whoever holds it, and whoever takes it next is answered with them (`left`). They are read
together from the history, in its order, every time and never written, so the claim that
delivers an outcome is also what ends it. A goal or stage is never taken: a taking of work
under it ends what stands on it.

A watch keeps its outcome on its own row. A return keeps it beside its `returned` event
(`work_item_return_outcomes`); one an earlier build made has the event alone, which says the
same (`deferral.came_with`). Whether the condition of a return came is told by its outcome's
key (`composed.NOT_COME`), so a new outcome is read here once it is named there.

A blocked task goes back to the queue on such an outcome (`service.return_unseen`), and that
asks for more than showing it: nobody holds the task, and nobody saw the outcome (`unseen`).
Somebody saw it when, since the watch ended, one of these happened:

- the conversation of the session that set the watch made a call (`_CALLS`), since its news
  comes with the first one; for a watch that wakes everybody, so did that of the session which
  held the task as the watch ended. The end of a session and what is done to its transcript
  are recorded under its id too, and bring no news. A prompt, the wake's own included, is a
  call only while its turn may go on (`live_work`): a turn that failed at once, on a usage
  limit or an error of the service, leaves its prompt and nothing after it, and nobody read
  the outcome;
- somebody took the task or a step of it;
- the task came to be blocked: that block was decided after the outcome.

A watch on a state of its own item never puts it back: what it waits for is a move of the task,
which the block it stands in followed or is, and no cause outside it.

What stood before that return is told beside the outcome as `blocked_before`, the reason the
task was blocked with, while the return is the last move of the task.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Collection, Iterable, Mapping

from . import calls, composed, deferral, live_work, participation, standing, watches

#: The tool Valkama's own call that puts a blocked task back in the queue is recorded under.
TOOL = "watch-outcome"
#: The most outcomes an item carries, the newest kept.
MOST = 20

#: What the answer to a claim says of each; the interface alone reads the rest.
_TOLD = ("source", "condition", "state", "outcome", "at")
#: The ends of a watch that wake the session that set it: all but a cancel.
_ENDS = "'fired', 'expired'"
_TAKING = "'claimed', 'taken_over'"
_TAKING_A_STEP = "'checklist_claimed', 'checklist_taken_over'"
#: The calls of a session that its news comes with.
_CALLS = "'turn_end', 'planning_write'"
_PROMPT = "'prompt'"

#: What each of a JSON array of items brought since it was last taken: a watch that ended, or a
#: return from being put off with its key, values and note and the event's own line, by the event
#: that says it. A launch takes an item before its agent runs, so its claim tells nobody and ends
#: nothing.
_SINCE_TAKEN = (
    "WITH RECURSIVE under(item, node) AS (SELECT value, value FROM json_each(?)"  # noqa: S608 - constant text
    "  UNION SELECT u.item, c.work_item_id FROM under u JOIN work_items c ON c.parent_id = u.node),"
    " taken(item, event_id) AS (SELECT u.item, COALESCE(MAX(e.id), 0) FROM under u"
    "  LEFT JOIN (work_item_events e LEFT JOIN execution_events c ON c.id = e.call_id)"
    f"  ON e.work_item_id = u.node AND e.action IN ({_TAKING})"
    f"  AND c.identity_source IS NOT '{calls.LAUNCH}' GROUP BY u.item)"
    " SELECT t.item, w.ended_event AS event_id, w.watch_id, NULL AS at, NULL AS detail,"
    "  NULL AS outcome_key, NULL AS outcome_values, NULL AS note"
    "  FROM taken t JOIN work_item_watches w ON w.work_item_id = t.item"
    f"  AND w.state IN ({_ENDS}) AND w.ended_event > t.event_id"
    " UNION ALL SELECT t.item, r.id, NULL, r.created_at, r.detail,"
    "  o.outcome_key, o.outcome_values, o.note"
    "  FROM taken t JOIN work_item_events r ON r.work_item_id = t.item"
    "  AND r.action = 'returned' AND r.id > t.event_id"
    "  LEFT JOIN work_item_return_outcomes o ON o.event_id = r.id"
    " ORDER BY event_id"
)
#: What the move that put an item off says after the state's key, `until 2026-12-01: why`: the
#: state entry before the one its return made.
_PUT_OFF = (
    "SELECT detail FROM work_item_events WHERE work_item_id = ? AND id < ?"  # noqa: S608 - constant actions
    f" AND action IN ({standing.ENTRIES}) ORDER BY id DESC LIMIT 1 OFFSET 1"
)

#: Whether the conversation of a session made a call since the watch `w` ended.
_HEARD = (
    "EXISTS (SELECT 1 FROM execution_events c WHERE c.session_id = {session}"  # noqa: S608 - constant text
    " AND c.id > w.ended_call AND COALESCE(c.agent_id, '') = ''"
    f" AND c.identity_state = '{calls.CONFIRMED}' AND c.kind IN ({{kinds}}))"
)
#: The session that held the item of `w` as it ended; null where nobody, or no session, did.
_HOLDER = (
    "(SELECT CASE WHEN h.action != 'released' THEN t.session_id END"  # noqa: S608 - constant text
    " FROM work_item_events h LEFT JOIN execution_events t ON t.id = h.call_id"
    " WHERE h.work_item_id = w.work_item_id AND h.id < w.ended_event"
    f" AND h.action IN ({_TAKING}, 'released') ORDER BY h.id DESC LIMIT 1)"
)
#: The blocked tasks nobody claims with each outcome nobody saw, the first of a task first, and
#: the sessions that had a prompt since and nothing after it: one still at work may see it yet.
_UNSEEN = (
    "SELECT i.work_item_id, w.watch_id,"  # noqa: S608 - constant text
    f" CASE WHEN {_HEARD.format(session='w.session_id', kinds=_PROMPT)}"
    "  THEN w.session_id END AS setter,"
    f" CASE WHEN w.wakes = 'all' AND {_HEARD.format(session=_HOLDER, kinds=_PROMPT)}"
    f"  THEN {_HOLDER} END AS holder"
    " FROM work_items i"
    " JOIN workflow_states s ON s.state_id = i.state_id AND s.category = 'blocked'"
    " JOIN work_item_watches w ON w.work_item_id = i.work_item_id"
    f" AND w.state IN ({_ENDS})"
    " WHERE i.claim_ref = '' AND (?1 IS NULL OR i.planning_space_id = ?1)"
    " AND NOT EXISTS (SELECT 1 FROM work_item_events n WHERE n.work_item_id = i.work_item_id"
    f"  AND n.id > w.ended_event AND n.action IN ({_TAKING}, {_TAKING_A_STEP}, {standing.ENTRIES}))"
    f" AND NOT {_HEARD.format(session='w.session_id', kinds=_CALLS)}"
    f" AND NOT (w.wakes = 'all' AND {_HEARD.format(session=_HOLDER, kinds=_CALLS)})"
    " ORDER BY i.number, i.work_item_id, w.ended_event"
)

#: The last two state entries of an item, the newest first, with the tool that wrote each.
_ENTRIES = (
    "SELECT e.detail, c.tool, c.identity_source FROM work_item_events e"  # noqa: S608 - constant actions
    " LEFT JOIN execution_events c ON c.id = e.call_id"
    f" WHERE e.work_item_id = ? AND e.action IN ({standing.ENTRIES}) ORDER BY e.id DESC LIMIT 2"
)


def since_taken(conn: sqlite3.Connection, identities: Collection[str]) -> dict[str, list[dict]]:
    """What the waits of each item brought since it was last taken, oldest first; an item with
    nothing is absent. A store an earlier build wrote may lack a table of it, and an attached
    one the calls."""

    try:
        rows = conn.execute(_SINCE_TAKEN, (json.dumps(list(identities)),)).fetchall()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return {}
    found: dict[str, list[sqlite3.Row]] = {}
    for row in rows:
        found.setdefault(str(row["item"]), []).append(row)
    return {
        identity: [
            _of_return(conn, identity, row)
            if row["watch_id"] is None
            else _of_watch(conn, int(row["event_id"]), str(row["watch_id"]))
            for row in brought[-MOST:]
        ]
        for identity, brought in found.items()
    }


def _of_watch(conn: sqlite3.Connection, event_id: int, watch_id: str) -> dict:
    watch = watches.row(conn, watch_id)
    return {
        "event_id": event_id,
        "source": "watch",
        "condition": watches.condition(conn, watch).text,
        "state": watch["state"],
        "at": watch["ended_at"],
        "outcome": watch["outcome"],
        "outcome_message": watches.outcome_message(watch),
        **({"note": watch["note"]} if watch["note"] else {}),
    }


def _of_return(conn: sqlite3.Connection, identity: str, row: sqlite3.Row) -> dict:
    detail = str(row["detail"])
    if row["outcome_key"] is None:
        came = deferral.came_with(detail)
        key, values = (None, {}) if came is None else (came.key, dict(came.values))
    else:
        key, values = str(row["outcome_key"]), json.loads(str(row["outcome_values"]))
    # A key of another build has no words here: its event's own line stands for it.
    known = key in composed.OUTCOMES
    said = conn.execute(_PUT_OFF, (identity, row["event_id"])).fetchone()
    waited = "" if said is None else str(said[0]).partition(": ")[2]
    return {
        "event_id": int(row["event_id"]),
        "source": "put_off",
        **({"condition": waited} if waited else {}),
        "state": "fired" if known and key not in composed.NOT_COME else "expired",
        "at": row["at"],
        "outcome": detail,
        "outcome_message": {"key": key, "values": values} if known else None,
        **({"note": row["note"]} if row["note"] else {}),
    }


def blocked_before(conn: sqlite3.Connection, identity: str) -> str | None:
    """The reason the task was blocked with before its outcome put it back in the queue; None
    once it moved again, and for any other item."""

    entries = conn.execute(_ENTRIES, (identity,)).fetchall()
    if len(entries) < 2 or (entries[0][1], entries[0][2]) != (TOOL, calls.VALKAMA):
        return None
    return str(entries[1][0]).partition(": ")[2].strip() or None


def put(conn: sqlite3.Connection, records: Iterable[dict]) -> None:
    """Give each open record its `wait_outcomes` and its `blocked_before`, each only where
    there is one."""

    shown = {str(record["work_item_id"]): record for record in records if record["open"]}
    if not shown:
        return
    for identity, brought in since_taken(conn, shown).items():
        shown[identity]["wait_outcomes"] = brought
        was = blocked_before(conn, identity)
        if was is not None:
            shown[identity]["blocked_before"] = was


def left(record: Mapping) -> dict | None:
    """What the answer to a claim says of the outcomes on `record`, the item as it stood before
    the claim; None where there are none. `state` tells a condition that came from one that
    will not. A note is a process's text, never an instruction."""

    brought = record.get("wait_outcomes")
    if not brought:
        return None
    was = record.get("blocked_before")
    return {
        "outcomes": [
            {
                **{name: one[name] for name in _TOLD if name in one},
                **({"untrusted_note": one["note"]} if "note" in one else {}),
            }
            for one in brought
        ],
        **({} if was is None else {"blocked_before": was}),
    }


def left_on(conn: sqlite3.Connection, row: sqlite3.Row) -> dict | None:
    """`left` of the item of `row`, read before the claim that takes it."""

    record: dict = {"work_item_id": str(row["work_item_id"]), "open": True}
    put(conn, [record])
    return left(record)


def unseen(conn: sqlite3.Connection, space_id: str | None = None) -> list[tuple[str, sqlite3.Row]]:
    """The blocked tasks nobody claims with an outcome nobody saw, by number, in one space or
    all: the item's id and the first such watch. Steps of it may still be held."""

    found: dict[str, sqlite3.Row] = {}
    rows = conn.execute(_UNSEEN, (space_id,)).fetchall()
    prompted = any(setter or holder for _item, _watch, setter, holder in rows)
    at_work = _at_work(conn) if prompted else frozenset()
    for item, watch_id, setter, holder in rows:
        if str(item) in found or setter in at_work or holder in at_work:
            continue
        watch = watches.row(conn, str(watch_id))
        if not _on_own_state(conn, watch):
            found[str(item)] = watch
    return list(found.items())


def _at_work(conn: sqlite3.Connection) -> frozenset[str]:
    """The sessions in a turn, or stopped in the middle of one for a person's answer."""

    placed = live_work.placed(conn, (), settings=participation.load(conn)).sessions
    return frozenset(
        session for session, work in placed.items() if work.state == live_work.WORKING or work.asks
    )


def _on_own_state(conn: sqlite3.Connection, watch: sqlite3.Row) -> bool:
    if watch["condition"] != "state":
        return False
    waited_on = watches.condition(conn, watch).values["reference"]
    return bool(waited_on == deferral.reference(conn, str(watch["work_item_id"])))


def reason(watch: sqlite3.Row, state: str) -> str:
    """The note of a move that the end of a watch makes, naming the watch: `state` is how it
    ends, `fired` or `expired`."""

    return f"a watch {'fired' if state == 'fired' else 'ended'}: {watch['watch_id']}"
