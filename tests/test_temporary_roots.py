"""`tests/temporary_roots.py`: no run leaves its files in the temporary directory.

Each case runs real processes over a temporary directory of its own, since what is
protected is what stays on the disk after a process has ended, killed or not.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from collections.abc import Callable
from pathlib import Path

from tests import temporary_roots

ROOT = Path(__file__).resolve().parents[1]

#: A process that makes a suite's directory, says so and waits to be killed.
WAITS = "import tests, time; print('ready', flush=True); time.sleep(60)"

#: A run of one test that opens a file in `TEMP` in a child outliving it, or leaves a
#: plain directory there, and says how the run ended.
LEAVES = """
import subprocess, sys, tempfile, unittest
from pathlib import Path
import tests
from tests import temporary_roots

temporary_roots.REMOVE_SECONDS = 0.5
HOLD = "import sys, time; f = open(sys.argv[1], 'w'); print('open', flush=True); time.sleep(60)"
held = []

class Leaves(unittest.TestCase):
    def test_it(self):
        directory = Path(tempfile.mkdtemp(prefix="left-"))
        (directory / "plain.txt").write_text("x")
        if sys.argv[1] == "held":
            command = [sys.executable, "-c", HOLD, str(directory / "held.txt")]
            held.append(subprocess.Popen(command, stdout=subprocess.PIPE))
            held[0].stdout.readline()

suite = unittest.defaultTestLoader.loadTestsFromTestCase(Leaves)
result = unittest.TextTestRunner(stream=sys.stdout).run(suite)
for child in held:
    child.kill()
    child.communicate()
sys.exit(not result.wasSuccessful())
"""

#: `tests/parallel.py`'s run of the one module `held_suite.test_waits` of the directory given.
RUNS = """
import sys
from pathlib import Path
from tests import parallel
parallel.run(["held_suite.test_waits"], 1, cwd=Path(sys.argv[1]), durations=None, say=print)
"""

MODULE = """
import os, time, unittest
from pathlib import Path

class Waits(unittest.TestCase):
    def test_it(self):
        Path("started.tmp").write_text(str(os.getpid()))
        os.replace("started.tmp", "started")
        time.sleep(60)
"""


class TemporaryRootTests(unittest.TestCase):
    def setUp(self) -> None:
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="vk-roots-")))
        self.temp = self.base / "temp"
        self.temp.mkdir()
        self.environment = {
            **os.environ,
            **dict.fromkeys(("TEMP", "TMP", "TMPDIR"), str(self.temp)),
            "PYTHONPATH": str(ROOT),
        }

    def start(self, source: str, *arguments: str) -> subprocess.Popen[bytes]:
        process = subprocess.Popen(
            [sys.executable, "-c", source, *arguments],
            cwd=self.base,
            env=self.environment,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
        )
        assert process.stdout is not None
        self.addCleanup(process.stdout.close)
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        return process

    def ready(self) -> subprocess.Popen[bytes]:
        process = self.start(WAITS)
        assert process.stdout is not None
        self.assertEqual(b"ready", process.stdout.readline().strip())
        return process

    def names(self) -> list[str]:
        return sorted(entry.name for entry in self.temp.iterdir())

    def swept(self, holds: Callable[[], bool]) -> None:
        """Sweep until `holds`: a killed process takes a moment to let its files go."""

        def look() -> bool:
            temporary_roots.sweep(self.temp)
            return holds()

        self.assertTrue(_within(10, look), f"left: {self.names()}")

    def test_a_killed_process_s_directory_goes_at_the_next_run_and_a_live_one_s_stays(self) -> None:
        killed = self.ready()
        [dead] = self.names()
        # What nobody owns by a lock is not ours to remove: an earlier version's
        # directory, one just being made, and another program's.
        (self.temp / f"{temporary_roots.SUITE}no-lock").mkdir()
        making = self.temp / f"{temporary_roots.SUITE}in-the-making"
        making.mkdir()
        (making / temporary_roots.OWNER).write_bytes(b"1")
        (self.temp / "valkama-tests-earlier").mkdir()
        foreign = self.temp / "foreign"
        foreign.mkdir()
        (foreign / temporary_roots.OWNER).write_bytes(temporary_roots._HELD)
        others = {name for name in self.names() if name != dead}
        live = self.ready()
        [alive] = set(self.names()) - others - {dead}
        self.assertIn(dead, self.names(), "a directory whose process runs was taken")

        killed.kill()
        killed.wait()
        self.swept(lambda: dead not in self.names())

        self.assertIsNone(live.poll())
        self.assertEqual(sorted({*others, alive}), self.names())

    def test_a_process_that_ends_by_itself_leaves_nothing(self) -> None:
        process = self.start("import tests")
        process.communicate()

        self.assertEqual(0, process.returncode)
        self.assertEqual([], self.names())

    def test_what_a_test_left_in_temp_is_removed_when_the_run_ends(self) -> None:
        process = self.start(LEAVES, "plain")
        said, _ = process.communicate()

        self.assertEqual(0, process.returncode, said.decode())
        self.assertEqual([], self.names())

    @unittest.skipUnless(sys.platform == "win32", "elsewhere an open file can be deleted")
    def test_what_cannot_be_removed_after_the_last_test_fails_the_run_by_name(self) -> None:
        process = self.start(LEAVES, "held")
        said = process.communicate()[0].decode()

        self.assertEqual(1, process.returncode, said)
        self.assertIn("the end of the run", said)
        self.assertRegex(said, r"could not be removed .* left-\w+, in ")
        # Its child has ended since, so the process removed the directory after all.
        self.assertEqual([], self.names())

    @unittest.skipUnless(sys.platform == "win32", "elsewhere a killed run's workers outlive it")
    def test_a_killed_parallel_run_takes_its_workers_along_and_the_next_run_its_files(
        self,
    ) -> None:
        package = self.base / "held_suite"
        package.mkdir()
        (package / "__init__.py").touch()
        (package / "test_waits.py").write_text(textwrap.dedent(MODULE), encoding="utf-8")
        run = self.start(RUNS, str(self.base))
        started = self.base / "started"
        self.assertTrue(_within(60, started.exists), "the worker never ran its test")
        self.assertTrue([name for name in self.names() if name.startswith("valkama-parallel-")])

        run.kill()
        run.wait()
        # The worker held files there; ended with the run, it holds them no more.
        self.swept(lambda: not self.names())


def _within(seconds: float, holds: Callable[[], bool]) -> bool:
    deadline = time.monotonic() + seconds
    while not holds():
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.1)
    return True


if __name__ == "__main__":
    unittest.main()
