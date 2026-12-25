"""The files a registered script is made of, by their digests, and which of them changed.

A script outlives the session that registered it, so what runs later is held to what ran
then. Fixed with it (`fix`) are the program's own file; the first file the arguments name,
which is the script, with everything in its folder and the folders inside, since an
interpreter loads a script's neighbours; and each other file an argument names, by itself.
Where no argument names a file, the folder it runs in stands in for the script's: a module
named with `-m` is found there.

What this does not see is whatever the program finds in another way: installed packages,
modules of folders elsewhere, the programs it starts, the files it opens by paths of its own.
A folder named in an argument is not read either, for it is as a rule what the script looks
at. `__pycache__` and `.git` are passed over: a run reads no compiled file beside its script,
and neither holds a script's own text.

Nothing here opens a store or starts anything.
"""

from __future__ import annotations

import hashlib
import os
import shutil
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass

#: The most arguments, and the most characters in all of them.
MOST_ARGUMENTS = 32
ARGUMENTS_LIMIT = 2000
#: The most files, and bytes in them, one script may have beside its program.
MOST_FILES = 200
MOST_BYTES = 16 * 1024 * 1024
#: The most changed files one answer names.
MOST_NAMED = 5
#: What stands for the digest of a folder whose files are all fixed, and of an absent file.
_FOLDER, _ABSENT = "folder", "absent"
_SKIPPED = frozenset({"__pycache__", ".git"})


class UnfitError(ValueError):
    """The script cannot be registered as it was given; the message says what to do."""


@dataclass(frozen=True)
class Fixed:
    """A command as it will be run, its program by the absolute path, with the digest of each
    file fixed with it by that file's path; a folder's path ends with a separator."""

    argv: tuple[str, ...]
    cwd: str
    files: Mapping[str, str]


def fix(argv: Sequence[str], cwd: str) -> Fixed:
    """The command `argv`, run in `cwd`, with its files as the disk holds them now."""

    if not argv or not argv[0].strip():
        raise UnfitError("name the program and its script after --")
    if len(argv) > MOST_ARGUMENTS or sum(map(len, argv)) > ARGUMENTS_LIMIT:
        raise UnfitError(
            f"a command has at most {MOST_ARGUMENTS} arguments of {ARGUMENTS_LIMIT} characters"
            " in all: put the rest in the script"
        )
    folder = os.path.abspath(cwd)
    program = _program(argv[0], folder)
    named = list(dict.fromkeys(_named(argv[1:], folder)))
    beside = os.path.dirname(named[0]) if named else folder
    files = {program: _fixed(program), os.path.join(beside, ""): _FOLDER}
    size = 0
    for path in _tree(beside):
        size += _size(path)
        if len(files) > MOST_FILES or size > MOST_BYTES:
            raise UnfitError(
                f"{beside} holds over {MOST_FILES} files or {MOST_BYTES // 1024**2} MB, and a"
                " change of any of them stops the check: give the script and what it loads a"
                " folder of their own"
            )
        files[path] = _fixed(path)
    files |= {path: _fixed(path) for path in named}
    return Fixed((program, *argv[1:]), folder, files)


def changed(files: Mapping[str, str]) -> list[str]:
    """The files that are not what `fix` found, by path, at most `MOST_NAMED`: changed, gone,
    or new in the script's folder."""

    found = []
    for path, digest in files.items():
        if digest == _FOLDER:
            found += [one for one in _tree(path) if one not in files]
        elif _digest(path) != digest:
            found.append(path)
        if len(found) >= MOST_NAMED:
            break
    return found[:MOST_NAMED]


def _program(name: str, folder: str) -> str:
    """The program by its absolute path, so that no later PATH names another. A bare name is
    looked up on PATH alone: Windows would take one from the current folder first."""

    if os.path.dirname(name):
        found = shutil.which(os.path.normpath(os.path.join(folder, name)))
    else:
        places = os.environ.get("PATH", "").split(os.pathsep)
        found = next(
            (
                one
                for place in places
                if os.path.isabs(place) and (one := shutil.which(os.path.join(place, name)))
            ),
            None,
        )
    if found is None:
        raise UnfitError(f"there is no program {name}")
    return os.path.normpath(found)


def _named(arguments: Sequence[str], folder: str) -> Iterator[str]:
    """The files the arguments name, whole or after the first `=`."""

    for argument in arguments:
        for value in (argument, argument.partition("=")[2]):
            path = os.path.normpath(os.path.join(folder, value))
            if value and os.path.isfile(path):
                yield path
                break


def _tree(folder: str) -> Iterator[str]:
    """Every file in the folder and the folders inside; a link to a folder is not followed and
    stands as a file. A folder that is gone holds none."""

    left = [folder]
    while left:
        try:
            with os.scandir(left.pop()) as found:
                entries = sorted(found, key=lambda one: one.name)
        except FileNotFoundError, NotADirectoryError:
            continue
        for entry in entries:
            if entry.name in _SKIPPED:
                continue
            if entry.is_dir() and not _linked(entry.path):
                left.append(entry.path)
            else:
                yield os.path.normpath(entry.path)


def _linked(path: str) -> bool:
    return os.path.islink(path) or os.path.isjunction(path)


def _size(path: str) -> int:
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def _digest(path: str) -> str:
    """The digest of the content, or where a linked folder leads; an absent file has a word of
    its own, and any other failure is the caller's."""

    try:
        if os.path.isdir(path):
            return f"link to {os.readlink(path)}" if _linked(path) else _ABSENT
        with open(path, "rb") as source:
            return hashlib.file_digest(source, "sha256").hexdigest()
    except FileNotFoundError, NotADirectoryError:
        return _ABSENT


def _fixed(path: str) -> str:
    try:
        return _digest(path)
    except OSError as error:
        raise UnfitError(
            f"{path} cannot be read ({error.strerror}), so nobody could tell when it changes:"
            " name the program's own file, or move the file out of the script's folder"
        ) from error
