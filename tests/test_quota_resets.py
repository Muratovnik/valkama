"""The reset of a quota window a session is told: its own account's, or why it is not known.

The rule, stated from what a session needs: it runs under one account, so the reset of another
account's window, however new its reading, is a wrong answer, and none is better. Every id and
time is invented.
"""

from __future__ import annotations

import datetime as dt

from server.quota import resets
from tests.test_quota_seats import (
    ACCOUNT_A,
    ORGANIZATION,
    OTHER,
    OTHER_SESSION,
    SEAT_A,
    SEAT_B,
    SESSION,
    WEEK_A,
    WEEK_B,
    _Seats,
)

AT = dt.datetime(2030, 3, 4, 12, tzinfo=dt.UTC)


class ResetTests(_Seats):
    def reset(self, window: str = "five_hour") -> resets.Reset | str:
        return resets.of_session(self.conn, SESSION, window, AT)

    def test_its_own_reading_names_the_account_however_new_another_ones_is(self) -> None:
        self.working(OTHER_SESSION, OTHER, "2030-03-04T00:00:00Z")
        self.sample(
            "2030-03-04T10:00:00Z", SEAT_A, kind="five_hour", resets_at="2030-03-04T13:00:00Z"
        )
        self.sample("2030-03-04T10:00:00Z", SEAT_A, resets_at=WEEK_A)
        self.sample(
            "2030-03-04T11:59:00Z",
            SEAT_B,
            session=OTHER_SESSION,
            kind="five_hour",
            resets_at="2030-03-04T16:00:00Z",
        )
        self.sample("2030-03-04T11:59:00Z", SEAT_B, session=OTHER_SESSION, resets_at=WEEK_B)
        self.assertEqual(resets.Reset("org-1", "2030-03-04T13:00:00.000Z"), self.reset())
        self.assertEqual(resets.Reset("org-1", "2030-03-08T09:00:00.000Z"), self.reset("week"))

    def test_a_newer_reading_of_the_same_account_by_another_session_is_taken(self) -> None:
        self.working(OTHER_SESSION, ORGANIZATION, "2030-03-04T00:00:00Z")
        self.sample(
            "2030-03-04T06:00:00Z", SEAT_A, kind="five_hour", resets_at="2030-03-04T10:00:00Z"
        )
        self.sample(
            "2030-03-04T11:00:00Z",
            SEAT_A,
            session=OTHER_SESSION,
            kind="five_hour",
            resets_at="2030-03-04T15:00:00Z",
        )
        self.assertEqual(resets.Reset("org-1", "2030-03-04T15:00:00.000Z"), self.reset())

    def test_after_a_change_of_login_its_old_reading_names_nothing(self) -> None:
        self.sample(
            "2030-03-04T06:00:00Z", SEAT_A, kind="five_hour", resets_at="2030-03-04T13:00:00Z"
        )
        self.working(SESSION, OTHER, "2030-03-04T08:00:00Z")
        self.assertIn("no quota reading of the last week", str(self.reset()))
        self.poll(
            "2030-03-04T09:00:00Z",
            SEAT_B,
            organization=OTHER,
            kind="five_hour",
            resets_at="2030-03-04T14:00:00Z",
        )
        self.assertEqual(resets.Reset("org-2", "2030-03-04T14:00:00.000Z"), self.reset())

    def test_an_organization_with_two_accounts_names_neither(self) -> None:
        for seat, account in ((SEAT_A, ACCOUNT_A), (SEAT_B, "account-b")):
            self.poll(
                "2030-03-04T09:00:00Z",
                seat,
                account=account,
                kind="five_hour",
                resets_at="2030-03-04T14:00:00Z",
            )
        self.assertIn("has 2 accounts", str(self.reset()))

    def test_a_session_the_store_knows_nothing_of_is_told_so(self) -> None:
        self.poll(
            "2030-03-04T09:00:00Z", SEAT_A, kind="five_hour", resets_at="2030-03-04T14:00:00Z"
        )
        self.assertIn(
            "does not know which account",
            str(resets.of_session(self.conn, "nobody", "five_hour", AT)),
        )

    def test_an_account_with_no_reading_of_that_window_says_so(self) -> None:
        self.sample("2030-03-04T10:00:00Z", SEAT_A, resets_at=WEEK_A)
        self.assertIn("no reading of this session's account", str(self.reset()))
