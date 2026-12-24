"""The closed work whose code has not reached its repository's main branch, and the open
work whose code has.

An item closes on its steps and its summary, and nothing at the close asks where its
commits are, so work accepted on a side branch reads as done while the main branch lacks
it. This read names such items afterwards: those completed more than a day ago, since
most branches are merged within a day of the close, with at least one attached commit
the main branch has neither by hash, nor by content, nor in a rewritten version (`landed`).
A cancelled item is never among them. An item leaves the list by itself once its code is
there.

Work closed long ago piles up, and a number that only grows stops being read, so the answer
counts apart the items closed in the last thirty days (`recent`). The older ones stay in it.

What cannot be compared is not called missing. A commit whose object is gone from the
repository, one with no repository on this machine, one of a repository that names no
main branch, and a merge attached alone say nothing either way: an item left out for one
of them is counted by the reason instead (`unchecked`).

The other way round, work lies in the main branch while its item stands open and everybody
takes it for work to do (`still_open`). Code on the main branch does not finish an item by
itself: most open ones with such code still have steps to do. So one is named only when
nothing else says what it waits for: a task in triage, ready or at work with every attached
commit there and no step left undone, which waits for no other item and no answer of the
owner, and which nobody has touched for three days. The read closes nothing.

Every commit is asked of Git, which takes seconds the first time, so the read is one of
its own: the Volumes read never waits for it. The store is read first, and no transaction is
open while Git runs. What Git said is kept beside the store (`landed_known`), so only the
first read after an upgrade goes through the whole history, and the listener makes that one
itself (`housekeeping.start_landed`). In the same pass it asks about the commits of every open
task and keeps the answers (`ahead`, `landings`), for the reads that say what a task waits for.
"""

from __future__ import annotations

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple

from .. import git_commits, landed, landed_known, utc
from ..projects import project_registry
from ..store_identity import metadata
from . import commits, item_projects, item_tree, landings, model, read_model, standing

#: How long after its close an item joins the list.
AFTER = timedelta(days=1)
#: How long after its close an item counts as recent.
RECENT = timedelta(days=30)
#: How long nobody has touched an open item whose code is on the main branch before it is named:
#: as long as a silent session keeps its claim.
QUIET = timedelta(days=3)
#: The states an open item may be forgotten in. In the others it waits for something named: a
#: day, a cause, the owner's review.
_FORGETTABLE = ("triage", "ready", "active")
#: How many repositories are asked at once: most of the time goes to starting Git.
_AT_ONCE = 8
#: How many items one read lists at most, and unasked.
MOST = 500
LIMIT = 100
#: How many branches one commit names: work merged into many lies on every one of them.
MOST_BRANCHES = 5

#: Why a commit could not be compared, in the order the answer names the reasons.
GONE = "gone"
NO_REPOSITORY = "no_repository"
NO_MAIN_BRANCH = "no_main_branch"
UNREADABLE = "unreadable"
NO_CHANGE = "no_change"
REASONS = (GONE, NO_REPOSITORY, NO_MAIN_BRANCH, UNREADABLE, NO_CHANGE)

PROJECT_ALONE = "a project is read inside its space: name the space too"


class _Answer(NamedTuple):
    """What is known of one recorded commit."""

    #: The project whose repository answered.
    project: str
    #: Why it could not be compared, or None where it was.
    reason: str | None
    main: str = ""
    #: The branches that hold a commit the main branch lacks; None for one that landed.
    branches: tuple[str, ...] | None = None


