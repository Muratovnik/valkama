"""What a wait that ended, a watch or a put-off, leaves on its item when the session it would wake has gone.

The tree and the sessions of `test_planning_watches`: B sets the watches, A is a subagent
of another session, D a neighbour that holds nothing, and the clock is fixed.

The expectations come from the plan of external conditions: an outcome stays on an open item
until it is next taken, whoever holds it meanwhile, and the one who takes it is told it, once;
a blocked task nobody holds goes back to the queue, accepted as it was and with the reason it
was blocked beside the outcome, when nobody saw that outcome, whichever came first, the firing
or the holder's going; and a hold of a session is let go by the rules of leases alone. Nobody
saw it while, since the watch ended, the session that set the watch made no call of its own
conversation (for a watch that wakes everybody, nor did the holder's; the prompt of a turn that
failed as it began is none), nobody took the task
and nobody blocked it again. The end of a session and what is done to its transcript are
recorded under its id and are no call. A condition that will not come reaches the item as
one that came does, with its reason; a cancelled watch wakes nobody and leaves nothing.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from server.planning import (
    api,
    calls,
    composed,
    deferral,
    live_work,
    service,
    sweep,
    views,
    watches,
)
from tests.test_planning_closing import APPLY, AS_B
from tests.test_planning_watches import AS_D, CANCEL, Watches, at, stamp

B = AS_B["sessionId"]
D = AS_D["sessionId"]
WHY = "the vendor's key is late"
#: The sweep's pass that finds the moment of `moment` come.
CAME = at(hours=2)


class Outcomes(Watches):
    def moment(self, reference: str, meta: object = AS_B, **entry: object) -> str:
        """A watch on a moment an hour ahead, which the pass at `CAME` fires; its id."""

        return str(
            self.watch(meta, reference, on="moment", at=stamp(at(hours=1)), **entry)["watch_id"]
        )

    def held(self, title: str, meta: object = AS_B) -> str:
        reference = self.made(title)
        self.agent("claim_work_item", meta, id=reference)
        return reference

    def block(self, reference: str, meta: object = AS_B, reason: str = WHY) -> None:
        self.agent(
            "apply_work_item_changes",
            meta,
            id=reference,
            transition={"state": "blocked", "reason": reason},
        )

    def release(self, reference: str, meta: object = AS_B) -> None:
        self.agent("claim_work_item", meta, id=reference, release=True)

    def event(self, kind: str, session: str, agent: str | None = None) -> None:
        """An event of a client's hook, as it is recorded for a session."""

        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, agent_id) VALUES(?, ?, 'confirmed', 'hook', ?, ?)",
            (str(uuid.uuid4()), kind, session, agent),
        )
        self.conn.commit()

    def ends(self, session: str) -> None:
        """The session's window closes, long enough ago for its leases to lapse."""

        self.event("session_end", session)
        self.event("transcript_archived", session)
        self.conn.execute(
            "UPDATE sessions SET status = 'ended', ended_at = ? WHERE id = ?",
            (stamp(CAME - timedelta(days=1)), session),
        )
        self.conn.commit()

    def card(self, reference: str) -> dict:
        return self.agent("get_work_item", AS_D, id=reference)

    def record(self, reference: str) -> dict:
        answer = api.handle_get(self.conn, "/api/planning/work-item", {"id": [reference]})
        assert answer is not None
        return dict(answer[1]["work_item"])

    def tile(self, reference: str) -> dict:
        rows = views.planning_payload(self.conn, space="MAIN")["work_items"]
        (row,) = (row for row in rows if row["reference"] == reference)
        return dict(row)

    def named(self, record: dict) -> list[str]:
        """What the outcomes of `record` came from: each watch by its id, a return by its line."""

        return [
            one["outcome"]
            if one["source"] == "put_off"
            else str(
                self.conn.execute(
                    "SELECT watch_id FROM work_item_watches WHERE ended_event = ?",
                    (one["event_id"],),
                ).fetchone()[0]
            )
            for one in record.get("wait_outcomes", ())
        ]

    def shown(self, reference: str) -> list[str]:
        """The watches whose outcomes the card and the full record show, which agree."""

        found = [self.named(one) for one in (self.card(reference), self.record(reference))]
        self.assertEqual(found[0], found[1])
        return found[0]


