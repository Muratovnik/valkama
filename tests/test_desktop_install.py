"""What windows/install-desktop.ps1 owes: no hardcoded names, a fenced delete.

The script exists because renaming the product changes the NSIS appId, so each
new installer lands beside the previous copy instead of over it. That makes it
the one place that must know every name this product has ever shipped under --
and the one place where forgetting a rename means either leaving a stale copy
installed or, worse, aiming a recursive delete at the wrong directory.

So two things are held here. Every current name is read from
`desktop/package.json` rather than written down a second time, which is the same
ratchet `test_tray_contract.py` puts on the tray's install path. And the only
manual directory cleanup after NSIS is non-recursive and follows proof that
the directory is this product's own. NSIS itself may remove the entire tree.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

from tests.test_desktop_app_sources import stamp_archive

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "windows", "install-desktop.ps1")
DESKTOP_PACKAGE = os.path.join(ROOT, "desktop", "package.json")
DESKTOP_MAIN = os.path.join(ROOT, "desktop", "main.js")
RELEASE = os.path.join(ROOT, "desktop", "release")
#: The directories this module reads whole, as tests/affected.py takes them.
READS_DIRECTORIES = ("desktop/release",)
#: What stops a child PowerShell that hangs. No test here measures its speed, and a machine
#: busy with other runs takes tens of seconds to start one.
CHILD_SECONDS = 120


def script_source() -> str:
    with open(SCRIPT, encoding="utf-8") as handle:
        return handle.read()


def desktop_package() -> dict:
    with open(DESKTOP_PACKAGE, encoding="utf-8") as handle:
        return json.load(handle)


def nsis_source() -> str:
    include = desktop_package()["build"]["nsis"]["include"]
    return (Path(ROOT) / "desktop" / include).read_text(encoding="utf-8")


class DerivedNameTests(unittest.TestCase):
    """The current name is read, never repeated."""

    def test_the_current_product_and_directory_come_from_the_package(self) -> None:
        source = script_source()
        self.assertIn("$CurrentProduct = $package.build.productName", source)
        self.assertIn("$CurrentDirectory = $package.name", source)

    def test_the_current_name_is_not_written_down_a_second_time(self) -> None:
        package = desktop_package()
        product = package["build"]["productName"]
        directory = package["name"]
        # The former-name lists are the deliberate exception: they are history,
        # and history cannot be derived from the package that replaced it.
        body = re.sub(r"^\$Former\w+ = @\([^)]*\)$", "", script_source(), flags=re.MULTILINE)
        # Comments say the product's name for a reader; only code is checked.
        code = "\n".join(line for line in body.splitlines() if not line.lstrip().startswith("#"))
        for literal in (f'"{product} Setup', f'"{directory}"', f'"{product}.exe"'):
            self.assertNotIn(
                literal,
                code,
                f"{literal} is hardcoded; derive it from desktop/package.json instead",
            )


class FormerNameTests(unittest.TestCase):
    """Every name that ever shipped is a name this script can still clean up."""

    def test_every_installer_ever_built_names_a_product_the_script_knows(self) -> None:
        if not os.path.isdir(RELEASE):
            raise unittest.SkipTest("desktop/release is untracked and absent here")
        shipped = set()
        for name in os.listdir(RELEASE):
            found = re.fullmatch(r"(.+) Setup \d+\.\d+\.\d+\.exe", name)
            if found:
                shipped.add(found.group(1))
        if not shipped:
            raise unittest.SkipTest("no installer has been built in this checkout")
        source = script_source()
        [former] = re.findall(r"\$FormerProducts = @\(([^)]*)\)", source)
        known = set(re.findall(r'"([^"]+)"', former))
        known.add(desktop_package()["build"]["productName"])
        self.assertEqual(
            set(),
            shipped - known,
            "an installer exists for a name the script would not uninstall;"
            " add it to $FormerProducts",
        )


class FencedDeleteTests(unittest.TestCase):
    """Even a registered copy does not own all remaining files."""

    def test_manual_cleanup_never_deletes_recursively(self) -> None:
        self.assertNotRegex(script_source(), r"(?i)Remove-Item.*-Recurse")
        self.assertNotRegex(script_source(), r"(?i)Directory\]::Delete\(.*\$true")

    def test_the_guarded_function_proves_ownership_before_deleting(self) -> None:
        source = script_source()
        start = source.index("function Remove-Residue")
        body = source[start : source.index("\nfunction ", start + 1)]
        proof = body.index("Test-OwnDirectory")
        delete = body.index("[IO.Directory]::Delete($directory, $false)")
        self.assertLess(proof, delete, "Remove-Residue deletes before it checks whose it is")

    def test_ownership_requires_both_the_parent_and_the_folder_name(self) -> None:
        # A display name alone must never authorise a delete: the directory has
        # to sit directly under %LOCALAPPDATA%\Programs and carry one of this
        # product's own folder names.
        source = script_source()
        start = source.index("function Test-OwnDirectory")
        body = source[start : source.index("\nfunction ", start + 1)]
        self.assertIn("$ProgramsRoot", body)
        self.assertIn("$OwnDirectories", body)


class RuntimeAuthorityTests(unittest.TestCase):
    """Desktop installation creates no second source-location authority."""

    def test_installer_and_app_do_not_write_or_read_a_checkout_record(self) -> None:
        with open(DESKTOP_MAIN, encoding="utf-8") as handle:
            main = handle.read()
        for source in (script_source(), main):
            self.assertNotIn("desktop-install.json", source)
            self.assertNotIn("VALKAMA_SCRIPT", source)
            self.assertNotIn("VALKAMA_PYTHON", source)
        # The server is the launcher's: started, reused or replaced through
        # its shim, and a replacement only of the listener the person approved.
        self.assertIn("spawn(launcher.python, args", main)
        self.assertRegex(main, r"\[launcher\.shim,\s*'launcher',\s*'ensure-listener'")
        self.assertIn("'--expected-owner'", main)
        self.assertNotIn("path.resolve(__dirname, '..', 'valkama.py')", main)

    def test_the_installer_keeps_the_guid_existing_installs_were_registered_under(self) -> None:
        # Unpinned, electron-builder derives it as UUID v5 of the appId in its own
        # namespace (app-builder-lib NsisTarget), so a changed appId would install
        # a second copy beside the first instead of updating it.
        with open(DESKTOP_PACKAGE, encoding="utf-8") as handle:
            build = json.load(handle)["build"]
        namespace = uuid.UUID("50e065bc-3134-11e6-9bab-38c9862bdaf3")
        self.assertEqual(str(uuid.uuid5(namespace, "local.valkama")), build["nsis"]["guid"])


class NsisProcessTests(unittest.TestCase):
    """desktop/build/installer.nsh must leave every process alone in both binaries."""

    def test_setup_overrides_the_builders_process_kill_for_both_binaries(self) -> None:
        source = nsis_source()
        self.assertIn("!macro customCheckAppRunning", source)
        self.assertNotRegex(source, r"(?i)\b(Stop-Process|taskkill|KILL_PROCESS)\b")
        self.assertIn('WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "ValkamaNoKillSHA256"', source)
        setup = source.split("!ifndef BUILD_UNINSTALLER", 1)[1].split("!endif", 1)[0]
        self.assertIn('ReadRegStr $R2 HKCU "${INSTALL_REGISTRY_KEY}" "ValkamaNoKillSHA256"', setup)
        self.assertIn("${AndIf} $R0 == $R2", setup)
        self.assertEqual(source.count(r'"SHA2-256" "$INSTDIR\${UNINSTALL_FILENAME}"'), 2)

    def test_silent_setup_also_fails_without_a_prompt_when_the_uninstaller_refuses(self) -> None:
        source = nsis_source()
        for name in ("customCheckAppRunning", "customUnInstallCheck"):
            with self.subTest(hook=name):
                self.assertIn(f"!macro {name}\n", source)
                hook = source.split(f"!macro {name}\n", 1)[1].split("!macroend", 1)[0]
                self.assertIn("SetErrorLevel 2", hook)
                self.assertIn("Quit", hook)
                for message in re.findall(r"MessageBox .*", hook):
                    self.assertIn("/SD ", message)

    @unittest.skipUnless(shutil.which("pwsh"), "PowerShell is required")
    def test_only_old_uninstallers_need_a_wider_collision_check(self) -> None:
        source = nsis_source()
        # Run the embedded read-only PowerShell probe with a synthetic process list.
        [probe] = re.findall(r'-Command "(.*)"`', source.replace("\\\n", ""))
        app = Path("owner's profile") / "desktop" / "Example.exe"
        sibling = Path("owner's profile") / "desktop-old" / "other.exe"
        other = Path("other") / "Example.exe"
        for legacy, path, code in (
            (False, app, 1),
            (False, sibling, 0),
            (False, other, 0),
            (True, sibling, 1),
            (True, other, 1),
            (True, Path("other") / "unrelated.exe", 0),
            (False, None, 2),
        ):
            with self.subTest(legacy=legacy, path=path):
                mock = (
                    "function Get-CimInstance { [pscustomobject]@{"
                    "ExecutablePath=$env:PROBE_PATH; Name=[IO.Path]::GetFileName($env:PROBE_PATH) } }; "
                )
                if path is None:
                    mock = "function Get-CimInstance { throw 'unavailable' }; "
                command = mock + probe.replace("$R1", str(int(legacy))).replace("$$", "$")
                result = subprocess.run(
                    ["pwsh", "-NoProfile", "-NonInteractive", "-Command", command],
                    env={**os.environ, "PROBE_PATH": str(path), "VALKAMA_NSIS_EXE": str(app)},
                    capture_output=True,
                    timeout=CHILD_SECONDS,
                    check=False,
                )
                self.assertEqual(code, result.returncode, result.stderr)


class InstallationTests(unittest.TestCase):
    """Run the actual script with a disposable profile and doubles for Windows effects."""

    @classmethod
    def setUpClass(cls) -> None:
        if not shutil.which("pwsh"):
            raise unittest.SkipTest("PowerShell 7.4 is required")

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "profile"
        self.script = self.root / "windows" / "install-desktop.ps1"
        self.script.parent.mkdir(parents=True)
        shutil.copyfile(SCRIPT, self.script)
        desktop = self.root / "desktop"
        manifest = desktop_package()
        build = manifest["build"]
        build["files"] = ["main.js", "package.json"]
        self.product = build["productName"]
        self.guid = build["nsis"]["guid"]
        self.current = self.root / "Programs" / manifest["name"]
        self.old = self.root / "Programs" / "agent-hub-desktop"
        self.shortcut = (
            self.root / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Agent Hub.lnk"
        )
        self.setup = desktop / "release" / f"{self.product} Setup {manifest['version']}.exe"
        self.staged = self.setup.parent / "win-unpacked" / "resources" / "app.asar"
        self.archive = self.current / "resources" / "app.asar"
        self.executable = self.current / f"{self.product}.exe"
        packaging = [
            "package-lock.json",
            build["nsis"]["include"],
            build["afterPack"],
            build["win"]["icon"],
        ]
        self.inputs = [desktop / name for name in packaging]
        for path in [*self.inputs, self.staged, self.archive, self.shortcut]:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
        (desktop / "package.json").write_text(json.dumps(manifest), encoding="utf-8")
        (desktop / "main.js").write_bytes(b"new")
        self.staged.write_bytes(b"new archive")
        stamp_archive(self.staged, {"main.js": b"new"}, manifest)
        (self.staged.parents[1] / self.executable.name).write_bytes(b"fresh program")
        self.archive.write_bytes(b"old archive")
        stamp_archive(self.archive, {"main.js": b"old"}, manifest)
        self.old.mkdir()
        for directory, product in ((self.old, "Agent Hub"), (self.current, self.product)):
            (directory / f"{product}.exe").touch()
            (directory / f"Uninstall {product}.exe").touch()
        (desktop / "main.test.js").write_bytes(b"not packed")
        self.setup.write_bytes(b"installer")
        self.record = self.root / ".cache" / "desktop-build.json"
        self.record.parent.mkdir()

        def digest(path: Path) -> str:
            return hashlib.sha256(path.read_bytes()).hexdigest()

        self.record.write_text(
            json.dumps(
                {
                    "files": {name: digest(desktop / name) for name in build["files"]},
                    "packaging": {name: digest(desktop / name) for name in packaging},
                    "archive": digest(self.staged),
                    "program": digest(self.staged.parents[1] / self.executable.name),
                    "installer": digest(self.setup),
                }
            ),
            encoding="utf-8",
        )

    def newer(self, path: Path) -> None:
        after = self.setup.stat().st_mtime + 60
        os.utime(path, (after, after))

    def run_installer(
        self, scenario: str, *switches: str, error: str | None = None, answer: bytes = b"N\n"
    ) -> list[str]:
        effects = self.root / "effects.txt"
        effects.write_text("")
        env = {
            **os.environ,
            "LOCALAPPDATA": str(self.root),
            "APPDATA": str(self.root),
            "INSTALL_TEST_GUID": self.guid,
            "INSTALL_TEST_SCENARIO": scenario,
            "PYTHONPATH": ROOT,
            "PATH": os.pathsep.join((str(Path(sys.executable).parent), os.environ["PATH"])),
        }
        result = subprocess.run(
            [
                "pwsh",
                "-NoProfile",
                "-NoLogo",
                "-File",
                os.path.join(ROOT, "tests", "fixtures", "desktop_install.ps1"),
                str(self.script),
                scenario,
                *switches,
            ],
            env=env,
            input=answer,
            capture_output=True,
            timeout=CHILD_SECONDS,
            check=False,
        )
        log = (result.stdout + result.stderr).decode("utf-8", errors="replace")
        self.assertIn("Product: ", log, log)
        self.assertEqual(error is None, result.returncode == 0, log)
        if error is not None:
            self.assertIn(error, log, log)
            self.assertNotIn("Done.", log, log)
        elif "Preview" not in switches:
            self.assertIn("Done.", log, log)
        return effects.read_text(encoding="utf-8").splitlines()

    def test_registered_product_directory_and_actual_command_are_one_claim(self) -> None:
        for scenario in ("mismatch", "other-uninstaller", "other-quiet", "other-flags"):
            with self.subTest(scenario=scenario):
                self.assertEqual([], self.run_installer(scenario, error="Unverified"))
                self.assertTrue(self.shortcut.exists())
                self.assertTrue((self.old / "Agent Hub.exe").exists())

    def test_a_reparse_point_cannot_redirect_the_old_installation(self) -> None:
        moved = self.old.rename(self.root / "other")
        try:
            self.old.symlink_to(moved, target_is_directory=True)
        except OSError as error:
            self.skipTest(f"directory links unavailable: {error}")
        self.assertEqual([], self.run_installer("normal", error="Unverified uninstaller"))
        self.assertTrue((moved / "Agent Hub.exe").is_file())

    def test_a_reused_pid_is_not_stopped_or_followed_by_uninstall(self) -> None:
        self.assertEqual([], self.run_installer("replacement", error="Process 41 changed"))

    def test_an_old_uninstaller_cannot_select_an_unrelated_process(self) -> None:
        for scenario in ("sibling-process", "same-name"):
            with self.subTest(scenario=scenario):
                self.assertEqual([], self.run_installer(scenario, error="Process 42"))
                self.assertTrue((self.old / "Agent Hub.exe").exists())

    def test_a_conflict_on_the_last_copy_prevents_the_first_removal_and_fails_preview(self) -> None:
        extra = self.root / "Programs" / "agent-kanban-desktop"
        extra.mkdir()
        for name in ("Agent Kanban.exe", "Uninstall Agent Kanban.exe"):
            (extra / name).touch()
        for flags in (("Preview",), ()):
            with self.subTest(flags=flags):
                self.assertEqual(
                    [], self.run_installer("second-conflict", *flags, error="Process 42")
                )
                self.assertTrue(self.shortcut.is_file())
                self.assertTrue((self.old / "Agent Hub.exe").is_file())

    def test_the_old_uninstaller_is_rechecked_after_stopping(self) -> None:
        self.assertEqual(["stop 41"], self.run_installer("late-sibling", error="Process 42"))
        self.assertEqual(["stop 41"], self.run_installer("restart", error="started again"))

    def test_check_current_before_removing_a_previous_product(self) -> None:
        self.assertEqual([], self.run_installer("busy-current", error="Close"))
        self.assertEqual([], self.run_installer("old-current", error="Process 42"))
        self.assertEqual(["stop 41", "remove", "install"], self.run_installer("safe-current"))

    def test_an_app_by_the_clock_is_asked_to_end_and_comes_back_after_the_update(self) -> None:
        self.archive.write_bytes(b"const LEAVE = '--leave'")
        self.assertEqual(
            ["ask", "stop 41", "remove", "install", "icon"], self.run_installer("by-the-clock")
        )

    def test_a_preview_asks_nothing_and_does_not_refuse_the_app_it_would_ask(self) -> None:
        self.archive.write_bytes(b"const LEAVE = '--leave'")
        self.assertEqual([], self.run_installer("by-the-clock", "Preview"))

    def test_an_app_with_a_window_open_is_left_to_its_owner(self) -> None:
        self.archive.write_bytes(b"const LEAVE = '--leave'")
        self.assertEqual(["ask"], self.run_installer("window-open", error="Close"))

    def test_the_installer_asks_in_the_words_the_app_knows(self) -> None:
        main = Path(DESKTOP_MAIN).read_text(encoding="utf-8")
        for name, switch in (("LEAVE", "$LeaveSwitch"), ("ICON_ONLY", "$IconSwitch")):
            with self.subTest(switch=switch):
                [said] = re.findall(rf"^const {name} = '([^']+)'$", main, re.MULTILINE)
                self.assertIn(f'{switch} = "{said}"', script_source())

    def test_rolling_back_just_the_uninstaller_restores_the_wider_check(self) -> None:
        self.assertEqual([], self.run_installer("stale-marker", error="Process 42"))

    def test_a_checkout_name_with_brackets_is_a_literal_path(self) -> None:
        self.root = self.root.rename(self.root.with_name("profile [copy]"))
        self.script = self.root / "windows" / "install-desktop.ps1"
        self.assertEqual(["stop 41", "remove", "install"], self.run_installer("normal"))

    def test_a_renderer_that_exits_with_its_parent_does_not_skip_other_processes(self) -> None:
        self.assertEqual(
            ["stop 41", "stop 44", "remove", "install"], self.run_installer("renderer-gone")
        )

    def test_an_exit_during_the_identity_check_needs_no_stop(self) -> None:
        self.assertEqual(["remove", "install"], self.run_installer("exit-at-cim"))

    def test_an_absent_process_must_not_still_have_a_cim_entry(self) -> None:
        self.assertEqual(["stop 41"], self.run_installer("reoccupied", error="Process 43 changed"))

    def test_missing_or_unreadable_identity_does_not_prove_exit(self) -> None:
        for scenario, error in (
            ("access-denied", "Denied process lookup"),
            ("hidden", "Process 41 changed"),
            ("invalid-handle", "Process 41"),
        ):
            with self.subTest(scenario=scenario):
                self.assertEqual([], self.run_installer(scenario, error=error))

    def test_setup_cannot_overwrite_an_unregistered_directory(self) -> None:
        self.assertEqual([], self.run_installer("unregistered", error="Unverified destination"))
        self.assertTrue(self.shortcut.exists())

    def test_only_the_proved_process_and_its_own_shortcut_are_removed(self) -> None:
        self.newer(self.root / "desktop" / "main.test.js")
        for path in [*self.inputs, self.root / "desktop" / "main.js"]:
            self.newer(path)
        self.assertEqual(["stop 41", "remove", "install"], self.run_installer("normal"))
        self.assertFalse(self.shortcut.exists())
        self.assertEqual(self.staged.read_bytes(), self.archive.read_bytes())

    def test_links_that_open_another_program_fail_the_installation(self) -> None:
        # The tray and the server open what the valkama: registration names.
        effects = self.run_installer("other-link", error="valkama: links open")
        self.assertEqual(["stop 41", "remove", "install"], effects)

    def test_manual_cleanup_leaves_unknown_files_remaining_after_nsis(self) -> None:
        self.assertEqual(["stop 41", "remove", "install"], self.run_installer("residue"))
        self.assertEqual(b"mine", (self.old / "notes").read_bytes())

    def test_nsis_choices_must_match_the_proved_copy_before_any_process_is_stopped(self) -> None:
        for scenario in (
            "wrong-old-location",
            "wrong-new-location",
            "other-display-name",
            "wrong-name",
            "wrong-menu",
        ):
            with self.subTest(scenario=scenario):
                self.assertEqual([], self.run_installer(scenario, error="Unverified"))
                self.assertTrue(self.shortcut.exists())

    def test_a_fresh_install_checks_both_orphaned_preferences_and_the_user_programs_folder(
        self,
    ) -> None:
        shutil.rmtree(self.current)
        for scenario in ("orphan", "redirected"):
            with self.subTest(scenario=scenario):
                self.assertEqual([], self.run_installer(scenario, error="Unverified"))
                self.assertTrue((self.old / "Agent Hub.exe").exists())

    def test_the_default_known_folder_is_valid_when_no_location_is_recorded(self) -> None:
        self.assertEqual(["stop 41", "remove", "install"], self.run_installer("no-preference"))

    def test_a_foreign_start_menu_target_refuses_before_nsis_can_delete_it(self) -> None:
        current = self.shortcut.with_name(f"{self.product}.lnk")
        current.touch()
        for scenario in ("foreign-shortcut", "foreign-current-shortcut"):
            with self.subTest(scenario=scenario):
                self.assertEqual([], self.run_installer(scenario, error="Unverified shortcut"))
                self.assertTrue(self.shortcut.exists())
                self.assertTrue(current.exists())

    def test_declined_build_and_uninstall_cannot_fall_through_to_setup(self) -> None:
        for switches, error in (
            (("Confirm",), "Removal declined"),
            (("Confirm", "Build"), "Build declined"),
            (("Preview", "Build"), None),
        ):
            with self.subTest(switches=switches):
                self.assertEqual([], self.run_installer("normal", *switches, error=error))
                self.assertTrue(self.shortcut.exists())

    def test_setup_can_be_declined_independently(self) -> None:
        self.assertEqual([], self.run_installer("no-old", "Confirm", error="Setup declined"))

    def test_a_confirmation_left_without_an_answer_is_refused_with_the_reason(self) -> None:
        refused = "No answer to the confirmation"
        for answer in (b"", b"x\n"):
            for scenario, switches in (
                ("normal", ("Confirm",)),
                ("normal", ("Confirm", "Build")),
                ("no-old", ("Confirm",)),
            ):
                with self.subTest(answer=answer, scenario=scenario, switches=switches):
                    self.assertEqual(
                        [], self.run_installer(scenario, *switches, error=refused, answer=answer)
                    )
                    self.assertTrue(self.shortcut.exists())

    def test_failed_build_cannot_use_an_old_installer(self) -> None:
        self.assertEqual(
            ["build"], self.run_installer("old-build", "Build", error="did not produce")
        )

    def test_a_fresh_build_is_installed(self) -> None:
        self.assertEqual(
            ["build", "stop 41", "remove", "install"], self.run_installer("built", "Build")
        )
        self.assertEqual(b"fresh program", self.executable.read_bytes())

    def test_changed_bytes_with_original_timestamp_block_removal(self) -> None:
        for path in [
            *self.inputs,
            self.root / "desktop" / "main.js",
            self.setup,
            self.staged.parents[1] / self.executable.name,
        ]:
            with self.subTest(path=path):
                stat = path.stat()
                original = path.read_bytes()
                path.write_bytes(b"changed")
                os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))
                try:
                    self.assertEqual(
                        [], self.run_installer("normal", error="Desktop build mismatch")
                    )
                finally:
                    path.write_bytes(original)
                    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))

    def test_version_change_and_renamed_setup_do_not_make_a_new_build(self) -> None:
        package = self.root / "desktop" / "package.json"
        stat = package.stat()
        data = json.loads(package.read_bytes())
        data["version"] = "99.0.0"
        package.write_text(json.dumps(data), encoding="utf-8")
        os.utime(package, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        self.setup.rename(self.setup.with_name(f"{self.product} Setup 99.0.0.exe"))
        self.assertEqual([], self.run_installer("normal", error="Desktop build mismatch"))

    def test_an_installer_cannot_supply_its_own_record(self) -> None:
        self.setup.write_bytes(b"substitute")
        forged = json.loads(self.record.read_bytes())
        forged["installer"] = hashlib.sha256(self.setup.read_bytes()).hexdigest()
        self.setup.with_name(self.record.name).write_text(json.dumps(forged), encoding="utf-8")
        self.record.unlink()
        self.assertEqual([], self.run_installer("normal", error="Missing local build record"))

    def test_a_stale_staged_archive_blocks_removal(self) -> None:
        self.staged.write_bytes(self.archive.read_bytes())
        self.setup.touch()
        self.assertEqual([], self.run_installer("normal", error="Desktop archive does not match"))

    def test_uninstaller_failure_stops_before_shortcut_and_install(self) -> None:
        self.assertEqual(
            ["stop 41", "remove"], self.run_installer("uninstall-failed", error="exit code 7")
        )
        self.assertTrue(self.shortcut.exists())

    def test_a_previous_executable_cannot_be_left_behind(self) -> None:
        self.assertEqual(
            ["stop 41", "remove"],
            self.run_installer("old-remains", error="Previous application still present"),
        )

    def test_timeout_does_not_authorize_an_install(self) -> None:
        self.assertEqual(
            ["stop 41", "remove"], self.run_installer("timed-out", error="still running")
        )

    def test_setup_failure_cannot_pass_on_a_preexisting_executable(self) -> None:
        self.assertEqual(
            ["stop 41", "remove", "install"],
            self.run_installer("install-failed", error="exit code 11"),
        )

    def test_an_old_registration_fails_even_with_a_new_archive(self) -> None:
        self.assertEqual(
            ["stop 41", "remove", "install"],
            self.run_installer("old-registration", error="executable or registration"),
        )
        self.assertEqual(self.staged.read_bytes(), self.archive.read_bytes())

    def test_an_old_executable_fails_even_with_a_new_archive(self) -> None:
        self.assertEqual(
            ["stop 41", "remove", "install"],
            self.run_installer("old-exe", error="executable or registration"),
        )
        self.assertEqual(self.staged.read_bytes(), self.archive.read_bytes())

    def test_the_same_version_with_older_installed_bytes_still_fails(self) -> None:
        self.assertEqual(
            ["stop 41", "remove", "install"],
            self.run_installer("old-app", error="Desktop archive does not match"),
        )
        self.assertNotEqual(self.staged.read_bytes(), self.archive.read_bytes())


if __name__ == "__main__":
    unittest.main()
