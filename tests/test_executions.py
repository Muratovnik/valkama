"""One attempt at a work item: what it records, and when.

Launching was a store operation before this layer — a claim, a transition and a
comment — and the attempt itself lived only in the process that spawned it. What
these tests hold is the part that is now durable: the row exists before the
process does, it carries the checkout it started from, and it is closed by
whatever ends it, including a restart that can no longer see it.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from collections.abc import Callable
from datetime import timedelta
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import http_surface, processes, runner, sessions, store, watchers
from server.executions import api as execution_api
from server.executions import artifacts
from server.executions import lifecycle as executions
from server.executions import results as execution_results
from server.executions import service as execution_service
from server.planning import calls as planning_calls
from server.planning import leases, participants, participation, read_model, sweep, tools
from server.planning import model as planning_model
from server.planning import service as planning
from server.planning import views as planning_views
from server.projects import project_registry
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
from tests import SUITE_STORE
from tests.registry_fixtures import project_entry, registry_bytes


class LaunchHarness(unittest.TestCase):
    """A store, a space, a repository directory, and a client that never runs.

    Shared by the two cases below rather than inherited by one from the other:
    a TestCase that subclasses another runs the parent's tests a second time,
    which is a slower suite saying the same thing twice.
    """

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        os.environ["VALKAMA_DB"] = os.path.join(self._dir.name, "test.sqlite3")
        os.environ["VALKAMA_CLAUDE_BIN"] = sys.executable
        self.conn = store.connect()
        planning.create_planning_space(self.conn, name="Test", key="TST")
        self.conn.commit()
        self.repo = os.path.join(self._dir.name, "repo")
        os.makedirs(self.repo)
        self.spawned = []
        self.processes = []

        class Fake:
            def __init__(self) -> None:
                self.pid = 1
                self.code = None
                self.stderr = None
                self.stdout = None

            def poll(self):
                return self.code

            def terminate(self):
                self.code = -15

            def kill(self):
                self.code = -9

            def wait(self, timeout=None):  # noqa: ARG002
                return self.code or 0

        def spawn(argv, cwd, environment):
            process = Fake()
            self.spawned.append((argv, cwd, environment))
            self.processes.append(process)
            return process

        self._real_runner = runner.RUNNER
        runner.RUNNER = runner.Runner(spawn=spawn)

        # The fake's number is made up (1 is a real process on POSIX): a real stop would
        # reach whatever holds it. The stop is recorded, so a test can assert it was asked.
        self.stopped: list[object] = []

        def stop(process, *, wait_timeout: float) -> bool:  # noqa: ARG001
            self.stopped.append(process)
            process.kill()
            return True

        stopping = mock.patch.object(runner.processes, "stop_process_tree", side_effect=stop)
        stopping.start()
        self.addCleanup(stopping.stop)

    def tearDown(self) -> None:
        runner.RUNNER = self._real_runner
        self.conn.close()
        os.environ["VALKAMA_DB"] = SUITE_STORE
        os.environ.pop("VALKAMA_CLAUDE_BIN", None)
        self._dir.cleanup()

    def item(self, title: str, state: str = "ready") -> str:
        record = planning.create_work_item(
            self.conn, space="TST", title=title, state=state, acceptance="assignment"
        )
        self.conn.commit()
        return str(record["reference"])

    def packet(self, reference: str, **overrides) -> dict:
        return {"work_item": reference, "client": "claude", "repo": self.repo, **overrides}

    def deliver(self, reference: str) -> None:
        """The structured result of an attempt that delivered what it was asked."""

        runner.RUNNER._running[reference].capture.append(
            json.dumps(
                {
                    "structured_output": {
                        "outcome": "complete",
                        "expected_effect": "change_required",
                        "delivery": "owned change",
                        "oracle": "focused tests passed",
                        "unresolved": "none",
                    }
                }
            )
        )


class LaunchLifecycleTests(LaunchHarness):
    """Launching is a store operation first: nothing may be handed out twice."""

    def test_a_launch_claims_the_item_and_records_everything_it_needs(self) -> None:
        reference = self.item("launch me")
        started = executions.launch_work_item(self.conn, self.packet(reference))

        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("dev", detail["state"]["key"], "launching a queued item starts it")
        self.assertEqual(
            f"claude (session {started['client_session_id']})",
            detail["claim_ref"],
            "the launch holds as the session it starts",
        )
        self.assertIn(
            started["client_session_id"],
            [ref["value"] for ref in detail["refs"] if ref["kind"] == "session"],
        )
        self.assertIn("launched on claude", detail["comments"][-1]["body"])

        row = sessions.session_context(self.conn, started["client_session_id"])
        self.assertEqual(reference, row["work_item"], "the monitor row knows its work item")
        self.assertTrue(
            self.conn.execute(
                "SELECT label FROM sessions WHERE id=?", (started["client_session_id"],)
            )
            .fetchone()[0]
            .startswith(reference)
        )

    def test_a_malformed_stop_remains_a_launch_refusal(self) -> None:
        for reference in ("", "malformed"):
            with self.subTest(reference=reference), self.assertRaises(runner.LaunchError):
                executions.stop_work_item(self.conn, reference)

    def test_an_item_has_one_launch_slot_under_every_accepted_spelling(self) -> None:
        reference = self.item("one launch")
        started = executions.launch_work_item(self.conn, self.packet(f" {reference} "))
        self.assertEqual(reference, started["reference"])
        with self.assertRaisesRegex(runner.LaunchError, "already has a running launch"):
            executions.launch_work_item(self.conn, self.packet(reference, force=True))
        self.assertEqual(1, len(self.processes))
        with self.assertRaisesRegex(runner.LaunchError, "no longer the current attempt"):
            executions.stop_work_item(self.conn, f"{reference} ", execution_id="previous")
        stopped = executions.stop_work_item(
            self.conn, f"{reference} ", execution_id=started["execution_id"]
        )
        self.assertTrue(stopped["stopped"])
        self.assertEqual([], runner.RUNNER.running())

    def test_only_an_explicit_true_can_override_a_claim(self) -> None:
        reference = self.item("claimed")
        planning.claim_work_item(self.conn, reference, author="codex-one")
        self.conn.commit()
        for value in ("false", 1, None):
            with self.subTest(value=value), self.assertRaisesRegex(runner.LaunchError, "force"):
                executions.launch_work_item(self.conn, self.packet(reference, force=value))
            self.assertEqual("codex-one", planning.get_work_item(self.conn, reference)["claim_ref"])
        self.assertEqual([], self.processes)
        executions.launch_work_item(self.conn, self.packet(reference, force=True))
        self.assertEqual(1, len(self.processes))

    def test_a_launch_cannot_take_an_item_another_agent_holds(self) -> None:
        reference = self.item("taken")
        planning.claim_work_item(self.conn, reference, author="codex-one")
        self.conn.commit()
        with self.assertRaisesRegex(planning_model.PlanningError, "already held by codex-one"):
            executions.launch_work_item(self.conn, self.packet(reference))
        self.assertEqual([], runner.RUNNER.running())

    def test_a_refused_packet_never_claims_the_item(self) -> None:
        for invalid in ({"client": "gemini"}, {"model": "x" * 121}, {"prompt": "keep\x00out"}):
            with self.subTest(field=next(iter(invalid))):
                reference = self.item("bad packet")
                with self.assertRaises(runner.LaunchError):
                    executions.launch_work_item(self.conn, self.packet(reference, **invalid))
                item = planning.get_work_item(self.conn, reference)
                self.assertEqual("", item["claim_ref"])
                self.assertEqual("ready", item["state"]["key"])
                self.assertEqual([], self.spawned)

    def test_a_process_launch_failure_restores_the_prior_state_and_claim(self) -> None:
        reference = self.item("cannot spawn")
        runner.RUNNER = runner.Runner(
            spawn=lambda _argv, _cwd, _environment: (_ for _ in ()).throw(OSError("boom"))
        )
        with self.assertRaisesRegex(runner.LaunchError, "cannot start claude"):
            executions.launch_work_item(self.conn, self.packet(reference))
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("ready", detail["state"]["key"])
        self.assertEqual("", detail["claim_ref"])
        self.assertIn("launch_failed", detail["comments"][-1]["body"])
        self.assertNotIn(
            "active",
            [row[0] for row in self.conn.execute("SELECT status FROM sessions")],
            "the session its claim opened never ran, so it is not left open",
        )

    def test_a_launch_failure_puts_put_off_work_back_with_its_condition(self) -> None:
        """The launch took it out of deferred, and the condition went with it."""

        reference = self.item("put off")
        with planning_calls.bind(planning_calls.browser(), "/api/planning/work-item/defer"):
            planning.defer_work_item(
                self.conn, reference, until="2099-01-01", reason="waits for the vendor"
            )
        self.conn.commit()
        condition = (
            "SELECT until_at, until_item_id, reason, call_id, since, reached_at"
            " FROM work_item_deferrals"
        )
        before = self.conn.execute(condition).fetchall()
        runner.RUNNER = runner.Runner(
            spawn=lambda _argv, _cwd, _environment: (_ for _ in ()).throw(OSError("boom"))
        )
        with self.assertRaisesRegex(runner.LaunchError, "cannot start claude"):
            executions.launch_work_item(self.conn, self.packet(reference))
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual(("deferred", ""), (detail["state"]["key"], detail["claim_ref"]))
        self.assertEqual(
            [tuple(row) for row in before], [tuple(row) for row in self.conn.execute(condition)]
        )
        self.assertEqual("2099-01-01T00:00:00Z", detail["deferred"]["until"])

    def test_stopping_records_the_stop_on_the_item_and_the_session(self) -> None:
        reference = self.item("stop me")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        stopped = executions.stop_work_item(self.conn, reference)
        self.assertTrue(stopped["stopped"])
        self.assertEqual([self.processes[0]], self.stopped, "the stop was not requested")
        detail = planning.get_work_item(self.conn, reference)
        self.assertIn("launch stopped from the platform", detail["comments"][-1]["body"])
        self.assertNotIn("not every process", detail["comments"][-1]["body"])
        row = sessions.session_context(self.conn, started["client_session_id"])
        self.assertEqual("ended", row["status"])

    def test_http_stop_refuses_an_ended_attempt_after_its_session_resumes(self) -> None:
        reference = self.item("stop the displayed attempt")
        first = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        second = executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        self.assertEqual(first["client_session_id"], second["client_session_id"])
        self.assertNotEqual(first["execution_id"], second["execution_id"])

        path = "/api/execution/stop"
        boundary = http_surface._boundary(http_surface._POST_BOUNDARIES, path)
        assert boundary is not None

        def stop(payload: dict) -> tuple[int, dict]:
            call = http_surface._Call(self.conn, path, "", {}, {"work_item": reference, **payload})
            try:
                answer = boundary.handler(call)
            except runner.LaunchError as refusal:
                answer = boundary.errors(refusal)
            assert isinstance(answer, http_surface._Raw)
            return answer.status, json.loads(answer.body)

        for payload, reason in (
            ({"execution_id": first["execution_id"]}, "no longer the current attempt"),
            ({}, "execution_id is required"),
        ):
            with self.subTest(payload=payload):
                status, result = stop(payload)
                self.assertEqual(422, status)
                self.assertEqual("launch_refused", result["error"])
                self.assertIn(reason, result["message"])
                self.assertEqual([], self.stopped, "a refusal must not call the process stopper")
                self.assertIsNone(self.processes[1].poll())

        status, result = stop({"execution_id": second["execution_id"]})
        self.assertEqual(200, status)
        self.assertEqual(second["execution_id"], result["execution_id"])
        self.assertTrue(result["stopped"])
        self.assertEqual([self.processes[1]], self.stopped)

    def test_a_stop_that_ends_the_client_but_not_its_tree_says_so(self) -> None:
        def client_only(process, *, wait_timeout: float) -> bool:  # noqa: ARG001
            process.kill()
            return False

        reference = self.item("children left over")
        executions.launch_work_item(self.conn, self.packet(reference))
        with mock.patch.object(runner.processes, "stop_process_tree", side_effect=client_only):
            stopped = executions.stop_work_item(self.conn, reference)
        self.assertEqual((True, False), (stopped["stopped"], stopped["tree"]))
        detail = planning.get_work_item(self.conn, reference)
        attempt = execution_service.executions_for_work_item(
            self.conn, str(detail["work_item_id"])
        )[0]
        self.assertEqual("cancelled", attempt["status"])
        self.assertIn(
            "; its client ended, but not every process it started was seen to end",
            detail["comments"][-1]["body"],
        )

    def test_a_finished_launch_leaves_its_item_where_its_agent_left_it(self) -> None:
        # Work enters review only with what the owner is to check, which the agent
        # that did it asks: the launch's end moves nothing and says so in its note.
        reference = self.item("finish me")
        executions.launch_work_item(self.conn, self.packet(reference))
        prompt = " ".join(self.spawned[0][0])
        self.assertIn(
            "When the work is done, move the item to review with to_check, what the owner is"
            " to check: the launch does not move it.",
            prompt,
            "the result contract tells the agent",
        )
        self.deliver(reference)
        self.processes[0].code = 0
        ended = executions.reap_launches(self.conn)
        self.assertEqual([reference], [item["reference"] for item in ended])
        self.assertEqual([], [key for key in ended[0] if "review" in key], "no move is reported")
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("dev", detail["state"]["key"])
        self.assertIn("outcome=complete", detail["comments"][-1]["body"])
        self.assertEqual("runner", detail["comments"][-1]["author"])

    def test_a_task_its_launch_left_at_work_goes_back_to_ready_when_its_claim_lapses(
        self,
    ) -> None:
        reference = self.item("left at work")
        session = executions.launch_work_item(self.conn, self.packet(reference))[
            "client_session_id"
        ]
        started = planning.get_work_item(self.conn, reference)["started_at"]
        self.assertIsNotNone(started)
        self.deliver(reference)
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        self.conn.commit()
        # The launch's claim is a lease of the session the launch started: held through
        # the grace an ended session has to come back, released by the sweep after it.
        self.assert_lapses_after_the_grace(reference)
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("", detail["claim_ref"])
        self.assertEqual(started, detail["started_at"], "it stays started")
        self.assertIn(
            ("released", f"session-ended: claude (session {session})"),
            [(event["action"], event["detail"]) for event in detail["events"]],
        )

    def sessions(self) -> list[tuple[str, str]]:
        """Every session row, by its id and status."""

        return [(row[0], row[1]) for row in self.conn.execute("SELECT id, status FROM sessions")]

    def assert_lapses_after_the_grace(self, reference: str) -> None:
        """The sweep holds the item at work until `ENDED_GRACE` after its session ended."""

        ended = leases.utc_now()
        for after, state in (
            (leases.ENDED_GRACE - timedelta(minutes=1), "dev"),
            (leases.ENDED_GRACE + timedelta(minutes=1), "ready"),
        ):
            with mock.patch.object(leases, "utc_now", return_value=ended + after):
                sweep.run_pass(self.conn)
            self.assertEqual(
                state, planning.get_work_item(self.conn, reference)["state"]["key"], after
            )

    def test_a_launch_claims_as_a_lease_of_the_session_it_starts(self) -> None:
        reference = self.item("lease me")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        session = started["client_session_id"]
        claim = planning.get_work_item(self.conn, reference)["claim"]
        # Proved by the launch, which assigned the session, and recorded as the launch's.
        self.assertEqual(
            (f"claude (session {session})", "live", session, "launch"),
            (claim["holder"], claim["state"], claim["session_id"], claim["source"]),
        )
        self.assertEqual([(session, "active")], self.sessions())
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        # One session, opened and ended under the one id the claim names.
        self.assertEqual([(session, "ended")], self.sessions())
        self.assertEqual("stale", planning.get_work_item(self.conn, reference)["claim"]["state"])

    def test_the_queue_hands_out_a_task_whose_launch_ended_past_its_grace(self) -> None:
        reference = self.item("hand me out")
        executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        self.conn.commit()
        ended = leases.utc_now()
        with mock.patch.object(
            leases, "utc_now", return_value=ended + leases.ENDED_GRACE - timedelta(minutes=1)
        ):
            self.assertIsNone(planning.claim_ready_work_item(self.conn, space="TST"))
        with mock.patch.object(
            leases, "utc_now", return_value=ended + leases.ENDED_GRACE + timedelta(minutes=1)
        ):
            taken = planning.claim_ready_work_item(self.conn, space="TST", author="worker-b")
        assert taken is not None
        self.assertEqual((reference, "worker-b"), (taken["reference"], taken["claim_ref"]))

    def test_a_resumed_launch_holds_by_the_same_session_and_lapses_by_the_same_rule(
        self,
    ) -> None:
        reference = self.item("resume and leave")
        first = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        detail = planning.get_work_item(self.conn, reference)
        session = first["client_session_id"]
        self.assertEqual(
            ("live", session, "launch"),
            (detail["claim"]["state"], detail["claim"]["session_id"], detail["claim"]["source"]),
        )
        self.assertNotIn("released", [event["action"] for event in detail["events"]])
        self.processes[1].code = 0
        executions.reap_launches(self.conn)
        self.conn.commit()
        self.assertEqual([(session, "ended")], self.sessions())
        self.assert_lapses_after_the_grace(reference)

    def launch_codex(self, reference: str, **overrides) -> dict:
        """Launch the client that announces its own session once it runs."""

        with (
            mock.patch.dict(os.environ, {"VALKAMA_CODEX_BIN": sys.executable}),
            mock.patch.object(tempfile, "tempdir", self._dir.name),
        ):
            return executions.launch_work_item(
                self.conn, self.packet(reference, client="codex", **overrides)
            )

    def announce(self, reference: str, thread: str) -> None:
        """The line the running client prints when it has minted its session."""

        runner.RUNNER._running[reference].capture.append(
            json.dumps({"type": "thread.started", "thread_id": thread})
        )

    def lease_of(self, reference: str) -> tuple[str, str, str]:
        claim = planning.get_work_item(self.conn, reference)["claim"]
        return claim["state"], claim["session_id"], claim["source"]

    def test_a_client_announcing_its_own_session_claims_for_the_launch_session(self) -> None:
        # Its identity exists only once it runs, so the launch runs it under its own id
        # from start to end, and the claim is the lease of that session.
        reference = self.item("announce it")
        started = self.launch_codex(reference)
        launched = started["launch_id"]
        self.assertEqual(launched, started["session_id"])
        self.assertEqual(("live", launched, "launch"), self.lease_of(reference))
        self.assertEqual([(launched, "active")], self.sessions())
        self.announce(reference, "thread-a")
        self.assertEqual("thread-a", runner.RUNNER.running()[0]["client_session_id"])
        # The identity it announced starts nothing, and the claim still names the launch's.
        self.assertEqual([(launched, "active")], self.sessions())
        self.assertEqual(("live", launched, "launch"), self.lease_of(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        self.conn.commit()
        # The launch's session ends under the id it opened under. The client's own is
        # recorded as ended too, for the attempt's link, and the claim reads none of it.
        self.assertEqual("ended", dict(self.sessions())[launched])
        self.assertEqual(("stale", launched, "launch"), self.lease_of(reference))
        self.assertEqual(
            {launched, "thread-a"},
            {
                link["session_id"]
                for link in execution_service.executions_for_work_item(
                    self.conn, str(planning.get_work_item(self.conn, reference)["work_item_id"])
                )[0]["sessions"]
            },
        )
        self.assert_lapses_after_the_grace(reference)
        self.assertEqual("", planning.get_work_item(self.conn, reference)["claim_ref"])

    def test_a_fresh_codex_launch_holds_by_its_signature_and_works_on_no_goal(self) -> None:
        # The claim is the lease of the launch's own id, a session no client runs under:
        # it hears nothing and answers nothing, so it names no holder, makes no participant
        # and keeps no other agent's cancel waiting for it.
        goal = str(
            planning.create_work_item(
                self.conn, space="TST", title="the goal", kind="goal", acceptance="assignment"
            )["reference"]
        )
        reference = str(
            planning.create_work_item(
                self.conn,
                space="TST",
                title="under the goal",
                parent=goal,
                state="ready",
                acceptance="assignment",
            )["reference"]
        )
        self.conn.commit()
        launched = self.launch_codex(reference)["launch_id"]
        try:
            detail = planning.get_work_item(self.conn, reference)
            self.assertEqual(
                ("codex:executor", "live", launched, "launch"),
                (detail["claim_ref"], *self.lease_of(reference)),
                "the claim holds, as the launch's lease, under the launch's signature",
            )
            self.assertEqual(
                [], participants.of_container(self.conn, read_model.item_row(self.conn, goal))
            )
            # The owner decides a cancel outside the agent's own work here, so the route the
            # cancel takes is what the answer names, and the claim stands meanwhile.
            participation.write_value(
                self.conn,
                read_model.space_identity(self.conn, "TST"),
                "cancel_outside",
                participation.HUMAN,
            )
            other = planning_calls.Identity(
                planning_calls.CONFIRMED,
                planning_calls.CLAUDE_PAIR,
                session_id="another-session",
                client="claude",
            )
            with planning_calls.bind(other, "apply_work_item_changes"):
                answer = tools.OPS["apply_work_item_changes"](
                    self.conn,
                    {
                        "id": reference,
                        "summary": {"done": "Not needed.", "next": "Nothing."},
                        "transition": {"state": "cancelled", "reason": "not needed"},
                    },
                )
            self.conn.commit()
            self.assertNotIn("waits_for_sessions", answer)
            self.assertEqual("cancel_outside", answer["waits_for_owner"]["point"])
            self.assertEqual(("live", launched, "launch"), self.lease_of(reference))
        finally:
            self.processes[0].code = 0
            executions.reap_launches(self.conn)
            self.conn.commit()

    def test_a_resumed_codex_launch_reattaches_to_the_session_its_client_announced(
        self,
    ) -> None:
        reference = self.item("resume the thread")
        self.launch_codex(reference)
        self.announce(reference, "thread-a")
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        resumed = self.launch_codex(reference, resume=True)
        argv = self.spawned[-1][0]
        self.assertEqual(["resume", "--json"], argv[2:4])
        self.assertEqual("thread-a", argv[-2], "the session comes right before the task")
        self.assertEqual([], [part for part in argv if part.startswith("launch-")])
        self.assertEqual(("thread-a", "thread-a"), (resumed["resumed_from"], resumed["session_id"]))
        self.assertEqual(("live", "thread-a", "launch"), self.lease_of(reference))
        self.assertEqual(
            "codex (session thread-a)",
            planning.get_work_item(self.conn, reference)["claim_ref"],
            "a resume runs under the client's own session, so the claim holds as it",
        )
        self.processes[1].code = 0
        executions.reap_launches(self.conn)

    def test_a_codex_launch_that_never_announced_its_session_cannot_be_resumed(self) -> None:
        # Its only link is the launch's own id, which no client can reattach to.
        reference = self.item("never announced")
        self.launch_codex(reference)
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        with self.assertRaisesRegex(runner.LaunchError, "no exact resumable codex session"):
            self.launch_codex(reference, resume=True)

    def test_a_stopped_codex_launch_keeps_the_thread_it_announced(self) -> None:
        # With or without a client hook that started the thread's own session row:
        # the hook writes no link to the attempt, so the stop has to.
        for hooked in (False, True):
            with self.subTest(hooked=hooked):
                reference = self.item(f"stop the thread, hooked={hooked}")
                thread = f"thread-{int(hooked)}"
                spawned = len(self.processes)
                started = self.launch_codex(reference)
                self.announce(reference, thread)
                if hooked:
                    sessions.op_ingest_session_event(
                        self.conn,
                        {"session_id": thread, "client": "codex", "event": "session_start"},
                    )
                executions.stop_work_item(self.conn, reference)

                detail = planning.get_work_item(self.conn, reference)
                attempt = execution_service.executions_for_work_item(
                    self.conn, str(detail["work_item_id"])
                )[0]
                self.assertEqual("cancelled", attempt["status"])
                links = {link["session_id"]: link for link in attempt["sessions"]}
                self.assertEqual({started["launch_id"], thread}, set(links))
                self.assertEqual("codex", links[thread]["client"], "a Codex session stays one")
                self.assertIn(
                    thread, [ref["value"] for ref in detail["refs"] if ref["kind"] == "session"]
                )
                self.assertEqual(
                    thread,
                    execution_service.resumable_session(
                        self.conn, str(detail["work_item_id"]), "codex"
                    ),
                )
                resumed = self.launch_codex(reference, resume=True)
                self.assertEqual(thread, resumed["resumed_from"])
                self.processes[spawned + 1].code = 0
                executions.reap_launches(self.conn)

    def test_a_stop_after_the_launch_ended_keeps_the_result_its_client_delivered(self) -> None:
        # The client delivered its result and was on its way out when Stop came: it had
        # exited before the watcher saw it, or it exits while the stop is under way, of
        # itself or of the kill. Either way the attempt's verdict is the one it delivered,
        # on Claude's output or in the file Codex writes, read before that file is cleared
        # away.
        def exits(process, *, wait_timeout: float) -> bool:  # noqa: ARG001
            process.code = 0
            return True

        cases = [(c, e) for c in ("claude", "codex") for e in ("before", "during")]
        for client, ended in cases:
            with self.subTest(client=client, ended=f"{ended} the stop"):
                reference = self.item(f"delivered by {client}, then stopped {ended} its end")
                if client == "codex":
                    self.launch_codex(reference)
                    self.announce(reference, "thread-done")
                    live = runner.RUNNER._running[reference]
                    with open(live.result_path, "w", encoding="utf-8") as handle:
                        json.dump(
                            {
                                "outcome": "complete",
                                "expected_effect": "change_required",
                                "delivery": "owned change",
                                "oracle": "focused tests passed",
                                "unresolved": "none",
                            },
                            handle,
                        )
                else:
                    executions.launch_work_item(self.conn, self.packet(reference))
                    self.deliver(reference)
                if ended == "before":
                    self.processes[-1].code = 0

                with mock.patch.object(runner.processes, "stop_process_tree", side_effect=exits):
                    stopped = executions.stop_work_item(self.conn, reference)
                detail = planning.get_work_item(self.conn, reference)
                attempt = execution_service.executions_for_work_item(
                    self.conn, str(detail["work_item_id"])
                )[0]
                self.assertEqual(
                    ("complete", "complete", 0),
                    (attempt["status"], attempt["outcome"], attempt["exit_code"]),
                )
                self.assertIn("launch outcome=complete", detail["comments"][-1]["body"])
                # Stopped is whether this stop saw the process end; the exit code is its own.
                self.assertEqual(
                    (ended == "during", 0), (stopped["stopped"], stopped.get("exit_code"))
                )
                self.assertNotIn("ending", stopped, "the answer carries no client output")
                self.assertEqual([], executions.reap_launches(self.conn), "the stop recorded it")
                if client == "codex":
                    self.assertFalse(os.path.exists(os.path.dirname(live.result_path)))
                    resumed = self.launch_codex(reference, resume=True)
                    self.assertEqual("thread-done", resumed["resumed_from"])
                    self.processes[-1].code = 0
                    executions.reap_launches(self.conn)

    def test_a_codex_launch_stopped_before_its_thread_offers_no_resume(self) -> None:
        # An older attempt announced a thread; the newest was stopped before its own
        # did. Neither the launch's own id nor the older thread is this attempt's.
        reference = self.item("stopped early")
        self.launch_codex(reference)
        self.announce(reference, "thread-older")
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        self.launch_codex(reference)
        executions.stop_work_item(self.conn, reference)
        with self.assertRaisesRegex(runner.LaunchError, "no exact resumable codex session"):
            self.launch_codex(reference, resume=True)

    def test_zero_exit_without_structured_delivery_does_not_advance(self) -> None:
        reference = self.item("empty success")
        executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("dev", detail["state"]["key"])
        self.assertIn("outcome=unexpected_no_change", detail["comments"][-1]["body"])

    def test_resume_requires_and_reuses_the_exact_client_session(self) -> None:
        reference = self.item("resume me")
        first = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        resumed = executions.launch_work_item(
            self.conn, self.packet(reference, resume=True, prompt="repair delta")
        )
        self.assertEqual(first["client_session_id"], resumed["client_session_id"])
        self.assertEqual(first["client_session_id"], resumed["resumed_from"])
        self.assertIn("--resume", self.spawned[-1][0])

    def test_resume_without_an_exact_client_identity_is_refused_before_claim(self) -> None:
        # No launch has ever run on this item, so no session row carries its
        # attempt. Guessing which session was probably meant stays forbidden.
        reference = self.item("never launched")
        with self.assertRaisesRegex(runner.LaunchError, "no exact resumable"):
            executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("ready", detail["state"]["key"])
        self.assertEqual("", detail["claim_ref"])

    def test_stale_claims_surface_only_when_nothing_has_happened(self) -> None:
        fresh = self.item("busy")
        planning.claim_work_item(self.conn, fresh, author="codex")
        planning.transition_work_item(
            self.conn, fresh, "dev", author="codex", acceptance="assignment"
        )
        self.conn.commit()
        self.assertEqual(
            [], planning_views.stale_claims(self.conn, settings=participation.load(self.conn))
        )

        old = self.item("abandoned")
        planning.claim_work_item(self.conn, old, author="ghost")
        planning.transition_work_item(
            self.conn, old, "dev", author="ghost", acceptance="assignment"
        )
        self.conn.commit()
        identity = self.conn.execute(
            "SELECT w.work_item_id FROM work_items w"
            " JOIN planning_spaces p ON p.planning_space_id = w.planning_space_id"
            " WHERE p.key || '-' || w.number = ?",
            (old,),
        ).fetchone()[0]
        self.conn.execute(
            "UPDATE work_item_events SET created_at = '2026-07-01T00:00:00Z'"
            " WHERE work_item_id = ?",
            (identity,),
        )
        self.conn.execute(
            "UPDATE work_items SET updated_at = '2026-07-01T00:00:00Z' WHERE work_item_id = ?",
            (identity,),
        )
        self.conn.commit()
        stale = planning_views.stale_claims(self.conn, settings=participation.load(self.conn))
        self.assertEqual([old], [item["reference"] for item in stale])
        self.assertEqual("ghost", stale[0]["claim_ref"])
        self.assertGreaterEqual(stale[0]["quiet_days"], 3)
        self.assertEqual(
            [old],
            [
                item["reference"]
                for item in planning_views.planning_payload(self.conn)["stale_claims"]
            ],
        )

    def test_a_failed_launch_stays_put_and_rings_the_inbox(self) -> None:
        reference = self.item("fail me")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 2
        executions.reap_launches(self.conn)
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("dev", detail["state"]["key"], "a failure is not progress")
        context = sessions.session_context(self.conn, started["client_session_id"])
        self.assertEqual("failed", context["status"])


class Elsewhere:
    """Work on a thread and a connection of its own, as the watcher's and a request's are.

    The connection is opened before the moment the work acts in, since theirs exist
    by then; `act` lets the work go and waits up to `wait` seconds for it. What it
    returned or raised is asserted on the test's thread through `finish`, because a
    failure on its own thread is only printed.
    """

    def __init__(self, work: Callable[[sqlite3.Connection], list[str]]) -> None:
        self._seen: list[str] = []
        self._ready = threading.Event()
        self._go = threading.Event()
        self._thread = threading.Thread(target=self._run, args=(work,), daemon=True)
        self._thread.start()
        self._ready.wait(10)

    def _run(self, work: Callable[[sqlite3.Connection], list[str]]) -> None:
        try:
            other = store.connect()
        except Exception as error:  # noqa: BLE001 -- reported on the test's thread
            self._seen.append(f"{type(error).__name__}: {error}")
            return
        finally:
            self._ready.set()
        try:
            if not self._go.wait(10):
                self._seen.append("never let go")
                return
            self._seen.extend(work(other))
        except Exception as error:  # noqa: BLE001 -- reported on the test's thread
            self._seen.append(f"{type(error).__name__}: {error}")
        finally:
            other.close()

    def act(self, *, wait: float) -> None:
        self._go.set()
        self._thread.join(wait)

    def finish(self, case: unittest.TestCase) -> list[str]:
        self._thread.join(15)
        case.assertFalse(self._thread.is_alive(), "the work on the other thread did not finish")
        return self._seen


class ExecutionRecordTests(LaunchHarness):
    """The row, its lifetime, and the evidence it carries."""

    def attempts(self, reference: str) -> list[dict]:
        item = planning.get_work_item(self.conn, reference)
        return execution_service.executions_for_work_item(self.conn, str(item["work_item_id"]))

    def test_the_attempt_exists_before_the_process_and_carries_its_identity(self) -> None:
        reference = self.item("record me")
        started = executions.launch_work_item(self.conn, self.packet(reference))

        attempt = self.attempts(reference)[0]
        self.assertEqual(started["execution_id"], attempt["execution_id"])
        self.assertEqual("running", attempt["status"])
        self.assertEqual("claude", attempt["client_family"])
        self.assertEqual("claude-code-execution", attempt["adapter_lineage_id"])
        self.assertEqual(started["launch_id"], attempt["launch_id"])
        self.assertEqual(
            [(started["client_session_id"], "launched")],
            [(entry["session_id"], entry["relation"]) for entry in attempt["sessions"]],
        )
        # The child was told which attempt it is, so whatever it exports can
        # name the row rather than be matched to it by time.
        _, _, environment = self.spawned[0]
        self.assertEqual(started["execution_id"], environment["VALKAMA_EXECUTION_ID"])

    def test_a_packet_refused_before_the_row_exists_leaves_no_attempt(self) -> None:
        reference = self.item("cannot start")
        with self.assertRaises(runner.LaunchError):
            executions.launch_work_item(self.conn, self.packet(reference, effort="minimal"))
        self.assertEqual([], self.attempts(reference))

    def test_a_client_lost_since_opening_the_form_is_refused_before_the_claim(self) -> None:
        reference = self.item("client removed")
        before = planning.get_work_item(self.conn, reference)
        for path in ("", os.path.join(self.repo, "removed.exe")):
            with (
                self.subTest(path=path),
                mock.patch.dict(os.environ, {"VALKAMA_CLAUDE_BIN": path}),
                mock.patch("shutil.which", return_value=None),
                self.assertRaisesRegex(runner.LaunchError, "VALKAMA_CLAUDE_BIN"),
            ):
                executions.launch_work_item(self.conn, self.packet(reference))
        self.assertEqual([], self.attempts(reference))
        item = planning.get_work_item(self.conn, reference)
        self.assertEqual(before["revision"], item["revision"])
        self.assertEqual("", item["claim_ref"])
        self.assertEqual("ready", item["state"]["key"])
        self.assertEqual([], self.spawned)

    def test_a_launch_that_never_started_closes_its_attempt_as_failed(self) -> None:
        reference = self.item("cannot spawn")

        def refuse(argv, cwd, environment):  # noqa: ARG001
            raise OSError("no such client")

        runner.RUNNER = runner.Runner(spawn=refuse)
        with self.assertRaises(runner.LaunchError):
            executions.launch_work_item(self.conn, self.packet(reference))
        attempt = self.attempts(reference)[0]
        self.assertEqual("failed", attempt["status"])
        self.assertEqual("launch_failed", attempt["outcome"])
        self.assertEqual("terminal", attempt["presence"])
        self.assertEqual(
            "ready",
            planning.get_work_item(self.conn, reference)["state"]["key"],
            "the item is exactly where it was",
        )

    def test_failed_launch_preparation_leaves_no_client_or_live_claim(self) -> None:
        for step in ("correlation", "output reader"):
            with self.subTest(step=step):
                reference = self.item(step)
                spawn = runner.RUNNER._spawn
                output = io.BytesIO()
                self.addCleanup(output.close)

                def with_output(*args, original=spawn, stream=output):
                    process = original(*args)
                    process.stdout = stream
                    return process

                # Windows also starts threads to collect Git's output before the reader starts.
                reader = mock.Mock(spec=threading.Thread)
                reader.start.side_effect = RuntimeError("cannot start new thread")
                failure = (
                    mock.patch.object(
                        executions,
                        "_correlation",
                        side_effect=sqlite3.OperationalError("unreadable"),
                    )
                    if step == "correlation"
                    else mock.patch.object(
                        runner,
                        "threading",
                        wraps=threading,
                        Thread=mock.Mock(return_value=reader),
                    )
                )
                with (
                    mock.patch.object(runner.RUNNER, "_spawn", with_output),
                    failure,
                    self.assertRaisesRegex(
                        sqlite3.OperationalError if step == "correlation" else runner.LaunchError,
                        "unreadable" if step == "correlation" else "cannot start new thread",
                    ),
                ):
                    executions.launch_work_item(self.conn, self.packet(reference))
                if step == "output reader":
                    reader.start.assert_called_once_with()
                self.assertFalse(self.spawned)
                self.assertEqual([], runner.RUNNER.running())
                self.assertFalse(self.conn.in_transaction)
                item = planning.get_work_item(self.conn, reference)
                self.assertEqual(("ready", ""), (item["state"]["key"], item["claim_ref"]))
                self.assertEqual(
                    ["launch_failed"], [row["outcome"] for row in self.attempts(reference)]
                )
                self.assertEqual(
                    0,
                    self.conn.execute(
                        "SELECT COUNT(*) FROM sessions WHERE status='active'"
                    ).fetchone()[0],
                )

    def test_a_busy_store_after_spawn_delays_the_record_not_the_launch(self) -> None:
        for until in ("running", "ended", "stop"):
            with self.subTest(until=until):
                self.busy_at_start(until)

    def busy_at_start(self, until: str) -> None:
        reference = self.item(f"busy until {until}")
        spawn = runner.RUNNER._spawn
        other_reference = self.item("another client finished")
        executions.launch_work_item(self.conn, self.packet(other_reference))
        self.deliver(other_reference)
        self.processes[-1].code = 0
        before = len(self.spawned)
        self.conn.execute("PRAGMA busy_timeout=1")
        with contextlib.closing(store.connect()) as other:

            def hold_writer(*args):
                process = spawn(*args)
                other.execute("BEGIN IMMEDIATE")
                return process

            with (
                mock.patch.object(runner.RUNNER, "_spawn", hold_writer),
                contextlib.redirect_stderr(io.StringIO()) as log,
            ):
                started = executions.launch_work_item(self.conn, self.packet(reference))
            self.assertIn(started["launch_id"], log.getvalue())
            self.assertIn("record", " ".join(started["warnings"]))
            self.assertTrue(runner.RUNNER.holds(started["execution_id"]))
            self.assertEqual("starting", self.attempts(reference)[0]["status"])
            self.assertFalse(self.conn.in_transaction)
            with self.assertRaises(runner.LaunchError):
                executions.launch_work_item(self.conn, self.packet(reference, force=True))
            if until == "ended":
                self.deliver(reference)
                self.processes[-1].code = 0
            elif until == "stop":
                self.assertTrue(executions.stop_work_item(self.conn, reference)["stopped"])
                self.assertIsNotNone(self.processes[-1].poll())
            self.assertEqual([], watchers.reap_finished_launches(self.conn))
            other.rollback()
            ordinary, *ended = watchers.reap_finished_launches(other)
            self.assertEqual(other_reference, ordinary["reference"])
            self.assertEqual("complete", self.attempts(other_reference)[0]["status"])
            if until == "running":
                self.assertEqual([], ended)
                self.assertEqual("running", self.attempts(reference)[0]["status"])
                self.assertTrue(executions.stop_work_item(other, reference)["stopped"])
            else:
                self.assertEqual(
                    [started["execution_id"]], [item["execution_id"] for item in ended]
                )
            self.assertEqual([], watchers.reap_finished_launches(other))
        self.assertEqual(before + 1, len(self.spawned))
        (attempt,) = self.attempts(reference)
        self.assertEqual("complete" if until == "ended" else "cancelled", attempt["status"])
        self.assertEqual(started["launch_id"], attempt["launch_id"])
        self.assertEqual(
            [(started["client_session_id"], "ended")],
            [(s["session_id"], s["status"]) for s in attempt["sessions"]],
        )
        self.assertEqual(
            1,
            sum(
                "launched on claude" in comment["body"]
                for comment in planning.get_work_item(self.conn, reference)["comments"]
            ),
        )
        self.assertFalse(runner.RUNNER.holds(started["execution_id"]))

    def test_a_busy_store_keeps_the_exact_ending_for_a_later_reap(self) -> None:
        self.conn.execute("PRAGMA busy_timeout=1")
        for path in ("stop", "reap"):
            with (
                self.subTest(path=path),
                contextlib.closing(store.connect()) as other,
                mock.patch.object(execution_service, "observe_outcome", return_value={}) as observe,
            ):
                reference = self.item(f"busy on {path}")
                started = executions.launch_work_item(self.conn, self.packet(reference))
                other.execute("BEGIN IMMEDIATE")
                if path == "stop":
                    self.assertTrue(executions.stop_work_item(self.conn, reference)["stopped"])
                else:
                    self.deliver(reference)
                    self.processes[-1].code = 0
                self.assertEqual([], watchers.reap_finished_launches(self.conn))
                self.assertFalse(self.conn.in_transaction)
                with self.assertRaisesRegex(runner.LaunchError, "still ending"):
                    executions.launch_work_item(self.conn, self.packet(reference, force=True))
                other.rollback()
                ended = watchers.reap_finished_launches(other)
                self.assertEqual(
                    [started["execution_id"]], [item["execution_id"] for item in ended]
                )
                self.assertEqual([], watchers.reap_finished_launches(other))
                self.assertEqual(1, observe.call_count, "do not remeasure a changed checkout")
                self.assertEqual(
                    "cancelled" if path == "stop" else "complete",
                    self.attempts(reference)[0]["status"],
                )
                self.assertEqual(
                    1,
                    other.execute(
                        "SELECT COUNT(*) FROM session_events WHERE session_id=? AND kind='session_end'",
                        (started["session_id"],),
                    ).fetchone()[0],
                )

    def test_a_reader_blocking_commit_keeps_the_rolled_back_ending(self) -> None:
        reference = self.item("busy at commit")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        self.deliver(reference)
        self.processes[0].code = 0
        # A rollback journal lets the writer begin, but a reader prevents commit.
        self.conn.execute("PRAGMA journal_mode=DELETE")
        self.conn.execute("PRAGMA busy_timeout=1")
        with contextlib.closing(sqlite3.connect(os.environ["VALKAMA_DB"])) as reader:
            reader.execute("BEGIN")
            reader.execute("SELECT COUNT(*) FROM executions").fetchone()
            self.assertEqual([], executions.reap_launches(self.conn))
            self.assertFalse(self.conn.in_transaction)
        self.assertEqual("running", self.attempts(reference)[0]["status"])
        (ended,) = executions.reap_launches(self.conn)
        self.assertEqual(started["execution_id"], ended["execution_id"])
        self.assertEqual("complete", self.attempts(reference)[0]["status"])
        self.assertEqual(
            "ended", sessions.session_context(self.conn, started["session_id"])["status"]
        )
        self.assertEqual([], executions.reap_launches(self.conn))

    def test_the_verdict_and_session_end_become_visible_together(self) -> None:
        for path in ("stop", "reap"):
            with self.subTest(path=path):
                self.read_each_commit(path)

    def read_each_commit(self, path: str) -> None:
        reference = self.item(f"atomic {path}")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        reader = self.conn
        visible: list[tuple[str, str]] = []
        observed_inside_write = []

        class InspectCommits(sqlite3.Connection):
            def commit(self) -> None:
                super().commit()
                row = reader.execute(
                    "SELECT e.status, s.status FROM executions e JOIN sessions s ON s.id=?"
                    " WHERE e.execution_id=?",
                    (started["session_id"], started["execution_id"]),
                ).fetchone()
                visible.append((row[0], row[1]))
                if not reader.in_transaction and (row[0] == "running") != (row[1] == "active"):
                    # Another writer can now prevent the second half being written.
                    reader.execute("BEGIN IMMEDIATE")

        with contextlib.closing(
            sqlite3.connect(os.environ["VALKAMA_DB"], timeout=0.001, factory=InspectCommits)
        ) as writer:
            writer.row_factory = sqlite3.Row

            def observe(*_args):
                observed_inside_write.append(writer.in_transaction)
                return {}

            with mock.patch.object(execution_service, "observe_outcome", side_effect=observe):
                if path == "stop":
                    self.assertTrue(executions.stop_work_item(writer, reference)["stopped"])
                else:
                    self.deliver(reference)
                    self.processes[-1].code = 0
                    watchers.reap_finished_launches(writer)
            reader.rollback()
            self.assertFalse(writer.in_transaction)
        expected = "cancelled" if path == "stop" else "complete"
        self.assertEqual({(expected, "ended")}, set(visible))
        self.assertEqual([False], observed_inside_write, "Git must not hold the store lock")
        self.assertEqual([], watchers.reap_finished_launches(reader))

    def test_a_lock_after_a_committed_ending_must_not_replay_it(self) -> None:
        reference = self.item("busy after the verdict")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        self.deliver(reference)
        self.processes[0].code = 0
        self.conn.execute("PRAGMA busy_timeout=1")
        comment = planning.comment_work_item
        with contextlib.closing(store.connect()) as other:

            def hold_after_verdict(*args, **kwargs):
                other.execute("BEGIN IMMEDIATE")
                return comment(*args, **kwargs)

            with (
                mock.patch.object(planning, "comment_work_item", side_effect=hold_after_verdict),
                contextlib.redirect_stderr(io.StringIO()) as log,
            ):
                ended = watchers.reap_finished_launches(self.conn)
            self.assertIn("database is locked", log.getvalue())
            self.assertFalse(self.conn.in_transaction)
            self.assertEqual([reference], [item["reference"] for item in ended])
            self.assertEqual("complete", self.attempts(reference)[0]["status"])
            other.rollback()
            self.assertEqual([], watchers.reap_finished_launches(other))
            self.assertEqual(
                1,
                other.execute(
                    "SELECT COUNT(*) FROM session_events WHERE session_id=? AND kind='session_end'",
                    (started["session_id"],),
                ).fetchone()[0],
            )

    def test_a_rejected_start_note_cannot_block_other_endings_or_lose_the_attempt(self) -> None:
        delayed = self.item("missing launch note")
        ordinary = self.item("ordinary delivery")
        other = executions.launch_work_item(self.conn, self.packet(ordinary))
        self.deliver(ordinary)
        self.processes[0].code = 0
        comment = planning.comment_work_item

        def reject_launch(conn, reference, body, **kwargs):
            if reference == delayed and body.startswith("launched on"):
                raise sqlite3.IntegrityError("private diagnostic detail")
            return comment(conn, reference, body, **kwargs)

        with (
            mock.patch.object(planning, "comment_work_item", side_effect=reject_launch),
            contextlib.redirect_stderr(io.StringIO()) as log,
        ):
            started = executions.launch_work_item(self.conn, self.packet(delayed))
            ended = watchers.reap_finished_launches(self.conn)
            self.assertEqual([other["execution_id"]], [entry["execution_id"] for entry in ended])
            self.assertEqual("complete", self.attempts(ordinary)[0]["status"])
            self.assertEqual("running", self.attempts(delayed)[0]["status"])
            with self.assertRaises(runner.LaunchError):
                executions.launch_work_item(self.conn, self.packet(delayed, force=True))
            self.deliver(delayed)
            self.processes[1].code = 0
            self.assertEqual(
                [delayed],
                [entry["reference"] for entry in watchers.reap_finished_launches(self.conn)],
            )
        self.assertIn(started["launch_id"], log.getvalue())
        self.assertNotIn("private diagnostic detail", log.getvalue())
        self.assertEqual("complete", self.attempts(delayed)[0]["status"])
        self.assertEqual(2, len(self.spawned))

    def test_a_rejected_start_row_keeps_its_ending_until_it_can_be_recorded(self) -> None:
        delayed = self.item("missing launch row")
        ordinary = self.item("independent launch")
        executions.launch_work_item(self.conn, self.packet(ordinary))
        self.processes[0].code = 0
        with (
            mock.patch.object(
                execution_service, "mark_running", side_effect=sqlite3.IntegrityError("refused")
            ),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            started = executions.launch_work_item(self.conn, self.packet(delayed))
            self.deliver(delayed)
            self.processes[1].code = 0
            self.assertEqual(
                [ordinary],
                [entry["reference"] for entry in watchers.reap_finished_launches(self.conn)],
            )
            self.assertEqual("partial", self.attempts(ordinary)[0]["status"])
            self.assertTrue(runner.RUNNER.holds(started["execution_id"]))
            with self.assertRaises(runner.LaunchError):
                executions.launch_work_item(self.conn, self.packet(delayed, force=True))
        self.assertEqual(
            [delayed], [entry["reference"] for entry in watchers.reap_finished_launches(self.conn)]
        )
        self.assertEqual("complete", self.attempts(delayed)[0]["status"])
        self.assertEqual(2, len(self.spawned))

    def test_a_lost_start_acknowledgement_never_replays_a_committed_start(self) -> None:
        reference = self.item("commit succeeded")

        class LostReply(sqlite3.Connection):
            def commit(self) -> None:
                super().commit()
                if self.execute("SELECT 1 FROM executions WHERE status='running'").fetchone():
                    raise sqlite3.OperationalError("lost reply")

        with contextlib.closing(
            sqlite3.connect(os.environ["VALKAMA_DB"], factory=LostReply)
        ) as writer:
            writer.row_factory = sqlite3.Row
            with contextlib.redirect_stderr(io.StringIO()):
                started = executions.launch_work_item(writer, self.packet(reference))
        self.assertEqual("running", self.attempts(reference)[0]["status"])
        self.processes[0].code = 0
        self.assertEqual(
            [reference],
            [entry["reference"] for entry in watchers.reap_finished_launches(self.conn)],
        )
        self.assertEqual(
            1,
            self.conn.execute(
                "SELECT COUNT(*) FROM session_events WHERE session_id=? AND kind='session_start'",
                (started["session_id"],),
            ).fetchone()[0],
        )
        self.assertEqual(1, len(self.spawned))

    def test_unreadable_checkout_evidence_does_not_hide_history_or_keep_a_session_live(
        self,
    ) -> None:
        too_deep = "[" * 100_000 + "]" * 100_000
        for label, broken in (("syntax", "{"), ("integer", "9" * 5000), ("nested", too_deep)):
            with self.subTest(label=label):
                reference = self.item(f"damaged baseline {label}")
                started = executions.launch_work_item(self.conn, self.packet(reference))
                self.conn.execute(
                    "UPDATE executions SET base_artifact_json=? WHERE execution_id=?",
                    (broken, started["execution_id"]),
                )
                self.conn.commit()
                self.deliver(reference)
                self.processes[-1].code = 0
                watchers.reap_finished_launches(self.conn)
                with self.subTest(check="session"):
                    self.assertEqual(
                        "ended",
                        sessions.session_context(self.conn, started["session_id"])["status"],
                    )
                attempt = self.attempts(reference)[0]
                self.assertIsNone(attempt["base_artifact"])
                self.assertEqual("complete", attempt["status"])
                self.assertEqual("complete", attempt["result"]["outcome"])

    def test_reaping_closes_the_attempt_with_the_runners_verdict(self) -> None:
        reference = self.item("finish me")
        executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)

        attempt = self.attempts(reference)[0]
        self.assertEqual(0, attempt["exit_code"])
        self.assertIsNotNone(attempt["ended_at"])
        # A zero exit with no structured delivery is not a delivery, and the
        # attempt records the same verdict the item's history does.
        self.assertEqual("unexpected_no_change", attempt["outcome"])
        self.assertEqual("partial", attempt["status"])

    def test_stopping_cancels_the_attempt_rather_than_leaving_it_running(self) -> None:
        reference = self.item("stop me")
        executions.launch_work_item(self.conn, self.packet(reference))
        executions.stop_work_item(self.conn, reference)
        self.assertEqual(1, len(self.stopped), "the stop was not requested")
        attempt = self.attempts(reference)[0]
        self.assertEqual("cancelled", attempt["status"])
        self.assertIsNotNone(attempt["ended_at"])

    def test_an_unconfirmed_stop_leaves_the_attempt_live_until_its_end_is_seen(self) -> None:
        reference = self.item("hard to stop")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        with mock.patch.object(runner.processes, "stop_process_tree", return_value=False):
            stopped = executions.stop_work_item(self.conn, reference)

        # The process still runs, so nothing about the attempt has ended.
        self.assertEqual((False, False), (stopped["stopped"], stopped["tree"]))
        attempt = self.attempts(reference)[0]
        self.assertEqual(("running", None), (attempt["status"], attempt["ended_at"]))
        session = started["client_session_id"]
        self.assertEqual("active", sessions.session_context(self.conn, session)["status"])
        detail = planning.get_work_item(self.conn, reference)
        self.assertIn("not confirmed", detail["comments"][-1]["body"])
        self.assertEqual(
            ("live", session), (detail["claim"]["state"], detail["claim"]["session_id"])
        )
        with self.assertRaisesRegex(runner.LaunchError, "already has a running launch"):
            executions.launch_work_item(self.conn, self.packet(reference, resume=True))

        # It ends later, of the kill the stop sent, with the exit code that kill gives.
        # The reap records that ending once, as the stop the owner asked for rather than
        # a failure of the client, and Stop then finds nothing.
        self.processes[0].code = 1
        self.assertEqual(
            [reference], [item["reference"] for item in executions.reap_launches(self.conn)]
        )
        attempt = self.attempts(reference)[0]
        self.assertEqual(
            ("cancelled", "cancelled", 1),
            (attempt["status"], attempt["outcome"], attempt["exit_code"]),
        )
        self.assertEqual("ended", sessions.session_context(self.conn, session)["status"])
        self.assertIn(
            "launch stopped from the platform",
            planning.get_work_item(self.conn, reference)["comments"][-1]["body"],
        )
        with self.assertRaisesRegex(runner.LaunchError, "no launch in this platform"):
            executions.stop_work_item(self.conn, reference)
        self.assertEqual(attempt["revision"], self.attempts(reference)[0]["revision"])
        self.assertEqual(1, len(self.processes))

    def test_a_stopped_launch_whose_ending_cannot_be_recorded_still_closes_cancelled(
        self,
    ) -> None:
        reference = self.item("hard to stop, hard to record")
        executions.launch_work_item(self.conn, self.packet(reference))
        with mock.patch.object(runner.processes, "stop_process_tree", return_value=False):
            executions.stop_work_item(self.conn, reference)
        self.processes[0].code = 1
        unreadable = OSError("checkout unreadable")
        with (
            mock.patch.object(execution_service, "observe_outcome", side_effect=unreadable),
            contextlib.redirect_stderr(io.StringIO()) as warned,
        ):
            executions.reap_launches(self.conn)
        self.assertIn("could not record the ending", warned.getvalue())
        attempt = self.attempts(reference)[0]
        self.assertEqual(
            ("cancelled", "cancelled", 1),
            (attempt["status"], attempt["outcome"], attempt["exit_code"]),
        )

    def test_a_client_that_delivers_after_a_stop_that_left_it_running_keeps_its_verdict(
        self,
    ) -> None:
        # The stop's kill fails, or cannot see the client end, and the client runs on
        # to the result it delivers: that result is the attempt's verdict, not the stop.
        left_running = {
            "the kill failed": {"side_effect": OSError("access denied")},
            "the kill was not seen to work": {"return_value": False},
        }
        for case, stop in left_running.items():
            with self.subTest(case=case):
                reference = self.item(case)
                executions.launch_work_item(self.conn, self.packet(reference))
                with mock.patch.object(runner.processes, "stop_process_tree", **stop):
                    with contextlib.redirect_stderr(io.StringIO()):
                        executions.stop_work_item(self.conn, reference)
                self.assertEqual("running", self.attempts(reference)[0]["status"])
                self.deliver(reference)
                self.processes[-1].code = 0
                executions.reap_launches(self.conn)
                attempt = self.attempts(reference)[0]
                self.assertEqual(
                    ("complete", "complete", 0),
                    (attempt["status"], attempt["outcome"], attempt["exit_code"]),
                )
                self.assertIn(
                    "launch outcome=complete",
                    planning.get_work_item(self.conn, reference)["comments"][-1]["body"],
                )

    def test_a_stop_whose_kill_raises_is_unconfirmed_and_the_end_keeps_what_the_client_left(
        self,
    ) -> None:
        # The kill raises: the stop is unconfirmed whatever the process did meanwhile, and
        # the reap records its end. A client that ends with no result of its own ended of
        # the stop; one that had delivered its result and exited as the kill failed keeps
        # the verdict it delivered.
        for delivered in (False, True):
            with self.subTest(delivered=delivered):
                reference = self.item(f"the kill raises, delivered={delivered}")
                started = executions.launch_work_item(self.conn, self.packet(reference))
                process = self.processes[-1]
                if delivered:
                    self.deliver(reference)

                def raises(stopping, *, wait_timeout: float, exits: bool = delivered) -> bool:  # noqa: ARG001
                    if exits:
                        stopping.code = 0
                    raise OSError("access denied")

                refused = mock.patch.object(
                    runner.processes, "stop_process_tree", side_effect=raises
                )
                with refused, contextlib.redirect_stderr(io.StringIO()) as logged:
                    stopped = executions.stop_work_item(self.conn, reference)
                self.assertEqual(
                    (False, None, False, True),
                    (
                        stopped["stopped"],
                        stopped["exit_code"],
                        stopped["tree"],
                        stopped.get("failed"),
                    ),
                )
                self.assertIn("OSError: access denied", logged.getvalue())
                self.assertEqual("running", self.attempts(reference)[0]["status"])
                self.assertEqual(
                    "stop not confirmed: stopping the launch's processes failed; stop it again,"
                    " or its ending is recorded when it exits",
                    planning.get_work_item(self.conn, reference)["comments"][-1]["body"],
                )
                self.assertEqual(
                    [reference], [live["reference"] for live in runner.RUNNER.running()]
                )

                if not delivered:
                    process.code = 1  # the kill landed after all
                executions.reap_launches(self.conn)
                attempt = self.attempts(reference)[0]
                self.assertEqual(
                    ("complete", "complete", 0) if delivered else ("cancelled", "cancelled", 1),
                    (attempt["status"], attempt["outcome"], attempt["exit_code"]),
                )
                session = sessions.session_context(self.conn, started["client_session_id"])
                self.assertEqual("ended", session["status"])

    def test_a_launch_during_a_stop_is_refused_and_the_stop_closes_once(self) -> None:
        reference = self.item("stop then resume")
        executions.launch_work_item(self.conn, self.packet(reference))
        before = planning.get_work_item(self.conn, reference)
        refused: list[str] = []

        def stopping(process, *, wait_timeout: float) -> bool:  # noqa: ARG001
            process.kill()
            other = store.connect()
            try:
                executions.launch_work_item(other, self.packet(reference, resume=True))
            except runner.LaunchError as error:
                refused.append(str(error))
            finally:
                other.close()
            executions.reap_launches(self.conn)
            return True

        with mock.patch.object(runner.processes, "stop_process_tree", side_effect=stopping):
            stopped = executions.stop_work_item(self.conn, reference)

        self.assertTrue(stopped["stopped"])
        self.assertEqual(1, len(refused), "a second launch started while the first was stopping")
        self.assertIn("is being stopped", refused[0])
        self.assertEqual(1, len(self.processes))
        attempts = self.attempts(reference)
        self.assertEqual(["cancelled"], [attempt["status"] for attempt in attempts])
        after = planning.get_work_item(self.conn, reference)
        self.assertEqual(before["claim"]["session_id"], after["claim"]["session_id"])
        self.assertEqual(
            1,
            sum("launch stopped" in comment["body"] for comment in after["comments"]),
            "the stop is recorded once",
        )

    def test_a_launch_that_ends_before_its_start_is_recorded_ends_once(self) -> None:
        # The process is registered before the launch records its start. The watcher
        # reaps on a thread and a connection of its own, and a person may press Stop:
        # here either runs in that moment, after a client that exited at once.
        for path in ("reap", "stop"):
            with self.subTest(path=path):
                self.end_in_the_launch_gap(path)

    def end_in_the_launch_gap(self, path: str) -> None:
        reference = self.item(f"gone at once by {path}")
        ingest = executions.op_ingest_session_event

        def end(other: sqlite3.Connection) -> list[str]:
            if path == "reap":
                return [item["reference"] for item in executions.reap_launches(other)]
            executions.stop_work_item(other, reference)
            return ["stopped"]

        elsewhere = Elsewhere(end)

        def start_then_end(conn: sqlite3.Connection, event: dict) -> object:
            answer = ingest(conn, event)
            if event["event"] == "session_start":
                self.processes[-1].code = 0
                elsewhere.act(wait=10)
            return answer

        with mock.patch.object(executions, "op_ingest_session_event", side_effect=start_then_end):
            started = executions.launch_work_item(self.conn, self.packet(reference))
        seen = elsewhere.finish(self)
        if path == "reap":
            self.assertEqual([], seen, "the launch was ended before its start was recorded")
        else:
            self.assertEqual(
                [f"LaunchError: work item {reference} is still starting; stop it again"], seen
            )
        self.assertEqual("running", self.attempts(reference)[0]["status"])

        self.assertEqual(
            [reference], [item["reference"] for item in executions.reap_launches(self.conn)]
        )
        attempt = self.attempts(reference)[0]
        self.assertEqual(
            ("partial", "unexpected_no_change"), (attempt["status"], attempt["outcome"])
        )
        self.assertIsNotNone(attempt["ended_at"])
        session = sessions.session_context(self.conn, started["client_session_id"])
        self.assertEqual("ended", session["status"])
        self.assertEqual([], runner.RUNNER.running())
        self.assertEqual([], executions.reap_launches(self.conn))

    def test_a_resume_and_the_earlier_attempts_end_never_interleave(self) -> None:
        # A resume runs under the session the earlier attempt ran under, and that
        # attempt's end ends the session unless an attempt still running carries it.
        # Recorded between the resume's claim and its start, the end would end the
        # session the claim names, and anybody asking for the item would take it over
        # as abandoned. The watcher's reap or a stop hands that end over before the
        # resume, which is then refused until the end is recorded, or after it.
        for path in ("reap", "stop"):
            with self.subTest(handed="before the resume", path=path):
                self.resume_while_ending(path)
        with self.subTest(handed="after the resume's start"):
            self.end_after_the_resumes_start()

    def resume_while_ending(self, path: str) -> None:
        reference = self.item(f"resumed while ending by {path}")
        first = executions.launch_work_item(self.conn, self.packet(reference))
        shared = first["client_session_id"]
        if path == "reap":
            self.processes[-1].code = 0
            taken = runner.RUNNER.reap()
            self.assertEqual([reference], [item["reference"] for item in taken])
            handed = mock.patch.object(runner.RUNNER, "reap", return_value=taken)
        else:
            released = runner.RUNNER.stop(reference)
            self.assertTrue(released["stopped"])
            handed = mock.patch.object(runner.RUNNER, "stop", return_value=released)

        spawned = len(self.processes)
        with self.assertRaisesRegex(runner.LaunchError, "is still ending; launch it again"):
            executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        self.assertEqual(spawned, len(self.processes), "the refused resume spawned nothing")
        self.assertEqual(
            [first["execution_id"]], [a["execution_id"] for a in self.attempts(reference)]
        )
        claim = planning.get_work_item(self.conn, reference)["claim"]
        self.assertEqual(("live", shared), (claim["state"], claim["session_id"]))

        # The end is recorded as the watcher or the stop would, and the item is free.
        with handed:
            if path == "reap":
                executions.reap_launches(self.conn)
            else:
                executions.stop_work_item(self.conn, reference)
        self.assertEqual("ended", sessions.session_context(self.conn, shared)["status"])
        second = executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        self.assert_resumed(reference, first, second, "partial" if path == "reap" else "cancelled")

    def end_after_the_resumes_start(self) -> None:
        # The earlier process ended unseen: the resume keeps its ending for the next
        # reap, which hands it over once the resume has recorded its start.
        reference = self.item("resumed before its end was seen")
        first = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[-1].code = 0
        second = executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        self.assertEqual(
            [first["execution_id"]],
            [item["execution_id"] for item in executions.reap_launches(self.conn)],
        )
        self.assert_resumed(reference, first, second, "partial")

    def assert_resumed(self, reference: str, first: dict, second: dict, earlier: str) -> None:
        """The resume runs under the shared session, which the earlier end left running."""

        shared = first["client_session_id"]
        self.assertEqual(shared, second["client_session_id"], "a resume shares the session")
        statuses = {a["execution_id"]: a["status"] for a in self.attempts(reference)}
        self.assertEqual(
            {first["execution_id"]: earlier, second["execution_id"]: "running"}, statuses
        )
        # The note is written only when the earlier attempt's end is recorded: an end
        # that failed still closes its row with the same verdict (`reap_launches`).
        earlier_note = (
            "launch outcome=unexpected_no_change exit_code=0"
            if earlier == "partial"
            else "launch stopped from the platform"
        )
        item = planning.get_work_item(self.conn, reference)
        self.assertEqual(
            1,
            sum(comment["body"].startswith(earlier_note) for comment in item["comments"]),
            "the earlier attempt's end is recorded once",
        )
        self.assertEqual("active", sessions.session_context(self.conn, shared)["status"])
        claim = item["claim"]
        self.assertEqual(("live", shared), (claim["state"], claim["session_id"]))

        # The resume's own end is the session's end.
        self.processes[-1].code = 0
        self.assertEqual(
            [second["execution_id"]],
            [item["execution_id"] for item in executions.reap_launches(self.conn)],
        )
        self.assertEqual("ended", sessions.session_context(self.conn, shared)["status"])

    def test_a_resume_waits_for_every_end_of_its_item_one_reap_hands_over(self) -> None:
        # The earlier attempt ended unseen, the resume that found it so ended too, and
        # one reap hands over both. The earlier end recorded frees nothing: a resume
        # before the later end is recorded would have that end end its claim's session.
        reference = self.item("two ends in one reap")
        first = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[-1].code = 0
        second = executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        self.processes[-1].code = 0
        record = executions._record_ending
        refused: list[str] = []

        def resume_then_record(conn: sqlite3.Connection, item: dict) -> None:
            if item["execution_id"] == second["execution_id"]:
                other = store.connect()
                try:
                    executions.launch_work_item(other, self.packet(reference, resume=True))
                except runner.LaunchError as error:
                    refused.append(str(error))
                finally:
                    other.close()
            record(conn, item)

        with mock.patch.object(executions, "_record_ending", side_effect=resume_then_record):
            reaped = executions.reap_launches(self.conn)
        self.assertEqual(
            [first["execution_id"], second["execution_id"]],
            [item["execution_id"] for item in reaped],
        )
        self.assertEqual([f"work item {reference} is still ending; launch it again"], refused)
        self.assertEqual(2, len(self.processes), "the refused resume spawned nothing")

        third = executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        shared = first["client_session_id"]
        self.assertEqual(shared, third["client_session_id"])
        self.assertEqual("active", sessions.session_context(self.conn, shared)["status"])
        claim = planning.get_work_item(self.conn, reference)["claim"]
        self.assertEqual(("live", shared), (claim["state"], claim["session_id"]))
        self.processes[-1].code = 0
        executions.reap_launches(self.conn)

    def test_an_escape_from_one_ends_record_holds_no_other_item(self) -> None:
        # Not an Exception, so the batch stops at the first end. Nothing records the
        # rest later, and their items are launched again rather than held to a restart.
        class Escape(BaseException):
            pass

        escaped, left = self.item("escapes"), self.item("left unrecorded")
        for reference in (escaped, left):
            executions.launch_work_item(self.conn, self.packet(reference))
            self.processes[-1].code = 0
        with (
            mock.patch.object(executions, "_record_ending", side_effect=Escape()),
            self.assertRaises(Escape),
        ):
            executions.reap_launches(self.conn)
        self.assertEqual([], runner.RUNNER.running())
        for reference in (escaped, left):
            with runner.RUNNER.reserve(reference):
                pass

    def test_an_attempt_left_open_with_no_process_does_not_keep_a_session_running(self) -> None:
        # An attempt whose ending could not be recorded, nor its row closed, stays open
        # with no process behind it. The resume of its session ends that session all the same.
        reference = self.item("left open")
        first = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[-1].code = 1
        refused = sqlite3.OperationalError("disk I/O error")
        with (
            mock.patch.object(execution_service, "close_execution", side_effect=refused),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            executions.reap_launches(self.conn)
        left = {a["execution_id"]: a["ended_at"] for a in self.attempts(reference)}
        self.assertEqual({first["execution_id"]: None}, left, "the row stays open")

        second = executions.launch_work_item(self.conn, self.packet(reference, resume=True))
        shared = first["client_session_id"]
        self.assertEqual(shared, second["client_session_id"])
        self.assertEqual("active", sessions.session_context(self.conn, shared)["status"])
        self.processes[-1].code = 0
        executions.reap_launches(self.conn)
        self.assertEqual("ended", sessions.session_context(self.conn, shared)["status"])

    def test_a_closed_attempt_is_not_marked_running_again(self) -> None:
        reference = self.item("closed first")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        closed = self.attempts(reference)[0]
        execution_service.mark_running(
            self.conn, started["execution_id"], launch_id=started["launch_id"], cwd=self.repo
        )
        self.conn.commit()
        after = self.attempts(reference)[0]
        self.assertEqual(
            (closed["status"], closed["ended_at"], closed["revision"]),
            (after["status"], after["ended_at"], after["revision"]),
        )

    def test_a_restart_closes_attempts_it_can_no_longer_see(self) -> None:
        reference = self.item("orphan me")
        executions.launch_work_item(self.conn, self.packet(reference))
        # A new process has a new runner and knows nothing of the old one.
        closed = execution_service.close_open_executions(self.conn, "the platform restarted")
        self.conn.commit()
        self.assertEqual(1, closed)
        attempt = self.attempts(reference)[0]
        self.assertEqual("cancelled", attempt["status"])
        self.assertIn("restarted", str(attempt["result"]["oracle"]))
        stored = self.conn.execute(
            "SELECT result_json FROM executions WHERE execution_id = ?", (attempt["execution_id"],)
        ).fetchone()
        self.assertEqual("cancelled", json.loads(stored[0])["outcome"])
        self.assertEqual(
            0,
            execution_service.close_open_executions(self.conn),
            "a second sweep has nothing left to close",
        )

    def test_history_includes_the_outcome_of_a_restart_recorded_without_it(self) -> None:
        reference = self.item("closed by a previous restart")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        old_result = {"delivery": "", "oracle": "restarted", "unresolved": "", "structured": False}
        execution_service.close_execution(
            self.conn,
            started["execution_id"],
            status="cancelled",
            outcome="cancelled",
            result=old_result,
        )
        self.conn.commit()
        self.assertEqual(
            {**old_result, "outcome": "cancelled"}, self.attempts(reference)[0]["result"]
        )
        self.assertFalse(self.conn.in_transaction)

    def test_waiting_is_derived_from_the_session_rather_than_stored(self) -> None:
        reference = self.item("wait for me")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        self.assertEqual("live", self.attempts(reference)[0]["presence"])

        sessions.op_ingest_session_event(
            self.conn,
            {"session_id": started["client_session_id"], "client": "claude", "event": "turn_end"},
        )
        self.assertEqual("waiting", self.attempts(reference)[0]["presence"])
        # And it stops being true when work resumes, with nothing written to
        # the execution row in either direction.
        sessions.op_ingest_session_event(
            self.conn,
            {
                "session_id": started["client_session_id"],
                "client": "claude",
                "event": "session_start",
            },
        )
        self.assertEqual("live", self.attempts(reference)[0]["presence"])

    def test_a_session_can_name_the_attempt_it_belongs_to(self) -> None:
        reference = self.item("look me up")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        found = execution_service.execution_for_session(self.conn, started["client_session_id"])
        self.assertIsNotNone(found)
        assert found is not None
        self.assertEqual(started["execution_id"], found["execution_id"])
        self.assertEqual(reference, found["work_item"])
        self.assertIsNone(execution_service.execution_for_session(self.conn, "not-a-session"))


class ResultClassificationTests(unittest.TestCase):
    """What a finished attempt meant, asked of the module that owns the answer.

    These were runner tests while the runner held the vocabularies and the
    classifier. Nothing about them is process shape: they are about which
    outcome a claim earns, which is why they moved with the code.
    """

    def classify(
        self,
        *,
        delivery: dict | None = None,
        exit_code: int = 0,
        expected_effect: str = "change_required",
        review_mode: str = "",
    ) -> dict:
        lines = [json.dumps({"structured_output": delivery})] if delivery is not None else []
        return execution_results.classify(
            client="claude",
            expected_effect=expected_effect,
            review_mode=review_mode,
            exit_code=exit_code,
            lines=lines,
        )

    def test_zero_exit_without_delivery_is_not_complete(self) -> None:
        result = self.classify()
        self.assertEqual("unexpected_no_change", result["outcome"])
        self.assertFalse(result["structured"])

    def test_nonzero_exit_without_delivery_is_refused(self) -> None:
        result = self.classify(exit_code=2)
        self.assertEqual("refused", result["outcome"])
        self.assertFalse(result["structured"])

    def test_verified_no_change_is_accepted_only_when_the_packet_allows_it(self) -> None:
        delivery = {
            "outcome": "expected_no_change",
            "expected_effect": "no_change_acceptable",
            "delivery": "no owned artifact needed a change",
            "oracle": "the named comparison matched",
            "unresolved": "none",
        }
        self.assertEqual(
            "expected_no_change",
            self.classify(delivery=delivery, expected_effect="no_change_acceptable")["outcome"],
        )

    def test_no_change_claim_is_unexpected_when_a_change_was_required(self) -> None:
        delivery = {
            "outcome": "expected_no_change",
            "expected_effect": "change_required",
            "delivery": "nothing changed",
            "oracle": "no diff",
            "unresolved": "required change is absent",
        }
        self.assertEqual("unexpected_no_change", self.classify(delivery=delivery)["outcome"])

    def test_invalid_or_contradictory_structured_results_are_partial(self) -> None:
        cases = (
            ("unknown outcome", {"outcome": "success", "expected_effect": "change_required"}, 0),
            (
                "wrong expected effect",
                {"outcome": "complete", "expected_effect": "read_only_finding"},
                0,
            ),
            ("nonzero complete", {"outcome": "complete", "expected_effect": "change_required"}, 7),
        )
        for label, fields, exit_code in cases:
            with self.subTest(label=label):
                delivery = {
                    **fields,
                    "delivery": "claimed delivery",
                    "oracle": "claimed oracle",
                    "unresolved": "none",
                }
                self.assertEqual(
                    "partial", self.classify(delivery=delivery, exit_code=exit_code)["outcome"]
                )

    def test_delivery_must_match_the_shape_sent_to_the_client(self) -> None:
        claim = {"outcome": "complete", "expected_effect": "change_required"}
        full = {**claim, "delivery": "done", "oracle": "checked", "unresolved": ""}
        for result in (
            claim,
            {**full, "delivery": 12},
            {**full, "oracle": None},
            {**full, "unresolved": []},
            {**full, "extra": True},
            {**full, "review_verdict": {}},
            {**full, "dispositions": "none"},
        ):
            with self.subTest(result=result):
                self.assertEqual("partial", self.classify(delivery=result)["outcome"])

        for finding in (
            {"status": "resolved"},
            {"finding": "F-1", "status": "resolved", "rationale": False},
            {"finding": "F-1", "status": "resolved", "rationale": "done", "extra": 1},
        ):
            with self.subTest(finding=finding):
                result = {**full, "review_verdict": "ship", "dispositions": [finding]}
                self.assertEqual(
                    "partial",
                    self.classify(delivery=result, review_mode="acceptance_review")["outcome"],
                )

    def test_a_review_verdict_is_text_even_when_the_client_returns_a_collection(self) -> None:
        for verdict in (["ship"], {"ship": True}):
            with self.subTest(verdict=verdict):
                result = self.classify(
                    delivery={
                        "outcome": "complete",
                        "expected_effect": "change_required",
                        "delivery": "done",
                        "oracle": "checked",
                        "unresolved": "",
                        "review_verdict": verdict,
                        "dispositions": [],
                    },
                    review_mode="acceptance_review",
                )
                self.assertEqual("partial", result["outcome"])
                self.assertEqual("", result["review_verdict"])

    def test_an_unreadable_result_is_distinct_from_a_missing_delivery(self) -> None:
        with tempfile.TemporaryDirectory() as root:
            path = os.path.join(root, "result.json")

            def read() -> dict:
                return execution_results.classify(
                    client="codex",
                    expected_effect="change_required",
                    review_mode="",
                    exit_code=0,
                    lines=[],
                    result_path=path,
                )

            self.assertEqual("unexpected_no_change", read()["outcome"])
            with open(path, "wb") as handle:
                handle.write(bytes([255]))
            for failure in (PermissionError, OSError, FileNotFoundError):
                with (
                    self.subTest(failure=failure),
                    mock.patch("builtins.open", side_effect=failure),
                ):
                    result = read()
                    absent = failure is FileNotFoundError
                    self.assertEqual(
                        "unexpected_no_change" if absent else "partial", result["outcome"]
                    )
                    self.assertFalse(result["structured"])
                    if not absent:
                        self.assertIn("could not", result["oracle"])
            self.assertEqual("partial", read()["outcome"])

    def test_only_the_driver_transport_can_deliver_a_result(self) -> None:
        claim = {
            "outcome": "complete",
            "expected_effect": "change_required",
            "delivery": "owned change",
            "oracle": "tests passed",
            "unresolved": "",
        }

        def classify(client: str, path: str, lines: list[str]) -> dict:
            return execution_results.classify(
                client=client,
                expected_effect="change_required",
                review_mode="",
                exit_code=0,
                lines=lines,
                result_path=path,
            )

        with tempfile.TemporaryDirectory() as root:
            path = os.path.join(root, "result.json")
            narration = [json.dumps(claim)]
            self.assertFalse(classify("codex", path, narration)["structured"])
            for content in ("not JSON", "9" * 5000, "[" * 1500 + "]" * 1500):
                with self.subTest(first=content[0]):
                    with open(path, "w", encoding="utf-8") as handle:
                        handle.write(content)
                    self.assertFalse(classify("codex", path, narration)["structured"])
            with open(path, "w", encoding="utf-8") as handle:
                json.dump(claim, handle)
            self.assertEqual("complete", classify("codex", path, [])["outcome"])
            self.assertFalse(classify("claude", path, [])["structured"])
            bad = ["[" * 1500 + "]" * 1500, "9" * 5000]
            self.assertEqual(
                "complete",
                classify("claude", path, [json.dumps({"result": json.dumps(claim)}), *bad])[
                    "outcome"
                ],
            )

    def test_review_delivery_without_typed_verdict_is_partial(self) -> None:
        delivery = {
            "outcome": "complete",
            "expected_effect": "read_only_finding",
            "delivery": "reviewed snapshot",
            "oracle": "diff inspected",
            "unresolved": "none",
        }
        self.assertEqual(
            "partial",
            self.classify(
                delivery=delivery,
                expected_effect="read_only_finding",
                review_mode="acceptance_review",
            )["outcome"],
        )

    def test_review_delivery_keeps_verdict_and_finding_dispositions(self) -> None:
        dispositions = [
            {
                "finding": "F-1",
                "status": "rejected-with-evidence",
                "rationale": "the focused test disproves it",
            }
        ]
        delivery = {
            "outcome": "complete",
            "expected_effect": "read_only_finding",
            "delivery": "reviewed snapshot",
            "oracle": "diff inspected",
            "unresolved": "none",
            "review_verdict": "ship",
            "dispositions": dispositions,
        }
        result = self.classify(
            delivery=delivery,
            expected_effect="read_only_finding",
            review_mode="acceptance_review",
        )
        self.assertEqual("complete", result["outcome"])
        self.assertEqual("ship", result["review_verdict"])
        self.assertEqual(dispositions, result["dispositions"])

    def test_invalid_review_disposition_prevents_acceptance(self) -> None:
        delivery = {
            "outcome": "complete",
            "expected_effect": "read_only_finding",
            "delivery": "reviewed snapshot",
            "oracle": "diff inspected",
            "unresolved": "none",
            "review_verdict": "ship",
            "dispositions": [{"finding": "F-1", "status": "ignored", "rationale": "not allowed"}],
        }
        self.assertEqual(
            "partial",
            self.classify(
                delivery=delivery,
                expected_effect="read_only_finding",
                review_mode="acceptance_review",
            )["outcome"],
        )


class ReapLoopTests(unittest.TestCase):
    """The loop that owes every later cycle must survive one that failed.

    It runs as a bare daemon thread with no supervisor, and it owns three
    things: reaping, the alert a failed launch owes, and every change
    notification an open stream is waiting on. One uncaught exception used to
    end all three for the life of the process.
    """

    def test_a_closed_warning_stream_cannot_end_the_watch_loop(self) -> None:
        registry = watchers.Watchers()
        stream = registry.subscribe()
        closed = io.StringIO()
        closed.close()
        with (
            mock.patch.object(
                watchers,
                "reap_finished_launches",
                side_effect=[sqlite3.OperationalError("locked"), [{"reference": "TST-1"}]],
            ),
            contextlib.redirect_stderr(closed),
        ):
            registry.run(interval=0, cycles=10)
        self.assertEqual("changed", stream.get_nowait())

    def test_a_raising_reap_is_reported_and_the_loop_keeps_publishing(self) -> None:
        registry = watchers.Watchers()
        stream = registry.subscribe()
        calls: list[int] = []

        def reap(conn: sqlite3.Connection) -> list[dict]:  # noqa: ARG001
            calls.append(1)
            if len(calls) == 1:
                raise sqlite3.OperationalError("database is locked")
            return [{"reference": "TST-1"}]

        with (
            mock.patch.object(watchers, "reap_finished_launches", side_effect=reap),
            contextlib.redirect_stderr(io.StringIO()) as reported,
        ):
            registry.run(interval=0, cycles=10)

        self.assertEqual(2, len(calls), "the second cycle ran, so the loop outlived the first")
        self.assertIn("reaping finished launches failed", reported.getvalue())
        self.assertIn("database is locked", reported.getvalue(), "and it is not swallowed")
        self.assertEqual("changed", stream.get_nowait(), "the cycle after the failure published")


class ReaperPassTests(LaunchHarness):
    """The pass the listener's loop makes, not only the verb beneath it."""

    def test_a_pass_records_the_ending_and_leaves_the_item_at_work(self) -> None:
        reference = self.item("finish me")
        executions.launch_work_item(self.conn, self.packet(reference))
        runner.RUNNER._running[reference].capture.append(
            json.dumps(
                {
                    "structured_output": {
                        "outcome": "complete",
                        "expected_effect": "change_required",
                        "delivery": "owned change",
                        "oracle": "focused tests passed",
                        "unresolved": "none",
                    }
                }
            )
        )
        self.processes[0].code = 0
        with contextlib.redirect_stderr(io.StringIO()) as reported:
            ended = watchers.reap_finished_launches(self.conn)

        self.assertEqual("", reported.getvalue(), "the ending recorded without a complaint")
        self.assertEqual([reference], [item["reference"] for item in ended])
        detail = planning.get_work_item(self.conn, reference)
        self.assertEqual("dev", detail["state"]["key"])
        self.assertIn("outcome=complete", detail["comments"][-1]["body"])
        self.assertFalse(self.conn.in_transaction)


