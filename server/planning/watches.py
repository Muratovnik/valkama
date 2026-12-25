"""Watches: a rule an agent writes on a work item, which Valkama carries out once.

A watch says "when this happens, do that, but no later than then". One row of
`work_item_watches` holds it, on the item it stands on, from the call that set it to the
moment it ends. Nothing here moves an item or asks a question: the service does what a
watch does (`service.fire_watch`) and calls this module for the row and its event.

- **Conditions** (`CONDITIONS`): another item, or the item itself, reaching a state or a
  category (`state`); a question answered (`answer`); no event on an item, or a question
  unanswered, for a number of days (`silence`); a moment (`moment`), which may be the
  reset of a quota window read from the newest quota sample when the watch is written;
  a signal a process outside sends by name (`signal`); and a script the owner approved,
  which a process of its own runs until it exits 0 (`script`, `watch_scripts`).
- **When it is read.** A state and an answer are read in the write that makes them: the
  end of its outermost frame (`frame`, which `service.marking` opens) reads the
  `transitioned` and `request_answered` events the write left and fires what they
  brought (`event_due`). The clock is the sweep's (`time_due`): a moment come, a silence long
  enough, an expiry, and a condition that can no longer come. A signal fires in the write
  that sends it (`signalled`).
- **Once.** A watch ends by one UPDATE that requires it to be waiting, with its event in
  the same write (`end`): a second pass, or a second write, finds it ended.
- **Its outcome** is stored in English, which its event's line and an agent read, with the
  key and values it was composed from (`composed.OUTCOMES`) beside it, which the interface
  says in the reader's language; the history reads them from the row its event names
  (`history`).
- **Refused when written**: a condition that cannot come or has come already, a moment
  less than `LEAD` ahead or past the expiry, a malformed signal name, more than
  `MOST_PER_SESSION` waiting for one session or `MOST_PER_ITEM` on one item.
- **No loops.** The events a watch writes while firing are set aside (`quiet`), so its
  action fires no other watch.

This module sits below the read model and the service, as `deferral` does: it imports
neither.
"""

from __future__ import annotations

import contextlib
import contextvars
import json
import re
import sqlite3
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from .. import utc
from . import calls, composed, deferral, leases, model, states, watch_scripts
from .store import WATCH_ACTIONS, WATCH_CONDITIONS, WATCH_EVENTS, WATCH_WAKES

#: The tag a refusal of a watch carries.
TAG = "[watch]"
#: The tool Valkama's own call that fires, lapses or cancels a watch is recorded under.
TOOL = "watch"
#: Who that call names as its author.
AUTHOR = leases.EXPIRY_AUTHOR
CONDITIONS = WATCH_CONDITIONS
#: What a fired watch does, as a caller names it: `to_triage` is stored as `triage`,
#: the word every schema keeps for the category alone.
ACTIONS = ("wake", "to_triage", "ask")
_STORED = dict(zip(ACTIONS, WATCH_ACTIONS, strict=True))
#: The action that moves the item when it fires, as `Spec` and the store hold it.
TO_TRIAGE = _STORED["to_triage"]
_NAMED = {stored: named for named, stored in _STORED.items()}
WAKES = WATCH_WAKES
#: How long a watch waits unless told, and the longest it may wait.
DEFAULT_DAYS = 7
MOST_DAYS = 30
#: The least time a moment lies ahead when the watch is written.
LEAD = timedelta(minutes=1)
#: The most watches waiting for one session and on one item.
MOST_PER_SESSION = 10
MOST_PER_ITEM = 20
#: The longest silence a watch waits for, in days.
MOST_QUIET_DAYS = MOST_DAYS
#: A signal's name, and the longest note it carries.
SIGNAL_LIMIT = 40
SIGNAL_NAME = re.compile(rf"^[a-z0-9-]{{1,{SIGNAL_LIMIT}}}$")
#: The longest text a watch takes for a name: an item, a state, a question, a moment, an id.
TEXT_LIMIT = 64
NOTE_LIMIT = 500
#: The quota windows whose reset a moment may be read from.
QUOTA_WINDOWS = ("five_hour", "week")
#: How the end of a watch reads, by its state: the event it writes.
ENDED_ACTIONS = {"fired": "watch_fired", "expired": "watch_expired", "cancelled": "watch_cancelled"}
#: The outcome of a watch whose time ran out before its condition came.
EXPIRED = "the time ran out; the condition did not come"
#: What a note is shown under: text a process wrote, never an instruction.
UNTRUSTED = "note (untrusted text)"
#: The fields of the group `watch`, and those of `watch_cancel` and `signal`.
WATCH_FIELDS = frozenset(
    {"on", "item", "state", "question", "quiet_days", "at", "quota", "signal"}
    | {"action", "wakes", "expires_days"}
    | watch_scripts.FIELDS
)
CANCEL_FIELDS = frozenset({"watch_id"})
SIGNAL_FIELDS = frozenset({"name", "note"})
#: Which fields each condition takes beside `on`; the shared ones go with every one.
_TAKES = {
    "state": frozenset({"item", "state"}),
    "answer": frozenset({"question"}),
    "silence": frozenset({"item", "question", "quiet_days"}),
    "moment": frozenset({"at", "quota"}),
    "signal": frozenset({"signal"}),
    "script": watch_scripts.FIELDS,
}
_SHARED = frozenset({"on", "action", "wakes", "expires_days"})
#: The categories a state condition may name instead of a state's key; `started` is
#: another name for `active`.
_CATEGORIES = frozenset(model.PUBLIC_CATEGORIES)
_ALIASES = {"started": "active"}

