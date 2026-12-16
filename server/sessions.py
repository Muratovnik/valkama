"""Essential session lifecycle and exact Planning association context.

Historical session events remain stored; current ingestion admits lifecycle only.
"""

from __future__ import annotations

import json
import ntpath
import os
import re
import sqlite3
from collections.abc import Iterable, Mapping

from .hooks import turns
from .projects import project_registry
from .quota import profiles
from .store_identity.metadata import read_store_metadata
from .store_identity.refs import planning_space_entity

# The current contract is docs/product-model.md#work-item-context. The historic
# class value is retained for lifecycle rows so existing durable records keep
# their identity; this is not an analytics or universal stream admission path.
SESSION_EVENT_KINDS = {
    "session_start": "analytics",
    "session_end": "analytics",
    "turn_end": "analytics",
    "attention": "analytics",
}

# A finished turn is a session waiting for its owner, not a finished session --
# clients end a turn many times per session. It rings the inbox, and the next
# sign of work clears it again without anyone acknowledging anything.
WAITING_ATTENTION = "waiting"

#: The one `source` of a session start that starts nothing: the running client
#: compacted its context, and its turn and its subagents go on, in the middle of a
#: turn too. Claude Code and Codex both send it. Every other start is a new run:
#: `startup`, `resume`, `clear`, `fork` and one that names no source, which an
#: earlier client or a value not known here may be. So a reader asking whether the
#: client really started compares with this and with nothing else. It is spelled in
#: `hooks.turns`, which the tool hooks load and which imports nothing.
COMPACTED_START = turns.COMPACTED_START

SESSION_FIELD_LIMITS = {
    "session_id": 128,
    "client": 32,
    "cwd": 512,
    "label": 200,
    "tool": 128,
    "server": 128,
    "status": 64,
}

SESSION_DETAIL_LIMIT = 4096

#: What Claude Code names a folder's transcripts by: its absolute path with every
#: non-alphanumeric character a `-`. A longer name is cut at the limit and given a
#: hash of the whole path, which only the client can compute, so it is compared up to
#: the cut. The drive's letter comes in either case: the extension writes `c--Users-…`.
_NOT_IN_A_PROJECT_NAME = re.compile(r"[^0-9A-Za-z]")
_PROJECT_NAME_LIMIT = 200


def client_family(client: str) -> str:
    """Which client family a recorded client string belongs to.

    Session identity is this domain's word, so the reading of it lives here. It
    sat in the Kernel because the Kernel was the first caller, and the Kernel
    itself never used either of these.
    """

    value = str(client).strip().lower()
    if value.startswith("codex"):
        return "codex"
    if value.startswith("claude"):
        return "claude"
    return "other"


def _session_text(payload: dict, key: str, required: bool = False) -> str:
    value = payload.get("session_id" if key == "session_id" else key, "")
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValueError(f"session event {key} must be a string")
    value = "".join(ch for ch in value.strip() if ch >= " ")
    if required and not value:
        raise ValueError(f"session event {key} is required")
    return value[: SESSION_FIELD_LIMITS.get(key, 256)]


def _work_item_id(conn: sqlite3.Connection, reference: str) -> str | None:
    """The stored identity behind a reference, or nothing when it names none."""

    space_key, _, number = str(reference).partition("-")
    if not number.isdigit():
        return None
    row = conn.execute(
        "SELECT w.work_item_id FROM work_items w"
        " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
        " WHERE p.key = ? AND w.number = ?",
        (space_key, int(number)),
    ).fetchone()
    return str(row[0]) if row is not None else None


