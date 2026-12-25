"""Make, link and remove a worktree that shares npm modules and Python environments.

    python tests/worktree.py add [--worker] [-b BRANCH | --detach] PATH [COMMIT]
    python tests/worktree.py link PATH
    python tests/worktree.py remove [--discard-tmp] PATH

A development tool and not part of the product: `valkama` has no such command,
and nothing under `server/` imports this file. Run it from any checkout of the
repository; the main checkout is the one Git names as the repository's own.
Create an implementer's worktree with `add --worker`. The marker is in the new
worktree's Git directory, where the heavy-process hook uses it to point a worker
who asks for a full run to the handoff checks.

A fresh worktree has no `node_modules` in `web/` or `desktop/`, and `npm ci` in
each copies tens of thousands of files there. When the lockfiles match byte for
byte and npm installed what they pin, the worktree can share those files.
`add` and `link` give
such a package a link to the main checkout's `node_modules`, a junction on
Windows, which takes no privilege, and a symbolic link elsewhere. A package with
another lockfile gets no link, and the tool says that `npm ci` is needed there.
A `node_modules` already in place, a directory or a link, is left as it is.
Before adding a worktree or linking any package, check the installations to
be shared with the same comparison as `tests/isolated.py gates`.

`npm ci` empties the `node_modules` it installs into, through a link as well, so
it runs only in a package that has no link: an install through one strips the
modules from the main checkout and from every worktree sharing them.

`add` and `link` also share each missing Python environment whose requirements
match the main checkout's byte for byte. The gates check the installed versions.
Never install through a link. To change pins, remove just the link and build a
private environment in the worktree.

`remove` takes the links out, then runs `git worktree remove`. Git removes the
worktree's registration and files but leaves a junction, and the directory that
holds it, where a later recursive delete that follows the junction would empty
the main checkout's modules. Before it touches a link, `remove` refuses a
worktree that Git would refuse to remove: one that is locked or has changes. It
never passes `--force`. Git deletes the ignored `tmp/` without a word, and a task
or a document may name a file there by its path inside the worktree, so `remove`
also refuses while `tmp/` holds anything but run records, and names each entry.
`--discard-tmp` says that nothing there is needed. After those refusals it moves
the run records the main checkout's HEAD can still be judged by into the main
checkout's `tmp/records/`, so a later chain check can use them: a chain rests on
the records of the branch's earlier commits as much as on those of its last one.
Each stays there `KEPT_DAYS` days, until the day in its `kept-until.txt`, and a
later `remove` deletes it then: write another day there to keep one longer. A
record without that file is never deleted.

`defects` says how a worktree breaks the rules of parallel work: a copy of
modules where a link was due, and a worker's commit that carries `web/dist`.
`tests/run_record.py run` and `check` and `tests/isolated.py gates` refuse such a
worktree before anything runs, naming each defect and its fix.

Run as a script this imports nothing through `tests`: importing it moves the environment, and
Git run from this tool must see the caller's.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import shutil
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import TYPE_CHECKING

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import git_worktrees
from windows import release

if TYPE_CHECKING or __package__:
    from tests import isolated
else:
    # Importing the tests package would move Git to a different home.
    import isolated

WORKER_WORKTREE_MARKER = "heavy-gate-worker"

#: How long a kept record stays, and the file that says until when. `main` moves by tens of
#: commits a day, so in two weeks a change has touched what almost every step of one read.
KEPT_DAYS = 14
KEPT_UNTIL = "kept-until.txt"


class RefusalError(Exception):
    """What this tool will not do, and why; nothing was changed by the refused step."""


def link_directory(link: Path, target: Path) -> None:
    """A junction on Windows, which takes no privilege, and a symbolic link elsewhere."""

    if sys.platform == "win32":
        import _winapi

        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


def unlink_directory(link: Path) -> None:
    """Remove the link itself. Removing a directory that holds anything fails instead."""

    if sys.platform == "win32":
        os.rmdir(link)
    else:
        os.unlink(link)


def main_checkout(root: Path) -> Path:
    """The working tree of the repository `root` belongs to, which is not a linked worktree."""

    found = git_worktrees.git_text(
        str(root), "rev-parse", "--path-format=absolute", "--git-common-dir"
    )
    if found.returncode:
        raise RefusalError(f"{root} is not in a Git repository: {found.stderr.strip()}")
    return Path(found.stdout.strip()).parent


def _registration(main: Path, worktree: Path) -> dict[str, str]:
    """Git's record of the linked worktree at `worktree`."""

    if git_worktrees.canonical(worktree) == git_worktrees.canonical(main):
        raise RefusalError(f"{worktree} is the main checkout, not a linked worktree")
    try:
        registered = git_worktrees.registered_worktrees(str(main))
    except git_worktrees.WorktreeListError as error:
        raise RefusalError(f"Git could not list the worktrees of {main}: {error}") from error
    record = registered.get(git_worktrees.canonical(worktree))
    if record is None:
        raise RefusalError(f"{worktree} is not a worktree of {main}")
    return record


