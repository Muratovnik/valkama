"""What a client's journal says in a form this build does not know: counted, never guessed.

The reader takes the records and fields it knows and passes over the rest, so a client
that renames its usage counters loses the owner's spending without an error. This module
looks at each parsed record beside the reader and keeps the names of what differs:

- `missing`: a field the reader needs is not there, so what it held is not counted;
- `new`: a kind of record, or a counter in a usage object, that this build does not know.

Only names a client's format defines are kept, held to one short pattern, and never a
value. They live in the state of the run that met them, with the version its records
named, and `valkama doctor` reads them (`usage_store.SHAPES_BY_CLIENT`). A client update
that adds a harmless kind is answered by adding it to the lists below.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping

from .. import utc
from .journal_values import _journal_timestamp
from .usage_targets import CLAUDE, CODEX

MISSING = "missing"
NEW = "new"

#: The key of a run's state that holds what its records said differently.
STATE_KEY = "shapes"
#: The most names one run keeps of each sort: a format that changed whole says so in fewer.
_MOST_NAMES = 12
_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,47}")
_VERSION = re.compile(r"[0-9]{1,6}(?:\.[0-9]{1,6}){1,3}(?:[-+][A-Za-z0-9.]{1,32})?")
#: What a name that is no short plain word is called.
UNREADABLE = "unrecognized"

CLAUDE_USAGE = "assistant.message.usage"
CODEX_RECORD_USAGE = "token_usage_record.usage"
CODEX_TOTAL_USAGE = "token_count.total_token_usage"


_CODEX_USAGE = (
    "cache_write_input_tokens cached_input_tokens input_tokens output_tokens"
    " reasoning_output_tokens total_tokens"
)


def _under(at: str, names: str) -> frozenset[str]:
    return frozenset(f"{at}.{name}" for name in names.split())


#: What the records of each client hold, as this build knows it: the kinds of record, and
#: the fields of the usage objects. Claude Code up to 2.1.354 and Codex up to 0.177.3, whose
#: `retained_context` keeps an answered question for a later compaction and whose
#: `thread_goal_updated` says a goal's state: neither holds a spend to count.
KNOWN = {
    CLAUDE: frozenset(
        [
            "agent-color",
            "agent-name",
            "agent-setting",
            "ai-title",
            "api-request",
            "api-request-blob",
            "api-request-route",
            "api-request-shape",
            "assistant",
            "atis-latch",
            "attachment",
            "bridge-session",
            "call-started",
            "cost-state",
            "custom-title",
            "data-flow-incomplete",
            "data-flow-records",
            "derived-from",
            "file-history-delta",
            "file-history-snapshot",
            "history-suppression",
            "isolation-latch",
            "last-prompt",
            "launched",
            "mode",
            "permission-mode",
            "pr-link",
            "progress",
            "queue-operation",
            "relocated",
            "result",
            "session-owner",
            "started",
            "summary",
            "system",
            "tag",
            "tools-used",
            "user",
        ]
    )
    | _under(
        CLAUDE_USAGE,
        "cache_creation cache_creation_input_tokens cache_read_input_tokens fallback_credit"
        " inference_geo input_tokens iterations output_tokens output_tokens_details"
        " server_tool_use service_tier speed",
    ),
    CODEX: frozenset(
        [
            "compacted",
            "event_msg",
            "inter_agent_communication_metadata",
            "realtime_item",
            "response_item",
            "retained_context",
            "session_meta",
            "token_usage_record",
            "turn_context",
            "world_state",
        ]
    )
    | _under(
        "event_msg",
        "agent_message agent_reasoning agent_reasoning_raw_content"
        " agent_reasoning_section_break context_compacted entered_review_mode error"
        " exec_command_end exited_review_mode image_generation_end item_completed"
        " item_started mcp_tool_call_end patch_apply_end stream_error task_complete"
        " task_started thread_goal_updated thread_name_updated thread_rolled_back"
        " thread_settings_applied token_count turn_aborted user_message view_image_tool_call"
        " warning web_search_end",
    )
    | _under(
        "response_item",
        "additional_tools agent_message compaction configuration_update context_compaction"
        " custom_tool_call custom_tool_call_output function_call function_call_output"
        " ghost_snapshot image_generation_call local_shell_call message other reasoning"
        " tool_search_call tool_search_output web_search_call",
    )
    | _under(CODEX_RECORD_USAGE, _CODEX_USAGE)
    | _under(CODEX_TOTAL_USAGE, _CODEX_USAGE),
}
#: The Claude records the reader takes only with a time.
_CLAUDE_TIMED = frozenset({"assistant", "attachment", "queue-operation", "system", "user"})

type _Found = tuple[str, str]


def _name(value: object) -> str:
    return value if isinstance(value, str) and _NAME.fullmatch(value) else UNREADABLE


def _counted(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _usage(at: str, usage: object, client: str) -> Iterator[_Found]:
    """What a usage object lacks of the two counters every client reports, and what it adds."""

    if not isinstance(usage, Mapping):
        yield MISSING, at
        return
    for field in ("input_tokens", "output_tokens"):
        if not _counted(usage.get(field)):
            yield MISSING, f"{at}.{field}"
    for field in usage:
        if f"{at}.{field}" not in KNOWN[client]:
            yield NEW, f"{at}.{_name(field)}"


def _claude(row: Mapping[str, object]) -> Iterator[_Found]:
    kind = row.get("type")
    if not isinstance(kind, str) or kind not in KNOWN[CLAUDE]:
        yield (NEW, _name(kind)) if "type" in row else (MISSING, "type")
        return
    if kind in _CLAUDE_TIMED and _journal_timestamp(row) is None:
        yield MISSING, f"{kind}.timestamp"
    if kind != "assistant" or row.get("isApiErrorMessage"):
        return
    message = row.get("message")
    if not isinstance(message, Mapping):
        yield MISSING, "assistant.message"
        return
    if message.get("model") == "<synthetic>":
        return
    if not message.get("id"):
        yield MISSING, "assistant.message.id"
    yield from _usage(CLAUDE_USAGE, message.get("usage"), CLAUDE)


def _codex(row: Mapping[str, object]) -> Iterator[_Found]:
    kind = row.get("type")
    if not isinstance(kind, str) or kind not in KNOWN[CODEX]:
        yield (NEW, _name(kind)) if "type" in row else (MISSING, "type")
        return
    if _journal_timestamp(row) is None:
        yield MISSING, f"{kind}.timestamp"
    payload = row.get("payload")
    if not isinstance(payload, Mapping):
        yield MISSING, f"{kind}.payload"
        return
    if kind == "token_usage_record":
        yield from _usage(CODEX_RECORD_USAGE, payload.get("usage"), CODEX)
    if kind not in ("event_msg", "response_item"):
        return
    inner = payload.get("type")
    if f"{kind}.{inner}" not in KNOWN[CODEX]:
        yield (NEW, f"{kind}.{_name(inner)}") if "type" in payload else (MISSING, f"{kind}.type")
    elif inner == "token_count" and "token_count" not in payload:
        # `info` is null before the first response; an earlier format had `token_count` instead.
        info = payload.get("info")
        if isinstance(info, Mapping):
            yield from _usage(CODEX_TOTAL_USAGE, info.get("total_token_usage"), CODEX)
        elif "info" not in payload:
            yield MISSING, "token_count.info"


def unknown(client: str, saved: object) -> list[_Found]:
    """What a run's kept state (`Shapes.saved`) names that this build still does not know."""

    if not isinstance(saved, Mapping):
        return []
    known = KNOWN.get(client, frozenset())
    return [
        (sort, str(name))
        for sort in (MISSING, NEW)
        for name in (saved.get(sort) or {})
        if sort == MISSING or name not in known
    ]


