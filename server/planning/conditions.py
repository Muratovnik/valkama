"""The kinds of condition work waits on: one registry, which every carrier reads.

A condition is a kind and its parameters. The row that waits on it keeps the kind's name
and the parameters as JSON (`work_item_watches`, `work_item_deferrals`), and the store
lists neither, so a new kind is one entry of `KINDS` with its test: no table changes, no
stored row changes its meaning and the store's schema is not raised.

- **A kind** (`Kind`) says how its parameters are read from a call (`parse`), what it finds
  now (`read`), how a person reads it (`said`), how often it is checked (`every`) and which
  carriers take it: a watch, which wakes a session, and a put-off, which brings work back.
- **How it may come** (`comes`) is said by every kind, with no default: from outside and
  soon, only by the other sessions or a person, or from outside at a far or unknown time
  (`condition_kind`). A session that waits for the first is still at work, though its turn
  is over; a kind that said nothing would let it be taken for finished and cut off.
- **What a read finds** (`Answer`) is one of four: it came, not yet, it will never come, or
  it could not be read. The last two are never taken for "not yet".
- **The world outside** (`Kind.outside`) is read by `condition_checks` alone, and once as the
  condition is set, before the call's write begins (`ahead`): the write takes what that read
  found (`first_look`) and refuses a condition that came, never will or could not be read.
- **When it is read.** A kind with `brought_by` is read in the write whose event may bring
  it, and one with no `every` by every pass of the sweep as well: a read asks how things
  stand now, so what came by a path that wrote no such event is found all the same. A kind
  with `every` is read outside every transaction, by a process that keeps to that interval,
  and by nothing here.
- **Refused as it is set**: one that came already, and one that cannot come, with what to wait
  for instead. None is taken that would only ever run out of time.
- **An unknown kind**, which another build wrote, is shown by its name (`said`) and never
  read: `known` answers None for it.

The terms are `condition_kind`'s, which a kind with a module of its own takes them from. This
module sits below the carriers and the service and imports none of them; `deferral` gives the
words of a moment and of a reference.
"""

from __future__ import annotations

import contextlib
import contextvars
import re
import sqlite3
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Protocol

from .. import utc
from . import (
    calls,
    composed,
    condition_state,
    deferral,
    github_condition,
    item_silence,
    item_tree,
    leases,
    model,
    other_sessions,
    package_condition,
    page_condition,
    script_condition,
    states,
    watch_scripts,
)
from .condition_kind import (
    BY_OTHERS,
    CAME,
    DEFER,
    NEVER,
    NOT_YET,
    SOON,
    TAG,
    TEXT_LIMIT,
    UNREAD,
    UNREADABLE,
    WAITS,
    WATCH,
    Answer,
    Asked,
    Brought,
    Kind,
    Params,
    Usage,
    Wait,
    WatchRefusedError,
    came,
    impossible,
    nearness,
    never,
    text,
    whole,
)

__all__ = [
    "CAME",
    "DEFER",
    "KINDS",
    "NEVER",
    "NOT_YET",
    "SOON",
    "TAG",
    "TEXT_LIMIT",
    "UNREAD",
    "UNREADABLE",
    "WAITS",
    "WATCH",
    "Answer",
    "Asked",
    "Kind",
    "Params",
    "Stated",
    "Wait",
    "WatchRefusedError",
    "ahead",
    "came",
    "checks",
    "closed",
    "fields",
    "first_look",
    "forms",
    "impossible",
    "known",
    "named",
    "names",
    "never",
    "reference",
    "said",
    "set_now",
    "signal_name",
    "stands_for",
    "text",
    "whole",
]

#: The least time a moment lies ahead when it is set.
LEAD = timedelta(minutes=1)
#: The longest silence a condition waits for, in days.
MOST_QUIET_DAYS = 30
#: A signal's name.
SIGNAL_LIMIT = 40
SIGNAL_NAME = re.compile(rf"^[a-z0-9-]{{1,{SIGNAL_LIMIT}}}$")
#: The quota windows whose reset a moment may be read from.
QUOTA_WINDOWS = ("five_hour", "week")


class QuotaReset(Protocol):
    """When a window of the account a session works under resets, and that account by name."""

    @property
    def account(self) -> str: ...

    @property
    def at(self) -> str: ...