def _link_environments(main: Path, worktree: Path) -> list[str]:
    said = []
    for name, requirements in release.environment_requirements().items():
        directory, shared = worktree / name, main / name
        if os.path.lexists(directory):
            said.append(f"{name}: left as it is")
        elif not (worktree / requirements).is_file():
            said.append(f"{name}: no {requirements}, so nothing to link")
        elif not _same_bytes(worktree / requirements, main / requirements):
            said.append(f"{name}: {requirements} differs or is missing; build {directory} locally")
        elif not shared.is_dir():
            said.append(f"{name}: build {shared} from {requirements} in the main checkout")
        else:
            target = shared.resolve()
            link_directory(directory, target)
            said.append(f"{name}: linked to {target}")
    return said


def _check_modules(main: Path, worktree: Path, start: str | None = None) -> None:
    """Refuse a stale install only if we would share it. Before add, read the prospective tree."""

    for name in release.NPM_PACKAGES:
        package = main / name
        if not (package / "node_modules").is_dir():
            continue
        lock = package / "package-lock.json"
        if start is None:
            if os.path.lexists(worktree / name / "node_modules"):
                continue
            if not _same_bytes(worktree / name / "package-lock.json", lock):
                continue
        if refusal := isolated.modules_refusal(package):
            if start is not None:
                # Compare Git object IDs only on a refusal. A different lockfile
                # calls for a private install, not a repair of the main one.
                pinned = git_worktrees.git_text(
                    str(main), "rev-parse", "--verify", f"{start}:{name}/package-lock.json"
                )
                local = git_worktrees.git_text(str(main), "hash-object", "--no-filters", str(lock))
                if pinned.returncode or local.returncode or pinned.stdout != local.stdout:
                    continue
            raise RefusalError(
                f"{refusal}; wait until no tests use these modules before reinstalling"
            )


def link_dependencies(main: Path, worktree: Path) -> list[str]:
    """Share missing dependencies whose pins match the main checkout's."""

    _registration(main, worktree)
    _check_modules(main, worktree)
    said = []
    for name in release.NPM_PACKAGES:
        package = worktree / name
        modules = package / "node_modules"
        shared = main / name / "node_modules"
        if os.path.lexists(modules):
            target = release.linked_modules(package)
            kept = "its own node_modules" if target is None else f"a link to {target}"
            said.append(f"{name}: left as it is, {kept}")
        elif not (package / "package-lock.json").is_file():
            said.append(f"{name}: no package-lock.json, so nothing to link")
        elif not shared.is_dir():
            said.append(f"{name}: npm ci is needed in {package}: the main checkout has no modules")
        elif not _same_bytes(package / "package-lock.json", main / name / "package-lock.json"):
            said.append(
                f"{name}: npm ci is needed in {package}:"
                " its package-lock.json is not the main checkout's"
            )
        else:
            link_directory(modules, shared.resolve())
            said.append(f"{name}: linked to {shared.resolve()}")
    return [*said, *_link_environments(main, worktree)]


