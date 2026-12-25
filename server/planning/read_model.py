"""What a caller sees about a work item, and the reads that build it.

This is the other half of `service`: that module owns every write and the guard
that makes a write safe, and this one owns identity lookups and the shape of the
record those writes hand back. They change for different reasons — a new field
in the payload is not a new rule about who may write — and the dependency runs
one way, from the writer to the reader.

Readiness and what a container derives are computed here, through `item_tree`,
rather than by each view, because the Board era left that to the callers and
they disagreed about a held item and about a container. A state leaves through
`states.public_state` alone, so the service state an accepted open container
stands in never reaches a reader.
"""

from __future__ import annotations

import contextlib
import contextvars
import json
import re
import sqlite3
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass

from ..hooks import receipts
from ..projects import project_registry
from ..store_identity import spaces
from ..store_identity.metadata import ScopeError, database_file
from . import (
    acknowledgements,
    calls,
    conditions,
    deferral,
    event_detail,
    item_projects,
    item_tree,
    leases,
    mentions,
    model,
    option_history,
    participation,
    put_off_returns,
    questions,
    queue,
    request_model,
    sections,
    standing,
    states,
    subscriptions,
    triage,
    wait_outcomes,
    watches,
)
from . import closing as closing_rules


@contextlib.contextmanager
def whole_store_read() -> Iterator[None]:
    """A read that needs the store's whole schema, or a refusal saying it cannot have it.

    No statement here branches on what a store holds: the one schema this build
    knows is asked for, and a store without it answers with `StoreSchemaError`.
    Anything else SQLite says, such as a busy database, is not about the schema
    and stays what it is.
    """

    try:
        yield
    except sqlite3.OperationalError as error:
        if str(error).startswith(("no such table", "no such column")):
            raise model.StoreSchemaError(
                "this store was written by another build of Valkama and cannot answer this read"
            ) from error
        raise


#: The longest text a caller may name a work item by: its reference or its id.
REFERENCE_LIMIT = 64
#: The longest text a caller may name a space by: its key, its name or its id.
SPACE_REFERENCE_LIMIT = 200


def item_row(conn: sqlite3.Connection, reference: object) -> sqlite3.Row:
    """The item a caller named, by UUID or by what a person types."""

    text = model.text_field(reference, "work item", limit=REFERENCE_LIMIT)
    row = conn.execute("SELECT * FROM work_items WHERE work_item_id = ?", (text,)).fetchone()
    if row is not None:
        return row
    key, number = model.parse_human_id(text)
    row = conn.execute(
        "SELECT i.* FROM work_items i JOIN planning_spaces p"
        " ON p.planning_space_id = i.planning_space_id WHERE p.key = ? AND i.number = ?",
        (key, number),
    ).fetchone()
    if row is None:
        raise model.WorkItemNotFoundError(f"no work item {text}")
    return row


def cancel_preview(conn: sqlite3.Connection, reference: str) -> dict:
    """The list a browser can review before deciding whether to cancel a container.

    Each task at work says whether anybody works on it (`work`), as every read that names tasks
    does: under its state alone work nobody is on read here as under way. The token does not
    take it in, so a session falling silent does not turn the list stale.
    """

    from . import task_work

    row = item_row(conn, reference)
    state = state_by_id(conn, str(row["state_id"]))
    if row["kind"] != model.CONTAINER_KIND or state["is_terminal"]:
        raise model.WorkflowGuardError("a cancel preview requires an open goal or stage")
    listing = closing_rules.cancel_list(conn, row) or closing_rules.empty_cancel_list(conn, row)
    named = {
        str(entry["work_item_id"]): model.human_id(str(entry["space_key"]), int(entry["number"]))
        for entry in listing.rows
    }
    said = task_work.of(conn, named, settings=participation.load(conn))
    works = {named[identity]: work for identity, work in said.items()}
    return {
        "cancels": [
            {**entry, "work": works[entry["reference"]]} if entry["reference"] in works else entry
            for entry in listing.cancels
        ],
        "dependents": listing.dependents,
        "list_token": listing.token,
    }


def item_by_id(conn: sqlite3.Connection, work_item_id: str) -> sqlite3.Row:
    row = conn.execute(
        "SELECT * FROM work_items WHERE work_item_id = ?", (work_item_id,)
    ).fetchone()
    if row is None:
        raise model.PlanningError("work item disappeared mid-write")
    return row


def space_row(conn: sqlite3.Connection, reference: object) -> sqlite3.Row:
    """The space a caller named by its id, key or name."""

    text = model.text_field(reference, "planning space", limit=SPACE_REFERENCE_LIMIT)
    try:
        return spaces.resolve(conn, text)
    except ScopeError as error:
        raise model.PlanningError(str(error)) from error


def space_by_key(conn: sqlite3.Connection, key: str) -> sqlite3.Row:
    """A stored binding or exact route must never fall back to another space's name."""

    row = conn.execute(
        "SELECT planning_space_id, key FROM planning_spaces WHERE key = ?", (key,)
    ).fetchone()
    if row is None:
        raise model.PlanningError(f"no planning space with key {key}")
    return row


def space_identity(conn: sqlite3.Connection, reference: object) -> str:
    """The id of the space a caller named by its id, key or name.

    It reads nothing but the space's identity, so a store another build wrote,
    whose spaces lack a column the record reads, still answers it.
    """

    return str(space_row(conn, reference)["planning_space_id"])


