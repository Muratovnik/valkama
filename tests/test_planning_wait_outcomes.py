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
import re
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from unittest import mock

from server.planning import (
    api,
    calls,
    composed,
    deferral,
    live_work,
    requests,
    service,
    sweep,
    views,
    wait_outcomes,
    watches,
    work_waits,
)
from tests.test_planning_closing import APPLY, AS_A, AS_B, MERGE
from tests.test_planning_watches import AS_D, CANCEL, Watches, at, stamp

B = AS_B["sessionId"]
D = AS_D["sessionId"]
WHY = "the vendor's key is late"
FIELD = {"id": "way", "label": "Way", "type": "text", "required": True, "options": []}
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


class PlanTests(Outcomes):
    def test_no_read_of_the_waits_goes_through_the_whole_history(self) -> None:
        """A claim, a card and the board run these: each looks an item's rows up by the item."""

        some = json.dumps([self.identity(self.alpha)])
        reads = {
            "since taken": (wait_outcomes._SINCE_TAKEN, (some,)),
            "merged": (wait_outcomes._MERGED, (some,)),
            "unseen": (wait_outcomes._UNSEEN, (None,)),
            "answered": (wait_outcomes._ANSWERED, (None,)),
            "blocked": (wait_outcomes._BLOCKED, (None,)),
            "awaited": (work_waits._OWN, (some, some)),
            "one watch": (work_waits._ONE, ("",)),
        }
        for name, (statement, given) in reads.items():
            plan = [row[3] for row in self.conn.execute(f"EXPLAIN QUERY PLAN {statement}", given)]
            grows = r"(?:work_item_(?:events|watches|requests|links)|execution_events) (\w+)"
            named = set(re.findall(grows, statement))
            with self.subTest(read=name):
                self.assertTrue([line for line in plan if line.startswith("SEARCH ")], plan)
                # Read whole on purpose: the spaces, which share an alias with the calls, and
                # the index that holds the waiting watches alone.
                few = ("planning_spaces", "USING INDEX work_item_watches_expires")
                scans = [line for line in plan if line.startswith("SCAN ")]
                whole = [line for line in scans if not any(one in line for one in few)]
                self.assertEqual([], [line for line in whole if line.split()[1] in named])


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
            set(composed.OUTCOMES) - come - put_off - {"cancelled", "owner_answered"},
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

    def test_a_call_that_brings_the_session_its_news_leaves_the_task_blocked(self) -> None:
        """The end of a turn is one of them only for a client that reads the hook's answer
        there: Codex does not, so its session has not heard. After a prompt it says that the
        turn which got the news with that prompt went on."""

        for client, kinds, heard in (
            ("codex", ("prompt",), True),
            ("codex", ("planning_write",), True),
            ("codex", ("turn_end",), False),
            ("codex", ("prompt", "turn_end"), True),
            ("claude", ("turn_end",), True),
        ):
            with self.subTest(client=client, kinds=kinds):
                reference = self.left(f"{client} {kinds}")
                self.conn.execute("UPDATE sessions SET client = ? WHERE id = ?", (client, B))
                for kind in kinds:
                    self.event(kind, B)
                self.assertEqual(not heard, self.returned(reference))
                self.assertEqual(1, len(self.shown(reference)), "whoever takes it is told")

    def test_a_turn_that_failed_as_it_began_saw_nothing(self) -> None:
        # The wake starts a turn, whose prompt is recorded, and the service refuses its first
        # request: the usage limit is spent, or the API answers an error. Claude Code then runs
        # StopFailure instead of Stop, so no turn end and no call ever follow that prompt.
        answered = self.held("answered")
        self.question(answered)
        self.block(answered)
        self.release(answered)
        failed = self.left("failed")
        self.settled(answered, "answered")
        self.event("prompt", B)
        self.sweep(datetime.now(UTC) + timedelta(minutes=5))
        for reference in (failed, answered):
            self.assertEqual("blocked", self.category(reference), "the turn may still be at work")
        self.sweep(datetime.now(UTC) + live_work.TURN_SILENT + timedelta(minutes=1))
        for reference in (failed, answered):
            self.assertEqual("ready", self.category(reference))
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
                # B says why the task D holds cannot go on, and waits for the reason to pass.
                self.block(reference)
                self.moment(reference, wakes=wakes)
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

    def test_the_owners_answer_puts_the_task_back_when_its_asker_has_gone(self) -> None:
        """Whether a watch asked, or the session that blocked the task did; a declined
        question is an answer, a lapsed one is none."""

        by_watch, answered, declined, lapsed = (
            self.held(title) for title in ("watch", "answered", "declined", "expired")
        )
        self.watch(reference=by_watch, on="signal", signal="ask", action="ask", wakes="setter")
        for reference in (by_watch, answered, declined, lapsed):
            if reference != by_watch:
                self.question(reference)
            self.block(reference)
            self.release(reference)
        self.agent("apply_work_item_changes", AS_D, id=by_watch, signal="ask")
        self.event("prompt", B)
        self.sweep(CAME)
        self.assertEqual("blocked", self.category(by_watch), "the owner has yet to answer")
        for reference, status in (
            (by_watch, "answered"),
            (answered, "answered"),
            (declined, "declined"),
            (lapsed, "expired"),
        ):
            asked = self.settled(reference, status)
            with self.subTest(status=status, reference=reference):
                self.assertEqual(status != "expired", self.returned(reference))
                if status == "expired":
                    continue
                [*_, told] = self.agent("claim_work_item", AS_D, id=reference)["left_outcomes"][
                    "outcomes"
                ]
                self.assertEqual(
                    ("question", "fired", f"the owner {status} the question {asked}"),
                    (told["source"], told["state"], told["outcome"]),
                )

    def test_the_owners_answer_leaves_the_task_blocked_for_an_asker_that_hears_it(self) -> None:
        heard, held, blocker = self.held("heard"), self.held("held"), self.made("blocker")
        for reference in (heard, held):
            self.question(reference)
            self.block(reference)
        self.release(heard)
        for reference in (heard, held):
            self.settled(reference, "answered")
        self.event("prompt", B)
        for reference in (heard, held):
            self.assertFalse(self.returned(reference))
        self.event("turn_end", B)
        self.sweep(datetime.now(UTC) + timedelta(hours=1))
        self.assertEqual("blocked", self.category(heard))
        # Given back while another task still blocks it, the queue would not hand it out:
        # what it waits for beside the answer holds it there.
        waits = self.held("waits")
        self.question(waits)
        self.block(waits)
        self.release(waits)
        service.link_work_items(self.conn, blocker, waits, "blocks")
        self.settled(waits, "answered")
        self.returned(waits)
        self.assertFalse(self.tile(waits)["workable"])

    def test_an_outcome_undoes_no_block_made_for_another_reason(self) -> None:
        """What a watch brought stays on the card. The last decision on the task stands where
        it is of a person, or of another session made since, or was no concern of the watch."""

        titles = ("an owner since", "an agent since", "an owner before", "for it", "merged")
        waits = {title: self.held(title) for title in titles}
        for title in ("an owner since", "an agent since"):
            self.watch(reference=waits[title], on="signal", signal="built")
            self.release(waits[title])
        for title in ("an owner since", "an owner before"):
            transition = {"state": "blocked", "reason": "not before the contract"}
            self.person(APPLY, id=waits[title], transition=transition)
        self.agent("claim_work_item", AS_B, id=waits["an owner before"])
        self.block(waits["an agent since"], AS_D)
        for title in ("for it", "merged"):
            self.block(waits[title])
        for title in ("an owner before", "for it"):
            self.watch(reference=waits[title], on="signal", signal="built")
            self.release(waits[title])
        came = self.held("came with a merge")
        self.watch(reference=came, on="signal", signal="built")
        self.release(waits["merged"])
        self.release(came)
        survivor = waits["merged"]
        self.person(MERGE, id=survivor, items=[came], reason="one change", force=True)
        # An outsider's watches on tasks blocked for a reason of their own.
        others = {}
        for title, watch in (
            ("ran out", {"on": "signal", "signal": "built", "expires_days": 1}),
            ("silence", {"on": "silence", "quiet_days": 1}),
        ):
            others[title] = self.held(title)
            self.block(others[title])
            self.release(others[title])
            self.watch(AS_D, others[title], **watch)
        for reference in waits.values():
            self.agent("apply_work_item_changes", AS_A, id=reference, signal="built")
        self.sweep(datetime.now(UTC) + timedelta(days=1, minutes=1))
        for title, reference in (waits | others).items():
            with self.subTest(title=title):
                self.assertEqual(1, len(self.shown(reference)))
                self.assertEqual(
                    "ready" if title == "for it" else "blocked", self.category(reference)
                )

    def test_an_answer_undoes_a_block_and_a_persons_only_when_asked_since(self) -> None:
        """Whoever asked, and when: whether the block rests on the question its reason alone
        says. A person's block stands until they answer what was asked knowing of it."""

        titles = ("aside", "aside of an owner's", "by a watch", "since", "since an owner's")
        tasks = {title: self.held(title) for title in titles}
        self.watch(reference=tasks["by a watch"], on="signal", signal="ask", action="ask")
        self.agent("apply_work_item_changes", AS_A, id=tasks["by a watch"], signal="ask")
        for title in ("aside", "aside of an owner's"):
            self.question(tasks[title])
        for reference in tasks.values():
            self.release(reference)
        for title, reference in tasks.items():
            if title.endswith("an owner's"):
                transition = {"state": "blocked", "reason": "not before the contract"}
                self.person(APPLY, id=reference, transition=transition)
            else:
                self.block(reference, AS_B if title == "by a watch" else AS_D)
        for title in ("since", "since an owner's"):
            self.question(tasks[title])
        for title, reference in tasks.items():
            self.settled(reference, "answered")
            with self.subTest(title=title):
                self.assertEqual(title != "aside of an owner's", self.returned(reference))

    def question(self, reference: str) -> None:
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=reference,
            questions=[{"kind": "question", "prompt": "Which way?", "fields": [FIELD]}],
        )

    def settled(self, reference: str, status: str) -> str:
        """The owner's answer to the one question on it, or its end without one; its id."""

        [asked] = requests.list_requests(self.conn, reference=reference)
        answers = {field["id"]: "north" for field in asked["fields"]}
        with calls.bind(calls.browser(), "answer"):
            requests.resolve(
                self.conn,
                asked["request_id"],
                status=status,
                expected_revision=asked["revision"],
                answers=answers if status == "answered" else {},
            )
        self.conn.commit()
        return str(asked["request_id"])

    def test_a_watch_for_the_block_itself_does_not_undo_it(self) -> None:
        self.watch(AS_D, on="state", item=self.alpha, state="blocked", wakes="setter")
        self.block(self.alpha)
        self.release(self.alpha)
        self.assertEqual(1, len(self.shown(self.alpha)), "it fired")
        self.assertFalse(self.returned(self.alpha))


