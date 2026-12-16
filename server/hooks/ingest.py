"""Writing hook events into the store, directly or from the spool.

The direct write is a light open of a store that is already current (`light`).

One event is one `execution_events` row plus what it says about its session.
The row's `event_uid` is the emitter's, so delivering the same event twice --
a drain that committed and then died before deleting its file -- inserts
nothing the second time and changes no session. A spool file may also hold a
quota reading the status line command could not write (`statusline` or `mod`); it is
delivered through `quota.samples.record`, which keeps nothing of a reading
given twice.
"""

from __future__ import annotations

import os
import sqlite3
import time
from dataclasses import dataclass

from .. import sessions, transcripts
from ..quota import samples
from ..sqlite_snapshot import immediate_write
from . import light, spool, turns
from .light import UnwritableError, open_light
from .normalize import AGENT_LAUNCH, MAIN_LAUNCH, HookEvent

#: A hook event is the client's own report about its own session.
IDENTITY_STATE = "confirmed"
IDENTITY_SOURCE = sessions.HOOK_SOURCE

#: What a hook drains after its own write, so the client is not kept waiting
#: behind a backlog; the server's start-up drain takes the rest.
HOOK_DRAIN_FILES = 50
HOOK_DRAIN_SECONDS = 0.3

#: Which session transition each kind applies, when the event is current.
_TRANSITIONS = {
    "session_start": "start",
    "session_end": "end",
    "subagent_start": "start",
    "subagent_stop": "end",
    "turn_end": "waiting",
    "attention": "blocked",
    "prompt": "working",
    turns.RESUME: "working",
}
_SESSION_KINDS = frozenset({"session_start", "session_end"})
_SUBAGENT_KINDS = frozenset({"subagent_start", "subagent_stop"})
#: The session starts that come inside a run that goes on, in both clients' hook
#: documentation: a compaction, and `/clear` in the same process. `cwd` then says where
#: the shell has got to. `startup`, `resume` and `fork` are starts of a process or of a
#: new session, whose `cwd` is where that happened.
_SAME_RUN_SOURCES = frozenset({sessions.COMPACTED_START, "clear"})


def record(
    conn: sqlite3.Connection, event: HookEvent, *, delivery: str, spooled_at: str | None = None
) -> bool:
    """Record one event inside the caller's transaction; false when it was already there.

    A `resume` is recorded only while its agent still waits (`turns.waits`), read in
    this transaction, which holds the store's write lock: of two tool calls that read
    the same wait before either wrote, the second finds the first one's resume and
    records nothing, and so does one the spool delivers after the wait ended.
    """

    if event.kind == turns.RESUME and not turns.waits(conn, event.session_id, event.agent_id):
        return False
    cursor = conn.execute(
        "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
        " delivery, occurred_at, spooled_at, client, hook_event, session_id, agent_id,"
        " agent_type, turn_id, permission_mode, model, source, reason, cwd, transcript_path)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
        " ON CONFLICT(event_uid) DO NOTHING",
        (
            event.event_uid,
            event.kind,
            IDENTITY_STATE,
            IDENTITY_SOURCE,
            delivery,
            event.occurred_at,
            spooled_at,
            event.client,
            event.hook_event,
            event.session_id,
            event.agent_id,
            event.agent_type,
            event.turn_id,
            event.permission_mode,
            event.model,
            event.source,
            event.reason,
            event.cwd,
            # A stop's stored path is also the source of a deferred copy.
            # With no earlier event the archive cannot tell who owned a
            # common path, so make that distinction while both fields exist.
            (_child_journal(event) or None)
            if event.kind == "subagent_stop" and event.agent_id
            else event.transcript_path,
        ),
    )
    if cursor.rowcount == 0:
        return False
    _apply_to_sessions(conn, event)
    return True


