"""The local transcript archive: a copy of each ended session's transcript, kept beside the store.

A client keeps its own transcripts only as long as it likes and deletes them on
its own schedule, so a session's record of what happened would otherwise vanish
while the work item it belongs to is still open. When a session ends, its
transcript -- and a subagent's own transcript when the client reports one -- is
copied under `transcripts/` next to the store, and the execution tree records
where the copy is and its sha256.

Transcripts hold whatever the session saw: personal data, secrets, material
under NDA. Three rules follow, and nothing here bends them:

- the copy stays on this machine, in the store's own directory, created
  owner-only where the OS supports it; the export never reads it;
- retention is explicit (`RETENTION_DAYS`, `sweep`), not "until the disk fills";
- the content never enters the database, a log line or a diagnostic. Rows carry
  paths, hashes and reasons only. The local viewer and agent tool previews
  read the original journals through session_transcript, never the archive.

A copy is made in a hook only when it fits the hook's time budget; anything
larger, or anything the hook could not finish, stays pending -- an ended session
with no later `transcript_archived` row -- and `sweep` copies it from a
long-lived process. A session closed together with its window sends no end at all,
so one that has been silent for `QUIET_DAYS` counts as ended here.

A client goes on writing a subagent's transcript after the stop its copy was made
at: the report on the stop's own hook, and whatever a subagent woken again without a
new stop does. `sweep` puts a whole copy in the place of such a short one.

What a person asked to delete stays deleted: a transcript only grows, so any later
copy of that session would hold the same content again. No copy of it is made or
recorded after the request (`refused`), whatever was under way or arrives later.

A Codex rollout may have been compressed since its path was reported; it is read through
`telemetry.rollouts`, and its copy holds the decompressed bytes, like every other.

A transcript that was gone is said so once (`SOURCE_MISSING`). Its later ends add no row
while there is still no file, and it is owed a copy again as soon as there is one. A
subagent that no event gave a type or a start is a client's internal run, which writes
no transcript: its stop owes a copy only when the file is there.

A copy keeps its name, size and content for good. On Windows a long-lived process has
the file system compress it afterwards (`Compressor`), which no reader sees.

A source outside the `transcript_roots` setting is never read
(`server/transcript_roots.py`): its end stays pending, and `sweep` counts it.
"""

from __future__ import annotations

import hashlib
import os
import re
import sqlite3
import stat
import time
import uuid
from collections import deque
from dataclasses import dataclass

from . import atomic_files, store, utc
from .hooks.normalize import HookEvent, normalize_path, timestamp
from .sqlite_snapshot import immediate_write
from .telemetry import rollouts
from .transcript_roots import read_roots, readable

ROOT_NAME = "transcripts"

ARCHIVED = "transcript_archived"
PURGED = "transcript_purged"

#: Rows this module writes are Valkama's own statement about a file it copied.
IDENTITY_STATE = "confirmed"
IDENTITY_SOURCE = "valkama"

#: The in-hook bound. Codex gives `SessionEnd` about three seconds. Interpreter
#: start and imports take about 0.15 s, the event write may wait up to the
#: one-second busy timeout, the archive row may wait the same, and the drain
#: after it takes at most 0.3 s; a copy that must end 1.2 s after delivery began
#: keeps the whole hook near 2.7 s in the worst case. 8 MiB copies and hashes in
#: well under that at any local disk speed; the deadline covers a slow disk or
#: a scanner holding the file, and an unfinished copy is simply left pending.
HOOK_MAX_BYTES = 8 * 1024 * 1024
HOOK_SECONDS = 1.2

#: How long a purged copy or an abandoned `*.partial` is left alone before
#: `sweep` removes it. A hook renames its copy into place and appends the row a
#: moment later; a sweep between the two must not take the file away from the
#: row about to name it again.
ORPHAN_GRACE_SECONDS = 600

#: Retention: kept while an open item refers to the session, and for at least this
#: long after the later of the session's last sign of life and the last write to
#: any item that refers to it.
RETENTION_DAYS = 90

#: A session that sent no end, or worked on after its last one, counts as ended
#: for the archive after this long without an event. Well inside the 30 days
#: Claude Code keeps a transcript for, and long enough that a session left open
#: over a weekend is not copied in the middle.
QUIET_DAYS = 7

#: How long a subagent's transcript that outgrew its copy is left to settle before it
#: is copied again. One still being written would be copied whole at every sweep.
SETTLED_SECONDS = 3600

CHUNK_BYTES = 1024 * 1024
PARTIAL_SUFFIX = ".partial"
ARCHIVE_SUFFIX = ".jsonl"

#: Why a row ends a pending copy without a file: the source is gone.
SOURCE_MISSING = "source-missing"
#: Why an archive was purged: retention released it, a later copy that begins with all
#: of it took its place, or a person asked.
RETENTION = "retention"
REPLACED = "replaced"
ON_REQUEST = "on-request"

_SAFE = re.compile(r"[A-Za-z0-9._-]{1,128}")
#: Names Windows will not create, whatever the extension.
_RESERVED = re.compile(r"(?i)(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?")


class DeferredError(Exception):
    """The copy does not fit this caller's budget; it stays pending."""


class SourceMissingError(Exception):
    """The transcript the client named is not a file that exists."""


class OutsideRootsError(Exception):
    """The transcript lies outside `transcript_roots`; it is not read, and stays pending."""


def directory(store_path: str) -> str:
    """The archive beside one store."""

    return os.path.join(os.path.dirname(os.path.abspath(store_path)), ROOT_NAME)


def safe(value: str) -> str:
    """`value` as one path component: itself when plainly safe, otherwise a digest.

    Session and agent ids come from the client. One that could climb out of
    the archive (`..`), that Windows would refuse or alias (`CON`, a trailing
    dot), or that is simply unusual is named by its sha256 instead.
    """

    if (
        _SAFE.fullmatch(value)
        and value not in {".", ".."}
        and not value.endswith(".")
        and not _RESERVED.fullmatch(value)
    ):
        return value
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:32]


def archive_path(session_id: str, agent_id: str | None, sha256: str) -> str:
    """Where one copy lives, relative to the archive root, with `/` separators."""

    name = f"main-{sha256[:16]}" if agent_id is None else f"agent-{safe(agent_id)}-{sha256[:16]}"
    return f"{safe(session_id)}/{name}{ARCHIVE_SUFFIX}"