#: What reads it for a session and a window at a moment, or says why it is not known
#: (`quota.resets.of_session`, which a surface puts here: Planning imports no quota). Read
#: through this module, so that a replaced one reaches every reader.
QUOTA_RESET: Callable[[sqlite3.Connection, str, str, datetime], QuotaReset | str] | None = None
#: The most sessions of one list an outcome names; it counts them all.
_MOST_SESSIONS = 10
#: The most things one session waits for that an outcome names.
_MOST_WAITS = 3
#: The categories a state condition may name instead of a state's key; `started` is
#: another name for `active`.
_CATEGORIES = frozenset(model.PUBLIC_CATEGORIES)
_ALIASES = {"started": "active"}
#: The kind a process of outside brings by a signal.
SIGNAL = "signal"
#: What a goal or stage is waited for by: `ready` is its acceptance, after which it stands
#: open, and `awaiting_confirmation` the close of the last work under it. Of the categories
#: it comes to these alone: held work stands in the others.
OPENED = "ready"
AWAITING = "awaiting_confirmation"
_OF_A_GOAL = frozenset({"triage", "deferred", OPENED, "completed", "cancelled"})


def _soon(_conn: sqlite3.Connection, _wait: Wait, _now: datetime) -> str:
    return SOON


def _by_others(_conn: sqlite3.Connection, _wait: Wait, _now: datetime) -> str:
    return BY_OTHERS


def closed(conn: sqlite3.Connection, state_id: str) -> bool:
    found = conn.execute(
        "SELECT is_terminal FROM workflow_states WHERE state_id = ?", (state_id,)
    ).fetchone()
    return found is not None and bool(found[0])


def reference(conn: sqlite3.Connection, item: sqlite3.Row) -> str:
    return deferral.reference(conn, str(item["work_item_id"]))


def _reference_or_none(conn: sqlite3.Connection, identity: object) -> str | None:
    """The reference of an item a condition names, or None once it was deleted."""

    found = conn.execute(
        "SELECT 1 FROM work_items WHERE work_item_id = ?", (str(identity),)
    ).fetchone()
    return None if found is None else deferral.reference(conn, str(identity))


def _deleted() -> Answer:
    return never("deleted", "the item it waited on was deleted")


def _pending(request: sqlite3.Row) -> str:
    if str(request["status"]) != "pending":
        raise impossible(
            f"the question {request['request_id']} is {request['status']} already:"
            " watch one still waiting for its answer"
        )
    return str(request["request_id"])


# -- state: an item reaches a state or a category ----------------------------------------------


def _parse_state(asked: Asked, entry: Mapping[str, object]) -> dict[str, object]:
    """An open item, not standing where the condition waits for it, that may come there."""

    conn = asked.conn
    target = asked.resolve_item(text(entry, "item"))
    awaited = text(entry, "state")
    awaited = _ALIASES.get(awaited, awaited)
    named = reference(conn, target)
    public = states.public_states(conn, str(target["workflow_id"]))

    def unknown() -> str:
        return (
            f"{TAG} {named} has no state named {awaited}: name a category"
            f" ({', '.join(model.PUBLIC_CATEGORIES)}), {AWAITING} for a goal or stage, or a"
            f" state of its workflow; {states.listed(public)}"
        )

    model.refuse_retired("state", awaited, unknown)
    keys = {str(state["key"]) for state in public}
    if awaited not in keys and awaited not in _CATEGORIES and awaited != AWAITING:
        raise model.PlanningError(unknown())
    if closed(conn, str(target["state_id"])):
        raise impossible(f"{named} is closed already: watch an open item")
    stands = _stands(conn, str(target["work_item_id"]))
    assert stands is not None  # noqa: S101 - the item was read above
    if awaited in stands.names:
        raise impossible(
            f"{named} is in {awaited} already, so the watch would fire at once: act on it now,"
            " or wait for a state it has yet to come to"
        )
    unreachable = _unreachable(conn, stands, awaited)
    if unreachable is not None:
        raise impossible(f"{named} {unreachable}")
    return {"item": str(target["work_item_id"]), "state": awaited}


@dataclass(frozen=True)
class _Stands:
    """Where an item stands: the names a condition may give it there, its state and whether
    that ends it, and what it is."""

    names: frozenset[str]
    state_id: str
    key: str
    closed: bool
    container: bool


