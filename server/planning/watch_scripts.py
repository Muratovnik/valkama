"""The scripts watches wait on: their exact text, the owner's word on it and how each ran.

A script outlives the session that set it and runs with the owner's rights, with no prompt
of the client in between. So nothing here runs one: `server.watch_runner`, a process of
its own, does, and only a text this module says is approved (`approved`).

- **The text** (`Text`) is the arguments, the first as the program's own absolute path, the
  digest of the program's file, the folder it runs in, and the content of every file in that
  folder and beside each file an argument names: an interpreter loads the neighbours of a
  script, and the folder a program runs in offers it modules, settings and programs. Its hash
  is what the owner approves. `fix` reads it from the disk, when the watch is set and again
  before and after every run, and refuses what the owner could not read whole in the question.
- **What runs.** An interpreter it knows (`_INTERPRETERS`) is given a file of the project
  first, never code or a module's name in an argument; a program known to start others or to
  read a project's settings (`_LAUNCHERS`) is refused. Neither list can be whole, so about a
  program on neither the question says that nobody can tell which files it runs, and about an
  interpreter that it is known by its file's name alone.
- **The word.** The server writes the question from the text (`ask`), with every character
  that does not print, reorders the line or hides in it shown by its code (`visible`). It is
  recognized by the row that names it, never by anything a caller can write in a question of
  its own (`asked_by`). An approval counts only with the call that gave it, and only when
  that call came from the interface (`approved`): the row's state alone runs nothing. The
  files are shown from the text itself, never from the disk, and the answer is checked
  against the disk once more, so the files the owner read are the ones approved.
- **The runs.** One row per watch says how often its script runs, when next and how it last
  went; one text starts at most once in `EVERY[0]` minutes, however many watches wait on it; `watch_runner` says when the runner last passed (`runner`).

It sits below the service, as `watches` does, and imports neither.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import sys
import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from .. import utc
from ..canonical_json import canonical_json
from ..projects.project_registry import holds
from . import calls, composed, deferral, leases, model, questions, request_model

TAG = "[watch]"
#: Who asks about a script and reports its runs, and the tool those calls are recorded under.
AUTHOR = leases.EXPIRY_AUTHOR
TOOL = "watch-script"
#: What a script watch takes beside the fields every watch takes.
FIELDS = frozenset({"argv", "cwd", "every_minutes", "timeout_seconds"})
#: The most arguments, and the most characters in one and in all of them.
MOST_ARGUMENTS = 32
ARGUMENT_LIMIT = 1000
ARGUMENTS_LIMIT = 2000
FOLDER_LIMIT = 500
#: The most files, and bytes in them, read for one text: the question shows each whole.
MOST_FILES = 40
MOST_BYTES = 32_768
#: How often a script runs, in minutes, and how long one run may take, in seconds.
EVERY = (5, 1440, 10)
TIMEOUT = (1, 120, 60)
#: How much of a run's output is kept, in characters: its end.
OUTPUT_LIMIT = 4096
#: The fewest signs of a hash that name an approved script, as its toast gives them.
HASH_START = 12
#: Errors in a row that end the watch.
MOST_ERRORS = 3
#: How long the runner may be silent, with a script to run, before it reads as stopped.
STALE = timedelta(minutes=5)
#: The longest question asked: a text that does not fit is refused, never cut.
QUESTION_LIMIT = 7500
APPROVE, REFUSE = "approve", "refuse"
ANSWER_FIELD = request_model.REVIEW_ANSWER
#: In both languages of the interface: it words the answers of a question with a purpose
#: alone, and shows any other as written.
_QUESTION_FIELDS = (
    {
        "id": ANSWER_FIELD,
        "label": "Answer",
        "type": "choice",
        "required": True,
        "options": [
            {"id": APPROVE, "label": "Approve / Одобрить"},
            {"id": REFUSE, "label": "Refuse / Отказать"},
        ],
    },
)
#: Programs whose arguments Windows reads by the rules of `cmd`, not as a list.
_SHELL_SUFFIXES = (".bat", ".cmd")
_SHELLS = ("cmd", "cmd.exe")
#: Programs that run the file named first, by their names without a version.
_POWERSHELLS = frozenset({"pwsh", "powershell"})
_PYTHONS = frozenset({"python", "pythonw", "pypy"})
#: Interpreters that take an argument as it was given. The others may have been built with
#: Cygwin or MinGW, whose start-up expands these characters against the files of the disk.
_LITERAL = _POWERSHELLS | _PYTHONS | {"node", "nodejs"}
_EXPANDED = frozenset("*?[]{}\"'~")
_INTERPRETERS = (
    _POWERSHELLS
    | _PYTHONS
    | frozenset(
        [
            "bash",
            "dash",
            "fish",
            "julia",
            "ksh",
            "lua",
            "luajit",
            "node",
            "nodejs",
            "perl",
            "php",
            "rscript",
            "ruby",
            "rubyw",
            "sh",
            "tclsh",
            "zsh",
        ]
    )
)
#: Programs that start others by what a project's or a folder's settings say, or by a name.
#: `bun` and `deno` take settings from the folders above the script, `py` picks the Python.
_LAUNCHERS = frozenset(
    [
        "ant",
        "bazel",
        "bun",
        "bundle",
        "bundler",
        "bunx",
        "busybox",
        "cargo",
        "cmake",
        "composer",
        "conda",
        "conhost",
        "corepack",
        "cscript",
        "ctest",
        "deno",
        "docker",
        "doas",
        "dotnet",
        "env",
        "forfiles",
        "gem",
        "git",
        "gmake",
        "go",
        "gradle",
        "gradlew",
        "grunt",
        "gulp",
        "hatch",
        "hg",
        "just",
        "make",
        "mamba",
        "mingw32-make",
        "mshta",
        "msbuild",
        "mvn",
        "nice",
        "ninja",
        "nmake",
        "nohup",
        "nox",
        "npm",
        "npx",
        "pdm",
        "pip",
        "pipx",
        "pnpm",
        "pnpx",
        "podman",
        "poetry",
        "py",
        "pymanager",
        "pytest",
        "pyw",
        "rake",
        "regsvr32",
        "rundll32",
        "rustup",
        "start",
        "sudo",
        "task",
        "timeout",
        "tox",
        "tsx",
        "uv",
        "uvw",
        "uvx",
        "wscript",
        "wsl",
        "xargs",
        "yarn",
        "yarnpkg",
    ]
)
#: What may stand before a path inside an argument.
_BETWEEN = frozenset(" \t=@:,;\"'()|&<>")
_COMPILED = (".pyc", ".pyo")
#: Interpreters that read a file in the encoding of the system, and the files such programs run,
#: whichever program is named: a script of any language can hand them to one. Windows PowerShell
#: does it too, unless the file begins with a byte order mark.
_SYSTEM_READ = frozenset({"rscript", "tclsh"})
_SYSTEM_READ_FILES = (".r", ".tcl", ".bat", ".cmd", ".vbs")
_POWERSHELL_FILES = (".ps1", ".psm1", ".psd1")
#: The encoding a comment of the first two lines declares: Python and Ruby read the rest of
#: the file in it, and in UTF-7 or `raw_unicode_escape` the end of a comment can hide in one.
_DECLARING = re.compile(r"[ \t\f\ufeff]*#")
_DECLARED = re.compile(r"coding\s*[:=]\s*[\"']?([-\w.]+)", re.IGNORECASE)
_READ_AS_SHOWN = re.compile(r"utf[-_]?8|utf[-_]8[-_].*|(?:us-)?ascii", re.IGNORECASE)
#: Ruby looks for the first line `#!` that names it, however far down, and reads the encoding
#: from the line after it, or from the switch `-K` in it; it ends a line at a line feed alone.
_RUBIES = frozenset({"ruby", "rubyw"})
_RUBY_FILES = (".rb", ".rbw")
_RUBY_LINE = re.compile(r"^\ufeff?#!.*?ruby(.*)\n?(.*)", re.MULTILINE)
_RUBY_SWITCH = re.compile(r"\s-\w*K(?![Uu])")
#: Characters that take room and show nothing, though Unicode counts them as printable.
_BLANK = frozenset("\u115f\u1160\u2800\u3164\uffa0")
#: The quotes of typography, which PowerShell reads as `"` and `'`: one that looks like a part
#: of a string ends it.
_POWERSHELL_QUOTES = str.maketrans(
    {one: f"\u27e8U+{ord(one):04X}\u27e9" for one in "\u201c\u201d\u201e\u2018\u2019\u201a\u201b"}
)
#: The columns a line of the question takes before it goes on in the next one, and between
#: the stops of a tab, as a browser sets them.
_LINE, _TAB = 88, 8


def _refused(message: str) -> model.PlanningError:
    return model.PlanningError(f"{TAG} {message}")


# -- the text -----------------------------------------------------------------------------


@dataclass(frozen=True)
class Text:
    """What the owner approves: the arguments, the folder and the files fixed with them,
    each by its path from the folder and its content; `program` is the digest of the file
    the first argument names."""

    argv: tuple[str, ...]
    cwd: str
    program: str = ""
    files: tuple[tuple[str, str], ...] = ()

    def json(self) -> str:
        return canonical_json(
            {
                "argv": list(self.argv),
                "cwd": self.cwd,
                "program": self.program,
                "files": [list(one) for one in self.files],
            }
        )

    @property
    def known(self) -> bool:
        """Whether the program is one whose first file is all it is told to run."""

        return _name(self.argv[0]) in _INTERPRETERS

    @property
    def hash(self) -> str:
        return hashlib.sha256(self.json().encode("utf-8", "surrogatepass")).hexdigest()

    @classmethod
    def of_json(cls, stored: str) -> Text:
        found = json.loads(stored)
        return cls(
            tuple(str(one) for one in found["argv"]),
            str(found["cwd"]),
            str(found["program"]),
            tuple((str(path), str(content)) for path, content in found["files"]),
        )


@dataclass(frozen=True)
class Script:
    """A script as a watch waits on it: its text, and how often and how long it runs."""

    text: Text
    every_minutes: int
    timeout_seconds: int


def parse(entry: Mapping[str, object]) -> tuple[list[str], str, int, int]:
    """The fields of a script watch, each within its limits; nothing is read from the disk."""

    given = entry.get("argv")
    if (
        not isinstance(given, list)
        or not 1 <= len(given) <= MOST_ARGUMENTS
        or not all(isinstance(one, str) for one in given)
    ):
        raise _refused(
            f"argv is a list of 1 to {MOST_ARGUMENTS} texts: the program, then each argument"
        )
    argv = [str(one) for one in given]
    if not argv[0].strip():
        raise _refused("argv names no program")
    if any("\x00" in one or len(one) > ARGUMENT_LIMIT for one in argv) or (
        sum(map(len, argv)) > ARGUMENTS_LIMIT
    ):
        raise _refused(
            f"an argument is at most {ARGUMENT_LIMIT} characters and all of them"
            f" {ARGUMENTS_LIMIT}: put the script in a file of the project"
        )
    cwd = model.text_field(entry.get("cwd"), "watch.cwd", limit=FOLDER_LIMIT)
    return (
        argv,
        cwd,
        _within(entry, "every_minutes", EVERY),
        _within(entry, "timeout_seconds", TIMEOUT),
    )


def _within(entry: Mapping[str, object], name: str, limits: tuple[int, int, int]) -> int:
    least, most, default = limits
    value = entry.get(name, default)
    if isinstance(value, bool) or not isinstance(value, int) or not least <= value <= most:
        raise _refused(f"{name} is a whole number from {least} to {most}")
    return value


def fix(argv: Sequence[str], cwd: str, roots: Iterable[str]) -> Text:
    """The text as the disk holds it now, or a refusal of what cannot be fixed.

    `roots` are the projects of the watch's item. Read again before a run, on the text
    approved: a folder replaced by a link, a project taken out of the registry or a
    changed file then gives a refusal or another hash, and the script does not run.
    """

    folder = _real(cwd, "cwd")
    if not os.path.isdir(folder):
        raise _refused("cwd is not a folder")
    places = [os.path.realpath(root) for root in roots]
    root = next((found for found in places if holds(found, folder)), None)
    if root is None:
        raise _refused("cwd lies in no registered project this item changes")
    program = _program(argv[0], folder, places)
    kind = _name(program)
    given = list(argv[1:])
    named = []
    if kind in _INTERPRETERS:
        at = _script_at(kind, given)
        script = _script(given[at] if at < len(given) else "", folder, root)
        given[at] = script
        named.append(script)
        if kind not in _LITERAL:
            _refuse_expanded(given)
    named += [
        found
        for argument in given
        for value in _candidates(argument)
        if (found := _named(value, folder, root)) is not None
    ]
    with open(program, "rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    files = _files(named, folder, kind)
    return Text((program, *given), folder, digest, files)


def _name(program: str) -> str:
    """A program's name with no version or suffix: `python` for `python3.15t.exe`."""

    name = os.path.basename(program).lower().removesuffix(".exe").removesuffix("_d")
    return re.sub(r"[-_.]?\d[\d.]*[a-z]?(?:-(?:32|64))?$", "", name) or name


