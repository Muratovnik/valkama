"""Whether anybody works on each task at work, since when nobody has, and what it waits for.

A claim says who answers for a task (`leases`), and one session may answer for thirty. This
says which of them are being worked on, by one rule for the board, the card, the list and
the sweep. It is read from what the store holds, every time it is asked for, and never
written: a task does not change because its work paused.

A task is `working` while `live_work` sees somebody on it, and for `RECENT` after the last
sign of work while a session that holds it is live. The signs, each since that session took
the task:

- a confirmed write to it by the session or a subagent of it. Taking the task or a step of
  it is no sign: a coordinator takes thirty and starts one;
- a commit attached to it;
- the end of the life of a subagent that stood on it, by `ladder`'s order;
- the end of the session's own turn, where its conversation stood on the task. Not where the
  session only took it and launched subagents since: it hands the work out.

Otherwise `waits` says why nobody works on it, the first that holds:

| `waits` | What the task waits for |
|---|---|
| `question` | the owner's answer to a question on it |
| `blocked` | the open tasks linked to block it, which the record names in `waits_for` |
| `watch` | what a watch waits for that a session which holds it set (`work_waits`) |
| `unmerged` | its commits that the main branch lacks, `commits` of them, to be merged |
| `merged` | to be closed: the main branch has its code |
| `not_started` | its holder, which took it and did nothing on it yet |
| `idle` | nobody has worked on it since `last_work_at` |

What Git says of the commits is what the listener last heard (`landings`). A commit it has
not asked about, or could never compare, is unknown: it is no reason, and with one no task
is `merged` or goes back. One that changes nothing itself counts for nothing.

A hold no session proved, a person's from the browser and a launch's among them, is not
judged: nothing would show its work, so its task reads `working`, with no times.

`to_requeue` names what the sweep gives back: a task with one of the last three reasons and
no work for `REQUEUE_AFTER` of the time this machine was seen running (`liveness`): a
computer that was off gave nobody a chance to work, and with no such record nothing goes
back. The day runs from the last sign of work, and starts again when a wait ends: a question
settled or lapsed, a blocker closed, a watch on it ended, the commits first seen merged, the
task moved, another one merged into it. What is not known to have begun has not run out.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import timedelta

from .. import utc_time
from ..projects import project_registry
from ..store_identity.metadata import database_file, read_store_metadata
from ..telemetry import liveness
from . import (
    agents,
    calls,
    item_tree,
    ladder,
    landings,
    leases,
    live_sessions,
    live_work,
    model,
    participation,
    questions,
    request_model,
    standing,
    states,
    work_waits,
)

#: How long after the last sign of work a task still reads as worked on. A running turn may
#: write nothing for a quarter of an hour (`live_work.TURN_SILENT`).
RECENT = timedelta(minutes=30)
#: How long a task that waits for nothing stays held with no work on it. Of 532 recorded
#: pauses after which work went on, two were longer. Counted in time the machine ran.
REQUEUE_AFTER = timedelta(hours=24)

QUESTION = "question"
BLOCKED = "blocked"
WATCH = "watch"
UNMERGED = "unmerged"
MERGED = "merged"
NOT_STARTED = "not_started"
IDLE = "idle"
#: The reasons nobody will end by themselves: the task goes back to the queue.
_LEFT = frozenset({MERGED, NOT_STARTED, IDLE})

_SECOND = 19
_TAKING = f"{work_waits.TAKING}, {work_waits.TAKING_A_STEP}"

#: Since when each session holds each item, and the call that began it: its first taking
#: after the last release and after another session's claim, or, for a session that holds
#: only a step of an item another claimed, its last one; and when it last took it.
_TAKEN = (
    "WITH pair AS (SELECT json_extract(value, '$[0]') AS item, json_extract(value, '$[1]')"  # noqa: S608 - constant text
    " AS session FROM json_each(?1)),"
    " taken AS MATERIALIZED (SELECT p.item, p.session, h.id, h.action, h.created_at, h.call_id,"
    "  c.session_id AS by FROM pair p JOIN work_item_events h ON h.work_item_id = p.item"
    f"  AND h.action IN ({_TAKING}, 'released')"
    "  LEFT JOIN execution_events c ON c.id = h.call_id),"
    " bound AS (SELECT item, session, MAX(CASE WHEN action = 'released'"
    "  OR (action IN ('claimed', 'taken_over') AND by IS NOT session) THEN id ELSE 0 END) AS since"
    "  FROM taken GROUP BY item, session)"
    " SELECT t.item, t.session, t.created_at, t.call_id, t.id > b.since AS holding"
    " FROM taken t JOIN bound b ON b.item = t.item AND b.session = t.session"
    " WHERE t.by = t.session AND t.action != 'released' ORDER BY t.id"
)
#: The session's last write to each item since the call that took it, by anyone of it and
#: by its own conversation. A call that took the item or a step of it is no work on it.
_LAST_WRITE = (
    "SELECT e.received_at FROM execution_events e WHERE e.kind = 'planning_write'"  # noqa: S608 - constant text
    " AND e.work_item_id = p.item AND e.session_id = p.session AND e.id > p.since"
    f" AND e.identity_state = '{calls.CONFIRMED}'{{own}} AND NOT EXISTS (SELECT 1"
    " FROM work_item_events h WHERE h.work_item_id = p.item AND h.call_id = e.id"
    f" AND h.action IN ({_TAKING})) ORDER BY e.id DESC LIMIT 1"
)
_ITSELF = " AND COALESCE(e.agent_id, '') = ''"
_WRITTEN = (
    "WITH p AS (SELECT json_extract(value, '$[0]') AS item, json_extract(value, '$[1]')"  # noqa: S608 - constant text
    " AS session, json_extract(value, '$[2]') AS since FROM json_each(?1))"
    f" SELECT p.item, p.session, ({_LAST_WRITE.format(own='')}),"
    f" ({_LAST_WRITE.format(own=_ITSELF)}) FROM p"
)
_COMMITS = (
    "SELECT a.work_item_id, c.project_id, c.hash, c.subject, a.created_at"
    " FROM work_item_commits a JOIN commits c ON c.commit_id = a.commit_id"
    " WHERE a.work_item_id IN (SELECT value FROM json_each(?)) AND c.rewritten_to IS NULL"
    " ORDER BY a.work_item_id, c.commit_id"
)
#: The subagents of these sessions that may have lived since a moment.
_SUBAGENTS = (
    "SELECT a.parent_session_id AS session, a.agent_id, a.label, a.started_at, a.last_seen,"
    " a.ended_at, p.transcript_path, (SELECT u.packet_item FROM usage_runs u"
    "  WHERE u.session_id = a.parent_session_id AND u.agent_id = a.agent_id) AS packet_item"
    " FROM sessions a JOIN sessions p ON p.id = a.parent_session_id"
    " WHERE a.parent_session_id IN (SELECT value FROM json_each(?1)) AND a.agent_id != ''"
    " AND (a.ended_at IS NULL OR a.ended_at >= ?2)"
)
#: What a number can place a subagent on: an item at work, or one its session holds.
_NAMEABLE = (
    "SELECT w.work_item_id, p.key, w.number, s.category = 'active' AS at_work,"  # noqa: S608 - constant fragment
    f" COALESCE(c.session_id, '') AS session FROM {states.OPEN_ITEMS}"
    " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
    " LEFT JOIN execution_events c ON c.id = w.claim_call_id AND c.identity_state = ?"
    " WHERE s.category = 'active' OR w.claim_ref != ''"
)
#: When the last thing each task waited for ended, beside a question (`questions.last_ended`),
#: and when another item was last merged into it, whose steps came here with their claims and
#: with no event that says when each was taken.
_RESUMED = (
    "SELECT t.value, MAX("  # noqa: S608 - constant text
    " COALESCE((SELECT MAX(h.created_at) FROM work_item_events h WHERE h.work_item_id = t.value"
    "  AND h.action IN ('transitioned', 'request_answered', 'request_changed',"
    "  'request_declined', 'request_expired', 'unlinked',"
    "  'watch_fired', 'watch_expired', 'watch_cancelled')), ''),"
    f" COALESCE((SELECT MAX({standing.ENTERED_AT}) FROM work_item_links l"
    "  JOIN work_items i ON i.work_item_id = l.from_id"
    "  JOIN workflow_states s ON s.state_id = i.state_id"
    "  WHERE l.to_id = t.value AND l.kind = 'blocks' AND s.is_terminal = 1), '')) AS resumed,"
    " COALESCE((SELECT MAX(l.created_at) FROM work_item_links l"
    "  WHERE l.to_id = t.value AND l.kind = 'duplicates'), '') AS merged"
    " FROM json_each(?) t"
)


@dataclass
class _Held:
    """What one session holds of a task, and what it did there."""

    live: bool
    #: Whether its first taking since the last release or another's claim was read.
    began: bool = False
    #: When its hold began and when it last took it, and the call that began it.
    taken_at: str = ""
    retaken_at: str = ""
    call: int = 0
    #: The last sign of its work since; blank for none.
    worked_at: str = ""
    #: Whether its own conversation wrote there, beside taking it.
    wrote_itself: bool = False


@dataclass
class TaskWork:
    """What this module says of one task at work."""

    working: bool
    #: The last sign of work since it was taken; None for none, and for a hold not judged.
    last_work_at: str | None = None
    #: Since when the session that holds it does.
    taken_at: str | None = None
    waits: str | None = None
    #: How many of its commits the main branch lacks, where that is what it waits for.
    commits: int = 0
    #: Its claim and its claimed steps, by id, where they are judged.
    claim: leases.Lease | None = None
    steps: dict[str, leases.Lease] = field(default_factory=dict)
    #: The last moment that starts the day of `REQUEUE_AFTER` the reads above know of.
    since: str = ""
    #: Whether it is known what became of every commit of it (`landings.settled`).
    compared: bool = True
    #: Whether the history says when each hold of it was taken.
    begun: bool = True

    def record(self) -> dict[str, object]:
        """The `work` field of a task's record."""

        return {
            "working": self.working,
            "last_work_at": self.last_work_at,
            "taken_at": self.taken_at,
            "waits": self.waits,
            **({"commits": self.commits} if self.waits == UNMERGED else {}),
        }


