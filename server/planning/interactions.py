"""Mapped Planning search and human-request transport contracts.

Each operation reaches a store only through `PlanningRouting`, so a search or a
request names an exact space, by its store and its key, and never a key alone. A
source is one space: every space of the primary store and of each attached store,
and each space the registry binds a project to in a store that cannot be read,
which a search names as skipped rather than leaves out.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Mapping, Sequence
from typing import NamedTuple

from ..sqlite_snapshot import read_snapshot, write_lock
from ..store_identity.primitives import ContractError
from ..store_identity.refs import (
    planning_work_item_entity,
    route_entity_parameter,
    validate_planning_space_ref,
)
from . import (
    api,
    author_sessions,
    awaiting,
    item_projects,
    model,
    participation,
    questions,
    read_model,
    request_model,
    requests,
    service,
    start_word,
    task_filter,
    task_work,
    triage,
)
from .routing import PlanningRouting

EXECUTOR_QUESTIONS_PATH = "/api/modules/planning/request/to-executor"

READ_PATHS = frozenset(
    {
        "/api/modules/planning/search",
        "/api/modules/planning/requests",
        "/api/modules/planning/request",
        EXECUTOR_QUESTIONS_PATH,
    }
)
WRITE_PATHS = frozenset(
    {
        "/api/modules/planning/request",
        EXECUTOR_QUESTIONS_PATH,
        "/api/modules/planning/request/answer",
        "/api/modules/planning/request/change",
        "/api/modules/planning/request/decline",
        "/api/modules/planning/request/expire",
    }
)


#: The most results a search page answers with; its web schema holds it to the same.
SEARCH_CEILING = 100


class _SearchPosition(NamedTuple):
    rank: int
    source: tuple[bool, str, str]
    offset: int

    def cursor(self) -> str:
        _, scope, space = self.source
        return f"{self.rank}:{scope}:{space}:{self.offset}"


def _search_after(value: str, primary: str) -> _SearchPosition | None:
    if value == "start":
        return None
    try:
        rank, scope, space, offset = value.split(":")
        ref = validate_planning_space_ref({"data_scope_id": scope, "space_key": space})
        if rank not in {"0", "1", "2"} or len(offset) > 19 or not _digits(offset):
            raise ValueError
        attached = ref["data_scope_id"] != primary
        index = int(offset)
        if index >= model.MAX_COUNT or (rank != "2" and (int(rank) != int(attached) or index)):
            raise ValueError
        return _SearchPosition(int(rank), (attached, scope, space), index)
    except ContractError, ValueError:
        raise api.PlanningHttpError(400, "invalid_request", "invalid search continuation") from None


def _limit(parameters: Mapping[str, list[str]], default: int, ceiling: int) -> int:
    """The page size a read asked for, from 1 to the read's own `ceiling`."""

    raw = parameters.get("limit", [str(default)])
    if len(raw) != 1 or not _digits(raw[0]) or not 1 <= int(raw[0]) <= ceiling:
        raise api.PlanningHttpError(
            400, "invalid_request", f"limit must be between 1 and {ceiling}"
        )
    return int(raw[0])


def _offset(parameters: Mapping[str, list[str]]) -> int:
    """Where a page starts: how many of the sorted results come before it."""

    raw = parameters.get("offset", ["0"])
    if len(raw) != 1 or not _digits(raw[0]) or int(raw[0]) > model.MAX_COUNT:
        raise api.PlanningHttpError(400, "invalid_request", "offset must be a non-negative integer")
    return int(raw[0])


def _digits(text: str) -> bool:
    # ASCII only: `isdigit` alone passes "²", which `int` then refuses.
    return text.isascii() and text.isdigit()


def _target(routing: PlanningRouting, space_ref: dict, reference: str) -> dict:
    return {
        "space_ref": space_ref,
        "reference": reference,
        "writable": space_ref["data_scope_id"] == routing.metadata["data_scope_id"],
    }


