"""What a shell command is: a class from a closed list and a program name, never its text.

The text of a command (a Claude `Bash` or `PowerShell` call's `input.command`, a Codex
`CommandExecution`'s argv, a hook's `command`) is read here in memory and nothing of it
leaves but two words (K4). The rule, as the timeline design fixed it (L5, L6):

1. A command is split at `&&`, `||`, `;`, `|` and line breaks outside quotes, and the first
   link that runs something is read.
2. Assignments (`VAR=...`, a PowerShell `$x = ` value, path or date with the rest of its
   pipeline), shell set-up (`set`, `export`, `source`, `Set-StrictMode`, comments) and
   directory changes (`cd`, `Set-Location`, `pushd`) run nothing of the work and are passed.
3. The wrappers `env`, `timeout`, `time`, `nice`, `command`, `sudo`, `exec`, `nohup`,
   `stdbuf`, `caffeinate` and the call operator `&` are looked through. `timeout N <shell>`
   around a loop (`until`, `while`) is the exception: a wait, whose program is `timeout`.
4. A launcher's subcommand decides the class (`npm test` is `test`, `npx eslint` is `lint`):
   `npm`, `pnpm`, `yarn`, `bun`, `uv`, `poetry` (through `run`, `exec`, `x`), `python -m`,
   `npx`, `uvx`. For `python -m`, `npx`, `uvx` and `uv run` it is the program too.
5. A program is the last part of its path without the extension, in lower case, when that
   is a short plain word (`PROGRAM`), else None. An interpreter's program is what it runs:
   `python x.py` is `x`, `bash -c '...'` is read as the script it runs, and `python -c`
   runs no named program (its class is still `script`).

A Codex argv is one command unless a shell runs a script after `-c`, `-lc` or `-Command`
(`codex_script`).
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Sequence

#: The classes, closed.
WAIT = "wait"
PROCESS = "process"
SCRIPT = "script"
READ = "read"
VCS = "vcs"
LINT = "lint"
SEARCH = "search"
SHELL = "shell"
TEST = "test"
FILE = "file"
BUILD = "build"
PACKAGE = "package"
SERVICE = "service"
NETWORK = "network"
OTHER = "other"

#: Each class's programs, in the order a program is looked up.
_DICTIONARY: dict[str, frozenset[str]] = {
    TEST: frozenset({"pytest", "vitest", "jest", "playwright", "tox", "nox", "mocha"}),
    BUILD: frozenset(
        {"make", "cmake", "tsc", "vite", "msbuild", "dotnet", "cargo", "go", "webpack", "esbuild"}
        | {"rollup"}
    ),
    LINT: frozenset(
        {"ruff", "mypy", "typos", "semgrep", "eslint", "prettier", "black", "pyright"}
        | {"shellcheck", "biome", "stylelint", "vue-tsc", "markdownlint", "actionlint"}
        | {"yamllint", "vulture", "lint-imports", "oxlint", "knip"}
    ),
    VCS: frozenset({"git", "gh", "git-lfs"}),
    PACKAGE: frozenset(
        {"npm", "npx", "pnpm", "yarn", "pip", "pip3", "uv", "uvx", "poetry", "bun", "winget"}
        | {"choco", "scoop", "pipx", "conda"}
    ),
    SEARCH: frozenset(
        {"rg", "grep", "find", "fd", "ag", "select-string", "where", "which", "get-command"}
        | {"get-childitem", "ls", "dir", "tree", "gci", "findstr", "rga", "ripgrep", "locate"}
    ),
    READ: frozenset(
        {"cat", "head", "tail", "sed", "awk", "less", "wc", "get-content", "type", "jq", "sort"}
        | {"uniq", "cut", "diff", "stat", "file", "sha256sum", "md5sum", "xxd", "od", "gc"}
        | {"get-item", "get-filehash", "test-path", "certutil", "strings", "hexdump"}
    ),
    SCRIPT: frozenset(
        {"python", "python3", "py", "node", "deno", "pwsh", "powershell", "bash", "sh", "zsh"}
        | {"dash", "cmd", "ruby", "perl", "tsx", "ts-node", "wsl"}
    ),
    SERVICE: frozenset(
        {"valkama", "docker", "systemctl", "sc", "net", "schtasks", "sqlite3", "redis-cli"}
        | {"relkit", "agentmemory", "claude", "codex", "heavy-gate"}
    ),
    NETWORK: frozenset(
        {"curl", "wget", "invoke-webrequest", "invoke-restmethod", "iwr", "irm", "ssh", "scp"}
        | {"ping", "nslookup", "test-netconnection"}
    ),
    WAIT: frozenset({"sleep", "start-sleep", "until", "while", "wait", "wait-process", "timeout"}),
    PROCESS: frozenset(
        {"kill", "taskkill", "ps", "get-process", "stop-process", "start-process", "tasklist"}
        | {"get-ciminstance", "wmic", "netstat", "get-nettcpconnection", "pgrep", "pkill", "lsof"}
    ),
    FILE: frozenset(
        {"mkdir", "rm", "cp", "mv", "touch", "chmod", "ln", "remove-item", "new-item"}
        | {"copy-item", "move-item", "rename-item", "set-content", "out-file", "add-content"}
        | {"tar", "unzip", "zip", "expand-archive", "compress-archive", "rmdir", "del", "copy"}
        | {"move", "robocopy", "realpath", "readlink", "basename", "dirname", "split-path"}
        | {"join-path", "resolve-path", "du", "df", "tee"}
    ),
    SHELL: frozenset(
        {"echo", "printf", "date", "write-output", "write-host", "get-date", "pwd", "exit"}
        | {"get-location", "whoami", "hostname", "printenv", "uname", "test", "clear", "tr"}
        | {"measure-object", "select-object", "foreach-object", "where-object", "for", "if"}
        | {"format-table", "out-null", "out-string", "get-member", "convertfrom-json", "do"}
        | {"convertto-json", "base64", "xargs", "seq", "foreach", "function", "try"}
    ),
}
_CLASS_OF = {
    program: klass for klass, programs in reversed(_DICTIONARY.items()) for program in programs
}
#: Every class a command can have.
CLASSES = frozenset(_DICTIONARY) | {OTHER}

#: A program name as kept (K4).
PROGRAM = re.compile(r"[A-Za-z][A-Za-z0-9_+-]{0,31}")
_EXTENSION = re.compile(r"\.(?:exe|cmd|bat|ps1|sh|py|js|mjs|cjs|ts)$", re.I)
_PATH_SEPARATOR = re.compile(r"[\\/]")
#: A link of a command, or something a separator inside it must not split: a quoted string.
_SEPARATORS = re.compile(r"\"[^\"]*\"?|'[^']*'?|&&|\|\||[;|\n]")
#: A word: runs of plain characters and quoted strings with no space between them. A run is
#: taken whole rather than a character at a time, which is what makes it fast.
_TOKEN = re.compile(r"(?:[^\s\"']+|\"[^\"]*\"?|'[^']*'?)+")
_ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
_POWERSHELL_ASSIGNMENT = re.compile(r"\$[A-Za-z_][A-Za-z0-9_:]*\s*=\s*(.*)", re.S)
#: What a PowerShell assignment's value may start with when it is a value, not a command.
_VALUE_START = frozenset("\"'$@[0123456789-{")
#: Commands a PowerShell assignment computes a value with for the work that follows.
_VALUE_COMMANDS = frozenset(
    {"resolve-path", "join-path", "split-path", "get-date", "get-location", "test-path"}
    | {"get-item", "convertfrom-json", "get-content", "get-childitem", "new-object", "pwd"}
    | {"get-command", "date"}
)
_DIRECTORY_CHANGES = frozenset(
    {"cd", "set-location", "sl", "pushd", "popd", "chdir", "push-location", "pop-location"}
)
_SETUP = frozenset(
    {"set", "export", "source", ".", "set-strictmode", "unset", "setlocal", "chcp", "shopt"}
    | {"trap", "ulimit", "umask", "alias", "declare", "local", "true", ":", "import-module"}
)
_WRAPPERS = frozenset(
    {"env", "timeout", "time", "nice", "command", "sudo", "exec", "nohup", "stdbuf", "caffeinate"}
)
_SHELLS = frozenset({"bash", "sh", "zsh", "dash", "pwsh", "powershell", "cmd"})
#: The flags after which a shell runs the script that follows.
_SCRIPT_FLAGS = frozenset({"-c", "-lc", "-Command", "-command", "/c", "/C"})
_PYTHONS = frozenset({"python", "python3", "py"})
#: Interpreters whose program is the script they run.
_INTERPRETERS = _PYTHONS | {"node", "deno", "ruby", "perl", "tsx", "ts-node"} | _SHELLS
#: Interpreter flags that take the next word as their value.
_VALUED_FLAGS = frozenset(
    {"-X", "-W", "-r", "--require", "--import", "--loader", "-File", "-file", "-f"}
    | {"-ExecutionPolicy", "-executionpolicy", "-WorkingDirectory", "-o"}
)
#: Interpreter flags after which the code itself follows: no program is named.
_CODE_FLAGS = frozenset({"-e", "--eval", "-p", "--print"})
_LAUNCHERS = frozenset({"npm", "pnpm", "yarn", "bun", "uv", "poetry"})
_RUNNERS = frozenset({"run", "exec", "x"})
#: Launchers whose subcommand is the program they run.
_RUN_LAUNCHERS = frozenset({"npx", "uvx", "pnpx", "bunx"})
_TEST_SUBS = frozenset({"pytest", "test", "vitest", "jest", "playwright", "unittest", "tox", "nox"})
_LINT_SUBS = frozenset(
    {"ruff", "mypy", "lint", "eslint", "typos", "pyright", "typecheck", "check-types", "format"}
    | {"prettier", "black", "semgrep"}
)
_BUILD_SUBS = frozenset({"build", "compile", "bundle", "tsc", "vite"})
#: How many links of a command are read before it is given up as naming nothing.
_MOST_LINKS = 64
#: How much of a link its words are read from.
_TOKENS_HEAD = 256
#: A command that opens with a plain program name, and the names that need the whole rule.
_PLAIN_HEAD = re.compile(r"\s*([A-Za-z][A-Za-z0-9_+-]{0,31})(?=[ \t\r\n]|$)")
_SPECIAL = _WRAPPERS | _SETUP | _DIRECTORY_CHANGES | _INTERPRETERS | _LAUNCHERS | _RUN_LAUNCHERS
#: A first link the rule passes (rule 2) in its two common shapes, a directory change and a
#: PowerShell variable set to a quoted value, with the separator after it.
_SKIPPED_PREFIX = re.compile(
    r"\s*(?:(?:cd|set-location|sl|pushd|push-location|chdir)\s+"
    r"(?:\"[^\"]*\"|'[^']*'|[^\s;&|\"'$]+)"
    r"|\$[A-Za-z_][A-Za-z0-9_:]*\s*=\s*(?:\"[^\"]*\"|'[^']*'))"
    r"[ \t]*(?:&&|;|\r?\n)",
    re.I,
)


def classify(script: object) -> tuple[str, str | None]:
    """A command's class and program (see the module); `other` and None when it names none."""

    if not isinstance(script, str) or not script.strip():
        return OTHER, None
    at = 0
    while (prefix := _SKIPPED_PREFIX.match(script, at)) is not None:
        at = prefix.end()
    head = _PLAIN_HEAD.match(script, at)
    if head is not None:
        name = head.group(1).lower()
        if name not in _SPECIAL:
            # Most commands open with the program itself, which decides alone.
            return _CLASS_OF.get(name, OTHER), name
    return _first(script, 0)


