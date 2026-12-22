"""Which check a shell command line runs, when its exit status is that check's own.

`recognise` reads one command line the way both shells an agent uses read it, and
answers None for anything it is not sure of. A pipe, `||`, a command after the check,
a background run, a substitution, a wrapper it does not know and an option that lists,
describes or rewrites instead of checking all leave the status saying something else
than that the check passed, so none of them is a check here.

The tables are the whole policy, and a new wrapper or program is one entry.
`_WRAPPERS` end with the status of the command after their `--`. `_TOOLS` name the
options a program may be given, so an unknown option is refused. A project's own
scripts and npm scripts are known by a name that says "check", since their options are
the project's.

It runs after every shell call, so it imports only `os` and stops at the first
character it cannot take.
"""

from __future__ import annotations

import os

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Collection

#: The longest line read; a longer one is a script, not one check.
MAX_LINE = 4000


def _set(words: str) -> frozenset[str]:
    return frozenset(words.split())


#: Variables that may be set before a check: none of them changes which tests run.
_SETTINGS = _set(
    "CI FORCE_COLOR HEAVY_GATE_WAIT NO_COLOR PATH PYTHONDONTWRITEBYTECODE PYTHONIOENCODING"
    " PYTHONUTF8"
)
#: Stands in a word for a variable, whose value is not known. Only a setting may hold one.
_UNKNOWN = "\0"
#: PowerShell also reads these as quotes, even inside a string the ASCII ones opened.
_CURLY_QUOTES = "\u2018\u2019\u201a\u201b\u201c\u201d\u201e"

_SHELL_FLAGS = _set("-nologo -noninteractive -noprofile")
# Without `-O`, which drops the assertions a test may rest on.
_PYTHON_FLAGS = _set("-B -E -I -P -S -s -u")
_PYTHON_VALUES = _set("-W -X")

#: By program and first word: the options with a value, and those without.
_WRAPPERS = {
    ("heavy-gate", "run"): (_set("--kind --pid --size --want"), _set("--no-wait --wait")),
    ("heavy-gate", "quiet"): (_set(""), _set("")),
    ("heavy_gate.py", "run"): (_set("--kind --size --want"), _set("--no-wait --wait")),
    ("run_record.py", "run"): (_set("--cwd --name --out --watch"), _set("--allow-dirty")),
}

#: By the words that start a check: the options with a value, and those without.
_TOOLS: dict[tuple[str, ...], tuple[frozenset[str], frozenset[str]]] = {
    ("unittest",): (
        _set("-k -p -s -t --durations --pattern --start-directory --top-level-directory"),
        _set("-b -c -f -q -v --buffer --catch --failfast --locals --quiet --verbose"),
    ),
    ("pytest",): (
        _set("-k -m -n --durations --maxfail --tb --timeout"),
        _set("-l -q -s -v -vv -x --exitfirst --quiet --verbose"),
    ),
    ("mypy",): (_set("-m -p --config-file"), _set("--strict")),
    ("ruff", "check"): (
        _set("--config --output-format"),
        _set("-q --no-cache --no-fix --quiet"),
    ),
    ("ruff", "format", "--check"): (_set("--config"), _set("-q --no-cache --quiet")),
    ("typos",): (_set("-c --config"), _set("")),
    ("vulture",): (_set("--min-confidence"), _set("")),
    ("lint-imports",): (_set("--cache-dir --config"), _set("")),
    ("cargo", "test"): (
        _set("-p --package --test"),
        _set("--all-features --lib --locked --release --workspace"),
    ),
    ("go", "test"): (_set("-count -run -timeout"), _set("-cover -race -short -v")),
    ("playwright", "test"): (
        _set(
            "-c -g -j --config --grep --grep-invert --max-failures --project --repeat-each"
            " --reporter --retries --shard --timeout --workers"
        ),
        _set("-x"),
    ),
    ("vitest", "run"): (
        _set("-t --config --maxWorkers --project --reporter --testNamePattern"),
        _set("--coverage"),
    ),
    ("vitest", "related"): (_set("--config --maxWorkers --project --reporter"), _set("--run")),
}
_PYTHON_MODULES = _set("mypy pytest ruff unittest vulture")
#: Programs run by their own name; `unittest` is only a module.
_PROGRAMS = frozenset(words[0] for words in _TOOLS) - {"unittest"}

