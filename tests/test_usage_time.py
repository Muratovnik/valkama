"""What counts as work: made-up transcripts through the real collector and a real store.

Every expected number follows from the times in the case: the rule is the module
docstring of `usage_clock`, and a time is seconds after a fixed start.
"""

from __future__ import annotations

import itertools
import json
import unittest

from server.telemetry.usage_clock import BACKGROUND_LIMIT_SECONDS, MODEL_WAIT_LIMIT_SECONDS
from server.telemetry.usage_steps import NOTICE, NOTIFIED, PEER, Step, claude_step, worth_parsing
from tests.usage_fixtures import HOUR, MINUTE, Case, ClaudeRun, stamp


class PowerCutTests(Case):
    """A gap is a script or a machine that was off, and only the ticks can tell."""

    def test_a_script_cut_by_a_power_failure_counts_only_to_the_last_record(self) -> None:
        run = self.session()
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),))
        # Power fails five minutes into the script; someone resumes the next day.
        self.ticks((0, 300), (20 * HOUR, 20 * HOUR + 120))
        run.prompt(20 * HOUR + 60)
        run.end_turn(20 * HOUR + 70)
        self.read()
        # The ten seconds to the call and the ten after the new prompt: nothing is built on
        # a run's end, not even the five minutes the script may have gone on.
        self.assertEqual(20.0, self.seconds())
        row = self.run_row()
        self.assertEqual(20 * HOUR + 60 - 10, round(row["gap_seconds"]))
        self.assertEqual(0, row["human_seconds"])

    def test_a_script_that_survives_a_sleep_counts_except_the_sleep(self) -> None:
        run = self.session()
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),))
        # Asleep from 5 minutes to 2 hours; the script ends a minute after waking.
        self.ticks((0, 5 * MINUTE), (2 * HOUR, 2 * HOUR + 2 * MINUTE))
        run.result(2 * HOUR + MINUTE, "t1")
        run.end_turn(2 * HOUR + MINUTE + 5)
        self.read()
        self.assertEqual(10 + (5 * MINUTE - 10) + MINUTE + 5, self.seconds())
        self.assertEqual(2 * HOUR - 5 * MINUTE, round(self.run_row()["gap_seconds"]))
        self.assertEqual({"observed"}, {row["quality"] for row in self.segments()})

    def test_with_no_tick_for_the_time_a_long_gap_is_cut_and_marked_estimated(self) -> None:
        run = self.session()
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),))
        run.result(3 * HOUR, "t1")
        self.read()
        self.assertEqual(10 + 900, self.seconds())
        self.assertEqual({"estimated"}, {row["quality"] for row in self.segments()})