def program(script: object) -> str | None:
    """The program a command runs, as a hook's is kept (L5)."""

    return classify(script)[1]


def codex_script(argv: object) -> str:
    """The command a Codex argv runs: a shell's script after its flag, else the argv as one (L6)."""

    if isinstance(argv, str):
        return argv
    if not isinstance(argv, Sequence) or not argv:
        return ""
    words = [word for word in argv if isinstance(word, str)]
    if not words:
        return ""
    if _name(words[0]) in _SHELLS:
        for index, word in enumerate(words[1:], 1):
            if word in _SCRIPT_FLAGS:
                return " ".join(words[index + 1 :])
    return " ".join(_quoted(word) for word in words)


def _quoted(word: str) -> str:
    if not word or any(char in word for char in " \t\n;|&\"'"):
        return "'" + word.replace("'", "") + "'"
    return word


def _name(token: str) -> str | None:
    """A token as a program name (rule 5), or None.

    The same few programs open most commands, so a name is remembered by the token's hash:
    the cache holds numbers and names, never the token, which may be a path.
    """

    key = hash(token)
    if key in _NAMES:
        return _NAMES[key]
    if len(_NAMES) >= _MOST_NAMES:
        _NAMES.clear()
    found = _NAMES[key] = _named(token)
    return found


