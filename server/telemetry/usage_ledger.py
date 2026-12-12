"""One run's segments: which item each stretch goes to, and which tokens it carries.

The item depends on what comes next: inside a turn a stretch goes to the agent's next
write, so it is not known when the stretch is measured. Nothing waits for it. Every row
is written at once under the item the rule gives so far, marked `provisional`, and:

- a write moves every provisional row of its turn to its own item and closes them; the
  rows after it start under the same item, since a turn's last write is what they go to
  unless another one follows;
- a new turn closes what is left. A turn with no write keeps the item it started with:
  the agent's last write before it, or else what `fallback` says at its start.
- a turn that started with no item at all (no write before it, and `fallback` named
  none) is placed by `fallback` at the latest moment read while it runs, again at the end
  of every chunk, and settled by `fallback` at its last moment when the next turn starts.

So a row of a turn still running always names an item, and a later pass changes it in
the same transaction that moves the reading place: no row is ever read twice or lost.
Where a reader's passes ended changes nothing: two readings that reach the same place
give the same rows, whatever chunks they took.

Tokens: a request is written as many records, and each holds its usage so far, so what a
record adds is its difference from the previous one, and the sum is what the last one
says, for each part of it apart (`Part.key`: the executor's, and each advisor's even when
it runs the executor's model). A request seen before and no longer open is a replay and
adds nothing.

Given a `usage_context.Context`, each row also holds what its tokens were in the model's
context: a new request is laid out over the context when its first record comes, and every
record's tokens and cost go to the row's `split` as they go to the row, made whole by the row
(`Row.parts`). The store keeps them whole, a row of `usage_context_parts` per part, written
with the segment in the same transaction (`write_rows`), and each skill's share of the
listing by version (`write_listing_shares`). A provisional row read back from the store
for the next chunk takes its split from the memo the chunk before left (`Ledger.memo`), in
fractions as it was, so a row a turn continues in a later chunk carries the parts of all
its requests: a run read in chunks gives the parts one read at once gives. A row whose
memo kept no split, written by a reader before parts were kept, holds its tokens so far
as `unattributed`, the transcript not read again (`Split.unread`).

A skill's window is what the requests made while it ran spent: each request from the record
that brings its call into the context (`usage_sources.CALL`, `Ledger.see`) to the end of its
turn, which is where the next one starts (`new_turn`), and every request of a subagent
launched within it. A request counts in every window open when it is made, so windows
overlap one another and the parts, and add up with neither. Each row keeps its windows
(`Row.windows`), written beside its parts (`write_rows`), a row of `usage_skill_windows` per
skill. A subagent's run is a run of its own, so its whole work goes to the windows its launch
was made in (`Ledger.inherited`): the main run keeps, by the subagent's id, the windows each
in-window launch was made in (`Ledger.launched`), the subagent's reading looks itself up there
(`launched_in`), and a subagent read before its launch's result was keeps none and is read
again once it is (`mark_inheritors`). A provisional row read back takes its windows from the
memo, as it takes its split.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import sqlite3
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING

from ..planning import ladder
from . import liveness
from .usage_context import MICROS, Split
from .usage_prices import PRICE_BOOK
from .usage_sources import CALL, SKILL
from .usage_steps import ADVISOR_MODEL, AGENT, EFFORT, ENVIRONMENT, ORGANIZATION, Part, Step

if TYPE_CHECKING:
    from .usage_context import Context, PartKey, Share

#: The columns each kind goes to, which is also the order they are written in.
TOKEN_COLUMNS = {
    "input": "input_tokens",
    "cached_read": "cached_read_tokens",
    "cache_write_5m": "cache_write_5m_tokens",
    "cache_write_1h": "cache_write_1h_tokens",
    "output": "output_tokens",
    "reasoning": "reasoning_tokens",
}

#: What a segment runs under, each a column of `usage_segments` and a name of
#: `Step.settings`. A row ends where one of them changes.
SETTINGS = (ORGANIZATION, ENVIRONMENT, EFFORT, ADVISOR_MODEL)

#: Requests kept open for more records of theirs. Records of one request come within
#: a few of each other even with tool calls in parallel, and each costs a few counters.
_OPEN_REQUESTS = 16
#: Subagent calls made within a window and not answered yet, kept for the agent their result
#: names. A call never answered, of a run that fell, goes once this many are newer.
_OPEN_LAUNCHES = 64
#: Times are stored to the millisecond, so a row's end read back may differ by less.
_SAME_MOMENT = 0.002

Fallback = Callable[[float], tuple[str | None, str | None]]


def stamp(moment: float) -> str:
    """A moment as `execution_events` stores one."""

    text = dt.datetime.fromtimestamp(moment, dt.UTC).isoformat(timespec="milliseconds")
    return text.replace("+00:00", "Z")


def moment(text: str) -> float:
    return dt.datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()


def request_key(request: str) -> int:
    """A request id as the 63-bit number `usage_requests` keeps, its key or `request_id`."""

    digest = hashlib.blake2b(request.encode("utf-8"), digest_size=8).digest()
    return int.from_bytes(digest, "big") >> 1


def _former(held: dict, parts: list[Part]) -> dict:
    """What a request's parts had said, from what a reader before advisors were kept apart
    held of it: its parts by model alone, the executor's first and each adviser's after.

    So an adviser running the executor's model took the executor's place: what it held
    is the adviser's, and the executor's growth since is unknown and taken as none (the
    background re-read makes it exact).
    """

    advisers = {part.model for part in parts if part.advisor}
    known: dict = {}
    for part in parts:
        if part.model not in held:
            continue
        if part.advisor or part.model not in advisers:
            known[part.key] = held[part.model]
        else:
            known[part.key] = [part.tokens, part.cost]
    return known


def _named_executor(parts: list[Part], before: dict) -> str | None:
    """The saved executor of an unnamed reply to a request that named one earlier."""

    if parts[0].model or "" in before:
        return None
    names = [name for name in before if not name.startswith("advisor:")]
    return names[0] if len(names) == 1 else None


def _grows(part: Part, before: list) -> bool:
    tokens, cost = before
    return any(count > tokens.get(kind, 0) for kind, count in part.tokens.items()) or (
        part.cost is not None and (cost is None or part.cost > cost)
    )


@dataclass(slots=True)
class Window:
    """What one row's requests spent while one skill ran: how many, their tokens and cost."""

    requests: int = 0
    tokens: dict[str, int] = field(default_factory=dict)
    cost: float | None = None

    def saved(self) -> list:
        return [self.requests, self.tokens, self.cost]

    @classmethod
    def restored(cls, saved: object) -> Window:
        if not isinstance(saved, list) or len(saved) != 3:
            return cls()
        requests, tokens, cost = saved
        return cls(
            int(requests),
            {str(kind): int(count) for kind, count in dict(tokens).items()},
            None if cost is None else float(cost),
        )


