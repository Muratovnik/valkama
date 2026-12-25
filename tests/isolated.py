"""Run the gates, or a server, inside a throwaway profile.

    python tests/isolated.py gates --out DIR [--only NAME ...] [--owner] [--allow-dirty | --snapshot] [--keep-going]
    python tests/isolated.py serve --out DIR [--seed | --store-copy [SOURCE] | --no-registry]
        [--build] [--dist DIR_OR_REVISION] [-- COMMAND ...]
    python tests/isolated.py browser-at --out DIR --revision REV --specs FILE
    python tests/isolated.py profile --out DIR --store-copy [SOURCE] [--usage] [--copy PATH ...]
    python tests/isolated.py stop --out DIR

A development tool and not part of the product: `valkama` has no such command,
and nothing under `server/` imports this file. It stands on its own beside the
tests because everything it runs is what a change is checked with. Run it with
the interpreter of the environment built from `requirements-dev.txt`.

The steps of `gates` are the stages `windows/release.py` declares in `STAGES` for
this runner. `check`, which Release Kit runs before a release, builds its stages
from the same list, so the two cannot drift apart: they once did, and the release
ran the whole suite in one process while the gates ran it in several at once.

Each rule here is a way a hand-written wrapper went wrong:

- The redirect goes to the child and never to the caller's shell. A redirected
  shell loses its Git identity, and a browser started from it no longer finds
  the browsers under the real `LOCALAPPDATA`.
- Every location a child could write to moves together. The store and the
  project registry take their roots from different variables, so a run that
  moved only `HOME` and `USERPROFILE` wrote test projects into the real registry.
- `TEMP` stays where it is. Inside a working tree, renames in the suite fail
  now and then with `PermissionError`, which reads as a defect in the code.
- A child gets no pipe of the caller's. A server that inherits one keeps a
  pipeline or `execFileSync` waiting for as long as it runs.
- A step's tree ends with the step, and with the gate however the gate ends. A
  gate its client stopped left its coverage step running, which kept writing
  into the tree the next run read, and that run failed tests that pass.
- A failed step decides the result whatever ran after it, and a run in which
  nothing ran is a failure.
- Every quick step runs before the first long one, and a failed quick step keeps
  the long ones from starting, since the commit that fixes it needs a history
  audit of its own. All the quick steps still run, so one run names each of their
  failures; the long steps are recorded as not run. `--keep-going` runs them all
  the same, to see their failures too. A step refused for its modules or for a
  missing history stops nothing: its remedy makes no commit, so what the long
  steps find still counts.
- An npm step runs only on the modules its lockfile pins. On any others it failed
  in a way that read as a defect in the code: `Cannot find module`, or a tool that
  is not a command. Nothing here installs; the step is refused, the refusal says
  where `npm ci` is needed, and a comparison that could not be made is a refusal.
- A step whose process Windows ended before its program ran, or that passed on such
  a code of a process it started, is said not to have started, with the code, apart
  from the failed ones: `0xC0000142` once read as a failed test. The run still fails,
  since the step checked nothing, and like a refused step it stops nothing.
- The result directory has no default, so a script cannot keep writing into the
  directory of the task it was first written for.
- `serve` says when the committed `web/dist` it serves is behind `web/src`. A
  browser check once took screenshots of a bundle ten commits behind its sources.
- `serve --build` builds `web/src` into the stand's own directory and serves that. A
  build into the tracked `web/dist` changed the tree a record of a run had hashed, and
  the record no longer held.
- `serve --dist` serves a second bundle, a directory or the `web/dist` of a revision,
  from a server of its own on the same data, to compare a screen before and after. Each
  bundle is answered from its own server's address: a hand-made proxy in front of one
  API was refused with 403 for its `Origin` header.
- `serve ... -- COMMAND` runs one command beside the stand and stops the stand however
  the command ends, or this process. What `heavy-gate quiet` starts ends with it, a
  stand `serve` left running included: it printed an address nothing answered on. There
  the check and its stand are one command.
- Each step that `windows/release.py` gives a kind of run (`resource`) runs under a
  lease at the machine's heavy-process gate, through `tests/heavy_gate.py`, for its own
  duration and no longer: the suite and the history audit. The audit
  ran without one, up to 12 cores the gate did not know of, and slowed the runs it had
  let in. The suite's is the kind
  `tests/parallel.py` takes, wanting the processes it runs by default, so the
  runner inside, which would take that lease itself, finds it held and runs the
  share K the gate gave. The whole suite beside another checkout's heavy runs
  failed timing budgets that hold alone, so the step goes in when it fits, and
  what the gate said opens the step's log. Before the first step, gates
  sets every stage to wait for room unless the caller set HEAVY_GATE_WAIT=0
  for immediate refusal. A busy step then exits 75 and gates returns 1.
  The Vitest run of `web-test`, the full ESLint run and the type check go through the
  gate on their own and say so in their logs. The other steps are light, but for the
  semgrep scan, which `release.HISTORY_AUDIT` says why it takes none.
- The Release Kit wrapper runs in Windows PowerShell where `pwsh` is the Store's: what
  that one starts leaves the step's job, so the audit outlived a stopped gate, and the
  heavy-process gate measured nothing of it.
- A run is cited, not retold: reports that retyped results got them wrong, so
  each `gates` run leaves the record `tests/run_record.py` describes and checks.
- A tree with uncommitted changes, untracked files among them, is refused before
  the first step, naming the files: its record holds only while those same
  changes stand, and a run of many minutes ended in a record the committed tree
  refused. `--allow-dirty` runs there all the same. `--snapshot` runs the steps in a
  disposable worktree of HEAD (`tests/snapshot.py`), so this one is free meanwhile.
- The tree is compared with that first reading after each step, and a changed one ends
  the run: another session merged into the checkout twice while its gates ran, and
  the steps left read, for up to an hour, a tree the record does not name.

A served store copy holds whatever the live store holds, so it lives inside the
throwaway profile, together with any backup a migration writes beside it, and
the whole profile goes when the server stops or fails. One process owns that:
`serve` starts a supervisor and returns; the supervisor holds the server's
process handle, so it cannot stop a process that merely reused the number, and
it cleans up when the server dies with nobody watching. Its ready record
in `serve.json` includes the UTC time when the copy finished (`store_copied_at`).

Without a copy the profile gets an empty project registry, by the product's own
`projects upgrade`, and with `--seed` the project of the sample space in it. A caller who
ran `projects add` by hand wrote into the real one.
`--no-registry` leaves it out, as an installation before its first project has it.

A build serves a store only at its own schema, so a copy of a store Valkama 2.9
left is first carried there by the transition's own commands, `projects upgrade`,
`projects map-items` and `migrate work-model`, run on the copy and its registry;
the file `map-items` writes stays inside the profile as well. Served unmigrated, the
copy was refused with "run `valkama migrate work-model` once".

`profile` makes the same home with no server, for a rehearsal run by hand: the
store copy, the project registry, what a rehearsal reads of the installed Host
Runtime (`~/.agent-host-runtime`: `HOST_RUNTIME_READ`), a copy of the global Git
configuration and each `--copy PATH` of the caller's home. `--usage` brings the store's
liveness file too, without which `usage rebuild` refuses. The transcripts are read where
the store's rows name them; those the store alone still has, in its archive, are brought
by `--copy .valkama/transcripts` when a check needs them, since they are large and hold
what was said in the caller's sessions. The rest of that
directory is the machine's own sessions' state, and a lease another session holds
locked there failed the copy. A copied record of the status line Host Runtime's
installer replaced names the profile's settings file, not the caller's: with the
caller's, the profile's installer finds no record of its own and refuses.
It writes the child's environment twice, as `env.json` for a program and as
`env.ps1` for a `pwsh` that dot-sources it, with a free `VALKAMA_PORT` and the
client homes `CLAUDE_CONFIG_DIR` and `CODEX_HOME` removed. Two more rules hold
there:

- A profile is made only in a directory that does not exist yet, and `stop`
  removes all of it. A run into a used directory is how an earlier home reads as
  state.
- No link is followed or copied: a link copied as a link lets a child write
  through it into what it names, so each one left out is named instead, and
  `stop` removes a link without entering it.
"""

from __future__ import annotations

import argparse
import ctypes
import dataclasses
import datetime as dt
import hashlib
import json
import os
import re
import shlex
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tarfile
import time
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import TYPE_CHECKING, NamedTuple

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import git_worktrees, processes, store
from server.ops import configuration
from server.projects import project_registry, registry_owner
from server.telemetry import liveness
from windows import release

#: The guide a docstring here points to, whose text no stand reads.
NAMES_ONLY = ("docs/guides/store-upgrades.md",)

if TYPE_CHECKING or __package__:
    from tests import temporary_roots
else:
    # Run as a script, this file imports nothing through the `tests` package at the
    # start: that moves the environment, and `serve` must read the caller's own.
    import temporary_roots

