"""What `tests/run_record.py` owes: a record that says where and on what it ran, and a check that holds it to that.

Every working tree here is a repository this test made, and a second worktree of it;
the record of a whole `gates` run is the one exception, made in this checkout with
its steps stood in for.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import re
import sys
import tempfile
import unittest
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast
from unittest import mock

from server import git_worktrees, processes, store_lock
from tests import (
    heavy_gate,
    isolated,
    legacy_lock,
    ready_tree,
    run_record,
    run_record_wait,
    unit_environment,
)
from windows import release

ROOT = Path(__file__).resolve().parents[1]
#: The mark the spec reporter of `node --test` starts its totals with: INFORMATION SOURCE.
SPEC = chr(0x2139)


class ProgramPathTests(unittest.TestCase):
    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        here = mock.patch.object(run_record.Path, "cwd", return_value=self.root)
        here.start()
        self.addCleanup(here.stop)
        self.name = os.path.join("env", "tool.exe")

    def program(self, directory: str) -> str:
        path = self.root / directory / self.name
        path.parent.mkdir(parents=True)
        path.write_bytes(b"")
        path.chmod(0o755)
        return str(path)

    def test_a_relative_program_is_the_one_the_working_directory_has(self) -> None:
        web = self.root / "web"
        above = os.path.join("..", self.name)
        at_root = self.program(".")
        self.assertEqual([at_root, "-m", "x"], run_record._resolved([above, "-m", "x"], web))
        # Named from where `run` was started, as the records made so far name it.
        self.assertEqual([at_root], run_record._resolved([self.name], web))
        own = self.program("web")
        self.assertEqual([own], run_record._resolved([self.name], web))
        wrapped = ["heavy-gate", "quiet", "--", above]
        self.assertEqual(at_root, run_record._resolved(wrapped, web)[-1])

    def test_a_name_found_nowhere_is_not_made_into_a_path(self) -> None:
        with mock.patch.object(run_record.shutil, "which", return_value=None):
            for program in ("missing", self.name):
                self.assertEqual([program], run_record._resolved([program], self.root))


class StepNameTests(unittest.TestCase):
    def test_commands_that_differ_past_the_cut_have_names_of_their_own_that_stay_as_given(
        self,
    ) -> None:
        related = "npx vitest related --run --maxWorkers=2 src/features/input-requests/"
        one, two = (run_record._step_name(related + name, ()) for name in ("One.vue", "Two.vue"))
        self.assertNotEqual(one, two)
        for name in (one, two):
            self.assertLessEqual(len(name), run_record.STEP_NAME_LENGTH)
            self.assertEqual(name, run_record._step_name(name, ()))
        # Whatever stands at the cut, a name given back as `--name` is the same step's name.
        for length in range(45, 75):
            name = run_record._step_name("a" * length + " -- " + "b" * 40, ())
            self.assertEqual(name, run_record._step_name(name, ()))
        self.assertEqual("typos", run_record._step_name("typos", ()))
        self.assertEqual(f"{one}-2", run_record._step_name(related + "One.vue", {one}))


class TreeCase(unittest.TestCase):
    """A repository and its second worktree of the test's own: a copy of what `prepare` makes.

    A subclass that needs more in them extends `prepare`, not `setUp`: `prepare` runs once in
    a process for all the tests that share it, so it leaves nothing but files and commits.
    """

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-record-", ignore_cleanup_errors=True)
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
        own = self.root
        ready_tree.copy_for(self, type(self).prepare, self._make, own)
        self._place(own)

    def _place(self, root: Path) -> None:
        self.root, self.repo, self.other = root, root / "repo", root / "other"

    def _make(self, root: Path) -> None:
        self._place(root)
        self.prepare()

    def prepare(self) -> None:
        """Make the repository and its second worktree, in `self.repo` and `self.other`."""

        self.repo.mkdir()
        self.git("init", "-b", "main")
        self.write("server/app.py", "print('one')\n")
        self.write(".gitignore", "/tmp/\n")
        self.commit("feat: the first commit")
        self.git("worktree", "add", "-b", "other", str(self.other))

    def git(self, *arguments: str, cwd: Path | None = None) -> str:
        result = processes.run_text(
            [
                "git",
                "-C",
                str(cwd or self.repo),
                "-c",
                "user.name=Test User",
                "-c",
                "user.email=test@example.invalid",
                *arguments,
            ]
        )
        self.assertEqual(0, result.returncode, result.stderr)
        return result.stdout

    def write(self, name: str, text: str) -> None:
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))

    def commit(self, subject: str) -> None:
        self.git("add", "-A")
        self.git("commit", "-m", subject)

    def record_of(self, tree: Path, run: str = "run") -> Path:
        """A record of a one-step run made in `tree` as it is now, kept in its ignored `tmp/run`."""

        out = tree / "tmp" / run
        out.mkdir(parents=True, exist_ok=True)
        log = out / "only.log"
        log.write_bytes(b"one\n")
        started = run_record.begin(tree, {"python": "3.11.0"})
        step = run_record.step("only", [sys.executable, "-c", "print('one')"], tree, log, 0)
        return run_record.write(out, started, [step], 0)

    def checked(self, record: Path, tree: Path, *required: str) -> tuple[int, str]:
        demands = [word for name in required for word in ("--require", name)]
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = run_record.main(["check", *demands, str(record), "--tree", str(tree)])
        return code, output.getvalue()


class CheckTests(TreeCase):
    def test_a_record_of_this_tree_as_it_is_is_accepted(self) -> None:
        record = self.record_of(self.repo)

        code, said = self.checked(record, self.repo)

        self.assertEqual(0, code, said)
        head = self.git("rev-parse", "HEAD").strip()
        self.assertIn(f"accepted: {record} was made in ", said)
        self.assertIn(f" at {head}; passed: only exit=0", said)

    def test_an_accepted_record_of_a_failed_run_exits_apart_from_a_pass_and_a_refusal(
        self,
    ) -> None:
        out = self.repo / "tmp" / "failed"
        out.mkdir(parents=True)
        log = out / "step.log"
        log.write_bytes(b"x\n")
        steps = [
            run_record.step("lint", ["lint"], self.repo, log, 0),
            run_record.step("unit", ["unit"], self.repo, log, 2),
            run_record.step("web", ["web"], self.repo, log, None),
        ]
        failed = run_record.write(out, run_record.begin(self.repo, {}), steps, 1)
        nothing = run_record.write(self.repo / "tmp", run_record.begin(self.repo, {}), [], 1)

        code, said = self.checked(failed, self.repo)

        # The codes `check --help` documents: 0 passed, 1 failed, 3 refused.
        self.assertEqual(1, code, said)
        self.assertIn("; failed: unit, web; ran: lint exit=0, unit exit=2, web exit=None", said)
        self.assertNotIn("passed", said)
        code, said = self.checked(nothing, self.repo)
        self.assertEqual(1, code)
        self.assertIn("; failed: no step ran; ran: \n", said)
        self.assertEqual(0, self.checked(self.record_of(self.repo), self.repo)[0])
        self.assertEqual(3, self.checked(failed, self.other)[0])
        with contextlib.redirect_stdout(io.StringIO()) as helped, self.assertRaises(SystemExit):
            run_record.main(["check", "--help"])
        for line in (
            "0  accepted, and the run it records passed",
            "1  accepted, and the run it records failed",
            "3  refused",
        ):
            self.assertIn(line, helped.getvalue())

    def test_an_unpacked_copy_inside_a_checkout_cannot_use_its_parents_record(self) -> None:
        record = self.record_of(self.repo)
        copy = self.repo / "tmp" / "unpacked"
        self.write("tmp/unpacked/VERSION", "0.0.0\n")

        code, reason = self.checked(record, copy)

        self.assertEqual(run_record.REFUSED, code, reason)
        self.assertIn(git_worktrees.canonical(copy), reason)
        self.assertTrue(run_record.unrecordable(run_record.tree_state(copy)))
        self.assertEqual(0, self.checked(record, self.repo)[0])

    def test_a_step_that_may_read_its_worktree_counts_in_no_other(self) -> None:
        # Both trees are at the same commit and clean: only which tree it is differs.
        # What reads the commit alone counts in both, as `tests/test_commit_steps.py` says.
        record = self.record_of(self.other)

        code, said = self.checked(record, self.repo)

        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("reads every file or commit", said)
        # The present control: that record is accepted where it was made.
        self.assertEqual(0, self.checked(record, self.other)[0])

    def test_a_record_made_at_another_commit_is_refused(self) -> None:
        record = self.record_of(self.repo)
        before = self.git("rev-parse", "HEAD").strip()
        self.write("server/app.py", "print('two')\n")
        self.commit("fix: the second commit")
        after = self.git("rev-parse", "HEAD").strip()

        code, said = self.checked(record, self.repo)

        self.assertEqual(run_record.REFUSED, code)
        self.assertIn(f"it was made at commit {before}, and this tree is at {after}", said)
        self.assertNotIn("it was made in ", said)

    def test_a_clean_record_is_refused_once_the_tree_has_changes_and_accepted_again_without(
        self,
    ) -> None:
        record = self.record_of(self.repo)
        self.write("server/app.py", "print('edited')\n")

        code, said = self.checked(record, self.repo)

        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("it was made in a clean tree, and this tree has uncommitted changes", said)
        self.assertNotIn("changed the tree itself", said, "it changed after the run, not in it")
        self.write("server/app.py", "print('one')\n")
        self.assertEqual(0, self.checked(record, self.repo)[0])

    def test_a_record_of_uncommitted_changes_holds_for_those_changes_only(self) -> None:
        self.write("server/app.py", "print('edited')\n")
        self.write("server/new.py", "print('new')\n")
        record = self.record_of(self.repo)
        self.assertEqual(0, self.checked(record, self.repo)[0])

        for name, text in (("server/app.py", "print('edited again')\n"), ("server/new.py", "x\n")):
            with self.subTest(changed=name):
                kept = (self.repo / name).read_bytes()
                self.write(name, text)
                code, said = self.checked(record, self.repo)
                self.assertEqual(run_record.REFUSED, code)
                self.assertIn("it was made on other uncommitted changes than this tree has", said)
                (self.repo / name).write_bytes(kept)
        self.assertEqual(0, self.checked(record, self.repo)[0])

    def test_staging_what_is_on_disk_leaves_a_record_of_it_accepted(self) -> None:
        self.write("server/app.py", "print('edited')\n")
        self.write("server/new.py", "print('new')\n")
        record = self.record_of(self.repo)

        for staging in (("add", "server/app.py"), ("add", "-N", "server/new.py"), ("add", "-A")):
            with self.subTest(git=staging):
                self.git(*staging)
                code, said = self.checked(record, self.repo)
                self.assertEqual(0, code, said)
        # Staged in a clean tree too: taking a file out of the index leaves it on disk as committed.
        self.git("reset", "-q")
        self.write("server/app.py", "print('one')\n")
        (self.repo / "server" / "new.py").unlink()
        clean = self.record_of(self.repo, "clean")
        self.git("rm", "-q", "--cached", "server/app.py")
        self.assertEqual(0, self.checked(clean, self.repo)[0])
        # The control: what is staged differs from the record once the content on disk does.
        self.git("reset", "-q")
        self.write("server/app.py", "print('edited')\n")
        record = self.record_of(self.repo)
        self.write("server/app.py", "print('edited again')\n")
        self.git("add", "server/app.py")
        code, said = self.checked(record, self.repo)
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("it was made on other uncommitted changes than this tree has", said)

    def test_an_untracked_file_counts_where_git_status_hides_untracked_files(self) -> None:
        self.git("config", "status.showUntrackedFiles", "no")
        record = self.record_of(self.repo)
        self.write("tests/test_new.py", "print('new')\n")

        code, said = self.checked(record, self.repo)

        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("it was made in a clean tree, and this tree has uncommitted changes", said)
        made = self.record_of(self.repo, "with-file")
        self.write("tests/test_new.py", "print('other')\n")
        self.assertIn("other uncommitted changes", self.checked(made, self.repo)[1])
        # The control: without the file the tree is the clean one the first record was made in.
        (self.repo / "tests" / "test_new.py").unlink()
        self.assertEqual(0, self.checked(record, self.repo)[0])

    def test_a_record_of_another_format_is_refused_with_its_format(self) -> None:
        record = self.record_of(self.repo)
        older = json.loads(record.read_text(encoding="utf-8"))
        record.write_text(json.dumps({**older, "format": 1}), encoding="utf-8")

        code, said = self.checked(record, self.repo)

        self.assertEqual(run_record.REFUSED, code)
        self.assertIn(
            f"is a run record of format 1, and this check compares a tree as format {run_record.FORMAT}",
            said,
        )

    def test_what_is_not_a_record_or_not_a_tree_is_refused(self) -> None:
        broken = self.root / "broken.json"
        broken.write_text('{"tree": {}}', encoding="utf-8")
        code, said = self.checked(broken, self.repo)
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("is not a readable run record", said)

        plain = self.root / "plain"
        plain.mkdir()
        code, said = self.checked(self.record_of(self.repo), plain)
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("is not a Git working tree", said)

    def test_a_result_directory_the_tree_sees_is_warned_about_and_an_ignored_one_is_not(
        self,
    ) -> None:
        seen = self.repo / "results"
        seen.mkdir()
        warning = run_record.placement_warning(self.repo, seen)
        assert warning is not None
        self.assertIn("not ignored", warning)
        ignored = self.repo / "tmp" / "run"
        ignored.mkdir(parents=True)
        self.assertIsNone(run_record.placement_warning(self.repo, ignored))
        self.assertIsNone(run_record.placement_warning(self.repo, self.root / "outside"))


class RequireTests(TreeCase):
    """`check --require NAME`: a record that does not show the step ran attests nothing about it."""

    def record_with(self, exits: dict[str, int | None]) -> Path:
        """A record made in this tree as it is now, of one step a name, each with its exit code."""

        out = self.repo / "tmp" / "steps"
        out.mkdir(parents=True, exist_ok=True)
        log = out / "step.log"
        log.write_bytes(b"x\n")
        steps = [
            run_record.step(name, [name], self.repo, log, code) for name, code in exits.items()
        ]
        result = 0 if all(code == 0 for code in exits.values()) else 1
        return run_record.write(out, run_record.begin(self.repo, {}), steps, result)

    def test_a_record_without_a_required_step_is_refused_naming_the_step(self) -> None:
        record = self.record_with({"unit": 0, "subjects": 0})

        code, said = self.checked(record, self.repo, "typos")

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"refused: {record} has no step typos, which this check requires", said)
        self.assertIn("ran: unit exit=0, subjects exit=0", said)
        self.assertNotIn("accepted", said)
        # The control: the same record without the requirement passes as it always has.
        code, said = self.checked(record, self.repo)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("; passed: unit exit=0, subjects exit=0", said)

    def test_only_the_required_steps_the_record_lacks_are_named(self) -> None:
        record = self.record_with({"typos": 0, "unit": 0})

        code, said = self.checked(record, self.repo, "typos", "subjects", "ruff")

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("has no step subjects, ruff, which this check requires", said)
        self.assertNotIn("no step typos", said)

    def test_a_required_step_that_ran_and_passed_is_accepted(self) -> None:
        record = self.record_with({"unit": 0, "typos": 0})

        code, said = self.checked(record, self.repo, "typos")

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("; passed: unit exit=0, typos exit=0", said)

    def test_a_required_step_that_failed_or_was_refused_fails_the_check_naming_it(self) -> None:
        for exit_code in (2, None):
            with self.subTest(exit=exit_code):
                record = self.record_with({"unit": 0, "typos": exit_code})

                code, said = self.checked(record, self.repo, "typos")

                self.assertEqual(run_record.FAILED, code, said)
                self.assertIn("; failed: typos (required); ran: ", said)

    def test_a_required_step_does_not_turn_a_refusal_of_another_tree_into_an_acceptance(
        self,
    ) -> None:
        record = self.record_with({"typos": 0})
        (self.other / "server" / "app.py").write_text("print('tried')\n", encoding="utf-8")

        code, said = self.checked(record, self.other, "typos")

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("does not describe", said)


class RunTests(TreeCase):
    """`run`: the checks no gate step is, a command at a time, into one record of one tree state."""

    def setUp(self) -> None:
        super().setUp()
        self.out = self.repo / "tmp" / "checks"
        versions = mock.patch.object(run_record, "tool_versions", return_value={"python": "3"})
        versions.start()
        self.addCleanup(versions.stop)
        # The machine's gate is another checkout's business; a test asks a stand-in.
        note = mock.patch.object(heavy_gate, "load_note", return_value=None)
        self.load_note = note.start()
        self.addCleanup(note.stop)

    def ran(
        self,
        *command: str,
        name: str | None = None,
        environment: dict[str, str] | None = None,
        allow_dirty: bool = False,
        cwd: Path | None = None,
    ) -> tuple[int, str]:
        with contextlib.redirect_stdout(io.StringIO()) as said:
            code = run_record.run(
                self.out,
                command,
                cwd=(cwd or self.repo).resolve(),
                name=name,
                environment=os.environ if environment is None else environment,
                root=self.repo,
                allow_dirty=allow_dirty,
            )
        return code, said.getvalue()

    def recorded(self) -> dict:
        return json.loads((self.out / run_record.NAME).read_text(encoding="utf-8"))

    def test_each_command_joins_the_record_of_the_tree_as_it_is_and_check_holds_it(self) -> None:
        passing = ("python", "-c", "print('Ran 4 tests in 0.2s')")
        failing = ("python", "-c", "import sys; sys.stderr.write('broke\\n'); raise SystemExit(5)")

        self.assertEqual(0, self.ran(*passing)[0])
        code, said = self.ran(*failing, name="unit")
        self.assertEqual(5, code, "the exit code is the command's")
        self.assertEqual(5, self.ran(*failing, name="unit")[0])

        record = self.recorded()
        names = ["python--c-print-Ran-4-tests-in-0.2s", "unit", "unit-2"]
        self.assertEqual(names, [entry["name"] for entry in record["steps"]])
        self.assertEqual([0, 5, 5], [entry["exit"] for entry in record["steps"]])
        self.assertEqual(4, record["steps"][0]["tests"])
        self.assertNotIn("tests", record["steps"][1], "a log that counts nothing is no test step")
        self.assertEqual(sys.executable, record["steps"][0]["argv"][0])
        self.assertEqual(1, record["result"])
        self.assertIn(b"broke", (self.out / "logs" / "unit.log").read_bytes())
        self.assertRegex(said, r"(?m)^unit +exit=5  broke$")
        code, said = self.checked(self.out / run_record.NAME, self.repo)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("; failed: unit, unit-2; ran: ", said)

    def test_a_wrapper_of_the_gate_changes_neither_the_name_nor_the_program_a_record_keeps(
        self,
    ) -> None:
        # The gate's own part here is a script of its name that starts the command after `--`.
        gate = self.repo / "tmp" / "heavy_gate.py"
        gate.parent.mkdir(parents=True)
        gate.write_text(
            "import subprocess, sys\n"
            "raise SystemExit(subprocess.call(sys.argv[sys.argv.index('--') + 1 :]))\n",
            encoding="utf-8",
        )
        wrapper = ("python", str(gate), "quiet", "--")
        self.assertEqual(0, self.ran(*wrapper, "python", "-m", "platform")[0])
        entry = self.recorded()["steps"][0]
        self.assertEqual("python--m-platform", entry["name"])
        self.assertEqual(
            [sys.executable, str(gate), "quiet", "--", sys.executable, "-m", "platform"],
            entry["argv"],
        )

    def test_a_command_the_chain_cannot_read_is_told_before_it_starts(self) -> None:
        real = isolated._run_step
        said_first: list[str] = []

        def step(run: isolated.Run, log: Path, environment: Mapping[str, str]) -> int:
            said_first.append(cast("io.StringIO", sys.stdout).getvalue())
            return real(run, log, environment)

        with mock.patch.object(isolated, "_run_step", side_effect=step):
            self.ran("python", "tests/heavy_gate.py", "run", "--new-flag", "--", "typos")
            self.ran("python", "-c", "pass")
            self.ran("python", "tests/affected.py", "HEAD~1..HEAD")
            self.ran("python", "tests/commit_subjects.py")
        self.assertIn("is not a form of the heavy-process gate the chain reads", said_first[0])
        self.assertIn("no rule of the chain says what this command reads", said_first[1])
        self.assertEqual(["", ""], said_first[2:])

    def test_a_program_no_directory_has_is_refused_before_the_step_and_not_recorded(self) -> None:
        (self.repo / "tmp" / "sub").mkdir(parents=True)
        code, said = self.ran("../none/python.exe", "-m", "platform", cwd=self.repo / "tmp/sub")
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("there is no program ../none/python.exe from", said)
        self.assertFalse((self.out / run_record.NAME).exists())

        # A name found nowhere on PATH, alone or inside a wrapper of the gate.
        for command in (("no-such-tool",), ("heavy-gate", "quiet", "--", "no-such-tool", "-v")):
            with self.subTest(command=command):
                code, said = self.ran(*command)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertRegex(said, r"there is no program (?:heavy-gate|no-such-tool) on PATH")
                self.assertFalse((self.out / run_record.NAME).exists())

    @unittest.skipUnless(sys.platform == "win32", "the codes are Windows' own")
    def test_a_process_windows_ended_before_its_program_ran_is_not_recorded(self) -> None:
        unstarted = "import os; os._exit(0xC0000142 - 2**32)"
        code, said = self.ran("python", "-c", unstarted, name="unit")
        self.assertEqual(0xC0000142, code & 0xFFFFFFFF)
        self.assertRegex(said, "not recorded: .*before the program ran: 0xC0000142")
        self.assertFalse((self.out / run_record.NAME).exists())
        # A crash of the program itself is a result, and stays one.
        self.ran("python", "-c", "import os; os._exit(0xC0000005 - 2**32)", name="unit")
        self.assertEqual(["unit"], [entry["name"] for entry in self.recorded()["steps"]])
        self.assertEqual(run_record.FAILED, self.checked(self.out, self.repo)[0])

    def test_a_step_gets_none_of_the_clients_colour_switches(self) -> None:
        out = self.repo / "tmp" / "colour"
        said = "import os; print([os.environ.get(n) for n in ('NO_COLOR', 'FORCE_COLOR', 'KEPT')])"
        given = {"NO_COLOR": "1", "FORCE_COLOR": "3", "KEPT": "yes"}
        with (
            mock.patch.dict(os.environ, given),
            mock.patch.object(run_record, "run", side_effect=run_record.run) as ran,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            real = ran.side_effect
            ran.side_effect = lambda *a, **k: real(*a, **{**k, "root": self.repo})
            code = run_record.main(
                [
                    *("run", "--out", str(out), "--name", "colour", "--cwd", str(self.repo)),
                    *("--", "python", "-c", said),
                ]
            )
        self.assertEqual(0, code)
        self.assertEqual(
            "[None, None, 'yes']", (out / "logs" / "colour.log").read_text(encoding="utf-8").strip()
        )

    def test_a_change_during_one_step_leaves_the_steps_before_it_standing(self) -> None:
        self.assertEqual(0, self.ran("python", "-m", "mypy", "--version", name="before")[0])
        edit = "open('server/app.py', 'a').write('# more\\n')"
        code, said = self.ran("python", "-c", edit, name="during")
        self.assertEqual(0, code, said)
        self.assertIn("the tree changed while during ran", said)
        self.git("checkout", "--", "server/app.py")

        # The tree is as it was, and the step that saw another one still counts for nothing.
        for later in (None, "after"):
            if later:
                self.assertEqual(0, self.ran("python", "-c", "pass", name=later)[0])
            code, said = self.checked(self.out, self.repo)
            self.assertEqual(run_record.FAILED, code, said)
            self.assertIn("before exit=0", said)
            self.assertIn("during exit=None (the tree changed while it ran)", said)
            self.assertRegex(said, r"(?m)^failed: during$")
        self.assertEqual(
            [False, True, False],
            [run_record.TREE_CHANGED in entry for entry in self.recorded()["steps"]],
        )

    def test_a_new_record_starts_when_its_command_did_and_finishes_when_it_ended(self) -> None:
        # The record's clock stands still but for the command, which takes an hour of it.
        start = datetime(2030, 1, 1, 9, 0, tzinfo=UTC)
        clock = mock.Mock()
        clock.now.return_value = start
        real = isolated._run_step

        def an_hour_long(run: isolated.Run, log: Path, environment: Mapping[str, str]) -> int:
            clock.now.return_value = start + timedelta(hours=1)
            return real(run, log, environment)

        with (
            mock.patch.object(run_record, "datetime", clock),
            mock.patch.object(isolated, "_run_step", side_effect=an_hour_long),
        ):
            self.assertEqual(0, self.ran("python", "-c", "pass")[0])

        record = self.recorded()
        self.assertEqual(start, datetime.fromisoformat(record["started"]))
        self.assertEqual(start + timedelta(hours=1), datetime.fromisoformat(record["finished"]))

    def test_check_takes_the_directory_run_wrote_the_record_in(self) -> None:
        self.ran("python", "-c", "pass", name="reads")

        by_file = self.checked(self.out / run_record.NAME, self.repo)
        by_directory = self.checked(self.out, self.repo)

        self.assertEqual(run_record.PASSED, by_directory[0], by_directory[1])
        self.assertEqual(by_file, by_directory)

    def test_a_tree_that_changed_since_the_record_gets_a_new_one_and_is_told_why(self) -> None:
        self.ran("python", "-c", "pass", name="first")
        self.write("server/app.py", "print('edited')\n")

        code, said = self.ran("python", "-c", "pass", name="second", allow_dirty=True)

        self.assertEqual(0, code)
        self.assertIn("a new record replaces ", said)
        self.assertIn("it was made in a clean tree, and this tree has uncommitted changes", said)
        self.assertEqual(["second"], [entry["name"] for entry in self.recorded()["steps"]])
        self.assertTrue(self.recorded()["tree"]["dirty"])
        self.assertEqual(run_record.PASSED, self.checked(self.out / run_record.NAME, self.repo)[0])

    def test_a_run_that_changes_the_tree_says_so_and_check_names_it_when_it_refuses(self) -> None:
        self.ran("python", "-c", "pass", name="reads")
        self.assertEqual([], self.recorded()["changed_by_run"])
        rewrite = "open('server/app.py', 'w').write('built\\n')"

        self.ran("python", "-c", rewrite, name="builds")

        said = self.checked(self.out / run_record.NAME, self.repo)[1]
        self.assertIn(
            "; the run it records changed the tree itself: it was made in a clean tree,"
            " and this tree has uncommitted changes",
            said,
        )

    def test_a_failed_command_says_which_heavy_runs_were_going_and_a_passing_one_does_not(
        self,
    ) -> None:
        self.load_note.return_value = "heavy runs were going as this run ended: R"

        said = self.ran("python", "-c", "pass")[1]
        self.assertNotIn("heavy runs were going", said)
        self.load_note.assert_not_called()
        said = self.ran("python", "-c", "raise SystemExit(1)")[1]
        self.assertIn("heavy runs were going as this run ended: R\n", said)

    def test_the_command_runs_in_the_environment_given_and_under_no_lease(self) -> None:
        show = "import os; print(os.environ.get('VALKAMA_PROBE'), os.environ.get(sys.argv[1]))"
        given = {
            name: value
            for name, value in os.environ.items()
            if name != legacy_lock.HELD_BY_ANCESTOR
        }
        with (
            mock.patch.object(heavy_gate, "run", side_effect=AssertionError("took a lease")),
            mock.patch.object(heavy_gate, "hold_until_exit", side_effect=AssertionError),
        ):
            code, _ = self.ran(
                "python",
                "-c",
                f"import sys; {show}",
                legacy_lock.HELD_BY_ANCESTOR,
                name="env",
                environment={**given, "VALKAMA_PROBE": "given"},
            )

        self.assertEqual(0, code)
        # No marker of a holder, so a targeted test run in it still names the holder when it fails.
        self.assertEqual(b"given None", (self.out / "logs" / "env.log").read_bytes().strip())

    def test_the_command_is_told_the_result_directory_by_the_name_the_browser_runner_reads(
        self,
    ) -> None:
        # The constant lives in the run summary, which the browser runner imports.
        source = (ROOT / "web" / "tests" / "browser" / "runSummary.ts").read_text(encoding="utf-8")
        read = re.search(r"export const recordVariable = '([A-Z_]+)'", source)
        assert read is not None, "the browser runner no longer names the variable it reads so"
        show = "import os, sys; print(os.environ.get(sys.argv[1]))"
        given = {name: value for name, value in os.environ.items() if name != read.group(1)}

        code, _ = self.ran("python", "-c", show, read.group(1), name="env", environment=given)

        self.assertEqual(0, code)
        self.assertEqual(
            str(self.out).encode(), (self.out / "logs" / "env.log").read_bytes().strip()
        )

    def during(self, first: str, then: tuple[str, ...]) -> contextlib.AbstractContextManager:
        """`_run_step` with the first run of the step named `first` doing the run `then` meanwhile.

        Two runs into one `out` at once, in the order of the race: the second, named
        `second`, starts and ends while the first one's command is still going.
        """

        real = isolated._run_step
        pending = [then]

        def step(run: isolated.Run, log: Path, environment: Mapping[str, str]) -> int:
            if run.name == first and pending:
                self.ran(*pending.pop(), name="second")
            return real(run, log, environment)

        return mock.patch.object(isolated, "_run_step", side_effect=step)

    def test_a_run_that_ends_while_another_into_the_same_out_goes_keeps_both_steps(self) -> None:
        with self.during("suite", ("python", "-c", "print('typos ran')")):
            self.ran("python", "-c", "print('Ran 4 tests in 0.2s')", name="suite")

        steps = self.recorded()["steps"]
        self.assertEqual(["second", "suite"], [entry["name"] for entry in steps])
        self.assertEqual(4, steps[1]["tests"])
        self.assertEqual(run_record.PASSED, self.checked(self.out, self.repo, "second")[0])

    def test_two_runs_of_the_same_words_at_once_each_keep_a_step_and_a_log_of_their_own(
        self,
    ) -> None:
        with self.during("second", ("python", "-c", "print('inner')")):
            self.ran("python", "-c", "print('outer')", name="second")

        steps = self.recorded()["steps"]
        self.assertEqual(["second", "second-2"], [entry["name"] for entry in steps])
        logs = self.out / isolated.LOGS
        self.assertEqual(b"inner", (logs / "second.log").read_bytes().strip())
        self.assertEqual(b"outer", (logs / "second-2.log").read_bytes().strip())
        self.assertEqual(
            ["second-2.log", "second.log"],
            sorted(path.name for path in logs.iterdir()),
            "a log under its running name is left behind",
        )

    def test_a_run_waits_for_a_live_holder_of_the_lock_and_records_nothing_past_the_wait(
        self,
    ) -> None:
        self.ran("python", "-c", "pass", name="first")
        before = (self.out / run_record.NAME).read_bytes()
        with (
            (self.out / run_record.LOCK).open("a+b") as held,
            mock.patch.object(run_record, "LOCK_WAIT_SECONDS", 0.2),
        ):
            self.assertTrue(store_lock.try_lock(held))
            try:
                code, said = self.ran("python", "-c", "pass", name="blocked")
            finally:
                store_lock.unlock(held)

        self.assertEqual(run_record.REFUSED, code)
        self.assertIn(f"not recorded: {self.out / run_record.LOCK} stayed locked for 0.2 s", said)
        self.assertEqual(before, (self.out / run_record.NAME).read_bytes())

    def test_a_lock_its_holder_died_with_does_not_hold_a_run_up(self) -> None:
        self.out.mkdir(parents=True)
        lock = self.out / run_record.LOCK
        held = (
            "import os, sys; sys.path.insert(0, sys.argv[2]); from server import store_lock;"
            " handle = open(sys.argv[1], 'a+b'); assert store_lock.try_lock(handle); os._exit(0)"
        )
        died = processes.run_text([sys.executable, "-c", held, str(lock), str(ROOT)])
        self.assertEqual(0, died.returncode, died.stderr)

        with mock.patch.object(run_record, "LOCK_WAIT_SECONDS", 5.0):
            code, said = self.ran("python", "-c", "pass", name="after")

        self.assertEqual(0, code, said)
        self.assertEqual(["after"], [entry["name"] for entry in self.recorded()["steps"]])

    def test_a_tree_with_uncommitted_changes_is_refused_before_the_command_starts(self) -> None:
        self.ran("python", "-c", "pass", name="first")
        before = (self.out / run_record.NAME).read_bytes()
        started = self.root / "started"
        mark = f"open({str(started)!r}, 'w').close()"
        self.write("web/tests/browser/probe.spec.ts", "a probe\n")
        self.write("server/app.py", "print('edited')\n")

        code, said = self.ran("python", "-c", mark, name="long")

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertFalse(started.exists(), "the command started")
        self.assertEqual(before, (self.out / run_record.NAME).read_bytes())
        self.assertIn(
            "refused before the first step: it was made with uncommitted changes,"
            " and this tree has none; the files that differ from ",
            said,
        )
        self.assertIn(": server/app.py, web/tests/browser/probe.spec.ts; commit or remove", said)

    def test_a_build_that_would_change_the_tracked_bundle_is_refused_and_the_record_stays(
        self,
    ) -> None:
        self.write("web/package.json", '{"scripts": {"build": "node build.mjs"}}\n')
        self.write("web/dist/index.html", "old\n")
        # What the build writes, and the question before it: 3 when that is not `web/dist`.
        self.write(
            "web/build.mjs",
            "import { copyFileSync } from 'node:fs'\n"
            "copyFileSync('page.html', 'dist/index.html')\n",
        )
        self.write(
            f"web/{run_record.TRACKED_BUNDLE}",
            "import { readFileSync } from 'node:fs'\n"
            "const same = readFileSync('page.html', 'utf8') === "
            "readFileSync('dist/index.html', 'utf8')\n"
            "if (!same) { console.log('1 files of web/dist differ: index.html') }\n"
            "process.exitCode = same ? 0 : 3\n",
        )
        self.write("web/page.html", "new\n")
        self.commit("feat: a page nobody built")
        self.ran("python", "-c", "pass", name="long")
        before = (self.out / run_record.NAME).read_bytes()
        builds = (
            (("npm", "run", "build"), "web"),
            (("npm", "--prefix", "web", "run", "build"), "."),
        )

        gated = (("heavy-gate", "quiet", "--", "npm", "run", "build"), "web")
        for command, cwd in (*builds, gated):
            with self.subTest(command=command):
                code, said = self.ran(*command, cwd=self.repo / cwd)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("refused before the first step: this build would change", said)
                self.assertIn("1 files of web/dist differ: index.html", said)
                self.assertEqual("", self.git("status", "--porcelain"))
                self.assertEqual(before, (self.out / run_record.NAME).read_bytes())

        self.write("web/dist/index.html", "new\n")
        self.commit("build(web): bundle the page")
        for command, cwd in builds:
            with self.subTest(cwd=cwd, built=True):
                code, said = self.ran(*command, cwd=self.repo / cwd)
                self.assertEqual(0, code, said)
        self.assertEqual([0, 0], [step["exit"] for step in self.recorded()["steps"]])
        self.assertEqual([], self.recorded()["changed_by_run"])

    def test_a_dirty_run_allowed_is_recorded_and_held_to_those_changes_alone(self) -> None:
        self.write("web/tests/browser/probe.spec.ts", "a probe\n")

        code, said = self.ran("python", "-c", "pass", name="draft", allow_dirty=True)

        self.assertEqual(0, code, said)
        self.assertTrue(self.recorded()["tree"]["dirty"])
        self.assertEqual(run_record.PASSED, self.checked(self.out, self.repo)[0])
        (self.repo / "web/tests/browser/probe.spec.ts").unlink()
        code, said = self.checked(self.out, self.repo)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("it was made with uncommitted changes, and this tree has none", said)

    def test_a_tree_git_does_not_know_is_refused_before_the_command_starts(self) -> None:
        bare = self.root / "bare"
        bare.mkdir()
        with contextlib.redirect_stdout(io.StringIO()) as said:
            code = run_record.run(
                bare / "tmp",
                ["python", "-c", "raise SystemExit(4)"],
                cwd=bare,
                name=None,
                environment=os.environ,
                root=bare,
            )
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("refused before the first step: ", said.getvalue())
        self.assertIn("is not a Git working tree", said.getvalue())
        self.assertFalse((bare / "tmp" / run_record.NAME).exists())

    def test_a_run_its_runner_refused_before_any_test_is_not_recorded_and_its_rerun_joins(
        self,
    ) -> None:
        # The browser runner's refusal, standing in: a list naming a clipboard spec runs nothing.
        runner = (
            "import sys\n"
            "names = open(sys.argv[1]).read().split()\n"
            "if 'clip.spec.ts' in names:\n"
            "    print('Refused, no test ran: clip.spec.ts writes the clipboard')\n"
            "    sys.exit(2)\n"
            "print(f'Ran {len(names)} tests in 0.1s')\n"
        )
        listed = self.repo / "tmp" / "specs.txt"
        listed.parent.mkdir(parents=True, exist_ok=True)
        self.ran("python", "-c", "pass", name="typos")
        listed.write_text("a.spec.ts\nclip.spec.ts\n", encoding="utf-8")

        code, said = self.ran("python", "-c", runner, "tmp/specs.txt", name="browser")

        self.assertEqual(2, code, "the exit code is still the runner's")
        self.assertEqual(["typos"], [entry["name"] for entry in self.recorded()["steps"]])
        self.assertIn(
            "not recorded: exit=2, the runner refused before any test ran:"
            " Refused, no test ran: clip.spec.ts writes the clipboard; the log is ",
            said,
        )
        kept = Path(said.rsplit("the log is ", 1)[1].strip())
        self.assertIn(b"Refused, no test ran", kept.read_bytes())

        listed.write_text("a.spec.ts\nb.spec.ts\n", encoding="utf-8")
        self.assertEqual(0, self.ran("python", "-c", runner, "tmp/specs.txt", name="browser")[0])

        steps = self.recorded()["steps"]
        self.assertEqual(["typos", "browser"], [entry["name"] for entry in steps])
        self.assertEqual(2, steps[1]["tests"])
        code, said = self.checked(self.out, self.repo, "typos", "browser")
        self.assertEqual(run_record.PASSED, code, said)

    def test_a_run_the_heavy_gate_found_no_room_for_is_not_recorded_and_its_rerun_joins(
        self,
    ) -> None:
        lines: list[str] = []
        refused = heavy_gate._no_room("unittest-suite", "the machine is busy", lines.append)
        # A run that finds no room exits; the same command waiting for room runs its tests.
        suite = (
            "import os, sys\n"
            "if os.environ.get('STAND_IN_NO_ROOM'):\n"
            "    sys.stderr.write(os.environ['STAND_IN_NO_ROOM'] + '\\n')\n"
            f"    sys.exit({refused})\n"
            "print('Ran 3 tests in 0.1s')\n"
        )

        code, said = self.ran(
            "python",
            "-c",
            suite,
            name="suite",
            environment={**os.environ, "STAND_IN_NO_ROOM": lines[0]},
        )
        self.assertEqual(refused, code)
        self.assertIn(f"the runner refused before any test ran: {lines[0]}; ", said)
        self.assertFalse((self.out / run_record.NAME).exists(), "a record of nothing was begun")
        environment = {
            name: value for name, value in os.environ.items() if name != "STAND_IN_NO_ROOM"
        }
        self.assertEqual(
            0, self.ran("python", "-c", suite, name="suite", environment=environment)[0]
        )

        self.assertEqual(["suite"], [entry["name"] for entry in self.recorded()["steps"]])
        self.assertEqual(run_record.PASSED, self.checked(self.out, self.repo, "suite")[0])

    def test_only_an_interruption_still_in_the_queue_leaves_the_record_unchanged(self) -> None:
        wait = (
            b"heavy-gate: waiting for room for valkama:browser-suite (2 min 4 s so far): busy\r\n"
        )
        header = (
            b"> test:browser:allowed\n> node tests/browser/allowedRun.ts\n"
            b"\n3 spec files; clipboard specs left out: none\n"
            b"Named project spec files: ui-one.spec.ts, ui-two.spec.ts, ui-three.spec.ts\n"
        )
        self.ran("python", "-c", "pass", name="typos")
        before = (self.out / run_record.NAME).read_bytes()

        def stop(log: bytes) -> tuple[int, str]:
            def interrupted(_run, path, _env):
                path.write_bytes(log)
                return -1

            with mock.patch("tests.isolated._run_step", side_effect=interrupted):
                return self.ran("npm", "run", "test:browser:allowed", name="browser")

        code, said = stop(header + wait + wait)
        self.assertEqual(-1, code)
        self.assertIn("not recorded", said)
        self.assertEqual(before, (self.out / run_record.NAME).read_bytes())
        self.ran("python", "-c", "pass", name="browser")
        self.assertEqual(run_record.PASSED, self.checked(self.out, self.repo, "browser")[0])

        for log in (
            wait + b"heavy-gate: admitted valkama:browser-suite after 125 s: profile changed\n",
            b"Running 12 tests using 4 workers\n" + wait,
            wait + b"one test started\n",
            b"heavy-gate: waiting for room for valkama:browser-suite",
            b"",
        ):
            with self.subTest(log=log):
                _, said = stop(log)
                self.assertNotIn("not recorded", said)
                self.assertEqual(-1, self.recorded()["steps"][-1]["exit"])
        self.assertEqual(run_record.FAILED, self.checked(self.out, self.repo)[0])

    def test_a_run_whose_tests_ran_and_failed_is_recorded_and_its_rerun_goes_beside_it(
        self,
    ) -> None:
        no_room: list[str] = []
        heavy_gate._no_room("unittest-suite", "the machine is busy", no_room.append)
        failing = {
            "unit": "print('Ran 3 tests in 0.1s'); print('FAILED (failures=1)'); raise SystemExit(1)",
            # typos exits 2 on a typo it found, the code the browser runner refuses with.
            "typos": "print('error: a misspelled word'); raise SystemExit(2)",
            # The gate passes a command's own 75 on, with no word of room.
            "own-75": "raise SystemExit(75)",
            # A refusal's words that a failing run prints are no refusal of it.
            "quoted": "print('Refused, no test ran: a test quoting it'); raise SystemExit(1)",
            # Nor is one runner's line said with the other runner's code.
            "crossed": f"print({no_room[0]!r}); raise SystemExit(2)",
        }
        for name, script in failing.items():
            self.ran("python", "-c", script, name=name)
        self.ran("python", "-c", "pass", name="unit")

        steps = self.recorded()["steps"]
        self.assertEqual([*failing, "unit-2"], [entry["name"] for entry in steps])
        self.assertEqual([1, 2, 75, 1, 2, 0], [entry["exit"] for entry in steps])
        code, said = self.checked(self.out, self.repo, "unit")
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("; failed: unit (required), typos, own-75, quoted, crossed; ran: ", said)

    def test_the_command_line_runs_a_command_and_refuses_none(self) -> None:
        with contextlib.redirect_stdout(io.StringIO()):
            code = run_record.main(
                [
                    "run",
                    "--out",
                    str(self.root / "cli"),
                    # So that this holds in a checkout with uncommitted changes too.
                    "--allow-dirty",
                    "--cwd",
                    str(self.root),
                    "--",
                    "python",
                    "-c",
                    "raise SystemExit(4)",
                ]
            )
        self.assertEqual(4, code)
        record = json.loads((self.root / "cli" / run_record.NAME).read_text(encoding="utf-8"))
        self.assertEqual([4], [entry["exit"] for entry in record["steps"]])
        self.assertEqual(git_worktrees.canonical(ROOT), record["tree"]["worktree"])
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            run_record.main(["run", "--out", str(self.root / "cli"), "--"])

    def test_wait_returns_the_selected_steps_exit_and_its_record(self) -> None:
        out = self.root / "watched"
        with contextlib.redirect_stdout(io.StringIO()):
            for key, code in (("first", 0), ("second", 4)):
                command = [
                    "run",
                    "--out",
                    str(out),
                    "--allow-dirty",
                    "--watch",
                    key,
                    "--name",
                    "unit",
                    "--",
                    "python",
                    "-c",
                    f"raise SystemExit({code})",
                ]
                self.assertEqual(code, run_record.main(command))
            self.assertEqual(run_record.REFUSED, run_record.main(command))

        for key, code, step in (("first", 0, "unit"), ("second", 4, "unit-2")):
            with contextlib.redirect_stdout(io.StringIO()) as summary:
                self.assertEqual(code, run_record.main(["wait", "--out", str(out), key]))
            self.assertEqual(
                [f"finished: exit={code}, step {step}", f"record: {out / run_record.NAME}"],
                summary.getvalue().splitlines(),
            )

        record_path = out / run_record.NAME
        record = json.loads(record_path.read_text(encoding="utf-8"))
        record["tree"]["head"] = "another revision used the same result directory"
        record_path.write_text(json.dumps(record), encoding="utf-8")
        with contextlib.redirect_stdout(io.StringIO()) as summary:
            self.assertEqual(0, run_record.main(["wait", "--out", str(out), "first"]))
        self.assertIn("no record for this run", summary.getvalue())
        self.assertNotIn(f"record: {record_path}", summary.getvalue())

    def test_a_step_keeps_the_list_it_was_started_on_though_the_list_changes_as_it_runs(
        self,
    ) -> None:
        listed = self.repo / "tmp" / "specs.txt"
        listed.parent.mkdir(parents=True, exist_ok=True)
        listed.write_text("a.spec.ts\n", encoding="utf-8")
        rewrite = "open('tmp/specs.txt', 'w').write('b.spec.ts\\n')"

        code, said = self.ran("python", "-c", rewrite, "--specs=tmp/specs.txt", name="browser")

        self.assertEqual(0, code, said)
        self.assertEqual("b.spec.ts\n", listed.read_text(encoding="utf-8"), "the step ran")
        self.assertEqual(
            [{"tmp/specs.txt": ["a.spec.ts"]}],
            [entry["lists"] for entry in self.recorded()["steps"]],
        )


class WaitTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = Path(folder.name)
        self.status = run_record_wait.RunStatus.create(self.out, "one")
        self.messages: list[str] = []

    def test_queue_returns_without_waiting_and_admission_clears_the_queue(self) -> None:
        log = self.out / "check.log"
        self.status.log = log
        self.status.write()
        for waiting, admitted in (
            (
                b"heavy-gate: waiting for room for valkama:unittest (2 s so far): memory\n",
                b"heavy-gate: admitted valkama:unittest after 2 s: no profile yet\n",
            ),
            (
                b"waiting for the earlier branches' heavy-test lock FILE: held\n",
                b"took the earlier branches' heavy-test lock FILE after 2 s: shared, counting 2 CPUs\n",
            ),
        ):
            with (
                self.subTest(waiting=waiting),
                mock.patch.object(run_record_wait.time, "sleep") as sleep,
            ):
                log.write_bytes(waiting)
                self.assertEqual(
                    heavy_gate.EXIT_NO_ROOM,
                    run_record_wait.wait(self.out, "one", 0, self.messages.append),
                )
                self.assertIn(str(self.status.path), self.messages[-1])
                log.write_bytes(waiting + admitted)
                self.assertEqual(
                    run_record_wait.WAIT_EXPIRED,
                    run_record_wait.wait(self.out, "one", 1800, self.messages.append),
                )
                sleep.assert_not_called()

    def test_a_wait_uses_one_chunk_and_respects_the_remaining_budget(self) -> None:
        def check_wait(waited: int, duration: int) -> None:
            clock = 0.0

            def sleep(seconds: float) -> None:
                nonlocal clock
                self.assertLessEqual(seconds, 5)
                clock += seconds

            with (
                mock.patch.object(run_record_wait.time, "monotonic", side_effect=lambda: clock),
                mock.patch.object(run_record_wait.time, "sleep", side_effect=sleep),
            ):
                self.assertEqual(
                    run_record_wait.WAIT_EXPIRED,
                    run_record_wait.wait(self.out, "one", waited, self.messages.append),
                )
            self.assertEqual(duration, clock)
            self.assertIn(f"waited {waited + duration} s", self.messages[-1])

        check_wait(0, 170)
        check_wait(1799, 1)


class WorktreeDefectTests(TreeCase):
    """`run` and `check` refuse a worktree that breaks a rule of parallel work, before anything runs."""

    def setUp(self) -> None:
        super().setUp()
        self.out = self.other / "tmp" / "checks"
        versions = mock.patch.object(run_record, "tool_versions", return_value={"python": "3"})
        versions.start()
        self.addCleanup(versions.stop)
        note = mock.patch.object(heavy_gate, "load_note", return_value=None)
        note.start()
        self.addCleanup(note.stop)
        self.started = self.root / "started"

    def carry_bundle(self, subject: str) -> str:
        """A commit of the worktree's branch that changes `web/dist`, by its short hash."""

        bundle = self.other / "web" / "dist" / "index.html"
        bundle.parent.mkdir(parents=True, exist_ok=True)
        bundle.write_text(f"{subject}\n", encoding="utf-8")
        self.git("add", "-A", cwd=self.other)
        self.git("commit", "-m", subject, cwd=self.other)
        return self.git("rev-parse", "--short", "HEAD", cwd=self.other).strip()

    def ran(self, *, allow_dirty: bool = False) -> tuple[int, str]:
        mark = f"open({str(self.started)!r}, 'w').close()"
        with contextlib.redirect_stdout(io.StringIO()) as said:
            code = run_record.run(
                self.out,
                ["python", "-c", mark],
                cwd=self.other,
                name="mark",
                environment=os.environ,
                root=self.other,
                allow_dirty=allow_dirty,
            )
        return code, said.getvalue()

    def test_run_refuses_each_defect_before_the_command_starts_dirty_allowed_or_not(
        self,
    ) -> None:
        first = self.carry_bundle("fix: the drawer closes on escape")
        second = self.carry_bundle("feat(web): a wider rail")

        for allow_dirty in (False, True):
            with self.subTest(allow_dirty=allow_dirty):
                code, said = self.ran(allow_dirty=allow_dirty)

                self.assertEqual(2, code, said)
                self.assertFalse(self.started.exists(), "the command started")
                self.assertFalse((self.out / run_record.NAME).exists(), "a record was begun")
                lines = said.splitlines()
                self.assertEqual(2, len(lines), said)
                self.assertTrue(
                    lines[0].startswith(f"Refused, no test ran: commit {second} (feat(web): "),
                    said,
                )
                self.assertTrue(
                    lines[1].startswith(f"Refused, no test ran: commit {first} (fix: "), said
                )
                # A run of `run` under another is refused as the browser runner's is.
                self.assertEqual(lines[0], run_record.refused_before_start(code, said.encode()))

    def test_run_runs_in_a_worktree_with_no_defect(self) -> None:
        self.carry_bundle("build(web): rebuild the bundle on the integrated head")

        code, said = self.ran()

        self.assertEqual(0, code, said)
        self.assertTrue(self.started.exists(), said)
        self.assertEqual(["mark"], [entry["name"] for entry in self.recorded_steps()])

    def recorded_steps(self) -> list[dict]:
        return json.loads((self.out / run_record.NAME).read_text(encoding="utf-8"))["steps"]

    def test_check_refuses_a_record_of_a_worktree_with_a_defect_naming_it(self) -> None:
        self.assertEqual(0, self.ran()[0])
        accepted = self.checked(self.out, self.other)
        self.assertEqual(run_record.PASSED, accepted[0], accepted[1])
        commit = self.carry_bundle("fix: the drawer closes on escape")
        # Made at the tree as it is now, so the defect is all that refuses it.
        record = self.record_of(self.other, "after")
        chain = io.StringIO()
        with contextlib.redirect_stdout(chain):
            chained = run_record.main(
                ["check", str(record), str(self.out), "--tree", str(self.other)]
            )

        for code, said in (self.checked(record, self.other), (chained, chain.getvalue())):
            self.assertEqual(run_record.REFUSED, code, said)
            self.assertTrue(
                said.startswith(f"refused: commit {commit} (fix: the drawer closes on escape)"),
                said,
            )


