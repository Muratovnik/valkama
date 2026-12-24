"""The record a run of checks leaves, and the check of one against a tree.

    python tests/run_record.py run --out DIR [--name NAME] [--cwd DIR] [--allow-dirty | --snapshot] -- COMMAND ...
    python tests/run_record.py check RECORD [RECORD ...] [--tree DIR] [--require NAME ...] [--handoff BASE] [--specs-out FILE]
    python tests/run_record.py cases OLD NEW
    python tests/run_record.py on-base DIR STEP --base BASE
    python tests/run_record.py withdraw DIR STEP --reason TEXT

A report that says which checks passed is a claim; a record is what the runner
wrote while it ran them. Each `gates` run writes `record.json` into its result
directory, beside `gates.txt` and the step logs, and `run` writes one for checks
no gate step is, such as a targeted test run, a command at a time: the working
tree it ran in, the commit and the uncommitted changes it ran on, each step's
command and exit code, the tests each test step ran, how long its heavy runs
waited at the heavy-process gate, at what load and beside which runs, and the
versions of the tools. A report cites the record instead of retelling it. `check` accepts a
record made in DIR, by default this checkout, at the state DIR is in now, and
refuses one made in another working tree, at another commit or on other
uncommitted changes, naming each difference, and with `--require NAME` one with no
step of that name, naming it. Its exit code tells an accepted
record of a run that passed from one of a run that failed and from a refusal;
`check --help` lists the codes. Given several records, `check` takes them as a
chain: one made at the state DIR is in now, and earlier ones whose steps still
hold because nothing they read changed since, as `tests/record_chain.py` says.

`--specs-out FILE` also writes what of the browser suite the records need run
again, for a step to act on, and leaves the verdict, its words and its exit code
as they are. The file is one of three, told apart by its first line:

- `# none`: nothing; each browser run of the records counts as it is;
- the specs a change reaches that no record ran untouched, one file name a line,
  sorted, a list `npm run test:browser:allowed -- --specs=FILE` runs;
- `# all`: the whole suite, `npm run test:browser:allowed`; a change touched a
  run of it as a whole (an input of the app such as `web/src`, the Playwright
  configuration, a helper every spec loads), or no record holds a browser run.

The runner skips a line starting with `#`, so a marker handed to `--specs=`
is refused as a list naming no spec rather than run. A check refused before it
judged the records step by step (one not of this tree, a worktree defect) writes
no file and removes the one there, so a step reading it fails loudly:

    case "$(head -n 1 FILE)" in "# none") ;; "# all") npm run test:browser:allowed ;;
      *) npm run test:browser:allowed -- --specs=FILE ;; esac    # in web/, FILE from there

A `server-` spec runs only in a run with VALKAMA_BROWSER_STORE and `--project=server`, so
a list that names one beside other specs is two runs, and the runner refuses it as one.

A record lives where the run's results live, so the result directory must be
outside the tree or ignored by it, as `tmp/` is: one the tree's status sees
changes the tree the record describes, and no record of it can match. `gates`
says so before its first step, and `run` before its step. A record is evidence for a reader and not an
input to anything, so it is never tracked.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from collections.abc import Collection, Iterator, Mapping, Sequence
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import git_worktrees, processes, store_lock
from server.executions import artifacts
from windows import release

if TYPE_CHECKING:
    from tests.run_record_wait import RunStatus

NAME = "record.json"
#: 2 judges uncommitted changes by the files' content, which 1 did by Git's status.
FORMAT = 2

#: How each test step says how many tests it ran, by step name: unittest's closing
#: line, Vitest's `Tests` line, and the `tests` count of `node --test`, in its spec
#: reporter and in TAP. The last match counts, since a log may quote an earlier one.
TEST_COUNTS: dict[str, re.Pattern[bytes]] = {
    "unittest": re.compile(rb"^Ran (\d+) tests? in ", re.MULTILINE),
    "web-test": re.compile(rb"^ *Tests +[^\n]*\((\d+)\)\s*$", re.MULTILINE),
    "desktop-test": re.compile(rb"^(?:#|\xe2\x84\xb9) tests (\d+)\s*$", re.MULTILINE),
}


#: The runners that refuse a run before any test starts, by the exit code each refuses it
#: with and the line it says then: the browser runner, `web/tests/browser/allowedRun.ts`,
#: and the machine's heavy-process gate finding no room, in the gate's words and in those of
#: `tests/heavy_gate.py` (`EXIT_NO_ROOM`). A step needs both to be such a refusal, since
#: neither code alone is one: `typos` exits 2 on a typo it found, and the gate passes on a
#: 75 of the command's own. Playwright, behind the browser runner, exits 0, 1 or 130.
REFUSED_BEFORE_START: dict[int, re.Pattern[bytes]] = {
    2: re.compile(rb"^Refused, no test ran: [^\r\n]*", re.MULTILINE),
    75: re.compile(rb"^(?:heavy-gate: )?no room for \S+: [^\r\n]*", re.MULTILINE),
}
#: The code and the start of each line `run` refuses a worktree with when
#: `tests/worktree.py` names its defects: the browser runner's, so that a run of `run`
#: under another records nothing either.
DEFECT_EXIT = 2
DEFECT_REFUSAL = "Refused, no test ran:"
#: What `run` sets for its command, naming the result directory: the browser runner
#: refuses a run of the suite without it, since only a record lets a chain carry the run.
RECORD_VARIABLE = "VALKAMA_RUN_RECORD"


# An exit status alone cannot distinguish a cancelled wait from a failed test.
# The gate writes its progress to stderr and flushes it before sleeping.
_INTERRUPTED = frozenset({-1, -2, -9, -15, 0xFFFFFFFF, 0xC000013A, -1073741510})
_WAITING = re.compile(
    rb"heavy-gate: waiting for room for (valkama:[\w.-]+) "
    rb"\((?:\d+ min )?\d+ s so far\): .+"
)
_BEFORE_WAIT = re.compile(
    rb"> (?:[\w@./-]+ )?(?:test(?::[\w:-]+)?|"
    rb"(?:node scripts/check-install\.mjs && )?node tests/[\w./-]+\.ts)(?: .*)?"
    rb"|\d+ spec files; clipboard specs left out: .+"
    rb"|Named project spec files: .+"
)


def _cancelled_wait(log: bytes) -> str | None:
    """Match only a runner preamble followed by progress from one uninterrupted wait."""

    waiting = None
    last = b""
    for line in log.splitlines():
        if not line or (waiting is None and _BEFORE_WAIT.fullmatch(line)):
            continue
        progress = _WAITING.fullmatch(line)
        if not progress or (waiting is not None and waiting != progress[1]):
            return None
        waiting, last = progress[1], line
    return last.decode("utf-8", errors="replace") if last else None


def _earlier_lock_busy(log: bytes) -> str | None:
    """The lease came through but the bridge lost the race for the earlier lock."""

    lines = log.splitlines()
    if len(lines) < 2 or not (lease := ADMISSION.fullmatch(lines[-2])):
        return None
    if not lease[1].startswith(b"valkama:") or any(
        line and not _BEFORE_WAIT.fullmatch(line) for line in lines[:-2]
    ):
        return None
    prefix = b"no room for " + lease[1] + b": the earlier branches' heavy-test lock "
    suffix = (
        b"; run it again with --wait or HEAVY_GATE_WAIT=1"
        b" to wait for room, for example in the background"
    )
    if (
        lines[-1].startswith(prefix)
        and b": it is held by " in lines[-1]
        and lines[-1].endswith(suffix)
    ):
        return lines[-1].decode("utf-8", errors="replace")
    return None


def refused_before_start(code: int, log: bytes) -> str | None:
    """The line a runner refused a step with before any test started, by its exit code and log.

    None for every other step, a run whose tests ran and failed among them.
    """

    # Imported here: `main` keeps the environment as it was before the `tests` package moved it.
    from tests import launch_codes

    if (why := launch_codes.not_started(code)) is not None:
        return f"Windows ended its process, or one it started, before the program ran: {why}"
    if code in _INTERRUPTED:
        return _cancelled_wait(log)
    if code == 75 and (busy := _earlier_lock_busy(log)):
        return busy
    pattern = REFUSED_BEFORE_START.get(code)
    if pattern is not None and (
        re.search(rb"^heavy-gate: admitted ", log, re.MULTILINE) or EARLIER_ADMISSION.search(log)
    ):
        return None
    found = pattern.search(log) if pattern is not None else None
    return None if found is None else found.group().decode("utf-8", errors="replace")


#: What a run says as the heavy-process gate admits it, the gate's stable admission
#: line, in any step: the lease's project and kind, how long it waited, its share K,
#: the profile it was counted by, how busy the machine was, the leases it went beside,
#: and whether it came in past the lone run's CPU limit or in serial mode.
ADMISSION = re.compile(
    rb"^heavy-gate: admitted (\S+) after (?:(\d+) min )?(\d+) s: (?:K=(\d+), )?"
    rb"(?:profile ([\d.]+) cores ([\d.]+) GB|no profile yet),"
    rb" machine ([\d.]+) of (\d+) busy,"
    rb" (?:alone|beside \d+ leases? \(([^\n]*?)\))"
    rb"(, past the CPU limit)?(, serial mode)?\r?$",
    re.MULTILINE,
)
#: What a run under a lease says once it also holds its place at the earlier branches'
#: lock, `tests/legacy_lock.py`'s `admission_line`: how long it waited there.
EARLIER_ADMISSION = re.compile(
    rb"^took the earlier branches' heavy-test lock [^\n]* after (?:(\d+) min )?(\d+) s:"
    rb" shared, counting (\d+) CPUs?\r?$",
    re.MULTILINE,
)


def admissions(log: Path) -> list[dict[str, object]]:
    """Each admission a step's runs had, by its log, in the order the log says them.

    For the gate: the lease's name, the seconds it waited, K, the profile's cores and
    memory, the busy fraction of the machine it went in at, the leases it went beside
    and the two marks. For the earlier branches' lock: the seconds it waited there and
    the CPUs it counted.
    """

    text = log.read_bytes()
    found: list[tuple[int, dict[str, object]]] = []
    for match in ADMISSION.finditer(text):
        name, minutes, seconds, k, cores, memory, busy, machine, beside, past, serial = (
            match.groups()
        )
        # Names for a reader of the record; nothing decides on them.
        leases = (beside or b"").decode("utf-8", errors="replace")
        found.append(
            (
                match.start(),
                {
                    "gate": "heavy-gate",
                    "lease": name.decode("utf-8", errors="replace"),
                    "waited": int(minutes or 0) * 60 + int(seconds),
                    "k": int(k) if k else None,
                    "profile_cores": float(cores) if cores else None,
                    "profile_memory_gb": float(memory) if memory else None,
                    "busy": round(float(busy) / int(machine), 3) if int(machine) else None,
                    "beside": leases.split(", ") if leases else [],
                    "past_cpu_limit": past is not None,
                    "serial": serial is not None,
                },
            )
        )
    for match in EARLIER_ADMISSION.finditer(text):
        minutes, seconds, cpus = match.groups()
        found.append(
            (
                match.start(),
                {
                    "gate": "earlier branches' lock",
                    "waited": int(minutes or 0) * 60 + int(seconds),
                    "cpus": int(cpus),
                },
            )
        )
    return [entry for _start, entry in sorted(found, key=lambda pair: pair[0])]


def _git_bytes(root: Path, *arguments: str, stdin: bytes | None = None) -> bytes:
    # A digest needs the exact bytes, whatever encoding a changed file is in, and
    # surrogateescape gives back every byte strict UTF-8 would refuse, unchanged.
    found = git_worktrees.git_text(
        str(root),
        *arguments,
        errors="surrogateescape",
        stdin=stdin,
    )
    if found.returncode != 0:
        raise OSError(f"git {' '.join(arguments)} failed in {root}: {found.stderr.strip()}")
    return found.stdout.encode("utf-8", "surrogateescape")


def _names(listed: bytes) -> set[bytes]:
    return {name for name in listed.split(b"\0") if name}


def _path(top: Path, name: bytes) -> Path:
    return top / name.decode("utf-8", "surrogateescape")


def on_disk(top: Path, names: Collection[bytes]) -> dict[bytes, bytes]:
    """The blob each path's content on disk would be, `gone` or `directory` where it has none.

    Hashed as `git add` would store it, line-ending conversion included, and not written.
    """

    files = sorted(name for name in names if _path(top, name).is_file())
    hashed = _git_bytes(
        top, "hash-object", "--stdin-paths", stdin=b"".join(f + b"\n" for f in files)
    )
    blobs = dict(zip(files, hashed.split(), strict=True))
    # No blob: gone from disk, or a nested repository listed as its directory.
    return {
        name: blobs.get(name) or (b"directory" if _path(top, name).exists() else b"gone")
        for name in names
    }


def _changes(top: Path) -> tuple[str | None, dict[str, str]]:
    """A digest of every file that differs from the commit, None when none does, and their blobs.

    Judged by what is on disk: each path whose content is not the commit's, with
    the blob that content would be, so staging it or not, and whether Git's status
    shows untracked files, changes nothing. Git only proposes the paths: those the
    diff with the commit names, renames split, and every untracked one.
    """

    proposed = _names(_git_bytes(top, "diff", "HEAD", "--name-only", "-z", "--no-renames"))
    proposed |= _names(_git_bytes(top, "ls-files", "-z", "--others", "--exclude-standard"))
    if not proposed:
        return None, {}
    committed = {}
    for entry in _names(_git_bytes(top, "ls-tree", "-r", "-z", "--full-tree", "HEAD")):
        meta, name = entry.split(b"\t", 1)
        committed[name] = meta.split()[2]
    blobs = on_disk(top, proposed)
    digest = hashlib.sha256()
    differing = {}
    for name in sorted(proposed):
        now = blobs[name]
        if now != committed.get(name):
            differing[name.decode("utf-8", "surrogateescape")] = now.decode("ascii")
            digest.update(name + b"\0" + now + b"\0")
    return (digest.hexdigest() if differing else None), differing


def _repository(root: Path) -> str:
    """The Git directory all working copies of `root`'s repository share."""

    found = _git_bytes(root, "rev-parse", "--path-format=absolute", "--git-common-dir")
    return git_worktrees.canonical(os.fsdecode(found.rstrip(b"\r\n")))


