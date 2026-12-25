"""Schema 37's step: conditions stored by name with their parameters, on both carriers.

It runs inside the caller's transaction, under its recovery point and with foreign keys off.

- **The watches** are built again: each condition's own columns become its parameters, as
  `planning.conditions` reads them, and every other column stays as it was. A watch that
  waited on a script keeps the script's arguments, folder and intervals, and how its last run
  went. One still waiting stays waiting and is never run: its time ends it.
- **The put-offs** are built again with room for a condition, what is done once it comes and
  the acceptance the item had. The first two stay null, which is the rule they were put off
  under. The acceptance is read from the item's history (`prior_acceptance`).
- **The scripts the owner approved** go: their tables, and with them the text of each. A
  question about one still open is withdrawn, with no event, since nothing happened to its
  item. What a question or a watch says of an approval stays as its text alone, for its key
  names words no interface has any longer.
- **The rest** is new and empty: the outcomes of returns, the registered checks, and the key
  of a setting.
"""

from __future__ import annotations

import json
import sqlite3

from .. import store_steps
from . import model
from . import store as planning_store

#: The tables of the approval, by the build that kept it. `watch_runner` stays.
APPROVAL_TABLES = ("watch_script_runs", "watch_scripts")
#: The key a question about a script was composed by, and the outcomes the owner's word gave.
_ASKED = "script_asked"
_WORDS = ("script_refused", "script_revoked")
#: The categories no item stands in without having been accepted.
_ACCEPTED = frozenset({"ready", "active", "review", "blocked", model.SERVICE_CATEGORY})
#: What an acceptance no event records is known by: the work-model migration wrote none.
_UNRECORDED = "migrated"

_PARAMS = """CASE w.condition
    WHEN 'state' THEN json_object('item', w.target_item_id, 'state', w.target_state)
    WHEN 'answer' THEN json_object('question', w.request_id)
    WHEN 'silence' THEN CASE WHEN w.request_id IS NULL
        THEN json_object('item', w.target_item_id, 'quiet_days', w.quiet_days)
        ELSE json_object('question', w.request_id, 'quiet_days', w.quiet_days) END
    WHEN 'moment' THEN CASE WHEN w.at_source IS NULL THEN json_object('at', w.at)
        ELSE json_object('at', w.at, 'source', w.at_source) END
    WHEN 'signal' THEN json_object('signal', w.signal)"""
_SCRIPT_PARAMS = """
    ELSE json_object('argv', json_extract(s.text_json, '$.argv'),
        'cwd', json_extract(s.text_json, '$.cwd'), 'every_minutes', n.every_minutes,
        'timeout_seconds', n.timeout_seconds)"""
#: The columns after the condition's own, which the table keeps as they were.
_KEPT = (
    "w.action, w.wakes, w.session_id, w.agent_id, w.set_call, w.since, w.expires_at, w.state,"
    " w.ended_at, w.ended_call, w.ended_event, w.outcome, w.note, w.outcome_key, w.outcome_values"
)
_NO_CHECK = "NULL, NULL, NULL, NULL, NULL, 0"
_LAST_RUN = (
    "CASE WHEN n.result IS NULL THEN NULL"
    " ELSE json_set(n.result, '$.output', n.output) END, n.ran_at, NULL, NULL, NULL,"
    " COALESCE(n.errors, 0)"
)


def _columns(conn: sqlite3.Connection, table: str) -> list[str]:
    return [str(row[1]) for row in conn.execute(f"PRAGMA table_info({table})")]


def _built_again(conn: sqlite3.Connection, table: str, declared: str, rows: str) -> None:
    definition = declared.replace(
        f"CREATE TABLE IF NOT EXISTS {table}", f"CREATE TABLE {table}{planning_store.REPLACEMENT}"
    )
    planning_store.rebuild_table(conn, table, definition, rows)


def _watches(conn: sqlite3.Connection) -> bool:
    """Whether the watches were built again."""

    held = _columns(conn, "work_item_watches")
    if "params" in held:
        return False
    # An index of a condition's own column has nothing to stand on in the new table.
    for index in ("work_item_watches_target", "work_item_watches_request"):
        conn.execute(f"DROP INDEX IF EXISTS {index}")
    scripted = "script_hash" in held
    params = _PARAMS + (_SCRIPT_PARAMS if scripted else "") + " END"
    checked = _LAST_RUN if scripted else _NO_CHECK
    joined = (
        " LEFT JOIN watch_scripts s ON s.script_hash = w.script_hash"
        " LEFT JOIN watch_script_runs n ON n.watch_id = w.watch_id"
        if scripted
        else ""
    )
    _built_again(
        conn,
        "work_item_watches",
        planning_store.WATCHES,
        f"SELECT w.watch_id, w.work_item_id, w.condition, {params}, {_KEPT}, {checked}"  # noqa: S608 - constant text
        f" FROM work_item_watches w{joined} ORDER BY w.rowid",
    )
    conn.execute(
        "UPDATE work_item_watches SET outcome_key = NULL, outcome_values = NULL"
        " WHERE outcome_key IN (?, ?)",
        _WORDS,
    )
    return True