def _home(routing: PlanningRouting, space_ref: dict, reference: str) -> dict:
    """The target of a card in its own space, which opens it and takes its answers, whatever
    space's board the read found it on."""

    return _target(routing, {**space_ref, "space_key": reference.rsplit("-", 1)[0]}, reference)


def _resources(routing: PlanningRouting) -> list[dict]:
    """Every source, once, as the routing lists them (`PlanningRouting.sources`), or a refusal
    while the registry that binds the spaces no store here holds cannot be read."""

    if not routing.registry_available:
        raise api.PlanningHttpError(409, "unavailable", "project_registry_unavailable")
    try:
        return routing.sources()
    except (ContractError, KeyError, TypeError) as error:
        raise api.PlanningHttpError(409, "unavailable", "planning_binding_invalid") from error


def search(routing: PlanningRouting, parameters: Mapping[str, list[str]]) -> dict:
    if set(parameters) - {"q", "limit", "after", "work"} or "q" not in parameters:
        raise api.PlanningHttpError(
            400, "invalid_request", "search requires q and optional limit, after and work"
        )
    work = "work" in parameters
    if work and _one(parameters, "work") != "true":
        raise api.PlanningHttpError(400, "invalid_request", "work is true or left out")
    query = model.text_field(_one(parameters, "q"), "query", limit=service.MAX_QUERY)
    limit = _limit(parameters, 50, SEARCH_CEILING)
    primary = routing.metadata["data_scope_id"]
    paged = "after" in parameters
    after = _search_after(_one(parameters, "after"), primary) if paged else None
    names_item = model.exact_reference(query) is not None or model.exact_number(query) is not None
    items: list[tuple[_SearchPosition, dict]] = []
    coverage: list[dict] = []
    seen: set[tuple[str, str, str]] = set()
    more = False
    for space_ref in _resources(routing):
        scope, space = space_ref["data_scope_id"], space_ref["space_key"]
        source = (scope != primary, scope, space)
        entry: dict = {
            "space_ref": space_ref,
            "status": "unavailable",
            "reason": routing.unavailable_reason(space_ref),
        }
        if entry["reason"] is not None:
            coverage.append(entry)
            continue
        # Mapped, so what is left to go wrong is the store itself: it went away
        # between the two reads, or it answers a search this build cannot ask.
        entry["reason"] = "store_unreadable"
        try:
            with routing.planning_store(_store_parameters(space_ref)) as (conn, _key):
                entry["reason"] = "search_failed"
                start = 0
                size = limit + 1
                if after is not None:
                    if after.rank < 2:
                        # The source's exact first row may fall before this page.
                        size += 1
                    elif source == after.source:
                        start = after.offset + 1
                    elif source < after.source:
                        # Probe earlier sources for coverage without rereading their results.
                        size = 1
                found = service.search_work_items(
                    conn, query, space=space, limit=size, offset=start, finder=True
                )
                more = more or (not paged and len(found) > limit)
                if work:
                    task_work.on_named(conn, found, settings=participation.load(conn))
                for index, item in enumerate(found, start=start):
                    rank = 2
                    if names_item and model.names_exactly(query, item["reference"]):
                        rank = int(source[0])
                    position = _SearchPosition(rank, source, index)
                    if after is not None and position <= after:
                        continue
                    identity = (
                        space_ref["data_scope_id"],
                        item["planning_space_id"],
                        item["work_item_id"],
                    )
                    if identity in seen:
                        continue
                    seen.add(identity)
                    items.append(
                        (
                            position,
                            {
                                "target": _target(routing, space_ref, item["reference"]),
                                "item": {
                                    "work_item_id": item["work_item_id"],
                                    "planning_space_id": item["planning_space_id"],
                                    "reference": item["reference"],
                                    "title": item["title"],
                                    # What a result row marks beside the title: the
                                    # kind and priority glyphs and the state's tone.
                                    "kind": item["kind"],
                                    "priority": item["priority"],
                                    "state": None
                                    if item["state"] is None
                                    else {
                                        "name": item["state"]["name"],
                                        "category": item["state"]["category"],
                                        "is_terminal": item["state"]["is_terminal"],
                                    },
                                    "open": item["open"],
                                    "container_state": item["container_state"],
                                    "claim_ref": item["claim_ref"],
                                    **({"match": item["match"]} if "match" in item else {}),
                                    **({"work": item["work"]} if "work" in item else {}),
                                },
                            },
                        )
                    )
            entry.update(status="searched", reason=None)
        except api.PlanningHttpError, ValueError, sqlite3.Error, KeyError, TypeError:
            pass
        coverage.append(entry)
    items.sort(key=lambda result: result[0])
    page = items[:limit]
    has_more = more or len(items) > limit
    answer = {
        "interface_version": "valkama-planning-search",
        "query": query,
        "limit": limit,
        "has_more": has_more,
        "items": [item for _, item in page],
        "coverage": coverage,
    }
    if paged:
        answer["next_cursor"] = page[-1][0].cursor() if has_more else None
    return answer


