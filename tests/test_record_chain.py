"""What a chain of run records owes: each step counts from a record where nothing it reads changed since.

Every tree is a repository this test made, with its second worktree, as in
`tests/test_run_record.py`. Which test modules a change reaches is a stand-in
here, a table of paths to modules, because the import graph the chain reads is
this checkout's; one test holds the real one to this checkout.
"""

from __future__ import annotations

import contextlib
import io
import json
import posixpath
import re
import sys
import unittest
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from unittest import mock

import grimp

from tests import affected, record_chain, run_record, test_run_record

ROOT = Path(__file__).resolve().parents[1]
#: The directories this module reads whole, as tests/affected.py takes them.
READS_DIRECTORIES = ("web/tests/browser",)

#: A step as the record keeps it: name, command, directory under the tree, exit code, log.
Step = tuple[str, list[str], str, int, str]
TYPOS: Step = ("typos", ["C:/tools/typos.EXE"], "", 0, "")
SUBJECTS: Step = (
    "python-tests-commit_subjects.py",
    [sys.executable, "tests/commit_subjects.py"],
    "",
    0,
    "",
)
UNIT: Step = (
    "unit",
    [sys.executable, "-m", "unittest", "tests.test_app", "tests.test_docs"],
    "",
    0,
    "",
)
LINT: Step = ("npm-run-lint", ["C:/node/npm.CMD", "run", "lint"], "web", 0, "")
SPECS = "--specs=../tmp/specs.txt"
BROWSER: Step = (
    "browser-specs",
    ["C:/node/npm.CMD", "run", "test:browser:allowed", "--", SPECS],
    "web",
    0,
    "",
)
TYPECHECK: Step = ("npm-run-typecheck", ["C:/node/npm.CMD", "run", "typecheck"], "web", 0, "")
UI_SYSTEM: Step = (
    "npm-run-check-ui-system",
    ["C:/node/npm.CMD", "run", "check:ui-system"],
    "web",
    0,
    "",
)
LINT_TYPES: Step = ("npm-run-lint-types", ["C:/node/npm.CMD", "run", "lint:types"], "web", 0, "")
LINT_DEAD: Step = ("npm-run-lint-dead", ["C:/node/npm.CMD", "run", "lint:dead"], "web", 0, "")
BUILD: Step = ("npm-run-build", ["C:/node/npm.CMD", "run", "build"], "web", 0, "")
NPM_TEST: Step = ("npm-test", ["C:/node/npm.CMD", "test"], "web", 0, "")
FAILED_NPM_TEST: Step = ("npm-test", ["C:/node/npm.CMD", "test"], "web", 1, "")
#: The desktop package's own tests: the same words as the web's `npm test`, in `desktop/`.
DESKTOP_TEST: Step = ("desktop-test", ["C:/node/npm.CMD", "test"], "desktop", 0, "")
RUFF: Step = ("ruff", [sys.executable, "-m", "ruff", "check", "."], "", 0, "")
MYPY: Step = ("mypy", ["C:/env/mypy.exe"], "", 0, "")
VULTURE: Step = (
    "vulture",
    ["C:/env/vulture.exe", "server", "tests", "valkama.py", "--min-confidence", "60"],
    "",
    0,
    "",
)
SEMGREP: Step = ("semgrep", ["C:/env/semgrep.exe", "scan", "server", "valkama.py"], "", 0, "")
REPORT: Step = ("report", [sys.executable, "-m", "coverage", "report"], "", 0, "")
AUDIT: Step = (
    "audit",
    ["pwsh", "-NoProfile", "-File", "./.github/relkit.ps1", "audit", "--history"],
    "",
    0,
    "",
)
#: Every kind of step but the newest-only ones, as a full record holds them.
FULL = [TYPOS, SUBJECTS, AUDIT, UNIT, REPORT, LINT, BROWSER, RUFF, MYPY, VULTURE, SEMGREP]

#: The web package the chain reads: `test` runs lint, typecheck, check:ui-system and lint:dead,
#: and `lint` runs `lint:types` in turn; `build` is a script `test` does not run.
PACKAGE = {
    "scripts": {
        "test": (
            "npm run lint && npm run typecheck && npm run check:ui-system && npm run lint:dead"
        ),
        "lint": "npm run lint:types",
        "lint:types": "oxlint src",
        "lint:dead": "knip --no-progress",
        "typecheck": "vue-tsc --build",
        "check:ui-system": "node scripts/check-ui-system.mjs",
        "build": "vite build",
    }
}

#: Which test modules each path reaches, as `tests/affected.py` would say it.
REACHES = {
    "server/app.py": {"tests.test_app": "imports server.app"},
    "tests/test_app.py": {"tests.test_app": "changed: tests/test_app.py"},
    "docs/rules.md": {"tests.test_docs": "names docs/rules.md"},
    ".github/relkit.pin": {"tests.test_docs": "names .github/relkit.pin"},
}


def stand_in(_top: str) -> record_chain.Reach:
    def select(paths: list[str]) -> dict[str, str]:
        found: dict[str, str] = {}
        for path in paths:
            found.update(REACHES.get(path, {}))
        return found

    return record_chain.Reach(select, {"tests.test_app", "tests.test_docs"})


