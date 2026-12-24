"""Name the test modules a change reaches, and run them.

    python tests/affected.py [RANGE | --staged] [--list] [--why] [--with-slow] [--jobs N]

RANGE is what `git diff` takes, such as `HEAD~1..HEAD` after a commit; `--staged`
reads the index; with neither, the working tree against `HEAD`, untracked files
included. Without `--list` the modules run from the repository root and the exit
code is the run's. A module of `SLOW`, which takes over a minute, is left to the
whole suite that integration runs unless the change edits that module's own file:
the run names each one it leaves out, with its reason, on a line of its own that
starts `left to integration:`, and `--with-slow` keeps them in the selection.
The selection is what runs, the modules left out not counted. A selection of a
quarter of the test modules or fewer runs in
one `python -m unittest` and takes no lease, as any targeted run. A larger one is
a heavy run: it runs through `tests/parallel.py`, which takes a lease at the
machine's heavy-process gate wanting `--jobs` processes at once and runs the share
the gate gives. `--jobs 1` runs it in one `python -m unittest` instead, under a
lease of the kind the whole suite in one process takes. In an agent's session a
run that finds no room exits 75 at once, saying why; `HEAVY_GATE_WAIT=1` waits.
A heavy selection that holds the check of the answers the web reads (`CONTRACT`)
runs that module alone first and stops when it fails: a changed answer asks for new
fixtures, and with those the rest would run again.

A test module is reached when:

- it imports a changed module of `server/` or `tests/`, directly or through
  other modules. The import graph is grimp's, the one `lint-imports` checks, and
  it is built from the working tree, so for an old range it is today's graph. A
  changed package `__init__` reaches whatever imports any module under it,
  because every such import runs it;
- it, or a helper under `tests/` it imports, names a changed file that is not
  in the graph (a document, a fixture, `valkama.py`, a deleted module): by its
  repository path anywhere in its text, by a string that ends in the file's name,
  or by a string that is the file's directory, two levels deep or more. Path
  parts joined with `/` or `,` between strings count as one string;
- it, or a helper under `tests/` it imports, declares a directory the changed
  file is under, Python or not, in `READS_DIRECTORIES`: a tuple of repository
  directories written as literals, such as `READS_DIRECTORIES = ("docs",)`, for
  the directories it reads whole. Such a test names no file of the directory and
  may build its path from parts, so the rules above do not see it. The
  declaration is read from the text, not by importing the module; a declaration
  that is no such tuple, or a file that does not parse, stops the selection with
  `DeclarationError`, naming the file. `tests/test_affected_readers.py` says
  which reads it holds to a declaration and which it cannot see. The other way
  round, a module that names a file or a directory of the repository and reads it
  only in a tree of its own, such as a document it writes into a made-up
  repository, lists that path in `NAMES_ONLY`, written the same way: its text then
  names nothing at or under it. The same test holds each such path to be opened
  nowhere in the module by a path built from `__file__`;
- it imports a module of a package whose own file imports a changed module: Python runs
  the package's file first;
- its text, or that of a helper under `tests/` it imports, spells a changed module
  out, as `server.app_shell` or as `from server import app_shell`, in a string for a
  process it starts or a patch it makes: that counts as an import of it;
- it is one of `STARTS_PROGRAM`, which start `valkama.py`, or imports one, and that
  program imports a changed module, directly or through others;
- it imports the module that reads a changed data file as it is imported
  (`READ_ON_IMPORT`);
- it is one of `SURFACES`, which run on every change under `server/`, or of
  `WHOLE_TREE`, which run on every change of a file that is not Python.

A change under `web/`, other than `web/dist`, is printed as the command that covers it,
`npx vitest related`, which follows the web's own module graph, or, when that line is too
long for Windows, `npm run test:unit:files -- --related --files=FILE`, which runs the same
over the list this script writes; this script does not run node. Vitest runs its whole suite for a changed `package.json` or a changed
configuration of it or of Vite, so for one of those the command is
`npm run test:unit`, which takes a lease for that suite. A change of
`web/package.json` that leaves everything but its `scripts` as it was is no such
change: only the web's modules that read that file see it, and the command names
those instead. Browser specs are not selected at all: they are chosen by what
they premise, a route, a fixture or a page helper, not by what they import. Nor
does this replace the gates a stage or a release runs: it is the targeted run
between commits.
"""

