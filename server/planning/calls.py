"""Who made a Planning write call, and the one execution-tree row that says so.

A write call is one MCP tool call or one HTTP write. Each gets exactly one row in
`execution_events` (`kind = 'planning_write'`), and every Planning row the call
writes points at it through `call_id`. Identity lives there once, not copied onto
each event, comment or ref, and a write that logs no event — an edit, a ref, a
comment — still has its row.

The surface knows who is calling and the domain knows when it writes, so the two
meet through `bind`: the surface binds the call's identity for the duration of
the call, and the first write that needs `call_id` inserts the row. The row rides
the call's own transaction, so a refused call leaves none. A context variable is
what carries it rather than a parameter on every verb, because the tool table
and the runner reach the same verbs without passing one; it is per thread, which
is what the threaded HTTP listener needs.

A write made outside any bound call — the execution runner in the background —
writes `call_id` NULL and reads exactly like history written before identity
existed: unconfirmed.

A launch's claim is the one write the client never makes and still names its
session. Valkama starts the process, so it names the session the process runs
under before it exists, and the claim is taken in a call of the launch's own
(`launch`, source `launch`): a lease of that session, live while it runs and
released `leases.ENDED_GRACE` after it ends. The session is the client's identity
when it is assigned or resumed, and the launch's id on a fresh run of a client
that announces its own once it runs; what that client announces holds nothing.
Nothing else reads that call as an agent's: no client proved it, so it hands no
words over and moves no boundary of what a person said.

Verification is a pure function of what the client sent and of the pair its
hook left. Codex puts the session in `_meta` of every call. Claude Code repeats
the call's `tool_use_id` in `_meta["claudecode/toolUseId"]`, and its
`PreToolUse` hook, which is told that id with the session, leaves the pair
`tool_use_id → session` for the server to find (`hooks.pairs`). A model cannot
know the id of the call it is about to make, so it cannot leave a pair for it.

An older hook added the same object to the call as an `_identity` argument
instead, and what told it from one the model typed was the same id. It is still
read when no pair is found, so a session whose hook predates the pair keeps its
confirmation until it restarts. Neither `_meta` key is documented, so each is an
input to check, never an assumption, and each call records in `identity_source`
which way its session was found. The server's own environment and the free-text
`author` are never identity.
"""

from __future__ import annotations

import contextlib
import contextvars
import hashlib
import re
import sqlite3
import uuid
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field

from .. import sessions, utc
from ..canonical_json import canonical_json
from ..hooks import place as places
from ..sqlite_snapshot import write_lock
from . import model

KIND = "planning_write"
#: The stdio registration that carried the call. Independent of a session's identity.
TUNNEL_SOURCE = "mcp-tunnel"

CONFIRMED = "confirmed"
UNCONFIRMED = "unconfirmed"
#: The values `identity_state` takes. Code constants rather than a CHECK: a
#: widened CHECK means rebuilding the table under a snapshot.
STATES = (CONFIRMED, UNCONFIRMED)

#: Codex: a non-empty `_meta.sessionId`.
CODEX_META = "codex-meta"
#: Codex: `_meta.sessionId`, but an `_identity` argument that disagrees with it.
CODEX_META_MISMATCH = "codex-meta-mismatch"
#: Claude Code: the pair the hook left for `_meta["claudecode/toolUseId"]`.
CLAUDE_PAIR = "claude-pair"
#: Claude Code: `claudecode/toolUseId` in `_meta`, but no pair for it and no `_identity`.
CLAUDE_NO_PAIR = "claude-no-pair"
#: Claude Code: `_identity` whose `tool_use_id` equals `_meta["claudecode/toolUseId"]`.
CLAUDE_HOOK = "claude-hook"
#: Claude Code: `_identity`, but no `claudecode/toolUseId` in `_meta` to check it against.
CLAUDE_HOOK_UNVERIFIED = "claude-hook-unverified"
#: `_identity` whose `tool_use_id` differs from `_meta["claudecode/toolUseId"]`.
CLAUDE_HOOK_MISMATCH = "claude-hook-mismatch"
#: An MCP call that carried nothing verifiable.
MCP = "mcp"
#: An authorized browser write: the owner's own UI.
BROWSER = "browser"
#: A command-line write: `valkama signal`.
CLI = "cli"
#: A write Valkama makes itself: releasing a lease that expired.
VALKAMA = "valkama"
#: A launch's claim, for the session the launch starts: Valkama assigned or resumed it.
LAUNCH = "launch"
#: The values `identity_source` takes on a call row.
SOURCES = (
    CODEX_META,
    CODEX_META_MISMATCH,
    CLAUDE_PAIR,
    CLAUDE_NO_PAIR,
    CLAUDE_HOOK,
    CLAUDE_HOOK_UNVERIFIED,
    CLAUDE_HOOK_MISMATCH,
    MCP,
    BROWSER,
    CLI,
    VALKAMA,
    LAUNCH,
)