HOME = "home"
LOGS = "logs"
STATE = "serve.json"
STOP = "serve.stop"
#: The configuration file a caller gives the server, before the supervisor copies it in.
CONFIG = "serve-config.json"
SUMMARY = "gates.txt"
SUPERVISE = "supervise"
#: The bundles a stand serves in place of `web/dist`, removed when it stops.
BUNDLES = "bundles"
#: What names the stand to the command `serve ... -- COMMAND` runs: a hole in its words
#: and a variable of its environment.
STAND_URL = ("{url}", "VALKAMA_STAND_URL")
STAND_BESIDE = ("{beside}", "VALKAMA_STAND_BESIDE_URL")
STAND_OUT = ("{out}", "VALKAMA_STAND_OUT")
#: How the name of the Windows desktop `heavy-gate quiet` runs its command on begins.
QUIET_DESKTOP = "heavy-gate-quiet-"
PROFILE_ENV = "env.json"
PROFILE_SCRIPT = "env.ps1"
#: The installed Host Runtime, which a rehearsal of the transition installs into.
HOST_RUNTIME = ".agent-host-runtime"
#: What a rehearsal reads of it: the release and its launcher, which it backs up,
#: replaces and puts back, the state directory of its hook installers, and the former
#: project inventory. The rest is the machine's own sessions' state, such as the
#: heavy-process gate's leases, which another session holds locked while it runs.
HOST_RUNTIME_READ = ("current", "bin", "monitor-state", "project-registry.toml")
#: Host Runtime's record of the status line its Claude Code installer replaced, one
#: per settings file: `valkama-claude-statusline-<digest>.json`, named by the first
#: 16 hex digits of the SHA-256 of the settings path, case-folded, and naming it.
STATUSLINE_RECORDS = "valkama-claude-statusline-*.json"
#: Where an agent client reads its own state when set; a profile's child must not.
CLIENT_HOMES = ("CLAUDE_CONFIG_DIR", "CODEX_HOME")

#: Long enough for a large store copy to migrate before the listener opens.
START_SECONDS = 180.0
#: What `serve` waits beyond that for a copy of an earlier store to take the transition's
#: commands first (`migrate_copy`): `map-items` asks Git for every commit a ref names,
#: and the migration takes a verified recovery point before its steps.
MIGRATE_SECONDS = 300.0
STOP_SECONDS = 30.0
#: A killed process's file handles outlast it for a moment on Windows.
REMOVE_SECONDS = 10.0
POLL_SECONDS = 0.1

#: The committed bundle `serve` serves, and what a build of it reads.
BUNDLE = "web/dist"
BUNDLE_SOURCES = ("web/src", "web/index.html", "web/public")

_SHOWN_DIFFERENCES = 3
#: The code page `cmd.exe` writes in. A step has a console of its own, made with
#: `processes.NO_WINDOW`, so this is the system's default and not that of the caller's console.
_CONSOLE_CODEC = "oem" if sys.platform == "win32" else "utf-8"

#: What the server says once it holds its port. It binds port 0 and names the
#: one it got, so no other process can take the port between a check and the bind.
_LISTENING = re.compile(rb"Valkama on http://127\.0\.0\.1:(\d+)/")
# Without a console window: a console child of a process with none gets its own.
_NEW_GROUP = 0x00000200 if sys.platform == "win32" else 0
_STILL_ACTIVE = 259
#: The supervisors this process started and has not seen end, by process number.
#: A supervisor outlives the `serve` that started it, so its `Popen` stays here
#: rather than being dropped while its child runs: `alive` asks the child through
#: it, which reads its exit status once it has ended, and `stop` waits for it.
_STARTED: dict[int, subprocess.Popen] = {}


class ServeError(RuntimeError):
    """The server did not come up; the message says what to read."""


#: One gate step: a stage of the list `windows/release.py check` builds its stages from too.
Step = release.Stage


def gate_steps() -> tuple[Step, ...]:
    """The stages `gates` runs, read from `release.STAGES` when asked: the list in `AGENTS.md`."""

    return release.runner_stages(release.GATES)


class Run(NamedTuple):
    """A step with its program resolved."""

    name: str
    argv: list[str]
    cwd: Path
    needs_modules: bool = False
    needs_history: bool = False
    #: The kind of run it is held as at the machine's heavy-process gate, if it is held.
    resource: str | None = None
    long: bool = False
    #: What starts `argv` under that lease: the words before it, none without a lease.
    lease: tuple[str, ...] = ()


def _say(line: str) -> None:
    sys.stdout.write(f"{line}\n")
    sys.stdout.flush()


# --- the profile -------------------------------------------------------------


def store_path(home: Path) -> Path:
    """Where the store goes in a throwaway profile: where the default would put it."""

    return home / store.DATA_ROOT / f"{store.DATA_PREFIX}.sqlite3"


def _caller_store() -> str:
    """The one store no child may open: where the default puts it in the caller's profile.

    Importing the package `tests` moves the home directory and keeps this path as it
    was before the move.
    """

    suite = sys.modules.get("tests")
    if suite is not None and os.path.expanduser("~") == getattr(suite, "SUITE_HOME", None):
        return str(suite.PROFILE_STORE)
    return str(Path(store.data_root()) / f"{store.DATA_PREFIX}.sqlite3")


def _moved(home: Path) -> dict[str, str]:
    return {
        "HOME": str(home),
        "USERPROFILE": str(home),
        "LOCALAPPDATA": str(home / "AppData" / "Local"),
        "APPDATA": str(home / "AppData" / "Roaming"),
        "GIT_CONFIG_GLOBAL": str(home / ".gitconfig"),
        "VALKAMA_DB": str(store_path(home)),
        "VALKAMA_NO_TRAY": "1",
        "VALKAMA_NO_ALERTS": "1",
        "VALKAMA_PROTECTED_STORE": _caller_store(),
        "PYTHONUTF8": "1",
    }


def _pinned_cache() -> dict[str, str]:
    """The caller's cache of Release Kit builds, for the wrapper to read in a moved profile.

    The wrapper looks for its build under a user location, so in the throwaway profile
    it finds none and downloads the pinned one again, or fails without a network. It only
    reads the archive kept here and checks its size and digest like a download's.
    """

    from tests import CALLER_HOME, CALLER_LOCAL_APP_DATA

    if "RELKIT_PINNED_CACHE" in os.environ:
        return {}
    if sys.platform == "win32":
        base = CALLER_LOCAL_APP_DATA
    elif sys.platform == "darwin":
        base = os.path.join(CALLER_HOME["HOME"] or "", "Library", "Caches")
    else:
        base = os.environ.get("XDG_CACHE_HOME") or os.path.join(CALLER_HOME["HOME"] or "", ".cache")
    cache = os.path.join(base or "", "relkit", "bin")
    return {"RELKIT_PINNED_CACHE": cache} if os.path.isabs(cache) and os.path.isdir(cache) else {}


def isolated_environment(home: Path) -> dict[str, str]:
    """The caller's environment with every user location moved into `home`.

    `TEMP` is left alone on purpose. Nothing of the caller's `VALKAMA_*` comes
    through, because those are the variables that point a child back at real
    state, and neither does a variable that moves a home location elsewhere:
    `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and the `XDG_*` directories. Without them
    a child derives each from `HOME`, which is inside the throwaway profile.
    `VALKAMA_PROTECTED_STORE` is the store's own guard for the one path it must
    refuse, named from the caller's profile before the move.
    `GIT_CONFIG_GLOBAL` names the profile's own file rather than leaving Git to
    find it through `HOME`: `git-hook install` writes the global configuration,
    and a test of it must never reach the caller's, whatever Git takes for home.
    """

    environment = {
        name: value
        for name, value in os.environ.items()
        if not name.upper().startswith(("VALKAMA_", "XDG_"))
        and name.upper() not in {"GIT_CONFIG_GLOBAL", "CLAUDE_CONFIG_DIR", "CODEX_HOME"}
    }
    environment.update(_moved(home))
    return environment


def _git_settings() -> dict[str, str]:
    """What a child's Git needs from the caller's setup, and nothing else of it.

    Only these, written into the throwaway profile, rather than the caller's
    whole configuration: that file carries hooks and credential helpers no gate
    should run, and a child's `git config --global` would write into it.
    """

    settings = {"safe.directory": ROOT.as_posix()}
    for key in ("user.name", "user.email"):
        found = git_worktrees.git_text(str(ROOT), "config", "--get", key)
        if found.returncode == 0 and found.stdout.strip():
            settings[key] = found.stdout.strip()
    return settings


def _make_home(home: Path) -> None:
    for directory in (
        home / store.DATA_ROOT,
        home / "AppData" / "Local",
        home / "AppData" / "Roaming",
    ):
        directory.mkdir(parents=True)


def prepare_home(home: Path) -> None:
    """A new, empty profile, so nothing from an earlier run reads as state."""

    if not remove_tree(home):
        raise ServeError(f"could not clear {home}")
    _make_home(home)
    for key, value in _git_settings().items():
        processes.run_text(["git", "config", "--file", str(home / ".gitconfig"), key, value])


def remove_tree(path: Path) -> bool:
    """`temporary_roots.remove_tree`, waiting `REMOVE_SECONDS` for a dead process's handles."""

    return temporary_roots.remove_tree(path, REMOVE_SECONDS)


# --- the installed modules ---------------------------------------------------