def work_item_location(routing: PlanningRouting, text: str) -> str | None:
    """The card route of the item a text names, or None when it names no such item.

    The space is the reference's own prefix, and the primary store answers before
    an attached store with the same key, as a search ranks them. Nothing the text
    says reaches the route but a reference the grammar accepted and a store
    confirmed; the route's other parts are the store's identity and the key. Why a
    text led nowhere is the page's to say: it asks the mapped search, which names
    every source it read and every one it could not.
    """

    reference = model.exact_reference(text)
    if reference is None:
        return None
    key = reference.rsplit("-", 1)[0]
    primary = routing.metadata["data_scope_id"]
    sources = [source for source in _resources(routing) if source["space_key"] == key]
    for space_ref in sorted(sources, key=lambda source: source["data_scope_id"] != primary):
        if routing.unavailable_reason(space_ref) is not None:
            continue
        with routing.planning_store(_store_parameters(space_ref)) as (conn, _key):
            # Only whether it is there: the card's own read says if it cannot be read.
            try:
                read_model.item_row(conn, reference)
            except ValueError, KeyError:
                continue
        entity = planning_work_item_entity({"space_ref": space_ref, "reference": reference})
        return (
            f"/modules/planning/space/{space_ref['data_scope_id']}/{space_ref['space_key']}"
            f"?entity={route_entity_parameter(entity)}"
        )
    return None


def _exact_parameters(parameters: Mapping[str, list[str]], extras: set[str]) -> dict:
    """The space an exact request names: `scope_kind=space`, its store and its key."""

    required = {"scope_kind", "data_scope_id", "space_key", *extras}
    if set(parameters) != required or _one(parameters, "scope_kind") != "space":
        raise api.PlanningHttpError(400, "invalid_request", "exact_space_fields_required")
    return validate_planning_space_ref(
        {
            "data_scope_id": _one(parameters, "data_scope_id"),
            "space_key": _one(parameters, "space_key"),
        }
    )


def _request_item(conn: sqlite3.Connection, record: dict, key: str) -> None:
    item = read_model.item_by_id(conn, record["work_item_id"])
    if item["planning_space_id"] != read_model.space_identity(conn, key):
        raise api.PlanningHttpError(409, "unavailable", "request_outside_planning_space")


def _capability(conn: sqlite3.Connection) -> None:
    if not questions.kept(conn):
        raise api.PlanningHttpError(409, "unavailable", "requests_unavailable")


def request_detail(routing: PlanningRouting, parameters: Mapping[str, list[str]]) -> dict:
    space_ref = _exact_parameters(parameters, {"id"})
    with routing.planning_store(_store_parameters(space_ref)) as (conn, _key):
        _capability(conn)
        record = requests.get(conn, _one(parameters, "id"))
        _request_item(conn, record, space_ref["space_key"])
        if conn is routing.conn:
            author_sessions.enrich(conn, {"request": record})
    return {
        "interface_version": "valkama-planning-requests",
        "target": _target(routing, space_ref, record["reference"]),
        "request": record,
    }


