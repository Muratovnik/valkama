"""Every finding the doctor can emit has words in both languages, and every word it fills has a value.

The browser shows a finding by its presentation code, and a code with no entry in
the catalog falls back to "a result this interface does not recognize". That
fallback is what hid the transcript archive's three codes: the page rendered, the
check looked unknown, and nothing failed. So the codes are read from
`server/ops/doctor.py` itself rather than from a list kept beside it, and the
words from the catalog the browser loads, following its spreads into the message
modules. An expression this reader cannot resolve is a failure of its own, so a
new way of choosing a code cannot slip past by being unreadable.
"""

from __future__ import annotations

import ast
import pathlib
import re
import unittest
from dataclasses import dataclass, field
from typing import ClassVar

ROOT = pathlib.Path(__file__).resolve().parents[1]
DOCTOR = ROOT / "server" / "ops" / "doctor.py"
LAUNCHER = ROOT / "server" / "launcher.py"
READINESS = ROOT / "server" / "alerts" / "readiness.py"
#: The calls that put a presentation code into the report: a check, and a fact.
EMITTERS = {"_check", "_fact"}
I18N = ROOT / "web" / "src" / "shared" / "i18n"
LOCALES = ("en", "ru")
#: The statuses the page puts under what needs attention.
FINDINGS = ("fail", "warn", "unknown")
#: The one finding whose advice is put together from its parts, by what the report found.
ADVISED_IN_PARTS = "transcript-archive-attention"
PLACEHOLDER = re.compile(r"\{(\w+)\}")
CHARACTER_ESCAPE = re.compile(r"u\{[0-9a-f]+\}|u[0-9a-f]{4}|x[0-9a-f]{2}", re.IGNORECASE)
SPREADS = "..."


class UnresolvedError(ValueError):
    """An expression this reader does not know how to turn into codes or keys."""


@dataclass
class Emissions:
    """What the doctor's `_check` calls can say, read from the source."""

    #: Each code, with the parameter keys of every call that can emit it.
    keys: dict[str, list[set[str]]] = field(default_factory=dict)
    #: The codes a call sends as a finding: something is wrong, or could not be read.
    findings: set[str] = field(default_factory=set)
    #: Calls this reader could not resolve, as source text.
    unresolved: list[str] = field(default_factory=list)


def _module_tables(tree: ast.Module) -> dict[str, ast.Dict]:
    tables: dict[str, ast.Dict] = {}
    for node in tree.body:
        targets = (
            node.targets
            if isinstance(node, ast.Assign)
            else [node.target]
            if isinstance(node, ast.AnnAssign)
            else []
        )
        value = getattr(node, "value", None)
        if isinstance(value, ast.Dict):
            tables.update({target.id: value for target in targets if isinstance(target, ast.Name)})
    return tables


def _assignments(function: ast.AST, name: ast.Name) -> list[tuple[ast.expr, int | None]]:
    """Earlier assignments to a local, including alternative branches and annotated locals."""

    found: list[tuple[ast.expr, int | None]] = []
    for node in ast.walk(function):
        if not isinstance(node, (ast.Assign, ast.AnnAssign)) or node.value is None:
            continue
        if node.lineno >= name.lineno:
            continue
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        for target in targets:
            if isinstance(target, ast.Name) and target.id == name.id:
                found.append((node.value, None))
            if isinstance(target, ast.Tuple):
                for index, element in enumerate(target.elts):
                    if isinstance(element, ast.Name) and element.id == name.id:
                        found.append((node.value, index))
    if not found:
        raise UnresolvedError(f"no earlier assignment to {name.id}")
    return sorted(found, key=lambda pair: pair[0].lineno)


def _codes(expr: ast.expr, function: ast.AST, tables: dict[str, ast.Dict]) -> set[str]:
    if isinstance(expr, ast.Constant) and isinstance(expr.value, str):
        return {expr.value}
    if isinstance(expr, ast.IfExp):
        return _codes(expr.body, function, tables) | _codes(expr.orelse, function, tables)
    if isinstance(expr, ast.JoinedStr) and len(expr.values) == 2:
        prefix, value = expr.values
        if (
            isinstance(prefix, ast.Constant)
            and isinstance(prefix.value, str)
            and isinstance(value, ast.FormattedValue)
        ):
            from server.hooks import input_diagnostics
            from server.ops import git_hook

            domains = {
                ("hook-input-", "reason"): input_diagnostics.REASONS,
                ("commit-hook-", "state"): git_hook.STATES,
            }
            domain = domains.get((prefix.value, ast.unparse(value.value)))
            if domain is not None:
                return {f"{prefix.value}{word}" for word in domain}
    if isinstance(expr, ast.Name):
        alternatives: set[str] = set()
        for value, index in _assignments(function, expr):
            if index is None:
                alternatives |= _codes(value, function, tables)
            elif isinstance(value, ast.Subscript) and isinstance(value.value, ast.Name):
                table = tables.get(value.value.id)
                if table is None:
                    raise UnresolvedError(ast.unparse(value))
                for row in table.values:
                    if not isinstance(row, ast.Tuple):
                        raise UnresolvedError(ast.unparse(row))
                    alternatives |= _codes(row.elts[index], function, tables)
            else:
                raise UnresolvedError(ast.unparse(value))
        return alternatives
    raise UnresolvedError(ast.unparse(expr))


