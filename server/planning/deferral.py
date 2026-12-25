"""Putting work off: the condition it comes back on, and who waits on what.

An item is put off until a day, a time, a count of new comments, a count or a day or
time whichever comes first, or another item's close (`defer`), and it stands in a
deferred state for exactly as long as a row of `work_item_deferrals` holds that
condition. The row is the condition; the state is where the item stands.
Nothing here changes a state: the service moves the item and calls this module for
the row in the same write.

- **Until.** `moment` reads a day (`YYYY-MM-DD`, coming back at 00:00 UTC) or a time
  with its zone, and refuses one that has passed. `until` reads those, a count of new
  comments (`3 comments`) and a count with a moment joined by `or`, in either order
  (`2026-12-01 or 3 comments`); anything else names an item, which the service
  resolves and `check_item` holds to being open, another item, and not one that waits
  for the put-off item itself, through any chain of put-offs, `blocks` links and goals
  (`wait_circles`): a condition on it would never come.
- **The count.** Every comment and reply written on the item after the condition was
  set counts, a person's or an agent's: `put` keeps the newest comment's id then, and
  the count reads the item's comments after it. A comment goes only with its item, so
  the count never falls. The write of a comment asks `due` about its item as it ends,
  after any move of the same write, and the sweep's `returns` step reads every count
  again, so no comment is missed; the condition comes once, as every other does.
- **The row.** `put` sets it, `clear` takes it away with the move out of the deferred
  state, `held` and `restore` keep it across a failed launch's put-back, and `repoint`
  sends the waiting of a merged item to the item it merged into.
- **Beside it** the row may hold one condition of the registry (`When`), whose coming, or
  the certainty that it will not, brings the work back before `until` does, what is done once
  the work comes back (`Then`) and the acceptance the item had as it was put off (`Accepted`).
  `put_off_returns` reads the last two and says where the work goes. This module carries
  the three across `held` and `restore` with the rest.
- **Coming back.** `waiting` names who waits on items that close or go, and `due`
  what the clock or a close the service did not see has brought; `reach` marks a
  condition that came for an item the owner is asked about instead
  (`questions.acceptance_asked` finds that question).
- **What it came back with.** `returned_with` keeps, beside the `returned` event, the key and
  the values its words are made of, as a watch's own row does (`composed.OUTCOMES`);
  `wait_outcomes` shows it on the item, and `came_with` reads an event that has none.
- **Reading.** `record` is the item's `deferred` field and `card` its short form on the
  card.

A read writes nothing: a condition whose day has come still stands until the sweep's
`returns` step, the take-next path or a write brings the item back.

This module sits below the read model and the service, as `closing` does: it imports
neither (`pyproject.toml` holds the direction), and nothing else reads the row.
"""

from __future__ import annotations

import dataclasses
import json
import re
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime

from .. import utc
from . import calls, composed, leases, model, wait_circles

#: The longest `until` a caller may write: a day, a time, a count or a reference.
UNTIL_LIMIT = 64
#: The tag of a refusal of putting work off.
TAG = "deferral"
#: What is done once the work comes back: it goes back to work, or the owner is asked
#: whether to do it.
WORK, ASK = THEN = ("work", "ask")
#: The purpose of the question the owner is asked when the condition of work put off has
#: come and the work does not go back by itself (`put_off_returns`).
RETURN = "return"
#: The tool Valkama's own call that brings put-off work back is recorded under.
RETURN_TOOL = "deferral-return"
#: Who that call names as its author: Valkama, as the lease expiry does.
AUTHOR = leases.EXPIRY_AUTHOR
#: Why work came back, as the `returned` event says it: the last three name an item.
DATE = "date"
COMMENTS = "comments"
DELETED = "deleted"
#: The condition of the registry it waited for came, or never will.
WHEN = "condition"
CLOSES = ("completed", "cancelled", DELETED)
#: The wait closed on itself (`wait_circles`): the sweep sent the work back to an agent.
CIRCLE = "circle"
#: Bringing it back kept failing by a fault of Valkama's own.
BROKEN = "broken"
#: What brings work back to an agent without its condition having come.
FOR_AGENTS = frozenset({CIRCLE, BROKEN})
#: The most new comments a condition counts to; the store's CHECK holds the same.
COMMENTS_MOST = 999