#: The argument an older `PreToolUse` hook adds. Removed before schema validation.
IDENTITY_ARGUMENT = "_identity"
#: Who signs a browser write that names no author: the owner.
OWNER_ACTOR = "user"

_CLAUDE_TOOL_USE = "claudecode/toolUseId"
#: Longest identifier accepted from a client; anything longer is not an id.
_ID_LIMIT = 200


@dataclass(frozen=True)
class Identity:
    """What a call proved, or claimed, about who made it."""

    state: str
    source: str
    session_id: str | None = None
    agent_id: str | None = None
    agent_type: str | None = None
    tool_use_id: str | None = None
    client: str | None = None
    client_version: str | None = None
    #: How the session is open, as the Claude hook read it for this call; never
    #: part of what was proved.
    opened_in: str | None = None
    #: A launch's: whether the session it proves is the client's own, which the client
    #: runs under and hears through (`launch`).
    own_session: bool = False


@dataclass
class _Call:
    identity: Identity
    tool: str
    via_tunnel: bool = False
    #: Found again by this on every write rather than cached as a row id: a
    #: savepoint rolled back mid-call can take the row with it.
    event_uid: str = field(default_factory=lambda: str(uuid.uuid4()))


_CURRENT: contextvars.ContextVar[_Call | None] = contextvars.ContextVar(
    "valkama_planning_call", default=None
)


def _text(value: object) -> str | None:
    """A client-supplied identifier, or None when it is not one."""

    if isinstance(value, str) and 0 < len(value) <= _ID_LIMIT and "\x00" not in value:
        return value
    return None


def identity_argument(value: object) -> dict[str, str] | None:
    """The hook's pair, or an older hook's `_identity` object; None when it is malformed.

    The contract is `{"session_id", "tool_use_id", "agent_id"?, "agent_type"?,
    "place"?}`, each a string. Anything else in it is ignored. A malformed one is
    dropped, never refused: the call is still the caller's work, only
    unconfirmed. `place` is a hint rather than identity: one outside the closed
    values is left out and costs the call nothing.
    """

    if not isinstance(value, Mapping):
        return None
    session_id = _text(value.get("session_id"))
    tool_use_id = _text(value.get("tool_use_id"))
    if session_id is None or tool_use_id is None:
        return None
    found = {"session_id": session_id, "tool_use_id": tool_use_id}
    for optional in ("agent_id", "agent_type"):
        if optional in value and value[optional] is not None:
            text = _text(value[optional])
            if text is None:
                return None
            found[optional] = text
    opened_in = value.get("place")
    if isinstance(opened_in, str) and opened_in in places.OPENED_IN:
        found["place"] = opened_in
    return found


def claude_tool_use(meta: object) -> str | None:
    """The `tool_use_id` whose pair to look for, or None for a call that has none.

    A Codex call names its session in `_meta` and is never looked up.
    """

    if not isinstance(meta, Mapping) or _text(meta.get("sessionId")) is not None:
        return None
    return _text(meta.get(_CLAUDE_TOOL_USE))


