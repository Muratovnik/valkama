"""What a waiting watch means for the task it stands on, wherever the task is read or changed.

The tree and the sessions of `test_planning_wait_outcomes`: B holds `alpha` and sets the
watches, D is a neighbour that holds nothing, and the clock is fixed.

The expectations come from the owner's demand that work follows events without them. A task
its holder left waiting is not handed out until what it waits for comes, and whoever takes it
by its number is told. A merge keeps every wait. A watch set before somebody else took the
task over does not take it from them. A close or a delete leaves no session waiting for word
that nothing will bring, and asks the owner nothing about closed work.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest import mock

from server.planning import calls, conditions, leases, service, views, work_waits
from tests.test_planning_closing import APPLY, AS_B, DELETE, DONE, MERGE
from tests.test_planning_wait_outcomes import B, Outcomes
from tests.test_planning_watches import AS_D, at, stamp


class WaitCase(Outcomes):
    def signalled(self, reference: str, name: str = "built") -> None:
        self.agent("apply_work_item_changes", AS_D, id=reference, signal=name)

    def waits(self, title: str, meta: object = AS_B, **entry: object) -> tuple[str, str]:
        """A task B took, whose watch by `meta` is on the signal `built` unless said
        otherwise, and that nobody holds now; with the watch's id."""

        reference = self.held(title)
        condition = {} if "on" in entry else {"on": "signal", "signal": "built"}
        watch = self.watch(meta, reference, **condition, **entry)
        self.release(reference)
        return reference, str(watch["watch_id"])

    def queued(self, reference: str) -> tuple[bool, list[str]]:
        """Whether the queue gives the task and why not, which the tile, the card and the
        full record say alike."""

        said = [
            (bool(one["workable"]), list(one["withheld"]))
            for one in (self.tile(reference), self.record(reference))
        ]
        self.assertEqual(said[0], said[1])
        return said[0]

    def outcome(self, watch_id: str) -> tuple[str, str]:
        """How the watch ended: its state and what it was told with."""

        found = self.row(watch_id)
        return str(found["state"]), str(found["outcome"])

    def questions(self, reference: str) -> int:
        return int(
            self.conn.execute(
                "SELECT COUNT(*) FROM work_item_requests WHERE work_item_id = ?",
                (self.identity(reference),),
            ).fetchone()[0]
        )

    def merge(self, survivor: str, *merged: str) -> dict:
        return self.person(MERGE, id=survivor, items=list(merged), reason="one change", force=True)


