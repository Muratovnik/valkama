"""Accept the checks of a tree from a chain of run records, each step where nothing it reads changed.

    python tests/run_record.py check RECORD RECORD ... [--tree DIR] [--require NAME ...]

One record holds the checks of one state of a tree. A commit after it that
changes a document leaves the lint, unit and browser runs of that record as
true as they were, since it changed nothing they read, and running them again is
a cost with no evidence in it. A chain is several records: at least one made in
the tree as it is now, as `check` accepts a single record, and others made at any
commit of the repository, in this worktree or in another. HEAD need not descend from
it: a branch integrated over `main` and, once `main` moved, integrated anew has its first
run on a commit outside the new history, and what the two trees differ in is judged the
same way. Clean at the very commit judged, a record of another worktree is as good
as one of this tree but for the steps below that may read more than the commit. What a step ran on is fixed by the commit and the content of the
uncommitted paths its record names, not by which checkout held them, so a branch's records still
speak for its steps after a merge whose other side changed none of their inputs.

A step of an earlier record counts when no path that differs between the state
it ran on and the tree as it is now is an input of it. A step a path touched
counts only through a record where the same step is untouched, and is refused
otherwise, naming the step and the path. What a step reads, conservatively:

- `typos`, `tests/commit_subjects.py` and the release audit read every file or
  every commit, and so does a step not placed below: they count only from a
  record made in the tree as it is now. The first two, and an audit of the whole
  history under the same policy of the owner, count as well from another clean
  working copy of the same commit, removed since or not (`tests/commit_steps.py`);
- a unittest run (`-m unittest`, `tests/parallel.py`, `tests/affected.py`,
  `coverage run`) reads, test module by test module, what `tests/affected.py`
  reaches; a module a change reaches counts again from a run of it that the
  change does not reach, so a whole suite is carried by targeted reruns. A run of
  `tests/affected.py` that failed before it chose a module, as one on a Python without grimp
  does, tested nothing: a later pass of the same selection, or of the whole suite, answers
  for it, on any interpreter, and the verdict names it. A run
  whose report accounts for each of its failures is judged module by module as well: newer
  passes of every module that failed, and of every one of its modules a change reached, clear
  it, on the same program. The verdict names a module that passed with nothing it reads
  changed. A change in `desktop/`, `windows/` or `.github/`, or of `pyproject.toml`,
  reaches the modules `tests/affected.py` takes for its readers and no other: a test that
  reads a file there without declaring it fails (`tests/placed_reads.py`);
- `coverage report`, and `windows/release.py coverage-margin`, which compares
  the same data with the floor, read every Python file, the Python tools'
  configuration and whatever reaches a test module, but the TypeScript, Vue and CSS of
  `web/` (`WEB_SOURCES`): a Python test checks one as text and runs none of it. A module
  of `WHOLE_TREE`, which looks through every file as text, touches neither of them;
- ruff and vulture read the Python files under the paths they name, all of them
  when they name none, and their configuration, `pyproject.toml` among it; mypy
  and lint-imports follow imports, so they read every Python file and their
  configuration; semgrep reads `server/` and `valkama.py`. A ruff or vulture
  command with a word this does not know reads every Python file;
- an npm, npx or node command run in `web/` reads everything under `web/` but
  `web/dist`, and every file a source there names, by the rule of
  `tests/web_mentions.py`: a comment or a sentence that mentions a file does not
  read it. `npm run check:tokens` reads the files `TOKEN_READS` lists and no
  other. An untouched, passed `npm test`
  in `web/` covers the `npm run NAME` steps its `test` script runs, expanded
  through the scripts those run, so a touched one of them needs no record of its
  own. The other way round, an untouched pass of every script `test` names, which
  is how the gates run them, covers a touched `npm test`. A newer passed `test:unit:files` step can carry a touched selection when
  it names every one of those literal test files and has no filtering options;
- the browser suite (`test:browser`, `playwright`) reads, spec by spec, the spec
  and the modules of `web/tests` it reaches by name (`SpecReach`), and for every
  spec the rest of `web/` but `web/dist` and the modules `BROWSER_ROOTS` do not
  load, with `BROWSER_READS`. The settings of the linters and of Vitest,
  `TOOL_SETTINGS`, are no input of it while nothing it loads names them, nor is a change of
  `web/package.json` that leaves the scripts a browser run starts and everything
  but the scripts as they were. What only the real server reads, `SERVER_READS`,
  is read by the specs of the `server` project alone, which the configuration
  runs on that server when a store is named; a run ran them only when its log
  shows that project ran (a line of it starts `[server]`), and, as with the
  clipboard specs its runner left out, a spec a run did not run is no input of
  it, nor does that run stand for another's run of it. A run of the same words
  over the specs a change reaches carries the suite; a failed run counts once
  each spec its log says did not pass is one a change reached and a newer run
  passed. After a shared input changes, successful batches of the same browser
  command may carry the whole run if every current spec is covered;
- the pin and wrappers of Release Kit in `.github/` are read by the release audit
  alone, and a test module that names it is reached as any module naming a file
  is, so an update of it needs again the audit, those modules and `coverage
  report`, which reads them, and leaves the other steps as true as they were.
  The rest of `.github/`, the workflows the audit reads among it, touches the
  audit, the test modules that read it and, when there are any, `coverage report`;
- an npm, npx or node command run in `desktop/` reads everything under `desktop/`,
  and the files outside it that its tests and its package name, `DESKTOP_READS`:
  three of the tests read their fixtures by a path that climbs out of it, and its
  build and its source run name the icon. `desktop/` is read as well by the steps
  above that read it;
- Git attribute changes reach the paths whose effective attributes changed.
  The heavy gate's command matching rules belong to the admission hook. Its
  execution settings reach the steps that run under the changed kinds.
- every other top-level path is not placed, and is an input of every step.
  `EVERY_STEP` lists those, and a test holds each tracked path to a placed one
  or to that list.

A run is carried as well by one that ran all of it under another command: a
`vitest related` or `test:unit:files` selection by a pass of the whole `test:unit`,
alone or in `npm test`, or of a wider selection of its kind; `mypy`, ruff and
vulture by `python -m` of the same `.venv` and version; ruff over some paths by the same
command that names those and more; a release audit by the same
one with `--owner`. A passed selection of Vitest counts beside newer ones that ran what changed
since: each module by `vitest related` that names it, or a test file by `test:unit:files`.
`test:unit:files -- --related` is `vitest related`, and `--files=FILE` is the names FILE held. A
changed file outside the module graph, such as a fixture, leaves the selection due. A word that
may narrow a run, a project or a test name, or an
environment the record does not tell, leaves two commands two steps, and so does
the worker count of a browser run, since its order may be what a repeat was for.

The same step is the same command in the same directory, whatever wrapper of the
heavy-process gate it ran in (`tests/step_command.py`), by its words after the program, and for the browser runner its words but the list file it read, whose
specs `run` kept: the part of the suite it ran. A unittest run is the one step whose
program counts too: runs on two interpreters are two pieces of evidence, so a
run of the suite on one Python neither sets aside nor carries the touched tests
of a run on another. Different launcher paths through linked .venv directories
count together only with matching evidence from both runs and an unchanged target,
wherever the path itself leads by now.
An earlier record made on uncommitted changes counts with the paths
it names with their content: a path differs since when its content now is not
the one the run read. One that names none, as a record made before this check
does, cannot be placed and is refused, and so is one whose run changed the tree without the
record saying by which step. Where it says, the steps before that one count and it does not. The order the records are given in does not
matter. A failure needs a later successful attempt. Appending a different step
to a record does not make its earlier attempt a retry.

Besides its verdict, a judged chain says what of the browser suite it needs run
again (`BrowserRerun`): no spec, when each browser run counts as it is; the
specs a change reaches that no record ran untouched; or the whole suite, when a
change touches a run as a whole, a browser run is weighed whole and touched, or
no record holds a browser run. What failed is the verdict's to say, not this.

Where a browser run repeats specs an earlier one of the chain ran, it also names what differs
between the tests of the two (`tests/browser_cases.py`): a spec file passes both times with a
test gone. The difference is for the reader, since a change may drop a test on purpose, and
leaves the verdict as it is.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import tomllib
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path, PurePosixPath

from server import git_worktrees
from tests import (
    affected,
    browser_cases,
    commit_steps,
    failed_step,
    run_record,
    unit_environment,
    web_mentions,
)
from tests.failed_step import failed_modules, module_of
from tests.step_command import (
    INTERPRETER_VALUED,
    Unwrapped,
    after_interpreter_options,
    base_name,
    program_stem,
    unwrapped,
)

#: The rules below name these; what they read of them is in the tree `check` is given.
NAMES_ONLY = ("DESIGN.md", "desktop", "tests/fixtures", "web", "windows")

#: What a step is, for what it reads.
NEWEST = "newest"
UNITS = "unittest"
COVERAGE = "coverage"
PYTHON = "python"
SEMGREP = "semgrep"
WEB = "web"
BROWSER = "browser"
DESKTOP = "desktop"

#: Directories whose every path is placed, and the files outside them that are.
PLACED_DIRECTORIES = (
    "web/",
    "server/",
    "tests/",
    "docs/",
    ".agents/",
    "desktop/",
    "windows/",
    ".github/",
)
ATTRIBUTES = ".gitattributes"
GATE_CONFIG = ".heavy-gate.toml"
VULTURE_WHITELIST = "vulture_whitelist.py"
PLACED_FILES = ("valkama.py", "pyproject.toml", GATE_CONFIG, VULTURE_WHITELIST)
#: The tracked top-level paths that stay an input of every step: no rule here says
#: which steps read them. `tests/test_record_chain_checkout.py` holds every tracked path to a
#: placed one or to this list, so a new top-level path does not get that silently.
EVERY_STEP = (
    ".betterleaks.toml",
    ".claude-plugin/",
    ".editorconfig",
    ".git-blame-ignore-revs",
    ".gitignore",
    "LICENSE",
    "VERSION",
    "relkit.toml",
    "requirements-dev.txt",
    "requirements-semgrep.txt",
)
_UNIT_KINDS = frozenset(
    {"unittest-parallel-whole", "unittest-parallel", "unittest-suite-whole", "unittest-suite"}
)
_WEB_STATIC_KINDS = {
    "web-eslint": frozenset({"lint", "lint:js", "format", "test"}),
    "web-vue-tsc": frozenset({"build", "typecheck", "test"}),
}
_STEP_KINDS = {
    UNITS: _UNIT_KINDS,
    COVERAGE: _UNIT_KINDS,
    WEB: frozenset({"vitest-suite"}),
    BROWSER: frozenset(
        {
            "browser-suite-whole",
            "browser-suite",
            "browser-suite-workers",
            "browser-small",
            "browser-server",
            "browser-targeted",
        }
    ),
}
_KNOWN_KINDS = frozenset({"release-check", *_WEB_STATIC_KINDS}).union(*_STEP_KINDS.values())
WEB_BUILD = "web/dist/"
#: The file outside `web/` a spec of the browser suite reads: the desktop page one renders.
BROWSER_READS = ("desktop/startup_page.js",)
#: The files outside `desktop/` an npm, npx or node command run there reads: the fixtures three of
#: its tests read by a path that climbs out of it, and the icon its build and its source run name.
#: `tests/test_record_chain_checkout.py` holds every path a desktop source climbs out of it to, to this list.
DESKTOP_READS = (
    "tests/fixtures/folder-samples.json",
    "tests/fixtures/scheme-command-samples.json",
    "web/tests/fixtures/custom-command-samples.json",
    "windows/valkama.ico",
)
#: What only the real server reads, which the configuration starts for the `server` project
#: alone: `server/`, its entry point, and the tray's and the toast's files in `windows/`.
#: `tests/test_record_chain_checkout.py` holds every path a browser source climbs out of `web/` to, and
#: every file those two read, to this list, to `BROWSER_READS` or to a path not placed.
SERVER_READS = (
    "server/",
    "valkama.py",
    "tests/bundle_server.py",
    "windows/tray.ps1",
    "windows/valkama.ico",
    "windows/toast.cs",
)
WEB_TESTS = "web/tests/"
#: The browser suite: the files of this directory with the ending below.
SUITE = "web/tests/browser/"
SPEC = ".spec.ts"
#: Where the specs that write the system clipboard are listed, one a line of the list.
CLIPBOARD_SPECS = SUITE + "clipboardSpecs.ts"
_CLIPBOARD_SPEC = re.compile(r"^  '([\w.-]+\.spec\.ts)',$", re.MULTILINE)
#: The specs of the `server` project, by Playwright's `testMatch` for it, and the line the
#: line reporter writes for each of its tests, which only a run of that project has.
_SERVER_SPEC = re.compile(r"server-[a-z0-9-]+\.spec\.ts")
_SERVER_RAN = re.compile(r"^(?:\[\d+/\d+\] )?\[server\] \u203a ", re.MULTILINE)
#: What the browser run loads whatever specs it runs: the configuration Playwright loads, the
#: suite's runner. A file of `web/tests` they name is loaded with them.
BROWSER_ROOTS = (
    "web/playwright.config.ts",
    "web/tests/browser/allowedRun.ts",
)
#: The page the specs of the `harness` project open. The configuration names its address only to
#: learn that the page's server answers, so what the page loads is read by the specs that open it.
HARNESS_PAGE = "web/tests/browser/harness.html"
#: The settings of the linters and of Vitest in `web/`, which a browser run reads only if
#: what it loads names one (`SpecReach.settings_reader`).
TOOL_SETTINGS = re.compile(
    r"web/(?:(?:eslint|stylelint)[^/]*|knip\.json|\.(?:jscpd|oxlintrc|prettierrc)[^/]*"
    r"|\.prettierignore|vitest\.config\.[^/]*)"
)
WEB_PACKAGE = affected.WEB_PACKAGE
#: The scripts a browser run starts: its own two, and the build the configuration runs for the
#: `server` project. `tests/test_record_chain_checkout.py` holds every script a browser source
#: names to one these reach.
BROWSER_SCRIPTS = ("test:browser", "test:browser:allowed", "build")
_NPM_RUN = re.compile(r"\bnpm (?:run )?([a-z][\w:-]*)")
#: The web sources a Python test only checks as text, by ending.
WEB_SOURCES = (".ts", ".mts", ".vue", ".css")
#: What `npm run check:tokens` reads: the script, the palette and each file that copies it.
#: `tests/test_record_chain_checkout.py` runs the check with no other file allowed to it.
TOKEN_READS = (
    WEB_PACKAGE,
    "web/scripts/sync-tokens.mjs",
    "web/src/app/styles/tokens.css",
    "web/index.html",
    "web/src/shared/lib/kindColors.ts",
    "web/src/shared/lib/uiSystem.ts",
    "web/public/favicon.svg",
    "windows/make_icon.py",
    "desktop/main.js",
    "desktop/startup_page.js",
    "desktop/quota_icon.js",
    "server/ops/desktop_app.py",
    "DESIGN.md",
)
#: The files of `web/tests` that reach only the specs naming them; a spec may read any other
#: file there, a fixture or a page, by a path it builds, so a change of one touches every spec.
SPEC_MODULES = (".ts", ".mts")
_TEMPLATE = re.compile(r"`((?:[^`\\]|\\.)*)`")
_HOLE = re.compile(r"\$\{[^}]*\}")
_LEFT_OUT = re.compile(r"^\d+ spec files; clipboard specs left out: (.*)$", re.MULTILINE)
_NAMED_PROJECT_SPECS = re.compile(r"^Named project spec files: (.+)$", re.MULTILINE)
_SUMMARY = "Specs not passed"
_NOT_PASSED = re.compile(_SUMMARY + r" \((\d+)\): (.*)")
_BROWSER_TOTAL = re.compile(r"^Total: [1-9]\d* tests? in ([1-9]\d*) files?$", re.MULTILINE)
_BROWSER_START = re.compile(r"^Running ([1-9]\d*) tests? using [1-9]\d* workers?$", re.MULTILINE)
_PROJECT_RESULT = re.compile(r"  [^:\n]+: (\d+) tests? in (\d+) files?(?: — (\d+) passed)?")
#: What a Python tool reads besides Python: its configuration, by file name.
PYTHON_SOURCES = (".py", ".pyi")
PYTHON_CONFIGURATION = frozenset(
    {
        "pyproject.toml",
        "ruff.toml",
        ".ruff.toml",
        "mypy.ini",
        ".mypy.ini",
        "setup.cfg",
        ".coveragerc",
        ".importlinter",
    }
)
#: The flags of ruff and vulture that leave which files they read to the paths named.
_RUFF_COMMANDS = frozenset({"check", "format"})
_SCOPE_FLAGS = {
    "ruff": frozenset(
        {"--check", "--diff", "--no-fix", "--statistics", "-q", "--quiet", "--no-cache"}
    ),
    "vulture": frozenset({"--sort-by-size", "-v", "--verbose"}),
}
_SCOPE_VALUED = {"ruff": frozenset(), "vulture": frozenset({"--min-confidence"})}

#: unittest's own flags that change what it prints, not which tests run.
_QUIET_FLAGS = frozenset({"-v", "-q", "-f", "-b", "--verbose", "--quiet", "--failfast", "--buffer"})
_MODULE_LINE = re.compile(r"^(tests(?:\.\w+)+)(?:\s+#.*)?$")
_SELECTED = re.compile(r"^(\d+) test modules for \d+ changed files$", re.MULTILINE)
#: The ways argparse takes `--list` of `tests/affected.py`, which runs no test.
_LISTING = frozenset({"--l", "--li", "--lis", "--list"})


def placed(path: str) -> bool:
    """Whether a rule here says which steps read `path`."""

    top = "/" not in path
    return (
        path.startswith(PLACED_DIRECTORIES)
        or path in PLACED_FILES
        or PurePosixPath(path).name == ATTRIBUTES
        or (top and path.endswith(".md"))
    )


@dataclass(frozen=True)
class Placement:
    """What one step is: its kind, for a unittest run the tests it ran, None for all,
    and the program it ran them on, for a Python step the paths whose Python it
    reads, and for a web step the files it reads, None for every one."""

    kind: str
    units: frozenset[str] | None = None
    scope: tuple[str, ...] | None = None
    program: str | None = None
    coverage: str | None = None
    filtered: bool = False


def _unit(word: str) -> str | None:
    if word.endswith(".py"):
        word = word[:-3].replace("\\", "/").replace("/", ".")
    return word if word.startswith("tests.") and module_of(word) is not None else None


def _units(words: Sequence[str]) -> frozenset[str] | bool | None:
    """The test ids words name, None for every test module, or False when they cannot be read."""

    found: set[str] = set()
    for word in words:
        unit = _unit(word)
        if unit is None:
            return False
        found.add(unit)
    return frozenset(found) if found else None


def _unittest(arguments: Sequence[str]) -> frozenset[str] | bool | None:
    words = [word for word in arguments if word not in _QUIET_FLAGS]
    if words[:1] == ["discover"]:
        # Only the discovery the gates spell runs the whole suite.
        rest = words[1:]
        pairs = dict(zip(rest[::2], rest[1::2], strict=False))
        default = {"-s": ".", "-p": "test_*.py", "-t": "."}
        whole = len(rest) % 2 == 0 and all(default.get(k) == v for k, v in pairs.items())
        return None if whole else False
    if any(word.startswith("-") for word in words):
        return False
    return _units(words)


def _parallel(arguments: Sequence[str]) -> frozenset[str] | bool | None:
    words: list[str] = []
    skip = False
    for word in arguments:
        if skip:
            skip = False
        elif word in ("--jobs", "--run"):
            skip = True
        elif word.startswith(("--jobs=", "--run=")) or word in ("--coverage", "--resume"):
            # What `--resume` takes over passed on the content this run ends on.
            continue
        elif word.startswith("-"):
            return False
        else:
            words.append(word)
    return _units(words)


def _selected(log: Path) -> frozenset[str] | bool:
    """The modules a run of `tests/affected.py` named in its log, or False when it does not say."""

    try:
        text = log.read_bytes().decode("utf-8", errors="replace").replace("\r\n", "\n")
    except OSError:
        return False
    said = _SELECTED.findall(text)
    found = {
        match.group(1)
        for line in text.splitlines()
        if (match := _MODULE_LINE.match(line.strip())) and module_of(match.group(1))
    }
    return frozenset(found) if said and int(said[-1]) == len(found) else False


def _selection_words(entry: Mapping[str, object]) -> list[str] | None:
    """What a run of `tests/affected.py` was given, None for any other step and a listing."""

    argv = _argv(entry)
    if argv and _program_name(argv[0]).startswith("python"):
        argv = after_interpreter_options(argv[1:])
    if not argv or base_name(argv[0]) != "affected.py" or _LISTING.intersection(argv[1:]):
        return None
    return argv[1:]


def _chose_nothing(entry: Mapping[str, object], log: str) -> bool:
    """Whether a run of `tests/affected.py` failed before it chose a module, so that no test ran.

    It names the modules and then their number before it starts any test, so a log with
    neither shows that; an empty log, as a lost one reads, shows nothing.
    """

    if _selection_words(entry) is None or entry.get("exit") in (0, None) or not log.strip():
        return False
    return not _SELECTED.search(log) and not any(
        _MODULE_LINE.match(line.strip()) for line in log.splitlines()
    )


def _program_name(command: str) -> str:
    """Windows records can name the same tool as typos or C:/tools/typos.EXE."""
    name = base_name(command)
    if os.name == "nt" or re.match(r"^[A-Za-z]:[\\/]", command):
        return name.lower().removesuffix(".exe")
    return name


def _command(entry: Mapping[str, object]) -> Unwrapped:
    found = entry.get("argv")
    return unwrapped([str(word) for word in found] if isinstance(found, list) else [])


def _argv(entry: Mapping[str, object]) -> list[str]:
    """The words of the command a step ran, inside the gate's wrappers if it had any."""

    return _command(entry).argv


