"""Every module under `tests/` that reads a directory of the repository whole declares it.

`tests/affected.py` picks the tests a change reaches by the paths their text
names. A test that reads a directory whole names no file in it, and builds the
directory's path from parts (`ROOT / "docs"`), so a new guide reached none of
the tests that read every guide. Such a module declares the directory in
`READS_DIRECTORIES`, and this test holds every module to it: it finds each call
of `rglob`, `glob`, `iterdir` or `walk` on a path, and of `os.walk`,
`os.listdir` or `os.scandir`, whose path is built from `__file__`, works out
the directory from the names the module builds it from, and fails a directory
under the repository that no declaration of the module covers, a read it cannot
work out, and a declared directory no read of the module is in.

A path is worked out by evaluating the expression the call reads, and the
assignments in its function before it, in the module's namespace, and only when
every part of them is a name, a literal or a path operation: nothing else the
module does is run. A directory read inside a function of another module, such
as a server module, is that module's business and is not seen here.
"""

from __future__ import annotations

import ast
import contextlib
import importlib
import os
import unittest
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from tests import affected

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "tests"
#: This test reads every module under `tests/`.
READS_DIRECTORIES = ("tests",)

#: Methods of a path that read a directory whole, and whether a pattern follows.
PATH_READS = {"rglob": True, "glob": True, "iterdir": False, "walk": False}
#: Functions of `os` that read the directory they are given.
OS_READS = frozenset({"walk", "listdir", "scandir"})
#: The calls a path is built with that the evaluation may make: nothing else runs.
PATH_CALLS = frozenset({"Path", "PurePath", "PurePosixPath", "str", "fspath"})
PATH_METHODS = frozenset(
    {"resolve", "absolute", "joinpath", "with_name", "with_suffix", "join", "dirname", "abspath"}
)
#: The nodes an expression the evaluation runs may hold besides those calls.
SAFE_NODES = (
    ast.Name,
    ast.Constant,
    ast.Attribute,
    ast.Subscript,
    ast.Slice,
    ast.BinOp,
    ast.Div,
    ast.Add,
    ast.Tuple,
    ast.List,
    ast.Starred,
    ast.keyword,
    ast.Load,
)
WILDCARDS = frozenset("*?[")

Function = ast.FunctionDef | ast.AsyncFunctionDef
Namespace = Callable[[str], Mapping[str, Any]]


@dataclass(frozen=True)
class Read:
    """One call that reads a directory: where it is, the path it reads, and its functions."""

    source: str
    line: int
    expression: ast.expr
    pattern: str | None
    scopes: tuple[Function, ...]


def sources() -> dict[str, str]:
    """Every Python file under `tests/`, by repository path, with its text."""

    return {
        path.relative_to(ROOT).as_posix(): path.read_text(encoding="utf-8")
        for path in sorted(TESTS.rglob("*.py"))
        if "__pycache__" not in path.parts
    }


def module_namespace(source: str) -> Mapping[str, Any]:
    """The namespace of the module at repository path `source`, imported."""

    module = affected.module_of(source)
    if module is None:
        raise LookupError(f"{source} is no module of tests")
    return vars(importlib.import_module(module))


def reads(source: str, text: str) -> Iterator[Read]:
    """Each call in `text` that reads a directory, with the functions around it."""

    tree = ast.parse(text)
    parents: dict[ast.AST, ast.AST] = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parents[child] = node
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
            continue
        name, owner = node.func.attr, node.func.value
        if isinstance(owner, ast.Name) and owner.id == "os":
            if name not in OS_READS or not node.args:
                continue
            expression, pattern = node.args[0], None
        elif name in PATH_READS:
            expression = owner
            given = node.args[0] if node.args and PATH_READS[name] else None
            literal = given.value if isinstance(given, ast.Constant) else None
            pattern = literal if isinstance(literal, str) else None
        else:
            continue
        scopes: list[Function] = []
        above = parents.get(node)
        while above is not None:
            if isinstance(above, Function):
                scopes.insert(0, above)
            above = parents.get(above)
        yield Read(source, node.lineno, expression, pattern, tuple(scopes))


def _safe(node: ast.AST) -> bool:
    """Whether evaluating `node` runs nothing but names, literals and path operations."""

    for part in ast.walk(node):
        if isinstance(part, ast.Call):
            func = part.func
            if isinstance(func, ast.Name) and func.id in PATH_CALLS:
                continue
            if isinstance(func, ast.Attribute) and func.attr in PATH_METHODS | PATH_CALLS:
                continue
            return False
        if not isinstance(part, SAFE_NODES):
            return False
    return True


def _from_file(node: ast.AST, built: set[str]) -> bool:
    """Whether `node` uses `__file__` or a name built from it."""

    return any(
        isinstance(part, ast.Name) and (part.id == "__file__" or part.id in built)
        for part in ast.walk(node)
    )


