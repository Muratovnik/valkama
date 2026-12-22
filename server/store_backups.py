"""Recovery points for the store, and the proof that one holds it.

Every schema or destructive data operation in this product takes a backup
first, and a backup nobody verified is a promise rather than a recovery point.
So this module owns three things that only make sense together: making one clean
copy, checking that the copy is intact, and hashing what a database logically
holds so a copy can be compared against its source.

The identity covers `user_version`, schema declarations and the typed rows. Two
SQLite files holding the same rows differ byte for byte -- page layout, free
lists and a VACUUM all move bytes without changing a single value. What the
caller needs to know is whether the copy holds this store, and that is a
question about rows.

Where the copies go and what they are named is passed in. The store's path
default and the product's file prefix belong to the module that owns the store,
and a second answer to "where is the store" here is exactly the failure the one
configuration resolution exists to end.

A snapshot's sibling `.images` directory holds only its referenced images.
A second database beside the same store can see the same source directory,
so the ownership marker, the rows and each file's SHA-256 must agree.
"""

from __future__ import annotations

import contextlib
import os
import re
import shutil
import sqlite3
import time
import uuid
from collections.abc import Callable, Collection, Iterator
from hashlib import sha256
from pathlib import Path
from typing import NamedTuple

from . import utc
from .sqlite_snapshot import read_snapshot
from .sqlite_uri import file_uri
from .store_identity import metadata as store_metadata
from .store_identity import ownership, pictures


class BackupLocation(NamedTuple):
    """The backups directory, the prefix every generated name carries, and the pictures.

    `images` is the directory of the store's pictures, copied beside each
    snapshot; empty for a caller whose store keeps none.
    """

    directory: str
    prefix: str
    images: str = ""


_PICTURE = re.compile(r"[0-9a-f]{64}")
#: The pictures' directory names the store it belongs to in this file (the planning
#: images module owns it); a snapshot's copy carries it, so a restored directory is
#: still its store's.
MARKER = pictures.MARKER
_SNAPSHOT_SUFFIX = ".sqlite3"
IMAGES_SUFFIX = ".images"


def images_beside(snapshot_path: str) -> str:
    """The directory that holds a snapshot's pictures."""

    stem = snapshot_path.removesuffix(_SNAPSHOT_SUFFIX)
    return stem + IMAGES_SUFFIX


def picture_names(conn: sqlite3.Connection) -> set[str]:
    """Only rows in the captured database authorize copying an image."""

    if (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_item_images'"
        ).fetchone()
        is None
    ):
        # Image references arrived in schema 14. A missing table in any later
        # store would turn all its images into apparent orphans on restore.
        if conn.execute("PRAGMA user_version").fetchone()[0] >= 14:
            raise RuntimeError("the store is missing its image table")
        return set()
    names = {row[0] for row in conn.execute("SELECT DISTINCT sha256 FROM work_item_images")}
    if any(not isinstance(name, str) or not _PICTURE.fullmatch(name) for name in names):
        raise RuntimeError("invalid image digest in the store")
    return names


def _regular(path: Path) -> bool:
    return path.is_file(follow_symlinks=False)


def _check_owner(conn: sqlite3.Connection, folder: Path) -> None:
    try:
        _, scope = owner_identity(conn)
    except ValueError as error:
        raise RuntimeError("image owner is unknown") from error
    owner = pictures.owner(folder)
    if owner is None:
        raise RuntimeError("image directory has no valid owner marker")
    if owner != scope.encode():
        raise RuntimeError("image directory belongs to another owner")


def source_pictures(conn: sqlite3.Connection, directory: str) -> set[str]:
    names = picture_names(conn)
    if names:
        if not directory:
            raise RuntimeError("no image directory for this store")
        _check_owner(conn, Path(directory))
    return names


def copy_pictures(source: str, destination: str, *, names: Collection[str]) -> list[str]:
    """Copy into the caller's new directory. Report missing files to the dry run."""

    if not names:
        return []
    absent = []
    for name in sorted(names):
        path = Path(source) / name
        try:
            if not _regular(path):
                absent.append(name)
                continue
            shutil.copyfile(path, Path(destination) / name)
        except FileNotFoundError:
            absent.append(name)
    shutil.copyfile(Path(source) / MARKER, Path(destination) / MARKER)
    return absent


