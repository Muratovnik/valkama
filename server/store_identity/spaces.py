"""Resolve the space a caller names within one store."""

from __future__ import annotations

import sqlite3

from .metadata import ScopeError

_BY_REFERENCE = """
    FROM planning_spaces
    WHERE planning_space_id = :ref OR key = :ref OR name = :ref
    ORDER BY planning_space_id = :ref DESC, key = :ref DESC
    LIMIT 2
"""


def resolve(
    conn: sqlite3.Connection, reference: str, *, identity_only: bool = False
) -> sqlite3.Row:
    """Prefer the id, then the key, then a unique name, in one snapshot.

    Before the work-model migration two projects could have spaces of the same
    name. A project binding needs only the identity columns of such a store.
    """

    select = "SELECT planning_space_id, key" if identity_only else "SELECT *"
    cursor = conn.execute(select + _BY_REFERENCE, {"ref": reference})
    cursor.row_factory = sqlite3.Row
    row = cursor.fetchone()
    if row is None:
        raise ScopeError(f"no planning space named {reference}")
    if reference not in (row["planning_space_id"], row["key"]) and cursor.fetchone() is not None:
        raise ScopeError(f"planning space name {reference} is ambiguous, use its key or id")
    return row
