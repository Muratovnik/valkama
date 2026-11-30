"""One run's time as a timeline: what each stretch was, and which call held it. In memory.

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

A hook has no state of its own here: one that ran for a call adds its milliseconds to
that call's row, before or after the call by its event, and one with no call is a row of
its own (`HOOK`). Whoever shows a hook lays these over `model` and `tool`.

Each moment of `tool` goes to the open call that ends last, the earlier started of two
that end together: the call the agent waits for. While a Codex command or MCP call that
a call runs is open, the moment goes to it and not to the call that runs it. A moment of
`background` goes to the run's own background call that the step ending the pause
names, or, when it names none, to the one of those still running that ends last. What
each call held, with the time no call held (`unheld`), adds up to its state's time.

Nothing here is stored or kept between reads, and no text is read: a call is its tool
and its command's class and program (`usage_steps.Call`), a hook its event, matcher and
program.
"""

from __future__ import annotations

import bisect
import itertools
from dataclasses import dataclass
from typing import NamedTuple

from ..hooks.turns import ASKS
from .usage_clock import BACKGROUND, EXTERNAL, GAP, HUMAN, PARENT, SUBAGENT, WORK, Clock
from .usage_steps import Call, Compaction, Hook, Ran, Step

MODEL = "model"
TOOL = "tool"
COMPACTION = "compaction"
HUMAN_PROMPT = "human.prompt"
HUMAN_QUESTION = "human.question"
HUMAN_PERMISSION = "human.permission"
HUMAN_NOTICE = "human.notice"
HUMAN_PARENT = "human.parent"
STATES = (
    MODEL,
    TOOL,
    COMPACTION,
    HUMAN_PROMPT,
    HUMAN_QUESTION,
    HUMAN_PERMISSION,
    HUMAN_NOTICE,
    HUMAN_PARENT,
    SUBAGENT,
    BACKGROUND,
    EXTERNAL,
    GAP,
)

#: The kinds of row on the call track: a call, or a hook that ran for no call.
CALL = "call"
HOOK = "hook"

#: The hook events that run before their call's tool does; the others run after it.
_BEFORE = frozenset({"PreToolUse", "PermissionRequest"})
_NEVER = float("inf")


class StateRow(NamedTuple):
    start: float
    end: float
    state: str


@dataclass(slots=True)
class CallRow:
    """One call, or one hook with no call, on the run's call track."""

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


class _Piece(NamedTuple):
    start: float
    end: float
    state: str
    #: The calls that may hold it: open ones for `tool`, running background ones else.
    holders: tuple[str, ...]


