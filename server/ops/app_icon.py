"""The desktop app's own tray icon, seen from the server's processes.

With "the icon by the clock" switched on, the desktop app stays in the tray with the
quota on its icon. Two processes here have to know that. A session must not show
`windows/tray.ps1` beside it (`ops.tray`), and a listener that collects all day starts
the app hidden and brings its icon back when the app dies (`keep`).

The app says it stands by serving a named pipe while its icon is up. Windows drops the
pipe with the process, so a crash cannot leave a stale sign the way a file would. Before
an ending it was asked for, the app writes `FAREWELL` into the pipe; an end without that
word is a failure.

Whether the icon is wanted is the app's own preference, in the file it keeps
(`desktop/preferences.js`), and this module only reads it.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

from . import configuration, desktop_app

#: Where the app keeps its preferences, under `%APPDATA%`: Electron's `userData` for
#: the package's name. `windows/tray.ps1` reads its language from the same file.
_PREFERENCES = Path("valkama-desktop") / "valkama-desktop.json"
_MOST_PREFERENCE_BYTES = 65536
#: What the app writes before it ends on purpose. `desktop/icon_sign.js` spells it too.
FAREWELL = b"bye\n"
#: How long to wait before each new start of an icon that failed, in seconds; after the
#: last one it stays gone until the app is opened by hand. The first is longer than an
#: installer takes to end the app and replace its files, which looks like a failure here.
RESTART_DELAYS = (60.0, 120.0, 300.0)
#: An icon that stood this long was working: its next failure is counted from one.
STEADY_SECONDS = 600.0
#: Between looks at a preference or an icon this process is not following.
LOOK_SECONDS = 10.0


def pipe_path() -> str:
    """The pipe's address, one per user and per icon slot.

    `VALKAMA_TRAY_MUTEX` moves it together with the mutex of the session icon, so a test
    in its own namespace never meets the owner's icon. `desktop/icon_sign.js` computes
    the same name; `test_app_icon` and `icon_sign.test.js` hold both to one example.
    """

    slot = os.environ.get("VALKAMA_TRAY_MUTEX", "Local\\ValkamaTrayIcon")
    owner = os.environ.get("USERNAME", "")
    digest = hashlib.sha256(f"{slot}\n{owner}".encode()).hexdigest()[:32]
    return rf"\\.\pipe\valkama-icon-{digest}"


def is_up() -> bool:
    """Whether the app's icon stands now. Asking does not take the pipe from a reader."""

    if sys.platform != "win32":
        return False
    import ctypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    if kernel32.WaitNamedPipeW(ctypes.c_wchar_p(pipe_path()), 1):
        return True
    # ERROR_FILE_NOT_FOUND is the only answer that says there is no such pipe; a wait
    # that ran out says every instance of it is busy.
    return bool(ctypes.get_last_error() != 2)


def wanted() -> bool:
    """Whether the person switched the icon on in the app; unreadable counts as off."""

    roaming = os.environ.get("APPDATA")
    if not roaming or not os.path.isabs(roaming):
        return False
    try:
        with open(Path(roaming) / _PREFERENCES, "rb") as stream:
            found = json.loads(stream.read(_MOST_PREFERENCE_BYTES))
    except OSError, ValueError, RecursionError:
        return False
    return isinstance(found, dict) and found.get("tray") is True


def follow() -> bool:
    """Wait until the icon that stands now is gone; whether it was asked to go."""

    said = b""
    try:
        with open(pipe_path(), "rb", buffering=0) as pipe:
            while part := pipe.read(64):
                said = (said + part)[-len(FAREWELL) :]
    except OSError:
        pass  # Windows ends a read of a pipe whose process died with an error.
    return said == FAREWELL


class Keeper:
    """One listener's care for the icon: start it, and start it again when it fails."""

    def __init__(self, port: int, report: Callable[[str], None]) -> None:
        self._port = port
        self._report = report
        self._stop = threading.Event()
        self._failures = 0
        # The icon ended because the person asked it to.
        self._left = False
        # The app was started and its icon has not been seen yet.
        self._starting = False

    def start(self) -> None:
        threading.Thread(target=self._run, name="valkama-app-icon", daemon=True).start()

    def stop(self) -> None:
        """End the care. The icon stays: it is the person's, not this listener's."""

        self._stop.set()

    def _run(self) -> None:
        pause = 0.0
        while not self._stop.wait(pause):
            pause = self.step()

    def step(self) -> float:
        """One look at the icon, and how long to wait before the next one."""

        if is_up():
            self._starting = False
            began = time.monotonic()
            self._left = follow()
            if time.monotonic() - began >= STEADY_SECONDS:
                self._failures = 0
            return LOOK_SECONDS if self._left else self._failed()
        # An icon the person closed stays closed until they open the app or log in again.
        if self._left or not wanted():
            return LOOK_SECONDS
        if self._starting:
            self._starting = False
            return self._failed()
        if self._failures > len(RESTART_DELAYS):
            return LOOK_SECONDS
        self._starting = desktop_app.show_icon(port=self._port)
        if self._starting:
            self._report("started the desktop app for its tray icon")
        return LOOK_SECONDS

    def _failed(self) -> float:
        """Count one end nobody asked for; the pause before the icon is started again."""

        self._failures += 1
        if self._failures > len(RESTART_DELAYS):
            self._report("the desktop app's tray icon keeps failing; it is not started again")
            return LOOK_SECONDS
        return RESTART_DELAYS[self._failures - 1]


def keep(port: int, report: Callable[[str], None]) -> Keeper | None:
    """Care for the app's icon from the listener on the owner's port; None on any other."""

    if sys.platform != "win32" or port != configuration.listener_port():
        return None
    keeper = Keeper(port, report)
    keeper.start()
    return keeper


__all__ = ["FAREWELL", "Keeper", "follow", "is_up", "keep", "pipe_path", "wanted"]
