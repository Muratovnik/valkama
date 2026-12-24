"""Reads of the store in several processes at once: one cut into pieces, or several whole.

A long period holds over a million stored states and calls, and turning them into spans is
Python's work: one thread takes tens of seconds over it and shares its processor time with every
other read of the server meanwhile. A process of the pool opens the store itself, read-only, and
reduces its pieces to what the answer adds up, so little comes back to this one.

Each piece is read in one snapshot of the store, but two pieces may stand either side of a
commit: a run is whole in the answer, and one run may be a moment newer than another.
"""

from __future__ import annotations

import contextlib
import multiprocessing
import os
import sqlite3
import threading
from collections.abc import Callable, Sequence
from concurrent import futures

from ..sqlite_snapshot import read_snapshot
from ..sqlite_uri import file_uri

#: The pool's processes, at most; as many as `pauses.POOL_WORKERS`.
MOST = 8
#: How often a read that may be left asks whether its caller still waits.
_LOOK_SECONDS = 0.25
#: How long an idle pool stays for the next read, which then need not start it again.
KEEP_SECONDS = 60.0


def store_path(conn: sqlite3.Connection) -> str | None:
    """The file another process reads the same store from, or None where there is none.

    A transaction open already may hold writes that only this connection sees.
    """

    if conn.in_transaction:
        return None
    # A connection that writes also lists its temporary database, which no read here uses.
    names = {str(name): str(path) for _, name, path in conn.execute("PRAGMA database_list")}
    return names["main"] or None


def _in_store[Piece, Part](
    path: str, task: Callable[[sqlite3.Connection, Piece], Part], piece: Piece
) -> Part:
    with contextlib.closing(sqlite3.connect(file_uri(path, "ro"), uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        with read_snapshot(conn):
            return task(conn, piece)


class Workers:
    """A pool started by the first read that needs it and stopped once nobody used it a while."""

    def __init__(self, most: int = MOST, keep_seconds: float = KEEP_SECONDS) -> None:
        self.most = min(most, os.cpu_count() or 1)
        self._keep_seconds = keep_seconds
        self._lock = threading.Lock()
        self._pool: futures.ProcessPoolExecutor | None = None
        self._readers = 0
        self._retire: threading.Timer | None = None

    def map[Piece, Part](
        self,
        path: str,
        task: Callable[[sqlite3.Connection, Piece], Part],
        pieces: Sequence[Piece],
        *,
        checkpoint: Callable[[], None] | None = None,
    ) -> list[Part] | None:
        """`task` over each piece of the store at `path`, in the order given.

        `checkpoint` raises once nobody waits for the answer: the pieces not started are then
        called off. None where no pool can run or its processes died, and the caller reads here instead.
        `task` and the pieces are pickled, so `task` is a function a module names.
        """

        pool = self._enter()
        if pool is None:
            return None
        jobs: list[futures.Future[Part]] = []
        try:
            jobs.extend(pool.submit(_in_store, path, task, piece) for piece in pieces)
            if checkpoint is not None:
                checkpoint()
                while futures.wait(jobs, timeout=_LOOK_SECONDS).not_done:
                    checkpoint()
            return [job.result() for job in jobs]
        except futures.process.BrokenProcessPool, futures.CancelledError:
            self._drop(pool)
            return None
        finally:
            for job in jobs:
                job.cancel()
            self._leave()

    def _enter(self) -> futures.ProcessPoolExecutor | None:
        with self._lock:
            if self._retire is not None:
                self._retire.cancel()
                self._retire = None
            if self._pool is None:
                if self.most < 2:
                    return None
                try:
                    self._pool = futures.ProcessPoolExecutor(
                        self.most, mp_context=multiprocessing.get_context("spawn")
                    )
                except OSError:
                    return None
            self._readers += 1
            return self._pool

    def _leave(self) -> None:
        with self._lock:
            self._readers -= 1
            if self._readers or self._pool is None:
                return
            self._retire = threading.Timer(self._keep_seconds, self._retired)
            self._retire.daemon = True
            self._retire.start()

    def _retired(self) -> None:
        with self._lock:
            # A reader that came while this waited for the lock has cancelled it too late.
            if self._readers or threading.current_thread() is not self._retire:
                return
            pool, self._pool, self._retire = self._pool, None, None
        if pool is not None:
            pool.shutdown(wait=False)

    def _drop(self, pool: futures.ProcessPoolExecutor) -> None:
        with self._lock:
            if self._pool is pool:
                self._pool = None
        pool.shutdown(wait=False, cancel_futures=True)

    def close(self) -> None:
        """Stop the pool: pieces not started are called off, those being read end."""

        with self._lock:
            if self._retire is not None:
                self._retire.cancel()
                self._retire = None
            pool, self._pool = self._pool, None
        if pool is not None:
            pool.shutdown(wait=True, cancel_futures=True)


#: The process's one pool, which the reads of saved tracks share.
WORKERS = Workers()
