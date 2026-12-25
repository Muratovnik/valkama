"""The icon's life inside one session: which release it comes from, and when it moves.

`test_tray_contract.py` drives what the script decides on a click. This is the
other half: the session process that starts the script and holds the handle it
watches. A session outlives the release it started on, so an icon that stays with
that release keeps running its old script until the client restarts.
"""

from __future__ import annotations

import os
import queue
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from server.ops import app_icon, tray


class FakeTray:
    """A tray process that runs until the test ends it with an exit code."""

    def __init__(self) -> None:
        self.code: int | None = None
        self.ended = threading.Event()

    def end(self, code: int) -> None:
        self.code = code
        self.ended.set()

    def poll(self) -> int | None:
        return self.code

    def wait(self) -> int:
        self.ended.wait()
        assert self.code is not None
        return self.code


class TrayLaunchTests(unittest.TestCase):
    def test_the_session_passes_its_listener_port_to_the_tray(self) -> None:
        for raw, expected in (("09123", "9123"), ("1e4", "8642")):
            with (
                self.subTest(raw=raw),
                mock.patch.dict(os.environ, {"VALKAMA_PORT": raw, "ELECTRON_RUN_AS_NODE": "1"}),
                mock.patch.object(tray.subprocess, "Popen") as start,
            ):
                tray._spawn("tray.ps1", "icon.ico", "mutex")
                args = start.call_args.args[0]
                self.assertIn("-Port", args)
                self.assertEqual(expected, args[args.index("-Port") + 1])
                self.assertEqual(expected, start.call_args.kwargs["env"]["VALKAMA_PORT"])
                self.assertNotIn("ELECTRON_RUN_AS_NODE", start.call_args.kwargs["env"])


class TrayFollowTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.old = self.release(directory.name, "old")
        self.new = self.release(directory.name, "new")
        self.events: list[tuple[str, str]] = []
        self.tray = FakeTray()
        self.started: queue.Queue[FakeTray] = queue.Queue()
        self.handles = iter(range(1, 100))
        # A thread a test started must not outlive it: past the patches below it would
        # claim the real slot of whoever runs the tests.
        ended = threading.Event()
        self.addCleanup(ended.set)
        for name, value in (("_SLOT", None), ("_ICON", None), ("_ROOT", None), ("_ENDED", ended)):
            patch = mock.patch.object(tray, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        for name, replacement in (
            ("_spawn", self.spawn),
            ("_new_session_mutex", self.new_session),
            ("_close_mutex", self.close),
            ("RESTART_DELAYS", (0.0, 0.0, 0.0)),
        ):
            patch = mock.patch.object(tray, name, replacement)
            patch.start()
            self.addCleanup(patch.stop)

    @staticmethod
    def release(root: str, name: str) -> str:
        directory = os.path.join(root, name)
        os.makedirs(os.path.join(directory, "windows"))
        for asset in ("tray.ps1", "valkama.ico"):
            Path(directory, "windows", asset).write_text("x", encoding="utf-8")
        return directory

    def spawn(self, script: str, icon: str, session_mutex: str) -> FakeTray:
        self.assertEqual(os.path.dirname(script), os.path.dirname(icon))
        # By its own last parts: the checkout and the temporary directory may be on two drives.
        self.events.append(("spawn", os.path.join(*Path(script).parts[-3:])))
        self.spawned_mutex = session_mutex
        started = FakeTray()
        self.started.put(started)
        return started

    def new_session(self) -> tuple[object, str]:
        handle = next(self.handles)
        return f"handle-{handle}", f"name-{handle}"

    def close(self, handle: object) -> None:
        self.events.append(("close", str(handle)))

    def icon_up(self) -> None:
        tray._ICON = tray._Icon("old-handle", "old-name", self.tray)  # type: ignore[arg-type]
        tray._SLOT = "shared-handle"

    def test_the_icon_moves_to_the_new_release_and_the_old_one_is_told_to_go(self) -> None:
        self.icon_up()

        tray.follow(self.new)

        script = os.path.join("new", "windows", "tray.ps1")
        self.assertEqual([("spawn", script), ("close", "old-handle")], self.events)
        self.assertEqual("name-1", self.spawned_mutex, "the new tray watches its own mutex")
        self.assertEqual("handle-1", tray._ICON.session)
        self.assertEqual("shared-handle", tray._SLOT, "the slot never leaves this session")

    def test_a_release_whose_tray_will_not_start_leaves_the_working_icon_up(self) -> None:
        self.icon_up()

        with mock.patch.object(tray, "_spawn", side_effect=OSError("no pwsh")):
            tray.follow(self.new)

        self.assertEqual([("close", "handle-1")], self.events, "only the unused handle closes")
        self.assertEqual("old-handle", tray._ICON.session)

    def test_a_release_with_no_tray_script_leaves_the_working_icon_up(self) -> None:
        self.icon_up()
        os.remove(os.path.join(self.new, "windows", "tray.ps1"))

        tray.follow(self.new)

        self.assertEqual([("close", "handle-1")], self.events)
        self.assertEqual("old-handle", tray._ICON.session)

    def test_an_icon_the_operator_hid_stays_hidden(self) -> None:
        # 0 is how a release older than the hidden code ends on the same choice.
        for code in (tray.HIDDEN_EXIT, 0):
            with self.subTest(code=code):
                self.tray.end(code)
                self.icon_up()

                tray.follow(self.new)

                self.assertEqual([], self.events)
                self.assertEqual("old-handle", tray._ICON.session)

    def test_an_icon_that_failed_comes_back_from_the_new_release(self) -> None:
        self.tray.end(1)
        self.icon_up()

        tray.follow(self.new)

        self.assertIn(("spawn", os.path.join("new", "windows", "tray.ps1")), self.events)
        self.assertEqual("handle-1", tray._ICON.session)

    def shown(self) -> FakeTray:
        """The icon of a session that has just claimed the slot."""
        tray._ROOT = self.old
        tray._show("shared-handle", "handle", "name")
        return self.started.get(timeout=10)

    def test_a_tray_that_died_is_started_again_a_bounded_number_of_times(self) -> None:
        icon = self.shown()
        for _ in tray.RESTART_DELAYS:
            icon.end(1)  # what Task Manager leaves, and a script that threw
            icon = self.started.get(timeout=10)
            self.assertEqual("name", self.spawned_mutex, "it watches the same session")
        icon.end(1)

        with self.assertRaises(queue.Empty):
            self.started.get(timeout=0.5)

    def test_an_icon_that_worked_for_long_is_not_near_its_last_restart(self) -> None:
        with mock.patch.object(tray, "STEADY_SECONDS", 0.0):
            icon = self.shown()
            for _ in range(len(tray.RESTART_DELAYS) + 2):
                icon.end(1)
                icon = self.started.get(timeout=10)
            icon.end(0)

    def test_an_icon_that_ended_as_meant_is_not_started_again(self) -> None:
        for code in (tray.HIDDEN_EXIT, 0):
            with self.subTest(code=code):
                self.shown().end(code)
                with self.assertRaises(queue.Empty):
                    self.started.get(timeout=0.5)

    def test_a_restart_that_lost_to_a_switch_leaves_one_icon(self) -> None:
        with mock.patch.object(tray, "RESTART_DELAYS", (0.3,)):
            self.shown().end(1)
            tray.follow(self.new)
            self.started.get(timeout=10)
            with self.assertRaises(queue.Empty):
                self.started.get(timeout=1)

    def test_a_session_without_the_icon_starts_nothing(self) -> None:
        tray.follow(self.new)

        self.assertEqual([], self.events)
        self.assertIsNone(tray._ICON)

    def test_an_icon_taken_over_after_a_switch_comes_from_the_new_release(self) -> None:
        """The owner of the slot ended, and this session has moved on since it started."""

        tray.follow(self.new)

        tray._show("shared-handle", "handle", "name")

        self.assertEqual([("spawn", os.path.join("new", "windows", "tray.ps1"))], self.events)

    def test_a_session_waiting_for_the_slot_takes_it_when_the_owner_goes(self) -> None:
        spawned = threading.Event()
        taken: list[str] = []

        def spawn(script: str, _icon: str, _session_mutex: str) -> FakeTray:
            taken.append(script)
            spawned.set()
            return FakeTray()

        with (
            mock.patch.dict(os.environ, {}, clear=False),
            mock.patch.object(sys, "platform", "win32"),
            mock.patch.object(tray, "_spawn", spawn),
            mock.patch.object(tray, "_claim_slot", side_effect=[None, ("s", "h", "n")]),
            mock.patch.object(tray, "WAITING_SECONDS", 0.0),
            mock.patch.object(app_icon, "is_up", return_value=False),
        ):
            os.environ.pop("VALKAMA_NO_TRAY", None)
            tray.start()
            self.assertTrue(spawned.wait(10), "the waiting session never took the icon")

            tray._ENDED.set()
        self.assertEqual(1, len(taken))
        self.assertEqual("h", tray._ICON.session)

    def turn(self, *, app_shows: bool) -> None:
        with (
            mock.patch.object(app_icon, "is_up", return_value=app_shows),
            mock.patch.object(tray, "_claim_slot", return_value=("slot", "session", "name")),
        ):
            tray.take_turn()

    def test_the_apps_own_icon_is_never_joined_by_a_second_one(self) -> None:
        self.turn(app_shows=True)
        self.assertEqual([], self.events, "nothing starts beside it")

        self.turn(app_shows=False)
        icon = self.started.get(timeout=10)
        self.events.clear()
        self.turn(app_shows=True)
        self.assertEqual([("close", "session"), ("close", "slot")], self.events)
        icon.end(0)

        self.turn(app_shows=False)
        self.started.get(timeout=10)  # back, once the app's icon has gone

    def test_an_icon_the_operator_hid_does_not_return_after_the_apps_own(self) -> None:
        self.turn(app_shows=False)
        self.started.get(timeout=10).end(tray.HIDDEN_EXIT)
        self.events.clear()

        self.turn(app_shows=True)
        self.turn(app_shows=False)

        self.assertEqual([], self.events)


@unittest.skipUnless(sys.platform == "win32", "Win32 mutexes")
class SessionMutexTests(unittest.TestCase):
    """What `tray.ps1` looks for, against the real kernel object."""

    @staticmethod
    def exists(name: str) -> bool:
        import ctypes

        kernel32 = ctypes.WinDLL("kernel32")
        handle = kernel32.OpenMutexW(0x00100000, False, name)  # SYNCHRONIZE
        if not handle:
            return False
        kernel32.CloseHandle(handle)
        return True

    def test_closing_the_handle_on_another_thread_is_what_the_tray_sees(self) -> None:
        """A thread that owns a mutex still owns it after its handle is closed, so
        the tray could not wait on it from here. It looks for the name instead, and
        a session closes the handle on whichever thread followed the switch."""

        made: list[tuple[object, str]] = []
        keep_owner_alive = threading.Event()
        created = threading.Event()

        def owner() -> None:
            session = tray._new_session_mutex()
            assert session is not None
            made.append(session)
            created.set()
            keep_owner_alive.wait(10)

        thread = threading.Thread(target=owner, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 10)
        self.addCleanup(keep_owner_alive.set)
        self.assertTrue(created.wait(10))
        handle, name = made[0]
        self.assertTrue(self.exists(name))

        tray._close_mutex(handle)

        self.assertFalse(self.exists(name))


if __name__ == "__main__":
    unittest.main()