_DAY = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_TIME = re.compile(r"^\d{4}-\d{2}-\d{2}T")
_COUNT = re.compile(r"^(\d{1,4}) comments?$")
#: What joins a count and a moment, whichever comes first.
_EITHER = " or "

#: Every column of the condition but the item and `reached_at`, in the order of the values
#: `put` gives: the wait itself, then `When` with its last check, `Then` and `Accepted`.
_COLUMNS = (
    *("until_at", "until_item_id", "until_comments", "comments_after", "reason", "call_id"),
    *("since", "condition", "params", "condition_since", "seen", "checked_at", "next_check_at"),
    *("check_error", "check_error_since", "check_failures", "then_action", "then_call"),
    *("accepted_basis", "accepted_at"),
)
_PUT = (
    f"INSERT INTO work_item_deferrals(work_item_id, {', '.join(_COLUMNS)})"
    f" VALUES(?{',?' * len(_COLUMNS)}) ON CONFLICT(work_item_id) DO UPDATE SET"
    " reached_at = CASE WHEN ? THEN reached_at END, "
    + ", ".join(f"{column} = excluded.{column}" for column in _COLUMNS)
)
#: An item's condition with what its field shows: the item it waits on by reference,
#: and who set it, by the author of that call's first event on the item and its session.
_RECORD = (
    "SELECT d.until_at, d.until_comments, d.reason, d.since, d.reached_at, d.then_action,"
    " p.key, w.number,"
    " (SELECT e.author FROM work_item_events e WHERE e.work_item_id = d.work_item_id"
    "  AND e.call_id = d.call_id ORDER BY e.id LIMIT 1), c.session_id"
    " FROM work_item_deferrals d"
    " LEFT JOIN work_items w ON w.work_item_id = d.until_item_id"
    " LEFT JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
    " LEFT JOIN execution_events c ON c.id = d.call_id WHERE d.work_item_id = ?"
)
#: The items waiting on any of the items named, as one JSON array, by space and number.
_WAITING = (
    "SELECT d.work_item_id, d.until_item_id FROM work_item_deferrals d"
    " JOIN work_items i ON i.work_item_id = d.work_item_id"
    " WHERE d.until_item_id IN (SELECT value FROM json_each(?))"
    " ORDER BY i.planning_space_id, i.number"
)
#: The same, with what a cancel list shows of each and of the item it waits on.
_DEPENDENTS = (
    "SELECT i.work_item_id, i.title, i.kind, i.parent_id, p.key, i.number, wp.key, w.number"
    " FROM work_item_deferrals d JOIN work_items i ON i.work_item_id = d.work_item_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " JOIN work_items w ON w.work_item_id = d.until_item_id"
    " JOIN planning_spaces wp ON wp.planning_space_id = w.planning_space_id"
    " WHERE d.until_item_id IN (SELECT value FROM json_each(?))"
)
#: The conditions that came and were not yet acted on: a moment that passed, a count of
#: comments reached, a condition of the registry that came before the row was set back, or an
#: item that closed by a path that did not bring its waiting back. One whose return failed
#: waits for its next try (`condition_state.not_returned`).
_DUE = (
    "SELECT work_item_id, until_at, until_item_id, until_comments, category, arrived FROM ("
    " SELECT d.work_item_id, d.until_at, d.until_item_id, d.until_comments, d.reached_at,"
    " s.category, s.is_terminal, i.planning_space_id, i.number,"
    " json_type(d.seen, '$.came') IS NOT NULL AS arrived,"
    " d.condition IS NULL AND d.check_failures > 0 AND d.next_check_at > ? AS later,"
    " (SELECT COUNT(*) FROM work_item_comments c WHERE c.work_item_id = d.work_item_id"
    "  AND c.id > d.comments_after) AS counted"
    " FROM work_item_deferrals d JOIN work_items i ON i.work_item_id = d.work_item_id"
    " LEFT JOIN work_items w ON w.work_item_id = d.until_item_id"
    " LEFT JOIN workflow_states s ON s.state_id = w.state_id)"
    " WHERE reached_at IS NULL AND NOT later"
    " AND (until_at <= ? OR is_terminal = 1 OR counted >= until_comments OR arrived)"
    " AND (? IS NULL OR planning_space_id = ?) AND (? IS NULL OR work_item_id = ?)"
    " ORDER BY planning_space_id, number LIMIT ?"
)