_NAMES: dict[int, str | None] = {}
_MOST_NAMES = 4096


def _named(token: str) -> str | None:
    token = token.strip("\"'`()[]{}@")
    if not token or token.startswith("$") or "=" in token:
        return None
    base = _EXTENSION.sub("", _PATH_SEPARATOR.split(token)[-1])
    return base.lower() if PROGRAM.fullmatch(base) else None


def _links(script: str) -> Iterator[tuple[str, bool]]:
    """Each link of a command, and whether a pipe leads into it."""

    start, piped = 0, False
    for found in _SEPARATORS.finditer(script):
        separator = found.group()
        if separator[0] in "\"'":
            continue
        yield script[start : found.start()], piped
        start, piped = found.end(), separator == "|"
    yield script[start:], piped


def _tokens(link: str) -> list[str]:
    """A link's words, from its first `_TOKENS_HEAD` characters: what follows names nothing."""

    return [
        token.replace('"', "").replace("'", "") for token in _TOKEN.findall(link, 0, _TOKENS_HEAD)
    ]


def _first(script: str, depth: int) -> tuple[str, str | None]:
    skipping = False
    for count, (link, piped) in enumerate(_links(script)):
        if count >= _MOST_LINKS:
            break
        if piped and skipping:
            continue  # the rest of a pipeline whose head computed a value
        skipping = False
        text = link.strip()
        assigned = _POWERSHELL_ASSIGNMENT.fullmatch(text)
        if assigned:
            text = assigned.group(1).strip().lstrip("(").strip()
            head = _tokens(text)[:1]
            if not text or text[0] in _VALUE_START or (head and _name(head[0]) in _VALUE_COMMANDS):
                skipping = True
                continue
        if not text or text.startswith("#"):
            continue
        found = _command(_tokens(text), depth)
        if found is not None:
            return found
    return OTHER, None


