"""Clipboard observations from synthetic metadata, without touching the clipboard."""

from __future__ import annotations

import subprocess
import unittest
from unittest import mock

from tests import browser_clipboard


class ClipboardObservationTests(unittest.TestCase):
    def test_observes_test_invocations_and_leaves_listing_and_other_commands_alone(self) -> None:
        direct = ["node", "node_modules/@playwright/test/cli.js", "test"]
        npx = ["node", "node_modules/npm/bin/npx-cli.js", "playwright", "test"]
        for command in (direct, npx):
            with self.subTest(command=command):
                self.assertTrue(browser_clipboard.observes(command))
                self.assertFalse(browser_clipboard.observes([*command, "--list"]))
        self.assertFalse(browser_clipboard.observes(["node", "node_modules/test/cli.js", "test"]))
        self.assertFalse(browser_clipboard.observes(["node", "npx-cli.js", "vitest", "test"]))

    def test_distinguishes_run_tree_other_tree_and_missing_or_reused_parent(self) -> None:
        table = {
            4: (1, "node.exe"),
            8: (4, "worker.exe"),
            12: (8, "browser.exe"),
            16: (1, "other.exe"),
            20: (16, "browser.exe"),
            24: (28, "browser.exe"),
            32: (36, "browser.exe"),
            36: (4, "worker.exe"),
        }
        times = {4: 100, 8: 110, 12: 120, 16: 90, 20: 130, 24: 112, 32: 113, 36: 114}
        cases = {12: "run-owned", 20: "external", 24: "unattributed", 32: "unattributed"}
        for owner, source in cases.items():
            with self.subTest(owner=owner):
                self.assertEqual(
                    browser_clipboard.origin(
                        owner, 4, root_start=100, snapshot=200, table=table, started=times.get
                    ),
                    source,
                )

    def test_multiple_or_unreadable_updates_cannot_be_attributed_to_the_current_owner(self) -> None:
        sample = browser_clipboard.Observation(20)
        owner = mock.Mock(side_effect=["run-owned", "external", "unattributed"])
        for sequence in (20, 21, 22, 23, 25, 0, 27):
            sample.sample(sequence, owner)
        self.assertEqual(owner.call_args_list, [mock.call(number) for number in (21, 22, 23)])
        self.assertEqual(sample.changes, {"run-owned": 1, "external": 1, "unattributed": 4})

    def test_owner_that_changes_during_lookup_cannot_be_attributed(self) -> None:
        windows = mock.Mock()
        windows.owner.side_effect = [(100, 8), (200, 12)]
        windows.now.return_value = 150
        windows.started.side_effect = {4: 100, 8: 110}.get
        with mock.patch.object(
            browser_clipboard, "process_table", return_value={4: (1, "node"), 8: (4, "browser")}
        ):
            self.assertEqual(browser_clipboard.identify(windows, 4, 100, 23), "unattributed")

    def test_run_preserves_child_failure_and_never_credits_unknown_or_external_ownership(
        self,
    ) -> None:
        cases = (
            (100, 100, "unattributed", 0, False, 0, "unchanged"),
            (0, 0, "unattributed", 0, False, 1, "unattributed=1"),
            (100, 101, "unattributed", 0, False, 1, "unattributed=1"),
            (100, 101, "external", 0, False, 1, "external=1"),
            (100, 101, "run-owned", 0, False, 1, "run-owned=1"),
            (100, 101, "run-owned", 9, False, 9, "run-owned=1"),
            (100, 101, "run-owned", 0, True, 0, "run-owned=1"),
        )
        for before, after, source, child_code, opt_in, code, message in cases:
            with (
                self.subTest(
                    before=before, after=after, source=source, child_code=child_code, opt_in=opt_in
                ),
                mock.patch.object(browser_clipboard, "WindowsClipboard") as clipboard,
                mock.patch.object(browser_clipboard.subprocess, "Popen") as launch,
                mock.patch.object(browser_clipboard, "identify", return_value=source),
            ):
                timeline = mock.Mock()
                timeline.attach_mock(clipboard.return_value.sequence, "sequence")
                timeline.attach_mock(launch, "launch")
                timeline.sequence.side_effect = [before, after, after]
                child = launch.return_value.__enter__.return_value
                child.wait.side_effect = [subprocess.TimeoutExpired("test", 0.05), child_code]
                env = {"VALKAMA_BROWSER_CLIPBOARD": "1"} if opt_in else {}
                said: list[str] = []
                self.assertEqual(
                    browser_clipboard.run(["playwright", "test"], env, said.append), code
                )
                self.assertEqual(timeline.mock_calls[0], mock.call.sequence())
                self.assertEqual(
                    timeline.mock_calls[-1], mock.call.launch().__exit__(None, None, None)
                )
                self.assertIn(message, said[0])
                if before == 0:
                    self.assertIn("check it manually", said[1])

    def test_interrupt_and_observation_failure_kill_the_child_before_context_exit(self) -> None:
        for fault in (KeyboardInterrupt(), OSError("read failure")):
            with (
                self.subTest(fault=type(fault)),
                mock.patch.object(browser_clipboard, "WindowsClipboard") as clipboard,
                mock.patch.object(browser_clipboard.subprocess, "Popen") as launch,
            ):
                process = launch.return_value
                child = process.__enter__.return_value
                if isinstance(fault, KeyboardInterrupt):
                    child.wait.side_effect = fault
                    clipboard.return_value.sequence.return_value = 100
                else:
                    child.wait.side_effect = subprocess.TimeoutExpired("test", 0.05)
                    clipboard.return_value.sequence.side_effect = [100, fault]
                said: list[str] = []
                with self.assertRaises(type(fault)):
                    browser_clipboard.run(["playwright", "test"], {}, said.append)
                self.assertEqual(process.mock_calls[-2], mock.call.__enter__().kill())
                self.assertFalse(said)


if __name__ == "__main__":
    unittest.main()
