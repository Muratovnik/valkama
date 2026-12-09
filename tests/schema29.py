"""A store as the Valkama 3.1 line created it, at schema 29, for `migrate 3.2`.

`fixtures/store-schema-29.sql` is every statement in `sqlite_master` of a fresh store the
last schema-29 build created, captured once from it, but the word index's shadow tables,
as `tests/schema25.py` says of its own catalog.
"""

from __future__ import annotations

from pathlib import Path

from tests import schema25

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "store-schema-29.sql"


def build(path: str, *, data_scope_id: str = "00000000-0000-4000-8000-000000000029") -> None:
    """Write a store at schema 29, holding its identity row, in WAL mode."""

    schema25.build(path, data_scope_id=data_scope_id, fixture=FIXTURE, version=29)
