"""The bring-up `store.connect()` runs: a transaction that may change the schema.

A table rebuilt there drops its old copy, and while foreign keys are enforced that
drop deletes its rows and cascades into every table that references them. The
cases lay down a store at this build's schema with a row in such a table, widen
what the event table must hold, and look at the row after the next open.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import re
import sqlite3
import sys
import tempfile
import unittest
from collections.abc import Callable, Iterator
from pathlib import Path
from unittest import mock

from server import store, store_lock, store_shape, store_steps
from server.hooks import light
from server.planning import calls, decisions, model, service, words
from server.planning import store as planning_store

AGENT = calls.Identity(calls.CONFIRMED, calls.CLAUDE_PAIR, session_id="session-a")
#: An event action no build declares: added to `model.EVENT_ACTIONS` inside a case, it
#: is one the stored CHECK of `work_item_events` lacks, so the next open rebuilds it.
WIDENED = "widened_for_test"


class Harness(unittest.TestCase):
    """A store at this build's schema with one decision mark on one event."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)
        conn = store.connect()
        try:
            service.create_planning_space(conn, name="Alpha", key="ALPHA")
            conn.commit()
            with calls.bind(AGENT, "create_work_item"):
                created = service.create_work_item(conn, space="ALPHA", title="One table")
            conn.commit()
            cursor = conn.execute(
                "INSERT INTO work_item_events(work_item_id, action, detail, author, created_at,"
                " call_id) SELECT work_item_id, 'accepted', '', 'claude', created_at, call_id"
                " FROM work_item_events WHERE work_item_id = ? AND action = 'created'",
                (created["work_item_id"],),
            )
            self.event = int(cursor.lastrowid or 0)
            decisions.mark(conn, self.event, "proposed_goal", "accepted the goal")
            conn.commit()
        finally:
            conn.close()
        self.mark = (self.event, "proposed_goal", "accepted the goal")

    def marks(self, conn: sqlite3.Connection) -> list[tuple]:
        return [
            tuple(row) for row in conn.execute("SELECT event_id, point, what FROM agent_decisions")
        ]

    def events_definition(self, conn: sqlite3.Connection) -> str:
        return str(
            conn.execute(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'work_item_events'"
            ).fetchone()[0]
        )


def widened() -> contextlib.ExitStack:
    """`model.EVENT_ACTIONS` with one action more, and the CHECK text built from it."""

    actions = (*model.EVENT_ACTIONS, WIDENED)
    stack = contextlib.ExitStack()
    stack.enter_context(mock.patch.object(model, "EVENT_ACTIONS", actions))
    stack.enter_context(
        mock.patch.object(
            planning_store, "_EVENT_ACTION_SQL", ",".join(f"'{action}'" for action in actions)
        )
    )
    return stack


class WidenedEventsTests(Harness):
    def test_rebuilding_the_event_table_keeps_the_marks_on_its_events(self) -> None:
        with widened():
            conn = store.connect()
        self.addCleanup(conn.close)
        # The open did rebuild the table: its CHECK now holds the widened action.
        self.assertIn(f"'{WIDENED}'", self.events_definition(conn))
        self.assertEqual([self.mark], self.marks(conn))


@contextlib.contextmanager
def traced() -> Iterator[list[str]]:
    """Every statement the connections opened inside run, in order."""

    statements: list[str] = []
    real = sqlite3.connect

    def connect(*args: object, **kwargs: object) -> sqlite3.Connection:
        conn = real(*args, **kwargs)  # type: ignore[arg-type]
        conn.set_trace_callback(statements.append)
        return conn

    with mock.patch.object(sqlite3, "connect", connect):
        yield statements


@contextlib.contextmanager
def after_threads(step: Callable[[sqlite3.Connection], None]) -> Iterator[None]:
    """The bring-up with `step` run on its connection right after its thread step."""

    real = planning_store.migrate_threads

    def migrate_threads(conn: sqlite3.Connection) -> None:
        real(conn)
        step(conn)

    with mock.patch.object(planning_store, "migrate_threads", migrate_threads):
        yield