def prior_acceptance(conn: sqlite3.Connection, work_item_id: str) -> tuple[str, str] | None:
    """The basis an item put off stood on just before, and when it was accepted; None when it
    stood unaccepted.

    It is the last `accepted` event with no move to triage after it, which takes a basis
    away. An item accepted before the events were kept has none: then the state it was put
    off from says it, since no item stands at work, ready, in review, blocked or, for a goal
    or stage, open without a basis.
    """

    [workflow] = conn.execute(
        "SELECT workflow_id FROM work_items WHERE work_item_id = ?", (work_item_id,)
    ).fetchone()
    categories = dict(
        conn.execute(
            "SELECT key, category FROM workflow_states WHERE workflow_id = ?", (workflow,)
        ).fetchall()
    )
    recorded: tuple[str, str] | None = None
    before = ""
    entered = ""
    for action, detail, at in conn.execute(
        "SELECT action, detail, created_at FROM work_item_events WHERE work_item_id = ?"
        " AND action IN ('accepted', 'created', 'transitioned', 'opened') ORDER BY id",
        (work_item_id,),
    ):
        if action == "accepted":
            recorded = (str(detail).split(":", 1)[0].strip(), str(at))
            continue
        key = str(detail).split(":", 1)[0].strip()
        category = model.SERVICE_CATEGORY if action == "opened" else str(categories.get(key, ""))
        if category == "triage":
            recorded, entered = None, ""
        if category != "deferred":
            before = category
        if category in _ACCEPTED and not entered:
            entered = str(at)
    if recorded is None and before in _ACCEPTED:
        return _UNRECORDED, entered
    return recorded


def _put_offs(conn: sqlite3.Connection) -> dict[str, int] | None:
    """How many conditions of put-off work the table was built again with, and how many of
    their items had been accepted; None when it stood as declared already."""

    held = _columns(conn, "work_item_deferrals")
    if "condition" in held:
        return None
    _built_again(
        conn,
        "work_item_deferrals",
        planning_store.DEFERRALS,
        f"SELECT {', '.join(held)}, NULL, NULL, NULL, {_NO_CHECK}, NULL, NULL, NULL, NULL"  # noqa: S608 - the table's own columns
        " FROM work_item_deferrals ORDER BY rowid",
    )
    items = [str(row[0]) for row in conn.execute("SELECT work_item_id FROM work_item_deferrals")]
    accepted = {item: found for item in items if (found := prior_acceptance(conn, item))}
    conn.executemany(
        "UPDATE work_item_deferrals SET accepted_basis = ?, accepted_at = ? WHERE work_item_id = ?",
        [(basis, at, item) for item, (basis, at) in accepted.items()],
    )
    return {"put_off": len(items), "accepted": len(accepted)}


def _approvals(conn: sqlite3.Connection, now: str) -> list[str]:
    """Drop the tables of the approval, once the watches hold what they had of them, and
    withdraw what still asks about a script; the tables dropped."""

    found = [name for name in APPROVAL_TABLES if planning_store.has_table(conn, name)]
    if "watch_scripts" in found:
        conn.execute(
            "UPDATE work_item_requests SET status = 'expired', expired_reason = 'withdrawn',"
            " resolved_at = ?, revision = revision + 1 WHERE status = 'pending'"
            " AND request_id IN (SELECT request_id FROM watch_scripts)",
            (now,),
        )
    conn.execute(
        "UPDATE work_item_requests SET prompt_key = NULL, prompt_values = NULL"
        " WHERE prompt_key = ?",
        (_ASKED,),
    )
    for name in found:
        conn.execute(f"DROP TABLE {name}")
    return found


def _needed(conn: sqlite3.Connection, _context: store_steps.Context) -> bool:
    return (
        "params" not in _columns(conn, "work_item_watches")
        or "condition" not in _columns(conn, "work_item_deferrals")
        or any(planning_store.has_table(conn, name) for name in APPROVAL_TABLES)
        or not all(planning_store.has_table(conn, name) for name in planning_store.CONDITION_TABLES)
        or planning_store.participation_keys_refused(conn)
    )


def _add(conn: sqlite3.Connection, context: store_steps.Context) -> dict[str, object]:
    built = _watches(conn)
    put_offs = _put_offs(conn)
    dropped = _approvals(conn, context.now)
    # Their rows are not missing: `rows-kept` counts them with what the step carried over.
    context.memo["tables_dropped"] = dropped
    for statement in (*planning_store.WATCH_INDEXES, *planning_store.CONDITION_STORAGE):
        conn.execute(statement)
    planning_store.widen_participation_keys(conn)
    return {"watches": built, "put_offs": put_offs, "dropped": dropped}


def _present(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    if _needed(conn, context):
        raise store_steps.UnmetError("the store lacks the conditions by name and parameters")
    unread = [
        str(watch_id)
        for watch_id, params in conn.execute("SELECT watch_id, params FROM work_item_watches")
        if not isinstance(json.loads(str(params)), dict)
    ]
    if unread:
        raise store_steps.UnmetError(f"watches with no parameters: {', '.join(unread)}")


STEP = store_steps.Step(
    "conditions",
    "the conditions of watches and of put-off work, by name and parameters",
    _add,
    _needed,
    _present,
)