def _inherits_mode(options: Sequence[str], helper: bool) -> bool:
    if helper:
        return True
    flags = iter(options)
    for word in flags:
        if word in INTERPRETER_VALUED:
            next(flags, None)
        elif word in {"-E", "-I"}:
            return False
    return True


def _unit_program(program: str, cwd: object, worktree: str) -> str | None:
    """The recorded interpreter path, without consulting the checking process's cwd or PATH."""

    if os.path.dirname(program) and not os.path.isabs(program):
        if not isinstance(cwd, str) or not os.path.isabs(cwd):
            return None
        # Windows resolves the executable from the launcher. Its cwd is absent from
        # the record; only the usual launch from the worktree root can be placed here.
        if os.name == "nt" and os.path.normcase(os.path.normpath(cwd)) != os.path.normcase(
            os.path.normpath(worktree)
        ):
            return None
        program = os.path.join(cwd, program)
        if not os.path.isabs(program):
            return None
    return os.path.normcase(os.path.normpath(program))


def place(entry: Mapping[str, object], worktree: str, logs: Path | None) -> Placement:
    """What a recorded step reads, from its command, where it ran, and for some its log.

    `logs` is None for a command that has not run yet, whose selection no log names.
    """

    command = _command(entry)
    argv = command.argv
    if not argv:
        return Placement(NEWEST)
    program = base_name(argv[0]).lower().rsplit(".", 1)[0]
    arguments = argv[1:]
    script = ""
    options: list[str] = []
    if program.startswith("python"):
        arguments = after_interpreter_options(arguments)
        options = argv[1 : len(argv) - len(arguments)]
        if arguments[:1] == ["-m"] and len(arguments) > 1:
            tool, arguments = arguments[1], arguments[2:]
        elif arguments:
            script = arguments[0]
            tool, arguments = base_name(arguments[0]), arguments[1:]
        else:
            return Placement(NEWEST)
    else:
        tool = program
    units: frozenset[str] | bool | None = False
    if tool == "unittest":
        units = _unittest(arguments)
    elif tool == "parallel.py":
        units = _parallel(arguments)
    elif tool == "affected.py":
        if not _LISTING.intersection(arguments):
            units = _selected(logs / str(entry.get("log", ""))) if logs else frozenset()
    elif (tool, *arguments[:1]) in (("coverage", "report"), ("release.py", "coverage-margin")):
        return Placement(COVERAGE)
    elif tool == "coverage" and arguments[:1] == ["run"] and "-m" in arguments:
        after = arguments[arguments.index("-m") + 1 :]
        if after[:1] == ["unittest"]:
            units = _unittest(after[1:])
    elif tool in ("ruff", "vulture"):
        return Placement(PYTHON, scope=_scope(entry, worktree, _named_paths(tool, arguments)))
    elif tool in ("mypy", "lint-imports"):
        # Both follow imports out of whatever they are given, so they read any Python.
        return Placement(PYTHON)
    elif tool == "semgrep":
        return Placement(SEMGREP)
    elif tool == "npm" and arguments[:2] == ["--prefix", "web"]:
        if _directory(entry) == git_worktrees.canonical(worktree) and _vitest_files(entry):
            return Placement(WEB)
        return Placement(NEWEST)
    elif tool in ("npm", "npx", "node") and _directory(entry) == _package(worktree, "web"):
        # What the command starts, and not a file it is given: `vitest related playwright.config.ts`
        # runs no browser, and reads what one does not.
        started = next(
            (word for word in arguments if word[:1] != "-" and word not in ("run", "exec")), ""
        )
        browser = "test:browser" in started or "playwright" in started
        if tool == "npm" and arguments == ["run", "check:tokens"]:
            return Placement(WEB, scope=TOKEN_READS)
        return Placement(BROWSER if browser else WEB)
    elif tool in ("npm", "npx", "node") and _directory(entry) == _package(worktree, "desktop"):
        return Placement(DESKTOP)
    if (
        isinstance(units, bool)
        and tool not in {"unittest", "parallel.py", "affected.py"}
        and not (tool == "coverage" and arguments[:1] == ["run"] and "unittest" in arguments)
    ):
        return Placement(NEWEST)
    # The helper starts workers from its own checkout. Their interpreter
    # inherits the environment, even if the helper itself used -E.
    helper = tool in {"affected.py", "parallel.py"}
    root = Path(worktree)
    if helper and git_worktrees.canonical(str(root / script)) != git_worktrees.canonical(
        str(root / "tests" / tool)
    ):
        return Placement(NEWEST, filtered=True)
    if "cwd" in entry and (
        not entry["cwd"] or _directory(entry) != git_worktrees.canonical(worktree)
    ):
        return Placement(NEWEST, filtered=True)
    if tool == "affected.py" and options == ["-X", "utf8"]:
        # affected.py starts a fresh interpreter without this launcher option.
        options = []
    if options and helper:
        options = [tool, *options]
    mode = entry.get("unit_mode")
    if mode and mode != unit_environment.mode({}) and _inherits_mode(options, helper):
        options = [*options, "environment", str(mode)]
    launcher = _unit_program(argv[0], entry.get("cwd"), worktree)
    if command.skipped and not os.path.dirname(argv[0]):
        # The gate looked the name up on its own PATH, and nothing says what it found.
        launcher = None
    key = unit_environment.program_key(launcher, entry, options)
    if isinstance(units, bool):
        # An unknown selection proves no module coverage. An exact repeat
        # can still repair this command, subject to the same worker checks.
        return Placement(NEWEST, program=key, filtered=True)
    return Placement(
        UNITS,
        units,
        program=key,
        coverage=tool
        if tool == "coverage" or (tool == "parallel.py" and "--coverage" in arguments)
        else None,
    )


_WHOLE_TREE_ONLY = (
    "reads every file or commit, so it counts only from a record of the tree as it is now"
)
#: What reads every file or every commit by design, which `unread` has nothing to say of.
_WHOLE_READERS = frozenset({"typos", "commit_subjects.py", "relkit"})


def unread(entry: Mapping[str, object], worktree: str) -> str | None:
    """Why the chain will not know what a command about to run reads, None when it will.

    Such a step counts from a record of the exact tree alone, and for no test module and no
    `--handoff` check. Said before the run, it costs a retyped command and not a second run.
    """

    command = _command(entry)
    if command.unread:
        return (
            f"{' '.join(command.argv[:6])} is not a form of the heavy-process gate the chain"
            " reads, which are heavy-gate quiet -- COMMAND and"
            " heavy-gate run --kind KIND -- COMMAND"
        )
    if place(entry, worktree, None).kind != NEWEST or any(
        program_stem(word) in _WHOLE_READERS for word in command.argv
    ):
        return None
    return "no rule of the chain says what this command reads"


