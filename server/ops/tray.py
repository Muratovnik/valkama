"""The tray icon a live session shows on Windows, and the handles that keep it.

This exists only because the host is Windows, and it is an operational concern
rather than a protocol one: which process gets to draw an icon says nothing
about what a client may ask for. It lived inside the MCP surface, where a reader
looking for the message loop found a hundred lines of Win32 mutexes first.

The two environment variables read here are deliberate exceptions to the single
configuration resolution: `VALKAMA_NO_TRAY` and `VALKAMA_TRAY_MUTEX` are switches
for a test and for a machine with no desktop, not settings a user configures.
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import time
import uuid
from typing import NamedTuple

from .. import processes, static_assets
from . import app_icon, configuration

# Overridable so a test can run in its own namespace instead of fighting the
# real sessions for the one icon slot.
MUTEX = os.environ.get("VALKAMA_TRAY_MUTEX", "Local\\ValkamaTrayIcon")

# `tray.ps1` ends with this when the operator chose "Hide this icon", and with 0
# when its session is over. A release older than the code ends with 0 for both.
HIDDEN_EXIT = 20
# Any other code is an icon nobody asked to go: the script failed, or something
# ended its process, Task Manager included.
_MEANT_EXITS = frozenset({0, HIDDEN_EXIT})
# Between looks at who shows the icon: by the session that holds the slot, and by one
# that waits for it. The holder looks more often, because until it steps aside for the
# desktop app's own icon two of them stand side by side.
HOLDER_SECONDS = 2.0
WAITING_SECONDS = 10.0
# How long to wait before each restart of such an icon, in seconds. After the
# last one it stays gone, so a script that cannot run is not started for ever.
RESTART_DELAYS = (5.0, 30.0, 120.0)
# An icon that stood this long was working: its next failure is counted from one.
STEADY_SECONDS = 600.0


class _Icon(NamedTuple):
    """The icon this process shows: the handle its tray watches, and the tray."""

    session: object
    session_mutex: str
    # None when the tray could not be started; the slot stays this session's.
    tray: subprocess.Popen[bytes] | None


# What this process holds. Kept on the module rather than handed back to the
# caller because keeping the handles alive IS the whole job: closing the session
# handle is what tells the tray this session is over, and closing the shared one
# gives the slot away, so they have to outlive every frame that started them.
_SLOT: object | None = None
_ICON: _Icon | None = None
# The release an icon comes from once this session has switched away from the one
# it started on; None until then.
_ROOT: str | None = None
_LOCK = threading.Lock()
# Ends the thread that takes turns with the desktop app's icon. A session never sets it,
# since the thread ends with the process; a test does.
_ENDED = threading.Event()


def _create_mutex(name: str) -> object | None:
    """A named mutex this process holds, or None when the name is already taken."""
    import ctypes

    # ctypes may clobber the thread's last error between calls, so the error
    # has to be read through use_last_error rather than a second Win32 call.
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    handle = kernel32.CreateMutexW(None, True, name)
    if not handle:
        return None
    if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
        kernel32.CloseHandle(handle)
        return None
    return handle


def _close_mutex(handle: object) -> None:
    import ctypes

    ctypes.WinDLL("kernel32").CloseHandle(handle)


def _new_session_mutex() -> tuple[object, str] | None:
    """A handle proving this session lives, and the name the tray watches it by."""
    name = f"Local\\ValkamaSession-{uuid.uuid4().hex}"
    handle = _create_mutex(name)
    return None if handle is None else (handle, name)


def _claim_slot() -> tuple[object, object, str] | None:
    """Claim the right to show the icon, and a handle proving this session lives.

    Two mutexes, because they answer different questions. The shared one decides
    which session owns the icon. The per-session one is what the tray watches:
    watching the shared mutex kept an old icon alive once a newer session had
    claimed it, which is how the user ended up with two.

    Both handles are returned and must outlive the process; closing either is
    what tells the tray this session is over.
    """
    shared = _create_mutex(MUTEX)
    if shared is None:
        return None
    session = _new_session_mutex()
    if session is None:  # a fresh uuid cannot collide; treat it as no icon
        _close_mutex(shared)
        return None
    return shared, session[0], session[1]


def _spawn(script: str, icon: str, session_mutex: str) -> subprocess.Popen[bytes]:
    # VS Code exports ELECTRON_RUN_AS_NODE to every child, and it reaches here
    # through the agent. Left in place it makes the board app run as plain Node
    # and exit without a window, so clicking the icon appeared to do nothing.
    environment = {k: v for k, v in os.environ.items() if k != "ELECTRON_RUN_AS_NODE"}
    port = str(configuration.listener_port())
    environment["VALKAMA_PORT"] = port
    # These parameters are a contract between releases: a session started on
    # one release starts the script of the release it switched to.
    # Outside the client's job, or the app opened from the icon would close with the
    # client. The tray needs no job to end: it watches the session's mutex.
    return processes.start_outside_job(
        [
            "pwsh",
            "-NoLogo",
            "-NoProfile",
            "-WindowStyle",
            "Hidden",
            "-File",
            script,
            "-IconPath",
            icon,
            "-SessionMutex",
            session_mutex,
            "-Port",
            port,
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=environment,
        creationflags=processes.NO_WINDOW,
    )


def assets(root: str | None = None) -> tuple[str, str]:
    """The tray script and its icon, which live in `windows/`.

    Resolved from `SOURCE_ROOT`, not from this module's own directory, and this
    is the one place in the server that has to know where those two files sit.
    The surfaces once moved down into `server/` while the assets stayed put, and
    joining them onto `server/` still produced a path -- just not one that
    exists, so `start` took its missing-asset exit every time and the icon
    silently stopped appearing. `TrayAssetTests` exists because of that day: it
    asserts these paths against the real files rather than trusting them.

    `root` names another release's directory, for a session that switched to it.
    """
    base = root or static_assets.SOURCE_ROOT
    return (
        os.path.join(base, "windows", "tray.ps1"),
        os.path.join(base, "windows", "valkama.ico"),
    )


def _start_tray(root: str | None, session_mutex: str) -> subprocess.Popen[bytes] | None:
    """One release's tray, or None when it has none or it cannot be started."""
    script, icon = assets(root)
    if not (os.path.isfile(script) and os.path.isfile(icon)):
        return None
    try:
        return _spawn(script, icon, session_mutex)
    except OSError:
        return None  # no pwsh: the board still works, it just has no icon


