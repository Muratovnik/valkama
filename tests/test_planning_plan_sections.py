"""get_plan_section: one section of a Markdown plan by its `kb:` anchor, in one call.

The plan files are real files under the repository's ignored `tmp/`, in a project
the registry binds to the space, so the file is found by the viewer's own
resolution and its boundary refusals are the viewer's, not a copy of them.
"""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from typing import cast
from unittest import mock

from server import mcp_surface, processes, store
from server.planning import api as planning_api
from server.planning import plan_sections, service
from server.projects import project_registry
from tests.registry_fixtures import registry_bytes, space_entry

ROOT = Path(__file__).resolve().parents[1]
#: The texts the page's check and this tool read the same anchors in; the web suite holds it too.
ANCHOR_SAMPLES = ROOT / "web" / "tests" / "fixtures" / "kb-anchor-samples.json"

PLAN = """\
---
title: Release plan
# a YAML comment, not a heading
---

# Release plan <!-- kb:plan -->

What the release holds.

## Stage one <!-- kb:one -->

Stage one text.

### Step A <!-- kb:one.a -->

Step A text.

```text
## Not a heading <!-- kb:fenced -->
```

### Step B <!-- kb:one.b -->

Step B text, quoting `<!-- kb:spanned -->` in code.

## Stage two <!-- kb:two -->

Stage two text.

<!-- kb:loose -->
A paragraph the loose anchor marks.

More of the same block.

#### A deeper heading

Under the deeper heading.

<!-- kb:before -->

## Stage three

Stage three text.
"""

REPEATED = """\
# Plan <!-- kb:twice -->

Text.

## Again <!-- kb:twice -->
"""


def write(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode("utf-8"))
    return path


class AnchorSampleTests(unittest.TestCase):
    """The anchors of each text the page's plan-section check reads the same way."""

    def test_every_sample_holds_the_anchors_the_page_finds(self) -> None:
        rows = json.loads(ANCHOR_SAMPLES.read_text(encoding="utf-8"))["rows"]
        self.assertGreaterEqual(len(rows), 20)
        for row in rows:
            with self.subTest(row["about"]):
                found = [anchor.name for anchor in plan_sections.parse(row["markdown"]).anchors]
                self.assertEqual(row["anchors"], found)


