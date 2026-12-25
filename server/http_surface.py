"""The HTTP surface: the JSON API, event streams and the built web UI.

The handler owns routing, path validation and body streaming; every payload it
returns is built by a module above it.
"""

from __future__ import annotations

import contextlib
import enum
import functools
import hashlib
import json
import os
import queue
import re
import select
import socket
import sqlite3
import sys
import threading
import time
from collections.abc import Callable, Mapping
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import NamedTuple
from urllib.parse import parse_qs, unquote, urlparse

from . import (
    app_shell,
    documents,
    housekeeping,
    http_security,
    launcher,
    runner,
    session_open,
    session_transcript,
    static_assets,
    store_lock,
    ui_state,
    utc_time,
    watchers,
)
from .alerts import emit as alert_emit
from .alerts import presence as alert_presence
from .alerts import readiness as alert_readiness
from .alerts import settings as alert_settings
from .analytics import api as analytics_api
from .analytics import work_context
from .commit_diff import GitTooSlowError, read_changes
from .executions import api as execution_api
from .executions import lifecycle as execution_lifecycle
from .executions import service as execution_service
from .federation import federated_search, federated_spaces
from .hooks import ingest as hook_ingest
from .memory import api as memory_api
from .ops import app_icon, collecting, configuration, desktop_app, doctor
from .planning import agents as planning_agents
from .planning import api as planning_api
from .planning import author_sessions, display_links, live_frame
from .planning import calls as planning_calls
from .planning import exact_api as planning_exact_api
from .planning import images as planning_images
from .planning import interactions as planning_interactions
from .planning import item_projects as planning_item_projects
from .planning import model as planning_model
from .planning import service as planning_service
from .planning import space_window as planning_space_window
from .planning import views as planning_views
from .planning.routing import PlanningRouting
from .planning.stream import PlanningStream
from .projects import project_registry, scopes
from .quota import names as quota_names
from .quota import poll as quota_poll
from .quota import profiles as quota_profiles
from .quota import settings as quota_settings
from .quota import shares as quota_shares
from .refs import resolve_ref, show_commit
from .sessions import client_family, op_ingest_session_event, session_context
from .shared_reads import Answer, SharedRead, SharedReads
from .sqlite_snapshot import is_busy
from .static_assets import DIST_DIR, SOURCE_ROOT
from .store import STORE_SCHEMA_VERSION, connect, connect_for_read, db_path, open_read_only
from .store_identity import metadata as store_metadata
from .store_identity.primitives import ContractError
from .telemetry import own_prices, price_updates

CLIENT_DISCONNECT_ERRORS = (
    BrokenPipeError,
    ConnectionAbortedError,
    ConnectionResetError,
    ValueError,
)


#: How often a stream reads again with nothing written: what it says can change with
#: time alone, as when a session or a subagent falls silent while nothing else happens.
STREAM_REREAD_SECONDS = 60.0

#: How old a report of analytics may be for a page that waited while another was given it, with
#: nothing written since: its figures move with the clock by less than anybody reads in them.
SHARED_SECONDS = 5.0

#: Transcript writes do not change SQLite. Sample their times without rebuilding the board.
AGENT_FILE_SECONDS = 10.0


class EventFrames:
    """What an event stream writes for each rebuilt payload.

    ``data_version`` reports that the database changed, not that this view did:
    agents ingest session events continuously, so a board stream would
    otherwise repeat an identical frame several times a second and every
    consumer would believe the board itself was churning — the graph blanked
    and refetched on every tick. An unchanged payload writes nothing, except a
    comment frame once the connection has been quiet for long enough that
    silence and a dead client would look the same.
    """

    def __init__(
        self, clock: Callable[[], float] = time.monotonic, keepalive_seconds: float = 20.0
    ) -> None:
        self._clock = clock
        self._keepalive_seconds = keepalive_seconds
        self._last_key: str | None = None
        self._last_write = clock()

    def frame(self, payload: str, event_id: str | None = None) -> bytes | None:
        # A board's event id is the digest of its entire payload. The stream
        # can start with just that id when the browser already has the text.
        key = payload if event_id is None else event_id
        if key != self._last_key:
            self._last_key = key
            self._last_write = self._clock()
            head = "" if event_id is None else f"id: {event_id}\n"
            return f"{head}data: {payload}\n\n".encode()
        return self.quiet()

    def quiet(self) -> bytes | None:
        if self._clock() - self._last_write >= self._keepalive_seconds:
            self._last_write = self._clock()
            return b": keep-alive\n\n"
        return None

    def held(self, revision: str) -> bytes:
        """The client already holds this revision, and is told so.

        The short event stands where the frame would have been, so the client knows
        the stream is open and current without a second copy of what it has.
        """

        self._last_key = revision
        self._last_write = self._clock()
        return f"id: {revision}\nevent: current\ndata: {revision}\n\n".encode()


def read_model_text(payload: Mapping[str, object]) -> tuple[str, str]:
    """A space's read model as it is sent, carrying its revision, and that revision.

    The revision is the digest of everything else the model says, so two reads
    that answer the same model carry the same one wherever they were read: the
    page hands the stream the revision its read answered, and the stream leaves
    out a first frame that would repeat it. It is written ahead of the fields it
    digests, which is what lets one serialization serve both.
    """

    if not payload or "revision" in payload:
        raise ValueError("a read model to stamp is a non-empty object without a revision")
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    revision = hashlib.sha256(text.encode("utf-8")).hexdigest()
    return revision, f'{{"revision":"{revision}",{text[1:]}'


#: How often a stream may compute the live-work frame at most.
LIVE_FRAME_SECONDS = 2.0


class LiveFrames:
    """When a stream computes the live-work frame, and whether it sends what it got.

    The frame reads every open item of the primary store, and agents write to it
    several times a second, so a change does not compute it at once: it is
    computed when the stream opens, then at most once every `LIVE_FRAME_SECONDS`,
    a change that lands sooner waiting until they have passed. A frame equal to the
    one sent last is not sent, so a reread that finds nothing new writes nothing.
    """

    def __init__(
        self, clock: Callable[[], float] = time.monotonic, interval: float = LIVE_FRAME_SECONDS
    ) -> None:
        self._clock = clock
        self._interval = interval
        self._sent: str | None = None
        self._computed: float | None = None
        self._due = True

    def changed(self) -> None:
        """Something the frame may read changed, or the stream's reread came."""

        self._due = True

    def frame(self, compute: Callable[[], str]) -> bytes | None:
        """The event to write now: when the frame is due, may be computed and differs."""

        if not self._due:
            return None
        now = self._clock()
        if self._computed is not None and now - self._computed < self._interval:
            return None
        self._due = False
        self._computed = now
        payload = compute()
        if payload == self._sent:
            return None
        self._sent = payload
        return f"event: live\ndata: {payload}\n\n".encode()


# notifications (no id) are ignored on purpose


# --- web viewer: JSON API plus the built Vue app in web/dist -----------------

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".json": "application/json",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}

#: Every page goes out with these: no page of Valkama is framed, by its own pages or
#: any other site's, where a frame could lay that site over a click on Valkama.
#: `on_demand` spells the same two for the page it answers before this module loads.
_FRAME_ANCESTORS = "frame-ancestors 'none'"
_NOT_FRAMED = {"Content-Security-Policy": _FRAME_ANCESTORS, "X-Frame-Options": "DENY"}

#: The views an event stream can carry, each Planning's own. `live` carries only the
#: live-work frame, for a page with no space stream to take it from.
_SSE_VIEWS = frozenset({"planning", "spaces", "live"})


def _require_sse_view(view: str) -> None:
    """Refuse an event-stream view nobody answers, before the stream opens."""

    if view not in _SSE_VIEWS:
        raise ui_state.PlatformHttpError(400, "error", f"Unknown event stream view: {view}")


def _first_value(parameters: Mapping[str, list[str]], key: str) -> str | None:
    """The first value a parsed query string gave for this key, if any.

    Deliberately not the rule the domain boundaries use: `query_params.first`
    refuses a repeated parameter, and these surface-owned reads accept one and
    take the first. Two behaviours are fine; two behaviours under one name were
    not, which is why this one says which it is.
    """
    values = parameters.get(key)
    return values[0] if values else None


# --- one boundary, declared once ---------------------------------------------
#
# Every module boundary this surface answers has the same shape: a handler that
# returns `(status, payload)` or None, an error mapper that turns a refusal into
# one, and a policy saying who owns the transaction. That scaffolding used to be
# copied per boundary — ten connect / try / handle / error_response / close
# blocks whose commit policy had already drifted apart — and is now one
# `_dispatch`. Adding a boundary is declaring a row below.


class _Raw(NamedTuple):
    """An answer a boundary rendered itself, byte for byte."""

    status: int
    body: bytes
    content_type: str


#: What a boundary answers: a JSON pair `_send_json` renders, or rendered bytes.
_Answer = _Raw | tuple[int, Mapping[str, object]]

_NOT_FOUND: _Answer = (
    404,
    {"error": {"code": "not_found", "message": "API endpoint was not found"}},
)


def _json_bytes(payload: Mapping[str, object]) -> bytes:
    # An escaped lone surrogate can appear in a field a refusal quotes.
    # Preserve its JSON escape without expanding ordinary Unicode text.
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return text.encode("utf-8", errors="backslashreplace")


def _generic_failure(status: int = 400) -> _Answer:
    """The stable envelope a refusal gets when naming its reason would leak."""

    return status, {
        "error": {"code": "request_failed", "message": "request could not be completed"}
    }


class _Commit(enum.Enum):
    """Who owns the transaction behind one boundary, stated rather than implied.

    The copied blocks left this to whichever one was copied last, so a new
    boundary picked its policy by accident. These five are what the boundaries
    below actually do, and a row has to name one:

    ``NO_STORE``
        The boundary reaches its own store by path; this surface opens no
        connection at all.
    ``READ_ONLY``
        A connection is opened and never written, so there is nothing to commit
        or roll back.
    ``SURFACE``
        The domain leaves the commit to its caller: this surface commits on
        success and rolls back on failure. Planning's writers are written that
        way on purpose.
    ``DOMAIN``
        The domain commits its own writes and owns a failed one; the surface
        neither commits nor rolls back.
    ``DOMAIN_ROLLED_BACK_HERE``
        The domain commits its own writes, but a failure the surface sees is
        rolled back here too. Executions can commit part way through a write
        and quota settings stage a change until their worker is ready.

    A new write boundary should choose ``DOMAIN``: the module that knows what a
    write means is the one that can say when it is complete.
    """

    NO_STORE = "no-store"
    READ_ONLY = "read-only"
    SURFACE = "surface"
    DOMAIN = "domain"
    DOMAIN_ROLLED_BACK_HERE = "domain-rolled-back-here"


