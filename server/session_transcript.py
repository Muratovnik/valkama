"""Serve the selected local session only, never a file supplied by the browser."""

from __future__ import annotations

import os
import re
import sqlite3
import stat
from collections.abc import Collection, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from typing import BinaryIO

from . import sessions, transcript_find, transcript_replies, transcript_roots, utc_time
from .executions import drivers
from .executions.drivers import codex_transcript
from .hooks.normalize import normalize_path
from .planning import agents, calls, leases, live_work
from .telemetry.cache import FileIdentity, file_identity
from .transcript_window import MAX_ANCESTORS, MAX_LINE, Source, StaleError, Window, record

_MAX_HEADER = 2 * 1024 * 1024
#: How much of a journal's end is searched for a finished command.
_COMMANDS_TAIL = 8 * 1024 * 1024
#: How much of a message its beginning is: two lines of the widest window, and to spare.
_BEGINNING = 600
#: How many journals' last messages are kept. A page of turn results names 25 sessions.
_REMEMBERED = 256
_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
_FIELDS = {
    "session_id",
    "agent_id",
    "client",
    "before",
    "after",
    "detail",
    "via",
    "progress",
    "children",
    "replies",
    "find",
}
_SESSION = (
    "SELECT id, client, status, transcript_path, parent_session_id, agent_id"
    " FROM sessions WHERE id = ?"
)


class InvalidQueryError(ValueError):
    """The request is ambiguous or asks for a parameter this route does not accept."""


def _query(parameters: Mapping[str, list[str]]) -> dict[str, str]:
    if set(parameters) - _FIELDS or any(len(values) != 1 for values in parameters.values()):
        raise InvalidQueryError
    fields = {k: v[0] for k, v in parameters.items()}
    if not _ID.fullmatch(fields.get("session_id", "")):
        raise InvalidQueryError
    if "agent_id" in fields and not _ID.fullmatch(fields["agent_id"]):
        raise InvalidQueryError
    if "client" in fields and not _ID.fullmatch(fields["client"]):
        raise InvalidQueryError
    if len(fields.keys() & {"before", "after", "detail"}) > 1:
        raise InvalidQueryError
    if "children" in fields and (
        fields["children"] != "1" or fields.keys() & {"before", "detail", "progress"}
    ):
        raise InvalidQueryError
    if "replies" in fields and (
        fields["replies"] != "1"
        or fields.keys() & {"before", "after", "detail", "progress", "children"}
    ):
        raise InvalidQueryError
    if "find" in fields and fields.keys() - {"session_id", "agent_id", "client", "via", "find"}:
        raise InvalidQueryError
    if "progress" in fields and (
        fields["progress"] not in ("tools", "signal")
        or (fields["progress"] == "tools" and "agent_id" not in fields)
        or fields.keys() & {"before", "after", "detail", "via"}
    ):
        raise InvalidQueryError
    if "via" in fields:
        if "agent_id" not in fields or len(fields["via"]) > MAX_ANCESTORS * 129:
            raise InvalidQueryError
        chain = fields["via"].split(",")
        if len(chain) > MAX_ANCESTORS or not all(_ID.fullmatch(parent) for parent in chain):
            raise InvalidQueryError
        route = [*chain, fields["session_id"], fields["agent_id"]]
        if len(set(route)) != len(route):
            raise InvalidQueryError
    if any(not value or len(value) > 256 for key, value in fields.items() if key != "via"):
        raise InvalidQueryError
    return fields


def _local(path: str) -> str | None:
    """Check the recorded spelling and the resolved path, also before looking for a child."""

    raw = normalize_path(path)
    if not os.path.isabs(raw) or "\0" in raw or ".." in Path(raw).parts:
        return None
    roots = transcript_roots.read_roots()
    if not transcript_roots.readable(raw, roots):
        return None
    if raw.startswith(("\\\\", "//")) and not roots:
        return None
    if os.name == "nt" and ":" in os.path.splitdrive(raw)[1]:
        return None
    canonical = os.path.realpath(raw)
    if not transcript_roots.readable(canonical, tuple(os.path.realpath(p) for p in roots)):
        return None
    if os.path.normcase(canonical) != os.path.normcase(os.path.abspath(raw)):
        return None
    return canonical