def verify_mcp(
    meta: object,
    argument: object,
    *,
    paired: object = None,
    client: str | None = None,
    client_version: str | None = None,
) -> Identity:
    """The identity of one MCP tool call, from its `_meta`, its pair and stripped `_identity`.

    `paired` is what `hooks.pairs.take` read for `claude_tool_use(meta)`, or
    None. A pair confirms the call only when it names that same id, so a pair is
    never borrowed by another call. With no pair, an older hook's `_identity` is
    verified as it always was; with neither, the call is unconfirmed, and its
    source says whether the client sent the key at all. `client` is what the
    handshake named, when there was one; otherwise the channel the identity came
    through names it.
    """

    meta = meta if isinstance(meta, Mapping) else {}
    claimed = identity_argument(argument)
    session_id = _text(meta.get("sessionId"))
    if session_id is not None:
        thread_id = _text(meta.get("threadId"))
        agent_id = thread_id if thread_id is not None and thread_id != session_id else None
        call_id = _text(meta.get("callId"))
        agrees = claimed is None or (
            claimed["session_id"] == session_id
            and (call_id is None or claimed["tool_use_id"] == call_id)
            and claimed.get("agent_id", agent_id) == agent_id
        )
        return Identity(
            state=CONFIRMED if agrees else UNCONFIRMED,
            source=CODEX_META if agrees else CODEX_META_MISMATCH,
            session_id=session_id,
            agent_id=agent_id,
            agent_type=claimed.get("agent_type") if claimed else None,
            tool_use_id=call_id,
            client=client or "codex",
            client_version=client_version,
        )
    tool_use = _text(meta.get(_CLAUDE_TOOL_USE))
    pair = identity_argument(paired) if tool_use is not None else None
    if pair is not None and pair["tool_use_id"] == tool_use:
        return Identity(
            state=CONFIRMED,
            source=CLAUDE_PAIR,
            session_id=pair["session_id"],
            agent_id=pair.get("agent_id"),
            agent_type=pair.get("agent_type"),
            tool_use_id=tool_use,
            client=client or "claude",
            client_version=client_version,
            opened_in=pair.get("place"),
        )
    if claimed is not None:
        if tool_use is None:
            state, source = UNCONFIRMED, CLAUDE_HOOK_UNVERIFIED
        elif claimed["tool_use_id"] == tool_use:
            state, source = CONFIRMED, CLAUDE_HOOK
        else:
            state, source = UNCONFIRMED, CLAUDE_HOOK_MISMATCH
        return Identity(
            state=state,
            source=source,
            session_id=claimed["session_id"],
            agent_id=claimed.get("agent_id"),
            agent_type=claimed.get("agent_type"),
            tool_use_id=tool_use if tool_use is not None else claimed["tool_use_id"],
            client=client or "claude",
            client_version=client_version,
            opened_in=claimed.get("place"),
        )
    return Identity(
        state=UNCONFIRMED,
        source=MCP if tool_use is None else CLAUDE_NO_PAIR,
        tool_use_id=tool_use,
        client=client or ("claude" if tool_use is not None else None),
        client_version=client_version,
    )


def browser() -> Identity:
    """An authorized browser write: the owner's UI, with no agent session behind it."""

    return Identity(state=CONFIRMED, source=BROWSER, client=BROWSER)


def valkama() -> Identity:
    """A write Valkama makes on its own account, such as releasing an expired lease."""

    return Identity(state=CONFIRMED, source=VALKAMA, client=VALKAMA)


def launch(session_id: str, client: str, *, own_session: bool) -> Identity:
    """A launch's claim, for the session it starts: proved by the launch, not by the client.

    `own_session` says whether that session is the client's own, the one the launch
    assigned or resumed, or the launch's own id for a client that announces its session
    only once it runs: only the client's own session holds as itself (`holder`).
    """

    return Identity(
        state=CONFIRMED,
        source=LAUNCH,
        session_id=session_id,
        client=client,
        own_session=own_session,
    )


@contextlib.contextmanager
def bind(identity: Identity, tool: str, *, via_tunnel: bool = False) -> Iterator[None]:
    """Make every Planning write inside this block part of one call."""

    token = _CURRENT.set(_Call(identity, tool, via_tunnel))
    try:
        yield
    finally:
        _CURRENT.reset(token)


def default_author() -> str | None:
    """Who signs a write that names no author, when the call itself says.

    A browser write is the owner's, so it is signed `user`. Anything else
    leaves the choice to Planning's own fallback.
    """

    call = _CURRENT.get()
    return OWNER_ACTOR if call is not None and call.identity.source == BROWSER else None


def current() -> Identity | None:
    """The identity of the call in progress, or None outside any call."""

    call = _CURRENT.get()
    return call.identity if call is not None else None


def confirmed_session() -> str | None:
    """The session the call in progress proved, or None when it proved none."""

    identity = current()
    if identity is None or identity.state != CONFIRMED:
        return None
    return identity.session_id


