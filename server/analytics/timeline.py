"""Read the stored tracks for a session, item selection, or planning tree."""

from __future__ import annotations

import datetime as dt
import json
import sqlite3
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from functools import partial
from itertools import batched, chain
from typing import Any, Literal

from .. import sessions, utc
from ..planning import item_strip, item_tree, model, read_model
from ..planning.usage import (
    EPOCH,
    UsageQueryError,
    micro,
    period,
    segment_work_milliseconds,
)
from ..projects import project_registry
from ..sqlite_snapshot import read_snapshot
from ..telemetry.usage_states import COMPACTION, HOOK, MODEL, TOOL
from ..telemetry.usage_store import READING
from . import space_scope, usage, workers
from .timeline_intervals import (
    BUSY,
    Interval,
    Points,
    StateSpan,
    idle_folds,
    joined,
    overlay_hooks,
    render_spans,
)

SCOPES = frozenset({"session", "item", "items", "goal"})
DEFAULT_WIDTH = 1280
MAX_WIDTH = 4096
MAX_TRACKS = 50
STATE_POINTS = 4096
CALL_POINTS = 1800
WORK = frozenset({MODEL, TOOL, HOOK, COMPACTION})


@dataclass(frozen=True, slots=True)
class TimelineQuery:
    scope: str
    references: tuple[str, ...]
    window: Interval
    width: int
    space: str | None
    project: str | None = None
    focused_agent: str | None = None
    focused_call: str | None = None


def query(
    *,
    scope: str,
    references: Sequence[str],
    start: str,
    end: str,
    utc_offset: int = 0,
    width: int = DEFAULT_WIDTH,
    space: str | None = None,
    project: str | None = None,
    focused_agent: str | None = None,
    focused_call: str | None = None,
) -> TimelineQuery:
    references = scope_references(scope, references)
    if type(width) is not int or not 1 <= width <= MAX_WIDTH:
        raise UsageQueryError(f"width must be from 1 to {MAX_WIDTH} pixels")
    if project is not None and (not space or not project or len(project) > usage.MAX_VALUE_LENGTH):
        raise UsageQueryError("project requires a space and a valid project id")
    if focused_agent is not None or focused_call is not None:
        if scope != "session":
            raise UsageQueryError("a focused call or agent requires session scope")
        if focused_call is not None and focused_agent is None:
            raise UsageQueryError("a focused call requires the agent field, empty for the session")
        if max(len(focused_agent or ""), len(focused_call or "")) > usage.MAX_VALUE_LENGTH:
            raise UsageQueryError("focused agent or call id is too long")
    begins, ends = period(start, end, utc_offset=utc_offset)
    return TimelineQuery(
        scope,
        references,
        period_window(begins, ends),
        width,
        space,
        project,
        focused_agent,
        focused_call,
    )


def scope_references(scope: str, references: Sequence[str]) -> tuple[str, ...]:
    if scope not in SCOPES:
        raise UsageQueryError("scope must be session, item, items or goal")
    if not references or (scope != "items" and len(references) != 1):
        raise UsageQueryError(
            f"scope {scope} needs {'item references' if scope == 'items' else 'one id'}"
        )
    if len(references) > 100 or any(
        not ref or len(ref) > read_model.REFERENCE_LIMIT for ref in references
    ):
        raise UsageQueryError("timeline takes at most 100 ids of up to 64 characters")
    return tuple(dict.fromkeys(references))