def _modules_problem(package: Path) -> str | None:
    modules = package / "node_modules"
    if not modules.is_dir():
        return "it has no node_modules"
    if not (modules / ".package-lock.json").is_file():
        return "its node_modules has no .package-lock.json, so no install finished there"
    try:
        result = processes.run_text(
            ["node", str(ROOT / "web/scripts/check-install.mjs"), "--problem"],
            cwd=package,
            timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return f"its modules could not be compared with its lockfile: {error}"
    if not result.returncode:
        return None
    return result.stderr.strip() or "its modules could not be compared with its lockfile"


def modules_refusal(package: Path) -> str | None:
    """Why no npm step may run in `package`, or None when it holds what its lockfile pins."""

    problem = _modules_problem(package)
    if problem is None:
        return None
    refusal = f"npm ci is needed in {package}: {problem}"
    target = release.linked_modules(package)
    if target is not None:
        refusal += (
            f"; remove the link {package / 'node_modules'} first,"
            f" because npm ci through it empties {target}"
        )
    return refusal


# --- gates -------------------------------------------------------------------


def _log_line(raw: bytes) -> str:
    """One line of a step's log, in the encoding it was written in.

    One log holds two: UTF-8 from node, and the console's code page from `cmd.exe`,
    which starts every npm step. For a person reading a summary and for nothing
    else, so a lossy decode costs nothing; the log keeps the bytes the tool wrote.
    """

    try:
        return raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return raw.decode(_CONSOLE_CODEC, errors="replace")


def _tail(log: Path) -> str:
    start = max(0, log.stat().st_size - 4096)
    with log.open("rb") as handle:
        handle.seek(start)
        lines = handle.read().splitlines()
    # The first line of a window that starts inside the file may start inside a character.
    if start and len(lines) > 1:
        lines = lines[1:]
    return " | ".join(_log_line(line).strip() for line in lines[-3:])


def _started_as(
    argv: Sequence[str], environment: Mapping[str, str]
) -> tuple[list[str], dict[str, str]]:
    """The command and the environment that run `argv` with its whole tree in the step's job.

    What the Store's `pwsh` starts is outside every job that holds `pwsh`. Release Kit's
    wrapper runs in Windows PowerShell too, whose children stay, so there it is started
    by that one, without the module path of a PowerShell 7 around, whose modules it
    cannot load. Any other script keeps the `pwsh` it was written for.
    """

    command, given = list(argv), dict(environment)
    if sys.platform != "win32" or len(command) < 4 or command[1:3] != ["-NoProfile", "-File"]:
        return command, given
    if Path(command[0]).stem.lower() != "pwsh" or Path(command[3]).name != "relkit.ps1":
        return command, given
    if "windowsapps" not in (shutil.which(command[0]) or "").lower():
        return command, given
    given = {name: value for name, value in given.items() if name.upper() != "PSMODULEPATH"}
    windows = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]
    return [*windows, *command[3:]], given


def _run_step(run: Run, log: Path, environment: Mapping[str, str]) -> int:
    """Run one step to its end; what it started and left running ends with it.

    The tree also ends when this process dies, however it dies: a step that
    outlived its gate once kept writing into its log, and the next run in the same
    tree read its leftovers as failures. `processes.contained` says how.
    """

    # A tool from an environment of its own needs that environment's scripts first, as
    # `release.program_environment` says, and under a lease too.
    argv, given = _started_as(run.argv, release.program_environment(run.argv, environment))
    with log.open("wb") as output:
        try:
            with processes.contained(
                [*run.lease, *argv],
                cwd=run.cwd,
                env=given,
                stdin=subprocess.DEVNULL,
                stdout=output,
                stderr=subprocess.STDOUT,
                creationflags=processes.NO_WINDOW,
            ) as step:
                return step.wait()
        except OSError as error:
            output.write(f"could not start {run.argv[0]}: {error}\n".encode())
            return 127


#: The file a `Sys_error` of semgrep's core names when the system refused it access.
_REFUSED_FILE = re.compile(r'Sys_error\("([^"]+): Permission denied"\)')


def _starved_scan(report: Path) -> list[str] | None:
    """The errors of a scan that only the busy machine stopped, or None for any other scan.

    Such a scan found nothing, and each of its errors is a rule that ran out of its time
    or a file of semgrep's own, in the directory made for this scan, that another process
    held at that moment.
    """

    try:
        said = json.loads(report.read_bytes())
        errors, results = said["errors"], said["results"]
    except OSError, ValueError, KeyError, TypeError:
        return None
    if results != [] or not isinstance(errors, list) or not errors:
        return None
    own = f"{report.parent.as_posix().casefold()}/"
    found = []
    for error in errors:
        if not isinstance(error, dict):
            return None
        message = str(error.get("message", ""))
        refused = _REFUSED_FILE.findall(message)
        if error.get("type") != "Timeout" and not (
            refused
            # semgrep's core doubles the backslashes of a path it quotes.
            and all(re.sub(r"[\\/]+", "/", name).casefold().startswith(own) for name in refused)
            and message.count("Sys_error") == len(refused)
        ):
            return None
        found.append(" ".join(f"{error.get('type')}: {message}".split()))
    return found


def run_scan(run: Run, log: Path, environment: Mapping[str, str]) -> int:
    """Run the semgrep step `run`, whose last word names its report, once more if starved.

    The second scan is the whole one, and its outcome stands whatever it is. The log
    keeps both, and the errors of the first between them.
    """

    code = _run_step(run, log, environment)
    starved = _starved_scan(Path(run.argv[-1])) if code else None
    if starved is None:
        return code
    # A second scan that dies before its report must not be judged by the first one's.
    Path(run.argv[-1]).unlink()
    first = log.read_bytes()
    code = _run_step(run, log, environment)
    note = "".join(f"  {line}\n" for line in starved)
    said = f"\nsemgrep found nothing and the machine stopped it, so it ran again:\n{note}\n"
    log.write_bytes(first + said.encode("utf-8") + log.read_bytes())
    return code


def _scan(run: Run, log: Path, environment: Mapping[str, str]) -> int:
    from tests import CALLER_LOCAL_APP_DATA

    def execute(name: str, argv: tuple[str, ...], cwd: Path, env: dict[str, str]) -> int:
        return run_scan(Run(name, list(argv), cwd), log, env)

    temporary = {"LOCALAPPDATA": CALLER_LOCAL_APP_DATA} if CALLER_LOCAL_APP_DATA else environment
    return release.scan_with_report(tuple(run.argv), dict(environment), execute, run.cwd, temporary)


def _refusal(run: Run) -> tuple[str, str] | None:
    """Why `run` may not start, as the cause the summary groups by and the detail."""

    if run.needs_modules:
        refusal = modules_refusal(run.cwd)
        return None if refusal is None else ("npm ci is needed first", refusal)
    if run.needs_history:
        # Imported here, not at the top: importing the `tests` package points
        # VALKAMA_DB at the suite's file, and `serve` must read the caller's own.
        from tests import commit_subjects

        refusal = commit_subjects.history_refusal(run.cwd)
        return None if refusal is None else ("there is no Git history to read", refusal)
    return None


#: Why no step starts after the tree changed under the run, with how it changed.
TREE_CHANGED = "the tree changed while the gates ran"


def _tree_change(record: Mapping[str, object] | None) -> str | None:
    """How the checkout differs from the one `record` was begun on, or None where it does not."""

    from tests import run_record

    tree = record.get("tree") if record is not None else None
    if not isinstance(tree, Mapping) or not tree.get("head"):
        return None
    found = run_record.differences(tree, run_record.tree_state(Path(str(tree["worktree"]))))
    return "; ".join(found) or None


#: Why a long step does not start after a failed quick one, as `_refusal` says a cause.
QUICK_FAILED = ("a quick step failed", "a quick step failed; --keep-going runs it all the same")


def run_gates(
    runs: Sequence[Run],
    out: Path,
    environment: Mapping[str, str],
    *,
    lock: Path | None = None,
    gate: str | None = None,
    record: Mapping[str, object] | None = None,
    keep_going: bool = False,
) -> int:
    """Run every step; the result is 0 only when at least one ran and none failed or was refused.

    Once a quick step has failed, no `long` one starts, unless `keep_going`. Once the
    tree of the `record` has changed, none starts at all, `keep_going` or not.

    The modules are read again at each step, because another session's `npm ci`
    may have replaced them while the steps before it ran. A step with a `resource`
    runs under a lease of that kind, and what the gate said opens its log. The suite's
    wants the processes `tests/parallel.py` runs by default, so that runner takes no
    lease of its own and runs the share the gate gave. `lock` and `gate` stand in for the
    earlier branches' lock and the installed gate, in a test. Given the start of a
    `record`, it writes the whole record into `out` at the end.
    """

    # Imported here, not at the top, for the reason `_refusal` gives.
    from tests import (
        heavy_gate,
        launch_codes,
        legacy_lock,
        parallel,
        run_record,
        unit_environment,
    )

    # A hold of the run that started this one covers the steps too, though their
    # environment was built without the caller's `VALKAMA_*`.
    if legacy_lock.HELD_BY_ANCESTOR in os.environ:
        environment = {
            **environment,
            legacy_lock.HELD_BY_ANCESTOR: os.environ[legacy_lock.HELD_BY_ANCESTOR],
        }
    logs = out / LOGS
    logs.mkdir(parents=True, exist_ok=True)
    failed: list[str] = []
    unstarted: list[str] = []
    refused: dict[str, list[str]] = {}
    stopped = False
    changed: str | None = None
    steps: list[dict[str, object]] = []
    with (out / SUMMARY).open("w", encoding="utf-8", newline="\n") as summary:

        def report(line: str) -> None:
            _say(line)
            summary.write(f"{line}\n")
            summary.flush()

        environment, decision = release.gate_wait(environment, runner="gates")
        report(decision)
        for run in runs:
            log = logs / f"{run.name}.log"
            if changed is not None:
                refusal: tuple[str, str] | None = (TREE_CHANGED, f"{TREE_CHANGED}: {changed}")
            else:
                refusal = QUICK_FAILED if run.long and stopped else _refusal(run)
            if refusal is not None:
                cause, detail = refusal
                refused.setdefault(cause, []).append(run.name)
                log.write_text(f"{detail}\n", encoding="utf-8", newline="\n")
                report(f"{run.name:<14} refused  {detail}")
                # Dated and bound to its interpreter like a step that ran, so that a
                # later pass of the same step answers for it in a chain of records.
                step = run_record.step(run.name, run.argv, run.cwd, log, None)
                with unit_environment.observe(run.argv, run.cwd, environment) as evidence:
                    moment = run_record.now("microseconds")
                step.update(evidence, started=moment, finished=moment)
                steps.append(step)
                continue
            executed = run
            if run.resource is not None:
                report(
                    f"{run.name:<14} runs under the heavy-process gate as"
                    f" {heavy_gate.PROJECT}:{run.resource}; what it says is in {log}"
                )
                # The suite's runner runs the share it is given of the processes it
                # wants by default; the other kinds have no worker count.
                want = parallel.default_jobs() if run.resource == parallel.KIND else None
                lease = heavy_gate.gated_command(run.resource, [], want=want, lock=lock, gate=gate)
                executed = run._replace(lease=tuple(lease))
            started = run_record.now("microseconds")
            with unit_environment.observe(run.argv, run.cwd, environment) as evidence:
                run_step = _scan if run.name == "semgrep" else _run_step
                code = run_step(executed, log, environment)
            finished = run_record.now("microseconds")
            why = launch_codes.not_started(code)
            if why is not None:
                unstarted.append(run.name)
                report(
                    f"{run.name:<14} did not start  Windows ended its process, or one it"
                    f" started, before the program ran: {why}  {_tail(log)}"
                )
            else:
                if code != 0:
                    failed.append(run.name)
                    stopped = stopped or not (run.long or keep_going)
                report(f"{run.name:<14} exit={code}  {_tail(log)}")
            step = run_record.step(run.name, run.argv, run.cwd, log, code)
            step.update(evidence, started=started, finished=finished)
            steps.append(step)
            changed = _tree_change(record)
            if changed is not None:
                step[run_record.TREE_CHANGED] = [changed]
                report(
                    f"{TREE_CHANGED}, by the end of {run.name}: {changed}. Its result may"
                    " belong to either tree; the steps before it count. Run the gates with"
                    " --snapshot to go on working here meanwhile."
                )
        if not runs:
            report("no gate step ran")
        if failed:
            report(f"failed: {', '.join(failed)}")
        if unstarted:
            report(
                f"did not start, which says nothing of the code: {', '.join(unstarted)};"
                " run each again"
            )
        for cause, names in refused.items():
            report(f"not run, because {cause}: {', '.join(names)}")
        result = 1 if failed or unstarted or refused or changed or not runs else 0
        if result == 0:
            report(f"all {len(runs)} steps passed")
        if record is not None:
            report(f"record: {run_record.write(out, record, steps, result)}")
    return result


