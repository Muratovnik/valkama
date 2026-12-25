"""The one read model every Planning view is built from.

It is deliberately flat. The Board era shipped a payload already grouped into
six lanes, so Kanban was the only view the data could express and a list or a
graph had to take the grouping apart again. Here the states, the items and the
links arrive separately and each view decides what to do with them — which is
what makes Kanban one view rather than the model.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable

from ..projects import project_registry
from ..reference_sql import human_id_sql
from ..store_identity.metadata import read_store_metadata
from . import (
    event_detail,
    item_projects,
    item_tree,
    label_hints,
    leases,
    live_work,
    model,
    participation,
    read_model,
    service,
    standing,
    states,
    task_work,
    timing,
    wait_outcomes,
)

READ_MODEL_INTERFACE = f"{model.PLANNING_INTERFACE}-read-model"


@read_model.whole_store_read()
def planning_payload(
    conn: sqlite3.Connection,
    *,
    space: str | None = None,
    project: str | None = None,
    work: bool = False,
) -> dict:
    """One space's whole graph: its workflow, its items, and the edges between.

    A space's read holds its items and the items of other spaces that name one of
    its projects, each marked `other_space` (`service.list_work_items`), and every
    link with an end among them. The end of such a link the read does not hold is
    in `other_space_ends`. `project` narrows the read to the items naming it, and
    other spaces bring theirs only when it is one of the space's projects. Each item
    carries `parent`, its parent's reference (`read_model.parent_references`), or None.
    `work` gives each task at work its `work` (`task_work`), and the read `unplaced_agents`,
    the subagents of the space's sessions that work on no known task: a page that does not
    know the fields does not ask for them.
    """

    spaces = service.list_planning_spaces(conn)
    if not spaces:
        return {
            "interface_version": READ_MODEL_INTERFACE,
            "planning_spaces": [],
            "planning_space": None,
            "workflow": None,
            "work_items": [],
            "links": [],
            "other_space_ends": [],
            "stale_claims": [],
            "live_work": {},
            **({"unplaced_agents": 0} if work else {}),
        }
    chosen = service.get_planning_space(conn, space or spaces[0]["planning_space_id"])
    space_id = str(chosen["planning_space_id"])
    with read_model.for_work(work):
        items = service.list_work_items(
            conn, space=space_id, project=project, other_spaces=True, limit=None
        )
    # Each row names its parent by reference, one statement for them all: another
    # space's card stands under a parent this read does not hold.
    parents = read_model.parent_references(conn, (item["parent_id"] for item in items))
    timing.put(conn, items)
    blocked = {
        item["work_item_id"]: item["state"]["key"]
        for item in items
        if item["state"] and item["state"]["category"] == "blocked"
    }
    reasons = standing.blocked_reasons(conn, blocked) if blocked else {}
    for item in items:
        if item["work_item_id"] in reasons:
            item["blocked_reason"] = reasons[item["work_item_id"]]
        item["parent"] = parents.get(str(item["parent_id"])) if item["parent_id"] else None
    # Work that stands ready says what its waits brought, which whoever takes it hears.
    wait_outcomes.put(
        conn, [item for item in items if item["state"] and item["state"]["category"] == "ready"]
    )
    links, ends = _links(conn, items)
    workflow = chosen.pop("workflow")
    # The store this read is of names the spaces its projects are bound to.
    listing = project_registry.read_registry()
    data_scope_id = str(read_store_metadata(conn)["data_scope_id"])
    spaces = item_projects.with_projects(spaces, listing, data_scope_id)
    (shown,) = item_projects.with_projects([chosen], listing, data_scope_id)
    settings = participation.load(conn)
    # Which items an agent is at work on now: by `live_work`'s rule, and only for the
    # items that have some.
    placement = live_work.placed(conn, items, settings=settings)
    unplaced = {}
    if work:
        task_work.put(conn, items, settings=settings, placement=placement)
        task_work.on_named(conn, ends, settings=settings)
        unplaced["unplaced_agents"] = task_work.unplaced(conn, placement, str(chosen["key"]))
    return {
        "interface_version": READ_MODEL_INTERFACE,
        "planning_spaces": spaces,
        "planning_space": shown,
        "workflow": workflow,
        "work_items": items,
        "links": links,
        "other_space_ends": ends,
        "stale_claims": stale_claims(conn, settings=settings, space=space_id),
        "live_work": placement.live,
        **unplaced,
    }


def space_payload(conn: sqlite3.Connection, *, space: str) -> dict:
    """A space without its work: what a card is drawn with, a new task is filed by and the
    space's settings start from, none of which needs the thousands of items beside it.

    `labels` are those its own items carry, each with how many carry it.
    """

    shown = service.get_planning_space(conn, space)
    space_id = str(shown["planning_space_id"])
    workflow = shown.pop("workflow")
    data_scope_id = str(read_store_metadata(conn)["data_scope_id"])
    (shown,) = item_projects.with_projects([shown], project_registry.read_registry(), data_scope_id)
    return {
        "interface_version": READ_MODEL_INTERFACE,
        "planning_space": shown,
        "workflow": workflow,
        "labels": label_hints.in_use(conn).get(space_id, {}),
    }


def open_containers_payload(conn: sqlite3.Connection, *, space: str) -> dict:
    """The space's open goals and stages, under one of which an item may be put.

    Apart from `space_payload`, which every card opened by its address waits for: where a goal
    stands is told from the whole tree under it, and only a choice of a parent asks that.
    """

    space_id = str(service.get_planning_space(conn, space)["planning_space_id"])
    return {
        "interface_version": READ_MODEL_INTERFACE,
        "parents": service.open_containers(conn, space_id),
    }


def stale_claims(
    conn: sqlite3.Connection, *, settings: participation.Settings, space: str | None = None
) -> list[dict]:
    """Held items whose holder is no longer there, so their ownership is abandoned.

    Abandoned by the lease's own rule (`leases.abandoned`): a lease a confirmed
    session holds when it reads `stale`, in its grace or not, however recently
    somebody else touched the item, and never while it is `live`; a claim no
    session proved when its item has had no event for the quiet period of its
    space (`leases.quiet_period`, read from `settings`, the read's snapshot), the
    owner's own claim from the browser and a launch's for its runner alike.
    Such a claim stays here only until the next sweep releases it.

    A claim only stands where somebody is supposed to be working: at work or
    blocked at it. The categories are asked of the workflow rather than named, so
    a space that calls its states something else is still covered.
    """

    clauses = [
        "w.claim_ref != ''",
        "s.category IN (SELECT value FROM json_each(?))",
    ]
    parameters: list[object] = [json.dumps(model.HELD_CATEGORIES)]
    if space is not None:
        clauses.append("w.planning_space_id = ?")
        parameters.append(read_model.space_identity(conn, space))
    query = service.with_clauses(
        f"SELECT w.*, {human_id_sql('p.key', 'w.number')} AS reference, s.key, s.name, s.category,"  # noqa: S608 - fixed SQL fragments, values bound separately
        " s.is_terminal,"
        " COALESCE(MAX(e.created_at), w.updated_at) AS last_event,"
        " CAST(julianday('now') - julianday(COALESCE(MAX(e.created_at), w.updated_at))"
        "  AS INTEGER) AS quiet_days"
        f" FROM {states.OPEN_ITEMS}"
        " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
        " LEFT JOIN work_item_events e ON e.work_item_id = w.work_item_id",
        clauses,
    )
    query += " GROUP BY w.work_item_id ORDER BY quiet_days DESC, w.number"
    abandoned = []
    rows = conn.execute(query, parameters).fetchall()
    asked = leases.questions_standing(conn, rows)
    for row in rows:
        lease = leases.lease(conn, row, settings=settings, asked=row["work_item_id"] in asked)
        if lease is None or not leases.abandoned(lease):
            continue
        abandoned.append(
            {
                "reference": row["reference"],
                "title": row["title"],
                "claim_ref": row["claim_ref"],
                "claim_state": lease.state,
                "state": (states.public_state(row) or {}).get("key"),
                "last_event": row["last_event"],
                "quiet_days": int(row["quiet_days"]),
            }
        )
    return abandoned


#: The list the history is told as beside the whole of it. `course` is how the work goes: filed,
#: moved, asked, answered, reported. The links, steps and claims beside them are the card's to
#: tell, and what the work came to is told by the day (`outcomes`).
ACTIVITY_LISTS = {
    "course": (
        "e.action IN ('created', 'transitioned', 'summarized', 'awaiting_confirmation',"
        " 'request_created', 'request_answered', 'request_declined')"
    ),
}


def _told_once(rows: Iterable[sqlite3.Row], limit: int) -> list[sqlite3.Row]:
    """The first `limit` rows the course tells, the newest first, read no further than it needs.

    It tells one write to an item once, by its newest event, or by the filing when the write
    filed it: a report written with the close is told by the close. A write's events stand
    together in the history.
    """

    told: dict[tuple, sqlite3.Row] = {}
    call = None
    for row in rows:
        if len(told) >= limit and (row["call_id"] is None or row["call_id"] != call):
            break
        call = row["call_id"]
        # An event no call wrote is a write of its own.
        key = (row["work_item_id"], row["id"] if call is None else f"call {call}")
        if key not in told or row["action"] == "created":
            told[key] = row
    return list(told.values())[:limit]


def activity_feed(
    conn: sqlite3.Connection,
    limit: int = 100,
    *,
    chosen: str | None = None,
    space: str | None = None,
) -> list[dict]:
    """The newest events of every space or of one, as recorded or told as a list."""

    bounded = max(1, min(int(limit), 500))
    clauses: list[str] = []
    parameters: list[object] = []
    if chosen is not None:
        clauses.append(ACTIVITY_LISTS[chosen])
    if space is not None:
        clauses.append("i.planning_space_id = ?")
        parameters.append(read_model.space_identity(conn, space))
    if chosen is None:
        parameters.append(bounded)
    found = conn.execute(
        # The category comes from the state the detail names, so a reader can
        # act on "this reached review" without knowing what that space calls it.
        # Only `created` and `transitioned` name a state there: any other detail,
        # an `opened` reason or a step's text among them, may read like a key.
        "SELECT e.*, i.number, i.title, i.kind, p.key, s.category FROM work_item_events e"  # noqa: S608 - fixed SQL fragments, values bound separately
        " JOIN work_items i ON i.work_item_id = e.work_item_id"
        " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
        " LEFT JOIN workflow_states s"
        "  ON e.action IN ('created', 'transitioned')"
        "  AND s.workflow_id = i.workflow_id"
        f"  AND s.key = {event_detail.STATE_KEY_SQL}"
        f"{' WHERE ' + ' AND '.join(clauses) if clauses else ''}"
        f" ORDER BY e.id DESC{' LIMIT ?' if chosen is None else ''}",
        parameters,
    )
    rows = found.fetchall() if chosen is None else _told_once(found, bounded)
    return [
        {
            # The event's own row id, which is what lets a reader say "newer
            # than what I already showed" without comparing timestamps that
            # several events share to the second.
            "event_id": int(row["id"]),
            "work_item_id": row["work_item_id"],
            "reference": model.human_id(str(row["key"]), int(row["number"])),
            "title": row["title"],
            "goal_or_stage": row["kind"] == model.CONTAINER_KIND,
            "action": row["action"],
            "detail": row["detail"],
            "state_category": row["category"],
            "author": row["author"],
            "at": row["created_at"],
        }
        for row in rows
    ]


#: The shape a state's category gets in a Mermaid node, so a reader sees a
#: finished item and a blocked one without reading the label; an accepted open
#: goal or stage takes the shape of what it derives.
MERMAID_SHAPES = {
    "completed": ("([", "])"),
    "blocked": ("{{", "}}"),
    "not_started": ("[[", "]]"),
    "in_progress": ("[/", "/]"),
    "awaiting_confirmation": ("[(", ")]"),
}


def _depths(blockers: dict[str, list[str]]) -> dict[str, int]:
    """Resolve each item after its blockers, without a call frame for every edge.

    A blocker outside this view contributes depth zero. So does an edge back to
    the current path, which leaves a cycle visible without following it forever.
    """
    depth: dict[str, int] = {}
    for root in blockers:
        if root in depth:
            continue
        path = {root}
        stack = [(root, iter(blockers[root]))]
        while stack:
            identity, remaining = stack[-1]
            child = next(remaining, None)
            if child is None:
                depth[identity] = max(
                    (1 + depth.get(source, 0) for source in blockers[identity]), default=0
                )
                path.remove(identity)
                stack.pop()
            elif child in blockers and child not in depth and child not in path:
                path.add(child)
                stack.append((child, iter(blockers[child])))
    return depth


def graph_payload(
    conn: sqlite3.Connection, *, space: str | None = None, project: str | None = None
) -> dict:
    """The space as a dependency graph: parents, blockers, provenance, frontier.

    Depth is the longest chain of unfinished blockers behind an item, which is
    what makes the ready frontier obvious: depth zero, startable, unheld and not
    a container is workable now. Everything here is computed from the store
    rather than from a lane name, so a space that renames its states keeps its
    frontier. Its nodes are the items of the space's read (`planning_payload`),
    other spaces' marked `other_space`, and `other_space_ends` the ends of its
    edges it holds no node for.
    """

    payload = planning_payload(conn, space=space, project=project)
    if payload["planning_space"] is None:
        return {
            "interface_version": READ_MODEL_INTERFACE,
            "planning_space": None,
            "nodes": [],
            "edges": [],
            "other_space_ends": [],
        }
    items = {str(item["work_item_id"]): item for item in payload["work_items"]}
    edges = list(payload["links"])
    # A block holds while its source is open, and the link names the source's
    # state whichever space it lives in: a finished blocker in another space
    # must not make an item wait, nor an open one go unseen.
    blockers: dict[str, list[str]] = {identity: [] for identity in items}
    for edge in payload["links"]:
        if edge["kind"] == "blocks" and edge["to"] in blockers and edge["is_terminal"] is False:
            blockers[edge["to"]].append(edge["from"])
    edges.extend(
        {"from": str(item["parent_id"]), "to": identity, "kind": "parent"}
        for identity, item in items.items()
        if item["parent_id"] is not None and str(item["parent_id"]) in items
    )
    depth = _depths(blockers)
    nodes = []
    for identity, item in items.items():
        level = depth[identity]
        nodes.append(
            {
                "work_item_id": identity,
                "reference": item["reference"],
                "title": item["title"],
                "kind": item["kind"],
                "state": item["state"],
                "open": item["open"],
                "container_state": item["container_state"],
                "priority": item["priority"],
                "claim_ref": item["claim_ref"],
                # A close ends the claim; these say when, and who held it then.
                "closed_at": item["closed_at"],
                "last_claim_ref": item["last_claim_ref"],
                "parent_id": item["parent_id"],
                # It comes from the item's own record: readiness is one
                # question with one answer, and the depth below is the only
                # thing this projection adds to it.
                "depth": level,
                "workable": item["workable"] and level == 0,
                "other_space": item["other_space"],
            }
        )
    return {
        "interface_version": READ_MODEL_INTERFACE,
        "planning_space": payload["planning_space"],
        "nodes": nodes,
        "edges": edges,
        "other_space_ends": payload["other_space_ends"],
    }


def graph_mermaid(payload: dict) -> str:
    """The same graph as a Mermaid flowchart, for a document or a review."""

    lines = ["flowchart LR"]
    for node in payload["nodes"]:
        shape = node["state"]["category"] if node["state"] is not None else node["container_state"]
        opening, closing = MERMAID_SHAPES.get(shape, ("[", "]"))
        title = str(node["title"]).replace('"', "'")[:60]
        lines.append(
            f'  {_mermaid_id(node["reference"])}{opening}"{node["reference"]} {title}"{closing}'
        )
    names = {str(node["work_item_id"]): str(node["reference"]) for node in payload["nodes"]}
    arrows = {"blocks": "-->", "parent": "-.->", "discovered-from": "==>", "relates-to": "---"}
    for edge in payload["edges"]:
        arrow = arrows.get(edge["kind"])
        if arrow is None or edge["from"] not in names or edge["to"] not in names:
            continue  # an edge to another space has no node here to point at
        lines.append(
            f"  {_mermaid_id(names[edge['from']])} {arrow} {_mermaid_id(names[edge['to']])}"
        )
    frontier = [node["reference"] for node in payload["nodes"] if node["workable"]]
    lines.extend(f"  class {_mermaid_id(reference)} ready" for reference in frontier)
    if frontier:
        lines.append("  classDef ready stroke-width:3px")
    return "\n".join(lines)


def _mermaid_id(reference: str) -> str:
    """A Mermaid node id: a reference with its separator removed."""

    return str(reference).replace("-", "_")


def _links(conn: sqlite3.Connection, items: list[dict]) -> tuple[list[dict], list[dict]]:
    """Every link with an end among the items read, each naming its source, and the
    ends of those links the read does not hold.

    Both directions and every kind: a space's read draws its links with other
    spaces. The source is the end a reader asks about: a block holds while its
    source is open, and that source may lie outside the read, so its reference and
    state come with the link. Only links leaving the space used to be read, so a
    blocker in another space was missing from every view: an item was not workable
    and nothing said why, and a finished foreign blocker could not be told from an
    open one. The source's state comes the way every link names an end
    (`read_model.end_state`): null, with the reason beside it, when the store
    cannot resolve it — which never means the source is open. A chain's edges name
    their source the same way.
    """

    held = [str(item["work_item_id"]) for item in items]
    rows = conn.execute(
        "WITH held(work_item_id) AS (SELECT value FROM json_each(?))"
        " SELECT l.from_id, l.to_id, l.kind, f.number, p.key AS space_key,"
        " s.name AS state_name, s.category AS state_category, s.is_terminal"
        " FROM work_item_links l"
        " JOIN work_items f ON f.work_item_id = l.from_id"
        " JOIN planning_spaces p ON p.planning_space_id = f.planning_space_id"
        " LEFT JOIN workflow_states s ON s.state_id = f.state_id"
        " WHERE l.from_id IN (SELECT work_item_id FROM held)"
        "  OR l.to_id IN (SELECT work_item_id FROM held) ORDER BY l.id",
        (json.dumps(held),),
    ).fetchall()
    ends = item_tree.below(conn, read_model.service_ends(rows, "from_id"))
    edges = [
        {
            "from": str(row["from_id"]),
            "to": str(row["to_id"]),
            "kind": str(row["kind"]),
            "reference": model.human_id(str(row["space_key"]), int(row["number"])),
            **read_model.end_state(row, ends.container_state(str(row["from_id"]))),
        }
        for row in rows
    ]
    outside = {str(row[end]) for row in rows for end in ("from_id", "to_id")} - set(held)
    return edges, read_model.other_space_ends(conn, outside)
