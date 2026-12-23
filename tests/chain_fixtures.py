"""The steps, records and repositories the tests of `tests/record_chain.py` judge.

Which test modules a change reaches is a stand-in here, a table of paths to modules,
because the import graph the chain reads is this checkout's.
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
from collections.abc import Iterable, Sequence
from pathlib import Path
from unittest import mock

from tests import record_chain, run_record, test_run_record, unit_environment

#: The files of the repositories made up here.
NAMES_ONLY = ("DESIGN.md", "web")

#: A step as the record keeps it: name, command, directory under the tree, exit code, log.
Step = tuple[str, list[str], str, int, str]
TYPOS: Step = ("typos", ["C:/tools/typos.EXE"], "", 0, "")
SUBJECTS: Step = (
    "python-tests-commit_subjects.py",
    [sys.executable, "tests/commit_subjects.py"],
    "",
    0,
    "",
)
UNIT: Step = (
    "unit",
    [sys.executable, "-m", "unittest", "tests.test_app", "tests.test_docs"],
    "",
    0,
    "",
)
LINT: Step = ("npm-run-lint", ["C:/node/npm.CMD", "run", "lint"], "web", 0, "")
SPECS = "--specs=../tmp/specs.txt"
BROWSER: Step = (
    "browser-specs",
    ["C:/node/npm.CMD", "run", "test:browser:allowed", "--", SPECS],
    "web",
    0,
    "",
)
TYPECHECK: Step = ("npm-run-typecheck", ["C:/node/npm.CMD", "run", "typecheck"], "web", 0, "")
UI_SYSTEM: Step = (
    "npm-run-check-ui-system",
    ["C:/node/npm.CMD", "run", "check:ui-system"],
    "web",
    0,
    "",
)
LINT_TYPES: Step = ("npm-run-lint-types", ["C:/node/npm.CMD", "run", "lint:types"], "web", 0, "")
LINT_DEAD: Step = ("npm-run-lint-dead", ["C:/node/npm.CMD", "run", "lint:dead"], "web", 0, "")
BUILD: Step = ("npm-run-build", ["C:/node/npm.CMD", "run", "build"], "web", 0, "")
NPM_TEST: Step = ("npm-test", ["C:/node/npm.CMD", "test"], "web", 0, "")
FAILED_NPM_TEST: Step = ("npm-test", ["C:/node/npm.CMD", "test"], "web", 1, "")
#: The desktop package's own tests: the same words as the web's `npm test`, in `desktop/`.
DESKTOP_TEST: Step = ("desktop-test", ["C:/node/npm.CMD", "test"], "desktop", 0, "")
RUFF: Step = ("ruff", [sys.executable, "-m", "ruff", "check", "."], "", 0, "")
MYPY: Step = ("mypy", ["C:/env/mypy.exe"], "", 0, "")
VULTURE: Step = (
    "vulture",
    ["C:/env/vulture.exe", "server", "tests", "valkama.py", "--min-confidence", "60"],
    "",
    0,
    "",
)
SEMGREP: Step = ("semgrep", ["C:/env/semgrep.exe", "scan", "server", "valkama.py"], "", 0, "")
REPORT: Step = ("report", [sys.executable, "-m", "coverage", "report"], "", 0, "")
AUDIT: Step = (
    "audit",
    ["pwsh", "-NoProfile", "-File", "./.github/relkit.ps1", "audit", "--history"],
    "",
    0,
    "",
)
#: Every kind of step but the newest-only ones, as a full record holds them.
FULL = [TYPOS, SUBJECTS, AUDIT, UNIT, REPORT, LINT, BROWSER, RUFF, MYPY, VULTURE, SEMGREP]

#: The web package the chain reads: `test` runs lint, typecheck, check:ui-system and lint:dead,
#: and `lint` runs `lint:types` in turn; `build` is a script `test` does not run.
PACKAGE = {
    "scripts": {
        "test": (
            "npm run lint && npm run typecheck && npm run check:ui-system && npm run lint:dead"
        ),
        "lint": "npm run lint:types",
        "lint:types": "oxlint src",
        "lint:dead": "knip --no-progress",
        "typecheck": "vue-tsc --build",
        "check:ui-system": "node scripts/check-ui-system.mjs",
        "build": "vite build",
    }
}

#: Which test modules each path reaches, as `tests/affected.py` would say it.
REACHES = {
    "server/app.py": {"tests.test_app": "imports server.app"},
    "tests/test_app.py": {"tests.test_app": "changed: tests/test_app.py"},
    "docs/rules.md": {"tests.test_docs": "names docs/rules.md"},
    ".github/relkit.pin": {"tests.test_docs": "names .github/relkit.pin"},
}


def stand_in(_top: str) -> record_chain.Reach:
    def select(paths: list[str]) -> dict[str, str]:
        found: dict[str, str] = {}
        for path in paths:
            found.update(REACHES.get(path, {}))
        return found

    return record_chain.Reach(select, {"tests.test_app", "tests.test_docs"})


class ChainCase(test_run_record.TreeCase):
    def setUp(self) -> None:
        super().setUp()
        reach = mock.patch.object(record_chain, "reach_for", side_effect=stand_in)
        reach.start()
        self.addCleanup(reach.stop)

    def prepare(self) -> None:
        super().prepare()
        self.write("web/src/App.vue", "<template>one</template>\n")
        self.write("web/scripts/tokens.mjs", "const source = { file: 'DESIGN.md' }\n")
        self.write("web/package.json", json.dumps(PACKAGE, indent=2) + "\n")
        for spec in ("production-one", "production-two"):
            self.write(f"web/tests/browser/{spec}.spec.ts", f"test('{spec}')\n")
        self.write("DESIGN.md", "# Design\n")
        self.write("docs/rules.md", "rules\n")
        self.commit("feat: the web and the documents")
        self.git("-C", str(self.other), "merge", "-q", "main")
        self.specs(["production-one.spec.ts", "production-two.spec.ts"])

    def specs(self, names: Iterable[str], tree: Path | None = None) -> None:
        listed = (tree or self.repo) / "tmp" / "specs.txt"
        listed.parent.mkdir(parents=True, exist_ok=True)
        listed.write_text("".join(f"{name}\n" for name in names), encoding="utf-8")

    def record(self, run: str, steps: Sequence[Step], tree: Path | None = None) -> Path:
        """A record of `steps` made in `tree` as it is now, kept in its ignored `tmp/<run>`."""

        tree = tree or self.repo
        out = tree / "tmp" / run
        logs = out / "logs"
        logs.mkdir(parents=True, exist_ok=True)
        entries = []
        for name, argv, where, code, said in steps:
            started = run_record.now("microseconds")
            log = logs / f"{name}.log"
            log.write_bytes(said.encode("utf-8"))
            cwd = tree / where if where else tree
            entry = run_record.step(name, argv, cwd, log, code)
            if any(Path(word).name in {"unittest", "parallel.py", "affected.py"} for word in argv):
                entry["unit_mode"] = unit_environment.mode({})
            # The browser fixtures exercise legacy records as well as explicitly
            # timed attempts. Other steps model the runner's sequential attempts.
            if not any("test:browser" in word or "playwright" in word for word in argv):
                entry.update(started=started, finished=run_record.now("microseconds"))
            if lists := run_record.named_lists(argv, cwd):
                entry["lists"] = lists
            entries.append(entry)
        result = 0 if all(step[3] == 0 for step in steps) else 1
        return run_record.write(out, run_record.begin(tree, {}), entries, result)

    def judged(
        self, *records: Path, required: Sequence[str] = (), specs_out: Path | None = None
    ) -> tuple[int, str]:
        demands = [word for name in required for word in ("--require", name)]
        if specs_out is not None:
            demands += ["--specs-out", str(specs_out)]
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = run_record.main(
                ["check", *map(str, records), "--tree", str(self.repo), *demands]
            )
        return code, output.getvalue()

    def head(self, tree: Path | None = None) -> str:
        return self.git("-C", str(tree or self.repo), "rev-parse", "HEAD").strip()

    def change(self, path: str) -> str:
        """Commit a change of `path`, and give the commit the earlier record was made at."""

        made_at = self.head()
        self.write(path, (self.repo / path).read_text(encoding="utf-8") + "// changed\n")
        self.commit(f"test(web): change {path}")
        return made_at


#: A run of the whole suite as `run` keeps it, and the lines its runner's log ends with.
SUITE_PASSED = "3 spec files; clipboard specs left out: none\nSpecs not passed (0): none\n"
WHOLE: Step = (
    "browser-suite",
    ["C:/node/npm.CMD", "run", "test:browser:allowed"],
    "web",
    0,
    SUITE_PASSED,
)
ONE, TWO, THREE = (f"production-{name}.spec.ts" for name in ("one", "two", "three"))


def failed_suite(said: str) -> Step:
    return (WHOLE[0], WHOLE[1], WHOLE[2], 1, said)


class SuiteCase(ChainCase):
    """A suite of three specs, two helpers some of them import, the configuration and a helper
    it loads, a web unit test and a fixture."""

    def prepare(self) -> None:
        super().prepare()
        self.write(
            "web/playwright.config.ts",
            "import { appPort } from './tests/browser/browserRun.ts'\n"
            "const harness = `node vite.js --config tests/browser/vite.config.ts --port ${appPort}`\n",
        )
        self.write("web/tests/browser/browserRun.ts", "export const appPort = 4175\n")
        self.write("web/tests/browser/vite.config.ts", "export default {}\n")
        self.write("web/tests/browser/test.ts", "export const test = () => {}\n")
        self.write(
            "web/tests/browser/cardPage.ts",
            "import { test } from './test.ts'\nexport const card = test\n",
        )
        self.write("web/tests/browser/frames.ts", "export const frames = 1\n")
        self.write(
            f"web/tests/browser/{ONE}",
            "import { test } from './test.ts'\nimport { card } from './cardPage.ts'\n",
        )
        self.write(
            f"web/tests/browser/{TWO}",
            "import { card } from './cardPage.ts'\nimport { frames } from './frames'\n",
        )
        self.write(f"web/tests/browser/{THREE}", "import { test } from './test.ts'\n")
        self.write("web/tests/cardPage.test.ts", "import { card } from './browser/cardPage.ts'\n")
        self.write("web/tests/fixtures/server/card.json", "{}\n")
        self.commit("test(web): a suite of three specs")

    def targeted(self, run: str, names: Sequence[str], code: int = 0) -> Path:
        """A record of the tree as it is now with a run of the suite's runner over `names`."""

        self.specs(names)
        step: Step = (BROWSER[0], BROWSER[1], BROWSER[2], code, "")
        return self.record(run, [TYPOS, SUBJECTS, step])
