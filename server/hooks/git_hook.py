"""`valkama git-hook run <event>`: what Git runs after a commit an agent's shell made.

Git runs three hooks from its configuration, `hook.valkama-commit`,
`hook.valkama-rewrite` and `hook.valkama-merge`, in addition to the hook directory's
own ones. Each command is `command(...)`: a guard in `sh`, which ends a commit made
outside any client session before Python starts, and then this command through the
launcher. Git appends the event's own arguments to the command.

What a run does, in order, and why it stops where it stops:

1. It reads the client sessions from the environment: `CLAUDE_CODE_SESSION_ID` for
   Claude Code, `CODEX_SESSION_ID` (else `CODEX_THREAD_ID`) for Codex, with
   `CODEX_THREAD_ID` and `CODEX_TOOL_CALL_ID`. A client started from another one's
   shell inherits that one's variables, so both may be there; which one is outside
   cannot be read from the environment, and the record carries both. None — a
   person's commit, a test's, a build's — and nothing is written.
2. It finds the repository with one `git rev-parse`: the parent of the common Git
   directory when that is called `.git`, which is the main checkout for a linked
   worktree as well, and otherwise the top level. While a rebase is under way, a
   `post-commit` stops here, in a main checkout before that `git rev-parse`: the
   rebase reports its old and new hashes together.
   The same call names the work tree and the branch, which the record carries: they
   tell whose shell call made the commit (`commit_calls`) and which commits came
   before it on its branch.
3. It looks the root up in the project registry, exactly, without case on Windows.
   A repository the registry does not name is not recorded.
4. It reads the event's commits with `git log` and leaves the record
   (`commit_records`). A commit just made that holds nothing written for it, a merge
   Git made alone or a commit of generated files, says so (`_derived`): nobody is
   asked which task it is of.

Which commits each event reports:

- `post-commit`: HEAD, the commit just made, an amend's and a cherry-pick's too.
- `post-rewrite amend` and `post-rewrite rebase`: the pairs of old and new hashes
  Git gives on stdin, as `rewritten`, and each new commit once. A squash gives
  several pairs with one new hash. A fixup squashed inside `rebase -i` gives an
  `amend` inside the rebase and then the rebase's own pairs, and neither ends at
  the rebase check: only `post-commit` does.
- `post-merge`: HEAD, only when the merge made it now (`_made_now`); never the
  commits a merge or a fast-forward brought, and never a squash merge's, which
  makes no commit.

It prints nothing and always exits 0: a `post-*` event cannot change what Git did,
and anything printed would show in every commit. Its own Git calls share
`GIT_SECONDS`.
"""

from __future__ import annotations

import os
import sys
import time

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Mapping

#: Each hook's name in the Git configuration, by the event it is for. Three names,
#: not one with three events: Git does not tell a command which event ran it.
NAMES = {
    "post-commit": "valkama-commit",
    "post-rewrite": "valkama-rewrite",
    "post-merge": "valkama-merge",
}
#: The events this build records.
RECORDED = frozenset(NAMES)
#: The kinds of rewrite `post-rewrite` is run for: its one argument.
REWRITES = frozenset({"amend", "rebase"})
#: How long before the hook started a merge commit may have been made and still be
#: this merge's: Git makes it and runs `post-merge` at once, and clocks drift.
MERGE_SLACK_SECONDS = 120
#: The most of `post-rewrite`'s stdin read: one line of two hashes a rewritten commit.
MAX_STDIN = 1024 * 1024
#: Ends the command in the shell Git started when no client session is in the
#: environment, so a commit nobody's agent made never starts Python.
GUARD = '[ -n "${CLAUDE_CODE_SESSION_ID:-}${CODEX_SESSION_ID:-}${CODEX_THREAD_ID:-}" ] || exit 0'
#: The most the hook's own Git calls take together. Past it the commit goes unrecorded, or
#: an amended one stays on its card beside the new one, so the limit is for a Git that hangs
#: and not for a machine busy with test runs.
GIT_SECONDS = 15.0

_REV_PARSE = (
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
    "--show-toplevel",
    "--git-path",
    "rebase-merge",
    "--git-path",
    "rebase-apply",
    "--symbolic-full-name",
    "HEAD",
)
_BRANCHES = "refs/heads/"
_LOG_FORMAT = "--format=%H%x00%P%x00%cI%x00%s"
#: A merge's HEAD: the committer's time in seconds and address, then the commit as
#: `_LOG_FORMAT` gives it.
_MERGE_FORMAT = "--format=%ct%x00%ce%x00%H%x00%P%x00%cI%x00%s"
_REBASES = ("rebase-merge", "rebase-apply")
#: The most hashes one `git log` is given: a Windows command line holds 32767 characters.
_HASHES_PER_CALL = 200
_HEX = frozenset("0123456789abcdef")


def _quoted(path: str) -> str:
    """`path` as one sh word that sh expands nothing in, with forward slashes."""

    # Here, not at the top: a hook run never builds its command and need not load it.
    import shlex

    return shlex.quote(path.replace("\\", "/"))


