"""Which waiting watches hold a task, and whose they are.

A watch (`watches`) is a row that waits for a condition. This is the one rule of what that
wait means for the work it stands on, and every part of the work loop reads it here: the
take-next queue (`queue.withheld`), the task nobody works on (`task_work`), the answer to a
claim (`service.claim_work_item`), the card and the board (`read_model`), what a watch that
came may do (`service.end_watches`) and what goes back unseen (`wait_outcomes`).

- **The task's own wait.** A waiting watch is the task's when the session that set it held
  the task, by its claim or a step, as it set the watch, or took it since, and the task is
  `undisturbed` since. A watch of anybody else waits for its setter alone.
- **Undisturbed**: nobody but that session took the task, moved it to another state or
  accepted it since the watch was set. Whoever does decides anew where the task stands, and
  an older watch no longer speaks for it. Two moves of Valkama's decide nothing: a hold the
  sweep let go, and a return on another watch that ended unseen, leave the task waiting for
  what it still waits for.
- **After a merge or a conversion** (`watches.follow`) a watch stands on another item than
  the one it was set on. Who held the work is read where the watch was set, and whether
  anybody disturbed it there until that item was left and on the new one since.
- **A watch for a state of its own item** holds nothing: that state comes only when somebody
  works on the task.

What follows from an own wait:

- a live session that holds the task keeps it, though it does nothing on it (`task_work`
  says `watch`);
- the queue does not give the task once nobody holds it, until the condition comes or the
  watch runs out (`Awaited.withholds`), or until another watch of the same session on it
  ended and that session has not heard of it: that outcome is for whoever comes next. What a
  process has to send (`SENT`) may never come once the session that started it is gone, and
  nobody would know: such a wait keeps the task `SENT_AFTER` longer than that session stood
  (`leases.gone_at`). The conditions Valkama reads itself keep it as long as they wait;
- the hold itself is not made longer: the end of a session, its silence or a release let it
  go as they do any other.

**Whose decision an outcome may undo.** The last decision on where work stands is its last
state entry. The end of a watch gives blocked or put-off work back only where that decision is
of the watch's own session, or was made before it held the work and set the watch, and no
person made it (`Standing.decided`). Whoever only took the work and let it go decided nothing.
A watch a merge or a conversion brought says nothing of where the item it came to was put
before that.

**Who has heard** is one rule as well (`heard`): a session is told its news with its next
call, and which of its calls bring news is said by the hooks that answer them
(`notify.DELIVERY_EVENTS`). The end of a turn brings none to a client whose hook is not
answered there, but says that the turn a prompt began went on, so what came with that prompt
was read. A prompt alone, the wake's own included, says so only while its turn may go on
(`prompted`, `at_work`): a turn that failed at once, on a usage limit or an error of the
service, leaves its prompt and nothing after it.

It reads the store and writes nothing. It sits below `item_tree`, so it imports neither
the watches nor the read model.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import timedelta

from ..hooks import notify
from . import calls, leases, live_work, participation, standing

#: The tool of Valkama's own call that gives work back on a watch that ended unseen.
OUTCOME_TOOL = "watch-outcome"
TAKING = "'claimed', 'taken_over'"
TAKING_A_STEP = "'checklist_claimed', 'checklist_taken_over'"
#: The ends of a watch that wake the session that set it: all but a cancel.
ENDS = "'fired', 'expired'"
_WRITES_AND_ENDS = f"'{calls.KIND}', 'turn_end'"
#: The condition only a process brings, which no read of Valkama's tells of, and how long after
#: the session that waits for it was gone such a wait still keeps its task from the queue.
SENT = "signal"
SENT_AFTER = timedelta(days=1)
#: The hook event that ends a turn, whose answer only some clients read.
_TURN_END = "stop"
_READ_AT_TURN_END = ", ".join(
    f"'{client}'" for client, events in notify.DELIVERY_EVENTS.items() if _TURN_END in events
)


def _calls(session: str, since: str, kinds: str) -> str:
    """The calls of these kinds of the conversation of `session` after the call `since`: a
    subagent's, the end of a session and what is done to its transcript are none of them."""

    return (
        f"SELECT 1 FROM execution_events h WHERE h.session_id = {session}"  # noqa: S608 - constant text
        f" AND h.id > {since} AND COALESCE(h.agent_id, '') = ''"
        f" AND h.identity_state = '{calls.CONFIRMED}' AND h.kind IN ({kinds})"
    )


