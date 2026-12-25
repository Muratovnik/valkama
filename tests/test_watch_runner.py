"""The process that runs scripts for conditions: how one run goes, and its heartbeat.

What a registered script brings to whoever waits for it is `test_check_command`'s. The scripts
are harmless stubs run by the interpreter the tests run on.
"""

from __future__ import annotations

import os
import sys
import tempfile
import time
import unittest
from datetime import timedelta
from pathlib import Path
from unittest import mock

from server import processes, watch_runner
from server.ops import doctor
from server.planning import leases, watch_scripts
from tests.test_planning_closing import NOW
from tests.test_planning_watches import Watches

STARTED = "2026-11-17T09:00:00Z"


def ended(pid: int) -> bool:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        running = (
            pid in processes.process_table()
            if sys.platform == "win32"
            else processes.posix_running(pid)
        )
        if not running:
            return True
        time.sleep(0.1)
    return False


class RunTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name)

    def run_script(
        self, body: str, *, timeout: float = 30, allowed: object = lambda: True
    ) -> watch_scripts.Run | None:
        script = self.base / "check.py"
        script.write_text(f"import os, sys, time, subprocess\n{body}\n", encoding="utf-8")
        cache = self.base / "cache"
        cache.mkdir(exist_ok=True)
        return watch_runner.execute(
            [sys.executable, "check.py"],
            str(self.base),
            watch_runner.environment(cache=str(cache)),
            timeout,
            allowed,  # type: ignore[arg-type]
        )

    def child(self) -> tuple[Path, str]:
        """Where a stub writes its child's process id, and the lines that start the child."""

        pid = self.base / "child.pid"
        return pid, (
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'],"
            f" stdout=subprocess.DEVNULL)\nopen({str(pid)!r}, 'w').write(str(child.pid))"
        )

    def test_a_run_says_the_exit_code_or_why_there_is_none(self) -> None:
        self.assertEqual(watch_scripts.Run(0, None, "ok"), self.run_script("print('ok')"))
        self.assertEqual(watch_scripts.Run(3, None, ""), self.run_script("sys.exit(3)"))
        absent = watch_runner.execute(
            [str(self.base / "absent.exe")], str(self.base), {}, 5, lambda: True
        )
        assert absent is not None
        self.assertEqual((None, "start"), (absent.code, absent.failure))

    def test_the_time_limit_ends_the_whole_tree(self) -> None:
        pid, start = self.child()
        started = time.monotonic()
        run = self.run_script(f"{start}\ntime.sleep(60)", timeout=3)
        self.assertLess(time.monotonic() - started, 30)
        self.assertEqual("timeout", run and run.failure)
        self.assertTrue(ended(int(pid.read_text("utf-8"))), "the script's own child lives on")

    def test_a_script_leaves_nothing_running_behind_it(self) -> None:
        pid, start = self.child()
        run = self.run_script(start)
        self.assertEqual(0, run and run.code)
        self.assertTrue(ended(int(pid.read_text("utf-8"))))

    def test_a_script_that_may_not_run_any_longer_is_stopped_and_says_nothing(self) -> None:
        marks = self.base / "marks"
        self.assertIsNone(self.run_script(f"open({str(marks)!r}, 'w')", allowed=lambda: False))
        self.assertFalse(marks.exists(), "it started though it may not")
        pid, start = self.child()

        def until_started() -> bool:
            return not (pid.exists() and pid.read_text("utf-8"))

        started = time.monotonic()
        self.assertIsNone(self.run_script(f"{start}\ntime.sleep(60)", allowed=until_started))
        self.assertLess(time.monotonic() - started, 30)
        self.assertTrue(ended(int(pid.read_text("utf-8"))))

    def test_a_script_gets_no_secret_and_nothing_of_the_shell_that_registered_it(self) -> None:
        own = {"HOME": "of-the-shell"} if sys.platform == "win32" else {}
        given = {
            "PATH": "p",
            "VALKAMA_DB": "s",
            "ANTHROPIC_API_KEY": "s",
            "CLAUDE_CODE_SESSION_ID": "s",
            "GITHUB_TOKEN": "s",
            "PYTHONPATH": "s",
            **own,
        }
        with mock.patch.object(watch_runner, "account_path", lambda: None):
            self.assertEqual(
                {
                    "PATH": "p",
                    "PYTHONDONTWRITEBYTECODE": "1",
                    "PYTHONPYCACHEPREFIX": "empty",
                    "PYTHONIOENCODING": "utf-8",
                },
                watch_runner.environment(cache="empty", given=given),
            )
        with mock.patch.dict(os.environ, {"SOME_TOKEN": "hidden", "VALKAMA_X": "hidden"}):
            run = self.run_script("print(sorted(os.environ))")
        assert run is not None
        self.assertIn("PYTHONIOENCODING", run.output)
        self.assertNotIn("TOKEN", run.output)
        self.assertNotIn("VALKAMA", run.output)

    @unittest.skipUnless(sys.platform == "win32", "the account's PATH is read from Windows")
    def test_the_path_is_the_account_s_whoever_starts_the_script(self) -> None:
        found = [
            watch_runner.environment(cache="empty", given={"Path": path})
            for path in ("C:/one", "C:/two")
        ]
        self.assertEqual(found[0], found[1])
        self.assertIn(r"\system32", found[0]["PATH"].lower())

    def test_the_end_of_the_output_is_kept_with_what_does_not_print_by_its_code(self) -> None:
        run = self.run_script("print('x' * 9000 + 'last \\x1b[31mword')")
        assert run is not None
        self.assertEqual(watch_scripts.OUTPUT_LIMIT, len(run.output))
        self.assertTrue(run.output.endswith("last ⟨U+001B⟩[31mword"))

    def test_what_hides_or_reorders_the_output_is_shown_by_its_code(self) -> None:
        self.assertEqual(
            "a\tb\n⟨U+202E⟩⟨U+200B⟩⟨U+3164⟩⟨U+0301⟩⟨U+05D0⟩⟨U+27E8⟩ж",
            watch_scripts.visible("a\tb\n\u202e\u200b\u3164\u0301\u05d0\u27e8ж"),
        )