class ProcedureTests(Harness):
    def test_the_bring_up_runs_with_foreign_keys_off_and_returns_them_on(self) -> None:
        for case, widening in (("writes", widened), ("writes nothing", contextlib.ExitStack)):
            with self.subTest(case):
                seen: list[int] = []

                def look(conn: sqlite3.Connection, seen: list[int] = seen) -> None:
                    seen.append(conn.execute("PRAGMA foreign_keys").fetchone()[0])

                with widening(), after_threads(look):
                    conn = store.connect()
                try:
                    self.assertEqual([0], seen)
                    self.assertEqual(1, conn.execute("PRAGMA foreign_keys").fetchone()[0])
                finally:
                    conn.close()

    def test_a_bring_up_that_leaves_a_dangling_reference_is_refused_and_rolled_back(
        self,
    ) -> None:
        missing = self.event + 1000

        def dangle(conn: sqlite3.Connection) -> None:
            conn.execute(
                "INSERT INTO agent_decisions(event_id, point, what) VALUES(?, 'proposed_goal', 'x')",
                (missing,),
            )

        with (
            widened(),
            after_threads(dangle),
            self.assertRaises(store.DanglingReferenceError) as caught,
        ):
            store.connect()
        self.assertEqual(["agent_decisions"], caught.exception.tables)
        self.assertIn("agent_decisions", str(caught.exception))
        # Nothing of the open stands: neither the row nor the rebuilt table.
        conn = sqlite3.connect(f"file:{self.path}?mode=ro", uri=True)
        try:
            self.assertEqual([self.mark], self.marks(conn))
            self.assertNotIn(f"'{WIDENED}'", self.events_definition(conn))
        finally:
            conn.close()

    def test_only_an_open_that_writes_checks_the_foreign_keys(self) -> None:
        for case, widening, checks in (
            ("writes nothing", contextlib.ExitStack, 0),
            ("writes", widened, 1),
        ):
            with self.subTest(case), widening(), traced() as statements:
                store.connect().close()
            checked = [sql for sql in statements if "foreign_key_check" in sql.lower()]
            self.assertEqual(checks, len(checked), checked)

    def leave_a_mark(self, title: str) -> None:
        """Change an item as a hook does: its search row is marked and not read again."""

        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("UPDATE work_items SET title = ?", (title,))
            conn.commit()

    def found(self, conn: sqlite3.Connection, word: str) -> int:
        return conn.execute(
            f"SELECT COUNT(*) FROM {words.INDEX} WHERE {words.INDEX} MATCH ?", (word,)
        ).fetchone()[0]

    def test_an_open_reads_the_marks_left_for_its_search_without_checking_the_store(self) -> None:
        self.leave_a_mark("Renamed")
        with traced() as statements:
            conn = store.connect()
        self.addCleanup(conn.close)
        self.assertEqual([], [sql for sql in statements if "foreign_key_check" in sql.lower()])
        self.assertEqual((1, 0), (self.found(conn, "renamed"), self.found(conn, "table")))

    def test_the_marks_are_read_once_the_migration_lock_is_free(self) -> None:
        self.leave_a_mark("Renamed")
        free: list[bool] = []
        real = words.refresh

        def refresh(conn: sqlite3.Connection) -> None:
            with store_lock.migration_lock(self.path, timeout=0):
                free.append(True)
            real(conn)

        with mock.patch.object(words, "refresh", refresh):
            store.connect().close()
        self.assertEqual([True], free)

    def test_a_writer_at_work_leaves_the_marks_waiting_and_the_store_opens(self) -> None:
        self.leave_a_mark("Renamed")
        writer = sqlite3.connect(self.path, isolation_level=None)
        self.addCleanup(writer.close)
        real = words.refresh

        def refresh(conn: sqlite3.Connection) -> None:
            conn.execute("PRAGMA busy_timeout = 0")
            writer.execute("BEGIN IMMEDIATE")
            try:
                real(conn)
            finally:
                writer.execute("ROLLBACK")

        with mock.patch.object(words, "refresh", refresh):
            store.connect().close()
        with contextlib.closing(store.connect()) as conn:
            self.assertEqual(1, self.found(conn, "renamed"))

    def test_a_failed_schema_change_rolls_back_and_turns_foreign_keys_on(self) -> None:
        conn = sqlite3.connect(":memory:", isolation_level=None)
        self.addCleanup(conn.close)
        conn.execute("PRAGMA foreign_keys=ON")
        with self.assertRaisesRegex(RuntimeError, "step failed"), store.schema_change(conn):
            conn.execute("CREATE TABLE written (x)")
            raise RuntimeError("step failed")
        self.assertFalse(conn.in_transaction)
        self.assertEqual(1, conn.execute("PRAGMA foreign_keys").fetchone()[0])
        tables = conn.execute("SELECT name FROM sqlite_master WHERE name = 'written'").fetchall()
        self.assertEqual([], tables)

    def test_widening_on_a_connection_with_foreign_keys_on_is_refused(self) -> None:
        conn = store.connect()
        self.addCleanup(conn.close)
        with widened(), self.assertRaises(RuntimeError) as caught:
            planning_store.widen_event_actions(conn)
        self.assertIn("agent_decisions", str(caught.exception))
        conn.rollback()
        self.assertEqual([self.mark], self.marks(conn))
        self.assertNotIn(f"'{WIDENED}'", self.events_definition(conn))


