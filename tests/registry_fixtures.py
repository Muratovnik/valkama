"""Strict project-registry fixtures shared by consumer tests."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from copy import deepcopy
from pathlib import Path

from server.projects import registry_owner
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity

SOURCE_HASH = "a" * 64


def project_binding(
    project_id: str,
    resource_ref: dict,
    *,
    source_hash: str = SOURCE_HASH,
) -> dict:
    """Return one canonical owner binding for a strict project fixture."""

    return {
        "project_id": project_id,
        "resource_ref": deepcopy(resource_ref),
        "registry_revision": 1,
        "source_owner": project_id,
        "source_hash": source_hash,
    }


def project_entry(
    project_id: str,
    root: str | Path,
    *,
    board: str | None = None,
    bindings: list[dict] | None = None,
    source_hash: str = SOURCE_HASH,
) -> dict:
    """Return one complete registry entry; `registry_bytes` writes its binding as schema v4."""

    _ = source_hash  # accepted while legacy migration fixtures still pass it
    canonical_root = str(root)
    planning = next(
        (
            deepcopy(binding["resource_ref"])
            for binding in bindings or []
            if binding.get("resource_ref", {}).get("kind") == "planning-space"
        ),
        None,
    )
    return {
        "project_id": project_id,
        "display_name": board or project_id,
        "canonical_root": canonical_root,
        "planning_binding": planning,
    }


def space_entry(
    conn: sqlite3.Connection,
    project_id: str,
    root: str | Path,
    space_key: str,
    *,
    board: str | None = None,
) -> dict:
    """One complete entry whose project the registry binds to `space_key`, a space of the
    store `conn` reads."""

    scope = str(read_store_metadata(conn)["data_scope_id"])
    entry = project_entry(project_id, root, board=board)
    entry["planning_binding"] = planning_space_entity(
        {"data_scope_id": scope, "space_key": space_key}
    )
    return entry


def _with_defaults(projects: list[dict]) -> list[dict]:
    """A bare planning-space entity denotes its space's only project and so its default."""

    written = []
    for project in projects:
        binding = project.get("planning_binding")
        if isinstance(binding, dict) and "default" not in binding:
            project = dict(project, planning_binding={**binding, "default": True})
        written.append(project)
    return written


def registry_bytes(projects: list[dict]) -> bytes:
    """The projection alone for readers, in fixture order."""

    written = _with_defaults(projects)
    return json.dumps({"schema_version": 4, "projects": written}, sort_keys=True).encode("utf-8")


def write_registry_pair(target: Path, projects: list[dict]) -> bytes:
    """Publish both files in the test profile for consumers that also create spaces."""

    entries = _with_defaults(projects)
    projection = registry_owner.render_projection(entries)
    target.with_name("project-registry.toml").write_bytes(registry_owner.render_inventory(entries))
    target.write_bytes(projection)
    return projection


def registry_reader(path: str | Path) -> Callable[[], bytes]:
    """Bind a test byte reader without adding a path seam to production code."""

    return Path(path).read_bytes