def outgoing_questions(routing: PlanningRouting, parameters: Mapping[str, list[str]]) -> dict:
    """One exact card's browser-authored questions to a session, in a separate list."""

    space_ref = _exact_parameters(
        {key: value for key, value in parameters.items() if key != "offset"}, {"reference"}
    )
    with routing.planning_store(_store_parameters(space_ref)) as (conn, key):
        _capability(conn)
        reference = _one(parameters, "reference")
        page = requests.list_page(
            conn,
            space=key,
            reference=reference,
            outgoing=True,
            limit=requests.ITEM_QUESTIONS,
            offset=_offset(parameters),
        )
        items = [
            {"target": _target(routing, space_ref, record["reference"]), "request": record}
            for record in page["requests"]
        ]
    return {"items": items, "next_offset": page["next_offset"]}


class _Inbox(NamedTuple):
    by_space: dict[str, list[dict]]
    reminders: dict[str, dict]
    #: The goals and stages waiting for the owner's word to start.
    starts: dict[str, list[dict]]


_SOURCE_ERRORS = (api.PlanningHttpError, ValueError, sqlite3.Error, KeyError, TypeError)


def _pending_inbox(
    conn: sqlite3.Connection, tasks: task_filter.WorkFilter | None, reminds: bool
) -> _Inbox | None:
    """Read the store once. On failure let each source report its own coverage."""

    try:
        with read_snapshot(conn):
            by_space: dict[str, list[dict]] = {
                key: [] for (key,) in conn.execute("SELECT key FROM planning_spaces")
            }
            within = tasks.condition() if tasks is not None else None
            for record in _every_request(conn, None, "pending", None, within):
                by_space[record["reference"].rsplit("-", 1)[0]].append(record)
            reminders = triage.due(conn, participation.load(conn)) if reminds else {}
            starts: dict[str, list[dict]] = {key: [] for key in by_space}
            for hold in start_word.waiting(conn, *(within or ((), ()))) if reminds else ():
                starts[hold["reference"].rsplit("-", 1)[0]].append(hold)
            return _Inbox(by_space, reminders, starts)
    except _SOURCE_ERRORS:
        return None


