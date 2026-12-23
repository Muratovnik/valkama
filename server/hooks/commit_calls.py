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
`git -C`, and variables the command itself sets. A folder it cannot tell is looked for
among the paths the command names. A call nothing vouches for made no commit it knows of,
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
#: `NAME=value` of a POSIX shell, and `$name=value` of PowerShell.
_ASSIGNED = re.compile(r"\$?([A-Za-z_]\w*)=(.*)", re.DOTALL)
_VARIABLE = re.compile(r"\$(?:\{(\w+)\}|(\w+))")
#: Git Bash's form of a drive: `/c/work`.
_DRIVE = re.compile(r"/([A-Za-z])(?=/|$)")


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
    words = [found.group().replace('"', "").replace("'", "") for found in _WORD.finditer(command)]
    unknown = False
    for place in _places(words, start):
        if place is None:
            unknown = True
        elif within(place, tree):
            return True
    if not unknown:
        return False
    values = [found[2] if (found := _ASSIGNED.fullmatch(word)) else word for word in words]
    paths = [path for value in values if (path := _path(value, start)) is not None]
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


def _places(words: list[str], start: str | None) -> Iterator[str | None]:
    """The folder of each Git command among `words` that makes commits; None for one that
    cannot be told."""

    folder = start
    known: dict[str, str] = {}
    simple: list[str] = []
    for word in [*words, ";"]:
        if not word or word[0] not in _ENDS:
            simple.append(
                _VARIABLE.sub(lambda name: known.get(name[1] or name[2], name.group()), word)
                if (assigned := _ASSIGNED.fullmatch(word)) is None
                else word
            )
            if assigned is not None and len(simple) == 1:
                known[assigned[1]] = assigned[2]
                simple = []
            continue
        if len(simple) > 2 and simple[1] == "=" and simple[0].startswith("$"):
            known[simple[0][1:]] = simple[2]  # PowerShell: `$tree = "D:/work"`
        elif simple and simple[0].lower() in _MOVES:
            targets = [word for word in simple[1:] if not word.startswith("-")]
            folder = _path(targets[0], folder) if targets else None
        else:
            yield from _git_place(simple, folder)
        simple = []


def _git_place(simple: list[str], folder: str | None) -> Iterator[str | None]:
    """The folder of one simple command, when it is a Git command that makes commits."""

    names = [os.path.basename(word.replace("\\", "/")).lower() for word in simple]
    at = next((index for index, name in enumerate(names) if name in ("git", "git.exe")), None)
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
