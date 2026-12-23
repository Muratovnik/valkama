"""A directory of Git repositories made once in a process, and a copy of it for each test.

Making a repository with its commits and a second worktree starts four to nine Git
processes; copying a finished one starts none. The finished one is never handed to a
test: `copy_for` gives the test a copy under a path of its own, and fails a test after
which the finished one is no longer as it was made.

A second worktree and its repository name each other by absolute path, in two small files.
`copy` writes both for the new place, so the copy is what Git itself would have made there.
Git's own way, `worktree.useRelativePaths`, needs Git 2.48 and marks the repository with an
extension that an older Git refuses to open.
"""

from __future__ import annotations

import atexit
import hashlib
import shutil
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path


def _contents(root: Path) -> dict[str, str]:
    """Every path under `root`, each file with the digest of its bytes."""

    return {
        path.relative_to(root).as_posix(): (
            hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else "directory"
        )
        for path in root.rglob("*")
    }


def _rewrite(path: Path, text: str) -> None:
    """Replace what the file holds, in place: on Windows Git hides a worktree's `.git` file,
    and a hidden file opened as a new one is refused."""

    with path.open("r+b") as file:
        file.write(text.encode("utf-8"))
        file.truncate()


class ReadyTree:
    """One finished directory: `make` fills the empty directory it is given."""

    def __init__(self, make: Callable[[Path], None]) -> None:
        self._directory = tempfile.TemporaryDirectory(
            prefix="vk-ready-", ignore_cleanup_errors=True
        )
        # Explicit: left to the interpreter's exit, the directory warns that nobody removed it.
        atexit.register(self._directory.cleanup)
        self._root = Path(self._directory.name).resolve()
        make(self._root)
        self._made = _contents(self._root)

    def copy(self, into: Path) -> None:
        """Copy the finished directory's content into `into`, an existing directory."""

        shutil.copytree(self._root, into, dirs_exist_ok=True)
        for link in list(into.glob("*/.git/worktrees/*/gitdir")):
            # It names the worktree's `.git` file by the path in the finished directory.
            named = Path(link.read_text(encoding="utf-8").rstrip("\n"))
            own = into / named.relative_to(self._root)
            _rewrite(link, f"{own.as_posix()}\n")
            _rewrite(own, f"gitdir: {link.parent.as_posix()}\n")

    def verify(self) -> list[str]:
        """The paths added to, taken from or changed in the finished directory since it was made."""

        now = _contents(self._root)
        return sorted(
            path for path in self._made.keys() | now.keys() if self._made.get(path) != now.get(path)
        )


#: What each key's `make` made in this process.
_READY: dict[object, ReadyTree] = {}


def copy_for(
    test: unittest.TestCase, key: object, make: Callable[[Path], None], into: Path
) -> None:
    """Copy into `into` what `make` makes, made at the first call with `key` in this process.

    After `test` the finished one is compared with what was made. A test that changed it
    fails, naming the paths, and the next one gets a new one, so no other test fails for it.
    """

    if key not in _READY:
        _READY[key] = ReadyTree(make)
    ready = _READY[key]
    ready.copy(into)

    def hold() -> None:
        if changed := ready.verify():
            del _READY[key]
            test.fail(f"this test changed the ready tree others copy: {', '.join(changed)}")

    test.addCleanup(hold)