def caller() -> tuple[str | None, str | None] | None:
    """The session and agent the call in progress names, proved or not; None outside a call."""

    identity = current()
    return None if identity is None else (identity.session_id, identity.agent_id)


def from_agent() -> bool:
    """Whether an agent is making this call: bound, and neither the interface, Valkama nor a launch."""

    identity = current()
    return identity is not None and identity.source not in (BROWSER, VALKAMA, LAUNCH)


def by_valkama() -> bool:
    """Whether Valkama makes this call on its own account, such as bringing put-off work back."""

    identity = current()
    return identity is not None and identity.source == VALKAMA


def without_the_owner() -> bool:
    """Whether what this call does is no word of the owner's: an agent's write, or Valkama's.

    It decides nothing the owner is asked, lifts no wait for their word, and takes no work
    along on their acceptance. A launch is the person's act, and so is a write made outside
    any call, by a test or a script.
    """

    return from_agent() or by_valkama()


def by_person() -> bool:
    """Whether the person is making this call: an authorized write of the interface."""

    identity = current()
    return identity is not None and identity.source == BROWSER


#: The name a holder opens with, by the channel that proved the session. Named
#: after the channel rather than the handshake's `clientInfo`, so one client
#: reads the same whether or not it opened with `initialize`.
_CHANNEL_NAMES = {CODEX_META: "codex", CLAUDE_PAIR: "claude", CLAUDE_HOOK: "claude"}
#: The names a holder opens with. A launch that starts the client's own session holds as
#: that session under the client's name, one of these.
_HOLDER_NAMES = frozenset(_CHANNEL_NAMES.values())
#: The sources whose confirmed calls name a holder (`channel_holder`).
CHANNEL_SOURCES = tuple(_CHANNEL_NAMES)
#: The sources whose confirmed calls may take a claim that names a holder: the channels,
#: and a launch, whose claim names one only as its claim records it (`claim_holder`).
CLAIM_SOURCES = (*CHANNEL_SOURCES, LAUNCH)
_PLAIN_TEXT = r"[A-Za-z0-9._:-]{1,40}"
#: An identifier a holder carries as it is: what both clients send today.
_PLAIN_ID = re.compile(f"^{_PLAIN_TEXT}$")
_HOLDER_LABEL = re.compile(
    f"(?:{'|'.join(sorted(_HOLDER_NAMES))})"
    f"(?: agent ({_PLAIN_TEXT}))? \\(session ({_PLAIN_TEXT})\\)"
)


def holder(author: str | None) -> str:
    """Who this call is, as a claim or a checklist step records its holder.

    A call whose client proved its session holds as that session, whatever
    `author` it signs with: `codex (session 019a…)`, and inside a subagent
    `claude agent a7 (session 5937…)`. Agents used to sign claims as `claude`,
    `claude-code`, `agent` or a name of their own, so two sessions read as one
    holder and one session as several. A launch that starts the client's own
    session, one it assigned or resumed, holds as that session too, under the
    client it launched: `claude (session 5937…)`. Any other call — no identity,
    an unconfirmed one, the browser, the runner, a launch under its own id — holds
    by its `author`, as every claim did before.

    The label is text in `claim_ref` and `claimed_by`, so an earlier build reads
    it as the name it always held. `name (session id)` is also the spelling the
    web already parses into a name and a session.
    """

    identity = current()
    if identity is None or identity.state != CONFIRMED or identity.session_id is None:
        return model.actor(author)
    if identity.source == LAUNCH:
        launched = identity.own_session and identity.client in _HOLDER_NAMES
        held = holder_label(str(identity.client), identity.session_id) if launched else None
    else:
        held = channel_holder(identity.source, identity.session_id, identity.agent_id)
    return held if held is not None else model.actor(author)


def channel_holder(source: str, session_id: str, agent_id: str | None = None) -> str | None:
    """The holder a confirmed session, or an agent of it, holds as through `source`.

    None for a source that names no channel: such a call holds by its `author`.
    """

    name = _CHANNEL_NAMES.get(source)
    return holder_label(name, session_id, agent_id) if name is not None else None


