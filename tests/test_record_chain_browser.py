"""What a chain of run records owes for whole browser runs: interrupted, on the real server, and named to run again."""

from __future__ import annotations

import contextlib
import io
import json
import sys
import unittest
from pathlib import Path

from tests import run_record
from tests.chain_fixtures import (
    BROWSER,
    LINT,
    MYPY,
    NPM_TEST,
    ONE,
    SPECS,
    SUBJECTS,
    SUITE_PASSED,
    THREE,
    TWO,
    TYPOS,
    WHOLE,
    ChainCase,
    Step,
    SuiteCase,
)


class InterruptedBrowserTests(SuiteCase):
    """No failing file list survived. Only a complete, later run can answer for the selection."""

    header = "2 spec files; clipboard specs left out: none\nRunning 5 tests using 1 worker\n"
    stopped: Step = ("stopped", BROWSER[1], "web", 1, header)
    completed = header.replace("1 worker", "2 workers") + (
        "Projects:\n  production: 5 tests in 2 files — 5 passed\n"
        "Total: 5 tests in 2 files\nSpecs not passed (0): none\n"
    )
    success: Step = ("complete", BROWSER[1], "web", 0, completed)

    def attempt(self, path: Path, start: int | None, end: int, tail: int) -> None:
        data = json.loads(path.read_text(encoding="utf-8"))
        step = data["steps"][0]
        if start is not None:
            step["started"] = f"2026-03-02T03:04:{start:02d}+00:00"
        else:
            step.pop("started", None)
        step["finished"] = f"2026-03-02T03:04:{end:02d}+00:00"
        data["finished"] = f"2026-03-02T03:04:{tail:02d}+00:00"
        path.write_text(json.dumps(data), encoding="utf-8")

    def test_only_a_later_step_can_replace_an_interruption_even_if_its_record_finished_first(
        self,
    ) -> None:
        failed = self.record("stop", [self.stopped, TYPOS])
        passed = self.record("pass", [self.success, SUBJECTS])
        self.attempt(failed, 10, 20, 40)
        for start, end, tail in ((1, 9, 45), (11, 25, 45), (20, 25, 45), (None, 25, 45)):
            with self.subTest(start=start):
                self.attempt(passed, start, end, tail)
                code, said = self.judged(passed, failed)
                self.assertEqual(run_record.FAILED, code, said)
                self.assertIn("stopped exit=1", said)
        for tail in (32, 45):
            with self.subTest(tail=tail):
                self.attempt(passed, 21, 30, tail)
                code, said = self.judged(failed, passed)
                self.assertEqual(run_record.PASSED, code, said)
                self.assertIn("stopped exit=1", said)
                self.assertIn("complete", said)

    def test_a_partial_or_inconsistent_report_cannot_replace_the_original_selection(self) -> None:
        failed = self.record("stop", [self.stopped, TYPOS])
        self.attempt(failed, 1, 10, 12)
        for case, report in {
            "missing": "",
            "truncated": self.header,
            "short": self.completed.replace("5 tests in", "4 tests in"),
            "fewer": self.completed.replace("2 files", "1 file"),
            "partial project": self.completed.replace("2 files —", "1 file —"),
            "empty project": self.completed.replace("2 files —", "0 files —"),
            "excess project": self.completed.replace("2 files —", "3 files —"),
            "unknown": self.completed.replace("(0): none", "not known"),
            "skipped": self.completed.replace("5 passed", "4 passed, 1 skipped"),
            "no outcomes": self.completed.replace(" — 5 passed", ""),
            "mismatch": self.completed.replace("5 passed", "4 passed"),
            "other header": self.completed.replace("2 spec files", "1 spec files"),
            "different": self.completed,
        }.items():
            with self.subTest(case=case):
                if case == "different":
                    self.specs([ONE, THREE])
                passed = self.record(case, [("complete", BROWSER[1], "web", 0, report), SUBJECTS])
                self.attempt(passed, 15, 20, 30)
                code, said = self.judged(passed, failed)
                self.assertEqual(run_record.FAILED, code, said)
                self.assertIn("stopped exit=1", said)

    def test_a_reused_list_path_does_not_make_two_selections_the_same(self) -> None:
        split = [*BROWSER[1][:-1], "--specs", "../tmp/specs.txt"]
        failed = self.record("stop", [("stop", split, "web", 1, self.header), TYPOS])
        self.attempt(failed, 1, 10, 15)
        repeat: Step = ("complete", split, "web", 0, self.completed)
        self.specs([ONE, THREE])
        wrong = self.record("wrong", [repeat, SUBJECTS])
        self.attempt(wrong, 15, 20, 25)
        code, said = self.judged(wrong, failed)
        self.assertEqual(run_record.FAILED, code, said)
        self.specs([TWO, ONE])
        right = self.record("right", [self.success, SUBJECTS])
        self.attempt(right, 15, 20, 25)
        code, said = self.judged(right, failed)
        self.assertEqual(run_record.PASSED, code, said)
        for path in (wrong, failed):
            data = json.loads(path.read_text(encoding="utf-8"))
            data["steps"][0].pop("lists", None)
            path.write_text(json.dumps(data), encoding="utf-8")
        self.assertEqual(run_record.FAILED, self.judged(wrong, failed)[0])

    def test_one_file_may_supply_cases_to_multiple_projects(self) -> None:
        report = self.completed.replace(
            "5 tests in 2 files — 5 passed",
            "4 tests in 2 files — 4 passed\n  timed: 1 test in 1 file — 1 passed",
        )
        failed = self.record("stop", [self.stopped, TYPOS])
        passed = self.record("pass", [("complete", BROWSER[1], "web", 0, report), SUBJECTS])
        self.attempt(failed, 1, 10, 15)
        self.attempt(passed, 12, 16, 20)
        code, said = self.judged(passed, failed)
        self.assertEqual(run_record.PASSED, code, said)

    def test_append_order_is_independent_of_attempt_order_in_one_record(self) -> None:
        for reverse in (False, True):
            steps = [self.stopped, self.success]
            if reverse:
                steps.reverse()
            path = self.record(f"combined-{reverse}", steps)
            data = json.loads(path.read_text(encoding="utf-8"))
            for entry in data["steps"]:
                start = 1 if entry["exit"] else 5
                entry.update(
                    started=f"2026-03-02T03:04:0{start}+00:00",
                    finished=f"2026-03-02T03:04:0{start + 1}+00:00",
                )
            path.write_text(json.dumps(data), encoding="utf-8")
            for out in (None, self.repo / "tmp" / "specs-out.txt"):
                code, said = self.judged(path, specs_out=out)
                self.assertEqual(run_record.PASSED, code, said)
                self.assertIn("stopped exit=1 (full repeat complete passed)", said)
            data["steps"][0].pop("started")
            path.write_text(json.dumps(data), encoding="utf-8")
            self.assertEqual(run_record.FAILED, self.judged(path)[0])

    def test_a_newer_tree_is_not_proof_of_a_later_attempt(self) -> None:
        self.git("-C", str(self.other), "merge", "-q", "main")
        self.specs([ONE, TWO], self.other)
        failed = self.record("stop", [self.stopped, TYPOS], self.other)
        self.attempt(failed, 10, 20, 30)
        self.change("docs/rules.md")
        passed = self.record("success", [self.success, SUBJECTS, TYPOS])
        self.attempt(passed, 1, 8, 35)
        code, said = self.judged(passed, failed)
        self.assertEqual(run_record.FAILED, code, said)
        self.attempt(passed, 21, 28, 29)
        code, said = self.judged(passed, failed)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("stopped exit=1", said)

    def test_full_replay_can_carry_an_untouched_neighbour_after_a_partial_change(self) -> None:
        failed = self.record("stop", [self.stopped, TYPOS])
        passed = self.record("full", [self.success, TYPOS])
        self.attempt(failed, 1, 10, 40)
        self.attempt(passed, 11, 20, 30)
        base = self.change(f"web/tests/browser/{ONE}")
        one = self.targeted("one", [ONE])
        self.assertEqual(run_record.FAILED, self.judged(one, failed)[0])
        code, said = self.judged(one, failed, passed)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("stopped exit=1 (full repeat complete passed)", said)
        reached = self.record(
            "reached",
            [
                NPM_TEST,
                MYPY,
                (
                    "related",
                    ["npx", "vitest", "related", "--run", f"tests/browser/{ONE}"],
                    "web",
                    0,
                    "",
                ),
                (
                    "affected",
                    [sys.executable, "tests/affected.py", base + "..HEAD"],
                    "",
                    0,
                    "0 test modules for 1 changed files\n",
                ),
            ],
        )
        for expected, paths in (
            (run_record.FAILED, [one, failed]),
            (run_record.PASSED, [one, failed, passed]),
        ):
            with contextlib.redirect_stdout(io.StringIO()) as output:
                code = run_record.main(
                    [
                        "check",
                        str(reached),
                        *map(str, paths),
                        "--tree",
                        str(self.repo),
                        "--require",
                        "typos",
                        "--handoff",
                        base,
                    ]
                )
            self.assertEqual(expected, code, output.getvalue())
            self.assertIn("stopped exit=1", output.getvalue())