class QueueTests(WaitCase):
    def setUp(self) -> None:
        super().setUp()
        for reference in (self.alpha, self.beta):
            self.cancel(reference)

    def test_a_watch_beside_the_work_of_its_holder_is_no_wait_of_the_queue(self) -> None:
        reference = self.held("working on")
        self.watch(reference=reference, on="signal", signal="built")
        self.assertEqual((False, ["not_ready", "held"]), self.queued(reference))
        self.assertEqual(1, len(self.tile(reference)["awaited"]), "and the board still names it")

    def test_the_queue_keeps_what_its_holder_left_waiting_until_the_wait_ends(self) -> None:
        came, watch_id = self.waits("comes")
        self.assertEqual((False, ["watch"]), self.queued(came))
        self.assertIsNone(self.agent("claim_ready_work_item", AS_D, space="MAIN")["work_item"])
        for read in (self.tile(came), self.card(came), self.record(came)):
            [awaited] = read["awaited"]
            self.assertEqual(
                (watch_id, {"key": "signal", "values": {"signal": "built"}}),
                (awaited["watch_id"], awaited["condition_message"]),
            )
        self.signalled(came)
        self.assertEqual((True, []), self.queued(came))
        self.assertNotIn("awaited", self.tile(came))
        given = self.agent("claim_ready_work_item", AS_D, space="MAIN")["work_item"]
        self.assertEqual(came, given["reference"])

    def test_a_watch_that_ran_out_frees_the_task(self) -> None:
        reference, _watch = self.waits("runs out", expires_days=1)
        self.sweep(at(days=1, seconds=1))
        self.assertEqual((True, []), self.queued(reference))

    def test_a_watch_that_is_not_the_tasks_own_wait_locks_nothing(self) -> None:
        cases = {
            "an outsider's": self.waits("outsider", AS_D)[0],
            "for a state of the task itself": self.held("own state"),
            "after somebody else took it and let it go": self.waits("taken")[0],
            "after somebody else moved it": self.waits("moved")[0],
        }
        own_state = cases["for a state of the task itself"]
        self.watch(reference=own_state, on="state", item=own_state, state="review")
        self.release(own_state)
        taken = cases["after somebody else took it and let it go"]
        self.agent("claim_work_item", AS_D, id=taken)
        self.release(taken, AS_D)
        moved = cases["after somebody else moved it"]
        for state in ("triage", "ready"):
            self.person(APPLY, id=moved, transition=state)
        for case, reference in cases.items():
            with self.subTest(case=case):
                self.assertEqual((True, []), self.queued(reference))
                self.assertNotIn("awaited", self.tile(reference))

    def test_a_watch_set_in_a_call_that_wrote_on_another_task_first_counts(self) -> None:
        reference = self.held("second in its call")
        holder = calls.Identity(
            state=calls.CONFIRMED, source=calls.CODEX_META, session_id=B, client="codex"
        )
        with calls.bind(holder, "apply_work_item_changes"):
            service.comment_work_item(self.conn, self.beta, "First")
            service.set_watch(self.conn, reference, {"on": "signal", "signal": "built"})
        self.release(reference)
        self.assertEqual((False, ["watch"]), self.queued(reference))

    def test_a_wait_of_the_holder_of_a_step_and_of_a_later_holder_is_the_tasks_own(self) -> None:
        stepped = self.made("stepped", steps=["One"])
        step = {"id": stepped, "item_id": self.record(stepped)["checklist"][0]["id"]}
        self.agent("claim_work_item_checklist_item", AS_B, **step)
        self.watch(reference=stepped, on="signal", signal="built")
        self.agent("claim_work_item_checklist_item", AS_B, **step, release=True)
        # Set by a session that took the task only afterwards.
        later = self.made("later")
        self.watch(AS_D, later, on="signal", signal="built")
        self.assertEqual((True, []), self.queued(later))
        self.agent("claim_work_item", AS_D, id=later)
        self.release(later, AS_D)
        for reference in (stepped, later):
            with self.subTest(reference=reference):
                self.assertEqual((False, ["watch"]), self.queued(reference))

    def test_the_queue_gives_a_task_with_an_outcome_nobody_heard_though_it_still_waits(
        self,
    ) -> None:
        """Its session has gone, so what came is for whoever takes the task next, who is told
        of the wait that is left too."""

        left = {}
        for state in ("ready", "blocked"):
            reference = self.held(state)
            self.moment(reference)
            second = self.watch(reference=reference, on="signal", signal="built")
            left[reference] = second["watch_id"]
            if state == "blocked":
                self.block(reference)
            self.release(reference)
        self.ends(B)
        self.sweep(at(hours=2))
        for reference, watch_id in left.items():
            self.assertEqual((True, []), self.queued(reference))
            told = self.agent("claim_ready_work_item", AS_D, space="MAIN")["work_item"]
            self.assertEqual(reference, told["reference"])
            self.assertEqual(1, len(told["left_outcomes"]["outcomes"]))
            self.assertEqual([watch_id], [one["watch_id"] for one in told["left_waits"]])

    def test_a_turn_that_failed_as_it_began_heard_no_outcome(self) -> None:
        """The wake's prompt keeps the other wait while its turn may go on, and no longer."""

        reference = self.held("failed")
        for name in ("first", "second"):
            self.watch(reference=reference, on="signal", signal=name)
        self.release(reference)
        self.agent("apply_work_item_changes", AS_D, id=reference, signal={"name": "first"})
        self.event("prompt", B)
        now = datetime.now(UTC)
        for minutes, given in ((1, (False, ["watch"])), (20, (True, []))):
            moment = now + timedelta(minutes=minutes)
            with (
                self.subTest(minutes=minutes),
                mock.patch.object(leases, "utc_now", lambda moment=moment: moment),
            ):
                self.assertEqual(given, self.queued(reference))

    def test_a_signal_of_a_session_that_is_gone_keeps_the_task_a_day_more(self) -> None:
        """Its process may have gone with it, and nobody would know. What Valkama reads itself
        keeps the task as long as it waits."""

        sent, _watch = self.waits("sent")
        read, _watch = self.waits("read", on="moment", at=stamp(at(days=6)))
        for status, ended_at, last_seen in (
            ("ended", at(), at()),
            ("failed", None, at()),
            # It never said that it ended: gone once its leases are, three days on.
            ("active", None, at(days=-3)),
        ):
            self.conn.execute(
                "UPDATE sessions SET status = ?, ended_at = ?, last_seen = ? WHERE id = ?",
                (status, ended_at and stamp(ended_at), stamp(last_seen), B),
            )
            self.conn.commit()
            for hours, given in ((23, False), (25, True)):
                with (
                    self.subTest(status=status, hours=hours),
                    mock.patch.object(leases, "utc_now", lambda hours=hours: at(hours=hours)),
                ):
                    self.assertEqual((given, [] if given else ["watch"]), self.queued(sent))
                    self.assertEqual((False, ["watch"]), self.queued(read))
        with mock.patch.object(leases, "utc_now", lambda: at(hours=25)):
            told = self.agent("claim_ready_work_item", AS_D, space="MAIN")["work_item"]
        self.assertEqual(sent, told["reference"])
        self.assertEqual(["on the signal built"], [one["condition"] for one in told["left_waits"]])

    def test_only_a_process_brings_the_condition_that_is_sent(self) -> None:
        kinds = conditions.KINDS.values()
        self.assertEqual(
            [work_waits.SENT], [one.name for one in kinds if one.read is conditions._waits]
        )

    def test_whoever_takes_it_by_number_is_told_what_it_waits_for(self) -> None:
        for way in ("the task", "a step"):
            with self.subTest(way=way):
                reference, watch_id = self.waits(way)
                if way == "a step":
                    self.person(APPLY, id=reference, checklist=["One"])
                    step = self.record(reference)["checklist"][0]["id"]
                    told = self.agent(
                        "claim_work_item_checklist_item", AS_D, id=reference, item_id=step
                    )
                else:
                    told = self.agent("claim_work_item", AS_D, id=reference)
                [left] = told["left_waits"]
                self.assertEqual(
                    (watch_id, "on the signal built"), (left["watch_id"], left["condition"])
                )
                self.assertGreater(left["expires_at"], stamp(at(days=6)))
        # Its own wait is no news to the session that left it.
        self.assertNotIn("left_waits", self.agent("claim_work_item", AS_B, id=self.held("free")))


