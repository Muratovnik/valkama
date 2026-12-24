"""One answer for everybody who asks the store the same question at the same time.

A read that watches the whole store costs the same for each page that asks it, and the
streams wake together, on the same commit. `SharedReads` gives the streams that follow
one key one connection and the last answer read on it. SQLite counts `data_version` per
connection, so an answer can be tied to a state of the store only by the connection it
was read on.

Requests share an answer the same way, but only one whose reading began after they asked:
it holds whatever had been committed by then, their own writes among it, so a request that
shares gets nothing older than the read it would have made itself.
"""

from __future__ import annotations

import sqlite3
import threading
import time
from collections.abc import Callable, Hashable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass


@dataclass(frozen=True)
class Answer[T]:
    value: T
    #: When it was built, on the monotonic clock.
    built: float


class SharedRead[T]:
    """The last answer to one question, with the store's version it answers for."""

    def __init__(
        self, connect: Callable[[], sqlite3.Connection], seed: Answer[T] | None = None
    ) -> None:
        self._connect = connect
        self._lock = threading.Lock()
        self._conn: sqlite3.Connection | None = None
        self._answer = seed
        self._read_at: tuple[int, object] | None = None
        #: When that look at the store began, on the monotonic clock.
        self._began = float("-inf")
        #: How many callers follow it, kept by `SharedReads` under its own lock.
        self.followers = 0

    def read(
        self,
        compute: Callable[[sqlite3.Connection, T | None], T],
        *,
        max_age: float,
        beside: object = None,
    ) -> Answer[T]:
        """The answer for the store as it is now, computed only when it may have changed.

        `compute` gets the last answer and returns that same object when it still holds;
        it gets None once the last one was built `max_age` seconds ago, since time alone
        can change what a read says; at 0 every look computes anew. `beside` is what the
        answer depends on outside the store. Callers that ask while one computes wait for
        it, and one of them looks again for all that asked before it began.
        """

        asked = time.monotonic()
        with self._lock:
            if self._answer is not None and self._read_at is not None:
                if self._began > asked and self._read_at[1] == beside:
                    return self._answer
            began = time.monotonic()
            if self._conn is None:
                self._conn = self._connect()
            # Taken before the read: a commit that lands between the two makes the next
            # caller look again, and never hides from it.
            version = int(self._conn.execute("PRAGMA data_version").fetchone()[0])
            last = self._answer
            if last is not None and time.monotonic() - last.built >= max_age:
                last = None
            if last is not None and self._read_at == (version, beside):
                self._began = began
                return last
            value = compute(self._conn, None if last is None else last.value)
            if last is None or value is not last.value:
                last = Answer(value, time.monotonic())
            self._answer, self._read_at, self._began = last, (version, beside), began
            return last

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None


class SharedReads:
    """The shared reads somebody follows now. One nobody follows is closed and forgotten."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._reads: dict[Hashable, SharedRead] = {}

    @contextmanager
    def follow[T](
        self,
        key: Hashable,
        connect: Callable[[], sqlite3.Connection],
        seed: Answer[T] | None = None,
    ) -> Iterator[SharedRead[T]]:
        """The read under `key` while the block runs; `seed` is its first answer if it is new.

        `connect` opens a connection several threads may use, one at a time.
        """

        with self._lock:
            read = self._reads.setdefault(key, SharedRead(connect, seed))
            read.followers += 1
        try:
            yield read
        finally:
            with self._lock:
                read.followers -= 1
                forgotten = read.followers == 0
                if forgotten:
                    del self._reads[key]
            if forgotten:
                read.close()
