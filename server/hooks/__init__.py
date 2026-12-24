"""`valkama hook`: what a client hook process does, without the server running.

`normalize` turns one hook input into the allowlisted fields Valkama keeps, and
reads the Claude `PreToolUse` call pair; it imports nothing from the store.
`turns` says what a session's own lifecycle events say of its turn, for a tool call
and for the live reading alike.
`ingest` writes a normalized event through a light open of the current schema,
`spool` keeps what could not be written, `pairs` keeps the call pairs the server
reads, and `entry` is the command.

This package imports only `sys` at package level on purpose: the call pair
is written on every Valkama tool call and must not load the store. `note` stands here
because both commands, the hook's and the status line's, report through it, and a status
line that took it from `entry` made every module of the server that reads a spooled
reading an importer of the hook command.
"""

from __future__ import annotations

import sys


def note(message: str, command: str = "hook") -> None:
    """One diagnostic line on stderr, `valkama <command>: <message>`; it never raises."""

    # Bytes: under `-I` stderr takes the console's code page, and a path or a
    # message it cannot encode would raise from this very handler.
    line = f"valkama {command}: {message}\n"
    try:
        buffer = getattr(sys.stderr, "buffer", None)
        if buffer is None:
            sys.stderr.write(line)
        else:
            buffer.write(line.encode("utf-8", "replace"))
            buffer.flush()
    except OSError, ValueError:
        pass
