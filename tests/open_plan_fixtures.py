"""Exercise the Windows plan validator against real files on a non-Windows test host."""

from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

from server import session_open


@contextmanager
def temporary_drive(root: Path) -> Iterator[None]:
    """Give only this fixture's disposable tree a drive letter for plan validation.

    Keep the original spelling for actual filesystem operations and URI tests.
    The real validator still checks climbing, separators, length and control
    characters. Never translate an arbitrary absolute path, drive or share.
    """

    if os.name == "nt":
        yield
        return
    written = session_open._written_folder
    directory = str(root.resolve())

    def on_drive(folder: str, *, terminal: bool = False) -> bool:
        if folder == directory or folder.startswith(directory + "/"):
            folder = "T:" + folder
        return written(folder, terminal=terminal)

    with mock.patch.object(session_open, "_written_folder", on_drive):
        yield