def _source_path(
    driver: drivers.ExecutionDriver, path: str, session: str, agent: str | None
) -> str:
    local = _local(path)
    if (
        not local
        or not local.endswith(".jsonl")
        or not driver.transcript_filename(local, session_id=session, agent_id=agent)
    ):
        raise ValueError
    return local


def _root_path(conn: sqlite3.Connection, row: sqlite3.Row, driver: drivers.ExecutionDriver) -> str:
    """Older hooks could leave the child's filename on the root until its next event."""
    root, path = row["id"], row["transcript_path"]
    if not driver.transcript_filename(path, session_id=root):
        # Only recover a misfiled child journal. Never search for an alternative
        # to a missing, denied or damaged source. Both events must be this
        # client's own reports. The normal path and header checks still apply.
        criteria = (
            " FROM execution_events WHERE session_id=? AND client=?"
            " AND identity_source=? AND identity_state=?"
        )
        values = (root, driver.capabilities().client, sessions.HOOK_SOURCE, calls.CONFIRMED)
        child = conn.execute(
            "SELECT agent_id"
            + criteria
            + " AND agent_id <> '' AND transcript_path=? ORDER BY id DESC LIMIT 1",
            (*values, path),
        ).fetchone()
        if not child or not driver.transcript_filename(path, session_id=root, agent_id=child[0]):
            raise ValueError
        own = conn.execute(
            "SELECT transcript_path"
            + criteria
            + " AND COALESCE(agent_id,'')='' AND transcript_path <> ''"
            " AND kind NOT IN ('subagent_start','subagent_stop')"
            " ORDER BY occurred_at DESC, id DESC LIMIT 1",
            values,
        ).fetchone()
        if not own:
            raise ValueError
        path = own[0]
    return _source_path(driver, path, root, None)


def _child_row(
    conn: sqlite3.Connection, parent: str, agent: str, client: str
) -> sqlite3.Row | None:
    child = conn.execute(_SESSION, (sessions.subagent_session_id(parent, agent),)).fetchone()
    if child and (
        child["parent_session_id"] != parent
        or child["agent_id"] != agent
        or sessions.client_family(child["client"]) != client
    ):
        raise ValueError
    return child


def _root_source(conn: sqlite3.Connection, root: str, requested: str | None) -> tuple[Source, str]:
    row = conn.execute(_SESSION, (root,)).fetchone()
    if row is None or row["parent_session_id"] or not row["transcript_path"]:
        raise ValueError
    client = sessions.client_family(row["client"])
    if client not in drivers.CLIENTS:
        raise ValueError
    if requested and requested.lower() not in {client, row["client"].lower()}:
        raise ValueError
    driver = drivers.driver_for(client)
    path = _root_path(conn, row, driver)
    return Source(root, None, path, driver, row["status"] == "active"), row["transcript_path"]


def _child_path(parent: Source, agent: str, child: sqlite3.Row | None, recorded: str) -> str:
    """Use the same file candidates for a card and a link inside the conversation."""
    driver = parent.driver
    thread = parent.agent or parent.session
    saved = child["transcript_path"] if child else ""
    if (
        child
        and not saved
        and driver.transcript_filename(recorded, session_id=thread, agent_id=agent)
    ):
        # A previous hook left this name on the root, without a path on the
        # child. _root_path has already checked the corresponding event pair.
        saved = recorded
    candidate = saved or driver.subagent_transcript_path(
        parent.path, session_id=thread, agent_id=agent
    )
    if not candidate:
        raise ValueError
    return _source_path(driver, candidate, thread, agent)


