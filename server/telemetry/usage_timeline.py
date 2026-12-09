"""One run's time as a timeline: what each stretch was, and which call held it.

The clock decides what time counts as work and what each pause is; the timeline adds no
rule of its own to that (`Clock.sink`). It hears each stretch the clock decides, with
the calls the clock holds open at that moment, and from the steps it is shown after the
clock reads them it knows what each call is. From these it divides the clock's time:

| state | when |
|---|---|
| `model` | work with no call open |
| `tool` | work while a call is open |
| `compaction` | work while the context compacts, cut out of `model` and `tool` |
| `human.prompt` | a person's pause with no call open: the turn ended |
| `human.question` | a person's pause while only a question to them is open |
| `human.permission` | a person's pause after a notice whose type waits for them (`ASKS`) |
| `human.notice` | a person's pause after a notice with no such type |
| `human.parent` | a child run's pause before a turn its main agent started |
| `subagent`, `background`, `external`, `gap` | the clock's classes of the same names |

Each measured hook keeps its own row (`HOOK`), its time and the id of its call
when the client supplies one. A call that is still open also records the sum of its
hooks before and after the call. The reader lays the measured intervals over `model`
and `tool` when it shows the state track.

Each moment of `tool` goes to the open call that ends last, the earlier started of two
that end together: the call the agent waits for. While a Codex command or MCP call that
a call runs is open, the moment goes to it and not to the call that runs it. A moment of
`background` goes to the run's own background call that the step ending the pause
names, or, when it names none, to the one of those still running that ends last, as far
as the timeline knows when it settles that moment (below). Each call keeps those
intervals with the item and `provisional` of the stretch the clock assigned. Their
lengths and the time no call held (`unheld`) add up to the original state's time.

Each stretch and each call takes the work item and `provisional` the ledger's rule gives
the moment it starts (`usage_ledger`): inside a turn the item its work rows take, after
the turn's end the one of its last work row. While a later write of the turn can still
move them they are provisional and name the item the rule gives so far; a write, or the
next turn, places them (`Ledger.on_close`).

What is settled is final. A stretch settles once it is placed, at the first step after
that with no call open: every call that held it has ended by then. A call settles at such
a step once it is placed, has ended at an earlier step (so the hooks a client writes just
after a call's result have reached it), holds no stretch still open, and goes on in no
background. The rest is the open part (`tail`), which the run's state keeps between two
chunks (`saved`) and the store writes again at each. An open part kept in a layout this
build does not read is refused (`SavedLayoutError`), never cut to fit: the collector then
empties the run's tracks and reads it again whole. Where those steps are depends on the
transcript alone, never on where a pass ended, so two readings that reach the same place
give the same rows. What comes later changes nothing settled: a compaction or a command
reported for time already settled is cut out of the open part only, a hook of a settled
call is a row of its own, and the last word about a background command moves no moment
already given.

Rows of the state track that follow each other merge while they have the same state,
item and `provisional`, within what settled at one step or within the open part.

No text is read or kept: a call is its tool and its command's class and program
(`usage_steps.Call`), a hook its event, matcher and program, and both carry the client's
id of the call where it is a short plain token (`CALL_ID`). Every id the timeline holds
came through `usage_sources.kept_id`, so what the run's state keeps of it (`saved`) is such
a token or its stand-in, which no table keeps.
"""

from __future__ import annotations

import bisect
import dataclasses
import itertools
import sqlite3
from dataclasses import dataclass, field
from typing import NamedTuple

from ..hooks.turns import ASKS
from .usage_clock import Clock
from .usage_ledger import stamp
from .usage_sources import CALL_ID
from .usage_states import (
    BACKGROUND,
    CALL,
    COMPACTION,
    HOOK,
    HOOK_EVENTS,
    HUMAN,
    HUMAN_NOTICE,
    HUMAN_PARENT,
    HUMAN_PERMISSION,
    HUMAN_PROMPT,
    HUMAN_QUESTION,
    MODEL,
    PARENT,
    STATES,
    TOOL,
    WORK,
)
from .usage_steps import Call, Compaction, Hook, Ran, Step

