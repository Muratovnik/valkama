"""Whether one Claude Code shell call made the commits of a record.

Claude Code gives a subagent's shell the session of the conversation that started it and
nothing that names the agent, so a record says which session made a commit and not which
agent. The hook input of a shell call names its agent, its command, its folder and its
output, and the record names the work tree committed in. `made` joins the two: a call
made the commit when

- its output names the commit the way `git commit` does, `[<branch> <hash>] <subject>`; or
- its command runs a Git command that makes commits, in the record's work tree.

The time alone decides nothing: while one agent's tests run for ten minutes, another
agent of the same session commits.

It reads a command as far as finding where Git runs needs: `cd` and its PowerShell names,
which last to the end of the parentheses they stand in, `git -C`, variables the command
itself sets, and the shell scripts it runs, read from their files as the hook finds them. A
text handed on whole, a here-document or a here-string, is no command. A folder it cannot
tell is looked for among the paths the command names. A call nothing vouches for made no commit it knows of,
and the record waits for the session's conversation (`commit_records.taken`).
"""

from __future__ import annotations

import os
import re

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping

#: The Git commands that leave a commit the Git hook reports.
MAKING = frozenset({"commit", "merge", "cherry-pick", "revert", "rebase", "pull"})
#: The words that change the folder of the commands after them.
_MOVES = frozenset({"cd", "pushd", "chdir", "sl", "set-location", "push-location"})
#: Git's own options before its command that take the next word.
_VALUED = frozenset({"-c", "--git-dir", "--work-tree", "--namespace"})
#: What `git commit` prints of the commit it made: the last word in the brackets.
_PRINTED = re.compile(r"\[[^\]\n]*?\b([0-9a-f]{7,64})\]")
#: A word, its quoted parts whole; or what ends a simple command.
_WORD = re.compile(r"""(?:"[^"]*"|'[^']*'|[^\s;&|()<>"'])+|[;&|()\n]+""")
_ENDS = frozenset(";&|()\n")
#: A here-document of a POSIX shell, its body last, and a here-string of PowerShell. The
#: body is text with quotes and brackets of its own, and is no command of the call.
_HERE_DOCUMENT = re.compile(
    r"(?<!<)<<-?[ \t]*(['\"]?)([A-Za-z_]\w*)\1(?P<rest>[^\n]*)\n(?:.*?\n)??[ \t]*\2[ \t]*(?=\r?\n|$)",
    re.DOTALL,
)
_HERE_STRING = re.compile(r"@(['\"])[ \t]*\r?\n.*?\n\1@", re.DOTALL)
#: A shell at the end of a line that starts a here-document: the shell runs that body.
_FED_SHELL = re.compile(r"(?:^|[\s;&|(/])(?:bash|dash|zsh|sh)(?:\.exe)?(?:\s+-\w+)*\s*$")
#: `NAME=value` of a POSIX shell, and `$name=value` of PowerShell.
_ASSIGNED = re.compile(r"\$?([A-Za-z_]\w*)=(.*)", re.DOTALL)
_VARIABLE = re.compile(r"\$(?:\{(\w+)\}|(\w+))")
#: Git Bash's form of a drive: `/c/work`.
_DRIVE = re.compile(r"/([A-Za-z])(?=/|$)")
#: The words that set a variable for what follows them.
_SETS = frozenset({"export", "local", "readonly", "declare", "typeset"})
#: The programs that run the script file named after them, and the words that run it in the
#: shell that reads them, which keeps its folder and variables.
_SHELLS = frozenset({"bash", "sh", "dash", "zsh", "pwsh", "powershell"})
_SOURCING = frozenset({".", "source"})
_SCRIPTS = (".sh", ".bash", ".ps1")
#: The most of a script that is read, and how deep one script is followed into another.
_SCRIPT_BYTES = 64 * 1024
_SCRIPTS_DEEP = 3


def made(payload: Mapping[str, object], record: Mapping[str, object]) -> bool:
    """Whether the shell call of this hook input made the commits of this record."""

    commits = record["commits"]
    hashes = [str(commit["hash"]) for commit in commits] if isinstance(commits, list) else []
    printed = _PRINTED.findall(_output(payload))
    if any(whole.startswith(start) for whole in hashes for start in printed):
        return True
    given = payload.get("tool_input")
    command = given.get("command") if isinstance(given, dict) else None
    if not isinstance(command, str):
        return False
    # A record an earlier release wrote names the main checkout alone.
    tree = str(record.get("worktree") or record["root"])
    folder = payload.get("cwd")
    start = folder if isinstance(folder, str) and folder else None
    reading = _Reading(start)
    unknown = False
    for place in reading.places(command):
        if place is None:
            unknown = True
        elif within(place, tree):
            return True
    if not unknown:
        return False
    paths = [path for word in reading.named if (path := _path(word, start)) is not None]
    return any(within(path, tree) for path in paths)


def within(path: str, tree: str) -> bool:
    """Whether Git run in `path` works in the work tree `tree`: inside it, and in no
    repository nested in it."""

    from ..git_worktrees import canonical

    top, here = canonical(tree), canonical(path)
    while here != top:
        parent = os.path.dirname(here)
        if parent == here or os.path.exists(os.path.join(here, ".git")):
            return False
        here = parent
    return True


