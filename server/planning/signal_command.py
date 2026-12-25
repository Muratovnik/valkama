"""The command a process outside Valkama sends a signal with, ready to run as it is.

A process told to run `valkama signal` failed where nobody looked, since the command is on no
shell's PATH unless somebody put it there. So the answer to a wait on a signal gives the line
by the full path (`own_command`) and, for a program, its arguments.
"""

from __future__ import annotations

from .. import own_command


def of(reference: str, name: str) -> dict[str, object]:
    """`{command, argv}` that sends the signal `name` to the item `reference`."""

    signal = ("signal", reference, name)
    return {"command": own_command.line(*signal), "argv": own_command.argv(*signal)}