@dataclass(slots=True)
class Row:
    """One segment, as far as this pass knows it."""

    started: float
    ended: float
    seconds: float
    quality: str
    model: str | None = None
    item: str | None = None
    signal: str | None = None
    tokens: dict[str, int] = field(default_factory=dict)
    cost: float | None = None
    book: str | None = None
    provisional: bool = True
    identity: int | None = None
    #: What the work ran under, each as its `usage_segments` column (`SETTINGS`).
    settings: dict[str, str | None] = field(default_factory=dict)
    #: An advisor's tokens, which take no time of their own.
    advisor: bool = False
    #: What its tokens were in the model's context (`usage_context`), from this reading, in
    #: fractions of a token until `parts` makes them whole.
    split: Split = field(default_factory=Split)
    #: How many of its requests each mark of `usage_context` names.
    notes: dict[str, int] = field(default_factory=dict)
    #: What its requests spent in each skill's window open when they were made, by skill
    #: (`None` for a skill's call that names none); see the module.
    windows: dict[str | None, Window] = field(default_factory=dict)

    @property
    def parts(self) -> dict[PartKey, Share]:
        """Its parts in whole tokens and millionths, adding up to its own tokens kind by kind
        and to its own cost in millionths, as the store keeps it. Whole once the context
        that charged it is flushed (`Context.flush`, which `Context.state` does)."""

        return self.split.settled(self.tokens, micros(self.cost))

    def runs_under(self, settings: dict[str, str | None]) -> bool:
        return all(self.settings.get(name) == settings.get(name) for name in SETTINGS)


def micros(cost: float | None) -> int | None:
    """A cost in whole millionths of a dollar, as a part's cost adds up to its row's."""

    return None if cost is None else round(cost * MICROS)


