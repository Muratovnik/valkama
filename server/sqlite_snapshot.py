"""SQLite snapshots and write boundaries shared by store consumers."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager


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


def write_lock(conn: sqlite3.Connection) -> None:
    """Lock before reading to decide a write. The caller owns the eventual commit."""

    if not conn.in_transaction:
        conn.execute("BEGIN IMMEDIATE")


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

    conn.execute("BEGIN IMMEDIATE")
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
