"""Visible messages, commands and child relationships in a Codex rollout."""

from __future__ import annotations

import json
import os
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from ... import transcript_roots
from .transcript_text import block, command_block, text_parts, thread_uuid, tool_summary

_ROLLOUT_TIME = re.compile(r"rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-", re.IGNORECASE)
_DIRECTORY_LIMIT = 1024
_ROLLOUT_DATE_ERRORS = (ValueError, OverflowError, OSError)


def transcript_scope(row: dict) -> tuple[str, int | None]:
    """An inherited rollout may contain copied records without a thread stamp."""
    meta = row.get("payload")
    if row.get("type") == "session_meta" and isinstance(meta, dict):
        if any(
            meta.get(key) is not None
            for key in (
                "forked_from_id",
                "history_base",
                "subagent_history_start_ordinal",
            )
        ):
            start = meta.get("subagent_history_start_ordinal")
            # In native paginated rollouts this *inclusive* ordinal is the
            # first record owned by the child. forked_from_ordinal_exclusive
            # describes a different file and cannot substitute for it.
            if (
                meta.get("history_mode") == "paginated"
                and type(start) is int
                and 0 <= start < 2**64
            ):
                return "thread", start
            return "thread", None
    return "file", None


def rollout_threads(row: dict) -> tuple[str, str | None] | None:
    """Read the child and its parent. Only the transcript viewer requires UUIDs."""
    meta = row.get("payload")
    if row.get("type") != "session_meta" or not isinstance(meta, dict):
        return None
    thread = meta.get("id")
    if not isinstance(thread, str) or not thread:
        return None
    parent = meta.get("parent_thread_id")
    source = meta.get("source")
    subagent = source.get("subagent") if isinstance(source, dict) else None
    spawn = subagent.get("thread_spawn") if isinstance(subagent, dict) else None
    if isinstance(spawn, dict):
        nested = spawn.get("parent_thread_id")
        if not nested or (parent is not None and parent != nested):
            return None
        parent = nested
    elif subagent is not None and parent is None:
        # A Codex maintenance or review subagent has no verifiable parent link.
        return None
    if parent is not None and (not isinstance(parent, str) or not parent or parent == thread):
        return None
    return thread, parent


def transcript_identity(row: dict) -> tuple[str, str | None] | None:
    threads = rollout_threads(row)
    if threads is None:
        return None
    thread, parent = threads
    if not thread_uuid(thread):
        return None
    if parent is None:
        return thread, None
    return (parent, thread) if thread_uuid(parent) else None


def command_exit(row: dict) -> tuple[str, int | None] | None:
    """A finished command's call id and exit code, None as the code when its record is unclear.

    The journal is no stable interface for hooks, so a code counts only when the status
    beside it says the same.
    """

    payload = row.get("payload")
    if row.get("type") != "event_msg" or not isinstance(payload, dict):
        return None
    item = payload.get("item")
    if payload.get("type") != "item_completed" or not isinstance(item, dict):
        return None
    call, code = item.get("id"), item.get("exit_code")
    if item.get("type") != "CommandExecution" or not isinstance(call, str):
        return None
    if type(code) is not int or item.get("status") != ("failed" if code else "completed"):
        return call, None
    return call, code


def transcript_filename(
    path: str, *, session_id: str, agent_id: str | None = None, allow_custom: bool = False
) -> bool:
    name = Path(path).name
    prefix = _ROLLOUT_TIME.match(name)
    if not prefix:
        return allow_custom and agent_id is not None
    if not thread_uuid(session_id) or (agent_id is not None and not thread_uuid(agent_id)):
        return False
    return agent_id != session_id and name[prefix.end() :] == f"{agent_id or session_id}.jsonl"


def _rollout_folders(parent: Path, child: str) -> list[Path]:
    folders = [parent]
    ident = thread_uuid(child)
    if not ident or ident.version != 7 or len(parent.parts) < 4:
        return folders
    try:
        # Codex groups rollouts by local calendar day. A v7 id gives UTC, so
        # include the adjacent days instead of assuming the writer's timezone.
        date.fromisoformat("-".join(parent.parts[-3:]))
        day = datetime.fromtimestamp((ident.int >> 80) / 1000, UTC).date()
    except _ROLLOUT_DATE_ERRORS:
        return folders
    for offset in (0, -1, 1):
        try:
            folder = parent.parents[2] / (day + timedelta(days=offset)).strftime("%Y/%m/%d")
        except OverflowError:
            continue
        if folder not in folders:
            folders.append(folder)
    return folders


def subagent_transcript_path(
    parent_path: str, *, session_id: str, agent_id: str | None = None
) -> str | None:
    """Return one nearby candidate. The opener must separately verify its header and roots."""
    if agent_id is None or not thread_uuid(agent_id) or agent_id == session_id:
        return None
    if not transcript_filename(parent_path, session_id=session_id):
        return None
    roots = transcript_roots.read_roots()
    for folder in _rollout_folders(Path(parent_path).parent, agent_id):
        if not transcript_roots.readable(str(folder), roots):
            continue
        if any(part.is_symlink() for part in (folder, *folder.parents)):
            continue
        try:
            with os.scandir(folder) as entries:
                for index, entry in enumerate(entries):
                    if index >= _DIRECTORY_LIMIT:
                        break
                    if transcript_filename(entry.name, session_id=session_id, agent_id=agent_id):
                        if entry.is_file(follow_symlinks=False):
                            return entry.path
        except OSError:
            continue
    return None


