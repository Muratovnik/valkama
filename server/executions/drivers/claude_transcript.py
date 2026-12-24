"""Claude Code's local JSONL messages and its per-session subagent files."""

from __future__ import annotations

import os
import re
from pathlib import Path

from .transcript_text import block, command_block, file_token, text_parts, thread_uuid, tool_summary

#: The reasons a reply gives for stopping that end its turn, unlike a call to a tool.
ENDS_TURN = frozenset({"end_turn", "stop_sequence", "max_tokens", "refusal"})
_REMINDER = re.compile(r"<system-reminder>.*?(?:</system-reminder>|$)", re.DOTALL)


def transcript_scope(_row: dict) -> tuple[str, int | None]:
    """Every message carries its own session and (for children) agent id."""
    return "record", None


def transcript_identity(row: dict) -> tuple[str, str | None] | None:
    session = row.get("sessionId")
    agent = row.get("agentId")
    if not file_token(session) or (agent is not None and not file_token(agent)):
        return None
    if row.get("isSidechain") is True and agent is None:
        return None
    return session, agent


_FILE_ID = re.compile(r"[A-Za-z0-9_-]+")
_AGENT_PREFIX = "agent-"
_SUFFIX = ".jsonl"
_SUBAGENTS = "subagents"


def agent_folder(parent_path: str, session_id: str) -> str:
    if not parent_path or not _FILE_ID.fullmatch(session_id):
        return ""
    return os.path.join(os.path.dirname(parent_path), session_id, _SUBAGENTS)


def agent_from_name(name: str) -> str | None:
    if name.startswith(_AGENT_PREFIX) and name.endswith(_SUFFIX):
        return name[len(_AGENT_PREFIX) : -len(_SUFFIX)]
    return None


def _agent_name(agent_id: str) -> str:
    return f"{_AGENT_PREFIX}{agent_id}{_SUFFIX}"


def agent_transcript(parent_transcript: str, session_id: str, agent_id: str) -> str:
    """Planning and usage also follow reported parent paths with custom filenames."""
    folder = agent_folder(parent_transcript, session_id)
    if not folder or not _FILE_ID.fullmatch(agent_id):
        return ""
    return os.path.join(folder, _agent_name(agent_id))


def transcript_filename(
    path: str, *, session_id: str, agent_id: str | None = None, allow_custom: bool = False
) -> bool:
    if not file_token(session_id):
        return False
    source = Path(path)
    if agent_id is None:
        return source.name == f"{session_id}.jsonl"
    if not file_token(agent_id):
        return False
    expected = _agent_name(agent_id)
    if not allow_custom or source.parent.name.casefold() == _SUBAGENTS:
        return source.parts[-3:] == (session_id, _SUBAGENTS, expected)
    name = source.name.casefold()
    if name == f"{session_id.casefold()}.jsonl" or thread_uuid(name.removesuffix(".jsonl")):
        return False
    return not name.startswith(_AGENT_PREFIX) or source.name in (expected, f"{agent_id}.jsonl")


def subagent_transcript_path(
    parent_path: str, *, session_id: str, agent_id: str | None = None
) -> str | None:
    if not file_token(agent_id) or not transcript_filename(parent_path, session_id=session_id):
        return None
    return agent_transcript(str(Path(parent_path)), session_id, agent_id)


_SHOWN_TYPES = frozenset({"user", "assistant"})


def shown_record_types() -> frozenset[str]:
    return _SHOWN_TYPES


def read_transcript_record(
    row: dict,
    *,
    session_id: str,
    agent_id: str | None = None,
    thread_only: bool = False,
    first_owned_ordinal: int | None = None,
    tools_only: bool = False,
) -> list[dict]:
    if (
        thread_only
        or first_owned_ordinal is not None
        or transcript_identity(row) != (session_id, agent_id)
    ):
        return []
    role, message = row.get("type"), row.get("message")
    if role not in _SHOWN_TYPES or not isinstance(message, dict):
        return []
    if message.get("role", role) != role or row.get("isMeta") or row.get("isCompactSummary"):
        return []
    content = message.get("content")
    if tools_only:
        if role != "assistant" or not isinstance(content, list):
            return []
        return [
            tool
            for part in content
            if isinstance(part, dict) and part.get("type") in ("tool_use", "server_tool_use")
            for tool in tool_summary(part.get("name"), part.get("input"))
        ]
    origin = row.get("origin")
    human = not isinstance(origin, dict) or origin.get("kind") == "human"
    final = role == "assistant" and message.get("stop_reason") in ENDS_TURN
    if isinstance(content, str):
        return _message(role, row, content, final=final) if role == "assistant" or human else []
    if not isinstance(content, list):
        return []
    items = []
    for part in content:
        if not isinstance(part, dict):
            continue
        kind = part.get("type")
        if kind == "text" and (role == "assistant" or human):
            items.extend(_message(role, row, part.get("text"), final=final))
        elif role == "assistant" and kind in ("tool_use", "server_tool_use"):
            items.append(
                command_block(
                    row,
                    part.get("input"),
                    name=part.get("name"),
                    call_id=part.get("id"),
                )
            )
        elif role == "user" and kind == "tool_result":
            result = block(
                "result",
                row,
                text_parts(part.get("content"), ("text",)),
                call_id=part.get("tool_use_id"),
            )
            if "text" in result:
                result["text"] = _REMINDER.sub("", result["text"])
            error = part.get("is_error")
            if isinstance(error, bool):
                result["status"] = "error" if error else "ok"
            items.append(result)
        elif role == "assistant" and isinstance(kind, str) and kind.endswith("_tool_result"):
            items.append(_served(row, part, kind))
    detail = row.get("toolUseResult")
    if isinstance(detail, dict) and any(item["kind"] == "result" for item in items):
        child = detail.get("agentId")
        if file_token(child) and child != agent_id:
            item = block("subagent", row)
            item["child"] = {"client": "claude", "session_id": session_id, "agent_id": child}
            items.append(item)
    return items


def _served(row: dict, part: dict, kind: str) -> dict:
    """The result of a tool the model's own server ran, which its reply carries.

    What it holds is encrypted or a shape of its own, so only that it came and whether it
    failed are said.
    """
    result = block("result", row, call_id=part.get("tool_use_id"))
    content = part.get("content")
    failed = isinstance(content, dict) and content.get("type") == f"{kind}_error"
    result["status"] = "error" if failed else "ok"
    return result


def _message(role: str, row: dict, text: object, *, final: bool = False) -> list[dict]:
    if not isinstance(text, str) or not text:
        return []
    if role == "user" and text.lstrip().startswith(
        ("<system-reminder>", "<task-notification>", "<local-command-caveat>")
    ):
        return []
    item = block(role, row, [text])
    if final:
        item["final"] = True
    item["text"] = _REMINDER.sub("", item["text"])
    return [item] if item["text"].strip() else []