class ShownTests(Outcomes):
    def test_it_stays_on_an_open_item_held_or_not_until_the_item_is_taken(self) -> None:
        fired = self.moment(self.alpha)
        self.assertEqual([], self.shown(self.alpha), "nothing fired yet")
        self.sweep(CAME)
        self.assertEqual([fired], self.shown(self.alpha), "its holder is there")
        self.release(self.alpha)
        self.assertEqual([fired], self.shown(self.alpha), "nobody holds it")
        self.assertEqual([fired], self.named(self.tile(self.alpha)))

        told = self.agent("claim_work_item", AS_D, id=self.alpha)
        [outcome] = told["left_outcomes"]["outcomes"]
        self.assertTrue(outcome["outcome"].startswith("the moment came"), outcome)
        self.assertNotIn("blocked_before", told["left_outcomes"])
        self.assertEqual([], self.shown(self.alpha))
        self.assertNotIn("wait_outcomes", self.tile(self.alpha))
        self.release(self.alpha, AS_D)
        self.assertNotIn("left_outcomes", self.agent("claim_work_item", AS_B, id=self.alpha))

    def test_every_way_of_taking_it_tells_the_outcome(self) -> None:
        takes: dict[str, Callable[[str], dict]] = {
            "a batch": lambda ref: self.agent(
                "apply_work_item_changes", AS_D, id=ref, claim=True, comment={"body": "Mine"}
            ),
            "the queue": lambda _ref: self.agent("claim_ready_work_item", AS_D, space="MAIN")[
                "work_item"
            ],
            "a step": lambda ref: self.agent(
                "claim_work_item_checklist_item",
                AS_D,
                id=ref,
                item_id=self.record(ref)["checklist"][0]["id"],
            ),
        }
        self.cancel(self.beta)
        for way, take in takes.items():
            with self.subTest(way=way):
                reference = self.made(way, steps=["Built"])
                self.agent("claim_work_item", AS_B, id=reference)
                self.watch(reference=reference, on="signal", signal="built")
                self.agent(
                    "apply_work_item_changes",
                    AS_D,
                    id=reference,
                    signal={"name": "built", "note": "out/"},
                )
                self.release(reference)
                told = take(reference)
                self.assertEqual(reference, told["reference"])
                self.assertEqual(
                    [("the signal built came", "out/")],
                    [
                        (one["outcome"], one["untrusted_note"])
                        for one in told["left_outcomes"]["outcomes"]
                    ],
                )

    def test_a_launch_takes_the_task_for_an_agent_that_has_heard_nothing(self) -> None:
        fired = self.moment(self.alpha)
        self.sweep(CAME)
        self.release(self.alpha)
        with calls.bind(calls.launch(D, "claude", own_session=True), "launch"):
            service.claim_work_item(self.conn, self.alpha)
        self.conn.commit()
        self.assertEqual([fired], self.shown(self.alpha))

    def test_a_closed_item_shows_none(self) -> None:
        self.moment(self.alpha)
        self.sweep(CAME)
        self.assertEqual(1, len(self.shown(self.alpha)))
        self.cancel(self.alpha)
        self.assertEqual([], self.shown(self.alpha))


