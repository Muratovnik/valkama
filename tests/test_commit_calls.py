"""Whose shell call made a commit, read from the call's hook input (`commit_calls`).

No repository is made and no Git runs: a work tree here is a folder with a `.git` in it.
"""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from server.hooks import commit_calls

HASH = "3f" * 20


class MadeTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.space = Path(directory.name) / "my work"
        self.main = self.space / "app"
        self.tree = self.main / "tmp" / "tree"
        for folder in (self.space, self.main, self.tree):
            (folder / ".git").mkdir(parents=True)
        (self.tree / "web").mkdir()

    def made(self, command: str, *, cwd: Path | None = None, output: object = None) -> bool:
        """Whether a call opened in the space root made the commit of the linked tree."""

        payload = {
            "cwd": str(cwd or self.space),
            "tool_input": {"command": command},
            "tool_response": output,
        }
        record = {
            "root": self.main.as_posix(),
            "worktree": self.tree.as_posix(),
            "commits": [{"hash": HASH}],
        }
        return commit_calls.made(payload, record)

    def test_a_git_command_that_commits_in_the_work_tree_made_it(self) -> None:
        tree = self.tree.as_posix()
        for command in (
            f'cd "{tree}" && git add -A && git commit -qm "x; y"',
            f'cd "{tree}/web" && npm test && cd .. && git commit -qm x',
            f'git -C "{tree}" -c user.name=x cherry-pick abc1234',
            "cd app\ngit -C tmp/tree merge --no-ff side",
            f'T="{tree}"\ngit -C "$T" commit -qm x',
            f"$tree = '{tree}'; Set-Location $tree; git.exe rebase main",
            f'for t in "{tree}"; do git -C "$t" commit -qm x; done',
        ):
            with self.subTest(command=command):
                self.assertTrue(self.made(command))
        self.assertTrue(self.made("git commit -qm x", cwd=self.tree))

    def test_a_command_elsewhere_or_that_commits_nothing_did_not(self) -> None:
        main, tree = self.main.as_posix(), self.tree.as_posix()
        for command in (
            "git commit -qm x",
            f'cd "{main}" && git commit -qm x',
            f'cd "{tree}" && git log --oneline && python -m unittest',
            f'cd "{main}" && git merge side && git worktree remove "{tree}"',
            f'cd "{tree}" && rg "git commit" docs',
            "",
        ):
            with self.subTest(command=command):
                self.assertFalse(self.made(command))

    @unittest.skipUnless(os.name == "nt", "Git Bash's drive paths are Windows'")
    def test_a_git_bash_path_names_its_drive(self) -> None:
        drive, rest = self.tree.as_posix().split(":", 1)
        self.assertTrue(self.made(f'cd "/{drive.lower()}{rest}" && git commit -qm x'))

    def test_what_git_printed_of_the_commit_shows_it(self) -> None:
        line = f"[side {HASH[:9]}] fix: a thing"
        self.assertTrue(self.made("make release", output={"stdout": line, "stderr": ""}))
        self.assertTrue(self.made("make release", output=line))
        for other in (f"{HASH[:9]} fix: a thing", "[side 1234567] fix: a thing"):
            with self.subTest(output=other):
                self.assertFalse(self.made("git log --oneline", output={"stdout": other}))


if __name__ == "__main__":
    unittest.main()
