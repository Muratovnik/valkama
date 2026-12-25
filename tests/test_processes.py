"""Process trees: the one `contained` starts and ends, and the one a stop ends.

`processes.contained` runs a command in a tree that ends with its block, and on
Windows with its caller however that caller dies: a gate step that outlived its
gate once kept writing into the tree the next run read. The tests here start
every process they look at and stop only those.

`processes.stop_process_tree` kills the child's process group on POSIX. That
group is the child's own tree only when the child was started in a session of
its own; a child left in the caller's group shares it with the caller, and
killing it once took the stdio front and the client that started it down too.
On Windows it ends the Job Object of a `processes.TreeProcess`, which holds its
members by process rather than by number.
"""

from __future__ import annotations

import contextlib
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from server import processes

ROOT = Path(__file__).resolve().parents[1]
SLEEPER = "import time; time.sleep(30)"
PARENT = (
    "import subprocess, sys, time\n"
    f"child = subprocess.Popen([sys.executable, '-c', {SLEEPER!r}])\n"
    "print(child.pid, flush=True)\n"
    "time.sleep(30)\n"
)
#: Starts a sleeper with no pipe of its own, says its number and exits: what a
#: step that leaks a process does.
LEAVER = (
    "import subprocess, sys\n"
    f"child = subprocess.Popen([sys.executable, '-c', {SLEEPER!r}],"
    " stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)\n"
    "print(child.pid, flush=True)\n"
)
#: A gate in small: it runs, through `contained`, a step that starts a sleeper
#: and stays, and says both numbers.
GATE = (
    "import subprocess, sys\n"
    f"sys.path.insert(0, {str(ROOT)!r})\n"
    "from server import processes\n"
    f"step = {PARENT!r}\n"
    "with processes.contained([sys.executable, '-c', step], stdout=subprocess.PIPE) as child:\n"
    "    grandchild = child.stdout.readline().decode().strip()\n"
    "    print(child.pid, grandchild, flush=True)\n"
    "    child.wait()\n"
)
#: Inside a job, a step that makes a job of its own for one child, as the
#: heavy-process gate does, and starts another with `CREATE_BREAKAWAY_FROM_JOB`.
NESTING = (
    "import subprocess, sys\n"
    f"sys.path.insert(0, {str(ROOT)!r})\n"
    "from server import processes\n"
    "with processes.contained([sys.executable, '-c', 'print(7)'], stdout=subprocess.PIPE) as inner:\n"
    "    said = inner.stdout.read().strip()\n"
    "    assert inner.wait() == 0 and said == b'7', said\n"
    f"left = subprocess.Popen([sys.executable, '-c', {SLEEPER!r}], creationflags=0x01000000)\n"
    "print(left.pid, flush=True)\n"
)
#: Starts a sleeper that leaves the job at its own request (`CREATE_BREAKAWAY_FROM_JOB`).
BREAKER = (
    "import subprocess, sys, time\n"
    f"child = subprocess.Popen([sys.executable, '-c', {SLEEPER!r}], creationflags=0x01000000)\n"
    "print(child.pid, flush=True)\n"
    "time.sleep(30)\n"
)
#: Starts a sleeper as the tray and the detached starts do, says its number and stays.
OUTSIDE = (
    "import sys, time\n"
    f"sys.path.insert(0, {str(ROOT)!r})\n"
    "from server import processes\n"
    f"child = processes.start_detached_process([sys.executable, '-c', {SLEEPER!r}], cwd='.')\n"
    "print(child.pid, flush=True)\n"
    "time.sleep(30)\n"
)
#: Inside a job, stops a tree of its own with a sleeper in it, and says the stop's
#: answer and whether the sleeper, held by a handle from before the stop, has ended.
NESTED_STOP = (
    "import _winapi, subprocess, sys\n"
    f"sys.path.insert(0, {str(ROOT)!r})\n"
    "from server import processes\n"
    f"tree = processes.TreeProcess([sys.executable, '-c', {PARENT!r}], stdout=subprocess.PIPE)\n"
    "sleeper = _winapi.OpenProcess(0x00100000, False, int(tree.stdout.readline()))\n"
    "stopped = processes.stop_process_tree(tree, wait_timeout=10)\n"
    "print(stopped, _winapi.WaitForSingleObject(sleeper, 0) == 0, flush=True)\n"
)
#: Starts a sleeper as a tree of its own, says its number and stays.
OWNER = (
    "import sys, time\n"
    f"sys.path.insert(0, {str(ROOT)!r})\n"
    "from server import processes\n"
    f"tree = processes.TreeProcess([sys.executable, '-c', {SLEEPER!r}])\n"
    "print(tree.pid, flush=True)\n"
    "time.sleep(30)\n"
)
#: How long a killed tree may take to go.
GONE_SECONDS = 10.0


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)  # signal 0 asks; it delivers nothing
    except OSError:
        return False
    return True


