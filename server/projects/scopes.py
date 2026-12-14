"""Attachable database files, so unrelated work can live in unrelated stores.

One store per scope: personal, work, or a project file kept beside the
repository it belongs to. A card lives in exactly one file — federation is a
read-time union, never a write path, so there is no dual write to reconcile and
detaching a file simply removes its scope from every view (ADR 0008, decision 5).

Work-scope data may fall under an NDA or contain personal data, which is why
this is file-level separation the owner can physically detach rather than a flag
inside one shared database.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import sqlite3
import time
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

from .. import atomic_files, store_guard, store_lock
from ..sqlite_uri import file_uri
from ..store_identity import metadata as store_metadata
from ..store_identity.primitives import ContractError
from ..store_identity.refs import validate_data_scope_id

REGISTRY_NAME = "scopes.json"
# The store that existed before federation. It is always present, always first,
# and is never migrated: it simply becomes the first scope.
PRIMARY_SCOPE = "personal"
NAME_PATTERN = re.compile(r"^[a-z][a-z0-9-]{0,31}$")
DEFAULT_STREAM_RETENTION_DAYS = 14
# How long an attach or a detach waits for another one to finish changing the list.
# Each change takes well under a second, so only a holder that is stuck is waited out
# this long, and the change that gave up says it may be tried again.
REGISTRY_CHANGE_WAIT_SECONDS = 5.0
# How long an attach, holding the list, waits for one file it reads the store of. A file
# that stays locked longer is taken as unreadable, so one busy file does not make every
# other attach or detach give up.
IDENTITY_READ_WAIT_SECONDS = 0.5
# How long all the reads of one attach may take together, well under
# `REGISTRY_CHANGE_WAIT_SECONDS`, so several busy files cannot add up to that wait either.
# A file left unread when it runs out is taken as unreadable.
IDENTITY_READS_BUDGET_SECONDS = 1.0


class ScopeError(ValueError):
    """The registry, or a requested scope, cannot be used as asked."""


def _state_directory(primary_db: str) -> str:
    return os.path.dirname(os.path.abspath(primary_db))


def registry_path(primary_db: str) -> str:
    return os.path.join(_state_directory(primary_db), REGISTRY_NAME)


def _validate_entry(entry: object) -> dict:
    if not isinstance(entry, dict):
        raise ScopeError("a scope entry must be an object")
    name = str(entry.get("name", "")).strip().lower()
    if NAME_PATTERN.fullmatch(name) is None:
        raise ScopeError(f"scope name {name!r} must be lowercase letters, digits and dashes")
    path = str(entry.get("path", "")).strip()
    if not path or not os.path.isabs(path):
        raise ScopeError(f"scope {name!r} needs an absolute database path")
    retention = entry.get("stream_retention_days", DEFAULT_STREAM_RETENTION_DAYS)
    if type(retention) is not int or retention < 0:
        raise ScopeError(f"scope {name!r} retention must be a nonnegative integer")
    validated = {
        "name": name,
        "path": os.path.abspath(path),
        "stream_retention_days": retention,
        "label": str(entry.get("label", "")).strip()[:60] or name,
    }
    # What `attach` recorded of the file's store, in three states: no key, the entry was
    # written before records existed or saved by a build that drops them; null, the file
    # could not be read when it was attached; an identity, the store it carried then. A
    # value that is no identity, as a hand edit may leave, counts as no key.
    if "data_scope_id" in entry:
        recorded = entry["data_scope_id"]
        if recorded is None:
            validated["data_scope_id"] = None
        else:
            with contextlib.suppress(ContractError):
                validated["data_scope_id"] = validate_data_scope_id(recorded)
    return validated


def primary_scope(primary_db: str) -> dict:
    """The primary store's scope, the one `load` lists first."""
    return {
        "name": PRIMARY_SCOPE,
        "path": os.path.abspath(primary_db),
        "stream_retention_days": DEFAULT_STREAM_RETENTION_DAYS,
        "label": PRIMARY_SCOPE,
        "primary": True,
    }


