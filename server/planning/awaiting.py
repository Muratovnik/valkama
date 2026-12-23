"""What waits for the owner, counted by one rule for every place that shows the number.

Two things wait: a question to the owner that nobody has answered (`questions`), and an
agent session that stands in the middle of its turn until a person answers it in its
client (`live_frame.asking`). A question asking to accept a result (`review`) is counted
apart from the rest, since the owner checks work there rather than chooses:

| Number | Counts |
|---|---|
| `answer` | the questions and decisions but reviews, and the waiting sessions |
| `accept` | the reviews |
| `count` | both |

The questions section lists them, the side panel and the window's title show `count`, and a
space's card in the portfolio and the top of Volumes show `count` of their scope. Each
reads its questions in its own way, since one lists them and the others only count, and
all of them add up here (`tally`), so the numbers of one scope agree. Findings that wait
for triage and results nobody opened are no part of it: nobody stands still for them.

A session stands where its work does: in the space of the item it works on, and one on no
item in the space whose project holds its folder, as the live-work frame places it. A read
narrowed to a scope keeps it by the item's own rule, the conditions the scope puts on
`work_items i`. One on no item is kept by its space and project, and a filter of tasks
keeps none of those. Only the store this service writes knows sessions, so an attached
store's spaces have none.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import NamedTuple

from ..projects import project_registry
from ..store_identity.metadata import read_store_metadata
from . import live_frame, live_sessions

#: The purpose of the question that asks the owner to accept a result.
ACCEPTS = "review"


@dataclass(frozen=True)
class Session:
    """A session waiting for a person in its client, and where its work stands."""

    asking: live_frame.Asking
    #: The space of its item, else the one its folder's project is bound to; None for neither.
    space_key: str | None
    #: The project of its folder, for a session on no item.
    project: str | None


class Scope(NamedTuple):
    """What a read is narrowed to, as far as a waiting session can be told by it."""

    #: The conditions on `work_items i`, joined by `AND`, and their parameters.
    clauses: Sequence[str]
    parameters: Sequence[object]
    space_key: str | None
    project: str | None
    #: Whether the conditions keep tasks alone, by kind or label.
    filtered: bool


def sessions(
    conn: sqlite3.Connection, listing: project_registry.RegistryResult | None = None
) -> list[Session]:
    """Every session of the store `conn` writes that waits for a person, longest first."""

    asking = live_frame.asking(conn)
    if not asking:
        return []
    folders = live_sessions.folders(conn, (entry.session for entry in asking))
    known = project_registry.read_registry() if listing is None else listing
    data_scope_id = str(read_store_metadata(conn)["data_scope_id"])
    held = {str(row[0]) for row in conn.execute("SELECT key FROM planning_spaces")}
    found = []
    for entry in asking:
        if entry.reference is not None:
            found.append(Session(entry, entry.reference.rsplit("-", 1)[0], None))
            continue
        folder = folders.get(entry.session, "")
        place = project_registry.place_of_folder(folder, known, data_scope_id)
        if place is None:
            found.append(Session(entry, None, None))
            continue
        key = place["space_key"]
        found.append(Session(entry, key if key in held else None, place["project_id"]))
    return found


def within(conn: sqlite3.Connection, waiting: Sequence[Session], scope: Scope) -> list[Session]:
    """The waiting sessions a read narrowed to `scope` keeps, in their order."""

    items = [entry.asking.work_item_id for entry in waiting if entry.asking.work_item_id]
    kept: set[str] = set()
    if items:
        conditions = "".join(f" AND ({clause})" for clause in scope.clauses)
        query = (
            "SELECT i.work_item_id FROM work_items i"  # noqa: S608 - fixed conditions, values bound
            f" WHERE i.work_item_id IN (SELECT value FROM json_each(?)){conditions}"
        )
        kept = {str(row[0]) for row in conn.execute(query, (json.dumps(items), *scope.parameters))}

    def holds(entry: Session) -> bool:
        if entry.asking.work_item_id is not None:
            return entry.asking.work_item_id in kept
        if scope.filtered:
            return False
        return (scope.space_key is None or entry.space_key == scope.space_key) and (
            scope.project is None or entry.project == scope.project
        )

    return [entry for entry in waiting if holds(entry)]


def tally(purposes: Iterable[object], waiting: int) -> dict[str, int]:
    """The numbers of one scope: its open questions to the owner, each by its purpose, and
    how many sessions wait there."""

    asked = list(purposes)
    accept = asked.count(ACCEPTS)
    answer = len(asked) - accept + waiting
    return {"count": answer + accept, "answer": answer, "accept": accept}


def rows(conn: sqlite3.Connection, waiting: Sequence[Session]) -> list[dict]:
    """The waiting sessions as the questions section lists them.

    `title` and `folder` are what a person knows the session by (`live_sessions.names`),
    `reference` and `task` the item it works on, and `space_ref` the space it stands in,
    each null where there is none.
    """

    if not waiting:
        return []
    ids = [entry.asking.session for entry in waiting]
    names = live_sessions.names(conn, ids)
    clients = {
        str(row["id"]): str(row["client"] or "")
        for row in conn.execute(
            "SELECT id, client FROM sessions WHERE id IN (SELECT value FROM json_each(?))",
            (json.dumps(ids),),
        )
    }
    data_scope_id = str(read_store_metadata(conn)["data_scope_id"])
    return [
        {
            "session": entry.asking.session,
            "client": clients[entry.asking.session],
            "title": names[entry.asking.session].title,
            "folder": names[entry.asking.session].folder,
            "reason": entry.asking.reason,
            "since": entry.asking.since,
            "reference": entry.asking.reference,
            "task": entry.asking.title,
            "space_ref": None
            if entry.space_key is None
            else {"data_scope_id": data_scope_id, "space_key": entry.space_key},
        }
        for entry in waiting
    ]
