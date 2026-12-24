"""Run test modules in several processes at once, with one verdict for all of them.

    python tests/parallel.py [--jobs N] [--coverage] [--resume] [--shard I/N | MODULE ...]
    python tests/parallel.py --join DIR

With no MODULE it runs the whole suite: every module `unittest discover -s . -p
"test_*.py"` finds, found the way discovery walks the `tests` package. Each
module runs in a process of its own, `python -m tests.parallel --worker`, which
imports the `tests` package first, as `python -m unittest tests.<module>` does:
so each has its own throwaway store, `LOCALAPPDATA` and global Git file, and no
module reads state another left in memory. What a module started and left running
ends with its process, and every process ends with this one, however it ends. At most `--jobs` of them run at once,
the longest first by the last run's times.

The verdict is unittest's, summed: every module's failures, errors and skips are
listed with the module, the closing lines are unittest's own (`Ran N tests in`,
then `OK` or `FAILED (...)`), and the exit code is 1 when any module failed or
errored. A process that ends without its report, killed or crashed, counts as an
error of its module, and so does one whose exit code disagrees with its report;
nothing is lost because a module took its process down. One Windows ended before
Python ran is said not to have started, with the code. A module named twice
runs once.

A test that runs past `--test-seconds` ends its module's process, which prints the
stack of every thread first, and the verdict names the test. The limit is for one that
hangs, waiting for a child or a lock, far above the time of any that works: without it
the run is ended from outside, with no verdict and no name.

A run that is cut off, by a killed process or a reboot, leaves the modules that passed
whole, and the same command with `--resume` runs the rest. It goes on only from the same
content of the tree under the same conditions, as `tests/suite_parts.py` says, and starts
from nothing otherwise, saying why. Without the flag every module runs. The closing line
says how many modules were taken over.

`--shard I/N` runs one part of the whole suite of N, for the hosted run, whose machines
are too small for all of it in one job (`tests/shards.py`). A part that passed leaves a
receipt of its modules beside the coverage data. `--join DIR` reads the parts under
DIR, each a receipt with its data, refuses them unless they are together the whole
suite, and combines their data into the file `coverage report` reads.

The whole suite is refused before anything starts, and before the heavy-process
gate is asked for a lease, when the interpreter's SQLite is older than the one the
work-model migration needs (`server/store.py`, `WORK_MODEL_SQLITE`): exit code 2,
and a line beginning `Refused, no test ran: `. A run of named modules is not
refused, since a module that does not reach the migration runs on any SQLite.

The run takes a lease at the machine's heavy-process gate, through
`tests/heavy_gate.py`, as the kind `KIND` sized by its modules and wanting `--jobs`
processes at once, and runs as many as the share K the gate gives; unless a holder
started it, as `tests/isolated.py gates` does, whose lease gives it K the same way.
The run the gate starts is told so by `--gated` and takes no lease again. Where no
gate is installed (CI, a fresh clone) `tests/heavy_gate.py` starts that run
directly, with no lease and no mark of one, and it runs the `--jobs` asked; without
the flag it would ask for a lease again, and each run would start the next until
the machine ran out of memory. In an agent's session a run that finds no room exits 75 at once, saying why;
`HEAVY_GATE_WAIT=1` makes it wait. `--coverage` runs every process
under `coverage run --parallel-mode` and combines their data at the end, into
the data file `coverage report` reads.

One process is still `python -m unittest discover -s . -p "test_*.py"`, or
`tests/affected.py --jobs 1` for a selection.

The run's directory in the temporary one, with every worker's `TEMP` in it, is gone
when the run is, and when it was killed the next run removes it
(`tests/temporary_roots.py`). One that cannot be removed fails the run by name.

This file is a script for its caller and a module for its workers: run as a
script it imports nothing from the `tests` package, whose import moves the
environment every worker must inherit untouched.
"""

from __future__ import annotations