_COLUMNS = (
    "watch_id, work_item_id, condition, target_item_id, target_state, request_id, quiet_days,"
    " at, at_source, signal, script_hash, action, wakes, session_id, agent_id, set_call, since, expires_at,"
    " state, ended_at, ended_call, ended_event, outcome, note, outcome_key, outcome_values"
)


class WatchRefusedError(model.PlanningError):
    """A watch, its cancel or a signal refused, with its own code and status.

    `watch_impossible` (a condition that cannot come or has come already),
    `watch_session_limit` and `watch_item_limit` (too many waiting), `watch_needs_session`
    (no session to wake), `watch_not_found`, `watch_not_yours` and `signal_unexpected` (no
    waiting watch expects the signal).
    """

    def __init__(self, code: str, status: int, message: str) -> None:
        super().__init__(f"{TAG} {message}")
        self.code = code
        self.status = status


def _impossible(message: str) -> WatchRefusedError:
    return WatchRefusedError("watch_impossible", 400, message)


@dataclass(frozen=True)
class Spec:
    """A watch as written, checked: its condition, what it does and until when."""

    condition: str
    action: str
    wakes: str
    expires_at: str
    target_item_id: str | None = None
    target_state: str | None = None
    request_id: str | None = None
    quiet_days: int | None = None
    at: str | None = None
    at_source: str | None = None
    signal: str | None = None
    script: watch_scripts.Script | None = None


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


def _text(entry: Mapping[str, object], name: str, limit: int = TEXT_LIMIT) -> str:
    return model.text_field(entry.get(name), f"watch.{name}", limit=limit)


def _int(entry: Mapping[str, object], name: str, low: int, high: int, default: int) -> int:
    value = entry.get(name, default)
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise model.PlanningError(f"{TAG} {name} is a whole number from {low} to {high}")
    return value


def parse(entry: Mapping[str, object]) -> dict[str, object]:
    """The fields of a `watch` group, each condition with only the fields it takes."""

    condition = model.enum_field(entry.get("on"), frozenset(CONDITIONS), "watch.on")
    extra = sorted(set(entry) - _SHARED - _TAKES[condition])
    if extra:
        raise model.PlanningError(
            f"{TAG} a {condition} watch takes {', '.join(sorted(_TAKES[condition]))};"
            f" not {', '.join(extra)}"
        )
    return dict(entry)


