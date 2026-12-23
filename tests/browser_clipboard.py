"""Run Playwright with a Windows clipboard of its own, apart from the person's.

Windows keeps a clipboard for each window station, and the person's is in `WinSta0`. A gated
Playwright run is started on another station, so nothing in it can read or change what the person
copied, and what the person copies meanwhile says nothing about the run.
"""

from __future__ import annotations

import ctypes
import os
import subprocess
from collections.abc import Mapping, Sequence
from ctypes import wintypes
from pathlib import Path

_STATION_ACCESS = 0x000F037F
_DESKTOP_ACCESS = 0x000F01FF
# What Windows gives a desktop of `WinSta0`. Elsewhere it gives 768 KB, which browsers
# running side by side can use up.
_DESKTOP_HEAP_KB = 20480
_UOI_NAME = 2
_CREATE_UNICODE_ENVIRONMENT = 0x400
_WAIT_TIMEOUT = 0x102


def runs_tests(words: Sequence[str]) -> bool:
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


class _StartupInfo(ctypes.Structure):
    _fields_ = (
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("place", wintypes.DWORD * 7),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", wintypes.LPVOID),
        ("streams", wintypes.HANDLE * 3),
    )


class _ProcessInformation(ctypes.Structure):
    _fields_ = (
        ("process", wintypes.HANDLE),
        ("thread", wintypes.HANDLE),
        ("pid", wintypes.DWORD),
        ("tid", wintypes.DWORD),
    )


def _done(result: object) -> None:
    if not result:
        raise ctypes.WinError(ctypes.get_last_error())


def _desktop_apart() -> str:
    """Make a desktop on the unnamed window station; the name of both, as a process start takes it.

    An unnamed station takes no privilege. Windows gives every one of a sign-in the same name, so
    runs side by side share its clipboard. Both go when the last process on them ends.
    """

    user = ctypes.WinDLL("user32", use_last_error=True)
    for function in (
        user.CreateWindowStationW,
        user.GetProcessWindowStation,
        user.CreateDesktopExW,
    ):
        function.restype = wintypes.HANDLE
    user.SetProcessWindowStation.argtypes = [wintypes.HANDLE]
    user.GetUserObjectInformationW.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        wintypes.LPVOID,
        wintypes.DWORD,
        wintypes.LPDWORD,
    ]
    station = user.CreateWindowStationW(None, 0, _STATION_ACCESS, None)
    _done(station)
    name = ctypes.create_unicode_buffer(256)
    _done(user.GetUserObjectInformationW(station, _UOI_NAME, name, ctypes.sizeof(name), None))
    desktop = f"valkama-browser-{os.getpid()}"
    # A desktop is made on the station of the process that asks for it.
    home = user.GetProcessWindowStation()
    _done(user.SetProcessWindowStation(station))
    try:
        _done(
            user.CreateDesktopExW(
                desktop, None, None, 0, _DESKTOP_ACCESS, None, _DESKTOP_HEAP_KB, None
            )
        )
    finally:
        _done(user.SetProcessWindowStation(home))
    return f"{name.value}\\{desktop}"


def run(words: Sequence[str], environment: Mapping[str, str]) -> int:
    """The exit code of `words`, run apart. `subprocess` cannot name the desktop of a process."""

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, wintypes.LPDWORD]
    kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    startup = _StartupInfo(cb=ctypes.sizeof(_StartupInfo), lpDesktop=_desktop_apart())
    # Windows reads the block as sorted by name, whatever the case.
    names = sorted(environment, key=str.upper)
    block = "".join(f"{name}={environment[name]}\0" for name in names) + "\0"
    child = _ProcessInformation()
    _done(
        kernel.CreateProcessW(
            None,
            ctypes.create_unicode_buffer(subprocess.list2cmdline(words)),
            None,
            None,
            False,
            _CREATE_UNICODE_ENVIRONMENT,
            ctypes.create_unicode_buffer(block),
            None,
            ctypes.byref(startup),
            ctypes.byref(child),
        )
    )
    kernel.CloseHandle(child.thread)
    try:
        # Python delivers a keyboard interrupt between two waits.
        while kernel.WaitForSingleObject(child.process, 250) == _WAIT_TIMEOUT:
            pass
        code = wintypes.DWORD()
        _done(kernel.GetExitCodeProcess(child.process, ctypes.byref(code)))
        return code.value
    except BaseException:
        kernel.TerminateProcess(child.process, 1)
        raise
    finally:
        kernel.CloseHandle(child.process)
