"""What `windows/release.py check` owes: the tools of the interpreter running it, or a refusal.

Release Kit substitutes `{python}` with its own interpreter, so the check runs
under whichever Python launched the release. It used to find half its tools on
`PATH` instead: a shared interpreter without ruff failed with "No module named
ruff", and a venv whose `Scripts` was not on `PATH` ran a shared semgrep whose
dependencies had drifted. Each failure surfaced one stage at a time, minutes in.

These tests hold the two halves of the fix against a fake environment, never
the real one: every tool resolves inside the running interpreter's own
environment, and an environment that lacks a pinned tool is refused before the
first stage with a message saying what to run.

The npm stages are held against a checkout made here, with npm played by a fake
that touches a disk the way npm does: `npm ci` empties the `node_modules` it
finds, through a link too. A release check once did that to the modules every
worktree on the machine shared. The check now runs npm only in a temporary copy
of the checkout's sources, so the checkout's own modules, a directory or a link,
come through unchanged, and the copy is gone when the check ends.

The price stage is held the same way, against a hand-written document in the
shape of LiteLLM's list and never the network: an equal price passes, a
different one fails naming both values, and a list that cannot be read is
refused rather than passed.
"""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import tomllib
import unittest
import zipfile
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest import mock

import coverage
import coverage.cmdline

from tests import heavy_gate, heavy_gate_double
from tests.worktree import link_directory

ROOT = Path(__file__).resolve().parents[1]


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "valkama_release", ROOT / "windows" / "release.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    # A dataclass resolves its annotations through the module's sys.modules entry.
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


release = _load()

PINS = """\
# a comment, then the pins
ruff==0.17.3
typos==1.51.1
vulture==2.16
mypy==2.4.1
import-linter==2.15

coverage==7.17.0
hypothesis==6.170.14
"""

#: The pins of semgrep's environment of its own.
SEMGREP_PINS = "semgrep==1.186.0\n"


def _script(directory: Path, name: str) -> Path:
    """A console script as pip lays one down on this platform."""

    path = directory / (f"{name}.exe" if sys.platform == "win32" else name)
    path.write_bytes(b"")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


#: The real `subprocess.run`, for the Git calls a fake stage runner lets through, and Git
#: found before a test narrows PATH to the scripts it lays down.
_real_run = subprocess.run
_GIT = shutil.which("git") or "git"


def files(top: Path) -> dict[str, bytes]:
    """Every file below `top`, read through a link at the top, by its path relative to it."""

    found = {}
    for parent, _directories, names in os.walk(top):
        for name in names:
            path = Path(parent) / name
            found[path.relative_to(top).as_posix()] = path.read_bytes()
    return found


#: The checkout's working tree as Git reports it, which is what the npm stages check:
#: committed files, a file edited since, and one not yet added. Nothing ignored.
SOURCES = {
    ".gitignore": b"node_modules/\ntest-results/\n",
    "web/package.json": b'{"name": "web"}\n',
    "web/package-lock.json": b'{"lockfileVersion": 3}\n',
    "web/src/main.ts": b"edited in the working tree\n",
    "web/src/new.ts": b"not added yet\n",
    "web/dist/index.html": b"the committed bundle\n",
    "web/dist/stale.js": b"a chunk the next build no longer writes\n",
    "desktop/package.json": b'{"name": "desktop"}\n',
    "desktop/package-lock.json": b'{"lockfileVersion": 3}\n',
    "desktop/main.js": b"main\n",
    # The desktop tests read their samples beside the package, not inside it.
    "tests/fixtures/samples.json": b"[]\n",
}


def make_checkout(checkout: Path) -> Path:
    """A Git checkout holding `SOURCES` in its working tree, an ignored file, and no modules."""

    for name, content in SOURCES.items():
        path = checkout / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"committed\n" if name == "web/src/main.ts" else content)
    git = (_GIT, "-C", str(checkout))
    # Staged, never committed: a commit would run whatever hooks this machine installs.
    _real_run((*git, "init", "-q"), check=True, capture_output=True)
    added = (name for name in SOURCES if name != "web/src/new.ts")
    _real_run((*git, "add", "--", *added), check=True, capture_output=True)
    (checkout / "web/src/main.ts").write_bytes(SOURCES["web/src/main.ts"])
    (checkout / "web/test-results").mkdir()
    (checkout / "web/test-results/report.txt").write_bytes(b"ignored output\n")
    return checkout


class FakeStages:
    """`subprocess.run` for `check`: Git runs for real, every other call is recorded and faked.

    npm is played as it touches a disk. `ci` empties the `node_modules` it finds,
    through a link as well, which is what emptied the shared modules, and installs
    one that holds a link out of the package, as an install may. `run build`
    empties `dist` and writes a bundle there. `fail` names the npm arguments that
    exit non-zero instead, before touching anything.
    """

    def __init__(self, outside: Path, fail: tuple[str, ...] | None = None) -> None:
        self.outside = outside
        self.fail = fail
        self.calls: list = []
        self.copied: dict[str, bytes] | None = None

    def __call__(self, command: tuple[str, ...], **kwargs: object) -> object:
        if command[0] == "git":
            return _real_run((_GIT, *command[1:]), **kwargs)
        self.calls.append(mock.call(command, **kwargs))
        if command[0] == release.NPM:
            cwd = Path(str(kwargs["cwd"]))
            if command[1:] == self.fail:
                raise subprocess.CalledProcessError(1, command)
            if self.copied is None:
                # What the first npm stage found beside it is what every one checks.
                self.copied = files(cwd.parent)
            if command[1:] == ("ci",):
                self.install(cwd / "node_modules")
            elif command[1:] == ("run", "build"):
                shutil.rmtree(cwd / "dist", ignore_errors=True)
                (cwd / "dist").mkdir()
                (cwd / "dist" / "index.html").write_bytes(b"built from " + cwd.name.encode())
        return subprocess.CompletedProcess(command, 0, b"", b"")

    def install(self, modules: Path) -> None:
        if modules.exists():
            for entry in list(modules.iterdir()):
                if entry.is_dir():
                    shutil.rmtree(entry)
                else:
                    entry.unlink()
        else:
            modules.mkdir()
        (modules / ".package-lock.json").write_bytes(b"{}")
        link_directory(modules / "linked", self.outside)


class FakeEnvironment:
    """An interpreter's environment on disk: its executable, its scripts, its installs."""

    SCRIPTS = ("typos", "lint-imports")

    def __init__(
        self,
        root: Path,
        installed: dict[str, str] | None = None,
        *,
        pinned: str = PINS,
        scripts: tuple[str, ...] = SCRIPTS,
    ) -> None:
        self.scripts = root / ("Scripts" if sys.platform == "win32" else "bin")
        self.scripts.mkdir(parents=True)
        self.executable = _script(self.scripts, "python")
        self.installed = dict(release.pins(pinned) if installed is None else installed)
        for name in scripts:
            _script(self.scripts, name)

    def interpreter(self) -> object:
        return release.Interpreter(self.executable, self.scripts, self.installed.get)


def semgrep_environment(root: Path, installed: dict[str, str] | None = None) -> FakeEnvironment:
    """semgrep's environment of its own, holding its pin and its launcher."""

    return FakeEnvironment(root, installed, pinned=SEMGREP_PINS, scripts=("semgrep", "pysemgrep"))


class ReleaseToolchainTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.environment = FakeEnvironment(self.root / "venv")
        self.semgrep = semgrep_environment(self.root / "venv-semgrep")
        # A second environment on PATH holding every script, as a shared
        # install does: nothing may be taken from it.
        self.shared = self.root / "shared"
        self.shared.mkdir()
        for name in (*FakeEnvironment.SCRIPTS, "semgrep", "pysemgrep", "ruff", "mypy"):
            _script(self.shared, name)
        path = mock.patch.dict(os.environ, {"PATH": str(self.shared)})
        path.start()
        self.addCleanup(path.stop)

    def own(self, semgrep: FakeEnvironment | None = None) -> dict[object, object]:
        """semgrep's environment of its own, as `release.own_environments` reads one."""

        environment = self.semgrep if semgrep is None else semgrep
        return {
            release.SEMGREP_ENVIRONMENT: (environment.interpreter(), release.pins(SEMGREP_PINS))
        }

    def toolchain(
        self, interpreter: object | None = None, semgrep: FakeEnvironment | None = None
    ) -> dict[str, tuple[str, ...]]:
        chosen = self.environment.interpreter() if interpreter is None else interpreter
        return release.require_toolchain(chosen, release.pins(PINS), self.own(semgrep))

    def refusal(
        self, interpreter: object | None = None, semgrep: FakeEnvironment | None = None
    ) -> str:
        with self.assertRaises(release.ToolchainError) as refused:
            self.toolchain(interpreter, semgrep)
        return str(refused.exception)

    # -- resolution ---------------------------------------------------------

    def test_every_tool_resolves_inside_the_running_interpreters_environment(self) -> None:
        commands = self.toolchain()
        self.assertEqual(set(release.TOOLS), set(commands))
        executable = str(self.environment.executable)
        for name in ("ruff", "vulture", "mypy", "coverage"):
            self.assertEqual((executable, "-m", name), commands[name], name)
        for name in ("typos", "lint-imports"):
            [found] = commands[name]
            self.assertEqual(self.environment.scripts, Path(found).parent, name)

    def test_semgrep_resolves_inside_its_own_environment_alone(self) -> None:
        # A semgrep the running interpreter holds, as an older `.venv` does,
        # neither stands in for the one of its own environment nor is checked.
        _script(self.environment.scripts, "semgrep")
        self.environment.installed["semgrep"] = "1.150.0"
        [found] = self.toolchain()["semgrep"]
        self.assertEqual(self.semgrep.scripts, Path(found).parent)

    def test_a_script_on_path_does_not_stand_in_for_a_missing_one(self) -> None:
        next(self.environment.scripts.glob("typos*")).unlink()
        message = self.refusal()
        self.assertIn(f"no typos console script in {self.environment.scripts}", message)

    def test_a_script_of_the_running_interpreter_does_not_stand_in_for_semgreps(self) -> None:
        (self.semgrep.scripts / ("semgrep.exe" if sys.platform == "win32" else "semgrep")).unlink()
        _script(self.environment.scripts, "semgrep")
        message = self.refusal()
        self.assertIn(f"no semgrep console script in {self.semgrep.scripts}", message)

    def test_a_script_in_the_current_directory_does_not_stand_in_either(self) -> None:
        # shutil.which searches the current directory first on Windows, even
        # when it is handed a path of its own.
        next(self.environment.scripts.glob("typos*")).unlink()
        here = self.root / "checkout"
        here.mkdir()
        _script(here, "typos")
        previous = Path.cwd()
        os.chdir(here)
        self.addCleanup(os.chdir, previous)
        message = self.refusal()
        self.assertIn(f"no typos console script in {self.environment.scripts}", message)

    def test_the_tool_environment_puts_the_interpreters_scripts_first(self) -> None:
        # semgrep's launcher finds pysemgrep through PATH and only appends its
        # own directory, so a shared copy earlier on PATH would win.
        for key in ("PATH", "Path"):
            with self.subTest(key=key):
                found = release.tool_environment(
                    self.environment.interpreter(), {key: str(self.shared), "OTHER": "kept"}
                )
                self.assertEqual(
                    [str(self.environment.scripts), str(self.shared)],
                    found[key].split(os.pathsep),
                )
                self.assertEqual("kept", found["OTHER"])
                self.assertEqual(2, len(found))

    def test_a_stage_gets_one_environment_whichever_shell_of_a_client_starts_it(self) -> None:
        plain = {"PATH": str(self.shared)}
        client = {**plain, "NO_COLOR": "1", "Force_Color": "3", "ELECTRON_RUN_AS_NODE": "1"}
        interpreter = self.environment.interpreter()

        self.assertEqual(
            release.tool_environment(interpreter, plain),
            release.tool_environment(interpreter, client),
        )

    # -- the early refusal ----------------------------------------------------

    def test_a_missing_or_mismatched_pin_is_refused_with_what_to_run(self) -> None:
        installed = release.pins(PINS)
        del installed["ruff"]
        environment = FakeEnvironment(self.root / "shared-python", installed)
        semgrep = semgrep_environment(self.root / "old-semgrep", {"semgrep": "1.150.0"})
        message = self.refusal(environment.interpreter(), semgrep)
        self.assertIn(str(environment.executable), message)
        self.assertIn("ruff: not installed; requirements-dev.txt pins 0.17.3", message)
        self.assertIn("semgrep: 1.150.0 installed; requirements-semgrep.txt pins 1.186.0", message)
        self.assertNotIn("mypy", message)
        # uv's venv holds no pip, so each way of creating one names its own installer.
        self.assertIn(
            f"uv venv .venv --python {release.VENV_PYTHON}, then uv pip install --python", message
        )
        self.assertIn("python -m venv .venv, then .venv/Scripts/python -m pip install", message)
        self.assertIn("./.github/relkit.ps1 release prepare", message)
        self.assertIn(
            f"uv venv .venv-semgrep --python {release.SEMGREP_ENVIRONMENT.python}, then uv pip"
            " install --python .venv-semgrep/Scripts/python.exe -r requirements-semgrep.txt",
            message,
        )

    def test_semgreps_environment_missing_is_refused_with_how_to_build_it(self) -> None:
        absent = release.environment_interpreter(self.root / "no-venv-semgrep")
        own = {release.SEMGREP_ENVIRONMENT: (absent, release.pins(SEMGREP_PINS))}
        with self.assertRaises(release.ToolchainError) as refused:
            release.require_toolchain(self.environment.interpreter(), release.pins(PINS), own)
        message = str(refused.exception)
        self.assertIn(
            f"semgrep: no environment at {release.SEMGREP_ENVIRONMENT.directory};"
            " build it from requirements-semgrep.txt",
            message,
        )
        self.assertIn("uv venv .venv-semgrep --python", message)

    def test_an_unnamed_tool_with_no_environment_is_not_checked_when_a_subset_is_named(
        self,
    ) -> None:
        absent = release.environment_interpreter(self.root / "no-venv-semgrep")
        own = {release.SEMGREP_ENVIRONMENT: (absent, release.pins(SEMGREP_PINS))}
        commands = release.require_toolchain(
            self.environment.interpreter(), release.pins(PINS), own, only=["ruff", "typos"]
        )
        self.assertEqual({"ruff", "typos"}, set(commands))

    def test_a_named_tool_with_no_environment_is_still_refused(self) -> None:
        absent = release.environment_interpreter(self.root / "no-venv-semgrep")
        own = {release.SEMGREP_ENVIRONMENT: (absent, release.pins(SEMGREP_PINS))}
        with self.assertRaises(release.ToolchainError) as refused:
            release.require_toolchain(
                self.environment.interpreter(), release.pins(PINS), own, only=["semgrep"]
            )
        self.assertIn("semgrep: no environment at", str(refused.exception))

    def test_semgrep_unpinned_in_its_own_requirements_is_refused(self) -> None:
        own = {release.SEMGREP_ENVIRONMENT: (self.semgrep.interpreter(), {})}
        with self.assertRaises(release.ToolchainError) as refused:
            release.require_toolchain(self.environment.interpreter(), release.pins(PINS), own)
        self.assertIn(
            "semgrep: semgrep is not pinned in requirements-semgrep.txt", str(refused.exception)
        )

    def test_a_pin_the_suite_imports_counts_although_no_stage_runs_it(self) -> None:
        installed = release.pins(PINS)
        del installed["hypothesis"]
        message = self.refusal(FakeEnvironment(self.root / "other", installed).interpreter())
        self.assertIn("hypothesis: not installed", message)

    def test_check_refuses_before_any_stage_runs(self) -> None:
        installed = release.pins(PINS)
        del installed["ruff"]
        interpreter = FakeEnvironment(self.root / "bare", installed).interpreter()
        with (
            mock.patch.object(release.subprocess, "run") as run,
            mock.patch.object(release, "require_version") as version,
            self.assertRaises(release.ToolchainError),
        ):
            release.check(interpreter, PINS, self.own())
        run.assert_not_called()
        version.assert_not_called()

    # -- an environment read from its files -----------------------------------

    def test_an_environment_is_read_from_its_own_site_packages(self) -> None:
        directory = self.root / "venv-on-disk"
        if sys.platform == "win32":
            site = directory / "Lib" / "site-packages"
        else:
            site = directory / "lib" / "python3.14" / "site-packages"
        info = site / "semgrep-1.186.0.dist-info"
        info.mkdir(parents=True)
        (info / "METADATA").write_text(
            "Metadata-Version: 2.1\nName: semgrep\nVersion: 1.186.0\n", encoding="utf-8"
        )
        interpreter = release.environment_interpreter(directory)
        self.assertEqual("1.186.0", interpreter.version_of("semgrep"))
        # What the running interpreter has does not answer for it.
        self.assertIsNone(interpreter.version_of("coverage"))
        scripts = directory / ("Scripts" if sys.platform == "win32" else "bin")
        self.assertEqual(scripts, interpreter.scripts)
        self.assertEqual(scripts, interpreter.executable.parent)

    def test_a_stage_runs_with_its_programs_directory_first_on_path(self) -> None:
        [semgrep] = self.toolchain()["semgrep"]
        base = {"PATH": os.pathsep.join([str(self.environment.scripts), str(self.shared)])}
        found = release.program_environment((semgrep, "scan"), base)
        self.assertEqual(
            [str(self.semgrep.scripts), str(self.environment.scripts), str(self.shared)],
            found["PATH"].split(os.pathsep),
        )
        # A program already first, or one PATH resolves, leaves PATH as it was.
        python = str(self.environment.executable)
        self.assertEqual(base, release.program_environment((python, "-m", "ruff"), base))
        self.assertEqual(base, release.program_environment((release.NPM, "test"), base))

    def outside(self) -> Path:
        """A directory outside every checkout and copy, which nothing the check removes enters."""

        outside = self.root / "outside"
        if not outside.is_dir():
            outside.mkdir()
            (outside / "kept").write_bytes(b"kept")
        return outside

    @property
    def temporary(self) -> Path:
        """Where `check` makes its temporary directories, under the temporary root set here."""

        return (self.root / "local" / "Temp" / "codex").resolve()

    def checked(self, checkout: Path, stages: FakeStages) -> None:
        """Run `check` on `checkout`, `stages` standing in for every process but Git."""

        (self.root / "local" / "Temp").mkdir(parents=True, exist_ok=True)
        with (
            mock.patch.object(release, "ROOT", checkout),
            mock.patch.object(release.subprocess, "run", side_effect=stages),
            mock.patch.object(release, "version"),
            mock.patch.object(release, "require_version"),
            mock.patch.object(release.sys, "stdout", io.StringIO()),
            mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.root / "local")}),
            mock.patch.object(release.tempfile, "tempdir", str(self.root / "local" / "Temp")),
        ):
            release.check(self.environment.interpreter(), PINS, self.own())

    def checked_commands(self, checkout: Path | None = None) -> list:
        """Every call but Git's that `check` made on a checkout of `SOURCES`, none for real."""

        stages = FakeStages(self.outside())
        self.checked(checkout or make_checkout(self.root / "checkout"), stages)
        return stages.calls

    def test_check_runs_each_python_stage_from_the_interpreters_environment(self) -> None:
        calls = self.checked_commands()
        python_stages = [call for call in calls if call.args[0][0] != release.NPM]
        self.assertEqual(11, len(python_stages))
        for call in calls:
            command = call.args[0]
            # semgrep alone comes from its environment of its own, and runs with
            # that environment's scripts first; every other stage with the interpreter's.
            own = len(command) > 1 and command[1] == "scan"
            environment = self.semgrep if own else self.environment
            if command[0] != release.NPM:
                self.assertEqual(environment.scripts, Path(command[0]).parent, command)
            path = call.kwargs["env"]["PATH"].split(os.pathsep)
            self.assertEqual(str(environment.scripts), path[0], command)
            if own:
                self.assertEqual(str(self.environment.scripts), path[1], command)
        self.assertEqual(1, sum(call.args[0][1:2] == ("scan",) for call in calls))

    def test_incomplete_scan_keeps_only_the_failure_in_a_private_record(self) -> None:
        for reason in ("Timeout", "Fatal error", None):
            with self.subTest(reason=reason):
                checkout = self.root / f"case-{reason}"

                def stop(
                    command: tuple[str, ...], error: str | None = reason, **_kwargs: object
                ) -> subprocess.CompletedProcess:
                    if "--json-output" in command:
                        path = Path(command[command.index("--json-output") + 1])
                        path.write_text(
                            json.dumps({"errors": [{"type": error}], "results": ["private"]})
                            if error
                            else "{",
                            encoding="utf-8",
                        )
                    return subprocess.CompletedProcess(command, 2)

                errors = io.StringIO()
                with (
                    mock.patch.object(release, "ROOT", checkout),
                    mock.patch.object(release.subprocess, "run", side_effect=stop) as launch,
                    mock.patch.object(release, "task_parent", return_value=self.root),
                    mock.patch.object(release.sys, "stderr", errors),
                    self.assertRaises(subprocess.CalledProcessError) as failed,
                ):
                    release._run_stages([("semgrep", ("semgrep", "scan"), checkout)], {})
                self.assertEqual(2, failed.exception.returncode)
                launch.assert_called_once()
                [record] = (checkout / ".private/checks").glob("*.json")
                report = json.loads(record.read_text(encoding="utf-8"))
                self.assertEqual(2, report["exit"])
                self.assertGreaterEqual(report["seconds"], 0)
                self.assertNotIn("results", report)
                self.assertIn(record.name, errors.getvalue())
                if reason:
                    self.assertEqual([{"type": reason}], report["errors"])
                else:
                    self.assertIn("JSONDecodeError", report["diagnostic"])

    # -- the modules the npm stages run on ------------------------------------

    def test_check_installs_from_each_lockfile_before_any_stage_uses_it(self) -> None:
        calls = self.checked_commands()

        stages = [(call.args[0], Path(call.kwargs["cwd"])) for call in calls]
        npm = [(command[1:], cwd) for command, cwd in stages if command[0] == release.NPM]
        copy = npm[0][1].parent
        self.assertEqual(
            [
                (("ci",), copy / "web"),
                (("ci",), copy / "desktop"),
                (("test",), copy / "desktop"),
                (("run", "check:tokens"), copy / "web"),
                (("run", "lint:dup"), copy / "web"),
                (("run", "lint:dead"), copy / "web"),
                (("run", "check:ui-system"), copy / "web"),
                (("run", "typecheck"), copy / "web"),
                (("run", "lint"), copy / "web"),
                (("run", "test:unit"), copy / "web"),
                (("run", "build"), copy / "web"),
            ],
            npm,
        )
        self.assertEqual(self.temporary, copy.parent.resolve())
        # Ahead of the other Python stages too: a release once ran 1102 s and then failed
        # here. Only the scope question comes before them.
        self.assertEqual([release.NPM, release.NPM], [command[0] for command, _ in stages[1:3]])

    def test_the_npm_stages_name_their_checkout_to_the_heavy_process_gate(self) -> None:
        # The copy they run in is in no repository, where the gate finds no rules.
        checkout = make_checkout(self.root / "checkout")
        calls = self.checked_commands(checkout)
        self.assertEqual(heavy_gate.ROOT_VARIABLE, release.HEAVY_GATE_ROOT)
        for call in calls:
            named = call.kwargs["env"].get(release.HEAVY_GATE_ROOT)
            if call.args[0][0] == release.NPM:
                self.assertEqual(str(checkout), named, call.args[0])
            else:
                self.assertIsNone(named, call.args[0])

    def test_check_compares_prices_right_after_the_installs(self) -> None:
        # A price source that cannot be reached is a network failure like a registry's,
        # so it is met before the suite rather than after it.
        checkout = make_checkout(self.root / "checkout")
        fourth = self.checked_commands(checkout)[3]
        command, cwd = fourth.args[0], fourth.kwargs["cwd"]
        self.assertEqual(
            (str(self.environment.executable), "windows/release.py", "prices"), command
        )
        self.assertEqual(checkout, cwd)

    def test_check_asks_whether_a_bug_is_bound_to_the_version_before_any_other_stage(
        self,
    ) -> None:
        # A bound bug makes every later stage wasted, so its answer comes first.
        checkout = make_checkout(self.root / "checkout")
        first = self.checked_commands(checkout)[0]
        self.assertEqual(
            (str(self.environment.executable), "windows/release.py", "scope"), first.args[0]
        )
        self.assertEqual(checkout, first.kwargs["cwd"])

    def test_the_gates_never_ask_the_planning_store(self) -> None:
        # The gates and the hosted jobs run with no planning store: only a release asks.
        self.assertIn("scope", [stage.name for stage in release.runner_stages(release.CHECK)])
        self.assertNotIn("scope", [stage.name for stage in release.runner_stages(release.GATES)])

    def test_the_suite_runs_in_several_processes_in_a_profile_of_its_own(self) -> None:
        # The release once ran it in one process while the gates ran it in several.
        checkout = make_checkout(self.root / "checkout")
        [suite] = [
            call for call in self.checked_commands(checkout) if "tests/parallel.py" in call.args[0]
        ]
        self.assertEqual(
            (str(self.environment.executable), "tests/parallel.py", "--coverage"), suite.args[0]
        )
        self.assertEqual(checkout, suite.kwargs["cwd"])
        environment = suite.kwargs["env"]
        profile = Path(environment["GIT_CEILING_DIRECTORIES"])
        self.assertTrue(profile.is_relative_to(self.temporary), profile)
        for name in ("VALKAMA_DB", "USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA"):
            self.assertTrue(Path(environment[name]).is_relative_to(profile), name)

    # -- the wait at the heavy-process gate -----------------------------------

    def agent_check(self, wait: str | None) -> list:
        """The calls of a check run in an agent's session, `HEAVY_GATE_WAIT` set to `wait`."""

        environment = {
            name: value
            for name, value in os.environ.items()
            if name not in (*heavy_gate.AGENT_VARIABLES, heavy_gate.WAIT_VARIABLE)
        }
        environment["CLAUDECODE"] = "1"
        if wait is not None:
            environment[heavy_gate.WAIT_VARIABLE] = wait
        with mock.patch.dict(os.environ, environment, clear=True):
            return self.checked_commands(make_checkout(self.root / f"checkout-{wait}"))

    @staticmethod
    def suite_call(calls: list) -> object:
        [suite] = [call for call in calls if "tests/parallel.py" in call.args[0]]
        return suite

    def test_in_an_agent_session_every_stage_waits_at_the_gate_unless_the_caller_chose(
        self,
    ) -> None:
        # The suite is the stage the gate refused with 75, after every stage before it
        # had run: a long run that cannot be asked again decides to wait before its first.
        self.assertEqual(heavy_gate.WAIT_VARIABLE, release.WAIT_VARIABLE)
        calls = self.agent_check(None)
        self.assertGreater(len(calls), 10)
        for call in calls:
            self.assertEqual("1", call.kwargs["env"].get(heavy_gate.WAIT_VARIABLE), call.args[0])
        self.assertTrue(heavy_gate.waits(None, self.suite_call(calls).kwargs["env"]))
        for chosen in ("0", "1"):
            with self.subTest(chosen=chosen):
                calls = self.agent_check(chosen)
                for call in calls:
                    self.assertEqual(chosen, call.kwargs["env"][heavy_gate.WAIT_VARIABLE])

    def test_the_suite_the_check_starts_asks_a_busy_gate_to_wait_for_room(self) -> None:
        # Its environment, given to the gate's client as the runner inside gives it.
        state = self.root / "gate"
        entry = heavy_gate_double.write_entry_point(state)
        flags = {}
        for wait in (None, "0"):
            suite = self.suite_call(self.agent_check(wait))
            done = _real_run(
                (
                    sys.executable,
                    str(ROOT / "tests" / "heavy_gate.py"),
                    "run",
                    "--kind",
                    release.UNITTEST_PARALLEL,
                    "--lock",
                    str(self.root / "earlier.lock"),
                    "--gate",
                    str(entry),
                    "--",
                    sys.executable,
                    "-c",
                    "pass",
                ),
                cwd=ROOT,
                env=suite.kwargs["env"],
                capture_output=True,
                check=False,
            )
            self.assertEqual(0, done.returncode, done.stderr)
            *_, call = heavy_gate_double.calls(state)
            flags[wait] = [flag for flag in call[: call.index("--")] if "wait" in flag]
        self.assertEqual({None: ["--wait"], "0": ["--no-wait"]}, flags)

    def test_a_failed_install_stops_the_check_before_any_other_stage(self) -> None:
        stages = FakeStages(self.outside(), fail=("ci",))
        with self.assertRaises(subprocess.CalledProcessError):
            self.checked(make_checkout(self.root / "checkout"), stages)
        # The scope question, then the failed install, and nothing after it.
        self.assertEqual(2, len(stages.calls))
        self.assertEqual((release.NPM, "ci"), stages.calls[-1].args[0])
        self.assertEqual([], list(self.temporary.iterdir()))

    def test_the_checkouts_own_modules_come_through_the_npm_stages_unchanged(self) -> None:
        # npm ci empties the node_modules it runs on, through a link as well. Run in
        # the checkout other worktrees link their modules to, it emptied theirs.
        layouts = {
            "directories": ("directory", "directory"),
            "web linked": ("link", "directory"),
            "desktop linked": ("directory", "link"),
        }
        for name, kinds in layouts.items():
            with self.subTest(layout=name):
                checkout = make_checkout(self.root / name / "checkout")
                links = {}
                for package, kind in zip(release.NPM_PACKAGES, kinds, strict=True):
                    modules = checkout / package / "node_modules"
                    if kind == "link":
                        target = self.root / name / "shared" / package
                        target.mkdir(parents=True)
                        link_directory(modules, target)
                        links[package] = target.resolve()
                    else:
                        modules.mkdir()
                    (modules / "sentinel").write_bytes(f"{package} modules".encode())
                packages = release.NPM_PACKAGES
                before = {
                    package: files(checkout / package / "node_modules") for package in packages
                }
                stages = FakeStages(self.outside())

                self.checked(checkout, stages)

                after = {
                    package: files(checkout / package / "node_modules") for package in packages
                }
                self.assertEqual(before, after)
                for package, target in links.items():
                    self.assertEqual(target, release.linked_modules(checkout / package), package)
                npm = [
                    Path(call.kwargs["cwd"]).resolve()
                    for call in stages.calls
                    if call.args[0][0] == release.NPM
                ]
                self.assertEqual(11, len(npm))
                for cwd in npm:
                    self.assertTrue(cwd.is_relative_to(self.temporary), cwd)
                    self.assertFalse(cwd.is_relative_to(checkout.resolve()), cwd)
                # What they ran on is the working tree's sources, an edit and a file not yet
                # added included; ignored output and every node_modules left out.
                self.assertEqual(SOURCES, stages.copied)
                # The copy is gone, and the link the install left in it was not entered.
                self.assertEqual([], list(self.temporary.iterdir()))
                self.assertEqual({"kept": b"kept"}, files(self.outside()))

    def test_the_web_build_replaces_the_checkouts_bundle_and_nothing_else(self) -> None:
        # Release Kit's clean-tree check after the checks is what finds a committed bundle
        # that its sources no longer build, so what the copy built lands in the checkout.
        checkout = make_checkout(self.root / "checkout")
        before = files(checkout)

        self.checked(checkout, FakeStages(self.outside()))

        self.assertEqual({"index.html": b"built from web"}, files(checkout / "web" / "dist"))
        after = files(checkout)
        for tree in (before, after):
            for name in [name for name in tree if name.startswith(("web/dist/", ".git/"))]:
                del tree[name]
        self.assertEqual(before, after)

    def test_a_failed_npm_stage_still_removes_the_copy(self) -> None:
        checkout = make_checkout(self.root / "checkout")
        with self.assertRaises(subprocess.CalledProcessError):
            self.checked(checkout, FakeStages(self.outside(), fail=("test",)))
        self.assertEqual([], list(self.temporary.iterdir()))
        self.assertEqual({"kept": b"kept"}, files(self.outside()))
        self.assertEqual(
            SOURCES["web/dist/index.html"], (checkout / "web" / "dist" / "index.html").read_bytes()
        )

    def test_a_copy_that_cannot_be_removed_is_named_and_a_stage_failure_kept(self) -> None:
        remove = shutil.rmtree

        def held(path: str, *args: object, **kwargs: object) -> None:
            if Path(path).name.startswith("valkama-npm-"):
                raise PermissionError(13, "in use", str(path))
            remove(path, *args, **kwargs)

        for fail in (("test",), None):
            with self.subTest(fail=fail):
                checkout = make_checkout(self.root / f"checkout-{bool(fail)}")
                stages = FakeStages(self.outside(), fail=fail)
                errors = io.StringIO()
                expected = subprocess.CalledProcessError if fail else RuntimeError
                with (
                    mock.patch.object(release.shutil, "rmtree", side_effect=held),
                    mock.patch.object(release.sys, "stderr", errors),
                    self.assertRaises(expected) as raised,
                ):
                    self.checked(checkout, stages)
                [left] = list(self.temporary.iterdir())
                said = errors.getvalue() if fail else str(raised.exception)
                self.assertIn(str(left), said)
                self.assertIn("in use", said)
                remove(left)

    def test_modules_are_linked_only_when_they_are_somewhere_else(self) -> None:
        package = self.root / "package"
        package.mkdir()
        self.assertIsNone(release.linked_modules(package), "none at all")

        (package / "node_modules").mkdir()
        self.assertIsNone(release.linked_modules(package), "a directory of its own")

        # A link above the package moves nothing out of it.
        linked_parent = self.root / "linked-parent"
        link_directory(linked_parent, package)
        self.assertIsNone(release.linked_modules(linked_parent), "through a link above it")

        (package / "node_modules").rmdir()
        shared = self.root / "other-checkout"
        shared.mkdir()
        link_directory(package / "node_modules", shared)
        self.assertEqual(shared.resolve(), release.linked_modules(package))

    # -- the pins -------------------------------------------------------------

    def test_pins_are_read_exactly_and_a_loose_one_is_refused(self) -> None:
        self.assertEqual(
            {"ruff": "0.17.3", "import-linter": "2.15"},
            release.pins("ruff==0.17.3\n  # note\n\nimport-linter==2.15  # inline\n"),
        )
        for loose in ("ruff>=0.17", "ruff", "ruff==0.17.3; python_version>'3'"):
            with self.subTest(loose=loose), self.assertRaises(ValueError):
                release.pins(loose + "\n")

    def test_every_tool_the_check_runs_is_pinned_in_the_repository(self) -> None:
        pinned = release.pins((ROOT / "requirements-dev.txt").read_text(encoding="utf-8"))
        for name, tool in release.TOOLS.items():
            with self.subTest(tool=name):
                if tool.environment is None:
                    self.assertIn(tool.distribution, pinned)
                    continue
                # Pinned in its own file and not in the shared one, which the
                # Python `.venv` is built on could not install.
                self.assertTrue(tool.environment.requirements.is_relative_to(ROOT))
                own = release.pins(tool.environment.requirements.read_text(encoding="utf-8"))
                self.assertIn(tool.distribution, own)
                self.assertNotIn(tool.distribution, pinned)

    def test_an_environment_of_its_own_is_ignored_beside_the_projects(self) -> None:
        # Ignored by name, as `.venv` is: ruff and typos read the ignore file,
        # and would otherwise lint the installed packages.
        ignored = (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
        self.assertIn(".venv/", ignored)
        for tool in release.TOOLS.values():
            if tool.environment is not None:
                directory = tool.environment.directory
                self.assertEqual(ROOT, directory.parent)
                self.assertIn(f"{directory.name}/", ignored)


#: A hand-written document in the shape of LiteLLM's price list: USD per token, a
#: vendor's longer cache write named by its length, long prices by the prompt length
#: they start above, and fields the check has no use for. Not a copy of their file.
LITELLM = {
    "claude-opus-5-5": {
        "litellm_provider": "anthropic",
        "input_cost_per_token": 4e-06,
        "input_cost_per_token_batches": 2e-06,
        "cache_read_input_token_cost": 2e-07,
        "cache_creation_input_token_cost": 5e-06,
        "cache_creation_input_token_cost_above_1hr": 8e-06,
        "output_cost_per_token": 2e-05,
        "supports_fast_mode": True,
    },
    "claude-haiku-5-5-20261001": {
        "litellm_provider": "anthropic",
        "input_cost_per_token": 1e-07,
        "cache_read_input_token_cost": 1e-08,
        "cache_creation_input_token_cost": 1.25e-07,
        "cache_creation_input_token_cost_above_1hr": 2e-07,
        "output_cost_per_token": 5e-07,
        "input_cost_per_token_above_100k_tokens": 5e-07,
        "cache_read_input_token_cost_above_100k_tokens": 5e-08,
        "cache_creation_input_token_cost_above_100k_tokens": 6.25e-07,
        "cache_creation_input_token_cost_above_1hr_above_100k_tokens": 1e-06,
        "output_cost_per_token_above_100k_tokens": 2.5e-06,
    },
    "gpt-6.1-sol": {
        "litellm_provider": "openai",
        "input_cost_per_token": 2e-06,
        "input_cost_per_token_priority": 4e-06,
        "cache_read_input_token_cost": 1e-07,
        "cache_creation_input_token_cost": 2.5e-06,
        "cache_creation_input_token_cost_above_12hr": 5e-06,
        "output_cost_per_token": 1e-05,
        "input_cost_per_token_above_272k_tokens": 4e-06,
        "cache_read_input_token_cost_above_272k_tokens": 2e-07,
        "cache_creation_input_token_cost_above_272k_tokens": 5e-06,
        "cache_creation_input_token_cost_above_12hr_above_272k_tokens": 1e-05,
        "output_cost_per_token_above_272k_tokens": 1.5e-05,
    },
    # Another vendor's listing of a model with the same name is not this model.
    "gpt-model": {"litellm_provider": "azure", "input_cost_per_token": 1.0},
    "sample_spec": {"input_cost_per_token": 0.0},
}


def price_table(**overrides: object) -> SimpleNamespace:
    """A price table holding the three models above at the prices above, and one more."""

    from server.telemetry.usage_prices import PRICED_KINDS, Listing, Rates

    listings = {
        "claude-opus-5-5": Listing("anthropic", Rates(4, 0.20, 5, 8, 20)),
        "claude-haiku-5-5": Listing(
            "anthropic",
            Rates(0.10, 0.01, 0.125, 0.20, 0.50),
            Rates(0.50, 0.05, 0.625, 1, 2.50),
            100_000,
        ),
        "gpt-6.1-sol": Listing(
            "openai", Rates(2, 0.10, 2.5, 5, 10), Rates(4, 0.20, 5, 10, 15), 272_000
        ),
        "gpt-model": Listing("openai", Rates(1, 0.1, None, None, 2)),
        "claude-newest-1": Listing("anthropic", Rates(1, 0.1, 1.25, 2, 5)),
        **overrides,
    }
    return SimpleNamespace(PRICED_KINDS=PRICED_KINDS, listings=lambda: dict(listings))


class ReleasePriceTests(unittest.TestCase):
    """The price stage compares the server's table with LiteLLM's list and copies nothing."""

    def refusal(self, table: SimpleNamespace, document: dict | None = None) -> str:
        with self.assertRaises(release.PriceCheckError) as refused:
            release.check_prices(lambda: LITELLM if document is None else document, table)
        return str(refused.exception)

    def test_equal_prices_pass_and_say_how_many_models_were_compared(self) -> None:
        lines = release.check_prices(lambda: LITELLM, price_table())
        self.assertIn("the prices of 3 model(s) agree", lines[0])

    def test_a_model_litellm_does_not_list_is_reported_without_failing(self) -> None:
        lines = release.check_prices(lambda: LITELLM, price_table())
        # The model with a name only another vendor uses there is not listed either.
        self.assertEqual(
            ["claude-newest-1: not listed there", "gpt-model: not listed there"], lines[1:]
        )

    def test_a_wrong_price_fails_naming_the_model_the_rate_and_both_values(self) -> None:
        from server.telemetry.usage_prices import Listing, Rates

        message = self.refusal(
            price_table(**{"claude-opus-5-5": Listing("anthropic", Rates(4, 0.20, 5, 8, 25))})
        )
        self.assertIn("1 price(s) differ", message)
        self.assertIn(
            "claude-opus-5-5 output: Valkama 25 USD per million tokens,"
            " LiteLLM (claude-opus-5-5) 20 USD per million tokens",
            message,
        )
        # What does not differ is not named as a difference.
        self.assertNotIn("claude-opus-5-5 input", message)

    def test_a_long_price_and_a_dated_id_are_compared_too(self) -> None:
        from server.telemetry.usage_prices import Listing, Rates

        haiku = Listing(
            "anthropic",
            Rates(0.10, 0.01, 0.125, 0.20, 0.50),
            Rates(0.50, 0.05, 0.625, 1.5, 2.50),
            100_000,
        )
        message = self.refusal(price_table(**{"claude-haiku-5-5": haiku}))
        self.assertIn(
            "claude-haiku-5-5 cache_write_1h over 100000 prompt tokens: Valkama 1.5 USD per million"
            " tokens, LiteLLM (claude-haiku-5-5-20261001) 1 USD per million tokens",
            message,
        )

    def test_a_price_only_litellm_has_is_a_difference(self) -> None:
        from server.telemetry.usage_prices import Listing, Rates

        sol = Listing("openai", Rates(2, 0.10, 2.5, None, 10), Rates(4, 0.20, 5, 10, 15), 272_000)
        message = self.refusal(price_table(**{"gpt-6.1-sol": sol}))
        self.assertIn(
            "gpt-6.1-sol cache_write_1h: Valkama no price, LiteLLM (gpt-6.1-sol) 5 USD per million"
            " tokens",
            message,
        )

    def test_long_prices_valkama_does_not_model_are_a_difference(self) -> None:
        from server.telemetry.usage_prices import Listing, Rates

        message = self.refusal(
            price_table(**{"gpt-6.1-sol": Listing("openai", Rates(2, 0.10, 2.5, 5, 10))})
        )
        self.assertIn("gpt-6.1-sol: LiteLLM (gpt-6.1-sol) prices prompts over 272k tokens", message)

    def test_a_rate_litellm_does_not_list_is_reported_without_failing(self) -> None:
        document = {
            "claude-opus-5-5": {
                key: value
                for key, value in LITELLM["claude-opus-5-5"].items()
                if key != "cache_creation_input_token_cost_above_1hr"
            }
        }
        lines = release.check_prices(lambda: document, price_table())
        self.assertIn(
            "claude-opus-5-5 cache_write_1h: claude-opus-5-5 lists no"
            " cache_creation_input_token_cost_above_1hr",
            lines,
        )

    def test_a_list_that_cannot_be_read_is_refused_and_nothing_passes(self) -> None:
        source = release.price_list()
        for failure in ("no route to host", "it is not a price list"):
            fetch = mock.Mock(side_effect=source.PriceListError(failure))
            with (
                self.subTest(failure=failure),
                mock.patch.object(release, "price_list", return_value=source),
                mock.patch.object(source, "fetch", fetch),
                self.assertRaises(release.PriceCheckError) as refused,
            ):
                release.check_prices(table=price_table())
            self.assertIn(failure, str(refused.exception))
            self.assertIn("does not pass", str(refused.exception))

    def test_a_list_that_names_none_of_the_models_is_refused_not_passed(self) -> None:
        for document in ({}, {"some-other-model": {"litellm_provider": "anthropic"}}):
            with self.subTest(document=document):
                message = self.refusal(price_table(), document)
                self.assertIn("No price was compared", message)

    def test_the_stage_exits_with_the_refusal(self) -> None:
        refusal = release.PriceCheckError("release check: nothing was compared")
        with (
            mock.patch.object(release, "check_prices", side_effect=refusal),
            mock.patch.object(release.sys, "argv", ["release.py", "prices"]),
            self.assertRaises(SystemExit) as stopped,
        ):
            release.main()
        self.assertEqual("release check: nothing was compared", stopped.exception.code)

    def test_the_servers_own_table_loads_from_its_file(self) -> None:
        table = release.price_table()
        self.assertEqual("anthropic", table.listings()["claude-fable-5-2"].vendor)


class ReleaseCoverageMarginTests(unittest.TestCase):
    """The margin stage reports how far the total stands from the coverage floor.

    The totals are made up: the figures directly, and a coverage data file written
    here for a four-line module, three lines of it run, which is 75%.
    """

    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        # A runner's TEMP may be in 8.3 short form, while coverage reports the long one.
        self.root = Path(scratch.name).resolve()
        # The suite's own runner may name its data file in the environment, which
        # coverage reads before any configuration.
        environment = mock.patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        os.environ.pop("COVERAGE_FILE", None)

    def pyproject(self, fail_under: int, *, data: bool) -> Path:
        data_file = self.root / "data"
        if data:
            module = self.root / "measured.py"
            module.write_text("a = 1\nb = 2\nc = 3\nd = 4\n", encoding="utf-8")
            recorded = coverage.CoverageData(basename=str(data_file))
            recorded.add_lines({str(module): [1, 2, 3]})
            recorded.write()
            recorded.close()
        path = self.root / "pyproject.toml"
        path.write_text(
            f'[tool.coverage.run]\ndata_file = "{data_file.as_posix()}"\n'
            f"[tool.coverage.report]\nfail_under = {fail_under}\nprecision = 2\n",
            encoding="utf-8",
        )
        return path

    def run_stage(self, pyproject: Path) -> str:
        """What the command prints for `pyproject`; a refusal fails the test with its words."""

        stage = release.coverage_margin
        printed = io.StringIO()
        with (
            mock.patch.object(release, "coverage_margin", lambda: stage(pyproject)),
            mock.patch.object(release.sys, "argv", ["release.py", "coverage-margin"]),
            mock.patch.object(release.sys, "stdout", printed),
        ):
            try:
                release.main()
            except SystemExit as stopped:
                self.fail(f"the margin stage refused: {stopped.code}")
        return printed.getvalue()

    def test_a_total_far_above_the_floor_passes_and_prints_the_margin(self) -> None:
        # The floor is raised by a deliberate commit, so a total above it asks for nothing.
        printed = self.run_stage(self.pyproject(50, data=True))
        self.assertIn("75.00%", printed)
        self.assertIn("25.00 points above fail_under = 50", printed)

    def test_the_line_names_the_margin_for_any_total(self) -> None:
        for total, margin in (
            (94.7, "3.70 points above"),
            (92.01, "1.01 points above"),
            (91.0, "0.00 points above"),
            (90.5, "0.50 points below"),
        ):
            with self.subTest(total=total):
                line = release.coverage_margin_line(total, 91)
                self.assertIn(f"{total:.2f}%", line)
                self.assertIn(f"{margin} fail_under = 91", line)

    def test_a_total_under_the_floor_still_fails_the_report(self) -> None:
        # The floor is `coverage report`'s, the step before this stage, and it holds.
        # Each `pyproject` call rewrites the one file, so each floor is read before the next.
        def report(fail_under: int) -> int:
            pyproject = self.pyproject(fail_under, data=True)
            with mock.patch.object(sys, "stdout", io.StringIO()):
                return coverage.cmdline.main(["report", f"--rcfile={pyproject}"])

        self.assertEqual(coverage.cmdline.OK, report(75))
        self.assertEqual(coverage.cmdline.FAIL_UNDER, report(80))
        self.assertIn(
            "5.00 points below fail_under = 80", self.run_stage(self.pyproject(80, data=True))
        )

    def test_no_coverage_data_is_refused_in_words_through_the_command(self) -> None:
        pyproject = self.pyproject(91, data=False)
        stage = release.coverage_margin
        with (
            mock.patch.object(release, "coverage_margin", lambda: stage(pyproject)),
            mock.patch.object(release.sys, "argv", ["release.py", "coverage-margin"]),
            self.assertRaises(SystemExit) as stopped,
        ):
            release.main()
        message = stopped.exception.code
        assert isinstance(message, str)
        self.assertIn("no coverage data to read", message)
        self.assertIn("python tests/parallel.py --coverage", message)

    def test_the_gates_run_the_stage_after_the_report_and_a_release_does_not(self) -> None:
        gates = [stage.name for stage in release.runner_stages(release.GATES)]
        check = [stage.name for stage in release.runner_stages(release.CHECK)]
        self.assertEqual(gates.index("coverage") + 1, gates.index("coverage-margin"))
        self.assertIn("coverage", check)
        self.assertNotIn("coverage-margin", check)


#: A made-up commit id of the full length Git writes.
COMMIT = "0123456789abcdef0123456789abcdef01234567"


class ReleaseInputTests(unittest.TestCase):
    """What Release Kit compares before it counts an earlier pass of `check`."""

    def lines(self, variables: dict[str, str] | None = None, rules: bytes = b"rules") -> list[str]:
        with mock.patch.object(release, "_program_version", return_value="1.0"):
            return release.inputs(variables or {}, lambda _name: rules)

    def test_the_same_inputs_print_the_same_and_a_changed_one_does_not(self) -> None:
        first = self.lines({"VALKAMA_PORT": "1", "HEAVY_GATE_K": "2"})
        self.assertEqual(first, self.lines({"HEAVY_GATE_K": "2", "VALKAMA_PORT": "1"}))
        for name, changed in {
            "a variable of the project": self.lines({"VALKAMA_PORT": "3", "HEAVY_GATE_K": "2"}),
            "a variable no longer set": self.lines({"HEAVY_GATE_K": "2"}),
            "a rule set": self.lines({"VALKAMA_PORT": "1", "HEAVY_GATE_K": "2"}, b"new rules"),
        }.items():
            with self.subTest(name):
                self.assertNotEqual(first, changed)

    def test_the_lease_of_one_run_and_a_strangers_variable_are_not_inputs(self) -> None:
        self.assertEqual(
            self.lines(), self.lines({"HEAVY_GATE_LEASE": "one", "CLAUDE_CODE_SESSION_ID": "two"})
        )

    def test_a_value_is_never_printed(self) -> None:
        self.assertNotIn("private", "\n".join(self.lines({"VALKAMA_AUTHOR": "private"})))

    def test_the_rule_sets_are_those_the_scan_stage_names(self) -> None:
        self.assertEqual(["p/python", "p/security-audit"], release.rule_sets())

    def test_an_input_that_cannot_be_read_is_refused_and_a_missing_program_is_named(self) -> None:
        with (
            mock.patch.object(release.shutil, "which", return_value="tool"),
            mock.patch.object(release, "run", side_effect=RuntimeError("exited 1")),
            self.assertRaisesRegex(release.InputError, "the version of git is not known"),
        ):
            release.inputs({}, lambda _name: b"rules")
        with mock.patch.object(release.shutil, "which", return_value=None):
            self.assertIn("pwsh absent", release.inputs({}, lambda _name: b"rules"))

    def test_the_registry_must_answer_with_rules(self) -> None:
        for status, body in ((404, b"no"), (200, b"")):
            connection = mock.Mock()
            connection.getresponse.return_value = mock.Mock(
                status=status, read=mock.Mock(return_value=body)
            )
            with (
                self.subTest(status=status),
                mock.patch.object(release.http.client, "HTTPSConnection", return_value=connection),
                self.assertRaisesRegex(release.InputError, f"answered {status} for p/python"),
            ):
                release._registry_rules("p/python")
            connection.close.assert_called_once_with()

    def test_the_action_exits_with_the_refusal(self) -> None:
        with (
            mock.patch.object(release, "inputs", side_effect=release.InputError("not read")),
            mock.patch.object(release.sys, "argv", ["release.py", "inputs"]),
            self.assertRaises(SystemExit) as stopped,
        ):
            release.main()
        self.assertEqual("not read", stopped.exception.code)

    def test_the_packages_are_those_of_each_environment_with_their_versions(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            own = release.OwnEnvironment(
                Path(directory) / ".venv-other", Path("requirements.txt"), python="3.14"
            )
            [site] = (
                release.site_packages(own.directory)
                if sys.platform == "win32"
                else [str(own.directory / "lib" / "python3.14" / "site-packages")]
            )
            metadata = Path(site) / "other-2.0.dist-info" / "METADATA"
            metadata.parent.mkdir(parents=True)
            metadata.write_bytes(b"Metadata-Version: 2.1\nName: other\nVersion: 2.0\n")
            with mock.patch.object(release, "own_environments", return_value={own: None}):
                lines = release.packages()
        self.assertEqual(".venv-other other==2.0", lines[-1])
        self.assertIn(f"running coverage=={release._installed('coverage')}", lines)

    def test_release_kit_is_told_every_outside_input_of_the_check(self) -> None:
        declared = tomllib.loads((ROOT / "relkit.toml").read_text(encoding="utf-8"))
        reuse = declared["release"]["reuse"]
        self.assertEqual(
            [["{python}", "windows/release.py", name] for name in ("inputs", "scope", "prices")],
            reuse["tools"],
        )
        self.assertEqual([["{python}", "windows/release.py", "packages"]], reuse["dependencies"])


class ReleaseScopeTests(unittest.TestCase):
    """The scope stage asks the installed Valkama about the version, and nothing else.

    No Valkama runs here: the process is a stand-in, and the installed command is a
    file in a throwaway `LOCALAPPDATA`, so no planning store is ever opened.
    """

    def setUp(self) -> None:
        home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(home.cleanup)
        self.local = Path(home.name)
        patch = mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.local)})
        patch.start()
        self.addCleanup(patch.stop)

    def install(self) -> Path:
        command = self.local / "Valkama" / "bin" / "valkama.cmd"
        command.parent.mkdir(parents=True)
        command.write_bytes(b"@echo off\r\n")
        return command

    def stage(self, *arguments: str, status: int = 0, on_path: str | None = None) -> tuple:
        """What `release.py scope` exits with, and each command it started."""

        ran = mock.Mock(return_value=subprocess.CompletedProcess([], status))
        with (
            mock.patch.object(release.subprocess, "run", ran),
            mock.patch.object(release.shutil, "which", return_value=on_path),
            mock.patch.object(release, "version", return_value="4.5.6"),
            mock.patch.object(release.sys, "argv", ["release.py", "scope", *arguments]),
            mock.patch.object(release.sys, "stdout", io.StringIO()),
            self.assertRaises(SystemExit) as stopped,
        ):
            release.main()
        return stopped.exception.code, [call.args[0] for call in ran.call_args_list]

    def test_the_installed_command_is_asked_about_the_version_in_the_checkout(self) -> None:
        command = self.install()
        status, started = self.stage("--version", "1.2.3", on_path="elsewhere/valkama")
        self.assertEqual(0, status)
        self.assertEqual(
            [
                [
                    str(command),
                    "released",
                    "--before-prepare",
                    "--repo",
                    str(release.ROOT),
                    "--product",
                    "valkama",
                    "--version",
                    "1.2.3",
                ]
            ],
            started,
        )

    def test_the_version_is_the_one_in_the_version_file_unless_one_is_named(self) -> None:
        self.install()
        _status, [command] = self.stage()
        self.assertEqual("4.5.6", command[-1])

    def test_a_refusal_of_the_installed_command_is_the_stages(self) -> None:
        self.install()
        status, _started = self.stage(status=1)
        self.assertEqual(1, status)

    def test_without_the_launchers_command_the_one_on_path_is_asked(self) -> None:
        _status, [command] = self.stage(on_path="elsewhere/valkama")
        self.assertEqual("elsewhere/valkama", command[0])

    def test_with_no_installed_valkama_the_stage_refuses_and_runs_nothing(self) -> None:
        status, started = self.stage()
        self.assertEqual([], started)
        self.assertIsInstance(status, str)
        self.assertIn("no installed Valkama", str(status))
        self.assertIn("launcher install", str(status))


