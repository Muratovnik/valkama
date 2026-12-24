"""A test that reads a file `tests/affected.py` does not know it reads fails.

`tests/affected.py` finds the tests a changed file of `desktop/`, `windows/` or
`.github/`, or `pyproject.toml`, reaches by what their text names or declares, and
`tests/record_chain.py` carries the rest of a passed suite over such a change. A test
that builds the path from parts, or reads the file through a module of the server, would
be left out without a word. So each test process watches what it opens there and which
programs it starts, and the test running at the time fails, saying what to declare:

- the file, named in the module or in a helper it imports, or its directory in
  `READS_DIRECTORIES`; a file a module of the server reads as it is imported belongs in
  `READ_ON_IMPORT` of `tests/affected.py`;
- a start of this checkout's `valkama.py`, whose imports no import of the test shows, in
  `STARTS_PROGRAM` there.

It does not see what a child process opens, nor a read made before the suite's package
was imported. Python files are left out: a module is imported, not read, and `unittest`
discovery imports every one.
"""

from __future__ import annotations

import importlib.util
import os
import re
import sys
import unittest
from collections.abc import Callable, Iterable, Sequence
from pathlib import Path, PureWindowsPath
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
#: Where a read has to be declared; the rest of the tree is matched as it always was.
DIRECTORIES = ("desktop/", "windows/", ".github/")
FILES = ("pyproject.toml",)
#: What an install or a build leaves there, which Git does not track.
_UNTRACKED = re.compile(r"(?:^|/)(?:node_modules|dist|__pycache__)/")
_PROGRAM = "valkama.py"

_unknown: list[str] = []
_seen: set[str] = set()


def watched(path: str) -> bool:
    """Whether a read of this repository path has to be declared."""

    if path.endswith((".py", ".pyc")) or _UNTRACKED.search(path):
        return False
    return path.startswith(DIRECTORIES) or path in FILES


def _repository_path(given: object, base: str) -> str | None:
    if not isinstance(given, str | bytes | os.PathLike):
        return None
    full = os.path.abspath(os.path.join(base, os.fsdecode(given)))
    root = str(ROOT) + os.sep
    # The rest keeps its case, which is what the selection compares.
    inside = os.path.normcase(full).startswith(os.path.normcase(root))
    return full[len(root) :].replace(os.sep, "/") if inside else None


def loaded_tests() -> list[str]:
    """The modules of `tests/` in this process, by name."""

    return [name for name in list(sys.modules) if name.startswith("tests.")]


def reads(path: str, modules: Iterable[str]) -> bool:
    """Whether the selection takes one of `modules` for a reader of `path`."""

    # Imported only for a read in question: it loads grimp, which few test processes need.
    from tests import affected

    if path in affected.READ_ON_IMPORT:
        return True
    for module in modules:
        if module in affected.WHOLE_TREE:
            return True
        source = ROOT / f"{module.replace('.', '/')}.py"
        if not source.is_file():
            continue
        if affected.reads_path(source.name, source.read_text(encoding="utf-8"), path):
            return True
    return False


def _asks_git(command: str | Sequence[object]) -> bool:
    """Whether a command is Git's: one names the program as a file and starts nothing."""

    if isinstance(command, str):
        # A path with a space stands in quotes, as `subprocess.list2cmdline` writes it.
        quoted, plain = command.startswith('"'), command.split(maxsplit=1)
        program = command[1:].partition('"')[0] if quoted else "".join(plain[:1])
    else:
        program = str(command[0]) if command else ""
    return PureWindowsPath(program).stem.lower() == "git"


def _starts_program(command: str | Sequence[object], cwd: object) -> bool:
    if _asks_git(command):
        return False
    words = command.split() if isinstance(command, str) else command
    base = os.fsdecode(cwd) if isinstance(cwd, str | bytes | os.PathLike) else os.getcwd()
    return any(
        str(word).strip("\"'").endswith(_PROGRAM)
        and _repository_path(str(word).strip("\"'"), base) == _PROGRAM
        for word in words
    )


def _watch(event: str, given: tuple[Any, ...]) -> None:
    if event == "open":
        path = _repository_path(given[0], os.getcwd())
        if path is None or path in _seen or not watched(path):
            return
        _seen.add(path)
        _unknown.append(path)
    elif event == "subprocess.Popen" and _PROGRAM not in _seen:
        if _starts_program(given[1], given[2]):
            _seen.add(_PROGRAM)
            _unknown.append(_PROGRAM)


def undeclared(found: Iterable[str], modules: Iterable[str]) -> list[str]:
    """What to say of each path of `found` that the selection does not know `modules` read."""

    modules = list(modules)
    said = []
    for path in found:
        if path == _PROGRAM:
            from tests import affected

            if not affected.STARTS_PROGRAM.keys().isdisjoint(modules):
                continue
            said.append(f"started {_PROGRAM}: add the module to STARTS_PROGRAM")
        elif not reads(path, modules):
            said.append(f"read {path}: name the file or declare its directory in READS_DIRECTORIES")
    return said


def fail_if_undeclared() -> None:
    """Fail for each such read since the last call, if there are any."""

    found = list(_unknown)
    _unknown.clear()
    # The selection needs grimp; on a Python without it there is nothing to hold a test to.
    if not found or importlib.util.find_spec("grimp") is None:
        return
    if said := undeclared(found, loaded_tests()):
        raise AssertionError(
            "tests/affected.py would not run this test after a change of what it reads"
            " (tests/placed_reads.py): it " + "; it ".join(said)
        )


def install() -> None:
    """Hold every test of this process to its declarations."""

    sys.addaudithook(_watch)
    run: Callable[..., Any] = unittest.TestCase.run

    def guarded_run(self: unittest.TestCase, result: Any = None) -> Any:
        self.addCleanup(fail_if_undeclared)
        return run(self, result)

    unittest.TestCase.run = guarded_run  # type: ignore[method-assign]
