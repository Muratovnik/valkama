"""What a piece of work costs the thread that runs it, for the tests that hold work to a budget.

On the wall clock a budget fails whenever the machine is busy with anything else, another
suite or an agent's session, because the system then runs the measured thread for part of
the time only. The thread's own clock counts while the thread runs and stands still while
anything else does, so waiting for a turn is not in it. A busy machine still makes the work
itself dearer, up to twice in a full suite: the thread shares a physical core and loses its
cache. That only ever adds, so a budget less than some three times the usual cost is held to
the cheapest of several runs, `cheapest_seconds`.

It fits work that runs in the calling thread and does not wait: time spent waiting on a lock,
a socket or another thread is not on it. On Windows it ticks in steps of 15.625 ms, so what
it measures must be long beside that; a short piece is timed over many runs at once.
"""

from __future__ import annotations

import time
from collections.abc import Callable


def processor_seconds[T](work: Callable[[], T]) -> tuple[T, float]:
    """What `work` returns, and the seconds of processor time this thread spent on it."""

    began = time.thread_time()
    answer = work()
    return answer, time.thread_time() - began


def cheapest_seconds(work: Callable[[], object], budget: float, *, tries: int = 5) -> float:
    """The least processor time `work` took, run until it fits `budget` or `tries` times."""

    least = processor_seconds(work)[1]
    for _again in range(tries - 1):
        if least <= budget:
            break
        least = min(least, processor_seconds(work)[1])
    return least
