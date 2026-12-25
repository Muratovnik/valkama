"""The scripts agents register as checks: their rows, what a run says of a condition, and how
the process that runs them passes.

An agent registers a script with `valkama check add` (`server.check_command`), and a condition
names it by its short id (`script_condition`). It runs in `server.watch_runner`, a process of
its own, and nothing here starts one or reads a script's files.

- **A row** (`Registered`) is the exact command, its folder, the digests of its files
  (`server.script_files`), how often it runs and how long one run may take. The same command
  registered again is the same row (`keep`).
- **A run** (`Run`) answers by its exit code (`answer`): 0, it came; 10, not yet; 20, it never
  will. Any other end says nothing of the condition, an uncaught error of a Python script,
  which is 1, among them.
- **The owner's switch** (`allowed`), on unless turned off, stops every script at once.
- **A script nobody waits on** goes `KEPT` after a condition last named it (`tidy`), and
  counts as named for as long as one waits.
- **The runner** (`runner`) is wanted while a condition waits for a script and the switch is
  on, and says that it is there by its heartbeat.
"""

from __future__ import annotations

import json
import secrets
import sqlite3
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from .. import utc
from ..store_identity.metadata import database_file
from ..telemetry import liveness
from . import calls, composed, deferral, leases, participation
from .condition_kind import CAME, LEAST_MINUTES, NEVER, NOT_YET, UNREAD, Answer

#: The owner's switch, among the keys of participation.
SWITCH = "agent_scripts"
#: How much of a run's output is kept, in characters: its end; and how much of that stands in a
#: line of a card.
OUTPUT_LIMIT = 4096
_SAID_LIMIT = 200
#: How long one run may take, in seconds: the least, the most and what stands unless told.
TIMEOUT = (1, 120, 60)
#: How long the runner may be silent, with a script to run, before it reads as stopped.
STALE = timedelta(minutes=5)
#: How long a script no condition names stays registered.
KEPT = timedelta(days=30)
#: How old the note that a condition names a script may grow before it is written anew.
_NOTED = timedelta(days=1)
#: How long the machine works, past the end of a wait, for the runner to make a run it owes.
_OWED_SECONDS = 1800.0
#: How late a run may be before the script counts as one that does not run: the runner that died
#: is missed in `STALE`, started again a minute later, and has other scripts to run first.
_IDLE = timedelta(minutes=15)
#: What a script answers by its exit code.
_ANSWERS = {0: CAME, 10: NOT_YET, 20: NEVER}
#: The signs of an id: no vowel and no sign that reads as another.
_ID_SIGNS = "23456789bcdfghjkmnpqrstvwxz"
_ID_LENGTH = 4
#: Characters that take room and show nothing, though Unicode counts them as printable.
_BLANK = frozenset("\u115f\u1160\u2800\u3164\uffa0")


def visible(output: str) -> str:
    """What a script wrote with everything a reader would miss or misread shown by its code:
    what does not print, reorders the line, as a letter written from right to left does, or
    joins the character before it. Line ends and tabs stay."""

    return "".join(
        one
        if one in "\n\t"
        or (
            one.isprintable()
            and one not in _BLANK
            and one != "\u27e8"
            and unicodedata.category(one) not in ("Mn", "Me")
            and unicodedata.bidirectional(one) not in ("R", "AL", "AN")
        )
        else f"\u27e8U+{ord(one):04X}\u27e9"
        for one in output
    )


# -- a run --------------------------------------------------------------------------------


@dataclass(frozen=True)
class Run:
    """How one run went: the exit code, or why there is none (`timeout` or `start`), and
    the end of what it wrote."""

    code: int | None
    failure: str | None = None
    output: str = ""


def answer(run: Run, seconds: int) -> Answer:
    """What a run that might take `seconds` says of the condition."""

    said = " ".join(run.output.split())[-_SAID_LIMIT:]
    note = run.output or None
    if run.failure == "timeout":
        text = f"the script did not end in {seconds} s and was stopped"
        error = composed.check_error("script_timeout", text, seconds=seconds)
        return Answer(UNREAD, note=note, error=error)
    if run.failure is not None:
        return unstarted(said)
    found = _ANSWERS.get(run.code if run.code is not None else -1)
    if found == CAME:
        return Answer(CAME, composed.outcome("script", "the script exited 0", did=None), note)
    if found == NEVER:
        text = "the script answered that it will not come (exit code 20)"
        return Answer(NEVER, composed.outcome("script_never", text), note)
    if found == NOT_YET:
        text = "the script says not yet" + (f": {said}" if said else "")
        return Answer(NOT_YET, note=note, seen=composed.seen("script", text, said=said))
    text = f"the script ended with the exit code {run.code}, which is no answer"
    error = composed.check_error(
        "script_exit", text + (f": {said}" if said else ""), code=run.code, said=said
    )
    return Answer(UNREAD, note=note, error=error)


