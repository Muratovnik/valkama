"""Anonymous indications that a successful tunnel read missed its main counter.

Another writer can hold the store through the whole counter timeout. A second
table there would fail under the same lock. This small local SQLite file follows
the serving store like liveness does, but is created only on a missed read.
The scope digest separates stores that have used the same path. No caller,
request, error text, session or item is recorded. Restoring the main database
alone cannot reconstruct these local observations.
"""

from __future__ import annotations

import contextlib
import hashlib
import os
import sqlite3
import stat
import sys

from .. import git_worktrees
from ..sqlite_snapshot import immediate_write
from ..sqlite_uri import file_uri
from ..store_identity import metadata

_SCHEMA = (
    "CREATE TABLE missed("
    "minute INTEGER PRIMARY KEY CHECK(typeof(minute)='integer'),"
    "count INTEGER NOT NULL CHECK(typeof(count)='integer' AND count > 0)"
    ") WITHOUT ROWID"
)
#: How long one count waits for another process's: a tool's reply waits with it.
WAIT_SECONDS = 0.25


def scope(conn: sqlite3.Connection) -> str:
    """Bind a side file to the immutable store identity without exposing it in its name."""

    row = metadata.read_store_metadata(conn)
    return hashlib.sha256(f"{row['owner_id']}\0{row['data_scope_id']}".encode()).hexdigest()[:32]


def _path(database: str, key: str) -> str:
    if not database:
        raise ValueError("no local store")
    return f"{database}.tunnel-misses-{key}"


def _regular(path: str) -> None:
    info = os.stat(path, follow_symlinks=False)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or git_worktrees.linked_info(info):
        raise OSError("not a private counter file")


def _check_schema(conn: sqlite3.Connection, *, create: bool) -> None:
    declarations = conn.execute("SELECT sql FROM sqlite_schema LIMIT 2").fetchall()
    if not declarations and create:
        conn.execute(_SCHEMA)
    elif declarations != [(_SCHEMA,)]:
        raise ValueError("unexpected counter declaration")


def record(database: str, key: str, minute: int) -> None:
    """One atomic increment, serialized across processes without a main-store write."""

    path = _path(database, key)
    try:
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        pass
    else:
        os.close(descriptor)
    _regular(path)
    with contextlib.closing(
        sqlite3.connect(file_uri(path, "rw"), uri=True, timeout=WAIT_SECONDS, isolation_level=None)
    ) as conn:
        with immediate_write(conn):
            _check_schema(conn, create=True)
            conn.execute(
                "INSERT INTO missed(minute, count) VALUES (?, 1)"
                " ON CONFLICT(minute) DO UPDATE SET count = count + 1",
                (minute,),
            )


def unavailable() -> None:
    """A failed secondary count must neither break a tool reply nor leak a path on stdio."""

    if sys.stderr is not None:
        with contextlib.suppress(OSError, ValueError):
            sys.stderr.write("Valkama could not record a missed tunnel read.\n")


def read(conn: sqlite3.Connection, first_minute: int, after_minute: int) -> int | None:
    """Known misses in [first, after). Zero proves neither coverage nor registration."""

    try:
        path = _path(metadata.database_file(conn), scope(conn))
        try:
            _regular(path)
        except FileNotFoundError:
            return 0
        with contextlib.closing(
            sqlite3.connect(file_uri(path, "ro"), uri=True, timeout=0.05)
        ) as missed:
            missed.execute("BEGIN")
            _check_schema(missed, create=False)
            (count,) = missed.execute(
                "SELECT coalesce(sum(count), 0) FROM missed WHERE minute >= ? AND minute < ?",
                (first_minute, after_minute),
            ).fetchone()
            return count if type(count) is int and count >= 0 else None
    except OSError, sqlite3.Error, ValueError:
        return None
