"""SQLite snapshots and write boundaries shared by store consumers."""

from __future__ import annotations

import sqlite3
import time
from collections.abc import Iterator
from contextlib import contextmanager

#: Between two tries for a write lock another connection holds.
_LOCK_POLL_SECONDS = 0.001


@contextmanager
def read_snapshot(conn: sqlite3.Connection) -> Iterator[None]:
    """Join a caller's transaction, or roll back only the read transaction opened here."""

    if conn.in_transaction:
        yield
        return
    conn.execute("BEGIN")
    try:
        yield
    finally:
        conn.rollback()


def is_busy(error: BaseException) -> bool:
    """Whether another connection's lock refused this; extended codes keep the primary one."""

    code = getattr(error, "sqlite_errorcode", None) or 0
    return code & 0xFF in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)


def begin_write(conn: sqlite3.Connection) -> None:
    """`BEGIN IMMEDIATE`, waiting for another writer up to the connection's busy timeout.

    SQLite's own wait soon looks only every 100 ms. A script that writes back to back
    leaves the lock free for a few milliseconds between two writes, so that wait can
    miss every gap until the timeout and refuse a write the store had room for.
    """

    allowed = int(conn.execute("PRAGMA busy_timeout").fetchone()[0])
    deadline = time.monotonic() + allowed / 1000
    if allowed:
        conn.execute("PRAGMA busy_timeout = 0")
    try:
        while True:
            try:
                conn.execute("BEGIN IMMEDIATE")
                return
            except sqlite3.OperationalError as error:
                # An older snapshot this connection still reads from never becomes writable.
                stale = error.sqlite_errorcode == sqlite3.SQLITE_BUSY_SNAPSHOT
                if stale or not is_busy(error) or time.monotonic() >= deadline:
                    raise
            time.sleep(_LOCK_POLL_SECONDS)
    finally:
        if allowed:
            conn.execute(f"PRAGMA busy_timeout = {allowed}")


def write_lock(conn: sqlite3.Connection) -> None:
    """Lock before reading to decide a write. The caller owns the eventual commit."""

    if not conn.in_transaction:
        begin_write(conn)


@contextmanager
def savepoint(conn: sqlite3.Connection) -> Iterator[None]:
    """SQLite resolves repeated names to the innermost open savepoint."""

    conn.execute("SAVEPOINT partial_write")
    try:
        yield
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK TO partial_write")
            conn.execute("RELEASE partial_write")
        raise
    conn.execute("RELEASE partial_write")


@contextmanager
def atomic_write(conn: sqlite3.Connection) -> Iterator[None]:
    """Keep the caller's transaction open even on refusal.

    HTTP commits whatever a handler leaves, so discard a failed batch here.
    """

    write_lock(conn)
    with savepoint(conn):
        yield


@contextmanager
def immediate_write(conn: sqlite3.Connection) -> Iterator[None]:
    """Require a fresh transaction when the result must be durable on return."""

    begin_write(conn)
    try:
        yield
        # In driver autocommit mode commit() and rollback() do nothing.
        if conn.autocommit is True:
            conn.execute("COMMIT")
        else:
            conn.commit()
    except BaseException:
        if conn.in_transaction:
            if conn.autocommit is True:
                conn.execute("ROLLBACK")
            else:
                conn.rollback()
        raise


@contextmanager
def write_transaction(conn: sqlite3.Connection) -> Iterator[None]:
    """Commit a standalone write or isolate it inside its caller's transaction."""

    with savepoint(conn) if conn.in_transaction else immediate_write(conn):
        yield
