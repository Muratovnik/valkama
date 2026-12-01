"""What an item's or a session's work held in its context: the `context` of their usage reads.

Planning reads what work on an item or in a session took (`planning.usage`), and the card shows
beside it what that work's context went to. That split is the context read's (`context.read`),
asked here for the same work: the item, a goal's or a stage's with everything under it, or the
session with its subagents, over a period from the first stretch of that work to just past its
last, so that every stretch counts whole and none of anyone else's does. Its total is therefore
the usage read's tokens to the token; its cost rounds each stretch to a millionth of a dollar
before adding, as the period read does, so it is the usage read's within half a millionth a
stretch and equal where every stretch's cost is whole millionths.

The block is the context read's answer by source, its first `LIMIT` sources and the rest, and
only that: its limit, its basis, its total and its lines, by class, by source and unattributed.
What the usage read already says, the interface, the period, the item, the session, `by` and the
cost basis, stays out, and so do `truncated`, which only the tool's limit on length sets, and
anything else the context read answers, such as its skills' windows, which the card does not
show: the web client holds the block to exactly these keys. Each line says besides whether it is
`provisional`: whether any of its tokens are of a stretch of a turn still running
(`usage_ledger`), which may yet change or move to another item. `provisional` on the block says
whether any line is.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Sequence

from ..planning import usage as item_usage
from ..telemetry.usage_context import NOT_REREAD
from ..telemetry.usage_sources import UNATTRIBUTED
from . import context

#: How many sources the block names before the rest: the card's five.
LIMIT = 5
#: What the block takes of the context read's answer as it stands; its lines it takes each with
#: whether a running turn holds it.
_KEPT = ("limit", "attribution_basis", "total")
#: The stored moments are to the millisecond: a period ending this much past the last stretch's
#: end holds it whole, a stretch with no length at that end too.
_PAST_THE_END = 1000

#: The sources of the parts of some stretches, each once.
_PART_SOURCES = (
    "SELECT DISTINCT class, subject FROM usage_context_parts"
    " WHERE segment_id IN (SELECT value FROM json_each(?))"
)
#: Which of some stretches have parts at all.
_WITH_PARTS = (
    "SELECT DISTINCT segment_id FROM usage_context_parts"
    " WHERE segment_id IN (SELECT value FROM json_each(?))"
)


def for_item(
    conn: sqlite3.Connection, work_item_id: str, rows: Sequence[sqlite3.Row]
) -> dict | None:
    """The block of an item's work, a goal's or a stage's with its tree; these are its rows."""

    return _block(conn, rows, item=work_item_id)


def for_session(
    conn: sqlite3.Connection, session_id: str, rows: Sequence[sqlite3.Row]
) -> dict | None:
    """The block of a session's work with its subagents'; these are its rows."""

    return _block(conn, rows, session=session_id)


def _block(
    conn: sqlite3.Connection,
    rows: Sequence[sqlite3.Row],
    *,
    item: str | None = None,
    session: str | None = None,
) -> dict | None:
    """The block, or `None` where no work was counted and there is nothing to split."""

    if not rows:
        return None
    start = min(item_usage.stored_micro(str(row["started_at"])) for row in rows)
    end = max(item_usage.stored_micro(str(row["ended_at"])) for row in rows) + _PAST_THE_END
    answer = context.read(
        conn,
        context.ContextQuery(
            start=start, end=end, item=item, session=session, by=context.BY_SOURCE, limit=LIMIT
        ),
    )
    running = _running(conn, [row for row in rows if row["provisional"]])
    shown = {(source["class"], source["subject"]) for source in answer["sources"]}
    rest = answer["rest"]
    return {
        **{name: answer[name] for name in _KEPT},
        "provisional": bool(running),
        "classes": [
            {**line, "provisional": any(klass == line["class"] for klass, _ in running)}
            for line in answer["classes"]
        ],
        "sources": [
            {**line, "provisional": (line["class"], line["subject"]) in running}
            for line in answer["sources"]
        ],
        "rest": None
        if rest is None
        else {
            **rest,
            "provisional": any(
                source not in shown and source[0] != UNATTRIBUTED for source in running
            ),
        },
        "unattributed": [
            {**line, "provisional": (UNATTRIBUTED, line["reason"]) in running}
            for line in answer["unattributed"]
        ],
    }


def _running(conn: sqlite3.Connection, rows: Sequence[sqlite3.Row]) -> set[tuple[str, str | None]]:
    """The sources, as class and subject, of the stretches of a turn still running: those of
    their parts, and `not_reread` for one with tokens and no parts, as the context read takes
    such a stretch (`context_parts`)."""

    if not rows:
        return set()
    ids = json.dumps(sorted(int(row["id"]) for row in rows))
    running = {
        (str(klass), None if subject is None else str(subject))
        for klass, subject in conn.execute(_PART_SOURCES, (ids,))
    }
    with_parts = {int(found) for (found,) in conn.execute(_WITH_PARTS, (ids,))}
    if any(int(row["id"]) not in with_parts and _spent(row) for row in rows):
        running.add((UNATTRIBUTED, NOT_REREAD))
    return running


def _spent(row: sqlite3.Row) -> bool:
    """Whether a stretch reports any kind of token or a cost: one that does not has no part."""

    return row["estimated_api_cost_usd"] is not None or any(
        row[column] is not None for _, column in item_usage.TOKEN_KINDS
    )


__all__ = ["LIMIT", "for_item", "for_session"]