def check_picture_links(conn: sqlite3.Connection, directory: str) -> set[str]:
    """Check the complete recovery directory without hashing the images for status."""

    names = source_pictures(conn, directory)
    folder = Path(directory)
    if not names and not os.path.lexists(folder):
        return set()
    missing = sum(not _regular(folder / name) for name in names)
    if missing:
        raise RuntimeError(f"snapshot lacks {missing} picture(s) referenced by an image row")
    if not names or set(os.listdir(folder)) != names | {MARKER}:
        raise RuntimeError("unexpected files in the snapshot image directory")
    return names


def _required_pictures(conn: sqlite3.Connection, directory: str) -> set[str]:
    names = source_pictures(conn, directory)
    if any(not _regular(Path(directory) / name) for name in names):
        raise RuntimeError("an image referenced by a work item is missing")
    return names


def verify_pictures(snapshot_path: str) -> None:
    """Verify a recovery point on its own, even after its source store has changed."""

    directory = images_beside(snapshot_path)
    with contextlib.closing(
        sqlite3.connect(file_uri(snapshot_path, "ro", immutable=True), uri=True)
    ) as conn:
        names = check_picture_links(conn, directory)
    for name in names:
        digest = sha256()
        with open(os.path.join(directory, name), "rb") as handle:
            for chunk in iter(lambda: handle.read(1 << 20), b""):
                digest.update(chunk)
        if digest.hexdigest() != name:
            raise RuntimeError("a picture in the snapshot does not hold what its name says")


@contextlib.contextmanager
def _writes_held(conn: sqlite3.Connection, backups: BackupLocation) -> Iterator[None]:
    """Hold off every other write to the store while its rows and pictures are copied.

    The rows are copied by `VACUUM INTO`, which cannot run inside a transaction of
    `conn`, and the pictures are files beside them; between the two an upload could
    commit a picture the copied rows do not name, and a delete could take one they
    do. So a second connection holds the store's write lock across the whole copy
    and its check: `VACUUM INTO` only reads, which the lock allows, and every other
    writer waits for it as it waits for any write. A store with no pictures, or with
    no file, needs none of this.
    """

    database = store_metadata.database_file(conn)
    if not backups.images or not database:
        yield
        return
    holder = sqlite3.connect(database, timeout=5)
    try:
        # Hold the writer across the backup and always roll back, even on success.
        holder.execute("BEGIN IMMEDIATE")
        yield
    finally:
        holder.rollback()
        holder.close()


def snapshot(conn: sqlite3.Connection, backups: BackupLocation, label: str) -> str:
    """One clean copy of the database, retiring the older ones (`_rotate`).

    VACUUM INTO rather than a file copy: with WAL journaling the latest commits
    may still live in the -wal file, and a copy of the main file alone would be
    a torn backup. The pictures are copied and checked under the same write lock
    (`_writes_held`).
    """

    with _writes_held(conn, backups):
        names = _required_pictures(conn, backups.images)
        destination = _snapshot(conn, backups, label, names)
        _rotate(conn, backups, destination, UPGRADES)
        return destination


def _snapshot(
    conn: sqlite3.Connection, backups: BackupLocation, label: str, names: set[str]
) -> str:
    """`snapshot`, for a caller that already holds the other writers off."""

    destination = _destination(backups, label)
    conn.execute("VACUUM INTO ?", (destination,))
    try:
        _place_pictures(backups, destination, names)
        verify_pictures(destination)
    except BaseException:
        set_aside(destination)
        raise
    return destination


def _destination(backups: BackupLocation, label: str) -> str:
    os.makedirs(backups.directory, exist_ok=True)
    stamp = utc.now().strftime("%Y%m%dT%H%M%SZ")
    unique = uuid.uuid4().hex[:6]  # two upgrades in one second must not collide
    return os.path.join(backups.directory, f"{backups.prefix}-{label}-{stamp}-{unique}.sqlite3")