def _command(tokens: list[str], depth: int) -> tuple[str, str | None] | None:
    """What one link runs, or None when it runs nothing of the work (rule 2)."""

    while tokens and (_ASSIGNMENT.match(tokens[0]) or tokens[0] in ("&", "!", "(")):
        tokens = tokens[1:]
    if not tokens or tokens[0].startswith("$"):
        return None
    name = _name(tokens[0].lstrip("&("))
    while name in _WRAPPERS and len(tokens) > 1:
        rest = tokens[1:]
        while rest and (
            rest[0].startswith("-")
            or rest[0].rstrip("smhd").replace(".", "").isdigit()
            or _ASSIGNMENT.match(rest[0])
        ):
            rest = rest[1:]
        if not rest:
            break
        inner = _name(rest[0])
        if name == "timeout" and inner in _SHELLS and _loops(rest[1:]):
            return WAIT, "timeout"
        tokens, name = rest, inner
    if name in _SETUP or name in _DIRECTORY_CHANGES:
        return None
    if name is None:
        return OTHER, None
    return _launched(name, tokens[1:], depth)


def _loops(words: list[str]) -> bool:
    return any(
        word in ("until", "while") or word.startswith(("until ", "while ")) for word in words
    )


def _launched(name: str, rest: list[str], depth: int) -> tuple[str, str | None]:
    """The class and program of `name` run with `rest` (rules 4 and 5)."""

    if name in _INTERPRETERS:
        return _interpreted(name, rest, depth)
    if name in _RUN_LAUNCHERS:
        sub = _first_word(rest)
        return (_sub_class(sub) or _class(sub, name), sub or name) if sub else (_class(name), name)
    if name in _LAUNCHERS:
        plain = [word for word in rest if not word.startswith("-")]
        sub = _name(plain[0]) if plain else None
        if sub in _RUNNERS and len(plain) > 1:
            sub = _name(plain[1])
            if name == "uv" and sub is not None:
                return _sub_class(sub) or _class(sub, SCRIPT), sub
        return _sub_class(sub) or _class(name), name
    return _class(name), name


def _interpreted(name: str, rest: list[str], depth: int) -> tuple[str, str | None]:
    """An interpreter's class and the program it runs (Q8): a script, a module or a shell's code."""

    index = 0
    while index < len(rest):
        word = rest[index]
        if name in _SHELLS and word in _SCRIPT_FLAGS:
            code = " ".join(rest[index + 1 :])
            if depth < 2 and code.strip():
                return _first(code, depth + 1)
            return SCRIPT, None
        if name in _PYTHONS and word == "-m":
            module = _name(rest[index + 1]) if index + 1 < len(rest) else None
            return (
                (_sub_class(module) or _class(module, SCRIPT), module) if module else (SCRIPT, None)
            )
        if (name in _PYTHONS and word == "-c") or word in _CODE_FLAGS:
            return SCRIPT, None
        if word in _VALUED_FLAGS and not (word in ("-File", "-file", "-f") and name in _SHELLS):
            index += 2
            continue
        if word.startswith("-"):
            index += 1
            continue
        return SCRIPT, _name(word)
    return SCRIPT, None


def _first_word(rest: list[str]) -> str | None:
    for word in rest:
        if not word.startswith("-"):
            return _name(word)
    return None


def _sub_class(sub: str | None) -> str | None:
    if sub in _TEST_SUBS:
        return TEST
    if sub in _LINT_SUBS:
        return LINT
    if sub in _BUILD_SUBS:
        return BUILD
    return None


def _class(name: str | None, otherwise: str | None = None) -> str:
    found = _CLASS_OF.get(name) if name is not None else None
    if found is not None:
        return found
    if otherwise is not None:
        return _CLASS_OF.get(otherwise, otherwise if otherwise in CLASSES else OTHER)
    return OTHER