from __future__ import annotations

import argparse
import ast
import functools
import hashlib
import io
import json
import re
import subprocess
import sys
from collections.abc import Callable, Iterable, Mapping, Sequence
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

try:
    import grimp
except ModuleNotFoundError as missing:
    if __name__ != "__main__":
        raise
    # Before any module is chosen, so a record of this run holds no test of it.
    sys.exit(
        f"tests/affected.py: {missing} in {sys.executable}: run it on the Python of the"
        " checkout's .venv, which requirements-dev.txt describes"
    )

from server import git_worktrees

#: The packages of the graph: the server and its tests, as `[tool.importlinter]`
#: names the first. `valkama.py` is a module of its own that grimp does not take,
#: so it is reached by name.
PACKAGES = ("server", "tests")

#: The module of `SURFACES` a change of an answer turns red until its fixtures are written
#: again, in seconds, where the rest of a heavy selection takes minutes.
CONTRACT = "tests.test_web_contract_fixtures"

#: Modules that hold a whole surface of the server against a list of their own,
#: so an addition anywhere under `server/` turns them red whatever it imports.
SURFACES: Mapping[str, str] = {
    "tests.test_planning_work_model_surfaces": (
        "holds every MCP tool, planning HTTP path, exact-space path and streamed view"
        " to the calls it makes"
    ),
    "tests.test_planning_api": (
        "holds every declared planning HTTP path to its own list, and an exact read's"
        " full record to the fields it always had"
    ),
    CONTRACT: (
        "holds every answer the web reads to the fixtures committed under web/tests/fixtures/server"
    ),
    "tests.test_planning_label_edits": (
        "holds every history action the server writes to the list the web's card reads"
    ),
}

#: Modules that read every tracked file but Python, so any other change reaches them.
WHOLE_TREE: Mapping[str, str] = {
    "tests.test_removed_tool_names": "looks for a removed tool's name in every file but Python",
}
#: Data files outside `server/` that a module of it reads as it is imported, with that module:
#: whatever imports the module has read the file. `tests/placed_reads.py` holds the tests to it.
READ_ON_IMPORT: Mapping[str, str] = {
    "desktop/listener_port.json": "server.ops.configuration",
}
#: The program at the root, which grimp does not take, and the test modules, and helpers whose
#: importers count with them, that start it from this checkout: no import of theirs says what it loads. `tests/placed_reads.py` holds every
#: test to this list; a module that only names the program, as most that do, is not on it.
PROGRAM = "valkama.py"
STARTS_PROGRAM: Mapping[str, str] = dict.fromkeys(
    (
        "tests.commit_fixtures",
        "tests.test_agent_probes",
        "tests.test_agent_probes_judge",
        "tests.test_cli",
        "tests.test_hooks",
        "tests.test_hooks_codex",
        "tests.test_hooks_statusline",
        "tests.test_isolated",
        "tests.test_launcher_queries",
        "tests.test_mcp_surface",
        "tests.test_on_demand",
        "tests.test_ops_git_hook",
        "tests.test_release",
        "tests.test_server",
        "tests.test_transcripts",
    ),
    f"starts {PROGRAM}",
)

