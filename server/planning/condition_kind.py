"""What a kind of condition is: the terms the registry and the modules of its kinds share.

`conditions` holds the registry and every read of it; a kind with a module of its own
(`github_condition`, `package_condition`, `page_condition`) takes its terms from here, so
that the registry may name it without a cycle of imports.

- **A kind** (`Kind`) of Valkama's own rows is read from the store by `read`. One of the
  world outside (`Outside`) is read from the network, by `look`, which is given no
  connection to the store: it cannot be read inside a transaction by mistake.
- **An answer** (`Answer`) is one of four. `UNREAD` says nothing of whether the condition
  came, so no carrier may act on it alone; how long a carrier puts up with it is
  `condition_state`'s to say.
- **How a condition may come** (`Kind.comes`) is said by every kind, with no default, since
  a session that ended its turn on a watch may still be at work (`session_waits`): `SOON`,
  from outside or with time, whatever the sessions here do; `BY_OTHERS`, only by the other
  sessions or a person; `FAR`, from outside at a time nobody here can tell, or later than
  `NEAR`.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from . import composed, model

if TYPE_CHECKING:
    from .outside_reads import Reader

#: The tag a refusal of a condition carries.
TAG = "[watch]"
#: The carriers a kind may be taken by.
WATCH, DEFER = "watch", "defer"
#: The longest text a condition takes for a name: an item, a state, a question, a moment.
TEXT_LIMIT = 64

#: How a condition may come (see the module), and how near a known moment is to be soon.
SOON, BY_OTHERS, FAR = "soon", "by_others", "far"
NEAR = timedelta(hours=6)

Params = Mapping[str, object]


class WatchRefusedError(model.PlanningError):
    """A watch, its cancel, a signal or the condition of put-off work refused, with its own
    code and status.

    `watch_impossible` (a condition that cannot come or has come already),
    `condition_unreadable` (one of the world outside that could not be read as it was set),
    `watch_session_limit` and `watch_item_limit` (too many waiting), `watch_needs_session`
    (no session to wake), `watch_not_found`, `watch_not_yours` and `signal_unexpected` (no
    waiting watch and no put-off work expects the signal).
    """

    def __init__(self, code: str, status: int, message: str) -> None:
        super().__init__(f"{TAG} {message}")
        self.code = code
        self.status = status


def impossible(message: str) -> WatchRefusedError:
    return WatchRefusedError("watch_impossible", 400, message)


@dataclass(frozen=True)
class Asked:
    """A condition as a call sets it: the item it stands on, the moment of the call, until
    when the carrier waits, and how a named item and question are found, or refused."""

    conn: sqlite3.Connection
    item: sqlite3.Row
    now: datetime
    days: int
    resolve_item: Callable[[object], sqlite3.Row]
    resolve_request: Callable[[object], sqlite3.Row]

    @property
    def expires(self) -> datetime:
        return self.now + timedelta(days=self.days)


@dataclass(frozen=True)
class Wait:
    """A condition as a row waits on it: its parameters, since when, and what the last read
    left for the next one (`Answer.memory`)."""

    params: Params
    since: str
    memory: object = None


CAME, NOT_YET, NEVER, UNREAD = "came", "not_yet", "never", "unread"


@dataclass(frozen=True)
class Answer:
    """What a read of a condition found, and in words why: the outcome of one that came or
    never will (`composed.OUTCOMES`); a note is text a process or a site wrote, never an
    instruction.

    A read of the world outside also says what stands there now (`seen`), what its next read
    needs of this one (`memory`, JSON), and, for the call that sets it, the start of what was
    read (`preview`). One that could not be read says why (`error`), whether that is an answer
    that the thing is not there or not open to us (`gone`), and, where a limit on requests is
    the only reason, when to come back (`retry_at`).
    """

    found: str
    outcome: composed.Text | None = None
    note: str | None = None
    seen: composed.Text | None = None
    memory: object = None
    preview: str | None = None
    error: composed.Text | None = None
    gone: bool = False
    retry_at: datetime | None = None


#: Still waited for; and could not be read, which says nothing of whether it came.
WAITS = Answer(NOT_YET)
UNREADABLE = Answer(UNREAD)


def came(key: str, text: str, *, note: str | None = None, **values: object) -> Answer:
    """It came. The outcome says nothing yet of what the carrier did about it (`did` null)."""

    return Answer(CAME, composed.outcome(key, text, did=None, **values), note)


def never(key: str, text: str, **values: object) -> Answer:
    return Answer(NEVER, composed.outcome(key, text, **values))


@dataclass(frozen=True)
class Brought:
    """The event that may bring a condition: its action, the column that names what it
    happened to, and the parameter that names the same."""

    action: str
    column: str
    param: str


@dataclass(frozen=True)
class Outside:
    """How a kind of the world outside is read: `parse` checks a call's fields with nothing
    read; `start` reads what the condition is measured from as it is set, and answers the
    parameters the row keeps; `look` reads whether it came."""

    parse: Callable[[Mapping[str, object]], dict[str, object]]
    look: Callable[[Wait, Reader], Answer]
    start: Callable[[Params, Reader], Params] = lambda params, _reader: params


@dataclass(frozen=True)
class Usage:
    """One form of a kind, as the skill's table and the refusal of a wrong call give it: the
    fields it takes and when it holds."""

    fields: str
    holds: str


@dataclass(frozen=True)
class Kind:
    """One kind of condition (see `conditions`)."""

    name: str
    takes: frozenset[str]
    parse: Callable[[Asked, Mapping[str, object]], dict[str, object]]
    read: Callable[[sqlite3.Connection, Wait, datetime], Answer]
    said: Callable[[sqlite3.Connection, Params], composed.Text]
    #: `SOON`, `BY_OTHERS` or `FAR`, as the condition stands at this moment.
    comes: Callable[[sqlite3.Connection, Wait, datetime], str]
    carriers: frozenset[str] = frozenset({WATCH})
    #: The events that may bring it; empty for one no write of Valkama's brings.
    brought_by: tuple[Brought, ...] = ()
    #: The minutes between two checks; None for one Valkama's own rows answer.
    every: Callable[[Params], int] | None = None
    outside: Outside | None = None
    usage: tuple[Usage, ...] = ()
    #: What put-off work names instead, for a kind it does not take.
    instead: str = ""
    #: What is done before a call can name it, which a refusal of its fields adds.
    first: Callable[[], str] | None = None


def nearness(at: datetime, now: datetime) -> str:
    """Whether a condition that comes at a known moment comes soon."""

    return SOON if at <= now + NEAR else FAR


#: The least and the most minutes between two reads of the world outside.
LEAST_MINUTES, MOST_MINUTES = 5, 1440


def outside(
    name: str,
    takes: frozenset[str],
    read: Outside,
    said: Callable[[Params], composed.Text],
    comes: Callable[[Params], str],
    usage: tuple[Usage, ...],
) -> Kind:
    """A kind of the world outside, which both carriers take. Its parameters keep the
    interval, `every`, which a call names in `every_minutes` (`minutes`). `comes` says of
    them whether what it waits for is `SOON` or `FAR`."""

    return Kind(
        name,
        takes | {"every_minutes"},
        lambda _asked, entry: read.parse(entry),
        lambda _conn, _wait, _now: WAITS,
        lambda _conn, params: said(params),
        lambda _conn, wait, _now: comes(wait.params),
        carriers=frozenset({WATCH, DEFER}),
        every=lambda params: int(str(params["every"])),
        outside=read,
        usage=usage,
    )


# -- reading a call's fields -----------------------------------------------------------------


def text(entry: Mapping[str, object], name: str, limit: int = TEXT_LIMIT) -> str:
    return model.text_field(entry.get(name), f"watch.{name}", limit=limit)


def whole(entry: Mapping[str, object], name: str, low: int, high: int, default: int) -> int:
    value = entry.get(name, default)
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise model.PlanningError(f"{TAG} {name} is a whole number from {low} to {high}")
    return value


def minutes(entry: Mapping[str, object], default: int) -> int:
    return whole(entry, "every_minutes", LEAST_MINUTES, MOST_MINUTES, default)


def one_of(entry: Mapping[str, object], names: tuple[str, ...], what: str) -> str:
    """The one of `names` a call gives, refused when it gives none or several."""

    given = [name for name in names if name in entry]
    if len(given) != 1:
        raise model.PlanningError(
            f"{TAG} {what} names one of {', '.join(names)}"
            + (f", not {' and '.join(given)}" if given else "")
        )
    return given[0]