#: The hook events that run before their call's tool does; the others run after it.
_BEFORE = frozenset({"PreToolUse", "PermissionRequest"})
_NEVER = float("inf")
#: The states compaction is cut out of.
_WORK_STATES = frozenset({MODEL, TOOL})


class StateRow(NamedTuple):
    start: float
    end: float
    state: str
    item: str | None = None
    provisional: bool = False


@dataclass(slots=True)
class CallRow:
    """One call or hook on the run's call track, with the time it held the agent."""

    kind: str
    ident: str | None
    start: float
    #: None while the call is open.
    end: float | None = None
    tool: str | None = None
    command_class: str | None = None
    program: str | None = None
    hook_event: str | None = None
    hook_matcher: str | None = None
    held_seconds: float = 0.0
    held_background_seconds: float = 0.0
    #: How long the call itself ran, which parallel calls do at once (see the module).
    ran_seconds: float | None = None
    hook_before_ms: int = 0
    hook_after_ms: int = 0
    hook_timed_out: bool = False
    #: Whether a call runs it: a Codex command or MCP call of an `exec` call.
    nested: bool = False
    #: Whether it goes on in the background after its answer, and when the last word
    #: about it came.
    background: bool = False
    background_end: float | None = None
    #: The item the ledger's rule gave it once a write or the next turn placed it.
    item: str | None = None
    placed: bool = False
    #: What the stretches settled so far gave it to hold; `held_seconds` and
    #: `held_background_seconds` add what the open stretches give.
    settled_held: float = 0.0
    settled_background: float = 0.0
    settled_holds: list[StateRow] = field(default_factory=list)
    holds: list[StateRow] = field(default_factory=list)


#: What the run's state keeps of a row: all but what the open stretches give it again.
_KEPT = tuple(
    name
    for name in (entry.name for entry in dataclasses.fields(CallRow))
    if name not in ("held_seconds", "held_background_seconds", "holds")
)


@dataclass
class Tracks:
    """Rows of both tracks, each with its place in its track (`ordinal`)."""

    states: list[tuple[int, StateRow]] = field(default_factory=list)
    calls: list[tuple[int, CallRow]] = field(default_factory=list)

    def extend(self, more: Tracks) -> None:
        self.states += more.states
        self.calls += more.calls


class SavedLayoutError(ValueError):
    """A run's state keeps the open part of its timeline in a layout this build does not
    read: a piece or a row with another count of fields, or an open call with no row. The
    run cannot go on from it, only be read again whole."""


