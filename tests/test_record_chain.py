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
import os
import posixpath
import re
import sys
import unittest
import venv
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from unittest import mock

import grimp

from tests import (
    affected,
    isolated,
    record_chain,
    run_record,
    test_run_record,
    unit_environment,
    worktree,
)
from windows import release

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
        reach = mock.patch.object(record_chain, "reach_for", side_effect=stand_in)
        reach.start()
        self.addCleanup(reach.stop)

    def prepare(self) -> None:
        super().prepare()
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
            started = run_record.now("microseconds")
            log = logs / f"{name}.log"
            log.write_bytes(said.encode("utf-8"))
            cwd = tree / where if where else tree
            entry = run_record.step(name, argv, cwd, log, code)
            if any(Path(word).name in {"unittest", "parallel.py", "affected.py"} for word in argv):
                entry["unit_mode"] = unit_environment.mode({})
            # The browser fixtures exercise legacy records as well as explicitly
            # timed attempts. Other steps model the runner's sequential attempts.
            if not any("test:browser" in word or "playwright" in word for word in argv):
                entry.update(started=started, finished=run_record.now("microseconds"))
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
        self.write(path, policy + 'commands = ["python tools/release.py prepare"]\n')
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

    def test_eslint_gate_settings_touch_only_steps_that_take_that_lease(self) -> None:
        path = ".heavy-gate.toml"
        policy = 'project = "test"\n[[kind]]\nname = "web-eslint"\n'
        self.write(path, policy + "linear = true\n")
        self.commit("build: declare the lint gate")
        typecheck: Step = ("npm-run-typecheck", ["npm", "run", "typecheck"], *LINT[2:])
        full = self.record("full", [BROWSER, LINT, typecheck])
        self.write(path, policy + "linear = false\n")
        self.commit("build: change the lint execution settings")

        updated = self.record("updated", [TYPOS])
        code, said = self.judged(updated, full)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step npm-run-lint may read .heavy-gate.toml", said)
        self.assertNotIn("step npm-run-typecheck may read", said)
        self.assertNotIn("step browser-specs may read", said)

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

    def prepare(self) -> None:
        super().prepare()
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

    def test_a_wider_run_does_not_hide_a_failure_with_unchanged_inputs(self) -> None:
        failed = self.record("failed", [self.files("narrow", self.first, code=1)])
        wide = self.record("wide", [self.files("wide", self.first, self.second)])
        self.assertEqual(run_record.FAILED, self.judged(wide, failed)[0])


class RepeatInOneRecordTests(ChainCase):
    def failed(self, step: Step) -> Step:
        name, argv, where, _code, _said = step
        return (name, argv, where, 1, "")

    def again(self, step: Step) -> Step:
        name, argv, where, code, said = step
        return (f"{name}-2", argv, where, code, said)

    def test_a_later_pass_of_the_same_step_answers_for_a_failure_and_names_it(self) -> None:
        for step in (LINT, UNIT):
            with self.subTest(step=step[0]):
                record = self.record(
                    f"again-{step[0]}", [TYPOS, SUBJECTS, self.failed(step), self.again(step)]
                )
                code, said = self.judged(record, required=["typos"])
                self.assertEqual(run_record.PASSED, code, said)
                self.assertIn(f"passed in a later run of the same step: {step[0]} exit=1", said)

    def test_no_other_run_answers_for_a_failure(self) -> None:
        for case, steps in {
            "an earlier pass": [LINT, self.failed(self.again(LINT))],
            "a second failure": [self.failed(LINT), self.failed(self.again(LINT))],
            "another step": [self.failed(LINT), TYPECHECK],
            "fewer tests": [
                self.failed(UNIT),
                ("one", [sys.executable, "-m", "unittest", "tests.test_docs"], "", 0, ""),
            ],
        }.items():
            with self.subTest(case=case):
                record = self.record(case.replace(" ", "-"), [TYPOS, SUBJECTS, *steps])
                code, said = self.judged(record)
                self.assertEqual(run_record.FAILED, code, said)
                self.assertIn("exit=1", said)


class NotStartedTests(ChainCase):
    def test_a_step_that_did_not_start_needs_a_pass_and_a_later_one_answers_for_it(self) -> None:
        # What `gates` leaves when a quick step failed: the long steps hold no exit code.
        def with_code(step: Step, code: int | None) -> Step:
            name, argv, where, _code, _said = step
            return (name, argv, where, code, "")  # type: ignore[return-value]

        long = (AUDIT, UNIT, REPORT, NPM_TEST)
        stopped = self.record(
            "stopped", [TYPOS, with_code(LINT, 1), *(with_code(step, None) for step in long)]
        )
        self.write("web/src/App.vue", "<template>fixed</template>\n")
        self.commit("fix(web): satisfy the linter")

        code, said = self.judged(self.record("whole", [TYPOS, LINT, *long]), stopped)
        self.assertEqual(run_record.PASSED, code, said)
        for number, missing in enumerate(long):
            with self.subTest(missing=missing[0]):
                rest = [step for step in long if step is not missing]
                newest = self.record(f"without-{number}", [TYPOS, LINT, *rest])
                self.assertNotEqual(run_record.PASSED, self.judged(newest, stopped)[0])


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


class PlacementTests(ChainCase):
    def test_another_program_with_the_same_arguments_cannot_repair_a_failure(self) -> None:
        imports: Step = ("lint-imports", ["C:/env/lint-imports.exe"], "", 0, "")
        for original, other in ((MYPY, imports), (imports, MYPY)):
            with self.subTest(program=original[0]):
                name, command, where, _, _ = original
                failure: Step = (name, command, where, 1, "")
                failed = self.record(f"{name}-failed", [failure])
                unrelated = self.record(f"{name}-other", [other])
                code, said = self.judged(unrelated, failed)
                self.assertEqual(run_record.FAILED, code, said)
                self.assertIn(f"failed: {name}", said)
                repeat = self.record(f"{name}-repeat", [original])
                code, said = self.judged(repeat, unrelated, failed)
                self.assertEqual(run_record.PASSED, code, said)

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
        self.change("server/app.py")
        self.assertNotEqual(run_record.PASSED, self.judged(self.retry(*both), original)[0])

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
        self.assertNotEqual(
            run_record.PASSED, self.judged(self.retry("tests.test_app", "tests.test_docs"), old)[0]
        )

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
            self.addCleanup(worktree.unlink_directory, link)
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
        point(earlier, private)
        refused(restored)
        point(earlier, shared)
        refused(restored)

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
                "web/tests/fixtures/custom-command-samples.json",
                "windows/valkama.ico",
            },
            set(found),
            "three tests read their fixtures and the build and the source run name the icon",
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

    def test_only_a_recorded_directory_places_a_relative_python(self) -> None:
        words = ["-m", "unittest", "tests.test_x"]
        explicit = self.placed([str(Path.cwd() / "python"), *words]).program
        searched = self.placed(["python", *words]).program
        for cwd in ("", "subdir"):
            with self.subTest(cwd=cwd):
                unknown = self.placed(["./python", *words], cwd).program
                self.assertNotEqual(explicit, unknown)
                self.assertNotEqual(searched, unknown)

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