def _same_bytes(one: Path, other: Path) -> bool:
    try:
        return one.read_bytes() == other.read_bytes()
    except OSError:
        return False


#: The subject start of the one commit that may carry `web/dist` on a branch: the
#: integrator's rebuild on the integrated head. A worker's commits leave it alone.
BUNDLE_COMMIT = "build(web)"


def defects(root: Path) -> list[str]:
    """How the linked worktree `root` breaks the two rules of parallel work, one line each with its fix.

    Empty for the main checkout, for a directory Git does not know, and for a worktree
    that keeps both rules. The first rule: a package whose `package-lock.json` is the
    main checkout's byte for byte links its `node_modules` there, and a directory of
    its own in its place is a defect. The second: a commit of the branch since it left
    `main`, merges aside, carries `web/dist` only under a subject starting with
    `BUNDLE_COMMIT`. Without a `main` to measure from, the second rule is not judged.
    The runners call this before their first step and refuse a tree it names.
    """

    found = git_worktrees.git_text(
        str(root),
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--git-dir",
        "--git-common-dir",
    )
    lines = found.stdout.splitlines()
    if found.returncode or len(lines) != 3:
        return []
    top, own, common = (Path(line) for line in lines)
    if git_worktrees.canonical(own) == git_worktrees.canonical(common):
        return []
    main = common.parent
    said = []
    for name in release.NPM_PACKAGES:
        modules = top / name / "node_modules"
        if (
            modules.is_dir()
            and not git_worktrees.is_reparse_point(str(modules))
            and _same_bytes(top / name / "package-lock.json", main / name / "package-lock.json")
        ):
            said.append(
                f"{modules} is a copy of its own, though its package-lock.json is the main"
                f" checkout's: remove that copy, then run"
                f" python -B {main / 'tests' / 'worktree.py'} link {top}"
            )
    base = git_worktrees.git_text(str(top), "merge-base", "main", "HEAD")
    if base.returncode == 0 and base.stdout.strip():
        carried = git_worktrees.git_text(
            str(top),
            "log",
            "--no-merges",
            "--format=%h %s",
            f"{base.stdout.strip()}..HEAD",
            "--",
            "web/dist",
        )
        for line in carried.stdout.splitlines():
            commit, _, subject = line.partition(" ")
            if not subject.startswith(BUNDLE_COMMIT):
                said.append(
                    f"commit {commit} ({subject}) carries web/dist: take web/dist out of it;"
                    f" only the integrator rebuilds it, in a commit whose subject starts"
                    f" {BUNDLE_COMMIT}"
                )
    return said


def _mark_worker(worktree: Path) -> str:
    found = git_worktrees.git_text(str(worktree), "rev-parse", "--absolute-git-dir")
    if found.returncode:
        raise RefusalError(f"cannot find the Git directory of {worktree}: {found.stderr.strip()}")
    gitdir = Path(found.stdout.strip())
    if not gitdir.is_absolute() or not (gitdir / "commondir").is_file():
        raise RefusalError(f"cannot mark {worktree}: it has no linked Git directory")
    try:
        (gitdir / WORKER_WORKTREE_MARKER).touch()
    except OSError as error:
        raise RefusalError(f"cannot mark {worktree} for handoff checks: {error}") from error
    return f"marked {worktree} for handoff checks"


def add(
    main: Path,
    worktree: Path,
    *,
    branch: str | None,
    detach: bool,
    commit: str | None,
    worker: bool = False,
) -> list[str]:
    """`git worktree add`, the worker marker if requested, then the links
    `link_dependencies` makes."""

    # Quiet, because Git writes its checkout progress even to a pipe.
    arguments = ["worktree", "add", "--quiet"]
    try:
        if branch is not None:
            arguments += ["-b", git_worktrees.safe_ref(branch)]
        if detach:
            arguments.append("--detach")
        arguments.append(str(worktree))
        if commit is not None:
            arguments.append(git_worktrees.safe_ref(commit))
    except git_worktrees.PathSafetyError as error:
        raise RefusalError(str(error)) from error
    start = commit or "HEAD"
    if commit is None and branch is None and not detach:
        # Without -b or a commit Git reuses the branch named by the directory, if any.
        implicit = f"refs/heads/{worktree.name}"
        if not git_worktrees.git_text(
            str(main), "show-ref", "--verify", "--quiet", implicit
        ).returncode:
            start = implicit
    _check_modules(main, worktree, start)
    added = git_worktrees.git_text(str(main), *arguments)
    if added.returncode:
        raise RefusalError(f"git worktree add refused: {added.stderr.strip()}")
    said = [f"added {worktree}"]
    if worker:
        said.append(_mark_worker(worktree))
    said.extend(link_dependencies(main, worktree))
    return said


