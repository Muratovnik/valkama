"""What an interrupted run of `tests/parallel.py` had already passed, kept for `--resume`.

A client that restarts, a reboot or a killed process ends a long run with no verdict. So a
run leaves each module that passed as a part, in the ignored `.cache/suite-parts/`, and the
same command with `--resume` goes on from them. Without the flag a run starts from nothing.
A part counted wrongly is a test nobody ran behind a green verdict, so a part is taken only
where nothing says otherwise, and every doubt runs the module again:

- it holds a module that passed whole: one that failed, was cut off, skipped a test or ran
  none leaves no part;
- it is of the same selection, under the same conditions (`Conditions`): the content of the
  tree as `run_record.tree_state` tells it, the interpreter with its packages, the
  environment the workers start with, coverage or not, the limit of a test, and Git, node
  and the installed npm modules. How many ran at once is no condition: the gate decides it;
- the tree stayed as it was while the module ran. The files' sizes and times are compared
  with those at the start before a part is written, so an edit during the run keeps what
  ended after it from becoming a part, also when it is taken back before the repeat;
- its coverage data, under coverage, is there byte for byte.

Where the conditions cannot be told, as outside a `.venv`, nothing is kept or taken.

A run that reaches its verdict, passed or failed, removes its parts. Those of a run that did
not are removed by the first run after `KEEP_SECONDS`. A lock the running process holds keeps
two runs of one selection from sharing a directory: the second keeps no parts.

`tests/parallel.py` imports this without the `tests` package, whose import moves the
environment, so what needs the package runs in a process of its own (`main`).
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from collections.abc import Callable, Collection, Mapping
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO

if TYPE_CHECKING or __package__:
    from tests import temporary_roots
else:
    import temporary_roots

from server import processes, store_lock

CHECKOUT = Path(__file__).resolve().parents[1]
#: Where a checkout keeps the parts, a directory for each selection.
PLACE = Path(".cache") / "suite-parts"
CONDITIONS = "conditions.json"
#: How long the parts of an interrupted run are good for, and stay on the disk.
KEEP_SECONDS = 24 * 3600.0
#: The tree is looked at again once this many times the last look's own cost has passed,
#: so looking takes at most a twentieth of the run.
LOOK_SHARE = 20
#: How long `--resume` waits for the conditions, a second or two where nothing hangs.
ANSWER_SECONDS = 120.0
#: What a process of its own runs to answer for the root it is given.
QUESTION = (
    "import sys; from pathlib import Path; from tests import suite_parts;"
    " suite_parts.main(Path(sys.argv[1]))"
)
#: The basename of the coverage data, which `coverage combine DIR` looks for.
DATA = "data"

#: The variables that differ from one client session, or one run, to the next and say
#: nothing of the tests. That one is set still counts; any other counts with its value.
SESSION_VARIABLES = frozenset(
    {
        "CHROME_CRASHPAD_PIPE_NAME",
        "CLAUDE_CODE_CHILD_NOTES_DIR",
        "CLAUDE_CODE_MESSAGING_SOCKET",
        "CLAUDE_CODE_MESSAGING_TOKEN",
        "CLAUDE_CODE_SESSION_ID",
        "CLAUDE_PID",
        "CODEX_SESSION_ID",
        "CODEX_THREAD_ID",
        "CODEX_TOOL_CALL_ID",
        "HEAVY_GATE_K",
        "HEAVY_GATE_LEASE",
        "VALKAMA_RUN_RECORD",
        "VSCODE_IPC_HOOK",
        "VSCODE_PID",
    }
)
#: What a shell or a driver sets for each process anew, its name included.
_PER_PROCESS = re.compile(r"_|OLDPWD|PWD|SHLVL|EFC_\d+_\d+")
#: Search paths outside the environment, whose content its digest does not cover.
_OUTSIDE = ("PYTHONHOME", "PYTHONPATH", "PYTHONUSERBASE")

#: What a run's modules ran under, by name; None when it cannot be told.
Conditions = dict[str, object]


@dataclass(frozen=True)
class Part:
    """One module that passed whole."""

    module: str
    ran: int
    seconds: float
    expected_failures: int = 0
    #: The digest of each file of its coverage data.
    data: Mapping[str, str] = field(default_factory=dict)


def _digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def variables(environment: Mapping[str, str]) -> dict[str, str]:
    """The environment as conditions keep it: digests, so that no value is written."""

    return {
        name: "set" if name in SESSION_VARIABLES else _digest(value.encode("utf-8", "replace"))
        for name, value in environment.items()
        if not _PER_PROCESS.fullmatch(name)
    }


def found_conditions(root: Path) -> Conditions | None:
    """The conditions only the `tests` package can tell; None when one of them cannot be."""

    from tests import run_record, unit_environment

    tree = run_record.tree_state(root)
    packages = unit_environment._snapshot(Path(sys.executable))
    if not tree["head"] or not packages or any(os.environ.get(name) for name in _OUTSIDE):
        return None
    modules = {}
    for package in ("web", "desktop"):
        installed = root / package / "node_modules" / ".package-lock.json"
        modules[package] = _digest(installed.read_bytes()) if installed.is_file() else None
    tree.pop("paths", None)  # `changes` is the digest of them
    return {
        **{f"tree {name}": value for name, value in tree.items()},
        "Python environment": packages,
        "npm modules": modules,
        "tools": {
            **run_record.node_versions(),
            "git": run_record._version(["git", "--version"]),
        },
    }


def main(root: Path) -> None:
    """What `Parts` starts: the answer of `found_conditions`, on the standard output."""

    sys.stdout.write(json.dumps(found_conditions(root)))


def look(root: Path) -> dict[str, tuple[int, ...]] | None:
    """The commit and each file's size and times, which any write moves; None outside Git."""

    seen: dict[str, tuple[int, ...]] = {}
    listed = []
    for arguments in (
        ("rev-parse", "HEAD"),
        ("ls-files", "-z", "--cached", "--others", "--exclude-standard"),
    ):
        try:
            found = subprocess.run(
                ["git", "-C", str(root), *arguments],
                capture_output=True,
                stdin=subprocess.DEVNULL,
                creationflags=processes.NO_WINDOW,
                check=False,
            )
        except OSError:
            return None
        if found.returncode != 0:
            return None
        listed.append(found.stdout)
    seen["HEAD"] = tuple(listed[0].strip())
    for name in listed[1].split(b"\0"):
        if name:
            path = os.fsdecode(name)
            try:
                stat = os.stat(root / path, follow_symlinks=False)
            except OSError:
                seen[path] = ()
            else:
                seen[path] = (stat.st_size, stat.st_mtime_ns, stat.st_ino)
    return seen