#: Modules that take over a minute each, with what makes them long. A targeted run
#: leaves one to integration, whose whole suite runs it, unless the change edits its
#: own file; a worker then learns of a break in it from the integrator. A list, not a
#: threshold read from the timings `tests/parallel.py` keeps: those are untracked and
#: differ by machine, and the selection is the same everywhere.
SLOW: Mapping[str, str] = {
    **dict.fromkeys(
        (
            "tests.test_record_chain",
            "tests.test_record_chain_browser",
            "tests.test_record_chain_packages",
            "tests.test_record_chain_specs",
            "tests.test_record_chain_units",
        ),
        "judges chains of records on real repositories, about a minute, and a change of the"
        " chain reaches all five",
    ),
    "tests.test_agent_probes": (
        "runs the probe runner against a built profile and a fake client, about 160 s"
    ),
    "tests.test_usage_reread": "reads stale usage runs again pass by pass, about 70 s",
}
#: The seconds past which a module not in `SLOW` earns a note, never a failure.
SLOW_SECONDS = 60.0
#: Each module's seconds in the last run of `tests/parallel.py` here, which that runner
#: keeps. Read here rather than through `tests.parallel`, whose import runs the `tests`
#: package and so moves the environment the run started here inherits.
DURATIONS = ROOT / ".cache" / "test-durations.json"

#: Past this share of the test modules a selection is no longer a targeted run:
#: two such runs at once fail timing-sensitive tests that pass alone, which is
#: what the machine's heavy-process gate is for.
HEAVY_SHARE = 0.25
#: The gate's kind for a heavy selection run in one process, the whole suite's in one
#: process: `tests.WHOLE_SUITE_KIND`, held equal by a test. Not imported from there:
#: importing the `tests` package moves the environment that the run started here inherits.
HEAVY_SELECTION_KIND = "unittest-suite"
#: The runner of a heavy selection in several processes, run as a script.
PARALLEL = ROOT / "tests" / "parallel.py"

#: The name of a module's declaration of the directories it reads whole.
DECLARATION = "READS_DIRECTORIES"
#: The name of its declaration of the paths its text names and it never reads here.
UNREAD_DECLARATION = "NAMES_ONLY"
#: Of the packages of the repository only the web's is read here, and its committed build is left out by name.
NAMES_ONLY = ("desktop/package.json", "web/dist")

WEB = "web/"
WEB_BUILD = "web/dist/"
WEB_PACKAGE = "web/package.json"
#: The longest line of the web's command given whole: under the 8191 characters of `cmd`, with
#: room for what npx puts before it.
WEB_LINE_LIMIT = 7000

#: The files a change of which makes `vitest related` run the whole suite: the default of
#: Vitest's `forceRerunTriggers`, which `web/vitest.config.ts` leaves as it is.
_RERUNS_VITEST = re.compile(r"(?:.*/)?(?:package\.json|(?:vitest|vite)\.config\.[^/]*)")
_WEB_MODULES = (".ts", ".mts", ".js", ".mjs", ".vue")
#: A string that is the web's own `package.json`, by a path or alone, and not a package's, as
#: `eslint/package.json` is.
_OWN_PACKAGE = re.compile(
    r"""['"](?:(?:[^'"\n]*(?:[^\w'"\n-]|\bweb))?/)?package\.json['"]"""
    r"""|`[^`\n]*(?:[^\w`\n-]|\bweb)/package\.json`"""
)
_DOTTED = re.compile(r"(?<![\w.])server(?:\.\w+)+")
_FROM = re.compile(r"\bfrom (server(?:\.\w+)*) import ([\w, ]+)")
_JOINED = re.compile(r"[\"']\s*[/,]\s*[\"']")
_STRING = re.compile(r"\"([^\"\\\n]*)\"|'([^'\\\n]*)'")


def is_test_module(module: str) -> bool:
    return module.startswith("tests.") and module.rsplit(".", 1)[-1].startswith("test_")


def compared(revisions: str | None, *, staged: bool) -> str:
    """What `git diff` is given for the range, the index or the working tree."""

    return "--cached" if staged else revisions or "HEAD"


