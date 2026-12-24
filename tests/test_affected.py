"""`tests/affected.py`: which test modules a change reaches.

The small graphs below are written by hand, so each rule is seen alone. The
cases on history are changes whose targeted runs, chosen by hand, left a module
that imports the changed code red for the next change to find.
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from collections.abc import Mapping
from pathlib import Path
from typing import ClassVar
from unittest import mock

import grimp

import tests
from server import processes
from tests import affected, record_chain

#: The paths of the changes made up here.
NAMES_ONLY = ("README.md", "web/tests")


def graph(imports: Mapping[str, tuple[str, ...]], *modules: str) -> grimp.ImportGraph:
    """A graph of `importer: (imported, ...)`, with `modules` that import nothing."""

    built = grimp.ImportGraph()
    for module in modules:
        built.add_module(module)
    for importer, imported in imports.items():
        built.add_module(importer)
        for target in imported:
            built.add_import(importer=importer, imported=target)
    return built


def chosen(changed: list[str], built: grimp.ImportGraph, sources: Mapping[str, str] | None = None):
    return set(affected.select(changed, built, sources or {}))


class ImportsTest(unittest.TestCase):
    GRAPH: ClassVar[dict[str, tuple[str, ...]]] = {
        "tests.test_direct": ("server.alpha",),
        "tests.helper": ("server.alpha",),
        "tests.test_through_a_helper": ("tests.helper",),
        "server.beta": ("server.alpha",),
        "tests.test_through_the_server": ("server.beta",),
        "tests.test_elsewhere": ("server.gamma",),
        "tests.test_a_submodule": ("server.pkg.inner",),
    }

    def setUp(self) -> None:
        self.graph = graph(self.GRAPH, "server.alpha", "server.gamma", "server.pkg")

    def test_a_module_reaches_its_importers_however_far_up_they_are(self) -> None:
        self.assertEqual(
            {"tests.test_direct", "tests.test_through_a_helper", "tests.test_through_the_server"},
            chosen(["server/alpha.py"], self.graph) - set(affected.SURFACES),
        )

    def test_only_test_modules_are_named_never_a_helper_they_import(self) -> None:
        self.assertNotIn("tests.helper", chosen(["server/alpha.py"], self.graph))

    def test_a_changed_test_module_and_a_changed_helper_reach_what_imports_them(self) -> None:
        self.assertEqual({"tests.test_direct"}, chosen(["tests/test_direct.py"], self.graph))
        self.assertEqual({"tests.test_through_a_helper"}, chosen(["tests/helper.py"], self.graph))

    def test_a_package_init_reaches_whatever_imports_a_module_under_it(self) -> None:
        # Every import of `server.pkg.inner` runs `server/pkg/__init__.py` first.
        self.assertIn("tests.test_a_submodule", chosen(["server/pkg/__init__.py"], self.graph))

    def test_a_module_reaches_nothing_that_does_not_import_it(self) -> None:
        self.assertNotIn("tests.test_elsewhere", chosen(["server/alpha.py"], self.graph))


class NamedFilesTest(unittest.TestCase):
    """A test that reads a file names it; how the suite's tests spell that name."""

    def setUp(self) -> None:
        self.graph = graph(
            {"tests.test_imports_the_reader": ("tests.reader",)},
            "tests.test_doc",
            "tests.test_joined",
            "tests.test_split",
            "tests.test_folder",
            "tests.test_unrelated",
            "tests.reader",
        )

    def selected(self, path: str, sources: Mapping[str, str]) -> set[str]:
        return chosen([path], self.graph, sources)

    def test_a_document_is_named_by_its_repository_path(self) -> None:
        sources = {
            "tests/test_doc.py": '"""Each answer is the one docs/contract.md states."""\n',
            "tests/test_unrelated.py": 'NAME = "docs/contract.md.orig"\n',
        }
        self.assertEqual({"tests.test_doc"}, self.selected("docs/contract.md", sources))

    def test_a_file_is_named_by_a_string_that_ends_in_its_name(self) -> None:
        sources = {
            "tests/test_joined.py": 'SKILL = ROOT / "server" / "skill" / "app"\n'
            'BODY = (SKILL / "SKILL.md").read_text()\n',
            "tests/test_split.py": 'open(os.path.join(ROOT, "server", "skill", "app", "SKILL.md"))\n',
            "tests/test_unrelated.py": "# reads the skill's SKILL\n",
        }
        self.assertEqual(
            {"tests.test_joined", "tests.test_split"},
            self.selected("server/skill/app/SKILL.md", sources) - set(affected.SURFACES),
        )

    def test_a_file_read_with_its_whole_directory_is_named_by_the_directory(self) -> None:
        sources = {
            "tests/test_folder.py": 'FIXTURES = ROOT / "web" / "tests" / "fixtures" / "server"\n',
            "tests/test_unrelated.py": 'FIXTURES = ROOT / "web" / "tests"\n',
        }
        self.assertEqual(
            {"tests.test_folder"},
            self.selected("web/tests/fixtures/server/card.json", sources),
        )

    def test_a_helper_that_names_a_file_reaches_the_tests_that_import_it(self) -> None:
        sources = {"tests/reader.py": 'DUMP = HERE / "fixtures" / "schema-8.sql"\n'}
        self.assertEqual(
            {"tests.test_imports_the_reader"},
            self.selected("tests/fixtures/schema-8.sql", sources),
        )

    def test_a_path_a_module_says_it_only_names_reaches_neither_it_nor_its_importers(self) -> None:
        writes = 'NAMES_ONLY = ("README.md", "web/tests")\n(place / "README.md").write_text("web/tests/browser")\n'
        sources = {
            "tests/reader.py": writes,
            "tests/test_doc.py": 'TEXT = (ROOT / "README.md").read_text()\n',
        }
        self.assertEqual({"tests.test_doc"}, self.selected("README.md", sources))
        self.assertEqual(set(), self.selected("web/tests/browser/a.spec.ts", sources))
        # The controls: the same text without the declaration, and a file of that name elsewhere.
        named = {"tests/reader.py": writes.split("\n", 1)[1]}
        importer = {"tests.test_imports_the_reader"}
        self.assertEqual(importer, self.selected("README.md", named))
        self.assertEqual(importer, self.selected("web/tests/browser/a.spec.ts", named))
        self.assertEqual(importer, self.selected("lib/README.md", {"tests/reader.py": writes}))
        with self.assertRaisesRegex(affected.DeclarationError, "^tests/reader.py: NAMES_ONLY"):
            self.selected("README.md", {"tests/reader.py": 'NAMES_ONLY = ("README.md")\n'})

    def test_a_python_file_outside_the_graph_is_named_too(self) -> None:
        # `valkama.py` and the fixture scripts a test runs are no module of the graph.
        sources = {"tests/test_doc.py": 'subprocess.run([sys.executable, ROOT / "valkama.py"])\n'}
        self.assertEqual({"tests.test_doc"}, self.selected("valkama.py", sources))

    def test_a_python_file_outside_the_graph_is_reached_by_its_import(self) -> None:
        for text, taken in (
            ("from windows import release\n", True),
            ("from windows import make_icon, release as made\n", True),
            ("import windows.release\n", True),
            ("from windows import released\n", False),
            ("from windows import make_icon\n", False),
        ):
            with self.subTest(text=text):
                self.assertEqual(
                    {"tests.test_doc"} if taken else set(),
                    self.selected("windows/release.py", {"tests/test_doc.py": text}),
                )