class Timeline:
    """The timeline of one run read by `clock` (see the module).

    It becomes the clock's sink and hears its ledger place what it told. Show it each
    step's marks before the clock reads it (`before`), the step after (`step`), and each
    notice the clock is marked with (`attention`). `saved` is what the run's state keeps of it between two chunks, and
    `saved` given back goes on from there; one in another layout is refused with
    `SavedLayoutError` before the clock hears anything of this timeline.
    """

    def __init__(self, clock: Clock, saved: object = None) -> None:
        self._clock = clock
        kept = saved if isinstance(saved, dict) else {}
        pieces, rows = kept.get("pieces", []), kept.get("rows", [])
        if any(len(piece) != 5 for piece in pieces) or any(len(row) != len(_KEPT) for row in rows):
            raise SavedLayoutError(f"a saved timeline whose rows are not of {len(_KEPT)} fields")
        #: Each open stretch, as lists of plain values rather than a record each: what a
        #: run of tens of thousands of stretches adds for the collector to track.
        #: `_holders` are the calls that may hold a stretch: the open ones for `tool`, the
        #: running background ones for `background`; `_owners` the background call the
        #: step that ended a `background` stretch names.
        self._starts: list[float] = []
        self._ends: list[float] = []
        self._states: list[str] = []
        self._holders: list[tuple[str, ...]] = []
        self._owners: list[str | None] = []
        for start, end, state, holders, owner in pieces:
            self._starts.append(start)
            self._ends.append(end)
            self._states.append(state)
            self._holders.append(tuple(holders))
            self._owners.append(owner)
        #: The items of the stretches placed so far, the first ones.
        self._items: list[str | None] = list(kept.get("items", []))
        self._rows: list[CallRow] = [
            CallRow(**dict(zip(_KEPT, values, strict=True))) for values in rows
        ]
        try:
            for row in self._rows:
                row.settled_holds = [StateRow(*span) for span in row.settled_holds]
        except TypeError as error:
            raise SavedLayoutError("a saved timeline with an invalid holding interval") from error
        self._calls: dict[str, CallRow] = {
            row.ident: row for row in self._rows if row.kind == CALL and row.ident is not None
        }
        opened = kept.get("open", [])
        if any(ident not in self._calls for ident in opened):
            raise SavedLayoutError("a saved timeline with an open call it keeps no row of")
        self._open: dict[str, CallRow] = {ident: self._calls[ident] for ident in opened}
        self._nested: list[CallRow] = [row for row in self._rows if row.nested]
        self._tasks: dict[str, str] = dict(kept.get("tasks", {}))
        self._compactions: list[tuple[float, float]] = [
            (start, end) for start, end in kept.get("compactions", [])
        ]
        self._reason: str | None = kept.get("reason")
        #: The time of `tool` and `background` no call held, of the stretches settled.
        self._unheld: dict[str, float] = {
            TOOL: 0.0,
            BACKGROUND: 0.0,
            **kept.get("unheld", {}),
        }
        #: How many rows of each track have settled, which is where the open part starts.
        numbered = kept.get("numbered", [0, 0])
        self.numbered: list[int] = [int(numbered[0]), int(numbered[1])]
        #: Where the open part stood when this timeline was made: the store's rows of the
        #: run from these places on are the open part a chunk before wrote.
        self.base: tuple[int, int] = (self.numbered[0], self.numbered[1])
        #: Background stretches heard since the last step, which that step's links decide.
        self._waiting: list[int] = []
        #: Whether something was placed since the last settling.
        self._due = False
        #: The step whose marks `before` took, until `step` reads it.
        self._marked: Step | None = None
        self._settled = Tracks()
        #: The time of `tool` and `background` no call held, after `tail`.
        self.unheld: dict[str, float] = dict(self._unheld)
        clock.sink = self.span
        clock.ledger.on_close = self._placed

    def saved(self) -> dict:
        """What the run's state keeps between two chunks: the open part (see the module)."""

        return {
            "pieces": [
                [start, end, state, list(holders), owner]
                for start, end, state, holders, owner in zip(
                    self._starts,
                    self._ends,
                    self._states,
                    self._holders,
                    self._owners,
                    strict=True,
                )
            ],
            "items": self._items,
            "rows": [[getattr(row, name) for name in _KEPT] for row in self._rows],
            "open": list(self._open),
            "tasks": self._tasks,
            "compactions": [list(pair) for pair in self._compactions],
            "reason": self._reason,
            "unheld": self._unheld,
            "numbered": self.numbered,
        }

    def attention(self, reason: str | None) -> None:
        """A notice the clock is marked with (`Clock.mark_attention`), with its type."""

        self._reason = reason

    def span(self, start: float, end: float, klass: str) -> None:
        """The clock's sink: `start`..`end` was `klass`."""

        clock = self._clock
        holders: tuple[str, ...] = ()
        if klass == WORK:
            state = TOOL if clock.open else MODEL
            holders = tuple(clock.open)
        elif klass == HUMAN:
            state = self._human()
        elif klass == PARENT:
            state = HUMAN_PARENT
        else:
            state = klass
            if klass == BACKGROUND:
                holders = tuple(clock.background)
                self._waiting.append(len(self._states))
        self._starts.append(start)
        self._ends.append(end)
        self._states.append(state)
        self._holders.append(holders)
        self._owners.append(None)

    def _human(self) -> str:
        clock = self._clock
        if clock.asking:
            return HUMAN_PERMISSION if self._reason in ASKS else HUMAN_NOTICE
        # The clock counts a pause with calls open as a person's only when each waits
        # for one: a question.
        return HUMAN_QUESTION if clock.open else HUMAN_PROMPT

    def _placed(self, item: str | None) -> None:
        """The ledger placed what was told since it last did: under `item`, for good."""

        told = len(self._states)
        if told > len(self._items):
            self._items += [item] * (told - len(self._items))
            self._due = True
        for row in self._rows:
            if not row.placed:
                row.item, row.placed = item, True
                self._due = True

    def before(self, step: Step) -> None:
        """What a step reports of the records before it (`Step.marks`), before the clock
        reads it: a hook that ran before a turn's end then takes that turn's item, not the
        one of the turn the step may start. `step` does this itself when nobody did."""

        self._marked = step
        for mark in step.marks:
            if isinstance(mark, Hook):
                self._hook(mark)
            elif isinstance(mark, Ran):
                self._ran(mark)
            elif isinstance(mark, Compaction):
                self._compactions.append((mark.start, mark.end))

    def step(self, step: Step) -> None:
        """A step the clock has just read.

        Most steps carry no mark, link or call: each part is looked at only when there is one.
        """

        if self._marked is not step and step.marks:
            self.before(step)
        self._marked = None
        if step.links:
            linked = self._linked(step.links)
            if linked is not None:
                for index in self._waiting:
                    self._owners[index] = linked
                if step.final:
                    self._calls[linked].background_end = step.at
        if self._waiting:
            self._waiting = []
        held = self._clock.open
        if self._open:
            for ident in [ident for ident in self._open if ident not in held]:
                row = self._open.pop(ident)
                row.end = step.at
                row.ran_seconds = step.at - row.start
        for ident, call in zip(step.calls, step.tools, strict=False):
            if ident in held and ident not in self._open:
                self._open[ident] = self._add(CALL, ident, step.at, call)
        for ident, entry in step.background.items():
            going = self._calls.get(ident)
            if going is not None:
                going.background = True
                task = entry.get("task")
                if task is not None:
                    self._tasks[str(task)] = ident
        if self._due and not held:
            self._settle(step.at)

    def _add(self, kind: str, ident: str | None, start: float, call: Call) -> CallRow:
        row = CallRow(kind, ident, start, tool=call.tool)
        row.command_class, row.program = call.command_class, call.program
        self._rows.append(row)
        if ident is not None:
            self._calls[ident] = row
        return row

    def _linked(self, links: tuple[str, ...]) -> str | None:
        for link in links:
            ident = link if link in self._calls else self._tasks.get(link)
            if ident is not None and self._calls[ident].background:
                return ident
        return None

    def _hook(self, hook: Hook) -> None:
        row = self._calls.get(hook.call) if hook.call is not None else None
        if row is not None:
            if hook.event in _BEFORE:
                row.hook_before_ms += hook.milliseconds
            else:
                row.hook_after_ms += hook.milliseconds
            row.hook_timed_out = row.hook_timed_out or hook.timed_out
        seconds = hook.milliseconds / 1000
        self._rows.append(
            CallRow(
                HOOK,
                hook.call,
                hook.at - seconds,
                hook.at,
                ran_seconds=seconds,
                hook_event=hook.event,
                hook_matcher=hook.matcher,
                program=hook.program,
                hook_timed_out=hook.timed_out,
            )
        )

    def _ran(self, ran: Ran) -> None:
        row = self._calls.get(ran.ident)
        if row is None:
            row = self._add(CALL, ran.ident, ran.start, ran.call)
            row.end, row.nested = ran.end, True
            self._nested.append(row)
        elif row.command_class is None:
            row.command_class, row.program = ran.call.command_class, ran.call.program
        row.ran_seconds = ran.end - ran.start

    # -- settling -------------------------------------------------------------

    def _settle(self, now: float) -> None:
        """Settle what is placed and held by calls that have all ended (see the module)."""

        self._due = False
        placed = len(self._items)
        if placed:
            rows = self._divide(placed, settle=True)
            first = self.numbered[0]
            self._settled.states += [(first + at, row) for at, row in enumerate(rows)]
            self.numbered[0] += len(rows)
            for kept in (
                self._starts,
                self._ends,
                self._states,
                self._holders,
                self._owners,
                self._items,
            ):
                del kept[:placed]
        opened = self._starts[0] if self._starts else now
        self._compactions = [pair for pair in self._compactions if pair[1] > opened]
        holding = {ident for holders in self._holders for ident in holders}
        holding.update(owner for owner in self._owners if owner is not None)
        running = self._clock.background
        kept_rows: list[CallRow] = []
        for row in self._rows:
            if (
                row.placed
                and row.end is not None
                and row.end < now
                and row.end <= opened
                and (
                    row.kind == HOOK
                    or row.ident is None
                    or (row.ident not in holding and row.ident not in running)
                )
            ):
                row.held_seconds = row.settled_held
                row.held_background_seconds = row.settled_background
                row.holds = row.settled_holds
                self._settled.calls.append((self.numbered[1], row))
                self.numbered[1] += 1
                if row.ident is not None and self._calls.get(row.ident) is row:
                    del self._calls[row.ident]
            else:
                kept_rows.append(row)
        if len(kept_rows) != len(self._rows):
            self._rows = kept_rows
            live = {id(row) for row in kept_rows}
            self._nested = [row for row in self._nested if id(row) in live]
            self._tasks = {
                task: ident for task, ident in self._tasks.items() if ident in self._calls
            }

    def settled(self) -> Tracks:
        """The rows settled since this was last asked, each with its ordinal; they are final."""

        found, self._settled = self._settled, Tracks()
        return found

    def tail(self) -> Tracks:
        """The open part, each row with its ordinal after the settled ones: what may still
        change. A row not placed yet names the item the ledger gives now."""

        for row in self._rows:
            row.held_seconds = row.settled_held
            row.held_background_seconds = row.settled_background
            row.holds = list(row.settled_holds)
        self.unheld = dict(self._unheld)
        states = self._divide(len(self._states), settle=False)
        item = self._clock.ledger.item
        rows = [row if row.placed else dataclasses.replace(row, item=item) for row in self._rows]
        first_state, first_call = self.numbered
        return Tracks(
            [(first_state + at, row) for at, row in enumerate(states)],
            [(first_call + at, row) for at, row in enumerate(rows)],
        )

    def states(self) -> list[StateRow]:
        """The state track so far: what each stretch the clock decided was (see the module).

        Settled rows not yet taken (`settled`) come first, then the open part.
        """

        return [row for _, row in self._settled.states] + [row for _, row in self.tail().states]

    def calls(self) -> list[CallRow]:
        """The call track so far, with what each call held (see the module)."""

        return [row for _, row in self._settled.calls] + [row for _, row in self.tail().calls]

    def _divide(self, count: int, *, settle: bool) -> list[StateRow]:
        """The first `count` stretches as rows, with what each call held of them.

        Settled, what they held is the calls' for good (`settled_held`); open, it is added
        to what they hold now.
        """

        self._nested.sort(key=lambda row: row.start)
        starts = [row.start for row in self._nested]
        compactions = sorted(self._compactions)
        ends = [end for _start, end in compactions]
        unheld = self._unheld if settle else self.unheld
        placed = len(self._items)
        current = self._clock.ledger.item
        rows: list[StateRow] = []
        pieces = zip(
            self._starts[:count],
            self._ends[:count],
            self._states[:count],
            self._holders[:count],
            self._owners[:count],
            strict=True,
        )
        for index, (piece_start, piece_end, piece_state, holders, owner) in enumerate(pieces):
            fixed = index < placed
            item = self._items[index] if fixed else current
            if compactions and piece_state in _WORK_STATES:
                parts = _cut(piece_start, piece_end, piece_state, compactions, ends)
            else:
                parts = [(piece_start, piece_end, piece_state)]
            for start, end, state in parts:
                span = StateRow(start, end, state, item, not fixed)
                if state == TOOL:
                    self._hold(span, holders, starts, unheld, settle)
                elif state == BACKGROUND:
                    self._hold_background(span, owner, holders, unheld, settle)
                last = rows[-1] if rows else None
                if (
                    last is not None
                    and last.state == state
                    and last.end == start
                    and last.item == item
                    and last.provisional == (not fixed)
                ):
                    rows[-1] = last._replace(end=end)
                else:
                    rows.append(span)
        return rows

    def _hold(
        self,
        span: StateRow,
        holders: tuple[str, ...],
        starts: list[float],
        unheld: dict[str, float],
        settle: bool,
    ) -> None:
        """Give each part of the tool interval to the call that held it."""

        start, end = span.start, span.end
        rows = [self._calls[ident] for ident in holders if ident in self._calls]
        nested = []
        if self._nested:
            stop = bisect.bisect_left(starts, end)
            nested = [
                row
                for row in itertools.islice(self._nested, stop)
                if row.end is not None and row.end > start
            ]
        if not nested:
            # The calls open across the whole stretch, as the clock held them.
            if rows:
                holder = max(rows, key=lambda row: (_end(row), -row.start))
                _give(holder, span, settle)
            else:
                unheld[TOOL] += end - start
            return
        cuts = {start, end}
        for row in nested:
            cuts.update(moment for moment in (row.start, _end(row)) if start < moment < end)
        moments = sorted(cuts)
        for low, high in itertools.pairwise(moments):
            inside = [row for row in nested if row.start <= low and _end(row) >= high]
            open_rows = inside or [row for row in rows if row.start <= low and _end(row) >= high]
            if open_rows:
                holder = max(open_rows, key=lambda row: (_end(row), -row.start))
                _give(holder, span._replace(start=low, end=high), settle)
            else:
                unheld[TOOL] += high - low

    def _hold_background(
        self,
        span: StateRow,
        owner: str | None,
        running: tuple[str, ...],
        unheld: dict[str, float],
        settle: bool,
    ) -> None:
        ident = owner if owner is not None and owner in self._calls else None
        if ident is None:
            rows = [self._calls[call] for call in running if call in self._calls]
            if rows:
                ident = max(
                    rows,
                    key=lambda row: (
                        row.background_end if row.background_end is not None else _NEVER,
                        -row.start,
                    ),
                ).ident
        if ident is None:
            unheld[BACKGROUND] += span.end - span.start
            return
        _give(self._calls[ident], span, settle)