def changed_files(revisions: str | None, *, staged: bool) -> list[str]:
    """The repository paths a range, the index or the working tree changes.

    A rename is its two paths, so the old name still reaches what named it.
    """

    top = Path(_git("rev-parse", "--show-toplevel").rstrip("\r\n"))
    if top.resolve() != ROOT.resolve():
        raise SystemExit(f"{ROOT} is not the checkout root ({top})")
    words = compared(revisions, staged=staged)
    found = [_git("diff", "--name-only", "--no-renames", "-z", words)]
    if not staged and not revisions:
        found.append(_git("ls-files", "--others", "--exclude-standard", "-z"))
    return sorted({path for listing in found for path in listing.split("\0") if path})


def _git(*arguments: str, root: Path | None = None) -> str:
    result = git_worktrees.git_text(str(root or ROOT), *arguments)
    if result.returncode != 0:
        raise SystemExit(f"git {' '.join(arguments)}: {result.stderr.strip()}")
    return result.stdout


def build_graph() -> grimp.ImportGraph:
    """The import graph of the packages, with two loads grimp does not count as imports."""

    graph = grimp.build_graph(*PACKAGES, cache_dir=None)
    link_packages(graph)
    link_spelled(graph, test_sources())
    return graph


def link_packages(graph: grimp.ImportGraph) -> None:
    """Let each module import the package it stands in when that package's own file imports.

    Python runs `a/b/__init__.py` before `a.b.c`, so a test of `a.b.c` alone loads what the
    package imports. One whose file imports nothing adds nothing but edges, and is left out.
    """

    for package in sorted(graph.modules):
        if children := graph.find_children(package):
            if package not in PACKAGES and graph.find_modules_directly_imported_by(package):
                for child in children:
                    graph.add_import(importer=child, imported=package)


def spelled_modules(text: str) -> set[str]:
    """Every dotted name under `server` a text holds, as `server.a.b` or `from server.a import b`."""

    found = set(_DOTTED.findall(text))
    for package, names in _FROM.findall(text):
        found.update(f"{package}.{name.strip()}" for name in names.split(","))
    return found


def link_spelled(graph: grimp.ImportGraph, sources: Mapping[str, str]) -> None:
    """Add an import of each module of the graph a test source spells out and does not import."""

    for source, text in sources.items():
        holder = module_of(source)
        if holder is None or holder not in graph.modules:
            continue
        imported = graph.find_modules_directly_imported_by(holder)
        for name in spelled_modules(text):
            # `server.a.b.Class` spells the module it stands in.
            while name and name not in graph.modules:
                name = name.rpartition(".")[0]
            if name not in {"", "server", *imported}:
                graph.add_import(importer=holder, imported=name)


def test_sources(root: Path = ROOT) -> dict[str, str]:
    """Every Python file under `tests/`, by repository path, with its text."""

    return {
        path.relative_to(root).as_posix(): path.read_text(encoding="utf-8")
        for path in sorted((root / "tests").rglob("*.py"))
        if "__pycache__" not in path.parts
    }


def module_of(path: str) -> str | None:
    """The module a Python path of the graph's packages is, or None."""

    pure = PurePosixPath(path)
    if pure.suffix != ".py" or pure.parts[0] not in PACKAGES:
        return None
    parts = list(pure.with_suffix("").parts)
    if parts[-1] == "__init__":
        parts.pop()
    return ".".join(parts)


class DeclarationError(ValueError):
    """A module's `READS_DIRECTORIES` or `NAMES_ONLY` cannot be read; the message names the module."""


def declared_directories(text: str) -> tuple[str, ...]:
    """The directories a module's source declares in `READS_DIRECTORIES`, empty when none.

    Read from the module's top level without running it, so the value is a tuple
    of string literals, each a directory under the repository written as Git
    writes it: `docs/guides`, never `docs/`, `.`, `./docs` or `/docs`. Anything
    else raises ValueError, and a text that does not parse SyntaxError.
    """

    return _declared(text, DECLARATION, "directory")


