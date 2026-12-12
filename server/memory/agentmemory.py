"""A single attached record from the owner's local AgentMemory service."""

from __future__ import annotations

import os
import re
import sqlite3
from pathlib import Path

from ..planning import item_projects
from ..platform.transports import HttpTransport, TransportError
from ..projects import project_registry
from ..store_identity.metadata import read_store_metadata

_LOCAL = HttpTransport(
    base_url="http://127.0.0.1:3111/agentmemory",
    direct=True,
    headers={"Authorization": "Bearer ${AGENTMEMORY_SECRET}"},
)
_IDENTIFIER = re.compile(r"(?:mem|lsn)_[a-z0-9]+(?:_[a-z0-9]+)*")
_MAX_TEXT = 10_000
_CREDENTIAL = re.compile(
    r"""(?ix)
    \bbearer\s+\S+ | \bbasic\s+[a-z0-9+/]{8,}={0,2} |
    (?:password|passwd|secret|token|api[_-]?key|authorization|cookie)["']?\s*[:=] |
    \b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w-]{12,} |
    \beyJ[\w-]+\.[\w-]+\.[\w-]+ |
    ://[^\s/]+@ |
    data:[^\s,:]*;base64,
    """
)
_PATH = re.compile(r"""(?i)(?<![\w:./])(?:file://|[a-z]:[\\/]|\\\\|/(?!/))[^"'\x60<>\s]+""")
_CONTROLS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")


def _credential() -> str:
    # This file belongs to the local service. A process variable could belong to a remote one.
    try:
        with (Path.home() / ".agentmemory" / "secret").open("rb") as stream:
            raw = stream.read(515)
    except OSError:
        raw = b""
    if not re.fullmatch(rb"[!-~]{1,512}(?:\r?\n)?", raw):
        raise TransportError("memory_disconnected", "no local service credential")
    return raw.strip().decode("ascii")


def _lesson_projects(conn: sqlite3.Connection, item: str, scope: str, space: str) -> list[str]:
    """Only the space's default root and a single unambiguous project named by the item."""
    listing = project_registry.read_registry()
    projects = listing["projects"]
    bound = project_registry.space_projects(projects, {"data_scope_id": scope, "space_key": space})
    roots = [bound[0]["canonical_root"]] if bound else []
    named = item_projects.ids_of_items(conn, [item])[item]
    if len(named) == 1:
        roots.extend(p["canonical_root"] for p in projects if p["project_id"] in named)
    names = (os.path.basename(os.path.normpath(root)).lower() for root in roots)
    return list(dict.fromkeys(name for name in names if name))


def _lesson(identifier: str, projects: list[str], auth: dict[str, str]) -> dict | None:
    # An unscoped lesson matches any project. Only a scoped miss warrants another request.
    for project in projects or [""]:
        try:
            payload = _LOCAL.post_json(
                "lessons/get", {"lessonId": identifier, "project": project}, environ=auth
            )
        except TransportError as error:
            if error.status != 404:
                raise
            continue
        lesson = payload.get("lesson")
        if (
            payload.get("success") is not True
            or not isinstance(lesson, dict)
            or lesson.get("project", project) != project
        ):
            raise TransportError("memory_invalid", "invalid lesson")
        return lesson
    return None


def _display(content: str, credential: str) -> dict:
    if "PRIVATE KEY-----" in content.upper():
        return {"text": "[redacted]", "truncated": False}
    lines = []
    for line in content.splitlines():
        line = _CONTROLS.sub("", line)
        if credential in line or _CREDENTIAL.search(line):
            lines.append("[redacted]")
        else:
            lines.append(_PATH.sub("[path]", line))
    text = "\n".join(lines)
    return {"text": text[:_MAX_TEXT], "truncated": len(text) > _MAX_TEXT}


def _attachment(conn: sqlite3.Connection, item: str, identifier: str) -> sqlite3.Row | None:
    return conn.execute(
        """SELECT ref.id, ref.created_at, ref.call_id, space.key
             FROM work_item_refs ref
             JOIN work_items item ON item.work_item_id = ref.work_item_id
             JOIN planning_spaces space ON space.planning_space_id = item.planning_space_id
            WHERE ref.work_item_id = ? AND ref.kind = 'memory' AND ref.value = ?""",
        (item, identifier),
    ).fetchone()


def read_attached(conn: sqlite3.Connection, item: str, identifier: str) -> dict | None:
    """The exact ref must still be attached when the service answers."""
    if len(identifier) > 256 or not _IDENTIFIER.fullmatch(identifier):
        return None
    attached = _attachment(conn, item, identifier)
    if not attached:
        return None
    store = read_store_metadata(conn)
    if not store["is_primary"]:
        return None
    credential = _credential()
    auth = {"AGENTMEMORY_SECRET": credential}
    if identifier.startswith("lsn_"):
        projects = _lesson_projects(conn, item, store["data_scope_id"], attached["key"])
        record = _lesson(identifier, projects, auth)
        if record is None:
            return None
    else:
        record = _LOCAL.get_json(f"memories/{identifier}", environ=auth).get("memory")
    if not isinstance(record, dict) or record.get("id") != identifier:
        raise TransportError("memory_invalid", "wrong record identity")
    if record.get("deleted") or attached != _attachment(conn, item, identifier):
        return None
    content = record.get("content")
    if (
        not isinstance(content, str)
        or not content.strip()
        or re.search(r"[\ud800-\udfff]", content)
    ):
        raise TransportError("memory_invalid", "invalid record content")
    return _display(content, credential)
