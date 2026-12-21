"""Git reads indexed settings from its real child environment, including empty values."""

import inspect
import os
import subprocess
import unittest
from unittest import mock


class GitEnvironmentTests(unittest.TestCase):
    def test_restore_keeps_empty_values_and_neighbours_but_never_supplies_missing_pairs(self):
        settings = {
            "GIT_CONFIG_COUNT": "4",
            "GIT_CONFIG_KEY_0": "credential.https://example.invalid.helper",
            "GIT_CONFIG_VALUE_0": "unused",
            "GIT_CONFIG_KEY_1": "credential.https://example.invalid.helper",
            "GIT_CONFIG_VALUE_1": "",
            "GIT_CONFIG_KEY_2": "probe.empty",
            "GIT_CONFIG_VALUE_2": "",
            "GIT_CONFIG_KEY_3": "probe.other",
            "GIT_CONFIG_VALUE_3": "kept",
        }
        with mock.patch.dict(os.environ, settings):
            with self.assertRaises(InterruptedError), mock.patch.dict(os.environ, {"PROBE": "1"}):
                raise InterruptedError
            for name, values in (
                (settings["GIT_CONFIG_KEY_0"], [b"unused", b""]),
                ("probe.empty", [b""]),
                ("probe.other", [b"kept"]),
            ):
                result = subprocess.run(
                    ["git", "config", "--get-all", name], capture_output=True, check=True
                )
                self.assertEqual(values, result.stdout.splitlines())
            missing = "GIT_CONFIG_VALUE_2"
            incomplete = os.environ.copy()
            del incomplete[missing]
            command = ["git", "config", "--get", "probe.other"]
            for explicit in (True, False):
                if not explicit:
                    del os.environ[missing]
                result = subprocess.run(
                    command, check=False, capture_output=True, env=incomplete if explicit else None
                )
                self.assertNotEqual(0, result.returncode)
                self.assertIn(b"missing config value GIT_CONFIG_VALUE_2", result.stderr)

    @unittest.skipUnless(os.name == "nt", "Windows child environment")
    def test_only_supply_missing_empties_and_keep_native_changes(self):
        from tests import git_environment

        with mock.patch.dict(os.environ, {"GIT_CONFIG_VALUE_2": "", "GIT_CONFIG_VALUE_3": ""}):
            native = {"GIT_CONFIG_VALUE_2": "native", "other": "kept"}
            with mock.patch.object(git_environment, "_native_environment", return_value=native):
                environment = git_environment._inherited()
                self.assertIsNotNone(environment)
                assert environment is not None
                self.assertEqual("native", environment["GIT_CONFIG_VALUE_2"])
                self.assertEqual("kept", environment["other"])
                self.assertEqual("", environment["GIT_CONFIG_VALUE_3"])
                self.assertIsNone(git_environment._inherited())

    @unittest.skipUnless(os.name == "nt", "Windows child environment")
    def test_install_once_and_keep_positional_environment(self):
        from tests import git_environment

        installed = subprocess.Popen.__init__
        git_environment.install()
        self.assertIs(subprocess.Popen.__init__, installed)
        self.assertEqual(inspect.signature(installed), inspect.signature(inspect.unwrap(installed)))
        args = ["git", "config", "--get", "probe.other"]
        env = dict(
            os.environ,
            GIT_CONFIG_COUNT="1",
            GIT_CONFIG_KEY_0="probe.other",
            GIT_CONFIG_VALUE_0="explicit",
        )
        with subprocess.Popen(
            args, -1, None, None, subprocess.PIPE, None, None, True, False, None, env
        ) as process:
            output, _ = process.communicate(timeout=10)
        self.assertEqual([b"explicit"], output.splitlines())
