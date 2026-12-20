"""Worker acceptance in the checkout that supplied the records."""

import contextlib
import io
import sys
from pathlib import Path
from unittest import mock

from tests import affected, run_record
from tests import test_record_chain as chain


class HandoffTests(chain.ChainCase):
    def handoff(self, base: str, *records: Path) -> tuple[int, str]:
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
