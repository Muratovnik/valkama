"""Interval arithmetic for the bounded Analytics timeline read."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Iterator, Sequence
from typing import NamedTuple

from ..intervals import joined as union
from ..telemetry.usage_states import BACKGROUND, COMPACTION, HOOK, MODEL, TOOL

BUSY = frozenset({MODEL, TOOL, HOOK, COMPACTION, BACKGROUND})
FOLD_AFTER_MS = 30 * 60 * 1000


class Interval(NamedTuple):
    start: int
    end: int

    def inside(self, window: Interval) -> Interval | None:
        start, end = max(self.start, window.start), min(self.end, window.end)
        return Interval(start, end) if start < end else None


class StateSpan(NamedTuple):
    interval: Interval
    state: str
    seconds: float
    item: str | None = None
    provisional: bool = False
    outside_claim: bool = False

    def inside(self, window: Interval) -> StateSpan | None:
        if self.interval.start == self.interval.end:
            return self if window.start <= self.interval.start < window.end else None
        if window.start <= self.interval.start < self.interval.end <= window.end:
            return self.part(self.interval)
        fitted = self.interval.inside(window)
        return None if fitted is None else self.part(fitted)

    def part(self, interval: Interval, *, state: str | None = None) -> StateSpan:
        duration = self.interval.end - self.interval.start
        seconds = self.seconds * (interval.end - interval.start) / duration
        if interval == self.interval and seconds == self.seconds and state is None:
            return self
        return StateSpan(
            interval, state or self.state, seconds, self.item, self.provisional, self.outside_claim
        )


def joined(intervals: Iterable[Interval]) -> Iterator[Interval]:
    """The union, in order, of overlapping or touching nonempty intervals."""

    for start, end in union(intervals):
        yield Interval(start, end)


def overlay_hooks(states: Iterable[StateSpan], hooks: Iterable[Interval]) -> Iterator[StateSpan]:
    """Only a hook's intersection with model or tool changes the state. Preserve the clock."""

    intervals = iter(joined(hooks))
    hook = next(intervals, None)
    for row in states:
        if hook is None or row.state not in {MODEL, TOOL} or row.interval.start >= row.interval.end:
            yield row
            continue
        start, end = row.interval
        while hook is not None and hook.end <= start:
            hook = next(intervals, None)
        reached = start
        while hook is not None and hook.start < end:
            part = hook.inside(Interval(reached, end))
            if part is not None:
                if reached < part.start:
                    yield row.part(Interval(reached, part.start))
                yield row.part(part, state=HOOK)
                reached = part.end
            if hook.end > end:
                break
            hook = next(intervals, None)
        if reached < end:
            yield row if reached == start else row.part(Interval(reached, end))


def idle_folds(window: Interval, busy: Iterable[Interval]) -> list[Interval]:
    """Long gaps in the union of every track, including any visually collapsed tracks."""

    folds: list[Interval] = []
    reached = window.start
    for observed in joined(busy):
        if observed.end <= window.start:
            continue
        if observed.start >= window.end:
            break
        if observed.start - reached > FOLD_AFTER_MS:
            folds.append(Interval(reached, observed.start))
        reached = min(observed.end, window.end)
    if window.end - reached > FOLD_AFTER_MS:
        folds.append(Interval(reached, window.end))
    return folds


def point_index(window: Interval, position: int, points: int) -> int:
    length = max(1, window.end - window.start)
    return min(points - 1, max(0, (position - window.start) * points // length))


def _point_window(window: Interval, index: int, points: int) -> Interval:
    length = window.end - window.start
    return Interval(
        window.start + -(-(length * index) // points),
        window.start + -(-(length * (index + 1)) // points),
    )


def render_spans(spans: Sequence[StateSpan], window: Interval, points: int) -> list[dict]:
    """Keep exact spans when they fit and otherwise retain the seconds of each state per point."""

    if len(spans) <= points:
        return [
            {
                "start": row.interval.start,
                "end": row.interval.end,
                "state": row.state,
                "seconds": row.seconds,
                "work_item_id": row.item,
                "provisional": row.provisional,
                "outside_claim": row.outside_claim,
            }
            for row in spans
        ]
    bins: dict[int, list[StateSpan]] = defaultdict(list)
    for row in spans:
        start, end = row.interval
        first = point_index(window, start, points)
        if start == end:
            bins[first].append(row)
            continue
        final = point_index(window, end - 1, points)
        for index in range(first, final + 1):
            part = row.inside(_point_window(window, index, points))
            if part is not None:
                bins[index].append(part)
    return [_sample(bins[index]) for index in sorted(bins)]


def _sample(rows: Sequence[StateSpan]) -> dict:
    seconds: dict[str, float] = defaultdict(float)
    for row in rows:
        seconds[row.state] += row.seconds
    items = {row.item for row in rows}
    return {
        "start": min(row.interval.start for row in rows),
        "end": max(row.interval.end for row in rows),
        "state": max(seconds, key=seconds.__getitem__),
        "seconds": sum(seconds.values()),
        "seconds_by_state": dict(seconds),
        "work_item_id": next(iter(items)) if len(items) == 1 else None,
        "provisional": any(row.provisional for row in rows),
        "outside_claim": all(row.outside_claim for row in rows),
    }
