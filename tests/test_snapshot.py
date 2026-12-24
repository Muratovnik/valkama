"""What `--snapshot` owes: the run reads one commit, whatever happens to the worktree it was asked in."""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
from pathlib import Path
from unittest import mock

from server import store_lock
from tests import run_record, snapshot, worktree
from tests.chain_fixtures import ChainCase

#: Stands in for `tests/run_record.py` of the snapshot: it tells the test that it runs,
#: waits for the test to move the worktree on, and says what it read.
RUNNER = """
import json, sys, time
from pathlib import Path
out = Path(sys.argv[sys.argv.index("--out") + 1])
cwd = Path(sys.argv[sys.argv.index("--cwd") + 1]) if "--cwd" in sys.argv else Path.cwd()
Path("web/test-results/4174").mkdir(parents=True)
Path("web/test-results/4174/trace.zip").write_text("trace")
Path("web/test-results/browser-bundles").mkdir()
Path("server/app.py").write_text("print('the run wrote this')\\n")
Path("tmp").mkdir()
Path("tmp/left").write_text("left")
(out / "said.json").write_text(json.dumps({
    "read": Path("server/kept.py").read_text(), "cwd": str(cwd), "argv": sys.argv[1:],
    "place": str(Path.cwd()),
}))
sys.exit(7)
"""


class SnapshotTests(ChainCase):
    def prepare(self) -> None:
        super().prepare()
        self.write(".gitignore", "tmp/\ntest-results/\n__pycache__/\n")
        self.write("server/kept.py", "one\n")
        self.write("tests/runner.py", RUNNER)
        self.commit("test: a runner")

    def setUp(self) -> None:
        super().setUp()
        self.out = self.repo / "tmp" / "out"
        self.out.mkdir(parents=True)

    def started(self, *command: str, cwd: Path | None = None) -> tuple[int, str]:
        with contextlib.redirect_stdout(io.StringIO()) as said:
            code = snapshot.run(
                self.repo,
                "tests/runner.py",
                ["run"],
                self.out,
                os.environ,
                cwd=cwd or self.repo,
                command=command,
            )
        return code, said.getvalue()

    def left(self) -> list[str]:
        directory = self.repo / "tmp" / "worktrees"
        return sorted(entry.name for entry in directory.iterdir()) if directory.exists() else []

    def test_the_run_reads_the_commit_and_leaves_its_results_and_no_snapshot(self) -> None:
        real = worktree.add

        def edited_meanwhile(*arguments: object, **options: object) -> list[str]:
            said = real(*arguments, **options)  # type: ignore[arg-type]
            self.write("server/kept.py", "two\n")
            self.commit("fix: go on working")
            self.write("server/kept.py", "three\n")
            return said

        with mock.patch.object(worktree, "add", side_effect=edited_meanwhile):
            code, said = self.started("python", "-c", "pass", cwd=self.repo / "server")

        self.assertEqual(7, code, said)
        told = json.loads((self.out / "said.json").read_text(encoding="utf-8"))
        self.assertEqual("one\n", told["read"])
        self.assertEqual(str(Path(told["place"]) / "server"), told["cwd"])
        self.assertEqual(["--", "python", "-c", "pass"], told["argv"][-4:])
        kept = self.out / "test-results"
        self.assertEqual(["4174"], [entry.name for entry in kept.iterdir()])
        self.assertEqual("trace", (kept / "4174" / "trace.zip").read_text(encoding="utf-8"))
        self.assertEqual([], self.left())
        self.assertNotIn("snapshot-", self.git("worktree", "list"))
        self.assertEqual("three\n", (self.repo / "server/kept.py").read_text(encoding="utf-8"))

    def test_what_the_commit_does_not_hold_is_refused_before_a_snapshot(self) -> None:
        code, said = self.started("python", str(self.repo / "server" / "app.py"))
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("is a file of this worktree", said)
        self.assertEqual(run_record.REFUSED, self.started("python", cwd=self.root)[0])
        self.write("server/kept.py", "two\n")
        code, said = self.started("python", "-c", "pass")
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("server/kept.py", said)
        self.assertFalse((self.out / "said.json").exists())
        self.assertEqual([], self.left())

    def test_a_snapshot_of_a_killed_run_goes_at_the_next_one_and_a_live_one_stays(self) -> None:
        directory = self.repo / "tmp" / "worktrees"
        for name in ("snapshot-dead-1", "snapshot-live-2"):
            worktree.add(self.repo, directory / name, branch=None, detach=True, commit=self.head())
            (directory / f"{name}.lock").write_bytes(b"\0")
        with (directory / "snapshot-live-2.lock").open("a+b") as handle:
            self.assertTrue(store_lock.try_lock(handle))
            self.assertEqual(7, self.started("python", "-c", "pass")[0])
            self.assertEqual(["snapshot-live-2", "snapshot-live-2.lock"], self.left())
            store_lock.unlock(handle)

    def here(self, *command: str) -> int:
        with contextlib.redirect_stdout(io.StringIO()):
            return run_record.run(
                self.out,
                command,
                cwd=self.repo,
                name=None,
                environment=os.environ,
                root=self.repo,
            )

    def verdict(self) -> tuple[int, str]:
        return run_record.check_records([self.out / run_record.NAME], self.repo)

    def test_the_steps_of_snapshots_and_of_this_tree_make_one_record_that_counts_here(self) -> None:
        # The real runner, as the snapshot's own copy of it would be.
        self.write(
            "tests/runner.py",
            "import os, sys\n"
            "from pathlib import Path\n"
            f"sys.path.insert(0, {str(Path(__file__).resolve().parents[1])!r})\n"
            "from tests import run_record\n"
            "out = Path(sys.argv[sys.argv.index('--out') + 1])\n"
            "sys.exit(run_record.run(out, sys.argv[sys.argv.index('--') + 1:], cwd=Path.cwd(),\n"
            "    name=None, environment=os.environ, root=Path.cwd()))\n",
        )
        self.write("tests/commit_subjects.py", "print('all conform')\n")
        self.write(
            "tests/test_app.py",
            "import os, unittest\n"
            "class Example(unittest.TestCase):\n"
            "    def test_value(self):\n"
            "        self.assertFalse(os.environ.get('BREAK_IT'))\n",
        )
        self.commit("test: record a step")
        subjects = (sys.executable, "tests/commit_subjects.py")
        unit = (sys.executable, "-m", "unittest", "tests.test_app")

        self.assertEqual(0, self.started(*subjects)[0])
        with mock.patch.dict(os.environ, {"BREAK_IT": "1"}):
            self.assertEqual(1, self.started(*unit)[0])
        self.assertEqual([], self.left())
        code, said = self.verdict()
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("another clean copy of the same commit", said)

        self.assertEqual(0, self.started(*unit)[0])
        self.assertEqual(0, self.here(sys.executable, "-c", "pass"))
        steps = json.loads((self.out / run_record.NAME).read_bytes())["steps"]
        self.assertEqual([0, 1, 0, 0], [step["exit"] for step in steps])
        code, said = self.verdict()
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("failed, then passed in a later run of the same step", said)

        # What may read more of its worktree than the commit counts from this one alone.
        self.assertEqual(0, self.started(sys.executable, "-c", "print()")[0])
        code, said = self.verdict()
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("reads every file or commit", said)

        self.write("server/kept.py", "two\n")
        self.commit("fix: say two")
        self.assertEqual(run_record.REFUSED, self.verdict()[0], "another commit")