def names_only(text: str) -> tuple[str, ...]:
    """The files and directories a module's source declares in `NAMES_ONLY`, read the same way."""

    return _declared(text, UNREAD_DECLARATION, "path")


def _declared(text: str, declaration: str, kind: str) -> tuple[str, ...]:
    if declaration not in text:
        return ()
    for node in ast.parse(text).body:
        if isinstance(node, ast.Assign):
            targets, value = node.targets, node.value
        elif isinstance(node, ast.AnnAssign) and node.value is not None:
            targets, value = [node.target], node.value
        else:
            continue
        if not any(isinstance(target, ast.Name) and target.id == declaration for target in targets):
            continue
        try:
            found = ast.literal_eval(value)
        except ValueError, TypeError:
            # TypeError: a literal Python cannot build, such as a set of lists.
            found = None
        if not isinstance(found, tuple) or not all(isinstance(item, str) for item in found):
            raise ValueError(f"{declaration} is a tuple of string literals, line {node.lineno}")
        for directory in found:
            parts = directory.split("/")
            if "\\" in directory or any(part in {"", ".", ".."} for part in parts):
                raise ValueError(
                    f"{declaration} names {directory!r}, which is not a {kind} under the"
                    f" repository as Git writes it, line {node.lineno}"
                )
        return found
    return ()


@functools.cache
def program_imports(root: Path) -> frozenset[str]:
    """The modules of `server/` that `PROGRAM` imports, in whichever branch of it."""

    try:
        tree = ast.parse((root / PROGRAM).read_text(encoding="utf-8"))
    except OSError:
        return frozenset()
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            found.add(node.module)
            found.update(f"{node.module}.{alias.name}" for alias in node.names)
    return frozenset(name for name in found if name.startswith("server"))


def under(path: str, directory: str) -> bool:
    """Whether `path` is under `directory`."""

    return path.startswith(directory + "/")


class _Naming:
    """What one source names: its text, and its strings with joined parts joined."""

    def __init__(self, text: str) -> None:
        self.text = text
        strings: set[str] = set()
        for source in (text, _JOINED.sub("/", text)):
            for match in _STRING.finditer(source):
                strings.add(match.group(1) if match.group(1) is not None else match.group(2))
        self.strings = {value.rstrip("/") for value in strings}
        self.tails = {value.rsplit("/", 1)[-1] for value in self.strings}

    def _imports(self, module: str) -> bool:
        """Whether the text imports a module outside the graph, such as `windows.release`."""

        package, _, name = module.rpartition(".")
        return bool(package) and (
            re.search(
                rf"(?<![\w.]){re.escape(module)}(?!\w)"
                rf"|\bfrom {re.escape(package)} import [\w, ]*\b{re.escape(name)}\b",
                self.text,
            )
            is not None
        )

    def names(self, path: str) -> bool:
        pure = PurePosixPath(path)
        directory = pure.parent.as_posix()
        if pure.suffix == ".py" and self._imports(".".join(pure.with_suffix("").parts)):
            return True
        return (
            pure.name in self.tails
            or (directory.count("/") >= 1 and directory in self.strings)
            or (
                path in self.text
                and re.search(rf"(?<![\w./-]){re.escape(path)}(?![\w-]|\.\w)", self.text)
                is not None
            )
        )


def reads_path(source: str, text: str, path: str) -> bool:
    """Whether a source names `path` as a file it reads, or declares a directory it is under."""

    if any(
        under(path, directory)
        for directory in _read_declaration(source, text, declared_directories)
    ):
        return True
    unread = _read_declaration(source, text, names_only)
    return _Naming(text).names(path) and not any(
        path == name or under(path, name) for name in unread
    )


def _read_declaration(
    source: str, text: str, declared: Callable[[str], tuple[str, ...]]
) -> tuple[str, ...]:
    try:
        return declared(text)
    except (ValueError, SyntaxError) as error:
        raise DeclarationError(f"{source}: {error}") from error


