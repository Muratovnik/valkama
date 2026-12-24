"""The steps whose result belongs to a commit, not to the working copy that ran them.

Most steps the record chain cannot place count only from a record of the very tree it
judges. Three of them read nothing a second clean checkout of the same commit could hold
otherwise: `typos` over the tracked files, `tests/commit_subjects.py` and the audit of the
whole history. A record says which repository it was made in, and for the audit what
policy of the owner applied, so the pass still speaks for the commit once its working copy
is gone. With either unknown, such a step counts where it ran and nowhere else.
"""

from __future__ import annotations

import hashlib
import os
from collections.abc import Mapping, Sequence
from pathlib import Path

from server import git_worktrees
from tests.step_command import base_name, program_stem, unwrapped

#: What Release Kit reads the owner's private root from, and the files it reads there.
_ROOT_VARIABLE = "RELKIT_PRIVATE_ROOT"
_ROOT_SETTING = "releasekit.privateRoot"
_POLICY_FILES = (".publication-owner.toml", ".publication-private-values")
_AUDITS = (["audit", "--history"], ["audit", "--history", "--owner"])


def _audit(argv: Sequence[str]) -> list[str] | None:
    """The words after the wrapper of an audit of the whole history, None for another command."""

    at = next((n for n, word in enumerate(argv) if base_name(word) == "relkit.ps1"), None)
    if at is None or list(argv[at + 1 :]) not in _AUDITS:
        return None
    return list(argv[at + 1 :])


def policy(argv: Sequence[str], cwd: Path, environment: Mapping[str, str]) -> str | None:
    """A digest of the owner's policy an audit started like this applies.

    None for another command, and where the policy is one this cannot name: `--owner`
    also finds a sibling of the checkout, which is another place for each checkout.
    """

    words = _audit(unwrapped(argv).argv)
    if words is None:
        return None
    named = environment.get(_ROOT_VARIABLE)
    if named:
        root = cwd.parent / named
    else:
        found = git_worktrees.git_text(str(cwd), "config", "--local", "--get-all", _ROOT_SETTING)
        values = found.stdout.splitlines()
        if not values:
            return None if "--owner" in words else hashlib.sha256(b"no policy").hexdigest()
        if len(values) != 1:
            return None
        root = cwd / values[0]
    digest = hashlib.sha256()
    try:
        digest.update(os.path.normcase(root.resolve(strict=True)).encode("utf-8"))
        for name in _POLICY_FILES:
            path = root / name
            digest.update(b"\0" + (path.read_bytes() if path.exists() else b"absent"))
    except OSError:
        return None
    return digest.hexdigest()


def by_commit(entry: Mapping[str, object], recorded: str, current: str) -> bool:
    """Whether the step `entry`, run in the clean checkout `recorded`, says the same of `current`.

    The caller answers for the two being clean at one commit of one repository.
    """

    found = entry.get("argv")
    argv = unwrapped([str(word) for word in found] if isinstance(found, list) else []).argv
    if not argv or not entry.get("cwd"):
        return False
    if git_worktrees.canonical(str(entry["cwd"])) != git_worktrees.canonical(recorded):
        return False
    if _audit(argv) is not None:
        made = entry.get("owner_policy")
        return isinstance(made, str) and made == policy(argv, Path(current), os.environ)
    program = program_stem(argv[0])
    if program == "typos":
        return len(argv) == 1
    return program.startswith("python") and [word.replace("\\", "/") for word in argv[1:]] == [
        "tests/commit_subjects.py"
    ]
