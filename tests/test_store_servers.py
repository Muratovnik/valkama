"""Clearing a store of its servers before a migration: whose process is stopped, and whose is not."""

from __future__ import annotations

import contextlib
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from server import store_servers
from server.telemetry import liveness

#: The interpreter itself: a virtual environment's python.exe on Windows starts it as a child.
BASE_PYTHON = getattr(sys, "_base_executable", sys.executable)
PYTHON = r"C:\Python\python.exe"

#: A process with the store open, or beside it without opening it, until it is stopped.
SCRIPT = """
import sqlite3, sys, time
if sys.argv[2] != "-":
    held = sqlite3.connect(sys.argv[2])
    held.execute("SELECT * FROM sqlite_schema").fetchall()
print("ready", flush=True)
time.sleep(60)
"""


class RoleTests(unittest.TestCase):
    def test_only_a_python_running_our_script_as_a_server_is_one(self) -> None:
        launcher = r"C:\Local\Valkama\bin\valkama-launcher.py"
        release = r"C:\Local\Valkama\releases\abc\valkama.py"
        for expected, program, arguments in (
            ("mcp", PYTHON, [PYTHON, release, "mcp"]),
            ("http", r"C:\Python\pythonw.exe", [PYTHON, "-B", launcher, "serve", "--on-demand"]),
            ("watch-runner", PYTHON, [PYTHON, launcher, "watch-runner", "--at-login"]),
            ("command", PYTHON, [PYTHON, launcher, "hook", "claude", "stop"]),
            ("command", PYTHON, [PYTHON, release]),
            ("other", r"C:\Apps\sqlite-browser.exe", ["sqlite-browser.exe", release, "mcp"]),
            ("other", PYTHON, [PYTHON, r"C:\work\copy.py", release, "mcp"]),
            ("other", PYTHON, [PYTHON]),
        ):
            with self.subTest(arguments=arguments):
                self.assertEqual(expected, store_servers.role(program, arguments))


@unittest.skipUnless(sys.platform == "win32", "the holders are read from Windows")
class ClearTests(unittest.TestCase):
    def setUp(self) -> None:
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True)))
        self.path = str(self.home / "made-up.sqlite3")
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.executescript(
                "CREATE TABLE executions(status TEXT);"
                "INSERT INTO executions VALUES ('running'), ('complete');"
            )
        for name in ("valkama.py", "valkama-launcher.py", "reader.py"):
            (self.home / name).write_text(SCRIPT, encoding="utf-8")
        for name, seconds in (("STRANGER_SECONDS", 0.5), ("QUIET_LIMIT_SECONDS", 20.0)):
            self.enterContext(mock.patch.object(store_servers, name, seconds))
        self.enterContext(mock.patch.object(liveness, "BREAK_SECONDS", 2.0))

    def start(self, script: str, role: str, held: str) -> subprocess.Popen[bytes]:
        process = subprocess.Popen(
            [BASE_PYTHON, str(self.home / script), role, held], stdout=subprocess.PIPE
        )
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        assert process.stdout is not None
        self.addCleanup(process.stdout.close)
        self.assertEqual(b"ready", process.stdout.readline().strip())
        return process

    def test_a_server_is_stopped_the_clients_front_stays_and_the_quiet_time_is_kept(self) -> None:
        front = self.start("valkama-launcher.py", "mcp", "-")
        server = self.start("valkama.py", "mcp", self.path)
        ticked = float(int(time.time()))  # an interval is kept to the whole second
        liveness.tick(self.path, ticked)
        said: list[str] = []
        answer = store_servers.clear(self.path, said.append)
        self.assertGreaterEqual(time.time() - ticked, 2.0)
        self.assertEqual(["mcp"], [row["role"] for row in answer["stopped"]])  # type: ignore[attr-defined]
        self.assertIn("stopped the MCP server", said[0])
        self.assertIsNotNone(server.wait(timeout=10))
        self.assertIsNone(front.poll())
        self.assertEqual([], store_servers.holders(self.path))

    def test_a_program_that_is_not_ours_is_named_and_no_server_is_stopped(self) -> None:
        server = self.start("valkama.py", "mcp", self.path)
        stranger = self.start("reader.py", "mcp", self.path)
        with self.assertRaisesRegex(store_servers.NotClearedError, "not a Valkama server"):
            store_servers.clear(self.path, lambda _line: None)
        self.assertEqual((None, None), (server.poll(), stranger.poll()))

    def test_a_listener_with_an_agent_at_work_is_left_running(self) -> None:
        listener = self.start("valkama.py", "serve", self.path)
        with self.assertRaisesRegex(store_servers.NotClearedError, r"1 agent\(s\)"):
            store_servers.clear(self.path, lambda _line: None)
        self.assertIsNone(listener.poll())

    def test_a_process_that_took_the_number_since_is_not_stopped(self) -> None:
        server = self.start("valkama.py", "mcp", self.path)
        [holder] = store_servers.holders(self.path)
        self.assertNotEqual(os.getpid(), holder.pid)
        self.assertFalse(store_servers._stop(holder._replace(started="another start")))
        self.assertIsNone(server.poll())
