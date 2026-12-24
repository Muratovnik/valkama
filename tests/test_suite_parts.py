"""`tests/suite_parts.py`: what of an interrupted run of the suite the next one may take over.

Every rule that refuses a part has a case here with the control beside it, the same parts
taken while nothing differs. The conditions a real run asks of the `tests` package come from
a file of the test's own, but in the tests of `found_conditions` itself.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import textwrap
import time
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest import mock

import coverage

from server import processes
from tests import failed_step, parallel, suite_parts, temporary_roots

ROOT = Path(__file__).resolve().parents[1]
ONE, TWO = "tests.test_one", "tests.test_two"

#: Modules that note each time they run, outside the tree they are in.
NOTING = """
import os
import unittest
from pathlib import Path

notes = Path(os.environ["PARTS_NOTES"])


def note(name):
    # A file for each: Windows loses a line two processes append at once.
    (notes / f"{name}.{os.getpid()}.ran").touch()
"""
MODULES = {
    "test_passes": """
        class Passes(unittest.TestCase):
            def test_one(self):
                note("passes")

            def test_two(self):
                pass
    """,
    "test_other": """
        class Other(unittest.TestCase):
            def test_it(self):
                note("other")
    """,
    "test_skips": """
        class Skips(unittest.TestCase):
            def test_here(self):
                note("skips")

            @unittest.skip("not on this platform")
            def test_elsewhere(self):
                pass
    """,
    "test_fails_once": """
        class FailsOnce(unittest.TestCase):
            def test_it(self):
                note("fails_once")
                self.assertTrue((notes / "repeat").exists())
    """,
    "test_waits": """
        import time

        class Waits(unittest.TestCase):
            def test_it(self):
                note("waits")
                while not (notes / "repeat").exists():
                    time.sleep(0.05)
    """,
}


class PartsCase(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-parts-", ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name) / "tree"
        self.root.mkdir()
        self.notes = Path(directory.name) / "notes"
        self.notes.mkdir()
        (self.root / ".gitignore").write_text(".cache/\n__pycache__/\n", encoding="utf-8")
        self.source = self.root / "source.txt"
        self.source.write_text("one\n", encoding="utf-8")
        self.git("init", "-q", "-b", "main")
        self.commit()
        self.told = self.notes / "conditions.json"
        self.tell({"tree head": "a", "Python environment": {"packages": "p"}})
        question = f"import pathlib; print(pathlib.Path({str(self.told)!r}).read_text())"
        patched = mock.patch.object(suite_parts, "QUESTION", question)
        patched.start()
        self.addCleanup(patched.stop)
        self.said: list[str] = []

    def git(self, *arguments: str) -> None:
        identity = ("-c", "user.name=Test", "-c", "user.email=test@example.invalid")
        found = processes.run_text(["git", *identity, "-C", str(self.root), *arguments])
        self.assertEqual(0, found.returncode, found.stderr)

    def commit(self) -> None:
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "test: a tree")

    def tell(self, conditions: suite_parts.Conditions | None) -> None:
        self.told.write_text(json.dumps(conditions), encoding="utf-8")

    @property
    def place(self) -> Path:
        return self.root / suite_parts.PLACE

    def written(self) -> list[str]:
        return sorted(path.stem for path in self.place.glob("*/*.passed"))


class TakingTests(PartsCase):
    """`Parts` alone: what one run leaves and the next takes."""

    def begin(
        self,
        *modules: str,
        coverage: bool = False,
        test_seconds: float = 600,
        environment: dict[str, str] | None = None,
    ) -> suite_parts.Parts:
        parts = suite_parts.Parts.begin(
            self.root,
            modules or (ONE, TWO),
            coverage=coverage,
            test_seconds=test_seconds,
            environment={"PATH": "p"} if environment is None else environment,
            say=self.said.append,
        )
        assert parts is not None
        self.addCleanup(parts.close)
        return parts

    def settled(self, parts: suite_parts.Parts, done: Callable[[], bool]) -> None:
        until = time.monotonic() + 60
        while not done():
            self.assertLess(time.monotonic(), until, self.said)
            parts.settle()
            time.sleep(0.02)

    def interrupted(self, *modules: str, coverage: bool = False) -> Path:
        """Leave the parts of a run cut off after `modules` passed; their directory."""

        parts = self.begin(coverage=coverage)
        self.assertEqual([], parts.taken(resume=False))
        for module in modules:
            if coverage:
                data = parts.data_file(module)
                data.with_name(f"{data.name}.host.pid1").write_bytes(b"lines of it")
            parts.passed(module, 3, 1.5, 0)
        self.settled(parts, lambda: self.written() == sorted(modules))
        parts.close()
        return parts.directory

    def resumed(
        self,
        *modules: str,
        coverage: bool = False,
        test_seconds: float = 600,
        environment: dict[str, str] | None = None,
    ) -> list[str]:
        """The modules a run with `--resume` takes over, leaving what is there as it leaves it."""

        parts = self.begin(
            *modules, coverage=coverage, test_seconds=test_seconds, environment=environment
        )
        try:
            return [part.module for part in parts.taken(resume=True)]
        finally:
            parts.close()

    def test_the_same_run_takes_over_what_passed_and_only_when_asked(self) -> None:
        self.interrupted(ONE, TWO)
        self.assertEqual([ONE, TWO], self.resumed())
        self.assertEqual([ONE, TWO], self.resumed(TWO, ONE), "cut off again, in another order")

        plain = self.begin()
        self.assertEqual([], plain.taken(resume=False))
        plain.close()
        self.assertEqual([], self.written(), "a run from nothing leaves none of the old parts")
        self.assertEqual([], self.resumed())

    def test_any_other_condition_starts_from_nothing_and_is_named(self) -> None:
        def other_tree() -> list[str]:
            self.tell({"tree head": "b", "Python environment": {"packages": "p"}})
            return self.resumed()

        def other_packages() -> list[str]:
            self.tell({"tree head": "a", "Python environment": {"packages": "q"}})
            return self.resumed()

        def untold() -> list[str]:
            self.tell(None)
            return self.resumed()

        def other_interpreter() -> list[str]:
            # The same program by another path, which the conditions compare as text.
            again = str(Path(sys.executable).parent / "." / Path(sys.executable).name)
            with mock.patch.object(sys, "executable", again.replace("python", "PYTHON")):
                return self.resumed()

        cases: dict[str, tuple[Callable[[], list[str]], str]] = {
            "content": (other_tree, "tree head"),
            "packages": (other_packages, "Python environment: packages"),
            "limit": (lambda: self.resumed(test_seconds=5), "limit of a test"),
            "variable": (lambda: self.resumed(environment={"PATH": "q"}), "variable: PATH"),
            "added": (
                lambda: self.resumed(environment={"PATH": "p", "VALKAMA_X": ""}),
                "variable: VALKAMA_X",
            ),
            "untold": (untold, "cannot be told"),
            "coverage": (lambda: self.resumed(coverage=True), "no interrupted run"),
            "selection": (lambda: self.resumed(ONE), "no interrupted run"),
        }
        if sys.platform == "win32":
            cases["interpreter"] = (other_interpreter, "interpreter")
        for name, (resumed, why) in cases.items():
            with self.subTest(condition=name):
                shutil.rmtree(self.place, ignore_errors=True)
                self.tell({"tree head": "a", "Python environment": {"packages": "p"}})
                self.interrupted(ONE, TWO)
                self.said.clear()
                self.assertEqual([], resumed())
                self.assertIn(why, "\n".join(self.said))

    def test_a_new_client_session_is_no_other_condition(self) -> None:
        before = {"PATH": "p", "CLAUDE_CODE_SESSION_ID": "1", "EFC_10_20": "1", "SHLVL": "1"}
        after = {"PATH": "p", "CLAUDE_CODE_SESSION_ID": "2", "EFC_30_40": "1", "SHLVL": "2"}
        self.assertEqual(suite_parts.variables(before), suite_parts.variables(after))
        # Whether an agent's session runs the tests can decide what they do.
        self.assertNotEqual(suite_parts.variables(before), suite_parts.variables({"PATH": "p"}))

    def test_an_edit_during_the_run_keeps_what_ends_after_it_even_when_taken_back(self) -> None:
        stat = self.source.stat()
        parts = self.begin()
        parts.taken(resume=False)
        parts.passed(ONE, 3, 1.5, 0)
        self.settled(parts, lambda: self.written() == [ONE])

        self.source.write_text("two\n", encoding="utf-8")
        self.source.write_text("one\n", encoding="utf-8")
        os.utime(self.source, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
        parts.passed(TWO, 3, 1.5, 0)
        self.settled(parts, lambda: "source.txt" in "\n".join(self.said))
        parts.close()

        self.assertEqual([ONE], self.resumed(), "what ended before the edit still counts")

    def test_a_damaged_part_and_changed_coverage_run_again(self) -> None:
        def zeroed(directory: Path) -> None:
            (directory / f"{TWO}.passed").write_bytes(b"\0" * 40)

        def renamed(directory: Path) -> None:
            shutil.copy(directory / f"{ONE}.passed", directory / f"{TWO}.passed")

        def cut_short(directory: Path) -> None:
            [data] = (directory / "coverage").glob(f"*{TWO}*")
            data.write_bytes(b"lines")

        def gone(directory: Path) -> None:
            [data] = (directory / "coverage").glob(f"*{TWO}*")
            data.unlink()

        for damage in (zeroed, renamed, cut_short, gone):
            with self.subTest(damage=damage.__name__):
                directory = self.interrupted(ONE, TWO, coverage=True)
                self.assertEqual([ONE, TWO], self.resumed(coverage=True))
                damage(directory)
                self.assertEqual([ONE], self.resumed(coverage=True))

    def test_a_module_without_coverage_data_leaves_no_part_under_coverage(self) -> None:
        parts = self.begin(coverage=True)
        parts.taken(resume=False)
        parts.passed(ONE, 3, 1.5, 0)
        data = parts.data_file(TWO)
        data.with_name(f"{data.name}.host.pid1").write_bytes(b"lines of it")
        parts.passed(TWO, 3, 1.5, 0)
        self.settled(parts, lambda: bool(self.written()))
        self.assertEqual([TWO], self.written())

    def test_old_parts_are_not_taken_and_the_next_run_of_anything_removes_them(self) -> None:
        directory = self.interrupted(ONE)
        conditions = directory / suite_parts.CONDITIONS
        record = json.loads(conditions.read_text(encoding="utf-8"))
        old = time.time() - suite_parts.KEEP_SECONDS - 60
        conditions.write_text(json.dumps({**record, "started": old}), encoding="utf-8")
        self.assertEqual([], self.resumed())
        self.assertIn("over 24 hours old", "\n".join(self.said))

        directory = self.interrupted(ONE)
        self.begin("tests.test_other").close()
        self.assertTrue(directory.exists(), "within its time it stays")
        os.utime(directory / suite_parts.CONDITIONS, (old, old))
        self.begin("tests.test_other").close()
        self.assertFalse(directory.exists())

    def test_a_run_beside_one_of_the_same_modules_neither_takes_nor_removes_its_parts(self) -> None:
        going = self.begin()
        going.taken(resume=False)
        going.passed(ONE, 3, 1.5, 0)
        self.settled(going, lambda: self.written() == [ONE])
        conditions = going.directory / suite_parts.CONDITIONS
        os.utime(conditions, (1, 1))

        beside = suite_parts.Parts.begin(
            self.root,
            (ONE, TWO),
            coverage=False,
            test_seconds=600,
            environment={"PATH": "p"},
            say=self.said.append,
        )
        self.assertIsNone(beside)
        self.assertEqual([ONE], self.written())


class ConditionsTests(PartsCase):
    """What the `tests` package answers for a tree."""

    def found(self) -> suite_parts.Conditions | None:
        with mock.patch("tests.unit_environment._snapshot", return_value={"packages": "p"}):
            return suite_parts.found_conditions(self.root)

    def test_they_follow_the_content_of_the_tree_committed_or_not(self) -> None:
        clean = self.found()
        self.assertIsNotNone(clean)
        self.source.write_text("two\n", encoding="utf-8")
        edited = self.found()
        self.assertNotEqual(clean, edited)
        self.source.write_text("three\n", encoding="utf-8")
        self.assertNotEqual(edited, self.found(), "another edit of the same file")
        self.source.write_text("one\n", encoding="utf-8")
        self.assertEqual(clean, self.found())
        (self.root / "added.txt").write_text("new\n", encoding="utf-8")
        self.assertNotEqual(clean, self.found(), "a file Git does not track")
        self.commit()
        self.assertNotEqual(clean, self.found())

    def test_there_are_none_where_the_tree_or_the_packages_cannot_be_told(self) -> None:
        with mock.patch("tests.unit_environment._snapshot", return_value={}):
            self.assertIsNone(suite_parts.found_conditions(self.root))
        with mock.patch.dict(os.environ, {"PYTHONPATH": str(self.root)}):
            self.assertIsNone(self.found())
        shutil.rmtree(self.root / ".git", onexc=temporary_roots._writable_and_again)
        self.assertIsNone(self.found())


class ResumedRunTests(PartsCase):
    """Real workers: a run cut off while a module is going, and the one that ends it."""

    def setUp(self) -> None:
        super().setUp()
        package = self.root / "alpha_parts"
        package.mkdir()
        (package / "__init__.py").write_text(textwrap.dedent(NOTING), encoding="utf-8")
        for name, source in MODULES.items():
            text = (
                f"import unittest\n\nfrom alpha_parts import note, notes\n{textwrap.dedent(source)}"
            )
            (package / f"{name}.py").write_text(text, encoding="utf-8")
        (self.root / ".coveragerc").write_text(
            "[run]\ndata_file = .cache/coverage/data\nsource = alpha_parts\n", encoding="utf-8"
        )
        self.commit()
        self.modules = [f"alpha_parts.{name}" for name in MODULES]

    def run_kept(self, *, resume: bool) -> int:
        self.said.clear()
        return parallel.run_kept(
            self.modules,
            len(self.modules),
            coverage=True,
            test_seconds=120,
            resume=resume,
            cwd=self.root,
            environment={
                **os.environ,
                "PYTHONPATH": str(ROOT),
                "PARTS_NOTES": str(self.notes),
            },
            say=self.said.append,
        )

    def ran(self) -> list[str]:
        noted = sorted(self.notes.glob("*.ran"))
        for path in noted:
            path.unlink()
        return [path.name.partition(".")[0] for path in noted]

    def test_a_run_cut_off_ends_with_the_verdict_and_the_coverage_of_a_whole_one(self) -> None:
        settle = suite_parts.Parts.settle

        def cut(parts: suite_parts.Parts) -> None:
            settle(parts)
            ended = len([line for line in self.said if line.startswith("[")])
            if ended == 4 and len(self.written()) == 2:
                raise KeyboardInterrupt

        with (
            mock.patch.object(parallel, "write_durations"),
            mock.patch.object(suite_parts.Parts, "settle", cut),
            self.assertRaises(KeyboardInterrupt),
        ):
            self.run_kept(resume=False)
        self.assertEqual(["alpha_parts.test_other", "alpha_parts.test_passes"], self.written())
        self.assertEqual(sorted(name.removeprefix("test_") for name in MODULES), self.ran())

        (self.notes / "repeat").touch()
        with mock.patch.object(parallel, "write_durations"):
            code = self.run_kept(resume=True)
        said = "\n".join(self.said)
        self.assertEqual(0, code, said)
        self.assertEqual(["fails_once", "skips", "waits"], self.ran())
        self.assertIn("Failed in the interrupted run: alpha_parts.test_fails_once.", said)
        self.assertRegex(
            said,
            r"(?m)^Ran 7 tests in [0-9.]+s"
            r" \(5 modules, 3 at a time, 2 of them passed in an interrupted run\)$",
        )
        self.assertEqual([], list(self.place.iterdir()), "the verdict removes the parts")
        measured = coverage.CoverageData(basename=str(self.root / ".cache/coverage/data"))
        self.addCleanup(measured.close)
        measured.read()
        files = {Path(path).stem for path in measured.measured_files()}
        self.assertLessEqual(set(MODULES), files)

    def test_a_run_that_failed_to_its_end_leaves_no_part(self) -> None:
        self.modules = ["alpha_parts.test_passes", "alpha_parts.test_fails_once"]
        with mock.patch.object(parallel, "write_durations"):
            self.assertEqual(1, self.run_kept(resume=False))
        self.assertEqual([], list(self.place.iterdir()))


class OutcomeTests(unittest.TestCase):
    def test_only_a_module_whose_every_test_passed_is_whole(self) -> None:
        whole = parallel.Outcome(ONE, 0, 1.0, ran=2)
        self.assertTrue(whole.whole)
        for name, less in {
            "failed": parallel.Outcome(ONE, 1, 1.0, ran=2, failures=[("test", "text")]),
            "error": parallel.Outcome(ONE, 1, 1.0, ran=2, errors=[("test", "text")]),
            "unexpected": parallel.Outcome(ONE, 1, 1.0, ran=2, unexpected_successes=["test"]),
            "exit code": parallel.Outcome(ONE, 4, 1.0, ran=2),
            "skipped": parallel.Outcome(ONE, 0, 1.0, ran=2, skipped=[("test", "why")]),
            "none ran": parallel.Outcome(ONE, 0, 1.0, ran=0),
        }.items():
            with self.subTest(name):
                self.assertFalse(less.whole)

    def test_a_failure_of_a_resumed_run_is_accounted_for_as_of_any_other(self) -> None:
        taken = parallel.Outcome(ONE, 0, 1.0, ran=2, taken=True)
        failed = parallel.Outcome(TWO, 1, 1.0, ran=1, failures=[(f"test ({TWO}.C.test)", "text")])
        _code, text = parallel.verdict([taken, failed], 2.0, 1)
        argv = ["python", "tests/parallel.py", "--resume"]
        self.assertEqual({TWO}, failed_step.failed_modules(f"{text}\n", argv, 2))


if __name__ == "__main__":
    unittest.main()