def _carry_rows(rows: list[Row], saved: object, windows: object) -> None:
    """Give the provisional rows read back from the store the splits and the windows the
    memo kept of them, in the same order; a row it kept no split of holds its tokens as not
    read again, and one it kept no windows of has none.

    Rows that already hold a split, as a reading kept in memory passes them on, keep it and
    their windows.
    """

    kept = saved if isinstance(saved, list) and len(saved) == len(rows) else None
    opened = windows if isinstance(windows, list) and len(windows) == len(rows) else None
    for at, row in enumerate(rows):
        if row.split.index:
            continue
        if kept is not None:
            row.split = Split.restored(kept[at])
        elif any(row.tokens.values()) or row.cost:
            row.split = Split.unread(row.tokens, row.cost)
        if opened is not None and isinstance(opened[at], list):
            row.windows = {
                entry[0]: Window.restored(entry[1:])
                for entry in opened[at]
                if isinstance(entry, list) and len(entry) == 4
            }


def _saved_windows(row: Row) -> list[list]:
    return [[skill, *window.saved()] for skill, window in row.windows.items()]


class Ledger:
    """The provisional rows of one run, and what a pass did to them."""

    def __init__(
        self,
        rows: list[Row],
        memo: dict,
        coverage: liveness.Coverage,
        seen: Callable[[int], bool],
        fallback: Fallback,
        context: Context | None = None,
    ) -> None:
        _carry_rows(rows, memo.get("splits"), memo.get("windows"))
        self.rows = rows
        self.closed: list[Row] = []
        self.model: str | None = memo.get("model")
        self.last_write: str | None = memo.get("last_write")
        self.item: str | None = memo.get("item")
        self.signal: str | None = memo.get("signal")
        #: Each open request's parts by `Part.key`, as its last record said them.
        self.requests: dict[str, dict] = memo.get("request_parts", {})
        #: Open requests as a reader before advisors were kept apart held them (`_former`).
        self.former: dict[str, dict] = memo.get("requests", {})
        #: What the work runs under from here on, as the records so far said it.
        self.settings: dict[str, str | None] = memo.get("settings", {})
        #: Changes a record made for the time after it, each `[moment, settings]`, not yet
        #: reached by the time measured: they change what a row runs under from that
        #: moment, and nothing about what the time is.
        self.cuts: list[list] = memo.get("cuts", [])
        #: Whether the turn in flight started with no item and so is placed by `fallback`
        #: until it closes. None for a memo from before this was kept: its turn in flight
        #: goes on as it was read, looked for while it has no item and kept once found.
        self.open_placement: bool | None = memo.get("open_placement")
        #: The skills whose window this turn opened, in the order their calls came.
        self.skills: list[str | None] = list(memo.get("skills", []))
        #: A subagent's run: the windows its launch was made in, open from its first record
        #: to its last, as its first chunk found them (`usage_collect`); None until then.
        inherited = memo.get("inherited")
        self.inherited: list[str | None] | None = None if inherited is None else list(inherited)
        #: Subagent calls made within a window and not answered yet: the windows of each.
        self.launches: dict[str, list[str | None]] = memo.get("launches", {})
        #: The subagents launched within a window, by the id the call's result names: the
        #: windows of each (see the module).
        self.launched: dict[str, list[str | None]] = memo.get("launched", {})
        #: What this pass counted, each with the hash of the client's own request id.
        self.new_requests: dict[int, int | None] = {}
        self.coverage = coverage
        self.seen = seen
        self.fallback = fallback
        self.context = context
        #: Who hears the item the time since the last write or turn is placed under, each
        #: time a write or a new turn places it for good (`usage_timeline`); nobody by default.
        self.on_close: Callable[[str | None], None] | None = None

    def memo(self) -> dict:
        """What the next chunk goes on from, the provisional rows' splits among it: taken
        after the context is flushed (`Context.state`), so they hold every charge so far."""

        return {
            "model": self.model,
            "last_write": self.last_write,
            "item": self.item,
            "signal": self.signal,
            "request_parts": self.requests,
            "requests": self.former,
            "open_placement": self.open_placement,
            "settings": self.settings,
            "cuts": self.cuts,
            "splits": [row.split.saved() for row in self.rows],
            "windows": [_saved_windows(row) for row in self.rows],
            "skills": self.skills,
            "inherited": self.inherited,
            "launches": self.launches,
            "launched": self.launched,
        }

    @property
    def open_windows(self) -> list[str | None]:
        """The windows a request made now counts in: the run's own, then this turn's."""

        found = list(self.inherited or ())
        found += [skill for skill in self.skills if skill not in found]
        return found

    def see(self, step: Step) -> None:
        """What a record says of the windows: a skill's call that opens one, a subagent call
        made within one, and the agent such a call's result names (see the module).

        Called by the clock after the record's own handling, so a record that starts a turn
        opens its window in the turn it starts; never for a record a resume writes again. Each
        record that brings a skill's call is a step of its own in both clients (a result, a
        message), so the window is open before the next request is counted.
        """

        for source in step.sources:
            if source.klass == SKILL and source.part == CALL and source.subject not in self.skills:
                self.skills.append(source.subject)
        opened = self.open_windows
        if opened:
            for call, waits_for in step.calls.items():
                if waits_for == AGENT:
                    self.launches[call] = opened
            for stale in list(self.launches)[:-_OPEN_LAUNCHES]:
                del self.launches[stale]
        if not self.launches:
            return
        named = dict(zip(step.closed, step.agents, strict=False))
        for call, entry in step.background.items():
            if entry.get("kind") == AGENT:
                named[call] = str(entry.get("task"))
        for call, agent in named.items():
            windows = self.launches.pop(call, None)
            if windows is not None:
                self.launched[agent] = windows

    def configure(self, settings: dict[str, str | None]) -> None:
        """What a record says the work since the record before it ran under.

        A row ends at a change. After a cut not yet reached, that is the time from the cut.
        """

        target = self.cuts[-1][1] if self.cuts else self.settings
        target.update((name, settings[name]) for name in SETTINGS if name in settings)

    def cut(self, at: float, settings: dict[str, str | None]) -> None:
        """What a record at `at` says the work after it runs under (`reach`)."""

        self.cuts.append([at, {name: settings[name] for name in SETTINGS if name in settings}])

    def reach(self, at: float) -> None:
        """The time is measured up to `at`: the cuts until then hold from now on."""

        while self.cuts and self.cuts[0][0] <= at:
            self.settings.update(self.cuts.pop(0)[1])

    def new_turn(self, at: float, last: float | None = None) -> None:
        """A turn starts at `at`; the one before it last read a record at `last`.

        A turn before it that is still placed by `fallback` is settled first, by what
        `fallback` says at its last moment.
        """

        if last is not None and self.open_placement:
            self.place_open_turn(last)
        if self.on_close is not None:
            self.on_close(self.item)
        # A skill's window ends with its turn.
        self.skills = []
        self.closed.extend(self.rows)
        for row in self.rows:
            row.provisional = False
        self.rows = []
        if self.last_write is not None:
            self.item, self.signal = self.last_write, ladder.EARLIER_WRITE
            self.open_placement = False
        else:
            self.item, self.signal = self.fallback(at)
            self.open_placement = self.item is None

    def place_open_turn(self, at: float) -> None:
        """Place a turn that started with no item by what `fallback` says at `at`.

        Called at the end of every chunk with the latest moment read, and when the turn
        closes with its last moment, so the item never depends on where a pass ended. A
        label may arrive after its agent's first records, and a hold may start or end
        while the turn runs. A turn that started with an item keeps it.
        """

        if self.open_placement or (
            self.open_placement is None and self.last_write is None and self.item is None
        ):
            self.item, self.signal = self.fallback(at)
            self._repoint(self.item, self.signal)

    def wrote(self, item: str) -> None:
        self._repoint(item, ladder.NEXT_WRITE)
        if self.on_close is not None:
            self.on_close(item)
        self.closed.extend(self.rows)
        for row in self.rows:
            row.provisional = False
        self.rows = []
        self.last_write = item
        self.item, self.signal = item, ladder.LAST_WRITE
        self.open_placement = False

    def _repoint(self, item: str | None, signal: str | None) -> None:
        for row in self.rows:
            row.item, row.signal = item, signal

    def _new_row(self, start: float, end: float, quality: str) -> Row:
        return Row(
            start,
            end,
            end - start,
            quality,
            self.model,
            self.item,
            self.signal,
            settings=dict(self.settings),
        )

    def work(self, start: float, end: float, quality: str) -> None:
        """Work from `start` to `end`, in a row of its own from each cut within it."""

        self.reach(start)
        while self.cuts and self.cuts[0][0] < end:
            self._work(start, self.cuts[0][0], quality)
            start = self.cuts[0][0]
            self.reach(start)
        self._work(start, end, quality)

    def _work(self, start: float, end: float, quality: str) -> None:
        # An advisor's rows take no time, so the executor's row goes on past them.
        tail = next((row for row in reversed(self.rows) if not row.advisor), None)
        if (
            tail is not None
            and tail.quality == quality
            and tail.model == self.model
            and tail.runs_under(self.settings)
            and abs(tail.ended - start) <= _SAME_MOMENT
        ):
            tail.ended = end
            tail.seconds += end - start
        else:
            self.rows.append(self._new_row(start, end, quality))

    def count(self, step: Step) -> None:
        """What one record says its request has spent, as the difference from the last one."""

        if not step.parts:
            return
        before: dict = {}
        key = step.request
        new = key is None
        if key is not None:
            known = self.requests.pop(key, None)
            if known is None and key in self.former:
                known = _former(self.former.pop(key), step.parts)
            if known is None:
                number = request_key(key)
                if number in self.new_requests or self.seen(number):
                    if self.context is not None:
                        self.context.replayed()
                    return
                self.new_requests[number] = (
                    request_key(step.request_id) if step.request_id is not None else None
                )
                new = True
            else:
                before = known
                executor = _named_executor(step.parts, before) if step.model_from_reply else None
                if executor is not None:
                    self._count_unnamed(step, key, before, executor)
                    self.requests[key] = before
                    return
            self.requests[key] = {part.key: [part.tokens, part.cost] for part in step.parts}
            for stale in list(self.requests)[:-_OPEN_REQUESTS]:
                del self.requests[stale]
        if new and self.context is not None:
            self.context.request(key, step.parts, step.edits)
        for index, part in enumerate(step.parts):
            previous = before.get(part.key)
            if previous is None and step.model_from_reply and part.model and not part.advisor:
                # Claude can name the executor after reporting its cumulative usage.
                previous = before.get("")
            # A new request counts once in its windows, on the row of its first part.
            self._add(part, previous, step.at, key, new and index == 0)

    def _count_unnamed(self, step: Step, key: str, before: dict, model: str) -> None:
        """Charge unnamed growth without losing the model or the price last reported."""

        executor, *advisers = step.parts
        tokens, cost = before[model]
        growth = {
            kind: count for kind, count in executor.tokens.items() if count > tokens.get(kind, 0)
        }
        added = bool(growth)
        if growth:
            total = {**tokens, **growth}
            self._add(replace(executor, tokens=total), before[model], step.at, key, False)
            before[model] = [total, cost]
        for adviser in advisers:
            previous = before.get(adviser.key)
            if previous is None or _grows(adviser, previous):
                self._add(adviser, previous, step.at, key, False)
                before[adviser.key] = [adviser.tokens, adviser.cost]
                added = True
        if not added and self.context is not None:
            self.context.replayed()

    def _add(
        self, part: Part, before: list | None, at: float, request: str | None, first: bool
    ) -> None:
        tokens = part.tokens
        cost = part.cost
        if before is not None:
            tokens = {kind: count - before[0].get(kind, 0) for kind, count in tokens.items()}
            if cost is not None and before[1] is not None:
                cost -= before[1]
        if not part.advisor:
            self.model = part.model
        if before is not None and not any(tokens.values()) and not cost:
            # A later record of a request that says nothing new of this part.
            return
        row = self._row_for(part, at)
        for kind, count in tokens.items():
            row.tokens[kind] = row.tokens.get(kind, 0) + count
        if cost is not None:
            row.cost = (row.cost or 0.0) + cost
            row.book = PRICE_BOOK
        for skill in self.open_windows:
            window = row.windows.setdefault(skill, Window())
            window.requests += int(first)
            for kind, count in tokens.items():
                window.tokens[kind] = window.tokens.get(kind, 0) + count
            if cost is not None:
                window.cost = (window.cost or 0.0) + cost
        if self.context is not None:
            prior = before[1] if before is not None else None
            self.context.charge(
                row.split, row.notes, request, part, tokens, part.cost, prior, at=at
            )

    def _row_for(self, part: Part, at: float) -> Row:
        """The row a part's tokens go to: the last one reaching its moment with its model,
        under the same settings, and an advisor's own for an advisor's part.

        An advisor's row names the adviser that ran as its `advisor_model`. The rows of
        the other kind between are passed over.
        """

        model = part.model
        settings = {**self.settings, ADVISOR_MODEL: model} if part.advisor else self.settings
        for row in reversed(self.rows):
            if row.advisor != part.advisor:
                continue
            if (
                (row.model == model or (row.model is None and not part.advisor))
                and row.runs_under(settings)
                and row.ended >= at - _SAME_MOMENT
            ):
                row.model = model
                return row
            if row.model != model:
                break
        fresh = Row(
            at,
            at,
            0.0,
            self.coverage.quality_at(at),
            model,
            self.item,
            self.signal,
            settings=dict(settings),
            advisor=part.advisor,
        )
        self.rows.append(fresh)
        return fresh

    def flush(self, conn: sqlite3.Connection, run_id: int, session: str, agent: str) -> None:
        """Write this pass's rows, inside the caller's transaction; its requests are claims
        (`usage_claims.write`)."""

        write_rows(conn, run_id, session, agent, [*self.closed, *self.rows])


