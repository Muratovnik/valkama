"""One answer serves every stream that follows the same key, and never an older store's."""

from __future__ import annotations

import sqlite3
import tempfile
import threading
import time
import unittest
from contextlib import AbstractContextManager, closing
from pathlib import Path
from unittest import mock

from server.shared_reads import Answer, SharedRead, SharedReads


class SharedReadsTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "store.sqlite3"
        self.write("CREATE TABLE said(word TEXT)")
        self.write("INSERT INTO said VALUES ('one')")
        self.reads = SharedReads()
        self.opened = 0
        self.computed = 0

    def write(self, statement: str) -> None:
        with closing(sqlite3.connect(self.path)) as conn:
            conn.execute(statement)
            conn.commit()

    def connect(self) -> sqlite3.Connection:
        self.opened += 1
        return sqlite3.connect(self.path, check_same_thread=False)

    def follow(
        self, seed: Answer[list[str]] | None = None
    ) -> AbstractContextManager[SharedRead[list[str]]]:
        return self.reads.follow("board", self.connect, seed)

    def compute(self, conn: sqlite3.Connection, last: list[str] | None) -> list[str]:
        self.computed += 1
        found = [str(row[0]) for row in conn.execute("SELECT word FROM said")]
        return last if last == found else found

    def test_two_followers_share_one_connection_and_one_answer_for_each_commit(self) -> None:
        with (
            self.follow() as first,
            self.follow() as second,
        ):
            self.assertEqual(["one"], first.read(self.compute, max_age=60).value)
            self.assertEqual(["one"], second.read(self.compute, max_age=60).value)
            self.assertEqual((1, 1), (self.opened, self.computed))
            self.write("UPDATE said SET word = 'two'")
            self.assertEqual(["two"], second.read(self.compute, max_age=60).value)
            self.assertEqual(["two"], first.read(self.compute, max_age=60).value)
            self.assertEqual((1, 2), (self.opened, self.computed))

    def test_followers_in_threads_wait_for_one_computation(self) -> None:
        together = threading.Barrier(4)
        found: list[list[str]] = []

        def page() -> None:
            with self.follow() as read:
                together.wait(5)
                found.append(read.read(self.compute, max_age=60).value)
                together.wait(5)

        threads = [threading.Thread(target=page) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(10)
        self.assertEqual(([["one"]] * 4, 1, 1), (found, self.opened, self.computed))

    def test_an_answer_that_still_holds_keeps_its_age_until_it_is_too_old(self) -> None:
        now = [100.0]
        with (
            mock.patch.object(time, "monotonic", side_effect=lambda: now[0]),
            self.follow() as read,
        ):
            first = read.read(self.compute, max_age=60)
            now[0] = 130.0
            self.write("CREATE TABLE unrelated(word TEXT)")
            self.assertIs(first, read.read(self.compute, max_age=60))
            self.assertEqual(2, self.computed, "a commit is looked at, whatever it wrote")
            now[0] = 160.0
            again = read.read(self.compute, max_age=60)
            self.assertEqual((3, 160.0), (self.computed, again.built))

    def test_what_changed_beside_the_store_is_looked_at(self) -> None:
        with self.follow() as read:
            read.read(self.compute, max_age=60, beside="before")
            read.read(self.compute, max_age=60, beside="before")
            self.assertEqual(1, self.computed)
            read.read(self.compute, max_age=60, beside="after")
            self.assertEqual(2, self.computed)

    def test_a_request_shares_only_an_answer_begun_after_it_asked(self) -> None:
        reading, go_on = threading.Event(), threading.Event()
        found: dict[str, list[str]] = {}

        def slow(conn: sqlite3.Connection, last: list[str] | None) -> list[str]:
            answer = self.compute(conn, last)
            reading.set()
            go_on.wait(5)
            return answer

        def ask(name: str) -> None:
            with self.follow() as read:
                found[name] = read.read(slow, max_age=0).value

        first = threading.Thread(target=ask, args=("first",))
        first.start()
        self.assertTrue(reading.wait(5))
        # Committed after the first one read: whoever asks from now on must see it.
        self.write("UPDATE said SET word = 'two'")
        later = [threading.Thread(target=ask, args=(f"later {n}",)) for n in range(3)]
        asked = threading.Semaphore(0)
        clock = time.monotonic

        def counted() -> float:
            if threading.current_thread() in later:
                asked.release()
            return clock()

        with mock.patch.object(time, "monotonic", counted):
            for thread in later:
                thread.start()
            for _ in later:
                self.assertTrue(asked.acquire(timeout=5))
            go_on.set()
            for thread in (first, *later):
                thread.join(10)
        self.assertEqual(["one"], found.pop("first"))
        self.assertEqual({f"later {n}": ["two"] for n in range(3)}, found)
        self.assertEqual(2, self.computed)

    def test_the_last_follower_closes_the_connection(self) -> None:
        with self.follow() as read:
            with self.follow():
                read.read(self.compute, max_age=60)
            read.read(self.compute, max_age=60)
        self.path.unlink()  # Windows refuses this while a connection holds the file.
        self.write("CREATE TABLE said(word TEXT)")
        with self.follow() as read:
            self.assertEqual([], read.read(self.compute, max_age=60).value)

    def test_a_seed_is_checked_against_the_store_before_it_answers(self) -> None:
        seed = Answer(["one"], time.monotonic())
        with self.follow(seed) as read:
            self.assertIs(seed, read.read(self.compute, max_age=60))
            self.assertEqual(1, self.computed)


if __name__ == "__main__":
    unittest.main()
