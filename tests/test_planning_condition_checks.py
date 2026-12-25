"""The conditions of the world outside on both carriers: set by a call, checked by the
background pass, and ended once, whatever happens to the network, the machine or the row.

The expectations are the plan's table of failures and its rules for put-off work: a read that
fails waits and never fires, a day of the machine's own work with at least six failures ends
the wait, and so do two answers in a row that the thing is gone; a limit on requests is no
failure; two checks at once bring one outcome; the world outside is read with no transaction
open. The clock is `leases.utc_now`, the machine's work the liveness file's intervals, and the
world is `outside_fixtures.World`.
"""

from __future__ import annotations

import json
import time
import unittest
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from server import housekeeping, public_web
from server.planning import (
    condition_checks,
    conditions,
    deferral,
    leases,
    participation,
    service,
)
from server.telemetry import liveness
from tests.outside_fixtures import NPM, PAGE, REPO, SHA, comment, npm, outside, reply, run
from tests.test_planning_closing import APPLY, AS_A, AS_B, NOW
from tests.test_planning_watches import Watches, stamp

PACKAGE: dict[str, Any] = {
    "on": "package",
    "registry": "npm",
    "name": "made-up",
    "at_least": "27.0.0",
}
UNTIL = "2027-03-01"
WHY = "the stable 27 line"
SIGNAL = {"on": "signal", "signal": "built"}


class Outside(Watches):
    """`beta` is accepted work of the owner's that a test puts off; `alpha` holds watches."""

    def setUp(self) -> None:
        super().setUp()
        self.world = outside(self)
        self.world.conn = self.conn
        self.world.pages[NPM] = reply(npm("26.18.0"))

    # -- writes ------------------------------------------------------------------------------

    def defer(self, when: object = PACKAGE, reference: str | None = None, **more: object) -> dict:
        entry = {"until": UNTIL, "reason": WHY, "when": when, **more}
        answer = self.agent("apply_work_item_changes", AS_B, id=reference or self.beta, defer=entry)
        return dict(answer["applied"]["defer"]["deferred"])

    def released(self) -> None:
        self.world.pages[NPM] = reply(npm("26.18.0", "27.0.0"))

    def down(self) -> None:
        self.world.pages[NPM] = public_web.WebError("network", "OSError")

    def check(self, at: datetime) -> int:
        """One pass of the checker at a moment, on a reader of its own."""

        with mock.patch.object(leases, "utc_now", lambda: at):
            return condition_checks.run_pass(self.conn)

    def worked(self, *hours: tuple[float, float]) -> None:
        """The machine ran in these hours after NOW."""

        store = str(self.conn.execute("PRAGMA database_list").fetchone()[2])
        start = NOW.timestamp()
        for first, last in hours:
            moment = first * 3600
            while moment <= last * 3600:
                liveness.tick(store, start + moment)
                moment += 120

    # -- reads -------------------------------------------------------------------------------

    def when(self, reference: str | None = None) -> dict:
        found = service.get_work_item(self.conn, reference or self.beta)["deferred"]["when"]
        assert found is not None
        return dict(found)

    def held(self, reference: str | None = None) -> deferral.When:
        found = deferral.held(self.conn, self.identity(reference or self.beta))
        assert found is not None
        assert found.when is not None
        return found.when

    def came_back(self, reference: str | None = None) -> tuple[str, dict, str | None]:
        """What the item's last return brought: its key, values and note."""

        row = self.conn.execute(
            "SELECT o.outcome_key, o.outcome_values, o.note FROM work_item_return_outcomes o"
            " JOIN work_item_events e ON e.id = o.event_id WHERE e.work_item_id = ?"
            " ORDER BY e.id DESC LIMIT 1",
            (self.identity(reference or self.beta),),
        ).fetchone()
        return str(row[0]), json.loads(row[1]), row[2]

    def returns(self, reference: str | None = None) -> int:
        return int(
            self.conn.execute(
                "SELECT COUNT(*) FROM work_item_events WHERE work_item_id = ?"
                " AND action = 'returned'",
                (self.identity(reference or self.beta),),
            ).fetchone()[0]
        )

    def stood(self) -> tuple:
        return tuple(
            self.conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in ("work_item_watches", "work_item_deferrals", "work_item_events")
        )