#: The policies under which the surface rolls back what it did not commit.
_ROLLED_BACK_AT_SURFACE = frozenset({_Commit.SURFACE, _Commit.DOMAIN_ROLLED_BACK_HERE})


class _Notify(NamedTuple):
    """When a boundary's success wakes the event-stream watchers."""

    #: The paths that publish; None means every path this boundary answers.
    paths: frozenset[str] | None = None
    #: Publish once the response is written rather than before it.
    after_answer: bool = False


class _UnsharedStoreError(Exception):
    """The store did not open for a shared read; the request opens it for itself."""


class _ReadAbandonedError(Exception):
    """A caller that opted out of an answer after closing has left the read."""


class _Board(NamedTuple):
    """A board's read model as it is sent, and what tells whether it still holds."""

    checked: PlanningStream
    revision: str
    text: str


class _PlanningHandoff:
    """Pass the latest primary board read to one opening stream on this listener.

    The receiving stream still routes the request, and the shared read it opens with
    this board checks the graph inputs and live state in its own snapshot. No connection
    crosses requests. A concurrent read can only displace the opportunity to reuse it.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last: Answer[_Board] | None = None

    def offer(self, board: _Board) -> None:
        with self._lock:
            self._last = Answer(board, time.monotonic())

    def take(self, revision: str) -> Answer[_Board] | None:
        with self._lock:
            last = self._last
            if last is None or last.value.revision != revision:
                return None
            self._last = None
            return last if time.monotonic() - last.built < STREAM_REREAD_SECONDS else None


class _Call(NamedTuple):
    """One request, as the boundary table sees it."""

    conn: sqlite3.Connection | None
    path: str
    query: str
    parameters: Mapping[str, list[str]]
    payload: dict
    checkpoint: Callable[[], None] | None = None
    owns_runner: bool = True
    runner_identity: tuple[str, str] | None = None
    handoff: _PlanningHandoff | None = None

    def store(self) -> sqlite3.Connection:
        """This request's connection, for a boundary whose policy declares one."""

        if self.conn is None:
            raise RuntimeError("a NO_STORE boundary asked for a connection")
        return self.conn


class _Boundary(NamedTuple):
    """One row: which paths, which handler, which error mapper, which policy."""

    handler: Callable[[_Call], _Answer | None]
    errors: Callable[[Exception], _Answer]
    commit: _Commit
    exact: frozenset[str] = frozenset()
    prefix: str | None = None
    notify: _Notify | None = None
    #: Runs once the write is committed, with the call still bound.
    after_commit: Callable[[_Call], None] | None = None
    guard: Callable[[str], contextlib.AbstractContextManager[None]] | None = None
    #: For a path whose answer the requests asking the same at once share, the `max_age` of
    #: `Handler._run_together`; None for one each works out for itself. Only a `READ_ONLY`
    #: row says so, and only of reads that nothing but the address decides.
    shared: Callable[[str], float | None] | None = None

    def run(self, call: _Call) -> _Answer | None:
        """Finish the domain work before the transport writes any bytes."""

        with self.guard(call.path) if self.guard else contextlib.nullcontext():
            answer = self.handler(call)
            if answer is None:
                return None
            if self.commit is _Commit.SURFACE:
                conn = call.store()
                conn.commit()
                # A deleted item's pictures go only once the delete has committed.
                planning_images.settle(conn)
        if self.after_commit is not None:
            self.after_commit(call)
        return answer

    def refusal(self, error: Exception) -> _Answer:
        """Domains re-raise errors they do not own. HTTP still owes one safe answer."""

        try:
            return self.errors(error)
        except Exception:
            return _generic_failure(503 if is_busy(error) else 500)


#: Any extensionless path under one module receives `index.html`. Which paths
#: name a place is the web app's word, read where it parses the address, so an
#: address the app no longer accepts still opens the shell and the shell says why:
#: a 404 from here would come before the app could. What stays this surface's is
#: the bound: a module id, then a few segments of letters, digits and hyphens, so
#: no dot, no file name and no climb out of the path reach the shell.
_SPA_ROUTE = re.compile(r"^/modules/[a-z][a-z0-9-]{0,63}(?:/[A-Za-z0-9-]{1,160}){1,6}$")


def _is_spa_route(path: str) -> bool:
    return isinstance(path, str) and _SPA_ROUTE.fullmatch(path) is not None


#: The page of one Markdown document, in a window of its own. What it names is not read
#: here: `GET /api/documents/read` checks that, and the page says what it refused.
_DOCUMENT_PAGE = "/doc"
#: The quota alone, as the desktop app shows it at its icon by the clock and over other windows.
_LIMITS_PAGE = "/limits"


#: The short address of one work item, as an agent writes it to the owner.
_WORK_ITEM_LINK = "/open"
#: Where `/open/questions` leads: the shell, told to open the section of what waits for
#: an answer. The page puts the section's own address in place of this one.
_QUESTIONS_ROUTE = "/modules/planning/global?panel=questions"
#: All a work item link may redirect to: one card in its space, named by the store and
#: the key, which may also ask for its waiting question, or the questions that wait, on
#: this origin. Spelled whole rather than parsed, because a URL parser quietly drops the
#: line breaks a response header must never carry.
_CARD_ROUTE = re.compile(
    r"(?:/modules/planning/space/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    r"/[A-Z][A-Z0-9]{1,7}\?entity=[A-Za-z0-9_-]+"
    rf"(?:&reveal=question(?:&request_id={desktop_app.QUESTION_ID})?)?"
    r"|/modules/planning/global\?panel=questions)"
)


def _question_order(query: str) -> tuple[bool, str | None]:
    name, _, value = desktop_app.REVEAL_QUESTION.partition("=")
    fields = parse_qs(query, keep_blank_values=True)
    if fields.get(name) != [value]:
        return False, None
    identities = fields.get("request_id")
    if identities is None:
        return True, None
    if len(identities) != 1 or not re.fullmatch(desktop_app.QUESTION_ID, identities[0]):
        return False, None
    return True, identities[0]


def _is_page_path(path: str) -> bool:
    """A path a person types or follows, rather than one the built page fetches.

    The build names every file it ships with an extension and serves them from
    `/assets/` or the root, so an extensionless path outside `/assets/` and
    `/api/` can only be an address of the app. When it names no page, the app
    shell answers it -- with 404, because the address names nothing -- and says
    so with a way back, instead of a bare plain-text "not found" a person
    cannot leave. A file the page fetches keeps its plain 404: a script or a
    stylesheet that came back as HTML would fail far from its cause.
    """

    last = path.rsplit("/", 1)[-1]
    return not path.startswith(("/api/", "/assets/")) and "." not in last


def _boundary(table: tuple[_Boundary, ...], path: str) -> _Boundary | None:
    """The first row that claims this path, in declaration order."""

    for row in table:
        if path in row.exact or (row.prefix is not None and path.startswith(row.prefix)):
            return row
    return None


_DOCUMENT_RESOLVE = "/api/documents/resolve"
_DOCUMENT_READ = "/api/documents/read"
_DOCUMENT_SEARCH = "/api/documents/search"
#: The first routes that give out the text of a file on the disk: nothing keeps a
#: copy of the answer, and nothing guesses another type for it.
_DOCUMENT_HEADERS = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
#: Where the editor sends one pasted picture, naming its item as `?item=`.
_IMAGE_UPLOAD = "/api/images"
#: One picture, as the page's own `<img>` asks for it: the type the bytes were
#: checked to be and no other guess, nothing kept once the item is gone, nothing
#: run if a browser were ever talked into opening it as a page, and nothing another
#: site may embed.
_IMAGE_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
}
_DOCUMENT_REFUSALS = {
    "invalid_request": 400,
    "invalid_path": 400,
    "project_unknown": 404,
    "outside_root": 403,
    "not_found": 404,
    "directory": 422,
    "not_a_file": 422,
    "not_markdown": 415,
    "too_large": 413,
    "binary": 415,
    "not_utf8": 415,
    "unreadable": 503,
}


def _document_answer(path: str, parameters: Mapping[str, list[str]]) -> tuple[int, dict]:
    try:
        if path == _DOCUMENT_RESOLVE:
            paths = parameters.get("path", [])
            answers = documents.resolve_paths(
                _first_value(parameters, "space"),
                paths,
                project=_first_value(parameters, "project"),
                exact=_first_value(parameters, "exact") == "1",
            )
            return 200, {"paths": answers}
        if path == _DOCUMENT_SEARCH:
            space = _first_value(parameters, "space")
            if not space:
                raise documents.DocumentError("invalid_request")
            query = _first_value(parameters, "q") or ""
            return 200, {"documents": documents.search_space_documents(space, query)}
        project = _first_value(parameters, "project")
        relative = _first_value(parameters, "path")
        if not project or relative is None:
            raise documents.DocumentError("invalid_request")
        return 200, documents.read_markdown(project, relative)
    except documents.DocumentError as error:
        return _DOCUMENT_REFUSALS[error.code], {"error": {"code": error.code, **error.details}}


# The handlers. Each names the one call its boundary makes; everything around
# it belongs to `_dispatch`.


def _planning_cancel_preview(call: _Call) -> _Answer:
    # A preview must not initialize a store, even if none exists. Read the rows and
    # their token from one snapshot while other requests may change the composition.
    try:
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("BEGIN")
            return planning_api.cancel_preview(conn, call.parameters)
    except sqlite3.OperationalError:
        return _generic_failure(503)


def _asks_work(
    parameters: Mapping[str, list[str]],
) -> tuple[Mapping[str, list[str]], bool]:
    """A read's parameters without `work`, and whether it asks what the work on each task is.

    A page of an earlier build takes no field it does not know, so only a page that asks for
    these gets them.
    """

    rest = {key: value for key, value in parameters.items() if key != "work"}
    return rest, parameters.get("work") == ["true"]


