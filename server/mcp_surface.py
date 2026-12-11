"""The MCP stdio surface: the tool catalogue, dispatch and the message loop.

`TOOLS` is the wire contract agents read, and `_OPS` binds each tool name to the
operation that answers it. Both belong together: a tool declared without an
operation, or the reverse, is only visible when the two are read side by side.
"""

from __future__ import annotations

import base64
import json
import sqlite3
import sys
import time
from collections.abc import Callable
from typing import NamedTuple

from . import housekeeping, launcher, static_assets, store_lock
from .alerts import emit as alert_emit
from .analytics import api as analytics_api
from .analytics import tools as analytics_tools
from .analytics import usage as analytics_usage
from .analytics import uses as analytics_uses
from .hooks import pairs as call_pairs
from .ops import configuration, tray
from .planning import acknowledgements, space_reader
from .planning import api as planning_api
from .planning import calls as planning_calls
from .planning import commits as planning_commits
from .planning import images as planning_images
from .planning import model as planning_model
from .planning import tools as planning_tools
from .platform import tools as platform_tools
from .store import connect, open_read_only
from .store_identity import metadata as store_metadata

# --- MCP over stdio ---------------------------------------------------------

# This server is dual-era, which the specification provides for by name: one
# process may serve both revisions at once, and it picks the era from how the
# client opens rather than from configuration.
#
# `MODERN_PROTOCOL` is revision 2026-07-28, which removed the handshake. Such a
# client declares its version in `params._meta` on every request and gets
# `UnsupportedProtocolVersionError` if this build does not implement it — the
# client's whole means of recovery, since there is no handshake to renegotiate
# in.
#
# `LEGACY_PROTOCOLS` are the handshake revisions. They are kept for the clients
# that have not moved, which is no longer known to include Claude Code: a wire
# capture of 2.1.232 shows it opening with `server/discover` at the modern
# revision and never sending `initialize` at all. The board vanishing from its
# sessions twice was this file answering in the wrong envelope, not the wrong
# era. No verified client measurement establishes Codex's era, and a legacy
# client cannot fall forward, so the handshake stays until it is.
#
# There is deliberately no combined list. The two are reached through different
# doors and are never offered as one menu: `server/discover` names the modern
# revision alone, because that is what a request's `_meta` may declare, and the
# handshake versions are only selectable by performing the handshake.
MODERN_PROTOCOL = "2026-07-28"
LEGACY_PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
PROTOCOL_VERSION_KEY = "io.modelcontextprotocol/protocolVersion"
# Reserved by the specification for exactly this refusal.
UNSUPPORTED_PROTOCOL_VERSION = -32022

# Behaviour hints clients use to decide what needs confirmation. Everything here
# is local and offline, so openWorldHint is false throughout.
_OPS: dict[str, Callable[[sqlite3.Connection, dict], object]] = {
    **platform_tools.OPS,
    # The neutral vocabulary, delegating to the same boundary the HTTP surface
    # uses. A name shared with a Board tool would shadow one silently, so the
    # assertion below refuses that rather than trusting the two lists to differ.
    **planning_tools.OPS,
    # Analytics publishes one read, of what an agent's context held, and no more
    # (`analytics.tools`): its numbers cost an agent context.
    **analytics_tools.OPS,
}

# Planning publishes one vocabulary, and it is the module's own.
_PLANNING_TOOLS = planning_tools.TOOL_NAMES

# The static module catalogue answers without consulting a store.
_COUNTED_TUNNEL_READS = frozenset(
    tool["name"]
    for tool in (*planning_tools.TOOLS, *analytics_tools.TOOLS)
    if tool["annotations"].get("readOnlyHint") is True
)

