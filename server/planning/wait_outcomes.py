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

A merge takes the item's work to another, and what its waits brought with it: the survivor
carries them as its own until it is taken after the merge.

Work nobody holds goes back to the queue on what nobody saw (`service.return_unseen`), and that
asks for more than showing it (`unseen`): nobody took the work or a step of it since, nobody
moved it since, so it was not blocked or put off knowing it, and the session it was for has not
heard (`work_waits.heard`). Such work is:

- a blocked task or work put off with a watch that ended, where the task was put there for that
  wait (`work_waits.Standing.decided`): the outcome of a watch of anybody else's, of one older
  than the last decision, or of one a merge brought, stays on the item and moves nothing. For
  a watch that wakes everybody the session which held the task as the watch ended counts as
  well. Put-off work goes where its return would take it, and stays where that is the owner's
  to say. A watch on a state of its own item never puts a task back: what it waits for is a
  move of the task, which the block it stands in followed or is, and no cause outside it;
- a blocked task on which the owner answered or declined a question the block may rest on: one
  the session that blocked it asked, itself or by a watch, or one asked since. An answer to a
  question somebody else asked before says nothing of the block. The session that asked is the
  one to hear, and a question a watch asked is nobody's to hear.

A blocked task that nobody holds and that waits for nothing is given back as well, unless a
person blocked it, once nobody,
a person or an agent, did anything on it for `FORGOTTEN_AFTER` (`forgotten`): an agent then says
whether the reason still holds, by blocking it anew, putting it off with a condition or doing
it. Blocked anew, it has as long again. At most `MOST_FORGOTTEN_A_DAY` go back in a day, so a
store with many of them does not fill its queue at once.

What stood before that return is told beside the outcome as `blocked_before`, the reason the
task was blocked with, while the return is the last move of the task.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import timedelta

from . import (
    calls,
    composed,
    deferral,
    item_silence,
    item_tree,
    leases,
    questions,
    standing,
    watches,
    work_waits,
)
from .work_waits import ENDS, TAKING, TAKING_A_STEP, by_person, heard, last_decided, prompted

#: The tools Valkama's own calls that give work back are recorded under: on a watch that ended,
#: on the owner's answer, and on a block nobody came back to.
TOOL = work_waits.OUTCOME_TOOL
ANSWER_TOOL = "question-outcome"
FORGOTTEN_TOOL = "block-forgotten"
_RETURNS = f"'{TOOL}', '{ANSWER_TOOL}', '{FORGOTTEN_TOOL}'"
#: How long a block stands with nothing new before an agent is asked whether it still holds,
#: and how many such tasks go back in a day.
FORGOTTEN_AFTER = timedelta(days=30)
MOST_FORGOTTEN_A_DAY = 10
#: The most outcomes an item carries, the newest kept.
MOST = 20

#: What the answer to a claim says of each; the interface alone reads the rest.
_TOLD = ("source", "condition", "state", "outcome", "at")