def _stands(conn: sqlite3.Connection, identity: str) -> _Stands | None:
    found = conn.execute(
        "SELECT s.key, s.category, s.is_terminal, i.kind, s.state_id FROM work_items i"
        " JOIN workflow_states s ON s.state_id = i.state_id WHERE i.work_item_id = ?",
        (identity,),
    ).fetchone()
    if found is None:
        return None
    names = {str(found[0]), str(found[1])}
    if found[1] == model.SERVICE_CATEGORY:
        derived = item_tree.below(conn, [identity]).container_state(identity)
        names = {OPENED, AWAITING} if derived == AWAITING else {OPENED}
        # Accepting it is a move to any `ready` state, whichever the workflow names so.
        names |= {str(one["key"]) for one in _of_category(conn, str(found[4]), OPENED)}
    container = found[3] == model.CONTAINER_KIND
    return _Stands(frozenset(names), str(found[4]), str(found[0]), bool(found[2]), container)


def _of_category(conn: sqlite3.Connection, state_id: str, category: str) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT s.key FROM workflow_states s WHERE s.category = ? AND s.workflow_id ="
        " (SELECT workflow_id FROM workflow_states WHERE state_id = ?)",
        (category, state_id),
    ).fetchall()


#: Every state the workflow lets an item come to from one, through any others.
_REACHED = (
    "WITH RECURSIVE reached(id) AS (SELECT to_state_id FROM workflow_transitions"
    " WHERE from_state_id = ? UNION SELECT t.to_state_id FROM workflow_transitions t"
    " JOIN reached r ON r.id = t.from_state_id)"
    " SELECT s.key, s.category FROM reached r JOIN workflow_states s ON s.state_id = r.id"
)


def _unreachable(conn: sqlite3.Connection, stands: _Stands, awaited: str) -> str | None:
    """Why an item standing there never comes to the state, with what to wait for instead, as
    words that follow its reference; None where it may come."""

    reached = conn.execute(_REACHED, (stands.state_id,)).fetchall()
    may = {str(one["category"]) for one in reached if awaited in (one["key"], one["category"])}
    if stands.container:
        if awaited == AWAITING or may & _OF_A_GOAL:
            return None
        return (
            f"is a goal or stage and never comes to {awaited}: wait for {OPENED} (accepted and"
            f" open), {AWAITING} (all work under it is closed), completed, cancelled, deferred"
            " or triage, or watch a task under it"
        )
    if awaited == AWAITING:
        return (
            f"is a task, and only a goal or stage comes to {AWAITING}: wait for review or completed"
        )
    if may:
        return None
    categories = {str(one["category"]) for one in reached}
    named = ", ".join(one for one in model.PUBLIC_CATEGORIES if one in categories)
    return f"cannot come to {awaited} by its workflow: wait for one it can come to ({named})"


def stands_for(conn: sqlite3.Connection, item_id: str, awaited: str) -> bool:
    """Whether the item stands in `awaited`, or may come there."""

    stands = _stands(conn, item_id)
    return stands is not None and (
        awaited in stands.names or _unreachable(conn, stands, awaited) is None
    )


def _read_state(conn: sqlite3.Connection, wait: Wait, _now: datetime) -> Answer:
    stands = _stands(conn, str(wait.params["item"]))
    if stands is None:
        return _deleted()
    target = deferral.reference(conn, str(wait.params["item"]))
    awaited = str(wait.params["state"])
    if awaited in stands.names:
        return came("came", f"{target} came to {awaited}", reference=target, state=awaited)
    if stands.closed:
        ended = stands.key
        return never(
            "closed",
            f"{target} closed in {ended}; {awaited} will not come",
            reference=target,
            closed=ended,
            state=awaited,
        )
    # It may have been converted since the condition was set.
    unreachable = _unreachable(conn, stands, awaited)
    if unreachable is not None:
        return never(
            "cannot_come",
            f"{target} {unreachable}",
            reference=target,
            state=awaited,
            goal=stands.container,
        )
    return WAITS


def _said_state(conn: sqlite3.Connection, params: Params) -> composed.Text:
    target = _reference_or_none(conn, params["item"])
    named = "a deleted item" if target is None else target
    state = str(params["state"])
    return composed.watch("state", f"when {named} comes to {state}", reference=target, state=state)


# -- answer: a question is answered ----------------------------------------------------------