def tree_state(root: Path) -> dict[str, object]:
    """Which working tree `root` is, its commit, and whether and how its files differ from it."""

    found = artifacts.baseline(str(root))
    # A nested snapshot can discover its parent's Git history even when Git
    # ignores every byte of the snapshot. Only the checkout root can attest it.
    current = git_worktrees.canonical(root)
    if found["quality"] != "observed" or found["repository"] != current:
        return {"worktree": current, "head": "", "dirty": None}
    changes, paths = _changes(Path(found["repository"]))
    state: dict[str, object] = {
        "worktree": found["repository"],
        "repository": _repository(root),
        "head": found["head"],
        "branch": found["branch"],
        "dirty": changes is not None,
        "changes": changes,
    }
    if paths:
        # Each changed file's blob, so a chain can tell whether its content is still that.
        state["paths"] = paths
    return state


def _version(command: Sequence[str], env: Mapping[str, str] | None = None) -> str | None:
    try:
        found = processes.run_text(list(command), env=env)
    except OSError:
        return None
    return (found.stdout.strip() or None) if found.returncode == 0 else None


def node_versions(env: Mapping[str, str] | None = None) -> dict[str, str | None]:
    return {
        "node": _version(["node", "--version"], env),
        "npm": _version([release.NPM, "--version"], env),
    }


