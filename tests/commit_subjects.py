"""Refuse a commit subject outside the Conventional Commit set the instructions state.

    python tests/commit_subjects.py [ROOT]
    python tests/commit_subjects.py --install-hook
    python tests/commit_subjects.py --message FILE

Reads the subject of every commit reachable from `HEAD` in ROOT, by default this
checkout, merge commits included, and names each one that does not match. A
development gate like `tests/isolated.py`, which runs it as a step of its own.

It exists because twice an integration branch reached the point of merging into
`main` carrying `merge: …` and Git's default `Merge branch 'x' into y`, the
release audit passed both times, and the history had to be rewritten.

A directory without its own Git history, such as a source snapshot, has no
subjects to read. The check then says it was skipped and why, and exits with
`SKIPPED` rather than 0, so that no caller can take it for a pass.

By the time the history is read other branches may stand on the commit it names.
`--install-hook` has Git ask about each subject before its commit exists: it
writes a `commit-msg` hook into this clone's own configuration, which every
worktree of the clone shares and no clone brings along. Git runs that hook as
`--message FILE`, for a merge too. Beside it goes a `pre-commit` hook, by which
`web/tests/webFiles.ts` checks the format of the web files the commit would hold.
"""

from __future__ import annotations

import re
import sys
from collections.abc import Sequence
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import git_worktrees, processes

#: The type set of `AGENTS.md`; `tests/test_commit_subjects.py` compares them.
TYPES = (
    "build",
    "chore",
    "ci",
    "docs",
    "feat",
    "fix",
    "perf",
    "refactor",
    "revert",
    "style",
    "test",
)
#: A type, an optional lowercase scope, `!` for a break, and a description.
SUBJECT = re.compile(rf"(?:{'|'.join(TYPES)})(?:\([a-z0-9][a-z0-9._/-]*\))?!?: \S")
SKIPPED = 3
#: What `git commit --fixup` and its like put before the subject the commit melts into.
AUTOSQUASH = re.compile(r"(?:(?:fixup|squash|amend)! )+")
HOOK = "valkama-subject"
FORMAT_HOOK = "valkama-web-format"
#: Each hook by its name: the event Git runs it on, and its command. A checkout older than what
#: a command starts has nothing to ask, and its commit goes through; so does one with no web
#: modules, whose tools are not there to ask.
HOOKS = {
    HOOK: (
        "commit-msg",
        "grep -qs -e --install-hook tests/commit_subjects.py || exit 0;"
        " exec python tests/commit_subjects.py --message",
    ),
    FORMAT_HOOK: (
        "pre-commit",
        "git diff --cached --quiet -- web && exit 0;"
        " [ -f web/tests/webFiles.ts ] && [ -d web/node_modules/prettier ] || exit 0;"
        " exec node web/tests/webFiles.ts staged",
    ),
}


def _git(root: Path, *arguments: str) -> processes.TextResult:
    # A subject is only matched and shown, so bytes Git cannot render as UTF-8
    # are replaced rather than allowed to stop the check of every other subject.
    return git_worktrees.git_text(str(root), *arguments, errors="replace")


def history_refusal(root: Path) -> str | None:
    """Why `root` has no commit history of its own to read, or None when it has one.

    A directory inside another repository is refused too: the history Git would
    find there is that repository's, not this checkout's.
    """

    try:
        top = _git(root, "rev-parse", "--show-toplevel")
    except OSError as error:
        return f"git could not be started: {error}"
    if top.returncode != 0:
        said = top.stderr.strip().splitlines()
        return f"{root} is not a Git repository" + (f" ({said[0]})" if said else "")
    if Path(top.stdout.strip()).resolve() != root.resolve():
        return f"{root} has no repository of its own; the one around it is {top.stdout.strip()}"
    if _git(root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}").returncode != 0:
        return f"{root} has no commit yet"
    return None


def nonconforming(root: Path) -> tuple[int, list[str]]:
    """How many commits `HEAD` reaches, and `<hash> <subject>` for each that does not match."""

    found = _git(root, "log", "-z", "--format=%h %s", "HEAD")
    if found.returncode != 0:
        raise RuntimeError(f"git log failed in {root}: {found.stderr.strip()}")
    commits = [record for record in found.stdout.split("\0") if record]
    return len(commits), [
        record for record in commits if not SUBJECT.match(record.partition(" ")[2])
    ]


#: What a user of the release has: a change of one of these may be a line of the changelog.
PRODUCT = ("server", "web/src", "desktop", "windows", "valkama.py")
_FOR_USERS = re.compile(r"(?:feat|fix|perf)(?:\([^)]*\))?!?: ")


