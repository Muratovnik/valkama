"""A claim as a lease: who holds an item, and whether anyone is still there.

A claim used to be a name. Nothing said whether the session behind that name
was still working, so a claim outlived its session and the space reported work
in progress that nobody was doing, and two sessions writing under the same
`author` could release each other's claim because the name was all there was to
compare.

Now a claim points at the write call that took it (`work_items.claim_call_id`),
and that call names the session the client proved. The lease state is read from
the call and the session row, every time it is asked for, and never written:

| Checked in order | State |
|---|---|
| no claim | none |
| no call (or no such column, in a scope an earlier build wrote), a call that is not `confirmed`, or a call without a session | `unconfirmed` |
| no session row, a session `ended` or `failed`, or `last_seen` older than the quiet period | `stale` |
| otherwise | `live` |

The quiet period is a number of the owner's participation setting,
`lease_quiet_days` (`quiet_period`). A reader about an item takes the value of the
item's space, since a list holds items of several spaces; a reader about a session
with no item in view takes the common value, since a session works in several
spaces and has one period. The caller loads the setting once and passes it down:
nothing here reads it.

Liveness follows the top-level session: a subagent's write names its parent's
session, and the parent's heartbeat is the one that counts. A confirmed Planning
write call is a heartbeat as well as a hook event, so a session that writes here
stays live even when its hooks are silent.

A session that ended may still come back: a client restart ends the session and
resumes it under the same id seconds later. So a lease whose session is `ended`
reads `stale` at once, because nobody is working it, but stays in its grace for
`ENDED_GRACE` after `ended_at`. Within it Valkama does not release the lease on
its own, and the session coming back makes it `live` again without a write. A
session with no `ended_at` has no grace, and neither has a `failed` one, which
only an explicit start reopens.

A subagent that stopped is the one exception, and only for whoever asks. Its step
stays its session's hold, since the session may continue the agent, so nothing here
reads it `stale` and no sweep releases it; a write that takes, ticks or releases that
step needs no `force` (`agent_stopped`). A claim of the whole item is not a subagent's
to take from its session's own conversation, or from another agent still running
(`of_another_agent`): whoever handed out a step keeps the task.

An open question to the owner on the item stops the count of silence: the
holder waits for the owner, it has not left the work. The question is the
item's, so it stops the count for every hold on that item, its claim and its
steps, whoever holds them, and for no other item. An end or a missing session
row still counts. While it stops the count, a live lease promises no expiry.

A lease is the session's, not the record's: a step held by a session lapses with
that session, read from its newest confirmed call (`of_step`), because a step
records no call of its own and its holder label names the session.

A launch's claim is read by the same rule. The launch proves the session it
starts (`calls.launch`), so that claim is the session's lease: live while the
launched agent runs, held through `ENDED_GRACE` after it ends, then released. For
a client that announces its own identity once it runs, that session is the
launch's own, opened and ended under the launch's id; the identity the client
announces is not the claim's session.

A claim or a step that no session proved has no session to go quiet, so it ages
with its item instead: it lapses the quiet period after the item's last history
event, the owner's own claim from the browser included. It still reads
`unconfirmed` until a write releases it; `abandoned` and `lapsed` say whether it
has gone.

A live lease promises only that somebody is there, not that the task is worked on. Whether it
is, and the return of one nobody worked on for a day, is `task_work`'s: a lease it ends
reads `live` until it is released.

Expiry is not done here, and it lives with every other write in `service`. A
caller who asks for the item releases an abandoned lease at once, in its grace
or not. The sweep and the take-next queue release only a lapsed one, past it.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from .. import sessions, utc
from ..hooks import turns
from . import calls, participation, questions, request_model

#: How long an ended session may come back before Valkama releases its leases itself.
ENDED_GRACE = timedelta(hours=12)

LIVE = "live"
STALE = "stale"
UNCONFIRMED = "unconfirmed"

#: Who signs the release of an expired lease, and the call tool it is recorded under.
EXPIRY_AUTHOR = "valkama"
EXPIRY_TOOL = "lease-expiry"
#: What the `released` event of an expired lease says before the holder's name, by
#: cause: the session ended or failed, it has no row, or it went quiet. Everything
#: released before the causes were told apart says `lease-expired`, whatever the cause.
SESSION_ENDED = "session-ended"
SESSION_MISSING = "session-missing"
LEASE_EXPIRED = "lease-expired"
#: The session is live, and nobody of it worked on the task for a day (`task_work`).
CLAIM_IDLE = "claim-idle"
_EXPIRY_REASONS = (SESSION_ENDED, SESSION_MISSING, LEASE_EXPIRED, CLAIM_IDLE)

_ENDED = ("ended", "failed")


def utc_now() -> datetime:
    """The clock every lease is read against. Tests replace it through this module."""

    return utc.now()


@dataclass(frozen=True)
class Lease:
    """One claim as the read model reports it.

    `reason` and `in_grace` are what the writes in `service` need of a `stale`
    lease. They stay out of `as_dict`: that is the wire shape, which readers hold
    strictly.
    """

    holder: str
    state: str
    session_id: str | None
    agent_id: str | None
    source: str | None
    acquired_at: str | None
    last_seen: str | None
    expires_at: str | None
    reason: str = ""
    in_grace: bool = False

    def as_dict(self) -> dict:
        return {
            "holder": self.holder,
            "state": self.state,
            "session_id": self.session_id,
            "agent_id": self.agent_id,
            "source": self.source,
            "acquired_at": self.acquired_at,
            "last_seen": self.last_seen,
            "expires_at": self.expires_at,
        }


def moment(value: object) -> datetime | None:
    """A stored UTC time to the second, or None when it is not one."""

    if not isinstance(value, str) or len(value) < len("YYYY-MM-DDTHH:MM:SS"):
        return None
    try:
        return utc.parse_seconds(value[:19] + "Z")
    except ValueError:
        return None


def _stamp(moment: datetime) -> str:
    return utc.seconds(moment)


def quiet_period(settings: participation.Settings, planning_space_id: str | None) -> timedelta:
    """How long a session, or an item no session holds by proof, may go without a sign
    of life before what it holds lapses: `lease_quiet_days` of the space, or the common
    value for None. Read here and nowhere else, from the snapshot the caller loaded."""

    return timedelta(days=settings.number(planning_space_id, "lease_quiet_days"))


def _quiet_of(settings: participation.Settings, row: sqlite3.Row) -> timedelta:
    """The quiet period of the item of `row`: its space's."""

    return quiet_period(settings, str(row["planning_space_id"]))


