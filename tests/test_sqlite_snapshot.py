"""Transaction boundaries for standalone and caller-owned SQLite writes."""

from __future__ import annotations

import sqlite3
import unittest

from server.sqlite_snapshot import atomic_write, immediate_write, write_transaction


class WriteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = sqlite3.connect(":memory:", isolation_level=None)
        self.addCleanup(self.conn.close)
        self.conn.execute("CREATE TABLE entries (id INTEGER PRIMARY KEY)")

    def add(self, value: int) -> None:
        self.conn.execute("INSERT INTO entries VALUES (?)", (value,))

    def entries(self) -> list[int]:
        return [row[0] for row in self.conn.execute("SELECT id FROM entries ORDER BY id")]

    def test_nested_refusal_discards_only_the_innermost_writes(self) -> None:
        with write_transaction(self.conn):
            self.add(1)
            with write_transaction(self.conn):
                self.add(2)
                with self.assertRaises(sqlite3.IntegrityError), write_transaction(self.conn):
                    self.add(3)
                    self.add(1)
                self.assertTrue(self.conn.in_transaction)
                self.assertEqual(self.entries(), [1, 2])
            self.add(4)
        self.assertFalse(self.conn.in_transaction)
        self.assertEqual(self.entries(), [1, 2, 4])

    def test_outer_failure_undoes_successful_inner_writes(self) -> None:
        with self.assertRaises(KeyboardInterrupt), write_transaction(self.conn):
            with write_transaction(self.conn):
                self.add(1)
            raise KeyboardInterrupt
        self.assertFalse(self.conn.in_transaction)
        self.assertEqual(self.entries(), [])

    def test_batch_leaves_final_decision_to_the_caller(self) -> None:
        with atomic_write(self.conn):
            self.add(1)
        self.assertTrue(self.conn.in_transaction)
        with self.assertRaises(sqlite3.OperationalError), immediate_write(self.conn):
            self.fail("a durable write cannot borrow the batch transaction")
        self.assertEqual(self.entries(), [1])
        self.conn.rollback()
        self.assertEqual(self.entries(), [])

    def test_explicit_transactions_end_even_with_driver_autocommit_enabled(self) -> None:
        self.conn.autocommit = True
        with write_transaction(self.conn):
            self.add(1)
        self.assertFalse(self.conn.in_transaction)
        with self.assertRaises(sqlite3.IntegrityError), write_transaction(self.conn):
            self.add(2)
            self.add(1)
        self.assertFalse(self.conn.in_transaction)
        self.assertEqual(self.entries(), [1])