def _absolute(root: str, relative: str) -> str:
    return os.path.join(root, *relative.split("/"))


def _mkdir(path: str) -> None:
    """One directory, owner-only where the OS honours a mode; never its parents.

    The archive root sits inside the store's directory, and a store directory
    that a hook created would make the first full open start an empty store
    instead of adopting an older one. Only the levels this module owns are made.
    """

    try:
        os.mkdir(path, 0o700)
    except FileExistsError:
        pass


@dataclass(frozen=True)
class Copy:
    """One copy in place: where it is, relative to the root, and its digest.

    `head_sha256` is the digest of its first `head_bytes`, when `copy` was asked for one.
    """

    archive_path: str
    sha256: str
    head_sha256: str | None = None


def copy(
    source: str,
    root: str,
    session_id: str,
    agent_id: str | None,
    *,
    max_bytes: int | None = None,
    deadline: float | None = None,
    roots: tuple[str, ...] | None = None,
    head_bytes: int = 0,
) -> Copy:
    r"""Copy one transcript into the archive and return where it landed.

    The file is streamed into a `*.partial` in the destination directory while
    it is hashed, flushed, and only then renamed to its content-addressed name,
    so a name under the root always holds the whole of what it names. If that
    name exists already, the content is identical and the partial is dropped.

    `\\?\` and `\\?\UNC\` prefixes are dropped before the source is read. A rollout
    compressed since its path was reported is read from its `.zst`; sizes, `head_bytes`
    and the copy are of the decompressed bytes.
    Raises `OutsideRootsError`, before anything is read, when the source lies
    outside `roots` (`read_roots()` unless given), `SourceMissingError` when
    there is no such regular file,
    `DeferredError` when the file is over `max_bytes` or the copy reaches
    `deadline` (a `time.monotonic()` value), and `OSError` when the file cannot
    be read now. No file is left behind on any of them.
    """

    path = normalize_path(source)
    if not readable(path, roots):
        raise OutsideRootsError(path)
    found = rollouts.located(path)
    if found is None:
        # A file the system will not describe is unreadable, not missing.
        try:
            os.stat(path)
        except (FileNotFoundError, NotADirectoryError) as missing:
            raise SourceMissingError(path) from missing
        raise SourceMissingError(path)
    if found != path and not readable(found, roots):
        raise OutsideRootsError(found)
    try:
        size = rollouts.size(found)
    except rollouts.DAMAGED as damaged:
        raise OSError(f"damaged compressed transcript: {damaged}") from damaged
    if max_bytes is not None and size > max_bytes:
        raise DeferredError(f"{size} bytes")
    if deadline is not None and time.monotonic() >= deadline:
        raise DeferredError("no time left")
    folder = os.path.join(root, safe(session_id))
    _mkdir(root)
    _mkdir(folder)
    partial = os.path.join(folder, f".{uuid.uuid4().hex}{PARTIAL_SUFFIX}")
    digest = hashlib.sha256()
    head, head_sha256 = head_bytes, None
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
    try:
        with (
            rollouts.open_bytes(found) as reader,
            os.fdopen(os.open(partial, flags, 0o600), "wb") as out,
        ):
            while chunk := reader.read(min(head, CHUNK_BYTES) or CHUNK_BYTES):
                if deadline is not None and time.monotonic() >= deadline:
                    raise DeferredError("the copy ran out of time")
                digest.update(chunk)
                if head:
                    head -= len(chunk)
                    if not head:
                        head_sha256 = digest.hexdigest()
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
        sha256 = digest.hexdigest()
        relative = archive_path(session_id, agent_id, sha256)
        final = _absolute(root, relative)
        if os.path.exists(final):
            os.remove(partial)
        else:
            atomic_files.replace_when_free(partial, final)
    except rollouts.DAMAGED as damaged:
        _discard(partial)
        raise OSError(f"damaged compressed transcript: {damaged}") from damaged
    except BaseException:
        _discard(partial)
        raise
    return Copy(relative, sha256, head_sha256)


def _discard(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


def _append(
    conn: sqlite3.Connection,
    *,
    kind: str,
    client: str | None,
    session_id: str,
    agent_id: str | None,
    transcript_path: str | None,
    archive: str | None = None,
    sha256: str | None = None,
    reason: str | None = None,
) -> None:
    """One row of the execution tree, in the write transaction the caller holds."""

    conn.execute(
        "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
        " occurred_at, client, session_id, agent_id, transcript_path, archive_path,"
        " archive_sha256, reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            str(uuid.uuid4()),
            kind,
            IDENTITY_STATE,
            IDENTITY_SOURCE,
            timestamp(time.time_ns()),
            client,
            session_id,
            agent_id,
            transcript_path,
            archive,
            sha256,
            reason,
        ),
    )


def _append_purge(conn: sqlite3.Connection, archive: Archive, reason: str) -> None:
    _append(
        conn,
        kind=PURGED,
        client=archive.client,
        session_id=archive.session_id,
        agent_id=archive.agent_id,
        transcript_path=archive.transcript_path,
        archive=archive.archive_path,
        sha256=archive.sha256,
        reason=reason,
    )


def refused(conn: sqlite3.Connection, session_id: str) -> bool:
    """Whether a person asked to delete this session's copies: none is made after that."""

    return (
        conn.execute(
            "SELECT 1 FROM execution_events WHERE session_id = ? AND reason = ?"
            " AND kind IN ('transcript_archived', 'transcript_purged') LIMIT 1",
            (session_id, ON_REQUEST),
        ).fetchone()
        is not None
    )


def _refused_sessions(conn: sqlite3.Connection) -> set[str]:
    """Every session `refused` answers for, in one reading of the execution tree."""

    return {
        str(row[0])
        for row in conn.execute(
            "SELECT DISTINCT session_id FROM execution_events WHERE reason = ?"
            " AND kind IN ('transcript_archived', 'transcript_purged')"
            " AND session_id IS NOT NULL",
            (ON_REQUEST,),
        )
    }