def tool_versions(interpreter: release.Interpreter, *, npm: bool) -> dict[str, str | None]:
    """The Python tools `gates` starts, as installed, and node and npm when an npm step runs.

    A tool with an environment of its own is read there, where `gates` runs it.
    """

    versions: dict[str, str | None] = {"python": platform.python_version()}
    for name, tool in release.TOOLS.items():
        source = (
            interpreter
            if tool.environment is None
            else release.environment_interpreter(tool.environment.directory)
        )
        versions[name] = source.version_of(tool.distribution)
    if npm:
        versions.update(node_versions())
    return versions


def placement_warning(root: Path, out: Path) -> str | None:
    """Why a record written into `out` cannot match `root`, or None when it can."""

    if not out.is_relative_to(root):
        return None
    ignored = git_worktrees.git_text(str(root), "check-ignore", "-q", str(out))
    if ignored.returncode == 0:
        return None
    return (
        f"warning: {out} is inside {root} and not ignored, so this run changes the tree"
        f" its {NAME} describes and no check of that record can accept it"
    )


def begin(
    root: Path,
    tools: Mapping[str, str | None],
    tree: Mapping[str, object] | None = None,
    started: str | None = None,
) -> dict[str, object]:
    """What a record says before its first step: when, where and with what.

    `tree` is `root`'s state as `tree_state` read it, and `started` the time its first
    step started, as `now` gave it, when the caller has them already.
    """

    return {
        "format": FORMAT,
        "started": started or now(),
        "tree": dict(tree) if tree is not None else tree_state(root),
        "tools": dict(tools),
    }


def now(timespec: str = "seconds") -> str:
    """The time a record says, local and to the second."""

    return datetime.now().astimezone().isoformat(timespec=timespec)


def tests_run(name: str, log: Path) -> int | None:
    """How many tests the step `name` ran, by its log, or None when it does not say."""

    found = TEST_COUNTS[name].findall(log.read_bytes())
    return int(found[-1]) if found else None


def tests_said(log: Path) -> int | None:
    """How many tests a command no gate step names ran, by the first runner its log speaks as."""

    return next(
        (found for name in TEST_COUNTS if (found := tests_run(name, log)) is not None), None
    )


def step(
    name: str, argv: Sequence[str], cwd: Path, log: Path, code: int | None
) -> dict[str, object]:
    """One step as the record keeps it; `code` is None for a step that was refused."""

    entry: dict[str, object] = {
        "name": name,
        "argv": list(argv),
        "cwd": str(cwd),
        "log": log.name,
        "exit": code,
    }
    if name in TEST_COUNTS:
        entry["tests"] = None if code is None else tests_run(name, log)
    if code is not None and (gate := admissions(log)):
        entry["admitted"] = gate
    return entry


def write(
    out: Path,
    record: Mapping[str, object],
    steps: Sequence[Mapping[str, object]],
    result: int,
    changed: list[str] | None = None,
) -> Path:
    """Write the record. `changed` says how the tree of the last step differs from the start,
    when the caller looked; the worktree the record names may be another and gone by now."""

    path = out / NAME
    finished = {
        **record,
        "finished": now(),
        "steps": list(steps),
        "result": result,
    }
    tree = record.get("tree")
    if isinstance(tree, Mapping) and tree.get("head"):
        # A step that rewrites tracked files, as `web-build` does `web/dist`, leaves a tree
        # no check accepts this record for, and this is what then says why. The steps
        # before it, which `TREE_CHANGED` marks none of, ran on the tree the record names.
        if changed is None:
            changed = differences(tree, tree_state(Path(str(tree["worktree"]))))
        finished["changed_by_run"] = changed
    path.write_text(json.dumps(finished, indent=2) + "\n", encoding="utf-8", newline="\n")
    return path


#: The key of a step by whose end the tree was no longer the one its record names, with how
#: it differed. What the step read may be of either, so neither its pass nor its failure is
#: evidence: `check` takes it as one that never ran, which a later run of it has to answer.
TREE_CHANGED = "tree_changed"


def unsettled(record: Mapping[str, object]) -> bool:
    """Whether a run changed the tree and its record does not say by which step.

    So does a record made before that was kept, and nothing in it can be told apart.
    """

    steps = record.get("steps")
    return bool(record.get("changed_by_run")) and not any(
        isinstance(entry, Mapping) and entry.get(TREE_CHANGED)
        for entry in (steps if isinstance(steps, list) else ())
    )


def settled(steps: Sequence[Mapping[str, object]]) -> list[Mapping[str, object]]:
    """The steps as evidence: one that ran while the tree changed has no exit code."""

    return [{**entry, "exit": None} if entry.get(TREE_CHANGED) else entry for entry in steps]


def differences(recorded: Mapping[str, object], current: Mapping[str, object]) -> list[str]:
    """How the tree a record was made in differs from `current`, one reason a line."""

    if not current["head"]:
        return [f"{current['worktree']} is not a Git working tree"]
    found = []
    if recorded.get("worktree") != current["worktree"]:
        found.append(f"it was made in {recorded.get('worktree')}, not in {current['worktree']}")
    if recorded.get("head") != current["head"]:
        found.append(
            f"it was made at commit {recorded.get('head')}, and this tree is at {current['head']}"
        )
    if recorded.get("dirty") != current["dirty"]:
        made = "with uncommitted changes" if recorded.get("dirty") else "in a clean tree"
        now = "has uncommitted changes" if current["dirty"] else "has none"
        found.append(f"it was made {made}, and this tree {now}")
    elif recorded.get("changes") != current.get("changes"):
        found.append("it was made on other uncommitted changes than this tree has")
    return found


def same_commit(recorded: Mapping[str, object], current: Mapping[str, object]) -> bool:
    """Whether both are clean at one commit of one repository, in whichever working copy.

    A record that does not name its repository is not known to be of this one.
    """

    return bool(
        recorded.get("head")
        and recorded.get("head") == current["head"]
        and recorded.get("dirty") is False
        and current["dirty"] is False
        and recorded.get("repository")
        and recorded["repository"] == current.get("repository")
    )


