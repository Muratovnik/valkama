"""Every module under `tests/` that reads a directory of the repository whole declares it.

`tests/affected.py` picks the tests a change reaches by the paths their text
names. A test that reads a directory whole names no file in it, and builds the
directory's path from parts (`ROOT / "docs"`), so a new guide reached none of
the tests that read every guide. Such a module declares the directory in
`READS_DIRECTORIES`, and this test holds every module to it.

What it holds: in the module's own text, each call of `rglob`, `glob`, `iterdir`
or `walk` on a path, of `os.walk`, `os.listdir` or `os.scandir`, and of
`glob.glob` or `glob.iglob`, whose path is built from `__file__`, directly or
through names the module binds at its top level, in the function around the
call, or imports from another module under `tests/`. A path built on an entry a
loop or a comprehension takes from such a read, as its leftmost part, is read
under the directory that read reads; an entry joined onto another base is a read
it cannot work out. It fails a directory under the repository that no declaration of the
module covers, a read of the repository itself, which no declaration holds short
of every change, a read it cannot work out, and a declared directory no read of
the module is in. A `glob` pattern narrows the directory to its literal parts;
an `rglob` pattern does not, since it matches at any depth.

What it does not see: a path relative to the working directory, one kept on
`self` in `setUp`, a parameter's default, a function imported by name
(`from os import walk`), and a directory read inside a function of another
module, such as a server module. Such a read is declared by hand, and the
declaration passes when a name the module builds from `__file__` at its top
level is that directory, as `JUDGED = SAMPLES / "judged"` handed to a helper.

A path is worked out by evaluating the expression the call reads, and the
assignments in its function before it, in the module's namespace, and only when
every part of them is a name, a literal or a path operation: nothing else the
module does is run.
"""

from __future__ import annotations

import ast
import contextlib
import importlib
import itertools
import os
import unittest
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from tests import affected

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "tests"
#: This test reads every module under `tests/`.
READS_DIRECTORIES = ("tests",)
#: The modules made up below read these.
NAMES_ONLY = ("README.md", "docs/guides")

#: Methods of a path that read a directory whole, and whether their pattern narrows
#: what they read to its literal parts: `rglob`'s matches at any depth, so it does not.
PATH_READS = {"rglob": False, "glob": True, "iterdir": False, "walk": False}
#: Functions of `os` that read the directory they are given.
OS_READS = frozenset({"walk", "listdir", "scandir"})
#: Functions of `glob` that read what the pattern they are given matches.
GLOB_READS = frozenset({"glob", "iglob"})
#: Calls that only order or collect the entries a loop takes from a read.
ORDERINGS = frozenset({"sorted", "list", "tuple", "set", "reversed"})
#: How many loops over reads, one inside another, a path is followed through.
MAX_NESTING = 8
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
    globbed: bool
    scopes: tuple[Function, ...]
    module: ast.Module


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


def read_call(node: ast.AST) -> tuple[ast.expr, str | None, bool] | None:
    """What a call that reads a directory reads: the path expression, a `Path.glob`
    pattern, and whether the expression is itself a `glob` pattern; None for another call."""

    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
        return None
    name, owner = node.func.attr, node.func.value
    if isinstance(owner, ast.Name) and owner.id in {"os", "glob"}:
        functions = OS_READS if owner.id == "os" else GLOB_READS
        if name not in functions or not node.args:
            return None
        return node.args[0], None, owner.id == "glob"
    if name not in PATH_READS:
        return None
    given = node.args[0] if node.args and PATH_READS[name] else None
    literal = given.value if isinstance(given, ast.Constant) else None
    return owner, literal if isinstance(literal, str) else None, False


def _scoped(tree: ast.Module) -> Iterator[tuple[ast.AST, tuple[Function, ...]]]:
    """Every node of `tree` with the functions around it, the outermost first."""

    pending: list[tuple[ast.AST, tuple[Function, ...]]] = [(tree, ())]
    while pending:
        node, scopes = pending.pop(0)
        yield node, scopes
        inside = (*scopes, node) if isinstance(node, Function) else scopes
        pending.extend((child, inside) for child in ast.iter_child_nodes(node))


def reads(source: str, text: str) -> Iterator[Read]:
    """Each call in `text` that reads a directory, with the functions around it."""

    tree = ast.parse(text)
    for node, scopes in _scoped(tree):
        if isinstance(node, ast.Call) and (found := read_call(node)) is not None:
            yield Read(source, node.lineno, *found, scopes, tree)


