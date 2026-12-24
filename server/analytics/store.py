"""Local Analytics counts: surface uses by day and opted-in tunnel reads by UTC minute.

Added with schema 16, and additive: `store.connect()` runs this script against an
upgraded store exactly as against a fresh one, and an upgraded store holds no count
until a surface is opened. It imports nothing of the server, because the store's
bring-up reads it.

`analytics_surface_uses` holds one row per day and kind, and a row is only those and a
count: no text, no item, no session and no time finer than the day, which is the
caller's own, at the offset from UTC it states. The kinds are a closed vocabulary that
the table holds as well as its writer (`uses`), so no other kind can be written:
`page_open` counts an opening of the page, `panel_open` of a task's side panel on it,
`mini_open` of a miniature, `task_open` a task's card opened from any of them, and
`context_open`, since schema 27, an opening of the page's context composition section.
Schema 30 adds `timeline_open` and `waits_open` for their sections, `timeline_cli`
and `waits_cli` for successful CLI reads, and `context_cli` and `context_mcp` for
reads of what the context held. The migration widens the earlier `CHECK` by
building the table again with every count it held (`widen_kinds`).

`analytics_tunnel_reads` records only the minute and its count across all opted-in
registrations. Calls from a read-only space never contribute to it.
"""

from __future__ import annotations

import sqlite3

#: Uses a browser can report.
OPEN_KINDS = (
    "page_open",
    "panel_open",
    "mini_open",
    "task_open",
    "context_open",
    "timeline_open",
    "waits_open",
)

#: Every kind of use a count may be of, in the order a reader lists them.
KINDS = (*OPEN_KINDS, "timeline_cli", "waits_cli", "context_cli", "context_mcp")

_SURFACE_USES_SCHEMA = f"""
CREATE TABLE IF NOT EXISTS analytics_surface_uses(
    day TEXT NOT NULL CHECK(day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    kind TEXT NOT NULL CHECK(kind IN ({", ".join(f"'{kind}'" for kind in KINDS)})),
    count INTEGER NOT NULL CHECK(typeof(count) = 'integer' AND count > 0),
    PRIMARY KEY(day, kind)
) WITHOUT ROWID;
"""

TUNNEL_READS_SCHEMA = """
CREATE TABLE IF NOT EXISTS analytics_tunnel_reads(
    minute INTEGER PRIMARY KEY,
    count INTEGER NOT NULL CHECK(typeof(count) = 'integer' AND count > 0)
) WITHOUT ROWID;
"""

SCHEMA = _SURFACE_USES_SCHEMA + TUNNEL_READS_SCHEMA
SCHEMA_TABLES = ("analytics_surface_uses", "analytics_tunnel_reads")


def kinds_refused(conn: sqlite3.Connection) -> list[str]:
    """The kinds of `KINDS` the store's table does not name in its declaration."""

    found = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'analytics_surface_uses'"
    ).fetchone()
    declared = str(found[0]) if found is not None else ""
    return [kind for kind in KINDS if f"'{kind}'" not in declared]


def widen_kinds(conn: sqlite3.Connection) -> int:
    """Build the table again as `SCHEMA` declares it, with every count it held; how many.

    A `CHECK` cannot be changed in place, so the table is renamed, declared anew and
    filled from the former one, which then goes: the new declaration is the fresh one's
    word for word. Inside the caller's transaction, with foreign keys off as every schema
    change runs.
    """

    conn.execute("ALTER TABLE analytics_surface_uses RENAME TO analytics_surface_uses_former")
    conn.execute(_SURFACE_USES_SCHEMA)
    moved = conn.execute(
        "INSERT INTO analytics_surface_uses(day, kind, count)"
        " SELECT day, kind, count FROM analytics_surface_uses_former"
    ).rowcount
    conn.execute("DROP TABLE analytics_surface_uses_former")
    return int(moved)


__all__ = [
    "KINDS",
    "OPEN_KINDS",
    "SCHEMA",
    "SCHEMA_TABLES",
    "TUNNEL_READS_SCHEMA",
    "kinds_refused",
    "widen_kinds",
]