def put(
    conn: sqlite3.Connection,
    items: Sequence[dict],
    *,
    settings: participation.Settings,
    placement: live_work.Placement | None = None,
) -> live_work.Placement:
    """Give the record of each task at work its `work`; what every session is doing, as read."""

    if placement is None:
        at_work = [item for item in items if _at_work(item)]
        placement = live_work.placed(conn, at_work, settings=settings)
    said = records(conn, items, settings=settings, placement=placement)
    for item in items:
        if item["work_item_id"] in said:
            item["work"] = said[item["work_item_id"]]
    return placement


def of(
    conn: sqlite3.Connection, identities: Iterable[str], *, settings: participation.Settings
) -> dict[str, dict[str, object]]:
    """The `work` of each task at work among these items, by item id, for a read that names
    items without holding their records: a chain, a link's other end, what a search found."""

    rows = conn.execute(
        "SELECT w.work_item_id, w.claim_ref, w.checklist, s.category FROM work_items w"
        " JOIN workflow_states s ON s.state_id = w.state_id"
        " WHERE s.category = 'active' AND w.work_item_id IN (SELECT value FROM json_each(?))",
        (json.dumps(sorted(set(identities))),),
    ).fetchall()
    if not rows:
        return {}
    waits = item_tree.blockers(conn, [str(row["work_item_id"]) for row in rows])
    items = [
        {
            "work_item_id": str(row["work_item_id"]),
            "claim_ref": str(row["claim_ref"]),
            "checklist": model.checklist(row["checklist"]),
            "state": {"category": str(row["category"])},
            "waits_for": waits.get(str(row["work_item_id"]), ()),
        }
        for row in rows
    ]
    placement = live_work.placed(conn, items, settings=settings)
    return records(conn, items, settings=settings, placement=placement)


