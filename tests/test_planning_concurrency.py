"""What two agents on one store do to each other.

Every write verb in the Planning domain reads an item, decides from what it
read, and writes once. Those are separate statements, so every test here drives
the gap between them: a decision that was true when it was made, acted on after
somebody else has already acted. The verbs take the write lock before they read,
which closes that gap; the tests that hand a verb a stale row prove the guarded
write that still refuses one, and the rest prove the lock comes first.

The rest of the Planning tests share a single connection and run in order, which
is why none of them could see this. A claim is promised to be atomic and to fail
naming the holder, so the promise needs a test that actually has two callers.

A refused write leaves its connection inside the transaction SQLite opened for
it, exactly as it would on a live surface, and every test rolls that back the
way the surface's error path does — opening another connection while it is held
would fail on the lock rather than on the thing under test.
"""

from __future__ import annotations

import functools
import os
import sqlite3
import tempfile
import threading
import unittest
from collections.abc import Callable
from unittest import mock

from server import mcp_surface, sqlite_snapshot, store
from server.planning import api as planning_api
from server.planning import calls, model, read_model, service
from server.planning import store as planning_store

#: Accepted work, in the ready state the take-next queue gives work from.
READY = {"state": "ready", "acceptance": "assignment"}


class PlanningConcurrencyTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = self.open()
        self.space = service.create_planning_space(self.conn, name="Quality Assurance")
        self.conn.commit()

    def open(self) -> sqlite3.Connection:
        """A second caller — its own connection, like the real ones.

        The HTTP surface opens one per request and an MCP session holds its own
        for as long as it lives, so two callers never share a transaction.
        """

        conn = store.connect()
        self.addCleanup(conn.close)
        return conn

    def item(self, title: str, **kwargs) -> dict:
        created = service.create_work_item(
            self.conn, space=self.space["key"], title=title, author="tester", **kwargs
        )
        self.conn.commit()
        return created

    def holder(self, reference: str) -> str:
        return str(service.get_work_item(self.conn, reference)["claim_ref"])

    def events(self, action: str) -> int:
        row = self.conn.execute(
            "SELECT COUNT(*) FROM work_item_events WHERE action = ?", (action,)
        ).fetchone()
        return int(row[0])

    # -- waiting for a turn to write -----------------------------------------

    def link_and_comment(self) -> dict:
        """One MCP call that links two items and comments, answered as a client gets it."""

        return mcp_surface._tool_answer(
            self.conn,
            {
                "name": "apply_work_item_changes",
                "arguments": {
                    "id": "QA-1",
                    "links": [{"other": "QA-2", "kind": "relates-to"}],
                    "comment": {"body": "Linked"},
                },
            },
            None,
            mcp_surface._Client(),
            via_tunnel=False,
        )

    def test_a_call_takes_the_moment_between_two_writes_of_a_busy_writer(self) -> None:
        """A script writing back to back frees the lock for milliseconds at a time.

        SQLite's own wait soon looks only every 100 ms and can miss each of those
        moments, so the call looks for itself, a few milliseconds apart.
        """

        self.item("Source")
        self.item("Target")
        rival = self.open()
        rival.execute("BEGIN IMMEDIATE")
        looks: list[float] = []

        def paused(seconds: float) -> None:
            looks.append(seconds)
            if len(looks) == 3:
                rival.rollback()

        self.conn.execute("PRAGMA busy_timeout = 1000")
        with mock.patch.object(sqlite_snapshot.time, "sleep", paused):
            answer = self.link_and_comment()
        self.assertFalse(answer["isError"], answer)
        self.assertEqual(3, len(looks))
        self.assertLess(max(looks), 0.02)
        self.assertEqual(1000, self.conn.execute("PRAGMA busy_timeout").fetchone()[0])

    def test_a_call_that_waited_out_its_turn_is_refused_in_words_and_can_be_repeated(self) -> None:
        self.item("Source")
        self.item("Target")
        rival = self.open()
        rival.execute("BEGIN IMMEDIATE")
        self.conn.execute("PRAGMA busy_timeout = 30")
        refused = self.link_and_comment()
        rival.rollback()
        self.assertTrue(refused["isError"])
        self.assertEqual("store_busy", refused["structuredContent"]["error"]["code"])
        self.assertIn("send the same call again", refused["structuredContent"]["error"]["message"])
        for table in ("work_item_links", "work_item_comments"):
            written = self.conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            self.assertEqual(0, written, table)
        self.assertFalse(self.link_and_comment()["isError"])

    # -- the claim itself ----------------------------------------------------

    def test_a_claim_decided_from_a_stale_row_is_refused_naming_the_holder(self) -> None:
        self.item("Land the guarded write")
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        second = self.open()
        service.claim_work_item(second, "QA-1", author="agent-two")
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            with self.assertRaisesRegex(model.PlanningError, "already held by agent-two"):
                service.claim_work_item(first, "QA-1", author="agent-one")
        first.rollback()
        self.assertEqual("agent-two", self.holder("QA-1"))
        self.assertEqual(1, self.events("claimed"))

    def test_two_connections_racing_one_item_produce_one_holder(self) -> None:
        """The reproduction the review ran, kept as a test.

        It used to hold both callers at their read until both had read, which is
        the interleaving that let two agents both see an unheld item. A claim now
        reads under the lock it writes with, so that interleaving cannot happen:
        the second caller, arriving while the first is reading, cannot start, and
        once the first has committed it reads the holder and is refused by name.
        The second caller is driven from the first one's read, not from a thread,
        so the order does not depend on the scheduler.
        """

        self.item("Contested")
        first = self.open()
        second = self.open()
        second.execute("PRAGMA busy_timeout=0")
        during_read: list[str] = []

        def arrive(sql: str) -> None:
            if during_read or "FROM work_items" not in sql:
                return
            try:
                service.claim_work_item(second, "QA-1", author="agent-two")
                during_read.append("claimed")
            except sqlite3.OperationalError as locked:
                during_read.append(str(locked))
            second.rollback()

        first.set_trace_callback(arrive)
        claimed = service.claim_work_item(first, "QA-1", author="agent-one")
        first.set_trace_callback(None)
        first.commit()
        self.assertEqual(["database is locked"], during_read)
        self.assertEqual("agent-one", claimed["claim_ref"])
        with self.assertRaisesRegex(model.PlanningError, "already held by agent-one"):
            service.claim_work_item(second, "QA-1", author="agent-two")
        second.rollback()
        self.assertEqual("agent-one", self.holder("QA-1"))
        self.assertEqual(1, self.events("claimed"))

    def test_losing_the_race_to_your_own_earlier_claim_is_not_a_refusal(self) -> None:
        """A retry that already succeeded is answered with the item, not a conflict.

        The same agent asking twice — a retried request, a resent tool call — is
        asking for a state that already holds, and reporting a race there would
        punish it for having won.
        """

        self.item("Idempotent")
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        second = self.open()
        service.claim_work_item(second, "QA-1", author="agent-one")
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            answered = service.claim_work_item(first, "QA-1", author="agent-one")
        first.rollback()
        self.assertEqual("agent-one", answered["claim_ref"])
        self.assertEqual(1, self.events("claimed"))

    def test_a_release_decided_from_a_stale_row_reports_the_conflict(self) -> None:
        self.item("Released twice")
        service.claim_work_item(self.conn, "QA-1", author="agent-one")
        self.conn.commit()
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        second = self.open()
        service.claim_work_item(second, "QA-1", author="agent-one", release=True)
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            with self.assertRaises(model.RevisionConflictError):
                service.claim_work_item(first, "QA-1", author="agent-one", release=True)
        first.rollback()

    # -- the other verbs, which share the one guarded write ------------------

    def test_a_checklist_step_claim_decided_from_a_stale_row_is_refused(self) -> None:
        self.item("Split work")
        service.set_checklist(self.conn, "QA-1", ["read", "write"], author="tester")
        self.conn.commit()
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        step = model.checklist(stale["checklist"])[0]["id"]
        second = self.open()
        service.claim_checklist_item(second, "QA-1", step, author="agent-two")
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            with self.assertRaises(model.RevisionConflictError):
                service.claim_checklist_item(first, "QA-1", step, author="agent-one")
        first.rollback()
        steps = service.get_work_item(self.conn, "QA-1")["checklist"]
        self.assertEqual(["agent-two", ""], [entry["claimed_by"] for entry in steps])

    def test_a_tick_decided_from_a_stale_row_does_not_overwrite_the_other_step(self) -> None:
        """Two agents ticking two different steps of one item.

        The checklist is one column, so a stale write here would not merely lose
        a race — it would write back a whole checklist that never had the other
        agent's step ticked at all.
        """

        self.item("Two steps")
        service.set_checklist(self.conn, "QA-1", ["read", "write"], author="tester")
        self.conn.commit()
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        steps = model.checklist(stale["checklist"])
        second = self.open()
        service.tick_checklist_item(second, "QA-1", steps[1]["id"], author="agent-two")
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            with self.assertRaises(model.RevisionConflictError):
                service.tick_checklist_item(first, "QA-1", steps[0]["id"], author="agent-one")
        first.rollback()
        done = [entry["done"] for entry in service.get_work_item(self.conn, "QA-1")["checklist"]]
        self.assertEqual([False, True], done)

    def test_a_transition_decided_from_a_stale_row_is_refused(self) -> None:
        self.item("Moved twice")
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        second = self.open()
        service.claim_work_item(second, "QA-1", author="agent-two")
        service.transition_work_item(
            second, "QA-1", "dev", author="agent-two", acceptance="assignment"
        )
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            with self.assertRaises(model.RevisionConflictError):
                service.transition_work_item(
                    first, "QA-1", "ready", author="agent-one", acceptance="assignment"
                )
        first.rollback()
        self.assertEqual("dev", service.get_work_item(self.conn, "QA-1")["state"]["key"])

    def test_an_edit_decided_from_a_stale_row_is_refused(self) -> None:
        self.item("Retitled twice")
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        second = self.open()
        service.update_work_item(second, "QA-1", title="Named by two", author="agent-two")
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            with self.assertRaises(model.RevisionConflictError):
                service.update_work_item(first, "QA-1", title="Named by one", author="agent-one")
        first.rollback()
        self.assertEqual("Named by two", service.get_work_item(self.conn, "QA-1")["title"])

    def test_a_write_whose_item_was_deleted_says_so(self) -> None:
        self.item("Gone")
        first = self.open()
        stale = read_model.item_row(first, "QA-1")
        second = self.open()
        service.delete_work_item(second, "QA-1")
        second.commit()
        with mock.patch.object(read_model, "item_row", return_value=stale):
            with self.assertRaisesRegex(model.PlanningError, "deleted"):
                service.claim_work_item(first, "QA-1", author="agent-one")
        first.rollback()

    # -- the take-next queue ------------------------------------------------

    def race_the_queue(self, window: str, ready: int) -> dict[str, str | None]:
        """What each of two agents was handed when one claims inside the queue's `window`.

        `agent-two` takes the next task from the queue; `agent-one` claims the task
        the queue is about to give, by its number, at one of the queue's three
        gaps: right after choosing it (`chosen`), right after reading its row for
        the write (`read`), or just before writing it (`write`). The claim is made
        from the queue's own call, so the order does not depend on the scheduler,
        and on a connection that does not wait for the lock. A claim the queue's
        lock keeps out is made again once the queue has committed, the way an
        agent asks again, now from the queue as well. The answer maps each agent to
        the item it was handed, or None.
        """

        for index in range(ready):
            self.item(f"Task {index + 1}", priority="urgent", **READY)
        queue = self.open()
        rival = self.open()
        rival.execute("PRAGMA busy_timeout=0")
        handed: dict[str, str | None] = {}

        def claim_inside(identity: str) -> None:
            if "agent-one" in handed:
                return
            try:
                claimed = service.claim_work_item(rival, identity, author="agent-one")
                rival.commit()
                handed["agent-one"] = str(claimed["work_item_id"])
            except sqlite3.OperationalError:
                rival.rollback()
                handed["agent-one"] = None

        next_given = service._next_given
        item_by_id = read_model.item_by_id
        write = service._write

        def after_choosing(conn: sqlite3.Connection, scope: service._QueueScope) -> str | None:
            chosen = next_given(conn, scope)
            if conn is queue and chosen is not None:
                claim_inside(chosen)
            return chosen

        def after_reading(conn: sqlite3.Connection, identity: str) -> sqlite3.Row:
            row = item_by_id(conn, identity)
            if conn is queue:
                claim_inside(identity)
            return row

        def before_writing(
            conn: sqlite3.Connection,
            row: sqlite3.Row,
            updates: list[str],
            parameters: list[object],
        ) -> None:
            if conn is queue:
                claim_inside(str(row["work_item_id"]))
            write(conn, row, updates, parameters)

        gaps: dict[str, tuple[object, str, Callable[..., object]]] = {
            "chosen": (service, "_next_given", after_choosing),
            "read": (read_model, "item_by_id", after_reading),
            "write": (service, "_write", before_writing),
        }
        owner, name, patched = gaps[window]
        with mock.patch.object(owner, name, patched):
            taken = service.claim_ready_work_item(
                queue, space=self.space["key"], author="agent-two"
            )
        queue.commit()
        handed["agent-two"] = None if taken is None else str(taken["work_item_id"])
        if handed["agent-one"] is None:
            again = service.claim_ready_work_item(
                rival, space=self.space["key"], author="agent-one"
            )
            rival.commit()
            handed["agent-one"] = None if again is None else str(again["work_item_id"])
        return handed

    def test_the_queue_never_hands_out_a_task_claimed_inside_its_call(self) -> None:
        """Two agents and two tasks end with one task each, whichever gap the claim hits.

        The queue chose its task, then read it, then wrote it. A claim that landed
        right after the choice was read back as the task's state, and the queue's
        write, naming that fresh revision, put its own holder over the claim: both
        agents were handed the same task and the other one stayed free.
        """

        for window in ("chosen", "read", "write"):
            with self.subTest(window=window):
                self.setUp()
                handed = self.race_the_queue(window, ready=2)
                self.assertEqual(
                    2,
                    len({identity for identity in handed.values() if identity is not None}),
                    f"each agent is handed a task of its own: {handed}",
                )
                for agent, identity in handed.items():
                    self.assertEqual(
                        agent, self.holder(str(identity)), f"{agent} still holds what it was handed"
                    )
                self.assertEqual(2, self.events("claimed"))

    def test_the_queue_answers_nothing_when_its_one_task_is_claimed_inside_its_call(
        self,
    ) -> None:
        for window in ("chosen", "read", "write"):
            with self.subTest(window=window):
                self.setUp()
                handed = self.race_the_queue(window, ready=1)
                given = [identity for identity in handed.values() if identity is not None]
                self.assertEqual(1, len(given), f"one agent is handed the task: {handed}")
                holder = next(agent for agent, identity in handed.items() if identity is not None)
                self.assertEqual(holder, self.holder("QA-1"))
                self.assertEqual(1, self.events("claimed"))

    def test_the_queue_reports_the_race_it_keeps_losing(self) -> None:
        """A caller that can never win is told so, rather than looped on.

        The refusal is injected here because the point is the bound: a caller
        inside its own older transaction would keep being offered the same item
        forever, and the attempts have to end somewhere.
        """

        self.item("Only one", **READY)
        queue = self.open()

        def always_refuse(
            conn: sqlite3.Connection,
            row: sqlite3.Row,
            updates: list[str],
            parameters: list[object],
        ) -> None:
            del conn, updates, parameters
            raise model.RevisionConflictError(int(row["revision"]), int(row["revision"]) + 1)

        with mock.patch.object(service, "_write", always_refuse):
            with self.assertRaises(model.RevisionConflictError):
                service.claim_ready_work_item(queue, space=self.space["key"], author="agent-two")
        queue.rollback()
        self.assertEqual("", self.holder("QA-1"))

    def test_an_empty_queue_still_answers_with_nothing(self) -> None:
        self.assertIsNone(
            service.claim_ready_work_item(self.conn, space=self.space["key"], author="agent-two")
        )