def state_by_id(conn: sqlite3.Connection, state_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM workflow_states WHERE state_id = ?", (state_id,)).fetchone()
    if row is None:
        raise model.PlanningError("workflow state does not exist")
    return row


def reference(conn: sqlite3.Connection, row: sqlite3.Row) -> str:
    key = conn.execute(
        "SELECT key FROM planning_spaces WHERE planning_space_id = ?",
        (str(row["planning_space_id"]),),
    ).fetchone()
    return model.human_id(str(key[0]), int(row["number"]))


def comment_count(conn: sqlite3.Connection, row: sqlite3.Row) -> int:
    return int(
        conn.execute(
            "SELECT COUNT(*) FROM work_item_comments WHERE work_item_id = ?",
            (str(row["work_item_id"]),),
        ).fetchone()[0]
    )


#: Why a link cannot say what state its other end is in. The item is there — a
#: link cannot outlive it — but its state row is not, which only a store written
#: without its foreign keys can hold.
STATE_MISSING = "state_missing"


def end_state(row: sqlite3.Row, container_state: str | None = None) -> dict[str, object]:
    """The state a link names for one of its ends, from that end's state columns.

    Every read that names a link's end selects them as `state_name`,
    `state_category` and `is_terminal`, through a LEFT JOIN, so a state the
    store cannot resolve arrives as nulls; it is said as unknown here, with the
    reason beside it, and never as open. An end that is an accepted open container
    stands in a state of no category: its name and category are null, it is open,
    nothing is unavailable, and `container_state` says what it derives, which the
    caller read from the items under it (`item_tree`).
    """

    readable = row["state_category"] is not None
    shown = (
        states.public_state(
            {
                "key": None,
                "name": row["state_name"],
                "category": row["state_category"],
                "is_terminal": row["is_terminal"],
            }
        )
        if readable
        else None
    )
    return {
        "state_name": shown["name"] if shown is not None else None,
        "state_category": shown["category"] if shown is not None else None,
        "is_terminal": bool(row["is_terminal"]) if readable else None,
        "state_unavailable": None if readable else STATE_MISSING,
        "container_state": container_state if readable and shown is None else None,
    }


def service_ends(rows: Sequence[sqlite3.Row], column: str) -> list[str]:
    """The ends among link rows that stand in the service state, by the id `column` names."""

    return [str(row[column]) for row in rows if row["state_category"] == model.SERVICE_CATEGORY]


def links(conn: sqlite3.Connection, work_item_id: str) -> list[dict]:
    """Both directions of an item's links, each naming the state of its other end.

    A reader judges a link by that state: a finished blocker blocks nothing, and
    the item's own state cannot tell it so. The other end may live in another
    space and so another workflow, which is why its state is read here rather
    than looked up in the reader's workflow. One query for every link, because
    an item with dozens of links used to cost two queries for each.
    """

    rows = conn.execute(
        "SELECT l.kind, l.outgoing, o.work_item_id, o.number, o.title, p.key AS space_key,"
        " s.name AS state_name, s.category AS state_category, s.is_terminal"
        " FROM ("
        "  SELECT kind, to_id AS other, 1 AS outgoing FROM work_item_links WHERE from_id = ?"
        "  UNION ALL"
        "  SELECT kind, from_id AS other, 0 AS outgoing FROM work_item_links WHERE to_id = ?"
        " ) l"
        " LEFT JOIN work_items o ON o.work_item_id = l.other"
        " LEFT JOIN planning_spaces p ON p.planning_space_id = o.planning_space_id"
        " LEFT JOIN workflow_states s ON s.state_id = o.state_id"
        " ORDER BY l.kind, l.other",
        (work_item_id, work_item_id),
    ).fetchall()
    ends = item_tree.below(conn, service_ends(rows, "work_item_id"))
    found = []
    for row in rows:
        if row["work_item_id"] is None or row["space_key"] is None:
            raise model.PlanningError("work item disappeared mid-write")
        found.append(
            {
                "kind": row["kind"],
                "direction": "outgoing" if row["outgoing"] else "incoming",
                "work_item_id": row["work_item_id"],
                "reference": model.human_id(str(row["space_key"]), int(row["number"])),
                "title": row["title"],
                **end_state(row, ends.container_state(str(row["work_item_id"]))),
            }
        )
    return found


def other_space_ends(conn: sqlite3.Connection, identities: Iterable[str]) -> list[dict]:
    """The ends of a read's links that the read does not hold, by space key and number.

    Each names what a reader draws it by: its `work_item_id`, which the link's
    `from` or `to` names, `reference`, `title`, `kind`, `state` and the `space`
    it lies in as `{key, name}`. `state` is null where the item stands in no state
    of its own, or the store cannot resolve it; an accepted open goal or stage then says what
    it derives in `container_state`. A blocked one says why in `blocked_reason`, as an item the
    read holds does.
    """

    wanted = sorted(set(identities))
    if not wanted:
        return []
    rows = conn.execute(
        "SELECT w.work_item_id, w.number, w.title, w.kind, w.parent_id,"
        " p.key AS space_key, p.name AS space_name,"
        " s.key, s.name, s.category, s.is_terminal"
        " FROM work_items w"
        " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
        " LEFT JOIN workflow_states s ON s.state_id = w.state_id"
        " WHERE w.work_item_id IN (SELECT value FROM json_each(?))"
        " ORDER BY p.key, w.number",
        (json.dumps(wanted),),
    ).fetchall()
    blocked = {
        str(row["work_item_id"]): str(row["key"]) for row in rows if row["category"] == "blocked"
    }
    reasons = standing.blocked_reasons(conn, blocked) if blocked else {}
    containers = {
        str(row["work_item_id"]) for row in rows if row["category"] == model.SERVICE_CATEGORY
    }
    tree = item_tree.below(conn, containers)
    ends = []
    for row in rows:
        identity = str(row["work_item_id"])
        said = reasons.get(identity)
        derived = tree.container_state(identity)
        ends.append(
            {
                "work_item_id": identity,
                "reference": model.human_id(str(row["space_key"]), int(row["number"])),
                "title": row["title"],
                "kind": model.outward_kind(row["kind"], row["parent_id"]),
                "state": states.public_state(row) if row["category"] is not None else None,
                "space": {"key": row["space_key"], "name": row["space_name"]},
                **({} if said is None else {"blocked_reason": said}),
                **({} if derived is None else {"container_state": derived}),
            }
        )
    return ends


def blocked(conn: sqlite3.Connection, work_item_id: str) -> bool:
    """Whether anything unfinished blocks this item."""

    return (
        conn.execute(
            "SELECT 1 FROM work_item_links l"
            " JOIN work_items b ON b.work_item_id = l.from_id"
            " JOIN workflow_states s ON s.state_id = b.state_id"
            " WHERE l.to_id = ? AND l.kind = 'blocks' AND s.is_terminal = 0 LIMIT 1",
            (work_item_id,),
        ).fetchone()
        is not None
    )


def acceptance(row: sqlite3.Row) -> dict | None:
    """Why accepted work was accepted and when, or None while it is not.

    An attached store an earlier build wrote is read as it is, and it records no
    acceptance: its rows have no such column, and nothing there was accepted so.
    """

    columns = row.keys()  # `in row` would search a Row's values, not its names
    if "acceptance" not in columns or row["acceptance"] is None:
        return None
    return {"basis": row["acceptance"], "at": row["accepted_at"]}


#: Each of a JSON array of items: when it came to stand where it is (`standing.ENTERED_AT`),
#: and the detail of the newest named release after its latest transition, null when it
#: never moved. The ids travel as one JSON array, twice, so the statement is the same text
#: for any number of them and no build's limit on parameters applies.
_CLOSINGS = (
    f"SELECT i.work_item_id, {standing.ENTERED_AT}, (SELECT e.detail"  # noqa: S608 - constant text
    "  FROM work_item_events e WHERE e.work_item_id = i.work_item_id"
    "  AND e.action = 'released' AND e.id > t.id AND e.detail != ''"
    "  ORDER BY e.id DESC LIMIT 1)"
    " FROM work_items i LEFT JOIN (SELECT work_item_id, MAX(id) AS id FROM work_item_events"
    f"  WHERE action IN ({standing.ENTRIES}) AND action = 'transitioned'"
    "  AND work_item_id IN (SELECT value FROM json_each(?))"
    "  GROUP BY work_item_id) t ON t.work_item_id = i.work_item_id"
    " WHERE i.work_item_id IN (SELECT value FROM json_each(?))"
)


def closing(
    conn: sqlite3.Connection, row: sqlite3.Row, terminal: bool
) -> tuple[str | None, str | None]:
    """When a finished item closed, and who held it then; both null for open work.

    It closed when it last entered its finished state (`standing.ENTERED_AT`), the
    moment every read gives it. Whoever held it then is the claim still on it,
    for an item closed before a close ended its claim, or else the holder the
    newest release since its latest transition names: the one the close itself
    wrote, or the separate release that used to follow it. No such release, or
    no transition, means it closed unheld. A page asks `_closings` once instead.
    """

    if not terminal:
        return None, None
    return _closings(conn, [row])[str(row["work_item_id"])]


@dataclass(frozen=True)
class _Page:
    """Facts shared by the brief records of a single list or search page."""

    tree: item_tree.Tree
    read_space: str | None
    states: Mapping[str, sqlite3.Row]
    comments: Mapping[str, int]
    closed: Mapping[str, tuple[str | None, str | None]]
    lapsed: Mapping[str, dict]
    projects: Mapping[str, list[dict]]
    stack: Mapping[str, dict]


def briefs(
    conn: sqlite3.Connection,
    rows: Sequence[sqlite3.Row],
    *,
    tree: item_tree.Tree,
    read_space: str | None = None,
    stack: Mapping[str, dict] | None = None,
    search: bool = False,
) -> list[dict]:
    """Show the rows in order. Only rows on this page need counts and history.

    Each row carries its own space_key. The tree and queue positions cover whole
    spaces even when the page begins part way through one. Search can also read
    an attached store that predates execution events.
    """
    if not rows:
        return []
    state_ids = {str(row["state_id"]) for row in rows}
    by_state = {
        str(state["state_id"]): state
        for state in conn.execute(
            "SELECT * FROM workflow_states WHERE state_id IN (SELECT value FROM json_each(?))",
            (json.dumps(sorted(state_ids)),),
        )
    }
    if len(by_state) != len(state_ids):
        raise model.PlanningError("workflow state does not exist")
    identities = []
    finished = []
    unheld = []
    waiting = []
    for row in rows:
        identity = str(row["work_item_id"])
        identities.append(identity)
        state = by_state[str(row["state_id"])]
        if state["is_terminal"]:
            finished.append(row)
        elif not row["claim_ref"]:
            unheld.append(identity)
        if state["category"] == "triage":
            waiting.append(identity)
    counts = dict(
        conn.execute(
            "SELECT work_item_id, COUNT(*) FROM work_item_comments"
            " WHERE work_item_id IN (SELECT value FROM json_each(?)) GROUP BY work_item_id",
            (json.dumps(identities),),
        )
    )
    if stack is None:
        stack = dict(triage.field(conn, waiting)) if waiting else {}
    page = _Page(
        tree=tree,
        read_space=read_space,
        states=by_state,
        comments=counts,
        closed=_closings(conn, finished) if finished else {},
        lapsed=_lapsed(conn, unheld, allow_missing_events=search),
        projects=item_projects.of_items(conn, rows),
        stack=stack,
    )
    settings = participation.load(conn)
    return [present(conn, row, page=page, settings=settings) for row in rows]


def closings(
    conn: sqlite3.Connection, rows: Sequence[sqlite3.Row]
) -> dict[str, tuple[str | None, str | None]]:
    """`closing` for every finished item among `rows`, by item id, in one statement.

    A board reads every item of a space, and a space is mostly finished work:
    asking each closed item on its own cost a statement per row. Open items are
    left out; `present` reads their absence as null.
    """

    terminal = {
        str(state[0])
        for state in conn.execute("SELECT state_id FROM workflow_states WHERE is_terminal = 1")
    }
    return _closings(conn, [row for row in rows if str(row["state_id"]) in terminal])


def _closings(
    conn: sqlite3.Connection, finished: Sequence[sqlite3.Row]
) -> dict[str, tuple[str | None, str | None]]:
    """When each of `finished` closed and who held it then, by item id (`_CLOSINGS`)."""

    by_id = {str(row["work_item_id"]): row for row in finished}
    identities = json.dumps(list(by_id))
    found: dict[str, tuple[str | None, str | None]] = {}
    for identity, closed_at, detail in conn.execute(_CLOSINGS, (identities, identities)):
        row = by_id[str(identity)]
        holder = str(row["claim_ref"]) if row["claim_ref"] else None
        if holder is None and detail:
            holder = leases.released_holder(str(detail)) or None
        found[str(identity)] = (str(closed_at), holder)
    return found


#: The newest release an expiry wrote on each item since its last claim. The event's
#: call is Valkama's own, under the expiry's tool, so a caller's release never reads
#: as one; the ids travel as one JSON array, as in `_closings`.
_LAPSED = (
    "SELECT e.work_item_id, e.detail, e.created_at FROM work_item_events e"
    " JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.work_item_id IN (SELECT value FROM json_each(?))"
    " AND e.action = 'released' AND c.tool = ?"
    " AND NOT EXISTS (SELECT 1 FROM work_item_events n WHERE n.work_item_id = e.work_item_id"
    "  AND n.action IN ('claimed', 'taken_over') AND n.id > e.id)"
    " ORDER BY e.id"
)


def lapsed_claims(conn: sqlite3.Connection, rows: Sequence[sqlite3.Row]) -> dict[str, dict]:
    """Whose claim the sweep released on each of `rows`, why and when, by item id.

    Derived from the history, never stored: the newest `released` an expiry wrote,
    read as `{holder, reason, at}`. Only an open item nobody holds can have one,
    and a claim since that release ends it; `present` reads an absent item as
    null. A task only steps held has none, since a step's release names its text,
    not its holder. One statement for any number of rows.
    """

    open_states = {
        str(state[0])
        for state in conn.execute("SELECT state_id FROM workflow_states WHERE is_terminal = 0")
    }
    return _lapsed(
        conn,
        [
            str(row["work_item_id"])
            for row in rows
            if not row["claim_ref"] and str(row["state_id"]) in open_states
        ],
    )


_EVERY_LAPSE = contextvars.ContextVar("planning_every_lapse", default=False)


@contextlib.contextmanager
def for_work(asked: bool = True) -> Iterator[None]:
    """A read whose caller knows the `work` of a task and the reasons that come with it.

    A page of an earlier build refuses a reason it does not know, and with it the whole
    space, so any other read says of a task nobody worked on that its claim ran out.
    """

    token = _EVERY_LAPSE.set(asked)
    try:
        yield
    finally:
        _EVERY_LAPSE.reset(token)


def _told_lapse(lapsed: dict | None) -> dict | None:
    if lapsed is None or lapsed["reason"] != leases.CLAIM_IDLE or _EVERY_LAPSE.get():
        return lapsed
    return {**lapsed, "reason": leases.LEASE_EXPIRED}


def _lapsed(
    conn: sqlite3.Connection, unheld: list[str], *, allow_missing_events: bool = False
) -> dict[str, dict]:
    """The lapsed claims of open items nobody holds, in one statement.

    An attached store can predate execution events. A search or a single brief
    still reads it. A whole-store read requires that table.
    """

    found: dict[str, dict] = {}
    if not unheld:
        return found
    try:
        released = conn.execute(_LAPSED, (json.dumps(unheld), leases.EXPIRY_TOOL)).fetchall()
    except sqlite3.OperationalError as error:
        if not allow_missing_events or not str(error).startswith("no such table: execution_events"):
            raise
        return found
    for identity, detail, at in released:
        expiry = leases.expiry_of(str(detail))
        if expiry is not None:
            found[str(identity)] = {"holder": expiry[1], "reason": expiry[0], "at": at}
    return found


#: How much of a thread's newest reply its root carries; `thread` reads it whole.
LAST_REPLY_LIMIT = 500
#: Every comment column and the source of the call that wrote the row for `by_person`;
#: for a comment that waits for a reply, whether one came, worked out only for it:
#: a later reply in its thread (`r`, through its call `rc`) by a person, or by a
#: confirmed session other than the one whose call `c` wrote the comment. The
#: roots below read the same.
_COMMENT_ROWS_SQL = (
    "SELECT m.*, c.identity_source AS call_source,"
    " {ended_wait} AS wait_ended,"
    " CASE WHEN m.awaits_reply = 1 THEN {answered} END AS answered"
    " FROM work_item_comments m"
    " LEFT JOIN execution_events c ON c.id = m.call_id"
)
_COMMENT_ROWS = _COMMENT_ROWS_SQL.format(
    ended_wait=event_detail.ENDED_WAIT_SQL.format(row="m"),
    answered=event_detail.ANSWERED_SQL.format(row="m", call="c"),
)
#: The roots of an item with how many replies each has and its newest. A read
#: closes the inner query with its own filter, order and limit, then `_ROOT_CALLS`.
_ROOT_ROWS_SQL = (
    "SELECT t.*, c.identity_source AS call_source,"
    " {ended_wait} AS wait_ended,"
    " CASE WHEN t.awaits_reply = 1 THEN EXISTS (SELECT 1 FROM work_item_comments r"
    " LEFT JOIN execution_events rc ON rc.id = r.call_id WHERE r.reply_to = t.id"
    " AND (rc.identity_source = 'browser' OR (rc.identity_state = 'confirmed'"
    " AND rc.identity_source <> 'valkama' AND rc.session_id IS NOT NULL"
    " AND rc.session_id IS NOT c.session_id))) END AS answered FROM ("
    "  SELECT m.*,"
    "   (SELECT COUNT(*) FROM work_item_comments r WHERE r.reply_to = m.id) AS replies,"
    "   (SELECT MAX(r.id) FROM work_item_comments r WHERE r.reply_to = m.id) AS newest"
    "  FROM work_item_comments m WHERE m.work_item_id = ?"
    "  AND m.reply_to IS NULL AND m.reply_to_request IS NULL"
)
_ROOT_ROWS = _ROOT_ROWS_SQL.format(ended_wait=event_detail.ENDED_WAIT_SQL.format(row="t"))
_ROOT_CALLS = " ) t LEFT JOIN execution_events c ON c.id = t.call_id"


def comment_record(row: sqlite3.Row) -> dict:
    """One comment as every read shows it, selected through `_COMMENT_ROWS`.

    A root names no parent; a reply names the comment or the question it stands
    under. `by_person` is true when the interface wrote it, false for any other
    call, and null for a row no call wrote: one older than identity, or the
    runner's. `mentions` is filled in by
    `with_mentions`, which every read passes its comments through. A comment that
    waits for a reply says so, `awaits_reply: true`, with whether another session or
    a person has `answered`; any other carries neither key.
    """

    record = {
        "id": row["id"],
        "kind": "report" if row["report"] else "comment",
        "report": model.stored_summary(row["report"]),
        "checklist_item_id": row["checklist_item_id"],
        "checklist_item_text": row["checklist_item_text"],
        "author": row["author"],
        "body": row["body"],
        "at": row["created_at"] or None,
        "reply_to": row["reply_to"],
        "reply_to_request": row["reply_to_request"],
        "by_person": _by_person(row["call_id"], row["call_source"]),
        "mentions": [],
    }
    if row["awaits_reply"]:
        record["awaits_reply"] = True
        record["answered"] = bool(row["answered"])
        if not record["answered"] and row["wait_ended"]:
            record["wait_ended"] = True
    return record


def with_mentions(conn: sqlite3.Connection, records: list[dict]) -> list[dict]:
    """Comments with the items each named in `mentions`, by reference in the order named.

    One statement for every comment of a read. The record a mention leaves is an
    event on the item it names, found by the comment's id; on an attached store from
    before mentions there is none, and every comment named nothing.
    """

    identities = [int(record["id"]) for record in records]
    if not identities:
        return records
    named: dict[int, list[str]] = {}
    sent: dict[int, list[dict]] = {}
    store_path = database_file(conn)
    mentions = conn.execute(
        "SELECT x.detail, s.key, w.number, x.id FROM work_item_events x"
        " JOIN work_items w ON w.work_item_id = x.work_item_id"
        " JOIN planning_spaces s ON s.planning_space_id = w.planning_space_id"
        " WHERE x.action = 'mentioned'"
        " AND x.detail IN (SELECT CAST(value AS TEXT) FROM json_each(?)) ORDER BY x.id",
        (json.dumps(identities),),
    ).fetchall()
    sources = [("comment", identity) for identity in identities]
    sources.extend(("event", row[3]) for row in mentions)
    deliveries = receipts.read(conn, store_path, sources)
    for row in mentions:
        named.setdefault(int(row[0]), []).append(model.human_id(str(row[1]), int(row[2])))
        sent.setdefault(int(row[0]), []).extend(deliveries.get(("event", row[3]), []))
    for record in records:
        identifier = int(record["id"])
        record["mentions"] = named.get(identifier, [])
        delivery = deliveries.get(("comment", identifier), [])
        delivery.extend(sent.get(identifier, []))
        if delivery:
            record["delivery"] = delivery
    return records


def comment(conn: sqlite3.Connection, comment_id: int) -> dict:
    """One comment as every read shows it, for a write to answer with what it left."""

    row = conn.execute(_COMMENT_ROWS + " WHERE m.id = ?", (comment_id,)).fetchone()
    return with_mentions(conn, [comment_record(row)])[0]


#: How many of the texts that named an item its full record carries, the newest.
HTTP_MENTIONS = 50
#: How much of the naming text a mention record quotes, the ellipsis counted.
MENTION_QUOTE = 300
#: A `mentioned` event's detail when the words are an item's description, its id after it;
#: any other detail is the id of a comment.
IN_DESCRIPTION = "description:"

#: Each record with where its words stand now: the comment and its item, or the item
#: whose description it is. A detail is one or the other, so one join finds nothing.
_MENTION_ROWS = (
    "SELECT e.detail, e.created_at, e.author, e.call_id, c.identity_source,"
    " m.body, m.report, s.key, w.number, w.summary_comment_id = m.id,"
    " d.description, ds.key, d.number, e.id"
    " FROM work_item_events e LEFT JOIN execution_events c ON c.id = e.call_id"
    " LEFT JOIN work_item_comments m ON e.detail NOT LIKE 'description:%'"
    " AND m.id = CAST(e.detail AS INTEGER)"
    " LEFT JOIN work_items w ON w.work_item_id = m.work_item_id"
    " LEFT JOIN planning_spaces s ON s.planning_space_id = w.planning_space_id"
    " LEFT JOIN work_items d ON e.detail LIKE 'description:%'"
    " AND d.work_item_id = substr(e.detail, length('description:') + 1)"
    " LEFT JOIN planning_spaces ds ON ds.planning_space_id = d.planning_space_id"
    " WHERE e.work_item_id = ? AND e.action = 'mentioned' ORDER BY e.id DESC"
)


def mentions_of(
    conn: sqlite3.Connection, work_item_id: str, limit: int | None
) -> tuple[list[dict], int]:
    """The newest `limit` records of texts that named this item, oldest first, and how many."""

    query = _MENTION_ROWS
    parameters: tuple[object, ...] = (work_item_id,)
    if limit is not None:
        query += " LIMIT ?"
        parameters = (work_item_id, limit)
    rows = conn.execute(query, parameters).fetchall()
    total = int(
        conn.execute(
            "SELECT COUNT(*) FROM work_item_events WHERE work_item_id = ? AND action = 'mentioned'",
            (work_item_id,),
        ).fetchone()[0]
    )
    named = reference(conn, item_by_id(conn, work_item_id)) if rows else ""
    store_path = database_file(conn) if rows else ""
    deliveries = receipts.read(conn, store_path, (("event", row[13]) for row in rows))
    records = []
    for row in reversed(rows):
        record = _mention_record(row, named)
        if delivery := deliveries.get(("event", row[13])):
            record["delivery"] = delivery
        records.append(record)
    return records, total


def _mention_record(row: sqlite3.Row, named: str) -> dict:
    """Where the words are and what they say: `in` a comment, a report, a summary or a description.

    A report is `summary` while it is its item's summary. A description is quoted
    from the line that names this item, since it is long and changes; a comment
    from its start.
    """

    record = {
        "in": "description",
        "comment_id": None,
        "from": None,
        "at": row[1],
        "by_person": None if row[3] is None else row[4] == calls.BROWSER,
        "author": row[2],
        "quote": None,
    }
    if str(row[0]).startswith(IN_DESCRIPTION):
        if row[11] is not None:
            record["from"] = model.human_id(str(row[11]), int(row[12]))
            record["quote"] = _cut_quote(mentions.from_line_of(str(row[10]), named))
        return record
    record["comment_id"] = int(row[0])
    record["in"] = "summary" if row[9] else "report" if row[6] else "comment"
    if row[7] is not None:
        record["from"] = model.human_id(str(row[7]), int(row[8]))
        record["quote"] = _mention_quote(str(row[5]), str(row[6]))
    return record


def _mention_quote(body: str, report: str) -> str:
    """The start of what the comment said: its body, or a report's `done`."""

    said = body
    if report:
        stored = model.stored_summary(report)
        said = str(stored["done"]) if stored else ""
    return _cut_quote(said)


def _cut_quote(said: str) -> str:
    return said if len(said) <= MENTION_QUOTE else said[: MENTION_QUOTE - 1] + "…"


def _by_person(call: object, source: object) -> bool | None:
    """Whether a call came through the interface; null when no call wrote the row."""

    return None if call is None else source == calls.BROWSER


def last_reply(reply: Mapping[str, object] | None) -> dict | None:
    """The newest reply of a thread as its root carries it, from the reply's record.

    The body is cut at `LAST_REPLY_LIMIT` characters, and `clipped: true` says
    so; the key is absent when nothing was cut.
    """

    if reply is None:
        return None
    body = str(reply["body"])
    found = {name: reply[name] for name in ("id", "author", "by_person", "at")}
    found["body"] = body[:LAST_REPLY_LIMIT]
    if len(body) > LAST_REPLY_LIMIT:
        found["clipped"] = True
    return found


def request_replies(conn: sqlite3.Connection, request_id: str) -> list[dict]:
    """Every reply under a question, oldest first, each as every read shows a comment."""

    return with_mentions(
        conn,
        [
            comment_record(row)
            for row in conn.execute(
                _COMMENT_ROWS + " WHERE m.reply_to_request = ? ORDER BY m.id", (request_id,)
            )
        ],
    )


def request_threads(
    conn: sqlite3.Connection, request_ids: list[str]
) -> dict[str, tuple[int, dict]]:
    """For each question with replies, how many it has and the newest one's record.

    A question without a reply is absent. Two statements for every question named,
    however many: the counts, then the newest replies' records.
    """

    totals = {
        int(row[0]): int(row[1])
        for row in conn.execute(
            "SELECT MAX(id), COUNT(*) FROM work_item_comments"
            " WHERE reply_to_request IN (SELECT value FROM json_each(?)) GROUP BY reply_to_request",
            (json.dumps(request_ids),),
        )
    }
    return {
        str(row["reply_to_request"]): (totals[int(row["id"])], comment_record(row))
        for row in conn.execute(
            _COMMENT_ROWS + " JOIN json_each(?) w ON w.value = m.id", (json.dumps(list(totals)),)
        )
    }


def _thread_counts(conn: sqlite3.Connection, identity: str) -> dict[str, int]:
    """The number of comments and how many of them start threads."""

    found = conn.execute(
        "SELECT COUNT(*), COALESCE(SUM(reply_to IS NULL AND reply_to_request IS NULL), 0)"
        " FROM work_item_comments WHERE work_item_id = ?",
        (identity,),
    ).fetchone()
    return {
        "comments_total": int(found[0]),
        "threads_total": int(found[1]),
    }


def _newest_threads(conn: sqlite3.Connection, identity: str, limit: int) -> list[dict]:
    """The roots of the `limit` threads with the newest activity, the most recent last.

    A thread's activity is its newest row, root or reply, so a reply in an old
    thread lifts it past newer roots. A reply to a question is no thread here:
    the question is its root, and `get_work_item_request` reads it.
    """

    return _with_replies(
        conn,
        conn.execute(
            _ROOT_ROWS
            + "  ORDER BY COALESCE(newest, m.id) DESC LIMIT ?"
            + _ROOT_CALLS
            + " ORDER BY COALESCE(t.newest, t.id)",
            (identity, limit),
        ).fetchall(),
    )


def _with_replies(conn: sqlite3.Connection, roots: list[sqlite3.Row]) -> list[dict]:
    """Roots read through `_ROOT_ROWS`, each with how many replies it has and the newest."""

    newest = {
        int(row["id"]): comment_record(row)
        for row in conn.execute(
            _COMMENT_ROWS + " JOIN json_each(?) w ON w.value = m.id",
            (json.dumps([row["newest"] for row in roots if row["newest"] is not None]),),
        )
    }
    return with_mentions(
        conn,
        [
            {
                **comment_record(row),
                "replies": int(row["replies"]),
                "last_reply": last_reply(newest.get(row["newest"])),
            }
            for row in roots
        ],
    )


def _one_thread(
    conn: sqlite3.Connection, identity: str, reference_text: str, comment_id: int
) -> list[dict]:
    """The thread a comment belongs to, root first and its replies oldest first."""

    if comment_id < 1:
        raise model.PlanningError("thread must be a positive integer")
    named = conn.execute(
        "SELECT work_item_id, reply_to, reply_to_request FROM work_item_comments WHERE id = ?",
        (comment_id,),
    ).fetchone()
    if named is None or str(named["work_item_id"]) != identity:
        raise model.PlanningError(f"comment {comment_id} is not on {reference_text}")
    if named["reply_to_request"] is not None:
        raise model.PlanningError(
            f"comment {comment_id} answers question {named['reply_to_request']};"
            " get_work_item_request reads that thread"
        )
    root = int(named["reply_to"] or comment_id)
    return with_mentions(
        conn,
        [
            comment_record(row)
            for row in conn.execute(
                _COMMENT_ROWS + " WHERE m.id = ? OR m.reply_to = ? ORDER BY m.id", (root, root)
            )
        ],
    )


def _exclusive(**cuts: object) -> None:
    """Refuse two ways of cutting the comments that cannot hold together."""

    named = [name for name, value in cuts.items() if value is not None]
    if len(named) > 1:
        raise model.PlanningError(f"{named[0]} and {named[1]} exclude each other")


def present(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    full: bool = False,
    comments: int | None = None,
    comments_after: int = 0,
    threads: int | None = None,
    thread: int | None = None,
    events: int | None = None,
    page: _Page | None = None,
    settings: participation.Settings | None = None,
) -> dict:
    """One item: a brief record, or the full one with its history.

    `comments` and `events` cut a full record's history to that many of the
    newest entries, still oldest first, and add the totals and whether anything
    was left out; `comments_after` does the same with the comments up to that
    id, so a reader takes only what came since. Those reads are flat: every
    row, root or reply, in the order written. `threads` instead keeps the roots
    of that many threads with the newest activity, each carrying how many
    replies it has and the newest one, `thread` one thread whole, named by any
    of its comments.
    None given is the whole history, which is what every write answers with and
    what a screen draws from. A list or search supplies the facts loaded by
    `briefs` for the whole page. A write can pass the participation settings
    it already read, so its answer uses the same lease rules.

    `state` is what `states.public_state` makes of the item's state: null for an
    accepted open container, which says what it derives as `container_state`
    instead. `open` says whether work on it is over, whatever its kind.
    """

    record, lease, steps = _record(conn, row, full=full, page=page, settings=settings)
    identity = str(row["work_item_id"])
    if not full:
        # A count, under its own name. Calling it `comments` in the brief and
        # `comments` in the full record made one key mean two shapes, which a
        # strict reader cannot describe.
        record["comment_count"] = (
            comment_count(conn, row) if page is None else page.comments.get(identity, 0)
        )
        return record
    record["claim"] = lease.as_dict() if lease is not None else None
    if not _INTERMEDIATE.get():
        _put_verification(conn, row, steps, record)
    record["description"] = row["description"]
    record["summary"] = model.stored_summary(row["summary"])
    record["summary_comment_id"] = row["summary_comment_id"]
    record["links"] = links(conn, identity)
    record["refs"] = refs(conn, identity)
    record["commits"] = commits(conn, identity)
    record["comments"], shown_threads = _cut_comments(
        conn,
        identity,
        str(record["reference"]),
        comments=comments,
        comments_after=comments_after,
        threads=threads,
        thread=thread,
    )
    record["events"] = _events(conn, identity, events, with_comments=bool(record["comments"]))
    if shown_threads is not None or comments is not None or comments_after or events is not None:
        counts = _thread_counts(conn, identity)
        events_total = _events_total(conn, identity)
        record.update(counts)
        record["events_total"] = events_total
        # A thread read leaves out the threads it does not show; a flat read the rows.
        record["history_truncated"] = (
            shown_threads < counts["threads_total"]
            if shown_threads is not None
            else len(record["comments"]) < counts["comments_total"]
        ) or len(record["events"]) < events_total
    # The comments elsewhere that named it, which every full record carries:
    # a write's answer is the same record a read gives.
    record["mentions"], record["mentions_total"] = mentions_of(conn, identity, HTTP_MENTIONS)
    # Who follows it without holding it, for the card to name.
    record["subscribers"] = subscriptions.subscribers(conn, identity)
    # What its confirmer checks, only while it awaits confirmation.
    if record["container_state"] == closing_rules.AWAITING:
        record["confirmation"] = closing_rules.confirmation(conn, row)
    record.update(_put_off(conn, row, record["state"]))
    if record["open"] and "deferred" not in record:
        would = put_off_returns.if_put_off(conn, row, participation.load(conn))
        if would != put_off_returns.READY:
            record["if_put_off"] = would
    # The watches waiting on it, only while one does.
    waiting = watches.waiting(conn, identity)
    if waiting:
        record["watches"] = waiting
    # What they and its being put off brought since it was last taken.
    wait_outcomes.put(conn, [record])
    changed = conditions_changed(conn, identity)
    if changed is not None:
        record["conditions_changed"] = changed
    return record


#: The history that says an item's steps changed under it: a step taken off or reworded,
#: a part split off with some, and a conversion that left its work in a new task.
_CONDITIONS_CHANGED = (
    "SELECT action, detail FROM work_item_events WHERE work_item_id = ?"
    " AND action IN ('checklist_removed', 'split_off', 'converted') ORDER BY id"
)
#: How a `split_off` detail names the part and how many steps it took.
_SPLIT_OFF = re.compile(r"^(?P<to>\S+): (?P<count>\d+) steps$")
#: How a `converted` detail names the task it left and how many steps went there
#: (`split.convert`).
_LEFTOVER = re.compile(r"; leftover (?P<to>[A-Z][A-Z0-9]*-\d+): (?P<count>\d+) steps")


def conditions_changed(conn: sqlite3.Connection, identity: str) -> dict | None:
    """What became of steps that are no longer on the item as they were, or None.

    `removed` holds the text of each step an edit took off and the former text of each
    step reworded by its id (`checklist_removed`, cut to 120 characters); `moved` each
    item that took steps away with their work: a part split off it (`split_off`) and the
    task a conversion left (`converted`), each with how many steps went, as its history
    recorded it then. None when nothing of the
    kind is in the history, which counts from this build on. The full record carries
    it, and the answers of entering review and of completing name it; the card does not.
    """

    removed: list[str] = []
    moved: list[dict] = []
    for action, detail in conn.execute(_CONDITIONS_CHANGED, (identity,)):
        text = str(detail)
        if action == "checklist_removed":
            removed.append(text)
            continue
        if action == "split_off":
            found = _SPLIT_OFF.match(text)
            if found is not None:
                moved.append({"to": found["to"], "count": int(found["count"])})
            continue
        left = _LEFTOVER.search(text)
        if left is not None:
            moved.append({"to": left["to"], "count": int(left["count"])})
    if not removed and not moved:
        return None
    return {"removed": removed, "moved": moved}


#: The most of the owner's words a return carries on the card; the request holds them whole.
RETURN_REASON = 1500


def _returned_from_review(
    conn: sqlite3.Connection, row: sqlite3.Row, state: Mapping | None
) -> dict | None:
    """What the owner said to fix when they last returned the item from review, or None.

    It stands from the return until the work enters review again or closes. A returned item keeps
    its ticked steps and its summary, so without this its card reads as finished work. `reason`
    is the owner's words, `cut` past `RETURN_REASON`, and `line_remarks` how many remarks on
    lines came with them; both are read whole with the request `request_id` names.
    """

    if state is None or state["is_terminal"] or state["category"] == "review":
        return None
    asked = questions.latest_asked(conn, str(row["work_item_id"]), "review")
    if asked is None or asked["status"] != "answered":
        return None
    stored = json.loads(asked["answers_json"])
    if stored.get(request_model.REVIEW_ANSWER) != request_model.REVIEW_RETURN:
        return None
    reason, remarks = request_model.split_review_note(stored.get(request_model.NOTE_KEY) or "")
    return {
        "request_id": asked["request_id"],
        "at": asked["resolved_at"],
        "reason": reason[:RETURN_REASON],
        **({"cut": True} if len(reason) > RETURN_REASON else {}),
        **({"line_remarks": remarks} if remarks else {}),
    }


def _put_off(conn: sqlite3.Connection, row: sqlite3.Row, state: Mapping | None) -> dict:
    """`deferred`, the condition of an item put off, or `blocked_reason`, what was said as it
    was blocked; each only while it holds, and none of any other item.

    Read from the condition's row and the history, so a full record and the card carry
    them, and of the brief records only a space's rows (`views`), `blocked_reason` alone.
    Reading writes nothing: a condition that has come stands until a write brings the item back.
    """

    identity = str(row["work_item_id"])
    category = None if state is None else state["category"]
    if category == "deferred":
        found = deferral.record(conn, identity)
        if found is None:
            return {}
        kept = deferral.held(conn, identity)
        found["when"] = conditions.put_off_record(conn, None if kept is None else kept.when)
        found["comes_back"] = put_off_returns.comes_back(conn, row, participation.load(conn))
        return {"deferred": found}
    if category == "blocked" and state is not None:
        said = standing.blocked_reasons(conn, {identity: str(state["key"])}).get(identity)
        return {} if said is None else {"blocked_reason": said}
    return {}


def _record(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    full: bool,
    page: _Page | None = None,
    settings: participation.Settings | None = None,
) -> tuple[dict, leases.Lease | None, list[dict]]:
    """The shared record, its lease and the steps with their private proofs.

    Everything here is read from the item's row, its state and what is under it,
    never from its history, so it costs the same however long the history is.
    The lease is read whole only when `full` asks for it, as the full record and
    the card do; a brief record takes its state alone.
    """

    state_id = str(row["state_id"])
    state = state_by_id(conn, state_id) if page is None else page.states[state_id]
    shown = states.public_state(state)
    # Only an item that waits in the triage stack carries the field.
    identity = str(row["work_item_id"])
    if page is not None:
        waiting = page.stack.get(identity)
    elif state["category"] == "triage":
        waiting = triage.field(conn, [identity], str(row["planning_space_id"])).get(identity)
    else:
        waiting = None
    steps = model.checklist(row["checklist"])
    record = {
        "work_item_id": row["work_item_id"],
        "planning_space_id": row["planning_space_id"],
        "reference": (
            reference(conn, row)
            if page is None
            else model.human_id(str(row["space_key"]), int(row["number"]))
        ),
        "number": int(row["number"]),
        "title": row["title"],
        "kind": model.outward_kind(row["kind"], row["parent_id"]),
        "priority": row["priority"],
        "state": None if shown is None else {"state_id": state["state_id"], **shown},
        "open": not state["is_terminal"],
        "container_state": None,
        "acceptance": acceptance(row),
        **({} if waiting is None else {"triage_stack": waiting}),
        "started_at": None,
        "waits_for": [],
        "claim_ref": row["claim_ref"],
        "claim_state": None,
        "parent_id": row["parent_id"],
        "labels": model.labels(loads(row["labels"])),
        "projects": (
            item_projects.of_item(conn, row) if page is None else page.projects.get(identity, [])
        ),
        "source": row["source"],
        "checklist": [
            {key: value for key, value in step.items() if key != "proof"}
            if "proof" in step
            else step
            for step in steps
        ],
        "revision": int(row["revision"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    # Readiness is computed here, once, so the list, the board and the graph all
    # answer the same question the same way. The Board era left it to each view,
    # and they disagreed about a held item and about a container.
    # A read of many items hands over every closing it loaded at once.
    record["closed_at"], record["last_claim_ref"] = (
        closing(conn, row, bool(state["is_terminal"]))
        if page is None
        else page.closed.get(identity, (None, None))
    )
    facts = page.tree if page is not None else item_tree.of_item(conn, row, str(state["category"]))
    # Read, never written: a stale lease stays on the record until a write
    # meets it, and the state says so rather than hiding it. An open question
    # to the owner stops its count; the tree has read the questions already.
    asked = (
        facts.question(identity) if facts.asked is not None and identity in facts.nodes else None
    )
    lease: leases.Lease | None = None
    # A held item's lease reads the setting, and so does the queue's rule for a task
    # (`queue.withheld` loads it then); a read of many items loads it once for all.
    snapshot = (
        participation.load(conn)
        if settings is None and (row["claim_ref"] or str(row["kind"]) != model.CONTAINER_KIND)
        else settings
    )
    if row["claim_ref"] and snapshot is not None:
        lease = leases.lease(conn, row, settings=snapshot, asked=asked) if full else None
        record["claim_state"] = (
            (lease.state if lease is not None else None)
            if full
            else leases.state(conn, row, settings=snapshot, asked=asked)
        )
    record["container_state"] = facts.container_state(identity)
    if full and str(row["kind"]) == model.CONTAINER_KIND:
        # What a goal or stage waits for before its work may start: the owner's word.
        hold = facts.hold(identity)
        record["start_on_word"] = None if hold is None else hold.record()
    record["started_at"] = facts.started_at(identity)
    record["waits_for"] = facts.waits_for(identity)
    # Only when there is one: a cancelled item it was linked to wait for.
    cancelled_blockers = facts.cancelled_blockers(identity)
    if cancelled_blockers:
        record["cancelled_blockers"] = cancelled_blockers
    # What it waits for itself, on whichever side of a claim it stands (`work_waits`).
    awaited = facts.awaited(identity) if facts.waited is not None else None
    if awaited is not None:
        record["awaited"] = watches.awaited(conn, awaited.watches)
    # The take-next queue's own rule (`queue.withheld`): the queue gives exactly
    # what reads workable, and the codes say why anything else is not given.
    record["withheld"] = queue.withheld(
        conn,
        row,
        facts,
        settings=snapshot,
        read_space=page.read_space if page else None,
        steps=steps,
    )
    record["workable"] = not record["withheld"]
    # Only when it holds: what a reader choosing work should open before starting it.
    if queue.left_with_summary(row, str(state["category"]), held="held" in record["withheld"]):
        record["left_with_summary"] = True
    # Only from the count that raises the task in the queue (`repeats`).
    if (repeated := facts.repeats(identity)) is not None:
        record["repeats"] = repeated
    if page is not None:
        record["lapsed_claim"] = _told_lapse(page.lapsed.get(identity))
    else:
        # Asked only of open work nobody holds, the one kind that can have it: the
        # state is read already, and a brief read's statement count is bounded.
        unheld = not row["claim_ref"] and not state["is_terminal"]
        record["lapsed_claim"] = (
            _told_lapse(_lapsed(conn, [identity], allow_missing_events=True).get(identity))
            if unheld
            else None
        )
    return record, lease, steps


#: The parts an item is read by, in the order its table of contents names them.
#: `card` is the item itself; every other part is the field of that name in its
#: full record, but `sections`, which divides the description, and `participants`,
#: which only a goal or a stage has. `confirmation` is a goal's or stage's only while
#: it awaits confirmation (`closing.confirmation`), and the table names it then even
#: with nothing cancelled or moved out under it: the wait itself is what to read.
PARTS = (
    "card",
    "comments",
    "events",
    "links",
    "refs",
    "commits",
    "questions",
    "mentions",
    "sessions",
    "images",
    "subscribers",
    "claim",
    "sections",
    "description_versions",
    "participants",
    "confirmation",
)
#: The card's fields, in the order it carries them. A card carries each one its
#: record has, so a field the record gains reaches the card once it is named here.
CARD_FIELDS = (
    "reference",
    "title",
    "kind",
    "priority",
    "state",
    "open",
    "container_state",
    "start_on_word",
    "acceptance",
    "triage_stack",
    "started_at",
    "waits_for",
    "cancelled_blockers",
    "awaited",
    "deferred",
    "blocked_reason",
    "wait_outcomes",
    "blocked_before",
    "workable",
    "withheld",
    "work",
    "unmerged_work",
    "left_with_summary",
    "repeats",
    "returned_from_review",
    "projects",
    "claim_ref",
    "claim_state",
    "last_claim_ref",
    "lapsed_claim",
    "closed_at",
    "labels",
    "source",
    "revision",
    "created_at",
    "updated_at",
    "url",
    "parent",
    "description",
    "checklist",
    "summary",
    "watches",
    "verification",
)
#: What a step carries on the card beyond its id, text and whether it is done, each
#: only when it is set: who holds it, who ticked it, and that a previous holder did.
CARD_STEP_MARKS = ("claimed_by", "done_by", "by_previous_holder")
#: The state's fields on the card; whether work is over in it is `open`.
CARD_STATE = ("key", "name", "category")
#: What the full record holds that is neither on the card nor a part: the ids the
#: card's `reference` and `parent` stand for, the summary's comment, the counts
#: and marks of a cut history, which the table of contents and the parts carry, where the
#: item would go were it put off now (`if_put_off`), which the form that puts it off says, and
#: what became of steps no longer on the item as they were (`conditions_changed`),
#: which entering review and completing answer with.
OFF_CARD = (
    "conditions_changed",
    "work_item_id",
    "planning_space_id",
    "number",
    "parent_id",
    "summary_comment_id",
    "comment_count",
    "comments_total",
    "threads_total",
    "events_total",
    "history_truncated",
    "truncated",
    "mentions_total",
    "if_put_off",
)
#: How many threads and events the comments and events parts carry when no cut is named.
PART_THREADS = 5
PART_EVENTS = 10
#: The most newest events the events part reads when the caller names how many.
PART_EVENTS_MOST = 1000
#: How many comments one page of the comments part after a comment id carries. The
#: next page starts after the last one read because the
#: longest discussions do not fit one answer.
COMMENTS_PAGE = 50


def part_names(names: Iterable[str]) -> list[str]:
    """The parts named, each once in the order named; a name no part has is refused."""

    found = list(dict.fromkeys(names))
    for name in found:
        if name not in PARTS:
            raise model.PlanningError(f"unknown part '{name}'; parts are {', '.join(PARTS)}")
    return found


def card(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    counted: Mapping[str, Mapping[str, int]] | None = None,
) -> dict:
    """An item as an agent reads it first: its fields, its own text and what else it has.

    Built from the item's row and what is under it, with every other part counted
    by aggregates (`part_counts`) rather than read, so a card costs the same however
    long its history is. The sections are counted from the description the row
    holds, and only for a long one (`sections.card_count`). `counted` carries what a
    reader above this module counts: the questions, which `requests` reads.
    """

    with for_work():
        record, lease, steps = _record(conn, row, full=True)
    # What says who works on a task reads who holds what everywhere, and stands above this.
    from . import task_work

    task_work.on_item(conn, record, settings=participation.load(conn))
    state = record["state"]
    found = {
        **record,
        # The card reads the state the record published and keeps what a reader names.
        "state": None if state is None else {name: state[name] for name in CARD_STATE},
        "url": acknowledgements.work_item_url(str(record["reference"])),
        "parent": parent_reference(conn, row["parent_id"]),
        "description": row["description"],
        "checklist": [card_step(step) for step in record["checklist"]],
        "summary": model.stored_summary(row["summary"]),
    }
    put_off = _put_off(conn, row, state)
    if "deferred" in put_off:
        # Why and who put it off are read with the events part, so the card stays short.
        put_off["deferred"] = deferral.card(put_off["deferred"])
    found.update(put_off)
    sent_back = _returned_from_review(conn, row, state)
    if sent_back is not None:
        found["returned_from_review"] = sent_back
    waiting = watches.waiting(conn, str(row["work_item_id"]))
    if waiting:
        found["watches"] = waiting
    wait_outcomes.put(conn, [found])
    shown = {name: found[name] for name in CARD_FIELDS if name in found}
    _put_verification(conn, row, steps, shown)
    if shown["summary"] is None:
        del shown["summary"]
    awaiting = record["container_state"] == closing_rules.AWAITING
    shown["parts"] = table_of_contents(
        {
            **part_counts(conn, str(row["work_item_id"]), lease),
            "sections": {"count": sections.card_count(str(row["description"]))},
            "description_versions": {
                "count": conn.execute(
                    "SELECT COUNT(*) FROM work_item_description_versions WHERE work_item_id = ?",
                    (row["work_item_id"],),
                ).fetchone()[0]
            },
            **(counted or {}),
            **(
                {
                    "confirmation": {
                        "count": closing_rules.counted(closing_rules.confirmation(conn, row))
                    }
                }
                if awaiting
                else {}
            ),
        },
        standing=("confirmation",) if awaiting else (),
    )
    return shown


_INTERMEDIATE = contextvars.ContextVar("planning_intermediate", default=False)


@contextlib.contextmanager
def intermediate_results() -> Iterator[None]:
    """Skip display-only checks on discarded step results. Transition guards run separately."""
    with _INTERMEDIATE.set(True):
        yield


def _put_verification(
    conn: sqlite3.Connection, row: sqlite3.Row, steps: list[dict], target: dict
) -> None:
    from . import check_receipts

    found = check_receipts.review(conn, row, steps)
    if found is not None:
        target["verification"] = found


def card_step(step: Mapping[str, object]) -> dict:
    """A step as the card carries it: its id, text and whether it is done, and each mark set."""

    return {
        "id": step["id"],
        "text": step["text"],
        "done": step["done"],
        **{mark: step[mark] for mark in CARD_STEP_MARKS if step.get(mark)},
    }


def kind_of(conn: sqlite3.Connection, work_item_id: object) -> str | None:
    """The kind a reader sees of an item, by its id; None for no item, as over a root."""

    row = conn.execute(
        "SELECT kind, parent_id FROM work_items WHERE work_item_id = ?", (work_item_id,)
    ).fetchone()
    return None if row is None else model.outward_kind(row["kind"], row["parent_id"])


def parent_reference(conn: sqlite3.Connection, parent_id: object) -> str | None:
    """The reference of the item over this one, read from its own space; None for a root.

    The agent's card, the interface's exact read of one item and a space's list read carry
    it beside `parent_id`, which an exact read scoped to a space cannot read an item by.
    """

    if not parent_id:
        return None
    found = parent_references(conn, [parent_id]).get(str(parent_id))
    if found is None:
        raise model.PlanningError("work item disappeared mid-write")
    return found


def parent_references(conn: sqlite3.Connection, parent_ids: Iterable[object]) -> dict[str, str]:
    """The reference of each item named, read from its own space, by id, in one statement.

    A space's list read names the parent of each of its rows by it, another space's card's
    among them, which that space holds and the read does not.
    """

    wanted = sorted({str(identity) for identity in parent_ids if identity})
    if not wanted:
        return {}
    found = conn.execute(
        "SELECT i.work_item_id, p.key, i.number FROM work_items i JOIN planning_spaces p"
        " ON p.planning_space_id = i.planning_space_id"
        " WHERE i.work_item_id IN (SELECT value FROM json_each(?))",
        (json.dumps(wanted),),
    ).fetchall()
    return {str(row[0]): model.human_id(str(row[1]), int(row[2])) for row in found}


def table_of_contents(
    counts: Mapping[str, Mapping[str, int]], *, standing: Iterable[str] = ()
) -> dict:
    """Every part an item has but the card, in the order of `PARTS`, each with its counts.

    A part with nothing in it is left out, so the card names only what there is to read,
    but a part named `standing`, which is there to read whatever it counts. The
    questions part has something in it when only a request asked of an agent session is
    open, which its `count` of the owner's questions leaves out.
    """

    kept = frozenset(standing)
    return {
        name: dict(counts[name])
        for name in PARTS
        if name != "card"
        and name in counts
        and (name in kept or any(int(value) > 0 for value in counts[name].values()))
    }


#: Which calls name a session behind the writes to the items `{items}` names.
_SESSION_CALLS_OF = (
    " FROM execution_events WHERE kind = :kind AND work_item_id {items}"
    " AND identity_state = :confirmed AND COALESCE(session_id, '') != ''"
)
#: Which calls name a session behind the writes to item `:id`; `sessions` lists them.
_SESSION_CALLS = _SESSION_CALLS_OF.format(items="= :id")
#: The pairs of item and session behind the items `:ids`: the calls above, and the usage
#: rows that spent on them; `session_ids` reads them.
_SESSIONS_OF_ITEMS = (
    "SELECT work_item_id, session_id"  # noqa: S608 - fixed clauses
    + _SESSION_CALLS_OF.format(items="IN (SELECT value FROM json_each(:ids))")
    + " UNION SELECT work_item_id, session_id FROM usage_segments"
    " WHERE work_item_id IN (SELECT value FROM json_each(:ids)) AND session_id != ''"
)


#: The commits attached now to the items `{items}` names. A commit a rewrite replaced is
#: not among them: its attachments moved to the commit that replaced it.
ATTACHED_OF = (
    " FROM work_item_commits a JOIN commits c ON c.commit_id = a.commit_id"
    " WHERE a.work_item_id {items} AND c.rewritten_to IS NULL"
)


def _session_calls(identity: str, name: str = "id") -> dict[str, str]:
    """The values `_SESSION_CALLS_OF` names, the items as `name`."""

    return {name: identity, "kind": calls.KIND, "confirmed": calls.CONFIRMED}


def part_counts(
    conn: sqlite3.Connection, identity: str, lease: leases.Lease | None
) -> dict[str, dict[str, int]]:
    """How much an item has of each part but its questions, in one statement of aggregates.

    Each count is the one reading the part answers with: the totals of `comments`
    and `events`, the length of the rest. The followers are counted by reading
    them, since whether one has lapsed is decided outside the store.
    """

    found = conn.execute(
        "SELECT COUNT(*),"  # noqa: S608 - constant text
        " COALESCE(SUM(reply_to IS NULL AND reply_to_request IS NULL), 0),"
        " COALESCE(SUM(length(body) + COALESCE(length(report), 0)), 0),"
        " (SELECT COUNT(*) FROM work_item_events WHERE work_item_id = :id),"
        " (SELECT COALESCE(SUM(length(detail)), 0) FROM work_item_events"
        "  WHERE work_item_id = :id),"
        " (SELECT COUNT(*) FROM work_item_links WHERE from_id = :id)"
        " + (SELECT COUNT(*) FROM work_item_links WHERE to_id = :id),"
        " (SELECT COUNT(*) FROM work_item_refs WHERE work_item_id = :id),"
        " (SELECT COUNT(*)" + ATTACHED_OF.format(items="= :id") + "),"
        " (SELECT COUNT(*) FROM work_item_events WHERE work_item_id = :id"
        "  AND action = 'mentioned'),"
        " (SELECT COUNT(DISTINCT session_id)" + _SESSION_CALLS + "),"
        " (SELECT COUNT(*) FROM work_item_images WHERE work_item_id = :id)"
        " FROM work_item_comments WHERE work_item_id = :id",
        _session_calls(identity),
    ).fetchone()
    (
        comments,
        roots,
        said,
        events,
        detail,
        linked,
        pointed,
        attached,
        named,
        writers,
        pictures,
    ) = (int(value) for value in found)
    return {
        "comments": {
            "count": comments,
            "threads": roots,
            "chars": said,
        },
        "events": {"count": events, "chars": detail},
        "links": {"count": linked},
        "refs": {"count": pointed},
        "commits": {"count": attached},
        "mentions": {"count": named},
        "sessions": {"count": writers},
        "images": {"count": pictures},
        "subscribers": {"count": len(subscriptions.subscribers(conn, identity))},
        "claim": {"count": 0 if lease is None else 1},
    }


def comments_part(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    comments_after: int | None = None,
    thread: int | None = None,
) -> dict:
    """The comments part: the newest threads, or the cut a comment mode names.

    Without a mode it is the `PART_THREADS` threads with the newest activity.
    `comments_after` alone is one flat page of `COMMENTS_PAGE` comments after that
    id, roots and replies in the order written, 0 starting from the first. `truncated` says the cut
    leaves out what it would have shown with more room: older threads, or a next
    page.
    """

    identity = str(row["work_item_id"])
    # Any `comments_after`, 0 too, is a page start a thread read cannot take.
    _exclusive(thread=thread, comments_after=comments_after)
    if comments_after is not None:
        page, follows = _comments_page(conn, identity, comments_after)
        return {"comments": page, **_thread_counts(conn, identity), "truncated": follows}
    newest = thread is None and comments_after is None
    found, shown = _cut_comments(
        conn,
        identity,
        reference(conn, row),
        threads=PART_THREADS if newest else None,
        thread=thread,
    )
    counts = _thread_counts(conn, identity)
    more = newest and shown is not None and shown < counts["threads_total"]
    return {"comments": found, **counts, "truncated": more}


def _comments_page(conn: sqlite3.Connection, identity: str, after: int) -> tuple[list[dict], bool]:
    """The first `COMMENTS_PAGE` comments after `after`, oldest first, and whether more follow.

    Read one past its size, so whether more remain is known rather than guessed.
    """

    rows = conn.execute(
        _COMMENT_ROWS + " WHERE m.work_item_id = ? AND m.id > ? ORDER BY m.id LIMIT ?",
        (identity, after, COMMENTS_PAGE + 1),
    ).fetchall()
    page = with_mentions(conn, [comment_record(item) for item in rows[:COMMENTS_PAGE]])
    return page, len(rows) > COMMENTS_PAGE


def claim(conn: sqlite3.Connection, row: sqlite3.Row) -> dict | None:
    """The lease on the item as the full record carries it, or None while nobody holds it.

    A read of one part, so it loads the setting its lease is read by itself.
    """

    if not row["claim_ref"]:
        return None
    lease = leases.lease(conn, row, settings=participation.load(conn))
    return None if lease is None else lease.as_dict()


def events_part(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    newest: int | None = None,
    *,
    event_id: int | None = None,
) -> dict:
    """The events part: the `newest` events, `PART_EVENTS` unless named, oldest first.

    Beside them how many there are, and `events_truncated` when some are left out:
    a flag of its own, so that read beside the comments part it says which of the
    two was cut.
    """

    identity = str(row["work_item_id"])
    if event_id is None:
        found = _events(conn, identity, PART_EVENTS if newest is None else events_count(newest))
    else:
        if newest is not None:
            raise model.PlanningError("event_id reads one event; leave events out")
        if event_id < 1:
            raise model.PlanningError("event_id must be a positive integer")
        found = _events(conn, identity, None, event_id=event_id)
        if not found:
            raise model.WorkItemEventNotFoundError(
                f"event {event_id} is not on {reference(conn, row)}"
            )
    total = _events_total(conn, identity)
    return {"events": found, "events_total": total, "events_truncated": len(found) < total}


def events_count(value: object) -> int:
    """How many newest events a read of the events part names: 1 to `PART_EVENTS_MOST`.

    An integer, never a boolean or text: the HTTP boundary reads its parameter as a
    number first, so both surfaces are held to the one range with the one refusal.
    """

    if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= PART_EVENTS_MOST:
        raise model.PlanningError(f"events must be between 1 and {PART_EVENTS_MOST}")
    return value


def refs(conn: sqlite3.Connection, work_item_id: str) -> list[dict]:
    """The pointers attached to an item, in the order they were attached."""

    return [
        {
            "kind": ref["kind"],
            "value": ref["value"],
            "label": ref["label"],
            "author": ref["author"],
            "at": ref["created_at"],
        }
        for ref in conn.execute(
            "SELECT * FROM work_item_refs WHERE work_item_id = ? ORDER BY id", (work_item_id,)
        )
    ]


def commits(conn: sqlite3.Connection, work_item_id: str) -> list[dict]:
    """The commits attached to an item now, the newest attachment first.

    A commit a rewrite replaced is not among them: its attachments moved to the
    commit that replaced it. `display_name` is the registry's when it records the
    project, read only when there is a commit to name; `repository` and
    `display_name` are null for a commit whose repository is not known.
    """

    rows = conn.execute(
        "SELECT c.project_id, c.hash, c.subject, c.committed_at, c.session_id, c.agent_id,"
        " a.attached_by, a.label"
        + ATTACHED_OF.format(items="= ?")
        + " ORDER BY a.created_at DESC, a.commit_id DESC",
        (work_item_id,),
    ).fetchall()
    names: dict[str, str] = {}
    if any(row[0] is not None for row in rows):
        listing = project_registry.read_registry()
        if listing["status"] == "available":
            names = {
                str(entry["project_id"]): str(entry["display_name"])
                for entry in listing["projects"]
            }
    return [
        {
            "repository": row[0],
            "display_name": None if row[0] is None else names.get(str(row[0])),
            "hash": row[1],
            "subject": row[2],
            "committed_at": row[3],
            "session": row[4],
            "agent": row[5],
            "attached_by": row[6],
            "label": row[7],
        }
        for row in rows
    ]


def _cut_comments(
    conn: sqlite3.Connection,
    identity: str,
    reference_text: str,
    *,
    comments: int | None = None,
    comments_after: int = 0,
    threads: int | None = None,
    thread: int | None = None,
) -> tuple[list[dict], int | None]:
    """Comments and the thread count, or None for a flat read."""

    after = comments_after or None
    if thread is not None:
        _exclusive(
            thread=thread,
            threads=threads,
            comments=comments,
            comments_after=after,
        )
    if threads is not None:
        _exclusive(threads=threads, comments=comments, comments_after=after)
    if thread is not None:
        return _one_thread(conn, identity, reference_text, thread), 1
    if threads is not None:
        found = _newest_threads(conn, identity, threads)
        return found, len(found)
    flat = with_mentions(
        conn,
        [
            comment_record(item)
            for item in _newest(
                conn,
                _COMMENT_ROWS + " WHERE m.work_item_id = ? AND m.id > ?",
                "m.id",
                (identity, comments_after),
                comments,
            )
        ],
    )
    return flat, None


_EVENT_ROWS = (
    "SELECT e.id, e.call_id, e.action, e.detail, e.author, e.created_at,"
    " c.identity_state, c.identity_source, c.session_id, c.agent_id, {point} AS point"
    " FROM work_item_events e LEFT JOIN execution_events c ON c.id = e.call_id{marks}"
    " WHERE e.work_item_id = ?"
)
#: Each event with the point an agent's own decision marked it at (`planning.decisions`).
_MARKED_EVENTS = _EVENT_ROWS.format(
    point="d.point", marks=" LEFT JOIN agent_decisions d ON d.event_id = e.id"
)
#: The same for an attached store an earlier build wrote, which marks nothing.
_UNMARKED_EVENTS = _EVENT_ROWS.format(point="NULL", marks="")


def _events(
    conn: sqlite3.Connection,
    identity: str,
    limit: int | None,
    *,
    event_id: int | None = None,
    with_comments: bool = False,
) -> list[dict]:
    """An item's history, oldest first: every event, or only the newest `limit`.

    An event an agent's own decision marked carries the mark's `point`, a watch's event
    the words a person reads it in (`watches.history`), and one of a chosen option's action
    what that action did (`option_history.history`); any other has none of these keys.
    """

    exact = "" if event_id is None else " AND e.id = ?"
    bound = (identity,) if event_id is None else (identity, event_id)
    try:
        rows = _newest(conn, _MARKED_EVENTS + exact, "e.id", bound, limit)
    except sqlite3.OperationalError as error:
        if str(error) != "no such table: agent_decisions":
            raise
        rows = _newest(conn, _UNMARKED_EVENTS + exact, "e.id", bound, limit)
    related = {}
    if with_comments and any(e["action"] == "transitioned" for e in rows):
        related = dict(
            conn.execute(
                "SELECT call_id, MIN(id) FROM work_item_comments"
                " WHERE work_item_id = ? AND call_id IS NOT NULL"
                " GROUP BY call_id HAVING COUNT(*) = 1",
                (identity,),
            )
        )
    found = []
    for event in rows:
        shown = {
            "action": event["action"],
            "detail": event["detail"],
            "author": event["author"],
            "at": event["created_at"],
            "identity": _identity(event),
        }
        if event["action"] == "transitioned" and event["call_id"] in related:
            shown["related"] = {"event_id": event["id"], "comment_id": related[event["call_id"]]}
        if event["point"] is not None:
            shown["point"] = event["point"]
        if event_id is not None:
            shown["event_id"] = event_id
        found.append(shown)
    watches.history(conn, found)
    option_history.history(conn, identity, found)
    return found


def _events_total(conn: sqlite3.Connection, identity: str) -> int:
    return int(
        conn.execute(
            "SELECT COUNT(*) FROM work_item_events WHERE work_item_id = ?", (identity,)
        ).fetchone()[0]
    )


def _newest(
    conn: sqlite3.Connection,
    query: str,
    order: str,
    bound: tuple[str | int, ...],
    limit: int | None,
) -> list[sqlite3.Row]:
    """Every row of one item's history oldest first, or only the newest `limit` of them."""

    if limit is None:
        return conn.execute(query + " ORDER BY " + order, bound).fetchall()
    newest = conn.execute(
        query + " ORDER BY " + order + " DESC LIMIT ?", (*bound, limit)
    ).fetchall()
    return newest[::-1]


def sessions(conn: sqlite3.Connection, work_item_id: str) -> list[dict]:
    """The agent sessions a client proved behind this item's write calls.

    One entry per session, in the order each first wrote here. Only a confirmed
    call counts: an unconfirmed one names a session nobody verified, and a
    browser or Valkama call has no session at all. A call is charged to the item
    it acted on first, so a link counts for its source item, not its target.
    """

    found: dict[str, dict] = {}
    for call in conn.execute(
        "SELECT session_id, client, identity_source, received_at" + _SESSION_CALLS + " ORDER BY id",
        _session_calls(work_item_id),
    ):
        entry = found.setdefault(
            str(call["session_id"]),
            {"session_id": call["session_id"], "first_at": call["received_at"], "writes": 0},
        )
        # The latest call names how the session is reached now.
        entry["client"] = call["client"]
        entry["identity_source"] = call["identity_source"]
        entry["last_at"] = call["received_at"]
        entry["writes"] += 1
    return [
        {
            name: entry[name]
            for name in ("session_id", "client", "identity_source", "first_at", "last_at", "writes")
        }
        for entry in found.values()
    ]


def session_ids(conn: sqlite3.Connection, ids: Iterable[str]) -> dict[str, set[str]]:
    """The sessions behind each of these items, in one read: the ones that wrote to it by
    the rule of `sessions`, and the ones whose usage rows spent on it, a subagent's under
    its session. An item with neither is absent.

    A count of sessions over several items is the size of the union of theirs, never the
    sum of their counts: one session on two items is one session.
    """

    found: dict[str, set[str]] = {}
    for item, session in conn.execute(
        _SESSIONS_OF_ITEMS,
        _session_calls(json.dumps(sorted(set(ids))), "ids"),
    ):
        found.setdefault(str(item), set()).add(str(session))
    return found


def attached_commits(
    conn: sqlite3.Connection, ids: Iterable[str]
) -> dict[str, set[tuple[int, bool]]]:
    """The commits attached now to each of these items, as `commits` reads one item's, in
    one read: each commit's row id and whether its repository is known. An item with none
    is absent.

    A commit of no known repository is stored as its hash was written, abbreviated too,
    so two of its rows may be one commit: its row id counts records, not commits.
    """

    found: dict[str, set[tuple[int, bool]]] = {}
    for item, commit, known in conn.execute(
        "SELECT a.work_item_id, c.commit_id, c.project_id IS NOT NULL"  # noqa: S608 - fixed clauses
        + ATTACHED_OF.format(items="IN (SELECT value FROM json_each(?))"),
        (json.dumps(sorted(set(ids))),),
    ):
        found.setdefault(str(item), set()).add((int(commit), bool(known)))
    return found


def _identity(event: sqlite3.Row) -> dict:
    """Who made the call that wrote this event, as far as the call proved it.

    `author` beside it is what the caller wrote about itself; this is what the
    call carried. An event with no call row — written before identity existed,
    by an older build, or by the runner outside any call — is unconfirmed and
    names nobody.
    """

    return {
        "state": event["identity_state"] or calls.UNCONFIRMED,
        "source": event["identity_source"],
        "session_id": event["session_id"],
        "agent_id": event["agent_id"],
    }


def loads(value: object) -> object:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError as error:
            raise model.PlanningError("stored JSON column is malformed") from error
    return value