_CHECK_WORDS = _set("check doctor gates lint test tests typecheck validate verify")
#: Project scripts that check under a name that does not say so.
_CHECK_SCRIPTS = _set("affected.py commit_subjects.py parallel.py")
#: Options with which a script reports, rewrites or forgives instead of checking.
_NO_CHECK = _set(
    "-h -u -V -w --co --collect-only --dry --dry-run --exit-zero --fix --help --init --list"
    " --list-tests --no-run --pass-with-no-tests --passWithNoTests --print-config --setup-only"
    " --setup-plan --update --update-snapshots --version --watch --write"
)
#: Parts of an npm script's name with which it is not one finished check.
_NO_CHECK_NAMES = _set("fix list open ui update watch write")
_SECRETS = ("apikey", "api-key", "api_key", "auth", "credential", "passw", "secret", "token")


class _Op(str):
    """A shell operator, told from the same characters in quotes."""

    __slots__ = ()


def recognise(
    line: str, cwd: str, *, powershell: bool, moved: bool = False
) -> tuple[list[str], str] | None:
    """The check's own words and the directory it ran in, or None.

    `moved` says that `cwd` was read after the line ran, so a `cd` in it may have changed
    it already. A relative one then names no certain place, and its check is refused.

    The interpreter's path, the wrappers and the settings before it are left out: they
    do not say what was checked, and a path would put a home directory in the store.
    """

    found = _line(line, cwd, powershell, moved)
    if found is None or _UNKNOWN in found[1]:
        return None
    if any(_UNKNOWN in word or _secret(word) for word in found[0]):
        return None
    return found


def place(cwd: str, path: str) -> str:
    """`path` seen from `cwd`; Git Bash's `/c/x` is `C:/x`."""

    if os.name == "nt" and path[:1] == "/" and path[1:2].isalpha() and path[2:3] in ("", "/"):
        path = f"{path[1]}:{path[2:] or '/'}"
    return os.path.normpath(os.path.join(cwd, path))


def _line(line: str, cwd: str, powershell: bool, moved: bool) -> tuple[list[str], str] | None:
    line = line.strip()
    parts = _split(line, powershell) if len(line) <= MAX_LINE else None
    statements = _statements(parts) if parts else None
    if statements is None:
        return None
    for statement in statements[:-1]:
        # Only an absolute place leaves an empty start behind.
        after = _before(statement, "" if moved else cwd, powershell)
        if after is None or (after and moved and not os.path.isabs(after)):
            return None
        cwd = after or cwd
    words = statements[-1]
    if isinstance(words[0], _Op):
        if words[0] != "&":
            return None
        words = words[1:]
    while not powershell and words and _sets(words[0]):
        words = words[1:]
    return _command(words, cwd, powershell, moved)


def _split(text: str, powershell: bool) -> list[str] | None:
    """The words and operators of a line, or None where its reading is not certain."""

    parts: list[str] = []
    word: str | None = None
    at, end = 0, len(text)
    if powershell and any(quote in text for quote in _CURLY_QUOTES):
        return None
    while at < end:
        char = text[at]
        if char in "'\"":
            close = text.find(char, at + 1)
            if close < 0 or text[close + 1 : close + 2] in ("'", '"'):
                return None
            inner = text[at + 1 : close]
            if char == '"':
                if "$(" in inner or "`" in inner:
                    return None
                inner = inner.replace("$", _UNKNOWN)
            if char == '"' and not powershell and ("\\\\" in inner or inner.endswith("\\")):
                return None
            word = (word or "") + inner
            at = close + 1
            continue
        if char == "$" and not powershell and text[at + 1 : at + 2].isalpha():
            word = (word or "") + _UNKNOWN
            at += 1
            continue
        if char not in " \t&;>$":
            if (
                char in "|<(){}[]`\n\r\0"
                or (word is None and char in "~#@!")
                or (char == "\\" and not powershell)
                or (char == "," and powershell)
            ):
                return None
            word = (word or "") + char
            at += 1
            continue
        # Everything below ends a word. The digit of `2>` belongs to the redirection.
        if word is not None and not (char == ">" and word in ("1", "2")):
            if char == "$":
                return None
            parts.append(word)
        word = None
        last = parts[-1] if parts else None
        starts = last is None or (isinstance(last, _Op) and last in ("&&", ";"))
        if char == "&" and text.startswith("&&", at):
            parts.append(_Op("&&"))
            at += 2
        elif char == ";" or char == "&":
            # A single `&` is PowerShell's call operator where a statement starts, and
            # a background run in both shells after one.
            if not powershell or starts != (char == "&"):
                return None
            parts.append(_Op(char))
            at += 1
        elif char == ">":
            at += 2 if text.startswith(">>", at) else 1
            joined = text[at : at + 2] in ("&1", "&2")
            at += 2 if joined else 0
            if joined and text[at : at + 1] not in ("", " ", "\t", ";", "&"):
                return None
            parts.append(_Op(">&" if joined else ">"))
        elif char == "$":
            name = value = at + 5
            while value < end and (text[value].isalnum() or text[value] == "_"):
                value += 1
            variable = text[name:value]
            while text[value : value + 1] == " ":
                value += 1
            if (
                not (powershell and starts and text[at:name].lower() == "$env:")
                or text[value : value + 1] != "="
            ):
                return None
            parts += [_Op("$env"), variable]
            at = value + 1
        else:
            at += 1
    if word is not None:
        parts.append(word)
    return parts


