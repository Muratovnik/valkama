"""The lock that serializes the processes bringing one store up.

A file beside the database rather than a SQLite lock, and taken before SQLite
is opened at all: the first writer creates the database, its WAL and its schema,
and a second process that got as far as opening it would already have written
the files the first one was about to create. What has to be serialized is
therefore the whole of `store.connect()`, which is more than any lock SQLite
itself could hold.

The lock is the operating system's on the file's first byte, so it goes with
the process that held it however that process ends. `try_lock` and `unlock`
are that primitive on its own, and `tests/legacy_lock.py` takes the same one
at the heavy-test lock that earlier branches' runs still share a machine through.

`msvcrt` and `fcntl` are both in the standard library and neither is importable
on the other platform, so each is imported at the point it is used.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import stat
import sys
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager, suppress
from typing import BinaryIO, Literal

from . import git_worktrees, utc


def try_lock(handle: BinaryIO) -> bool:
    """Take the exclusive lock on the file `handle` has open, without waiting.

    The handle is opened `a+b`; on Windows the lock is on the first byte, which
    is written first when the file is empty, so whatever follows that byte stays
    readable to every other process.
    """

    try:
        if sys.platform == "win32":
            import msvcrt

            handle.seek(0)
            if os.fstat(handle.fileno()).st_size == 0:
                handle.write(b"0")
                handle.flush()
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return False
    return True


def unlock(handle: BinaryIO) -> None:
    """Give back the lock `try_lock` took on this handle."""

    if sys.platform == "win32":
        import msvcrt

        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
    else:
        import fcntl

        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


# How long an open waits for another process's bring-up. A release opening a large
# store for the first time may run a one-time step under the lock, a verified snapshot
# and an index build, for seconds; every process opening the store meanwhile has to wait
# that out. The lock goes with its holder however it ends, so only a holder that is alive
# and stuck is ever waited for this long. Shorter than the two minutes a session's MCP
# front gives a release to start, so this lock, not the front, names what was waited for.
BRING_UP_WAIT_SECONDS = 60.0

#: How a process that gave up waiting for the lock exits, where its exit is all its
#: starter sees: 75, `EX_TEMPFAIL` in `sysexits.h`, which Windows' `os` does not
#: define. It says the failure may pass, so the starter may try again; a session's
#: MCP front does.
BUSY_EXIT_STATUS = 75


class LockTimeoutError(RuntimeError):
    """Another process held the lock for longer than this one would wait."""


def _regular_lock(info: os.stat_result) -> bool:
    return stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and not git_worktrees.linked_info(info)


def _migration_file(path: str, *, writable: bool) -> BinaryIO:
    """Open one ordinary lock file, never create through a link or follow a reparse point."""

    return _lock_file(path + ".migration.lock", writable=writable)


def _lock_file(name: str, *, writable: bool) -> BinaryIO:
    flags = (os.O_RDWR if writable else os.O_RDONLY) | getattr(os, "O_BINARY", 0)
    flags |= getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        # Exclusive creation also refuses a dangling link without creating its target.
        fd = os.open(name, flags | os.O_CREAT | os.O_EXCL, 0o666) if writable else None
    except FileExistsError:
        fd = None
    if fd is None:
        if not _regular_lock(os.lstat(name)):
            raise OSError("the store lock must be a regular file with one link")
        fd = os.open(name, flags)
    try:
        held = os.fstat(fd)
        named = os.lstat(name)
        if not (_regular_lock(held) and _regular_lock(named) and os.path.samestat(held, named)):
            raise OSError("the store lock changed or is linked")
        return os.fdopen(fd, "r+b" if writable else "rb", buffering=0)
    except BaseException:
        os.close(fd)
        raise


@contextmanager
def _lease(path: str, role: str) -> Iterator[BinaryIO | None]:
    """The store's lock file for `role`, held for the block; None while another holds it."""

    with _lock_file(os.path.realpath(path) + f".{role}.lock", writable=True) as handle:
        if not try_lock(handle):
            yield None
            return
        try:
            yield handle
        finally:
            unlock(handle)


@contextmanager
def listener_lease(
    path: str,
    *,
    role: Literal["runner", "quota-poll", "watch-runner", "condition-checks"] = "runner",
) -> Iterator[bool]:
    """A listener, the watch runner, or the process that reads the conditions of the world
    outside supervises a resource only while it owns that store's lease."""

    with _lease(path, role) as handle:
        yield handle is not None


#: Between two looks at whether the process doing a shared pass is done or gone.
TURN_PAUSE_SECONDS = 5.0


def take_turn(path: str, role: Literal["transcript-sweep"], work: Callable[[], bool]) -> bool:
    """Run `work` once no other process is at it; whether this call ran it.

    For a pass every process of the store asks for and one is enough for. A caller waits
    out the one at work, however long that takes, because it may end without finishing:
    the lock goes with its process, and the next in line does the work. A pass that both
    began and finished after this call was made has seen all this caller wanted seen, so
    then there is nothing left to do. `work` answers whether it finished; one that did
    not, or that raised, stands for nobody else's.
    """

    asked = time.time()
    while True:
        with _lease(path, role) as handle:
            if handle is not None:
                began = time.time()
                # A mark later than now was left by a clock since set back.
                if asked < _last_turn(handle) <= began:
                    return False
                if work():
                    handle.seek(1)
                    handle.write(f"{began:.6f}\n".encode("ascii"))
                    handle.truncate()
                return True
        time.sleep(TURN_PAUSE_SECONDS)