#: What `check` exits with: the record is of this tree and its run passed, it is of this
#: tree and its run failed, or it is not a record of this tree as it is now. 2 is left to
#: argparse, which exits with it on a command line it cannot read.
PASSED, FAILED, REFUSED = 0, 1, 3
RUN_HELP = f"""Run COMMAND as a step of the record in DIR and exit with its exit code.

The step joins the record in DIR while this checkout is as that record says, or is
another clean copy of its commit, as each snapshot is, and
a new record replaces it otherwise, so the checks one state of the tree needs,
run one after another or at the same time, make one record.

From the checkout root, python windows/release.py check records its stages
separately. Use --name to keep a single step instead. In a chain, refresh
scope and prices on the current tree. A Python test edit may also require
npm run lint:dup in web, without repeating Vitest.

A tree with uncommitted changes, untracked files among them, is refused before
the command starts, naming the files, with exit code {REFUSED}: its record would
hold only while the tree has those same changes. --allow-dirty runs it all the
same. --snapshot runs the command in a disposable worktree of HEAD, so you can go on
editing and committing here while it runs; it takes some eight seconds more, and a file
of the ignored tmp/ that the command reads is then named by its whole path. A web build that would change the tracked web/dist is refused with that
code too, --allow-dirty or not. A worktree that breaks a rule of parallel work, a copy of npm modules where
a link to the main checkout's was due or a commit that carries web/dist under a
subject not starting build(web), is refused before the command starts with exit
code {DEFECT_EXIT}, each defect named with its fix, --allow-dirty or not.
A command its runner refused before any test started (the browser runner's
exit 2, the heavy-process gate's 75 with no room, each with the line it says
then) is not recorded, so its corrected run joins the record in its place.
An interrupted wait is also left out only when the log ends with the gate still
waiting and contains no output besides the runner preamble and that wait.

A report cites DIR/record.json:

  python tests/run_record.py run --out tmp/rec -- python -m unittest tests.test_x
  python tests/run_record.py run --out tmp/rec --cwd web -- npm run lint
  python tests/run_record.py check tmp/rec/record.json"""
CHECK_CODES = f"""exit codes:
  {PASSED}  accepted, and the run it records passed
  {FAILED}  accepted, and the run it records failed; the failed steps are named
  {REFUSED}  refused: not a readable record of this format, not of this tree as it is now,
      or with no step of a name --require gives, or of a worktree that breaks a rule
      of parallel work, each defect named; of a chain, also a record at a commit
      this repository does not hold, or a step a change since its record touched that no
      record has untouched, or incomplete evidence for --handoff BASE"""
#: The first line of a `--specs-out` file that asks for no spec, and the one that asks for the
#: whole suite; any other file names specs. The browser runner skips a line starting with `#`.
SPECS_NONE = "# none"
SPECS_ALL = "# all"
SPECS_HELP = f"""--specs-out FILE, what of the browser suite the records need run again, by its first line:
  {SPECS_NONE}  nothing: each browser run of the records counts as it is
  a spec  the specs a change reaches that no record ran untouched, one a line,
          for npm run test:browser:allowed -- --specs=FILE
  {SPECS_ALL}   the whole suite: a change touched a run of it as a whole (an app input such as
          web/src, the Playwright configuration, a helper every spec loads), or no record
          holds a browser run
  no file  a refusal before the records were judged step by step, as said on stdout"""


def read(path: Path) -> tuple[dict | None, str]:
    """The record at `path` when it is a readable record of this format, or None and why not."""

    try:
        record = json.loads(path.read_text(encoding="utf-8"))
        record["tree"], record["steps"], record["result"]
    except (OSError, ValueError, KeyError, TypeError) as error:
        return None, f"{path} is not a readable run record: {error}"
    if record.get("format") != FORMAT:
        return None, (
            f"{path} is a run record of format {record.get('format')},"
            f" and this check compares a tree as format {FORMAT} records it"
        )
    return record, ""


def worktree_of(record: Mapping[str, object], entry: Mapping[str, object]) -> str:
    """The worktree a step ran in: the record's, or its own when it joined from another copy."""

    tree = record.get("tree")
    recorded = tree.get("worktree", "") if isinstance(tree, Mapping) else ""
    return str(entry.get("worktree") or recorded)


def _describing(
    path: Path, tree: Path, state: Mapping[str, object] | None = None, *, copies: bool = False
) -> tuple[dict | None, str]:
    """The record at `path` when it describes `tree` as it is now, or None and why it does not.

    `state` is `tree` as `tree_state` read it, when that is the state to compare with. With
    `copies` a record of another clean copy of the commit, such as a snapshot, describes it too.
    """

    record, why = read(path)
    if record is None:
        return None, why
    current = tree_state(tree) if state is None else state
    found = differences(record["tree"], current)
    if found and not (copies and same_commit(record["tree"], current)):
        changed = record.get("changed_by_run")
        left = (
            f"; the run it records changed the tree itself: {'; '.join(changed)}" if changed else ""
        )
        return None, f"{path} does not describe {tree} as it is now: " + "; ".join(found) + left
    return record, ""


def check_records(
    paths: Sequence[Path],
    tree: Path,
    required: Collection[str] = (),
    specs_out: Path | None = None,
    handoff: str | None = None,
) -> tuple[int, str]:
    """`check` of one record, or of a chain of several, which `tests/record_chain.py` judges.

    A build that would change the tracked `web/dist` is refused with `REFUSED` before it
    starts, as `stale_bundle` says, so the steps already in the record keep counting.

    A worktree `tests/worktree.py`'s `defects` names is refused whatever its records
    say, naming each defect: a record of it attests a tree its integrator cannot take.
    With `specs_out`, what of the browser suite the records need run again is written
    there, as `SPECS_HELP` says, for one record what the chain of it alone says.
    """

    # Imported here, not at the top, for the reason `tests/isolated.py` gives `_refusal`.
    from tests import worktree

    if specs_out is not None:
        specs_out.unlink(missing_ok=True)
    if found := worktree.defects(tree):
        return REFUSED, "refused: " + "; ".join(found)
    single = len(paths) == 1 and handoff is None
    if single:
        path = paths[0] / NAME if paths[0].is_dir() else paths[0]
        record, _why = read(path)
        current = tree_state(tree)
        # Of another copy of this commit, only the chain says which steps speak for it.
        single = record is None or not (
            same_commit(record["tree"], current)
            if differences(record["tree"], current)
            else any(entry.get(TREE_CHANGED) or "worktree" in entry for entry in record["steps"])
        )
    if single and specs_out is None:
        return check(paths[0], tree, required)
    # Imported here: the chain reads the import graph, which a single record never needs.
    from tests import record_chain

    code, said, rerun = record_chain.check(paths, tree, list(required), handoff)
    if single:
        code, said = check(paths[0], tree, required)
    if specs_out is not None and rerun is not None:
        write_specs(specs_out, whole=rerun.whole, specs=rerun.specs)
    return code, said


def write_specs(path: Path, *, whole: bool, specs: Collection[str]) -> None:
    """Write at `path` the whole suite, the specs named, or, with none, nothing, as `SPECS_HELP`
    says, in bytes, so that the file is the same on every system."""

    lines = [SPECS_ALL] if whole else sorted(specs) or [SPECS_NONE]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes("".join(f"{line}\n" for line in lines).encode("utf-8"))


