"""A small optional continuation must not broaden the default card or act on stale advice."""

from __future__ import annotations

from server.planning import api, model, service
from tests.test_planning_card import FOLLOWER, HOLDER, CardCase, compact


class ContinuationTests(CardCase):
    def test_chain_has_just_the_direct_result(self) -> None:
        first = self.item("Design")
        middle = self.item("Implement")
        self.ref = self.item("Check result", state="ready", acceptance="assignment")
        for ref, successor, done in [(first, middle, "old"), (middle, self.ref, "tested")]:
            self.agent(
                "apply_work_item_changes",
                id=ref,
                claim=True,
                links=[{"other": successor, "kind": "blocks"}],
                summary={"done": done, "next": "verify on real data"},
                transition={"state": "done"},
            )
        before = self.read()
        self.assertNotIn("continuation", before)
        self.assertEqual(compact(before), compact(self.read(continuation=False)))
        read = self.agent("get_work_item", id=self.ref, continuation=True)
        block = read["continuation"]["blockers_in_space"]
        self.assertEqual([b["reference"] for b in block["items"]], [middle])
        self.assertTrue(block["items"][0]["closed"])
        self.assertEqual(block["items"][0]["summary"]["done"]["text"], "tested")
        self.assertFalse(block["more"])
        claim = self.agent("claim_ready_work_item", space="CRD", continuation=True)
        self.assertEqual(claim["continuation"]["blockers_in_space"], block)

    def test_previous_holder_report_and_newer_discussion(self) -> None:
        self.ref = self.item("Resume")
        self.agent(
            "apply_work_item_changes",
            id=self.ref,
            claim=True,
            summary={"done": "tested", "next": "send for review"},
        )
        self.assertFalse(self.read(continuation=True)["continuation"]["check_newer_comment"])
        release = self.agent("claim_work_item", id=self.ref, release=True, continuation=True)
        self.assertNotIn("continuation", release)
        self.agent("apply_work_item_changes", id=self.ref, comment={"body": "wait for data"})
        claim = self.agent("claim_work_item", FOLLOWER, id=self.ref, continuation=True)
        part = claim["continuation"]
        self.assertEqual(part["claim_ref"], claim["claim_ref"])
        self.assertEqual(part["revision"], claim["revision"])
        self.assertTrue(part["check_newer_comment"])
        self.assertEqual(part["latest_comment"]["text"], "wait for data")
        self.assertTrue(part["summary"]["at"])
        self.assertTrue(part["summary"]["author"])
        self.assertEqual(part["summary"]["next"]["text"], "send for review")

    def test_comment_lists_cannot_displace_the_owner_question(self) -> None:
        self.ref = self.item("Need a choice")
        self.agent(
            "create_work_item_request",
            id=self.ref,
            kind="question",
            prompt="Approve the cut?",
            fields=[
                {"id": "go", "label": "Go", "type": "boolean", "required": True, "options": []},
            ],
        )
        for index in range(4):
            self.agent(
                "apply_work_item_changes",
                id=self.ref,
                comment={
                    "body": f"Optional suggestions {index}",
                    "list": {"label": "Pick any", "options": [{"id": "a", "label": "One"}]},
                },
            )
        page = self.read(continuation=True)["continuation"]["questions"]
        self.assertEqual(["Approve the cut?"], [item["text"] for item in page["items"]])
        self.assertFalse(page["more"])

    def test_long_discussion_and_question(self) -> None:
        self.ref = self.item("Read a question")
        for index in range(6):
            self.agent(
                "apply_work_item_changes", id=self.ref, comment={"body": f"{index}" + "x" * 900}
            )
        self.agent(
            "create_work_item_request",
            id=self.ref,
            kind="question",
            prompt="Ship?",
            fields=[
                {"id": "go", "label": "Go", "type": "boolean", "required": True, "options": []}
            ],
        )
        part = self.read(continuation=True)["continuation"]
        self.assertEqual(part["questions"]["items"][0]["text"], "Ship?")
        self.assertEqual(len(part["threads"]["items"]), 3)
        self.assertTrue(part["threads"]["more"])
        self.assertTrue(part["latest_comment"]["clipped"])
        self.assertLess(len(compact(part)), 2700)
        with self.assertRaises(api.PlanningHttpError):
            self.read(continuation="yes")

    def test_omissions_no_empty_claim_and_no_foreign_report(self) -> None:
        self.ref = self.item("Do not inherit authority")
        empty = self.agent("claim_ready_work_item", space="CRD", continuation=True)
        self.assertNotIn("continuation", empty)
        service.create_planning_space(self.conn, name="Other", key="OTHER")
        other = service.create_work_item(self.conn, space="OTHER", title="Foreign")
        self.agent(
            "apply_work_item_changes",
            id=other["reference"],
            links=[{"kind": "blocks", "other": self.ref}],
            summary={"done": "other space", "next": "PRIVATE STEP"},
        )
        for i in range(5):
            self.agent(
                "apply_work_item_changes",
                id=self.item(str(i)),
                links=[{"kind": "blocks", "other": self.ref}],
                summary={"done": "y" * 600, "next": "next"},
            )
        result = self.read(continuation=True)["continuation"]
        self.assertNotIn("PRIVATE STEP", compact(result))
        rows = result["blockers_in_space"]
        self.assertTrue(rows["more"])
        self.assertEqual(len(rows["items"]), 3)
        self.assertTrue(rows["items"][0]["summary"]["done"]["clipped"])

    def test_session_check_is_scoped_and_does_not_assign_a_commit(self) -> None:
        self.ref = self.item("Own")
        other = self.item("Theirs")
        self.agent("apply_work_item_changes", id=self.ref, claim=True, checklist=["inspect"])
        self.agent("claim_work_item", FOLLOWER, id=other)
        identity = service.get_work_item(self.conn, self.ref)["work_item_id"]
        self.conn.execute(
            "INSERT INTO work_item_projects(work_item_id, project_id, source) VALUES(?,?,?)",
            (identity, "alpha", "named"),
        )
        for owner, letter in [(HOLDER, "a"), (FOLLOWER, "b")]:
            self.conn.execute(
                "INSERT INTO commits(project_id, hash, subject, session_id, reported_at)"
                " VALUES ('alpha', ?, 'proof', ?, '2026-11-17T09:00:00.000Z')",
                (letter * 40, owner),
            )
        self.conn.commit()
        part = self.agent("get_work_item", id=self.ref, session_check=True)["session_check"]
        own = part["held_in_space"]["items"]
        self.assertEqual([self.ref], [item["reference"] for item in own])
        self.assertEqual("inspect", own[0]["first_open"]["text"])
        self.assertNotIn(other, compact(part))
        self.assertEqual(
            [{"project_id": "alpha", "hash": "a" * 40}],
            part["unattached_in_item_projects"]["items"],
        )
        self.assertEqual(
            0, self.conn.execute("SELECT COUNT(*) FROM work_item_commits").fetchone()[0]
        )
        with self.assertRaises(model.PlanningError):
            self.read(session_check=True)
