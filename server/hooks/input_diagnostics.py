"""The last rejected lifecycle input per supported client, alongside its own store.

Only contract names are written. A rejection is diagnostic evidence and can never
create a session. The doctor reads these small files without starting a client.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from pathlib import Path

from .. import atomic_files
from . import normalize

REASONS = frozenset({"unsupported", "invalid-json", "event-mismatch", "session-id"})
OTHER = "unrecognized"


def issue(client: str, event: str, payload: dict | None) -> str | None:
    if client not in normalize.CLIENT_EVENTS:
        return None
    if event not in normalize.CLIENT_EVENTS[client]:
        return "unsupported"
    if payload is None:
        return "invalid-json"
    declared = payload.get("hook_event_name")
    if declared is not None and declared != normalize.LIFECYCLE_EVENTS[event][0]:
        return "event-mismatch"
    if not normalize.session_id(payload):
        return "session-id"
    return None


def _path(store: str, client: str) -> Path:
    return Path(f"{store}.{client}-hook-input")


def remember(client: str, event: str, reason: str) -> None:
    from . import notify

    store, _ = notify.settings()
    if (
        not store
        or not os.path.isfile(store)
        or client not in normalize.CLIENT_EVENTS
        or reason not in REASONS
    ):
        return
    label = event if event in normalize.LIFECYCLE_EVENTS else OTHER
    atomic_files.write(
        _path(store, client), f"{label} {reason}\n".encode("ascii"), mode=0o600, durable=False
    )


def recent(store: str, client: str, days: int) -> tuple[str, str, str] | None:
    if client not in normalize.CLIENT_EVENTS:
        return None
    try:
        with _path(store, client).open("rb") as stream:
            seen = datetime.fromtimestamp(os.fstat(stream.fileno()).st_mtime, UTC)
            if seen < datetime.now(UTC) - timedelta(days=days):
                return None
            event, reason = stream.read(80).decode("ascii").split()
    except OSError, UnicodeError, ValueError, OverflowError:
        return None
    if (event != OTHER and event not in normalize.LIFECYCLE_EVENTS) or reason not in REASONS:
        return None
    return event, reason, seen.isoformat(timespec="seconds").replace("+00:00", "Z")