def op_ingest_session_event(conn: sqlite3.Connection, payload: dict) -> dict:
    """Store one normalized client event and keep the session row honest.

    In a transaction of its own, or in the caller's when one is open, which the
    caller then commits: a launch writes its session's start with the attempt it
    belongs to, and an attempt's end decides and writes in one.
    """
    if not isinstance(payload, dict):
        raise ValueError("session event must be a JSON object")
    kind = str(payload.get("event", "")).strip()
    if kind not in SESSION_EVENT_KINDS:
        raise ValueError(
            f"unknown session event {kind!r}, use one of {sorted(SESSION_EVENT_KINDS)}"
        )
    session_id = _session_text(payload, "session_id", required=True)
    client = _session_text(payload, "client", required=True)
    cwd = _session_text(payload, "cwd")
    label = _session_text(payload, "label")
    tool = _session_text(payload, "tool")
    server = _session_text(payload, "server")
    status = _session_text(payload, "status")
    launched_item = payload.get("work_item")
    if launched_item is not None and not isinstance(launched_item, str):
        raise ValueError("session event work_item must be a reference")
    detail_value = payload.get("detail")
    if detail_value in (None, ""):
        detail = ""
    else:
        detail = json.dumps(detail_value, ensure_ascii=False, separators=(",", ":"))
        if len(detail) > SESSION_DETAIL_LIMIT:
            detail = json.dumps({"truncated": True}, ensure_ascii=False, separators=(",", ":"))
    klass = SESSION_EVENT_KINDS[kind]

    began = not conn.in_transaction
    try:
        if began:
            conn.execute("BEGIN IMMEDIATE")
        # Events may arrive before session_start (an adapter attached
        # mid-session), so every event may create the row.
        conn.execute(
            "INSERT INTO sessions(id, client, cwd, label) VALUES (?,?,?,?)"
            " ON CONFLICT(id) DO NOTHING",
            (session_id, client, cwd, label),
        )
        updates = ["last_seen = strftime('%Y-%m-%dT%H:%M:%SZ','now')"]
        values: list = []
        for column, value in (("cwd", cwd), ("label", label)):
            if value:
                updates.append(f"{column} = ?")
                values.append(value)
        launched_id = _work_item_id(conn, launched_item) if launched_item else None
        if launched_id is not None:
            # A launched session says which item it serves; an unknown reference is
            # ignored rather than written, so a stale env var cannot corrupt a row.
            updates.append("work_item_id = ?")
            values.append(launched_id)
        if kind == "session_start":
            # A resumed session is alive again: leaving stale attention up
            # would keep ringing the inbox for work that has continued.
            # The new start is also the one authoritative identity boundary:
            # events observed mid-session may create a provisional row, but a
            # fresh reporter must be allowed to correct that stale identity.
            updates.append("client = ?")
            values.append(client)
            updates.append("status = 'active'")
            updates.append("ended_at = NULL")
            updates.append("attention = ''")
            updates.append("attention_seen = 0")
        elif kind == "session_end":
            ended = "failed" if status in ("error", "failed") else "ended"
            # A failed terminal event is authoritative until a fresh explicit
            # session_start reopens the session.  Late clean ends, attention,
            # or stream events must not downgrade it.
            updates.append("status = CASE WHEN status = 'failed' THEN 'failed' ELSE ? END")
            values.append(ended)
            updates.append(
                "ended_at = CASE WHEN status = 'failed' THEN ended_at"
                " ELSE strftime('%Y-%m-%dT%H:%M:%SZ','now') END"
            )
            updates.append("attention = CASE WHEN status = 'failed' THEN 'failed' ELSE ? END")
            values.append(ended)
            updates.append("attention_seen = 0")
        elif kind == "turn_end":
            # Only a live session can be waiting; an ended one keeps the
            # stronger reason it already carries.
            updates.append("attention = CASE WHEN status = 'active' THEN ? ELSE attention END")
            values.append(WAITING_ATTENTION)
            updates.append(
                "attention_seen = CASE WHEN status = 'active' THEN 0 ELSE attention_seen END"
            )
        elif kind == "attention":
            # A terminal status owns its presentation until an explicit new
            # session_start.  In particular a late blocked event cannot hide
            # a failed end.
            updates.append("attention = CASE WHEN status = 'active' THEN ? ELSE attention END")
            values.append(status or "attention")
            updates.append(
                "attention_seen = CASE WHEN status = 'active' THEN 0 ELSE attention_seen END"
            )
        conn.execute(
            f"UPDATE sessions SET {', '.join(updates)} WHERE id = ?",
            (*values, session_id),
        )
        cursor = conn.execute(
            "INSERT INTO session_events(session_id, klass, kind, tool, server, status, detail)"
            " VALUES (?,?,?,?,?,?,?)",
            (session_id, klass, kind, tool, server, status, detail),
        )
        if began:
            conn.commit()
    except Exception:
        if began:
            conn.rollback()
        raise
    if kind == "session_start" and client_family(client) == "claude":
        profiles.observe(conn)
    return {"session": session_id, "event": kind, "klass": klass, "id": cursor.lastrowid}