def _record_copy(
    conn: sqlite3.Connection,
    root: str,
    copied: Copy,
    *,
    client: str | None,
    session_id: str,
    agent_id: str | None,
    transcript_path: str,
    owed: Pending | None = None,
) -> bool:
    """Record a copy in place, or delete it when a request to delete came first.

    The request is looked for under the write lock the row is written under, so one
    made while the file was being copied is seen. So is a row that has answered `owed`
    meanwhile with this same copy, which needs no second one; a copy with other content
    is recorded beside it. Whether the copy was recorded.
    """

    with immediate_write(conn):
        kept = not refused(conn, session_id)
        recorded = kept and (owed is None or copied.archive_path not in _answers(conn, owed))
        if recorded:
            _append(
                conn,
                kind=ARCHIVED,
                client=client,
                session_id=session_id,
                agent_id=agent_id,
                transcript_path=normalize_path(transcript_path),
                archive=copied.archive_path,
                sha256=copied.sha256,
            )
    if not kept:
        _remove_copy(root, copied.archive_path)
    return recorded


def _remove_copy(root: str, relative: str) -> None:
    path = _absolute(root, relative)
    _discard(path)
    _remove_if_empty(os.path.dirname(path))


def _agent_path(client: str | None, session: str, agent: str, path: str, *, shared: bool) -> bool:
    """A recognizable journal must name this child, even when only the stop arrived.

    An old stop stores just one path. An unshared path may be an explicit
    custom name. When other events also use it, require a positive match.
    """
    from .executions import drivers

    if client is None or client not in drivers.CLIENTS:
        return not shared
    driver = drivers.driver_for(client)
    return driver.transcript_filename(
        path, session_id=session, agent_id=agent, allow_custom=not shared
    )


def reported_child_path(event: HookEvent) -> str:
    """Validate the explicit path before storing it or taking a direct copy."""
    path = event.agent_transcript_path
    if (
        path
        and event.agent_id
        and _agent_path(event.client, event.session_id, event.agent_id, path, shared=False)
    ):
        return path
    return ""


def archive_event(
    conn: sqlite3.Connection, event: HookEvent, *, store_path: str, deadline: float
) -> str:
    """The hook's attempt at the copy an ending session or subagent asks for.

    A session end archives the session's transcript; a subagent stop archives
    the subagent's own transcript, and only when the client reported one. The
    copy is bounded by `HOOK_MAX_BYTES` and `deadline`; whatever does not fit,
    and a source that is missing or unreadable now, is left pending for
    `sweep`, which decides whether it is gone for good. A session whose copies a
    person asked to delete gets none. Returns what happened: `none`, `pending` or
    `archived`.
    """

    if event.kind == "session_end":
        source, agent_id = event.transcript_path, None
    elif event.kind == "subagent_stop" and event.agent_id:
        source, agent_id = reported_child_path(event), event.agent_id
    else:
        return "none"
    if not source or refused(conn, event.session_id):
        return "none"
    root = directory(store_path)
    try:
        copied = copy(
            source,
            root,
            event.session_id,
            agent_id,
            max_bytes=HOOK_MAX_BYTES,
            deadline=deadline,
        )
    except DeferredError, SourceMissingError, OutsideRootsError, OSError:
        return "pending"
    recorded = _record_copy(
        conn,
        root,
        copied,
        client=event.client,
        session_id=event.session_id,
        agent_id=agent_id,
        transcript_path=source,
    )
    return "archived" if recorded else "none"


@dataclass(frozen=True)
class Pending:
    """An ended session or subagent whose transcript has no copy recorded after it.

    `quiet` marks a session that sent no end and is taken as ended by its silence;
    `event_id` is then its last event.
    """

    event_id: int
    client: str | None
    session_id: str
    agent_id: str | None
    transcript_path: str
    quiet: bool = False


#: The latest end per session, agent and path that no later archive row
#: answers. The stop stores one path, which may be the immediate parent's.
#: Root events identify the root's path. Other events can carry either
#: journal, so pending checks shared paths against the client's naming rule.
#: `MAX(id)` with bare columns takes them from that row.
#:
#: Each part is one pass over the table, grouped, and the parts are joined
#: afterwards: the paths other events carry, the latest end of each
#: transcript, and its latest copy. An end is owed when no copy came after it.
#: Searching the session again for every end, as a correlated subquery does,
#: cost the length of a session for each of its subagent stops, which on a
#: store of tens of thousands of events took seconds.
#:
#: The second part of `ends` is the last event of a session's own transcript that
#: nothing followed since `:quiet_before`. A real end later than it answers for it,
#: and so does a copy, so a session is taken as ended by its silence once.
_PENDING_SQL = """
WITH paths AS (
    SELECT session_id, transcript_path,
           MAX(COALESCE(agent_id,'') = '' OR kind IN ('session_start', 'session_end')) AS root,
           MAX(kind <> 'subagent_stop') OR MIN(agent_id) <> MAX(agent_id) AS shared
    FROM execution_events
    WHERE session_id IS NOT NULL AND transcript_path IS NOT NULL
      AND kind NOT IN ('transcript_archived', 'transcript_purged')
      AND (kind <> 'subagent_stop' OR COALESCE(agent_id, '') <> '')
    GROUP BY session_id, transcript_path
),
ends AS (
    SELECT MAX(id) AS id, client, session_id,
           CASE WHEN kind = 'subagent_stop' THEN agent_id END AS archive_agent,
           transcript_path, 0 AS quiet
    FROM execution_events
    WHERE session_id IS NOT NULL AND transcript_path IS NOT NULL
      AND (kind = 'session_end' OR (kind = 'subagent_stop' AND agent_id IS NOT NULL))
    GROUP BY session_id, archive_agent, transcript_path
    UNION ALL
    SELECT id, client, session_id, NULL AS archive_agent, transcript_path, 1 AS quiet
    FROM (
        SELECT MAX(id) AS id, client, session_id, transcript_path, kind, received_at
        FROM execution_events
        WHERE session_id IS NOT NULL AND transcript_path IS NOT NULL
          AND COALESCE(agent_id, '') = ''
          AND kind NOT IN ('subagent_stop', 'transcript_archived', 'transcript_purged')
        GROUP BY session_id, transcript_path
    )
    WHERE received_at < :quiet_before AND kind <> 'session_end'
),
copies AS (
    SELECT MAX(id) AS id, session_id, agent_id, transcript_path, reason FROM execution_events
    WHERE kind = 'transcript_archived' AND session_id IS NOT NULL AND transcript_path IS NOT NULL
    GROUP BY session_id, agent_id, transcript_path
),
known_agents AS (
    SELECT session_id, agent_id FROM execution_events
    WHERE session_id IS NOT NULL AND agent_id IS NOT NULL
      AND (kind = 'subagent_start' OR COALESCE(agent_type, '') <> '')
    GROUP BY session_id, agent_id
)
SELECT MAX(e.id), e.client, e.session_id, e.archive_agent, e.transcript_path, p.shared, e.quiet,
       c.reason = 'source-missing' AS lost,
       e.archive_agent IS NOT NULL AND k.agent_id IS NULL AS internal
FROM ends e
LEFT JOIN paths p ON p.session_id = e.session_id AND p.transcript_path = e.transcript_path
LEFT JOIN copies c
  ON c.session_id = e.session_id AND c.agent_id IS e.archive_agent
 AND c.transcript_path = e.transcript_path
LEFT JOIN known_agents k ON k.session_id = e.session_id AND k.agent_id = e.archive_agent
WHERE (c.id IS NULL OR c.id < e.id OR c.reason = 'source-missing')
  AND (e.archive_agent IS NULL OR p.root IS NOT 1)
GROUP BY e.session_id, e.archive_agent, e.transcript_path
ORDER BY 1
"""