def read(
    conn: sqlite3.Connection,
    *,
    space: str | None = None,
    project: str | None = None,
    limit: int = LIMIT,
    now: datetime | None = None,
    keep_open: bool = False,
) -> dict[str, Any]:
    """The items of a space, of a project in it or of the whole store: `total`, `recent`,
    `items`, `unchecked` and `still_open`.

    A space holds the items its board holds (`item_projects.space_read`). `total` counts
    every item with missing code, `recent` those of them closed in the last thirty days, and
    `items` holds the `limit` of them closed last, newest first, so the recent ones lead, each
    with its missing commits alone. `still_open` counts and lists the open ones whose code is
    all there, the longest untouched first. `keep_open` also asks about the commits of every
    open task of the store and keeps what Git said of them (`landings`).
    """

    if not 0 <= limit <= MOST:
        raise model.PlanningError(f"limit must be between 0 and {MOST}")
    if project is not None and space is None:
        raise model.PlanningError(PROJECT_ALONE)
    listing = project_registry.read_registry()
    if not project_registry.known(listing):
        raise commits.UnknownProjectsError(item_projects.REGISTRY_UNREADABLE)
    moment = datetime.now(UTC) if now is None else now
    scope = _scope(conn, space, project, listing)
    closed = _closed(conn, scope, moment)
    opened = _untouched(conn, scope, moment)
    under_way = _of_open(conn) if keep_open else []
    store = metadata.database_file(conn)
    answers = _asked(
        [*closed, *opened, *under_way], listing, landed_known.path_for(store) if store else None
    )
    if keep_open:
        said = (((row["project_id"], str(row["hash"])), _answer(answers, row)) for row in under_way)
        landings.keep(
            conn,
            ((commit, kept) for commit, one in said if (kept := _landing(one)) is not None),
            utc.seconds(moment),
        )
    names = {str(entry["project_id"]): str(entry["display_name"]) for entry in listing["projects"]}
    items: dict[str, dict[str, Any]] = {}
    reasons: dict[str, set[str]] = {}
    compared = set()
    recent = set()
    for row in closed:
        identity = str(row["work_item_id"])
        answer = _answer(answers, row)
        if answer.reason is not None:
            reasons.setdefault(identity, set()).add(answer.reason)
            continue
        compared.add(identity)
        if answer.branches is None:
            continue
        if row["recent"]:
            recent.add(identity)
        item = items.setdefault(
            identity, {**_named(row), "closed_at": str(row["closed_at"]), "commits": []}
        )
        item["commits"].append(
            {
                **_commit(answer, row, names),
                "main": answer.main,
                "branches": list(answer.branches[:MOST_BRANCHES]),
                "branches_total": len(answer.branches),
            }
        )
    # A merge brings no change of its own, so beside a commit that was compared it says nothing.
    for identity in compared:
        reasons.get(identity, set()).discard(NO_CHANGE)
    left_out = [found for identity, found in reasons.items() if identity not in items]
    counts = {reason: sum(reason in found for found in left_out) for reason in REASONS}
    return {
        "total": len(items),
        "recent": len(recent),
        "unchecked": [{"reason": name, "items": count} for name, count in counts.items() if count],
        "items": list(items.values())[:limit],
        "still_open": _still_open(conn, opened, answers, names, limit),
    }


def ahead(conn: sqlite3.Connection) -> None:
    """Ask Git everything a read of this store will need to know, and keep what it said."""

    read(conn, limit=0, keep_open=True)


def _landing(answer: _Answer) -> landings.Landing | None:
    """An answer as the reads of open work take it; None for one that could not be compared,
    which says nothing new of the commit."""

    if answer.reason == NO_CHANGE:
        return {"state": landings.NO_CHANGE}
    if answer.reason is not None:
        return None
    if answer.branches is None:
        return {"state": landings.LANDED}
    return {
        "state": landings.MISSING,
        "main": answer.main,
        "branches": list(answer.branches[:MOST_BRANCHES]),
        "branches_total": len(answer.branches),
    }


