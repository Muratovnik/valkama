"""Per-recipient evidence for messages selected for a wake or written to a client hook."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path

from .. import atomic_files
from ..store_identity.metadata import ScopeError, read_store_metadata
from . import marks

# A late queue result cannot replace evidence from the receiving hook.
_PRIORITY = {
    "queue_failed": 0,
    "queue_uncertain": 1,
    "queued": 2,
    "hook_excerpt": 3,
    "hook_output": 4,
}
_REFERENCE = re.compile(r"[A-Z][A-Z0-9]{1,7}-[1-9][0-9]{0,8}")


def _key(*parts: object) -> str:
    return hashlib.sha256(json.dumps(parts, ensure_ascii=True).encode("ascii")).hexdigest()


def _folder(store: str, address: str) -> Path:
    return Path(marks.directory(store)) / "receipts" / _key(os.path.basename(store), address)


def _addresses(
    conn: sqlite3.Connection, sources: Iterable[tuple[str, int]]
) -> dict[tuple[str, int], str]:
    """Bind a receipt to the original record even if SQLite reuses a deleted rowid."""
    pairs = set(sources)
    if not pairs:
        return {}
    found: dict[tuple[str, int], str] = {}
    try:
        scope = read_store_metadata(conn)["data_scope_id"]
        for kind, query in (
            (
                "comment",
                "SELECT id, work_item_id, created_at, call_id, author, body, report"
                " FROM work_item_comments WHERE id IN (SELECT value FROM json_each(?))",
            ),
            (
                "event",
                "SELECT id, work_item_id, created_at, call_id, author, action, detail"
                " FROM work_item_events WHERE id IN (SELECT value FROM json_each(?))",
            ),
        ):
            ids = [identity for table, identity in pairs if table == kind]
            if ids:
                for row in conn.execute(query, (json.dumps(ids),)):
                    found[kind, row[0]] = _key(scope, kind, *row)
    except sqlite3.Error, ScopeError:
        # An older attached store may lack an identity. Never guess from its path.
        return {}
    return found


def bind(conn: sqlite3.Connection, entries: Iterable[dict]) -> None:
    """Capture identities in the same snapshot as the notice, before any delayed output."""
    pending = [(source, entry) for entry in entries if (source := _source(entry))]
    addresses = _addresses(conn, (source for source, _ in pending))
    for source, entry in pending:
        if address := addresses.get(source):
            entry["_receipt"] = address


def read(
    conn: sqlite3.Connection, store: str, sources: Iterable[tuple[str, int]]
) -> dict[tuple[str, int], list[dict]]:
    if not store:
        return {}
    return {
        key: rows
        for key, address in _addresses(conn, sources).items()
        if (rows := _read(_folder(store, address)))
    }


def _source(event: dict) -> tuple[str, int] | None:
    kind = event["kind"]
    if kind in {"comment", "reply", "report"}:
        address = "comment", event.get("comment_id")
    elif kind == "mentioned" or kind.startswith("question_"):
        address = "event", event.get("event_id")
    else:
        return None
    if type(address[1]) is not int or not isinstance(event.get("at"), str):
        return None
    return address[0], address[1]


def record(
    store: str,
    client: str,
    session: str,
    agent: str | None,
    shown: list[tuple[str, str, dict]],
    state: str,
) -> None:
    """Persist the address, recipient and observed stage without copying quoted words."""

    at = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    for reference, _title, event in shown:
        address = event.get("_receipt")
        if not address:
            continue
        observed = "hook_excerpt" if state == "hook_output" and event.get("cut") else state
        row = {
            "state": observed,
            "client": client,
            "session": session,
            "agent": agent,
            "reference": reference,
            "at": at,
        }
        directory = _folder(store, address)
        path = directory / (_key(client, session, agent, reference, observed) + ".json")
        try:
            directory.mkdir(parents=True, exist_ok=True)
            if not path.exists():
                atomic_files.write(path, json.dumps(row).encode("ascii"), mode=0o600)
        except OSError:
            # Missing evidence remains unknown. The client's work can continue.
            continue


def _load(path: str) -> dict | None:
    """Skip a damaged receipt without invalidating the rest of the work item."""

    try:
        with open(path, "rb") as stream:
            raw = stream.read(4097)
        if len(raw) > 4096:
            return None
        row = json.loads(raw)
        if not isinstance(row, dict) or set(row) != {
            "state",
            "client",
            "session",
            "agent",
            "reference",
            "at",
        }:
            return None
        if row["client"] not in ("claude", "codex") or row["state"] not in _PRIORITY:
            return None
        names = [row["session"]]
        if row["agent"] is not None:
            names.append(row["agent"])
        if not all(isinstance(name, str) and 0 < len(name) <= 128 for name in names):
            return None
        at = row["at"]
        if not _REFERENCE.fullmatch(row["reference"]) or not re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{8,24}Z", at
        ):
            return None
        datetime.fromisoformat(at)
        return row
    except AttributeError, OSError, RecursionError, TypeError, ValueError:
        return None


def _read(directory: Path) -> list[dict]:
    """The strongest observed stage per recipient and target item for this immutable record."""

    found: dict[tuple, dict] = {}
    try:
        with os.scandir(directory) as entries:
            for item in entries:
                if not item.name.endswith(".json") or not item.is_file(follow_symlinks=False):
                    continue
                row = _load(item.path)
                if row is None:
                    continue
                key = (row["client"], row["session"], row["agent"] or "", row["reference"])
                if key not in found or _PRIORITY[row["state"]] > _PRIORITY[found[key]["state"]]:
                    found[key] = row
    except OSError:
        return []
    return [found[key] for key in sorted(found)]