def claim_holder(source: str, session_id: str, claim_ref: str) -> str | None:
    """The holder a claim taken through `source` by `session_id` names, as its conversation.

    A channel names it as `channel_holder` does. A launch's call alone does not say
    whether its session is the client's own, so its claim names that session only when
    `claim_ref` records it as the holder (`holder`); a launch under its own id names none.
    """

    if source != LAUNCH:
        return channel_holder(source, session_id)
    return claim_ref if holder_ids(claim_ref) == (label_id(session_id), None) else None


def holder_label(name: str, session_id: str, agent_id: str | None = None) -> str:
    """The text a holder is recorded as, for a reader asking who holds what."""

    if agent_id is not None:
        name += f" agent {label_id(agent_id)}"
    return f"{name} (session {label_id(session_id)})"


def holder_ids(label: str) -> tuple[str, str | None] | None:
    """The session and agent a `holder_label` carries; None for any other holder.

    Each comes back as the label spells it, so an id `_label_id` replaced comes
    back as its digest, which names no session. A person's or a runner's holder
    is free text and has no such form.
    """

    found = _HOLDER_LABEL.fullmatch(label)
    return (found.group(2), found.group(1)) if found is not None else None


def session_holder(label: str) -> str | None:
    """The holder a session's own conversation records, from its label or one of its agents'.

    None for a holder that is no `holder_label`.
    """

    found = _HOLDER_LABEL.fullmatch(label)
    if found is None:
        return None
    return f"{label.split(' ', 1)[0]} (session {found.group(2)})"


def label_id(value: str) -> str:
    """An id as a holder carries it: itself, or a short digest of one that is not plain.

    The digest keeps a label inside the 128 characters a holder may have and
    free of anything a name may not hold, without letting two ids collide.
    """

    if _PLAIN_ID.match(value):
        return value
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:16]


#: What `label_id` spells as a digest.
_DIGEST = re.compile("^[0-9a-f]{16}$")
#: The sessions whose id a label carries as its digest: longer than 40 characters, or
#: with one a plain id has not. Top-level ones only: a subagent's row, `<session>:<agent>`,
#: is often that long, but a subagent's label names its session, never that row.
_DIGESTED_SESSIONS = (
    "SELECT id FROM sessions WHERE parent_session_id = ''"
    " AND (length(id) > 40 OR id GLOB '*[^A-Za-z0-9._:-]*')"
)


def labelled_session(conn: sqlite3.Connection, spelled: str) -> str:
    """The session id a holder label spells as `spelled` (`holder_ids`).

    A plain id is itself. A digest is looked up among the sessions whose id a label
    carries that way, so a hold of such a session is read against the session it
    names; a digest no session row has, and any other text, comes back as it is.
    """

    if not _DIGEST.match(spelled):
        return spelled
    if conn.execute("SELECT 1 FROM sessions WHERE id = ?", (spelled,)).fetchone() is not None:
        return spelled
    for (session,) in conn.execute(_DIGESTED_SESSIONS):
        if label_id(str(session)) == spelled:
            return str(session)
    return spelled


@dataclass(frozen=True)
class BrowserReceipt:
    call_id: int
    item_id: str
    exact: bool


def _digest(payload: Mapping[str, object]) -> str:
    body = canonical_json(payload, ensure_ascii=True).encode()
    return hashlib.sha256(body).hexdigest()


