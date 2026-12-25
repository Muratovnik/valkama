"""Where the person spoke in a whole journal, for the rail that leads to each of their replies.

A page holds thirty blocks, and a long run of calls puts thousands between two replies, so the
pages already loaded cannot say where the person spoke. This reads the journal once from its
start and afterwards only what was appended. It keeps the opening words of a reply and of the
answer it got, never a whole message, and nothing on disk. It keeps too where each line that
holds a message stands, which is what a find in the conversation reads (`transcript_find`).
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from typing import BinaryIO

from .transcript_window import LONGEST, MAX_LINE, Window

#: The newest replies answered with. A rail of them is thinned long before that.
_MOST = 400
_REPLY = 240
_ANSWER = 480
#: How much of a journal is read, counted from its end: a bound for a file gone wrong and not for a
#: long conversation. A find that left the start of one out answered «0 of 0» to its first words.
_SEARCHED = 2 * 1024 * 1024 * 1024
#: The bytes before the place reached, which an append leaves as they were.
_MARK = 80
_REMEMBERED = 32

_SPEECH = (b'"user"', b'"assistant"', b'"queued_command"', b"user_message", b"agent_message")
_TEXT = (b'"type":"text"', b'"type": "text"')


@dataclass
class _Reply:
    offset: int
    part: int
    at: str
    text: str
    answer: str = ""
    answered: bool = False


@dataclass
class _Scan:
    """How far one journal was read, and the replies found on the way."""

    source: tuple[object, ...]
    offset: int
    mark: bytes = b""
    replies: list[_Reply] = field(default_factory=list)
    #: Where each line that holds a message begins, and its length.
    spoken: list[tuple[int, int]] = field(default_factory=list)


_scans: dict[str, _Scan] = {}
#: Two requests must not both append what one of them read.
_reading = threading.Lock()


def _opening(text: str, limit: int) -> str:
    clean = text.strip()
    return clean if len(clean) <= limit else clean[:limit].rstrip() + "…"


def _may_speak(line: bytes) -> bool:
    """Leaves out, before any of it is parsed, a line that holds only a call or its result."""

    if not any(sign in line for sign in _SPEECH) or b'"tool_result"' in line:
        return False
    return b'"tool_use"' not in line or any(sign in line for sign in _TEXT)


def _add(scan: _Scan, block: dict, offset: int, part: int) -> None:
    text = str(block.get("text") or "")
    if not text.strip():
        return
    if block["kind"] == "user":
        reply = _Reply(offset, part, str(block.get("at") or ""), _opening(text, _REPLY))
        scan.replies.append(reply)
    elif block["kind"] == "assistant" and scan.replies and not scan.replies[-1].answered:
        # The answer that ended the turn, or the last thing said while there is none.
        scan.replies[-1].answer = _opening(text, _ANSWER)
        scan.replies[-1].answered = bool(block.get("final"))


def _resumed(window: Window, handle: BinaryIO) -> _Scan:
    """What was read of this journal before, or a fresh start where it is not the same one."""

    source = (window.key, window.source.path)
    known = _scans.get(window.source.path)
    if known is not None and known.source == source and known.offset <= window.size:
        handle.seek(known.offset - len(known.mark))
        if handle.read(len(known.mark)) == known.mark:
            return known
    start = max(0, window.size - _SEARCHED)
    if start:
        handle.seek(start)
        start += len(handle.readline(MAX_LINE))
    return _Scan(source, start)


def replies(window: Window) -> list[dict]:
    """The person's replies, oldest first, each with a cursor that opens the journal at it."""

    with _reading:
        found = list(_read(window, window.handle).replies)
    return [
        {
            "id": f"{reply.offset}.{reply.part}",
            "text": reply.text,
            "answer": reply.answer,
            "from": window.place(reply.offset, reply.part),
            **({"at": reply.at} if reply.at else {}),
        }
        for reply in found
    ]


def spoken(window: Window) -> list[tuple[int, int]]:
    """Where the lines that hold a message stand, oldest first: each one's place and length."""

    with _reading:
        return list(_read(window, window.handle).spoken)


def _read(window: Window, handle: BinaryIO) -> _Scan:
    scan = _resumed(window, handle)
    handle.seek(scan.offset)
    while scan.offset < window.size:
        line = handle.readline(window.size - scan.offset)
        # Half a line of a live journal is read when its end arrives, and a line no page can
        # show is no place to lead to.
        if not line.endswith(b"\n") and window.source.live:
            break
        if len(line) <= LONGEST and _may_speak(line):
            scan.spoken.append((scan.offset, len(line)))
            for part, block in enumerate(window.blocks(line) or ()):
                _add(scan, block, scan.offset, part)
        scan.offset += len(line)
    del scan.replies[:-_MOST]
    length = min(_MARK, scan.offset)
    handle.seek(scan.offset - length)
    scan.mark = handle.read(length)
    if len(_scans) >= _REMEMBERED and window.source.path not in _scans:
        _scans.clear()
    _scans[window.source.path] = scan
    return scan
