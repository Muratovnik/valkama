"""Deliver an addressed wake to a verified, idle Codex thread."""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Callable, Mapping
from contextlib import closing, suppress
from dataclasses import dataclass, replace
from functools import partial

from . import codex_notice, handover, notify

MESSAGE = "Уведомление Valkama. Есть новые события для этого чата. Прочитайте их через Valkama."
WATCH_SECONDS = 24 * 60 * 60
#: How long it waits instead while a condition the session set a watch on is still to come: past
#: the longest a watch lasts (`planning.watches.MOST_DAYS`), so the watch ends first.
CONDITION_SECONDS = 31 * WATCH_SECONDS
CATCH_UP_SECONDS = 60.0
QUEUE_SECONDS = 10
HEADER_BYTES = 1024 * 1024
EXECUTABLE_FILE = "codex-wake-executable"
_EVENTS = {
    "user-prompt-submit": "UserPromptSubmit",
    "post-tool-use": "PostToolUse",
    "stop": "Stop",
    "session-end": "SessionEnd",
}


def _uuid(value: object) -> str | None:
    from uuid import UUID

    if not isinstance(value, str) or len(value) != 36:
        return None
    try:
        return value if str(UUID(value)) == value else None
    except ValueError:
        return None


def _is_root(session: str, payload: dict) -> bool:
    """Compare the lifecycle id to the id and origin of the client's rollout."""

    from pathlib import Path

    from .normalize import normalize_path

    path = payload.get("transcript_path")
    if not isinstance(path, str) or len(path) > 4096:
        return False
    transcript = Path(normalize_path(path))
    if not (
        transcript.is_absolute()
        and transcript.name.startswith("rollout-")
        and transcript.name.endswith(f"-{session}.jsonl")
    ):
        return False
    # Keep the read local, under the same Codex home the queue command will use.
    # A nested working directory, PATH entry or inherited CODEX_HOME cannot redirect it.
    try:
        sessions = (Path.home() / ".codex" / "sessions").resolve(strict=True)
        resolved = transcript.resolve(strict=True)
        if not resolved.is_relative_to(sessions) or not resolved.is_file():
            return False
        with resolved.open("rb") as handle:
            row = notify.parse(handle.readline(HEADER_BYTES))
    except OSError, RuntimeError, ValueError:
        return False
    meta = row.get("payload") if row and row.get("type") == "session_meta" else None
    return (
        isinstance(meta, dict)
        and meta.get("id") == meta.get("session_id") == session
        and meta.get("thread_source") == "user"
        and meta.get("parent_thread_id") is None
        and meta.get("source") in ("vscode", "cli")
    )


def _executable(environ: Mapping[str, str]) -> str | None:
    configured = environ.get("VALKAMA_CODEX_WAKE_EXECUTABLE")
    if configured is None:
        from ..ops import configuration

        # An older process can share config.json during a launcher update. Only this
        # hook reads this optional one-line file, so an older reader can stay running.
        path = os.path.join(os.path.dirname(configuration.config_path()), EXECUTABLE_FILE)
        try:
            with open(path, "rb") as handle:
                configured = handle.read(4097).decode("utf-8-sig").strip()
        except OSError, UnicodeError:
            return None
    if (
        not configured
        or len(configured) > 4096
        or any(character in configured for character in ("\r", "\n", "\0"))
        or not os.path.isabs(configured)
        or (os.name == "nt" and not configured.lower().endswith(".exe"))
        or not os.path.isfile(configured)
    ):
        return None
    return configured


def enabled() -> bool:
    """Whether the owner enabled Codex wakes, as this process reads it."""

    return _executable(os.environ) is not None


def waits(store: str, session: str) -> bool:
    """Whether the hooks armed a wait in this chat, or one stands: neither in a chat that is no
    interactive root one, or whose hooks do not run."""

    from . import marks

    base = os.path.join(marks.directory(store), session)
    return any(os.path.exists(_marker(base, suffix)) for suffix in ("turn", "idle"))


def _marker(base: str, suffix: str) -> str:
    return base + ".codex-" + suffix


def _matches(path: str, turn: str) -> bool:
    try:
        with open(path, "rb") as handle:
            return handle.readline(37).rstrip(b"\n") == turn.encode("ascii")
    except OSError:
        return False


def _session(payload: dict, event: str, source: Mapping[str, str]) -> str | None:
    session = _uuid(payload.get("session_id"))
    if (
        session is None
        or payload.get("hook_event_name") != _EVENTS[event]
        or payload.get("agent_id") is not None
        or source.get("CODEX_THREAD_ID") not in (None, "", session)
        or source.get("CODEX_SESSION_ID") not in (None, "", session)
    ):
        return None
    return session