def _script_at(kind: str, given: Sequence[str]) -> int:
    """Where among the arguments the interpreter's script stands: first, except that a
    PowerShell reads its own profile and takes a bare name as a command."""

    if kind not in _POWERSHELLS:
        return 0
    if [one.lower() for one in given[:2]] == ["-noprofile", "-file"]:
        return 2
    raise _refused(
        "an interpreter is given a file of the project first: a PowerShell as"
        " -NoProfile -File script.ps1"
    )


def _script(value: str, folder: str, root: str) -> str:
    """The script of an interpreter by its absolute path, which no interpreter can take for
    an option, code or the name of a module."""

    found = None if value.startswith("-") else _named(value, folder, root)
    if found is None or not os.path.isfile(found):
        raise _refused(
            "an interpreter is given a file of the project first, by its whole name: no option"
            " and no code before it, so -m and -c are refused"
        )
    return found


def _refuse_expanded(given: Iterable[str]) -> None:
    for argument in given:
        if not _EXPANDED.isdisjoint(argument):
            raise _refused(
                f"the argument {visible(argument)} holds a character of"
                f" {' '.join(sorted(_EXPANDED))}, which this interpreter may expand to other"
                " files: keep the script and its arguments free of them"
            )


def _candidates(argument: str) -> Iterable[str]:
    """What of an argument may be a path: the whole, what stands after a joined short option
    and after each `_BETWEEN`, each to the argument's end and to the next of them. The colon
    of a drive and of a web address divides nothing."""

    starts = [0, 2] if argument.startswith("-") else [0]
    ends = []
    last = 0
    for at, one in enumerate(argument):
        if one not in _BETWEEN:
            continue
        rest = argument[at + 1 :]
        if one == ":":
            scheme = argument[last:at]
            drive = len(scheme) == 1 and scheme.isalpha() and rest.startswith(("/", "\\"))
            web = rest.startswith("//") and len(scheme) > 1 and scheme.lower() != "file"
            if drive or web:
                continue
        ends.append(at)
        starts.append(at + 1)
        last = at + 1
    return {
        value
        for start in starts
        for value in (
            argument[start:],
            argument[start : next((end for end in ends if end >= start), len(argument))],
        )
        if value
    }


