"""The files a registered script is made of, by their digests, and which of them changed.

A script outlives the session that registered it, so what runs later is held to what ran
then. Fixed with it (`fix`) are the script and the code in its folder and the folders inside,
since an interpreter loads a script's neighbours. The script is the first file of code the
command names (`_script`); a module named with `-m` is looked for in the folder it runs in.
A command such as `gh pr checks` names none, and nothing is fixed with it.

What is data is never fixed, wherever it lies: a log the script follows, or the state it keeps
beside itself, changes because the script does its work. Code is told by its extension.

The program is held by its name (`_lasting`), not by its content. An interpreter is updated in
place, or into a folder named by its version, by whoever looks after the machine, and a wait of
weeks has to outlive that. A program that is itself a file of code, given by its path, is the
script. What the content of a program would show, somebody putting another in its place, takes
the rights of the account, and those can change anything here.

What this does not see is whatever the script finds in another way: installed packages, modules
of folders elsewhere, the programs it starts, the files it opens. `__pycache__` and `.git` are
passed over: a run reads no compiled file beside its script, and neither holds a script's text.

Nothing here opens a store or starts anything.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass

#: The most arguments, and the most characters in all of them.
MOST_ARGUMENTS = 32
ARGUMENTS_LIMIT = 2000
#: The most files of code, and bytes in them, one script may have.
MOST_FILES = 200
MOST_BYTES = 16 * 1024 * 1024
#: The most changed files one answer names.
MOST_NAMED = 5
#: What stands for the digest of a folder whose files are all fixed, and of an absent file.
_FOLDER, _ABSENT = "folder", "absent"
_SKIPPED = frozenset({"__pycache__", ".git"})
#: The extensions of what a program runs or loads; any other file is data.
_CODE = frozenset(
    [
        ".py",
        ".pyw",
        ".pyd",
        ".js",
        ".mjs",
        ".cjs",
        ".jsx",
        ".ts",
        ".mts",
        ".cts",
        ".tsx",
        ".ps1",
        ".psm1",
        ".psd1",
        ".sh",
        ".bash",
        ".zsh",
        ".bat",
        ".cmd",
        ".vbs",
        ".wsf",
        ".rb",
        ".pl",
        ".pm",
        ".php",
        ".lua",
        ".r",
        ".jar",
        ".java",
        ".go",
        ".rs",
        ".cs",
        ".csx",
        ".fsx",
        ".kts",
        ".groovy",
        ".sql",
        ".jq",
        ".awk",
        ".dll",
        ".so",
        ".dylib",
        ".exe",
    ]
)
#: Programs that run the file they are given, whatever it is called.
_INTERPRETER = re.compile(
    r"(python[\d.]*w?|py|pypy[\d.]*|node|deno|bun|bash|zsh|dash|sh|pwsh|powershell|ruby|perl|php|lua"
    r"|rscript|[cw]script|cmd)(\.exe)?",
    re.IGNORECASE,
)
#: Their options that are followed by the code itself, so that a file named later is data.
_INLINE = re.compile(r"-[a-z]*c|/c|-e|--eval|-p|--print|-command|-encodedcommand", re.IGNORECASE)
#: Programs that only read the files they are given.
_READERS = re.compile(
    r"(git|gh|e?grep|rg|findstr|find|diff|cmp|fc|test|cat|type|tail|head|stat|curl)(\.exe)?",
    re.IGNORECASE,
)
#: The folder of one version of a program from Microsoft Store, which its next update removes.
_OF_ONE_VERSION = re.compile(r"[\\/]WindowsApps[\\/][^\\/]+_\d[\d.]*_[^\\/]*[\\/]", re.IGNORECASE)


class UnfitError(ValueError):
    """The script cannot be registered as it was given; the message says what to do."""


@dataclass(frozen=True)
class Fixed:
    """A command as it is kept, its program by a name that lasts, with the digest of each file
    fixed with it by that file's path; a folder's path ends with a separator."""

    argv: tuple[str, ...]
    cwd: str
    files: Mapping[str, str]

    def named(self) -> list[str]:
        """The files fixed with it, by path."""

        return [path for path, digest in self.files.items() if digest != _FOLDER]


def fix(argv: Sequence[str], cwd: str, path: str | None = None) -> Fixed:
    """The command `argv`, run in `cwd`, with its files as the disk holds them now. `path` is
    the PATH it will be run with, where that is not this process's own."""

    if not argv or not argv[0].strip():
        raise UnfitError("name the program and its script after --")
    if len(argv) > MOST_ARGUMENTS or sum(map(len, argv)) > ARGUMENTS_LIMIT:
        raise UnfitError(
            f"a command has at most {MOST_ARGUMENTS} arguments of {ARGUMENTS_LIMIT} characters"
            " in all: put the rest in the script"
        )
    folder = os.path.abspath(cwd)
    program = _program(argv[0], folder)
    kept = (_lasting(argv[0], program, path), *argv[1:])
    script, beside = _script(argv, program, folder)
    if beside is None:
        return Fixed(kept, folder, {})
    files = {os.path.join(beside, ""): _FOLDER}
    if script is not None:
        files[script] = _fixed(script)
    size = 0
    for found in _tree(beside):
        size += _size(found)
        if len(files) > MOST_FILES or size > MOST_BYTES:
            raise UnfitError(
                f"{beside} holds over {MOST_FILES} files of code or {MOST_BYTES // 1024**2} MB of"
                " it, and a change of any stops the check: give the script and what it loads a"
                " folder of their own"
            )
        files[found] = _fixed(found)
    return Fixed(kept, folder, files)