@dataclass(frozen=True)
class Checked:
    """How the last checks of a condition went, as both carriers' rows keep it
    (`store._CHECKED`): what was seen and when, when it is read next, and the reads that fail."""

    seen: str | None = None
    checked_at: str | None = None
    next_check_at: str | None = None
    error: str | None = None
    error_since: str | None = None
    failures: int = 0


@dataclass(frozen=True)
class When:
    """The condition of the registry put-off work waits for beside `until`: its kind, its
    parameters as JSON, since when, and how its checks went."""

    condition: str
    params: str
    since: str
    checked: Checked = field(default_factory=Checked)

    def read_params(self) -> dict[str, object]:
        found: dict[str, object] = json.loads(self.params)
        return found


@dataclass(frozen=True)
class Then:
    """What is done once the work comes back, and the call that chose it."""

    action: str
    call_id: int | None


@dataclass(frozen=True)
class Accepted:
    """The acceptance an item had as it was put off, which it holds none of meanwhile."""

    basis: str
    at: str | None


@dataclass(frozen=True)
class Held:
    """A condition as its row holds it, kept across a write that takes it away and back."""

    until_at: str | None
    until_item_id: str | None
    until_comments: int | None
    comments_after: int | None
    reason: str
    call_id: int | None
    since: str
    when: When | None = None
    then: Then | None = None
    accepted: Accepted | None = None


@dataclass(frozen=True)
class Due:
    """A condition that came: the item put off, why it comes back, and the item it waited
    on, the moment or the count of comments. One of the registry (`WHEN`) says its `outcome`
    and the untrusted `note` that came with it; None there where the row kept them."""

    work_item_id: str
    because: str
    until_item_id: str | None
    until_at: str | None
    until_comments: int | None = None
    outcome: composed.Text | None = None
    note: str | None = None


@dataclass(frozen=True)
class Until:
    """A condition `until` names that is no item: the moment, the count of new comments,
    or both, whichever comes first."""

    until_at: str | None
    comments: int | None

    def said(self) -> str:
        """How a person reads it: `2026-12-01`, `3 comments`, `2026-12-01 or 3 comments`."""

        parts = [] if self.until_at is None else [said(self.until_at)]
        if self.comments is not None:
            parts.append(comments_said(self.comments))
        return _EITHER.join(parts)


def stamp(moment: datetime) -> str:
    """A moment as the store writes it: ISO 8601, UTC, to the second."""

    return utc.seconds(moment)


