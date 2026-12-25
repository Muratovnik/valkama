"""A launch on work its worker could not take is refused before the worker starts.

The expectations come from the hook contract, "The launch check": the hook answers as the
session's own claim would, so work that waits for the owner, is closed or is held by another
session stops the launch with the claim's reason, and what the session or an agent of it
holds does not. A number the packet only mentions is not its task. The hook writes nothing,
never changes the call, and lets the launch go whenever it cannot tell.
"""

from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

from server.hooks import entry, launch_check, pairs
from server.planning import calls, launchable, model, participation
from tests.test_planning_pending_actions import AGENT, OTHER, SUBAGENT
from tests.test_planning_start_word import HoldHarness

SUMMARY = {"done": "Done", "next": "Nothing"}


class LaunchHarness(HoldHarness):
    def launch(self, prompt: str, label: str = "build: the export", **more: object) -> str | None:
        """The reason session A's launch of a worker is denied with, or None when it goes."""

        payload = {
            "session_id": AGENT.session_id,
            "hook_event_name": "PreToolUse",
            "tool_name": "Agent",
            "tool_use_id": "toolu_01",
            "tool_input": {"prompt": prompt, "description": label},
            **more,
        }
        # What the harness wrote is on the disk, as a hook of another process finds it.
        self.conn.commit()
        before = list(self.conn.iterdump())
        out, err = io.BytesIO(), io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            code = entry.main(
                ["claude", "launch-check"], io.BytesIO(json.dumps(payload).encode()), out
            )
        self.assertEqual((0, ""), (code, err.getvalue()))
        self.assertEqual(before, list(self.conn.iterdump()))
        self.assertFalse(os.path.exists(pairs.directory(os.environ["VALKAMA_DB"])))
        if not out.getvalue():
            return None
        # A decision and its reason alone: no `updatedInput`, so the call is as it was made.
        [(name, answer)] = json.loads(out.getvalue()).items()
        self.assertEqual("hookSpecificOutput", name)
        reason = answer.pop("permissionDecisionReason")
        self.assertEqual({"hookEventName": "PreToolUse", "permissionDecision": "deny"}, answer)
        return str(reason)

    def denied(self, prompt: str, *says: str, label: str = "build: the export") -> str:
        """The denial of a launch, which says each of `says` in a few lines."""

        reason = self.launch(prompt, label)
        assert reason is not None, prompt
        for text in says:
            self.assertIn(text, reason)
        self.assertLessEqual(len(reason.splitlines()), 8)
        return reason

    def ready(self, title: str = "A ready task") -> str:
        return self.filed(title, by=calls.browser())

    def packet(self, text: str) -> str:
        """The path of a packet file."""

        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = os.path.join(folder.name, "packet.md")
        with open(path, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        return path


class RefusedTests(LaunchHarness):
    def test_no_worker_starts_under_a_group_the_owner_has_not_answered(self) -> None:
        self.at(participation.MAXIMAL)
        goal, tasks, question = self.waiting_group()
        for task in tasks:
            prompt = f"You are a worker on goal {goal}. Read the brief first.\nClaim {task}."
            reason = self.denied(prompt, "[acceptance_question]", task, question)
            self.assertNotIn(f"{goal} ", reason)
        self.owner_answers(question, "do", tasks)
        self.assertIsNone(self.launch(f"You are a worker on goal {goal}.\nClaim {tasks[0]}."))

    def test_a_goal_that_waits_for_the_owners_word_starts_no_worker(self) -> None:
        goal, _stage, task = self.held()
        self.denied(f"Claim {task} first.", "[start_on_word]", goal, task)

    def test_what_another_session_holds_is_named_with_its_holder(self) -> None:
        task = self.ready()
        self.tool("claim_work_item", by=OTHER, id=task)
        reason = self.denied(f"Claim {task} first.", task, "session session-b")
        # The claim's advice to take the work over is not for whoever launches.
        self.assertNotIn("force", reason)

    def test_a_closed_task_starts_no_worker(self) -> None:
        task = self.ready()
        self.person(
            "/api/planning/work-item/apply",
            id=task,
            summary=SUMMARY,
            transition={"state": "completed"},
        )
        self.denied("Do the work.", "[closed]", task, label=f"build: export — {task}")

    def test_a_long_packet_is_refused_in_a_few_lines(self) -> None:
        self.at(participation.MAXIMAL)
        _goal, tasks, _question = self.waiting_group(9)
        self.denied(f"Valkama: {', '.join(tasks)}", tasks[0], "and 5 more")


class AllowedTests(LaunchHarness):
    def test_what_the_session_or_an_agent_of_it_holds_may_be_handed_on(self) -> None:
        for holder in (AGENT, SUBAGENT):
            task = self.ready()
            self.tool("claim_work_item", by=holder, id=task)
            with self.subTest(holder=holder.agent_id):
                self.assertIsNone(self.launch(f"Valkama: {task}"))
                # The control: to another session the same launch is refused.
                self.assertIsNotNone(self.launch(f"Valkama: {task}", session_id="session-b"))

    def test_an_estimate_the_owner_requires_is_the_workers_to_name(self) -> None:
        with calls.bind(calls.browser(), "participation"):
            participation.write_value(self.conn, None, "estimate_required", "on")
        task, taken = self.ready(), self.ready()
        self.tool("claim_work_item", by=OTHER, id=taken, estimate_minutes=20)
        self.assertIsNone(self.launch(f"Valkama: {task}"))
        self.denied(f"Valkama: {taken}", taken, "session session-b")
        # The control: the claim itself is refused without one.
        with self.assertRaisesRegex(model.WorkflowGuardError, r"\[estimate\]"):
            self.tool("claim_work_item", id=task)

    def test_a_number_named_for_reference_is_not_the_packets_task(self) -> None:
        task, closed = self.ready(), self.ready()
        self.tool("claim_work_item", by=OTHER, id=closed)
        for prompt in (
            f"Claim {task}. It follows {closed}, which is only context.\nSee {closed} too.",
            f"Claim {task}.\nDo not claim {closed}: another session has it.",
            f"Valkama: {task}\nClaim nothing else; {closed} is taken, never claim it.",
            f"Claim what is free, not {closed}.\nValkama: none",
        ):
            with self.subTest(prompt):
                self.assertIsNone(self.launch(prompt))
        # The control: the same number where a packet names its task.
        self.denied(f"Claim {closed}.", closed)

    def test_a_goal_is_context_unless_the_line_hands_it_over(self) -> None:
        goal = self.filed("A goal", kind="goal", by=calls.browser())
        self.assertIsNone(self.launch("Read it.", f"check: the map of {goal}"))
        self.denied(f"Valkama: {goal}", "goal")

    def test_a_store_it_cannot_read_lets_the_launch_go(self) -> None:
        task = self.ready()
        self.tool("claim_work_item", by=OTHER, id=task)
        prompt = f"Claim {task}."
        self.denied(prompt, task)
        real = os.environ["VALKAMA_DB"]
        for name, value in (
            ("no store", {"VALKAMA_DB": real + ".missing"}),
            ("a protected store", {"VALKAMA_PROTECTED_STORE": real}),
        ):
            with self.subTest(name), mock.patch.dict(os.environ, value):
                self.assertIsNone(self.launch(prompt))
        self.conn.execute("PRAGMA user_version = 1")
        with self.subTest("another release's store"):
            self.assertIsNone(self.launch(prompt))

    def test_a_failure_of_the_check_lets_the_launch_go(self) -> None:
        payload = {
            "session_id": "session-a",
            "tool_name": "Agent",
            "tool_input": {"prompt": f"Valkama: {self.ready()}"},
        }
        out, err = io.BytesIO(), io.StringIO()
        with (
            mock.patch.object(launchable, "refusal", side_effect=OSError("disk")),
            mock.patch.object(sys, "stderr", err),
        ):
            code = entry.main(
                ["claude", "launch-check"], io.BytesIO(json.dumps(payload).encode()), out
            )
        self.assertEqual((0, b""), (code, out.getvalue()))
        self.assertIn("disk", err.getvalue())

    def test_another_tool_is_never_judged(self) -> None:
        task = self.ready()
        self.tool("claim_work_item", by=OTHER, id=task)
        self.assertIsNone(self.launch(f"Claim {task}.", tool_name="Bash"))


class HandedOverTests(LaunchHarness):
    def test_the_line_is_read_alone_wherever_it_stands(self) -> None:
        for line, tasks in (
            ("Valkama: MAIN-1, MAIN-2", ["MAIN-1", "MAIN-2"]),
            ("- **Valkama:** `MAIN-1`, `MAIN-2`", ["MAIN-1", "MAIN-2"]),
            ("valkama: MAIN-12 (one step)", ["MAIN-12"]),
            ("Valkama: none", []),
        ):
            with self.subTest(line):
                prompt = f"Claim MAIN-9.\n{line}\n1. MAIN-8"
                self.assertEqual((tasks, True), launch_check.handed_over(prompt, "MAIN-7"))
                in_file = f"Claim MAIN-9 as {self.packet(line)} says"
                self.assertEqual((tasks, True), launch_check.handed_over(in_file, "MAIN-7"))

    def test_prose_after_the_name_is_no_line(self) -> None:
        for prose in ("Valkama: read MAIN-3 only", "Valkama: `C:/work/valkama`", "Valkama:"):
            with self.subTest(prose):
                self.assertEqual(
                    (["MAIN-7"], False), launch_check.handed_over(prose, "build: MAIN-7")
                )

    def test_a_packet_file_hands_over_its_title_and_its_numbered_points(self) -> None:
        path = self.packet(
            "# The export (MAIN-1)\n\nSee MAIN-5.\n\n1. **MAIN-2** follows MAIN-6\n2. MAIN-3\n"
        )
        for written in (path, path.replace("\\", "/"), f"`{path}`"):
            with self.subTest(written):
                self.assertEqual(
                    (["MAIN-1", "MAIN-2", "MAIN-3"], False),
                    launch_check.handed_over(f"Read {written}. It is yours.", ""),
                )

    def test_a_network_path_is_never_opened(self) -> None:
        for path in ("//host/share/packet.md", r"\\host\share\packet.md", "https://a.b/c.md"):
            with self.subTest(path), mock.patch.object(os.path, "isfile") as opened:
                launch_check.handed_over(f"Read {path} first", "")
                opened.assert_not_called()

    def test_a_number_has_the_shape_planning_gives_it(self) -> None:
        for text in ("MAIN-1", "A1-20", "ABCDEFGH-123456789", "ABCDEFGHI-1", "A-1", "MAIN-01"):
            with self.subTest(text):
                try:
                    model.parse_human_id(text)
                    known = [text]
                except model.PlanningError:
                    known = []
                self.assertEqual(known, launch_check.handed_over("", text)[0])


if __name__ == "__main__":
    unittest.main()
