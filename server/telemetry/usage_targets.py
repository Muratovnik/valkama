"""Which transcripts there are to read, sessions still open first.

The sessions the store knows, by the transcript path their client reported, and every
Codex thread under the Codex roots. A Claude subagent's file sits in a folder beside its
parent's. A Codex rollout names in its session metadata its thread, the thread that spawned it
and the folder it ran in, so the Codex roots are walked and their rollouts read by thread:

- The roots are the folders `codex_rollout_root` names and the root each Codex session's
  reported rollout stands under (`<root>/YYYY/MM/DD/<rollout>`), each with the
  `archived_sessions` beside a `sessions` root, where Codex moves an archived thread. A
  walk stands for `WALK_SECONDS`, and `transcript_roots` bounds it as it bounds every
  read.
- The walk reaches back to the day before the first Codex session the store knows: an
  older thread ran before this store heard of Codex, and none is read. With no Codex
  session known, nothing is walked.
- A thread is read under the topmost thread above it that the store has a session of,
  else under the topmost thread above it. So a child thread is found at any depth and
  on any day after its parent, and one that reports as a session of its own while a
  thread above it does too is read once, under that one.
- A Codex session whose reported path names nothing, or that has no path, is read from
  its thread's rollout in the walk, plain or compressed (`rollouts`). A thread the store
  has no session of is read as a session of its own, with the folder its rollout names
  (`Target.folder`) to place its work.

A transcript the client has since deleted is read from Valkama's archive of it, at the
same offset, since the archive holds the same bytes.

A session that ended and had nothing new in a pass that reached all its files is settled:
until it is heard from again, nothing of it is even looked at. A thread of no session is
settled the same way until a file of it changes. That is kept in memory, so the first
whole pass after a start looks at everything once. A pass that ran out of time in the
middle of a session has settled nothing, whatever it had read of it.

A client that was killed says no end, so its session stays open in the store. One not
heard from for `QUIET_SECONDS` is settled as an ended one is, but its files are looked at
again every `QUIET_LOOK_SECONDS`, in case the client writes on and says nothing.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import os
import sqlite3
import time
from collections.abc import Iterable, Iterator, Sequence
from concurrent import futures
from dataclasses import dataclass, field
from pathlib import Path

from .. import sessions, transcript_roots, transcripts, utc
from ..executions.drivers import claude_transcript, codex_transcript
from ..hooks.normalize import normalize_path
from ..ops import configuration
from . import cache, rollouts

CODEX = "codex"
CLAUDE = "claude"
#: How much of a rollout's header is read for who its parent is.
_HEAD_BYTES = 256 * 1024
#: A file stamp cannot reveal a new sibling. Bound the time between directory walks.
WALK_SECONDS = 60.0
#: An open session not heard from for this long is no longer looked at in every pass.
QUIET_SECONDS = 24 * 3600.0
#: How often such a session's files are looked at all the same.
QUIET_LOOK_SECONDS = 600.0
#: Threads that open rollouts at once for their headers. The first opening of a file waits on
#: the disk and a virus scanner, several milliseconds each, and years of work hold thousands.
_HEAD_READERS = 16
#: What a search with a deadline reads headers for even past it, so that one asked again and
#: again always gets further.
_HEAD_SECONDS = 1.0
CLAUDE_ROOT = "claude_session_root"
CODEX_ROOT = "codex_rollout_root"
_SESSIONS = "sessions"
_ARCHIVED = "archived_sessions"


@dataclass
class Target:
    """One transcript to read and where it might be."""

    session: str
    agent: str
    client: str
    path: str = ""
    archive: str = ""
    #: The session's own transcript, which a subagent's file sits beside.
    parent: str = ""
    #: The folder a Codex thread's rollout names, which places a thread no session row does.
    folder: str = ""
    #: The thread a Codex child thread's rollout names as the one that spawned it.
    parent_thread: str = ""


@dataclass(frozen=True)
class _Head:
    """What a rollout's header says: its thread, the thread that spawned it, its folder."""

    thread: str
    parent: str
    folder: str


