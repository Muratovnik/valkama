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
            self.claimed.append({"work_item_id": identity, "checklist": []})
        self.hook("session-start", 20, "resume")

    def hook(self, event: str, at: float, source: str = "") -> None:
        record = normalize.lifecycle_event(
            "codex",
            event,
            {
                "session_id": self.thread,
                "transcript_path": str(self.rollout.path),
                "source": source,
            },
            event_uid=str(uuid.uuid4()),
            occurred_at=stamp(at),
        )
        assert record is not None
        ingest.record(self.conn, record, delivery="direct")
        self.conn.commit()

    def check_work(self, working: bool, at: float = 60) -> None:
        with mock.patch.object(leases, "utc_now", return_value=START + timedelta(seconds=at)):
            view = live_work.placed(self.conn, self.claimed, settings=participation.load(self.conn))
        session = view.sessions[self.thread]
        expected = ["held", "working"] if working else ["waiting", "waiting"]
        self.assertEqual(expected, [row["state"] for row in view.live.values()])
        self.assertEqual(expected[-1], session.state)
        self.assertEqual(working, bool(session.turn and session.turn["state"] == "working"))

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