def _last_turn(handle: BinaryIO) -> float:
    """When the last finished pass began, after the byte the lock is on; 0 when unknown."""

    handle.seek(1)
    try:
        return float(handle.read(32))
    except ValueError:
        return 0.0


def _origin(handle: BinaryIO, scope: str) -> tuple[str, int] | None:
    """The observation for this store, if the lock file holds a complete record."""

    if not 2 <= os.fstat(handle.fileno()).st_size <= 129:
        return None
    handle.seek(0)
    if handle.read(1) != b"0":
        return None
    raw = handle.read(128)
    if not raw.endswith(b"\n"):
        return None
    parts = raw.split()
    if (
        len(parts) != 4
        or parts[:2] != [b"origin-v1", scope.encode("ascii")]
        or parts[2] not in (b"created", b"observed")
        or not parts[3].isdigit()
        or len(parts[3]) > 9
    ):
        return None
    return parts[2].decode("ascii"), int(parts[3])


def remember_origin(handle: BinaryIO, scope: str, version: int, *, created: bool) -> None:
    """Remember the original schema under the migration lock, keeping its first byte for locking.

    The store's own immutable scope binds the observation to one database. Failure to
    record this optional diagnostic leaves the migration and its verified backup usable.
    """

    try:
        info = os.fstat(handle.fileno())
        if not _regular_lock(info) or info.st_size > 1:
            return
        handle.seek(0)
        existing = handle.read(2)
        if existing not in (b"", b"0"):
            return
        # Both legitimate older lock formats are empty beyond byte zero. A
        # nonempty record, including one for another store, is immutable.
        kind = "created" if created else "observed"
        prefix = b"" if existing else b"0"
        handle.seek(0, os.SEEK_END)
        handle.write(prefix + f"origin-v1 {scope} {kind} {version}\n".encode("ascii"))
        handle.flush()
        os.fsync(handle.fileno())
    except OSError:
        return


def migration_history(path: str, scope: str, version: int) -> str:
    """Compare the committed schema with the observation; a copied or lost lock proves nothing."""

    try:
        with _migration_file(path, writable=False) as handle:
            observed = _origin(handle, scope)
    except OSError:
        return "unknown"
    if observed is not None:
        kind, first = observed
        if version > first:
            return "migrated"
        if version == first and kind == "created":
            return "fresh"
    return "unknown"


def wait_for_lock(handle: BinaryIO, deadline: float) -> bool:
    while not try_lock(handle):
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.05)
    return True


#: The release a process runs, as its directory is called: an installed one is named by
#: its commit, a checkout by whatever its owner called it.
_RELEASE = os.path.basename(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_COMMIT = re.compile(r"[0-9a-f]{40}")


def _holder_file(path: str) -> str:
    return path + ".migration.holder"


@contextmanager
def _named_holder(path: str) -> Iterator[None]:
    """Say beside the migration lock which process holds it, for as long as it does.

    In a file of its own: what follows the lock file's first byte is the store's origin,
    written once. This file is locked while the record is true, so the one a killed
    process left never speaks for a later holder, and it goes with the lock. Whatever
    keeps it from being written or removed keeps nobody from the migration lock.
    """

    handle = None
    try:
        with suppress(OSError):
            handle = _lock_file(_holder_file(path), writable=True)
            if try_lock(handle):
                record = {
                    "pid": os.getpid(),
                    "release": _RELEASE[:12] if _COMMIT.fullmatch(_RELEASE) else _RELEASE,
                    "since": utc.seconds(utc.now()),
                }
                handle.seek(1)
                handle.write(json.dumps(record).encode("ascii"))
                handle.truncate()
        yield
    finally:
        if handle is not None:
            with suppress(OSError):
                handle.close()
            with suppress(OSError):
                os.unlink(_holder_file(path))


def _holder(path: str) -> str:
    """Who holds the migration lock, for the message of a process that gave up on it."""

    unknown = "; which process holds it is not known"
    try:
        with _lock_file(_holder_file(path), writable=False) as handle:
            if try_lock(handle):
                unlock(handle)
                return unknown
            handle.seek(1)
            record = json.loads(handle.read(1024))
        pid, release, since = int(record["pid"]), str(record["release"]), str(record["since"])
        held = max(utc.now() - utc.parse_seconds(since), dt.timedelta())
    except OSError, ValueError, TypeError, KeyError:
        return unknown
    return (
        f"; process {pid} of release {release} has held it since {since}"
        f" ({held.total_seconds():.0f} s)"
    )


@contextmanager
def migration_lock(path: str, *, timeout: float = BRING_UP_WAIT_SECONDS) -> Iterator[BinaryIO]:
    """Serialize store open/migration writers without touching SQLite first."""

    deadline = time.monotonic() + timeout
    handle = _migration_file(path, writable=True)
    try:
        if not wait_for_lock(handle, deadline):
            raise LockTimeoutError(f"timed out waiting for the store migration lock{_holder(path)}")
        try:
            with _named_holder(path):
                yield handle
        finally:
            unlock(handle)
    finally:
        # Only the optional observation writes through this handle. A delayed
        # storage error on close must not turn a committed SQLite migration into a failure.
        with suppress(OSError):
            handle.close()