class SettingTests(Outside):
    def test_the_answer_says_what_stands_there_and_when_it_is_read_next(self) -> None:
        found = self.defer()["when"]
        self.assertEqual("when npm has made-up 27.0.0 or newer", found["condition"])
        self.assertEqual(
            {
                "at": stamp(NOW),
                "next_at": stamp(NOW + timedelta(hours=6)),
                "seen": "26.18.0",
                "seen_message": {"key": "version", "values": {"version": "26.18.0"}},
                "error": None,
                "error_message": None,
                "error_since": None,
            },
            found["checked"],
        )
        watch = self.watch(**{**PACKAGE, "every_minutes": 5})
        self.assertEqual(stamp(NOW + timedelta(minutes=5)), watch["checked"]["next_at"])
        # A call that names one condition twice reads it once.
        self.assertEqual(2, len(self.world.asked))

    def test_a_page_shows_the_start_of_its_text_so_a_stub_is_seen(self) -> None:
        self.world.pages[PAGE] = reply("<html><title>Soon</title><p>Turn on scripts</p>")
        waits: dict[str, Any] = {"on": "http", "url": PAGE, "contains": "In stock"}
        self.assertEqual(
            "200 \u00b7 Soon \u00b7 Turn on scripts", self.watch(**waits)["untrusted_preview"]
        )
        self.assertEqual(
            "200 \u00b7 Soon \u00b7 Turn on scripts", self.defer(waits)["untrusted_preview"]
        )

    def test_what_came_is_gone_or_cannot_be_read_sets_nothing(self) -> None:
        self.world.pages[PAGE] = reply({"state": "out"})
        here = {"on": "http", "url": PAGE}
        for entry, code, said in (
            ({**PACKAGE, "at_least": "26"}, "watch_impossible", "has come already"),
            ({**PACKAGE, "name": "mistyped"}, "condition_unreadable", "it answered 404"),
            ({**here, "field": "/stat", "equals": "x"}, "condition_unreadable", "no field /stat"),
            (here, "watch_impossible", "the page is there"),
            (
                {"on": "github", "repo": "octo/helo", "pr": 1},
                "condition_unreadable",
                "it answered 404",
            ),
        ):
            for carrier in (self.watch, lambda **entry: self.defer(entry)):
                with self.subTest(entry=entry, carrier=carrier):
                    before = self.stood()
                    status, given, message = self.refused(lambda: carrier(**entry))  # noqa: B023
                    self.assertEqual((400, code), (status, given))
                    self.assertIn(said, message)
                    self.assertEqual(before, self.stood())
        # A page that is not there yet is what `exists` waits for.
        self.world.pages.pop(PAGE)
        self.assertEqual("no page yet (404)", self.watch(**here)["checked"]["seen"])

    def test_put_off_work_refuses_a_kind_it_does_not_take_and_says_what_to_use(self) -> None:
        for on, instead in (
            ("state", "name the item in until"),
            ("answer", "set a watch"),
            ("silence", "name the day in until"),
            ("moment", "name the day or the time in until"),
        ):
            _status, _code, said = self.refused(lambda: self.defer({"on": on}))  # noqa: B023
            with self.subTest(on=on):
                self.assertIn(
                    f"when.on must be one of github, http, package, script, signal; for {on}, {instead}",
                    said,
                )
        _status, _code, said = self.refused(lambda: self.defer({"on": "script"}))
        self.assertIn("valkama signal", said)
        _status, _code, said = self.refused(lambda: self.defer({**PACKAGE, "url": PAGE}))
        self.assertIn("a package when takes registry (npm or pypi), name", said)

    def test_a_condition_needs_a_day_beside_it(self) -> None:
        for until in ("3 comments", self.alpha):
            _status, _code, said = self.refused(lambda: self.defer(until=until))  # noqa: B023
            self.assertIn("when goes with a day or a time in until", said)
        self.defer(until="2027-03-01 or 3 comments")
        self.assertEqual("package", self.when()["on"])

    def test_one_session_puts_off_more_work_than_it_may_watch(self) -> None:
        for number in range(12):
            self.defer(reference=self.made(f"task {number}"))
        self.assertEqual(12, len(condition_checks.due(self.conn, NOW + timedelta(days=1))))

    def test_nothing_outside_is_read_inside_a_write(self) -> None:
        with self.assertRaises(RuntimeError):
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                condition_checks.look_ahead(self.conn, {"watch": PACKAGE})
            finally:
                self.conn.rollback()
        self.assertEqual([], self.world.asked)
        with self.assertRaises(RuntimeError):
            service.set_watch(self.conn, self.alpha, PACKAGE)


