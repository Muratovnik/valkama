"""What a recorded command runs, whatever wrapper of the heavy-process gate it was started in.

A check goes through the gate in more than one form: `heavy-gate quiet -- COMMAND` puts it on a
desktop of its own, `heavy-gate run --kind KIND ... -- COMMAND` and `tests/heavy_gate.py run`
take a lease for it, and one may stand inside another. None of them changes what COMMAND reads,
so everything that asks what a step ran asks `unwrapped` first. A form it does not know is no
wrapper to it: the step stays one whose reads are not known.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

# The interpreter's own options, which come before its script or `-m` and change how it runs, not
# what a step reads. `-X` and `-W` take the next word or are joined to it, the others stand alone.
INTERPRETER_VALUED = frozenset({"-X", "-W"})
_INTERPRETER_FLAGS = frozenset({"-I", "-S", "-E", "-s", "-u", "-B", "-O", "-OO", "-q", "-b", "-bb"})
#: What `heavy-gate run` and `tests/heavy_gate.py run` take before the `--`.
_RUN_VALUED = frozenset({"--kind", "--size", "--want", "--pid"})
_RUN_FLAGS = frozenset({"--wait", "--no-wait"})
_GATE = "heavy-gate"
_GATE_SCRIPT = "heavy_gate.py"


def after_interpreter_options(arguments: Sequence[str]) -> list[str]:
    """The words after the interpreter's options, which a step's placement does not depend on."""

    words = list(arguments)
    while words:
        word = words[0]
        if word in INTERPRETER_VALUED:
            del words[:2]
        elif word in _INTERPRETER_FLAGS or (len(word) > 2 and word[:2] in INTERPRETER_VALUED):
            del words[:1]
        else:
            break
    return words


def base_name(argument: str) -> str:
    return re.split(r"[\\/]", argument)[-1]


def program_stem(program: str) -> str:
    """`npm` of `C:/node/npm.CMD`, `python3.15` of `/usr/bin/python3.15`."""

    return re.sub(r"\.(?:exe|cmd|bat|ps1)$", "", base_name(program).lower())


@dataclass(frozen=True)
class Unwrapped:
    """The command inside the gate's wrappers, the kinds they leased, how many words they took,
    and whether the command left is a call of the gate this could not read."""

    argv: list[str]
    kinds: tuple[str, ...] = ()
    skipped: int = 0
    unread: bool = False


def _gate_words(argv: Sequence[str]) -> list[str] | None:
    """The words after the gate's program or script, None for any other command."""

    if not argv:
        return None
    if program_stem(argv[0]) == _GATE:
        return list(argv[1:])
    if program_stem(argv[0]).startswith("python"):
        words = after_interpreter_options(argv[1:])
        if words and base_name(words[0]) == _GATE_SCRIPT:
            return words[1:]
    return None


def _wrapper(words: Sequence[str]) -> tuple[int, str | None] | None:
    """Where the command inside starts and the kind leased for it; None for a form not known."""

    if words[:2] == ["quiet", "--"]:
        return 2, None
    if words[:1] != ["run"]:
        return None
    kind = None
    index = 1
    while index < len(words) and words[index] != "--":
        flag, joined, value = words[index].partition("=")
        if flag in _RUN_VALUED:
            if not joined:
                index += 1
                value = words[index] if index < len(words) else ""
            if not value or value == "--":
                return None
            kind = value if flag == "--kind" else kind
        elif words[index] not in _RUN_FLAGS:
            return None
        index += 1
    return (index + 1, kind) if index < len(words) and kind is not None else None


def unwrapped(argv: Sequence[str]) -> Unwrapped:
    """The command `argv` runs inside any nesting of the gate's wrappers, `argv` itself for none."""

    command = list(argv)
    kinds: list[str] = []
    while (words := _gate_words(command)) is not None:
        found = _wrapper(words)
        if found is None or len(words) <= found[0]:
            return Unwrapped(command, tuple(kinds), len(argv) - len(command), unread=True)
        start, kind = found
        command = words[start:]
        if kind is not None:
            kinds.append(kind)
    return Unwrapped(command, tuple(kinds), len(argv) - len(command))