def moment(until: str, now: datetime) -> str | None:
    """The moment `until` names, as stored, or None when it names no day or time.

    A day comes back at 00:00 UTC; a time names its zone. A moment that is not after
    `now` is refused: the work would be put off until something that has happened.
    """

    day = _DAY.match(until)
    if day is not None:
        try:
            found = datetime(int(day[1]), int(day[2]), int(day[3]), tzinfo=UTC)
        except ValueError as error:
            raise model.PlanningError(f"[{TAG}] {until} is no day of the calendar") from error
    elif _TIME.match(until):
        try:
            found = utc.parse(until)
        except ValueError as error:
            raise model.PlanningError(
                f"[{TAG}] {until} is no time: send a day YYYY-MM-DD, or a time with its zone"
                " such as 2026-12-01T09:00:00Z"
            ) from error
        if found.tzinfo is None:
            raise model.PlanningError(
                f"[{TAG}] {until} names no zone: a time is read in its zone, such as"
                " 2026-12-01T09:00:00Z"
            )
    else:
        return None
    if found <= now:
        raise model.PlanningError(
            f"[{TAG}] {until} has come already: put work off until a day or time to come"
        )
    return stamp(found)


def said(until_at: str) -> str:
    """A stored moment as a person reads it: the day alone when it is the day's start."""

    return until_at[:10] if until_at.endswith("T00:00:00Z") else until_at


def comments_said(count: int) -> str:
    """A count of new comments as `until` names it: `1 comment`, `3 comments`."""

    return f"{count} comment" if count == 1 else f"{count} comments"


#: The forms `until` takes, in the words a refusal gives them: a day, a time, a count,
#: both, or an item's reference.
FORMS = (
    "a day YYYY-MM-DD, a time with its zone such as 2026-12-01T09:00:00Z, a count such as"
    " 3 comments, a count or a day such as 2026-12-01 or 3 comments, or an item's reference"
)

#: What a condition joined by ` or ` that is not one count and one moment is refused with.
_ONE_OR_BOTH = (
    "is no condition: join one count and one day or time, such as 2026-12-01 or 3 comments"
)


def until(text: str, now: datetime) -> Until | None:
    """The moment, the count of new comments or both that `text` names, or None when it
    names none of them, which leaves an item's reference.

    A count is `3 comments` (`1 comment`), from 1 to `COMMENTS_MOST`; a count and a
    moment are joined by ` or `, in either order, and the work comes back on whichever
    comes first. A count goes with no item, and two moments or two counts are no
    condition: each is refused, as `moment` refuses a moment that is not one.
    """

    parts = text.split(_EITHER)
    if len(parts) > 2:
        raise model.PlanningError(f"[{TAG}] until {text} {_ONE_OR_BOTH}")
    counts = [_count(part) for part in parts]
    if len(parts) == 1:
        if counts[0] is not None:
            return Until(None, counts[0])
        at = moment(text, now)
        return None if at is None else Until(at, None)
    found = [count for count in counts if count is not None]
    if len(found) != 1:
        raise model.PlanningError(f"[{TAG}] until {text} {_ONE_OR_BOTH}")
    at = moment(parts[1] if counts[0] is not None else parts[0], now)
    if at is None:
        raise model.PlanningError(
            f"[{TAG}] until {text}: a count of comments goes with a day or a time, not with"
            " an item; put it off until the item alone, or until the count"
        )
    return Until(at, found[0])


def _count(part: str) -> int | None:
    """The count of new comments `part` names, or None when it names none."""

    found = _COUNT.match(part)
    if found is None:
        return None
    count = int(found[1])
    if not 1 <= count <= COMMENTS_MOST:
        raise model.PlanningError(
            f"[{TAG}] {part} is no count: count 1 to {COMMENTS_MOST} new comments"
        )
    return count


def check_item(conn: sqlite3.Connection, item: sqlite3.Row, until: sqlite3.Row) -> None:
    """Refuse an item `item` cannot wait on: itself, a closed one, or one that waits for it."""

    waited = reference(conn, str(until["work_item_id"]))
    if str(until["work_item_id"]) == str(item["work_item_id"]):
        raise model.PlanningError(f"[{TAG}] {waited} cannot wait on itself")
    if _closed(conn, str(until["state_id"])):
        raise model.PlanningError(
            f"[{TAG}] {waited} is closed already: name an open item, or a day"
        )
    wait_circles.refuse(
        conn, wait_circles.Change(str(item["work_item_id"]), until=str(until["work_item_id"]))
    )


