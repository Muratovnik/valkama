"""Share a consistent SQLite read without taking ownership of a caller's transaction."""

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