def _stale_reason(call: sqlite3.Row, seen: datetime | None, quiet: timedelta, asked: bool) -> str:
    """Why nobody stands behind this claim any more; blank while its session does."""

    if call["session_row"] is None:
        return SESSION_MISSING
    if call["status"] in _ENDED:
        return SESSION_ENDED
    if asked:
        return ""
    return LEASE_EXPIRED if _quiet(seen, quiet) else ""


def _quiet(seen: datetime | None, quiet: timedelta) -> bool:
    """Whether a session last seen then has gone without a sign of life for `quiet`."""

    return seen is None or seen < utc_now() - quiet


def session_live(session: sqlite3.Row | None, *, settings: participation.Settings) -> bool:
    """Whether a session row stands behind its work now: neither ended nor failed, and not quiet.

    The session half of a live lease, read from the `sessions` row alone, with no
    grace, against the common quiet period: what a participant is held to, whatever
    made it one (`participants`), and what an agent session a request asks must meet
    to be asked and to answer (`requests`).
    """

    return (
        session is not None
        and session["status"] not in _ENDED
        and not session["ended_at"]
        and not _quiet(moment(session["last_seen"]), quiet_period(settings, None))
    )


def gone_at(session: sqlite3.Row | None, *, settings: participation.Settings) -> datetime | None:
    """When a session stopped, or, with no sign of life more, stops standing behind its work:
    as it ended, else the common quiet period after it was last seen; None for one with no
    row, which never comes back."""

    if session is None:
        return None
    seen = moment(session["last_seen"])
    if session["status"] in _ENDED or session["ended_at"]:
        return moment(session["ended_at"]) or seen
    return None if seen is None else seen + quiet_period(settings, None)


