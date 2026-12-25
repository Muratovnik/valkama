"""The installed `valkama` command as an agent can run it where it stands.

It stands in a directory that is on no shell's PATH unless somebody put it there, and Git Bash
and PowerShell quote a program's path differently: a quoted one is a text to PowerShell. So a
line names it with forward slashes and no quotes, by its short Windows name where the path has a
character either shell reads as its own.

Whether there is an installed command, and where, is asked here alone (`directory`). A server
the stdio front runs, a hook and a listener are each told of it in a way of their own, so code
that reads one of these takes itself for a checkout's run in the others.
"""

from __future__ import annotations

import os
import re
import sys

from . import launcher
from .hooks import handover

_PLAIN = re.compile(r"[\w:./~+@-]+")


def directory() -> str | None:
    """The folder of the launcher this process belongs to; None for a checkout's own run.

    A front of an earlier release tells its server nothing, so the launcher in the usual place
    counts too where it names this very release."""

    told = handover.launcher_directory(os.environ) or os.environ.get(launcher.COMMAND_ENV)
    if told:
        return told
    try:
        usual = str(launcher.default_directory())
        return usual if launcher.names_this_release(usual) else None
    except OSError, launcher.LauncherError:
        return None


def line(*arguments: str) -> str:
    """The command with `arguments` by its full path, as a shell takes it; a checkout's own run
    has no installed command and names itself."""

    place = directory()
    program = (
        [os.path.join(place, launcher.command_name())] if place else [sys.executable, _script()]
    )
    named = [_named(word) for word in program]
    words = [word if _PLAIN.fullmatch(word) else f'"{word}"' for word in named]
    return " ".join([*words, *arguments])


def argv(*arguments: str) -> list[str]:
    """The same for a program, which starts it whatever the path: the interpreter and the
    script, since `cmd.exe`, which runs the installed command on Windows, reads a path of its
    own accord too."""

    return [sys.executable, _script(), *arguments]


def _script() -> str:
    place = directory()
    return os.path.join(place, launcher.SHIM_NAME) if place else str(launcher.source_script())


def _named(path: str) -> str:
    if sys.platform != "win32":
        return path
    named = path.replace("\\", "/")
    if _PLAIN.fullmatch(named):
        return named
    import ctypes

    buffer = ctypes.create_unicode_buffer(32768)
    # 0 where the file is not there; a drive that keeps no short names answers with the long one.
    if ctypes.windll.kernel32.GetShortPathNameW(path, buffer, len(buffer)):
        return buffer.value.replace("\\", "/")
    return named