def put(
    conn: sqlite3.Connection,
    work_item_id: str,
    *,
    until_at: str | None,
    until_item_id: str | None,
    reason: str,
    call_id: int | None,
    since: str,
    until_comments: int | None = None,
    comments_after: int | None = None,
    when: When | None = None,
    then: Then | None = None,
    accepted: Accepted | None = None,
    came: bool = False,
) -> None:
    """Set the item's condition, replacing the whole of one it had: not yet come.

    A count starts now, after the item's newest comment, unless `comments_after` names
    where it started, as a condition set back does. `came` keeps the moment the one it had
    came, for a write that leaves that one standing and the owner's question about it open.
    """

    if until_comments is not None and comments_after is None:
        comments_after = int(
            conn.execute(
                "SELECT COALESCE(MAX(id), 0) FROM work_item_comments WHERE work_item_id = ?",
                (work_item_id,),
            ).fetchone()[0]
        )
    conn.execute(
        _PUT,
        (
            work_item_id,
            until_at,
            until_item_id,
            until_comments,
            comments_after,
            reason,
            call_id,
            since,
            *_when(when),
            *((None, None) if then is None else (then.action, then.call_id)),
            *((None, None) if accepted is None else (accepted.basis, accepted.at)),
            came,
        ),
    )


def to_work(accepted: Accepted | None) -> Held:
    """A condition that sends work back by itself, on `accepted`, as one written now would."""

    return Held(None, None, None, None, "", None, "", then=Then(WORK, None), accepted=accepted)


def chosen_by_owner(conn: sqlite3.Connection, then: Then | None) -> bool:
    """Whether a person chose what is done once the work comes back: in the form, or by the
    answer that put it off."""

    if then is None or then.call_id is None:
        return False
    found = conn.execute(
        "SELECT identity_source FROM execution_events WHERE id = ?", (then.call_id,)
    ).fetchone()
    return found is not None and found[0] == calls.BROWSER


def _when(when: When | None) -> tuple[object, ...]:
    checked = Checked() if when is None else when.checked
    return (
        *((None, None, None) if when is None else (when.condition, when.params, when.since)),
        *dataclasses.astuple(checked),
    )


def held(conn: sqlite3.Connection, work_item_id: str) -> Held | None:
    """The item's condition as its row holds it, or None; a store with no table has none."""

    try:
        found = conn.execute(
            f"SELECT {', '.join(_COLUMNS)} FROM work_item_deferrals WHERE work_item_id = ?",  # noqa: S608 - constant columns
            (work_item_id,),
        ).fetchone()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return None
    if found is None:
        return None
    until_at, until_item, counted, after, reason, call, since, *rest = found
    condition, params, set_at, *checked, action, chosen, basis, at = rest
    return Held(
        until_at,
        until_item,
        None if counted is None else int(counted),
        None if after is None else int(after),
        str(reason),
        None if call is None else int(call),
        str(since),
        when=None if condition is None else When(condition, params, set_at, Checked(*checked)),
        then=None if action is None else Then(action, chosen),
        accepted=None if basis is None else Accepted(basis, at),
    )


def restore(conn: sqlite3.Connection, work_item_id: str, kept: Held) -> None:
    """Set a condition back as it was, under the call that set it, not yet come.

    A condition that had come is set back as one that has not: the question its coming
    asked ended with the write that took it away, and the next pass asks again. A count
    keeps where it started.
    """

    put(
        conn,
        work_item_id,
        until_at=kept.until_at,
        until_item_id=kept.until_item_id,
        reason=kept.reason,
        call_id=kept.call_id,
        since=kept.since,
        until_comments=kept.until_comments,
        comments_after=kept.comments_after,
        when=kept.when,
        then=kept.then,
        accepted=kept.accepted,
    )


