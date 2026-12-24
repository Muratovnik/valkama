"""The Valkama servers holding a store, stopped for a migration while every client stays open.

An agent client keeps a stdio front for its session, and the front runs the server that
holds the store as a child process. So a migration needs those servers gone, never the
clients. Windows' Restart Manager names the processes that hold the store's files. One
whose command line is a Valkama server's is stopped; any other is a reason to refuse,
said by name, since nothing here can tell what it would write.

The caller holds the store's migration lock, which a server waits for before it opens the
store. A server that opens it all the same is met by the next look and stopped too, and
the quiet time the migration asks for is counted from the last sign of any server.
"""

from __future__ import annotations

import contextlib
import ctypes
import math
import ntpath
import os
import sqlite3
import sys
import time
from collections.abc import Callable, Iterable
from typing import NamedTuple

from . import launcher, process_reads
from .sqlite_uri import file_uri
from .telemetry import liveness

#: How long the store may take to fall quiet: the three minutes of silence, and as much
#: again for servers that clients start meanwhile.
QUIET_LIMIT_SECONDS = 2 * liveness.BREAK_SECONDS + 60
#: How long a program that is not Valkama's may hold the store before the refusal names
#: it: a backup or a virus scanner opens a file for a moment.
STRANGER_SECONDS = 10.0
_LOOK_SECONDS = 5.0
_SCRIPTS = ("valkama.py", "valkama-launcher.py")
_SERVERS = {"serve": "http", "mcp": "mcp", "watch-runner": "watch-runner"}


class NotClearedError(RuntimeError):
    """The store is still held, or may not be taken; the message says by what."""


class Holder(NamedTuple):
    """One process with the store open. `role` is `http` or `mcp` for a Valkama server,
    `watch-runner` for the process that runs the scripts of watches,
    `command` for another Valkama command, which ends by itself, and `other` for the rest."""

    pid: int
    program: str
    role: str
    started: str


def role(executable: str, arguments: list[str]) -> str:
    """What a process is to Valkama, from its image and its arguments alone."""

    if not ntpath.basename(executable).lower().startswith("python"):
        return "other"
    # Options of the interpreter may stand before the script, and nothing else may:
    # a script that takes a path of ours as its own argument is not ours.
    words = arguments[1:]
    while words and words[0].startswith("-"):
        words = words[1:]
    if not words or ntpath.basename(words[0]).lower() not in _SCRIPTS:
        return "other"
    return _SERVERS.get(words[1] if len(words) > 1 else "", "command")


def _pids_with(files: list[str]) -> list[int]:
    """The processes holding any of `files`, asked of Windows' Restart Manager."""

    from ctypes import wintypes

    class UniqueProcess(ctypes.Structure):
        _fields_ = (("pid", wintypes.DWORD), ("started", wintypes.FILETIME))

    class ProcessInfo(ctypes.Structure):
        # RM_PROCESS_INFO, field for field.
        _fields_ = (
            ("process", UniqueProcess),
            ("name", ctypes.c_wchar * 256),
            ("service", ctypes.c_wchar * 64),
            ("kind", ctypes.c_int),
            ("status", wintypes.ULONG),
            ("session", wintypes.DWORD),
            ("restartable", wintypes.BOOL),
        )

    manager = ctypes.WinDLL("rstrtmgr")
    count = wintypes.UINT
    manager.RmStartSession.argtypes = [
        ctypes.POINTER(wintypes.DWORD),
        wintypes.DWORD,
        wintypes.LPWSTR,
    ]
    manager.RmRegisterResources.argtypes = [
        wintypes.DWORD,
        count,
        ctypes.POINTER(wintypes.LPCWSTR),
        count,
        ctypes.c_void_p,
        count,
        ctypes.c_void_p,
    ]
    manager.RmGetList.argtypes = [
        wintypes.DWORD,
        ctypes.POINTER(count),
        ctypes.POINTER(count),
        ctypes.POINTER(ProcessInfo),
        ctypes.POINTER(wintypes.DWORD),
    ]
    manager.RmEndSession.argtypes = [wintypes.DWORD]

    def checked(code: int) -> None:
        if code:
            raise OSError(code, ctypes.FormatError(code))

    session = wintypes.DWORD()
    checked(manager.RmStartSession(ctypes.byref(session), 0, ctypes.create_unicode_buffer(33)))
    try:
        paths = (wintypes.LPCWSTR * len(files))(*files)
        checked(manager.RmRegisterResources(session, len(files), paths, 0, None, 0, None))
        room = 32
        for _ in range(8):  # processes may appear between two calls
            needed, found, reasons = count(), count(room), wintypes.DWORD()
            rows = (ProcessInfo * room)()
            code = manager.RmGetList(
                session, ctypes.byref(needed), ctypes.byref(found), rows, ctypes.byref(reasons)
            )
            if code == 234:  # ERROR_MORE_DATA
                room = needed.value + 8
                continue
            checked(code)
            return sorted({row.process.pid for row in rows[: found.value]})
        raise OSError("the processes holding the store kept changing")
    finally:
        manager.RmEndSession(session)