class AttemptOrderTests(SuiteCase):
    """Which run of a step is the later one, whatever else its record took in after it."""

    def attempts(self, step: Step, failed: Step, *, later: str, longer: str) -> tuple[int, str]:
        """The verdict on a failure and a pass of one step in two earlier records, the run of
        `later` starting once the other had ended, and the record `longer` ending last."""

        paths = []
        for name, attempt in (("failed", failed), ("passed", step)):
            path = self.record(name, [attempt, TYPOS])
            data = json.loads(path.read_text(encoding="utf-8"))
            start = 20 if name == later else 10
            for entry, second in zip(data["steps"], (start, 40), strict=True):
                entry["started"] = f"2026-03-02T03:04:{second}.000000+00:00"
                entry["finished"] = f"2026-03-02T03:04:{second + 5}.000000+00:00"
            data["finished"] = f"2026-03-02T03:04:{50 if name == longer else 45}+00:00"
            path.write_text(json.dumps(data), encoding="utf-8")
            paths.append(path)
            # Each on a commit of its own, so that neither answers as a repeat on one tree.
            self.change("docs/rules.md")
        return self.judged(self.record("now", [TYPOS, SUBJECTS]), *paths)

    def test_a_step_added_to_a_record_changes_no_verdict_on_the_runs_already_in_it(self) -> None:
        self.specs([ONE, THREE])
        browser = (*BROWSER[:3], 1, f"Specs not passed (1): {THREE}\n")
        lint = (*LINT[:3], 1, "")
        for step, failed in ((LINT, lint), (BROWSER, browser)):
            for longer in ("failed", "passed"):
                with self.subTest(step=step[0], longer=longer):
                    code, said = self.attempts(step, failed, later="passed", longer=longer)
                    self.assertEqual(run_record.PASSED, code, said)
                    # The control: a pass that came before the failure answers for nothing.
                    code, said = self.attempts(step, failed, later="failed", longer=longer)
                    self.assertEqual(run_record.FAILED, code, said)
                    self.assertIn(f"failed: {step[0]}", said)


