"""Whether a process knows the installed command it belongs to, in each way it is started.

What an answer names and what the maintenance starts go through the launcher, so these start a
launcher whose release is this tree as a client does, by its shim and with nothing told in the
environment: a test that sets `VALKAMA_LAUNCHER_DIR` itself passes where no session has it.
"""

from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
import time
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

from server import launcher, mcp_front, own_command, processes, store
from tests.test_check_command import Scripts
from tests.test_mcp_surface import META
from tests.test_planning_closing import AS_B


def install(root: Path) -> None:
    """A launcher in `root` whose release is this tree."""

    python = Path(getattr(sys, "_base_executable", sys.executable))
    source = launcher.source_script()
    command, mode = launcher._command_bytes(os.name, python)
    files = {launcher.command_name(): command, launcher.SHIM_NAME: launcher._shim_bytes(source)}
    for name, data in files.items():
        (root / name).write_bytes(data)
        (root / name).chmod(mode)
    manifest = {
        "schema_version": launcher.SCHEMA_VERSION,
        "platform": os.name,
        "source_script": str(source),
        "revision": "a" * 40,
        "checkout": str(source.parent),
        "python": str(python),
        "files": {name: launcher._sha256(data) for name, data in files.items()},
    }
    (root / launcher.MANIFEST_NAME).write_text(json.dumps(manifest), encoding="utf-8")


class SessionTests(Scripts):
    """A client's session: the shim, the front it becomes and the server behind it."""

    def setUp(self) -> None:
        super().setUp()
        self.now = datetime.now(UTC).replace(microsecond=0)
        # The shim names its folder in full, and TEMP may stand under a short Windows name.
        self.place = self.base.resolve() / "bin"
        self.place.mkdir()
        install(self.place)
        told = (launcher.LAUNCHER_ENV, launcher.COMMAND_ENV)
        environ = {name: value for name, value in os.environ.items() if name not in told}
        self.session = subprocess.Popen(
            [sys.executable, str(self.place / launcher.SHIM_NAME), "mcp"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=environ,
            creationflags=processes.NO_WINDOW,
        )
        self.addCleanup(self.end)

    def end(self) -> None:
        with contextlib.suppress(subprocess.TimeoutExpired):
            self.session.communicate(timeout=30)
        self.session.kill()

    def call(self, **arguments: object) -> str:
        assert self.session.stdin is not None and self.session.stdout is not None
        message = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "_meta": {**META, **AS_B},
                "name": "apply_work_item_changes",
                "arguments": arguments,
            },
        }
        self.session.stdin.write(json.dumps(message).encode() + b"\n")
        self.session.stdin.flush()
        answer = json.loads(self.session.stdout.readline())
        return str(answer["result"]["content"][0]["text"])

    def test_its_answers_name_the_launcher_and_not_the_release(self) -> None:
        said = self.call(id=self.alpha, watch={"on": "script", "check": "none"})
        command = own_command._named(str(self.place / launcher.command_name()))
        self.assertIn(f"{command} check add", said)
        sent = json.loads(self.call(id=self.alpha, watch={"on": "signal", "signal": "built"}))
        send = sent["applied"]["watch"]["send"]
        self.assertEqual(f"{command} signal {self.alpha} built", send["command"])
        self.assertTrue(os.path.samefile(self.place / launcher.SHIM_NAME, send["argv"][1]))

    @unittest.skipUnless(sys.platform == "win32", "the runner is Windows' alone")
    def test_it_starts_the_process_that_runs_scripts_with_no_interface_open(self) -> None:
        self.waits(self.add())
        self.conn.commit()
        deadline = time.monotonic() + 60
        while (found := self.runner()) is None and time.monotonic() < deadline:
            time.sleep(0.2)
        assert found is not None, "no runner came"
        self.end()
        self.assertEqual(0, self.stop(found), "it ended with the session")

    def runner(self) -> int | None:
        row = self.conn.execute("SELECT process_id FROM watch_runner").fetchone()
        return None if row is None else int(row[0])

    def stop(self, pid: int) -> int:
        """End the process; not 0 where there is none."""

        ended = ["taskkill", "/F", "/PID", str(pid)]
        return subprocess.run(ended, capture_output=True, check=False).returncode


class DirectoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.told: dict[str, str] = {launcher.LAUNCHER_ENV: "", launcher.COMMAND_ENV: ""}

    def directory(self, **told: str) -> str | None:
        with mock.patch.dict(os.environ, {**self.told, **told}):
            return own_command.directory()

    def test_a_server_behind_a_front_is_told_under_a_name_of_its_own(self) -> None:
        told = mcp_front.backend_environment({launcher.LAUNCHER_ENV: "C:/launcher"})
        self.assertNotIn(launcher.LAUNCHER_ENV, told)
        self.assertEqual("C:/launcher", self.directory(**told))
        stale = mcp_front.backend_environment({launcher.COMMAND_ENV: "C:/another"})
        self.assertNotIn(launcher.COMMAND_ENV, stale)

    def test_a_hook_finds_it_on_its_own_command_line(self) -> None:
        shim = os.path.abspath(os.path.join("bin", launcher.SHIM_NAME))
        with mock.patch.object(sys, "orig_argv", ["python", shim, "hook", "claude"]):
            self.assertEqual(os.path.dirname(shim), self.directory())

    def test_behind_a_front_that_tells_nothing_the_usual_launcher_counts_where_it_names_this(
        self,
    ) -> None:
        self.assertIsNone(self.directory(), "a checkout's own run")
        place = Path(store.data_root()).parent / "usual"
        place.mkdir(exist_ok=True)
        with mock.patch.object(launcher, "default_directory", lambda: place):
            self.assertIsNone(self.directory(), "nothing is installed")
            install(place)
            self.assertEqual(str(place), self.directory())
            with mock.patch.object(launcher, "source_script", lambda: place / "valkama.py"):
                self.assertIsNone(self.directory(), "it names another release")


if __name__ == "__main__":
    unittest.main()