class PutOffReturnTests(Outcomes):
    """Put-off work with a watch of its own: an outcome nobody saw brings it back as its day
    would, by what was chosen as it was put off."""

    def put_off(self, title: str, then: str, meta: object = AS_B, **entry: object) -> str:
        reference = self.held(title)
        self.watch(meta, reference, on="signal", signal="built", **entry)
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=reference,
            defer={"until": stamp(at(days=20)), "reason": WHY, "then": then},
        )
        return reference

    def signalled(self, reference: str) -> None:
        """A signal from a session that neither set a watch nor held a task."""

        self.agent("apply_work_item_changes", AS_A, id=reference, signal="built")

    def questions(self, reference: str) -> int:
        return int(
            self.conn.execute(
                "SELECT COUNT(*) FROM work_item_requests WHERE work_item_id = ?",
                (self.identity(reference),),
            ).fetchone()[0]
        )

    def test_it_goes_where_its_day_would_take_it(self) -> None:
        works, asks = self.put_off("works", "work"), self.put_off("asks", "ask")
        for reference in (works, asks):
            self.signalled(reference)
        self.sweep(CAME)
        self.assertEqual("ready", self.category(works))
        self.assertEqual("owner", self.record(works)["acceptance"]["basis"], "as it was")
        self.assertNotIn("deferred", self.record(works))
        self.assertEqual(1, len(self.shown(works)))
        self.assertEqual(("deferred", 0), (self.category(asks), self.questions(asks)))
        self.assertEqual(1, len(self.shown(asks)), "the outcome stands on the card")
        self.assertNotIn(sweep.OUTCOMES, self.sweep(CAME))
        # Never accepted: back to triage, where it was put off from.
        proposed = self.held("proposed")
        self.person(APPLY, id=proposed, transition="triage")
        self.watch(reference=proposed, on="signal", signal="built")
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=proposed,
            defer={"until": stamp(at(days=20)), "reason": WHY, "then": "work"},
        )
        self.signalled(proposed)
        self.sweep(CAME)
        self.assertEqual("triage", self.category(proposed))

    def test_it_stays_put_off_where_the_outcome_is_not_its_own_or_was_heard(self) -> None:
        outsiders = self.put_off("an outsider's", "work", AS_D)
        overridden = self.put_off("put off anew by the owner", "work")
        self.person(
            APPLY, id=overridden, defer={"until": stamp(at(days=25)), "reason": "later still"}
        )
        for reference in (outsiders, overridden):
            self.signalled(reference)
        self.ends(D)
        heard = self.put_off("heard", "work")
        self.signalled(heard)
        self.sweep(CAME)
        for reference in (outsiders, overridden):
            self.assertEqual("deferred", self.category(reference))
        self.assertEqual("ready", self.category(heard), "until its session hears")
        again = self.put_off("heard again", "work")
        self.signalled(again)
        self.event("prompt", B)
        self.sweep(CAME)
        self.assertEqual("deferred", self.category(again))

    def test_whoever_took_it_to_look_and_let_it_go_decided_nothing(self) -> None:
        looked, blocked_anew = self.held("looked at"), self.held("blocked anew")
        for reference in (looked, blocked_anew):
            self.block(reference)
            self.watch(reference=reference, on="signal", signal="built")
            self.release(reference)
            self.agent("claim_work_item", AS_D, id=reference)
        self.agent("apply_work_item_changes", AS_D, id=blocked_anew, transition={"state": "ready"})
        self.block(blocked_anew, AS_D)
        for reference in (looked, blocked_anew):
            self.release(reference, AS_D)
            self.signalled(reference)
        self.sweep(CAME)
        self.assertEqual(("ready", "blocked"), (self.category(looked), self.category(blocked_anew)))

    def test_an_agent_is_told_that_a_watch_will_not_give_the_work_back(self) -> None:
        """Where somebody else blocked it, and where only somebody else's watch waits on it. What
        a person stopped, an agent is not told to put off: that would bring it back."""

        signal = {"on": "signal", "signal": "built"}
        owners, theirs = self.made("the owner's"), self.held("another agent's")
        transition = {"state": "blocked", "reason": "not before the contract"}
        self.person(APPLY, id=owners, transition=transition)
        self.release(theirs)
        self.agent("claim_work_item", AS_D, id=theirs)
        self.block(theirs, AS_D)
        told = [self.watch(reference=one, **signal) for one in (owners, theirs)]
        self.assertEqual(
            [False, True], ["put it off instead" in one["gives_back"]["text"] for one in told]
        )
        self.assertIn("ask them", told[0]["gives_back"]["text"])
        self.assertEqual(
            [False, True], ["put it off instead" in one["wake"]["text"] for one in told]
        )
        mine = self.held("mine")
        self.assertNotIn("gives_back", self.watch(reference=mine, **signal))
        warned = []
        for meta, wait in ((AS_B, None), (AS_D, None), (AS_D, signal)):
            self.agent("claim_work_item", meta, id=mine)
            answer = self.agent(
                "apply_work_item_changes",
                meta,
                id=mine,
                transition={"state": "blocked", "reason": WHY},
                **({"watch": {**wait, "signal": "own"}} if wait else {}),
            )
            warned.append("another session's watch" in str(answer.get("warnings", "")))
            self.agent("apply_work_item_changes", meta, id=mine, transition={"state": "ready"})
            self.release(mine, meta)
        self.assertEqual([False, True, False], warned)

    def test_a_watch_a_merge_brought_does_not_bring_it_back_before_its_day(self) -> None:
        survivor, merged = self.held("until a day"), self.held("merged")
        self.watch(reference=merged, on="signal", signal="built")
        self.release(merged)
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=survivor,
            defer={"until": stamp(at(days=20)), "reason": WHY, "then": "work"},
        )
        self.person(MERGE, id=survivor, items=[merged], reason="one change", force=True)
        self.signalled(survivor)
        self.sweep(CAME)
        self.assertEqual("deferred", self.category(survivor))
        self.assertEqual(1, len(self.shown(survivor)))
        self.sweep(at(days=20, seconds=1))
        self.assertEqual("ready", self.category(survivor))