class HolderTests(unittest.TestCase):
    """What a process that gave up on the migration lock says of the one that held it."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        self.record = Path(self.path + ".migration.holder")

    def refusal(self) -> str:
        with (
            self.assertRaises(store_lock.LockTimeoutError) as refused,
            store_lock.migration_lock(self.path, timeout=0),
        ):
            self.fail("the lock is held")
        message = str(refused.exception)
        self.assertTrue(message.startswith("timed out waiting for the store migration lock; "))
        return message.partition("; ")[2]

    def test_the_holder_is_named_with_the_time_and_its_record_goes_with_the_lock(self) -> None:
        with store_lock.migration_lock(self.path):
            self.assertRegex(
                self.refusal(),
                rf"^process {os.getpid()} of release \S.* has held it since"
                r" \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ \(\d+ s\)$",
            )
        self.assertFalse(self.record.exists())

    def test_a_damaged_or_abandoned_record_keeps_nobody_out(self) -> None:
        abandoned = {"pid": 1, "release": "former", "since": "2026-01-01T00:00:00Z"}
        for case, left in (
            ("damaged", b"0{not a record"),
            ("empty", b""),
            ("abandoned", b"0" + json.dumps(abandoned).encode() + b" " * 400),
        ):
            with self.subTest(case):
                self.record.write_bytes(left)
                with store_lock.migration_lock(self.path):
                    self.assertIn(f"process {os.getpid()} ", self.refusal())

    def test_an_abandoned_record_is_not_taken_for_the_process_holding_the_lock(self) -> None:
        # A release without the record holds the lock; a killed process left its own.
        abandoned = {"pid": 1, "release": "former", "since": "2026-01-01T00:00:00Z"}
        self.record.write_bytes(b"0" + json.dumps(abandoned).encode())
        with open(self.path + ".migration.lock", "a+b") as handle:
            self.assertTrue(store_lock.try_lock(handle))
            try:
                self.assertEqual("which process holds it is not known", self.refusal())
            finally:
                store_lock.unlock(handle)

    def test_a_record_that_cannot_be_written_keeps_nobody_out(self) -> None:
        self.record.mkdir()
        with store_lock.migration_lock(self.path):
            self.assertEqual("which process holds it is not known", self.refusal())


class JournalLimitTests(Harness):
    MB = 1024 * 1024

    def size(self) -> int:
        return os.path.getsize(self.path + "-wal")

    def test_the_journal_a_reader_let_grow_is_cut_back_and_an_ordinary_one_is_not(self) -> None:
        limit = 8 * self.MB
        with mock.patch.object(store_shape, "JOURNAL_LIMIT_BYTES", limit):
            conn = store.connect()
        self.addCleanup(conn.close)
        conn.execute("CREATE TABLE ballast (x BLOB)")

        def write(count: int, size: int) -> list[int]:
            sizes = []
            for _ in range(count):
                conn.execute("INSERT INTO ballast VALUES (zeroblob(?))", (size,))
                conn.commit()
                sizes.append(self.size())
            return sizes

        with contextlib.closing(sqlite3.connect(self.path, isolation_level=None)) as reader:
            reader.execute("BEGIN")
            reader.execute("SELECT COUNT(*) FROM ballast").fetchone()
            self.assertGreater(write(12, self.MB)[-1], limit + self.MB)
        # The first write finishes the checkpoint; the next starts the log over.
        self.assertEqual(limit, write(3, 10)[-1])
        # Ordinary writes, some of which start it over again, leave the file as it is.
        self.assertEqual({limit}, set(write(10, self.MB)))

    def test_every_connection_that_writes_limits_its_journal(self) -> None:
        store.connect().close()
        for name, opener in (
            ("the full open", store.connect),
            (
                "the light open of a hook",
                lambda: light.open_light(self.path, store.STORE_SCHEMA_VERSION),
            ),
        ):
            with self.subTest(name), contextlib.closing(opener()) as conn:
                limit = conn.execute("PRAGMA journal_size_limit").fetchone()[0]
                self.assertEqual(64 * self.MB, limit)


class SlowOpenTests(Harness):
    def said(self) -> str:
        with mock.patch.object(sys, "stderr", io.StringIO()) as stderr:
            store.connect().close()
        return stderr.getvalue()

    def test_a_step_of_an_open_that_takes_long_is_named_with_its_process(self) -> None:
        self.assertEqual("", self.said())
        with mock.patch.object(store_steps, "SLOW_SECONDS", 0.0), widened():
            said = self.said().splitlines()
        steps = [
            match[1]
            for line in said
            if (
                match := re.fullmatch(
                    r"valkama: opening the store: (.+) took [\d.]+ s \(process \d+\)", line
                )
            )
        ]
        self.assertEqual(len(said), len(steps), said)
        self.assertEqual(
            [
                "waiting for the migration lock",
                "reading what it needs and its recovery point",
                "the check of its references",
                "its schema steps",
                "reading changed items into its search",
            ],
            steps,
        )


#: A parent whose CHECK the rebuild widens, and a child that cascades from it.
PARENT = "CREATE TABLE parent(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('a')))"
CHILD = "CREATE TABLE child(parent_id INTEGER NOT NULL REFERENCES parent(id) ON DELETE CASCADE)"
WIDER_PARENT = (
    f"CREATE TABLE parent{planning_store.REPLACEMENT}"
    "(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('a','b')))"
)


class RebuildGuardTests(unittest.TestCase):
    def store(self, *, keys: bool, child: bool) -> sqlite3.Connection:
        conn = sqlite3.connect(":memory:", isolation_level=None)
        self.addCleanup(conn.close)
        conn.execute(f"PRAGMA foreign_keys={'ON' if keys else 'OFF'}")
        conn.execute(PARENT)
        conn.execute("CREATE INDEX parent_kind ON parent(kind)")
        conn.execute("INSERT INTO parent(id, kind) VALUES(1, 'a')")
        if child:
            conn.execute(CHILD)
            conn.execute("INSERT INTO child(parent_id) VALUES(1)")
        return conn

    def rebuild(self, conn: sqlite3.Connection) -> list[str]:
        return planning_store.rebuild_table(conn, "parent", WIDER_PARENT, "SELECT * FROM parent")

    def definition(self, conn: sqlite3.Connection) -> str:
        return str(
            conn.execute("SELECT sql FROM sqlite_master WHERE name = 'parent'").fetchone()[0]
        )

    def test_a_referenced_table_is_refused_while_foreign_keys_are_on(self) -> None:
        conn = self.store(keys=True, child=True)
        catalog = conn.execute("SELECT type, name, sql FROM sqlite_master").fetchall()
        changes = conn.total_changes
        with self.assertRaises(RuntimeError) as caught:
            self.rebuild(conn)
        self.assertIn("rebuilding parent with foreign keys on", str(caught.exception))
        self.assertIn("child", str(caught.exception))
        # Refused before its first statement: the catalog and every row as they were.
        self.assertEqual(
            catalog, conn.execute("SELECT type, name, sql FROM sqlite_master").fetchall()
        )
        self.assertEqual(changes, conn.total_changes)
        self.assertEqual([(1,)], conn.execute("SELECT parent_id FROM child").fetchall())

    def test_a_referenced_table_is_rebuilt_with_foreign_keys_off(self) -> None:
        conn = self.store(keys=False, child=True)
        self.assertEqual(["parent_kind"], self.rebuild(conn))
        self.assertIn("'b'", self.definition(conn))
        self.assertEqual([(1, "a")], conn.execute("SELECT * FROM parent").fetchall())
        self.assertEqual([(1,)], conn.execute("SELECT parent_id FROM child").fetchall())

    def test_a_table_nothing_references_is_rebuilt_with_foreign_keys_on(self) -> None:
        conn = self.store(keys=True, child=False)
        self.assertEqual(["parent_kind"], self.rebuild(conn))
        self.assertIn("'b'", self.definition(conn))
        self.assertEqual([(1, "a")], conn.execute("SELECT * FROM parent").fetchall())


if __name__ == "__main__":
    unittest.main()