class ReapBatchTests(LaunchHarness):
    """A batch of endings is recorded one attempt at a time, and closed once."""

    def attempts(self, reference: str) -> list[dict]:
        item = planning.get_work_item(self.conn, reference)
        return execution_service.executions_for_work_item(self.conn, str(item["work_item_id"]))

    def test_a_broken_warning_stream_cannot_hide_a_started_client_or_wedge_its_stop(self) -> None:
        reference = self.item("closed pipe")
        stream = mock.Mock(spec=io.StringIO)
        stream.write.side_effect = BrokenPipeError("closed pipe")
        with contextlib.redirect_stderr(stream):
            with mock.patch.object(
                execution_service, "mark_running", side_effect=sqlite3.IntegrityError("refused")
            ):
                started = executions.launch_work_item(self.conn, self.packet(reference))
            self.assertTrue(started["warnings"])
            self.assertTrue(runner.RUNNER.holds(started["execution_id"]))
            self.assertEqual([], executions.reap_launches(self.conn))
            with mock.patch.object(
                runner.processes, "stop_process_tree", side_effect=OSError("denied")
            ):
                self.assertTrue(executions.stop_work_item(self.conn, reference)["failed"])
            self.assertTrue(executions.stop_work_item(self.conn, reference)["stopped"])
        self.assertEqual(1, len(self.spawned))
        self.assertEqual("cancelled", self.attempts(reference)[0]["status"])

    def test_a_closed_warning_stream_cannot_drop_the_rest_of_the_batch(self) -> None:
        first, second = self.item("refused"), self.item("another delivery")
        for reference in (first, second):
            executions.launch_work_item(self.conn, self.packet(reference))
            self.deliver(reference)
            self.processes[-1].code = 0
        ingest = executions.op_ingest_session_event

        def reject_one(conn: sqlite3.Connection, event: dict) -> object:
            if event["work_item"] == first:
                raise sqlite3.IntegrityError("refused")
            return ingest(conn, event)

        stream = io.StringIO()
        stream.close()
        with (
            mock.patch.object(executions, "op_ingest_session_event", side_effect=reject_one),
            contextlib.redirect_stderr(stream),
        ):
            ended = watchers.reap_finished_launches(self.conn)
        self.assertEqual([first, second], [item["reference"] for item in ended])
        for reference in (first, second):
            self.assertEqual("complete", self.attempts(reference)[0]["status"])
        self.assertEqual([], watchers.reap_finished_launches(self.conn))

    def test_one_unrecordable_ending_does_not_lose_the_rest_of_the_batch(self) -> None:
        first = self.item("breaks while recording")
        second = self.item("must still be recorded")
        executions.launch_work_item(self.conn, self.packet(first))
        executions.launch_work_item(self.conn, self.packet(second))
        self.processes[0].code = 0
        self.processes[1].code = 0
        ingest = executions.op_ingest_session_event

        def refuse_the_first(conn: sqlite3.Connection, event: dict) -> object:
            if event.get("work_item") == first:
                raise sqlite3.OperationalError("disk I/O error")
            return ingest(conn, event)

        with (
            mock.patch.object(executions, "op_ingest_session_event", side_effect=refuse_the_first),
            contextlib.redirect_stderr(io.StringIO()) as reported,
        ):
            ended = executions.reap_launches(self.conn)

        self.assertEqual([first, second], [item["reference"] for item in ended])
        self.assertIn("could not record the ending", reported.getvalue())
        # The sibling is recorded in full: its verdict, its exit code and the
        # note on its item. Before the isolation it was simply gone.
        sibling = self.attempts(second)[0]
        self.assertEqual("partial", sibling["status"])
        self.assertEqual(0, sibling["exit_code"])
        self.assertIsNotNone(sibling["ended_at"])
        self.assertIn(
            "outcome=unexpected_no_change",
            planning.get_work_item(self.conn, second)["comments"][-1]["body"],
        )
        # And the one that failed is still closed with the verdict the runner
        # reached, because nothing will ever offer that ending again.
        lost = self.attempts(first)[0]
        self.assertEqual("partial", lost["status"])
        self.assertIsNotNone(lost["ended_at"])

    def test_a_recorded_ending_is_never_rewritten_by_a_later_close(self) -> None:
        reference = self.item("closed once")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        recorded = self.attempts(reference)[0]

        # Exactly what a stop arriving after the reap would write. The attempt
        # already has the verdict of whoever observed the end, so the guarded
        # close refuses and says so rather than replacing it.
        wrote = execution_service.close_execution(
            self.conn,
            started["execution_id"],
            status="cancelled",
            outcome="cancelled",
            result={"outcome": "cancelled", "structured": False},
        )
        self.conn.commit()
        self.assertFalse(wrote)
        after = self.attempts(reference)[0]
        self.assertEqual(recorded["status"], after["status"])
        self.assertEqual(recorded["outcome"], after["outcome"])
        self.assertEqual(recorded["ended_at"], after["ended_at"])
        self.assertEqual(recorded["revision"], after["revision"])