def heard(session: str, since: str) -> str:
    """Whether the conversation of `session` was given its news after the call `since`, as SQL
    over the two expressions."""

    return (
        f"EXISTS ({_calls(session, since, _WRITES_AND_ENDS)}"  # noqa: S608 - constant text
        f" AND (h.kind = '{calls.KIND}'"
        " OR EXISTS (SELECT 1 FROM sessions hs WHERE hs.id = h.session_id"
        f"  AND hs.client IN ({_READ_AT_TURN_END}))"
        " OR EXISTS (SELECT 1 FROM execution_events p WHERE p.session_id = h.session_id"
        f"  AND p.id > {since} AND p.id < h.id AND p.kind = 'prompt'"
        f"  AND COALESCE(p.agent_id, '') = '' AND p.identity_state = '{calls.CONFIRMED}')))"
    )


def last_decided(item: str, what: str) -> str:
    """`what` of the last state entry of `item`, as SQL: a column of its event `d` or of the
    call `dc` that made it."""

    return (
        f"(SELECT {what} FROM work_item_events d LEFT JOIN execution_events dc ON dc.id = d.call_id"  # noqa: S608 - constant text
        f" WHERE d.work_item_id = {item} AND d.action IN ({standing.ENTRIES})"
        " ORDER BY d.id DESC LIMIT 1)"
    )


def by_person(item: str) -> str:
    """Whether a person decided where `item` stands, as SQL."""

    return f"{last_decided(item, 'dc.identity_source')} IS '{calls.BROWSER}'"


def prompted(session: str, since: str) -> str:
    """The session where its conversation was given a prompt after the call `since`, else null,
    as SQL: one not `heard` that is still `at_work` is about to have read its news."""

    prompt = _calls(session, since, "'prompt'")
    return f"CASE WHEN EXISTS ({prompt}) THEN {session} END"


def at_work(conn: sqlite3.Connection, *sessions: Iterable[str | None]) -> frozenset[str]:
    """Those of the sessions in a turn, or stopped in the middle of one for a person's answer."""

    named = {str(session) for some in sessions for session in some if session is not None}
    if not named:
        return frozenset()
    placed = live_work.placed(conn, (), settings=participation.load(conn)).sessions
    return frozenset(
        session
        for session in named & set(placed)
        if placed[session].state == live_work.WORKING or placed[session].asks
    )