#: What `--only` calls every step that is not `long`.
QUICK = "quick"


def select_steps(only: Sequence[str] | None, *, owner: bool) -> list[Step]:
    """The steps named, by step, by group or as `QUICK`, in the order of the instructions."""

    wanted = set(only) if only is not None else None
    chosen = [
        step
        for step in gate_steps()
        if wanted is None
        or step.name in wanted
        or step.group in wanted
        or (QUICK in wanted and not step.long)
    ]
    if owner:
        chosen = [
            dataclasses.replace(step, command=f"{step.command} --owner")
            if step.name == "relkit"
            else step
            for step in chosen
        ]
    return chosen


def _tools_started(steps: Sequence[Step]) -> set[str]:
    """The gate tools the steps start: each program, or the module `python -m` runs."""

    named: set[str] = set()
    for step in steps:
        program, *arguments = shlex.split(step.command)
        started = [program]
        if program == "python" and arguments[:1] == ["-m"]:
            started += arguments[1:2]
        named.update(name for name in started if name in release.TOOLS)
    return named


def gates(
    steps: Sequence[Step], out: Path, *, allow_dirty: bool = False, keep_going: bool = False
) -> int:
    """Run `steps` in a throwaway profile under `out`, record them there, and return 0 if all passed.

    Refuse a directory that holds a profile or record before writing any output.
    Worktree defects return 2 even with `allow_dirty`. Other preflight failures
    return 1, including missing tools and a dirty tree without `allow_dirty`.
    The record captures the tree as judged here. A dirty record applies only
    while the tree has exactly those changes.
    """

    occupied = _occupied(out)
    if occupied is not None:
        _say(occupied)
        return 1
    # Imported here, not at the top, for the reason `_refusal` gives.
    from tests import run_record, worktree

    if found := worktree.defects(ROOT):
        for defect in found:
            _say(f"refused before the first step: {defect}")
        _say("no gate step ran")
        return 2
    record = out / run_record.NAME
    if record.exists(follow_symlinks=False):
        _say(f"{record} already exists. Choose a fresh directory with --out NEW.")
        _say(f'Check both runs with python tests/run_record.py check NEW "{out}"')
        _say("no gate step ran")
        return 1
    tree = run_record.tree_state(ROOT)
    if not allow_dirty and (found := run_record.unrecordable(tree)):
        _say(f"refused before the first step: {'; '.join(found)}")
        _say("no gate step ran")
        return 1
    if any(step.needs_history for step in steps):
        from tests import commit_subjects

        # Before the hours a run takes: a head `main` cannot be moved onto is built anew.
        if (off := commit_subjects.off_main_line(ROOT)) is not None:
            _say(f"refused before the first step: {off}")
            _say("no gate step ran")
            return 1
        for hidden in commit_subjects.hidden_from_changelog(ROOT):
            _say(
                f"note: no line in the changelog, if a user sees it name the merge for it: {hidden}"
            )
    interpreter = release.running_interpreter()
    requirements = (ROOT / "requirements-dev.txt").read_text(encoding="utf-8")
    try:
        tools = release.require_toolchain(
            interpreter,
            release.pins(requirements),
            release.own_environments(),
            only=_tools_started(steps),
        )
    except release.ToolchainError as error:
        _say(str(error))
        _say("no gate step ran")
        return 1
    home = out / HOME
    prepare_home(home)
    environment = release.tool_environment(interpreter, isolated_environment(home))
    environment.update(_pinned_cache())
    head = git_worktrees.git_text(str(ROOT), "--git-dir=.git", "rev-parse", "--short", "HEAD")
    _say(f"root: {ROOT}  head: {head.stdout.strip()}")
    runs = [
        Run(
            step.name,
            release.stage_argv(step.command, sys.executable, tools),
            ROOT / step.directory,
            step.needs_modules,
            step.needs_history,
            step.resource,
            step.long,
        )
        for step in steps
    ]
    # Said before the first step, because the Python half takes minutes to reach them.
    for package in dict.fromkeys(run.cwd for run in runs if run.needs_modules):
        refusal = modules_refusal(package)
        if refusal is not None:
            _say(f"the npm steps here will be refused. {refusal}")
    warning = run_record.placement_warning(ROOT, out)
    if warning is not None:
        _say(warning)
    versions = run_record.tool_versions(interpreter, npm=any(run.needs_modules for run in runs))
    begun = run_record.begin(ROOT, versions, tree)
    return run_gates(runs, out, environment, record=begun, keep_going=keep_going)


# --- the bundle --------------------------------------------------------------


def _newest_write(paths: Sequence[Path]) -> tuple[float, Path] | None:
    """The latest modification under `paths`, directories included, so a removal counts."""

    found = []
    for path in paths:
        if path.is_dir():
            for parent, _, names in os.walk(path):
                found += [Path(parent), *(Path(parent) / name for name in names)]
        elif path.exists():
            found.append(path)
    return max(((item.stat().st_mtime, item) for item in found), default=None)


def bundle_lag(root: Path) -> str | None:
    """Why `root`'s `web/dist` may be older than what it is built from, or None when it is not.

    Settled by content in Git and never by file times alone, because a checkout
    stamps every file it writes with the time of the checkout. The committed
    bundle is behind when the sources in the working tree, committed or not,
    differ from those of the last commit that changed `web/dist`. A bundle built
    here and not committed was written by the build, not by a checkout, so its
    own time is the time of the build: it is behind when a source was written
    after it.
    """

    def paths(*arguments: str) -> list[str]:
        # Paths are only shown, so bytes Git cannot render as UTF-8 are replaced.
        found = git_worktrees.git_text(str(root), *arguments, errors="replace")
        return [path for path in found.stdout.split("\0") if path]

    page = f"{BUNDLE}/index.html"
    try:
        built = git_worktrees.git_text(str(root), "log", "-1", "--format=%h", "--", BUNDLE)
        commit = built.stdout.strip()
        if built.returncode != 0 or not commit:
            return f"no commit of {BUNDLE} was found to compare its sources with"
        if paths("diff", "-z", "--name-only", "HEAD", "--", page) and (root / page).is_file():
            newest = _newest_write([root / source for source in BUNDLE_SOURCES])
            if newest is None or newest[0] <= (root / page).stat().st_mtime:
                return None
            written = newest[1].relative_to(root).as_posix()
            return f"{written} was written after the build in {BUNDLE} that is not committed"
        changed = paths("diff", "-z", "--name-only", commit, "--", *BUNDLE_SOURCES)
        changed += paths("ls-files", "-z", "--others", "--exclude-standard", "--", *BUNDLE_SOURCES)
    except OSError as error:
        return f"git could not be started to compare {BUNDLE} with its sources: {error}"
    if not changed:
        return None
    shown = ", ".join(changed[:_SHOWN_DIFFERENCES])
    more = len(changed) - _SHOWN_DIFFERENCES
    return (
        f"{len(changed)} source file(s) differ from those {BUNDLE} was last committed with"
        f" in {commit}: {shown}" + (f" and {more} more" if more > 0 else "")
    )


def bundle_warning(root: Path) -> str | None:
    """What `serve` says before it starts when the bundle may be behind, or None."""

    lag = bundle_lag(root)
    if lag is None:
        return None
    return (
        f"warning: the server will serve {BUNDLE}, which may be older than its sources: {lag}."
        " Give `--build` to serve these sources, built outside the tracked bundle."
    )


