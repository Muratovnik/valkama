"""What a chain of run records owes for the npm steps of `web/` and `desktop/`."""

from __future__ import annotations

import json
import sys
import unittest
from collections.abc import Sequence
from unittest import mock

from tests import record_chain, run_record
from tests.chain_fixtures import (
    BROWSER,
    BUILD,
    DESKTOP_TEST,
    FAILED_NPM_TEST,
    LINT,
    LINT_DEAD,
    LINT_TYPES,
    NPM_TEST,
    ONE,
    PACKAGE,
    REPORT,
    SUBJECTS,
    TYPECHECK,
    TYPOS,
    UI_SYSTEM,
    UNIT,
    ChainCase,
    Step,
)


class WebTests(ChainCase):
    def test_a_web_source_commit_without_a_newer_browser_record_is_refused_naming_step_and_path(
        self,
    ) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, LINT, BROWSER])
        made_at = self.head()
        self.write("web/src/App.vue", "<template>two</template>\n")
        self.commit("fix(web): say two")
        newer = self.record("newer", [TYPOS, SUBJECTS, LINT])

        code, said = self.judged(newer, full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(
            f"{full}: step browser-specs reads web/src/App.vue, which changed since {made_at},"
            " and no record has it untouched",
            said,
        )
        self.assertNotIn("step npm-run-lint", said, "the newer record ran the lint again")
        # The control: the same browser run again at this commit is what the chain needs.
        browsed = self.record("browsed", [TYPOS, SUBJECTS, LINT, BROWSER])
        self.assertEqual(run_record.PASSED, self.judged(browsed, full)[0])

    def test_a_browser_run_over_another_list_is_not_the_same_step(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, BROWSER])
        self.write("web/src/App.vue", "<template>two</template>\n")
        self.commit("fix(web): say two")
        self.specs(["production-one.spec.ts"])

        code, said = self.judged(self.record("fewer", [TYPOS, SUBJECTS, BROWSER]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step browser-specs reads web/src/App.vue", said)

    def test_a_browser_run_is_its_specs_whatever_path_its_list_file_had(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, BROWSER])
        self.write("web/src/App.vue", "<template>two</template>\n")
        self.commit("fix(web): say two")
        elsewhere = self.repo / "tmp" / "elsewhere" / "chosen.txt"
        elsewhere.parent.mkdir(parents=True)
        elsewhere.write_text("production-two.spec.ts\nproduction-one.spec.ts\n", encoding="utf-8")
        moved: Step = (
            "browser-chosen",
            [*BROWSER[1][:-1], "--specs=../tmp/elsewhere/chosen.txt"],
            "web",
            0,
            "",
        )

        code, said = self.judged(self.record("moved", [TYPOS, SUBJECTS, moved]), full)

        self.assertEqual(run_record.PASSED, code, said)
        # The control: a list of other specs at that path is another step.
        elsewhere.write_text("production-one.spec.ts\n", encoding="utf-8")
        code, said = self.judged(self.record("fewer", [TYPOS, SUBJECTS, moved]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step browser-specs reads web/src/App.vue", said)

    def test_a_failed_step_that_still_counts_fails_the_chain_and_a_newer_pass_replaces_it(
        self,
    ) -> None:
        failed_lint: Step = (LINT[0], LINT[1], LINT[2], 1, "")
        full = self.record("full", [TYPOS, SUBJECTS, failed_lint])
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.FAILED, code, said)
        self.assertTrue(said.rstrip().endswith("failed: npm-run-lint"), said)
        code, said = self.judged(self.record("again", [TYPOS, SUBJECTS, LINT]), full)
        self.assertEqual(run_record.PASSED, code, said)

    def test_a_heavy_gate_run_of_one_spec_under_interpreter_options_is_judged_as_its_command(
        self,
    ) -> None:
        command = ["npx", "playwright", "test", ONE, "--workers=4"]
        wrapped = [
            sys.executable,
            "-X",
            "utf8",
            "../tests/heavy_gate.py",
            "run",
            "--kind",
            "browser-targeted",
            "--",
            *command,
        ]
        # The control: the same run without the wrapper and the options, made at the same commit.
        full = self.record("full", [TYPOS, SUBJECTS, ("browser-targeted", wrapped, "web", 0, "")])
        plain = self.record("plain", [TYPOS, SUBJECTS, ("browser-targeted", command, "web", 0, "")])
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.PASSED, code, said)
        code, said = self.judged(self.record("small-plain", [TYPOS, SUBJECTS]), plain)
        self.assertEqual(run_record.PASSED, code, said)

        self.write("web/src/App.vue", "<template>two</template>\n")
        self.commit("fix(web): say two")
        newer = self.record("newer", [TYPOS, SUBJECTS])
        for record in (full, plain):
            with self.subTest(record=record.name):
                code, said = self.judged(newer, record)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("web/src/App.vue", said)
                self.assertNotIn("reads every file or commit", said)


class WebInputTests(ChainCase):
    """A step counts across a change of a file that it does not read, and not of one it does."""

    def kept(self, step: Step, path: str, text: str) -> bool:
        """Whether a passed `step` still counts once `path` is `text`."""

        full = self.record("full", [TYPOS, step])
        self.write(path, text)
        self.commit(f"test: change {path}")
        code, said = self.judged(self.record("newer", [TYPOS]), full)
        if code == run_record.REFUSED:
            self.assertRegex(said, rf"step {step[0]} reads \S+, which")
        return code == run_record.PASSED

    def test_a_document_is_read_where_code_names_it_and_not_where_a_text_mentions_it(self) -> None:
        self.write(
            "web/src/words.ts",
            "// The answers are those docs/rules.md states.\n"
            "export const fix = 'Check the shape of the event against docs/rules.md.'\n",
        )
        self.commit("feat(web): say where the rules are")
        self.assertTrue(self.kept(BUILD, "docs/rules.md", "rules, again\n"))
        self.write("web/rules.ts", "import rules from '../docs/rules.md'\n")
        self.commit("feat(web): show the rules")
        self.assertFalse(self.kept(BUILD, "docs/rules.md", "other rules\n"))

    def test_the_settings_of_a_linter_touch_the_lint_and_no_browser_run(self) -> None:
        self.write("web/eslint.config.ts", "import { layers } from './eslint-layers.js'\n")
        self.write("web/eslint-layers.js", "export const layers = []\n")
        self.write("web/tsconfig.json", '{"include": ["eslint-layers.js"]}\n')
        self.commit("build(web): configure the linter")
        for step, kept in ((BROWSER, True), (LINT, False)):
            with self.subTest(step=step[0]):
                text = f"export const layers = ['{step[0]}']\n"
                self.assertEqual(kept, self.kept(step, "web/eslint-layers.js", text))
        # The app that imports the file makes it an input of the browser run again.
        self.write("web/src/layers.ts", "import { layers } from '../eslint-layers'\n")
        self.commit("feat(web): show the layers")
        self.assertFalse(self.kept(BROWSER, "web/eslint-layers.js", "export const layers = 0\n"))

    def test_the_settings_of_vitest_touch_the_unit_tests_and_no_browser_run(self) -> None:
        self.write("web/vitest.config.ts", "export default {}\n")
        self.commit("build(web): configure Vitest")
        unit: Step = ("web-test", ["npm", "run", "test:unit"], "web", 0, "")
        for step, kept in ((BROWSER, True), (unit, False)):
            with self.subTest(step=step[0]):
                text = f"export default {{ name: '{step[0]}' }}\n"
                self.assertEqual(kept, self.kept(step, "web/vitest.config.ts", text))

    def test_the_package_touches_a_browser_run_by_what_the_run_takes_from_it(self) -> None:
        scripts = {
            **PACKAGE["scripts"],
            "test:browser:allowed": "node tests/browser/allowedRun.ts",
            "test:browser": "playwright test",
            "build": "npm run typecheck && vite build",
        }
        package = {"scripts": scripts, "dependencies": {"vue": "^3.5.0"}}

        def written(changed: dict[str, object], **script: str) -> str:
            return json.dumps({**package, **changed, "scripts": {**scripts, **script}})

        path = record_chain.WEB_PACKAGE
        cases = {
            "a lint script": (written({}, lint="eslint . --cache"), True),
            "the runner": (written({}, **{"test:browser:allowed": "node other.ts"}), False),
            "a hook of the runner": (
                written({}, **{"pretest:browser:allowed": "node a.ts"}),
                False,
            ),
            "a script the build runs": (written({}, typecheck="vue-tsc"), False),
            "a dependency": (written({"dependencies": {"vue": "^3.6.0"}}), False),
            "another field": (written({"type": "commonjs"}), False),
            "no JSON": ("{", False),
        }
        for name, (text, kept) in cases.items():
            with self.subTest(name):
                self.write(path, written({}))
                self.commit(f"build(web): set the package before {name}")
                self.assertEqual(kept, self.kept(BROWSER, path, text))
        # A script that starts npm in a way the rule does not follow leaves every script an input.
        unknown = {"test:browser": "npm --prefix . run lint"}
        self.write(path, written({}, **unknown))
        self.commit("build(web): run the lint before the browser")
        self.assertFalse(self.kept(BROWSER, path, written({}, lint="eslint .", **unknown)))

    def test_the_token_check_reads_the_palette_and_its_copies_alone(self) -> None:
        tokens: Step = ("tokens", ["C:/node/npm.CMD", "run", "check:tokens"], "web", 0, "")
        self.write("web/src/app/styles/tokens.css", ":root {}\n")
        self.commit("feat(web): state the palette")
        spec = "web/tests/browser/production-one.spec.ts"
        self.assertTrue(self.kept(tokens, spec, "test('one more')\n"))
        for path in ("web/src/app/styles/tokens.css", "DESIGN.md"):
            with self.subTest(path=path):
                self.assertFalse(self.kept(tokens, path, "changed\n"))

    def test_a_web_source_a_test_only_checks_leaves_the_coverage_report_standing(self) -> None:
        spec = "web/tests/browser/production-one.spec.ts"
        answer = "web/tests/fixtures/server/card.json"
        reached = {path: {"tests.test_app": f"names {path}"} for path in (spec, answer)}
        self.write(answer, "{}\n")
        self.commit("test(web): keep an answer")
        with mock.patch.dict("tests.chain_fixtures.REACHES", reached):
            self.assertTrue(self.kept(REPORT, spec, "test('one more')\n"))
            self.assertFalse(self.kept(REPORT, answer, "[]\n"))
            # The test module that reads the spec is due all the same.
            self.assertFalse(self.kept_unit(spec, "test('two more')\n"))

    def kept_unit(self, path: str, text: str) -> bool:
        full = self.record("units", [TYPOS, UNIT])
        self.write(path, text)
        self.commit(f"test: change {path} again")
        code, said = self.judged(self.record("newer-units", [TYPOS]), full)
        self.assertIn("tests.test_app", said)
        return code == run_record.PASSED


class VitestFileTests(ChainCase):
    first = "tests/first.test.ts"
    second = "tests/components/more.spec.ts"
    third = "tests/third.test.mts"

    def prepare(self) -> None:
        super().prepare()
        for name in (self.first, self.second, self.third):
            self.write("web/" + name, "test('one')\n")
        self.commit("test(web): add unit files")

    def files(self, name: str, *paths: str, code: int = 0) -> Step:
        return (name, ["npm", "run", "test:unit:files", "--", *paths], "web", code, "")

    def test_one_passed_superset_replaces_a_stale_unit_file_selection(self) -> None:
        old = self.record("old", [self.files("narrow", self.first, self.second)])
        self.change("web/src/App.vue")
        wide = self.files("wide", self.third, f"./{self.second}\r\n{self.first}")
        fresh = self.record("wide", [wide])
        code, said = self.judged(fresh, old)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("wide exit=0", said)
        self.assertNotIn("narrow exit=", said)
        self.change("web/" + self.first)
        now = self.record("now", [TYPOS])
        self.assertEqual(run_record.REFUSED, self.judged(now, fresh, old)[0])

    def test_prefix_resolves_to_web_only_from_the_repository_root(self) -> None:
        base = ["npm", "--prefix", "web", "run", "test:unit:files", "--", self.first]
        old = self.record("old", [("narrow", base, "", 0, "")])
        self.change("web/src/App.vue")
        wide = [*base, self.second]
        for where in ("web", "desktop"):
            other = self.record(where, [("wide", wide, where, 0, "")])
            self.assertEqual(run_record.REFUSED, self.judged(other, old)[0])
        fresh = self.record("fresh", [("wide", wide, "", 0, "")])
        code, said = self.judged(fresh, old)
        self.assertEqual(run_record.PASSED, code, said)

    def test_only_a_matching_unfiltered_file_run_replaces_the_selection(self) -> None:
        old = self.record("old", [self.files("narrow", self.first, self.second)])
        self.change("web/src/App.vue")
        both = (self.first, self.second)
        cases = [
            [self.files("missing", self.first)],
            [self.files("one", self.first), self.files("two", self.second)],
            [self.files("glob", *both, "tests/*")],
            [self.files("filter", *both, "--testNamePattern=only")],
            [self.files("other-root", *both, "../outside.test.ts")],
            [self.files("failed", *both, self.third, code=1)],
            [("related", ["npx", "vitest", "related", *both], "web", 0, "")],
            [("desktop", self.files("other", *both, self.third)[1], "desktop", 0, "")],
        ]
        for steps in cases:
            with self.subTest(steps=steps):
                code, said = self.judged(self.record(steps[0][0], steps), old)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("step narrow", said)

    def related(self, name: str, *words: str) -> Step:
        return (name, ["npx", "vitest", "related", "--run", *words], "web", 0, "")

    def test_a_pass_of_every_unit_test_carries_each_selection_of_them(self) -> None:
        def package(unit: str) -> None:
            scripts = {"test": "npm run lint && npm run test:unit", "test:unit": unit}
            self.write("web/package.json", json.dumps({"scripts": scripts}))
            self.commit("build(web): the unit tests")

        whole = "node scripts/check-install.mjs && node tests/unitRun.ts"
        package(whole)
        old = self.record(
            "old",
            [
                self.related("related", "--maxWorkers=2", "src/App.vue"),
                self.files("files", self.first),
                self.files("failed", self.second, code=1),
            ],
        )
        named = self.record("named", [self.related("project", "--project=components", "src/a.ts")])
        self.change("web/src/App.vue")

        def unit(*words: str, code: int = 0) -> list[Step]:
            return [("unit", ["npm", "run", "test:unit", *words], "web", code, "")]

        for steps in (unit(), [("test", ["npm", "test"], "web", 0, "")]):
            with self.subTest(steps=steps):
                code, said = self.judged(self.record("whole", steps), old)
                self.assertEqual(run_record.PASSED, code, said)
        # A selection of one project says so by a word this does not weigh.
        self.assertEqual(run_record.REFUSED, self.judged(self.record("whole", unit()), named)[0])
        for steps in (
            unit("--", "tests/first.test.ts"),
            unit("--", "-t", "one"),
            unit(code=1),
            [("unit", ["npm", "run", "test:unit"], "desktop", 0, "")],
        ):
            with self.subTest(steps=steps):
                code, said = self.judged(self.record("part", steps), old)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("step related reads", said)
        package(f"{whole} -t fast")
        code, said = self.judged(self.record("narrowed", unit()), old)
        self.assertEqual(run_record.REFUSED, code, said)

    def listed(self, name: str, file: str, *words: str, names: Sequence[str]) -> Step:
        self.write(f"tmp/{file}", "# chosen\n" + "".join(f"{one}\n" for one in names))
        return self.files(name, *words, f"--files=../tmp/{file}")

    def test_a_list_file_counts_as_the_names_it_held(self) -> None:
        both = (self.first, self.second)
        old = self.record("old", [self.listed("narrow", "old.txt", names=both)])
        self.change("web/src/App.vue")
        typed = self.record("typed", [self.files("typed", *both, self.third)])
        code, said = self.judged(typed, old)
        self.assertEqual(run_record.PASSED, code, said)
        for name, file, words, names, expected in (
            ("other", "other.txt", (), both, True),
            ("same-path", "old.txt", (), (self.first,), False),
            ("related", "old.txt", ("--related",), both, False),
            ("narrowed", "old.txt", ("--project=contracts",), both, False),
        ):
            with self.subTest(name=name):
                step = self.listed(name, file, *words, names=names)
                code, said = self.judged(self.record(name, [step]), old)
                self.assertEqual(expected, code == run_record.PASSED, said)

    def test_a_related_list_is_the_related_run_of_its_sources(self) -> None:
        old = self.record("old", [self.related("related", "--maxWorkers=2", "src/App.vue")])
        self.change("web/src/App.vue")
        for names, expected in ((["src/New.vue", "src/App.vue"], True), (["src/New.vue"], False)):
            with self.subTest(names=names):
                step = self.listed("wide", "wide.txt", "--related", "--maxWorkers=2", names=names)
                code, said = self.judged(self.record("newer", [step]), old)
                self.assertEqual(expected, code == run_record.PASSED, said)

    def test_a_related_run_is_carried_by_one_of_all_its_sources(self) -> None:
        old = self.record("old", [self.related("related", "--maxWorkers=2", "src/App.vue")])
        self.change("web/src/App.vue")
        for words, expected in (
            (("--maxWorkers=4", "src/New.vue", "src/App.vue"), run_record.PASSED),
            (("src/New.vue",), run_record.REFUSED),
            (("src/New.vue", "src/App.vue", "--project=contracts"), run_record.REFUSED),
        ):
            with self.subTest(words=words):
                newer = self.record("newer", [self.related("wider", *words)])
                code, said = self.judged(newer, old)
                self.assertEqual(expected, code, said)

    def test_a_selection_counts_beside_newer_runs_of_what_changed(self) -> None:
        fixture = "web/tests/fixtures/answer.json"
        self.write(fixture, "{}\n")
        self.commit("test(web): keep an answer")
        wide = self.related("wide", "src/App.vue", "src/Other.vue")
        old = self.record("old", [TYPOS, wide, self.files("named", self.first, self.second)])
        self.change("web/" + self.first)
        self.change("web/src/App.vue")
        app = self.related("app", "src/App.vue")
        both = self.related("both", "src/App.vue", self.first)
        first = self.files("first", self.first)
        for steps, expected in (
            ([app, first], True),
            ([both], True),
            ([app], False),
            ([first], False),
            ([app, self.files("first", self.first, code=1)], False),
            ([app, self.files("filtered", self.first, "-t", "one")], False),
        ):
            with self.subTest(steps=[step[0] for step in steps]):
                code, said = self.judged(self.record("new", [TYPOS, *steps]), old)
                self.assertEqual(expected, code == run_record.PASSED, said)
                if expected:
                    self.assertIn("counts with the changed files run again: wide exit=0", said)
        # A fixture is read past the module graph, so naming it proves nothing.
        self.change(fixture)
        named = self.related("all", "src/App.vue", self.first, "tests/fixtures/answer.json")
        code, said = self.judged(self.record("new", [TYPOS, named]), old)
        self.assertEqual(run_record.REFUSED, code, said)

    def test_a_refusal_tells_apart_two_commands_that_one_name_was_cut_to(self) -> None:
        name = "related-cut"
        old = self.record("old", [self.related(name, "src/App.vue", "src/Other.vue"), LINT])
        self.write("web/src/App.vue", "<template>two</template>\n")
        self.write("web/src/Other.vue", "<template>two</template>\n")
        self.commit("fix(web): say two")
        new = self.record("new", [TYPOS, LINT, self.related(name, "src/App.vue")])

        code, said = self.judged(new, old)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(
            f"no record has it untouched ({new} has a step of that name with another command:"
            " it lacks src/Other.vue and adds nothing)",
            said,
        )

    def test_a_wider_run_does_not_hide_a_failure_with_unchanged_inputs(self) -> None:
        failed = self.record("failed", [self.files("narrow", self.first, code=1)])
        wide = self.record("wide", [self.files("wide", self.first, self.second)])
        self.assertEqual(run_record.FAILED, self.judged(wide, failed)[0])


class NpmTestTests(ChainCase):
    def test_a_passed_npm_test_counts_for_the_web_steps_its_test_script_runs(self) -> None:
        # The lint:types step is the one `lint` runs, so it is covered through two scripts.
        full = self.record(
            "full",
            [TYPOS, SUBJECTS, UNIT, LINT, LINT_TYPES, TYPECHECK, UI_SYSTEM, LINT_DEAD, NPM_TEST],
        )
        self.write("DESIGN.md", "# Design\n\nA new rule.\n")
        self.commit("docs(design): state a new rule")

        code, said = self.judged(self.record("newest", [TYPOS, SUBJECTS, NPM_TEST]), full)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn(f"accepted: a chain of 2 records, the newest at {self.head()}", said)
        # The control: a failed npm test covers nothing, so the same chain is refused.
        code, said = self.judged(self.record("failed", [TYPOS, SUBJECTS, FAILED_NPM_TEST]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step npm-run-lint reads DESIGN.md, which changed since", said)

    def test_passes_of_every_script_npm_test_names_count_for_it(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, NPM_TEST])
        self.write("DESIGN.md", "# Design\n\nA new rule.\n")
        self.commit("docs(design): state a new rule")
        parts = [LINT, TYPECHECK, UI_SYSTEM, LINT_DEAD]

        code, said = self.judged(self.record("newest", [TYPOS, SUBJECTS, *parts]), full)
        self.assertEqual(run_record.PASSED, code, said)
        # The control: with any one of them missing, `npm test` is still due.
        for number, missing in enumerate(parts):
            with self.subTest(missing=missing[0]):
                rest = [part for part in parts if part is not missing]
                newest = self.record(f"rest-{number}", [TYPOS, SUBJECTS, *rest])
                code, said = self.judged(newest, full)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("step npm-test reads DESIGN.md, which changed since", said)

    def test_without_a_newer_npm_test_the_web_steps_it_runs_are_refused_naming_them(self) -> None:
        full = self.record(
            "full", [TYPOS, SUBJECTS, UNIT, LINT, TYPECHECK, UI_SYSTEM, LINT_DEAD, NPM_TEST]
        )
        self.write("DESIGN.md", "# Design\n\nA new rule.\n")
        self.commit("docs(design): state a new rule")

        code, said = self.judged(self.record("newest", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        for name in (
            "npm-run-lint",
            "npm-run-typecheck",
            "npm-run-check-ui-system",
            "npm-run-lint-dead",
            "npm-test",
        ):
            self.assertIn(f"step {name} reads DESIGN.md, which changed since", said)

    def test_a_web_step_outside_the_test_script_is_not_covered_by_npm_test(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, UNIT, BUILD, NPM_TEST])
        self.write("DESIGN.md", "# Design\n\nA new rule.\n")
        self.commit("docs(design): state a new rule")

        code, said = self.judged(self.record("newest", [TYPOS, SUBJECTS, NPM_TEST]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step npm-run-build reads DESIGN.md, which changed since", said)
        self.assertNotIn("step npm-test reads", said, "the newer record ran npm test")

    def test_the_expansion_follows_the_test_script_of_web_package_json(self) -> None:
        without_lint = {
            "scripts": {
                "test": "npm run typecheck && npm run check:ui-system && npm run lint:dead",
                "lint": PACKAGE["scripts"]["lint"],
                "lint:types": PACKAGE["scripts"]["lint:types"],
            }
        }
        self.write("web/package.json", json.dumps(without_lint, indent=2) + "\n")
        self.commit("chore(web): take lint out of the test script")
        full = self.record("full", [TYPOS, SUBJECTS, LINT, NPM_TEST])
        self.write("DESIGN.md", "# Design\n\nA new rule.\n")
        self.commit("docs(design): state a new rule")

        code, said = self.judged(self.record("newest", [TYPOS, SUBJECTS, NPM_TEST]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step npm-run-lint reads DESIGN.md, which changed since", said)
        # The control: the same lint run in the newest record is what the chain needs.
        linted = self.record("linted", [TYPOS, SUBJECTS, LINT, NPM_TEST])
        self.assertEqual(run_record.PASSED, self.judged(linted, full)[0])


#: What the desktop tests read: a module, the installer script and lockfile of its package, the
#: three fixtures they read outside it and the icon its build names.
DESKTOP_INPUTS = (
    "desktop/main.js",
    "desktop/build/installer.nsh",
    "desktop/package-lock.json",
    "tests/fixtures/folder-samples.json",
    "tests/fixtures/scheme-command-samples.json",
    "web/tests/fixtures/custom-command-samples.json",
    "windows/valkama.ico",
)
#: What they do not read: the web, the server, a document, and a fixture beside the three read.
NOT_DESKTOP_INPUTS = (
    "web/src/App.vue",
    "server/app.py",
    "docs/rules.md",
    "tests/fixtures/other-samples.json",
)


class DesktopTests(ChainCase):
    """The desktop package's `npm test` reads its own directory and the files it names outside."""

    def prepare(self) -> None:
        super().prepare()
        for path in (*DESKTOP_INPUTS, *NOT_DESKTOP_INPUTS):
            if not (self.repo / path).exists():
                self.write(path, "// one\n")
        self.commit("test(desktop): the desktop package and what it reads")

    def test_a_change_the_desktop_tests_do_not_read_leaves_their_run_as_true_as_it_was(
        self,
    ) -> None:
        for path in NOT_DESKTOP_INPUTS:
            with self.subTest(path=path):
                run = path.replace("/", "-")
                full = self.record(f"full-{run}", [TYPOS, SUBJECTS, DESKTOP_TEST])
                self.change(path)

                small = self.record(f"small-{run}", [TYPOS, SUBJECTS])
                code, said = self.judged(small, full, required=["typos"])

                self.assertEqual(run_record.PASSED, code, said)
                self.assertRegex(said, rf"full-{run}\S* made in .*: desktop-test exit=0")

    def test_a_change_the_desktop_tests_read_needs_them_again_naming_the_path(self) -> None:
        for path in DESKTOP_INPUTS:
            with self.subTest(path=path):
                run = path.replace("/", "-")
                full = self.record(f"full-{run}", [TYPOS, SUBJECTS, DESKTOP_TEST, NPM_TEST])
                made_at = self.change(path)

                code, said = self.judged(self.record(f"small-{run}", [TYPOS, SUBJECTS]), full)

                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn(
                    f"{full}: step desktop-test reads {path}, which changed since {made_at},"
                    " and no record has it untouched",
                    said,
                )
                # A fixture under `web/` is the web's too: the page's copy of a rule reads it.
                web = path.startswith("web/")
                said_web = f"{full}: step npm-test reads {path}, which changed since {made_at}"
                if web:
                    self.assertIn(said_web, said, "the web's npm test reads its own fixtures")
                else:
                    self.assertNotIn("step npm-test ", said, "the web's npm test reads none")
                # The control: the tests that read it again at this commit complete the chain.
                steps = [TYPOS, SUBJECTS, DESKTOP_TEST, *([NPM_TEST] if web else [])]
                again = self.record(f"again-{run}", steps)
                self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_the_web_s_npm_test_does_not_stand_for_the_desktop_s(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, DESKTOP_TEST])
        self.change("desktop/main.js")

        code, said = self.judged(self.record("web", [TYPOS, SUBJECTS, NPM_TEST]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step desktop-test reads desktop/main.js, which changed since", said)


if __name__ == "__main__":
    unittest.main()