#: Second precision, the format `sessions.last_seen` has always had. Kept so
#: older builds and every reader still compare these columns as text.
_SECOND = 19


def _second(at: str) -> str:
    """`at` (UTC, `%Y-%m-%dT%H:%M:%S` with any fraction) cut to the stored precision."""

    if len(at) < _SECOND or at[10] != "T":
        raise ValueError(f"session time {at!r} is not a UTC timestamp")
    return at[:_SECOND] + "Z"


def _has_fraction(at: str) -> bool:
    """Whether `at` places its event inside its second, as a hook's time does."""

    return at[_SECOND : _SECOND + 1] == "."


def subagent_session_id(session_id: str, agent_id: str) -> str:
    """The row id of a subagent: its parent session and its own agent id."""

    return f"{session_id}:{agent_id}"


#: SQL over `execution_events e`: a row of session `:session` that arrived at a second
#: before `:since` or later. A row cannot have arrived before it happened, so a read for
#: the rows that happened since a time walks the session's index only over the rows that
#: arrived since a second before it -- for an event written at once, the few of that
#: moment. The second covers the store's clock and the hook's reading a little apart
#: (`turns.arrived_before`).
_ARRIVED_SINCE = (
    "e.session_id = :session AND e.session_id IS NOT NULL"
    f" AND e.id > {turns.arrived_before(':session', ':since')}"
)
#: SQL over `execution_events e`: an event of session `:session` that happened after
#: `:at`, by the event's own time to the millisecond, `:since` being `:at`.
_HAPPENED_AFTER = f"{_ARRIVED_SINCE} AND e.occurred_at > :at"
#: How a row a hook wrote names its source (`identity_source`). Valkama's own rows,
#: a transcript copied or purged among them, carry their own time and are no event
#: of a session's run; a Planning call names its channel and keeps no `occurred_at`.
HOOK_SOURCE = "hook"

#: SQL over `execution_events e`: a hook event that acts on the row of `:agent` of
#: the session, `''` naming the session's own row. The session's own events are
#: those of its own conversation (no agent) and its start and end. A subagent's own
#: events carry its id, except the launch its parent reported and a session start
#: or end, which are the parent's. Each row's transition applies to that row alone
#: (`hooks.ingest`), so only these say where in its run a row stands.
_ACTS_ON_ROW = (
    f"e.identity_source = '{HOOK_SOURCE}' AND CASE WHEN :agent = ''"
    " THEN COALESCE(e.agent_id, '') = '' OR e.kind IN ('session_start', 'session_end')"
    " ELSE e.agent_id = :agent"
    " AND e.kind NOT IN ('agent_launch', 'session_start', 'session_end') END"
)
#: Whether a hook event acting on the row happened after `:at` (`_HAPPENED_AFTER`).
_HAPPENED_LATER = (
    f"SELECT 1 FROM execution_events e WHERE {_HAPPENED_AFTER} AND {_ACTS_ON_ROW} LIMIT 1"
)
#: Whether a hook event of the subagent `:agent`, other than one that happened at `:at`,
#: arrived since `:since` (`_ARRIVED_SINCE`).
_OWN_EVENT_SINCE = (
    f"SELECT 1 FROM execution_events e WHERE {_ARRIVED_SINCE} AND {_ACTS_ON_ROW}"
    " AND e.occurred_at <> :at LIMIT 1"
)


def _happened_later(conn: sqlite3.Connection, session_id: str, at: str, agent_id: str = "") -> bool:
    """Whether an event of this session's own row, or of this subagent's, happened after `at`.

    A subagent's event or a transcript copied in the same second says nothing of where
    the session's own conversation stands, and a copy's time is when it was made.
    """

    found = conn.execute(
        _HAPPENED_LATER, {"session": session_id, "at": at, "since": at, "agent": agent_id}
    )
    return found.fetchone() is not None


def _own_event_known(
    conn: sqlite3.Connection, parent_session_id: str, agent_id: str, at: str, started_at: str
) -> bool:
    """Whether the store holds one of the agent's own events besides the one at `at`.

    Each one the store holds took part in the row's `started_at`, so it happened no
    earlier than that second and arrived no earlier either: only the rows that arrived
    since a second before it are read (`_ARRIVED_SINCE`).
    """

    found = conn.execute(
        _OWN_EVENT_SINCE,
        {
            "session": parent_session_id,
            "agent": agent_id,
            "at": at,
            "since": started_at[:_SECOND],
        },
    )
    return found.fetchone() is not None