def failed_specs(path: Path, name: str, tree: Path, out: Path | None = None) -> int:
    """Print a list that the browser runner can read with `--specs` for one failed step."""

    from tests import record_chain

    if path.is_dir():
        path /= NAME
    record, why = _describing(path, tree, copies=True)
    if record is not None:
        specs, why = record_chain.failed_browser_specs(path, record, name)
        if specs:
            if out is None:
                _say("\n".join(sorted(specs)))
            else:
                write_specs(out, whole=False, specs=specs)
            return PASSED
    sys.stderr.write(f"refused: {why}\n")
    return REFUSED


def check(path: Path, tree: Path, required: Collection[str] = ()) -> tuple[int, str]:
    """Whether the record at `path` was made in `tree` as it is now and passed, and what to say.

    `path` is the record or the directory `run --out` wrote it in: given the directory, opening
    it as the record answered Windows' «Permission denied» instead of reading the record there.
    A record with no step of a name in `required` is refused: it attests nothing about that
    check. A step is matched by its exact name, which the first run of a command takes.
    A mistyped command its worker withdrew is named and answers for nothing. A browser failure
    with a confirmed repeat is listed as unstable and keeps its exit code.
    Any other failed step is judged as a chain of this one record: a later pass of the same
    step on the same program answers for it, and the verdict still names the failure.
    """

    if path.is_dir():
        path = path / NAME
    record, why = _describing(path, tree)
    if record is None:
        return REFUSED, f"refused: {why}"
    recorded, steps = record["tree"], record["steps"]
    if any("npm_runtime" in entry for entry in steps):
        current = node_versions()
        if any("npm_runtime" in entry and entry["npm_runtime"] != current for entry in steps):
            return REFUSED, f"refused: {path} was made with another node or npm version"
    repeats: dict[int, str] = {}
    if record["result"] != 0 and len(steps) > 1:
        from tests import record_chain

        repeats = record_chain.single_record_browser_repeats(path, record)
    # Imported here for the same reason as the chain below: only a marked step needs its log.
    from tests import failed_step

    aside = {
        id(entry): because
        for entry in steps
        if "withdrawn" in entry and (because := failed_step.withdrawn(entry, path.parent / "logs"))
    }
    ran = ", ".join(
        f"{entry['name']} exit={entry['exit']}"
        + (f" tests={entry['tests']}" if "tests" in entry else "")
        + (f" ({repeats[id(entry)]})" if id(entry) in repeats else "")
        + (f" (withdrawn: {aside[id(entry)]})" if id(entry) in aside else "")
        for entry in steps
    )
    names = {entry["name"] for entry in steps if id(entry) not in aside}
    missing = [name for name in dict.fromkeys(required) if name not in names]
    if missing:
        return REFUSED, (
            f"refused: {path} has no step {', '.join(missing)}, which this check requires;"
            f" ran: {ran}"
        )
    said = f"accepted: {path} was made in {recorded['worktree']} at {recorded['head']}"
    failed = [
        entry["name"] + (" (required)" if entry["name"] in required else "")
        for entry in steps
        if entry["exit"] != 0 and id(entry) not in repeats and id(entry) not in aside
    ]
    if failed and len(steps) > 1:
        from tests import record_chain

        code, judged, _rerun = record_chain.check([path], tree, list(required))
        if code == PASSED:
            return code, judged
    if record["result"] == 0 or (names and not failed):
        return PASSED, f"{said}; passed: {ran}"
    failed = failed or ["no step ran"]
    return FAILED, f"{said}; failed: {', '.join(failed)}; ran: {ran}"


def _at(program: str, cwd: Path) -> str:
    """The file a relative path of a program means: from `cwd`, or else from where `run` started.

    The system would choose by itself, Windows the launcher's directory and POSIX the child's, so
    the child and its record get the whole path. `program` comes back as it is when neither has it.
    """

    if not os.path.dirname(program) or os.path.isabs(program):
        return program
    for start in (cwd, Path.cwd()):
        if found := shutil.which(start / program):
            return os.path.abspath(found)
    return program


def _found(program: str, search: str | None) -> bool:
    return bool(shutil.which(program, path=search) or shutil.which(program))


def _resolved(command: Sequence[str], cwd: Path) -> list[str]:
    """`command` with its program found, as `gates` finds it: `python` is this interpreter."""

    from tests import step_command

    inside = step_command.unwrapped(command)
    if inside.skipped and not inside.unread:
        # The gate would look `python` up on its own PATH, and a record could not say what it found.
        wrapper = command[: inside.skipped]
        program, *arguments = inside.argv
        if program == "python":
            program = sys.executable
        return [*_resolved(wrapper, cwd), _at(program, cwd), *arguments]
    program, *arguments = command
    if program == "python":
        return [sys.executable, *arguments]
    # On Windows `npm` is `npm.cmd`, which a process can start only by its whole name.
    located = _at(program, cwd)
    return [shutil.which(located) or located, *arguments]


#: How long a step's name may be: it names the step's log, inside a path Windows limits.
STEP_NAME_LENGTH = 60


def _step_name(words: str, taken: Collection[str]) -> str:
    """A name for a step and its log, from `words`, that no step of the record has yet.

    Words too long for a name end in a digest of them all. A name this gave comes back as it
    is, so it can be given as `--name` again.
    """

    whole = re.sub(r"[^A-Za-z0-9._-]+", "-", words).strip("-.") or "command"
    name = whole
    if len(whole) > STEP_NAME_LENGTH:
        # Two commands may differ only past the cut, as two `vitest related` over other files do.
        digest = hashlib.sha256(words.encode("utf-8", "surrogateescape")).hexdigest()[:8]
        name = f"{whole[: STEP_NAME_LENGTH - len(digest) - 1].rstrip('-.')}-{digest}"
    count = 1
    found = name
    while found in taken:
        count += 1
        found = f"{name}-{count}"
    return found


def _verify_copy(root: Path, package: Path, *, installs: bool) -> None:
    """Only credit a disposable package directory for the checkout it still matches."""

    from tests import isolated

    copy = package.parent
    if (
        copy.resolve().is_relative_to(root.resolve())
        or package.name not in release.NPM_PACKAGES
        or package.resolve() != copy.resolve() / package.name
    ):
        raise ValueError(f"not an isolated package: {package}")
    expected = set(release.check_sources(root))
    for path in expected:
        actual = copy / path
        if actual.is_symlink() or actual.read_bytes() != (root / path).read_bytes():
            raise ValueError(f"npm copy differs from checkout: {path}")
    for directory, subdirs, files in copy.walk():
        subdirs[:] = [
            name for name in subdirs if name not in {"node_modules", ".cache", "__pycache__"}
        ]
        for name in subdirs:
            child = directory / name
            if child.is_symlink() or child.is_junction():
                raise ValueError(f"linked directory in npm copy: {child}")
        for name in files:
            path = (directory / name).relative_to(copy)
            if path not in expected and not name.endswith(".tsbuildinfo"):
                raise ValueError(f"unexpected file in npm copy: {path}")
    if not installs and (problem := isolated.modules_refusal(package)):
        raise ValueError(problem)