def _in_grace(call: sqlite3.Row) -> bool:
    """Whether this ended session may still come back before Valkama releases its leases."""

    ended = moment(call["ended_at"])
    return call["status"] == "ended" and ended is not None and utc_now() < ended + ENDED_GRACE


def lease(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    settings: participation.Settings,
    asked: bool | None = None,
) -> Lease | None:
    """The lease on this work item row, or None when nobody holds it.

    `settings` is the caller's snapshot of the participation setting, which gives
    the quiet period of the item's space. `asked` is whether an open question to
    the owner stands on the item, for a reader that loaded it already; None asks
    the store when the answer matters.
    """

    holder = str(row["claim_ref"] or "")
    if not holder:
        return None
    quiet = _quiet_of(settings, row)
    call = _claim_call(conn, row)
    found = of_call(holder, call, quiet=quiet)
    if found.state == STALE and found.reason != LEASE_EXPIRED:
        return found  # an end or a missing row counts whatever is asked
    stopped = question_stands(conn, row) if asked is None else asked
    if found.state == UNCONFIRMED:
        return _aged(conn, row, found, stopped, quiet)
    return of_call(holder, call, quiet=quiet, asked=True) if stopped else found


def _claim_call(conn: sqlite3.Connection, row: sqlite3.Row) -> sqlite3.Row | None:
    # An attached scope is read as it is and never migrated, so a store an
    # earlier build wrote has no `claim_call_id`: its claims name no call.
    columns = row.keys()  # `in row` would search a Row's values, not its names
    if "claim_call_id" in columns and row["claim_call_id"] is not None:
        found: sqlite3.Row | None = conn.execute(
            CALL + " WHERE c.id = ?", (int(row["claim_call_id"]),)
        ).fetchone()
        return found
    return None


#: The call behind a lease, with the session row its liveness is read from. Whatever
#: else lapses with its session (`subscriptions`) reads these columns by these names.
CALL = (
    "SELECT c.identity_state, c.identity_source, c.session_id, c.agent_id, c.received_at,"
    " s.id AS session_row, s.status, s.last_seen, s.ended_at"
    " FROM execution_events c LEFT JOIN sessions s ON s.id = c.session_id"
)
#: A session's newest confirmed call: what a step that session holds stands on.
_NEWEST_CALL = CALL + (
    " WHERE c.session_id = ? AND c.identity_state = 'confirmed' ORDER BY c.id DESC LIMIT 1"
)
#: When the item last had an event in its history, or was last written without one.
_QUIET_SINCE = (
    "SELECT COALESCE((SELECT MAX(e.created_at) FROM work_item_events e"
    " WHERE e.work_item_id = w.work_item_id), w.updated_at)"
    " FROM work_items w WHERE w.work_item_id = ?"
)


def of_call(
    holder: str,
    call: sqlite3.Row | None,
    *,
    quiet: timedelta,
    asked: bool = False,
) -> Lease:
    """The lease `holder` has through `call`, a row of `CALL`, or an unconfirmed one.

    `quiet` is how long the session may be silent: the quiet period of the item's
    space for a lease (`quiet_period`), or a reader's own, such as a subscription's.
    `asked` says an open question to the owner stops that count.
    """

    if call is None:
        return Lease(holder, UNCONFIRMED, None, None, None, None, None, None)
    session_id = call["session_id"] or None
    described = {
        "holder": holder,
        "session_id": session_id,
        "agent_id": call["agent_id"] or None,
        "source": call["identity_source"],
        "acquired_at": call["received_at"],
    }
    if call["identity_state"] != calls.CONFIRMED or session_id is None:
        return Lease(state=UNCONFIRMED, last_seen=None, expires_at=None, **described)
    last_seen = call["last_seen"] if call["session_row"] is not None else None
    seen = moment(last_seen)
    reason = _stale_reason(call, seen, quiet, asked)
    if reason:
        return Lease(
            state=STALE,
            last_seen=last_seen,
            expires_at=None,
            reason=reason,
            in_grace=_in_grace(call),
            **described,
        )
    expires = None if asked or seen is None else _stamp(seen + quiet)
    return Lease(state=LIVE, last_seen=last_seen, expires_at=expires, **described)