#: A segment's columns as `segment_values` gives them, which is also how `_INSERT` and
#: `_UPDATE` name them.
SEGMENT_COLUMNS = (
    "model",
    "started_at",
    "ended_at",
    "seconds",
    "work_item_id",
    "signal",
    *TOKEN_COLUMNS.values(),
    "estimated_api_cost_usd",
    "price_book",
    "quality",
    "provisional",
    *SETTINGS,
    "advisor",
)


def segment_values(row: Row) -> tuple:
    """One row as the store keeps it, in the order of `SEGMENT_COLUMNS`."""

    return (
        row.model,
        stamp(row.started),
        stamp(row.ended),
        row.seconds,
        row.item,
        row.signal,
        *(row.tokens.get(kind) for kind in TOKEN_COLUMNS),
        row.cost,
        row.book,
        row.quality,
        int(row.provisional),
        *(row.settings.get(name) for name in SETTINGS),
        int(row.advisor),
    )


def write_rows(
    conn: sqlite3.Connection,
    run_id: int,
    session: str,
    agent: str,
    rows: list[Row],
) -> None:
    """Insert the new rows and update the ones read back, each with its parts and its
    windows, inside the caller's transaction. A row read back has both written anew."""

    for row in rows:
        values = segment_values(row)
        if row.identity is None:
            segment = conn.execute(_INSERT, (run_id, session, agent, *values)).lastrowid
        else:
            segment = row.identity
            conn.execute(_UPDATE, (*values, segment))
            conn.execute("DELETE FROM usage_context_parts WHERE segment_id = ?", (segment,))
            conn.execute("DELETE FROM usage_skill_windows WHERE segment_id = ?", (segment,))
        conn.executemany(_INSERT_PART, part_values(segment, row))
        conn.executemany(_INSERT_WINDOW, window_values(segment, row))