def build_bundle(out: Path) -> Path:
    """Build the sources of `web/` into the stand's own directory."""

    web = ROOT / "web"
    refusal = modules_refusal(web)
    if refusal is not None:
        raise ServeError(refusal)
    target = out / BUNDLES / "built"
    log = out / LOGS / "build.log"
    log.parent.mkdir(parents=True, exist_ok=True)
    vite = ["node", "node_modules/vite/bin/vite.js", "build"]
    argv = [*vite, "--outDir", str(target), "--emptyOutDir"]
    code = _run_step(Run("build", argv, web), log, os.environ)
    if code != 0:
        raise ServeError(f"the build of web/src exited with code {code}: {_tail(log)}; see {log}")
    return target


def bundle_from(named: str, out: Path) -> Path:
    """The bundle `named`, a directory or a revision's `web/dist`, copied into the stand.

    A copy, because the server looks at the directory while it runs, and the one named
    may be built into again meanwhile.
    """

    target = out / BUNDLES / "beside"
    if Path(named).is_dir():
        if not (Path(named) / "index.html").is_file():
            raise ServeError(f"{named} has no index.html, so it is not a web bundle")
        shutil.copytree(named, target)
        return target
    revision = git_worktrees.safe_ref(named) + "^{commit}"
    found = git_worktrees.git_text(str(ROOT), "rev-parse", "--verify", "--quiet", revision)
    commit = found.stdout.strip()
    if found.returncode or not commit:
        raise ServeError(f"{named} is neither a directory nor a revision")
    target.mkdir(parents=True)
    archive = out / BUNDLES / "beside.tar"
    packed = git_worktrees.git_text(
        str(ROOT), "archive", "--format=tar", f"--output={archive}", f"{commit}:{BUNDLE}"
    )
    if packed.returncode:
        raise ServeError(f"{named} holds no {BUNDLE}: {packed.stderr.strip()}")
    with tarfile.open(archive) as members:
        members.extractall(target, filter="data")
    archive.unlink()
    return target


# --- serve -------------------------------------------------------------------


def copy_store(source: Path, home: Path) -> None:
    """Copy `source` to where the profile's store goes, as the product's own copy does.

    That copy reads through a connection that cannot write, and leaves no journal
    beside a store nobody has open.
    """

    store.copy_store(str(source), str(store_path(home).parent))


def _write_state(out: Path, state: Mapping[str, object]) -> None:
    # Not through a rename: a reader holding the file open would fail it on
    # Windows, and `_read_state` already treats a half-written file as not yet.
    (out / STATE).write_text(json.dumps(state), encoding="utf-8", newline="\n")


