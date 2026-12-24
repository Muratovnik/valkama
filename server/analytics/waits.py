"""The durations and longest examples in the Analytics waits read."""

from __future__ import annotations

import heapq
import math
import sqlite3
from collections import defaultdict
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from functools import partial
from itertools import chain
from typing import NamedTuple

from ..sqlite_snapshot import read_snapshot
from ..telemetry.usage_states import (
    BACKGROUND,
    EXTERNAL,
    HOOK,
    HUMAN_NOTICE,
    HUMAN_PARENT,
    HUMAN_PERMISSION,
    HUMAN_PROMPT,
    HUMAN_QUESTION,
    SUBAGENT,
    TOOL,
)
from ..telemetry.usage_store import READING
from . import timeline, usage, workers
from .timeline_intervals import Interval, StateSpan

#: The one task and the one session a wait stood in, the waits for a person first.
BY_WORK = "work"
BY = ("state", "tool", "class", "program", "hook", BY_WORK)
DEFAULT_BY = "state"
DEFAULT_LIMIT = 10
MAX_LIMIT = 100
#: The waits an agent stops at in the middle of its work until a person answers.
ANSWER = frozenset({HUMAN_QUESTION, HUMAN_PERMISSION, HUMAN_NOTICE})
#: The wait after a turn ended, until a person writes the next message.
MESSAGE = frozenset({HUMAN_PROMPT})
#: Every wait a person ends.
PERSON = ANSWER | MESSAGE
#: Every state that is a wait and no work; a hole in the record (`gap`) is neither.
WAITS = PERSON | {HUMAN_PARENT, SUBAGENT, BACKGROUND, EXTERNAL}
_CALL_DIMENSION = {"tool": "tool", "class": "command_class", "program": "program"}


@dataclass(frozen=True, slots=True)
class WaitsQuery:
    period: usage.UsageQuery
    track: timeline.TimelineQuery
    by: str
    limit: int
    clients: frozenset[str]


def query(
    period: usage.UsageQuery,
    *,
    scope: str | None = None,
    references: Sequence[str] = (),
    by: str = DEFAULT_BY,
    limit: int = DEFAULT_LIMIT,
    clients: Sequence[str] = (),
) -> WaitsQuery:
    if by not in BY:
        raise usage.UsageQueryError(f"by must be one of {', '.join(BY)}")
    if type(limit) is not int or not 1 <= limit <= MAX_LIMIT:
        raise usage.UsageQueryError(f"limit must be from 1 to {MAX_LIMIT}")
    if len(clients) > usage.MAX_FILTER_VALUES or any(
        not client or len(client) > usage.MAX_VALUE_LENGTH for client in clients
    ):
        raise usage.UsageQueryError("client takes nonempty client names")
    if scope is None and references:
        raise usage.UsageQueryError("id requires scope")
    projects = period.filters.get(usage.PROJECT, frozenset())
    project = next(iter(projects)) if period.space and len(projects) == 1 else None
    track = timeline.TimelineQuery(
        scope or "all",
        () if scope is None else timeline.scope_references(scope, references),
        timeline.period_window(period.start, period.end),
        timeline.DEFAULT_WIDTH,
        period.space,
        project if isinstance(project, str) else None,
    )
    return WaitsQuery(period, track, by, limit, frozenset(clients))


def read(conn: sqlite3.Connection, request: WaitsQuery) -> dict:
    pool = workers.store_path(conn)
    with read_snapshot(conn):
        return _read(conn, request, pool)


type Windows = Mapping[usage.TrackPlace, tuple[Interval, ...]]


@dataclass(frozen=True, slots=True)
class _Part:
    """What one piece of the runs adds to the answer."""

    #: Each run's seconds by state, apart, so that they add up in one order however cut.
    seconds: list[dict[str, float]]
    groups: dict[str, Measures]
    works: dict[WorkPlace, Measures]


def _measure(
    by: str,
    limit: int,
    windows: Windows | None,
    conn: sqlite3.Connection,
    piece: timeline.Piece,
) -> _Part:
    seconds: list[dict[str, float]] = []
    samples: list[Sample] = []
    works: list[WorkSample] = []
    for saved in timeline.saved_tracks(conn, piece):
        spans = _cut_spans(saved.spans, saved.run, piece.window, windows)
        seconds.append(timeline.state_totals(spans))
        if by == "state":
            samples.extend(state_samples(saved.run, spans))
        elif by == BY_WORK:
            works.extend(work_samples(saved.run, spans))
        elif by == "hook":
            samples.extend(hook_samples(saved, spans, piece.window, windows))
        else:
            samples.extend(call_samples(saved, piece.window, by, windows))
    return _Part(seconds, _by_group(samples, limit), _by_place(works, limit))