def is_wake(prompt: object) -> bool:
    return isinstance(prompt, str) and (
        prompt == MESSAGE
        or prompt.lstrip().startswith(codex_notice.PREFIX)
        or codex_notice.is_prompt(prompt)
    )


@dataclass(frozen=True)
class _Receipt:
    turn: str
    result: str = ""
    message: str = ""
    received_turn: str = ""

    @property
    def address(self) -> codex_notice.Notice | None:
        return codex_notice.parse(self.message)

    def write(self, path: str) -> None:
        from .. import atomic_files

        data = f"{self.turn}\n{self.result}\n{self.message}\n{self.received_turn}\n"
        atomic_files.write(path, data.encode("ascii"))


def _receipt(path: str) -> _Receipt | None:
    try:
        with open(path, "rb") as handle:
            data = handle.read(512)
        if len(data) == 512:
            return None
        lines = data.decode("ascii").splitlines()
    except OSError, UnicodeError:
        return None
    if not 1 <= len(lines) <= 4 or _uuid(lines[0]) is None:
        return None
    # Older watchers moved idle to spent and then added only the queue result.
    return _Receipt(*lines)


def _pending(receipt: _Receipt | None, turn: str, prompt: str) -> bool:
    if receipt is None or receipt.turn == turn or receipt.received_turn:
        return False
    queued = receipt.message
    if not queued:
        return prompt == MESSAGE
    address = receipt.address
    return address is not None and prompt in (queued, address.prompt("en"), address.prompt("ru"))


def pending_wake(payload: dict) -> _Receipt | None:
    source = os.environ
    session = _session(payload, "user-prompt-submit", source)
    turn = _uuid(payload.get("turn_id"))
    prompt = payload.get("prompt")
    if (
        session is None
        or turn is None
        or not isinstance(prompt, str)
        or not _is_root(session, payload)
    ):
        return None
    store, enabled = notify.settings(source)
    state = notify.state_directory(store, create=False) if store and enabled else None
    if state is None:
        return None
    receipt = _receipt(_marker(os.path.join(state, session), "spent"))
    return receipt if _pending(receipt, turn, prompt) else None


def obsolete_question(wake: _Receipt) -> str | None:
    """A reason to block a matched queue prompt after its question stopped waiting."""

    address = wake.address
    if (
        address is None
        or address.question_id is None
        or wake.result not in {"sending", "accepted", "queued-resume-failed", "timeout"}
    ):
        return None
    store, enabled = notify.settings()
    conn = notify.connect(store) if store and enabled else None
    if conn is None:
        return None
    with closing(conn):
        if notify.question_pending(conn, address.question_id):
            return None
        if notify.shown_language(conn) == "ru":
            return "Вопрос Valkama уже закрыт."
        return "The Valkama question is already closed."


def discard_wake(payload: dict, wake: _Receipt) -> None:
    lifecycle("user-prompt-submit", payload, discarded=wake)


def lifecycle(
    event: str,
    payload: dict,
    environ: Mapping[str, str] | None = None,
    *,
    received: bool = False,
    discarded: _Receipt | None = None,
) -> None:
    """Arm at a prompt, start waiting at Stop or after a discarded wake, and cancel at SessionEnd."""

    source = os.environ if environ is None else environ
    session = _session(payload, event, source)
    if session is None:
        return
    store, enabled = notify.settings(source)
    if store is None:
        return
    ready = enabled and event != "session-end" and bool(_executable(source))
    state = notify.state_directory(store, create=ready)
    if state is None and ready:
        state = notify.store_to_come(source, store)
    if state is None:
        return
    base = os.path.join(state, session)
    if event == "session-end":
        _transition(base, None, event)
        return
    if not ready:
        return
    turn = _uuid(payload.get("turn_id"))
    if turn is None or not _is_root(session, payload):
        return
    message = ""
    if event == "user-prompt-submit":
        prompt = payload.get("prompt")
        if not isinstance(prompt, str) or not prompt:
            return
        if is_wake(prompt):
            if discarded is not None:
                event = "wake-discarded"
                message = discarded.message
            elif received:
                event = "wake-delivered"
                message = prompt
            else:
                return
    elif payload.get("stop_hook_active") is not False:
        return
    if _transition(base, turn, event, message=message):
        from .. import processes

        launcher = handover.launcher_directory(source)
        entry = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "valkama.py"))
        processes.start_detached(
            [sys.executable, "-I", entry, "hook", "codex", "watch", session, turn],
            cwd=state,
            # Its own command line names no launcher, and it may need the next release.
            env={**source, **({handover.LAUNCHER_ENVIRONMENT: launcher} if launcher else {})},
        )