class Held:
    """A process this test started, held by a handle so its number cannot be reused.

    Windows only. Ending it is the cleanup of a test whose tree survived.
    """

    def __init__(self, pid: int) -> None:
        import _winapi

        self._winapi = _winapi
        self.pid = pid
        # SYNCHRONIZE | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION
        self.handle = _winapi.OpenProcess(0x00100000 | 0x0001 | 0x1000, False, pid)

    def gone_within(self, seconds: float) -> bool:
        return self._winapi.WaitForSingleObject(self.handle, int(seconds * 1000)) == 0

    def end(self) -> None:
        if not self.gone_within(0):
            self._winapi.TerminateProcess(self.handle, 1)
        self._winapi.CloseHandle(self.handle)


def gone_within(pid: int, seconds: float) -> bool:
    deadline = time.monotonic() + seconds
    while alive(pid):
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.05)
    return True


def end_sleeper(pid: int) -> None:
    """End a sleeper a failing test left running; a number that has ended is left.

    SIGTERM on Windows is TerminateProcess, so one call serves both platforms.
    """
    with contextlib.suppress(OSError):
        os.kill(pid, signal.SIGTERM)


class ContainedTests(unittest.TestCase):
    def hold(self, pid: int) -> Held:
        held = Held(pid)
        self.addCleanup(held.end)
        return held

    def test_what_the_child_leaves_running_ends_with_the_block(self) -> None:
        with processes.contained([sys.executable, "-c", LEAVER], stdout=subprocess.PIPE) as child:
            assert child.stdout is not None
            left = int(child.stdout.readline())
            # Ended at cleanup only while it was last seen running: a failing test must
            # not leave it, and nothing is killed by a number that has ended.
            seen_running = {"last": sys.platform != "win32"}
            self.addCleanup(lambda: seen_running["last"] and end_sleeper(left))
            child.stdout.close()
            self.assertEqual(0, child.wait())
            if sys.platform == "win32":
                held = self.hold(left)
                self.assertFalse(held.gone_within(0), "the sleeper ended before the block did")
            else:
                seen_running["last"] = alive(left)
                self.assertTrue(seen_running["last"], "the sleeper ended before the block did")

        if sys.platform == "win32":
            self.assertTrue(held.gone_within(GONE_SECONDS), "the sleeper outlived the block")
        else:
            seen_running["last"] = not gone_within(left, GONE_SECONDS)
            self.assertFalse(seen_running["last"], "the sleeper outlived the block")

    def test_the_child_runs_with_what_it_was_given_and_says_its_exit_code(self) -> None:
        with tempfile.TemporaryDirectory(prefix="vk-proc-") as directory:
            log = Path(directory) / "out.log"
            with (
                log.open("wb") as output,
                processes.contained(
                    [sys.executable, "-c", "import os, sys; print(os.getcwd()); sys.exit(3)"],
                    cwd=directory,
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=subprocess.STDOUT,
                ) as child,
            ):
                code = child.wait()
            said = log.read_text(encoding="utf-8").strip()

        self.assertEqual(3, code)
        self.assertEqual(os.path.normcase(directory), os.path.normcase(said))

    def test_a_caller_s_own_creation_flags_are_taken(self) -> None:
        # The gate passes its no-window flag itself; the block adds its own on top,
        # on every platform, rather than naming the keyword a second time.
        with processes.contained(
            [sys.executable, "-c", "raise SystemExit(4)"],
            stdin=subprocess.DEVNULL,
            creationflags=processes.NO_WINDOW,
        ) as child:
            code = child.wait()

        self.assertEqual(4, code)

    @unittest.skipUnless(sys.platform == "win32", "a Job Object is a Windows object")
    def test_the_tree_ends_when_the_process_holding_it_is_killed_hard(self) -> None:
        gate = subprocess.Popen([sys.executable, "-c", GATE], stdout=subprocess.PIPE)
        self.addCleanup(gate.wait, GONE_SECONDS)
        self.addCleanup(gate.kill)
        assert gate.stdout is not None
        self.addCleanup(gate.stdout.close)
        step, left = (int(number) for number in gate.stdout.readline().split())
        tree = [self.hold(step), self.hold(left)]
        self.assertFalse(tree[1].gone_within(0), "the sleeper ended before the gate did")

        gate.kill()  # TerminateProcess: the gate runs no code of its own after it
        gate.wait(timeout=GONE_SECONDS)
        started = time.monotonic()
        survivors = [held for held in tree if not held.gone_within(GONE_SECONDS)]

        self.assertEqual([], survivors, "the step's tree outlived its gate")
        self.assertLess(time.monotonic() - started, GONE_SECONDS)

    @unittest.skipUnless(sys.platform == "win32", "a Job Object is a Windows object")
    def test_a_child_cannot_leave_a_job_that_forbids_breakaway(self) -> None:
        # Windows can refuse creation or start the child inside the job.
        attempt = (
            "import subprocess, sys\n"
            "try:\n"
            f"    child = subprocess.Popen([sys.executable, '-c', {SLEEPER!r}], creationflags=0x01000000)\n"
            "except PermissionError as error:\n"
            "    if error.winerror != 5:\n"
            "        raise\n"
            "    print('denied')\n"
            "else:\n"
            "    print(child.pid)\n"
        )
        with processes.contained(
            [sys.executable, "-c", attempt], allow_breakaway=False, stdout=subprocess.PIPE
        ) as child:
            assert child.stdout is not None
            line = child.stdout.readline().strip()
            child.stdout.close()
            self.assertEqual(0, child.wait())
            if line == b"denied":
                return
            held = self.hold(int(line))
            self.assertFalse(held.gone_within(0), "the child ended before the job closed")
        self.assertTrue(held.gone_within(GONE_SECONDS), "the child left the job")

    @unittest.skipUnless(sys.platform == "win32", "a Job Object is a Windows object")
    def test_a_job_inside_and_a_child_that_breaks_away_still_start(self) -> None:
        with processes.contained([sys.executable, "-c", NESTING], stdout=subprocess.PIPE) as child:
            assert child.stdout is not None
            line = child.stdout.readline()
            child.stdout.close()
            self.assertEqual(0, child.wait(), "the step could not start its children")
        away = self.hold(int(line))

        # It left the job at its own request, so the job's end does not reach it.
        self.assertFalse(away.gone_within(0.5), "a child that broke away was ended with the job")

    @unittest.skipUnless(sys.platform == "win32", "a Job Object is a Windows object")
    def test_a_detached_start_outlives_the_job_unless_the_job_forbids_it(self) -> None:
        for allowed in (True, False):
            with self.subTest(allow_breakaway=allowed):
                with processes.contained(
                    [sys.executable, "-c", OUTSIDE],
                    allow_breakaway=allowed,
                    stdout=subprocess.PIPE,
                ) as caller:
                    assert caller.stdout is not None
                    away = Held(int(caller.stdout.readline()))
                    self.addCleanup(away.end)
                    caller.stdout.close()

                if allowed:
                    self.assertFalse(away.gone_within(0.5), "it ended with its caller's job")
                else:
                    self.assertTrue(away.gone_within(GONE_SECONDS), "it started, inside the job")

    @unittest.skipUnless(sys.platform == "win32", "a Job Object is a Windows object")
    def test_a_child_the_job_cannot_take_never_runs_and_is_not_left(self) -> None:
        real_take = processes._Job.take
        taken: list[Held] = []

        def refused(job, pid: int) -> None:
            import _winapi

            taken.append(self.hold(pid))
            # A handle that is not a job's, so the assignment is refused for real.
            job_handle, job._handle = job._handle, _winapi.GetCurrentProcess()
            try:
                real_take(job, pid)
            finally:
                job._handle = job_handle

        with tempfile.TemporaryDirectory(prefix="vk-proc-") as directory:
            marker = Path(directory) / "ran"
            source = f"open({str(marker)!r}, 'w').close()"
            with (
                mock.patch.object(processes._Job, "take", refused),
                self.assertRaises(OSError) as raised,
                processes.contained([sys.executable, "-c", source]),
            ):
                self.fail("the block ran with the child outside the job")

            self.assertIn("AssignProcessToJobObject", str(raised.exception))
            self.assertEqual(1, len(taken))
            self.assertTrue(
                taken[0].gone_within(GONE_SECONDS), "the refused child was left running"
            )
            self.assertFalse(marker.exists(), "the refused child ran")

    @unittest.skipUnless(sys.platform == "win32", "a Job Object is a Windows object")
    def test_a_child_whose_job_cannot_be_opened_is_ended_and_not_left_suspended(self) -> None:
        # `take` fails before it touches the child: only `TreeProcess` can end it.
        taken: list[Held] = []

        def refused(job, pid: int) -> None:  # noqa: ARG001
            taken.append(self.hold(pid))
            raise OSError(5, "OpenProcess refused")

        with tempfile.TemporaryDirectory(prefix="vk-proc-") as directory:
            marker = Path(directory) / "ran"
            source = f"open({str(marker)!r}, 'w').close()"
            with (
                mock.patch.object(processes._Job, "take", refused),
                self.assertRaises(OSError),
                processes.contained([sys.executable, "-c", source]),
            ):
                self.fail("the block ran with the child not in the job")

            self.assertEqual(1, len(taken))
            # Without the kill the child stays suspended for good.
            self.assertTrue(taken[0].gone_within(GONE_SECONDS), "the suspended child was left")
            self.assertFalse(marker.exists(), "the suspended child ran")


