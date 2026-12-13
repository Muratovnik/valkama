"""Primary-store checks shared by the service and its lightweight hooks."""

from __future__ import annotations

from uuid import UUID

TYPE_CHECKING = False
if TYPE_CHECKING:
    import sqlite3

# Only a product rename can change an owner, under a migration snapshot.
PLATFORM_OWNER_ID = "valkama"
FORMER_OWNER_IDS = ("hub", "kanban")


def canonical_uuid(value: object) -> bool:
    """The refs contract accepts lowercase RFC UUIDs of versions 1 through 5."""

    if not isinstance(value, str) or len(value) != 36:
        return False
    try:
        parsed = UUID(value)
    except ValueError:
        return False
    return parsed.version in (1, 2, 3, 4, 5) and str(parsed) == value


def valid_flag(value: object) -> bool:
    return type(value) is int and value in (0, 1)


def primary_problem(conn: sqlite3.Connection, *, allow_rename: bool = False) -> str | None:
    """Check an existing primary, never creating an identity for a damaged store."""

    names = [
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
            " AND name IN ('platform_store_metadata', 'hub_store_metadata')"
        )
    ]
    if names == ["platform_store_metadata"]:
        columns = conn.execute("PRAGMA table_xinfo(platform_store_metadata)")
        query = "SELECT * FROM platform_store_metadata LIMIT 2"
    elif allow_rename and names == ["hub_store_metadata"]:
        columns = conn.execute("PRAGMA table_xinfo(hub_store_metadata)")
        query = "SELECT * FROM hub_store_metadata LIMIT 2"
    else:
        return "missing or ambiguous store metadata"
    if [(row[1], row[2], row[3], row[5]) for row in columns] != [
        ("singleton", "INTEGER", 0, 1),
        ("data_scope_id", "TEXT", 1, 0),
        ("owner_id", "TEXT", 1, 0),
        ("is_primary", "INTEGER", 1, 0),
        ("is_writable", "INTEGER", 1, 0),
        ("created_at", "TEXT", 1, 0),
    ]:
        return "incompatible store metadata columns"
    rows = conn.execute(query).fetchall()
    if len(rows) != 1 or len(rows[0]) != 6 or rows[0][0] != 1:
        return "store metadata requires a single identity"
    _, scope, owner, primary, writable, created = rows[0]
    if not canonical_uuid(scope):
        return "invalid store metadata data_scope_id"
    if owner != PLATFORM_OWNER_ID and not (allow_rename and owner in FORMER_OWNER_IDS):
        return "foreign store metadata owner"
    if not all(valid_flag(flag) and flag == 1 for flag in (primary, writable)):
        return "store metadata requires a writable primary"
    if not isinstance(created, str) or not created.strip():
        return "invalid store metadata created_at"
    return None