class Shapes:
    """What one run's records said differently, carried from one chunk to the next."""

    def __init__(self, client: str, own_session: str, saved: object, version: object) -> None:
        """`version` is the client's as earlier records of the run named it."""

        self._read = _claude if client == CLAUDE else _codex
        self._claude = client == CLAUDE
        self._own = own_session
        kept = saved if isinstance(saved, dict) else {}
        self._found: dict[str, dict[str, int]] = {
            sort: dict(kept.get(sort) or {}) for sort in (MISSING, NEW)
        }
        self._at = str(kept.get("at") or "")
        self._version = str(version or kept.get("version") or "")

    def look(self, row: Mapping[str, object]) -> None:
        """Note what `row` says differently. A record copied from another session is not
        this client's word."""

        if self._claude and row.get("sessionId", self._own) != self._own:
            return
        for sort, name in self._read(row):
            names = self._found[sort]
            if name in names or len(names) < _MOST_NAMES:
                names[name] = names.get(name, 0) + 1
            said = _journal_timestamp(row)
            # A record without a time was read now, which is when a live client wrote it.
            self._at = utc.seconds(said) if said is not None else utc.seconds(utc.now())
        self._version = self._named(row) or self._version

    def _named(self, row: Mapping[str, object]) -> str:
        holder: object = row
        if not self._claude:
            holder = row.get("payload") if row.get("type") == "session_meta" else None
        if not isinstance(holder, Mapping):
            return ""
        version = holder.get("version" if self._claude else "cli_version")
        return version if isinstance(version, str) and _VERSION.fullmatch(version) else ""

    def saved(self) -> dict[str, object] | None:
        """What the run's state keeps, or None when every record was as this build knows it."""

        found = {sort: names for sort, names in self._found.items() if names}
        return {"at": self._at, "version": self._version, **found} if found else None