def _resolve(conn: sqlite3.Connection, fields: dict[str, str]) -> Source:
    ancestors = tuple(fields["via"].split(",")) if "via" in fields else ()
    parents = (*ancestors, fields["session_id"])
    root = parents[0]
    source, recorded = _root_source(conn, root, fields.get("client"))
    if "agent_id" not in fields:
        if "progress" in fields and not source.live:
            raise ValueError
        return source
    driver = source.driver
    client = driver.capabilities().client
    children = (*parents[1:], fields["agent_id"])
    for index, (parent, agent) in enumerate(zip(parents, children, strict=True)):
        # A browser's list of ids is only a route. Reopen each native source
        # and verify identity at every hop, including after process restart.
        child = _child_row(conn, parent, agent, client)
        # Native thread hooks group even nested runs under the root. Their
        # header still has to name the immediate parent in the requested chain.
        if child is None and parent != root and driver.transcript_scope({})[0] != "record":
            child = _child_row(conn, root, agent, client)
        if "progress" in fields and (not child or child["status"] != "active" or not source.live):
            raise ValueError
        with _verified(source):
            pass
        path = _child_path(source, agent, child, recorded)
        live = child["status"] == "active" if child else source.live
        source = Source(parent, agent, path, driver, live, ancestors=parents[:index])
    return source


def _record_scope(source: Source, handle: BinaryIO) -> tuple[str, int | None] | None:
    target = (source.session, source.agent)
    first = handle.readline(MAX_LINE + 1)
    first_row = record(first) or {}
    scope = source.driver.transcript_scope(first_row)
    if source.driver.transcript_identity(first_row) == target:
        return scope
    remaining = max(0, MAX_LINE - len(first))
    for _ in range(63):
        if not remaining:
            break
        raw = handle.readline(remaining)
        if not raw:
            break
        remaining -= len(raw)
        row = record(raw)
        if row and source.driver.transcript_identity(row) == target:
            return scope
    # Claude forks can copy an arbitrarily long prefix from the previous
    # session. Its newest own records can prove identity without walking it.
    size = os.fstat(handle.fileno()).st_size
    start = max(0, size - MAX_LINE)
    handle.seek(max(0, start - 1))
    aligned = not start or handle.read(1) == b"\n"
    tail = handle.read(size - start).split(b"\n")
    if not aligned:
        tail = tail[1:]
    for raw in reversed(tail[-64:]):
        row = record(raw)
        if row and source.driver.transcript_identity(row) == target:
            return scope
    return None


@contextmanager
def _opened(path: str) -> Iterator[BinaryIO]:
    expected = os.stat(path, follow_symlinks=False)
    if not stat.S_ISREG(expected.st_mode) or expected.st_nlink != 1:
        raise ValueError
    with open(path, "rb") as handle:
        actual = os.fstat(handle.fileno())
        if not os.path.samestat(actual, expected):
            raise ValueError
        yield handle


def _header(handle: BinaryIO) -> dict:
    # Only the first session_meta is canonical. Its separate identity budget
    # does not enlarge message pages or tool details.
    return record(handle.readline(_MAX_HEADER + 1), limit=_MAX_HEADER) or {}


def _through_root(conn: sqlite3.Connection, source: Source, parent: str) -> Source:
    """Verify all missing links of a flat card address, back to its already verified root."""
    root, agent, driver = source.session, source.agent, source.driver
    client = driver.capabilities().client
    if not agent or source.ancestors or not _child_row(conn, root, agent, client):
        raise ValueError
    anchor, recorded = _root_source(conn, root, client)
    chain: list[str] = []
    current = parent
    while current != root:
        if len(chain) >= MAX_ANCESTORS or current in chain or current == agent:
            raise ValueError
        row = _child_row(conn, root, current, client)
        path = _child_path(anchor, current, row, recorded)
        with _opened(path) as handle:
            identity = driver.transcript_identity(_header(handle))
        if not identity or identity[1] != current:
            raise ValueError
        chain.append(current)
        current = identity[0]
    return replace(source, session=parent, ancestors=(root, *reversed(chain[1:])))