#: What each of a JSON array of items brought since it was last taken: a watch that ended, or a
#: return from being put off with its key, values and note and the event's own line, by the event
#: that says it, or a move that gave a blocked task back with no watch, by its tool. A launch
#: takes an item before its agent runs, so its claim tells nobody and ends nothing. Each `CROSS
#: JOIN` here and below keeps the order: the items first, and their rows by the index of the item,
#: never the whole history (`PlanTests`).
_SINCE_TAKEN = (
    "WITH RECURSIVE under(item, node) AS (SELECT value, value FROM json_each(?)"  # noqa: S608 - constant text
    "  UNION SELECT u.item, c.work_item_id FROM under u JOIN work_items c ON c.parent_id = u.node),"
    " taken(item, event_id) AS (SELECT u.item, COALESCE(MAX((SELECT e.id"
    "   FROM work_item_events e LEFT JOIN execution_events c ON c.id = e.call_id"
    f"   WHERE e.work_item_id = u.node AND e.action IN ({TAKING})"
    f"   AND c.identity_source IS NOT '{calls.LAUNCH}' ORDER BY e.id DESC LIMIT 1)), 0)"
    "  FROM under u GROUP BY u.item)"
    " SELECT t.item, w.ended_event AS event_id, w.watch_id, NULL AS at, NULL AS detail,"
    "  NULL AS outcome_key, NULL AS outcome_values, NULL AS note, NULL AS tool"
    "  FROM taken t CROSS JOIN work_item_watches w ON w.work_item_id = t.item"
    f"  AND w.state IN ({ENDS}) AND w.ended_event > t.event_id"
    " UNION ALL SELECT t.item, r.id, NULL, r.created_at, r.detail,"
    "  o.outcome_key, o.outcome_values, o.note, NULL"
    "  FROM taken t CROSS JOIN work_item_events r ON r.work_item_id = t.item"
    "  AND r.action = 'returned' AND r.id > t.event_id"
    "  LEFT JOIN work_item_return_outcomes o ON o.event_id = r.id"
    " UNION ALL SELECT t.item, m.id, NULL, m.created_at, m.detail, NULL, NULL, NULL, c.tool"
    "  FROM taken t CROSS JOIN work_item_events m ON m.work_item_id = t.item"
    "  AND m.action = 'transitioned' AND m.id > t.event_id"
    f"  JOIN execution_events c ON c.id = m.call_id AND c.identity_source = '{calls.VALKAMA}'"
    f"  AND c.tool IN ('{ANSWER_TOOL}', '{FORGOTTEN_TOOL}')"
    " ORDER BY event_id"
)
#: The items merged into each of a JSON array of items, at any remove, whose outcomes are still
#: the survivor's to tell: nobody took the survivor since the merge closed the other.
_MERGED = (
    "WITH RECURSIVE went(item, node) AS (SELECT value, value FROM json_each(?)"  # noqa: S608 - constant text
    "  UNION SELECT w.item, l.from_id FROM went w"
    "  JOIN work_item_links l ON l.to_id = w.node AND l.kind = 'duplicates'"
    "  JOIN work_items i ON i.work_item_id = l.from_id"
    "  JOIN workflow_states s ON s.state_id = i.state_id AND s.category = 'cancelled'"
    "  WHERE NOT EXISTS (WITH RECURSIVE under(id) AS (SELECT w.node"
    "    UNION SELECT k.work_item_id FROM under u JOIN work_items k ON k.parent_id = u.id)"
    "   SELECT 1 FROM under u JOIN work_item_events t ON t.work_item_id = u.id"
    f"    AND t.action IN ({TAKING}) LEFT JOIN execution_events c ON c.id = t.call_id"
    f"   WHERE c.identity_source IS NOT '{calls.LAUNCH}' AND t.id > (SELECT MAX(e.id)"
    "    FROM work_item_events e WHERE e.work_item_id = l.from_id"
    f"    AND e.action IN ({standing.ENTRIES}))))"
    " SELECT item, node FROM went WHERE node != item"
)
#: What the move that put an item off says after the state's key, `until 2026-12-01: why`: the
#: state entry before the one its return made.
_PUT_OFF = (
    "SELECT detail FROM work_item_events WHERE work_item_id = ? AND id < ?"  # noqa: S608 - constant actions
    f" AND action IN ({standing.ENTRIES}) ORDER BY id DESC LIMIT 1 OFFSET 1"
)

