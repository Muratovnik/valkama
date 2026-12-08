"""A failed launch must not undo work done after its claim committed."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
from unittest import mock

from server import runner, store
from server.executions import lifecycle
from server.executions import service as execution_service
from server.planning import calls as planning_calls
from server.planning import service as planning


class LaunchCompensationTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.database = os.path.join(directory.name, "test.sqlite3")
        self.repo = os.path.join(directory.name, "repo")
        os.mkdir(self.repo)
        environment = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_DB": self.database,
                "VALKAMA_CLAUDE_BIN": sys.executable,
                "TEMP": directory.name,
                "TMP": directory.name,
                "LOCALAPPDATA": directory.name,
                "APPDATA": directory.name,
                "GIT_CEILING_DIRECTORIES": directory.name,
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        planning.create_planning_space(self.conn, name="Test", key="TST")
        created = planning.create_work_item(
            self.conn, space="TST", title="Contested launch", state="ready", acceptance="assignment"
        )
        self.reference = str(created["reference"])
        self.conn.commit()
        self.other = store.connect()
        self.addCleanup(self.other.close)
        original_runner = runner.RUNNER
        self.addCleanup(setattr, runner, "RUNNER", original_runner)

    def packet(self, **overrides: object) -> dict:
        return {"work_item": self.reference, "client": "claude", "repo": self.repo, **overrides}

    def attempt(self) -> dict:
        item = planning.get_work_item(self.conn, self.reference)
        return execution_service.executions_for_work_item(self.conn, str(item["work_item_id"]))[0]

    def test_human_claim_and_block_survive_later_spawn_failure(self) -> None:
        def fail_after_human_action(_argv: list[str], _cwd: str, _environment: dict) -> None:
            planning.claim_work_item(self.other, self.reference, author="human", force=True)
            # Blocked keeps its holder, so both the move and the claim are the person's.
            planning.transition_work_item(
                self.other, self.reference, "blocked", author="human", reason="waits"
            )
            self.other.commit()
            raise OSError("client unavailable")

        runner.RUNNER = runner.Runner(spawn=fail_after_human_action)
        with self.assertRaisesRegex(runner.LaunchError, "client unavailable"):
            lifecycle.launch_work_item(self.conn, self.packet())

        item = planning.get_work_item(self.other, self.reference)
        self.assertEqual("blocked", item["state"]["key"])
        self.assertEqual("human", item["claim_ref"])
        self.assertIn("compensation skipped", item["comments"][-1]["body"])
        attempt = self.attempt()
        self.assertEqual("failed", attempt["status"])
        self.assertEqual("launch_failed", attempt["outcome"])
        self.assertIn("changed after launch", attempt["result"]["unresolved"])

    def test_failed_forced_launch_restores_the_prior_holder(self) -> None:
        before = planning.claim_work_item(self.other, self.reference, author="prior-holder")
        self.other.commit()
        runner.RUNNER = runner.Runner(
            spawn=lambda *_args: (_ for _ in ()).throw(OSError("no client"))
        )

        with self.assertRaises(runner.LaunchError):
            lifecycle.launch_work_item(self.conn, self.packet(force=True))

        item = planning.get_work_item(self.other, self.reference)
        # The prior claim started the item; the compensation puts back that
        # state, and its own claim writes neither start nor requeue it again.
        self.assertEqual(before["state"]["key"], item["state"]["key"])
        self.assertEqual("prior-holder", item["claim_ref"])
        self.assertIn("restored", self.attempt()["result"]["unresolved"])

    def test_a_confirmed_prior_claim_comes_back_confirmed(self) -> None:
        # Put back with the call that took it, the claim is the lease of the same
        # session again, rather than a name nobody proved.
        proved = planning_calls.Identity(
            state=planning_calls.CONFIRMED,
            source=planning_calls.CODEX_META,
            session_id="session-a",
            client="codex",
        )
        with planning_calls.bind(proved, "claim_work_item"):
            planning.claim_work_item(self.other, self.reference, author="worker-a")
        self.other.commit()
        before = planning.get_work_item(self.other, self.reference)
        self.assertEqual(
            ("live", "session-a", planning_calls.CODEX_META),
            (before["claim"]["state"], before["claim"]["session_id"], before["claim"]["source"]),
        )
        runner.RUNNER = runner.Runner(
            spawn=lambda *_args: (_ for _ in ()).throw(OSError("no client"))
        )

        with self.assertRaises(runner.LaunchError):
            lifecycle.launch_work_item(self.conn, self.packet(force=True))

        item = planning.get_work_item(self.other, self.reference)
        self.assertEqual(before["state"]["key"], item["state"]["key"])
        self.assertEqual((before["claim_ref"], before["claim"]), (item["claim_ref"], item["claim"]))
        self.assertIn("restored", self.attempt()["result"]["unresolved"])

    def test_compensation_holds_write_lock_through_guard_and_restore(self) -> None:
        runner.RUNNER = runner.Runner(
            spawn=lambda *_args: (_ for _ in ()).throw(OSError("no client"))
        )
        original_read = planning.get_work_item
        competing_write = []
        reads = 0

        def read_during_compensation(conn: sqlite3.Connection, reference: str) -> dict:
            nonlocal reads
            if conn is self.conn:
                reads += 1
            if conn is self.conn and reads == 3:
                self.other.execute("PRAGMA busy_timeout=0")
                with self.assertRaisesRegex(sqlite3.OperationalError, "database is locked"):
                    planning.claim_work_item(self.other, reference, author="human", force=True)
                self.other.rollback()
                competing_write.append(True)
            return original_read(conn, reference)

        # The third read is compensation, after the launch-owned row committed.
        with mock.patch.object(planning, "get_work_item", read_during_compensation):
            with self.assertRaises(runner.LaunchError):
                lifecycle.launch_work_item(self.conn, self.packet())

        self.assertEqual([True], competing_write)
        item = planning.get_work_item(self.other, self.reference)
        self.assertEqual("ready", item["state"]["key"])
        self.assertEqual("", item["claim_ref"])
        self.assertIn("restored", self.attempt()["result"]["unresolved"])

    def test_attempt_insert_failure_rolls_back_claim_and_transition(self) -> None:
        original = planning.get_work_item(self.conn, self.reference)
        with mock.patch.object(
            execution_service,
            "open_execution",
            side_effect=sqlite3.OperationalError("insert failed"),
        ):
            with self.assertRaisesRegex(sqlite3.OperationalError, "insert failed"):
                lifecycle.launch_work_item(self.conn, self.packet())

        item = planning.get_work_item(self.other, self.reference)
        self.assertEqual(original["revision"], item["revision"])
        self.assertEqual("ready", item["state"]["key"])
        self.assertEqual("", item["claim_ref"])
        self.assertEqual(
            [], execution_service.executions_for_work_item(self.other, item["work_item_id"])
        )
        self.assertEqual([], runner.RUNNER.running())

    def test_baseline_observation_failure_closes_attempt_before_spawn(self) -> None:
        spawned: list[bool] = []
        runner.RUNNER = runner.Runner(spawn=lambda *_args: spawned.append(True))
        with mock.patch.object(
            execution_service, "observe_baseline", side_effect=FileNotFoundError("git missing")
        ):
            with self.assertRaisesRegex(FileNotFoundError, "git missing"):
                lifecycle.launch_work_item(self.conn, self.packet())

        item = planning.get_work_item(self.other, self.reference)
        self.assertEqual("ready", item["state"]["key"])
        self.assertEqual("", item["claim_ref"])
        self.assertEqual([], spawned)
        self.assertIn("launch_failed", item["comments"][-1]["body"])
        attempt = self.attempt()
        self.assertEqual("failed", attempt["status"])
        self.assertEqual("launch_failed", attempt["outcome"])
        self.assertIn("git missing", attempt["result"]["oracle"])

    def test_baseline_write_failure_rolls_back_open_transaction_before_compensation(self) -> None:
        spawned: list[bool] = []
        runner.RUNNER = runner.Runner(spawn=lambda *_args: spawned.append(True))
        original_record = execution_service.record_baseline

        def fail_after_write(conn: sqlite3.Connection, execution_id: str, baseline: dict) -> None:
            original_record(conn, execution_id, baseline)
            raise sqlite3.OperationalError("baseline write failed")

        with mock.patch.object(execution_service, "record_baseline", fail_after_write):
            with self.assertRaisesRegex(sqlite3.OperationalError, "baseline write failed"):
                lifecycle.launch_work_item(self.conn, self.packet())

        item = planning.get_work_item(self.other, self.reference)
        self.assertEqual("ready", item["state"]["key"])
        self.assertEqual("", item["claim_ref"])
        self.assertEqual([], spawned)
        attempt = self.attempt()
        self.assertEqual("failed", attempt["status"])
        self.assertEqual("launch_failed", attempt["outcome"])
        self.assertIsNone(attempt["base_artifact"])
        self.assertIn("baseline write failed", attempt["result"]["oracle"])

    def test_runner_schema_setup_failure_cleans_runtime_and_preserves_human_edit(self) -> None:
        spawned: list[bool] = []
        runner.RUNNER = runner.Runner(spawn=lambda *_args: spawned.append(True))
        original_tempdir = tempfile.TemporaryDirectory
        runtime_paths: list[str] = []

        def allocate_runtime(*, prefix: str = "") -> tempfile.TemporaryDirectory[str]:
            runtime = original_tempdir(prefix=prefix, dir=os.path.dirname(self.repo))
            runtime_paths.append(runtime.name)
            return runtime

        def fail_schema(*_args: object, **_kwargs: object) -> None:
            planning.claim_work_item(self.other, self.reference, author="human", force=True)
            planning.transition_work_item(
                self.other, self.reference, "blocked", author="human", reason="waits"
            )
            self.other.commit()
            raise OSError("schema write failed")

        with mock.patch.dict(os.environ, {"VALKAMA_CODEX_BIN": sys.executable}):
            with mock.patch.object(runner.tempfile, "TemporaryDirectory", allocate_runtime):
                with mock.patch.object(runner.json, "dump", fail_schema):
                    with self.assertRaisesRegex(runner.LaunchError, "schema write failed"):
                        lifecycle.launch_work_item(self.conn, self.packet(client="codex"))

        self.assertEqual([], spawned)
        self.assertEqual(1, len(runtime_paths))
        self.assertFalse(os.path.exists(runtime_paths[0]))
        item = planning.get_work_item(self.other, self.reference)
        self.assertEqual("blocked", item["state"]["key"])
        self.assertEqual("human", item["claim_ref"])
        self.assertIn("compensation skipped", item["comments"][-1]["body"])
        attempt = self.attempt()
        self.assertEqual("failed", attempt["status"])
        self.assertEqual("launch_failed", attempt["outcome"])
        self.assertIn("schema write failed", attempt["result"]["oracle"])

    def test_second_launch_is_refused_before_claim_when_first_spawn_fails(self) -> None:
        entered_spawn = threading.Event()
        finish_spawn = threading.Event()
        spawn_calls: list[bool] = []
        first_outcome: list[runner.LaunchError] = []

        def failing_spawn(*_args: object) -> None:
            spawn_calls.append(True)
            entered_spawn.set()
            if not finish_spawn.wait(10):
                raise TimeoutError("test did not release spawn")
            raise OSError("first spawn failed")

        runner.RUNNER = runner.Runner(spawn=failing_spawn)

        def first_launch() -> None:
            connection = store.connect()
            try:
                lifecycle.launch_work_item(connection, self.packet())
            except runner.LaunchError as error:
                first_outcome.append(error)
            finally:
                connection.close()

        thread = threading.Thread(target=first_launch)
        thread.start()
        try:
            self.assertTrue(entered_spawn.wait(10), "first launch never reached spawn")
            with self.assertRaisesRegex(runner.LaunchError, "already has a running launch"):
                lifecycle.launch_work_item(self.other, self.packet())
            active = planning.get_work_item(self.conn, self.reference)
            self.assertEqual("dev", active["state"]["key"])
            self.assertEqual(
                f"claude (session {active['claim']['session_id']})", active["claim_ref"]
            )
        finally:
            finish_spawn.set()
            thread.join(10)

        self.assertFalse(thread.is_alive())
        self.assertEqual(1, len(spawn_calls))
        self.assertEqual(1, len(first_outcome))
        self.assertIsInstance(first_outcome[0], runner.LaunchError)
        final = planning.get_work_item(self.conn, self.reference)
        self.assertEqual("ready", final["state"]["key"])
        self.assertEqual("", final["claim_ref"])
        attempts = execution_service.executions_for_work_item(self.conn, final["work_item_id"])
        self.assertEqual(1, len(attempts))
        self.assertEqual("failed", attempts[0]["status"])
        self.assertEqual([], runner.RUNNER.running())

    def test_relaunch_before_reap_preserves_both_attempts_and_sessions(self) -> None:
        class Process:
            pid = 42
            stdout = None

            def __init__(self) -> None:
                self.code: int | None = None

            def poll(self) -> int | None:
                return self.code

        processes: list[Process] = []

        def spawn(*_args: object) -> Process:
            process = Process()
            processes.append(process)
            return process

        runner.RUNNER = runner.Runner(spawn=spawn)

        def deliver(outcome: str) -> str:
            live = runner.RUNNER._running[self.reference]
            assert live.runtime is not None
            with open(live.result_path, "w", encoding="utf-8") as handle:
                json.dump(
                    {
                        "outcome": outcome,
                        "expected_effect": "change_required",
                        "delivery": f"{outcome} delivery",
                        "oracle": "local check",
                        "unresolved": "none",
                    },
                    handle,
                )
            return live.runtime.name

        with mock.patch.dict(os.environ, {"VALKAMA_CODEX_BIN": sys.executable}):
            with mock.patch.object(tempfile, "tempdir", os.path.dirname(self.repo)):
                first = lifecycle.launch_work_item(self.conn, self.packet(client="codex"))
                first_runtime = deliver("complete")
                processes[0].code = 0
                second = lifecycle.launch_work_item(self.conn, self.packet(client="codex"))
                second_runtime = deliver("partial")
                processes[1].code = 0

        self.assertNotEqual(first["execution_id"], second["execution_id"])
        self.assertNotEqual(first["launch_id"], second["launch_id"])
        ended = lifecycle.reap_launches(self.conn)
        self.assertEqual(
            [first["execution_id"], second["execution_id"]],
            [item["execution_id"] for item in ended],
        )
        self.assertEqual(["complete", "partial"], [item["result"]["outcome"] for item in ended])
        attempts = execution_service.executions_for_work_item(
            self.conn, planning.get_work_item(self.conn, self.reference)["work_item_id"]
        )
        self.assertEqual(
            {first["execution_id"]: "complete", second["execution_id"]: "partial"},
            {attempt["execution_id"]: attempt["outcome"] for attempt in attempts},
        )
        session_rows = self.conn.execute(
            "SELECT id,status FROM sessions WHERE id IN (?,?)",
            (first["launch_id"], second["launch_id"]),
        ).fetchall()
        self.assertEqual(
            {first["launch_id"]: "ended", second["launch_id"]: "ended"},
            {str(row["id"]): str(row["status"]) for row in session_rows},
        )
        self.assertFalse(os.path.exists(first_runtime))
        self.assertFalse(os.path.exists(second_runtime))
        self.assertEqual([], lifecycle.reap_launches(self.conn))

    def test_an_old_delivery_does_not_end_a_newer_running_attempt(self) -> None:
        # A fresh relaunch runs under a session of its own: the late reap ends the
        # earlier one and leaves the newer one alone.
        first, second = self.late_reap_of_an_earlier_attempt(resume=False)
        self.assertNotEqual(first["client_session_id"], second["client_session_id"])

    def test_an_old_delivery_does_not_end_the_resumed_session_it_shares(self) -> None:
        # A resume runs under the very session the earlier attempt ran under, so
        # the late reap of that attempt must not end it.
        first, second = self.late_reap_of_an_earlier_attempt(resume=True)
        self.assertEqual(first["client_session_id"], second["client_session_id"])

    def late_reap_of_an_earlier_attempt(self, *, resume: bool) -> tuple[dict, dict]:
        """Relaunch over a finished, unreaped attempt, then reap them one by one."""

        class Process:
            pid = 42
            stdout = None

            def __init__(self) -> None:
                self.code: int | None = None

            def poll(self) -> int | None:
                return self.code

        processes: list[Process] = []

        def spawn(*_args: object) -> Process:
            process = Process()
            processes.append(process)
            return process

        runner.RUNNER = runner.Runner(spawn=spawn)

        def deliver() -> None:
            runner.RUNNER._running[self.reference].capture.append(
                json.dumps(
                    {
                        "outcome": "complete",
                        "expected_effect": "change_required",
                        "delivery": "owned change",
                        "oracle": "local check",
                        "unresolved": "none",
                    }
                )
            )

        first = lifecycle.launch_work_item(self.conn, self.packet())
        deliver()
        processes[0].code = 0
        second = lifecycle.launch_work_item(self.conn, self.packet(resume=resume))
        self.assertEqual(
            [first["execution_id"]],
            [item["execution_id"] for item in lifecycle.reap_launches(self.conn)],
        )

        item = planning.get_work_item(self.conn, self.reference)
        self.assertEqual("dev", item["state"]["key"])
        attempts = execution_service.executions_for_work_item(self.conn, item["work_item_id"])
        self.assertEqual(
            {first["execution_id"]: "complete", second["execution_id"]: "running"},
            {attempt["execution_id"]: attempt["status"] for attempt in attempts},
        )
        # The newer launch's session still runs, and its claim with it.
        sessions = self.conn.execute(
            "SELECT id,status FROM sessions WHERE id IN (?,?)",
            (first["client_session_id"], second["client_session_id"]),
        ).fetchall()
        expected = {first["client_session_id"]: "ended"}
        expected[second["client_session_id"]] = "active"
        self.assertEqual(expected, {str(row["id"]): str(row["status"]) for row in sessions})
        self.assertEqual(
            ("live", second["client_session_id"]),
            (item["claim"]["state"], item["claim"]["session_id"]),
        )

        deliver()
        processes[1].code = 0
        self.assertEqual(
            [second["execution_id"]],
            [item["execution_id"] for item in lifecycle.reap_launches(self.conn)],
        )
        # The newer attempt ends on its own delivery, which moves nothing either.
        self.assertEqual("dev", planning.get_work_item(self.conn, self.reference)["state"]["key"])
        self.assertEqual(
            "ended",
            str(
                self.conn.execute(
                    "SELECT status FROM sessions WHERE id = ?", (second["client_session_id"],)
                ).fetchone()[0]
            ),
        )
        self.assertEqual([], lifecycle.reap_launches(self.conn))
        return first, second


class FailedLaunchPutsBackTests(unittest.TestCase):
    """A launch whose client never starts leaves the task as the launch found it."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.repo = os.path.join(directory.name, "repo")
        os.mkdir(self.repo)
        environment = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_DB": os.path.join(directory.name, "test.sqlite3"),
                "VALKAMA_CLAUDE_BIN": sys.executable,
                "GIT_CEILING_DIRECTORIES": directory.name,
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        planning.create_planning_space(self.conn, name="Test", key="TST")
        self.conn.commit()
        original_runner = runner.RUNNER
        self.addCleanup(setattr, runner, "RUNNER", original_runner)
        runner.RUNNER = runner.Runner(
            spawn=lambda *_args: (_ for _ in ()).throw(OSError("no client"))
        )

    def task(self, state: str) -> str:
        """A task standing in `state` with the basis the work model gives it there."""

        created = planning.create_work_item(self.conn, space="TST", title=f"From {state}")
        reference = str(created["reference"])
        if state == "ready":
            planning.transition_work_item(self.conn, reference, "ready", acceptance="assignment")
        elif state == "deferred":
            # No write defers a task yet, so it is placed where the deferral will put it.
            self.conn.execute(
                "UPDATE work_items SET state_id = (SELECT s.state_id FROM workflow_states s"
                " WHERE s.workflow_id = work_items.workflow_id AND s.key = 'deferred')"
                " WHERE work_item_id = ?",
                (created["work_item_id"],),
            )
        self.conn.commit()
        return reference

    def launch(self, reference: str) -> dict:
        """Launch the task on a client that fails to start, and read the task back."""

        mark = self.conn.execute("SELECT COALESCE(MAX(id), 0) FROM work_item_events").fetchone()[0]
        with self.assertRaisesRegex(runner.LaunchError, "no client"):
            lifecycle.launch_work_item(
                self.conn, {"work_item": reference, "client": "claude", "repo": self.repo}
            )
        item = planning.get_work_item(self.conn, reference)
        item["events_after_launch"] = [
            str(row[0])
            for row in self.conn.execute(
                "SELECT action FROM work_item_events WHERE work_item_id = ? AND id > ? ORDER BY id",
                (item["work_item_id"], mark),
            )
        ]
        return item

    def attempt(self, item: dict) -> dict:
        return execution_service.executions_for_work_item(self.conn, str(item["work_item_id"]))[0]

    def test_a_deferred_task_goes_back_to_deferred_unheld_and_unaccepted(self) -> None:
        item = self.launch(self.task("deferred"))

        self.assertEqual(
            ("deferred", "", None),
            (item["state"]["key"], item["claim_ref"], item["acceptance"]),
        )
        attempt = self.attempt(item)
        self.assertEqual(("failed", "launch_failed"), (attempt["status"], attempt["outcome"]))
        self.assertIn("restored", attempt["result"]["unresolved"])

    def test_the_put_back_releases_the_launch_claim_once(self) -> None:
        for state, basis in (("ready", "assignment"), ("triage", None)):
            with self.subTest(state=state):
                item = self.launch(self.task(state))
                self.assertEqual(
                    (state, "", basis),
                    (
                        item["state"]["key"],
                        item["claim_ref"],
                        None if item["acceptance"] is None else item["acceptance"]["basis"],
                    ),
                )
                self.assertEqual(1, item["events_after_launch"].count("released"))


if __name__ == "__main__":
    unittest.main()