def window_values(segment: int | None, row: Row) -> list[tuple]:
    """A row's windows as `usage_skill_windows` keeps them: a kind no request reported, and
    a cost no price gave, are NULL, as on the segment."""

    return [
        (
            segment,
            skill,
            window.requests,
            *(window.tokens.get(kind) for kind in TOKEN_COLUMNS),
            window.cost,
        )
        for skill, window in row.windows.items()
    ]


def launched_in(conn: sqlite3.Connection, session: str, agent: str) -> list[str | None]:
    """The windows a subagent's launch was made in, as its session's main run keeps them
    (`Ledger.launched`); none when that run knows of none, or has not been read that far."""

    found = conn.execute(
        "SELECT launched.value FROM usage_runs AS run,"
        " json_each(run.state, '$.ledger.launched') AS launched"
        " WHERE run.session_id = ? AND run.agent_id = '' AND launched.key = ?",
        (session, agent),
    ).fetchone()
    windows = json.loads(found[0]) if found is not None and found[0] is not None else []
    return [None if skill is None else str(skill) for skill in windows]


def mark_inheritors(
    conn: sqlite3.Connection, session: str, launched: Mapping[str, Iterable[str | None]]
) -> None:
    """Make stale, inside the caller's transaction, every subagent run of `session` read with
    other windows than its launch was made in: one read before the result that names it was,
    whose rows hold no window of it. Reading it again finds them (`launched_in`).

    Asked for every launch the main run knows, at each of its writes, so a subagent whose
    reading again started before its launch was known is made stale anew at the next one.
    """

    for agent, windows in launched.items():
        conn.execute(
            "UPDATE usage_runs SET reading = 0, reread_refused = NULL, refused_reading = NULL"
            " WHERE session_id = ? AND agent_id = ? AND read_offset > 0 AND reading != 0"
            " AND json(COALESCE(json_extract(state, '$.ledger.inherited'), '[]')) != json(?)",
            (session, agent, json.dumps(list(windows))),
        )