def check(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    entry: Mapping[str, object],
    *,
    resolve_item: Callable[[object], sqlite3.Row],
    resolve_request: Callable[[object], sqlite3.Row],
    fix_script: Callable[[Sequence[str], str], watch_scripts.Text],
) -> Spec:
    """The watch `entry` names on `item`, checked as it would be written now.

    `resolve_item` and `resolve_request` find the item and the question a caller names,
    as the service reads them, and refuse what is not there; `fix_script` reads the text of
    a script from the disk, in the projects of the item.
    """

    entry = parse(entry)
    now = _now()
    condition = str(entry["on"])
    named = model.enum_field(entry.get("action", "wake"), frozenset(ACTIONS), "watch.action")
    action = _STORED[named]
    wakes = model.enum_field(entry.get("wakes", "all"), frozenset(WAKES), "watch.wakes")
    days = _int(entry, "expires_days", 1, MOST_DAYS, DEFAULT_DAYS)
    expires = now + timedelta(days=days)
    if _closed(conn, str(item["state_id"])):
        raise _impossible(f"{_reference(conn, item)} is closed: set a watch on an open item")
    values: dict[str, object] = {}
    if condition == "state":
        target = resolve_item(_text(entry, "item"))
        awaited = _text(entry, "state")
        values.update(_state(conn, target, _ALIASES.get(awaited, awaited)))
    elif condition == "answer":
        request = resolve_request(_text(entry, "question"))
        values["request_id"] = _pending(request)
    elif condition == "silence":
        quiet = _int(entry, "quiet_days", 1, MOST_QUIET_DAYS, 0)
        if quiet >= days:
            raise _impossible(
                f"a silence of {quiet} days comes after the watch expires in {days}:"
                " set expires_days longer"
            )
        values["quiet_days"] = quiet
        if "question" in entry:
            if "item" in entry:
                raise model.PlanningError(f"{TAG} a silence is on an item or a question, not both")
            request = resolve_request(_text(entry, "question"))
            values["request_id"] = _pending(request)
        else:
            target = resolve_item(entry["item"]) if "item" in entry else item
            values["target_item_id"] = str(target["work_item_id"])
    elif condition == "moment":
        values.update(_moment(conn, entry, now, expires))
    elif condition == "script":
        argv, cwd, every, timeout = watch_scripts.parse(entry)
        values["script"] = watch_scripts.Script(fix_script(argv, cwd), every, timeout)
    else:
        values["signal"] = signal_name(entry.get("signal"), "watch.signal")
    return Spec(condition, action, wakes, stamp(expires), **values)  # type: ignore[arg-type]


def _state(conn: sqlite3.Connection, target: sqlite3.Row, awaited: str) -> dict[str, object]:
    """A state condition on `target`: open, and not standing where the watch waits for it."""

    named = _reference(conn, target)
    public = states.public_states(conn, str(target["workflow_id"]))

    def unknown() -> str:
        return (
            f"{TAG} {named} has no state named {awaited}: name a category"
            f" ({', '.join(model.PUBLIC_CATEGORIES)}) or a state of its workflow;"
            f" {states.listed(public)}"
        )

    model.refuse_retired("state", awaited, unknown)
    if awaited not in {str(state["key"]) for state in public} and awaited not in _CATEGORIES:
        raise model.PlanningError(unknown())
    if _closed(conn, str(target["state_id"])):
        raise _impossible(f"{named} is closed already: watch an open item")
    if _stands_in(conn, str(target["state_id"]), awaited):
        raise _impossible(f"{named} is in {awaited} already: the watch would fire at once")
    return {"target_item_id": str(target["work_item_id"]), "target_state": awaited}


def _stands_in(conn: sqlite3.Connection, state_id: str, awaited: str) -> bool:
    found = conn.execute(
        "SELECT key, category FROM workflow_states WHERE state_id = ?", (state_id,)
    ).fetchone()
    return found is not None and awaited in (str(found[0]), str(found[1]))


def _pending(request: sqlite3.Row) -> str:
    if str(request["status"]) != "pending":
        raise _impossible(
            f"the question {request['request_id']} is {request['status']} already:"
            " watch one still waiting for its answer"
        )
    return str(request["request_id"])