import argparse
import ctypes
import faulthandler
import json
import locale
import os
import subprocess
import sys
import time
import unittest
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from fnmatch import fnmatch
from pathlib import Path
from typing import TYPE_CHECKING, TextIO, override

if TYPE_CHECKING or __package__:
    from server import processes
    from tests import launch_codes, shards, suite_parts, temporary_roots
else:
    # Run as a script, for the reason above; its directory is first on the path then.
    import launch_codes
    import shards
    import suite_parts
    import temporary_roots

    # `temporary_roots` put the repository root on the path.
    from server import processes

ROOT = Path(__file__).resolve().parents[1]

#: The pattern the gates' discovery is spelled with.
PATTERN = "test_*.py"
#: The kind of run this is at the heavy-process gate, as `.heavy-gate.toml` declares it.
KIND = "unittest-parallel"
#: How many processes run at once by default, and fewer on a machine with fewer CPUs.
DEFAULT_JOBS = 8
#: The variable a run under a lease sets for what it starts,
#: `tests.legacy_lock.HELD_BY_ANCESTOR`, held equal by a test: not imported from
#: there, since importing the package moves the environment the workers inherit.
HELD_VARIABLE = "VALKAMA_HEAVY_TEST_LOCK_HELD"
#: The share of processes the gate gave the lease this run is under.
K_VARIABLE = "HEAVY_GATE_K"
#: The flag of the run `tests/heavy_gate.py` starts, at the gate or directly where
#: there is none: that run takes no lease again.
GATED = "--gated"
#: The last run's seconds for each module, which orders the next run.
DURATIONS = ROOT / ".cache" / "test-durations.json"
#: How often the caller looks at its workers.
POLL_SECONDS = 0.05
#: The lines of a crashed module's output the verdict quotes.
TAIL_LINES = 40
#: The longest one test may run, or what stands between two, before it counts as hung:
#: several times the slowest there is, on a loaded machine too.
TEST_SECONDS = 600
#: Where the run under coverage leaves its data, `data_file` of `pyproject.toml`, and
#: a shard its receipt.
COVERAGE_DATA = ROOT / ".cache" / "coverage" / "data"


