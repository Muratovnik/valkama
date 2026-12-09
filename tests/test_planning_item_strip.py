"""The card and tree strip uses Planning history and per-holder activity."""

from __future__ import annotations

import os
import tempfile
import unittest
from unittest import mock

from server import store
from server.planning import calls, item_strip, request_model, requests, service


def at(minute: int) -> str:
    return f"2025-03-20T14:{minute:02d}:00Z"


def actor(session: str, agent: str | None = None) -> calls.Identity:
    return calls.Identity(
        state=calls.CONFIRMED,
        source=calls.CLAUDE_HOOK,
        session_id=session,
        agent_id=agent,
    )


def activity(
    item: str, session: str, start: int, end: int, state: str | None, agent: str = ""
) -> dict:
    return {
        "work_item_id": item,
        "session_id": session,
        "agent_id": agent,
        "started_at": at(start),
        "ended_at": at(end),
        "state": state,
    }


def lane(records: list[dict], *fields: str) -> list[tuple]:
    return [tuple(record[key] for key in ("start_at", "end_at", *fields)) for record in records]


class ItemStripTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(
            mock.patch.dict(os.environ, {"VALKAMA_DB": os.path.join(directory, "store.sqlite3")})
        )
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Laboratory", key="LAB")

    def make(
        self,
        title: str,
        *,
        state: str | None = None,
        kind: str = "task",
        parent: str | None = None,
        acceptance: str | None = None,
    ) -> tuple[str, str]:
        row = service.create_work_item(
            self.conn,
            space="LAB",
            title=title,
            state=state,
            kind=kind,
            parent=parent,
            acceptance=acceptance,
        )
        item_id = row["work_item_id"]
        self.conn.execute(
            "UPDATE work_items SET created_at=? WHERE work_item_id=?", (at(0), item_id)
        )
        self.conn.execute(
            "UPDATE work_item_events SET created_at=? WHERE work_item_id=?", (at(0), item_id)
        )
        self.conn.commit()
        return item_id, row["reference"]

    def move_clock(self, item: str, after: int, to: int) -> None:
        self.conn.execute(
            "UPDATE work_item_events SET created_at=? WHERE id>? AND work_item_id=?",
            (at(to), after, item),
        )
        self.conn.commit()

    def tail(self) -> int:
        return int(self.conn.execute("SELECT max(id) FROM work_item_events").fetchone()[0])

    def claim(self, item: str, reference: str, who: calls.Identity, when: int) -> None:
        previous = self.tail()
        with calls.bind(who, "claim_work_item"):
            service.claim_work_item(self.conn, reference, force=True)
        self.move_clock(item, previous, when)

    def test_checklist_claim_uses_confirmed_holder_and_ends_on_release(self) -> None:
        item, reference = self.make("One card", state="ready", acceptance="assignment")
        previous = self.tail()
        service.set_checklist(self.conn, reference, ["Inspect sample"])
        self.move_clock(item, previous, 1)
        step = service.get_work_item(self.conn, reference)["checklist"][0]["id"]
        previous = self.tail()
        with calls.bind(actor("parent", "subagent"), "claim_work_item_checklist_item"):
            service.claim_checklist_item(self.conn, reference, step)
        self.move_clock(item, previous, 2)
        previous = self.tail()
        service.set_checklist(self.conn, reference, ["Inspect sample", "Log result"])
        self.move_clock(item, previous, 3)
        previous = self.tail()
        with calls.bind(actor("parent", "subagent"), "claim_work_item_checklist_item"):
            service.claim_checklist_item(self.conn, reference, step, release=True)
        self.move_clock(item, previous, 5)

        found = item_strip.read_step_holds(self.conn, [item], start_at=at(0), end_at=at(9))

        self.assertEqual(
            lane(found, "session_id", "agent_id"), [(at(2), at(5), "parent", "subagent")]
        )

    def test_simultaneous_takeover_release_and_state_clip(self) -> None:
        item, reference = self.make("Collect samples", state="ready", acceptance="assignment")
        self.claim(item, reference, actor("first"), 2)
        self.claim(item, reference, actor("second"), 4)
        self.claim(item, reference, actor("third", "helper"), 4)
        previous = self.tail()
        with calls.bind(actor("third", "helper"), "claim_work_item"):
            service.claim_work_item(self.conn, reference, release=True)
        self.move_clock(item, previous, 8)
        self.claim(item, reference, actor("fourth"), 10)
        previous = self.tail()
        with calls.bind(actor("fourth"), "transition_work_item"):
            service.set_summary(self.conn, reference, {"done": "Collected", "next": "Review"})
            service.transition_work_item(
                self.conn, reference, "review", to_check="Read the samples"
            )
        self.move_clock(item, previous, 13)

        (strip,) = item_strip.read_item_strip(self.conn, item, start_at=at(3), end_at=at(14))
        self.assertEqual(
            lane(strip["holders"], "session_id", "agent_id", "unknown_reason"),
            [
                (at(3), at(4), "first", None, None),
                (at(4), at(8), "third", "helper", None),
                (at(10), at(13), "fourth", None, None),
            ],
        )
        self.assertEqual(
            lane(strip["states"], "category"),
            [
                (at(3), at(8), "active"),
                (at(8), at(10), "ready"),
                (at(10), at(13), "active"),
                (at(13), at(14), "review"),
            ],
        )

    def test_old_events_expose_unknown_holder_and_state_without_live_backfill(self) -> None:
        item, _ = self.make("Gather notes")
        self.conn.execute("DELETE FROM work_item_events WHERE work_item_id=?", (item,))
        self.conn.executemany(
            "INSERT INTO work_item_events(work_item_id,action,detail,created_at) VALUES (?,?,?,?)",
            [
                (item, "transitioned", "obsolete-status: note", at(1)),
                (item, "released", "old holder", at(2)),
                (item, "claimed", "", at(2)),
                (item, "released", "", at(4)),
                (item, "transitioned", "dev: note", at(5)),
                (item, "claimed", "", at(5)),
                (item, "released", "historical holder", at(6)),
                (item, "claimed", "", at(7)),
            ],
        )
        (strip,) = item_strip.read_item_strip(self.conn, item, start_at=at(0), end_at=at(8))
        self.assertEqual(
            lane(strip["states"], "category", "unknown_reason"),
            [(at(0), at(5), None, "state_unavailable"), (at(5), at(8), "active", None)],
        )
        self.assertEqual(
            lane(strip["holders"], "holder", "unknown_reason"),
            [
                (at(0), at(2), "old holder", "hold_start_unavailable"),
                (at(2), at(4), None, "holder_unavailable"),
                (at(5), at(6), "historical holder", None),
                (at(7), at(8), None, "hold_end_unavailable"),
            ],
        )
        self.assertEqual(
            lane(strip["held_idle"], "unknown_reason"),
            [
                (at(0), at(2), "hold_start_unavailable"),
                (at(2), at(4), "holder_unavailable"),
                (at(5), at(6), "activity_unavailable"),
                (at(7), at(8), "hold_end_unavailable"),
            ],
        )

    def test_owner_questions_overlap_and_revised_answer_keeps_first_end(self) -> None:
        item, reference = self.make("Choose a test route")
        fields = [
            {"id": "reply", "label": "Reply", "type": "text", "required": True, "options": []}
        ]
        with mock.patch.object(request_model, "now", return_value=at(1)):
            first = requests.create(
                self.conn,
                reference,
                kind="question",
                prompt="Which route?",
                fields=fields,
            )["request_id"]
        with mock.patch.object(request_model, "now", return_value=at(3)):
            overlapping = requests.create(
                self.conn,
                reference,
                kind="question",
                prompt="Which day?",
                fields=fields,
            )["request_id"]
            comment = service.comment_work_item(self.conn, reference, "Record the sample")
            requests.create_list(self.conn, item, comment["comment_id"], ("Notes", fields))
        with mock.patch.object(request_model, "now", return_value=at(5)):
            requests.resolve(
                self.conn,
                first,
                status="answered",
                answers={"reply": "Route A"},
                expected_revision=0,
            )
        with mock.patch.object(request_model, "now", return_value=at(9)):
            requests.change(
                self.conn,
                first,
                answers={"reply": "Route B"},
                expected_revision=1,
            )
        self.conn.execute(
            "UPDATE work_item_requests SET expires_at=? WHERE request_id=?",
            (at(7), overlapping),
        )

        (strip,) = item_strip.read_item_strip(self.conn, item, start_at=at(2), end_at=at(10))
        self.assertEqual(
            lane(strip["questions"], "request_id", "unknown_reason"),
            [(at(2), at(5), first, None), (at(3), at(7), overlapping, None)],
        )
        self.conn.execute("DELETE FROM work_item_request_answers WHERE request_id=?", (first,))
        (old_strip,) = item_strip.read_item_strip(self.conn, item, start_at=at(2), end_at=at(10))
        self.assertEqual(
            lane(old_strip["questions"], "request_id", "unknown_reason"),
            [(at(2), at(9), first, "question_end_unavailable"), (at(3), at(7), overlapping, None)],
        )

    def test_idle_uses_exact_holder_same_item_and_real_activity_classes(self) -> None:
        root, root_ref = self.make(
            "Field survey", kind="goal", state="ready", acceptance="assignment"
        )
        child, child_ref = self.make("Survey the east bank", parent=root_ref)
        other, _ = self.make("Do the accounts")
        hidden, _ = self.make("Run an additional survey", parent=root_ref)
        self.claim(child, child_ref, actor("session", "worker"), 1)
        rows = [
            activity(child, "session", 2, 4, "model", "worker"),
            activity(child, "session", 3, 5, "tool", "worker"),
            activity(child, "session", 5, 6, "hook", "worker"),
            activity(child, "session", 7, 8, "background", "worker"),
            activity(child, "session", 8, 9, "gap", "worker"),
            activity(child, "session", 6, 8, None, "worker"),
            activity(child, "session", 1, 2, "model"),
            activity(child, "session", 6, 9, "model", "sibling"),
            activity(other, "session", 1, 10, "model", "worker"),
            activity(hidden, "session", 1, 10, "model", "worker"),
        ]

        strips = item_strip.read_item_strip(
            self.conn,
            root,
            start_at=at(1),
            end_at=at(10),
            descendants=True,
            activity=rows,
            visible_item_ids={root, child, other},
        )
        self.assertEqual([strip["work_item_id"] for strip in strips], [root, child])
        root_strip, child_strip = strips
        self.assertEqual(root_strip["held_idle"], [])
        self.assertEqual(lane(root_strip["states"], "category"), [(at(1), at(10), "container")])
        self.assertEqual(child_strip["parent_id"], root)
        self.assertEqual(
            lane(child_strip["held_idle"], "unknown_reason"),
            [(at(1), at(2), None), (at(6), at(7), "activity_unavailable"), (at(8), at(10), None)],
        )

    def test_exact_half_open_boundaries_and_empty_hidden_root(self) -> None:
        item, reference = self.make("Send a sample")
        self.claim(item, reference, actor("sender"), 2)
        (before_claim,) = item_strip.read_item_strip(self.conn, item, start_at=at(0), end_at=at(2))
        self.assertEqual(before_claim["holders"], [])
        self.assertEqual(
            item_strip.read_item_strip(
                self.conn, item, start_at=at(0), end_at=at(2), visible_item_ids=set()
            ),
            [],
        )
        with self.assertRaises(ValueError):
            item_strip.read_item_strip(self.conn, item, start_at=at(2), end_at=at(2))
