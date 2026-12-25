"""The store as a command that writes it opens it: proved to take a write, or a refusal whose
words say what to do. A client runs an agent's commands in a sandbox that closes the store to
writes, and the bare error of SQLite names neither the sandbox nor a way out of it.
"""

from __future__ import annotations

import sqlite3

from . import store
from .sqlite_snapshot import immediate_write


class ClosedError(Exception):
    """The store takes no write from this process; the message says why and what to do."""


def connect(undone: str, instead: str) -> sqlite3.Connection:
    """The store. `undone` says what was not done, and `instead` what to do where the command
    cannot leave the sandbox: something an agent can do from inside it."""

    conn: sqlite3.Connection | None = None
    try:
        conn = store.connect()
        # Taking the write lock is what a file or a folder closed to writes refuses.
        with immediate_write(conn):
            pass
    except (sqlite3.Error, OSError, RuntimeError) as error:
        if conn is not None:
            conn.close()
        raise ClosedError(_why(error, undone, instead)) from error
    return conn


def _why(error: Exception, undone: str, instead: str) -> str:
    if isinstance(error, RuntimeError):
        # A store of another release says itself what to do.
        return f"{error} {undone}"
    if getattr(error, "sqlite_errorcode", 0) & 0xFF in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
        return f"another process is writing the store ({error}): run this again in a minute"
    return (
        f"Valkama's store cannot be written from here ({error}), most likely because your"
        f" client's sandbox forbids it. {undone} Run this same command outside the sandbox, the"
        f" way your client asks for that; if it cannot, {instead}"
    )
