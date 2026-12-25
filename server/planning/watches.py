"""Watches: a rule an agent writes on a work item, which Valkama carries out once.

A watch says "when this happens, do that, but no later than then". One row of
`work_item_watches` holds it, on the item it stands on, from the call that set it to the
moment it ends. Nothing here moves an item or asks a question: the service does what a
watch does (`service.fire_watch`) and calls this module for the row and its event.

- **Conditions** are the kinds of the registry a watch takes (`conditions.KINDS`): this
  module sets, reads and says none of them itself.
- **When it is read.** A condition an event brings is read in the write that makes it: the
  end of its outermost frame (`frame`, which `service.marking` opens) reads the events the
  write left and fires what they brought (`event_due`). The clock is the sweep's
  (`time_due`): a moment come, a silence long enough, an expiry, and a condition that can
  no longer come. A signal fires in the write that sends it (`signalled`).
- **The world outside** is read by `condition_checks`, which keeps on the row how that went
  (`note_check`). An expiry waits for a check that was due before it, so that a condition
  that came while the machine was off is told as one that came.
- **A fault** in reading one, or in carrying out its end, is its own: it is kept on the row as
  a read that failed (`Unread`, `unfulfilled`), stops neither the write nor its neighbours, and
  is tried again; what came is kept until it is carried out. After a day of the machine's
  work the watch ends and says so.
- **Its item closes**: what waits on it ends at the end of that write (`left_on_closed`),
  after what the close itself brought: as cancelled where the session that set it closed the
  item, and as expired, which its setter hears, where somebody else did.
- **Its item is merged into another**, or leaves its work in a new task: the waiting watches
  go where the work went (`follow`), and those that wait for the merged item wait for the
  one that holds its work (`repoint`).
- **Once.** A watch ends by one UPDATE that requires it to be waiting, with its event in
  the same write (`end`): a second pass, or a second write, finds it ended.
- **Its outcome** is stored in English, which its event's line and an agent read, with the
  key and values it was composed from (`composed.OUTCOMES`) beside it, which the interface
  says in the reader's language; the history reads them from the row its event names
  (`history`).
- **Refused when written**: a condition that cannot come or has come already, one past the
  expiry, more than `MOST_PER_SESSION` waiting for one session or `MOST_PER_ITEM` on one item.
- **No loops.** The events a watch writes while firing are set aside (`quiet`), so its
  action fires no other watch in that write. One that waits for the state it left finds it at
  the next pass of the sweep, which reads how things stand.
- **Of another build.** A watch whose condition or action this build does not know is shown
  as it stands and does nothing; its time still runs out, and its setter hears that.

This module sits below the read model and the service, as `deferral` does: it imports
neither.
"""

from __future__ import annotations

import contextlib
import contextvars
import dataclasses
import json
import sqlite3
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import datetime

from . import (
    calls,
    composed,
    condition_state,
    conditions,
    deferral,
    leases,
    model,
    participation,
    script_condition,
    wakes,
    watch_scripts,
)
from .conditions import WatchRefusedError
from .store import WATCH_EVENTS, WATCH_WAKES

#: The tool Valkama's own call that fires, lapses or cancels a watch is recorded under.
TOOL = "watch"
#: Who that call names as its author.
AUTHOR = leases.EXPIRY_AUTHOR
#: What a fired watch does, as a caller names it, and as its row keeps it: `to_triage` is
#: stored as `triage`, the word every schema keeps for the category alone.
_STORED = {"wake": "wake", "to_triage": "triage", "ask": "ask"}
ACTIONS = tuple(_STORED)
#: The action that moves the item when it fires, as `Spec` and the store hold it.
TO_TRIAGE = _STORED["to_triage"]
_NAMED = {stored: named for named, stored in _STORED.items()}
WAKES = WATCH_WAKES
#: How long a watch waits unless told, and the longest it may wait.
DEFAULT_DAYS = 7
MOST_DAYS = 30
#: The most watches waiting for one session and on one item.
MOST_PER_SESSION = 10
MOST_PER_ITEM = 20
#: The longest text a watch takes for its id, and the longest note a signal carries.
TEXT_LIMIT = conditions.TEXT_LIMIT
NOTE_LIMIT = 500
#: How the end of a watch reads, by its state: the event it writes.
ENDED_ACTIONS = {"fired": "watch_fired", "expired": "watch_expired", "cancelled": "watch_cancelled"}
#: The outcome of a watch whose time ran out before its condition came.
EXPIRED = "the time ran out; the condition did not come"
#: What a note is shown under: text a process wrote, never an instruction.
UNTRUSTED = "note (untrusted text)"
#: The fields every watch takes beside its condition's.
_OWN = frozenset({"action", "wakes", "expires_days"})
#: The fields of the group `watch`, and those of `watch_cancel` and `signal`.
WATCH_FIELDS = _OWN | {"on"} | conditions.fields(conditions.WATCH)
CANCEL_FIELDS = frozenset({"watch_id"})
SIGNAL_FIELDS = frozenset({"name", "note"})

