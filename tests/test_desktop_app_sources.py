"""Verify the installed desktop build against the pinned release and report drift."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import pathlib
import re
import tempfile
import unittest
from unittest import mock

from server import cli, launcher
from server.ops import desktop_app, doctor

ROOT = pathlib.Path(__file__).resolve().parents[1]

#: A made-up desktop app: the build configuration names what it packs.
SOURCE_MANIFEST = {
    "name": "example-desktop",
    "version": "1.0.0",
    "private": True,
    "main": "main.js",
    "scripts": {"dist": "electron-builder"},
    "devDependencies": {"electron": "^1.0.0"},
    "build": {"files": ["main.js", "pages/start.js", "package.json"]},
}
SOURCES = {
    "main.js": b"require('./pages/start.js')\n",
    "pages/start.js": b"module.exports = 'first launch'\n",
    "main.test.js": b"// a test the build leaves out\n",
}


def stamp_archive(archive: pathlib.Path, sources: dict[str, bytes], manifest: dict) -> None:
    inputs = {**sources, "package.json": json.dumps(manifest).encode()}
    stamp = {
        "archive": hashlib.sha256(archive.read_bytes()).hexdigest(),
        "files": {
            name: hashlib.sha256(content).hexdigest()
            for name, content in inputs.items()
            if ".test." not in name
        },
    }
    archive.with_name("desktop-sources.json").write_text(json.dumps(stamp), encoding="utf-8")


class Machine:
    """A made-up `%LOCALAPPDATA%` with an installed app and one release."""

    def __init__(self, root: pathlib.Path) -> None:
        self.local = root / "local"
        self.app = self.local / "Programs" / "valkama-desktop" / "Valkama.exe"
        self.archive = self.app.parent / "resources" / "app.asar"
        self.release = self.local / "Valkama" / "releases" / ("ab" * 20)

    def write_release(self, sources: dict[str, bytes], manifest: dict) -> None:
        desktop = self.release / "desktop"
        for path, content in {
            **sources,
            "package.json": json.dumps(manifest).encode("utf-8"),
        }.items():
            (desktop / path).parent.mkdir(parents=True, exist_ok=True)
            (desktop / path).write_bytes(content)

    def install_app(self, sources: dict = SOURCES, manifest: dict = SOURCE_MANIFEST) -> None:
        self.archive.parent.mkdir(parents=True, exist_ok=True)
        self.app.write_bytes(b"MZ")
        self.archive.write_bytes(b"packaged app")
        stamp_archive(self.archive, sources, manifest)


class PackedSourcesTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.machine = Machine(pathlib.Path(directory.name))
        self.machine.write_release(SOURCES, SOURCE_MANIFEST)
        for patch in (
            mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.machine.local)}),
            mock.patch.object(desktop_app.sys, "platform", "win32"),
            mock.patch.object(
                desktop_app.url_schemes,
                "user_open_command",
                return_value=f'"{self.machine.app}" "%1"',
            ),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def read(self) -> dict:
        return desktop_app.packed_sources(self.machine.release)

    def test_an_app_built_from_the_release_is_current(self) -> None:
        self.machine.install_app()
        reading = self.read()
        self.assertEqual("current", reading["state"], reading)
        self.assertEqual(str(self.machine.app), reading["app"])
        self.assertNotIn("fix", reading)

    def test_one_changed_file_is_named_with_the_reinstall(self) -> None:
        older = {**SOURCES, "pages/start.js": b"module.exports = 'no skeleton yet'\n"}
        self.machine.install_app(older, SOURCE_MANIFEST)
        reading = self.read()
        self.assertEqual("differs", reading["state"])
        self.assertEqual(["pages/start.js"], reading["differs"])
        self.assertIn("windows/install-desktop.ps1 -Build", reading["fix"])
        self.assertIn("Valkama-Setup-<version>.exe", reading["fix"])

    def test_a_file_on_one_side_only_is_a_difference(self) -> None:
        cases = {
            "a file the release added": (
                {"main.js": SOURCES["main.js"]},
                ["pages/start.js"],
            ),
            "a file the release removed": (
                {**SOURCES, "pages/gone.js": b"module.exports = 0\n"},
                ["pages/gone.js"],
            ),
        }
        for case, (built_from, differs) in cases.items():
            with self.subTest(case):
                self.machine.install_app(built_from, SOURCE_MANIFEST)
                reading = self.read()
                self.assertEqual(("differs", differs), (reading["state"], reading["differs"]))

    def test_the_stamp_covers_the_original_manifest(self) -> None:
        bumped = {**SOURCE_MANIFEST, "version": "0.9.0"}
        self.machine.install_app(SOURCES, bumped)
        self.assertEqual(["package.json"], self.read()["differs"])
        rescripted = {**SOURCE_MANIFEST, "scripts": {"dist": "something else"}}
        self.machine.install_app(SOURCES, rescripted)
        self.assertEqual(["package.json"], self.read()["differs"])

    def test_no_app_no_release_and_another_platform_are_not_faults(self) -> None:
        self.assertEqual({"state": "absent"}, self.read())
        self.machine.install_app()
        reading = desktop_app.packed_sources(None)
        self.assertEqual("no-release", reading["state"])
        self.assertIn("launcher install", reading["fix"])
        with mock.patch.object(desktop_app.sys, "platform", "linux"):
            self.assertEqual({"state": "unsupported"}, self.read())

    def test_a_damaged_archive_is_a_warning_rather_than_a_crash(self) -> None:
        self.machine.install_app()
        self.machine.archive.write_bytes(b"modified")
        reading = self.read()
        self.assertEqual("unreadable", reading["state"])
        self.assertIn("app.asar", reading["detail"])
        self.assertIn("install-desktop.ps1", reading["fix"])
        self.machine.archive.unlink()
        self.assertEqual("unreadable", self.read()["state"])

    def test_an_older_build_without_a_stamp_and_a_corrupt_stamp_need_a_rebuild(self) -> None:
        self.machine.install_app()
        stamp = self.machine.archive.with_name("desktop-sources.json")
        stamp.unlink()
        self.assertEqual("unreadable", self.read()["state"])
        for bad in (b"[]", b"{", b"[" * 100_000, b'{"files":{"main.js":false}}'):
            stamp.write_bytes(bad)
            self.assertEqual("unreadable", self.read()["state"])

    def test_a_release_without_a_build_configuration_cannot_be_compared(self) -> None:
        self.machine.install_app()
        (self.machine.release / "desktop" / "package.json").write_text("{}", encoding="utf-8")
        reading = self.read()
        self.assertEqual("unreadable", reading["state"])
        self.assertIn("release", reading["detail"])

    def test_missing_and_external_file_names_are_not_build_inputs(self) -> None:
        self.machine.install_app()
        for name in ("missing.js", "../external.js", "C:/external.js", r"..\external.js"):
            with self.subTest(name=name):
                manifest = {
                    **SOURCE_MANIFEST,
                    "build": {"files": ["main.js", "package.json", name]},
                }
                self.machine.write_release(SOURCES, manifest)
                self.assertEqual("unreadable", self.read()["state"])


class WhereTheOwnerSeesItTests(unittest.TestCase):
    """`launcher status` carries the reading for the pinned release, and `doctor` words it."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.machine = Machine(pathlib.Path(directory.name))
        self.machine.write_release(SOURCES, SOURCE_MANIFEST)
        pinned = {
            "state": "installed",
            "source_available": True,
            "source_script": str(self.machine.release / "valkama.py"),
        }
        for patch in (
            mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.machine.local)}),
            mock.patch.object(desktop_app.sys, "platform", "win32"),
            mock.patch.object(
                desktop_app.url_schemes,
                "user_open_command",
                return_value=f'"{self.machine.app}" "%1"',
            ),
            mock.patch.object(launcher, "status", return_value=pinned),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def line(self) -> dict:
        [check] = doctor._desktop_app_check()
        return check

    def test_launcher_status_reads_the_pinned_release(self) -> None:
        self.machine.install_app()
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            cli.main(["launcher", "status"])
        printed = json.loads(output.getvalue())
        self.assertEqual("current", printed["desktop_app"]["state"])
        self.assertEqual(str(self.machine.release), printed["desktop_app"]["release"])

    def test_an_unpinned_launcher_compares_with_nothing(self) -> None:
        self.machine.install_app()
        with mock.patch.object(launcher, "status", return_value={"state": "missing"}):
            self.assertEqual("no-release", launcher.report()["desktop_app"]["state"])
            check = self.line()
        self.assertEqual(
            ("unknown", "desktop-app-no-release"), (check["status"], check["presentation"]["code"])
        )

    def test_doctor_says_ok_for_the_same_sources_and_warns_with_the_fix_for_others(self) -> None:
        self.machine.install_app()
        check = self.line()
        self.assertEqual(
            ("ok", "desktop-app-current"), (check["status"], check["presentation"]["code"])
        )
        self.assertEqual("ab" * 6, check["presentation"]["parameters"]["revision"])
        older = {**SOURCES, "main.js": b"// older\n"}
        self.machine.install_app(older, SOURCE_MANIFEST)
        check = self.line()
        self.assertEqual(
            ("warn", "desktop-app-differs"), (check["status"], check["presentation"]["code"])
        )
        self.assertIn("main.js", check["detail"])
        self.assertIn("windows/install-desktop.ps1 -Build", check["fix"])
        self.assertEqual(1, check["presentation"]["parameters"]["count"])

    def test_doctor_names_a_damaged_archive_and_says_nothing_without_an_app(self) -> None:
        self.machine.install_app()
        self.machine.archive.write_bytes(b"damaged")
        check = self.line()
        self.assertEqual(
            ("warn", "desktop-app-unreadable"), (check["status"], check["presentation"]["code"])
        )
        self.assertTrue(check["fix"])
        self.machine.app.unlink()
        check = self.line()
        self.assertEqual(
            ("off", "desktop-app-absent"), (check["status"], check["presentation"]["code"])
        )
        with mock.patch.object(desktop_app.sys, "platform", "linux"):
            self.assertEqual([], doctor._desktop_app_check())

    def test_the_line_is_one_of_the_installation_checks(self) -> None:
        with (
            mock.patch.object(doctor, "_autostart_check", return_value=[]),
            mock.patch.object(doctor, "_alerts_check", return_value=[]),
        ):
            checks = doctor._runtime_checks(8642, probe=False)
        self.assertIn("desktop-app", [check["id"] for check in checks])

    def test_each_line_has_words_in_both_languages_and_they_match_the_parameters(self) -> None:
        codes = {
            "desktop-app-absent": (),
            "desktop-app-current": ("{revision}",),
            "desktop-app-differs": ("{revision}", "{count}"),
            "desktop-app-unreadable": ("{revision}",),
            "desktop-app-no-release": (),
        }
        # The page draws the command under the words, the same in both languages.
        commands = ROOT / "web/src/pages/settings/utils/doctorCommands.ts"
        self.assertIn(
            "'desktop-app-differs': './windows/install-desktop.ps1 -Build'",
            commands.read_text(encoding="utf-8"),
        )
        i18n = ROOT / "web/src/shared/i18n"
        source = (i18n / "doctorDesktopMessages.ts").read_text(encoding="utf-8")
        english, _ru, russian = source.partition("\n  ru: {\n")
        self.assertTrue(russian, "the module has a Russian half")
        for language, half in (("en", english), ("ru", russian)):
            locale = (i18n / f"locales/{language}.ts").read_text(encoding="utf-8")
            self.assertIn(f"...doctorDesktopMessages.{language},", locale)
            for code, parameters in codes.items():
                with self.subTest(language=language, code=code):
                    found = re.search(rf"'{code}': \{{(.*?)\}},\n", half, flags=re.DOTALL)
                    assert found is not None, code
                    for parameter in parameters:
                        self.assertIn(parameter, found.group(1))


if __name__ == "__main__":
    unittest.main()