def _walk(nodes: list[ast.stmt], *, into_functions: bool) -> Iterator[ast.AST]:
    """Every node under `nodes`, those inside functions and classes only when asked."""

    pending: list[ast.AST] = list(nodes)
    while pending:
        node = pending.pop(0)
        yield node
        if into_functions or not isinstance(node, Function | ast.ClassDef):
            pending.extend(ast.iter_child_nodes(node))


def _assignments(nodes: list[ast.stmt], *, into_functions: bool) -> list[tuple[str, ast.expr]]:
    """The `name = value` statements under `nodes`, in source order."""

    found = []
    for node in _walk(nodes, into_functions=into_functions):
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target, value = node.targets[0], node.value
        elif isinstance(node, ast.AnnAssign) and node.value is not None:
            target, value = node.target, node.value
        else:
            continue
        if isinstance(target, ast.Name):
            found.append((target.id, value))
    return sorted(found, key=lambda pair: (pair[1].lineno, pair[1].col_offset))


def _bindings(nodes: list[ast.stmt], *, into_functions: bool) -> Iterator[tuple[str, ast.AST]]:
    """Each name bound under `nodes` with what it is bound from: an assignment's value,
    a loop's or a comprehension's iterable, a `with` item's or a `:=`'s expression."""

    yield from _assignments(nodes, into_functions=into_functions)
    for node in _walk(nodes, into_functions=into_functions):
        pairs: list[tuple[ast.AST, ast.AST]] = []
        if isinstance(node, ast.For | ast.AsyncFor | ast.comprehension):
            pairs.append((node.target, node.iter))
        elif isinstance(node, ast.With | ast.AsyncWith):
            pairs += [
                (item.optional_vars, item.context_expr) for item in node.items if item.optional_vars
            ]
        elif isinstance(node, ast.NamedExpr):
            pairs.append((node.target, node.value))
        for target, value in pairs:
            for name in ast.walk(target):
                if isinstance(name, ast.Name):
                    yield name.id, value


def _built(nodes: list[ast.stmt], built: set[str], *, into_functions: bool) -> set[str]:
    """`built` and every name bound under `nodes` from `__file__` or a name built from it."""

    found = set(built)
    bindings = list(_bindings(nodes, into_functions=into_functions))
    while more := {
        name for name, value in bindings if name not in found and _from_file(value, found)
    }:
        found |= more
    return found


def _imported_built(text: str, built_at_top: Mapping[str, set[str]]) -> set[str]:
    """The names a module imports from a module under `tests/` that builds them from `__file__`."""

    names: set[str] = set()
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, ast.ImportFrom) and (node.module or "").startswith("tests."):
            origin = f"{(node.module or '').replace('.', '/')}.py"
            there = built_at_top.get(origin, set())
            names |= {alias.asname or alias.name for alias in node.names if alias.name in there}
    return names


def _value(node: ast.expr, source: str, scope: dict[str, Any]) -> object:
    # `_safe` has held the expression to names, literals and path operations.
    return eval(compile(ast.Expression(node), source, "eval"), scope)  # noqa: S307


def _evaluate(read: Read, namespace: Mapping[str, Any]) -> object:
    """The value the read's call reads, or raise when it cannot be worked out safely."""

    scope = dict(namespace)
    for function in read.scopes:
        for name, value in _assignments(function.body, into_functions=True):
            if value.lineno > read.line:
                break
            scope.pop(name, None)
            if _safe(value):
                with contextlib.suppress(Exception):
                    scope[name] = _value(value, read.source, scope)
    if not _safe(read.expression):
        raise ValueError("it is not built of names, literals and path operations alone")
    return _value(read.expression, read.source, scope)


def _directory(value: object, pattern: str | None) -> str | None:
    """The repository directory `value` is, with a pattern's literal parts; None outside it."""

    if not isinstance(value, str | os.PathLike):
        return None
    path = Path(os.fspath(value))
    if not path.is_absolute():
        return None
    try:
        relative = path.resolve().relative_to(ROOT)
    except ValueError:
        return None
    parts = list(relative.parts)
    for part in PurePosixPath(pattern or "").parts[:-1]:
        if WILDCARDS & set(part):
            break
        parts.append(part)
    return "/".join(parts)


def problems(found: Mapping[str, str], namespace: Namespace = module_namespace) -> list[str]:
    """What breaks the rule in the sources `found`, by repository path, each as one line."""

    said: list[str] = []
    built_at_top = {
        source: _built(ast.parse(text).body, set(), into_functions=False)
        for source, text in found.items()
    }
    for source, text in found.items():
        try:
            declared = affected.declared_directories(text)
        except ValueError as error:
            said.append(f"{source}: {error}")
            continue
        said.extend(
            f"{source}: declares {directory!r}, which is not a repository path"
            for directory in declared
            if directory != PurePosixPath(directory).as_posix() or directory.startswith(("/", "."))
        )
        built = built_at_top[source] | _imported_built(text, built_at_top)
        used: set[str] = set()
        loaded: Mapping[str, Any] | None = None
        for read in reads(source, text):
            local = set(built)
            for function in read.scopes:
                local = _built(function.body, local, into_functions=True)
            if not _from_file(read.expression, local):
                continue
            where = f"{source}:{read.line}"
            try:
                loaded = namespace(source) if loaded is None else loaded
                directory = _directory(_evaluate(read, loaded), read.pattern)
            except Exception as error:  # noqa: BLE001 - every failure is a finding to report
                said.append(
                    f"{where}: reads a directory built from __file__ that this test cannot"
                    f" work out ({error}): build it from names and path operations"
                )
                continue
            if directory is None:
                continue
            covering = {d for d in declared if d == directory or affected.under(directory, d)}
            if not covering:
                said.append(
                    f"{where}: reads {directory or 'the repository'} whole, and"
                    f" {affected.DECLARATION} declares neither it nor a directory above it"
                )
            used |= covering
        said.extend(
            f"{source}: declares {directory}, which no read of it is in"
            for directory in declared
            if directory not in used
        )
    return said


