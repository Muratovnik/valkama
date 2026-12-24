"""The commits Valkama knows, taken from the records the Git hook leaves.

A commit is the pair of a registry project and a hash: one row of `commits`, with
the session, agent and client of the hook that reported it. The Git hook writes
no store; it leaves a record beside it (`hooks.commit_records`), and the client
hook of the session that made the commit takes it here, in a transaction of its
own, after the shell call the commit was made in.

`take` records the commits of each record, strictly by the time it was written,
across every session, and attaches each new one to the task its maker works on.
Taking a record twice
inserts nothing the second time: the pair is unique, and only a commit inserted
now is attached. A record that changes nothing is worked off, and whoever reads
it may delete its file, inside a transaction not yet committed as well: what
makes it worked off is either committed already or written in that same
transaction from a file nobody deletes before it commits.

A rewrite, an amend or a rebase, carries the links of each old commit Valkama
knows to its new one and marks the old one `rewritten_to` it (`_rewrite`); a
squash unites the links of its old commits.
A commit made on top of a replaced one returns that one to its cards, and so does
attaching it by hand while a branch or a tag still has it (`_returned`, `attach`):
a reset back runs no Git hook.
A pair applies only when its record
is newer than the last pair applied to either of its commits, so a record read
again never undoes a later one. A commit that a rewrite in the same
batch replaces is not decided on its own, so `commit && commit --amend` in one
shell call ends with one decision.

Who made it. A commit goes to work its maker holds, so the maker comes first. The
call of the hook that takes a record made it (`commit_records.MADE`), the record
names it (a subagent's left to its session, a Codex thread's), or nobody knows: a
leftover, a record no hook took within its window, and the records the sweep takes
after an hour (`sweep`). An unknown maker is the session's own conversation when the
session had no subagent that could have committed, and otherwise stays unknown.

Which task. The maker's own holds count, by the rule of `held`, never those of
another holder of the session:

- one task: the commit goes to it;
- several: to the one the earlier commits of its branch are on, when they are all on
  that one (`_branch_tasks`); else to the one whose named projects hold the commit's,
  a task naming none holding its space's default one. A project a task has from its
  commits alone chooses nothing: one commit placed there would draw every later one.
  With several such, or none, the commit goes nowhere and the answer names them, or
  every task held when none fits;
- none: to the task the maker closed last, into review or completed, within the
  period its own space sets (`recent_close_minutes` of the participation setting, 30
  by default), when its projects hold the commit's; otherwise nowhere. The setting
  is read once for the whole write (`participation.load`).

A branch whose earlier commits are all on tasks the maker never took is another
holder's (`_foreign`): a conversation that finishes its agent's work there holds its own
task and not that one, so the commit goes nowhere and the answer names both sides.

A question names `MOST_NAMED` tasks, the likeliest first (`_likeliest`), and counts the
rest. None is asked about a commit that holds nothing written for it (`derived`, from
`hooks.git_hook`): it goes to the task the rules above find, or silently nowhere.

A commit of an unknown maker is chosen a task by its branch alone, among everything
the session's holders hold. A subagent whose commit goes nowhere for want of a held
task hears nothing: the record is left to the conversation (`Taken.left`), whose next
hook names the commit once.

An attachment gives the task the commit's project with the source `commits`
(`item_projects.put_from_commit`) and one `commit_attached` event, both signed
`valkama`: Valkama attaches it, whoever made the commit, whose session and agent
the commit's row carries.

By hand. `attach` and `detach` are the `commits` group of a batch: whoever calls
attaches a commit to any item, a goal or stage too, signed `manual`. A hash
prefix is expanded by the project's own repository; a commit Valkama did not
know is recorded without a session. A goal or stage holds no projects, so a
commit gives one only to a task, and detaching the last commit of a project a
task holds by its commits takes that project away (the projects rule).

On no card. A session's commit that no item holds and no rewrite replaced waits
on the list `unattached` reads, by a project or by the projects the registry
binds to a space, until someone attaches it.

The net at a close. An agent's move into review or completed reads, before it
ends the claim, when the work began (`window_start`); once the write commits, the
MCP surface asks the card's repositories for the commits made since then
that no hook reported (`unreported`), and the answer names them. Nothing is
attached: a person's commit, or one of a client without a session, may be among
them, and the agent attaches the ones that belong with the `commits` group.
"""

from __future__ import annotations

import contextlib
import contextvars
import itertools
import json
import os
import re
import sqlite3
import subprocess
import time
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from .. import git_worktrees, utc_time
from ..hooks import commit_records, notify
from ..projects import project_registry
from ..sqlite_snapshot import immediate_write, read_snapshot, write_lock
from . import (
    calls,
    event_detail,
    held,
    item_projects,
    leases,
    lineage,
    model,
    participation,
    read_model,
    request_model,
)

#: The tool a client hook's own call is bound under (`calls.bind`): what it writes is
#: Valkama's, and the session and agent of the commit live on the commit's row.
HOOK_TOOL = "commit-hook"
#: Who an attachment the server makes is signed by, in its row and its event.
AUTHOR = calls.VALKAMA
#: The number of the participation setting that says how many minutes after the session
#: closed a task a commit holding nothing still goes to it, read by the task's space.
CLOSE_PERIOD = "recent_close_minutes"
#: The categories a close moves into: review, since entering it ends the claim, and
#: completed. Cancelled work takes no commit.
CLOSED_CATEGORIES = ("review", "completed")
#: How many commit lines one answer gives before the one that counts the rest.
MOST_LINES = 5
#: How many tasks one line names before it counts the rest.
MOST_NAMED = 5
#: The digits a line shows of a hash, and the characters of a subject.
SHORT_HASH = 9
SUBJECT_LIMIT = 72

#: The newest move of a session's confirmed call, or of one holder of it, into a state
#: of `CLOSED_CATEGORIES` on a task, within the period of the task's own space; and how
#: many whole minutes ago. The period is in minutes: `:periods` maps each space that
#: sets its own to it, and every other space reads `:period`, the common one. A move
#: logs the key of the state it reached, before `: ` and a note when there is one.
_RECENT = (
    "SELECT w.work_item_id, p.key, w.number,"  # noqa: S608 - fixed SQL fragments, values bound separately
    " CAST((julianday(:now) - julianday(e.created_at)) * 1440 AS INTEGER)"
    " FROM execution_events c"
    " JOIN work_item_events e ON e.work_item_id = c.work_item_id AND e.call_id = c.id"
    " JOIN work_items w ON w.work_item_id = e.work_item_id"
    " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
    " JOIN workflow_states st ON st.workflow_id = w.workflow_id AND st.key ="
    f" {event_detail.STATE_KEY_SQL}"
    " WHERE c.session_id = :session AND c.kind = :kind AND c.identity_state = :confirmed"
    " AND COALESCE(c.agent_id, '') = COALESCE(:agent, '') AND e.action = 'transitioned'"
    " AND st.category IN (SELECT value FROM json_each(:categories))"
    " AND w.kind IN (SELECT value FROM json_each(:kinds))"
    " AND julianday(e.created_at) >= julianday(:now) - coalesce("
    "(SELECT value FROM json_each(:periods) WHERE key = w.planning_space_id), :period) / 1440.0"
    " AND julianday(e.created_at) <= julianday(:now)"
    " ORDER BY e.id DESC LIMIT 1"
)
#: Whether a subagent of a session was at work at a moment, a minute either way for the
#: clocks of the processes that wrote both. One whose end was never reported counts.
_AGENT_AT_WORK = (
    "SELECT 1 FROM sessions WHERE parent_session_id = :session AND agent_id <> ''"
    " AND julianday(started_at) <= julianday(:at) + 1 / 1440.0"
    " AND (status = 'active' OR julianday(last_seen) >= julianday(:at) - 1 / 1440.0) LIMIT 1"
)
#: Whether a holder of a session took one of the items `:items`, or a step of one, by a
#: confirmed call: the agent `:agent`, or its conversation with null.
_TAKEN = (
    "SELECT 1 FROM work_item_events e JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.work_item_id IN (SELECT value FROM json_each(:items)) AND e.action IN"
    " ('claimed', 'taken_over', 'checklist_claimed', 'checklist_taken_over')"
    " AND c.session_id = :session AND COALESCE(c.agent_id, '') = COALESCE(:agent, '')"
    " AND c.identity_state = :proved LIMIT 1"
)
#: The subagents of a session that committed in a project, first those that did among
#: `:hashes`, then by the newest commit. A commit without one may be of an unknown maker.
_COMMITTERS = (
    "SELECT agent_id FROM commits WHERE project_id = :project AND session_id = :session"
    " AND agent_id IS NOT NULL GROUP BY agent_id ORDER BY MAX(hash IN (SELECT value FROM json_each(:hashes))) DESC,"
    " MAX(commit_id) DESC LIMIT :most"
)
#: The tasks the commits `:hashes` of a project are on now, each through its rewrites.
_TASKS_OF_COMMITS = (
    "WITH RECURSIVE live(id) AS (SELECT commit_id FROM commits"
    " WHERE project_id = :project AND hash IN (SELECT value FROM json_each(:hashes))"
    " UNION SELECT c.rewritten_to FROM commits c JOIN live ON c.commit_id = live.id"
    " WHERE c.rewritten_to IS NOT NULL)"
    " SELECT DISTINCT a.work_item_id FROM work_item_commits a JOIN live ON live.id = a.commit_id"
)
#: Branches many tasks' commits land on, which say nothing of the next one's task; so
#: does the branch `origin` has as its default.
_SHARED_BRANCHES = frozenset({"main", "master", "develop", "trunk"})
#: How much of a branch's log is read, from its end: some hundreds of commits.
_LOG_BYTES = 64 * 1024