def on_named(
    conn: sqlite3.Connection,
    named: Sequence[dict],
    *,
    settings: participation.Settings,
    by: str = "work_item_id",
) -> None:
    """Give each of these, a link or a found item that names a task at work under `by`, the
    task's `work`."""

    said = of(conn, [str(one[by]) for one in named], settings=settings)
    for one in named:
        if one[by] in said:
            one["work"] = said[str(one[by])]


def on_item(conn: sqlite3.Connection, record: dict, *, settings: participation.Settings) -> None:
    """Give one item's record its `work`, or, where nobody holds it, its `unmerged_work`: the
    commits whoever takes it would otherwise not hear of, and who held it last."""

    put(conn, [record], settings=settings)
    if record["open"] and not record["claim_ref"] and record["container_state"] is None:
        commits, total = unmerged(conn, str(record["work_item_id"]))
        if commits:
            left = last_holder(conn, str(record["work_item_id"]))
            record["unmerged_work"] = {
                "holder": None if left is None else left.holder,
                "commits": commits,
                "commits_total": total,
            }


def records(
    conn: sqlite3.Connection,
    items: Iterable[Mapping],
    *,
    settings: participation.Settings,
    placement: live_work.Placement,
) -> dict[str, dict[str, object]]:
    """The `work` of each task at work among these items, by item id."""

    at_work = [item for item in items if _at_work(item)]
    found = read(conn, at_work, settings=settings, placement=placement)
    return {identity: work.record() for identity, work in found.items()}