class ReturnTests(Outside):
    def test_what_came_returns_the_work_once_with_its_outcome(self) -> None:
        self.defer()
        self.assertEqual(0, self.check(NOW + timedelta(hours=5)))
        self.assertEqual(1, self.check(NOW + timedelta(hours=6)))
        self.assertEqual("deferred", self.category(self.beta))
        self.released()
        self.assertEqual(0, self.check(NOW + timedelta(hours=7)))
        self.assertEqual(1, self.check(NOW + timedelta(hours=12)))
        self.assertEqual("ready", self.category(self.beta))
        key, values, note = self.came_back()
        self.assertEqual(("published", "27.0.0", None), (key, values["version"], note))
        self.assertEqual(0, self.check(NOW + timedelta(days=2)))
        self.assertEqual(1, self.returns())

    def test_one_that_never_will_returns_it_with_what_happened_instead(self) -> None:
        self.world.pages[f"{REPO}/pulls/7"] = reply({"state": "open"})
        self.defer({"on": "github", "repo": "octo/hello", "pr": 7})
        self.world.pages[f"{REPO}/pulls/7"] = reply({"state": "closed", "merged": False})
        self.check(NOW + timedelta(minutes=30))
        self.assertEqual("ready", self.category(self.beta))
        key, values, _note = self.came_back()
        self.assertEqual(("github_missed", "closed"), (key, values["how"]))
        self.assertIn("was closed without being merged", self.events_of("returned")[0])
        [brought] = service.get_work_item(self.conn, self.beta)["wait_outcomes"]
        self.assertEqual("expired", brought["state"])

    def events_of(self, action: str) -> list[str]:
        return [
            str(row[0])
            for row in self.conn.execute(
                "SELECT detail FROM work_item_events WHERE work_item_id = ? AND action = ?",
                (self.identity(self.beta), action),
            )
        ]

    def test_where_the_owner_is_asked_the_question_says_what_came_and_keeps_it(self) -> None:
        self.defer(then="ask")
        self.released()
        self.check(NOW + timedelta(hours=6))
        self.check(NOW + timedelta(hours=12))
        [asked] = self.conn.execute(
            "SELECT prompt, prompt_key, prompt_values FROM work_item_requests"
            " WHERE purpose = 'return' AND status = 'pending'"
        ).fetchall()
        self.assertIn("made-up 27.0.0 is on npm", asked[0])
        self.assertEqual("put_off_when_came", asked[1])
        self.assertEqual("published", json.loads(asked[2])["outcome"]["key"])
        # The owner says to do it without the question: what came is still what it brings.
        self.world.pages.clear()
        self.person(APPLY, id=self.beta, defer={"then": "work"})
        self.sweep(NOW + timedelta(hours=13))
        self.assertEqual("ready", self.category(self.beta))
        self.assertEqual("published", self.came_back()[0])

    def test_the_latest_day_returns_it_by_the_day(self) -> None:
        self.defer(until="2026-11-20")
        self.sweep(datetime.fromisoformat("2026-11-20T00:00:01+00:00"))
        self.assertEqual("put_off_date", self.came_back()[0])
        self.released()
        self.assertEqual(0, self.check(NOW + timedelta(days=9)))

    def test_work_nobody_accepted_returns_to_triage_and_says_why(self) -> None:
        found = self.agent("create_work_item", AS_B, space="MAIN", title="found")["reference"]
        self.defer(reference=found)
        self.released()
        self.check(NOW + timedelta(hours=6))
        record = service.get_work_item(self.conn, found)
        self.assertEqual("triage", record["state"]["category"])
        [brought] = record["wait_outcomes"]
        self.assertEqual(
            ("put_off", "fired", "published"),
            (brought["source"], brought["state"], brought["outcome_message"]["key"]),
        )


class SignalTests(Outside):
    def test_a_signal_returns_the_work_put_off_until_it(self) -> None:
        self.defer(SIGNAL)
        self.assertIsNone(self.when()["checked"])
        answer = self.agent(
            "apply_work_item_changes",
            AS_A,
            id=self.beta,
            signal={"name": "built", "note": "in out/"},
        )
        self.assertEqual(
            {"signal": "built", "fired": [], "returned": True}, answer["applied"]["signal"]
        )
        self.assertEqual("ready", self.category(self.beta))
        self.assertEqual(("signal", "in out/"), self.came_back()[::2])

    def test_another_name_and_a_second_signal_are_refused(self) -> None:
        self.defer(SIGNAL, then="ask")

        def send(name: str) -> Callable[[], object]:
            return lambda: self.agent("apply_work_item_changes", AS_A, id=self.beta, signal=name)

        self.assertEqual("signal_unexpected", self.refused(send("other"))[1])
        send("built")()
        self.assertEqual("signal_unexpected", self.refused(send("built"))[1])
        # The signal comes once: the owner's word to do it brings what it brought.
        self.person(APPLY, id=self.beta, defer={"then": "work"})
        self.sweep(NOW)
        self.assertEqual("signal", self.came_back()[0])


