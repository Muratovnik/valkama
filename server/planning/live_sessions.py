"""The sessions the live-work frame lists beside its items: those at work or waiting on no row.

A session that works on an item is seen through that item's row. One that was given a
prompt and works on nothing the frame draws, or waits for a person there, would
otherwise show nowhere, and most sessions never write to an item. `listed` gives each
a row of its own:

| Field | Says |
|---|---|
| `session` | its id, which opens it |
| `title` | the name its client gave it, or null when there is none to read |
| `folder` | the last part of the folder that places it (`sessions.session_folder`), or empty |
| `state` | `working` or `waiting`, as `live_work` reads the session |
| `long` | whether it has waited for longer than `live_work.WAITING_LONG` |
| `asks` | whether it waits for a person in the middle of a turn, not after one |
| `agents` | how many live subagents it has |
| `since` | when what it is doing now began; only its own lifecycle events move it |
| `executor` | where it is open and whose settings cover it, as a card's holder has |

A session is listed when it is active, was heard from within `live_work.LIVE_QUIET`,
is at work or was ever given a prompt, and none of its work is a row of the frame. One
opened and left with no prompt waits for nobody and is not listed. The rows come
freshest first by `since`, and two of one second by id.

The title is the client's own: Claude Code writes the name it shows for a session into
that session's transcript, `ai-title` for the one it made and `custom-title` for the
one a person gave, which wins. It is the only thing read from a transcript's content
here, from the file's last `_TAIL_BYTES`, where the client writes it again with each
prompt. It may say what the person asked for, so it goes only into what the person
reads -- the frame, and the reads that call a session by it (`names`, `titles`): a
question's author, the result of a turn, an open conversation, an executor in Analytics -- and
never into the store, a log line or a diagnostic. A file is read again only when it
changed, and then at most once in `_REREAD_SECONDS`, so a session at work costs the
status of its file on most frames, and a read naming many sessions costs one status
each. Another client's transcript is not read.
Codex writes its thread names to the session index beside its rollout directory.
The same bounds apply there. No prompt text is read. A session its client gave no name goes
by the label the store has for it, if any.
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from .. import sessions, transcript_roots
from ..telemetry.cache import FileIdentity, file_identity
from . import live_work, words

_TAIL_BYTES = 1024 * 1024
_REREAD_SECONDS = 30.0
_TITLE_LENGTH = 200
#: How many transcripts' names are kept. An Analytics read over a long period names every
#: session that worked in it, and a store gains a few a day: emptied at 256, a read of a
#: year would read every tail again each time. A name is two hundred signs at most.
_REMEMBERED = 4096

#: The client's two records of a session's name, and the field of each that holds it.
_TITLE_FIELDS = {"custom-title": "customTitle", "ai-title": "aiTitle"}

_SESSIONS = (
    "SELECT id, client, label, opened_folder, cwd, transcript_path, started_at FROM sessions"
    " WHERE id IN (SELECT value FROM json_each(?))"
)


#: How many conversations a search reads the names of, the freshest first. Names are kept in
#: no store, so each is read from its client's file once and then only when the file changed.
_SEARCHED = 300
#: How much of an id has to be typed before it is looked for among the ids: fewer letters
#: are as likely a word.
_ID_START = 4

_RECENT = (
    "SELECT id, client, label, opened_folder, cwd, transcript_path, started_at FROM sessions"
    " WHERE parent_session_id = '' ORDER BY last_seen DESC, id LIMIT ?"
)
_BY_ID = (
    "SELECT id, client, label, opened_folder, cwd, transcript_path, started_at FROM sessions"
    " WHERE parent_session_id = '' AND substr(id, 1, length(?1)) = ?1"
    " ORDER BY last_seen DESC, id LIMIT ?2"
)


@dataclass(frozen=True)
class Listed:
    """One session's row, with the folder that says which space it is drawn under.

    The folder is `sessions.session_folder`, the one `sessions.session_place` places a
    session by, so the frame and every other reader of a session's place agree.
    """

    folder: str
    row: dict


@dataclass(frozen=True)
class _Read:
    """What one transcript said when it was last read, and what the file looked like then."""

    identity: FileIdentity
    read_at: float
    title: str | None


_titles: dict[str, _Read] = {}


def _clock() -> float:
    return time.monotonic()


def _cleaned(value: object) -> str | None:
    """A title as one line of printable text, or None for anything that is no title."""

    if not isinstance(value, str):
        return None
    words = "".join(sign if sign.isprintable() else " " for sign in value).split()
    return " ".join(words)[:_TITLE_LENGTH] or None


def _title_in(tail: bytes) -> str | None:
    """The name a transcript's tail gives its session: the last a person gave, else the last made."""

    found: dict[str, str] = {}
    for line in tail.splitlines():
        if b"-title" not in line:
            continue
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if not isinstance(record, dict):
            continue
        field = _TITLE_FIELDS.get(str(record.get("type")))
        title = _cleaned(record.get(field)) if field else None
        if field and title:
            found[field] = title
    return found.get("customTitle") or found.get("aiTitle")


