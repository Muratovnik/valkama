"""The registry of conditions: what a kind brings by being named there, and what a build does
with one it does not know.

A trial kind stands in `conditions.KINDS` for the length of a test and in no table, trigger
or declaration of the store: whatever works for it works for the next kind with no change of
the store's schema. The expectations are the registry's contract: a watch acts when its
condition came, ends when it never will, and neither when it is not yet so or could not be
read; and a condition of an unknown kind is shown, never read, and ends by its time.
"""

from __future__ import annotations

import json
import sqlite3
import unittest
from collections.abc import Mapping
from datetime import datetime, timedelta
from unittest import mock

from server.planning import composed, conditions, deferral, service, watches
from tests.test_planning_closing import AS_B, NOW
from tests.test_planning_watches import Watches
from tests.test_store_schema_pin import declaration_digest


class Trial:
    """A kind that waits for whatever `answer` says, and counts how often it was read."""

    def __init__(self) -> None:
        self.answer = conditions.WAITS
        self.reads = 0

    def parse(self, _asked: conditions.Asked, entry: Mapping[str, object]) -> dict[str, object]:
        return {"named": conditions.text(entry, "signal")}

    def read(
        self, _conn: sqlite3.Connection, wait: conditions.Wait, _now: datetime
    ) -> conditions.Answer:
        self.reads += 1
        assert wait.params == {"named": "tide"}
        return self.answer

    def said(self, _conn: sqlite3.Connection, params: conditions.Params) -> composed.Text:
        return composed.watch("trial", f"when the {params['named']} turns", named=params["named"])

    def kind(self, **more: object) -> conditions.Kind:
        return conditions.Kind(
            "trial",
            frozenset({"signal"}),
            self.parse,
            self.read,
            self.said,
            lambda _conn, _wait, _now: conditions.SOON,
            **more,  # type: ignore[arg-type]
        )