class WatchTests(Outside):
    def watches_checks(self, **more: Any) -> dict:
        self.world.commit()
        self.world.checks([run("build", None)])
        return self.watch(on="github", repo="octo/hello", commit=SHA, **more)

    def test_checks_that_failed_wake_with_their_names_as_untrusted_text(self) -> None:
        watch = self.watches_checks()
        self.world.checks([run("build", "failure")])
        self.check(NOW + timedelta(minutes=5))
        self.assertEqual("waiting", self.row(watch["watch_id"])["state"], "one read is too early")
        self.check(NOW + timedelta(minutes=10))
        found = self.row(watch["watch_id"])
        self.assertEqual(("fired", "build"), (found["state"], found["note"]))
        self.assertIn("1 of 1 failed", found["outcome"])
        [(action, detail)] = self.ended()
        self.assertEqual("watch_fired", action)
        self.assertIn("note (untrusted text): build", detail)

    def test_a_wait_that_ends_without_what_it_waited_for_does_its_action(self) -> None:
        """Its time ran out, the thing will never come, or it can no longer be read."""

        self.world.pages[f"{REPO}/pulls/7"] = reply({"state": "open"})
        pr: dict[str, Any] = {"on": "github", "repo": "octo/hello", "pr": 7, "expires_days": 30}
        asks = self.watch(reference=self.beta, action="ask", **pr)
        self.watch(action="to_triage", on="signal", signal="never", expires_days=1)
        self.world.pages[f"{REPO}/pulls/7"] = reply({"state": "closed"})
        self.check(NOW + timedelta(minutes=30))
        [(prompt, key, values)] = self.conn.execute(
            "SELECT prompt, prompt_key, prompt_values FROM work_item_requests"
        ).fetchall()
        self.assertEqual("watch_ended", key)
        self.assertIn("ended without it: octo/hello#7 was closed", prompt)
        self.assertEqual("github_missed", json.loads(values)["outcome"]["key"])
        ended = self.row(asks["watch_id"])
        self.assertEqual("expired", ended["state"])
        self.assertTrue(ended["outcome"].endswith("; the owner was asked"))
        self.sweep(NOW + timedelta(days=1))
        self.assertEqual("triage", self.category(self.alpha))
        self.assertIn("back to triage", self.ended()[0][1])
        moved = [
            event["detail"] for event in service.get_work_item(self.conn, self.alpha)["events"]
        ]
        self.assertTrue(any("a watch ended: " in str(detail) for detail in moved))

    def test_a_close_ends_what_waits_on_the_item_and_does_no_action(self) -> None:
        waits = self.watch(**PACKAGE, action="ask")
        own = self.watch(on="state", item=self.alpha, state="completed")
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=self.alpha,
            summary={"done": "All", "next": "None"},
            transition="done",
        )
        self.assertEqual("cancelled", self.row(waits["watch_id"])["state"])
        self.assertEqual("the item it stood on closed", self.row(waits["watch_id"])["outcome"])
        self.assertEqual("fired", self.row(own["watch_id"])["state"], "what the close brought")
        self.assertEqual(
            0, self.conn.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[0]
        )

    def test_one_left_on_a_closed_item_by_an_earlier_build_goes_at_the_sweep(self) -> None:
        watch = self.watch(on="signal", signal="never")
        with mock.patch.object(service.watches, "left_on_closed", lambda _conn: []):
            self.person(
                APPLY, id=self.alpha, summary={"done": "No", "next": "No"}, transition="cancelled"
            )
        self.sweep(NOW)
        # The person closed it, so the session that set the watch is told.
        self.assertEqual("expired", self.row(watch["watch_id"])["state"])