def off_main_line(root: Path) -> str | None:
    """Why `main` must not be moved onto `HEAD`, or None when it may or `HEAD` is no candidate.

    The changelog is drafted from the commits on `main`'s first-parent line. An integration
    branch that merged `main` into itself has its own commits on that line and `main` beside
    it, so moving `main` there drops the lines `main` had and adds one for each small commit.
    """

    old = _git(root, "rev-parse", "--verify", "--quiet", "refs/heads/main^{commit}")
    if old.returncode != 0 or not old.stdout.strip():
        return None
    main = old.stdout.strip()
    if _git(root, "merge-base", "--is-ancestor", main, "HEAD").returncode != 0:
        return None
    line = _git(root, "log", "--first-parent", "--format=%H %h %s", f"{main}..HEAD")
    parents = _git(root, "rev-list", "--first-parent", "HEAD")
    if line.returncode != 0 or parents.returncode != 0:
        raise RuntimeError(f"git log failed in {root}: {line.stderr or parents.stderr}".strip())
    if main in parents.stdout.split():
        return None
    # The merge that brought `main` in beside the line: the oldest that reaches it.
    merges = [
        said
        for commit, _, said in (entry.partition(" ") for entry in line.stdout.splitlines())
        if _git(root, "merge-base", "--is-ancestor", main, commit).returncode == 0
    ]
    return (
        f"main ({main[:9]}) is not on the first-parent line of HEAD: {merges[-1]} took it in from"
        " the side, and with main moved here the changelog would lose main's own lines and take"
        " this branch's commits one by one. Build the head from main instead:"
        " git switch -c <integration> main, then git merge --no-ff <branch> under a subject that"
        " is its changelog line; the records of this head still count where the trees agree"
    )


def hidden_from_changelog(root: Path) -> list[str]:
    """Each change of the product that a `chore` merge since `main` keeps out of the changelog."""

    merges = _git(
        root, "log", "--first-parent", "--merges", "--format=%h %s", "refs/heads/main..HEAD"
    )
    found = []
    for entry in merges.stdout.splitlines() if merges.returncode == 0 else ():
        merge, _, subject = entry.partition(" ")
        if not subject.startswith("chore"):
            continue
        inside = _git(
            root, "log", "--no-merges", "--format=%h %s", f"{merge}^1..{merge}^2", "--", *PRODUCT
        )
        found += [
            f"{commit} under {entry}"
            for commit in inside.stdout.splitlines()
            if _FOR_USERS.match(commit.partition(" ")[2])
        ]
    return found


def check(root: Path) -> int:
    """Say what was read and what does not match; 0 only when every subject was read and matches."""

    refusal = history_refusal(root)
    if refusal is not None:
        sys.stdout.write(f"commit subjects skipped, none was read: {refusal}\n")
        return SKIPPED
    read, wrong = nonconforming(root)
    if not wrong:
        sys.stdout.write(f"commit subjects: all {read} commits reachable from HEAD conform\n")
        return 0
    sys.stdout.write(
        f"commit subjects: {len(wrong)} of {read} commits reachable from HEAD are not"
        f" `type(scope)!: description` with a type of {', '.join(TYPES)}, a lowercase"
        " scope and `!` both optional:\n"
    )
    sys.stdout.writelines(f"  {record}\n" for record in wrong)
    return 1


def subject_of(message: str) -> str:
    """The subject in a message file: its first line that is neither blank nor Git's comment."""

    lines = (line.strip() for line in message.splitlines())
    return next((line for line in lines if line and not line.startswith("#")), "")


def check_message(path: Path) -> int:
    """Refuse the one commit whose message `path` holds; an empty message is Git's to refuse."""

    subject = subject_of(path.read_text(encoding="utf-8", errors="replace"))
    if not subject or SUBJECT.match(AUTOSQUASH.sub("", subject)):
        return 0
    sys.stderr.write(
        f"commit subject refused, nothing was committed: {subject}\n"
        f"Write `type(scope)!: description` with a type of {', '.join(TYPES)}; a lowercase"
        " scope and `!` are both optional.\n"
    )
    if subject.startswith("Merge "):
        sys.stderr.write(
            "The merge itself is done and staged. Finish it with"
            ' `git commit -m "chore: merge <branch> into <target>"`.\n'
        )
    return 1


def install_hook(root: Path) -> int:
    """Write the hooks into the clone's own configuration, so another repository never runs them."""

    refusal = history_refusal(root)
    if refusal is not None:
        sys.stdout.write(f"the commit hooks were not installed: {refusal}\n")
        return SKIPPED
    for name, (event, command) in HOOKS.items():
        for key, value in (("event", event), ("command", command)):
            written = _git(root, "config", "--local", "--replace-all", f"hook.{name}.{key}", value)
            if written.returncode != 0:
                raise RuntimeError(f"git config failed in {root}: {written.stderr.strip()}")
        if name not in _git(root, "hook", "list", event).stdout.split():
            sys.stdout.write("this Git does not run hooks from its configuration: update it\n")
            return 1
    sys.stdout.write(
        f"hook.{HOOK} now checks the subject of every commit made in this clone and its"
        f" worktrees, and hook.{FORMAT_HOOK} the format of its web files;"
        " `git config --local --remove-section hook.<name>` takes one off\n"
    )
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8")
    arguments = sys.argv[1:] if argv is None else list(argv)
    if arguments[:1] == ["--install-hook"]:
        return install_hook(ROOT)
    if arguments[:1] == ["--message"]:
        return check_message(Path(arguments[1]))
    return check(Path(arguments[0]) if arguments else ROOT)


if __name__ == "__main__":
    sys.exit(main())
