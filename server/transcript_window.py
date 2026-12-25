"""Read a small window of an append-only transcript, with no transcript cache.

A cursor identifies a boundary in one source. It carries a byte offset and the
number of preceding blocks inside the boundary line, never message text. Signing
also covers neighbouring bytes so truncation or replacement invalidates an old
view. Details bind the exact line, including the part that was not displayed.

An entry marked `final` is the answer that ended a turn, as the client's own
record says. It arrives with its whole text, up to the size of one detail read,
since it is what the reader came for. Any other message arrives as a preview.

`skipped` counts the records a page could not read that may hold something it would
have shown, each once in either direction of reading. A record too long to read is
left out of the count when its beginning names a type the client keeps for itself.
"""

from __future__ import annotations

import bisect
import hmac
import json
import os
import re
import secrets
from collections.abc import Iterator
from dataclasses import dataclass
from typing import BinaryIO

from .executions.drivers.contract import ExecutionDriver
from .executions.drivers.transcript_text import MESSAGE_LIMIT, TEXT_LIMIT

PAGE_BLOCKS = 30
PREVIEW_LIMIT = 3072
WINDOW = 512 * 1024
MAX_LINE = MESSAGE_LIMIT
#: A record with pictures in it is longer than a window and holds little else. It is read whole
#: up to this size, by itself, and its pictures are dropped before it is parsed.
LONGEST = 32 * 1024 * 1024
MAX_ROWS = 1024
#: How far back the beginning of a line longer than the window is looked for.
_LINE_SCAN = 16 * WINDOW
#: How much of a line too long to read is looked at for the type of its record.
_LINE_HEAD = 4096
#: How far back the answer that ended a turn is looked for: a turn going on now stands after it,
#: with every result its tools have read.
_ANSWER_TAIL = 4 * 1024 * 1024
_ANSWER_ROWS = 8 * MAX_ROWS
MAX_ANCESTORS = 8
# Codex keeps a picture as a data URL, Claude as bare base64, twice in one record.
_IMAGE = re.compile(
    rb'("image_url"[ \t\r]*:[ \t\r]*")data:image/[a-zA-Z0-9.+-]{1,48};base64,[A-Za-z0-9+/]+={0,2}"'
    rb'|("(?:data|base64)"[ \t\r]*:[ \t\r]*")[A-Za-z0-9+/]{1024,}={0,2}"'
)
_DECODER = json.JSONDecoder()
_DIGEST_KEY = secrets.token_bytes(32)
_TOKEN = re.compile(r"([0-9]{1,20})\.([0-9]{1,6})\.([0-9]{1,20})\.(-?[0-9]{1,21})\.([0-9a-f]{32})")


class StaleError(Exception):
    """The window no longer belongs to the current source."""


@dataclass(frozen=True)
class Source:
    session: str
    agent: str | None
    path: str
    driver: ExecutionDriver
    live: bool
    ancestors: tuple[str, ...] = ()
    thread_only: bool = False
    first_owned_ordinal: int | None = None


def record(line: bytes, *, limit: int = MAX_LINE) -> dict | None:
    """Ignore malformed records without handing their contents to logging."""

    if len(line) > limit:
        return None
    try:
        value = json.loads(line.decode("utf-8"))
    except ValueError, RecursionError:
        return None
    return value if isinstance(value, dict) else None


def _record_type(head: bytes) -> str | None:
    """The type a record's own first fields give, or None when `head` ends before it.

    Values are passed over whole, so a name inside one of them is not taken for the
    record's. Nothing after the type is looked at, valid or not.
    """

    rest = head.decode("utf-8", "ignore").lstrip()
    mark = "{"
    try:
        while rest.startswith(mark):
            name, end = _DECODER.raw_decode(rest[1:].lstrip())
            rest = rest[1:].lstrip()[end:].lstrip()
            if not rest.startswith(":"):
                return None
            rest = rest[1:].lstrip()
            value, end = _DECODER.raw_decode(rest)
            if name == "type":
                return value if isinstance(value, str) else None
            rest, mark = rest[end:].lstrip(), ","
    except ValueError, RecursionError:
        return None
    return None


