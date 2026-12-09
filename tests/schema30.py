"""A store as Valkama 3.1.0 created it, at schema 30, for `migrate 3.2`.

`fixtures/store-schema-30.sql` is every statement in `sqlite_master` of a fresh store the
3.1.0 build created, captured once from it, but the word index's shadow tables, as
`tests/schema25.py` says of its own catalog.
"""

from __future__ import annotations

from pathlib import Path

from tests import schema25

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "store-schema-30.sql"


def build(path: str, *, data_scope_id: str = "00000000-0000-4000-8000-000000000030") -> None:
    """Write a store at schema 30, holding its identity row, in WAL mode."""

    schema25.build(path, data_scope_id=data_scope_id, fixture=FIXTURE, version=30)