class FailureTests(Outside):
    """The rows of the table of failures."""

    def failing(self, until: float, step: float = 1.0) -> None:
        """A check every `step` hours that cannot be read, up to `until` hours after NOW."""

        hours = 6.0
        while hours <= until:
            self.check(NOW + timedelta(hours=hours))
            hours += step

    def test_a_read_that_fails_waits_longer_each_time_and_says_why(self) -> None:
        self.defer()
        self.down()
        moment, pauses = NOW + timedelta(hours=6), []
        for _ in range(6):
            self.check(moment)
            following = datetime.fromisoformat(self.when()["checked"]["next_at"])
            pauses.append((following - moment).total_seconds() / 60)
            moment = following
        self.assertEqual([5, 10, 20, 40, 60, 60], pauses)
        checked = self.when()["checked"]
        self.assertEqual("it could not be reached", checked["error"])
        self.assertEqual({"key": "network", "values": {}}, checked["error_message"])
        self.assertEqual(stamp(NOW + timedelta(hours=6)), checked["error_since"])
        # What stood there at the last read that came through is still what is known.
        self.assertEqual(("26.18.0", stamp(NOW)), (checked["seen"], checked["at"]))
        self.world.pages[NPM] = reply(npm("26.19.0"))
        self.check(moment)
        checked = self.when()["checked"]
        self.assertEqual(
            ("26.19.0", None, None), tuple(checked[k] for k in ("seen", "error", "error_since"))
        )
        self.assertEqual(0, self.held().checked.failures)

    def test_a_day_of_work_with_nothing_read_ends_the_wait_as_unreadable(self) -> None:
        for page in (
            public_web.WebError("network", "OSError"),
            public_web.WebError("timeout"),
            reply("", 503),
            reply("", 403),
        ):
            with self.subTest(page=page):
                item = self.made("waits")
                self.world.pages[NPM] = reply(npm("26.18.0"))
                self.defer(reference=item)
                watch = self.watch(**PACKAGE)
                self.world.pages[NPM] = page
                self.worked((0, 40))
                self.failing(29)
                self.assertEqual("deferred", self.category(item))
                self.assertEqual("waiting", self.row(watch["watch_id"])["state"])
                self.failing(32)
                self.assertEqual("ready", self.category(item))
                key, values, _note = self.came_back(item)
                self.assertEqual(
                    ("unreadable", False, stamp(NOW + timedelta(hours=6))),
                    (key, values["gone"], values["since"]),
                )
                self.assertEqual("expired", self.row(watch["watch_id"])["state"])
                self.assertEqual(1, self.returns(item))

    def test_two_days_off_and_a_failure_at_the_start_bring_nothing(self) -> None:
        self.defer()
        self.down()
        self.worked((0, 8), (56, 57))
        for hours in (6, 6.1, 6.3, 6.7, 7.4):
            self.check(NOW + timedelta(hours=hours))
        self.assertEqual(5, self.held().checked.failures)
        # Off for two days; the network is late after the start.
        for hours in (56, 56.99):
            self.check(NOW + timedelta(hours=hours))
        self.assertEqual("deferred", self.category(self.beta))
        self.released()
        self.check(NOW + timedelta(hours=60))
        self.assertEqual("published", self.came_back()[0])

    def test_a_day_with_few_tries_is_not_enough(self) -> None:
        self.defer()
        self.down()
        self.worked((0, 60))
        for hours in (6, 20, 35, 45, 58):
            self.check(NOW + timedelta(hours=hours))
        self.assertEqual("deferred", self.category(self.beta))

    def test_a_limit_on_requests_is_waited_out_and_is_no_failure(self) -> None:
        self.world.pages[f"{REPO}/pulls/7"] = reply({"state": "open"})
        self.defer({"on": "github", "repo": "octo/hello", "pr": 7})
        at = NOW + timedelta(minutes=30)
        ends = str(int((at + timedelta(minutes=50)).timestamp()))
        self.world.pages[f"{REPO}/pulls/7"] = reply(
            {}, 403, x_ratelimit_remaining="0", x_ratelimit_reset=ends
        )
        self.check(at)
        checked = self.held().checked
        self.assertEqual(
            (stamp(at + timedelta(minutes=50)), 0, None),
            (checked.next_check_at, checked.failures, checked.error),
        )

    def test_gone_twice_in_a_row_ends_the_wait_and_once_does_not(self) -> None:
        for status in (401, 404, 410):
            with self.subTest(status=status):
                item = self.made("waits")
                self.world.pages[PAGE] = reply("<html><p>Out</p></html>")
                self.defer({"on": "http", "url": PAGE, "contains": "In stock"}, item)
                hour = NOW + timedelta(hours=1)
                self.world.pages[PAGE] = reply("", status)
                self.check(hour)
                self.world.pages[PAGE] = reply("", 500)
                self.check(hour + timedelta(minutes=5))
                self.world.pages[PAGE] = reply("", status)
                self.check(hour + timedelta(minutes=15))
                self.assertEqual("deferred", self.category(item), "not two in a row")
                self.check(hour + timedelta(minutes=35))
                self.assertEqual("ready", self.category(item))
                key, values, _note = self.came_back(item)
                self.assertEqual(("unreadable", True), (key, values["gone"]))
                self.assertEqual({"key": "status", "values": {"status": status}}, values["error"])

    def test_a_page_not_there_yet_may_be_so_for_ever(self) -> None:
        self.defer({"on": "http", "url": PAGE})
        for hours in range(1, 40):
            self.check(NOW + timedelta(hours=hours))
        self.assertEqual("deferred", self.category(self.beta))
        self.assertEqual(0, self.held().checked.failures)

    def test_after_the_machine_was_off_the_state_as_it_is_brings_one_outcome(self) -> None:
        watch = self.watch(**PACKAGE, expires_days=1)
        self.released()
        later = NOW + timedelta(days=3)
        # The first sweep of the start comes before the first check.
        self.sweep(later)
        self.assertEqual("waiting", self.row(watch["watch_id"])["state"])
        self.check(later)
        self.sweep(later)
        self.assertEqual(["watch_fired"], [action for action, _detail in self.ended()])

    def test_an_expiry_stands_once_the_check_it_waited_for_failed(self) -> None:
        watch = self.watch(**PACKAGE, expires_days=1)
        self.down()
        later = NOW + timedelta(days=3)
        self.check(later)
        self.sweep(later)
        self.assertEqual("expired", self.row(watch["watch_id"])["state"])
        self.assertIn("the time ran out", self.row(watch["watch_id"])["outcome"])

    def test_two_checks_at_once_bring_one_outcome_on_either_carrier(self) -> None:
        self.defer()
        self.watch(**PACKAGE)
        self.released()
        at = NOW + timedelta(hours=6)
        # The second process reads the rows before the first settles them.
        both = condition_checks.due(self.conn, at)
        self.assertEqual(2, len(both))
        self.check(at)
        with mock.patch.object(condition_checks, "due", lambda *_args: both):
            self.assertEqual(0, self.check(at))
        self.assertEqual((1, 1), (self.returns(), len(self.ended())))

    def test_an_item_deleted_while_it_was_read_holds_back_no_other(self) -> None:
        gone, kept = self.made("goes"), self.made("stays")
        self.watch(reference=gone, **PACKAGE)
        self.defer(reference=kept)
        self.released()
        at = NOW + timedelta(hours=6)
        both = condition_checks.due(self.conn, at)
        self.agent("delete_work_item", AS_B, id=gone)
        with mock.patch.object(condition_checks, "due", lambda *_args: both):
            self.assertEqual(1, self.check(at))
        self.assertEqual("ready", self.category(kept))

    def test_two_first_reads_at_once_are_not_two_in_a_row(self) -> None:
        self.world.commit()
        self.world.checks([run("build", None)])
        watch = self.watch(on="github", repo="octo/hello", commit=SHA)
        self.world.checks([run("build", "success")])
        at = NOW + timedelta(minutes=5)
        both = condition_checks.due(self.conn, at)
        self.check(at)
        with mock.patch.object(condition_checks, "due", lambda *_args: both):
            self.check(at)
        self.assertEqual("waiting", self.row(watch["watch_id"])["state"])

    def test_one_address_is_asked_once_in_a_pass(self) -> None:
        for number in range(3):
            self.defer(reference=self.made(f"task {number}"))
        asked = len(self.world.asked)
        self.assertEqual(3, self.check(NOW + timedelta(hours=6)))
        self.assertEqual(asked + 1, len(self.world.asked))

    def test_a_condition_of_another_build_is_shown_and_not_read(self) -> None:
        self.defer()
        self.conn.execute("UPDATE work_item_deferrals SET condition = 'tide'")
        self.conn.commit()
        self.assertEqual(0, self.check(NOW + timedelta(days=1)))
        self.assertIn("does not know: tide", self.when()["condition"])