def _still_open(
    conn: sqlite3.Connection,
    rows: list[sqlite3.Row],
    answers: dict[tuple[str | None, str], _Answer],
    names: dict[str, str],
    limit: int,
) -> dict[str, Any]:
    """The untouched open items whose every commit is on the main branch and that wait for
    nothing else. One commit that could not be compared leaves its item out."""

    held: dict[str, list[tuple[_Answer, sqlite3.Row]]] = {}
    for row in rows:
        held.setdefault(str(row["work_item_id"]), []).append((_answer(answers, row), row))
    there = {}
    for identity, found in held.items():
        own = [(answer, row) for answer, row in found if answer.reason != NO_CHANGE]
        if own and all(one.reason is None and one.branches is None for one, _ in own):
            there[identity] = own
    if not there:
        return {"total": 0, "items": []}
    tree = item_tree.of_spaces(conn, {str(own[0][1]["space"]) for own in there.values()})
    items = [
        {
            **_named(own[0][1]),
            "touched_at": str(own[0][1]["touched_at"]),
            "commits": [
                {**_commit(answer, row, names), "main": answer.main} for answer, row in own
            ],
        }
        for identity, own in there.items()
        if not tree.waits_for(identity) and not tree.question(identity)
    ]
    items.sort(key=lambda item: item["touched_at"])
    return {"total": len(items), "items": items[:limit]}


def _named(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "reference": model.human_id(str(row["key"]), int(row["number"])),
        "title": str(row["title"]),
    }


def _commit(answer: _Answer, row: sqlite3.Row, names: dict[str, str]) -> dict[str, Any]:
    return {
        "repository": answer.project,
        "display_name": names.get(answer.project),
        "hash": str(row["hash"]),
        "subject": str(row["subject"]),
    }


def _answer(answers: dict[tuple[str | None, str], _Answer], row: sqlite3.Row) -> _Answer:
    project = row["project_id"]
    found = answers.get((project, str(row["hash"])))
    if found is not None:
        return found
    # No answer is none of a repository's: its project has none here, or, for a commit that
    # names no project, no repository holds it.
    return _Answer("", GONE) if project is None else _Answer(str(project), NO_REPOSITORY)


class _Scope(NamedTuple):
    """The items a read is of, as conditions on `work_items i` and their parameters."""

    clauses: list[str]
    parameters: list[object]


def _scope(
    conn: sqlite3.Connection,
    space: str | None,
    project: str | None,
    listing: project_registry.RegistryResult,
) -> _Scope:
    held = None
    if space is not None:
        identity = read_model.space_identity(conn, space)
        held = conn.execute(
            "SELECT planning_space_id, key FROM planning_spaces WHERE planning_space_id = ?",
            (identity,),
        ).fetchone()
    return _Scope(*item_projects.space_read(conn, held, project, listing=listing))


#: Each commit an item holds now, with what names both.
_HELD = (
    " i.work_item_id, i.number, i.title, i.planning_space_id AS space, p.key, c.project_id,"
    " c.hash, c.subject, c.commit_id"
)
_FROM = (
    " FROM work_item_commits a"
    " JOIN commits c ON c.commit_id = a.commit_id"
    " JOIN work_items i ON i.work_item_id = a.work_item_id"
    " JOIN workflow_states s ON s.state_id = i.state_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
)