class MergeTests(WaitCase):
    def test_a_watch_on_the_merged_item_waits_on_the_survivor(self) -> None:
        merged, watch_id = self.waits("merged")
        survivor = self.made("survivor")
        self.assertEqual((True, []), self.queued(survivor))
        answer = self.merge(survivor, merged)
        self.assertEqual(1, answer["merged"][0]["moved"]["watches"])
        self.assertIn("0 projects and 1 watch moved here", answer["comments"][-1]["body"])
        self.assertEqual("waiting", self.row(watch_id)["state"])
        self.assertEqual((False, ["watch"]), self.queued(survivor), "its wait is the task's own")
        self.signalled(survivor)
        self.assertEqual(("fired", "the signal built came"), self.outcome(watch_id))
        self.assertEqual([watch_id], self.shown(survivor))

    def test_a_watch_that_waits_for_the_merged_item_waits_for_the_survivor(self) -> None:
        merged, survivor = self.made("merged"), self.made("survivor")
        done = str(self.watch(on="state", item=merged, state="completed")["watch_id"])
        self.merge(survivor, merged)
        self.assertEqual("waiting", self.row(done)["state"], "the work goes on elsewhere")
        self.close(AS_D, survivor)
        self.assertEqual(("fired", f"{survivor} came to completed"), self.outcome(done))

    def test_what_the_survivor_has_met_already_comes_with_the_merge(self) -> None:
        merged, survivor = self.made("merged"), self.held("survivor", AS_D)
        begun = str(self.watch(on="state", item=merged, state="active")["watch_id"])
        # On the merged item itself: it moves and comes in the same write.
        moved = str(
            self.watch(reference=merged, on="state", item=merged, state="active")["watch_id"]
        )
        self.merge(survivor, merged)
        for watch_id in (begun, moved):
            self.assertEqual(("fired", f"{survivor} came to active"), self.outcome(watch_id))

    def test_a_silence_on_the_merged_item_is_counted_on_the_survivor(self) -> None:
        merged, survivor = self.made("merged"), self.made("survivor")
        quiet = str(self.watch(on="silence", item=merged, quiet_days=1)["watch_id"])
        self.merge(survivor, merged)
        self.person(APPLY, id=survivor, comment={"body": "Still on it"})
        self.conn.execute("DROP TRIGGER execution_events_append_only_update")
        for table, column, hour in (
            ("work_item_events", "created_at", 0),
            ("execution_events", "received_at", 0),
            ("work_item_comments", "created_at", 20),
        ):
            self.conn.execute(
                f"UPDATE {table} SET {column} = ? WHERE work_item_id = ?",
                (stamp(at(hours=hour)), self.identity(survivor)),
            )
        self.conn.commit()
        self.sweep(at(hours=30))
        self.assertEqual("waiting", self.row(quiet)["state"], "the survivor is worked on")
        self.sweep(at(hours=45))
        self.assertEqual("fired", self.row(quiet)["state"])

    def test_the_survivors_own_wait_for_the_merged_item_ends_and_its_session_hears(self) -> None:
        merged = self.made("merged")
        watch_id = str(self.watch(on="state", item=merged, state="completed")["watch_id"])
        self.merge(self.alpha, merged)
        self.assertEqual("expired", self.row(watch_id)["state"])

    def test_an_outcome_nobody_saw_goes_to_the_survivor_until_it_is_taken(self) -> None:
        merged, watch_id = self.waits("merged")
        self.signalled(merged)
        survivor, second = self.made("survivor"), self.made("second")
        self.merge(survivor, merged)
        self.merge(second, survivor)
        self.assertEqual([watch_id], self.shown(second), "through two merges")
        self.assertEqual([watch_id], self.named(self.tile(second)))
        told = self.agent("claim_work_item", AS_D, id=second)
        self.assertEqual(
            ["the signal built came"],
            [one["outcome"] for one in told["left_outcomes"]["outcomes"]],
        )
        self.assertEqual([], self.shown(second))
        # One its next holder was told of before the merge stays behind.
        heard, _watch = self.waits("heard")
        self.signalled(heard)
        self.agent("claim_work_item", AS_D, id=heard)
        self.merge(second, heard)
        self.assertEqual([], self.shown(second))

    def test_a_watch_that_came_with_a_merge_does_not_take_the_survivor_to_triage(self) -> None:
        merged, watch_id = self.waits("merged", action="to_triage")
        survivor = self.made("survivor")
        self.merge(survivor, merged)
        self.signalled(survivor)
        self.assertEqual("ready", self.category(survivor))
        self.assertIn("it stays where it stood", self.outcome(watch_id)[1])

    def test_what_a_goal_left_to_its_first_task_keeps_waiting_there(self) -> None:
        reference = self.held("grows")
        watch_id = str(self.watch(reference=reference, on="signal", signal="built")["watch_id"])
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=reference,
            convert={"to": "goal", "leftover": {"title": "The first"}},
        )
        [first] = [
            str(one["reference"])
            for one in views.planning_payload(self.conn, space="MAIN")["work_items"]
            if one["title"] == "The first"
        ]
        self.assertEqual([watch_id], [one["watch_id"] for one in self.tile(first)["awaited"]])