class WorktreeEvidenceTests(LaunchHarness):
    """A worktree launch is measured from the worktree it actually runs in.

    On a worktree's first launch the two answers agree, which is why this could
    not be seen: a fresh checkout shares the HEAD it was created from. On a
    reused or diverged one they do not, and a baseline taken from the repository
    the packet named reports that other checkout's history as this attempt's
    work.
    """

    def setUp(self) -> None:
        super().setUp()
        self.git(self.repo, "init", "-b", "main")
        self.commit(self.repo, "a.txt", "one\n")
        self.addCleanup(self.prune)

    def prune(self) -> None:
        processes.run_text(["git", "-C", self.repo, "worktree", "prune"])

    def git(self, cwd: str, *args: str) -> None:
        completed = processes.run_text(["git", "-C", cwd, *args])
        if completed.returncode != 0:
            raise unittest.SkipTest(f"git is unavailable here: {completed.stderr.strip()}")

    def write(self, cwd: str, name: str, body: str, mode: str = "w") -> None:
        with open(os.path.join(cwd, name), mode, encoding="utf-8", newline="\n") as handle:
            handle.write(body)

    def commit(self, cwd: str, name: str, body: str) -> None:
        self.write(cwd, name, body)
        self.git(cwd, "add", name)
        self.git(
            cwd,
            "-c",
            "user.email=t@example.invalid",
            "-c",
            "user.name=Test",
            "commit",
            "-m",
            f"add {name}",
        )

    def head(self, cwd: str) -> str:
        completed = processes.run_text(["git", "-C", cwd, "rev-parse", "HEAD"])
        return completed.stdout.strip()

    def attempts(self, reference: str) -> list[dict]:
        item = planning.get_work_item(self.conn, reference)
        return execution_service.executions_for_work_item(self.conn, str(item["work_item_id"]))

    def test_a_diverged_worktree_is_the_baseline_and_bounds_the_outcome(self) -> None:
        reference = self.item("worktree work")
        target, _ = runner.prepare_worktree(self.repo, reference)
        # The worktree moves on before this attempt starts, which is what a
        # reused one does: an earlier launch on the same card committed there.
        self.commit(target, "b.txt", "diverged\n")
        self.assertNotEqual(self.head(self.repo), self.head(target))

        started = executions.launch_work_item(
            self.conn, self.packet(reference, environment="worktree")
        )
        self.assertEqual(target, started["cwd"])
        base = self.attempts(reference)[0]["base_artifact"]
        assert base is not None
        self.assertEqual(self.head(target), base["head"], "the checkout the client edits")

        # This attempt edits one tracked file. Measured from the worktree that
        # is one changed file and no commits; measured from the repository it
        # would also count the commit above and list it as this attempt's.
        self.write(target, "a.txt", "two\n", mode="a")
        self.processes[0].code = 0
        executions.reap_launches(self.conn)
        final = self.attempts(reference)[0]["final_artifact"]
        assert final is not None
        self.assertEqual(1, final["changed_files"])
        self.assertEqual([], final["commits"])


