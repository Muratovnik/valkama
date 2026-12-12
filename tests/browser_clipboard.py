"""Read Windows clipboard and process metadata over a gated Playwright run."""

from __future__ import annotations

import ctypes
import subprocess
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from ctypes import wintypes
from pathlib import Path
from typing import Literal

from server.processes import process_table

Attribution = Literal["run-owned", "external", "unattributed"]
_CLIPBOARD_OPT_IN = "VALKAMA_BROWSER_CLIPBOARD"
_POLL_SECONDS = 0.05
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


def observes(words: Sequence[str]) -> bool:
    if len(words) < 3:
        return False
    if {"--list", "--help", "-h"}.intersection(words):
        return False
    script = Path(words[1])
    if script.name == "npx-cli.js":
        return list(words[2:4]) == ["playwright", "test"]
    return (
        script.name == "cli.js"
        and (
            script.parent.name == "playwright"
            or script.parent.parts[-2:] == ("@playwright", "test")
        )
        and words[2] == "test"
    )


class WindowsClipboard:
    def __init__(self) -> None:
        self.user = ctypes.WinDLL("user32", use_last_error=True)
        self.kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self.user.GetClipboardSequenceNumber.argtypes = []
        self.user.GetClipboardSequenceNumber.restype = wintypes.DWORD
        self.user.GetClipboardOwner.argtypes = []
        self.user.GetClipboardOwner.restype = wintypes.HWND
        self.user.GetWindowThreadProcessId.argtypes = [
            wintypes.HWND,
            ctypes.POINTER(wintypes.DWORD),
        ]
        self.user.GetWindowThreadProcessId.restype = wintypes.DWORD
        self.kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        self.kernel.OpenProcess.restype = wintypes.HANDLE
        self.kernel.GetProcessTimes.argtypes = [
            wintypes.HANDLE,
            *[ctypes.POINTER(wintypes.FILETIME)] * 4,
        ]
        self.kernel.GetProcessTimes.restype = wintypes.BOOL
        self.kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        self.kernel.CloseHandle.restype = wintypes.BOOL
        self.kernel.GetSystemTimePreciseAsFileTime.argtypes = [ctypes.POINTER(wintypes.FILETIME)]
        self.kernel.GetSystemTimePreciseAsFileTime.restype = None

    def sequence(self) -> int:
        return int(self.user.GetClipboardSequenceNumber())

    def owner(self) -> tuple[int, int] | None:
        window = self.user.GetClipboardOwner()
        if not window:
            return None
        pid = wintypes.DWORD()
        thread = self.user.GetWindowThreadProcessId(window, ctypes.byref(pid))
        return (int(window), pid.value) if thread and pid.value else None

    @staticmethod
    def _ticks(time: wintypes.FILETIME) -> int:
        return (time.dwHighDateTime << 32) | time.dwLowDateTime

    def now(self) -> int:
        value = wintypes.FILETIME()
        self.kernel.GetSystemTimePreciseAsFileTime(ctypes.byref(value))
        return self._ticks(value)

    def started(self, pid: int) -> int | None:
        handle = self.kernel.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return None
        try:
            times = [wintypes.FILETIME() for _ in range(4)]
            if self.kernel.GetProcessTimes(handle, *(ctypes.byref(time) for time in times)):
                return self._ticks(times[0]) or None
            return None
        finally:
            self.kernel.CloseHandle(handle)


def origin(
    pid: int,
    root: int,
    *,
    root_start: int,
    snapshot: int,
    table: Mapping[int, tuple[int, str]],
    started: Callable[[int], int | None],
) -> Attribution:
    """Follow live parent identities until the run or a process older than the run is reached."""
    child_start = snapshot
    while pid in table:
        start = started(pid)
        # A parent PID can outlive its process. Reject a newer process with that PID,
        # including a PID that could have been reused after the snapshot started.
        if start is None or start >= child_start:
            break
        if pid == root:
            return "run-owned" if start == root_start else "unattributed"
        if start < root_start:
            return "external"
        child_start = start
        pid, _ = table[pid]
    return "unattributed"


def identify(
    windows: WindowsClipboard, root: int, root_start: int | None, sequence: int
) -> Attribution:
    owner = windows.owner()
    if owner is None or root_start is None:
        return "unattributed"
    pid = owner[1]
    owner_start = windows.started(pid)
    if owner_start is None:
        return "unattributed"
    snapshot = windows.now()
    try:
        processes = process_table()
    except OSError:
        return "unattributed"
    source = origin(
        pid,
        root,
        root_start=root_start,
        snapshot=snapshot,
        table=processes,
        started=windows.started,
    )
    if (
        windows.owner() != owner
        or windows.started(pid) != owner_start
        or windows.sequence() != sequence
    ):
        return "unattributed"
    return source


class Observation:
    def __init__(self, sequence: int) -> None:
        self.first = self.last = sequence
        self.changes: Counter[Attribution] = Counter()
        if not sequence:
            self.changes["unattributed"] += 1

    def sample(self, sequence: int, identify_owner: Callable[[int], Attribution]) -> None:
        if sequence == self.last:
            return
        source = (
            identify_owner(sequence) if self.last and sequence == self.last + 1 else "unattributed"
        )
        self.changes[source] += 1
        self.last = sequence

    def report(self, say: Callable[[str], None]) -> None:
        prefix = f"Windows clipboard sequence {self.first or 'unavailable'} -> {self.last or 'unavailable'}"
        if not self.changes:
            say(f"{prefix}: unchanged")
        else:
            counts = ", ".join(
                f"{kind}={self.changes[kind]}" for kind in ("run-owned", "external", "unattributed")
            )
            say(f"{prefix}: owner observations {counts}")


def run(words: Sequence[str], environment: Mapping[str, str], say: Callable[[str], None]) -> int:
    try:
        windows = WindowsClipboard()
    except AttributeError, OSError:
        say(
            "Windows clipboard observation unavailable: check the sequence manually at the Playwright boundaries"
        )
        code = subprocess.call(words, env=environment)
        return code or int(environment.get(_CLIPBOARD_OPT_IN) != "1")

    observation = Observation(windows.sequence())
    with subprocess.Popen(words, env=environment) as child:
        try:
            root_start = windows.started(child.pid)

            def sample() -> None:
                observation.sample(
                    windows.sequence(),
                    lambda sequence: identify(windows, child.pid, root_start, sequence),
                )

            while True:
                try:
                    code = child.wait(timeout=_POLL_SECONDS)
                except subprocess.TimeoutExpired:
                    sample()
                else:
                    break
            sample()
        except BaseException:
            # Match subprocess.call: Popen's context must reap the child after cancellation,
            # rather than wait for a long test run to complete after an observer failure.
            child.kill()
            raise
    observation.report(say)
    if not observation.first or not observation.last:
        say(
            "Windows clipboard sequence unavailable: check it manually at the Playwright boundaries"
        )
    if observation.changes and environment.get(_CLIPBOARD_OPT_IN) != "1":
        say("Playwright run did not establish an unchanged Windows clipboard")
        return code or 1
    return code