def request_list(routing: PlanningRouting, parameters: Mapping[str, list[str]]) -> dict:
    """One page of the questions of every source, or of one space or item, newest first.

    Each source is read whole, so the page is cut from the sorted list of all of them
    and `total` counts them all; the answer stays one page however many there are,
    and a reader takes the next from `offset` while `has_more` says so.

    A space is read as a source: the questions on its own cards. `other_spaces=true` and
    `project_id` read it instead as its board holds it (`_board_held`): the questions a
    count of the space's work counts, each with the target of its card's own space.
    `task_kind` and `task_label`, in every space's read or one space's, keep only the
    questions on the tasks the filter keeps (`task_filter`), the one rule the Volumes read
    counts them by under the same filter.

    Beside the questions stands `triage_due`: a line for each space read whose stack
    of triage waits past the owner's thresholds (`triage.due`), with the `space_ref` of
    its source, which a link to that space's board needs. It is no question, so
    it is no item, counts in no total and takes no answer. It belongs to the list as
    a whole, not to a page: only the first page reads it, and a read of answered or
    closed questions, or of one item's, has none. It is the source's stack whole, which
    holds the space's own cards alone, however the questions beside it are narrowed.

    `start_holds`, on the same reads, lists the goals and stages that wait for the owner's
    word to start (`start_word.waiting`), the longest wait first, each with the target of its
    own space. The owner put them off themselves, so they are no question and are in no number
    of this answer; the read's scope and filter keep them as they keep the questions.

    `waiting` is what waits for the owner in all the read covers, on the same reads as
    `triage_due` and null on any other: the numbers `awaiting` adds up and, in `sessions`, the agent sessions waiting in their client, which are no question
    and so in no `total`. `sessions` is null when they could not be read; the questions
    still come, and the numbers are then of the questions alone.

    `answered_after` with `status=answered` keeps the answers in force given after that
    moment, whichever day their question was asked. `decided=true` with it keeps those
    the owner answered, a list ticked under a comment among them, the newest answer first,
    and `decision` beside it those that hold its words, in the answer in force or in one it
    replaced (`requests.list_page`).
    """

    limit = _limit(parameters, 100, requests.PAGE)
    offset = _offset(parameters)
    status = _one(parameters, "status") if "status" in parameters else None
    if status is not None:
        model.enum_field(
            status, frozenset({"pending", "answered", "declined", "expired"}), "status"
        )
    answered_after = _answered_after(parameters, status)
    decided, decision = _decided(parameters, status)
    scoped = {
        key: value
        for key, value in parameters.items()
        if key not in {"limit", "offset", "status", "answered_after", "decided", "decision"}
    }
    scope_kind = _one(scoped, "scope_kind")
    reference = None
    held: _Held | None = None
    if scope_kind == "global":
        if set(scoped) - _TASK_KEYS != {"scope_kind"}:
            raise api.PlanningHttpError(400, "invalid_request", "global_scope_fields_invalid")
        resources = _resources(routing)
    else:
        reference = _one(scoped, "reference") if "reference" in scoped else None
        held = _held(scoped, reference)
        named = {"reference", *_HELD_KEYS, *_TASK_KEYS}
        space_ref = _exact_parameters(scoped, set(scoped) & named)
        resources = [space_ref]
    tasks = _tasks(scoped, reference)
    reminds = offset == 0 and status in {None, "pending"} and reference is None
    items: list[dict] = []
    coverage: list[dict] = []
    due: list[dict] = []
    starts: list[dict] = []
    inboxes: dict[str, _Inbox | None] = {}
    seen: set[tuple[str, str]] = set()
    for space_ref in resources:
        # A global read names why a source was skipped; an exact one refuses
        # below with the routing's own answer instead.
        skipped = routing.unavailable_reason(space_ref) if scope_kind == "global" else None
        entry: dict = {
            "space_ref": space_ref,
            "status": "unavailable",
            "reason": skipped or "requests_unavailable",
        }
        if skipped is not None:
            coverage.append(entry)
            continue
        try:
            with routing.planning_store(_store_parameters(space_ref)) as (conn, key):
                _capability(conn)
                scope = space_ref["data_scope_id"]
                if scope_kind == "global" and status == "pending" and scope not in inboxes:
                    inboxes[scope] = _pending_inbox(conn, tasks, reminds)
                inbox = inboxes.get(scope)
                if inbox is not None:
                    found = inbox.by_space[key]
                else:
                    own, within = _narrowed(conn, key, held, tasks, routing)
                    found = _every_request(
                        conn, own, status, reference, within, answered_after, decided, decision
                    )
                for record in found:
                    identity = (space_ref["data_scope_id"], record["request_id"])
                    if identity not in seen:
                        seen.add(identity)
                        items.append(
                            {
                                "target": _home(routing, space_ref, record["reference"]),
                                "request": record,
                            }
                        )
                line = None
                holds: list[dict] = []
                if inbox is not None:
                    line = inbox.reminders.get(key)
                    holds = inbox.starts[key]
                elif reminds:
                    space = read_model.space_identity(conn, key)
                    line = triage.due(conn, participation.load(conn), space).get(key)
                    clauses, values = within or ([], [])
                    if own is not None:
                        clauses, values = [*clauses, "i.planning_space_id = ?"], [*values, space]
                    holds = start_word.waiting(conn, clauses, values)
            entry.update(status="searched", reason=None)
            if line is not None:
                # The source's own ref: two stores may hold a space of one key.
                due.append({"space_ref": space_ref, **line})
            for hold in holds:
                target = _home(routing, space_ref, hold.pop("reference"))
                starts.append({"target": target, **hold})
        except _SOURCE_ERRORS:
            if scope_kind != "global":
                raise
        coverage.append(entry)
    order = "resolved_at" if decided else "created_at"
    items.sort(
        key=lambda entry: (entry["request"][order], entry["request"]["request_id"]),
        reverse=True,
    )
    starts.sort(key=lambda hold: hold["since"])
    page = items[offset : offset + limit]
    local = [item["request"] for item in page if item["target"]["writable"]]
    author_sessions.enrich(routing.conn, {"requests": local})
    return {
        "interface_version": "valkama-planning-requests",
        "items": page,
        "coverage": coverage,
        "limit": limit,
        "total": len(items),
        "has_more": offset + limit < len(items),
        "triage_due": due,
        "start_holds": starts,
        "waiting": _waiting(routing, scoped, held, tasks, items) if reminds else None,
    }