def _read_state(out: Path) -> dict | None:
    for _ in range(50):
        try:
            return json.loads((out / STATE).read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        except OSError, ValueError:
            time.sleep(POLL_SECONDS)
    return None


def _wait_for_port(server: subprocess.Popen, log: Path) -> int:
    deadline = time.monotonic() + START_SECONDS
    while time.monotonic() < deadline:
        found = _LISTENING.search(log.read_bytes())
        if found:
            return int(found.group(1))
        code = server.poll()
        if code is not None:
            raise ServeError(f"the server exited with code {code} before listening; see {log}")
        time.sleep(POLL_SECONDS)
    raise ServeError(f"the server did not start listening in {START_SECONDS:.0f}s; see {log}")


def _answers(port: int) -> bool:
    try:
        socket.create_connection(("127.0.0.1", port), timeout=1).close()
    except OSError:
        return False
    return True


def _stop_tree(process: object, port: int | None) -> list[str]:
    """Stop a tree and judge the result by what is left of it.

    `stop_process_tree` answers by the processes it saw before the stop. What
    counts here is what the server holds: whether it still answers here and, right
    after this, whether its profile can be removed. A process holding the store
    open prevents that, so a server that survived cannot be reported as stopped.
    """

    processes.stop_process_tree(process)
    deadline = time.monotonic() + REMOVE_SECONDS
    while port is not None and _answers(port):
        if time.monotonic() >= deadline:
            return [f"port {port} still answers after stopping the server"]
        time.sleep(POLL_SECONDS)
    return []


def registry_named() -> list[Path]:
    """The project registry this process's environment names: its projection and inventory."""

    return [Path(project_registry.registry_path()), registry_owner.inventory_path()]


def registry_files() -> list[Path]:
    """The caller's project registry: its projection and the inventory beside it.

    Asked in the caller's own environment, as the store is. Importing the package
    `tests` moves `LOCALAPPDATA` into the suite's own directory, where no registry
    is, so a copy made by a caller that reached this file through the package came
    up without one. The package keeps the value it replaced, and the files are then
    named under that one, by the product's own layout below `LOCALAPPDATA`.
    """

    found = registry_named()
    suite = sys.modules.get("tests")
    moved_to = getattr(suite, "SUITE_LOCAL_APP_DATA", None)
    if moved_to is None or os.environ.get("LOCALAPPDATA") != moved_to:
        return found
    # The product's own fallback when a process has no `LOCALAPPDATA` at all.
    started_with = getattr(suite, "CALLER_LOCAL_APP_DATA", None) or str(
        Path.home() / "AppData" / "Local"
    )
    return [Path(started_with) / path.relative_to(moved_to) for path in found]


def copy_registry(home: Path, files: Sequence[Path]) -> None:
    """Bring a project registry, `files`, along with a store copy.

    Every page of the app is reached through a project bound to a space. A copy
    without the registry said the project list could not be read and answered 503
    on `/open/<number>`, so nothing in it could be looked at. The files are only
    read, and nothing is written back.
    """

    target = home / "AppData" / "Local" / "Valkama"
    target.mkdir(parents=True, exist_ok=True)
    for found in files:
        if found.is_file():
            shutil.copy2(found, target / found.name)


def copy_home_store(source: Path, home: Path, registry: Sequence[Path]) -> None:
    """The store copy and the registry it is read with, as `serve` and `profile` both take them."""

    copy_store(source, home)
    copy_registry(home, registry)


#: The file `projects map-items` writes for the migration, inside the profile: it names
#: the store's items and commits.
ITEM_PROJECTS = "item-projects.json"


def migration_steps(home: Path, generation: str = "2.9") -> list[tuple[str, ...]]:
    """The transition's own commands, in its order, that carry a store of `generation` to
    this build.

    For a 2.9 store the registry first, then the file that gives each work item its
    projects, read from the store, the registry and the registered repositories, then
    the migration with that file; for a 3.0 store, and for any later one, its one migration.
    `docs/guides/store-upgrades.md` gives the order and each refusal.
    """

    if generation == "3.0":
        return [("migrate", "3.1")]
    if generation != "2.9":
        return [("migrate", "3.2")]
    item_projects = str(home / ITEM_PROJECTS)
    return [
        ("projects", "upgrade"),
        ("projects", "map-items", "--output", item_projects),
        ("migrate", "work-model", "--item-projects", item_projects),
    ]


def _product_command(home: Path, logs: Path, on: str, *arguments: str) -> None:
    """Run one `valkama` command in the profile; a failed one stops the start, naming its log.

    `on` says what it works on, `store copy` or `new profile`, for the message and the log.
    """

    name = "-".join(arguments[:2])
    log = logs / f"{on.split()[-1]}-{name}.log"
    run = Run(name, [sys.executable, "valkama.py", *arguments], ROOT)
    code = _run_step(run, log, isolated_environment(home))
    if code != 0:
        raise ServeError(
            f"`valkama {' '.join(arguments[:2])}` on the {on} exited with code"
            f" {code}: {_tail(log)}; see {log}"
        )


def register_seed(home: Path, logs: Path) -> None:
    """Register the project of the space `isolated_seed.py` made, bound to that space."""

    project, space = "demo", "DEMO"
    root = home / "projects" / project
    root.mkdir(parents=True)
    _product_command(
        home, logs, "new profile", "projects", "add", project, "--name", "Demo", "--root", str(root)
    )
    _product_command(
        home, logs, "new profile", "projects", "bind", project, "--space", space, "--default"
    )


def migrate_copy(home: Path, logs: Path) -> bool:
    """Carry a copy an earlier Valkama left to this build's schema, as the transition does;
    whether it ran.

    A build serves a store only at its own schema, so a copy of a 2.9 store was
    refused with "run `valkama migrate work-model` once", and one of a later store with
    "run `valkama migrate 3.1` once" or `3.2`. Each command runs in the
    profile's environment, on the copy and the copied registry, and a failed one
    stops the start, naming its log. A copy at this build's schema is left as it is,
    and so is one the migration does not carry: the server refuses that itself.
    """

    try:
        generation = store.store_generation(str(store_path(home)))
    except store.StoreTooOldError, store.StoreTooNewError:
        return False
    if generation == "current":
        return False
    for arguments in migration_steps(home, generation):
        _product_command(home, logs, "store copy", *arguments)
    return True


def _serve_command(bundle: Path | None) -> list[str]:
    """The server on a port of its own choosing, with `bundle` in place of `web/dist`."""

    program = ["valkama.py"] if bundle is None else ["tests/bundle_server.py", str(bundle)]
    return [sys.executable, *program, "serve", "--port", "0"]


def _start_server(
    argv: Sequence[str], log: Path, environment: Mapping[str, str]
) -> subprocess.Popen[bytes]:
    with log.open("wb") as output:
        # A tree `stop_process_tree` ends whole: on Windows a Job Object, which
        # does not kill on close, so the server outlives a supervisor that dies.
        return processes.TreeProcess(
            list(argv),
            cwd=ROOT,
            env=dict(environment),
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
            creationflags=processes.NO_WINDOW,
            # The process group `stop_process_tree` kills on POSIX.
            start_new_session=sys.platform != "win32",
        )


def supervise(
    out: Path,
    source: Path | None,
    command: Sequence[str] | None = None,
    config: Path | None = None,
    registry: Sequence[Path] | None = None,
    *,
    seed: bool = False,
    bare: bool = False,
    bundle: Path | None = None,
    beside: Path | None = None,
    until: int | None = None,
) -> None:
    """Own one server from start to cleanup; the last thing written says how it went.

    `config` is a configuration file the server's profile takes as its own
    `~/.valkama/config.json`: the caller's `VALKAMA_*` never reach the server.
    `registry` names the project registry's files a store copy brings along; with
    none named, it is the one this process's environment names (`registry_named`),
    which is the environment `start` was given. A stand with no copy gets an empty
    registry of its own unless it is `bare`. `bundle` is served in place of
    `web/dist`, and `beside` by a second server on the same store. With `until`, the stand also ends once the process of that number has.
    """

    home, stop_file = out / HOME, out / STOP
    stop_file.unlink(missing_ok=True)
    (out / LOGS).mkdir(parents=True, exist_ok=True)
    log = out / LOGS / "serve.log"
    supervisor = os.getpid()
    _write_state(out, {"state": "starting", "supervisor": supervisor})
    servers: list[tuple[subprocess.Popen, int | None]] = []
    problems: list[str] = []
    copied: dict[str, str] = {}
    try:
        prepare_home(home)
        if config is not None:
            (home / configuration.CONFIG_DIRECTORY).mkdir(parents=True, exist_ok=True)
            shutil.copy2(config, home / configuration.CONFIG_DIRECTORY / configuration.CONFIG_FILE)
        if source is not None:
            copy_home_store(source, home, registry_named() if registry is None else registry)
            copied["store_copied_at"] = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
            migrate_copy(home, out / LOGS)
        elif not bare:
            _product_command(home, out / LOGS, "new profile", "projects", "upgrade")
        environment = isolated_environment(home)
        if seed:
            with (out / LOGS / "seed.log").open("wb") as output:
                seeded = subprocess.run(
                    [
                        sys.executable,
                        str(ROOT / "tests" / "isolated_seed.py"),
                        str(store_path(home)),
                    ],
                    cwd=ROOT,
                    env=environment,
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=subprocess.STDOUT,
                    timeout=45,
                    check=False,
                )
            if seeded.returncode:
                raise ServeError(f"browser fixture exited with {seeded.returncode}; see seed.log")
            register_seed(home, out / LOGS)

        def started(argv: Sequence[str], log: Path) -> dict[str, object]:
            server = _start_server(argv, log, environment)
            servers.append((server, None))
            port = _wait_for_port(server, log)
            servers[-1] = (server, port)
            url = f"http://127.0.0.1:{port}/"
            return {"pid": server.pid, "port": port, "url": url, "log": str(log)}

        ready = started(command or _serve_command(bundle), log)
        if beside is not None:
            # Once the first one listens, so that one alone brings the store up.
            ready["beside"] = started(_serve_command(beside), out / LOGS / "serve-beside.log")
        _write_state(out, {"state": "ready", "supervisor": supervisor, **ready, **copied})
        while not (stop_file.exists() or problems or (until is not None and not alive(until))):
            problems += [
                f"the server on port {port} exited with code {server.returncode}; see {out / LOGS}"
                for server, port in servers
                if server.poll() is not None
            ]
            time.sleep(POLL_SECONDS)
    except (OSError, sqlite3.Error, RuntimeError, subprocess.TimeoutExpired) as error:
        problems.append(str(error))
    finally:
        for server, port in servers:
            if server.poll() is None:
                problems += _stop_tree(server, port)
        if not remove_tree(home):
            problems.append(f"{home} is still on disk; it may hold a store copy")
        if problems:
            _write_state(out, {"state": "failed", "error": "; ".join(problems)})
        else:
            _write_state(out, {"state": "stopped"})


def alive(pid: int) -> bool:
    """Whether a process is still running, asked without signalling it."""

    started = _STARTED.get(pid)
    if started is not None:
        if started.poll() is None:
            return True
        del _STARTED[pid]
        return False
    if sys.platform == "win32":
        import _winapi

        try:
            handle = processes.windows_handle(pid)
        except OSError:
            return False
        try:
            return _winapi.GetExitCodeProcess(handle) == _STILL_ACTIVE
        finally:
            _winapi.CloseHandle(handle)
    return processes.posix_running(pid)


def _occupied(out: Path) -> str | None:
    """Why `out` may not take a new home, or None: a server or a profile holds the one there."""

    if _read_state(out) is not None:
        return f"a server is recorded in {out}; run stop first"
    if (out / PROFILE_ENV).is_file():
        return f"a profile is in {out}; run stop first"
    return None


def _clear_state(out: Path) -> None:
    (out / STATE).unlink(missing_ok=True)
    (out / STOP).unlink(missing_ok=True)
    remove_tree(out / BUNDLES)


def start(
    out: Path,
    source: Path | None,
    environment: Mapping[str, str] | None = None,
    config: Mapping[str, str] | None = None,
    *,
    registry: Sequence[Path] | None = None,
    seed: bool = False,
    bare: bool = False,
    bundle: Path | None = None,
    beside: Path | None = None,
    until: int | None = None,
) -> int:
    """Start a supervisor, wait until it says how the start went, and return.

    The supervisor starts in `environment`, by default the caller's own. The
    project registry a store copy brings along is the files `registry` names,
    handed over by name, since the caller's environment may have been moved by the
    package `tests` (`registry_files`). With none named it is the one the
    supervisor's `LOCALAPPDATA` names, so a caller with a registry of its own can
    name it there instead. `config` is the server's configuration file, by setting.
    The rest is as `supervise` takes it.
    """

    occupied = _occupied(out)
    if occupied is not None:
        _say(occupied)
        return 1
    (out / LOGS).mkdir(parents=True, exist_ok=True)
    argv = [sys.executable, __file__, SUPERVISE, "--out", str(out)]
    if source is not None:
        argv += ["--store-copy", str(source)]
        for found in registry or ():
            argv += ["--registry", str(found)]
    if seed:
        argv.append("--seed")
    if bare:
        argv.append("--no-registry")
    if bundle is not None:
        argv += ["--bundle", str(bundle)]
    if beside is not None:
        argv += ["--beside", str(beside)]
    if until is not None:
        argv += ["--until", str(until)]
    if config is not None:
        settings = out / CONFIG
        settings.write_text(json.dumps(dict(config)), encoding="utf-8", newline="\n")
        argv += ["--config", str(settings)]
    supervisor_log = out / LOGS / "supervisor.log"
    with supervisor_log.open("wb") as output:
        supervisor = subprocess.Popen(
            argv,
            cwd=ROOT,
            env=None if environment is None else dict(environment),
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
            creationflags=processes.NO_WINDOW | _NEW_GROUP,
            start_new_session=sys.platform != "win32",
        )
    _STARTED[supervisor.pid] = supervisor
    deadline = time.monotonic() + MIGRATE_SECONDS + START_SECONDS + STOP_SECONDS
    while time.monotonic() < deadline:
        state = _read_state(out)
        if state is not None and state["state"] == "ready":
            _say(
                f"serving url={state['url']} port={state['port']} pid={state['pid']}"
                f" supervisor={state['supervisor']} log={state['log']}"
            )
            if "beside" in state:
                _say(f"beside it on the same data: {state['beside']['url']}")
            return 0
        if state is not None and state["state"] == "failed":
            _say(f"serve failed: {state['error']}")
            # What a supervisor writes last; it ends right after.
            _wait_for_exit(supervisor.pid)
            _clear_state(out)
            return 1
        if supervisor.poll() is not None:
            del _STARTED[supervisor.pid]
            _say(f"the supervisor exited with code {supervisor.returncode}; see {supervisor_log}")
            remove_tree(out / HOME)
            _clear_state(out)
            return 1
        time.sleep(POLL_SECONDS)
    _say(f"serve did not report back in time; see {supervisor_log}")
    stop(out)
    return 1


class _RecordedProcess:
    """A process known only by a recorded number, for `stop_process_tree`."""

    def __init__(self, pid: int) -> None:
        self.pid = pid

    def wait(self, timeout: float) -> None:
        deadline = time.monotonic() + timeout
        while alive(self.pid):
            if time.monotonic() >= deadline:
                raise subprocess.TimeoutExpired(str(self.pid), timeout)
            time.sleep(POLL_SECONDS)

    def terminate(self) -> None:
        os.kill(self.pid, signal.SIGTERM)

    def kill(self) -> None:
        self.terminate()


def _stop_orphan(state: Mapping[str, object]) -> list[str]:
    """Stop a server whose supervisor died: the one case with only a number to go on.

    On Windows only the supervisor held the server's job, so this stop ends the
    server process alone.

    The number is trusted only together with the port the server was recorded
    on. Both matching by chance is not a real risk; either alone would be.
    """

    beside = state.get("beside")
    others = _stop_orphan(beside) if isinstance(beside, dict) else []
    pid, port = state["pid"], state["port"]
    if not isinstance(pid, int) or not isinstance(port, int):
        return [*others, "the recorded server is unreadable"]
    if alive(pid) and _answers(port):
        return others + _stop_tree(_RecordedProcess(pid), port)
    if _answers(port):
        others.append(f"port {port} still answers but process {pid} is gone; nothing was stopped")
    return others


def _wait_for_exit(supervisor: int) -> bool:
    """Wait for a supervisor this process started, which has written its last state, to end.

    Whether it ended in time. One another process started, or that runs in this
    one, is not this process's to wait for, and counts as ended.
    """

    started = _STARTED.get(supervisor)
    if started is None:
        return True
    try:
        started.wait(timeout=STOP_SECONDS)
    except subprocess.TimeoutExpired:
        return False
    del _STARTED[supervisor]
    return True


def _wait_for_end(out: Path, supervisor: int) -> dict | None:
    deadline = time.monotonic() + STOP_SECONDS
    while time.monotonic() < deadline:
        state = _read_state(out)
        if state is None or state["state"] in ("stopped", "failed"):
            return state
        if not alive(supervisor):
            return state
        time.sleep(POLL_SECONDS)
    return _read_state(out)


def stop(out: Path) -> int:
    """Stop what `serve` started in `out` and remove its profile; say what went wrong.

    A rehearsal profile has no server, and the whole of `out` is its own. Its home
    goes first, so a removal that fails there leaves the profile for the next stop.
    """

    home = out / HOME
    state = _read_state(out)
    if state is None and (out / PROFILE_ENV).is_file():
        if not (remove_tree(home) and remove_tree(out)):
            _say(f"stop failed: {out} is still on disk; it may hold a store copy")
            return 1
        _say(f"removed the profile {out}")
        return 0
    if state is None:
        remove_tree(home)
        _say(f"no server is recorded in {out}")
        return 1
    problems = []
    if state["state"] in ("starting", "ready") and alive(state["supervisor"]):
        supervisor = state["supervisor"]
        (out / STOP).touch()
        state = _wait_for_end(out, supervisor) or {"state": "stopped"}
        # What a supervisor writes last; it ends right after.
        if state["state"] in ("stopped", "failed") and not _wait_for_exit(supervisor):
            problems.append(f"the supervisor {supervisor} did not end after it stopped")
    if state["state"] == "failed":
        problems.append(state["error"])
    elif state["state"] == "ready":
        if alive(state["supervisor"]):
            problems.append(f"the supervisor {state['supervisor']} did not stop in time")
        else:
            _say(f"the supervisor {state['supervisor']} had died; stopping its server")
            problems += _stop_orphan(state)
    if not remove_tree(home):
        problems.append(f"{home} is still on disk; it may hold a store copy")
    elif not problems or state["state"] == "failed":
        _clear_state(out)
    if problems:
        _say(f"stop failed: {'; '.join(problems)}")
        return 1
    _say("stopped")
    return 0


def _desktop() -> str:
    """The name of the Windows desktop this process runs on, or nothing."""

    if sys.platform != "win32":
        return ""
    user32, kernel32 = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32")
    user32.GetThreadDesktop.restype = ctypes.c_void_p
    user32.GetUserObjectInformationW.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_void_p,
        ctypes.c_uint32,
        ctypes.c_void_p,
    ]
    name = ctypes.create_unicode_buffer(256)
    desktop = user32.GetThreadDesktop(kernel32.GetCurrentThreadId())
    uoi_name = 2
    user32.GetUserObjectInformationW(desktop, uoi_name, name, ctypes.sizeof(name), None)
    return name.value


