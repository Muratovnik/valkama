"""The installed `valkama` command as an agent can run it where it stands.

It stands in a directory that is on no shell's PATH unless somebody put it there, and Git Bash
and PowerShell quote a program's path differently: a quoted one is a text to PowerShell. So a
line names it with forward slashes and no quotes, by its short Windows name where the path has a
character either shell reads as its own.
"""

from __future__ import annotations

import os
import re
import sys

from . import launcher

_PLAIN = re.compile(r"[\w:./~+@-]+")


def line(*arguments: str) -> str:
    """The command with `arguments`, by its full path; a checkout's own run has no installed
    command and names itself."""

    directory = os.environ.get(launcher.LAUNCHER_ENV)
    program = (
        [os.path.join(directory, launcher.command_name())]
        if directory
        else [sys.executable, str(launcher.source_script())]
    )
    named = [_named(word) for word in program]
    words = [word if _PLAIN.fullmatch(word) else f'"{word}"' for word in named]
    return " ".join([*words, *arguments])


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