#: A replacement at the same path may belong to another thread.
_HEADS: dict[str, tuple[cache.FileIdentity, _Head | None]] = {}


def _read_head(path: str) -> _Head | None:
    remaining = _HEAD_BYTES
    with rollouts.open_bytes(path) as handle:
        while remaining:
            line = handle.readline(remaining)
            if not line:
                break
            remaining -= len(line)
            row = json.loads(line)
            if not isinstance(row, dict) or row.get("type") != "session_meta":
                continue
            threads = codex_transcript.rollout_threads(row)
            if threads is None:
                break
            thread, parent = threads
            folder = row["payload"].get("cwd")
            return _Head(thread, parent or "", folder if isinstance(folder, str) else "")
    return None


def _rollout_head(path: str) -> _Head | None:
    """What a rollout's header says, or None when it says no thread."""

    identity = cache.path_identity(Path(path))
    cached = _HEADS.get(path)
    if cached is not None and cached[0] == identity:
        return cached[1]
    try:
        head = _read_head(path)
    except (OSError, ValueError, RecursionError, *rollouts.DAMAGED):
        head = None
    if identity is not None and (head is not None or rollouts.is_compressed(path)):
        _HEADS[path] = (identity, head)
    return head


class LateError(Exception):
    """A search for transcripts whose deadline passed. The headers it read are kept."""


def _rollout_heads(paths: Sequence[str], until: float | None) -> list[_Head | None]:
    """`_rollout_head` of each path; `LateError` once `until` passes with some still to read,
    and not within `_HEAD_SECONDS` of the start."""

    if until is None and len(paths) < _HEAD_READERS:
        return [_rollout_head(path) for path in paths]

    last = None if until is None else max(until, time.monotonic() + _HEAD_SECONDS)

    def head(path: str) -> _Head | None:
        if last is not None and time.monotonic() >= last:
            raise LateError
        return _rollout_head(path)

    with futures.ThreadPoolExecutor(_HEAD_READERS, "valkama-rollout-heads") as readers:
        return list(readers.map(head, paths))


def _day_folder(path: str) -> dt.date | None:
    """The day of the `YYYY/MM/DD` folder a rollout stands in, if it stands in one."""

    folder = Path(path).parent
    try:
        return dt.date(int(folder.parent.parent.name), int(folder.parent.name), int(folder.name))
    except ValueError:
        return None


def _reported_root(path: str) -> str:
    """The root a reported rollout stands under, `<root>/YYYY/MM/DD/<rollout>`, or ""."""

    if not rollouts.is_rollout(os.path.basename(path)) or _day_folder(path) is None:
        return ""
    return str(Path(path).parents[3])


def configured_roots(key: str) -> list[str]:
    """Only roots the user named. The collector also discovers roots from session paths."""
    try:
        raw = configuration.configured(key) or ""
    except configuration.ConfigurationError:
        # A configuration file it cannot read is the doctor's to report; the variable
        # still names roots.
        variable = next(
            item["environment"] for item in configuration.SETTINGS if item["key"] == key
        )
        raw = os.environ.get(variable, "")
    return [os.path.expanduser(part.strip()) for part in raw.split(os.pathsep) if part.strip()]


def codex_roots(reported: Iterable[str]) -> tuple[str, ...]:
    """The folders to walk for rollouts: the configured ones and those `reported` stand under."""

    roots = {
        os.path.normpath(root)
        for root in (*configured_roots(CODEX_ROOT), *(_reported_root(path) for path in reported))
        if root
    }
    for root in list(roots):
        if os.path.basename(root) == _SESSIONS:
            roots.add(os.path.join(os.path.dirname(root), _ARCHIVED))
    return tuple(sorted(roots))


def _day(path: str) -> str:
    """The day a rollout started: its name's, else its folder's, else "" when neither says."""

    named = rollouts.day_of(os.path.basename(path))
    if named:
        return named
    folder = _day_folder(path)
    return folder.isoformat() if folder is not None else ""


