"""Project documents, stored pointers and an explicit private read of one attachment."""

from __future__ import annotations

import sqlite3
from collections.abc import Callable, Mapping

from .. import query_params
from ..platform.transports import TransportError
from ..store_identity.primitives import ContractError
from . import agentmemory, contracts, service

MEMORY_API_INTERFACE = "valkama-memory-api"
RECORD_PATH = "/api/memory/record"


def record_unavailable() -> tuple[int, dict]:
    """The same private refusal whether opening the store or reading the attachment failed."""
    return 503, {"error": {"code": "memory_unavailable"}}


def read_record(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> tuple[int, dict]:
    """Only the same-origin, uncached HTTP boundary dispatches this route."""
    if parameters.keys() != {"work_item_id", "id"} or any(
        len(values) != 1 for values in parameters.values()
    ):
        return 400, {"error": {"code": "invalid_memory_query"}}
    item = parameters["work_item_id"][0]
    identifier = parameters["id"][0]
    if len(item) != 36 or not identifier:
        return 400, {"error": {"code": "invalid_memory_query"}}
    try:
        result = agentmemory.read_attached(conn, item, identifier)
    except ContractError, sqlite3.Error:
        return record_unavailable()
    except TransportError as error:
        if error.status in (401, 403) or error.code == "memory_disconnected":
            return 503, {"error": {"code": "memory_disconnected"}}
        if error.status != 404:
            return 502, {"error": {"code": "memory_unavailable"}}
        result = None
    if result is None:
        return 404, {"error": {"code": "memory_missing"}}
    return 200, {
        "interface_version": MEMORY_API_INTERFACE,
        "work_item_id": item,
        "id": identifier,
        **result,
    }


class MemoryHttpError(Exception):
    """A refusal with the status the surface should report."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def error_response(error: BaseException) -> tuple[int, dict]:
    if isinstance(error, MemoryHttpError):
        return error.status, {"error": {"code": error.code, "message": error.message}}
    if isinstance(error, contracts.KnowledgeError):
        return 404, {"error": {"code": "unavailable", "message": str(error)}}
    raise error


def handle_get(
    conn: sqlite3.Connection, path: str, parameters: Mapping[str, list[str]]
) -> tuple[int, dict] | None:
    reader = _READS.get(path)
    if reader is not None:
        # Knowledge lives outside the store, by design.
        return 200, reader(parameters)
    stored = _STORE_READS.get(path)
    if stored is None:
        return None
    return 200, stored(conn, parameters)


def _search(parameters: Mapping[str, list[str]]) -> dict:
    project = _required(parameters, "project")
    query = _required(parameters, "q")
    return {
        "interface_version": MEMORY_API_INTERFACE,
        "project_id": project,
        **service.search(project, query, limit=_int(_first(parameters, "limit"), 20)),
    }


def _document(parameters: Mapping[str, list[str]]) -> dict:
    project = _required(parameters, "project")
    return {
        "interface_version": MEMORY_API_INTERFACE,
        "project_id": project,
        **service.document(project, _required(parameters, "id")),
    }


def _providers(parameters: Mapping[str, list[str]]) -> dict:
    if parameters:
        raise MemoryHttpError(400, "invalid_request", "this read takes no parameters")
    return {"interface_version": MEMORY_API_INTERFACE, **service.providers()}


def _linked(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    project = _required(parameters, "project")
    return {
        "interface_version": MEMORY_API_INTERFACE,
        "project_id": project,
        **service.linked(conn, project),
    }


def _first(parameters: Mapping[str, list[str]], name: str) -> str | None:
    return query_params.first(parameters, name, error=MemoryHttpError)


def _required(parameters: Mapping[str, list[str]], name: str) -> str:
    return query_params.required(parameters, name, error=MemoryHttpError)


def _int(value: object, default: int) -> int:
    if value is None:
        return default
    try:
        return int(str(value), 10)
    except ValueError as error:
        raise MemoryHttpError(400, "invalid_request", "limit must be an integer") from error


_READS: dict[str, Callable[[Mapping[str, list[str]]], dict]] = {
    "/api/memory/search": _search,
    "/api/memory/document": _document,
    "/api/memory/providers": _providers,
}

#: The read that needs the store rather than a provider, kept apart so the
#: transport cannot hand a connection to a reader that has no business with one.
_STORE_READS: dict[str, Callable[[sqlite3.Connection, Mapping[str, list[str]]], dict]] = {
    "/api/memory/linked": _linked,
}

READ_PATHS = tuple(sorted(_READS | _STORE_READS))

__all__ = [
    "MEMORY_API_INTERFACE",
    "READ_PATHS",
    "RECORD_PATH",
    "MemoryHttpError",
    "error_response",
    "handle_get",
    "read_record",
    "record_unavailable",
]