def _read(conn: sqlite3.Connection, request: WaitsQuery, pool: str | None) -> dict:
    track = request.track
    scope, selected, cardless = timeline.selection(conn, track)
    if request.clients:
        selected = [run for run in selected if run["client"] in request.clients]
    current = [run for run in selected if run["reading"] >= READING]
    histories = timeline.item_histories(conn, current, track, scope, holders_only=True)
    holds = timeline.track_holds(conn, histories, track.window)
    windows = (
        usage.track_windows(conn, request.period, [run["id"] for run in current], track.window)
        if request.period.filters
        else None
    )
    state_seconds: dict[str, float] = defaultdict(float)
    groups: dict[str, list[Measures]] = defaultdict(list)
    works: dict[WorkPlace, list[Measures]] = defaultdict(list)
    for part in timeline.reduce_tracks(
        conn,
        current,
        track.window,
        scope,
        cardless,
        holds,
        partial(_measure, request.by, request.limit, windows),
        detail="hooks" if request.by in {"state", "hook", BY_WORK} else "calls",
        pool=pool,
    ):
        for seconds in part.seconds:
            timeline.add_totals(state_seconds, seconds)
        for group, measures in part.groups.items():
            groups[group].append(measures)
        for place, measures in part.works.items():
            works[place].append(measures)
    return {
        "scope": track.scope,
        "from": timeline.stamp(track.window.start),
        "to": timeline.stamp(track.window.end),
        "by": request.by,
        "coverage": {"current": len(current), "total": len(selected)},
        "seconds_by_state": dict(state_seconds),
        "groups": _render_work(conn, works, request.limit)
        if request.by == BY_WORK
        else _render(groups, request.limit),
    }


class Example(NamedTuple):
    session_id: str
    agent_id: str | None
    work_item_id: str | None
    at: int
    call_id: str | None = None

    def as_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "agent_id": self.agent_id,
            "work_item_id": self.work_item_id,
            "at": timeline.stamp(self.at),
            "call_id": self.call_id,
        }


class Sample(NamedTuple):
    group: str
    example: Example
    held: float | None
    ran: float | None = None
    held_background: float | None = None


def state_samples(run: timeline.Run, spans: Iterable[StateSpan]) -> Iterable[Sample]:
    session = run["session_id"]
    agent = run["agent_id"] or None
    for span in spans:
        example = Example(session, agent, span.item, span.interval.start)
        yield Sample(
            span.state,
            example,
            held=span.seconds,
            held_background=span.seconds if span.state == BACKGROUND else None,
        )


class WorkSample(NamedTuple):
    """A sample with the state it was a wait in, which only a grouping by work tells."""

    state: str | None
    sample: Sample


def work_samples(run: timeline.Run, spans: Iterable[StateSpan]) -> Iterator[WorkSample]:
    waits = [span for span in spans if span.state in WAITS]
    for span, sample in zip(waits, state_samples(run, waits), strict=True):
        yield WorkSample(span.state, sample)


#: The task, or none, and the session a wait stood in.
type WorkPlace = tuple[str | None, str]


def _by_place(works: Iterable[WorkSample], limit: int) -> dict[WorkPlace, Measures]:
    places: dict[WorkPlace, list[WorkSample]] = defaultdict(list)
    for work in works:
        example = work.sample.example
        places[example.work_item_id, example.session_id].append(work)
    return {place: Measures.of(rows, limit) for place, rows in places.items()}