def _real(path: str, what: str) -> str:
    """The absolute path, refused when a link, a junction or a short name stands in it."""

    if path.startswith(("\\\\", "//")):
        raise _refused(f"{what} is a network or device path")
    if not os.path.isabs(path):
        raise _refused(f"{what} is an absolute path")
    written = os.path.normpath(path)
    _refuse_stream(written, what)
    try:
        real = os.path.realpath(written, strict=True)
    except OSError as error:
        raise _refused(f"{what} cannot be read: {visible(path)}") from error
    if os.path.normcase(real) != os.path.normcase(written):
        raise _refused(f"{what} goes through a link: name {visible(real)} itself")
    return real


def _refuse_stream(path: str, what: str) -> None:
    """Refuse `file:name`, a stream NTFS keeps inside a file, whether it is there yet or not,
    and a stream there is inside a folder: no list of a folder shows one, so nothing would fix
    it. The colon of a drive, of an address or of `::1` names none."""

    drive, rest = os.path.splitdrive(path)
    file, colon, _stream = rest.partition(":")
    if sys.platform != "win32" or not colon:
        return
    if os.path.isfile(drive + file) or os.path.lexists(path):
        raise _refused(f"{what} names a stream inside a file")


def _program(name: str, folder: str, projects: Iterable[str]) -> str:
    """The program by its absolute path, so a later PATH cannot name another.

    A bare name is looked up on PATH alone: Windows would take one from the current
    folder first. Links and short names are followed to the program's own file, so the
    approval names the file that runs, and one in the project is refused: no owner can read it.
    """

    if name.startswith(("\\\\", "//")):
        raise _refused("the program is on a network or device path")
    if os.path.dirname(name):
        found = shutil.which(os.path.normpath(os.path.join(folder, name)))
    else:
        found = next(
            (
                one
                for place in os.environ.get("PATH", "").split(os.pathsep)
                if os.path.isabs(place) and (one := shutil.which(os.path.join(place, name)))
            ),
            None,
        )
    if found is None or not os.path.isfile(found):
        raise _refused(f"there is no program {visible(name)}")
    found = os.path.normpath(found)
    _refuse_stream(found, "the program")
    base = os.path.basename(found).lower()
    if base in _SHELLS or base.endswith(_SHELL_SUFFIXES):
        raise _refused(
            f"{visible(base)} runs through the Windows shell, which reads the arguments by"
            " rules of its own: name the program itself"
        )
    try:
        real = os.path.realpath(found, strict=True)
    except OSError as error:
        raise _refused(f"the program cannot be read: {visible(found)}") from error
    if real.startswith(("\\\\", "//")):
        raise _refused("the program is on a network or device path")
    if {_name(found), _name(real)} & _LAUNCHERS:
        raise _refused(
            f"{visible(base)} starts other programs or reads settings of the project, which no"
            " approval fixes: name an interpreter, and the script as its first argument"
        )
    homes = {os.path.dirname(one) for one in (found, real)}
    if any(
        os.path.exists(os.path.join(one, "pyvenv.cfg"))
        for home in homes
        for one in (home, os.path.dirname(home))
    ):
        raise _refused(
            "the program belongs to a virtual environment, whose packages no approval fixes:"
            " name the interpreter it was made from"
        )
    if any(holds(project, real) for project in projects):
        raise _refused(
            "the program lies in the project, where nobody can read what it does: name an"
            " interpreter, and the script as its first argument"
        )
    return real