def _through_link(directory: Path, stop: Path) -> bool:
    """Whether `directory`, or a directory from it up to `stop`, is a link or junction."""

    current = directory
    while True:
        if os.path.islink(current) or git_worktrees.is_reparse_point(str(current)):
            return True
        if current == stop:
            return False
        current = current.parent


def _size(entry: Path) -> int:
    """The bytes `entry` holds, without following a link."""

    if os.path.islink(entry) or git_worktrees.is_reparse_point(str(entry)):
        return 0
    if not entry.is_dir():
        return entry.stat().st_size
    return sum(_size(child) for child in entry.iterdir())


def _record_directories(scratch: Path) -> list[Path]:
    """The directories of run records under `scratch`, at any depth and through no link.

    What lies inside a record is that record's own, a record in it among them.
    """

    if not scratch.is_dir() or _through_link(scratch, scratch):
        return []
    found = []
    waiting = [entry for entry in scratch.iterdir() if entry.is_dir()]
    while waiting:
        directory = waiting.pop()
        if _through_link(directory, directory):
            continue
        if (directory / "record.json").is_file():
            found.append(directory)
        else:
            waiting.extend(entry for entry in directory.iterdir() if entry.is_dir())
    return sorted(found)


def _beside_records(directory: Path, records: list[Path]) -> list[Path]:
    """What `directory` holds besides `records`: a whole entry where none of them is inside."""

    beside: list[Path] = []
    for entry in sorted(directory.iterdir()):
        if any(entry in record.parents for record in records):
            beside.extend(_beside_records(entry, records))
        elif entry not in records:
            beside.append(entry)
    return beside


def own_files(worktree: Path) -> list[tuple[str, int]]:
    """What `tmp/` of `worktree` holds besides run records, with its size.

    What lies beside a record is still the worktree's own.
    """

    scratch = worktree / "tmp"
    if not scratch.is_dir() or _through_link(scratch, scratch):
        return []
    own = _beside_records(scratch, _record_directories(scratch))
    sizes = [(entry.relative_to(worktree).as_posix(), _size(entry)) for entry in own]
    return [(name, size) for name, size in sizes if size]


def _clean_record(record_file: Path) -> tuple[str, dict] | None:
    """The commit and the content of a run record of a clean tree; `None` for any other file."""

    try:
        record = json.loads(record_file.read_bytes())
        head = record["tree"]["head"]
        clean = not record["tree"].get("dirty")
    except OSError, ValueError, KeyError, TypeError, AttributeError:
        return None
    return (head, record) if clean and isinstance(head, str) else None


def _in_history(main: Path, commit: str, head: str) -> bool:
    try:
        safe = git_worktrees.safe_ref(commit)
    except git_worktrees.PathSafetyError:
        return False
    found = git_worktrees.git_text(str(main), "merge-base", "--is-ancestor", safe, head)
    return found.returncode == 0


def _passed_and_all(record: dict) -> tuple[set[str], set[str]]:
    """The steps of a record that passed, and all of them, each by its words, place and lists."""

    steps = [step for step in record.get("steps") or [] if isinstance(step, dict)]
    named = [
        (json.dumps([step.get(key) for key in ("argv", "cwd", "lists")]), step) for step in steps
    ]
    return {name for name, step in named if step.get("exit") == 0}, {name for name, _ in named}