# Sent whole to every client, and a client keeps what fits: Claude Code 2.1.314
# cuts server instructions at 4096 characters and adds "… [truncated]", silently
# for the agent reading them. `test_mcp_surface` holds the text under that limit,
# so a new rule here has to earn its characters. The address rule stands early
# because it is the one an agent follows in every message it writes.
PLANNING_INSTRUCTIONS = (
    "Planned work lives in a planning space; the transition of apply_work_item_changes"
    " moves an item between the states its workflow declares. A category (triage, deferred,"
    " ready, active, review, completed, blocked, cancelled) names the one state that has"
    " it; a name the workflow lacks is refused with its states."
    " To the owner, Claude Code shows a plain MAIN-12 as a link; elsewhere write"
    f" [MAIN-12]({acknowledgements.work_item_url('MAIN-12')}). Never in a Valkama"
    " comment or description, where numbers link themselves."
    " A task, bug or improvement is worked. Umbrella work is kind=goal, or a stage"
    " under a parent at any depth: its description bounds the scope, children name it"
    " as parent, and nobody claims it; accepted by a move to ready, it shows state null"
    " and its container_state. Work an agent files outside accepted open goals and stages"
    ' starts in triage; acceptance: "assignment" accepts it on the owner\'s word.'
    " claim_work_item before starting: it is atomic and refuses naming the holder."
    " A claim starts the work: a task in triage, deferred or ready moves to the"
    " first active state (the answer's started says so), so send no transition."
    " Releasing an active task returns it to ready unless a checklist step is still held;"
    " with no ready state to return to, the release is refused."
    " A transition to any state but active or blocked ends the item's claim and"
    " step claims, so send no release after it; reopening restores none."
    " The holder of a claim or a step is the session your client proved, written"
    " as claim_ref 'codex (session <id>)'; author is only your name in the"
    " history, and the holder when no session is confirmed."
    " An item raised from a plan carries a source anchor"
    " (path#kb:xxxx) instead of a copy of the plan text."
    " claim_ready_work_item is the take-next queue of one space; withheld says why"
    " a task is not workable."
    " Guards refuse a transition: an active state needs a holder, review and a"
    " terminal state every checklist item closed and a summary, review also"
    " to_check, a blocked state a stated reason. Work that is not"
    " needed, duplicated or superseded closes in the cancelled state: it needs the"
    " summary but leaves undone steps open."
    " Items that are one change are merged with merge_work_items: each closes as the"
    " survivor's duplicate. A refusal names its guard; force=true carries the transition"
    " through and is recorded as an overridden event."
    " Blocking is a link, not a note: add a blocks link when the blocker is another"
    " item, a comment when it is external. A finding outside your item's steps is"
    " filed without a parent, linked in the create_work_item call:"
    " links=[{other, kind: discovered-from}], and claim=true when you fix it at once."
    " get_work_item_chain shows what an item's"
    " work grew into, its children and what was discovered from them: how much is"
    " closed, open and workable and whether it is growing or converging. A"
    " checklist holds what an item closes on; when agents split it, each must"
    " claim_work_item_checklist_item by stable item_id before work and tick it in"
    " checklist_ticks on completion. Item and checklist claims are independent."
    " Valkama attaches the commits a session makes; refs carry AgentMemory record"
    " ids materially used for the work."
    " Memory refs are one-way Valkama pointers; never infer or write a reverse"
    " relation inside AgentMemory. Valkama records the confirmed session behind"
    " every write and get_work_item lists them, so attach no session id as a ref."
    " Several writes to one item go in one apply_work_item_changes call, in the order"
    " of its groups and all or nothing. A"
    " step already done is sent as {text, done: true}; a step sent with the text of"
    " one the item has keeps its id, claim and tick; checklist_add appends new steps"
    " without the old ones."
    " History records every change with its author; get_work_item's events part"
    " returns it, so read it before assuming who did what. A write"
    " answers with an acknowledgement: its revision is expected_revision for the next"
    " write; verbose=true returns its card."
    " Finished work reaches a terminal state; delete_work_item is"
    " only for an item that should never have existed."
)


def catalogue() -> list[dict]:
    """Every tool this process publishes.

    There is nothing left to choose. While the Board domain existed this picked
    one of two vocabularies and held the choice for the life of the process,
    because `tools/list` is answered with a cache hint promising the list cannot
    change. One domain means one list.
    """

    return [*platform_tools.TOOLS, *planning_tools.TOOLS, *analytics_tools.TOOLS]