class PersonTests(Case):
    def test_an_answer_an_hour_later_is_not_work(self) -> None:
        run = self.session()
        self.ticks((0, 2 * HOUR))
        run.prompt(0)
        run.end_turn(30)
        run.prompt(HOUR + 30)
        run.end_turn(HOUR + 60)
        self.read()
        self.assertEqual(60.0, self.seconds())
        self.assertEqual(HOUR, self.run_row()["human_seconds"])

    def test_a_question_to_a_person_stops_the_clock_from_call_to_answer(self) -> None:
        run = self.session()
        self.ticks((0, 2 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("q1", "AskUserQuestion"),))
        run.result(HOUR + 10, "q1")
        run.end_turn(HOUR + 20)
        self.read()
        self.assertEqual(20.0, self.seconds())
        self.assertEqual(HOUR, self.run_row()["human_seconds"])

    def test_a_permission_request_stops_the_clock_until_the_call_goes_on(self) -> None:
        run = self.session()
        self.ticks((0, 2 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),))
        run.result(610, "t1")
        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, received_at) VALUES ('a1', 'attention', 'confirmed', 'hook', ?, ?)",
            ("sess-1", stamp(20)),
        )
        self.conn.commit()
        self.read()
        self.assertEqual(20.0, self.seconds())
        self.assertEqual(590, round(self.run_row()["human_seconds"]))

    def _run_with_notice(self, session: str, reason: str | None) -> None:
        """A tool call that a notice of `reason` lands in the middle of, and the notice itself."""

        run = self.session(session)
        self.ticks((0, 2 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),))
        run.result(610, "t1")
        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, received_at, reason) VALUES (?, 'attention', 'confirmed', 'hook', ?, ?, ?)",
            (f"notice-{session}", session, stamp(20), reason),
        )
        self.conn.commit()

    def test_a_notice_that_does_not_wait_for_the_person_leaves_the_clock_running(self) -> None:
        for session, reason in (("idle", "idle_prompt"), ("auth", "auth_success")):
            self._run_with_notice(session, reason)
        self.read()
        for session in ("idle", "auth"):
            with self.subTest(session=session):
                row = self.run_row(session)
                # The same tool call with no notice: 10 s of reply, then 600 s of the call.
                self.assertEqual(610.0, self.seconds(session))
                self.assertEqual(0, round(row["human_seconds"]))

    def test_a_notice_that_waits_for_the_person_and_a_notice_with_no_type_stop_the_clock(
        self,
    ) -> None:
        cases = (
            ("perm", "permission_prompt"),
            ("elicit", "elicitation_dialog"),
            ("url", "elicitation_url_dialog"),
            ("resume", "quota_auto_resume_stale"),
            ("untyped", None),
        )
        for session, reason in cases:
            self._run_with_notice(session, reason)
        self.read()
        for session, _reason in cases:
            with self.subTest(session=session):
                self.assertEqual(20.0, self.seconds(session))
                self.assertEqual(590, round(self.run_row(session)["human_seconds"]))

    def test_a_record_long_after_a_turn_ended_does_not_make_the_wait_work(self) -> None:
        run = self.session()
        self.ticks((0, 2 * HOUR))
        run.prompt(0)
        run.end_turn(30)
        # A person comes back and the client compacts before anything is asked of it.
        run.system(HOUR, "compact_boundary")
        run.prompt(HOUR + 10)
        run.end_turn(HOUR + 40)
        self.read()
        self.assertEqual(60.0, self.seconds())
        self.assertEqual(HOUR + 10 - 30, round(self.run_row()["human_seconds"]))

    def test_a_record_just_after_a_turn_ended_is_the_turn_ending(self) -> None:
        run = self.session()
        self.ticks((0, 2 * HOUR))
        run.prompt(0)
        run.end_turn(30)
        run.system(32, "stop_hook_summary")
        run.prompt(HOUR)
        self.read()
        self.assertEqual(32.0, self.seconds())
        self.assertEqual(HOUR - 32, round(self.run_row()["human_seconds"]))

    def test_the_reply_after_a_service_record_is_the_models_work(self) -> None:
        """A stop hook that sends the model on, and the reply after a hook's message: no
        person came back, so neither reply starts a person's turn."""

        self.ticks((0, 3 * HOUR))
        summed = self.session("summed")
        summed.prompt(0)
        summed.end_turn(30)
        summed.system(32, "stop_hook_summary")
        summed.end_turn(40)
        told = self.session("told")
        told.prompt(0)
        told.end_turn(30)
        told.prompt(HOUR, "a hook's message", origin=None, isMeta=True)
        told.end_turn(HOUR + 20)
        self.read()
        self.assertEqual(40.0, self.seconds("summed"))
        self.assertEqual(0, self.run_row("summed")["human_seconds"])
        self.assertEqual(30 + 20, self.seconds("told"))
        self.assertEqual(HOUR - 30, self.run_row("told")["human_seconds"])

    def test_a_turn_of_bookkeeping_records_adds_nothing(self) -> None:
        run = self.session()
        self.ticks((0, 300))
        run.prompt(0)
        run.bookkeeping()
        run.reply(10)
        run.bookkeeping()
        self.read()
        self.assertEqual(10.0, self.seconds())