def pending(conn: sqlite3.Connection, *, quiet_before: str | None = None) -> list[Pending]:
    """Every copy still owed, oldest end first.

    A session without an end is owed one when its last event is earlier than
    `quiet_before` (a UTC timestamp), `QUIET_DAYS` ago unless given. A session
    whose copies a person asked to delete owes none. A transcript already said to be
    missing, and a client's internal run, are owed only while their file is there.
    """

    if quiet_before is None:
        quiet_before = timestamp(time.time_ns() - QUIET_DAYS * 86_400 * 10**9)
    owed = []
    closed = _refused_sessions(conn)
    for event_id, client, session, agent, path, shared, quiet, lost, internal in conn.execute(
        _PENDING_SQL, {"quiet_before": quiet_before}
    ):
        if session in closed or (internal and lost):
            continue
        if (internal or lost) and rollouts.located(normalize_path(path)) is None:
            continue
        if agent is not None and not _agent_path(client, session, agent, path, shared=bool(shared)):
            continue
        owed.append(Pending(event_id, client, session, agent, path, bool(quiet)))
    return owed


def _answers(conn: sqlite3.Connection, owed: Pending) -> set[str | None]:
    """The archive paths recorded for `owed` since its end, None for a row without a file.

    A row that only said the source was missing answers nothing: `pending` lists such
    a transcript again when its file is there.

    `pending` is read once for a whole sweep, and a hook, or a process of an earlier
    release, may have made the copy since.
    """

    return {
        row[0]
        for row in conn.execute(
            "SELECT archive_path FROM execution_events WHERE session_id = ? AND id > ?"
            " AND agent_id IS ? AND transcript_path = ? AND kind = 'transcript_archived'"
            " AND reason IS NOT ?",
            (owed.session_id, owed.event_id, owed.agent_id, owed.transcript_path, SOURCE_MISSING),
        )
    }


def _said_missing(conn: sqlite3.Connection, owed: Pending) -> bool:
    """Whether the newest copy row of this transcript already says its source is gone."""

    row = conn.execute(
        "SELECT reason FROM execution_events WHERE session_id = ? AND agent_id IS ?"
        " AND transcript_path = ? AND kind = 'transcript_archived' ORDER BY id DESC LIMIT 1",
        (owed.session_id, owed.agent_id, owed.transcript_path),
    ).fetchone()
    return row is not None and row[0] == SOURCE_MISSING


#: Every event `_PENDING_SQL` can take as an end, without the searches that decide
#: whether one is still owed: one row of it answers.
_MAY_OWE_SQL = """
SELECT 1 FROM execution_events
WHERE session_id IS NOT NULL AND transcript_path IS NOT NULL
  AND kind NOT IN ('transcript_archived', 'transcript_purged')
LIMIT 1
"""


def may_owe(conn: sqlite3.Connection) -> bool:
    """Whether any copy could be owed: False only when `pending` would find none.

    `pending` reads the whole execution tree, several times over, to find the
    later copies of each end; this reads one row. A start path asks this, and
    leaves the search to the sweep it starts.
    """

    return conn.execute(_MAY_OWE_SQL).fetchone() is not None


@dataclass(frozen=True)
class Archive:
    """A copy the execution tree says is current: its newest row is `transcript_archived`."""

    archive_path: str
    sha256: str
    client: str | None
    session_id: str
    agent_id: str | None
    transcript_path: str | None


def current(conn: sqlite3.Connection) -> dict[str, Archive]:
    """Every archive path whose newest row is a copy rather than a purge."""

    return {path: archive for path, archive in _newest(conn).items() if archive is not None}


def purged(conn: sqlite3.Connection) -> set[str]:
    """Every archive path whose newest row is its purge: the only names a sweep deletes."""

    return {path for path, archive in _newest(conn).items() if archive is None}


def _newest(conn: sqlite3.Connection) -> dict[str, Archive | None]:
    """Each archive path any row names, with its copy, or None when its newest row is a purge."""

    newest: dict[str, Archive | None] = {}
    for row in conn.execute(
        "SELECT kind, archive_path, archive_sha256, client, session_id, agent_id,"
        " transcript_path FROM execution_events"
        " WHERE kind IN ('transcript_archived', 'transcript_purged')"
        " AND archive_path IS NOT NULL ORDER BY id"
    ):
        kind, path = row[0], str(row[1])
        newest[path] = (
            Archive(path, str(row[2]), row[3], str(row[4]), row[5], row[6])
            if kind == ARCHIVED
            else None
        )
    return newest