def command(python: str, script: str, event: str) -> str:
    """The configuration's command for one event: the guard, then the launcher's run."""

    return f"{GUARD}; exec {_quoted(python)} -I -S {_quoted(script)} git-hook run {event}"


def main(argv: list[str] | None = None) -> int:
    """Run the hook for `argv` (the event and Git's arguments); always 0, never a word."""

    arguments = sys.argv[3:] if argv is None else argv
    try:
        stdin = None
        if arguments[:1] == ["post-rewrite"]:
            stdin = sys.stdin.buffer.read(MAX_STDIN).decode("ascii", "replace")
        run(arguments, stdin=stdin)
    except Exception:  # noqa: BLE001, S110 -- a post-commit hook never speaks or fails
        pass
    return 0


def sessions(environ: Mapping[str, str]) -> tuple[dict | None, dict | None]:
    """The record's `claude` and `codex`, each None when the environment names no such session."""

    claude_session = environ.get("CLAUDE_CODE_SESSION_ID") or None
    thread = environ.get("CODEX_THREAD_ID") or None
    codex_session = environ.get("CODEX_SESSION_ID") or thread
    claude = {"session_id": claude_session} if claude_session else None
    codex = (
        {
            "session_id": codex_session,
            "thread_id": thread,
            "tool_call_id": environ.get("CODEX_TOOL_CALL_ID") or None,
        }
        if codex_session
        else None
    )
    return claude, codex


def run(
    arguments: list[str],
    environ: Mapping[str, str] | None = None,
    cwd: str = ".",
    stdin: str | None = None,
) -> list[str]:
    """Record one hook event; the record files written, none when nothing is recorded.

    `stdin` is what Git wrote to a `post-rewrite` hook: an `old new` line a commit.
    """

    source = os.environ if environ is None else environ
    if not arguments or arguments[0] not in RECORDED:
        return []
    event = arguments[0]
    argument = arguments[1] if len(arguments) > 1 else ""
    rewrite = argument if event == "post-rewrite" else None
    rewritten = _pairs(stdin or "") if event == "post-rewrite" else []
    if event == "post-rewrite" and (rewrite not in REWRITES or not rewritten):
        return []
    if event == "post-merge" and argument == "1":
        return []  # a squash merge makes no commit
    claude, codex = sessions(source)
    if claude is None and codex is None:
        return []
    is_commit = event == "post-commit"
    if is_commit and _rebasing(os.path.join(cwd, source.get("GIT_DIR") or ".git")):
        return []  # each commit of a rebase, seen without starting Git
    started = time.time()
    deadline = time.monotonic() + GIT_SECONDS
    from .. import git_worktrees

    found = git_worktrees.git_text(cwd, *_REV_PARSE, timeout=GIT_SECONDS)
    lines = found.stdout.replace("\r\n", "\n").removesuffix("\n").split("\n")
    if found.returncode != 0 or len(lines) != 5:
        return []
    common_dir, top_level, rebase_merge, rebase_apply, head = lines
    if is_commit and (os.path.isdir(rebase_merge) or os.path.isdir(rebase_apply)):
        return []
    root = os.path.dirname(common_dir) if os.path.basename(common_dir) == ".git" else top_level
    from . import commit_records, notify

    project_id = commit_records.project_of(root, commit_records.registry_roots(source))
    if project_id is None:
        return []
    store_path = notify.settings(source)[0]
    if store_path is None:
        return []  # the configuration protects this store from this environment
    if event == "post-merge":
        commits = _made_now(cwd, started, deadline)
    elif event == "post-rewrite":
        commits = _logged(cwd, list(dict.fromkeys(pair["to"] for pair in rewritten)), deadline)
    else:
        commits = _logged(cwd, ["HEAD"], deadline)
    if not commits:
        return []
    if rewrite is None and _derived(cwd, top_level, commits[0], deadline):
        commits[0]["derived"] = True
    occurred = time.time_ns()
    record = {
        "format": commit_records.FORMAT,
        "version": commit_records.VERSION,
        "event": event,
        "rewrite": rewrite,
        "root": root.replace("\\", "/"),
        "worktree": top_level.replace("\\", "/"),
        "branch": head.removeprefix(_BRANCHES) if head.startswith(_BRANCHES) else None,
        "project_id": project_id,
        "commits": commits,
        "rewritten": rewritten,
        "claude": claude,
        "codex": codex,
        "occurred_at": commit_records.timestamp(occurred),
    }
    content = commit_records.encode(record)
    keys = [own["session_id"] for own in (claude, codex) if own is not None]
    return commit_records.write(
        content, keys, commit_records.places(store_path, common_dir), occurred
    )


def _left(deadline: float) -> float:
    return max(0.1, deadline - time.monotonic())