def _short(text: str, limit: int) -> tuple[str, bool]:
    """As much of the text from its start as takes `limit` bytes on the wire, and whether that
    is less than all of it.

    A quote or a backslash takes two bytes there and a control character six. One quote in a
    command that filled the limit once left a sixth of it.
    """

    raw = text.encode("utf-8", "replace")

    def upto(size: int) -> str:
        return raw[:size].decode("utf-8", "ignore")

    def fits(size: int) -> bool:
        return len(json.dumps(upto(size), ensure_ascii=False).encode()) <= limit + 2

    size = min(limit, len(raw))
    if not fits(size):
        # The first length that does not fit; one less is the most that does.
        size = bisect.bisect_left(range(size), True, key=lambda tried: not fits(tried)) - 1
    clean = upto(size)
    return clean, len(clean.encode()) < len(raw)


class Window:
    """Pinned to one already-open file and its length at the start of this GET."""

    def __init__(
        self,
        source: Source,
        handle: BinaryIO,
        *,
        continuation: bool = False,
        finals: bool = False,
    ):
        self.continuation = continuation
        self.finals = finals
        self.source = source
        self.handle = handle
        info = os.fstat(handle.fileno())
        self.size = info.st_size
        self.modified = info.st_mtime_ns
        identity = [
            source.path,
            source.session,
            source.agent,
            source.ancestors,
            source.thread_only,
            source.first_owned_ordinal,
            info.st_dev,
            info.st_ino,
        ]
        self.key = hmac.digest(_DIGEST_KEY, json.dumps(identity).encode(), "sha256")

    def _read(self, start: int, amount: int) -> bytes:
        self.handle.seek(start)
        data = self.handle.read(amount)
        if len(data) != amount:
            raise StaleError
        return data

    def _token(
        self, kind: str, offset: int, part: int, extra: bytes = b"", *, stamp: str = ""
    ) -> str:
        # The signed length and time catch same-size rewrites outside the sampled bytes.
        if not stamp:
            stamp = f"{self.size}.{self.modified}"
        prefix = f"{offset}.{part}.{stamp}."
        start = max(0, offset - 80)
        sample = self._read(start, offset - start)
        header = self._read(0, min(offset, 80))
        if part and kind == "after":
            self.handle.seek(offset)
            extra = self.handle.readline(min(WINDOW, self.size - offset))
        data = (kind + prefix).encode() + header + sample + extra
        return prefix + hmac.digest(self.key, data, "sha256").hex()[:32]

    def _unpack(self, value: str, kind: str) -> tuple[int, int]:
        match = _TOKEN.fullmatch(value)
        if not match:
            raise StaleError
        pos, part = int(match[1]), int(match[2])
        if pos > self.size or part > MAX_LINE:
            raise StaleError
        previous_size = int(match[3])
        if previous_size > self.size or (
            previous_size == self.size and int(match[4]) != self.modified
        ):
            raise StaleError
        stamp = f"{match[3]}.{match[4]}"
        if kind != "detail" and not hmac.compare_digest(
            value, self._token(kind, pos, part, stamp=stamp)
        ):
            raise StaleError
        return pos, part

    def blocks(self, raw: bytes, *, tools_only: bool = False) -> list[dict] | None:
        # Only strip opaque image values inside the bounded window. Keep all JSON
        # delimiters for validation and sign the original bytes for later detail reads.
        if len(raw) > MAX_LINE:
            raw = _IMAGE.sub(lambda found: (found[1] or found[2]) + b'"', raw)
        row = record(raw)
        if row is None:
            return None
        try:
            return self.source.driver.read_transcript_record(
                row,
                session_id=self.source.session,
                agent_id=self.source.agent,
                thread_only=self.source.thread_only,
                first_owned_ordinal=self.source.first_owned_ordinal,
                tools_only=tools_only,
            )
        except KeyError, ValueError, TypeError, IndexError, RecursionError, OverflowError:
            return None

    def place(self, offset: int, part: int) -> str:
        """The cursor that opens the journal at one block, with what follows it."""

        return self._token("after", offset, part)

    def _missed(self, line: bytes) -> int:
        """What a whole line that gave no record adds to `skipped`.

        One short enough to read was damaged, and what it held is not known.
        """

        return 1 if len(line) <= MAX_LINE else self._hides(line[:_LINE_HEAD])

    def _hides(self, head: bytes) -> int:
        """0 when a line too long to read begins as a record that is never shown, else 1."""

        kind = _record_type(head)
        return int(kind is None or kind in self.source.driver.shown_record_types())

    def _before_overlong(self, inside: int) -> tuple[int, int]:
        """Where the line around `inside` begins, and what it adds to `skipped`.

        A line that goes on for longer than the search is taken to hide something, and
        the place reached is still inside it.
        """

        pos, found = self._beginning(inside, _LINE_SCAN)
        if not found:
            return pos, 1
        return pos, self._hides(self._read(pos, min(_LINE_HEAD, self.size - pos)))

    def _beginning(self, inside: int, reach: int) -> tuple[int, bool]:
        """Where the line around `inside` begins, or where a search of `reach` bytes stopped."""

        pos, floor = inside, max(0, inside - reach)
        while pos > floor:
            low = max(floor, pos - WINDOW)
            found = self._read(low, pos - low).rfind(b"\n")
            if found >= 0:
                return low + found + 1, True
            pos = low
        return pos, not pos

    def progress(self) -> dict:
        """The latest calls of a live journal, at most three, without detail tokens or results."""

        tools = self._latest_tools(3)
        return {"state": "ready" if tools else "unrecognized", "tools": tools}

    def last_tool(self) -> str | None:
        """The name of the latest call alone."""

        tools = self._latest_tools(1)
        return tools[0]["name"] if tools else None

    def _latest_tools(self, most: int) -> list[dict]:
        """The last calls in complete lines of the tail, oldest first."""

        tools: list[dict] = []
        for block in self._latest(tail=MAX_LINE, rows=MAX_ROWS, tools_only=True):
            if "name" not in block:
                continue
            tool = {"name": block["name"]}
            if "description" in block:
                tool["description"] = block["description"].encode("utf-8", "replace").decode()
            tools.append(tool)
            if len(tools) == most:
                break
        return tools[::-1]

    def last_message(self) -> str:
        """The answer that ended the latest finished turn, or empty when the tail has none.

        What the agent has said since, in a turn still going, is passed over for it. A journal
        whose client marked no such answer gives the latest message.
        """

        latest = ""
        for block in self._latest(tail=_ANSWER_TAIL, rows=_ANSWER_ROWS):
            if block["kind"] != "assistant" or not (text := str(block.get("text", "")).strip()):
                continue
            if block.get("final"):
                return text
            latest = latest or text
        return latest

    def _latest(self, *, tail: int, rows: int, tools_only: bool = False) -> Iterator[dict]:
        """The blocks in complete lines of the last `tail` bytes, newest first."""

        start = max(0, self.size - tail)
        data = self._read(start, self.size - start)
        low = 0 if not start or self._read(start - 1, 1) == b"\n" else data.find(b"\n") + 1
        high = data.rfind(b"\n")
        for _ in range(rows):
            if high <= low:
                return
            pos = max(low, data.rfind(b"\n", low, high) + 1)
            yield from reversed(self.blocks(data[pos:high], tools_only=tools_only) or [])
            high = pos - 1

    def detail(self, token: str) -> dict:
        cursor, separator, signed = token.partition(":")
        if separator:
            if not self.continuation or not re.fullmatch(r"[1-9][0-9]{0,5}", cursor):
                raise StaleError
            token = signed
        kind = f"message:{cursor}:" if separator else "detail"
        pos, part = self._unpack(token, "detail")
        self.handle.seek(pos)
        raw = self.handle.readline(min(LONGEST, self.size - pos))
        stamp = ".".join(token.split(".")[2:4])
        if not hmac.compare_digest(token, self._token(kind, pos, part, raw, stamp=stamp)):
            raise StaleError
        blocks = self.blocks(raw)
        if not blocks or part >= len(blocks):
            raise StaleError
        block = blocks[part]
        if separator:
            if block["kind"] not in {"user", "assistant"}:
                raise StaleError
            return self._message(block, pos, part, raw, int(cursor))
        if block["kind"] not in {"tool", "result"}:
            raise StaleError
        text, cut = _short(block.get("text") or "", TEXT_LIMIT)
        return {"text": text, "truncated": cut or bool(block.get("truncated"))}

    def _message(self, block: dict, pos: int, part: int, raw: bytes, start: int = 0) -> dict:
        whole = start or (self.finals and block.get("final"))
        text, cut = _short(block["text"][start:], TEXT_LIMIT if whole else PREVIEW_LIMIT)
        chunk = {"text": text, "truncated": cut or bool(block.get("truncated"))}
        if cut:
            cursor = start + len(text)
            signed = self._token(f"message:{cursor}:", pos, part, raw)
            chunk["continuation"] = f"{cursor}:{signed}"
        return chunk

    def _entry(self, block: dict, pos: int, part: int, raw: bytes) -> dict:
        kind = block["kind"]
        item = {"id": f"{pos}.{part}", "kind": kind}
        for field, limit in (("name", 240), ("at", 64), ("status", 12)):
            if isinstance(block.get(field), str):
                item[field] = _short(block[field], limit)[0]
        child = block.get("child")
        if isinstance(child, dict) and all(
            isinstance(child.get(key), str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", child[key])
            for key in ("client", "session_id", "agent_id")
        ):
            parents = self.source.ancestors
            if child["session_id"] != self.source.session:
                parents = (*parents, self.source.session)
            if len(parents) <= MAX_ANCESTORS:
                item["child"] = {k: child[k] for k in ("client", "session_id", "agent_id")}
                if parents:
                    item["child"]["via"] = ",".join(parents)
        text = block.get("text") or ""
        if kind in {"tool", "result"}:
            field, words = "text", block.get("description")
            if not words:
                field, words = "command", block.get("opening")
            if kind == "tool" and words:
                said, cut = _short(words, 240)
                item[field] = said.rstrip("… ") + "…" if cut else said
            call = block.get("call_id")
            if call:
                item["pair_id"] = hmac.digest(self.key, b"call:" + call.encode(), "sha256").hex()[
                    :24
                ]
            if text:
                item["detail_token"] = self._token("detail", pos, part, raw)
        elif text and self.continuation and kind in {"user", "assistant"}:
            item.update(self._message(block, pos, part, raw))
        elif text:
            item["text"], item["truncated"] = _short(text, PREVIEW_LIMIT)
        if block.get("truncated"):
            item["truncated"] = True
        if self.finals and block.get("final"):
            item["final"] = True
        return item

    def page(self, before: str, after: str) -> dict:
        """A line may contain several messages. Stop even inside that line."""

        if after:
            return self._newer(*self._unpack(after, "after"))
        end, part = self._unpack(before, "before") if before else (self.size, 0)
        return self._older(end, part)

    def _response(
        self,
        rows: list[dict],
        skipped: int,
        older: tuple[int, int],
        newer: tuple[int, int],
        *,
        has_newer: bool = False,
    ) -> dict:
        return {
            "state": "ready",
            **({"visibility": "verified_thread_only"} if self.source.thread_only else {}),
            "entries": rows,
            "skipped": skipped,
            "live": self.source.live,
            "has_newer": has_newer,
            "before": self._token("before", *older) if older[0] else None,
            "after": self._token("after", *newer),
        }

    def _older(self, end: int, part: int) -> dict:
        start = max(0, end - WINDOW)
        data = self._read(start, end - start)
        lower = 0
        if start and self._read(start - 1, 1) != b"\n":
            # The end of a line begun before the window is no record of its own.
            lower = data.find(b"\n") + 1 or len(data)
            finished = data.endswith(b"\n") or (end == self.size and not self.source.live)
            if lower == len(data) and finished:
                # The window holds nothing but that line: it is read whole.
                begins, found = self._beginning(end - 1, LONGEST)
                if found:
                    start, lower = begins, 0
                    data = self._read(start, end - start)
        high = len(data)
        skipped = 0
        rows: list[dict] = []
        # A live writer may have flushed half a line. Do not consume it until
        # the newline arrives. A closed journal can end without a delimiter.
        if data and not data.endswith(b"\n") and (self.source.live or end < self.size):
            high = data.rfind(b"\n") + 1
        newer = (start + high, 0)
        if high == 0 and start:
            # Inside one line longer than the window. The page that met its end has
            # counted it, unless this is the first page and the line is unfinished.
            begins, missed = self._before_overlong(start)
            return self._response([], missed if end == self.size else 0, (begins, 0), (end, 0))
        for _ in range(MAX_ROWS):
            if high <= lower:
                break
            low = data.rfind(b"\n", lower, max(lower, high - 1)) + 1
            low = max(low, lower)
            raw = data[low:high]
            blocks = self.blocks(raw)
            if blocks is None:
                skipped += self._missed(raw)
            elif blocks:
                upto = part or len(blocks)
                for index in range(upto - 1, -1, -1):
                    if index >= len(blocks):
                        raise StaleError
                    rows.append(self._entry(blocks[index], start + low, index, raw))
                    if len(rows) == PAGE_BLOCKS:
                        older = (start + high, index) if index else (start + low, 0)
                        return self._response(rows[::-1], skipped, older, newer)
            high, part = low, 0
        if start and start + high == end:
            # A single complete line larger than our whole read window ends
            # exactly here. Advance past it without parsing it.
            begins, missed = self._before_overlong(start)
            return self._response([], missed, (begins, 0), newer)
        return self._response(rows[::-1], skipped, (start + high, 0), newer)

    def _newer(self, start: int, part: int) -> dict:
        high = min(start + WINDOW, self.size)
        data = self._read(start, high - start)
        low = 0
        skipped = 0
        rows: list[dict] = []
        if start and self._read(start - 1, 1) != b"\n":
            # Continuing beyond an overlong record must never expose a suffix
            # that happens to look like a separate JSON object.
            low = data.find(b"\n") + 1 or len(data)
        elif len(data) == WINDOW and b"\n" not in data:
            self.handle.seek(start)
            line = self.handle.readline(min(LONGEST, self.size - start))
            if line.endswith(b"\n"):
                data, high = line, start + len(line)
        for _ in range(MAX_ROWS):
            if low >= len(data):
                break
            end = data.find(b"\n", low) + 1
            if not end:
                if len(data) - low == WINDOW and (self.source.live or high < self.size):
                    skipped += self._hides(data[:_LINE_HEAD])
                    low = len(data)
                    break
                if self.source.live or high < self.size:
                    break
                end = len(data)
            raw = data[low:end]
            blocks = self.blocks(raw)
            if blocks is None:
                skipped += self._missed(raw)
            elif blocks:
                for index in range(part, len(blocks)):
                    rows.append(self._entry(blocks[index], start + low, index, raw))
                    if len(rows) == PAGE_BLOCKS:
                        newer = (
                            (start + low, index + 1)
                            if index + 1 < len(blocks)
                            else (start + end, 0)
                        )
                        return self._response(
                            rows, skipped, (start, 0), newer, has_newer=newer[0] < self.size
                        )
            low, part = end, 0
        # A partial live record at EOF must wait for a future poll. Earlier
        # windows and rows beyond the scan limit can be read immediately.
        more = high < self.size or b"\n" in data[low:] or (not self.source.live and low < len(data))
        return self._response(rows, skipped, (start, 0), (start + low, part), has_newer=more)
