"""The repository files a task explicitly plans to edit, as an agent takes it.

A closed valkama-files block in its description holds one project id and relative
file per line. A claim compares these declarations, without opening any files or
inferring ownership from Git history.
"""

from __future__ import annotations

import posixpath
import re
import sqlite3

from ..projects import project_registry
from . import item_projects, leases, participation, read_model

_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
_TAG = "valkama-files"
_MAX_OVERLAPS = 30


def _path(value: str) -> str | None:
    path = value.strip().replace("\\", "/")
    parts = path.split("/")
    if (
        not path.isprintable()
        or path.startswith(("/", "~"))
        or parts[-1] in {"", "."}
        or ".." in parts
        or any(part.casefold() == ".git" for part in parts)
        or any(mark in path for mark in ":*?")
    ):
        return None
    return posixpath.normpath(path)


def _declared(description: str) -> set[tuple[str, str]]:
    """Only complete, top-level declarations count. A quoted example stays text."""

    if _TAG not in description:
        return set()
    result: set[tuple[str, str]] = set()
    fence = ""
    block: set[tuple[str, str]] | None = None
    for line in description.splitlines():
        mark = _FENCE.match(line)
        if not fence:
            if mark:
                fence, info = mark.groups()
                block = set() if line.startswith(fence) and info.strip() == _TAG else None
        elif mark and mark[1].startswith(fence) and not mark[2].strip():
            if block is not None:
                result.update(block)
            fence = ""
            block = None
        elif block is not None:
            project, sep, relative = line.partition(":")
            if sep and (path := _path(relative)):
                block.add((project.strip(), path))
    return result


def _registered(roots: list[dict]) -> set[str]:
    return {root["project_id"] for root in roots if root["status"] in {"mapped", "missing"}}


def claim_context(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    """The usual project roots and any exact path overlaps, in the claim's transaction."""

    item = str(row["work_item_id"])
    registry = project_registry.read_registry()
    roots = item_projects.project_roots(conn, item, listing=registry)
    answer: dict = {"project_roots": roots}
    if not row["claim_ref"]:
        return answer
    registered = _registered(roots)
    own = {
        (project, path) for project, path in _declared(row["description"]) if project in registered
    }
    if not own:
        return answer
    answer["planned_files"] = [{"project_id": p, "path": f} for p, f in sorted(own)]
    settings = participation.load(conn)
    overlaps: list[dict[str, str]] = []
    total = 0
    peers = conn.execute(
        "SELECT i.* FROM work_items i JOIN workflow_states s ON s.state_id = i.state_id"
        " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
        " WHERE s.category = 'active' AND i.claim_ref <> '' AND i.work_item_id <> ?"
        " AND instr(i.description, ?) > 0 ORDER BY p.key, i.number",
        (item, _TAG),
    )
    for peer in peers:
        common = own.intersection(_declared(peer["description"]))
        if not common:
            continue
        projects = _registered(
            item_projects.project_roots(conn, peer["work_item_id"], listing=registry)
        )
        common = {(project, path) for project, path in common if project in projects}
        if not common:
            continue
        lease = leases.lease(conn, peer, settings=settings)
        if lease is None or leases.abandoned(lease):
            continue
        total += len(common)
        reference = read_model.reference(conn, peer)
        for project, path in sorted(common)[: _MAX_OVERLAPS - len(overlaps)]:
            overlaps.append(
                {
                    "reference": reference,
                    "holder": lease.holder,
                    "project_id": project,
                    "path": path,
                }
            )
    if overlaps:
        answer["file_overlaps"] = overlaps
    if total > len(overlaps):
        answer["file_overlaps_omitted"] = total - len(overlaps)
    return answer