class SourceArchiveTests(unittest.TestCase):
    """The source archive carries the record `launcher install` pins it by.

    The archive has no Git history, so a directory it was unpacked into could not
    be installed. Build now writes the commit it was built from, the version and
    the digest of each file; the record has to list exactly the files the archive
    holds, or the install would check something other than what it copies.
    """

    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name).resolve()
        self.tree = self.root / "tree"
        self.contents = {
            "valkama.py": b"print('entry')\n",
            "VERSION": b"9.9.9\n",
            "server/cli.py": b"# a module\n",
            "web/dist/assets/app.js": bytes(range(256)),
            "docs/guides/установка.md": "текст\n".encode(),
        }
        for name, data in self.contents.items():
            path = self.tree / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        self.target = self.root / "valkama-9.9.9-source.zip"

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def write(self, commit: str = COMMIT) -> None:
        files = sorted(path for path in self.tree.rglob("*") if path.is_file())
        release.write_source_archive(self.target, self.tree, files, commit, "9.9.9")

    def test_the_record_lists_every_file_the_archive_holds_and_nothing_else(self) -> None:
        self.write()
        with zipfile.ZipFile(self.target) as archive:
            held = {name: archive.read(name) for name in archive.namelist()}
        record = json.loads(held.pop("valkama-source.json"))
        self.assertEqual(self.contents, held)
        self.assertEqual(
            {name: hashlib.sha256(data).hexdigest() for name, data in held.items()},
            record["files"],
        )
        # Only what any public archive may hold: no checkout path, no host, no account.
        self.assertEqual({"schema_version", "commit", "version", "files"}, set(record))
        self.assertEqual(
            (1, COMMIT, "9.9.9"), (record["schema_version"], record["commit"], record["version"])
        )

    def test_an_archive_whose_commit_is_not_a_full_id_is_not_left_behind(self) -> None:
        for commit in ("HEAD", COMMIT[:12], COMMIT.upper()):
            with self.subTest(commit=commit):
                with self.assertRaisesRegex(ValueError, "not a full commit id"):
                    self.write(commit)
                self.assertFalse(self.target.exists())

    def test_required_and_empty_commit_arguments(self) -> None:
        for action, extra in (
            ("build", []),
            ("smoke", []),
            ("build", ["--commit="]),
            ("smoke", ["--commit="]),
            ("build-smoke", ["--commit="]),
        ):
            argv = ["release.py", action, "--assets", "a", "--version", "9.9.9", "--work-dir", "w"]
            with self.subTest(action=action, extra=extra):
                with (
                    mock.patch.object(release.sys, "argv", [*argv, *extra]),
                    mock.patch.object(release, action.replace("-", "_")) as called,
                    mock.patch("sys.stderr", io.StringIO()) as said,
                    self.assertRaises(SystemExit),
                ):
                    release.main()
                called.assert_not_called()
                self.assertIn("--commit", said.getvalue())