class LifeTests(Outside):
    """What the condition of put-off work lives through, and what takes it away."""

    def again(self, **entry: object) -> dict:
        return self.agent("apply_work_item_changes", AS_B, id=self.beta, defer=entry)

    def test_it_outlives_a_new_reason_and_a_choice_and_goes_with_a_new_until(self) -> None:
        self.defer()
        kept = self.held()
        self.again(reason="another reason")
        self.again(then="ask")
        self.assertEqual(kept, self.held())
        answer = self.again(until="2027-04-01")
        self.assertIsNone(answer["applied"]["defer"]["deferred"]["when"])
        self.assertIn("no longer comes back when npm has made-up", answer["warnings"][0])

    def test_a_new_condition_alone_replaces_it_and_keeps_the_day(self) -> None:
        self.defer()
        found = self.again(when=SIGNAL)["applied"]["defer"]["deferred"]
        self.assertEqual(("2027-03-01T00:00:00Z", "signal"), (found["until"], found["when"]["on"]))
        self.assertIsNone(self.held().checked.seen)

    def test_the_owner_takes_it_off_with_the_same_day(self) -> None:
        self.defer(then="ask")
        self.person(APPLY, id=self.beta, defer={"until": "2027-03-01T00:00:00Z"})
        found = service.get_work_item(self.conn, self.beta)["deferred"]
        self.assertEqual(
            ("2027-03-01T00:00:00Z", None, "ask", WHY),
            tuple(found[name] for name in ("until", "when", "then", "reason")),
        )
        self.released()
        self.assertEqual(0, self.check(NOW + timedelta(days=1)))

    def test_a_check_that_was_reading_the_old_condition_changes_nothing(self) -> None:
        self.defer()
        self.released()
        at = NOW + timedelta(hours=6)
        old = condition_checks.due(self.conn, at)
        self.again(when={**PACKAGE, "at_least": "28.0.0"})
        with mock.patch.object(condition_checks, "due", lambda *_args: old):
            self.assertEqual(0, self.check(at))
        self.assertEqual("deferred", self.category(self.beta))

    def test_later_and_a_claim_take_it_away(self) -> None:
        self.defer()
        service.defer_again(self.conn, self.identity(self.beta), "2027-05-01")
        self.conn.commit()
        self.assertIsNone(service.get_work_item(self.conn, self.beta)["deferred"]["when"])
        self.defer()
        self.agent("claim_work_item", AS_A, id=self.beta)
        self.assertIsNone(deferral.held(self.conn, self.identity(self.beta)))

    def test_it_outlives_a_failed_launch(self) -> None:
        self.defer()
        kept = service.deferral_of(self.conn, self.beta)
        claimed = self.person("/api/planning/work-item/claim", id=self.beta)
        service.put_back_after_launch(
            self.conn,
            self.beta,
            "deferred",
            expected_revision=claimed["revision"],
            author="tests",
            deferred=kept,
        )
        self.conn.commit()
        assert kept is not None
        self.assertEqual(kept.when, self.held())
        self.released()
        self.check(NOW + timedelta(hours=6))
        self.assertEqual("ready", self.category(self.beta))

    def test_a_part_split_off_waits_for_the_same(self) -> None:
        self.defer()
        answer = self.agent(
            "create_work_item", AS_B, split_from=self.beta, steps=[], title="the part"
        )
        part = str(answer["reference"])
        self.assertEqual(self.held(self.beta), self.held(part))
        self.released()
        self.check(NOW + timedelta(hours=6))
        self.assertEqual("published", self.came_back(part)[0])

    def test_a_merge_leaves_the_survivors_condition(self) -> None:
        self.defer()
        kept = self.held()
        merged = self.made("the same")
        self.person("/api/planning/work-item/merge", id=self.beta, items=[merged])
        self.assertEqual(kept, self.held())

    def test_what_comes_while_the_owner_is_asked_of_merged_work_is_kept(self) -> None:
        merged = self.made("the same")
        soon = {"until": "2026-11-20", "reason": WHY, "then": "ask"}
        self.person(APPLY, id=merged, defer=soon)
        self.defer(SIGNAL)
        came = datetime.fromisoformat("2026-11-20T00:00:01+00:00")
        self.sweep(came)
        self.person("/api/planning/work-item/merge", id=self.beta, items=[merged])
        signal = {"name": "built", "note": "in out/"}
        self.agent("apply_work_item_changes", AS_B, id=self.beta, signal=signal)
        self.assertEqual("deferred", self.category(self.beta))
        self.person(APPLY, id=self.beta, defer={"then": "work"})
        self.sweep(came)
        self.assertEqual("ready", self.category(self.beta))
        key, _values, note = self.came_back()
        self.assertEqual(("signal", "in out/"), (key, note))