_COLUMNS = (
    "watch_id, work_item_id, condition, params, action, wakes, session_id, agent_id, set_call,"
    " since, expires_at, state, ended_at, ended_call, ended_event, outcome, note, outcome_key,"
    " outcome_values, seen, checked_at, next_check_at, check_error, check_error_since,"
    " check_failures"
)


@dataclass(frozen=True)
class Spec:
    """A watch as written, checked: its condition with its parameters, what it does and until
    when; `checked` is what its first read left and when a process outside every write reads
    it next (`Kind.every`), and `preview` the start of what that read found, untrusted."""

    condition: str
    params: Mapping[str, object]
    checked: deferral.Checked
    action: str
    wakes: str
    expires_at: str
    preview: str | None = None


@dataclass
class Write:
    """One write as the watches read it: the last event before it, and the events its
    watches wrote while firing, which bring no watch (`quiet`)."""

    before: int
    quiet: list[tuple[int, int]] = field(default_factory=list)


_WRITE: contextvars.ContextVar[Write | None] = contextvars.ContextVar(
    "planning_watch_write", default=None
)


def stamp(moment: datetime) -> str:
    return deferral.stamp(moment)


def _now() -> datetime:
    return leases.utc_now()


# -- parsing and checking a watch -------------------------------------------------------


def check(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    entry: Mapping[str, object],
    *,
    resolve_item: Callable[[object], sqlite3.Row],
    resolve_request: Callable[[object], sqlite3.Row],
) -> Spec:
    """The watch `entry` names on `item`, checked as it would be written now.

    `resolve_item` and `resolve_request` find the item and the question a caller names,
    as the service reads them, and refuse what is not there.
    """

    kind = conditions.named(conditions.WATCH, entry, own=_OWN)
    named = model.enum_field(entry.get("action", "wake"), frozenset(ACTIONS), "watch.action")
    wakes = model.enum_field(entry.get("wakes", "all"), frozenset(WAKES), "watch.wakes")
    days = conditions.whole(entry, "expires_days", 1, MOST_DAYS, DEFAULT_DAYS)
    asked = conditions.Asked(conn, item, _now(), days, resolve_item, resolve_request)
    if conditions.closed(conn, str(item["state_id"])):
        raise conditions.impossible(
            f"{conditions.reference(conn, item)} is closed: set a watch on an open item"
        )
    params, checked, preview = conditions.set_now(kind, kind.parse(asked, entry), asked.now)
    return Spec(kind.name, params, checked, _STORED[named], wakes, stamp(asked.expires), preview)


def put(conn: sqlite3.Connection, item: sqlite3.Row, spec: Spec, *, author: str | None) -> dict:
    """Write the watch on `item` for the session the call proved; its record.

    The limits are read in the same write: `MOST_PER_SESSION` waiting for the session,
    `MOST_PER_ITEM` on the item.
    """

    identity = calls.current()
    session = calls.confirmed_session()
    if identity is None or session is None or not calls.from_agent():
        raise WatchRefusedError(
            "watch_needs_session",
            403,
            "a watch wakes the session that set it: set it from an agent session its client proved",
        )
    waiting_for = _count(conn, "session_id", session)
    if waiting_for >= MOST_PER_SESSION:
        raise WatchRefusedError(
            "watch_session_limit",
            429,
            f"this session has {waiting_for} watches waiting, the most it may: cancel one"
            " with watch_cancel first",
        )
    item_id = str(item["work_item_id"])
    on_item = _count(conn, "work_item_id", item_id)
    if on_item >= MOST_PER_ITEM:
        raise WatchRefusedError(
            "watch_item_limit",
            429,
            f"{conditions.reference(conn, item)} has {on_item} watches waiting, the most it may",
        )
    watch_id = model.new_id()
    since = stamp(_now())
    call = calls.call_id(conn, item_id)
    conn.execute(
        "INSERT INTO work_item_watches(watch_id, work_item_id, condition, params, action, wakes,"
        " session_id, agent_id, set_call, since, expires_at, seen, checked_at, next_check_at)"
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            watch_id,
            item_id,
            spec.condition,
            model.dumps(dict(spec.params)),
            spec.action,
            spec.wakes,
            session,
            identity.agent_id,
            call,
            since,
            spec.expires_at,
            spec.checked.seen,
            spec.checked.checked_at,
            spec.checked.next_check_at,
        ),
    )
    found = row(conn, watch_id)
    _event(conn, item_id, "watch_set", f"{watch_id} {said(conn, found)}", author)
    return record(conn, found)