#: Every item that refers to session `:s`, whether it is open, and its last
#: write: the later of its `updated_at` and its newest comment, which does not
#: touch `updated_at`. This is the item's last activity, not a moment of
#: closing: the close is a write too, so a copy never goes before 90 days after
#: it, and an edit or a comment after it keeps the copy longer.
#:
#: An item refers to the session through a session ref naming it (exactly, by a
#: prefix of it, or as one of its subagents), through any Planning write call
#: the session made on it, through a current claim the session took, through an
#: execution of the item the session (or one of its subagents) is linked to, or
#: as the item the session was launched for. A loose match only keeps a copy
#: longer.
_REFERRING_SQL = """
WITH referring(work_item_id) AS (
    SELECT r.work_item_id FROM work_item_refs r
    WHERE r.kind = 'session'
      AND (substr(:s, 1, length(r.value)) = r.value
           OR substr(r.value, 1, length(:s) + 1) = :s || ':')
    UNION
    SELECT c.work_item_id FROM execution_events c
    WHERE c.session_id = :s AND c.work_item_id IS NOT NULL
    UNION
    SELECT w.work_item_id FROM work_items w JOIN execution_events c ON c.id = w.claim_call_id
    WHERE c.session_id = :s
    UNION
    SELECT e.work_item_id FROM execution_sessions l
    JOIN executions e ON e.execution_id = l.execution_id
    WHERE l.session_id = :s OR substr(l.session_id, 1, length(:s) + 1) = :s || ':'
    UNION
    SELECT work_item_id FROM sessions WHERE id = :s AND work_item_id IS NOT NULL
)
SELECT w.work_item_id, st.is_terminal,
       MAX(julianday(w.updated_at),
           COALESCE((SELECT MAX(julianday(c.created_at)) FROM work_item_comments c
                     WHERE c.work_item_id = w.work_item_id), 0))
FROM work_items w JOIN workflow_states st ON st.state_id = w.state_id
WHERE w.work_item_id IN referring
"""

#: When session `:s` last did anything: its `last_seen`, or, with no row, its
#: newest event, so a copy is never kept forever for want of a heartbeat.
_ACTIVITY_SQL = """
SELECT COALESCE(
    (SELECT julianday(last_seen) FROM sessions WHERE id = :s),
    (SELECT MAX(julianday(COALESCE(occurred_at, received_at))) FROM execution_events
     WHERE session_id = :s AND kind NOT IN ('transcript_archived', 'transcript_purged')))
"""


def _referring(conn: sqlite3.Connection, session_id: str) -> list[tuple[str, bool, float | None]]:
    """(item, open, last write) for every item that refers to the session."""

    return [
        (str(row[0]), not row[1], row[2]) for row in conn.execute(_REFERRING_SQL, {"s": session_id})
    ]


def purgeable(conn: sqlite3.Connection, session_id: str, *, now: str) -> bool:
    """Whether retention lets this session's archive go at `now` (UTC timestamp).

    Not while an item that refers to the session is open; otherwise once 90
    days have passed since the later of the session's last activity and the
    last write to a referring item.
    """

    items = _referring(conn, session_id)
    if any(is_open for _item, is_open, _moment in items):
        return False
    moments = [moment for _item, _open, moment in items if moment is not None]
    activity = conn.execute(_ACTIVITY_SQL, {"s": session_id}).fetchone()[0]
    if activity is not None:
        moments.append(activity)
    if not moments:
        return False
    age = conn.execute("SELECT julianday(?) - ?", (now, max(moments))).fetchone()[0]
    return age is not None and float(age) >= RETENTION_DAYS


@dataclass
class SweepResult:
    """What one sweep did. `missing` counts copies given up because the source is gone."""

    archived: int = 0
    #: Copies of a subagent put in the place of one its transcript had outgrown.
    replaced: int = 0
    missing: int = 0
    unreadable: int = 0
    #: Owed copies left pending because their source is outside `transcript_roots`.
    outside: int = 0
    purged: int = 0
    orphans: int = 0
    stopped: str = ""


def sweep(
    conn: sqlite3.Connection,
    *,
    seconds: float | None = None,
    root: str | None = None,
    now: str | None = None,
) -> SweepResult:
    """Copy what is owed, purge what retention releases, replace copies that fell short.

    Removals a crash interrupted are finished last.

    `conn` must not be inside a transaction: each row is its own. With
    `seconds`, no new step starts once that much time has passed; a copy
    already started runs to the end, because a deadline inside it would never
    let a large transcript finish. A store error stops the sweep and leaves
    the rest for the next one.
    """

    result = SweepResult()
    root = root if root is not None else directory(store.db_path())
    now = now if now is not None else timestamp(time.time_ns())
    deadline = time.monotonic() + seconds if seconds is not None else None
    roots = read_roots()

    def out_of_time() -> bool:
        return deadline is not None and time.monotonic() >= deadline

    try:
        for owed in pending(conn):
            if out_of_time():
                return result
            _copy_pending(conn, owed, root, result, roots)
        by_session: dict[str, list[Archive]] = {}
        for archive in current(conn).values():
            by_session.setdefault(archive.session_id, []).append(archive)
        for session_id, archives in sorted(by_session.items()):
            if out_of_time():
                return result
            if purgeable(conn, session_id, now=now):
                _purge(conn, root, archives)
                result.purged += len(archives)
        for short in _outgrown(conn, root, roots):
            if out_of_time():
                return result
            _replace(conn, short, root, result, roots)
        if not out_of_time():
            result.orphans = _remove_orphans(conn, root)
    except sqlite3.Error as error:
        result.stopped = str(error)
    return result


@dataclass(frozen=True)
class _Outgrown:
    """A subagent's newest copy, which its transcript has grown past since."""

    event_id: int
    archive: Archive
    source: str
    size: int


#: The newest word on each subagent's transcript, a copy or a purge. A session's own
#: transcript is not looked at: what comes after its copy brings events, and those owe
#: a new one.
_NEWEST_AGENT_COPIES_SQL = """
SELECT MAX(id), kind, archive_path, archive_sha256, client, session_id, agent_id, transcript_path
FROM execution_events
WHERE kind IN ('transcript_archived', 'transcript_purged')
  AND session_id IS NOT NULL AND agent_id IS NOT NULL AND transcript_path IS NOT NULL
GROUP BY session_id, agent_id, transcript_path
ORDER BY 1
"""


def _outgrown(conn: sqlite3.Connection, root: str, roots: tuple[str, ...]) -> list[_Outgrown]:
    """The subagents' copies shorter than a transcript that has settled, oldest first.

    Sizes and times only, so a sweep with nothing to replace reads no transcript. A
    transcript shorter than its copy is no reason to give the copy up.
    """

    sizes = {relative: info.st_size for relative, _path, info in _files(root)}
    settled_ns = time.time_ns() - SETTLED_SECONDS * 10**9
    closed = _refused_sessions(conn)
    found = []
    for event_id, kind, path, sha256, client, session, agent, source in conn.execute(
        _NEWEST_AGENT_COPIES_SQL
    ).fetchall():
        if kind != ARCHIVED or path not in sizes or session in closed:
            continue
        if not readable(source, roots):
            continue
        held = rollouts.located(normalize_path(source))
        if held is None:
            continue
        try:
            info = os.stat(held)
            size = rollouts.size(held)
        except (OSError, *rollouts.DAMAGED):
            continue
        if size > sizes[path] and info.st_mtime_ns <= settled_ns:
            archive = Archive(path, sha256, client, session, agent, source)
            found.append(_Outgrown(event_id, archive, source, sizes[path]))
    return found