class CaseTests(SuiteCase):
    """The tests of a repeated browser run beside those of the run it repeats, before it counts."""

    def ran(self, run: str, step: Step, *tests: tuple[str, str], kept: bool = True) -> Path:
        """A record of `step` whose run kept `tests`, each a spec and a title."""

        name = f"browser-cases-{run}.json"
        said = f"{step[4]}Cases: {len(tests)} in logs/{name}\n" if kept else step[4]
        path = self.record(run, [TYPOS, SUBJECTS, (*step[:4], said)])
        cases = [
            {
                "project": "production",
                "file": spec,
                "title": title,
                "repeat": 0,
                "expected": "passed",
                "outcome": "expected",
                "statuses": ["passed"],
            }
            for spec, title in tests
        ]
        run_of = {"format": 1, "status": "passed", "errors": 0, "bundle": None, "cases": cases}
        (path.parent / "logs" / name).write_text(json.dumps(run_of), encoding="utf-8")
        return path

    def test_a_test_gone_from_a_spec_that_still_passes_is_named_before_the_run_counts(self) -> None:
        full = self.ran("full", WHOLE, (ONE, "opens"), (ONE, "closes"), (TWO, "opens"))
        self.change(f"web/tests/browser/{ONE}")
        self.specs([ONE])
        again = self.ran("again", BROWSER, (ONE, "opens"), (ONE, "reopens"))

        code, said = self.judged(again, full)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn(
            f"tests of browser-specs in {again} against browser-suite in {full}:\n"
            "  bundle: not known for both\n"
            f"  gone: [production] {ONE}: closes — passed\n"
            f"  new: [production] {ONE}: reopens — passed\n",
            said,
        )
        self.assertNotIn(TWO, said, "a list run is known to select a part")
        self.assertTrue(said.rstrip().endswith("passed"), said)
        # The control: the difference is told of a chain that is refused as well.
        self.change(f"web/tests/browser/{TWO}")
        code, said = self.judged(self.record("later", [TYPOS, SUBJECTS]), again, full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"gone: [production] {ONE}: closes", said)

    def test_a_run_made_before_tests_were_kept_is_said_to_be_uncompared(self) -> None:
        full = self.ran("full", WHOLE, (ONE, "opens"), kept=False)
        self.change(f"web/tests/browser/{ONE}")
        self.specs([ONE])

        code, said = self.judged(self.ran("again", BROWSER, (ONE, "opens")), full)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("not compared, the earlier run kept no list of its tests", said)

    def test_runs_of_other_specs_are_not_held_against_each_other(self) -> None:
        self.specs([TWO])
        two = self.ran("two", BROWSER, (TWO, "opens"))
        self.specs([ONE])

        code, said = self.judged(self.ran("one", BROWSER, (ONE, "opens")), two)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertNotIn("tests of ", said)


