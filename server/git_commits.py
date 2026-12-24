"""Which commits a repository holds and what each of them changes.

Two readers compare an attached commit with the history it should have reached: the
release check (`released`) and the closed work whose code is not on the main branch
(`landed`). A hash alone misses a commit an integration rewrote, so both also compare
what the commits change, by `git patch-id --stable`, and both take it from here. The second
also reads who wrote each commit and when, which a rewrite keeps, and the lines a commit
adds, which an integration that joins several works in one commit keeps.
"""

from __future__ import annotations

import subprocess
from collections.abc import Iterable, Iterator

from . import git_worktrees, processes

# A whole range's patches are read at once, so this is not the few seconds one
# lookup gets.
_GIT_TIMEOUT = 120
#: How a patch is written before it is hashed. Each option is named, because the reader's
#: own settings (`diff.noprefix`, `diff.context`, `diff.algorithm`) change the text `git log`
#: writes and `git diff-tree` ignores some of them, so one change would have two ids.
_PATCH = (
    "-p",
    "-M",
    "-U3",
    "--diff-algorithm=default",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--format=commit %H",
)
#: The changed files alone, without their content: a line for each with its modes, the whole
#: hashes of what it held and holds, and its name after a tab, a rename as the two files it
#: touches. Each commit's block opens with a NUL, which no name holds.
_FILES = ("--no-renames", "--raw", "--no-abbrev", "--format=%x00%H")
#: The lines a commit adds, as `_added` reads them: a renamed file as the two it touches, and
#: each commit after a NUL, which opens no line of a patch.
_LINES = (
    "-c",
    "core.quotePath=false",
    "--literal-pathspecs",
    "log",
    "--no-show-signature",
    "-p",
    "-U0",
    "--no-renames",
    "--diff-algorithm=default",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--format=%x00%H",
    "--stdin",
)
#: The fewest characters, white space aside, of a line that says which work it is of: a
#: bracket or an `else:` stands everywhere.
_LEAST_LINE = 8
#: The attribute that marks a file a program writes, by the name GitHub reads it under.
GENERATED = "linguist-generated"


class GitReadError(ValueError):
    """Git, or this repository, cannot be read as asked."""