def _is_newest(conn: sqlite3.Connection, short: _Outgrown) -> bool:
    """Whether nothing was recorded for this transcript since the copy found short."""

    newest = conn.execute(
        "SELECT MAX(id) FROM execution_events WHERE session_id = ? AND agent_id = ?"
        " AND transcript_path = ? AND kind IN ('transcript_archived', 'transcript_purged')",
        (short.archive.session_id, short.archive.agent_id, short.source),
    ).fetchone()[0]
    return bool(newest == short.event_id)


def _replace(
    conn: sqlite3.Connection,
    short: _Outgrown,
    root: str,
    result: SweepResult,
    roots: tuple[str, ...],
) -> None:
    """Put a whole copy in the place of a short one.

    The short file goes last, after the new copy is in place and one transaction has
    recorded both, so a crash at any point leaves a copy that a row names. It goes only
    when the new copy begins with all of it: a transcript the client rewrote may have
    lost what the earlier copy holds. Another process may have done the same meanwhile,
    or a person may have asked for the deletion; then nothing is recorded.
    """

    old = short.archive
    if not _is_newest(conn, short):
        return
    try:
        copied = copy(
            short.source, root, old.session_id, old.agent_id, roots=roots, head_bytes=short.size
        )
    except SourceMissingError, OutsideRootsError:
        return
    except OSError:
        result.unreadable += 1
        return
    whole = copied.head_sha256 == old.sha256
    with immediate_write(conn):
        recorded = _is_newest(conn, short) and not refused(conn, old.session_id)
        if recorded:
            if whole:
                _append_purge(conn, old, REPLACED)
            # After the purge: the newest row of the transcript is its copy.
            _append(
                conn,
                kind=ARCHIVED,
                client=old.client,
                session_id=old.session_id,
                agent_id=old.agent_id,
                transcript_path=short.source,
                archive=copied.archive_path,
                sha256=copied.sha256,
            )
        named = recorded or copied.archive_path in current(conn)
    if not named:
        _remove_copy(root, copied.archive_path)
    if recorded:
        result.replaced += 1
        if whole:
            _discard(_absolute(root, old.archive_path))


def _adoptable(root: str, owed: Pending, archives: dict[str, Archive]) -> Copy | None:
    """A copy already in place for `owed` that no row names, newest first.

    A hook that renamed its copy into place and then could not append the row
    (the store was busy) leaves exactly this. When the client has deleted the
    source since, that file is the only copy left, so it is recorded rather
    than treated as an orphan. Its content must still match its name.
    """

    folder = safe(owed.session_id)
    prefix = "main-" if owed.agent_id is None else f"agent-{safe(owed.agent_id)}-"
    candidates = sorted(
        (
            (info.st_mtime, relative, path)
            for relative, path, info in _files(root)
            if relative.startswith(f"{folder}/{prefix}")
            and relative.endswith(ARCHIVE_SUFFIX)
            and relative not in archives
        ),
        reverse=True,
    )
    for _mtime, relative, path in candidates:
        digest = hashlib.sha256()
        try:
            with open(path, "rb") as reader:
                while chunk := reader.read(CHUNK_BYTES):
                    digest.update(chunk)
        except OSError:
            continue
        sha256 = digest.hexdigest()
        if archive_path(owed.session_id, owed.agent_id, sha256) == relative:
            return Copy(relative, sha256)
    return None


def _copy_pending(
    conn: sqlite3.Connection,
    owed: Pending,
    root: str,
    result: SweepResult,
    roots: tuple[str, ...],
) -> None:
    if refused(conn, owed.session_id) or _answers(conn, owed):
        return
    try:
        copied = copy(owed.transcript_path, root, owed.session_id, owed.agent_id, roots=roots)
    except OutsideRootsError:
        result.outside += 1
        return
    except SourceMissingError:
        adopted = _adoptable(root, owed, current(conn))
        if adopted is not None:
            result.archived += _record_copy(
                conn,
                root,
                adopted,
                client=owed.client,
                session_id=owed.session_id,
                agent_id=owed.agent_id,
                transcript_path=owed.transcript_path,
                owed=owed,
            )
            return
        # Gone for good: the client deleted it before anything could copy it.
        # One row says so for this end and every later one that finds no file.
        with immediate_write(conn):
            if _answers(conn, owed) or _said_missing(conn, owed):
                return
            _append(
                conn,
                kind=ARCHIVED,
                client=owed.client,
                session_id=owed.session_id,
                agent_id=owed.agent_id,
                transcript_path=normalize_path(owed.transcript_path),
                reason=SOURCE_MISSING,
            )
        result.missing += 1
        return
    except OSError:
        result.unreadable += 1
        return
    result.archived += _record_copy(
        conn,
        root,
        copied,
        client=owed.client,
        session_id=owed.session_id,
        agent_id=owed.agent_id,
        transcript_path=owed.transcript_path,
        owed=owed,
    )


def _purge(
    conn: sqlite3.Connection, root: str, archives: list[Archive], *, reason: str = RETENTION
) -> None:
    """Record each purge, then delete its file: the row is committed first.

    A crash between the two leaves a file whose newest row is the purge, which
    the orphan pass of a later sweep removes.
    """

    for archive in archives:
        with immediate_write(conn):
            _append_purge(conn, archive, reason)
        _discard(_absolute(root, archive.archive_path))
    if archives:
        _remove_if_empty(os.path.dirname(_absolute(root, archives[0].archive_path)))


def _remove_if_empty(folder: str) -> None:
    try:
        os.rmdir(folder)
    except OSError:
        pass