def load(primary_db: str) -> list[dict]:
    """Every scope, primary first. A missing registry means only the primary."""
    primary = primary_scope(primary_db)
    primary_path = primary["path"]
    path = registry_path(primary_db)
    if not os.path.isfile(path):
        return [primary]
    try:
        with open(path, encoding="utf-8") as handle:
            document = json.load(handle)
    except (OSError, json.JSONDecodeError) as error:
        raise ScopeError(f"cannot read the scope registry: {error}") from error
    if not isinstance(document, dict) or not isinstance(document.get("scopes"), list):
        raise ScopeError("the scope registry must be an object with a scopes array")
    entries = [_validate_entry(item) for item in document["scopes"]]
    names = {PRIMARY_SCOPE}
    paths = {primary_path.lower()}
    scopes = [primary]
    for entry in entries:
        if entry["name"] in names:
            raise ScopeError(f"duplicate scope name {entry['name']!r}")
        if entry["path"].lower() in paths:
            raise ScopeError(f"scope {entry['name']!r} points at an already attached file")
        names.add(entry["name"])
        paths.add(entry["path"].lower())
        entry["primary"] = False
        scopes.append(entry)
    return scopes


def save(primary_db: str, scopes: list[dict]) -> str:
    """Write the non-primary scopes; the primary is implicit, never listed."""
    payload = {
        "scopes": [
            {
                "name": scope["name"],
                "path": scope["path"],
                "label": scope.get("label", scope["name"]),
                "stream_retention_days": scope.get(
                    "stream_retention_days", DEFAULT_STREAM_RETENTION_DAYS
                ),
                **({"data_scope_id": scope["data_scope_id"]} if "data_scope_id" in scope else {}),
            }
            for scope in scopes
            if scope["name"] != PRIMARY_SCOPE
        ]
    }
    path = registry_path(primary_db)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    atomic_files.write(path, text.encode("utf-8"))
    return path


@contextlib.contextmanager
def _changing(primary_db: str) -> Iterator[None]:
    """Hold the list of attached stores for one change: its read, its check and its write.

    A change writes the whole list it read, so two changes that both read it before
    either wrote would leave only the later one's. The lock is the operating system's,
    on a file beside the list, so it goes with a process however that process ends;
    readers take no lock, since the list is always replaced whole.
    """

    path = registry_path(primary_db)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    lock_path = os.path.join(os.path.dirname(path), f".{REGISTRY_NAME}.lock")
    deadline = time.monotonic() + REGISTRY_CHANGE_WAIT_SECONDS
    with open(lock_path, "a+b") as handle:
        while not store_lock.try_lock(handle):
            if time.monotonic() >= deadline:
                raise ScopeError(
                    "another attach or detach is changing the attached stores; try again"
                )
            time.sleep(0.05)
        try:
            yield
        finally:
            store_lock.unlock(handle)


def attach(primary_db: str, name: str, path: str, label: str = "") -> list[dict]:
    """Add a file to the list, recording the store it carries now where that is certain.

    The record is what `place` reads a store by. A file's content cannot tell a copy from
    the store it was taken from, so a record is made only where the choice is unambiguous:

    - A file that carries the identity of a store already on the list -- the main store,
      an entry that records it, or a readable entry that records none -- is refused: one of
      the two is a copy, and the refusal names the other without saying which.
    - The new file records its store only while every file the list holds without a
      record (no key) and the main store can be read now: one of those could be the store
      it was copied from. Otherwise it is saved without a record, and the order of the
      list decides between it and such a store. A file that cannot be read itself records
      null, and a null entry holds back no later attach.
    - Under the same condition, an entry that records no store gains the record of the
      store its file carries when no other file on the list carries that store; two files
      with one identity both stay without a record, and the list's order decides.

    Only the new file, the main store and the entries that record no store are opened, in
    that order, each with a short wait (`IDENTITY_READ_WAIT_SECONDS`) and all within one
    budget (`IDENTITY_READS_BUDGET_SECONDS`), so locked files are taken as unreadable
    rather than holding the list for others.
    """

    entry = _validate_entry({"name": name, "path": path, "label": label})
    if entry["name"] == PRIMARY_SCOPE:
        raise ScopeError(f"{PRIMARY_SCOPE!r} is the primary scope and is always attached")
    with _changing(primary_db):
        scopes = load(primary_db)
        if any(scope["name"] == entry["name"] for scope in scopes):
            raise ScopeError(f"scope {entry['name']!r} is already attached")
        if any(scope["path"].lower() == entry["path"].lower() for scope in scopes):
            raise ScopeError("that database file is already attached under another name")
        deadline = time.monotonic() + IDENTITY_READS_BUDGET_SECONDS

        def read(scope: dict) -> str | None:
            left = deadline - time.monotonic()
            return None if left <= 0 else _identity(scope, min(IDENTITY_READ_WAIT_SECONDS, left))

        identity = read(entry)
        primary_identity = read(scopes[0])
        # Each store on the list and the first file it is known to be read from.
        holders: dict[str, dict] = {}
        if primary_identity is not None:
            holders[primary_identity] = scopes[0]
        for scope in scopes[1:]:
            if scope.get("data_scope_id"):
                holders.setdefault(scope["data_scope_id"], scope)
        recorded = set(holders)
        unrecorded = [
            (scope, read(scope)) for scope in scopes[1:] if not scope.get("data_scope_id")
        ]
        # A file that cannot be read now and was never looked at may be the store any
        # readable file was copied from, and so may the main store.
        certain = primary_identity is not None and not any(
            found is None and "data_scope_id" not in scope for scope, found in unrecorded
        )
        carriers: dict[str, list[dict]] = {}
        for scope, found in unrecorded:
            if found is not None:
                carriers.setdefault(found, []).append(scope)
                holders.setdefault(found, scope)
        if certain:
            for found, carrying in carriers.items():
                if len(carrying) == 1 and found not in recorded:
                    carrying[0]["data_scope_id"] = found
        if identity is not None and identity in holders:
            raise ScopeError(
                "that database file "
                + _same_store(holders[identity], "and one store is read from one file")
            )
        if identity is None:
            entry["data_scope_id"] = None
        elif certain:
            entry["data_scope_id"] = identity
        entry["primary"] = False
        scopes.append(entry)
        save(primary_db, scopes)
    return scopes


