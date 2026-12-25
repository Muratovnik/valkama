"""One piece of a write that fails alone: it is undone, and what stands beside it goes on.

The end of a write and a pass of the sweep carry out what several items wait for, one after
another. A fault in one of them says nothing of the others, nor of the write that happened to
run them: `apart` undoes what that piece wrote and hands its error back, for the caller to
record where the owner and agents read it (`condition_state.fault`). Inside `gathered` the
errors are kept as well, so a pass reports each step's (`sweep.run_pass`).

An error that ended the whole transaction is raised: nothing of the write is left to keep.
"""

from __future__ import annotations

import contextlib
import contextvars
import sqlite3
from collections.abc import Iterator
from dataclasses import dataclass

from ..sqlite_snapshot import savepoint


@dataclass
class Attempt:
    """How the piece went: the error that undid it, or None."""

    error: Exception | None = None


_GATHERED: contextvars.ContextVar[list[Exception] | None] = contextvars.ContextVar(
    "planning_apart_errors", default=None
)


@contextlib.contextmanager
def apart(conn: sqlite3.Connection) -> Iterator[Attempt]:
    """Run the block as a piece of the write in progress that is undone alone when it fails."""

    attempt = Attempt()
    try:
        with savepoint(conn):
            yield attempt
    except Exception as error:
        if not conn.in_transaction:
            raise
        attempt.error = error
        gathered = _GATHERED.get()
        if gathered is not None:
            gathered.append(error)


@contextlib.contextmanager
def gathered() -> Iterator[list[Exception]]:
    """The errors of every piece that failed inside the block."""

    found: list[Exception] = []
    token = _GATHERED.set(found)
    try:
        yield found
    finally:
        _GATHERED.reset(token)
