"""Unlabelled half-open intervals in the caller's units."""

from collections.abc import Iterable, Iterator


def joined[T: (int, float)](intervals: Iterable[tuple[T, T]]) -> Iterator[tuple[T, T]]:
    pending: tuple[T, T] | None = None
    for start, end in sorted(intervals):
        if start >= end:
            continue
        if pending is None:
            pending = (start, end)
        elif start <= pending[1]:
            pending = (pending[0], max(pending[1], end))
        else:
            yield pending
            pending = (start, end)
    if pending is not None:
        yield pending


def partition(
    start: float, end: float, covered: Iterable[tuple[float, float]]
) -> Iterator[tuple[float, float, bool]]:
    """Cut at ordered intervals, clipping to the window and marking covered parts."""
    cursor = start
    for left, right in covered:
        if left >= end:
            break
        if right <= cursor or right <= left:
            continue
        if left > cursor:
            yield cursor, left, False
        yield max(cursor, left), min(right, end), True
        cursor = min(right, end)
    if cursor < end:
        yield cursor, end, False


def outside(
    start: float, end: float, covered: Iterable[tuple[float, float]]
) -> list[tuple[float, float]]:
    return [(a, b) for a, b, inside in partition(start, end, covered) if not inside]