def quiet_warning() -> str | None:
    """What `serve` says when the stand it leaves running will end with its caller.

    Said and not refused: a script inside one `heavy-gate quiet` may serve, check and stop.
    """

    if not _desktop().startswith(QUIET_DESKTOP):
        return None
    return (
        "warning: `heavy-gate quiet` ends everything it started once its command ends, this"
        " stand included. Give the check to the same command, `python tests/isolated.py serve"
        " --out DIR ... -- COMMAND ...`, or serve outside quiet."
    )


def run_beside(out: Path, command: Sequence[str]) -> int:
    """Run `command` while the stand in `out` serves, then stop the stand; the command's code."""

    code = 1
    try:
        state = _read_state(out) or {}
        given = {
            STAND_URL: str(state.get("url", "")),
            STAND_BESIDE: str(state.get("beside", {}).get("url", "")),
            STAND_OUT: str(out),
        }
        argv = list(command)
        for (hole, _), value in given.items():
            argv = [word.replace(hole, value) for word in argv]
        argv[0] = shutil.which(argv[0]) or argv[0]
        named = {variable: value for (_, variable), value in given.items()}
        with processes.contained(argv, env={**os.environ, **named}) as running:
            code = running.wait()
    except OSError as error:
        _say(f"could not start {command[0]}: {error}")
        code = 127
    finally:
        stopped = stop(out)
    return code or stopped


# --- the rehearsal profile ---------------------------------------------------


def free_port() -> int:
    """A port nothing listens on now; free when asked, not reserved."""

    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def profile_environment(home: Path, port: int) -> tuple[dict[str, str], list[str]]:
    """What a profile's child sets, and what it removes, against the caller's environment.

    The settings are those of `isolated_environment`, the profile's own Git
    configuration among them, plus the profile's port. Removed are the client homes
    and whatever of the caller's `isolated_environment` would not pass on.
    """

    settings = {**_moved(home), "VALKAMA_PORT": str(port)}
    passed = isolated_environment(home)
    dropped = {name for name in os.environ if name not in passed and name not in settings}
    return settings, sorted(dropped | set(CLIENT_HOMES))