def _planning_read(call: _Call) -> _Answer | None:
    # A read that names its scope exactly answers it itself; the rest take the read model's.
    exact = {"data_scope_id", "space_key"} & call.parameters.keys()
    alone = {
        planning_api.SPACE,
        planning_api.SPACE_PARENTS,
        "/api/planning/participation",
    }
    if exact and call.path in alone:
        if set(call.parameters) != {"data_scope_id", "space_key"}:
            raise planning_api.PlanningHttpError(
                400, "invalid_request", "This read requires data_scope_id and space_key alone"
            )
        routing = PlanningRouting(call.store(), db_path())
        with routing.planning_store(call.parameters) as (store, key):
            return planning_api.handle_get(store, call.path, {"space": [key]})
    if exact and call.path not in planning_api.SCOPED_READS:
        if call.path != "/api/planning":
            raise planning_api.PlanningHttpError(
                400, "invalid_request", "Exact scope is supported by the Planning model read"
            )
        routing = PlanningRouting(call.store(), db_path())
        parameters, work = _asks_work(call.parameters)

        def load(conn: sqlite3.Connection, key: str, project: str | None) -> _Answer:
            if conn is call.conn and call.handoff is not None:
                stream = PlanningStream()
                first = stream.refresh(conn, space=key, project=project, work=work)
                if first is not None:
                    return _read_model_answer(first, (call.handoff, stream))
            return _read_model_answer(
                planning_views.planning_payload(conn, space=key, project=project, work=work)
            )

        return routing.planning_read_model(parameters, load)
    # Planning reads an item's usage, Quota its share of each week and Analytics what its
    # context held; the usage reads join them here, as the exact card read is handed its loader.
    answer = planning_api.handle_get(
        call.store(),
        call.path,
        call.parameters,
        item_quota=quota_shares.of_segments,
        item_context=work_context.for_item,
        session_context=work_context.for_session,
    )
    if answer is not None and call.path == "/api/planning":
        return _read_model_answer(answer[1])
    if answer is not None and call.path in {
        "/api/planning/work-item",
        "/api/planning/request",
        "/api/planning/requests",
    }:
        author_sessions.enrich(call.store(), answer[1])
    return answer


def _read_model_answer(
    payload: Mapping[str, object],
    handoff: tuple[_PlanningHandoff, PlanningStream] | None = None,
) -> _Answer:
    """A space's read model, carrying the revision its event stream compares with."""

    revision, text = read_model_text(payload)
    if handoff is not None:
        slot, stream = handoff
        slot.offer(_Board(stream, revision, text))
    return _Raw(200, text.encode("utf-8"), "application/json")


def _planning_read_error(error: Exception) -> _Answer:
    if isinstance(error, (ui_state.PlatformHttpError, ContractError)):
        return ui_state.error_response(error)
    return planning_api.error_response(error)


def _memory_read(call: _Call) -> _Answer | None:
    return memory_api.handle_get(call.store(), call.path, call.parameters)


def _execution_read(call: _Call) -> _Answer | None:
    return execution_api.handle_get(call.store(), call.path, call.parameters)


def _analytics_read(call: _Call) -> _Answer | None:
    return analytics_api.handle_get(
        call.store(), call.path, call.parameters, checkpoint=call.checkpoint, share_segments=True
    )


def _analytics_write(call: _Call) -> _Answer | None:
    return analytics_api.handle_post(call.store(), call.path, call.payload)


def _card_record(conn: sqlite3.Connection, reference: str, *, work: bool = False) -> dict:
    """What the card draws: the item, the agents on it and who works on a goal or stage.

    No tool answer carries the agents, and `get_work_item` none of the participants.
    """

    return planning_service.get_work_item(
        conn, reference, agents=True, participants=True, work=work
    )


def _planning_exact_read(call: _Call) -> _Answer | None:
    primary = call.store()

    def load_card(conn: sqlite3.Connection, reference: str, *, work: bool = False) -> dict:
        card = _card_record(conn, reference, work=work)
        if conn is primary:
            author_sessions.enrich(conn, {"work_item": card})
        return card

    return planning_exact_api.handle_get(
        primary,
        db_path(),
        call.path,
        call.parameters,
        item_loader=load_card,
    )


def _shell_read(call: _Call) -> _Answer | None:
    return app_shell.handle_get(call.store(), db_path(), call.path, call.parameters)


def _execution_write(call: _Call) -> _Answer | None:
    return execution_api.handle_post(call.store(), call.path, call.payload)


def _planning_write(call: _Call) -> _Answer | None:
    return planning_api.handle_post(call.store(), call.path, call.payload)


def _space_window_write(call: _Call) -> _Answer | None:
    return 200, planning_space_window.save(call.store(), call.payload)


def _planning_exact_write(call: _Call) -> _Answer | None:
    return planning_exact_api.handle_post(call.store(), db_path(), call.path, call.payload)


def _shell_write(call: _Call) -> _Answer | None:
    return app_shell.handle_post(call.store(), call.path, call.payload)


def _ingest_write(call: _Call) -> _Answer | None:
    result = op_ingest_session_event(call.store(), call.payload)
    if result["event"] == "session_start" and client_family(call.payload["client"]) == "claude":
        quota_profiles.observe(call.store())
    return _Raw(200, json.dumps(result).encode("utf-8"), "application/json")


def _alerts_after_write(call: _Call) -> None:
    alert_emit.after_write(call.store())


def _alert_settings_read(call: _Call) -> _Answer | None:
    return 200, dict(alert_settings.read(call.store()))


def _alert_settings_write(call: _Call) -> _Answer | None:
    return 200, dict(alert_settings.write(call.store(), call.payload))


def _alert_settings_change(call: _Call) -> _Answer | None:
    return 200, dict(alert_settings.change(call.store(), call.payload))


def _alert_status_read(_call: _Call) -> _Answer | None:
    return 200, dict(alert_readiness.status())


def _alert_trial_write(call: _Call) -> _Answer | None:
    return 200, dict(alert_readiness.send_trial(call.store()))


def _alert_presence_read(call: _Call) -> _Answer | None:
    work_item = _first_value(call.parameters, "work_item")
    if not work_item:
        raise alert_presence.PresenceError("work_item is required")
    hub = _first_value(call.parameters, "hub") == "1"
    request_id = _first_value(call.parameters, "request_id")
    return 200, {
        "visible": alert_presence.PRESENCE.visible(work_item, hub=hub, request_id=request_id)
    }


def _alert_presence_write(call: _Call) -> _Answer | None:
    alert_presence.PRESENCE.report(call.payload)
    return 200, {"ok": True}


#: The owner's names for accounts, one per organization (`quota.names`).
_ACCOUNT_NAMES = "/api/quota/account-names"


def _quota_settings_read(call: _Call) -> _Answer | None:
    return 200, dict(quota_settings.read(call.store()))


# Two handlers must not apply their settings in the reverse of SQLite's commit order.
_QUOTA_CHANGE = threading.Lock()


def _stop_quota_poll(supervisor: quota_poll.Supervisor) -> None:
    # A handler that already saw this supervisor must not start it after stop.
    with _QUOTA_CHANGE:
        if quota_poll.SUPERVISOR is supervisor:
            quota_poll.SUPERVISOR = None
    supervisor.stop()


def _quota_settings_write(call: _Call) -> _Answer | None:
    with _QUOTA_CHANGE:
        conn = call.store()
        if call.runner_identity is not None and _runner_store(conn) != call.runner_identity:
            return 409, {
                "error": {
                    "code": "store_changed",
                    "message": "The store changed. Restart the listener before changing polling.",
                }
            }
        settings = quota_settings.stage(conn, call.payload)
        quota_poll.apply_setting(settings["poll"], commit=conn.commit)
    return 200, dict(settings)


#: Whether the server is loaded at login (`ops.collecting`): the autostart entry, no row.
_COLLECTING = "/api/quota/collecting"


def _collecting_read(_call: _Call) -> _Answer | None:
    return 200, collecting.read()


def _collecting_write(call: _Call) -> _Answer | None:
    return 200, collecting.write(call.payload)


def _collecting_error(error: Exception) -> _Answer:
    if isinstance(error, collecting.CollectingError):
        return 400, {"error": {"code": "invalid_request", "message": str(error)}}
    if isinstance(error, (launcher.LauncherError, OSError)):
        return 409, {"error": {"code": "autostart_refused", "message": str(error)}}
    return _generic_failure(500)


def _quota_settings_error(error: Exception) -> _Answer:
    if isinstance(error, quota_settings.SettingsError):
        return 400, {"error": {"code": "invalid_request", "message": str(error)}}
    return _generic_failure(500)


#: The prices of the models in use and the owner's switch (`telemetry.price_updates`).
_PRICES = "/api/prices"
_PRICE_SETTINGS = "/api/prices/settings"
_PRICE_REFRESH = "/api/prices/refresh"
_OWN_PRICES = "/api/prices/own"


def _prices_read(call: _Call) -> _Answer | None:
    return 200, price_updates.view(call.store(), db_path())


def _price_settings_write(call: _Call) -> _Answer | None:
    price_updates.switch(db_path(), call.payload)
    return _prices_read(call)


def _price_refresh(call: _Call) -> _Answer | None:
    price_updates.refresh(call.store(), db_path())
    return _prices_read(call)


def _own_price_write(call: _Call) -> _Answer | None:
    own_prices.change(db_path(), call.payload)
    return _prices_read(call)


def _prices_error(error: Exception) -> _Answer:
    if isinstance(error, own_prices.RefusedError):
        about = None if error.about is None else utc_time.prefix(error.about) + "Z"
        refusal = {"field": error.field, "problem": error.problem, "about": about}
        return 400, {"error": {"code": "own_price_refused", "message": str(error), **refusal}}
    if isinstance(error, price_updates.SettingsError):
        return 400, {"error": {"code": "invalid_request", "message": str(error)}}
    return _generic_failure(500)


def _account_names_read(call: _Call) -> _Answer | None:
    return 200, {"names": quota_names.read(call.store())}


def _account_directory(
    conn: sqlite3.Connection, _parameters: Mapping[str, list[str]]
) -> tuple[int, dict]:
    return 200, {"names": quota_names.read(conn), "profiles": quota_profiles.observe(conn)}


def _account_names_write(call: _Call) -> _Answer | None:
    return 200, {"names": quota_names.write(call.store(), call.payload)}


def _account_names_error(error: Exception) -> _Answer:
    if isinstance(error, quota_names.NamesError):
        return 400, {"error": {"code": "invalid_request", "message": str(error)}}
    return _generic_failure(500)


