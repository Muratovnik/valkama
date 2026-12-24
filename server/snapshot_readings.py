"""When a migration's recovery point was last read whole, so that no answer waits for it.

Only reading every page and row of a snapshot shows that it is sound, and that takes long:
its pages come in the order of its tables, so on a gigabyte that the system no longer holds
in memory it was forty seconds on an idle disk and over two minutes on a busy one. Nothing
writes to a finished snapshot, so an earlier reading of the same file still speaks for it.
`read` does the reading and `last` tells of the latest one.

What the listener reads it keeps beside the snapshots (`FILE`), or each start of it would
read them again. Only a sound reading is kept. The file is derived: one lost or unreadable
costs one more reading.
"""

from __future__ import annotations

import contextlib
import json
import os
import sqlite3
import threading
import time
from pathlib import Path
from typing import NamedTuple

from . import atomic_files, store_backups
from .sqlite_uri import file_uri

FILE = "read-whole.json"
#: A sound snapshot is read again after this long: a disk can damage a file nobody writes.
AGAIN_SECONDS = 24 * 60 * 60
_CHUNK = 1 << 20


class Reading(NamedTuple):
    """A sound reading: which file it was, by its size and time of change, and when."""

    size: int
    changed: int
    read_at: float

    def due(self) -> bool:
        return not 0 <= time.time() - self.read_at < AGAIN_SECONDS


_lock = threading.Lock()
_known: dict[str, Reading] = {}
#: The snapshots a background thread reads now, and the files its last reading refused.
_reading: set[str] = set()
_refused: dict[str, tuple[int, int]] = {}


def _state(path: str) -> tuple[int, int]:
    found = os.stat(path)
    return found.st_size, found.st_mtime_ns


def _kept(folder: Path) -> dict[str, Reading]:
    try:
        said = json.loads((folder / FILE).read_bytes())
        return {
            str(name): Reading(int(size), int(changed), float(read_at))
            for name, (size, changed, read_at) in said.items()
        }
    except OSError, ValueError, TypeError, AttributeError:
        return {}


def last(path: str) -> Reading | None:
    """The latest sound reading of the snapshot as it is now, by this process or the listener."""

    state = _state(path)
    where = Path(path)
    found = [_known.get(path), _kept(where.parent).get(where.name)]
    same = [each for each in found if each is not None and each[:2] == state]
    return max(same, key=lambda each: each.read_at, default=None)


def read(path: str) -> Reading:
    """Read the snapshot whole now; raise when a page or a row of it is damaged."""

    state = _state(path)
    # From end to end first: the check asks for the pages one by one in an order of its own,
    # which a disk answers dozens of times slower than the same bytes in a row.
    with open(path, "rb", buffering=0) as handle:
        while handle.read(_CHUNK):
            pass
    with contextlib.closing(
        sqlite3.connect(file_uri(path, "ro", immutable=True), uri=True)
    ) as conn:
        store_backups.integrity_check(conn, source="snapshot")
        if conn.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise RuntimeError("snapshot has invalid foreign keys")
    found = Reading(*state, time.time())
    _known[path] = found
    return found


def refused(path: str) -> bool:
    """Whether the last background reading of the snapshot as it is now found it damaged."""

    return _refused.get(path) == _state(path)


def read_in_background(path: str) -> None:
    """Have a thread read the snapshot and keep a sound reading beside it; one at a time each."""

    with _lock:
        if path in _reading:
            return
        _reading.add(path)
    threading.Thread(
        target=_read_and_keep, args=(path,), name="valkama-snapshot-reading", daemon=True
    ).start()


def _read_and_keep(path: str) -> None:
    try:
        state = _state(path)
        try:
            found = read(path)
        except RuntimeError, sqlite3.Error:
            _refused[path] = state
            return
        _refused.pop(path, None)
        _keep(Path(path), found)
    except OSError:
        return  # Gone, or its folder takes no file: the next report looks again.
    finally:
        with _lock:
            _reading.discard(path)


def _keep(where: Path, found: Reading) -> None:
    with _lock:
        kept = {
            name: reading
            for name, reading in _kept(where.parent).items()
            if (where.parent / name).is_file()
        }
        kept[where.name] = found
        atomic_files.write(where.parent / FILE, json.dumps(kept).encode(), mode=0o600)
