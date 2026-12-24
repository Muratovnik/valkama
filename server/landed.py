"""Which commits have not reached their repository's main branch, and where they lie.

A commit reached it when the branch holds its hash, or holds its change: a commit of the
branch with the same patch-id (a cherry-pick, a rebase), or one with the patch-id of
everything its side branch adds (a squash). A commit an integration changed on the way has
another patch. One that lies on no branch is then an old version of the work when the main
branch has a commit of the same author and author time that touches one of its files: a
rebase, a cherry-pick and an amend keep both, whatever a conflict or an edit made of the
change. One second can hold two commits, which is why the file is asked for. One that still
lies on a branch is never taken for an old version: the branch may hold what the main one
lacks.

The patches of a long history run to a gigabyte, so they are never all read. The files a
commit changes come without their content, each with the hash of what it held and holds.
Two commits that agree on all of that make one change, and two that touch different files
never do; only between commits that touch the same files, from different content, are the
patches read. What a commit changes never changes, so a process remembers it, and a read
after a merge asks about the new commits alone. Nothing here writes, to the repository or
to a store.
"""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import NamedTuple

from . import git_commits, git_worktrees

#: The names a main branch goes by where `origin` names none: a repository made here and
#: never cloned has no other record of it.
_USUAL_NAMES = ("main", "master", "trunk")
_HEADS = "refs/heads/"
_REMOTES = "refs/remotes/"
_ORIGIN = f"{_REMOTES}origin/"


@dataclass(frozen=True)
class Landing:
    """What a repository says of the recorded hashes it was asked about."""

    #: The main branch by the name the repository gives it, or None when it names none:
    #: nothing was compared then.
    main: str | None
    landed: frozenset[str] = frozenset()
    #: Each hash whose change the main branch lacks, with the branches that hold it, the
    #: one with the fewest commits of its own first; none for a commit on no branch.
    missing: dict[str, tuple[str, ...]] = field(default_factory=dict)
    #: The hashes whose commit is no longer in the repository.
    gone: frozenset[str] = frozenset()
    #: The hashes off the main branch that change nothing themselves: a merge, an empty commit.
    unchanged: frozenset[str] = frozenset()


class _Change(NamedTuple):
    """The files a commit changes, as two digests: a merge that moves a tree names thousands,
    and a whole history is held."""

    #: Of their names: equal in every two commits that could make one change.
    names: bytes
    #: Of their names and of what they held and hold: equal only where the change is one.
    content: bytes


