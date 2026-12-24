"""What a chain of run records owes for the Python tests, their environments and the release check."""

from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import sys
import unittest
import venv
from collections.abc import Mapping, Sequence
from pathlib import Path
from unittest import mock

import grimp

from server import git_worktrees
from tests import affected, isolated, record_chain, run_record, unit_environment, worktree
from tests.chain_fixtures import LINT, REACHES, SUBJECTS, TYPOS, UNIT, ChainCase, Step
from windows import release


class ReleaseCheckTests(ChainCase):
    def prepare(self) -> None:
        super().prepare()
        self.write("tests/test_app.py", "# first\n")
        self.write("desktop/package.json", "{}")
        self.write("windows/release.py", "# gate runner\n")
        self.write("web/package-lock.json", "{}")
        self.write(
            "web/package.json",
            json.dumps(
                {"scripts": {"test": "npm run lint:dup && npm run test:unit", "lint:dup": "jscpd"}}
            ),
        )
        self.commit("test: release inputs")

    def setUp(self) -> None:
        super().setUp()
        self.calls: list[str] = []
        self.runtime = {"node": "v24", "npm": "11"}
        versions = mock.patch.object(
            run_record, "node_versions", side_effect=lambda *_: dict(self.runtime)
        )
        versions.start()
        self.addCleanup(versions.stop)

    def release_run(self, *, change_copy: bool = False, fail: str = "") -> Path:
        out = self.repo / "tmp" / "release"

        def execute(run: isolated.Run, log: Path, env: Mapping[str, str]) -> int:
            self.calls.append(run.name)
            log.write_text(f"ran {run.name}\n", encoding="utf-8")
            if fail == "no-room" and run.name == "web-test":
                log.write_bytes(b"heavy-gate: no room for valkama:vitest-suite: busy\n")
                return 75
            if run.argv[0] == release.NPM:
                self.assertFalse(run.cwd.is_relative_to(self.repo))
                self.assertEqual(str(self.repo), env[release.HEAVY_GATE_ROOT])
                if change_copy and run.name == "web-ci":
                    (run.cwd / "src/App.vue").write_text("different", encoding="utf-8")
                if run.name == "web-build":
                    (run.cwd / "dist").mkdir()
            return 7 if run.name == fail else 0

        tools = {name: (name,) for name in release.TOOLS}
        with (
            mock.patch.object(release, "ROOT", self.repo),
            mock.patch.object(release, "task_parent", return_value=self.root),
            mock.patch.object(release, "require_toolchain", return_value=tools),
            mock.patch.object(release, "own_environments", return_value={}),
            mock.patch.object(release, "version", return_value="1.0.0"),
            mock.patch.object(release, "require_version"),
            mock.patch.object(isolated, "_run_step", side_effect=execute),
            mock.patch.object(isolated, "modules_refusal", return_value=None),
            mock.patch.object(run_record, "tool_versions", return_value={}),
            mock.patch.object(
                unit_environment, "observe", side_effect=lambda *_: contextlib.nullcontext({})
            ),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            code = run_record.run(
                out,
                ["python", "windows/release.py", "check"],
                cwd=self.repo,
                root=self.repo,
                name=None,
                environment=os.environ,
            )
        self.assertEqual(bool(fail or change_copy), bool(code))
        return out

    def test_release_check_carries_the_untouched_stages_after_a_test_edit(self) -> None:
        old = self.release_run()
        entries = json.loads((old / "record.json").read_bytes())["steps"]
        expected = [s.name for s in release.runner_stages(release.CHECK)]
        self.assertEqual(expected, self.calls)
        self.assertEqual(expected, [s["name"] for s in entries])
        for entry in entries:
            self.assertEqual(f"ran {entry['name']}\n", (old / "logs" / entry["log"]).read_text())
            self.assertLessEqual(entry["started"], entry["finished"])
        self.change("tests/test_app.py")
        scope: Step = ("scope", [sys.executable, "windows/release.py", "scope"], "", 0, "")
        prices: Step = ("prices", [sys.executable, "windows/release.py", "prices"], "", 0, "")
        static = [
            (s["name"], s["argv"], "", 0, "")
            for s in entries
            if s["name"] in {"ruff", "format", "vulture", "mypy", "lint-imports", "coverage"}
        ]
        latest = self.record("latest", [TYPOS, UNIT, *static])
        code, said = self.judged(latest, old)
        self.assertEqual(run_record.REFUSED, code, said)
        for name in ("scope", "prices", "lint:dup"):
            self.assertIn(name, said)
        help_only: Step = ("help", ["npm", "run", "lint:dup", "--", "--help"], "web", 0, "")
        help_record = self.record("help", [scope, prices, help_only])
        self.assertEqual(run_record.REFUSED, self.judged(latest, help_record, old)[0])
        duplicate: Step = ("duplicate", ["npm", "run", "lint:dup"], "web", 0, "")
        refreshed = self.record("refreshed", [scope, prices, duplicate])
        code, said = self.judged(
            latest, refreshed, old, required=["web-test", "desktop-test", "web-build"]
        )
        self.assertEqual(0, code, said)
        self.change("web/src/App.vue")
        code, said = self.judged(self.record("new", [TYPOS]), latest, refreshed, old)
        self.assertEqual(run_record.REFUSED, code)
        self.assertIn("web/src/App.vue", said)

    def test_a_new_runtime_cannot_carry_an_install_on_the_same_commit(self) -> None:
        old = self.release_run()
        self.runtime["npm"] = "12"
        for records in ([old], [self.record("latest", [TYPOS]), old]):
            code, said = self.judged(*records)
            self.assertEqual(run_record.REFUSED, code, said)
            self.assertIn("npm", said)

    def test_no_room_leaves_the_completed_steps_and_no_web_result(self) -> None:
        old = self.release_run(fail="no-room")
        entries = json.loads((old / "record.json").read_bytes())["steps"]
        self.assertEqual(self.calls[:-1], [step["name"] for step in entries])
        self.assertIn("unittest", self.calls[:-1])
        self.assertEqual(run_record.REFUSED, self.judged(old, required=["web-test"])[0])

    def test_a_changed_copy_and_a_failed_stage_stop_before_the_next_stage(self) -> None:
        old = self.release_run(change_copy=True)
        self.assertNotIn("web-test", self.calls)
        self.assertNotEqual(0, self.judged(old)[0])
        self.calls.clear()
        failed = self.release_run(fail="prices")
        self.assertEqual(["scope", "web-ci", "desktop-ci", "prices"], self.calls)
        self.assertIn("prices", self.judged(failed)[1])


class FailedModuleTests(ChainCase):
    error = "ERROR: test_two (tests.test_docs.Case.test_two)\n"
    failure = "FAIL: test_one (tests.test_app.Case.test_one)\n"
    summary = "Ran 12 tests in 0.1s\n\nFAILED (failures=1, errors=1)\n"

    def earlier(self, log: str, *options: str) -> Path:
        args = [sys.executable, "-m", "unittest", *options]
        return self.record("prior", [("suite", args, "", 1, log)])

    def retry(self, *modules: str, program: str = sys.executable, code: int = 0) -> Path:
        args = [program, "-m", "unittest", *modules]
        return self.record(
            f"retry-{len(list(self.repo.glob('tmp/retry-*')))}", [("rerun", args, "", code, "")]
        )

    def test_a_complete_account_of_failures_allows_a_module_rerun_after_a_test_fix(self) -> None:
        original = self.earlier(self.failure + self.error + self.summary)
        self.write("tests/test_app.py", "pass\n")
        self.commit("test: correct a fixture")
        both = ["tests.test_app", "tests.test_docs"]
        for run in (
            self.retry(*both[:1]),
            self.retry(both[0], both[1] + ".Case.test_two"),
            self.retry(*both, program="/other/python"),
            self.retry(*both, code=1),
            self.retry("--catch", *both),
        ):
            self.assertNotEqual(run_record.PASSED, self.judged(run, original)[0])
        code, said = self.judged(self.retry(*both), original, required=["suite"])
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("failed modules", said)
        self.assertIn("nothing tests.test_docs reads changed", said)
        # A change of the product reaches the module that imports it, as after a passed run.
        self.change("server/app.py")
        for modules, expected in ((both[1:], False), (both, True)):
            with self.subTest(modules=modules):
                code, said = self.judged(self.retry(*modules), original)
                self.assertEqual(expected, code == run_record.PASSED, said)

    def test_a_failed_module_run_again_clears_the_run_whatever_changed_since(self) -> None:
        answer = "web/tests/fixtures/server/card.json"
        log = self.error + "Ran 12 tests in 0.1s\n\nFAILED (errors=1)\n"
        original = self.earlier(log)
        retried = self.retry("tests.test_docs")
        code, said = self.judged(retried, original)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("nothing tests.test_docs reads changed", said)
        # A run that ended before the failure answers for nothing.
        original = self.earlier(log)
        self.assertEqual(run_record.FAILED, self.judged(retried, original)[0])

        self.write(answer, "{}\n")
        self.write("web/src/App.vue", "<template>two</template>\n")
        self.commit("test(web): keep the new answer")
        reached = {answer: {"tests.test_docs": f"names {answer}"}}
        with mock.patch.dict(REACHES, reached):
            code, said = self.judged(self.retry("tests.test_docs"), original)
            self.assertEqual(run_record.PASSED, code, said)
            self.assertNotIn("reads changed", said)
        # Another module that reads the new answer passed on the old one, so it is due too.
        reached[answer]["tests.test_app"] = f"names {answer}"
        with mock.patch.dict(REACHES, reached):
            self.assertNotEqual(
                run_record.PASSED, self.judged(self.retry("tests.test_docs"), original)[0]
            )
            both = self.retry("tests.test_docs", "tests.test_app")
            code, said = self.judged(both, original)
            self.assertEqual(run_record.PASSED, code, said)

    def test_parallel_errors_need_importers_of_changed_test_helpers_too(self) -> None:
        prior = self.record(
            "parallel",
            [
                (
                    "parallel",
                    [sys.executable, "tests/parallel.py"],
                    "",
                    1,
                    "ERROR: setUpClass  [tests.test_docs]\nRan 4 tests in 1.234s (2 modules, 2 at a time)\n\nFAILED (errors=1, skipped=1)\n",
                )
            ],
        )
        self.write("tests/helper.py", "x = 1\n")
        self.commit("test: repair the helper")
        with mock.patch.dict(
            REACHES, {"tests/helper.py": {"tests.test_app": "imports tests.helper"}}
        ):
            self.assertNotEqual(
                run_record.PASSED, self.judged(self.retry("tests.test_docs"), prior)[0]
            )
            code, said = self.judged(self.retry("tests.test_docs", "tests.test_app"), prior)
            self.assertEqual(run_record.PASSED, code, said)

    def test_affected_uses_parallel_summary_and_rejects_process_errors(self) -> None:
        args = [sys.executable, "tests/affected.py", "HEAD~1..HEAD"]
        report = (
            "tests.test_app\ntests.test_docs\ntests.test_extra\n3 test modules for 1 changed files\n"
            "--- tests.test_docs: its output ---\n"
            + self.error
            + "Ran 1 test in 0.003s\n\nFAILED (errors=1)\n"
            "ERROR: test_two (tests.test_docs.Case.test_two)  [tests.test_docs]\n"
            "Ran 6 tests in 1.007s (3 modules, 2 at a time)\n\nFAILED (errors=1)\n"
        )
        lost = report.replace(
            "test_two (tests.test_docs.Case.test_two)", "tests.test_docs (its process)"
        )
        old = self.record("old", [("affected", args, "", 1, report)])
        broken = self.record("broken", [("affected", args, "", 1, lost)])
        self.write("tests/test_app.py", "pass\n")
        self.commit("test: repair the fixture")
        newer = self.retry("tests.test_app", "tests.test_docs")
        code, said = self.judged(newer, old, required=["affected"])
        self.assertEqual(run_record.PASSED, code, said)
        self.assertNotEqual(run_record.PASSED, self.judged(newer, broken)[0])
        self.change("server/app.py")
        for modules, expected in (
            (("tests.test_docs",), False),
            (("tests.test_app", "tests.test_docs"), True),
        ):
            with self.subTest(modules=modules):
                code, said = self.judged(self.retry(*modules), old)
                self.assertEqual(expected, code == run_record.PASSED, said)

    def test_a_worker_summary_is_not_the_result_of_the_parallel_run(self) -> None:
        selection = "tests.test_app\ntests.test_docs\n2 test modules for 1 changed files\n"
        worker = (
            "--- tests.test_app: its output ---\n"
            + self.failure
            + "Ran 2 tests in 0.1s\n\nFAILED (failures=1)\n"
        )
        partial = (
            worker
            + "FAIL: test_one  [tests.test_app]\nRan 2 tests in 0.1s (1 modules, 1 at a time)\n\nFAILED (failures=1)\n"
        )
        for i, (runner, report) in enumerate(
            (
                ("parallel.py", worker),
                ("affected.py", selection + worker),
                ("affected.py", selection + partial),
            )
        ):
            old = self.record(
                f"incomplete-{i}", [("failed", [sys.executable, "tests/" + runner], "", 1, report)]
            )
            self.write("tests/test_app.py", f"value={i}\n")
            self.commit("test: update data")
            result = self.judged(self.retry("tests.test_app"), old)
            self.assertNotEqual(run_record.PASSED, result[0], result[1])

    def test_a_run_that_chose_no_module_is_answered_by_a_later_pass_of_its_selection(self) -> None:
        missing = "tests/affected.py: No module named 'grimp' in C:/Python315/python.exe"
        chosen = "tests.test_app\n1 test modules for 1 changed files\n"
        unittest_failed = "Ran 1 test in 0.1s\n\nFAILED (failures=1)\n"

        def run(name: str, log: str, code: int, *words: str, python: str = sys.executable) -> Step:
            return (name, [python, "tests/affected.py", *words], "", code, log)

        def failed(log: str = missing) -> Step:
            return run("first", log, 1, "HEAD~1..HEAD", python="C:/Python315/python.exe")

        passed = run("again", chosen, 0, "HEAD~1..HEAD")
        whole: Step = ("whole", [sys.executable, "tests/parallel.py"], "", 0, "")
        app: Step = ("app", [sys.executable, "-m", "unittest", "tests.test_app"], "", 0, "")
        accepted = {
            "the same selection": [failed(), LINT, passed],
            "the whole suite": [failed(), LINT, whole],
        }
        refused = {
            "no later run": [passed, failed()],
            "another range": [failed(), run("again", chosen, 0, "HEAD~2..HEAD")],
            "one module": [failed(), app],
            "a repeat that failed": [
                failed(),
                run("again", chosen + unittest_failed, 1, "HEAD~1..HEAD"),
            ],
            "a listing": [failed(), run("again", chosen, 0, "HEAD~1..HEAD", "--list")],
            "a module had been named": [failed("tests.test_app\n" + missing), passed],
            "a test had failed": [failed(chosen + self.failure + unittest_failed), passed],
            "a lost log": [failed(""), passed],
        }
        for cases, good in ((accepted, True), (refused, False)):
            for name, steps in cases.items():
                with self.subTest(case=name):
                    code, said = self.judged(self.record("one", steps))
                    self.assertEqual(run_record.PASSED if good else run_record.FAILED, code, said)
                    self.assertIn("first", said)
        earlier = self.record("earlier", [failed(), LINT])
        self.change("docs/rules.md")
        code, said = self.judged(self.record("now", [TYPOS, passed]), earlier)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("chose no module, then passed in a later run: first exit=1", said)

    def test_a_list_only_run_cannot_pass_for_a_retry(self) -> None:
        old = self.earlier(self.failure + "Ran 2 tests in 0.1s\n\nFAILED (failures=1)\n")
        self.write("tests/test_app.py", "value=1\n")
        self.commit("test: adjust the fixture")
        for flag in ("--list", "--lis", "--li", "--l"):
            with self.subTest(flag=flag):
                argv = [sys.executable, "tests/affected.py", flag]
                listing = self.record(
                    "listed",
                    [
                        (
                            "listed",
                            argv,
                            "",
                            0,
                            "tests.test_app\n1 test modules for 1 changed files\n",
                        )
                    ],
                )
                result = self.judged(listing, old)
                self.assertNotEqual(run_record.PASSED, result[0], result[1])

    def test_a_subtest_counts_for_its_module(self) -> None:
        old = self.earlier(
            self.failure.rstrip() + " (index=1)\nRan 2 tests in 0.1s\n\nFAILED (failures=1)\n"
        )
        self.write("tests/test_app.py", "value=2\n")
        self.commit("test: adjust the sample")
        code, said = self.judged(self.retry("tests.test_app"), old)
        self.assertEqual(run_record.PASSED, code, said)

    def test_no_early_exit_truncated_log_or_unrelated_change_excuses_a_failure(self) -> None:
        report = self.failure + self.error + self.summary
        cases = [
            (self.failure + self.summary, ()),
            (report + "worker lost\n", ()),
            (report, ("--failfast",)),
            (report, ("-f",)),
            (report.replace("errors=1", "errors=2"), ()),
            (report.replace("errors=1", "errors=1, unexpected successes=1"), ()),
        ]
        for index, (log, options) in enumerate(cases):
            with self.subTest(index=index):
                prior = self.earlier(log, *options)
                self.write("tests/test_app.py", f"value = {index}\n")
                self.commit("test: change only tests")
                result = self.judged(self.retry("tests.test_app", "tests.test_docs"), prior)
                self.assertNotEqual(run_record.PASSED, result[0], result[1])


class UnitTests(ChainCase):
    def test_a_test_module_a_change_reaches_counts_again_only_from_a_newer_run_of_it(
        self,
    ) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, UNIT])
        self.write("server/app.py", "print('two')\n")
        self.commit("fix: say two")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step unit ran tests.test_app, which imports server.app since", said)
        self.assertNotIn("tests.test_docs", said)
        app = ("app", [sys.executable, "-m", "unittest", "tests.test_app"], "", 0, "")
        code, said = self.judged(self.record("app", [TYPOS, SUBJECTS, app]), full)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("unit exit=0", said, "unit still counts for tests.test_docs")

    def test_a_whole_suite_is_carried_by_a_rerun_of_the_modules_a_change_reaches(self) -> None:
        whole = ("unittest", [sys.executable, "tests/parallel.py", "--coverage"], "", 0, "")
        full = self.record("full", [TYPOS, SUBJECTS, whole])
        self.write("docs/rules.md", "new rules\n")
        self.commit("docs: change the rules")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step unittest ran tests.test_docs, which names docs/rules.md since", said)

        one_case = (
            "case",
            [sys.executable, "-m", "unittest", "tests.test_docs.Case.test_a"],
            "",
            0,
            "",
        )
        code, said = self.judged(self.record("case", [TYPOS, SUBJECTS, one_case]), full)
        self.assertEqual(run_record.REFUSED, code, "one test of a module is not the module")
        selected = (
            "affected",
            [sys.executable, "tests/affected.py", "HEAD~1..HEAD"],
            "",
            0,
            "tests.test_docs\n1 test modules for 1 changed files\n",
        )
        code, said = self.judged(self.record("selected", [TYPOS, SUBJECTS, selected]), full)
        self.assertEqual(run_record.PASSED, code, said)
        # The control: a log that does not say how many it selected places no module.
        unsaid: Step = (selected[0], selected[1], selected[2], selected[3], "tests.test_docs\n")
        code, said = self.judged(self.record("unsaid", [TYPOS, SUBJECTS, unsaid]), full)
        self.assertEqual(run_record.REFUSED, code, said)

    def test_a_change_in_a_directory_a_test_reads_whole_touches_that_test(self) -> None:
        # The reach is `tests/affected.py`'s own selection, on a graph of the two
        # modules: one of them reads every document, building the path from parts.
        graph = grimp.ImportGraph()
        for module in ("tests.test_app", "tests.test_docs"):
            graph.add_module(module)
        sources = {"tests/test_docs.py": 'DOCS = ROOT / "docs"\nREADS_DIRECTORIES = ("docs",)\n'}
        reach = record_chain.Reach(lambda paths: affected.select(paths, graph, sources))
        full = self.record("full", [TYPOS, SUBJECTS, UNIT])
        self.write("docs/guides/new-thing.md", "a new guide\n")
        self.commit("docs: a new guide")

        with mock.patch.object(record_chain, "reach_for", return_value=reach):
            code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)
            self.assertEqual(run_record.REFUSED, code, said)
            self.assertIn(
                "step unit ran tests.test_docs, which reads all of docs,"
                " docs/guides/new-thing.md among it since",
                said,
            )
            self.assertNotIn("tests.test_app", said)
            docs = ("docs", [sys.executable, "-m", "unittest", "tests.test_docs"], "", 0, "")
            code, said = self.judged(self.record("docs", [TYPOS, SUBJECTS, docs]), full)
            self.assertEqual(run_record.PASSED, code, said)

        # A declaration that cannot be read refuses the chain, naming its file.
        for text, why in (
            ('NAME = "docs"\nREADS_DIRECTORIES = (NAME,)\n', "is a tuple of string literals"),
            ('READS_DIRECTORIES = ("docs/",)\n', "names 'docs/'"),
        ):
            sources["tests/test_docs.py"] = text
            with (
                self.subTest(text=text),
                mock.patch.object(record_chain, "reach_for", return_value=reach),
            ):
                code, said = self.judged(self.record("broken", [TYPOS, SUBJECTS]), full)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("refused: the test modules a change reaches cannot be read", said)
                self.assertIn(f"tests/test_docs.py: READS_DIRECTORIES {why}", said)

    def test_a_run_on_another_python_neither_sets_aside_nor_hides_a_run_of_the_suite(
        self,
    ) -> None:
        def whole(name: str, python: str, code: int) -> Step:
            return (name, [python, "tests/parallel.py", "--coverage"], "", code, "")

        new, old = "C:/Python315/python.exe", "C:/Python311/python.exe"
        failed = self.record("gates", [TYPOS, SUBJECTS, whole("unittest", new, 1)])
        self.write("server/other.py", "print('other')\n")
        self.commit("fix: another file no test reaches")

        on_old = self.record("old", [TYPOS, SUBJECTS, whole("unittest-311", old, 0)])
        code, said = self.judged(on_old, failed, required=["unittest"])
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("unittest exit=1", said)
        self.assertIn("unittest-311 exit=0", said)
        # The control: a rerun on the same Python sets the failed run aside.
        rerun = self.record("rerun", [TYPOS, SUBJECTS, whole("rerun", new, 0)])
        code, said = self.judged(rerun, failed)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertNotIn("unittest exit=1", said)

    def test_a_touched_module_counts_again_only_from_a_run_of_it_on_the_same_python(
        self,
    ) -> None:
        def app(python: str) -> Step:
            return ("app", [python, "-m", "unittest", "tests.test_app"], "", 0, "")

        relative = "./env/python"
        full = self.record("full", [TYPOS, SUBJECTS, app(relative)], tree=self.other)
        self.write("server/app.py", "print('two')\n")
        self.commit("fix: say two")

        for python in (relative, str(self.repo / "env" / "python"), "python"):
            with self.subTest(python=python):
                rerun = self.record("other-python", [TYPOS, SUBJECTS, app(python)])
                code, said = self.judged(rerun, full)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("step app ran tests.test_app, which imports server.app since", said)

        same = self.record(
            "same-python", [TYPOS, SUBJECTS, app(str(self.other / "env" / "python"))]
        )
        code, said = self.judged(same, full)
        self.assertEqual(run_record.PASSED, code, said)

    def test_an_affected_run_under_interpreter_options_names_the_modules_it_selected(self) -> None:
        whole = ("unittest", [sys.executable, "tests/parallel.py", "--coverage"], "", 0, "")
        full = self.record("full", [TYPOS, SUBJECTS, whole])
        self.write("docs/rules.md", "new rules\n")
        self.commit("docs: change the rules")
        selected = (
            "affected",
            [sys.executable, "-X", "utf8", "tests/affected.py", "HEAD~1..HEAD"],
            "",
            0,
            "tests.test_docs\n1 test modules for 1 changed files\n",
        )

        code, said = self.judged(self.record("selected", [TYPOS, SUBJECTS, selected]), full)

        self.assertEqual(run_record.PASSED, code, said)
        # The control: a log that does not say how many it selected places no module.
        unsaid: Step = (selected[0], selected[1], selected[2], selected[3], "tests.test_docs\n")
        code, said = self.judged(self.record("unsaid", [TYPOS, SUBJECTS, unsaid]), full)
        self.assertEqual(run_record.REFUSED, code, said)