class SmokeMcpTests(unittest.TestCase):
    def test_the_smokes_mcp_requests_pass_against_the_checkouts_server(self) -> None:
        # The smoke runs only in a release; its space request kept an argument 3.0
        # retired, and the first release smoke after that refused it.
        with tempfile.TemporaryDirectory(prefix="vk-smoke-", ignore_cleanup_errors=True) as work:
            state = Path(work) / "user-state"
            reported = release.smoke_mcp(
                ROOT, state, release.isolated_environment(state), release.version()
            )
        self.assertTrue(reported.startswith(release.version() + "+"), reported)


#: A Release Kit snapshot as build reads it: committed files and no Git. The desktop
#: build reads its package, the NSIS include inside it and the icon beside it.
SNAPSHOT = {
    "VERSION": b"9.9.9\n",
    "valkama.py": b"print('entry')\n",
    "desktop/package.json": b'{"name": "valkama-desktop", "version": "9.9.9"}\n',
    "desktop/package-lock.json": b'{"version": "9.9.9"}\n',
    "desktop/main.js": b"main\n",
    "desktop/build/installer.nsh": b"; include\n",
    "windows/valkama.ico": b"icon",
    "windows/tray.ps1": b"# tray\n",
}


class FakeDist:
    """`subprocess.run` for `build`: npm played as it touches a disk, every call recorded.

    `ci` installs a `node_modules` beside the package it runs in, with a read-only
    file as some packages carry. `run dist` records the tree it found around its
    package, then writes the installer into the output directory it was given.
    """

    INSTALLER = b"an installer"

    def __init__(self) -> None:
        self.calls: list = []
        self.found: dict[str, bytes] | None = None

    def __call__(self, command: tuple[str, ...], **kwargs: object) -> object:
        self.calls.append(mock.call(command, **kwargs))
        cwd = Path(str(kwargs["cwd"]))
        if command[1:] == ("ci",):
            (cwd / "node_modules").mkdir(exist_ok=True)
            held = cwd / "node_modules" / "read-only.js"
            held.write_bytes(b"module")
            held.chmod(stat.S_IREAD)
        elif command[1:3] == ("run", "dist"):
            self.found = files(cwd.parent)
            output = Path(command[-1].removeprefix("--config.directories.output="))
            output.mkdir(parents=True)
            (output / "Valkama Setup 9.9.9.exe").write_bytes(self.INSTALLER)
        return subprocess.CompletedProcess(command, 0, b"", b"")


