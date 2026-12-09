"""What counts as work: made-up transcripts through the real collector and a real store.

Every expected number follows from the times in the case: the rule is the module
docstring of `usage_clock`, and a time is seconds after a fixed start.
"""

from __future__ import annotations

import itertools
import json
import unittest

from server.telemetry.usage_clock import MODEL_WAIT_LIMIT_SECONDS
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


#: Every class a run's time may be left out as, by its column's name.
LEFT_OUT = ("human", "subagent", "parent", "background", "external", "gap")


class WaitCase(Case):
    """What a run left out, and that its work and what it left out are its span, once."""

    def left_out(self, session: str = "sess-1", agent: str = "") -> dict[str, float]:
        row = self.run_row(session, agent)
        return {name: round(row[f"{name}_seconds"], 3) for name in LEFT_OUT}

    def assert_whole(self, span: float, session: str = "sess-1", agent: str = "") -> None:
        """No class is negative, no second is in two segments, and work and what was left
        out add up to the run's span."""

        left = self.left_out(session, agent)
        for name, seconds in left.items():
            self.assertGreaterEqual(seconds, 0, name)
        self.assertEqual(span, round(self.seconds(session, agent) + sum(left.values()), 3))
        spans = sorted((r["started_at"], r["ended_at"]) for r in self.segments(session, agent))
        for (_, ended), (started, _) in itertools.pairwise(spans):
            self.assertLessEqual(ended, started)

    def running(self, agent: str, session: str = "sess-1") -> dict[str, tuple[str, str]]:
        """The background commands the clock of a run holds as running."""

        state = json.loads(self.run_row(session, agent)["state"])
        return {
            call: (entry["kind"], entry["task"])
            for call, entry in state["clock"]["background"].items()
        }