def _keys(expr: ast.expr | None, function: ast.AST) -> set[str]:
    if expr is None:
        return set()
    if isinstance(expr, ast.Dict):
        keys: set[str] = set()
        for key, value in zip(expr.keys, expr.values, strict=True):
            if key is None:
                keys.update(_keys(value, function))
            elif isinstance(key, ast.Constant):
                keys.add(str(key.value))
            else:
                raise UnresolvedError(ast.unparse(expr))
        return keys
    if isinstance(expr, ast.DictComp) and len(expr.generators) == 1:
        source = expr.generators[0]
        if (
            isinstance(expr.key, ast.Name)
            and isinstance(source.target, ast.Name)
            and expr.key.id == source.target.id
            and isinstance(source.iter, ast.Tuple)
            and all(isinstance(item, ast.Constant) for item in source.iter.elts)
        ):
            return {str(item.value) for item in source.iter.elts if isinstance(item, ast.Constant)}
    if isinstance(expr, ast.Name):
        value, index = _assignments(function, expr)[-1]
        if index is None:
            return _keys(value, function)
    raise UnresolvedError(ast.unparse(expr))


def emissions() -> Emissions:
    tree = ast.parse(DOCTOR.read_text(encoding="utf-8"))
    tables = _module_tables(tree)
    found = Emissions()
    functions = [node for node in tree.body if isinstance(node, ast.FunctionDef)]
    for function in functions:
        for call in ast.walk(function):
            if not (
                isinstance(call, ast.Call)
                and isinstance(call.func, ast.Name)
                and call.func.id in EMITTERS
            ):
                continue
            keywords = {keyword.arg: keyword.value for keyword in call.keywords}
            try:
                codes = _codes(keywords["presentation_code"], function, tables)
                keys = _keys(keywords.get("parameters"), function)
            except (UnresolvedError, KeyError) as failure:
                found.unresolved.append(f"{function.name}: {failure}")
                continue
            if call.func.id == "_check" and len(codes) == 1:
                status = call.args[2]
                if isinstance(status, ast.Constant) and status.value in FINDINGS:
                    found.findings |= codes
            for code in codes:
                found.keys.setdefault(code, []).append(keys)
    return found


def _function(path: pathlib.Path, name: str) -> ast.FunctionDef:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    found = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == name]
    assert found, f"{path.name} defines {name}"
    return found[0]


def _strings(expr: ast.expr) -> set[str]:
    """The string literals an expression can be: a constant, or either side of an `if`."""

    if isinstance(expr, ast.Constant) and isinstance(expr.value, str):
        return {expr.value}
    if isinstance(expr, ast.IfExp):
        return _strings(expr.body) | _strings(expr.orelse)
    raise UnresolvedError(ast.unparse(expr))


def guarded_groups() -> set[str]:
    """The id of every group `diagnose` guards, which `check-failed` names."""

    return {
        _strings(call.args[0]).pop()
        for call in ast.walk(_function(DOCTOR, "diagnose"))
        if isinstance(call, ast.Call)
        and isinstance(call.func, ast.Name)
        and call.func.id == "_guarded"
    }


def autostart_states() -> set[str]:
    """Every state `alerts-ready` can carry as `autostart`.

    The launcher's answer is a dict whose `state` is a literal at each return,
    and readiness substitutes its own literal when the launcher cannot answer.
    """

    states: set[str] = set()
    for node in ast.walk(_function(LAUNCHER, "autostart_status")):
        if isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values, strict=True):
                if isinstance(key, ast.Constant) and key.value == "state":
                    states |= _strings(value)
    for node in ast.walk(_function(READINESS, "installed")):
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "autostart" for target in node.targets
        ):
            if isinstance(node.value, ast.Constant):
                states |= _strings(node.value)
    return states


