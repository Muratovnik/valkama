"""Adopting a store an earlier generation of this product wrote.

The product has been renamed twice, so what is on a workstation's disk is not
necessarily one rename behind: a machine that sat out the middle rename still
has a real board under the oldest name. Adoption therefore walks the chain of
layouts newest-first rather than assuming whatever it finds is the immediate
predecessor.

The names below are deliberately still spelled the old way. They are not names
in this product any more -- they name directories and file prefixes that earlier
generations wrote on real disks, and finding exactly those is what adoption is
for.
"""

from __future__ import annotations

import os
from collections.abc import Callable

from .atomic_files import rename_when_free

# Every store layout this product has written, newest first. Two renames have
# now happened, and a workstation that sat out the middle one still has a real
# board under the oldest name, so adoption walks the chain rather than assuming
# whatever it finds is exactly one rename behind.
LEGACY_LAYOUTS = ((".agent-hub", "hub"), (".agent-kanban", "kanban"))


def _rename_legacy_names(root: str, legacy_prefix: str, current_prefix: str) -> None:
    """Give the moved files the names this version looks for, the database last.

    Everything a layout wrote is prefixed with the product name of its day: the
    database, its sidecar module stores, and every backup. One rule covers all
    three because the prefix is the only part that changed.

    The database is renamed after everything else, its journal among them: a store
    in use keeps its newest commits in the `-wal` file, which SQLite reads only
    beside a database of the same name. So until the last rename the database still
    has its former name, which is what `_finish_a_cut_short_move` recognizes, and a
    database under the new name always has its journal. A name already taken is
    refused rather than replaced.
    """

    database = f"{legacy_prefix}.sqlite3"
    for directory in (os.path.join(root, "backups"), root):
        if not os.path.isdir(directory):
            continue
        names = sorted(name for name in os.listdir(directory) if name.startswith(legacy_prefix))
        for name in sorted(names, key=lambda name: name == database):
            target = os.path.join(directory, current_prefix + name[len(legacy_prefix) :])
            if os.path.lexists(target):
                raise FileExistsError(f"{target} is already there")
            rename_when_free(os.path.join(directory, name), target)


def _finish_move(current_root: str, legacy: str, legacy_prefix: str, current_prefix: str) -> None:
    """Rename what the directory moved from `legacy` holds, then note where it came from."""

    try:
        _rename_legacy_names(current_root, legacy_prefix, current_prefix)
    except OSError as error:
        raise RuntimeError(
            f"the store moved from {legacy} to {current_root} still has its database there"
            f" as {legacy_prefix}.sqlite3, and its journal may already be named"
            f" {current_prefix}.sqlite3-wal: {error}. Close anything still holding it open and"
            " start again: the next start finishes the move, and no store is opened"
            " in its place until it has. Do not copy or restore either file alone:"
            " the latest commits may be in the journal."
        ) from error
    # Appended, not overwritten: a store that has been through both renames
    # keeps both hops, and the oldest path stays readable.
    with open(os.path.join(current_root, "MOVED-FROM.txt"), "a", encoding="utf-8") as note:
        note.write(f"{legacy}\n")


def _finish_a_cut_short_move(current_root: str, current_prefix: str) -> str | None:
    """Finish a move that stopped after the directory was renamed, or None when none did.

    Such a directory holds the database under an earlier layout's name and none
    under this one's: left as it is, the open that follows would create an empty
    store beside it and present that as the board. The store is not read here.
    It was checked before its directory moved; part of its journal may already
    carry the new name, so the database alone could read as another generation;
    and a connection to it would put a fresh journal beside it. The open that
    follows checks it under its new name, before any write.
    """

    if os.path.lexists(os.path.join(current_root, f"{current_prefix}.sqlite3")):
        return None
    home = os.path.expanduser("~")
    for root_name, legacy_prefix in LEGACY_LAYOUTS:
        moved = os.path.join(current_root, f"{legacy_prefix}.sqlite3")
        if os.path.isfile(moved):
            _finish_move(current_root, os.path.join(home, root_name), legacy_prefix, current_prefix)
            return current_root
    return None


def adopt(
    *,
    current_root: str,
    current_prefix: str,
    refuse_another_generation: Callable[[str], None],
) -> str | None:
    """Move a store written before the product was renamed, once.

    The whole directory is renamed rather than copied file by file. With WAL
    journaling the newest commits may still live in the `-wal` sidecar, so
    copying the three files one at a time can tear a transaction in half; a
    directory rename is atomic on one volume and cannot.

    A failure here is loud on purpose. The alternative -- falling through to
    `connect()` -- would create an empty database at the new path and present
    it as the board, which looks exactly like losing every card. For the same
    reason a move cut short after the directory was renamed is finished by the
    next call (`_finish_a_cut_short_move`).

    A store this build would refuse at its new name is refused where it lies,
    before anything is moved, renamed or noted: `refuse_another_generation`
    raises for it. That check is passed in rather than read here: the version
    this build understands, and the refusals it raises, belong to the store
    module the rest of the product reads them from.
    """
    if os.environ.get("VALKAMA_DB"):
        return None  # an explicit path is the caller's business, not ours
    if os.path.exists(current_root):
        return _finish_a_cut_short_move(current_root, current_prefix)
    home = os.path.expanduser("~")
    for root_name, legacy_prefix in LEGACY_LAYOUTS:
        legacy = os.path.join(home, root_name)
        if not os.path.isdir(legacy):
            continue
        legacy_db = os.path.join(legacy, f"{legacy_prefix}.sqlite3")
        if os.path.isfile(legacy_db):
            refuse_another_generation(legacy_db)
        try:
            rename_when_free(legacy, current_root)
        except OSError as error:
            raise RuntimeError(
                f"the store at {legacy} predates the rename and could not be adopted: {error}."
                " Close anything still holding it open and start again;"
                " nothing has been moved."
            ) from error
        _finish_move(current_root, legacy, legacy_prefix, current_prefix)
        return current_root
    return None