def browser_intent(
    conn: sqlite3.Connection, path: str, token: str, payload: Mapping[str, object]
) -> BrowserReceipt | None:
    """Bind the first attempt to its browser intent, or return its committed call.

    The append-only event is already written in the same transaction as the result.
    Its unique key stores a digest of the request, never a second copy of the words.
    Hold the write lock from the lookup through the first attempt: a simultaneous
    retry must see either the result or a rollback. A replay keeps its fresh, unwritten
    call identity so observers cannot notify the owner about the same write again.
    """

    call = _CURRENT.get()
    if call is None or call.tool != path or not by_person():
        raise model.PlanningError("intent_id is for a browser write")
    try:
        intent = uuid.UUID(token)
    except ValueError as error:
        raise model.PlanningError("intent_id must be a UUIDv4") from error
    if str(intent) != token or intent.version != 4:
        raise model.PlanningError("intent_id must be a UUIDv4")
    prefix = f"browser:{token}:"
    digest = _digest(payload)
    uid = prefix + digest
    write_lock(conn)
    found = conn.execute(
        "SELECT id, work_item_id, event_uid, tool, kind, identity_source"
        " FROM execution_events WHERE event_uid GLOB ?",
        (prefix + "*",),
    ).fetchone()
    if found is None:
        call.event_uid = uid
        # A reloaded tab has the reply draft but never restores notification
        # choices. A second digest lets it check only that exact draft.
        if "mentions" in payload and ("reply_to" in payload or "reply_to_request" in payload):
            draft = {key: value for key, value in payload.items() if key != "mentions"}
            call.event_uid += ":draft:" + _digest(draft)
        return None
    saved = found["event_uid"]
    exact = saved == uid or saved.startswith(uid + ":draft:")
    if (
        found["tool"] != path
        or found["kind"] != KIND
        or found["identity_source"] != BROWSER
        or not found["work_item_id"]
    ):
        raise model.PlanningError("intent_id already belongs to a different write")
    if not exact and not saved.endswith(":draft:" + digest):
        raise model.PlanningError(
            "[intent_saved] An earlier version was saved. These changes were not applied."
        )
    return BrowserReceipt(int(found["id"]), str(found["work_item_id"]), exact)


def written(conn: sqlite3.Connection) -> tuple[int, str | None] | None:
    """The row of the call in progress and the item it acted on, once a write inserted it."""

    call = _CURRENT.get()
    if call is None:
        return None
    found = conn.execute(
        "SELECT id, work_item_id FROM execution_events WHERE event_uid = ?", (call.event_uid,)
    ).fetchone()
    return None if found is None else (int(found[0]), found[1])


def call_id(
    conn: sqlite3.Connection, work_item_id: str | None, *, edited: str | None = None
) -> int | None:
    """The row of the call in progress, inserted by its first write; None outside a call.

    `work_item_id` is what the call acted on, recorded only by the write that
    inserts the row: a link names its source item first. `edited` names the fields
    an edit changed, kept in the row's `reason`: an edit logs no event, so this is
    the only record that a person retitled an item rather than dragged it.
    """

    call = _CURRENT.get()
    if call is None:
        return None
    found = conn.execute(
        "SELECT id FROM execution_events WHERE event_uid = ?", (call.event_uid,)
    ).fetchone()
    if found is not None:
        return int(found[0])
    identity = call.identity
    inserted = conn.execute(
        "INSERT INTO execution_events(event_uid,kind,identity_state,identity_source,client,"
        "client_version,tool,session_id,agent_id,agent_type,tool_use_id,work_item_id,reason,source)"
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            call.event_uid,
            KIND,
            identity.state,
            identity.source,
            identity.client,
            identity.client_version,
            call.tool,
            identity.session_id,
            identity.agent_id,
            identity.agent_type,
            identity.tool_use_id,
            work_item_id,
            edited,
            TUNNEL_SOURCE if call.via_tunnel else None,
        ),
    )
    _heartbeat(conn, identity)
    return int(inserted.lastrowid or 0)


def _heartbeat(conn: sqlite3.Connection, identity: Identity) -> None:
    """Count a confirmed call as a sign of life of the session that made it.

    A client proved the session, so the session is working, whether or not its
    hooks reported anything: without this, an agent whose hooks are silent
    would watch its own lease lapse while it writes. The call names the
    top-level session even inside a subagent, and that row is the one a lease
    follows. A missing row is created, as a hook event would. A session that
    ended before this call was resumed by its client, so it is active again,
    and when the call says it is open another way, that is where it is now.
    """

    if identity.state != CONFIRMED or identity.session_id is None:
        return
    at = utc.seconds(utc.now())
    if sessions.touch(conn, identity.session_id, client=identity.client or "", at=at):
        # A call made now, after the session's end, is that session resumed.
        sessions.resume(conn, identity.session_id, at=at)
        if identity.opened_in:
            sessions.note_opened_in(conn, identity.session_id, identity.opened_in)


def acted_on(result: object) -> str | None:
    """The work item a write's answer names, for a call no write recorded yet."""

    if not isinstance(result, Mapping):
        return None
    for candidate in (result, result.get("work_item"), result.get("request")):
        if isinstance(candidate, Mapping) and isinstance(candidate.get("work_item_id"), str):
            return str(candidate["work_item_id"])
    return None