class SpecsOutTests(SuiteCase):
    """`check --specs-out FILE` writes what of the browser suite a chain needs run again, told
    apart by the first line, and leaves the verdict as the check gives it without the option."""

    def setUp(self) -> None:
        super().setUp()
        self.out = self.root / "specs-out" / "specs.txt"

    def rerun(self, *records: Path) -> str | None:
        """What `--specs-out` writes for `records`, None for no file, over a stale one; the verdict,
        its code and its words, held to the check's without the option."""

        self.out.parent.mkdir(exist_ok=True)
        self.out.write_text("stale.spec.ts\n", encoding="utf-8")
        without = self.judged(*records, required=["typos"])
        self.assertEqual(without, self.judged(*records, required=["typos"], specs_out=self.out))
        return self.out.read_bytes().decode("utf-8") if self.out.exists() else None

    def test_nothing_when_each_browser_run_counts_as_it_is(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        self.assertEqual("# none\n", self.rerun(full), "one record that ran the suite")
        self.change("docs/rules.md")
        self.change("web/tests/cardPage.test.ts")

        self.assertEqual("# none\n", self.rerun(self.record("small", [TYPOS, SUBJECTS]), full))

    def test_the_specs_a_change_reaches_one_a_line_as_the_runner_reads_a_list(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        self.change(f"web/tests/browser/{THREE}")
        self.assertEqual(f"{THREE}\n", self.rerun(self.record("small", [TYPOS, SUBJECTS]), full))

        full = self.record("again", [TYPOS, SUBJECTS, WHOLE])
        self.change("web/tests/browser/cardPage.ts")
        small = self.record("helper", [TYPOS, SUBJECTS])
        self.assertEqual(f"{ONE}\n{TWO}\n", self.rerun(small, full))
        # The list follows what the records ran: a run of one leaves the other, of both none.
        self.assertEqual(f"{TWO}\n", self.rerun(self.targeted("one", [ONE]), full))
        self.assertEqual("# none\n", self.rerun(self.targeted("both", [ONE, TWO]), full))

    def test_the_whole_suite_when_a_change_touches_a_run_of_it_as_a_whole(self) -> None:
        for path in (
            "web/src/App.vue",
            "web/playwright.config.ts",
            "web/tests/browser/browserRun.ts",
            "web/tests/fixtures/server/card.json",
        ):
            with self.subTest(path=path):
                run = path.replace("/", "-")
                full = self.record(f"full-{run}", [TYPOS, SUBJECTS, WHOLE])
                self.change(path)

                small = self.record(f"small-{run}", [TYPOS, SUBJECTS])
                self.assertEqual("# all\n", self.rerun(small, full))
                # The control: the whole suite again is all the chain needs.
                again = self.record(f"again-{run}", [TYPOS, SUBJECTS, WHOLE])
                self.assertEqual("# none\n", self.rerun(again, full))
        # A run of a list touched as a whole needs that list again, not the suite.
        listed = self.targeted("listed", [ONE, TWO])
        self.change("web/src/App.vue")
        small = self.record("small", [TYPOS, SUBJECTS])
        self.assertEqual(f"{ONE}\n{TWO}\n", self.rerun(small, listed))

    def test_the_whole_suite_when_no_record_has_a_browser_run_whose_specs_are_known(
        self,
    ) -> None:
        small = self.record("small", [TYPOS, SUBJECTS])
        self.assertEqual("# all\n", self.rerun(small), "one record with no browser run")
        earlier = self.record("earlier", [TYPOS, SUBJECTS, LINT])
        self.change("docs/rules.md")
        self.assertEqual("# all\n", self.rerun(self.record("later", [TYPOS, SUBJECTS]), earlier))
        # A run of a list `run` could not read is weighed whole, its specs unknown.
        unread: Step = (BROWSER[0], [*BROWSER[1][:-1], "--specs=../tmp/gone.txt"], "web", 0, "")
        full = self.record("unread", [TYPOS, SUBJECTS, unread])
        self.change("web/src/App.vue")
        self.assertEqual("# all\n", self.rerun(self.record("app", [TYPOS, SUBJECTS]), full))
        # The control: untouched, the same run needs nothing again.
        self.assertEqual("# none\n", self.rerun(self.record("now", [TYPOS, SUBJECTS, unread])))

    def test_no_file_when_the_check_is_refused_before_it_judges_the_steps(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        other = self.record("other", [TYPOS, SUBJECTS])
        self.change("docs/rules.md")

        self.assertIsNone(self.rerun(full), "one record of an earlier state")
        self.assertIsNone(self.rerun(full, other), "a chain with no record of the tree as it is")
        # The control: a record of the tree as it is now beside them is judged.
        now = self.record("now", [TYPOS, SUBJECTS])
        self.assertEqual("# none\n", self.rerun(now, full))


FOUR = "server-four.spec.ts"
#: What the runner's log says of a run of the `server` project: the line reporter's line of
#: each test names its project.
SERVED = f"[1/1] [server] \u203a tests\\browser\\{FOUR}:3:1 \u203a four\n"
NOT_SERVED = f"[1/1] [production] \u203a tests\\browser\\{ONE}:1:1 \u203a one\n"
STORE_RUN = ["C:/node/npm.CMD", "run", "test:browser:allowed", "--", "--project=server"]
#: A run with VALKAMA_BROWSER_STORE naming a store, which the runner makes name its project.
STORE: Step = ("browser-store", STORE_RUN, "web", 0, f"{SERVED}{SUITE_PASSED}")
#: The suite as the integrator runs it, without a store: no spec of the server project runs.
SUITE: Step = (WHOLE[0], WHOLE[1], WHOLE[2], 0, f"{NOT_SERVED}{SUITE_PASSED}")
#: The real server, the files it reads beside it, and one only a production spec reads.
SERVER_INPUTS = ("server/app.py", "valkama.py", "windows/tray.ps1")
SPEC_READ = "desktop/startup_page.js"


class ServerSpecTests(ChainCase):
    """The specs of the `server` project run against the real server, and no other spec does,
    so a change of the server is an input of those specs alone, in a run that ran them."""

    def prepare(self) -> None:
        super().prepare()
        self.write(f"web/tests/browser/{FOUR}", "test('four')\n")
        for path in (*SERVER_INPUTS, SPEC_READ):
            self.write(path, "// one\n")
        self.commit("test(web): a spec of the server project")

    def test_a_server_input_touches_only_the_server_specs_of_a_run_that_ran_them(self) -> None:
        for path in SERVER_INPUTS:
            with self.subTest(path=path):
                run = path.replace("/", "-")
                store = self.record(f"store-{run}", [TYPOS, SUBJECTS, STORE])
                made_at = self.change(path)

                code, said = self.judged(self.record(f"small-{run}", [TYPOS, SUBJECTS]), store)

                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn(
                    f"step browser-store ran specs that no record ran untouched since: {FOUR},"
                    f" which runs on the real server, and {path} changed since {made_at}",
                    said,
                )
                # The control: a run of the server spec alone carries the run of the project.
                self.specs([FOUR])
                served: Step = (STORE[0], [*STORE_RUN, SPECS], "web", 0, SERVED)
                rerun = self.record(f"rerun-{run}", [TYPOS, SUBJECTS, served])
                code, said = self.judged(rerun, store, required=["typos"])
                self.assertEqual(run_record.PASSED, code, said)
                self.assertRegex(said, rf"store-{run}\S* made in .*: browser-store exit=0")

    def test_a_server_input_leaves_a_run_without_the_server_project_as_true_as_it_was(
        self,
    ) -> None:
        for path in SERVER_INPUTS:
            with self.subTest(path=path):
                run = path.replace("/", "-")
                full = self.record(f"full-{run}", [TYPOS, SUBJECTS, SUITE])
                made_at = self.change(path)

                small = self.record(f"small-{run}", [TYPOS, SUBJECTS])
                code, said = self.judged(small, full, required=["typos"])

                self.assertEqual(run_record.PASSED, code, said)
                self.assertRegex(said, rf"full-{run}\S* made in .*: browser-suite exit=0")
        # The control: a change of the app it serves still needs that run again.
        self.change("web/src/App.vue")
        code, said = self.judged(self.record("small-app", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(
            f"step browser-suite reads web/src/App.vue, which changed since {made_at}", said
        )

    def test_a_run_without_the_server_project_does_not_stand_for_a_run_of_it(self) -> None:
        # The same words with and without a store: Playwright's own command, which no runner
        # makes name its project.
        playwright = ["C:/node/npx.CMD", "playwright", "test"]
        store = self.record(
            "store", [TYPOS, SUBJECTS, ("playwright", playwright, "web", 0, SERVED)]
        )
        made_at = self.change("server/app.py")
        bare: Step = ("playwright", playwright, "web", 0, NOT_SERVED)

        code, said = self.judged(self.record("bare", [TYPOS, SUBJECTS, bare]), store)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(
            f"{FOUR}, which runs on the real server, and server/app.py changed since {made_at}",
            said,
        )
        # The control: the same words again on the server carry it.
        served = self.record(
            "served", [TYPOS, SUBJECTS, ("playwright", playwright, "web", 0, SERVED)]
        )
        self.assertEqual(run_record.PASSED, self.judged(served, store)[0])

    def test_a_server_run_does_not_stand_for_a_mocked_run_with_the_same_words(self) -> None:
        playwright = ["C:/node/npx.CMD", "playwright", "test"]
        bare: Step = ("playwright", playwright, "web", 0, NOT_SERVED)
        full = self.record("mocked", [TYPOS, SUBJECTS, bare])
        self.change(f"web/tests/browser/{ONE}")
        served: Step = ("playwright", playwright, "web", 0, SERVED)
        rerun = self.record("served", [TYPOS, SUBJECTS, served])

        code, said = self.judged(rerun, full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"step playwright ran specs that no record ran untouched since: {ONE}", said)
        current = self.record("mocked-again", [TYPOS, SUBJECTS, bare])
        self.assertEqual(run_record.PASSED, self.judged(current, full)[0])

    def test_a_named_project_receipt_reaches_only_its_selected_files(self) -> None:
        selected = "ui-example.spec.ts"
        path = f"web/tests/browser/{selected}"
        self.write(path, "test('example')\n")
        self.commit("test(web): add a harness spec")
        harness: Step = (
            "harness",
            [*WHOLE[1], "--", "--project=harness"],
            "web",
            0,
            f"Named project spec files: {selected}\n",
        )
        old = self.record("harness", [TYPOS, SUBJECTS, harness])
        self.change(f"web/tests/browser/{ONE}")
        unrelated = self.record("unrelated", [TYPOS, SUBJECTS])
        self.assertEqual(run_record.PASSED, self.judged(unrelated, old)[0])

        self.change(path)
        reached = self.record("reached", [TYPOS, SUBJECTS])
        code, said = self.judged(reached, old)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(
            f"step harness ran specs that no record ran untouched since: {selected}", said
        )

    def test_a_file_a_spec_reads_outside_web_still_touches_every_spec_of_each_run(self) -> None:
        both = self.record("both", [TYPOS, SUBJECTS, SUITE, STORE])
        made_at = self.change(SPEC_READ)

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), both)

        self.assertEqual(run_record.REFUSED, code, said)
        for name in ("browser-suite", "browser-store"):
            self.assertIn(f"step {name} reads {SPEC_READ}, which changed since {made_at}", said)
        # The control: both runs again complete the chain.
        again = self.record("again", [TYPOS, SUBJECTS, SUITE, STORE])
        self.assertEqual(run_record.PASSED, self.judged(again, both)[0])


if __name__ == "__main__":
    unittest.main()