class BackgroundTests(WaitCase):
    """A pause, no call open and the turn over, takes the class of the step that ends it:
    `background` when the run's own background work ends it, with no limit and nothing
    rewritten later (`usage_clock`)."""

    def test_a_pause_its_commands_notice_ends_is_background(self) -> None:
        """A session's transcript writes one notice as an enqueue, a `queued_command`
        attachment at the same moment, and the record that hands it to the model. The
        attachment names a command the enqueue already ended: the totals are those of the
        enqueue alone."""

        self.ticks((0, 6000))
        for session, attachment in (("one", False), ("both", True)):
            with self.subTest(session=session):
                run = self.session(session)
                run.prompt(0)
                run.reply(90, tools=(("b1", "Bash"),), background=True)
                run.background_result(92, "b1", "task-1")
                run.end_turn(100)
                run.enqueue(5000, tool="b1", task="task-1")
                if attachment:
                    run.queued_notice(5000, tool="b1", task="task-1")
                run.notice(5001, tool="b1", task="task-1")
                run.end_turn(5011)
        self.read()
        for session in ("one", "both"):
            with self.subTest(session=session):
                self.assertEqual(100 + 10, self.seconds(session))
                left = self.left_out(session)
                # The second the notice's record takes after its enqueue names no command
                # the clock still holds, as before.
                self.assertEqual(
                    (4900, 0, 1), (left["background"], left["human"], left["subagent"])
                )
                self.assert_whole(5011, session)
        self.assertEqual(self.left_out("one"), self.left_out("both"))

    def test_a_pause_counts_to_its_notice_with_no_limit(self) -> None:
        run = self.session()
        self.ticks((0, 18100))
        run.prompt(0)
        run.reply(1, tools=(("b1", "Bash"),), background=True)
        run.background_result(2, "b1", "task-1")
        run.end_turn(60)
        run.enqueue(18060, tool="b1", task="task-1")
        run.notice(18060, tool="b1", task="task-1")
        run.end_turn(18070)
        self.read()
        self.assertEqual(60 + 10, self.seconds())
        self.assertEqual(18000, self.left_out()["background"])
        self.assertEqual(0, self.left_out()["human"])
        self.assert_whole(18070)

    def test_the_turns_own_work_after_the_call_stays_work(self) -> None:
        run = self.session()
        self.ticks((0, 3700))
        run.prompt(0)
        run.reply(0, tools=(("b1", "Bash"),), background=True)
        run.background_result(1, "b1", "task-1")
        run.reply(400)
        run.reply(800)
        run.end_turn(1200)
        run.enqueue(3600, tool="b1", task="task-1")
        run.notice(3600, tool="b1", task="task-1")
        run.end_turn(3610)
        self.read()
        self.assertEqual(1200 + 10, self.seconds())
        self.assertEqual(2400, self.left_out()["background"])
        self.assert_whole(3610)

    def test_each_commands_notice_ends_its_own_pause_and_no_second_counts_twice(self) -> None:
        run = self.session()
        self.ticks((0, 4400))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"), ("b2", "Bash")), background=True)
        run.background_result(11, "b1", "task-1")
        run.background_result(12, "b2", "task-2")
        run.end_turn(100)
        run.enqueue(1900, tool="b1", task="task-1")
        run.notice(1900, tool="b1", task="task-1")
        run.end_turn(1910)
        run.enqueue(4300, tool="b2", task="task-2")
        run.notice(4300, tool="b2", task="task-2")
        run.end_turn(4310)
        self.read()
        self.assertEqual(100 + 10 + 10, self.seconds())
        self.assertEqual(1800 + 2390, self.left_out()["background"])
        self.assertEqual({}, self.running("", "sess-1"))
        self.assert_whole(4310)

    def test_a_pause_someone_else_ends_while_a_command_runs_keeps_its_class(self) -> None:
        """A person's prompt, an own subagent's notice and, in a subagent's run, its
        coordinator's message each end the pause as they would with nothing running; the
        command's notice later ends only the pause after them."""

        self.ticks((0, 4000))
        person = self.session("person")
        person.prompt(0)
        person.reply(10, tools=(("b1", "Bash"),), background=True)
        person.background_result(12, "b1", "task-1")
        person.end_turn(20)
        person.prompt(1820)
        person.end_turn(1830)
        person.enqueue(3830, tool="b1", task="task-1")
        person.notice(3830, tool="b1", task="task-1")
        person.end_turn(3840)
        agent = self.session("agent")
        agent.prompt(0)
        agent.reply(10, tools=(("b1", "Bash"), ("a1", "Agent")), background=True)
        agent.agent_launched(10, "a1", "helper")
        agent.background_result(11, "b1", "task-1")
        agent.end_turn(20)
        agent.enqueue(1820, tool="a1", task="helper")
        agent.notice(1820, tool="a1", task="helper")
        agent.end_turn(1830)
        helper = self.subagent("agent", "helper")
        helper.prompt(13, "go", origin=None)
        helper.end_turn(1800)
        worker = self.subagent("person", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(12, "b1", "task-9")
        worker.end_turn(20)
        worker.prompt(1820, "more", origin="coordinator", isMeta=True)
        worker.end_turn(1830)
        self.read()
        cases = (
            ("person", "", {"human": 1800, "background": 2000}, 3840),
            ("agent", "", {"subagent": 1800, "background": 0}, 1830),
            ("person", "worker", {"parent": 1800, "background": 0}, 1830),
        )
        for session, agent_id, expected, span in cases:
            with self.subTest(session=session, agent=agent_id):
                left = self.left_out(session, agent_id)
                self.assertEqual(expected, {name: left[name] for name in expected})
                self.assert_whole(span, session, agent_id)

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
        # Off from ten minutes in to two and a half hours.
        self.ticks((0, 10 * MINUTE), (150 * MINUTE, 160 * MINUTE))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.enqueue(155 * MINUTE, tool="b1", task="task-1")
        self.read()
        self.assertEqual(20, self.seconds())
        self.assertEqual(140 * MINUTE, round(self.run_row()["gap_seconds"]))
        self.assertEqual(155 * MINUTE - 20 - 140 * MINUTE, self.left_out()["background"])

    def test_a_notice_that_its_command_was_lost_ends_it_with_nothing_counted(self) -> None:
        """A client that exited reports, at its resume, the command it lost: the pause is a
        person's, as a resume's is, and the command is over, so a later wake with nothing
        of the run's own running keeps the class a session's wake has."""

        run = self.session()
        self.ticks((0, 21100))
        run.prompt(0)
        run.reply(10, tools=(("b1", "Bash"),), background=True)
        run.background_result(12, "b1", "task-1")
        run.end_turn(20)
        run.enqueue(20000, tool="b1", task="task-1", status="stopped")
        run.notice(20000, tool="b1", task="task-1", status="stopped")
        run.end_turn(20010)
        run.wake(21000)
        run.end_turn(21005)
        self.read()
        left = self.left_out()
        self.assertEqual((19980, 990, 0), (left["human"], left["subagent"], left["background"]))
        self.assertEqual({}, self.running(""))
        self.assert_whole(21005)

    def test_a_session_woken_while_its_own_work_runs(self) -> None:
        """A session's keep-warm wake is `background` while a command of its own runs,
        `subagent` while only its own background subagent does, and with nothing of its own
        running keeps the class it had, `subagent`."""

        self.ticks((0, 3000))
        shell = self.session("shell")
        shell.prompt(0)
        shell.reply(10, tools=(("b1", "Bash"),), background=True)
        shell.background_result(12, "b1", "task-1")
        shell.end_turn(20)
        agent = self.session("agent")
        agent.prompt(0)
        agent.reply(10, tools=(("a1", "Agent"),))
        agent.agent_launched(10, "a1", "helper")
        agent.end_turn(20)
        helper = self.subagent("agent", "helper")
        helper.prompt(13, "go", origin=None)
        helper.end_turn(900)
        alone = self.session("alone")
        alone.prompt(0)
        alone.end_turn(20)
        for run in (shell, agent, alone):
            run.wake(1020)
            run.end_turn(1025)
        self.read()
        for session, klass in (
            ("shell", "background"),
            ("agent", "subagent"),
            ("alone", "subagent"),
        ):
            with self.subTest(session=session):
                left = self.left_out(session)
                self.assertEqual(1000, left[klass])
                self.assertEqual(1000, sum(left.values()))
                self.assert_whole(1025, session)

    def test_a_service_record_after_the_ending_leaves_the_pause_to_the_step_after_it(
        self,
    ) -> None:
        """A service record over a minute after a turn ended is nobody's input, such as the
        reminder a client writes just before it hands a subagent's message over.

        An input after it ends the pause by its own rule: a subagent's message as
        `subagent`, a person's prompt as `human`, its own command's notice as `background`.
        The model's reply after it means the record ended the pause, which takes a wake's
        class up to it: `background` with a command of the run's own running, `subagent`
        with only its own background subagent, `human` with nothing; the reply is work.
        The record is the last one of a first read, so the next read decides the pause.
        """

        self.ticks((0, 3000))
        inputs = ("peer", "person", "notice")
        replies = ("command", "agent", "alone")
        runs = {}
        for session in inputs + replies:
            run = runs[session] = self.session(session)
            run.prompt(0)
            if session in ("notice", "command"):
                run.reply(10, tools=(("b1", "Bash"),), background=True)
                run.background_result(12, "b1", "task-1")
            elif session == "agent":
                run.reply(10, tools=(("a1", "Agent"),))
                run.agent_launched(10, "a1", "helper")
            run.end_turn(20)
            run.prompt(1000, "a reminder the client writes", origin=None, isMeta=True)
        helper = self.subagent("agent", "helper")
        helper.prompt(13, "go", origin=None)
        helper.end_turn(900)
        self.read()
        runs["peer"].prompt(1000, "a subagent's report", origin="peer", isMeta=True)
        runs["person"].prompt(1000)
        runs["notice"].notice(1000, tool="b1", task="task-1")
        for run in runs.values():
            run.end_turn(1030)
        self.read()
        for session, klass in (
            ("peer", "subagent"),
            ("person", "human"),
            ("notice", "background"),
            ("command", "background"),
            ("agent", "subagent"),
            ("alone", "human"),
        ):
            with self.subTest(session=session):
                left = self.left_out(session)
                self.assertEqual(980, left[klass])
                self.assertEqual(980, sum(left.values()))
                self.assertEqual(20 + 30, self.seconds(session))
                self.assert_whole(1030, session)

    def test_a_main_enqueue_naming_a_subagents_task_changes_nothing(self) -> None:
        """A session's file enqueues its subagents' notices too; one names no command of the
        session's own, and the session's pause keeps its class."""

        self.ticks((0, 2100))
        for session, enqueued in (("plain", False), ("told", True)):
            run = self.session(session)
            run.prompt(0)
            run.reply(10, tools=(("b1", "Bash"),), background=True)
            run.background_result(12, "b1", "task-1")
            run.end_turn(20)
            if enqueued:
                run.enqueue(1000, task="sub-task")
            run.prompt(2000)
            run.end_turn(2010)
        self.read()
        self.assertEqual(1980, self.left_out("told")["human"])
        self.assertEqual(self.left_out("plain"), self.left_out("told"))
        self.assertEqual(self.seconds("plain"), self.seconds("told"))

    def test_a_notice_a_resume_writes_again_under_its_old_time_changes_nothing(self) -> None:
        self.ticks((0, 5100))
        for session, rewritten in (("plain", False), ("resumed", True)):
            run = self.session(session)
            run.prompt(0)
            run.reply(10, tools=(("b1", "Bash"),), background=True)
            run.background_result(12, "b1", "task-1")
            run.end_turn(20)
            run.enqueue(1000, tool="b1", task="task-1")
            run.notice(1000, tool="b1", task="task-1")
            run.end_turn(1010)
            run.prompt(5000)
            run.end_turn(5010)
            if rewritten:
                run.enqueue(1000, tool="b1", task="task-1")
                run.notice(1000, tool="b1", task="task-1")
            run.end_turn(5020)
        self.read()
        self.assertEqual(
            (980, 3990), (self.left_out("resumed")["background"], self.left_out("resumed")["human"])
        )
        self.assertEqual(self.left_out("plain"), self.left_out("resumed"))
        self.assertEqual(self.seconds("plain"), self.seconds("resumed"))

    def test_a_monitor_ends_a_pause_at_each_event_and_at_its_last_notice(self) -> None:
        run = self.session()
        self.ticks((0, 3100))
        run.prompt(0)
        run.reply(0, tools=(("m1", "Monitor"),))
        run.result(1, "m1", taskId="mon-1", timeoutMs=1_800_000, persistent=False)
        run.end_turn(30)
        # An event: the watch goes on.
        run.enqueue(600, task="mon-1", status=None)
        run.notice(600, task="mon-1", status=None)
        run.end_turn(610)
        self.read()
        self.assertEqual({"m1": ("script", "mon-1")}, self.running(""))
        run.prompt(1000)
        run.end_turn(1010)
        # Its last notice, at its deadline; nothing after it is the watch's.
        run.enqueue(1800, task="mon-1")
        run.notice(1800, task="mon-1")
        run.end_turn(1810)
        run.prompt(3000)
        run.end_turn(3010)
        self.read()
        left = self.left_out()
        self.assertEqual((570 + 790, 390 + 1190), (left["background"], left["human"]))
        self.assertEqual(30 + 10 + 10 + 10 + 10, self.seconds())
        self.assertEqual({}, self.running(""))
        self.assert_whole(3010)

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


class SubagentTests(WaitCase):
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

    def test_a_subagent_waiting_for_its_coordinator_waits_for_its_parent(self) -> None:
        """The wait before a turn its coordinator started is the parent's in a subagent's
        run. A session's own run has no parent, and the same record keeps a subagent's
        class there."""

        main = self.session()
        self.ticks((0, 3 * HOUR))
        worker = self.subagent("sess-1", "worker")
        for run in (main, worker):
            run.prompt(0, "go", origin=None)
            run.end_turn(100)
            run.prompt(2 * HOUR, "more", origin="coordinator", isMeta=True)
            run.end_turn(2 * HOUR + 50)
        self.read()
        child, own = self.run_row("sess-1", "worker"), self.run_row()
        self.assertEqual(150.0, self.seconds("sess-1", "worker"))
        self.assertEqual(
            (2 * HOUR - 100, 0, 0),
            (child["parent_seconds"], child["subagent_seconds"], child["human_seconds"]),
        )
        self.assertEqual(150.0, self.seconds())
        self.assertEqual(
            (0, 2 * HOUR - 100, 0),
            (own["parent_seconds"], own["subagent_seconds"], own["human_seconds"]),
        )

    def test_a_turn_its_coordinator_started_is_no_prompt_of_a_person(self) -> None:
        """What `SendMessage` to a subagent writes in its transcript: a `user` record of
        origin `coordinator` and `isMeta`, its text a string. The clock reads it as a peer's
        input that its parent may have started."""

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
        self.assertEqual((PEER, True), (step.kind, step.by_parent))
        row["origin"] = {"kind": "peer"}
        step = claude_step(row, "sess-1")
        assert step is not None
        self.assertEqual((PEER, False), (step.kind, step.by_parent))

    def test_the_wait_before_a_keep_warm_wake_keeps_its_class_and_the_reply_is_work(
        self,
    ) -> None:
        """A keep-warm wake from a stop hook, an hour after the turn ended, once straight
        after the end and once after a stop hook's summary that is still the ending.

        With nothing of the run's own running, the hour before the wake keeps the class a
        service record's pause has, `human`. The summary within the ending's minute must
        not turn that hour into work. The reply the wake asks for is the model's work.
        """

        self.session()
        self.ticks((0, 3 * HOUR))
        for agent, summary in (("straight", False), ("summed", True)):
            worker = self.subagent("sess-1", agent)
            worker.prompt(0, "go", origin=None)
            worker.end_turn(100)
            if summary:
                worker.system(102, "stop_hook_summary")
            worker.wake(HOUR + 100)
            worker.end_turn(HOUR + 110)
        self.read()
        for agent, before in (("straight", HOUR), ("summed", HOUR - 2)):
            with self.subTest(agent=agent):
                row = self.run_row("sess-1", agent)
                self.assertEqual(before, row["human_seconds"])
                self.assertEqual(0, row["subagent_seconds"])
                self.assertEqual(HOUR + 110 - before, self.seconds("sess-1", agent))

    def test_each_wake_while_its_command_runs_ends_a_background_piece(self) -> None:
        """No notice ever comes: each wake ends the piece before it, the reply it asks for
        is work, and nothing after the last wake is counted."""

        self.session()
        self.ticks((0, 7000))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(90, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(92, "b1", "task-1")
        worker.end_turn(100)
        worker.wake(3340)
        worker.end_turn(3345)
        worker.wake(6580)
        worker.end_turn(6585)
        self.read()
        left = self.left_out("sess-1", "worker")
        self.assertEqual((3240 + 3235, 0), (left["background"], left["human"]))
        self.assertEqual(100 + 5 + 5, self.seconds("sess-1", "worker"))
        self.assert_whole(6585, "sess-1", "worker")

    def test_a_wake_before_the_commands_notice_gives_nothing_back_twice(self) -> None:
        """A subagent woken while its background command runs, then the command's notice:
        both pieces are background, and every second of the run is in one class only."""

        self.session()
        self.ticks((0, 5000))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(12, "b1", "task-1")
        worker.end_turn(20)
        worker.wake(3260)
        worker.end_turn(3265)
        worker.queued_notice(4800, task="task-1")
        worker.end_turn(4810)
        self.read()
        left = self.left_out("sess-1", "worker")
        self.assertEqual((3240 + 1535, 0), (left["background"], left["human"]))
        self.assertEqual(20 + 5 + 10, self.seconds("sess-1", "worker"))
        self.assert_whole(4810, "sess-1", "worker")

    def test_a_late_queued_notice_ends_its_command_and_moves_no_time(self) -> None:
        """A notice handed over 70 s behind the newest record, after a wake's reply: no time
        moves, and the command is over, so the next wake finds nothing of the run's own."""

        self.session()
        self.ticks((0, 2100))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(12, "b1", "task-1")
        worker.end_turn(20)
        worker.wake(1000)
        worker.reply(1005)
        worker.end_turn(1080)
        worker.queued_notice(1010, task="task-1")
        late = worker.path.read_bytes().splitlines()[-1]
        self.assertTrue(worth_parsing(late))
        self.read()
        self.assertEqual({}, self.running("worker"))
        worker.wake(2000)
        worker.end_turn(2005)
        self.read()
        left = self.left_out("sess-1", "worker")
        self.assertEqual((980, 920), (left["background"], left["human"]))
        self.assertEqual(20 + 5 + 75 + 5, self.seconds("sess-1", "worker"))
        self.assert_whole(2005, "sess-1", "worker")

    def test_a_command_moved_to_the_background_ends_its_pause_with_its_notice(self) -> None:
        self.session()
        self.ticks((0, 1300))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),))
        worker.moved_text_result(190, "b1", "bm1")
        worker.end_turn(200)
        self.read()
        self.assertEqual({"b1": ("script", "bm1")}, self.running("worker"))
        worker.queued_notice(1200, task="bm1")
        worker.end_turn(1210)
        self.read()
        self.assertEqual(1000, self.left_out("sess-1", "worker")["background"])
        self.assertEqual(200 + 10, self.seconds("sess-1", "worker"))
        self.assert_whole(1210, "sess-1", "worker")

    def test_a_task_stop_ends_its_command(self) -> None:
        """After its own TaskStop the run holds nothing: its coordinator's message ends the
        next pause as its parent's, and a wake after that finds nothing of its own."""

        self.session()
        self.ticks((0, 4100))
        worker = self.subagent("sess-1", "worker")
        worker.prompt(0, "go", origin=None)
        worker.reply(10, tools=(("b1", "Bash"),), background=True)
        worker.background_text_result(12, "b1", "task-1")
        worker.end_turn(20)
        worker.wake(1020)
        worker.reply(1025, tools=(("s1", "TaskStop"),))
        worker.task_stop_result(1026, "s1", "task-1", in_text=True)
        worker.end_turn(1030)
        worker.prompt(3030, "more", origin="coordinator", isMeta=True)
        worker.end_turn(3040)
        worker.wake(4040)
        worker.end_turn(4045)
        self.read()
        self.assertEqual({}, self.running("worker"))
        left = self.left_out("sess-1", "worker")
        self.assertEqual((1000, 2000, 1000), (left["background"], left["parent"], left["human"]))
        self.assert_whole(4045, "sess-1", "worker")


