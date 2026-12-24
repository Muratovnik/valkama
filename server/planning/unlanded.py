"""The closed work whose code has not reached its repository's main branch.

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

Every commit is asked of Git, which takes seconds the first time, so the read is one of
its own: the Volumes read never waits for it. The store is read first, and no transaction is
open while Git runs. What Git said is kept beside the store (`landed_known`), so only the
first read after an upgrade goes through the whole history, and the listener makes that one
itself (`housekeeping.start_landed`).
"""

from __future__ import annotations

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple

from .. import git_commits, landed, landed_known
from ..projects import project_registry
from ..store_identity import metadata
from . import commits, item_projects, model, read_model, standing

#: How long after its close an item joins the list.
AFTER = timedelta(days=1)
#: How long after its close an item counts as recent.
RECENT = timedelta(days=30)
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
) -> dict[str, Any]:
    """The items of a space, of a project in it or of the whole store: `total`, `recent`,
    `items` and `unchecked`.

    A space holds the items its board holds (`item_projects.space_read`). `total` counts
    every item with missing code, `recent` those of them closed in the last thirty days, and
    `items` holds the `limit` of them closed last, newest first, so the recent ones lead, each
    with its missing commits alone.
    """

    if not 0 <= limit <= MOST:
        raise model.PlanningError(f"limit must be between 0 and {MOST}")
    if project is not None and space is None:
        raise model.PlanningError(PROJECT_ALONE)
    listing = project_registry.read_registry()
    if listing["status"] != "available":
        raise commits.UnknownProjectsError(item_projects.REGISTRY_UNREADABLE)
    moment = datetime.now(UTC) if now is None else now
    scope = _scope(conn, space, project, listing)
    closed = _closed(conn, scope, moment)
    store = metadata.database_file(conn)
    answers = _asked(closed, listing, landed_known.path_for(store) if store else None)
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
    }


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
    does: it is asked of every registered repository, and the one that holds it answers.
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
    with ThreadPoolExecutor(_AT_ONCE) as readers:
        found_in = zip(asked, readers.map(compared, asked), strict=True)
        for project, found in found_in:
            own = hashes.get(project, set())
            if found is None:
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