@dataclass(frozen=True)
class Hook:
    """The client hook taking records: its client, its session and, inside a subagent,
    the agent; `now` is when it reported the commits."""

    client: str
    session_id: str
    agent_id: str | None
    now: str


@dataclass
class Taken:
    """What one `take` did: the lines that answer the agent, the files of the records that
    changed the store, those that changed nothing (worked off), and those of another
    session that changed it, left for that session's hook; and the records not taken,
    each with the subagent that leaves it to its session's conversation."""

    lines: list[str] = field(default_factory=list)
    applied: list[str] = field(default_factory=list)
    worked_off: list[str] = field(default_factory=list)
    kept: list[str] = field(default_factory=list)
    left: list[tuple[str, dict, str]] = field(default_factory=list)

    @property
    def done(self) -> list[str]:
        """Every file `take` is through with, to delete once the transaction commits."""

        return [*self.applied, *self.worked_off]

    @property
    def answer(self) -> str:
        """The lines for the agent, at most `MOST_LINES` and one that counts the rest."""

        shown = self.lines[:MOST_LINES]
        rest = len(self.lines) - len(shown)
        if rest:
            shown.append(f"And {rest} more commits: see the cards.")
        return "\n".join(shown)


@dataclass(frozen=True)
class _Commit:
    commit_id: int
    project_id: str
    hash: str
    subject: str
    derived: bool = False

    def named(self) -> str:
        subject = self.subject
        if len(subject) > SUBJECT_LIMIT:
            subject = subject[: SUBJECT_LIMIT - 1] + "…"
        return f'{self.project_id} {self.hash[:SHORT_HASH]} "{subject}"'


@dataclass(frozen=True)
class _Task:
    work_item_id: str
    reference: str
    key: tuple[str, int]


@dataclass(frozen=True)
class _Maker:
    """Who made a commit: a subagent of the session, its own conversation with None, or,
    not `known`, any of them."""

    agent: str | None
    known: bool = True


class _Decision:
    """The holds and the registry one `take` reads, each once, for every commit in it;
    `settings` is the write's one snapshot of the participation setting."""

    def __init__(
        self, conn: sqlite3.Connection, hook: Hook, settings: participation.Settings
    ) -> None:
        self.conn = conn
        self.hook = hook
        self.settings = settings
        self._holds: dict[_Maker, list[_Task]] = {}
        self._listing: project_registry.RegistryResult | None = None

    def holds(self, maker: _Maker) -> list[_Task]:
        """The tasks the maker holds; for an unknown one, those any holder of the session does."""

        if maker not in self._holds:
            session = self.hook.session_id
            rows = held.held_by_holder(self.conn, session, maker.agent, settings=self.settings)
            if not maker.known:
                rows = [*rows, *held.held_by_agents(self.conn, session, settings=self.settings)]
            tasks = [
                _Task(
                    str(row["work_item_id"]),
                    model.human_id(str(row["space_key"]), int(row["number"])),
                    (str(row["space_key"]), int(row["number"])),
                )
                for row in rows
                if str(row["kind"]) in model.TASK_KINDS
            ]
            self._holds[maker] = sorted(set(tasks), key=lambda task: task.key)
        return self._holds[maker]

    def fits(self, task: _Task, project_id: str, *, named: bool = False) -> bool:
        """Whether the task's projects hold this one: its space's default when it has none.

        `named` leaves out a project the task has from its commits alone.
        """

        if self._listing is None:
            self._listing = project_registry.read_registry()
        roots = item_projects.project_roots(self.conn, task.work_item_id, listing=self._listing)
        if not any(root["project_id"] == project_id for root in roots):
            return False
        return not (named and item_projects.from_commits(self.conn, task.work_item_id, project_id))

    def recent(self, maker: _Maker) -> tuple[_Task, int] | None:
        """The task this maker closed last within the period its own space sets, and how
        many minutes ago: a newer close past its space's period hides no older one within
        its own."""

        spaces = (space for space in self.settings.own_values if space is not None)
        found = self.conn.execute(
            _RECENT,
            {
                "now": self.hook.now,
                "session": self.hook.session_id,
                "kind": calls.KIND,
                "confirmed": calls.CONFIRMED,
                "agent": maker.agent,
                "categories": json.dumps(CLOSED_CATEGORIES),
                "kinds": json.dumps(sorted(model.TASK_KINDS)),
                "periods": json.dumps(
                    {space: self.settings.number(space, CLOSE_PERIOD) for space in spaces}
                ),
                "period": self.settings.number(None, CLOSE_PERIOD),
            },
        ).fetchone()
        if found is None:
            return None
        task = _Task(
            str(found[0]), model.human_id(str(found[1]), int(found[2])), (found[1], found[2])
        )
        return task, max(int(found[3]), 0)

    def closed(self, maker: _Maker, project_id: str) -> tuple[_Task, int] | None:
        """`recent`, when that task's projects hold this one."""

        found = self.recent(maker)
        return found if found is not None and self.fits(found[0], project_id) else None


def agent_of(client: str, session_id: str, record: dict) -> _Maker:
    """Who made the record's commits, as the record alone tells.

    A subagent that left the record to its session is named in it. Codex gives a
    subagent born of a thread its own thread id, which the shell's `CODEX_THREAD_ID`
    carries, while its hooks carry the parent's session: a record whose thread is not
    the session is that agent's. Claude Code tells a shell nothing of its agent.
    """

    if record.get("agent"):
        return _Maker(str(record["agent"]))
    codex = record.get("codex")
    if client == "codex" and isinstance(codex, dict):
        thread = codex.get("thread_id")
        if isinstance(thread, str) and thread:
            return _Maker(thread if thread != session_id else None)
    return _Maker(None, known=False)


def _agent_at_work(conn: sqlite3.Connection, session: str, record: dict) -> bool:
    """Whether a subagent of the session could have made the record's commits: one was at
    work then, by its lifecycle, or one holds a task now, where no start of it was reported."""

    found = conn.execute(_AGENT_AT_WORK, {"session": session, "at": record["occurred_at"]})
    if found.fetchone() is not None:
        return True
    return bool(held.held_by_agents(conn, session, settings=participation.load(conn)))


@dataclass(frozen=True)
class _Entry:
    """One record a reader takes: its file, the hook of the session it is decided for, and
    who made its commits."""

    path: str
    record: dict
    hook: Hook
    maker: _Maker


def _waiting_entry(
    conn: sqlite3.Connection, path: str, record: dict, owner: tuple[str, str], now: str
) -> _Entry:
    """A record no call vouches for, decided for the session its file is named for."""

    client, session = owner
    maker = agent_of(client, session, record)
    if not maker.known and not _agent_at_work(conn, session, record):
        maker = _Maker(None)
    return _Entry(path, record, Hook(client, session, None, now), maker)


def take(conn: sqlite3.Connection, records: Iterable[tuple[str, dict, str]], hook: Hook) -> Taken:
    """Take a client hook's records inside the caller's transaction; the lines that tell
    its agent where each commit went.

    Each record comes with its file and how it comes to this hook
    (`commit_records.taken`). One that is only maybe this call's waits when a subagent
    may have made it. A batch holding a rewrite first takes the records on disk of the
    commits it rewrote, any session's (`_earlier`): a commit decided before the
    record of the one it replaces would be decided by the wrong maker. Each of those
    is decided for its own session; one of another session says nothing to this agent,
    and its file is left for its own session's hook, which finds it worked off.
    """

    owner = (hook.client, hook.session_id)
    entries = []
    caller = hook.agent_id
    for path, record, how in records:
        entry = _waiting_entry(conn, path, record, owner, hook.now)
        if how == commit_records.MADE:
            maker = _Maker(hook.agent_id) if hook.agent_id else _Maker(entry.maker.agent)
            entry = replace(entry, maker=maker, hook=replace(hook, agent_id=maker.agent))
            caller = caller or maker.agent  # a Codex subagent's hook may not name it
        elif how == commit_records.MAYBE and not entry.maker.known:
            continue
        entries.append(entry)
    return _take(conn, entries, hook.session_id, caller)