@contextmanager
def _verified(
    source: Source, conn: sqlite3.Connection | None = None
) -> Iterator[tuple[Source, BinaryIO]]:
    with _opened(source.path) as handle:
        if source.driver.transcript_scope({})[0] == "record":
            scope = _record_scope(source, handle)
        else:
            first = _header(handle)
            identity = source.driver.transcript_identity(first)
            if identity != (source.session, source.agent):
                if conn is None or not identity or identity[1] != source.agent:
                    raise ValueError
                source = _through_root(conn, source, identity[0])
            scope = source.driver.transcript_scope(first)
        if scope is None:
            raise ValueError
        visibility, start_ordinal = scope
        yield (
            replace(
                source, thread_only=(visibility == "thread"), first_owned_ordinal=start_ordinal
            ),
            handle,
        )


def command_exits(
    conn: sqlite3.Connection, session: str, agent: str, calls: Collection[str]
) -> dict[str, int]:
    """The exit codes of these Codex calls, from the end of the journal the session reported.

    A call the end does not hold, one with two different codes and one whose record is not
    of the known shape are left out: their outcome stays unknown.
    """

    fields = {"session_id": session, "client": "codex"} | ({"agent_id": agent} if agent else {})
    found: dict[str, set[int | None]] = {}
    try:
        with _verified(_resolve(conn, fields), conn) as (_, handle):
            start = max(0, os.fstat(handle.fileno()).st_size - _COMMANDS_TAIL)
            handle.seek(start)
            lines = handle.read(_COMMANDS_TAIL).split(b"\n")
    except OSError, ValueError, TypeError, RecursionError, OverflowError:
        return {}
    for line in lines[1:] if start else lines:
        if b'"CommandExecution"' not in line:
            continue
        finished = codex_transcript.command_exit(record(line) or {})
        if finished and finished[0] in calls:
            found.setdefault(finished[0], set()).add(finished[1])
    return {
        call: code
        for call, codes in found.items()
        if len(codes) == 1
        for code in codes
        if code is not None
    }


_messages: dict[str, tuple[FileIdentity, str | None]] = {}


#: The rows of a table a message opens with. Run together in a line they say nothing.
_OPENING_TABLE = re.compile(r"(?:[ \t]*\|[^\n]*(?:\n|$))+\s*")


