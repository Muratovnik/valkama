"""Local Analytics counts: surface uses by day and opted-in tunnel reads by UTC minute.

Added with schema 16, and additive: `store.connect()` runs this script against an
upgraded store exactly as against a fresh one, and an upgraded store holds no count
until a surface is opened. It imports nothing of the server, because the store's
bring-up reads it.

`analytics_surface_uses` holds one row per day and kind, and a row is only those and a
count: no text, no item, no session and no time finer than the day, which is the
caller's own, at the offset from UTC it states. The kinds are a closed vocabulary that
its writer holds (`uses`): `page_open` counts an opening of the page, `panel_open` of a
task's side panel on it, `mini_open` of a miniature, `task_open` a task's card opened from
any of them, `SECTION_KINDS` an opening of each section of the page, `timeline_cli`,
`waits_cli` and `context_cli` successful CLI reads, and `context_mcp` the MCP tool's.

The table listed the kinds too until schema 36, so each new one asked for a migration with
the servers stopped. It now holds only what a kind's name looks like: words of small
letters joined by underscores, so no text of a person, no number and no reference to a task
can be written there. The migration builds the table again with every count it held
(`free_kinds`).

`analytics_tunnel_reads` records only the minute and its count across all opted-in
registrations. Calls from a read-only space never contribute to it.
"""

from __future__ import annotations

import sqlite3

#: An opening of each section of the page, in the page's order; `by_…` of the spending by one
#: of its dimensions. `work_item` among them would read as `task_open` without the prefix.
SECTION_KINDS = (
    "overview_open",
    "token_kind_open",
    "quota_five_hour_open",
    "quota_week_open",
    "pauses_open",
    "context_open",
    "timeline_open",
    "waits_open",
    "mcp_activity_open",
    "by_seat_open",
    "by_account_open",
    "by_project_open",
    "by_work_item_open",
    "by_executor_open",
    "by_role_open",
    "by_launch_class_open",
    "by_model_open",
    "by_effort_open",
    "by_environment_open",
)
#: Uses a browser can report.
OPEN_KINDS = ("page_open", "panel_open", "mini_open", "task_open", *SECTION_KINDS)

#: Every kind of use a count may be of, in the order a reader lists them.
KINDS = (*OPEN_KINDS, "timeline_cli", "waits_cli", "context_cli", "context_mcp")

#: What a kind's name looks like, which is all the table holds of the vocabulary.
_KIND_NAME = "kind GLOB '[a-z]*_*[a-z]' AND kind NOT GLOB '*[^a-z_]*' AND length(kind) <= 40"

_SURFACE_USES_SCHEMA = f"""
CREATE TABLE IF NOT EXISTS analytics_surface_uses(
    day TEXT NOT NULL CHECK(day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    kind TEXT NOT NULL CHECK({_KIND_NAME}),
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


def kinds_listed(conn: sqlite3.Connection) -> bool:
    """Whether the store's table still lists the kinds it takes, as it did before schema 36."""

    found = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'analytics_surface_uses'"
    ).fetchone()
    return found is not None and _KIND_NAME not in str(found[0])


def free_kinds(conn: sqlite3.Connection) -> int:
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
    "free_kinds",
    "kinds_listed",
]
