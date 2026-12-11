"""The planned files two held tasks name when an agent takes work."""

from __future__ import annotations

from server.planning import service
from tests.test_planning_launch_roots import RootsCase


def files(*lines: str) -> str:
    return "\n".join(("```valkama-files", *lines, "```"))


class PlannedFilesTests(RootsCase):
    def planned(self, title: str, project: str, description: str) -> dict:
        item = self.item(title, [project])
        return service.update_work_item(self.conn, item["reference"], description=description)

    def test_only_exact_files_of_other_held_active_tasks_in_this_repository_are_named(self) -> None:
        first = self.planned("first", "inner", files("inner: ./src//item.py", "inner: own.py"))
        other = self.planned(
            "elsewhere", "rover", files("rover: src/item.py", "inner: src/item.py")
        )
        second = self.planned("second", "inner", files("inner: src\\item.py", "inner: twice.py"))
        held = service.claim_work_item(self.conn, first["reference"], author="North")
        self.tool("claim_work_item", id=other["reference"])
        own = self.tool("claim_work_item", id=second["reference"])
        self.assertNotEqual(held["claim_ref"], own["claim_ref"])
        self.assertEqual(
            [
                {"project_id": "inner", "path": "src/item.py"},
                {"project_id": "inner", "path": "twice.py"},
            ],
            own.get("planned_files"),
        )
        self.assertEqual(
            [
                {
                    "reference": first["reference"],
                    "holder": held["claim_ref"],
                    "project_id": "inner",
                    "path": "src/item.py",
                }
            ],
            own.get("file_overlaps"),
        )
        service.claim_work_item(self.conn, first["reference"], author="North", release=True)
        self.assertNotIn("file_overlaps", self.tool("claim_work_item", id=second["reference"]))
        released = self.tool("claim_work_item", id=second["reference"], release=True)
        self.assertNotIn("planned_files", released)

    def test_take_next_only_reads_literal_paths_from_closed_declarations(self) -> None:
        description = "\n".join(
            (
                "inner: prose.py",
                "~~~~markdown",
                files("inner: example.py"),
                "~~~~",
                files(
                    "inner: /private/file",
                    "inner: C:\\private.txt",
                    "inner: \\\\server\\share",
                    "inner: ../up",
                    "inner: src/../up",
                    "inner: *.py",
                    "inner: .git/config",
                    "inner: src/",
                    "inner: folder/.",
                    "inner: file:stream",
                    "inner: ./src/[id]/a b.py",
                    "inner: src/[id]/a b.py",
                    "rover: private-other.py",
                ),
                "```valkama-files",
                "inner: unclosed.py",
            )
        )
        item = self.planned("next", "inner", description)
        own = self.tool("claim_ready_work_item", space="HOME")
        self.assertEqual(item["reference"], own["work_item"]["reference"])
        self.assertEqual(
            [{"project_id": "inner", "path": "src/[id]/a b.py"}], own.get("planned_files")
        )

    def test_legacy_descriptions_and_an_unregistered_repository_add_no_answer_fields(self) -> None:
        legacy = self.planned("legacy", "inner", "Adjust src/a.py and link to it.")
        own = self.tool("claim_work_item", id=legacy["reference"])
        self.assertNotIn("planned_files", own)
        self.assertNotIn("file_overlaps", own)
        gone = self.planned("gone", "gone", files("gone: src/a.py"))
        self.write_registry(without="gone")
        self.assertNotIn("planned_files", self.tool("claim_work_item", id=gone["reference"]))

    def test_create_and_batch_claims_report_only_current_holders(self) -> None:
        plan = files("inner: index.ts")
        first = self.planned("first", "inner", plan)
        service.claim_work_item(self.conn, first["reference"], author="North")
        made = self.tool(
            "create_work_item",
            space="HOME",
            projects=["inner"],
            title="second",
            description=plan,
            acceptance="assignment",
            claim=True,
        )
        self.assertEqual([first["reference"]], [e["reference"] for e in made["file_overlaps"]])
        self.conn.execute(
            "UPDATE work_item_events SET created_at='2001-01-01T00:00:00Z' WHERE work_item_id=?",
            (first["work_item_id"],),
        )
        third = self.planned("third", "inner", plan)
        batch = self.tool("apply_work_item_changes", id=third["reference"], claim=True)
        self.assertEqual([made["reference"]], [e["reference"] for e in batch["file_overlaps"]])

    def test_a_large_shared_plan_is_bounded_and_reports_the_exact_remainder(self) -> None:
        plan = files(*(f"inner: files/f{n:02}.py" for n in range(32)))
        first = self.planned("first", "inner", plan)
        self.tool("claim_work_item", id=first["reference"])
        second = self.planned("second", "inner", plan)
        own = self.tool("claim_work_item", id=second["reference"])
        self.assertEqual(30, len(own["file_overlaps"]))
        self.assertEqual("files/f29.py", own["file_overlaps"][-1]["path"])
        self.assertEqual(2, own["file_overlaps_omitted"])