def _beginning(text: str) -> str | None:
    """The start of a message, printable, with its line breaks; cut at a word, «…» after it.

    A message that opens with a table begins with the words after it, if it has any.
    """

    clean = "".join(sign if sign.isprintable() or sign == "\n" else " " for sign in text).strip()
    if clean.startswith("|"):
        clean = _OPENING_TABLE.sub("", clean, count=1) or clean
    if len(clean) <= _BEGINNING:
        return clean or None
    kept = clean[:_BEGINNING]
    words = kept.rsplit(None, 1)[0]
    # One unbroken word, such as an address, is cut where it stands.
    return (words if len(words) > _BEGINNING // 2 else kept) + "…"


def last_message(conn: sqlite3.Connection, session: str) -> str | None:
    """How the answer that ended this session's latest turn begins; None with none to read.

    A journal that has not changed is not read again: the list this is for is read often.
    """

    try:
        source = _resolve(conn, {"session_id": session})
        identity = file_identity(os.stat(source.path))
        known = _messages.get(source.path)
        if known is not None and known[0] == identity:
            return known[1]
        with _verified(source, conn) as (verified, handle):
            message = _beginning(Window(verified, handle).last_message())
        # A turn that has written past what is searched has not taken back the last answer.
        if message is None and known is not None and known[0][:2] == identity[:2]:
            message = known[1]
    except OSError, ValueError, TypeError, RecursionError, OverflowError, StaleError:
        return None
    if len(_messages) >= _REMEMBERED and source.path not in _messages:
        _messages.clear()
    _messages[source.path] = identity, message
    return message


def _children(conn: sqlite3.Connection, source: Source) -> list[dict]:
    """The conversation may start many pages after an agent was launched."""
    client = source.driver.capabilities().client
    # A per-record agent id is local to the root session. It cannot identify
    # another session to look up, even when its spelling happens to match.
    if source.agent and source.driver.transcript_scope({})[0] == "record":
        return []
    parent = source.agent or source.session
    chain = (*source.ancestors, source.session) if source.agent else ()
    if len(chain) > MAX_ANCESTORS:
        return []
    children = []
    for row in agents.session_children(conn, parent, client):
        agent = row.pop("agent_id")
        if not _ID.fullmatch(agent) or agent == parent or agent in chain:
            continue
        target = {"session_id": parent, "agent_id": agent, "client": client}
        if chain:
            target["via"] = ",".join(chain)
        children.append({"target": target, **row})
    return children


def _empty(state: str) -> dict:
    return {
        "state": state,
        "entries": [],
        "before": None,
        "after": "",
        "live": False,
        "has_newer": False,
        "skipped": 0,
    }


def _signal(window: Window) -> dict:
    """When this live session or subagent last wrote to its journal, and its latest call.

    The time is the file's, as `agents` reads a subagent's last sign. A session's own
    `last_seen` says less: its subagents' hooks move it while its own turn hangs.
    `silent` is `live_work`'s limit past which a turn, or a subagent, no longer runs.
    """

    now = int(leases.utc_now().timestamp() * 1_000_000_000)
    limit = live_work.SUBAGENT_SILENT if window.source.agent else live_work.TURN_SILENT
    return {
        "state": "ready",
        "at": utc_time.timestamp(window.modified),
        "tool": window.last_tool(),
        "silent": now - window.modified > limit.total_seconds() * 1_000_000_000,
    }


def read(
    conn: sqlite3.Connection,
    parameters: Mapping[str, list[str]],
    *,
    continuation: bool = False,
    finals: bool = False,
) -> tuple[int, dict]:
    """Resolve both the client and the file again for every page, poll or detail."""

    fields = _query(parameters)
    missing = (
        (404, {"error": {"code": "unavailable"}})
        if "detail" in fields
        else (200, _empty("unavailable"))
    )
    if "replies" in fields:
        missing = 200, {"state": "unavailable", "replies": []}
    if "find" in fields:
        missing = 200, {"state": "unavailable", "matches": [], "total": 0}
    if "progress" in fields:
        missing = 200, {"state": "unavailable", "tools": []}
        if fields["progress"] == "signal":
            missing = 200, {"state": "unavailable", "at": None, "tool": None, "silent": False}
    try:
        source = _resolve(conn, fields)
        with _verified(source, conn) as (verified, handle):
            window = Window(verified, handle, continuation=continuation, finals=finals)
            if "replies" in fields:
                return 200, {"state": "ready", "replies": transcript_replies.replies(window)}
            if "find" in fields:
                return 200, {"state": "ready", **transcript_find.find(window, fields["find"])}
            if "progress" in fields:
                signal = fields["progress"] == "signal"
                return 200, _signal(window) if signal else window.progress()
            if "detail" in fields:
                return 200, window.detail(fields["detail"])
            page = window.page(fields.get("before", ""), fields.get("after", ""))
            # Tabs opened before an upgrade validate the page against a closed schema.
            if "children" in fields:
                page["children"] = _children(conn, verified)
            return 200, page
    except StaleError:
        return (
            missing
            if fields.keys() & {"detail", "progress", "replies", "find"}
            else (200, _empty("reset"))
        )
    except OSError, ValueError, TypeError, RecursionError, OverflowError:
        # An inaccessible source and a path that was never known look alike.
        return missing
