"""Run a runner of checks in a disposable worktree of HEAD, so that this one stays free for work.

    python tests/run_record.py run --snapshot --out DIR -- COMMAND ...
    python tests/isolated.py gates --snapshot --out DIR

A run reads the working tree from its first step to its last, so an edit or a commit
meanwhile voided it, and a worker waited for a run to end before touching the next file.
With `--snapshot` the same runner starts from a worktree made for this run at the commit
HEAD names now, sharing the npm modules and Python environments as every worktree does, and
writes its record and logs into DIR here. The record speaks for the commit, in this
worktree as in any other clean one, also after the snapshot is gone.

The snapshot holds what is committed and nothing else: uncommitted changes are refused, and
a file of the ignored `tmp/` a command reads is named by its whole path. What the browser
suite leaves of a run is moved from the snapshot into DIR. A snapshot whose runner was
killed goes at the next one.
"""

from __future__ import annotations

import contextlib
import os
import shutil
import sys
from collections.abc import Iterator, Mapping, Sequence
from pathlib import Path

from server import git_worktrees, processes, store_lock
from tests import run_record, worktree

#: The directory of the browser suite's traces and shots, and its cache, which is no result.
RESULTS = Path("web") / "test-results"
BUNDLES = "browser-bundles"
_PREFIX = "snapshot-"
_LOCK = ".lock"


def _discard(main: Path, place: Path) -> str | None:
    """Remove a snapshot whatever its run wrote there, or say why it is left in place."""

    if place.exists():
        for command in (("reset", "--hard", "--quiet"), ("clean", "-f", "-d", "--quiet")):
            git_worktrees.git_text(str(place), *command)
        try:
            worktree.remove(main, place, discard_tmp=True)
        except worktree.RefusalError as error:
            return f"the snapshot is left in place: {error}"
    return None


def _sweep(main: Path, directory: Path) -> None:
    """Remove the snapshots whose runner was killed: nobody holds the lock beside them."""

    for lock in directory.glob(f"{_PREFIX}*{_LOCK}"):
        with contextlib.suppress(OSError):
            with lock.open("a+b") as handle:
                if not store_lock.try_lock(handle):
                    continue
                left = _discard(main, lock.with_suffix(""))
                store_lock.unlock(handle)
            if left is None:
                lock.unlink()


@contextlib.contextmanager
def _made(root: Path, commit: str) -> Iterator[Path]:
    main = worktree.main_checkout(root)
    directory = main / "tmp" / "worktrees"
    directory.mkdir(parents=True, exist_ok=True)
    _sweep(main, directory)
    place = directory / f"{_PREFIX}{commit[:9]}-{os.getpid()}"
    lock = place.with_name(place.name + _LOCK)
    with lock.open("a+b") as handle:
        store_lock.try_lock(handle)
        try:
            worktree.add(main, place, branch=None, detach=True, commit=commit)
            yield place
        finally:
            left = _discard(main, place)
            store_lock.unlock(handle)
    if left is None:
        lock.unlink()
    else:
        run_record._say(left)


def _keep_results(place: Path, out: Path) -> None:
    """Move what the browser suite left of its runs out of the snapshot, before it goes."""

    source = place / RESULTS
    if not source.is_dir():
        return
    target = out / RESULTS.name
    for entry in sorted(source.iterdir()):
        if entry.name == BUNDLES:
            continue
        target.mkdir(parents=True, exist_ok=True)
        free = target / entry.name
        count = 1
        while free.exists():
            count += 1
            free = target / f"{entry.name}-{count}"
        shutil.move(entry, free)
        run_record._say(f"kept from the snapshot: {RESULTS / entry.name} as {free}")


def _own_file(root: Path, command: Sequence[str]) -> str | None:
    """A word of `command` that names a tracked file of `root` by its whole path."""

    for word in command:
        if Path(word).is_absolute() and Path(word).is_relative_to(root):
            tracked = git_worktrees.git_text(str(root), "ls-files", "--", word)
            if tracked.stdout.strip():
                return word
    return None


def run(
    root: Path,
    script: str,
    arguments: Sequence[str],
    out: Path,
    environment: Mapping[str, str],
    *,
    cwd: Path | None = None,
    command: Sequence[str] = (),
) -> int:
    """Start `script` of a snapshot of `root` with `arguments`, and give back its exit code.

    `cwd`, a directory of `root` that `command` starts in, and `command` itself follow the
    arguments as `run_record.py run` takes them.
    """

    tree = run_record.tree_state(root)
    if not tree["head"] or (found := run_record.unrecordable(tree)):
        why = "; ".join(found) if tree["head"] else f"{root} is not a Git working tree"
        run_record._say(f"refused before the snapshot: {why}")
        return run_record.REFUSED
    words = [*arguments, "--out", str(out)]
    if cwd is not None and not cwd.is_relative_to(root):
        run_record._say(f"refused before the snapshot: {cwd} is not in {root}")
        return run_record.REFUSED
    if (own := _own_file(root, command)) is not None:
        run_record._say(
            f"refused before the snapshot: {own} is a file of this worktree, which the run"
            " would read instead of the snapshot's; name it relative to where the command runs"
        )
        return run_record.REFUSED
    try:
        with _made(root, str(tree["head"])) as place:
            if cwd is not None:
                words += ["--cwd", str(place / cwd.relative_to(root)), "--", *command]
            run_record._say(f"snapshot of {str(tree['head'])[:9]}: {place}")
            with processes.contained(
                [sys.executable, str(place / script), *words], cwd=place, env=dict(environment)
            ) as started:
                code = started.wait()
            _keep_results(place, out)
            return code
    except worktree.RefusalError as error:
        run_record._say(f"refused before the snapshot: {error}")
        return run_record.REFUSED