class Timeline:
    """The timeline of one run read by `clock` (see the module).

    It becomes the clock's sink. Show it each step after the clock reads it (`step`) and
    each notice the clock is marked with (`attention`); `states` and `calls` divide what
    it heard so far.
    """

    def __init__(self, clock: Clock) -> None:
        self._clock = clock
        clock.sink = self.span
        self._pieces: list[_Piece] = []
        #: Background pieces heard since the last step, which that step's links decide.
        self._waiting: list[int] = []
        #: The background call each background piece goes to, by the piece's index.
        self._background_holder: dict[int, str] = {}
        self._rows: list[CallRow] = []
        self._calls: dict[str, CallRow] = {}
        self._open: dict[str, CallRow] = {}
        self._nested: list[CallRow] = []
        self._tasks: dict[str, str] = {}
        self._compactions: list[tuple[float, float]] = []
        self._reason: str | None = None
        #: The time of `tool` and `background` no call held, after `states`.
        self.unheld: dict[str, float] = {TOOL: 0.0, BACKGROUND: 0.0}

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
                self._waiting.append(len(self._pieces))
        self._pieces.append(_Piece(start, end, state, holders))

    def _human(self) -> str:
        clock = self._clock
        if clock.asking:
            return HUMAN_PERMISSION if self._reason in ASKS else HUMAN_NOTICE
        # The clock counts a pause with calls open as a person's only when each waits
        # for one: a question.
        return HUMAN_QUESTION if clock.open else HUMAN_PROMPT

    def step(self, step: Step) -> None:
        """A step the clock has just read."""

        for mark in step.marks:
            if isinstance(mark, Hook):
                self._hook(mark)
            elif isinstance(mark, Ran):
                self._ran(mark)
            elif isinstance(mark, Compaction):
                self._compactions.append((mark.start, mark.end))
        linked = self._linked(step.links)
        if linked is not None:
            for index in self._waiting:
                self._background_holder[index] = linked
            if step.final:
                self._calls[linked].background_end = step.at
        self._waiting = []
        held = self._clock.open
        for ident, row in list(self._open.items()):
            if ident not in held:
                row.end = step.at
                row.ran_seconds = step.at - row.start
                del self._open[ident]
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
        if row is None:
            row = CallRow(HOOK, hook.call, hook.at - hook.milliseconds / 1000.0, hook.at)
            row.ran_seconds = hook.milliseconds / 1000.0
            row.hook_event, row.hook_matcher, row.program = hook.event, hook.matcher, hook.program
            row.hook_timed_out = hook.timed_out
            self._rows.append(row)
            return
        if hook.event in _BEFORE:
            row.hook_before_ms += hook.milliseconds
        else:
            row.hook_after_ms += hook.milliseconds
        row.hook_timed_out = row.hook_timed_out or hook.timed_out

    def _ran(self, ran: Ran) -> None:
        row = self._calls.get(ran.ident)
        if row is None:
            row = self._add(CALL, ran.ident, ran.start, ran.call)
            row.end, row.nested = ran.end, True
            self._nested.append(row)
        elif row.command_class is None:
            row.command_class, row.program = ran.call.command_class, ran.call.program
        row.ran_seconds = ran.end - ran.start

    def calls(self) -> list[CallRow]:
        """The call track, with what each call held (see the module)."""

        self.states()
        return list(self._rows)

    def states(self) -> list[StateRow]:
        """The state track: what each stretch the clock decided was, adjacent ones merged."""

        for row in self._rows:
            row.held_seconds = row.held_background_seconds = 0.0
        self.unheld = {TOOL: 0.0, BACKGROUND: 0.0}
        self._nested.sort(key=lambda row: row.start)
        starts = [row.start for row in self._nested]
        compactions = sorted(self._compactions)
        ends = [end for _start, end in compactions]
        rows: list[StateRow] = []
        for index, piece in enumerate(self._pieces):
            for start, end, state in _cut(piece, compactions, ends):
                if state == TOOL:
                    self._hold(start, end, piece.holders, starts)
                elif state == BACKGROUND:
                    self._hold_background(index, end - start, piece.holders)
                if rows and rows[-1].state == state and rows[-1].end == start:
                    rows[-1] = StateRow(rows[-1].start, end, state)
                else:
                    rows.append(StateRow(start, end, state))
        return rows

    def _hold(
        self, start: float, end: float, holders: tuple[str, ...], starts: list[float]
    ) -> None:
        """Give `start`..`end` of `tool` to the calls that held it (see the module)."""

        rows = [self._calls[ident] for ident in holders if ident in self._calls]
        stop = bisect.bisect_left(starts, end)
        nested = [row for row in self._nested[:stop] if row.end is not None and row.end > start]
        cuts = {start, end}
        for row in nested:
            cuts.update(moment for moment in (row.start, _end(row)) if start < moment < end)
        moments = sorted(cuts)
        for low, high in itertools.pairwise(moments):
            inside = [row for row in nested if row.start <= low and _end(row) >= high]
            open_rows = inside or [row for row in rows if row.start <= low and _end(row) >= high]
            if open_rows:
                holder = max(open_rows, key=lambda row: (_end(row), -row.start))
                holder.held_seconds += high - low
            else:
                self.unheld[TOOL] += high - low

    def _hold_background(self, index: int, seconds: float, running: tuple[str, ...]) -> None:
        ident = self._background_holder.get(index)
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
            self.unheld[BACKGROUND] += seconds
        else:
            self._calls[ident].held_background_seconds += seconds


def _end(row: CallRow) -> float:
    return row.end if row.end is not None else _NEVER


def _cut(
    piece: _Piece, compactions: list[tuple[float, float]], ends: list[float]
) -> list[tuple[float, float, str]]:
    """A piece, with the work in it while the context compacted cut out as `compaction`.

    `compactions` are in order and apart, and `ends` are their ends.
    """

    first = bisect.bisect_right(ends, piece.start)
    if piece.state not in (MODEL, TOOL) or first == len(compactions):
        return [(piece.start, piece.end, piece.state)]
    parts: list[tuple[float, float, str]] = []
    cursor = piece.start
    for start, end in compactions[first:]:
        if end <= cursor:
            continue
        if start >= piece.end:
            break
        if start > cursor:
            parts.append((cursor, start, piece.state))
        parts.append((max(start, cursor), min(end, piece.end), COMPACTION))
        cursor = min(end, piece.end)
    if cursor < piece.end:
        parts.append((cursor, piece.end, piece.state))
    return parts