def touch(
    conn: sqlite3.Connection,
    session_id: str,
    *,
    client: str,
    at: str,
    cwd: str = "",
    transcript_path: str = "",
    parent_session_id: str = "",
    agent_id: str = "",
    client_version: str = "",
) -> bool:
    """Make sure one session row exists and advance its heartbeat to `at`.

    The one upsert behind every sign of life a session gives -- a hook event,
    and a confirmed tool call -- so all of them agree on what moving a session
    forward means. Runs inside the caller's transaction.

    `last_seen` becomes the later of what it was and `at`, never "now", so
    replaying old events can never make a dead session look live. The answer is
    whether `at` is current: a new row, or not older than the row's
    `last_seen`. Only a current event may change the row's other columns or its
    state; an older one is history.

    `last_seen` keeps the second, so within the second it names the events' own
    times decide: one with milliseconds is history when a hook event of the
    session's own conversation, or its start or end, recorded already happened
    after it. A start drained from the spool after its
    session's end, both in one second, therefore reopens nothing. A time to the
    second alone (a call's) cannot be placed inside its second and stays current.

    A subagent's row (`parent_session_id` and `agent_id` given) is placed by its
    own events alone. Its parent can make it before them, naming it (`name_agent`)
    at a time that says nothing of the agent's run, so its times are no evidence:
    an event is current unless one of the agent's own hook events happened after it,
    a current one sets `last_seen` to its own time, and `started_at` is the
    earliest time any of them gave: the parent's time stands only until the first of
    them is known. The label writes none of the columns an event describes, so one of
    them set says an own event made or moved the row and the store holds it: then the
    rows the session wrote since the agent started are not read to learn that.
    """

    second = _second(at)
    row = conn.execute(
        "SELECT last_seen, started_at,"
        " cwd <> '' OR transcript_path <> '' OR client_version <> '' FROM sessions WHERE id = ?",
        (session_id,),
    ).fetchone()
    described = {
        "cwd": cwd,
        "transcript_path": transcript_path,
        "parent_session_id": parent_session_id,
        "agent_id": agent_id,
        "client_version": client_version,
    }
    if row is None:
        conn.execute(
            "INSERT INTO sessions(id, client, started_at, last_seen, cwd, transcript_path,"
            " parent_session_id, agent_id, client_version) VALUES (?,?,?,?,?,?,?,?,?)",
            (session_id, client, second, second, *described.values()),
        )
        return True
    updates = ["last_seen = MAX(last_seen, ?)"]
    values: list[str] = [second]
    if parent_session_id and agent_id:
        current = not _happened_later(conn, parent_session_id, at, agent_id)
        updates = ["last_seen = ?" if current else "last_seen = MAX(last_seen, ?)"]
        started_at = str(row[1])
        replaces = (
            second > started_at
            and not row[2]
            and not _own_event_known(conn, parent_session_id, agent_id, at, started_at)
        )
        updates.append("started_at = ?" if replaces else "started_at = MIN(started_at, ?)")
        values.append(second)
    else:
        last_seen = str(row[0])
        current = second > last_seen or (
            second == last_seen
            and not (_has_fraction(at) and _happened_later(conn, session_id, at))
        )
    if current:
        for column, value in described.items():
            if value:
                updates.append(f"{column} = ?")
                values.append(value)
    conn.execute(f"UPDATE sessions SET {', '.join(updates)} WHERE id = ?", (*values, session_id))
    return current


def _names_folder(directory: str, folder: str) -> bool:
    """Whether a transcript's directory is the one its client keeps for this folder."""

    name = _NOT_IN_A_PROJECT_NAME.sub("-", folder).casefold()
    if len(name) <= _PROJECT_NAME_LIMIT:
        return directory.casefold() == name
    limit = _PROJECT_NAME_LIMIT
    return len(directory) > limit and directory[:limit].casefold() == name[:limit]