class _Repository:
    """One repository's answers, kept while the process runs."""

    def __init__(self, root: str) -> None:
        self.root = root
        #: One read at a time: a second one waits and finds the first one's answers here.
        self.lock = threading.Lock()
        #: What each commit changes, by hash, and the patch-id of those that had to be
        #: read. None for a commit that changes nothing itself.
        self.changes: dict[str, _Change | None] = {}
        self.patches: dict[str, str | None] = {}
        #: Who wrote each commit and when, read once a commit on no branch is left over.
        self.authors: dict[str, str] = {}
        #: The hashes this repository did not have. Git looks through every pack for each, so
        #: they are not asked for again; one that comes later is found on the main branch.
        self.absent: set[str] = set()
        self.last: tuple[object, Landing] | None = None

    def compare(self, hashes: frozenset[str]) -> Landing:
        with self.lock:
            refs = _refs(self.root)
            asked = (hashes, tuple(refs.items()))
            if self.last is None or self.last[0] != asked:
                self.last = (asked, self._compare(hashes, refs))
            return self.last[1]

    def _compare(self, hashes: frozenset[str], refs: dict[str, tuple[str, str]]) -> Landing:
        recorded = git_commits.existing(self.root, set(hashes) - self.absent)
        self.absent |= hashes - recorded.keys()
        name, tips = _main_branch(refs)
        if name is None:
            return Landing(None, gone=hashes - recorded.keys())
        listed = git_commits.git(self.root, "rev-list", "--topo-order", *tips)
        #: Each commit of the main branch by its place in it, a commit before its parents.
        main = {commit: place for place, commit in enumerate(listed.split())}
        recorded.update((value, value) for value in hashes & self.absent if value in main)
        outside = sorted({commit for commit in recorded.values() if commit not in main})
        missing: dict[str, tuple[str, ...]] = {}
        unchanged: set[str] = set()
        if outside:
            self._read_changes([*main, *outside])
            side = _Side.read(self.root, outside, tips, main)
            own = {commit: self.changes[commit] for commit in outside}
            found = self._made(own, main, self._own_patches)
            left = [commit for commit in outside if commit not in found]
            # A branch's head stands for the squash of the whole branch, whether or not the
            # commit attached here is its last.
            holders = side.holders(refs, left)
            heads = {commit for held in holders.values() for commit in held.values()}
            found |= side.under(self._squashed(side, {*left, *heads}, main))
            found |= self._rewritten(
                [
                    commit
                    for commit in left
                    if commit not in found and self.changes[commit] and not holders[commit]
                ],
                main,
            )
            for commit in left:
                if commit in found:
                    continue
                if self.changes[commit] is None:
                    unchanged.add(commit)
                else:
                    missing[commit] = tuple(holders[commit])
        return Landing(
            main=name,
            landed=frozenset(
                value
                for value, commit in recorded.items()
                if commit not in missing and commit not in unchanged
            ),
            missing={
                value: missing[commit] for value, commit in recorded.items() if commit in missing
            },
            gone=hashes - recorded.keys(),
            unchanged=frozenset(value for value, commit in recorded.items() if commit in unchanged),
        )

    def _read_changes(self, commits: Iterable[str]) -> None:
        unread = [commit for commit in commits if commit not in self.changes]
        if unread:
            read = git_commits.changed_files(self.root, unread)
            self.changes.update((commit, _change(read.get(commit))) for commit in unread)

    def _made(
        self,
        changes: Mapping[str, _Change | None],
        main: dict[str, int],
        patches_of: Callable[[list[str]], Mapping[str, str | None]],
    ) -> set[str]:
        """The commits whose change, as `changes` gives it, a commit of the main branch makes.

        `patches_of` reads the patch-ids of the changes that only a patch can settle.
        """

        there = [(commit, change) for commit in main if (change := self.changes[commit])]
        whole = {change.content for _, change in there}
        found = {commit for commit, change in changes.items() if change and change.content in whole}
        names = {
            change.names for commit, change in changes.items() if change and commit not in found
        }
        alike = {commit: change.names for commit, change in there if change.names in names}
        touched = set(alike.values())
        likely = [
            commit
            for commit, change in changes.items()
            if commit not in found and change and change.names in touched
        ]
        if likely:
            landed = set(self._own_patches(list(alike)).values()) - {None}
            found |= {commit for commit, patch in patches_of(likely).items() if patch in landed}
        return found

    def _squashed(self, side: _Side, commits: set[str], main: dict[str, int]) -> set[str]:
        """The commits everything up to which, since the main branch, one commit there makes."""

        spans = {commit: side.base[commit] for commit in sorted(commits) if commit in side.several}
        if not spans:
            return set()
        read = git_commits.span_files(self.root, spans)
        return self._made(
            {commit: _change(files) for commit, files in read.items()},
            main,
            lambda likely: git_commits.span_patch_ids(
                self.root, {commit: spans[commit] for commit in likely}
            ),
        )

    def _rewritten(self, commits: list[str], main: dict[str, int]) -> set[str]:
        """The commits the main branch has another version of: one of the same author and
        author time that touches one of the same files."""

        if not commits:
            return set()
        unread = [commit for commit in (*main, *commits) if commit not in self.authors]
        if unread:
            self.authors.update(git_commits.authored(self.root, unread))
        written: dict[str, list[str]] = {}
        for commit in main:
            written.setdefault(self.authors[commit], []).append(commit)
        alike = {
            commit: versions
            for commit in commits
            if (versions := written.get(self.authors[commit])) is not None
        }
        if not alike:
            return set()
        asked = {*alike, *(version for versions in alike.values() for version in versions)}
        read = git_commits.changed_files(self.root, sorted(asked))
        names = {commit: set(_names(files)) for commit, files in read.items()}
        return {
            commit
            for commit, versions in alike.items()
            if any(names[commit] & names.get(version, set()) for version in versions)
        }

    def _own_patches(self, commits: list[str]) -> dict[str, str | None]:
        """The patch-id of each commit's own change."""

        unread = [commit for commit in commits if commit not in self.patches]
        if unread:
            read = git_commits.patch_ids(
                self.root, "--no-walk=unsorted", "--stdin", stdin=git_commits.lines(unread)
            )
            self.patches.update((commit, read.get(commit)) for commit in unread)
        return {commit: self.patches[commit] for commit in commits}


