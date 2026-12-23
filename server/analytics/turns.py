"""One holder at a time, where a short read need not wait behind a queue of long ones."""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from types import TracebackType


class Turns:
    """A lock with two queues that alternate while both have somebody waiting.

    A caller ahead waits for at most one ordinary turn before each turn of its own queue,
    however many ordinary callers came first, and never keeps them waiting for good.
    `with turns:` waits in the ordinary queue, as with any lock.
    """

    def __init__(self) -> None:
        self._changed = threading.Condition()
        self._held = False
        self._waiting = {True: 0, False: 0}
        #: Whose turn the last one was.
        self._last = False

    @contextmanager
    def turn(self, *, ahead: bool = False) -> Iterator[None]:
        self._acquire(ahead=ahead)
        try:
            yield
        finally:
            self._release()

    def __enter__(self) -> None:
        self._acquire(ahead=False)

    def __exit__(
        self,
        _kind: type[BaseException] | None,
        _error: BaseException | None,
        _trace: TracebackType | None,
    ) -> None:
        self._release()

    def _acquire(self, *, ahead: bool) -> None:
        with self._changed:
            self._waiting[ahead] += 1
            try:
                self._changed.wait_for(
                    lambda: not self._held and (self._last != ahead or not self._waiting[not ahead])
                )
                self._held, self._last = True, ahead
            finally:
                self._waiting[ahead] -= 1

    def _release(self) -> None:
        with self._changed:
            self._held = False
            self._changed.notify_all()