def transcript_folder(transcript_path: str, *folders: str) -> str:
    """Which of these folders or their parents a Claude transcript's directory names.

    The name goes one way only, so it is checked against the folders a session is known
    to have stood in. Its client looks a session up there first and an extension link in
    a window of any other folder starts an empty conversation, so this outranks what a
    session's own record says of its folder.
    """

    # The stored paths may come from a Windows client even when the reader
    # uses POSIX. Interpret each recorded path in its own syntax.
    paths = ntpath if ntpath.splitdrive(transcript_path)[0] else os.path
    directory = paths.basename(paths.dirname(transcript_path))
    if not directory:
        return ""
    for start in folders:
        paths = ntpath if ntpath.splitdrive(start)[0] else os.path
        folder = start
        while folder:
            if _names_folder(directory, folder):
                return folder
            parent = paths.dirname(folder)
            folder = parent if parent != folder else ""
    return ""


def session_folders(row: sqlite3.Row) -> tuple[str, ...]:
    """A session's folder, likeliest first: the one every caller opens it in takes the first usable.

    `opened_folder` says where the last start reported it and `cwd` where its shell stands
    now; a Claude transcript says where it was started, or `/cd` moved it. A Codex rollout
    does not say, and for Codex `cwd` is the session's working directory.
    """

    known = (row["opened_folder"], row["cwd"])
    named = (
        transcript_folder(row["transcript_path"], *known)
        if client_family(row["client"]) == "claude"
        else ""
    )
    return (named, *known)


def session_folder(row: sqlite3.Row) -> str:
    """The folder that places a session: the first of `session_folders` that is not empty."""

    return next((folder for folder in session_folders(row) if folder), "")


_PLACED = (
    "SELECT id, client, opened_folder, cwd, transcript_path FROM sessions"
    " WHERE id IN (SELECT value FROM json_each(?))"
)


def session_places(
    conn: sqlite3.Connection,
    session_ids: Iterable[str],
    listing: project_registry.RegistryResult,
    folders: Mapping[str, str] | None = None,
) -> dict[str, project_registry.FolderPlace | None]:
    """`session_place` of each of these sessions that has a row, by id, in one read.

    `folders` names a folder for a session that has no row or whose row names none, such
    as the folder a Codex thread's rollout names; such a session stands there.
    """

    named = sorted(set(session_ids))
    if not named:
        return {}
    data_scope_id = str(read_store_metadata(conn)["data_scope_id"])
    found = {
        str(row["id"]): session_folder(row) for row in conn.execute(_PLACED, (json.dumps(named),))
    }
    wanted = set(named)
    for session, folder in (folders or {}).items():
        if session in wanted and not found.get(session):
            found[session] = folder
    return {
        session: project_registry.place_of_folder(folder, listing, data_scope_id)
        for session, folder in found.items()
    }


def session_place(
    conn: sqlite3.Connection, session_id: str, listing: project_registry.RegistryResult
) -> project_registry.FolderPlace | None:
    """Where a session stands: `project_registry.place_of_folder` of its `session_folder`.

    For Claude Code that is the folder its transcript names, else `opened_folder`, else
    `cwd`; for Codex `opened_folder`, else `cwd`. None for a session with no row, no folder
    or a folder under no root. This places a session and says nothing of the space its
    work is in, which `session_context` reads from the items linked to it.
    """

    return session_places(conn, (session_id,), listing).get(session_id)


def record_place(
    conn: sqlite3.Connection,
    session_id: str,
    *,
    opened_in: str,
    opened_host: str,
    opened_folder: str,
    host_session_id: str,
    current: bool,
    keep_folder: bool = False,
) -> None:
    """Say where a session start found its session open, inside the caller's transaction.

    A start is the one event that says where a session now is, so a current
    one replaces all four columns, the empty ones too: an id Desktop gave the
    session, left behind after it moved to VS Code, would send it back to
    Desktop. A start that is history (`current` is `touch`'s answer for it)
    places only a row that has no place yet: it waited in the spool while a
    later event went in directly, and nothing newer says where the session is.

    `keep_folder` is for a start inside a run that goes on: it reports where the shell
    has got to, which says nothing of where the session was started, so a folder the row
    has stands.
    """

    conn.execute(
        "UPDATE sessions SET opened_in = ?, opened_host = ?,"
        " opened_folder = CASE WHEN ? AND opened_folder <> '' THEN opened_folder ELSE ? END,"
        " host_session_id = ? WHERE id = ? AND (? OR (opened_in = '' AND opened_host = ''"
        " AND opened_folder = '' AND host_session_id = ''))",
        (
            opened_in,
            opened_host,
            keep_folder,
            opened_folder,
            host_session_id,
            session_id,
            current,
        ),
    )


