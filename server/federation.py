"""Every attached scope's planning spaces and work, read as one answer.

Read-time union only: each scope is opened read-only and separately, so an
unplugged drive costs that scope's row and nothing else. Nothing is copied
between stores, and a hit always says which scope it came from.
"""

from __future__ import annotations

import sqlite3

from .documents import search_documents
from .planning import item_projects as planning_item_projects
from .planning import model as planning_model
from .planning import service as planning_service
from .projects import project_registry, scopes
from .store import connect, db_path
from .store_identity.metadata import read_store_metadata
from .store_identity.primitives import ContractError

# The stable code of each file `scopes.place` sets aside, as the listing names it.
_SET_ASIDE_REASONS = {scopes.SET_ASIDE: "store_ambiguous", scopes.REPLACED: "store_replaced"}


def _open(scope: dict, primary: sqlite3.Connection | None) -> sqlite3.Connection:
    """Borrow an open primary when supplied. Every other connection belongs to this read."""

    if scope.get("primary"):
        return primary if primary is not None else connect()
    return scopes.open_readonly(scope)


def federated_spaces(*, primary: sqlite3.Connection | None = None) -> dict:
    """Every planning space in every attached scope, labelled by where it lives.

    Each space carries the projects the registry binds to it in its own store. A
    store this build cannot read -- one an earlier build wrote answers without the
    columns asked for -- is marked unavailable with the reason, and the others are
    listed as they are. `reason` names why as a stable code: `store_unreadable`;
    `store_ambiguous` for a file carrying a store read from another file, usually a
    copy, or `store_replaced` for a file that carries another store than the one it
    recorded when attached. Those two are set
    aside as the planning reads set them aside (`scopes.place`), and none of their
    spaces is listed.
    """

    result: dict[str, list[dict]] = {"scopes": [], "planning_spaces": []}
    listing = project_registry.read_registry()
    observed: list[tuple[dict, dict, str | None, list[dict]]] = []
    for scope in scopes.load(db_path()):
        entry = {
            "name": scope["name"],
            "label": scope.get("label", scope["name"]),
            "primary": bool(scope.get("primary")),
            "path": scope["path"],
            "available": True,
            "reason": None,
            "detail": "",
        }
        try:
            connection = _open(scope, primary)
        except (scopes.ScopeError, sqlite3.Error) as error:
            entry.update(available=False, reason="store_unreadable", detail=str(error))
            observed.append((scope, entry, None, []))
            continue
        try:
            spaces = planning_service.list_planning_spaces(connection)
            data_scope_id = str(read_store_metadata(connection)["data_scope_id"])
            observed.append((scope, entry, data_scope_id, spaces))
        except (sqlite3.Error, planning_model.StoreSchemaError, ContractError) as error:
            entry.update(available=False, reason="store_unreadable", detail=str(error))
            observed.append((scope, entry, None, []))
        finally:
            if connection is not primary:
                connection.close()
    placements = scopes.place([(scope, identity) for scope, _entry, identity, _ in observed])
    for (scope, entry, identity, found), placement in zip(observed, placements, strict=True):
        if placement.status in _SET_ASIDE_REASONS:
            entry.update(
                available=False,
                reason=_SET_ASIDE_REASONS[placement.status],
                detail=scopes.placement_detail(scope, placement),
            )
        elif identity is not None:
            for space in planning_item_projects.with_projects(found, listing, identity):
                result["planning_spaces"].append({**space, "scope": scope["name"]})
        result["scopes"].append(entry)
    return result


def federated_search(query: str, *, primary: sqlite3.Connection | None = None) -> dict:
    """One query across every attached scope, each hit labelled with its source.

    A scope that cannot be opened or searched costs its own hits and nothing
    else: an attached store is read as it is, never migrated, so one an earlier
    or later build wrote may not answer the way this build asks. It is named in
    `skipped` with the reason, so a missing hit is never silent. A copy of a store, or a
    file that carries another store than the one it recorded, is set aside as the
    planning reads set it aside (`scopes.place`): its hits are left out and it is named
    in `skipped`. A store that names no identity is searched as it is.
    """

    text = query.strip()
    if not text:
        return {"query": "", "work_items": [], "documents": [], "skipped": []}
    searched: list[tuple[dict, str | None, list[dict] | None]] = []
    skipped_at: dict[str, str] = {}
    for scope in scopes.load(db_path()):
        try:
            connection = _open(scope, primary)
        except (scopes.ScopeError, sqlite3.Error) as error:
            skipped_at[scope["name"]] = str(error)
            searched.append((scope, None, None))
            continue
        identity = None
        found: list[dict] = []
        try:
            identity = scopes.identity_in(connection)
            # One search per store rather than one per space: the reference
            # already carries the space, so asking space by space would only
            # repeat the same scan.
            for item in planning_service.search_work_items(connection, text):
                found.append(
                    {
                        **item,
                        "scope": scope["name"],
                        "qualified_reference": scopes.qualified(scope["name"], item["reference"]),
                    }
                )
        except Exception as error:  # noqa: BLE001 -- one scope's failure is that scope's alone
            detail = (
                str(error)
                if isinstance(error, sqlite3.Error)
                else (f"{type(error).__name__}: {error}")
            )
            skipped_at[scope["name"]] = detail
            searched.append((scope, identity, None))
            continue
        finally:
            if connection is not primary:
                connection.close()
        searched.append((scope, identity, found))
    placements = scopes.place([(scope, identity) for scope, identity, _ in searched])
    work_items: list[dict] = []
    skipped: list[dict] = []
    for (scope, _identity_now, found_in), placement in zip(searched, placements, strict=True):
        if placement.status in _SET_ASIDE_REASONS:
            skipped.append(
                {"scope": scope["name"], "detail": scopes.placement_detail(scope, placement)}
            )
        elif found_in is None:
            skipped.append({"scope": scope["name"], "detail": skipped_at[scope["name"]]})
        else:
            work_items.extend(found_in)
    # Each scope already puts the item a reference names first; across scopes
    # it leads as well, the primary's ahead of an attached one's, because
    # `scopes.load` lists the primary first and the sort keeps that order. A
    # number alone names each space's item of that number, which lead the same way.
    work_items.sort(key=lambda item: not planning_model.names_exactly(text, item["reference"]))
    return {
        "query": text,
        "work_items": work_items,
        "documents": search_documents(text),
        "skipped": skipped,
    }


__all__ = ["federated_search", "federated_spaces"]