class GitEvidenceTests(unittest.TestCase):
    """A delivery claim is checkable only against the checkout it was made in."""

    def setUp(self) -> None:
        scratch = os.path.join(ROOT, "tmp")
        os.makedirs(scratch, exist_ok=True)
        self._dir = tempfile.TemporaryDirectory(dir=scratch)
        self.repo = os.path.join(self._dir.name, "repo")
        os.makedirs(self.repo)
        self.addCleanup(self._dir.cleanup)

    def git(self, *args: str) -> None:
        completed = processes.run_text(["git", "-C", self.repo, *args])
        if completed.returncode != 0:
            raise unittest.SkipTest(f"git is unavailable here: {completed.stderr.strip()}")

    def commit(self, name: str, body: str) -> None:
        with open(os.path.join(self.repo, name), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(body)
        self.git("add", name)
        self.git(
            "-c",
            "user.email=t@example.invalid",
            "-c",
            "user.name=Test",
            "commit",
            "-m",
            f"add {name}",
        )

    def test_a_directory_that_is_not_a_repository_says_unknown_rather_than_zero(self) -> None:
        with mock.patch.dict(os.environ, {"GIT_CEILING_DIRECTORIES": os.path.join(ROOT, "tmp")}):
            base = artifacts.baseline(self.repo)
            self.assertEqual("unknown", base["quality"])
            self.assertIsNone(base["dirty"])
            after = artifacts.outcome(self.repo, base)
            self.assertEqual("unknown", after["quality"])
            self.assertIsNone(after["changed_files"], "nobody looked, so it is not zero")

    def test_an_uncommitted_edit_still_counts_as_a_change(self) -> None:
        self.git("init", "-b", "main")
        self.commit("a.txt", "one\n")
        base = artifacts.baseline(self.repo)
        self.assertEqual("observed", base["quality"])
        self.assertEqual("main", base["branch"])
        self.assertFalse(base["dirty"])

        with open(os.path.join(self.repo, "a.txt"), "a", encoding="utf-8", newline="\n") as handle:
            handle.write("two\n")
        after = artifacts.outcome(self.repo, base)
        self.assertEqual(1, after["changed_files"])
        self.assertEqual(1, after["insertions"])
        self.assertTrue(after["dirty"])
        self.assertEqual([], after["commits"], "nothing was committed")

    def test_a_commit_is_listed_and_measured_from_the_recorded_base(self) -> None:
        self.git("init", "-b", "main")
        self.commit("a.txt", "one\n")
        base = artifacts.baseline(self.repo)
        self.commit("b.txt", "two\n")
        after = artifacts.outcome(self.repo, base)
        self.assertEqual(1, len(after["commits"]))
        self.assertNotEqual(base["head"], after["head"])
        self.assertEqual(1, after["changed_files"])


class ExecutionApiTests(LaunchHarness):
    """The boundary an interface reads: what can be chosen, what has run, attaching."""

    def test_capabilities_come_from_the_drivers_and_carry_their_health(self) -> None:
        status, payload = execution_api.handle_get(self.conn, "/api/execution/capabilities", {})
        self.assertEqual(200, status)
        by_client = {driver["client"]: driver for driver in payload["drivers"]}
        self.assertEqual({"claude", "codex"}, set(by_client))
        # The harness points VALKAMA_CLAUDE_BIN at a real executable, so this
        # one is installed as far as the launcher is concerned.
        self.assertEqual("ready", by_client["claude"]["health"])
        self.assertEqual("", by_client["claude"]["unavailable_reason"])
        self.assertNotEqual(
            by_client["claude"]["efforts"],
            by_client["codex"]["efforts"],
            "a chooser that offered one list would offer each client the other's values",
        )
        # And Valkama's own vocabulary, so an interface does not restate the
        # validator that would refuse it. The launch half is the runner's and the
        # result half is `results`', each read from the module that owns it.
        self.assertEqual(list(runner.ROLES), payload["roles"])
        self.assertEqual(list(runner.ENVIRONMENTS), payload["environments"])
        self.assertEqual(list(execution_results.EXPECTED_EFFECTS), payload["expected_effects"])
        self.assertEqual(list(execution_results.REVIEW_MODES), payload["review_modes"])

    def test_an_uninstalled_client_says_why_rather_than_disappearing(self) -> None:
        os.environ.pop("VALKAMA_CLAUDE_BIN", None)
        os.environ["VALKAMA_CODEX_BIN"] = ""
        with mock.patch("shutil.which", return_value=None):
            _, payload = execution_api.handle_get(self.conn, "/api/execution/capabilities", {})
        for driver in payload["drivers"]:
            self.assertEqual("unavailable", driver["health"])
            self.assertIn("PATH", driver["unavailable_reason"])

    def test_a_client_path_inside_wsl_does_not_make_it_available_locally(self) -> None:
        with (
            mock.patch.dict(os.environ, {"VALKAMA_CLAUDE_BIN": "/usr/bin/claude"}),
            mock.patch(
                "shutil.which", side_effect=lambda name: "wsl.exe" if name == "wsl" else None
            ),
        ):
            _, payload = execution_api.handle_get(self.conn, "/api/execution/capabilities", {})
        driver = next(row for row in payload["drivers"] if row["client"] == "claude")
        self.assertEqual("unavailable", driver["health"])
        self.assertIn("VALKAMA_CLAUDE_BIN", driver["unavailable_reason"])
        self.assertEqual({"health": "ready", "unavailable_reason": ""}, driver["wsl"])

    def test_a_local_client_cannot_start_in_wsl_without_its_launcher(self) -> None:
        with mock.patch(
            "shutil.which", side_effect=lambda name: name if name == sys.executable else None
        ):
            _, payload = execution_api.handle_get(self.conn, "/api/execution/capabilities", {})
        driver = next(row for row in payload["drivers"] if row["client"] == "claude")
        self.assertEqual("ready", driver["health"])
        self.assertEqual("unavailable", driver["wsl"]["health"])
        self.assertIn("WSL", driver["wsl"]["unavailable_reason"])

    def test_repository_suggestion_uses_the_exact_space_resource_binding(self) -> None:
        reference = self.item("suggest repository")
        resource_ref = planning_space_entity(
            {
                "data_scope_id": read_store_metadata(self.conn)["data_scope_id"],
                "space_key": "TST",
            }
        )
        source_hash = "a" * 64
        binding = {
            "project_id": "test",
            "resource_ref": resource_ref,
            "registry_revision": 1,
            "source_owner": "test",
            "source_hash": source_hash,
        }
        bound = registry_bytes(
            [
                project_entry(
                    "test",
                    self.repo,
                    board="Unrelated presentation title",
                    bindings=[binding],
                    source_hash=source_hash,
                )
            ]
        )
        with mock.patch.object(project_registry, "_read_registry_bytes", return_value=bound):
            _, payload = execution_api.handle_get(
                self.conn,
                "/api/execution/capabilities",
                {"work_item": [reference]},
            )
        self.assertEqual(self.repo, payload["repository"])
        self.assertEqual("mapped", payload["repository_status"])

        title_only = registry_bytes(
            [project_entry("test", self.repo, board="Test", source_hash=source_hash)]
        )
        with mock.patch.object(project_registry, "_read_registry_bytes", return_value=title_only):
            _, refused = execution_api.handle_get(
                self.conn,
                "/api/execution/capabilities",
                {"work_item": [reference]},
            )
        self.assertEqual("", refused["repository"])
        self.assertEqual("unbound", refused["repository_status"])

    def test_history_answers_with_the_attempts_of_one_item(self) -> None:
        reference = self.item("history")
        started = executions.launch_work_item(self.conn, self.packet(reference))
        _, payload = execution_api.handle_get(
            self.conn, "/api/execution/history", {"work_item": [reference]}
        )
        self.assertEqual(reference, payload["work_item"])
        self.assertEqual(
            [started["execution_id"]],
            [attempt["execution_id"] for attempt in payload["executions"]],
        )

    def test_history_refuses_a_request_that_names_no_item(self) -> None:
        with self.assertRaises(execution_api.ExecutionHttpError) as raised:
            execution_api.handle_get(self.conn, "/api/execution/history", {})
        self.assertEqual(400, raised.exception.status)
        status, body = execution_api.error_response(raised.exception)
        self.assertEqual(400, status)
        self.assertEqual("invalid_request", body["error"]["code"])

    def test_attaching_a_session_is_a_person_saying_so(self) -> None:
        reference = self.item("attach to me")
        sessions.op_ingest_session_event(
            self.conn,
            {"session_id": "outside-1", "client": "codex", "event": "session_start", "cwd": "/x"},
        )
        _, payload = execution_api.handle_post(
            self.conn,
            "/api/execution/attach",
            {"work_item": reference, "session_id": "outside-1", "author": "owner"},
        )
        attempts = execution_service.executions_for_work_item(
            self.conn, str(planning.get_work_item(self.conn, reference)["work_item_id"])
        )
        self.assertEqual([payload["execution_id"]], [a["execution_id"] for a in attempts])
        attempt = attempts[0]
        # Its own status, because every other one is a verdict on a delivery and
        # this platform did not run the process to have grounds for one.
        self.assertEqual("attached", attempt["status"])
        self.assertEqual("codex", attempt["client_family"])
        self.assertEqual(
            [("outside-1", "attached")],
            [(entry["session_id"], entry["relation"]) for entry in attempt["sessions"]],
        )
        detail = planning.get_work_item(self.conn, reference)
        self.assertIn("outside-1", [ref["value"] for ref in detail["refs"]])
        linked = execution_service.execution_for_session(self.conn, "outside-1")
        self.assertEqual(payload["execution_id"], linked["execution_id"])

    def test_attaching_refuses_a_session_nobody_observed(self) -> None:
        reference = self.item("no such session")
        with self.assertRaises(execution_api.ExecutionHttpError) as raised:
            execution_api.handle_post(
                self.conn,
                "/api/execution/attach",
                {"work_item": reference, "session_id": "never-seen"},
            )
        self.assertEqual(404, raised.exception.status)

    def test_every_execution_path_is_dispatched(self) -> None:
        # A path the domain declares and no boundary claims answers a bare 404,
        # so the declaration and the dispatch have to be checked against each other.
        for path in execution_api.READ_PATHS:
            self.assertIsNotNone(http_surface._boundary(http_surface._GET_BOUNDARIES, path), path)
        for path in execution_api.WRITE_PATHS:
            self.assertIsNotNone(http_surface._boundary(http_surface._POST_BOUNDARIES, path), path)


class EndToEndLaunchTests(LaunchHarness):
    """One attempt, start to finish, with a real process on the other end.

    Everything above this fakes the client object. This one spawns Python with
    the exact command line `client_argv` built, reads what it writes back
    through the same pipe a client would use, and lets the reaper classify it —
    so the parts that only exist between processes are actually exercised: the
    argv the driver produced, the correlation the environment carried, the
    structured result on stdout, and the transition the workflow allowed.

    No model is called and no repository is touched. `VALKAMA_CLAUDE_BIN` exists
    for exactly this, and the stub is what stands where the client would.
    """

    STUB = """
import json, os, sys

# What the client saw, written where the test can read it whole. The runner's
# own capture is a bounded tail by design, so asserting against it would be
# asserting against the truncation.
with open(os.path.join(os.getcwd(), "observed.json"), "w", encoding="utf-8") as handle:
    json.dump(
        {
            "argv": sys.argv[1:],
            "execution_id": os.environ.get("VALKAMA_EXECUTION_ID", ""),
            "work_item": os.environ.get("VALKAMA_LAUNCH_WORK_ITEM", ""),
            "otel": os.environ.get("OTEL_RESOURCE_ATTRIBUTES", ""),
        },
        handle,
    )

# And what a client answers with: its own envelope, on stdout.
print(
    json.dumps(
        {
            "session_id": os.environ.get("VALKAMA_LAUNCH_ID", ""),
            "structured_output": {
                "outcome": "complete",
                "expected_effect": "change_required",
                "delivery": "wrote the file the packet asked for",
                "oracle": "the file exists",
                "unresolved": "",
            },
        }
    )
)
with open(os.path.join(os.getcwd(), "delivered.txt"), "w", encoding="utf-8") as handle:
    handle.write("delivered")
"""

    def setUp(self) -> None:
        super().setUp()
        self.stub = os.path.join(self._dir.name, "stub_client.py")
        with open(self.stub, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(self.STUB)

        def spawn(argv, cwd, environment):
            # The real argv, minus the binary the driver resolved: this stub is
            # what that binary would have been.
            self.spawned.append((argv, cwd, environment))
            return subprocess.Popen(
                [sys.executable, "-B", self.stub, *argv[1:]],
                cwd=cwd,
                env=environment,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
            )

        runner.RUNNER = runner.Runner(spawn=spawn)

    def test_a_delivered_attempt_records_its_evidence_and_leaves_the_item_at_work(self) -> None:
        completed = processes.run_text(["git", "-C", self.repo, "init", "-b", "main"])
        if completed.returncode != 0:
            raise unittest.SkipTest("git is unavailable here")
        with open(
            os.path.join(self.repo, "seed.txt"), "w", encoding="utf-8", newline="\n"
        ) as handle:
            handle.write("initial\n")
        added = processes.run_text(["git", "-C", self.repo, "add", "seed.txt"])
        self.assertEqual(0, added.returncode, added.stderr)
        committed = processes.run_text(
            [
                "git",
                "-C",
                self.repo,
                "-c",
                "user.name=Test User",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "-m",
                "initial",
            ]
        )
        self.assertEqual(0, committed.returncode, committed.stderr)
        reference = self.item("end to end")
        prompt = "- write the file\n\tif ready:\r\n    return 'готово'\n"
        model = "m" * 120
        started = executions.launch_work_item(
            self.conn, self.packet(reference, prompt=prompt, model=model, effort="high")
        )

        deadline = time.monotonic() + 30
        ended: list[dict] = []
        while not ended and time.monotonic() < deadline:
            ended = executions.reap_launches(self.conn)
        self.assertTrue(ended, "the stub client never ended")

        with open(os.path.join(self.repo, "observed.json"), encoding="utf-8") as handle:
            answer = json.load(handle)
        # The correlation reached the child, which is what makes an attempt
        # attributable to a row that existed before it did.
        self.assertEqual(started["execution_id"], answer["execution_id"])
        self.assertEqual(reference, answer["work_item"])
        self.assertIn(f"valkama.execution.id={started['execution_id']}", answer["otel"])
        # And the driver's own command line, not one this test wrote down.
        self.assertIn("--json-schema", answer["argv"])
        self.assertEqual(model, answer["argv"][answer["argv"].index("--model") + 1])
        self.assertEqual(prompt, answer["argv"][-1].partition("\n\nVALKAMA RESULT CONTRACT")[0])
        self.assertEqual("high", answer["argv"][answer["argv"].index("--effort") + 1])

        item = planning.get_work_item(self.conn, reference)
        self.assertEqual("dev", item["state"]["key"], "the agent moves the work on, not the end")
        attempt = execution_service.executions_for_work_item(self.conn, str(item["work_item_id"]))[
            0
        ]
        self.assertEqual("complete", attempt["status"])
        self.assertEqual("complete", attempt["outcome"])
        self.assertEqual(model, attempt["model"])
        self.assertEqual(0, attempt["exit_code"])
        assert attempt["result"] is not None
        self.assertTrue(attempt["result"]["structured"])
        # The evidence half: the client said it wrote a file, and the checkout
        # agrees. A claim and an observation, side by side.
        assert attempt["final_artifact"] is not None
        self.assertEqual("observed", attempt["final_artifact"]["quality"])
        self.assertTrue(attempt["final_artifact"]["dirty"])


if __name__ == "__main__":
    unittest.main()
