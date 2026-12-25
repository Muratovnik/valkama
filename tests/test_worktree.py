"""The worktree helper shares dependencies with matching pins and unlinks before Git removes."""

from __future__ import annotations

import contextlib
import datetime as dt
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from server import git_worktrees, processes
from tests import browser_at, run_record, worktree
from tests.chain_fixtures import BROWSER, LINT, SUBJECTS, TYPOS, ChainCase
from tests.ready_tree import copy_for

WEB_LOCK = b'{"name":"web","packages":{"node_modules/tool":{"version":"3.0.0"}}}\n'
DESKTOP_LOCK = b'{"name":"desktop","packages":{"node_modules/tool":{"version":"3.0.0"}}}\n'


class WorktreeCase(unittest.TestCase):
    """A main checkout with installed `web` and `desktop` modules, one marker file in each."""

    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.base = Path(scratch.name).resolve()
        self.main = self.base / "main"
        copy_for(self, type(self).make_main, self.make_main, self.base)

    def make_main(self, base: Path) -> None:
        """What each test has a copy of, in `base`: the main checkout with its commits."""

        main = base / self.main.name
        main.mkdir()
        self.git(main, "init", "-q", "-b", "main")
        # Git treats a junction as a directory but a POSIX symlink as a file.
        # Exercise the checkout's actual rules on both kinds of link.
        (main / ".gitignore").write_bytes((worktree.ROOT / ".gitignore").read_bytes())
        for name, lock in (("web", WEB_LOCK), ("desktop", DESKTOP_LOCK)):
            (main / name).mkdir()
            (main / name / "package-lock.json").write_bytes(lock)
            (main / name / "node_modules").mkdir()
            (main / name / "node_modules" / ".package-lock.json").write_bytes(lock)
            (main / name / "node_modules" / "marker.txt").write_text(name, encoding="utf-8")
        self.git(main, "add", "-A")
        self.git(main, "commit", "-q", "-m", "chore: the packages")

    def git(self, checkout: Path, *arguments: str) -> str:
        result = processes.run_text(
            [
                "git",
                "-C",
                str(checkout),
                "-c",
                "user.name=Test User",
                "-c",
                "user.email=test@example.invalid",
                *arguments,
            ]
        )
        self.assertEqual(0, result.returncode, result.stderr)
        return result.stdout

    def run_tool(self, *argv: str, root: Path | None = None) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = worktree.main(list(argv), root=self.main if root is None else root)
        return code, out.getvalue(), err.getvalue()

    def registered(self, path: Path) -> bool:
        return git_worktrees.canonical(path) in git_worktrees.registered_worktrees(str(self.main))

    def assert_main_modules_intact(self) -> None:
        for name in ("web", "desktop"):
            marker = self.main / name / "node_modules" / "marker.txt"
            self.assertEqual(
                name, marker.read_text(encoding="utf-8"), f"{name} modules were touched"
            )


class RegisteredTests(WorktreeCase):
    def test_a_path_that_ends_in_a_space_is_read_as_git_wrote_it(self) -> None:
        # Windows keeps a no-break space at the end of a name and trims a plain one.
        names = ["edge\u00a0"] + ([] if sys.platform == "win32" else ["edge "])
        for name in names:
            with self.subTest(name=name):
                path = self.base / name
                self.git(self.main, "worktree", "add", "-q", "--detach", str(path))
                self.assertTrue(path.is_dir())

                found = git_worktrees.registered_worktrees(str(self.main))

                self.assertIn(git_worktrees.canonical(path), found)
                registered = found[git_worktrees.canonical(path)]["worktree"]
                self.assertEqual(name, registered.replace("\\", "/").rsplit("/", 1)[1])