def unstarted(reason: str) -> Answer:
    said = reason[:_SAID_LIMIT] or "no reason given"
    return Answer(
        UNREAD,
        error=composed.check_error(
            "script_start", f"the script could not be started: {said}", reason=said
        ),
    )


def altered(files: Sequence[str]) -> Answer:
    """That the script is not the one registered any more, which ends the wait on it."""

    named = [visible(one)[-_SAID_LIMIT:] for one in files]
    return Answer(
        NEVER,
        composed.outcome(
            "script_changed",
            f"its script is not the one registered, so it runs no more: {', '.join(named)}"
            " changed; register it again",
            files=named,
        ),
    )


def gone() -> Answer:
    text = "its script is registered no more; register it again"
    return Answer(NEVER, composed.outcome("script_gone", text))


def idle(since: str, off: bool) -> composed.Text:
    """That the wait is over and its script did not run, so nobody looked whether it came."""

    why = ": the owner has turned the scripts of agents off" if off else ""
    text = f"the script has not run since {since}{why}, so nobody knows whether it came"
    return composed.outcome("script_idle", text, since=since, off=off)


# -- the rows -----------------------------------------------------------------------------


@dataclass(frozen=True)
class Registered:
    """A script as it was registered, and when it was last started."""

    check_id: str
    argv: tuple[str, ...]
    cwd: str
    files: Mapping[str, str]
    every_minutes: int
    timeout_seconds: int
    started_at: str | None


def allowed(conn: sqlite3.Connection) -> bool:
    """Whether the owner lets the scripts agents registered run."""

    return participation.load(conn).on(None, SWITCH)


def registered(conn: sqlite3.Connection, check_id: str) -> Registered | None:
    found = conn.execute(
        "SELECT check_id, argv, cwd, files, every_minutes, timeout_seconds, started_at"
        " FROM registered_checks WHERE check_id = ?",
        (check_id,),
    ).fetchone()
    if found is None:
        return None
    return Registered(
        str(found[0]),
        tuple(json.loads(found[1])),
        str(found[2]),
        json.loads(found[3]),
        int(found[4]),
        int(found[5]),
        found[6],
    )


def keep(
    conn: sqlite3.Connection,
    argv: Sequence[str],
    cwd: str,
    files: Mapping[str, str],
    every_minutes: int,
    timeout_seconds: int,
) -> str:
    """Register the command, which has just been run, in the write in progress; its id. The
    same command with the same files keeps the id it has."""

    now = utc.seconds(leases.utc_now())
    text = (
        json.dumps(list(argv), ensure_ascii=False),
        cwd,
        json.dumps(dict(sorted(files.items())), ensure_ascii=False),
        every_minutes,
        timeout_seconds,
    )
    found = conn.execute(
        "SELECT check_id FROM registered_checks WHERE argv = ? AND cwd = ? AND files = ?"
        " AND every_minutes = ? AND timeout_seconds = ?",
        text,
    ).fetchone()
    if found is not None:
        conn.execute(
            "UPDATE registered_checks SET used_at = ?, started_at = ? WHERE check_id = ?",
            (now, now, found[0]),
        )
        return str(found[0])
    check_id = _new_id(conn)
    conn.execute(
        "INSERT INTO registered_checks(argv, cwd, files, every_minutes, timeout_seconds,"
        " check_id, call_id, registered_at, used_at, started_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (*text, check_id, calls.call_id(conn, None), now, now, now),
    )
    return check_id


def _new_id(conn: sqlite3.Connection) -> str:
    while True:
        made = "".join(secrets.choice(_ID_SIGNS) for _ in range(_ID_LENGTH))
        if registered(conn, made) is None:
            return made


def begin(conn: sqlite3.Connection, script: Registered) -> bool:
    """Note that the script starts, in the write in progress; False when it did so less than
    `LEAST_MINUTES` ago, however many conditions wait on it."""

    now = leases.utc_now()
    if script.started_at is not None:
        since = now - utc.parse(script.started_at)
        if timedelta(0) <= since < timedelta(minutes=LEAST_MINUTES):
            return False
    conn.execute(
        "UPDATE registered_checks SET started_at = ? WHERE check_id = ?",
        (utc.seconds(now), script.check_id),
    )
    return True


#: The ids of the scripts the conditions on both carriers wait on. One an earlier build left
#: names no id.
_NAMED = (
    "SELECT json_extract(params, '$.check') FROM work_item_watches"
    " WHERE state = 'waiting' AND condition = 'script'"
    " UNION SELECT json_extract(params, '$.check') FROM work_item_deferrals"
    " WHERE condition = 'script'"
)


def named(conn: sqlite3.Connection, check_id: str) -> bool:
    """Whether a condition still waits on the script."""

    return any(row[0] == check_id for row in conn.execute(_NAMED))


