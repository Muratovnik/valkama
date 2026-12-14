"""An interrupted Codex turn can continue without another prompt hook.

Read the session and its items together, through the ordinary hook and usage readers.
"""

from __future__ import annotations

import uuid
from datetime import timedelta
from unittest import mock

from server.hooks import ingest, normalize
from server.planning import leases, live_work, participation
from tests.usage_fixtures import START, Case, CodexRun, stamp

RESUME = "resume_interrupted_task"


class ResumedWorkTests(Case):
    def setUp(self) -> None:
        super().setUp()
        self.thread = str(uuid.uuid4())
        path = self.root / "codex" / "2030/03/04" / f"rollout-{self.thread}.jsonl"
        self.rollout = CodexRun(path, self.thread)
        self.hook("session-start", 0, "startup")
        self.hook("user-prompt-submit", 1)
        self.claimed = []
        for title in ("Earlier", "Current"):
            reference, identity = self.item(title)
            self.claim(self.thread, reference, 2)
            self.claimed.append({"reference": reference, "work_item_id": identity, "checklist": []})
        self.hook("session-start", 20, "resume")

    def hook(self, event: str, at: float, source: str = "", *, agent: str = "") -> None:
        record = normalize.lifecycle_event(
            "codex",
            event,
            {
                "session_id": self.thread,
                "transcript_path": str(self.rollout.path),
                "source": source,
                "agent_id": agent,
            },
            event_uid=str(uuid.uuid4()),
            occurred_at=stamp(at),
        )
        assert record is not None
        ingest.record(self.conn, record, delivery="direct")
        self.conn.commit()

    def placement(self, at: float) -> live_work.Placement:
        with mock.patch.object(leases, "utc_now", return_value=START + timedelta(seconds=at)):
            return live_work.placed(self.conn, self.claimed, settings=participation.load(self.conn))

    def check_work(self, working: bool, at: float = 60, *, asked: int | None = None) -> None:
        view = self.placement(at)
        session = view.sessions[self.thread]
        expected = ["held", "working"] if working else ["waiting", "waiting"]
        self.assertEqual(expected, [row["state"] for row in view.live.values()])
        self.assertEqual(expected[-1], session.state)
        self.assertEqual(working, bool(session.turn and session.turn["state"] == "working"))
        self.assertEqual(asked is not None, session.asks)
        if asked is not None:
            since = stamp(asked).replace(".000Z", "Z")
            self.assertEqual(
                {"state": "waiting", "wait_reason": "question", "since": since}, session.turn
            )
            for row in view.live.values():
                self.assertTrue(row["asks"])
                self.assertEqual("question", row["wait_reason"])
                self.assertEqual(since, row["asked_at"])

    def test_a_continued_turn_pauses_for_an_answer_even_with_later_usage(self) -> None:
        self.rollout.started(16, RESUME)
        self.rollout.call(21, "q", "request_user_input")
        self.read()
        self.check_work(False, asked=21)
        self.rollout.usage_record(27, input_tokens=8, cached=0, output=2)
        self.read()
        self.check_work(False, at=1800, asked=21)
        self.rollout.output(1900, "q")
        self.read()
        self.check_work(True, at=1910)

    def test_the_same_continued_turn_can_still_be_waiting_across_an_opening(self) -> None:
        self.rollout.started(21, RESUME)
        self.rollout.call(22, "q", "request_user_input")
        self.read()
        self.check_work(False, asked=22)
        self.hook("session-start", 23, "resume")
        self.check_work(False)
        self.rollout.usage_record(24, input_tokens=8, cached=0, output=2)
        self.read()
        self.check_work(False, asked=22)
        self.hook("user-prompt-submit", 25)
        self.check_work(True)

    def test_a_prompt_stops_waiting_as_soon_as_the_answer_arrives(self) -> None:
        self.hook("user-prompt-submit", 25)
        self.rollout.started(26)
        self.rollout.call(27, "q", "request_user_input")
        self.read()
        self.check_work(False, asked=27)
        self.rollout.output(30, "q")
        self.read()
        self.check_work(True)

    def test_a_later_prompt_or_an_end_wins_before_the_next_read(self) -> None:
        self.rollout.started(21, RESUME)
        self.rollout.call(23, "q", "request_user_input")
        self.read()
        self.check_work(False, asked=23)
        self.hook("user-prompt-submit", 24)
        self.check_work(True)
        self.hook("stop", 25)
        self.check_work(False)

    def test_work_beside_a_question_keeps_the_session_busy_until_it_finishes(self) -> None:
        self.rollout.started(21, RESUME)
        self.rollout.call(22, "a", "request_user_input_async")
        self.read()
        self.check_work(True)
        self.rollout.call(23, "q", "request_user_input")
        self.read()
        self.check_work(True)
        self.rollout.output(26, "a")
        self.read()
        self.check_work(False, asked=26)
        self.rollout.complete(27)
        self.read()
        self.check_work(False)

    def test_a_waiting_parent_does_not_hide_work_done_by_a_child(self) -> None:
        self.rollout.started(21, RESUME)
        self.rollout.call(22, "q", "request_user_input")
        self.read()
        self.hook("subagent-start", 25, agent="child")
        self.write(self.thread, str(self.claimed[0]["reference"]), 27, "child")
        view = self.placement(30)
        self.assertEqual(["working", "held"], [row["state"] for row in view.live.values()])
        session = view.sessions[self.thread]
        self.assertEqual((session.state, session.subagents), ("working", 1))
        self.assertEqual(
            session.turn,
            {
                "state": "waiting",
                "wait_reason": "question",
                "since": stamp(22).replace(".000Z", "Z"),
            },
        )
        self.hook("subagent-stop", 32, agent="child")
        self.check_work(False, asked=22)

    def test_only_the_item_in_use_moves_on_a_continued_turn(self) -> None:
        # The rollout can precede the hook. A later call across a read boundary
        # confirms which side of that start the work is on.
        self.rollout.started(16.75, RESUME)
        self.read()
        self.check_work(False)
        self.rollout.call(21, "tool")
        self.read()
        self.check_work(True)
        self.hook("session-start", 23, "compact")
        self.check_work(True)
        self.check_work(True, at=21 + live_work.TURN_SILENT.total_seconds())
        self.check_work(False, at=22 + live_work.TURN_SILENT.total_seconds())
        self.rollout.usage_record(26, input_tokens=7, cached=0, output=1)
        self.read()
        self.check_work(True, at=22 + live_work.TURN_SILENT.total_seconds())
        self.rollout.complete(27)
        self.read()
        self.check_work(False)

    def test_another_opening_cannot_replay_work_from_the_old_turn(self) -> None:
        self.rollout.started(21.1, RESUME)
        self.read()
        self.check_work(True)
        self.hook("session-start", 21.3, "resume")
        self.rollout.settings(23)
        self.read()
        self.check_work(False)

    def test_a_stop_takes_effect_before_the_rollout_catches_up(self) -> None:
        self.rollout.started(21, RESUME)
        self.read()
        self.check_work(True)
        self.hook("stop", 24)
        self.check_work(False)

    def test_a_new_turn_clears_the_continuation_even_without_a_stop(self) -> None:
        self.rollout.started(21, RESUME)
        self.rollout.started(23, "composer")
        self.rollout.call(24, "tool")
        self.read()
        self.check_work(False)
        self.hook("user-prompt-submit", 25)
        self.check_work(True)

    def test_a_parent_cannot_continue_the_persons_turn(self) -> None:
        self.rollout.started(21, RESUME, initiator="/main")
        self.rollout.call(22, "first")
        self.read()
        self.check_work(False)
        self.rollout.started(24, RESUME, parent_turn="parent")
        self.rollout.call(25, "second")
        self.read()
        self.check_work(False)

    def test_an_unavailable_rollout_is_not_evidence_of_work(self) -> None:
        self.rollout.started(21, RESUME)
        self.read()
        self.check_work(True)
        self.conn.execute("UPDATE usage_runs SET status = 'missing'")
        self.check_work(False)
        self.conn.execute("UPDATE usage_runs SET status = 'reading', state = 'corrupt'")
        self.check_work(False)

    def test_a_regular_start_cannot_reopen_a_continued_turn(self) -> None:
        self.hook("session-start", 21, "startup")
        self.rollout.started(22, RESUME)
        self.read()
        self.check_work(False)