def _alerts_error(error: Exception) -> _Answer:
    if isinstance(error, (alert_settings.SettingsError, alert_presence.PresenceError)):
        return 400, {"error": {"code": "invalid_request", "message": str(error)}}
    return _generic_failure(500)


def _runner_store(conn: sqlite3.Connection) -> tuple[str, str]:
    path = os.path.realpath(store_metadata.database_file(conn))
    return path, store_metadata.read_store_metadata(conn)["data_scope_id"]


def _execution_lifecycle_write(call: _Call) -> _Answer | None:
    if not call.owns_runner:
        raise runner.LaunchError("another listener owns this store's launches; use that listener")
    conn = call.store()
    if call.runner_identity is not None and _runner_store(conn) != call.runner_identity:
        raise runner.LaunchError("the store changed; restart the listener before managing launches")
    if call.path == "/api/execution/launch":
        result = execution_lifecycle.launch_work_item(conn, call.payload)
    else:
        execution_id = call.payload.get("execution_id")
        if not isinstance(execution_id, str) or not execution_id.strip():
            raise runner.LaunchError("execution_id is required to stop an attempt")
        result = execution_lifecycle.stop_work_item(
            conn, str(call.payload.get("work_item") or ""), execution_id=execution_id
        )
    return _Raw(200, json.dumps(result, ensure_ascii=False).encode("utf-8"), "application/json")


# The error mappers. A boundary that already publishes one lists it directly;
# these are the ones this surface owns.


def _kernel_answer(error: Exception, render: Callable[[Exception], tuple[int, dict]]) -> _Answer:
    if isinstance(error, (planning_model.PlanningError, planning_api.PlanningHttpError)):
        return planning_api.error_response(error)
    response = render(error)
    # A Kernel 500 says only that; whatever produced it stays in the process.
    return _generic_failure(500) if response[0] == 500 else response


def _space_window_error(error: Exception) -> _Answer:
    """The space window's own refusals, and Planning's for whatever else its write raises."""

    if isinstance(error, planning_space_window.REFUSALS):
        return planning_space_window.error_response(error)
    return planning_api.error_response(error)


def _exact_error(error: Exception) -> _Answer:
    """Planning's exact-scope routes and the app shell: the `ui_state` envelope."""

    return _kernel_answer(error, ui_state.error_response)


def _ingest_error(error: Exception) -> _Answer:
    if isinstance(error, ValueError):
        # The one route that names its reason, because the contract in
        # `docs/session-event-contract.md` promises a rejected event carries one
        # and an adapter author has nothing else to read. Only the domain's own
        # bounded validation messages get here: they name a field and its rule,
        # the endpoint is loopback and bearer-only, and anything else keeps the
        # generic envelope.
        return 400, {"error": {"code": "ingest_rejected", "message": str(error)}}
    return _generic_failure()


def _execution_lifecycle_error(error: Exception) -> _Answer:
    if isinstance(error, runner.LaunchError):
        # A refusal is an answer: the caller learns the packet was not
        # startable, and the item is exactly as it was.
        return _Raw(
            422,
            json.dumps(
                {
                    "error": "launch_refused",
                    "outcome": "launch_failed",
                    "message": str(error),
                },
                ensure_ascii=False,
            ).encode("utf-8"),
            "application/json",
        )
    if isinstance(error, planning_model.PlanningError):
        return planning_api.error_response(error)
    return _generic_failure()


_GET_BOUNDARIES: tuple[_Boundary, ...] = (
    _Boundary(
        exact=frozenset({planning_api.CANCEL_PREVIEW_PATH}),
        handler=_planning_cancel_preview,
        errors=_planning_read_error,
        commit=_Commit.NO_STORE,
    ),
    _Boundary(
        prefix="/api/planning",
        handler=_planning_read,
        errors=_planning_read_error,
        commit=_Commit.READ_ONLY,
        # 0: a read may name an attached store or ask Git, whose changes the primary store
        # does not show.
        shared=lambda _path: 0,
    ),
    _Boundary(
        exact=frozenset(memory_api.READ_PATHS),
        handler=_memory_read,
        errors=memory_api.error_response,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset(execution_api.READ_PATHS),
        handler=_execution_read,
        errors=execution_api.error_response,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset(analytics_api.READ_PATHS),
        handler=_analytics_read,
        errors=analytics_api.error_response,
        commit=_Commit.READ_ONLY,
        # The pauses share what they read themselves, and each ask has a time of its own.
        shared=lambda path: None if path == analytics_api.PAUSES_PATH else SHARED_SECONDS,
    ),
    # The two rows below answer under `/api/platform/` and `/api/modules`.
    # Nothing else does: any other path there falls through to a plain 404.
    _Boundary(
        exact=planning_exact_api.READ_PATHS,
        handler=_planning_exact_read,
        errors=_exact_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=app_shell.READ_PATHS,
        handler=_shell_read,
        errors=_exact_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({"/api/alerts/settings"}),
        handler=_alert_settings_read,
        errors=_alerts_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({_PRICES}),
        handler=_prices_read,
        errors=_prices_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({_COLLECTING}),
        handler=_collecting_read,
        errors=_collecting_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({"/api/quota/settings"}),
        handler=_quota_settings_read,
        errors=_quota_settings_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({_ACCOUNT_NAMES}),
        handler=_account_names_read,
        errors=_account_names_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({"/api/alerts/status"}),
        handler=_alert_status_read,
        errors=_alerts_error,
        commit=_Commit.NO_STORE,
    ),
    # Asked by an agent's session, which holds no browser credential: like
    # `/api/runtime`, under the `Host` rule alone, and it answers one boolean.
    _Boundary(
        exact=frozenset({"/api/alerts/presence"}),
        handler=_alert_presence_read,
        errors=_alerts_error,
        commit=_Commit.NO_STORE,
    ),
)

_POST_BOUNDARIES: tuple[_Boundary, ...] = (
    # It waits for the list's answer, so the store is only read and never held.
    _Boundary(
        exact=frozenset({_PRICE_REFRESH}),
        handler=_price_refresh,
        errors=_prices_error,
        commit=_Commit.READ_ONLY,
    ),
    # Before the Planning prefix below: the space window commits the store itself, before
    # or after the registry's write as each operation needs (`planning.space_window`).
    _Boundary(
        exact=frozenset(planning_space_window.WRITE_PATHS),
        handler=_space_window_write,
        errors=_space_window_error,
        commit=_Commit.DOMAIN,
        notify=_Notify(),
    ),
    _Boundary(
        exact=frozenset(execution_api.WRITE_PATHS),
        handler=_execution_write,
        errors=execution_api.error_response,
        commit=_Commit.DOMAIN_ROLLED_BACK_HERE,
        notify=_Notify(after_answer=True),
    ),
    _Boundary(
        prefix="/api/planning",
        handler=_planning_write,
        errors=planning_api.error_response,
        commit=_Commit.SURFACE,
        guard=planning_space_window.creation_guard,
        after_commit=_alerts_after_write,
    ),
    _Boundary(
        exact=planning_exact_api.WRITE_PATHS,
        handler=_planning_exact_write,
        errors=_exact_error,
        commit=_Commit.DOMAIN,
        notify=_Notify(),
        after_commit=_alerts_after_write,
    ),
    _Boundary(
        exact=frozenset({"/api/alerts/settings"}),
        handler=_alert_settings_change,
        errors=_alerts_error,
        commit=_Commit.DOMAIN,
    ),
    _Boundary(
        exact=frozenset({"/api/alerts/presence"}),
        handler=_alert_presence_write,
        errors=_alerts_error,
        commit=_Commit.NO_STORE,
    ),
    _Boundary(
        exact=frozenset({"/api/alerts/test"}),
        handler=_alert_trial_write,
        errors=_alerts_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=app_shell.WRITE_PATHS,
        handler=_shell_write,
        errors=_exact_error,
        commit=_Commit.DOMAIN,
    ),
    # A use of an analytics surface, counted by the page that was opened. No view draws
    # the count, so the row publishes nothing; like the route preference above, its
    # commit still moves `data_version`, which the watchers take for a change.
    _Boundary(
        exact=frozenset(analytics_api.WRITE_PATHS),
        handler=_analytics_write,
        errors=analytics_api.error_response,
        commit=_Commit.DOMAIN,
    ),
    _Boundary(
        exact=frozenset({"/api/ingest"}),
        handler=_ingest_write,
        errors=_ingest_error,
        # Same-process writes bump no `data_version`, so this publishes itself.
        commit=_Commit.DOMAIN,
        notify=_Notify(),
    ),
    _Boundary(
        exact=frozenset({"/api/execution/launch", "/api/execution/stop"}),
        handler=_execution_lifecycle_write,
        errors=_execution_lifecycle_error,
        commit=_Commit.DOMAIN,
        notify=_Notify(),
    ),
)

_PUT_BOUNDARIES: tuple[_Boundary, ...] = (
    _Boundary(
        exact=frozenset({_PRICE_SETTINGS}),
        handler=_price_settings_write,
        errors=_prices_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({_OWN_PRICES}),
        handler=_own_price_write,
        errors=_prices_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({"/api/alerts/settings"}),
        handler=_alert_settings_write,
        errors=_alerts_error,
        commit=_Commit.DOMAIN,
    ),
    _Boundary(
        exact=frozenset({_COLLECTING}),
        handler=_collecting_write,
        errors=_collecting_error,
        commit=_Commit.READ_ONLY,
    ),
    _Boundary(
        exact=frozenset({"/api/quota/settings"}),
        handler=_quota_settings_write,
        errors=_quota_settings_error,
        commit=_Commit.DOMAIN_ROLLED_BACK_HERE,
    ),
    _Boundary(
        exact=frozenset({_ACCOUNT_NAMES}),
        handler=_account_names_write,
        errors=_account_names_error,
        commit=_Commit.DOMAIN,
    ),
)