def _files(root: str) -> list[tuple[str, str, os.stat_result]]:
    """Every file one level below the root: (relative path, absolute path, stat).

    The stat comes with the directory's own listing, which asks Windows nothing more
    for each file: thousands of copies cost seconds of a report asked one by one.
    """

    found = []
    for folder in _entries(root):
        try:
            if not folder.is_dir():
                continue
        except OSError:
            continue
        for entry in _entries(folder.path):
            try:
                info = entry.stat()
            except OSError:
                continue
            if stat.S_ISREG(info.st_mode):
                found.append((f"{folder.name}/{entry.name}", entry.path, info))
    return found


def _entries(directory: str) -> list[os.DirEntry[str]]:
    """What a directory holds, by name; nothing when it cannot be read."""

    try:
        with os.scandir(directory) as entries:
            return sorted(entries, key=lambda entry: entry.name)
    except OSError:
        return []


def _is_unnamed(relative: str, archives: dict[str, Archive]) -> bool:
    """A file no current row names: what `doctor` reports, not what a sweep deletes."""

    name = relative.rpartition("/")[2]
    if name.endswith(PARTIAL_SUFFIX):
        return True
    return name.endswith(ARCHIVE_SUFFIX) and relative not in archives


def _remove_orphans(conn: sqlite3.Connection, root: str) -> int:
    """Remove, past the grace period, what an interrupted copy or removal left behind.

    That is an abandoned partial, a copy whose newest row is its purge, and a copy
    without a row in the folder of a session whose copies a person asked to delete: a
    process that died between copying and recording leaves one there.

    Any other copy no row names stays. A store restored from a snapshot older than
    its archive, or a second store in the same directory, has no rows for files that
    may be the only copies left; such a file is adopted when an owed end matches it
    (`_adoptable`) and otherwise left for `doctor` to report.
    """

    cutoff = time.time() - ORPHAN_GRACE_SECONDS
    newest = _newest(conn)
    closed = {safe(session_id) for session_id in _refused_sessions(conn)}
    removed = 0
    for relative, path, info in _files(root):
        if relative in newest:
            unwanted = newest[relative] is None
        else:
            unwanted = relative.endswith(PARTIAL_SUFFIX) or (
                relative.endswith(ARCHIVE_SUFFIX) and relative.partition("/")[0] in closed
            )
        if unwanted and info.st_mtime <= cutoff:
            try:
                os.remove(path)
            except OSError:
                continue
            removed += 1
            _remove_if_empty(os.path.dirname(path))
    return removed


class Compressor:
    """Has the file system compress the archive's copies in place, a portion at a time.

    One of these lives as long as the process that compresses, and works through a list
    of the copies it read from the disk. It opens no store: which copies have rows does
    not matter to it, and it never removes, renames or writes a file. A copy that fails
    is left plain until the list is read again; one that would take no less room is not
    tried again, since a copy's content never changes.
    """

    def __init__(self, root: str) -> None:
        self._root = root
        self._waiting: deque[str] = deque()
        self._incompressible: set[str] = set()
        self._unsupported = False

    def run(self, *, seconds: float) -> bool:
        """Compress until `seconds` have passed; whether copies of the list still wait.

        A file already started runs to its end, so one large copy may take longer.
        """

        from . import file_compression

        if self._unsupported:
            return False
        deadline = time.monotonic() + seconds
        if not self._waiting:
            self._waiting.extend(
                path
                for relative, path, _info in _files(self._root)
                if relative.endswith(ARCHIVE_SUFFIX) and path not in self._incompressible
            )
        while self._waiting and time.monotonic() < deadline:
            path = self._waiting.popleft()
            try:
                if file_compression.size_on_disk(path) < os.path.getsize(path):
                    continue
                if not file_compression.compress(path):
                    self._incompressible.add(path)
            except file_compression.UnsupportedError:
                self._unsupported = True
                self._waiting.clear()
            except OSError:
                continue
        return bool(self._waiting)


def before_argument(text: str) -> str:
    """An ISO date or UTC time as the stored timestamp format; `ValueError` otherwise.

    A date means its first moment, UTC. A time with an offset is converted to
    UTC; one without is read as UTC, the zone every stored time is in.
    """

    moment = utc.parse(text.strip())
    return utc.seconds(moment)


@dataclass
class PurgeResult:
    """What an on-request purge removed, or would remove, in counts only.

    Counts and nothing else, on purpose: what it prints may be pasted anywhere,
    and another session's id or a transcript's path is itself personal data.
    """

    dry_run: bool
    sessions: int = 0
    files: int = 0
    bytes: int = 0
    #: Copies still owed for these sessions that will now never be made.
    owed: int = 0
    #: Distinct non-terminal items that refer to these sessions; the purge
    #: does not wait for them, which is the point of a request.
    open_items: int = 0