def _parse_answer(asked: Asked, entry: Mapping[str, object]) -> dict[str, object]:
    return {"question": _pending(asked.resolve_request(text(entry, "question")))}


def _status(conn: sqlite3.Connection, request_id: object) -> str:
    found = conn.execute(
        "SELECT status FROM work_item_requests WHERE request_id = ?", (str(request_id),)
    ).fetchone()
    return "deleted" if found is None else str(found[0])


def _read_answer(conn: sqlite3.Connection, wait: Wait, _now: datetime) -> Answer:
    status = _status(conn, wait.params["question"])
    if status == "pending":
        return WAITS
    if status == "answered":
        return came("answered", "the question was answered")
    return never("unanswerable", f"the question was {status}; no answer comes", status=status)


def _said_answer(_conn: sqlite3.Connection, params: Params) -> composed.Text:
    question = str(params["question"])
    return composed.watch("answer", f"when the question {question} is answered", question=question)


# -- silence: nothing new on an item, or a question unanswered ---------------------------------


def _parse_silence(asked: Asked, entry: Mapping[str, object]) -> dict[str, object]:
    quiet = whole(entry, "quiet_days", 1, MOST_QUIET_DAYS, 0)
    if quiet >= asked.days:
        raise impossible(
            f"a silence of {quiet} days comes after the watch expires in {asked.days}:"
            " set expires_days longer"
        )
    if "question" in entry:
        if "item" in entry:
            raise model.PlanningError(f"{TAG} a silence is on an item or a question, not both")
        request = asked.resolve_request(text(entry, "question"))
        return {"question": _pending(request), "quiet_days": quiet}
    target = asked.resolve_item(entry["item"]) if "item" in entry else asked.item
    return {"item": str(target["work_item_id"]), "quiet_days": quiet}


def _read_silence(conn: sqlite3.Connection, wait: Wait, now: datetime) -> Answer:
    days = int(str(wait.params["quiet_days"]))
    question = wait.params.get("question")
    if question is not None:
        if _status(conn, question) != "pending":
            return never("not_waiting", "the question is no longer waiting; no silence comes")
    elif _reference_or_none(conn, wait.params["item"]) is None:
        return _deleted()
    if _silent_at(conn, wait) > now:
        return WAITS
    what = "the item" if question is None else "the question"
    return came(
        "silent", f"{what} stood {days} days with nothing new", question=question, days=days
    )


def _silent_at(conn: sqlite3.Connection, wait: Wait) -> datetime:
    """When the silence will have lasted its days, if nothing new comes before."""

    start = wait.since
    if wait.params.get("question") is None:
        start = max(start, item_silence.last_act(conn, str(wait.params["item"])) or "")
    return utc.parse(start[:19] + "Z") + timedelta(days=int(str(wait.params["quiet_days"])))


def _silence_comes(conn: sqlite3.Connection, wait: Wait, now: datetime) -> str:
    """Silence comes by itself, as a moment does, while nobody does anything."""

    return nearness(_silent_at(conn, wait), now)


def _said_silence(conn: sqlite3.Connection, params: Params) -> composed.Text:
    days = int(str(params["quiet_days"]))
    question = params.get("question")
    target = None if question is not None else _reference_or_none(conn, params["item"])
    if question is not None:
        named = f"the question {question}"
    else:
        named = "a deleted item" if target is None else target
    return composed.watch(
        "silence",
        f"when {named} stands {days} days with nothing new",
        reference=target,
        question=question,
        days=days,
    )


# -- moment: a day or time, or a quota window's reset -------------------------------------------


def _parse_moment(asked: Asked, entry: Mapping[str, object]) -> dict[str, object]:
    """A moment named, or the reset of a quota window of the account the session works under,
    as its samples say now."""

    if ("at" in entry) == ("quota" in entry):
        raise model.PlanningError(f"{TAG} a moment watch names at or quota, one of them")
    if "at" in entry:
        named = text(entry, "at")
        try:
            at = deferral.moment(named, datetime.min.replace(tzinfo=UTC))
        except model.PlanningError as error:
            raise model.PlanningError(str(error).replace(f"[{deferral.TAG}]", TAG)) from error
        if at is None:
            raise model.PlanningError(
                f"{TAG} {named} is no moment: send a day YYYY-MM-DD or a time with its zone"
            )
        found = utc.parse(at)
        source: dict[str, object] = {}
    else:
        window = model.enum_field(entry.get("quota"), frozenset(QUOTA_WINDOWS), "watch.quota")
        found, account = _quota_reset(asked.conn, window, asked.now)
        source = {"source": "quota", "account": account}
    stamp = deferral.stamp(found)
    if found < asked.now + LEAD:
        raise impossible(f"{stamp} is less than a minute ahead: the watch would fire at once")
    if found > asked.expires:
        raise impossible(
            f"{stamp} comes after the watch expires at {deferral.stamp(asked.expires)}:"
            " set expires_days longer"
        )
    return {"at": stamp, **source}