def _worth_keeping(main: Path, directories: list[Path], head: str) -> list[Path]:
    """Those of `directories` whose clean records a chain for `head` can rest on.

    Every record made at `head`, and of those made at commits `head` descends from, which a merge
    leaves the branch's own to be, each that holds a step no later kept one passed: an attempt
    repeated since adds nothing to a chain.
    """

    found = []
    known: dict[str, bool] = {}
    for record_file in (directory / "record.json" for directory in directories):
        if not (clean := _clean_record(record_file)):
            continue
        commit, record = clean
        if commit not in known:
            known[commit] = _in_history(main, commit, head)
        if known[commit]:
            found.append((commit == head, str(record.get("finished", "")), record_file, record))
    kept = []
    passed: set[str] = set()
    for at_head, _, record_file, record in sorted(found, key=lambda one: one[:3], reverse=True):
        passes, steps = _passed_and_all(record)
        if at_head or steps - passed:
            kept.append(record_file.parent)
            passed |= passes
    return sorted(kept)


def _free_name(directory: Path, name: str) -> Path:
    """`directory / name`, or the first `name-2`, `name-3`, ... that is not taken."""

    candidate = directory / name
    number = 2
    while os.path.lexists(candidate):
        candidate = directory / f"{name}-{number}"
        number += 1
    return candidate


def keep_records(main: Path, worktree: Path) -> list[str]:
    """Move the run records of `worktree` a chain for main's HEAD can rest on; one line each.

    A record is a directory with a `record.json`, however deep in `tmp/` it lies. All of it
    moves, logs included, into the main checkout's `tmp/records/` under the names of its path
    after the first, `tmp/records/<commit>/web` as `<commit>-web`, so a chain check can use it
    after `git worktree remove` deletes the ignored `tmp/`, and says there until when it stays.
    A record whose tree is dirty, at a commit outside main's history or repeated since
    (`_worth_keeping`) stays, and the last line counts them. A link on the way is not
    followed. A move that fails refuses, and names the records already moved.
    """

    head = git_worktrees.git_text(str(main), "rev-parse", "HEAD")
    if head.returncode:
        raise RefusalError(f"could not read the HEAD of {main}: {head.stderr.strip()}")
    until = dt.datetime.now(dt.UTC).date() + dt.timedelta(days=KEPT_DAYS)
    said: list[str] = []
    directories = _record_directories(worktree / "tmp")
    kept = _worth_keeping(main, directories, head.stdout.strip())
    for directory in kept:
        destination_root = main / "tmp" / "records"
        destination_root.mkdir(parents=True, exist_ok=True)
        place = directory.relative_to(worktree / "tmp").parts
        destination = _free_name(destination_root, "-".join(place[1:] or place))
        try:
            directory.rename(destination)
        except OSError as error:
            moved = "; ".join(said) or "none"
            raise RefusalError(
                f"could not move {directory} to {destination}: {error}; already moved: {moved}"
            ) from error
        (destination / KEPT_UNTIL).write_text(f"{until}\n", encoding="utf-8")
        said.append(f"kept {directory.relative_to(worktree).as_posix()} as {destination}")
    if left := len(directories) - len(kept):
        said.append(
            f"run records left to go: {left}, with a dirty tree, at a commit outside main's"
            " history or repeated since"
        )
    return said


def drop_old_records(main: Path) -> list[str]:
    """Delete the records of the main checkout's `tmp/records/` kept until a day now past.

    Only a record `keep_records` moved says until when. One whose day cannot be read, or that
    is a link, stays, and so does what could not be deleted, which is named.
    """

    today = dt.datetime.now(dt.UTC).date()
    said = []
    for mark in sorted((main / "tmp" / "records").glob(f"*/{KEPT_UNTIL}")):
        directory = mark.parent
        try:
            until = dt.date.fromisoformat(mark.read_text(encoding="utf-8").strip())
        except OSError, ValueError:
            continue
        if (
            until >= today
            or not (directory / "record.json").is_file()
            or _through_link(directory, main / "tmp")
        ):
            continue
        try:
            shutil.rmtree(directory)
        except OSError as error:
            said.append(f"could not delete {directory}, kept until {until}: {error}")
        else:
            said.append(f"deleted {directory}, kept until {until}")
    return said