def _output(payload: Mapping[str, object]) -> str:
    """What the call printed: the texts of its response, or of a failed call's `error`."""

    response = payload.get("tool_response")
    texts = [*response.values()] if isinstance(response, dict) else [response]
    texts.append(payload.get("error"))
    return "\n".join(text for text in texts if isinstance(text, str))


class _Reading:
    """One command read from its start: the folder its shell stands in, the variables it has
    set, and in `named` every word of it, a variable's value for its assignment."""

    def __init__(
        self, folder: str | None, known: Mapping[str, str] | None = None, deep: int = 0
    ) -> None:
        self.folder = folder
        self.known = dict(known or {})
        self.deep = deep
        self.named: list[str] = []

    def places(self, command: str) -> Iterator[str | None]:
        """The folder of each Git command that makes commits; None for one that cannot be
        told."""

        outer: list[tuple[str | None, dict[str, str]]] = []
        simple: list[str] = []
        for found in _WORD.finditer(_commands(command) + "\n"):
            token = found.group()
            if token[0] in _ENDS:
                yield from self._ran(simple)
                simple = []
                # What a subshell changes ends with it.
                for mark in token:
                    if mark == "(":
                        outer.append((self.folder, dict(self.known)))
                    elif mark == ")" and outer:
                        self.folder, self.known = outer.pop()
                continue
            word = self._told(token.replace('"', "").replace("'", ""))
            assigned = _ASSIGNED.fullmatch(word)
            self.named.append(assigned[2] if assigned is not None else word)
            if assigned is not None and all(before in _SETS for before in simple):
                self.known[assigned[1]] = assigned[2]
                simple = []
            else:
                simple.append(word)

    def _told(self, word: str) -> str:
        """The word with the variables the command has set put in; `$name=value` of PowerShell
        keeps the name it sets."""

        start = word.find("=") if word.startswith("$") and _ASSIGNED.fullmatch(word) else 0
        return word[:start] + _VARIABLE.sub(
            lambda name: self.known.get(name[1] or name[2], name.group()), word[start:]
        )

    def _ran(self, simple: list[str]) -> Iterator[str | None]:
        """What one simple command does: it sets a variable, moves, runs a script or runs Git."""

        if len(simple) > 2 and simple[1] == "=":
            name = simple[0].removeprefix("$")
            self.known[name] = simple[2]  # PowerShell: `$tree = "D:/work"`
        elif simple and simple[0].lower() in _MOVES:
            targets = [word for word in simple[1:] if not word.startswith("-")]
            self.folder = _path(targets[0], self.folder) if targets else None
        elif (script := _script(simple)) is not None:
            yield from self._followed(script, sourced=simple[0] in _SOURCING)
        else:
            yield from _git_place(simple, self.folder)

    def _followed(self, script: str, *, sourced: bool) -> Iterator[str | None]:
        """The places of the script's own commands, run from where this shell stands."""

        path = _path(script, self.folder)
        text = _script_text(path) if path is not None and self.deep < _SCRIPTS_DEEP else None
        if text is None:
            return
        inside = _Reading(self.folder, self.known, self.deep + 1)
        yield from inside.places(text)
        if sourced:
            self.folder, self.known = inside.folder, inside.known


def _commands(text: str) -> str:
    """The command without the texts it hands on whole; the body a shell is fed stays."""

    def left(found: re.Match[str]) -> str:
        line = text[text.rfind("\n", 0, found.start()) + 1 : found.start()]
        return found.group() if _FED_SHELL.search(line) else found["rest"]

    return _HERE_DOCUMENT.sub(left, _HERE_STRING.sub("''", text))


def _script(simple: list[str]) -> str | None:
    """The shell script this simple command runs, by the name of its file; None when it runs
    none, and for one it only reads (`cat commit.sh`)."""

    at = next((n for n, word in enumerate(simple) if word.lower().endswith(_SCRIPTS)), None)
    if at is None:
        return None
    before = {_program(word) for word in simple[:at]}
    return simple[at] if at == 0 or before & (_SHELLS | _SOURCING) else None


def _script_text(path: str) -> str | None:
    """The start of a script's file, or None when it cannot be read."""

    try:
        with open(path, "rb") as handle:
            return handle.read(_SCRIPT_BYTES).decode("utf-8", "replace")
    except OSError, ValueError:
        return None


def _program(word: str) -> str:
    """The program a word names, without its folder and `.exe`."""

    return os.path.basename(word.replace("\\", "/")).lower().removesuffix(".exe")


def _git_place(simple: list[str], folder: str | None) -> Iterator[str | None]:
    """The folder of one simple command, when it is a Git command that makes commits."""

    at = next((index for index, word in enumerate(simple) if _program(word) == "git"), None)
    if at is None:
        return
    rest = iter(simple[at + 1 :])
    for word in rest:
        if word == "-C":
            folder = _path(next(rest, ""), folder)
        elif word in _VALUED:
            next(rest, "")
        elif not word.startswith("-"):
            if word in MAKING:
                yield folder
            return


def _path(word: str, folder: str | None) -> str | None:
    """A word as an absolute path, from `folder` when it is relative; None when it holds a
    value the command does not tell, or there is no folder to start from."""

    if not word or "$" in word or "`" in word or "\0" in word:
        return None
    path = os.path.expanduser(word)
    if os.name == "nt":
        path = _DRIVE.sub(lambda drive: f"{drive[1]}:/", path, count=1) if path[0] == "/" else path
    if os.path.isabs(path):
        return path
    return os.path.join(folder, path) if folder is not None else None