def _count(conn: sqlite3.Connection, column: str, value: str) -> int:
    return int(
        conn.execute(
            f"SELECT COUNT(*) FROM work_item_watches WHERE {column} = ? AND state = 'waiting'",  # noqa: S608 - a column this module names
            (value,),
        ).fetchone()[0]
    )


def row(conn: sqlite3.Connection, watch_id: str) -> sqlite3.Row:
    found: sqlite3.Row | None = conn.execute(
        f"SELECT {_COLUMNS} FROM work_item_watches WHERE watch_id = ?",  # noqa: S608 - constant columns
        (watch_id,),
    ).fetchone()
    if found is None:
        raise WatchRefusedError("watch_not_found", 404, f"no watch {watch_id}")
    return found


def cancellable(conn: sqlite3.Connection, item: sqlite3.Row, watch_id: str) -> sqlite3.Row:
    """The waiting watch on `item` a caller cancels: the owner any, an agent its session's."""

    text = model.text_field(watch_id, "watch_cancel.watch_id", limit=TEXT_LIMIT)
    found = row(conn, text)
    # Its setter knows the item it set it on, which a merge or a conversion may have left.
    if str(found["work_item_id"]) != str(item["work_item_id"]) and not _set_on(conn, item, text):
        raise WatchRefusedError(
            "watch_not_found", 404, f"no watch {text} on {conditions.reference(conn, item)}"
        )
    if found["state"] != "waiting":
        raise WatchRefusedError("watch_not_found", 404, f"the watch {text} is {found['state']}")
    if not calls.by_person() and calls.confirmed_session() != found["session_id"]:
        raise WatchRefusedError(
            "watch_not_yours",
            403,
            "a watch is cancelled by the session that set it, or by the owner",
        )
    return found


def _set_on(conn: sqlite3.Connection, item: sqlite3.Row, watch_id: str) -> bool:
    found = conn.execute(
        "SELECT 1 FROM work_item_events WHERE work_item_id = ? AND action = 'watch_set'"
        " AND substr(detail, 1, ?) = ?",
        (str(item["work_item_id"]), len(watch_id), watch_id),
    ).fetchone()
    return found is not None


# -- what a write did ----------------------------------------------------------------------


def _last_event(conn: sqlite3.Connection) -> int:
    return int(conn.execute("SELECT COALESCE(MAX(id), 0) FROM work_item_events").fetchone()[0])


@contextlib.contextmanager
def frame(conn: sqlite3.Connection) -> Iterator[Write | None]:
    """The outermost write the watches read the events of; None inside one already open.

    What a write did is read from its events, whatever path wrote them, so no writer has to
    tell the watches anything.
    """

    if _WRITE.get() is not None:
        yield None
        return
    write = Write(_last_event(conn))
    token = _WRITE.set(write)
    try:
        yield write
    finally:
        _WRITE.reset(token)


@contextlib.contextmanager
def quiet(conn: sqlite3.Connection) -> Iterator[None]:
    """What a watch does while it fires: its events bring no watch, in this write or later."""

    write = _WRITE.get()
    low = _last_event(conn) if write is not None else 0
    try:
        yield
    finally:
        if write is not None:
            write.quiet.append((low, _last_event(conn)))


# -- what came ----------------------------------------------------------------------------


@dataclass(frozen=True)
class Due:
    """A watch to end now: how (`fired`, `expired` or `cancelled`) and why, composed
    (`composed.OUTCOMES`)."""

    watch: sqlite3.Row
    state: str
    outcome: composed.Text
    note: str | None = None


@dataclass(frozen=True)
class Unread:
    """A watch that goes on waiting, and what its row keeps of a read that failed by a fault
    of Valkama's own, or nothing once it reads well again."""

    watch: sqlite3.Row
    checked: deferral.Checked


def _ran_out(conn: sqlite3.Connection, watch: sqlite3.Row, now: datetime) -> composed.Text:
    """That its time ran out; one that nobody read by then, or that could not be read, does not
    say it did not come."""

    kept = checked(watch)
    unlooked = conditions.unlooked(conn, str(watch["condition"]), params(watch), kept, now)
    if unlooked is not None:
        return unlooked
    unread = condition_state.unread(kept, "the time ran out, and it could not be read")
    return unread or composed.outcome("ran_out", EXPIRED)