def remove(main: Path, worktree: Path, *, discard_tmp: bool = False) -> list[str]:
    """Take the dependency links out of `worktree`, then `git worktree remove` it."""

    record = _registration(main, worktree)
    if "locked" in record:
        reason = record["locked"] or "no reason given"
        raise RefusalError(
            f"{worktree} is locked ({reason}): unlock it with git worktree unlock first"
        )
    status = git_worktrees.git_text(str(worktree), "status", "--porcelain")
    if status.returncode:
        raise RefusalError(f"git status failed in {worktree}: {status.stderr.strip()}")
    if status.stdout.strip():
        raise RefusalError(
            f"{worktree} has changes, so Git would not remove it:\n{status.stdout.rstrip()}"
        )
    own = [] if discard_tmp else own_files(worktree)
    if own:
        listed = "\n".join(f"  {name}  {-(-size // 1024):,} KB" for name, size in own)
        raise RefusalError(
            f"{worktree} holds files that Git would delete without a word:\n{listed}\n"
            "Search open tasks and tracked documents for these names: a text written in the"
            " worktree names them without its path. Move what is still needed, then repeat"
            " with --discard-tmp"
        )
    said = [*keep_records(main, worktree), *drop_old_records(main)]
    links = {name: worktree / name for name in release.environment_requirements()}
    links.update({name: worktree / name / "node_modules" for name in release.NPM_PACKAGES})
    for name, directory in links.items():
        if git_worktrees.is_reparse_point(str(directory)):
            unlink_directory(directory)
            said.append(f"{name}: link removed")
    removed = git_worktrees.git_text(str(main), "worktree", "remove", str(worktree))
    if removed.returncode:
        raise RefusalError(
            f"git worktree remove refused: {removed.stderr.strip()}"
            + (f"; run `link {worktree}` to restore any shared dependencies" if said else "")
        )
    if os.path.lexists(worktree):
        left = sorted(entry.name for entry in os.scandir(worktree))
        said.append(f"left in {worktree}, which Git did not remove: {', '.join(left) or 'nothing'}")
    else:
        said.append(f"removed {worktree}")
    return said


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="tests/worktree.py", description=__doc__.split("\n\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    adding = commands.add_parser("add", help="make a worktree and link its dependencies")
    adding.add_argument("path", type=Path)
    adding.add_argument(
        "--worker", action="store_true", help="mark this worktree for handoff checks"
    )
    starts = adding.add_mutually_exclusive_group()
    starts.add_argument("-b", "--branch", help="the new branch the worktree checks out")
    starts.add_argument("--detach", action="store_true", help="check the commit out detached")
    adding.add_argument(
        "commit", nargs="?", help="what the worktree starts from (Git's default: HEAD)"
    )
    linking = commands.add_parser("link", help="link missing dependencies of an existing worktree")
    linking.add_argument("path", type=Path)
    removing = commands.add_parser("remove", help="take the links out, then remove the worktree")
    removing.add_argument("path", type=Path)
    removing.add_argument(
        "--discard-tmp", action="store_true", help="delete what its tmp/ holds: nothing is needed"
    )
    return parser


def main(argv: Sequence[str] | None = None, *, root: Path = ROOT) -> int:
    options = _parser().parse_args(argv)
    worktree = options.path.absolute()
    try:
        checkout = main_checkout(root)
        if options.command == "add":
            said = add(
                checkout,
                worktree,
                branch=options.branch,
                detach=options.detach,
                commit=options.commit,
                worker=options.worker,
            )
        elif options.command == "link":
            said = link_dependencies(checkout, worktree)
        else:
            said = remove(checkout, worktree, discard_tmp=options.discard_tmp)
    except RefusalError as refusal:
        sys.stderr.write(f"worktree: {refusal}\n")
        return 1
    sys.stdout.writelines(f"{line}\n" for line in said if line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
