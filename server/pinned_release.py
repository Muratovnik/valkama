"""The release the launcher names now, as a process that outlives an install reads it.

A client keeps some processes for a session's whole life: the stdio front (`mcp_front`) and
the hook that waits to wake the session (`hooks.handover`). Each reads the pin here to go on
with the release `launcher install` named after it started.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import NamedTuple

from . import launcher


class Pin(NamedTuple):
    """One release as the launcher names it: the interpreter and the entry point."""

    python: str
    script: str
    revision: str | None = None

    @property
    def label(self) -> str:
        return (self.revision or Path(self.script).parent.name)[:12]


class ManifestPins:
    """The release the launcher names now, read again only when its manifest moves.

    A stat on every request is cheap; the hashes `launcher.status` checks are
    read only when the stat changed. A launcher that is not `installed` names no
    release to follow, and the session keeps the one it has. Only a release is
    kept for a stamp, never that absence: a file that another process held or
    was replacing at that moment says nothing about the release, and kept, it
    left the session behind until the manifest next moved.
    """

    def __init__(self, directory: str | os.PathLike[str]) -> None:
        self._directory = Path(directory)
        self._manifest = self._directory / launcher.MANIFEST_NAME
        self._stamp: tuple[int, int] | None = None
        self._pin: Pin | None = None

    def __call__(self) -> Pin | None:
        try:
            info = self._manifest.stat()
            stamp: tuple[int, int] | None = (info.st_mtime_ns, info.st_size)
        except OSError:
            stamp = None
        if self._pin is not None and stamp == self._stamp:
            return self._pin
        self._stamp, self._pin = stamp, self._current()
        return self._pin

    def _current(self) -> Pin | None:
        try:
            current = launcher.status(self._directory)
        except launcher.LauncherError, OSError:
            return None
        python, script = current.get("python"), current.get("source_script")
        if (
            current.get("state") != "installed"
            or not current.get("source_available")
            or not isinstance(python, str)
            or not isinstance(script, str)
        ):
            return None
        revision = current.get("revision")
        return Pin(python, script, revision if isinstance(revision, str) else None)
