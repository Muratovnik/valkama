"""`tests/shards.py` and the runs of `tests/parallel.py` it divides and joins.

A module left out of every shard would leave a hosted run green with tests unrun, so
the oracle of both halves is the suite's own list of modules, never the division.
"""

from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

import coverage

from tests import parallel, shards

SUITE = ["tests.test_a", "tests.test_b", "tests.test_c"]


def receipt(index: int, count: int, *modules: str) -> shards.Receipt:
    return shards.Receipt(shards.Shard(index, count), dict.fromkeys(modules, 1.0))


class SplitTests(unittest.TestCase):
    def test_the_shards_together_are_the_whole_suite_and_share_no_module(self) -> None:
        suite = parallel.whole_suite()
        weights = shards.read_weights()
        for count in (1, 2, 4, 7):
            with self.subTest(count=count):
                parts = shards.split(suite, count, weights)
                self.assertEqual(count, len(parts))
                self.assertEqual(suite, sorted(module for part in parts for module in part))

    def test_each_run_of_a_shard_takes_its_own_part_of_the_suite(self) -> None:
        taken: list[str] = []
        for index in (1, 2, 3):
            with (
                mock.patch.dict(os.environ, {parallel.HELD_VARIABLE: "the lock"}),
                mock.patch.object(parallel, "suite_sqlite_refusal", return_value=None),
                mock.patch.object(parallel, "run", return_value=0) as ran,
            ):
                self.assertEqual(0, parallel.main(["--shard", f"{index}/3"]))
            self.assertEqual(shards.Shard(index, 3), ran.call_args.kwargs["shard"])
            taken += ran.call_args.args[0]
        self.assertEqual(parallel.whole_suite(), sorted(taken))

    def test_heavy_modules_are_spread_and_a_module_without_a_weight_still_runs(self) -> None:
        weights = {"heavy_one": 300.0, "heavy_two": 280.0}

        parts = shards.split(["heavy_one", "heavy_two", "new", "newer"], 2, weights)

        self.assertEqual([["heavy_one"], ["heavy_two", "new", "newer"]], parts)

    def test_a_shard_that_does_not_exist_is_refused(self) -> None:
        self.assertEqual(shards.Shard(4, 4), shards.parse("4/4"))
        for text in ("0/4", "5/4", "1/0", "2", "/4", "-1/4", "a/b"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                shards.parse(text)

    def test_a_shard_with_modules_of_the_caller_is_refused(self) -> None:
        with redirect_stderr(io.StringIO()) as said, self.assertRaises(SystemExit) as ended:
            parallel.main(["--shard", "1/2", "tests.test_a"])
        self.assertEqual(2, ended.exception.code)
        self.assertIn("takes no module", said.getvalue())


class ComplaintTests(unittest.TestCase):
    def test_the_whole_suite_run_once_is_accepted(self) -> None:
        done = [receipt(2, 2, "tests.test_b"), receipt(1, 2, "tests.test_a", "tests.test_c")]
        self.assertEqual([], shards.complaints(done, SUITE))

    def test_whatever_is_not_the_whole_suite_run_once_is_named(self) -> None:
        cases = {
            "tests.test_c ran in no shard": [
                receipt(1, 2, "tests.test_a"),
                receipt(2, 2, "tests.test_b"),
            ],
            "no receipt of shard 2 of 3": [
                receipt(1, 3, "tests.test_a", "tests.test_b"),
                receipt(3, 3, "tests.test_c"),
            ],
            "tests.test_a ran in more than one shard": [
                receipt(1, 2, *SUITE),
                receipt(2, 2, "tests.test_a"),
            ],
            "tests.test_gone ran and is not in the suite": [
                receipt(1, 1, *SUITE, "tests.test_gone")
            ],
            "the shards are of different divisions: into 2, 3": [
                receipt(1, 2, *SUITE),
                receipt(2, 3),
                receipt(3, 3),
            ],
        }
        for expected, receipts in cases.items():
            with self.subTest(expected):
                self.assertEqual([expected], shards.complaints(receipts, SUITE))
        self.assertEqual(["no shard left a receipt"], shards.complaints([], SUITE))


class JoinTests(unittest.TestCase):
    """The parts as the hosted run downloads them: a directory each, a receipt and its data."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(prefix="vk-join-")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.parts = self.root / "parts"
        config = f"[tool.coverage.run]\ndata_file = '{(self.root / 'joined').as_posix()}'\n"
        (self.root / "pyproject.toml").write_text(config, encoding="utf-8")
        self.measured = str(self.root / "measured.py")

    def part(self, index: int, count: int, line: int, *modules: str) -> Path:
        directory = self.parts / f"coverage-{index}"
        shards.write_receipt(directory / shards.RECEIPT, receipt(index, count, *modules))
        data = coverage.CoverageData(basename=str(directory / parallel.COVERAGE_DATA.name))
        data.add_lines({self.measured: [line]})
        data.write()
        data.close()
        return directory

    def join(self) -> tuple[int, str]:
        with redirect_stdout(io.StringIO()) as said:
            code = parallel.join(self.parts, SUITE, cwd=self.root)
        return code, said.getvalue()

    def test_the_parts_of_a_whole_suite_become_one_measurement(self) -> None:
        self.part(1, 2, 10, "tests.test_a", "tests.test_c")
        self.part(2, 2, 20, "tests.test_b")

        code, said = self.join()

        self.assertEqual(0, code, said)
        joined = coverage.CoverageData(basename=str(self.root / "joined"))
        self.addCleanup(joined.close)
        joined.read()
        self.assertEqual([10, 20], sorted(joined.lines(self.measured) or []))

    def test_a_module_no_part_ran_and_missing_data_are_refused_and_combine_nothing(self) -> None:
        self.part(1, 2, 10, "tests.test_a", "tests.test_c")
        second = self.part(2, 2, 20)
        code, said = self.join()
        self.assertEqual(1, code)
        self.assertIn("tests.test_b ran in no shard", said)

        self.part(2, 2, 20, "tests.test_b")
        (second / parallel.COVERAGE_DATA.name).unlink()
        code, said = self.join()
        self.assertEqual(1, code)
        self.assertIn("is missing beside its receipt", said)
        self.assertFalse((self.root / "joined").exists())

    def test_only_a_shard_that_passed_leaves_a_receipt_and_an_earlier_one_goes(self) -> None:
        package = self.root / "alpha_shard"
        package.mkdir()
        (package / "__init__.py").write_text("", encoding="utf-8")
        case = (
            "import unittest\nclass Case(unittest.TestCase):\n    def test_it(self):\n        {}\n"
        )
        (package / "test_passes.py").write_text(case.format("pass"), encoding="utf-8")
        (package / "test_fails.py").write_text(case.format("self.fail()"), encoding="utf-8")
        environment = {**os.environ, "PYTHONPATH": str(parallel.ROOT)}
        left = self.root / ".cache" / "coverage" / shards.RECEIPT

        def run(*names: str) -> int:
            return parallel.run(
                [f"alpha_shard.{name}" for name in names],
                2,
                cwd=self.root,
                environment=environment,
                durations=None,
                shard=shards.Shard(1, 1),
                say=lambda _line: None,
            )

        self.assertEqual(0, run("test_passes"))
        self.assertEqual(["alpha_shard.test_passes"], list(json.loads(left.read_text())["seconds"]))
        self.assertEqual(1, run("test_passes", "test_fails"))
        self.assertFalse(left.exists())

    def test_the_weights_are_the_heavy_modules_of_the_parts(self) -> None:
        path = self.root / "weights.json"
        seconds = {"tests.test_a": shards.HEAVY + 0.4, "tests.test_b": shards.HEAVY - 0.1}

        shards.reweigh([shards.Receipt(shards.Shard(1, 1), seconds)], path)

        self.assertEqual({"tests.test_a": shards.HEAVY}, shards.read_weights(path))


if __name__ == "__main__":
    unittest.main()