def _take(
    conn: sqlite3.Connection,
    entries: list[_Entry],
    reader: str | None,
    caller: str | None = None,
) -> Taken:
    """Take records strictly by the time each was written, across every session.

    The lines and the files to delete are the reader's session's; a reader of
    no session (the sweep, the net) answers nobody and owns every file. A commit
    a rewrite in this same batch replaces, the old commit known by then, is
    recorded without a decision of its own: the rewrite gives it the old one's
    links when its turn comes, so an amend reported twice is decided once.

    `caller` is the subagent the answer goes to, None for the conversation. It hears of
    its own commits alone, and one it holds no task for it leaves to the conversation,
    with every later rewrite of that commit.
    """

    taken = Taken()
    settings = participation.load(conn)
    batch = sorted(
        [*entries, *_earlier(conn, entries)],
        key=lambda entry: (
            str(entry.record["occurred_at"]),
            _written(entry.path),
            entry.hook.session_id != reader,
        ),
    )
    decisions: dict[str, _Decision] = {}
    replacing: dict[tuple[str, str], list[str]] = {}
    for entry in batch:
        for pair in entry.record["rewritten"]:
            project_id = str(entry.record["project_id"])
            replacing.setdefault((project_id, pair["to"]), []).append(pair["from"])
    left: set[tuple[str, str]] = set()
    for entry in batch:
        hook, record = entry.hook, entry.record
        ours = reader is None or hook.session_id == reader
        heard = ours and (caller is None or entry.maker == _Maker(caller))
        lines = taken.lines if heard else []
        if record["rewrite"] is None:
            decision = decisions.setdefault(hook.session_id, _Decision(conn, hook, settings))
            if caller is not None and heard and _homeless(conn, decision, entry, replacing):
                left.update((str(record["project_id"]), made["hash"]) for made in record["commits"])
                taken.left.append((entry.path, record, caller))
                continue
            changed = _record(conn, decision, entry, replacing, lines)
        else:
            olds = {(str(record["project_id"]), pair["from"]) for pair in record["rewritten"]}
            if caller is not None and olds & left:
                left.update((str(record["project_id"]), pair["to"]) for pair in record["rewritten"])
                taken.left.append((entry.path, record, caller))
                continue
            changed = _rewrite(conn, record, hook, lines, _written(entry.path))
        if not changed:
            taken.worked_off.append(entry.path)
        elif ours:
            taken.applied.append(entry.path)
        else:
            taken.kept.append(entry.path)
    return taken


def _written(path: str) -> int:
    """The nanosecond a record's file name carries; 0 for a name that carries none."""

    named = commit_records.name_parts(os.path.basename(path))
    return named[1] if named is not None else 0


def _earlier(conn: sqlite3.Connection, entries: Sequence[_Entry]) -> list[_Entry]:
    """The records on disk of the commits a rewrite among `entries` replaced, any
    session's, that `entries` do not hold, through every rewrite before it.

    Only those: another record of the project may be a commit an agent's call has just
    made, which that call's own hook is about to take, with the agent it names.
    """

    wanted: set[tuple[str, str]] = set()
    latest = 0
    for entry in entries:
        project_id = str(entry.record["project_id"])
        wanted.update((project_id, pair["from"]) for pair in entry.record["rewritten"])
        if entry.record["rewrite"] is not None:
            latest = max(latest, _written(entry.path))
    if not wanted:
        return []
    held = {_same(entry.path) for entry in entries}
    now = entries[0].hook.now
    found = []
    for at, key, path in reversed(_files(conn)):
        if at >= latest or _same(path) in held:
            continue
        record = commit_records.read(path, notify.loads)
        owner = _owner(record, key) if record is not None else None
        if record is None or owner is None:
            continue
        project_id = str(record["project_id"])
        if any((project_id, commit["hash"]) in wanted for commit in record["commits"]):
            wanted.update((project_id, pair["from"]) for pair in record["rewritten"])
            found.append(_waiting_entry(conn, path, record, owner, now))
    return found