def _moment(
    conn: sqlite3.Connection, entry: Mapping[str, object], now: datetime, expires: datetime
) -> dict[str, object]:
    """A moment named, or the reset of a quota window as its newest sample says now."""

    if ("at" in entry) == ("quota" in entry):
        raise model.PlanningError(f"{TAG} a moment watch names at or quota, one of them")
    if "at" in entry:
        text = _text(entry, "at")
        try:
            at = deferral.moment(text, datetime.min.replace(tzinfo=UTC))
        except model.PlanningError as error:
            raise model.PlanningError(str(error).replace(f"[{deferral.TAG}]", TAG)) from error
        if at is None:
            raise model.PlanningError(
                f"{TAG} {text} is no moment: send a day YYYY-MM-DD or a time with its zone"
            )
        found, source = utc.parse(at), None
    else:
        window = model.enum_field(entry.get("quota"), frozenset(QUOTA_WINDOWS), "watch.quota")
        found, source = _quota_reset(conn, window), "quota"
    if found < now + LEAD:
        raise _impossible(
            f"{stamp(found)} is less than a minute ahead: the watch would fire at once"
        )
    if found > expires:
        raise _impossible(
            f"{stamp(found)} comes after the watch expires at {stamp(expires)}:"
            " set expires_days longer"
        )
    return {"at": stamp(found), "at_source": source}


