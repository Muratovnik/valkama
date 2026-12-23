"""A browser run is kept off the person's clipboard. No test here copies anything."""

from __future__ import annotations

import _thread
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

from server import processes
from tests import browser_clipboard

#: Writes down the window station of the process that runs it, which is whose clipboard it has.
_STATION = """
import ctypes, os
from ctypes import wintypes
user = ctypes.WinDLL("user32")
user.GetProcessWindowStation.restype = wintypes.HANDLE
user.GetUserObjectInformationW.argtypes = [
    wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD, wintypes.LPVOID
]
name = ctypes.create_unicode_buffer(256)
user.GetUserObjectInformationW(user.GetProcessWindowStation(), 2, name, 512, None)
with open(os.environ["SAID"], "a") as said:
    print(name.value, file=said)
"""


class SelectionTests(unittest.TestCase):
    def test_test_invocations_run_apart_and_listing_and_other_commands_do_not(self) -> None:
        direct = ["node", "node_modules/@playwright/test/cli.js", "test"]
        npx = ["node", "node_modules/npm/bin/npx-cli.js", "playwright", "test"]
        for command in (direct, npx):
            with self.subTest(command=command):
                self.assertTrue(browser_clipboard.runs_tests(command))
                self.assertFalse(browser_clipboard.runs_tests([*command, "--list"]))
        self.assertFalse(browser_clipboard.runs_tests(["node", "node_modules/test/cli.js", "test"]))
        self.assertFalse(browser_clipboard.runs_tests(["node", "npx-cli.js", "vitest", "test"]))


@unittest.skipUnless(sys.platform == "win32", "Windows keeps a clipboard for each station")
class RunTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.said = Path(directory.name) / "said"

    def run_apart(self, script: str) -> int:
        return browser_clipboard.run(
            [sys.executable, "-c", script], {**os.environ, "SAID": str(self.said)}
        )

    def test_the_run_and_what_it_starts_have_a_clipboard_apart_from_the_persons(self) -> None:
        below = "import subprocess, sys; sys.exit(subprocess.call([sys.executable, '-c', {!r}]))"
        self.assertEqual(self.run_apart(_STATION + below.format(_STATION)), 0)
        run, started = self.said.read_text().split()
        self.assertEqual(run, started)
        self.assertNotEqual(run, "WinSta0")

    def test_the_exit_code_is_the_commands(self) -> None:
        self.assertEqual(self.run_apart("raise SystemExit(7)"), 7)

    def test_an_interrupted_run_leaves_no_process(self) -> None:
        def interrupt() -> None:
            deadline = time.monotonic() + 30
            while not self.said.exists() and time.monotonic() < deadline:
                time.sleep(0.05)
            _thread.interrupt_main()

        threading.Thread(target=interrupt, daemon=True).start()
        with self.assertRaises(KeyboardInterrupt):
            self.run_apart(
                "import os, time; part = os.environ['SAID'] + '.part'; f = open(part, 'w');"
                " f.write(str(os.getpid())); f.close();"
                " os.rename(part, os.environ['SAID']); time.sleep(60)"
            )
        pid = int(self.said.read_text())
        deadline = time.monotonic() + 10
        while pid in processes.process_table():
            self.assertLess(time.monotonic(), deadline, "the process still runs")
            time.sleep(0.05)


if __name__ == "__main__":
    unittest.main()
