"""The planning sweep: what Planning releases by time, pass after pass.

Of Planning's work rules only these wait for nobody's call: a lease lapses while
its session is silent or gone, and what the session follows lapses with it; work
put off until a day comes back when the day comes; a cancel the sessions whose work
it ends were asked about passes to the owner after a day of their silence. A
pass of this sweep is what releases them. `housekeeping` runs the first pass when
a long-lived process starts, inside its start-up budget, and then repeats it on
its own connection in a background thread of both processes that start up, the
MCP loop and the listener. Two processes passing at once need no agreement: a
step is idempotent, and every write compares the revision it read.

The steps are `STEPS`, in order. A step is `Step(name, pending, apply)`:

- `pending(conn)` reads, without the write lock, whether there is anything to do;
- `apply(conn)` does it inside the `BEGIN IMMEDIATE` the pass opened and commits,
  and answers how many rows it changed.

What every step promises, because the steps added later lean on it:

1. it is idempotent: a second pass in a row changes nothing;
2. it writes as Valkama's own call, so the history says who and why: the pass
   binds `calls.valkama()` with the step's name as the tool, and a step whose
   writes are recorded under a name of their own binds that one inside
   (the lease expiry's `leases.EXPIRY_TOOL`, one call per item, the return of
   put-off work's `deferral.RETURN_TOOL`, and the round of consent's
   `pending.ROUND_TOOL` and `consent.CANCEL_TOOL`);
3. it changes at most `LIMIT` items in one pass and leaves the rest to the next;
4. it reads the time from `leases.utc_now`, which tests replace.

A step with nothing pending takes no write lock. A store another writer holds is
given up after the connection's busy timeout, which the caller keeps short, and
the step waits for the next pass. A step that fails is rolled back and reported,
and the next step still runs. So does the next item inside a step that settles items one by
one: what failed on one is undone and reported, and the rest is kept (`apart`).
"""

from __future__ import annotations

import sqlite3
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from ..hooks import light
from ..sqlite_snapshot import immediate_write
from . import (
    apart,
    calls,
    closing,
    commits,
    consent,
    deferral,
    leases,
    participation,
    service,
    subscriptions,
    wait_circles,
    waiting,
    watch_scripts,
    watches,
)

#: The most items one step changes in one pass; the next pass takes the rest.
LIMIT = 200

LEASES = "leases"
WAITING = "waiting"
SUBSCRIPTIONS = "subscriptions"
COMMITS = "commits"
RETURNS = "returns"
CIRCLES = "circles"
CONFIRMATIONS = "confirmations"
CONSENT = "consent"
WATCHES = "watches"
OUTCOMES = "outcomes"
FORGOTTEN = "forgotten"
SCRIPTS = "scripts"


@dataclass(frozen=True)
class Step:
    """One step of a pass: its name, whether it has work, and the work."""

    name: str
    pending: Callable[[sqlite3.Connection], bool]
    apply: Callable[[sqlite3.Connection], int]


@dataclass
class Pass:
    """What one pass did, by step name."""

    #: How many rows each step that had work changed.
    changed: dict[str, int] = field(default_factory=dict)
    #: The steps that gave up a store another writer held; they run at the next pass.
    busy: list[str] = field(default_factory=list)
    #: The steps not started because the caller's deadline had passed.
    left: list[str] = field(default_factory=list)
    #: The steps that failed, with the error: each was rolled back, or left out what it could
    #: not carry out and kept the rest (`apart`).
    failures: dict[str, Exception] = field(default_factory=dict)


def run_pass(
    conn: sqlite3.Connection,
    *,
    steps: Sequence[Step] | None = None,
    deadline: float | None = None,
) -> Pass:
    """Run `steps`, `STEPS` unless given, in order, each in its own transaction.

    `conn` must be outside any transaction; how long a step waits for the write
    lock is its busy timeout. With `deadline`, a `time.monotonic()` value, a step
    not started by then is left for the next pass.
    """

    done = Pass()
    for step in STEPS if steps is None else steps:
        if deadline is not None and time.monotonic() >= deadline:
            done.left.append(step.name)
            continue
        try:
            if step.pending(conn):
                done.changed[step.name], failed = _apply(conn, step)
                if failed:
                    done.failures[step.name] = failed[0]
        except sqlite3.OperationalError as error:
            if light.reason(error) == "busy":
                done.busy.append(step.name)
            else:
                done.failures[step.name] = error
        except Exception as error:  # noqa: BLE001 -- reported; the next step still runs
            done.failures[step.name] = error
    return done


def _apply(conn: sqlite3.Connection, step: Step) -> tuple[int, list[Exception]]:
    """How many rows the step changed, and the errors of what it could not carry out."""

    with immediate_write(conn):
        # A step is one write: what it changes under a goal or stage settles at its end.
        with (
            apart.gathered() as failed,
            calls.bind(calls.valkama(), step.name),
            service.marking(conn),
        ):
            changed = step.apply(conn)
    return changed, failed


