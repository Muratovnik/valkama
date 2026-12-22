"""Which shell lines are one check whose exit status is that check's own."""

from __future__ import annotations

import os
import unittest

from server.hooks.check_command import recognise

ROOT = os.path.abspath(os.sep + "work")


def read(line: str, *, powershell: bool = False, moved: bool = False) -> tuple[str, str] | None:
    found = recognise(line, ROOT, powershell=powershell, moved=moved)
    return None if found is None else (" ".join(found[0]), os.path.relpath(found[1], ROOT))


class CheckCommandTests(unittest.TestCase):
    def test_the_check_is_found_behind_the_wrappers_agents_use(self) -> None:
        gate = "heavy-gate run --kind tests --want 4 '--' heavy-gate quiet '--' "
        record = "python tests/run_record.py run --out tmp/rec "
        cases = {
            "python -m unittest": "python -m unittest",
            "python3 -m unittest discover -s tools -p 'test_*.py'": (
                "python -m unittest discover -s tools -p test_*.py"
            ),
            gate + ".venv/Scripts/python.exe -B -m unittest tests.test_x": (
                "python -m unittest tests.test_x"
            ),
            "python -B tools/check.py": "python tools/check.py",
            "python tools/workbench.py check --docs": "python tools/workbench.py check --docs",
            "python tests/isolated.py gates": "python tests/isolated.py gates",
            "python tests/affected.py 1a2b3c~1..HEAD": "python tests/affected.py 1a2b3c~1..HEAD",
            record + "-- typos": "typos",
            "python tests/run_record.py check tmp/rec --require typos": (
                "python tests/run_record.py check tmp/rec --require typos"
            ),
            "npm run test:unit:files -- tests/a.test.ts": (
                "npm run test:unit:files -- tests/a.test.ts"
            ),
            "python ../tests/heavy_gate.py run --kind browser -- npx playwright test a.spec.ts"
            " '--workers={k}'": "playwright test a.spec.ts --workers={k}",
            "timeout 600 npm test > tmp/log 2>&1": "npm test",
            "HEAVY_GATE_WAIT=1 pytest -q tests/test_x.py::test_a": (
                "pytest -q tests/test_x.py::test_a"
            ),
            'export PATH="/opt/venv/bin:$PATH" && ruff check .': "ruff check .",
            'pwsh -NoProfile -Command "python -m unittest tests.test_x"': (
                "python -m unittest tests.test_x"
            ),
        }
        for line, check in cases.items():
            with self.subTest(line):
                self.assertEqual((check, "."), read(line))

    def test_the_directory_is_the_one_the_check_ran_in(self) -> None:
        web = (os.path.join(ROOT, "web")).replace("\\", "/")
        for line in (
            f"cd {web} && npm test",
            f'cd "{web}" && npm test',
            "cd web && npm test",
            "npm --prefix web test",
            "python tests/run_record.py run --out tmp/rec --cwd web -- npm test",
        ):
            with self.subTest(line):
                self.assertEqual(("npm test", "web"), read(line))
        tree = f"python tests/run_record.py check tmp/rec --tree {web}"
        self.assertEqual((tree, "web"), read(tree))
        # The client may have reported `web` already, and `web/web` is another place.
        self.assertIsNone(read("cd web && npm test", moved=True))
        self.assertEqual(("npm test", "web"), read(f"cd {web} && npm test", moved=True))
        self.assertEqual(("npm test", "."), read("npm test", moved=True))

    def test_powershell_is_read_by_its_own_rules(self) -> None:
        for line in (
            "& '.venv/Scripts/python.exe' -m unittest tests.test_x",
            "$env:HEAVY_GATE_WAIT='1'; heavy-gate quiet '--' python -m unittest tests.test_x",
            '$env:PATH="$PWD\\.venv\\Scripts;$env:PATH"; python -m unittest tests.test_x',
            "python -m unittest tests.test_x 2>&1",
        ):
            with self.subTest(line):
                self.assertEqual(
                    ("python -m unittest tests.test_x", "."), read(line, powershell=True)
                )
        self.assertEqual(
            ("npm test", os.path.join("a", "web")),
            read("Set-Location -LiteralPath a; Set-Location web; npm test", powershell=True),
        )
        for line in (
            "npm test &",
            "npm test 2>&1 &",
            "npm test; & notepad",
            "npm test | Select-Object -Last 5",
            "npm test; exit 0",
            "npm test; $LASTEXITCODE",
            "$files = git diff --name-only; ruff check $files",
            'pytest -k "a\u201d; exit 0 #"',
            "npm test\nexit 0",
        ):
            with self.subTest(line):
                self.assertIsNone(read(line, powershell=True))

    def test_a_status_that_is_not_the_checks_own_is_no_check(self) -> None:
        for line in (
            "npm test | tail -5",
            "npm test 2>&1 | tail -5",
            "npm test; echo done",
            "npm test; true",
            "npm test || true",
            "npm test && echo passed",
            "npm test &",
            "npm test 2>&1 &",
            "npm test > log &",
            "! npm test",
            "(npm test)",
            "npm test\ntrue",
            "false && npm test",
            "npm test --if-present",
            "ls && npm test",
            "$(npm test)",
            "npm test `true`",
            'npm run lint -- "$(rm list)"',
            "bash -c 'npm test; true'",
            "bash -c 'npm test' && true",
            'pwsh -Command "npm test; exit 0"',
            "nohup npm test",
            "wrapper -- npm test",
            "heavy-gate run --unknown -- npm test",
            "heavy-gate run --kind tests npm test",
            "heavy-gate run --kind tests -- wrapper npm test",
            'pytest "$TARGET"',
        ):
            with self.subTest(line):
                self.assertIsNone(read(line))

    def test_a_run_that_lists_describes_rewrites_or_forgives_is_no_check(self) -> None:
        for line in (
            "python -m unittest --help",
            "python -m unittest -h",
            "python -c 'import unittest'",
            "python -O -m unittest",
            "pytest --collect-only",
            "pytest --co -q",
            "pytest --version",
            "ruff check --fix .",
            "ruff check --exit-zero .",
            "ruff format .",
            "typos --write-changes",
            "npx playwright test --list",
            "npx playwright test --update-snapshots",
            "npx vitest run --passWithNoTests",
            "npx vitest",
            "npm run lint:fix",
            "npm run test:watch",
            "npm run build",
            "npm run test:unit -- --list",
            "python tests/affected.py HEAD~1..HEAD --list --why",
            "python tests/isolated.py serve",
            "python tests/run_record.py check --help",
            "python tools/deploy.py --check-in",
            "cargo test --no-run",
            "git diff --check",
        ):
            with self.subTest(line):
                self.assertIsNone(read(line))

    def test_a_line_that_may_carry_a_secret_is_not_kept(self) -> None:
        for line in (
            "npm test -- --token=made-up",
            "npm test -- --api-key made-up",
            "npm test -- PASSWORD=made-up",
            "npm test -- https://user:made-up@example.org",
            "SERVICE_TOKEN=made-up npm test",
        ):
            with self.subTest(line):
                self.assertIsNone(read(line))
        self.assertEqual(("pytest -k token", "."), read("pytest -k token"))


if __name__ == "__main__":
    unittest.main()