def _statements(parts: list[str]) -> list[list[str]] | None:
    """The commands of a line, without the redirections at the end of each."""

    found: list[list[str]] = [[]]
    redirected = target = False
    for part in parts:
        operator = part if isinstance(part, _Op) else ""
        if target:
            if operator:
                return None
            target = False
        elif operator in ("&&", ";"):
            if not found[-1]:
                return None
            found.append([])
            redirected = False
        elif operator in (">", ">&"):
            if not found[-1]:
                return None
            redirected, target = True, operator == ">"
        elif redirected:
            return None  # A word after a redirection is still the command's; it is rare.
        else:
            found[-1].append(part)
    return None if target or not found[-1] else found


def _sets(word: str) -> bool:
    """Whether a Bash word gives one of the settings a value."""

    name, equals, _ = word.partition("=")
    return bool(equals) and name in _SETTINGS


def _before(words: list[str], cwd: str, powershell: bool) -> str | None:
    """Where the next command runs, when this one only moves there or sets a setting."""

    if isinstance(words[0], _Op):
        setting = words[0] == "$env" and len(words) == 3 and words[1].upper() in _SETTINGS
        return cwd if setting else None
    name, rest = words[0], words[1:]
    if name == "export" and not powershell:
        return cwd if all(_sets(word) for word in rest) else None
    if powershell:
        name = name.lower()
        if len(rest) == 2 and rest[0].lower() in ("-literalpath", "-path"):
            rest = rest[1:]
    if name != "cd" and not (powershell and name == "set-location"):
        return None
    if len(rest) != 1 or not rest[0] or rest[0].startswith("-"):
        return None
    return place(cwd, rest[0])


def _command(
    words: list[str], cwd: str, powershell: bool, moved: bool
) -> tuple[list[str], str] | None:
    """Through the wrappers to the check, or None where one of them is not known."""

    while len(words) > 1:
        name = _name(words[0])
        if name in ("bash", "sh"):
            return _line(words[2], cwd, False, moved) if _one(words, ("-c", "-lc")) else None
        if name in ("powershell", "pwsh"):
            words = [name, *(w for w in words[1:] if w.lower() not in _SHELL_FLAGS)]
            return _line(words[2], cwd, True, moved) if _one(words, ("-c", "-command")) else None
        if name == "npm":
            return _npm(words, cwd)
        if name in ("npx", "timeout"):
            words = words[1:]
            if name == "timeout":
                if powershell or not words[0].rstrip("smh").isdigit():
                    return None
                words = words[1:]
            continue
        interpreted = name.rstrip("0123456789.") == "python"
        if interpreted:
            words = _python(words)
            if not words:
                return None
            if words[0] == "-m":
                module = words[1:]
                known = bool(module) and module[0] in _PYTHON_MODULES and _tool(module)
                return (["python", *words], cwd) if known else None
            name = _name(words[0])
        wrapper = _WRAPPERS.get((name, words[1])) if len(words) > 1 else None
        if wrapper is None:
            if interpreted:
                return _script(words, cwd)
            break
        passed = _past_options(words[2:], *wrapper)
        if passed is None or words[2 + passed[0] :][:1] != ["--"]:
            return None
        if "--cwd" in passed[1]:
            cwd = place(cwd, passed[1]["--cwd"])
        words = words[3 + passed[0] :]
    if not words:
        return None
    words = [_name(words[0]), *words[1:]]
    return (words, cwd) if words[0] in _PROGRAMS and _tool(words) else None