def _shared_transcript(event: HookEvent, agent: str | None) -> str:
    """Some hooks report the calling thread's journal in the common field.

    A stop can name the child explicitly and carry the immediate parent's journal
    in the other field. Only use the common field for a matching filename.
    The transcript reader still verifies ownership from the file before reading.
    """

    if not event.transcript_path:
        return ""
    # Keep driver imports off the ordinary hook path.
    from ..executions import drivers

    driver = drivers.driver_for(event.client)
    if driver.transcript_filename(
        event.transcript_path, session_id=event.session_id, agent_id=agent
    ):
        return event.transcript_path
    return ""


def _child_journal(event: HookEvent) -> str:
    return transcripts.reported_child_path(event) or _shared_transcript(event, event.agent_id)


def _apply_to_sessions(conn: sqlite3.Connection, event: HookEvent) -> None:
    """Advance the session rows the event belongs to, and apply its transition if current.

    A subagent's events carry its parent's session id plus its own agent id.
    The parent row is written first, then the subagent's own row; the
    transition applies to the row the event is about. A session start or end
    is always about the top-level session.
    """

    top = event.session_id
    child_event = event.kind not in _SESSION_KINDS and (
        event.agent_id is not None or event.kind in _SUBAGENT_KINDS
    )
    # Claude can supply the root's own journal on a child stop. Only a
    # top-level caller (including one launching an agent) supplies its cwd.
    path = _shared_transcript(event, None) if child_event else event.transcript_path
    own_folder = not child_event or (event.kind == AGENT_LAUNCH and event.source == MAIN_LAUNCH)
    current = sessions.touch(
        conn,
        top,
        client=event.client,
        at=event.occurred_at,
        cwd=(event.cwd or "") if own_folder else "",
        transcript_path=path or "",
    )
    if event.kind == "session_start" and event.opened_in is not None:
        sessions.record_place(
            conn,
            top,
            opened_in=event.opened_in,
            opened_host=event.opened_host or "",
            opened_folder=event.cwd or "",
            host_session_id=event.host_session_id or "",
            current=current,
            keep_folder=event.source in _SAME_RUN_SOURCES,
        )
    if event.kind == AGENT_LAUNCH:
        # The event's agent is the one it started, not the one it came from. The
        # label reaches this row only: `execution_events` can never be edited, and
        # a label may hold what its owner later wants gone.
        sessions.name_agent(
            conn,
            top,
            str(event.agent_id),
            client=event.client,
            at=event.occurred_at,
            label=event.label,
            completed=event.reason == turns.LAUNCH_COMPLETED,
        )
        return
    target = top
    if child_event and event.agent_id:
        target = sessions.subagent_session_id(top, event.agent_id)
        current = sessions.touch(
            conn,
            target,
            client=event.client,
            at=event.occurred_at,
            cwd=event.cwd or "",
            transcript_path=_child_journal(event),
            parent_session_id=top,
            agent_id=event.agent_id,
        )
    elif event.kind in _SUBAGENT_KINDS:
        return  # a subagent event that names no subagent says nothing about the parent's state
    name = _TRANSITIONS.get(event.kind)
    if event.kind == "session_start" and event.source == sessions.COMPACTED_START:
        name = "compacted"
    elif event.kind == turns.ATTENTION and not turns.asks(event.kind, event.reason):
        # Only a notice that waits for the person blocks; the other types say nothing
        # of the turn. `idle_prompt` follows the `turn_end` that already said it is
        # over, and saying it again would ring an inbox entry the person has seen.
        name = None
    elif (
        name == "start"
        and target != top
        and sessions.answered_stopped_after(conn, top, str(event.agent_id), event.occurred_at)
    ):
        # The agent's call answered after this start that the agent had stopped: the
        # run it opened was over by then, however late the spool delivers the start.
        name = None
    if name is not None and current:
        sessions.transition(conn, target, name, at=event.occurred_at, client=event.client)