def part_values(segment: int | None, row: Row) -> list[tuple]:
    """A row's parts as `usage_context_parts` keeps them, those with nothing to say left out."""

    found = []
    for (klass, subject, part, version), share in row.parts.items():
        tokens = share.tokens
        if not (
            any(tokens.values()) or share.micros or share.calls or share.chars or share.appended
        ):
            continue
        found.append(
            (
                segment,
                klass,
                subject,
                part,
                version,
                share.calls,
                share.chars,
                share.appended,
                *(tokens.get(kind, 0) for kind in TOKEN_COLUMNS),
                None if share.micros is None else share.micros / MICROS,
                share.estimated,
            )
        )
    return found


def write_listing_shares(
    conn: sqlite3.Connection, run_id: int, versions: list[tuple[int, dict[str, int]]]
) -> None:
    """Each skill's characters in each listing version a reading made, inside the caller's
    transaction (`usage_context.Context.versions`). A version is written once its shares
    are known, and a later reading of the same bytes makes the same version again."""

    conn.executemany(
        "INSERT OR REPLACE INTO usage_skill_listing_shares(run_id, version, skill, chars)"
        " VALUES (?, ?, ?, ?)",
        [
            (run_id, version, skill, chars)
            for version, skills in versions
            for skill, chars in skills.items()
        ],
    )