#: The watches `{which}` names, each with the event that set it, the item it was set on and,
#: for one that stands on another item now, the event by which that first item was left.
#: The event stands in the history of the item the watch is on, or, for one that moved, of the
#: item its call acted on.
_ASKED = (
    "WITH asked AS (SELECT w.watch_id, w.work_item_id AS item, w.session_id AS session,"  # noqa: S608 - constant text
    " w.condition, w.set_call, w.since, w.rowid AS nth, s.id AS set_id, s.work_item_id AS set_on,"
    " CASE WHEN s.work_item_id != w.work_item_id THEN (SELECT MAX(l.id) FROM work_item_events l"
    f"  WHERE l.work_item_id = s.work_item_id AND l.action IN ({standing.ENTRIES})) END AS left_id"
    " FROM work_item_watches w JOIN execution_events c ON c.id = w.set_call"
    " JOIN work_item_events s ON s.work_item_id IN (w.work_item_id, c.work_item_id)"
    "  AND s.call_id = w.set_call"
    "  AND s.action = 'watch_set' AND substr(s.detail, 1, length(w.watch_id)) = w.watch_id"
    " WHERE {which})"
)
#: Whether the session of the watch `a` held the work as it set the watch, or took it since: a
#: taking of the task or of a step that nothing ended before the watch was set. What the
#: call that set the watch ended itself, by a release or a put-off in the same batch, counts
#: as held.
_HELD = (
    "EXISTS (SELECT 1 FROM work_item_events t JOIN execution_events tc ON tc.id = t.call_id"  # noqa: S608 - constant text
    " WHERE t.work_item_id IN (a.set_on, a.item) AND tc.session_id = a.session"
    f" AND t.action IN ({TAKING}, {TAKING_A_STEP}) AND NOT EXISTS (SELECT 1"
    "  FROM work_item_events x LEFT JOIN execution_events xc ON xc.id = x.call_id"
    "  WHERE x.work_item_id = t.work_item_id AND x.id > t.id AND x.id < a.set_id"
    "  AND x.call_id IS NOT a.set_call"
    f"  AND CASE WHEN t.action IN ({TAKING}) THEN x.action = 'released'"
    f"    OR (x.action IN ({TAKING}) AND xc.session_id IS NOT a.session)"
    "   ELSE x.action IN ('checklist_released', 'checklist_completed', 'checklist_taken_over')"
    "    AND x.detail = t.detail END))"
)
_UNDISTURBED = (
    "NOT EXISTS (SELECT 1 FROM work_item_events x"  # noqa: S608 - constant text
    " LEFT JOIN execution_events xc ON xc.id = x.call_id"
    " WHERE ((x.work_item_id = a.set_on AND x.id > a.set_id"
    f"   AND (a.left_id IS NULL OR x.action IN ({TAKING})))"
    "  OR (a.left_id IS NOT NULL AND x.work_item_id = a.item AND x.id > a.left_id))"
    f" AND x.action IN ({TAKING}, {standing.ENTRIES}, 'accepted')"
    " AND xc.session_id IS NOT a.session"
    f" AND NOT (xc.identity_source IS '{calls.VALKAMA}' AND xc.tool"
    f"  IN ('{leases.EXPIRY_TOOL}', '{OUTCOME_TOOL}')))"
)
#: Whether nobody but the session of `a` moved the item it stands on, or accepted it, since it
#: came there: a taking alone leaves blocked and put-off work where it stood.
_UNDECIDED = (
    "NOT EXISTS (SELECT 1 FROM work_item_events x"  # noqa: S608 - constant text
    " LEFT JOIN execution_events xc ON xc.id = x.call_id"
    " WHERE x.work_item_id = a.item AND x.id > COALESCE(a.left_id, a.set_id)"
    f" AND x.action IN ({standing.ENTRIES}, 'accepted') AND xc.session_id IS NOT a.session"
    f" AND NOT (xc.identity_source IS '{calls.VALKAMA}' AND xc.tool"
    f"  IN ('{leases.EXPIRY_TOOL}', '{OUTCOME_TOOL}')))"
)
#: Whether another watch of the same session on the item ended with nobody to hear it since
#: the item was last taken: `{about}` narrows it by whether that session was prompted since.
_ENDED_UNHEARD = (
    "EXISTS (SELECT 1 FROM work_item_watches o WHERE o.work_item_id = a.item"  # noqa: S608 - constant text
    f" AND o.session_id = a.session AND o.state IN ({ENDS})"
    " AND o.ended_event > COALESCE((SELECT MAX(t.id) FROM work_item_events t"
    f"  WHERE t.work_item_id = a.item AND t.action IN ({TAKING})), 0)"
    f" AND NOT {heard('o.session_id', 'o.ended_call')}"
    f" AND ({prompted('o.session_id', 'o.ended_call')}) IS {{about}})"
)
_OF_THESE = _ASKED.format(
    which="w.state = 'waiting'"
    " AND NOT (w.condition = 'state' AND json_extract(w.params, '$.item') IS w.work_item_id)"
    # The few watches that wait are asked whose they are, and not every item for its watches.
    " AND (w.work_item_id IN (SELECT value FROM json_each(?2)) OR (SELECT i.planning_space_id"
    "  FROM work_items i WHERE i.work_item_id = w.work_item_id) IN (SELECT value FROM json_each(?1)))"
)
_OWN = (
    f"{_OF_THESE} SELECT a.item, a.watch_id, {_ENDED_UNHEARD.format(about='NULL')},"  # noqa: S608 - constant text
    f" CASE WHEN {_ENDED_UNHEARD.format(about='NOT NULL')} THEN a.session END,"
    f" CASE WHEN a.condition = '{SENT}' THEN a.session END FROM asked a"
    f" WHERE {_HELD} AND {_UNDISTURBED} ORDER BY a.since, a.nth"
)
#: The own waits of every task for a state of another item, the oldest first.
_STATES_ASKED = _ASKED.format(
    which="w.state = 'waiting' AND w.condition = 'state'"
    " AND json_extract(w.params, '$.item') IS NOT w.work_item_id"
)
_FOR_STATES = (
    f"{_STATES_ASKED} SELECT a.item, json_extract(p.params, '$.item'),"  # noqa: S608 - constant text
    " json_extract(p.params, '$.state'), a.watch_id FROM asked a"
    " JOIN work_item_watches p ON p.watch_id = a.watch_id"
    f" WHERE {_HELD} AND {_UNDISTURBED} ORDER BY a.since, a.nth"
)
_THIS = _ASKED.format(which="w.watch_id = ?1")
#: What one watch may still say of the item it stands on.
_ONE = (
    f"{_THIS} SELECT a.left_id IS NULL, {_HELD}, {_UNDISTURBED}, {_UNDECIDED},"  # noqa: S608 - constant text
    f" {last_decided('a.item', 'CASE WHEN d.id > COALESCE(a.left_id, 0) THEN dc.session_id END')}"
    f"  IS a.session, {by_person('a.item')} FROM asked a"
)


