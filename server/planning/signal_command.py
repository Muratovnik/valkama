"""The command a process outside Valkama sends a signal with, ready to run as it is.

The stable command stands in a directory that is on no shell's PATH unless somebody put it
there, so a process told to run `valkama signal` failed where nobody looked. An agent copies
one line into Git Bash or PowerShell, which quote a program's path differently: a quoted one is
a text to PowerShell. So the line names it with forward slashes and no quotes, by its short
Windows name where the path has a character either shell reads as its own. A program starts it
from `argv`, whatever the path: the interpreter and the script, since `cmd.exe`, which runs the
installed command on Windows, reads a path of its own accord too.
"""

from __future__ import annotations

import os
import re
import sys

from .. import launcher

_PLAIN = re.compile(r"[\w:./~+@-]+")


def of(reference: str, name: str) -> dict[str, object]:
    """`{command, argv}` that sends the signal `name` to the item `reference`."""

    signal = ["signal", reference, name]
    directory = os.environ.get(launcher.LAUNCHER_ENV)
    if directory:
        # The installed command of the release that answers.
        script = os.path.join(directory, launcher.SHIM_NAME)
        program = [os.path.join(directory, launcher.command_name())]
    else:
        # This checkout's own run, which has none.
        script = str(launcher.source_script())
        program = [sys.executable, script]
    named = [_named(word) for word in program]
    words = [word if _PLAIN.fullmatch(word) else f'"{word}"' for word in named]
    return {"command": " ".join([*words, *signal]), "argv": [sys.executable, script, *signal]}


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