def note_opened_in(conn: sqlite3.Connection, session_id: str, opened_in: str) -> None:
    """Move how a session is open after a confirmed call reported it, inside the caller's transaction.

    A client can resume a session without a session start, so the call is then
    the only report. It names how the session is open and not in what, so the
    other place columns stay as the last start left them.
    """

    conn.execute(
        "UPDATE sessions SET opened_in = ? WHERE id = ? AND opened_in != ?",
        (opened_in, session_id, opened_in),
    )


def name_agent(
    conn: sqlite3.Connection,
    parent_session_id: str,
    agent_id: str,
    *,
    client: str,
    at: str,
    label: str | None,
    completed: bool = False,
) -> None:
    """Say what an agent was started for, inside the caller's transaction.

    The parent reports this, not the agent, so it moves none of the agent's
    times: a foreground agent's call answers after its stop, and that answer is
    not a sign of its life. It holds whatever the order, because a label says
    the same thing however late it arrives: a spooled launch delivered after the
    agent's own events still names it. A row the agent's own events have not made
    yet is made here, and the first of them finds it. Its times are then the
    launch's, which say nothing of the agent's run: `touch` places the row by the
    agent's own events, so a start and a stop the spool delivers after the label
    still say when it ran and that it ended.

    A call that answered `completed` says one more thing: by `at` the agent had
    stopped. A row made here for it is therefore made ended, at `at`, and a start of
    the agent that happened before `at` reopens nothing (`answered_stopped_after`). A
    row that exists and still runs ends at `at` too, unless one of the agent's own
    events happened after the answer: its stop was lost or is still in the spool, and
    a stop delivered later still says when it ended. An agent continued after the
    answer runs on. A background launch says the agent runs, and its row is made active.
    """

    row_id = subagent_session_id(parent_session_id, agent_id)
    row = conn.execute("SELECT status FROM sessions WHERE id = ?", (row_id,)).fetchone()
    if row is not None:
        if label:
            conn.execute("UPDATE sessions SET label = ? WHERE id = ?", (label, row_id))
        if (
            completed
            and row[0] == "active"
            and not _happened_later(conn, parent_session_id, at, agent_id)
        ):
            transition(conn, row_id, "end", at=at)
        return
    second = _second(at)
    conn.execute(
        "INSERT INTO sessions(id, client, started_at, last_seen, label, parent_session_id,"
        " agent_id) VALUES (?,?,?,?,?,?,?)",
        (row_id, client, second, second, label or "", parent_session_id, agent_id),
    )
    if completed:
        transition(conn, row_id, "end", at=at)


#: Whether the Agent call that started `:agent` of session `:session` answered
#: `completed` after `:at` (`_HAPPENED_AFTER`).
_ANSWERED_STOPPED_AFTER = (
    f"SELECT 1 FROM execution_events e WHERE {_HAPPENED_AFTER}"
    " AND e.kind = 'agent_launch' AND e.agent_id = :agent"
    f" AND e.reason = '{turns.LAUNCH_COMPLETED}'"
    " LIMIT 1"
)


def answered_stopped_after(
    conn: sqlite3.Connection, parent_session_id: str, agent_id: str, at: str
) -> bool:
    """Whether the agent's own call answered, after `at`, that the agent had stopped.

    A start of the agent that happened before such an answer opened a run that was
    over when the answer came, however late the spool delivers it: it reopens nothing.
    """

    found = conn.execute(
        _ANSWERED_STOPPED_AFTER,
        {"session": parent_session_id, "agent": agent_id, "at": at, "since": at},
    )
    return found.fetchone() is not None


