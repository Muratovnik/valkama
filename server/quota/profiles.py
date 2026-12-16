"""Local display names for quota identities. Never use a reset to identify a person."""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from uuid import UUID

from .. import atomic_files, store_guard
from ..ops import configuration
from ..store_identity import metadata
from . import names


def _label(value: object) -> str:
    if not isinstance(value, str) or "@" in value:
        return ""
    label = names.clean(value)
    return label if label.isprintable() and len(label) <= names.MAX_NAME_LENGTH else ""


def _profile() -> dict[str, str]:
    directory = os.environ.get("CLAUDE_CONFIG_DIR")
    path = (Path(directory).expanduser() if directory else Path.home()) / ".claude.json"
    if path.is_symlink() or not path.is_file():
        return {}
    with path.open("rb") as source:
        data = json.loads(source.read(8 * 1024 * 1024))
    profile = data.get("oauthAccount") if isinstance(data, dict) else None
    if not isinstance(profile, dict):
        return {}
    org, user = profile.get("organizationUuid"), profile.get("accountUuid")
    if not isinstance(org, str) or not isinstance(user, str):
        return {}
    if str(UUID(org)) != org or str(UUID(user)) != user:
        return {}
    return {
        org: _label(profile.get("organizationName")),
        f"{org}/{user}": _label(profile.get("displayName")) or _label(profile.get("fullName")),
    }


def observe(conn: sqlite3.Connection, *, expected: str | None = None) -> dict[str, str]:
    """Remember a current profile only for known keys in this primary store.

    The cache is disposable. A missing profile, corrupt cache or failed write
    must never interrupt a session or make the owner's aliases unavailable.
    """
    result: dict[str, str] = {}
    try:
        if not metadata.database_file(conn):
            return {}
        scope = metadata.read_store_metadata(conn)
        if not scope["is_primary"] or not scope["is_writable"]:
            return {}
        known: set[str] = set()
        for org, user in conn.execute("SELECT organization, account_uuid FROM quota_accounts"):
            known.update((org, f"{org}/{user}"))
        if not known:
            return {}
        directory = Path(configuration.config_path()).parent
        store_guard.check(str(directory / "valkama.sqlite3"))
        cache = directory / f"{scope['data_scope_id']}.profiles"
        if cache.is_symlink():
            return {}
        before = atomic_files.contents(cache)
        if before:
            try:
                stored = json.loads(before)
            except ValueError, RecursionError:
                stored = None
            if isinstance(stored, dict):
                result = {k: label for k in known if (label := _label(stored.get(k)))}
        current = _profile()
        if expected is not None and expected not in current:
            return result
        fresh = {k: v for k, v in current.items() if k in known and v}
        if fresh and not fresh.items() <= result.items():
            result.update(fresh)
            if directory.is_dir():
                atomic_files.replace_checked(cache, before, json.dumps(result).encode())
    except OSError, ValueError, RuntimeError, sqlite3.Error:
        pass
    return result