def _recorded_check(
    root: Path,
    tree: Mapping[str, object],
    environment: Mapping[str, str],
    running: Path,
    pending: list[dict[str, object]],
    status: RunStatus | None,
) -> int:
    from tests import isolated, unit_environment

    def execute(name: str, argv: tuple[str, ...], cwd: Path, env: dict[str, str]) -> int:
        log = running.with_name(f"{running.stem}.{name}.log")
        if status is not None:
            status.log = log
            status.write()
        logical = cwd
        runtime = None
        if argv[0] == release.NPM:
            _verify_copy(root, cwd, installs=argv[1:] == ("ci",))
            runtime = node_versions(env)
            if not all(runtime.values()):
                raise ValueError("could not verify node and npm versions in the check environment")
            logical = root / cwd.name
        started = now("microseconds")
        with unit_environment.observe(argv, cwd, env) as evidence:
            runs = isolated.run_scan if name == "semgrep" else isolated._run_step
            code = runs(isolated.Run(name, list(argv), cwd), log, env)
        # The unique destination of a temporary diagnostic is not a scan input.
        inputs = argv[:-2] if name == "semgrep" and argv[-2] == "--json-output" else argv
        entry = step(name, inputs, logical, log, code)
        entry.update(evidence, started=started, finished=now("microseconds"), release_stage=name)
        if changed := differences(tree, tree_state(root)):
            entry[TREE_CHANGED] = changed
        if logical != cwd:
            entry["executed_cwd"] = str(cwd)
            entry["npm_runtime"] = runtime
        pending.append(entry)
        return code

    with running.open("w", encoding="utf-8") as summary, contextlib.redirect_stdout(summary):
        try:
            release.check(execute=execute, environment=environment)
        except subprocess.CalledProcessError as error:
            if pending and pending[-1]["exit"] == error.returncode:
                return error.returncode
            summary.write(f"{error}\n")
            return 1
        except (OSError, ValueError, RuntimeError) as error:
            summary.write(f"{error}\n")
            return 1
    return 0


def run(
    out: Path,
    command: Sequence[str],
    *,
    cwd: Path,
    name: str | None,
    environment: Mapping[str, str],
    root: Path = ROOT,
    allow_dirty: bool = False,
    status: RunStatus | None = None,
) -> int:
    """Run `command` in `cwd` as `gates` runs a step, record it in `out`, and return its exit code.

    A tree with uncommitted changes, untracked files among them, is refused before the
    command starts, with `REFUSED` and the files named, unless `allow_dirty`: `check`
    accepts a record of such a tree only while the tree has those same changes, so a
    long run there ends in a record its clean tree refuses.

    The step joins the record in `out` when the command ends, if that record says
    `root` as it was when the command started; otherwise a new record replaces it,
    and this says why. The record is read again and written under `out`'s lock once
    the command has ended, so runs into one `out` at the same time each add their
    step. Each command writes its log under a name of its own while it runs, and the
    log takes the step's name only then. The command gets `environment` as it is, with
    `RECORD_VARIABLE` naming `out`: no throwaway profile and no lock, so a targeted
    test run stays a targeted run, and a failed one says which heavy runs were going.
    `REFUSED` is the exit code when the lock stays held for `LOCK_WAIT_SECONDS` and the
    step is not recorded.

    A step its runner refused before any test started, as `REFUSED_BEFORE_START`
    declares, ran nothing and is not recorded: the record stays as it was, so the
    corrected run of the same command joins it as the first one would have, and no
    other step runs again for it. Its log keeps the name it ran under.

    A worktree `tests/worktree.py`'s `defects` names is refused before the command
    starts, each defect on a line of `DEFECT_REFUSAL`'s, with that refusal's code,
    `allow_dirty` or not: those are no uncommitted changes.
    """

    # Imported here, not at the top, for the reason `tests/isolated.py` gives `_refusal`.
    from tests import heavy_gate, isolated, record_chain, step_command, unit_environment, worktree

    warning = placement_warning(root, out)
    if warning is not None:
        _say(warning)
    if found := worktree.defects(root):
        for defect in found:
            _say(f"{DEFECT_REFUSAL} {defect}")
        return DEFECT_EXIT
    tree = tree_state(root)
    if not allow_dirty and (found := unrecordable(tree)):
        _say(f"refused before the first step: {'; '.join(found)}")
        return REFUSED
    inner = step_command.unwrapped(command).argv
    if (stale := stale_bundle(root, inner, cwd)) is not None:
        _say(f"refused before the first step: {stale}")
        return REFUSED
    # A wrapper of the gate is no part of the name: `heavy-gate quiet -- typos` is the step `typos`.
    words = name or " ".join([Path(inner[0]).stem, *inner[1:]])
    logs = out / isolated.LOGS
    logs.mkdir(parents=True, exist_ok=True)
    lists = named_lists(command, cwd)  # as the step reads them, before it can change them
    # A step's name never starts with a dot, so no step's log has this name.
    running = logs / f".{_step_name(words, ())}.{os.getpid()}.log"
    if status is not None:
        status.log = running
        status.write()
    argv = _resolved(command, cwd)
    started_as = step_command.unwrapped(argv).argv[0]
    if os.path.dirname(started_as) and not os.path.isabs(started_as):
        _say(
            f"refused before the first step: there is no program {started_as} from {cwd},"
            f" where the command runs, or from {Path.cwd()}"
        )
        return REFUSED
    if (unread := record_chain.unread({"argv": argv, "cwd": str(cwd)}, str(root))) is not None:
        _say(
            f"note: {unread}, so its result will count only for this exact tree, and for no"
            " test module or check --handoff asks for"
        )
    # A step that never starts tells nothing of the tree, and a record would keep it failed.
    search = next((value for key, value in environment.items() if key.upper() == "PATH"), None)
    if (
        missing := next((p for p in (argv[0], started_as) if not _found(p, search)), None)
    ) is not None:
        _say(f"refused before the first step: there is no program {missing} on PATH")
        return REFUSED
    started = now("microseconds")
    given = {**environment, RECORD_VARIABLE: str(out)}
    pending: list[dict[str, object]] = []
    evidence: dict[str, object] = {}
    if (
        name is None
        and cwd == root == release.ROOT
        and len(argv) == 3
        and argv[0] == sys.executable
        and argv[2] == "check"
        and (cwd / argv[1]).resolve() == root / "windows/release.py"
    ):
        code = _recorded_check(root, tree, given, running, pending, status)
    else:
        with unit_environment.observe(argv, cwd, given) as evidence:
            code = isolated._run_step(isolated.Run(words, argv, cwd), running, given)
    if pending and pending[-1]["exit"] == code:
        running.unlink()
    else:
        entry = step(words, argv, cwd, running, code)
        entry.update(evidence, started=started, finished=now("microseconds"))
        if lists:
            entry["lists"] = dict(lists)
        pending.append(entry)
    last = logs / str(pending[-1]["log"])
    refusal = refused_before_start(code, last.read_bytes())
    if refusal is not None:
        _say(
            f"not recorded: exit={code}, the runner refused before any test ran: {refusal};"
            f" the log is {last}"
        )
        pending.pop()
        if not pending:
            return code
    try:
        with _locked(out / LOCK):
            label, written = _add_steps(out, root, tree, started, pending)
    except LockTimeoutError as error:
        _say(f"not recorded: {error}; the log is {last}")
        return REFUSED
    log = logs / f"{label}.log"
    if refusal is not None:
        _say(f"completed stages recorded in {written}")
        return code
    if status is not None:
        status.log = log
        status.record = written
        status.step = label
        status.tree = tree
    _say(f"{label:<14} exit={code}  {isolated._tail(log)}")
    note = heavy_gate.load_note() if code != 0 else None
    if note is not None:
        _say(note)
    _say(f"record: {written}")
    return code


