"""The desktop app's tray icon as the server's processes see it, and the switch for collecting."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import uuid
from pathlib import Path
from unittest import mock

from server import launcher
from server.ops import app_icon, collecting, desktop_app

#: A process that serves the pipe as the app does, until its input says how to end.
_APP = """
const net = require('node:net')
const server = net.createServer((reader) => {
  reader.on('error', () => {})
  process.stdin.once('data', (how) => {
    if (String(how).trim() === 'die') process.exit(1)
    reader.end('bye\\n', () => process.exit(0))
  })
})
server.listen(process.argv[1], () => console.log('up'))
"""


class NameTests(unittest.TestCase):
    def test_the_pipe_is_the_one_the_app_opens(self) -> None:
        # `desktop/icon_sign.test.js` holds the app to the same example.
        with mock.patch.dict(os.environ, {"VALKAMA_TRAY_MUTEX": "Local\\Slot", "USERNAME": "Ann"}):
            self.assertEqual(
                r"\\.\pipe\valkama-icon-a1afd49be0d432b1cbb4fde225f4db20",
                app_icon.pipe_path(),
            )


class WantedTests(unittest.TestCase):
    def test_only_a_switch_the_person_turned_on_counts(self) -> None:
        with tempfile.TemporaryDirectory() as roaming:
            file = Path(roaming) / "valkama-desktop" / "valkama-desktop.json"
            file.parent.mkdir()
            with mock.patch.dict(os.environ, {"APPDATA": roaming}):
                self.assertFalse(app_icon.wanted(), "no app has kept a preference yet")
                for kept, wanted in (
                    ('{"locale":"ru","tray":true}', True),
                    ('{"tray":false}', False),
                    ('{"tray":"true"}', False),
                    ("[true]", False),
                    ("{", False),
                ):
                    with self.subTest(kept=kept):
                        file.write_text(kept, encoding="utf-8")
                        self.assertEqual(wanted, app_icon.wanted())


@unittest.skipUnless(sys.platform == "win32", "Windows named pipes")
class SignTests(unittest.TestCase):
    """Against a real pipe of a real process: what a crash leaves is the point."""

    def setUp(self) -> None:
        slot = mock.patch.dict(os.environ, {"VALKAMA_TRAY_MUTEX": f"Local\\{uuid.uuid4().hex}"})
        slot.start()
        self.addCleanup(slot.stop)

    def app(self) -> subprocess.Popen[str]:
        process = subprocess.Popen(
            ["node", "-e", _APP, app_icon.pipe_path()],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            encoding="utf-8",
        )
        self.addCleanup(process.wait, 10)
        self.addCleanup(process.kill)
        for stream in (process.stdin, process.stdout):
            assert stream is not None
            self.addCleanup(stream.close)
        assert process.stdout is not None
        self.assertEqual("up", process.stdout.readline().strip())
        return process

    def test_an_icon_is_up_for_as_long_as_its_process_and_its_end_says_whether_it_was_meant(
        self,
    ) -> None:
        for how, meant in (("leave", True), ("die", False)):
            with self.subTest(how=how):
                self.assertFalse(app_icon.is_up())
                process = self.app()
                self.assertTrue(app_icon.is_up())
                said: list[bool] = []
                reader = threading.Thread(target=lambda: said.append(app_icon.follow()))  # noqa: B023
                reader.start()
                assert process.stdin is not None
                process.stdin.write(f"{how}\n")
                process.stdin.flush()
                reader.join(10)
                process.wait(10)
                self.assertEqual([meant], said)
                self.assertFalse(app_icon.is_up())


class KeeperTests(unittest.TestCase):
    def setUp(self) -> None:
        self.up = False
        self.starts = 0
        self.meant = False
        self.said: list[str] = []
        for owner, name, replacement in (
            (app_icon, "is_up", lambda: self.up),
            (app_icon, "follow", self.follow),
            (app_icon, "wanted", lambda: True),
            (desktop_app, "show_icon", self.show),
        ):
            patch = mock.patch.object(owner, name, replacement)
            patch.start()
            self.addCleanup(patch.stop)
        self.keeper = app_icon.Keeper(9102, self.said.append)

    def show(self, *, port: int) -> bool:
        self.assertEqual(9102, port)
        self.starts += 1
        self.up = True
        return True

    def follow(self) -> bool:
        self.up = False
        return self.meant

    def test_an_icon_that_fails_is_started_again_a_bounded_number_of_times(self) -> None:
        pauses = [self.keeper.step() for _ in range(12)]
        self.assertEqual(1 + len(app_icon.RESTART_DELAYS), self.starts)
        self.assertEqual(
            list(app_icon.RESTART_DELAYS), [pauses[i] for i in (1, 3, 5)], "each wait is longer"
        )
        self.assertIn("not started again", self.said[-1])

    def test_an_icon_the_person_closed_is_left_closed_until_it_stands_again(self) -> None:
        self.meant = True
        for _ in range(6):
            self.keeper.step()
        self.assertEqual(1, self.starts)

        self.up, self.meant = True, False  # opened by hand, and then it fails
        self.keeper.step()
        self.keeper.step()
        self.assertEqual(2, self.starts)

    def test_an_app_that_starts_and_shows_no_icon_is_not_started_for_ever(self) -> None:
        def show(**_options: int) -> bool:
            self.starts += 1
            return True

        with mock.patch.object(desktop_app, "show_icon", show):
            for _ in range(20):
                self.keeper.step()
        self.assertEqual(1 + len(app_icon.RESTART_DELAYS), self.starts)

    def test_nothing_starts_while_the_icon_is_switched_off(self) -> None:
        with mock.patch.object(app_icon, "wanted", lambda: False):
            self.keeper.step()
        self.assertEqual(0, self.starts)


class CollectingTests(unittest.TestCase):
    """The switch over the launcher's entry; the entry itself is `test_launcher_on_demand`'s."""

    def setUp(self) -> None:
        self.entry: dict[str, object] = {"state": "disabled", "collect": False}
        self.wrote: list[object] = []
        environment = mock.patch.dict(
            os.environ, {launcher.LAUNCHER_ENV: "C:\\bin", "VALKAMA_PORT": "9102"}
        )
        environment.start()
        self.addCleanup(environment.stop)
        for name, replacement in (
            ("autostart_status", lambda _directory: dict(self.entry)),
            ("enable_autostart", self.enable),
        ):
            patch = mock.patch.object(launcher, name, replacement)
            patch.start()
            self.addCleanup(patch.stop)

    def enable(self, directory: str, *, port: int, collect: bool) -> None:
        self.wrote.append((directory, port, collect))
        self.entry = {"state": "enabled", "collect": collect}

    def test_on_and_off_change_only_the_mode_of_the_entry(self) -> None:
        self.assertEqual(
            {"available": True, "on": False, "autostart": "disabled"}, collecting.read()
        )
        self.assertFalse(collecting.write({"on": False})["on"])
        self.assertEqual([], self.wrote, "off creates no autostart entry")

        self.assertTrue(collecting.write({"on": True})["on"])
        self.assertEqual("enabled", collecting.write({"on": False})["autostart"])
        self.assertEqual([("C:\\bin", 9102, True), ("C:\\bin", 9102, False)], self.wrote)

    def test_a_listener_no_launcher_started_touches_nobodys_login(self) -> None:
        os.environ.pop(launcher.LAUNCHER_ENV)
        self.assertFalse(collecting.read()["available"])
        with self.assertRaises(collecting.CollectingError):
            collecting.write({"on": True})
        self.assertEqual([], self.wrote)

    def test_another_programs_entry_is_not_offered(self) -> None:
        self.entry = {"state": "foreign", "collect": False}
        self.assertFalse(collecting.read()["available"])

    def test_only_a_plain_yes_or_no_is_taken(self) -> None:
        for payload in ({}, {"on": 1}, {"on": True, "port": 1}, json.loads('{"on":null}')):
            with self.subTest(payload=payload), self.assertRaises(collecting.CollectingError):
                collecting.write(payload)
        self.assertEqual([], self.wrote)


if __name__ == "__main__":
    unittest.main()