class ChainCase(test_run_record.TreeCase):
    def setUp(self) -> None:
        super().setUp()
        self.write("web/src/App.vue", "<template>one</template>\n")
        self.write("web/scripts/tokens.mjs", "const source = { file: 'DESIGN.md' }\n")
        self.write("web/package.json", json.dumps(PACKAGE, indent=2) + "\n")
        for spec in ("production-one", "production-two"):
            self.write(f"web/tests/browser/{spec}.spec.ts", f"test('{spec}')\n")
        self.write("DESIGN.md", "# Design\n")
        self.write("docs/rules.md", "rules\n")
        self.commit("feat: the web and the documents")
        self.git("-C", str(self.other), "merge", "-q", "main")
        self.specs(["production-one.spec.ts", "production-two.spec.ts"])
        reach = mock.patch.object(record_chain, "reach_for", side_effect=stand_in)
        reach.start()
        self.addCleanup(reach.stop)

    def specs(self, names: Iterable[str], tree: Path | None = None) -> None:
        listed = (tree or self.repo) / "tmp" / "specs.txt"
        listed.parent.mkdir(parents=True, exist_ok=True)
        listed.write_text("".join(f"{name}\n" for name in names), encoding="utf-8")

    def record(self, run: str, steps: Sequence[Step], tree: Path | None = None) -> Path:
        """A record of `steps` made in `tree` as it is now, kept in its ignored `tmp/<run>`."""

        tree = tree or self.repo
        out = tree / "tmp" / run
        logs = out / "logs"
        logs.mkdir(parents=True, exist_ok=True)
        entries = []
        for name, argv, where, code, said in steps:
            log = logs / f"{name}.log"
            log.write_bytes(said.encode("utf-8"))
            cwd = tree / where if where else tree
            entry = run_record.step(name, argv, cwd, log, code)
            if lists := run_record.named_lists(argv, cwd):
                entry["lists"] = lists
            entries.append(entry)
        result = 0 if all(step[3] == 0 for step in steps) else 1
        return run_record.write(out, run_record.begin(tree, {}), entries, result)

    def judged(
        self, *records: Path, required: Sequence[str] = (), specs_out: Path | None = None
    ) -> tuple[int, str]:
        demands = [word for name in required for word in ("--require", name)]
        if specs_out is not None:
            demands += ["--specs-out", str(specs_out)]
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = run_record.main(
                ["check", *map(str, records), "--tree", str(self.repo), *demands]
            )
        return code, output.getvalue()

    def head(self, tree: Path | None = None) -> str:
        return self.git("-C", str(tree or self.repo), "rev-parse", "HEAD").strip()

    def change(self, path: str) -> str:
        """Commit a change of `path`, and give the commit the earlier record was made at."""

        made_at = self.head()
        self.write(path, (self.repo / path).read_text(encoding="utf-8") + "// changed\n")
        self.commit(f"test(web): change {path}")
        return made_at


class ConfigurationTests(ChainCase):
    def test_release_kit_attributes_leave_browser_evidence_valid(self) -> None:
        self.write(".github/relkit.ps1", "wrapper\n")
        self.commit("build: track the release wrapper")
        full = self.record("full", [BROWSER, LINT, AUDIT])
        self.write(".gitattributes", "/.github/relkit.ps1 text eol=lf\n")
        self.commit("build: set wrapper line endings")
        specs_out = self.repo / "tmp" / "rerun.txt"

        updated = self.record("updated", [AUDIT])
        code, said = self.judged(updated, full, specs_out=specs_out)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertEqual("# none\n", specs_out.read_text(encoding="utf-8"))
        self.assertIn("browser-specs exit=0", said)

    def test_effective_web_attributes_require_a_browser_rerun(self) -> None:
        full = self.record("full", [BROWSER, LINT])
        self.write(".gitattributes", "web/src/*.vue text eol=lf\n")
        self.commit("build: set web line endings")
        specs_out = self.repo / "tmp" / "rerun.txt"

        code, said = self.judged(self.record("updated", [TYPOS]), full, specs_out=specs_out)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("web/src/App.vue", said)
        self.assertEqual(
            ["production-one.spec.ts", "production-two.spec.ts"],
            specs_out.read_text(encoding="utf-8").splitlines(),
        )

    def test_release_gate_command_change_leaves_browser_evidence_valid(self) -> None:
        path = ".heavy-gate.toml"
        policy = 'project = "test"\n[[kind]]\nname = "release-check"\n'
        self.write(path, policy + 'commands = ["python .github/relkit.pyz release prepare"]\n')
        self.commit("build: declare release checks")
        full = self.record("full", [BROWSER, LINT, AUDIT])
        self.write(path, policy + 'commands = ["./.github/relkit.ps1 release prepare"]\n')
        self.commit("build: update the release command")

        code, said = self.judged(self.record("updated", [AUDIT]), full)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("browser-specs exit=0", said)

    def test_browser_gate_settings_only_touch_the_browser_step(self) -> None:
        path = ".heavy-gate.toml"
        policy = 'project = "test"\n[[kind]]\nname = "browser-suite"\n'
        self.write(path, policy + "linear = true\n")
        self.commit("build: declare the browser gate")
        full = self.record("full", [BROWSER, LINT])
        self.write(path, policy + "linear = false\n")
        self.commit("build: change the browser execution settings")

        updated = self.record("updated", [TYPOS])
        code, said = self.judged(updated, full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step browser-specs may read .heavy-gate.toml", said)
        self.assertNotIn("step npm-run-lint", said)

    def test_vulture_whitelist_reaches_static_analysis_and_not_coverage(self) -> None:
        path = record_chain.VULTURE_WHITELIST
        self.write(path, "old_name\n")
        self.commit("build: track the vulture whitelist")
        vulture: Step = (VULTURE[0], [*VULTURE[1], path], *VULTURE[2:])
        full = self.record("full", [BROWSER, UNIT, REPORT, RUFF, MYPY, vulture])
        self.write(path, "new_name\n")
        self.commit("build: change the vulture whitelist")

        updated = self.record("updated", [TYPOS])
        code, said = self.judged(updated, full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"step vulture reads {path}", said)
        self.assertIn(f"step ruff reads {path}", said)
        self.assertIn(f"step mypy reads {path}", said)
        self.assertNotIn("step report", said)
        self.assertNotIn("step browser-specs", said)


class DocumentTests(ChainCase):
    def test_a_document_commit_after_a_record_is_accepted_with_a_record_of_typos_and_subjects(
        self,
    ) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, UNIT, LINT, BROWSER])
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        small = self.record("small", [TYPOS, SUBJECTS])

        code, said = self.judged(small, full, required=["typos"])

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn(f"accepted: a chain of 2 records, the newest at {self.head()}", said)
        self.assertRegex(
            said, r"full\S* made in .*: unit exit=0, npm-run-lint exit=0, browser-specs"
        )
        self.assertRegex(said, r"small\S* made in .*: typos exit=0, python-tests-commit_subjects")
        # The controls: the earlier record alone is of another commit, and the order given is free.
        self.assertEqual(run_record.REFUSED, self.judged(full)[0])
        self.assertEqual(code, self.judged(full, small, required=["typos"])[0])

    def test_typos_and_subjects_count_only_from_a_record_of_the_tree_as_it_is_now(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, LINT])
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        small = self.record("small", [LINT])

        code, said = self.judged(small, full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step typos reads every file or commit", said)
        self.assertIn("step python-tests-commit_subjects.py reads every file or commit", said)
        self.assertNotIn("npm-run-lint", said, "a document is no input of the web's lint")

    def test_a_document_a_web_source_names_needs_the_web_steps_again_and_not_the_browser(
        self,
    ) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, LINT, BROWSER])
        self.write("DESIGN.md", "# Design\n\nA new rule.\n")
        self.commit("docs(design): state a new rule")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step npm-run-lint reads DESIGN.md, which changed since", said)
        self.assertNotIn("browser-specs", said)
        rerun = self.record("rerun", [TYPOS, SUBJECTS, LINT])
        self.assertEqual(run_record.PASSED, self.judged(rerun, full)[0])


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