def _waiting(
    routing: PlanningRouting,
    scoped: Mapping[str, list[str]],
    held: _Held | None,
    tasks: task_filter.WorkFilter | None,
    items: Sequence[dict],
) -> dict:
    """What waits for the owner in the read: its open questions and the sessions waiting in
    their client, those of the main store that the read's scope keeps."""

    found: list[awaiting.Session] | None = None
    rows: list[dict] | None = None
    try:
        with read_snapshot(routing.conn):
            found = _waiting_sessions(routing, scoped, held, tasks)
            rows = awaiting.rows(routing.conn, found)
    except _SOURCE_ERRORS:
        found = rows = None
    purposes = [
        item["request"]["purpose"] for item in items if item["request"]["status"] == "pending"
    ]
    return {**awaiting.tally(purposes, len(found or ())), "sessions": rows}


def _waiting_sessions(
    routing: PlanningRouting,
    scoped: Mapping[str, list[str]],
    held: _Held | None,
    tasks: task_filter.WorkFilter | None,
) -> list[awaiting.Session]:
    clauses: list[str] = []
    values: list[object] = []
    key = None
    if _one(scoped, "scope_kind") == "space":
        if _one(scoped, "data_scope_id") != routing.metadata["data_scope_id"]:
            return []
        key = _one(scoped, "space_key")
        clauses, values = _board_held(routing.conn, key, held or _Held(False, None), routing)
    if tasks is not None:
        kept, parameters = tasks.condition()
        clauses, values = [*clauses, *kept], [*values, *parameters]
    scope = awaiting.Scope(
        clauses, values, key, held.project if held is not None else None, tasks is not None
    )
    waiting = awaiting.sessions(routing.conn, routing.projects_result)
    return awaiting.within(routing.conn, waiting, scope)


def _answered_after(parameters: Mapping[str, list[str]], status: str | None) -> str | None:
    """The moment a read of answered questions starts after, or a refusal."""

    if "answered_after" not in parameters:
        return None
    if status != "answered":
        raise api.PlanningHttpError(400, "invalid_request", "answered_after needs status=answered")
    try:
        return request_model.timestamp(_one(parameters, "answered_after"), "answered_after")
    except model.PlanningError as error:
        raise api.PlanningHttpError(400, "invalid_request", str(error)) from error


def _decided(parameters: Mapping[str, list[str]], status: str | None) -> tuple[bool, str | None]:
    """Whether a read keeps the owner's own answers, and the words they are to hold."""

    if "decided" not in parameters:
        if "decision" in parameters:
            raise api.PlanningHttpError(400, "invalid_request", "decision needs decided=true")
        return False, None
    if status != "answered" or _one(parameters, "decided") != "true":
        raise api.PlanningHttpError(
            400, "invalid_request", "decided takes only true, with status=answered"
        )
    if "decision" not in parameters:
        return True, None
    try:
        return True, model.text_field(_one(parameters, "decision"), "decision", limit=160)
    except model.PlanningError as error:
        raise api.PlanningHttpError(400, "invalid_request", str(error)) from error


#: The keys that read a space as its board holds it.
_HELD_KEYS = frozenset({"other_spaces", "project_id"})


class _Held(NamedTuple):
    """What a space's read of questions holds as its board does: other spaces' cards that
    name one of its projects, and the one project it is narrowed to."""

    other_spaces: bool
    project: str | None


