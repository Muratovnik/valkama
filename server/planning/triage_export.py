"""The local CLI's compact read of the triage stack."""

from __future__ import annotations

import sqlite3
from functools import cache

from . import model, read_model, service, triage, triage_check, words

DESCRIPTION_CHARS = 600
_CARD_FIELDS = (
    "reference",
    "title",
    "kind",
    "priority",
    "labels",
    "projects",
    "source",
    "acceptance",
    "created_at",
    "revision",
    "triage_stack",
)


def read(conn: sqlite3.Connection, space: str) -> list[dict]:
    """Every unseen item in list order, with evidence for a reviewer.

    The caller holds one read transaction so the items, parents, links and
    search hints all describe the same snapshot.
    """

    @cache
    def parent(parent_id: str) -> tuple[str, str, str]:
        row = read_model.item_by_id(conn, parent_id)
        return read_model.reference(conn, row), row["title"], row["source"]

    inventory = []
    for record in service.list_work_items(
        conn, space=space, triage_stack=triage.UNSEEN, limit=None
    ):
        identity = record["work_item_id"]
        row = read_model.item_by_id(conn, identity)
        parent_ref, parent_title, parent_source = (
            parent(record["parent_id"]) if record["parent_id"] else (None, None, None)
        )
        description = row["description"]
        inventory.append(
            {
                **{name: record[name] for name in _CARD_FIELDS},
                "state": {name: record["state"][name] for name in read_model.CARD_STATE},
                "parent": parent_ref,
                "parent_title": parent_title,
                "parent_source": parent_source,
                "description": description[:DESCRIPTION_CHARS],
                "description_chars": len(description),
                "points": triage_check.points(description, model.checklist(row["checklist"])),
                "links": read_model.links(conn, identity),
                "similar": words.similar(conn, identity),
            }
        )
    return inventory