def _one(words: list[str], options: tuple[str, ...]) -> bool:
    """Whether a shell is given one whole line, and nothing beside it."""

    return len(words) == 3 and words[1].lower() in options


def _name(word: str) -> str:
    """A program by its file name, without the suffix Windows runs it by."""

    name = word.replace("\\", "/").rpartition("/")[2]
    stem, dot, suffix = name.rpartition(".")
    return stem if dot and suffix.lower() in ("bat", "cmd", "exe", "ps1") else name


def _past_options(
    words: list[str], values: Collection[str], flags: Collection[str]
) -> tuple[int, dict[str, str]] | None:
    """Where the leading options end and the value of each that has one; None at another."""

    at = 0
    given: dict[str, str] = {}
    while at < len(words) and words[at].startswith("-") and words[at] != "--":
        name, equals, value = words[at].partition("=")
        if name in values:
            if not equals:
                at += 1
                if at == len(words):
                    return None
                value = words[at]
            given[name] = value
        elif equals or name not in flags:
            return None
        at += 1
    return at, given


def _tool(words: list[str]) -> bool:
    """Whether a known program checks under these options."""

    for size in (1, 2, 3):
        options = _TOOLS.get(tuple(words[:size]))
        if options is None:
            continue
        at = size
        while at < len(words):
            passed = _past_options(words[at:], *options)
            if passed is None or words[at] == "--":
                return False
            at += passed[0] or 1
        return True
    return False


def _python(words: list[str]) -> list[str]:
    """What an interpreter runs: `-m` and a module's words, or a script's; else nothing."""

    at = 1
    while at < len(words) and words[at] != "-m" and words[at].startswith("-"):
        if words[at] in _PYTHON_VALUES:
            at += 1
        elif words[at] not in _PYTHON_FLAGS:
            return []
        at += 1
    return words[at:]


def _checks(words: list[str]) -> bool:
    """Whether a project's own script still checks under these arguments."""

    return not any(word.partition("=")[0] in _NO_CHECK for word in words)


def _script(words: list[str], cwd: str) -> tuple[list[str], str] | None:
    name = _name(words[0])
    stem = name.removesuffix(".py")
    if stem == name or not _checks(words[1:]):
        return None
    named = name in _CHECK_SCRIPTS or stem in _CHECK_WORDS or stem.startswith("test_")
    if not named and (len(words) < 2 or words[1] not in _CHECK_WORDS):
        return None
    if name == "run_record.py" and "--tree" in words[:-1]:
        # The verdict is about the tree the option names, wherever it is asked for.
        cwd = place(cwd, words[words.index("--tree") + 1])
    return ["python", *words], cwd


def _npm(words: list[str], cwd: str) -> tuple[list[str], str] | None:
    passed = _past_options(words[1:], ("-C", "--prefix"), ("-s", "--silent"))
    if passed is None:
        return None
    for folder in passed[1].values():
        cwd = place(cwd, folder)
    rest = words[1 + passed[0] :]
    run = rest[1:] if rest[:1] == ["run"] else rest
    if not run or (run is rest and run[0] != "test"):
        return None
    parts = run[0].replace("-", ":").split(":")
    if parts[0] not in _CHECK_WORDS or not _NO_CHECK_NAMES.isdisjoint(parts):
        return None
    split = run.index("--") if "--" in run else len(run)
    # Before `--` an option is npm's own, and with `--if-present` it may run nothing.
    if any(word.startswith("-") for word in run[1:split]) or not _checks(run[split:]):
        return None
    return ["npm", *rest], cwd


def _secret(word: str) -> bool:
    """Whether a word may carry a value that must not be kept: a URL or a named secret."""

    name, equals, _ = word.partition("=")
    named = word.startswith("-") or equals
    return "://" in word or bool(named and any(part in name.lower() for part in _SECRETS))