def _item_closed() -> composed.Text:
    return composed.outcome("item_closed", "the item it stood on closed")


def cancelled(by: str) -> composed.Text:
    """A cancel, by the `owner` or by the `session` that set the watch."""

    said = "the owner" if by == "owner" else "the session that set it"
    return composed.outcome("cancelled", f"cancelled by {said}", by=by)


def _kind(watch: sqlite3.Row) -> conditions.Kind | None:
    """What reads the watch, or None for one another build wrote, whose condition or action
    this one does not know: it does nothing."""

    return conditions.known(watch["condition"]) if str(watch["action"]) in _NAMED else None


def params(watch: sqlite3.Row) -> dict[str, object]:
    """The parameters of the condition a watch waits for."""

    found: dict[str, object] = json.loads(str(watch["params"]))
    return found


def due(watch: sqlite3.Row, answer: conditions.Answer) -> Due | None:
    """The end a read of the condition brings: a condition that came fires the watch, one
    that never will ends it, and nothing else ends it before its time."""

    state = {conditions.CAME: "fired", conditions.NEVER: "expired"}.get(answer.found)
    if state is None or answer.outcome is None:
        return None
    return Due(watch, state, answer.outcome, answer.note)


def _read(
    conn: sqlite3.Connection, watch: sqlite3.Row, kind: conditions.Kind, now: datetime
) -> Due | Unread | None:
    """What reading the condition now brings to the watch. Its fault is no other's."""

    try:
        answer = kind.read(conn, conditions.Wait(params(watch), str(watch["since"])), now)
    except Exception as error:  # noqa: BLE001 -- kept on the row, and read again
        answer = condition_state.fault(error)
    if answer.found == conditions.UNREAD and answer.error is not None:
        worked = condition_state.worked(conn, now)
        after = condition_state.after(checked(watch), answer, now, 0, worked)
        return Unread(watch, after) if isinstance(after, deferral.Checked) else due(watch, after)
    ends = due(watch, answer)
    if ends is None and watch["check_failures"]:
        return Unread(watch, deferral.Checked())
    return ends


def unfulfilled(conn: sqlite3.Connection, due: Due, error: Exception) -> bool:
    """Keep on the row what came to a watch whose end a fault undid, for the sweep to carry
    out; whether it is to be tried again, which a day of tries ends."""

    now = _now()
    came = conditions.Answer(conditions.CAME, due.outcome, due.note)
    kept = condition_state.unfulfilled(
        checked(row(conn, str(due.watch["watch_id"]))),
        condition_state.fault(error, "carry it out"),
        now,
        condition_state.worked(conn, now),
        came,
    )
    if kept is None:
        return False
    note_check(conn, str(due.watch["watch_id"]), kept)
    return True


def _unfulfilled(watch: sqlite3.Row) -> Due | None:
    """What came to the watch and was not carried out yet (`unfulfilled`)."""

    found = condition_state.arrival(checked(watch))
    if found is None:
        return None
    outcome, note = found
    state = "expired" if outcome.key in composed.NOT_COME else "fired"
    return Due(watch, state, outcome, note)


