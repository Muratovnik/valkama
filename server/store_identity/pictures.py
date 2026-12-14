"""Ownership proof shared by image uploads, cleanup and recovery points."""

from __future__ import annotations

from pathlib import Path

MARKER = ".store"


def real_directory(folder: Path) -> bool:
    return folder.is_dir(follow_symlinks=False) and not folder.is_junction()


def owner(folder: Path) -> bytes | None:
    """Do not accept a link, a truncated marker or a directory without an owner."""

    marker = folder / MARKER
    if not real_directory(folder) or not marker.is_file(follow_symlinks=False):
        return None
    try:
        with marker.open("rb") as handle:
            data = handle.read(200)
    except OSError:
        return None
    return data.strip() if len(data) < 200 else None