class _Reader:
    """The object-literal subset the message catalogs are written in.

    Quoted or bare keys, string values, nested objects and `...name.path`
    spreads. Anything else inside the finding catalog is refused, because a
    reader that skipped it would be the fallback this test exists to replace.
    """

    def __init__(self, text: str, position: int) -> None:
        self.text = text
        self.at = position

    def _skip(self) -> None:
        while self.at < len(self.text):
            if self.text[self.at].isspace():
                self.at += 1
            elif self.text.startswith("//", self.at):
                self.at = self.text.index("\n", self.at)
            elif self.text.startswith("/*", self.at):
                self.at = self.text.index("*/", self.at) + 2
            else:
                return

    def _expect(self, token: str) -> None:
        self._skip()
        if not self.text.startswith(token, self.at):
            raise UnresolvedError(f"expected {token!r} at {self.text[self.at : self.at + 40]!r}")
        self.at += len(token)

    def _string(self) -> str:
        quote = self.text[self.at]
        self.at += 1
        out = []
        while self.text[self.at] != quote:
            if self.text[self.at] == "\\":
                self.at += 1
                # The braces in a Unicode escape enclose a code point. A real
                # placeholder may itself have been written with escaped braces.
                if self.text[self.at] in "ux":
                    match = CHARACTER_ESCAPE.match(self.text, self.at)
                    if not match:
                        raise UnresolvedError(f"invalid character escape at {self.at}")
                    value = int(match[0][1:].strip("{}"), 16)
                    if value > 0x10FFFF:
                        raise UnresolvedError(f"invalid code point at {self.at}")
                    out.append(chr(value))
                    self.at = match.end()
                    continue
            out.append(self.text[self.at])
            self.at += 1
        self.at += 1
        return "".join(out)

    def _name(self) -> str:
        start = self.at
        while self.at < len(self.text) and (
            self.text[self.at].isalnum() or self.text[self.at] in "_$."
        ):
            self.at += 1
        if start == self.at:
            raise UnresolvedError(f"expected a name at {self.text[self.at : self.at + 40]!r}")
        return self.text[start : self.at]

    def object(self) -> dict:
        self._expect("{")
        entries: dict = {SPREADS: []}
        while True:
            self._skip()
            if self.text.startswith("}", self.at):
                self.at += 1
                return entries
            if self.text.startswith("...", self.at):
                self.at += 3
                entries[SPREADS].append(self._name())
            else:
                key = self._string() if self.text[self.at] in "'\"" else self._name()
                self._expect(":")
                self._skip()
                if self.text[self.at] in "'\"":
                    entries[key] = self._string()
                elif self.text[self.at] == "{":
                    entries[key] = self.object()
                else:
                    raise UnresolvedError(f"{key}: {self.text[self.at : self.at + 40]!r}")
            self._skip()
            if self.text.startswith(",", self.at):
                self.at += 1


def _imports(source: str) -> dict[str, pathlib.Path]:
    return {
        name: I18N / f"{module}.ts"
        for name, module in re.findall(r"import \{ (\w+) \} from '@/shared/i18n/(\w+)\.ts'", source)
    }


def _module_object(path: pathlib.Path, name: str) -> dict:
    source = path.read_text(encoding="utf-8")
    found = re.search(rf"export const {name} = ", source)
    assert found is not None, f"{path.name} exports {name}"
    return _Reader(source, found.end()).object()


def _flatten(entries: dict, imports: dict[str, pathlib.Path]) -> dict[str, dict]:
    """The catalog's entries, with every spread replaced by what it spreads."""

    flat: dict[str, dict] = {}
    for spread in entries[SPREADS]:
        name, *path = spread.split(".")
        target = _module_object(imports[name], name)
        for part in path:
            target = target[part]
        flat.update(_flatten(target, imports))
    flat.update({key: value for key, value in entries.items() if key != SPREADS})
    return flat


def catalog(locale: str) -> dict[str, dict]:
    """`health.finding` of one locale, as the browser assembles it."""

    source = (I18N / "locales" / f"{locale}.ts").read_text(encoding="utf-8")
    health = re.search(r"\n  health: \{", source)
    assert health is not None, f"{locale}.ts has a health block"
    finding = re.compile(r"\n    finding: ").search(source, health.end())
    assert finding is not None, f"{locale}.ts has health.finding"
    return _flatten(_Reader(source, finding.end()).object(), _imports(source))


