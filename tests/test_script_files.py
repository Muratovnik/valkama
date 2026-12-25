"""Which files a registered script is held to, and what counts as a change of them.

The expectations: a script whose own file, or a neighbour it may load, was changed, removed or
moved stops; what the script looks at or keeps does not stop it, nor does its program's update.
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

    def program(self, folder: str, name: str = "tool") -> Path:
        path = self.base / folder / (f"{name}.exe" if sys.platform == "win32" else name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(folder.encode())
        path.chmod(0o755)
        return path

    def test_a_program_outlives_its_own_update(self) -> None:
        program = self.program("bin", "python3")
        with mock.patch.dict(os.environ, {"PATH": str(program.parent)}):
            by_name = script_files.fix(["python3", "check/check.py"], str(self.base))
        by_path = script_files.fix([str(program), "check/check.py"], str(self.base))
        self.assertEqual(("python3", str(program)), (by_name.argv[0], by_path.argv[0]))
        program.write_bytes(b"the next version")
        for fixed in (by_name, by_path):
            self.assertEqual([], self.changed(fixed))
        moved = self.program("elsewhere", "python3")
        found = script_files.started(by_name.argv, str(moved.parent))
        self.assertEqual(os.path.normcase(moved), os.path.normcase(found[0]))

    def test_the_folder_of_one_version_is_never_kept(self) -> None:
        """A program of Microsoft Store puts its versioned folder first on PATH."""

        versioned = self.program("WindowsApps/Maker.Tool_7.7.1.0_x64__8wekyb3d8bbwe")
        alias = self.program("Microsoft/WindowsApps")
        with mock.patch.dict(os.environ, {"PATH": str(versioned.parent)}):
            for name in ("tool", str(versioned)):
                with self.subTest(name=name):
                    fixed = script_files.fix(
                        [name, "check/check.py"], str(self.base), str(alias.parent)
                    )
                    self.assertEqual("tool", os.path.splitext(fixed.argv[0])[0])
                    versioned.unlink()
                    found = script_files.started(fixed.argv, str(alias.parent))
                    self.assertEqual(os.path.normcase(alias), os.path.normcase(found[0]))
                    versioned.write_bytes(b"")
                    versioned.chmod(0o755)
            with self.assertRaisesRegex(script_files.UnfitError, "app execution alias"):
                script_files.fix(["tool", "check/check.py"], str(self.base), str(self.home))

    def test_the_shell_s_own_program_is_kept_by_its_path(self) -> None:
        ours, account = self.program("env"), self.program("account")
        with mock.patch.dict(os.environ, {"PATH": str(ours.parent)}):
            fixed = script_files.fix(["tool"], str(self.base), str(account.parent))
        self.assertEqual(os.path.normcase(ours), os.path.normcase(fixed.argv[0]))

    def test_the_script_is_told_from_the_data_it_is_given(self) -> None:
        log, source, bare = (self.base / name for name in ("build.log", "app.py", "bare"))
        for path in (log, source, bare):
            path.write_text("a", encoding="utf-8")
        script = str(self.script)
        shell = self.home / "run.sh"
        shell.write_text("exit 10", encoding="utf-8")
        cases: list[tuple[str, list[str], str | None]] = [
            ("python", [script, str(log), str(source)], script),
            ("python", ["-u", str(bare), str(log)], str(bare)),
            ("python", [script, "-c", str(source)], script),
            ("python", ["-c", "print(1)", str(source)], None),
            ("node", [f"--env-file={log}", script], script),
            ("bash", ["-lc", str(shell)], str(shell)),
            ("bash", ["-c", f"grep done {log}", str(log)], None),
            ("runner", ["run", script], script),
            ("git", ["log", "--", str(source)], None),
            ("gh", ["pr", "checks", "7"], None),
        ]
        for name, given, expected in cases:
            with self.subTest(name=name, given=given):
                fixed = script_files.fix([str(self.program("any", name)), *given], str(self.base))
                named = fixed.named()
                if expected is None:
                    self.assertEqual([], named)
                else:
                    self.assertEqual(expected, named[0])
                self.assertNotIn(str(log), named)

    def test_a_script_started_by_its_own_path_is_fixed(self) -> None:
        name = "check.cmd" if sys.platform == "win32" else "check.sh"
        (self.home / name).write_text("exit 10", encoding="utf-8")
        (self.home / name).chmod(0o755)
        fixed = script_files.fix([f"check/{name}"], str(self.base))
        (self.home / name).write_text("exit 0", encoding="utf-8")
        self.assertEqual([name], self.changed(fixed))

    def test_what_the_script_looks_at_and_compiled_files_do_not_stop_it(self) -> None:
        looked = self.base / "project"
        looked.mkdir()
        fixed = self.fix("check/check.py", str(looked), "--new", str(self.base / "later.txt"))
        (looked / "a.txt").write_text("a", encoding="utf-8")
        (self.base / "later.txt").write_text("a", encoding="utf-8")
        for passed_over in ("__pycache__", ".git"):
            (self.home / passed_over).mkdir()
            (self.home / passed_over / "x.py").write_text("a", encoding="utf-8")
        self.assertEqual([], self.changed(fixed))

    def test_a_module_named_with_m_is_held_by_the_folder_it_runs_in(self) -> None:
        fixed = self.fix("-m", "check", cwd=self.home)
        self.script.write_text("raise SystemExit(0)\n", encoding="utf-8")
        self.assertEqual(["check.py"], self.changed(fixed))

    def test_a_folder_of_too_much_is_refused_with_what_to_do(self) -> None:
        with (
            mock.patch.object(script_files, "MOST_FILES", 2),
            self.assertRaisesRegex(script_files.UnfitError, "folder of their own"),
        ):
            self.fix("-m", "check")
            (self.home / "one.py").write_text("", encoding="utf-8")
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
            started = script_files.started(fixed.argv)
        self.assertEqual(str(self.home / name).lower(), started[0].lower())
        with (
            mock.patch.dict(os.environ, {"PATH": ""}),
            self.assertRaisesRegex(script_files.UnfitError, "no program madeup"),
        ):
            script_files.fix(["madeup"], str(self.base))
