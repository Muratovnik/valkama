"""Bounded text projected from a single client transcript record."""

from __future__ import annotations

import re
import shlex
from collections.abc import Iterable
from typing import TypeGuard
from uuid import UUID

from ... import utc
from .contract import MAX_SESSION_ID_CHARS

TEXT_LIMIT = 120 * 1024
MESSAGE_LIMIT = 256 * 1024
_TOKEN = re.compile(r"[A-Za-z0-9_-]+")
_NAME = re.compile(r"[\w.:-]{1,128}", re.ASCII)
#: The folder a command goes to before it does anything, which the folder of the work says.
_GOES_TO = re.compile(r"""^(?:cd\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&]+)\s*(?:&&|;|\n)\s*)+""")
#: What a client puts before a script it hands to a shell.
_RUNS_SCRIPT = frozenset({"-c", "-lc", "-command"})
_INLINE_MEDIA = re.compile(r"data:[^,\s]{0,150};base64,[A-Za-z0-9+/=_-]*", re.I)


def file_token(value: object) -> TypeGuard[str]:
    return (
        isinstance(value, str)
        and 0 < len(value) <= MAX_SESSION_ID_CHARS
        and bool(_TOKEN.fullmatch(value))
    )


def thread_uuid(value: object) -> UUID | None:
    if not isinstance(value, str) or len(value) != 36:
        return None
    try:
        ident = UUID(value)
    except ValueError:
        return None
    return ident if str(ident) == value else None


def text_parts(content: object, accepted: tuple[str, ...]) -> Iterable[str]:
    """Accept only native text leaves. Media and unknown nested objects stay opaque."""
    if isinstance(content, str):
        yield content
    elif isinstance(content, list):
        for part in content:
            if isinstance(part, dict) and part.get("type") in accepted:
                value = part.get("text")
                if isinstance(value, str):
                    yield value


def block(
    kind: str, row: dict, parts: Iterable[str] = (), *, name: object = None, call_id: object = None
) -> dict:
    item: dict[str, str | bool] = {"kind": kind}
    when = row.get("timestamp")
    if isinstance(when, str) and 0 < len(when) <= 48:
        try:
            utc.parse(when)
        except ValueError:
            pass
        else:
            item["at"] = when
    if isinstance(name, str) and _NAME.fullmatch(name):
        item["name"] = name
    if (
        isinstance(call_id, str)
        and 0 < len(call_id) <= 256
        and call_id.isprintable()
        and not call_id.isspace()
    ):
        item["call_id"] = call_id
    # Bound combined text, including separators, before joining or redacting it.
    kept: list[str] = []
    remaining = MESSAGE_LIMIT if kind in {"user", "assistant"} else TEXT_LIMIT
    for part in parts:
        if not part:
            continue
        if kept:
            if remaining == 0:
                item["truncated"] = True
                break
            kept.append("\n")
            remaining -= 1
        kept.append(part[:remaining])
        if len(part) > remaining:
            item["truncated"] = True
            break
        remaining -= len(part)
    if kept:
        item["text"] = _INLINE_MEDIA.sub("[media]", "".join(kept))
    return item


def tool_summary(name: object, arguments: object) -> list[dict]:
    """Only these fields may leave a tool call on an automatic card read."""
    if not isinstance(name, str) or not _NAME.fullmatch(name):
        return []
    tool = {"name": name}
    if description := _description(arguments):
        tool["description"] = description
    return [tool]


def _description(arguments: object) -> str:
    """What a call says of itself: the title of what it writes, since the description beside
    a title is the text written, or else its own description."""
    if not isinstance(arguments, dict):
        return ""
    said = (arguments.get(key) for key in ("title", "description"))
    return next((short_line(value) for value in said if isinstance(value, str) and value), "")


def short_line(value: str) -> str:
    """One line of a journal's words, short enough to stand beside a call's name."""
    text = _INLINE_MEDIA.sub("[media]", " ".join(value.split()))
    return text[:240] + ("…" if len(text) > 240 else "")


def command_block(row: dict, arguments: object, *, name: object, call_id: object) -> dict:
    item = block("tool", row, _command_text(arguments), name=name, call_id=call_id)
    if "name" in item and (description := _description(arguments)):
        item["description"] = description
    elif opening := _opening(arguments):
        item["opening"] = opening
    return item


def _opening(arguments: object) -> str:
    """Where a command nobody described begins, past the shell that runs it and the folder it
    goes to, its lines run on in one with a mark between them. Two scripts passed to one
    interpreter begin with the same line, so the first alone told neither."""
    command = arguments.get("cmd", arguments.get("command")) if isinstance(arguments, dict) else ""
    if isinstance(command, list) and len(command) > 2 and str(command[-2]).lower() in _RUNS_SCRIPT:
        command = command[-1]
    whole = command if isinstance(command, str) else "".join(_command_text(arguments))
    text = _GOES_TO.sub("", whole.strip()) or whole.strip()
    lines = (" ".join(line.split()) for line in text.splitlines())
    return short_line(" ↵ ".join(line for line in lines if line))


def _command_text(arguments: object) -> Iterable[str]:
    """The command itself, without its environment, tool credentials or other input."""
    if not isinstance(arguments, dict):
        return
    command = arguments.get("cmd", arguments.get("command"))
    if isinstance(command, str):
        yield command
    elif isinstance(command, list) and all(isinstance(part, str) for part in command):
        yield shlex.join(command)