class RefusedBeforeStartTests(unittest.TestCase):
    """The declared refusals are each runner's own code and words, read from the runner."""

    def test_the_browser_runner_refuses_with_the_code_and_line_declared(self) -> None:
        source = (ROOT / "web" / "tests" / "browser" / "allowedRun.ts").read_text(encoding="utf-8")
        said = re.search(
            r"io\.say\(`(Refused, no test ran: )\$\{error\.message\}`\)\s*return (\d+)", source
        )
        assert said is not None, "the runner no longer says and returns its refusal so"
        line = f"{said.group(1)}the list file batch.txt names no spec"

        found = run_record.refused_before_start(int(said.group(2)), f"x\n{line}\n".encode())

        self.assertEqual(line, found)

    def test_the_heavy_gate_refuses_with_the_code_and_line_declared(self) -> None:
        lines: list[str] = []
        code = heavy_gate._no_room("browser-suite", "the machine is busy", lines.append)

        self.assertEqual(heavy_gate.EXIT_NO_ROOM, code)
        self.assertEqual(lines[0], run_record.refused_before_start(code, lines[0].encode()))
        # The gate itself says it after its name, as its `say` writes every line.
        gate = f"heavy-gate: no room for valkama:browser-suite: {lines[0].split(': ', 1)[1]}"
        self.assertEqual(gate, run_record.refused_before_start(code, gate.encode()))

    def test_current_npm_preambles_still_identify_an_interrupted_queue_wait(self) -> None:
        scripts = json.loads((ROOT / "web/package.json").read_text(encoding="utf-8"))["scripts"]
        for script, kind in (
            ("test:browser:allowed", "browser-suite"),
            ("test:unit", "vitest-suite"),
        ):
            with self.subTest(script=script):
                header = f"> {script}\n> {scripts[script]} --workers=10\n\n"
                wait = f"heavy-gate: waiting for room for valkama:{kind} (1 min 2 s so far): busy"
                log = (header + wait).encode()
                self.assertEqual(wait, run_record.refused_before_start(0xFFFFFFFF, log))
                for extra in ("Running 2 tests\n", "installation failed\n"):
                    self.assertIsNone(
                        run_record.refused_before_start(-1, (header + extra + wait).encode())
                    )

    def test_a_wait_line_is_not_a_queued_cancellation_on_an_ordinary_exit(self) -> None:
        line = b"heavy-gate: waiting for room for valkama:browser-suite (4 s so far): memory"
        for code in (0, 1, 2, 75, 127):
            self.assertIsNone(run_record.refused_before_start(code, line))
        for code in (-1, -2, -9, -15, 0xFFFFFFFF, 0xC000013A):
            self.assertEqual(line.decode(), run_record.refused_before_start(code, line))
        admitted = b"heavy-gate: admitted valkama:browser-suite after 3 s: testing\n"
        self.assertIsNone(run_record.refused_before_start(-1, admitted + line))
        self.assertIsNone(
            run_record.refused_before_start(
                75, admitted + b"no room for valkama:browser-suite: busy\n"
            )
        )

    def test_busy_earlier_lock_after_the_machine_lease_can_still_prevent_a_start(self) -> None:
        admission = (
            "heavy-gate: admitted valkama:browser-suite after 0 s: no profile yet,"
            " machine 1.0 of 8 busy, alone"
        )
        lines: list[str] = []
        reason = "the earlier branches' heavy-test lock C:/T/a.lock: it is held by pid 12"
        code = heavy_gate._no_room("browser-suite", reason, lines.append)
        denied = lines[0]
        report = f"{admission}\r\n{denied}\r\n".encode()
        self.assertEqual(denied, run_record.refused_before_start(code, report))
        took = legacy_lock.admission_line(0, 1, Path("C:/T/a.lock"))
        for before in (took, "running tests", admission):
            ran = f"{admission}\n{before}\n{denied}\n".encode()
            self.assertIsNone(run_record.refused_before_start(code, ran))
        other = report.replace(b"no room for valkama:browser-suite", b"no room for valkama:other")
        self.assertIsNone(run_record.refused_before_start(code, other))

    def test_only_the_runners_codes_are_declared(self) -> None:
        self.assertEqual({2, heavy_gate.EXIT_NO_ROOM}, set(run_record.REFUSED_BEFORE_START))
        self.assertIsNone(run_record.refused_before_start(1, b"Refused, no test ran: x\n"))