class OvertakenTests(WaitCase):
    def test_a_watch_set_before_somebody_else_decided_does_not_move_the_task(self) -> None:
        for case, said in (
            ("held", "it stays with whoever holds it"),
            ("a step held", "it stays with whoever holds it"),
            ("taken and let go", "somebody else took or moved it since the watch was set"),
            ("accepted anew", "somebody else took or moved it since the watch was set"),
        ):
            with self.subTest(case=case):
                reference, watch_id = self.waits(case, action="to_triage")
                if case == "accepted anew":
                    self.person(APPLY, id=reference, transition="triage")
                    self.person(APPLY, id=reference, transition="ready")
                elif case == "a step held":
                    self.person(APPLY, id=reference, checklist=["One"])
                    step = self.record(reference)["checklist"][0]["id"]
                    self.agent("claim_work_item_checklist_item", AS_D, id=reference, item_id=step)
                else:
                    self.agent("claim_work_item", AS_D, id=reference)
                    if case == "taken and let go":
                        self.release(reference, AS_D)
                before = self.record(reference)
                self.signalled(reference)
                after = self.record(reference)
                for field in ("state", "claim_ref", "acceptance"):
                    self.assertEqual(before[field], after[field])
                state, outcome = self.outcome(watch_id)
                self.assertEqual("fired", state)
                self.assertTrue(outcome.endswith(said), outcome)

    def test_it_still_moves_a_task_nobody_decided_on_since(self) -> None:
        released, _watch = self.waits("released", action="to_triage")
        # The machine's own release is nobody's decision.
        lapsed = self.held("lapsed")
        self.watch(reference=lapsed, on="signal", signal="built", action="to_triage")
        self.ends(B)
        self.sweep(at(hours=2))
        self.assertEqual("ready", self.category(lapsed))
        for reference in (released, lapsed):
            self.signalled(reference)
            self.assertEqual("triage", self.category(reference))