def _named_paths(tool: str, arguments: Sequence[str]) -> list[str]:
    """The paths a ruff or vulture command names, none when a word is not one it reads."""

    words = list(arguments)
    if tool == "ruff":
        if words[:1] and words[0] in _RUFF_COMMANDS:
            words = words[1:]
        else:
            return []
    flags, valued = _SCOPE_FLAGS[tool], _SCOPE_VALUED[tool]
    named: list[str] = []
    value = False
    for word in words:
        if value:
            value = False
        elif word in valued:
            value = True
        elif word in flags or word.split("=", 1)[0] in valued:
            continue
        elif word.startswith("-"):
            return []
        else:
            named.append(word)
    return named


def _scope(
    entry: Mapping[str, object], worktree: str, named: Sequence[str]
) -> tuple[str, ...] | None:
    """The tree's paths `named` are, from where the step ran, None for the whole tree."""

    if not named:
        return None
    root = git_worktrees.canonical(worktree)
    found = []
    for name in named:
        full = git_worktrees.canonical(Path(str(entry.get("cwd", ""))) / name)
        if not full.startswith(root + os.sep):
            return None
        found.append(full[len(root) + 1 :].replace(os.sep, "/"))
    return tuple(found)


def _in_scope(path: str, scope: tuple[str, ...] | None) -> bool:
    """Whether `path` is one of `scope`'s files or under one of its directories."""

    if scope is None:
        return True
    folded = os.path.normcase(path).replace(os.sep, "/")
    return any(folded == named or folded.startswith(named + "/") for named in scope)


def _directory(entry: Mapping[str, object]) -> str:
    return git_worktrees.canonical(str(entry.get("cwd", "")))


def _package(worktree: str, name: str) -> str:
    return git_worktrees.canonical(Path(worktree) / name)


def _npm_script(entry: Mapping[str, object]) -> str | None:
    """The script an `npm` step runs: NAME of `npm run NAME`, `test` for `npm test`, else None."""

    argv = _argv(entry)
    if len(argv) < 2 or base_name(argv[0]).lower().rsplit(".", 1)[0] != "npm":
        return None
    arguments = argv[1:]
    if arguments[0] == "test":
        return "test"
    if arguments[0] == "run" and len(arguments) > 1:
        return arguments[1]
    return None


def _is_unit_file(name: str) -> bool:
    """Whether `name`, a path from `web/`, is a test file of Vitest's, written literally."""

    return ".." not in name.split("/") and bool(
        re.fullmatch(
            r"tests/(?:[\w.-]+\.(?:test|spec)\.(?:ts|mts|mjs)"
            r"|components/(?:[\w.-]+/)*[\w.-]+\.(?:test|spec)\.ts)",
            name,
        )
    )


def _unit_words(entry: Mapping[str, object]) -> list[str]:
    """The words a `test:unit:files` step was given, a list file's names in place of `--files`;
    none for another step, or when the record does not say what the list held."""

    argv = _argv(entry)
    if argv[1:3] == ["--prefix", "web"]:
        argv = [argv[0], *argv[3:]]
    if _npm_script({**entry, "argv": argv}) != "test:unit:files" or argv[3:4] != ["--"]:
        return []
    words = argv[4:]
    given = list(run_record.spec_arguments(words, "--files"))
    lists = entry.get("lists")
    listed: list[str] = []
    if given:
        found = lists.get(given[0][2]) if isinstance(lists, dict) else None
        if len(given) > 1 or not isinstance(found, list):
            return []
        start, end, _ = given[0]
        words = words[:start] + words[end:]
        listed = [str(name) for name in found if not str(name).startswith("#")]
    typed = [line.strip() for word in words for line in word.split("\n")]
    return [word.removeprefix("./") for word in [*typed, *listed] if word]


def _vitest_files(entry: Mapping[str, object]) -> frozenset[str]:
    """A literal selection from web/ only. Keep flags, globs and ambiguous paths exact."""

    words = _unit_words(entry)
    return frozenset(words) if all(map(_is_unit_file, words)) else frozenset()


def _related_files(entry: Mapping[str, object]) -> frozenset[str]:
    """The files `npx vitest related --run FILE ...`, or `test:unit:files -- --related`, was
    given, none when it says anything else that may narrow the run, such as a project or a test
    name."""

    argv = _argv(entry)
    if "--related" in (words := _unit_words(entry)):
        argv = ["npx", "vitest", "related", "--run", *(w for w in words if w != "--related")]
    if program_stem(argv[0] if argv else "") != "npx" or list(argv[1:3]) != ["vitest", "related"]:
        return frozenset()
    words = [word for word in argv[3:] if not re.fullmatch(r"--maxWorkers=\d+", word)]
    files = [word for word in words if word != "--run"]
    if "--run" not in words or any(word.startswith("-") for word in files):
        return frozenset()
    return frozenset(files)


@dataclass(frozen=True)
class _Vitest:
    """What a run of the web's unit tests selected: `all`, the test `files` named, or the tests
    `related` to the sources named."""

    selected: str
    files: frozenset[str] = frozenset()

    def covers(self, other: _Vitest) -> bool:
        """Whether every test of `other` is one of these, on one tree."""

        return self.selected == "all" or (
            self.selected == other.selected and other.files <= self.files
        )


def _run_again(paths: Iterable[str], selections: Sequence[_Vitest], top: str) -> bool:
    """Whether `selections` ran every web test each changed path reaches.

    Vitest follows its own module graph from a module `related` names, and a test file is all a
    change of it reaches. Any other file, a fixture among them, may be read in a way neither sees.
    """

    def ran(path: str) -> bool:
        name = path.removeprefix(affected.WEB)
        if not affected.web_files([path], Path(top)) or not affected.in_module_graph(path):
            return False
        return any(
            name in ran.files
            and (ran.selected == "related" or (ran.selected == "files" and _is_unit_file(name)))
            for ran in selections
        )

    return all(ran(path) for path in paths)


#: The last command of `test:unit`: Vitest over every project and file of its configuration.
_WHOLE_VITEST = "node tests/unitRun.ts"


def _vitest(entry: Mapping[str, object], top: str) -> _Vitest | None:
    if files := _vitest_files(entry):
        return _Vitest("files", files)
    if files := _related_files(entry):
        return _Vitest("related", files)
    # A word after the script may be a filter, so only the bare command is the whole run.
    script = _npm_script(entry)
    bare = _argv(entry)[1:] in (["test"], ["run", "test"], ["run", "test:unit"])
    if not bare or (script == "test" and "test:unit" not in _test_expansion(top)):
        return None
    whole = str(_web_scripts(top).get("test:unit", "")).split("&&")[-1].strip()
    return _Vitest("all") if whole == _WHOLE_VITEST else None


#: The Python tools a record may name by their own program or as `python -m`: one installation of
#: one runs the same code either way, on the interpreter beside it.
_MODULE_TOOLS = frozenset({"mypy", "ruff", "vulture"})


@dataclass(frozen=True)
class _Tool:
    """A step of an installed Python tool: what it ran, in the environment its path names, and
    where that path led while it ran, None for a record made before that was kept."""

    ran: tuple[object, ...]
    path: str
    home: str | None
    #: The paths a ruff command names, which it checks one file at a time: naming more of them
    #: changes nothing of what it says of the others.
    paths: frozenset[str] = frozenset()

    def covers(self, other: _Tool | None) -> bool:
        """Whether this step checked all that `other` did, in one environment."""

        if other is None or self.ran != other.ran or not other.paths <= self.paths:
            return False
        if bool(self.paths) != bool(other.paths):
            return False
        if self.home and other.home:
            return self.home == other.home
        return self.path == other.path or self.path == other.home or self.home == other.path


def _installed_tool(link: Link, entry: Mapping[str, object]) -> _Tool | None:
    """A tool's step whichever way its command names the tool, None where that is not known.

    Known is the environment the program stands in, `.venv` alone, and the versions the record
    says; the interpreter's options are none of the tool's, so a command with any has no other form.
    """

    argv = _argv(entry)
    tool = program_stem(argv[0]) if argv else ""
    words = argv[1:]
    if tool.startswith("python") and argv[1:2] == ["-m"] and len(argv) > 2:
        tool, words = argv[2], argv[3:]
    if tool not in _MODULE_TOOLS or not os.path.isabs(argv[0]):
        return None
    prefix = os.path.dirname(os.path.dirname(os.path.normpath(argv[0])))
    if os.path.basename(prefix) != ".venv":
        return None
    home = entry.get("environment_home")
    tools = link.record.get("tools")
    versions = [tools.get(name) for name in ("python", tool)] if isinstance(tools, dict) else []
    if not versions or not all(versions):
        return None
    where = identity(entry, link.worktree(entry))[1]
    paths = frozenset(_named_paths(tool, words) if tool == "ruff" else ())
    return _Tool(
        (tool, tuple(word for word in words if word not in paths), where, *versions),
        os.path.normcase(prefix),
        str(home) if home else None,
        paths,
    )


def _npm_runs(script: str) -> list[str]:
    """The NAME of each `npm run NAME` part of a script's `&&` chain, and of each stage of a
    `node tests/everyStage.ts` part; other parts are ignored."""

    names = []
    for part in script.split("&&"):
        try:
            words = shlex.split(part)
        except ValueError:
            continue
        if words[:2] == ["npm", "run"] and len(words) > 2:
            names.append(words[2])
        elif words[:2] == ["node", "tests/everyStage.ts"]:
            names.extend(stage.split()[0] for stage in words[2:] if stage.strip())
    return names


def _web_scripts(top: str) -> dict[str, object]:
    """The scripts of the checked tree's `web/`, none when it has no `test` among them."""

    try:
        package = json.loads((Path(top) / "web" / "package.json").read_text(encoding="utf-8"))
    except OSError, ValueError:
        return {}
    scripts = package.get("scripts") if isinstance(package, dict) else None
    if not isinstance(scripts, dict) or not isinstance(scripts.get("test"), str):
        return {}
    return scripts


def _test_expansion(top: str) -> frozenset[str]:
    """The scripts `npm test` runs in the checked tree's `web/`, each expanded through its own script."""

    scripts = _web_scripts(top)
    if not scripts:
        return frozenset()
    found: set[str] = set()
    pending = _npm_runs(str(scripts["test"]))
    while pending:
        name = pending.pop()
        if name not in found:
            found.add(name)
            body = scripts.get(name)
            if isinstance(body, str):
                pending.extend(_npm_runs(body))
    return frozenset(found)


def _tested_by_npm(
    plain: Sequence[tuple[Link, Mapping[str, object], tuple[object, ...], str | None]], top: str
) -> frozenset[str]:
    """The web scripts the untouched, passed npm steps in `web/` cover beside themselves.

    A passed `npm test` covers what it runs. Passes of every script `test` names,
    each run whole, cover `test`.
    """

    passed = {
        tuple(_argv(entry)[1:])
        for _, entry, key, touched in plain
        if touched is None and key[0] == WEB and _npm_script(entry) and entry["exit"] == 0
    }
    if any(words[0] == "test" or words[:2] == ("run", "test") for words in passed):
        return _test_expansion(top)
    parts = _npm_runs(str(_web_scripts(top).get("test", "")))
    if parts and all(("run", name) in passed for name in parts):
        return frozenset({"test"})
    return frozenset()


def identity(entry: Mapping[str, object], worktree: str) -> tuple[object, ...]:
    """The same step in two records: its words after the program, where it ran, the lists it read.

    The browser runner reads one list, the last `--specs=FILE` it is given, and the runner of
    chosen Vitest files one `--files=FILE`, so a step with one such word that `run` read is
    what the list named, whatever the file's path was.
    """

    words = tuple(_argv(entry)[1:])
    where = _directory(entry)
    root = git_worktrees.canonical(worktree)
    relative = where[len(root) :] if where.startswith(root) else where
    found = entry.get("lists")
    lists = {str(key): value for key, value in found.items()} if isinstance(found, dict) else {}
    option = "--files" if "test:unit:files" in words else "--specs"
    given = list(run_record.spec_arguments(words, option))
    specs = lists.get(given[0][2]) if len(given) == 1 else None
    if isinstance(specs, list):
        start, end, _ = given[0]
        unlisted = words[:start] + words[end:]
        return (unlisted, relative.replace("\\", "/"), (option, tuple(sorted(map(str, specs)))))
    named = tuple(sorted((key, tuple(value or ())) for key, value in lists.items()))
    return (words, relative.replace("\\", "/"), named)


class Reach:
    """Which test modules changed paths reach, as `tests/affected.py` selects them."""

    def __init__(self, select: Callable[[list[str]], Mapping[str, str]]):
        self.select = select

    def reached(self, paths: Iterable[str]) -> dict[str, str]:
        """Each test module the paths reach, with what reaches it."""

        chosen = sorted(set(paths))
        return dict(self.select(chosen)) if chosen else {}


class ReachRefusedError(Exception):
    """The test modules a change reaches cannot be read for this tree."""


def reach_for(top: str) -> Reach:
    """`tests/affected.py`'s selection in the tree at `top`, which must be this checkout.

    The import graph is built from the packages this process imports, which are
    this checkout's, so a tree of another checkout is checked by its own script.
    """

    if git_worktrees.canonical(top) != git_worktrees.canonical(affected.ROOT):
        raise ReachRefusedError(
            f"the test modules a change reaches are read from this checkout's import graph,"
            f" and {top} is another tree: check it with that tree's own tests/run_record.py"
        )
    graph = affected.build_graph()
    sources = affected.test_sources()
    return Reach(lambda paths: affected.select(paths, graph, sources))


def _git(top: str, *arguments: str) -> list[str]:
    found = git_worktrees.git_text(top, *arguments, errors="surrogateescape")
    if found.returncode != 0:
        raise OSError(f"git {' '.join(arguments)} failed in {top}: {found.stderr.strip()}")
    return [name for name in found.stdout.split("\0") if name]


