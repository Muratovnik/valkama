"""What an agent said its work would take, named as it took it: the rows and their step.

An estimate is whole minutes of agent work, subagents included, from the moment it is named
until the task closes, or until the step is ticked. Each one is a row that never changes: a
new estimate, by the holder or by whoever takes the work over, adds a row that again says
what is left from there. `step_id` is null on an estimate of the whole task. The call says
who named it, so the model and the effort are read from that agent's usage and never copied.
Beside each row stands an `estimated` event of the history: its detail is the minutes, and
`: <step>` behind them on an estimate of one step. The order of the events, not of the
clock, says whether an estimate still stands (`stands`).

The plan of a task is its first estimate, when it was named as an agent first took the task,
or, by whoever got it from the queue or a launch, in the first write after that (`plan`). A
task first taken without one has no plan, whatever is named later. A person's own claim is no
taking: a person names no estimate and spends no agent time.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass

from .. import store_steps, utc
from ..schema_script import execute_script
from . import calls, model
from . import store as planning_store

TABLE = "work_item_estimates"
#: The minutes an estimate may name.
LEAST = 1
MOST = 6000
SCHEMA = f"""
CREATE TABLE IF NOT EXISTS work_item_estimates(
    estimate_id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    step_id TEXT,
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN {LEAST} AND {MOST}),
    named_at TEXT NOT NULL,
    call_id INTEGER REFERENCES execution_events(id)
);
CREATE INDEX IF NOT EXISTS work_item_estimates_item
    ON work_item_estimates(work_item_id, step_id, estimate_id);
"""


def _needed(conn: sqlite3.Connection, _context: store_steps.Context) -> bool:
    return (
        not planning_store.has_table(conn, TABLE)
        or planning_store.event_actions_refused(conn)
        or planning_store.participation_keys_refused(conn, ("estimate_required",))
    )


def _add(conn: sqlite3.Connection, _context: store_steps.Context) -> dict[str, object]:
    created = not planning_store.has_table(conn, TABLE)
    execute_script(conn, SCHEMA)
    planning_store.widen_event_actions(conn)
    planning_store.widen_participation_keys(conn)
    return {"tables": [TABLE] if created else []}


def _present(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    if _needed(conn, context):
        raise store_steps.UnmetError("the store lacks the named estimates, their event or setting")


STEP = store_steps.Step(
    "named-estimates",
    "the estimates named as work is taken, their event and their setting",
    _add,
    _needed,
    _present,
)

#: The calls that hand out a task nobody could estimate before seeing it.
QUEUE_TOOLS = ("claim_ready_work_item", "/api/planning/work-item/claim-ready")
_QUEUE_SQL = ", ".join(f"'{tool}'" for tool in QUEUE_TOOLS)
#: Whether the call `c` handed a task out so.
_HANDED_OUT = f"(c.identity_source = '{calls.LAUNCH}' OR c.tool IN ({_QUEUE_SQL}))"
#: Calls that take no work as an agent does: a person's, and Valkama's own.
_NOT_AGENTS = f"'{calls.BROWSER}', '{calls.VALKAMA}'"


def minutes(value: object) -> int | None:
    """The minutes a caller names, or None when it names none."""

    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool) or not LEAST <= value <= MOST:
        raise model.PlanningError(
            f"estimate_minutes is whole minutes of agent work, from {LEAST} to {MOST}"
        )
    return value


def add(conn: sqlite3.Connection, item: str, named: int, step: str | None) -> None:
    """Keep one estimate, as part of the call in progress. The caller logs its event."""

    conn.execute(
        "INSERT INTO work_item_estimates(work_item_id, step_id, minutes, named_at, call_id)"
        " VALUES(?,?,?,?,?)",
        (item, step, named, utc.milliseconds(utc.now()), calls.call_id(conn, item)),
    )


def _named_since_held(conn: sqlite3.Connection, item: str) -> bool:
    """Whether the task was estimated since its present holding began: the newest of its
    estimates, releases and takeovers is an estimate. One of a step carries the step's text."""

    newest = conn.execute(
        "SELECT action FROM work_item_events WHERE work_item_id = ?"
        " AND (action IN ('released', 'taken_over')"
        "  OR (action = 'estimated' AND detail NOT GLOB '*[^0-9]*'))"
        " ORDER BY id DESC LIMIT 1",
        (item,),
    ).fetchone()
    return newest is not None and newest[0] == "estimated"


def _by_caller(conn: sqlite3.Connection, item: str, step: str | None) -> bool:
    """Whether the newest estimate of the task, or of the step, is the calling agent's own."""

    newest = conn.execute(
        "SELECT c.session_id, c.agent_id FROM work_item_estimates n"
        " LEFT JOIN execution_events c ON c.id = n.call_id"
        " WHERE n.work_item_id = ? AND n.step_id IS ? ORDER BY n.estimate_id DESC LIMIT 1",
        (item, step),
    ).fetchone()
    return newest is not None and tuple(newest) == calls.caller()


