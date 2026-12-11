"""A bounded, on-demand handoff using existing reports and discussion, never a new journal."""

from __future__ import annotations

import sqlite3

from . import calls, held, model, participation, requests

LIMIT = 3
CLIP = 220


def _excerpt(text: str) -> dict:
    return {"text": text[:CLIP], "clipped": len(text) > CLIP}


def _page(rows: list[dict]) -> dict:
    return {"items": rows[:LIMIT], "more": len(rows) > LIMIT}


def _report(row: sqlite3.Row) -> dict | None:
    report = model.summary(row["summary"], required=False)
    if not report:
        return None
    return {
        "comment_id": row["summary_comment_id"],
        "author": row["writer"],
        "at": row["written"],
        "done": _excerpt(report["done"]),
        "next": _excerpt(report["next"]),
    }


def _blockers(conn: sqlite3.Connection, item: sqlite3.Row) -> dict:
    # A link to another space gives no reason to copy its report into this answer.
    rows = conn.execute(
        "SELECT p.key, w.number, w.revision, s.category, s.is_terminal, w.summary,"
        " w.summary_comment_id, c.author AS writer, c.created_at AS written"
        " FROM work_item_links l JOIN work_items w ON w.work_item_id = l.from_id"
        " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
        " JOIN workflow_states s ON s.state_id = w.state_id"
        " LEFT JOIN work_item_comments c ON c.id = w.summary_comment_id"
        " AND c.work_item_id = w.work_item_id"
        " WHERE l.to_id = ? AND l.kind = 'blocks' AND w.planning_space_id = ?"
        " ORDER BY s.is_terminal, w.updated_at DESC, l.id DESC LIMIT ?",
        (item["work_item_id"], item["planning_space_id"], LIMIT + 1),
    )
    return _page(
        [
            {
                "reference": model.human_id(row["key"], row["number"]),
                "revision": row["revision"],
                "category": row["category"],
                "closed": bool(row["is_terminal"]),
                "summary": _report(row),
            }
            for row in rows
        ]
    )


def _note(row: sqlite3.Row) -> dict:
    report = model.summary(row["report"], required=False)
    return {
        "comment_id": row["id"],
        "author": row["author"],
        "at": row["created_at"],
        **_excerpt(report["done"] if report else row["body"]),
    }


def read(conn: sqlite3.Connection, item: sqlite3.Row) -> dict:
    identity = item["work_item_id"]
    summary = conn.execute(
        "SELECT w.summary, w.summary_comment_id, c.author AS writer, c.created_at AS written"
        " FROM work_items w LEFT JOIN work_item_comments c ON c.id = w.summary_comment_id"
        " AND c.work_item_id = w.work_item_id WHERE w.work_item_id = ?",
        (identity,),
    ).fetchone()
    report = _report(summary)
    latest = conn.execute(
        "SELECT id, author, body, report, created_at FROM work_item_comments"
        " WHERE work_item_id = ? AND id > ? AND reply_to_request IS NULL"
        " ORDER BY id DESC LIMIT 1",
        (identity, item["summary_comment_id"] or 0),
    ).fetchone()
    threads = conn.execute(
        "SELECT id, author, body, report, created_at FROM work_item_comments"
        " WHERE work_item_id = ? AND reply_to IS NULL AND reply_to_request IS NULL"
        " AND resolved_at IS NULL AND id != ? ORDER BY id DESC LIMIT ?",
        (identity, item["summary_comment_id"] or 0, LIMIT + 1),
    )
    questions = requests.open_owner_prompts(conn, identity, LIMIT + 1)
    return {
        "revision": item["revision"],
        "claim_ref": item["claim_ref"],
        "latest_comment": _note(latest) if latest else None,
        "check_newer_comment": bool(report and latest),
        "summary": report,
        "blockers_in_space": _blockers(conn, item),
        "threads": _page([_note(row) for row in threads]),
        "questions": _page(
            [{"request_id": row["request_id"], **_excerpt(row["prompt"])} for row in questions]
        ),
    }


def session_check(conn: sqlite3.Connection, item: sqlite3.Row) -> dict:
    """Outstanding work for the proved caller. No attribution inferred from timing."""

    session = calls.confirmed_session()
    caller = calls.current()
    if not session or not caller or not calls.from_agent():
        raise model.PlanningError("session_check requires a confirmed agent session")
    agent = caller.agent_id or None
    mine = held.held_by_holder(conn, session, agent, settings=participation.load(conn))
    own = []
    for row in mine:
        if row["planning_space_id"] != item["planning_space_id"]:
            continue
        pending = [step for step in model.checklist(row["checklist"]) if not step["done"]]
        own.append(
            {
                "reference": model.human_id(row["space_key"], row["number"]),
                "steps_left": len(pending),
                "first_open": _excerpt(pending[0]["text"]) if pending else None,
                "open_questions": requests.question_counts(conn, row["work_item_id"])["open"],
            }
        )
        if len(own) > LIMIT:
            break
    touched = conn.execute(
        "SELECT p.key, i.number, MAX(e.id) AS last_id FROM work_item_events e"
        " JOIN execution_events c ON c.id = e.call_id"
        " JOIN work_items i ON i.work_item_id = e.work_item_id"
        " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
        " WHERE c.identity_state = ? AND c.session_id = ? AND COALESCE(c.agent_id, '') = ?"
        " AND i.planning_space_id = ? GROUP BY i.work_item_id ORDER BY last_id DESC LIMIT ?",
        (calls.CONFIRMED, session, agent or "", item["planning_space_id"], LIMIT + 1),
    )
    commits = conn.execute(
        "SELECT c.project_id, c.hash FROM commits c"
        " JOIN work_item_projects p ON p.project_id = c.project_id"
        " WHERE p.work_item_id = ? AND c.session_id = ? AND COALESCE(c.agent_id, '') = ?"
        " AND c.rewritten_to IS NULL AND NOT EXISTS"
        " (SELECT 1 FROM work_item_commits a WHERE a.commit_id = c.commit_id)"
        " ORDER BY c.commit_id DESC LIMIT ?",
        (item["work_item_id"], session, agent or "", LIMIT + 1),
    )
    return {
        "held_in_space": _page(own),
        "touched_in_space": _page(
            [{"reference": model.human_id(row["key"], row["number"])} for row in touched]
        ),
        "unattached_in_item_projects": _page([dict(row) for row in commits]),
    }
