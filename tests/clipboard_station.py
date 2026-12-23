"""Run the clipboard observer on a clipboard of its own and let one chosen program write to it.

    python -m tests.clipboard_station none|external|run-owned|ownerless

Every window station has its own clipboard, and the person's is in `WinSta0`. This process makes an
unnamed station, which takes no privilege, and moves into it before it opens a window. Windows gives
every unnamed station of one sign-in the same name, so a writer finds the same one, and a mutex
keeps two of these runs apart. A writer that finds itself in `WinSta0` writes nothing.
"""

from __future__ import annotations

import ctypes
import os
import subprocess
import sys
import time
from ctypes import wintypes

from tests import browser_clipboard

_STATION_ACCESS = 0x000F037F
_DESKTOP_ACCESS = 0x000F01FF
_UOI_NAME = 2
_MESSAGE_ONLY = -3
_TEXT_FORMATS = {13: "utf-16-le", 1: "ascii", 7: "ascii"}


def _user32() -> ctypes.WinDLL:
    user = ctypes.WinDLL("user32", use_last_error=True)
    handle, text, number = wintypes.HANDLE, wintypes.LPCWSTR, wintypes.DWORD
    for name, result, arguments in (
        ("CreateWindowStationW", handle, [text, number, number, wintypes.LPVOID]),
        ("SetProcessWindowStation", wintypes.BOOL, [handle]),
        ("GetProcessWindowStation", handle, []),
        (
            "CreateDesktopW",
            handle,
            [text, text, wintypes.LPVOID, number, number, wintypes.LPVOID],
        ),
        ("SetThreadDesktop", wintypes.BOOL, [handle]),
        (
            "GetUserObjectInformationW",
            wintypes.BOOL,
            [handle, ctypes.c_int, wintypes.LPVOID, number, ctypes.POINTER(number)],
        ),
        ("OpenClipboard", wintypes.BOOL, [wintypes.HWND]),
        ("SetClipboardData", handle, [wintypes.UINT, handle]),
        (
            "CreateWindowExW",
            wintypes.HWND,
            [number, text, text, number, *[ctypes.c_int] * 4, *[handle] * 3, wintypes.LPVOID],
        ),
    ):
        function = getattr(user, name)
        function.restype, function.argtypes = result, arguments
    return user


def _done(result: object) -> None:
    if not result:
        raise ctypes.WinError(ctypes.get_last_error())


def _station(user: ctypes.WinDLL) -> str:
    name, size = ctypes.create_unicode_buffer(256), wintypes.DWORD()
    _done(
        user.GetUserObjectInformationW(
            user.GetProcessWindowStation(),
            _UOI_NAME,
            name,
            ctypes.sizeof(name),
            ctypes.byref(size),
        )
    )
    return name.value


def _alone() -> None:
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    # Held until this process ends, and given up by Windows then.
    mutex = kernel.CreateMutexW(None, False, "Local\\valkama-clipboard-station")
    _done(mutex)
    kernel.WaitForSingleObject(mutex, 60_000)


def _enter_the_unnamed_station(user: ctypes.WinDLL) -> None:
    station = user.CreateWindowStationW(None, 0, _STATION_ACCESS, None)
    _done(station)
    _done(user.SetProcessWindowStation(station))
    desktop = user.CreateDesktopW("clipboard", None, None, 0, _DESKTOP_ACCESS, None)
    _done(desktop)
    _done(user.SetThreadDesktop(desktop))


def write(*, owned: bool) -> None:
    """Copy one text in three formats, as an editor does, and stay while it is looked at."""
    user = _user32()
    _enter_the_unnamed_station(user)
    if _station(user) == "WinSta0":
        raise SystemExit("this is the person's clipboard")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GlobalAlloc.restype = kernel.GlobalLock.restype = wintypes.LPVOID
    kernel.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel.GlobalLock.argtypes = kernel.GlobalUnlock.argtypes = [wintypes.LPVOID]
    window = None
    if owned:
        window = user.CreateWindowExW(
            0, "STATIC", None, 0, 0, 0, 0, 0, _MESSAGE_ONLY, None, None, None
        )
        _done(window)
    _done(user.OpenClipboard(window))
    _done(user.EmptyClipboard())
    for form, encoding in _TEXT_FORMATS.items():
        text = "synthetic\0".encode(encoding)
        memory = kernel.GlobalAlloc(2, len(text))
        ctypes.memmove(kernel.GlobalLock(memory), text, len(text))
        kernel.GlobalUnlock(memory)
        _done(user.SetClipboardData(form, memory))
    _done(user.CloseClipboard())
    time.sleep(1)


def main(writer: str) -> int:
    if writer.startswith("write-"):
        if writer == "write-later":
            time.sleep(2)
        write(owned=writer != "write-ownerless")
        return 0
    _alone()
    _enter_the_unnamed_station(_user32())

    def command(words: str) -> list[str]:
        return [sys.executable, "-m", __spec__.name, words]

    beside = subprocess.Popen(command("write-later")) if writer == "external" else None
    child = {
        "run-owned": command("write-owned"),
        "ownerless": command("write-ownerless"),
    }.get(writer, [sys.executable, "-c", "import time; time.sleep(4)"])
    said: list[str] = []
    code = browser_clipboard.run(child, os.environ, said.append)
    sys.stdout.writelines(f"{line}\n" for line in said)
    if beside is not None and beside.wait():
        raise SystemExit("the program beside the run did not write")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