class DeclaredDirectoriesTest(unittest.TestCase):
    """A test that reads a directory whole declares it, and so names every file under it."""

    def setUp(self) -> None:
        self.graph = graph(
            {"tests.test_imports_the_reader": ("tests.reader",)},
            "tests.test_folder",
            "tests.test_unrelated",
            "tests.reader",
            "server.alpha",
        )
        self.sources = {
            "tests/test_folder.py": 'DOCS = ROOT / "docs"\nREADS_DIRECTORIES = ("docs",)\n',
            "tests/reader.py": 'READS_DIRECTORIES: tuple[str, ...] = ("server",)\n',
            "tests/test_unrelated.py": 'DOCS = ROOT / "docs"\n',
        }

    def selected(self, path: str) -> set[str]:
        return chosen([path], self.graph, self.sources) - set(affected.SURFACES)

    def test_a_file_at_any_depth_of_a_declared_directory_reaches_its_reader(self) -> None:
        for path in ("docs/guides/new-thing.md", "docs/top.md", "docs/a/b/c.json"):
            with self.subTest(path=path):
                self.assertEqual({"tests.test_folder"}, self.selected(path))
        reasons = affected.select(["docs/guides/new-thing.md"], self.graph, self.sources)
        self.assertEqual(
            "reads all of docs, docs/guides/new-thing.md among it", reasons["tests.test_folder"]
        )

    def test_a_directory_whose_name_begins_with_a_declared_one_is_not_under_it(self) -> None:
        self.assertEqual(set(), self.selected("docs-old/guide.md"))
        self.assertEqual(set(), self.selected("web/docs/guide.md"))

    def test_a_helper_that_declares_a_directory_reaches_the_tests_that_import_it(self) -> None:
        # A module of the graph is reached too: a reader of every server file
        # reads one that no test imports.
        self.assertEqual({"tests.test_imports_the_reader"}, self.selected("server/alpha.py"))

    def test_the_declaration_is_read_from_the_text_and_must_be_literal(self) -> None:
        self.assertEqual((), affected.declared_directories('# READS_DIRECTORIES = ("docs",)\n'))
        self.assertEqual(
            ("docs", "web/dist"),
            affected.declared_directories('READS_DIRECTORIES = ("docs", "web/dist")\n'),
        )
        for text in (
            'READS_DIRECTORIES = ("docs" + "/x",)\n',
            'READS_DIRECTORIES = "docs"\n',
            # A literal Python cannot build: a set of lists raises TypeError.
            'READS_DIRECTORIES = {["docs"]}\n',
        ):
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, "string literals"):
                affected.declared_directories(text)

    def test_a_broken_declaration_stops_the_selection_naming_its_file(self) -> None:
        for text in (
            'READS_DIRECTORIES = ("docs/",)\n',
            'READS_DIRECTORIES = ("docs",\n',
            'READS_DIRECTORIES = {["docs"]}\n',
        ):
            sources = {**self.sources, "tests/test_unrelated.py": text}
            with (
                self.subTest(text=text),
                self.assertRaisesRegex(affected.DeclarationError, "^tests/test_unrelated.py: "),
            ):
                affected.select(["docs/x.md"], self.graph, sources)

    def test_the_script_exits_2_naming_the_file_of_a_broken_declaration(self) -> None:
        sources = {**self.sources, "tests/test_unrelated.py": 'READS_DIRECTORIES = ("docs/",)\n'}
        said = io.StringIO()
        with (
            mock.patch.object(affected, "changed_files", return_value=["docs/x.md"]),
            mock.patch.object(affected, "build_graph", return_value=self.graph),
            mock.patch.object(affected, "test_sources", return_value=sources),
            contextlib.redirect_stderr(said),
            self.assertRaises(SystemExit) as stopped,
        ):
            affected.main(["--list"])
        self.assertEqual(2, stopped.exception.code)
        self.assertIn("tests/test_unrelated.py: READS_DIRECTORIES names 'docs/'", said.getvalue())
        # The control: the same run over a sound declaration lists and exits 0.
        with (
            mock.patch.object(affected, "changed_files", return_value=["docs/x.md"]),
            mock.patch.object(affected, "build_graph", return_value=self.graph),
            mock.patch.object(affected, "test_sources", return_value=self.sources),
            contextlib.redirect_stdout(io.StringIO()) as listed,
            contextlib.redirect_stderr(io.StringIO()),
        ):
            self.assertEqual(0, affected.main(["--list"]))
        self.assertEqual("tests.test_folder\n", listed.getvalue())

    def test_the_list_ends_its_lines_with_a_bare_line_feed(self) -> None:
        # A console's text stream ends a line as the platform does, `\r\n` on Windows, and
        # `$(...)` in Git Bash keeps the `\r` in every module name it hands on.
        console = io.TextIOWrapper(io.BytesIO(), encoding="utf-8", newline=None)
        with (
            mock.patch.object(affected, "changed_files", return_value=["docs/x.md"]),
            mock.patch.object(affected, "build_graph", return_value=self.graph),
            mock.patch.object(affected, "test_sources", return_value=self.sources),
            mock.patch.object(sys, "stdout", console),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            self.assertEqual(0, affected.main(["--list"]))
        self.assertEqual(b"tests.test_folder\n", console.buffer.getvalue())


class SurfacesTest(unittest.TestCase):
    #: The modules that hold every MCP tool, every HTTP path and every web contract
    #: fixture: a new tool, route or field anywhere in the server turns them red.
    WHOLE_SURFACES: ClassVar[set[str]] = {
        "tests.test_planning_work_model_surfaces",
        "tests.test_planning_api",
        "tests.test_web_contract_fixtures",
    }

    def setUp(self) -> None:
        self.graph = graph({}, "server.alpha", "tests.test_other")

    def test_every_change_of_the_server_runs_the_surfaces_whatever_it_imports(self) -> None:
        for path in ("server/alpha.py", "server/skill/app/SKILL.md"):
            with self.subTest(path=path):
                self.assertLessEqual(self.WHOLE_SURFACES, chosen([path], self.graph))
                self.assertLessEqual(set(affected.SURFACES), chosen([path], self.graph))

    def test_a_change_outside_the_server_runs_no_surface_it_does_not_reach(self) -> None:
        self.assertEqual(set(), chosen(["docs/guide.md", "web/src/main.ts"], self.graph))

    def test_each_surface_and_slow_module_is_a_test_module_of_the_real_graph(self) -> None:
        # A name that is no module, such as one renamed since, would leave nothing
        # out, or keep a surface from running, and say nothing.
        real = affected.build_graph()
        lists = (affected.SURFACES, affected.SLOW, affected.WHOLE_TREE, affected.STARTS_PROGRAM)
        for module in [name for names in lists for name in names]:
            with self.subTest(module=module):
                self.assertIn(module, real.modules)
                # A helper that starts the program stands for the tests that import it.
                self.assertTrue(
                    affected.is_test_module(module) or module in affected.STARTS_PROGRAM
                )
        for path, reader in affected.READ_ON_IMPORT.items():
            with self.subTest(path=path):
                self.assertIn(reader, real.modules)
                self.assertTrue((affected.ROOT / path).is_file())


class UnimportedTest(unittest.TestCase):
    """What a test reads or loads though no import of its own says so."""

    def test_a_module_of_a_package_loads_what_the_package_imports(self) -> None:
        built = graph(
            {
                "tests.test_contract": ("server.drivers.contract",),
                "server.drivers": ("server.drivers.claude",),
                "tests.test_plain": ("server.plain.contract",),
            },
            "server.drivers.contract",
            "server.plain",
            "server.plain.contract",
            "server.plain.other",
        )

        affected.link_packages(built)

        self.assertIn("tests.test_contract", chosen(["server/drivers/claude.py"], built))
        self.assertNotIn("tests.test_plain", chosen(["server/plain/other.py"], built))

    def test_a_module_spelled_out_in_a_string_counts_as_imported(self) -> None:
        built = graph(
            {"tests.test_through_a_helper": ("tests.helper",), "server.beta": ("server.alpha",)},
            "tests.helper",
            "tests.test_code",
            "tests.test_patch",
            "tests.test_other",
        )
        sources = {
            "tests/helper.py": 'CODE = "import server.beta"\n',
            "tests/test_code.py": 'CODE = "from server import gamma, alpha"\n',
            "tests/test_patch.py": 'mock.patch("server.alpha.Thing.read")\n',
            "tests/test_other.py": 'NAMES = "server.alphabet", "my.server.alpha", "server"\n',
        }

        affected.link_spelled(built, sources)

        self.assertEqual(
            {"tests.test_through_a_helper", "tests.test_code", "tests.test_patch"},
            chosen(["server/alpha.py"], built) - set(affected.SURFACES),
        )

    def test_what_the_program_imports_reaches_the_tests_that_start_it(self) -> None:
        built = graph(
            {"server.cli": ("server.alpha",), "tests.test_through": ("tests.helper",)},
            "server.other",
            "tests.test_starts",
            "tests.test_not",
        )

        starters = ("tests.test_starts", "tests.helper")

        def reached(path: str) -> set[str]:
            return chosen([path], built) - set(affected.SURFACES)

        with (
            mock.patch.object(affected, "STARTS_PROGRAM", dict.fromkeys(starters, "starts it")),
            mock.patch.object(affected, "program_imports", return_value={"server.cli"}),
        ):
            self.assertEqual({"tests.test_starts", "tests.test_through"}, reached("server/cli.py"))
            self.assertEqual(
                {"tests.test_starts", "tests.test_through"}, reached("server/alpha.py")
            )
            self.assertEqual(set(), reached("server/other.py"))
        self.assertLessEqual(
            {"server.cli", "server.hooks.entry"}, affected.program_imports(affected.ROOT)
        )

    def test_a_file_read_on_import_reaches_every_importer_of_its_reader(self) -> None:
        built = graph({"tests.test_app": ("server.config",)}, "tests.test_other")
        with mock.patch.object(affected, "READ_ON_IMPORT", {"desktop/port.json": "server.config"}):
            self.assertEqual({"tests.test_app"}, chosen(["desktop/port.json"], built))
            self.assertEqual(set(), chosen(["desktop/other.json"], built))

    def test_a_reader_of_the_whole_tree_runs_on_any_file_but_python(self) -> None:
        built = graph({}, "server.alpha", "tests.test_tree", "tests.test_other")
        with mock.patch.object(affected, "WHOLE_TREE", {"tests.test_tree": "reads all"}):
            for path in ("docs/guide.md", "desktop/main.js", "server/skill/app/SKILL.md"):
                with self.subTest(path=path):
                    self.assertIn("tests.test_tree", chosen([path], built))
            self.assertNotIn("tests.test_tree", chosen(["server/alpha.py"], built))


class SlowTest(unittest.TestCase):
    """A module of `SLOW` that the change reaches is left to integration and named."""

    SLOW: ClassVar[dict[str, str]] = {"tests.test_slow": "builds a store per case"}

    def setUp(self) -> None:
        self.graph = graph(
            {"tests.test_slow": ("tests.helper",), "tests.test_quick": ("tests.helper",)},
            "tests.helper",
        )
        for patch in (
            mock.patch.object(affected, "SLOW", self.SLOW),
            mock.patch.object(affected, "build_graph", return_value=self.graph),
            mock.patch.object(affected, "test_sources", return_value={}),
            # No timings, so no note: `NotesTest` has its own.
            mock.patch.object(affected, "DURATIONS", affected.ROOT / "tests" / "no-such.json"),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def listed(self, changed: list[str], *arguments: str) -> tuple[str, str]:
        out, err = io.StringIO(), io.StringIO()
        with (
            mock.patch.object(affected, "changed_files", return_value=changed),
            contextlib.redirect_stdout(out),
            contextlib.redirect_stderr(err),
        ):
            self.assertEqual(0, affected.main(["--list", *arguments]))
        return out.getvalue(), err.getvalue()

    def test_a_slow_module_the_change_reaches_is_left_out_with_its_reason(self) -> None:
        out, err = self.listed(["tests/helper.py"], "--why")
        self.assertEqual("tests.test_quick  # imports tests.helper\n", out)
        self.assertIn("left to integration: tests.test_slow, which builds a store per case\n", err)
        self.assertIn("1 test modules for 1 changed files\n", err)
        # `select` still names it: the record chain reads what a change reaches from it.
        self.assertIn("tests.test_slow", chosen(["tests/helper.py"], self.graph))

    def test_a_slow_module_the_change_edits_runs(self) -> None:
        out, err = self.listed(["tests/helper.py", "tests/test_slow.py"])
        self.assertEqual("tests.test_quick\ntests.test_slow\n", out)
        self.assertNotIn("left to integration", err)

    def test_with_slow_keeps_the_whole_selection(self) -> None:
        out, err = self.listed(["tests/helper.py"], "--with-slow")
        self.assertEqual("tests.test_quick\ntests.test_slow\n", out)
        self.assertNotIn("left to integration", err)

    def test_the_run_leaves_it_out_and_its_log_does_not_read_as_having_run_it(self) -> None:
        # Both streams into one log, as `tests/run_record.py run` keeps a step's.
        said = io.StringIO()
        with (
            mock.patch.object(affected, "changed_files", return_value=["tests/helper.py"]),
            mock.patch.object(affected.subprocess, "run") as ran,
            contextlib.redirect_stdout(said),
            contextlib.redirect_stderr(said),
        ):
            ran.return_value.returncode = 0
            self.assertEqual(0, affected.main(["HEAD~1..HEAD"]))
        command = ran.call_args[0][0]
        self.assertEqual("tests.test_quick", command[-1])
        self.assertNotIn("tests.test_slow", command)
        self.assertIn("left to integration: tests.test_slow", said.getvalue())

        entry = {"argv": [sys.executable, "tests/affected.py", "HEAD~1..HEAD"], "log": "a.log"}
        with tempfile.TemporaryDirectory() as directory:
            logs = Path(directory)
            (logs / "a.log").write_text(said.getvalue(), encoding="utf-8")
            placed = record_chain.place(entry, directory, logs)
            self.assertEqual(frozenset({"tests.test_quick"}), placed.units)
            # The control: the run with `--with-slow` is read as having run both.
            (logs / "a.log").write_text(
                self.listed(["tests/helper.py"], "--with-slow")[0]
                + "2 test modules for 1 changed files\n",
                encoding="utf-8",
            )
            placed = record_chain.place(entry, directory, logs)
            self.assertEqual(frozenset({"tests.test_quick", "tests.test_slow"}), placed.units)


class NotesTest(unittest.TestCase):
    """A module outside `SLOW` that ran over a minute here is noted, never refused."""

    def test_a_module_over_a_minute_and_not_declared_is_noted(self) -> None:
        slow = next(iter(affected.SLOW))
        timings = {"tests.test_long": 61, "tests.test_short": 59.5, slow: 400}
        with tempfile.TemporaryDirectory() as directory:
            durations = Path(directory) / "test-durations.json"
            self.assertEqual({}, affected.over_a_minute(["tests.test_long"], durations))
            durations.write_text(json.dumps(timings), encoding="utf-8")
            self.assertEqual(
                {"tests.test_long": 61.0},
                affected.over_a_minute(["tests.test_long", "tests.test_short", slow], durations),
            )
            durations.write_text("not json", encoding="utf-8")
            self.assertEqual({}, affected.over_a_minute(["tests.test_long"], durations))


class WebTest(unittest.TestCase):
    def test_a_web_source_is_handed_to_the_web_command_and_the_build_is_not(self) -> None:
        command = affected.web_command(
            ["web/src/shared/api/planningModel.ts", "web/dist/index.html", "server/http_surface.py"]
        )
        self.assertEqual(["npx", "vitest", "related", "--run"], command[:4])
        self.assertEqual(["src/shared/api/planningModel.ts"], command[-1:])
        self.assertNotIn("dist/index.html", command)

    def test_a_line_windows_refuses_names_its_files_in_a_list(self) -> None:
        start = ["npx", "vitest", "related", "--run", "--maxWorkers=2"]
        names = [f"src/shared/ui/long-name-{index}.vue" for index in range(300)]
        self.assertEqual(" ".join([*start, *names[:3]]), affected.web_line([*start, *names[:3]]))
        with tempfile.TemporaryDirectory() as directory:
            line = affected.web_line([*start, *names], Path(directory))
            self.assertLess(len(line), 200)
            words = line.split()
            self.assertEqual(["npm", "run", "test:unit:files", "--", "--related"], words[:5])
            listed = Path(directory) / "web" / words[-1].removeprefix("--files=")
            self.assertEqual(names, listed.read_text(encoding="utf-8").splitlines())

    def test_no_web_change_gives_no_command(self) -> None:
        self.assertEqual([], affected.web_command(["web/dist/index.html", "docs/guide.md"]))

    def test_what_makes_vitest_run_whole_is_the_whole_suite_under_its_lease(self) -> None:
        for path in (
            "web/package.json",
            "web/vitest.config.ts",
            "web/tests/browser/vite.config.ts",
        ):
            with self.subTest(path=path):
                self.assertEqual(
                    ["npm", "run", "test:unit"], affected.web_command([path, "web/src/App.vue"])
                )

    def test_the_scripts_alone_are_handed_on_as_the_modules_that_read_them(self) -> None:
        command = affected.web_command(
            ["web/package.json", "web/src/shared/api/planningModel.ts"], only_scripts=True
        )
        self.assertEqual("related", command[2])
        self.assertNotIn("package.json", command)
        # The test that checks the scripts by importing the file.
        self.assertIn("tests/eslintCache.test.ts", command)
        self.assertIn("src/shared/api/planningModel.ts", command)

    def test_the_web_package_is_told_from_the_package_of_a_dependency(self) -> None:
        own = (
            "import web from '../package.json'",
            "join(web, 'package.json')",
            'read("web/package.json")',
            "read(`${web}/package.json`)",
            "read(web + '/package.json')",
        )
        others = (
            "import eslint from 'eslint/package.json'",
            "import native from '@typescript/native/package.json'",
            "'node_modules/.package-lock.json'",
            " * `package.json` does not",
        )
        for text in own:
            with self.subTest(text=text):
                self.assertRegex(text, affected._OWN_PACKAGE)
        for text in others:
            with self.subTest(text=text):
                self.assertNotRegex(text, affected._OWN_PACKAGE)


class RunTest(unittest.TestCase):
    UNITTEST: ClassVar[list[str]] = [sys.executable, "-m", "unittest"]

    def test_a_quarter_of_the_test_modules_or_fewer_runs_without_the_lock(self) -> None:
        self.assertEqual(
            [*self.UNITTEST, "tests.test_a"], affected.run_command(["tests.test_a"], 4)
        )

    def test_a_larger_selection_runs_in_several_processes_through_the_runner(self) -> None:
        # The runner takes its lease at the machine's heavy-process gate itself.
        command = affected.run_command(["tests.test_a", "tests.test_b"], 4)
        self.assertEqual(
            [sys.executable, str(affected.ROOT / "tests" / "parallel.py"), "tests.test_a"],
            command[:3],
        )
        self.assertEqual(["tests.test_a", "tests.test_b"], command[-2:])
        self.assertNotIn("--jobs", command)

        given = affected.run_command(["tests.test_a", "tests.test_b"], 4, jobs=3)
        self.assertEqual(["--jobs", "3"], given[given.index("--jobs") : given.index("--jobs") + 2])

    def test_one_job_runs_a_heavy_selection_in_one_process_through_the_gate(self) -> None:
        command = affected.run_command(["tests.test_a", "tests.test_b"], 4, jobs=1)
        self.assertEqual(
            [sys.executable, str(affected.ROOT / "tests" / "heavy_gate.py"), "run"], command[:3]
        )
        self.assertEqual(
            [*self.UNITTEST, "tests.test_a", "tests.test_b"], command[command.index("--") + 1 :]
        )
        # The kind of the whole suite in one process, sized by the modules it runs.
        options = command[: command.index("--")]
        self.assertEqual(tests.WHOLE_SUITE_KIND, options[options.index("--kind") + 1])
        self.assertEqual("2", options[options.index("--size") + 1])

    def test_a_heavy_selection_checks_the_answers_the_web_reads_before_the_rest(self) -> None:
        contract = affected.CONTRACT
        self.assertEqual(
            [sys.executable, str(affected.PARALLEL), contract],
            affected.first_command(["tests.test_a", contract], 4),
        )
        self.assertEqual([], affected.first_command(["tests.test_a", contract], 8))
        self.assertEqual([], affected.first_command(["tests.test_a", "tests.test_b"], 4))
        self.assertEqual([], affected.first_command([contract], 1))

        for code, started in ((1, 1), (75, 1), (0, 2)):
            with (
                self.subTest(code=code),
                mock.patch.object(affected, "changed_files", return_value=["server/store.py"]),
                mock.patch.object(affected.subprocess, "run") as run,
                contextlib.redirect_stdout(io.StringIO()),
                contextlib.redirect_stderr(io.StringIO()) as said,
            ):
                run.return_value.returncode = code
                self.assertEqual(code, affected.main([]))
                self.assertEqual(started, run.call_count)
                self.assertEqual(contract, run.call_args_list[0].args[0][-1])
                self.assertEqual(code != 0, "the other modules did not run" in said.getvalue())


def present(commit: str) -> bool:
    found = processes.run_text(
        [
            "git",
            "-C",
            str(affected.ROOT),
            "--git-dir=.git",
            "cat-file",
            "-e",
            f"{commit}^{{commit}}",
        ]
    )
    return found.returncode == 0


class CheckoutTest(unittest.TestCase):
    def test_staged_paths_must_belong_to_the_tested_checkout(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            nested = root / "snapshot"
            nested.mkdir()
            (root / "parent.py").write_text("pass\n", encoding="utf-8")
            for args in (("init",), ("add", "parent.py")):
                result = processes.run_text(["git", "-C", directory, *args])
                self.assertEqual(0, result.returncode, result.stderr)

            with mock.patch.object(affected, "ROOT", root):
                self.assertEqual(["parent.py"], affected.changed_files(None, staged=True))
            with (
                mock.patch.object(affected, "ROOT", nested),
                self.assertRaisesRegex(SystemExit, "checkout root"),
            ):
                affected.changed_files(None, staged=True)

            commit = processes.run_text(
                [
                    "git",
                    "-C",
                    directory,
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.invalid",
                    "commit",
                    "-m",
                    "test: parent",
                ]
            )
            self.assertEqual(0, commit.returncode, commit.stderr)
            with mock.patch.object(affected, "ROOT", root):
                self.assertTrue(present("HEAD"))
            with mock.patch.object(affected, "ROOT", nested):
                self.assertFalse(present("HEAD"))


class HistoryTest(unittest.TestCase):
    """Each change named a module that imports its code, and its targeted run left it out."""

    CASES: ClassVar[dict[str, set[str]]] = {
        # The groups take what their single writes take, and the change rewrote both.
        "dfadab9f0": {"tests.test_planning_apply_groups"},
        # A read's statements and the stores an earlier build wrote.
        "bbfe097e2": {"tests.test_planning_scale", "tests.test_planning_exact_api"},
        # A new HTTP path that the surface test calls every path of.
        "d0a4defca": {"tests.test_planning_work_model_surfaces"},
        # A new card field that the full record of an exact read holds.
        "19c1618e": {"tests.test_planning_api"},
    }

    @classmethod
    def setUpClass(cls) -> None:
        cls.graph = affected.build_graph()
        cls.sources = affected.test_sources()

    def test_each_change_names_the_module_its_hand_chosen_run_left_out(self) -> None:
        for commit, missed in self.CASES.items():
            with self.subTest(commit=commit):
                if not present(commit):
                    self.skipTest(f"{commit} is not in this clone's history")
                changed = affected.changed_files(f"{commit}~1..{commit}", staged=False)
                self.assertLessEqual(
                    missed, set(affected.select(changed, self.graph, self.sources))
                )

    def test_a_new_guide_reaches_the_tests_that_read_every_guide(self) -> None:
        # Both build the directory from parts, `ROOT / "docs"`, and name no guide.
        chosen = affected.select(["docs/guides/new-thing.md"], self.graph, self.sources)
        self.assertLessEqual(
            {"tests.test_docs_lifecycle", "tests.test_docs_retired_words"}, set(chosen)
        )

    def test_an_edit_of_the_readme_reaches_its_readers_and_no_test_that_writes_one(self) -> None:
        chosen = set(affected.select(["README.md"], self.graph, self.sources))
        self.assertLessEqual({"tests.test_docs_lifecycle", "tests.test_docs_retired_words"}, chosen)
        self.assertFalse({"tests.test_launcher", "tests.test_git_hook"} & chosen)

    def test_a_browser_spec_reaches_the_test_that_reads_the_suite_and_no_importer_of_the_chain(
        self,
    ) -> None:
        spec = "web/tests/browser/production-card-notes.spec.ts"
        chosen = affected.select([spec], self.graph, self.sources)
        self.assertEqual({"tests.test_record_chain_checkout", *affected.WHOLE_TREE}, set(chosen))

    def test_a_hook_handler_reaches_its_own_tests_and_not_every_reader_of_the_status_line(
        self,
    ) -> None:
        # The status line once took a helper from the hook command, which loads each handler
        # in its own branch, so every importer of the status line read as importing them all.
        chosen = affected.select(["server/hooks/codex_wake.py"], self.graph, self.sources)
        self.assertIn("tests.test_hooks_codex", chosen)
        status = self.graph.find_downstream_modules("server.hooks.statusline")
        self.assertNotIn(
            "server.hooks.statusline", self.graph.find_downstream_modules("server.hooks.entry")
        )
        self.assertLess(2 * len(chosen), len([name for name in status if "test_" in name]))

    def test_a_file_of_the_desktop_app_reaches_the_tests_that_name_it(self) -> None:
        chosen = affected.select(["desktop/startup_page.js"], self.graph, self.sources)
        self.assertIn("tests.test_record_chain_checkout", chosen)
        self.assertLess(len(chosen), 10, chosen)
        port = affected.select(["desktop/listener_port.json"], self.graph, self.sources)
        self.assertIn("tests.test_cli", port)

    def test_a_new_judged_case_reaches_the_judge_test_that_a_helper_reads_it_for(self) -> None:
        # `agent_probes.load_cases(JUDGED, None)` reads the directory inside the
        # helper, where the guard cannot see it, so the judge test declares it by hand.
        chosen = affected.select(["tests/agent_probes/judged/new.json"], self.graph, self.sources)
        self.assertIn("tests.test_agent_probes_judge", chosen)

    def test_a_change_of_this_script_names_its_own_tests(self) -> None:
        self.assertIn(
            "tests.test_affected", affected.select(["tests/affected.py"], self.graph, self.sources)
        )


if __name__ == "__main__":
    unittest.main()