def _powershell(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def write_environment(out: Path, settings: Mapping[str, str], removed: Sequence[str]) -> None:
    """`env.json` for a program and `env.ps1` for a `pwsh` that dot-sources it."""

    document = {"set": dict(settings), "unset": list(removed)}
    (out / PROFILE_ENV).write_text(
        json.dumps(document, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    lines = ["# The environment of a rehearsal profile. Load it with: . <this file>"]
    lines += [
        f"[Environment]::SetEnvironmentVariable({_powershell(name)}, {_powershell(value)})"
        for name, value in settings.items()
    ]
    # Not `SetEnvironmentVariable(name, $null)`: PowerShell hands a .NET string
    # parameter "" for $null, and that leaves the variable set, to nothing.
    lines += [
        f"Remove-Item -LiteralPath {_powershell(f'Env:{name}')} -ErrorAction Ignore"
        for name in removed
    ]
    (out / PROFILE_SCRIPT).write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def _named(home: Path, relative: str) -> Path:
    """The path under `home` that `relative` names, reached through no link."""

    path = Path(relative)
    if path.drive or path.root or not path.parts or ".." in path.parts:
        raise ValueError(f"{relative}: name a path inside the home, relative to it")
    reached = home
    for part in path.parts:
        reached = reached / part
        if git_worktrees.is_reparse_point(str(reached)):
            raise ValueError(f"{relative}: {reached} is a link, and a profile follows none")
    return reached


def copy_without_links(source: Path, target: Path) -> list[Path]:
    """Copy `source` to `target`, leaving out every link under it; the links left out.

    A link copied as a link would let a child write through it into what it names.
    """

    left_out: list[Path] = []

    def links(directory: str, names: list[str]) -> list[str]:
        found = [name for name in names if git_worktrees.is_reparse_point(f"{directory}/{name}")]
        left_out.extend(Path(directory, name) for name in found)
        return found

    if source.is_dir():
        shutil.copytree(source, target, ignore=links, dirs_exist_ok=True)
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
    return left_out


def _copy_git_config(target: Path) -> None:
    """The caller's global Git configuration, as a file of the profile's own.

    Its content is copied, so a child's `git config --global` writes the copy and
    never the original, even where the original is a link.
    """

    found = os.environ.get("GIT_CONFIG_GLOBAL") or str(Path.home() / ".gitconfig")
    if Path(found).is_file():
        shutil.copyfile(found, target)
    else:
        target.write_bytes(b"")


def _statusline_record(state: Path, settings: Path) -> Path:
    digest = hashlib.sha256(str(settings).casefold().encode("utf-8")).hexdigest()[:16]
    return state / STATUSLINE_RECORDS.replace("*", digest)


def readdress_statusline_records(caller: Path, home: Path) -> list[tuple[Path, Path, Path]]:
    """Point each copied status line record of the caller's settings at the profile's.

    The installer keeps the record under the name of the settings file it read, as
    it resolves that file's directory, and refuses a record naming another file. A
    copy that still names the caller's settings would leave the profile's installer
    without the status line it must restore. A record of a file outside the caller's
    home is left as it is. Answers each record as it was, the settings it names now
    and the record as it is now.
    """

    state = home / HOST_RUNTIME / "monitor-state"
    moved: list[tuple[Path, Path, Path]] = []
    for source in sorted(state.glob(STATUSLINE_RECORDS)) if state.is_dir() else []:
        document = json.loads(source.read_text(encoding="utf-8"))
        try:
            relative = Path(document["settings"]).relative_to(caller)
        except KeyError, TypeError, ValueError:
            continue
        target = home / relative
        settings = target.parent.resolve() / target.name
        document["settings"] = str(settings)
        record = _statusline_record(state, settings)
        source.unlink()
        record.write_text(
            json.dumps(document, ensure_ascii=False, indent=1) + "\n",
            encoding="utf-8",
            newline="\n",
        )
        moved.append((source, settings, record))
    return moved


def _size(directory: Path) -> int:
    return sum(path.lstat().st_size for path in directory.rglob("*") if path.is_file())


def build_profile(
    out: Path, source: Path, copies: Sequence[str], registry: Sequence[Path], *, usage: bool
) -> tuple[list[Path], list[tuple[Path, Path, Path]], int]:
    """Fill the new directory `out`: the links under the copied paths left out, the
    status line records pointed at the profile's settings, and the port.

    The store copy is left as the caller's store is: the rehearsal runs the
    transition's commands on it by hand, each timed.
    """

    caller, home = Path.home(), out / HOME
    # Every name is checked before the store, the longest copy, is taken.
    named = {relative: _named(caller, relative) for relative in copies}
    for relative, path in named.items():
        if not path.exists():
            raise ValueError(f"{relative}: {path} does not exist")
    runtime = _named(caller, HOST_RUNTIME)
    if runtime.exists():
        parts = {f"{HOST_RUNTIME}/{part}": runtime / part for part in HOST_RUNTIME_READ}
        named = {relative: path for relative, path in parts.items() if path.exists()} | named
    else:
        _say(f"there is no {runtime} to copy")
    _make_home(home)
    copy_home_store(source, home, registry)
    if usage and not liveness.copy_for(str(source), str(store_path(home))):
        raise ValueError(f"{source} has no liveness file to bring")
    _copy_git_config(home / ".gitconfig")
    left_out: list[Path] = []
    for relative, path in named.items():
        left_out += copy_without_links(path, home / relative)
    moved = readdress_statusline_records(caller, home)
    port = free_port()
    write_environment(out, *profile_environment(home, port))
    return left_out, moved, port


def profile(
    out: Path,
    source: Path,
    copies: Sequence[str],
    registry: Sequence[Path],
    *,
    usage: bool = False,
) -> int:
    """Make a profile in the new directory `out`, or make nothing and say why."""

    started = time.monotonic()
    try:
        out.mkdir(parents=True)
    except FileExistsError:
        _say(f"{out} already exists; a profile is made only in a new directory")
        return 1
    try:
        left_out, moved, port = build_profile(out, source, copies, registry, usage=usage)
    except (OSError, sqlite3.Error, RuntimeError, ValueError) as error:
        removed = remove_tree(out)
        _say(f"profile failed: {error}" + ("" if removed else f"; {out} is still on disk"))
        return 1
    for link in left_out:
        _say(f"not copied, a link: {link}")
    for record, settings, now in moved:
        _say(f"status line record {record.name} names {settings} now, as {now.name}")
    _say(
        f"profile {out}: {_size(out) / 2**20:.1f} MiB in {time.monotonic() - started:.1f}s,"
        f" port {port}; load it with . {out / PROFILE_SCRIPT}"
        f" and remove it with stop --out {out}"
    )
    return 0


# --- the command line --------------------------------------------------------


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Gates and a server in a throwaway profile.")
    commands = parser.add_subparsers(
        dest="command", required=True, metavar="{gates,serve,profile,stop}"
    )
    steps = gate_steps()
    names = sorted({QUICK, *(name for step in steps for name in (step.name, step.group))})

    gates_command = commands.add_parser("gates", help="run the gates of the repository")
    gates_command.add_argument(
        "--only",
        nargs="+",
        action="extend",
        choices=names,
        metavar="NAME",
        help=f"any of: {', '.join(names)}; a repeated --only adds its names",
    )
    gates_command.add_argument(
        "--owner", action="store_true", help="have the release audit enforce the owner policy"
    )
    where = gates_command.add_mutually_exclusive_group()
    where.add_argument(
        "--snapshot",
        action="store_true",
        help="run in a disposable worktree of HEAD, so edits and commits here cannot spoil the run",
    )
    where.add_argument(
        "--allow-dirty",
        action="store_true",
        help="run in a tree with uncommitted changes, whose record holds only for those changes",
    )
    gates_command.add_argument(
        "--keep-going",
        action="store_true",
        help="run the long steps even when a quick one failed",
    )
    serve_command = commands.add_parser("serve", help="start a server on a free port and return")
    serve_data = serve_command.add_mutually_exclusive_group()
    serve_data.add_argument("--seed", action="store_true", help="populate an isolated demo store")
    serve_data.add_argument(
        "--no-registry",
        action="store_true",
        help="leave out the project registry, as an installation that never made one",
    )
    serve_data.add_argument(
        "--store-copy",
        nargs="?",
        const="",
        metavar="SOURCE",
        help=(
            "serve a copy of SOURCE, by default the store this user runs on: SOURCE is"
            " only read, and the copy is written to and migrated like a real store"
        ),
    )
    serve_command.add_argument(
        "--build",
        action="store_true",
        help=f"serve web/src as it is now, built into DIR and not into the tracked {BUNDLE}",
    )
    serve_command.add_argument(
        "--dist",
        metavar="DIR_OR_REVISION",
        help=(
            f"serve this bundle too, or this revision's {BUNDLE}, on a second port over the"
            " same data"
        ),
    )
    given = (STAND_URL, STAND_BESIDE, STAND_OUT)
    serve_command.epilog = (
        "`-- COMMAND ...` at the end runs the command beside the stand, stops the stand when it"
        f" ends and returns its exit code. {', '.join(hole for hole, _ in given)} in its words,"
        f" and {', '.join(name for _, name in given)} in its environment, name the stand."
    )
    browser_command = commands.add_parser(
        "browser-at", help="run committed browser specs against another revision"
    )
    browser_command.add_argument("--revision", required=True)
    browser_command.add_argument("--specs", type=Path, required=True)
    profile_command = commands.add_parser(
        "profile", help="make a rehearsal profile with no server: a home and its environment"
    )
    profile_command.add_argument(
        "--store-copy",
        nargs="?",
        const="",
        required=True,
        metavar="SOURCE",
        help="copy SOURCE into the profile, by default the store this user runs on; it is only read",
    )
    profile_command.add_argument(
        "--usage",
        action="store_true",
        help="also bring when the machine was seen running, which reading usage again needs",
    )
    profile_command.add_argument(
        "--copy",
        action="append",
        default=[],
        metavar="PATH",
        help="also copy PATH, relative to this user's home, leaving out every link under it",
    )
    commands.add_parser("stop", help="stop that server, or remove a profile, and its home")
    supervise_command = commands.add_parser(SUPERVISE)
    supervise_data = supervise_command.add_mutually_exclusive_group()
    supervise_data.add_argument("--store-copy")
    supervise_data.add_argument("--seed", action="store_true")
    supervise_data.add_argument("--no-registry", action="store_true")
    supervise_command.add_argument("--bundle", type=Path)
    supervise_command.add_argument("--beside", type=Path)
    supervise_command.add_argument("--until", type=int)
    supervise_command.add_argument("--config", type=Path)
    supervise_command.add_argument("--registry", action="append", type=Path)
    for command in commands.choices.values():
        command.add_argument("--out", type=Path, required=True, help="where everything is written")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        reconfigure(encoding="utf-8")
    words = list(sys.argv[1:] if argv is None else argv)
    check: list[str] | None = None
    if words[:1] == ["serve"] and "--" in words:
        at = words.index("--")
        words, check = words[:at], words[at + 1 :]
    parser = _parser()
    options = parser.parse_args(words)
    if check == []:
        parser.error("serve: name a command after --")
    out = options.out.resolve()
    if options.command == "browser-at":
        return subprocess.run(
            [
                sys.executable,
                str(ROOT / "tests" / "browser_at.py"),
                "--out",
                str(out),
                "--revision",
                options.revision,
                "--specs",
                str(options.specs.resolve()),
            ],
            cwd=ROOT,
            check=False,
        ).returncode
    copy = getattr(options, "store_copy", None)
    # The one resolution of where the store is, asked here, in the caller's own
    # environment. Nothing else in this file names the live store.
    source = None if copy is None else Path(copy or store.db_path())
    if options.command == "profile":
        assert source is not None
        return profile(out, source, options.copy, registry_files(), usage=options.usage)
    out.mkdir(parents=True, exist_ok=True)
    if options.command == "gates" and options.snapshot:
        environment = dict(os.environ)  # before the `tests` package moves it
        from tests import snapshot

        given = ["gates", *(["--owner"] if options.owner else [])]
        given += ["--keep-going"] if options.keep_going else []
        given += ["--only", *options.only] if options.only else []
        return snapshot.run(ROOT, "tests/isolated.py", given, out, environment)
    if options.command == "gates":
        return gates(
            select_steps(options.only, owner=options.owner),
            out,
            allow_dirty=options.allow_dirty,
            keep_going=options.keep_going,
        )
    if options.command == "stop":
        return stop(out)
    if options.command == SUPERVISE:
        supervise(
            out,
            source,
            config=options.config,
            registry=options.registry,
            seed=options.seed,
            bare=options.no_registry,
            bundle=options.bundle,
            beside=options.beside,
            until=options.until,
        )
        return 0
    return serve(options, out, source, check)


def serve(
    options: argparse.Namespace, out: Path, source: Path | None, check: Sequence[str] | None
) -> int:
    """Prepare the bundles and start the stand; given a `check`, run it and stop the stand."""

    # Before the bundles, whose directory a recorded server may be reading.
    occupied = _occupied(out)
    if occupied is not None:
        _say(occupied)
        return 1
    warnings = (
        None if options.build else bundle_warning(ROOT),
        None if check else quiet_warning(),
    )
    for warning in filter(None, warnings):
        _say(warning)
    try:
        bundle = build_bundle(out) if options.build else None
        beside = bundle_from(options.dist, out) if options.dist else None
    except (OSError, ServeError, git_worktrees.PathSafetyError) as error:
        remove_tree(out / BUNDLES)
        _say(f"serve failed: {error}")
        return 1
    code = start(
        out,
        source,
        registry=registry_files() if source is not None else (),
        seed=options.seed,
        bare=options.no_registry,
        bundle=bundle,
        beside=beside,
        until=os.getpid() if check else None,
    )
    return run_beside(out, check) if check and code == 0 else code


if __name__ == "__main__":
    sys.exit(main())
