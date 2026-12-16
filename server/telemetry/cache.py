"""File identities for detecting changes to local transcripts."""

from __future__ import annotations

import os
from pathlib import Path

type FileIdentity = tuple[int, int, int, int, int]


def file_identity(stat: os.stat_result) -> FileIdentity:
    """A replacement can preserve byte length and modification time."""

    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


def path_identity(path: Path) -> FileIdentity | None:
    try:
        return file_identity(path.stat())
    except OSError:
        return None