def select(
    changed: Iterable[str],
    graph: grimp.ImportGraph,
    sources: Mapping[str, str],
) -> dict[str, str]:
    """Each test module the change reaches, with the first reason found for it."""

    chosen: dict[str, str] = {}

    def take(modules: Iterable[str], reason: str) -> None:
        for module in sorted(modules):
            if is_test_module(module):
                chosen.setdefault(module, reason)

    changed = list(changed)
    named: list[str] = []
    touches_server = False
    program = program_imports(ROOT)
    for path in changed:
        touches_server = touches_server or path.startswith("server/")
        module = module_of(path)
        if module is None or module not in graph.modules:
            named.append(path)
            reader = READ_ON_IMPORT.get(path)
            if reader in graph.modules:
                take(graph.find_downstream_modules(reader), f"imports {reader}, which reads {path}")
            continue
        take([module], f"changed: {path}")
        for target in sorted({module} | graph.find_descendants(module)):
            importers = graph.find_downstream_modules(target)
            take(importers, f"imports {target}")
            if not program.isdisjoint({target, *importers}):
                for starter in sorted(STARTS_PROGRAM.keys() & graph.modules):
                    why = f"starts {PROGRAM}, which imports {target}"
                    take([starter], why)
                    take(graph.find_downstream_modules(starter), f"imports {starter}, which {why}")
    if any(not path.endswith(".py") for path in changed):
        take(WHOLE_TREE.keys() & graph.modules, "reads every file but Python")

    if named:
        namings = {path: _Naming(text) for path, text in sources.items()}
        unread = {path: _read_declaration(path, text, names_only) for path, text in sources.items()}
        for path in named:
            for source, naming in namings.items():
                holder = module_of(source)
                if holder is None or holder not in graph.modules or not naming.names(path):
                    continue
                if any(path == name or under(path, name) for name in unread[source]):
                    continue
                take([holder], f"names {path}")
                take(graph.find_downstream_modules(holder), f"imports {holder}, which names {path}")

    for source, text in sources.items():
        holder = module_of(source)
        if holder is None or holder not in graph.modules:
            continue
        for directory in _read_declaration(source, text, declared_directories):
            inside = next((path for path in changed if under(path, directory)), None)
            if inside is None:
                continue
            reads = f"reads all of {directory}, {inside} among it"
            take([holder], reads)
            take(graph.find_downstream_modules(holder), f"imports {holder}, which {reads}")

    if touches_server:
        for module, why in SURFACES.items():
            chosen.setdefault(module, f"surface: {why}")
    return dict(sorted(chosen.items()))


def left_to_integration(chosen: Iterable[str], changed: Iterable[str]) -> dict[str, str]:
    """The modules of `chosen` that `SLOW` declares and `changed` does not edit, with the reason.

    `select` keeps them, since the record chain reads from it what a change reaches;
    only the run leaves them out.
    """

    edited = {module_of(path) for path in changed}
    return {module: SLOW[module] for module in chosen if module in SLOW and module not in edited}