#: A run of the whole suite as `run` keeps it, and the lines its runner's log ends with.
SUITE_PASSED = "3 spec files; clipboard specs left out: none\nSpecs not passed (0): none\n"
WHOLE: Step = (
    "browser-suite",
    ["C:/node/npm.CMD", "run", "test:browser:allowed"],
    "web",
    0,
    SUITE_PASSED,
)
ONE, TWO, THREE = (f"production-{name}.spec.ts" for name in ("one", "two", "three"))


def failed_suite(said: str) -> Step:
    return (WHOLE[0], WHOLE[1], WHOLE[2], 1, said)


class SuiteCase(ChainCase):
    """A suite of three specs, two helpers some of them import, the configuration and a helper
    it loads, a web unit test and a fixture."""

    def setUp(self) -> None:
        super().setUp()
        self.write(
            "web/playwright.config.ts",
            "import { appPort } from './tests/browser/browserRun.ts'\n"
            "const harness = `node vite.js --config tests/browser/vite.config.ts --port ${appPort}`\n",
        )
        self.write("web/tests/browser/browserRun.ts", "export const appPort = 4175\n")
        self.write("web/tests/browser/vite.config.ts", "export default {}\n")
        self.write("web/tests/browser/test.ts", "export const test = () => {}\n")
        self.write(
            "web/tests/browser/cardPage.ts",
            "import { test } from './test.ts'\nexport const card = test\n",
        )
        self.write("web/tests/browser/frames.ts", "export const frames = 1\n")
        self.write(
            f"web/tests/browser/{ONE}",
            "import { test } from './test.ts'\nimport { card } from './cardPage.ts'\n",
        )
        self.write(
            f"web/tests/browser/{TWO}",
            "import { card } from './cardPage.ts'\nimport { frames } from './frames'\n",
        )
        self.write(f"web/tests/browser/{THREE}", "import { test } from './test.ts'\n")
        self.write("web/tests/cardPage.test.ts", "import { card } from './browser/cardPage.ts'\n")
        self.write("web/tests/fixtures/server/card.json", "{}\n")
        self.commit("test(web): a suite of three specs")

    def targeted(self, run: str, names: Sequence[str], code: int = 0) -> Path:
        """A record of the tree as it is now with a run of the suite's runner over `names`."""

        self.specs(names)
        step: Step = (BROWSER[0], BROWSER[1], BROWSER[2], code, "")
        return self.record(run, [TYPOS, SUBJECTS, step])


class SpecTests(SuiteCase):
    """A browser run is weighed spec by spec: a change of a spec or of a helper it imports is
    an input of the specs that reach it, and anything else the run reads of every spec."""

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

                code, said = self.judged(self.targeted(f"all-{run}", [ONE, TWO, THREE]), full)

                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn(
                    f"step browser-suite reads {path}, which changed since {made_at}{loads}", said
                )
                # The control: the whole suite again is what the chain needs.
                again = self.record(f"again-{run}", [TYPOS, SUBJECTS, WHOLE])
                self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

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
                # The control: the whole suite again replaces the failed run.
                again = self.record(f"again-{case}", [TYPOS, SUBJECTS, WHOLE])
                self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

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

    def setUp(self) -> None:
        super().setUp()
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
#: two fixtures they read outside it and the icon its build names.
DESKTOP_INPUTS = (
    "desktop/main.js",
    "desktop/build/installer.nsh",
    "desktop/package-lock.json",
    "tests/fixtures/folder-samples.json",
    "tests/fixtures/scheme-command-samples.json",
    "windows/valkama.ico",
)
#: What they do not read: the web, the server, a document, and a fixture beside the two read.
NOT_DESKTOP_INPUTS = (
    "web/src/App.vue",
    "server/app.py",
    "docs/rules.md",
    "tests/fixtures/other-samples.json",
)