#: The session that held the item of `w` as it ended; null where nobody, or no session, did.
_HOLDER = (
    "(SELECT CASE WHEN h.action != 'released' THEN t.session_id END"  # noqa: S608 - constant text
    " FROM work_item_events h LEFT JOIN execution_events t ON t.id = h.call_id"
    " WHERE h.work_item_id = w.work_item_id AND h.id < w.ended_event"
    f" AND h.action IN ({TAKING}, 'released') ORDER BY h.id DESC LIMIT 1)"
)
#: The blocked and put-off work nobody claims, in one space or, with null, all of them. It is
#: read first and by the index of states, so that of a store's items only these are read.
_UNHELD = (
    "WITH unheld AS MATERIALIZED (SELECT i.work_item_id, i.number, i.created_at, s.category"
    " FROM planning_spaces p CROSS JOIN workflow_states s CROSS JOIN work_items i"
    "  ON i.planning_space_id = p.planning_space_id AND i.state_id = s.state_id"
    " WHERE s.category IN ('blocked', 'deferred') AND i.claim_ref = ''"
    "  AND (?1 IS NULL OR p.planning_space_id = ?1))"
)
#: That work with each outcome of a watch nobody saw, the first of an item first, and the
#: sessions that may be about to see it (`work_waits.prompted`).
_UNSEEN = (
    f"{_UNHELD} SELECT i.work_item_id, w.watch_id,"  # noqa: S608 - constant text
    f" {prompted('w.session_id', 'w.ended_call')},"
    f" CASE WHEN w.wakes = 'all' THEN {prompted(_HOLDER, 'w.ended_call')} END"
    " FROM unheld i CROSS JOIN work_item_watches w ON w.work_item_id = i.work_item_id"
    f" AND w.state IN ({ENDS})"
    " WHERE NOT EXISTS (SELECT 1 FROM work_item_events n WHERE n.work_item_id = i.work_item_id"
    f"  AND n.id > w.ended_event AND n.action IN ({TAKING}, {TAKING_A_STEP}, {standing.ENTRIES}))"
    f" AND NOT {heard('w.session_id', 'w.ended_call')}"
    f" AND NOT (w.wakes = 'all' AND {heard(_HOLDER, 'w.ended_call')})"
    " ORDER BY i.number, i.work_item_id, w.ended_event"
)
#: The blocked tasks nobody claims with a question the owner answered or declined that nobody
#: took up: a question of the work itself, not one Valkama asks to decide a write (`purpose`,
#: `action_id`), with the session that may be about to see it. Whoever asked, as the event that
#: asked says, may have heard the answer.
_ASKER = (
    "(SELECT c.session_id FROM work_item_events q LEFT JOIN execution_events c"
    " ON c.id = q.call_id WHERE q.work_item_id = i.work_item_id"
    " AND q.action = 'request_created' AND q.detail = r.request_id)"
)
#: The event that asked it, and whose question it is: a watch asks for the session that set it.
_ASKED = (
    "(SELECT MAX(q.id) FROM work_item_events q WHERE q.work_item_id = i.work_item_id"
    " AND q.action = 'request_created' AND q.detail = r.request_id)"
)
_ASKED_FOR = (
    f"COALESCE({_ASKER}, (SELECT w.session_id FROM work_item_events q"  # noqa: S608 - constant text
    " JOIN work_item_watches w ON w.work_item_id = i.work_item_id AND w.ended_call = q.call_id"
    f" WHERE q.id = {_ASKED}))"
)
_ANSWERED = (
    f"{_UNHELD} SELECT i.work_item_id, r.request_id, r.status,"  # noqa: S608 - constant text
    f" {prompted(_ASKER, 'a.call_id')} FROM unheld i"
    " CROSS JOIN work_item_requests r ON r.work_item_id = i.work_item_id"
    "  AND r.status IN ('answered', 'declined') AND r.purpose IS NULL AND r.action_id IS NULL"
    f"  AND {questions.OWNER_ASKED}"
    " JOIN work_item_events a ON a.id = (SELECT MAX(e.id) FROM work_item_events e"
    "  WHERE e.work_item_id = i.work_item_id AND e.detail = r.request_id"
    "  AND e.action IN ('request_answered', 'request_changed', 'request_declined'))"
    " WHERE i.category = 'blocked'"
    " AND NOT EXISTS (SELECT 1 FROM work_item_events n WHERE n.work_item_id = i.work_item_id"
    f"  AND n.id > a.id AND n.action IN ({TAKING}, {TAKING_A_STEP}, {standing.ENTRIES}))"
    f" AND ({_ASKED} > {last_decided('i.work_item_id', 'd.id')}"
    f"  OR {_ASKED_FOR} = {last_decided('i.work_item_id', 'dc.session_id')})"
    f" AND NOT {heard(_ASKER, 'a.call_id')}"
    " ORDER BY i.number, i.work_item_id, a.id"
)
#: The blocked tasks nobody claims, with no watch waiting on them and no person's block.
_BLOCKED = (
    f"{_UNHELD} SELECT i.work_item_id FROM unheld i"  # noqa: S608 - constant text
    " WHERE i.category = 'blocked'"
    " AND NOT EXISTS (SELECT 1 FROM work_item_watches w WHERE w.work_item_id = i.work_item_id"
    "  AND w.state = 'waiting')"
    f" AND NOT {by_person('i.work_item_id')}"
    " ORDER BY i.number, i.work_item_id"
)
#: How many blocked tasks went back as forgotten since a moment.
_FORGOTTEN_SINCE = (
    "SELECT COUNT(*) FROM work_item_events e JOIN execution_events c ON c.id = e.call_id"  # noqa: S608 - constant text
    f" WHERE c.tool = '{FORGOTTEN_TOOL}' AND c.identity_source = '{calls.VALKAMA}'"
    " AND e.action = 'transitioned' AND e.created_at > ?"
)