class PutOffTests(Outcomes):
    """Work put off comes back by itself: what it came back with stays on it as a watch's
    outcome does, in one list with those, in the order they happened."""

    WHY = "the vendor answers by then"

    def back(self, title: str, **entry: object) -> str:
        """An accepted task that was put off and came back at `CAME`."""

        reference = self.held(title)
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=reference,
            defer={"until": stamp(at(hours=1)), "reason": self.WHY, **entry},
        )
        self.sweep(CAME)
        return reference

    def stands_as(self, reference: str, key: str, values: dict, note: str | None) -> None:
        """The return's kept outcome becomes one another kind of condition writes."""

        self.conn.execute(
            "UPDATE work_item_return_outcomes SET outcome_key = ?, outcome_values = ?, note = ?"
            " WHERE event_id = (SELECT MAX(id) FROM work_item_events WHERE work_item_id = ?"
            "  AND action = 'returned')",
            (key, json.dumps(values), note, self.identity(reference)),
        )
        self.conn.commit()

    def test_it_stands_on_ready_work_until_the_work_is_taken_and_is_told_then(self) -> None:
        reference = self.back("put off")
        self.assertEqual("ready", self.category(reference))
        detail = f"date {stamp(at(hours=1))}"
        self.assertEqual([detail], self.shown(reference))
        [came] = self.tile(reference)["wait_outcomes"]
        self.assertEqual(("fired", "put_off_date"), (came["state"], came["outcome_message"]["key"]))
        [told] = self.agent("claim_work_item", AS_D, id=reference)["left_outcomes"]["outcomes"]
        self.assertEqual(
            ("put_off", f"until {stamp(at(hours=1))}: {self.WHY}", "fired", detail),
            tuple(told[name] for name in ("source", "condition", "state", "outcome")),
        )
        self.assertEqual([], self.shown(reference))

    def test_both_kinds_stand_in_one_list_in_the_order_they_happened(self) -> None:
        reference = self.held("both")
        before = str(self.watch(reference=reference, on="signal", signal="before")["watch_id"])
        after = str(self.watch(reference=reference, on="signal", signal="after")["watch_id"])
        self.agent("apply_work_item_changes", AS_D, id=reference, signal="before")
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=reference,
            defer={"until": stamp(at(hours=1)), "reason": self.WHY},
        )
        self.sweep(CAME)
        self.agent("apply_work_item_changes", AS_D, id=reference, signal="after")
        self.assertEqual([before, f"date {stamp(at(hours=1))}", after], self.shown(reference))

    def test_an_outcome_says_by_its_key_whether_the_condition_came(self) -> None:
        cases: tuple[tuple[str, dict, str, bool], ...] = (
            ("ran_out", {}, "expired", True),
            ("signal", {"signal": "built", "did": None}, "fired", True),
            # What a later build keeps and this one has no words for: the event's line stands.
            ("not_of_this_build", {"a": 1}, "expired", False),
        )
        for key, values, state, known in cases:
            with self.subTest(key=key):
                reference = self.back(key)
                self.stands_as(reference, key, values, "see `out/`")
                [came] = self.record(reference)["wait_outcomes"]
                self.assertEqual((state, "see `out/`"), (came["state"], came["note"]))
                said = {"key": key, "values": values} if known else None
                self.assertEqual(said, came["outcome_message"])
                told = self.agent("claim_work_item", AS_D, id=reference)["left_outcomes"]
                self.assertEqual("see `out/`", told["outcomes"][0]["untrusted_note"])

    def test_each_outcome_a_watch_expires_with_is_named_as_not_come(self) -> None:
        come = {key for key, values in composed.OUTCOMES.items() if "did" in values}
        put_off = {key for key in composed.OUTCOMES if key.startswith("put_off_")}
        self.assertEqual(
            composed.NOT_COME,
            set(composed.OUTCOMES) - come - put_off - {"cancelled", "item_closed"},
        )

    def test_a_return_an_earlier_build_made_reads_the_same(self) -> None:
        reference = self.back("earlier")
        kept = self.record(reference)["wait_outcomes"]
        self.conn.execute("DELETE FROM work_item_return_outcomes")
        self.conn.commit()
        self.assertEqual(kept, self.record(reference)["wait_outcomes"])
        for detail, key in (
            ("comments 3", "put_off_comments"),
            ("cancelled MAIN-7", "put_off_item"),
            ("deleted MAIN-7", "put_off_item"),
        ):
            with self.subTest(detail=detail):
                came = deferral.came_with(detail)
                assert came is not None
                self.assertEqual((key, detail), (came.key, came.text))
        self.assertIsNone(deferral.came_with("something else"))

    def test_a_goal_that_came_back_says_so_until_work_under_it_is_taken(self) -> None:
        goal = str(
            self.agent(
                "create_work_item", AS_B, space="MAIN", title="Goal", kind="goal",
                acceptance="assignment", state="ready",
            )["reference"]
        )  # fmt: skip
        under = self.made("under", parent=goal)
        self.person(APPLY, id=goal, defer={"until": stamp(at(hours=1)), "reason": self.WHY})
        self.sweep(CAME)
        self.assertEqual([f"date {stamp(at(hours=1))}"], self.shown(goal))
        self.agent("claim_work_item", AS_D, id=under)
        self.assertEqual([], self.shown(goal))