def _at_work(record: Mapping) -> bool:
    return record["state"] is not None and record["state"]["category"] == "active"


def read(
    conn: sqlite3.Connection,
    records: Iterable[Mapping],
    *,
    settings: participation.Settings,
    placement: live_work.Placement,
    asked: Collection[str] | None = None,
) -> dict[str, TaskWork]:
    """What is said of each of these tasks at work, by item id; see the module's rule.

    A record gives its `work_item_id` and `waits_for`. `placement` is `live_work.placed` over
    these items or more, and `asked` the items with an open question to the owner, for a
    caller that read them. A store an earlier build wrote that records no commits says nothing.
    """

    waits_for = {str(record["work_item_id"]): record["waits_for"] for record in records}
    if not waits_for or not _records_work(conn):
        return {}
    identities = json.dumps(list(waits_for))
    rows = conn.execute(
        "SELECT * FROM work_items WHERE work_item_id IN (SELECT value FROM json_each(?))",
        (identities,),
    ).fetchall()
    asked = leases.questions_standing(conn, rows) if asked is None else asked
    found: dict[str, TaskWork] = {}
    held: dict[str, dict[str, _Held]] = {}
    for row in rows:
        identity = str(row["work_item_id"])
        live = placement.live.get(identity, {}).get("state") == live_work.WORKING
        task, holders = _holds(conn, row, settings, identity in asked)
        found[identity] = task or TaskWork(working=True)
        found[identity].working = live or task is None
        held[identity] = holders if task is not None else {}
    commits = _commits(conn, identities)
    _signs(conn, held, commits, placement)
    now = leases.utc_now()
    recent = (now - RECENT).strftime(utc_time.PREFIX)
    answers = landings.known(conn) if commits else {}
    awaited = work_waits.awaited(conn, items=waits_for)
    for identity, task in found.items():
        holders = held[identity]
        if not holders and task.working:
            continue
        signs = [one for one in holders.values() if one.worked_at]
        task.last_work_at = _stamp(max((one.worked_at for one in signs), default=""))
        task.taken_at = _stamp(min((one.taken_at for one in holders.values()), default=""))
        task.since = max(
            (max(one.worked_at, one.retaken_at) for one in holders.values()), default=""
        )
        task.working = task.working or any(one.live and one.worked_at >= recent for one in signs)
        said = [answers.get(landings.key(commit)) for commit, _at in commits.get(identity, ())]
        task.compared = all(landings.settled(one) for one in said)
        task.begun = all(one.taken_at for one in holders.values())
        if not task.working:
            _say_wait(
                task,
                said,
                asked=identity in asked,
                blocked=bool(waits_for[identity]),
                watched=identity in awaited,
            )
    return found