def of_step(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    holder: str,
    *,
    settings: participation.Settings,
    asked: bool | None = None,
) -> Lease:
    """The lease a step's `holder` has on this item: its session's, or the item's quiet.

    A step records no call, so the session its holder label names
    (`calls.holder_ids`) stands behind it through that session's newest confirmed
    call, the session whose id the label carries as a digest included
    (`calls.labelled_session`). A holder no session proved ages with the item, as an
    unconfirmed claim does.
    """

    quiet = _quiet_of(settings, row)
    ids = calls.holder_ids(holder)
    session = calls.labelled_session(conn, ids[0]) if ids is not None else None
    call = conn.execute(_NEWEST_CALL, (session,)).fetchone() if session is not None else None
    found = of_call(holder, call, quiet=quiet)
    if found.state == STALE and found.reason != LEASE_EXPIRED:
        return found
    stopped = question_stands(conn, row) if asked is None else asked
    if found.state == UNCONFIRMED:
        return _aged(conn, row, found, stopped, quiet)
    return of_call(holder, call, quiet=quiet, asked=True) if stopped else found


def question_stands(conn: sqlite3.Connection, row: sqlite3.Row) -> bool:
    """Whether an open question to the owner stands on this item and stops its count.

    Its deadline is read against `utc_now`, the clock of the lease it stops.
    """

    return bool(questions_standing(conn, [row]))