class RunnerTests(Watches):
    def setUp(self) -> None:
        super().setUp()
        self.now = NOW
        clock = mock.patch.object(leases, "utc_now", lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)

    def waits_for_a_script(self, *, next_check: str | None) -> None:
        """A watch on alpha that waits for a script, as a build that runs them stores one."""

        watch = self.watch(on="signal", signal="built")
        self.conn.execute(
            "UPDATE work_item_watches SET condition = 'script', next_check_at = ?, params ="
            ' \'{"argv":["python","check.py"],"cwd":"C:/work","every_minutes":15,'
            '"timeout_seconds":60}\' WHERE watch_id = ?',
            (next_check, watch["watch_id"]),
        )
        self.conn.commit()

    def test_a_stopped_runner_is_told_only_while_a_script_waits_to_run(self) -> None:
        self.assertEqual([], doctor._watch_runner_check())
        # One an earlier build left has no run to come, so nobody is missing.
        self.waits_for_a_script(next_check=None)
        self.now += timedelta(hours=1)
        watch_runner.one_pass(self.conn, STARTED)
        self.assertEqual([], doctor._watch_runner_check())
        self.assertIsNone(watch_scripts.runner(self.conn).passed_at)

        self.waits_for_a_script(next_check="2026-11-17T12:00:00Z")
        self.assertEqual("ok", doctor._watch_runner_check()[0]["status"], "just set")
        watch_runner.one_pass(self.conn, STARTED)
        passed = self.now.strftime("%Y-%m-%dT%H:%M:%SZ")
        self.assertEqual(passed, watch_scripts.runner(self.conn).passed_at)
        self.now += timedelta(minutes=6)
        (check,) = doctor._watch_runner_check()
        self.assertEqual(
            ("warn", "watch-runner-stopped"), (check["status"], check["presentation"]["code"])
        )
        self.assertIn(passed, check["detail"])
        watch_runner.one_pass(self.conn, STARTED)
        self.assertEqual("ok", doctor._watch_runner_check()[0]["status"])


if __name__ == "__main__":
    unittest.main()
