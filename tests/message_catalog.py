"""The words the interface loads, read from the TypeScript they are written in.

`web/src/shared/i18n/locales/<locale>.ts` puts one locale's dictionary together from
the message modules beside it. `dictionary` reads that file and follows its spreads and
references into the modules, so a test compares with what the browser says and keeps no
list of its own. It needs neither Node nor a build. An expression it cannot resolve is
refused with `UnresolvedError`.
"""

from __future__ import annotations

import pathlib
import re
from collections.abc import Iterator

ROOT = pathlib.Path(__file__).resolve().parents[1]
#: The directories this module reads whole, as tests/affected.py takes them.
READS_DIRECTORIES = ("web/src/shared/i18n",)
I18N = ROOT / "web" / "src" / "shared" / "i18n"
CHARACTER_ESCAPE = re.compile(r"u\{[0-9a-f]+\}|u[0-9a-f]{4}|x[0-9a-f]{2}", re.IGNORECASE)
CONTROL_ESCAPES = {"n": "\n", "r": "\r", "t": "\t"}
SPREADS = "..."


class UnresolvedError(ValueError):
    """An expression a reader of source does not know how to resolve."""


class Reference(str):
    """A value written as a name, such as `openMessages.en.open`, and not as a string."""


class Reader:
    """The object-literal subset the message catalogs are written in.

    Quoted or bare keys, string values, nested objects, `...name.path` spreads and
    a `name.path` as a value. Anything else is refused, because a reader that skipped
    it would hide from its test a message the browser shows.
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
                out.append(CONTROL_ESCAPES.get(self.text[self.at], self.text[self.at]))
                self.at += 1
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
                    entries[key] = Reference(self._name())
            self._skip()
            if self.text.startswith(",", self.at):
                self.at += 1


def _named(name: str, imports: dict[str, pathlib.Path]) -> dict:
    """What `name.path` stands for in a module with these imports, resolved."""

    module, *path = name.split(".")
    if module not in imports:
        raise UnresolvedError(f"{name}: no import of {module}")
    found = _exported(imports[module], module)
    for part in path:
        found = found[part]
    return found


def _resolved(entries: dict, imports: dict[str, pathlib.Path]) -> dict:
    """The entries with every spread and every reference replaced by what it names."""

    found: dict = {}
    for spread in entries[SPREADS]:
        found.update(_named(spread, imports))
    for key, value in entries.items():
        if isinstance(value, Reference):
            found[key] = _named(value, imports)
        elif isinstance(value, dict):
            found[key] = _resolved(value, imports)
        elif key != SPREADS:
            found[key] = value
    return found


def _exported(path: pathlib.Path, name: str) -> dict:
    source = path.read_text(encoding="utf-8")
    found = re.search(rf"export const {name} = ", source)
    if found is None:
        raise UnresolvedError(f"{path.name} does not export {name}")
    imports = {
        imported: I18N / f"{module}.ts"
        for imported, module in re.findall(
            r"import \{ (\w+) \} from '@/shared/i18n/(\w+)\.ts'", source
        )
    }
    return _resolved(Reader(source, found.end()).object(), imports)


def dictionary(locale: str) -> dict:
    """One locale's messages, nested by their keys, as the browser assembles them."""

    return _exported(I18N / "locales" / f"{locale}.ts", locale)


def messages(entries: dict) -> Iterator[str]:
    """Every message under these entries."""

    for value in entries.values():
        if isinstance(value, dict):
            yield from messages(value)
        else:
            yield value