class WillNotComeTests(Outcomes):
    def waits(self, title: str, **entry: object) -> tuple[str, str]:
        """A blocked task nobody holds and the watch on it, set by B."""

        reference = self.held(title)
        watch_id = str(self.watch(reference=reference, **entry)["watch_id"])
        self.block(reference)
        self.release(reference)
        return reference, watch_id

    def test_a_condition_that_will_not_come_puts_the_task_back_with_its_reason(self) -> None:
        cancelled, deleted = self.made("cancelled"), self.made("deleted")
        cases = {
            "cancelled, not completed": (
                self.waits("one", on="state", item=cancelled, state="completed"),
                f"{cancelled} closed in cancelled; completed will not come",
            ),
            "deleted": (
                self.waits("two", on="state", item=deleted, state="completed"),
                "the item it waited on was deleted",
            ),
            "the time ran out": (
                self.waits("three", on="signal", signal="never", expires_days=1),
                watches.EXPIRED,
            ),
        }
        self.cancel(cancelled)
        self.conn.execute(
            "DELETE FROM work_items WHERE work_item_id = ?", (self.identity(deleted),)
        )
        self.conn.commit()
        self.sweep(at(days=1, seconds=1))
        for case, ((reference, watch_id), said) in cases.items():
            with self.subTest(case=case):
                self.assertEqual("ready", self.category(reference))
                self.assertEqual([watch_id], self.shown(reference))
                [*_, moved] = self.events(reference, "transitioned")
                self.assertEqual(f"ready: a watch ended: {watch_id}", moved[0])
                told = self.agent("claim_work_item", AS_D, id=reference)["left_outcomes"]
                self.assertEqual(WHY, told["blocked_before"])
                self.assertEqual(
                    [("expired", said)],
                    [(one["state"], one["outcome"]) for one in told["outcomes"]],
                )
                self.assertEqual([], self.shown(reference))

    def test_a_cancelled_watch_leaves_nothing_and_the_task_blocked(self) -> None:
        reference, watch_id = self.waits("called off", on="signal", signal="built")
        self.person(CANCEL, id=reference, watch_id=watch_id)
        self.sweep(CAME)
        self.assertEqual(("blocked", []), (self.category(reference), self.shown(reference)))

    def test_a_watch_on_the_task_itself_does_not_put_it_back_as_its_time_runs_out(self) -> None:
        self.watch(AS_D, on="state", item=self.alpha, state="review", expires_days=1)
        self.block(self.alpha)
        self.release(self.alpha)
        self.sweep(at(days=1, seconds=1))
        self.assertEqual(1, len(self.shown(self.alpha)), "it ended")
        self.assertEqual("blocked", self.category(self.alpha))


