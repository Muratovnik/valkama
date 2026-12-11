"""Analytics surface uses by day, and successful reads from tunnel registrations by minute.

The owner reads these counts to tell the surfaces that are used from the ones nobody
opens. A use is counted where it happens, on this machine, and nothing about it leaves
the store. Each surface-use row holds a day, a kind and a count. The
day is the caller's, at the offset from UTC it states, checked as the usage read checks
its own (`planning.usage.caller_zone`).
"""

from __future__ import annotations

import contextlib
import datetime as dt
import re
import sqlite3

from .. import store
from ..hooks import light
from ..planning import usage
from ..store_identity import metadata
from . import tunnel_misses
from .store import KINDS, OPEN_KINDS

_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


class UseError(ValueError):
    """A use this module does not count, or a read of the counts it cannot answer."""


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def add(conn: sqlite3.Connection, kind: str, day: dt.date) -> int:
    """Count one use of `kind` on `day`, commit it, and return that day's count of it."""

    if kind not in KINDS:
        raise UseError(f"kind must be one of {', '.join(KINDS)}")
    [(count,)] = conn.execute(
        "INSERT INTO analytics_surface_uses(day, kind, count) VALUES (?, ?, 1)"
        " ON CONFLICT(day, kind) DO UPDATE SET count = count + 1"
        " RETURNING count",
        (day.isoformat(), kind),
    ).fetchall()
    conn.commit()
    return int(count)


def count_read(
    kind: str | None,
    *,
    tunnel_store: str | None = None,
    serving: sqlite3.Connection | None = None,
) -> None:
    """Count after a successful tool call without touching its serving transaction.

    The main counters use a fresh autocommit connection. A failure of the
    optional surface count after the tunnel increment cannot undo that read.
    """

    minute = None
    key = None
    path = ""
    try:
        now = _now()
        if tunnel_store is not None:
            minute = int(now.timestamp() // 60)
        if serving is not None:
            path = metadata.database_file(serving)
            key = tunnel_misses.scope(serving)
        else:
            path = store.db_path() if tunnel_store is None else tunnel_store
        with contextlib.closing(
            light.open_light(path, store.STORE_SCHEMA_VERSION, timeout=0.05)
        ) as conn:
            if key is not None and tunnel_misses.scope(conn) != key:
                raise light.UnwritableError("store replaced")
            if minute is not None:
                if key is None:
                    key = tunnel_misses.scope(conn)
                conn.execute(
                    "INSERT INTO analytics_tunnel_reads(minute, count) VALUES (?, 1)"
                    " ON CONFLICT(minute) DO UPDATE SET count = count + 1",
                    (minute,),
                )
                minute = None
            if kind is not None:
                add(conn, kind, now.astimezone().date())
    except OSError, sqlite3.Error, light.UnwritableError, ValueError:
        if minute is None:
            return
        if key is None:
            tunnel_misses.unavailable()
            return
        try:
            tunnel_misses.record(path, key, minute)
        except OSError, sqlite3.Error, ValueError:
            tunnel_misses.unavailable()


def tunnel_missed(conn: sqlite3.Connection, first_minute: int, after_minute: int) -> int | None:
    """Count known skips separately, never inferring the current registration from history."""

    return tunnel_misses.read(conn, first_minute, after_minute)


def record(conn: sqlite3.Connection, kind: str, utc_offset: int) -> dict:
    """Count one use of `kind` today, the day it is now at the caller's `utc_offset`."""

    if kind not in OPEN_KINDS:
        raise UseError(f"kind must be one of {', '.join(OPEN_KINDS)}")
    day = _now().astimezone(usage.caller_zone(utc_offset)).date()
    return {"day": day.isoformat(), "kind": kind, "count": add(conn, kind, day)}


def _date(text: str, name: str) -> dt.date:
    try:
        if _DATE.fullmatch(text):
            return dt.date.fromisoformat(text)
    except ValueError:
        pass
    raise UseError(f"{name} must be a date, such as 2030-03-04")


def read(conn: sqlite3.Connection, start: str, end: str) -> dict:
    """The counts of the days from `start` up to `end`, which is not included.

    `total` holds every kind, 0 for one never counted; `days` holds each day with a count,
    oldest first, with every kind.
    """

    first, after = _date(start, "from"), _date(end, "to")
    if after <= first:
        raise UseError("to must be later than from")
    days: dict[str, dict[str, int]] = {}
    for day, kind, count in conn.execute(
        "SELECT day, kind, count FROM analytics_surface_uses WHERE day >= ? AND day < ?",
        (first.isoformat(), after.isoformat()),
    ):
        days.setdefault(day, dict.fromkeys(KINDS, 0))[kind] = count
    return {
        "from": first.isoformat(),
        "to": after.isoformat(),
        "total": {kind: sum(counts[kind] for counts in days.values()) for kind in KINDS},
        "days": [{"day": day, "counts": days[day]} for day in sorted(days)],
    }


__all__ = ["KINDS", "UseError", "add", "count_read", "read", "record", "tunnel_missed"]