def _quota_reset(conn: sqlite3.Connection, window: str) -> datetime:
    """When the quota window resets, as the newest sample of it with a reset says."""

    found = conn.execute(
        "SELECT resets_at FROM quota_samples WHERE kind = ? AND resets_at IS NOT NULL"
        " ORDER BY at DESC, id DESC LIMIT 1",
        (window,),
    ).fetchone()
    if found is None:
        raise _impossible(f"no quota sample says when the {window} window resets")
    moment = utc.parse(str(found[0])).astimezone(UTC)
    # A reset read to the millisecond comes no earlier than the second after it.
    if moment.microsecond:
        moment = moment.replace(microsecond=0) + timedelta(seconds=1)
    return moment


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
            f"{_reference(conn, item)} has {on_item} watches waiting, the most it may",
        )
    watch_id = model.new_id()
    since = stamp(_now())
    call = calls.call_id(conn, item_id)
    script = None if spec.script is None else watch_scripts.ensure(conn, spec.script.text)
    conn.execute(
        "INSERT INTO work_item_watches(watch_id, work_item_id, condition, target_item_id,"
        " target_state, request_id, quiet_days, at, at_source, signal, script_hash, action,"
        " wakes, session_id, agent_id, set_call, since, expires_at)"
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            watch_id,
            item_id,
            spec.condition,
            spec.target_item_id,
            spec.target_state,
            spec.request_id,
            spec.quiet_days,
            spec.at,
            spec.at_source,
            spec.signal,
            script,
            spec.action,
            spec.wakes,
            session,
            identity.agent_id,
            call,
            since,
            spec.expires_at,
        ),
    )
    if spec.script is not None:
        watch_scripts.put_run(conn, watch_id, spec.script, since)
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
    if str(found["work_item_id"]) != str(item["work_item_id"]):
        raise WatchRefusedError(
            "watch_not_found", 404, f"no watch {text} on {_reference(conn, item)}"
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


# -- what a write did ----------------------------------------------------------------------


def _last_event(conn: sqlite3.Connection) -> int:
    return int(conn.execute("SELECT COALESCE(MAX(id), 0) FROM work_item_events").fetchone()[0])


@contextlib.contextmanager
def frame(conn: sqlite3.Connection) -> Iterator[Write | None]:
    """The outermost write the watches read the events of; None inside one already open.

    A write's moves and answers are its `transitioned` and `request_answered` events,
    whatever path wrote them, so no writer has to tell the watches anything.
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


def fired(key: str, text: str, **values: object) -> composed.Text:
    """The outcome of a watch that fired, before its action did anything (`did` null)."""

    return composed.outcome(key, text, did=None, **values)


def _ran_out() -> composed.Text:
    return composed.outcome("ran_out", EXPIRED)


def _deleted() -> composed.Text:
    return composed.outcome("deleted", "the item it waited on was deleted")


def _answered() -> composed.Text:
    return fired("answered", "the question was answered")


def script_broken(watch: sqlite3.Row, run: watch_scripts.Run, errors: int) -> Due:
    """The end of a watch whose script went wrong too often, or can no longer be asked about."""

    times = "" if errors == 1 else f" {errors} times in a row"
    said = composed.outcome(
        "script_broken",
        f"the script broke{times}: {run.said()}",
        failure=run.failure or "exit",
        code=run.code,
        errors=errors,
    )
    return Due(watch, "expired", said, run.output[-NOTE_LIMIT:] or None)


def cancelled(by: str) -> composed.Text:
    """A cancel, by the `owner` or by the `session` that set the watch."""

    said = "the owner" if by == "owner" else "the session that set it"
    return composed.outcome("cancelled", f"cancelled by {said}", by=by)


def event_due(conn: sqlite3.Connection, write: Write) -> list[Due]:
    """The watches a write's moves and answers brought: each fires, or, its target closed
    in another state, ends as one whose condition will not come."""

    if not conn.execute(
        "SELECT 1 FROM work_item_watches WHERE state = 'waiting'"
        " AND condition IN ('state', 'answer') LIMIT 1"
    ).fetchone():
        return []
    moved: dict[str, None] = {}
    answered: dict[str, None] = {}
    for event_id, item, action, detail in conn.execute(
        "SELECT id, work_item_id, action, detail FROM work_item_events WHERE id > ?"
        " AND action IN ('transitioned', 'request_answered') ORDER BY id",
        (write.before,),
    ):
        if any(low < event_id <= high for low, high in write.quiet):
            continue
        if action == "transitioned":
            moved.setdefault(str(item), None)
        else:
            answered.setdefault(str(detail), None)
    found: list[Due] = []
    if moved:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM work_item_watches WHERE state = 'waiting'"  # noqa: S608 - constant columns
            " AND condition = 'state' AND target_item_id IN"
            f" ({','.join('?' * len(moved))}) ORDER BY since, rowid",
            list(moved),
        ).fetchall()
        for watch in rows:
            due = _state_due(conn, watch)
            if due is not None:
                found.append(due)
    if answered:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM work_item_watches WHERE state = 'waiting'"  # noqa: S608 - constant columns
            " AND condition = 'answer' AND request_id IN"
            f" ({','.join('?' * len(answered))}) ORDER BY since, rowid",
            list(answered),
        ).fetchall()
        found += [Due(watch, "fired", _answered()) for watch in rows]
    return found


def _state_due(conn: sqlite3.Connection, watch: sqlite3.Row) -> Due | None:
    """A state watch whose target moved: fired when it stands where the watch waits for
    it, ended when it closed elsewhere, None when it is still on its way."""

    stands = conn.execute(
        "SELECT s.key, s.category, s.is_terminal FROM work_items i"
        " JOIN workflow_states s ON s.state_id = i.state_id WHERE i.work_item_id = ?",
        (str(watch["target_item_id"]),),
    ).fetchone()
    if stands is None:
        return Due(watch, "expired", _deleted())
    target = deferral.reference(conn, str(watch["target_item_id"]))
    awaited = str(watch["target_state"])
    if awaited in (str(stands[0]), str(stands[1])):
        came = fired("came", f"{target} came to {awaited}", reference=target, state=awaited)
        return Due(watch, "fired", came)
    if stands[2]:
        closed = str(stands[0])
        return Due(
            watch,
            "expired",
            composed.outcome(
                "closed",
                f"{target} closed in {closed}; {awaited} will not come",
                reference=target,
                closed=closed,
                state=awaited,
            ),
        )
    return None


#: The waiting watches the clock decides on, oldest first: a moment come, an expiry, a
#: silence long enough, a target or a question gone or no longer able to bring it.
_TIMED = (
    f"SELECT {_COLUMNS} FROM work_item_watches WHERE state = 'waiting' AND ("  # noqa: S608 - constant columns
    " expires_at <= ?1 OR (condition = 'moment' AND at <= ?1) OR condition = 'silence'"
    " OR (condition = 'state' AND NOT EXISTS (SELECT 1 FROM work_items i"
    "  WHERE i.work_item_id = target_item_id))"
    " OR (condition = 'answer' AND NOT EXISTS (SELECT 1 FROM work_item_requests r"
    "  WHERE r.request_id = work_item_watches.request_id AND r.status = 'pending')))"
    " ORDER BY since, rowid"
)
_LAST_ON_ITEM = (
    "SELECT MAX(at) FROM (SELECT MAX(created_at) AS at FROM work_item_events"
    " WHERE work_item_id = ?1 UNION ALL SELECT MAX(created_at) FROM work_item_comments"
    " WHERE work_item_id = ?1)"
)


def time_due(conn: sqlite3.Connection, limit: int) -> list[Due]:
    """What the clock brought, at most `limit`: a moment come, a silence of the days it
    waits, a condition that can no longer come, and an expiry, in that order of weight."""

    now = _now()
    at = stamp(now)
    found: list[Due] = []
    for watch in conn.execute(_TIMED, (at,)).fetchall():
        if len(found) >= limit:
            break
        due = _timed(conn, watch, now)
        if due is None and str(watch["expires_at"]) <= at:
            due = Due(watch, "expired", _ran_out())
        if due is not None:
            found.append(due)
    return found


def pending(conn: sqlite3.Connection) -> bool:
    """Whether the clock has brought anything: what the sweep asks without the write lock."""

    return bool(time_due(conn, 1))


def _timed(conn: sqlite3.Connection, watch: sqlite3.Row, now: datetime) -> Due | None:
    condition = str(watch["condition"])
    at = stamp(now)
    if condition == "moment":
        if str(watch["at"]) <= at:
            moment = str(watch["at"])
            quota = watch["at_source"] == "quota"
            came = "the quota window reset" if quota else "the moment came"
            said = fired("moment", f"{came}: {deferral.said(moment)}", at=moment, quota=quota)
            return Due(watch, "fired", said)
        return None
    if condition == "state":
        return Due(watch, "expired", _deleted())
    if condition == "answer":
        return _unanswerable(conn, watch)
    if condition != "silence":
        return None
    days = int(watch["quiet_days"])
    if watch["request_id"] is not None:
        request = conn.execute(
            "SELECT status FROM work_item_requests WHERE request_id = ?",
            (str(watch["request_id"]),),
        ).fetchone()
        if request is None or request[0] != "pending":
            gone = "the question is no longer waiting; no silence comes"
            return Due(watch, "expired", composed.outcome("not_waiting", gone))
        start = str(watch["since"])
    else:
        exists = conn.execute(
            "SELECT 1 FROM work_items WHERE work_item_id = ?", (str(watch["target_item_id"]),)
        ).fetchone()
        if exists is None:
            return Due(watch, "expired", _deleted())
        last = conn.execute(_LAST_ON_ITEM, (str(watch["target_item_id"]),)).fetchone()[0]
        start = max(str(watch["since"]), str(last or ""))
    began = utc.parse(start[:19] + "Z")
    if began + timedelta(days=days) <= now:
        asked = None if watch["request_id"] is None else str(watch["request_id"])
        what = "the item" if asked is None else "the question"
        said = fired(
            "silent", f"{what} stood {days} days with nothing new", question=asked, days=days
        )
        return Due(watch, "fired", said)
    return None


def _unanswerable(conn: sqlite3.Connection, watch: sqlite3.Row) -> Due:
    found = conn.execute(
        "SELECT status FROM work_item_requests WHERE request_id = ?", (str(watch["request_id"]),)
    ).fetchone()
    if found is not None and found[0] == "answered":
        # Answered by a path that noted nothing: it came all the same.
        return Due(watch, "fired", _answered())
    status = "deleted" if found is None else str(found[0])
    said = composed.outcome(
        "unanswerable", f"the question was {status}; no answer comes", status=status
    )
    return Due(watch, "expired", said)


def signal_name(value: object, field: str) -> str:
    """A signal's name as a watch waits for it and a signal sends it, or refused."""

    name = model.text_field(value, field, limit=SIGNAL_LIMIT)
    if SIGNAL_NAME.match(name) is None:
        raise model.PlanningError(
            f"{TAG} a signal's name is 1 to {SIGNAL_LIMIT} lowercase letters, digits and hyphens"
        )
    return name


def signalled(conn: sqlite3.Connection, item: sqlite3.Row, name: str) -> list[sqlite3.Row]:
    """The waiting watches on `item` that wait for the signal `name` (`signal_name`);
    refused when none."""

    rows: list[sqlite3.Row] = conn.execute(
        f"SELECT {_COLUMNS} FROM work_item_watches WHERE work_item_id = ?"  # noqa: S608 - constant columns
        " AND state = 'waiting' AND condition = 'signal' AND signal = ? ORDER BY since, rowid",
        (str(item["work_item_id"]), name),
    ).fetchall()
    if not rows:
        raise WatchRefusedError(
            "signal_unexpected",
            409,
            f"no watch on {_reference(conn, item)} waits for the signal {name}",
        )
    return rows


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
    pass or write finds it ended and does nothing. `act` then does what a fired watch
    does, and what it says joins the outcome the event records, in its English and as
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
    if watch["script_hash"] is not None:
        watch_scripts.released(conn, str(watch["script_hash"]))
    did = None if act is None else act()
    if did is not None:
        outcome = composed.outcome(
            outcome.key, f"{outcome.text}; {did.text}", **{**outcome.values, "did": did.message()}
        )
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

    return f"{condition(conn, watch).text}: {_NAMED[str(watch['action'])]}"


def condition(conn: sqlite3.Connection, watch: sqlite3.Row) -> composed.Text:
    """The condition a watch waits for, in English and by its key (`composed.WATCHES`),
    read from its row as it stands now."""

    on = str(watch["condition"])
    if on == "state":
        target = _target(conn, watch)
        named = "a deleted item" if target is None else target
        state = str(watch["target_state"])
        return composed.watch(on, f"when {named} comes to {state}", reference=target, state=state)
    if on == "answer":
        question = str(watch["request_id"])
        return composed.watch(on, f"when the question {question} is answered", question=question)
    if on == "silence":
        days = int(watch["quiet_days"])
        asked = None if watch["request_id"] is None else str(watch["request_id"])
        target = None if asked is not None else _target(conn, watch)
        if asked is not None:
            named = f"the question {asked}"
        else:
            named = "a deleted item" if target is None else target
        return composed.watch(
            on,
            f"when {named} stands {days} days with nothing new",
            reference=target,
            question=asked,
            days=days,
        )
    if on == "moment":
        at = str(watch["at"])
        quota = watch["at_source"] == "quota"
        source = " (the quota window's reset)" if quota else ""
        return composed.watch(on, f"at {deferral.said(at)}{source}", at=at, quota=quota)
    if on == "script":
        named = watch_scripts.command(watch_scripts.text_of(conn, str(watch["script_hash"])))
        every = watch_scripts.every(conn, str(watch["watch_id"]))
        return composed.watch(
            on, f"when `{named}` exits 0, run every {every} min", command=named, every=every
        )
    signal = str(watch["signal"])
    return composed.watch(on, f"on the signal {signal}", signal=signal)


def _target(conn: sqlite3.Connection, watch: sqlite3.Row) -> str | None:
    """The reference of the item the watch waits on, or None once it was deleted."""

    found = conn.execute(
        "SELECT 1 FROM work_items WHERE work_item_id = ?", (str(watch["target_item_id"]),)
    ).fetchone()
    return None if found is None else deferral.reference(conn, str(watch["target_item_id"]))


def record(conn: sqlite3.Connection, watch: sqlite3.Row) -> dict:
    """One watch as a reader sees it."""

    waits_for = condition(conn, watch)
    shown: dict[str, object] = {
        "watch_id": str(watch["watch_id"]),
        "on": str(watch["condition"]),
        "condition": waits_for.text,
        "condition_message": waits_for.message(),
        "action": _NAMED[str(watch["action"])],
        "wakes": str(watch["wakes"]),
        "by": {"session_id": str(watch["session_id"]), "agent_id": watch["agent_id"]},
        "since": str(watch["since"]),
        "expires_at": str(watch["expires_at"]),
        "state": str(watch["state"]),
    }
    if watch["script_hash"] is not None:
        shown["run"] = watch_scripts.record(conn, watch)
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
            "action": _NAMED[str(watch["action"])],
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


def _closed(conn: sqlite3.Connection, state_id: str) -> bool:
    found = conn.execute(
        "SELECT is_terminal FROM workflow_states WHERE state_id = ?", (state_id,)
    ).fetchone()
    return found is not None and bool(found[0])


def _reference(conn: sqlite3.Connection, item: sqlite3.Row) -> str:
    return deferral.reference(conn, str(item["work_item_id"]))