class CountTests(unittest.TestCase):
    """The tests a test step ran, read from its log as each runner closes its run."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-count-", ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.log = Path(directory.name) / "step.log"

    def counted(self, name: str, text: str) -> int | None:
        self.log.write_bytes(text.encode("utf-8"))
        return run_record.tests_run(name, self.log)

    def test_each_runner_closing_line_is_counted(self) -> None:
        cases = {
            "unittest": ("....\n----\nRan 4321 tests in 98.765s\n\nOK (skipped=3)\n", 4321),
            "web-test": (
                " Test Files  2 failed | 140 passed (142)\n"
                "      Tests  3 failed | 2051 passed (2054)\n   Duration  31.2s\n",
                2054,
            ),
            "desktop-test": (f"{SPEC} tests 57\n{SPEC} suites 0\n{SPEC} pass 57\n", 57),
        }
        for name, (text, expected) in cases.items():
            with self.subTest(step=name):
                self.assertEqual(expected, self.counted(name, text))
        self.assertEqual(9, self.counted("desktop-test", "TAP version 13\n# tests 9\n# pass 9\n"))

    def test_a_log_that_does_not_say_is_no_count_rather_than_zero(self) -> None:
        self.assertIsNone(self.counted("unittest", "Traceback (most recent call last):\n"))
        self.assertIsNone(self.counted("web-test", " Test Files  2 passed (2)\n"))

    def test_the_closing_line_counts_over_one_the_log_quotes_before_it(self) -> None:
        # A test that runs a nested suite, as the tests of these tools do, logs its count first.
        cases = {
            "unittest": ("Ran 2 tests in 0.010s\n\nOK\n....\nRan 40 tests in 3.100s\n\nOK\n", 40),
            "web-test": ("      Tests  1 passed (1)\n...\n      Tests  12 passed (12)\n", 12),
            "desktop-test": (f"# tests 1\n# pass 1\n{SPEC} tests 30\n{SPEC} pass 30\n", 30),
        }
        for name, (text, expected) in cases.items():
            with self.subTest(step=name):
                self.assertEqual(expected, self.counted(name, text))

    def test_the_counted_steps_are_the_test_steps_of_the_gate_list(self) -> None:
        def test_steps(steps: tuple[isolated.Step, ...]) -> set[str]:
            # A step runs tests when its name says so, or it runs unittest or a package's tests.
            runs = re.compile(r"-m unittest\b|^npm test$")
            return {
                step.name
                for step in steps
                if step.name.endswith("test") or runs.search(step.command)
            }

        self.assertEqual(test_steps(isolated.gate_steps()), set(run_record.TEST_COUNTS))
        # The control: a test step added to the list without a count is one this sees.
        added = isolated.Step("browser-test", "web", "npm run test:browser:allowed", "web")
        self.assertNotEqual(
            test_steps((*isolated.gate_steps(), added)), set(run_record.TEST_COUNTS)
        )


class ToolVersionTests(unittest.TestCase):
    """The versions a record names are those of the environments `gates` runs each tool in."""

    def test_a_tool_with_an_environment_of_its_own_is_read_there(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-tools-", ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        own = Path(directory.name) / "own-venv"
        windows = sys.platform == "win32"
        site = (
            own / "Lib" / "site-packages" if windows else own / "lib" / "python3" / "site-packages"
        )
        info = site / "semgrep-9.9.9.dist-info"
        info.mkdir(parents=True)
        info.joinpath("METADATA").write_text("Name: semgrep\nVersion: 9.9.9\n", encoding="utf-8")
        environment = release.OwnEnvironment(own, Path(directory.name) / "own.txt", python="3")
        tool = release.Tool("semgrep", script="semgrep", environment=environment)
        # The running interpreter answers for every other tool, and wrongly for this one.
        running = release.Interpreter(Path("python"), Path("."), lambda name: f"running {name}")
        with mock.patch.dict(release.TOOLS, {"semgrep": tool}):
            versions = run_record.tool_versions(running, npm=False)
        self.assertEqual("9.9.9", versions["semgrep"])
        self.assertEqual("running ruff", versions["ruff"])


class AdmissionTests(unittest.TestCase):
    """What the heavy-process gate said as a step's runs went in, read back from the step's log."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-gate-", ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.log = Path(directory.name) / "web-test.log"

    def test_each_admission_is_recorded_with_its_wait_its_share_its_load_and_its_neighbours(
        self,
    ) -> None:
        # The gate's admission lines as its contract gives them, word for word, and the
        # line of the earlier branches' lock as `tests/legacy_lock.py` writes it.
        lines = [
            "heavy-gate: waiting: 30.1 cores would be busy",
            "heavy-gate: admitted valkama:browser-suite after 2 min 41 s: K=16, profile 13.1"
            " cores 6.2 GB, machine 9.4 of 32 busy, beside 2 leases (rover:check,"
            " valkama:vitest-suite)",
            legacy_lock.admission_line(3.2, 14, Path("C:/T/valkama-heavy-tests-u.lock")),
            "heavy-gate: admitted valkama:unittest-suite after 4 min 0 s: no profile yet,"
            " machine 30.0 of 32 busy, alone, past the CPU limit, serial mode",
        ]
        self.log.write_bytes(("\r\n".join(lines) + "\r\n Tests  3 passed (3)\r\n").encode())

        entry = run_record.step("web-test", ["npm", "test"], ROOT, self.log, 0)

        self.assertEqual(3, entry["tests"])
        admitted = entry["admitted"]
        assert isinstance(admitted, list)
        first, earlier, last = admitted
        self.assertEqual(
            {
                "gate": "heavy-gate",
                "lease": "valkama:browser-suite",
                "waited": 161,
                "k": 16,
                "profile_cores": 13.1,
                "profile_memory_gb": 6.2,
                "busy": round(9.4 / 32, 3),
                "beside": ["rover:check", "valkama:vitest-suite"],
                "past_cpu_limit": False,
                "serial": False,
            },
            first,
        )
        self.assertEqual({"gate": "earlier branches' lock", "waited": 3, "cpus": 14}, earlier)
        self.assertEqual(240, last["waited"])
        self.assertIsNone(last["k"])
        self.assertIsNone(last["profile_cores"])
        self.assertEqual([], last["beside"])
        self.assertTrue(last["past_cpu_limit"])
        self.assertTrue(last["serial"])

    def test_a_step_whose_log_says_no_admission_records_none(self) -> None:
        # The line of the lock before the gate is no admission at the gate.
        self.log.write_bytes(b"took the heavy-test lock after 41 s: 2 of 32 CPUs, alone\n")
        self.assertNotIn("admitted", run_record.step("web-test", ["npm"], ROOT, self.log, 0))
        # Nor a refused step, whose log holds only the refusal.
        self.log.write_bytes(
            b"heavy-gate: admitted valkama:x after 0 s: no profile yet, machine 1.0 of 32 busy,"
            b" alone\n"
        )
        self.assertNotIn("admitted", run_record.step("web-test", ["npm"], ROOT, self.log, None))


