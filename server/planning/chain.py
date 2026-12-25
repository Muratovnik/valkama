"""One chain of work: what an item's work grew into, and whether it converges.

A goal's tree says what was planned. It does not say what the work turned
into: an item found while doing a child is linked `discovered-from` it, and
often lands under another goal or under none, so the goal can close with every
child done while the work it started is still growing elsewhere. A chain follows
that growth.

For a root R, scope `tree` is everything under R, at any depth. Scope `chain`
starts from R's children and keeps adding, until nothing new is found, every
item discovered from R or from a member and every child of a member. The walk goes downward only: it never adds
a member's parent and never follows `discovered-from` upstream. `relates-to`
and `duplicates` never extend it, because they join otherwise unrelated work —
followed, they merge most of a space into one chain — and `blocks` says what
must finish first, not where the work came from. R itself is never a member, and
members stay in R's planning space.

The chain's edges are its `discovered-from` links between R and the members,
and every `blocks` link into one of them wherever its source lives: a member
waits on its blocker whether or not that blocker belongs to the chain, or even
to the space, and a reader of the chain must be able to say so. Each edge names
its source the way a space view's link does — reference and state, unknown when
the store cannot resolve that state (`read_model.end_state`), never open.

Everything is read in one query per table and computed here, so a space of a
thousand items answers in one pass rather than one read per member; only a held
member costs one more, to read its lease. Readiness is the read model's own
rule, asked through `queue.withheld` with facts loaded in bulk, and so is a
member's `queue_order`: its place in its space's queue, null when the queue does
not give it. The members come in the total order of every read of many items
(`queue.list_key`), not by number. A member's state is what `states.public_state` shows, and an accepted open
container's what it derives, from the same `item_tree` read of the space: its
`state` is null, and the counts put it in `by_container_state`, never in a
category of its own. The days, `series` and `recent`, count the tasks alone, as Volumes counts
a goal's.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from collections.abc import Container, Mapping, Sequence
from dataclasses import replace
from datetime import date, datetime, timedelta

from .. import utc
from . import (
    item_projects,
    item_tree,
    leases,
    lineage,
    model,
    participation,
    queue,
    read_model,
    repeats,
    standing,
    states,
    task_work,
)

#: The scopes a chain is read in.
SCOPES = ("chain", "tree")
#: How many days, today included, the `recent` window covers.
RECENT_DAYS = 7
#: The link kinds a chain answers as edges. `discovered-from` is also what
#: extends the boundary; `blocks` only describes it, and may come from outside.
EDGE_KINDS = ("blocks", "discovered-from")


def utc_now() -> datetime:
    """The clock the chain read takes `today` from. Tests replace it through this module."""

    return utc.now()


def _check_scope(scope: str) -> None:
    model.refuse_retired("scope", scope)
    if scope not in SCOPES:
        raise model.PlanningError("scope must be chain or tree")


def ordered_members(conn: sqlite3.Connection, root: sqlite3.Row, scope: str) -> list[str]:
    """Only member ids in report order, without computing readiness or report totals."""

    _check_scope(scope)
    root_id = str(root["work_item_id"])
    space_id = str(root["planning_space_id"])
    if scope == "tree":
        tree = item_tree.work_tree(conn, [root_id])
        members = set(tree.nodes) - {root_id}
        tree = replace(tree, raised=repeats.raised(conn, items=members))
    else:
        tree = item_tree.of_spaces(conn, [space_id])
        links = conn.execute(
            "SELECT l.from_id, l.to_id, l.kind FROM work_item_links l"
            " JOIN work_items f ON f.work_item_id = l.from_id"
            " WHERE f.planning_space_id = ? AND l.kind = 'discovered-from'",
            (space_id,),
        ).fetchall()
        members = _members(root_id, scope, tree.nodes, tree.children, links)
    return queue.ordered_item_ids(conn, space_id, tree, members)


def chain(
    conn: sqlite3.Connection,
    reference: object,
    scope: str = "chain",
    *,
    member_reasons: bool = False,
    blocker_titles: bool = False,
    work: bool = False,
) -> dict:
    """The chain rooted at the named item, in the named scope.

    `work` gives each task at work among its members and at the start of its edges its `work`
    (`task_work`), so a row says a task waits as the task's card does.
    """

    _check_scope(scope)
    root = read_model.item_row(conn, reference)
    root_id = str(root["work_item_id"])
    space_id = str(root["planning_space_id"])
    key = str(
        conn.execute(
            "SELECT key FROM planning_spaces WHERE planning_space_id = ?", (space_id,)
        ).fetchone()[0]
    )
    rows = {
        str(row["work_item_id"]): row
        for row in conn.execute(
            "SELECT i.*, s.key AS state_key, s.name AS state_name,"
            " s.category AS state_category, s.is_terminal AS state_terminal,"
            " s.position AS state_position, ? AS space_key"
            " FROM work_items i JOIN workflow_states s ON s.state_id = i.state_id"
            " WHERE i.planning_space_id = ? ORDER BY i.number",
            (key, space_id),
        )
    }
    links = conn.execute(
        "SELECT l.from_id, l.to_id, l.kind, f.number, f.title, p.key AS space_key,"
        " s.name AS state_name, s.category AS state_category, s.is_terminal"
        " FROM work_item_links l"
        " JOIN work_items f ON f.work_item_id = l.from_id"
        " JOIN planning_spaces p ON p.planning_space_id = f.planning_space_id"
        " LEFT JOIN workflow_states s ON s.state_id = f.state_id"
        " JOIN work_items t ON t.work_item_id = l.to_id"
        " WHERE f.planning_space_id = ? OR t.planning_space_id = ? ORDER BY l.id",
        (space_id, space_id),
    ).fetchall()
    children: dict[str, list[str]] = {}
    for identity, row in rows.items():
        if row["parent_id"] is not None:
            children.setdefault(str(row["parent_id"]), []).append(identity)
    members = _members(root_id, scope, rows, children, links)
    # A finished member closed when it last entered its finished state, as every read says.
    closed_at = standing.entered(conn, [rows[m] for m in members if rows[m]["state_terminal"]])
    # How many members each scope holds, whichever was asked.
    totals = {
        other: len(members)
        if other == scope
        else len(_members(root_id, other, rows, children, links))
        for other in SCOPES
    }
    tree = item_tree.of_spaces(conn, [space_id])
    places = queue.places(queue.of_spaces(conn, [space_id], tree))
    sources = item_tree.below(conn, read_model.service_ends(links, "from_id"))
    settings = participation.load(conn)
    ends = members | {root_id}
    asked = [
        link
        for link in links
        if link["kind"] in EDGE_KINDS
        and str(link["to_id"]) in ends
        and (link["kind"] == "blocks" or str(link["from_id"]) in ends)
    ]
    edges = [
        {
            "from": str(link["from_id"]),
            "to": str(link["to_id"]),
            "kind": str(link["kind"]),
            "reference": model.human_id(str(link["space_key"]), int(link["number"])),
            **({"title": link["title"]} if blocker_titles and link["kind"] == "blocks" else {}),
            **read_model.end_state(link, sources.container_state(str(link["from_id"]))),
        }
        for link in asked
    ]

    found = []
    for identity in sorted(members, key=lambda item: queue.list_key(rows[item], tree)):
        row = rows[identity]
        terminal = bool(row["state_terminal"])
        parent = str(row["parent_id"]) if row["parent_id"] is not None else None
        withheld = queue.withheld(conn, row, tree, settings=settings)
        found.append(
            {
                "work_item_id": identity,
                "reference": model.human_id(key, int(row["number"])),
                "title": row["title"],
                "kind": model.outward_kind(row["kind"], row["parent_id"]),
                "state": _state(row),
                "open": not terminal,
                "container_state": tree.container_state(identity),
                "claim_ref": row["claim_ref"],
                "claim_state": leases.state(conn, row, settings=settings),
                "parent_reference": model.human_id(key, int(rows[parent]["number"]))
                if parent is not None and parent in rows
                else None,
                "created_at": row["created_at"],
                "closed_at": closed_at.get(identity) if terminal else None,
                "workable": not withheld,
                **({"withheld": withheld} if member_reasons and not terminal and withheld else {}),
                "queue_order": places.get(identity),
                "_parent_id": parent,
            }
        )
    if work:
        task_work.on_named(conn, found, settings=settings)
        task_work.on_named(conn, edges, settings=settings, by="from")
    # The days count tasks alone, as Volumes counts a goal's: a stage closed with its work is none.
    tasks = [
        member
        for member in found
        if rows[str(member["work_item_id"])]["kind"] != model.CONTAINER_KIND
    ]
    return {
        "root": {
            "work_item_id": root_id,
            "reference": model.human_id(key, int(root["number"])),
            "title": root["title"],
            "kind": model.outward_kind(root["kind"], root["parent_id"]),
            "has_children": root_id in children,
            "totals": totals,
            "above": _above(root_id, rows, tree, key),
        },
        "scope": scope,
        **_counts(found),
        "by_project": _by_project(conn, [rows[m["work_item_id"]] for m in found]),
        "origins": _origins(found, root_id, rows, key),
        "series": series(tasks, utc_offset=0),
        "recent": recent(tasks, utc_now().date(), utc_offset=0),
        "members": [
            {name: value for name, value in member.items() if name != "_parent_id"}
            for member in found
        ],
        "edges": edges,
    }


def _above(
    root_id: str, rows: Mapping[str, sqlite3.Row], tree: item_tree.Tree, key: str
) -> list[dict]:
    """The goal and stages the root stands under, the goal first, each with where it stands."""

    def parent(identity: str) -> str | None:
        found = rows[identity]["parent_id"]
        return str(found) if found is not None and str(found) in rows else None

    return [
        {
            "work_item_id": identity,
            "reference": model.human_id(key, int(rows[identity]["number"])),
            "title": rows[identity]["title"],
            "kind": model.outward_kind(rows[identity]["kind"], rows[identity]["parent_id"]),
            "state": _state(rows[identity]),
            "open": not rows[identity]["state_terminal"],
            "container_state": tree.container_state(identity),
        }
        for identity in reversed(list(lineage.ancestors(root_id, parent)))
    ]


def _state(row: sqlite3.Row) -> dict | None:
    """The state one row of the space shows, as `states.public_state` answers it."""

    return states.public_state(
        {
            "key": row["state_key"],
            "name": row["state_name"],
            "category": row["state_category"],
            "is_terminal": bool(row["state_terminal"]),
        }
    )


def _members(
    root_id: str,
    scope: str,
    rows: Container[str],
    children: Mapping[str, Sequence[str]],
    links: list[sqlite3.Row],
) -> set[str]:
    """Who belongs to the chain, by the definition in the module docstring."""

    if scope == "tree":
        return lineage.descendants(root_id, children)
    members = set(children.get(root_id, ()))
    discovered: dict[str, list[str]] = {}
    for link in links:
        # Stored from the item that was found to the item it was found from.
        if link["kind"] == "discovered-from":
            discovered.setdefault(str(link["to_id"]), []).append(str(link["from_id"]))
    pending = [root_id, *members]
    while pending:
        current = pending.pop()
        found = list(discovered.get(current, []))
        if current != root_id:
            found.extend(children.get(current, ()))
        for identity in found:
            if identity == root_id or identity in members or identity not in rows:
                continue
            members.add(identity)
            pending.append(identity)
    return members


def _counts(found: list[dict]) -> dict:
    """How many members are closed, open and workable, by category and by derived state.

    A member is counted by the state it shows: an accepted open container has no
    category, only what it derives, so it is in `by_container_state` alone.
    """

    closed = sum(1 for member in found if not member["open"])
    categories = Counter(
        str(member["state"]["category"]) for member in found if member["state"] is not None
    )
    derived = Counter(
        str(member["container_state"]) for member in found if member["container_state"]
    )
    return {
        "total": len(found),
        "closed": closed,
        "open": len(found) - closed,
        "workable": sum(1 for member in found if member["workable"]),
        "by_category": dict(sorted(categories.items())),
        "by_container_state": dict(sorted(derived.items())),
    }


def _by_project(conn: sqlite3.Connection, members: list[sqlite3.Row]) -> list[dict]:
    """How many member tasks change each project; the goals and stages among them are not counted.

    A task counts once in the row of each project it names, so a task of two projects
    stands in both and the rows add up to more than the tasks; a task that names none
    stands in the row of no project, `project_id` null. Each project is named as an
    item's projects are, with the registry's `display_name`. The most tasks first, then
    by id, and the row of no project last whatever its count.
    """

    tasks = [row for row in members if row["kind"] != model.CONTAINER_KIND]
    named = item_projects.of_items(conn, tasks)
    counts: Counter[str | None] = Counter()
    names: dict[str, str | None] = {}
    for projects in named.values():
        for project in projects:
            counts[project["project_id"]] += 1
            names[project["project_id"]] = project["display_name"]
        if not projects:
            counts[None] += 1
    return [
        {
            "project_id": project,
            "display_name": names.get(project) if project is not None else None,
            "count": count,
        }
        for project, count in sorted(
            counts.items(), key=lambda entry: (entry[0] is None, -entry[1], entry[0] or "")
        )
    ]


def _origins(found: list[dict], root_id: str, rows: dict[str, sqlite3.Row], key: str) -> list[dict]:
    """Members grouped by their parent: R's own children first, then the largest group.

    Groups of one size keep their parent's number order, and the members with
    no parent come after every parent of their size.
    """

    groups: dict[str | None, dict] = {}
    for member in found:
        parent = member["_parent_id"]
        group = groups.get(parent)
        if group is None:
            row = rows.get(parent) if parent is not None else None
            group = groups[parent] = {
                "parent_reference": model.human_id(key, int(row["number"]))
                if row is not None
                else None,
                "parent_title": row["title"] if row is not None else None,
                "count": 0,
                "open": 0,
                "_order": (
                    0 if parent == root_id else 1,
                    int(row["number"]) if row is not None else float("inf"),
                ),
            }
        group["count"] += 1
        if member["open"]:
            group["open"] += 1
    ordered = sorted(
        groups.values(),
        key=lambda group: (group["_order"][0], -group["count"], group["_order"][1]),
    )
    return [{name: value for name, value in group.items() if name != "_order"} for group in ordered]


def day_of(stamp: object, utc_offset: int) -> str:
    """The day a stored UTC stamp falls on for a caller `utc_offset` minutes from UTC.

    A stamp that cannot be read is taken as its first ten characters, as before.
    """

    moment = leases.moment(stamp)
    if moment is None:
        return str(stamp)[:10]
    return (moment + timedelta(minutes=utc_offset)).date().isoformat()


def series(found: list[dict], utc_offset: int = 0) -> list[dict]:
    """Per day with any change, on the caller's clock: created and closed, and the totals so far.

    `utc_offset` is the caller's offset from UTC in minutes; each stamp moves by it before its day is taken.
    """

    return series_by_day(*_day_counts(found, utc_offset))


def _day_counts(found: list[dict], utc_offset: int) -> tuple[Counter[str], Counter[str]]:
    def counts(field: str) -> Counter[str]:
        return Counter(
            day_of(member[field], utc_offset) for member in found if member[field] is not None
        )

    return counts("created_at"), counts("closed_at")


def series_by_day(created: Counter[str], closed: Counter[str]) -> list[dict]:
    """Accumulate the counts already grouped by the reader's calendar."""

    rows = []
    total = closed_total = 0
    for day in sorted(set(created) | set(closed)):
        total += created[day]
        closed_total += closed[day]
        rows.append(
            {
                "day": day,
                "created": created[day],
                "closed": closed[day],
                "total": total,
                "closed_total": closed_total,
            }
        )
    return rows


def recent(found: list[dict], today: date, utc_offset: int = 0) -> dict:
    """The last `RECENT_DAYS` days, today included, on the caller's clock, and which way they lean.

    `today` is the caller's day; the window is read against it, and nothing here reads the clock.
    """

    return recent_by_day(*_day_counts(found, utc_offset), today)


def recent_by_day(added: Counter[str], finished: Counter[str], today: date) -> dict:
    """Count the same local days as the series, ending today."""

    days = [(today - timedelta(days=i)).isoformat() for i in range(RECENT_DAYS)]
    created = sum(added[day] for day in days)
    closed = sum(finished[day] for day in days)
    trend = "growing" if created > closed else "converging" if created < closed else "steady"
    return {"days": RECENT_DAYS, "created": created, "closed": closed, "trend": trend}