def started(argv: Sequence[str], path: str | None = None) -> list[str]:
    """A kept command as it is started, its program by the absolute path it has now."""

    name = argv[0]
    return [name if os.path.isabs(name) else _program(name, "", path), *argv[1:]]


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


def _program(name: str, folder: str, path: str | None = None) -> str:
    """The program by its absolute path. A bare name is looked up on PATH alone: Windows would
    take one from the current folder first."""

    if os.path.dirname(name):
        found = shutil.which(os.path.normpath(os.path.join(folder, name)))
    else:
        found = _on(os.environ.get("PATH", "") if path is None else path, name)
    if found is None:
        raise UnfitError(f"there is no program {name}")
    return os.path.normpath(found)


def _on(path: str, name: str) -> str | None:
    places = [place for place in path.split(os.pathsep) if os.path.isabs(place)]
    return next((one for place in places if (one := shutil.which(os.path.join(place, name)))), None)


def _lasting(name: str, program: str, path: str | None) -> str:
    """What the program is kept by: the bare name it was given, where a later run finds the
    same one by it, else its path, such as that of a project's own environment. The folder of
    one version goes with the next, so what stands there is kept by its name or not at all."""

    of_one_version = _OF_ONE_VERSION.search(program) is not None
    if os.path.dirname(name) and not of_one_version:
        return program
    bare = os.path.basename(name)
    later = _on(os.environ.get("PATH", "") if path is None else path, bare)
    if later is not None and (of_one_version or _same(later, program)):
        return bare
    if of_one_version:
        raise UnfitError(
            f"{program} is the folder of one version, which goes with its next update, and the"
            f" PATH of your account has no {bare}: turn its app execution alias on in Windows"
            " settings, or name another program"
        )
    return program


def _same(one: str, other: str) -> bool:
    return os.path.normcase(os.path.normpath(one)) == os.path.normcase(other)


def _is(kind: re.Pattern[str], program: str) -> bool:
    return kind.fullmatch(os.path.basename(program)) is not None


def _code(path: str) -> bool:
    return os.path.splitext(path)[1].lower() in _CODE


def _script(argv: Sequence[str], program: str, folder: str) -> tuple[str | None, str | None]:
    """The file of code the command runs, and the folder whose code goes with it; None for
    each it does not name. The options of an interpreter end where the script is named: what
    follows is the script's own."""

    if os.path.dirname(argv[0]) and _code(program) and not program.lower().endswith(".exe"):
        return program, os.path.dirname(program)
    if _is(_READERS, program):
        return None, None
    interpreted = _is(_INTERPRETER, program)
    first = None
    for at, argument in enumerate(argv[1:], 1):
        path = os.path.normpath(os.path.join(folder, argument)) if argument else ""
        if os.path.isfile(path):
            if _code(path):
                return path, os.path.dirname(path)
            first = first or path
        elif interpreted and first is None and argument == "-m":
            return None, folder
        elif interpreted and first is None and _INLINE.fullmatch(argument):
            # The next argument is the code, or a file run by its name alone.
            given = os.path.normpath(os.path.join(folder, *argv[at + 1 : at + 2]))
            named = os.path.isfile(given) and _code(given)
            return (given, os.path.dirname(given)) if named else (None, None)
    return (first, os.path.dirname(first)) if interpreted and first else (None, None)


def _tree(folder: str) -> Iterator[str]:
    """Every file of code in the folder and the folders inside; a link to a folder is not
    followed and stands as a file. A folder that is gone holds none."""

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
            elif _code(entry.name) or entry.is_dir():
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
            " move it out of the script's folder"
        ) from error