class OwnerTests(Outside):
    """A condition that waits for the owner's answer before it is set."""

    def setUp(self) -> None:
        super().setUp()
        self.person(APPLY, id=self.goal, transition="ready")

    def later(self, **answers: object) -> None:
        [(request, revision)] = self.conn.execute(
            "SELECT request_id, revision FROM work_item_requests WHERE status = 'pending'"
        ).fetchall()
        self.person(
            "/api/planning/request/answer",
            id=request,
            expected_revision=revision,
            answers={"answer": "later", **answers},
        )

    def test_a_goal_the_owner_lets_go_is_put_off_with_the_condition(self) -> None:
        participation.write_value(self.conn, None, "goal_defer", participation.HUMAN)
        self.conn.commit()
        for answers, on in (({}, "package"), ({"until": "2027-06-01"}, None)):
            answer = self.agent(
                "apply_work_item_changes",
                AS_B,
                id=self.goal,
                defer={"until": UNTIL, "reason": WHY, "when": PACKAGE},
            )
            self.assertIn("waits_for_owner", answer)
            [(prompt, key)] = self.conn.execute(
                "SELECT prompt, prompt_key FROM work_item_requests WHERE status = 'pending'"
            ).fetchall()
            self.assertEqual("put_off_when_asked", key)
            self.assertIn("or when npm has made-up 27.0.0 or newer", prompt)
            self.later(**answers)
            found = service.get_work_item(self.conn, self.goal)["deferred"]["when"]
            self.assertEqual(on, None if found is None else found["on"])
            self.person(APPLY, id=self.goal, transition="ready")

    def test_an_option_puts_off_with_the_condition_checked_as_it_was_asked(self) -> None:
        action = {"do": "defer", "item": self.beta, "until": UNTIL, "reason": WHY, "when": PACKAGE}
        options: list[dict[str, Any]] = [
            {"id": "wait", "label": "Wait", "actions": [action]},
            {"id": "no", "label": "No"},
        ]
        options[0]["recommended"] = True
        field = {"id": "way", "label": "Way", "type": "choice", "required": True}
        question = {
            "kind": "decision",
            "prompt": "Which way?",
            "fields": [{**field, "options": options}],
        }
        asked = self.agent("apply_work_item_changes", AS_B, id=self.alpha, questions=[question])
        [found] = asked["applied"]["questions"]
        read = len(self.world.asked)
        self.person(
            "/api/planning/request/answer",
            id=found["request_id"],
            expected_revision=found["revision"],
            answers={"way": "wait"},
        )
        self.assertEqual(read, len(self.world.asked), "the owner's answer waits for no site")
        self.assertEqual(stamp(NOW), self.held().checked.next_check_at)
        self.released()
        self.check(NOW)
        self.assertEqual("published", self.came_back()[0])
        action["when"] = {**PACKAGE, "at_least": "1"}
        _status, _code, said = self.refused(
            lambda: self.agent("apply_work_item_changes", AS_B, id=self.alpha, questions=[question])
        )
        self.assertIn("has come already", said)

    def test_a_block_reminds_of_the_condition(self) -> None:
        answer = self.agent(
            "apply_work_item_changes",
            AS_B,
            id=self.alpha,
            transition={"state": "blocked", "reason": "the vendor's build"},
        )
        said = answer["applied"]["transition"]["checkable"]
        for kind in conditions.names(conditions.DEFER):
            if conditions.KINDS[kind].usage:
                self.assertIn(kind, said)