def questions_standing(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> frozenset[str]:
    """Items whose question stops the clock, at one instant for the whole pass."""

    if not rows:
        return frozenset()
    items = (str(row["work_item_id"]) for row in rows)
    return questions.asked(conn, items=items, at=request_model.stamp(utc_now()))


def _aged(
    conn: sqlite3.Connection, row: sqlite3.Row, found: Lease, asked: bool, quiet: timedelta
) -> Lease:
    """An unconfirmed lease, with when its item's quiet lapses it and whether it has.

    `quiet` is the quiet period of the item's space: a hold no session proved ages
    there by the period a session's silence is held to.
    """

    if asked:
        return found
    since = conn.execute(_QUIET_SINCE, (str(row["work_item_id"]),)).fetchone()
    quiet_since = moment(since[0]) if since is not None else None
    if quiet_since is None:
        return found
    deadline = quiet_since + quiet
    reason = LEASE_EXPIRED if utc_now() > deadline else ""
    return replace(found, expires_at=_stamp(deadline), reason=reason)


def abandoned(found: Lease) -> bool:
    """Whether nobody stands behind this lease any more, though nothing has released it.

    A stale lease, in its grace or not, and an unconfirmed one whose item has
    been quiet past its quiet period. A caller who asks for the item releases it.
    """

    return found.state == STALE or (found.state == UNCONFIRMED and bool(found.reason))


def lapsed(found: Lease) -> bool:
    """Whether the sweep and the take-next queue release this lease: abandoned, past any grace."""

    return abandoned(found) and not found.in_grace


def state(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    settings: participation.Settings,
    asked: bool | None = None,
) -> str | None:
    """Only the state: what a list row carries.

    It reads the question only when the session's silence would make it stale,
    and never the item's history: an unconfirmed claim reads `unconfirmed` until
    a write releases it.
    """

    holder = str(row["claim_ref"] or "")
    if not holder:
        return None
    found = of_call(holder, _claim_call(conn, row), quiet=_quiet_of(settings, row))
    if found.state == STALE and found.reason == LEASE_EXPIRED:
        if question_stands(conn, row) if asked is None else asked:
            return LIVE
    return found.state


def held_by(found: Lease, caller: calls.Identity | None, actor: str) -> bool:
    """Whether the caller of this write is the one holding the lease.

    A lease a confirmed session holds belongs to that session, whatever the
    `author` text or the agent inside it: two sessions that both sign as
    `codex` are two holders, and one session that changes its author is still
    one. A lease nobody confirmed has only its name to go by, so it is compared
    by name, as every claim was before leases.
    """

    if found.state == UNCONFIRMED:
        return found.holder == actor
    return (
        caller is not None
        and caller.state == calls.CONFIRMED
        and caller.session_id is not None
        and caller.session_id == found.session_id
    )


def of_another_agent(found: Lease, caller: calls.Identity | None) -> bool:
    """Whether the caller is a subagent and the lease its session's, but not its own.

    The session's own conversation answers for the whole session, so it is never told
    apart from its agents: it hands work out and takes it back. Read beside `held_by`,
    which says the session is the holder.
    """

    return (
        found.state != UNCONFIRMED
        and caller is not None
        and caller.state == calls.CONFIRMED
        and bool(caller.agent_id)
        and caller.session_id == found.session_id
        and (found.agent_id or None) != caller.agent_id
    )


#: Whether a subagent wrote to Planning since it last stopped: a client may continue it
#: with no new start event. A stop is kept to the second, so a call within it came before.
_WROTE_SINCE = (
    "SELECT 1 FROM execution_events e"  # noqa: S608 - constant text
    " WHERE e.session_id = :session AND e.session_id IS NOT NULL"
    f" AND e.id > {turns.arrived_before(':session', ':at')}"
    " AND e.agent_id = :agent AND e.kind = :kind AND e.identity_state = :state"
    " AND e.received_at > :at LIMIT 1"
)


def agent_stopped(conn: sqlite3.Connection, session_id: str, agent_id: str) -> bool:
    """Whether this subagent's run ended and nothing shows that it was continued.

    Read from the row its stop event ended. An agent with no such row, one whose client
    sends no stop among them, reads as running.
    """

    row = conn.execute(
        "SELECT status, ended_at FROM sessions WHERE id = ?",
        (sessions.subagent_session_id(session_id, agent_id),),
    ).fetchone()
    if row is None or row["status"] not in _ENDED:
        return False
    if not row["ended_at"]:
        return True
    wrote = conn.execute(
        _WROTE_SINCE,
        {
            "session": session_id,
            "agent": agent_id,
            "at": row["ended_at"],
            "kind": calls.KIND,
            "state": calls.CONFIRMED,
        },
    )
    return wrote.fetchone() is None


def left_by_stopped_agent(conn: sqlite3.Connection, held: str) -> bool:
    """Whether a step's holder is a subagent that stopped: its session holds the step still,
    and nobody works on it until that agent is continued (`agent_stopped`)."""

    session, agent = calls.holder_ids(held) or (None, None)
    if session is None or agent is None:
        return False
    return agent_stopped(conn, calls.labelled_session(conn, session), agent)


def expiry_detail(found: Lease) -> str:
    """What the `released` event of an expired lease records."""

    return f"{found.reason}: {found.holder}"


def released_holder(detail: str) -> str:
    """The holder a `released` event names, whether a caller or an expiry released it.

    A caller's release records the holder as it was; an expiry records it after
    `expiry_detail`'s prefix. Blank when the release named nobody. The prefixes
    are spelled out rather than split on the first colon, because a holder that
    no session proved is free text.
    """

    found = expiry_of(detail)
    return found[1] if found is not None else detail


def expiry_of(detail: str) -> tuple[str, str] | None:
    """The reason and the holder an expiry's `released` detail names; None for a caller's."""

    for reason in _EXPIRY_REASONS:
        prefix = f"{reason}: "
        if detail.startswith(prefix):
            return reason, detail[len(prefix) :]
    return None