def _leases_pending(conn: sqlite3.Connection) -> bool:
    found = service.lapsed_holds(conn, settings=participation.load(conn))
    return next(found, None) is not None


def _leases(conn: sqlite3.Connection) -> int:
    return service.expire_leases(conn, limit=LIMIT)


def _waiting_pending(conn: sqlite3.Connection) -> bool:
    return next(waiting.unheard_since(conn, waiting.lapsed(conn)), None) is not None


def _waiting(conn: sqlite3.Connection) -> int:
    return waiting.recover_lapsed(conn, limit=LIMIT)


def _subscriptions_pending(conn: sqlite3.Connection) -> bool:
    return next(subscriptions.lapsed(conn), None) is not None


def _subscriptions(conn: sqlite3.Connection) -> int:
    return subscriptions.expire(conn, limit=LIMIT)


def _commits(conn: sqlite3.Connection) -> int:
    return commits.sweep(conn, limit=LIMIT)


def _returns_pending(conn: sqlite3.Connection) -> bool:
    return bool(deferral.due(conn, deferral.stamp(leases.utc_now()), 1))


def _returns(conn: sqlite3.Connection) -> int:
    return service.return_due(conn, limit=LIMIT)


def _circles_pending(conn: sqlite3.Connection) -> bool:
    return wait_circles.first(conn) is not None


def _circles(conn: sqlite3.Connection) -> int:
    return service.break_circles(conn, limit=LIMIT)


def _watches(conn: sqlite3.Connection) -> int:
    return service.sweep_watches(conn, limit=LIMIT)


def _outcomes_pending(conn: sqlite3.Connection) -> bool:
    return next(service.unseen_outcomes(conn), None) is not None


def _outcomes(conn: sqlite3.Connection) -> int:
    return service.return_unseen(conn, limit=LIMIT)


def _forgotten_pending(conn: sqlite3.Connection) -> bool:
    return next(service.forgotten_blocks(conn), None) is not None


def _forgotten(conn: sqlite3.Connection) -> int:
    return service.return_forgotten(conn, limit=LIMIT)


def _scripts(conn: sqlite3.Connection) -> int:
    return watch_scripts.tidy(conn, LIMIT)


def _confirmations(conn: sqlite3.Connection) -> int:
    return closing.sweep_confirmations(conn, limit=LIMIT)


def _consent(conn: sqlite3.Connection) -> int:
    return consent.sweep(conn, limit=LIMIT)


#: The steps of a pass, in order. The leases go first: the subscriptions of a
#: session lapse by the same rule, and a later step may ask who still holds what.
#: Words a lapsed session left unheard are recovered next (`waiting`), while the
#: subscriptions that make it one of those sessions still stand. Work put off until
#: a day that came, or until an item that closed by a path that did not bring it
#: back, comes back next (`returns`). Work that waits for itself is sent back to an agent then
#: (`circles`), once the returns left only the waits that stand. The watches whose moment,
#: silence or expiry the clock brought end next (`watches`), on the items as the returns left
#: them. Blocked or put-off work nobody holds then goes back on an outcome nobody saw
#: (`outcomes`), whether its watch ended or its holder went first, since both are settled by
#: now, and a blocked task nobody came back to for long goes back for its reason to be checked
#: (`forgotten`).
#: The commit records no client hook took follow,
#: decided by the holds the steps before left (`commits`). Whether anyone still works
#: on a goal or stage awaiting confirmation is asked next (`confirmations`), once the
#: passes before have released whoever does not. A cancel that waits for the sessions
#: whose work it ends is decided last (`consent`), by a day of their silence or by none
#: of them being left to answer, once the leases have said who is still there. The scripts no
#: condition named for a month are forgotten after all of them (`scripts`).
STEPS: tuple[Step, ...] = (
    Step(LEASES, _leases_pending, _leases),
    Step(WAITING, _waiting_pending, _waiting),
    Step(SUBSCRIPTIONS, _subscriptions_pending, _subscriptions),
    Step(RETURNS, _returns_pending, _returns),
    Step(CIRCLES, _circles_pending, _circles),
    Step(WATCHES, watches.pending, _watches),
    Step(OUTCOMES, _outcomes_pending, _outcomes),
    Step(FORGOTTEN, _forgotten_pending, _forgotten),
    Step(COMMITS, commits.sweep_pending, _commits),
    Step(CONFIRMATIONS, closing.pending, _confirmations),
    Step(CONSENT, consent.sweep_pending, _consent),
    Step(SCRIPTS, watch_scripts.untidy, _scripts),
)
