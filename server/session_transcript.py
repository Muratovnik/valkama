"""Serve the selected local session only, never a file supplied by the browser."""

from __future__ import annotations

import os
import re
import sqlite3
import stat
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from typing import BinaryIO

from . import sessions, transcript_roots
from .executions import drivers
from .hooks.normalize import normalize_path
from .planning import agents
from .transcript_window import MAX_ANCESTORS, MAX_LINE, Source, StaleError, Window, record

_MAX_HEADER = 2 * 1024 * 1024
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
    if "progress" in fields and (
        fields["progress"] != "tools"
        or "agent_id" not in fields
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


def _resolve(conn: sqlite3.Connection, fields: dict[str, str]) -> Source:
    ancestors = tuple(fields["via"].split(",")) if "via" in fields else ()
    parents = (*ancestors, fields["session_id"])
    root = parents[0]
    row = conn.execute(_SESSION, (root,)).fetchone()
    if row is None or row["parent_session_id"] or not row["transcript_path"]:
        raise ValueError
    client = sessions.client_family(row["client"])
    if client not in drivers.CLIENTS:
        raise ValueError
    if "client" in fields and fields["client"].lower() not in {client, row["client"].lower()}:
        raise ValueError
    driver = drivers.driver_for(client)
    path = _source_path(driver, row["transcript_path"], root, None)
    source = Source(root, None, path, driver, row["status"] == "active")
    if "agent_id" not in fields:
        return source
    children = (*parents[1:], fields["agent_id"])
    for index, (parent, agent) in enumerate(zip(parents, children, strict=True)):
        # A browser's list of ids is only a route. Reopen each native source
        # and verify identity at every hop, including after process restart.
        key = sessions.subagent_session_id(parent, agent)
        child = conn.execute(_SESSION, (key,)).fetchone()
        if child and (
            child["parent_session_id"] != parent
            or child["agent_id"] != agent
            or sessions.client_family(child["client"]) != client
        ):
            raise ValueError
        if "progress" in fields and (not child or child["status"] != "active" or not source.live):
            raise ValueError
        with _verified(source):
            pass
        saved = child["transcript_path"] if child else ""
        candidate = saved or driver.subagent_transcript_path(
            source.path, session_id=parent, agent_id=agent
        )
        if not candidate:
            raise ValueError
        path = _source_path(driver, candidate, parent, agent)
        live = child["status"] == "active" if child else source.live
        source = Source(parent, agent, path, driver, live, ancestors=parents[:index])
    return source


def _source_scope(source: Source, handle: BinaryIO) -> tuple[str, int | None] | None:
    target = (source.session, source.agent)
    # A Codex session header can include long instructions. Its separate
    # identity budget does not enlarge message pages or tool details.
    header_limit = MAX_LINE if source.driver.transcript_scope({})[0] == "record" else _MAX_HEADER
    first = handle.readline(header_limit + 1)
    first_row = record(first, limit=header_limit) or {}
    scope = source.driver.transcript_scope(first_row)
    if scope[0] != "record":
        # A Codex rollout's first session_meta is canonical. A copied header
        # later in the file cannot establish the file's identity.
        return scope if source.driver.transcript_identity(first_row) == target else None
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
def _verified(source: Source) -> Iterator[tuple[Source, BinaryIO]]:
    expected = os.stat(source.path, follow_symlinks=False)
    if not stat.S_ISREG(expected.st_mode) or expected.st_nlink != 1:
        raise ValueError
    with open(source.path, "rb") as handle:
        actual = os.fstat(handle.fileno())
        if not os.path.samestat(actual, expected):
            raise ValueError
        scope = _source_scope(source, handle)
        if scope is None:
            raise ValueError
        visibility, start_ordinal = scope
        yield (
            replace(
                source, thread_only=(visibility == "thread"), first_owned_ordinal=start_ordinal
            ),
            handle,
        )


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


def read(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> tuple[int, dict]:
    """Resolve both the client and the file again for every page, poll or detail."""

    fields = _query(parameters)
    missing = (
        (404, {"error": {"code": "unavailable"}})
        if "detail" in fields
        else (200, _empty("unavailable"))
    )
    if "progress" in fields:
        missing = 200, {"state": "unavailable", "tools": []}
    try:
        source = _resolve(conn, fields)
        with _verified(source) as (verified, handle):
            window = Window(verified, handle)
            if "progress" in fields:
                return 200, window.progress()
            if "detail" in fields:
                return 200, window.detail(fields["detail"])
            page = window.page(fields.get("before", ""), fields.get("after", ""))
            # Tabs opened before an upgrade validate the page against a closed schema.
            if "children" in fields:
                page["children"] = _children(conn, verified)
            return 200, page
    except StaleError:
        return missing if "detail" in fields or "progress" in fields else (200, _empty("reset"))
    except OSError, ValueError, TypeError, RecursionError, OverflowError:
        # An inaccessible source and a path that was never known look alike.
        return missing