def _held(parameters: Mapping[str, list[str]], reference: str | None) -> _Held | None:
    """The narrowing a space's read names, or None for the source's own cards."""

    if not _HELD_KEYS & set(parameters):
        return None
    if reference is not None:
        raise api.PlanningHttpError(400, "invalid_request", "reference_names_one_item")
    other_spaces = "other_spaces" in parameters
    if other_spaces and _one(parameters, "other_spaces") != "true":
        raise api.PlanningHttpError(400, "invalid_request", "other_spaces must be true")
    project = None
    if "project_id" in parameters:
        try:
            project = item_projects.project_id(_one(parameters, "project_id"), "project_id")
        except model.PlanningError as error:
            raise api.PlanningHttpError(400, "invalid_request", str(error)) from error
    return _Held(other_spaces, project)


#: The keys that keep the questions on the tasks a filter keeps.
_TASK_KEYS = frozenset({"task_kind", "task_label"})


def _tasks(
    parameters: Mapping[str, list[str]], reference: str | None
) -> task_filter.WorkFilter | None:
    """The filter of tasks a read names (`task_filter.named`), or None for every card.

    A label no card carries keeps nothing rather than being refused: a read of every
    space reads several stores, and a label is of the store that holds it.
    """

    if not _TASK_KEYS & set(parameters):
        return None
    if reference is not None:
        raise api.PlanningHttpError(400, "invalid_request", "reference_names_one_item")
    for name in sorted(_TASK_KEYS & set(parameters)):
        values = parameters[name]
        if not isinstance(values, list) or not all(isinstance(v, str) and v for v in values):
            raise api.PlanningHttpError(400, "invalid_request", f"{name} must not be empty")
    try:
        return task_filter.named(parameters.get("task_kind", []), parameters.get("task_label", []))
    except model.PlanningError as error:
        raise api.PlanningHttpError(400, "invalid_request", str(error)) from error


def _narrowed(
    conn: sqlite3.Connection,
    key: str,
    held: _Held | None,
    tasks: task_filter.WorkFilter | None,
    routing: PlanningRouting,
) -> tuple[str | None, tuple[list[str], list[object]] | None]:
    """What one source's read keeps: the space whose own cards it reads, None when it reads
    them as the space's board holds them, and the conditions on the cards it keeps."""

    clauses: list[str] = []
    values: list[object] = []
    if held is not None:
        clauses, values = _board_held(conn, key, held, routing)
    if tasks is not None:
        kept, parameters = tasks.condition()
        clauses, values = [*clauses, *kept], [*values, *parameters]
    narrowing = held is not None or tasks is not None
    return (key if held is None else None), ((clauses, values) if narrowing else None)


def _board_held(
    conn: sqlite3.Connection, key: str, held: _Held, routing: PlanningRouting
) -> tuple[list[str], list[object]]:
    """The cards a space's read of questions holds, by the one rule of what a space's board
    holds (`item_projects.space_read`), which the Volumes read counts its questions by."""

    space = conn.execute(
        "SELECT planning_space_id, key FROM planning_spaces WHERE key = ?", (key,)
    ).fetchone()
    if space is None:
        raise api.PlanningHttpError(409, "unavailable", "planning_space_unavailable")
    return item_projects.space_read(
        conn,
        space,
        held.project,
        other_spaces=held.other_spaces,
        listing=routing.projects_result,
    )


def _every_request(
    conn: sqlite3.Connection,
    space: str | None,
    status: str | None,
    reference: str | None,
    within: tuple[Sequence[str], Sequence[object]] | None = None,
    answered_after: str | None = None,
    decided: bool = False,
    decision: str | None = None,
) -> list[dict]:
    """Every request of one space the filters keep, read in a single pass.

    Without an item this is what waits for the person, and a list on a comment
    waits for nobody: it is read with its item, under its comment, and among what the
    owner answered (`decided`), where its ticks are an answer like any other. `space` is the space
    whose own cards are read, None for those `within` holds alone, and `within` the
    conditions on the cards kept.
    """

    with read_snapshot(conn):
        return requests.list_page(
            conn,
            space=space,
            within=within,
            status=status,
            reference=reference,
            answered_after=answered_after,
            decided=decided,
            decision=decision,
            lists=decided or reference is not None,
            limit=None,
        )["requests"]


