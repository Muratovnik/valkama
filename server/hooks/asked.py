"""Whether a Claude Code permission notice stands for a question the client asks the person.

Claude Code sends the same `permission_prompt` for a tool it needs leave to run and for
`AskUserQuestion`, and the notice names no tool. The transcript the notice names does:
the client writes the call there as it opens the prompt, about six seconds before the
notice. So the notice hook is the first to know, and it reads the end of that file.

The prompt is about the newest message that calls tools. It is a question when every call
of that message still without a result is `AskUserQuestion`. With another call open beside
it the notice may be about either, and it stays the permission the client called it.
Only names and ids are looked at, and what is kept is the answer (`turns.QUESTION`).
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator

from .. import transcript_roots
from .normalize import normalize_path

#: The tool whose prompt is a question rather than a permission.
QUESTION_TOOL = "AskUserQuestion"
_TAIL_BYTES = 512 * 1024


def question(payload: dict) -> bool:
    """Whether the prompt this notice reports is a question; false when it cannot be told."""

    path = payload.get("transcript_path")
    if payload.get("notification_type") != "permission_prompt" or not isinstance(path, str):
        return False
    if payload.get("agent_id"):
        return False  # a subagent's prompt, and the file named is its session's own
    path = normalize_path(path)
    if not os.path.isabs(path) or not transcript_roots.readable(path):
        return False
    return _open_calls(_messages(path)) == {QUESTION_TOOL}


def _messages(path: str) -> Iterator[dict]:
    """The conversation's own messages that call tools or answer calls, newest first."""

    try:
        with open(path, "rb") as handle:
            handle.seek(max(0, handle.seek(0, os.SEEK_END) - _TAIL_BYTES))
            lines = handle.read(_TAIL_BYTES).splitlines()
    except OSError:
        return
    for line in reversed(lines):
        if b'"tool_' not in line:
            continue
        try:
            row = json.loads(line)
        except ValueError, RecursionError:
            continue  # a line the tail cut, or one still being written
        # The client also logs requests it sent, as rows of their own kind with old calls in them.
        if not isinstance(row, dict) or row.get("type") not in ("assistant", "user"):
            continue
        message = row.get("message")
        if isinstance(message, dict) and not row.get("isSidechain"):
            yield message


def _open_calls(messages: Iterator[dict]) -> set[str]:
    """The tools the newest message with calls still waits for; its parts are rows of one id."""

    answered: set[str] = set()
    names: set[str] = set()
    newest: object = None
    for message in messages:
        content = message.get("content")
        if not isinstance(content, list):
            continue
        parts = [part for part in content if isinstance(part, dict)]
        answered.update(
            str(part.get("tool_use_id")) for part in parts if part.get("type") == "tool_result"
        )
        calls = [part for part in parts if part.get("type") == "tool_use"]
        if not calls:
            continue
        if newest is not None and message.get("id") != newest:
            break
        newest = message.get("id")
        names.update(str(call.get("name")) for call in calls if str(call.get("id")) not in answered)
    return names
