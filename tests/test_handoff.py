"""Worker acceptance in the checkout that supplied the records."""

import contextlib
import io
import json
import sys
from pathlib import Path
from unittest import mock

from tests import affected, record_chain, run_record, unit_environment
from tests import chain_fixtures as chain


class HandoffTests(chain.ChainCase):
    def timed(self, name: str, step: chain.Step, start: int, end: int, saved: int) -> Path:
        def instant(second: int) -> str:
            return f"2026-12-10T12:00:{second:02d}+03:00"

        path = self.record(name, [step, chain.TYPOS])
        record = json.loads(path.read_text(encoding="utf-8"))
        record.update(started=instant(0), finished=instant(saved))
        record["steps"][0].update(started=instant(start), finished=instant(end))
        path.write_text(json.dumps(record), encoding="utf-8")
        return path

    def test_program_and_attempt_at_both_acceptance_points(self) -> None:
        base = self.change("server/app.py")
        other: chain.Step = ("imports", ["C:/env/lint-imports.exe"], "", 0, "")

        def expect(code: int, name: str, *paths: Path) -> None:
            for result, said in (self.judged(*paths), self.handoff(base, *paths)):
                self.assertEqual(code, result, said)
                if code == 1:
                    self.assertIn(f"failed: {name}", said)
                else:
                    line = next(row for row in said.splitlines() if "later" in row)
                    self.assertIn(f"{name} exit=0", line)

        for check, different in ((chain.MYPY, other), (other, chain.MYPY), (chain.UNIT, other)):
            name, args, folder, _, _ = check
            with self.subTest(program=name):
                duties = [chain.SUBJECTS, chain.UNIT, chain.MYPY]
                rest = self.record("rest", [step for step in duties if step != check])
                failed = self.timed("failed", (name, args, folder, 1, ""), 5, 9, 20)
                unrelated = self.timed("unrelated", different, 11, 12, 35)
                early = self.timed("early", check, 1, 3, 25)
                overlap = self.timed("overlap", check, 8, 11, 30)
                later = self.timed("later", check, 11, 14, 15)
                steps: tuple[Path, ...] = (failed, unrelated, early, overlap, rest)
                if check == chain.MYPY:
                    moved = (name, ["C:/another/mypy.exe"], folder, 0, "")
                    steps += (self.timed("another", moved, 11, 14, 28),)
                expect(1, name, *steps)
                expect(1, name, *reversed(steps))
                expect(0, name, *steps, later)

    def test_unit_retry_needs_the_original_root_mode_selection_and_operation(self) -> None:
        base = self.change("server/app.py")
        rest = self.record("rest", [chain.SUBJECTS, chain.MYPY, chain.TYPOS])
        python = sys.executable
        unit = ["-m", "unittest"]
        app = "tests.test_app"
        docs = "tests.test_docs"
        first = [*unit, app]
        selected = "tests.test_app\n1 test modules for 1 changed files\n"
        measured = ["tests/parallel.py", "--coverage"]

        def verify(expected: int, *records: Path) -> None:
            for code, said in (self.judged(rest, *records), self.handoff(base, rest, *records)):
                self.assertEqual(expected, code, said)
                if expected == 1:
                    self.assertIn("failed: original", said)

        def attempt(args: list[str], cwd: str = "", code: int = 0) -> chain.Step:
            return ("original" if code else "later", [python, *args], cwd, code, selected)

        failed = attempt(first, code=1)
        other = self.other / "tests"
        unrelated = [
            attempt(args, cwd)
            for args, cwd in (
                (first, "web"),
                (unit, "web"),
                ([*unit, "discover"], "web"),
                ([*unit, "discover", "-s", "web"], ""),
                ([*unit, "discover", "-t", "web"], ""),
                ([*unit, "discover", "-p", "test_docs.py"], ""),
                ([*unit, "-k", "docs"], ""),
                ([*unit, app + ".Case"], ""),
                ([str(other / "parallel.py")], ""),
                ([str(other / "affected.py"), "HEAD~1..HEAD"], ""),
                *[([flag, *first], "") for flag in ("-O", "-OO", "-I", "-Werror")],
            )
        ]
        # Any one false positive would remove the original failure.
        verify(1, self.record("single", [failed, *unrelated]))
        verify(0, self.record("single", [failed, attempt([*unit, "discover"])]))
        both = self.record("failed", [attempt([*unit, app, docs], code=1)])
        partial = self.record("partial", [attempt(first)])
        verify(1, both, partial)
        verify(0, both, partial, self.record("restored", [attempt([*unit, docs])]))
        broken = self.record("combine", [attempt(measured, code=1)])
        verify(1, broken, self.record("plain", [attempt(["tests/parallel.py"])]))
        verify(0, broken, self.record("combined", [attempt(measured)]))

    def test_an_optimized_pass_alone_cannot_cover_the_normal_suite(self) -> None:
        base = self.change("server/app.py")
        for flag in ("-O", "-OO"):
            step: chain.Step = ("optimized", [sys.executable, flag, "-m", "unittest"], "", 0, "")
            path = self.record("pass", [chain.SUBJECTS, chain.MYPY, chain.TYPOS, step])
            code, said = self.handoff(base, path)
            self.assertEqual(3, code, said)
            self.assertIn("tests.test_app", said)

    def test_only_a_known_matching_worker_mode_can_clear_a_failure(self) -> None:
        base = self.change("server/app.py")
        rest = self.record("rest", [chain.SUBJECTS, chain.MYPY, chain.TYPOS])
        python = str(self.root / "python.exe")

        def pair(args: list[str], env: dict[str, str] | None, expected: int) -> None:
            command = [python, *args]
            steps = [
                ("original", command, "", 1, ""),
                ("later", command, "", 0, ""),
            ]
            path = self.record("attempts", steps)
            record = json.loads(path.read_text(encoding="utf-8"))
            for entry, given in zip(record["steps"], ({}, env), strict=True):
                entry.pop("unit_mode", None)
                if given is not None:
                    with unit_environment.observe(command, self.repo, given) as observed:
                        pass
                    entry.update(observed)
            path.write_text(json.dumps(record), encoding="utf-8")
            for result, said in (self.judged(rest, path), self.handoff(base, rest, path)):
                self.assertEqual(expected, result, said)

        direct = ["-m", "unittest", "tests.test_app"]
        for env in ({"PYTHONOPTIMIZE": "1"}, {"PYTHONWARNINGS": "ignore"}):
            with self.subTest(env=env):
                pair(direct, env, 1)
                pair(["-E", *direct], env, 0)
                pair(["-E", "tests/parallel.py"], env, 1)
        pair(direct, {}, 0)
        pair(direct, None, 1)

    def test_an_exact_filtered_retry_still_needs_the_same_worker(self) -> None:
        base = self.change("server/app.py")
        rest = self.record("rest", [chain.SUBJECTS, chain.MYPY, chain.TYPOS, chain.UNIT])
        python = str(self.root / "python.exe")
        for args in (["-k", "test_value", "tests.test_docs"], ["discover", "-s", "tests"]):
            command = [python, "-m", "unittest", *args]
            for update, expected in (
                ({"unit_mode": unit_environment.mode({"PYTHONOPTIMIZE": "1"})}, 1),
                ({"unit_environment": None}, 1),
                ({"unit_mode": None}, 1),
                ({"cwd": str(self.repo / "web")}, 1),
                ({"argv": [str(self.other / "python.exe"), *command[1:]]}, 1),
                ({}, 0),
            ):
                with self.subTest(args=args, update=update):
                    path = self.record(
                        "attempts", [("bad", command, "", 1, ""), ("retry", command, "", 0, "")]
                    )
                    record = json.loads(path.read_bytes())
                    record["steps"][1].update(update)
                    path.write_text(json.dumps(record), encoding="utf-8")
                    for code, said in (self.judged(rest, path), self.handoff(base, rest, path)):
                        self.assertEqual(expected, code, said)

    def test_a_missing_attempt_time_needs_independent_bounds(self) -> None:
        start = "2026-12-10T12:00:01+03:00"
        end = "2026-12-10T12:00:02+03:00"
        entry: dict[str, object] = {}
        record = {"started": start, "finished": end, "steps": [entry]}
        link = record_chain.Link(Path("legacy"), record, newest=True)
        next_step = {
            "started": "2026-12-10T12:00:03+03:00",
            "finished": "2026-12-10T12:00:04+03:00",
        }
        self.assertTrue(record_chain._later(link, next_step, link, entry))
        within = {**next_step, "started": "2026-12-10T12:00:02.500000+03:00"}
        self.assertFalse(record_chain._later(link, within, link, entry))
        record["steps"] = [next_step, entry]
        self.assertFalse(record_chain._later(link, next_step, link, entry))
        for invalid in (
            {"started": start},
            {"started": end, "finished": start},
            {"started": "bad", "finished": end},
        ):
            self.assertFalse(record_chain._later(link, next_step, link, invalid))

    def test_a_check_started_inside_the_gates_wrapper_counts_as_the_check(self) -> None:
        base = self.change("server/app.py")
        rest = self.record("rest", [chain.TYPOS, chain.SUBJECTS])
        selected = "tests.test_app\n1 test modules for 1 changed files\n"
        quiet = ["C:/bin/heavy-gate.CMD", "quiet", "--"]

        def judged(python: str, code: int = 0) -> tuple[int, str]:
            affected_run = [*quiet, python, "tests/affected.py", base + "..HEAD"]
            steps: list[chain.Step] = [
                ("affected", affected_run, "", code, selected),
                ("mypy", [*quiet, *chain.MYPY[1]], "", 0, ""),
            ]
            return self.handoff(base, rest, self.record("wrapped", steps))

        code, said = judged(sys.executable)
        self.assertEqual(0, code, said)
        self.assertEqual(1, judged(sys.executable, code=1)[0])
        # A record made before `run` resolved the name inside: any python may have answered to it.
        code, said = judged("python")
        self.assertEqual(3, code, said)
        self.assertIn("missing tests.test_app; affected counts for no test module", said)

    def test_another_program_cannot_replace_a_touched_check(self) -> None:
        old = self.record("old", [chain.MYPY])
        base = self.change("server/app.py")
        imports: chain.Step = ("imports", ["C:/env/lint-imports.exe"], "", 0, "")
        other = self.record("other", [chain.SUBJECTS, chain.TYPOS, chain.UNIT, imports])
        for result, said in (self.judged(other, old), self.handoff(base, other, old)):
            self.assertEqual(3, result, said)
            self.assertIn("step mypy reads server/app.py", said)

    def handoff(self, base: str, *records: Path, specs_out: Path | None = None) -> tuple[int, str]:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = run_record.main(
                [
                    "check",
                    *map(str, records),
                    "--tree",
                    str(self.repo),
                    "--require",
                    "typos",
                    "--handoff",
                    base,
                    *([] if specs_out is None else ["--specs-out", str(specs_out)]),
                ]
            )
        return code, output.getvalue()

    def test_only_the_handoff_requires_the_cumulative_web_checks(self) -> None:
        base = self.change("web/src/App.vue")
        self.change("docs/rules.md")
        small = self.record("small", [chain.TYPOS])
        self.assertEqual(0, self.judged(small, required=["typos"])[0])
        code, said = self.handoff(base, small)
        self.assertEqual(3, code, said)
        for missing in (
            "npm run typecheck",
            "npm run lint:dead",
            "npm run check:ui-system",
            "npm run lint,",
            "vitest related src/App.vue",
            "tests.test_docs",
            "mypy",
            "tests/commit_subjects.py",
        ):
            self.assertIn(missing, said)
        partial = self.record(
            "partial",
            [
                chain.SUBJECTS,
                chain.MYPY,
                chain.LINT,
                chain.UI_SYSTEM,
                chain.LINT_DEAD,
                ("npm-run-typecheck", ["npm", "run", "typecheck"], "desktop", 0, ""),
                ("related", ["npx", "vitest", "related", "--run", "src/Other.vue"], "web", 0, ""),
                ("unit", [sys.executable, "-m", "unittest", "tests.test_docs.Case"], "", 0, ""),
            ],
        )
        code, said = self.handoff(base, small, partial)
        self.assertEqual(3, code, said)
        self.assertIn("npm run typecheck", said)
        self.assertIn("vitest related src/App.vue", said)
        self.assertIn("tests.test_docs", said)
        complete = self.record(
            "rest",
            [
                chain.TYPECHECK,
                chain.UNIT,
                (
                    "related",
                    ["npx", "vitest", "related", "--run", "--maxWorkers=2", "src/App.vue"],
                    "web",
                    0,
                    "",
                ),
            ],
        )
        code, said = self.handoff(base, small, partial, complete)
        self.assertEqual(0, code, said)

    def test_a_change_of_the_shared_styles_asks_for_every_spec(self) -> None:
        for name in ("production-copy", "server-one"):
            self.write(f"web/tests/browser/{name}.spec.ts", f"test('{name}')\n")
        self.write(
            record_chain.CLIPBOARD_SPECS, "export const all = [\n  'production-copy.spec.ts',\n]\n"
        )
        self.write("web/src/app/styles/tokens.css", ":root {}\n")
        self.commit("test(web): the styles and two specs of their own")

        def related(path: str) -> chain.Step:
            words = ["npx", "vitest", "related", "--run", path.removeprefix("web/")]
            return ("related", words, "web", 0, "")

        def rest(path: str) -> list[chain.Step]:
            web = [chain.LINT, chain.TYPECHECK, chain.UI_SYSTEM, chain.LINT_DEAD, related(path)]
            return [chain.TYPOS, chain.SUBJECTS, chain.MYPY, chain.UNIT, *web]

        base = self.change("web/src/app/styles/tokens.css")
        self.change("docs/rules.md")
        none = self.record("none", rest("web/src/app/styles/tokens.css"))
        code, said = self.handoff(base, none)
        self.assertEqual(3, code, said)
        self.assertIn("missing the whole browser suite, which web/src/app/styles/tokens.css", said)
        self.assertIn("no record passed 2 of its specs", said)
        self.specs(["production-one.spec.ts"])
        listed = self.repo / "tmp" / "missing.txt"
        one = self.record("one", [chain.BROWSER])
        code, said = self.handoff(base, none, one, specs_out=listed)
        self.assertEqual(3, code, said)
        self.assertEqual("production-two.spec.ts\n", listed.read_text(encoding="utf-8"))
        self.specs(["production-two.spec.ts"])
        fell = "2 spec files\nSpecs not passed (1): production-two.spec.ts\n"
        failed = self.record("failed", [(*chain.BROWSER[:3], 1, fell)])
        code, said = self.handoff(base, none, one, failed)
        self.assertNotEqual(0, code, "a part that failed stands for no pass of its specs")
        two = self.record("two", [chain.BROWSER])
        code, said = self.handoff(base, none, one, two)
        self.assertEqual(0, code, said)
        code, said = self.handoff(base, none, self.record("whole", [chain.WHOLE]))
        self.assertEqual(0, code, said)
        # A component reaches the specs that show it, which the worker picks.
        base = self.change("web/src/App.vue")
        self.change("docs/rules.md")
        code, said = self.handoff(base, self.record("component", rest("web/src/App.vue")))
        self.assertEqual(0, code, said)

    def test_the_web_scripts_alone_ask_for_the_tests_that_read_them(self) -> None:
        self.write("web/tests/scripts.test.ts", "import web from '../package.json'\n")
        self.commit("test(web): read the scripts")
        package = {**chain.PACKAGE, "dependencies": {"vue": "1"}}
        cases = {
            "scripts": ({**chain.PACKAGE, "scripts": {"test": "none"}}, True),
            "dependency": (package, False),
            "both": ({**package, "scripts": {"test": "none"}}, False),
            "no longer an object": ([], False),
        }
        base = self.head()
        for name, (changed, alone) in cases.items():
            with self.subTest(change=name):
                self.git("-C", str(self.repo), "reset", "-q", "--hard", base)
                self.write("web/package.json", json.dumps(changed))
                self.assertIs(alone, affected.only_scripts_changed(self.repo, "HEAD"))
                self.commit("build(web): change the package")
                self.assertIs(alone, affected.only_scripts_changed(self.repo, f"{base}..HEAD"))
                code, said = self.handoff(base, self.record("typos", [chain.TYPOS]))
                self.assertEqual(3, code, said)
                asked, spared = "tests/scripts.test.ts", "package.json"
                if not alone:
                    asked, spared = spared, asked
                self.assertIn(f"vitest related {asked}", said)
                self.assertNotIn(f"vitest related {spared}", said)
        self.assertFalse(affected.only_scripts_changed(self.repo, "HEAD"))

    def test_count_only_untouched_modules_and_their_replacements(self) -> None:
        base = self.change("server/app.py")
        earlier = self.record("first", [chain.MYPY, chain.UNIT])
        self.change("docs/rules.md")
        now = self.record("now", [chain.TYPOS, chain.SUBJECTS])
        self.assertEqual(3, self.handoff(base, now, earlier)[0])
        listed = self.record(
            "listed",
            [
                (
                    "affected",
                    [sys.executable, "tests/affected.py", "--list"],
                    "",
                    0,
                    "tests.test_docs\n1 test modules for 1 changed files\n",
                )
            ],
        )
        code, said = self.handoff(base, now, listed)
        self.assertEqual(3, code, said)
        self.assertIn("tests.test_docs", said)
        rerun = self.record(
            "rerun",
            [
                (
                    "affected",
                    [sys.executable, "tests/affected.py", "HEAD~1..HEAD"],
                    "",
                    0,
                    "tests.test_docs\n1 test modules for 1 changed files\n",
                )
            ],
        )
        code, said = self.handoff(base, now, rerun, earlier)
        self.assertEqual(0, code, said)
        self.assertIn("first", said)
        code, said = self.handoff(base, now, rerun)
        self.assertEqual(3, code, said)
        self.assertIn("tests.test_app", said)

    def test_document_exception_failure_and_bad_evidence_are_distinct(self) -> None:
        base = self.head()
        self.write(".agents/rules/example.md", "rules\n")
        self.commit("docs: example")
        good = self.record("good", [chain.TYPOS, chain.SUBJECTS])
        self.assertEqual(0, self.handoff(base, good)[0])
        self.assertEqual(3, self.handoff(self.head(), good)[0])
        fake = self.record("fake", [("typos", ["echo", "typos"], "", 0, ""), chain.SUBJECTS])
        self.assertEqual(3, self.handoff(base, fake)[0])
        failed = self.record("bad", [("typos", ["typos"], "", 2, ""), chain.SUBJECTS])
        code, said = self.handoff(base, failed)
        self.assertEqual(1, code, said)
        self.assertIn("failed: typos", said)
        failed.write_text("{", encoding="utf-8")
        self.assertEqual(3, self.handoff(base, failed)[0])

    def test_empty_selection_must_be_observed_when_slow_modules_wait(self) -> None:
        base = self.change("docs/rules.md")
        small = self.record("small", [chain.TYPOS, chain.SUBJECTS, chain.MYPY])
        selected = self.record(
            "selection",
            [
                (
                    "selected",
                    [sys.executable, "tests/affected.py", base + "..HEAD"],
                    "",
                    0,
                    "0 test modules for 1 changed files\n",
                )
            ],
        )
        self.assertEqual(3, self.handoff(base, small, selected)[0])
        with mock.patch.object(affected, "SLOW", {"tests.test_docs": "slow"}):
            self.assertEqual(3, self.handoff(base, small)[0])
            code, said = self.handoff(base, small, selected)
            self.assertEqual(0, code, said)
            (selected.parent / "logs" / "selected.log").unlink()
            self.assertEqual(3, self.handoff(base, small, selected)[0])
