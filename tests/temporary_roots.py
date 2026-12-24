"""The temporary directories a test run makes, and that none of them stays behind.

Two things left them in the system's temporary directory, by the hundred:

- A process that is killed runs no `atexit` and no `finally`: a client stopping its
  shell, a job object closing, a test ending the child it started. So each directory
  here holds a file its owner keeps locked for as long as it runs. The lock is the
  operating system's and goes with its process however that ends, and the next run
  removes every directory whose lock nobody holds. A process that watches the run and
  cleans up after it would not do: it is in the same job, and ends with it.
- `TemporaryDirectory(ignore_cleanup_errors=True)` gives up without a word when a
  process the test started still has a file open, as Windows refuses to delete it.
  So while tests run, `TEMP` is a directory inside the suite's own: it is cleared once
  the last test is over, by when those processes have ended, and what cannot be
  removed even then fails the run by name (`install`).

Only a directory with such a file, under a name of `PREFIXES`, is ever swept. One an
earlier version made carries no lock, so nothing says whether its run is over, and it
is left alone.

Run as a script, `tests/parallel.py` imports this without the `tests` package, so it
imports nothing through the package either.
"""

from __future__ import annotations

import contextlib
import os
import shutil
import sys
import tempfile
import time
import unittest
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server import store_lock

#: How the name of a suite's directory begins, one for each process that imports `tests`.
SUITE = "vk-suite-"
#: How the name of a parallel run's directory begins.
PARALLEL = "valkama-parallel-"
PREFIXES = (SUITE, PARALLEL)
#: The file in each whose first byte its owner holds locked.
OWNER = "owner.lock"
#: What follows in that file, or is all of it where the lock itself wrote no byte.
_HELD = b"11"
#: The directory of a suite's own that is `TEMP` while its tests run. Short, because
#: every path a test makes grows by it.
TEMP = "t"
#: How long a removal waits for a process that is ending to let its files go.
REMOVE_SECONDS = 10.0
POLL_SECONDS = 0.1


def _writable_and_again(function: Callable[[str], object], path: str, failure: object) -> None:
    # Imported here: only a tree with a read-only file in it needs the release module.
    from windows import release

    release._writable_and_again(function, path, failure)


def remove_tree(path: Path, seconds: float = REMOVE_SECONDS) -> bool:
    """Remove the directory `path`, read-only files included, waiting out a dead process's
    handles for `seconds`; report whether it went.

    Git writes its objects read-only, and Windows refuses to delete those until they
    are made writable. The release module's handler clears the mark on the entry
    itself only, never through a link, so nothing outside the tree changes.
    """

    deadline = time.monotonic() + seconds
    while True:
        try:
            shutil.rmtree(path, onexc=_writable_and_again)
        except FileNotFoundError:
            return True
        except OSError:
            if time.monotonic() >= deadline:
                return not path.exists()
            time.sleep(POLL_SECONDS)
        else:
            return True


def _remove(entry: Path, seconds: float) -> bool:
    """Remove one entry of a directory of ours; a link goes without what it names."""

    if entry.is_dir() and not entry.is_symlink() and not entry.is_junction():
        return remove_tree(entry, seconds)
    with contextlib.suppress(OSError):
        try:
            entry.unlink()
        except OSError:
            entry.rmdir()  # what Windows takes a link to a directory out with
    return not os.path.lexists(entry)


def clear(directory: Path, seconds: float, keep: str | None = None) -> list[str]:
    """Remove what `directory` holds, but for `keep`, within `seconds` in all; the names left."""

    deadline = time.monotonic() + seconds
    try:
        entries = sorted(directory.iterdir())
    except OSError:
        return []
    return [
        entry.name
        for entry in entries
        if entry.name != keep and not _remove(entry, max(0.0, deadline - time.monotonic()))
    ]