def _quota_reset(conn: sqlite3.Connection, window: str, now: datetime) -> tuple[datetime, str]:
    """When the quota window of the calling session's account resets, and that account."""

    session = calls.confirmed_session()
    if session is None or QUOTA_RESET is None:
        found: QuotaReset | str = "no session its client proved asks for it"
    else:
        found = QUOTA_RESET(conn, session, window, now)
    if isinstance(found, str):
        raise impossible(
            f"the store does not say when the {window} window resets: {found}. Name the time"
            " in at, as your client shows it"
        )
    moment = utc.parse(found.at).astimezone(UTC)
    # A reset read to the millisecond comes no earlier than the second after it.
    if moment.microsecond:
        moment = moment.replace(microsecond=0) + timedelta(seconds=1)
    return moment, found.account


def _read_moment(_conn: sqlite3.Connection, wait: Wait, now: datetime) -> Answer:
    at = str(wait.params["at"])
    if at > deferral.stamp(now):
        return WAITS
    quota = wait.params.get("source") == "quota"
    said = "the quota window reset" if quota else "the moment came"
    return came("moment", f"{said}: {deferral.said(at)}", at=at, quota=quota)


def _moment_comes(_conn: sqlite3.Connection, wait: Wait, now: datetime) -> str:
    return nearness(utc.parse(str(wait.params["at"])), now)


def _said_moment(_conn: sqlite3.Connection, params: Params) -> composed.Text:
    at = str(params["at"])
    quota = params.get("source") == "quota"
    account = params.get("account")
    whose = "" if account is None else f" of the account {account}"
    source = f" (the quota window's reset{whose})" if quota else ""
    return composed.watch("moment", f"at {deferral.said(at)}{source}", at=at, quota=quota)


# -- signal: a process outside sends its name ---------------------------------------------------


def signal_name(value: object, field: str) -> str:
    """A signal's name as a condition waits for it and a signal sends it, or refused."""

    name = model.text_field(value, field, limit=SIGNAL_LIMIT)
    if SIGNAL_NAME.match(name) is None:
        raise model.PlanningError(
            f"{TAG} a signal's name is 1 to {SIGNAL_LIMIT} lowercase letters, digits and hyphens"
        )
    return name


def _parse_signal(_asked: Asked, entry: Mapping[str, object]) -> dict[str, object]:
    return {"signal": signal_name(entry.get("signal"), "watch.signal")}


#: Where a signal's parameters keep the items the wait stood on before: a process has the
#: number it was given in its command, and sends to that one wherever the wait went since.
_STOOD_ON = "stood_on"


def moved_on(name: str, params: Params, left: str) -> dict[str, object]:
    """The parameters of a condition that goes on on another item than `left`."""

    if name != SIGNAL:
        return dict(params)
    return {**params, _STOOD_ON: sorted({*_stood_on(params), left})}


def _stood_on(params: Params) -> list[str]:
    kept = params.get(_STOOD_ON)
    return [str(item) for item in kept] if isinstance(kept, list) else []


def expects(name: str, params: Params, stands_on: str, signal: str, sent_to: str) -> bool:
    """Whether a condition on the item `stands_on` waits for `signal`, sent to `sent_to`: that
    item, or one the condition stood on before."""

    return (
        name == SIGNAL and params["signal"] == signal and sent_to in (stands_on, *_stood_on(params))
    )


def _waits(_conn: sqlite3.Connection, _wait: Wait, _now: datetime) -> Answer:
    """For a kind no read brings: the write that sends a signal ends the wait on it."""

    return WAITS


def _said_signal(_conn: sqlite3.Connection, params: Params) -> composed.Text:
    signal = str(params["signal"])
    return composed.watch("signal", f"on the signal {signal}", signal=signal)


# -- sessions: every other agent session on this machine finished --------------------------------


