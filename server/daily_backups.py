"""One verified recovery point when a day has passed, regardless of missed runs."""

from __future__ import annotations

import contextlib
import datetime as dt
import json
import sqlite3
from pathlib import Path
from typing import Any

from . import atomic_files, store, store_backups, store_guard, store_lock, utc
from .hooks.light import UnwritableError, open_light
from .ops import configuration

INTERVAL = dt.timedelta(days=1)
#: The days one can go back.
_KEPT = store_backups.Retention(5, upgrades=False)
_RESTORE = "docs/guides/store-upgrades.md"
_ERRORS = (OSError, RuntimeError, sqlite3.Error, ValueError)


def enabled() -> bool:
    return configuration.configured("daily_backups") == "on"


def _folder(path: str) -> Path:
    store_guard.check(path)
    # Two database files in the same directory must never retire one another's copies.
    return Path(store.backup_location(path).directory) / "daily" / Path(path).name


def _previous(folder: Path) -> dict[str, Any]:
    try:
        data = json.loads((folder / "status.json").read_bytes())
    except FileNotFoundError, ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _report(path: str, folder: Path, now: dt.datetime) -> dict[str, Any]:
    previous = _previous(folder)
    name = previous.get("snapshot")
    stamp = previous.get("verified_at")
    elapsed = None
    failure = None
    if (
        isinstance(stamp, str)
        and isinstance(name, str)
        and store_backups.snapshot_label(name, store.DATA_PREFIX) == "daily"
        and store_backups.standalone(folder / name)
    ):
        with contextlib.suppress(ValueError, TypeError):
            age = now - utc.parse(stamp)
            snapshot = str(folder / name)
            try:
                # The same path can now hold a different store. A previous owner's
                # timestamp must never postpone the replacement's first backup.
                with store.read_only(path, immutable=not Path(path + "-wal").exists()) as live:
                    store.refuse_another_generation(live)
                    owner = store_backups.owner_identity(live)
                    version = live.execute("PRAGMA user_version").fetchone()[0]
                with store.read_only(snapshot, immutable=True) as conn:
                    if (
                        store_backups.owner_identity(conn) == owner
                        and conn.execute("PRAGMA user_version").fetchone()[0] == version
                    ):
                        store.refuse_another_generation(conn)
                        elapsed = age
                        store_backups.check_picture_links(
                            conn, store_backups.images_beside(snapshot)
                        )
                    else:
                        previous = {}
            except _ERRORS as error:
                failure = f"Last recovery point unavailable: {error}"
    return {
        "directory": str(folder),
        "snapshot": name if elapsed is not None else None,
        "verified_at": stamp if elapsed is not None else None,
        "due": failure is not None
        or elapsed is None
        or elapsed < dt.timedelta()
        or elapsed >= INTERVAL,
        "missed": previous.get("missed", 0),
        "error": failure or previous.get("error"),
        "restore": _RESTORE,
    }


def status(path: str) -> dict[str, Any]:
    """Match the last check to the store read-only, without hashing file contents."""

    return _report(path, _folder(path), utc.now())


def run(path: str, *, force: bool = False, now: dt.datetime | None = None) -> dict[str, Any]:
    """Serialize the due check and publication with other listeners and the CLI."""

    if not Path(path).is_file():
        raise FileNotFoundError("no existing store to back up")
    folder = _folder(path)
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / "daily.lock").open("a+b") as handle:
        if not store_lock.try_lock(handle):
            raise RuntimeError("another backup is in progress")
        try:
            return _run_locked(path, folder, now or utc.now(), force=force)
        finally:
            store_lock.unlock(handle)


def _run_locked(path: str, folder: Path, now: dt.datetime, *, force: bool) -> dict[str, Any]:
    report = _report(path, folder, now)
    if not force and not report["due"]:
        return report
    location = store.backup_location(path)._replace(directory=str(folder))
    try:
        try:
            connection = open_light(path, store.STORE_SCHEMA_VERSION)
        except UnwritableError as error:
            raise RuntimeError(f"cannot open the store: {error}") from error
        with contextlib.closing(connection) as conn:
            snapshot, _ = store_backups.verified_snapshot(
                conn,
                "daily",
                locate=lambda: location,
                check_foreign_keys=True,
                retention=_KEPT,
            )
        previous = report["verified_at"]
        periods = (now - utc.parse(previous)) // INTERVAL if previous else 0
        report.update(
            snapshot=Path(snapshot).name,
            verified_at=now.isoformat(),
            missed=max(0, periods - 1),
            due=False,
            error=None,
        )
    except _ERRORS as error:
        report["error"] = f"{type(error).__name__}: {error}"
        raise
    finally:
        atomic_files.write(folder / "status.json", json.dumps(report).encode(), mode=0o600)
    return report
