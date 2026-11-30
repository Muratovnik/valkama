"""A store as Valkama 3.0 created it, at schema 25, for the migration that starts there.

`fixtures/store-schema-25.sql` is every statement in `sqlite_master` of a fresh store
that build created, captured once from it rather than restated from the code under test:
a migration proven against a catalog the same module wrote proves only that it agrees
with itself. The shadow tables of the word index are left out of it, since SQLite creates
them with the virtual table.

`build` writes such a store holding its identity row, in WAL mode, as 3.0 leaves one.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "store-schema-25.sql"
CREATED_AT = "2026-11-20T00:00:00Z"


def statements() -> list[str]:
    """Every captured statement, in order."""

    collected: list[str] = []
    pending = ""
    for line in FIXTURE.read_text(encoding="utf-8").splitlines(keepends=True):
        if not pending and line.startswith("--"):
            continue
        pending += line
        if sqlite3.complete_statement(pending):
            collected.append(pending.strip())
            pending = ""
    if pending.strip():
        raise ValueError(f"{FIXTURE.name} ends inside a statement")
    return collected


def build(path: str, *, data_scope_id: str = "00000000-0000-4000-8000-000000000025") -> None:
    """Write a store at schema 25, holding its identity row."""

    conn = sqlite3.connect(path)
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        for statement in statements():
            conn.execute(statement)
        conn.execute(
            "INSERT INTO platform_store_metadata"
            "(singleton,data_scope_id,owner_id,is_primary,is_writable,created_at)"
            " VALUES (1,?,'valkama',1,1,?)",
            (data_scope_id, CREATED_AT),
        )
        conn.execute("PRAGMA user_version=25")
        conn.commit()
    finally:
        conn.close()