def detach(primary_db: str, name: str) -> list[dict]:
    """Remove a scope from every view. The file itself is left untouched."""
    name = str(name).strip().lower()
    if name == PRIMARY_SCOPE:
        raise ScopeError(f"{PRIMARY_SCOPE!r} is the primary scope and cannot be detached")
    with _changing(primary_db):
        scopes = load(primary_db)
        remaining = [scope for scope in scopes if scope["name"] != name]
        if len(remaining) == len(scopes):
            raise ScopeError(f"no attached scope named {name!r}")
        save(primary_db, remaining)
    return remaining


def find(primary_db: str, name: str) -> dict:
    name = str(name).strip().lower() or PRIMARY_SCOPE
    for scope in load(primary_db):
        if scope["name"] == name:
            return scope
    raise ScopeError(f"no attached scope named {name!r}")


def open_readonly(scope: dict, wait: float = 5.0) -> sqlite3.Connection:
    """Read a scope without creating or upgrading it, waiting up to `wait` seconds for a lock.

    A file that is missing or not a board store is reported by the caller as an
    unavailable scope, never as a crash: an external drive can be unplugged.
    """
    if not os.path.isfile(scope["path"]):
        raise ScopeError(f"scope {scope['name']!r} file is not present: {scope['path']}")
    if store_guard.is_protected(scope["path"]):
        raise ScopeError(f"scope {scope['name']!r} names the protected store")
    connection = sqlite3.connect(file_uri(scope["path"], "ro"), uri=True, timeout=wait)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("SELECT 1 FROM planning_spaces LIMIT 1")
    except sqlite3.Error as error:
        connection.close()
        raise ScopeError(f"scope {scope['name']!r} is not a Valkama store: {error}") from error
    return connection


READ = "read"
UNREADABLE = "unreadable"
SET_ASIDE = "set_aside"
REPLACED = "replaced"


@dataclass(frozen=True)
class Placement:
    """Whether one file on the list is read, and if not, why.

    `status` is `READ`; `UNREADABLE`, the file named no store when it was looked at;
    `SET_ASIDE`, it carries the store `holder` is read from; or `REPLACED`, it
    carries another store than the one recorded when it was attached.
    """

    status: str
    holder: dict | None = None