def _of_open(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """The commits of every open item."""

    return conn.execute(
        f"SELECT c.project_id, c.hash{_FROM} WHERE s.is_terminal = 0 AND c.rewritten_to IS NULL"
    ).fetchall()


def _untouched(conn: sqlite3.Connection, scope: _Scope, moment: datetime) -> list[sqlite3.Row]:
    """The commits of the scope's open tasks with no step left undone that nobody has touched
    for `QUIET`, each with when somebody last did (`standing.work_times`)."""

    where = " AND ".join(
        [
            "i.kind IN (SELECT value FROM json_each(?))",
            "s.category IN (SELECT value FROM json_each(?))",
            "c.rewritten_to IS NULL",
            "NOT EXISTS (SELECT 1 FROM json_each(i.checklist) j"
            " WHERE NOT coalesce(json_extract(j.value, '$.done'), 0))",
            *scope.clauses,
        ]
    )
    parameters = [
        json.dumps(sorted(model.TASK_KINDS)),
        json.dumps(_FORGETTABLE),
        *scope.parameters,
    ]
    found = [
        str(row[0])
        for row in conn.execute(
            f"SELECT DISTINCT i.work_item_id{_FROM} WHERE {where}",
            parameters,
        )
    ]
    touched = {
        identity: at
        for identity, (_, at) in standing.work_times(conn, found).items()
        if utc.as_utc(datetime.fromisoformat(at)) <= moment - QUIET
    }
    return conn.execute(
        f"SELECT{_HELD}, t.value AS touched_at{_FROM}"
        " JOIN json_each(?) t ON t.key = i.work_item_id"
        " WHERE c.rewritten_to IS NULL ORDER BY i.work_item_id, c.commit_id",
        (json.dumps(touched),),
    ).fetchall()


def _closed(conn: sqlite3.Connection, scope: _Scope, moment: datetime) -> list[sqlite3.Row]:
    """The commits of the scope's items completed long enough before a moment, the last closed
    first, each saying whether its item's close is `recent`."""

    where = " AND ".join(["s.category = 'completed'", "c.rewritten_to IS NULL", *scope.clauses])
    # Closed as every other read says it (`standing.ENTERED_AT`), and only of items with commits.
    return conn.execute(
        "SELECT *, julianday(closed_at) >= julianday(?) AS recent"  # noqa: S608 - fixed clauses
        f" FROM (SELECT{_HELD}, {standing.ENTERED_AT} AS closed_at{_FROM}"
        f" WHERE {where}) WHERE julianday(closed_at) <= julianday(?)"
        " ORDER BY julianday(closed_at) DESC, work_item_id, commit_id",
        ((moment - RECENT).isoformat(), *scope.parameters, (moment - AFTER).isoformat()),
    ).fetchall()


def _asked(
    rows: list[sqlite3.Row], listing: project_registry.RegistryResult, beside: str | None
) -> dict[tuple[str | None, str], _Answer]:
    """What a repository says of each commit, by its project and its hash, or why none does.

    A commit moved here from a store that kept no repository beside it names none. Its hash
    does: it is asked of every registered repository, and the one that holds it answers. While
    one of them cannot be read, a hash no other holds may be there.
    `beside` is the file the answers are kept in for the next process (`landed.compare`).
    """

    roots = {
        str(entry["project_id"]): str(entry["canonical_root"]) for entry in listing["projects"]
    }
    held = {project: root for project, root in roots.items() if _rooted(project, root)}
    hashes: dict[str | None, set[str]] = {}
    for row in rows:
        hashes.setdefault(row["project_id"], set()).add(str(row["hash"]))
    homeless = hashes.pop(None, set())
    asked = list(held) if homeless else [one for one in held if one in hashes]

    def compared(project: str) -> landed.Landing | None:
        try:
            return landed.compare(held[project], hashes.get(project, set()) | homeless, beside)
        except git_commits.GitReadError:
            return None

    answers: dict[tuple[str | None, str], _Answer] = {}
    unread = False
    with ThreadPoolExecutor(_AT_ONCE) as readers:
        found_in = zip(asked, readers.map(compared, asked), strict=True)
        for project, found in found_in:
            own = hashes.get(project, set())
            if found is None:
                unread = True
                answers.update(
                    ((project, recorded), _Answer(project, UNREADABLE)) for recorded in own
                )
                continue
            answers.update(
                ((project, recorded), _said(project, found, recorded)) for recorded in own
            )
            answers.update(
                ((None, recorded), _said(project, found, recorded))
                for recorded in homeless - found.gone
            )
    if unread:
        for recorded in homeless:
            answers.setdefault((None, recorded), _Answer("", UNREADABLE))
    return answers


def _rooted(project: str, root: str) -> bool:
    return commits.rooted({"project_id": project, "root": root})


def _said(project: str, landing: landed.Landing, recorded: str) -> _Answer:
    if recorded in landing.gone:
        return _Answer(project, GONE)
    if landing.main is None:
        return _Answer(project, NO_MAIN_BRANCH)
    if recorded in landing.unchanged:
        return _Answer(project, NO_CHANGE)
    branches = landing.missing.get(recorded)
    return _Answer(project, None, landing.main, branches)