def _arguments(value: object) -> dict:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError, RecursionError:
            return {}
    return value if isinstance(value, dict) else {}


def _child(row: dict, parent: str, child: object) -> list[dict]:
    if not thread_uuid(child) or child == parent:
        return []
    item = block("subagent", row)
    item["child"] = {"client": "codex", "session_id": parent, "agent_id": child}
    return [item]


def _answer(row: dict, message: dict, part: str) -> list[dict]:
    answer = block("assistant", row, text_parts(message.get("content"), (part,)))
    if "text" not in answer:
        return []
    if message.get("phase") == "final_answer":
        answer["final"] = True
    return [answer]


def _event(row: dict, payload: dict, thread: str, thread_only: bool) -> list[dict]:
    kind = payload.get("type")
    if kind == "user_message":
        text = payload.get("message")
        return [block("user", row, [text])] if isinstance(text, str) and text else []
    if kind == "collab_agent_spawn_end" and payload.get("sender_thread_id") == thread:
        return _child(row, thread, payload.get("new_thread_id"))
    if kind == "sub_agent_activity" and payload.get("kind") == "started":
        return _child(row, thread, payload.get("agent_thread_id"))
    item = payload.get("item")
    if kind != "item_completed" or not isinstance(item, dict):
        return []
    if thread_only and item.get("type") == "AgentMessage":
        return _answer(row, item, "Text")
    if thread_only and item.get("type") == "CommandExecution":
        command = command_block(row, item, name="local_shell", call_id=item.get("id"))
        output = item.get("aggregated_output")
        if not isinstance(output, str):
            return [command]
        result = block("result", row, [output], name="local_shell", call_id=item.get("id"))
        exit_code = item.get("exit_code")
        if type(exit_code) is int:
            result["status"] = "ok" if exit_code == 0 else "error"
        return [command, result]
    if item.get("type") == "UserMessage":
        user = block("user", row, text_parts(item.get("content"), ("text",)))
        return [user] if "text" in user else []
    if (
        item.get("type") == "CollabAgentToolCall"
        and item.get("tool") == "spawn_agent"
        and item.get("sender_thread_id") == thread
        and item.get("status") == "completed"
    ):
        children = item.get("receiver_thread_ids")
        if isinstance(children, list):
            return [one for child in children for one in _child(row, thread, child)]
    if item.get("type") == "SubAgentActivity" and item.get("kind") == "started":
        return _child(row, thread, item.get("agent_thread_id"))
    if item.get("type") == "FunctionCallOutput" and item.get("name") == "spawn_agent":
        return _child(row, thread, _arguments(item.get("output")).get("agent_id"))
    return []


_SHOWN_TYPES = frozenset({"event_msg", "response_item"})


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
    payload = row.get("payload")
    if not isinstance(payload, dict) or not thread_uuid(session_id):
        return []
    if agent_id is not None and not thread_uuid(agent_id):
        return []
    thread = agent_id or session_id
    if row.get("thread_id", thread) != thread or payload.get("thread_id", thread) != thread:
        return []
    if thread_only and first_owned_ordinal is not None:
        ordinal = row.get("ordinal")
        if type(ordinal) is int and 0 <= ordinal < 2**64:
            if ordinal < first_owned_ordinal:
                return []
            thread_only = False
    if thread_only and row.get("thread_id") != thread and payload.get("thread_id") != thread:
        return []
    if tools_only:
        if row.get("type") != "response_item":
            return []
        match payload.get("type"):
            case "function_call":
                return tool_summary(payload.get("name"), _arguments(payload.get("arguments")))
            case "custom_tool_call":
                return tool_summary(payload.get("name"), None)
            case "local_shell_call":
                return tool_summary("local_shell", payload.get("action"))
        return []
    if row.get("type") == "event_msg":
        return _event(row, payload, thread, thread_only)
    if row.get("type") != "response_item":
        return []
    kind = payload.get("type")
    if kind == "message" and payload.get("role") == "assistant":
        return _answer(row, payload, "output_text")
    if kind == "function_call":
        args = _arguments(payload.get("arguments"))
        return [
            command_block(
                row,
                args,
                name=payload.get("name"),
                call_id=payload.get("call_id"),
            )
        ]
    if kind == "local_shell_call":
        action = payload.get("action")
        return [
            command_block(
                row,
                action,
                name="local_shell",
                call_id=payload.get("call_id"),
            )
        ]
    if kind == "custom_tool_call":
        name = payload.get("name")
        # Custom tools take literal input. Show known executable languages
        # and patches without exposing arbitrary provider-specific blob formats.
        text = payload.get("input") if name in ("apply_patch", "exec", "code_mode", "js") else None
        return [
            block(
                "tool",
                row,
                [text] if isinstance(text, str) else (),
                name=name,
                call_id=payload.get("call_id"),
            )
        ]
    if kind in ("function_call_output", "custom_tool_call_output"):
        return [
            block(
                "result",
                row,
                text_parts(payload.get("output"), ("input_text",)),
                name=payload.get("name"),
                call_id=payload.get("call_id"),
            )
        ]
    return []