def _logged(cwd: str, revisions: list[str], deadline: float) -> list[dict]:
    """The commits `revisions` name, as a record holds them; none when one cannot be read."""

    from .. import git_worktrees

    found: list[dict] = []
    for start in range(0, len(revisions), _HASHES_PER_CALL):
        logged = git_worktrees.git_text(
            cwd,
            "-c",
            "i18n.logOutputEncoding=UTF-8",
            "log",
            "--no-walk",
            _LOG_FORMAT,
            *revisions[start : start + _HASHES_PER_CALL],
            "--",  # A path can have the name of a revision, including HEAD.
            timeout=_left(deadline),
            errors="replace",
        )
        if logged.returncode != 0:
            return []
        # Git ends a record with LF. A Unicode line separator belongs to the subject.
        for line in logged.stdout.replace("\r\n", "\n").split("\n"):
            if not line:
                continue
            commit = _commit(line)
            if commit is None:
                return []
            found.append(commit)
    return found


def _made_now(cwd: str, started: float, deadline: float) -> list[dict]:
    """HEAD after `post-merge` when this merge made it; none when it only brought it.

    `post-merge` runs after a fast-forward too, also to a merge commit somebody
    else made, so two parents prove nothing alone. HEAD is this merge's when it
    has two parents or more, the first is where HEAD was before (`HEAD@{1}`), its
    committer's time is no earlier than `MERGE_SLACK_SECONDS` before the hook
    started, and its committer's address is the one Git makes commits with here:
    `git var GIT_COMMITTER_IDENT`, the environment and then the configuration, as
    the merge itself took it. A fast-forward from a merge commit's first parent
    passes the first two, and the time and the address stop it. The reflog's
    message is not read: Git may translate it.
    """

    from .. import git_worktrees

    logged = git_worktrees.git_text(
        cwd,
        "-c",
        "i18n.logOutputEncoding=UTF-8",
        "log",
        "--no-walk",
        _MERGE_FORMAT,
        "HEAD",
        "--",
        timeout=_left(deadline),
        errors="replace",
    )
    seconds, _, rest = logged.stdout.rstrip("\r\n").partition("\x00")
    address, _, line = rest.partition("\x00")
    commit = _commit(line)
    if logged.returncode != 0 or commit is None or len(commit["parents"]) < 2:
        return []
    if not seconds.isdigit() or int(seconds) < started - MERGE_SLACK_SECONDS:
        return []
    before = git_worktrees.git_text(
        cwd, "rev-parse", "--verify", "--quiet", "HEAD@{1}", timeout=_left(deadline)
    )
    if before.returncode != 0 or before.stdout.strip().lower() != commit["parents"][0]:
        return []
    own = git_worktrees.committer_address(cwd, timeout=_left(deadline))
    if own is None or own.lower() != address.lower():
        return []
    return [commit]


def _derived(cwd: str, top_level: str, commit: dict, deadline: float) -> bool:
    """Whether HEAD, this commit, holds nothing written for it.

    What a merge changes itself is what differs from the merge Git makes of its parents
    again (`--remerge-diff`, Git 2.35), a resolved conflict above all. Files the
    repository marks as written by a program (`linguist-generated`) do not count. An
    ordinary commit is asked about only where the top `.gitattributes` marks some, so
    it starts Git once more in such a repository alone. A Git that cannot answer in
    time leaves the commit as any other.
    """

    from .. import git_commits

    merge = len(commit["parents"]) > 1
    try:
        with open(os.path.join(top_level, ".gitattributes"), "rb") as handle:
            marks = git_commits.GENERATED.encode("ascii") in handle.read(MAX_STDIN)
    except OSError:
        marks = False
    if not merge and not marks:
        return False
    asked = ("--remerge-diff",) if merge else ()
    try:
        listed = git_commits.git(
            cwd, "show", *asked, "--format=", "--name-only", "-z", "HEAD", timeout=_left(deadline)
        )
        names = {name for name in listed.split("\0") if name}
        if not names:
            return merge  # an empty commit is somebody's word, and is asked about
        return marks and names == git_commits.generated(top_level, names, timeout=_left(deadline))
    except git_commits.GitReadError:
        return False


def _pairs(text: str) -> list[dict]:
    """`post-rewrite`'s stdin as a record's `rewritten`; none when a line is of another shape.

    Each line is `old new`, and may carry more words after them.
    """

    found = []
    for line in text.splitlines():
        words = line.split()
        if not words:
            continue
        if len(words) < 2 or not all(_whole(word) for word in words[:2]):
            return []
        found.append({"from": words[0].lower(), "to": words[1].lower()})
    return found


def _whole(word: str) -> bool:
    return len(word) in (40, 64) and set(word.lower()) <= _HEX


def _rebasing(git_dir: str) -> bool:
    """Whether the Git directory `git_dir` is in a rebase, seen without starting Git.

    Git runs a hook in the top level of the work tree, so `.git` there is a main
    checkout's Git directory, and a rebase of twenty commits runs the hook twenty
    times. A linked worktree's `.git` is a file; its rebase is seen once
    `git rev-parse` has named its own directories."""

    return any(os.path.isdir(os.path.join(git_dir, name)) for name in _REBASES)


def _commit(line: str) -> dict | None:
    """One `git log` line as a record's commit, or None for a line of another shape."""

    parts = line.split("\x00", 3)
    if len(parts) != 4:
        return None
    full, parents, committed_at, subject = parts
    return {
        "hash": full.lower(),
        "parents": [parent.lower() for parent in parents.split()],
        "subject": subject,
        "committed_at": committed_at or None,
    }