class AddTests(WorktreeCase):
    def test_stale_modules_refuse_before_git_creates_a_branch_or_a_worktree(self) -> None:
        path = self.base / "wt"
        for name, lock in (("web", WEB_LOCK), ("desktop", DESKTOP_LOCK)):
            with self.subTest(package=name):
                hidden = self.main / name / "node_modules" / ".package-lock.json"
                hidden.write_bytes(lock.replace(b"3.0.0", b"2.0.0"))

                code, _out, err = self.run_tool("add", "-b", "probe", str(path))

                self.assertEqual(1, code)
                self.assertIn(f"npm ci is needed in {self.main / name}", err)
                self.assertIn("tool is 2.0.0, locked 3.0.0", err)
                self.assertFalse(self.registered(path))
                self.assertFalse(os.path.lexists(path))
                self.assertEqual("", self.git(self.main, "branch", "--list", "probe"))
                self.assert_main_modules_intact()
                hidden.write_bytes(lock)

    def test_worker_marker_belongs_only_to_the_requested_linked_tree(self) -> None:
        worker = self.base / "worker"
        integrator = self.base / "integrator"

        code, out, err = self.run_tool("add", "--worker", "-b", "worker", str(worker))
        self.assertEqual(0, code, err)
        self.assertIn(f"marked {worker} for handoff checks", out)
        code, _out, err = self.run_tool("add", "--detach", str(integrator))
        self.assertEqual(0, code, err)

        for root, marked in ((worker, True), (integrator, False), (self.main, False)):
            gitdir = Path(self.git(root, "rev-parse", "--absolute-git-dir").strip())
            self.assertEqual(marked, (gitdir / "heavy-gate-worker").is_file())
            self.assertEqual("", self.git(root, "status", "--porcelain"))

    def test_a_package_with_the_main_lockfile_is_linked_and_one_with_another_is_not(self) -> None:
        self.git(self.main, "switch", "-q", "-c", "side")
        (self.main / "desktop" / "package-lock.json").write_bytes(DESKTOP_LOCK.replace(b"3", b"4"))
        self.git(self.main, "commit", "-q", "-am", "chore: another desktop lockfile")
        self.git(self.main, "switch", "-q", "main")
        # A stale install we would not share cannot rule out this branch.
        (self.main / "desktop" / "node_modules" / ".package-lock.json").unlink()
        path = self.base / "wt"

        code, out, err = self.run_tool("add", "-b", "probe", str(path), "side")

        self.assertEqual(0, code, err)
        self.assertTrue(self.registered(path))
        self.assertTrue(git_worktrees.is_reparse_point(str(path / "web" / "node_modules")))
        self.assertEqual(
            "web", (path / "web" / "node_modules" / "marker.txt").read_text(encoding="utf-8")
        )
        self.assertFalse(os.path.lexists(path / "desktop" / "node_modules"))
        self.assertIn(f"desktop: npm ci is needed in {path / 'desktop'}", out)

    def test_run_from_a_linked_worktree_it_links_to_the_main_checkout(self) -> None:
        first = self.base / "first"
        self.assertEqual(0, self.run_tool("add", "-b", "first", str(first))[0])
        second = self.base / "second"

        code, _out, err = self.run_tool("add", "-b", "second", str(second), root=first)

        self.assertEqual(0, code, err)
        for name in ("web", "desktop"):
            self.assertEqual(
                git_worktrees.canonical(self.main / name / "node_modules"),
                git_worktrees.canonical(second / name / "node_modules"),
            )

    def test_an_option_given_as_the_commit_is_refused_before_git_runs(self) -> None:
        code, _out, err = self.run_tool("add", str(self.base / "wt"), "--", "--orphan")

        self.assertEqual(1, code)
        self.assertIn("non-option ref", err)
        self.assertFalse((self.base / "wt").exists())