def _parse_sessions(asked: Asked, _entry: Mapping[str, object]) -> dict[str, object]:
    """The session that asks, which the condition leaves out; refused when the rest have
    finished already."""

    asker = calls.confirmed_session() or ""
    others = other_sessions.read(asked.conn, asker, asked.now, KINDS)
    if others.found == other_sessions.FINISHED:
        raise impossible(f"{_finished(others)}: the watch would fire at once")
    return {"besides": asker}


def _read_sessions(conn: sqlite3.Connection, wait: Wait, now: datetime) -> Answer:
    others = other_sessions.read(conn, str(wait.params["besides"]), now, KINDS)
    if others.found == other_sessions.FINISHED:
        return came(
            "sessions",
            _finished(others),
            count=len(others.finished),
            finished=_shown(others.finished),
            waiting=len(others.asking),
            asking=_shown(others.asking),
            expecting=len(others.expecting),
            expected=[
                {
                    "session": one.session.session_id,
                    "on": [wait.message() for wait in one.on[:_MOST_WAITS]],
                    "more": max(len(one.on) - _MOST_WAITS, 0),
                }
                for one in others.expecting[:_MOST_SESSIONS]
            ],
        )
    return UNREADABLE if others.found == other_sessions.UNREAD else WAITS


def _shown(sessions: tuple[other_sessions.Session, ...]) -> list[str]:
    return [one.session_id for one in sessions[:_MOST_SESSIONS]]


def _finished(others: other_sessions.Others) -> str:
    """What was counted, in a line that says what could not be."""

    count, waiting = len(others.finished), len(others.asking)
    told = f"{count} other session{'' if count == 1 else 's'} finished{_by_id(others.finished)}"
    if waiting:
        told += f"; {waiting} waiting for the owner's answer{_by_id(others.asking)}"
    if others.expecting:
        many = len(others.expecting) != 1
        ended = "ended their turns and wait" if many else "ended its turn and waits"
        told += f"; {len(others.expecting)} more {ended}"
        told += _listed([_expects(one) for one in others.expecting])
    return f"{told}; agents in a cloud are not seen"


def _expects(one: other_sessions.Expecting) -> str:
    more = len(one.on) - _MOST_WAITS
    waits = ", ".join(wait.text for wait in one.on[:_MOST_WAITS])
    return f"{one.session.session_id}: {waits}{f' and {more} more' if more > 0 else ''}"


def _by_id(sessions: tuple[other_sessions.Session, ...]) -> str:
    return _listed([one.session_id for one in sessions], ", ")


def _listed(named: list[str], between: str = "; ") -> str:
    more = len(named) - _MOST_SESSIONS
    said = between.join(named[:_MOST_SESSIONS]) + (f" and {more} more" if more > 0 else "")
    return f" ({said})" if said else ""


def _said_sessions(_conn: sqlite3.Connection, _params: Params) -> composed.Text:
    return composed.watch("sessions", "when every other session on this machine has finished")


# -- the registry ----------------------------------------------------------------------------


