"""What the checkout looked like when an attempt began, and what it looks like after.

This is the evidence half of a result. A client can report `complete` and have
changed nothing, and a client can report `partial` on top of thirty committed
files; neither claim is checkable from the client's own words. A clean starting
checkout makes its later committed, staged, working-tree and untracked changes
attributable to the attempt. A dirty start does not: its counts stay unknown.

It is an `ArtifactSummary`, not a diff viewer. Git reads file contents for
`--numstat`, which reports per-file line totals; this module stores no content.
The commit list is bounded. A layer that wants to show the change itself opens
the repository; this exists so an attempt with no delivery is visibly one.

Every value carries how it was obtained, because a repository that is not a Git
checkout is a normal answer here — a launch may run anywhere — and a zero that
means "nothing changed" must never be confused with a zero that means "nobody
looked". `quality` is the field that separates them.

A launch may get directories beside the one it runs in, the roots of other
projects, and an attempt may change only those. So each record carries `added`:
one entry per such root, its project and root with the same reading the working
directory gets, so a change there is evidence too.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from .. import git_worktrees

#: A bounded list: an attempt that produced two hundred commits is a fact worth
#: recording, and the first fifty of them are enough to say so.
MAX_COMMITS = 50


def _text(repo: str, *args: str) -> str:
    """One Git answer, or an empty string when Git could not give one."""

    result = git_worktrees.git_text(repo, *args)
    return result.stdout.strip() if result.returncode == 0 else ""


def _place(repo: str) -> tuple[str, str, str]:
    """The checkout's root, its commit and its branch, each empty when Git gave none.

    One Git process for the three: `tests/run_record.py` reads a baseline for every
    record it makes or checks, and on Windows the starts are most of that reading.
    """

    found = git_worktrees.git_text(
        repo, "rev-parse", "--show-toplevel", "HEAD", "--abbrev-ref", "HEAD"
    )
    # From the end: a directory's name may hold a line break, a commit and a branch cannot.
    lines = found.stdout.rstrip("\n").rsplit("\n", 2)
    if found.returncode == 0 and len(lines) == 3:
        top, head, branch = lines
        # A detached HEAD names no branch, and `--abbrev-ref` says `HEAD`; an
        # empty string is the honest form of "none".
        return top, head, "" if branch == "HEAD" else branch
    # No commit yet fails the whole call, and such a repository still has a root.
    return _text(repo, "rev-parse", "--show-toplevel"), "", ""


def baseline(repo: str) -> dict:
    """What the checkout is, right before an attempt starts running in it.

    A launch must not fail because a directory is not a repository, so an
    unobservable baseline is an answer rather than an error.
    """

    top, head, branch = _place(repo)
    if not top:
        return {
            "repository": "",
            "head": "",
            "branch": "",
            "dirty": None,
            "worktree": repo,
            "quality": "unknown",
        }
    status = git_worktrees.git_text(repo, "status", "--porcelain")
    return {
        "repository": git_worktrees.canonical(top),
        "head": head,
        "branch": branch,
        "dirty": bool(status.stdout.strip()) if status.returncode == 0 else None,
        "worktree": git_worktrees.canonical(repo),
        "quality": "observed" if status.returncode == 0 and head else "unknown",
    }


def baseline_with(repo: str, added: Sequence[Mapping[str, object]]) -> dict:
    """`baseline` of the working directory, with `added`: one of each root beside it.

    Each entry is the root's project and root and its own baseline, without the
    `worktree` that would repeat the root.
    """

    record = baseline(repo)
    entries = []
    for root in added:
        reading = baseline(str(root["root"]))
        del reading["worktree"]
        entries.append(
            {"project_id": str(root["project_id"]), "root": str(root["root"]), **reading}
        )
    return {**record, "added": entries}


def outcome_with(repo: str, base: Mapping[str, object]) -> dict:
    """`outcome` of the working directory, with `added`: each root the base recorded,
    measured against its own reading there."""

    entries = base.get("added") if isinstance(base, Mapping) else None
    return {
        **outcome(repo, dict(base) if isinstance(base, Mapping) else {}),
        "added": [
            {
                "project_id": str(entry.get("project_id") or ""),
                "root": str(entry.get("root") or ""),
                **outcome(str(entry.get("root") or ""), entry),
            }
            for entry in (entries if isinstance(entries, list) else [])
            if isinstance(entry, dict)
        ],
    }


def outcome(repo: str, base: dict) -> dict:
    """What the attempt left behind, measured against the baseline it started from.

    Measured against the recorded base commit rather than against the previous
    reading, so a second attempt in the same checkout reports its own change
    and not the sum of both.
    """

    if not isinstance(base, dict) or base.get("quality") != "observed":
        return {
            "head": "",
            "branch": "",
            "dirty": None,
            "changed_files": None,
            "insertions": None,
            "deletions": None,
            "commits": [],
            "quality": "unknown",
        }
    top, head, branch = _place(repo)
    status = git_worktrees.git_text(repo, "status", "--porcelain")
    base_head = str(base.get("head") or "")
    measurable = (
        bool(top and head and base_head)
        and git_worktrees.canonical(top) == base.get("repository")
        and status.returncode == 0
        and base.get("dirty") is False
    )
    changed, insertions, deletions = _numstat(repo, base_head) if measurable else (None, None, None)
    commits = []
    if base_head and head and base_head != head:
        listing = _text(repo, "rev-list", f"--max-count={MAX_COMMITS}", f"{base_head}..{head}")
        commits = [line.strip() for line in listing.splitlines() if line.strip()]
    return {
        "head": head,
        "branch": branch,
        "dirty": bool(status.stdout.strip()) if status.returncode == 0 else None,
        "changed_files": changed,
        "insertions": insertions,
        "deletions": deletions,
        "commits": commits,
        "quality": "observed" if changed is not None else "unknown",
    }


def _numstat(repo: str, base_head: str) -> tuple[int | None, int | None, int | None]:
    """Files, insertions and deletions between the baseline and now.

    `--numstat` rather than `--shortstat`: the short form is a translated
    sentence, so parsing it reads differently under a localised Git, while the
    numeric form is three tab-separated columns in every locale. A binary file
    reports `-` for both counts and still counts as one changed file.
    """

    # Diffing the saved commit includes later commits as well as staged and
    # unstaged tracked edits. Git does not include untracked files in diff.
    result = git_worktrees.git_text(
        repo, "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--numstat", "-z", base_head
    )
    if result.returncode != 0:
        return None, None, None
    files = insertions = deletions = 0
    for record in result.stdout.split("\0"):
        if not record:
            continue
        counts = _counts(record)
        if counts is None:
            return None, None, None
        files += 1
        insertions += counts[0]
        deletions += counts[1]

    untracked = git_worktrees.git_text(repo, "ls-files", "--others", "--exclude-standard", "-z")
    if untracked.returncode != 0:
        return None, None, None
    for path in untracked.stdout.split("\0"):
        if not path:
            continue
        added = git_worktrees.git_text(
            repo,
            "diff",
            "--no-index",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--numstat",
            "-z",
            "--",
            "/dev/null",
            path,
        )
        if added.returncode not in (0, 1) or (added.returncode == 1 and not added.stdout):
            return None, None, None
        # Git emits no diff for a new empty file. It is still one new file.
        counts = _counts(added.stdout) if added.stdout else (0, 0)
        if counts is None:
            return None, None, None
        files += 1
        insertions += counts[0]
        deletions += counts[1]
    return files, insertions, deletions


def _counts(record: str) -> tuple[int, int] | None:
    """Read the two numeric columns of one Git numstat record.

    Binary paths use `-` for both columns; their changed-file count still
    increases. A malformed answer is unknown, never silently counted as zero.
    """

    columns = record.split("\t", 2)
    if len(columns) != 3:
        return None
    added, removed = columns[:2]
    if added == removed == "-":
        return 0, 0
    if not added.isdigit() or not removed.isdigit():
        return None
    return int(added), int(removed)


__all__ = ["MAX_COMMITS", "baseline", "baseline_with", "outcome", "outcome_with"]