# The published input schemas are the contract and they name one spelling per
# argument. After a client compacts its context the schemas are out of view, and
# agents then write the argument the way the sentence reads: `reference` for the
# item, `to` for the state. Each of those cost a refused call and a second model
# request. These names are read here, at dispatch, and nowhere below: the schemas
# do not advertise them and the domain never sees one.
_ARGUMENT_SYNONYMS: dict[str, dict[str, str]] = {
    "create_work_item": {"planning_space_id": "space"},
    "list_work_items": {"planning_space_id": "space"},
    "search_work_items": {"planning_space_id": "space"},
    "get_planning_space": {"planning_space_id": "space", "id": "space"},
    "get_work_item_request": {"request_id": "id"},
}
# A tool that takes an `id` but has no argument called `ref` or `reference` of
# its own is read with those two as the item's reference; a table entry above
# wins where the same name means something else.
_ITEM_SYNONYMS = {"reference": "id", "ref": "id"}
# Where `id` is a work item, the field its description names, `work_item_id`, is
# read as it too. A request's or a space's `id` is not a work item, so not there.
_WORK_ITEM_SYNONYMS = {"work_item_id": "id"}
# An agent that wraps the groups of a batch in one argument means the groups. The
# client hands an argument the schema does not publish over as text, so the
# wrapper arrives as the JSON of that object, or as the object itself.
_WRAPPERS = {"apply_work_item_changes": "changes"}
_UNWRAPPED_EXAMPLE = '{"id": "MAIN-12", "claim": true, "comment": {"body": "…"}}'

_SCHEMAS: dict[str, dict] = {tool["name"]: tool["inputSchema"] for tool in planning_tools.TOOLS}

# The code of the refusal a call to a tool this build no longer publishes gets.
REMOVED_TOOL = "removed_tool"


def _synonyms(name: str) -> dict[str, str]:
    properties = _SCHEMAS[name]["properties"]
    found = (
        dict(_ITEM_SYNONYMS)
        if "id" in properties and not set(_ITEM_SYNONYMS) & set(properties)
        else {}
    )
    if properties.get("id") == planning_tools.WORK_ITEM_REFERENCE:
        found.update(_WORK_ITEM_SYNONYMS)
    return {**found, **_ARGUMENT_SYNONYMS.get(name, {})}


_SYNONYMS = {name: _synonyms(name) for name in _SCHEMAS}


def _unwrapped(name: str, arguments: dict) -> list[tuple[str, object]]:
    """The arguments as given, with a wrapper's entries read as arguments of their own."""

    wrapper = _WRAPPERS.get(name)
    if wrapper is None or wrapper not in arguments:
        return list(arguments.items())
    value = arguments[wrapper]
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            value = None
    unwrap = (
        f"send each group as an argument of its own, not inside '{wrapper}': {_UNWRAPPED_EXAMPLE}"
    )
    if not isinstance(value, dict):
        raise planning_api.PlanningHttpError(
            400, "invalid_request", f"{name}: '{wrapper}' is not one object of groups; {unwrap}"
        )
    outer = [(argument, given) for argument, given in arguments.items() if argument != wrapper]
    twice = sorted(set(value) & {argument for argument, _given in outer})
    if twice:
        raise planning_api.PlanningHttpError(
            400,
            "invalid_request",
            f"{name}: {_plural(twice, 'argument')} given both inside '{wrapper}' and beside"
            f" it; {unwrap}",
        )
    return outer + list(value.items())


def _expected(name: str) -> str:
    """The names the tool takes. A tool with one argument also says what it is."""

    schema = _SCHEMAS[name]
    properties = schema["properties"]
    if not properties:
        return "expected no arguments"
    required = schema.get("required", [])
    listed = []
    for argument, definition in properties.items():
        notes = ["required"] if argument in required else []
        if len(properties) == 1 and definition.get("description"):
            notes.append(definition["description"].rstrip("."))
        listed.append(f"'{argument}'" + (f" ({': '.join(notes)})" if notes else ""))
    return "expected " + ", ".join(listed)


def _plural(names: list[str], noun: str) -> str:
    quoted = ", ".join(f"'{argument}'" for argument in names)
    return f"{noun} {quoted}" if len(names) == 1 else f"{noun}s {quoted}"


