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

    def test_a_folder_named_through_variables_or_a_subshell_is_followed(self) -> None:
        main, tree = self.main.as_posix(), self.tree.as_posix()
        for command in (
            f"$main='{main}'; $wt=\"$main/tmp/tree\"; Set-Location $wt\ngit commit -q -m x",
            f'M="{main}"; export T="$M/tmp/tree"; git -C "$T" commit -qm x',
            f'cd "{tree}" && (cd web && npm test); cd ../tree; git merge side',
        ):
            with self.subTest(command=command):
                self.assertTrue(self.made(command))
        self.assertFalse(self.made(f'(cd "{tree}" && npm test); git commit -qm x'))

    def test_a_text_handed_on_whole_is_no_command(self) -> None:
        main, tree = self.main.as_posix(), self.tree.as_posix()
        body = "the reader's (first) \"note\ncd elsewhere"
        for command in (
            f"cd \"{tree}\"; python - <<'E'\n{body}\nE\ngit commit -q -F - <<'E'\n{body}\nE\n",
            f"cd \"{tree}\"\n$text = @'\n{body}\n'@\ngit commit -m $text",
            f"bash <<'E'\ncd \"{tree}\"\ngit commit -qm x\nE\n",
        ):
            with self.subTest(command=command):
                self.assertTrue(self.made(command))
        # A call that only writes the words of a commit made none.
        written = f"cat > notes.md <<'E'\ncd \"{tree}\"\ngit commit -qm x\nE\n"
        self.assertFalse(self.made(f'cd "{main}"; {written}'))

    def test_a_shell_script_the_call_runs_is_read(self) -> None:
        tree = self.tree.as_posix()
        for name, text in (
            ("commit.sh", 'cd "$(dirname "$0")"\ngit add -u && git commit -q -m "$1"\n'),
            (
                "ci.ps1",
                "param([string]$Subject)\nSet-Location $PSScriptRoot\ngit commit -m $Subject",
            ),
            ("place.sh", f'cd "{tree}"\n'),
            ("outer.sh", "./commit.sh again\n"),
            ("loop.sh", "./loop.sh\n"),
            ("check.sh", "git status\n"),
        ):
            (self.tree / name).write_text(text, encoding="utf-8")
        for command in (
            f'cd "{tree}"; bash commit.sh "feat: x" web',
            f'cd "{tree}"; T=4 ./outer.sh',
            f"& '{tree}/ci.ps1' -Subject 'feat: x'",
            f'pwsh -NoProfile -File "{tree}/ci.ps1"',
            f'. "{tree}/place.sh"; git commit -qm x',
        ):
            with self.subTest(command=command):
                self.assertTrue(self.made(command))
        for command in (
            f'cd "{tree}"; cat commit.sh; git add commit.sh',
            f'cd "{tree}"; bash check.sh; bash loop.sh; bash gone.sh',
            f'bash "{tree}/place.sh"; git commit -qm x',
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
