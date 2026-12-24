"""What `tests/commit_subjects.py` owes: every subject read, merges too, and no pass without history."""

from __future__ import annotations

import contextlib
import io
import os
import re
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import processes
from tests import commit_subjects

ROOT = Path(__file__).resolve().parents[1]
#: The subject of a made-up commit has it.
NAMES_ONLY = ("README.md",)


def checked(root: Path) -> tuple[int, str]:
    """The check's result for `root` and what it told its reader."""

    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        code = commit_subjects.main([str(root)])
    return code, output.getvalue()


class SubjectPatternTests(unittest.TestCase):
    def test_each_part_of_the_rule_decides_on_its_own(self) -> None:
        accepted = (
            "fix: stop the drawer from swallowing the escape key",
            "fix(web): stop the drawer from swallowing the escape key",
            "refactor(server)!: name the module platform",
            "feat!: drop the legacy door",
            "docs(work-item): say what a claim does",
        )
        refused = (
            "merge: bring the side branch in",
            "Merge branch 'side' into integration",
            'Revert "fix: something"',
            "Fix: an uppercase type",
            "fix(Web): an uppercase scope",
            "fix(): an empty scope",
            "fixes: a type outside the set",
            "fix:no space after the colon",
            "fix: ",
            "fix",
        )
        for subject in accepted:
            with self.subTest(subject=subject):
                self.assertIsNotNone(commit_subjects.SUBJECT.match(subject))
        for subject in refused:
            with self.subTest(subject=subject):
                self.assertIsNone(commit_subjects.SUBJECT.match(subject))

    def test_the_types_are_the_set_in_the_repository_instructions(self) -> None:
        text = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
        found = re.search(r"Angular type set: (.*?), an optional lowercase scope", text, re.DOTALL)
        assert found is not None

        self.assertEqual(re.findall(r"`([a-z]+)`", found.group(1)), list(commit_subjects.TYPES))