def _named(value: str, folder: str, root: str) -> str | None:
    """The file or folder a value names from `folder`; None when it names none, a refusal
    when it stands outside the project."""

    if not value.strip("/\\"):
        # A slash alone, as in `--sep=/`, is a sign: a program loads nothing by the root itself.
        return None
    if value.startswith(("\\\\", "//")):
        raise _refused(f"the argument {visible(value)} is a network or device path")
    path = os.path.normpath(os.path.join(folder, value))
    _refuse_stream(path, f"the argument {visible(value)}")
    if not os.path.lexists(path):
        return None
    found = _real(path, f"the argument {visible(value)}")
    if not holds(root, found):
        raise _refused(
            f"the argument {visible(value)} names a file outside the project, which no"
            " approval can fix: keep it in the project"
        )
    return found


def _files(named: Iterable[str], folder: str, kind: str) -> tuple[tuple[str, str], ...]:
    """The content of every file the program `kind` may load: all in the folder it runs in, in the
    folder of each file named and in each folder named, in the order of their paths. No file
    there is passed over, a `__pycache__` included: Python imports from it as from any folder."""

    found: dict[str, str] = {}
    size = 0
    folders = {folder, *(one if os.path.isdir(one) else os.path.dirname(one) for one in named)}
    for path in _walk(folders):
        name = os.path.relpath(path, folder).replace(os.sep, "/")
        with open(path, "rb") as source:
            content = source.read(MOST_BYTES - size + 1)
        size += len(content)
        if size > MOST_BYTES or len(found) >= MOST_FILES:
            raise _refused(
                "the approval fixes the whole folder the script runs in and each one a named"
                f" file stands in, at most {MOST_FILES} files and {MOST_BYTES // 1024} KB,"
                " which the owner is to read in the question: give the script and what it loads"
                " a folder of their own, and run it there"
            )
        if name.lower().endswith(_COMPILED):
            raise _refused(
                f"{visible(name)} is compiled code, which nobody can read: remove it, and start"
                " Python with -B when you try the script, so it writes none there"
            )
        try:
            found[name] = content.decode("utf-8")
        except UnicodeDecodeError as error:
            raise _refused(_unreadable(name)) from error
        if "\x00" in found[name]:
            raise _refused(_unreadable(name))
        if _read_otherwise(kind, name, found[name]):
            raise _refused(
                f"{visible(name)} would run as another text than the owner reads, for its"
                " program does not read it as UTF-8: declare no other encoding, save a file of"
                " PowerShell with a byte order mark or in ASCII alone, and one of Tcl, R, cmd or"
                " VBScript in ASCII alone"
            )
    return tuple(sorted(found.items()))


def _read_otherwise(kind: str, name: str, content: str) -> bool:
    """Whether a program reads a file in another encoding than the UTF-8 the owner is shown: the
    program `kind`, or the one a file of this name is for, which the script may start. What a
    file declares counts for any program: it may be a Python under another name."""

    suffixed = name.lower()
    if not content.isascii() and (
        kind in _SYSTEM_READ
        or suffixed.endswith(_SYSTEM_READ_FILES)
        or (
            (kind == "powershell" or suffixed.endswith(_POWERSHELL_FILES))
            and not content.startswith("\ufeff")
        )
    ):
        return True
    declaring = [
        line for line in re.split(r"\r\n?|\n", content, maxsplit=2)[:2] if _DECLARING.match(line)
    ]
    if kind in _RUBIES or suffixed.endswith(_RUBY_FILES):
        named = _RUBY_LINE.findall(content)
        if any(_RUBY_SWITCH.search(switches) for switches, _next in named):
            return True
        declaring += content.split("\n", 2)[:2]
        declaring += [following for _switches, following in named]
    return any(
        not _READ_AS_SHOWN.fullmatch(declared)
        for line in declaring
        for declared in _DECLARED.findall(line)
    )