class ReleaseBuildTests(unittest.TestCase):
    """Build leaves Release Kit's snapshot as it found it.

    Release Kit removes from the snapshot only the files it wrote, so a `npm ci`
    run there left the desktop `node_modules` behind after every release
    preparation, reported as retained temporary files. Build now installs and
    packs in a copy inside its work directory, which Release Kit discards whole.
    """

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.snapshot = self.root / "source"
        for name, data in SNAPSHOT.items():
            path = self.snapshot / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        # The record format, loaded from the snapshot as build loads it.
        record = self.snapshot / "server" / "source_archive.py"
        record.parent.mkdir()
        shutil.copyfile(ROOT / "server" / "source_archive.py", record)
        self.assets = self.root / "assets"
        self.work = self.root / "temp"
        self.work.mkdir()

    def built(self) -> FakeDist:
        npm = FakeDist()
        with (
            mock.patch.object(release, "ROOT", self.snapshot),
            mock.patch.object(release.subprocess, "run", side_effect=npm),
            mock.patch.object(release.sys, "platform", "win32"),
            mock.patch.object(release, "require_version"),
            mock.patch.object(release.sys, "stdout", io.StringIO()),
            # Release Kit runs build with PYTHONDONTWRITEBYTECODE, so loading the
            # record from the snapshot writes no bytecode beside it.
            mock.patch.object(release.sys, "dont_write_bytecode", True),
        ):
            release.build(self.assets, "9.9.9", self.work, COMMIT)
        return npm

    def test_the_snapshot_comes_through_the_build_unchanged(self) -> None:
        before = files(self.snapshot)

        npm = self.built()

        self.assertFalse((self.snapshot / "desktop" / "node_modules").exists())
        self.assertEqual(before, files(self.snapshot))
        output = self.work / "desktop-build"
        commands = [call.args[0][1:] for call in npm.calls]
        self.assertEqual(
            [("ci",), ("run", "dist", "--", f"--config.directories.output={output}")], commands
        )
        for call in npm.calls:
            cwd = Path(str(call.kwargs["cwd"])).resolve()
            self.assertTrue(cwd.is_relative_to(self.work), cwd)
            self.assertEqual("desktop", cwd.name)

    def test_a_deep_build_uses_the_fallback_up_to_the_nsis_limit(self) -> None:
        # The runner's TEMP can be either side of the limit. No file is written
        # at these synthetic paths: only the choice of workspace sees them.
        deep = self.root / ("nested-" * 24)
        include = Path("src/desktop/node_modules/app-builder-lib/templates/nsis/include")
        include /= "allowOnlyOneInstallerInstance.nsh"
        base = Path(self.root.anchor)
        for units in (259, 260):
            with (
                self.subTest(units=units),
                mock.patch.object(release, "npm_workspace") as workspace,
            ):
                sample = base / "📦" / include
                missing = units - len(str(sample).encode("utf-16-le")) // 2
                fallback = base / ("📦" + "s" * missing)
                workspace.return_value.__enter__.return_value = fallback
                if units == 259:
                    with release.dist_workspace(deep) as sources:
                        self.assertEqual(sources, fallback / "src")
                else:
                    with self.assertRaisesRegex(RuntimeError, "NSIS"), release.dist_workspace(deep):
                        self.fail(
                            "the installer would have started in a directory NSIS cannot read"
                        )
                workspace.assert_called_once_with()
                workspace.return_value.__exit__.assert_called_once()

    def test_a_second_overlong_path_is_refused_before_npm_and_cleaned_up(self) -> None:
        self.work = self.root / ("nested-" * 24)
        self.work.mkdir()
        with (
            mock.patch.object(release, "task_parent", return_value=self.work),
            self.assertRaisesRegex(RuntimeError, "NSIS"),
        ):
            self.built()
        self.assertEqual(list(self.work.iterdir()), [])
        self.assertFalse((self.assets / "Valkama-Setup-9.9.9.exe").exists())

    def test_the_build_reads_the_desktop_package_with_its_icon_beside_it(self) -> None:
        stale = self.snapshot / "desktop" / "release" / "Valkama Setup 9.9.8.exe"
        stale.parent.mkdir()
        stale.write_bytes(b"an earlier build")
        (self.snapshot / "desktop" / "node_modules").mkdir()
        (self.snapshot / "desktop" / "node_modules" / "left.js").write_bytes(b"a local install")

        npm = self.built()

        # What dist found around its package: the desktop sources and `windows/` as
        # siblings, the install `ci` made, and nothing else of the snapshot.
        expected = {
            name: data
            for name, data in SNAPSHOT.items()
            if name.startswith(("desktop/", "windows/"))
        }
        expected["desktop/node_modules/read-only.js"] = b"module"
        self.assertEqual(expected, npm.found)

    def test_the_installer_and_the_checksums_are_published_as_before(self) -> None:
        for name in (".venv", ".venv-semgrep"):
            (self.snapshot / name).mkdir()
            (self.snapshot / name / "pyvenv.cfg").write_bytes(b"local interpreter")
        self.built()

        source = "valkama-9.9.9-source.zip"
        installer = "Valkama-Setup-9.9.9.exe"
        self.assertEqual(
            {source, installer, "SHA256SUMS"}, {path.name for path in self.assets.iterdir()}
        )
        self.assertEqual(FakeDist.INSTALLER, (self.assets / installer).read_bytes())
        zipped = (self.assets / source).read_bytes()
        self.assertEqual(
            f"{hashlib.sha256(zipped).hexdigest()}  {source}\n"
            f"{hashlib.sha256(FakeDist.INSTALLER).hexdigest()}  {installer}\n",
            (self.assets / "SHA256SUMS").read_text(encoding="utf-8"),
        )
        with zipfile.ZipFile(self.assets / source) as archive:
            held = set(archive.namelist()) - {"valkama-source.json"}
        self.assertEqual({*SNAPSHOT, "server/source_archive.py"}, held)