class LinkedEnvironmentTests(ChainCase):
    def install_sample(self, directory: Path) -> Path:
        builder = venv.EnvBuilder(symlinks=os.name != "nt", with_pip=False)
        builder.create(directory)
        packages = Path(builder.ensure_directories(str(directory)).lib_path)
        (packages / "sample.py").write_bytes(b"value = 1\n")
        metadata = packages / "sample-1.dist-info" / "METADATA"
        metadata.parent.mkdir()
        metadata.write_bytes(b"Name: sample\nVersion: 1\n")
        return packages

    def run_app(
        self,
        tree: Path,
        label: str,
        *,
        gated: bool = False,
        external: bool = False,
        options: Sequence[str] = (),
        optimize: str = "",
        expected: int = 0,
    ) -> Path:
        python = release.environment_interpreter(tree / ".venv").executable
        argv = [str(python), *options, "-m", "unittest", "tests.test_app"]
        out = tree / "tmp" / label
        environment = {
            key: value
            for key, value in os.environ.items()
            if key not in {"PYTHONHOME", "PYTHONPATH", "PYTHONUSERBASE"}
        }
        if external:
            environment["PYTHONPATH"] = str(self.root)
        environment["PYTHONOPTIMIZE"] = optimize
        with contextlib.redirect_stdout(io.StringIO()) as output:
            if gated:
                code = isolated.run_gates(
                    [isolated.Run(label, argv, tree)],
                    out,
                    environment,
                    record=run_record.begin(tree, {}),
                )
            else:
                code = run_record.run(
                    out, argv, cwd=tree, name=label, environment=environment, root=tree
                )
        self.assertEqual(expected, code, output.getvalue())
        record = out / run_record.NAME
        self.assertEqual(1, json.loads(record.read_text(encoding="utf-8"))["steps"][0]["tests"])
        return record

    def test_inherited_optimization_can_remove_the_failing_assertion(self) -> None:
        self.write(".gitignore", "/tmp/\n/.venv\n__pycache__/\n")
        self.write("tests/__init__.py", "")
        self.write(
            "tests/test_app.py",
            "import unittest\n"
            "class Example(unittest.TestCase):\n"
            "    def test_value(self):\n"
            "        assert False, 'must run'\n",
        )
        self.commit("test: check assertions")
        self.install_sample(self.repo / ".venv")
        failed = self.run_app(self.repo, "unittest", gated=True, expected=1)
        passed = self.run_app(self.repo, "optimized", optimize="1")
        first, second = [json.loads(path.read_bytes())["steps"][0] for path in (failed, passed)]
        self.assertIsNotNone(first["unit_environment"])
        self.assertEqual(first["unit_environment"], second["unit_environment"])
        self.assertEqual(first["argv"], second["argv"])
        code, said = self.judged(passed, failed)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("unittest exit=1", said)

    def test_a_gate_resolving_its_inner_python_on_path_cannot_clear_a_failure(self) -> None:
        command = [
            sys.executable,
            "tests/heavy_gate.py",
            "run",
            "--kind",
            "unittest-parallel",
            "--",
            "python",
            "-m",
            "unittest",
            "tests.test_app",
        ]

        def recorded(name: str, code: int) -> Path:
            out = self.repo / "tmp" / name
            log = out / "logs" / "test.log"
            log.parent.mkdir(parents=True)
            log.write_bytes(b"")
            with unit_environment.observe(command, self.repo, os.environ) as evidence:
                entry = run_record.step("unit", command, self.repo, log, code)
            entry.update(evidence)
            return run_record.write(out, run_record.begin(self.repo, {}), [entry], code)

        failed = recorded("failed", 1)
        self.write("docs/rules.md", "new rules\n")
        self.commit("docs: change the rules")
        code, said = self.judged(recorded("pass", 0), failed)
        self.assertEqual(run_record.FAILED, code, said)

    def test_only_the_shared_environment_at_run_time_carries_a_touched_module(self) -> None:
        self.write(".gitignore", "/tmp/\n/.venv\n__pycache__/\n")
        self.write("tests/__init__.py", "")
        self.write(
            "tests/test_app.py",
            "import unittest, sample\n"
            "class Example(unittest.TestCase):\n"
            "    def test_value(self):\n"
            "        self.assertGreater(sample.value, 0)\n",
        )
        self.commit("test: read a dependency")
        self.git("-C", str(self.other), "merge", "--ff-only", "main")
        shared, private = self.root / "shared", self.root / "private"
        packages = self.install_sample(shared)
        self.install_sample(private)
        earlier, current = self.other / ".venv", self.repo / ".venv"
        for link in (earlier, current):
            worktree.link_directory(link, shared)
        self.addCleanup(worktree.unlink_directory, current)
        old = self.run_app(self.other, "unittest", gated=True)
        flags = ("-X", "utf8", "-B")
        flagged = self.run_app(self.other, "with-options", options=flags)
        python = release.environment_interpreter(earlier).executable
        step: Step = ("unittest", [str(python), "-m", "unittest", "tests.test_app"], "", 0, "")
        legacy = self.record("legacy", [step], tree=self.other)
        self.write("server/app.py", "print('two')\n")
        self.commit("fix: say two")
        new = self.run_app(self.repo, "new")
        with self.subTest("same environment at both launches"):
            code, said = self.judged(new, old)
            self.assertEqual(run_record.PASSED, code, said)

        def refused(latest: Path, previous: Path = old) -> None:
            code, said = self.judged(latest, previous)
            self.assertEqual(run_record.REFUSED, code, said)
            self.assertIn("step unittest ran tests.test_app", said)

        def point(link: Path, target: Path) -> None:
            worktree.unlink_directory(link)
            worktree.link_directory(link, target)

        with self.subTest("the interpreter options agree"):
            code, said = self.judged(self.run_app(self.repo, "again", options=flags), flagged)
            self.assertEqual(run_record.PASSED, code, said)

        refused(new, legacy)
        refused(self.run_app(self.repo, "external", external=True))
        refused(self.run_app(self.repo, "isolated", options=("-O",)))
        # A local edit need not change the distribution's version.
        (packages / "sample.py").write_bytes(b"value = 22\n")
        refused(self.run_app(self.repo, "changed"))
        (packages / "sample.py").write_bytes(b"value = 1\n")
        point(current, private)
        other = self.run_app(self.repo, "private")
        refused(other)
        point(current, shared)
        # Returning a link to its original target cannot repair a run on another one.
        refused(other)
        restored = self.run_app(self.repo, "restored")
        code, said = self.judged(restored, old)
        self.assertEqual(run_record.PASSED, code, said)

        def carried(name: str) -> None:
            with self.subTest(name):
                code, said = self.judged(restored, kept)
                self.assertEqual(run_record.PASSED, code, said)

        # Each run kept what it ran in, so where the old one's link leads now says nothing of it.
        kept = self.repo / "tmp" / "kept"
        shutil.copytree(old.parent, kept)
        point(earlier, private)
        carried("the link leads elsewhere")
        point(earlier, shared)
        carried("the link was made anew")
        refused(self.run_app(self.repo, "legacy-again"), legacy)
        worktree.unlink_directory(earlier)
        self.git("worktree", "remove", "--force", str(self.other))
        carried("the worktree is gone")
        # With the environment itself changed since, neither run says what it holds now.
        config = shared / "pyvenv.cfg"
        config.write_bytes(config.read_bytes() + b"\n")
        refused(restored, kept)

    def test_the_environment_of_a_program_is_where_its_link_leads(self) -> None:
        shared, link = self.root / "shared" / ".venv", self.repo / ".venv"
        self.install_sample(shared)
        worktree.link_directory(link, shared)
        self.addCleanup(worktree.unlink_directory, link)
        program = release.environment_interpreter(link).executable
        home = unit_environment.environment_home(str(program))
        self.assertEqual(git_worktrees.canonical(shared), home)
        self.assertIsNone(unit_environment.environment_home(sys.executable + "/none"))
        self.assertIsNone(unit_environment.environment_home("mypy"))

    def test_runner_options_need_not_reach_its_worker(self) -> None:
        prefix = self.root / ".venv"
        self.install_sample(prefix)
        python = release.environment_interpreter(prefix).executable

        def key(*command: str) -> str | None:
            argv = [str(python), "-O", *command, "tests.test_app"]
            with unit_environment.observe(argv, self.root, {}) as evidence:
                self.assertTrue(python.is_file())
            entry = {"argv": argv, **evidence}
            return record_chain.place(entry, str(self.root), self.root).program

        direct = key("-m", "unittest")
        self.assertIsNotNone(direct)
        self.assertNotEqual(direct, key("tests/parallel.py"))

    def test_a_version_the_runner_cannot_confirm_yields_no_transferable_step(self) -> None:
        prefix = self.root / ".venv"
        self.install_sample(prefix)
        python = release.environment_interpreter(prefix).executable
        argv = [str(python), "-m", "unittest", "tests.test_app"]
        with unit_environment.observe(argv, self.root, {}) as original:
            self.assertTrue(python.is_file())
        entry = {"argv": argv, **original}
        self.assertIsNotNone(record_chain.place(entry, str(self.root), self.root).program)
        config = prefix / "pyvenv.cfg"
        # uv writes `version_info`, and a patch upgrade of the base Python in place
        # leaves the one the environment was built on.
        major, minor, micro = sys.version_info[:3]
        lines = config.read_text(encoding="utf-8").splitlines()
        kept = [line for line in lines if line.partition("=")[0].strip() != "version"]
        built = f"version_info = {major}.{minor}.{micro + 1}"
        config.write_text("\n".join([*kept, built, ""]), encoding="utf-8")
        with unit_environment.observe(argv, self.root, {}) as patched:
            self.assertTrue(python.is_file())
        entry = {"argv": argv, **patched}
        self.assertIsNotNone(record_chain.place(entry, str(self.root), self.root).program)
        config.write_bytes(config.read_bytes() + b"\nversion = 0.0.0\n")
        with unit_environment.observe(argv, self.root, {}) as changed:
            self.assertTrue(python.is_file())
        for evidence in (changed, original):
            entry = {"argv": argv, **evidence}
            self.assertIsNone(record_chain.place(entry, str(self.root), self.root).program)


if __name__ == "__main__":
    unittest.main()