def write(
    conn: sqlite3.Connection,
    events: list[tuple[HookEvent | samples.Reading, str | None]],
    *,
    delivery: str,
) -> int:
    """Record events and readings in one transaction and return how many were new."""

    with immediate_write(conn):
        return sum(
            bool(samples.record(conn, event))
            if isinstance(event, samples.Reading)
            else record(conn, event, delivery=delivery, spooled_at=spooled_at)
            for event, spooled_at in events
        )


@dataclass
class DrainResult:
    """What one drain did: files delivered, events new to the store, files set aside."""

    files: int = 0
    inserted: int = 0
    rejected: int = 0
    stopped: str = ""


def drain(
    conn: sqlite3.Connection,
    directory: str,
    *,
    max_files: int | None = None,
    seconds: float | None = None,
) -> DrainResult:
    """Deliver pending spool files in order, one transaction per file.

    A file is deleted only after its transaction commits, so a crash in between
    replays it as no-ops. A file another process holds is left for the next
    drain; a store error stops the drain and leaves the rest pending.

    Nothing a file holds makes a drain raise. A file is read from disk, so its
    content is input: one that fails validation, or that fails to apply for any
    reason other than the store itself, is set aside as `*.rejected` and the
    drain goes on. A long-lived process drains at start-up, and a file left
    pending that raised would stop every later start the same way.
    """

    result = DrainResult()
    deadline = time.monotonic() + seconds if seconds is not None else None
    names = spool.pending(directory)
    for name in names if max_files is None else names[:max_files]:
        if deadline is not None and time.monotonic() >= deadline:
            break
        path = os.path.join(directory, name)
        try:
            events = spool.read(path)
        except OSError:
            continue
        except Exception:  # noqa: BLE001 -- file content, never a reason to stop
            events = None
        if events is None:
            result.rejected += spool.reject(path)
            continue
        try:
            result.inserted += write(conn, list(events), delivery="spooled")
        except sqlite3.Error as error:
            result.stopped = str(error)
            break
        except Exception:  # noqa: BLE001 -- `write` rolled back; the file is the cause
            result.rejected += spool.reject(path)
            continue
        spool.remove(path)
        result.files += 1
    return result


def _archive(
    conn: sqlite3.Connection, event: HookEvent, store_path: str, *, deadline: float
) -> None:
    """Copy the transcript an ending session names, inside the hook's budget.

    The event is already committed, so nothing here can lose it. A copy that
    does not fit, or a row the store would not take now, leaves the end pending
    for `transcripts.sweep`.
    """

    try:
        transcripts.archive_event(conn, event, store_path=store_path, deadline=deadline)
    except sqlite3.Error:
        pass


def deliver(
    event: HookEvent, *, store_path: str, schema_version: int, occurred_ns: int, now: str
) -> str:
    """Write one event directly and drain a little, or spool it. Returns what happened.

    After a direct write of a session end or subagent stop, the transcript it
    names is archived when the copy fits the hook's budget; see `transcripts`.
    """

    started = time.monotonic()
    directory = spool.directory(store_path)
    try:
        conn = open_light(store_path, schema_version)
    except UnwritableError as refusal:
        if refusal.reason == "protected":
            return refusal.reason
        spool.write(
            directory, event, occurred_ns=occurred_ns, spooled_at=now, reason=refusal.reason
        )
        return refusal.reason
    try:
        try:
            inserted = write(conn, [(event, None)], delivery="direct")
        except sqlite3.Error as error:
            spool.write(
                directory,
                event,
                occurred_ns=occurred_ns,
                spooled_at=now,
                reason=light.reason(error),
            )
            return light.reason(error)
        if inserted:
            if event.kind == "session_start" and sessions.client_family(event.client) == "claude":
                from ..quota import profiles

                profiles.observe(conn)
            _archive(conn, event, store_path, deadline=started + transcripts.HOOK_SECONDS)
        drain(conn, directory, max_files=HOOK_DRAIN_FILES, seconds=HOOK_DRAIN_SECONDS)
        return "direct"
    finally:
        conn.close()