def _loop_reads(read: Read) -> dict[str, Read]:
    """The names a loop or a comprehension around `read` binds to the entries of a
    directory it reads, each with that read: an entry is under the directory read."""

    found: dict[str, Read] = {}
    scopes: list[tuple[list[ast.stmt], bool]] = [(read.module.body, False)]
    scopes += [(function.body, True) for function in read.scopes]
    for body, into_functions in scopes:
        for node in _walk(body, into_functions=into_functions):
            if not isinstance(node, ast.For | ast.AsyncFor | ast.comprehension):
                continue
            iterable = node.iter
            while (
                isinstance(iterable, ast.Call)
                and isinstance(iterable.func, ast.Name)
                and iterable.func.id in ORDERINGS
                and len(iterable.args) == 1
            ):
                iterable = iterable.args[0]
            if (called := read_call(iterable)) is None:
                continue
            entries = Read(read.source, iterable.lineno, *called, read.scopes, read.module)
            for name in ast.walk(node.target):
                if isinstance(name, ast.Name):
                    found[name.id] = entries
    return found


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


def _imports(tree: ast.Module) -> list[tuple[str, str, str]]:
    """Each name a module imports from a module under `tests/`: that module's path,
    the name there, and the name here."""

    return [
        (f"{(node.module or '').replace('.', '/')}.py", alias.name, alias.asname or alias.name)
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom) and (node.module or "").startswith("tests.")
        for alias in node.names
    ]


def _imported_built(
    imports: list[tuple[str, str, str]], built_at_top: Mapping[str, set[str]]
) -> set[str]:
    """The names a module imports from a module under `tests/` that builds them from `__file__`."""

    return {here for origin, there, here in imports if there in built_at_top.get(origin, set())}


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


def _literal(parts: Iterable[str]) -> list[str]:
    """The parts of a pattern before its first wildcard."""

    return list(itertools.takewhile(lambda part: not WILDCARDS & set(part), parts))


def _directory(value: object, read: Read) -> str | None:
    """The repository directory `value` is, narrowed by a pattern's literal parts, `""`
    for the repository itself, None outside it or for a `glob` pattern with no wildcard."""

    if not isinstance(value, str | os.PathLike):
        return None
    path = Path(os.fspath(value))
    if read.globbed:
        literal = _literal(path.parts)
        if len(literal) == len(path.parts):
            return None
        path = Path(*literal)
    if not path.is_absolute():
        return None
    try:
        relative = path.resolve().relative_to(ROOT)
    except ValueError:
        return None
    parts = list(relative.parts)
    parts += _literal(PurePosixPath(read.pattern or "").parts[:-1])
    return "/".join(parts)


def _base(node: ast.expr) -> ast.expr:
    """The leftmost part a path expression is built on: `ROOT` in `(ROOT / "a").parent`,
    `top` in `os.path.join(top, name)`."""

    while True:
        if isinstance(node, ast.BinOp):
            node = node.left
        elif isinstance(node, ast.Attribute | ast.Subscript):
            node = node.value
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            owner = node.func.value
            module = isinstance(owner, ast.Name | ast.Attribute) and ast.unparse(owner) in {
                "os",
                "os.path",
            }
            if not module:
                node = owner
            elif node.args:
                node = node.args[0]
            else:
                return node
        elif isinstance(node, ast.Call) and node.args:
            node = node.args[0]
        else:
            return node


def _read_directory(read: Read, namespace: Mapping[str, Any], depth: int = 0) -> str | None:
    """The directory `read` reads: that of the read a loop took its path's base from,
    or else what the path evaluates to.

    An entry a loop takes from a read is under that read's directory only as the
    base of the path; joined onto another base, as in `ROOT / "server" / entry.name`,
    it says nothing of the directory, which is then a read this test cannot work out.
    """

    loops = _loop_reads(read)
    base = _base(read.expression)
    if isinstance(base, ast.Name) and base.id in loops and depth < MAX_NESTING:
        return _read_directory(loops[base.id], namespace, depth + 1)
    joined = sorted(
        {part.id for part in ast.walk(read.expression) if isinstance(part, ast.Name)} & set(loops)
    )
    if joined:
        raise ValueError(
            f"{', '.join(joined)}, an entry a loop takes from a read, is joined onto another base"
        )
    return _directory(_evaluate(read, namespace), read)