class BrowserAtTests(WorktreeCase):
    def test_baseline_runs_current_specs_and_removes_its_checkout_after_a_failure(self) -> None:
        web = self.main / "web"
        (web / "src").mkdir()
        (web / "tests").mkdir()
        product = web / "src" / "version.txt"
        product.write_text("before\n", encoding="utf-8")
        (web / "tests" / "removed.spec.ts").write_text("before spec\n", encoding="utf-8")
        with (self.main / ".gitignore").open("a", encoding="utf-8") as ignored:
            ignored.write("tmp/\n")
        self.git(self.main, "add", "-A")
        self.git(self.main, "commit", "-q", "-m", "chore: baseline with an old spec")
        baseline = self.git(self.main, "rev-parse", "HEAD").strip()
        product.write_text("after\n", encoding="utf-8")
        (web / "tests" / "removed.spec.ts").unlink()
        (web / "tests" / "new.spec.ts").write_text("current spec\n", encoding="utf-8")
        self.git(self.main, "add", "-A")
        self.git(self.main, "commit", "-q", "-m", "chore: current specs and product")
        tests_from = self.git(self.main, "rev-parse", "HEAD").strip()
        product.write_text("unsaved work\n", encoding="utf-8")
        specs = self.base / "specs.txt"
        specs.write_text("new.spec.ts\n", encoding="utf-8")
        out = self.main / "tmp" / "comparison"
        real_checked = browser_at._checked

        def commands(command: list[str]) -> str:
            if Path(command[1]).name == "worktree.py":
                code, stdout, stderr = self.run_tool(*command[2:])
                self.assertEqual(0, code, stderr)
                return stdout
            return real_checked(command)

        def failing_test(tree: Path, selected: Path, log: Path) -> int:
            self.assertEqual("before\n", (tree / "web/src/version.txt").read_text(encoding="utf-8"))
            self.assertEqual(
                "current spec\n", (tree / "web/tests/new.spec.ts").read_text(encoding="utf-8")
            )
            self.assertFalse((tree / "web/tests/removed.spec.ts").exists())
            self.assertEqual("new.spec.ts\n", selected.read_text(encoding="utf-8"))
            log.write_text("failed on the baseline\n", encoding="utf-8")
            return 7

        with (
            mock.patch.object(browser_at, "_checked", side_effect=commands),
            mock.patch.object(browser_at, "_run_browser", side_effect=failing_test),
        ):
            self.assertEqual(7, browser_at.run(self.main, out, baseline, specs))

        self.assertFalse(self.registered(out / "checkout"))
        self.assertFalse((out / "checkout").exists())
        self.assertEqual("unsaved work\n", product.read_text(encoding="utf-8"))
        self.assertEqual(
            {"baseline": baseline, "tests": tests_from, "exit": 7, "checkout_removed": True},
            json.loads((out / "baseline.json").read_text(encoding="utf-8")),
        )
        self.assert_main_modules_intact()


class LinkTests(WorktreeCase):
    def test_a_failed_install_in_one_package_leaves_all_links_out(self) -> None:
        path = self.base / "wt"
        self.git(self.main, "worktree", "add", "-q", "--detach", str(path))
        (self.main / "desktop" / "node_modules" / ".package-lock.json").unlink()

        code, _out, err = self.run_tool("link", str(path))

        self.assertEqual(1, code)
        self.assertIn("no .package-lock.json", err)
        self.assertIn("npm ci", err)
        for name in ("web", "desktop"):
            self.assertFalse(os.path.lexists(path / name / "node_modules"))
        self.assert_main_modules_intact()

    def test_modules_already_in_place_are_left_and_missing_ones_linked(self) -> None:
        path = self.base / "wt"
        self.git(self.main, "worktree", "add", "-q", "-b", "plain", str(path))
        (path / "web" / "node_modules").mkdir()
        (path / "web" / "node_modules" / "own.txt").write_text("own", encoding="utf-8")

        code, out, err = self.run_tool("link", str(path))

        self.assertEqual(0, code, err)
        self.assertIn("web: left as it is, its own node_modules", out)
        self.assertFalse(git_worktrees.is_reparse_point(str(path / "web" / "node_modules")))
        self.assertTrue((path / "web" / "node_modules" / "own.txt").is_file())
        self.assertEqual(
            "desktop",
            (path / "desktop" / "node_modules" / "marker.txt").read_text(encoding="utf-8"),
        )

    def test_the_main_checkout_and_a_directory_git_does_not_know_are_refused(self) -> None:
        stranger = self.base / "stranger"
        (stranger / "web").mkdir(parents=True)
        (stranger / "web" / "package-lock.json").write_bytes(WEB_LOCK)

        for path, reason in ((self.main, "is the main checkout"), (stranger, "is not a worktree")):
            with self.subTest(path=path.name):
                code, _out, err = self.run_tool("link", str(path))
                self.assertEqual(1, code)
                self.assertIn(reason, err)
        self.assertFalse(os.path.lexists(stranger / "web" / "node_modules"))
        self.assertFalse(git_worktrees.is_reparse_point(str(self.main / "web" / "node_modules")))