def request_command(routing: PlanningRouting, path: str, payload: dict) -> dict:
    scope_fields = {"data_scope_id", "space_key"}
    base = path == "/api/modules/planning/request"
    executor = path == EXECUTOR_QUESTIONS_PATH
    executor_fields = {"id", "expected_revision", "session", "request_id", "prompt"}
    operation_fields = (
        {"id", "kind", "prompt", "fields", "author", "execution_id", "session_id", "expires_at"}
        if base
        else {"id", "expected_revision", "author"}
    )
    # A change of an answer takes what the answer took.
    answering = path.endswith(("/answer", "/change"))
    if answering:
        operation_fields |= {"answers", "own", "field_notes", "note"}
    required = scope_fields | (
        {"id", "kind", "prompt", "fields"} if base else {"id", "expected_revision"}
    )
    if executor:
        operation_fields = executor_fields
        required |= executor_fields
    if answering:
        required.add("answers")
    if set(payload) - (scope_fields | operation_fields) or not required <= set(payload):
        raise api.PlanningHttpError(
            400, "invalid_request", "request body has missing or unknown fields"
        )
    parameters = {key: [payload[key]] for key in scope_fields}
    parameters["scope_kind"] = ["space"]
    with routing.conn:
        write_lock(routing.conn)
        space_ref = _exact_parameters(parameters, set())
        if space_ref["data_scope_id"] != routing.metadata["data_scope_id"]:
            raise api.PlanningHttpError(409, "unavailable", "attached_store_readonly")
        with routing.planning_store(_store_parameters(space_ref)) as (conn, _key):
            _capability(conn)
            operation = {key: value for key, value in payload.items() if key not in scope_fields}
            if executor:
                work_item_id = model.identifier(operation["id"], "id")
                _request_item(conn, {"work_item_id": work_item_id}, space_ref["space_key"])
                revision = model.count_field(operation["expected_revision"], "expected_revision")
                record = requests.ask_executor(
                    conn,
                    work_item_id,
                    expected_revision=revision,
                    expected_session=operation["session"],
                    request_id=operation["request_id"],
                    prompt=operation["prompt"],
                )
            elif base:
                item = service.get_work_item(
                    conn, model.text_field(operation.get("id"), "id", limit=128)
                )
                if item["planning_space_id"] != read_model.space_identity(
                    conn, space_ref["space_key"]
                ):
                    raise api.PlanningHttpError(409, "unavailable", "item_outside_planning_space")
                route = "/api/planning/work-item/request"
            else:
                record = requests.get(conn, model.text_field(operation.get("id"), "id", limit=128))
                _request_item(conn, record, space_ref["space_key"])
                route = "/api/planning/request/" + path.rsplit("/", 1)[1]
            if not executor:
                answer = api.handle_post(conn, route, operation)
                if answer is None:
                    raise api.PlanningHttpError(400, "invalid_request", "unknown_request_operation")
                record = answer[1]
            if conn is routing.conn:
                author_sessions.enrich(conn, {"request": record})
    return {
        "interface_version": "valkama-planning-requests",
        "target": _target(routing, space_ref, record["reference"]),
        "request": record,
    }


def _one(parameters: Mapping[str, list[str]], name: str) -> str:
    values = parameters.get(name)
    if (
        not isinstance(values, list)
        or len(values) != 1
        or not isinstance(values[0], str)
        or not values[0]
    ):
        raise api.PlanningHttpError(400, "invalid_request", f"{name} must occur exactly once")
    return values[0]


def _store_parameters(space_ref: dict) -> dict[str, list[str]]:
    return {
        "data_scope_id": [space_ref["data_scope_id"]],
        "space_key": [space_ref["space_key"]],
    }
