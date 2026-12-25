"""Where work put off goes once its condition comes, and what it goes back with.

One rule, read by the write that brings the work back (`service.return_deferred`) and by the
record that says beforehand what will happen (`comes_back`), so the two never disagree. The
first line that holds decides, by what was chosen as the work was put off
(`deferral.Then`):

- nothing was chosen, on work put off before schema 37: the owner is asked under goals and
  stages all accepted and open, and anything else returns to triage;
- `ask`: the owner is asked;
- `work`, and the item stood accepted as it was put off: it is ready again on that
  acceptance, and a goal or stage is open again;
- `work`, and every goal and stage over it is accepted and open now: it is ready, accepted
  as work under them is (`inherited`), where the owner's setting `task_in_goal` leaves such
  work to the agent, and the owner is asked where it does not;
- `work`, never accepted: it returns to triage.

An item whose workflow has no state to go to that way stays put off, and the owner is asked.
A goal with no parent that returns to triage is the owner's to take on where the setting
`proposed_goal` says so, as one an agent proposes: they are asked about it there.

It reads and writes nothing, and sits below the read model and the service.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Mapping
from dataclasses import dataclass

from . import deferral, item_tree, model, participation, states

#: Where the work goes: to its ready state, open again for a goal or stage; nowhere until
#: the owner answers; or to triage. The record names the same words (`comes_back`).
READY, QUESTION, TRIAGE = "ready", "question", "triage"


@dataclass(frozen=True)
class Return:
    """Where one item goes as its condition comes: the state it is moved to, None while the
    owner is asked; the acceptance it had, given back whole; and whether the owner is asked about
    the goal once it lies in triage."""

    place: str
    target: sqlite3.Row | None = None
    accepted: deferral.Accepted | None = None
    asks_goal: bool = False


def decide(
    conn: sqlite3.Connection,
    row: Mapping[str, object] | sqlite3.Row,
    held: deferral.Held | None,
    settings: participation.Settings,
) -> Return:
    """Where the put-off item `row` goes, by the condition it stands on and the tree now."""

    then = None if held is None or held.then is None else held.then.action
    if then == deferral.ASK:
        return Return(QUESTION)
    space = str(row["planning_space_id"])
    parent = None if row["parent_id"] is None else str(row["parent_id"])
    inside = item_tree.accepted_chain(conn, parent)
    accepted = None if held is None else held.accepted
    if then == deferral.WORK and (accepted is not None or inside):
        if accepted is None and settings.mode(space, "task_in_goal") == participation.HUMAN:
            return Return(QUESTION)
        if row["kind"] != model.CONTAINER_KIND:
            target = states.reachable(conn, row, "ready")
        elif states.reachable(conn, row, model.SERVICE_CATEGORY) is None:
            target = None
        else:
            # A goal or stage opens by a move to ready, whichever state that is.
            target = states.first_state(conn, str(row["workflow_id"]), "ready")
        return Return(QUESTION) if target is None else Return(READY, target, accepted)
    target = states.reachable(conn, row, "triage")
    if target is None or inside:
        return Return(QUESTION)
    asks = (
        row["kind"] == model.CONTAINER_KIND
        and parent is None
        and settings.mode(space, "proposed_goal") == participation.HUMAN
    )
    return Return(TRIAGE, target, asks_goal=asks)


def to_agents(
    conn: sqlite3.Connection, row: Mapping[str, object] | sqlite3.Row, found: Return
) -> Return:
    """The same for work whose condition did not come: where the owner was to be asked, an agent
    decides in triage instead, since what they were to be asked on is not there. An item
    whose workflow has no triage to go to asks them all the same."""

    if found.target is not None and not found.asks_goal:
        return found
    target = states.reachable(conn, row, "triage")
    return found if target is None else Return(TRIAGE, target)


def if_put_off(conn: sqlite3.Connection, row: sqlite3.Row, settings: participation.Settings) -> str:
    """Where the open item `row` would go once a condition came, were it put off now to go back
    by itself, in the words of `comes_back`: what the form says before the write."""

    deferred = states.reachable(conn, row, "deferred")
    if deferred is None:
        return READY
    accepted = (
        None
        if row["acceptance"] is None
        else deferral.Accepted(str(row["acceptance"]), row["accepted_at"])
    )
    put_off = {**dict(row), "state_id": str(deferred["state_id"])}
    found = decide(conn, put_off, deferral.to_work(accepted), settings)
    return QUESTION if found.asks_goal else found.place


def comes_back(conn: sqlite3.Connection, row: sqlite3.Row, settings: participation.Settings) -> str:
    """What the record of a put-off item says will happen when its condition comes, as the
    tree and the settings stand now: `ready`, `question` or `triage`. A goal the owner is
    asked about in triage says `question`."""

    found = decide(conn, row, deferral.held(conn, str(row["work_item_id"])), settings)
    return QUESTION if found.asks_goal else found.place


__all__ = [
    "QUESTION",
    "READY",
    "TRIAGE",
    "Return",
    "comes_back",
    "decide",
    "if_put_off",
    "to_agents",
]