class EnvironmentTests(WorktreeCase):
    def setUp(self) -> None:
        super().setUp()
        self.path = self.base / "wt"

    def make_main(self, base: Path) -> None:
        super().make_main(base)
        main = base / self.main.name
        for name, requirements in (
            (".venv", "requirements-dev.txt"),
            (".venv-semgrep", "requirements-semgrep.txt"),
        ):
            (main / name).mkdir()
            (main / name / "marker").write_bytes(name.encode())
            (main / requirements).write_bytes(b"tool==1\n")
        self.git(main, "add", "-A")
        self.git(main, "commit", "-q", "-m", "chore: pin the tools")

    def test_add_shares_both_environments_and_remove_unlinks_them_before_git(self) -> None:
        code, _out, err = self.run_tool("add", "--detach", str(self.path))
        self.assertEqual(0, code, err)
        names = (".venv", ".venv-semgrep")
        for name in names:
            self.assertTrue((self.path / name).samefile(self.main / name))
        self.assertEqual("", self.git(self.path, "status", "--porcelain"))

        git_text = git_worktrees.git_text

        def inspect_removal(root: str, *args: str) -> processes.TextResult:
            if args[:2] == ("worktree", "remove"):
                for name in names:
                    self.assertFalse(os.path.lexists(self.path / name))
            return git_text(root, *args)

        with mock.patch.object(git_worktrees, "git_text", side_effect=inspect_removal):
            code, _out, err = self.run_tool("remove", str(self.path))
        self.assertEqual(0, code, err)
        self.assertFalse(os.path.lexists(self.path))
        for name in names:
            self.assertEqual(name.encode(), (self.main / name / "marker").read_bytes())

    def test_an_extra_byte_in_one_file_prevents_only_that_link(self) -> None:
        # The pinned version is the same, but the bytes are not.
        (self.main / "requirements-semgrep.txt").write_bytes(b"tool==1\n\n")

        code, out, err = self.run_tool("add", "--detach", str(self.path))

        self.assertEqual(0, code, err)
        self.assertTrue((self.path / ".venv").samefile(self.main / ".venv"))
        self.assertFalse(os.path.lexists(self.path / ".venv-semgrep"))
        self.assertIn("requirements-semgrep.txt", out)

    def test_link_keeps_a_private_environment_and_repairs_only_a_missing_one(self) -> None:
        self.git(self.main, "worktree", "add", "-q", "--detach", str(self.path))
        own = self.path / ".venv-semgrep"
        own.mkdir()
        (own / "local").write_bytes(b"private")
        (self.main / "requirements-dev.txt").unlink()

        code, _out, err = self.run_tool("link", str(self.path))
        self.assertEqual(0, code, err)
        self.assertFalse(os.path.lexists(self.path / ".venv"))
        self.git(self.main, "restore", "requirements-dev.txt")
        code, _out, err = self.run_tool("link", str(self.path))
        self.assertEqual(0, code, err)
        self.assertTrue((self.path / ".venv").samefile(self.main / ".venv"))
        self.assertEqual(b"private", (own / "local").read_bytes())
        self.assertFalse(git_worktrees.is_reparse_point(str(own)))

    def test_a_dirty_worktree_keeps_its_links(self) -> None:
        code, _out, err = self.run_tool("add", "--detach", str(self.path))
        self.assertEqual(0, code, err)
        (self.path / "draft.txt").write_bytes(b"draft")

        code, _out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(1, code)
        self.assertIn("has changes", err)
        for name in (".venv", ".venv-semgrep"):
            self.assertTrue((self.path / name).samefile(self.main / name))

    def test_a_missing_main_environment_leaves_no_dangling_link(self) -> None:
        (self.main / ".venv").rename(self.main / ".venv-spare")

        code, out, err = self.run_tool("add", "--detach", str(self.path))

        self.assertEqual(0, code, err)
        self.assertFalse(os.path.lexists(self.path / ".venv"))
        self.assertIn(f"build {self.main / '.venv'} from requirements-dev.txt", out)
        self.assertTrue((self.path / ".venv-semgrep").samefile(self.main / ".venv-semgrep"))