def _ancestor(top: str, commit: str, head: str) -> bool:
    found = git_worktrees.git_text(top, "merge-base", "--is-ancestor", commit, head)
    return found.returncode == 0


def _known(top: str, commit: str) -> bool:
    """Whether the repository has the commit, so that its content can be compared."""

    if re.fullmatch(r"[0-9a-f]{40,64}", commit) is None:
        return False
    return git_worktrees.git_text(top, "cat-file", "-e", f"{commit}^{{commit}}").returncode == 0


def _web_texts(top: str, *paths: str) -> dict[str, str]:
    """The text of each tracked file under `paths`, `web/dist` aside, by its path."""

    texts = {}
    for name in _git(top, "ls-files", "-z", "--", *paths):
        if name.startswith(WEB_BUILD):
            continue
        try:
            texts[name] = (Path(top) / name).read_bytes().decode("utf-8", "ignore")
        except OSError:
            continue
    return texts


class Names:
    """Whether a tracked source under `web/`, `web/dist` aside, names a path it may read.

    The whole texts answer first, and only the few that hold a name they gave are read again
    without the mentions `web_mentions.readable` takes out.
    """

    def __init__(self, top: str) -> None:
        self._top = top
        self._texts: dict[str, str] = {}
        self._naming: affected._Naming | None = None
        self._readable: dict[str, affected._Naming] = {}
        self._named: dict[str, bool] = {}

    def names(self, path: str) -> bool:
        if path not in self._named:
            self._named[path] = self._any_names(path)
        return self._named[path]

    def _any_names(self, path: str) -> bool:
        if self._naming is None:
            self._texts = _web_texts(self._top, "web")
            self._naming = affected._Naming("\n".join(self._texts.values()))
        if not self._naming.names(path):
            return False
        pure = PurePosixPath(path)
        by_directory = pure.parent.as_posix() in self._naming.strings
        return any(
            self._source(name).names(path)
            for name, text in self._texts.items()
            if pure.name in text or (by_directory and pure.parent.name in text)
        )

    def _source(self, name: str) -> affected._Naming:
        if name not in self._readable:
            text = web_mentions.readable(name, self._texts[name])
            self._readable[name] = affected._Naming(text)
        return self._readable[name]


def _words(text: str) -> str:
    """Each word of a template literal or of a quoted string with a space, quoted alone, so that
    a name in one is a string of its own: `--config tests/browser/vite.config.ts` names that file."""

    parts = [_HOLE.sub(" ", match[1]) for match in _TEMPLATE.finditer(text)]
    for match in affected._STRING.finditer(text):
        string = match[1] if match[1] is not None else match[2]
        if " " in string:
            parts.append(string)
    return "\n".join(f"'{word}'" for part in parts for word in part.split() if "'" not in word)


def _named_files(text: str, modules: Sequence[str] = SPEC_MODULES) -> set[str]:
    """The file names the strings of a web source end in, and the words of those with a space; a
    relative one without an extension is each of `modules` of that name, and one with a query, as
    a page's address has, is the file before it."""

    naming = affected._Naming(f"{text}\n{_words(text)}")
    found = set(naming.tails)
    found.update(tail.split("?", 1)[0] for tail in naming.tails if "?" in tail)
    for string in naming.strings:
        tail = string.rsplit("/", 1)[-1]
        if string.startswith(("./", "../")) and "." not in tail:
            found.update(tail + suffix for suffix in modules)
    return found


class SpecReach:
    """Which specs of the browser suite a changed file of `web/tests` reaches, by what names it.

    A file is reached by every file of `web/tests` and of `BROWSER_ROOTS` that names it as
    `tests/affected.py` reads a name: a string, or a word of one, that ends in its file name, or,
    for a module, a relative one without its extension. A mention in a comment or a sentence
    (`web_mentions.readable`) is none. Every import names its module so, and so
    does a read of a file by its name. A spec is an input of itself alone: what names a spec, as
    the runner's lists do, does not read it. The harness page is an input of the specs that open
    it, by their own words or a helper's.
    """

    def __init__(self, top: str) -> None:
        self._top = top
        self._texts: dict[str, str] = {}
        self._mentions: dict[str, set[str]] | None = None
        self._tails: dict[str, frozenset[str]] = {}
        self._web: dict[str, str] = {}
        self._reached: dict[str, str | dict[str, str]] = {}
        self._served: list[str] | None = None

    def server_specs(self) -> list[str]:
        """The specs of the `server` project, by file name."""

        if self._served is None:
            names = (name.removeprefix(SUITE) for name in _git(self._top, "ls-files", "-z", SUITE))
            self._served = sorted(name for name in names if is_server_spec(name))
        return self._served

    def namers(self, path: str) -> set[str]:
        """The files that name `path`."""

        if self._mentions is None:
            self._mentions = defaultdict(set)
            self._texts = _web_texts(self._top, WEB_TESTS, *BROWSER_ROOTS)
            for source, text in self._texts.items():
                for tail in _named_files(text):
                    self._mentions[tail].add(source)
        name = PurePosixPath(path).name
        return {
            source for source in self._mentions.get(name, ()) if name in self._read_names(source)
        }

    def _read_names(self, source: str) -> frozenset[str]:
        """The file names `source` holds outside the mentions nothing opens."""

        if source not in self._tails:
            text = web_mentions.readable(source, self._texts[source])
            self._tails[source] = frozenset(_named_files(text))
        return self._tails[source]

    def settings_reader(self, path: str) -> str | None:
        """What a browser run loads that names `path`, a file of `TOOL_SETTINGS`, if
        anything does. A TypeScript project lists such a file only for the type check."""

        name = PurePosixPath(path).name
        stem = name.split(".", 1)[0] or name
        self._web = self._web or _web_texts(self._top, "web")
        for source, text in self._web.items():
            if stem not in text or TOOL_SETTINGS.fullmatch(source) or source == WEB_PACKAGE:
                continue
            if re.fullmatch(r"web/tsconfig[^/]*\.json", source):
                continue
            named = _named_files(web_mentions.readable(source, text), (".js", *SPEC_MODULES))
            if name in named and not (source.startswith(WEB_TESTS) and not self.reach(source)):
                return source
        return None

    def reach(self, path: str) -> str | dict[str, str]:
        """The specs a changed `path` of `web/tests` reaches, each with how; or, when every spec
        reads it, the file that makes it so: `path` itself, or the root that loads it."""

        if path not in self._reached:
            self._reached[path] = self._walk(path) if path.endswith(SPEC_MODULES) else path
        return self._reached[path]

    def _walk(self, path: str) -> str | dict[str, str]:
        seen = {path}
        pending = [path]
        specs: dict[str, str] = {}
        while pending:
            current = pending.pop()
            if current in BROWSER_ROOTS:
                return current
            if is_spec(current):
                specs[current.removeprefix(SUITE)] = (
                    "changed" if current == path else f"reaches {path}, which changed"
                )
                continue
            namers = self.namers(current)
            if current == HARNESS_PAGE:
                namers.difference_update(BROWSER_ROOTS)
            for namer in sorted(namers):
                if namer not in seen:
                    seen.add(namer)
                    pending.append(namer)
        return specs


def is_spec(path: str) -> bool:
    """Whether `path` is a spec of the browser suite."""

    return path.startswith(SUITE) and path.endswith(SPEC) and "/" not in path.removeprefix(SUITE)


def _in_web(path: str) -> bool:
    return path.startswith("web/") and not path.startswith(WEB_BUILD)


def _web_source(path: str) -> bool:
    """Whether `path` is a script or a style of `web/`, which no Python test runs."""

    return _in_web(path) and path.endswith(WEB_SOURCES)


def configures_python(path: str) -> bool:
    """Whether `path` is a file a Python tool takes its configuration from."""

    return path.rsplit("/", 1)[-1] in PYTHON_CONFIGURATION


def reads(kind: str, path: str, web_names: Names, scope: tuple[str, ...] | None = None) -> bool:
    """Whether a step of `kind` reads `path`; a unittest run's paths are its modules'.

    `scope` is a Python step's or a web step's: what it reads, None for every one.
    """

    if kind in (PYTHON, SEMGREP, WEB, BROWSER) and PurePosixPath(path).name == ATTRIBUTES:
        return kind in (WEB, BROWSER) and web_names.names(path)
    if path == GATE_CONFIG and kind in (WEB, BROWSER):
        return False
    if kind == PYTHON:
        return configures_python(path) or (path.endswith(PYTHON_SOURCES) and _in_scope(path, scope))
    if kind == SEMGREP:
        return path.startswith("server/") or path == "valkama.py"
    if kind == WEB and scope is not None:
        return path in scope
    if kind == WEB:
        return _in_web(path) or (not path.startswith("web/") and web_names.names(path))
    if kind == BROWSER:
        return _in_web(path) or serves(path) or path in BROWSER_READS
    if kind == DESKTOP:
        return path.startswith("desktop/") or path in DESKTOP_READS
    return True


def serves(path: str) -> bool:
    """Whether `path` is read by the real server alone, so by the specs of the `server` project."""

    directories = tuple(name for name in SERVER_READS if name.endswith("/"))
    return path.startswith(directories) or path in SERVER_READS


def is_server_spec(spec: str) -> bool:
    """Whether the spec of that file name is one of the `server` project's."""

    return _SERVER_SPEC.fullmatch(spec) is not None


@dataclass
class Link:
    """One record of a chain: where it is, what it says, and what changed since it."""

    path: Path
    record: dict
    newest: bool
    #: Made in another clean working copy of the commit judged, there still or removed since.
    copy: bool = False
    changed: list[str] = field(default_factory=list)
    unknown_inputs: str | None = None
    gate_kinds: frozenset[str] = frozenset()
    #: Whether `web/package.json` changed only in scripts no browser run starts.
    package_unread: bool = False

    @property
    def tree(self) -> Mapping[str, object]:
        return self.record["tree"]

    @property
    def head(self) -> str:
        return str(self.tree.get("head", ""))

    @property
    def current(self) -> bool:
        """Whether it was made at the state judged, in whichever working copy."""

        return self.newest or self.copy

    def logs(self) -> Path:
        return self.path.parent / "logs"

    def worktree(self, entry: Mapping[str, object]) -> str:
        return run_record.worktree_of(self.record, entry)


@dataclass
class _Ran:
    """A unittest run's valid part: the tests it ran, None for all, the modules it does not
    cover, and the program it ran them on."""

    units: frozenset[str] | None
    excluded: frozenset[str]
    program: str | None = None
    coverage: str | None = None

    def same_program(self, other: _Ran) -> bool:
        return self.program is not None and self.program == other.program

    def can_repair(self, failed: _Ran) -> bool:
        # A plain test pass says nothing about a failed coverage combine.
        return self.same_program(failed) and (
            not failed.coverage or self.coverage == failed.coverage
        )

    def covers(self, unit: str) -> bool:
        module = module_of(unit)
        if module in self.excluded:
            return False
        return self.units is None or any(
            unit == ran or unit.startswith(ran + ".") for ran in self.units
        )


def _links(
    paths: Sequence[Path], tree: Path, *, handoff: bool = False
) -> tuple[list[Link], list[str], dict]:
    current = run_record.tree_state(tree)
    links, refusals = [], []
    for given in paths:
        path = given / run_record.NAME if given.is_dir() else given
        record, why = run_record.read(path)
        if record is None:
            refusals.append(why)
            continue
        steps = record["steps"]
        if isinstance(steps, list) and all(isinstance(entry, dict) for entry in steps):
            steps = record["steps"] = run_record.settled(steps)
        if handoff:
            if (
                not isinstance(record["tree"], dict)
                or not isinstance(steps, list)
                or any(
                    not isinstance(entry, dict)
                    or not isinstance(entry.get("name"), str)
                    or "exit" not in entry
                    for entry in steps
                )
                or (record["result"] == 0) != all(entry["exit"] == 0 for entry in steps)
                or run_record.unsettled(record)
            ):
                refusals.append(f"{path}: invalid handoff evidence or tree changed during run")
                continue
        found = run_record.differences(record["tree"], current)
        copy = bool(found) and run_record.same_commit(record["tree"], current)
        links.append(Link(path, record, newest=not found, copy=copy))
    return links, refusals, current


def _place_earlier(link: Link, current: Mapping[str, object]) -> str | None:
    """Fill in what changed since an earlier record, or say why it cannot be placed."""

    top, tree = str(current["worktree"]), link.tree
    made = f"{link.path} was made at {link.head or 'no commit'} in {tree.get('worktree')}"
    # Content decides below, so where the commit stands in the history does not matter: a
    # branch integrated anew over a moved `main` leaves the records of its first integration
    # on a commit HEAD does not descend from.
    if not link.head or not _known(top, link.head):
        return f"{made}, which is not a commit this repository holds"
    if run_record.unsettled(link.record):
        return f"{made}, and the run it records changed the tree itself"
    listed = tree.get("paths")
    ran_on = (
        {str(name): str(blob) for name, blob in listed.items()} if isinstance(listed, dict) else {}
    )
    if tree.get("dirty") and not ran_on:
        return f"{made} on uncommitted changes it does not name"
    # A path differs from what the run read when it differs from the record's commit
    # and the run read the commit's, or from the content the record names for it.
    since = set(_git(top, "diff", "--name-only", "--no-renames", "-z", link.head))
    since |= set(_git(top, "ls-files", "-z", "--others", "--exclude-standard"))
    now = run_record.on_disk(
        Path(top), [name.encode("utf-8", "surrogateescape") for name in ran_on]
    )
    changed = {name for name in since if name not in ran_on}
    changed |= {
        name
        for name, blob in ran_on.items()
        if now[name.encode("utf-8", "surrogateescape")].decode("ascii") != blob
    }
    link.changed = sorted(changed)
    _place_configuration(link, current, ran_on)
    return None


def _git_attributes(top: str, revision: str, paths: bytes) -> dict[tuple[str, str], str]:
    found = git_worktrees.git_text(
        top,
        "check-attr",
        f"--source={revision}",
        "-z",
        "--stdin",
        "--all",
        errors="surrogateescape",
        stdin=paths,
    )
    if found.returncode or found.stderr:
        raise OSError(found.stderr.strip())
    fields = iter(found.stdout.split("\0")[:-1])
    return {
        (path, attribute): value
        for path, attribute, value in zip(fields, fields, fields, strict=True)
    }


