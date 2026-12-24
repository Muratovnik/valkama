"""Whether the main branch has a commit's work, judged by the lines the commit adds.

An integration that joins several works in one commit keeps neither the patch of any of them
nor its author and time. It keeps the lines. So a commit nothing else found (`landed`) has
landed when at least three quarters of the lines it adds (`_ENOUGH`) were added on the main
branch, to the same files, by commits newer than the one it stands on. A line there before
proves nothing. The lines a commit removes are not asked for: a text the integration never
brought was never there to remove. A trial that was replaced shares its files with what
replaced it and under half of its lines.

A file the repository marks as written by a program (`linguist-generated`) is no work of its
own: its lines are left out, and a commit of such files alone changes nothing.

The main branch is read once. What of a commit it was not seen to add is kept with the heads
it was read up to, and the next comparison reads only the commits after them.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Container, Mapping
from concurrent.futures import ThreadPoolExecutor
from typing import NamedTuple

from . import git_commits
from .landed_known import Kept

#: The share of a commit's lines that says the main branch has its work. Of the commits this
#: was measured on, those an integration carried had 75 % and more there, the replaced and
#: the abandoned ones under 60 %.
_ENOUGH = 0.75
#: The fewest characters a commit's lines hold together to be judged by: one short line is
#: written twice by chance.
_LEAST_TEXT = 30
#: How many ranges of the main branch are read at once.
_AT_ONCE = 4


class Lines(NamedTuple):
    """The lines a commit adds, and which of them the main branch was not seen to add."""

    #: Of each file the commit changes: how many lines, how many characters in them, and the
    #: digests of those not seen.
    files: dict[str, tuple[int, int, frozenset[str]]]
    #: The heads of the main branch its commits were read up to; none before the first read.
    through: tuple[str, ...] = ()

    def seen(self, there: Mapping[str, set[str]], through: tuple[str, ...]) -> Lines:
        """The same after the main branch's commits up to `through`, which add `there`."""

        return Lines(
            {
                name: (count, size, lacking - there.get(name, set()))
                for name, (count, size, lacking) in self.files.items()
            },
            through,
        )

    def arrived(self, generated: set[str]) -> bool:
        """Whether the main branch has enough of them, those of generated files aside."""

        own = [held for name, held in self.files.items() if name not in generated]
        count = sum(one for one, _, _ in own)
        lacking = sum(len(left) for _, _, left in own)
        enough = sum(size for _, size, _ in own) >= _LEAST_TEXT
        return enough and count - lacking >= _ENOUGH * count


def table() -> Kept[Lines]:
    """The lines of one repository's commits, empty."""

    return Kept("lines", _pack, _unpack)


def carried(
    root: str,
    lines: Kept[Lines],
    commits: Mapping[str, str | None],
    main: Container[str],
    tips: list[str],
) -> tuple[set[str], set[str]]:
    """The commits whose lines the main branch added since they left it, and those that change
    nothing but files a program writes.

    `commits` are given with the commit of the main branch each stands on, or None, and
    `lines` is what was read of them before, which this adds to.
    """

    unread = [commit for commit in commits if commit not in lines]
    if unread:
        read = git_commits.added_lines(root, unread)
        lines.learn({commit: Lines(_unseen(read[commit])) for commit in unread})
    if not commits:
        return set(), set()
    named = {name for commit in commits for name in lines[commit].files}
    generated = git_commits.generated(root, sorted(named))
    built = {commit for commit in commits if lines[commit].files.keys() <= generated}
    through = tuple(sorted(set(tips)))
    # By what of the main branch they were not compared with yet. A main branch that no
    # longer holds what was read is read again from where each commit stands.
    behind: dict[tuple[str, ...], list[str]] = {}
    for commit in commits:
        held = lines[commit]
        if commit in built or held.through == through:
            continue
        read_up_to = held.through if all(one in main for one in held.through) else ()
        if held.through and not read_up_to:
            fresh = git_commits.added_lines(root, [commit])[commit]
            lines.learn({commit: Lines(_unseen(fresh))})
        base = commits[commit]
        start = read_up_to or (() if base is None else (base,))
        behind.setdefault(start, []).append(commit)

    def compared(entry: tuple[tuple[str, ...], list[str]]) -> dict[str, Lines]:
        since, group = entry
        names = {name for commit in group for name in lines[commit].files} - generated
        there = {
            name: {_line(text) for text in added}
            for name, added in git_commits.lines_since(root, since, through, sorted(names)).items()
        }
        return {commit: lines[commit].seen(there, through) for commit in group}

    if behind:
        with ThreadPoolExecutor(min(_AT_ONCE, len(behind))) as readers:
            for found in readers.map(compared, behind.items()):
                lines.learn(found)
    return {commit for commit in commits if lines[commit].arrived(generated)}, built


def _line(text: str) -> str:
    """A line's digest: within one file, so a short one tells it from the others."""

    return hashlib.blake2b(text.encode("utf-8", "surrogateescape"), digest_size=8).hexdigest()


def _unseen(files: Mapping[str, set[str]]) -> dict[str, tuple[int, int, frozenset[str]]]:
    """A commit's added lines as `Lines.files` before any of the main branch is read."""

    return {
        name: (len(added), sum(map(len, added)), frozenset(map(_line, added)))
        for name, added in files.items()
    }


def _pack(lines: Lines) -> bytes:
    files = {name: [n, size, "".join(left)] for name, (n, size, left) in lines.files.items()}
    return json.dumps([list(lines.through), files]).encode("ascii")


def _unpack(value: bytes) -> Lines:
    through, files = json.loads(value)
    return Lines(
        {
            name: (n, size, frozenset(left[at : at + 16] for at in range(0, len(left), 16)))
            for name, (n, size, left) in files.items()
        },
        tuple(through),
    )