def _say_wait(
    task: TaskWork,
    said: Sequence[landings.Landing | None],
    *,
    asked: bool,
    blocked: bool,
    watched: bool,
) -> None:
    """Why nobody works on the task, by the order of the module's table."""

    by_state = [None if one is None else one["state"] for one in said]
    missing = by_state.count(landings.MISSING)
    changing = {state for state in by_state if state != landings.NO_CHANGE}
    if asked:
        task.waits = QUESTION
    elif blocked:
        task.waits = BLOCKED
    elif watched:
        task.waits = WATCH
    elif missing:
        task.waits, task.commits = UNMERGED, missing
    elif changing == {landings.LANDED}:
        task.waits = MERGED
        # Whoever closes it has a day from when it could first be seen merged.
        seen = [str(one["seen"]) for one in said if one and one.get("seen")]
        task.since = max(task.since, *(at[:_SECOND] for at in seen), "")
    else:
        task.waits = IDLE if task.last_work_at else NOT_STARTED


def _records_work(conn: sqlite3.Connection) -> bool:
    return live_work.holds_everything(conn) and bool(
        conn.execute("SELECT COUNT(*) FROM pragma_table_info('work_item_commits')").fetchone()[0]
    )


def _stamp(moment: str) -> str | None:
    return f"{moment}Z" if moment else None


def _holds(
    conn: sqlite3.Connection, row: sqlite3.Row, settings: participation.Settings, asked: bool
) -> tuple[TaskWork | None, dict[str, _Held]]:
    """Who holds the task and each step of it, by session; None for a hold not judged."""

    task = TaskWork(working=False)
    holders: dict[str, _Held] = {}
    claim = leases.lease(conn, row, settings=settings, asked=asked)
    if claim is not None:
        # A launch's claim names a session its client did not prove.
        if claim.session_id is None or claim.source not in calls.CHANNEL_SOURCES:
            return None, {}
        task.claim = claim
    read: dict[str, leases.Lease] = {}
    for step in model.checklist(row["checklist"]):
        holder = str(step["claimed_by"] or "")
        if step["done"] or not holder:
            continue
        if holder not in read:
            read[holder] = leases.of_step(conn, row, holder, settings=settings, asked=asked)
        # Its holder's label names the session; the lease's source is any later call's.
        if read[holder].session_id is None:
            return None, {}
        task.steps[str(step["id"])] = read[holder]
    for lease in (claim, *task.steps.values()):
        if lease is not None and lease.session_id is not None:
            holders[lease.session_id] = _Held(lease.state == leases.LIVE)
    return task, holders


def _commits(
    conn: sqlite3.Connection, identities: str
) -> dict[str, list[tuple[landings.Commit, str]]]:
    """The commits attached to each item, each with when it was."""

    found: dict[str, list[tuple[landings.Commit, str]]] = {}
    for row in conn.execute(_COMMITS, (identities,)):
        commit = (row["project_id"], str(row["hash"]))
        found.setdefault(str(row["work_item_id"]), []).append((commit, str(row["created_at"])))
    return found


def _signs(
    conn: sqlite3.Connection,
    held: Mapping[str, dict[str, _Held]],
    commits: Mapping[str, list[tuple[landings.Commit, str]]],
    placement: live_work.Placement,
) -> None:
    """Put on each hold when it began and the last sign of work since."""

    pairs = [[item, session] for item, holders in held.items() for session in holders]
    if not pairs:
        return
    for row in conn.execute(_TAKEN, (json.dumps(pairs),)):
        one, at = held[row["item"]][row["session"]], str(row["created_at"])[:_SECOND]
        if not one.began:
            one.taken_at, one.call = at, int(row["call_id"] or 0)
            one.began = bool(row["holding"])
        one.retaken_at = at
    since = [[item, session, held[item][session].call] for item, session in pairs]
    for item, session, written, own in conn.execute(_WRITTEN, (json.dumps(since),)):
        one = held[item][session]
        one.worked_at, one.wrote_itself = str(written or "")[:_SECOND], own is not None
    for item, holders in held.items():
        for _commit, at in commits.get(item, ()):
            for one in holders.values():
                _worked(one, at[:_SECOND])
    launched = _subagents_left(conn, held, placement)
    for session, work in placement.sessions.items():
        there = held.get(work.stands or "", {}).get(session)
        # A session that took the task and launched subagents since hands its work out.
        if there is not None and (there.wrote_itself or launched.get(session, "") < there.taken_at):
            _worked(there, work.turn_left)


