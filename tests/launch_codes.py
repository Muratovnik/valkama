"""The exit codes with which Windows says that a process never ran its program.

The system ends such a process itself, while it loads the program's libraries, with
the status of what went wrong, such as `0xC0000142`. Nothing the program would have
printed is there, and a runner that reads the code as any other calls the check
failed, which sends its reader to look for a defect in the code. A parent that
passes its child's code on, as npm and `cmd.exe` do, ends with the same number.

This file imports nothing of the repository, so a script may import it without the
`tests` package, whose import moves the environment.
"""

from __future__ import annotations

#: The statuses the loader ends a process with, by what each says.
_LOADER = {
    0xC000007B: "a program or library of another architecture, or a damaged one",
    0xC0000135: "a library it needs was not found",
    0xC0000138: "a library it needs lacks a function it imports by number",
    0xC0000139: "a library it needs lacks a function it imports",
    0xC0000142: "a library it needs failed to initialize, as when the session is closing",
    0xC0000145: "the application failed to initialize",
}


def not_started(code: int) -> str | None:
    """Why no program ran in the process that ended with `code`, or None when one did.

    The code may come signed or unsigned: Python reads it unsigned, and others print
    the same 32 bits as a negative number.
    """

    status = code & 0xFFFFFFFF
    why = _LOADER.get(status)
    return None if why is None else f"0x{status:08X}, {why}"
