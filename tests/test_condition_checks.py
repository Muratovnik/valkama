"""A recorded command stays tied to the condition, code and holder that it actually saw."""

from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import processes, sessions, store
from server.hooks import check_runs, entry
from server.planning import api, calls, check_receipts, model, service
from tests.registry_fixtures import project_entry, registry_bytes

SESSION = "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e"
#: What Claude Code's shell tools answer with; no field is an exit code.
CLAUDE_ANSWER = {"stdout": "Ran 3 tests", "stderr": "", "interrupted": False, "isImage": False}


def finished(call: str, code: int, **fields: object) -> dict:
    """A command's record in a Codex journal, as versions 0.172 and 0.179 both write it."""

    return {
        "timestamp": "2026-11-01T10:10:12.000Z",
        "ordinal": 4,
        "type": "event_msg",
        "payload": {
            "type": "item_completed",
            "thread_id": SESSION,
            "turn_id": "turn-one",
            "item": {
                "type": "CommandExecution",
                "id": call,
                "process_id": "101",
                "command": ["pwsh", "-Command", "python -m unittest"],
                "cwd": "file:///work",
                "parsed_cmd": [],
                "source": "unified_exec_startup",
                "status": "failed" if code else "completed",
                "aggregated_output": "made up",
                "exit_code": code,
                "duration": {"secs": 1, "nanos": 0},
                **fields,
            },
            "started_at_ms": 1,
            "completed_at_ms": 2,
        },
    }


def prepare(root: str, *args: str) -> str:
    """Git for what a test sets up, without the seconds a check is given (`check_receipts.git`):
    beside other heavy runs it needs more, and that is no fault of a check."""

    return processes.run_text(
        ["git", "-C", root, *args], env=check_receipts.read_environment(), check=True
    ).stdout


class ConditionChecksTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        self.path = str(home / "store.sqlite3")
        self.repo = home / "repo"
        self.repo.mkdir()
        env = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_DB": self.path,
                "HOME": str(home),
                "USERPROFILE": str(home),
                "LOCALAPPDATA": str(home / "local"),
            },
        )
        env.start()
        self.addCleanup(env.stop)
        registry = home / "local" / "Valkama" / "projects.json"
        self.registry = registry
        registry.parent.mkdir(parents=True)
        registry.write_bytes(registry_bytes([project_entry("repo", self.repo)]))
        prepare(str(self.repo), "init")
        prepare(
            str(self.repo),
            "-c",
            "user.name=Tests",
            "-c",
            "user.email=t@example.org",
            "commit",
            "--allow-empty",
            "-m",
            "baseline",
        )
        self.file = self.repo / "норма.txt"
        self.file.write_text("before")
        self.conn = store.connect(self.path)
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Check", key="CHK")
        self.ref = service.create_work_item(
            self.conn, space="CHK", title="First", projects=["repo"]
        )["reference"]
        self.step = self.apply(checklist=["Writes the result"])["checklist"][0]["id"]
        self.apply(claim=True)
        self.payload = {
            "session_id": SESSION,
            "tool_use_id": "call-one",
            "cwd": str(self.repo),
            "tool_name": "exec_command",
            "tool_input": {"cmd": "python3 -m unittest"},
            "tool_response": {"exit_code": 0, "output": "deliberately discarded"},
        }

    def apply(self, **groups: object) -> dict:
        with calls.bind(
            calls.verify_mcp({"sessionId": SESSION}, None), "/api/planning/work-item/apply"
        ):
            answer = api.handle_post(
                self.conn, "/api/planning/work-item/apply", {"id": self.ref, **groups}
            )
            assert answer is not None
            _, result = answer
        self.conn.commit()
        return result

    def observe(self, **fields: object) -> None:
        with mock.patch("server.hooks.notify.settings", return_value=(self.path, True)):
            check_runs.record("codex", "post-tool-use", {**self.payload, **fields})

    def check(self) -> dict:
        return service.get_work_item(self.conn, self.ref)["verification"]

    def bind(self, **evidence: object) -> None:
        self.apply(checklist_ticks=[{"item_id": self.step, "evidence": evidence}])

    def attach(self, *hashes: str) -> None:
        item = service.get_work_item(self.conn, self.ref)["work_item_id"]
        for commit in hashes:
            identity = self.conn.execute(
                "INSERT INTO commits(project_id, hash, reported_at) VALUES ('repo', ?, '2026-01-01')",
                (commit,),
            ).lastrowid
            self.conn.execute(
                "INSERT INTO work_item_commits(work_item_id, commit_id, attached_by) VALUES (?,?,?)",
                (item, identity, "migrated"),
            )
        self.conn.commit()

    def hook(self, client: str, event: str, **fields: object) -> str:
        """What one hook process tells the agent, `HOOK` input to stdout."""

        payload = {
            "session_id": SESSION,
            "cwd": str(self.repo),
            "tool_name": "Bash",
            "permission_mode": "default",
            **fields,
        }
        out = io.BytesIO()
        with mock.patch.object(entry, "note") as noted:
            entry.main([client, event], io.BytesIO(json.dumps(payload).encode()), out)
        noted.assert_not_called()
        if not out.getvalue():
            return ""
        return json.loads(out.getvalue())["hookSpecificOutput"]["additionalContext"]

    def journal(self, *rows: dict) -> Path:
        # A journal is read only by its canonical path, and TEMP may be a short name.
        path = self.repo.parent.resolve() / f"rollout-2026-11-01T10-10-10-{SESSION}.jsonl"
        header = {"type": "session_meta", "payload": {"id": SESSION, "history_mode": "paginated"}}
        path.write_text("".join(json.dumps(row) + "\n" for row in (header, *rows)))
        sessions.touch(
            self.conn,
            SESSION,
            client="codex",
            at="2126-11-01T10:10:10Z",
            transcript_path=str(path),
        )
        self.conn.commit()
        return path

    def test_a_claude_check_backs_a_condition_by_the_receipt_the_hook_names(self) -> None:
        run = {
            "tool_input": {
                "command": "heavy-gate run --kind tests '--' python -B -m unittest tests.test_x",
                "description": "Run the tests",
            },
            "tool_response": CLAUDE_ANSWER,
            "tool_use_id": "toolu_1",
            "duration_ms": 900,
        }
        told = self.hook("claude", "post-tool-use", hook_event_name="PostToolUse", **run)
        self.assertEqual(
            f"Valkama recorded your check on {self.ref}: receipt 1, passed."
            ' Tick a condition it proves with evidence {"receipt": 1}.',
            told,
        )
        self.assertEqual("", self.hook("claude", "post-tool-use", **run))
        ticked = self.apply(
            checklist_ticks=[{"item_id": self.step, "evidence": {"receipt": 1}}],
            summary={"done": "Updated норма.txt", "next": "Review"},
        )
        condition = ticked["verification"]["conditions"][self.step]
        self.assertEqual(("current", 0), (condition["state"], condition["exit_code"]))
        self.assertEqual("python -m unittest tests.test_x", condition["command"])
        self.apply(transition={"state": "review", "to_check": "Inspect the change"})
        stored = self.conn.execute(f"SELECT * FROM {check_receipts.TABLE}").fetchone()
        self.assertNotIn("Ran 3 tests", str(tuple(stored)))

    def test_claude_outcomes_come_from_the_event_and_only_when_it_is_plain(self) -> None:
        def run(event: str, call: str, **fields: object) -> tuple[str, str | None]:
            told = self.hook(
                "claude",
                event,
                tool_name="PowerShell",
                tool_input={"command": "python -m unittest"},
                tool_use_id=call,
                **fields,
            )
            runs = service.get_work_item(self.conn, self.ref).get("verification", {}).get("runs")
            return told, runs[0]["state"] if runs else None

        told, state = run(
            "post-tool-use-failure", "gate", error="Exit code 75\nno room", is_interrupt=False
        )
        self.assertEqual("", told)
        self.assertIsNone(state)
        failure = run(
            "post-tool-use-failure", "red", error="Exit code 1\nFAILED", is_interrupt=False
        )
        self.assertEqual(("", "failed"), failure)
        unclear: tuple[dict[str, object], ...] = (
            {"hiddenRunFailure": "tests"},
            {"returnCodeInterpretation": "No matches found"},
            {"interrupted": None},
        )
        for number, field in enumerate(unclear):
            told, state = run(
                "post-tool-use", f"odd-{number}", tool_response={**CLAUDE_ANSWER, **field}
            )
            self.assertEqual("unknown", state)
            self.assertIn("backs no condition", told)
        moved = {**CLAUDE_ANSWER, "backgroundTaskId": "b1"}
        run("post-tool-use", "background", tool_response=moved)
        # The hooks of managed settings also get a failed call under this event.
        self.assertEqual("failed", run("post-tool-use", "text", tool_response="Exit code 2\n")[1])
        self.assertEqual("current", run("post-tool-use", "green", tool_response=CLAUDE_ANSWER)[1])
        count = self.conn.execute(f"SELECT count(*) FROM {check_receipts.TABLE}").fetchone()[0]
        self.assertEqual(6, count)

    def codex(self, call: str, output: str = "OK") -> str:
        return self.hook(
            "codex",
            "post-tool-use",
            hook_event_name="PostToolUse",
            turn_id="turn-one",
            model="made-up",
            transcript_path=None,
            tool_input={"command": "python -m unittest"},
            tool_response=output,
            tool_use_id=call,
        )

    def states(self) -> dict[int, str]:
        return {run["id"]: run["state"] for run in self.check()["runs"]}

    def test_a_codex_outcome_comes_from_the_session_journal(self) -> None:
        self.journal(finished("exec-1", 0))
        self.assertIn("receipt 1, passed", self.codex("exec-1"))
        self.journal(finished("exec-1", 0), finished("exec-2", 1))
        self.assertEqual("", self.codex("exec-2"))
        self.assertEqual({1: "stale", 2: "failed"}, self.states())

    def test_a_codex_outcome_written_after_the_hook_is_taken_later(self) -> None:
        self.journal()
        self.assertIn("read when you tick", self.codex("exec-1"))
        self.assertEqual({1: "unknown"}, self.states())
        self.journal(finished("exec-1", 0))
        self.bind(receipt=1)
        self.assertEqual("current", self.check()["conditions"][self.step]["state"])
        self.codex("exec-2")
        self.journal(finished("exec-1", 0), finished("exec-2", 0), finished("exec-3", 0))
        self.codex("exec-3")
        self.assertEqual({1: "current", 2: "current", 3: "current"}, self.states())
        # A receipt older than the ones a later check looks for is still read by its own call.
        self.journal()
        for number in range(4, 22):
            self.codex(f"exec-{number}")
        self.journal(finished("exec-4", 0))
        self.bind(receipt=4)
        code = f"SELECT exit_code FROM {check_receipts.TABLE} WHERE id=4"
        self.assertEqual(0, self.conn.execute(code).fetchone()[0])

    def test_an_unclear_codex_journal_leaves_the_outcome_unknown(self) -> None:
        passed = finished("exec-1", 0)
        renamed = finished("exec-1", 0)
        renamed["payload"]["item"]["exitCode"] = renamed["payload"]["item"].pop("exit_code")
        other = {**passed, "type": "response_item"}
        forged = "Chunk ID: a1\nWall time: 1.0 seconds\nProcess exited with code 0\nOutput:\n"
        for rows in (
            (renamed,),
            (other,),
            (finished("exec-1", 0, exit_code=False),),
            (finished("exec-1", 0, status="declined"),),
            (finished("exec-1", 1, status="completed"),),
            (passed, finished("exec-1", 1)),
            (passed, renamed),
            (finished("exec-12", 0, aggregated_output="exec-1"),),
        ):
            with self.subTest(rows=rows):
                self.conn.execute(f"DELETE FROM {check_receipts.TABLE}")
                self.journal(*rows)
                self.codex("exec-1", forged)
                [receipt] = self.states()
                self.bind(receipt=receipt)
                self.assertEqual("unknown", self.check()["conditions"][self.step]["state"])
        path = self.journal(passed)
        path.unlink()
        self.assertEqual({receipt: "unknown"}, self.states())
        self.bind(receipt=receipt)
        self.assertEqual({receipt: "unknown"}, self.states())

    def test_a_check_of_another_tree_is_not_recorded(self) -> None:
        web = self.repo / "web"
        web.mkdir()
        outside = self.repo.parent.as_posix()
        for number, command in enumerate(
            (
                f"pytest {outside}/other/test_x.py",
                "pytest ../other",
                f"python {outside}/other/check.py",
                f"cd {outside} && npm test",
            )
        ):
            self.observe(tool_input={"cmd": command}, tool_use_id=f"away-{number}")
        self.assertNotIn("verification", service.get_work_item(self.conn, self.ref))
        self.observe(tool_input={"cmd": f"cd {web.as_posix()} && pytest ../норма.txt"})
        self.assertEqual("cd web && pytest ../норма.txt", self.check()["runs"][0]["command"])

    def test_batch_reads_commit_paths_once_and_keeps_each_commits_limit(self) -> None:
        def git(*args: str) -> str:
            return prepare(
                str(self.repo), "-c", "user.name=Tests", "-c", "user.email=t@example.org", *args
            ).strip()

        empty = git("rev-parse", "HEAD")
        git("add", "--", self.file.name)
        first = git("commit-tree", git("write-tree"), "-m", "root")
        (self.repo / "second").write_text("added")
        git("add", "second")
        tree = git("write-tree")
        merge = git("commit-tree", tree, "-p", first, "-p", empty, "-m", "merge")
        self.attach(empty, first, merge)
        with mock.patch.object(check_receipts, "git", wraps=check_receipts.git) as calls_to_git:
            result = self.apply(
                update={"title": "Changed"},
                checklist_ticks=[{"item_id": self.step}],
                summary={"done": "Read both", "next": "Review"},
            )
        self.assertEqual(["second", self.file.name], result["verification"]["unmentioned_paths"])
        self.assertFalse(result["verification"]["incomplete"])
        self.assertEqual(1, calls_to_git.call_count)
        with mock.patch.object(check_receipts, "MAX_FILES", 2):
            self.assertTrue(self.check()["incomplete"])
        self.attach("1" * len(empty), first[:9])
        partial = self.check()
        self.assertTrue(partial["incomplete"])
        self.assertEqual(["second", self.file.name], partial["unmentioned_paths"])

    def test_an_unreadable_or_oversize_tree_never_looks_like_a_valid_check(self) -> None:
        root = check_receipts.repository(str(self.repo))
        head, fingerprint, paths = check_receipts.snapshot(root)
        self.assertTrue(head and fingerprint)
        self.assertEqual([self.file.name], paths)
        with mock.patch.object(check_receipts, "MAX_BYTES", len(b"before")):
            self.assertEqual(fingerprint, check_receipts.snapshot(root)[1])
            self.file.write_bytes(b"before!")
            self.assertEqual((head, "", paths), check_receipts.snapshot(root))
        with mock.patch.object(check_receipts, "MAX_FILES", 1):
            (self.repo / "extra").write_bytes(b"")
            self.assertEqual((head, "", []), check_receipts.snapshot(root))
        with mock.patch.object(Path, "open", side_effect=PermissionError):
            self.assertEqual("", check_receipts.snapshot(root)[1])
        self.assertEqual(("", "", []), check_receipts.snapshot(str(self.repo.parent)))

    def test_a_deleted_file_and_the_same_bytes_in_the_index_are_different(self) -> None:
        root = check_receipts.repository(str(self.repo))
        prepare(root, "add", "--", self.file.name)
        head, staged, _ = check_receipts.snapshot(root)
        self.file.unlink()
        self.assertTrue(staged)
        changed, removed, paths = check_receipts.snapshot(root)
        self.assertEqual(head, changed)
        self.assertEqual([self.file.name], paths)
        self.assertTrue(removed)
        self.assertNotEqual(staged, removed)
        self.file.write_bytes(b"before")
        self.assertEqual(staged, check_receipts.snapshot(root)[1])

    def test_a_link_tracks_the_target_name_not_the_contents_outside_the_tree(self) -> None:
        root = check_receipts.repository(str(self.repo))
        external = self.repo.parent / "outside"
        external.write_bytes(b"original")
        link = self.repo / "shortcut"
        try:
            link.symlink_to(external)
        except OSError as error:
            self.skipTest(f"this platform refused file symlinks: {error}")
        fingerprint = check_receipts.snapshot(root)[1]
        self.assertTrue(fingerprint)
        external.write_bytes(b"changed")
        self.assertEqual(fingerprint, check_receipts.snapshot(root)[1])
        link.unlink()
        link.symlink_to(self.repo.parent / "different")
        self.assertNotEqual(fingerprint, check_receipts.snapshot(root)[1])
        with mock.patch.object(check_receipts, "MAX_BYTES", 1):
            self.assertEqual("", check_receipts.snapshot(root)[1])

    def test_receipt_is_current_only_for_the_recorded_content_and_condition(self) -> None:
        self.observe()
        self.observe()
        [run] = self.check()["runs"]
        self.assertEqual(("current", 0), (run["state"], run["exit_code"]))
        self.bind(receipt=run["id"])
        self.assertEqual(run, self.check()["conditions"][self.step])
        for read in (service.get_work_item, service.get_work_item_brief):
            self.assertNotIn("proof", read(self.conn, self.ref)["checklist"][0])
        # With no summary written there is nothing for a path to be missing from.
        self.assertEqual([], self.check()["unmentioned_paths"])
        self.apply(summary={"done": "Updated a file", "next": "Review"})
        self.assertEqual(["норма.txt"], self.check()["unmentioned_paths"])
        self.apply(summary={"done": "Updated норма.txt", "next": "Review"})
        self.assertEqual([], self.check()["unmentioned_paths"])
        self.file.write_text("after!")
        self.assertEqual("stale", self.check()["conditions"][self.step]["state"])
        with self.assertRaisesRegex(api.PlanningHttpError, "rerun"):
            self.apply(transition={"state": "review", "to_check": "Inspect the change"})
        self.bind(skip="The fixture is available only on the owner's machine.")
        self.assertEqual("skipped", self.check()["conditions"][self.step]["state"])
        self.apply(checklist_ticks=[{"item_id": self.step, "done": False}])
        self.assertEqual({}, self.check()["conditions"])
        self.apply(
            checklist=[{"id": self.step, "text": "Writes two results"}],
            checklist_reason="The task grew",
        )
        with self.assertRaisesRegex(api.PlanningHttpError, "evidence"):
            self.bind(receipt=run["id"])

    def test_missing_receipts_do_not_approve_the_condition(self) -> None:
        self.observe()
        self.bind(receipt=self.check()["runs"][0]["id"])
        self.apply(summary={"done": "Updated норма.txt", "next": "Review"})
        self.conn.execute("DROP TABLE work_item_check_receipts")
        with self.assertRaisesRegex(api.PlanningHttpError, "rerun"):
            self.apply(transition={"state": "review", "to_check": "Inspect the change"})
        self.bind(skip="Run the final check on the reviewer's machine.")
        self.apply(transition={"state": "review", "to_check": "Inspect the change"})

    def test_remapped_project_never_uses_the_previous_checkout(self) -> None:
        self.observe()
        self.bind(receipt=self.check()["runs"][0]["id"])
        self.apply(summary={"done": "Updated норма.txt", "next": "Review"})
        other = self.repo.parent / "other"
        prepare(str(self.repo), "clone", "--quiet", ".", str(other))
        self.registry.write_bytes(registry_bytes([project_entry("repo", other)]))
        with mock.patch.object(check_receipts, "git", wraps=check_receipts.git) as calls_to_git:
            result = self.check()
            self.assertNotEqual("current", result["conditions"][self.step]["state"])
            self.assertTrue(result["incomplete"])
            with self.assertRaisesRegex(api.PlanningHttpError, "rerun"):
                self.apply(transition={"state": "review", "to_check": "Inspect the change"})
        self.assertNotIn(
            str(self.repo), [command.args[0] for command in calls_to_git.call_args_list]
        )

    def test_registered_linked_checkout_stays_valid_until_removed(self) -> None:
        other = str(self.repo.parent / "linked")
        prepare(str(self.repo), "worktree", "add", "--detach", other)
        self.observe(cwd=other)
        self.assertEqual("current", self.check()["runs"][0]["state"])
        prepare(str(self.repo), "worktree", "remove", other)
        prepare(str(self.repo), "clone", "--quiet", ".", other)
        self.assertNotEqual("current", self.check()["runs"][0]["state"])

    def test_missing_exit_failed_newer_check_and_unrelated_holders(self) -> None:
        self.observe(session_id="unrelated")
        self.observe(tool_input={"cmd": "pytest || true"})
        self.assertNotIn("verification", service.get_work_item(self.conn, self.ref))
        self.observe(tool_response={"output": "Process exited with code 0"})
        self.assertEqual("unknown", self.check()["runs"][0]["state"])
        self.observe(tool_use_id="two")
        self.bind(receipt=self.check()["runs"][0]["id"])
        self.observe(tool_use_id="three", tool_response={"exit_code": 1})
        self.assertEqual("failed", self.check()["runs"][0]["state"])
        self.assertEqual("stale", self.check()["conditions"][self.step]["state"])
        other = service.create_work_item(self.conn, space="CHK", title="Other", projects=["repo"])
        self.ref = other["reference"]
        self.step = self.apply(checklist=["Other condition"], claim=True)["checklist"][0]["id"]
        with self.assertRaisesRegex(api.PlanningHttpError, "evidence"):
            self.bind(receipt=1)
        self.observe(tool_use_id="ambiguous")
        self.assertEqual(
            3, self.conn.execute(f"SELECT count(*) FROM {check_receipts.TABLE}").fetchone()[0]
        )
        with self.assertRaises(model.PlanningError):
            service.set_checklist(
                self.conn, self.ref, [{"text": "Injected", "proof": {"receipt": 1}}]
            )