#: The last two state entries of an item, the newest first: whether each is a return of
#: Valkama's from a block, and whether it is a move into one, by the key its detail opens with.
_ENTRIES = (
    f"SELECT e.detail, c.identity_source IS '{calls.VALKAMA}' AND c.tool IN ({_RETURNS}),"  # noqa: S608 - constant actions
    " EXISTS (SELECT 1 FROM work_items i JOIN workflow_states s ON s.workflow_id = i.workflow_id"
    "  AND s.category = 'blocked' WHERE i.work_item_id = e.work_item_id"
    "  AND substr(e.detail, 1, length(s.key) + 1) = s.key || ':')"
    " FROM work_item_events e LEFT JOIN execution_events c ON c.id = e.call_id"
    f" WHERE e.work_item_id = ? AND e.action IN ({standing.ENTRIES}) ORDER BY e.id DESC LIMIT 2"
)


def since_taken(conn: sqlite3.Connection, identities: Collection[str]) -> dict[str, list[dict]]:
    """What the waits of each item brought since it was last taken, oldest first; an item with
    nothing is absent. A store an earlier build wrote may lack a table of it, and an attached
    one the calls."""

    try:
        merged = conn.execute(_MERGED, (json.dumps(list(identities)),)).fetchall()
        named = {*identities, *(str(node) for _item, node in merged)}
        rows = conn.execute(_SINCE_TAKEN, (json.dumps(sorted(named)),)).fetchall()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return {}
    into: dict[str, list[str]] = {identity: [identity] for identity in identities}
    for item, node in merged:
        into.setdefault(str(node), []).append(str(item))
    found: dict[str, list[sqlite3.Row]] = {}
    for row in rows:
        for identity in into[str(row["item"])]:
            found.setdefault(identity, []).append(row)
    return {
        identity: [_brought(conn, row) for row in brought[-MOST:]]
        for identity, brought in found.items()
    }