def problems(found: Mapping[str, str], namespace: Namespace = module_namespace) -> list[str]:
    """What breaks the rule in the sources `found`, by repository path, each as one line."""

    said: list[str] = []
    trees = {source: ast.parse(text) for source, text in found.items()}
    imports = {source: _imports(tree) for source, tree in trees.items()}
    # A top-level name may be built from one another module under `tests/` builds,
    # which may import it in turn: rounds follow such a chain until nothing changes.
    built_at_top = {
        source: _built(tree.body, set(), into_functions=False) for source, tree in trees.items()
    }
    seeds: dict[str, set[str]] = {source: set() for source in found}
    for _ in range(MAX_NESTING):
        changed = False
        for source, tree in trees.items():
            seed = _imported_built(imports[source], built_at_top)
            if seed != seeds[source]:
                seeds[source] = seed
                built_at_top[source] = _built(tree.body, seed, into_functions=False)
                changed = True
        if not changed:
            break
    for source, text in found.items():
        try:
            declared = affected.declared_directories(text)
        except ValueError as error:
            said.append(f"{source}: {error}")
            continue
        built = built_at_top[source]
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
                directory = _read_directory(read, loaded)
            except Exception as error:  # noqa: BLE001 - every failure is a finding to report
                said.append(
                    f"{where}: reads a directory built from __file__ that this test cannot"
                    f" work out ({error}): build it from names and path operations"
                )
                continue
            if directory is None:
                continue
            if not directory:
                said.append(
                    f"{where}: reads the repository itself whole, which no declaration holds"
                    " short of every change: read the files it needs by name, or the"
                    " directory below the root that holds them"
                )
                continue
            covering = {d for d in declared if d == directory or affected.under(directory, d)}
            if not covering:
                said.append(
                    f"{where}: reads {directory} whole, and"
                    f" {affected.DECLARATION} declares neither it nor a directory above it"
                )
            used |= covering
        unseen = [directory for directory in declared if directory not in used]
        if unseen:
            # A read this test cannot see, such as a helper's that is handed the
            # path, is declared by hand: its directory is then a name the module
            # builds from `__file__` at its top level.
            loaded = namespace(source) if loaded is None else loaded
            named = {_directory(loaded.get(name), BARE) for name in built}
            said.extend(
                f"{source}: declares {directory}, which no read of it is in and no name"
                " the module builds from __file__ is"
                for directory in unseen
                if directory not in named
            )
    return said


def misdeclared(source: str, text: str, namespace: Namespace = module_namespace) -> list[str]:
    """What breaks a `NAMES_ONLY` declaration in `text`, each as one line: a path of the
    repository the module builds that is one declared or under it, one it opens relative to
    the working directory, and an entry its text does not name.

    A path built from what this cannot work out, such as `self.repository`, is taken for one
    of a tree of the module's own.
    """

    declared = affected.names_only(text)
    if not declared:
        return []
    tree = ast.parse(text)
    at_top = _built(tree.body, set(), into_functions=False)
    loaded = namespace(source)
    said = []

    def unread(path: str) -> str | None:
        return next((name for name in declared if path == name or affected.under(path, name)), None)

    for node, scopes in _scoped(tree):
        if not isinstance(node, ast.BinOp | ast.Call):
            continue
        literals = [
            part.value
            for part in ast.walk(node)
            if isinstance(part, ast.Constant) and isinstance(part.value, str)
        ]
        opened = None
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in {"open", "Path"}
            and node.args
            and isinstance(node.args[0], ast.Constant)
        ):
            opened = str(node.args[0].value)
        else:
            try:
                value = _evaluate(
                    Read(source, node.lineno, node, None, False, scopes, tree), loaded
                )
                opened = _directory(value, BARE)
            except Exception:  # noqa: BLE001 - a path that cannot be worked out is judged below
                built = at_top
                for function in scopes:
                    built = _built(function.body, built, into_functions=True)
                if _from_file(node, built) and isinstance(node, ast.BinOp):
                    opened = next((name for name in literals if unread(name)), None)
        if opened and (name := unread(opened)):
            said.append(
                f"{source}:{node.lineno}: builds {opened}, which {affected.UNREAD_DECLARATION}"
                f" says it only names, as {name}"
            )
    outside = "\n".join(
        line
        for number, line in enumerate(text.splitlines(), 1)
        if not any(
            node.lineno <= number <= (node.end_lineno or node.lineno)
            for node in tree.body
            if isinstance(node, ast.Assign | ast.AnnAssign)
            and affected.UNREAD_DECLARATION in ast.unparse(node).split("=")[0]
        )
    )
    naming = affected._Naming(outside)
    for name in declared:
        held = affected._git("ls-files", "-z", "--", name).split("\0")
        if not any(path and naming.names(path) for path in held):
            said.append(f"{source}: declares {name}, and its text names nothing at or under it")
    return said