def _render_work(
    conn: sqlite3.Connection, works: Mapping[WorkPlace, Sequence[Measures]], limit: int
) -> list[dict]:
    """The waits by task and session: those an agent stopped at until a person answered
    first, then those for a person's next message, then the rest, each the longest first.

    An answer that took under a minute says nothing of what waited for a person, so whole
    minutes order the first part. The longest examples are a person's first, whichever of
    the two the agent waited for, then the rest.
    """

    items = usage.named_values(conn, usage.WORK_ITEM, {item for item, _session in works})
    sessions = usage.named_values(conn, usage.EXECUTOR, {session for _item, session in works})
    ranked = [
        {
            **_group(f"{item or ''}|{session}", parts, limit),
            "subject": {"work_item": items[item], "executor": sessions[session]},
            "person": {
                "answer": round(math.fsum(chain.from_iterable(part.answer for part in parts)), 6),
                "message": round(math.fsum(chain.from_iterable(part.message for part in parts)), 6),
            },
        }
        for (item, session), parts in works.items()
    ]
    return sorted(
        ranked,
        key=lambda group: (
            -(group["person"]["answer"] // 60),
            -group["person"]["message"],
            -(group["held"] or 0),
            group["group"],
        ),
    )


def _item_windows(
    windows: Windows | None,
    run: timeline.Run,
    item: str | None,
    whole: Interval,
) -> tuple[Interval, ...]:
    if windows is None:
        return (whole,)
    return windows.get((run["session_id"], run["agent_id"], item), ())


def _cut_spans(
    spans: list[StateSpan],
    run: timeline.Run,
    window: Interval,
    windows: Windows | None,
) -> list[StateSpan]:
    if windows is None:
        return spans
    return [
        cut
        for span in spans
        for allowed in _item_windows(windows, run, span.item, window)
        if (cut := span.inside(allowed)) is not None
    ]


def _call_parts(
    track: timeline.SavedTrack,
    item: str | None,
    interval: Interval,
    window: Interval,
    windows: Windows | None,
) -> list[Interval]:
    if track.visible is not None and item not in track.visible:
        return []
    admitted = _item_windows(windows, track.run, item, window)
    if interval.start == interval.end:
        return [interval] if any(at.start <= interval.start < at.end for at in admitted) else []
    return [part for allowed in admitted if (part := interval.inside(allowed)) is not None]


def _held_by_hook(
    spans: Iterable[StateSpan], intervals: Iterable[tuple[Interval, int]]
) -> Iterator[tuple[int, StateSpan]]:
    """Partition the clock's hook time. Overlaps belong to the hook that ends last."""
    starts = iter(
        sorted((at.start, at.end, ordinal) for at, ordinal in intervals if at.start < at.end)
    )
    upcoming = next(starts, None)
    active: list[tuple[int, int, int]] = []
    for span in spans:
        if span.state != HOOK:
            continue
        cursor, stop = span.interval
        while cursor < stop:
            while upcoming is not None and upcoming[0] <= cursor:
                start, end, ordinal = upcoming
                heapq.heappush(active, (-end, start, ordinal))
                upcoming = next(starts, None)
            while active and -active[0][0] <= cursor:
                heapq.heappop(active)
            boundary = min(stop, upcoming[0]) if upcoming is not None else stop
            if active:
                end, _, ordinal = active[0]
                boundary = min(boundary, -end)
                yield ordinal, span.part(Interval(cursor, boundary))
            cursor = boundary


def hook_samples(
    track: timeline.SavedTrack,
    spans: Iterable[StateSpan],
    window: Interval,
    windows: Windows | None,
) -> Iterable[Sample]:
    hooks = [
        (row, Interval(timeline.millis(row["started_at"]), timeline.millis(row["ended_at"])))
        for row in track.calls
        if row["kind"] == HOOK and row["ended_at"] is not None
    ]
    held: dict[int, list[StateSpan]] = defaultdict(list)
    for ordinal, span in _held_by_hook(spans, ((at, row["ordinal"]) for row, at in hooks)):
        held[ordinal].append(span)
    run = track.run
    for row, interval in hooks:
        holding = held.get(row["ordinal"], [])
        item = row["work_item_id"]
        parts = _call_parts(track, item, interval, window, windows)
        if not parts and not holding:
            continue
        first = holding[0] if holding else None
        if parts == [interval]:
            ran = row["ran_seconds"]
        else:
            ran = sum(at.end - at.start for at in parts) / 1000 if parts else None
        yield Sample(
            row["hook_event"] or "unknown",
            Example(
                run["session_id"],
                run["agent_id"] or None,
                first.item if first else item,
                first.interval.start if first else parts[0].start,
                timeline.call_key(row),
            ),
            held=math.fsum(span.seconds for span in holding),
            ran=ran,
        )


def call_samples(
    track: timeline.SavedTrack,
    window: Interval,
    by: str,
    windows: Windows | None = None,
) -> Iterable[Sample]:
    run = track.run
    for row in track.calls:
        if row["kind"] == HOOK:
            continue
        start = timeline.millis(row["started_at"])
        end = None if row["ended_at"] is None else timeline.millis(row["ended_at"])
        interval = Interval(start, window.end if end is None else end)
        item = row["work_item_id"]
        parts = _call_parts(track, item, interval, window, windows)
        holding = _cut_spans(track.call_holds.get(row["ordinal"], []), run, window, windows)
        if not parts and not holding:
            continue
        first = holding[0] if holding else None
        at = first.interval.start if first else parts[0].start
        example = Example(
            run["session_id"],
            run["agent_id"] or None,
            first.item if first else item,
            at,
            timeline.call_key(row),
        )
        whole = end is not None and parts == [interval]
        yield Sample(
            row[_CALL_DIMENSION[by]] or "unknown",
            example,
            held=math.fsum(span.seconds for span in holding if span.state == TOOL),
            ran=row["ran_seconds"] if whole else None,
            held_background=math.fsum(span.seconds for span in holding if span.state == BACKGROUND),
        )


def _rounded(value: float | None) -> float | None:
    return None if value is None else round(value, 6)


class _Case(NamedTuple):
    """A wait that may stand among a group's longest, its first fields in the order they do."""

    not_for_person: bool
    minus_held: float
    at: int
    session_id: str
    agent_id: str
    call_id: str
    work_item_id: str | None
    state: str | None
    ran: float | None

    @classmethod
    def of(cls, state: str | None, sample: Sample, held: float) -> _Case:
        example = sample.example
        return cls(
            state not in PERSON,
            -held,
            example.at,
            example.session_id,
            example.agent_id or "",
            example.call_id or "",
            example.work_item_id,
            state,
            sample.ran,
        )

    def as_dict(self) -> dict:
        example = Example(
            self.session_id,
            self.agent_id or None,
            self.work_item_id,
            self.at,
            self.call_id or None,
        )
        return {
            **example.as_dict(),
            "held": _rounded(-self.minus_held),
            "ran": _rounded(self.ran),
            "state": self.state,
        }


def _longest(cases: Iterable[_Case], limit: int) -> list[_Case]:
    return heapq.nsmallest(limit, cases, key=lambda case: case[:6])


def _known(values: Iterable[float | None]) -> list[float]:
    return [value for value in values if value is not None]


@dataclass(frozen=True, slots=True)
class Measures:
    """What a group's answer needs of some of its samples, small enough to pass between
    processes. Every measure is kept, not its sum: the sums and quantiles of a group are then
    the same however its samples were cut."""

    count: int
    held: list[float]
    ran: list[float]
    held_background: list[float]
    #: How long the agent waited for a person's answer and for a person's next message.
    answer: list[float]
    message: list[float]
    longest: list[_Case]

    @classmethod
    def of(cls, rows: Sequence[WorkSample], limit: int) -> Measures:
        return cls(
            len(rows),
            _known(row.sample.held for row in rows),
            _known(row.sample.ran for row in rows),
            _known(row.sample.held_background for row in rows),
            _known(row.sample.held for row in rows if row.state in ANSWER),
            _known(row.sample.held for row in rows if row.state in MESSAGE),
            _longest(
                (
                    _Case.of(state, sample, sample.held)
                    for state, sample in rows
                    if sample.held is not None
                ),
                limit,
            ),
        )


def _by_group(samples: Iterable[Sample], limit: int) -> dict[str, Measures]:
    groups: dict[str, list[WorkSample]] = defaultdict(list)
    for sample in samples:
        groups[sample.group].append(WorkSample(None, sample))
    return {name: Measures.of(rows, limit) for name, rows in groups.items()}


def summarize(samples: Iterable[Sample], *, limit: int = DEFAULT_LIMIT) -> list[dict]:
    """Group known measurements, leaving incomplete holding time out of the quantiles."""

    return _render({name: [part] for name, part in _by_group(samples, limit).items()}, limit)


def _render(groups: Mapping[str, Sequence[Measures]], limit: int) -> list[dict]:
    rendered = [_group(name, parts, limit) for name, parts in groups.items()]
    return sorted(rendered, key=lambda group: (-(group["held"] or 0), group["group"]))


def _sum(parts: Iterable[list[float]]) -> float | None:
    known = [part for part in parts if part]
    return _rounded(math.fsum(chain.from_iterable(known))) if known else None


def _group(name: str, parts: Sequence[Measures], limit: int) -> dict:
    known = sorted(chain.from_iterable(part.held for part in parts))
    longest = _longest(chain.from_iterable(part.longest for part in parts), limit)
    middle = len(known) // 2
    median = None
    if known:
        median = known[middle] if len(known) % 2 else (known[middle - 1] + known[middle]) / 2
    return {
        "group": name,
        "count": sum(part.count for part in parts),
        "holding_measured": len(known),
        "held": _sum(part.held for part in parts),
        "ran": _sum(part.ran for part in parts),
        "held_background": _sum(part.held_background for part in parts),
        "median": _rounded(median),
        "p90": _rounded(known[math.ceil(0.9 * len(known)) - 1]) if known else None,
        "longest": [case.as_dict() for case in longest],
        "subject": None,
        "person": None,
    }
