"""When a failed step stops failing a worker's check: the base fails it so, or it checked nothing."""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from collections.abc import Sequence
from pathlib import Path

from tests import failed_step, run_record
from tests.chain_fixtures import MYPY, SUBJECTS, TYPOS, ChainCase, Step

PYTHON = "C:/work/.venv/Scripts/python.exe"
RULE = "-" * 70


def suite_log(*failures: tuple[str, str], ran: int = 5) -> str:
    """A finished unittest run's log, each failure a heading and what it said."""

    said = "".join(f"{'=' * 70}\n{heading}\n{RULE}\n{text}\n\n" for heading, text in failures)
    errors = sum(heading.startswith("ERROR") for heading, _ in failures)
    counts = [f"failures={len(failures) - errors}"] if len(failures) > errors else []
    counts += [f"errors={errors}"] if errors else []
    return f"{said}{RULE}\nRan {ran} tests in 0.1s\n\nFAILED ({', '.join(counts)})\n"


def missing(module: str, name: str) -> tuple[str, str]:
    return (
        f"ERROR: {name} (unittest.loader._FailedTest.{name})",
        f"ImportError: Failed to import test module: {name}\nTraceback (most recent call last):\n"
        f"ModuleNotFoundError: No module named '{module}'",
    )


class NothingCheckedTests(unittest.TestCase):
    def test_only_a_command_that_stopped_at_its_own_words_checked_nothing(self) -> None:
        unit = [PYTHON, "-m", "unittest", "tests.test_ap"]
        typo = missing("tests.test_ap", "test_ap")
        usage = (
            "usage: mypy [-h]\n            [files ...]\nmypy: error: unrecognized arguments: --x\n"
        )
        gate_usage = "usage: heavy-gate run [-h]\nheavy-gate run: error: no such option: --kin\n"
        failure = ("FAIL: test_a (tests.test_app.Case.test_a)", "AssertionError: 1 != 2")
        cases: list[tuple[Sequence[str], int, str, bool]] = [
            (["nosuch"], 127, "could not start nosuch: [WinError 2]\n", True),
            (["heavy-gate", "quiet", "--"], 64, "heavy-gate: expected a COMMAND after --\n", True),
            (["heavy-gate", "run", "--kin"], 64, gate_usage, True),
            ([PYTHON, "x.py"], 2, f"{PYTHON}: can't open file 'x.py': [Errno 2] No such\n", True),
            ([PYTHON, "-m", "mypi"], 1, f"{PYTHON}: No module named mypi\n", True),
            (["npm", "run", "lnt"], 1, 'npm error Missing script: "lnt"\nnpm error\n', True),
            ([PYTHON, "-m", "mypy", "--x"], 2, usage, True),
            (
                ["ruff", "verify"],
                2,
                "error: unrecognized subcommand 'verify'\n\nUsage: ruff\n",
                True,
            ),
            (
                [PYTHON, "tests/affected.py", "nosuch..HEAD"],
                1,
                "git diff --name-only nosuch..HEAD: fatal: ambiguous argument 'nosuch..HEAD'\n",
                True,
            ),
            (unit, 1, suite_log(typo), True),
            ([*unit[:3], "tests/test_ap.py", "tests.test_app"], 1, suite_log(typo), True),
            # Each of these ran a check, or may have.
            (unit, 1, suite_log(typo, failure), False),
            (unit, 1, suite_log(missing("tests.helper", "test_ap")), False),
            (unit, 1, suite_log(failure), False),
            ([PYTHON, "run.py"], 1, f"checked a\n{PYTHON}: No module named b\n", False),
            ([PYTHON, "-m", "mypy"], 1, "a.py:1: error: Name 'b' is not defined\n", False),
            (["typos"], 2, "error: `x` should be `y`\n", False),
            (["heavy-gate", "quiet", "--", "x"], 64, "checked a\nx: error: bad data\n", False),
            (["npm", "test"], 1, '> lint\n\nnpm error Missing script: "x"\n', False),
            ([PYTHON, "-m", "mypy"], 1, "", False),
        ]
        for argv, code, log, expected in cases:
            with self.subTest(argv=argv, log=log[:60]):
                said = failed_step.nothing_checked(argv, code, log)
                self.assertEqual(expected, said is not None, said)


