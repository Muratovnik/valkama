"""Who added a condition to a task while it was worked, and what ticking it then takes.

A worker that finds something its change leaves undone adds it as an open condition of
its task. Whoever closes the task could tick that condition in silence, and the
remainder would be lost. So a condition added during the work by an agent that did not
file the task is ticked by another agent only with what closes it, as the tick's
`evidence`. The conditions the task was filed with, or its author added, are ticked as
ever, and so is one with no record of who added it.

The record is the `checklist_replaced` event: its detail names the conditions
(`added_mark`) and its call says whose they are. An agent is a session with the subagent
inside it, so a subagent and the conversation that started it are two.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable

from . import calls, event_detail, model, read_model

#: The most characters the mark takes in a detail.
MARK_LIMIT = len(event_detail.ADDED) + (event_detail.STEP_ID + 1) * model.MAX_CHECKLIST

#: The call that filed an item: its first `created`.
_FILED_BY = (
    "SELECT c.session_id, c.agent_id FROM work_item_events e"
    " JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.work_item_id = ? AND e.action = 'created' AND c.identity_state = 'confirmed'"
    " ORDER BY e.id LIMIT 1"
)
#: The marked events of an item and of those merged into it, whose conditions came along
#: under their own ids, newest first.
_MARKED = (
    "SELECT e.detail, c.identity_source, c.session_id, c.agent_id FROM work_item_events e"
    " JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.action = 'checklist_replaced' AND e.work_item_id IN (SELECT ? UNION"
    " SELECT from_id FROM work_item_links WHERE to_id = ? AND kind = 'duplicates')"
    " AND instr(e.detail, ?) > 0 ORDER BY e.id DESC"
)


def _agent() -> tuple[str, str] | None:
    """The session and subagent the call in progress proved, or None."""

    identity = calls.current()
    session = calls.confirmed_session()
    if identity is None or session is None or not calls.from_agent():
        return None
    return session, identity.agent_id or ""


def added_mark(conn: sqlite3.Connection, row: sqlite3.Row, added: Iterable[dict]) -> str:
    """What the event of a new list says of the conditions `added`, after their count.

    Empty unless an agent its client proved, other than the one that filed the task, adds
    them: nothing else asks for an explanation.
    """

    named = [str(step["id"])[: event_detail.STEP_ID] for step in added]
    agent = _agent()
    if not named or agent is None or row["kind"] == model.CONTAINER_KIND:
        return ""
    filed = conn.execute(_FILED_BY, (row["work_item_id"],)).fetchone()
    if filed is not None and (str(filed[0]), str(filed[1] or "")) == agent:
        return ""
    return event_detail.ADDED + " ".join(named)


def _added_by(conn: sqlite3.Connection, row: sqlite3.Row, step: dict) -> sqlite3.Row | None:
    """The call that added a condition during the work, when its event says so."""

    item = str(row["work_item_id"])
    named = str(step["id"])[: event_detail.STEP_ID]
    for found in conn.execute(_MARKED, (item, item, event_detail.ADDED)):
        if named in event_detail.steps_added(str(found["detail"]))[0]:
            return found
    return None


def refuse_silent_tick(conn: sqlite3.Connection, row: sqlite3.Row, step: dict) -> None:
    """Refuse an agent's tick, with no `evidence`, of a condition another agent added
    during the work. `force` does not carry it: naming what closes it costs no more."""

    if not calls.from_agent() or row["kind"] == model.CONTAINER_KIND:
        return
    adder = _added_by(conn, row, step)
    if adder is None:
        return
    whose = (str(adder["session_id"]), str(adder["agent_id"] or ""))
    if whose == _agent():
        return
    who = calls.channel_holder(adder["identity_source"], whose[0], whose[1] or None) or whose[0]
    raise model.PlanningError(
        f"[checklist] {read_model.reference(conn, row)}: {who} added the step"
        f" «{str(step['text'])[:80]}» during the work, so say what closes it, a commit, an item"
        " or a reason, in checklist_ticks and not in checklist:"
        f' {{"item_id": "{step["id"]}", "evidence": {{"skip": "closed by commit 1a2b3c4"}}}}'
    )