def purge_on_request(
    conn: sqlite3.Connection,
    *,
    sessions: list[str] | tuple[str, ...] = (),
    before: str | None = None,
    root: str | None = None,
    dry_run: bool = False,
) -> PurgeResult:
    """Delete the archived transcripts of the sessions a person names, now.

    `sessions` names sessions by exact id; `before` (a UTC timestamp, see
    `before_argument`) selects the sessions whose last activity is earlier.
    Given both, a session must match both. Open items that refer to a session
    do not keep its copies: they are counted and reported, never a reason to
    keep. Each copy goes the way retention takes it -- a `transcript_purged`
    row with `reason` `on-request` first, then the file -- so the history keeps
    the fact of the deletion and a hash, never the content.

    A copy still owed for such a session, or one its silence would make owed
    later, is settled with a `transcript_archived` row without a file, and a session
    given by name gets such a row even with nothing to delete. These rows are written
    before the copies are listed: from then on no process records a copy of the
    session (`refused`), so none slips in beside the ones deleted here, and none is
    made of it later. A file in a named session's folder that no row names is
    deleted too, with its own purge row. With `dry_run`, nothing is written or
    deleted and the counts say what would be.
    """

    if not sessions and before is None:
        raise ValueError("name at least one session or a date to purge before")
    root = root if root is not None else directory(store.db_path())
    named = set(sessions)
    owed_by_session: dict[str, list[Pending]] = {}
    # Any session without an end, however lately it was heard from: its silence
    # must not bring back what a person asked to delete.
    for entry in pending(conn, quiet_before=timestamp(time.time_ns())):
        owed_by_session.setdefault(entry.session_id, []).append(entry)
    archived = {archive.session_id for archive in current(conn).values()}
    selected = [
        session_id
        for session_id in sorted(named or archived | set(owed_by_session))
        if before is None or _active_before(conn, session_id, before)
    ]
    if not dry_run:
        for session_id in selected:
            _settle(conn, session_id, owed_by_session.get(session_id, []))

    archives = current(conn)
    by_session: dict[str, list[Archive]] = {}
    for archive in archives.values():
        by_session.setdefault(archive.session_id, []).append(archive)
    files = {relative: info for relative, _path, info in _files(root)}
    purged_paths = purged(conn)
    result = PurgeResult(dry_run=dry_run)
    open_items: set[str] = set()
    for session_id in selected:
        kept = by_session.get(session_id, [])
        folder = f"{safe(session_id)}/"
        unnamed = (
            sorted(
                relative
                for relative in files
                if relative.startswith(folder)
                and relative.endswith(ARCHIVE_SUFFIX)
                and relative not in archives
            )
            if session_id in named
            else []
        )
        owed = owed_by_session.get(session_id, [])
        if not (kept or unnamed or owed):
            continue
        result.sessions += 1
        result.files += sum(1 for a in kept if a.archive_path in files) + len(unnamed)
        result.bytes += sum(
            files[a.archive_path].st_size for a in kept if a.archive_path in files
        ) + sum(files[relative].st_size for relative in unnamed)
        result.owed += len(owed)
        open_items.update(
            item for item, is_open, _moment in _referring(conn, session_id) if is_open
        )
        if dry_run:
            continue
        _purge(conn, root, kept, reason=ON_REQUEST)
        for relative in unnamed:
            if relative not in purged_paths:
                with immediate_write(conn):
                    _append(
                        conn,
                        kind=PURGED,
                        client=None,
                        session_id=session_id,
                        agent_id=None,
                        transcript_path=None,
                        archive=relative,
                        sha256=_digest(_absolute(root, relative)),
                        reason=ON_REQUEST,
                    )
            _remove_copy(root, relative)
    result.open_items = len(open_items)
    return result


def _settle(conn: sqlite3.Connection, session_id: str, owed: list[Pending]) -> None:
    """Record the request to delete, which answers every copy owed now or later."""

    with immediate_write(conn):
        for debt in owed:
            _append(
                conn,
                kind=ARCHIVED,
                client=debt.client,
                session_id=session_id,
                agent_id=debt.agent_id,
                transcript_path=normalize_path(debt.transcript_path),
                reason=ON_REQUEST,
            )
        if not refused(conn, session_id):
            _append(
                conn,
                kind=ARCHIVED,
                client=None,
                session_id=session_id,
                agent_id=None,
                transcript_path=None,
                reason=ON_REQUEST,
            )


def _active_before(conn: sqlite3.Connection, session_id: str, before: str) -> bool:
    activity = conn.execute(_ACTIVITY_SQL, {"s": session_id}).fetchone()[0]
    if activity is None:
        return False
    return bool(conn.execute("SELECT ? < julianday(?)", (activity, before)).fetchone()[0])


def _digest(path: str) -> str | None:
    digest = hashlib.sha256()
    try:
        with open(path, "rb") as reader:
            while chunk := reader.read(CHUNK_BYTES):
                digest.update(chunk)
    except OSError:
        return None
    return digest.hexdigest()


def render_purge(result: PurgeResult) -> str:
    """One paragraph of counts for a person; no session id, path or content."""

    verb = "would remove" if result.dry_run else "removed"
    lines = [
        f"transcripts purge: {verb} {result.files} file(s), {result.bytes} bytes,"
        f" from {result.sessions} session(s)",
    ]
    if result.owed:
        settled = "would be settled" if result.dry_run else "settled"
        lines.append(f"{result.owed} copy(ies) still owed for them {settled} without a copy")
    if result.open_items:
        lines.append(
            f"{result.open_items} open work item(s) refer to these sessions;"
            " their copies are removed all the same"
        )
    if result.dry_run:
        lines.append("dry run: nothing was written or deleted")
    return "\n".join(lines)


#: What each compressed copy takes on the disk, by its path, with the size and time of
#: change it was read at. A copy is compressed once and never written again, so its answer
#: stands; one that is not compressed yet is asked each time.
_COMPRESSED: dict[str, tuple[int, int, int]] = {}


def _disk_size(root: str, relative: str, info: os.stat_result) -> int:
    """What one copy takes on the disk; its size when the file system will not say."""

    from . import file_compression

    path = _absolute(root, relative)
    known = _COMPRESSED.get(path)
    if known is not None and known[:2] == (info.st_size, info.st_mtime_ns):
        return known[2]
    try:
        taken = file_compression.size_on_disk(path)
    except OSError:
        return info.st_size
    if taken < info.st_size:
        _COMPRESSED[path] = (info.st_size, info.st_mtime_ns, taken)
    return taken


def summary(conn: sqlite3.Connection, root: str) -> dict:
    """What `doctor` reports, read without writing anything.

    `archived` and `bytes` count current copies whose file is there, `disk_bytes`
    is what those take on the disk, less than `bytes` once compressed, `lost`
    counts current copies whose file is not there, `pending` copies still owed,
    and `orphans` files under the root that no current row names, of which a sweep
    removes only what `_remove_orphans` says.
    """

    archives = current(conn)
    files = {relative: info for relative, _path, info in _files(root)}
    present = {path: files[path] for path in archives if path in files}
    owed = pending(conn)
    # The oldest of each sort: a silent session is owed its copy from the day its
    # silence came to count as an end, not from its last event.
    since = []
    for quiet in (False, True):
        first = next((entry for entry in owed if entry.quiet is quiet), None)
        if first is not None:
            since.append(
                conn.execute(
                    "SELECT strftime('%Y-%m-%dT%H:%M:%fZ',"
                    " COALESCE(occurred_at, received_at), ?) FROM execution_events WHERE id = ?",
                    (f"+{QUIET_DAYS if quiet else 0} days", first.event_id),
                ).fetchone()[0]
            )
    return {
        "archived": len(present),
        "bytes": sum(info.st_size for info in present.values()),
        "disk_bytes": sum(_disk_size(root, path, info) for path, info in present.items()),
        "lost": len(archives) - len(present),
        "pending": len(owed),
        "oldest_pending": min(since, default=None),
        "orphans": sum(1 for relative in files if _is_unnamed(relative, archives)),
        "path": root,
    }
