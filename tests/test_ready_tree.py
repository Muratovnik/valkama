"""What `tests/ready_tree.py` owes: a copy that is a repository of its own, and a finished one no test changes."""

from __future__ import annotations

import unittest

from server import git_worktrees
from tests import ready_tree
from tests.test_run_record import TreeCase


class CopyTests(TreeCase):
    def test_the_copy_and_its_second_worktree_name_each_other_and_not_the_ready_one(self) -> None:
        self.assertEqual("", self.git("status", "--porcelain"))
        self.assertEqual("", self.git("status", "--porcelain", cwd=self.other))
        self.assertEqual(
            {git_worktrees.canonical(self.repo), git_worktrees.canonical(self.other)},
            set(git_worktrees.registered_worktrees(str(self.repo))),
        )
        # A commit in the second worktree lands in the copy's repository.
        (self.other / "more.txt").write_text("more\n", encoding="utf-8")
        self.git("add", "-A", cwd=self.other)
        self.git("commit", "-m", "feat: more", cwd=self.other)
        self.assertEqual("feat: more", self.git("log", "-1", "--format=%s", "other").strip())


class ReadyTests(unittest.TestCase):
    def test_a_test_that_changes_the_ready_tree_fails_and_the_next_one_gets_a_new_one(self) -> None:
        class Case(TreeCase):
            def prepare(self) -> None:
                super().prepare()

            def test_changes(self) -> None:
                ready = ready_tree._READY[Case.prepare]._root
                (ready / "repo" / "server" / "app.py").write_text("print('two')\n", "utf-8")
                (ready / "repo" / "added.txt").write_text("added\n", "utf-8")

            def test_reads(self) -> None:
                text = (self.repo / "server" / "app.py").read_text("utf-8")
                self.assertEqual("print('one')\n", text)
                self.write("server/app.py", "print('three')\n")

        self.addCleanup(ready_tree._READY.pop, Case.prepare, None)
        result = unittest.TestResult()
        # Two reads after the change: a test's own copy is not what the next one starts from.
        for name in ("test_changes", "test_reads", "test_reads"):
            Case(name).run(result)

        self.assertEqual([], result.errors)
        [(failed, said)] = result.failures
        self.assertEqual("test_changes", failed.id().rpartition(".")[2])
        self.assertIn("others copy: repo/added.txt, repo/server/app.py", said)


if __name__ == "__main__":
    unittest.main()