def delivered(
    event: str,
    payload: dict,
    shown: list[tuple[str, str, dict]],
    wake: _Receipt | None = None,
) -> None:
    """Record the exact news written by a hook, even when a normal prompt won the race."""

    source = os.environ
    session = _session(payload, event, source)
    turn = _uuid(payload.get("turn_id"))
    if session is None or turn is None or not shown:
        return
    prompt = payload.get("prompt")
    if event == "user-prompt-submit" and isinstance(prompt, str) and is_wake(prompt):
        address = wake.address if wake else None
        if wake and (
            prompt == MESSAGE or (address and codex_notice.was_shown(session, address, shown))
        ):
            lifecycle(event, payload, received=True)
        return
    store, enabled = notify.settings(source)
    state = notify.state_directory(store, create=False) if store and enabled else None
    if state is None:
        return
    base = os.path.join(state, session)
    receipt = _receipt(_marker(base, "spent"))
    if receipt is None or receipt.received_turn or not receipt.message:
        return
    address = receipt.address
    if address and codex_notice.was_shown(session, address, shown) and _is_root(session, payload):
        _transition(base, turn, "hook-delivered", message=address.message)


def _transition(
    base: str, turn: str | None, event: str, result: str = "", *, message: str = ""
) -> bool:
    """Only one hook or worker may change the turn's state at once."""

    from .. import atomic_files

    armed, idle, spent = (_marker(base, suffix) for suffix in ("turn", "idle", "spent"))
    lock = notify.watch_lock(_marker(base, "watch"))
    if lock is None:
        return False
    try:
        receipt = _receipt(spent)
        if event == "session-end":
            # A queued or uncertain attempt can outlive the client. Keep its
            # address so a later normal hook can still account for it.
            for path in (armed, idle):
                with suppress(FileNotFoundError):
                    os.remove(path)
            if receipt and receipt.result == "registered":
                replace(receipt, result="cancelled").write(spent)
        elif turn is not None:
            if event == "hook-delivered":
                if receipt and receipt.message == message and not receipt.received_turn:
                    replace(receipt, received_turn=turn).write(spent)
            elif receipt is not None and receipt.turn == turn:
                if event == "result":
                    replace(receipt, result=result).write(spent)
                elif event == "dispatch" and receipt.result == "registered":
                    if receipt.received_turn or os.path.exists(armed):
                        replace(receipt, result="cancelled").write(spent)
                    else:
                        replace(receipt, result="sending").write(spent)
                        return True
            elif event == "user-prompt-submit" and not _matches(idle, turn):
                with suppress(FileNotFoundError):
                    os.remove(idle)
                atomic_files.write(armed, turn.encode("ascii"), durable=False)
            elif event in ("wake-delivered", "wake-discarded"):
                if receipt is not None and _pending(receipt, turn, message):
                    replace(receipt, received_turn=turn).write(spent)
                    if not os.path.exists(armed) and not os.path.exists(idle):
                        if event == "wake-discarded":
                            # A blocked prompt can finish without a Stop hook.
                            atomic_files.write(idle, turn.encode("ascii"), durable=False)
                            return True
                        atomic_files.write(armed, turn.encode("ascii"), durable=False)
            elif event == "stop" and _matches(armed, turn):
                os.replace(armed, idle)
                os.utime(idle, None)
                return True
            elif event == "send" and _matches(idle, turn):
                if (
                    receipt
                    and receipt.message
                    and (not receipt.received_turn or receipt.message == message)
                ):
                    return False
                _Receipt(turn, "registered", message).write(spent)
                os.remove(idle)
                return True
        return False
    finally:
        lock.close()


