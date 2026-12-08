"""Queue a fixed wake for a verified, idle Codex thread, leaving news for its hook."""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Mapping
from contextlib import suppress

from . import notify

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


def lifecycle(
    event: str,
    payload: dict,
    environ: Mapping[str, str] | None = None,
    *,
    received: bool = False,
) -> None:
    """Arm at a person's prompt, claim that turn at Stop, and cancel at SessionEnd."""

    source = os.environ if environ is None else environ
    session = _uuid(payload.get("session_id"))
    if (
        session is None
        or payload.get("hook_event_name") != _EVENTS[event]
        or payload.get("agent_id") is not None
        or source.get("CODEX_THREAD_ID") not in (None, "", session)
        or source.get("CODEX_SESSION_ID") not in (None, "", session)
    ):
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
    if event == "user-prompt-submit":
        prompt = payload.get("prompt")
        if not isinstance(prompt, str) or not prompt:
            return
        if prompt.strip() == MESSAGE:
            if not received:
                return
            event = "wake-delivered"
    elif payload.get("stop_hook_active") is not False:
        return
    if _transition(base, turn, event):
        from .. import processes

        entry = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "valkama.py"))
        processes.start_detached(
            [sys.executable, "-I", entry, "hook", "codex", "watch", session, turn],
            cwd=state,
            env=source,
        )


def delivered(payload: dict) -> None:
    """The normal notice from a queued prompt can arm the next wait."""

    prompt = payload.get("prompt")
    if isinstance(prompt, str) and prompt.strip() == MESSAGE:
        lifecycle("user-prompt-submit", payload, received=True)


def _transition(base: str, turn: str | None, event: str, result: str = "") -> bool:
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
                if event == "result":
                    atomic_files.write(spent, f"{turn}\n{result}\n".encode("ascii"), durable=False)
            elif event == "user-prompt-submit" and not _matches(idle, turn):
                with suppress(FileNotFoundError):
                    os.remove(idle)
                atomic_files.write(armed, turn.encode("ascii"), durable=False)
            elif event == "wake-delivered" and os.path.isfile(spent):
                if not os.path.exists(armed) and not os.path.exists(idle):
                    atomic_files.write(armed, turn.encode("ascii"), durable=False)
            elif event == "stop" and _matches(armed, turn):
                os.replace(armed, idle)
                os.utime(idle, None)
                return True
            elif event == "queue" and _matches(idle, turn):
                os.replace(idle, spent)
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
            if news and _transition(base, turn, "queue"):
                result = _queue(executable, session, state, source)
                _transition(base, turn, "result", result)
                return
        slow = time.time() - idle_since > notify.SLOW_AFTER_SECONDS
        time.sleep(notify.SLOW_POLL_SECONDS if slow else notify.POLL_SECONDS)


def _queue(executable: str, session: str, cwd: str, environ: Mapping[str, str]) -> str:
    import subprocess

    # The explicit executable, default Codex home and fixed arguments are the same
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
            [executable, "queue", "--thread", session, "--resume", "--message", MESSAGE],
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