def _title(path: str) -> str | None:
    """The session's name as its transcript has it now; the last one known when it says none."""

    if not path or not transcript_roots.readable(path):
        return None
    known = _titles.get(path)
    try:
        status = os.stat(path)
    except OSError, ValueError:
        return None if known is None else known.title
    now = _clock()
    if known is not None and (
        known.identity == file_identity(status) or now - known.read_at < _REREAD_SECONDS
    ):
        return known.title
    try:
        with open(path, "rb") as handle:
            handle.seek(max(0, status.st_size - _TAIL_BYTES))
            tail = handle.read(_TAIL_BYTES)
    except OSError:
        return None if known is None else known.title
    title = _title_in(tail) or (None if known is None else known.title)
    if len(_titles) >= _REMEMBERED and path not in _titles:
        _titles.clear()
    _titles[path] = _Read(file_identity(status), now, title)
    return title


@lru_cache(maxsize=16)
def _codex_names(path: Path, size: int, _modified: int) -> dict[str, str]:
    """The latest usable name for each thread within the bounded end of one index."""

    with path.open("rb") as handle:
        handle.seek(max(0, size - _TAIL_BYTES))
        lines = handle.read(_TAIL_BYTES).splitlines()
    names: dict[str, str] = {}
    for line in lines:
        try:
            record = json.loads(line)
        except ValueError, RecursionError:
            continue
        if not isinstance(record, dict):
            continue
        identifier = record.get("id")
        name = _cleaned(record.get("thread_name"))
        if isinstance(identifier, str) and name:
            names[identifier] = name
    return names


def _codex_title(session: str, transcript_path: str) -> str | None:
    """Find the index of the exact Codex profile that wrote this rollout."""

    path = Path(transcript_path)
    roots = transcript_roots.read_roots()
    if not path.is_absolute() or not transcript_roots.readable(transcript_path, roots):
        return None
    # A local rollout is under sessions/YYYY/MM/DD inside the client's home.
    parents = path.parents
    if len(parents) < 5 or parents[3].name != "sessions":
        return None
    index = parents[4] / "session_index.jsonl"
    if not transcript_roots.readable(str(index), roots):
        return None
    try:
        index = index.resolve(strict=True)
        if not transcript_roots.readable(str(index), roots):
            return None
        status = index.stat()
        return _codex_names(index, status.st_size, status.st_mtime_ns).get(session)
    except OSError, ValueError:
        return None


def _session_title(row: sqlite3.Row) -> str | None:
    """A session's name in the client that opened it, else the label the store has for it."""

    family = sessions.client_family(row["client"])
    path = str(row["transcript_path"] or "")
    named = None
    if family == "claude":
        named = _title(path)
    elif family == "codex":
        named = _codex_title(str(row["id"]), path)
    return named or _cleaned(row["label"])


@dataclass(frozen=True)
class Name:
    """What a person knows a session by: its title, or whose it is, where and since when."""

    title: str | None
    folder: str
    client: str
    started_at: str


