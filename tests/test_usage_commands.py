"""The command dictionary on made-up commands: each names its class and its program.

Every command here is invented. The expectations are the dictionary's rules: the first
link of a command that runs something, assignments, shell setup and directory changes
skipped, wrappers seen through, a launcher's subcommand deciding the class and the name it
launches being the program.
"""

from __future__ import annotations

import unittest

from server.telemetry import usage_commands as commands
from server.telemetry.usage_commands import (
    BUILD,
    FILE,
    LINT,
    NETWORK,
    OTHER,
    PACKAGE,
    PROCESS,
    READ,
    SCRIPT,
    SEARCH,
    SERVICE,
    SHELL,
    TEST,
    VCS,
    WAIT,
)

#: A command, and the class and program the dictionary gives it.
CASES: list[tuple[str, tuple[str, str | None]]] = [
    # The first link that runs something; directory changes and setup are skipped.
    ("cd x && npm test", (TEST, "npm")),
    ("Set-Location C:/x; git log", (VCS, "git")),
    ("pushd src && make all", (BUILD, "make")),
    ("set -e; export A=1; python x.py", (SCRIPT, "x")),
    ("Set-StrictMode -Version Latest; Get-ChildItem", (SEARCH, "get-childitem")),
    ("# look first\nls -la", (SEARCH, "ls")),
    # Assignments, with what a PowerShell assignment pipes on.
    ("FOO=1 git status", (VCS, "git")),
    ("$p='C:/a/b.md'; Get-Content $p | ConvertFrom-Json", (READ, "get-content")),
    ("$x = Get-Content f | ConvertFrom-Json", (OTHER, None)),
    # Separators inside quotes separate nothing.
    ('rg -n "a|b" src', (SEARCH, "rg")),
    ('git commit -m "a && b; c"', (VCS, "git")),
    # Wrappers are seen through, but a timeout around a waiting shell loop waits.
    ("timeout 60 pytest -q", (TEST, "pytest")),
    ('timeout 170 bash -c "until test -f done; do sleep 5; done"', (WAIT, "timeout")),
    ("env A=1 nice -n 5 cargo build", (BUILD, "cargo")),
    ("nohup node server.js", (SCRIPT, "server")),
    # Waiting and processes.
    ("until test -f x; do sleep 5; done", (WAIT, "until")),
    ("while true; do sleep 1; done", (WAIT, "while")),
    ("sleep 30", (WAIT, "sleep")),
    ("Start-Sleep -Seconds 5", (WAIT, "start-sleep")),
    ("Wait-Process -Id 4", (WAIT, "wait-process")),
    ("kill 1234", (PROCESS, "kill")),
    ("Get-Process -Name x", (PROCESS, "get-process")),
    # An interpreter's program is the name it launches.
    ("python x.py --flag", (SCRIPT, "x")),
    ("node tools/build-site.mjs", (SCRIPT, "build-site")),
    ("python -m pytest -q tests", (TEST, "pytest")),
    ('& "C:/Python315/python.exe" -m pytest', (TEST, "pytest")),
    ("python -X utf8 -m ruff check .", (LINT, "ruff")),
    ("python -m made_up_module", (SCRIPT, "made_up_module")),
    ('python -c "print(1)"', (SCRIPT, None)),
    # A launcher's subcommand decides the class; npx, uvx and uv run launch the program.
    ("npm run build", (BUILD, "npm")),
    ("npm install", (PACKAGE, "npm")),
    ("pnpm exec vitest run", (TEST, "pnpm")),
    ("npx eslint src", (LINT, "eslint")),
    ("uvx ruff format .", (LINT, "ruff")),
    ("uv run pytest", (TEST, "pytest")),
    ("pip install made-up-package", (PACKAGE, "pip")),
    # The other classes, one of each.
    ("cat notes.txt", (READ, "cat")),
    ("mkdir -p out", (FILE, "mkdir")),
    ("Remove-Item -Recurse out", (FILE, "remove-item")),
    ("echo hello", (SHELL, "echo")),
    ("docker ps", (SERVICE, "docker")),
    ("curl -s https://example.invalid/", (NETWORK, "curl")),
    ("tsc -p .", (BUILD, "tsc")),
    ("mypy server", (LINT, "mypy")),
    ("vitest run", (TEST, "vitest")),
    # A program by its path, without extension; a name the pattern refuses has none.
    ("/opt/made-up/bin/frobnicate.sh --all", (OTHER, "frobnicate")),
    ("C:/x/" + "y" * 40 + ".exe", (OTHER, None)),
    ("./9lives", (OTHER, None)),
    ("", (OTHER, None)),
]


class DictionaryTest(unittest.TestCase):
    def test_each_made_up_command_has_its_class_and_program(self) -> None:
        for script, expected in CASES:
            with self.subTest(script=script):
                self.assertEqual(commands.classify(script), expected)

    def test_every_class_is_in_the_closed_set_and_every_program_passes_its_pattern(
        self,
    ) -> None:
        classes = {commands.classify(script)[0] for script, _expected in CASES}
        self.assertEqual(len(classes), len(commands.CLASSES))
        self.assertLessEqual(classes, set(commands.CLASSES))
        for script, _expected in CASES:
            program = commands.classify(script)[1]
            if program is not None:
                self.assertRegex(program, r"\A[a-z][a-z0-9_+-]{0,31}\Z")

    def test_a_shell_call_reads_its_script_and_an_argv_is_one_command(self) -> None:
        for argv, expected in [
            (["bash", "-lc", "git status && ls"], (VCS, "git")),
            (
                ["pwsh", "-NoProfile", "-Command", "Get-ChildItem -Recurse"],
                (SEARCH, "get-childitem"),
            ),
            (["rg", "-n", "a b", "src"], (SEARCH, "rg")),
            (["python", "-m", "pytest"], (TEST, "pytest")),
        ]:
            with self.subTest(argv=argv):
                self.assertEqual(commands.classify(commands.codex_script(argv)), expected)

    def test_the_program_of_a_hook_command_follows_the_same_rule(self) -> None:
        self.assertEqual(
            commands.program("python C:/hooks/made_up_guard.py --stop"), "made_up_guard"
        )
        self.assertEqual(commands.program("node hooks/notify.js"), "notify")
        self.assertIsNone(commands.program(None))


if __name__ == "__main__":
    unittest.main()