class RemoveTests(WorktreeCase):
    def setUp(self) -> None:
        super().setUp()
        self.path = self.base / "wt"
        code, _out, err = self.run_tool("add", "-b", "probe", str(self.path))
        self.assertEqual(0, code, err)

    def test_the_links_go_first_so_the_worktree_goes_whole_and_the_modules_stay(self) -> None:
        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertIn("web: link removed", out)
        self.assertFalse(os.path.lexists(self.path), "Git leaves a directory holding a link")
        self.assertFalse(self.registered(self.path))
        self.assert_main_modules_intact()

    def test_a_worktree_with_changes_is_refused_before_a_link_is_touched(self) -> None:
        (self.path / "draft.txt").write_text("not committed", encoding="utf-8")

        code, _out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(1, code)
        self.assertIn("has changes", err)
        self.assertTrue(self.registered(self.path))
        self.assertTrue(git_worktrees.is_reparse_point(str(self.path / "web" / "node_modules")))

    def test_a_locked_worktree_is_refused_before_a_link_is_touched(self) -> None:
        self.git(self.main, "worktree", "lock", "--reason", "in use", str(self.path))

        code, _out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(1, code)
        self.assertIn("is locked (in use)", err)
        self.assertTrue(git_worktrees.is_reparse_point(str(self.path / "desktop" / "node_modules")))

    def test_files_of_its_own_in_tmp_are_named_with_their_size_before_anything_goes(self) -> None:
        kept = self.path / "tmp" / "inspector-wait" / "measure"
        kept.mkdir(parents=True)
        (kept / "after.jsonl").write_bytes(b"x" * 3000)
        loose = self.path / "tmp" / "records" / "notes.log"
        (loose.parent / "x").mkdir(parents=True)
        (loose.parent / "x" / "record.json").write_text("{}", encoding="utf-8")
        loose.write_bytes(b"y")

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual((1, ""), (code, out))
        self.assertIn("tmp/inspector-wait  3 KB", err)
        self.assertIn("tmp/records/notes.log  1 KB", err)
        self.assertTrue((kept / "after.jsonl").is_file())
        self.assertTrue(git_worktrees.is_reparse_point(str(self.path / "web" / "node_modules")))

        code, _out, err = self.run_tool("remove", "--discard-tmp", str(self.path))

        self.assertEqual(0, code, err)
        self.assertFalse(os.path.lexists(self.path))
        self.assert_main_modules_intact()

    def test_run_records_and_empty_directories_in_tmp_need_no_flag(self) -> None:
        for name in ("b4", "records/x"):
            directory = self.path / "tmp" / name
            directory.mkdir(parents=True)
            (directory / "record.json").write_text("{}", encoding="utf-8")
            (directory / "step.log").write_text("ok", encoding="utf-8")
        (self.path / "tmp" / "empty").mkdir()

        code, _out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertFalse(os.path.lexists(self.path))

    @unittest.skipUnless(
        sys.platform == "win32", "Git leaves a junction behind, and only Windows has one"
    )
    def test_what_git_leaves_behind_is_reported_and_not_deleted(self) -> None:
        with mock.patch.object(worktree, "unlink_directory"):
            code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertIn(f"left in {self.path}, which Git did not remove", out)
        self.assert_main_modules_intact()