def _untidy(conn: sqlite3.Connection) -> tuple[list[str], list[str]]:
    """The scripts to note as named by a condition, and those to forget."""

    now = leases.utc_now()
    waited = {row[0] for row in conn.execute(_NAMED)}
    noted, forgotten = [], []
    for check_id, used in conn.execute("SELECT check_id, used_at FROM registered_checks"):
        idle = now - utc.parse(str(used))
        if check_id in waited:
            if idle >= _NOTED:
                noted.append(str(check_id))
        elif idle >= KEPT:
            forgotten.append(str(check_id))
    return noted, forgotten


def untidy(conn: sqlite3.Connection) -> bool:
    return any(_untidy(conn))


def tidy(conn: sqlite3.Connection, limit: int) -> int:
    """Forget the scripts no condition named for `KEPT`, and note those one names."""

    noted, forgotten = (some[:limit] for some in _untidy(conn))
    now = utc.seconds(leases.utc_now())
    conn.executemany(
        "UPDATE registered_checks SET used_at = ? WHERE check_id = ?",
        [(now, check_id) for check_id in noted],
    )
    conn.executemany(
        "DELETE FROM registered_checks WHERE check_id = ?", [(one,) for one in forgotten]
    )
    return len(noted) + len(forgotten)


# -- the process that runs them ------------------------------------------------------------


def passed(conn: sqlite3.Connection, process_id: int, started_at: str) -> None:
    """The runner's heartbeat: one row, written over."""

    conn.execute(
        "INSERT INTO watch_runner(id, process_id, started_at, passed_at) VALUES(1,?,?,?)"
        " ON CONFLICT(id) DO UPDATE SET process_id = excluded.process_id,"
        " started_at = excluded.started_at, passed_at = excluded.passed_at",
        (process_id, started_at, deferral.stamp(leases.utc_now())),
    )


def left(conn: sqlite3.Connection, process_id: int) -> None:
    """The runner ends: its heartbeat goes, so the next one is not waited for."""

    conn.execute("DELETE FROM watch_runner WHERE process_id = ?", (process_id,))


@dataclass(frozen=True)
class Runner:
    """When the runner last passed, how many conditions wait for a script, whether the owner
    lets scripts run, and, when they are to run, whether nobody runs them: `absent`, no
    heartbeat of late; `stopped`, for longer than a start takes."""

    passed_at: str | None
    scripts: int
    on: bool
    absent: bool
    stopped: bool

    @property
    def wanted(self) -> bool:
        return self.on and self.scripts > 0


#: The conditions on both carriers that wait for a run: one an earlier build left has none
#: to come, and so no time for it, and one that came is the sweep's to carry out.
_WAITING = (
    "SELECT COUNT(*), MIN(since) FROM (SELECT since, seen, next_check_at FROM work_item_watches"
    " WHERE state = 'waiting' AND condition = 'script'"
    " UNION ALL SELECT condition_since, seen, next_check_at FROM work_item_deferrals"
    " WHERE condition = 'script')"
    " WHERE next_check_at IS NOT NULL AND json_type(seen, '$.came') IS NULL"
)


def runner(conn: sqlite3.Connection) -> Runner:
    scripts, since = conn.execute(_WAITING).fetchone()
    found = conn.execute("SELECT passed_at FROM watch_runner").fetchone()
    passed_at = None if found is None else str(found[0])
    on = allowed(conn)
    wanted = on and bool(scripts)
    overdue = leases.utc_now() - STALE
    absent = wanted and (passed_at is None or utc.parse(passed_at) < overdue)
    stopped = absent and utc.parse(max(str(since or ""), passed_at or "")) < overdue
    return Runner(passed_at, int(scripts), on, absent, stopped)


def unrun_since(
    conn: sqlite3.Connection, params: Mapping[str, object], due_at: str | None, now: datetime
) -> str | None:
    """When the script a wait names was last started, where the run due at `due_at` is overdue
    by more than the runner takes; None where it is not, or the script is registered no more.
    Time the machine was off does not count while it is known."""

    if due_at is None:
        return None
    late = now - _IDLE
    if utc.parse(due_at) >= late:
        return None
    worked = liveness.observed_since(database_file(conn), now.timestamp(), _IDLE.total_seconds())
    if worked is not None and worked < utc.parse(due_at).timestamp():
        return None
    script = registered(conn, str(params.get("check")))
    return None if script is None else script.started_at


def owed(conn: sqlite3.Connection, ended_at: str, now: datetime) -> bool:
    """Whether a run due before a wait ended at `ended_at` is still to come: the machine was
    off, and has not worked long enough since for the runner to make it."""

    if not allowed(conn):
        return False
    worked = liveness.observed_since(database_file(conn), now.timestamp(), _OWED_SECONDS)
    return worked is not None and worked < utc.parse(ended_at).timestamp()