class BackgroundTests(Outside):
    """The thread every process that runs the sweep starts, and the one that then checks."""

    def rounds(self, expect: Callable[[], bool]) -> list[str]:
        """Two processes' loops at a quick pace until `expect`, and what they reported."""

        said: list[str] = []
        with (
            mock.patch.object(housekeeping, "CONDITIONS_START_SECONDS", 0.0),
            mock.patch.object(housekeeping, "CONDITIONS_PAUSE_SECONDS", 0.01),
        ):
            loops = [housekeeping.start_condition_checks(said.append) for _ in range(2)]
            try:
                end = time.monotonic() + 20
                while not expect() and time.monotonic() < end:
                    time.sleep(0.01)
            finally:
                for loop in loops:
                    loop.stop()
        self.assertTrue(expect(), said)
        return said

    def test_one_process_at_a_time_reads_and_what_came_returns_the_work(self) -> None:
        self.defer()
        self.released()
        self.world.conn = None  # The threads read on connections of their own.
        at_once, most = 0, 0
        real = condition_checks.run_pass

        def counted(*given: Any, **more: Any) -> int:
            nonlocal at_once, most
            at_once += 1
            most = max(most, at_once)
            time.sleep(0.05)
            try:
                return real(*given, **more)
            finally:
                at_once -= 1

        with (
            mock.patch.object(leases, "utc_now", lambda: NOW + timedelta(hours=6)),
            mock.patch.object(condition_checks, "run_pass", counted),
        ):
            said = self.rounds(lambda: self.category(self.beta) == "ready")
        self.assertEqual(([], 1), (said, most))
        self.assertEqual(1, self.returns())

    def test_a_round_that_fails_is_said_once_and_the_next_still_runs(self) -> None:
        calls_made: list[int] = []

        def fails(*_given: object, **_more: object) -> int:
            calls_made.append(1)
            raise OSError("no store")

        with mock.patch.object(condition_checks, "run_pass", fails):
            said = self.rounds(lambda: len(calls_made) > 5)
        self.assertLessEqual(len(said), 2, "once for each of the two processes")
        self.assertIn("conditions were not checked", said[0])


class SkillTests(unittest.TestCase):
    def test_the_skill_lists_every_form_a_call_may_take_and_no_other(self) -> None:
        skill = Path(__file__).resolve().parents[1] / "server/skill/valkama/references/watches.md"
        text = skill.read_text(encoding="utf-8")
        table = text.split("## Setting a watch", 1)[1].split("\n\n`action`", 1)[0]
        _head, *rows = [line for line in table.splitlines() if line.startswith("| `")]
        self.assertEqual(
            [
                f"| `{name}` | {usage.fields} | {usage.holds} |"
                for name, usage in conditions.forms(conditions.WATCH)
            ],
            rows,
        )
        kinds = {name for name, _usage in conditions.forms(conditions.WATCH)}
        self.assertEqual({"script"}, set(conditions.names(conditions.WATCH)) - kinds)


class AnsweredTests(Outside):
    def test_an_answer_counts_from_when_the_wait_began(self) -> None:
        self.world.pages[f"{REPO}/issues/7"] = reply({"state": "open"})
        since = stamp(NOW).replace(":", "%3A")
        listed = f"{REPO}/issues/7/comments?since={since}&per_page=100&page=1"
        self.world.pages[listed] = reply([])
        self.defer({"on": "github", "repo": "octo/hello", "issue": 7, "awaits": "answered"})
        self.world.pages[listed] = reply([comment("ann", stamp(NOW + timedelta(minutes=3)))])
        self.check(NOW + timedelta(minutes=30))
        self.assertEqual("ann", self.came_back()[1]["by"])


if __name__ == "__main__":
    unittest.main()
