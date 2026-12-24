"""The suite's guard against a read the selection of tests does not know, `tests/placed_reads.py`."""

from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

from tests import affected, placed_reads

ROOT = Path(__file__).resolve().parents[1]


def _file(stem: str, kind: str) -> Path:
    # Joined here, so that this module does not name the file it opens.
    return ROOT / "windows" / f"{stem}.{kind}"


def _cases() -> type[unittest.TestCase]:
    """The cases the guard is tried on, made here so that discovery does not run them."""

    class Cases(unittest.TestCase):
        def test_reads_a_file_it_does_not_name(self) -> None:
            _file("valkama", "ico").read_bytes()

        def test_reads_a_file_the_server_reads_on_import(self) -> None:
            for path in affected.READ_ON_IMPORT:
                (ROOT / path).read_bytes()

        def test_reads_a_python_file(self) -> None:
            _file("release", "py").read_bytes()

        def test_starts_the_program(self) -> None:
            # The event alone: what the guard hears when a process is started.
            sys.audit("subprocess.Popen", None, [sys.executable, "valkama.py"], str(ROOT), None)

        def test_starts_a_program_of_that_name_elsewhere(self) -> None:
            words = [sys.executable, str(ROOT.parent / "valkama.py")]
            sys.audit("subprocess.Popen", None, words, str(ROOT), None)

        def test_names_the_program_to_git(self) -> None:
            git = r"C:\Program Files\Git\cmd\git.exe"
            for words in (["git", "add", "valkama.py"], [git, "add", "valkama.py"]):
                for command in (words, subprocess.list2cmdline(words)):
                    sys.audit("subprocess.Popen", None, command, str(ROOT), None)

    return Cases


class GuardTests(unittest.TestCase):
    def run_case(self, name: str, *modules: str) -> str:
        """What the guard said of one case, run in a process of `modules` that read nothing yet."""

        result = unittest.TestResult()
        with (
            mock.patch.object(placed_reads, "_seen", set()),
            mock.patch.object(placed_reads, "loaded_tests", return_value=[__name__, *modules]),
        ):
            _cases()(name).run(result)
        self.assertEqual((1, []), (result.testsRun, result.errors))
        return "".join(text for _, text in result.failures)

    def test_a_read_of_an_undeclared_file_fails_the_test_and_says_what_to_declare(self) -> None:
        said = self.run_case("test_reads_a_file_it_does_not_name")

        self.assertIn(
            f"read windows/{_file('valkama', 'ico').name}: name the file or declare", said
        )
        self.assertIn("READS_DIRECTORIES", said)

    def test_a_read_that_reaches_every_reader_or_an_import_passes(self) -> None:
        self.assertEqual("", self.run_case("test_reads_a_file_the_server_reads_on_import"))
        self.assertEqual("", self.run_case("test_reads_a_python_file"))
        whole = next(iter(affected.WHOLE_TREE))
        self.assertEqual("", self.run_case("test_reads_a_file_it_does_not_name", whole))

    def test_a_start_of_the_program_must_be_listed(self) -> None:
        said = self.run_case("test_starts_the_program")

        self.assertIn("started valkama.py: add the module to STARTS_PROGRAM", said)
        listed = next(iter(affected.STARTS_PROGRAM))
        self.assertEqual("", self.run_case("test_starts_the_program", listed))
        self.assertEqual("", self.run_case("test_starts_a_program_of_that_name_elsewhere"))
        self.assertEqual("", self.run_case("test_names_the_program_to_git"))

    def test_a_name_or_a_declared_directory_declares_the_read(self) -> None:
        for text, known in (
            ('ICON = ROOT / "windows" / "made-up.png"\n', True),
            ('READS_DIRECTORIES = ("windows",)\n', True),
            ('READS_DIRECTORIES = ("desktop",)\n', False),
            ('ICON = "windows/made-up.png"\nNAMES_ONLY = ("windows",)\n', False),
        ):
            with (
                self.subTest(text=text),
                mock.patch.object(Path, "is_file", return_value=True),
                mock.patch.object(Path, "read_text", return_value=text),
            ):
                self.assertIs(known, placed_reads.reads("windows/made-up.png", ["tests.test_x"]))


if __name__ == "__main__":
    unittest.main()