def _gate_settings(top: str, revision: str) -> tuple[dict, dict[str, dict]]:
    config = tomllib.loads(_git(top, "show", f"{revision}:{GATE_CONFIG}")[0])
    config.pop("wrapper", None)  # Only the admission hook reads command matching rules.
    kinds = config.pop("kind", [])
    by_name = {}
    for kind in kinds:
        settings = dict(kind)
        name = settings.pop("name")
        settings.pop("commands", None)
        if not isinstance(name, str) or name in by_name:
            raise ValueError(f"invalid heavy gate kind: {name}")
        by_name[name] = settings
    return config, by_name


def _browser_package(top: str, revision: str) -> dict[str, object]:
    """What a browser run reads of `web/package.json` at `revision`: everything but its scripts,
    and of those the ones `BROWSER_SCRIPTS` reach, or every one when a script starts npm in a
    way this does not follow. Empty when the file cannot be read."""

    try:
        package = json.loads("\0".join(_git(top, "show", f"{revision}:{WEB_PACKAGE}")))
        scripts = dict(package.pop("scripts"))
        pending, reached = list(BROWSER_SCRIPTS), {}
        while pending:
            name = pending.pop()
            for run in (f"pre{name}", name, f"post{name}"):
                if run in scripts and run not in reached:
                    body = reached[run] = str(scripts[run])
                    started = _NPM_RUN.findall(body)
                    if len(started) != len(re.findall(r"\b(?:npm|npx|pnpm|yarn)\b", body)):
                        return {**package, "scripts": scripts}
                    pending += started
    except OSError, ValueError, TypeError, KeyError, AttributeError:
        return {}
    return {**package, "scripts": reached}