class ComparisonTests(unittest.TestCase):
    """Whether one failure is another, by the two logs."""

    now, then = "C:/work/tree", "C:/work/tmp/on-base"

    def differs(
        self, argv: list[str], code: int, now: str, then: str, *, base_code: int | None = None
    ) -> str | None:
        with tempfile.TemporaryDirectory() as scratch:
            logs = Path(scratch)
            (logs / "now.log").write_text(now, encoding="utf-8")
            (logs / "then.log").write_text(then, encoding="utf-8")
            exit_then = code if base_code is None else base_code
            base = {"log": "then.log", "worktree": self.then, "argv": argv, "exit": exit_then}
            entry = {"argv": argv, "exit": code, "log": "now.log", "on_base": base}
            tested = "unittest" in argv
            return failed_step.differs_from_base(entry, logs, self.now, tested)[0]

    def test_a_test_fails_the_same_way_when_its_words_are_the_same(self) -> None:
        def log(tree: str, line: int, scratch: str, said: str, *more: tuple[str, str]) -> str:
            trace = (
                "Traceback (most recent call last):\n"
                f'  File "{tree}/tests/test_a.py", line {line}, in test_a\n'
                "    self.assertEqual(1, value())\n    ~~~~^^^^\n"
                f"AssertionError: {said} in C:/Temp/vk-suite-{scratch}/t/tmp{scratch}/out"
            )
            return suite_log(("FAIL: test_a (tests.test_a.Case.test_a)", trace), *more)

        argv = [PYTHON, "-m", "unittest", "tests.test_a"]
        then = log(self.then, 10, "abcd1234", "1 != 2")
        self.assertIsNone(self.differs(argv, 1, log(self.now, 14, "wxyz_987", "1 != 2"), then))
        other = ("FAIL: test_b (tests.test_a.Case.test_b)", "AssertionError")
        whole_class = ("ERROR: setUpClass (tests.test_a.Case)", "OSError")
        for name, now in {
            "other words": log(self.now, 10, "abcd1234", "1 != 3"),
            "one test more": log(self.now, 10, "abcd1234", "1 != 2", other),
            "a class that never ran": log(self.now, 10, "abcd1234", "1 != 2", whole_class),
            "a cut log": log(self.now, 10, "abcd1234", "1 != 2").partition("FAILED")[0],
        }.items():
            with self.subTest(name):
                self.assertIsNotNone(self.differs(argv, 1, now, then))

    def test_a_tool_that_reports_all_it_finds_is_compared_by_its_findings(self) -> None:
        argv = [PYTHON, "-m", "mypy"]
        found = "tests/a.py:3: error: Name 'b' is not defined\nFound 1 error in 1 file"
        now, then = (f"{found} (checked {count} source files)\n" for count in (12, 11))
        self.assertIsNone(self.differs(argv, 1, now, then))
        self.assertIsNotNone(self.differs(argv, 1, "tests/c.py:1: error: No\n" + now, then))
        self.assertIsNotNone(self.differs(argv, 1, now, then, base_code=0))
        self.assertIsNotNone(self.differs(argv, 2, now, then), "mypy stopped before its findings")
        # `lint` ends with its first failing part: nothing says what the others would have found.
        self.assertIsNotNone(self.differs(["npm", "run", "lint"], 1, now, now))


