"""Queue an addressed wake for a verified, idle Codex thread."""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Mapping
from contextlib import suppress
from dataclasses import dataclass, replace

from . import codex_notice, notify

MESSAGE = "Уведомление Valkama. Есть новые события для этого чата. Прочитайте их через Valkama."
WATCH_SECONDS = 24 * 60 * 60
QUEUE_SECONDS = 10
HEADER_BYTES = 1024 * 1024
EXECUTABLE_FILE = "codex-wake-executable"
_EVENTS = {
    "user-prompt-submit": "UserPromptSubmit",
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
    except (OSError, RuntimeError, ValueError):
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
        except (OSError, UnicodeError):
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
        prompt == MESSAGE or prompt.lstrip().startswith(codex_notice.PREFIX)
    )


@dataclass(frozen=True)
class _Receipt:
    turn: str
    result: str = ""
    message: str = ""
    received_turn: str = ""

    def write(self, path: str) -> None:
        from .. import atomic_files

        data = f"{self.turn}\n{self.result}\n{self.message}\n{self.received_turn}\n"
        atomic_files.write(path, data.encode("ascii"), durable=False)


def _receipt(path: str) -> _Receipt | None:
    try:
        with open(path, "rb") as handle:
            data = handle.read(512)
        if len(data) == 512:
            return None
        lines = data.decode("ascii").splitlines()
    except (OSError, UnicodeError):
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
    return queued == prompt and codex_notice.parse(prompt) is not None


def accepts(payload: dict) -> bool:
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
        return False
    store, enabled = notify.settings(source)
    state = notify.state_directory(store, create=False) if store and enabled else None
    return state is not None and _pending(
        _receipt(_marker(os.path.join(state, session), "spent")), turn, prompt
    )


def lifecycle(
    event: str,
    payload: dict,
    environ: Mapping[str, str] | None = None,
    *,
    received: bool = False,
) -> None:
    """Arm at a person's prompt, claim that turn at Stop, and cancel at SessionEnd."""

    source = os.environ if environ is None else environ
    session = _session(payload, event, source)
    if session is None:
        return
    store, enabled = notify.settings(source)
    if store is None:
        return
    ready = enabled and event != "session-end" and bool(_executable(source))
    state = notify.state_directory(store, create=ready)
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
            if not received:
                return
            event = "wake-delivered"
            message = prompt
    elif payload.get("stop_hook_active") is not False:
        return
    if _transition(base, turn, event, message=message):
        from .. import processes

        entry = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "valkama.py"))
        processes.start_detached(
            [sys.executable, "-I", entry, "hook", "codex", "watch", session, turn],
            cwd=state,
            env=source,
        )


def delivered(payload: dict, shown: list[tuple[str, str, dict]]) -> None:
    prompt = payload.get("prompt")
    session = _uuid(payload.get("session_id"))
    if session is None or not isinstance(prompt, str) or not shown:
        return
    address = codex_notice.parse(prompt)
    if prompt == MESSAGE or (
        address is not None and codex_notice.was_shown(session, address, shown)
    ):
        lifecycle("user-prompt-submit", payload, received=True)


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
        if event == "session-end":
            for path in (armed, idle, spent):
                with suppress(FileNotFoundError):
                    os.remove(path)
        elif turn is not None:
            if _matches(spent, turn):
                receipt = _receipt(spent)
                if event == "result" and receipt is not None:
                    replace(receipt, result=result).write(spent)
            elif event == "user-prompt-submit" and not _matches(idle, turn):
                with suppress(FileNotFoundError):
                    os.remove(idle)
                atomic_files.write(armed, turn.encode("ascii"), durable=False)
            elif event == "wake-delivered":
                receipt = _receipt(spent)
                if (
                    receipt is not None
                    and _pending(receipt, turn, message)
                    and not os.path.exists(armed)
                    and not os.path.exists(idle)
                ):
                    replace(receipt, received_turn=turn).write(spent)
                    atomic_files.write(armed, turn.encode("ascii"), durable=False)
            elif event == "stop" and _matches(armed, turn):
                os.replace(armed, idle)
                os.utime(idle, None)
                return True
            elif event == "queue" and _matches(idle, turn):
                _Receipt(turn, message=message).write(spent)
                os.remove(idle)
                return True
        return False
    finally:
        lock.close()


def watch(session: str, turn: str, environ: Mapping[str, str] | None = None) -> None:
    """Observe the ordinary wake filters once per idle period, without moving marks."""

    if _uuid(session) is None or _uuid(turn) is None:
        return
    source = os.environ if environ is None else environ
    store, enabled = notify.settings(source)
    state = notify.state_directory(store, create=False) if store and enabled else None
    if store is None or state is None:
        return
    base = os.path.join(state, session)
    idle = _marker(base, "idle")
    try:
        idle_since = os.path.getmtime(idle)
    except OSError:
        return
    remaining = WATCH_SECONDS - (time.time() - idle_since)
    deadline = time.monotonic() + min(remaining, WATCH_SECONDS)
    while time.monotonic() < deadline and _matches(idle, turn):
        store_now, enabled = notify.settings(source)
        executable = _executable(source) if enabled and store_now == store else None
        if executable is None:
            return
        conn = notify.connect(store)
        if conn is not None:
            try:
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
            finally:
                conn.close()
            address = codex_notice.select(session, news) if news else None
            if address is not None and _transition(base, turn, "queue", message=address.message):
                result = _queue(executable, session, state, source, address.message)
                _transition(base, turn, "result", result)
                return
        slow = time.time() - idle_since > notify.SLOW_AFTER_SECONDS
        time.sleep(notify.SLOW_POLL_SECONDS if slow else notify.POLL_SECONDS)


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
    environment = {name: environ[name] for name in profile if name in environ}
    try:
        result = subprocess.run(
            [executable, "queue", "--thread", session, "--resume", "--message", message],
            cwd=cwd,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            shell=False,
            timeout=QUEUE_SECONDS,
            check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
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