def _canonical_arguments(name: str, arguments: object) -> dict:
    """The arguments of a Planning tool under the names its schema publishes.

    A synonym is read as the canonical name when that one is absent, and a call
    that gives both with different values is refused rather than resolved by
    guessing which the caller meant. An argument the schema does not have, and
    a required one that is missing, are refused naming the tool and the names it
    does take, so a caller whose schema is out of view can correct itself in one
    call. A batch whose groups came wrapped in one argument is read unwrapped,
    and each group is then held to the same rules.
    """

    if not isinstance(arguments, dict):
        raise planning_api.PlanningHttpError(
            400, "invalid_request", f"{name}: arguments must be an object"
        )
    schema = _SCHEMAS[name]
    synonyms = _SYNONYMS[name]
    resolved: dict = {}
    given: dict[str, str] = {}
    unknown: list[str] = []
    for argument, value in _unwrapped(name, arguments):
        target = argument if argument in schema["properties"] else synonyms.get(argument)
        if target is None:
            unknown.append(argument)
        elif target in resolved and resolved[target] != value:
            raise planning_api.PlanningHttpError(
                400,
                "invalid_request",
                f"{name}: '{given[target]}' and '{argument}' both set '{target}' to"
                f" different values; pass only '{target}'",
            )
        else:
            resolved.setdefault(target, value)
            given.setdefault(target, argument)
    says = planning_model.retired_field(unknown)
    if says is not None:
        raise planning_api.PlanningHttpError(400, "invalid_request", f"{name}: {says}")
    missing = [argument for argument in schema.get("required", []) if argument not in resolved]
    if unknown or missing:
        problems = []
        if unknown:
            problems.append(_plural(unknown, "unknown argument"))
        if missing:
            problems.append(_plural(missing, "missing argument"))
        message = f"{name}: {'; '.join(problems)}; {_expected(name)}"
        if unknown and missing:
            message += ". No operation ran."
        raise planning_api.PlanningHttpError(400, "invalid_request", message)
    return resolved


def _signed(name: str, arguments: dict) -> dict:
    """A planning write that names no author is signed with the configured one.

    The client that spawned this process names itself through `VALKAMA_AUTHOR`,
    so the surface resolves that here and hands the boundary a value. Planning
    keeps its own `agent` fallback for when nothing is configured either.
    """

    if "author" not in _SCHEMAS[name]["properties"] or arguments.get("author") not in (None, ""):
        return arguments
    author = configuration.configured("author")
    return arguments if author is None else {**arguments, "author": author}


class _Client(NamedTuple):
    """What the handshake said about the client, when there was one."""

    name: str | None = None
    version: str | None = None


def _client(params: dict) -> _Client:
    info = params.get("clientInfo")
    if not isinstance(info, dict):
        return _Client()
    name, version = info.get("name"), info.get("version")
    return _Client(
        name[:200] if isinstance(name, str) and name else None,
        version[:200] if isinstance(version, str) and version else None,
    )


def _store_file(conn: sqlite3.Connection) -> str:
    """The file of the store this call writes to; empty for a store in memory."""

    try:
        return store_metadata.database_file(conn)
    except sqlite3.Error:
        return ""


def _pair(conn: sqlite3.Connection, meta: object) -> object | None:
    """The pair a Claude Code `PreToolUse` hook left for this call, taken; None for none."""

    tool_use = planning_calls.claude_tool_use(meta)
    path = _store_file(conn) if tool_use is not None else ""
    if tool_use is None or not path:
        return None
    return call_pairs.take(path, tool_use, now=time.time(), monotonic=time.monotonic())