def _give(row: CallRow, span: StateRow, settle: bool) -> None:
    seconds = span.end - span.start
    spans = row.settled_holds if settle else row.holds
    if spans and spans[-1].end == span.start and spans[-1][2:] == span[2:]:
        spans[-1] = spans[-1]._replace(end=span.end)
    else:
        spans.append(span)
    if span.state == BACKGROUND:
        if settle:
            row.settled_background += seconds
        else:
            row.held_background_seconds += seconds
    elif settle:
        row.settled_held += seconds
    else:
        row.held_seconds += seconds


def _end(row: CallRow) -> float:
    return row.end if row.end is not None else _NEVER


def _cut(
    piece_start: float,
    piece_end: float,
    state: str,
    compactions: list[tuple[float, float]],
    ends: list[float],
) -> list[tuple[float, float, str]]:
    """A stretch of work, with what of it the context compacted in cut out as `compaction`.

    `compactions` are in order and apart, and `ends` are their ends.
    """

    first = bisect.bisect_right(ends, piece_start)
    if first == len(compactions):
        return [(piece_start, piece_end, state)]
    parts: list[tuple[float, float, str]] = []
    cursor = piece_start
    for start, end in compactions[first:]:
        if end <= cursor:
            continue
        if start >= piece_end:
            break
        if start > cursor:
            parts.append((cursor, start, state))
        parts.append((max(start, cursor), min(end, piece_end), COMPACTION))
        cursor = min(end, piece_end)
    if cursor < piece_end:
        parts.append((cursor, piece_end, state))
    return parts


