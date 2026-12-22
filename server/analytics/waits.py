"""The durations and longest examples in the Analytics waits read."""

from __future__ import annotations

import heapq
import math
import sqlite3
from collections import defaultdict
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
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
from . import timeline, usage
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
#: Every state that is a wait and no work; a hole in the record (`gap`) is neither.
WAITS = ANSWER | MESSAGE | {HUMAN_PARENT, SUBAGENT, BACKGROUND, EXTERNAL}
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
    with read_snapshot(conn):
        return _read(conn, request)


def _read(conn: sqlite3.Connection, request: WaitsQuery) -> dict:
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
    samples: list[Sample] = []
    works: list[WorkSample] = []
    for saved in timeline.saved_tracks(
        conn,
        current,
        track.window,
        scope,
        cardless,
        holds,
        detail="hooks" if request.by in {"state", "hook", BY_WORK} else "calls",
    ):
        spans = _cut_spans(saved.spans, saved.run, track.window, windows)
        timeline.add_totals(state_seconds, timeline.state_totals(spans))
        if request.by == "state":
            samples.extend(state_samples(saved.run, spans))
        elif request.by == BY_WORK:
            works.extend(work_samples(saved.run, spans))
        elif request.by == "hook":
            samples.extend(hook_samples(saved, spans, track.window, windows))
        else:
            samples.extend(call_samples(saved, track.window, request.by, windows))
    return {
        "scope": track.scope,
        "from": timeline.stamp(track.window.start),
        "to": timeline.stamp(track.window.end),
        "by": request.by,
        "coverage": {"current": len(current), "total": len(selected)},
        "seconds_by_state": dict(state_seconds),
        "groups": summarize_work(conn, works, limit=request.limit)
        if request.by == BY_WORK
        else summarize(samples, limit=request.limit),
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


def state_samples(run: sqlite3.Row, spans: Iterable[StateSpan]) -> Iterable[Sample]:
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
    """One wait in the work of a session on a task, or on none."""

    state: str
    sample: Sample


def work_samples(run: sqlite3.Row, spans: Iterable[StateSpan]) -> Iterator[WorkSample]:
    waits = [span for span in spans if span.state in WAITS]
    for span, sample in zip(waits, state_samples(run, waits), strict=True):
        yield WorkSample(span.state, sample)


def summarize_work(
    conn: sqlite3.Connection, works: Iterable[WorkSample], *, limit: int = DEFAULT_LIMIT
) -> list[dict]:
    """The waits by task and session: those an agent stopped at until a person answered
    first, then those for a person's next message, then the rest, each the longest first.

    An answer that took under a minute says nothing of what waited for a person, so whole
    minutes order the first part. The longest examples keep to the same three parts.
    """

    groups: dict[tuple[str | None, str], list[WorkSample]] = defaultdict(list)
    for work in works:
        example = work.sample.example
        groups[example.work_item_id, example.session_id].append(work)
    items = usage.named_values(conn, usage.WORK_ITEM, {item for item, _session in groups})
    sessions = usage.named_values(conn, usage.EXECUTOR, {session for _item, session in groups})
    ranked = []
    for (item, session), rows in groups.items():
        longest = heapq.nsmallest(
            limit, rows, key=lambda row: (_part(row.state), _known_order(row.sample))
        )
        ranked.append(
            {
                **_group(f"{item or ''}|{session}", [row.sample for row in rows], limit),
                "subject": {"work_item": items[item], "executor": sessions[session]},
                "person": {"answer": _held_in(rows, ANSWER), "message": _held_in(rows, MESSAGE)},
                "longest": [_example(row.sample, row.state) for row in longest],
            }
        )
    return sorted(
        ranked,
        key=lambda group: (
            -(group["person"]["answer"] // 60),
            -group["person"]["message"],
            -(group["held"] or 0),
            group["group"],
        ),
    )


def _held_in(rows: Iterable[WorkSample], states: frozenset[str]) -> float:
    return round(math.fsum(row.sample.held or 0 for row in rows if row.state in states), 6)


def _part(state: str) -> int:
    if state in ANSWER:
        return 0
    return 1 if state in MESSAGE else 2


def _item_windows(
    windows: Mapping[usage.TrackPlace, tuple[Interval, ...]] | None,
    run: sqlite3.Row,
    item: str | None,
    whole: Interval,
) -> tuple[Interval, ...]:
    if windows is None:
        return (whole,)
    return windows.get((run["session_id"], run["agent_id"], item), ())


def _cut_spans(
    spans: list[StateSpan],
    run: sqlite3.Row,
    window: Interval,
    windows: Mapping[usage.TrackPlace, tuple[Interval, ...]] | None,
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
    windows: Mapping[usage.TrackPlace, tuple[Interval, ...]] | None,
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
    windows: Mapping[usage.TrackPlace, tuple[Interval, ...]] | None,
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
    windows: Mapping[usage.TrackPlace, tuple[Interval, ...]] | None = None,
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


def _sum(measures: Iterable[float | None]) -> float | None:
    known = [value for value in measures if value is not None]
    return _rounded(math.fsum(known)) if known else None


def _known_order(sample: Sample) -> tuple[float, int, str, str, str]:
    held = sample.held if sample.held is not None else -1.0
    return (
        -held,
        sample.example.at,
        sample.example.session_id,
        sample.example.agent_id or "",
        sample.example.call_id or "",
    )


def summarize(samples: Iterable[Sample], *, limit: int = DEFAULT_LIMIT) -> list[dict]:
    """Group known measurements, leaving incomplete holding time out of the quantiles."""

    groups: dict[str, list[Sample]] = defaultdict(list)
    for sample in samples:
        groups[sample.group].append(sample)
    rendered = [_group(name, rows, limit) for name, rows in groups.items()]
    return sorted(rendered, key=lambda group: (-(group["held"] or 0), group["group"]))


def _group(name: str, rows: Sequence[Sample], limit: int) -> dict:
    known = sorted(row.held for row in rows if row.held is not None)
    longest = heapq.nsmallest(
        limit, (row for row in rows if row.held is not None), key=_known_order
    )
    middle = len(known) // 2
    median = None
    if known:
        median = known[middle] if len(known) % 2 else (known[middle - 1] + known[middle]) / 2
    return {
        "group": name,
        "count": len(rows),
        "holding_measured": len(known),
        "held": _sum(known),
        "ran": _sum(row.ran for row in rows),
        "held_background": _sum(row.held_background for row in rows),
        "median": _rounded(median),
        "p90": _rounded(known[math.ceil(0.9 * len(known)) - 1]) if known else None,
        "longest": [_example(row) for row in longest],
        "subject": None,
        "person": None,
    }


def _example(row: Sample, state: str | None = None) -> dict:
    return {
        **row.example.as_dict(),
        "held": _rounded(row.held),
        "ran": _rounded(row.ran),
        "state": state,
    }