def holders(path: str) -> list[Holder]:
    """The other processes that have the store at `path` open."""

    files = [name for tail in ("", "-wal", "-shm") if os.path.isfile(name := path + tail)]
    windows = process_reads.Windows()
    found = []
    for pid in _pids_with(files):
        if pid == os.getpid():
            continue
        row = windows.process(pid)
        image, line = str(row["executable_path"]), str(row["command_line"])
        kind = role(image, windows.split(line)) if image and line else "other"
        found.append(Holder(pid, ntpath.basename(image), kind, str(row["identity_token"])))
    return found


def _stop(holder: Holder) -> bool:
    """End the process that was read, never one that has taken its number since."""

    try:
        with launcher.windows_process_handle(holder.pid) as handle:
            if process_reads.Windows().process(holder.pid)["identity_token"] != holder.started:
                return False
            launcher.terminate_windows_process_handle(handle)
    except ProcessLookupError:
        return False
    except OSError as error:
        raise NotClearedError(
            f"the Valkama server {holder.pid} could not be stopped: {error}"
        ) from error
    return True


def _named(found: Iterable[Holder]) -> str:
    return ", ".join(
        f"{holder.program or 'a program Windows would not name'} (process {holder.pid})"
        for holder in found
    )


def _running_launches(path: str) -> int:
    with contextlib.closing(sqlite3.connect(file_uri(path, "ro"), uri=True, timeout=5)) as conn:
        known = conn.execute("SELECT 1 FROM sqlite_schema WHERE name = 'executions'").fetchone()
        if known is None:
            return 0
        (running,) = conn.execute(
            "SELECT COUNT(*) FROM executions WHERE status IN ('starting', 'running')"
        ).fetchone()
        return int(running)


def _silent_for(path: str) -> float:
    seen = liveness.last_seen(path)
    return math.inf if seen is None else time.time() - seen


def clear(path: str, say: Callable[[str], None]) -> dict[str, object]:
    """Stop the Valkama servers holding the store and wait until it has been quiet for
    `liveness.BREAK_SECONDS`. Answers which servers were stopped and how long it took.

    Nothing is stopped while a program that is not Valkama's holds the store, or while an
    agent Valkama launched is at work, since its server is what records the result.
    `NotClearedError` says what stands in the way.
    """

    if sys.platform != "win32":
        raise NotClearedError(
            "stopping the servers is available only on Windows: stop the listener and the"
            " server of every agent client, then run this without --stop-servers"
        )
    started = time.monotonic()
    while True:
        found = holders(path)
        strangers = [holder for holder in found if holder.role == "other"]
        if not strangers:
            break
        if time.monotonic() - started >= STRANGER_SECONDS:
            raise NotClearedError(
                f"{_named(strangers)} holds the store and is not a Valkama server:"
                " close it and run this again; no server was stopped"
            )
        time.sleep(1)
    # Only a running HTTP server has launches of its own: it closes what an earlier one
    # left open as it starts, so with none running an open row is no agent at work.
    serving = any(holder.role == "http" for holder in found)
    if serving and (launches := _running_launches(path)):
        raise NotClearedError(
            f"{launches} agent(s) Valkama launched are still at work: let them end or cancel"
            " them, then run this again; no server was stopped"
        )
    stopped: list[dict[str, object]] = []
    said = False
    while True:
        found = holders(path)
        for holder in found:
            if holder.role in _SERVERS.values() and _stop(holder):
                stopped.append({"pid": holder.pid, "role": holder.role})
                say(f"stopped the {holder.role.upper()} server {holder.pid}")
        left = liveness.BREAK_SECONDS - _silent_for(path)
        if not found and left <= 0:
            return {"stopped": stopped, "seconds": round(time.monotonic() - started, 1)}
        if time.monotonic() - started >= QUIET_LIMIT_SECONDS:
            what = _named(found) if found else "a Valkama server that keeps starting"
            raise NotClearedError(
                f"the store did not fall quiet in {QUIET_LIMIT_SECONDS:.0f} s: {what} held it"
            )
        if not found and not said:
            said = True
            say(f"no process holds the store; waiting {math.ceil(left)} s to be sure")
        time.sleep(min(_LOOK_SECONDS, max(left, 1.0)) if not found else 1.0)
