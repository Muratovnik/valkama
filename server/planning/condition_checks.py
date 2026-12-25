"""Who reads the conditions of the world outside, and when: the call that sets one, and one
background process of the store from then on.

- **As it is set** (`look_ahead`): the kinds a call names are read before its write begins,
  and the write takes what was found (`conditions.first_look`).
- **While it waits** (`run_pass`): every condition whose time has come, on either carrier,
  is read with no transaction open, and what that found is settled in a write of its own
  (`_settle`). The write takes the row as it stands: one whose condition was replaced, ended
  or checked by another process meanwhile is left alone, so two passes over one condition
  bring one outcome.

What a read that fails does to the wait is `condition_state`'s to say, and what the end of
the wait does is the service's. A script (`scripts_due`, `settle_script`) is run by a process
of its own (`server.watch_runner`), which settles what a run found by the same rules.

`housekeeping` runs the pass in every process that runs the planning sweep; the lease
`condition-checks` lets one of them do it.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import datetime

from .. import utc
from ..sqlite_snapshot import immediate_write
from . import (
    calls,
    composed,
    condition_state,
    conditions,
    deferral,
    leases,
    model,
    script_condition,
    service,
    watches,
)
from .outside_reads import Reader, UnreadError

#: The most conditions of the world outside one call may name, and how long each address may
#: take while the call waits.
MOST_AHEAD = 5
_AHEAD_SECONDS = 10.0

#: The tool Valkama's own call that settles a check is recorded under.
TOOL = "condition-check"
#: The same, for what a run of a script settles.
SCRIPT_TOOL = "script-check"

#: The fields of a payload that hold a condition.
_HOLDERS = frozenset({"watch", "when"})


# -- as a call sets it ---------------------------------------------------------------------------


def look_ahead(conn: sqlite3.Connection, payload: Mapping[str, object]) -> conditions.Looked:
    """What stands there now for every condition of the world outside the call names: in a
    watch, in a put-off, and in a put-off an option of a question carries."""

    named: dict[tuple[str, str], tuple[conditions.Kind, conditions.Params]] = {}
    for entry in _entries(payload):
        kind = conditions.known(entry.get("on"))
        if kind is None or kind.outside is None:
            continue
        try:
            params = kind.outside.parse(entry)
        except model.PlanningError:
            # The write refuses it with the same words, and names the step that holds it.
            continue
        named[conditions.looked_key(kind.name, params)] = (kind, params)
    if not named:
        return {}
    if len(named) > MOST_AHEAD:
        raise model.PlanningError(
            f"{conditions.TAG} one call sets at most {MOST_AHEAD} conditions of the world outside"
        )
    _outside_a_write(conn)
    reader = Reader(timeout=_AHEAD_SECONDS)
    now = utc.seconds(leases.utc_now())
    return {key: _first(kind, params, reader, now) for key, (kind, params) in named.items()}


def _entries(value: object) -> Iterator[Mapping[str, object]]:
    if isinstance(value, Mapping):
        for name, inner in value.items():
            if name in _HOLDERS and isinstance(inner, Mapping):
                yield inner
            else:
                yield from _entries(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from _entries(inner)


def _first(
    kind: conditions.Kind, params: conditions.Params, reader: Reader, now: str
) -> tuple[conditions.Params, conditions.Answer] | model.PlanningError:
    assert kind.outside is not None  # noqa: S101 - the caller chose it by that
    try:
        kept = kind.outside.start(params, reader)
    except UnreadError as error:
        return params, error.answer
    except model.PlanningError as error:
        return error
    return kept, look(kind, conditions.Wait(kept, now), reader)


def _outside_a_write(conn: sqlite3.Connection) -> None:
    if conn.in_transaction:
        raise RuntimeError("the world outside is read with no transaction open")


def look(kind: conditions.Kind, wait: conditions.Wait, reader: Reader) -> conditions.Answer:
    """What the kind reads now. Whatever goes wrong on the way says nothing of the condition:
    an answer of a shape nobody expected is a read that failed, never "it came"."""

    assert kind.outside is not None  # noqa: S101 - the callers choose it by that
    try:
        return kind.outside.look(wait, reader)
    except UnreadError as error:
        return error.answer
    except Exception:  # noqa: BLE001 -- kept on the row as a read that failed, and made again
        said = composed.check_error("broken", "Valkama failed to read it")
        return conditions.Answer(conditions.UNREAD, error=said)


# -- while it waits ------------------------------------------------------------------------------


@dataclass(frozen=True)
class _Check:
    """One condition whose time has come, as its row held it when the pass read it."""

    carrier: str
    #: The watch's id, or the put-off item's.
    row_id: str
    condition: str
    params: str
    since: str
    checked: deferral.Checked


def _watch_check(watch: sqlite3.Row) -> _Check:
    return _Check(
        conditions.WATCH,
        str(watch["watch_id"]),
        str(watch["condition"]),
        str(watch["params"]),
        str(watch["since"]),
        watches.checked(watch),
    )


def _put_off_check(work_item_id: str, when: deferral.When) -> _Check:
    return _Check(
        conditions.DEFER, work_item_id, when.condition, when.params, when.since, when.checked
    )


def due(conn: sqlite3.Connection, now: datetime) -> list[_Check]:
    """The conditions of the world outside to read by `now`, the longest overdue first, and of
    those due at one moment the one set first."""

    at = utc.seconds(now)
    found = [_watch_check(watch) for watch in watches.waiting_for_outside(conn)]
    for item, when in deferral.whens(conn):
        kind = conditions.known(when.condition)
        came = condition_state.arrival(when.checked) is not None
        if kind is not None and kind.outside is not None and not came:
            found.append(_put_off_check(item, when))
    waiting = [one for one in found if (one.checked.next_check_at or at) <= at]
    return sorted(waiting, key=lambda one: one.checked.next_check_at or "")


def scripts_due(conn: sqlite3.Connection, now: datetime) -> dict[str, list[_Check]]:
    """The conditions waiting for a script, by its id, for every script one of them is due to
    run by `now`: one run answers them all."""

    found = [_watch_check(watch) for watch in watches.waiting_for_scripts(conn)]
    found += [
        _put_off_check(item, when)
        for item, when in deferral.whens(conn)
        if when.condition == script_condition.NAME
        and when.checked.next_check_at is not None
        and condition_state.arrival(when.checked) is None
    ]
    at = utc.seconds(now)
    waiting: dict[str, list[_Check]] = {}
    for one in sorted(found, key=lambda one: one.checked.next_check_at or ""):
        waiting.setdefault(str(json.loads(one.params).get("check")), []).append(one)
    # The first is the longest overdue, and none is due where it is not.
    return {
        name: checks
        for name, checks in waiting.items()
        if (checks[0].checked.next_check_at or "") <= at
    }


def settle_script(
    conn: sqlite3.Connection, checks: list[_Check], answer: conditions.Answer, every: int
) -> None:
    """Settle what one run of a script found, each condition in a write of its own. One that
    could not be settled leaves the others to be, and the first such error is raised then."""

    failed: Exception | None = None
    for check in checks:
        try:
            with immediate_write(conn), calls.bind(calls.valkama(), SCRIPT_TOOL):
                _settle(conn, check, answer, every)
        except Exception as error:  # noqa: BLE001 -- raised below, after the others
            failed = failed or error
    if failed is not None:
        raise failed


def run_pass(
    conn: sqlite3.Connection,
    *,
    reader: Reader | None = None,
    stopped: Callable[[], bool] = lambda: False,
) -> int:
    """Read every condition whose time has come and settle each; how many rows it changed.

    `conn` is outside any transaction, and stays so while anything is read. Conditions that
    ask one address in one pass are read together by one request (`Reader`). One that could not
    be settled leaves the others to be, and the first such error is raised once they were.
    """

    changed = 0
    failed: Exception | None = None
    checks = due(conn, leases.utc_now())
    if checks and reader is None:
        reader = Reader()
    for check in checks:
        if stopped():
            break
        _outside_a_write(conn)
        kind = conditions.KINDS[check.condition]
        params = json.loads(check.params)
        wait = conditions.Wait(params, check.since, condition_state.memory(check.checked))
        assert reader is not None  # noqa: S101 - made above for the first of them
        answer = look(kind, wait, reader)
        every = 0 if kind.every is None else kind.every(params)
        try:
            with immediate_write(conn), calls.bind(calls.valkama(), TOOL):
                changed += _settle(conn, check, answer, every)
        except Exception as error:  # noqa: BLE001 -- raised below, after the others
            failed = failed or error
    if failed is not None:
        raise failed
    return changed


def _settle(conn: sqlite3.Connection, check: _Check, answer: conditions.Answer, every: int) -> bool:
    """Keep what a read found, or end the wait with it; whether the row still stood as read."""

    now = leases.utc_now()
    worked = condition_state.worked(conn, now)
    after = condition_state.after(check.checked, answer, now, every, worked)
    if check.carrier == conditions.WATCH:
        try:
            watch = watches.row(conn, check.row_id)
        except conditions.WatchRefusedError:
            # Its item was deleted while it was read, and the watch with it.
            return False
        if watch["state"] != "waiting" or _watch_check(watch) != check:
            return False
        if isinstance(after, deferral.Checked):
            watches.note_check(conn, check.row_id, after)
        elif (ends := watches.due(watch, after)) is not None:
            with service.marking(conn):
                service.end_watches(conn, [ends])
        return True
    kept = deferral.held(conn, check.row_id)
    if kept is None or kept.when is None or deferral.came(conn, check.row_id):
        return False
    if _put_off_check(check.row_id, kept.when) != check:
        return False
    if isinstance(after, deferral.Checked):
        deferral.note_check(conn, check.row_id, after)
    else:
        with service.marking(conn):
            service.return_deferred(
                conn,
                deferral.Due(
                    check.row_id,
                    deferral.WHEN,
                    None,
                    None,
                    outcome=after.outcome,
                    note=after.note,
                ),
            )
    return True