class PlanSectionHarness(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        ignored = processes.run_text(["git", "-C", str(ROOT), "check-ignore", "tmp/"])
        if ignored.returncode != 0:
            raise AssertionError("a link out of a root must not land in tracked space")

    def setUp(self) -> None:
        scratch_root = ROOT / "tmp"
        scratch_root.mkdir(exist_ok=True)
        scratch = tempfile.TemporaryDirectory(dir=scratch_root)
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(os.path.realpath(scratch.name))
        environment = mock.patch.dict(
            os.environ, {"VALKAMA_DB": str(self.scratch / "valkama.sqlite3")}
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Main", key="MAIN")
        self.conn.commit()
        self.workspace = self.scratch / "workspace"
        self.outside = self.scratch / "outside"
        write(self.workspace / "docs" / "plan.md", PLAN)
        write(self.workspace / "docs" / "repeated.md", REPEATED)
        write(self.workspace / "src" / "parse.ts", "// <!-- kb:one -->\n")
        write(self.outside / "secret.md", "# Secret <!-- kb:one -->\n")
        self.registry = registry_bytes([space_entry(self.conn, "example", self.workspace, "MAIN")])
        reader = mock.patch.object(
            project_registry, "_read_registry_bytes", side_effect=lambda: self.registry
        )
        reader.start()
        self.addCleanup(reader.stop)

    def call(self, arguments: dict) -> dict:
        answer = mcp_surface.call_tool(self.conn, "get_plan_section", arguments)
        self.assertIsInstance(answer, dict)
        return cast(dict, answer)

    def read(self, source: str, **arguments: object) -> dict:
        return self.call({"space": "MAIN", "source": source, **arguments})

    def refusal(self, arguments: dict) -> planning_api.PlanningHttpError:
        with self.assertRaises(planning_api.PlanningHttpError) as refused:
            mcp_surface.call_tool(self.conn, "get_plan_section", arguments)
        return refused.exception

    def refused(self, source: str) -> planning_api.PlanningHttpError:
        return self.refusal({"space": "MAIN", "source": source})


class SectionTests(PlanSectionHarness):
    def test_a_section_runs_to_the_next_heading_of_its_level_with_its_subsections(self) -> None:
        answer = self.read("docs/plan.md#kb:one")
        self.assertEqual(("example", "docs/plan.md"), (answer["project"], answer["path"]))
        self.assertEqual(
            ("kb:one", "Stage one", False),
            (answer["anchor"], answer["heading"], answer["truncated"]),
        )
        text = answer["markdown"]
        self.assertTrue(text.startswith("## Stage one <!-- kb:one -->\n"), text)
        # The fenced heading does not end it, and the next stage does.
        self.assertTrue(text.endswith("Step B text, quoting `<!-- kb:spanned -->` in code."), text)
        self.assertIn("### Step A", text)
        self.assertNotIn("Stage two", text)
        lines = PLAN.splitlines()
        first, last = answer["lines"]
        self.assertEqual(lines[first - 1 : last], text.splitlines())

    def test_windows_line_endings_read_the_same(self) -> None:
        write(self.workspace / "docs" / "crlf.md", PLAN.replace("\n", "\r\n"))
        crlf, lf = self.read("docs/crlf.md#kb:one"), self.read("docs/plan.md#kb:one")
        self.assertEqual(
            (lf["heading"], lf["lines"], lf["markdown"]),
            (crlf["heading"], crlf["lines"], crlf["markdown"]),
        )

    def test_a_subsection_stops_at_its_sibling(self) -> None:
        text = self.read("docs/plan.md#kb:one.a")["markdown"]
        self.assertIn("## Not a heading", text)
        self.assertNotIn("Step B", text)

    def test_a_top_heading_holds_the_rest_of_the_file(self) -> None:
        text = self.read("docs/plan.md#kb:plan")["markdown"]
        self.assertTrue(text.endswith("Stage three text."), text)
        self.assertNotIn("title: Release plan", text)

    def test_an_anchor_on_its_own_line_marks_the_block_up_to_the_next_heading(self) -> None:
        answer = self.read("docs/plan.md#kb:loose")
        self.assertIsNone(answer["heading"])
        self.assertEqual(
            "<!-- kb:loose -->\nA paragraph the loose anchor marks.\n\nMore of the same block.",
            answer["markdown"],
        )

    def test_an_anchor_on_its_own_line_before_a_heading_is_that_headings(self) -> None:
        # As the viewer reads it: a comment alone hands its anchor to the next block.
        answer = self.read("docs/plan.md#kb:before")
        self.assertEqual("Stage three", answer["heading"])
        self.assertEqual(
            "<!-- kb:before -->\n\n## Stage three\n\nStage three text.", answer["markdown"]
        )

    def test_a_link_to_a_passage_reads_the_section_it_stands_in(self) -> None:
        # As a person's remark on a plan carries it, `:~:text=` after the anchor.
        answer = self.read("docs/plan.md#kb:one.a:~:text=Step-," + "A%20text" * 80)
        self.assertEqual("kb:one.a", answer["anchor"])
        self.assertEqual(self.read("docs/plan.md#kb:one.a")["markdown"], answer["markdown"])

    def test_an_item_is_read_through_its_source(self) -> None:
        item = service.create_work_item(
            self.conn, space="MAIN", title="Stage two", source="docs/plan.md#kb:two"
        )
        self.conn.commit()
        answer = self.call({"id": item["reference"]})
        self.assertEqual("Stage two", answer["heading"])
        self.assertIn("Under the deeper heading.", answer["markdown"])


class RefusalTests(PlanSectionHarness):
    def test_a_missing_anchor_names_the_closest_in_the_file(self) -> None:
        error = self.refused("docs/plan.md#kb:onee")
        self.assertEqual("anchor_missing", error.code)
        closest = cast(list[str], error.detail["closest"])
        self.assertEqual("kb:one", closest[0])
        self.assertLessEqual(len(closest), plan_sections.CLOSEST)

    def test_an_anchor_in_code_is_no_anchor(self) -> None:
        for source in ("docs/plan.md#kb:fenced", "docs/plan.md#kb:spanned"):
            with self.subTest(source=source):
                self.assertEqual("anchor_missing", self.refused(source).code)

    def test_a_repeated_anchor_names_every_line(self) -> None:
        error = self.refused("docs/repeated.md#kb:twice")
        self.assertEqual(("anchor_repeated", [1, 5]), (error.code, error.detail["lines"]))

    def test_the_viewers_boundary_refuses_with_its_codes(self) -> None:
        cases = {
            "../outside/secret.md#kb:one": "outside_root",
            str(self.outside / "secret.md") + "#kb:one": "outside_root",
            "src/parse.ts#kb:one": "not_markdown",
            "docs/absent.md#kb:one": "not_found",
            "docs#kb:one": "directory",
        }
        for source, code in cases.items():
            with self.subTest(source=source):
                self.assertEqual(code, self.refused(source).code)

    def test_a_symbolic_link_out_of_the_root_is_refused(self) -> None:
        link = self.workspace / "docs" / "escape.md"
        try:
            link.symlink_to(self.outside / "secret.md")
        except OSError as error:
            self.skipTest(f"this system does not allow a symbolic link: {error}")
        self.assertEqual("outside_root", self.refused("docs/escape.md#kb:one").code)

    @unittest.skipUnless(os.name == "nt", "a junction is a Windows reparse point")
    def test_a_junction_out_of_the_root_is_refused(self) -> None:
        link = self.workspace / "linked"
        made = processes.run_text(
            ["cmd.exe", "/d", "/c", "mklink", "/J", str(link), str(self.outside)],
            encoding="utf-8",
            errors="replace",
        )
        self.assertEqual(0, made.returncode, made.stdout + made.stderr)
        self.addCleanup(os.rmdir, link)
        self.assertEqual("outside_root", self.refused("linked/secret.md#kb:one").code)

    def test_an_item_without_a_source_is_refused(self) -> None:
        item = service.create_work_item(self.conn, space="MAIN", title="No plan")
        self.conn.commit()
        error = self.refusal({"id": item["reference"]})
        self.assertEqual("no_source", error.code)

    def test_a_source_without_an_anchor_needs_the_outline(self) -> None:
        with self.assertRaisesRegex(ValueError, "names no #kb: anchor"):
            mcp_surface.call_tool(
                self.conn, "get_plan_section", {"space": "MAIN", "source": "docs/plan.md"}
            )

    def test_an_item_and_a_source_together_are_refused(self) -> None:
        item = service.create_work_item(self.conn, space="MAIN", title="Both")
        self.conn.commit()
        with self.assertRaisesRegex(ValueError, "not both"):
            mcp_surface.call_tool(
                self.conn,
                "get_plan_section",
                {"id": item["reference"], "source": "docs/plan.md#kb:one"},
            )


class LimitTests(PlanSectionHarness):
    def setUp(self) -> None:
        super().setUp()
        part = "A line of the part's text that fills it.\n" * 100  # about 4 KiB
        # Every part carries its anchor on a line of its own, before the heading: the
        # cut must keep the two together.
        body = "".join(f"<!-- kb:big.{n} -->\n### Part {n}\n\n{part}\n" for n in range(1, 21))
        write(
            self.workspace / "docs" / "big.md",
            f"## Big <!-- kb:big -->\n\nIntro.\n\n{body}## After <!-- kb:after -->\n",
        )

    def test_a_long_section_stops_before_a_subsection_and_names_it(self) -> None:
        answer = self.read("docs/big.md#kb:big")
        self.assertTrue(answer["truncated"])
        text = answer["markdown"]
        self.assertLessEqual(len(text.encode("utf-8")), plan_sections.SECTION_LIMIT)
        shown = text.count("### Part ")
        self.assertGreater(shown, 0)
        self.assertEqual(f"kb:big.{shown + 1}", answer["continue_at"])
        self.assertNotIn(answer["continue_at"], text)
        # The next call starts exactly where this one stopped.
        following = self.read(f"docs/big.md#{answer['continue_at']}")
        self.assertEqual(answer["next_line"], following["lines"][0])
        self.assertFalse(following["truncated"])
        # It ends where the next part starts, at that part's own anchor.
        self.assertEqual(1, following["markdown"].count("<!-- kb:"), following["markdown"])

    def test_a_long_block_without_subsections_stops_at_a_whole_line(self) -> None:
        write(
            self.workspace / "docs" / "flat.md",
            "## Flat <!-- kb:flat -->\n" + "One more line of a long flat section.\n" * 2000,
        )
        answer = self.read("docs/flat.md#kb:flat")
        self.assertTrue(answer["truncated"])
        self.assertIsNone(answer["continue_at"])
        self.assertLessEqual(len(answer["markdown"].encode("utf-8")), plan_sections.SECTION_LIMIT)
        self.assertEqual(answer["lines"][1] + 1, answer["next_line"])

    def test_a_section_under_the_limit_is_whole(self) -> None:
        answer = self.read("docs/big.md#kb:big.20")
        self.assertFalse(answer["truncated"])
        self.assertNotIn("continue_at", answer)


class OutlineTests(PlanSectionHarness):
    def test_the_outline_lists_every_anchor_of_the_file_and_no_text(self) -> None:
        answer = self.read("docs/plan.md", outline=True)
        rows = answer["outline"]
        self.assertEqual(
            ["kb:plan", "kb:one", "kb:one.a", "kb:one.b", "kb:two", "kb:loose", "kb:before"],
            [row["anchor"] for row in rows],
        )
        one = rows[1]
        self.assertEqual(
            {"anchor": "kb:one", "heading": "Stage one", "level": 2, "line": 10, "lines": 16}, one
        )
        self.assertEqual((None, None), (rows[5]["heading"], rows[5]["level"]))
        self.assertNotIn("markdown", answer)
        self.assertFalse(answer["truncated"])

    def test_the_outline_of_a_section_lists_the_anchors_in_it(self) -> None:
        answer = self.read("docs/plan.md#kb:one", outline=True)
        self.assertEqual(
            ["kb:one", "kb:one.a", "kb:one.b"], [row["anchor"] for row in answer["outline"]]
        )


if __name__ == "__main__":
    unittest.main()
