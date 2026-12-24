"""What the rules of `tests/record_chain.py` say this checkout's steps read, held to its files."""

from __future__ import annotations

import json
import posixpath
import re
import shutil
import unittest
from pathlib import Path

from server import processes
from tests import affected, record_chain, web_mentions

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / "desktop"
#: It reads the browser suite's files to see what they import, and the desktop app's to see what
#: they climb out of their package to.
READS_DIRECTORIES = ("desktop", "web/tests/browser")


class ThisCheckoutTests(unittest.TestCase):
    def test_the_reach_is_this_checkouts_import_graph_and_refuses_another_tree(self) -> None:
        reach = record_chain.reach_for(str(ROOT))
        # test_docs_lifecycle reads DESIGN.md by name, as every document at the top.
        self.assertIn("tests.test_docs_lifecycle", reach.reached(["DESIGN.md"]))
        # Both read every guide, by a path built from parts, and name none of them.
        self.assertLessEqual(
            {"tests.test_docs_lifecycle", "tests.test_docs_retired_words"},
            set(reach.reached(["docs/guides/new-thing.md"])),
        )
        # No test reads a source of the desktop app but the one that looks what each climbs to,
        # so one not named anywhere needs none of the others again.
        self.assertEqual(
            {__name__, *affected.WHOLE_TREE}, set(reach.reached(["desktop/new-thing.js"]))
        )
        with self.assertRaisesRegex(record_chain.ReachRefusedError, "that tree's own"):
            record_chain.reach_for(str(ROOT / "tmp"))

    def test_every_file_a_browser_source_climbs_out_of_web_to_is_one_the_browser_rule_reads(
        self,
    ) -> None:
        web = ROOT / "web"
        sources = [web / "playwright.config.ts", web / "vite.config.ts"]
        sources += sorted(path for path in (web / "tests" / "browser").rglob("*") if path.is_file())
        names = record_chain.Names(str(ROOT))
        config = (web / "playwright.config.ts").read_text(encoding="utf-8")
        # The configuration starts the real server in its first branch, the one with a store,
        # whose one project runs the `server-` specs; the other branch runs none of them.
        start, end = config.index("? defineConfig("), config.index(": defineConfig(")
        project = rf"name: 'server',\s+testMatch: /[^\n]*{re.escape(record_chain._SERVER_SPEC.pattern)}\$/"
        self.assertRegex(config[start:end], project)
        self.assertNotIn("server-", config[end:])
        found: dict[str, set[str]] = {}
        for source in sources:
            text = source.read_text(encoding="utf-8")
            for climb in re.finditer(r"(?:\.\./)+[\w.][\w./-]*", text):
                target = (source.parent / climb[0]).resolve()
                if target.is_relative_to(web) or not target.is_relative_to(ROOT):
                    continue
                path = target.relative_to(ROOT).as_posix()
                in_store = source.name == "playwright.config.ts" and start < climb.start() < end
                found.setdefault(path, set()).add("with a store" if in_store else source.name)
        self.assertEqual(
            {"with a store"}, found.get("tests/bundle_server.py"), "the configuration starts it"
        )
        self.assertIn(record_chain.BROWSER_READS[0], found, "a production spec renders it")
        for path, named_by in found.items():
            with self.subTest(path=path, sources=sorted(named_by)):
                read = record_chain.reads(record_chain.BROWSER, path, names)
                self.assertTrue(read or not record_chain.placed(path))
                # What only the server reads is named by nothing but what runs on it.
                if record_chain.serves(path):
                    others = {name for name in named_by if name != "with a store"}
                    self.assertTrue(all(map(record_chain.is_server_spec, others)), others)

    def test_every_file_a_desktop_source_climbs_out_of_desktop_to_is_one_the_desktop_rule_reads(
        self,
    ) -> None:
        # A module or test there reads outside its package as `path.join(__dirname, '..', ...)`,
        # and the package's build names a file outside it as a `../` path; other `../` text in
        # a test is a request it makes up, not a read.
        joined = re.compile(r"path\.join\(\s*__dirname,\s*'\.\.'((?:,\s*'[^']+')+)\s*\)")
        tracked = record_chain._git(str(ROOT), "ls-files", "-z", "--", "desktop")
        names = record_chain.Names(str(ROOT))
        found: dict[str, set[str]] = {}
        for source in tracked:
            text = (ROOT / source).read_text(encoding="utf-8")
            climbs = [
                "/".join(["..", *re.findall(r"'([^']+)'", parts[1])])
                for parts in joined.finditer(text)
            ]
            if source == "desktop/package.json":
                climbs += re.findall(r"(?:\.\./)+[\w.][\w./-]*", text)
            for climb in climbs:
                path = (DESKTOP / climb).resolve().relative_to(ROOT).as_posix()
                found.setdefault(path, set()).add(source)
        self.assertLessEqual(
            {
                "tests/fixtures/folder-samples.json",
                "tests/fixtures/scheme-command-samples.json",
                "web/tests/fixtures/custom-command-samples.json",
                "windows/valkama.ico",
            },
            set(found),
            "three tests read their fixtures and the build and the source run name the icon",
        )
        for path, named_by in found.items():
            with self.subTest(path=path, sources=sorted(named_by)):
                self.assertTrue((ROOT / path).is_file(), "a climb names a tracked file")
                self.assertTrue(record_chain.reads(record_chain.DESKTOP, path, names))
        # The controls: the rule reads its own package whole, and not a fixture beside those.
        self.assertTrue(record_chain.reads(record_chain.DESKTOP, "desktop/build/x.nsh", names))
        self.assertFalse(
            record_chain.reads(record_chain.DESKTOP, "tests/fixtures/other.json", names)
        )

    def test_every_import_of_a_file_of_web_tests_is_a_name_the_spec_reach_follows(self) -> None:
        # An independent reading of an import: a statement's relative specifier, or a dynamic
        # import's, and the module it resolves to. Text that only quotes an import is no import.
        relative = r"""['"](\.{1,2}/[^'"]+)['"]"""
        statement = re.compile(
            rf"^[ \t]*(?:(?:(?:import|export)\b[^'\"\n]*?|\}})[ \t]*\bfrom|import)[ \t]*{relative}",
            re.MULTILINE,
        )
        dynamic = re.compile(rf"\bimport\(\s*{relative}\s*\)")
        tracked = set(record_chain._git(str(ROOT), "ls-files", "-z", "--", "web"))
        reach = record_chain.SpecReach(str(ROOT))
        edges = 0
        for source in sorted(tracked):
            if not source.startswith(record_chain.WEB_TESTS) or not source.endswith(
                (".ts", ".mts")
            ):
                continue
            text = (ROOT / source).read_text(encoding="utf-8")
            for named in statement.findall(text) + dynamic.findall(text):
                base = posixpath.normpath(posixpath.join(posixpath.dirname(source), named))
                target = next(
                    (f for f in (base, f"{base}.ts", f"{base}.mts") if f in tracked), None
                )
                with self.subTest(source=source, specifier=named):
                    self.assertIsNotNone(target, f"{source} imports {named}, no tracked file")
                if target is None or not target.startswith(record_chain.WEB_TESTS):
                    continue
                edges += 1
                with self.subTest(source=source, target=target):
                    self.assertIn(source, reach.namers(target))
        self.assertGreater(edges, 1000, "the suite's sources import one another by relative paths")

    def test_what_the_configuration_and_the_runner_load_reaches_every_spec(self) -> None:
        reach = record_chain.SpecReach(str(ROOT))
        # What `web/playwright.config.ts` and `allowedRun.ts` import or name.
        loaded = [
            "browserRun.ts",
            "clipboardSpecs.ts",
            "serverStore.ts",
            "timedChecks.ts",
            "keptShots.setup.ts",
            "servedApp.setup.ts",
            "lockHolderReporter.ts",
            "vite.config.ts",
            "runSummary.ts",
            "allowedRun.ts",
            "../heavyLock.ts",
        ]
        for name in loaded:
            path = posixpath.normpath(record_chain.SUITE + name)
            with self.subTest(path=path):
                self.assertIsInstance(reach.reach(path), str)
        # The controls: a spec is an input of itself alone, and a page helper of the specs
        # that import it.
        spec = "production-card-notes.spec.ts"
        self.assertEqual({spec: "changed"}, reach.reach(record_chain.SUITE + spec))
        helper = reach.reach(record_chain.SUITE + "cardNotesPage.ts")
        if not isinstance(helper, dict):
            self.fail(f"cardNotesPage.ts reaches every spec through {helper}")
        self.assertIn(spec, helper)
        self.assertLess(len(helper), 10)

    def test_what_the_harness_page_loads_reaches_the_specs_that_open_it(self) -> None:
        reach = record_chain.SpecReach(str(ROOT))
        tracked = record_chain._git(str(ROOT), "ls-files", "-z", "--", record_chain.SUITE)
        specs = {path for path in tracked if record_chain.is_spec(path)}
        opened = reach.reach(record_chain.SUITE + "harness.ts")
        if not isinstance(opened, dict):
            self.fail(f"harness.ts reaches every spec through {opened}")
        # A spec that names the page in what it runs opens it, whatever project runs it.
        named = {
            path
            for path in specs
            if "/harness.html"
            in web_mentions.readable(path, (ROOT / path).read_text(encoding="utf-8"))
        }
        self.assertGreater(len(named), 20)
        reached = {record_chain.SUITE + name for name in opened}
        self.assertLessEqual(named, reached)
        self.assertLess(len(reached), len(specs) / 4)
        # A served board's answers are read by the page and by the board's specs, and by no other.
        board = reach.reach(record_chain.SUITE + "boardBackend.ts")
        if not isinstance(board, dict):
            self.fail(f"boardBackend.ts reaches every spec through {board}")
        self.assertLess(set(opened), set(board))
        self.assertIn("production-board-cells.spec.ts", board)
        self.assertNotIn("production-alerts.spec.ts", board)

    def test_every_tracked_path_is_placed_or_listed_as_an_input_of_every_step(self) -> None:
        def declared(path: str) -> bool:
            top, nested, _ = path.partition("/")
            return record_chain.placed(path) or top + ("/" if nested else "") in (
                record_chain.EVERY_STEP
            )

        tracked = record_chain._git(str(ROOT), "ls-files", "-z")
        self.assertGreater(len(tracked), 100)
        self.assertEqual([], [path for path in tracked if not declared(path)])
        tops = {path.split("/", 1)[0] + ("/" if "/" in path else "") for path in tracked}
        for name in record_chain.EVERY_STEP:
            with self.subTest(name=name):
                self.assertIn(name, tops, "an entry no tracked path has is stale")
                self.assertFalse(record_chain.placed(name.rstrip("/") + "/x"))
        # The controls: a new top-level directory or file is neither.
        self.assertFalse(declared("newtop/file.txt"))
        self.assertFalse(declared("NEWFILE"))

    def test_every_file_the_served_server_reads_beside_it_is_one_the_browser_rule_reads(
        self,
    ) -> None:
        from server.ops import toast, tray

        names = record_chain.Names(str(ROOT))
        found = [*tray.assets(str(ROOT)), *toast.assets(str(ROOT))]
        self.assertEqual(4, len(found))
        for full in found:
            path = Path(full).relative_to(ROOT).as_posix()
            with self.subTest(path=path):
                self.assertTrue(record_chain.placed(path))
                self.assertTrue(record_chain.reads(record_chain.BROWSER, path, names))
                self.assertTrue(record_chain.serves(path), "only the real server reads it")

    def test_the_unit_tests_of_the_web_are_known_to_run_whole(self) -> None:
        for words in (["test"], ["run", "test:unit"]):
            entry = {"argv": ["npm", *words], "cwd": str(ROOT / "web")}
            self.assertEqual(record_chain._Vitest("all"), record_chain._vitest(entry, str(ROOT)))

    def test_nothing_a_browser_run_loads_names_the_settings_of_a_linter_or_vitest(self) -> None:
        reach = record_chain.SpecReach(str(ROOT))
        tracked = record_chain._git(str(ROOT), "ls-files", "-z", "--", "web")
        settings = [path for path in tracked if record_chain.TOOL_SETTINGS.fullmatch(path)]
        self.assertLessEqual({"web/eslint.config.ts", "web/vitest.config.ts"}, set(settings))
        for path in settings:
            with self.subTest(path=path):
                self.assertIsNone(reach.settings_reader(path))
        # The control: the same question about what the configuration and the app do load.
        self.assertTrue(reach.settings_reader("web/vite.config.ts"))
        self.assertTrue(reach.settings_reader("web/src/shared/lib/uiSystem.ts"))

    def test_every_script_a_browser_source_starts_is_one_whose_change_reaches_the_run(self) -> None:
        reach = record_chain.SpecReach(str(ROOT))
        found = set()
        for path in record_chain._git(str(ROOT), "ls-files", "-z", "--", "web/tests", "web/*.ts"):
            if path != "web/playwright.config.ts" and not reach.reach(path):
                continue
            text = web_mentions.readable(path, (ROOT / path).read_text(encoding="utf-8"))
            found.update(re.findall(r"\bnpm run ([\w:-]+)", text))
        self.assertIn("build", found, "the configuration builds the bundle the real server serves")
        self.assertLessEqual(found, set(record_chain.BROWSER_SCRIPTS))
        scripts = json.loads((ROOT / record_chain.WEB_PACKAGE).read_text(encoding="utf-8"))[
            "scripts"
        ]
        self.assertLessEqual(set(record_chain.BROWSER_SCRIPTS), set(scripts))

    def test_the_token_check_reads_no_file_but_those_the_rule_lists(self) -> None:
        node = shutil.which("node")
        if node is None:
            self.skipTest("no node here")

        def checked(allowed: tuple[str, ...]) -> int:
            # Node refuses the script any file it is not given.
            given = [f"--allow-fs-read={ROOT / path}" for path in allowed]
            script = "scripts/sync-tokens.mjs"
            command = [node, "--permission", *given, script, "--check"]
            return processes.run_text(command, cwd=str(ROOT / "web")).returncode

        scripts = json.loads((ROOT / record_chain.WEB_PACKAGE).read_text(encoding="utf-8"))[
            "scripts"
        ]
        self.assertEqual("node scripts/sync-tokens.mjs --check", scripts["check:tokens"])
        reads = record_chain.TOKEN_READS
        self.assertEqual(0, checked(reads))
        for path in reads:
            if path not in (record_chain.WEB_PACKAGE, "web/scripts/sync-tokens.mjs"):
                with self.subTest(path=path):
                    self.assertEqual(1, checked(tuple(name for name in reads if name != path)))


if __name__ == "__main__":
    unittest.main()