def _unreadable(name: str) -> str:
    return (
        f"{visible(name)} is no UTF-8 text, so the owner cannot read it: move it out of the"
        " folder or save it as UTF-8"
    )


def _walk(folders: set[str]) -> Iterable[str]:
    left = sorted(folders)
    seen: set[str] = set()
    while left:
        folder = left.pop()
        if folder in seen:
            continue
        seen.add(folder)
        with os.scandir(folder) as entries:
            for entry in entries:
                if entry.is_symlink() or entry.is_junction():
                    raise _refused(
                        f"{visible(entry.name)} beside the script is a link: what it leads to"
                        " cannot be fixed"
                    )
                if entry.is_dir(follow_symlinks=False):
                    left.append(entry.path)
                elif stat.S_ISREG(entry.stat(follow_symlinks=False).st_mode):
                    yield entry.path
                else:
                    raise _refused(f"{visible(entry.name)} beside the script is no plain file")


# -- the question ---------------------------------------------------------------------------


def visible(text: str, *, lines: bool = False) -> str:
    """`text` with everything a reader would miss or misread shown by its code: what does
    not print, reorders the line, as a letter written from right to left does, joins the
    character before it, takes no room, or is a space at an end or after another, or a letter
    that stands in a Latin word and is not Latin. `lines` keeps line ends, tabs, spaces and
    every letter written from left to right, for the content of a file and a script's output."""

    shown = []
    foreign = frozenset[int]() if lines else _foreign(text)
    for at, one in enumerate(text):
        plain = (
            at not in foreign
            and one.isprintable()
            and one not in _BLANK
            and one != "\u27e8"
            and unicodedata.category(one) not in ("Mn", "Me")
            and unicodedata.bidirectional(one) not in ("R", "AL", "AN")
            and (one != " " or lines or (0 < at < len(text) - 1 and text[at - 1] != " "))
        ) or (lines and one in "\n\t")
        shown.append(one if plain else f"\u27e8U+{ord(one):04X}\u27e9")
    return "".join(shown)


def _foreign(text: str) -> frozenset[int]:
    """Where a word mixes alphabets, its letters that are not Latin: a Cyrillic letter in the
    name of a program or a file looks like the Latin one it stands for."""

    found: set[int] = set()
    for word in re.finditer(r"[^\W\d_]+", text):
        others = {
            word.start() + at
            for at, one in enumerate(word.group())
            if not unicodedata.name(one, "").startswith("LATIN ")
        }
        if len(others) < len(word.group()):
            found |= others
    return frozenset(found)


#: Before the rest of a line cut to the window's width. `visible` writes its first sign by its
#: code, so no text shown can pass a line of its own for the rest of the one above it.
_ONWARD = "\u27e8...\u27e9 "


def _lines(label: str, value: str) -> list[str]:
    """A value under its label, cut into lines none of which runs past the window's edge."""

    return [f"{label:<9}{line}" if at == 0 else line for at, line in enumerate(_cut(value))]


def _cut(value: str) -> list[str]:
    """`value` in parts of `_LINE` columns, each after the first behind `_ONWARD`."""

    parts = []
    start = column = before = 0
    for at, one in enumerate(value):
        if column + _columns(one, column) > before + _LINE:
            parts.append(value[start:at])
            start, column = at, (before := len(_ONWARD))
        column += _columns(one, column)
    parts.append(value[start:])
    return [parts[0], *(f"{_ONWARD}{part}" for part in parts[1:])]


def _columns(one: str, column: int) -> int:
    """How many columns a character takes at `column` of a block of code: a tab goes to the
    next stop, and a character of East Asian width takes two."""

    if one == "\t":
        return _TAB - column % _TAB
    return 2 if unicodedata.east_asian_width(one) in ("W", "F") else 1


def shown(text: Text) -> str:
    """The whole text as the question shows it: a block no argument can close, one argument
    to a line, then the digest of the program, the folder and each file fixed."""

    said = []
    for at, argument in enumerate(text.argv):
        said += _lines(f"argv[{at}]", visible(argument) or "\u27e8empty\u27e9")
    said += _lines("program", f"sha256 {text.program[:16]}")
    said += _lines("cwd", visible(text.cwd))
    for path, _content in text.files:
        said += _lines("file", visible(path))
    body = "\n".join(said)
    fence = "```"
    while fence in body:
        fence += "`"
    return f"{fence}text\n{body}\n{fence}"