class DirectoryReadersTest(unittest.TestCase):
    def test_every_whole_directory_read_under_the_repository_is_declared(self) -> None:
        found = sources()
        self.assertIn("tests/test_docs_lifecycle.py", found)
        self.assertEqual([], problems(found))


#: A module this test makes up, as if it stood under `tests/`; it is never written to disk.
PROBE = "tests/test_probe_reader.py"


class ControlTest(unittest.TestCase):
    """The rule on made-up modules: what it refuses, and what passes beside it."""

    def judged(self, text: str) -> list[str]:
        namespace: dict[str, Any] = {"__file__": str(TESTS / "test_probe_reader.py")}
        # The probe is this test's own text, run as its module would be on import.
        exec(compile(text, PROBE, "exec"), namespace)  # noqa: S102

        def given(source: str) -> Mapping[str, Any]:
            return namespace if source == PROBE else module_namespace(source)

        return problems({PROBE: text}, given)

    def test_an_undeclared_read_of_a_directory_built_from_parts_is_refused(self) -> None:
        refused = self.judged(
            "from pathlib import Path\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            'GUIDES = sorted((ROOT / "docs" / "guides").glob("*.md"))\n'
        )
        self.assertEqual(1, len(refused), refused)
        self.assertIn(f"{PROBE}:3: reads docs/guides whole", refused[0])

        declared = self.judged(
            "from pathlib import Path\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            'READS_DIRECTORIES = ("docs",)\n'
            'GUIDES = sorted((ROOT / "docs" / "guides").glob("*.md"))\n'
        )
        self.assertEqual([], declared)

    def test_a_read_through_a_local_name_or_os_is_refused_too(self) -> None:
        refused = self.judged(
            "import os\n"
            "from pathlib import Path\n"
            "def listed():\n"
            "    web = Path(__file__).resolve().parent.parent / 'web'\n"
            "    return sorted(web.joinpath('src').rglob('*')), os.listdir(os.path.join(\n"
            "        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'server'))\n"
        )
        self.assertEqual(
            {f"{PROBE}:5: reads web/src whole", f"{PROBE}:5: reads server whole"},
            {line.split(", and")[0] for line in refused},
        )

    def test_a_pattern_narrows_the_directory_to_its_literal_parts(self) -> None:
        refused = self.judged(
            "from pathlib import Path\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            'READS_DIRECTORIES = ("docs/guides",)\n'
            'NOTES = sorted(ROOT.glob("docs/guides/*.md")), sorted(ROOT.glob("docs/*/x.md"))\n'
        )
        self.assertEqual(1, len(refused), refused)
        self.assertIn("reads docs whole", refused[0])

    def test_a_read_of_a_directory_outside_the_repository_needs_no_declaration(self) -> None:
        self.assertEqual(
            [],
            self.judged(
                "import tempfile\n"
                "from pathlib import Path\n"
                "def listed(root):\n"
                "    here = Path(tempfile.mkdtemp())\n"
                "    return list(root.iterdir()), list(here.rglob('*'))\n"
            ),
        )

    def test_a_declared_directory_no_read_is_in_is_refused(self) -> None:
        refused = self.judged('READS_DIRECTORIES = ("docs",)\n')
        self.assertEqual([f"{PROBE}: declares docs, which no read of it is in"], refused)

    def test_a_read_it_cannot_work_out_is_refused_rather_than_passed(self) -> None:
        refused = self.judged(
            "from pathlib import Path\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            "def listed():\n"
            "    for top in (ROOT / 'docs', ROOT / 'server'):\n"
            "        yield from top.iterdir()\n"
        )
        self.assertEqual(1, len(refused), refused)
        self.assertIn(f"{PROBE}:5: reads a directory built from __file__", refused[0])

    def test_a_declaration_that_is_not_a_tuple_of_literals_is_refused(self) -> None:
        refused = self.judged('NAME = "docs"\nREADS_DIRECTORIES = (NAME,)\n')
        self.assertEqual(1, len(refused), refused)
        self.assertIn("a tuple of string literals", refused[0])


if __name__ == "__main__":
    unittest.main()