class NoticeWaitTests(WaitCase):
    def test_notice_with_linked_completion_and_coordinator_survives_chunk_boundaries(self) -> None:
        self.session()
        self.ticks((0, HOUR))
        for agent, incremental in (("whole", False), ("chunked", True)):
            run = self.subagent("sess-1", agent)
            run.prompt(0, "go", origin=None)
            run.reply(10, tools=(("b1", "Bash"),), background=True)
            run.background_text_result(12, "b1", "task-1")
            run.end_turn(20)
            run.notice(120, task="other-task")
            if incremental:
                self.read()
                self.assertIn("b1", self.running(agent))

            run.queued_notice(200, task="task-1")
            run.queued_notice(205, task="task-1")
            run.system(500, "compact_boundary")
            if incremental:
                self.read()
                self.assertEqual({}, self.running(agent))
                self.assertEqual(0, self.left_out(agent=agent)["external"])

            run.prompt(900, "more", origin="coordinator", isMeta=True)
            run.reply(910, tools=(("b2", "Bash"),))
            run.notice(1000, task="another-task")
            run.result(1010, "b2")
            run.end_turn(1020)
            run.notice(1100, task="next-task")
            run.end_turn(2400)
            run.prompt(2700, "more", origin="coordinator", isMeta=True)
            run.end_turn(2710)
            self.read()
            self.assertEqual({}, self.running(agent))
            self.assert_whole(2710, agent=agent)

        wanted = {"gap": 780, "external": 1300, "parent": 300}
        self.assertEqual(wanted, {name: self.left_out(agent="whole")[name] for name in wanted})
        self.assertEqual(self.left_out(agent="whole"), self.left_out(agent="chunked"))
        self.assertEqual(self.seconds(agent="whole"), self.seconds(agent="chunked"))
        states, clocks = [], []
        for agent in ("whole", "chunked"):
            row = self.run_row(agent=agent)
            states.append(
                self.reader.execute(
                    "SELECT state, started_at, ended_at, seconds, provisional"
                    " FROM usage_run_states WHERE run_id = ? ORDER BY ordinal",
                    (row["id"],),
                ).fetchall()
            )
            clocks.append(json.loads(row["state"])["clock"])
        self.assertTrue(states[0])
        self.assertEqual(states[0], states[1])
        self.assertEqual(clocks[0], clocks[1])

    def test_bookkeeping_does_not_confirm_a_notice_before_a_new_prompt(self) -> None:
        run = self.session()
        self.ticks((0, 60), (600, 1800))
        run.prompt(0)
        run.end_turn(1)
        run.notice(10, task="finished-task")
        run.system(1200, "compact_boundary")
        self.read()
        self.assertEqual(0, self.run_row()["external_seconds"])

        run.prompt(1202)
        run.end_turn(1210)
        self.read()
        row = self.run_row()
        self.assertEqual(0, row["external_seconds"])
        self.assertEqual(1192, row["gap_seconds"])
        self.assertEqual(9, self.seconds())

    def test_a_reply_confirms_the_wait_after_the_notice(self) -> None:
        run = self.session()
        self.ticks((0, 60), (600, 1800))
        run.prompt(0)
        run.end_turn(1)
        run.notice(10, task="finished-task")
        run.system(1200, "compact_boundary")
        run.end_turn(1201)
        self.read()
        row = self.run_row()
        self.assertEqual(651, row["external_seconds"])
        self.assertEqual(540, row["gap_seconds"])
        self.assertEqual(1, self.seconds())

    def test_an_api_failure_confirms_the_wait_after_the_notice(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(1)
        run.notice(10, task="finished-task")
        run.system(50, "compact_boundary")
        run.system(70, "api_error")
        run.end_turn(90)
        self.read()
        row = self.run_row()
        self.assertEqual(20, row["external_seconds"])
        self.assertEqual(0, row["gap_seconds"])
        self.assertEqual(61, self.seconds())

    def test_a_later_notice_starts_its_own_wait(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.end_turn(1)
        run.notice(10, task="first-task")
        run.notice(900, task="second-task")
        run.end_turn(904)
        self.read()
        row = self.run_row()
        self.assertEqual(0, row["external_seconds"])
        self.assertEqual(890, row["gap_seconds"])
        self.assertEqual(5, self.seconds())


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
