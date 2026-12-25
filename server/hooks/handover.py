"""A waiting watcher's way over to the release the launcher pins after it started.

A watcher waits for a day or longer, and an install that raises the store's schema leaves it
unable to read the store. The release pinned then can. Claude Code hears only the process it
started, so that one runs the new release's watcher as its child and answers with the
child's status; Codex's watcher stands alone, and the new one takes its place.

The child gets when the wait began, so its end and the client's `timeout` are counted from
there, and the number of the process it answers for: with that one gone its wake would reach
nobody. What the session was told is in its marks file, which the child reads as any hook does.

Imports only `os` and `sys` at module level: the launcher's modules load once the store has
moved on.
"""

from __future__ import annotations

import os
import sys

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Mapping

    from ..pinned_release import Pin

#: `launcher.LAUNCHER_ENV` and `launcher.SHIM_NAME`, held equal by a test.
LAUNCHER_ENVIRONMENT = "VALKAMA_LAUNCHER_DIR"
SHIM_NAME = "valkama-launcher.py"
#: What a watcher tells the one it starts: when the wait began, and its own process number.
SINCE_ENVIRONMENT = "VALKAMA_WATCH_SINCE"
PARENT_ENVIRONMENT = "VALKAMA_WATCH_PARENT"
#: What a child exits with when it cannot read the store either: the one that started it
#: looks for a newer release.
AGAIN = 75
#: What it exits with when it failed. A hook otherwise exits 0 then, which would say here
#: that the wait is over.
FAILED = 1


def launcher_directory(environ: Mapping[str, str]) -> str | None:
    """The launcher that started this process; None for a checkout's own run.

    The shim names itself in the environment only to a command that is no hook, so a hook
    finds it on its own command line.
    """

    named = environ.get(LAUNCHER_ENVIRONMENT)
    if named:
        return named
    from itertools import pairwise

    for word, following in pairwise(sys.orig_argv):
        if following == "hook" and os.path.basename(word) == SHIM_NAME:
            return os.path.dirname(os.path.abspath(word))
    return None


def carried(environ: Mapping[str, str]) -> tuple[float, str] | None:
    """When the wait this process goes on with began, and the process it answers for."""

    parent = environ.get(PARENT_ENVIRONMENT, "")
    try:
        since = float(environ.get(SINCE_ENVIRONMENT, ""))
    except ValueError:
        return None
    return (since, parent) if parent.isdigit() else None


def newer(directory: str, tried: str | None = None) -> Pin | None:
    """The release the launcher pins now, unless it is this one or the one `tried` names."""

    from .. import launcher, pinned_release

    pin = pinned_release.ManifestPins(directory)()
    if pin is None or pin.script in (tried, str(launcher.source_script())):
        return None
    return pin


def command(directory: str, pin: Pin, *arguments: str) -> list[str]:
    """How the pinned release runs a hook: through the shim, which answers for one that has none."""

    return [pin.python, os.path.join(directory, SHIM_NAME), "hook", *arguments]


def run_claude(
    directory: str, pin: Pin, payload: dict, environ: Mapping[str, str], since: float
) -> int:
    """Wait on with the pinned release's watcher; what it exited with.

    It writes its notice to this process's stderr, which the client reads.
    """

    import json
    import subprocess

    from .. import processes

    try:
        child = subprocess.Popen(
            command(directory, pin, "claude", "watch"),
            stdin=subprocess.PIPE,
            env={
                **environ,
                LAUNCHER_ENVIRONMENT: directory,
                SINCE_ENVIRONMENT: repr(since),
                PARENT_ENVIRONMENT: str(os.getpid()),
            },
            creationflags=processes.NO_WINDOW,
        )
    except OSError:
        return FAILED
    child.communicate(json.dumps(payload).encode("ascii"))
    return child.returncode


def start_codex(
    directory: str, pin: Pin, session: str, turn: str, environ: Mapping[str, str], cwd: str
) -> None:
    """Start the pinned release's Codex watcher, which counts its day from the idle marker."""

    from .. import processes

    processes.start_detached(
        command(directory, pin, "codex", "watch", session, turn),
        cwd=cwd,
        env={**environ, LAUNCHER_ENVIRONMENT: directory},
    )