class ReturnTests(Outcomes):
    def returned(self, reference: str) -> bool:
        """Whether a pass put the task back, and a second one changes nothing."""

        self.sweep(CAME)
        self.assertNotIn(sweep.OUTCOMES, self.sweep(CAME))
        category = self.category(reference)
        self.assertIn(category, ("ready", "blocked"))
        return category == "ready"

    def test_a_blocked_task_goes_back_whichever_came_first(self) -> None:
        fired_first, left_first = self.held("fired first"), self.held("left first")
        for reference in (fired_first, left_first):
            self.moment(reference)
            self.block(reference)
        accepted = self.record(fired_first)["acceptance"]
        self.release(left_first)
        self.assertEqual("blocked", self.category(left_first), "its watch has yet to fire")
        self.sweep(CAME)
        self.assertEqual(
            ("blocked", "ready"), (self.category(fired_first), self.category(left_first))
        )
        self.ends(B)
        self.sweep(CAME)
        for reference in (fired_first, left_first):
            with self.subTest(reference=reference):
                self.assertEqual("ready", self.category(reference))
                self.assertEqual(1, len(self.shown(reference)))
                for read in (self.card(reference), self.record(reference), self.tile(reference)):
                    self.assertEqual(WHY, read["blocked_before"])
                [*_, moved] = self.events(reference, "transitioned")
                self.assertEqual(("valkama", "valkama", "watch-outcome"), (moved[1], *moved[3:]))
        self.assertEqual(accepted, self.record(fired_first)["acceptance"])
        self.assertNotIn(sweep.OUTCOMES, self.sweep(CAME))
        told = self.agent("claim_work_item", AS_D, id=fired_first)
        self.assertEqual(WHY, told["left_outcomes"]["blocked_before"])
        self.assertNotIn("blocked_before", self.card(fired_first))

    def test_the_queue_gives_it_without_waiting_for_a_pass(self) -> None:
        self.cancel(self.beta)
        self.watch(on="signal", signal="built", wakes="setter")
        self.block(self.alpha)
        self.release(self.alpha)
        self.agent("apply_work_item_changes", AS_D, id=self.alpha, signal={"name": "built"})
        self.assertEqual("blocked", self.category(self.alpha))
        given = self.agent("claim_ready_work_item", AS_D, space="MAIN")["work_item"]
        self.assertEqual(self.alpha, given["reference"])
        self.assertEqual(WHY, given["left_outcomes"]["blocked_before"])

    def test_what_a_gone_session_leaves_in_the_record_is_no_call_of_it(self) -> None:
        for kind, agent in (
            ("session_end", None),
            ("transcript_archived", None),
            ("transcript_purged", None),
            ("turn_end", "a-subagent"),
        ):
            with self.subTest(kind=kind):
                reference = self.left(kind)
                self.event(kind, B, agent)
                self.assertTrue(self.returned(reference))

    def test_a_call_of_the_session_that_set_it_leaves_the_task_blocked(self) -> None:
        for kind in ("prompt", "turn_end", "planning_write"):
            with self.subTest(kind=kind):
                reference = self.left(kind)
                self.event(kind, B)
                self.assertFalse(self.returned(reference))
                self.assertEqual(1, len(self.shown(reference)), "whoever takes it is told")

    def test_a_turn_that_failed_as_it_began_saw_nothing(self) -> None:
        # The wake starts a turn, whose prompt is recorded, and the service refuses its first
        # request: the usage limit is spent, or the API answers an error. Claude Code then runs
        # StopFailure instead of Stop, so no turn end and no call ever follow that prompt.
        failed = self.left("failed")
        self.event("prompt", B)
        self.sweep(datetime.now(UTC) + timedelta(minutes=5))
        self.assertEqual("blocked", self.category(failed), "the turn may still be at work")
        self.sweep(datetime.now(UTC) + live_work.TURN_SILENT + timedelta(minutes=1))
        self.assertEqual("ready", self.category(failed))
        told = self.agent("claim_work_item", AS_D, id=failed)["left_outcomes"]
        self.assertEqual("the signal built came", told["outcomes"][0]["outcome"])

    def test_a_turn_that_ended_saw_it_however_long_ago(self) -> None:
        seen = self.left("seen")
        self.event("prompt", B)
        self.event("turn_end", B)
        self.sweep(datetime.now(UTC) + timedelta(days=1))
        self.assertEqual("blocked", self.category(seen))

    def left(self, title: str, **entry: object) -> str:
        """A blocked task nobody holds whose watch, set by B, has just fired."""

        reference = self.held(title)
        self.watch(reference=reference, on="signal", signal="built", **entry)
        self.block(reference)
        self.release(reference)
        self.agent("apply_work_item_changes", AS_D, id=reference, signal={"name": "built"})
        return reference

    def test_its_holder_saw_it_only_where_the_watch_wakes_the_holder(self) -> None:
        for wakes, back in (("all", False), ("setter", True)):
            with self.subTest(wakes=wakes):
                reference = self.held(wakes, AS_D)
                self.moment(reference, wakes=wakes)
                self.block(reference, AS_D)
                self.sweep(CAME)
                # The release is a call of D, which held the task as the watch fired.
                self.release(reference, AS_D)
                self.assertEqual(back, self.returned(reference))

    def test_a_task_somebody_holds_stays_as_it_is(self) -> None:
        blocked, stepped = self.held("blocked"), self.made("stepped", steps=["One"])
        self.agent("claim_work_item", AS_B, id=stepped)
        for reference in (self.alpha, blocked, stepped):
            self.moment(reference)
        self.agent(
            "claim_work_item_checklist_item",
            AS_D,
            id=stepped,
            item_id=self.record(stepped)["checklist"][0]["id"],
        )
        for reference in (blocked, stepped):
            self.block(reference)
        self.release(stepped)
        before = [self.record(one)["claim_ref"] for one in (self.alpha, blocked)]
        self.assertTrue(all(B in holder for holder in before), before)
        self.sweep(CAME)
        self.assertNotIn(sweep.OUTCOMES, self.sweep(CAME))
        self.assertEqual(before, [self.record(one)["claim_ref"] for one in (self.alpha, blocked)])
        self.assertEqual(
            ["active", "blocked", "blocked"],
            [self.category(one) for one in (self.alpha, blocked, stepped)],
        )

    def test_a_task_blocked_since_the_firing_stays_blocked(self) -> None:
        self.moment(self.alpha)
        self.release(self.alpha)
        self.sweep(CAME)
        self.person(
            APPLY, id=self.alpha, transition={"state": "blocked", "reason": "the key is wrong"}
        )
        self.assertFalse(self.returned(self.alpha))

    def test_somebody_who_took_the_blocked_task_and_let_it_go_saw_it(self) -> None:
        """Whoever took it was answered with the outcome, and left the task blocked."""

        for taken in ("the task", "a step"):
            with self.subTest(taken=taken):
                reference = self.left(taken)
                self.assertEqual(1, len(self.shown(reference)))
                if taken == "the task":
                    self.agent("claim_work_item", AS_D, id=reference)
                    self.release(reference, AS_D)
                else:
                    self.person(APPLY, id=reference, checklist=["One"])
                    step = self.record(reference)["checklist"][0]["id"]
                    for release in ({}, {"release": True}):
                        self.agent(
                            "claim_work_item_checklist_item",
                            AS_D,
                            id=reference,
                            item_id=step,
                            **release,
                        )
                self.assertEqual("blocked", self.category(reference))
                self.assertFalse(self.returned(reference))

    def test_a_watch_for_the_block_itself_does_not_undo_it(self) -> None:
        self.watch(AS_D, on="state", item=self.alpha, state="blocked", wakes="setter")
        self.block(self.alpha)
        self.release(self.alpha)
        self.assertEqual(1, len(self.shown(self.alpha)), "it fired")
        self.assertFalse(self.returned(self.alpha))