def stands(conn: sqlite3.Connection, item: str, step: str | None = None) -> bool:
    """Whether the caller, who holds the task or the step, needs to name no new estimate."""

    return _by_caller(conn, item, step) and (step is not None or _named_since_held(conn, item))


def due(conn: sqlite3.Connection, row: sqlite3.Row) -> bool:
    """Whether the task was handed out by the queue or a launch and not estimated since."""

    if row["claim_call_id"] is None:
        return False
    handed = conn.execute(
        f"SELECT {_HANDED_OUT} FROM execution_events c WHERE c.id = ?",  # noqa: S608 - constants
        (row["claim_call_id"],),
    ).fetchone()
    return bool(handed and handed[0]) and not _named_since_held(conn, str(row["work_item_id"]))


@dataclass(frozen=True)
class Named:
    """One estimate as the store keeps it, with the session and agent that named it."""

    item: str
    step: str | None
    minutes: int
    named_at: str
    call_id: int | None
    session_id: str | None
    agent_id: str | None

    @property
    def agent(self) -> tuple[str, str]:
        """Who named it, as the usage rows spell an agent: the session's own is empty."""

        return self.session_id or "", self.agent_id or ""


def of_items(conn: sqlite3.Connection, items: Iterable[str]) -> dict[str, list[Named]]:
    """Every estimate of these items, each item's in the order they were named."""

    found: dict[str, list[Named]] = {}
    for row in conn.execute(
        "SELECT n.work_item_id, n.step_id, n.minutes, n.named_at, n.call_id, c.session_id,"
        " c.agent_id FROM work_item_estimates n LEFT JOIN execution_events c ON c.id = n.call_id"
        " WHERE n.work_item_id IN (SELECT value FROM json_each(?)) ORDER BY n.estimate_id",
        (json.dumps(list(items)),),
    ):
        named = Named(*row)
        found.setdefault(named.item, []).append(named)
    return found


@dataclass(frozen=True)
class Taking:
    """The first time an agent took a task: when, in which call, and whether it was handed
    out by the queue or a launch."""

    at: str
    call_id: int | None
    handed_out: bool


def first_takings(conn: sqlite3.Connection, items: Iterable[str]) -> dict[str, Taking]:
    """When an agent first took each of these tasks; none for one no agent took whole."""

    return {
        str(item): Taking(str(at), call, bool(handed))
        for item, at, call, handed in conn.execute(
            f"SELECT e.work_item_id, e.created_at, e.call_id, {_HANDED_OUT}"  # noqa: S608 - constants
            " FROM json_each(?) j JOIN work_item_events e ON e.id = ("
            "  SELECT f.id FROM work_item_events f LEFT JOIN execution_events d ON d.id = f.call_id"
            "  WHERE f.work_item_id = j.value AND f.action IN ('claimed', 'taken_over')"
            f"  AND COALESCE(d.identity_source, '') NOT IN ({_NOT_AGENTS})"
            "  ORDER BY f.id LIMIT 1)"
            " LEFT JOIN execution_events c ON c.id = e.call_id",
            (json.dumps(list(items)),),
        )
    }


def plan(conn: sqlite3.Connection, taking: Taking | None, named: Iterable[Named]) -> Named | None:
    """The plan among a task's estimates, in the order they were named, or None (see the module)."""

    first = next((one for one in named if one.step is None), None)
    if first is None or first.call_id is None or taking is None or taking.call_id is None:
        return None
    if first.call_id == taking.call_id:
        return first
    if not taking.handed_out:
        return None
    # The next write must be this one: nobody let the task go, and its holder wrote nothing.
    between = conn.execute(
        "SELECT EXISTS(SELECT 1 FROM work_item_events WHERE work_item_id = :item"
        "  AND action IN ('released', 'taken_over') AND call_id BETWEEN :taken AND :named)"
        " OR EXISTS(SELECT 1 FROM execution_events WHERE kind = 'planning_write'"
        "  AND work_item_id = :item AND session_id = :session AND agent_id IS :agent"
        "  AND id > :taken AND id < :named)",
        {
            "item": first.item,
            "taken": taking.call_id,
            "named": first.call_id,
            "session": first.session_id,
            "agent": first.agent_id,
        },
    ).fetchone()
    return None if between[0] else first


def shown(conn: sqlite3.Connection, item: str) -> dict | None:
    """What a claim answers of the task's estimate: the newest, and the plan or null."""

    named = [one for one in of_items(conn, [item]).get(item, []) if one.step is None]
    if not named:
        return None
    found = plan(conn, first_takings(conn, [item]).get(item), named)
    return {
        "minutes": named[-1].minutes,
        "plan_minutes": None if found is None else found.minutes,
    }