def _worked(one: _Held, at: str) -> None:
    if at >= one.taken_at:
        one.worked_at = max(one.worked_at, at)


def _subagents_left(
    conn: sqlite3.Connection,
    held: Mapping[str, dict[str, _Held]],
    placement: live_work.Placement,
) -> dict[str, str]:
    """Count the end of each subagent as a sign on the task it stood on; when each session
    last launched one."""

    holders = {session for sessions in held.values() for session in sessions}
    first = min(one.taken_at for sessions in held.values() for one in sessions.values())
    launched: dict[str, str] = {}
    left = []
    for row in conn.execute(_SUBAGENTS, (json.dumps(sorted(holders)), first)):
        session = str(row["session"])
        launched[session] = max(launched.get(session, ""), str(row["started_at"])[:_SECOND])
        work = placement.sessions.get(session)
        if work is None or calls.label_id(str(row["agent_id"])) not in work.running:
            left.append(row)
    if not left:
        return launched
    nameable = _Nameable(conn)
    for row in left:
        session, agent = str(row["session"]), calls.label_id(str(row["agent_id"]))
        work = placement.sessions.get(session)
        item = work.written.get(agent) if work is not None else None
        item = item or nameable.stood_on(session, agent, row["packet_item"], str(row["label"]))
        there = held.get(item or "", {}).get(session)
        if there is not None:
            _worked(there, _ended(row, session))
    return launched


def _ended(row: sqlite3.Row, session: str) -> str:
    """When a subagent that no longer runs was last seen alive."""

    if row["ended_at"]:
        return str(row["ended_at"])[:_SECOND]
    # One that fell leaves no end: its transcript says when it wrote last.
    written = agents.transcript_moment(
        str(row["transcript_path"] or ""), session, str(row["agent_id"])
    )
    return max(str(row["last_seen"])[:_SECOND], written)


class _Nameable:
    """Where the signs below a write place a subagent that ended, as `live_work` reads them."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        self.references: dict[str, str] = {}
        self.at_work: set[str] = set()
        #: By the session as a holder's label spells it, its subagents' steps with its own.
        self.held: dict[str, set[str]] = {}
        self.steps: dict[tuple[str, str], str] = {}
        for row in conn.execute(_NAMEABLE, (calls.CONFIRMED,)):
            item = str(row["work_item_id"])
            self.references[model.human_id(str(row["key"]), int(row["number"]))] = item
            if row["at_work"]:
                self.at_work.add(item)
            if row["session"]:
                self.held.setdefault(calls.label_id(str(row["session"])), set()).add(item)
        for holder, item in ladder.held_steps(conn).items():
            session, agent = calls.holder_ids(holder) or ("", None)
            self.held.setdefault(session, set()).add(item)
            if agent is not None:
                self.steps[(session, agent)] = item

    def stood_on(self, session: str, agent: str, packet: object, label: str) -> str | None:
        session = calls.label_id(session)
        held = self.held.get(session, set())
        named = [str(packet or ""), *map(self.references.get, ladder.named_references(label))]
        single = next(iter(held)) if len(held) == 1 else None
        return self.steps.get((session, agent)) or next(
            (item for item in named if item in self.at_work or item in held), single
        )


def unplaced(
    conn: sqlite3.Connection, placement: live_work.Placement, space_key: str | None
) -> int:
    """How many subagents work on no known task, in the sessions of a space or in all. A
    session is of the space its folder's project is bound to, as the live-work frame has it."""

    counts = {session: work.unplaced for session, work in placement.sessions.items()}
    counts = {session: count for session, count in counts.items() if count}
    if space_key is None or not counts:
        return sum(counts.values())
    listing = project_registry.read_registry()
    data_scope_id = str(read_store_metadata(conn)["data_scope_id"])
    found = 0
    for session, folder in live_sessions.folders(conn, counts).items():
        place = project_registry.place_of_folder(folder, listing, data_scope_id)
        if place is not None and place["space_key"] == space_key:
            found += counts[session]
    return found