_INSERT = (
    "INSERT INTO usage_segments(run_id, session_id, agent_id, model, started_at, ended_at,"
    " seconds, work_item_id, signal, input_tokens, cached_read_tokens, cache_write_5m_tokens,"
    " cache_write_1h_tokens, output_tokens, reasoning_tokens, estimated_api_cost_usd,"
    " price_book, quality, provisional, organization, environment, effort, advisor_model,"
    " advisor) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
)
_UPDATE = (
    "UPDATE usage_segments SET model = ?, started_at = ?, ended_at = ?, seconds = ?,"
    " work_item_id = ?, signal = ?, input_tokens = ?, cached_read_tokens = ?,"
    " cache_write_5m_tokens = ?, cache_write_1h_tokens = ?, output_tokens = ?,"
    " reasoning_tokens = ?, estimated_api_cost_usd = ?, price_book = ?, quality = ?,"
    " provisional = ?, organization = ?, environment = ?, effort = ?, advisor_model = ?,"
    " advisor = ? WHERE id = ?"
)
_INSERT_PART = (
    "INSERT INTO usage_context_parts(segment_id, class, subject, part, listing_version, calls,"
    " chars, appended_tokens, input_tokens, cached_read_tokens, cache_write_5m_tokens,"
    " cache_write_1h_tokens, output_tokens, reasoning_tokens, estimated_api_cost_usd,"
    " estimated_tokens) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
)
_INSERT_WINDOW = (
    "INSERT INTO usage_skill_windows(segment_id, skill, requests, input_tokens,"
    " cached_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, output_tokens,"
    " reasoning_tokens, estimated_api_cost_usd) VALUES (?,?,?,?,?,?,?,?,?,?)"
)
SELECT_PROVISIONAL = "SELECT * FROM usage_segments WHERE run_id = ? AND provisional = 1 ORDER BY id"


def row_from(record: sqlite3.Row) -> Row:
    """A provisional row back from the store."""

    return Row(
        moment(str(record["started_at"])),
        moment(str(record["ended_at"])),
        float(record["seconds"]),
        str(record["quality"]),
        record["model"],
        record["work_item_id"],
        record["signal"],
        {
            kind: int(record[column])
            for kind, column in TOKEN_COLUMNS.items()
            if record[column] is not None
        },
        record["estimated_api_cost_usd"],
        record["price_book"],
        True,
        int(record["id"]),
        {name: record[name] for name in SETTINGS},
        bool(record["advisor"]),
    )