class HistoryTests(unittest.TestCase):
    """A repository of this test's, out of reach of any configuration of the caller's."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-subjects-", ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        environment = mock.patch.dict(
            os.environ,
            {
                "GIT_CONFIG_NOSYSTEM": "1",
                "GIT_CONFIG_GLOBAL": os.devnull,
                # Whatever holds the temporary directory is not searched for a repository.
                "GIT_CEILING_DIRECTORIES": str(self.root),
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.git("init", "-b", "main")
        self.commit("feat: the first change")

    def git(self, *arguments: str) -> str:
        result = self.run_git(*arguments)
        self.assertEqual(0, result.returncode, result.stderr)
        return result.stdout

    def run_git(self, *arguments: str) -> processes.TextResult:
        return processes.run_text(
            [
                "git",
                "-C",
                str(self.repo),
                "-c",
                "user.name=Test User",
                "-c",
                "user.email=test@example.invalid",
                *arguments,
            ]
        )

    def commit(self, subject: str) -> str:
        self.git("commit", "--allow-empty", "-m", subject)
        return self.git("log", "-1", "--format=%h").strip()

    def merge_side(self, *message: str) -> str:
        """A merge commit of a side branch into `main`, with `message` or Git's default."""

        self.git("switch", "-c", "side")
        self.commit("fix(side): the side change")
        self.git("switch", "main")
        self.commit("docs: the main change")
        self.git("merge", "--no-ff", "--no-edit", *message, "side")
        return self.git("log", "-1", "--format=%h %s").strip()

    def test_a_conforming_history_with_a_conforming_merge_passes_and_says_what_it_read(
        self,
    ) -> None:
        self.merge_side("-m", "chore(merge): bring the side branch in")

        code, said = checked(self.repo)

        self.assertEqual(0, code, said)
        # The first change, the side change, the main change and the merge itself.
        self.assertIn("all 4 commits reachable from HEAD conform", said)

    def test_a_merge_subject_outside_the_set_fails_naming_that_commit_alone(self) -> None:
        merge = self.merge_side("-m", "merge: bring the side branch in")

        code, said = checked(self.repo)

        self.assertEqual(1, code)
        self.assertIn("1 of 4 commits", said)
        self.assertIn(f"  {merge}\n", said)
        self.assertNotIn("the side change", said)

    def test_gits_default_merge_subject_fails(self) -> None:
        merge = self.merge_side()
        self.assertIn("Merge branch 'side'", merge)

        code, said = checked(self.repo)

        self.assertEqual(1, code)
        self.assertIn(f"  {merge}\n", said)

    def test_every_commit_that_does_not_match_is_named(self) -> None:
        first = self.commit("WIP")
        self.commit("test: a conforming one between")
        last = self.commit("Update README.md")

        code, said = checked(self.repo)

        self.assertEqual(1, code)
        self.assertIn("2 of 4 commits", said)
        self.assertIn(f"  {first} WIP\n", said)
        self.assertIn(f"  {last} Update README.md\n", said)

    def product(self, subject: str) -> str:
        path = self.repo / "server" / "app.py"
        path.parent.mkdir(exist_ok=True)
        path.write_text(f"{subject}\n", encoding="utf-8")
        self.git("add", "server")
        self.git("commit", "-m", subject)
        return self.git("rev-parse", "--short", "HEAD").strip()

    def test_main_cannot_move_onto_a_branch_that_merged_it_from_the_side(self) -> None:
        self.git("switch", "-c", "integration")
        self.commit("fix: a small change of the branch")
        self.git("switch", "main")
        self.commit("feat: a line main has")
        self.git("switch", "integration")
        self.assertIsNone(commit_subjects.off_main_line(self.repo), "main is not in it yet")
        self.git("merge", "--no-ff", "main", "-m", "chore: merge main")
        merge = self.git("rev-parse", "--short", "HEAD").strip()
        self.commit("test: a later commit")

        off = commit_subjects.off_main_line(self.repo)
        assert off is not None
        self.assertIn(f"{merge} chore: merge main took it in from the side", off)

        # The same work merged onto main is on its line, and so is a merge of a worker's
        # branch that took main in for itself.
        self.git("switch", "-c", "rebuilt", "main")
        self.git("merge", "--no-ff", "integration", "-m", "feat: what the branch is for")
        self.assertIsNone(commit_subjects.off_main_line(self.repo))
        self.git("switch", "main")
        self.assertIsNone(commit_subjects.off_main_line(self.repo))
        self.git("branch", "-m", "main", "trunk")
        self.git("switch", "integration")
        self.assertIsNone(commit_subjects.off_main_line(self.repo), "a clone with no main")

    def test_a_change_of_the_product_under_a_chore_merge_is_named(self) -> None:
        self.git("switch", "-c", "side")
        seen = self.product("fix(server): answer sooner")
        self.product("refactor(server): name it better")
        self.commit("fix(tests): wait longer")
        self.git("switch", "-c", "integration", "main")
        self.git("merge", "--no-ff", "side", "-m", "chore: merge side")
        [hidden] = commit_subjects.hidden_from_changelog(self.repo)
        self.assertRegex(
            hidden, rf"^{seen} fix\(server\): answer sooner under \w+ chore: merge side$"
        )

        self.git("switch", "-c", "named", "main")
        self.git("merge", "--no-ff", "side", "-m", "fix: answer sooner")
        self.assertEqual([], commit_subjects.hidden_from_changelog(self.repo))

    def test_a_directory_without_a_repository_is_skipped_and_never_passes(self) -> None:
        snapshot = self.root / "snapshot"
        snapshot.mkdir()

        code, said = checked(snapshot)

        self.assertEqual(commit_subjects.SKIPPED, code)
        self.assertNotEqual(0, code)
        self.assertIn("commit subjects skipped, none was read", said)
        self.assertIn("is not a Git repository", said)
        self.assertNotIn("conform", said)

    def test_a_directory_inside_another_repository_is_skipped_rather_than_read_as_its(
        self,
    ) -> None:
        self.commit("Not checked, because it is not this directory's history")
        unpacked = self.repo / "unpacked-snapshot"
        unpacked.mkdir()

        code, said = checked(unpacked)

        self.assertEqual(commit_subjects.SKIPPED, code)
        self.assertIn("has no repository of its own", said)
        self.assertNotIn("Not checked", said)

    def test_a_repository_with_no_commit_yet_is_skipped(self) -> None:
        empty = self.root / "empty"
        empty.mkdir()
        processes.run_text(["git", "-C", str(empty), "init"])

        code, said = checked(empty)

        self.assertEqual(commit_subjects.SKIPPED, code)
        self.assertIn("has no commit yet", said)

    def test_the_installed_hook_refuses_gits_merge_subject_before_the_commit(self) -> None:
        self.install_hook()
        self.git("switch", "-c", "side")
        self.commit("fix(side): the side change")
        self.git("switch", "main")
        before = self.commit("docs: the main change")

        refused = self.run_git("merge", "--no-ff", "--no-edit", "side")

        self.assertNotEqual(0, refused.returncode)
        self.assertIn("commit subject refused, nothing was committed: Merge branch", refused.stderr)
        self.assertIn('git commit -m "chore: merge', refused.stderr)
        self.assertEqual(before, self.git("log", "-1", "--format=%h").strip())
        # The advice the refusal gives ends the same merge.
        merge = self.commit("chore: merge side into main")
        self.assertEqual(3, len(self.git("log", "-1", "--format=%h %p", merge).split()))

    def test_the_installed_hook_covers_a_worktree_and_lets_an_older_checkout_commit(self) -> None:
        self.install_hook()
        self.git("worktree", "add", "-b", "older", str(self.root / "older"), "main~1")
        self.git("worktree", "add", "-b", "newer", str(self.root / "newer"), "main")

        older = self.run_git("-C", "../older", "commit", "--allow-empty", "-m", "Old habits")
        newer = self.run_git("-C", "../newer", "commit", "--allow-empty", "-m", "Old habits")

        self.assertEqual(0, older.returncode, older.stderr)
        self.assertNotEqual(0, newer.returncode)
        self.assertIn("commit subject refused", newer.stderr)

    def test_the_installed_hook_has_the_web_format_checked_only_where_it_can_be(self) -> None:
        # The check itself is stood in for: `web/tests/webFormatHook.test.ts` runs the real one.
        self.install_hook()
        checker = self.repo / "web" / "tests" / "webFiles.ts"
        checker.parent.mkdir(parents=True)
        checker.write_text("console.error('asked'); process.exitCode = 1\n", encoding="utf-8")
        self.git("add", "web")
        without_modules = self.run_git("commit", "-m", "test: a checkout with no web modules")
        (self.repo / "web" / "node_modules" / "prettier").mkdir(parents=True)
        outside = self.run_git("commit", "--allow-empty", "-m", "docs: nothing under web")
        (self.repo / "web" / "a.ts").write_text("a\n", encoding="utf-8")
        self.git("add", "web/a.ts")

        refused = self.run_git("commit", "-m", "test: a web file")

        self.assertEqual(0, without_modules.returncode, without_modules.stderr)
        self.assertEqual(0, outside.returncode, outside.stderr)
        self.assertNotEqual(0, refused.returncode)
        self.assertIn("asked", refused.stderr)
        waived = self.run_git(
            "-c",
            f"hook.{commit_subjects.FORMAT_HOOK}.enabled=false",
            "commit",
            "-m",
            "test: a web file as it is",
        )
        self.assertEqual(0, waived.returncode, waived.stderr)

    def install_hook(self) -> None:
        """The repository as a checkout of Valkama that has the check, with the hook installed."""

        for name in ("tests/commit_subjects.py", "server/__init__.py"):
            (self.repo / name).parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / name, self.repo / name)
        for module in ("git_worktrees", "processes"):
            shutil.copyfile(ROOT / f"server/{module}.py", self.repo / f"server/{module}.py")
        self.git("add", ".")
        self.commit("test: carry the check")
        with contextlib.redirect_stdout(io.StringIO()) as said:
            code = commit_subjects.install_hook(self.repo)
        if "does not run hooks from its configuration" in said.getvalue():
            self.skipTest("this Git runs no hook from its configuration")
        self.assertEqual(0, code, said.getvalue())


class MessageTests(unittest.TestCase):
    def test_the_subject_is_read_past_blank_lines_and_comments(self) -> None:
        cases = (
            (0, "\n# Please enter the message\nfix(web): keep the row\n\nWhy it moved.\n"),
            (0, "fixup! fix(web): keep the row\n"),
            (0, "# only comments, so Git itself refuses the empty message\n"),
            (1, "\nkeep the row\n\nfix(web): a body line is not the subject\n"),
            (1, "fixup! keep the row\n"),
        )
        with tempfile.TemporaryDirectory(prefix="vk-message-") as directory:
            path = Path(directory) / "COMMIT_EDITMSG"
            for expected, message in cases:
                with (
                    self.subTest(message=message),
                    contextlib.redirect_stderr(io.StringIO()) as said,
                ):
                    path.write_text(message, encoding="utf-8")
                    self.assertEqual(expected, commit_subjects.main(["--message", str(path)]))
                    self.assertEqual(bool(expected), "refused" in said.getvalue())


if __name__ == "__main__":
    unittest.main()