#: Every kind, by the name a call gives in `on` and a row keeps.
KINDS: dict[str, Kind] = {
    kind.name: kind
    for kind in (
        Kind(
            "state",
            frozenset({"item", "state"}),
            _parse_state,
            _read_state,
            _said_state,
            _by_others,
            brought_by=(
                Brought("transitioned", "work_item_id", "item"),
                Brought("opened", "work_item_id", "item"),
                Brought(AWAITING, "work_item_id", "item"),
            ),
            usage=(
                Usage(
                    "`item`, `state`",
                    "`item` stands in `state`: a state key of its workflow or a category"
                    " (`review`, `completed`, `cancelled`, `started`, any of the eight); a goal"
                    " or stage: `ready`, once accepted and open, `awaiting_confirmation`,"
                    " `completed`, `cancelled`, `deferred` or `triage`",
                ),
            ),
            instead="name the item in until, which waits for its close",
        ),
        Kind(
            "answer",
            frozenset({"question"}),
            _parse_answer,
            _read_answer,
            _said_answer,
            _by_others,
            brought_by=(Brought("request_answered", "detail", "question"),),
            usage=(Usage("`question`", "the question with that `request_id` is answered"),),
            instead="set a watch: an answer reaches a session",
        ),
        Kind(
            "silence",
            frozenset({"item", "question", "quiet_days"}),
            _parse_silence,
            _read_silence,
            _said_silence,
            _silence_comes,
            usage=(
                Usage(
                    "`quiet_days`, and `item` or `question`",
                    "no person or agent did anything on the item (this one by default) for"
                    " `quiet_days` days, or the question still unanswered after them",
                ),
            ),
            instead="name the day in until",
        ),
        Kind(
            "moment",
            frozenset({"at", "quota"}),
            _parse_moment,
            _read_moment,
            _said_moment,
            _moment_comes,
            usage=(
                Usage(
                    "`at` or `quota`",
                    "`at` comes, a day `YYYY-MM-DD` or a time with its zone; or the"
                    " `five_hour` or `week` quota window of the account your session works"
                    " under resets, as its samples say when the watch is set",
                ),
            ),
            instead="name the day or the time in until",
        ),
        Kind(
            SIGNAL,
            frozenset({"signal"}),
            _parse_signal,
            _waits,
            _said_signal,
            _soon,
            carriers=frozenset({WATCH, DEFER}),
            usage=(
                Usage("`signal`", "a process sends that signal to the item (`valkama signal`)"),
            ),
        ),
        Kind(
            "sessions",
            frozenset(),
            _parse_sessions,
            _read_sessions,
            _said_sessions,
            _by_others,
            usage=(Usage("none", "every other agent session on this machine has finished"),),
            instead="set a watch: it wakes a session, which work that comes back does not",
        ),
        github_condition.KIND,
        package_condition.KIND,
        page_condition.KIND,
        script_condition.KIND,
    )
}


def known(name: object) -> Kind | None:
    """The kind of that name, or None for one this build does not know."""

    return KINDS.get(str(name))


def names(carrier: str) -> list[str]:
    """The kinds a carrier takes, in the registry's order."""

    return [kind.name for kind in KINDS.values() if carrier in kind.carriers]


def fields(carrier: str) -> frozenset[str]:
    """Every field a condition of the carrier may name beside `on`."""

    return frozenset().union(*(KINDS[name].takes for name in names(carrier)))


def forms(carrier: str) -> list[tuple[str, Usage]]:
    """Every form of a condition the carrier takes, by its kind: what a refusal lists and the
    skill's table holds."""

    return [(name, usage) for name in names(carrier) for usage in KINDS[name].usage]


def named(carrier: str, entry: Mapping[str, object], *, own: frozenset[str]) -> Kind:
    """The kind `entry` names in `on`, refused when the carrier does not take it or when
    `entry` names a field of another kind; the refusal says what the kind takes, or lists
    the kinds. `own` are the carrier's fields, which go with every kind."""

    asked = entry.get("on")
    kind = known(asked) if isinstance(asked, str) else None
    if kind is None or carrier not in kind.carriers:
        instead = "" if kind is None else f"; for {kind.name}, {kind.instead}"
        listed = "; ".join(f"{name}: {_bare(usage.fields)}" for name, usage in forms(carrier))
        raise model.PlanningError(
            f"{TAG} {_FIELD[carrier]}.on must be one of {', '.join(sorted(names(carrier)))}{instead}."
            f" Each takes: {listed}"
        )
    extra = sorted(set(entry) - own - {"on"} - kind.takes)
    if extra:
        takes = " / ".join(_bare(usage.fields) for usage in kind.usage) or ", ".join(
            sorted(kind.takes)
        )
        raise model.PlanningError(
            f"{TAG} a {kind.name} {_FIELD[carrier]} takes {takes}; not {', '.join(extra)}"
            + (f". {kind.first()}" if kind.first is not None else "")
        )
    return kind


#: The field of a call that holds a condition, by its carrier.
_FIELD = {WATCH: "watch", DEFER: "when"}


def _bare(marked: str) -> str:
    return marked.replace("`", "")


# -- a condition of the world outside, read before the write that sets it ------------------------


@dataclass(frozen=True)
class Stated:
    """A condition checked by an earlier call, as a stored write carries it: the option of a
    question, or a put-off that waits for the owner. It is not read again as it is set: the
    first check is due at once."""

    condition: str
    params: Params

    def stored(self) -> dict[str, object]:
        return {"on": self.condition, "params": dict(self.params)}

    @classmethod
    def of(cls, stored: object) -> Stated | None:
        if not isinstance(stored, Mapping):
            return None
        return cls(str(stored["on"]), stored["params"])