def watch(session: str, turn: str, environ: Mapping[str, str] | None = None) -> None:
    """Wake from a committed change or catch up on eligible unread events.

    A store another release brought to its schema is left to that release's watcher, started
    in this one's place; until the launcher pins it, this one waits.
    """

    import _sqlite3

    if _uuid(session) is None or _uuid(turn) is None:
        return
    source = os.environ if environ is None else environ
    store, enabled = notify.settings(source)
    if not store or not enabled:
        return
    # Reading an existing idle marker bounds retries if SQLite is temporarily busy.
    # No mark is consumed or written until the loop opens a compatible store.
    from . import marks

    state = marks.directory(store)
    base = os.path.join(state, session)
    idle = _marker(base, "idle")
    try:
        idle_since = os.path.getmtime(idle)
    except OSError:
        return
    age = max(0.0, time.time() - idle_since)
    began = time.monotonic() - age
    # Whether the last read found nothing to tell and no condition still to come: only then
    # does a day end the wait, one that began in an earlier release included.
    over = False
    conn = None
    version = None
    refresh_at = 0.0
    try:
        while _matches(idle, turn):
            now = time.monotonic()
            if now - began >= (WATCH_SECONDS if over else CONDITION_SECONDS):
                return
            store_now, enabled = notify.settings(source)
            executable = _executable(source) if enabled and store_now == store else None
            if executable is None:
                return
            fresh = conn is None or now >= refresh_at
            if fresh:
                if conn is not None:
                    conn.close()
                try:
                    conn = notify.connect(store, stop_on_schema=True)
                except notify.OtherSchemaError:
                    conn = None
                    launcher = handover.launcher_directory(source)
                    pin = handover.newer(launcher) if launcher else None
                    if launcher and pin is None:
                        time.sleep(notify.SLOW_POLL_SECONDS)
                        continue
                    if launcher and pin is not None:
                        handover.start_codex(launcher, pin, session, turn, source, state)
                    return
                version = None
                refresh_at = now + CATCH_UP_SECONDS
            if conn is not None:
                try:
                    # The HTTP watcher uses the same signal. Its process-local
                    # subscribers cannot reach a detached client hook; the store
                    # version sees commits from either surface, never their payloads.
                    current = conn.execute("PRAGMA data_version").fetchone()[0]
                    if current != version:
                        if not fresh:
                            # Reopen at the configured path before reading changed news.
                            # The old handle can outlive an in-place migration or replacement.
                            conn.close()
                            conn = None
                            continue
                        version = current
                        news = notify.collect(
                            conn,
                            state,
                            session,
                            None,
                            take=False,
                            agents=False,
                            wake=True,
                            remember_quiet=False,
                        )
                        notify.note_limited(store, "codex", session, news)
                        address = codex_notice.select(session, news) if news else None
                        over = address is None and not notify.session_waits(conn, session)
                        if address and (
                            conn.execute("PRAGMA data_version").fetchone()[0] != version
                            or (
                                address.question_id is not None
                                and not notify.question_pending(conn, address.question_id)
                            )
                        ):
                            # A commit or a deadline can invalidate the notice before its send.
                            version = None
                            continue
                        if address and _transition(base, turn, "send", message=address.message):
                            if _transition(base, turn, "dispatch"):
                                # Desktop offers no verified connection to its owning App Server.
                                prompt = address.prompt(notify.shown_language(conn))
                                result = _route(
                                    None,
                                    partial(_queue, executable, session, state, source, prompt),
                                )
                                _transition(base, turn, "result", result)
                                from . import receipts

                                sent = codex_notice.matching_entry(
                                    session,
                                    address,
                                    (
                                        (ref, title, event)
                                        for ref, title, batch in news
                                        for event in batch
                                    ),
                                )
                                if sent is not None:
                                    stage = {
                                        "accepted": "queued",
                                        "queued-resume-failed": "queued",
                                        "timeout": "queue_uncertain",
                                    }.get(result, "queue_failed")
                                    receipts.record(
                                        store,
                                        "codex",
                                        session,
                                        None,
                                        [(address.reference, "", sent)],
                                        stage,
                                    )
                            return
                except _sqlite3.Error:
                    if conn is not None:
                        conn.close()
                        conn = None
            slow = time.time() - idle_since > notify.SLOW_AFTER_SECONDS
            time.sleep(notify.SLOW_POLL_SECONDS if slow else notify.POLL_SECONDS)
    finally:
        if conn is not None:
            conn.close()


def _route(native: Callable[[], str] | None, queue: Callable[[], str]) -> str:
    """Allow a queue attempt only on a definite refusal before native acceptance."""

    if native is not None:
        result = native()
        if result not in ("unavailable", "rejected"):
            return f"native-{result}"
    return queue()


def _queue(
    executable: str, session: str, cwd: str, environ: Mapping[str, str], message: str = MESSAGE
) -> str:
    import subprocess

    # The explicit executable, default Codex home and argument positions are the same
    # for every wake. The command needs the user's profile and platform directories.
    profile = (
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "SYSTEMROOT",
        "WINDIR",
        "TEMP",
        "TMP",
    )
    from .. import processes

    environment = {name: environ[name] for name in profile if name in environ}
    try:
        result = subprocess.run(
            [executable, "queue", "--thread", session, "--message", message],
            cwd=cwd,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            shell=False,
            timeout=QUEUE_SECONDS,
            check=False,
            creationflags=processes.NO_WINDOW,
        )
    except subprocess.TimeoutExpired:
        return "timeout"
    except OSError:
        return "unavailable"
    if result.returncode:
        return f"exit-{result.returncode}"
    if b"message was queued, but could not resume thread" in result.stderr:
        return "queued-resume-failed"
    return "accepted"