def _show(shared: object, session: object, session_mutex: str) -> None:
    """Start the tray for a slot just claimed, from the release in force now."""
    global _SLOT
    with _LOCK:
        _SLOT = shared
        _hold(_Icon(session, session_mutex, _start_tray(_ROOT, session_mutex)))


def _hold(icon: _Icon) -> None:
    """Make this the icon the session shows, and watch its process."""
    global _ICON
    _ICON = icon
    if icon.tray is not None:
        threading.Thread(target=_keep_up, args=(icon, icon.tray), daemon=True).start()


def _keep_up(icon: _Icon, process: subprocess.Popen[bytes]) -> None:
    """Start the icon again when its process ends without being asked to.

    The slot is held for the life of this session, so no other session can put
    the icon back: until this one ended, a tray that died was gone for everybody.
    """
    global _ICON
    failures = 0
    while True:
        started = time.monotonic()
        if process.wait() in _MEANT_EXITS:
            return
        if time.monotonic() - started >= STEADY_SECONDS:
            failures = 0
        if failures == len(RESTART_DELAYS):
            return
        time.sleep(RESTART_DELAYS[failures])
        failures += 1
        with _LOCK:
            if _ICON is not icon:
                return  # `follow` has put another release's icon up meanwhile
            tray = _start_tray(_ROOT, icon.session_mutex)
            if tray is None:
                return
            process = tray
            _ICON = icon = icon._replace(tray=tray)


def start() -> None:
    """Show a tray icon for as long as any MCP session is holding the board.

    The first session to claim the mutex owns the icon. Later sessions keep
    retrying in the background, so when the owner exits while they are still
    working, one of them picks the icon up instead of leaving the user without
    it.

    The desktop app may keep an icon of its own, with the quota on it. While that one
    stands no session shows this one, and when it goes a session shows it again.
    """
    if os.environ.get("VALKAMA_NO_TRAY") or sys.platform != "win32":
        return
    script, icon = assets()
    if not (os.path.isfile(script) and os.path.isfile(icon)):
        return

    ended = _ENDED
    take_turn()

    def take_turns() -> None:
        while not ended.wait(WAITING_SECONDS if _SLOT is None else HOLDER_SECONDS):
            take_turn()

    threading.Thread(target=take_turns, daemon=True).start()


def take_turn() -> None:
    """Show the icon when nobody does, and step aside for the desktop app's own."""

    if app_icon.is_up():
        _give_way()
        return
    if _SLOT is None:
        claim = _claim_slot()
        if claim is not None:
            _show(*claim)


def _give_way() -> None:
    """End this session's icon and free the slot, unless the operator hid the icon:
    then the slot is kept, so that no session puts back what was hidden."""

    global _SLOT, _ICON
    with _LOCK:
        shared, icon = _SLOT, _ICON
        if shared is None or icon is None:
            return
        if icon.tray is not None and icon.tray.poll() == HIDDEN_EXIT:
            return
        _SLOT = _ICON = None
        _close_mutex(icon.session)
        _close_mutex(shared)


def follow(root: str) -> None:
    """Move the icon to the release this session has just switched to.

    A session outlives the release it started on and the tray is a process of that
    release, so without this a click keeps running the old script until the client
    restarts. The shared slot stays with this session throughout. The new tray
    starts before the old one is told to go, so a release whose tray will not start
    leaves the working icon up; the old one looks for its mutex every two seconds,
    and the two can stand side by side for that long.

    A tray that ended as it was meant to stays gone: that is the operator's "Hide
    this icon", and a new release is no reason to overrule it. One that failed gets
    its icon from the new release, whose script may be the one that works.
    """
    global _ROOT
    with _LOCK:
        _ROOT = root  # where a session still waiting for the slot takes its icon from
        current = _ICON
        if current is None or current.tray is None or current.tray.poll() in _MEANT_EXITS:
            return
        session = _new_session_mutex()
        if session is None:
            return
        tray = _start_tray(root, session[1])
        if tray is None:
            _close_mutex(session[0])
            return
        _close_mutex(current.session)
        _hold(_Icon(session[0], session[1], tray))