def _prepared(
    name: str, arguments: dict, meta: object, client: _Client | None, paired: object = None
) -> tuple[planning_calls.Identity, dict]:
    """Who is calling this tool, and its arguments under their published names.

    `_identity` is what an older client `PreToolUse` hook adds to every call, so
    it is taken out here, for every tool and before any schema is consulted: no
    published schema names it, and a tool refusing it would fail every call of
    a client with that hook installed. It reaches no domain code as an argument.
    `paired` is the pair the current hook left instead (`_pair`).
    """

    arguments = dict(arguments) if isinstance(arguments, dict) else arguments
    claimed = (
        arguments.pop(planning_calls.IDENTITY_ARGUMENT, None)
        if isinstance(arguments, dict)
        else None
    )
    replacement = planning_tools.REMOVED_TOOLS.get(name)
    if replacement is not None:
        raise planning_api.PlanningHttpError(
            404,
            REMOVED_TOOL,
            f"{name} is no longer a Valkama tool; call {replacement}. This session's tool"
            " list predates the change: restart the client session to load the current one.",
        )
    if name not in _OPS:
        raise ValueError(f"unknown tool {name!r}")
    if name in _PLANNING_TOOLS:
        arguments = _signed(name, _canonical_arguments(name, arguments or {}))
    client = client or _Client()
    identity = planning_calls.verify_mcp(
        meta, claimed, paired=paired, client=client.name, client_version=client.version
    )
    return identity, arguments or {}


def call_tool(
    conn: sqlite3.Connection,
    name: str,
    arguments: dict,
    *,
    meta: object = None,
    client: _Client | None = None,
) -> object:
    """Run one tool as one call, under the identity its client proved. The caller commits."""

    identity, prepared = _prepared(name, arguments, meta, client, _pair(conn, meta))
    with planning_calls.bind(identity, name):
        return _OPS[name](conn, prepared)


def run_tool_call(
    conn: sqlite3.Connection,
    name: str,
    arguments: dict,
    *,
    meta: object = None,
    client: _Client | None = None,
    via_tunnel: bool = False,
) -> object:
    """One tool call as the stdio loop runs it: answered, committed, then alerted on.

    What the call owes the owner is read while the call is still bound, because who
    made it is known only there, and handed over only after the commit: a refused
    call raises before either, and a commit that fails hands nothing over. Nothing
    here waits for a toast. A close the call made names, once it is committed, the
    commits made behind it that no hook reported (`commits.with_unreported`).
    """

    identity, prepared = _prepared(name, arguments, meta, client, _pair(conn, meta))
    try:
        with (
            planning_calls.bind(identity, name, via_tunnel=via_tunnel),
            planning_commits.closes() as closed,
        ):
            data = _OPS[name](conn, prepared)
            due = alert_emit.due_after_write(conn)
        # The write has to be committed here. Board operations committed inside
        # themselves; the Planning service leaves the transaction to its caller, so
        # without this every tool write an agent made was rolled back when the
        # process ended.
        conn.commit()
    except BaseException:
        # The caller rolls the write back; what it noted for after the commit goes too.
        planning_images.forget(conn)
        raise
    planning_images.settle(conn)
    alert_emit.send(due)
    answer = planning_commits.with_unreported(conn, closed, data)
    if via_tunnel and name in _COUNTED_TUNNEL_READS:
        analytics_uses.count_read(
            "context_mcp" if name == "read_context_usage" else None,
            tunnel_store=_store_file(conn),
            serving=conn,
        )
    elif name == "read_context_usage":
        analytics_uses.count_read("context_mcp", serving=conn)
    return answer


def _compact(payload: object) -> str:
    """A tool result as one line of JSON.

    The client is a model reading the text, and indentation is tokens it pays for
    on every call without learning anything from them.
    """

    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def tool_result(data: object) -> dict[str, object]:
    """A tool's answer as its result: one line of JSON, or a picture and a line about it.

    A picture is an image block a client shows its model, followed by the facts
    about it as the usual line, so a client that shows no images still reads them.
    """

    if isinstance(data, planning_images.Picture):
        facts = {"sha256": data.sha256, "media_type": data.media_type, "size": len(data.data)}
        return {
            "content": [
                {
                    "type": "image",
                    "data": base64.b64encode(data.data).decode("ascii"),
                    "mimeType": data.media_type,
                },
                {"type": "text", "text": _compact(facts)},
            ],
            "isError": False,
        }
    return {"content": [{"type": "text", "text": _compact(data)}], "isError": False}