def _place_pictures(backups: BackupLocation, destination: str, names: set[str]) -> None:
    if names:
        os.mkdir(images_beside(destination))
    if copy_pictures(backups.images, images_beside(destination), names=names):
        raise RuntimeError("an image disappeared while copying the store")


def snapshot_label(name: str, prefix: str) -> str | None:
    """Recognize generated files only, excluding sidecars and quarantined copies."""

    match = re.fullmatch(rf"{re.escape(prefix)}-(.+)-\d{{8}}T\d{{6}}Z-[0-9a-f]{{6}}\.sqlite3", name)
    return match[1] if match else None


def standalone(path: Path) -> bool:
    """Only a self-contained copy can be restored or rotated.

    A tool may be editing a former backup. Never rely on its journal or
    rename or remove its main file while a journal is beside it.
    """

    return _regular(path) and not any(
        os.path.lexists(str(path) + suffix) for suffix in ("-wal", "-journal")
    )


def _candidates(backups: BackupLocation, label: str | None = None) -> list[str]:
    """The generated copies under one label, or under any, the newest first."""

    try:
        names = os.listdir(backups.directory)
    except FileNotFoundError:
        return []
    paths = [
        os.path.join(backups.directory, name)
        for name in names
        if (found := snapshot_label(name, backups.prefix)) is not None
        and label in (None, found)
        and standalone(Path(backups.directory, name))
    ]
    return sorted(paths, key=os.path.getmtime, reverse=True)


def owner_identity(conn: sqlite3.Connection) -> tuple[str, str]:
    """The immutable owner and scope shared by a store and all its generations."""

    try:
        metadata = store_metadata.read_store_metadata(conn)
    except store_metadata.UnknownStoreError:
        # Recovery points preceding the rename still name the former owner.
        # Validate that identity rather than granting it to a live write path.
        if ownership.primary_problem(conn, allow_rename=True) is not None:
            raise
        row = conn.execute("SELECT owner_id, data_scope_id FROM hub_store_metadata").fetchone()
        return row[0], row[1]
    return metadata["owner_id"], metadata["data_scope_id"]


class Retention(NamedTuple):
    """How many generated copies of a store a directory keeps, whatever their labels."""

    copies: int
    #: Beyond them keep the way back from an upgrade (`_rotate`).
    upgrades: bool


UPGRADES = Retention(3, upgrades=True)
#: One upgrade may take a copy before each of its steps. Those of a day stand together.
_TOGETHER = 24 * 60 * 60


def _rotate(
    conn: sqlite3.Connection, backups: BackupLocation, destination: str, retention: Retention
) -> None:
    """Keep the just-verified copy and the newest earlier ones of this store.

    A limit for each label would let a directory grow with every release, since each brings
    a label of its own. Beyond the limit an upgrade keeps two things: the newest copy of an
    earlier schema, and of the last day's copies the newest under each label.
    """

    try:
        owner = owner_identity(conn)
        schema = conn.execute("PRAGMA user_version").fetchone()[0]
    except ValueError:
        # Without metadata a snapshot cannot be attributed to a specific store.
        return
    kept = 1
    earlier_kept = False
    labels = {snapshot_label(os.path.basename(destination), backups.prefix)}
    recent = utc.now().timestamp() - _TOGETHER
    for path in _candidates(backups):
        if path == destination:
            continue
        try:
            with contextlib.closing(
                sqlite3.connect(file_uri(path, "ro", immutable=True), uri=True)
            ) as other:
                if owner_identity(other) != owner:
                    continue
                earlier = other.execute("PRAGMA user_version").fetchone()[0] < schema
                # The companion directory may since have been replaced or
                # mixed with personal files. Never recursively remove either.
                check_picture_links(other, images_beside(path))
        except OSError, RuntimeError, sqlite3.Error, ValueError:
            continue
        label = snapshot_label(os.path.basename(path), backups.prefix)
        way_back = retention.upgrades and (
            (earlier and not earlier_kept)
            or (label not in labels and os.path.getmtime(path) > recent)
        )
        earlier_kept = earlier_kept or earlier
        labels.add(label)
        if kept < retention.copies or way_back:
            kept += 1
        else:
            os.remove(path)
            shutil.rmtree(images_beside(path), ignore_errors=True)