def _waiting(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute(
        f"SELECT {_COLUMNS} FROM work_item_watches WHERE state = 'waiting'"  # noqa: S608 - constant columns
        " ORDER BY since, rowid"
    ).fetchall()


def event_due(conn: sqlite3.Connection, write: Write) -> list[Due | Unread]:
    """The watches a write's events brought, by the kinds an event may bring: each fires, or
    ends as one whose condition will not come."""

    waiting = [(watch, kind) for watch in _waiting(conn) if (kind := _kind(watch)) is not None]
    brought = {(kind.name, one) for _watch, kind in waiting for one in kind.brought_by}
    if not brought:
        return []
    happened: set[tuple[str, str]] = set()
    actions = sorted({one.action for _kind_name, one in brought})
    for event in conn.execute(
        "SELECT id, work_item_id, action, detail FROM work_item_events WHERE id > ?"  # noqa: S608 - constant marks
        f" AND action IN ({','.join('?' * len(actions))}) ORDER BY id",
        (write.before, *actions),
    ):
        if any(low < event["id"] <= high for low, high in write.quiet):
            continue
        happened |= {
            (kind, str(event[one.column])) for kind, one in brought if one.action == event["action"]
        }
    now = _now()
    found: list[Due | Unread] = []
    for kind_name in conditions.KINDS:
        for watch, kind in waiting:
            if kind.name != kind_name or not kind.brought_by:
                continue
            waited = params(watch)
            named = {str(waited.get(one.param)) for one in kind.brought_by}
            if not any((kind.name, one) in happened for one in named):
                continue
            brings = _read(conn, watch, kind, now)
            if brings is not None:
                found.append(brings)
    return found


def time_due(conn: sqlite3.Connection, limit: int) -> list[Due | Unread]:
    """What the clock brought, at most `limit`, oldest first: a condition that came or can no
    longer come, else an expiry. A kind checked by a process of its own is left to it."""

    now = _now()
    at = stamp(now)
    found: list[Due | Unread] = []
    for watch in _waiting(conn):
        if len(found) >= limit:
            break
        brings = _swept(conn, watch, now)
        over = str(watch["expires_at"]) <= at and not _check_owed(conn, watch, now)
        if over and not isinstance(brings, Due):
            brings = _unfulfilled(watch) or Due(watch, "expired", _ran_out(conn, watch, now))
        if brings is not None:
            found.append(brings)
    return found


def _check_owed(conn: sqlite3.Connection, watch: sqlite3.Row, now: datetime) -> bool:
    """Whether a check of the world outside was due before the watch expired and was not made:
    the machine was off. The check tells what came; one that fails moves its time on, past
    the expiry, which then stands. A script's run is waited for only so long: nothing says
    that the process that runs it can start."""

    kind = _kind(watch)
    due, expires = watch["next_check_at"], str(watch["expires_at"])
    if kind is None or kind.every is None or due is None or due > expires:
        return False
    return kind.outside is not None or watch_scripts.owed(conn, expires, now)


def left_on_closed(conn: sqlite3.Connection) -> list[Due]:
    """The watches still waiting on an item that closed, to end with it: as cancelled for the
    session whose call this is, which closed it, and as expired for any other, which would
    otherwise wait for word of a watch that is gone. One that came and was not carried out yet
    is the sweep's (`time_due`)."""

    closer = calls.confirmed_session()

    rows = conn.execute(
        f"SELECT {', '.join(f'w.{name.strip()}' for name in _COLUMNS.split(','))}"  # noqa: S608 - constant columns
        " FROM work_item_watches w JOIN work_items i ON i.work_item_id = w.work_item_id"
        " JOIN workflow_states s ON s.state_id = i.state_id AND s.is_terminal = 1"
        " WHERE w.state = 'waiting' ORDER BY w.since, w.rowid"
    ).fetchall()
    return [
        Due(watch, "cancelled" if watch["session_id"] == closer else "expired", _item_closed())
        for watch in rows
        if _unfulfilled(watch) is None
    ]


def follow(conn: sqlite3.Connection, left: str, taken: str) -> int:
    """Have what waits on `left` wait on `taken`, where its work went; how many watches did.

    Past `MOST_PER_ITEM` too: the limit is of what is set, and a wait is not dropped by it.
    A signal sent to `left` still finds its watch there (`conditions.moved_on`).
    """

    moving = [watch for watch in _waiting(conn) if watch["work_item_id"] == left]
    conn.executemany(
        "UPDATE work_item_watches SET work_item_id = ?, params = ? WHERE watch_id = ?",
        [
            (
                taken,
                model.dumps(conditions.moved_on(str(watch["condition"]), params(watch), left)),
                str(watch["watch_id"]),
            )
            for watch in moving
        ],
    )
    return len(moving)


def left_work(conn: sqlite3.Connection, left: str, taken: str) -> int:
    """Have the watches of the work that went from `left`, now a goal or stage, to the new task
    `taken` wait there; how many did. One that waited for a state of its own item, or for
    silence on it, meant that work and waits for the same of `taken`; anybody else's stays
    with `left`."""

    for watch in _waiting(conn):
        waits_for = params(watch)
        if watch["work_item_id"] == left and waits_for.get("item") == left:
            conn.execute(
                "UPDATE work_item_watches SET params = ? WHERE watch_id = ?",
                (model.dumps({**waits_for, "item": taken}), str(watch["watch_id"])),
            )
    return follow(conn, left, taken)


def repoint(conn: sqlite3.Connection, merged: str, survivor: str) -> list[Due | Unread]:
    """Have what waits for a state of `merged`, or for silence on it, wait for the same of
    `survivor`, which holds its work now; what reading each there brings.

    A watch of the survivor that waits for a state of the merged item stays as it is, since
    it would wait for the item it stands on: the close ends it and its session hears. So does
    one for a state the survivor never comes to. Called before `follow`, while a watch of
    the merged item still stands on it.
    """

    found: list[Due | Unread] = []
    now = _now()
    for watch in _waiting(conn):
        kind = _kind(watch)
        waits_for = params(watch)
        if kind is None or waits_for.get("item") != merged:
            continue
        moved = {**waits_for, "item": survivor}
        if "state" in waits_for and (
            str(watch["work_item_id"]) == survivor
            or not conditions.stands_for(conn, survivor, str(waits_for["state"]))
        ):
            continue
        conn.execute(
            "UPDATE work_item_watches SET params = ? WHERE watch_id = ?",
            (model.dumps(moved), str(watch["watch_id"])),
        )
        if "state" in moved:
            brings = _read(conn, row(conn, str(watch["watch_id"])), kind, now)
            if brings is not None:
                found.append(brings)
    return found


def of_others(conn: sqlite3.Connection, work_item_id: str) -> list[sqlite3.Row]:
    """The watches waiting on the item that another session than the caller's set and may
    still hear of: one whose session ended waits for nobody."""

    caller = calls.confirmed_session()
    others = [
        watch
        for watch in _waiting(conn)
        if watch["work_item_id"] == work_item_id and watch["session_id"] != caller
    ]
    settings = participation.load(conn) if others else None
    return [
        watch
        for watch in others
        if settings is not None
        and leases.session_live(
            conn.execute("SELECT * FROM sessions WHERE id = ?", (watch["session_id"],)).fetchone(),
            settings=settings,
        )
    ]


#: How a watch ends whose own item was deleted: on another item, for its session to hear, so it
#: says nothing to whoever takes that one (`wait_outcomes`).
ITEM_DELETED = "item_deleted"
#: Where a watch whose own item goes ends, so that its setter hears: the goal or stage over
#: that item, else what the session itself holds or wrote to last, else any item. Closed work
#: is taken before open among the last, and never a blocked or put-off task, which an
#: outcome nobody saw would give back.
_HOME = (
    "SELECT i.work_item_id FROM work_items i"  # noqa: S608 - constant text
    " JOIN workflow_states s ON s.state_id = i.state_id"
    " LEFT JOIN execution_events c ON c.id = i.claim_call_id AND i.claim_ref != ''"
    " LEFT JOIN (SELECT work_item_id, MAX(id) AS last FROM execution_events"
    f"  WHERE session_id = ?1 AND kind = '{calls.KIND}' GROUP BY work_item_id) o"
    "  ON o.work_item_id = i.work_item_id"
    " WHERE i.work_item_id != ?2 AND s.category NOT IN ('blocked', 'deferred')"
    " ORDER BY i.work_item_id IS ?3 DESC, c.session_id IS ?1 DESC, o.last IS NULL, o.last DESC,"
    "  s.is_terminal DESC, i.updated_at DESC, i.work_item_id LIMIT 1"
)


def leave_deleted(conn: sqlite3.Connection, item: sqlite3.Row) -> list[Due]:
    """The watches other live sessions have on an item about to be deleted, to end as expired:
    each moved to an item that stays, whose history then tells the session. The rest go with
    the item, and so does all of them where the store holds no other."""

    found = []
    gone = conditions.reference(conn, item)
    outcome = composed.outcome(
        ITEM_DELETED, f"the item it stood on, {gone}, was deleted", reference=gone
    )
    for watch in of_others(conn, str(item["work_item_id"])):
        home = conn.execute(
            _HOME, (watch["session_id"], str(item["work_item_id"]), item["parent_id"])
        ).fetchone()
        if home is not None:
            conn.execute(
                "UPDATE work_item_watches SET work_item_id = ? WHERE watch_id = ?",
                (home[0], watch["watch_id"]),
            )
            found.append(Due(row(conn, str(watch["watch_id"])), "expired", outcome))
    return found


def checked(watch: sqlite3.Row) -> deferral.Checked:
    """How the last checks of the watch's condition went, as its row keeps it."""

    return deferral.Checked(
        seen=watch["seen"],
        checked_at=watch["checked_at"],
        next_check_at=watch["next_check_at"],
        error=watch["check_error"],
        error_since=watch["check_error_since"],
        failures=int(watch["check_failures"]),
    )


def waiting_for_outside(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """The waiting watches whose condition is of the world outside, oldest first."""

    found = ((watch, _kind(watch)) for watch in _waiting(conn))
    return [
        watch
        for watch, kind in found
        if kind is not None and kind.outside is not None and _unfulfilled(watch) is None
    ]


def waiting_for_scripts(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """The waiting watches a run of a script is to bring, oldest first."""

    return [
        watch
        for watch in _waiting(conn)
        if watch["condition"] == script_condition.NAME
        and watch["next_check_at"] is not None
        and _kind(watch) is not None
        and _unfulfilled(watch) is None
    ]


def note_check(conn: sqlite3.Connection, watch_id: str, checked: deferral.Checked) -> None:
    """Keep how a check of the watch's condition went."""

    conn.execute(
        "UPDATE work_item_watches SET seen = ?, checked_at = ?, next_check_at = ?,"
        " check_error = ?, check_error_since = ?, check_failures = ? WHERE watch_id = ?",
        (*dataclasses.astuple(checked), watch_id),
    )


def pending(conn: sqlite3.Connection) -> bool:
    """Whether the clock has brought anything: what the sweep asks without the write lock."""

    return bool(time_due(conn, 1) or left_on_closed(conn))


def _swept(conn: sqlite3.Connection, watch: sqlite3.Row, now: datetime) -> Due | Unread | None:
    kind = _kind(watch)
    if kind is None:
        return None
    came = _unfulfilled(watch)
    if came is None and kind.every is not None:
        return None
    if watch["check_failures"] and str(watch["next_check_at"]) > stamp(now):
        return None
    return came or _read(conn, watch, kind, now)


def signalled(conn: sqlite3.Connection, item: sqlite3.Row, name: str) -> list[sqlite3.Row]:
    """The waiting watches that wait for the signal `name` (`conditions.signal_name`) sent to
    `item`: those on it, and those it left with its work."""

    sent_to = str(item["work_item_id"])
    return [
        watch
        for watch in _waiting(conn)
        if _kind(watch) is not None
        and conditions.expects(
            str(watch["condition"]), params(watch), str(watch["work_item_id"]), name, sent_to
        )
    ]


def note_text(note: object) -> str | None:
    """A signal's note as kept: at most `NOTE_LIMIT` characters, or None."""

    if note is None:
        return None
    return model.text_field(note, "signal.note", limit=NOTE_LIMIT, required=False) or None


# -- ending a watch -------------------------------------------------------------------------


def end(
    conn: sqlite3.Connection,
    due: Due,
    *,
    author: str | None = AUTHOR,
    act: Callable[[], composed.Text | None] | None = None,
) -> int | None:
    """End the watch as `due` says, with its event on its item, in the call in progress;
    the event's id, or None when it had ended already.

    The row is ended first, by an UPDATE that requires it to be waiting, so a second
    pass or write finds it ended and does nothing. `act` then does what the watch was set
    to do, and what it says joins the outcome the event records, in its English and as
    the outcome's `did`.
    """

    watch = due.watch
    at = stamp(_now())
    call = calls.call_id(conn, str(watch["work_item_id"]))
    outcome = due.outcome
    ended = conn.execute(
        "UPDATE work_item_watches SET state = ?, ended_at = ?, ended_call = ?, outcome = ?,"
        " outcome_key = ?, outcome_values = ?, note = ? WHERE watch_id = ? AND state = 'waiting'",
        (
            due.state,
            at,
            call,
            outcome.text,
            outcome.key,
            model.dumps(dict(outcome.values)),
            due.note,
            str(watch["watch_id"]),
        ),
    )
    if ended.rowcount != 1:
        return None
    did = None if act is None else act()
    if did is not None:
        outcome = composed.acted(outcome, did)
        conn.execute(
            "UPDATE work_item_watches SET outcome = ?, outcome_values = ? WHERE watch_id = ?",
            (outcome.text, model.dumps(dict(outcome.values)), str(watch["watch_id"])),
        )
    detail = f"{watch['watch_id']} {outcome.text}"
    if due.note:
        detail += f"; {UNTRUSTED}: {due.note}"
    event = _event(conn, str(watch["work_item_id"]), ENDED_ACTIONS[due.state], detail, author)
    conn.execute(
        "UPDATE work_item_watches SET ended_event = ? WHERE watch_id = ?",
        (event, str(watch["watch_id"])),
    )
    return event


def _event(
    conn: sqlite3.Connection, work_item_id: str, action: str, detail: str, author: str | None
) -> int:
    cursor = conn.execute(
        "INSERT INTO work_item_events(work_item_id,action,detail,author,call_id) VALUES(?,?,?,?,?)",
        (
            work_item_id,
            model.event_action(action),
            detail[: model.EVENT_DETAIL_LIMIT],
            model.actor(author),
            calls.call_id(conn, work_item_id),
        ),
    )
    return int(cursor.lastrowid or 0)


# -- reading ------------------------------------------------------------------------------


def said(conn: sqlite3.Connection, watch: sqlite3.Row) -> str:
    """The condition and the action as a person reads them, in a line."""

    return f"{condition(conn, watch).text}: {action(watch)}"


def action(watch: sqlite3.Row) -> str:
    """What the watch does, as a caller names it; an action of another build by its own name."""

    return _NAMED.get(str(watch["action"]), str(watch["action"]))


def condition(conn: sqlite3.Connection, watch: sqlite3.Row) -> composed.Text:
    """The condition a watch waits for, in English and by its key (`composed.WATCHES`),
    read from its row as it stands now."""

    return conditions.said(conn, str(watch["condition"]), params(watch))


def awaited(conn: sqlite3.Connection, watch_ids: Iterable[str]) -> list[dict]:
    """The watches a task waits for itself (`work_waits`), as its record names them: what each
    waits for, in English and by its key, and until when."""

    found = []
    for watch_id in watch_ids:
        watch = row(conn, watch_id)
        waits_for = condition(conn, watch)
        found.append(
            {
                "watch_id": watch_id,
                "condition": waits_for.text,
                "condition_message": waits_for.message(),
                "expires_at": str(watch["expires_at"]),
            }
        )
    return found


def record(conn: sqlite3.Connection, watch: sqlite3.Row) -> dict:
    """One watch as a reader sees it."""

    waits_for = condition(conn, watch)
    shown: dict[str, object] = {
        "watch_id": str(watch["watch_id"]),
        "on": str(watch["condition"]),
        "condition": waits_for.text,
        "condition_message": waits_for.message(),
        "action": action(watch),
        "wakes": str(watch["wakes"]),
        "by": {"session_id": str(watch["session_id"]), "agent_id": watch["agent_id"]},
        "since": str(watch["since"]),
        "expires_at": str(watch["expires_at"]),
        "state": str(watch["state"]),
    }
    checks = conditions.checks(conn, str(watch["condition"]), params(watch), checked(watch))
    if watch["state"] == "waiting":
        shown["wake"] = wakes.of(
            conn, str(watch["session_id"]), str(watch["since"]), str(watch["expires_at"])
        )
    if watch["state"] == "waiting" and checks is not None:
        shown["checked"] = checks
    if watch["state"] != "waiting":
        shown["ended_at"] = watch["ended_at"]
        shown["outcome"] = watch["outcome"]
        shown["outcome_message"] = outcome_message(watch)
        if watch["note"]:
            shown["note"] = watch["note"]
    return shown


def outcome_message(watch: sqlite3.Row) -> dict[str, object] | None:
    """How the watch ended, by its key and values; None while it waits, and for one that
    ended before the store kept them, which is shown as its outcome's text."""

    if watch["outcome_key"] is None:
        return None
    return {"key": str(watch["outcome_key"]), "values": json.loads(str(watch["outcome_values"]))}


def history(conn: sqlite3.Connection, events: list[dict]) -> None:
    """Give each watch event of an item's history (`event.watch`) the words a person reads
    it in: the condition by its key and values, the action, how the watch ended and the
    note a signal carried. The event's line names the watch first, by its id; an event whose
    watch is gone, or a store with no table of them, gets nothing."""

    named = {
        str(event["detail"]).split(" ", 1)[0]
        for event in events
        if event["action"] in WATCH_EVENTS and event["detail"]
    }
    if not named:
        return
    try:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM work_item_watches"  # noqa: S608 - constant columns
            f" WHERE watch_id IN ({','.join('?' * len(named))})",
            sorted(named),
        ).fetchall()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return
    said = {
        str(watch["watch_id"]): {
            "condition": condition(conn, watch).message(),
            "action": action(watch),
            "outcome": outcome_message(watch),
            "note": watch["note"],
        }
        for watch in rows
    }
    for event in events:
        if event["action"] in WATCH_EVENTS and event["detail"]:
            found = said.get(str(event["detail"]).split(" ", 1)[0])
            if found is not None:
                event["watch"] = found


def waiting(conn: sqlite3.Connection, work_item_id: str) -> list[dict]:
    """The item's waiting watches, oldest first; none in a store with no table of them.

    With them stand those whose script broke, until the time they were to wait runs out:
    nobody would look for a watch that only stopped in the history.
    """

    try:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM work_item_watches WHERE work_item_id = ?"  # noqa: S608 - constant columns
            " AND (state = 'waiting' OR (outcome_key = 'script_broken' AND expires_at > ?))"
            " ORDER BY since, rowid",
            (work_item_id, stamp(_now())),
        ).fetchall()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return []
    return [record(conn, watch) for watch in rows]
