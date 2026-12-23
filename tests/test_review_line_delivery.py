"""An owner's line remarks survive ordinary history and reach the original holder once."""

from __future__ import annotations

import json

from server import commit_diff, mcp_surface
from server.hooks import notify
from server.planning import api, calls, model, person_events, request_model, requests

from .commit_fixtures import CLAUDE, PROJECT
from .test_commits_rewrite import OTHER, RewriteCase
from .test_planning_review import ANSWER, FIELD, PERSON, SESSION_A, ReviewHarness

#: The document its made-up repositories hold, never this repository's.
NAMES_ONLY = ("README.md",)


class ReviewLineDeliveryTests(RewriteCase):
    def test_reports_individual_paths_and_limits_the_list(self) -> None:
        card = self.task("Describe changed paths", PROJECT)
        self.claim(card)
        self.tool(
            "apply_work_item_changes",
            id=card,
            summary={"done": "Started", "next": "Name the paths"},
        )
        seen = []
        mentioned: list[str] = []
        for size in (1, 2, 128, 129):
            with self.subTest(count=size):
                names = [f"change {size}-{n:03d}.txt" for n in range(size)]
                for name in names:
                    (self.repository / name).write_text("content")
                self.git("add", "-A")
                self.git("commit", "-qm", "add changed paths")
                self.taken()
                report = self.tool("get_work_item", id=card)["verification"]
                self.assertEqual(size > 128, report["incomplete"])
                seen.extend(names[:128])
                self.assertEqual(
                    sorted(n for n in seen if n not in mentioned), report["unmentioned_paths"]
                )
                if size <= 2:
                    mentioned.extend(names)
                    self.tool(
                        "apply_work_item_changes",
                        id=card,
                        summary={"done": ", ".join(mentioned), "next": "Inspect the change"},
                    )
                    self.assertEqual(
                        [], self.tool("get_work_item", id=card)["verification"]["unmentioned_paths"]
                    )

    def test_file_directory_swaps_never_read_a_nested_patch(self) -> None:
        card = self.task("Only read the selected file", PROJECT)
        self.claim(card)
        item_id = self.identity(card)
        entry = self.repository / "common"
        normal = self.repository / "common.txt"
        entry.write_text("before")
        self.git("add", entry.name)
        self.git("commit", "-qm", "add file")
        self.taken()
        for as_directory in (True, False):
            with self.subTest(directory=as_directory):
                if as_directory:
                    entry.unlink()
                    entry.mkdir()
                    (entry / ".env.local").write_text("private fixture")
                else:
                    (entry / ".env.local").unlink()
                    entry.rmdir()
                    entry.write_text("after")
                normal.write_text("present " + str(as_directory))
                self.git("add", "-A")
                self.git("commit", "-qm", "replace file or directory")
                self.taken()
                head = self.place.head()
                listed = commit_diff.read_changes(self.conn, PROJECT, head, None, item_id)
                self.assertIn(entry.name, listed["files"])
                self.assertNotIn("common/.env.local", listed["files"])
                with self.assertRaises(ValueError):
                    commit_diff.read_changes(self.conn, PROJECT, head, entry.name, item_id)
                patch = commit_diff.read_changes(self.conn, PROJECT, head, normal.name, item_id)
                self.assertIn("+present ", patch["patch"])

    def test_a_changed_password_and_a_binary_file_give_no_content(self) -> None:
        card = self.task("Read only what may be shown", PROJECT)
        self.claim(card)
        item_id = self.identity(card)
        (self.repository / "settings.txt").write_text("password = not-a-real-one\n")
        (self.repository / "notes.txt").write_text("the password is asked for on start\n")
        (self.repository / "picture.bin").write_bytes(b"\0private fixture")
        self.git("add", "-A")
        self.git("commit", "-qm", "add settings, notes and a picture")
        self.taken()
        head = self.place.head()

        def read(name: str) -> dict:
            return commit_diff.read_changes(self.conn, PROJECT, head, name, item_id)

        with self.assertRaises(ValueError) as refused:
            read("settings.txt")
        self.assertNotIn("not-a-real-one", str(refused.exception))
        self.assertEqual({"patch": "", "binary": True, "truncated": False}, read("picture.bin"))
        self.assertIn("+the password is asked for on start", read("notes.txt")["patch"])

    def test_return_two_notes_shift_and_rewrite_the_checked_lines(self) -> None:
        card = self.task("Check the two return paths", PROJECT)
        self.claim(card)
        item_id = self.identity(card)
        base = self.place.head()
        source = self.repository / "README.md"
        source.write_text("before\nchecked value\nsecond value\n", encoding="utf-8")
        self.git("add", source.name)
        self.git("commit", "-qm", "add the checked lines")
        checked = self.place.head()
        self.taken()
        listing = commit_diff.read_changes(self.conn, PROJECT, checked, None, item_id)
        self.assertEqual(base, listing["base"])
        self.assertIn(source.name, listing["files"])
        patch = commit_diff.read_changes(self.conn, PROJECT, checked, source.name, item_id)
        added = [
            line[1:]
            for line in patch["patch"].splitlines()
            if line.startswith("+") and not line.startswith("+++")
        ]
        self.assertEqual(["before", "checked value", "second value"], added)
        anchor = {
            "project": PROJECT,
            "commit": checked,
            "base": base,
            "path": source.name,
            "side": "new",
        }
        notes = [
            {**anchor, "start": 2, "end": 2, "comment": "Review @someone", "quote": added[1]},
            {**anchor, "start": 3, "end": 3, "comment": "Check the error path"},
        ]
        note = "Please correct both lines\n\n~~~valkama-review-v1\n" + json.dumps(notes) + "\n~~~"
        sent = self.tool(
            "apply_work_item_changes",
            id=card,
            summary={"done": "Implemented", "next": "Review"},
            transition={"state": "review", "to_check": "Inspect the two changed lines"},
        )
        request = sent["applied"]["transition"]["review_request_id"]
        self.claude()
        self.claude(session=OTHER)
        path = "/api/planning/request/answer"
        body = {
            "id": request,
            "expected_revision": 0,
            "answers": {"answer": "return"},
            "note": note,
        }
        with calls.bind(calls.browser(), path):
            answer = api.handle_post(self.conn, path, body)
            assert answer is not None
            status, _ = answer
            self.assertEqual(200, status)
            self.conn.commit()
            with self.assertRaises((model.PlanningError, api.PlanningHttpError)):
                api.handle_post(self.conn, path, body)
            self.conn.rollback()
        self.assertEqual(note, requests.get(self.conn, request)["note"])
        self.assertEqual(b"", self.claude(session=OTHER)[0])
        stdout, stderr = self.claude()
        self.assertEqual("", stderr)
        notice = json.loads(stdout)["hookSpecificOutput"]["additionalContext"]
        self.assertEqual(1, notice.count("- question_answered at"))
        self.assertIn("Please correct both lines", notice)
        self.assertIn(f"2 line remarks; read with get_work_item_request id={request}", notice)
        self.assertEqual(1, notice.count("get_work_item_request id="))
        for private in ("@someone", "checked value", "second value", "valkama-review-v1"):
            self.assertNotIn(private, notice)
        self.assertEqual(b"", self.claude()[0])
        retrieved = self.tool("get_work_item_request", id=request)
        self.assertEqual(note, retrieved["note"])
        receipts = retrieved["delivery"]
        self.assertEqual([(CLAUDE, "hook_output")], [(r["session"], r["state"]) for r in receipts])
        # Preserve the reviewed head on main so we can exercise both an ordinary
        # descendant and an actual post-rewrite of the precise reviewed commit.
        self.git("switch", "-qc", "line-shift")
        source.write_text("new first line\nbefore\nchecked value\nsecond value\n", encoding="utf-8")
        self.git("add", source.name)
        self.git("commit", "-qm", "shift the checked line")
        self.taken()
        self.assertNotEqual(checked, self.place.head())
        self.assertEqual(
            patch, commit_diff.read_changes(self.conn, PROJECT, checked, source.name, item_id)
        )
        self.git("switch", "-q", "main")
        source.write_text("different implementation\n", encoding="utf-8")
        self.git("add", source.name)
        self.git("commit", "-q", "--amend", "--no-edit")
        replacement = self.place.head()
        self.taken()
        self.assertEqual(replacement, self.rewritten()[checked])
        attached = self.tool("get_work_item", id=card, parts="commits")["commits"]
        self.assertNotIn(checked, [entry["hash"] for entry in attached])
        self.assertIn(replacement, [entry["hash"] for entry in attached])
        with self.assertRaisesRegex(ValueError, "no local attachment"):
            commit_diff.read_changes(self.conn, PROJECT, checked, source.name, item_id)
        current = commit_diff.read_changes(self.conn, PROJECT, replacement, source.name, item_id)
        self.assertIn("+different implementation", current["patch"])
        self.assertEqual(note, requests.get(self.conn, request)["note"])
        self.assertNotIn("different implementation", note)
        self.assertNotIn("second value", note)