class GatesRecordTests(unittest.TestCase):
    """The record a `gates` run writes, with its steps stood in for."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-gates-", ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.out = Path(directory.name).resolve() / "out"

    def test_every_step_is_recorded_with_its_command_exit_and_tests(self) -> None:
        steps = (
            isolated.Step("unittest", "python", "python -c \"print('Ran 12 tests in 0.1s')\""),
            isolated.Step("bad", "python", 'python -c "raise SystemExit(5)"'),
        )
        with (
            mock.patch.object(isolated.release, "STAGES", steps),
            mock.patch.object(isolated.release, "require_toolchain", return_value={}),
            contextlib.redirect_stdout(io.StringIO()) as said,
        ):
            code = isolated.main(["gates", "--out", str(self.out), "--allow-dirty"])

        self.assertEqual(1, code)
        path = self.out / run_record.NAME
        self.assertIn(f"record: {path}", said.getvalue())
        record = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(1, record["result"])
        self.assertEqual(git_worktrees.canonical(ROOT), record["tree"]["worktree"])
        self.assertRegex(record["tree"]["head"], r"^[0-9a-f]{40}$")
        self.assertIsInstance(record["tree"]["dirty"], bool)
        self.assertEqual(sys.version.split()[0], record["tools"]["python"])
        self.assertIn("ruff", record["tools"])
        self.assertNotIn("node", record["tools"], "no npm step ran")
        # Both outcomes need their own ordered interval to establish a later retry.
        prior = datetime.fromisoformat(record["started"])
        for step in record["steps"]:
            start = datetime.fromisoformat(step.pop("started"))
            end = datetime.fromisoformat(step.pop("finished"))
            self.assertLessEqual(prior, start)
            self.assertLessEqual(start, end)
            prior = end
            home = unit_environment.environment_home(sys.executable)
            self.assertEqual(home, step.pop("environment_home", None))
        self.assertEqual(
            [
                {
                    "name": "unittest",
                    "argv": [sys.executable, "-c", "print('Ran 12 tests in 0.1s')"],
                    "cwd": str(ROOT),
                    "log": "unittest.log",
                    "exit": 0,
                    "tests": 12,
                },
                {
                    "name": "bad",
                    "argv": [sys.executable, "-c", "raise SystemExit(5)"],
                    "cwd": str(ROOT),
                    "log": "bad.log",
                    "exit": 5,
                },
            ],
            record["steps"],
        )

    def test_a_refused_step_is_recorded_as_not_run(self) -> None:
        run = isolated.Run("web-test", ["npm", "test"], self.out / "web", needs_modules=True)
        (self.out / "web").mkdir(parents=True)

        with contextlib.redirect_stdout(io.StringIO()):
            code = isolated.run_gates([run], self.out, os.environ, record={"format": 1})

        self.assertEqual(1, code)
        record = json.loads((self.out / run_record.NAME).read_text(encoding="utf-8"))
        self.assertEqual([None, None], [record["steps"][0]["exit"], record["steps"][0]["tests"]])
        self.assertEqual(1, record["result"])

    def test_gates_says_before_its_first_step_where_a_record_cannot_match(self) -> None:
        steps = (isolated.Step("only", "python", 'python -c "pass"'),)
        warning = "warning: a stand-in for a result directory the tree sees"
        with (
            mock.patch.object(isolated.release, "STAGES", steps),
            mock.patch.object(isolated.release, "require_toolchain", return_value={}),
            mock.patch.object(run_record, "placement_warning", return_value=warning) as placed,
            contextlib.redirect_stdout(io.StringIO()) as said,
        ):
            isolated.main(["gates", "--out", str(self.out), "--allow-dirty"])

        placed.assert_called_once_with(isolated.ROOT, self.out)
        lines = said.getvalue().splitlines()
        self.assertIn(warning, lines)
        self.assertLess(
            lines.index(warning),
            next(i for i, line in enumerate(lines) if line.startswith("only ")),
        )


if __name__ == "__main__":
    unittest.main()
