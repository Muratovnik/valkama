"""What a session's own lifecycle events say of its turn: the reading the hook and the map share.

A Claude Code `Notification` is recorded as `attention`, with its `notification_type`
in the row's `reason`: one of the documented types, or `other`. The types do not say
one thing:

- `ASKS`: the client waits for the person in the middle of the turn, for a
  permission, an MCP elicitation, or the Enter that continues a task a usage limit
  paused. This is what a notice meant before the type was kept, so a row with no
  type, written before or by a client that sends none, reads the same way. Claude Code
  calls its question to the person a `permission_prompt` too, and the hook then keeps
  `QUESTION` in the row's `source` (`asked`);
- every other type, `other` included, says nothing of the turn: a sign-in, an
  automatic continuation, a mod's message, and `idle_prompt` too. That one comes a
  minute after the turn ended, when `Stop` has already recorded its `turn_end`, so it
  adds nothing; read as a turn's end, one delivered late from the spool would end
  the turn a newer prompt opened.

A tool call that ends after such a wait is the client at work again. So a Claude Code
`PostToolUse` or `PostToolUseFailure` whose session's last counted event is a wait
records one `resume`, which reads as a turn going on (`waits`). Every other tool call
reads and writes nothing. The read walks the session's events back from the newest to
the agent's newest counted one: for the session's own agent its last prompt or turn
end, for a subagent its `subagent_start`, as a subagent records no prompt and no turn
end of its own. Last means last to happen: the rows that arrived since a second before
that row happened are read as well, for one that happened after it but was recorded
first; the second covers the store's clock and the hook's reading a little apart.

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
#: The `source` of a `permission_prompt` notice whose prompt is a question (`asked`).
QUESTION = "question"
#: The kind a tool call records when it ends a wait for the person.
RESUME = "resume"
#: The one `source` of a session start that starts nothing (`sessions.COMPACTED_START`).
COMPACTED_START = "compact"
#: The status an Agent call answers with, kept in the `reason` of its `agent_launch`:
#: `completed` once the agent it waited for stopped, `async_launched` when the agent
#: went on in the background. Any other status is not kept.
LAUNCH_COMPLETED = "completed"
LAUNCH_STATUSES = frozenset({LAUNCH_COMPLETED, "async_launched"})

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


def _moment(row: str) -> str:
    """SQL: when the row of `execution_events` with id `row` happened, or arrived for one with no time."""

    return (
        "(SELECT COALESCE(moment.occurred_at, moment.received_at)"  # noqa: S608 - SQL of this code only
        f" FROM execution_events moment WHERE moment.id = {row})"
    )


def arrived_before(session: str, at: str, below: str = "", *, margin: bool = True) -> str:
    """SQL: the id of the last row of session `session` that arrived before `at`, or 0.

    `below`, when given, is a row id the walk starts under. A row cannot arrive before it
    happened, so every row of the session that happened at `at` or later has a higher
    id. The store stamps an arrival by its own clock and a hook its time by the
    process's, and the two can read a little apart, so with `margin` the walk takes the
    rows that arrived since a second before `at`, and none of them is missed. It goes
    back through `execution_events_session`: for a time just past, over the few rows of
    that moment.
    """

    under = f" AND arrived.id < {below}" if below else ""
    bound = f"strftime('%Y-%m-%dT%H:%M:%fZ', {at}, '-1 seconds')" if margin else at
    return (
        "COALESCE((SELECT arrived.id FROM execution_events arrived"  # noqa: S608 - SQL of this code only
        f" WHERE arrived.session_id = {session} AND arrived.session_id IS NOT NULL{under}"
        f" AND arrived.received_at < {bound} ORDER BY arrived.id DESC LIMIT 1), 0)"
    )


def happened_since(session: str, row: str) -> str:
    """SQL: an id above which is every row of session `session` that happened since row `row`.

    That is the last row of the session that arrived a second before `row` happened, or
    0 (`arrived_before`), walking back from `row`: for a row written at once, over the
    few rows of that moment.
    """

    return arrived_before(session, _moment(row), row)


def happened_after(session: str, row: str) -> str:
    """SQL over `execution_events e`: a row of session `session` that happened after row `row`.

    One that arrived after it did, or one recorded before it that happened at its time
    or later, as a call made after a prompt the spool delivered late is. Every row of the
    session when `row` is NULL. The range is `happened_since`'s.
    """

    return (
        f"e.id > {happened_since(session, row)} AND ({row} IS NULL OR e.id > {row}"
        f" OR COALESCE(e.occurred_at, e.received_at) >= {_moment(row)})"
    )


def placed(session: str, row: str) -> str:
    """SQL: where row `row` stands among the session's ids by when it happened.

    Half past the last row that arrived before it happened: as if it had arrived then. A
    row written at once stands where it is; one the spool delivered late, among the rows
    that happened after it.
    """

    return f"({arrived_before(session, _moment(row), row, margin=False)} + 0.5)"


def happened_last(session: str, newest: str, where: str) -> str:
    """SQL: the id of the row of session `session` matching `where` that happened last.

    `where` is over `execution_events e`, and `newest` is the id of the newest row it
    matches. The table is in the order rows arrived, not the order they happened: the
    spool delivers an event late, and two hooks waiting on the store's lock commit in
    either order. The row that happened last happened no earlier than `newest`, so it
    is among the rows up to `newest` that arrived since a second before `newest`
    happened (`happened_since`), and only those are read.
    """

    return (
        "(SELECT e.id FROM execution_events e"  # noqa: S608 - SQL of this code only
        f" WHERE e.session_id = {session}"
        f" AND e.session_id IS NOT NULL AND e.id <= {newest}"
        f" AND e.id > {happened_since(session, newest)} AND {where}"
        " ORDER BY COALESCE(e.occurred_at, e.received_at) DESC, e.id DESC LIMIT 1)"
    )


#: SQL over `execution_events e`: an event a tool call counts for agent `?2`. A
#: subagent's own start counts, and is no wait.
_COUNTED_OF_AGENT = (
    f"COALESCE(e.agent_id, '') = ?2 AND ({LAST_EVENT}"
    " OR (e.kind = 'subagent_start' AND COALESCE(e.agent_id, '') != ''))"
)
#: SQL over `execution_events e`: an event a tool call counts for session `?1` and agent `?2`.
_COUNTED = f"e.session_id = ?1 AND e.session_id IS NOT NULL AND {_COUNTED_OF_AGENT}"

#: The newest counted event of one session and agent, by `execution_events_session`
#: walked back from the newest row. A subagent's start counts, so its walk stops
#: there and not at the session's end.
_LAST = (
    "SELECT e.id FROM execution_events e"  # noqa: S608 - constant text
    f" WHERE {_COUNTED} ORDER BY e.id DESC LIMIT 1"
)

#: Of the counted events up to row `?3`, the newest, the one that happened last.
_HAPPENED_LAST = (
    "SELECT e.kind, e.reason FROM execution_events e"  # noqa: S608 - constant text
    f" WHERE e.id = {happened_last('?1', '?3', _COUNTED_OF_AGENT)}"
)


def asks(kind: str, reason: str | None) -> bool:
    """Whether an event read as a session's last is a notice that waits for the person."""

    return kind == ATTENTION and (reason is None or reason in ASKS)


def waits(conn: sqlite3.Connection, session_id: object, agent_id: object) -> bool:
    """Whether this session's own agent, or this subagent, last waited for the person.

    The key is the lifecycle read's: the session and the agent, `''` for the session's
    own conversation, so a subagent's tool call never answers its parent's wait.

    The last event is the one that happened last, which the newest row need not be: a
    permission request recorded before a prompt the spool delivered late happened after
    it, and so does a notice that took the store's lock before a resume that happened
    first (`happened_last`).
    """

    if not isinstance(session_id, str) or not 0 < len(session_id) <= _ID_LIMIT:
        return False
    agent = agent_id if isinstance(agent_id, str) else ""
    if len(agent) > _ID_LIMIT:
        return False
    newest = conn.execute(_LAST, (session_id, agent)).fetchone()
    if newest is None:
        return False
    row = conn.execute(_HAPPENED_LAST, (session_id, agent, newest[0])).fetchone()
    return row is not None and asks(str(row[0]), row[1])