class TemporaryRoot:
    """A directory in the temporary one, this process's until it removes it or ends."""

    def __init__(self, prefix: str) -> None:
        if prefix not in PREFIXES:
            raise ValueError(f"{prefix} is not a name `sweep` knows")
        parent = Path(tempfile.gettempdir())
        sweep(parent)
        self.path = Path(tempfile.mkdtemp(prefix=prefix, dir=parent))
        self._owner = (self.path / OWNER).open("a+b")
        store_lock.try_lock(self._owner)
        # Written once the lock is held, which is how `sweep` tells one being made.
        self._owner.write(_HELD)
        self._owner.flush()

    def remove(self, seconds: float = REMOVE_SECONDS) -> list[str]:
        """Remove the directory; the names in it that could not be removed.

        The lock's file goes last, so whatever stays is swept once this process has ended.
        """

        left = clear(self.path, seconds, keep=OWNER)
        self._owner.close()
        if not left:
            _remove_owned(self.path)
        return left

    def remove_at_exit(self) -> None:
        """`remove` for `atexit`, where there is nobody left to tell but the reader."""

        left = self.remove()
        if left:
            sys.stderr.write(
                f"left behind: {self.path} could not be removed, since something still uses"
                f" {', '.join(left)}; the next run removes it once that has ended\n"
            )


def _remove_owned(path: Path) -> None:
    with contextlib.suppress(OSError):
        (path / OWNER).unlink()
        path.rmdir()


def sweep(parent: Path) -> None:
    """Remove each directory in `parent` whose owner has ended without removing it.

    One pass, with no wait: what a process still holds goes at a later run.
    """

    for path in _candidates(parent):
        try:
            owner = (path / OWNER).open("r+b")
        except OSError:
            continue  # none of ours, or another sweep took it
        with owner:
            # Past the first byte, which Windows lets nobody but the holder read.
            owner.seek(1)
            if owner.read(1) != _HELD[-1:] or not store_lock.try_lock(owner):
                continue
            left = clear(path, 0.0, keep=OWNER)
        if not left:
            _remove_owned(path)


def _candidates(parent: Path) -> Iterator[Path]:
    try:
        with os.scandir(parent) as entries:
            found = [
                Path(entry.path)
                for entry in entries
                if entry.name.startswith(PREFIXES)
                and entry.is_dir(follow_symlinks=False)
                and not entry.is_junction()
            ]
    except OSError:
        return
    yield from found


def _end_of_run() -> None:
    """What a directory left after the last test is reported against."""


#: The variables `tempfile` and the programs a test starts read the directory from.
_VARIABLES = ("TEMP", "TMP") if sys.platform == "win32" else ("TMPDIR", "TEMP", "TMP")


def install(root: TemporaryRoot) -> None:
    """Give the tests of this process a temporary directory inside `root`, cleared at the end.

    From the start of a run to its end and not from the import, since a tool that
    imports the package for a helper starts its commands with the caller's own. A run
    inside a test, as the tests of the runners start, keeps the directory of the run
    around it.
    """

    start_test_run = unittest.TestResult.startTestRun
    stop_test_run = unittest.TestResult.stopTestRun
    directory = root.path / TEMP
    # The result of the run going, and what the variables were before it.
    going: list[tuple[unittest.TestResult, dict[str, str | None], str | None]] = []

    def start(self: unittest.TestResult) -> None:
        start_test_run(self)
        if going:
            return
        directory.mkdir(exist_ok=True)
        before = {name: os.environ.get(name) for name in _VARIABLES}
        going.append((self, before, tempfile.tempdir))
        os.environ.update(dict.fromkeys(_VARIABLES, str(directory)))
        tempfile.tempdir = str(directory)

    def stop(self: unittest.TestResult) -> None:
        if going and going[0][0] is self:
            _result, before, tempfile.tempdir = going.pop()
            for name, value in before.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value
            left = clear(directory, REMOVE_SECONDS)
            if left:
                where = unittest.FunctionTestCase(_end_of_run, description="the end of the run")
                self.errors.append((where, _complaint(directory, left)))
        stop_test_run(self)

    patched: Any = unittest.TestResult
    patched.startTestRun = start
    patched.stopTestRun = stop


def _complaint(directory: Path, left: list[str]) -> str:
    return (
        f"{len(left)} temporary director{'y' if len(left) == 1 else 'ies'} or file(s) of the"
        f" tests could not be removed {REMOVE_SECONDS:g} s after the last test, so something"
        f" a test started or opened still uses them: {', '.join(left)}, in {directory}"
    )
