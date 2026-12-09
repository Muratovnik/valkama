"""The agent-facing vocabulary of Analytics: one read of what an agent's context held.

Analytics' numbers stay off the tools an agent calls, since every answer costs it context.
The owner chose one exception: an agent reads what its context went to through
`read_context_usage`, whose answer is the context read's (`context`) held to
`context.MAX_CHARACTERS`. It takes what `valkama usage context` takes and answers what that
command's `--json` prints, when the answer fits.

Here rather than in the MCP surface for the reason Planning's and the Kernel's are: a schema
and the handler behind it are read and changed together.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable

from . import context
from .usage import UsageQueryError

READ_ONLY = {"readOnlyHint": True, "idempotentHint": True, "openWorldHint": False}
_WHEN = "A date (the start of that day in UTC) or a time with its offset."

_PROPERTIES: dict[str, dict] = {
    "since": {
        "type": "string",
        "description": f"{_WHEN} {context.DEFAULT_DAYS} days before until by default.",
    },
    "until": {"type": "string", "description": f"{_WHEN} Now by default."},
    "item": {
        "type": "string",
        "description": "A work item's reference or id: the work on it, a goal's or"
        " stage's with everything under it.",
        "maxLength": context.MAX_NAME,
    },
    "session": {
        "type": "string",
        "description": "A session id: its work with its subagents'.",
        "maxLength": context.MAX_NAME,
    },
    "by": {
        "type": "string",
        "enum": list(context.BY),
        "description": f"What the sources are; {context.DEFAULT_BY} by default.",
    },
    "limit": {
        "type": "integer",
        "minimum": 1,
        "maximum": context.MAX_LIMIT,
        "description": f"How many sources; {context.DEFAULT_LIMIT} by default.",
    },
}

TOOLS = [
    {
        "name": "read_context_usage",
        "title": "Read context usage",
        "annotations": dict(READ_ONLY, title="Read context usage"),
        "description": (
            "What agent work's model context held over a period, and what it cost: tokens by"
            " kind, the cost estimate, records, appended and estimated tokens, by class of"
            " source (base, instructions, skill, tool, hook, reminder, subagent, user,"
            " compaction, output, advisor, unattributed), with the first sources by tokens and"
            " the rest as one line. by=listing shares the skill listing out among its skills."
            " skill_windows says, apart from the split, what the requests made while each"
            " skill ran spent; windows overlap the classes and each other, so never add them"
            f" up. The answer is at most {context.MAX_CHARACTERS} characters: past it the"
            " last skill windows go, then the last sources join rest, and truncated is true;"
            " `valkama usage context --json` gives them all."
        ),
        "inputSchema": {
            "type": "object",
            "properties": _PROPERTIES,
            "additionalProperties": False,
        },
    },
]


def _read_context_usage(conn: sqlite3.Connection, arguments: dict) -> dict:
    unknown = sorted(set(arguments) - set(_PROPERTIES))
    if unknown:
        raise UsageQueryError(f"{unknown[0]} is not an argument of read_context_usage")
    request = context.query(
        since=arguments.get("since"),
        until=arguments.get("until"),
        item=arguments.get("item"),
        session=arguments.get("session"),
        by=arguments.get("by"),
        limit=arguments.get("limit"),
    )
    return context.read(conn, request, max_characters=context.MAX_CHARACTERS)


OPS: dict[str, Callable[[sqlite3.Connection, dict], object]] = {
    "read_context_usage": _read_context_usage,
}
