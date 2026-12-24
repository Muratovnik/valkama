"""Schema 35. Keep the decisions in card history before retiring thread marks."""

from __future__ import annotations

import sqlite3

from .. import store_shape, store_steps, utc
from ..schema_script import execute_script
from . import event_detail, store, words

#: What the person who ran the migration does next. The report is all they see.
_WHAT_TO_DO = (
    "The store was left at its earlier schema with nothing changed. Keep using the build that"
    " wrote it, and do not edit the history to make it fit. Look at the comment and the event"
    " in a copy, or report the problem with this message: see 'When discussion history does"
    " not match' in docs/guides/store-upgrades.md"
)


def _needed(conn: sqlite3.Connection, _context: store_steps.Context) -> bool:
    columns = store_shape.thread_columns(conn)
    if columns and columns != store_shape.THREAD_MARKS:
        raise store_steps.UnmetError("incomplete discussion columns")
    return bool(columns)


def _events(conn: sqlite3.Connection) -> list[tuple]:
    return [
        tuple(row)
        for row in conn.execute(
            "SELECT id, action, work_item_id, detail, author, created_at, call_id"
            " FROM work_item_events WHERE action IN ('comment_resolved','comment_reopened')"
            " ORDER BY id"
        )
    ]


def _decision(text: str, root: int) -> None:
    # The old writer stripped the ends and rejected control characters and
    # multiline decisions. Keep inner spaces, punctuation and Unicode intact.
    if len(text) > 280 or text.strip() != text or any(c in text for c in "\n\r\x00"):
        raise store_steps.UnmetError(f"invalid decision on comment {root}")


def _active(events: list[tuple]) -> dict[int, int]:
    """Replay by event id. A second decision replaces the first even within one call."""

    current: dict[int, int] = {}
    for position, (event, action, _, detail, _, _, _) in enumerate(events):
        key, decision = event_detail.event_parts(detail)
        if not key.isascii() or not key.isdecimal() or key.startswith("0"):
            raise store_steps.UnmetError(f"invalid comment id on event {event}")
        root = int(key)
        if action == "comment_reopened":
            if detail != key or current.pop(root, None) is None:
                raise store_steps.UnmetError(f"unexpected reopening on event {event}")
        else:
            if detail != key and not detail.startswith(f"{key}: "):
                raise store_steps.UnmetError(f"invalid decision on event {event}")
            _decision(decision, root)
            current[root] = position
    return current


def _conflicts(mark: tuple, event: tuple) -> list[str]:
    """What keeps the mark and the last decision event of its thread from being one write.

    The mark used Python's microsecond clock and, after it in the same transaction,
    SQLite stamped the event with its own whole second, so the event may name a later
    second. Each write call has one row of its own and commits once: a shared call id
    proves one transaction whatever the second. A write outside a call left none, and
    there only the same second is accepted. Nearness in time never decides.
    """

    item, decision, by, at, call = mark
    _, _, owner, detail, author, created, source = event
    named = event_detail.event_parts(detail)[1]
    found = [
        name
        for name, differs in (
            ("card", owner != item),
            ("author", author != by),
            ("call", source != call),
            ("decision text", named not in ("", decision)),
        )
        if differs
    ]
    instant = utc.parse(at)
    second = utc.seconds(instant)
    later = call is not None and source == call and _whole_second(created) and created > second
    if at not in (second, utc.microseconds(instant)) or not (created in (at, second) or later):
        found.append("time")
    return found


def _whole_second(text: str) -> bool:
    try:
        return utc.seconds(utc.parse_seconds(text)) == text
    except ValueError:
        return False


def _preserve(conn: sqlite3.Connection, events: list[tuple]) -> dict[str, int]:
    current = _active(events)
    changes = []
    filled = 0
    for row in conn.execute(
        "SELECT id, work_item_id, resolution, resolved_by, resolved_at, resolved_call_id,"
        " reply_to, reply_to_request FROM work_item_comments"
        " WHERE resolved_at IS NOT NULL OR resolved_by != '' OR resolution != ''"
        " OR resolved_call_id IS NOT NULL"
    ):
        root, item, decision, by, at, call, reply, question = row
        position = current.pop(root, None)
        if position is None or not at or not by or reply is not None or question is not None:
            raise store_steps.UnmetError(f"unmatched discussion mark on comment {root}")
        event, action, owner, detail, author, _, source = events[position]
        _decision(decision, root)
        try:
            conflicts = _conflicts((item, decision, by, at, call), events[position])
        except ValueError as exc:
            raise store_steps.UnmetError(f"invalid time on comment {root}") from exc
        if conflicts:
            raise store_steps.UnmetError(
                f"comment {root} contradicts discussion event {event}: {', '.join(conflicts)}"
            )
        if decision and not event_detail.event_parts(detail)[1]:
            detail = f"{root}: {decision}"
            filled += 1
        events[position] = (event, action, owner, detail, author, at, source)
        changes.append((detail, at, event))
    if current:
        raise store_steps.UnmetError(
            f"no current mark for discussion event on comment {min(current)}"
        )
    conn.executemany("UPDATE work_item_events SET detail=?, created_at=? WHERE id=?", changes)
    return {"marks": len(changes), "events": len(events), "decisions_filled": filled}


def _retire(conn: sqlite3.Connection, _context: store_steps.Context) -> dict[str, int]:
    events = _events(conn)
    try:
        counts = _preserve(conn, events)
    except store_steps.UnmetError as error:
        raise store_steps.UnmetError(f"{error}. {_WHAT_TO_DO}") from error
    conn.execute(
        "UPDATE work_item_search_rows SET stale=1 WHERE work_item_id IN"
        " (SELECT work_item_id FROM work_item_comments WHERE resolution != '')"
    )
    conn.execute("DROP INDEX work_item_comments_unresolved")
    conn.execute("DROP TRIGGER work_item_comments_thread_shape_insert")
    conn.execute("DROP TRIGGER work_item_comments_thread_shape_update")
    conn.execute("DROP TRIGGER work_item_comments_search_update")
    for column in sorted(store_shape.THREAD_MARKS):
        conn.execute(f"ALTER TABLE work_item_comments DROP COLUMN {column}")
    store.migrate_threads(conn)
    execute_script(conn, words.SCHEMA)
    words.bring_current(conn)
    if events != _events(conn):
        raise store_steps.UnmetError("discussion history changed during migration")
    return counts


STEP = store_steps.Step(
    "discussion-history", "preserve thread decisions in card history", _retire, _needed
)