def contents(text: Text) -> str:
    """The content of every file fixed, each whole in a block under its path, from the text
    and never from the disk, which may hold something else by the time the owner reads."""

    said = []
    powershell = _name(text.argv[0]) in _POWERSHELLS
    for path, content in text.files:
        written = visible(content.replace("\r\n", "\n"), lines=True)
        if powershell or path.lower().endswith(_POWERSHELL_FILES):
            written = written.translate(_POWERSHELL_QUOTES)
        body = "\n".join(part for line in written.split("\n") for part in _cut(line))
        fence = "```"
        while fence in body:
            fence += "`"
        said.append(f"`{visible(path).replace('`', "'")}`\n\n{fence}text\n{body}\n{fence}")
    return "\n\n".join(said)


def command(text: Text) -> str:
    """The arguments in a line, for a card; the question alone shows them whole."""

    program = os.path.basename(text.argv[0])
    line = " ".join(visible(one) for one in (program, *text.argv[1:])).replace("`", "'")
    return line if len(line) <= 160 else line[:159] + "\u2026"


def _question(
    conn: sqlite3.Connection, watch: sqlite3.Row, text: Text, before: str
) -> composed.Text:
    reference = deferral.reference(conn, str(watch["work_item_id"]))
    run = conn.execute(
        "SELECT every_minutes, timeout_seconds FROM watch_script_runs WHERE watch_id = ?",
        (str(watch["watch_id"]),),
    ).fetchone()
    block = shown(text)
    until = str(watch["expires_at"])
    again = {
        "refused": " You refused this same text before.",
        "revoked": " You took back your approval of this same text before.",
    }.get(before, "")
    held = contents(text)
    fixed = (
        "The approval fixes the program's own file, the arguments and the content of the"
        f" {len(text.files)} file(s) below: all in the folder it runs in and beside each file"
        " named."
        if held
        else "The approval fixes the program's own file and the arguments; the folder it runs in"
        " is empty."
    )
    knows = (
        " Valkama knows this program by the name of its file alone: see by its path in argv[0]"
        " that it is the one you installed."
        if text.known
        else " Valkama does not know this program and cannot tell which files it runs: approve"
        " it only if you do."
    )
    said = composed.question(
        "script_asked",
        f"An agent asks to run a script for a watch on {reference}: with your rights, now every"
        f" {run[0]} min, for up to {run[1]} s, until it exits 0 or until {deferral.said(until)}."
        f" Approve this exact text?{again}\n\n{block}\n\nThe approval stands until you take it"
        " back: any later watch may run this same text, with another interval, time limit and end"
        f" date, at most once in {EVERY[0]} min.\n\n{fixed} What the program loads from other"
        " places, and the programs it starts, are not fixed. While the script runs, anyone who"
        " can change files on this computer can change its files too. Any other text is a new"
        f" question.{knows}" + (f"\n\nThe files:\n\n{held}" if held else ""),
        reference=reference,
        every=run[0],
        timeout=run[1],
        until=until,
        shown=block,
        known=text.known,
        files=len(text.files),
        contents=held or None,
        before=before or None,
    )
    if len(said.text) > QUESTION_LIMIT:
        raise _refused(
            "the owner must read the whole script in the question, which takes"
            f" {len(said.text)} characters of at most {QUESTION_LIMIT}: make the script, what"
            " stands beside it and the arguments shorter"
        )
    return said


def ensure(conn: sqlite3.Connection, text: Text) -> str:
    """The row of this exact text, written on its first use; its hash."""

    conn.execute(
        "INSERT OR IGNORE INTO watch_scripts(script_hash, text_json, state, created_at)"
        " VALUES(?,?,'asked',?)",
        (text.hash, text.json(), _now()),
    )
    return text.hash


def ask(conn: sqlite3.Connection, watch: sqlite3.Row) -> str | None:
    """Ask the owner about the script `watch` waits on, unless it is approved or asked about
    already; the question's id.

    The question is Valkama's own, so no session can withdraw it, and it stands on the item
    of the watch that brought it. A text refused or taken back is asked about again, and
    the question says so.
    """

    script_hash = str(watch["script_hash"])
    if approved(conn, script_hash) is not None or _pending(conn, script_hash):
        return None
    row = _row(conn, script_hash)
    before = str(row["state"]) if row["state"] in ("refused", "revoked") else ""
    prompt = _question(conn, watch, Text.of_json(str(row["text_json"])), before)
    with calls.bind(calls.valkama(), TOOL):
        asked = questions.ask(
            conn,
            str(watch["work_item_id"]),
            kind="question",
            prompt=prompt,
            fields=request_model.fields(list(_QUESTION_FIELDS)),
            author=AUTHOR,
        )
    conn.execute(
        "UPDATE watch_scripts SET state = 'asked', request_id = ?, decided_call = NULL,"
        " decided_at = NULL WHERE script_hash = ?",
        (asked, script_hash),
    )
    return asked


def _row(conn: sqlite3.Connection, script_hash: str) -> sqlite3.Row:
    found: sqlite3.Row | None = conn.execute(
        "SELECT * FROM watch_scripts WHERE script_hash = ?", (script_hash,)
    ).fetchone()
    if found is None:
        raise _refused(f"no script {visible(script_hash)}")
    return found


def _pending(conn: sqlite3.Connection, script_hash: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM watch_scripts s JOIN work_item_requests r ON r.request_id = s.request_id"
            " WHERE s.script_hash = ? AND s.state = 'asked' AND r.status = 'pending'",
            (script_hash,),
        ).fetchone()
        is not None
    )


def asked_by(conn: sqlite3.Connection, request_id: str) -> str | None:
    """The hash of the script a question asks about; None for any other question."""

    found = conn.execute(
        "SELECT script_hash FROM watch_scripts WHERE request_id = ?", (request_id,)
    ).fetchone()
    return None if found is None else str(found[0])


def decide(
    conn: sqlite3.Connection, script_hash: str, work_item_id: str | None, state: str
) -> None:
    """Record the owner's word, by the call in progress. An approval is a person's alone."""

    if state == "approved" and not calls.by_person():
        raise model.OwnerOnlyError("a script is the owner's to approve, in Valkama")
    conn.execute(
        "UPDATE watch_scripts SET state = ?, decided_call = ?, decided_at = ?"
        " WHERE script_hash = ?",
        (state, calls.call_id(conn, work_item_id), _now(), script_hash),
    )


def approved(conn: sqlite3.Connection, script_hash: str) -> Text | None:
    """The text, when the owner approved it: the row says so, the call that decided came
    from the interface, and the text kept is still the one its hash names."""

    found = conn.execute(
        "SELECT s.text_json FROM watch_scripts s JOIN execution_events c ON c.id = s.decided_call"
        " WHERE s.script_hash = ? AND s.state = 'approved'"
        " AND c.identity_source = ? AND c.identity_state = ?",
        (script_hash, calls.BROWSER, calls.CONFIRMED),
    ).fetchone()
    if found is None:
        return None
    text = Text.of_json(str(found[0]))
    return text if text.hash == script_hash else None


