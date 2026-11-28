"""What a session's own lifecycle events say of its turn: the reading the hook and the map share.

A Claude Code `Notification` is recorded as `attention`, with its `notification_type`
in the row's `reason`: one of the documented types, or `other`. The types do not say
one thing:

- `ASKS`: the client waits for the person in the middle of the turn, for a
  permission, an MCP elicitation, or the Enter that continues a task a usage limit
  paused. This is what a notice meant before the type was kept, so a row with no
  type, written before or by a client that sends none, reads the same way;
- every other type, `other` included, says nothing of the turn: a sign-in, an
  automatic continuation, a mod's message, and `idle_prompt` too. That one comes a
  minute after the turn ended, when `Stop` has already recorded its `turn_end`, so it
  adds nothing; read as a turn's end, one delivered late from the spool would end
  the turn a newer prompt opened.

A tool call that ends after such a wait is the client at work again. So a Claude Code
`PostToolUse` or `PostToolUseFailure` whose session's last counted event is a wait
records one `resume`, which reads as a turn going on (`waits`). Every other tool call
reads one indexed row and writes nothing. The read walks the session's events back
from the newest to the agent's last counted one: for the session's own agent its last
prompt or turn end, for a subagent its `subagent_start`, as a subagent records no
prompt and no turn end of its own.

Imports nothing: the tool hooks load this on every call.
"""

from __future__ import annotations

TYPE_CHECKING = False
if TYPE_CHECKING:
    import sqlite3

#: The `notification_type` values Claude Code documents, kept as they come.
NOTIFICATION_TYPES = frozenset(
    {
        "permission_prompt",
        "idle_prompt",
        "auth_success",
        "auth_storage_failure",
        "elicitation_dialog",
        "elicitation_url_dialog",
        "elicitation_complete",
        "elicitation_response",
        "agent_needs_input",
        "agent_completed",
        "quota_auto_resume_fired",
        "quota_auto_resume_stale",
        "quota_auto_resume_disabled",
        "plugin_notification",
    }
)
#: What any other value is kept as: a type a later client adds, or one that is no text.
OTHER = "other"
#: The types that wait for the person in the middle of a turn.
ASKS = frozenset(
    {"permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "quota_auto_resume_stale"}
)
ATTENTION = "attention"
#: The kind a tool call records when it ends a wait for the person.
RESUME = "resume"
#: The one `source` of a session start that starts nothing (`sessions.COMPACTED_START`).
COMPACTED_START = "compact"

#: The longest id a hook keeps (`normalize.LIMITS`), so a longer one names no row.
_ID_LIMIT = 128


def notification_type(value: object) -> str | None:
    """The type a notification is kept as: a documented one, `other`, or None when not sent."""

    if value is None:
        return None
    return value if isinstance(value, str) and value in NOTIFICATION_TYPES else OTHER


def _quoted(values: frozenset[str] | set[str]) -> str:
    # Constants of this module, each a word of lowercase letters and `_`.
    return ", ".join(f"'{value}'" for value in sorted(values))


_NOT_COMPACTED = f"NOT (e.kind = 'session_start' AND COALESCE(e.source, '') = '{COMPACTED_START}')"

#: SQL over `execution_events e`: an event the live reading takes as a session's last,
#: a notice that waits for the person included.
LAST_EVENT = (
    f"(e.kind IN ('session_start', 'prompt', 'turn_end', 'session_end', '{RESUME}')"
    f" OR (e.kind = '{ATTENTION}' AND (e.reason IS NULL OR e.reason IN ({_quoted(ASKS)}))))"
    f" AND {_NOT_COMPACTED}"
)
#: SQL over `execution_events e`: an event that opens or ends a turn.
TURN_EVENT = (
    f"e.kind IN ('session_start', 'prompt', 'turn_end', 'session_end') AND {_NOT_COMPACTED}"
)

#: The last counted event of one session and agent, by `execution_events_session`
#: walked back from the newest row: the one read a tool call makes. A subagent's own
#: start counts, and is no wait, so its walk stops there and not at the session's end.
_LAST = (
    "SELECT e.kind, e.reason FROM execution_events e"  # noqa: S608 - constant text
    " WHERE e.session_id = ? AND e.session_id IS NOT NULL AND COALESCE(e.agent_id, '') = ?"
    f" AND ({LAST_EVENT} OR (e.kind = 'subagent_start' AND COALESCE(e.agent_id, '') != ''))"
    " ORDER BY e.id DESC LIMIT 1"
)


def asks(kind: str, reason: str | None) -> bool:
    """Whether an event read as a session's last is a notice that waits for the person."""

    return kind == ATTENTION and (reason is None or reason in ASKS)


def waits(conn: sqlite3.Connection, session_id: object, agent_id: object) -> bool:
    """Whether this session's own agent, or this subagent, last waited for the person.

    The key is the lifecycle read's: the session and the agent, `''` for the session's
    own conversation, so a subagent's tool call never answers its parent's wait.
    """

    if not isinstance(session_id, str) or not 0 < len(session_id) <= _ID_LIMIT:
        return False
    agent = agent_id if isinstance(agent_id, str) else ""
    if len(agent) > _ID_LIMIT:
        return False
    row = conn.execute(_LAST, (session_id, agent)).fetchone()
    return row is not None and asks(str(row[0]), row[1])