class ForgottenTests(Outcomes):
    """A block nobody came back to for thirty days: an agent says whether its reason holds."""

    def setUp(self) -> None:
        super().setUp()
        self.conn.execute("DROP TRIGGER execution_events_append_only_update")
        self.written = dict.fromkeys(
            (
                ("work_item_events", "created_at"),
                ("work_item_comments", "created_at"),
                ("execution_events", "received_at"),
            ),
            0,
        )

    def dated(self, days: float) -> None:
        """Everything written since the last call of this happened `days` after the start: the
        store dates its rows by the machine's own clock."""

        for (table, column), last in self.written.items():
            self.conn.execute(
                f"UPDATE {table} SET {column} = ? WHERE id > ?", (stamp(at(days=days)), last)
            )
            newest = self.conn.execute(f"SELECT COALESCE(MAX(id), 0) FROM {table}").fetchone()
            self.written[table, column] = int(newest[0])
        self.conn.commit()

    def blocked(self, title: str) -> str:
        reference = self.held(title)
        self.block(reference)
        self.release(reference)
        return reference

    def given_back(self, days: float) -> list[str]:
        """The blocked tasks a pass `days` after the start put back in the queue."""

        before = self.standing()
        self.sweep(at(days=days))
        self.dated(days)
        after = self.standing()
        return [one for one in before if (before[one], after[one]) == ("blocked", "ready")]

    def standing(self) -> dict[str, str]:
        rows = views.planning_payload(self.conn, space="MAIN")["work_items"]
        return {
            str(one["reference"]): str(one["state"]["category"]) for one in rows if one["state"]
        }

    def test_it_goes_back_once_in_thirty_days_with_its_reason(self) -> None:
        reference = self.blocked("forgotten")
        self.dated(0)
        self.assertEqual([], self.given_back(29.9))
        self.assertEqual([reference], self.given_back(30))
        [*_, moved] = self.events(reference, "transitioned")
        self.assertEqual("block-forgotten", moved[4])
        told = self.agent("claim_work_item", AS_D, id=reference)["left_outcomes"]
        self.assertEqual(WHY, told["blocked_before"])
        [said] = told["outcomes"]
        self.assertEqual(("block", "expired"), (said["source"], said["state"]))
        self.assertIn("check whether the reason still holds", said["outcome"])
        # Blocked again on the same reason it has as long again: no pass between moves it.
        self.block(reference, AS_D)
        self.release(reference, AS_D)
        self.dated(31)
        self.assertEqual([[]] * 4, [self.given_back(day) for day in (31, 32, 45, 60.9)])
        self.assertEqual([reference], self.given_back(61))
        # Nobody takes it: it waits in the queue and goes nowhere by itself.
        self.assertEqual([[]] * 2, [self.given_back(day) for day in (62, 95)])
        self.assertEqual("ready", self.category(reference))
        self.assertEqual(
            0, self.conn.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[0]
        )

    def test_a_block_that_waits_for_something_or_was_written_on_stays(self) -> None:
        names = ("blocker", "watch", "question", "held", "comment", "retitled", "linked", "plain")
        tasks = {name: self.blocked(name) for name in names if name != "held"}
        tasks["held"] = self.held("held")
        self.block(tasks["held"])
        service.link_work_items(self.conn, self.beta, tasks["blocker"], "blocks")
        watch = self.watch(AS_D, tasks["watch"], on="signal", signal="built", expires_days=30)
        self.conn.execute(
            "UPDATE work_item_watches SET expires_at = ? WHERE watch_id = ?",
            (stamp(at(days=90)), watch["watch_id"]),
        )
        self.agent(
            "apply_work_item_changes",
            AS_D,
            id=tasks["question"],
            questions=[{"kind": "question", "prompt": "Which way?", "fields": [FIELD]}],
        )
        self.dated(0)
        self.agent(
            "apply_work_item_changes", AS_D, id=tasks["comment"], comment={"body": "Not yet"}
        )
        self.person("/api/planning/work-item/update", id=tasks["retitled"], title="A new title")
        # A call on another item, which the history of both tells of.
        self.agent(
            "apply_work_item_changes",
            AS_D,
            id=self.beta,
            links=[{"other": tasks["linked"], "kind": "relates-to"}],
        )
        self.dated(10)
        with mock.patch.object(service, "expire_leases", return_value=0):
            self.assertEqual([tasks["plain"]], self.given_back(39.9))
        self.assertEqual(
            {tasks["comment"], tasks["retitled"], tasks["linked"]},
            set(self.given_back(40.1)) - {tasks["held"]},
        )

    def test_a_block_a_person_made_stays_until_somebody_undoes_it(self) -> None:
        persons, agents = self.held("a person's"), self.blocked("an agent's")
        self.release(persons)
        self.person(
            APPLY, id=persons, transition={"state": "blocked", "reason": "not before the contract"}
        )
        self.dated(0)
        self.assertEqual([[agents], []], [self.given_back(day) for day in (31, 91)])
        self.assertEqual("blocked", self.category(persons))

    def test_no_more_go_back_in_a_day_than_the_queue_can_take(self) -> None:
        most = wait_outcomes.MOST_FORGOTTEN_A_DAY
        for index in range(most + 2):
            self.blocked(f"forgotten {index}")
        self.dated(0)
        counts = [len(self.given_back(day)) for day in (30, 30.5, 30.9, 31.1)]
        self.assertEqual([most, 0, 0, 2], counts)