@dataclass(frozen=True)
class Awaited:
    """The watches one task waits for itself, oldest first, and whether they keep it out of
    the queue while nobody holds it."""

    watches: tuple[str, ...]
    withholds: bool


@dataclass(frozen=True)
class ForState:
    """An own wait of the task `item` for the item `target` to come to `state`, a state's key
    or a category."""

    item: str
    target: str
    state: str
    watch_id: str


@dataclass(frozen=True)
class Standing:
    """What a watch, waiting or ended, may still say of the item it stands on."""

    #: It stands on the item it was set on.
    in_place: bool
    #: Its session held the work as it set the watch, or took it since.
    held: bool
    undisturbed: bool
    #: Nobody else moved the item or accepted it since the watch came there.
    undecided: bool
    #: Its session made the item's last move, such as the one that put it off, and did so on
    #: the item the watch stands on, not before a merge brought the watch there.
    moved_last: bool
    #: A person made that move.
    by_person: bool

    @property
    def decided(self) -> bool:
        """Whether the item stands where it does for this wait: the session of the watch put
        it there, or held it there as it set the watch, and nobody decided otherwise."""

        return (
            self.undecided
            and not self.by_person
            and (self.moved_last or (self.in_place and self.held))
        )


def awaited(
    conn: sqlite3.Connection, *, spaces: Iterable[str] = (), items: Iterable[str] = ()
) -> dict[str, Awaited]:
    """The own waits of the items of these spaces and of these items, by item id, in one
    statement. Two reads more, each only where it is needed: of the sessions at work, where one
    was prompted since a watch of its ended, and of the sessions gone, where one waits for what
    is sent. A store an earlier build wrote, which kept no such watches, has none."""

    try:
        rows = conn.execute(
            _OWN, (json.dumps(sorted(set(spaces))), json.dumps(sorted(set(items))))
        ).fetchall()
    except sqlite3.OperationalError as error:
        if not str(error).startswith(("no such table", "no such column")):
            raise
        return {}
    found: dict[str, Awaited] = {}
    about_to = at_work(
        conn, (session for _item, _watch, unheard, session, _to in rows if not unheard)
    )
    gone = _gone(conn, {str(row[4]) for row in rows if row[4] is not None})
    for item, watch_id, unheard, session, sent_to in rows:
        withholds = not unheard and (session is None or session in about_to) and sent_to not in gone
        before = found.get(str(item), Awaited((), False))
        found[str(item)] = Awaited((*before.watches, str(watch_id)), before.withholds or withholds)
    return found


def _gone(conn: sqlite3.Connection, sessions: Iterable[str]) -> frozenset[str]:
    """Those of the sessions gone for `SENT_AFTER`, whose processes nobody vouches for."""

    named = sorted(sessions)
    if not named:
        return frozenset()
    settings = participation.load(conn)
    rows = conn.execute(
        "SELECT * FROM sessions WHERE id IN (SELECT value FROM json_each(?))", (json.dumps(named),)
    )
    found = {str(row["id"]): row for row in rows}
    left = {session: leases.gone_at(found.get(session), settings=settings) for session in named}
    now = leases.utc_now()
    return frozenset(one for one, at in left.items() if at is None or at + SENT_AFTER <= now)


def for_states(conn: sqlite3.Connection) -> list[ForState]:
    """The own waits of the tasks of the store for a state of another item, the oldest first."""

    return [ForState(*map(str, row)) for row in conn.execute(_FOR_STATES).fetchall()]


def standing_of(conn: sqlite3.Connection, watch_id: str) -> Standing:
    """What the watch may still say of its item; nothing once the item it was set on is gone."""

    row = conn.execute(_ONE, (watch_id,)).fetchone()
    return Standing(*(map(bool, row) if row is not None else [False] * 6))


def none_gives_back(conn: sqlite3.Connection, work_item_id: str) -> bool:
    """Whether watches wait on the item and none of them is what it stands where it does for:
    their ends will leave it there."""

    waiting = conn.execute(
        "SELECT watch_id FROM work_item_watches WHERE work_item_id = ? AND state = 'waiting'",
        (work_item_id,),
    ).fetchall()
    return bool(waiting) and not any(standing_of(conn, str(one[0])).decided for one in waiting)
