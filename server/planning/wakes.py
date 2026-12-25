"""Whether a session that waits for a condition will be woken, until when, or why not.

A watch lasts up to 30 days, and what wakes its session does not have to: Claude Code ends the
waiting hook at the `timeout` it is registered with, a Codex session is woken only where the
owner enabled it, and a client may have no hook, print one turn and exit, or be closed. Nobody
saw any of that until the outcome came to nobody, so the answer to a watch and the item's card
say it. It is read from what the hooks leave beside the store (`hooks.wake_state`, the Codex
markers), never written here, and says what holds now: a client closed later wakes nobody.
"""

from __future__ import annotations

import os
import sqlite3
from datetime import UTC, datetime, timedelta

from .. import store_lock, utc
from ..hooks import marks, notify, wake_state
from ..store_identity import metadata as store_metadata
from . import leases

#: Why nobody is woken, by the key a record carries, as an agent reads it.
REASONS = {
    "notices_off": "Valkama's notices are switched off on this machine",
    "codex_off": "the owner has not enabled Codex wakes",
    "no_hooks": "Valkama's hooks do not run in this session",
    "one_turn": "this client prints one turn and exits",
    "client_closed": "the session's client was closed",
    "stopped": "the process that waited to wake the session has ended",
}


def of(
    conn: sqlite3.Connection, session_id: str, since: str, expires_at: str, *, setting: bool = False
) -> dict[str, object]:
    """`{will: true, until}` or `{will: false, reason}` for a watch the session set at `since`.

    `until` is past the watch's own end where the session can be woken all that time.
    `setting` is the call that sets it: the session is in a turn, whose end starts the wait.
    """

    store = store_metadata.database_file(conn)
    if not store:
        return _no("no_hooks")
    if not notify.settings()[1]:
        return _no("notices_off")
    row = conn.execute("SELECT client, status FROM sessions WHERE id = ?", (session_id,)).fetchone()
    client = None if row is None else str(row["client"])
    if client == "codex":
        return _of_codex(store, session_id, expires_at)
    if client not in (None, "claude"):
        return _no("no_hooks")
    if not setting and row is not None and row["status"] == "ended":
        return _no("client_closed")
    return _of_claude(store, session_id, since, setting=setting)


def put_off(*, can_defer: bool) -> str:
    """The way to have work come back by itself, for a watch that will not bring it back."""

    way = "with the same condition in when" if can_defer else "until a day or an item's close"
    return f"To have the work come back by itself, put it off instead: defer, {way}"


def told(
    conn: sqlite3.Connection, watch: dict, *, agent_id: str | None, instead: str | None
) -> dict[str, object]:
    """What the answer to a watch being set says of the wake, with its words for the agent, and
    `instead` where the watch may wake nobody."""

    session = str(watch["by"]["session_id"])
    expires = str(watch["expires_at"])
    wake = of(conn, session, str(watch["since"]), expires, setting=True)
    whom = "the main conversation of your session, not you," if agent_id else "this session"
    if wake["will"]:
        said = f"wakes {whom} while its client stays open, until {wake['until']}"
        short = expires > str(wake["until"])
        if short:
            said += f"; the watch itself lasts until {expires}, and after that hour wakes nobody"
    else:
        said = f"wakes nobody: {REASONS[str(wake['reason'])]}"
        short = True
        if agent_id:
            said += ". It would wake the main conversation of your session, not you"
    if short:
        said += ". The outcome stays on the item" + (f". {instead}" if instead else "")
    return {**wake, "text": said}


def _no(reason: str) -> dict[str, object]:
    return {"will": False, "reason": reason}


def _until(moment: float) -> dict[str, object]:
    return {"will": True, "until": utc.seconds(datetime.fromtimestamp(moment, UTC))}


def _of_codex(store: str, session_id: str, expires_at: str) -> dict[str, object]:
    """A Codex watcher waits as long as the watch does (`codex_wake.CONDITION_SECONDS`)."""

    if wake_state.codex_executable(os.environ) is None:
        return _no("codex_off")
    if not wake_state.codex_waits(marks.directory(store), session_id):
        return _no("no_hooks")
    return _until(_seconds(expires_at) + timedelta(hours=1).total_seconds())


def _of_claude(store: str, session_id: str, since: str, *, setting: bool) -> dict[str, object]:
    state = marks.directory(store)
    key = marks.recipient_key(session_id, None)
    base = os.path.join(state, key)
    now = leases.utc_now().timestamp()
    found = wake_state.read(state, key)
    if found is None:
        if os.path.exists(base + ".end"):
            return _no("client_closed")
        if not os.path.exists(base + ".watch"):
            return _no("no_hooks")
        if not setting and _free(base + ".watch"):
            return _no("stopped")
        # The watcher of a release that kept no such file: the day it was registered with.
        found = (now if setting else _seconds(since), wake_state.DAY, wake_state.LEFT)
    at, limit, mode = found
    if mode == wake_state.ONE_TURN:
        return _no("one_turn")
    # A watcher younger than this is kept at a turn's end, so that much of its time may be over.
    spent = min(wake_state.RENEW_SECONDS, limit / 2)
    if setting:
        return _until(now + limit - spent)
    if mode == wake_state.WAITS:
        if _free(base + ".watch"):
            return _no("stopped")
        until = at + limit
    else:
        # It woke the session, or left it with nothing to wait for: the turn that followed, or
        # the one that set the watch, starts another at its end.
        until = max(at, _seconds(since)) + limit - spent
    return _until(until) if until > now else _no("stopped")


def _seconds(moment: str) -> float:
    found = leases.moment(moment)
    return 0.0 if found is None else found.timestamp()


def _free(path: str) -> bool:
    """Whether no watcher holds its lock. It is taken for a moment, which a watcher that
    starts then waits out (`notify.WATCH_LOCK_ATTEMPTS`)."""

    try:
        with open(path, "r+b") as handle:
            return store_lock.try_lock(handle)
    except OSError:
        return True