@dataclass(frozen=True)
class _Side:
    """The commits the main branch does not hold, as far as one read needs them."""

    parents: dict[str, list[str]]
    #: The newest commit of the main branch each of them stands on.
    base: dict[str, str]
    #: Those of them with another commit off the main branch under them.
    several: frozenset[str]

    @classmethod
    def read(cls, root: str, commits: list[str], tips: list[str], main: dict[str, int]) -> _Side:
        # The branches come in by their namespaces, not by name: there can be hundreds.
        listed = git_commits.git(
            root,
            "rev-list",
            "--topo-order",
            "--reverse",
            "--parents",
            "--branches",
            "--remotes",
            "--stdin",
            stdin=git_commits.lines([*commits, *(f"^{tip}" for tip in tips)]),
        )
        parents: dict[str, list[str]] = {}
        base: dict[str, str] = {}
        several = set()
        # Parents first, so each commit finds what its parents stand on.
        for line in listed.splitlines():
            commit, *over = line.split()
            parents[commit] = over
            stands_on = [one if one in main else base.get(one) for one in over]
            known = [one for one in stands_on if one is not None]
            if known:
                base[commit] = min(known, key=main.__getitem__)
                if any(one not in main for one in over):
                    several.add(commit)
        return cls(parents, base, frozenset(several))

    def under(self, commits: Iterable[str]) -> set[str]:
        """These commits and every one below them that the main branch lacks."""

        found: set[str] = set()
        ahead = list(commits)
        while ahead:
            commit = ahead.pop()
            if commit in self.parents and commit not in found:
                found.add(commit)
                ahead.extend(self.parents[commit])
        return found

    def holders(
        self, refs: dict[str, tuple[str, str]], commits: list[str]
    ) -> dict[str, dict[str, str]]:
        """The branches that hold each commit, by the name a person knows, with their heads.

        A branch of `origin` is named beside no local branch of its name that holds the
        commit too: they are one branch to whoever looks for it.
        """

        heads: dict[str, list[str]] = {}
        for ref, (commit, target) in refs.items():
            if commit in self.parents and not target:
                heads.setdefault(commit, []).append(ref)
        held = {commit: self.under([commit]) for commit in heads}
        ordered = sorted(heads, key=lambda head: (len(held[head]), heads[head]))
        found: dict[str, dict[str, str]] = {}
        for commit in commits:
            named = {ref: head for head in ordered if commit in held[head] for ref in heads[head]}
            found[commit] = {
                _short(ref): head
                for ref, head in named.items()
                if not ref.startswith(_ORIGIN) or _HEADS + ref[len(_ORIGIN) :] not in named
            }
        return found


def _change(files: str | None) -> _Change | None:
    """The digests of a commit's files, given as Git's raw lines."""

    if files is None:
        return None
    return _Change(_digest("\n".join(_names(files))), _digest(files))


def _names(files: str) -> list[str]:
    """The names in a commit's files, given as Git's raw lines."""

    return [line.partition("\t")[2] for line in files.split("\n")]


def _digest(text: str) -> bytes:
    return hashlib.blake2b(text.encode("utf-8", "surrogateescape"), digest_size=16).digest()


def _short(ref: str) -> str:
    return ref.removeprefix(_HEADS).removeprefix(_REMOTES)


def _refs(root: str) -> dict[str, tuple[str, str]]:
    """Each branch here and of a remote: its commit, and the branch it only points at, or ""."""

    listed = git_commits.git(
        root,
        "for-each-ref",
        "--format=%(refname)%00%(objectname)%00%(symref)",
        _HEADS.rstrip("/"),
        _REMOTES.rstrip("/"),
    )
    refs = {}
    for line in listed.split("\n"):
        if line:
            ref, commit, target = line.split("\0")
            refs[ref] = (commit, target)
    return refs


def _main_branch(refs: dict[str, tuple[str, str]]) -> tuple[str | None, list[str]]:
    """The main branch's name and its heads: here, and as `origin` was last fetched.

    The name is the one `origin` gives. Without it, it is the usual name the repository
    has a branch by, when it has exactly one: two of them say nothing of which is meant.
    A change on either head has landed: a merge not pushed yet, and one not pulled yet.
    """

    target = refs.get(f"{_ORIGIN}HEAD", ("", ""))[1]
    names = [target.removeprefix(_ORIGIN)] if target.startswith(_ORIGIN) else []
    if not names:
        names = [name for name in _USUAL_NAMES if _HEADS + name in refs or _ORIGIN + name in refs]
    if len(names) != 1:
        return None, []
    tips = [refs[ref][0] for ref in (_HEADS + names[0], _ORIGIN + names[0]) if ref in refs]
    return (names[0], tips) if tips else (None, [])


_REPOSITORIES: dict[str, _Repository] = {}
_REGISTER = threading.Lock()


def compare(root: str, hashes: Iterable[str]) -> Landing:
    """Which of these recorded hashes have not reached the main branch of the repository at
    `root`. Raises `git_commits.GitReadError` when Git cannot read it."""

    key = git_worktrees.canonical(root)
    with _REGISTER:
        repository = _REPOSITORIES.setdefault(key, _Repository(root))
    return repository.compare(frozenset(hashes))