class ReadThenWriteTests(unittest.TestCase):
    """A number, a key or a call row decided before the write lock is held.

    Each test puts another writer's whole commit into the one gap a real pair of
    agents can hit: `set_trace_callback` runs when SQLite starts a statement and
    before that statement takes any lock, so the other writer lands between what
    the caller read and what it writes, every time rather than now and then. A
    writer the caller already locks out is refused at once and retried after the
    caller commits, which is the correct outcome of a write that holds its lock
    before it reads.
    """

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = self.open()
        self.other = self.open()
        self.other.execute("PRAGMA busy_timeout=0")
        self.space = service.create_planning_space(self.conn, name="Quality Assurance")
        self.conn.commit()

    def open(self) -> sqlite3.Connection:
        conn = store.connect()
        self.addCleanup(conn.close)
        return conn

    def before(self, statement: str, other_write: Callable[[], object]) -> list[bool]:
        """Run `other_write` on `self.other` the first time `self.conn` starts `statement`.

        The list says whether it landed: empty until the statement started, then
        one entry, false when the caller's lock kept the other writer out.
        """

        landed: list[bool] = []

        def race(sql: str) -> None:
            if landed or statement not in sql:
                return
            try:
                other_write()
                self.other.commit()
                landed.append(True)
            except sqlite3.OperationalError:
                self.other.rollback()
                landed.append(False)

        self.conn.set_trace_callback(race)
        self.addCleanup(self.conn.set_trace_callback, None)
        return landed

    def test_a_number_read_before_another_writer_commits_is_not_handed_out_twice(self) -> None:
        """The counter adds to what the space holds when it writes, not to what it read.

        A creation takes the write lock before it reads anything, so it no longer
        reaches the counter unlocked; the counter is driven alone here, outside any
        lock, because a writer that reaches it so must still not take a number twice.
        """

        def other_create() -> None:
            service.create_work_item(self.other, space=self.space["key"], title="Theirs")

        landed = self.before("UPDATE planning_spaces", other_create)
        mine = planning_store.next_number(self.conn, str(self.space["planning_space_id"]))
        self.conn.commit()
        self.conn.set_trace_callback(None)
        self.assertEqual([True], landed)
        self.assertEqual(2, mine)
        self.assertEqual(
            {1: "Theirs"},
            {
                row["number"]: row["title"]
                for row in self.conn.execute("SELECT number, title FROM work_items")
            },
        )
        self.assertEqual(
            3,
            self.conn.execute(
                "SELECT next_number FROM planning_spaces WHERE key = ?", (self.space["key"],)
            ).fetchone()[0],
        )

    def test_four_writers_creating_at_once_take_every_number_once(self) -> None:
        """The reproduction the review ran: four agents, thirty items each, no retry."""

        start = threading.Barrier(4)
        failures: list[str] = []
        lock = threading.Lock()

        def agent() -> None:
            conn = sqlite3.connect(self.path, timeout=30)
            conn.row_factory = sqlite3.Row
            try:
                start.wait()
                for index in range(30):
                    service.create_work_item(conn, space=self.space["key"], title=f"Item {index}")
                    conn.commit()
            except sqlite3.Error as error:
                with lock:
                    failures.append(f"{type(error).__name__}: {error}")
            finally:
                conn.close()

        threads = [threading.Thread(target=agent) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual([], failures)
        numbers = [row[0] for row in self.conn.execute("SELECT number FROM work_items")]
        self.assertEqual(list(range(1, 121)), sorted(numbers))

    def test_a_missing_space_is_refused_when_a_number_is_asked_for(self) -> None:
        with self.assertRaisesRegex(model.PlanningError, "planning space does not exist"):
            planning_store.next_number(self.conn, model.new_id())
        self.conn.rollback()

    def test_two_spaces_deriving_one_key_at_once_get_two_keys(self) -> None:
        def other_space() -> None:
            service.create_planning_space(self.other, name="Valkama")

        landed = self.before("INSERT INTO planning_spaces", other_space)
        # A name is a space's own, so the two names differ and derive one key.
        mine = service.create_planning_space(self.conn, name="Valley")
        self.conn.commit()
        self.conn.set_trace_callback(None)
        self.assertEqual(1, len(landed))
        if not landed[0]:
            other_space()
            self.other.commit()
        keys = {row[0] for row in self.conn.execute("SELECT key FROM planning_spaces")}
        self.assertEqual({"QA", "VAL", "VAL2"}, keys)
        self.assertIn(mine["key"], keys)

    def test_a_space_name_taken_twice_is_refused_in_words(self) -> None:
        with self.assertRaisesRegex(
            model.PlanningError, "a planning space named Quality Assurance already exists"
        ):
            service.create_planning_space(self.conn, name="Quality Assurance")
        self.conn.rollback()

    def test_a_summary_takes_its_lock_before_it_reads_its_call(self) -> None:
        """A read inside a deferred transaction cannot be upgraded after another commit.

        SQLite answers that with `database is locked` at once, whatever the busy
        timeout, so an agent got a raw error for a summary nothing was wrong with.
        """

        service.create_work_item(self.conn, space=self.space["key"], title="Report on me")
        self.conn.commit()

        def other_comment() -> None:
            service.comment_work_item(self.other, "QA-1", "Theirs", author="other")

        landed = self.before("INSERT INTO execution_events", other_comment)
        with calls.bind(calls.verify_mcp({}, None), "set_work_item_summary"):
            answer = service.set_summary(
                self.conn, "QA-1", {"done": "Done it", "next": "Nothing"}, author="agent"
            )
        self.conn.commit()
        self.conn.set_trace_callback(None)
        self.assertEqual(1, len(landed))
        self.assertTrue(answer["summary"])

    def test_a_write_that_names_no_revision_is_not_refused_for_one_it_never_saw(self) -> None:
        """Four agents reporting on one item got `revision 30, not 0` without naming one.

        Each verb read the item and only then took the lock it writes under, so
        a write another agent committed in between made the guarded write refuse
        a revision the caller never asked about. The other write lands here at
        the first `BEGIN` the caller issues, whichever kind it is: before the
        read when the lock comes first, after it when it does not.

        The other write is a report, which changes nothing but the revision,
        except under the merge: that one adds a step to the survivor, because a
        merge read before the lock wrote the survivor's checklist back as it had
        read it, with `force`, and the step was gone without a word.
        """

        mine = {"done": "Mine", "next": "Nothing"}
        theirs = {"done": "Theirs", "next": "Nothing"}

        def report(ref: str) -> None:
            service.report_work_item(self.other, ref, theirs)

        def add_step(ref: str) -> None:
            service.set_checklist(self.other, ref, ["read", "write", "late"])

        def first_step(ref: str) -> str:
            return str(service.get_work_item(self.conn, ref)["checklist"][0]["id"])

        verbs: dict[
            str,
            tuple[Callable[[str], object], Callable[[str], None], Callable[[dict], object], object],
        ] = {
            "report": (
                lambda ref: service.report_work_item(self.conn, ref, mine),
                report,
                lambda item: [entry["report"]["done"] for entry in item["comments"]],
                ["Theirs", "Theirs", "Mine"],
            ),
            "summary": (
                lambda ref: service.set_summary(self.conn, ref, mine),
                report,
                lambda item: item["summary"]["done"],
                "Mine",
            ),
            "edit": (
                lambda ref: service.update_work_item(self.conn, ref, title="Renamed"),
                report,
                lambda item: item["title"],
                "Renamed",
            ),
            "transition": (
                lambda ref: service.transition_work_item(
                    self.conn, ref, "ready", acceptance="assignment"
                ),
                report,
                lambda item: item["state"]["key"],
                "ready",
            ),
            "claim": (
                lambda ref: service.claim_work_item(self.conn, ref, author="agent-one"),
                report,
                lambda item: item["claim_ref"],
                "agent-one",
            ),
            "checklist": (
                lambda ref: service.set_checklist(self.conn, ref, ["read", "write", "ship"]),
                report,
                lambda item: len(item["checklist"]),
                3,
            ),
            "step claim": (
                lambda ref: service.claim_checklist_item(
                    self.conn, ref, first_step(ref), author="agent-one"
                ),
                report,
                lambda item: item["checklist"][0]["claimed_by"],
                "agent-one",
            ),
            "tick": (
                lambda ref: service.tick_checklist_item(self.conn, ref, first_step(ref)),
                report,
                lambda item: item["checklist"][0]["done"],
                True,
            ),
            "merge": (
                lambda ref: service.merge_work_items(self.conn, ref, [self.twin()]),
                add_step,
                lambda item: [step["text"] for step in item["checklist"]],
                ["read", "write", "late", "ship"],
            ),
        }
        for name, (act, other_write, observe, expected) in verbs.items():
            with self.subTest(verb=name):
                self.conn.rollback()
                reference = service.create_work_item(
                    self.conn, space=self.space["key"], title=name
                )["reference"]
                service.set_checklist(self.conn, reference, ["read", "write"])
                service.report_work_item(self.conn, reference, theirs)
                self.conn.commit()
                landed = self.before("BEGIN", functools.partial(other_write, reference))
                act(reference)
                self.conn.commit()
                self.conn.set_trace_callback(None)
                self.assertEqual([True], landed)
                self.assertEqual(expected, observe(service.get_work_item(self.conn, reference)))

    def test_a_delete_counts_children_under_the_lock_it_deletes_with(self) -> None:
        """A child created as the delete begins is counted, not met as a raw FOREIGN KEY.

        The delete counted the item's children and only then took the lock, so a
        child another agent created in between reached the DELETE, and the caller
        got SQLite's `IntegrityError` instead of the refusal that names the child.
        """

        parent = service.create_work_item(
            self.conn, space=self.space["key"], title="Parent", kind="goal"
        )
        self.conn.commit()

        def other_child() -> None:
            service.create_work_item(
                self.other, space=self.space["key"], title="Child", parent=parent["reference"]
            )

        landed = self.before("BEGIN", other_child)
        with self.assertRaisesRegex(model.PlanningError, "still has 1 child item"):
            service.delete_work_item(self.conn, parent["reference"])
        self.conn.rollback()
        self.conn.set_trace_callback(None)
        self.assertEqual([True], landed)
        titles = {row[0] for row in self.conn.execute("SELECT title FROM work_items")}
        self.assertEqual({"Parent", "Child"}, titles)

    def test_a_close_in_a_creation_s_gap_leaves_no_open_item_under_closed_work(self) -> None:
        """A goal or stage closed as a child is created under it ends closed with no child,
        or open with the child; the creation that is refused spends no number.

        The close lands at the creation's first write, the number it takes, after
        everything it decided from was read. A creation that read its parent before
        it locked found it open there, and the child was inserted under the goal the
        close had just completed or cancelled. A close the creation's lock keeps out
        is made again once the creation has committed, and is then refused for the
        open child. A creation with a claim goes through the route that runs its
        steps in one savepoint, and keeps the same outcome.
        """

        for kind, close, claim in (
            ("goal", "done", False),
            ("goal", "cancelled", False),
            ("stage", "done", False),
            ("stage", "cancelled", False),
            ("goal", "done", True),
        ):
            with self.subTest(kind=kind, close=close, claim=claim):
                self.setUp()
                container = self.container(kind)
                numbered = self.next_number()

                def closing(container: str = container, close: str = close) -> None:
                    service.transition_work_item(self.other, container, close, author="closer")

                landed = self.before("UPDATE planning_spaces", closing)
                try:
                    if claim:
                        payload = {"title": "Child", "parent": container, "claim": True}
                        planning_api.handle_post(
                            self.conn, "/api/planning/work-items", {**payload, "author": "agent"}
                        )
                    else:
                        service.create_work_item(
                            self.conn, space=self.space["key"], title="Child", parent=container
                        )
                    self.conn.commit()
                except model.PlanningError as refused:
                    self.conn.rollback()
                    self.assertIn("is closed", str(refused))
                self.conn.set_trace_callback(None)
                self.assertEqual(1, len(landed))
                if not landed[0]:
                    with self.assertRaises(model.PlanningError):
                        closing()
                    self.other.rollback()
                ended = ("closed" if self.closed(container) else "open", self.under(container))
                self.assertIn(ended, [("closed", {}), ("open", {"Child": True})])
                if ended[0] == "closed":
                    self.assertEqual(numbered, self.next_number())

    def test_a_creation_in_a_close_s_gap_is_refused_for_the_closed_parent(self) -> None:
        """The other order: the creation arrives while the close is writing.

        The close holds the write lock from before it reads the work under it, so
        the creation waits for it, then finds its parent closed and is refused
        without taking a number.
        """

        for kind in ("goal", "stage"):
            with self.subTest(kind=kind):
                self.setUp()
                container = self.container(kind)
                numbered = self.next_number()

                def create(container: str = container) -> None:
                    service.create_work_item(
                        self.other, space=self.space["key"], title="Child", parent=container
                    )

                landed = self.before("UPDATE work_items", create)
                service.transition_work_item(self.conn, container, "done", author="closer")
                self.conn.commit()
                self.conn.set_trace_callback(None)
                self.assertEqual([False], landed)
                with self.assertRaisesRegex(model.PlanningError, "is closed"):
                    create()
                self.other.rollback()
                self.assertTrue(self.closed(container))
                self.assertEqual({}, self.under(container))
                self.assertEqual(numbered, self.next_number())

    def container(self, kind: str) -> str:
        """An accepted open goal, or a stage under one, with the summary a close asks for."""

        parent = None
        if kind == "stage":
            parent = service.create_work_item(
                self.conn,
                space=self.space["key"],
                title="Goal",
                kind="goal",
                acceptance="assignment",
            )["reference"]
        created = service.create_work_item(
            self.conn,
            space=self.space["key"],
            title=kind.title(),
            kind=kind,
            parent=parent,
            acceptance="assignment",
        )
        service.set_summary(self.conn, created["reference"], {"done": "Shipped", "next": "None"})
        self.conn.commit()
        return str(created["reference"])

    def next_number(self) -> int:
        row = self.conn.execute(
            "SELECT next_number FROM planning_spaces WHERE key = ?", (self.space["key"],)
        ).fetchone()
        return int(row[0])

    def closed(self, reference: str) -> bool:
        return service.get_work_item(self.conn, reference)["open"] is False

    def under(self, reference: str) -> dict[str, bool]:
        """Each item directly under `reference`, by title, and whether it is open."""

        parent = service.get_work_item(self.conn, reference)["work_item_id"]
        rows = self.conn.execute(
            "SELECT title, work_item_id FROM work_items WHERE parent_id = ?", (parent,)
        ).fetchall()
        return {
            str(row["title"]): bool(service.get_work_item(self.conn, row["work_item_id"])["open"])
            for row in rows
        }

    def twin(self) -> str:
        """A second item with one step, for a merge to fold in.

        Created on the other connection, so the caller's own transaction is still
        unopened when the merge begins.
        """

        created = service.create_work_item(self.other, space=self.space["key"], title="Twin")
        service.set_checklist(self.other, created["reference"], ["ship"])
        self.other.commit()
        return str(created["reference"])


if __name__ == "__main__":
    unittest.main()