@unittest.skipUnless(sys.platform == "win32", "a Job Object is a Windows object")
class MachineTests(unittest.TestCase):
    @unittest.skipUnless(sys.platform in ("win32", "linux"), "no other system is asked")
    def test_the_machine_started_once_and_before_this_process(self) -> None:
        first = processes.machine_started()
        time.sleep(0.2)
        second = processes.machine_started()
        assert first is not None and second is not None
        self.assertLess(first, time.time() - time.process_time())
        # Were it the uptime, or milliseconds read as seconds, the two would part.
        self.assertAlmostEqual(first, second, delta=0.1)
        self.assertGreater(first, time.time() - 10 * 365 * 86400)


class TreeStopTests(unittest.TestCase):
    """`stop_process_tree` ends a `TreeProcess` by its job, and answers by what is left in it."""

    def hold(self, pid: int) -> Held:
        held = Held(pid)
        self.addCleanup(held.end)
        return held

    def start(self, source: str, **options: Any) -> tuple[subprocess.Popen, Held]:
        """A child running `source`, and the process whose number it prints first, held."""

        child = processes.TreeProcess(
            [sys.executable, "-c", source], stdout=subprocess.PIPE, **options
        )
        # Cleanups run last in first out: this reap runs after the ends below.
        self.addCleanup(child.wait, GONE_SECONDS)
        self.addCleanup(lambda: child.poll() is None and child.kill())
        assert child.stdout is not None
        self.addCleanup(child.stdout.close)
        return child, self.hold(int(child.stdout.readline()))

    def test_a_tree_with_a_grandchild_stops_whole(self) -> None:
        child, grandchild = self.start(PARENT)
        held_child = self.hold(child.pid)

        stopped = processes.stop_process_tree(child, wait_timeout=GONE_SECONDS)

        self.assertTrue(stopped)
        self.assertEqual([True, True], [held.gone_within(0) for held in (held_child, grandchild)])
        self.assertIsNotNone(child.poll(), "the stop returned before its child was reaped")

    def test_what_an_ended_root_left_is_stopped_and_no_process_outside_the_job(self) -> None:
        # The root has ended, so its number may already name an unrelated process, and the
        # number its sleeper records as its parent names nothing of the tree any more. The
        # stop goes by the job's members, not by numbers.
        child, left = self.start(LEAVER)
        self.assertEqual(0, child.wait(timeout=GONE_SECONDS))
        bystander = subprocess.Popen([sys.executable, "-c", SLEEPER])
        self.addCleanup(bystander.wait, GONE_SECONDS)
        self.addCleanup(bystander.kill)

        stopped = processes.stop_process_tree(child, wait_timeout=GONE_SECONDS)

        self.assertTrue(stopped)
        self.assertTrue(left.gone_within(0), "what the ended root left outlived the stop")
        self.assertIsNone(bystander.poll(), "the stop reached a process outside the tree")

    def test_a_child_that_breaks_away_starts_and_is_left_to_itself(self) -> None:
        child, away = self.start(BREAKER)

        stopped = processes.stop_process_tree(child, wait_timeout=GONE_SECONDS)

        # It left the job at its own request, so the job holds nothing after the stop.
        self.assertTrue(stopped)
        self.assertIsNotNone(child.poll())
        self.assertFalse(away.gone_within(0.5), "a child that broke away was ended with the tree")

    def test_a_tree_inside_its_caller_s_job_stops_whole(self) -> None:
        # The server runs inside its client's job; its tree is then a job in that job.
        with processes.contained(
            [sys.executable, "-c", NESTED_STOP], stdout=subprocess.PIPE
        ) as caller:
            assert caller.stdout is not None
            said = caller.stdout.read().split()
            caller.stdout.close()
            self.assertEqual(0, caller.wait(), said)

        self.assertEqual([b"True", b"True"], said, "the stop's answer, and its grandchild gone")

    def test_a_tree_outlives_the_process_that_started_it(self) -> None:
        # Its job does not kill on close: a launch outlives the server, as before the job.
        owner = subprocess.Popen([sys.executable, "-c", OWNER], stdout=subprocess.PIPE)
        self.addCleanup(owner.wait, GONE_SECONDS)
        self.addCleanup(lambda: owner.poll() is None and owner.kill())
        assert owner.stdout is not None
        self.addCleanup(owner.stdout.close)
        sleeper = self.hold(int(owner.stdout.readline()))

        owner.kill()  # TerminateProcess: the owner runs no code of its own after it
        owner.wait(timeout=GONE_SECONDS)

        self.assertFalse(sleeper.gone_within(0.5), "the tree ended with the process holding it")

    def test_a_job_that_refuses_the_stop_ends_the_child_alone_and_says_so(self) -> None:
        child, grandchild = self.start(PARENT)
        refused = mock.patch.object(processes._Job, "end", side_effect=OSError(5, "refused"))

        with refused:
            stopped = processes.stop_process_tree(child, wait_timeout=GONE_SECONDS)

        self.assertFalse(stopped)
        self.assertIsNotNone(child.poll(), "the fallback left the child running")
        self.assertFalse(grandchild.gone_within(0), "the fallback reached past the child")

    def test_a_child_not_started_as_a_tree_is_stopped_alone_and_says_so(self) -> None:
        child = subprocess.Popen([sys.executable, "-c", PARENT], stdout=subprocess.PIPE)
        self.addCleanup(child.wait, GONE_SECONDS)
        assert child.stdout is not None
        self.addCleanup(child.stdout.close)
        grandchild = self.hold(int(child.stdout.readline()))

        stopped = processes.stop_process_tree(child, wait_timeout=GONE_SECONDS)

        self.assertFalse(stopped)
        self.assertIsNotNone(child.poll())
        self.assertFalse(grandchild.gone_within(0), "a tree no job holds was walked")


@unittest.skipIf(sys.platform == "win32", "a process group is the POSIX tree")
class ProcessGroupTests(unittest.TestCase):
    def test_a_child_with_its_own_session_is_stopped_with_what_it_started(self) -> None:
        parent = subprocess.Popen(
            [sys.executable, "-c", PARENT], stdout=subprocess.PIPE, start_new_session=True
        )
        self.addCleanup(parent.stdout.close)
        grandchild = int(parent.stdout.readline())

        self.assertTrue(processes.stop_process_tree(parent))

        deadline = time.monotonic() + 10
        while alive(grandchild) and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertFalse(alive(grandchild), "the tree's child outlived it")

    def test_a_child_in_the_callers_group_is_stopped_alone(self) -> None:
        child = subprocess.Popen([sys.executable, "-c", SLEEPER])
        self.assertEqual(os.getpgrp(), os.getpgid(child.pid))

        # Killing the group would end this test process here.
        self.assertFalse(processes.stop_process_tree(child))

        self.assertIsNotNone(child.poll())


if __name__ == "__main__":
    unittest.main()