class PlatformHTTPServer(ThreadingHTTPServer):
    """The listener, carrying the immutable startup capture handlers read."""

    runtime_snapshot: static_assets.RuntimeSnapshot
    security_context: http_security.SecurityContext
    owns_runner = True
    runner_identity: tuple[str, str] | None = None

    # `HTTPServer` sets SO_REUSEADDR, which on Windows does not mean "rebind
    # over TIME_WAIT" as it does elsewhere: it lets a second socket bind a port
    # another one is listening on. Two servers then answered on one port, and
    # whoever started the second -- the desktop app, the tray -- read the other
    # one's identity as its own child's. Without the option Windows refuses the
    # second bind, so a server that cannot own the port exits instead of
    # sharing it, and a listener that closed can still be rebound at once.
    allow_reuse_address = os.name != "nt"

    # The listen queue, the same as the port `on_demand` holds before this module
    # loads. socketserver's own default was five until Python 3.15: a burst of page
    # loads faster than the accept loop was turned away, and a browser reports that
    # as a refused connection.
    request_queue_size = socket.SOMAXCONN

    def __init__(
        self,
        server_address: tuple[str, int],
        request_handler: type[BaseHTTPRequestHandler],
        *,
        token_path: Path = http_security.INSTALLATION_TOKEN_PATH,
        development_origin: str | None = None,
        adopted: socket.socket | None = None,
        defer_security: bool = False,
    ) -> None:
        """`adopted` is a socket already bound and listening, which stays its caller's
        until this returns: a failure here leaves it open for the caller to answer on."""

        if server_address[0] != "127.0.0.1":
            raise ValueError("Valkama HTTP must bind exactly 127.0.0.1")
        self.planning_handoff = _PlanningHandoff()
        self.shared_reads = SharedReads()
        super().__init__(server_address, request_handler, bind_and_activate=adopted is None)
        if adopted is not None:
            self.socket.close()
            self.socket = adopted
            host, bound_port = adopted.getsockname()[:2]
            self.server_address = (host, bound_port)
            self.server_port = bound_port
        if not defer_security:
            try:
                self.configure_security(token_path, development_origin)
            except Exception:
                if adopted is None:
                    self.server_close()
                raise

    def configure_security(self, token_path: Path, development_origin: str | None) -> None:
        self.security_context = http_security.SecurityContext.create(
            self.server_port, token_path=token_path, development_origin=development_origin
        )