class DesktopTests(ChainCase):
    """The desktop package's `npm test` reads its own directory and the files it names outside."""

    def setUp(self) -> None:
        super().setUp()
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
                self.assertNotIn("step npm-test ", said, "the web's npm test reads none of them")
                # The control: the desktop tests again at this commit complete the chain.
                again = self.record(f"again-{run}", [TYPOS, SUBJECTS, DESKTOP_TEST])
                self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_the_web_s_npm_test_does_not_stand_for_the_desktop_s(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, DESKTOP_TEST])
        self.change("desktop/main.js")

        code, said = self.judged(self.record("web", [TYPOS, SUBJECTS, NPM_TEST]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step desktop-test reads desktop/main.js, which changed since", said)


class PlacementTests(ChainCase):
    def test_a_path_no_rule_places_touches_every_step_of_the_earlier_record(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, UNIT, LINT])
        self.write("requirements-dev.txt", "ruff==1.0\n")
        self.commit("build: pin ruff")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(
            "step npm-run-lint may read requirements-dev.txt, which changed since"
            f" {self.git('rev-parse', 'HEAD~1').strip()} and which no rule places",
            said,
        )
        self.assertIn(
            "step unit ran tests.test_app, which requirements-dev.txt, which no rule", said
        )

    def changed_after_full(self, path: str, text: str) -> tuple[Path, str]:
        """A record of every kind of step, then a commit of `path` alone, and what is refused."""

        full = self.record("full", FULL)
        self.write(path, text)
        self.commit(f"chore: change {path}")
        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertNotIn("no rule places", said)
        return full, said

    def assert_touches(self, said: str, touched: Sequence[str], untouched: Sequence[str]) -> None:
        for name in touched:
            self.assertIn(f"step {name} ", said)
        for name in untouched:
            self.assertNotIn(f"step {name} ", said)

    def test_a_desktop_file_touches_the_tests_and_the_report_and_no_lint_web_or_browser(
        self,
    ) -> None:
        full, said = self.changed_after_full("desktop/main.js", "app.start()\n")

        self.assertIn("step unit ran tests.test_app, which may read desktop/main.js by", said)
        self.assertIn("step unit ran tests.test_docs, which may read desktop/main.js by", said)
        self.assertIn("step report reads tests.test_app, which may read desktop/main.js", said)
        self.assert_touches(
            said,
            ["audit", "unit", "report"],
            ["npm-run-lint", "browser-specs", "ruff", "mypy", "vulture", "semgrep"],
        )
        # The control: the tests and the report run again complete the chain.
        again = self.record("again", [TYPOS, SUBJECTS, AUDIT, UNIT, REPORT])
        self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_pyproject_touches_the_python_tools_the_tests_and_the_report_and_not_the_web(
        self,
    ) -> None:
        full, said = self.changed_after_full("pyproject.toml", "[tool.ruff]\nline-length = 99\n")

        self.assertIn("step ruff reads pyproject.toml, which changed since", said)
        self.assertIn("step report reads pyproject.toml, which changed since", said)
        self.assert_touches(
            said,
            ["audit", "unit", "report", "ruff", "mypy", "vulture"],
            ["npm-run-lint", "browser-specs", "semgrep"],
        )
        again = self.record("again", [TYPOS, SUBJECTS, AUDIT, UNIT, REPORT, RUFF, MYPY, VULTURE])
        self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_a_python_file_of_windows_touches_what_reads_every_python_file_and_not_vulture(
        self,
    ) -> None:
        full, said = self.changed_after_full("windows/release.py", "print('release')\n")

        self.assertIn("step ruff reads windows/release.py, which changed since", said)
        self.assertIn("step unit ran tests.test_app, which may read windows/release.py", said)
        self.assert_touches(
            said,
            ["audit", "unit", "report", "ruff", "mypy"],
            ["vulture", "npm-run-lint", "browser-specs", "semgrep"],
        )
        again = self.record("again", [TYPOS, SUBJECTS, AUDIT, UNIT, REPORT, RUFF, MYPY])
        self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_the_tray_script_the_server_starts_touches_the_tests_and_not_ruff_or_the_mocked_app(
        self,
    ) -> None:
        # The browser run of a full record runs no spec on the real server (`ServerSpecTests`).
        _, said = self.changed_after_full("windows/tray.ps1", "Write-Output tray\n")

        self.assert_touches(
            said,
            ["audit", "unit", "report"],
            ["ruff", "mypy", "vulture", "npm-run-lint", "browser-specs", "semgrep"],
        )

    def test_a_workflow_touches_the_audit_the_tests_and_the_report_alone(self) -> None:
        full, said = self.changed_after_full(".github/workflows/ci.yml", "on: push\n")

        self.assertIn("step audit reads every file or commit", said)
        self.assert_touches(
            said,
            ["audit", "unit", "report"],
            ["ruff", "mypy", "vulture", "npm-run-lint", "browser-specs", "semgrep"],
        )
        again = self.record("again", [TYPOS, SUBJECTS, AUDIT, UNIT, REPORT])
        self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_a_ruff_step_reads_the_files_it_names_and_not_one_whose_name_they_begin(
        self,
    ) -> None:
        self.write("tests/test_release.py", "RELEASE = 1\n")
        self.commit("test: the release")
        named: Step = (
            "ruff-named",
            [sys.executable, "-m", "ruff", "check", "windows/release.py", "tests/test_release.py"],
            "",
            0,
            "",
        )
        full = self.record("full", [TYPOS, SUBJECTS, named, MYPY])
        self.write("tests/test_released.py", "RELEASED = 1\n")
        self.commit("test: the released")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step mypy reads tests/test_released.py", said)
        self.assertNotIn("step ruff-named", said)
        # The control: a change of a file it names touches it.
        self.write("tests/test_release.py", "RELEASE = 2\n")
        self.commit("test: the release again")
        code, said = self.judged(self.record("later", [TYPOS, SUBJECTS]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step ruff-named reads tests/test_release.py, which changed since", said)

    def test_an_update_of_the_vendored_release_kit_needs_again_only_the_audit_and_its_namers(
        self,
    ) -> None:
        audit: Step = (
            "audit",
            ["pwsh", "-NoProfile", "-File", "./.github/relkit.ps1", "audit", "--history"],
            "",
            0,
            "",
        )
        report: Step = ("report", [sys.executable, "-m", "coverage", "report"], "", 0, "")
        self.write(".github/relkit.pin", "version 1.0.0\n")
        self.commit("build: pin Release Kit 1.0.0")
        full = self.record("full", [TYPOS, SUBJECTS, audit, UNIT, report, LINT, BROWSER])
        self.write(".github/relkit.pin", "version 1.0.1\n")
        self.commit("build: update Release Kit to 1.0.1")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertNotIn("no rule places", said)
        self.assertIn("step audit reads every file or commit", said)
        self.assertIn("step unit ran tests.test_docs, which names .github/relkit.pin", said)
        self.assertIn("step report reads tests.test_docs, which names .github/relkit.pin", said)
        self.assertNotIn("tests.test_app", said)
        self.assertNotIn("npm-run-lint", said)
        self.assertNotIn("browser-specs", said)
        # The control: the audit, the module that names the file and the report that reads
        # it, run again, complete the chain.
        docs: Step = ("docs", [sys.executable, "-m", "unittest", "tests.test_docs"], "", 0, "")
        again = self.record("again", [TYPOS, SUBJECTS, audit, docs, report])
        self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_a_record_at_a_commit_head_does_not_descend_from_is_refused(self) -> None:
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        small = self.record("small", [TYPOS, SUBJECTS])
        (self.other / "web" / "src" / "App.vue").write_text("<template>x</template>\n")
        self.git("-C", str(self.other), "commit", "-qam", "fix(web): say x")
        aside = self.record("aside", [LINT], tree=self.other)

        code, said = self.judged(small, aside)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"{aside} was made at {self.head(self.other)} in ", said)
        self.assertIn(f"which is not a commit this tree's HEAD {self.head()} descends from", said)

    def test_a_record_of_another_worktree_at_an_ancestor_counts(self) -> None:
        self.specs(["production-one.spec.ts", "production-two.spec.ts"], tree=self.other)
        made_there = self.record("there", [LINT, BROWSER], tree=self.other)
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")

        code, said = self.judged(self.record("small", [TYPOS, SUBJECTS]), made_there)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("npm-run-lint exit=0, browser-specs exit=0", said)

    def test_an_earlier_record_of_uncommitted_changes_counts_those_paths_as_changed(self) -> None:
        self.write("web/src/App.vue", "<template>tried</template>\n")
        tried = self.record("tried", [LINT, BROWSER])
        named = json.loads(tried.read_text())["tree"]["paths"]
        self.assertEqual(["web/src/App.vue"], list(named))
        self.assertRegex(named["web/src/App.vue"], r"^[0-9a-f]{40}$")
        self.git("checkout", "--", "web/src/App.vue")
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        small = self.record("small", [TYPOS, SUBJECTS])

        code, said = self.judged(small, tried)

        # The commit since that record changed a document, but the run was on a web change.
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step browser-specs reads web/src/App.vue", said)
        unnamed = json.loads(tried.read_text())
        del unnamed["tree"]["paths"]
        tried.write_text(json.dumps(unnamed), encoding="utf-8")
        code, said = self.judged(small, tried)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("on uncommitted changes it does not name", said)

    def test_a_record_of_uncommitted_changes_counts_for_the_commit_that_holds_them(self) -> None:
        self.write("web/src/App.vue", "<template>two</template>\n")
        self.write("web/src/New.vue", "<template>new</template>\n")
        before = self.record("before", [LINT, BROWSER])
        self.commit("fix(web): say two")

        code, said = self.judged(self.record("after", [TYPOS, SUBJECTS]), before)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("npm-run-lint exit=0, browser-specs exit=0", said)
        # The control: content other than what the run read is a change since it.
        self.write("web/src/New.vue", "<template>newer</template>\n")
        self.commit("fix(web): say newer")
        code, said = self.judged(self.record("later", [TYPOS, SUBJECTS]), before)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step browser-specs reads web/src/New.vue", said)

    def test_no_record_of_the_tree_as_it_is_now_is_refused(self) -> None:
        full = self.record("full", [TYPOS])
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        older = self.record("older", [TYPOS])
        self.write("docs/guides/use.md", "how to use it now\n")
        self.commit("docs: say how to use it now")

        code, said = self.judged(older, full)

        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn(f"refused: no record describes {self.repo} as it is now", said)

    def test_require_reads_the_steps_that_count_across_the_chain(self) -> None:
        full = self.record("full", [TYPOS, SUBJECTS, LINT])
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        small = self.record("small", [TYPOS, SUBJECTS])

        code, said = self.judged(small, full, required=["typos", "npm-run-lint"])
        self.assertEqual(run_record.PASSED, code, said)
        code, said = self.judged(small, full, required=["typos", "desktop-test"])
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("no step that counts in the chain is named desktop-test", said)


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
        reach = record_chain.Reach(
            lambda paths: affected.select(paths, graph, sources),
            {"tests.test_app", "tests.test_docs"},
        )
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
        new, old = "C:/Python315/python.exe", "C:/Python311/python.exe"
        full = self.record(
            "full", [TYPOS, SUBJECTS, ("unittest", [new, "tests/parallel.py"], "", 0, "")]
        )
        self.write("server/app.py", "print('two')\n")
        self.commit("fix: say two")

        def app(python: str) -> Step:
            return ("app", [python, "-m", "unittest", "tests.test_app"], "", 0, "")

        code, said = self.judged(self.record("on-old", [TYPOS, SUBJECTS, app(old)]), full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step unittest ran tests.test_app, which imports server.app since", said)
        code, said = self.judged(self.record("on-new", [TYPOS, SUBJECTS, app(new)]), full)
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


class MergeTests(ChainCase):
    def test_a_merge_carries_a_branch_record_for_steps_the_other_side_did_not_touch(self) -> None:
        (self.other / "web" / "src" / "App.vue").write_text("<template>x</template>\n")
        self.git("-C", str(self.other), "commit", "-qam", "fix(web): say x")
        self.specs(["production-one.spec.ts", "production-two.spec.ts"], tree=self.other)
        branch = self.record("branch", [TYPOS, SUBJECTS, UNIT, LINT, BROWSER], tree=self.other)
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        self.git("merge", "-q", "--no-ff", "-m", "chore: merge other", "other")

        code, said = self.judged(self.record("merged", [TYPOS, SUBJECTS]), branch)

        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("unit exit=0, npm-run-lint exit=0, browser-specs exit=0", said)
        # The control: once the other side changed a web source, the branch's web runs do not hold.
        self.write("web/src/Other.vue", "<template>y</template>\n")
        self.commit("fix(web): say y")
        code, said = self.judged(self.record("later", [TYPOS, SUBJECTS]), branch)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step browser-specs reads web/src/Other.vue", said)
        self.assertIn("step npm-run-lint reads web/src/Other.vue", said)


class SingleRecordTests(ChainCase):
    def test_one_record_is_checked_as_before_the_chain(self) -> None:
        record = self.record("one", [TYPOS, LINT])
        with mock.patch.object(record_chain, "check", side_effect=AssertionError("a chain")):
            code, said = self.judged(record, required=["typos"])
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn(f"accepted: {record} was made in ", said)


class ListTests(test_run_record.TreeCase):
    def test_run_keeps_what_a_specs_list_named(self) -> None:
        listed = self.repo / "tmp" / "specs.txt"
        listed.parent.mkdir(parents=True)
        listed.write_text("b.spec.ts\na.spec.ts\n\n", encoding="utf-8")
        out = self.repo / "tmp" / "checks"
        with (
            mock.patch.object(run_record, "tool_versions", return_value={}),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            for words in (["--specs=tmp/specs.txt"], ["--specs=tmp/none.txt"], []):
                run_record.run(
                    out,
                    ["python", "-c", "pass", *words],
                    cwd=self.repo,
                    name=None,
                    environment={},
                    root=self.repo,
                )
        steps = json.loads((out / run_record.NAME).read_text(encoding="utf-8"))["steps"]
        self.assertEqual({"tmp/specs.txt": ["a.spec.ts", "b.spec.ts"]}, steps[0]["lists"])
        self.assertEqual({"tmp/none.txt": None}, steps[1]["lists"])
        self.assertNotIn("lists", steps[2])


class ThisCheckoutTests(unittest.TestCase):
    def test_the_reach_is_this_checkouts_import_graph_and_refuses_another_tree(self) -> None:
        reach = record_chain.reach_for(str(ROOT))
        # test_docs_lifecycle reads DESIGN.md by name, as every document at the top.
        self.assertIn("tests.test_docs_lifecycle", reach.reached(["DESIGN.md"]))
        # Both read every guide, by a path built from parts, and name none of them.
        self.assertLessEqual(
            {"tests.test_docs_lifecycle", "tests.test_docs_retired_words"},
            set(reach.reached(["docs/guides/new-thing.md"])),
        )
        self.assertIn("tests.test_record_chain", reach.modules)
        with self.assertRaisesRegex(record_chain.ReachRefusedError, "that tree's own"):
            record_chain.reach_for(str(ROOT / "tmp"))

    def test_every_file_a_browser_source_climbs_out_of_web_to_is_one_the_browser_rule_reads(
        self,
    ) -> None:
        web = ROOT / "web"
        sources = [web / "playwright.config.ts", web / "vite.config.ts"]
        sources += sorted(path for path in (web / "tests" / "browser").rglob("*") if path.is_file())
        names = record_chain.Names(str(ROOT))
        config = (web / "playwright.config.ts").read_text(encoding="utf-8")
        # The configuration starts the real server in its first branch, the one with a store,
        # whose one project runs the `server-` specs; the other branch runs none of them.
        start, end = config.index("? defineConfig("), config.index(": defineConfig(")
        project = rf"name: 'server',\s+testMatch: /[^\n]*{re.escape(record_chain._SERVER_SPEC.pattern)}\$/"
        self.assertRegex(config[start:end], project)
        self.assertNotIn("server-", config[end:])
        found: dict[str, set[str]] = {}
        for source in sources:
            text = source.read_text(encoding="utf-8")
            for climb in re.finditer(r"(?:\.\./)+[\w.][\w./-]*", text):
                target = (source.parent / climb[0]).resolve()
                if target.is_relative_to(web) or not target.is_relative_to(ROOT):
                    continue
                path = target.relative_to(ROOT).as_posix()
                in_store = source.name == "playwright.config.ts" and start < climb.start() < end
                found.setdefault(path, set()).add("with a store" if in_store else source.name)
        self.assertEqual({"with a store"}, found.get("valkama.py"), "the configuration starts it")
        self.assertIn(record_chain.BROWSER_READS[0], found, "a production spec renders it")
        for path, named_by in found.items():
            with self.subTest(path=path, sources=sorted(named_by)):
                read = record_chain.reads(record_chain.BROWSER, path, names)
                self.assertTrue(read or not record_chain.placed(path))
                # What only the server reads is named by nothing but what runs on it.
                if record_chain.serves(path):
                    others = {name for name in named_by if name != "with a store"}
                    self.assertTrue(all(map(record_chain.is_server_spec, others)), others)

    def test_every_file_a_desktop_source_climbs_out_of_desktop_to_is_one_the_desktop_rule_reads(
        self,
    ) -> None:
        # A module or test there reads outside its package as `path.join(__dirname, '..', ...)`,
        # and the package's build names a file outside it as a `../` path; other `../` text in
        # a test is a request it makes up, not a read.
        desktop = ROOT / "desktop"
        joined = re.compile(r"path\.join\(\s*__dirname,\s*'\.\.'((?:,\s*'[^']+')+)\s*\)")
        tracked = record_chain._git(str(ROOT), "ls-files", "-z", "--", "desktop")
        names = record_chain.Names(str(ROOT))
        found: dict[str, set[str]] = {}
        for source in tracked:
            text = (ROOT / source).read_text(encoding="utf-8")
            climbs = [
                "/".join(["..", *re.findall(r"'([^']+)'", parts[1])])
                for parts in joined.finditer(text)
            ]
            if source == "desktop/package.json":
                climbs += re.findall(r"(?:\.\./)+[\w.][\w./-]*", text)
            for climb in climbs:
                path = (desktop / climb).resolve().relative_to(ROOT).as_posix()
                found.setdefault(path, set()).add(source)
        self.assertLessEqual(
            {
                "tests/fixtures/folder-samples.json",
                "tests/fixtures/scheme-command-samples.json",
                "windows/valkama.ico",
            },
            set(found),
            "two tests read their fixtures and the build and the source run name the icon",
        )
        for path, named_by in found.items():
            with self.subTest(path=path, sources=sorted(named_by)):
                self.assertTrue((ROOT / path).is_file(), "a climb names a tracked file")
                self.assertTrue(record_chain.reads(record_chain.DESKTOP, path, names))
        # The controls: the rule reads its own package whole, and not a fixture beside those.
        self.assertTrue(record_chain.reads(record_chain.DESKTOP, "desktop/build/x.nsh", names))
        self.assertFalse(
            record_chain.reads(record_chain.DESKTOP, "tests/fixtures/other.json", names)
        )

    def test_every_import_of_a_file_of_web_tests_is_a_name_the_spec_reach_follows(self) -> None:
        # An independent reading of an import: a statement's relative specifier, or a dynamic
        # import's, and the module it resolves to. Text that only quotes an import is no import.
        relative = r"""['"](\.{1,2}/[^'"]+)['"]"""
        statement = re.compile(
            rf"^[ \t]*(?:(?:(?:import|export)\b[^'\"\n]*?|\}})[ \t]*\bfrom|import)[ \t]*{relative}",
            re.MULTILINE,
        )
        dynamic = re.compile(rf"\bimport\(\s*{relative}\s*\)")
        tracked = set(record_chain._git(str(ROOT), "ls-files", "-z", "--", "web"))
        reach = record_chain.SpecReach(str(ROOT))
        edges = 0
        for source in sorted(tracked):
            if not source.startswith(record_chain.WEB_TESTS) or not source.endswith(
                (".ts", ".mts")
            ):
                continue
            text = (ROOT / source).read_text(encoding="utf-8")
            for named in statement.findall(text) + dynamic.findall(text):
                base = posixpath.normpath(posixpath.join(posixpath.dirname(source), named))
                target = next(
                    (f for f in (base, f"{base}.ts", f"{base}.mts") if f in tracked), None
                )
                with self.subTest(source=source, specifier=named):
                    self.assertIsNotNone(target, f"{source} imports {named}, no tracked file")
                if target is None or not target.startswith(record_chain.WEB_TESTS):
                    continue
                edges += 1
                with self.subTest(source=source, target=target):
                    self.assertIn(source, reach.namers(target))
        self.assertGreater(edges, 1000, "the suite's sources import one another by relative paths")

    def test_what_the_configuration_the_runner_and_the_harness_load_reaches_every_spec(
        self,
    ) -> None:
        reach = record_chain.SpecReach(str(ROOT))
        # What `web/playwright.config.ts`, `allowedRun.ts` and `harness.html` import or name.
        loaded = [
            "browserRun.ts",
            "clipboardSpecs.ts",
            "serverStore.ts",
            "timedChecks.ts",
            "keptShots.setup.ts",
            "servedApp.setup.ts",
            "lockHolderReporter.ts",
            "vite.config.ts",
            "runSummary.ts",
            "allowedRun.ts",
            "harness.ts",
            "harness.css",
            "../heavyLock.ts",
        ]
        for name in loaded:
            path = posixpath.normpath(record_chain.SUITE + name)
            with self.subTest(path=path):
                self.assertIsInstance(reach.reach(path), str)
        # The controls: a spec is an input of itself alone, and a page helper of the specs
        # that import it.
        spec = "production-card-notes.spec.ts"
        self.assertEqual({spec: "changed"}, reach.reach(record_chain.SUITE + spec))
        helper = reach.reach(record_chain.SUITE + "cardNotesPage.ts")
        if not isinstance(helper, dict):
            self.fail(f"cardNotesPage.ts reaches every spec through {helper}")
        self.assertIn(spec, helper)
        self.assertLess(len(helper), 10)

    def test_every_tracked_path_is_placed_or_listed_as_an_input_of_every_step(self) -> None:
        def declared(path: str) -> bool:
            top, nested, _ = path.partition("/")
            return record_chain.placed(path) or top + ("/" if nested else "") in (
                record_chain.EVERY_STEP
            )

        tracked = record_chain._git(str(ROOT), "ls-files", "-z")
        self.assertGreater(len(tracked), 100)
        self.assertEqual([], [path for path in tracked if not declared(path)])
        tops = {path.split("/", 1)[0] + ("/" if "/" in path else "") for path in tracked}
        for name in record_chain.EVERY_STEP:
            with self.subTest(name=name):
                self.assertIn(name, tops, "an entry no tracked path has is stale")
                self.assertFalse(record_chain.placed(name.rstrip("/") + "/x"))
        # The controls: a new top-level directory or file is neither.
        self.assertFalse(declared("newtop/file.txt"))
        self.assertFalse(declared("NEWFILE"))

    def test_every_file_the_served_server_reads_beside_it_is_one_the_browser_rule_reads(
        self,
    ) -> None:
        from server.ops import toast, tray

        names = record_chain.Names(str(ROOT))
        found = [*tray.assets(str(ROOT)), *toast.assets(str(ROOT))]
        self.assertEqual(4, len(found))
        for full in found:
            path = Path(full).relative_to(ROOT).as_posix()
            with self.subTest(path=path):
                self.assertTrue(record_chain.placed(path))
                self.assertTrue(record_chain.reads(record_chain.BROWSER, path, names))
                self.assertTrue(record_chain.serves(path), "only the real server reads it")


class PlaceTests(unittest.TestCase):
    """What each command a record keeps reads, by its words."""

    def placed(self, argv: list[str], cwd: str = "C:/tree") -> record_chain.Placement:
        entry: Mapping[str, object] = {"argv": argv, "cwd": cwd, "log": "x.log"}
        return record_chain.place(entry, "C:/tree", Path("C:/none"))

    def test_each_kind_of_command_is_placed(self) -> None:
        python = "C:/Python315/python.exe"
        cases = {
            record_chain.NEWEST: [
                ["C:/tools/typos.EXE"],
                [python, "tests/commit_subjects.py"],
                ["pwsh", "-NoProfile", "-File", "./.github/relkit.ps1", "audit", "--history"],
                [python, "-c", "pass"],
                [python, "-m", "unittest", "-k", "fast", "tests.test_x"],
                [python, "tests/affected.py", "--list"],
                [python, "windows/release.py", "check"],
                ["C:/node/npm.CMD", "test"],
            ],
            record_chain.PYTHON: [[python, "-m", "ruff", "check", "."], ["C:/x/lint-imports.exe"]],
            record_chain.SEMGREP: [["C:/env/semgrep.exe", "scan"]],
            record_chain.COVERAGE: [
                [python, "-m", "coverage", "report"],
                [python, "windows/release.py", "coverage-margin"],
            ],
        }
        for kind, commands in cases.items():
            for argv in commands:
                with self.subTest(argv=argv):
                    self.assertEqual(kind, self.placed(argv).kind)
        self.assertEqual(
            record_chain.WEB, self.placed(["C:/node/npm.CMD", "test"], "C:/tree/web").kind
        )
        browser = ["C:/node/npm.CMD", "run", "test:browser:allowed", "--", SPECS]
        self.assertEqual(record_chain.BROWSER, self.placed(browser, "C:/tree/web").kind)
        for argv in (["C:/node/npm.CMD", "test"], ["C:/node/node.exe", "--test", "x.test.js"]):
            with self.subTest(argv=argv):
                self.assertEqual(record_chain.DESKTOP, self.placed(argv, "C:/tree/desktop").kind)
        # The control: below `desktop/` is not the package's directory.
        self.assertEqual(
            record_chain.NEWEST,
            self.placed(["C:/node/npm.CMD", "test"], "C:/tree/desktop/build").kind,
        )

    def test_a_ruff_or_vulture_step_is_placed_with_the_paths_it_names(self) -> None:
        python = "C:/Python315/python.exe"
        named = ("windows/release.py", "tests/test_release.py")
        cases: dict[tuple[tuple[str, ...], str], tuple[str, ...] | None] = {
            (("-m", "ruff", "check", "."), "C:/tree"): None,
            (("-m", "ruff", "format", "--check", "."), "C:/tree"): None,
            (("-m", "ruff", "check"), "C:/tree"): None,
            (("-m", "ruff", "check", *named), "C:/tree"): named,
            (("-m", "ruff", "check", "--output-format", "concise", "x.py"), "C:/tree"): None,
            (("-m", "ruff", "check", "../tests/x.py"), "C:/tree/web"): ("tests/x.py",),
            (("-m", "ruff", "check", "../outside.py"), "C:/tree"): None,
            (("-m", "vulture", "server", "tests", "--min-confidence", "60"), "C:/tree"): (
                "server",
                "tests",
            ),
            (("-m", "vulture", "server", "--exclude", "x"), "C:/tree"): None,
        }
        for (words, cwd), scope in cases.items():
            with self.subTest(words=words, cwd=cwd):
                found = self.placed([python, *words], cwd)
                self.assertEqual(record_chain.PYTHON, found.kind)
                self.assertEqual(scope, found.scope)

    def test_a_scoped_python_step_reads_its_files_their_directories_and_configuration(
        self,
    ) -> None:
        names = record_chain.Names("C:/none")
        scope = ("tests/test_release.py", "server")
        cases = {
            "tests/test_release.py": True,
            "tests/test_released.py": False,
            "server/app.py": True,
            "server/sub/app.py": True,
            "server_old/app.py": False,
            "server/notes.md": False,
            "pyproject.toml": True,
            "windows/release.py": False,
        }
        for path, expected in cases.items():
            with self.subTest(path=path):
                found = record_chain.reads(record_chain.PYTHON, path, names, scope)
                self.assertEqual(expected, found)
        self.assertTrue(record_chain.reads(record_chain.PYTHON, "windows/release.py", names))

    def test_the_identity_of_a_browser_run_is_its_specs_and_not_its_list_file(self) -> None:
        def identity(words: list[str], lists: Mapping[str, list[str] | None]) -> tuple[object, ...]:
            entry = {"argv": ["C:/node/npm.CMD", *words], "cwd": "C:/tree/web", "lists": lists}
            return record_chain.identity(entry, "C:/tree")

        run = ["run", "test:browser:allowed", "--"]
        one = identity([*run, "--specs=a.txt"], {"a.txt": ["x.spec.ts", "y.spec.ts"]})
        self.assertEqual(
            one, identity([*run, "--specs=b.txt"], {"b.txt": ["y.spec.ts", "x.spec.ts"]})
        )
        self.assertNotEqual(one, identity([*run, "--specs=a.txt"], {"a.txt": ["x.spec.ts"]}))
        self.assertNotEqual(
            one,
            identity(
                [*run, "--with-clipboard=z", "--specs=b.txt"], {"b.txt": ["x.spec.ts", "y.spec.ts"]}
            ),
        )
        # A list `run` could not read, and two lists, the runner reading the last, keep their paths.
        self.assertNotEqual(
            identity([*run, "--specs=a.txt"], {"a.txt": None}),
            identity([*run, "--specs=b.txt"], {"b.txt": None}),
        )
        both = {"a.txt": ["x.spec.ts"], "b.txt": ["y.spec.ts"]}
        self.assertNotEqual(
            identity([*run, "--specs=a.txt", "--specs=b.txt"], both),
            identity([*run, "--specs=b.txt", "--specs=a.txt"], both),
        )

    def test_a_unittest_run_is_placed_with_the_tests_it_ran(self) -> None:
        python = "C:/Python315/python.exe"
        cases: dict[tuple[str, ...], frozenset[str] | None] = {
            ("-m", "unittest", "-v", "tests.test_x", "tests/test_y.py"): frozenset(
                {"tests.test_x", "tests.test_y"}
            ),
            ("-m", "unittest", "discover", "-s", ".", "-p", "test_*.py"): None,
            ("tests/parallel.py", "--coverage", "--jobs", "4"): None,
            ("tests/parallel.py", "tests.test_x"): frozenset({"tests.test_x"}),
            ("-m", "coverage", "run", "-m", "unittest", "tests.test_x.Case"): frozenset(
                {"tests.test_x.Case"}
            ),
        }
        for words, units in cases.items():
            with self.subTest(words=words):
                found = self.placed([python, *words])
                self.assertEqual((record_chain.UNITS, units), (found.kind, found.units))

    def test_a_heavy_gate_run_is_placed_as_the_command_it_wraps(self) -> None:
        python = "C:/Python315/python.exe"
        spec = "ui-x.spec.ts"
        browser = ["npx", "playwright", "test", spec, "--workers=4"]
        wrapped = [
            python,
            "../tests/heavy_gate.py",
            "run",
            "--kind",
            "browser-targeted",
            "--want",
            "4",
            "--",
            *browser,
        ]
        self.assertEqual(record_chain.BROWSER, self.placed(wrapped, "C:/tree/web").kind)
        self.assertEqual(self.placed(browser, "C:/tree/web"), self.placed(wrapped, "C:/tree/web"))
        parallel = [python, "tests/parallel.py", "tests.test_x"]
        wrapped = [
            python,
            "tests/heavy_gate.py",
            "run",
            "--kind",
            "unittest-parallel",
            "--",
            *parallel,
        ]
        self.assertEqual(self.placed(parallel), self.placed(wrapped))
        self.assertEqual(frozenset({"tests.test_x"}), self.placed(wrapped).units)

    def test_the_interpreter_options_before_the_script_are_not_the_step(self) -> None:
        python = "C:/Python315/python.exe"
        spec = "ui-x.spec.ts"
        wrapped = [
            "-X",
            "utf8",
            "../tests/heavy_gate.py",
            "run",
            "--kind",
            "browser-targeted",
            "--want",
            "4",
            "--",
            "npx",
            "playwright",
            "test",
            spec,
            "--workers=4",
        ]
        # Each command with its interpreter options, and the kind and scope or units it is placed as.
        cases: list[tuple[list[str], str, str, object]] = [
            (["-X", "utf8", "-m", "ruff", "check", "."], "C:/tree", record_chain.PYTHON, None),
            (["-Xutf8", "-m", "mypy"], "C:/tree", record_chain.PYTHON, None),
            (
                ["-I", "-B", "-W", "ignore", "-m", "vulture", "server"],
                "C:/tree",
                record_chain.PYTHON,
                ("server",),
            ),
            (
                ["-X", "utf8", "tests/parallel.py", "tests.test_x"],
                "C:/tree",
                record_chain.UNITS,
                frozenset({"tests.test_x"}),
            ),
            (
                ["-X", "utf8", "-m", "unittest", "tests.test_x"],
                "C:/tree",
                record_chain.UNITS,
                frozenset({"tests.test_x"}),
            ),
            (["-X", "utf8", "-m", "coverage", "report"], "C:/tree", record_chain.COVERAGE, None),
            (wrapped, "C:/tree/web", record_chain.BROWSER, None),
            # The options alone, and a script that is not a run of a command, stay newest.
            (["-X", "utf8", "-c", "pass"], "C:/tree", record_chain.NEWEST, None),
            (["-X", "utf8"], "C:/tree", record_chain.NEWEST, None),
            (["-Xutf8"], "C:/tree", record_chain.NEWEST, None),
            (["-X", "utf8", "tests/heavy_gate.py", "status"], "C:/tree", record_chain.NEWEST, None),
        ]
        for words, cwd, kind, expected in cases:
            with self.subTest(words=words, cwd=cwd):
                found = self.placed([python, *words], cwd)
                self.assertEqual(kind, found.kind)
                if kind == record_chain.UNITS:
                    self.assertEqual(expected, found.units)
                elif kind == record_chain.PYTHON:
                    self.assertEqual(expected, found.scope)

    def test_interpreter_options_are_part_of_a_steps_identity(self) -> None:
        # The options change how the interpreter runs, so the same words with and without them
        # are two steps: a rerun where a record lacks them, never a result taken for another run.
        def identity(words: list[str]) -> tuple[object, ...]:
            entry = {"argv": ["C:/Python315/python.exe", *words], "cwd": "C:/tree", "log": "x.log"}
            return record_chain.identity(entry, "C:/tree")

        self.assertNotEqual(identity(["-X", "utf8", "-m", "mypy"]), identity(["-m", "mypy"]))

    def test_a_python_step_that_is_not_a_heavy_gate_run_of_a_command_is_still_newest(self) -> None:
        python = "C:/Python315/python.exe"
        for argv in (
            [python, "tools/whatever.py", "--flag"],
            [python, "tests/heavy_gate.py", "status"],
            [
                python,
                "tests/heavy_gate.py",
                "run",
                "--kind",
                "unittest-parallel",
                "tests/parallel.py",
            ],
        ):
            with self.subTest(argv=argv):
                self.assertEqual(record_chain.NEWEST, self.placed(argv).kind)


if __name__ == "__main__":
    unittest.main()