class WorkerCheckTests(ChainCase):
    def prepare(self) -> None:
        super().prepare()
        self.write(".gitignore", "/tmp/\n__pycache__/\n")
        self.write("server/__init__.py", "")
        self.write("server/app.py", "old = 2\nnew = 1\n")
        self.write("tests/__init__.py", "")
        self.write(
            "tests/test_app.py",
            "import unittest\nfrom server import app\n\n\n"
            "class AppTests(unittest.TestCase):\n"
            "    def test_old(self):\n        self.assertEqual(1, app.old)\n\n"
            "    def test_new(self):\n        self.assertEqual(1, app.new)\n",
        )
        self.commit("test: a test that fails already")

    def main(self, *words: str) -> tuple[int, str]:
        with contextlib.redirect_stdout(io.StringIO()) as output:
            code = run_record.main([*words, "--tree", str(self.repo)])
        return code, output.getvalue()

    def handoff(self, base: str, *records: Path) -> tuple[int, str]:
        return self.main("check", *map(str, records), "--handoff", base)

    def unit(self, run: str, *modules: str) -> Path:
        """A record of the test modules run in the repository as it is now."""

        out = self.repo / "tmp" / run
        with contextlib.redirect_stdout(io.StringIO()):
            run_record.run(
                out,
                ["python", "-B", "-m", "unittest", *modules],
                cwd=self.repo,
                name="unit",
                environment=os.environ,
                root=self.repo,
            )
        return out / run_record.NAME

    def test_a_failure_the_base_has_with_the_same_words_does_not_fail_the_handoff(self) -> None:
        base = self.head()
        for number, (text, same) in enumerate(
            (
                ("old = 2\nnew = 1\nadded = 1\n", True),
                ("old = 3\nnew = 1\n", False),
                ("old = 2\nnew = 5\n", False),
            )
        ):
            with self.subTest(text=text):
                self.write("server/app.py", text)
                self.commit("fix: change the app")
                rest = self.record("rest", [TYPOS, SUBJECTS, MYPY])
                unit = self.unit(f"unit-{number}", "tests.test_app")
                self.assertEqual(1, self.handoff(base, rest, unit)[0])

                code, said = self.main("on-base", str(unit), "unit", "--base", base)

                self.assertEqual(0 if same else 1, code, said)
                self.assertNotIn("on-base-", self.git("worktree", "list"))
                code, said = self.handoff(base, rest, unit)
                self.assertEqual(0 if same else 1, code, said)
                step = json.loads(unit.read_text(encoding="utf-8"))["steps"][0]
                self.assertEqual((1, base), (step["on_base"]["exit"], step["on_base"]["commit"]))
                if same:
                    self.assertIn(
                        f"unit exit=1 tests=2 (fails the same way on the base {base[:9]}:"
                        " FAIL: test_old)",
                        said,
                    )
                    # The controls: without the base asked for, and for another one, it fails.
                    self.assertEqual(1, self.judged(rest, unit)[0])
                    self.git("commit", "--allow-empty", "-m", "docs: nothing")
                    later = self.record("later", [TYPOS, SUBJECTS, MYPY])
                    self.assertEqual(1, self.handoff(f"{base}~1", later, unit)[0])

    def test_a_failure_the_base_cannot_have_is_refused_before_it_runs_there(self) -> None:
        base = self.head()
        self.write(
            "tests/test_docs.py",
            "import unittest\n\n\nclass A(unittest.TestCase):\n"
            "    def test_a(self):\n        self.fail('new')\n",
        )
        self.commit("test: a new module")
        lint: Step = ("lint", ["npm", "run", "lint"], "web", 1, "a finding\n")
        for path, name, said in (
            (self.unit("new", "tests.test_docs"), "unit", "tests.test_docs is not on"),
            (self.record("lint", [lint]), "lint", "may stop before it reports all it has"),
            (self.record("typo", [self.typo]), "typo", "withdraw it"),
        ):
            with self.subTest(name):
                before = path.read_bytes()
                code, output = self.main("on-base", str(path), name, "--base", base)
                self.assertEqual(run_record.REFUSED, code, output)
                self.assertIn(said, output)
                self.assertEqual(before, path.read_bytes())

    typo: Step = (
        "typo",
        [sys.executable, "-m", "unittest", "tests.test_ap"],
        "",
        1,
        suite_log(missing("tests.test_ap", "test_ap"), ran=1),
    )

    def test_a_withdrawn_typo_fails_no_check_and_is_named_by_each(self) -> None:
        good: Step = ("unit", [sys.executable, "-m", "unittest", "tests.test_docs"], "", 0, "")
        base = self.change("docs/rules.md")
        path = self.record("run", [TYPOS, SUBJECTS, MYPY, self.typo, good])
        self.assertEqual(1, self.judged(path)[0])

        code, said = self.main("withdraw", str(path), "typo", "--reason", "meant test_docs")

        self.assertEqual(0, code, said)
        for code, said in (self.judged(path), self.handoff(base, path)):
            self.assertEqual(0, code, said)
            self.assertIn("typo exit=1", said)
            self.assertIn("meant test_docs; nothing was checked: no module named", said)
        self.assertEqual(run_record.REFUSED, self.judged(path, required=["typo"])[0])
        # Alone it is no evidence, and it stands for no test the change needs.
        only = self.record("only", [self.typo])
        self.main("withdraw", str(only), "typo", "--reason", "meant test_docs")
        self.assertEqual(1, self.judged(only)[0])

    def test_a_step_that_checked_something_cannot_be_withdrawn(self) -> None:
        failure = ("FAIL: test_a (tests.test_app.Case.test_a)", "AssertionError: 1 != 2")
        real: Step = (*self.typo[:4], suite_log(failure))
        path = self.record("run", [TYPOS, real])
        code, said = self.main("withdraw", str(path), "typo", "--reason", "a typo")
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("its failure stands", said)
        # A mark put there by hand is held to the log as well.
        data = json.loads(path.read_text(encoding="utf-8"))
        data["steps"][1]["withdrawn"] = {"reason": "a typo", "at": run_record.now()}
        path.write_text(json.dumps(data), encoding="utf-8")
        self.assertEqual(1, self.judged(path)[0])
        self.assertEqual(1, self.judged(path, self.record("more", [TYPOS]))[0])


if __name__ == "__main__":
    unittest.main()