#: A read of a value itself, with no pattern: what a name of the module is.
BARE = Read("", 0, ast.Constant(None), None, False, (), ast.Module(body=[], type_ignores=[]))


class DirectoryReadersTest(unittest.TestCase):
    def test_every_whole_directory_read_under_the_repository_is_declared(self) -> None:
        found = sources()
        self.assertIn("tests/test_docs_lifecycle.py", found)
        self.assertEqual([], problems(found))

    def test_every_path_a_module_says_it_only_names_is_built_nowhere_in_it(self) -> None:
        found = sources()
        self.assertTrue(affected.names_only(found["tests/record_chain.py"]))
        said = [line for source, text in found.items() for line in misdeclared(source, text)]
        self.assertEqual([], said)


#: A module this test makes up, as if it stood under `tests/`; it is never written to disk.
PROBE = "tests/test_probe_reader.py"


class ControlTest(unittest.TestCase):
    """The rule on made-up modules: what it refuses, and what passes beside it."""

    def given(self, text: str) -> Namespace:
        namespace: dict[str, Any] = {"__file__": str(TESTS / "test_probe_reader.py")}
        # The probe is this test's own text, run as its module would be on import.
        exec(compile(text, PROBE, "exec"), namespace)  # noqa: S102
        return lambda source: namespace if source == PROBE else module_namespace(source)

    def judged(self, text: str) -> list[str]:
        return problems({PROBE: text}, self.given(text))

    def test_a_path_said_to_be_named_only_may_be_built_in_no_way_the_module_shows(self) -> None:
        written = (
            "from pathlib import Path\n"
            "from tests import affected\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            'NAMES_ONLY = ("README.md", "docs/guides")\n'
            "class Case:\n"
            "    def test(self):\n"
            '        (self.repository / "README.md").write_text("docs/guides/commands.md")\n'
            "        {}\n"
        )

        def judged(line: str) -> list[str]:
            text = written.format(line)
            return misdeclared(PROBE, text, self.given(text.replace("        " + line, "")))

        self.assertEqual([], judged("pass"))
        for line in (
            '(ROOT / "README.md").read_text()',
            '(affected.ROOT / "README.md").read_text()',
            'top = ROOT; (top / "docs" / "guides" / "commands.md").read_text()',
            '(ROOT.joinpath(*self.parts) / "README.md").read_text()',
            'open("README.md")',
        ):
            with self.subTest(line=line):
                self.assertIn(f"{PROBE}:8: builds", "".join(judged(line)))
        # The control: the same reads of another file are the module's own affair.
        self.assertEqual([], judged('(ROOT / "CHANGELOG.md").read_text()'))
        stale = 'NAMES_ONLY = ("README.md",)\n'
        self.assertIn("its text names nothing", misdeclared(PROBE, stale, self.given(stale))[0])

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

    def test_an_rglob_pattern_matches_at_any_depth_and_does_not_narrow(self) -> None:
        text = (
            "from pathlib import Path\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            "READS_DIRECTORIES = ({},)\n"
            'NOTES = sorted((ROOT / "server").rglob("references/*.md"))\n'
        )
        refused = self.judged(text.format('"server/references"'))
        self.assertEqual(2, len(refused), refused)
        self.assertIn(f"{PROBE}:4: reads server whole", refused[0])
        self.assertEqual([], self.judged(text.format('"server"')))

    def test_a_glob_module_pattern_is_read_by_its_literal_parts(self) -> None:
        text = (
            "import glob, os\n"
            "ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))\n"
            "{}"
            'NOTES = glob.glob(os.path.join(ROOT, "docs", "guides", "*.md"))\n'
        )
        refused = self.judged(text.format(""))
        self.assertEqual(1, len(refused), refused)
        self.assertIn(f"{PROBE}:3: reads docs/guides whole", refused[0])
        self.assertEqual([], self.judged(text.format('READS_DIRECTORIES = ("docs/guides",)\n')))

    def test_a_name_a_loop_takes_from_a_read_is_an_entry_of_its_directory(self) -> None:
        text = (
            "from pathlib import Path\n"
            "DOCS = Path(__file__).resolve().parents[1] / 'docs'\n"
            "{}"
            "def pages():\n"
            "    for sub in sorted(DOCS.iterdir()):\n"
            "        yield from sub.glob('*.md')\n"
            "    yield from (p for top in DOCS.glob('guides/*') for p in top.rglob('*'))\n"
        )
        self.assertEqual([], self.judged(text.format('READS_DIRECTORIES = ("docs",)\n')))
        refused = self.judged(text.format(""))
        self.assertEqual(
            {
                f"{PROBE}:4: reads docs whole",
                f"{PROBE}:5: reads docs whole",
                f"{PROBE}:6: reads docs/guides whole",
            },
            {line.split(", and")[0] for line in refused},
        )

    def test_an_entry_joined_onto_another_base_is_not_read_under_its_directory(self) -> None:
        text = (
            "import os\n"
            "from pathlib import Path\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            'READS_DIRECTORIES = ("docs",)\n'
            "def pages():\n"
            "    for sub in (ROOT / 'docs').iterdir():\n"
            "        yield from (ROOT / 'server' / sub.name).iterdir()\n"
            "    for name in os.listdir(os.path.join(ROOT, 'docs')):\n"
            "        yield from os.listdir(os.path.join(ROOT, 'server', name))\n"
        )
        refused = self.judged(text)
        self.assertEqual(2, len(refused), refused)
        self.assertIn(f"{PROBE}:7: reads a directory built from __file__", refused[0])
        self.assertIn("sub, an entry a loop takes from a read, is joined onto another", refused[0])
        self.assertIn(f"{PROBE}:9: reads a directory built from __file__", refused[1])
        # The control: the same entries as the base of the path are read under docs.
        based = text.replace("ROOT / 'server' / sub.name", "sub / 'x'").replace(
            "os.path.join(ROOT, 'server', name)", "os.path.join(name, 'x')"
        )
        self.assertEqual([], self.judged(based))

    def test_a_read_it_cannot_see_is_declared_by_the_name_the_module_builds(self) -> None:
        text = (
            "from pathlib import Path\n"
            "from tests import agent_probes\n"
            "CASES = Path(__file__).resolve().parents[1] / {!r}\n"
            'READS_DIRECTORIES = ("tests/agent_probes/judged",)\n'
            "def cases():\n"
            "    return agent_probes.load_cases(CASES, None)\n"
        )
        self.assertEqual([], self.judged(text.format("tests/agent_probes/judged")))
        refused = self.judged(text.format("tests/agent_probes"))
        self.assertEqual(1, len(refused), refused)
        self.assertIn("declares tests/agent_probes/judged, which no read of it is in", refused[0])

    def test_a_read_of_the_repository_itself_is_refused_with_what_to_do(self) -> None:
        refused = self.judged(
            "from pathlib import Path\n"
            "ROOT = Path(__file__).resolve().parents[1]\n"
            "TOP = sorted(ROOT.iterdir()), sorted(ROOT.rglob('docs/*.md'))\n"
        )
        self.assertEqual(2, len(refused), refused)
        for line in refused:
            self.assertIn("reads the repository itself whole", line)
            self.assertIn("read the files it needs by name", line)

    def test_a_read_of_a_directory_outside_the_repository_needs_no_declaration(self) -> None:
        text = (
            "from pathlib import Path\n"
            "def listed():\n"
            "    return list(Path(__file__).resolve().parents[{}].iterdir())\n"
        )
        # The control: the same read one level down is the repository's, and refused.
        self.assertEqual(1, len(self.judged(text.format(1))))
        self.assertEqual([], self.judged(text.format(2)))

    def test_a_declared_directory_no_read_is_in_is_refused(self) -> None:
        refused = self.judged('READS_DIRECTORIES = ("docs",)\n')
        self.assertEqual(
            [
                f"{PROBE}: declares docs, which no read of it is in and no name the module"
                " builds from __file__ is"
            ],
            refused,
        )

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

    def test_a_declared_directory_is_written_as_git_writes_it(self) -> None:
        for written in ("docs/", ".", "", "./docs", "/docs", "docs/../web", "docs\\\\guides"):
            with self.subTest(written=written):
                refused = self.judged(f'READS_DIRECTORIES = ("{written}",)\n')
                self.assertEqual(1, len(refused), refused)
                self.assertIn("not a directory under the repository as Git writes it", refused[0])


if __name__ == "__main__":
    unittest.main()