def to_requeue(
    conn: sqlite3.Connection,
    records: Collection[Mapping],
    *,
    settings: participation.Settings,
    asked: Collection[str],
) -> dict[str, TaskWork]:
    """The tasks among these at work to give back to the queue, by item id, each with the
    holds to release; see the module's rule.

    None of a session one of whose subagents works on nothing known: it may be this task.
    None whose holder is no longer live, whose holds lapse by their own rule. None where
    something is not known: what became of a commit, when a hold or a wait began or ended, or
    that the machine ran for a day at all.
    """

    now = leases.utc_now()
    day = liveness.observed_since(
        database_file(conn), now.timestamp(), REQUEUE_AFTER.total_seconds()
    )
    if day is None:
        return {}
    due = utc_time.prefix(day)
    placement = live_work.placed(conn, records, settings=settings)
    unsure = {session for session, work in placement.sessions.items() if work.unplaced}
    every = read(conn, records, settings=settings, placement=placement, asked=asked)
    found = {
        identity: work
        for identity, work in every.items()
        if work.waits in _LEFT
        and work.compared
        and work.since < due
        and (holds := [one for one in (work.claim, *work.steps.values()) if one is not None])
        and all(
            one.state == leases.LIVE
            and one.session_id not in unsure
            # Of a session silent for a day `placed` says nothing, not even when its last
            # turn ended: it may have worked until it was last heard from.
            and (one.session_id in placement.sessions or str(one.last_seen or "")[:_SECOND] < due)
            for one in holds
        )
    }
    if not found:
        return {}
    answered = questions.last_ended(conn, list(found), request_model.stamp(now))
    for item, resumed, merged in conn.execute(_RESUMED, (json.dumps(list(found)),)).fetchall():
        ended = answered.get(item, "")
        latest = max(str(at)[:_SECOND] for at in (resumed, merged, ended or ""))
        if ended is None or latest >= due or not (found[item].begun or merged):
            del found[item]
    return {
        identity: replace(
            work,
            claim=_left(work.claim),
            steps={
                step: replace(one, reason=leases.CLAIM_IDLE) for step, one in work.steps.items()
            },
        )
        for identity, work in found.items()
    }


def _left(claim: leases.Lease | None) -> leases.Lease | None:
    return None if claim is None else replace(claim, reason=leases.CLAIM_IDLE)


def unmerged(
    conn: sqlite3.Connection, identity: str, *, most: int = 20
) -> tuple[list[dict[str, object]], int]:
    """The commits of an item the main branch lacks, as Git last said, and how many there are."""

    rows = conn.execute(_COMMITS, (json.dumps([identity]),)).fetchall()
    answers = landings.known(conn) if rows else {}
    found: list[dict[str, object]] = []
    for row in rows:
        answer = answers.get(landings.key((row["project_id"], str(row["hash"]))))
        if answer is not None and answer["state"] == landings.MISSING:
            found.append(
                {
                    "repository": row["project_id"],
                    "hash": str(row["hash"]),
                    "subject": str(row["subject"]),
                    "main": answer["main"],
                    "branches": answer["branches"],
                    "branches_total": answer["branches_total"],
                }
            )
    return found[-most:], len(found)


@dataclass(frozen=True)
class Left:
    """Who held an item nobody holds now, and how that ended."""

    holder: str
    #: Why the sweep released it, `released` for a release its holder or a person made, and
    #: `taken_over` for one `force` ends in this very write, which has no time yet.
    reason: str
    at: str | None


def last_holder(conn: sqlite3.Connection, identity: str) -> Left | None:
    """Who held the item before its last release; None where nobody did since a claim."""

    row = conn.execute(
        "SELECT action, detail, created_at FROM work_item_events WHERE work_item_id = ?"
        " AND action IN ('claimed', 'taken_over', 'released') ORDER BY id DESC LIMIT 1",
        (identity,),
    ).fetchone()
    if row is None or row["action"] != "released" or not row["detail"]:
        return None
    expiry = leases.expiry_of(str(row["detail"]))
    reason, holder = expiry if expiry is not None else ("released", str(row["detail"]))
    return Left(holder, reason, str(row["created_at"]))