class ConditionTests(Watches):
    def setUp(self) -> None:
        super().setUp()
        self.trial = Trial()
        self.enterContext(mock.patch.dict(composed.WATCHES, {"trial": ("named",)}))

    def named(self, **more: object) -> None:
        """Name the trial kind in the registry, and nowhere else."""

        self.enterContext(mock.patch.dict(conditions.KINDS, {"trial": self.trial.kind(**more)}))

    def card(self, watch: dict) -> dict:
        return next(
            one
            for one in service.get_work_item(self.conn, self.alpha)["watches"]
            if one["watch_id"] == watch["watch_id"]
        )

    def turned(self) -> conditions.Answer:
        return conditions.came("signal", "the tide turned", signal="tide")

    # -- a kind added to the registry ------------------------------------------------------

    def test_a_kind_named_in_the_registry_alone_is_set_shown_and_fired(self) -> None:
        declared = declaration_digest(self.conn)
        self.named()
        watch = self.watch(on="trial", signal="tide", action="to_triage")
        self.assertEqual(
            ("trial", "when the tide turns", {"key": "trial", "values": {"named": "tide"}}),
            (watch["on"], watch["condition"], watch["condition_message"]),
        )
        self.assertEqual(
            ("trial", '{"named":"tide"}', None),
            tuple(
                self.conn.execute(
                    "SELECT condition, replace(params, ' ', ''), next_check_at"
                    " FROM work_item_watches"
                ).fetchone()
            ),
        )
        for unanswered in (conditions.WAITS, conditions.UNREADABLE):
            self.trial.answer = unanswered
            self.sweep(NOW)
            self.assertEqual("waiting", self.card(watch)["state"])
        self.assertEqual(2, self.trial.reads)
        self.trial.answer = self.turned()
        self.sweep(NOW)
        self.sweep(NOW)
        self.assertEqual(["watch_fired"], [action for action, _detail in self.ended()])
        self.assertEqual("triage", service.get_work_item(self.conn, self.alpha)["state"]["key"])
        self.assertEqual(declared, declaration_digest(self.conn))

    def test_a_condition_that_never_comes_ends_its_watch_with_the_reason(self) -> None:
        self.named()
        watch = self.watch(on="trial", signal="tide")
        self.trial.answer = conditions.never("deleted", "there is no sea any more")
        self.sweep(NOW)
        self.assertEqual(
            [("watch_expired", f"{watch['watch_id']} there is no sea any more")], self.ended()
        )

    def test_a_kind_with_an_interval_is_left_to_the_process_that_keeps_it(self) -> None:
        """Its first check is due at once; no write and no sweep of this process reads it, and
        its time ends it all the same."""

        self.named(every=lambda _params: 15)
        self.trial.answer = self.turned()
        watch = self.watch(on="trial", signal="tide", expires_days=1)
        (due,) = self.conn.execute("SELECT next_check_at FROM work_item_watches").fetchone()
        self.assertEqual(watch["since"], due)
        self.sweep(NOW)
        self.assertEqual((0, []), (self.trial.reads, self.ended()))
        self.sweep(NOW + timedelta(days=1))
        self.assertEqual(0, self.trial.reads)
        self.assertEqual(["watch_expired"], [action for action, _detail in self.ended()])

    def test_a_carrier_refuses_a_kind_it_does_not_take_and_a_field_of_another_kind(self) -> None:
        self.named(carriers=frozenset({conditions.DEFER}))
        for entry, said in (
            ({"on": "trial", "signal": "tide"}, "watch.on"),
            ({"on": "signal", "signal": "built", "question": "q"}, "not question"),
            ({"on": "moment", "at": "2026-12-01", "quiet_days": 2}, "not quiet_days"),
        ):
            with self.subTest(entry=entry):
                _status, code, message = self.refused(
                    lambda entry=entry: self.put(entry)  # type: ignore[misc]
                )
                self.assertEqual("invalid_request", code)
                self.assertIn(said, message)
        self.assertEqual(
            (0,), tuple(self.conn.execute("SELECT COUNT(*) FROM work_item_watches").fetchone())
        )
        self.assertIn("trial", conditions.names(conditions.DEFER))
        self.assertNotIn("trial", conditions.names(conditions.WATCH))

    def test_a_script_is_refused_with_the_signal_to_send_instead(self) -> None:
        for entry in ({}, {"argv": ["python", "check.py"], "cwd": "C:/work", "every_minutes": 5}):
            with self.subTest(entry=entry):
                _status, code, message = self.refused(
                    lambda entry=entry: self.watch(on="script", **entry)  # type: ignore[misc]
                )
                self.assertEqual("invalid_request", code)
                self.assertIn("`valkama signal <item> <name>`", message)
        self.assertEqual([], self.conn.execute("SELECT 1 FROM work_item_watches").fetchall())
        self.assertEqual([], self.conn.execute("SELECT 1 FROM work_item_requests").fetchall())

    # -- a kind or an action of another build ------------------------------------------------

    def of_another_build(self, **columns: str) -> dict:
        watch = self.watch(on="signal", signal="built", expires_days=2)
        for column, value in columns.items():
            self.conn.execute(
                f"UPDATE work_item_watches SET {column} = ? WHERE watch_id = ?",
                (value, watch["watch_id"]),
            )
        self.conn.commit()
        return watch

    def test_an_unknown_kind_is_shown_by_its_name_and_never_acts(self) -> None:
        watch = self.of_another_build(condition="tide", params='{"signal":"built"}')
        card = self.card(watch)
        self.assertEqual(("tide", "waiting"), (card["on"], card["state"]))
        self.assertIn("tide", card["condition"])
        self.assertEqual({"key": "unknown", "values": {"kind": "tide"}}, card["condition_message"])
        self.assertFalse(watches.pending(self.conn))
        self.close(AS_B, self.beta)
        self.sweep(NOW)
        # The signal named in its parameters is not one it waits for.
        _status, code, _message = self.refused(
            lambda: self.agent(
                "apply_work_item_changes", AS_B, id=self.alpha, signal={"name": "built"}
            )
        )
        self.assertEqual("signal_unexpected", code)
        self.assertEqual([], self.ended())
        self.sweep(NOW + timedelta(days=2))
        self.assertEqual(["watch_expired"], [action for action, _detail in self.ended()])

    def test_an_unknown_action_is_shown_and_never_carried_out(self) -> None:
        watch = self.of_another_build(action="start")
        self.assertEqual("start", self.card(watch)["action"])
        _status, code, _message = self.refused(
            lambda: self.agent(
                "apply_work_item_changes", AS_B, id=self.alpha, signal={"name": "built"}
            )
        )
        self.assertEqual("signal_unexpected", code)
        self.assertEqual("waiting", self.card(watch)["state"])
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=self.alpha,
            watch_cancel={"watch_id": watch["watch_id"]},
        )
        self.assertEqual(["watch_cancelled"], [action for action, _detail in self.ended()])