class CatalogReaderTests(unittest.TestCase):
    def test_placeholders_are_in_the_displayed_string(self) -> None:
        source = r"{title: 'Runs\u{A0}—\u00a0\x7bcount\u007d {A0}'}"
        title = _Reader(source, 0).object()["title"]
        self.assertEqual("Runs\u00a0—\u00a0{count} {A0}", title)
        self.assertEqual(["count", "A0"], PLACEHOLDER.findall(title))

    def test_a_quoted_backslash_does_not_start_a_character_escape(self) -> None:
        self.assertEqual(r"\u{A0}", _Reader(r"{text: '\\u{A0}'}", 0).object()["text"])

    def test_a_malformed_character_escape_is_refused(self) -> None:
        for value in (r"\u{count}", r"\u{110000}", r"\x0"):
            with self.subTest(value=value), self.assertRaises(UnresolvedError):
                _Reader("{text: '" + value + "'}", 0).object()


class DoctorMessageTests(unittest.TestCase):
    emitted: ClassVar[Emissions]
    catalogs: ClassVar[dict[str, dict[str, dict]]]

    @classmethod
    def setUpClass(cls) -> None:
        cls.emitted = emissions()
        cls.catalogs = {locale: catalog(locale) for locale in LOCALES}

    def test_the_reader_resolves_every_code_and_parameter_expression(self) -> None:
        self.assertEqual([], self.emitted.unresolved)
        self.assertTrue(self.emitted.keys, "the reader found the doctor's checks")

    def test_every_code_has_a_title_and_a_detail_in_both_languages(self) -> None:
        for locale, entries in self.catalogs.items():
            for code in sorted(self.emitted.keys):
                with self.subTest(locale=locale, code=code):
                    words = entries.get(code)
                    self.assertIsInstance(words, dict, f"{code} is missing from {locale}")
                    assert isinstance(words, dict)
                    self.assertTrue(words.get("title"), f"{code} has no title in {locale}")
                    self.assertTrue(words.get("detail"), f"{code} has no detail in {locale}")

    def test_every_finding_says_what_to_do_in_both_languages(self) -> None:
        self.assertGreater(len(self.emitted.findings), 30)
        for locale, entries in self.catalogs.items():
            missing = [
                code
                for code in sorted(self.emitted.findings)
                if not entries[code].get("advice" if code == ADVISED_IN_PARTS else "fix")
            ]
            self.assertEqual([], missing, locale)

    def test_every_placeholder_has_a_value_at_every_call_that_emits_the_code(self) -> None:
        for locale, entries in self.catalogs.items():
            for code, calls in sorted(self.emitted.keys.items()):
                words = entries.get(code) or {}
                for part in ("title", "detail", "fix"):
                    text = words.get(part)
                    if not isinstance(text, str):
                        continue
                    for name in PLACEHOLDER.findall(text):
                        with self.subTest(locale=locale, code=code, part=part, name=name):
                            self.assertTrue(
                                all(name in keys for keys in calls),
                                f"{code}.{part} in {locale} fills {{{name}}}, which a call"
                                f" emitting it does not send: {calls}",
                            )

    def test_a_group_that_could_not_run_is_named_in_both_languages(self) -> None:
        # `check-failed` sends the group's id; without words the Russian heading
        # read "Store — Проверка не выполнилась".
        groups = guarded_groups()
        self.assertGreaterEqual(len(groups), 7, groups)
        for locale, entries in self.catalogs.items():
            named = entries["check-failed"].get("values", {}).get("group", {})
            for group in sorted(groups):
                with self.subTest(locale=locale, group=group):
                    self.assertTrue(named.get(group), f"{group} has no words in {locale}")

    def test_every_login_listener_state_has_words_in_both_languages(self) -> None:
        # A state with no entry would reach the sentence raw, as `enabled` once did.
        states = autostart_states()
        self.assertTrue({"enabled", "disabled", "stale", "foreign", "unknown"} <= states, states)
        for locale, entries in self.catalogs.items():
            named = entries["alerts-ready"].get("values", {}).get("autostart", {})
            for state in sorted(states):
                with self.subTest(locale=locale, state=state):
                    self.assertTrue(named.get(state), f"{state} has no words in {locale}")

    def test_the_catalog_holds_no_finding_the_doctor_cannot_emit(self) -> None:
        for locale, entries in self.catalogs.items():
            with self.subTest(locale=locale):
                self.assertEqual(set(), set(entries) - set(self.emitted.keys))


if __name__ == "__main__":
    unittest.main()