def period_window(begins: int, ends: int) -> Interval:
    return Interval(begins // 1000, -(-ends // 1000))


def stamp(milliseconds: int) -> str:
    return utc.milliseconds(EPOCH + dt.timedelta(milliseconds=milliseconds))


def millis(stored: str) -> int:
    return micro(utc.parse(stored)) // 1000


@dataclass(frozen=True, slots=True)
class Scope:
    items: frozenset[str] | None
    visible: frozenset[str] | None
    projects: frozenset[str]
    registry: project_registry.RegistryResult | None
    roots: tuple[str, ...] = ()


def resolve(conn: sqlite3.Connection, request: TimelineQuery) -> Scope:
    """Use Planning's references and Analytics' space visibility for the selected items."""

    registry = project_registry.read_registry() if request.space is not None else None
    holding = (
        space_scope.holding(
            conn,
            request.space,
            (request.project,) if request.project is not None else None,
            registry,
        )
        if request.space is not None and registry is not None
        else None
    )
    visible = holding.items if holding is not None else None
    projects = holding.projects if holding is not None else frozenset()
    if request.project is not None:
        projects = projects & {request.project}
    if request.scope in {"all", "session"}:
        return Scope(None, visible, projects, registry)
    try:
        rows = [read_model.item_row(conn, name) for name in request.references]
    except model.PlanningError as error:
        raise UsageQueryError(str(error)) from error
    roots = tuple(str(row["work_item_id"]) for row in rows)
    identities = frozenset(roots)
    if visible is not None and not identities <= visible:
        whole_space = (
            space_scope.holding(conn, request.space, None, registry)
            if request.project is not None and request.space is not None and registry is not None
            else holding
        )
        if whole_space is None or not identities <= whole_space.items:
            raise UsageQueryError("the space does not hold a requested work item")
    if request.scope == "goal" and rows[0]["kind"] != "container":
        raise UsageQueryError("goal must name a goal or stage")
    if any(row["kind"] == "container" for row in rows):
        identities = frozenset(item_tree.work_tree(conn, identities).nodes)
    return Scope(
        identities if visible is None else identities & visible, visible, projects, registry, roots
    )


_SESSION_RUNS = """
WITH RECURSIVE tree(id) AS (
    SELECT id FROM usage_runs WHERE session_id = :session
    UNION
    SELECT u.id FROM usage_runs u JOIN tree ON u.parent_run_id = tree.id
)
SELECT id, session_id, agent_id, client, first_at, last_at, parent_run_id, reading,
       reread_refused, json_extract(state, '$.folder') AS folder
FROM usage_runs WHERE id IN (SELECT id FROM tree)
    AND (last_at >= :start OR last_at IS NULL) AND (first_at < :end OR first_at IS NULL)
ORDER BY first_at, id
"""

_PERIOD_RUNS = """
SELECT id, session_id, agent_id, client, first_at, last_at, parent_run_id, reading,
       reread_refused, json_extract(state, '$.folder') AS folder
FROM usage_runs WHERE (last_at >= :start OR last_at IS NULL)
    AND (first_at < :end OR first_at IS NULL)
    AND NOT (last_at IS NULL AND status = 'missing')
ORDER BY first_at, id
"""

_ITEM_RUNS = """
WITH items(id) AS (SELECT value FROM json_each(:items)),
affected(run_id) AS (
    SELECT states.run_id FROM usage_run_states states JOIN items ON items.id = states.work_item_id
    WHERE states.ended_at >= :start AND states.started_at < :end
    UNION
    SELECT spent.run_id FROM usage_segments spent JOIN items ON items.id = spent.work_item_id
    WHERE spent.ended_at >= :start AND spent.started_at < :end
)
SELECT id, session_id, agent_id, client, first_at, last_at, parent_run_id, reading,
       reread_refused, json_extract(state, '$.folder') AS folder
FROM usage_runs WHERE id IN (SELECT run_id FROM affected)
ORDER BY first_at, id
"""


def runs(conn: sqlite3.Connection, request: TimelineQuery, scope: Scope) -> list[sqlite3.Row]:
    """Runs that intersect the window, including old ones that have only ledger segments."""

    parameters = {"start": stamp(request.window.start), "end": stamp(request.window.end)}
    if request.scope == "all":
        return conn.execute(_PERIOD_RUNS, parameters).fetchall()
    if scope.items is None:
        parameters["session"] = request.references[0]
        return conn.execute(_SESSION_RUNS, parameters).fetchall()
    parameters["items"] = json.dumps(sorted(scope.items))
    return conn.execute(_ITEM_RUNS, parameters).fetchall()


type Visibility = dict[int, frozenset[str | None] | None]
type CallHolds = dict[int, list[StateSpan]]
type TrackDetail = Literal["timeline", "hooks", "calls"]


def states(
    conn: sqlite3.Connection, window: Interval, visible: Visibility
) -> dict[int, list[StateSpan]]:
    rows = conn.execute(
        "SELECT run_id, started_at, ended_at, state, seconds, work_item_id, provisional"
        " FROM usage_run_states WHERE run_id IN (SELECT value FROM json_each(?))"
        " AND ended_at >= ? AND started_at < ? ORDER BY run_id, ordinal",
        (json.dumps(list(visible)), stamp(window.start), stamp(window.end)),
    )
    found: dict[int, list[StateSpan]] = defaultdict(list)
    previous_end: str | None = None
    end = 0
    for run, started, ended, state, seconds, item, provisional in rows:
        allowed = visible[run]
        if allowed is not None and item not in allowed:
            continue
        start = end if started == previous_end else millis(started)
        end = millis(ended)
        previous_end = ended
        span = StateSpan(Interval(start, end), state, seconds, item, bool(provisional))
        fitted = span.inside(window)
        if fitted is not None:
            found[run].append(fitted)
    return found


def _calls(
    conn: sqlite3.Connection,
    window: Interval,
    visible: Visibility,
    held: dict[int, CallHolds],
    detail: TrackDetail,
) -> dict[int, list[sqlite3.Row]]:
    bounds = (json.dumps(list(visible)), stamp(window.start), stamp(window.end))
    if detail == "hooks":
        rows = conn.execute(
            "SELECT run_id, ordinal, kind, started_at, ended_at, hook_event, ran_seconds, work_item_id"
            " FROM usage_run_calls WHERE run_id IN (SELECT value FROM json_each(?))"
            " AND ended_at >= ? AND started_at < ? AND kind = ? ORDER BY run_id, started_at, ordinal",
            (*bounds, HOOK),
        )
    else:
        # A call can finish before the window and still hold background time inside it.
        rows = conn.execute(
            "SELECT run_id, ordinal, kind, call_id, started_at, ended_at, tool, command_class, program,"
            " hook_event, hook_matcher, held_seconds, held_background_seconds, ran_seconds,"
            " hook_before_ms, hook_after_ms, work_item_id"
            " FROM usage_run_calls WHERE run_id IN (SELECT value FROM json_each(?)) AND ("
            " ((ended_at >= ? OR ended_at IS NULL) AND started_at < ?)"
            " OR (run_id, ordinal) IN (SELECT CAST(r.key AS INTEGER), c.value"
            " FROM json_each(?) r, json_each(r.value) c)) ORDER BY run_id, started_at, ordinal",
            (*bounds, json.dumps({run: list(calls) for run, calls in held.items()})),
        )
    found: dict[int, list[sqlite3.Row]] = defaultdict(list)
    for row in rows:
        run = row["run_id"]
        allowed = visible[run]
        if allowed is None or row["work_item_id"] in allowed or row["ordinal"] in held.get(run, {}):
            found[run].append(row)
    return found


def _call_holds(
    conn: sqlite3.Connection, window: Interval, visible: Visibility
) -> dict[int, CallHolds]:
    holds: dict[int, CallHolds] = defaultdict(lambda: defaultdict(list))
    for run, call, state, start, end, seconds, item, provisional in conn.execute(
        "SELECT run_id, call_ordinal, state, started_at, ended_at, seconds, work_item_id, provisional"
        " FROM usage_run_call_holds WHERE run_id IN (SELECT value FROM json_each(?))"
        " AND ended_at >= ? AND started_at < ? ORDER BY run_id, started_at, call_ordinal, ordinal",
        (json.dumps(list(visible)), stamp(window.start), stamp(window.end)),
    ):
        allowed = visible[run]
        if allowed is not None and item not in allowed:
            continue
        span = StateSpan(
            Interval(millis(start), millis(end)), state, seconds, item, bool(provisional)
        )
        within = span.inside(window)
        if within is not None:
            holds[run][call].append(within)
    return holds


def _cardless_sessions(
    conn: sqlite3.Connection, scope: Scope, selected: Sequence[sqlite3.Row]
) -> frozenset[str]:
    if scope.registry is None or not scope.projects:
        return frozenset()
    folders = {row["session_id"]: row["folder"] for row in selected if row["folder"]}
    places = sessions.session_places(
        conn, (row["session_id"] for row in selected), scope.registry, folders
    )
    return frozenset(
        session
        for session, place in places.items()
        if place and place["project_id"] in scope.projects
    )


def _visible_runs(
    conn: sqlite3.Connection,
    selected: list[sqlite3.Row],
    request: TimelineQuery,
    scope: Scope,
    cardless: frozenset[str],
) -> list[sqlite3.Row]:
    if scope.visible is None or scope.items is not None:
        return selected
    time = {"start": stamp(request.window.start), "end": stamp(request.window.end)}
    with_items = {
        row["id"]
        for row in conn.execute(_ITEM_RUNS, {**time, "items": json.dumps(sorted(scope.visible))})
    }
    without_items = {
        row["id"]
        for row in conn.execute(
            "SELECT DISTINCT run_id AS id FROM usage_segments WHERE work_item_id IS NULL"
            " AND ended_at >= :start AND started_at < :end"
            " AND run_id IN (SELECT value FROM json_each(:ids))"
            " UNION SELECT DISTINCT run_id FROM usage_run_states WHERE work_item_id IS NULL"
            " AND ended_at >= :start AND started_at < :end"
            " AND run_id IN (SELECT value FROM json_each(:ids))",
            {
                **time,
                "ids": json.dumps([row["id"] for row in selected if row["session_id"] in cardless]),
            },
        )
    }
    return [row for row in selected if row["id"] in with_items or row["id"] in without_items]


def _visible_items(scope: Scope, admitted_cardless: bool) -> frozenset[str | None] | None:
    if scope.visible is None:
        return None
    return scope.visible | {None} if admitted_cardless else scope.visible


def selection(
    conn: sqlite3.Connection, request: TimelineQuery
) -> tuple[Scope, list[sqlite3.Row], frozenset[str]]:
    scope = resolve(conn, request)
    candidates = runs(conn, request, scope)
    cardless = _cardless_sessions(conn, scope, candidates)
    return scope, _visible_runs(conn, candidates, request, scope, cardless), cardless


def item_histories(
    conn: sqlite3.Connection,
    selected: Sequence[sqlite3.Row],
    request: TimelineQuery,
    scope: Scope,
    *,
    holders_only: bool = False,
) -> list[dict]:
    time = {"start": stamp(request.window.start), "end": stamp(request.window.end)}
    found = {
        str(row[0])
        for row in conn.execute(
            "SELECT DISTINCT work_item_id FROM usage_run_states WHERE work_item_id IS NOT NULL"
            " AND ended_at >= :start AND started_at < :end"
            " AND run_id IN (SELECT value FROM json_each(:ids))",
            {**time, "ids": json.dumps([row["id"] for row in selected])},
        )
    }
    if scope.visible is not None:
        found.intersection_update(scope.visible)
    if scope.items is not None:
        found.update(scope.items)
    if not found:
        return []
    shown = frozenset() if holders_only or scope.items is None else scope.items
    strips = item_strip.read_item_strips(
        conn, found - shown, start_at=time["start"], end_at=time["end"], holders_only=True
    )
    if not shown:
        return strips
    parameters = {**time, "items": json.dumps(sorted(shown)), "reading": READING}
    # Two of a run's states that touch are one stretch of work to a strip, and most do.
    worked = conn.execute(
        "SELECT s.run_id, s.work_item_id, r.session_id, r.agent_id, s.state, s.started_at,"
        " s.ended_at FROM usage_run_states s JOIN usage_runs r ON r.id = s.run_id"
        " WHERE s.work_item_id IN (SELECT value FROM json_each(:items))"
        " AND s.state IN (SELECT value FROM json_each(:busy))"
        " AND r.reading >= :reading AND s.ended_at >= :start AND s.started_at < :end"
        " ORDER BY s.run_id, s.ordinal",
        {**parameters, "busy": json.dumps(sorted(item_strip.BUSY))},
    )
    unread = conn.execute(
        "SELECT DISTINCT s.work_item_id, r.session_id, r.agent_id, NULL AS state,"
        " COALESCE(r.first_at, s.started_at) AS started_at,"
        " COALESCE(r.last_at, s.ended_at) AS ended_at"
        " FROM usage_segments s JOIN usage_runs r ON r.id = s.run_id"
        " WHERE s.work_item_id IN (SELECT value FROM json_each(:items)) AND r.reading < :reading"
        " AND COALESCE(r.last_at, s.ended_at) >= :start AND COALESCE(r.first_at, s.started_at) < :end",
        parameters,
    )
    return strips + item_strip.read_item_strips(
        conn,
        shown,
        start_at=time["start"],
        end_at=time["end"],
        activity=chain(_stretches(worked), map(dict, unread)),
    )


def _stretches(rows: Iterable[Sequence]) -> Iterator[dict]:
    """Each run's rows, in their order, with those on one item that touch as one row."""

    fields = ("work_item_id", "session_id", "agent_id", "state", "started_at", "ended_at")
    place: tuple[int, str] | None = None
    last: dict = {}
    for run, *values in rows:
        item, _session, _agent, _state, started, ended = values
        if place == (run, item) and last["ended_at"] == started and started <= ended:
            last["ended_at"] = ended
            continue
        if place is not None:
            yield last
        place, last = (run, item), dict(zip(fields, values, strict=True))
    if place is not None:
        yield last


type Actor = tuple[str, str | None]
type ClaimKey = tuple[str, Actor]


def _hold_index(
    strips: Sequence[dict], step_holds: Sequence[dict]
) -> dict[ClaimKey, list[Interval]]:
    result: dict[ClaimKey, list[Interval]] = defaultdict(list)
    ordinary = [
        {**hold, "work_item_id": strip["work_item_id"]}
        for strip in strips
        for hold in strip["holders"]
    ]
    for hold in (*ordinary, *step_holds):
        if hold["session_id"] and not hold["unknown_reason"]:
            actor = (hold["session_id"], hold["agent_id"])
            result[hold["work_item_id"], actor].append(
                Interval(millis(hold["start_at"]), millis(hold["end_at"]))
            )
    return result


def track_holds(
    conn: sqlite3.Connection, strips: Sequence[dict], window: Interval
) -> dict[ClaimKey, list[Interval]]:
    return _hold_index(
        strips,
        item_strip.read_step_holds(
            conn,
            {strip["work_item_id"] for strip in strips},
            start_at=stamp(window.start),
            end_at=stamp(window.end),
        ),
    )


def _claim_actors(run: sqlite3.Row, parents: dict[int, str]) -> tuple[Actor, ...]:
    session, agent = run["session_id"], run["agent_id"] or None
    actors = [(session, agent)]
    if agent:
        actors.append((session, None))
    parent = parents.get(run["id"])
    if parent is not None and parent != session:
        actors.append((parent, None))
    return tuple(actors)


def _parent_sessions(conn: sqlite3.Connection, rows: Sequence[sqlite3.Row]) -> dict[int, str]:
    return dict(
        conn.execute(
            "WITH RECURSIVE ancestors(child, id, parent_id, session_id) AS ("
            " SELECT id, id, parent_run_id, session_id FROM usage_runs"
            " WHERE id IN (SELECT value FROM json_each(?))"
            " UNION SELECT a.child, p.id, p.parent_run_id, p.session_id FROM usage_runs p"
            " JOIN ancestors a ON p.id = a.parent_id"
            ") SELECT child, session_id FROM ancestors WHERE parent_id IS NULL",
            (json.dumps([row["id"] for row in rows if row["parent_run_id"] is not None]),),
        )
    )


def _show_nonwork(
    rows: Iterable[StateSpan],
    actors: tuple[Actor, ...],
    holds: dict[ClaimKey, list[Interval]],
    *,
    session_scope: bool,
) -> Iterator[StateSpan]:
    claims: dict[str, list[Interval]] = {}
    for row in rows:
        if row.state in WORK or row.item is None:
            yield row
            continue
        if row.item not in claims:
            claims[row.item] = list(
                joined(
                    interval for actor in actors for interval in holds.get((row.item, actor), ())
                )
            )
        claimed = claims[row.item]
        reached = row.interval.start
        for claim in claimed:
            within = claim.inside(row.interval)
            if within is None:
                continue
            if session_scope and reached < within.start:
                yield row.part(Interval(reached, within.start))._replace(outside_claim=True)
            yield row.part(within)
            reached = within.end
        if session_scope and reached < row.interval.end:
            yield row.part(Interval(reached, row.interval.end))._replace(outside_claim=True)


def _track_spans(
    span_rows: Sequence[StateSpan],
    call_rows: Sequence[sqlite3.Row],
    actors: tuple[Actor, ...],
    holds: dict[ClaimKey, list[Interval]],
    *,
    session_scope: bool,
) -> Iterator[StateSpan]:
    hooks = (
        Interval(millis(row["started_at"]), millis(row["ended_at"]))
        for row in call_rows
        if row["kind"] == HOOK and row["ended_at"] is not None
    )
    return _show_nonwork(
        overlay_hooks(span_rows, hooks), actors, holds, session_scope=session_scope
    )


type Run = Mapping[str, Any]


@dataclass(frozen=True, slots=True)
class SavedTrack:
    run: Run
    spans: list[StateSpan]
    calls: list[sqlite3.Row]
    visible: frozenset[str | None] | None
    call_holds: dict[int, list[StateSpan]]


#: Runs whose rows are read together: what bounds the rows held at once.
_BATCH = 64
#: From this many stored rows on, a read is worth the pool's processes: about a second here.
POOL_ROWS = 60_000
#: The least rows a piece is cut to, so passing it around stays a small part of reading it.
_PIECE_ROWS = 10_000


@dataclass(frozen=True, slots=True)
class Piece:
    """Runs read together, with all of the request that says what of them is shown."""

    runs: tuple[Run, ...]
    window: Interval
    detail: TrackDetail
    items: frozenset[str] | None
    #: Of each run: the items the scope shows, and the actors its claims may be held by.
    visible: Visibility
    actors: dict[int, tuple[Actor, ...]]
    holds: dict[ClaimKey, list[Interval]]


def _weights(conn: sqlite3.Connection, runs: Sequence[sqlite3.Row]) -> list[int]:
    """About how many rows each run has stored, from the last ordinals its keys end on."""

    return [
        states + calls
        for states, calls in conn.execute(
            "SELECT COALESCE((SELECT MAX(ordinal) FROM usage_run_states WHERE run_id = r.value), 0),"
            " COALESCE((SELECT MAX(ordinal) FROM usage_run_calls WHERE run_id = r.value), 0)"
            " FROM json_each(?) r ORDER BY r.key",
            (json.dumps([run["id"] for run in runs]),),
        )
    ]


def _cut(runs: Sequence[sqlite3.Row], weights: Sequence[int], most: int) -> Iterator[list]:
    """The runs in their order, in groups that hold about `most` rows."""

    group: list[sqlite3.Row] = []
    held = 0
    for run, weight in zip(runs, weights, strict=True):
        if group and held + weight > most:
            yield group
            group, held = [], 0
        group.append(run)
        held += weight
    if group:
        yield group


def reduce_tracks[Part](
    conn: sqlite3.Connection,
    current: Sequence[sqlite3.Row],
    window: Interval,
    scope: Scope,
    cardless: frozenset[str],
    holds: dict[ClaimKey, list[Interval]],
    reduce: Callable[[sqlite3.Connection, Piece], Part],
    *,
    detail: TrackDetail = "timeline",
    pool: str | None = None,
) -> Iterable[Part]:
    """What `reduce` makes of the runs, piece by piece in their order.

    `pool` is the path of the store `conn` reads, given where its processes would read the
    same rows (`workers.store_path`); many rows are then read over them (`workers`), and `reduce` is
    pickled to them.
    """

    parents = _parent_sessions(conn, current)
    weights = _weights(conn, current)
    total = sum(weights)
    held: dict[Actor, dict[ClaimKey, list[Interval]]] = defaultdict(dict)
    for key, intervals in holds.items():
        held[key[1]][key] = intervals

    def piece(group: list[sqlite3.Row]) -> Piece:
        visible = {run["id"]: _visible_items(scope, run["session_id"] in cardless) for run in group}
        actors = {run["id"]: _claim_actors(run, parents) for run in group}
        named = {actor for run in actors.values() for actor in run}
        return Piece(
            tuple(dict(run) for run in group),
            window,
            detail,
            scope.items,
            visible,
            actors,
            {key: at for actor in named for key, at in held.get(actor, {}).items()},
        )

    most = max(_PIECE_ROWS, total // (workers.WORKERS.most * 4))
    if pool is not None and total >= POOL_ROWS:
        parts = workers.WORKERS.map(
            pool, reduce, [piece(group) for group in _cut(current, weights, most)]
        )
        if parts is not None:
            return parts
    return (reduce(conn, piece(group)) for group in _cut(current, weights, most))


def saved_tracks(conn: sqlite3.Connection, piece: Piece) -> Iterator[SavedTrack]:
    """The runs of one piece with their spans and calls, all read in the caller's snapshot.

    A batch of them at a time, so that the rows held at once stay bounded.
    """

    window, detail = piece.window, piece.detail
    for batch in batched(piece.runs, _BATCH, strict=False):
        visible = {run["id"]: piece.visible[run["id"]] for run in batch}
        wanted: Visibility = visible
        if piece.items is not None and detail != "timeline":
            wanted = dict.fromkeys(visible, piece.items)
        held = _call_holds(conn, window, wanted) if detail == "calls" else {}
        calls = _calls(conn, window, visible, held, detail)
        tracks = states(conn, window, wanted)
        for run in batch:
            key = run["id"]
            call_holds = held.get(key, {})
            call_rows = calls.get(key, [])
            spans = list(
                _track_spans(
                    tracks.get(key, []),
                    call_rows,
                    piece.actors[key],
                    piece.holds,
                    session_scope=piece.items is None,
                )
            )
            if piece.items is not None and detail == "calls":
                call_rows = [
                    row
                    for row in call_rows
                    if row["work_item_id"] in piece.items or row["ordinal"] in call_holds
                ]
            yield SavedTrack(run, spans, call_rows, wanted[key], call_holds)


def call_key(row: sqlite3.Row) -> str:
    if row["kind"] == HOOK:
        return f"hook:{row['ordinal']}"
    return row["call_id"] or str(row["ordinal"])


def _shown_calls(
    rows: Sequence[sqlite3.Row], window: Interval, points: Points, focus: str | None = None
) -> list[dict]:
    if len(rows) > points.exact:
        leaders: dict[int, sqlite3.Row] = {}
        for row in rows:
            index = points.index(millis(row["started_at"]))
            current = leaders.get(index)
            rank = (focus is not None and call_key(row) == focus, _call_length(row))
            if current is None or rank > (
                focus is not None and call_key(current) == focus,
                _call_length(current),
            ):
                leaders[index] = row
        rows = [leaders[index] for index in sorted(leaders)]
    return [
        {
            "id": call_key(row),
            "call_id": row["call_id"],
            "kind": row["kind"],
            "start": max(window.start, millis(row["started_at"])),
            "end": min(window.end, millis(row["ended_at"]))
            if row["ended_at"] is not None
            else None,
            "tool": row["tool"] or row["hook_event"],
            "command_class": row["command_class"],
            "program": row["program"],
            "matcher": row["hook_matcher"],
            "held": row["held_seconds"],
            "held_background": row["held_background_seconds"],
            "ran": row["ran_seconds"],
            "hook_before_ms": row["hook_before_ms"],
            "hook_after_ms": row["hook_after_ms"],
            "work_item_id": row["work_item_id"],
        }
        for row in rows
    ]


def _call_length(row: sqlite3.Row) -> tuple[float, float]:
    return (row["held_seconds"] + row["held_background_seconds"], row["ran_seconds"] or 0)


def state_totals(
    rows: Sequence[StateSpan], items: frozenset[str] | None = None
) -> dict[str, float]:
    totals: dict[str, float] = defaultdict(float)
    for row in rows:
        if items is None or row.item in items:
            totals[row.state] += row.seconds
    return dict(totals)


def add_totals(totals: dict[str, float], rows: dict[str, float]) -> None:
    for state, seconds in rows.items():
        totals[state] += seconds


def _ledger_work(
    conn: sqlite3.Connection,
    window: Interval,
    selected: Sequence[sqlite3.Row],
    scope: Scope,
    cardless: frozenset[str],
) -> tuple[float, float]:
    reading = {row["id"]: row["reading"] for row in selected}
    rows = conn.execute(
        "SELECT run_id, session_id, started_at, ended_at, seconds, work_item_id"
        " FROM usage_segments WHERE run_id IN (SELECT value FROM json_each(?))"
        " AND ended_at >= ? AND started_at < ?",
        (json.dumps(list(reading)), stamp(window.start), stamp(window.end)),
    )
    total = unread = 0
    for run_id, session, started, ended, seconds, item in rows:
        allowed = (
            scope.items if scope.items is not None else _visible_items(scope, session in cardless)
        )
        if allowed is not None and item not in allowed:
            continue
        spent = segment_work_milliseconds(
            started, ended, seconds, window.start * 1000, window.end * 1000
        )
        total += spent
        if reading[run_id] < READING:
            unread += spent
    return total / 1000, unread / 1000


def read(conn: sqlite3.Connection, request: TimelineQuery) -> dict:
    """The timeline and its exact clock totals, with display detail bounded by the width."""

    pool = workers.store_path(conn)
    with read_snapshot(conn):
        return _read(conn, request, pool)


@dataclass(frozen=True, slots=True)
class _Drawing:
    """What the answer draws of each run; the rest of the runs only count."""

    shown: frozenset[int]
    state_points: Points
    call_points: Points
    focused: int | None
    focused_call: str | None


@dataclass(frozen=True, slots=True)
class _Drawn:
    seconds: dict[str, float]
    busy: list[Interval]
    #: The track as the answer holds it, or None for a run past the most it draws.
    track: dict | None


def _draw(drawing: _Drawing, conn: sqlite3.Connection, piece: Piece) -> list[_Drawn]:
    drawn = []
    for saved in saved_tracks(conn, piece):
        run, spans, call_rows = saved.run, saved.spans, saved.calls
        run_id = run["id"]
        seconds = state_totals(spans, piece.items)
        busy = list(joined(span.interval for span in spans if span.state in BUSY))
        track = None
        if run_id in drawing.shown:
            calls = _shown_calls(
                call_rows,
                piece.window,
                drawing.call_points,
                drawing.focused_call if run_id == drawing.focused else None,
            )
            parent = run["parent_run_id"]
            track = {
                "id": str(run_id),
                "session_id": run["session_id"],
                "agent_id": run["agent_id"] or None,
                "client": run["client"],
                "parent_id": str(parent) if parent in drawing.shown else None,
                "segments": render_spans(spans, drawing.state_points),
                "calls": calls,
                "calls_outside_resolution": len(call_rows) - len(calls),
                "seconds_by_state": seconds,
            }
        drawn.append(_Drawn(seconds, busy, track))
    return drawn


#: What a run's work is gathered by before its stretches are joined: ten minutes, by the stored
#: moment's own first digits, well under the shortest fold.
_GATHERED = len("2026-01-01T00:0")


def _worked(
    conn: sqlite3.Connection, runs: frozenset[int], window: Interval
) -> tuple[list[Interval], float]:
    """Where the drawn runs left the window idle, and how many times over they cross the rest.

    A point is spent on every track that works in it, so the second number is what divides the
    points an answer may hold: fifty agents of half an hour each cross the day about as often as
    one conversation of a day, and take no more points.
    """

    rows = conn.execute(
        "SELECT run_id, MIN(started_at), MAX(ended_at) FROM usage_run_states"
        " WHERE run_id IN (SELECT value FROM json_each(?)) AND ended_at >= ? AND started_at < ?"
        " AND state IN (SELECT value FROM json_each(?))"
        " GROUP BY run_id, substr(started_at, 1, ?) ORDER BY 2",
        (
            json.dumps(sorted(runs)),
            stamp(window.start),
            stamp(window.end),
            json.dumps(sorted(BUSY)),
            _GATHERED,
        ),
    )
    by_run: dict[int, list[Interval]] = defaultdict(list)
    for run, started, ended in rows:
        fitted = Interval(millis(started), millis(ended)).inside(window)
        if fitted is not None:
            by_run[run].append(fitted)
    tracks = [list(joined(stretches)) for stretches in by_run.values()]
    folds = idle_folds(window, sorted(chain.from_iterable(tracks)))
    drawn = window.end - window.start - sum(fold.end - fold.start for fold in folds)
    worked = sum(part.end - part.start for part in chain.from_iterable(tracks))
    return folds, max(1.0, worked / max(1, drawn))


def _name_agents(conn: sqlite3.Connection, tracks: Sequence[dict]) -> None:
    """Each subagent's track with the name its launch gave it, None where none was recorded."""

    sessions = sorted({track["session_id"] for track in tracks if track["agent_id"]})
    named = {
        (session, agent): label
        for session, agent, label in conn.execute(
            "SELECT parent_session_id, agent_id, label FROM sessions"
            " WHERE parent_session_id IN (SELECT value FROM json_each(?)) AND agent_id != ''",
            (json.dumps(sessions),),
        )
    }
    for track in tracks:
        track["agent_label"] = named.get((track["session_id"], track["agent_id"])) or None


def _read(conn: sqlite3.Connection, request: TimelineQuery, pool: str | None) -> dict:
    scope, selected, cardless = selection(conn, request)
    agent_seconds, unread_seconds = _ledger_work(conn, request.window, selected, scope, cardless)
    current_runs = [row for row in selected if row["reading"] >= READING]
    strips = item_histories(conn, current_runs, request, scope)
    holds = track_holds(conn, strips, request.window)

    def focused(row: sqlite3.Row) -> bool:
        return (
            request.focused_agent is not None
            and row["session_id"] == request.references[0]
            and (row["agent_id"] or "") == request.focused_agent
        )

    shown_runs = sorted(current_runs, key=lambda row: not focused(row))
    shown_ids = frozenset(row["id"] for row in shown_runs[:MAX_TRACKS])
    folds, crossed = _worked(conn, shown_ids, request.window)

    def points(budget: int) -> Points:
        exact = min(request.width, budget // max(1, len(shown_ids)))
        return Points(
            request.window, min(request.width, max(1, int(budget / crossed))), folds, exact
        )

    drawing = _Drawing(
        shown_ids,
        state_points=points(STATE_POINTS),
        call_points=points(CALL_POINTS),
        focused=next((row["id"] for row in current_runs if focused(row)), None),
        focused_call=request.focused_call,
    )
    totals: dict[str, float] = defaultdict(float)
    rolled_up: dict[str, float] = defaultdict(float)
    busy: list[Interval] = []
    tracks = []
    parts = reduce_tracks(
        conn,
        current_runs,
        request.window,
        scope,
        cardless,
        holds,
        partial(_draw, drawing),
        pool=pool,
    )
    for drawn in chain.from_iterable(parts):
        add_totals(totals, drawn.seconds)
        busy.extend(drawn.busy)
        if drawn.track is None:
            add_totals(rolled_up, drawn.seconds)
        else:
            tracks.append(drawn.track)
    _name_agents(conn, tracks)
    unavailable: dict[str, int] = defaultdict(int)
    for row in selected:
        if row["reading"] < READING:
            unavailable[row["reread_refused"] or "waiting"] += 1
    item_strips = [
        row for row in strips if scope.items is not None and row["work_item_id"] in scope.items
    ]
    order = {identity: at for at, identity in enumerate(scope.roots)}
    item_strips.sort(key=lambda row: order.get(row["work_item_id"], len(order)))
    labels = conn.execute(
        "SELECT i.work_item_id, i.title, i.number, p.key FROM work_items i"
        " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
        " WHERE i.work_item_id IN (SELECT value FROM json_each(?))",
        (json.dumps([strip["work_item_id"] for strip in strips]),),
    )
    return {
        "scope": request.scope,
        "from": stamp(request.window.start),
        "to": stamp(request.window.end),
        "tracks": tracks,
        "coverage": {
            "current": len(current_runs),
            "total": len(selected),
            "unavailable": dict(unavailable),
        },
        "item_strips": item_strips,
        "items": {
            str(identity): {
                "reference": model.human_id(key, number),
                "title": title,
                "own": scope.items is None or identity in scope.items,
            }
            for identity, title, number, key in labels
        },
        "client_limits": (
            {"codex": ["hook_durations", "permission_waits", "background_work"]}
            if any(row["client"] == "codex" for row in selected)
            else {}
        ),
        "seconds_by_state": dict(totals),
        "agent_seconds": agent_seconds,
        "timeline_agent_seconds": sum(
            seconds for state, seconds in totals.items() if state in WORK
        ),
        "unread_agent_seconds": unread_seconds,
        "more_tracks": {
            "count": len(current_runs) - len(tracks),
            "seconds_by_state": dict(rolled_up),
        },
        "idle_folds": [fold._asdict() for fold in idle_folds(request.window, busy)]
        if tracks
        else [],
    }