def follow_ask(
    conn: sqlite3.Connection, merged: str, survivor: str, *, asked: bool, call_id: int | None
) -> None:
    """Have the put-off item `survivor` ask the owner first where `merged`, folded into it, was
    to, or where they are `asked` about it now, chosen then by the call `call_id`.

    A choice moves with the call that made it, so the owner's stays theirs
    (`chosen_by_owner`); a survivor that asks already keeps its own choice, unless only the
    merged item's is the owner's.
    """

    kept, standing = held(conn, merged), held(conn, survivor)
    if kept is None or standing is None:
        return
    chosen = kept.then if kept.then is not None and kept.then.action == ASK else None
    if chosen is None and asked:
        chosen = Then(ASK, call_id)
    if chosen is None:
        return
    asks = standing.then is not None and standing.then.action == ASK
    if asks and (chosen_by_owner(conn, standing.then) or not chosen_by_owner(conn, chosen)):
        return
    conn.execute(
        "UPDATE work_item_deferrals SET then_action = ?, then_call = ? WHERE work_item_id = ?",
        (chosen.action, chosen.call_id, survivor),
    )


def take_when(conn: sqlite3.Connection, survivor: str, when: When) -> bool:
    """Have the put-off item `survivor` wait beside its `until` for the condition of an item
    folded into it; whether it does. One that waits for a condition of its own keeps that
    alone, since it holds one, and one whose wait is over takes none."""

    changed = conn.execute(
        "UPDATE work_item_deferrals SET condition = ?, params = ?, condition_since = ?, seen = ?,"
        " checked_at = ?, next_check_at = ?, check_error = ?, check_error_since = ?,"
        " check_failures = ? WHERE work_item_id = ? AND condition IS NULL AND reached_at IS NULL",
        (*_when(when), survivor),
    )
    return changed.rowcount == 1


def clear(conn: sqlite3.Connection, work_item_id: str) -> None:
    """Take the item's condition away: it left the deferred state."""

    conn.execute("DELETE FROM work_item_deferrals WHERE work_item_id = ?", (work_item_id,))


def repoint(conn: sqlite3.Connection, merged: str, survivor: str, involved: set[str]) -> int:
    """Make what waits on `merged` wait on `survivor`, which now holds its work.

    An item of the merge itself is left as it is: it would wait on itself, and the
    merged item's close brings it back instead. Answers how many conditions moved.
    """

    moved = 0
    for identity, _until in conn.execute(_WAITING, (json.dumps([merged]),)).fetchall():
        if str(identity) in involved:
            continue
        conn.execute(
            "UPDATE work_item_deferrals SET until_item_id = ? WHERE work_item_id = ?",
            (survivor, str(identity)),
        )
        moved += 1
    return moved


def waiting(conn: sqlite3.Connection, items: Iterable[str]) -> list[tuple[str, str]]:
    """Each item waiting on one of `items`, with the item it waits on, by space and number."""

    named = json.dumps(sorted(set(items)))
    return [(str(row[0]), str(row[1])) for row in conn.execute(_WAITING, (named,))]


def dependents(conn: sqlite3.Connection, items: Iterable[str]) -> list[tuple]:
    """The items waiting on one of `items`, as a cancel list names them: id, title, kind,
    parent, space key and number, and the key and number of the item each waits on."""

    named = json.dumps(sorted(set(items)))
    try:
        return [tuple(row) for row in conn.execute(_DEPENDENTS, (named,))]
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return []