def approved_by(conn: sqlite3.Connection, call_id: int) -> list[tuple[str, str, str]]:
    """What a call approved: each script's hash, its line and the item it was asked about on."""

    return [
        (str(row[0]), command(Text.of_json(str(row[1]))), deferral.reference(conn, str(row[2])))
        for row in conn.execute(
            "SELECT s.script_hash, s.text_json, r.work_item_id FROM watch_scripts s"
            " JOIN work_item_requests r ON r.request_id = s.request_id"
            " WHERE s.decided_call = ? AND s.state = 'approved'",
            (call_id,),
        )
    ]


def approved_hash(conn: sqlite3.Connection, start: str) -> str | None:
    """The one approved script whose hash begins with `start`, of `HASH_START` signs or more."""

    if len(start) < HASH_START:
        return None
    found = [
        one
        for (one,) in conn.execute("SELECT script_hash FROM watch_scripts WHERE state = 'approved'")
        if one.startswith(start)
    ]
    return str(found[0]) if len(found) == 1 else None


def waiting_on(conn: sqlite3.Connection, script_hash: str) -> list[str]:
    """The waiting watches of a script, by id, oldest first."""

    return [
        str(row[0])
        for row in conn.execute(
            "SELECT watch_id FROM work_item_watches WHERE script_hash = ? AND state = 'waiting'"
            " ORDER BY since, rowid",
            (script_hash,),
        )
    ]


def released(conn: sqlite3.Connection, script_hash: str) -> None:
    """A watch of the script ended: with none left waiting, its open question ends too."""

    if waiting_on(conn, script_hash) or not _pending(conn, script_hash):
        return
    request_id = str(_row(conn, script_hash)["request_id"])
    item = conn.execute(
        "SELECT work_item_id FROM work_item_requests WHERE request_id = ?", (request_id,)
    ).fetchone()
    questions.end(conn, str(item[0]), "withdrawn", AUTHOR, request_id=request_id)


#: The waiting watches, on open items, whose script waits for a word nobody asks for any
#: longer: its question ended with the item it stood on.
UNASKED = (
    "SELECT w.watch_id FROM work_item_watches w"
    " JOIN watch_scripts s ON s.script_hash = w.script_hash"
    " JOIN work_items i ON i.work_item_id = w.work_item_id"
    " JOIN workflow_states t ON t.state_id = i.state_id"
    " WHERE w.state = 'waiting' AND s.state = 'asked' AND NOT t.is_terminal"
    " AND NOT EXISTS (SELECT 1 FROM work_item_requests r"
    "  WHERE r.request_id = s.request_id AND r.status = 'pending')"
    " ORDER BY w.since, w.rowid"
)


def unasked(conn: sqlite3.Connection) -> list[str]:
    return [str(row[0]) for row in conn.execute(UNASKED)]


# -- the runs --------------------------------------------------------------------------------


@dataclass(frozen=True)
class Run:
    """How one run went: the exit code, or why there is none (`timeout` or `start`), and
    the end of what it wrote."""

    code: int | None
    failure: str | None = None
    output: str = ""

    @property
    def came(self) -> bool:
        return self.failure is None and self.code == 0

    @property
    def error(self) -> bool:
        return self.failure is not None or self.code not in (0, 1)

    def result(self) -> dict[str, object]:
        return {"code": self.code, "failure": self.failure}

    def said(self) -> str:
        if self.failure == "timeout":
            return "it ran past its time"
        if self.failure is not None:
            return "it could not start"
        return f"it exited {self.code}"


@dataclass(frozen=True)
class Job:
    """One run handed to the runner: the approved text and all it may know."""

    watch_id: str
    work_item_id: str
    reference: str
    text: Text
    timeout_seconds: int


def put_run(conn: sqlite3.Connection, watch_id: str, script: Script, since: str) -> None:
    conn.execute(
        "INSERT INTO watch_script_runs(watch_id, every_minutes, timeout_seconds, next_at)"
        " VALUES(?,?,?,?)",
        (watch_id, script.every_minutes, script.timeout_seconds, since),
    )


#: A script runs for open work alone: on a closed item its watch waits, for a reopening or
#: its expiry.
_LIVE = (
    "FROM work_item_watches w JOIN watch_scripts s ON s.script_hash = w.script_hash"
    " JOIN watch_script_runs n ON n.watch_id = w.watch_id"
    " JOIN work_items i ON i.work_item_id = w.work_item_id"
    " JOIN workflow_states t ON t.state_id = i.state_id AND NOT t.is_terminal"
    " WHERE w.state = 'waiting' AND s.state = 'approved' AND w.expires_at > ?"
)
#: One text starts at most once in the shortest interval a watch may ask for, so setting
#: watches anew, or many of them, runs it no more often. A run learns its item's number, so
#: no watch takes the result of another's.
_RESTED = "(s.started_at IS NULL OR s.started_at <= ?)"


def _rested(now: datetime) -> str:
    return deferral.stamp(now - timedelta(minutes=EVERY[0]))


def due(conn: sqlite3.Connection) -> list[str]:
    """The watches whose approved script is to run now, the longest due first."""

    now = leases.utc_now()
    stamp = deferral.stamp(now)
    return [
        str(row[0])
        for row in conn.execute(
            f"SELECT w.watch_id {_LIVE} AND n.next_at <= ? AND {_RESTED}"
            " ORDER BY n.next_at, w.rowid",
            (stamp, stamp, _rested(now)),
        )
    ]