class KeepRecordsTests(WorktreeCase):
    """`remove` moves the run records main's HEAD can be judged by into its `tmp/records/`."""

    def setUp(self) -> None:
        super().setUp()
        self.path = self.base / "wt"
        code, _out, err = self.run_tool("add", "-b", "probe", str(self.path))
        self.assertEqual(0, code, err)
        self.head = self.git(self.main, "rev-parse", "HEAD").strip()

    def record(self, directory: Path, head: str, *, dirty: bool = False, **more: Any) -> Path:
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / "record.json"
        written = {"tree": {"head": head, "dirty": dirty}, **more}
        path.write_text(json.dumps(written), encoding="utf-8")
        return path

    def branch_commit(self) -> str:
        self.git(self.path, "commit", "-q", "--allow-empty", "-m", "chore: a commit on the branch")
        return self.git(self.path, "rev-parse", "HEAD").strip()

    def kept(self) -> set[str]:
        return {path.parent.name for path in self.main.glob("tmp/records/*/record.json")}

    def test_the_records_of_a_merged_branch_s_commits_move_but_those_repeated_since(self) -> None:
        def ran(finished: str, *steps: tuple[str, int]) -> dict[str, Any]:
            return {
                "finished": finished,
                "steps": [{"argv": [name], "cwd": "", "exit": code} for name, code in steps],
            }

        first = self.branch_commit()
        last = self.branch_commit()
        unmerged = self.git(self.path, "commit-tree", "-m", "chore: aside", "HEAD^{tree}").strip()
        records = self.path / "tmp" / "records"
        self.record(records / "suite", first, **ran("2026-01-01T10", ("browser", 0), ("lint", 0)))
        self.record(records / "broken", first, **ran("2026-01-01T09", ("lint", 1)))
        self.record(records / "again", last, **ran("2026-01-01T11", ("lint", 0), ("units", 1)))
        self.record(records / "units", first, **ran("2026-01-01T08", ("units", 0)))
        self.record(records / "aside", unmerged, **ran("2026-01-01T12", ("other", 0)))
        self.git(self.main, "merge", "-q", "--no-ff", "--no-edit", "probe")

        code, _out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        # «broken» failed what «suite» and «again» passed later; «units» passed what «again» failed.
        self.assertEqual({"suite", "again", "units"}, self.kept())

    def test_a_kept_record_goes_after_its_day_and_one_without_a_day_never(self) -> None:
        records = self.main / "tmp" / "records"
        for name, until in (("past", "2026-01-01\n"), ("ahead", "9999-01-01\n"), ("odd", "soon")):
            self.record(records / name, self.head)
            (records / name / worktree.KEPT_UNTIL).write_text(until, encoding="utf-8")
        self.record(records / "unmarked", self.head)
        self.record(self.path / "tmp" / "records" / "new", self.head)

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertEqual({"ahead", "odd", "unmarked", "new"}, self.kept())
        self.assertIn(f"deleted {records / 'past'}, kept until 2026-01-01", out)
        day = dt.date.fromisoformat((records / "new" / worktree.KEPT_UNTIL).read_text().strip())
        ahead = day - dt.datetime.now(dt.UTC).date()
        self.assertIn(ahead.days, (worktree.KEPT_DAYS - 1, worktree.KEPT_DAYS))

    def test_a_clean_record_at_the_main_head_moves_with_its_logs_and_survives(self) -> None:
        directory = self.path / "tmp" / "records" / "x"
        self.record(directory, self.head)
        (directory / "logs").mkdir()
        (directory / "logs" / "step.log").write_text("ok\n", encoding="utf-8")

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertFalse(os.path.lexists(self.path))
        kept = self.main / "tmp" / "records" / "x"
        self.assertEqual(
            {"tree": {"head": self.head, "dirty": False}},
            json.loads((kept / "record.json").read_bytes()),
        )
        self.assertEqual("ok\n", (kept / "logs" / "step.log").read_text(encoding="utf-8"))
        self.assertIn(f"kept tmp/records/x as {kept}", out)

    def test_a_record_at_a_commit_outside_main_goes_with_the_worktree(self) -> None:
        self.record(self.path / "tmp" / "records" / "y", self.branch_commit())

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertNotIn("kept", out)
        self.assertFalse((self.main / "tmp" / "records" / "y").exists())
        self.assertFalse(os.path.lexists(self.path))

    def test_a_dirty_record_at_the_main_head_is_not_moved(self) -> None:
        self.record(self.path / "tmp" / "records" / "z", self.head, dirty=True)

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertNotIn("kept", out)
        self.assertFalse((self.main / "tmp" / "records" / "z").exists())
        self.assertFalse(os.path.lexists(self.path))

    def test_a_name_already_in_the_main_records_gets_a_numbered_destination(self) -> None:
        taken = self.main / "tmp" / "records" / "x"
        taken.mkdir(parents=True)
        (taken / "keep.txt").write_text("already here", encoding="utf-8")
        self.record(self.path / "tmp" / "records" / "x", self.head)

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertEqual("already here", (taken / "keep.txt").read_text(encoding="utf-8"))
        numbered = self.main / "tmp" / "records" / "x-2"
        self.assertTrue((numbered / "record.json").is_file())
        self.assertIn(f"kept tmp/records/x as {numbered}", out)

    def test_a_gates_record_one_level_or_two_levels_down_is_found(self) -> None:
        self.record(self.path / "tmp" / f"gates-{self.head}", self.head)
        self.record(self.path / "tmp" / "gates" / self.head, self.head)

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertTrue(
            (self.main / "tmp" / "records" / f"gates-{self.head}" / "record.json").is_file()
        )
        self.assertTrue((self.main / "tmp" / "records" / self.head / "record.json").is_file())
        self.assertIn(f"kept tmp/gates-{self.head} as ", out)
        self.assertIn(f"kept tmp/gates/{self.head} as ", out)

    def test_records_laid_by_commit_and_step_are_kept_under_both_names(self) -> None:
        records = self.path / "tmp" / "records"
        for step in ("web", "browser"):
            self.record(records / self.head / step, self.head)
        self.record(records / self.head / "tried", self.head, dirty=True)

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertEqual({f"{self.head}-web", f"{self.head}-browser"}, self.kept())
        self.assertIn("run records left to go: 1,", out)

    def test_a_file_beside_a_deep_record_is_still_named(self) -> None:
        deep = self.path / "tmp" / "records" / self.head
        self.record(deep / "web", self.head)
        (deep / "notes.log").write_text("needed", encoding="utf-8")

        code, _, err = self.run_tool("remove", str(self.path))

        self.assertNotEqual(0, code)
        self.assertIn(f"tmp/records/{self.head}/notes.log", err)
        self.assertNotIn(f"tmp/records/{self.head}/web", err)

    def test_a_record_reached_through_a_link_is_not_followed(self) -> None:
        outside = self.base / "outside"
        self.record(outside, self.head)
        (self.path / "tmp").mkdir()
        worktree.link_directory(self.path / "tmp" / "linked", outside)

        code, out, err = self.run_tool("remove", str(self.path))

        self.assertEqual(0, code, err)
        self.assertNotIn("kept", out)
        self.assertFalse((self.main / "tmp" / "records" / "linked").exists())
        self.assertTrue((outside / "record.json").is_file())


