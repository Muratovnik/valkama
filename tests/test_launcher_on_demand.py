"""The launcher's side of `serve --on-demand`: ownership, autostart and the release pin."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import ntpath
import os
import stat
import subprocess
import tempfile
import types
import unittest
from pathlib import Path
from typing import ClassVar
from unittest import mock

from server import atomic_files, cli, launcher
from tests import RunKeyDouble
from tests.test_launcher import commit, copy_checkout

PORT = 8673
_FOREIGN_COMMAND = r'"C:\Tools\other.exe" --start'


class OnDemandCase(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        if os.name != "nt":
            # Only the disposable interpreters live on the host filesystem.
            # Keep Windows comparisons and parsing for process inventory.
            paths = mock.Mock(wraps=ntpath)

            def temporary(path: str) -> bool:
                return path.startswith(str(self.root) + os.sep)

            def absolute(path: str) -> bool:
                return ntpath.isabs("T:" + path if temporary(path) else path)

            def join(folder: str, name: str) -> str:
                return (os.path if temporary(folder) else ntpath).join(folder, name)

            paths.isabs.side_effect = absolute
            paths.join.side_effect = join
            self.enterContext(mock.patch.object(launcher, "ntpath", paths))
        self.checkout = copy_checkout(self, self.root / "checkout")
        self.directory = self.root / "bin"
        self.releases = self.root / "releases"
        self.python = self.make_interpreter(self.root / "python")
        store = mock.patch.object(launcher, "AUTOSTART_STORE", RunKeyDouble())
        self.run_key = store.start()
        self.addCleanup(store.stop)
        self.owners: list[dict[str, object]] = []
        self.stopped: list[int] = []
        self.spawned: list[list[str]] = []

    @staticmethod
    def make_interpreter(folder: Path) -> Path:
        folder.mkdir(parents=True)
        (folder / "pythonw.exe").write_bytes(b"")
        interpreter = folder / "python.exe"
        interpreter.write_bytes(b"")
        return interpreter

    def effects(self) -> launcher.ListenerEffects:
        def stop(pid: int) -> None:
            self.stopped.append(pid)
            self.owners.clear()

        def spawn(arguments: list[str], _directory: Path) -> int:
            self.spawned.append(arguments)
            return 5555

        return launcher.ListenerEffects(
            process_reader=lambda _port: list(self.owners),
            process_guard=lambda pid: contextlib.nullcontext(pid),
            stopper=stop,
            spawner=spawn,
            release_checks=1,
        )

    def install(self, *, python: Path | None = None) -> dict[str, object]:
        return launcher.install(
            self.directory,
            platform_name="nt",
            python=python or self.python,
            checkout=self.checkout,
            releases=self.releases,
            effects=self.effects(),
        )

    def files(self) -> dict[Path, tuple[bytes, int]]:
        return {
            path: (path.read_bytes(), stat.S_IMODE(path.stat().st_mode))
            for name in (launcher.command_name("nt"), launcher.SHIM_NAME, launcher.MANIFEST_NAME)
            if (path := self.directory / name).is_file()
        }

    def uninstall(self) -> dict[str, object]:
        return launcher.uninstall(self.directory, platform_name="nt", effects=self.effects())

    def enable(self, **options) -> dict[str, object]:
        return launcher.enable_autostart(
            self.directory, port=PORT, platform_name="nt", effects=self.effects(), **options
        )

    def status(self) -> dict[str, object]:
        return launcher.autostart_status(self.directory, platform_name="nt")

    def listener(self, installed: dict[str, object], *arguments: str) -> None:
        """Something is on the port, started by the windowed Python with `arguments`."""

        windowed = str(Path(str(installed["python"])).parent / launcher.WINDOWED_PYTHON)
        self.owners[:] = [
            {
                "pid": 4321,
                "command_line": subprocess.list2cmdline(
                    [windowed, str(installed["shim"]), "serve", *arguments]
                ),
                "executable_path": windowed,
                "identity_token": "creation-a",
            }
        ]

    def expected_command(self, installed: dict[str, object], port: int = PORT) -> str:
        windowed = str(Path(str(installed["python"])).parent / launcher.WINDOWED_PYTHON)
        return subprocess.list2cmdline(
            [windowed, str(installed["shim"]), "serve", "--on-demand", "--port", str(port)]
        )


class SuiteIsolationTests(unittest.TestCase):
    def test_no_test_can_reach_the_real_run_key_through_the_module_default(self) -> None:
        self.assertIsInstance(launcher.AUTOSTART_STORE, RunKeyDouble)
        self.assertNotIsInstance(launcher.AUTOSTART_STORE, launcher.WindowsRunKey)


class WindowsRunKeyTests(unittest.TestCase):
    """The real key's calls, against a stand-in `winreg`; the machine's key stays unread."""

    def setUp(self) -> None:
        self.values: dict[tuple[str, str], tuple[str, int]] = {}
        opened: list[str] = []
        current_user = object()

        def open_key(hive, path, *_mode):
            self.assertIs(current_user, hive)
            opened.append(path)
            return contextlib.nullcontext()

        def query_value(_key, name):
            if (opened[-1], name) not in self.values:
                raise FileNotFoundError(name)
            return self.values[(opened[-1], name)]

        def set_value(_key, name, _reserved, kind, value):
            self.values[(opened[-1], name)] = (value, kind)

        def delete_value(_key, name):
            if (opened[-1], name) not in self.values:
                raise FileNotFoundError(name)
            del self.values[(opened[-1], name)]

        winreg = types.SimpleNamespace(
            HKEY_CURRENT_USER=current_user,
            KEY_SET_VALUE=2,
            REG_SZ=1,
            OpenKey=open_key,
            CreateKeyEx=open_key,
            QueryValueEx=query_value,
            SetValueEx=set_value,
            DeleteValue=delete_value,
        )
        patched = mock.patch.object(launcher.WindowsRunKey, "_winreg", staticmethod(lambda: winreg))
        patched.start()
        self.addCleanup(patched.stop)

    def test_one_string_value_under_the_current_users_run_key(self) -> None:
        run_key = r"Software\Microsoft\Windows\CurrentVersion\Run"
        store = launcher.WindowsRunKey()
        self.assertIsNone(store.read())
        store.write("the command")
        self.assertEqual({(run_key, "Valkama"): ("the command", 1)}, self.values)
        self.assertEqual("the command", store.read())
        store.delete()
        self.assertEqual({}, self.values)
        store.delete()  # already gone is not a failure


class OwnershipTests(OnDemandCase):
    def test_the_windowed_python_beside_the_recorded_one_is_the_same_listener(self) -> None:
        installed = self.install()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        reading = launcher.listener_status(
            self.directory,
            port=PORT,
            platform_name="nt",
            process_reader=lambda _port: list(self.owners),
        )
        self.assertEqual("managed", reading["state"])
        self.assertTrue(reading["on_demand"])

    def test_a_plain_serve_is_managed_but_not_on_demand(self) -> None:
        installed = self.install()
        self.listener(installed, "--port", str(PORT))
        reading = launcher.listener_status(
            self.directory,
            port=PORT,
            platform_name="nt",
            process_reader=lambda _port: list(self.owners),
        )
        self.assertEqual("managed", reading["state"])
        self.assertNotIn("on_demand", reading)

    def test_a_windowed_python_anywhere_else_is_foreign(self) -> None:
        installed = self.install()
        elsewhere = self.make_interpreter(self.root / "elsewhere").parent / "pythonw.exe"
        self.listener(installed, "--on-demand")
        self.owners[0]["executable_path"] = str(elsewhere)
        self.owners[0]["command_line"] = subprocess.list2cmdline(
            [str(elsewhere), str(installed["shim"]), "serve", "--on-demand"]
        )
        reading = launcher.listener_status(
            self.directory,
            port=PORT,
            platform_name="nt",
            process_reader=lambda _port: list(self.owners),
        )
        self.assertEqual("foreign", reading["state"])

    def test_a_flag_that_only_appears_in_the_python_path_does_not_count(self) -> None:
        self.assertFalse(
            launcher._names_on_demand(r'"C:\--on-demand\pythonw.exe" C:\shim.py serve')
        )
        self.assertTrue(launcher._names_on_demand(r"C:\pythonw.exe C:\shim.py serve --on-demand"))


class AutostartTests(OnDemandCase):
    def test_off_by_default_and_install_starts_nothing(self) -> None:
        installed = self.install()
        self.assertEqual("disabled", self.status()["state"])
        self.assertIsNone(self.run_key.command)
        self.assertEqual({"state": "none", "port": mock.ANY}, installed["on_demand_listener"])
        self.assertEqual([], self.spawned)

    def test_enable_writes_the_windowed_python_and_the_stable_shim_and_starts_it(self) -> None:
        installed = self.install()
        result = self.enable()
        self.assertEqual(self.expected_command(installed), self.run_key.command)
        self.assertIn("pythonw.exe", str(self.run_key.command))
        self.assertNotIn(str(self.releases), str(self.run_key.command))
        self.assertEqual("enabled", result["state"])
        self.assertEqual(PORT, result["port"])
        self.assertEqual({"state": "started", "pid": 5555}, result["listener"])
        self.assertEqual(1, len(self.spawned))
        self.assertEqual(self.run_key.command, subprocess.list2cmdline(self.spawned[0]))

    def test_enable_leaves_whatever_already_holds_the_port(self) -> None:
        installed = self.install()
        self.listener(installed, "--port", str(PORT))
        result = self.enable()
        self.assertEqual("enabled", result["state"])
        self.assertEqual("managed", result["listener"]["state"])
        self.assertEqual([], self.spawned)
        self.assertEqual([], self.stopped)

    def test_enable_needs_an_installed_launcher(self) -> None:
        with self.assertRaises(launcher.LauncherError):
            self.enable()
        self.assertIsNone(self.run_key.command)

    def test_enable_needs_the_windowed_python(self) -> None:
        self.install()
        (self.python.parent / "pythonw.exe").unlink()
        with self.assertRaisesRegex(launcher.LauncherError, "pythonw.exe is missing"):
            self.enable()
        self.assertIsNone(self.run_key.command)

    def test_collecting_stays_through_an_install_and_goes_when_switched_off(self) -> None:
        installed = self.install()
        lazy = self.expected_command(installed)
        self.enable()
        self.assertFalse(self.status()["collect"])

        self.enable(collect=True)
        self.assertEqual(lazy.replace("--on-demand", "--on-demand --collect"), self.run_key.command)
        self.assertEqual(("enabled", True), (self.status()["state"], self.status()["collect"]))
        self.enable()
        self.assertTrue(self.status()["collect"], "an enable that says nothing keeps the mode")

        self.spawned.clear()
        self.install()
        self.assertEqual(("enabled", True), (self.status()["state"], self.status()["collect"]))
        self.assertIn("--collect", self.spawned[0], "the listener that replaces it collects too")

        self.enable(collect=False)
        self.assertEqual(lazy, self.run_key.command, "the entry is what it was before")

    def test_a_listener_for_another_port_does_not_collect(self) -> None:
        self.install()
        self.enable(collect=True)
        self.spawned.clear()
        launcher.start_on_demand_listener(
            self.directory, PORT + 1, platform_name="nt", effects=self.effects()
        )
        self.assertNotIn("--collect", self.spawned[0])

    def test_a_value_of_this_launcher_that_drifted_reads_as_stale(self) -> None:
        installed = self.install()
        self.enable()
        self.run_key.command = self.expected_command(installed).replace("--on-demand", "--other")
        self.assertEqual("stale", self.status()["state"])

    def test_a_value_naming_another_program_is_not_this_launchers(self) -> None:
        self.install()
        self.run_key.command = _FOREIGN_COMMAND
        self.assertEqual("foreign", self.status()["state"])
        with self.assertRaisesRegex(launcher.LauncherError, "other.exe"):
            self.enable()
        with self.assertRaisesRegex(launcher.LauncherError, "other.exe"):
            launcher.disable_autostart(self.directory, platform_name="nt")
        self.assertEqual(_FOREIGN_COMMAND, self.run_key.command)
        self.enable(force=True)
        self.assertNotEqual(_FOREIGN_COMMAND, self.run_key.command)

    def test_disable_removes_the_value_and_leaves_a_running_listener(self) -> None:
        installed = self.install()
        self.enable()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        self.assertEqual(
            "disabled", launcher.disable_autostart(self.directory, platform_name="nt")["state"]
        )
        self.assertIsNone(self.run_key.command)
        self.assertEqual([], self.stopped)

    def set_runner(self, enabled: bool, **options: object) -> dict[str, object]:
        return launcher.set_watch_runner(
            enabled,
            self.directory,
            platform_name="nt",
            spawner=self.effects().spawner,
            **options,
        )

    def test_the_runner_of_scripts_starts_at_login_and_now_only_once_enabled(self) -> None:
        installed = self.install()
        store = self.enterContext(mock.patch.object(launcher, "WATCH_RUNNER_STORE", RunKeyDouble()))
        self.assertIsNone(store.command, "an install turns nothing on")
        self.assertEqual("enabled", self.set_runner(True)["state"])
        windowed = str(Path(str(installed["python"])).parent / launcher.WINDOWED_PYTHON)
        command = [windowed, str(installed["shim"]), "watch-runner", "--at-login"]
        self.assertEqual([command], self.spawned)
        self.assertEqual(subprocess.list2cmdline(command), store.command)
        self.assertIsNone(self.run_key.command, "the listener's own entry stays off")
        self.assertEqual("disabled", self.set_runner(False)["state"])
        self.assertIsNone(store.command)

        self.set_runner(True)
        self.uninstall()
        self.assertIsNone(store.command, "nothing starts what the uninstall removed")

    def test_the_runner_leaves_another_program_s_value(self) -> None:
        self.install()
        store = self.enterContext(mock.patch.object(launcher, "WATCH_RUNNER_STORE", RunKeyDouble()))
        store.command = _FOREIGN_COMMAND
        for enabled in (True, False):
            with self.assertRaisesRegex(launcher.LauncherError, "other.exe"):
                self.set_runner(enabled)
        self.uninstall()
        self.assertEqual((_FOREIGN_COMMAND, []), (store.command, self.spawned))
        with self.assertRaisesRegex(launcher.LauncherError, "only on Windows"):
            launcher.set_watch_runner(True, platform_name="posix")

    def test_it_is_a_windows_feature(self) -> None:
        self.assertEqual("unsupported", launcher.autostart_status(platform_name="posix")["state"])
        for action in (launcher.enable_autostart, launcher.disable_autostart):
            with self.assertRaisesRegex(launcher.LauncherError, "only on Windows"):
                action(platform_name="posix")

    def test_uninstall_removes_its_own_value(self) -> None:
        self.install()
        self.enable()
        self.uninstall()
        self.assertIsNone(self.run_key.command)

    def test_uninstall_leaves_a_value_naming_another_program(self) -> None:
        self.install()
        self.run_key.command = _FOREIGN_COMMAND
        self.uninstall()
        self.assertEqual(_FOREIGN_COMMAND, self.run_key.command)

    def test_uninstall_stops_the_listener_it_can_still_prove(self) -> None:
        installed = self.install()
        self.enable()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        self.uninstall()
        self.assertEqual([4321], self.stopped)


def _invalid_records(path: Path) -> dict[str, bytes]:
    original = json.loads(path.read_bytes())
    return {
        "boolean schema": json.dumps({**original, "schema_version": True}).encode(),
        "floating schema": json.dumps({**original, "schema_version": 1.0}).encode(),
        "unknown schema": json.dumps({**original, "schema_version": 2}).encode(),
        "long number": b"9" * 5000,
        "deep array": b"[" * 150_000 + b"]" * 150_000,
    }


class InstallTests(OnDemandCase):
    def new_release(self) -> None:
        commit(self.checkout, "print('newer')\n", "newer")

    def test_a_manifest_cannot_assign_the_command_to_another_interpreter(self) -> None:
        installed = self.install()
        self.enable()
        different = self.make_interpreter(self.root / "different python")
        manifest = self.directory / launcher.MANIFEST_NAME
        document = json.loads(manifest.read_bytes())
        document["python"] = str(different)
        manifest.write_text(json.dumps(document), encoding="utf-8")
        self.listener({**installed, "python": str(different)}, "--on-demand", "--port", str(PORT))
        before = self.files()
        with self.assertRaisesRegex(launcher.LauncherError, "drifted"):
            self.install()
        self.assertEqual([], self.stopped)
        self.assertEqual(before, self.files())

    def test_install_can_upgrade_a_shim_from_before_the_early_hook_entry(self) -> None:
        installed = self.install()
        manifest = self.directory / launcher.MANIFEST_NAME
        document = json.loads(manifest.read_bytes())
        source = json.dumps(installed["source_script"], ensure_ascii=False)
        shim = self.directory / launcher.SHIM_NAME
        previous = f"from pathlib import Path\nSOURCE = Path({source})\n".encode()
        shim.write_bytes(previous)
        document["files"][shim.name] = hashlib.sha256(previous).hexdigest()
        manifest.write_text(json.dumps(document), encoding="utf-8")
        self.new_release()
        self.assertNotEqual(installed["revision"], self.install()["revision"])
        self.assertIn(b"SOURCE_TEXT = ", shim.read_bytes())

    def test_invalid_launcher_manifest_never_authorizes_a_listener_stop(self) -> None:
        installed = self.install()
        self.enable()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        manifest = self.directory / launcher.MANIFEST_NAME
        with (
            mock.patch.dict(os.environ, {launcher.LAUNCHER_ENV: str(self.directory)}),
            mock.patch.object(
                launcher, "source_script", return_value=Path(str(installed["source_script"]))
            ),
        ):
            self.assertIsNotNone(launcher.pinned_source_reader())
            invalid = _invalid_records(manifest)
            original = json.loads(manifest.read_bytes())
            invalid["impossible path"] = json.dumps(
                {**original, "source_script": "bad\0path"}
            ).encode()
            for case, raw in invalid.items():
                with self.subTest(case=case):
                    manifest.write_bytes(raw)
                    before = self.files()
                    self.assertEqual(
                        "drifted", launcher.status(self.directory, platform_name="nt")["state"]
                    )
                    self.assertIsNone(launcher.pinned_source_reader())
                    with self.assertRaisesRegex(launcher.LauncherError, "drifted"):
                        self.install()
                    self.assertEqual(before, self.files())
                    self.assertEqual([], self.stopped)

    def test_invalid_release_record_cannot_redirect_or_be_reused(self) -> None:
        installed = self.install()
        script = Path(str(installed["source_script"]))
        record = script.parent / launcher.RELEASE_RECORD
        with mock.patch.object(launcher, "source_script", return_value=script):
            self.assertEqual(self.checkout, launcher.default_checkout())
            for case, raw in _invalid_records(record).items():
                with self.subTest(case=case):
                    record.write_bytes(raw)
                    self.assertEqual(script.parent, launcher.default_checkout())
                    with self.assertRaisesRegex(launcher.LauncherError, "refusing to reuse"):
                        self.install()
                    self.assertEqual(raw, record.read_bytes())

    def test_failed_command_write_restores_the_old_pin_and_listener(self) -> None:
        self.check_rollback("command")

    def test_failed_manifest_write_restores_the_old_pin_and_listener(self) -> None:
        self.check_rollback("manifest")

    def test_failed_verification_restores_the_old_pin_and_listener(self) -> None:
        self.check_rollback("verify")

    def check_rollback(self, failure: str) -> None:
        installed = self.install()
        self.enable()
        original_run = self.run_key.command
        if os.name != "nt":
            Path(str(installed["shim"])).chmod(0o640)
            Path(str(installed["command"])).chmod(0o700)
        before = self.files()
        self.new_release()
        moved = self.make_interpreter(self.root / "other")
        write = atomic_files.write
        self.spawned.clear()
        self.stopped.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        failed = False

        def fault(path, data, *, mode):
            nonlocal failed
            if not failed and failure != "verify" and path == Path(str(installed[failure])):
                failed = True
                raise PermissionError("held")
            write(path, data, mode=mode)
            if not failed and failure == "verify" and path.name == launcher.MANIFEST_NAME:
                failed = True
                (self.releases / json.loads(data)["revision"] / "valkama.py").unlink()

        error = launcher.LauncherError if failure == "verify" else PermissionError
        with mock.patch.object(atomic_files, "write", side_effect=fault):
            with self.assertRaises(error):
                self.install(python=moved)
        self.assertTrue(failed)
        self.assertEqual(before, self.files())
        self.assertEqual(original_run, self.run_key.command)
        self.assertEqual([4321], self.stopped)
        self.assertEqual([original_run], [subprocess.list2cmdline(v) for v in self.spawned])
        state = launcher.status(self.directory, platform_name="nt")
        self.assertEqual(("installed", installed["revision"]), (state["state"], state["revision"]))

    def test_a_failed_first_install_removes_only_its_own_writes(self) -> None:
        write = atomic_files.write
        shim = self.directory / launcher.SHIM_NAME

        def replace(path, data, *, mode):
            if path.name == launcher.MANIFEST_NAME:
                shim.write_bytes(b"another writer")
                raise PermissionError("held")
            write(path, data, mode=mode)

        with (
            mock.patch.object(atomic_files, "write", side_effect=replace),
            self.assertRaisesRegex(launcher.LauncherError, "held.*shim|held.*launcher.py"),
        ):
            self.install()
        self.assertEqual(b"another writer", shim.read_bytes())
        self.assertEqual([shim], list(self.files()))

    def test_unavailable_inventory_never_authorizes_uninstall_or_a_second_listener(self) -> None:
        self.install()
        self.enable()
        self.spawned.clear()
        self.new_release()
        before_removal = mock.Mock()
        for problem in (launcher.LauncherError("inventory failed"), [{"pid": 42}]):
            with self.subTest(problem=problem):
                self.install()
                self.enable()
                self.spawned.clear()
                before_removal.reset_mock()
                read = mock.Mock(side_effect=[problem] * 4)
                with mock.patch.object(
                    self, "effects", return_value=self.effects()._replace(process_reader=read)
                ):
                    result = self.install()
                    self.assertEqual("installed", result["state"])
                    self.assertIn(result["on_demand_listener"]["state"], ("failed", "refused"))
                    before = self.files()
                    previous = self.run_key.command
                    with self.assertRaisesRegex(launcher.LauncherError, "could not be stopped"):
                        launcher.uninstall(
                            self.directory,
                            platform_name="nt",
                            effects=self.effects(),
                            before_removal=before_removal,
                        )
                    self.assertEqual(before, self.files())
                    self.assertEqual(previous, self.run_key.command)
                    before_removal.assert_not_called()
                    self.assertEqual([], self.stopped)
                    self.assertEqual([], self.spawned)

    def test_stop_requires_the_original_listener_and_mode_through_the_handle_check(self) -> None:
        installed = self.install()
        self.enable()
        self.spawned.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        owner = self.owners[0]
        plain = str(owner["command_line"]).replace(" --on-demand", "")
        for replacement in ({"identity_token": "creation-b"}, {"command_line": plain}):
            for stable_reads in (1, 2):
                with self.subTest(replacement=replacement, stable_reads=stable_reads):
                    self.owners.clear()
                    self.install()
                    self.enable()
                    self.spawned.clear()
                    self.stopped.clear()
                    replies = [[owner]] * stable_reads + [[{**owner, **replacement}]] * 4
                    effects = self.effects()._replace(process_reader=mock.Mock(side_effect=replies))
                    before_removal = mock.Mock()
                    with self.assertRaisesRegex(launcher.LauncherError, "could not be stopped"):
                        launcher.uninstall(
                            self.directory,
                            platform_name="nt",
                            effects=effects,
                            before_removal=before_removal,
                        )
                    before_removal.assert_not_called()
                    self.assertEqual([], self.stopped)
                    self.assertEqual([], self.spawned)
                    self.assertEqual("enabled", self.status()["state"])

    def test_a_stop_without_a_free_port_is_not_a_restart_or_permission_to_remove(self) -> None:
        installed = self.install()
        self.enable()
        self.spawned.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        for replacement in (False, True):
            with self.subTest(replacement=replacement):

                def stop(pid, changed=replacement):
                    self.stopped.append(pid)
                    if changed:
                        self.owners[0]["identity_token"] = "new-" + str(len(self.stopped))

                effects = self.effects()._replace(stopper=stop)
                with mock.patch.object(self, "effects", return_value=effects):
                    result = self.install()
                self.assertEqual("installed", result["state"])
                self.assertEqual("refused", result["on_demand_listener"]["state"])
                self.assertEqual([], self.spawned)
                before_removal = mock.Mock()
                with self.assertRaisesRegex(launcher.LauncherError, "could not be stopped"):
                    launcher.uninstall(
                        self.directory,
                        platform_name="nt",
                        effects=effects,
                        before_removal=before_removal,
                    )
                before_removal.assert_not_called()
                self.assertEqual("enabled", self.status()["state"])

    def test_foreign_run_cannot_select_the_uninstall_port_or_be_erased_during_removal(self) -> None:
        installed = self.install()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        self.run_key.command = _FOREIGN_COMMAND + " --port 9999"
        read = mock.Mock(side_effect=lambda port: list(self.owners) if port == PORT else [])
        effects = self.effects()._replace(process_reader=read)
        with mock.patch.dict(os.environ, {"VALKAMA_PORT": str(PORT)}):
            launcher.uninstall(self.directory, platform_name="nt", effects=effects)
        self.assertEqual([4321], self.stopped)
        self.assertEqual(_FOREIGN_COMMAND + " --port 9999", self.run_key.command)

    def test_an_edit_while_reading_autostart_is_not_an_authorized_snapshot(self) -> None:
        self.install()
        target = self.directory / launcher.SHIM_NAME
        before_removal = mock.Mock()

        def edit(_autostart: dict[str, object]) -> int:
            target.write_bytes(b"manual edit")
            return PORT

        with (
            mock.patch.object(launcher, "_autostart_port", side_effect=edit),
            self.assertRaisesRegex(launcher.LauncherError, "changed before removal"),
        ):
            launcher.uninstall(
                self.directory,
                platform_name="nt",
                effects=self.effects(),
                before_removal=before_removal,
            )
        before_removal.assert_not_called()
        self.assertEqual(b"manual edit", target.read_bytes())

    def test_an_edit_during_stop_prevents_removing_hooks_and_launcher(self) -> None:
        self.install()
        target = self.directory / launcher.SHIM_NAME
        before_removal = mock.Mock()

        def edit(*_args: object) -> None:
            target.write_bytes(b"manual edit")

        with (
            mock.patch.object(launcher, "_stop_on_demand", side_effect=edit),
            self.assertRaisesRegex(launcher.LauncherError, "changed before removal"),
        ):
            launcher.uninstall(
                self.directory,
                platform_name="nt",
                effects=self.effects(),
                before_removal=before_removal,
            )
        before_removal.assert_not_called()
        self.assertEqual(b"manual edit", target.read_bytes())

    def test_edits_during_hook_removal_survive_uninstall(self) -> None:
        self.install()
        files = self.files()
        target = self.directory / launcher.SHIM_NAME
        with self.assertRaisesRegex(launcher.LauncherError, "changed"):
            launcher.uninstall(
                self.directory,
                platform_name="nt",
                effects=self.effects(),
                before_removal=lambda: target.write_bytes(b"someone else's edit"),
            )
        self.assertEqual(b"someone else's edit", target.read_bytes())
        for path, (data, _) in files.items():
            if path != target:
                self.assertEqual(data, path.read_bytes())

    def test_a_launcher_appearing_during_cleanup_is_not_reported_as_missing(self) -> None:
        target = self.directory / launcher.SHIM_NAME

        def appear() -> None:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b"new")

        with self.assertRaisesRegex(launcher.LauncherError, "changed"):
            launcher.uninstall(
                self.directory, platform_name="nt", effects=self.effects(), before_removal=appear
            )
        self.assertEqual(b"new", target.read_bytes())

    def test_a_removal_cannot_enable_autostart_after_checking_the_port(self) -> None:
        self.install()
        original = self.files()
        with (
            mock.patch.object(self.run_key, "write", wraps=self.run_key.write) as write,
            self.assertRaisesRegex(launcher.LauncherError, "another"),
        ):
            launcher.uninstall(
                self.directory,
                platform_name="nt",
                effects=self.effects(),
                before_removal=self.enable,
            )
        write.assert_not_called()
        self.assertEqual([], self.spawned)
        self.assertEqual(original, self.files())
        self.assertEqual("disabled", self.status()["state"])
        self.assertEqual("enabled", self.enable()["state"])

    def test_another_launcher_directory_cannot_change_the_shared_run_value(self) -> None:
        self.install()
        other = self.root / "other" / "bin"
        with mock.patch.object(self, "directory", other):
            self.install()
        self.enable()
        self.spawned.clear()
        command = self.run_key.command

        def contend() -> None:
            with mock.patch.object(self, "directory", other):
                with self.assertRaisesRegex(launcher.LauncherError, "another"):
                    self.enable(force=True)
                with self.assertRaisesRegex(launcher.LauncherError, "another"):
                    launcher.disable_autostart(other, force=True, platform_name="nt")
            self.assertEqual(command, self.run_key.command)
            self.assertEqual([], self.spawned)

        launcher.uninstall(
            self.directory, platform_name="nt", effects=self.effects(), before_removal=contend
        )
        self.assertIsNone(self.run_key.command)

    def test_a_run_command_replaced_during_uninstall_survives_removal(self) -> None:
        self.install()
        self.enable()
        launcher.uninstall(
            self.directory,
            platform_name="nt",
            effects=self.effects(),
            before_removal=lambda: self.run_key.write(_FOREIGN_COMMAND),
        )
        self.assertEqual(_FOREIGN_COMMAND, self.run_key.command)

    def test_a_failed_removal_restores_the_launcher_and_its_listener(self) -> None:
        installed = self.install()
        self.enable()
        before = self.files()
        command = self.run_key.command
        self.spawned.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        unlink = Path.unlink

        def held(path: Path, **options) -> None:
            if path.name == launcher.MANIFEST_NAME:
                raise PermissionError("held")
            unlink(path, **options)

        with mock.patch.object(Path, "unlink", held), self.assertRaises(PermissionError):
            self.uninstall()
        self.assertEqual(before, self.files())
        self.assertEqual(command, self.run_key.command)
        self.assertEqual([4321], self.stopped)
        self.assertEqual([command], [subprocess.list2cmdline(v) for v in self.spawned])

    def test_a_second_writer_cannot_remove_the_old_pin_while_it_is_being_replaced(self) -> None:
        self.install()
        self.new_release()
        original = launcher.pin_release

        def contend(*args):
            with self.assertRaisesRegex(launcher.LauncherError, "another"):
                self.uninstall()
            return original(*args)

        with mock.patch.object(launcher, "pin_release", side_effect=contend):
            self.assertEqual("installed", self.install()["state"])
        self.assertEqual("missing", self.uninstall()["state"])

    def test_a_run_command_replaced_during_install_survives_the_repin(self) -> None:
        self.install()
        self.enable()
        self.spawned.clear()
        original = launcher.pin_release

        def replace_run(*args):
            self.run_key.write(_FOREIGN_COMMAND)
            return original(*args)

        with mock.patch.object(launcher, "pin_release", side_effect=replace_run):
            result = self.install()
        self.assertEqual("installed", result["state"])
        self.assertEqual(_FOREIGN_COMMAND, self.run_key.command)
        self.assertEqual([], self.spawned)

    def test_a_listener_held_on_demand_restarts_from_the_new_release(self) -> None:
        installed = self.install()
        self.enable()
        self.spawned.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        before = installed["source_script"]
        self.new_release()
        pinned_when_stopped: list[object] = []
        effects = self.effects()

        def stop(pid: int) -> None:
            pinned_when_stopped.append(launcher.status(self.directory, platform_name="nt"))
            effects.stopper(pid)

        result = launcher.install(
            self.directory,
            platform_name="nt",
            python=self.python,
            checkout=self.checkout,
            releases=self.releases,
            effects=effects._replace(stopper=stop),
        )
        self.assertEqual([4321], self.stopped)
        self.assertEqual(before, pinned_when_stopped[0]["source_script"])
        self.assertNotEqual(before, result["source_script"])
        self.assertEqual("restarted", result["on_demand_listener"]["state"])
        self.assertEqual(1, len(self.spawned))
        self.assertIn(str(installed["shim"]), self.spawned[0])
        self.assertIn("--on-demand", self.spawned[0])

    def install_over_a_listener(
        self, after_stop: list[list[dict[str, object]]], *, release_checks: int
    ) -> dict[str, object]:
        """An install that stops process 4321 and then reads the port as `after_stop` says.

        The last reading repeats until a listener is started, which then holds the port.
        """

        installed = self.install()
        self.enable()
        self.spawned.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        self.new_release()
        before = dict(self.owners[0])
        replies = [list(reading) for reading in after_stop]
        effects = self.effects()

        def read(_port: int) -> list[dict[str, object]]:
            if self.spawned:
                return [{**before, "pid": 5555, "identity_token": "creation-new"}]
            if not self.stopped:
                return [before]
            return replies.pop(0) if len(replies) > 1 else replies[0]

        with mock.patch.object(launcher.time, "sleep"):
            return launcher.install(
                self.directory,
                platform_name="nt",
                python=self.python,
                checkout=self.checkout,
                releases=self.releases,
                effects=effects._replace(process_reader=read, release_checks=release_checks),
            )

    #: What Windows says of a terminated process whose socket it has not dropped yet.
    DYING: ClassVar[dict[str, object]] = {
        "pid": 4321,
        "command_line": "",
        "executable_path": "",
        "identity_token": "creation-a",
    }

    def test_a_dying_owner_nobody_can_read_is_waited_out_and_the_listener_comes_back(
        self,
    ) -> None:
        result = self.install_over_a_listener([[self.DYING], [self.DYING], []], release_checks=5)
        self.assertEqual(
            {"state": "restarted", "port": PORT, "pid": 5555, "holds_port": True},
            result["on_demand_listener"],
        )
        self.assertEqual([4321], self.stopped)
        self.assertEqual(1, len(self.spawned))

    def test_a_port_that_came_free_only_after_the_wait_still_gets_its_listener(self) -> None:
        result = self.install_over_a_listener([[self.DYING], [self.DYING], []], release_checks=2)
        self.assertEqual("restarted", result["on_demand_listener"]["state"])
        self.assertEqual(1, len(self.spawned))

    def test_an_owner_that_stays_unreadable_is_never_a_free_port(self) -> None:
        result = self.install_over_a_listener([[self.DYING]], release_checks=5)
        self.assertEqual("refused", result["on_demand_listener"]["state"])
        self.assertIn("could not verify", str(result["on_demand_listener"]["detail"]))
        self.assertEqual([4321], self.stopped)
        self.assertEqual([], self.spawned)

    def check_another_owner(self, **changed: str) -> None:
        shim = str(self.directory / launcher.SHIM_NAME)
        windowed = str(self.python.parent / launcher.WINDOWED_PYTHON)
        owner: dict[str, object] = {
            "pid": 78,
            "command_line": subprocess.list2cmdline([windowed, shim, "serve", "--on-demand"]),
            "executable_path": windowed,
            "identity_token": "creation-b",
            **changed,
        }
        result = self.install_over_a_listener([[self.DYING], [owner]], release_checks=5)
        answer = result["on_demand_listener"]
        self.assertEqual(("refused", 78), (answer["state"], answer["pid"]))
        self.assertIn("process 78", str(answer["detail"]))
        self.assertEqual([4321], self.stopped)
        self.assertEqual([], self.spawned)

    def test_a_managed_listener_that_took_the_port_is_named_and_left_alone(self) -> None:
        self.check_another_owner()

    def test_a_stranger_that_took_the_port_is_named_and_left_alone(self) -> None:
        self.check_another_owner(executable_path=r"C:\Tools\other.exe")

    def test_a_started_listener_that_never_takes_the_port_is_said_not_to_hold_it(self) -> None:
        self.install()
        self.enable()
        self.new_release()
        answer = self.install()["on_demand_listener"]
        self.assertEqual(("started", False), (answer["state"], answer["holds_port"]))
        self.assertIn("process 5555 has not taken port", str(answer["detail"]))

    def make_environment(self, home: Path | None = None) -> Path:
        """A virtual environment made from `home`, laid out as Windows has it."""

        environment = self.root / "environment"
        redirector = self.make_interpreter(environment / "Scripts")
        (environment / "pyvenv.cfg").write_text(
            f"home = {home or self.python.parent}\nversion = 3.11.9\n", encoding="utf-8"
        )
        return redirector

    def legacy_install(self) -> tuple[Path, dict[str, object]]:
        """What an install from a virtual environment left before it recorded the base."""

        redirector = self.make_environment()
        with mock.patch.object(
            launcher, "_environment_base", lambda _python: (False, None), create=True
        ):
            installed = self.install(python=redirector)
        self.assertEqual(str(redirector), installed["python"])
        self.enable()
        self.spawned.clear()
        return redirector, installed

    def hold_port_as(self, installed: dict[str, object], image: Path) -> None:
        self.owners[:] = [
            {
                "pid": 4321,
                "command_line": subprocess.list2cmdline(
                    [
                        str(image),
                        str(installed["shim"]),
                        "serve",
                        "--on-demand",
                        "--port",
                        str(PORT),
                    ]
                ),
                "executable_path": str(image),
                "identity_token": "creation-a",
            }
        ]

    def test_an_environment_naming_no_base_that_exists_is_refused(self) -> None:
        redirector = self.make_environment(home=self.root / "removed-python")
        with self.assertRaisesRegex(launcher.LauncherError, "virtual environment"):
            self.install(python=redirector)
        self.assertFalse((self.directory / launcher.MANIFEST_NAME).exists())

    def test_an_install_from_a_virtual_environment_records_the_python_it_runs(self) -> None:
        # The environment's python.exe starts the base interpreter as a child, so a
        # listener the launcher starts never runs as the redirector.
        installed = self.install(python=self.make_environment())
        self.assertEqual(str(self.python), installed["python"])
        self.assertNotIn(
            "environment", (self.directory / launcher.command_name("nt")).read_text("utf-8")
        )

    def test_a_listener_started_through_a_recorded_environment_restarts_as_its_base(
        self,
    ) -> None:
        # The redirector in the manifest, its child holding the port as the base.
        redirector, installed = self.legacy_install()
        windowed = self.python.parent / launcher.WINDOWED_PYTHON
        self.hold_port_as(installed, windowed)
        self.new_release()
        result = self.install(python=redirector)
        self.assertEqual([4321], self.stopped)
        self.assertEqual(str(self.python), result["python"])
        self.assertEqual("restarted", result["on_demand_listener"]["state"])
        self.assertEqual(str(windowed), self.spawned[0][0])

    def test_a_recorded_environment_owns_no_listener_of_an_interpreter_it_does_not_name(
        self,
    ) -> None:
        redirector, installed = self.legacy_install()
        other = self.make_interpreter(self.root / "other").parent / launcher.WINDOWED_PYTHON
        self.hold_port_as(installed, other)
        self.new_release()
        result = self.install(python=redirector)
        self.assertEqual([], self.stopped)
        self.assertEqual([], self.spawned)
        self.assertEqual("none", result["on_demand_listener"]["state"])

    def test_a_foreign_listener_is_never_stopped(self) -> None:
        installed = self.install()
        self.enable()
        self.spawned.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        other = self.make_interpreter(self.root / "other").parent / "pythonw.exe"
        self.owners[0] = {
            **self.owners[0],
            "executable_path": str(other),
            "command_line": subprocess.list2cmdline(
                [str(other), "their.py", "serve", "--on-demand"]
            ),
        }
        self.new_release()
        result = self.install()
        self.assertEqual([], self.stopped)
        self.assertEqual([], self.spawned)
        self.assertEqual("none", result["on_demand_listener"]["state"])
        self.assertEqual(1, len(self.owners))

    def test_a_plain_serve_is_left_running(self) -> None:
        installed = self.install()
        self.listener(installed, "--port", str(PORT))
        self.new_release()
        with mock.patch.dict("os.environ", {"VALKAMA_PORT": str(PORT)}):
            result = self.install()
        self.assertEqual([], self.stopped)
        self.assertEqual([], self.spawned)
        self.assertEqual("none", result["on_demand_listener"]["state"])
        self.assertEqual(4321, result["on_demand_listener"]["pid"])
        self.assertIn("the release it started from", str(result["on_demand_listener"]["detail"]))

    def test_nothing_starts_when_autostart_is_off_and_nothing_was_running(self) -> None:
        self.install()
        self.new_release()
        result = self.install()
        self.assertEqual("none", result["on_demand_listener"]["state"])
        self.assertEqual([], self.spawned)

    def test_with_autostart_on_a_free_port_gets_a_listener_and_the_value_follows_python(
        self,
    ) -> None:
        self.install()
        self.enable()
        self.spawned.clear()
        moved = self.make_interpreter(self.root / "moved")
        self.new_release()
        result = self.install(python=moved)
        self.assertEqual("started", result["on_demand_listener"]["state"])
        self.assertIn(str(moved.parent), str(self.run_key.command))
        self.assertEqual("enabled", self.status()["state"])
        self.assertEqual(self.run_key.command, subprocess.list2cmdline(self.spawned[0]))

    def test_a_refused_stop_starts_no_second_listener(self) -> None:
        installed = self.install()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        self.new_release()
        effects = self.effects()

        def refuse(_pid: int) -> None:
            raise OSError("access denied")

        with mock.patch.dict("os.environ", {"VALKAMA_PORT": str(PORT)}):
            result = launcher.install(
                self.directory,
                platform_name="nt",
                python=self.python,
                checkout=self.checkout,
                releases=self.releases,
                effects=effects._replace(stopper=refuse),
            )
        self.assertEqual("installed", result["state"])
        self.assertEqual("refused", result["on_demand_listener"]["state"])
        self.assertEqual([], self.spawned)

    def test_an_install_that_cannot_write_still_brings_the_listener_back(self) -> None:
        """It stopped the listener before the write, and the address has to go on working."""

        installed = self.install()
        self.enable()
        self.spawned.clear()
        self.listener(installed, "--on-demand", "--port", str(PORT))
        self.new_release()
        with mock.patch.object(atomic_files, "write", side_effect=PermissionError("held")):
            with self.assertRaises(PermissionError):
                self.install()
        self.assertEqual(1, len(self.stopped))
        self.assertEqual(1, len(self.spawned))

    def test_a_listener_that_cannot_start_does_not_fail_the_install(self) -> None:
        self.install()
        self.enable()
        (self.python.parent / "pythonw.exe").unlink()
        self.new_release()
        result = self.install()
        self.assertEqual("installed", result["state"])
        self.assertEqual("failed", result["on_demand_listener"]["state"])
        self.assertIn("pythonw.exe is missing", str(result["on_demand_listener"]["detail"]))


class CommandLineTests(unittest.TestCase):
    def run_command(self, function: str, *arguments: str) -> mock.Mock:
        output = io.StringIO()
        with (
            mock.patch.object(launcher, function, return_value={"state": "x"}) as called,
            contextlib.redirect_stdout(output),
        ):
            cli.main(["launcher", "autostart", *arguments])
        self.assertEqual("x", json.loads(output.getvalue())["state"])
        return called

    def test_each_action_reaches_the_launcher_with_its_options(self) -> None:
        self.run_command("autostart_status", "status", "--directory", "d").assert_called_once_with(
            "d"
        )
        self.run_command(
            "enable_autostart", "enable", "--directory", "d", "--port", "8673", "--force"
        ).assert_called_once_with("d", port=8673, force=True, collect=None)
        for word, collect in (("--collect", True), ("--no-collect", False)):
            self.run_command("enable_autostart", "enable", word).assert_called_once_with(
                None, port=None, force=False, collect=collect
            )
        self.run_command("disable_autostart", "disable").assert_called_once_with(None, force=False)

    def test_serve_on_demand_runs_the_holder_and_not_the_server(self) -> None:
        with (
            mock.patch.object(cli.on_demand, "run", return_value=0) as run,
            mock.patch.object(cli, "serve_main") as serve,
            self.assertRaises(SystemExit),
        ):
            cli.main(["serve", "--on-demand", "--port", "8673"])
        run.assert_called_once_with(8673, development_origin=None, collect=False)
        serve.assert_not_called()


if __name__ == "__main__":
    unittest.main()