def names(conn: sqlite3.Connection, session_ids: Iterable[str]) -> dict[str, Name]:
    """What each of these sessions that has a row goes by, as the frame says it, by id.

    Every read that names a session to a person asks here, so one session is not called two
    things on two screens.
    """

    named = sorted(set(session_ids))
    if not named:
        return {}
    return {str(row["id"]): _name(row) for row in conn.execute(_SESSIONS, (json.dumps(named),))}


def _name(row: sqlite3.Row) -> Name:
    return Name(
        _session_title(row),
        _folder_name(sessions.session_folder(row)),
        sessions.client_family(row["client"]),
        str(row["started_at"]),
    )


def found(conn: sqlite3.Connection, query: str, limit: int) -> dict[str, Name]:
    """The conversations a person looks for by a word of the name, the folder or the id's start.

    Every word typed has to be found, as the items' search reads a word. One whose name holds
    them all comes before one known by its folder, and one with no name of its own last; the
    freshest leads among equals. Subagents are not conversations, and none is found.
    """

    text = query.strip()
    rows = {}
    if len(text) >= _ID_START:
        rows = {str(row["id"]): _name(row) for row in conn.execute(_BY_ID, (text.lower(), limit))}
    typed = words.stems(text)
    if not typed or len(rows) >= limit:
        return rows
    ranked: list[tuple[int, str, Name]] = []
    for row in conn.execute(_RECENT, (_SEARCHED,)):
        name = _name(row)
        titled = words.terms(name.title or "")
        placed = [*titled, *words.terms(name.folder)]
        if str(row["id"]) in rows or not _holds(placed, typed):
            continue
        rank = 0 if _holds(titled, typed) else 1 if name.title else 2
        ranked.append((rank, str(row["id"]), name))
    ranked.sort(key=lambda one: one[0])
    return rows | {session: name for _, session, name in ranked[: limit - len(rows)]}


def _holds(texts: list[str], typed: list[str]) -> bool:
    return all(any(word.startswith(stem) for word in texts) for stem in typed)


def folders(conn: sqlite3.Connection, session_ids: Iterable[str]) -> dict[str, str]:
    """The folder that places each of these sessions that has a row, whole, by id."""

    return {
        str(row["id"]): sessions.session_folder(row)
        for row in conn.execute(_SESSIONS, (json.dumps(sorted(set(session_ids))),))
    }


def titles(conn: sqlite3.Connection, session_ids: Iterable[str]) -> dict[str, str | None]:
    """The name of each of these sessions that has a row, as the frame names it, by id."""

    return {session: name.title for session, name in names(conn, session_ids).items()}


def _folder_name(folder: str) -> str:
    return os.path.basename(folder.rstrip("\\/"))


def listed(
    conn: sqlite3.Connection,
    known: Mapping[str, live_work.SessionWork],
    rows: set[str],
    executor_of: Mapping[str, dict],
) -> list[Listed]:
    """The sessions to list, freshest first.

    `rows` are the items the frame draws, and `executor_of` the executor of each session
    of `known`, as `executors.session_executors` reads them.
    """

    apart = {
        session: work
        for session, work in known.items()
        if (work.prompted or work.state == live_work.WORKING) and not work.items & rows
    }
    if not apart:
        return []
    found: list[Listed] = []
    for row in conn.execute(_SESSIONS, (json.dumps(sorted(apart)),)):
        session = str(row["id"])
        work = apart[session]
        folder = sessions.session_folder(row)
        found.append(
            Listed(
                folder,
                {
                    "session": session,
                    "title": _session_title(row),
                    "folder": _folder_name(folder),
                    "state": work.state,
                    "long": work.long,
                    "asks": work.asks,
                    **({"wait_reason": work.wait_reason} if work.asks else {}),
                    "agents": work.subagents,
                    "since": work.since,
                    "executor": executor_of[session],
                },
            )
        )
    found.sort(key=lambda entry: str(entry.row["session"]))
    found.sort(key=lambda entry: str(entry.row["since"]), reverse=True)
    return found