#: What was read ahead of the write in progress, by the kind and the parameters of the call:
#: the parameters the row keeps with what stood there, or the refusal.
Looked = Mapping[tuple[str, str], tuple[Params, Answer] | model.PlanningError]
_AHEAD: contextvars.ContextVar[Looked | None] = contextvars.ContextVar(
    "conditions_ahead", default=None
)


def looked_key(name: str, params: Params) -> tuple[str, str]:
    return name, model.dumps(dict(sorted(params.items())))


@contextlib.contextmanager
def ahead(looked: Looked) -> Iterator[None]:
    """The write inside takes its conditions of the world outside as `looked` found them."""

    token = _AHEAD.set(looked)
    try:
        yield
    finally:
        _AHEAD.reset(token)


def first_look(kind: Kind, params: Params) -> tuple[Params, Answer]:
    """What was read of the condition before this write, refused unless it is still to come."""

    found = (_AHEAD.get() or {}).get(looked_key(kind.name, params))
    if found is None:
        # Reading it here would hold the store for as long as a site takes to answer.
        raise RuntimeError(f"the condition {kind.name} was not read before the write")
    if isinstance(found, model.PlanningError):
        raise found
    kept, answer = found
    if answer.found == NOT_YET:
        return kept, answer
    if answer.found == UNREAD:
        why = "" if answer.error is None else f": {answer.error.text}"
        raise WatchRefusedError(
            "condition_unreadable", 400, f"nothing was set, since it could not be read now{why}"
        )
    outcome = "" if answer.outcome is None else f": {answer.outcome.text}"
    when = "has come already" if answer.found == CAME else "will not come"
    raise impossible(f"what it waits for {when}{outcome}")


def set_now(
    kind: Kind, params: Params, now: datetime
) -> tuple[Params, deferral.Checked, str | None]:
    """What a carrier's row keeps of a condition a call sets: its parameters, how its first
    read went with when it is read next, and the untrusted start of what that read found. A
    kind checked by a process that has not read it yet is due at once."""

    if kind.outside is None or kind.every is None:
        due = None if kind.every is None else utc.seconds(now)
        return params, deferral.Checked(next_check_at=due), None
    kept, answer = first_look(kind, params)
    return kept, condition_state.first(answer, now, kind.every(kept)), answer.preview


def checks(
    conn: sqlite3.Connection, name: str, params: Params, checked: deferral.Checked
) -> dict[str, object] | None:
    """How the checks of a waiting condition go, as a reader sees it; one whose script the
    owner lets run no more says so (`off`), and one whose script is overdue, since when it has
    not run (`unrun_since`)."""

    found = condition_state.record(checked)
    if found is None or name != script_condition.NAME:
        return found
    if not watch_scripts.allowed(conn):
        found["off"] = True
    since = watch_scripts.unrun_since(conn, params, checked.next_check_at, leases.utc_now())
    if since is not None:
        found["unrun_since"] = since
    return found


def unlooked(
    conn: sqlite3.Connection, name: str, params: Params, checked: deferral.Checked, now: datetime
) -> composed.Text | None:
    """The outcome of a wait whose time is over while nobody looked whether it came, since the
    process that runs its script did not; None where somebody did."""

    if name != script_condition.NAME:
        return None
    since = watch_scripts.unrun_since(conn, params, checked.next_check_at, now)
    return None if since is None else watch_scripts.idle(since, not watch_scripts.allowed(conn))


def put_off_record(conn: sqlite3.Connection, when: deferral.When | None) -> dict | None:
    """The condition of put-off work as a reader sees it, beside its `until`."""

    if when is None:
        return None
    waits_for = said(conn, when.condition, when.read_params())
    return {
        "on": when.condition,
        "condition": waits_for.text,
        "condition_message": waits_for.message(),
        "since": when.since,
        "checked": checks(conn, when.condition, when.read_params(), when.checked),
    }


def said(conn: sqlite3.Connection, name: str, params: Params) -> composed.Text:
    """A condition as a person reads it, in English and by its key (`composed.WATCHES`),
    from its row as it stands now; one of an unknown kind by the kind's name."""

    kind = known(name)
    if kind is None:
        return composed.watch(
            "unknown", f"a condition this version of Valkama does not know: {name}", kind=name
        )
    return kind.said(conn, params)