class BackgroundTests(Case):
    def test_a_background_command_counts_to_its_notice_though_the_turn_ended(self) -> None:
        run = self.session()
        self.ticks((0, 2 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.system(21, "stop_hook_summary")
        run.enqueue(HOUR, tool="b1", task="task-1")
        run.notice(HOUR + 1, tool="b1", task="task-1")
        run.end_turn(HOUR + 11)
        self.read()
        self.assertEqual(HOUR + 11 - 1, round(self.seconds()))
        self.assertEqual(0, round(self.run_row()["human_seconds"]))

    def _command_notifying_at(self, notice: float) -> None:
        """A background command started at 12 s in a turn that ended at 20 s, heard of at `notice`."""

        run = self.session()
        self.ticks((0, notice + HOUR))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.system(21, "stop_hook_summary")
        run.enqueue(notice, tool="b1", task="task-1")
        run.notice(notice + 1, tool="b1", task="task-1")
        run.end_turn(notice + 11)
        self.read()

    def test_a_background_command_counts_for_three_hours_at_most(self) -> None:
        self.assertEqual(3 * HOUR, BACKGROUND_LIMIT_SECONDS)
        self._command_notifying_at(5 * HOUR)
        # To 12 s plus three hours, then the ten seconds after the notice.
        self.assertEqual(12 + 3 * HOUR + 10, round(self.seconds()))
        # The rest of the wait is left out as a turn that ended waiting is.
        self.assertEqual(5 * HOUR - (12 + 3 * HOUR), round(self.run_row()["human_seconds"]))

    def test_a_background_command_inside_the_limit_counts_whole(self) -> None:
        self._command_notifying_at(2 * HOUR)
        self.assertEqual(2 * HOUR + 10, round(self.seconds()))
        self.assertEqual(0, round(self.run_row()["human_seconds"]))

    def test_each_background_command_counts_its_limit_from_its_own_start(self) -> None:
        run = self.session()
        self.ticks((0, 7 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.system(21, "stop_hook_summary")
        # A person comes back two hours later while the first still runs, and starts a second.
        run.prompt(2 * HOUR)
        run.reply(2 * HOUR + 10, tools=(("b2", "Bash"),), background=True)
        run.background_result(2 * HOUR + 12, "b2", "task-2")
        run.end_turn(2 * HOUR + 20)
        run.system(2 * HOUR + 21, "stop_hook_summary")
        run.enqueue(6 * HOUR, tool="b1", task="task-1")
        run.enqueue(6 * HOUR + 60, tool="b2", task="task-2")
        self.read()
        # The first counts to 12 s plus three hours, which takes in the person's two hours;
        # the second to 2 h 12 s plus three hours. Nothing after that is work.
        self.assertEqual(2 * HOUR + 12 + 3 * HOUR, round(self.seconds()))
        self.assertEqual((6 * HOUR + 60) - (5 * HOUR + 12), round(self.run_row()["human_seconds"]))

    def test_a_person_talking_while_it_runs_changes_nothing(self) -> None:
        run = self.session()
        self.ticks((0, 3 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        # A person answers after half an hour, and the command is still running.
        run.prompt(1800)
        run.end_turn(1830)
        run.enqueue(HOUR, tool="b1", task="task-1")
        self.read()
        self.assertEqual(HOUR, round(self.seconds()))
        self.assertEqual(0, round(self.run_row()["human_seconds"]))
        spans = sorted((row["started_at"], row["ended_at"]) for row in self.segments())
        for (_, ended), (started, _) in itertools.pairwise(spans):
            self.assertLessEqual(ended, started)

    def test_a_command_that_never_notifies_counts_for_nothing_past_the_turn(self) -> None:
        run = self.session()
        self.ticks((0, 3 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.prompt(2 * HOUR)
        run.end_turn(2 * HOUR + 10)
        self.read()
        self.assertEqual(30.0, self.seconds())
        self.assertEqual(2 * HOUR - 20, round(self.run_row()["human_seconds"]))

    def test_a_background_wait_through_a_machine_off_counts_only_the_ticked_part(self) -> None:
        run = self.session()
        # Within the command's limit: off from ten minutes in to two and a half hours.
        self.ticks((0, 10 * MINUTE), (150 * MINUTE, 160 * MINUTE))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.enqueue(155 * MINUTE, tool="b1", task="task-1")
        self.read()
        self.assertEqual(10 * MINUTE + 5 * MINUTE, self.seconds())
        self.assertEqual(140 * MINUTE, round(self.run_row()["gap_seconds"]))

    def test_a_subagents_background_command_is_registered_by_the_id_in_its_text(self) -> None:
        """A subagent's transcript names the command only in the result's text. The clock
        keeps it among the commands still running, by that id, until the notice that names
        the id is heard as that command's. What the wait to the notice counts as is the
        background rule's and is not asserted here."""

        self.session()
        self.ticks((0, 2 * HOUR))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(12, "b1", "task-1")
        worker.end_turn(20)
        self.read()
        self.assertEqual({"b1": ("script", "task-1")}, self.running("worker"))
        worker.enqueue(HOUR, task="task-1")
        worker.notice(HOUR + 1, task="task-1")
        worker.end_turn(HOUR + 11)
        self.read()
        self.assertEqual({}, self.running("worker"))
        # Heard as the command's, the notice is no subagent's: only the second its record
        # takes after the enqueue is, since no command is named then.
        self.assertEqual(1, round(self.run_row("sess-1", "worker")["subagent_seconds"]))

    def running(self, agent: str) -> dict[str, tuple[str, str]]:
        """The background commands the clock of a subagent's run holds as running."""

        state = json.loads(self.run_row("sess-1", agent)["state"])
        return {
            call: (entry["kind"], entry["task"])
            for call, entry in state["clock"]["background"].items()
        }

    def test_a_queued_notice_in_a_subagents_transcript_is_heard_as_its_commands(self) -> None:
        """A subagent's transcript hands a notice over as a `queued_command` attachment. The
        line is read, as a notice naming its command, and the command is no longer among
        those running; a person's queued prompt in the same shape is no notice. What the
        wait to it counts as is the background rule's and is not asserted here."""

        self.session()
        self.ticks((0, 2 * HOUR))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(12, "b1", "task-1")
        worker.end_turn(20)
        worker.queued_notice(HOUR, task="task-1")
        worker.end_turn(HOUR + 10)
        self.read()
        self.assertEqual({}, self.running("worker"))
        last = worker.path.read_bytes().splitlines()[-2]
        self.assertTrue(worth_parsing(last))
        step = claude_step(json.loads(last), "sess-1")
        assert step is not None
        self.assertEqual((NOTIFIED, ("task-1",), True), (step.kind, step.links, step.final))
        queued = json.loads(last)
        queued["attachment"] |= {"prompt": "and the tests too", "commandMode": "prompt"}
        self.assertIsNone(claude_step(queued, "sess-1"))

    def test_a_command_moved_to_the_background_is_registered_by_the_id_in_its_line(
        self,
    ) -> None:
        """A command moved to the background as it ran is named in a line of its own,
        after whatever it printed, however long that was. The same words that a result
        shows from a file or a search, behind that file's own prefix, start nothing."""

        worker = self.subagent("sess-1", "worker")
        worker.moved_text_result(10, "b1", "moved-1")
        worker.moved_text_result(20, "b2", "moved-2", printed="step done\n" * 100)
        worker.text_result(
            30, "r1", "12\tCommand was moved to the background (ID: shown-1) after running"
        )
        worker.text_result(40, "r2", 'a "Command was moved to the background (ID: shown-2)"')
        started = [step.background for step in self.steps(worker)]
        self.assertEqual(
            [
                {"b1": {"kind": "script", "task": "moved-1"}},
                {"b2": {"kind": "script", "task": "moved-2"}},
                {},
                {},
            ],
            started,
        )

    def test_a_task_stop_result_names_the_task_it_ended(self) -> None:
        """A TaskStop result names its task in `toolUseResult`, or in its text alone; either
        way the step names that task as ended. A text that is some other JSON object names
        nothing."""

        run = self.session()
        run.task_stop_result(10, "s1", "task-1", in_text=False)
        run.task_stop_result(20, "s2", "task-2", in_text=True)
        run.text_result(30, "r1", '{"message":"ok","task_id":"task-3"}')
        steps = self.steps(run)
        self.assertEqual(
            [
                (("s1",), ("task-1",), True, {}),
                (("s2",), ("task-2",), True, {}),
                (("r1",), (), False, {}),
            ],
            [(step.closed, step.links, step.final, step.background) for step in steps],
        )

    def test_a_stopped_notice_says_its_task_was_lost(self) -> None:
        """`<status>stopped</status>` marks the task lost in every record a notice comes
        in; a finished one is final and not lost."""

        run = self.session()
        for status in ("stopped", "completed"):
            run.enqueue(10, task="task-1", status=status)
            run.queued_notice(10, task="task-1", status=status)
            run.notice(10, task="task-1", status=status)
        steps = self.steps(run)
        records = (NOTIFIED, NOTIFIED, NOTICE)
        self.assertEqual(
            [(kind, True, lost) for lost in (True, False) for kind in records],
            [(step.kind, step.final, step.lost) for step in steps],
        )

    @staticmethod
    def steps(run: ClaudeRun) -> list[Step]:
        """The steps the collector reads from a transcript, the lines it skips left out."""

        rows = [
            json.loads(line) for line in run.path.read_bytes().splitlines() if worth_parsing(line)
        ]
        steps = [claude_step(row, run.session) for row in rows]
        return [step for step in steps if step is not None]

    def test_a_results_text_naming_an_id_starts_nothing_beside_a_tool_use_result(self) -> None:
        """Only a result with no `toolUseResult` is read for the id in its text."""

        row = {
            "type": "user",
            "timestamp": stamp(0),
            "sessionId": "sess-1",
            "message": {
                "role": "user",
                "content": [
                    {"type": "tool_result", "tool_use_id": "t1", "content": "made with ID: x1"}
                ],
            },
            "toolUseResult": {"stdout": "made with ID: x1", "stderr": ""},
        }
        step = claude_step(row, "sess-1")
        assert step is not None
        self.assertEqual({}, step.background)
        del row["toolUseResult"]
        step = claude_step(row, "sess-1")
        assert step is not None
        self.assertEqual({"t1": {"kind": "script", "task": "x1"}}, step.background)

    def test_a_monitor_counts_up_to_its_last_event(self) -> None:
        run = self.session()
        self.ticks((0, 3 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("m1", "Monitor"),))
        run.result(11, "m1", taskId="mon-1", timeoutMs=1000, persistent=False)
        run.end_turn(20)
        run.enqueue(1000, task="mon-1", status=None)
        run.prompt(2000)
        self.read()
        self.assertEqual(1000.0, self.seconds())
        self.assertEqual(1000, round(self.run_row()["human_seconds"]))


class SubagentTests(Case):
    def test_waiting_for_a_subagent_is_its_time_and_not_the_coordinators(self) -> None:
        run = self.session()
        self.ticks((0, 3 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("a1", "Agent"),))
        run.agent_launched(10, "a1", "worker")
        run.end_turn(20)
        run.system(21, "stop_hook_summary")
        worker = self.subagent("sess-1", "worker")
        worker.prompt(13, "build MAIN-1", origin=None)
        worker.reply(14, tools=(("s1", "Bash"),))
        worker.result(HOUR - 1, "s1")
        worker.end_turn(HOUR)
        run.enqueue(HOUR + 1, tool="a1", task="worker")
        run.notice(HOUR + 2, tool="a1", task="worker")
        run.end_turn(HOUR + 12)
        self.read()
        self.assertEqual(21 + 10, self.seconds())
        self.assertEqual(HOUR + 2 - 21, round(self.run_row()["subagent_seconds"]))
        self.assertEqual(HOUR - 13, self.seconds("sess-1", "worker"))

    def test_a_subagent_with_no_transcript_leaves_the_wait_with_its_coordinator(self) -> None:
        run = self.session()
        self.ticks((0, 3 * HOUR))
        run.prompt(0)
        run.reply(10, tools=(("a1", "Agent"),))
        run.result(HOUR, "a1", status="completed", agentId="gone")
        run.end_turn(HOUR + 10)
        self.read()
        self.assertEqual(HOUR + 10, self.seconds())
        self.assertEqual(0, self.run_row()["subagent_seconds"])

    def test_a_foreground_subagent_with_a_transcript_is_not_counted_twice(self) -> None:
        run = self.session()
        self.ticks((0, 3 * HOUR))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(11, "go", origin=None)
        worker.end_turn(HOUR)
        run.prompt(0)
        run.reply(10, tools=(("a1", "Agent"),))
        run.result(HOUR, "a1", status="completed", agentId="worker")
        run.end_turn(HOUR + 10)
        self.read()
        self.assertEqual(20.0, self.seconds())
        self.assertEqual(HOUR - 10, self.run_row()["subagent_seconds"])

    def test_a_subagent_waiting_for_its_coordinator_is_not_working(self) -> None:
        self.session()
        self.ticks((0, 3 * HOUR))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.end_turn(100)
        worker.prompt(2 * HOUR, "more", origin="coordinator", isMeta=True)
        worker.end_turn(2 * HOUR + 50)
        self.read()
        self.assertEqual(150.0, self.seconds("sess-1", "worker"))
        self.assertEqual(2 * HOUR - 100, self.run_row("sess-1", "worker")["subagent_seconds"])
        self.assertEqual(0, self.run_row("sess-1", "worker")["human_seconds"])

    def test_a_turn_its_coordinator_started_is_no_prompt_of_a_person(self) -> None:
        """What `SendMessage` to a subagent writes in its transcript: a `user` record of
        origin `coordinator` and `isMeta`, its text a string. The clock reads it as a peer's
        input, so the wait before it is the subagent's, not a person's."""

        row = {
            "type": "user",
            "timestamp": stamp(0),
            "sessionId": "sess-1",
            "isSidechain": True,
            "agentId": "worker",
            "isMeta": True,
            "origin": {"kind": "coordinator"},
            "message": {"role": "user", "content": "more"},
        }
        step = claude_step(row, "sess-1")
        assert step is not None
        self.assertEqual(PEER, step.kind)

    def test_the_wait_before_a_keep_warm_wake_keeps_its_class_and_the_reply_is_work(
        self,
    ) -> None:
        """A keep-warm wake from a stop hook, an hour after the turn ended, once straight
        after the end and once after a stop hook's summary that is still the ending.

        PENDING: the hour before the wake stays `human`, the class it had before a service
        record stopped starting a person's turn. Its own rule waits for the owner's answer
        and changes only `Clock._on_service`; this pins the class until then. The summary
        within the ending's minute must not turn that hour into work. The reply the wake
        asks for is the model's work either way.
        """

        self.session()
        self.ticks((0, 3 * HOUR))
        wake = "Stop hook feedback:\nkeepwarm: still waiting"
        for agent, summary in (("straight", False), ("summed", True)):
            worker = self.subagent("sess-1", agent)
            worker.prompt(0, "go", origin=None)
            worker.end_turn(100)
            if summary:
                worker.system(102, "stop_hook_summary")
            worker.prompt(HOUR + 100, wake, origin=None, isMeta=True)
            worker.end_turn(HOUR + 110)
        self.read()
        for agent, before in (("straight", HOUR), ("summed", HOUR - 2)):
            with self.subTest(agent=agent):
                row = self.run_row("sess-1", agent)
                self.assertEqual(before, row["human_seconds"])
                self.assertEqual(0, row["subagent_seconds"])
                self.assertEqual(HOUR + 110 - before, self.seconds("sess-1", agent))

    def test_a_wake_before_the_commands_notice_gives_nothing_back_twice(self) -> None:
        """A subagent woken while its background command runs, then the command's notice:
        nothing the notice gives back as the command's is given back twice, and every second
        of the run is in one class only."""

        self.session()
        self.ticks((0, 3 * HOUR))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(12, "b1", "task-1")
        worker.end_turn(20)
        worker.prompt(
            HOUR, "Stop hook feedback:\nkeepwarm: still waiting", origin=None, isMeta=True
        )
        worker.end_turn(HOUR + 5)
        worker.enqueue(2 * HOUR, task="task-1")
        worker.notice(2 * HOUR + 1, task="task-1")
        worker.end_turn(2 * HOUR + 11)
        self.read()
        row = self.run_row("sess-1", "worker")
        # What the waits count as is the background rule's; that each second is counted
        # once, in one class, holds under any such rule.
        names = ("human", "subagent", "external", "gap")
        for name in names:
            self.assertGreaterEqual(row[f"{name}_seconds"], 0, name)
        left = sum(row[f"{name}_seconds"] for name in names)
        self.assertEqual(2 * HOUR + 11, round(self.seconds("sess-1", "worker") + left, 6))
        spans = sorted((r["started_at"], r["ended_at"]) for r in self.segments("sess-1", "worker"))
        for (_, ended), (started, _) in itertools.pairwise(spans):
            self.assertLessEqual(ended, started)


class FailureTests(Case):
    def test_an_api_error_until_the_next_reply_is_external(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.reply(10)
        run.system(20, "api_error")
        run.system(60, "api_error")
        run.end_turn(100)
        self.read()
        self.assertEqual(20.0, self.seconds())
        self.assertEqual(80, self.run_row()["external_seconds"])

    def test_a_model_wait_past_the_limit_is_external_and_up_to_it_is_work(self) -> None:
        run = self.session()
        self.ticks((0, 3 * HOUR))
        run.prompt(0)
        run.end_turn(MODEL_WAIT_LIMIT_SECONDS)
        run.prompt(MODEL_WAIT_LIMIT_SECONDS + 1)
        run.end_turn(2 * MODEL_WAIT_LIMIT_SECONDS + 2)
        self.read()
        self.assertEqual(MODEL_WAIT_LIMIT_SECONDS, self.seconds())
        self.assertEqual(MODEL_WAIT_LIMIT_SECONDS + 1, self.run_row()["external_seconds"])
        # The tokens of the long request still count: it was spent whatever the wait.
        self.assertEqual(2, len([r for r in self.segments() if r["output_tokens"]]))

    def test_a_synthetic_reply_costs_nothing_and_is_no_model(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.reply(10)
        run.reply(40, stop="stop_sequence", model="<synthetic>", spent={}, isApiErrorMessage=True)
        self.read()
        self.assertEqual(10.0, self.seconds())
        self.assertEqual({"claude-opus-5-5"}, {row["model"] for row in self.segments()})


if __name__ == "__main__":
    unittest.main()