class PutOffTests(Watches):
    """What a put-off's row holds beside its `until` travels with it."""

    WHEN = deferral.When(
        "signal",
        json.dumps({"signal": "built"}),
        "2026-11-17T09:30:00Z",
        deferral.Checked(
            "1", "2026-11-17T09:31:00Z", "2026-11-17T09:46:00Z", "http", "2026-11-17T09:31:00Z", 2
        ),
    )

    def held(self) -> deferral.Held:
        found = deferral.held(self.conn, self.identity(self.beta))
        assert found is not None
        return found

    def put_off(self, until: str) -> None:
        self.person(
            "/api/planning/work-item/apply",
            id=self.beta,
            defer={"until": until, "reason": "the vendor"},
        )

    def test_a_put_off_again_keeps_the_acceptance_the_first_took(self) -> None:
        self.person("/api/planning/work-item/apply", id=self.beta, transition={"state": "ready"})
        basis, at = self.conn.execute(
            "SELECT acceptance, accepted_at FROM work_items WHERE work_item_id = ?",
            (self.identity(self.beta),),
        ).fetchone()
        self.assertIsNotNone(basis)
        self.put_off("2026-12-01")
        self.assertEqual(deferral.Accepted(basis, at), self.held().accepted)
        self.put_off("2026-12-02")
        self.assertEqual(deferral.Accepted(basis, at), self.held().accepted)

    def test_what_the_row_holds_outlives_another_reason_and_a_failed_launch(self) -> None:
        self.put_off("2026-12-01")
        identity = self.identity(self.beta)
        then = deferral.Then("ready", None)
        deferral.restore(
            self.conn,
            identity,
            deferral.Held(**{**vars(self.held()), "when": self.WHEN, "then": then}),
        )
        self.conn.commit()

        def carried() -> tuple[object, object]:
            return self.held().when, self.held().then

        self.assertEqual((self.WHEN, then), carried())
        self.person(
            "/api/planning/work-item/apply", id=self.beta, defer={"reason": "another reason"}
        )
        self.assertEqual((self.WHEN, then), carried())
        kept = self.held()
        deferral.clear(self.conn, identity)
        deferral.restore(self.conn, identity, kept)
        self.assertEqual(kept, self.held())
        # A new `until` is a new wait: the condition beside the old one goes with it.
        self.put_off("2026-12-02")
        self.assertEqual((None, then), carried())
        deferral.clear(self.conn, identity)
        deferral.restore(self.conn, identity, kept)
        service.defer_again(self.conn, identity, "2026-12-03")
        self.conn.commit()
        # Put off again by the owner's answer `later`, it asks them again.
        self.assertEqual((None, deferral.Then("ask", None)), carried())
        self.assertEqual("2026-12-03T00:00:00Z", self.held().until_at)


if __name__ == "__main__":
    unittest.main()
