"""What a chain of run records owes for the browser specs: which a change reaches, which failed, which ran again."""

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
    ONE,
    SUBJECTS,
    SUITE_PASSED,
    THREE,
    TWO,
    TYPOS,
    WHOLE,
    Step,
    SuiteCase,
    failed_suite,
)


class SpecTests(SuiteCase):
    """A browser run is weighed spec by spec: a change of a spec or of a helper it imports is
    an input of the specs that reach it, and anything else the run reads of every spec."""

    def test_failed_specs_prints_only_the_named_failures_of_an_exact_browser_step(self) -> None:
        run = self.record(
            "failed-specs", [TYPOS, failed_suite(f"Specs not passed (2): {THREE}, {ONE}\n")]
        )

        def extracted(path: Path, step: str, *options: str) -> tuple[int, str, str]:
            with (
                contextlib.redirect_stdout(io.StringIO()) as out,
                contextlib.redirect_stderr(io.StringIO()) as err,
            ):
                code = run_record.main(
                    ["failed-specs", str(path), step, "--tree", str(self.repo), *options]
                )
            return code, out.getvalue(), err.getvalue()

        self.assertEqual(
            (run_record.PASSED, f"{ONE}\n{THREE}\n", ""), extracted(run.parent, WHOLE[0])
        )
        output = self.root / "failed-specs.txt"
        self.assertEqual(
            (run_record.PASSED, "", ""), extracted(run, WHOLE[0], "--out", str(output))
        )
        self.assertEqual(f"{ONE}\n{THREE}\n".encode(), output.read_bytes())
        self.assertEqual(run_record.REFUSED, extracted(run, "typos")[0])
        self.specs([THREE])
        inconsistent: Step = (BROWSER[0], BROWSER[1], "web", 1, f"Specs not passed (1): {ONE}\n")
        wrong = self.record("wrong-selection", [TYPOS, inconsistent])
        for path, step in ((run, "absent"), (wrong, BROWSER[0])):
            code, out, err = extracted(path, step)
            self.assertEqual(run_record.REFUSED, code)
            self.assertEqual("", out)
            self.assertIn("refused:", err)

        self.change("docs/rules.md")
        self.assertEqual(run_record.REFUSED, extracted(run, WHOLE[0])[0])

    def test_a_helper_several_specs_import_needs_again_those_specs_and_no_other(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        made_at = self.change("web/tests/browser/cardPage.ts")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        for spec in (ONE, TWO):
            self.assertIn(
                f"{spec}, which reaches web/tests/browser/cardPage.ts, which changed since"
                f" {made_at}",
                said,
            )
        self.assertNotIn(THREE, said, "the third spec imports test.ts alone")
        code, said = self.judged(self.targeted("both", [ONE, TWO]), full, required=["typos"])
        self.assertEqual(run_record.PASSED, code, said)
        self.assertRegex(said, r"full\S* made in .*: browser-suite exit=0")
        # The control: a run of one of the two leaves the other without a record.
        code, said = self.judged(self.targeted("one", [ONE]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{TWO}, which reaches web/tests/browser/cardPage.ts", said)
        self.assertNotIn(f"{ONE}, which", said)

    def test_a_helper_reaches_the_specs_that_import_it_through_another_and_without_extension(
        self,
    ) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        self.change("web/tests/browser/test.ts")
        code, said = self.judged(self.targeted("two", [TWO]), full)
        # The second spec reaches test.ts through cardPage.ts; the two others import it.
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{ONE}, which reaches web/tests/browser/test.ts", said)
        self.assertIn(f"{THREE}, which reaches web/tests/browser/test.ts", said)
        self.assertEqual(
            run_record.PASSED, self.judged(self.targeted("all", [ONE, TWO, THREE]), full)[0]
        )

        full = self.record("again", [TYPOS, SUBJECTS, WHOLE])
        self.change("web/tests/browser/frames.ts")
        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{TWO}, which reaches web/tests/browser/frames.ts", said)
        self.assertEqual(run_record.PASSED, self.judged(self.targeted("frames", [TWO]), full)[0])

    def test_what_the_harness_page_loads_needs_again_the_specs_that_open_it(self) -> None:
        # The configuration waits for the page's address, one spec opens it and a helper does it
        # for another.
        page = "/tests/browser/harness.html"
        self.write("web/tests/browser/harness.html", '<script src="./harness.ts"></script>\n')
        self.write("web/tests/browser/harness.ts", "import './surface.ts'\n")
        self.write("web/tests/browser/surface.ts", "export const surface = 1\n")
        self.write(
            f"web/tests/browser/{ONE}",
            f"import {{ test }} from './test.ts'\ngoto('{page}?surface=menu')\n",
        )
        self.write(
            "web/tests/browser/cardPage.ts",
            f"import {{ test }} from './test'\nexport const at = `{page}?lang=${{lang}}`\n",
        )
        config = (self.repo / "web/playwright.config.ts").read_text(encoding="utf-8")
        self.write("web/playwright.config.ts", f"{config}const url = `${{harness}}{page}`\n")
        self.write(f"web/tests/browser/{TWO}", "import { at } from './cardPage.ts'\n")
        self.commit("test(web): open a harness page")
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        self.change("web/tests/browser/surface.ts")

        code, said = self.judged(self.targeted("one", [ONE]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{TWO}, which reaches web/tests/browser/surface.ts", said)
        self.assertNotIn(THREE, said, "the third spec opens no harness page")
        code, said = self.judged(self.targeted("both", [ONE, TWO]), full, required=["typos"])
        self.assertEqual(run_record.PASSED, code, said)

    def test_an_edit_of_one_spec_needs_again_that_spec_alone(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        made_at = self.change(f"web/tests/browser/{THREE}")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{THREE}, which changed since {made_at}", said)
        self.assertNotIn(ONE, said)
        self.assertNotIn(TWO, said)
        code, said = self.judged(self.targeted("three", [THREE]), full, required=["typos"])
        self.assertEqual(run_record.PASSED, code, said)
        # The control: a run of another spec does not stand for this one.
        self.assertEqual(run_record.REFUSED, self.judged(self.targeted("one", [ONE]), full)[0])

    def test_a_web_unit_test_no_spec_names_is_no_input_of_the_browser_suite(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        self.change("web/tests/cardPage.test.ts")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertRegex(said, r"full\S* made in .*: browser-suite exit=0")

    def test_an_app_input_or_a_file_the_run_reads_for_every_spec_needs_the_whole_suite_again(
        self,
    ) -> None:
        cases = {
            "web/src/App.vue": "",
            # The configuration imports it, and names the harness's in a template literal.
            "web/tests/browser/browserRun.ts": " and which web/playwright.config.ts loads",
            "web/tests/browser/vite.config.ts": " and which web/playwright.config.ts loads",
            # A fixture a spec may read by a path it builds.
            "web/tests/fixtures/server/card.json": "",
        }
        for path, loads in cases.items():
            with self.subTest(path=path):
                run = path.replace("/", "-")
                full = self.record(f"full-{run}", [TYPOS, SUBJECTS, WHOLE])
                made_at = self.change(path)

                code, said = self.judged(self.targeted(f"partial-{run}", [ONE, THREE]), full)

                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn(
                    f"step browser-suite reads {path}, which changed since {made_at}{loads}", said
                )
                # The control: the whole suite again is what the chain needs.
                again = self.record(f"again-{run}", [TYPOS, SUBJECTS, WHOLE])
                self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_complete_batches_of_the_current_suite_carry_a_globally_touched_run(self) -> None:
        old = self.record("old", [TYPOS, SUBJECTS, WHOLE])
        self.change("web/src/App.vue")
        first = self.targeted("first", [ONE, THREE])
        last = self.targeted("last", [TWO])
        out = self.repo / "tmp" / "remaining.txt"
        code, said = self.judged(first, last, old, specs_out=out)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertEqual("# none\n", out.read_text(encoding="utf-8"))
        self.assertEqual(run_record.REFUSED, self.judged(first, old)[0])
        self.change("web/tests/browser/frames.ts")
        current = self.record("current", [TYPOS, SUBJECTS])
        self.assertEqual(run_record.REFUSED, self.judged(current, first, last, old)[0])
        fresh = self.targeted("fresh", [TWO])
        self.assertEqual(run_record.PASSED, self.judged(fresh, first, last, old)[0])
        self.write("web/tests/browser/added.spec.ts", "test('added')\n")
        self.commit("test(web): add a new spec to the suite")
        head = self.record("head", [TYPOS, SUBJECTS])
        self.assertEqual(run_record.REFUSED, self.judged(head, fresh, first, old)[0])

    def test_batches_use_their_own_clipboard_exclusions_in_both_directions(self) -> None:
        def logged(step: Step, left: str) -> Step:
            return (
                step[0],
                step[1],
                step[2],
                0,
                f"2 spec files; clipboard specs left out: {left}\n",
            )

        ordinary = self.record("ordinary", [WHOLE])
        restricted = self.record("limited", [logged(WHOLE, THREE)])
        self.change("web/src/App.vue")
        self.specs([ONE, TWO])
        now = self.record("now", [logged(BROWSER, "none")])
        self.assertEqual(run_record.REFUSED, self.judged(now, restricted)[0])
        omitted = self.record("omitted", [logged(BROWSER, THREE)])
        code, said = self.judged(omitted, ordinary)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertEqual(run_record.REFUSED, self.judged(now, omitted, restricted)[0])

    def test_batches_do_not_hide_a_failed_step_or_a_different_run_mode(self) -> None:
        old = self.record("old", [TYPOS, SUBJECTS, WHOLE])
        self.change("web/src/App.vue")
        first = self.targeted("first", [ONE, THREE])
        failed = self.targeted("failed", [TWO], code=1)
        self.assertNotEqual(run_record.PASSED, self.judged(first, failed, old)[0])
        self.specs([TWO])
        for flag in ("--project=production", "--workers=4", "--grep=narrow", "--list"):
            with self.subTest(flag=flag):
                step: Step = ("filtered", [*BROWSER[1], flag], "web", 0, "")
                other = self.record("other", [TYPOS, SUBJECTS, step])
                code, said = self.judged(first, other, old)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("different arguments", said)
                self.assertIn(flag, said)

    def test_a_whole_run_cannot_be_carried_by_filtered_or_incomplete_batches(self) -> None:
        whole: Step = ("limited", [*WHOLE[1], "--", "--list"], "web", 0, "")
        old = self.record("old", [TYPOS, SUBJECTS, whole])
        self.change("web/src/App.vue")
        self.specs([ONE, TWO, THREE])
        listed: Step = ("list", [*BROWSER[1], "--list"], "web", 0, "")
        self.assertEqual(
            run_record.REFUSED, self.judged(self.record("new", [listed, TYPOS, SUBJECTS]), old)[0]
        )

    def test_a_failed_suite_counts_once_each_spec_that_did_not_pass_changed_and_passed_since(
        self,
    ) -> None:
        failed = failed_suite(f"Specs not passed (1): {THREE}\n")
        full = self.record("full", [TYPOS, SUBJECTS, failed])
        self.change(f"web/tests/browser/{THREE}")

        code, said = self.judged(self.targeted("fixed", [THREE]), full, required=["typos"])

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("browser-suite exit=1 (each spec that did not pass ran since)", said)
        # The controls: no newer run of it, and a newer run that failed again.
        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{THREE}, which changed since", said)
        self.assertIn("did not pass in it", said)
        code, said = self.judged(self.targeted("again", [THREE], code=1), full)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertTrue(said.rstrip().endswith("failed: browser-specs"), said)

    def test_a_failed_suite_still_fails_for_a_spec_no_change_reached_or_a_log_that_names_none(
        self,
    ) -> None:
        logs = {
            "untouched": f"Specs not passed (1): {ONE}\n",
            "unnamed": "  1 failed\n",
            "miscounted": f"Specs not passed (2): {THREE}\n",
        }
        for case, log in logs.items():
            with self.subTest(case=case):
                full = self.record(f"full-{case}", [TYPOS, SUBJECTS, failed_suite(log)])
                self.change(f"web/tests/browser/{THREE}")

                rerun = self.targeted(f"rerun-{case}", [ONE, THREE])
                code, said = self.judged(rerun, full)

                self.assertEqual(run_record.FAILED, code, said)
                self.assertTrue(said.rstrip().endswith("failed: browser-suite"), said)
                # The control: the whole suite after the change replaces the failed run.
                # Record the steps' times separately from the end of each record.
                again = self.record(f"again-{case}", [TYPOS, SUBJECTS, WHOLE])
                for path, second in ((full, 1), (again, 5)):
                    record = json.loads(path.read_text(encoding="utf-8"))
                    record["steps"][-1].update(
                        started=f"2026-03-02T03:04:0{second}+00:00",
                        finished=f"2026-03-02T03:04:0{second + 1}+00:00",
                    )
                    path.write_text(json.dumps(record), encoding="utf-8")
                self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_a_single_worker_repeat_counts_on_the_same_record_and_keeps_the_failure_visible(
        self,
    ) -> None:
        self.specs([THREE])
        failed = failed_suite(f"Specs not passed (1): {THREE}\n")
        retry: Step = (
            "retry",
            [*BROWSER[1], "--workers=1"],
            "web",
            0,
            "Total: 1 test in 1 file\nSpecs not passed (0): none\n",
        )
        record = self.record("same", [TYPOS, SUBJECTS, failed, retry])
        code, said = self.judged(record, required=["browser-suite", "typos"])

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("browser-suite exit=1 (unstable: single-worker repeat retry passed)", said)
        self.assertIn("retry exit=0", said)
        raw = json.loads(record.read_text(encoding="utf-8"))
        self.assertEqual(1, raw["result"])
        self.assertEqual([1, 0], [step["exit"] for step in raw["steps"][-2:]])

    def test_verified_browser_and_unittest_retries_are_judged_independently(self) -> None:
        python = [sys.executable, "-m", "unittest"]
        failure = "FAIL: example (tests.test_app.Case.example)\nRan 2 tests in 0.01s\n\nFAILED (failures=1)\n"
        old = self.record("old", [("unittest", python, "", 1, failure)])
        self.write("tests/test_app.py", "pass\n")
        self.commit("test: repair the sample")
        self.specs([THREE])
        failed = failed_suite(f"Specs not passed (1): {THREE}\n")
        retry: Step = (
            "browser-retry",
            [*BROWSER[1], "--workers=1"],
            "web",
            0,
            "Total: 1 test in 1 file\nSpecs not passed (0): none\n",
        )
        repair: Step = ("python-retry", [*python, "tests.test_app"], "", 0, "")
        current = self.record("current", [repair, failed, retry])
        code, said = self.judged(current, old, required=["unittest", "browser-suite"])
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("failed modules and affected tests passed since", said)
        self.assertIn("unstable: single-worker repeat", said)
        for index, missing in enumerate(([repair, failed], [failed, retry])):
            incomplete = self.record(f"partial-{index}", missing)
            self.assertNotEqual(run_record.PASSED, self.judged(incomplete, old)[0])

    def test_a_repeat_cannot_hide_a_different_selection_or_a_second_failure(self) -> None:
        self.specs([THREE])
        failed = failed_suite(f"Specs not passed (1): {THREE}\n")
        retry: Step = (
            "retry",
            [*BROWSER[1], "--workers=1"],
            "web",
            0,
            "Total: 1 test in 1 file\nSpecs not passed (0): none\n",
        )
        broken: Step = ("broken", retry[1], "web", 1, f"Specs not passed (1): {THREE}\n")
        grep: Step = ("grep", [*retry[1], "--grep=another test"], "web", 0, "")
        cases = {
            "still-red": [failed, broken, retry],
            "different-grep": [failed, grep],
            "pass-before-failure": [retry, failed],
            "unnamed-failure": [failed_suite("one error outside any test\n"), retry],
            "partial-repeat": [failed_suite(f"Specs not passed (2): {ONE}, {THREE}\n"), retry],
            "nothing-ran": [failed, (*retry[:4], "Total: 0 tests in 0 files\n")],
            "still-flaky": [
                failed,
                (*retry[:4], f"Total: 1 test in 1 file\nSpecs not passed (1): {THREE}\n"),
            ],
        }
        for case, steps in cases.items():
            with self.subTest(case=case):
                record = self.record(case, [TYPOS, SUBJECTS, *steps])
                code, said = self.judged(record)
                self.assertEqual(run_record.FAILED, code, said)
                self.assertIn("failed: browser-suite", said)

        overlapping = self.record("same-overlap", [TYPOS, SUBJECTS, failed, retry])
        data = json.loads(overlapping.read_text(encoding="utf-8"))
        data["steps"][-2]["finished"] = "2026-12-10T12:00:05.001000+03:00"
        data["steps"][-1]["started"] = "2026-12-10T12:00:05.000000+03:00"
        overlapping.write_text(json.dumps(data), encoding="utf-8")
        self.assertEqual(run_record.FAILED, self.judged(overlapping)[0])

    def test_a_separate_repeat_must_start_later_on_the_same_recorded_tree(self) -> None:
        self.specs([THREE])
        failed = failed_suite(f"Specs not passed (1): {THREE}\n")
        retry: Step = (
            "retry",
            [*BROWSER[1], "--workers=1"],
            "web",
            0,
            "Total: 1 test in 1 file\nSpecs not passed (0): none\n",
        )
        first = self.record("first", [TYPOS, SUBJECTS, failed])
        second = self.record("second", [TYPOS, SUBJECTS, retry])
        for path, start, finish in ((first, 0, 5), (second, 6, 8)):
            record = json.loads(path.read_text(encoding="utf-8"))
            record["started"] = f"2026-12-10T12:00:{start:02d}+03:00"
            record["finished"] = f"2026-12-10T12:00:{finish:02d}+03:00"
            for step in record["steps"]:  # as a record kept them before each step had its times
                del step["started"], step["finished"]
            path.write_text(json.dumps(record), encoding="utf-8")

        code, said = self.judged(first, second, required=["browser-suite"])
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("single-worker repeat retry passed", said)

        record = json.loads(second.read_text(encoding="utf-8"))
        record["started"] = "2026-12-10T12:00:04+03:00"
        second.write_text(json.dumps(record), encoding="utf-8")
        code, said = self.judged(first, second)
        self.assertEqual(run_record.FAILED, code, said)

    def test_an_earlier_failed_repeat_cannot_be_hidden_by_record_completion_order(self) -> None:
        self.specs([THREE])
        failed = failed_suite(f"Specs not passed (1): {THREE}\n")
        repeat = [*BROWSER[1], "--workers=1"]
        bad: Step = ("first-repeat", repeat, "web", 1, failed[4])
        good: Step = (
            "later-repeat",
            repeat,
            "web",
            0,
            "Total: 1 test in 1 file\nSpecs not passed (0): none\n",
        )
        original = self.record("original-with-long-tail", [TYPOS, SUBJECTS, failed])
        first_repeat = self.record("first-repeat", [TYPOS, SUBJECTS, bad])
        later_repeat = self.record("later-repeat", [TYPOS, SUBJECTS, good])
        for path, start, end, recorded_end in (
            (original, 0, 5, 30),
            (first_repeat, 10, 15, 20),
            (later_repeat, 35, 40, 45),
        ):
            data = json.loads(path.read_text(encoding="utf-8"))
            data["steps"][-1].update(
                started=f"2026-12-10T12:00:{start:02d}+03:00",
                finished=f"2026-12-10T12:00:{end:02d}+03:00",
            )
            data["finished"] = f"2026-12-10T12:00:{recorded_end:02d}+03:00"
            path.write_text(json.dumps(data), encoding="utf-8")

        code, said = self.judged(later_repeat, original, first_repeat)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("failed: browser-suite", said)

    def test_a_repeat_does_not_count_with_known_browser_overlap(self) -> None:
        self.specs([THREE])
        failed = failed_suite(f"Specs not passed (1): {THREE}\n")
        successful = "Total: 1 test in 1 file\nSpecs not passed (0): none\n"
        another: Step = ("another", [*BROWSER[1], "--grep=another test"], "web", 0, successful)

        def timestamp(record: Path, *windows: tuple[int, int]) -> None:
            data = json.loads(record.read_text(encoding="utf-8"))
            for entry, (start, end) in zip(data["steps"][-len(windows) :], windows, strict=True):
                entry.update(
                    started=f"2026-12-10T12:00:{start:02d}+03:00",
                    finished=f"2026-12-10T12:00:{end:02d}+03:00",
                )
            record.write_text(json.dumps(data), encoding="utf-8")

        default: Step = ("retry", BROWSER[1], "web", 0, successful)
        same = self.record("same-overlap", [TYPOS, SUBJECTS, failed, default, another])
        timestamp(same, (0, 5), (10, 20), (15, 25))
        code, said = self.judged(same)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("failed: browser-suite", said)

        single: Step = ("retry", [*BROWSER[1], "--workers=1"], "web", 0, successful)
        retry = self.record("original-and-repeat", [TYPOS, SUBJECTS, failed, single])
        timestamp(retry, (0, 5), (10, 20))
        self.change("docs/rules.md")
        concurrent = self.record("other-revision", [TYPOS, SUBJECTS, another])
        timestamp(concurrent, (15, 25))
        code, said = self.judged(concurrent, retry)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("failed: browser-suite", said)

    def test_a_spec_back_at_the_text_it_failed_on_is_not_carried_by_a_pass_of_another_text(
        self,
    ) -> None:
        path = f"web/tests/browser/{THREE}"
        failed_list: Step = (
            BROWSER[0],
            BROWSER[1],
            BROWSER[2],
            1,
            f"Specs not passed (1): {THREE}\n",
        )
        runs = {
            "whole": (failed_suite(f"Specs not passed (1): {THREE}\n"), WHOLE),
            "list": (failed_list, BROWSER),
        }
        for case, (failed, passed) in runs.items():
            with self.subTest(case=case):
                self.specs([THREE])
                text = (self.repo / path).read_text(encoding="utf-8")
                failing = self.record(f"failing-{case}", [TYPOS, SUBJECTS, failed])
                self.change(path)
                passing = self.record(f"passing-{case}", [TYPOS, SUBJECTS, passed])
                self.write(path, text)
                self.commit(f"test(web): take back the change of {THREE}")

                code, said = self.judged(
                    self.record(f"back-{case}", [TYPOS, SUBJECTS]), passing, failing
                )

                # The only run of the spec as it is now failed, and it counts.
                self.assertEqual(run_record.FAILED, code, said)
                self.assertTrue(said.rstrip().endswith(f"failed: {failed[0]}"), said)
                # The control: the same run again, of the spec as it is now, carries it.
                again = self.record(f"again-{case}", [TYPOS, SUBJECTS, passed])
                self.assertEqual(run_record.PASSED, self.judged(again, passing, failing)[0])

    def test_a_comment_of_a_list_file_names_no_spec(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, WHOLE])
        self.change(f"web/tests/browser/{ONE}")

        commented = [f"# after editing tests/browser/{ONE}", THREE]
        code, said = self.judged(self.targeted("commented", commented), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{ONE}, which changed since", said)
        self.assertEqual(run_record.PASSED, self.judged(self.targeted("one", [ONE]), full)[0])

    def test_the_summary_s_last_line_counts_and_not_an_earlier_one_a_test_printed(self) -> None:
        # The summary ends the log, so an earlier line like it is a test's output.
        not_known = (
            f"Specs not passed (1): {THREE}\nSpecs not passed: not known, 1 outside any test\n"
        )
        full = self.record("full", [TYPOS, SUBJECTS, failed_suite(not_known)])
        self.change(f"web/tests/browser/{THREE}")
        code, said = self.judged(self.targeted("three", [THREE]), full)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertTrue(said.rstrip().endswith("failed: browser-suite"), said)

    def test_the_runner_s_first_left_out_line_counts_and_not_a_later_one_a_test_printed(
        self,
    ) -> None:
        # The runner says what it left out before Playwright starts, so a later line is a test's.
        left_out = f"{SUITE_PASSED}1 spec files; clipboard specs left out: {THREE}\n"
        full = self.record("left-out", [TYPOS, SUBJECTS, (*WHOLE[:4], left_out)])
        self.change(f"web/tests/browser/{THREE}")
        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{THREE}, which changed since", said)


if __name__ == "__main__":
    unittest.main()