# -- the store ------------------------------------------------------------------

_INSERT_STATE = (
    "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds,"
    " work_item_id, provisional) VALUES (?,?,?,?,?,?,?,?)"
)
_INSERT_CALL = (
    "INSERT INTO usage_run_calls(run_id, ordinal, kind, call_id, started_at, ended_at, tool,"
    " command_class, program, hook_event, hook_matcher, held_seconds, held_background_seconds,"
    " ran_seconds, hook_before_ms, hook_after_ms, hook_timed_out, work_item_id, provisional)"
    " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
)
_INSERT_HOLD = (
    "INSERT INTO usage_run_call_holds(run_id, call_ordinal, ordinal, state, started_at,"
    " ended_at, seconds, work_item_id, provisional) VALUES (?,?,?,?,?,?,?,?,?)"
)


def call_id(ident: object) -> str | None:
    """A client's id of a call as kept: a short plain token, else None."""

    return ident if isinstance(ident, str) and CALL_ID.fullmatch(ident) else None


def state_values(run_id: int, ordinal: int, row: StateRow) -> tuple:
    return (
        run_id,
        ordinal,
        row.state,
        stamp(row.start),
        stamp(row.end),
        row.end - row.start,
        row.item,
        int(row.provisional),
    )


def call_values(run_id: int, ordinal: int, row: CallRow) -> tuple:
    return (
        run_id,
        ordinal,
        row.kind,
        call_id(row.ident),
        stamp(row.start),
        stamp(row.end) if row.end is not None else None,
        row.tool,
        row.command_class,
        row.program,
        row.hook_event if row.hook_event in HOOK_EVENTS else None,
        row.hook_matcher,
        row.held_seconds,
        row.held_background_seconds,
        row.ran_seconds,
        row.hook_before_ms,
        row.hook_after_ms,
        int(row.hook_timed_out),
        row.item,
        int(not row.placed),
    )