def resume(conn: sqlite3.Connection, session_id: str, *, at: str) -> bool:
    """Make an `ended` session `active` again because it acted after its end.

    A client can resume an ended session without a new `SessionStart` and go
    on writing. Its confirmed write calls are the only evidence, and without
    this the session would read `ended` -- its claims `stale` -- while it works,
    until a lease expiry past their grace released them. Only a write the
    client proved, made now, may call this: a drained or replayed hook event is
    history and never brings a session back. A `failed` session stays failed
    until an explicit start, and an end not older than `at` stands. Runs inside
    the caller's transaction; the answer is whether the row changed.
    """

    cursor = conn.execute(
        "UPDATE sessions SET status = 'active', ended_at = NULL, attention = '',"
        " attention_seen = 0 WHERE id = ? AND status = 'ended'"
        " AND ended_at IS NOT NULL AND ended_at < ?",
        (session_id, _second(at)),
    )
    return cursor.rowcount > 0


#: What a lifecycle transition does to a session row. A terminal status stays
#: until an explicit start: a late end, turn or notification cannot downgrade a
#: `failed` session or bring an ended one back, and only a live session can be
#: waiting or blocked. A compaction (`COMPACTED_START`) shows the client is running,
#: and it answers nothing: what a live session waits for from a person still stands.
_TRANSITIONS = {
    "start": "status = 'active', ended_at = NULL, attention = '', attention_seen = 0, client = ?",
    "compacted": (
        "attention = CASE WHEN status = 'active' THEN attention ELSE '' END,"
        " attention_seen = CASE WHEN status = 'active' THEN attention_seen ELSE 0 END,"
        " status = 'active', ended_at = NULL, client = ?"
    ),
    "end": (
        "ended_at = CASE WHEN status = 'failed' THEN ended_at ELSE ? END,"
        " attention = CASE WHEN status = 'failed' THEN 'failed' ELSE 'ended' END,"
        " attention_seen = 0,"
        " status = CASE WHEN status = 'failed' THEN 'failed' ELSE 'ended' END"
    ),
    "waiting": (
        f"attention = CASE WHEN status = 'active' THEN '{WAITING_ATTENTION}' ELSE attention END,"
        " attention_seen = CASE WHEN status = 'active' THEN 0 ELSE attention_seen END"
    ),
    "blocked": (
        "attention = CASE WHEN status = 'active' THEN 'blocked' ELSE attention END,"
        " attention_seen = CASE WHEN status = 'active' THEN 0 ELSE attention_seen END"
    ),
    "working": "attention = CASE WHEN status = 'active' THEN '' ELSE attention END",
}


def transition(
    conn: sqlite3.Connection, session_id: str, name: str, *, at: str, client: str = ""
) -> None:
    """Apply one lifecycle transition to an existing row, inside the caller's transaction.

    The caller decides whether the event is current (see `touch`); this only
    knows what each transition means.
    """

    if name not in _TRANSITIONS:
        raise ValueError(f"unknown session transition {name!r}")
    if name in ("start", "compacted"):
        parameters: tuple[str, ...] = (client,)
    elif name == "end":
        parameters = (_second(at),)
    else:
        parameters = ()
    conn.execute(
        f"UPDATE sessions SET {_TRANSITIONS[name]} WHERE id = ?", (*parameters, session_id)
    )


def _session_associations(
    conn: sqlite3.Connection,
    session_id: str,
    explicit_work_item: str | None = None,
) -> dict:
    """The work items and spaces explicitly associated with one session.

    A session may be linked from more than one item. Links inside one space are
    still an exact association, but links spanning spaces are unsafe to resolve:
    picking the newest ref would silently cross-map a global row.
    """

    references: list[str] = []
    if explicit_work_item:
        references.append(str(explicit_work_item))
    for ref in conn.execute(
        "SELECT p.key || '-' || w.number AS reference FROM work_item_refs r"
        " JOIN work_items w ON w.work_item_id = r.work_item_id"
        " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
        " WHERE r.kind = 'session' AND r.value = ? ORDER BY r.id",
        (session_id,),
    ).fetchall():
        reference = str(ref["reference"] if isinstance(ref, sqlite3.Row) else ref[0])
        if reference not in references:
            references.append(reference)
    if not references:
        return _no_association()

    placeholders = ",".join("?" for _ in references)
    rows = conn.execute(
        "SELECT p.key || '-' || w.number AS reference, p.planning_space_id, p.key AS space"
        " FROM work_items w JOIN planning_spaces p"
        " ON p.planning_space_id = w.planning_space_id"
        f" WHERE p.key || '-' || w.number IN ({placeholders})",
        tuple(references),
    ).fetchall()
    found = {str(row["reference"]): row for row in rows}
    associations = [found[reference] for reference in references if reference in found]
    spaces: list[tuple[str, str]] = []
    for row in associations:
        pair = (str(row["planning_space_id"]), str(row["space"]))
        if pair not in spaces:
            spaces.append(pair)
    if len(spaces) > 1:
        return {
            "status": "ambiguous",
            "resource_ref": None,
            "work_item": None,
            "work_items": [str(row["reference"]) for row in associations],
        }
    if not spaces:
        return _no_association()
    _, space_key = spaces[0]
    resource_ref = planning_space_entity(
        {
            "data_scope_id": read_store_metadata(conn)["data_scope_id"],
            "space_key": space_key,
        }
    )
    return {
        "status": "mapped",
        "resource_ref": resource_ref,
        "work_item": str(associations[-1]["reference"]) if associations else None,
        "work_items": [str(row["reference"]) for row in associations],
    }