def runnable(conn: sqlite3.Connection, watch_id: str) -> Text | None:
    """The text the watch may run at this moment: it waits on open work, its time has not run
    out and the owner's approval stands. The one question asked before a start and during a run."""

    found = conn.execute(
        f"SELECT w.script_hash {_LIVE} AND w.watch_id = ?", (_now(), watch_id)
    ).fetchone()
    return None if found is None else approved(conn, str(found[0]))


def start(conn: sqlite3.Connection, watch_id: str) -> Job | None:
    """Take the watch's next run, in the write that puts the one after it off; None when it
    may not run or is not due any longer."""

    text = runnable(conn, watch_id)
    now = leases.utc_now()
    run = conn.execute(
        "SELECT n.every_minutes, n.timeout_seconds, w.work_item_id, w.script_hash"  # noqa: S608 - constant text
        " FROM watch_script_runs n JOIN work_item_watches w ON w.watch_id = n.watch_id"
        " JOIN watch_scripts s ON s.script_hash = w.script_hash"
        " WHERE n.watch_id = ? AND n.next_at <= ? AND " + _RESTED,
        (watch_id, deferral.stamp(now), _rested(now)),
    ).fetchone()
    if text is None or run is None:
        return None
    conn.execute(
        "UPDATE watch_script_runs SET next_at = ? WHERE watch_id = ?",
        (deferral.stamp(now + timedelta(minutes=int(run[0]))), watch_id),
    )
    conn.execute(
        "UPDATE watch_scripts SET started_at = ? WHERE script_hash = ?",
        (deferral.stamp(now), str(run[3])),
    )
    item = str(run[2])
    return Job(watch_id, item, deferral.reference(conn, item), text, int(run[1]))


def ran(conn: sqlite3.Connection, watch_id: str, run: Run) -> int:
    """Keep how a run went; how many errors in a row the watch has now."""

    conn.execute(
        "UPDATE watch_script_runs SET ran_at = ?, result = ?, output = ?,"
        " errors = CASE WHEN ? THEN errors + 1 ELSE 0 END WHERE watch_id = ?",
        (_now(), model.dumps(run.result()), run.output, run.error, watch_id),
    )
    found = conn.execute(
        "SELECT errors FROM watch_script_runs WHERE watch_id = ?", (watch_id,)
    ).fetchone()
    return 0 if found is None else int(found[0])


def passed(conn: sqlite3.Connection, process_id: int, started_at: str) -> None:
    """The runner's heartbeat: one row, written over."""

    conn.execute(
        "INSERT INTO watch_runner(id, process_id, started_at, passed_at) VALUES(1,?,?,?)"
        " ON CONFLICT(id) DO UPDATE SET process_id = excluded.process_id,"
        " started_at = excluded.started_at, passed_at = excluded.passed_at",
        (process_id, started_at, _now()),
    )


@dataclass(frozen=True)
class Runner:
    """When the runner last passed, how many approved scripts wait for it, and whether it
    has been silent longer than it may with one to run."""

    passed_at: str | None
    scripts: int
    stopped: bool


def runner(conn: sqlite3.Connection) -> Runner:
    now = leases.utc_now()
    scripts, since = conn.execute(
        f"SELECT COUNT(*), MIN(MAX(w.since, COALESCE(s.decided_at, ''))) {_LIVE}",
        (deferral.stamp(now),),
    ).fetchone()
    found = conn.execute("SELECT passed_at FROM watch_runner").fetchone()
    passed_at = None if found is None else str(found[0])
    last = max(str(since or ""), passed_at or "")
    stopped = bool(scripts) and utc.parse(last) + STALE < now
    return Runner(passed_at, int(scripts), stopped)


def record(conn: sqlite3.Connection, watch: sqlite3.Row) -> dict[str, object]:
    """What a card shows of a watch's script beside its condition: where the owner's word
    stands, the last run with its output as untrusted text, and the runner's last pass."""

    script_hash = str(watch["script_hash"])
    row = _row(conn, script_hash)
    run = conn.execute(
        "SELECT * FROM watch_script_runs WHERE watch_id = ?", (str(watch["watch_id"]),)
    ).fetchone()
    found = runner(conn)
    state = str(row["state"])
    if state == "approved" and approved(conn, script_hash) is None:
        state = "asked"
    return {
        "hash": script_hash,
        "state": state,
        "request_id": row["request_id"],
        "every_minutes": int(run["every_minutes"]),
        "ran_at": run["ran_at"],
        "result": None if run["result"] is None else json.loads(str(run["result"])),
        "untrusted_output": run["output"] or None,
        "errors": int(run["errors"]),
        "runner_passed_at": found.passed_at,
        "runner_stopped": found.stopped,
    }


def every(conn: sqlite3.Connection, watch_id: str) -> int:
    found = conn.execute(
        "SELECT every_minutes FROM watch_script_runs WHERE watch_id = ?", (watch_id,)
    ).fetchone()
    return int(found[0])


def text_of(conn: sqlite3.Connection, script_hash: str) -> Text:
    return Text.of_json(str(_row(conn, script_hash)["text_json"]))


def listed(conn: sqlite3.Connection) -> list[dict[str, object]]:
    """Every script the owner's approval stands on, for the command that takes it back."""

    return [
        {
            "hash": str(row[0]),
            "command": command(Text.of_json(str(row[1]))),
            "approved_at": row[2],
            "watches": len(waiting_on(conn, str(row[0]))),
        }
        for row in conn.execute(
            "SELECT script_hash, text_json, decided_at FROM watch_scripts"
            " WHERE state = 'approved' ORDER BY decided_at, rowid"
        )
    ]


def _now() -> str:
    return deferral.stamp(leases.utc_now())
