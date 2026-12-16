"""Stored timestamps and hook times must agree with SQLite's lexical order."""

import sqlite3
import unittest
from contextlib import closing
from datetime import UTC, datetime, timedelta, timezone

from server import utc, utc_time


class StoredTimeTest(unittest.TestCase):
    def test_preserve_each_precision_across_midnight(self) -> None:
        stamp = datetime(2030, 1, 1, 1, 0, 0, 123999, timezone(timedelta(hours=2)))
        self.assertEqual(utc.seconds(stamp), "2029-12-31T23:00:00Z")
        self.assertEqual(utc.milliseconds(stamp), "2029-12-31T23:00:00.123Z")
        self.assertEqual(utc.microseconds(stamp), "2029-12-31T23:00:00.123999Z")
        self.assertEqual(utc.auto(stamp), "2029-12-31T23:00:00.123999Z")
        whole = stamp.replace(microsecond=0)
        self.assertEqual(utc.auto(whole), "2029-12-31T23:00:00Z")
        self.assertEqual(utc.microseconds(whole), "2029-12-31T23:00:00.000000Z")

    def test_sql_event_cutoff_matches_hook_precision(self) -> None:
        event = utc_time.timestamp(1_999_999_999)
        self.assertEqual(event, "1970-01-01T00:00:01.999Z")
        with closing(sqlite3.connect(":memory:")) as conn:
            query = f"SELECT ? >= strftime('{utc_time.SQL_MILLISECONDS}', ?)"
            for bound, included in [(1, True), (1.999, True), (2, False)]:
                cutoff = utc.milliseconds(datetime.fromtimestamp(bound, UTC))
                self.assertEqual(conn.execute(query, (event, cutoff)).fetchone(), (included,))