#: The script of `web/` that says whether a build would change the tracked `web/dist`, and
#: the code it says so with.
TRACKED_BUNDLE = "tests/browser/trackedBundle.ts"
_BUNDLE_DIFFERS = 3
_WEB_BUILDS = {"web": ("run", "build"), ".": ("--prefix", "web", "run", "build")}


def stale_bundle(root: Path, command: Sequence[str], cwd: Path) -> str | None:
    """Why the build `command` would void its record, None for a build that would not and any other command.

    `npm run build` writes the tracked `web/dist`. Where that is not the build of the sources
    as they are, in this checkout, the step changes the tree its record describes, and with it
    every step already in the record counts for nothing. A tree whose sources do not build is
    let through: the step fails without writing the bundle, and that belongs in the record.
    """

    builds = any(
        cwd == (root / directory).resolve() and tuple(command[1:]) == words
        for directory, words in _WEB_BUILDS.items()
    )
    if not builds or Path(command[0]).stem.lower() != "npm":
        return None
    asked = processes.run_text(["node", TRACKED_BUNDLE], cwd=str(root / "web"))
    if asked.returncode != _BUNDLE_DIFFERS:
        return None
    return (
        f"this build would change the tracked bundle, {asked.stdout.strip().splitlines()[-1]},"
        " and a record whose run changed the tree counts for nothing: build outside the record,"
        " commit web/dist under a build(web) subject, then record the checks of that commit"
    )


def unrecordable(tree: Mapping[str, object]) -> list[str]:
    """Why `check` refuses a record made on `tree` once that tree is clean at its commit, one reason a line.

    The comparison is `check`'s own, `differences`, of `tree` with the same tree with
    no uncommitted changes, and `tree_state` is what says which files differ, so an
    untracked file counts here exactly as it counts there.
    """

    found = differences(tree, {**tree, "dirty": False, "changes": None})
    paths = tree.get("paths")
    if found and isinstance(paths, Mapping) and paths:
        found.append(
            f"the files that differ from {tree.get('head')}: {', '.join(sorted(paths))};"
            " commit or remove them, or give --allow-dirty to record a run on them"
        )
    return found


#: The file in a result directory that `run` holds while it reads and writes the record there.
LOCK = "record.lock"
#: How long `run` waits for another run's hold on that lock: a read, a merge and a write.
#: The lock is the operating system's, so a run that died holding it holds it no longer.
LOCK_WAIT_SECONDS = 60.0


class LockTimeoutError(RuntimeError):
    """Another live process held a result directory's lock for longer than `run` waits."""


@contextlib.contextmanager
def _locked(path: Path) -> Iterator[None]:
    """Hold the lock on `path` while the block runs, waiting `LOCK_WAIT_SECONDS` for it."""

    deadline = time.monotonic() + LOCK_WAIT_SECONDS
    with path.open("a+b") as handle:
        while not store_lock.try_lock(handle):
            if time.monotonic() >= deadline:
                raise LockTimeoutError(f"{path} stayed locked for {LOCK_WAIT_SECONDS:g} s")
            time.sleep(0.05)
        try:
            yield
        finally:
            store_lock.unlock(handle)


def _add_steps(
    out: Path,
    root: Path,
    tree: Mapping[str, object],
    started: str,
    pending: Sequence[dict[str, object]],
) -> tuple[str, Path]:
    """Append the completed steps together and return the final step's name and the record path.

    Called under `out`'s lock, so the record read here is the one written here. A new
    record starts when the step did, `started`, not when the step ended.
    """

    path = out / NAME
    record, why = _describing(path, root, tree, copies=True)
    steps: list[Mapping[str, object]] = []
    if (changed := differences(tree, tree_state(root))) and pending:
        # A stage before the last had its own look at the tree as it ended.
        pending[-1].setdefault(TREE_CHANGED, changed)
    if record is None:
        if path.is_file():
            _say(f"a new record replaces {why}")
        tools = tool_versions(release.running_interpreter(), npm=True)
        record = begin(root, tools, tree, started)
    else:
        steps = list(record["steps"])
        if record["tree"]["worktree"] != tree["worktree"]:
            for entry in pending:
                entry["worktree"] = tree["worktree"]
    for entry in pending:
        label = _step_name(str(entry["name"]), {str(old["name"]) for old in steps})
        running = out / "logs" / str(entry["log"])
        log = running.with_name(f"{label}.log")
        os.replace(running, log)
        entry.update(name=label, log=log.name)
        if "tests" not in entry and (counted := tests_said(log)) is not None:
            entry["tests"] = counted
        steps.append(entry)
    if TREE_CHANGED in pending[-1]:
        _say(
            f"the tree changed while {label} ran, so its result may belong to either and counts"
            f" for neither: {'; '.join(changed) or 'it is as it was again'}. Run it again, with"
            " --snapshot to go on working here meanwhile"
        )
    result = 0 if all(entry["exit"] == 0 for entry in settled(steps)) else 1
    return label, write(out, record, steps, result, changed)


def spec_arguments(argv: Sequence[str], option: str = "--specs") -> Iterator[tuple[int, int, str]]:
    """The argument range and path for either spelling the browser runner accepts, or for
    those of `test:unit:files` when `option` is `--files`."""

    for index, word in enumerate(argv):
        if word.startswith(f"{option}="):
            yield index, index + 1, word.removeprefix(f"{option}=")
        elif word == option:
            yield index, index + 2, argv[index + 1] if index + 1 < len(argv) else ""


def named_lists(argv: Sequence[str], cwd: Path) -> dict[str, list[str] | None]:
    """The lines of each list file named by --specs, or by --files of `test:unit:files`, None
    for one it cannot read.

    The file is the run's selection and lives outside the tree, so the record keeps
    what it said: two runs of the same words over other lists are not the same step.
    """

    found: dict[str, list[str] | None] = {}
    options = ("--specs", "--files") if "test:unit:files" in argv else ("--specs",)
    for _, _, name in (given for option in options for given in spec_arguments(argv, option)):
        try:
            text = (cwd / name).read_text(encoding="utf-8")
        except OSError, ValueError:
            found[name] = None
            continue
        found[name] = sorted({line.strip() for line in text.splitlines() if line.strip()})
    return found


def _say(line: str) -> None:
    sys.stdout.write(f"{line}\n")
    sys.stdout.flush()


def _watch_key(value: str) -> str:
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", value):
        raise argparse.ArgumentTypeError("use 1 to 64 letters, digits, underscores or hyphens")
    return value


def _waited(value: str) -> int:
    if not value.isascii() or not value.isdecimal() or len(value) > 4:
        raise argparse.ArgumentTypeError("use the whole number of seconds from the previous wait")
    return int(value)


