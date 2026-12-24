"""What the reads of `landed` learned of each repository's commits, kept between runs.

What a commit changes and who wrote it never changes, and reading it for a whole history is
what makes the first comparison slow. So a process leaves what it read in a small SQLite
file beside the store, `<store>.landed`, and the next one starts from it. Everything in it
is derived from the repositories: a lost file costs one slow read, and a file this build
cannot read is made anew. It is no part of the store's schema, and stands in no recovery
point.

One row is one fact: the repository, by a digest of its path, a kind and a key that
`landed` gives, and its value as bytes that only `landed` reads. Several processes may
write at once: they learn the same facts, so the last writer changes nothing.
"""

from __future__ import annotations

import contextlib
import hashlib
import os
import sqlite3
from collections.abc import Callable, Iterable, Iterator, Mapping

from .sqlite_snapshot import immediate_write, is_busy

#: What the values mean. Raise it with any change of what `landed` keeps or how it is read
#: from Git (the patch options, what counts as a line): a file of another number is emptied.
FORMAT = 1
#: How long a read or a write waits for another process at the file.
_WAIT_SECONDS = 1.0
_SCHEMA = (
    "CREATE TABLE known(repository BLOB NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL,"
    " value BLOB NOT NULL, PRIMARY KEY (repository, kind, key)) WITHOUT ROWID"
)

#: A fact: its kind, its key and its value.
Fact = tuple[str, str, bytes]


class Kept[V](dict[str, V]):
    """Facts of one kind by their key, which know what a file beside the store lacks."""

    def __init__(self, kind: str, pack: Callable[[V], bytes], unpack: Callable[[bytes], V]) -> None:
        super().__init__()
        self.kind, self._pack, self._unpack = kind, pack, unpack
        self._unkept: set[str] = set()

    def learn(self, facts: Mapping[str, V]) -> None:
        self.update(facts)
        self._unkept.update(facts)

    def load(self, key: str, value: bytes) -> None:
        self[key] = self._unpack(value)

    def unkept(self) -> Iterator[Fact]:
        for key in self._unkept:
            yield self.kind, key, self._pack(self[key])

    def kept(self) -> None:
        self._unkept.clear()


def pack_text(text: str | None) -> bytes:
    return (text or "").encode("ascii")


def unpack_text(value: bytes) -> str | None:
    return value.decode("ascii") or None


def path_for(store_path: str) -> str:
    """Where the facts of one store's reads are: beside it, under its name."""

    return f"{store_path}.landed"


def read(path: str, repository: str) -> list[Fact]:
    """What is kept of a repository; nothing where the file is absent or cannot be read."""

    if not os.path.isfile(path):
        return []
    try:
        with _opened(path) as conn:
            return [
                (str(kind), str(key), bytes(value))
                for kind, key, value in conn.execute(
                    "SELECT kind, key, value FROM known WHERE repository = ?", (_name(repository),)
                )
            ]
    except OSError, sqlite3.Error:
        return []


def keep(path: str, repository: str, facts: Iterable[Fact]) -> bool:
    """Keep these facts, each in place of the one under its key; whether they are on disk.

    A store's directory is never created here: `store_adoption` reads an existing one as a
    store already adopted.
    """

    if not os.path.isdir(os.path.dirname(os.path.abspath(path))):
        return False
    name = _name(repository)
    rows = [(name, *fact) for fact in facts]
    try:
        _write(path, rows)
    except sqlite3.DatabaseError as error:
        if not _broken(error):
            return False
        # A file that is no database is of no use to anyone, so it is made anew.
        try:
            os.remove(path)
            _write(path, rows)
        except OSError, sqlite3.Error:
            return False
    return True


def _write(path: str, rows: list[tuple[bytes, str, str, bytes]]) -> None:
    with _opened(path) as conn, immediate_write(conn):
        conn.executemany("INSERT OR REPLACE INTO known VALUES (?, ?, ?, ?)", rows)


@contextlib.contextmanager
def _opened(path: str) -> Iterator[sqlite3.Connection]:
    with contextlib.closing(
        sqlite3.connect(path, timeout=_WAIT_SECONDS, isolation_level=None)
    ) as conn:
        if _format(conn) != FORMAT:
            with immediate_write(conn):
                # Another process may have made it while this one waited.
                if _format(conn) != FORMAT:
                    conn.execute("DROP TABLE IF EXISTS known")
                    conn.execute(_SCHEMA)
                    conn.execute(f"PRAGMA user_version = {FORMAT}")
        yield conn


def _format(conn: sqlite3.Connection) -> int:
    return int(conn.execute("PRAGMA user_version").fetchone()[0])


def _broken(error: sqlite3.DatabaseError) -> bool:
    code = getattr(error, "sqlite_errorcode", None) or 0
    return not is_busy(error) and code & 0xFF in (sqlite3.SQLITE_NOTADB, sqlite3.SQLITE_CORRUPT)


def _name(repository: str) -> bytes:
    return hashlib.blake2b(repository.encode("utf-8", "surrogatepass"), digest_size=8).digest()