class ReviewNoticeControlTests(ReviewHarness):
    def notice(self, request: str, choice: str, note: str) -> tuple[dict, str]:
        body = self.answer(request, answers={"answer": choice}, note=note)
        self.write(PERSON, ANSWER, body)
        event = person_events._request_entry(
            self.conn, "question_answered", "2026-01-02T03:04:05Z", "request_answered", request
        )
        text, _shown = notify.notice(
            [(self.ref, "Sample", [event])], orchestrator=True, wake=False, characters=1000
        )
        self.assertLessEqual(len(text), 1000)
        return event, text

    def test_batch_refuses_malformed_input_and_keeps_internals_out_of_existing_write_shape(
        self,
    ) -> None:
        row = {
            "project": "demo",
            "commit": "a" * 40,
            "base": "",
            "path": "example.py",
            "side": "new",
            "start": 2,
            "end": 2,
            "comment": "private text",
        }
        marker = "~~~valkama-review-v1\n"
        for payload in (
            "not JSON private text\n~~~",
            json.dumps([row] * 13) + "\n~~~",
            "private text",
        ):
            with self.subTest(payload=payload[:20]):
                self.assertEqual(
                    ("Summary", 0),
                    request_model.split_review_note("Summary\n\n" + marker + payload),
                )
        request = self.to_review()
        bundle = marker + json.dumps([row]) + "\n~~~"
        entry, notice = self.notice(request, "return", "Summary " * 400 + "\n\n" + bundle)
        self.assertEqual(1, entry["line_remark_count"])
        self.assertNotIn("line_remark_count", person_events.for_write_answer(entry))
        self.assertIn(f"1 line remark; read with get_work_item_request id={request}", notice)
        self.assertNotIn("private text", notice)

    def test_ordinary_answer_and_unannotated_return_have_no_review_pointer(self) -> None:
        generic = mcp_surface.call_tool(
            self.conn,
            "create_work_item_request",
            {"id": self.ref, "kind": "question", "prompt": "Choose a direction", "fields": [FIELD]},
            meta={"sessionId": SESSION_A},
        )
        self.conn.commit()
        assert isinstance(generic, dict)
        request = generic["request_id"]
        entry, answer = self.notice(request, "return", "Ordinary answer")
        self.assertNotIn("line_remark_count", entry)
        self.assertIn("Ordinary answer", answer)
        self.assertNotIn("get_work_item_request id=", answer)
        entry, returned = self.notice(self.to_review(), "return", "Ordinary return")
        self.assertNotIn("line_remark_count", entry)
        self.assertIn("Ordinary return", returned)
        self.assertNotIn("get_work_item_request id=", returned)
