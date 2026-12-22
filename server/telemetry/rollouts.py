"""A Codex rollout as its bytes, whether Codex left it plain or compressed it.

Codex keeps each thread in a rollout, `rollout-<time>-<thread>.jsonl`. A rollout that
has not changed for a week it compresses in place to `<the same name>.zst` and removes
the plain file, and a thread taken up again is decompressed back to `.jsonl` before
Codex writes to it. So the path a client reported may name nothing while the `.zst`
beside it holds the same bytes, and a folder may for a moment hold both. Every reader
of a rollout opens it here:

- `located` names the file to read for a path of either suffix: the plain one while it
  is there, as Codex prefers it, else the compressed one.
- `open_bytes` opens either for reading its decompressed bytes, and `size` says how
  many there are. A place in a rollout is counted in those bytes, so a reading of the
  plain file goes on in the compressed one where it stopped.
- `is_rollout` and `day_of` read a rollout's file name, either suffix. The thread is
  the one its session metadata names (`payload.id`), which Codex also writes at the end of
  the name.

A compressed rollout's size is the one its frame header declares, which Codex writes:
it compresses a rollout as one frame with its size given. A stream that declares none
is read through once to count it, and the count is kept for that file's size and time.
A frame that declared less than the stream holds would show as a reading past the end,
which the reader marks `truncated` rather than passing over.

Any other file goes through unchanged, so a caller that reads Claude transcripts and
Codex rollouts alike needs no branch of its own.
"""

from __future__ import annotations

import os
import re
from compression import zstd
from typing import BinaryIO, cast

from .cache import FileIdentity, file_identity

PLAIN = ".jsonl"
COMPRESSED = ".jsonl.zst"
ZST = ".zst"
#: A zstd frame header is at most this long, and it is all `get_frame_info` reads.
_FRAME_HEADER_BYTES = 18
_PREFIX = "rollout-"
_DAY = re.compile(r"^rollout-(\d{4}-\d{2}-\d{2})T")
#: What reading a damaged compressed rollout raises, beside `OSError`.
DAMAGED = (EOFError, zstd.ZstdError)
_MOST_COUNTED = 4096
#: Decompressed sizes counted by reading, by path, with the file's size and time.
_COUNTED: dict[str, tuple[FileIdentity, int]] = {}


def is_compressed(path: str) -> bool:
    return path.endswith(ZST)


def located(path: str) -> str | None:
    """The file to read for `path`: the plain rollout, else its `.zst`; None when neither is there.

    A path that names neither suffix is the file itself.
    """

    if not path:
        return None
    plain = path[: -len(ZST)] if path.endswith(COMPRESSED) else path
    candidates = (plain, plain + ZST) if plain.endswith(PLAIN) else (path,)
    return next((one for one in candidates if os.path.isfile(one)), None)


def open_bytes(path: str) -> BinaryIO:
    """The file's bytes, decompressed when it is a `.zst`: seekable, `tell` in those bytes.

    Moving back in a compressed one reads it again from its start, so a caller reading
    forward keeps the one it opened.
    """

    if is_compressed(path):
        return cast(BinaryIO, zstd.ZstdFile(path, "rb"))
    return open(path, "rb")


def size(path: str) -> int:
    """How many bytes reading the file gives: for a `.zst`, its decompressed length."""

    if not is_compressed(path):
        return os.path.getsize(path)
    with open(path, "rb") as handle:
        header = handle.read(_FRAME_HEADER_BYTES)
    try:
        declared = zstd.get_frame_info(header).decompressed_size
    except zstd.ZstdError:
        declared = None
    if declared is not None:
        return declared
    identity = file_identity(os.stat(path))
    known = _COUNTED.get(path)
    if known is not None and known[0] == identity:
        return known[1]
    total = 0
    with open_bytes(path) as reader:
        while block := reader.read(1 << 20):
            total += len(block)
    if len(_COUNTED) >= _MOST_COUNTED:
        _COUNTED.clear()
    _COUNTED[path] = (identity, total)
    return total


def holds(path: str, offset: int) -> bool:
    """Whether the file read up to `offset`, compressed since or not, still has those bytes."""

    found = located(path)
    try:
        return found is not None and size(found) >= offset
    except (OSError, *DAMAGED):
        return False


def first_line(path: str, limit: int) -> bytes:
    """The file's first line, at most `limit` bytes of it."""

    with open_bytes(path) as handle:
        return handle.readline(limit)


def is_journal(name: str) -> bool:
    """Whether a file name is a JSON-lines journal's, plain or compressed."""

    return name.endswith((PLAIN, COMPRESSED))


def is_rollout(name: str) -> bool:
    """Whether a file name is a rollout's, plain or compressed."""

    return name.startswith(_PREFIX) and is_journal(name)


def day_of(name: str) -> str:
    """The day, `YYYY-MM-DD`, a rollout's file name starts on, or "" when it names none."""

    found = _DAY.match(name)
    return found.group(1) if found else ""