def over_a_minute(chosen: Iterable[str], durations: Path) -> dict[str, float]:
    """The modules of `chosen` outside `SLOW` that last ran longer than `SLOW_SECONDS` here.

    Empty when no run here left its timings, or they cannot be read.
    """

    try:
        recorded = json.loads(durations.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return {}
    if not isinstance(recorded, dict):
        return {}
    return {
        module: float(seconds)
        for module in chosen
        if module not in SLOW
        and isinstance(seconds := recorded.get(module), int | float)
        and seconds > SLOW_SECONDS
    }


def only_scripts_changed(root: Path, *revisions: str) -> bool:
    """Whether `git diff REVISIONS` changes `web/package.json` in its `scripts` and nowhere else.

    False where that is not known: the file is new, gone or not the object npm reads.
    """

    listed = ("diff", "--raw", "--no-abbrev", "--no-renames", *revisions, "--", WEB_PACKAGE)
    raw = _git(*listed, root=root).split()
    if not raw:
        return False
    before, after = raw[2:4]
    try:
        old = json.loads(_git("cat-file", "blob", before, root=root))
        # Git names no blob for a file it compares as it lies in the working tree.
        new = json.loads(
            _git("cat-file", "blob", after, root=root)
            if after.strip("0")
            else (root / WEB_PACKAGE).read_text(encoding="utf-8")
        )
        return old.pop("scripts") != new.pop("scripts") and old == new
    except OSError, ValueError, KeyError, AttributeError, TypeError, SystemExit:
        return False


def package_readers(root: Path) -> list[str]:
    """The modules of `web/` that name the web's own `package.json`, by repository path."""

    listed = ("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", WEB)
    return sorted(
        path
        for path in set(_git(*listed, root=root).split("\0"))
        if path.endswith(_WEB_MODULES)
        and not path.startswith(WEB_BUILD)
        and (root / path).is_file()
        and _OWN_PACKAGE.search((root / path).read_text(encoding="utf-8", errors="ignore"))
    )


def web_files(changed: Iterable[str], root: Path, *, only_scripts: bool = False) -> list[str]:
    """The sources the web's tests are chosen by, as `web/` names them.

    `only_scripts` says that `web/package.json` changed in its scripts alone
    (`only_scripts_changed`): the modules that read it then stand for it.
    """

    paths = set(changed)
    if only_scripts and WEB_PACKAGE in paths:
        paths.remove(WEB_PACKAGE)
        paths.update(package_readers(root))
    return sorted(
        path[len(WEB) :]
        for path in paths
        if path.startswith(WEB) and not path.startswith(WEB_BUILD) and (root / path).is_file()
    )


def in_module_graph(path: str) -> bool:
    """Whether `vitest related` follows a change of this file of `web/` from its importers."""

    return path.endswith(_WEB_MODULES) and not _RERUNS_VITEST.fullmatch(path)


def web_command(changed: Iterable[str], *, only_scripts: bool = False) -> list[str]:
    """The web's own command for the changed web sources, run from `web/`; empty when none."""

    files = web_files(changed, ROOT, only_scripts=only_scripts)
    if any(_RERUNS_VITEST.fullmatch(path) for path in files):
        return ["npm", "run", "test:unit"]
    return ["npx", "vitest", "related", "--run", "--maxWorkers=2", *files] if files else []


def web_line(command: Sequence[str], root: Path = ROOT) -> str:
    """The web's command as a line to run, its files in a list file when Windows would refuse it.

    `cmd`, which starts npm and npx there, takes 8191 characters at most. The list is named by
    what it holds, so the line of another change never reads this one's.
    """

    line = " ".join(command)
    if len(line) <= WEB_LINE_LIMIT:
        return line
    names = "".join(f"{word}\n" for word in command[3:] if not word.startswith("-"))
    name = f"test-results/affected-{hashlib.sha256(names.encode()).hexdigest()[:12]}.txt"
    listed = root / "web" / name
    listed.parent.mkdir(parents=True, exist_ok=True)
    listed.write_text(names, encoding="utf-8", newline="\n")
    return f"npm run test:unit:files -- --related --maxWorkers=2 --files={name}"


def run_command(chosen: Sequence[str], test_modules: int, jobs: int | None = None) -> list[str]:
    """The command that runs the selection; a heavy one through the machine's gate.

    `jobs` is how many processes a heavy one runs in at once, the runner's default
    when None; 1 is one unittest process.
    """

    command = [sys.executable, "-m", "unittest", *chosen]
    if len(chosen) <= test_modules * HEAVY_SHARE:
        return command
    if jobs != 1:
        parallel = [sys.executable, str(PARALLEL)]
        return [*parallel, *([] if jobs is None else ["--jobs", str(jobs)]), *chosen]
    gate = str(ROOT / "tests" / "heavy_gate.py")
    return [
        *(sys.executable, gate, "run", "--kind", HEAVY_SELECTION_KIND),
        *("--size", str(len(chosen)), "--", *command),
    ]


def first_command(chosen: Sequence[str], test_modules: int) -> list[str]:
    """The command that runs `CONTRACT` before a heavy selection that holds it; empty when none.

    Through the runner, whose summary says it ran one module, so that a record of the run is
    not read as one that finished the selection.
    """

    if CONTRACT not in chosen or len(chosen) <= max(1, test_modules * HEAVY_SHARE):
        return []
    return [sys.executable, str(PARALLEL), CONTRACT]


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python tests/affected.py",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    where = parser.add_mutually_exclusive_group()
    where.add_argument("range", nargs="?", help="a range git diff takes, such as HEAD~1..HEAD")
    where.add_argument("--staged", action="store_true", help="the index against HEAD")
    parser.add_argument("--list", action="store_true", help="name the modules, run nothing")
    parser.add_argument("--why", action="store_true", help="give each module its reason")
    parser.add_argument(
        "--with-slow",
        action="store_true",
        help="keep the modules SLOW leaves to integration, as the whole selection",
    )
    parser.add_argument(
        "--jobs",
        type=int,
        help="processes a heavy selection runs in at once; 1 is one unittest process",
    )
    options = parser.parse_args(argv)
    if options.jobs is not None and options.jobs < 1:
        parser.error("--jobs is a whole number from 1")

    changed = changed_files(options.range, staged=options.staged)
    graph = build_graph()
    try:
        chosen = select(changed, graph, test_sources())
    except DeclarationError as error:
        parser.exit(2, f"{parser.prog}: {error}\n")
    left = {} if options.with_slow else left_to_integration(chosen, changed)
    chosen = {module: reason for module, reason in chosen.items() if module not in left}
    words = compared(options.range, staged=options.staged)
    only_scripts = WEB_PACKAGE in changed and only_scripts_changed(ROOT, words)
    command = web_command(changed, only_scripts=only_scripts)
    if isinstance(sys.stdout, io.TextIOWrapper):
        # The list goes on to another command, and a console stream on Windows ends a line
        # with `\r\n`, whose `\r` stays in every name a shell's `$(...)` hands on.
        sys.stdout.reconfigure(newline="\n")
    sys.stdout.writelines(
        f"{module}  # {reason}\n" if options.why else f"{module}\n"
        for module, reason in chosen.items()
    )
    # Out before the lines below, so that in a log taking both streams no line of
    # theirs falls inside a module's name that a full buffer had cut.
    sys.stdout.flush()
    if command:
        sys.stderr.write(f"web: from web/ run {web_line(command)}\n")
    # The record chain reads the modules a run ran from its log: the lines that are a
    # module's name alone, and their number from the count line. A line below starts
    # with other words, so a module left out is never read as one the run ran.
    for module, reason in left.items():
        sys.stderr.write(f"left to integration: {module}, which {reason}\n")
    for module, seconds in over_a_minute(chosen, DURATIONS).items():
        sys.stderr.write(
            f"note: {module} took {seconds:.0f} s in the last run here and SLOW does not"
            " declare it\n"
        )
    sys.stderr.write(f"{len(chosen)} test modules for {len(changed)} changed files\n")
    if left:
        sys.stderr.write(f"{len(left)} more left to integration: --with-slow runs them too\n")
    if options.list or not chosen:
        return 0
    test_modules = sum(1 for module in graph.modules if is_test_module(module))
    if first := first_command(list(chosen), test_modules):
        code = subprocess.run(first, cwd=ROOT, check=False).returncode
        if code != 0:
            sys.stderr.write(
                f"the other modules did not run: {CONTRACT} comes first. Where an answer changed"
                f" on purpose, write its fixtures with python -m {CONTRACT} --write\n"
            )
            return code
    command = run_command(list(chosen), test_modules, options.jobs)
    return subprocess.run(command, cwd=ROOT, check=False).returncode


if __name__ == "__main__":
    sys.exit(main())