def git(
    repository: str, *args: str, stdin: bytes | None = None, timeout: float = _GIT_TIMEOUT
) -> str:
    """One git command's output, with every byte it wrote recoverable.

    `surrogateescape` because a subject in a legacy encoding must not fail the read:
    one holding such bytes cannot equal a recorded one, so it matches nothing.
    """

    try:
        done = git_worktrees.git_text(
            repository,
            *args,
            errors="surrogateescape",
            timeout=timeout,
            stdin=stdin,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise GitReadError(f"git unavailable: {error}") from error
    if done.returncode != 0:
        raise GitReadError(f"git {args[0]} failed in {repository}: {done.stderr.strip()}")
    return done.stdout


def existing(repository: str, hashes: set[str]) -> dict[str, str]:
    """The full hash of each recorded hash whose commit is in this repository."""

    # One process for all of them; the answer has one line per question, in order.
    ordered = sorted(hashes)
    question = "".join(f"{value}^{{commit}}\n" for value in ordered).encode("ascii")
    answer = git(repository, "cat-file", "--batch-check", stdin=question).split("\n")
    found: dict[str, str] = {}
    for value, line in zip(ordered, answer, strict=False):
        fields = line.split()
        if len(fields) == 3 and fields[1] == "commit":
            found[value] = fields[0]
    return found


def patch_ids(repository: str, *selection: str, stdin: bytes | None = None) -> dict[str, str]:
    """Each selected commit's patch-id; a merge or an empty commit has none."""

    return _hashed(repository, "log", "--no-show-signature", *_PATCH, *selection, stdin=stdin)


def span_patch_ids(repository: str, spans: dict[str, str]) -> dict[str, str]:
    """The patch-id of everything between each commit and the older one it is mapped to, as
    one commit holding all of it would have; none where the two hold the same files."""

    return _hashed(repository, "diff-tree", "--stdin", *_PATCH, stdin=_pairs(spans))


def changed_files(repository: str, commits: list[str]) -> dict[str, str]:
    """The files each commit changes itself, as Git's raw lines (`_FILES`); a merge has none."""

    listed = git(
        repository,
        "log",
        "--no-show-signature",
        "--no-walk=unsorted",
        "--stdin",
        *_FILES,
        stdin=lines(commits),
    )
    return _blocks(listed)


def authored(repository: str, commits: list[str]) -> dict[str, str]:
    """Who wrote each commit and when, as one text: a rebase, a cherry-pick and an amend keep
    all of it. The names are the commit's own, whatever a mailmap makes of them."""

    listed = git(
        repository,
        "log",
        "--no-show-signature",
        "--no-walk=unsorted",
        "--stdin",
        "--format=%H%x00%an%x00%ae%x00%at",
        stdin=lines(commits),
    )
    pairs = (line.partition("\0") for line in listed.split("\n") if line)
    return {commit: author for commit, _, author in pairs}


def span_files(repository: str, spans: dict[str, str]) -> dict[str, str]:
    """`changed_files` of everything between each commit and the older one it is mapped to."""

    return _blocks(git(repository, "diff-tree", "--stdin", "-r", *_FILES, stdin=_pairs(spans)))


def added_lines(repository: str, commits: list[str]) -> dict[str, dict[str, set[str]]]:
    """Each commit's files, every one it changes, with the lines it adds to them that tell
    one work from another (`_LEAST_LINE`), without their white space; a merge has no files."""

    found: dict[str, dict[str, set[str]]] = {commit: {} for commit in commits}
    for commit, name, line in _added(
        git(repository, *_LINES, "--no-walk=unsorted", stdin=lines(commits))
    ):
        held = found[commit].setdefault(name, set())
        if line is not None:
            held.add(line)
    return found


def lines_since(
    repository: str, since: Iterable[str], tips: Iterable[str], names: Iterable[str]
) -> dict[str, set[str]]:
    """`added_lines` of these files over every commit the tips reach and `since` does not,
    all of them together. A name Git quotes matches no file here."""

    question = [*tips, *(f"^{commit}" for commit in since), "--", *names]
    found: dict[str, set[str]] = {}
    # The whole history: without it Git leaves out a merged branch whose file ended as the
    # other side had it.
    listed = git(
        repository,
        *_LINES,
        "--full-history",
        stdin="".join(f"{value}\n" for value in question).encode("utf-8", "surrogateescape"),
    )
    for _, name, line in _added(listed):
        if line is not None:
            found.setdefault(name, set()).add(line)
    return found


def generated(repository: str, names: Iterable[str], *, timeout: float = _GIT_TIMEOUT) -> set[str]:
    """Those of these files the repository marks as written by a program."""

    asked = "".join(f"{name}\0" for name in names).encode("utf-8", "surrogateescape")
    if not asked:
        return set()
    answer = git(repository, "check-attr", "-z", "--stdin", GENERATED, stdin=asked, timeout=timeout)
    fields = answer.split("\0")
    return {
        name
        for name, value in zip(fields[::3], fields[2::3], strict=False)
        if value in ("set", "true")
    }


def lines(values: list[str]) -> bytes:
    """Hashes as Git's `--stdin` takes them, one a line."""

    return "".join(f"{value}\n" for value in values).encode("ascii")


def _pairs(spans: dict[str, str]) -> bytes:
    """Each commit with the one to compare it with in its parents' place, as `diff-tree` reads it."""

    return lines([f"{commit} {base}" for commit, base in spans.items()])


def _hashed(repository: str, *args: str, stdin: bytes | None) -> dict[str, str]:
    try:
        written, hashed = processes.pipe_text(
            ["git", "-C", repository, *args],
            ["git", "-C", repository, "patch-id", "--stable"],
            stdin=stdin or b"",
            timeout=_GIT_TIMEOUT,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise GitReadError(f"git unavailable: {error}") from error
    for step, done in ((args[0], written), ("patch-id", hashed)):
        if done.returncode != 0:
            raise GitReadError(f"git {step} failed in {repository}: {done.stderr.strip()}")
    pairs = (line.split() for line in hashed.stdout.split("\n") if line)
    return {commit: patch for patch, commit in pairs}


def _blocks(listed: str) -> dict[str, str]:
    found = {}
    for block in listed.split("\0")[1:]:
        commit, _, files = block.partition("\n")
        if files.strip("\n"):
            found[commit] = files.strip("\n")
    return found


def _added(listed: str) -> Iterator[tuple[str, str, str | None]]:
    """What `_LINES` wrote: each commit's files, a line of None for each, and the lines added."""

    commit = name = ""
    inside = False
    for line in listed.split("\n"):
        if inside and line.startswith("+"):
            text = "".join(line[1:].split())
            if len(text) >= _LEAST_LINE:
                yield commit, name, text
        elif line.startswith("@@"):
            inside = True
        elif line.startswith("diff --git "):
            # Both names are one, since a rename is two files here: `a/<name> b/<name>`.
            both = line.removeprefix("diff --git ")
            name = both[2 : (len(both) - 1) // 2]
            inside = False
            yield commit, name, None
        elif line.startswith("\0"):
            commit = line[1:]
            inside = False