class BuildSmokeTests(unittest.TestCase):
    """The wrapper is pinned by this checkout, the version belongs to the selected commit."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-bs-", ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        top = Path(directory.name).resolve()
        self.checkout = top / "checkout"
        (top / "gitconfig").write_bytes(b"")
        environment = {
            name: value for name, value in os.environ.items() if not name.startswith("GIT_")
        }
        environment.update(
            {
                "GIT_CONFIG_GLOBAL": str(top / "gitconfig"),
                "GIT_CONFIG_NOSYSTEM": "1",
                "GIT_AUTHOR_NAME": "Tester",
                "GIT_AUTHOR_EMAIL": "tester@example.invalid",
                "GIT_COMMITTER_NAME": "Tester",
                "GIT_COMMITTER_EMAIL": "tester@example.invalid",
            }
        )
        patch = mock.patch.dict(os.environ, environment, clear=True)
        patch.start()
        self.addCleanup(patch.stop)
        self.checkout.mkdir()
        self.git("init", "-q")

    def commit(self, version: str) -> str:
        (self.checkout / "VERSION").write_text(version + "\n", encoding="utf-8")
        self.git("add", "VERSION")
        self.git("commit", "-qm", "chore: fixture")
        return self.git("rev-parse", "HEAD").strip()

    def git(self, *arguments: str) -> str:
        done = _real_run((_GIT, *arguments), cwd=self.checkout, capture_output=True, check=True)
        return done.stdout.decode("utf-8", errors="strict")

    def wrapper(self) -> mock.Mock:
        """Run real Git reads but intercept the process that would build the installer."""

        wrapper = mock.Mock()

        def dispatch(command, **kwargs):
            if command[0] == "git":
                return _real_run((_GIT, *command[1:]), **kwargs)
            return wrapper(command, **kwargs)

        patch = mock.patch.object(release.subprocess, "run", side_effect=dispatch)
        patch.start()
        self.addCleanup(patch.stop)
        return wrapper

    def test_an_existing_tag_uses_its_own_version_and_resolved_commit(self) -> None:
        first = self.commit("7.8.9")
        self.git("tag", "v7.8.9")
        latest = self.commit("7.9.0")
        wrapper = self.wrapper()
        release.build_smoke(self.checkout, "v7.8.9")
        release.build_smoke(self.checkout)
        self.assertEqual(2, wrapper.call_count)
        for call, version, commit in zip(
            wrapper.call_args_list, ("7.8.9", "7.9.0"), (first, latest), strict=True
        ):
            self.assertEqual(
                [
                    "pwsh",
                    "-NoProfile",
                    "-File",
                    "./.github/relkit.ps1",
                    "release",
                    "rehearse",
                    version,
                    "--commit",
                    commit,
                ],
                call.args[0],
            )
            self.assertEqual(self.checkout, call.kwargs["cwd"])
            self.assertTrue(call.kwargs["check"])
            self.assertEqual(
                Path(sys.executable).parent, Path(call.kwargs["env"]["PATH"].split(os.pathsep)[0])
            )
        self.assertEqual(latest, self.git("rev-parse", "HEAD").strip())

    def test_invalid_input_never_runs_the_wrapper(self) -> None:
        self.commit("--help")
        nested = self.checkout / "source"
        nested.mkdir()
        wrapper = self.wrapper()
        for checkout, revision in (
            (nested, "HEAD"),
            (self.checkout, "HEAD"),
            (self.checkout, "--help"),
            (self.checkout, "missing"),
        ):
            with (
                self.subTest(revision=revision, checkout=checkout),
                self.assertRaises(release.BuildSmokeError),
            ):
                release.build_smoke(checkout, revision)
        wrapper.assert_not_called()

    def test_a_rehearsal_failure_or_missing_shell_stops_the_build(self) -> None:
        self.commit("7.8.9")
        wrapper = self.wrapper()
        for error in (subprocess.CalledProcessError(9, "relkit"), FileNotFoundError("pwsh")):
            wrapper.side_effect = error
            with self.subTest(error=error), self.assertRaises(release.BuildSmokeError) as refusal:
                release.build_smoke(self.checkout)
            self.assertIn(str(error), str(refusal.exception))

    def test_the_command_line_runs_head_unless_a_commit_is_named(self) -> None:
        for arguments, revision in (([], "HEAD"), (["--commit", "abc123"], "abc123")):
            with (
                self.subTest(arguments=arguments),
                mock.patch.object(release.sys, "argv", ["release.py", "build-smoke", *arguments]),
                mock.patch.object(release, "build_smoke") as ran,
            ):
                release.main()
            ran.assert_called_once_with(release.ROOT, revision)
        with (
            mock.patch.object(release.sys, "argv", ["release.py", "build-smoke"]),
            mock.patch.object(release, "build_smoke", side_effect=release.BuildSmokeError("why")),
            self.assertRaises(SystemExit) as stopped,
        ):
            release.main()
        self.assertEqual("why", stopped.exception.code)


if __name__ == "__main__":
    unittest.main()
