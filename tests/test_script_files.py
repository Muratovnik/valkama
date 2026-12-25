"""Which files a registered script is held to, and what counts as a change of them.

The expectations are the plan's: a script whose own file, or a neighbour it may load, was
changed, removed or moved stops; what the script only looks at does not stop it.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import script_files


class FixedTests(unittest.TestCase):
    def setUp(self) -> None:
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True)))
        self.home = self.base / "check"
        (self.home / "lib").mkdir(parents=True)
        self.script = self.home / "check.py"
        self.script.write_text("import helper\n", encoding="utf-8")
        self.helper = self.home / "lib" / "helper.py"
        self.helper.write_text("one = 1\n", encoding="utf-8")

    def fix(self, *arguments: str, cwd: Path | None = None) -> script_files.Fixed:
        return script_files.fix([sys.executable, *arguments], str(cwd or self.base))

    def changed(self, fixed: script_files.Fixed) -> list[str]:
        return [os.path.basename(one) for one in script_files.changed(fixed.files)]

    def test_a_changed_removed_moved_or_new_file_beside_the_script_is_named(self) -> None:
        fixed = self.fix("check/check.py")
        self.assertEqual([], self.changed(fixed))
        text = self.helper.read_bytes()
        self.helper.write_text("one = 2\n", encoding="utf-8")
        self.assertEqual(["helper.py"], self.changed(fixed))
        self.helper.write_bytes(text)
        self.assertEqual([], self.changed(fixed), "the content counts, not the time")
        (self.home / "json.py").write_text("", encoding="utf-8")
        self.assertEqual(["json.py"], self.changed(fixed), "it would stand in for a module")
        (self.home / "json.py").unlink()
        self.script.rename(self.home / "moved.py")
        self.assertEqual({"check.py", "moved.py"}, set(self.changed(fixed)))
        self.script.write_text("import helper\n", encoding="utf-8")
        self.home.rename(self.base / "elsewhere")
        self.assertIn("check.py", self.changed(fixed))

    def test_another_program_behind_the_same_name_is_a_change(self) -> None:
        program = self.base / "tool.exe"
        program.write_bytes(b"one")
        program.chmod(0o755)
        fixed = script_files.fix([str(program), "check/check.py"], str(self.base))
        program.write_bytes(b"two")
        self.assertEqual(["tool.exe"], self.changed(fixed))

    def test_what_the_script_looks_at_and_compiled_files_do_not_stop_it(self) -> None:
        looked = self.base / "project"
        looked.mkdir()
        fixed = self.fix("check/check.py", str(looked), "--new", str(self.base / "later.txt"))
        (looked / "a.txt").write_text("a", encoding="utf-8")
        (self.base / "later.txt").write_text("a", encoding="utf-8")
        for passed_over in ("__pycache__", ".git"):
            (self.home / passed_over).mkdir()
            (self.home / passed_over / "x").write_text("a", encoding="utf-8")
        self.assertEqual([], self.changed(fixed))

    def test_a_file_named_as_an_option_s_value_is_held_alone(self) -> None:
        data = self.base / "data"
        data.mkdir()
        (data / "list.json").write_text("[]", encoding="utf-8")
        fixed = self.fix("check/check.py", f"--list={data / 'list.json'}")
        (data / "other.json").write_text("[]", encoding="utf-8")
        self.assertEqual([], self.changed(fixed))
        (data / "list.json").write_text("[1]", encoding="utf-8")
        self.assertEqual(["list.json"], self.changed(fixed))

    def test_a_module_named_with_m_is_held_by_the_folder_it_runs_in(self) -> None:
        fixed = self.fix("-m", "check", cwd=self.home)
        self.script.write_text("raise SystemExit(0)\n", encoding="utf-8")
        self.assertEqual(["check.py"], self.changed(fixed))

    def test_a_folder_of_too_much_is_refused_with_what_to_do(self) -> None:
        with (
            mock.patch.object(script_files, "MOST_FILES", 3),
            self.assertRaisesRegex(script_files.UnfitError, "folder of their own"),
        ):
            self.fix("-m", "check")
            (self.home / "one.txt").write_text("", encoding="utf-8")
            self.fix("check/check.py")

    @unittest.skipUnless(sys.platform == "win32", "a junction is a Windows link")
    def test_a_linked_folder_is_held_by_where_it_leads_and_not_read(self) -> None:
        for name in ("first", "second"):
            (self.base / name).mkdir()
        link = self.home / "linked"

        def lead(name: str) -> None:
            subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(link), str(self.base / name)],
                capture_output=True,
                check=True,
            )

        lead("first")
        fixed = self.fix("check/check.py")
        (self.base / "first" / "file.txt").write_text("a", encoding="utf-8")
        self.assertEqual([], self.changed(fixed))
        link.rmdir()
        lead("second")
        self.assertEqual(["linked"], self.changed(fixed))

    def test_a_bare_name_is_looked_up_on_path_and_never_in_the_folder(self) -> None:
        name = "madeup.exe" if sys.platform == "win32" else "madeup"
        for folder in (self.base, self.home):
            (folder / name).write_bytes(b"x")
            (folder / name).chmod(0o755)
        with mock.patch.dict(os.environ, {"PATH": str(self.home)}):
            fixed = script_files.fix(["madeup"], str(self.base))
        self.assertEqual(str(self.home / name).lower(), fixed.argv[0].lower())
        with (
            mock.patch.dict(os.environ, {"PATH": ""}),
            self.assertRaisesRegex(script_files.UnfitError, "no program madeup"),
        ):
            script_files.fix(["madeup"], str(self.base))
