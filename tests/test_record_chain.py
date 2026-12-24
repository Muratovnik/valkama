"""What a chain of run records owes: each step counts from a record where nothing it reads changed since.

Every tree is a copy of a repository made once here, with its second worktree, as in
`tests/test_run_record.py`. Which test modules a change reaches is a stand-in, as
`tests/chain_fixtures.py` says.

What a chain owes for each kind of step has a module of its own beside this one, each a
process of its own under `tests/parallel.py`: `test_record_chain_specs.py` and
`test_record_chain_browser.py` for the browser suite, `test_record_chain_packages.py` for the
npm steps and `test_record_chain_units.py` for the Python tests and the release check.
`test_record_chain_checkout.py` holds the rules to the files of this checkout.
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import unittest
from collections.abc import Mapping, Sequence
from pathlib import Path
from unittest import mock

from tests import record_chain, run_record, test_run_record
from tests.chain_fixtures import (
    AUDIT,
    BROWSER,
    FULL,
    LINT,
    MYPY,
    NPM_TEST,
    REPORT,
    RUFF,
    SPECS,
    SUBJECTS,
    TYPECHECK,
    TYPOS,
    UNIT,
    VULTURE,
    ChainCase,
    Step,
)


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


class CommandFormTests(ChainCase):
    """One check under two commands is one check where the record proves it, and only there."""

    tools: Mapping[str, str | None] = {"python": "3.15.3", "mypy": "2.5.0"}

    def mypy(
        self,
        run: str,
        *argv: str,
        code: int = 0,
        home: str | None = None,
        tools: Mapping[str, str | None] | None = None,
    ) -> Path:
        path = self.record(run, [TYPOS, ("mypy", list(argv), "", code, "")])
        data = json.loads(path.read_text(encoding="utf-8"))
        data["tools"] = dict(self.tools if tools is None else tools)
        if home is not None:
            data["steps"][1]["environment_home"] = home
        path.write_text(json.dumps(data), encoding="utf-8")
        return path

    def test_a_tool_and_python_m_of_one_environment_answer_for_each_other(self) -> None:
        own = ["C:/work/.venv/Scripts/mypy.EXE"]
        module = ["C:/work/.venv/Scripts/python.exe", "-m", "mypy"]
        linked = ["C:/other/.venv/Scripts/python.exe", "-m", "mypy"]
        for code in (0, 1):
            earlier = self.mypy(f"own-{code}", *own, code=code, home="c:/work/.venv")
            unlinked = self.mypy(f"legacy-{code}", *own, code=code)
            if code == 0:
                self.write("server/app.py", "print('two')\n")
                self.commit("fix: say two")
                refused = run_record.REFUSED
            else:
                refused = run_record.FAILED
            with self.subTest(code=code):
                same = self.mypy("same", *module, home="c:/work/.venv")
                through_link = self.mypy("link", *linked, home="c:/work/.venv")
                for newer in (same, through_link):
                    result, said = self.judged(newer, earlier)
                    self.assertEqual(run_record.PASSED, result, said)
                # A record made before the environment was kept says it by its path alone.
                self.assertEqual(
                    run_record.PASSED, self.judged(self.mypy("old", *module), unlinked)[0]
                )
                # One path names one environment to a record that does not say where it led.
                kept = self.mypy("kept", *module, home="c:/shared/.venv")
                self.assertEqual(run_record.PASSED, self.judged(kept, unlinked)[0])
                for name, newer in {
                    "a link that led elsewhere": kept,
                    "another environment": self.mypy("a", *linked, home="c:/other/.venv"),
                    "a link not followed": self.mypy("b", *linked),
                    "another version": self.mypy(
                        "c", *module, home="c:/work/.venv", tools={**self.tools, "mypy": "2.6.0"}
                    ),
                    "an unknown version": self.mypy("d", *module, home="c:/work/.venv", tools={}),
                    "an option": self.mypy("e", module[0], "-O", *module[1:], home="c:/work/.venv"),
                    "other files": self.mypy("f", *module, "server", home="c:/work/.venv"),
                    "a program outside one": self.mypy("g", "C:/Python315/Scripts/mypy.exe"),
                }.items():
                    if name == "a program outside one" and code == 0:
                        continue  # The same words of the same program, which a pass may repeat.
                    with self.subTest(newer=name):
                        self.assertEqual(refused, self.judged(newer, earlier)[0])

    def test_ruff_over_more_paths_answers_for_the_same_command_over_fewer(self) -> None:
        tools = {"python": "3.15.3", "ruff": "0.16.0"}
        ruff = "C:/work/.venv/Scripts/ruff.exe"

        def checked(run: str, *words: str, code: int = 0, program: str = ruff) -> Path:
            return self.mypy(run, program, *words, code=code, tools=tools)

        narrow = ("check", "server/app.py", "tests/test_app.py")
        for code in (0, 1):
            earlier = checked(f"narrow-{code}", *narrow, code=code)
            if code == 0:
                self.write("server/app.py", "print('two')\n")
                self.commit("fix: say two")
            for name, words, expected in (
                ("more", (*narrow, "server/other.py"), True),
                ("fewer", narrow[:2], False),
                ("another command", ("format", *narrow[1:], "server/other.py"), False),
                ("another option", ("check", "--fix", *narrow[1:], "server/other.py"), False),
                # What the configuration keeps out of a whole run, a named path does not.
                ("the whole tree", ("check",), False),
            ):
                with self.subTest(code=code, newer=name):
                    result, said = self.judged(checked("newer", *words), earlier)
                    self.assertEqual(expected, result == run_record.PASSED, said)

    def test_an_owner_audit_carries_the_plain_one_and_not_the_other_way_round(self) -> None:
        owner: Step = (AUDIT[0], [*AUDIT[1], "--owner"], *AUDIT[2:])
        plain, strict = self.record("plain", [AUDIT]), self.record("strict", [owner])
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        code, said = self.judged(self.record("now", [owner]), plain)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertEqual(run_record.REFUSED, self.judged(self.record("now", [AUDIT]), strict)[0])
        failed: Step = (*owner[:3], 1, "")
        self.assertEqual(run_record.REFUSED, self.judged(self.record("now", [failed]), plain)[0])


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

        self.assertIn("step unit ran tests.test_docs, which names desktop/main.js", said)
        self.assertIn("step report reads tests.test_docs, which names desktop/main.js", said)
        self.assertNotIn("tests.test_app", said)
        self.assert_touches(
            said,
            ["audit", "unit", "report"],
            ["npm-run-lint", "browser-specs", "ruff", "mypy", "vulture", "semgrep"],
        )
        # The control: the module that reads the file and the report, run again, complete the
        # chain, and the module that does not read it alone leaves it refused.
        docs: Step = ("docs", [sys.executable, "-m", "unittest", "tests.test_docs"], "", 0, "")
        app: Step = ("app", [sys.executable, "-m", "unittest", "tests.test_app"], "", 0, "")
        wrong = self.record("wrong", [TYPOS, SUBJECTS, AUDIT, app, REPORT])
        self.assertEqual(run_record.REFUSED, self.judged(wrong, full)[0])
        again = self.record("again", [TYPOS, SUBJECTS, AUDIT, docs, REPORT])
        self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_a_file_only_a_whole_tree_reader_opens_leaves_the_report_as_it_was(self) -> None:
        whole = {"tests.test_app": "reads every file but Python"}
        reach = record_chain.Reach(lambda _paths: whole)
        with mock.patch.object(record_chain, "reach_for", return_value=reach):
            _, said = self.changed_after_full("desktop/main.js", "app.start()\n")
            self.assertIn("step report reads tests.test_app", said)
            with mock.patch.object(record_chain.affected, "WHOLE_TREE", whole):
                self.write("desktop/main.js", "app.stop()\n")
                self.commit("fix(desktop): stop the app")
                _, said = self.changed_after_full("desktop/main.js", "app.start(1)\n")
        self.assertIn("step unit ran tests.test_app", said)
        self.assertNotIn("step report reads", said)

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
        self.assertIn("step unit ran tests.test_docs, which names windows/release.py", said)
        self.assert_touches(
            said,
            ["audit", "unit", "report", "ruff", "mypy"],
            ["vulture", "npm-run-lint", "browser-specs", "semgrep"],
        )
        again = self.record("again", [TYPOS, SUBJECTS, AUDIT, UNIT, REPORT, RUFF, MYPY])
        self.assertEqual(run_record.PASSED, self.judged(again, full)[0])

    def test_the_tray_script_no_test_reads_touches_the_audit_alone(
        self,
    ) -> None:
        # The browser run of a full record runs no spec on the real server (`ServerSpecTests`).
        _, said = self.changed_after_full("windows/tray.ps1", "Write-Output tray\n")

        self.assert_touches(
            said,
            ["audit"],
            [
                "unit",
                "report",
                "ruff",
                "mypy",
                "vulture",
                "npm-run-lint",
                "browser-specs",
                "semgrep",
            ],
        )

    def test_a_workflow_no_test_reads_touches_the_audit_alone(self) -> None:
        full, said = self.changed_after_full(".github/workflows/ci.yml", "on: push\n")

        self.assertIn("step audit reads every file or commit", said)
        self.assert_touches(
            said,
            ["audit"],
            [
                "unit",
                "report",
                "ruff",
                "mypy",
                "vulture",
                "npm-run-lint",
                "browser-specs",
                "semgrep",
            ],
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

    def test_a_record_of_an_integration_made_anew_over_a_moved_main_is_judged_by_content(
        self,
    ) -> None:
        # `other` is the first integration of a branch; `main` moves, and the branch's change
        # goes onto it again, so that HEAD does not descend from what the run was made at.
        self.git("-C", str(self.other), "checkout", "-q", "-b", "first")
        (self.other / "server" / "app.py").write_text("print('branch')\n", encoding="utf-8")
        self.git("-C", str(self.other), "commit", "-qam", "fix: say branch")
        first = self.record("first", [TYPOS, SUBJECTS, AUDIT, UNIT, MYPY, LINT], tree=self.other)
        self.write("web/src/App.vue", "<template>main moved</template>\n")
        self.commit("fix(web): move main")
        self.git("cherry-pick", "first")
        small = self.record("small", [TYPOS, SUBJECTS, AUDIT])

        code, said = self.judged(small, first)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("step npm-run-lint reads web/src/App.vue", said)
        for name in ("unit", "mypy", "typos", "audit"):
            self.assertNotIn(f"step {name} ", said)
        code, said = self.judged(self.record("lint", [TYPOS, SUBJECTS, AUDIT, LINT]), first)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertRegex(said, r"first.*: unit exit=0, mypy exit=0")

        # The control: `main` touched the file the branch changed, and what came of the two
        # was run by neither.
        self.write("server/app.py", "print('branch and main')\n")
        self.commit("fix: say both")
        code, said = self.judged(self.record("both", [TYPOS, SUBJECTS, AUDIT, LINT]), first)
        self.assertEqual(run_record.REFUSED, code, said)
        self.assertIn("ran tests.test_app", said)
        self.assertIn("step mypy reads server/app.py", said)

    def test_a_run_that_saw_the_tree_change_keeps_the_steps_before_the_change(self) -> None:
        path = self.record("cut", [LINT, MYPY, TYPECHECK])
        record = json.loads(path.read_bytes())
        record["changed_by_run"] = ["it was made at another commit"]
        path.write_text(json.dumps(record), encoding="utf-8")
        self.write("docs/guides/use.md", "how to use it\n")
        self.commit("docs: say how to use it")
        small = self.record("small", [TYPOS, SUBJECTS])
        with self.subTest("a record that does not say by which step"):
            code, said = self.judged(small, path)
            self.assertEqual(run_record.REFUSED, code, said)
            self.assertIn("the run it records changed the tree itself", said)

        record["steps"][1][run_record.TREE_CHANGED] = record["changed_by_run"]
        record["steps"][2]["exit"] = None
        path.write_text(json.dumps(record), encoding="utf-8")
        code, said = self.judged(small, path)
        self.assertEqual(run_record.FAILED, code, said)
        self.assertIn("npm-run-lint exit=0", said)
        self.assertRegex(said, r"(?m)^failed: mypy, npm-run-typecheck$")

        again = self.record("again", [TYPOS, SUBJECTS, MYPY, TYPECHECK])
        code, said = self.judged(again, path)
        self.assertEqual(run_record.PASSED, code, said)
        self.assertIn("npm-run-lint exit=0", said)

    def test_a_record_at_a_commit_the_repository_does_not_hold_is_refused(self) -> None:
        small = self.record("small", [TYPOS, SUBJECTS])
        foreign = self.record("foreign", [LINT])
        record = json.loads(foreign.read_bytes())
        for head in ("f" * 40, "main", "--help"):
            with self.subTest(head):
                record["tree"]["head"] = head
                foreign.write_text(json.dumps(record), encoding="utf-8")
                code, said = self.judged(small, foreign)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("is not a commit this repository holds", said)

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
        for argv in (
            ["npx", "vitest", "related", "--run", "playwright.config.ts"],
            ["npx", "eslint", "playwright.config.ts", "tests/browser/test.ts"],
        ):
            with self.subTest(argv=argv):
                self.assertEqual(record_chain.WEB, self.placed(argv, "C:/tree/web").kind)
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
            ("tests/parallel.py", "--coverage", "--resume"): None,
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
        quiet = ["C:/bin/heavy-gate.CMD", "quiet", "--"]
        leased = ["heavy-gate", "run", "--kind=unittest-parallel", "--want", "4", "--wait", "--"]
        for wrapper in (quiet, leased, [*quiet, *leased], [*leased, *quiet]):
            with self.subTest(wrapper=wrapper):
                self.assertEqual(self.placed(parallel), self.placed([*wrapper, *parallel]))
                self.assertEqual(
                    self.placed(browser, "C:/tree/web"),
                    self.placed([*wrapper, *browser], "C:/tree/web"),
                )

    def test_a_form_of_the_gate_not_known_stays_a_reader_of_everything(self) -> None:
        parallel = ["C:/Python315/python.exe", "tests/parallel.py", "tests.test_x"]
        for wrapper in (
            ["heavy-gate", "quiet"],
            ["heavy-gate", "quiet", "--keep", "--"],
            ["heavy-gate", "--state", "C:/state", "quiet", "--"],
            ["heavy-gate", "run", "--kind", "x", "--except", "tests.test_x", "--"],
            ["heavy-gate", "run", "--kind", "--", "--"],
            ["heavy-gate", "run", "--wait", "--"],
            ["heavy-gate", "quiet", "--", "heavy-gate", "mode", "--"],
            ["python", "tests/heavy_gate.py", "run", "--kind", "x", "--lock", "y", "--"],
            ["some-gate", "quiet", "--"],
        ):
            with self.subTest(wrapper=wrapper):
                command = [*wrapper, *parallel]
                self.assertEqual(record_chain.NEWEST, self.placed(command).kind)
                self.assertIsNotNone(
                    record_chain.unread({"argv": command, "cwd": "C:/tree"}, "C:/tree")
                )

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