def default_jobs(cpus: int | None = None) -> int:
    """`DEFAULT_JOBS`, or half the machine's logical CPUs where that is fewer, and at least 1."""

    return max(1, min(DEFAULT_JOBS, (cpus or os.cpu_count() or 1) // 2))


def granted_jobs(jobs: int, environment: Mapping[str, str] = os.environ) -> int:
    """The processes a run under a lease runs at once: the share K its gate gave, else `jobs`."""

    try:
        k = int(environment.get(K_VARIABLE, ""))
    except ValueError:
        return jobs
    return k if k >= 1 else jobs


def whole_suite(root: Path = ROOT, pattern: str = PATTERN, package: str = "tests") -> list[str]:
    """Every test module of the suite, found as discovery walks the `tests` package.

    Discovery enters a directory only when it is a package and takes a file whose
    name matches the pattern and is an identifier; it imports nothing to find them.
    """

    found: list[str] = []

    def walk(directory: Path, package: str) -> None:
        for entry in sorted(directory.iterdir()):
            if entry.is_dir():
                if entry.name.isidentifier() and (entry / "__init__.py").is_file():
                    walk(entry, f"{package}.{entry.name}")
            elif (
                fnmatch(entry.name, pattern) and entry.suffix == ".py" and entry.stem.isidentifier()
            ):
                found.append(f"{package}.{entry.stem}")

    walk(root / package, package)
    return sorted(found)


def ordered(modules: Iterable[str], seconds: Mapping[str, float], root: Path = ROOT) -> list[str]:
    """The longest first by `seconds`; a module with no time before them, the largest file first.

    The longest first keeps one long module from starting last and running on alone.
    """

    def size(module: str) -> int:
        try:
            return (root / f"{module.replace('.', '/')}.py").stat().st_size
        except OSError:
            return 0

    def key(module: str) -> tuple[int, float]:
        known = seconds.get(module)
        return (0, -size(module)) if known is None else (1, -known)

    return sorted(dict.fromkeys(modules), key=key)


def read_durations(path: Path) -> dict[str, float]:
    try:
        recorded = json.loads(path.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return {}
    if not isinstance(recorded, dict):
        return {}
    return {
        str(module): float(value)
        for module, value in recorded.items()
        if isinstance(value, int | float)
    }


def write_durations(path: Path, seconds: Mapping[str, float]) -> None:
    """Merge this run's times into the file, replaced whole so a reader never sees half of it."""

    merged = {**read_durations(path), **seconds}
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    partial.write_text(json.dumps(merged, indent=0, sort_keys=True), encoding="utf-8")
    os.replace(partial, path)


# --- a worker: one module in this process --------------------------------------


def _begun(report: Path) -> Path:
    """The file a worker names each test in as it starts it, read when no report follows."""

    return report.with_name(f"{report.name}.begun")


def _limit(seconds: float) -> None:
    # A thread of the interpreter's own, not Python's: it fires while every Python
    # thread waits, and no test that counts threads sees it.
    faulthandler.dump_traceback_later(seconds, exit=True, file=sys.__stderr__ or sys.stderr)


def _limited_result(report: Path, seconds: float) -> type[unittest.TextTestResult]:
    """unittest's own result, which names each test as it starts and limits its time."""

    class Limited(unittest.TextTestResult):
        @override
        def startTest(self, test: unittest.TestCase) -> None:
            _begun(report).write_text(str(test), encoding="utf-8")
            _limit(seconds)
            super().startTest(test)

        @override
        def stopTest(self, test: unittest.TestCase) -> None:
            super().stopTest(test)
            # What follows, a class's or the module's own clean-up, has the same limit.
            _limit(seconds)

    return Limited


def work(module: str, report: Path, stream: TextIO, test_seconds: float = TEST_SECONDS) -> int:
    """Run `module` here with unittest's own runner, write its report, and exit as unittest would."""

    started = time.monotonic()
    _limit(test_seconds)
    try:
        suite = unittest.defaultTestLoader.loadTestsFromName(module)
        result = unittest.TextTestRunner(
            stream=stream, verbosity=1, resultclass=_limited_result(report, test_seconds)
        ).run(suite)
    finally:
        faulthandler.cancel_dump_traceback_later()
    record = {
        "module": module,
        "ran": result.testsRun,
        "failures": [[str(test), text] for test, text in result.failures],
        "errors": [[str(test), text] for test, text in result.errors],
        "skipped": [[str(test), reason] for test, reason in result.skipped],
        "expected_failures": len(result.expectedFailures),
        "unexpected_successes": [str(test) for test in result.unexpectedSuccesses],
        "successful": result.wasSuccessful(),
        "seconds": time.monotonic() - started,
    }
    partial = report.with_name(f"{report.name}.tmp")
    partial.write_text(json.dumps(record), encoding="utf-8")
    os.replace(partial, report)
    return 0 if result.wasSuccessful() else 1


# --- the caller: every module, a few at a time ----------------------------------


@dataclass
class Outcome:
    """What one module's process left: its report, or why there is none."""

    module: str
    code: int
    seconds: float
    ran: int = 0
    failures: list[tuple[str, str]] = field(default_factory=list)
    errors: list[tuple[str, str]] = field(default_factory=list)
    skipped: list[tuple[str, str]] = field(default_factory=list)
    expected_failures: int = 0
    unexpected_successes: list[str] = field(default_factory=list)
    output: str = ""
    #: Whether it passed in the interrupted run this one goes on from.
    taken: bool = False

    @property
    def successful(self) -> bool:
        return not (self.failures or self.errors or self.unexpected_successes)

    @property
    def whole(self) -> bool:
        """Whether every test of the module ran and passed, which is what `--resume` takes over."""

        return self.successful and self.code == 0 and self.ran > 0 and not self.skipped


def _tail(text: str) -> str:
    return "\n".join(text.splitlines()[-TAIL_LINES:])


def _last_begun(report: Path) -> str:
    """Which test a worker that left no report was at, and since when."""

    begun = _begun(report)
    try:
        test, since = begun.read_text(encoding="utf-8"), time.time() - begun.stat().st_mtime
    except OSError:
        return "and had started none of them"
    return f"{since:.0f} s after it started {test}, the last it started"


def outcome(module: str, code: int, seconds: float, report: Path, output: str) -> Outcome:
    """The module's result from its report; a missing one, or a disagreeing exit code, is an error."""

    found = Outcome(module, code, seconds, output=output)
    try:
        record = json.loads(report.read_text(encoding="utf-8"))
    except OSError, ValueError:
        why = launch_codes.not_started(code)
        if why is not None:
            said = f"the process did not start, so none of its tests ran: {why}"
            found.errors.append((f"{module} (its process)", said))
            return found
        found.errors.append(
            (
                f"{module} (its process)",
                f"the process ended with exit code {code} before it reported its tests,"
                f" {_last_begun(report)};"
                f" the last of its output:\n{_tail(output)}",
            )
        )
        return found
    found.ran = int(record["ran"])
    found.failures = [(test, text) for test, text in record["failures"]]
    found.errors = [(test, text) for test, text in record["errors"]]
    found.skipped = [(test, reason) for test, reason in record["skipped"]]
    found.expected_failures = int(record["expected_failures"])
    found.unexpected_successes = list(record["unexpected_successes"])
    expected = 0 if record["successful"] else 1
    if code != expected:
        found.errors.append(
            (
                f"{module} (its process)",
                f"the process ended with exit code {code} after its tests, where its"
                f" report says {expected}; the last of its output:\n{_tail(output)}",
            )
        )
    return found


def worker_command(
    module: str,
    report: Path,
    *,
    coverage: bool,
    test_seconds: float = TEST_SECONDS,
    data: Path | None = None,
) -> list[str]:
    """The command of a worker; `data` is its coverage data when not the configured file."""

    flags = ["-X", "utf8"] if sys.flags.utf8_mode else []
    measured = ["-m", "coverage", "run", "--parallel-mode"] if coverage else []
    if coverage and data is not None:
        measured.append(f"--data-file={data}")
    return [
        sys.executable,
        *flags,
        *measured,
        *("-m", "tests.parallel", "--test-seconds", f"{test_seconds:g}"),
        *("--worker", str(report), module),
    ]


def worker_environment(base: Mapping[str, str]) -> dict[str, str]:
    """What a worker starts with: the caller's environment without its `VALKAMA_DB`.

    The `tests` package keeps a store the caller names, as `tests/isolated.py gates`
    names its profile's, and points it at the process's own throwaway file only
    when none is named. One process at a time could share the caller's; processes
    at once would write one store together, so each gets its own, as a targeted run
    of one module does.
    """

    return {name: value for name, value in base.items() if name != "VALKAMA_DB"}


def short_path(path: Path) -> str | None:
    """`path` in its 8.3 short form on Windows, or None where there is none.

    None covers the other platforms, a volume that keeps no short names and a failed
    call; the caller then keeps the path it has.
    """

    if sys.platform != "win32":
        return None
    kernel32 = ctypes.WinDLL("kernel32")
    get_short_path = kernel32.GetShortPathNameW
    get_short_path.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32]
    get_short_path.restype = ctypes.c_uint32
    needed = get_short_path(str(path), None, 0)
    if needed == 0:
        return None
    buffer = ctypes.create_unicode_buffer(needed)
    if get_short_path(str(path), buffer, needed) == 0:
        return None
    return buffer.value


def temp_environment(base: Mapping[str, str], scratch: Path) -> dict[str, str]:
    """`base` with `TEMP` and `TMP` at the short form of a directory made in `scratch`.

    The hosted runner gives `TEMP` in 8.3 form, and a test that compares a temporary
    path with one the code resolves must fail here too. So a worker starts with the
    short form when this platform has one, and with `base` as it is otherwise.
    """

    environment = dict(base)
    directory = scratch / "module-temp"
    directory.mkdir()
    try:
        short = short_path(directory)
    except OSError:
        return environment
    if short is not None and short != str(directory):
        environment["TEMP"] = environment["TMP"] = short
    return environment


def _output_codec() -> str:
    # What a worker's streams are written in: it runs with this interpreter's flags.
    return "utf-8" if sys.flags.utf8_mode else locale.getpreferredencoding(False)


def run_modules(
    modules: Sequence[str],
    jobs: int,
    *,
    scratch: Path,
    cwd: Path = ROOT,
    environment: Mapping[str, str] | None = None,
    coverage: bool = False,
    test_seconds: float = TEST_SECONDS,
    parts: suite_parts.Parts | None = None,
    say: Callable[[str], None],
) -> list[Outcome]:
    """Run each module in its own process, `jobs` at a time, in the order given.

    `scratch` holds their reports, logs and temporary files. `parts` keeps what passed.
    """

    pending = list(dict.fromkeys(modules))
    total = len(pending)
    finished: list[Outcome] = []
    running: dict[str, tuple[processes.TreeProcess, Path, Path, float]] = {}
    try:
        started_with = temp_environment(
            worker_environment(os.environ if environment is None else environment), scratch
        )
        while pending or running:
            while pending and len(running) < jobs:
                module = pending.pop(0)
                report = scratch / f"{module}.json"
                log = scratch / f"{module}.log"
                with log.open("wb") as written:
                    process = processes.TreeProcess(
                        worker_command(
                            module,
                            report,
                            coverage=coverage,
                            test_seconds=test_seconds,
                            data=parts.data_file(module) if parts and coverage else None,
                        ),
                        cwd=cwd,
                        env=started_with,
                        stdin=subprocess.DEVNULL,
                        stdout=written,
                        stderr=subprocess.STDOUT,
                        creationflags=processes.NO_WINDOW,
                        # Its tree, on Windows a job and elsewhere a session, ends with it.
                        kill_on_close=True,
                        start_new_session=True,
                    )
                running[module] = (process, report, log, time.monotonic())
            for module, (process, report, log, started) in list(running.items()):
                code = process.poll()
                if code is None:
                    continue
                del running[module]
                # What it left running would keep its files from being removed.
                processes.stop_process_tree(process)
                # For a person reading the run; nothing is decided by this text.
                output = log.read_bytes().decode(_output_codec(), errors="replace")
                done = outcome(module, code, time.monotonic() - started, report, output)
                finished.append(done)
                say(_progress(len(finished), total, done))
                if parts is not None and done.whole:
                    parts.passed(module, done.ran, done.seconds, done.expected_failures)
                elif parts is not None and not done.successful:
                    parts.failed(module)
            if parts is not None:
                parts.settle()
            if running:
                time.sleep(POLL_SECONDS)
    finally:
        for process, _report, _log, _started in running.values():
            processes.stop_process_tree(process)
    return finished


def _progress(index: int, total: int, done: Outcome) -> str:
    width = len(str(total))
    state = "ok" if done.successful else _counts(done.failures, done.errors, [], [])
    return f"[{index:>{width}}/{total}] {done.module}  {state}  {done.seconds:.1f} s"


def _counts(
    failures: Sequence[object],
    errors: Sequence[object],
    skipped: Sequence[object],
    unexpected: Sequence[object],
    expected_failures: int = 0,
) -> str:
    parts = [
        f"{name}={len(found)}"
        for name, found in (("failures", failures), ("errors", errors))
        if found
    ]
    if skipped:
        parts.append(f"skipped={len(skipped)}")
    if expected_failures:
        parts.append(f"expected failures={expected_failures}")
    if unexpected:
        parts.append(f"unexpected successes={len(unexpected)}")
    return ", ".join(parts)


def verdict(
    outcomes: Sequence[Outcome], seconds: float, jobs: int, left: str | None = None
) -> tuple[int, str]:
    """The exit code and the text of the whole run: unittest's, summed over the modules.

    `left` says what of the run's temporary files could not be removed, one more error.
    """

    lines: list[str] = []
    failed = [done for done in outcomes if not done.successful]
    for done in failed:
        lines += ["", f"--- {done.module}: its output ---", done.output.rstrip()]
    failures = [(done.module, *item) for done in outcomes for item in done.failures]
    errors = [(done.module, *item) for done in outcomes for item in done.errors]
    if left is not None:
        errors.append(("the whole run", "its temporary directory", left))
    skipped = [(done.module, *item) for done in outcomes for item in done.skipped]
    unexpected = [(done.module, test) for done in outcomes for test in done.unexpected_successes]
    for kind, found in (("FAIL", failures), ("ERROR", errors)):
        for module, test, text in found:
            lines += ["", "=" * 70, f"{kind}: {test}  [{module}]", "-" * 70, text.rstrip()]
    for module, test in unexpected:
        lines.append(f"UNEXPECTED SUCCESS: {test}  [{module}]")
    if skipped:
        lines.append("")
    for module, test, reason in skipped:
        lines.append(f"skipped: {test}  [{module}]: {reason}")
    ran = sum(done.ran for done in outcomes)
    taken = sum(done.taken for done in outcomes)
    over = f", {taken} of them passed in an interrupted run" if taken else ""
    lines += [
        "-" * 70,
        f"Ran {ran} test{'' if ran == 1 else 's'} in {seconds:.3f}s"
        f" ({len(outcomes)} modules, {jobs} at a time{over})",
        "",
    ]
    expected = sum(done.expected_failures for done in outcomes)
    counts = _counts(failures, errors, skipped, unexpected, expected)
    if errors or failed or not outcomes:
        lines.append(f"FAILED ({counts})" if counts else "FAILED (no module ran)")
        return 1, "\n".join(lines)
    lines.append(f"OK ({counts})" if counts else "OK")
    return 0, "\n".join(lines)


def run(
    modules: Sequence[str],
    jobs: int,
    *,
    coverage: bool = False,
    cwd: Path = ROOT,
    environment: Mapping[str, str] | None = None,
    durations: Path | None = DURATIONS,
    test_seconds: float = TEST_SECONDS,
    shard: shards.Shard | None = None,
    parts: suite_parts.Parts | None = None,
    resume: bool = False,
    say: Callable[[str], None],
) -> int:
    """Run `modules`, the longest first, and say the verdict; its exit code is the run's.

    Of a `shard` that passed it leaves the receipt, in the place of an earlier one. With
    `resume` it runs none of the modules `parts` holds from an interrupted run.
    """

    receipt = cwd / COVERAGE_DATA.relative_to(ROOT).with_name(shards.RECEIPT)
    if shard is not None:
        receipt.unlink(missing_ok=True)
    seconds = read_durations(durations) if durations is not None else {}
    over = [
        Outcome(
            part.module,
            0,
            part.seconds,
            ran=part.ran,
            expected_failures=part.expected_failures,
            taken=True,
        )
        for part in (parts.taken(resume=resume) if parts is not None else ())
    ]
    known = {done.module for done in over}
    chosen = [module for module in ordered(modules, seconds, cwd) if module not in known]
    jobs = max(1, min(jobs, len(chosen) or 1))
    started = time.monotonic()
    scratch = temporary_roots.TemporaryRoot(temporary_roots.PARALLEL)
    names: list[str] = []
    try:
        outcomes = over + run_modules(
            chosen,
            jobs,
            scratch=scratch.path,
            cwd=cwd,
            environment=environment,
            coverage=coverage,
            test_seconds=test_seconds,
            parts=parts,
            say=say,
        )
        elapsed = time.monotonic() - started
    finally:
        names = scratch.remove()
    left = f"{scratch.path} still holds {', '.join(names)}, which something uses" if names else None
    if durations is not None:
        write_durations(durations, {done.module: round(done.seconds, 2) for done in outcomes})
    code, text = verdict(outcomes, elapsed, jobs, left)
    say(text)
    if shard is not None and code == 0:
        ran = {done.module: round(done.seconds, 2) for done in outcomes}
        shards.write_receipt(receipt, shards.Receipt(shard, ran))
    return code


def run_kept(
    modules: Sequence[str],
    jobs: int,
    *,
    coverage: bool,
    test_seconds: float,
    shard: shards.Shard | None = None,
    resume: bool = False,
    cwd: Path = ROOT,
    environment: Mapping[str, str] | None = None,
    say: Callable[[str], None],
) -> int:
    """`run`, whose passed modules stay for `resume` when it is cut off, and its coverage combined."""

    parts = suite_parts.Parts.begin(
        cwd,
        modules,
        coverage=coverage,
        test_seconds=test_seconds,
        environment=worker_environment(os.environ if environment is None else environment),
        say=say,
    )
    try:
        if coverage:
            _coverage("erase", cwd=cwd)
        code = run(
            modules,
            jobs,
            coverage=coverage,
            cwd=cwd,
            environment=environment,
            test_seconds=test_seconds,
            shard=shard,
            parts=parts,
            resume=resume,
            say=say,
        )
        if coverage:
            # Kept until they are combined, so that a run cut off here loses nothing either.
            data = ["--keep", str(parts.data_directory)] if parts is not None else []
            combined = _coverage("combine", "--quiet", *data, cwd=cwd)
            if combined != 0:
                say(f"coverage combine ended with exit code {combined}")
                code = code or combined
        if parts is not None:
            parts.discard()
    finally:
        if parts is not None:
            parts.close()
    return code


def join(directory: Path, suite: Sequence[str], *, cwd: Path = ROOT) -> int:
    """Combine the data of the shards under `directory` when together they ran `suite`."""

    receipts = shards.read_receipts(directory)
    said = shards.complaints(list(receipts.values()), suite)
    data = [path.with_name(COVERAGE_DATA.name) for path in receipts]
    said += [f"{path} is missing beside its receipt" for path in data if not path.is_file()]
    if said:
        _say("\n".join([f"Refused, {directory} does not hold the whole suite:", *said]))
        return 1
    for receipt in receipts.values():
        spent = sum(receipt.seconds.values())
        shard = f"shard {receipt.shard.part}/{receipt.shard.parts}"
        _say(f"{shard}: {len(receipt.seconds)} modules, {spent:.0f} s of them")
    _say(f"Together they ran the whole suite, {len(suite)} modules.")
    return _coverage("combine", "--keep", "--quiet", *map(str, data), cwd=cwd)


def _coverage(*arguments: str, cwd: Path) -> int:
    return subprocess.run(
        [sys.executable, "-m", "coverage", *arguments], cwd=cwd, check=False
    ).returncode


def gate_command(argv: Sequence[str], modules: int, jobs: int) -> list[str]:
    """This run again, under a lease at the heavy-process gate for `modules` wanting `jobs`."""

    gate = str(ROOT / "tests" / "heavy_gate.py")
    return [
        *(sys.executable, gate, "run", "--kind", KIND, "--size", str(modules)),
        *("--want", str(jobs), "--", sys.executable, str(Path(__file__).resolve())),
        *(GATED, *argv),
    ]


def suite_sqlite_refusal() -> str | None:
    """The line refusing the whole suite on a SQLite below the work-model floor, else None.

    The floor and the comparison are `server.store`'s, the ones the migration refuses
    by, and the version is read by the same call it reads. The workers start with
    `sys.executable` too, so the caller's SQLite is the one the suite would run on.
    """

    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    # Imported here, not at the top: a run of named modules never needs the server.
    from server import store

    found = store._running_sqlite()
    if not store.older_than_work_model_floor(found):
        return None
    floor = store.work_model_floor_text()
    return (
        f"Refused, no test ran: this Python runs SQLite {found}, and the whole suite needs"
        f" SQLite {floor} or newer (the work-model migration tests fail below it). Run it with"
        " an interpreter whose SQLite is that or newer: `uv python list` shows the Pythons uv"
        ' has, and `uv run --no-project --python <version> python -c "import sqlite3;'
        " print(sqlite3.sqlite_version)\"` shows one's SQLite. A targeted run,"
        " `python tests/parallel.py MODULE ...`, is not refused."
    )


def _shard(text: str) -> shards.Shard:
    try:
        return shards.parse(text)
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from None


def _say(line: str) -> None:
    sys.stdout.write(f"{line}\n")
    sys.stdout.flush()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python tests/parallel.py",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("modules", nargs="*", metavar="MODULE", help="by default the whole suite")
    parser.add_argument(
        "--jobs", type=int, default=default_jobs(), help="processes at once (default %(default)s)"
    )
    parser.add_argument("--coverage", action="store_true", help="measure every process")
    parser.add_argument(
        "--test-seconds",
        type=float,
        default=TEST_SECONDS,
        metavar="S",
        help="how long one test may run (default %(default)s)",
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="take over the modules that passed in the same run, interrupted, on this content",
    )
    parser.add_argument("--shard", type=_shard, metavar="I/N", help="part I of the suite in N")
    parser.add_argument(
        "--join", type=Path, metavar="DIR", help="combine the parts that ran, one directory each"
    )
    parser.add_argument(
        "--reweigh", type=Path, metavar="DIR", help="write the shards' weights from those parts"
    )
    parser.add_argument("--worker", type=Path, metavar="REPORT", help=argparse.SUPPRESS)
    parser.add_argument(GATED, action="store_true", help=argparse.SUPPRESS)
    arguments = list(sys.argv[1:] if argv is None else argv)
    options = parser.parse_args(arguments)
    if options.worker is not None:
        if len(options.modules) != 1:
            parser.error("a worker runs one module")
        code = work(options.modules[0], options.worker, sys.stderr, options.test_seconds)
        # What is left is the process's own end, which can hang on a thread or a hook.
        _limit(options.test_seconds)
        return code
    if options.join is not None:
        return join(options.join, whole_suite())
    if options.reweigh is not None:
        weights = shards.reweigh(shards.read_receipts(options.reweigh).values())
        _say(f"{shards.WEIGHTS}: {len(weights)} modules")
        return 0
    if options.jobs < 1:
        parser.error("--jobs is a whole number from 1")
    if options.test_seconds <= 0:
        parser.error("--test-seconds is more than 0")
    if options.shard is not None and options.modules:
        parser.error("--shard divides the whole suite and takes no module")
    if not options.modules:
        refusal = suite_sqlite_refusal()
        if refusal is not None:
            _say(refusal)
            return 2
    modules = list(dict.fromkeys(options.modules)) or whole_suite()
    if options.shard is not None:
        index, count = options.shard
        modules = shards.split(modules, count, shards.read_weights())[index - 1]
        if not modules:
            parser.error(f"--shard {index}/{count} holds no module")
    jobs = min(options.jobs, len(modules))
    if not options.gated and HELD_VARIABLE not in os.environ:
        return subprocess.run(gate_command(arguments, len(modules), jobs), check=False).returncode
    jobs = min(granted_jobs(jobs), len(modules))
    return run_kept(
        modules,
        jobs,
        coverage=options.coverage,
        test_seconds=options.test_seconds,
        shard=options.shard,
        resume=options.resume,
        say=_say,
    )


if __name__ == "__main__":
    sys.exit(main())