class KeptChainTests(ChainCase):
    """The records `keep_records` moves hold up the chain they held up in the worktree."""

    def test_main_takes_the_chain_of_a_merged_branch_from_the_kept_records(self) -> None:
        self.record("suite", [BROWSER, LINT], self.other)
        (self.other / "docs" / "rules.md").write_text("other rules\n", encoding="utf-8")
        self.git("-C", str(self.other), "commit", "-qam", "docs: other rules")
        self.record("last", [TYPOS, SUBJECTS], self.other)
        branch = self.git("-C", str(self.other), "rev-parse", "HEAD").strip()
        self.git("merge", "-q", "--no-ff", "-m", "chore: merge the branch", branch)

        worktree.keep_records(self.repo, self.other)

        kept = [path.parent for path in self.repo.glob("tmp/records/*/record.json")]
        self.assertEqual({"suite", "last"}, {path.name for path in kept})
        now = self.record("now", [TYPOS, SUBJECTS])
        code, said = self.judged(now, *kept, required=["browser-specs"])
        self.assertEqual(run_record.PASSED, code, said)


class DefectsTests(WorktreeCase):
    """`defects`: a copy of modules where a link was due, and a worker's commit carrying `web/dist`."""

    def worktree(self, branch: str, start: str = "main") -> Path:
        path = self.base / branch
        self.git(self.main, "worktree", "add", "-q", "-b", branch, str(path), start)
        return path

    def commit_bundle(self, checkout: Path, subject: str) -> str:
        """A commit in `checkout` that changes `web/dist`, by its short hash."""

        bundle = checkout / "web" / "dist" / "index.html"
        bundle.parent.mkdir(parents=True, exist_ok=True)
        bundle.write_text(f"{subject}\n", encoding="utf-8")
        self.git(checkout, "add", "-A")
        self.git(checkout, "commit", "-q", "-m", subject)
        return self.git(checkout, "rev-parse", "--short", "HEAD").strip()

    def test_the_main_checkout_has_none_whatever_it_holds(self) -> None:
        # Its own modules are directories, and its history carries web/dist under any subject.
        self.commit_bundle(self.main, "fix: a bundle committed by hand")

        self.assertEqual([], worktree.defects(self.main))

    def test_a_worktree_with_linked_modules_and_no_bundle_commit_has_none(self) -> None:
        path = self.base / "wt"
        self.assertEqual(0, self.run_tool("add", "-b", "probe", str(path))[0])
        self.assertTrue(git_worktrees.is_reparse_point(str(path / "web" / "node_modules")))

        self.assertEqual([], worktree.defects(path))

    def test_a_copy_of_modules_beside_the_main_lockfile_is_named_with_its_fix(self) -> None:
        path = self.worktree("copied")
        (path / "web" / "node_modules").mkdir()

        found = worktree.defects(path)

        self.assertEqual(1, len(found), found)
        self.assertIn(f"{path / 'web' / 'node_modules'} is a copy of its own", found[0])
        self.assertIn(
            f"remove that copy, then run python -B {self.main / 'tests' / 'worktree.py'}"
            f" link {path}",
            found[0],
        )

    def test_a_copy_beside_another_lockfile_and_an_absent_one_are_no_defect(self) -> None:
        path = self.worktree("other-lock")
        (path / "desktop" / "package-lock.json").write_bytes(DESKTOP_LOCK.replace(b"3", b"4"))
        self.git(path, "commit", "-q", "-am", "chore: another desktop lockfile")
        (path / "desktop" / "node_modules").mkdir()

        # web has no node_modules at all, desktop a copy of its own lockfile's.
        self.assertEqual([], worktree.defects(path))

    def test_a_worker_commit_that_carries_the_bundle_is_named_by_hash_and_subject(self) -> None:
        path = self.worktree("worker")
        first = self.commit_bundle(path, "fix: the drawer closes on escape")
        self.commit_bundle(path, "build(web): rebuild the bundle on the integrated head")
        second = self.commit_bundle(path, "feat(web): a wider rail")

        found = worktree.defects(path)

        self.assertEqual(2, len(found), found)
        self.assertTrue(
            found[0].startswith(f"commit {second} (feat(web): a wider rail) carries web/dist"),
            found,
        )
        self.assertTrue(
            found[1].startswith(f"commit {first} (fix: the drawer closes on escape)"), found
        )
        self.assertIn("only the integrator rebuilds it", found[0])

    def test_the_integrator_rebuild_is_no_defect(self) -> None:
        path = self.worktree("integration")
        self.commit_bundle(path, "build(web): rebuild the bundle on the integrated head")

        self.assertEqual([], worktree.defects(path))

    def test_a_merge_that_brings_a_bundle_change_is_no_defect_on_its_own(self) -> None:
        self.git(self.main, "branch", "side")
        side = self.base / "side"
        self.git(self.main, "worktree", "add", "-q", str(side), "side")
        (side / "notes.txt").write_text("side\n", encoding="utf-8")
        self.git(side, "add", "-A")
        self.git(side, "commit", "-q", "-m", "docs: a note from the side")
        path = self.worktree("merging")
        # The merge itself changes web/dist, which neither parent has.
        self.git(path, "merge", "-q", "--no-ff", "--no-commit", "side")
        bundle = path / "web" / "dist" / "index.html"
        bundle.parent.mkdir(parents=True)
        bundle.write_text("merged\n", encoding="utf-8")
        self.git(path, "add", "-A")
        self.git(path, "commit", "-q", "-m", "chore: merge side")
        self.assertIn(
            "web/dist/index.html",
            self.git(path, "show", "--first-parent", "--name-only", "--format=", "HEAD"),
        )

        self.assertEqual([], worktree.defects(path))

    def test_with_no_main_branch_the_bundle_rule_is_not_judged(self) -> None:
        path = self.worktree("worker")
        self.commit_bundle(path, "fix: the drawer closes on escape")
        self.git(self.main, "branch", "-q", "-m", "main", "trunk")

        self.assertEqual([], worktree.defects(path))


if __name__ == "__main__":
    unittest.main()