def hold_values(run_id: int, call: int, ordinal: int, row: StateRow) -> tuple:
    return (
        run_id,
        call,
        ordinal,
        row.state,
        stamp(row.start),
        stamp(row.end),
        row.end - row.start,
        row.item,
        int(row.provisional),
    )


def write(conn: sqlite3.Connection, run_id: int, tracks: Tracks) -> None:
    """Insert rows of both tracks, inside the caller's transaction."""

    conn.executemany(_INSERT_STATE, [state_values(run_id, at, row) for at, row in tracks.states])
    conn.executemany(_INSERT_CALL, [call_values(run_id, at, row) for at, row in tracks.calls])
    conn.executemany(
        _INSERT_HOLD,
        (
            hold_values(run_id, at, index, span)
            for at, row in tracks.calls
            for index, span in enumerate(row.holds)
        ),
    )


def _delete_calls(conn: sqlite3.Connection, run_id: int, calls_from: int) -> None:
    conn.execute(
        "DELETE FROM usage_run_call_holds WHERE run_id = ? AND call_ordinal >= ?",
        (run_id, calls_from),
    )
    conn.execute(
        "DELETE FROM usage_run_calls WHERE run_id = ? AND ordinal >= ?", (run_id, calls_from)
    )


def write_chunk(conn: sqlite3.Connection, run_id: int, timeline: Timeline) -> None:
    """What a chunk made of a run's tracks, inside the transaction that writes its segments:
    the open part the chunk before wrote goes, and what settled and what is open now are
    written in its place."""

    states_from, calls_from = timeline.base
    conn.execute(
        "DELETE FROM usage_run_states WHERE run_id = ? AND ordinal >= ?", (run_id, states_from)
    )
    _delete_calls(conn, run_id, calls_from)
    write(conn, run_id, timeline.settled())
    write(conn, run_id, timeline.tail())


def replace(conn: sqlite3.Connection, run_id: int, tracks: Tracks) -> None:
    """Put a whole reading's tracks in place of a run's, inside the caller's transaction."""

    conn.execute("DELETE FROM usage_run_states WHERE run_id = ?", (run_id,))
    _delete_calls(conn, run_id, 0)
    write(conn, run_id, tracks)


__all__ = [
    "CALL",
    "CALL_ID",
    "COMPACTION",
    "HOOK",
    "HOOK_EVENTS",
    "HUMAN_NOTICE",
    "HUMAN_PARENT",
    "HUMAN_PERMISSION",
    "HUMAN_PROMPT",
    "HUMAN_QUESTION",
    "MODEL",
    "STATES",
    "TOOL",
    "CallRow",
    "StateRow",
    "Timeline",
    "Tracks",
    "call_id",
    "call_values",
    "replace",
    "state_values",
    "write",
    "write_chunk",
]