def integrity_check(conn: sqlite3.Connection, *, source: str) -> None:
    result = str(conn.execute("PRAGMA integrity_check").fetchone()[0])
    if result != "ok":
        raise RuntimeError(f"{source} integrity check failed: {result}")


def logical_identity(conn: sqlite3.Connection) -> str:
    """Hash the complete logical store, independent of SQLite page layout."""

    digest = sha256()
    cursor = conn.cursor()
    cursor.row_factory = None
    version = cursor.execute("PRAGMA user_version").fetchone()[0]
    digest.update(f"schema {version}\n".encode())
    # VACUUM can reorder declarations. Compare the DDL, not the creation order
    # or page numbers. The digest is local to one verification, never persisted.
    schema = cursor.execute(
        "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name"
    ).fetchall()
    for definition in schema:
        digest.update(repr(definition).encode())
        digest.update(b"\n")
    for kind, name, _sql in schema:
        if kind != "table":
            continue
        digest.update(f"table {name!r}\n".encode())
        identifier = name.replace('"', '""')
        # iterdump uses SQLite quote(), which drops everything after a NUL
        # in TEXT. Tuple repr preserves the types, escapes and full contents
        # of SQLite values. Avoid a covering index changing the scan order.
        query = f'SELECT * FROM main."{identifier}" NOT INDEXED'  # noqa: S608 - quoted catalog name
        for row in cursor.execute(query):
            digest.update(repr(row).encode())
            digest.update(b"\n")
    return digest.hexdigest()


def snapshot_identity(path: str) -> str:
    """Integrity-check one snapshot file and hash what it logically holds."""

    snapshot = sqlite3.connect(file_uri(path, "ro", immutable=True), uri=True)
    try:
        integrity_check(snapshot, source="snapshot")
        return logical_identity(snapshot)
    finally:
        snapshot.close()


#: What a snapshot that failed verification is renamed with. No reuse or
#: retention pattern matches it, so it stays until a person removes it.
UNVERIFIED_SUFFIX = ".unverified"


def set_aside(path: str) -> None:
    """Rename one snapshot out of reuse and retention, keeping every byte."""

    pictures = images_beside(path)
    suffix = UNVERIFIED_SUFFIX
    # POSIX rename replaces a file at the destination. A retry can have the
    # same name as an earlier failed repair. Keep its database and images paired.
    if os.path.lexists(path + suffix) or os.path.lexists(pictures + suffix):
        suffix = f".{uuid.uuid4().hex}{UNVERIFIED_SUFFIX}"
    try:
        os.rename(path, path + suffix)
    except OSError:
        # Left in place it is still older than the fresh copy taken next, so
        # the next open reuses that one instead.
        return
    if os.path.isdir(pictures):
        try:
            os.rename(pictures, pictures + suffix)
        except OSError:
            pass


def verified_snapshot(
    conn: sqlite3.Connection,
    label: str,
    *,
    locate: Callable[[], BackupLocation],
    timings: dict[str, float] | None = None,
) -> tuple[str, str]:
    """Name one recovery point that holds exactly this logical source.

    A refused migration leaves its snapshot behind so an immediate retry reuses
    the same recovery point instead of stacking copies. The owner may keep
    working with the previous build in between, though, and then that copy names
    a store that no longer exists: restoring it would undo everything done since.
    So a snapshot is reused only while it still matches, the older copy stays on
    disk under the directory's retention, and this attempt takes its own.

    A reusable snapshot that cannot be read at all -- half a file from a
    process killed during `VACUUM INTO` -- is set aside under `*.unverified`
    and this attempt takes its own. Renamed rather than deleted, because a
    recovery point is never removed on a guess; renamed rather than left,
    because it would otherwise be found as reusable at every later open and
    stop each of them.

    Every other writer waits until the copy is checked, since a migration rewrites
    next exactly what its recovery point holds. A store others go on writing to takes
    `live_snapshot`.

    `timings`, when given, receives the seconds each part took: reading the source's
    identity, the copy itself, and the copy's check.
    """

    clock = _Clock(timings)
    backups = locate()
    with _writes_held(conn, backups):
        names = _required_pictures(conn, backups.images)
        source_identity = _source_identity(conn, clock)
        reusable = _reusable(backups, label, source_identity, clock)
        if reusable is not None:
            return reusable, source_identity
        with clock("vacuum_into"):
            destination = _snapshot(conn, backups, label, names)
        _prove(destination, source_identity, clock)
        _rotate(conn, backups, destination, UPGRADES)
        return destination, source_identity