@dataclass
class _Walk:
    """The rollouts under the Codex roots from one day on, by thread, as one walk found them."""

    roots: tuple[str, ...] = ()
    since: str = ""
    at: float = -math.inf
    files: dict[str, str] = field(default_factory=dict)
    heads: dict[str, _Head] = field(default_factory=dict)
    #: Each file's size and time when walked, which says whether a thread changed.
    stamps: dict[str, cache.FileIdentity] = field(default_factory=dict)

    def family(self, owner: str, children: dict[str, list[str]]) -> tuple:
        return tuple(
            (one, self.files[one], self.stamps[self.files[one]])
            for one in (owner, *children.get(owner, []))
            if one in self.files
        )


def _walk_roots(roots: Sequence[str], bounds: tuple[str, ...]) -> list[str]:
    """Start at the allowed subtree when a configured root is above the boundary."""

    if not bounds:
        return list(roots)
    allowed = set()
    for root in roots:
        if transcript_roots.readable(root, bounds):
            allowed.add(root)
            continue
        prefix = os.path.normcase(os.path.abspath(root)).rstrip(os.sep) + os.sep
        allowed.update(bound for bound in bounds if bound.startswith(prefix))
    return sorted(allowed)


def _walk(
    roots: Sequence[str], since: str, bounds: tuple[str, ...], until: float | None = None
) -> _Walk:
    """Every rollout under `roots` from the day `since` on, the plain one of a thread first.

    Past `until`, a `time.monotonic()` moment, it stops with `LateError`; the next walk opens
    only the rollouts this one did not reach."""

    found = _Walk(tuple(roots), since, time.monotonic())
    rollout_files: list[tuple[str, os.stat_result]] = []
    # Check each folder before opening it, including junctions. Keep each DirEntry
    # for its cached stat as well. os.walk yields only names after opening a folder.
    folders = _walk_roots(roots, bounds)
    while folders:
        folder = folders.pop()
        if not transcript_roots.readable(folder, bounds):
            continue
        try:
            with os.scandir(folder) as entries:
                listed = list(entries)
        except OSError:
            continue
        for entry in listed:
            try:
                if entry.is_dir(follow_symlinks=False):
                    folders.append(entry.path)
                    continue
                if not rollouts.is_rollout(entry.name):
                    continue
                day = _day(entry.path)
                if (day and day < since) or not transcript_roots.readable(entry.path, bounds):
                    continue
                stat = entry.stat()
            except OSError:
                continue
            rollout_files.append((entry.path, stat))
    paths = [path for path, _stat in rollout_files]
    for (path, stat), head in zip(rollout_files, _rollout_heads(paths, until), strict=True):
        if head is None:
            continue
        kept = found.files.get(head.thread)
        if kept is not None and not (
            rollouts.is_compressed(kept) and not rollouts.is_compressed(path)
        ):
            continue
        found.files[head.thread] = path
        found.heads[head.thread] = head
        found.stamps[path] = cache.file_identity(stat)
    for gone in _HEADS.keys() - set(paths):
        _HEADS.pop(gone, None)
    return found


def _since(rows: Iterable[sqlite3.Row]) -> str:
    """The day before the first Codex session these rows start, or "" with none."""

    first = min((str(row["started_at"] or "")[:10] for row in rows), default="")
    try:
        return (dt.date.fromisoformat(first) - dt.timedelta(days=1)).isoformat()
    except ValueError:
        return ""


def _owner(thread: str, parents: dict[str, str], known: set[str]) -> str:
    """The thread `thread` is read under: the topmost one above it, itself included, that
    the store has a session of, else the topmost one above it."""

    top, owner = thread, thread if thread in known else ""
    for _hop in range(len(parents)):
        above = parents.get(top, "")
        if not above or above == thread:
            break
        top = above
        if top in known:
            owner = top
    return owner or top


