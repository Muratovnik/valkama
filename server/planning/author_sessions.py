"""Links for browser readers, derived from the calls behind the visible discussion.

The author label and a question's execution binding are both unsuitable as
proof. A later answer also has a different author from the original request.
Do not expand compact MCP records, exports or the contents of a remote store.
"""

from __future__ import annotations

import json
import sqlite3

from .. import sessions
from . import calls


def _actor(row: sqlite3.Row) -> dict[str, str] | None:
    if row["identity_state"] != calls.CONFIRMED or row["identity_source"] not in {
        calls.CODEX_META,
        calls.CLAUDE_PAIR,
        calls.CLAUDE_HOOK,
        calls.LAUNCH,
    }:
        return None
    session = row["session_id"]
    if not row["client"] or not row["observed"]:
        return None
    family = sessions.client_family(row["client"])
    if (
        not session
        or len(session) > 200
        or len(row["agent_id"] or "") > 200
        or family == "other"
        or sessions.client_family(row["observed"]) != family
    ):
        return None
    actor = {"client": family, "session_id": session}
    if row["agent_id"]:
        actor["agent_id"] = row["agent_id"]
    return actor


def _comments(conn: sqlite3.Connection, visible: list[dict]) -> None:
    indexed = {item["id"]: item for item in visible if item.get("id")}
    if not indexed:
        return
    for row in conn.execute(
        "SELECT m.id, c.identity_state, c.identity_source, c.client, c.session_id,"
        " c.agent_id, s.client AS observed FROM work_item_comments m"
        " JOIN execution_events c ON m.call_id = c.id"
        " JOIN sessions s ON s.id = c.session_id AND s.parent_session_id = ''"
        " WHERE m.id IN (SELECT value FROM json_each(?))",
        (json.dumps(list(indexed)),),
    ):
        if actor := _actor(row):
            indexed[row["id"]]["author_session"] = actor


def _mentions(conn: sqlite3.Connection, card: dict) -> None:
    """Whose call named this item in a text of another one: the `mentioned` event is its record."""

    visible = list(card.get("mentions") or ())
    if not visible:
        return
    # A comment names an item once; a description, which has no comment, may name it again.
    indexed = {(item["at"], item["comment_id"]): item for item in visible}
    for row in conn.execute(
        "SELECT e.created_at, e.detail, c.identity_state, c.identity_source, c.client,"
        " c.session_id, c.agent_id, s.client AS observed FROM work_item_events e"
        " JOIN execution_events c ON c.id = e.call_id"
        " JOIN sessions s ON s.id = c.session_id AND s.parent_session_id = ''"
        " WHERE e.work_item_id = ? AND e.action = 'mentioned' AND e.created_at >= ?",
        (card["work_item_id"], min(item["at"] for item in visible)),
    ):
        said = str(row["detail"])
        item = indexed.get((row["created_at"], int(said) if said.isdigit() else None))
        if item is not None and (actor := _actor(row)):
            item["author_session"] = actor


def _questions(conn: sqlite3.Connection, visible: list[dict]) -> None:
    indexed = {
        item["request_id"]: item
        for item in visible
        if item.get("request_id") and item.get("work_item_id")
    }
    if not indexed:
        return
    # Choose the current answer before applying the identity filter. Otherwise a
    # human's change could still appear under the previous agent's name.
    for row in conn.execute(
        "SELECT e.detail, e.action, c.identity_state, c.identity_source, c.client,"
        " c.session_id, c.agent_id, s.client AS observed FROM work_item_events e"
        " JOIN execution_events c ON c.id = e.call_id"
        " JOIN sessions s ON s.id = c.session_id AND s.parent_session_id = ''"
        " WHERE e.id IN (SELECT MAX(id) FROM work_item_events"
        " WHERE work_item_id IN (SELECT value FROM json_each(?))"
        " AND action IN ('request_created','request_answered','request_changed',"
        " 'request_declined','request_expired')"
        " AND detail IN (SELECT value FROM json_each(?))"
        " GROUP BY detail, action = 'request_created')",
        (
            json.dumps(list({i["work_item_id"] for i in indexed.values()})),
            json.dumps(list(indexed)),
        ),
    ):
        item = indexed[row["detail"]]
        if actor := _actor(row):
            if row["action"] == "request_created":
                item["author_session"] = actor
            elif item.get("status") in ("answered", "declined"):
                item["answer_session"] = actor


def enrich(conn: sqlite3.Connection, payload: dict) -> None:
    """Only called for browser records coming from the listener's own database."""

    card = payload.get("work_item", {})
    comments = list(card.get("comments", ()))
    questions = list(payload.get("requests", ()))
    if one := payload.get("request"):
        questions.append(one)
    for question in questions:
        comments.extend(question.get("replies") or ())
    comments.extend([item["last_reply"] for item in comments if item.get("last_reply")])
    _comments(conn, comments)
    _mentions(conn, card)
    _questions(conn, questions)