def differing(before: Mapping[str, object], now: Mapping[str, object]) -> list[str]:
    """The names under which two states differ, those of a nested one spelled out."""

    names = []
    for name in sorted(before.keys() | now.keys()):
        old, new = before.get(name), now.get(name)
        if old == new and (name in before) == (name in now):
            continue
        if isinstance(old, dict) and isinstance(new, dict):
            names += [f"{name}: {inner}" for inner in differing(old, new)]
        else:
            names.append(name)
    return names


def _write(path: Path, record: object) -> None:
    partial = path.with_name(f"{path.name}.tmp")
    partial.write_text(json.dumps(record), encoding="utf-8", newline="\n")
    os.replace(partial, path)


def _read(path: Path) -> dict | None:
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return None
    return record if isinstance(record, dict) else None


def _lock(directory: Path) -> BinaryIO | None:
    """The directory's lock, held, or None when another process holds it."""

    try:
        owner = (directory / temporary_roots.OWNER).open("a+b")
    except OSError:
        return None
    if store_lock.try_lock(owner):
        return owner
    owner.close()
    return None


def _remove(directory: Path, owner: BinaryIO) -> None:
    """Remove a directory whose lock is held here; what stays goes at a later sweep."""

    temporary_roots.clear(directory, 0.0, keep=temporary_roots.OWNER)
    owner.close()
    with contextlib.suppress(OSError):
        (directory / temporary_roots.OWNER).unlink()
        directory.rmdir()