def place(observed: Sequence[tuple[dict, str | None]]) -> list[Placement]:
    """Which file each store is read from, for the scopes in `load`'s order.

    `observed` pairs each scope with the identity its file carries now, or None when it
    could not be read. One identity is one store, read from one file, its authority: the
    main store for its own identity; else the first entry that recorded the identity when
    it was attached (`attach`), readable now or not; else, among entries that record
    none, the first whose file carries it. Every other file carrying the identity is set
    aside: usually a copy -- `store.copy_store` makes one, identity and all -- though the
    files cannot tell which one is. A file is never read in place of an entry that recorded
    its store, even while that entry's file cannot be read; the main store stands for its
    store only while its identity is read, so a caller that reads it from the open main
    store, as routing does, never reads another file in its place.
    A file that carries another store than the one it recorded was replaced, and is read
    as neither. Every reader of the list -- the planning reads, the listing and the
    search across scopes -- places its files here, so each sets aside the same ones.
    """

    authority: dict[str, dict] = {}
    for scope, identity in observed:
        if scope.get("primary") and identity is not None:
            authority.setdefault(identity, scope)
    for scope, _now in observed:
        recorded = None if scope.get("primary") else scope.get("data_scope_id")
        if recorded:
            authority.setdefault(recorded, scope)
    placements: list[Placement] = []
    for scope, identity in observed:
        recorded = None if scope.get("primary") else scope.get("data_scope_id")
        if identity is None:
            placements.append(Placement(UNREADABLE))
        elif recorded and identity != recorded:
            placements.append(Placement(REPLACED))
        else:
            holder = authority.setdefault(identity, scope)
            placements.append(Placement(READ) if holder is scope else Placement(SET_ASIDE, holder))
    return placements


def placement_detail(scope: dict, placement: Placement) -> str:
    """What a file `place` does not read is, for a person, naming the file read instead.

    A set-aside file is not called a copy: an original attached while it could not be read
    can be set aside behind a copy attached while it still could not be, and nothing in the
    files tells the two apart. So the detail names the entry read instead and, where that
    entry can be detached, says what to do if it is the copy.
    """
    if placement.status == SET_ASIDE and placement.holder is not None:
        return _same_store(placement.holder, "which is read instead")
    return f"the file holds another store than the one attached as {scope['name']!r}, not read"


def _same_store(holder: dict, then: str) -> str:
    """That a file carries the store `holder` is read from, without saying which is a copy.

    The main store cannot be detached, so only an attached entry gets the advice.
    """
    if holder.get("primary"):
        return f"carries the same store as the main store {holder['name']!r}, {then}"
    name = repr(holder["name"])
    return f"carries the same store as {name}, {then}; if {name} is the copy, detach it"


def _identity(scope: dict, wait: float = 5.0) -> str | None:
    """The `data_scope_id` the store a scope names carries, or None when it names none.

    A file that is missing, is not a store, holds no identity or stays locked longer than
    `wait` seconds names none, so nothing can be compared with it.
    """

    try:
        connection = open_readonly(scope, wait)
    except ScopeError, sqlite3.Error:
        return None
    try:
        return identity_in(connection)
    finally:
        connection.close()


def identity_in(connection: sqlite3.Connection) -> str | None:
    """The `data_scope_id` an open store carries, or None when it holds no identity."""

    try:
        return str(store_metadata.read_store_metadata(connection)["data_scope_id"])
    except sqlite3.Error, ContractError:
        return None


def data_scope_ids(primary_db: str) -> tuple[frozenset[str], int]:
    """The stores the planning reads answer from, and how many listed stores they cannot read.

    The files are placed as the planning reads place them (`place`): a copy of a store
    adds nothing, and the store a replaced file recorded, like one whose file cannot be
    opened, names no identity to compare a binding with. The count is what a caller
    reports beside a binding it cannot place.
    """

    try:
        scopes = load(primary_db)
    except ScopeError:
        return frozenset(), 1
    observed = [(scope, _identity(scope)) for scope in scopes]
    placements = place(observed)
    known = {
        identity
        for (_scope, identity), placement in zip(observed, placements, strict=True)
        if placement.status == READ and identity is not None
    }
    unreadable = sum(placement.status in (UNREADABLE, REPLACED) for placement in placements)
    return frozenset(known), unreadable


def qualified(scope_name: str, reference: str) -> str:
    """A work item identity that stays unique once two stores are read together."""
    return f"{scope_name}#{reference}"


def split_qualified(value: str) -> tuple[str, str]:
    scope_name, separator, raw = str(value).partition("#")
    if not separator or not raw.strip():
        raise ScopeError(f"{value!r} is not a scope-qualified work item reference")
    return scope_name.strip().lower(), raw.strip().upper()