def live_snapshot(
    conn: sqlite3.Connection,
    label: str,
    *,
    locate: Callable[[], BackupLocation],
    check_foreign_keys: bool = False,
    retention: Retention = UPGRADES,
) -> str:
    """`verified_snapshot` of a store others go on writing to, whose writers barely wait.

    Reading and hashing a store of a gigabyte takes over a minute, and a write waits
    five seconds before it is refused. So the copy is of one moment: a read transaction
    of `conn` holds it while the rows are hashed and copied, which a journal in WAL mode
    lets others write beside. The writers wait only while that moment is taken and its
    pictures, files no transaction holds, are copied. `VACUUM INTO` cannot run inside a
    transaction, so SQLite's own page copy takes the rows.
    """

    clock = _Clock(None)
    backups = locate()
    destination = _destination(backups, label)
    try:
        with read_snapshot(conn):
            with _writes_held(conn, backups):
                names = _required_pictures(conn, backups.images)
                _place_pictures(backups, destination, names)
            source_identity = _source_identity(conn, clock, check_foreign_keys=check_foreign_keys)
            reusable = _reusable(backups, label, source_identity, clock)
            if reusable is not None:
                shutil.rmtree(images_beside(destination), ignore_errors=True)
                return reusable
            with contextlib.closing(sqlite3.connect(destination)) as copy:
                conn.backup(copy)
                # The header still names the source's journal, which a copy has none of.
                copy.execute("PRAGMA journal_mode=DELETE")
        verify_pictures(destination)
    except BaseException:
        if os.path.exists(destination):
            set_aside(destination)
        else:
            shutil.rmtree(images_beside(destination), ignore_errors=True)
        raise
    _prove(destination, source_identity, clock)
    _rotate(conn, backups, destination, retention)
    return destination


def _source_identity(
    conn: sqlite3.Connection, clock: _Clock, *, check_foreign_keys: bool = False
) -> str:
    with clock("source_identity"):
        integrity_check(conn, source="source store")
        # A daily restore needs a usable store on its own. A pre-migration
        # copy must preserve the earlier generation exactly, before repair.
        if check_foreign_keys and conn.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("source store failed the foreign key check")
        return logical_identity(conn)


def _reusable(
    backups: BackupLocation, label: str, source_identity: str, clock: _Clock
) -> str | None:
    """The newest copy under this label, when it still holds this source."""

    candidates = _candidates(backups, label)
    if not candidates:
        return None
    try:
        with clock("snapshot_identity"):
            if snapshot_identity(candidates[0]) != source_identity:
                return None
            verify_pictures(candidates[0])
    except OSError, sqlite3.Error, RuntimeError:
        set_aside(candidates[0])
        return None
    return candidates[0]


def _prove(destination: str, source_identity: str, clock: _Clock) -> None:
    try:
        with clock("snapshot_identity"):
            if snapshot_identity(destination) != source_identity:
                raise RuntimeError("snapshot does not match the exact logical source store")
    except BaseException:
        set_aside(destination)
        raise


class _Clock:
    """Adds the seconds of each timed part to a caller's dict, or does nothing without one."""

    def __init__(self, timings: dict[str, float] | None) -> None:
        self.timings = timings

    @contextlib.contextmanager
    def __call__(self, name: str) -> Iterator[None]:
        start = time.perf_counter()
        try:
            yield
        finally:
            if self.timings is not None:
                self.timings[name] = self.timings.get(name, 0.0) + round(
                    time.perf_counter() - start, 6
                )