def sweep(place: Path) -> None:
    """Remove the parts nobody went on from within `KEEP_SECONDS`."""

    with contextlib.suppress(OSError):
        for directory in sorted(place.iterdir()):
            conditions = directory / CONDITIONS
            made = (conditions if conditions.exists() else directory).stat().st_mtime
            if time.time() - made > KEEP_SECONDS and (owner := _lock(directory)) is not None:
                _remove(directory, owner)


class Parts:
    """The parts of one run: those it takes over, and those it leaves if it is cut off.

    Made by `begin`; `taken` first, then `passed`, `failed` and `settle` as modules end,
    and `discard` at the verdict. `close` always, which leaves what is kept.
    """

    def __init__(
        self,
        directory: Path,
        owner: BinaryIO,
        root: Path,
        parameters: Conditions,
        say: Callable[[str], None],
    ) -> None:
        self.directory = directory
        #: One for all modules: their directories would outgrow Windows' longest command line.
        self.data_directory = directory / "coverage"
        self._owner = owner
        self._root = root
        self._parameters = parameters
        self._say = say
        self._start: Mapping[str, object] | None = None
        self._look_cost = 0.0
        self._looked = 0.0
        self._pending: list[Part] = []
        self._conditions: Conditions | None = None
        self._keeps = False
        self._answer = directory / "answer.json"
        self._probe: processes.TreeProcess | None = None

    @classmethod
    def begin(
        cls,
        root: Path,
        modules: Collection[str],
        *,
        coverage: bool,
        test_seconds: float,
        environment: Mapping[str, str],
        say: Callable[[str], None],
    ) -> Parts | None:
        """The parts of a run of `modules`, None while another run of them is going."""

        place = root / PLACE
        sweep(place)
        selection = json.dumps([sorted(set(modules)), coverage])
        directory = place / _digest(selection.encode())[:16]
        directory.mkdir(parents=True, exist_ok=True)
        owner = _lock(directory)
        if owner is None:
            say("Another run of these modules is going here, so this one keeps no parts.")
            return None
        parameters: Conditions = {
            "coverage": coverage,
            "limit of a test": test_seconds,
            "interpreter": [sys.executable, sys.flags.utf8_mode],
            "variable": variables(environment),
        }
        return cls(directory, owner, root, parameters, say)

    def taken(self, *, resume: bool) -> list[Part]:
        """The parts to go on from, none unless `resume`; whatever else was left is removed."""

        # Before the conditions are asked for: a change since is a change of the run.
        self._start = look(self._root)
        self._keeps = self._start is not None
        parts: list[Part] = []
        if resume:
            parts, failed, why = self._left()
            if parts:
                self._say(f"Going on from an interrupted run: {len(parts)} modules passed in it.")
            else:
                self._say(f"Starting from nothing: {why}.")
            if failed:
                self._say(f"Failed in the interrupted run: {', '.join(failed)}.")
        if not parts:
            temporary_roots.clear(self.directory, 0.0, keep=temporary_roots.OWNER)
            if any(entry.name != temporary_roots.OWNER for entry in self.directory.iterdir()):
                self._stop_keeping("what an earlier run left could not be removed")
        if self._keeps and self._conditions is None:
            self._ask()
        return parts

    def _left(self) -> tuple[list[Part], list[str], str]:
        """The parts there that count now, the modules that failed beside them, and why none does."""

        if not self._keeps:
            return [], [], "this is no Git checkout"
        before = _read(self.directory / CONDITIONS)
        if before is None:
            return [], [], "no interrupted run of the same modules left any that passed"
        started = before.pop("started", None)
        if not isinstance(started, int | float) or not 0 <= time.time() - started <= KEEP_SECONDS:
            return [], [], f"the interrupted run is over {KEEP_SECONDS / 3600:g} hours old"
        self._ask()
        if self._probe is not None:
            with contextlib.suppress(subprocess.TimeoutExpired):
                self._probe.wait(timeout=ANSWER_SECONDS)
        if not self._told():
            return [], [], "the conditions of the run cannot be told"
        if not self._unchanged():
            return [], [], "the tree is being changed"
        if names := differing(before, self._conditions or {}):
            more = f" and {len(names) - 5} more" if len(names) > 5 else ""
            return [], [], f"since the interrupted run these differ: {', '.join(names[:5])}{more}"
        parts = [
            part
            for path in sorted(self.directory.glob("*.passed"))
            if (part := self._part(path)) is not None
        ]
        failed = [path.stem for path in sorted(self.directory.glob("*.failed"))]
        return parts, failed, "no part of the interrupted run is whole"

    def _part(self, path: Path) -> Part | None:
        try:
            part = Part(**(_read(path) or {}))
        except TypeError:
            return None
        # The name a module's part is kept under is the module's.
        if part.module != path.stem or part.data != self._data(part.module):
            return None
        return part

    def _data(self, module: str) -> dict[str, str]:
        return {path.name: _digest(path.read_bytes()) for path in self._data_files(module)}

    def _ask(self) -> None:
        with self._answer.open("wb") as answer:
            self._probe = processes.TreeProcess(
                [sys.executable, "-c", QUESTION, str(self._root)],
                cwd=CHECKOUT,
                stdin=subprocess.DEVNULL,
                stdout=answer,
                stderr=subprocess.DEVNULL,
                creationflags=processes.NO_WINDOW,
                kill_on_close=True,
                start_new_session=True,
            )

    def _told(self) -> bool:
        """Whether the conditions are known by now; without an answer nothing more is kept."""

        if self._conditions is not None:
            return True
        if not self._keeps or self._probe is None or self._probe.poll() is None:
            return False
        answer = _read(self._answer)
        processes.stop_process_tree(self._probe)
        self._probe = None
        if answer is None:
            self._keeps = False
            return False
        # As JSON gives them back, which is how the next run compares them.
        self._conditions = json.loads(json.dumps({**answer, **self._parameters}))
        return True

    def _unchanged(self) -> bool:
        started = time.monotonic()
        now = look(self._root)
        self._looked = time.monotonic()
        self._look_cost = self._looked - started
        if self._start is not None and now == self._start:
            return True
        names = differing(self._start or {}, now or {})
        self._stop_keeping(f"the tree changed during the run ({', '.join(names[:3])})")
        return False

    def _stop_keeping(self, why: str) -> None:
        self._keeps = False
        self._pending.clear()
        self._say(f"No further module is kept for --resume: {why}.")

    def data_file(self, module: str) -> Path:
        """The file the coverage of `module` goes by, rid of what a run cut off left there."""

        self.data_directory.mkdir(exist_ok=True)
        for path in self._data_files(module):
            path.unlink()
        return self.data_directory / self._data_name(module)

    @staticmethod
    def _data_name(module: str) -> str:
        # The hyphen, which no module has, ends the name: coverage adds the process after it.
        return f"{DATA}.{module}-"

    def _data_files(self, module: str) -> list[Path]:
        return sorted(self.data_directory.glob(f"{self._data_name(module)}*"))

    def passed(self, module: str, ran: int, seconds: float, expected_failures: int) -> None:
        """Note a module that passed whole. `settle` writes it."""

        if self._keeps:
            data = self._data(module)
            if bool(data) == bool(self._parameters["coverage"]):
                self._pending.append(Part(module, ran, seconds, expected_failures, data))

    def failed(self, module: str) -> None:
        """Leave the name of a module that failed, for the run that goes on to say."""

        with contextlib.suppress(OSError):
            (self.directory / f"{module}.failed").touch()

    def settle(self) -> None:
        """Write the noted parts, once the tree is seen to be what they were to run on."""

        due = time.monotonic() - self._looked >= LOOK_SHARE * self._look_cost
        if not self._pending or not due or not self._told() or not self._unchanged():
            return
        conditions = self.directory / CONDITIONS
        try:
            if not conditions.exists():
                _write(conditions, {**(self._conditions or {}), "started": time.time()})
            for part in self._pending:
                _write(self.directory / f"{part.module}.passed", asdict(part))
        except OSError as error:
            self._stop_keeping(f"its part could not be written: {error}")
        self._pending.clear()

    def discard(self) -> None:
        """Remove the parts: the run they were kept for has its verdict."""

        self._end_probe()
        _remove(self.directory, self._owner)

    def close(self) -> None:
        self._end_probe()
        self._owner.close()

    def _end_probe(self) -> None:
        if self._probe is not None:
            processes.stop_process_tree(self._probe)
            self._probe = None