class CloseTests(WaitCase):
    def test_the_owner_is_asked_nothing_about_a_closed_task(self) -> None:
        closing = self.held("closes")
        for state in ("cancelled", "review"):
            self.watch(reference=closing, on="state", item=closing, state=state, action="ask")
        self.cancel(closing)
        self.assertEqual(0, self.questions(closing))

    def test_a_close_ends_a_watch_unheard_only_where_its_own_session_closed(self) -> None:
        for case, state in (("another", "expired"), ("a person", "expired"), ("own", "cancelled")):
            with self.subTest(case=case):
                reference = self.held(case)
                watch_id = str(
                    self.watch(reference=reference, on="signal", signal="built")["watch_id"]
                )
                if case == "a person":
                    self.cancel(reference)
                elif case == "own":
                    self.agent(
                        "apply_work_item_changes", AS_B, id=reference, summary=DONE,
                        transition="done",
                    )  # fmt: skip
                else:
                    self.release(reference)
                    self.close(AS_D, reference)
                self.assertEqual((state, "the item it stood on closed"), self.outcome(watch_id))

    def test_a_task_another_session_waits_on_is_closed_and_not_deleted(self) -> None:
        theirs, _watch = self.waits("theirs")
        for delete in (
            lambda: self.agent("delete_work_item", AS_D, id=theirs),
            lambda: self.person(DELETE, id=theirs),
        ):
            _status, _code, message = self.refused(delete)
            self.assertIn("close it as cancelled", message)
        own, _own_watch = self.waits("own")
        self.agent("delete_work_item", AS_B, id=own)
        self.assertNotIn(
            own,
            [
                one["reference"]
                for one in views.planning_payload(self.conn, space="MAIN")["work_items"]
            ],
        )
