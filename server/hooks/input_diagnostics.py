"""The last rejected lifecycle input per supported client, and what an accepted one said
in a form this build does not know, alongside its own store.

Only contract names are written. A rejection is diagnostic evidence and can never
create a session. The doctor reads these small files without starting a client.
"""

from __future__ import annotations

import os
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

from .. import atomic_files, utc
from . import normalize, shape

REASONS = frozenset({"unsupported", "invalid-json", "event-mismatch", "session-id"})
OTHER = "unrecognized"
#: The event a status line or the mod is kept under: it is no hook.
STATUS_LINE = "statusline"
#: The most lines a client's differences keep, newest first.
_MOST_SHAPES = 24
_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_.-]{0,95}")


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


def _shape_path(store: str, client: str) -> Path:
    return Path(f"{store}.{client}-hook-shape")


def _shape_lines(path: Path) -> dict[tuple[str, str, str], str]:
    """Each kept difference -- event, sort and field -- with the day it was last met."""

    try:
        words = [line.split() for line in path.read_text(encoding="ascii").splitlines()]
    except OSError, UnicodeError:
        return {}
    return {
        (row[0], row[1], row[2]): row[3]
        for row in words
        if len(row) == 4 and row[1] in (shape.MISSING, shape.NEW) and _NAME.fullmatch(row[2])
    }


def remember_shape(client: str, event: str, differing: list[tuple[str, str]]) -> None:
    """Keep the names of the fields an accepted input lacked or added, once a day each.

    Names alone, held to a plain pattern: a value of the input never gets here. Two hooks
    that write at once can lose one's line, which the next event writes again.
    """

    from . import notify

    store, _ = notify.settings()
    if not store or not os.path.isfile(store) or client not in normalize.CLIENT_EVENTS:
        return
    path = _shape_path(store, client)
    today = f"{utc.now():%Y-%m-%d}"
    kept = _shape_lines(path)
    met = {
        (event, sort, name if _NAME.fullmatch(name) else OTHER): today for sort, name in differing
    }
    if all(kept.get(key) == day for key, day in met.items()):
        return
    lines = {**met, **{key: day for key, day in kept.items() if key not in met}}
    newest = sorted(lines.items(), key=lambda line: line[1], reverse=True)[:_MOST_SHAPES]
    text = "".join(f"{event} {sort} {name} {day}\n" for (event, sort, name), day in newest)
    atomic_files.write(path, text.encode("ascii"), mode=0o600, durable=False)


def _still_differs(client: str, event: str, sort: str, name: str) -> bool:
    """Whether a kept difference is one for this build too: an update can have learned a
    new field, or stopped reading a missing one."""

    if sort == shape.NEW:
        return name not in shape.FIELDS.get(client, frozenset())
    return event == STATUS_LINE or name in shape.needed(client, event)


def recent_shapes(store: str, client: str, days: int) -> list[tuple[str, str, str]]:
    """The differences met in the last `days` days that are still ones for this build."""

    since = f"{utc.now() - timedelta(days=days):%Y-%m-%d}"
    return sorted(
        key
        for key, day in _shape_lines(_shape_path(store, client)).items()
        if day >= since and _still_differs(client, *key)
    )


def recent(store: str, client: str, days: int) -> tuple[str, str, str] | None:
    if client not in normalize.CLIENT_EVENTS:
        return None
    try:
        with _path(store, client).open("rb") as stream:
            seen = datetime.fromtimestamp(os.fstat(stream.fileno()).st_mtime, UTC)
            if seen < utc.now() - timedelta(days=days):
                return None
            event, reason = stream.read(80).decode("ascii").split()
    except OSError, UnicodeError, ValueError, OverflowError:
        return None
    if (event != OTHER and event not in normalize.LIFECYCLE_EVENTS) or reason not in REASONS:
        return None
    return event, reason, utc.seconds(seen)