class Finder:
    """What one store's reader remembers about where to look."""

    def __init__(self, conn: sqlite3.Connection, archive_root: str) -> None:
        self.conn = conn
        self.archive_root = archive_root
        self._settled: dict[str, object] = {}
        self._walked = _Walk()
        self.bounds: tuple[str, ...] = ()
        self._archive_event = 0
        #: The archived copies found by the last `targets`, by session and then agent.
        self.archives: dict[str, dict[str, str]] = {}

    def targets(
        self,
        moved: set[str],
        *,
        wanted: set[tuple[str, str]] | None = None,
        until: float | None = None,
    ) -> Iterator[Target]:
        """Everything to look at. `moved` is filled in by the caller as it finds new bytes.

        Past `until`, a `time.monotonic()` moment, the walk over the Codex rollouts stops with
        `LateError`, and a search asked again goes on from the headers this one read.
        """

        selected: dict[str, set[str]] | None = None
        if wanted is not None:
            if not wanted:
                return
            selected = {}
            for session, agent in wanted:
                selected.setdefault(session, set()).add(agent)
        archives = self._archives(selected)
        rows = self.conn.execute(
            "SELECT id, client, transcript_path, status, last_seen, started_at FROM sessions"
            " WHERE parent_session_id = '' ORDER BY status != 'active', last_seen DESC"
        ).fetchall()
        known = {str(row["id"]) for row in rows}
        bounds = transcript_roots.read_roots()
        if self.bounds != bounds:
            self._walked = _Walk()
            self._settled.clear()
            self.bounds = bounds
        # A selected Codex run may belong to any ancestor in the walk, even
        # one outside the report. Only known Claude sessions can skip it.
        codex = [row for row in rows if sessions.client_family(row["client"]) == CODEX]
        if (
            selected is not None
            and selected.keys() <= known
            and not any(row["id"] in selected for row in codex)
        ):
            codex = []
        walk = self._walk(codex, bounds, until)
        parents = {thread: head.parent for thread, head in walk.heads.items()}
        for row in codex:
            if str(row["id"]) not in parents:
                head = self._own_head(row, bounds)
                parents[str(row["id"])] = head.parent if head is not None else ""
        owners = {thread: _owner(thread, parents, known) for thread in parents}
        children: dict[str, list[str]] = {}
        for thread in sorted(walk.files):
            owner = owners[thread]
            children.setdefault(owner, [])
            if owner != thread:
                children[owner].append(thread)
        quiet_before = utc.seconds(utc.now() - dt.timedelta(seconds=QUIET_SECONDS))
        look = int(time.monotonic() // QUIET_LOOK_SECONDS)
        for row in rows:
            session, client = str(row["id"]), sessions.client_family(row["client"])
            if selected is not None and session not in selected:
                continue
            agents = selected[session] if selected is not None else None
            is_open = row["status"] == "active"
            still = not is_open or str(row["last_seen"]) < quiet_before
            # A settled session can gain a child or move to archived_sessions
            # without a new event in the store.
            seen = (
                row["status"],
                row["last_seen"],
                row["transcript_path"],
                walk.family(session, children) if client == CODEX and still else (),
                look if is_open else None,
            )
            if selected is None and self._settled.get(session) == seen:
                continue
            path = normalize_path(str(row["transcript_path"] or ""))
            if path and not transcript_roots.readable(path, bounds):
                # Its subagents' and child threads' files are found beside it, so
                # nothing of the session but its archived copies is read.
                path = ""
            kept = archives.get(session, {})
            if client == CODEX:
                if owners[session] != session:
                    continue
                if rollouts.located(path) is None:
                    path = walk.files.get(session, path)
                yield from self._codex(session, path, kept.get("", ""), children, walk, agents)
            elif client == CLAUDE and (path or kept):
                if agents is None or "" in agents:
                    yield Target(session, "", client, path, kept.get("", ""), path)
                if agents is None or agents - {""}:
                    for target in self._claude_agents(session, path, kept):
                        if agents is None or target.agent in agents:
                            yield target
            else:
                continue
            if selected is None and still and session not in moved:
                self._settled[session] = seen
        for owner in sorted(children):
            if owner in known or (selected is not None and owner not in selected):
                continue
            if selected is not None:
                yield from self._codex(
                    owner, walk.files.get(owner, ""), "", children, walk, selected[owner]
                )
                continue
            stamps = walk.family(owner, children)
            if self._settled.get(owner) == stamps:
                continue
            yield from self._codex(owner, walk.files.get(owner, ""), "", children, walk)
            if owner not in moved:
                self._settled[owner] = stamps

    def _walk(
        self, codex: Sequence[sqlite3.Row], bounds: tuple[str, ...], until: float | None
    ) -> _Walk:
        """The last walk while it stands, else a new one."""

        roots = codex_roots(normalize_path(str(row["transcript_path"] or "")) for row in codex)
        since = _since(codex)
        last = self._walked
        if last.roots != roots or last.since != since or time.monotonic() - last.at >= WALK_SECONDS:
            self._walked = _walk(roots, since, bounds, until) if since else _Walk(roots, since)
        return self._walked

    @staticmethod
    def _own_head(row: sqlite3.Row, bounds: tuple[str, ...]) -> _Head | None:
        path = rollouts.located(normalize_path(str(row["transcript_path"] or "")))
        if path is None or not transcript_roots.readable(path, bounds):
            return None
        return _rollout_head(path)

    def _codex(
        self,
        session: str,
        path: str,
        archive: str,
        children: dict[str, list[str]],
        walk: _Walk,
        agents: set[str] | None = None,
    ) -> Iterator[Target]:
        """A Codex session's own rollout, where there is one, and every thread read under it."""

        own = rollouts.located(path)
        head = (
            _rollout_head(own)
            if own is not None and transcript_roots.readable(own, self.bounds)
            else None
        )
        threads = children.get(session, [])
        folder = head.folder if head is not None else ""
        if not folder and threads:
            folder = walk.heads[threads[0]].folder
        if (path or archive) and (agents is None or "" in agents):
            yield Target(session, "", CODEX, path, archive, path, folder)
        for thread in threads:
            if agents is not None and thread not in agents:
                continue
            spawner = walk.heads[thread].parent
            yield Target(session, thread, CODEX, walk.files[thread], "", path, folder, spawner)

    def _archives(self, selected: dict[str, set[str]] | None) -> dict[str, dict[str, str]]:
        # Events are append-only. Bound the query as well as the cursor so an
        # archive arriving during this pass is picked up by the next one.
        found = self.archives if selected is None else {}
        last = self._archive_event
        if selected is None:
            last = self.conn.execute(
                "SELECT COALESCE(MAX(id), 0) FROM execution_events"
            ).fetchone()[0]
            if last == self._archive_event:
                return found
            rows = self.conn.execute(
                "SELECT session_id, agent_id, archive_path FROM execution_events"
                " WHERE kind = ? AND archive_path != '' AND session_id IS NOT NULL"
                " AND id > ? AND id <= ? ORDER BY id",
                (transcripts.ARCHIVED, self._archive_event, last),
            )
        else:
            rows = self.conn.execute(
                "SELECT session_id, agent_id, archive_path FROM execution_events"
                " WHERE kind = ? AND archive_path != ''"
                " AND session_id IN (SELECT value FROM json_each(?)) ORDER BY id",
                (transcripts.ARCHIVED, json.dumps(list(selected))),
            )
        for row in rows:
            session = str(row["session_id"])
            if selected is None:
                self._settled.pop(session, None)
            found.setdefault(session, {})[str(row["agent_id"] or "")] = os.path.join(
                self.archive_root, *str(row["archive_path"]).split("/")
            )
        if selected is None:
            self._archive_event = last
        return found

    def _claude_agents(self, session: str, path: str, kept: dict[str, str]) -> Iterator[Target]:
        found = {agent for agent in kept if agent}
        with_files = claude_transcript.agent_folder(path, session)
        if with_files and transcript_roots.readable(with_files, self.bounds):
            try:
                with os.scandir(with_files) as entries:
                    for entry in entries:
                        agent = claude_transcript.agent_from_name(entry.name)
                        if agent:
                            found.add(agent)
            except OSError:
                pass
        for agent in sorted(found):
            yield Target(
                session,
                agent,
                CLAUDE,
                claude_transcript.agent_transcript(path, session, agent),
                kept.get(agent, ""),
                path,
            )