class Handler(BaseHTTPRequestHandler):
    server: PlatformHTTPServer

    def handle(self) -> None:
        with contextlib.suppress(*CLIENT_DISCONNECT_ERRORS):
            super().handle()

    def parse_request(self) -> bool:
        """Validate loopback authority before BaseHTTPRequestHandler dispatches a verb."""

        if not super().parse_request():
            return False
        if not self._require_host():
            return False
        self._host_validated = True
        return True

    def log_message(self, *args):  # keep stdio quiet
        pass

    def _send(
        self,
        code: int,
        body: bytes,
        content_type: str,
        *,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def _send_json(
        self,
        code: int,
        payload: Mapping[str, object],
        *,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        self._send(code, _json_bytes(payload), "application/json", headers=headers)

    def _refuse(self, error: http_security.RequestRefusedError) -> None:
        self._send_json(
            error.status,
            {"error": {"code": error.code, "message": error.message}},
            headers={"Connection": "close"} if error.close else None,
        )
        if error.close:
            self.wfile.flush()
            http_security.drain_rejected_body(self.headers, self.rfile, self.connection)
            self.close_connection = True

    def _require_host(self) -> bool:
        try:
            http_security.require_host(self.headers, self.server.security_context)
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return False
        return True

    def _require_validated_host(self) -> bool:
        # Direct-handler unit harnesses do not execute parse_request.  They keep
        # the same security seam while real HTTP requests validate only once.
        return bool(getattr(self, "_host_validated", False)) or self._require_host()

    def _open_store(
        self, *, read: bool = False, on_failure: Callable[[Exception], None] | None = None
    ) -> sqlite3.Connection | None:
        """The store, or None once its failure has been answered.

        Every route that reads the store opens it here, so a store that cannot
        open -- too new, too old, unreadable -- gets the same envelope
        everywhere. Without it the error escaped the handler: a `ValueError`
        subclass was swallowed as a client disconnect and the connection
        dropped with no answer, which an event stream retries forever.

        A `read` commits nothing, and opens the store without the bring-up's lock
        (`store.connect_for_read`), so reads sent together do not wait out one
        another's bring-up.
        """

        try:
            return connect_for_read() if read else connect()
        except Exception as error:  # rendered as the stable envelope below
            if on_failure is not None:
                on_failure(error)
                return None
            status, body = ui_state.error_response(error)
            if self.command in {"POST", "PUT"} and status == 500:
                self._send_generic_failure(500)
            else:
                self._send_json(status, body)
            return None

    def _answer(self, answer: _Answer) -> None:
        """Write whichever of the two answer shapes a boundary produced."""

        if isinstance(answer, _Raw):
            self._send(answer.status, answer.body, answer.content_type)
        else:
            self._send_json(*answer)

    def _send_not_found(self) -> None:
        self._answer(_NOT_FOUND)

    def _send_generic_failure(self, status: int = 400) -> None:
        self._answer(_generic_failure(status))

    def _check_reader(self) -> None:
        """Only for opted-in reads. Leave any bytes of the next request untouched."""

        try:
            ready, _, _ = select.select([self.connection], [], [], 0)
            if not ready or self.connection.recv(1, socket.MSG_PEEK):
                return
        except ConnectionError as error:
            raise _ReadAbandonedError from error
        except OSError, ValueError:
            # A socket that cannot be polled may still have a waiting reader.
            return
        raise _ReadAbandonedError

    def _dispatch(
        self,
        boundary: _Boundary,
        path: str,
        *,
        query: str = "",
        parameters: Mapping[str, list[str]] | None = None,
        payload: dict | None = None,
    ) -> None:
        """Run one boundary under its own commit, notify and error policy.

        A store that cannot be opened is refused here, before the boundary
        runs, in the same envelope any other failure gets: a write's 500 says
        nothing about why, because the reason can name a path or a secret.
        """

        conn = None
        max_age = boundary.shared(path) if boundary.shared else None
        if boundary.commit is not _Commit.NO_STORE and max_age is None:
            conn = self._open_store(read=boundary.commit is _Commit.READ_ONLY)
            if conn is None:
                return
        try:
            # A half-close alone says nothing about whether the client still wants a reply.
            cancellable = path == analytics_api.USAGE_PATH and self.headers.get_all(
                "X-Valkama-Cancel-On-Close"
            ) == ["1"]
            call = _Call(
                conn,
                path,
                query,
                parameters or {},
                payload if payload is not None else {},
                checkpoint=self._check_reader if cancellable else None,
                owns_runner=self.server.owns_runner,
                runner_identity=self.server.runner_identity,
                handoff=self.server.planning_handoff,
            )
            try:
                try:
                    answer = (
                        boundary.run(call)
                        if max_age is None
                        else self._run_together(boundary, call, max_age)
                    )
                except _UnsharedStoreError:
                    conn = self._open_store(read=True)
                    if conn is None:
                        return
                    answer = boundary.run(call._replace(conn=conn))
            except _ReadAbandonedError:
                self.close_connection = True
                return
            except Exception as error:
                if boundary.commit in _ROLLED_BACK_AT_SURFACE and conn is not None:
                    conn.rollback()
                if conn is not None:
                    # The caller must find no pending image as soon as it sees the refusal.
                    planning_images.forget(conn)
                self._answer(boundary.refusal(error))
                return

            # A broken response is not a failed transaction. Never send a second
            # answer, and still notify observers of a write that committed.
            if answer is None:
                self._answer(_NOT_FOUND)
                return
            notify = boundary.notify
            if notify is None or (notify.paths is not None and path not in notify.paths):
                self._answer(answer)
            elif notify.after_answer:
                try:
                    self._answer(answer)
                finally:
                    watchers.WATCHERS.publish("changed")
            else:
                watchers.WATCHERS.publish("changed")
                self._answer(answer)
        finally:
            if conn is not None:
                # Whatever a write that never reached `settle` noted goes with it.
                planning_images.forget(conn)
                conn.close()

    def _run_together(self, boundary: _Boundary, call: _Call, max_age: float) -> _Answer:
        """The answer of a read that several pages ask at once, worked out once for them.

        A read is Python's work under one interpreter lock, so four pages opened together
        used to wait for four computations of every answer. A request that comes while
        another works out the same address waits for it, and one of those waiting then reads
        again for all of them: at `max_age` 0 none gets an answer older than its question.
        Above it, those waiting also take an answer that many seconds old while neither the
        store nor the project registry has changed since. The answer is shared as bytes,
        since writing out a large one is work as well.
        """

        def connect_shared() -> sqlite3.Connection:
            try:
                return connect_for_read(across_threads=True)
            except Exception as error:
                raise _UnsharedStoreError from error

        def compute(shared: sqlite3.Connection, _last: _Raw | None) -> _Raw:
            answer = boundary.run(call._replace(conn=shared)) or _NOT_FOUND
            if isinstance(answer, _Raw):
                return answer
            return _Raw(answer[0], _json_bytes(answer[1]), "application/json")

        key = ("request", db_path(), call.path, call.query)
        shared: contextlib.AbstractContextManager[SharedRead[_Raw]] = (
            self.server.shared_reads.follow(key, connect_shared)
        )
        registry = project_registry.read_registry()
        with shared as read:
            return read.read(compute, max_age=max_age, beside=registry).value

    def _read_json(self, max_bytes: int | None = None) -> dict:
        return http_security.read_json_object(
            self.headers,
            self.rfile,
            max_bytes=max_bytes or 64 * 1024,
        )

    def _has_asset(self, relative: str) -> bool:
        normalized = relative.lstrip("/").replace("\\", "/")
        snapshot = getattr(getattr(self, "server", None), "runtime_snapshot", None)
        if snapshot is not None:
            return normalized in snapshot.assets
        return os.path.isfile(os.path.join(DIST_DIR, normalized))

    def _send_asset(self, relative: str, status: int = 200) -> None:
        """Serve one startup-captured asset, refusing anything that escapes it."""
        dist = os.path.abspath(DIST_DIR)
        normalized_relative = relative.lstrip("/").replace("\\", "/")
        target = os.path.abspath(os.path.normpath(os.path.join(dist, normalized_relative)))
        try:
            contained = os.path.commonpath((dist, target)) == dist
        except ValueError:
            contained = False
        if not contained:
            self._send(404, b"not found", "text/plain")
            return
        snapshot = getattr(getattr(self, "server", None), "runtime_snapshot", None)
        startup_asset = snapshot.assets.get(normalized_relative) if snapshot is not None else None
        if snapshot is not None:
            if startup_asset is None:
                self._send(404, b"not found", "text/plain")
                return
            # The body and stat belong to the same startup capture. A later
            # Vite rebuild cannot replace bytes in this process.
            target = startup_asset.path
            body = startup_asset.body
            file_stat = startup_asset.stat
        else:
            if not os.path.isfile(target):
                self._send(404, b"not found", "text/plain")
                return
            with open(target, "rb") as file:
                body = file.read()
            file_stat = os.stat(target)
        if normalized_relative == "index.html" and snapshot is not None:
            # The document names the same capture that supplied its scripts and styles.
            # A later request for /api/runtime may already reach a different process.
            digest = snapshot.identity["static"]["sha256"]
            body = body.replace(b"__VALKAMA_STATIC_SHA256__", digest.encode("ascii"), 1)
        policy = None
        if normalized_relative.startswith("assets/"):
            policy = static_assets.hashed_asset_policy(
                target,
                file_stat=file_stat,
                if_none_match=self.headers.get("If-None-Match"),
                representation=body,
            )
            if policy["not_modified"]:
                self.send_response(304)
                self.send_header("Cache-Control", str(policy["cache_control"]))
                self.send_header("ETag", str(policy["etag"]))
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        extension = os.path.splitext(target)[1]
        self.send_response(status)
        self.send_header("Content-Type", CONTENT_TYPES.get(extension, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        if policy is not None:
            self.send_header("Cache-Control", str(policy["cache_control"]))
            self.send_header("ETag", str(policy["etag"]))
        if extension == ".html":
            for name, value in _NOT_FRAMED.items():
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def _send_index(self, status: int = 200) -> None:
        snapshot = getattr(getattr(self, "server", None), "runtime_snapshot", None)
        has_index = (
            "index.html" in snapshot.assets
            if snapshot is not None
            else os.path.isfile(os.path.join(DIST_DIR, "index.html"))
        )
        if not has_index:
            self._send(
                503,
                b"the board UI is not built: run 'npm ci && npm run build' in web",
                "text/plain",
            )
            return
        self._send_asset("index.html", status)

    def _hand_off_to_app(self, text: str, location: str, query: str) -> bool:
        """Start the app for this navigation and keep the browser's fallback link."""

        if "browser" in parse_qs(query).get("in", []):
            return False
        reference = text if text == desktop_app.QUESTIONS else planning_model.exact_reference(text)
        if reference is None or not http_security.is_person_navigation(self.headers):
            return False
        if not desktop_app.open_card(location, port=self.server.server_port):
            return False
        reveal, request_id = _question_order(urlparse(location).query)
        page, policy = desktop_app.handoff_page(
            reference,
            self.headers.get("Accept-Language"),
            reveal_question=reveal,
            request_id=request_id,
        )
        self._send(
            200,
            page,
            CONTENT_TYPES[".html"],
            headers={
                **_NOT_FRAMED,
                "Content-Security-Policy": f"{policy}; {_FRAME_ANCESTORS}",
                "Cache-Control": "no-store",
            },
        )
        return True

    def _follow_work_item_link(self, path: str, query: str) -> None:
        """Redirect to the card a link names, or let the app say why it cannot.

        The address is one a person follows, so every failure is answered by the
        app shell rather than by a JSON envelope: the shell reads the same address
        and explains it in the operator's language, with a next step. A store that
        cannot open is such a failure too, which is why this does not go through
        `_open_store`. The answer is never cached, because an item that is missing
        now may be filed a minute later and a binding can move.

        An address that leads to a card goes to the desktop app first when it is
        installed and this is a person's click; nothing else starts it.

        Of the address's query only the one order to the page goes on, spelled here and not
        copied from the request, and only in the one spelling the page reads.
        """

        text = unquote(path[len(_WORK_ITEM_LINK) + 1 :])
        if text == desktop_app.QUESTIONS:
            self._lead_to(text, _QUESTIONS_ROUTE, query)
            return
        try:
            conn = connect_for_read()
            try:
                location = planning_interactions.work_item_location(
                    PlanningRouting(conn, db_path()), text
                )
            finally:
                conn.close()
        except Exception:  # the shell's own read reports what went wrong
            self._send_index(503)
            return
        reveal, request_id = _question_order(query)
        if location is not None and reveal:
            location = f"{location}&{desktop_app.question_order(request_id)}"
        if location is None or _CARD_ROUTE.fullmatch(location) is None:
            self._send_index(404)
            return
        self._lead_to(text, location, query)

    def _lead_to(self, text: str, location: str, query: str) -> None:
        if self._hand_off_to_app(text, location, query):
            return
        self._send(
            302,
            b"",
            "text/plain",
            headers={"Location": location, "Cache-Control": "no-store"},
        )

    def do_GET(self) -> None:
        url = urlparse(self.path)
        if not self._require_validated_host():
            return
        if url.path == _WORK_ITEM_LINK or url.path.startswith(f"{_WORK_ITEM_LINK}/"):
            self._follow_work_item_link(url.path, url.query)
            return
        if url.path == "/api/security/bootstrap":
            self._send_bootstrap()
            return
        if url.path.startswith(planning_images.PATH_PREFIX):
            self._send_image(url.path.removeprefix(planning_images.PATH_PREFIX))
            return
        parameters = parse_qs(url.query, keep_blank_values=True)
        if url.path == _ACCOUNT_NAMES and parameters.get("profiles") == ["1"]:
            self._send_private_read(_account_directory, parameters)
            return
        if url.path == analytics_api.SKILL_PROFILE_PATH:
            self._send_private_read(analytics_api.read_skill_profile, parameters)
            return
        if url.path == "/api/session-transcript":
            # A tab opened before an upgrade refuses a field its schema does not name, so
            # each tab says what it reads: 1 for continuations, 2 for final answers as well. A
            # tab that says 3 was once given the session's name too, which has a read of its own.
            reads = self.headers.get("X-Valkama-Transcript-Continuation")
            self._send_private_read(
                lambda conn, query: session_transcript.read(
                    conn,
                    query,
                    continuation=reads in {"1", "2", "3"},
                    finals=reads in {"2", "3"},
                ),
                parameters,
            )
            return
        if url.path == memory_api.RECORD_PATH:
            self._send_private_read(
                memory_api.read_record, parameters, unavailable=memory_api.record_unavailable
            )
            return
        if url.path in (_DOCUMENT_RESOLVE, _DOCUMENT_READ, _DOCUMENT_SEARCH):
            self._answer_document(url.path, parameters)
            return
        if url.path == planning_api.TURN_RESULTS:
            # Its rows quote the agents' last messages, so it is as private as a transcript.
            try:
                http_security.require_same_origin_fetch(self.headers, self.server.security_context)
            except http_security.RequestRefusedError as error:
                self._refuse(error)
                return
        if url.path == "/api/open-places":
            self._send_open_places()
            return
        if url.path == "/api/open-plan":
            self._send_open_plan(parameters)
            return
        boundary = _boundary(_GET_BOUNDARIES, url.path)
        if boundary is not None:
            self._dispatch(boundary, url.path, query=url.query, parameters=parameters)
            return
        if url.path in ("/", "/index.html", _DOCUMENT_PAGE, _LIMITS_PAGE) or _is_spa_route(
            url.path
        ):
            self._send_index()
        elif _is_page_path(url.path) and not self._has_asset(url.path):
            self._send_index(404)
        elif not url.path.startswith("/api/"):
            self._send_asset(url.path)
        elif url.path == "/api/runtime":
            self._send_runtime()
        elif url.path == "/api/doctor":
            # The probe is off here on purpose: this request *is* a listener,
            # so asking the port would be the server checking itself and
            # reporting a match it cannot fail. `valkama doctor` runs it from
            # outside, where the answer means something.
            # Nor does it wait for a recovery point of a gigabyte to be read whole.
            body = json.dumps(doctor.diagnose(probe=False, wait=False), ensure_ascii=False)
            self._send(200, body.encode("utf-8"), "application/json")
        elif url.path == "/api/scopes":
            self._send_federated()
        elif url.path == "/api/search":
            search = parse_qs(url.query)
            if _first_value(search, "scope") == "all":
                self._send_federated(_first_value(search, "q") or "")
            else:
                self._send(400, b"search requires scope=all", "text/plain")
        elif url.path == "/api/ref":
            self._send_reference(parse_qs(url.query))
        elif url.path == "/api/commit":
            self._send_commit(parse_qs(url.query))
        elif url.path == "/api/session":
            self._send_session(_first_value(parse_qs(url.query), "id") or "")
        elif url.path == "/api/events":
            self._send_events(parameters)
        else:
            self._send(404, b"not found", "text/plain")

    def _send_bootstrap(self) -> None:
        try:
            http_security.require_same_origin_fetch(self.headers, self.server.security_context)
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return
        body = json.dumps(
            {"session_token": self.server.security_context.browser_session_token},
            separators=(",", ":"),
        )
        self._send(
            200,
            body.encode("utf-8"),
            "application/json",
            headers={"Cache-Control": "no-store"},
        )

    def _send_runtime(self) -> None:
        snapshot = getattr(getattr(self, "server", None), "runtime_snapshot", None)
        if snapshot is None:
            self._send(503, b"runtime identity unavailable", "text/plain")
        else:
            self._send(
                200,
                static_assets.canonical_json(snapshot.identity).encode("utf-8"),
                "application/json",
            )

    def _send_federated(self, query: str | None = None) -> None:
        primary = self._open_store(read=True)
        if primary is None:
            return
        with contextlib.closing(primary):
            try:
                answer = (
                    federated_spaces(primary=primary)
                    if query is None
                    else federated_search(query, primary=primary)
                )
            except (ValueError, scopes.ScopeError) as error:
                self._send(400, str(error).encode("utf-8"), "text/plain")
                return
        self._send_json(200, answer)

    def _send_reference(self, parameters: Mapping[str, list[str]]) -> None:
        conn = self._open_store(read=True)
        if conn is None:
            return
        with contextlib.closing(conn):
            try:
                kind = _first_value(parameters, "kind") or ""
                value = _first_value(parameters, "value") or ""
                answer = resolve_ref(kind, value, conn=conn)
            except ValueError as error:
                self._send(400, str(error).encode("utf-8"), "text/plain")
                return
        self._send_json(200, answer)

    def _send_commit(self, parameters: Mapping[str, list[str]]) -> None:
        # An attached commit, by its registered project and its hash: the
        # project's root is the only repository asked.
        try:
            repository = _first_value(parameters, "repository") or ""
            revision = _first_value(parameters, "hash") or ""
            if _first_value(parameters, "view") == "changes":
                commit_store = self._open_store(read=True)
                if commit_store is None:
                    return
                with contextlib.closing(commit_store):
                    answer = read_changes(
                        commit_store,
                        repository,
                        revision,
                        _first_value(parameters, "file"),
                        _first_value(parameters, "item") or "",
                    )
            else:
                answer = show_commit(repository, revision)
        except GitTooSlowError as error:
            # Nothing was wrong with what was asked: the reader may ask again.
            self._send_json(503, {"error": str(error)})
        except ValueError as error:
            self._send_json(400, {"error": str(error)})
        else:
            self._send_json(200, answer)

    def _send_session(self, session_id: str) -> None:
        session_store = self._open_store(read=True)
        if session_store is None:
            return
        try:
            body = json.dumps(session_context(session_store, session_id), ensure_ascii=False)
            self._send(200, body.encode("utf-8"), "application/json")
        except (ValueError, TypeError) as error:
            self._send(404, str(error).encode("utf-8"), "text/plain")
        finally:
            session_store.close()

    def _send_events(self, parameters: Mapping[str, list[str]]) -> None:
        view = (parameters.get("view") or ["planning"])[0]
        try:
            _require_sse_view(view)
        except ui_state.PlatformHttpError as error:
            self._answer(ui_state.error_response(error))
            return
        parameters, work = _asks_work(parameters)
        exact = bool({"project", "data_scope_id", "space_key"} & parameters.keys())
        if exact and (view != "planning" or len(parameters.get("view", [view])) != 1):
            self._send_json(400, {"error": "Exact scope requires one Planning view"})
            return
        since = parameters.get("since")
        if since is not None and (view != "planning" or len(since) != 1 or not since[0]):
            self._send_json(400, {"error": "since names one revision of a Planning view"})
            return
        scoped = {
            key: value for key, value in parameters.items() if key not in ("view", "since", "turns")
        }
        self._stream_events(
            _first_value(parameters, "space"),
            view=view,
            exact_parameters=scoped if exact else None,
            since=None if since is None else since[0],
            turns=parameters.get("turns") == ["1"],
            work=work,
        )

    def _send_private_read(
        self,
        read: Callable[[sqlite3.Connection, Mapping[str, list[str]]], tuple[int, dict]],
        parameters: Mapping[str, list[str]],
        *,
        unavailable: Callable[[], tuple[int, dict]] | None = None,
    ) -> None:
        """Only same-origin browser requests may read this uncached private content."""

        headers = {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Cross-Origin-Resource-Policy": "same-origin",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        }
        try:
            http_security.require_same_origin_fetch(self.headers, self.server.security_context)
        except http_security.RequestRefusedError as error:
            self._send_json(error.status, {"error": {"code": error.code}}, headers=headers)
            return

        def failed_to_open(error: Exception) -> None:
            status, body = unavailable() if unavailable else ui_state.error_response(error)
            self._send_json(status, body, headers=headers)

        conn = self._open_store(read=True, on_failure=failed_to_open)
        if conn is None:
            return
        try:
            status, result = read(conn, parameters)
        except analytics_api.AnalyticsHttpError as error:
            status, result = analytics_api.error_response(error)
        except session_transcript.InvalidQueryError:
            status, result = 400, {"error": {"code": "invalid_transcript_query"}}
        finally:
            conn.close()
        self._send_json(status, result, headers=headers)

    def _answer_document(self, path: str, parameters: Mapping[str, list[str]]) -> None:
        """Not a table row: a row sees neither the request's headers nor sets its own.

        Stricter than the reads beside it, which check only `Host`. Another site could
        not read this answer anyway, for want of CORS, but the check also takes away
        probing for what exists through a `<script>` or an `<img>`.
        """

        try:
            http_security.require_same_origin_fetch(self.headers, self.server.security_context)
        except http_security.RequestRefusedError as error:
            status, answer = error.status, {"error": {"code": error.code}}
        else:
            status, answer = _document_answer(path, parameters)
        self._send_json(status, answer, headers=_DOCUMENT_HEADERS)

    def _send_image(self, sha: str) -> None:
        """One picture an item holds, to the page's own fetch or `<img>` and nothing else.

        Checked like a document read rather than like the reads beside it: an
        `<img>` on another site carries that site in `Sec-Fetch-Site`, so it can
        neither show a picture nor learn that one exists.
        """

        try:
            http_security.require_same_origin_fetch(self.headers, self.server.security_context)
        except http_security.RequestRefusedError as error:
            self._send_json(error.status, {"error": {"code": error.code}}, headers=_IMAGE_HEADERS)
            return
        conn = self._open_store(read=True)
        if conn is None:
            return
        try:
            picture = planning_images.read(conn, sha)
        except planning_images.ImageRefusedError as error:
            status, body = planning_api.error_response(error)
            self._send_json(status, body, headers=_IMAGE_HEADERS)
            return
        finally:
            conn.close()
        self._send(200, picture.data, picture.media_type, headers=_IMAGE_HEADERS)

    def _receive_image(self, query: str) -> None:
        """Keep one pasted picture for the item `?item=` names, behind the browser's credential.

        Not a table row: the body is the picture's bytes, not a JSON object, and the
        limit is the picture's. The answer names the address to write into the text.
        """

        try:
            http_security.require_write_authorization(
                self.headers, self.server.security_context, adapter_endpoint=False
            )
            data = http_security.read_bytes(
                self.headers, self.rfile, max_bytes=planning_images.MAX_BYTES
            )
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return
        item = _first_value(parse_qs(query, keep_blank_values=True), "item") or ""
        conn = self._open_store()
        if conn is None:
            return
        try:
            with planning_calls.bind(planning_calls.browser(), _IMAGE_UPLOAD):
                answer = planning_images.store(conn, item, data)
        except planning_model.PlanningError as error:
            self._answer(planning_api.error_response(error))
            return
        except Exception:  # a failure past the checks names nothing it read
            self._send_generic_failure(500)
            return
        finally:
            conn.close()
        self._send_json(200, answer)

    def _send_open_places(self) -> None:
        """Say which places this machine can open, for the settings to offer."""

        try:
            http_security.require_same_origin_fetch(self.headers, self.server.security_context)
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return
        places = session_open.open_places()
        self._send_json(200, {"places": places}, headers={"Cache-Control": "no-store"})

    def _send_open_plan(self, parameters: Mapping[str, list[str]]) -> None:
        """Say what a click should do; only to this origin, since the answer names local paths."""

        try:
            http_security.require_same_origin_fetch(self.headers, self.server.security_context)
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return
        conn = self._open_store(read=True)
        if conn is None:
            return
        try:
            plan = session_open.plan_for_query(conn, parameters)
            self._send_json(200, plan, headers={"Cache-Control": "no-store"})
        except session_open.OpenPlanError as error:
            self._send_json(error.status, {"error": {"code": error.code, "message": error.message}})
        finally:
            conn.close()

    def _stream_events(
        self,
        board: str | None,
        view: str = "planning",
        exact_parameters: Mapping[str, list[str]] | None = None,
        since: str | None = None,
        turns: bool = False,
        work: bool = False,
    ) -> None:
        """Push one live read model on every database change; clients never poll.

        `since` is the revision of the space's model the page has just read. A first
        frame with that revision would repeat it, so the stream says `current` in its
        place. A browser coming back on its own sends `Last-Event-ID` to the same
        address, and is sent the frame whatever it says: the page treats the first
        frame after a dropped connection as news, and what it holds may be newer than
        the read the address names.
        """
        if self.headers.get("Last-Event-ID") is not None:
            since = None
        with contextlib.ExitStack() as cleanup:
            conn = self._open_store(read=True)
            if conn is None:
                return
            cleanup.callback(conn.close)
            source = conn
            space = board
            try:
                if exact_parameters is not None:
                    source, space = cleanup.enter_context(
                        PlanningRouting(conn, db_path()).planning_store(exact_parameters)
                    )
            except (ui_state.PlatformHttpError, ContractError) as error:
                self._answer(ui_state.error_response(error))
                return

            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            stream = watchers.WATCHERS.subscribe()
            cleanup.callback(watchers.WATCHERS.unsubscribe, stream)
            frames = EventFrames()
            # The live-work frame is the primary store's, whatever space the stream follows.
            live = LiveFrames(interval=LIVE_FRAME_SECONDS) if view in ("planning", "live") else None
            observed_version = source.execute("PRAGMA data_version").fetchone()[0]
            primary_version = conn.execute("PRAGMA data_version").fetchone()[0]
            agents_seen = planning_agents.signal(source) if view == "planning" else None
            next_files = time.monotonic() + AGENT_FILE_SECONDS

            def agent_news(pushed: bool) -> None:
                nonlocal agents_seen, next_files
                if view != "planning":
                    return
                now = time.monotonic()
                due = now >= next_files
                if not pushed and not due:
                    return
                if due:
                    next_files = now + AGENT_FILE_SECONDS
                seen = planning_agents.signal(source, reuse=None if due else agents_seen)
                if seen != agents_seen:
                    agents_seen = seen
                    event_id = seen.event_id if seen else 0
                    self.wfile.write(f"event: agents\ndata: {event_id}\n\n".encode())
                    self.wfile.flush()

            def send_live() -> bool:
                if live is None:
                    return False
                chunk = live.frame(live_text)
                if chunk is not None:
                    self.wfile.write(chunk)
                    self.wfile.flush()
                return chunk is not None

            # What every page asks alike is read once for all of them.
            follow = self.server.shared_reads.follow
            connect_shared = functools.partial(connect_for_read, across_threads=True)
            live_read: SharedRead[str] | None = None
            if live is not None:
                live_read = cleanup.enter_context(follow(("live", turns), connect_shared))
            board_read: SharedRead[_Board] | None = None
            if view == "planning" and source is conn:
                seed = (
                    self.server.planning_handoff.take(since)
                    if exact_parameters is not None and since is not None
                    else None
                )
                followed = ("board", space, _first_value(exact_parameters or {}, "project"), work)
                board_read = cleanup.enter_context(follow(followed, connect_shared, seed))
            last_read: float

            def live_text() -> str:
                def read(shared: sqlite3.Connection, _last: str | None) -> str:
                    return json.dumps(
                        live_frame.for_reader(shared, turns=turns),
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )

                if live_read is None:
                    return read(conn, None)
                registry = project_registry.read_registry()
                return live_read.read(read, max_age=LIVE_FRAME_SECONDS, beside=registry).value

            def refresh(
                selected: sqlite3.Connection, key: str | None, project: str | None
            ) -> tuple[float, str, str]:
                """When the board's model was built, its revision and its text."""

                def read(shared: sqlite3.Connection, last: _Board | None) -> _Board:
                    if last is not None:
                        model = last.checked.refresh(shared, space=key, project=project, work=work)
                        return (
                            last if model is None else _Board(last.checked, *read_model_text(model))
                        )
                    checked = PlanningStream()
                    first = checked.refresh(shared, space=key, project=project, work=work)
                    return _Board(checked, *read_model_text(first or {}))

                if board_read is None or selected is not conn:
                    # Attached stores may have an older schema and are reopened on each read.
                    model = planning_views.planning_payload(
                        selected, space=key, project=project, work=work
                    )
                    return time.monotonic(), *read_model_text(model)
                registry = project_registry.read_registry()
                found = board_read.read(read, max_age=STREAM_REREAD_SECONDS, beside=registry)
                return found.built, found.value.revision, found.value.text

            def push() -> None:
                nonlocal since, last_read
                current: object
                frame: bytes | None
                if view == "live":
                    return
                if view == "planning":
                    if exact_parameters is not None:
                        # A fresh routing on every push: a space that went away while
                        # the stream is open refuses here and closes the stream.
                        found = PlanningRouting(conn, db_path()).planning_read_model(
                            exact_parameters,
                            refresh,
                        )
                    else:
                        found = refresh(conn, board, None)
                    # A reread is due by the model's age, whichever page had it built.
                    last_read, revision, text = found
                    if since == revision:
                        frame = frames.held(revision)
                    else:
                        frame = frames.frame(text, event_id=revision)
                    since = None
                else:
                    current = {
                        "planning_spaces": planning_item_projects.spaces_shown(
                            conn, planning_service.list_planning_spaces(conn)
                        )
                    }
                    frame = frames.frame(json.dumps(current, ensure_ascii=False))
                if frame is not None:
                    self.wfile.write(frame)
                    self.wfile.flush()

            try:
                last_read = time.monotonic()
                push()
                agent_news(True)
                send_live()
                while True:
                    changed = False
                    try:
                        stream.get(timeout=0.4)
                        changed = True
                    except queue.Empty:
                        pass
                    current_version = source.execute("PRAGMA data_version").fetchone()[0]
                    current_primary = conn.execute("PRAGMA data_version").fetchone()[0]
                    reread = time.monotonic() - last_read >= STREAM_REREAD_SECONDS
                    if live is not None and (
                        changed or reread or current_primary != primary_version
                    ):
                        primary_version = current_primary
                        live.changed()
                    pushed = changed or current_version != observed_version or reread
                    if pushed:
                        observed_version = current_version
                        if view != "planning":
                            last_read = time.monotonic()
                        push()
                    agent_news(pushed)
                    # A read model's frames say when the stream is quiet; `live` has none.
                    if not send_live() and (view == "live" or not pushed):
                        self.wfile.write(b": keep-alive\n\n")
                        self.wfile.flush()
            except ui_state.PlatformHttpError, planning_model.StoreSchemaError:
                self.close_connection = True
            except CLIENT_DISCONNECT_ERRORS:
                pass

    def _answer_message_display(self) -> None:
        """Claude Code's display hook: linked text, or an empty answer to show the original.

        A refusal is the only other answer, and the client shows the original for that
        too. A failure past it answers empty, and what is logged is the failure's class
        alone, since the message of any exception here could quote the reply.
        """

        try:
            http_security.require_local_process(self.headers)
            payload = self._read_json(http_security.GLOBAL_JSON_LIMIT)
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return
        try:
            answer = display_links.answer(payload, open_read_only, db_path())
        except Exception as error:  # the reader sees the original text, whatever this was
            print(f"message display hook: {type(error).__name__}", file=sys.stderr)  # noqa: T201
            answer = {}
        if answer:
            self._send_json(200, answer)
        else:
            self._send(200, b"", "application/json")

    def do_POST(self) -> None:
        url = urlparse(self.path)
        path = url.path
        if not self._require_validated_host():
            return
        if path == display_links.HOOK_PATH:
            self._answer_message_display()
            return
        if path == _IMAGE_UPLOAD:
            self._receive_image(url.query)
            return
        try:
            http_security.require_write_authorization(
                self.headers,
                self.server.security_context,
                adapter_endpoint=path == "/api/ingest",
            )
            body_limit = 64 * 1024
            payload = self._read_json(body_limit)
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return
        boundary = _boundary(_POST_BOUNDARIES, path)
        if boundary is not None:
            if path == "/api/ingest":
                self._dispatch(boundary, path, payload=payload)
                return
            # Past the browser credential, the write is the owner's own UI: the
            # one writer this server can verify without a client's help. Every
            # Planning row it writes, including one an execution launch writes
            # on its behalf, points at a call that says so.
            with planning_calls.bind(planning_calls.browser(), path):
                self._dispatch(boundary, path, payload=payload)
            return
        # Every write this surface still owns has a row above. A transition, a
        # claim, a checklist tick and a summary are Planning's own boundary
        # (`/api/planning/...`), which is why nothing falls through here.
        self._send_not_found()

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        if not self._require_validated_host():
            return
        try:
            http_security.require_write_authorization(
                self.headers, self.server.security_context, adapter_endpoint=False
            )
            payload = self._read_json()
        except http_security.RequestRefusedError as error:
            self._refuse(error)
            return
        boundary = _boundary(_PUT_BOUNDARIES, path)
        if boundary is None:
            self._send_not_found()
            return
        self._dispatch(boundary, path, payload=payload)

    def do_OPTIONS(self) -> None:
        if not self._require_validated_host():
            return
        self._send(405, b"method not allowed", "text/plain", headers={"Allow": "GET, POST, PUT"})


def _quota_poll_store(store_path: str) -> sqlite3.Connection:
    """The poll thread's own connection: one that commits nothing by itself."""

    conn = hook_ingest.open_light(store_path, STORE_SCHEMA_VERSION)
    # Nobody waits for that thread, so it may wait for a writer.
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def serve_main(
    port: int,
    *,
    development_origin: str | None = None,
    adopted: socket.socket | None = None,
    waiting: tuple[socket.socket, tuple[str, int]] | None = None,
    ready: Callable[[], None] | None = None,
    all_day: bool = False,
) -> None:
    """Serve until stopped. `waiting` is a connection `on_demand` already accepted.

    `all_day` says the server was loaded to run all day, with nobody connected: such a
    listener also keeps the desktop app's tray icon up (`ops.app_icon`).
    """

    runtime_snapshot = static_assets.capture_runtime_snapshot(SOURCE_ROOT, DIST_DIR)
    if "index.html" not in runtime_snapshot.assets:
        # This process has no logger and no caller to return to: it is the
        # console surface, and stderr is where a server says what it found.
        print(  # noqa: T201
            f"warning: {DIST_DIR} has no build; run 'npm ci && npm run build' in web",
            file=sys.stderr,
        )
    # Only a listener which has acquired the endpoint may recover orphaned launches.
    # A second start on a busy port must leave the running listener's launches alone.
    with contextlib.ExitStack() as cleanup:
        server = PlatformHTTPServer(
            ("127.0.0.1", port), Handler, adopted=adopted, defer_security=True
        )
        if adopted is None:
            cleanup.callback(server.server_close)
        server.runtime_snapshot = runtime_snapshot
        with contextlib.closing(connect()) as startup:
            # Creating the token directory before the legacy store is adopted makes
            # a first launch look like a fresh installation with an empty board.
            server.configure_security(http_security.INSTALLATION_TOKEN_PATH, development_origin)
            server.runner_identity = _runner_store(startup)
            runner_path, _ = server.runner_identity
            server.owns_runner = cleanup.enter_context(store_lock.listener_lease(runner_path))
            closed = 0
            if server.owns_runner:
                closed = execution_service.close_open_executions(startup, "the platform restarted")
                startup.commit()
            maintenance = housekeeping.start_up(startup)
            housekeeping.start_transcript_sweep(startup, _report)
            poll_on = quota_settings.read(startup)["poll"]
        for line in maintenance:
            _report(line)
        if closed:
            _report(f"closed {closed} execution(s) left open by a previous process")

        primary = server.server_port == configuration.listener_port()
        cleanup.callback(analytics_api.close)
        cleanup.callback(housekeeping.start_pulse(_report).stop)
        cleanup.callback(housekeeping.start_planning_sweep(_report).stop)
        cleanup.callback(housekeeping.start_condition_checks(_report).stop)
        if primary:
            backups = housekeeping.start_backups(_report)
            if backups is not None:
                cleanup.callback(backups.stop)
            compression = housekeeping.start_archive_compression(_report)
            if compression is not None:
                cleanup.callback(compression.stop)
            cleanup.callback(housekeeping.start_prices(_report).stop)
            cleanup.callback(housekeeping.start_landed(_report).stop)
            keeper = app_icon.keep(port, _report) if all_day else None
            if keeper is not None:
                cleanup.callback(keeper.stop)
        cleanup.callback(housekeeping.start_usage(_report, alerts=primary).set)
        poll = quota_poll.Supervisor(
            runner_path, _report, open_store=lambda: _quota_poll_store(runner_path)
        )
        cleanup.callback(_stop_quota_poll, poll)
        quota_poll.SUPERVISOR = poll
        poll.apply(poll_on)
        threading.Thread(
            target=watchers.WATCHERS.run,
            kwargs={"alerts": primary, "store_path": runner_path},
            daemon=True,
        ).start()
        _report(f"Valkama on http://127.0.0.1:{server.server_port}/")
        if ready is not None:
            ready()
        # Until this point on-demand owns its original socket. It can still
        # return 503 and retry if loading the store or a service failed.
        if adopted is not None:
            cleanup.callback(server.server_close)
        if waiting is not None:
            server.process_request(*waiting)
        server.serve_forever()


def _report(line: str) -> None:
    print(line, file=sys.stderr)  # noqa: T201