def _place_configuration(
    link: Link, current: Mapping[str, object], ran_on: Mapping[str, str]
) -> None:
    top, head = str(current["worktree"]), str(current["head"])
    listed = current.get("paths")
    uncommitted = ran_on.keys() | (listed.keys() if isinstance(listed, dict) else set())
    if WEB_PACKAGE in link.changed and WEB_PACKAGE not in uncommitted:
        link.package_unread = _browser_package(top, link.head) == _browser_package(top, head) != {}
    attr_files = [path for path in link.changed if PurePosixPath(path).name == ATTRIBUTES]
    if attr_files:
        # A dirty record names a blob but may never have written it to Git's object store.
        if any(PurePosixPath(path).name == ATTRIBUTES for path in uncommitted):
            link.unknown_inputs = attr_files[0]
            return
        paths = _git(top, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
        stdin = b"".join(path.encode("utf-8", "surrogateescape") + b"\0" for path in paths)
        try:
            before = _git_attributes(top, link.head, stdin)
            after = _git_attributes(top, head, stdin)
        except OSError, ValueError:
            link.unknown_inputs = attr_files[0]
            return
        affected_paths = {
            key[0] for key in before.keys() | after.keys() if before.get(key) != after.get(key)
        }
        link.changed = sorted(set(link.changed) | affected_paths)
    if GATE_CONFIG in link.changed:
        link.unknown_inputs = GATE_CONFIG
        if GATE_CONFIG in uncommitted:
            return
        try:
            shared_before, kinds_before = _gate_settings(top, link.head)
            shared_after, kinds_after = _gate_settings(top, head)
        except OSError, ValueError, TypeError, KeyError, IndexError:
            return
        changed = frozenset(
            name
            for name in kinds_before.keys() | kinds_after.keys()
            if kinds_before.get(name) != kinds_after.get(name)
        )
        if shared_before == shared_after and changed <= _KNOWN_KINDS:
            link.gate_kinds = changed
            link.unknown_inputs = None


def _step_gate_changed(kind: str, entry: Mapping[str, object], changed: frozenset[str]) -> bool:
    if not changed:
        return False
    if kinds := _command(entry).kinds:
        return not changed.isdisjoint(kinds)
    if kind == WEB and changed.intersection(_WEB_STATIC_KINDS):
        script = _npm_script(entry)
        if script is None or any(
            name in changed and script in scripts for name, scripts in _WEB_STATIC_KINDS.items()
        ):
            return True
    return not changed.isdisjoint(_STEP_KINDS.get(kind, ()))


def _order(links: list[Link]) -> list[Link]:
    """The newest first: records of the tree as it is now, then by when each finished.

    The order says which of two passes is named and nothing else: a record ends with its last
    step, so which of two runs of a step is later is a question for their own times (`_later`).
    """

    by_finish = sorted(links, key=lambda link: str(link.record.get("finished", "")), reverse=True)
    return sorted(by_finish, key=lambda link: (not link.newest, not link.copy))


@dataclass(frozen=True)
class BrowserRerun:
    """What of the browser suite a chain needs run again for its browser runs to count: with
    `whole` the whole suite, otherwise `specs`, by file name, none when it needs nothing."""

    whole: bool = False
    specs: frozenset[str] = frozenset()


def check(
    paths: Sequence[Path], tree: Path, required: Sequence[str] = (), handoff: str | None = None
) -> tuple[int, str, BrowserRerun | None]:
    """Whether a chain of records accepts `tree` as it is now, what to say, and what of the
    browser suite it needs run again; None for that when the chain was refused before it was
    judged step by step."""

    links, refusals, current = _links(paths, tree, handoff=handoff is not None)
    if refusals:
        return run_record.REFUSED, "refused: " + "; ".join(refusals), None
    if not current["head"]:
        return (
            run_record.REFUSED,
            f"refused: {current['worktree']} is not a Git working tree",
            None,
        )
    if not any(link.current for link in links):
        why = "; ".join(
            f"{link.path}: " + "; ".join(run_record.differences(link.tree, current))
            for link in links
        )
        return (
            run_record.REFUSED,
            f"refused: no record describes {tree} as it is now: {why}",
            None,
        )
    for link in links:
        if not link.newest and (unplaced := _place_earlier(link, current)) is not None:
            return run_record.REFUSED, f"refused: {unplaced}", None
    try:
        return _judge(_order(links), current, required, handoff)
    except ReachRefusedError as error:
        return run_record.REFUSED, f"refused: {error}", None
    except affected.DeclarationError as error:
        return (
            run_record.REFUSED,
            f"refused: the test modules a change reaches cannot be read, since {error}",
            None,
        )


def base_commit(top: str, base: str) -> str:
    """The commit a worker's task started from, which HEAD descends from and is not."""

    try:
        head = _git(top, "rev-parse", "HEAD")[0].strip()
        resolved = _git(top, "rev-parse", "--verify", "--end-of-options", base + "^{commit}")
    except OSError as error:
        raise ReachRefusedError(f"cannot read handoff range: {error}") from error
    commit = resolved[0].strip()
    if commit == head or not _ancestor(top, commit, head):
        raise ReachRefusedError(f"handoff base {base} must precede HEAD")
    return commit


def _handoff_paths(top: str, commit: str, current: Mapping[str, object]) -> list[str]:
    head = str(current["head"])
    if current["dirty"]:
        raise ReachRefusedError("handoff requires a clean checkout")
    try:
        return _git(top, "diff", "--name-only", "--no-renames", "-z", commit, head, "--")
    except OSError as error:
        raise ReachRefusedError(f"cannot read handoff range: {error}") from error


#: What shapes every page: its frame, the shared styles and the shell's sizes. A worker's own
#: pick of specs for such a change left three red files out of 167 chosen, and 37 failures out of
#: another, so the hand-off needs the suite.
_EVERY_SPEC = re.compile(
    r"web/index\.html|web/src/app/styles/.+|web/src/shared/lib/shellLayout\.ts"
    r"|desktop/startup_page\.js"
)


class _Handoff:
    """Worker obligations from the cumulative diff. Credit only steps the chain counts."""

    def __init__(self, top: str, base: str, paths: list[str], reach: Reach | None):
        self.commands = {"typos", "python tests/commit_subjects.py"}
        self.modules: set[str] = set()
        self.scripts: set[str] = set()
        self.related: set[str] = set()
        self.web_test = False
        #: The changed paths that reach nearly every spec, which no list picked by hand covers.
        self.everywhere = [path for path in paths if _EVERY_SPEC.fullmatch(path)]
        #: Passed test runs whose interpreter the record does not know, so they count for nothing.
        self.uncounted: list[str] = []
        if reach is not None:
            self.commands.add("mypy")
            self.modules.update(reach.select(paths))
            self.modules.difference_update(affected.left_to_integration(self.modules, paths))
            if not self.modules:
                self.commands.add("python tests/affected.py (empty selection)")
        if any(path.startswith(affected.WEB) for path in paths):
            self.scripts.update(("lint", "typecheck", "check:ui-system", "lint:dead"))
            root = Path(top)
            only_scripts = affected.only_scripts_changed(root, base, "HEAD")
            self.related.update(affected.web_files(paths, root, only_scripts=only_scripts))

    def credit(self, link: Link, entry: Mapping[str, object], ran: _Ran | None) -> None:
        argv = _argv(entry)
        if not argv or not entry.get("cwd"):
            return
        root = link.worktree(entry)
        where = _directory(entry)
        program = base_name(argv[0]).lower().removesuffix(".exe").removesuffix(".cmd")
        args = argv[1:]
        if where == _package(root, "web"):
            self.related.difference_update(_related_files(entry))
            if program == "npm":
                if args in (["test"], ["run", "test"]):
                    self.web_test = True
                elif args == ["run", "test:unit"]:
                    self.related.clear()
                elif args == ["run", "typecheck", "--", "--force"]:
                    self.scripts.discard("typecheck")
                elif len(args) == 2 and args[0] == "run":
                    self.scripts.discard(args[1])
            return
        if where != git_worktrees.canonical(root):
            return
        if program == "typos" and not args and entry["name"] == "typos":
            self.commands.discard("typos")
        if program == "mypy" and not args:
            self.commands.discard("mypy")
        if not re.fullmatch(r"python(?:\d+(?:\.\d+)?)?", program):
            return
        args = after_interpreter_options(args)
        options = argv[1 : len(argv) - len(args)]
        if {"-O", "-OO"}.intersection(options):
            return
        if (
            ran is not None
            and "unit_mode" in entry
            and entry["unit_mode"] != unit_environment.mode({})
            and _inherits_mode(options, args[:2] != ["-m", "unittest"])
        ):
            return
        if args == ["-m", "mypy"]:
            self.commands.discard("mypy")
        elif (
            len(args) == 1
            and args[0].replace("\\", "/").removeprefix("./") == "tests/commit_subjects.py"
        ):
            self.commands.discard("python tests/commit_subjects.py")
        elif ran is not None and ran.program is None and not os.path.dirname(argv[0]):
            self.uncounted.append(str(entry["name"]))
        elif (
            ran is not None
            and ran.program is not None
            and (
                args[:2] == ["-m", "unittest"]
                or args[0].replace("\\", "/").removeprefix("./")
                in {"tests/affected.py", "tests/parallel.py"}
            )
        ):
            if args[0].endswith("affected.py") and link.current:
                self.commands.discard("python tests/affected.py (empty selection)")
            self.modules = {name for name in self.modules if not ran.covers(name)}

    def missing(self, top: str) -> list[str]:
        if self.web_test:
            scripts = _test_expansion(top)
            self.scripts.difference_update(scripts)
            if "test:unit" in scripts:
                self.related.clear()
        return [
            *sorted(self.commands),
            *(f"npm run {name}" for name in sorted(self.scripts)),
            *(f"vitest related {name}" for name in sorted(self.related)),
            *sorted(self.modules),
        ]


def _attempt(link: Link, entry: Mapping[str, object]) -> tuple[datetime, datetime] | None:
    """Use the step's own interval, or its bounds in a single-step legacy record."""
    window = entry
    if "started" not in entry and "finished" not in entry:
        # An append creates its record on completion. Its start need not be
        # the earliest start in the file, so never mix step and record times.
        if len(link.record["steps"]) != 1:
            return None
        window = link.record
    try:
        start = datetime.fromisoformat(str(window.get("started")))
        raw_end = str(window.get("finished"))
        end = datetime.fromisoformat(raw_end)
    except ValueError:
        return None
    if start.tzinfo is None or end.tzinfo is None or start > end:
        return None
    # Legacy records round down to seconds. A start in the same second is ambiguous.
    if "." not in raw_end:
        end = end.replace(microsecond=999999)
    return start, end


def _later(
    link: Link, entry: Mapping[str, object], prior: Link, failure: Mapping[str, object]
) -> bool:
    first = _attempt(prior, failure)
    repeat = _attempt(link, entry)
    return first is not None and repeat is not None and repeat[0] > first[1]


def _launcher(link: Link, entry: Mapping[str, object]) -> str | None:
    argv = _argv(entry)
    if not argv:
        return None
    return _unit_program(argv[0], entry.get("cwd"), link.worktree(entry))


def _judge(
    links: list[Link], current: Mapping[str, object], required: Sequence[str], handoff: str | None
) -> tuple[int, str, BrowserRerun]:
    top = str(current["worktree"])
    web_names = Names(top)
    spec_reach = SpecReach(top)
    reach: Reach | None = None
    expected = None
    base = ""
    if handoff is not None:
        base = base_commit(top, handoff)
        paths = _handoff_paths(top, base, current)
        if any(path != "CLAUDE.md" and not path.startswith(".agents/rules/") for path in paths):
            reach = reach_for(top)
        expected = _Handoff(top, base, paths, reach)

    found: dict[tuple[str, ...], dict[str, str]] = {}

    def reached(link: Link, but: Callable[[str], bool] | None = None) -> dict[str, str]:
        nonlocal reach
        if reach is None:
            reach = reach_for(top)
        paths = tuple(path for path in link.changed if placed(path) and not (but and but(path)))
        if paths not in found:
            found[paths] = reach.reached(paths)
        return found[paths]

    # Each step as placed, and for an earlier record the path that touches it.
    plain: list[tuple[Link, Mapping[str, object], tuple[object, ...], str | None]] = []
    # What touches a step in `web/`, where changed files are all that does.
    web_changes: dict[int, list[str]] = {}
    runs: list[tuple[Link, Mapping[str, object], _Ran, dict[str, str]]] = []
    browsed: list[_Browsed] = []
    duplicate_inputs: list[tuple[Link, str]] = []
    duplicate_checked = False
    runtime = None
    # Mistyped commands their worker withdrew, which checked nothing either way.
    aside: list[str] = []
    # Runs of `tests/affected.py` that failed before they chose a module.
    unselected: list[tuple[Link, Mapping[str, object]]] = []
    for link in links:
        unplaced = next((path for path in link.changed if not placed(path)), link.unknown_inputs)
        for position, entry in enumerate(link.record["steps"]):
            if (why := failed_step.withdrawn(entry, link.logs())) is not None:
                aside.append(f"{entry['name']} exit={entry['exit']} ({why})")
                continue
            if _chose_nothing(entry, _log_text(link, entry)):
                unselected.append((link, entry))
                continue
            worktree = link.worktree(entry)
            placement = place(entry, worktree, link.logs())
            unknown = unplaced
            if unknown is None and _step_gate_changed(placement.kind, entry, link.gate_kinds):
                unknown = GATE_CONFIG
            if entry.get("release_stage"):
                if "windows/release.py" in link.changed:
                    unknown = "windows/release.py"
                elif "release-check" in link.gate_kinds:
                    unknown = GATE_CONFIG
                elif entry["release_stage"] == "web-build" and any(
                    path.startswith(WEB_BUILD) for path in link.changed
                ):
                    unknown = WEB_BUILD
            if placement.kind == UNITS:
                ran, changed = _touched_units(link, placement, unknown, reached)
                ran.coverage = placement.coverage
                if not entry.get("cwd"):
                    ran.program = None
                runs.append((link, entry, ran, changed))
                continue
            if placement.kind == BROWSER and (
                run := _browsed(link, entry, position, unknown, web_names, spec_reach)
            ):
                browsed.append(run)
                continue
            if link.current and placement.kind == NEWEST:
                # Of a copy only what reads the commit alone speaks for the tree judged.
                by_commit = not placement.filtered and commit_steps.by_commit(entry, worktree, top)
                touched = None if worktree == top or by_commit else _WHOLE_TREE_ONLY
            else:
                touched = _touched(link, placement, unknown, web_names, reached)
            if touched is not None and placement.kind == WEB and unknown is None:
                web_changes[id(entry)] = [
                    path for path in link.changed if reads(WEB, path, web_names, placement.scope)
                ]
            if "npm_runtime" in entry:
                if runtime is None:
                    runtime = run_record.node_versions()
                if runtime != entry["npm_runtime"]:
                    touched = "ran with another node or npm version"
                    web_changes.pop(id(entry), None)
            if placement.kind == WEB and touched is None:
                # The duplicate check in npm test also reads the Python suite.
                # Rerun that script alone when the rest of the web run still counts.
                args = _argv(entry)[1:]
                if args == ["run", "lint:dup"] or (
                    args in (["test"], ["run", "test"]) and "lint:dup" in _test_expansion(top)
                ):
                    outside = next(
                        (
                            path
                            for path in link.changed
                            if path.startswith(("tests/", "server/", "desktop/"))
                        ),
                        None,
                    )
                    if outside:
                        duplicate_inputs.append((link, outside))
                    elif entry["exit"] == 0:
                        duplicate_checked = True
            # Reading the same files does not make two commands interchangeable.
            # For example, mypy and lint-imports both take no arguments here.
            # Keep the name independent of the worktree's installation directory.
            argv = _argv(entry)
            program = _program_name(argv[0]) if argv else None
            key = (placement.kind, program, *identity(entry, worktree))
            if placement.kind == BROWSER and any(run_record.spec_arguments(argv)):
                # The suite parser set aside an unknown or ambiguous list. A
                # later run over the same file path need not read the same list.
                key += (link.path, position)
            if placement.filtered:
                # Never equate two missing observations, including in a
                # single record. The original failure must remain visible.
                known = placement.program and entry.get("cwd") and _known_mode(entry)
                key += (placement.program if known else (link.path, position),)
            plain.append((link, entry, key, touched))

    problems: list[str] = []
    if not duplicate_checked:
        for owner, path in duplicate_inputs:
            problems.append(f"{owner.path}: rerun npm run lint:dup in web, which reads {path}")
    counting: list[tuple[Link, Mapping[str, object]]] = []
    valid = {key for _, _, key, touched in plain if touched is None}
    tested = _tested_by_npm(plain, top)
    # The whole suite again when no record has a browser run, or when a touched one is weighed
    # whole, its list unread, so that no spec of it is known to be untouched.
    browser_whole = not browsed and not any(key[0] == BROWSER for _, _, key, _ in plain)
    passed_keys = {
        key for _, entry, key, touched in plain if touched is None and entry["exit"] == 0
    }
    selections = [
        tests
        for _, entry, key, touched in plain
        if key[0] == WEB
        and touched is None
        and entry["exit"] == 0
        and (tests := _vitest(entry, top))
    ]
    forms = {id(entry): _installed_tool(link, entry) for link, entry, _, _ in plain}
    # Selections of Vitest that count with what changed since run again beside them.
    carried: dict[int, str] = {}
    valid_forms = [
        form for _, entry, _, touched in plain if touched is None and (form := forms[id(entry)])
    ]
    for link, entry, key, touched in plain:
        if touched is None or key in valid:
            continue
        if any(form.covers(forms[id(entry)]) for form in valid_forms):
            continue
        if key[0] == WEB and (ran_then := _vitest(entry, top)):
            if any(ran.covers(ran_then) for ran in selections):
                continue
            if (
                ran_then.selected != "all"
                and entry["exit"] == 0
                and _run_again(web_changes.get(id(entry)) or [""], selections, top)
            ):
                carried[id(entry)] = f"{entry['name']} exit={entry['exit']}"
                continue
        by_npm_test = key[0] == WEB and _npm_script(entry) in tested
        if not by_npm_test and _owner_audit(key) not in passed_keys:
            problems.append(
                f"{link.path}: step {entry['name']} {touched}, and no record has it untouched"
                f"{_namesake(link, entry, key, plain)}"
            )
            browser_whole = browser_whole or key[0] == BROWSER
    decided: dict[tuple[object, ...], Link] = {}
    # Failures a later run of the same record answered: the code did not change between them.
    replaced: list[str] = []
    failed_keys = {key for _, entry, key, change in plain if change is None and entry["exit"]}
    for link, entry, key, touched in plain:
        if touched is not None and id(entry) not in carried:
            continue
        if entry["exit"] != 0:
            program = _launcher(link, entry)
            passes = [
                source
                for source, other, candidate, change in plain
                if change is None
                and other["exit"] == 0
                and (
                    (
                        program is not None
                        and candidate == key
                        and _launcher(source, other) == program
                    )
                    or ((form := forms[id(other)]) is not None and form.covers(forms[id(entry)]))
                )
                and _later(source, other, link, entry)
            ]
            if passes:
                if any(source is link for source in passes):
                    replaced.append(f"{entry['name']} exit={entry['exit']}")
                continue
        elif key not in failed_keys and decided.setdefault(key, link) is not link:
            continue
        counting.append((link, entry))

    # A run that chose no module tested nothing, on whatever interpreter, so what answers for it
    # is a later pass of the same selection, or of the whole suite; what a change reached of that
    # pass is judged below as of any other.
    answered: list[str] = []
    for link, entry in unselected:
        if any(
            step["exit"] == 0
            and ran.program is not None
            and (ran.units is None or _selection_words(step) == _selection_words(entry))
            and _later(source, step, link, entry)
            for source, step, ran, _ in runs
        ):
            answered.append(f"{entry['name']} exit={entry['exit']}")
        else:
            counting.append((link, entry))

    valid_runs = [ran for _, _, ran, _ in runs if ran.units is None or ran.units]
    for link, entry, this, touched_units in runs:
        same = [ran for ran in valid_runs if this.same_program(ran)]
        for unit, why in touched_units.items():
            if not any(ran.covers(unit) for ran in same):
                problems.append(
                    f"{link.path}: step {entry['name']} ran {unit}, which {why},"
                    " and no record ran it untouched"
                )
    covered: list[_Ran] = []
    repaired: dict[int, str] = {}
    for link in links:
        mine = [(entry, ran) for owner, entry, ran, _ in runs if owner is link]
        for entry, ran in mine:
            if entry["exit"] == 0:
                same = [other for other in covered if ran.same_program(other)]
                empty_selection = expected is not None and link.current and ran.units == frozenset()
                retry = any(
                    step["exit"] != 0
                    and ran.can_repair(other)
                    and _later(link, entry, source, step)
                    for source, step, other, _ in runs
                )
                if not empty_selection and not retry and _superseded(ran, same):
                    continue
            else:
                later = [
                    (source, other)
                    for source, step, other, _ in runs
                    if step["exit"] == 0
                    and other.can_repair(ran)
                    and _known_mode(entry)
                    and _known_mode(step)
                    and _later(source, step, link, entry)
                ]
                passed = [other for _, other in later]
                if ran.units != frozenset() and _superseded(_Ran(ran.units, frozenset()), passed):
                    if any(source is link for source, _ in later):
                        replaced.append(f"{entry['name']} exit={entry['exit']}")
                    continue
                if (why := _repaired(link, entry, ran, passed)) is not None:
                    repaired[id(entry)] = why
            counting.append((link, entry))
        covered += [ran for entry, ran in mine if entry["exit"] == 0]
    repeats = _browser_repeats(browsed)
    browser_problems, browser_counting, excused, rerun = _judge_browser(browsed, top)
    problems += browser_problems
    counting += browser_counting
    if browser_whole:
        rerun = BrowserRerun(whole=True)

    cases = _case_differences(browsed)
    if problems:
        return run_record.REFUSED, "\n".join(["refused: " + "; ".join(problems), *cases]), rerun
    by_entry = {id(entry): ran for _, entry, ran, _ in runs}
    inherited = {
        id(entry): what
        for owner, entry in counting
        if expected is not None
        and entry["exit"] not in (0, None)
        and (what := _on_base(owner, entry, by_entry.get(id(entry)), base))
    }
    code, said = _verdict(
        links,
        counting,
        required,
        excused,
        repaired,
        {**repeats, **inherited},
        replaced,
        [
            *cases,
            *(f"withdrawn, checked nothing: {step}" for step in aside),
            *(f"chose no module, then passed in a later run: {step}" for step in answered),
            *(f"counts with the changed files run again: {step}" for step in carried.values()),
        ],
    )
    if expected is not None and code == run_record.PASSED:
        for owner, entry in counting:
            if entry["exit"] == 0 or id(entry) in repaired or id(entry) in inherited:
                expected.credit(owner, entry, by_entry.get(id(entry)))
        missing = expected.missing(top)
        if expected.everywhere and (unseen := _not_browsed(top, browsed)):
            rerun = BrowserRerun(specs=frozenset(unseen))
            missing.append(
                f"the whole browser suite, which {expected.everywhere[0]} reaches: no record"
                f" passed {len(unseen)} of its specs, which --specs-out FILE lists for"
                " npm run test:browser:allowed -- --specs=FILE"
            )
        if missing:
            why = f"refused: incomplete handoff {handoff}..HEAD, missing " + ", ".join(missing)
            if expected.uncounted:
                why += (
                    f"; {', '.join(expected.uncounted)} counts for no test module: the gate looked"
                    " its interpreter up on PATH, and the record does not say which it found"
                )
            return run_record.REFUSED, said + "\n" + why, rerun
        said += f"\nhandoff {handoff}..HEAD passed"
    return code, said, rerun


def _on_base(link: Link, entry: Mapping[str, object], ran: _Ran | None, base: str) -> str | None:
    """What says that a failure is the one the base commit has, None when it is not known to be.

    The logs answer, read again here. A test a change since reached may fail otherwise now, so
    a failure in its module says nothing of the tree as it is.
    """

    proof = entry.get("on_base")
    if not isinstance(proof, dict) or proof.get("commit") != base:
        return None
    if ran is not None:
        selected = None if ran.units is None else len(ran.units)
        failed = failed_modules(_log_text(link, entry), _argv(entry), selected)
        if not failed or failed & ran.excluded:
            return None
    tree = link.worktree(entry)
    why, what = failed_step.differs_from_base(entry, link.logs(), tree, ran is not None)
    return None if why is not None else f"fails the same way on the base {base[:9]}: {what}"


def _owner_audit(key: tuple[object, ...]) -> tuple[object, ...] | None:
    """The same release audit with `--owner`, which checks all this one does and requires the
    owner's policy and guards besides; None for any other step and for that audit itself."""

    kind, program, words, *rest = key
    if not isinstance(words, tuple) or "audit" not in words or "--owner" in words:
        return None
    if not any(program_stem(str(word)) == "relkit" for word in words):
        return None
    return (kind, program, (*words, "--owner"), *rest)


def _namesake(
    link: Link,
    entry: Mapping[str, object],
    key: tuple[object, ...],
    plain: Sequence[tuple[Link, Mapping[str, object], tuple[object, ...], str | None]],
) -> str:
    """What tells a refused step from an untouched one of its name, whose command is another.

    Names were once cut with nothing to tell the commands apart, and a name can be given.
    """

    def name(step: Mapping[str, object]) -> str:
        return re.sub(r"-\d{1,3}$", "", str(step["name"]))

    for source, other, candidate, touched in plain:
        if source is link or touched is not None or name(other) != name(entry) or candidate == key:
            continue
        mine, theirs = _argv(entry)[1:], _argv(other)[1:]
        only = [word for word in mine if word not in theirs]
        extra = [word for word in theirs if word not in mine]
        return (
            f" ({source.path} has a step of that name with another command:"
            f" it lacks {' '.join(only[:3]) or 'nothing'}"
            f" and adds {' '.join(extra[:3]) or 'nothing'})"
        )
    return ""


def _touched(
    link: Link,
    placement: Placement,
    unplaced: str | None,
    web_names: Names,
    reached: Callable[..., dict[str, str]],
) -> str | None:
    """What touches a step that is not a unittest run, or None when it counts."""

    if link.newest:
        return None
    kind = placement.kind
    since = f"since {link.head}"
    if kind == NEWEST:
        return _WHOLE_TREE_ONLY
    if unplaced is not None:
        return f"may read {unplaced}, which changed {since} and which no rule places"
    if kind == COVERAGE:
        python = next(
            (
                path
                for path in link.changed
                if path != VULTURE_WHITELIST and reads(PYTHON, path, web_names)
            ),
            None,
        )
        if python is not None:
            return f"reads {python}, which changed {since}"
        readers = {
            module: why
            for module, why in reached(link, _web_source).items()
            if module not in affected.WHOLE_TREE
        }
        module, why = next(iter(readers.items()), (None, ""))
        return None if module is None else f"reads {module}, which {why} {since}"
    path = next(
        (path for path in link.changed if reads(kind, path, web_names, placement.scope)), None
    )
    return None if path is None else f"reads {path}, which changed {since}"


def _touched_units(
    link: Link,
    placement: Placement,
    unplaced: str | None,
    reached: Callable[[Link], dict[str, str]],
) -> tuple[_Ran, dict[str, str]]:
    """A unittest run's valid part, and each test it ran that a change reaches, with what reaches it."""

    program = placement.program
    if link.newest:
        return _Ran(placement.units, frozenset(), program), {}
    since = f"since {link.head}"
    if unplaced is not None:
        units = placement.units if placement.units is not None else frozenset({"tests"})
        why = f"{unplaced}, which no rule places, may reach {since}"
        return _Ran(frozenset(), frozenset(), program), dict.fromkeys(sorted(units), why)
    modules = reached(link)
    if placement.units is None:
        touched = {module: f"{why} {since}" for module, why in modules.items()}
    else:
        touched = {
            unit: f"{modules[module]} {since}"
            for unit in sorted(placement.units)
            if (module := module_of(unit)) in modules
        }
    return _Ran(placement.units, frozenset(modules), program), touched


@dataclass
class _Browsed:
    """A browser run: its record, the step, its place in the record, its words but its list, the specs its list named (None for the whole suite those words select), what
    touches every spec of it, each spec of it a change reaches, the specs that did not pass
    (None when it failed and its log does not say which), the clipboard specs its runner left
    out, and whether its log shows the `server` project ran."""

    link: Link
    entry: Mapping[str, object]
    position: int
    key: tuple[object, ...]
    specs: frozenset[str] | None
    whole: str | None = None
    touched: dict[str, str] = field(default_factory=dict)
    failed: frozenset[str] | None = frozenset()
    verified_specs: int = 0
    selection: tuple[int, int] | None = None
    completed: bool = False
    left_out: frozenset[str] = frozenset()
    served: bool = False

    def ran(self, spec: str) -> bool:
        """Whether this run ran `spec`, if its words select it: a spec of the `server` project
        exactly when its log shows that project ran."""

        return spec not in self.left_out and self.served == is_server_spec(spec)

    def ran_all_of(self, other: _Browsed) -> bool:
        """Whether, of the whole suite its words select, this run left out no spec `other` ran."""

        return self.left_out <= other.left_out and self.served == other.served

    def speaks_for(self, spec: str) -> bool:
        """Whether this run ran `spec` as it is now; one that failed it counts on its own."""

        return (
            self.whole is None
            and (self.specs is None or spec in self.specs)
            and self.ran(spec)
            and spec not in self.touched
        )

    def named_failures(self) -> frozenset[str] | None:
        if self.failed and all(
            self.ran(spec) and (self.specs is None or spec in self.specs) for spec in self.failed
        ):
            return self.failed
        return None

    def covers(self, other: _Browsed) -> bool:
        """Whether this run is a newer run of all the specs of `other`, each as it is now, which
        replaces it."""

        # A later record can contain an earlier step. An unlocalized failure on
        # unchanged inputs needs its own positive evidence in _browser_repeats.
        if self.whole is not None:
            return False
        if other.failed is None and other.whole is None:
            if not other.touched or not _later(self.link, self.entry, other.link, other.entry):
                return False
        elif not _newer(self, other):
            return False
        if other.specs is None:
            return self.specs is None and not self.touched and self.ran_all_of(other)
        return (self.specs is None or other.specs <= self.specs) and not (
            other.specs & self.touched.keys()
            or any(other.ran(spec) and not self.ran(spec) for spec in other.specs)
        )


def _suite_run(
    entry: Mapping[str, object], worktree: str
) -> tuple[tuple[object, ...], frozenset[str] | None] | None:
    """A browser step's words but its list, and the specs that list named, None for none; None
    for a step whose list `run` could not read, or with several, which stays one step whole."""

    words, where, lists = identity(entry, worktree)
    if not isinstance(words, tuple) or not isinstance(lists, tuple):
        return None
    if not lists:
        if any(run_record.spec_arguments(_argv(entry))):
            return None
        specs = None
    elif lists[0] == "--specs" and isinstance(lists[1], tuple):
        # The runner skips a line that starts with `#`, whatever path it names.
        lines = (str(line).strip() for line in lists[1])
        names = (line.replace("\\", "/").rsplit("/", 1)[-1] for line in lines if line[:1] != "#")
        specs = frozenset(name if name.endswith(SPEC) else name + SPEC for name in names if name)
    else:
        return None
    unlisted: tuple[object, ...] = words
    if unlisted[-1:] == ("--",):
        unlisted = unlisted[:-1]
    return (BROWSER, unlisted, where), specs


def _log_text(link: Link, entry: Mapping[str, object]) -> str:
    try:
        found = (link.logs() / str(entry.get("log", ""))).read_bytes()
    except OSError:
        return ""
    return found.decode("utf-8", errors="replace").replace("\r\n", "\n")


def _names(listed: str) -> set[str]:
    return set() if listed.strip() == "none" else {name.strip() for name in listed.split(",")}


def _left_out(text: str) -> set[str]:
    """The clipboard specs a run of the whole suite left out, by the first line that says so: the
    runner's, printed before any test runs."""

    found = _LEFT_OUT.search(text)
    return _names(found[1]) if found else set()


def _reported_failures(text: str) -> frozenset[str] | None:
    """The reporter's final list of specs that did not pass, when it knows the list."""

    said = [line for line in text.splitlines() if line.startswith(_SUMMARY)]
    found = _NOT_PASSED.fullmatch(said[-1]) if said else None
    if found is None:
        return None
    names = _names(found[2])
    return frozenset(names) if int(found[1]) == len(names) else None


def _browsed(
    link: Link,
    entry: Mapping[str, object],
    position: int,
    unplaced: str | None,
    web_names: Names,
    spec_reach: SpecReach,
) -> _Browsed | None:
    """A browser run as the chain weighs it, spec by spec; None for one weighed whole."""

    run = _browser_step(link, entry, position)
    if run is None or link.newest:
        return run
    since = f"since {link.head}"
    if unplaced is not None:
        run.whole = f"may read {unplaced}, which changed {since} and which no rule places"
        return run
    for path in link.changed:
        if not reads(BROWSER, path, web_names):
            continue
        if path == WEB_PACKAGE and link.package_unread:
            continue
        if TOOL_SETTINGS.fullmatch(path) and spec_reach.settings_reader(path) is None:
            continue
        reached: str | dict[str, str] = path
        if serves(path):
            why = f"runs on the real server, and {path} changed"
            reached = dict.fromkeys(spec_reach.server_specs(), why)
        elif path.startswith(WEB_TESTS):
            reached = spec_reach.reach(path)
        if isinstance(reached, str):
            loads = "" if reached == path else f" and which {reached} loads for every spec"
            run.whole = f"reads {path}, which changed {since}{loads}"
            return run
        for spec, why in reached.items():
            if run.ran(spec) and (run.specs is None or spec in run.specs):
                run.touched.setdefault(spec, f"{why} {since}")
    return run


def _unfiltered(run: _Browsed) -> bool:
    """Whether a run's words, but for its list, are the browser runner's own with no filter."""

    words = run.key[1]
    if not isinstance(words, tuple) or words[:2] != ("run", "test:browser:allowed"):
        return False
    return not words[2:] or (
        words[2:3] == ("--",)
        and all(re.fullmatch(r"--workers=[1-9]\d*", flag) for flag in words[3:])
    )


def _suite_specs(top: str, runs: Sequence[_Browsed], *, served: bool) -> set[str]:
    """The specs of the tree's suite, of the server project or of the rest, but those every one
    of `runs` says its runner left out. Without that line a run vouches for no exclusion."""

    paths = _git(top, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", SUITE)
    excluded = frozenset.intersection(*(run.left_out for run in runs)) if runs else frozenset()
    names = {
        name.removeprefix(SUITE) for name in paths if is_spec(name) and (Path(top) / name).is_file()
    }
    return {name for name in names - excluded if is_server_spec(name) == served}


def _not_browsed(top: str, runs: Sequence[_Browsed]) -> set[str]:
    """The specs of the suite that no run of the chain passed as they are now, under the runner's
    own words. Aside from them stand the server project's and those that write the system
    clipboard, which run only when asked for."""

    counted = [
        run
        for run in runs
        if _npm_script(run.entry) == "test:browser:allowed"
        and _unfiltered(run)
        and not run.served
        and (run.entry.get("exit") == 0 or run.failed)
    ]

    register = Path(top) / CLIPBOARD_SPECS
    text = register.read_text(encoding="utf-8") if register.is_file() else ""
    clipboard = set(_CLIPBOARD_SPEC.findall(text))

    def passed(run: _Browsed, spec: str) -> bool:
        return run.speaks_for(spec) and spec not in (run.failed or ())

    return {
        spec
        for spec in _suite_specs(top, (), served=False)
        if spec not in clipboard and not any(passed(run, spec) for run in counted)
    }


def _batches_cover(run: _Browsed, same: Sequence[_Browsed], top: str) -> bool:
    """Carry a stale suite only by newer, successful selections with no test filter."""

    if _npm_script(run.entry) != "test:browser:allowed" or not _unfiltered(run):
        return False
    batches = [
        other
        for other in same
        if _answers(other, run)
        and other.specs
        and other.whole is None
        and other.served == run.served
        and other.entry.get("exit") == 0
        and _npm_script(other.entry) == "test:browser:allowed"
    ]
    if not batches:
        return False
    # The old run's exclusions can have changed, so only the current batches' own count.
    needed = _suite_specs(top, batches, served=run.served)
    return bool(needed) and all(any(batch.speaks_for(spec) for batch in batches) for spec in needed)


def _different_modes(run: _Browsed, runs: Sequence[_Browsed]) -> str:
    """Show why otherwise suitable selections could not be combined."""

    alternatives = {
        str(other.key[1])
        for other in runs
        if other.key[2] == run.key[2] and other.key[1] != run.key[1]
    }
    if not alternatives:
        return ""
    return f"; different arguments: expected {run.key[1]}, saw " + ", ".join(
        sorted(alternatives)[:3]
    )


def _browser_selection(text: str) -> tuple[int, int] | None:
    """Selection at launch, before a possible interruption. Worker count is an allocation."""

    header = _LEFT_OUT.search(text)
    starts = _BROWSER_START.findall(text)
    if not header or len(starts) != 1:
        return None
    try:
        return int(starts[0]), int(header[0].split()[0])
    except ValueError:
        return None


def _finished_selection(text: str, selection: tuple[int, int]) -> bool:
    """Total alone describes the plan. Match the per-project outcomes from this step's log."""

    report = text.rpartition("\nProjects:\n")[2]
    projects, marker, tail = report.partition("\nTotal: ")
    if not marker:
        return False
    planned, files = selection
    if not re.fullmatch(rf"{planned} tests? in {files} files?", tail.partition("\n")[0]):
        return False
    if "\nSpecs not passed (0): none" not in tail:
        return False
    passed = project_files = 0
    seen: set[str] = set()
    for line in projects.splitlines():
        row = _PROJECT_RESULT.fullmatch(line)
        project = line.partition(":")[0]
        if (
            not row
            or project in seen
            or row[1] != (row[3] or "0")
            or len(row[1]) > len(str(planned))
            or len(row[2]) > len(str(files))
        ):
            return False
        tests, count = int(row[1]), int(row[2])
        if bool(tests) != bool(count) or count > min(files, tests):
            return False
        seen.add(project)
        passed += tests
        project_files += count
    # One file may participate in several projects.
    return passed == planned and project_files >= files > 0


def _browser_step(link: Link, entry: Mapping[str, object], position: int) -> _Browsed | None:
    found = _suite_run(entry, link.worktree(entry))
    if found is None:
        return None
    run = _Browsed(link, entry, position, *found)
    text = _log_text(link, entry)
    run.selection = _browser_selection(text)
    reported = _reported_failures(text)
    if entry.get("exit") != 0:
        run.failed = reported or None
    elif reported == frozenset() and (total := _BROWSER_TOTAL.findall(text)):
        run.verified_specs = int(total[-1])
        run.completed = run.selection is not None and _finished_selection(text, run.selection)
    run.left_out = frozenset(_left_out(text))
    run.served = _SERVER_RAN.search(text) is not None
    if run.specs is None and (selection := _NAMED_PROJECT_SPECS.search(text)):
        run.specs = frozenset(_names(selection[1]))
    return run


def _single_worker_key(run: _Browsed) -> tuple[tuple[object, ...], bool]:
    """The browser command without its worker count, and whether it explicitly uses one."""

    kind, words, where = run.key
    assert isinstance(words, tuple)
    options = iter(words)
    kept = []
    counts = []
    for word in options:
        flag, equal, value = str(word).partition("=")
        if flag in ("--workers", "-j"):
            counts.append(value if equal else next(options, None))
        else:
            kept.append(word)
    if len(counts) > 1:
        return run.key, False
    if kept[-1:] == ["--"]:
        kept.pop()
    return (kind, tuple(kept), where), counts == ["1"]


def _same_browser_snapshot(first: _Browsed, second: _Browsed) -> bool:
    return first.link.tree == second.link.tree and first.link.record.get(
        "tools"
    ) == second.link.record.get("tools")


def _after(run: _Browsed, earlier: _Browsed) -> bool:
    same_record = run.link is earlier.link
    if same_record and run.position <= earlier.position:
        return False
    started = run.entry.get("started")
    finished = earlier.entry.get("finished")
    if same_record and (not started or not finished):
        # Older records kept the completion order but not the time of each step.
        return True
    try:
        return datetime.fromisoformat(
            str(started or run.link.record.get("started"))
        ) > datetime.fromisoformat(str(finished or earlier.link.record.get("finished")))
    except TypeError, ValueError:
        return False


def _newer(run: _Browsed, other: _Browsed) -> bool:
    """Whether `run` started once `other` had ended, in another record: by their own times, since
    a step added later moves the end of a record and not that of the runs already in it. Runs
    side by side, or whose times are not known apart, are neither newer."""

    return run.link is not other.link and _after(run, other)


def _answers(run: _Browsed, other: _Browsed) -> bool:
    """Whether `run` can stand for what a change since has touched in `other`: a newer run, or one
    of the tree as it is now, whose inputs `other` never had, whichever ran first."""

    return _newer(run, other) or (run.link.newest and not other.link.newest)


def _known_overlap(first: _Browsed, second: _Browsed) -> bool:
    # Only a step's own times can establish an overlap. The window of a whole record may
    # include unrelated checks before or after its browser step.
    try:
        left_start, left_end, right_start, right_end = (
            datetime.fromisoformat(str(run.entry.get(key)))
            for run in (first, second)
            for key in ("started", "finished")
        )
        return left_start < right_end and right_start < left_end
    except TypeError, ValueError:
        return False


def _full_repeat(failed: _Browsed, runs: Sequence[_Browsed]) -> str | None:
    """With no failed names, require a completed replay of the exact selected command."""

    if failed.selection is None or _npm_script(failed.entry) != "test:browser:allowed":
        return None
    if failed.specs is not None and failed.selection[1] != len(failed.specs):
        return None
    for other in runs:
        if (
            other.completed
            and other.key == failed.key
            and other.specs == failed.specs
            and other.selection == failed.selection
            and other.left_out == failed.left_out
            and other.served == failed.served
            and other.entry.get("npm_runtime") == failed.entry.get("npm_runtime")
            and other.link.record.get("tools") == failed.link.record.get("tools")
            and (
                _same_browser_snapshot(failed, other)
                or not (failed.whole or failed.touched or other.whole or other.touched)
            )
            and _later(other.link, other.entry, failed.link, failed.entry)
            and not any(run is not other and _known_overlap(other, run) for run in runs)
        ):
            return f"full repeat {other.entry['name']} passed"
    return None


def _browser_repeats(runs: Sequence[_Browsed]) -> dict[int, str]:
    """A failure stays visible; its first comparable repeat can cover its named failed specs."""

    keys = [(run, *_single_worker_key(run)) for run in runs]
    caught: dict[int, str] = {}
    for failed, failed_key, _ in keys:
        if failed.failed is None:
            if outcome := _full_repeat(failed, runs):
                caught[id(failed.entry)] = outcome
            continue
        names = failed.named_failures()
        if names is None or failed.whole is not None:
            continue
        attempts = [
            (repeat, single)
            for repeat, key, single in keys
            if (repeat.key == failed.key or (single and key == failed_key))
            and _same_browser_snapshot(failed, repeat)
            and _after(repeat, failed)
            and all(repeat.speaks_for(spec) for spec in names)
        ]
        count = len(names)
        unverified = [attempt for attempt, _ in attempts if attempt.verified_specs < count]
        for repeat, single in attempts:
            if repeat.verified_specs < count or any(
                not _after(other, repeat) for other in unverified
            ):
                continue
            if any(other is not repeat and _known_overlap(repeat, other) for other in runs):
                continue
            qualifier = "single-worker " if single else ""
            caught[id(failed.entry)] = f"unstable: {qualifier}repeat {repeat.entry['name']} passed"
            break
    return caught


_CASES = re.compile(r"^Cases: \d+ in logs/(browser-cases-[\w.-]+\.json)$", re.MULTILINE)
#: How many differences of one pair of runs `check` names; `run_record.py cases` names all.
_CASES_NAMED = 20


def _case_file(run: _Browsed) -> Path | None:
    """Where a browser run kept its tests, None for one that ended early or was made before it did."""

    found = _CASES.findall(_log_text(run.link, run.entry))
    return run.link.logs() / found[-1] if found else None


def _case_differences(runs: Sequence[_Browsed]) -> list[str]:
    """How the tests of each browser run differ from the last earlier run of any of its specs."""

    said: list[str] = []
    for run in runs:
        new = _case_file(run)
        earlier = [
            other
            for other in runs
            if other is not run
            and _single_worker_key(other)[0] == _single_worker_key(run)[0]
            and other.served == run.served
            and (other.specs is None or run.specs is None or other.specs & run.specs)
            and _after(run, other)
        ]
        # The last one: none of the others ran after it.
        before = next(
            (one for one in earlier if not any(_after(other, one) for other in earlier)), None
        )
        if new is None or before is None:
            continue
        pair = (
            f"tests of {run.entry['name']} in {run.link.path} against {before.entry['name']}"
            f" in {before.link.path}"
        )
        old = _case_file(before)
        if old is None:
            said.append(f"{pair}: not compared, the earlier run kept no list of its tests")
            continue
        lines: list[str] = []
        whole = run.specs is None and before.specs is None
        code = browser_cases.compare(old, new, lines.append, whole_files=whole)
        if code == browser_cases.SAME:
            continue
        said.append(f"{pair}:")
        said += [f"  {line}" for line in lines[:_CASES_NAMED]]
        if len(lines) > _CASES_NAMED:
            said.append(
                f"  and {len(lines) - _CASES_NAMED} more lines:"
                f" python tests/run_record.py cases {old} {new}"
            )
    return said


def single_record_browser_repeats(path: Path, record: dict) -> dict[int, str]:
    """The same browser repeat rule when `check` has only one exact record."""

    link = Link(path, record, newest=True)
    return _browser_repeats(
        [
            run
            for position, entry in enumerate(record["steps"])
            if place(entry, link.worktree(entry), link.logs()).kind == BROWSER
            and (run := _browser_step(link, entry, position)) is not None
        ]
    )


def failed_browser_specs(path: Path, record: dict, name: str) -> tuple[frozenset[str], str]:
    """The known failing spec names of one browser step in an exact record."""

    link = Link(path, record, newest=True)
    for position, entry in enumerate(record["steps"]):
        if entry["name"] != name:
            continue
        if place(entry, link.worktree(entry), link.logs()).kind != BROWSER:
            return frozenset(), f"step {name} is not a recorded browser run"
        if (run := _browser_step(link, entry, position)) and (specs := run.named_failures()):
            if all(
                PurePosixPath(spec).name == spec and spec.endswith(SPEC) and "\\" not in spec
                for spec in specs
            ):
                return specs, ""
        return frozenset(), f"step {name} does not name which browser specs failed"
    return frozenset(), f"the record has no step {name}"


def _judge_browser(
    runs: Sequence[_Browsed], top: str
) -> tuple[list[str], list[tuple[Link, Mapping[str, object]]], set[int], BrowserRerun]:
    """The problems browser runs leave, the runs that count, those whose exit is set aside, and
    what of the suite the problems need run again.

    A run a newer one of all its specs untouched replaces does not count. Every other run needs,
    for each spec of it a change reaches, a run of the same words that ran that spec untouched, a
    newer one when the spec failed in it; a run touched as a whole needs that for all its specs. A
    run that ran a spec untouched and failed it counts with that failure. A run
    counts for the specs it ran untouched, and its failure is set aside when every spec that did
    not pass in it is one a change since reaches. What a problem needs run again is each spec it
    names, and the whole suite for a run of the whole suite touched as a whole.
    """

    problems: list[str] = []
    counting: list[tuple[Link, Mapping[str, object]]] = []
    excused: set[int] = set()
    again: set[str] = set()
    whole = False

    def exists(spec: str) -> bool:
        return (Path(top) / SUITE / spec).is_file()

    for run in runs:
        same = [other for other in runs if other is not run and other.key == run.key]
        if any(
            other.covers(run) and not (run.failed and _same_browser_snapshot(run, other))
            for other in same
        ):
            continue
        name = run.entry["name"]
        if run.whole is not None:
            if run.specs is None:
                missing = not any(
                    other.whole is None and other.specs is None and other.ran_all_of(run)
                    for other in same
                ) and not _batches_cover(run, same, top)
                whole = whole or missing
            else:
                unrun = {
                    spec
                    for spec in run.specs
                    if run.ran(spec)
                    and exists(spec)
                    and not any(other.speaks_for(spec) for other in same)
                }
                again |= unrun
                missing = bool(unrun)
            if missing:
                problems.append(
                    f"{run.link.path}: step {name} {run.whole}, and no record has it untouched"
                    f"{_different_modes(run, runs)}"
                )
            continue
        failed = run.failed
        unspoken = []
        for spec, why in sorted(run.touched.items()):
            fell = failed is None or spec in failed
            if exists(spec) and not any(
                other.speaks_for(spec) and (not fell or _answers(other, run)) for other in same
            ):
                again.add(spec)
                unspoken.append(
                    f"{spec}, which {why}" + (" and did not pass in it" if fell else "")
                )
        if unspoken:
            more = f"; and {len(unspoken) - 5} more" if len(unspoken) > 5 else ""
            problems.append(
                f"{run.link.path}: step {name} ran specs that no record ran untouched since:"
                f" {'; '.join(unspoken[:5])}{more}{_different_modes(run, runs)}"
            )
        if run.specs is not None and run.specs <= run.touched.keys():
            continue
        counting.append((run.link, run.entry))
        if run.entry.get("exit") != 0 and failed is not None and failed <= run.touched.keys():
            excused.add(id(run.entry))
    rerun = BrowserRerun(whole=True) if whole else BrowserRerun(specs=frozenset(again))
    return problems, counting, excused, rerun


def _known_mode(entry: Mapping[str, object]) -> bool:
    """Legacy passes may carry untouched tests but cannot establish a repair."""
    mode = entry.get("unit_mode")
    return isinstance(mode, str) and re.fullmatch("[0-9a-f]{64}", mode) is not None


def _repaired(link: Link, entry: Mapping[str, object], ran: _Ran, newer: list[_Ran]) -> str | None:
    """What makes a finished run that failed count, None while something of it is still due.

    Its log accounts for each failure, so every other module of it passed, and stands as one of
    a passed run does. `newer` runs owe the modules that failed and, of those it ran, the ones a
    change reached since.
    """

    if (
        entry["exit"] != 1
        or not newer
        or {"-f", "--failfast", "-c", "--catch"}.intersection(_argv(entry))
    ):
        return None
    selected = None if ran.units is None else len(ran.units)
    failed = failed_modules(_log_text(link, entry), _argv(entry), selected)
    if not failed or (ran.units is not None and not failed <= ran.units):
        return None
    own = None if ran.units is None else {module_of(unit) for unit in ran.units}
    due = failed | {module for module in ran.excluded if own is None or module in own}
    if not all(any(other.covers(module) for other in newer) for module in due):
        return None
    said = "failed modules and affected tests passed since"
    if unstable := sorted(failed - ran.excluded):
        said += f"; nothing {', '.join(unstable)} reads changed, so look there for what is unstable"
    return said


def _superseded(ran: _Ran, newer: list[_Ran]) -> bool:
    """Whether newer runs cover every test this run's valid part covers."""

    if ran.units is None:
        return any(other.units is None and other.excluded <= ran.excluded for other in newer)
    return all(
        any(other.covers(unit) for other in newer)
        for unit in ran.units
        if module_of(unit) not in ran.excluded
    )


def _verdict(
    links: list[Link],
    counting: list[tuple[Link, Mapping[str, object]]],
    required: Sequence[str],
    excused: Collection[int] = (),
    repaired: Mapping[int, str] | None = None,
    repeats: Mapping[int, str] | None = None,
    replaced: Sequence[str] = (),
    cases: Sequence[str] = (),
) -> tuple[int, str]:
    repeated = repeats or {}
    mended = repaired or {}

    def said(entry: Mapping[str, object]) -> str:
        repeat = repeated.get(id(entry))
        return (
            f"{entry['name']} exit={entry['exit']}"
            + (f" tests={entry['tests']}" if "tests" in entry else "")
            + (" (the tree changed while it ran)" if run_record.TREE_CHANGED in entry else "")
            + (f" ({repeat})" if repeat else "")
            + (" (each spec that did not pass ran since)" if id(entry) in excused else "")
            + (f" ({mended[id(entry)]})" if id(entry) in mended else "")
        )

    def failed_aside(entry: Mapping[str, object]) -> bool:
        return entry["exit"] != 0 and (
            id(entry) in excused or id(entry) in mended or id(entry) in repeated
        )

    lines = []
    for link in links:
        counts = [entry for owner, entry in counting if owner is link]
        mine = [said(entry) for entry in link.record["steps"] if any(entry is c for c in counts)]
        changed = len(link.changed)
        where = (
            "the tree as it is now"
            if link.newest
            else "another clean copy of the same commit"
            if link.copy
            else f"{changed} path{'' if changed == 1 else 's'} changed since,"
            " none an input of what counts"
        )
        lines.append(
            f"  {link.path} made in {link.tree.get('worktree')} at {link.head}, {where}:"
            f" {', '.join(mine) or 'nothing counts'}"
        )
    names = {str(entry["name"]) for _, entry in counting}
    missing = [name for name in dict.fromkeys(required) if name not in names]
    if missing:
        return run_record.REFUSED, (
            f"refused: no step that counts in the chain is named {', '.join(missing)},"
            " which this check requires; what counts:\n" + "\n".join(lines)
        )
    head = f"accepted: a chain of {len(links)} records, the newest at {links[0].head}:\n"
    failed = [
        str(entry["name"]) + (" (required)" if entry["name"] in required else "")
        for _, entry in counting
        if entry["exit"] != 0 and not failed_aside(entry)
    ]
    if not counting:
        failed = ["no step ran"]
    body = head + "\n".join(lines) + "\n"
    if replaced:
        body += f"failed, then passed in a later run of the same step: {', '.join(replaced)}\n"
    body += "".join(f"{line}\n" for line in cases)
    if failed:
        return run_record.FAILED, body + f"failed: {', '.join(failed)}"
    return run_record.PASSED, body + "passed"
