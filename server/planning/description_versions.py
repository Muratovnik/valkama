"""Previous descriptions are read only on request, never in every card's payload."""

from __future__ import annotations

import sqlite3

TABLE = "work_item_description_versions"
SCHEMA = """
CREATE TABLE IF NOT EXISTS work_item_description_versions(
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    description TEXT NOT NULL,
    replaced_by TEXT NOT NULL,
    replaced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY(work_item_id,revision)
);
"""
KEEP = 20


def remember(conn: sqlite3.Connection, row: sqlite3.Row, author: str) -> None:
    """Keep the replaced text in the same transaction as the guarded edit."""

    identity = row["work_item_id"]
    conn.execute(
        "INSERT INTO work_item_description_versions"
        " (work_item_id, revision, description, replaced_by) VALUES (?, ?, ?, ?)",
        (identity, row["revision"], row["description"], author),
    )
    conn.execute(
        "DELETE FROM work_item_description_versions WHERE work_item_id = ? AND revision IN"
        " (SELECT revision FROM work_item_description_versions WHERE work_item_id = ?"
        " ORDER BY revision DESC LIMIT -1 OFFSET ?)",
        (identity, identity, KEEP),
    )


def versions(conn: sqlite3.Connection, row: sqlite3.Row) -> list[dict]:
    """The actor replaced this text. The actor need not have written it."""

    return [
        dict(item)
        for item in conn.execute(
            "SELECT revision, description, replaced_by, replaced_at"
            " FROM work_item_description_versions WHERE work_item_id = ?"
            " ORDER BY revision DESC LIMIT ?",
            (row["work_item_id"], KEEP),
        )
    ]