def main(argv: Sequence[str] | None = None) -> int:
    # Read before anything imports the `tests` package, which changes it for the suite.
    # A step writes to a log, so the client's own colour switches are not for it.
    environment = {
        name: value
        for name, value in os.environ.items()
        if name.upper() not in release.CLIENT_VARIABLES
    }
    parser = argparse.ArgumentParser(
        description="Run a check under a record, or check a record against a tree."
    )
    commands = parser.add_subparsers(dest="command", required=True)
    running = commands.add_parser(
        "run",
        help="run COMMAND and add it to the record in DIR, or start one there",
        description=RUN_HELP,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    running.add_argument("--out", type=Path, required=True, help="where the record and logs go")
    running.add_argument("--name", help="the step's name in the record; by default its words")
    running.add_argument("--watch", type=_watch_key, metavar="KEY", help="enable wait for this run")
    running.add_argument(
        "--cwd",
        type=Path,
        default=Path.cwd(),
        help="where COMMAND runs and a relative path of its program starts; by default here",
    )
    place = running.add_mutually_exclusive_group()
    place.add_argument(
        "--snapshot",
        action="store_true",
        help="run in a disposable worktree of HEAD, so edits and commits here cannot spoil the run",
    )
    place.add_argument(
        "--allow-dirty",
        action="store_true",
        help="run in a tree with uncommitted changes, whose record holds only for those changes",
    )
    running.add_argument("argv", nargs=argparse.REMAINDER, metavar="-- COMMAND ...")
    retrying = commands.add_parser(
        "failed-specs",
        help="print the known failed browser specs of a recorded step, one per line",
        epilog=(
            "With --out FILE, write a list for test:browser:allowed --specs=FILE. "
            "Keep the original selection flags and use --workers=1 for a single-worker repeat."
        ),
    )
    retrying.add_argument("record", type=Path, help=f"{NAME} or its result directory")
    retrying.add_argument("step", help="the exact recorded step name")
    retrying.add_argument(
        "--tree", type=Path, default=ROOT, help="the worktree the record describes"
    )
    retrying.add_argument(
        "--out", type=Path, help="write the list to a UTF-8 file instead of stdout"
    )
    basing = commands.add_parser(
        "on-base",
        help="run what failed in a step on the base commit and keep both outcomes",
        epilog=(
            "Exit 0: it fails there with the same words, so check --handoff BASE names the step "
            "and passes; 1: it does not, and the step stands; 3: refused, the record unchanged. "
            "The worktree it makes under tmp/worktrees/ is removed at the end."
        ),
    )
    basing.add_argument("record", type=Path, help=f"{NAME} or its result directory")
    basing.add_argument("step", help="the exact recorded step name")
    basing.add_argument("--base", required=True, help="the commit the task started from")
    withdrawing = commands.add_parser(
        "withdraw",
        help="set a mistyped command of a record aside, with the reason",
        epilog=(
            "Only a step whose log shows that nothing was checked: a program, script, module, "
            "option or range that is not there. The step stays in the record and in what check says."
        ),
    )
    withdrawing.add_argument("record", type=Path, help=f"{NAME} or its result directory")
    withdrawing.add_argument("step", help="the exact recorded step name")
    withdrawing.add_argument("--reason", required=True, help="what was meant, kept in the record")
    for marking in (basing, withdrawing):
        marking.add_argument(
            "--tree", type=Path, default=ROOT, help="the worktree the record describes"
        )
    waiting = commands.add_parser(
        "wait",
        help="wait for a run started with --watch and find its record",
        epilog=(
            "Wait up to 170 seconds per call and 30 minutes total. When still running, repeat "
            "with the elapsed seconds it prints. If queued or at the total limit, hand over the "
            "status file it prints. This command neither starts nor stops the check."
        ),
    )
    waiting.add_argument("--out", type=Path, required=True)
    waiting.add_argument("key", type=_watch_key)
    waiting.add_argument("--waited", type=_waited, default=0, metavar="SECONDS")
    comparing = commands.add_parser(
        "cases",
        help="say how the tests and the bundle of two recorded browser runs differ",
        epilog="Exit 0: no difference; 1: each is named; 3: a run whose cases cannot be read.",
    )
    for which in ("old", "new"):
        comparing.add_argument(
            which,
            type=Path,
            help="logs/browser-cases-<run>.json, or the result directory when it holds one",
        )
    checking = commands.add_parser(
        "check",
        help="accept a record made in this tree as it is now",
        epilog=f"{CHECK_CODES}\n\n{SPECS_HELP}",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    checking.add_argument(
        "record",
        type=Path,
        nargs="+",
        help=f"the {NAME}, or the directory `run --out` wrote it in; several make a chain",
    )
    checking.add_argument(
        "--tree", type=Path, default=ROOT, help="the tree; by default this checkout"
    )
    checking.add_argument(
        "--require",
        action="append",
        default=[],
        metavar="NAME",
        help="refuse a record with no step of this name; repeat it for each step required",
    )
    checking.add_argument(
        "--handoff",
        metavar="BASE",
        help="also verify the worker checks for BASE..HEAD in this clean checkout",
    )
    checking.add_argument(
        "--specs-out",
        type=Path,
        metavar="FILE",
        help="also write what of the browser suite the records need run again; see below",
    )
    options = parser.parse_args(argv)
    if options.command == "failed-specs":
        return failed_specs(options.record, options.step, options.tree, options.out)
    if options.command in ("on-base", "withdraw"):
        from tests import failed_step

        path = options.record / NAME if options.record.is_dir() else options.record
        path, tree = path.resolve(), options.tree.resolve()
        if options.command == "withdraw":
            code, said = failed_step.withdraw(path, options.step, options.reason, tree)
        else:
            code, said = failed_step.on_base(path, options.step, options.base, tree, environment)
        _say(said)
        return code
    if options.command == "run":
        command = options.argv[1:] if options.argv[:1] == ["--"] else options.argv
        if not command:
            parser.error("name the command to run after --")
        out = options.out.resolve()
        if options.snapshot:
            from tests import snapshot

            given = ["run"]
            for flag, value in (("--name", options.name), ("--watch", options.watch)):
                given += [flag, value] if value is not None else []
            return snapshot.run(
                ROOT,
                "tests/run_record.py",
                given,
                out,
                environment,
                cwd=options.cwd.resolve(),
                command=command,
            )
        status = None
        if options.watch is not None:
            from tests.run_record_wait import RunStatus

            try:
                status = RunStatus.create(out, options.watch)
            except FileExistsError:
                _say(f"watch key already used in {out}: {options.watch}; choose a new key")
                return REFUSED
        code = run(
            out,
            command,
            cwd=options.cwd.resolve(),
            name=options.name,
            environment=environment,
            allow_dirty=options.allow_dirty,
            status=status,
        )
        if status is not None:
            status.write(code)
        return code
    if options.command == "wait":
        from tests import run_record_wait

        return run_record_wait.wait(options.out.resolve(), options.key, options.waited, _say)
    if options.command == "cases":
        from tests import browser_cases

        return browser_cases.compare(options.old, options.new, _say)
    code, said = check_records(
        options.record, options.tree, options.require, options.specs_out, options.handoff
    )
    _say(said)
    return code


if __name__ == "__main__":
    sys.exit(main())