def due(
    conn: sqlite3.Connection,
    at: str,
    limit: int,
    *,
    space_id: str | None = None,
    work_item_id: str | None = None,
) -> list[Due]:
    """The conditions that came by `at` and were not acted on, at most `limit`, in order,
    of one space's items when `space_id` names it, of one item when `work_item_id` does.

    A moment that passed comes back by `date`, before a count reached with it: the write
    of a comment reads its count at once, so a count still unread when its moment has
    passed came after it. A count reached comes back by `comments`; an item that closed
    by a path that did not bring its waiting back -- none does, but a store may hold
    one -- by the way it closed.
    """

    try:
        rows = conn.execute(
            _DUE, (at, at, space_id, space_id, work_item_id, work_item_id, limit)
        ).fetchall()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return []
    found = []
    for identity, until_at, until_item, counted, category, arrived in rows:
        if arrived:
            because = WHEN
        elif until_at is not None and until_at <= at:
            because = DATE
        elif until_item is None:
            because = COMMENTS
        else:
            because = str(category)
        count = None if counted is None else int(counted)
        found.append(Due(str(identity), because, until_item, until_at, count))
    return found


def checked(conn: sqlite3.Connection, work_item_id: str) -> Checked | None:
    """How the last reads of the item's condition went, or the last tries to bring it back;
    None for an item with none."""

    found = conn.execute(
        "SELECT seen, checked_at, next_check_at, check_error, check_error_since, check_failures"
        " FROM work_item_deferrals WHERE work_item_id = ?",
        (work_item_id,),
    ).fetchone()
    return None if found is None else Checked(*found)


def came(conn: sqlite3.Connection, work_item_id: str) -> bool:
    """Whether the item's condition came already and the owner was asked about it then."""

    found = conn.execute(
        "SELECT reached_at FROM work_item_deferrals WHERE work_item_id = ?", (work_item_id,)
    ).fetchone()
    return found is not None and found[0] is not None


def reach(conn: sqlite3.Connection, work_item_id: str, at: str, *, gone: bool = False) -> bool:
    """The condition came at `at`, and the owner is asked instead of the item coming
    back; whether it came only now.

    A condition that came before keeps that moment: the owner was asked then, and
    the item it waits on closing again, or going, asks nothing new. `gone` says
    that item is being deleted: the row then keeps the moment the condition came in
    place of the item, which it can no longer name.
    """

    before = came(conn, work_item_id)
    if gone:
        # Every right-hand side reads the row as it stood before this statement.
        conn.execute(
            "UPDATE work_item_deferrals SET reached_at = COALESCE(reached_at, ?),"
            " until_at = COALESCE(reached_at, ?), until_item_id = NULL WHERE work_item_id = ?",
            (at, at, work_item_id),
        )
    elif not before:
        conn.execute(
            "UPDATE work_item_deferrals SET reached_at = ? WHERE work_item_id = ?",
            (at, work_item_id),
        )
    return not before


def let_go(conn: sqlite3.Connection, work_item_id: str, at: str) -> None:
    """Have the condition name the moment `at` in place of the item it waited on, which is
    being deleted: it came then, and the sweep brings the work back."""

    conn.execute(
        "UPDATE work_item_deferrals SET until_at = ?, until_item_id = NULL"
        " WHERE work_item_id = ? AND until_item_id IS NOT NULL",
        (at, work_item_id),
    )


def record(conn: sqlite3.Connection, work_item_id: str) -> dict | None:
    """The item's `deferred` field: the condition, why and since when, who set it, and
    when it came; None for an item with none.

    `until` is the moment and `until_comments` the count of new comments, either or both,
    or `until_item` the item's reference alone; `by`
    the author and the session of the call that set it, as the history names them; `then`
    what was chosen to be done once it comes back, None on work put off before that was.
    """

    try:
        found = conn.execute(_RECORD, (work_item_id,)).fetchone()
    except sqlite3.OperationalError as error:
        if "no such table" not in str(error):
            raise
        return None
    if found is None:
        return None
    until_at, counted, reason, since, reached_at, then, key, number, author, session = found
    return {
        "until": until_at,
        "until_item": None if key is None else model.human_id(str(key), int(number)),
        "until_comments": None if counted is None else int(counted),
        "reason": reason,
        "since": since,
        "by": {"author": author, "session_id": session},
        "reached_at": reached_at,
        "then": then,
    }