def _no_association() -> dict:
    return {
        "status": "missing",
        "resource_ref": None,
        "work_item": None,
        "work_items": [],
    }


def _session_root_context(
    resource_ref: object | None, cwd: str, *, ambiguous: bool = False
) -> dict:
    if not ambiguous:
        return project_registry.session_space_context(resource_ref, cwd)
    observed = str(cwd or "")
    return {
        "resource_ref": None,
        "status": "ambiguous",
        "canonical_root": None,
        "effective_cwd": "",
        "session_cwd": observed,
        "source": "session_association",
        "reason": "session is linked across planning spaces; an exact root is refused",
        "fallback": False,
    }


def session_context(conn: sqlite3.Connection, value: str) -> dict:
    """Resolve one exact/prefix session and the space its work item names.

    The space is never inferred from the current page, client name, or cwd.
    Prefixes are accepted for compatibility only when they identify one row;
    an ambiguous prefix is a typed failure.
    """

    text = str(value or "").strip()
    if not text:
        raise ValueError("a session value is required")
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = conn.execute(
        "SELECT s.id, s.client, s.cwd, s.opened_folder, s.transcript_path, s.status,"
        " s.last_seen,"
        " (SELECT p.key || '-' || w.number FROM work_items w"
        "  JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
        "  WHERE w.work_item_id = s.work_item_id) AS work_item"
        " FROM sessions s WHERE s.id = ? OR s.id LIKE ? ESCAPE '\\'"
        " ORDER BY (s.id = ?) DESC, s.last_seen DESC LIMIT 2",
        (text, escaped + "%", text),
    ).fetchall()
    exact = [row for row in rows if row["id"] == text]
    if not exact and len(rows) > 1:
        return {
            "kind": "session",
            "value": text,
            "resolved": False,
            "status": "ambiguous",
            "detail": "session prefix is ambiguous: several observed sessions match",
        }
    if not rows:
        return {
            "kind": "session",
            "value": text,
            "resolved": False,
            "status": "missing",
            "detail": "no observed session matches this id",
        }
    row = exact[0] if exact else rows[0]
    folders = [folder for folder in session_folders(row) if folder]
    folder = next((folder for folder in folders if os.path.isdir(folder)), "".join(folders[:1]))
    scope = _session_associations(conn, row["id"], row["work_item"])
    ambiguous_scope = scope["status"] == "ambiguous"
    root = _session_root_context(scope["resource_ref"], row["cwd"], ambiguous=ambiguous_scope)
    if ambiguous_scope:
        return {
            "kind": "session",
            "value": text,
            "resolved": False,
            "status": "ambiguous",
            "detail": "session is linked across planning spaces; its space is ambiguous",
            "session": row["id"],
            "client": row["client"],
            "client_family": client_family(row["client"]),
            "cwd": row["cwd"],
            "session_cwd": row["cwd"],
            "session_folder": folder,
            "work_item": None,
            "space_root": root,
            "at": row["last_seen"],
        }
    return {
        "kind": "session",
        "value": text,
        "resolved": True,
        "session": row["id"],
        "client": row["client"],
        "client_family": client_family(row["client"]),
        "cwd": row["cwd"],
        "session_cwd": row["cwd"],
        "session_folder": folder,
        "status": row["status"],
        "work_item": scope["work_item"],
        "space_root": root,
        "detail": f"{row['client']} · {row['status']} · {row['cwd'] or 'no directory'}",
        "at": row["last_seen"],
    }