def _same(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def _record(
    conn: sqlite3.Connection,
    decision: _Decision,
    entry: _Entry,
    replacing: dict[tuple[str, str], list[str]],
    lines: list[str],
) -> bool:
    """Record the commits a commit or a merge reported and place each new one; whether any
    was new."""

    hook, record = entry.hook, entry.record
    project_id = str(record["project_id"])
    changed = False
    for commit in record["commits"]:
        who = (hook.session_id, entry.maker.agent, hook.client)
        made = _insert(conn, project_id, commit, who, hook.now)
        if made is None:
            continue
        made = replace(made, derived=commit.get("derived") is True)
        changed = True
        for parent in commit["parents"]:
            _returned(conn, project_id, parent, _written(entry.path))
        if _replaces_known(conn, project_id, made.hash, replacing):
            continue  # the rewrite that replaces a known commit with it brings its links
        line = _place(conn, decision, made, entry, len(commit["parents"]) > 1)
        if line is not None:
            lines.append(line)
    return changed


def _replaces_known(
    conn: sqlite3.Connection,
    project_id: str,
    commit_hash: str,
    replacing: dict[tuple[str, str], list[str]],
) -> bool:
    olds = replacing.get((project_id, commit_hash), [])
    return any(_known(conn, project_id, old) is not None for old in olds)


def _homeless(
    conn: sqlite3.Connection,
    decision: _Decision,
    entry: _Entry,
    replacing: dict[tuple[str, str], list[str]],
) -> bool:
    """Whether the record has a commit to decide and its maker has no task for it: it holds
    none, and closed none lately that the commit fits."""

    project_id = str(entry.record["project_id"])
    if decision.holds(entry.maker) or decision.closed(entry.maker, project_id) is not None:
        return False
    return any(
        _known(conn, project_id, commit["hash"]) is None
        and not _replaces_known(conn, project_id, commit["hash"], replacing)
        for commit in entry.record["commits"]
    )


def _returned(conn: sqlite3.Connection, project_id: str, commit_hash: str, recorded: int) -> None:
    """Show a replaced commit again once a commit made after its rewrite stands on it.

    `git reset` back to it runs no hook, so its mark would stay for good. The cards its
    replacement took come back to it; the replacement keeps them too, since it may live
    on another branch.
    """

    row = _known(conn, project_id, commit_hash)
    if (
        row is None
        or row["rewritten_to"] is None
        or int(row["rewrite_recorded_ns"] or 0) >= recorded
    ):
        return
    commit = _Commit(int(row["commit_id"]), project_id, commit_hash, "")
    cards = conn.execute(
        "SELECT work_item_id FROM work_item_commits WHERE commit_id = ?", (row["rewritten_to"],)
    ).fetchall()
    conn.execute("UPDATE commits SET rewritten_to = NULL WHERE commit_id = ?", (row["commit_id"],))
    for card in cards:
        _attach(conn, commit, str(card[0]))


def _insert(
    conn: sqlite3.Connection,
    project_id: str,
    commit: dict,
    who: tuple[str | None, str | None, str | None],
    now: str,
) -> _Commit | None:
    """The commit's row, inserted now; None when the pair is recorded already."""

    session_id, agent_id, client = who
    cursor = conn.execute(
        "INSERT OR IGNORE INTO commits(project_id, hash, subject, committed_at,"
        " session_id, agent_id, client, reported_at) VALUES (?,?,?,?,?,?,?,?)",
        (
            project_id,
            commit["hash"],
            commit["subject"],
            commit["committed_at"],
            session_id,
            agent_id,
            client,
            now,
        ),
    )
    if cursor.rowcount <= 0 or cursor.lastrowid is None:
        return None
    return _Commit(cursor.lastrowid, project_id, str(commit["hash"]), str(commit["subject"]))


def _known(conn: sqlite3.Connection, project_id: str, commit_hash: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT commit_id, session_id, agent_id, client, rewritten_to, rewrite_recorded_ns"
        " FROM commits"
        " WHERE COALESCE(project_id, '') = ? AND hash = ?",
        (project_id, commit_hash),
    ).fetchone()


def _rewrite(
    conn: sqlite3.Connection, record: dict, hook: Hook, lines: list[str], recorded: int
) -> bool:
    """Carry each known old commit's links to its new one; whether anything changed.

    `recorded` is when the record was written, the nanosecond its file name carries.
    A pair applies only when that is later than `rewrite_recorded_ns` of both its
    commits, as they stood before this record (a squash's pairs share one new
    commit), and applying it sets that time on both. An older record is one read
    again: the sweep keeps a record it applied until its next pass, and a hook
    leaves another session's record to that session. Applied over a later pair it
    would undo it: a rewrite back, c -> c' and then c' -> c, read again, would hide
    c and return it on every pass. Such a pair changes nothing.

    The new commit gets a row with the old one's session and agent unless it has
    one, the old one's attachments move to it (several old ones of a squash unite
    there), and the old one is marked `rewritten_to` it, once: a mark already set
    stays, so taking the record again changes nothing. Each card whose attachment
    moved or united gets one `commit_rewritten` event, signed `valkama`, with
    `<project_id> <old> -> <new>`: a card's commits do not change without a trace
    in its history. The new commit is always
    live: a mark it carries goes, so a rewrite back, which makes an earlier commit
    again, returns that commit to its cards and hides the one it replaced. A pair
    of one hash changes nothing. A card's projects stay as they are, the
    repository being the same. An old commit Valkama does not know gives nothing:
    after an amend its new commit is the session's own and its `post-commit`
    decides it, and a rebase of commits nobody reported is no new work.
    """

    project_id = str(record["project_id"])
    details = {str(commit["hash"]): commit for commit in record["commits"]}
    changed = False
    stamped: set[int] = set()
    for pair in record["rewritten"]:
        if pair["from"] == pair["to"]:
            continue
        old = _known(conn, project_id, pair["from"])
        if old is None or pair["to"] not in details:
            continue
        new = _known(conn, project_id, pair["to"])
        if not all(_older(row, recorded, stamped) for row in (old, new) if row is not None):
            continue
        if new is None:
            who = (old["session_id"], old["agent_id"], old["client"])
            made = _insert(conn, project_id, details[pair["to"]], who, hook.now)
            new_id = made.commit_id if made is not None else None
            changed = True
        else:
            new_id = int(new["commit_id"])
        if new_id is None or new_id == int(old["commit_id"]):
            continue
        conn.execute(
            "UPDATE commits SET rewrite_recorded_ns = ? WHERE commit_id IN (?, ?)",
            (recorded, old["commit_id"], new_id),
        )
        stamped.update((int(old["commit_id"]), new_id))
        cards = [
            str(row[0])
            for row in conn.execute(
                "SELECT work_item_id FROM work_item_commits WHERE commit_id = ?",
                (old["commit_id"],),
            )
        ]
        moved = conn.execute(
            "UPDATE OR IGNORE work_item_commits SET commit_id = ? WHERE commit_id = ?",
            (new_id, old["commit_id"]),
        ).rowcount
        moved += conn.execute(
            "DELETE FROM work_item_commits WHERE commit_id = ?", (old["commit_id"],)
        ).rowcount
        rewrite = {"repository": project_id, "hash": pair["from"], "to": pair["to"]}
        for card in cards:
            _commit_event(
                conn, card, "commit_rewritten", rewrite, AUTHOR, calls.call_id(conn, card)
            )
        if old["rewritten_to"] is None:
            conn.execute(
                "UPDATE commits SET rewritten_to = ? WHERE commit_id = ?",
                (new_id, old["commit_id"]),
            )
            changed = True
        if new is not None and new["rewritten_to"] is not None:
            conn.execute("UPDATE commits SET rewritten_to = NULL WHERE commit_id = ?", (new_id,))
            changed = True
        if moved > 0:
            changed = True
            lines.append(
                f"Valkama moved the links of {project_id} {pair['from'][:SHORT_HASH]}"
                f" to the rewritten commit {pair['to'][:SHORT_HASH]}."
            )
    return changed


def _older(row: sqlite3.Row, recorded: int, stamped: set[int]) -> bool:
    """Whether a commit's last applied rewrite was recorded before `recorded`: never, earlier,
    or by the record being applied now (`stamped`)."""

    last = row["rewrite_recorded_ns"]
    return last is None or int(last) < recorded or int(row["commit_id"]) in stamped


def _place(
    conn: sqlite3.Connection, decision: _Decision, commit: _Commit, entry: _Entry, merge: bool
) -> str | None:
    """Attach one new commit where its maker's work is, and the line that says so; None for
    a commit left on no card that nobody is asked about."""

    maker = entry.maker
    whose = f"commit {commit.named()}"
    if maker == _Maker(entry.hook.agent_id):
        whose = f"your {whose}"
    elif maker.known:
        whose += f" by your agent {maker.agent}"
    else:
        whose += " of your session"
    elsewhere = (
        " If it belongs elsewhere, move it with the commits group of apply_work_item_changes."
    )
    tasks = decision.holds(maker)
    fitting = [task for task in tasks if decision.fits(task, commit.project_id, named=True)]
    # A merge brings another branch's work into this one: the commits before it say nothing.
    branch = _Branch() if merge else _branch_tasks(conn, entry.record)
    foreign = _foreign(conn, decision, maker, branch)
    if maker.known and len(tasks) == 1 and not foreign:
        _attach(conn, commit, tasks[0].work_item_id)
        return f"Valkama attached {whose} to {tasks[0].reference}."
    followed = next((task for task in tasks if branch.tasks == {task.work_item_id}), None)
    if followed is not None:
        _attach(conn, commit, followed.work_item_id)
        return (
            f"Valkama attached {whose} to {followed.reference}, as the earlier commits of"
            f" branch {entry.record['branch']}.{elsewhere}"
        )
    if maker.known and len(fitting) == 1 and not foreign:
        _attach(conn, commit, fitting[0].work_item_id)
        return f"Valkama attached {whose} to {fitting[0].reference}."
    closed = decision.closed(maker, commit.project_id) if maker.known and not tasks else None
    if closed is not None and not foreign:
        task, minutes = closed
        _attach(conn, commit, task.work_item_id)
        return (
            f"Valkama attached {whose} to {task.reference}, which"
            f" {'you' if whose.startswith('your') else 'it'} closed {minutes} min ago.{elsewhere}"
        )
    if commit.derived:
        return None
    subject = whose[0].upper() + whose[1:]
    by_hand = (
        f' apply_work_item_changes {{"id": "<REF>", "commits": [{{"repository":'
        f' "{commit.project_id}", "hash": "{commit.hash[:SHORT_HASH]}"}}]}}.'
    )
    likeliest = _likeliest(conn, decision, commit.project_id, fitting or tasks, branch)
    named = _listed([task.reference for task in likeliest], most=MOST_NAMED) if tasks else ""
    if tasks and not foreign:
        holder = "you hold" if maker == _Maker(entry.hook.agent_id) else "your session holds"
        return f"{subject} fits {named}, which {holder}. Attach it to the right one:{by_hand}"
    if foreign and (tasks or closed is not None):
        theirs = _listed(_references(conn, branch.tasks), most=MOST_NAMED)
        own = maker == _Maker(entry.hook.agent_id)
        holding = f"{'you hold' if own else 'it holds'} {named}"
        if closed is not None:
            holding = f"{'you' if own else 'it'} closed {closed[0].reference}"
        return (
            f"{subject} is on branch {entry.record['branch']}, whose earlier commits are on"
            f" {theirs}, while {holding}. Attach it to the right one:{by_hand}"
        )
    if maker != _Maker(None):
        return (
            f"{subject} is on no card: {'it holds' if maker.known else 'your session holds'} no"
            " task. To attach it, use the commits group of apply_work_item_changes on its card."
        )
    return (
        f"{subject} is on no card: you hold no task it fits. Claim the task"
        " before the work; to attach this commit, use the commits group of"
        " apply_work_item_changes on its card."
    )


@dataclass(frozen=True)
class _Branch:
    """The commits made on a branch before this one, and the tasks they are on now."""

    commits: tuple[str, ...] = ()
    tasks: frozenset[str] = frozenset()


def _branch_tasks(conn: sqlite3.Connection, record: dict) -> _Branch:
    """What the record's branch had before; nothing without a branch of its own."""

    branch = record.get("branch")
    made = _made_on(str(record["root"]), branch) if isinstance(branch, str) else []
    if not made:
        return _Branch()
    found = conn.execute(
        _TASKS_OF_COMMITS, {"project": str(record["project_id"]), "hashes": json.dumps(made)}
    ).fetchall()
    return _Branch(tuple(made), frozenset(str(row[0]) for row in found))


def _foreign(conn: sqlite3.Connection, decision: _Decision, maker: _Maker, branch: _Branch) -> bool:
    """Whether the branch is another holder's: its commits are on tasks, and this maker,
    known, took none of them. One that goes on from a task of its own to the next on the
    same branch is at home there."""

    if not maker.known or not branch.tasks:
        return False
    taken = conn.execute(
        _TAKEN,
        {
            "items": json.dumps(sorted(branch.tasks)),
            "session": decision.hook.session_id,
            "agent": maker.agent,
            "proved": calls.CONFIRMED,
        },
    )
    return taken.fetchone() is None


def _likeliest(
    conn: sqlite3.Connection,
    decision: _Decision,
    project_id: str,
    tasks: Sequence[_Task],
    branch: _Branch,
) -> list[_Task]:
    """The tasks a question names, in the order they are named: those the branch's commits
    are on, then those of the subagents that committed on the branch or last in the project."""

    if len(tasks) <= MOST_NAMED:
        return list(tasks)
    first = [task for task in tasks if task.work_item_id in branch.tasks]
    committers = conn.execute(
        _COMMITTERS,
        {
            "project": project_id,
            "session": decision.hook.session_id,
            "hashes": json.dumps(branch.commits),
            "most": MOST_NAMED,
        },
    ).fetchall()
    for row in committers:
        theirs = set(decision.holds(_Maker(str(row[0]))))
        first += [task for task in tasks if task in theirs]
    return list(dict.fromkeys([*first, *tasks]))


def _references(conn: sqlite3.Connection, items: Iterable[str]) -> list[str]:
    """The references of these items, in the order of their numbers."""

    rows = conn.execute(
        "SELECT p.key, w.number FROM work_items w"
        " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
        " WHERE w.work_item_id IN (SELECT value FROM json_each(?)) ORDER BY p.key, w.number",
        (json.dumps(list(items)),),
    )
    return [model.human_id(str(key), int(number)) for key, number in rows]


def _made_on(root: str, branch: str) -> list[str]:
    """The commits made on a branch, from the end of its log; none for a branch the work of
    many tasks lands on, and none where Git keeps no log file for it.

    The file is read, not asked of Git: this runs under the store's write lock. The commit
    a branch was created at, and what a fast-forward, a reset or a pull brought, are not
    of the branch.
    """

    git = os.path.join(root, ".git")
    try:
        with open(os.path.join(git, "refs", "remotes", "origin", "HEAD"), encoding="utf-8") as head:
            default = head.read(4096).strip().rpartition("refs/remotes/origin/")[2]
    except OSError, UnicodeDecodeError:
        default = ""
    if branch in _SHARED_BRANCHES or branch == default:
        return []
    try:
        with open(os.path.join(git, "logs", "refs", "heads", *branch.split("/")), "rb") as log:
            log.seek(max(0, log.seek(0, os.SEEK_END) - _LOG_BYTES))
            lines = log.read(_LOG_BYTES).split(b"\n")
    except OSError:
        return []
    made = []
    for line in lines:
        moved, _, message = line.partition(b"\t")
        words = moved.split(b" ")
        if message.startswith((b"commit", b"cherry-pick", b"revert", b"rebase")) and len(words) > 2:
            made.append(words[1].decode("ascii", "replace"))
    return made


def _attach(conn: sqlite3.Connection, commit: _Commit, work_item_id: str) -> None:
    """The attachment, the task's project from it and its event, once per pair."""

    call = calls.call_id(conn, work_item_id)
    cursor = conn.execute(
        "INSERT OR IGNORE INTO work_item_commits(work_item_id, commit_id, attached_by, author,"
        " call_id) VALUES (?,?,'server',?,?)",
        (work_item_id, commit.commit_id, AUTHOR, call),
    )
    if cursor.rowcount <= 0:
        return
    item_projects.put_from_commit(conn, work_item_id, commit.project_id)
    pair = {"repository": commit.project_id, "hash": commit.hash}
    _commit_event(conn, work_item_id, "commit_attached", pair, AUTHOR, call)


def _listed(references: Sequence[str], *, most: int | None = None) -> str:
    """The names in one phrase; past `most` of them, the first ones and how many more."""

    if most is not None and len(references) > most:
        references = [*references[:most], f"{len(references) - most} more"]
    if len(references) == 1:
        return references[0]
    return ", ".join(references[:-1]) + " and " + references[-1]


# -- the sweep's step ------------------------------------------------------------

#: How old a record no client hook took is when the planning sweep takes it.
SWEEP_AGE_NS = 60 * 60 * 1_000_000_000
#: How old a file that is no record is when the sweep sets it aside in `rejected/`.
REJECT_AGE_NS = 7 * 24 * 60 * 60 * 1_000_000_000


def _now_ns() -> int:
    now = leases.utc_now()
    return int(now.timestamp()) * 1_000_000_000 + now.microsecond * 1_000


def _due(
    conn: sqlite3.Connection, now_ns: int
) -> Iterator[tuple[str, dict, tuple[str, str]] | str]:
    """The records the sweep takes now, oldest first: each with its file and whose it is,
    or, for a file that is no record of anyone's and is past `REJECT_AGE_NS`, its path.

    One that cannot be read and is younger than that is neither: it waits.
    """

    for at, key, path in _files(conn):
        if at > now_ns - SWEEP_AGE_NS:
            break
        record = commit_records.read(path, notify.loads)
        owner = _owner(record, key) if record is not None else None
        if record is not None and owner is not None:
            yield path, record, owner
        elif at <= now_ns - REJECT_AGE_NS:
            yield path


def _files(conn: sqlite3.Connection) -> list[tuple[int, str, str]]:
    """Every record file, oldest first: its time, session key and path.

    Records wait beside the store this connection is open on and in the Git
    directory of each registered project, as a client hook looks for them.
    """

    databases = conn.execute("PRAGMA database_list").fetchall()
    store_path = next((str(row[2]) for row in databases if row[1] == "main" and row[2]), None)
    if store_path is None:
        return []
    return commit_records.every(commit_records.record_directories(store_path))


def sweep_pending(conn: sqlite3.Connection) -> bool:
    """Whether a record has waited past `SWEEP_AGE_NS`; read without the write lock."""

    return next(_due(conn, _now_ns()), None) is not None


def sweep(conn: sqlite3.Connection, *, limit: int) -> int:
    """The planning sweep's step: take the oldest `limit` records nobody took for an hour.

    They are taken in one pass, by the time each was written across every session,
    and each is decided for the session its file is named for, as a leftover is.
    The step answers nobody. It runs inside the
    pass's transaction and has no moment after it commits, so it deletes only the
    records that changed nothing, which whatever made them so has committed already
    or writes in this transaction: a record it applied stays until the next pass or
    its session's hook finds it worked off. A file that is no record goes to
    `rejected/` once it is a week old. How many records changed the store.
    """

    now_ns = _now_ns()
    now = commit_records.timestamp(now_ns)
    entries: list[_Entry] = []
    for due in itertools.islice(_due(conn, now_ns), limit):
        if isinstance(due, str):
            commit_records.reject(due)
            continue
        path, record, owner = due
        entries.append(_waiting_entry(conn, path, record, owner, now))
    if not entries:
        return 0
    taken = _take(conn, entries, None)
    for path in taken.worked_off:
        commit_records.remove(path)
    return len(taken.applied)


def _owner(record: dict, key: str) -> tuple[str, str] | None:
    """The client and session whose file this record is, by the key of its name."""

    for client in ("claude", "codex"):
        own = record.get(client)
        if isinstance(own, dict) and commit_records.file_key(str(own["session_id"])) == key:
            return client, str(own["session_id"])
    return None


# -- the net at a close ------------------------------------------------------------

#: How many commits one close names at most; `unreported_total` counts them all past it.
UNREPORTED_MOST = 20
#: The point of the owner's setting at which an agent's close waits for their answer.
HELD_CLOSE = "goal_close"
#: How long one root's repository may take to say what was made in it.
NET_SECONDS = 5.0
#: What the net reads of each commit: its hash, committer time and address, and subject.
_NET_FORMAT = "--format=%H%x00%cI%x00%ce%x00%s"
#: When the call that took the item's claim was received: the lease's `acquired_at`.
_CLAIM_RECEIVED = "SELECT received_at FROM execution_events WHERE id = ?"
#: Whose takes open a task's window: the task itself.
_THE_TASK = "taken_on(id) AS (SELECT :item)"
#: Whose takes open a goal's or stage's window: every task under it, at any depth.
#: `UNION` keeps each once, so a cycle in a damaged store ends.
_TASKS_UNDER = (
    f"{lineage.under(':item')},"  # noqa: S608 - fixed SQL fragments, values bound separately
    " taken_on(id) AS (SELECT u.id FROM under u JOIN work_items i ON i.work_item_id = u.id"
    " WHERE i.kind <> :goal_or_stage)"
)
#: The newest claim or takeover of each item of `taken_on` by confirmed calls of one
#: session, a row for each item that has one.
_ITEM_TAKEN = (
    "SELECT MAX(e.created_at) FROM work_item_events e JOIN execution_events c ON c.id = e.call_id"
    " JOIN taken_on t ON t.id = e.work_item_id WHERE e.action IN ('claimed', 'taken_over')"
    " AND c.session_id = :session AND c.identity_state = :proved GROUP BY e.work_item_id"
)
#: The same of each step of each item of `taken_on`, a step matched by its text as the
#: event of its claim records it.
_STEP_TAKEN = (
    "SELECT MAX(e.created_at) FROM work_item_events e JOIN execution_events c ON c.id = e.call_id"  # noqa: S608 - fixed SQL fragments, values bound separately
    " JOIN taken_on t ON t.id = e.work_item_id"
    " WHERE e.action IN ('checklist_claimed', 'checklist_taken_over')"
    f" AND e.detail IN (SELECT substr(json_extract(s.value, '$.text'), 1, {model.STEP_DETAIL_LIMIT})"
    "  FROM work_items i, json_each(i.checklist) s WHERE i.work_item_id = e.work_item_id)"
    " AND c.session_id = :session AND c.identity_state = :proved"
    " GROUP BY e.work_item_id, e.detail"
)
#: The takes that open a task's window, and a goal's or stage's, each in one statement.
_TAKES_OF_TASK = f"WITH RECURSIVE {_THE_TASK} {_ITEM_TAKEN} UNION ALL {_STEP_TAKEN}"
_TAKES_UNDER = f"WITH RECURSIVE {_TASKS_UNDER} {_ITEM_TAKEN} UNION ALL {_STEP_TAKEN}"


@dataclass(frozen=True)
class Window:
    """A close the net looks behind: the item, the second its work began, and the session
    that closed it, None for a call no session proved."""

    work_item_id: str
    since: int
    session: str | None


@dataclass(frozen=True)
class Before:
    """The item as a transition found it: its state, and where its window would start."""

    work_item_id: str
    state_id: str
    since: int | None
    session: str | None


_WINDOWS: contextvars.ContextVar[list[Window] | None] = contextvars.ContextVar(
    "valkama_commit_net", default=None
)


@contextlib.contextmanager
def closes() -> Iterator[list[Window]]:
    """Collect the windows of the closes written inside, for `with_unreported` once the
    write commits.

    The MCP surface opens it around an agent's write, which it commits itself; a
    transition outside it leaves nothing, so a person's close in the interface,
    whose answer and words are for a person, and a write whose caller commits
    later never look for commits. A write that fails leaves the block with its
    windows unread.
    """

    found: list[Window] = []
    token = _WINDOWS.set(found)
    try:
        yield found
    finally:
        _WINDOWS.reset(token)


def before_transition(conn: sqlite3.Connection, reference: str) -> Before | None:
    """What the net needs of an item before a transition ends its claim and steps.

    Read under the write's own lock, so nothing lands between it and the move.
    None outside `closes`, which reads nothing.
    """

    if _WINDOWS.get() is None:
        return None
    write_lock(conn)
    row = read_model.item_row(conn, reference)
    return Before(
        str(row["work_item_id"]),
        str(row["state_id"]),
        window_start(conn, row),
        calls.confirmed_session(),
    )


def after_transition(before: Before | None, answer: Mapping[str, Any]) -> None:
    """Note the window of a move into review or completed that `before` found one for.

    An agent's close of a goal the owner's setting keeps for their confirmation is not
    made, and its answer says it waits (`waits_for_owner` at `HELD_CLOSE`): the window
    is noted all the same, as the close would have had it, because the owner's answer
    that makes the close later is no agent's write and runs no net.
    """

    found = _WINDOWS.get()
    if found is None or before is None or before.since is None:
        return
    state = answer.get("state")
    waits = answer.get("waits_for_owner")
    held = isinstance(waits, Mapping) and waits.get("point") == HELD_CLOSE
    moved = (
        isinstance(state, dict)
        and state["category"] in CLOSED_CATEGORIES
        and state["state_id"] != before.state_id
    )
    if held or moved:
        found.append(Window(before.work_item_id, before.since, before.session))


def window_start(conn: sqlite3.Connection, row: sqlite3.Row) -> int | None:
    """The second the work a close ends began, by the first rule that holds; None for none.

    1. The item's claim: when the call that took it was received.
    2. Else the earliest take of the closing session: its newest claim or takeover of the
       item, and of each step, by a confirmed call of that session. Whether the session
       still holds a step does not matter: a step ticked in the closing call, or before
       it, has no claim left to read, and the take is what the session made.
    3. Else no window: a session that took neither the item nor a step made nothing for it.

    A goal or stage has no holder, so rules 1 and 2 never reach the card itself: its
    window starts at the earliest take of rule 2 read over every task under it, at any
    depth, and those tasks' steps, and rule 3 holds when the session took none of them.
    The window so takes in the commits made between the close of the last task and the
    confirmation of the goal.
    """

    goal_or_stage = str(row["kind"]) == model.CONTAINER_KIND
    # A store an earlier build wrote, read as it is, has no `claim_call_id` (`leases`);
    # `in row` would search a Row's values, not its names.
    columns = row.keys()
    if (
        not goal_or_stage
        and row["claim_ref"]
        and "claim_call_id" in columns
        and row["claim_call_id"] is not None
    ):
        received = conn.execute(_CLAIM_RECEIVED, (int(row["claim_call_id"]),)).fetchone()
        claimed = leases.moment(received[0]) if received is not None else None
        if claimed is not None:
            return int(claimed.timestamp())
    session = calls.confirmed_session()
    if session is None:
        return None
    takes = conn.execute(
        _TAKES_UNDER if goal_or_stage else _TAKES_OF_TASK,
        {
            "item": str(row["work_item_id"]),
            "goal_or_stage": model.CONTAINER_KIND,
            "session": session,
            "proved": calls.CONFIRMED,
        },
    )
    moments = (leases.moment(taken) for (taken,) in takes)
    starts = [moment for moment in moments if moment is not None]
    return int(min(starts).timestamp()) if starts else None


def with_unreported[T](conn: sqlite3.Connection, windows: Sequence[Window], answer: T) -> T:
    """A committed write's answer, a dict, with what `unreported` found behind its closes
    added to it; the line goes among its `warnings`."""

    if not windows or not isinstance(answer, dict):
        return answer
    found = unreported(conn, windows)
    line = found.pop("line", None)
    if line is not None:
        answer["warnings"] = [*answer.get("warnings", []), line]
    answer.update(found)
    return answer


def unreported(conn: sqlite3.Connection, windows: Sequence[Window]) -> dict[str, Any]:
    """The commits made behind these closes that no hook reported, read after they commit.

    First the records still waiting for a closing session or for a commit in a
    closed card's projects are taken, in a transaction of their own, so a commit a
    hook did report is known before anything is named. Then each mapped root of
    the card's projects with a repository of its own is asked, outside any
    transaction, for the commits its branches, tags and HEAD gained since the
    window began whose committer address is the one Git commits with there: not
    `refs/stash`, not a remote's branches, not somebody else's commits a pull
    brought. A commit `commits` does not hold for its project is named, at most
    `UNREPORTED_MOST`, with `unreported_total` past that; a root that did not
    answer is named in `unreported_unread`. Each field is there only when it is
    not empty, and `line` says the names to the agent. Nothing is attached.
    """

    listing = project_registry.read_registry()
    roots = {
        window: item_projects.project_roots(conn, window.work_item_id, listing=listing)
        for window in windows
    }
    waiting = _take_waiting(conn, windows, roots)
    named: dict[tuple[str, str], dict] = {}
    unread: list[str] = []
    for window in windows:
        for root in roots[window]:
            project_id = str(root["project_id"])
            if root["status"] != "mapped" or not rooted(root):
                continue
            made = _made_since(str(root["root"]), window.since)
            if made is None:
                unread.append(project_id)
                continue
            known = _recorded(conn, project_id, [commit["hash"] for commit in made])
            for commit in made:
                if commit["hash"] not in known and (project_id, commit["hash"]) not in waiting:
                    named.setdefault(
                        (project_id, commit["hash"]), {"repository": project_id, **commit}
                    )
    return _unreported_fields(list(named.values()), unread)


def _unreported_fields(named: list[dict], unread: list[str]) -> dict[str, Any]:
    """The answer's fields, each only when it is not empty, and the line that names them."""

    found: dict[str, Any] = {}
    if named:
        shown = named[:UNREPORTED_MOST]
        found["unreported_commits"] = shown
        if len(named) > len(shown):
            found["unreported_total"] = len(named)
        names = [f"{commit['repository']} {commit['hash'][:SHORT_HASH]}" for commit in shown]
        if len(named) > len(shown):
            names.append(f"{len(named) - len(shown)} more")
        found["line"] = (
            "These commits in the card's repositories were made since the card was taken and no"
            f" hook reported them: {_listed(names)}. Attach the ones that belong here with the"
            " commits group."
        )
    if unread:
        found["unreported_unread"] = sorted(set(unread))
    return found


def _take_waiting(
    conn: sqlite3.Connection, windows: Sequence[Window], roots: Mapping[Window, list[dict]]
) -> set[tuple[str, str]]:
    """Take the records waiting for a closing session or for a commit in a closed card's
    projects, in a transaction of their own, and delete the files it is through with
    once it commits. They are taken by the time each was written across every
    session, each decided for the session its file is named for, as a leftover is.
    A record whose maker is not known yet waits for its own call's hook: taken here,
    another agent's commit would lose its agent. A busy store leaves them all for their
    session's hook or the sweep. The commits of the records left waiting, each a project
    and a hash: a hook did report them.
    """

    sessions = {window.session for window in windows if window.session is not None}
    projects = {str(root["project_id"]) for found in roots.values() for root in found}
    now = commit_records.timestamp(_now_ns())
    entries: list[_Entry] = []
    waiting: set[tuple[str, str]] = set()
    fresh = _now_ns() - commit_records.LEFTOVER_NS
    for at, key, path in _files(conn):
        record = commit_records.read(path, notify.loads)
        owner = _owner(record, key) if record is not None else None
        if record is None or owner is None:
            continue
        if owner[1] in sessions or str(record["project_id"]) in projects:
            entry = _waiting_entry(conn, path, record, owner, now)
            if at > fresh and not entry.maker.known:
                project_id = str(record["project_id"])
                waiting.update((project_id, commit["hash"]) for commit in record["commits"])
            else:
                entries.append(entry)
    if not entries:
        return waiting
    done: list[str] = []
    try:
        with immediate_write(conn):
            with calls.bind(calls.valkama(), HOOK_TOOL):
                done = _take(conn, entries, None).done
    except sqlite3.Error:
        return waiting  # busy past the connection's wait: the records wait too
    for path in done:
        commit_records.remove(path)
    return waiting


def _made_since(root: str, since: int) -> list[dict] | None:
    """The commits of the root's branches, tags and HEAD its own committer made since a
    second, newest first; None when the repository did not answer in `NET_SECONDS`."""

    deadline = time.monotonic() + NET_SECONDS
    try:
        own = git_worktrees.committer_address(root, timeout=NET_SECONDS)
        if own is None:
            return None
        logged = git_worktrees.git_text(
            root,
            "-c",
            "i18n.logOutputEncoding=UTF-8",
            "log",
            "--branches",
            "--tags",
            "HEAD",
            f"--since=@{since}",
            _NET_FORMAT,
            timeout=max(0.1, deadline - time.monotonic()),
            # Shown to the agent: which commits these are was read from their hashes.
            errors="replace",
        )
    except OSError, subprocess.TimeoutExpired:
        return None
    if logged.returncode != 0:
        return None
    made = []
    for line in logged.stdout.splitlines():
        whole, committed_at, address, subject = [*line.split("\x00", 3), "", "", ""][:4]
        if _HASH.fullmatch(whole) and address.lower() == own.lower():
            made.append({"hash": whole, "subject": subject, "committed_at": committed_at})
    return made


def _recorded(conn: sqlite3.Connection, project_id: str, hashes: list[str]) -> set[str]:
    """Which of these hashes `commits` holds for the project."""

    return {
        str(row[0])
        for row in conn.execute(
            "SELECT hash FROM commits WHERE project_id = ?"
            " AND hash IN (SELECT value FROM json_each(?))",
            (project_id, json.dumps(hashes)),
        )
    }


# -- on no card ----------------------------------------------------------------

#: How many commits one read of those on no card lists at most, and unasked.
UNATTACHED_MOST = 500
UNATTACHED_LIMIT = 100
#: The longest label a commit attached by hand carries.
LABEL_LIMIT = 200
UNATTACHED_BOTH = "[commit] the commits on no card are read by a space or by a project, not both"


class UnknownProjectsError(model.PlanningError):
    """The projects a commit is held to cannot be known: the registry lists no such
    project, or it cannot be read at all.

    Its own class, refused as any planning refusal is, so a reader that only counts the
    commits on no card can tell a scope whose list cannot be read from any other refusal
    without reading its words.
    """


#: A commit on no card: a session's, attached to no item, and not one a rewrite replaced.
#: A commit no session reported, migrated or attached by hand, is never on the list. Kept
#: to the projects of `:projects`, a JSON array, or to none when it is null: the whole store.
_ON_NO_CARD = (
    "c.session_id IS NOT NULL AND c.rewritten_to IS NULL"
    " AND NOT EXISTS (SELECT 1 FROM work_item_commits a WHERE a.commit_id = c.commit_id)"
    " AND (:projects IS NULL OR c.project_id IN (SELECT value FROM json_each(:projects)))"
)
#: When the commit was made, by its committer time, which Git gives with its offset;
#: the time Valkama learned of it when Git gave none.
_MADE_AT = "COALESCE(c.committed_at, c.reported_at)"
_MADE = f"julianday({_MADE_AT})"
#: The same moment as a UTC time to the second, `2030-03-04T21:30:00Z`, the form a day of
#: the caller's is read from; null when the stored time cannot be read as one.
MADE_UTC = f"strftime('{utc_time.SECONDS}', {_MADE_AT})"


def made_on_no_card(
    conn: sqlite3.Connection, projects: Sequence[str] | None
) -> list[tuple[int, str | None]]:
    """The commits on no card of these projects, or of the whole store with None: each
    one's row id and when it was made (`MADE_UTC`)."""

    return [
        (int(row[0]), row[1])
        for row in conn.execute(
            f"SELECT c.commit_id, {MADE_UTC} FROM commits c WHERE {_ON_NO_CARD}",  # noqa: S608 - fixed clauses
            {"projects": _projects(projects)},
        )
    ]


def _projects(projects: Sequence[str] | None) -> str | None:
    """`:projects` of `_ON_NO_CARD`: the projects as a JSON array, or null for the whole store."""

    return None if projects is None else json.dumps(list(projects))


def unattached(
    conn: sqlite3.Connection,
    *,
    space: str | None = None,
    project: str | None = None,
    since: str | None = None,
    limit: int = UNATTACHED_LIMIT,
) -> dict[str, Any]:
    """The commits on no card of a project, of a space's projects, or with neither of the
    whole store: `total` and `items`.

    A space's projects are those the registry binds to it. The whole store reads no
    registry but for the projects' names, and names none it cannot read. `since` keeps
    the commits made at or after a time with its offset; `total` counts every commit
    the scope and `since` keep, and `items` the newest `limit` of them, newest first.
    """

    if space is not None and project is not None:
        raise model.PlanningError(UNATTACHED_BOTH)
    if not 0 <= limit <= UNATTACHED_MOST:
        raise model.PlanningError(f"limit must be between 0 and {UNATTACHED_MOST}")
    after = request_model.timestamp(since, "since")
    listing = project_registry.read_registry()
    projects: list[str] | None = None
    if project is not None:
        projects = [registered(project, _readable(listing))["project_id"]]
    elif space is not None:
        identity = read_model.space_identity(conn, space)
        key = conn.execute(
            "SELECT key FROM planning_spaces WHERE planning_space_id = ?", (identity,)
        ).fetchone()[0]
        projects = item_projects.space_project_ids(conn, str(key), listing=_readable(listing))
    names = (
        {str(entry["project_id"]): str(entry["display_name"]) for entry in listing["projects"]}
        if listing["status"] == "available"
        else {}
    )
    scope = f"{_ON_NO_CARD} AND (:since IS NULL OR {_MADE} >= julianday(:since))"
    parameters = {"projects": _projects(projects), "since": after, "limit": limit}
    with read_snapshot(conn):
        counted = f"SELECT COUNT(*) FROM commits c WHERE {scope}"  # noqa: S608 - fixed clauses
        total = conn.execute(counted, parameters).fetchone()[0]
        columns = "c.project_id, c.hash, c.subject, c.committed_at, c.session_id, c.agent_id"
        newest = f"SELECT {columns}, c.client, c.reported_at FROM commits c WHERE {scope}"  # noqa: S608 - fixed clauses
        # A count alone, as the Volumes read asks for it, lists nothing and reads no rows.
        rows = (
            conn.execute(
                f"{newest} ORDER BY {_MADE} DESC, c.commit_id DESC LIMIT :limit", parameters
            ).fetchall()
            if limit
            else []
        )
    return {
        "total": int(total),
        "items": [
            {
                "repository": row[0],
                "display_name": names.get(str(row[0])),
                "hash": row[1],
                "subject": row[2],
                "committed_at": row[3],
                "session": row[4],
                "agent": row[5],
                "client": row[6],
                "reported_at": row[7],
            }
            for row in rows
        ],
    }


# -- by hand -------------------------------------------------------------------

#: A hash or its start: at least seven hex digits, as a commit row holds one.
_HASH = re.compile(r"[0-9a-f]{7,64}")
#: The lengths of a whole SHA-1 and SHA-256 hash.
_WHOLE = (40, 64)
#: How long the project's repository may take to answer one question.
_GIT_SECONDS = 10.0
#: How many repositories inside a project's root a refusal looks for the commit in.
_MOST_NESTED = 20
#: What one entry of the group did, as `applied.commits` lists it.
ATTACHED = "attached"
REMOVED = "removed"
UNCHANGED = "unchanged"


def attach(
    conn: sqlite3.Connection,
    reference: str,
    repository: str,
    hash_text: str,
    *,
    label: str = "",
    author: str | None = None,
) -> tuple[str, dict]:
    """Attach one commit to an item by hand: `attached`, or `unchanged` when it was there.

    A commit a rewrite replaced is hidden on every card. When a branch or a tag of its
    repository still has it, after a reset back to it, it is shown again and counts as
    attached now; otherwise it is refused with the commit that replaced it.

    `repository` is a registered project's id and `hash_text` a whole hash or a
    start of at least seven digits, which the project's root expands. A commit
    Valkama did not know is recorded here, with no session.
    """

    write_lock(conn)
    row = read_model.item_row(conn, reference)
    identity = str(row["work_item_id"])
    project = registered(repository)
    whole = _resolved(project, stored_hash(hash_text, repository))
    commit_id = _commit_id(conn, project, whole)
    shown = _shown_again(conn, project, whole)
    call = calls.call_id(conn, identity)
    actor = model.actor(author)
    cursor = conn.execute(
        "INSERT OR IGNORE INTO work_item_commits(work_item_id, commit_id, attached_by, label,"
        " author, call_id) VALUES (?,?,'manual',?,?,?)",
        (
            identity,
            commit_id,
            model.text_field(label, "commits.label", limit=LABEL_LIMIT, required=False),
            actor,
            call,
        ),
    )
    pair = {"repository": repository, "hash": whole}
    if cursor.rowcount <= 0 and not shown:
        return UNCHANGED, pair
    if str(row["kind"]) != model.CONTAINER_KIND:
        item_projects.put_from_commit(conn, identity, repository)
    _commit_event(conn, identity, "commit_attached", pair, actor, call)
    return ATTACHED, pair


def detach(
    conn: sqlite3.Connection,
    reference: str,
    repository: str,
    hash_text: str,
    *,
    author: str | None = None,
) -> tuple[str, dict]:
    """Take one commit off an item: `removed`. The commit stays, and a session's commit
    attached nowhere else is on no card again.

    The hash, whole or a start, names one of the commits attached to the item, so
    no repository is asked. The task loses the commit's project when it held it
    by its commits alone and no other attached commit is of that project.
    """

    write_lock(conn)
    row = read_model.item_row(conn, reference)
    identity = str(row["work_item_id"])
    wanted = stored_hash(hash_text, repository)
    found = conn.execute(
        "SELECT c.commit_id, c.hash FROM work_item_commits a"
        " JOIN commits c ON c.commit_id = a.commit_id"
        " WHERE a.work_item_id = ? AND c.project_id = ? AND substr(c.hash, 1, ?) = ?",
        (identity, repository, len(wanted), wanted),
    ).fetchall()
    if not found:
        raise model.PlanningError(
            f"[commit] {repository} {wanted} is not attached to {read_model.reference(conn, row)}"
        )
    if len(found) > 1:
        raise model.PlanningError(
            f"[commit] {wanted} is ambiguous in {repository}: send more digits"
        )
    commit_id, whole = int(found[0][0]), str(found[0][1])
    conn.execute(
        "DELETE FROM work_item_commits WHERE work_item_id = ? AND commit_id = ?",
        (identity, commit_id),
    )
    if str(row["kind"]) != model.CONTAINER_KIND:
        _drop_project(conn, identity, repository)
    pair = {"repository": repository, "hash": whole}
    _commit_event(
        conn, identity, "commit_detached", pair, model.actor(author), calls.call_id(conn, identity)
    )
    return REMOVED, pair


def tally(done: dict[str, Any] | None, outcome: str, pair: dict) -> dict[str, Any]:
    """What the group's entries did so far, with one more: `applied.commits`."""

    found: dict[str, Any] = done if done is not None else {ATTACHED: [], REMOVED: [], UNCHANGED: 0}
    if outcome == UNCHANGED:
        found[UNCHANGED] += 1
    else:
        found[outcome].append(pair)
    return found


def stored_hash(text: str, repository: str) -> str:
    """The hash as a row holds it, in lower case; refused when it cannot be one."""

    value = text.strip().lower()
    if not _HASH.fullmatch(value):
        raise model.PlanningError(f"[commit] {text} is not a commit in {repository}")
    return value


def registered(
    repository: str, listing: project_registry.RegistryResult | None = None
) -> dict[str, str]:
    """The project's id and root from the registry, refused with the ids when it has none."""

    found = _readable(project_registry.read_registry() if listing is None else listing)
    roots = {str(entry["project_id"]): str(entry["canonical_root"]) for entry in found["projects"]}
    if repository not in roots:
        raise UnknownProjectsError(
            f"[commit] {repository} is not a registered project: {', '.join(sorted(roots))}"
        )
    return {"project_id": repository, "root": roots[repository]}


def _readable(listing: project_registry.RegistryResult) -> project_registry.RegistryResult:
    """The registry as read, refused when it could not be: no project is known then."""

    if not project_registry.known(listing):
        raise UnknownProjectsError(item_projects.REGISTRY_UNREADABLE)
    return listing


def rooted(project: dict[str, str]) -> bool:
    """Whether the project's root is a repository on this machine.

    A root without a `.git` of its own is not: Git would answer from the
    repository around it. A linked worktree's `.git` is a file, and it is one.
    """

    return os.path.exists(os.path.join(project["root"], ".git"))


def _resolved(project: dict[str, str], wanted: str) -> str:
    """The whole hash of the commit `wanted` starts, as the project's repository has it.

    A project whose root this machine lacks takes a whole hash as it is and
    cannot expand a start of one.
    """

    repository, root = project["project_id"], project["root"]
    if not rooted(project):
        if len(wanted) in _WHOLE:
            return wanted
        raise model.PlanningError(
            f"[commit] {repository} has no root on this machine, so the short hash {wanted}"
            " cannot be resolved: send the full hash"
        )
    found = git_worktrees.git_text(
        root, "rev-parse", "--verify", "--quiet", f"{wanted}^{{commit}}", timeout=_GIT_SECONDS
    )
    whole = found.stdout.strip()
    # A branch or a tag named like a hash resolves too, to a commit its digits do not name.
    if found.returncode == 0 and whole.startswith(wanted):
        return whole
    candidates = git_worktrees.git_text(
        root, "rev-parse", f"--disambiguate={wanted}", timeout=_GIT_SECONDS
    )
    if candidates.returncode == 0 and len(candidates.stdout.split()) > 1:
        raise model.PlanningError(
            f"[commit] {wanted} is ambiguous in {repository}: send more digits"
        )
    raise model.PlanningError(
        f"[commit] {wanted} is not a commit in {repository}{_nested_with(root, wanted)}"
    )


def _nested_with(root: str, wanted: str) -> str:
    """The end of a refusal that says which repository inside the project's root has the
    commit, when one does: it is not the repository the project is registered at."""

    for folder in _repositories_in(root):
        found = git_worktrees.git_text(
            folder, "rev-parse", "--verify", "--quiet", f"{wanted}^{{commit}}", timeout=_GIT_SECONDS
        )
        if found.returncode == 0 and found.stdout.strip().startswith(wanted):
            inside = os.path.relpath(folder, root).replace("\\", "/")
            return (
                f": it is in {inside}, a repository of its own inside the project's root."
                f" Register {inside} as a project, or move the project's root to it, to attach"
                " its commits"
            )
    return ""


def _repositories_in(root: str) -> list[str]:
    """The repositories one or two folders below `root`, its linked worktrees left out: a
    worktree's `.git` is a file."""

    found: list[str] = []
    level = [root]
    for _depth in range(2):
        below: list[str] = []
        for folder in level:
            try:
                with os.scandir(folder) as entries:
                    below.extend(
                        entry.path
                        for entry in entries
                        if entry.is_dir(follow_symlinks=False) and not entry.name.startswith(".")
                    )
            except OSError:
                continue
        repositories = [path for path in below if os.path.isdir(os.path.join(path, ".git"))]
        found.extend(repositories)
        level = [path for path in below if path not in repositories]
    return found[:_MOST_NESTED]


def _described(project: dict[str, str], whole: str) -> tuple[str, str | None]:
    """The commit's subject and committer time, or nothing known without its root."""

    if not rooted(project):
        return "", None
    logged = git_worktrees.git_text(
        project["root"],
        "-c",
        "i18n.logOutputEncoding=UTF-8",
        "log",
        "--no-walk",
        "--format=%cI%x00%s",
        whole,
        timeout=_GIT_SECONDS,
        # Shown to a person: the hash that decides where the commit goes was read strictly.
        errors="replace",
    )
    committed_at, _, subject = logged.stdout.rstrip("\n").partition("\x00")
    if logged.returncode != 0 or not committed_at:
        return "", None
    return subject, committed_at


def _commit_id(conn: sqlite3.Connection, project: dict[str, str], whole: str) -> int:
    """The row of the pair, recorded now without a session when Valkama did not know it."""

    found = conn.execute(
        "SELECT commit_id FROM commits WHERE COALESCE(project_id, '') = ? AND hash = ?",
        (project["project_id"], whole),
    ).fetchone()
    if found is not None:
        return int(found[0])
    subject, committed_at = _described(project, whole)
    cursor = conn.execute(
        "INSERT INTO commits(project_id, hash, subject, committed_at, reported_at)"  # noqa: S608 - only the fixed UTC format
        f" VALUES (?,?,?,?,strftime('{utc_time.SQL_MILLISECONDS}','now'))",
        (project["project_id"], whole, subject, committed_at),
    )
    if cursor.lastrowid is None:
        raise model.PlanningError("the commit could not be recorded")
    return int(cursor.lastrowid)


def _shown_again(conn: sqlite3.Connection, project: dict[str, str], whole: str) -> bool:
    """Take a replaced commit's mark off when its repository still has it; whether it did.

    Refused when no branch or tag leads to it: the card would show a commit that is gone.
    A project without a root here cannot be asked, and whoever attaches the commit is
    believed.
    """

    repository = project["project_id"]
    row = _known(conn, repository, whole)
    if row is None or row["rewritten_to"] is None:
        return False
    if rooted(project):
        holding = git_worktrees.git_text(
            project["root"],
            "for-each-ref",
            "--count=1",
            "--format=%(refname)",
            f"--contains={whole}",
            "refs/heads",
            "refs/tags",
            "refs/remotes",
            timeout=_GIT_SECONDS,
            errors="replace",
        )
        if holding.returncode != 0 or not holding.stdout.strip():
            newer = conn.execute(
                "SELECT hash FROM commits WHERE commit_id = ?", (row["rewritten_to"],)
            ).fetchone()
            raise model.PlanningError(
                f"[commit] {repository} {whole[:SHORT_HASH]} was rewritten as"
                f" {newer[0][:SHORT_HASH]} and no branch or tag has it: attach"
                f" {newer[0][:SHORT_HASH]}"
            )
    conn.execute("UPDATE commits SET rewritten_to = NULL WHERE commit_id = ?", (row["commit_id"],))
    return True


def _drop_project(conn: sqlite3.Connection, identity: str, project_id: str) -> None:
    """Take off a project the task holds by its commits alone once none attached is of it."""

    conn.execute(
        "DELETE FROM work_item_projects WHERE work_item_id = :item AND project_id = :project"
        " AND source = :source AND NOT EXISTS (SELECT 1 FROM work_item_commits a"
        " JOIN commits c ON c.commit_id = a.commit_id WHERE a.work_item_id = :item"
        " AND c.project_id = :project AND c.rewritten_to IS NULL)",
        {"item": identity, "project": project_id, "source": item_projects.COMMITS},
    )


def _commit_event(
    conn: sqlite3.Connection,
    identity: str,
    action: str,
    pair: dict,
    author: str,
    call: int | None,
) -> None:
    """One history event about a commit: `<project_id> <hash>`, or for a rewrite
    `<project_id> <old> -> <new>` when the pair names the new commit in `to`."""

    detail = f"{pair['repository']} {pair['hash']}"
    if "to" in pair:
        detail += f" -> {pair['to']}"
    conn.execute(
        "INSERT INTO work_item_events(work_item_id, action, detail, author, call_id)"
        " VALUES (?,?,?,?,?)",
        (identity, model.event_action(action), detail, author, call),
    )
