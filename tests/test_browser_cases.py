"""What `run_record.py cases` says of two browser runs before one stands for the other."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from tests import browser_cases, run_record

BUNDLE = {"digest": "a" * 64, "files": {"index.html": "1", "assets/app.js": "2"}}


def case(title: str, outcome: str = "expected", **fields: object) -> dict[str, object]:
    status = {"expected": "passed", "unexpected": "failed", "skipped": "skipped"}[outcome]
    return {
        "project": "production",
        "file": "production-list.spec.ts",
        "title": title,
        "repeat": 0,
        "expected": "passed",
        "outcome": outcome,
        "statuses": [status],
        **fields,
    }


class BrowserCasesTests(unittest.TestCase):
    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)

    def record(
        self, name: str, *cases: dict[str, object], run: str = "one", **fields: object
    ) -> Path:
        logs = self.root / name / "logs"
        logs.mkdir(parents=True, exist_ok=True)
        content = {
            "format": 1,
            "status": "passed",
            "errors": 0,
            "bundle": BUNDLE,
            "cases": cases,
            **fields,
        }
        (logs / f"browser-cases-{run}.json").write_text(json.dumps(content), encoding="utf-8")
        return self.root / name

    def compare(self, old: Path, new: Path) -> tuple[int, list[str]]:
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            code = run_record.main(["cases", str(old), str(new)])
        return code, said.getvalue().splitlines()

    def test_two_equal_runs_differ_in_nothing(self) -> None:
        old = self.record("old", case("a"), case("b", "skipped", expected="skipped"))
        new = self.record("new", case("b", "skipped", expected="skipped"), case("a"))
        self.assertEqual(
            self.compare(old, new),
            (browser_cases.SAME, ["cases: old 2, new 2, no difference"]),
        )

    def test_a_replaced_test_shows_though_the_count_and_the_file_verdict_stay(self) -> None:
        old = self.record("old", case("a"), case("keeps its place"))
        new = self.record("new", case("a"), case("keeps its place, renamed"))
        code, said = self.compare(old, new)
        self.assertEqual(code, browser_cases.DIFFERENT)
        self.assertEqual(
            said[:-1],
            [
                "gone: [production] production-list.spec.ts: keeps its place — passed",
                "new: [production] production-list.spec.ts: keeps its place, renamed — passed",
            ],
        )

    def test_each_change_of_ending_is_named(self) -> None:
        old = self.record("old", case("fails"), case("marked"), case("unrun"))
        new = self.record(
            "new",
            case("fails", "unexpected"),
            case("marked", expected="failed", statuses=["failed"]),
            case("unrun", "skipped", statuses=[]),
            status="interrupted",
            errors=2,
        )
        code, said = self.compare(old, new)
        self.assertEqual(code, browser_cases.DIFFERENT)
        named = "changed: [production] production-list.spec.ts: "
        self.assertEqual(
            said[:-1],
            [
                "incomplete new: it ended as interrupted; 2 errors outside any test;"
                " 1 cases did not run",
                f"{named}fails — passed -> failed, expected passed",
                f"{named}marked — passed -> failed as expected",
                f"{named}unrun — passed -> not run",
            ],
        )

    def test_a_file_of_one_run_is_named_once_and_another_bundle_is_told(self) -> None:
        other = {"file": "ui-buttons.spec.ts", "project": "harness"}
        old = self.record("old", case("a"), case("x", **other), case("y", **other))
        bundle = {"digest": "b" * 64, "files": {"index.html": "9", "assets/new.js": "2"}}
        new = self.record("new", case("a"), bundle=bundle)
        _, said = self.compare(old, new)
        self.assertEqual(
            said[:-1],
            [
                "bundle: 3 files differ, aaaaaaaaaaaa -> bbbbbbbbbbbb",
                "gone file: ui-buttons.spec.ts",
            ],
        )

    def test_a_record_without_one_runs_cases_is_not_compared(self) -> None:
        new = self.record("new", case("a"))
        (self.root / "older" / "logs").mkdir(parents=True)
        code, said = self.compare(self.root / "older", new)
        self.assertEqual(code, browser_cases.UNREADABLE)
        self.assertIn("made before runs kept their cases", said[0])

        self.record("new", case("b"), run="two")
        code, said = self.compare(new, new)
        self.assertEqual(code, browser_cases.UNREADABLE)
        self.assertIn("holds 2 browser runs, name one", said[0])
        one = new / "logs" / "browser-cases-one.json"
        self.assertEqual(self.compare(one, one)[0], browser_cases.SAME)


if __name__ == "__main__":
    unittest.main()
