"""A fault in reading one condition, or in carrying out what it brought, is that one's alone.

The faults are made: a reader or an action of Valkama's own raises. The rule: the write that
happened to meet it is kept, the neighbours fire, what came is not lost, the row says why until
it works again, and after a day of the machine's own work with at least six tries the wait
ends and whoever set it hears why.
"""

from __future__ import annotations

import contextlib
import functools
from dataclasses import replace
from datetime import datetime
from typing import Any
from unittest import mock

from server.ops import doctor
from server.planning import conditions, deferral, leases, questions, service, sweep
from tests.test_planning_closing import APPLY, AS_A, AS_B
from tests.test_planning_condition_checks import Outside
from tests.test_planning_watches import at, stamp


def broken(*_given: object, **_more: object) -> Any:
    raise LookupError("a column nobody made")


class FaultTests(Outside):
    def unreadable(self, name: str) -> contextlib.AbstractContextManager[object]:
        """The kind's read fails; every other kind is read."""

        kind = replace(conditions.KINDS[name], read=broken)
        return mock.patch.dict(conditions.KINDS, {name: kind})

    def passed(self, moment: datetime) -> sweep.Pass:
        with mock.patch.object(leases, "utc_now", lambda: moment):
            return sweep.run_pass(self.conn)

    def card(self, watch: dict) -> dict:
        return next(
            one
            for one in service.get_work_item(self.conn, self.alpha)["watches"]
            if one["watch_id"] == watch["watch_id"]
        )

    def state(self, watch: dict) -> str:
        return str(self.row(watch["watch_id"])["state"])

    # -- a read that fails -------------------------------------------------------------------

    def test_the_neighbour_fires_and_the_card_says_why_until_it_reads_again(self) -> None:
        silent = self.watch(on="silence", item=self.beta, quiet_days=2)
        moment = self.watch(on="moment", at=stamp(at(hours=1)))
        with self.unreadable("silence"):
            done = self.passed(at(hours=1))
        self.assertEqual({}, done.failures)
        self.assertEqual(("fired", "waiting"), (self.state(moment), self.state(silent)))
        shown = self.card(silent)["checked"]
        self.assertEqual({"key": "broken", "values": {}}, shown["error_message"])
        self.assertIn("LookupError: a column nobody made", shown["error"])
        self.assertEqual(stamp(at(hours=1, minutes=5)), shown["next_at"])
        self.passed(at(hours=1, minutes=10))
        self.assertNotIn("checked", self.card(silent))

    def test_it_never_fails_the_write_that_met_it(self) -> None:
        waits = self.watch(on="state", item=self.beta, state="started")
        with self.unreadable("state"):
            self.agent("claim_work_item", AS_A, id=self.beta)
        self.assertEqual("active", self.category(self.beta))
        self.assertEqual("waiting", self.state(waits))
        self.passed(at(minutes=10))
        self.assertEqual("fired", self.state(waits))

    def test_a_day_of_it_reaches_whoever_set_the_watch(self) -> None:
        self.worked((0, 26))
        waits = self.watch(on="silence", item=self.beta, quiet_days=3)
        with self.unreadable("silence"):
            for hours in (*range(5), 23):
                self.passed(at(hours=hours))
            self.assertEqual("waiting", self.state(waits))
            self.passed(at(hours=25))
        [(action, detail)] = self.ended()
        self.assertEqual("watch_expired", action)
        self.assertIn("it can no longer be read: Valkama failed to read it", detail)

    def test_a_watch_whose_time_runs_out_unread_does_not_say_it_did_not_come(self) -> None:
        self.watch(on="silence", item=self.beta, quiet_days=1, expires_days=2)
        with self.unreadable("silence"):
            self.passed(at(days=1))
            self.passed(at(days=2))
        [(action, detail)] = self.ended()
        self.assertEqual("watch_expired", action)
        self.assertIn("the time ran out, and it could not be read", detail)

    # -- an end that fails ---------------------------------------------------------------------

    def test_an_action_that_fails_leaves_the_neighbour_and_is_carried_out_later(self) -> None:
        asks = self.watch(on="signal", signal="built", action="ask")
        wakes = self.watch(on="signal", signal="built")
        with mock.patch.object(questions, "ask", broken):
            sent = self.agent(
                "apply_work_item_changes",
                AS_A,
                id=self.alpha,
                signal={"name": "built", "note": "run 7"},
            )
            self.assertEqual([wakes["watch_id"]], sent["applied"]["signal"]["fired"])
            done = self.passed(at(minutes=1))
        self.assertEqual({}, done.changed, "not before its next try")
        self.assertIn("carry it out", self.card(asks)["checked"]["error"])
        self.passed(at(minutes=10))
        self.assertEqual(
            ("fired", "run 7"),
            (self.state(asks), self.row(asks["watch_id"])["note"]),
            "a signal comes once and is not lost",
        )

    def test_a_day_of_it_tells_what_came_and_that_nothing_was_done(self) -> None:
        self.worked((0, 26))
        asks = self.watch(on="signal", signal="built", action="ask")
        with mock.patch.object(questions, "ask", broken):
            self.agent("apply_work_item_changes", AS_A, id=self.alpha, signal="built")
            for hours in (*range(1, 6), 25):
                self.passed(at(hours=hours))
        self.assertEqual("fired", self.state(asks))
        [(_action, detail)] = self.ended()
        self.assertIn("the signal built came; nothing was done: LookupError", detail)

    # -- put-off work ----------------------------------------------------------------------------

    def failing_return(self, reference: str) -> contextlib.AbstractContextManager[object]:
        """Bringing this one item back fails as it moves; every other comes back."""

        identity = self.identity(reference)
        moves = service._transition

        def move(conn: object, item: str, *given: object, **more: object) -> dict:
            if item == identity and str(more.get("reason", "")).startswith("returned"):
                broken()
            return moves(conn, item, *given, **more)  # type: ignore[arg-type]

        return mock.patch.object(service, "_transition", move)

    def put_off(self, reference: str, until: str) -> None:
        self.person(APPLY, id=reference, defer={"until": until, "reason": "later"})

    def close(self, meta: object, reference: str) -> dict:
        del meta
        return self.person(
            APPLY, id=reference, summary={"done": "No", "next": "No"}, transition="cancelled"
        )

    def test_a_close_is_kept_when_what_waited_for_it_does_not_come_back(self) -> None:
        gamma, target = self.made("gamma"), self.made("target")
        self.put_off(self.beta, target)
        self.put_off(gamma, target)
        with self.failing_return(self.beta):
            self.close(AS_B, target)
        self.assertEqual(
            ("cancelled", "deferred", "ready"),
            tuple(self.category(one) for one in (target, self.beta, gamma)),
        )
        self.passed(at(minutes=10))
        self.assertEqual("ready", self.category(self.beta))

    def test_a_delete_is_kept_and_the_sweep_brings_back_what_waited(self) -> None:
        target = self.made("target")
        self.put_off(self.beta, target)
        with self.failing_return(self.beta):
            self.person("/api/planning/work-item/delete", id=target)
        self.assertEqual("deferred", self.category(self.beta))
        self.passed(at(minutes=10))
        self.assertEqual("ready", self.category(self.beta))

    def test_one_return_that_fails_leaves_the_pass_its_others_and_is_reported(self) -> None:
        gamma = self.made("gamma")
        self.put_off(self.beta, "2026-11-18")
        self.put_off(gamma, "2026-11-18")
        with self.failing_return(self.beta):
            done = self.passed(at(days=1))
        self.assertEqual("ready", self.category(gamma))
        self.assertEqual({sweep.RETURNS}, set(done.failures))
        kept = deferral.checked(self.conn, self.identity(self.beta))
        assert kept is not None
        self.assertIn("bring it back", str(kept.error))

    # -- the rest of the sweep -------------------------------------------------------------------

    def test_a_pass_runs_every_step_whichever_one_fails(self) -> None:
        for name in [step.name for step in sweep.STEPS]:
            with self.subTest(step=name):
                ran: list[str] = []

                def apply(step: str, ran: list[str], failing: str, _conn: object) -> int:
                    ran.append(step)
                    if step == failing:
                        broken()
                    return 0

                steps = [
                    sweep.Step(
                        step.name,
                        lambda _conn: True,
                        functools.partial(apply, step.name, ran, name),
                    )
                    for step in sweep.STEPS
                ]
                done = sweep.run_pass(self.conn, steps=steps)
                self.assertEqual([step.name for step in sweep.STEPS], ran)
                self.assertEqual({name}, set(done.failures))

    # -- the doctor --------------------------------------------------------------------------------

    def test_the_doctor_names_what_valkama_cannot_read(self) -> None:
        def found() -> list[dict]:
            return doctor.conditions_check(self.conn)

        self.watch(on="silence", item=self.beta, quiet_days=2)
        self.assertEqual([], found())
        with self.unreadable("silence"):
            self.passed(at(hours=1))
        [check] = found()
        self.assertEqual(
            ("warn", "conditions-broken", {"count": 1, "references": self.alpha}),
            (check["status"], check["presentation"]["code"], check["presentation"]["parameters"]),
        )
        self.passed(at(hours=2))
        self.assertEqual([], found())
