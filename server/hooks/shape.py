"""What an accepted hook input says in a form this build does not know.

An input is accepted while it names its hook and its session. A field a client renamed is
then simply absent: the event is recorded without the transcript to read, the turn or the
agent it belongs to, and nothing fails. This names such fields, and the ones a client
added, by the inputs of Claude Code up to 2.1.357 and of Codex up to 0.172.0.

Pure and cheap, for it runs in a hook: it reads the names of the fields and no value.
`input_diagnostics` keeps what it finds and `valkama doctor` shows it.
"""

from __future__ import annotations

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Collection

MISSING = "missing"
NEW = "new"

_COMMON = frozenset(
    [
        "agent_id",
        "agent_type",
        "cwd",
        "hook_event_name",
        "model",
        "permission_mode",
        "prompt",
        "reason",
        "session_id",
        "source",
        "stop_hook_active",
        "tool_input",
        "tool_name",
        "tool_response",
        "tool_use_id",
        "transcript_path",
        "trigger",
        "agent_transcript_path",
        "last_assistant_message",
    ]
)
#: Every field a client's hook inputs hold, whichever the hook.
FIELDS = {
    "claude": _COMMON
    | frozenset(
        [
            "background_tasks",
            "context_window",
            "custom_instructions",
            "duration_ms",
            "effort",
            "error",
            "is_interrupt",
            "mcp_server",
            "message",
            "notification_type",
            "prompt_id",
            "scratchpad_dir",
            "session_crons",
            "session_title",
            "title",
        ]
    ),
    "codex": _COMMON | {"turn_id"},
}
#: What Valkama reads of every input, and what of one event's. A field a client leaves out
#: by design, as Claude Code does `prompt_id` before the first prompt, is not here.
_NEEDED = ("cwd", "transcript_path")
_NEEDED_BY_EVENT = {
    "session-start": ("source",),
    "session-end": ("reason",),
    "subagent-start": ("agent_id",),
    "subagent-stop": ("agent_id", "agent_transcript_path"),
    "notification": ("notification_type",),
    "post-tool-use": ("tool_name", "tool_input", "tool_response", "tool_use_id"),
}
#: The Codex events that belong to a turn.
_TURNS = frozenset({"stop", "user-prompt-submit", "subagent-start", "subagent-stop", "pre-compact"})


def of_input(client: str, event: str, payload: dict) -> list[tuple[str, str]]:
    """What differs in one input: `missing` or `new`, and the field's name."""

    known = FIELDS.get(client)
    if known is None:
        return []
    needed = (*_NEEDED, *_NEEDED_BY_EVENT.get(event, ()))
    if client == "codex" and event in _TURNS:
        needed += ("turn_id",)
    return [(MISSING, name) for name in needed if name not in payload] + [
        (NEW, name) for name in payload if name not in known
    ]


def of_quota(limits: dict, known: Collection[str]) -> list[tuple[str, str]]:
    """What differs in the `rate_limits` a status line or the mod hands over. A window
    that is absent or null says nothing: the client leaves out one whose reset has passed."""

    found = []
    for name, window in limits.items():
        if name not in known:
            found.append((NEW, f"rate_limits.{name}"))
        elif isinstance(window, dict) and "used_percentage" not in window:
            found.append((MISSING, f"rate_limits.{name}.used_percentage"))
    return found