def _write_message(payload: dict) -> None:
    # bytes, not text: Windows text stdout would turn \n into \r\n
    sys.stdout.buffer.write((json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()


# Appended to a tool result once this process is provably running code its
# launcher no longer starts. Written for the agent that receives it: it says what
# is wrong with the answer it just got, and the one action that fixes it.
#
# A process the stdio front runs never sends it: the front starts it without the
# launcher in its environment and follows the pin itself (`mcp_front`). What is
# left is a process with no front -- a checkout run whose sources changed, or a
# release the launcher started while its own files had drifted.
STALE_BUILD_WARNING = (
    "WARNING: this Valkama MCP server is running code its launcher no longer"
    " starts — the source changed, or the launcher was pinned to another release,"
    " after this process started, and a client session opened now would get a"
    " different build. The result above came from the old one. Restart this"
    " client session so it spawns the current server, and treat anything"
    " surprising above as possibly stale."
)


def _unsupported_version(msg_id: object, requested: object) -> dict[str, object]:
    """The one refusal a client can act on: what it asked for, and what exists."""

    return {
        "jsonrpc": "2.0",
        "id": msg_id,
        "error": {
            "code": UNSUPPORTED_PROTOCOL_VERSION,
            "message": "Unsupported protocol version",
            "data": {"supported": [MODERN_PROTOCOL], "requested": requested},
        },
    }


# How long a client may hold the answer to `tools/list` or `server/discover`.
# Both are constants of this build: they cannot change while the process lives.
# A new build arrives as a new process -- under the launcher, behind the same
# stdio front, which declares `listChanged` and tells a client that can hear it
# when the list changed; otherwise with a new client session, which fetches them
# again anyway. A short hint would therefore buy nothing but re-fetches of
# identical bytes.
CACHE_HINTS = {"ttlMs": 3_600_000, "cacheScope": "public"}


def _in_era(
    result: dict[str, object], legacy_era: str | None, *, cacheable: bool = False
) -> dict[str, object]:
    """Put an answer in the envelope its era requires.

    Revision 2026-07-28 moved `resultType` onto the base result: every result
    carries it, and `complete` is the value for one that is not asking for more
    input. The same revision requires caching hints on the results a client is
    allowed to keep -- `tools/list` and `server/discover` here. Neither omission
    is cosmetic: a modern client rejects the whole answer, which is how the tool
    list disappeared twice while the connection itself looked healthy.

    The handshake revisions define none of these fields and their clients are
    told to read an absent `resultType` as `complete`, so putting any of them
    there would state a promise those clients have no way to check.
    """

    if legacy_era is not None:
        return result
    envelope: dict[str, object] = {"resultType": "complete", **result}
    if cacheable:
        envelope.update(CACHE_HINTS)
    return envelope


class _StaleNotice:
    """Which answers of a drifted process carry the warning.

    The agent keeps a warning in its context once it has read it, and every later
    request pays for each copy again. So the first answer after the drift carries
    it, and a reminder follows only after a long gap, in case the first one was
    compacted away -- a few in all, never one per answer.
    """

    LIMIT = 3
    INTERVAL_SECONDS = 30 * 60

    def __init__(self, clock: Callable[[], float] | None = None) -> None:
        self._clock = clock or time.monotonic
        self._sent = 0
        self._last: float | None = None

    def due(self) -> bool:
        if self._sent >= self.LIMIT:
            return False
        now = self._clock()
        if self._last is not None and now - self._last < self.INTERVAL_SECONDS:
            return False
        self._sent += 1
        self._last = now
        return True


def _append_stale_warning(result: dict[str, object]) -> dict[str, object]:
    """Add the warning as a further content block, never in place of the answer.

    Appended rather than prepended because `content[0]` is the payload and
    callers parse it as one.
    """

    blocks = result.get("content")
    if isinstance(blocks, list):
        blocks.append({"type": "text", "text": STALE_BUILD_WARNING})
    return result


def _report(line: str) -> None:
    """One diagnostic line on stderr: stdout is the protocol."""

    print(f"valkama: {line}", file=sys.stderr)  # noqa: T201


def read_space_main(key: str) -> None:
    """Do not start housekeeping, the tray, ingestion or normal tool dispatch."""

    conn = open_read_only()
    try:
        reader = space_reader.Reader(conn, key)
        watch = static_assets.SourceWatch(static_assets.SOURCE_ROOT)
        _mcp_loop(conn, watch, space_reader.catalogue(), reader=reader)
    finally:
        conn.close()


def mcp_main(*, via_tunnel: bool = False) -> None:
    """Own the stdio session and its database handle."""
    try:
        conn = connect()
    except store_lock.LockTimeoutError as error:
        # Another process is bringing the store up. Said in its own exit status,
        # which is all a session's MCP front sees, so the front can try again.
        _report(f"{error}; the store is busy, so this server did not start")
        raise SystemExit(store_lock.BUSY_EXIT_STATUS) from error
    loops: list[housekeeping.Background] = []
    try:
        # Before the first request, and bounded: a lease that lapsed while no
        # session ran is released here rather than reported as held to the
        # first reader, and the planning sweep repeats that while the loop runs.
        # The transcript sweep has no such bound, so it runs beside the loop and
        # `initialize` never waits for it.
        for line in housekeeping.start_up(conn):
            _report(line)
        housekeeping.start_transcript_sweep(conn, _report)
        loops.append(housekeeping.start_pulse(_report))
        loops.append(housekeeping.start_planning_sweep(_report))
        source_watch = static_assets.SourceWatch(
            static_assets.SOURCE_ROOT, launched_from=launcher.pinned_source_reader()
        )
        _mcp_loop(conn, source_watch, catalogue(), via_tunnel=via_tunnel)
    finally:
        # The client is gone, so a question it asked a moment ago must not wait
        # out the window, or be the reason this process lingers.
        alert_emit.flush()
        for loop in loops:
            loop.stop()
        conn.close()


def _mcp_loop(
    conn: sqlite3.Connection,
    source_watch: static_assets.SourceWatch,
    tools: list[dict],
    *,
    reader: space_reader.Reader | None = None,
    via_tunnel: bool = False,
) -> None:
    # The client owns this process's lifetime, so it cannot replace itself when
    # the tree moves. It can refuse to let the drift go unmentioned.
    stale_notice = _StaleNotice()
    # Which era this process ended up in, decided by the first client that says
    # so and then fixed: `None` until an `initialize` arrives, the agreed
    # handshake version afterwards. The specification scopes that choice to the
    # stdio process, and one process only ever has one client.
    legacy_era: str | None = None
    # Who the handshake said the client is; a modern client sends none.
    client = _Client()
    release_version = static_assets.release_version()
    # The tray module holds the mutex handles for as long as this session
    # does; releasing them is what lets the next session own the icon.
    if reader is None:
        tray.start()
    # Which vocabulary this process speaks, chosen with the catalogue: an
    # agent reading Board instructions while holding Planning tools is how
    # a half-finished rename reaches the client.
    instructions = PLANNING_INSTRUCTIONS if reader is None else space_reader.INSTRUCTIONS
    # bytes, not text: Windows text stdin would decode requests with the locale
    # codepage, silently mojibaking every non-ASCII character into the store.
    # json.loads on bytes detects UTF-8 itself, same as the desktop HTTP path.
    for raw in sys.stdin.buffer:
        if not raw.strip():
            continue
        try:
            message = json.loads(raw)
        except json.JSONDecodeError, UnicodeDecodeError:
            continue
        if not isinstance(message, dict):
            # A frame that parses but is not a request object is skipped like
            # unparseable bytes. A malformed frame from any client or adapter
            # must not end the session: reaching `.get` on a list would raise
            # out of the loop and take the whole process with it.
            continue
        method = message.get("method")
        msg_id = message.get("id")
        sent_params = message.get("params")
        params = sent_params if isinstance(sent_params, dict) else {}
        if method == "server/discover":
            # Answered whatever version the caller asked for, including none and
            # including one this build has never heard of. Discovery is how a
            # client finds out which versions exist, so refusing it over the
            # version it is trying to discover would be a closed loop.
            _write_message(
                {
                    "jsonrpc": "2.0",
                    "id": msg_id,
                    "result": {
                        "resultType": "complete",
                        **CACHE_HINTS,
                        # Only the modern revision: this list is what a client
                        # may put in a request's `_meta`, and the handshake
                        # versions are not reachable that way. They are a
                        # different door, opened by `initialize`, not a choice
                        # offered here.
                        "supportedVersions": [MODERN_PROTOCOL],
                        "capabilities": {"tools": {}},
                        "instructions": instructions,
                        "_meta": {
                            # Build metadata, not decoration: the release number
                            # alone was a literal that never moved, so two
                            # servers from different checkouts introduced
                            # themselves identically and nothing downstream
                            # could tell them apart.
                            "io.modelcontextprotocol/serverInfo": {
                                "name": "valkama",
                                "version": f"{release_version}+{source_watch.build_id}",
                            }
                        },
                    },
                }
            )
            continue
        if method == "initialize":
            # An `initialize` puts this process in the legacy era for the rest
            # of its life, which is the scope the specification gives a stdio
            # server. A client that opens with it has no way to fall forward,
            # so answering it is the difference between a working board and a
            # red entry in its server list. Codex 0.166.0 opens with it unless
            # its `mcp_2026_07_28` feature is on, as its source reads; Claude
            # Code does when told to negotiate the legacy revision.
            wanted = params.get("protocolVersion")
            legacy_era = wanted if wanted in LEGACY_PROTOCOLS else LEGACY_PROTOCOLS[0]
            client = _client(params)
            if msg_id is not None:  # a notification cannot be answered
                _write_message(
                    {
                        "jsonrpc": "2.0",
                        "id": msg_id,
                        "result": {
                            "protocolVersion": legacy_era,
                            "capabilities": {"tools": {}},
                            "serverInfo": {
                                "name": "valkama",
                                "version": f"{release_version}+{source_watch.build_id}",
                            },
                            "instructions": instructions,
                        },
                    }
                )
            continue
        if legacy_era is None:
            # No handshake has happened, so this is a modern request and carries
            # its own version. A notification cannot be answered, so a
            # wrong-version notification is dropped rather than reported.
            meta = params.get("_meta")
            version = meta.get(PROTOCOL_VERSION_KEY) if isinstance(meta, dict) else None
            if version != MODERN_PROTOCOL:
                if msg_id is not None:
                    _write_message(_unsupported_version(msg_id, version))
                continue
        if method == "tools/list":
            _write_message(
                {
                    "jsonrpc": "2.0",
                    "id": msg_id,
                    "result": _in_era({"tools": tools}, legacy_era, cacheable=True),
                }
            )
        elif method == "tools/call":
            try:
                if reader is not None:
                    data: object = reader.call(params.get("name"), params.get("arguments"))
                else:
                    data = run_tool_call(
                        conn,
                        params.get("name", ""),
                        params.get("arguments") or {},
                        meta=params.get("_meta"),
                        client=client,
                        via_tunnel=via_tunnel,
                    )
                result = tool_result(data)
            except (planning_model.PlanningError, planning_api.PlanningHttpError) as error:
                # A guard refusal, a stale write and a refused argument are
                # answers, not crashes, so they carry the same structured body
                # and code the HTTP boundary sends.
                conn.rollback()
                payload = planning_api.error_response(error)[1]
                result = {
                    "content": [{"type": "text", "text": _compact(payload)}],
                    "structuredContent": payload,
                    "isError": True,
                }
            except analytics_usage.UsageQueryError as error:
                # Analytics refuses a request in the body its HTTP read refuses with.
                conn.rollback()
                payload = analytics_api.error_response(error)[1]
                result = {
                    "content": [{"type": "text", "text": _compact(payload)}],
                    "structuredContent": payload,
                    "isError": True,
                }
            except Exception as error:
                conn.rollback()
                result = {
                    "content": [{"type": "text", "text": f"{type(error).__name__}: {error}"}],
                    "isError": True,
                }
            if source_watch.drifted() and stale_notice.due():
                result = _append_stale_warning(result)
            _write_message({"jsonrpc": "2.0", "id": msg_id, "result": _in_era(result, legacy_era)})
        elif method == "ping":
            _write_message({"jsonrpc": "2.0", "id": msg_id, "result": _in_era({}, legacy_era)})
        elif msg_id is not None:
            _write_message(
                {
                    "jsonrpc": "2.0",
                    "id": msg_id,
                    "error": {"code": -32601, "message": f"method not supported: {method}"},
                }
            )