#: The fields of `deferred` the card carries: when or on what it comes back (`when`, the
#: condition of the registry beside its `until`, added by the read model), whether
#: that came, what was chosen to be done then and what will be. Why, and who put it off, are
#: read with the events part.
CARD_DEFERRED = (
    *("until", "until_item", "until_comments", "when", "reached_at", "then", "comes_back"),
)


def card(found: dict) -> dict:
    """The `deferred` field as the card carries it."""

    return {name: found[name] for name in CARD_DEFERRED}


def came_with(detail: str) -> composed.Text | None:
    """What a `returned` event of a build that kept no key beside it says, from its own line;
    None for a line of another form."""

    because, _space, rest = detail.partition(" ")
    if because == DATE and rest:
        return composed.outcome("put_off_date", detail, until=rest)
    if because == COMMENTS and rest.isdigit():
        return composed.outcome("put_off_comments", detail, comments=int(rest))
    if because in CLOSES and rest:
        return composed.outcome("put_off_item", detail, reference=rest, how=because)
    return None


def because_text(due: Due, item: str | None) -> composed.Text:
    """Why work came back: as its `returned` event says it, `date 2026-12-01`, `comments 3`
    or `completed MAIN-12`, with the key and values the interface says it from. A condition of
    the registry says its own outcome, whose key is that kind's."""

    if due.outcome is not None:
        return due.outcome
    if due.because == DATE:
        moment = said(str(due.until_at))
        return composed.outcome("put_off_date", f"{DATE} {moment}", until=moment)
    if due.because == COMMENTS:
        count = due.until_comments
        return composed.outcome("put_off_comments", f"{COMMENTS} {count}", comments=count)
    return composed.outcome(
        "put_off_item", f"{due.because} {item}", reference=item, how=due.because
    )


def returned_with(
    conn: sqlite3.Connection, event_id: int, came: composed.Text, note: str | None = None
) -> None:
    """Keep what the work came back with beside `event_id`, its `returned` event, and the
    untrusted text that came with it."""

    conn.execute(
        "INSERT INTO work_item_return_outcomes(event_id, outcome_key, outcome_values, note)"
        " VALUES (?, ?, ?, ?)",
        (event_id, came.key, model.dumps(dict(came.values)), note),
    )


def whens(conn: sqlite3.Connection) -> list[tuple[str, When]]:
    """The put-off work that waits for a condition of the registry the owner was not asked
    about yet, by its item, the longest waiting first."""

    rows = conn.execute(
        "SELECT work_item_id FROM work_item_deferrals WHERE condition IS NOT NULL"
        " AND reached_at IS NULL ORDER BY condition_since, work_item_id"
    ).fetchall()
    found = ((str(row[0]), held(conn, str(row[0]))) for row in rows)
    return [(item, one.when) for item, one in found if one is not None and one.when is not None]


def note_check(conn: sqlite3.Connection, work_item_id: str, checked: Checked) -> None:
    """Keep how a check of the item's condition went."""

    conn.execute(
        "UPDATE work_item_deferrals SET seen = ?, checked_at = ?, next_check_at = ?,"
        " check_error = ?, check_error_since = ?, check_failures = ? WHERE work_item_id = ?",
        (*dataclasses.astuple(checked), work_item_id),
    )


def reference(conn: sqlite3.Connection, identity: str) -> str:
    """An item's reference by its id, for the words of a condition."""

    found = conn.execute(
        "SELECT p.key, i.number FROM work_items i JOIN planning_spaces p"
        " ON p.planning_space_id = i.planning_space_id WHERE i.work_item_id = ?",
        (identity,),
    ).fetchone()
    return model.human_id(str(found[0]), int(found[1]))


def _closed(conn: sqlite3.Connection, state_id: str) -> bool:
    found = conn.execute(
        "SELECT is_terminal FROM workflow_states WHERE state_id = ?", (state_id,)
    ).fetchone()
    return found is not None and bool(found[0])