def _brought(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    if row["watch_id"] is not None:
        return _of_watch(conn, int(row["event_id"]), str(row["watch_id"]))
    if row["tool"] is not None:
        return _of_block(row)
    return _of_return(conn, str(row["item"]), row)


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


def _of_block(row: sqlite3.Row) -> dict:
    """What gave a blocked task back with no watch, from the move that did: the owner's answer to
    the question it names, or that nobody came back to it."""

    said = str(row["detail"]).partition(": ")[2]
    if row["tool"] == ANSWER_TOOL:
        status, _said, question = said.removeprefix(_ANSWER_SAID).partition(_OF_QUESTION)
        outcome = _answered(question, status)
        return _told_of(row, "question", "fired", outcome)
    return _told_of(row, "block", "expired", _forgotten())


def _told_of(row: sqlite3.Row, source: str, state: str, outcome: composed.Text) -> dict:
    return {
        "event_id": int(row["event_id"]),
        "source": source,
        "state": state,
        "at": row["at"],
        "outcome": outcome.text,
        "outcome_message": outcome.message(),
    }


_ANSWER_SAID = "the owner "
_OF_QUESTION = " the question "


def _answered(question: str, status: str) -> composed.Text:
    return composed.outcome(
        "owner_answered",
        f"{_ANSWER_SAID}{status}{_OF_QUESTION}{question}",
        question=question,
        status=status,
    )


def _forgotten() -> composed.Text:
    days = FORGOTTEN_AFTER.days
    return composed.outcome(
        "block_forgotten",
        f"it stood blocked {days} days with nothing new: check whether the reason still holds",
        days=days,
    )


def blocked_before(conn: sqlite3.Connection, identity: str) -> str | None:
    """The reason the task was blocked with before its outcome put it back in the queue; None
    once it moved again, and for any other item."""

    entries = conn.execute(_ENTRIES, (identity,)).fetchall()
    if len(entries) < 2 or not entries[0][1] or not entries[1][2]:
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


@dataclass(frozen=True)
class GivenBack:
    """Work Valkama gives back: the item, the tool its move is recorded under and the note."""

    work_item_id: str
    tool: str
    reason: str


def unseen(conn: sqlite3.Connection, space_id: str | None = None) -> list[GivenBack]:
    """The work nobody claims with what nobody saw, in one space or all, each item once with
    the first of it, a watch before an answer. Steps of it may still be held."""

    ended = conn.execute(_UNSEEN, (space_id,)).fetchall()
    answered = conn.execute(_ANSWERED, (space_id,)).fetchall()
    about_to = work_waits.at_work(
        conn, (session for row in ended for session in row[2:]), (row[3] for row in answered)
    )
    found: dict[str, GivenBack] = {}
    for item, watch_id, setter, holder in ended:
        if str(item) in found or setter in about_to or holder in about_to:
            continue
        watch = watches.row(conn, str(watch_id))
        if _on_own_state(conn, watch) or not work_waits.standing_of(conn, str(watch_id)).decided:
            continue
        found[str(item)] = GivenBack(str(item), TOOL, reason(watch, str(watch["state"])))
    for item, question, status, asker in answered:
        if asker not in about_to:
            said = _answered(str(question), str(status)).text
            found.setdefault(str(item), GivenBack(str(item), ANSWER_TOOL, said))
    return list(found.values())


def forgotten(conn: sqlite3.Connection) -> list[GivenBack]:
    """The blocked tasks nobody holds that wait for nothing and on which nobody did anything
    for `FORGOTTEN_AFTER` (`item_silence`), by number. How many of them go back today is `forgotten_room`."""

    before = deferral.stamp(leases.utc_now() - FORGOTTEN_AFTER)
    items = [
        str(row[0])
        for row in conn.execute(_BLOCKED, (None,)).fetchall()
        if (item_silence.last_act(conn, str(row[0])) or "") <= before
    ]
    if not items:
        return []
    waits = item_tree.blockers(conn, items)
    asked = questions.asked(conn, items=items)
    said = _forgotten().text
    left = [item for item in items if item not in waits and item not in asked]
    return [GivenBack(item, FORGOTTEN_TOOL, said) for item in left]


def forgotten_room(conn: sqlite3.Connection) -> int:
    """How many forgotten blocks may still go back within the day."""

    day_ago = deferral.stamp(leases.utc_now() - timedelta(days=1))
    lately = int(conn.execute(_FORGOTTEN_SINCE, (day_ago,)).fetchone()[0])
    return max(0, MOST_FORGOTTEN_A_DAY - lately)


def _on_own_state(conn: sqlite3.Connection, watch: sqlite3.Row) -> bool:
    if watch["condition"] != "state":
        return False
    waited_on = watches.condition(conn, watch).values["reference"]
    return bool(waited_on == deferral.reference(conn, str(watch["work_item_id"])))


def reason(watch: sqlite3.Row, state: str) -> str:
    """The note of a move that the end of a watch makes, naming the watch: `state` is how it
    ends, `fired` or `expired`."""

    return f"a watch {'fired' if state == 'fired' else 'ended'}: {watch['watch_id']}"
