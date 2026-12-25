"""When every other agent session on the machine has finished its work.

The oracle is what the sessions of a made-up evening did, minute by minute: each is played
through the real hooks, the transcript its client writes and the real reader of transcripts,
and the condition is asked every minute. It may never hold while a session still has work it
goes on with, since what follows it is the computer going off; how late it comes is the
silence the rule asks for, 10 minutes, or 60 where work may go on out of sight.
"""

from __future__ import annotations

import datetime as dt
import functools
import json
import os
import unittest
from collections.abc import Callable, Sequence
from unittest import mock

from server import processes
from server.hooks import ingest, normalize
from server.planning import (
    calls,
    composed,
    conditions,
    leases,
    other_sessions,
    requests,
    sweep,
    watches,
)
from server.planning import service as planning
from tests.test_planning_closing import AS_B, NOW
from tests.test_planning_watches import Watches, at
from tests.test_store_schema_pin import declaration_digest
from tests.usage_fixtures import START, Case, ClaudeRun, CodexRun, epoch, stamp

ASKER = "sess-asker"
AT_WORK, UNREAD, FINISHED = (
    other_sessions.AT_WORK,
    other_sessions.UNREAD,
    other_sessions.FINISHED,
)


class Player:
    """One session: what its client does at a minute, told by its hooks and its transcript."""

    client: str

    def __init__(self, machine: Machine, name: str) -> None:
        self.machine, self.name = machine, name
        self.path = machine.root / "projects" / f"{name}.jsonl"

    def hook(self, minute: float, event: str, agent: str | None = None, **fields: object) -> None:
        self.machine.hook(self, minute, event, agent, **fields)


class Claude(Player):
    client = "claude"

    def __init__(self, machine: Machine, name: str) -> None:
        super().__init__(machine, name)
        self.run = ClaudeRun(self.path, name)

    def prompt(self, minute: float) -> None:
        self.run.prompt(minute * 60)
        self.hook(minute, "user-prompt-submit", prompt="go on")

    def end(self, minute: float) -> None:
        self.run.end_turn(minute * 60)
        self.hook(minute, "stop")

    def call(self, minute: float, *names: str) -> None:
        self.run.reply(minute * 60, tools=tuple((name, "Bash") for name in names))

    def command(self, minute: float, name: str) -> None:
        """A command that goes on in the background."""

        self.run.reply(minute * 60, tools=((name, "Bash"),), background=True)
        self.run.background_result(minute * 60, name, f"task-{name}")

    def agent(self, minute: float, name: str) -> None:
        self.run.reply(minute * 60, tools=((name, "Agent"),), background=True)
        self.run.agent_launched(minute * 60, name, f"agent-{name}")
        self.hook(minute, "subagent-start", f"agent-{name}")

    def agent_stops(self, minute: float, name: str) -> None:
        self.hook(minute, "subagent-stop", f"agent-{name}")

    def notice(self, minute: float, name: str) -> None:
        """What ran in the background ended, and its notice starts a turn."""

        self.run.notice(minute * 60, tool=name)
        self.hook(minute, "user-prompt-submit", prompt="notice")


class Codex(Player):
    client = "codex"

    def __init__(self, machine: Machine, name: str) -> None:
        super().__init__(machine, name)
        self.run = CodexRun(self.path, name)

    def prompt(self, minute: float) -> None:
        self.run.started(minute * 60)
        self.run.message(minute * 60, "user", "go on")
        self.hook(minute, "user-prompt-submit", prompt="go on", turn_id=f"turn-{minute}")

    def end(self, minute: float) -> None:
        self.run.message(minute * 60)
        self.run.complete(minute * 60)
        self.hook(minute, "stop", turn_id="turn")


class Machine(Case):
    def setUp(self) -> None:
        super().setUp()
        self._events = 0
        self.booted = -600.0
        started = mock.patch.object(processes, "machine_started", lambda: epoch(self.booted * 60))
        started.start()
        self.addCleanup(started.stop)
        self.asker = Claude(self, ASKER)
        self.asker.prompt(0)

    def hook(
        self, player: Player, minute: float, event: str, agent: str | None, **fields: object
    ) -> None:
        self._events += 1
        payload = {"session_id": player.name, "transcript_path": str(player.path), **fields}
        if agent is not None:
            payload["agent_id"] = agent
        record = normalize.lifecycle_event(
            player.client,
            event,
            payload,
            event_uid=f"00000000-0000-4000-8000-{self._events:012d}",
            occurred_at=stamp(minute * 60),
        )
        assert record is not None
        ingest.record(self.conn, record, delivery="direct")
        self.conn.commit()

    def look(self, minute: float, *, read: bool = True) -> other_sessions.Others:
        """What the condition finds at a minute, once the reader made its pass."""

        for path in (self.root / "projects").glob("*.jsonl"):
            # The file's own time is read too; its last record says when it was written.
            last = max(
                str(json.loads(line).get("timestamp") or "")
                for line in path.read_text(encoding="utf-8").splitlines()
            )
            written = dt.datetime.fromisoformat(last).timestamp() if last else epoch(0)
            os.utime(path, (written, written))
        if read:
            self.read()
        now = START + dt.timedelta(minutes=minute)
        with mock.patch.object(leases, "utc_now", lambda: now):
            return other_sessions.read(self.conn, ASKER, now, conditions.KINDS)

    def found(self, minute: float) -> str:
        return self.look(minute).found

    def held(
        self, evening: Sequence[tuple[float, Callable[[float], None]]], until: int
    ) -> int | None:
        """The first minute the condition holds, asked every minute of the evening."""

        waiting = sorted(evening, key=lambda one: one[0])
        for minute in range(1, until + 1):
            while waiting and waiting[0][0] <= minute:
                moment, happens = waiting.pop(0)
                happens(moment)
            if self.found(minute) == FINISHED:
                return minute
        return None


class EveningTests(Machine):
    """Four evenings on which the others were waited for."""

    def test_three_codex_sessions_asked_to_stop(self) -> None:
        one, two, three = (Codex(self, f"cx-{number}") for number in range(3))
        for player in (one, two, three):
            player.prompt(0)
        evening = [(2, one.end), (4, two.end), (5, three.end), (6, three.prompt), (9, three.end)]
        self.assertEqual(69, self.held(evening, 90))

    def test_agents_in_a_cloud_are_not_there_to_wait_for(self) -> None:
        self.assertEqual(other_sessions.Others(FINISHED), self.look(1))

    def test_one_codex_session_in_a_single_long_turn(self) -> None:
        other = Codex(self, "cx-long")
        other.prompt(0)
        self.assertEqual(80, self.held([(20, other.end)], 90))

    def test_three_sessions_that_wait_for_what_they_left_running(self) -> None:
        """The last stands silent for 25 minutes on a subagent and for 34 on a command, with
        every turn on the machine over."""

        first, second, third = (Claude(self, f"cl-{number}") for number in range(3))
        for player in (first, second, third):
            player.prompt(0)
        evening = [
            (10, first.end),
            (5, lambda m: second.command(m, "suite")),
            (6, second.end),
            (30, lambda m: second.notice(m, "suite")),
            (32, second.end),
            (8, lambda m: third.agent(m, "worker")),
            (9, third.end),
            (33.5, lambda m: third.agent_stops(m, "worker")),
            (34, lambda m: third.notice(m, "worker")),
            (36, lambda m: third.command(m, "checks")),
            (37, third.end),
            (71, lambda m: third.notice(m, "checks")),
            (88, third.end),
        ]
        self.assertEqual(98, self.held(evening, 120))


class SessionTests(Machine):
    def test_a_command_in_the_background_is_work_however_long_it_is_silent(self) -> None:
        other = Claude(self, "cl")
        other.prompt(0)
        other.command(1, "suite")
        other.end(2)
        self.assertEqual([AT_WORK] * 3, [self.found(minute) for minute in (13, 63, 300)])
        other.notice(301, "suite")
        other.end(302)
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (311, 312)])

    def test_a_subagent_continued_after_its_notice_is_work(self) -> None:
        """Its launch is over for the transcript, and its start alone says it works again."""

        other = Claude(self, "cl")
        other.prompt(0)
        other.agent(1, "worker")
        other.agent_stops(2, "worker")
        other.notice(2, "worker")
        other.hook(3, "subagent-start", "agent-worker")
        other.end(4)
        self.assertEqual(AT_WORK, self.found(30))
        other.agent_stops(31, "worker")
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (40, 41)])

    def test_what_ran_when_the_machine_went_off_is_over(self) -> None:
        other, gone = Claude(self, "cl"), Claude(self, "cl-gone")
        for player in (other, gone):
            player.prompt(0)
            player.command(1, "server")
            player.end(2)
        other.prompt(30)
        other.end(31)
        self.assertEqual(AT_WORK, self.found(60))
        self.booted = 20
        others = self.look(60)
        self.assertEqual(
            (FINISHED, ["cl"]), (others.found, [one.session_id for one in others.finished])
        )

    def test_where_the_machine_does_not_say_when_it_started_nothing_is_over(self) -> None:
        other = Claude(self, "cl")
        other.prompt(0)
        other.command(1, "server")
        other.end(2)
        with mock.patch.object(processes, "machine_started", lambda: None):
            self.assertEqual(AT_WORK, self.found(60))

    def test_a_codex_session_is_waited_for_an_hour(self) -> None:
        other = Codex(self, "cx")
        other.prompt(0)
        other.end(1)
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (60, 61)])

    def test_a_codex_call_that_left_no_transcript_is_waited_for_ten_minutes(self) -> None:
        """The client names a thread by a session of its own, which ends in seconds."""

        naming = Codex(self, "cx-naming")
        naming.hook(0, "user-prompt-submit", prompt="a name", transcript_path=None)
        naming.hook(0, "session-end", reason="other", transcript_path=None)
        naming.path.unlink()
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (9, 10)])

    def test_a_turn_no_hook_ended_is_waited_for_an_hour_and_an_open_call_for_good(self) -> None:
        stopped = Claude(self, "cl-stopped")
        stopped.prompt(0)
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (59, 60)])
        calling = Claude(self, "cl-calling")
        calling.prompt(60)
        calling.call(61, "long")
        self.assertEqual(AT_WORK, self.found(400))

    def test_a_session_that_ended_needs_the_silence_alone(self) -> None:
        other = Claude(self, "cl")
        other.prompt(0)
        other.command(1, "suite")
        other.end(2)
        other.hook(3, "session-end", reason="other")
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (12, 13)])

    def test_one_waiting_for_the_owner_is_named_apart_unless_it_has_work_left(self) -> None:
        asks = Claude(self, "cl-asks")
        asks.prompt(0)
        asks.call(1, "push")
        asks.hook(1, "notification", notification_type="permission_prompt")
        self.assertEqual(AT_WORK, self.found(10))
        others = self.look(11)
        self.assertEqual(
            (FINISHED, (), ["cl-asks"]),
            (others.found, others.finished, [one.session_id for one in others.asking]),
        )
        for name, left in (
            ("cl-background", lambda one: one.command(1, "suite")),
            ("cl-second-call", lambda one: one.call(1, "push", "build")),
        ):
            with self.subTest(name):
                busy = Claude(self, name)
                busy.prompt(0)
                left(busy)
                busy.hook(1, "notification", notification_type="permission_prompt")
                self.assertEqual(AT_WORK, self.found(60))
                busy.hook(2, "session-end", reason="other")

    def test_the_one_that_asks_its_subagents_and_one_never_prompted_do_not_count(self) -> None:
        self.asker.agent(1, "worker")
        opened = Claude(self, "cl-opened")
        opened.run.bookkeeping()
        opened.hook(1, "session-start", source="startup")
        self.assertEqual(other_sessions.Others(FINISHED), self.look(2))

    def test_one_known_by_its_writes_alone_is_held_to_the_longer_silence(self) -> None:
        reference, _item = self.item()
        self.conn.execute(
            "INSERT INTO sessions(id, client, status, started_at, last_seen)"
            " VALUES ('hookless', 'claude', 'active', ?1, ?1)",
            (stamp(0),),
        )
        self.write("hookless", reference, 0)
        self.conn.execute(
            "UPDATE sessions SET last_seen = ? WHERE id = 'hookless'", (stamp(0)[:19] + "Z",)
        )
        self.conn.commit()
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (59, 60)])

    def test_an_attempt_valkama_runs_is_work(self) -> None:
        _reference, item = self.item()
        self.conn.execute(
            "INSERT INTO executions(execution_id, work_item_id, client_family, role, environment,"
            " expected_effect, status, started_at)"
            " VALUES ('x', ?, 'claude', 'build', 'local', 'write', 'running', ?)",
            (item, stamp(0)[:19] + "Z"),
        )
        self.conn.commit()
        self.assertEqual(AT_WORK, self.found(300))


QUESTION = "6f1c2a8e-0000-4000-8000-0000000000b1"
FIELD = {"id": "way", "label": "Way", "type": "text", "required": True, "options": []}


class WaitTests(Machine):
    """A session whose turn is over and which something it waits for will start again."""

    def setUp(self) -> None:
        super().setUp()
        self.reference, self.identity = self.item()
        self.one, self.two = Claude(self, "cl-one"), Claude(self, "cl-two")
        for player in (self.one, self.two):
            player.prompt(0)
            player.end(1)

    def by(self, who: Player | calls.Identity, minute: float, write: Callable[[], object]) -> None:
        """A write to Planning at a minute, by a session or by somebody else."""

        identity = (
            who
            if isinstance(who, calls.Identity)
            else calls.Identity(
                state=calls.CONFIRMED,
                source=calls.CLAUDE_HOOK,
                session_id=who.name,
                client=who.client,
            )
        )
        tables = {"work_item_events": "id", "work_item_comments": "id"}
        tables["work_item_requests"] = "rowid"
        before = {
            table: self.conn.execute(f"SELECT COALESCE(MAX({key}), 0) FROM {table}").fetchone()[0]
            for table, key in tables.items()
        }
        now = START + dt.timedelta(minutes=minute)
        with (
            mock.patch.object(leases, "utc_now", lambda: now),
            calls.bind(identity, "apply_work_item_changes"),
        ):
            write()
        # The clock of the machine the test runs on dated the rows: say the minute instead.
        written = stamp(minute * 60)[:19] + "Z"
        for table, key in tables.items():
            self.conn.execute(
                f"UPDATE {table} SET created_at = ? WHERE {key} > ?", (written, before[table])
            )
        self.conn.execute(
            "UPDATE work_item_requests SET resolved_at = ? WHERE resolved_at < '2030'", (written,)
        )
        self.conn.commit()

    def waits(self, who: Player, on: str, *, since: float | None = None, **params: object) -> None:
        """The session waits on a condition, as its row says it."""

        self.conn.execute(
            "INSERT INTO work_item_watches(watch_id, work_item_id, condition, params, action,"
            " wakes, session_id, since, expires_at)"
            " VALUES (lower(hex(randomblob(8))), ?, ?, ?, 'wake', 'setter', ?, ?, ?)",
            (
                self.identity,
                on,
                json.dumps(params),
                who.name,
                stamp(60 + self.conn.total_changes if since is None else since * 60),
                stamp(30 * 24 * 3600),
            ),
        )
        self.conn.commit()

    def expected(self, minute: float) -> tuple[str, dict[str, list[str]]]:
        others = self.look(minute)
        return others.found, {
            one.session.session_id: [wait.text for wait in one.on] for one in others.expecting
        }

    def test_a_session_whose_own_signal_is_to_come_is_at_work_until_it_is_done(self) -> None:
        self.by(
            self.one,
            0.5,
            lambda: planning.set_watch(
                self.conn, self.reference, {"on": "signal", "signal": "built"}
            ),
        )
        self.assertEqual([AT_WORK] * 3, [self.found(minute) for minute in (12, 60, 300)])
        self.by(
            calls.browser(),
            301,
            lambda: planning.send_signal(self.conn, self.reference, "built"),
        )
        # The signal came, and its session has not taken the news up yet.
        self.assertEqual(AT_WORK, self.found(302))
        self.one.prompt(303)
        self.one.end(305)
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (314, 315)])

    def test_each_kind_says_whether_it_starts_a_session_by_itself(self) -> None:
        """Asked at minute 20: six hours from then is 15:20, and a day before that is minute
        -1060."""

        def outside(on: str, **entry: object) -> dict[str, object]:
            """The parameters a call that names these fields leaves in the row."""

            read = conditions.KINDS[on].outside
            assert read is not None
            return read.parse(entry)

        near, far = "2030-03-04T15:20:00Z", "2030-03-04T15:20:01Z"
        cases: list[tuple[str, dict[str, object], str | None]] = [
            ("signal", {"signal": "built"}, None),
            ("script", {"argv": ["python", "check.py"], "every_minutes": 5}, None),
            ("moment", {"at": near}, None),
            ("moment", {"at": near, "source": "quota"}, None),
            ("moment", {"at": far}, f"at {far}"),
            (
                "state",
                {"item": self.identity, "state": "done"},
                f"when {self.reference} comes to done",
            ),
            ("answer", {"question": QUESTION}, f"when the question {QUESTION} is answered"),
            ("silence", {"item": self.identity, "quiet_days": 1, "since": -1060}, None),
            (
                "silence",
                {"item": self.identity, "quiet_days": 1, "since": -1059},
                f"when {self.reference} stands 1 days with nothing new",
            ),
            ("github", outside("github", repo="octo/hello", commit="a1b2c3d"), None),
            (
                "github",
                outside("github", repo="octo/hello", pr=7),
                "when the pull request octo/hello#7 is merged",
            ),
            (
                "github",
                outside("github", repo="octo/hello", issue=7),
                "when the issue octo/hello#7 is closed",
            ),
            (
                "github",
                outside("github", repo="octo/hello", release="v2"),
                "when octo/hello releases something newer than v2",
            ),
            (
                "package",
                outside("package", registry="npm", name="left-pad", at_least="2.0.0"),
                "when npm has left-pad 2.0.0 or newer",
            ),
            (
                "http",
                outside("http", url="https://example.com/"),
                "when https://example.com/ is there",
            ),
            (
                "sessions",
                {"besides": "cl-one"},
                "when every other session on this machine has finished",
            ),
        ]
        self.assertEqual(set(conditions.KINDS), {on for on, _params, _said in cases})
        for on, params, said in cases:
            with self.subTest(on, **params):
                self.conn.execute("DELETE FROM work_item_watches")
                self.waits(self.one, on, **params)  # type: ignore[arg-type]
                expected = (AT_WORK, {}) if said is None else (FINISHED, {"cl-one": [said]})
                self.assertEqual(expected, self.expected(20))

    def test_two_that_wait_for_each_other_do_not_keep_each_other_at_work(self) -> None:
        other_reference, other = self.item("Other")
        self.waits(self.one, "state", item=other, state="done")
        self.waits(self.two, "state", item=self.identity, state="done")
        for player in (self.one, self.two):
            self.waits(player, "sessions", besides=player.name)
        every = "when every other session on this machine has finished"
        self.assertEqual(
            (
                FINISHED,
                {
                    "cl-one": [f"when {other_reference} comes to done", every],
                    "cl-two": [f"when {self.reference} comes to done", every],
                },
            ),
            self.expected(20),
        )

    def test_a_subagents_watch_is_its_sessions(self) -> None:
        self.by(
            calls.Identity(
                state=calls.CONFIRMED,
                source=calls.CLAUDE_HOOK,
                session_id="cl-one",
                agent_id="agent-worker",
                client="claude",
            ),
            0.5,
            lambda: planning.set_watch(
                self.conn, self.reference, {"on": "signal", "signal": "built"}
            ),
        )
        self.assertEqual(AT_WORK, self.found(60))

    def test_a_watch_that_wakes_all_starts_whoever_holds_its_item(self) -> None:
        self.claim("cl-one", self.reference, 0)
        self.by(
            self.asker,
            0.5,
            lambda: planning.set_watch(
                self.conn, self.reference, {"on": "signal", "signal": "built"}
            ),
        )
        self.assertEqual(AT_WORK, self.found(60))
        self.conn.execute("UPDATE work_item_watches SET wakes = 'setter'")
        self.conn.commit()
        self.assertEqual(FINISHED, self.found(60))

    def test_a_watch_of_a_session_that_ended_wakes_nobody(self) -> None:
        self.waits(self.one, "signal", signal="built")
        self.one.hook(2, "session-end", reason="other")
        self.assertEqual((FINISHED, {}), self.expected(20))

    def test_a_condition_another_build_wrote_is_not_known(self) -> None:
        self.waits(self.one, "tide", sea="north")
        self.assertEqual(UNREAD, self.found(20))

    def test_what_it_asked_is_named_and_the_answer_starts_it_again(self) -> None:
        ask = functools.partial(planning.comment_work_item, self.conn, self.reference)

        def of_owner() -> None:
            requests.create(
                self.conn, self.reference, kind="question", prompt="Which?", fields=[FIELD]
            )

        def of_session() -> None:
            requests.ask_sessions(
                self.conn, self.reference, sessions=["cl-two"], prompt="Which?", fields=[FIELD]
            )

        def answered() -> None:
            identity = self.conn.execute(
                "SELECT request_id FROM work_item_requests ORDER BY rowid DESC LIMIT 1"
            ).fetchone()[0]
            requests.resolve(
                self.conn, identity, status="answered", answers={"way": "left"}, expected_revision=0
            )

        def replied() -> None:
            root = self.conn.execute(
                "SELECT MAX(id) FROM work_item_comments WHERE awaits_reply = 1"
            ).fetchone()[0]
            ask("this way", reply_to=root)

        ref = self.reference
        for minute, said, asks, brings, by in (
            (0, f"the owner's answer on {ref}", of_owner, answered, calls.browser()),
            (100, f"another session's answer on {ref}", of_session, answered, self.two),
            (200, f"a reply on {ref}", lambda: ask("?", awaits_reply=True), replied, self.asker),
        ):
            with self.subTest(said):
                self.by(self.one, minute, asks)
                self.assertEqual((FINISHED, {"cl-one": [said]}), self.expected(minute + 80))
                self.by(by, minute + 81, brings)
                # The one that answered is heard then itself: only the asker is looked at.
                self.conn.execute(
                    "UPDATE sessions SET last_seen = ? WHERE id = 'cl-two'", (stamp(0),)
                )
                self.conn.commit()
                self.assertEqual(AT_WORK, self.found(minute + 90))
                self.assertEqual((FINISHED, {}), self.expected(minute + 92))

    def test_each_thing_it_waits_for_is_named_once_while_it_may_come(self) -> None:
        ref = self.reference
        ask = functools.partial(planning.comment_work_item, self.conn, awaits_reply=True)
        for _time in range(2):
            self.by(
                self.one,
                0,
                lambda: requests.create(
                    self.conn, ref, kind="question", prompt="Which?", fields=[FIELD]
                ),
            )
        asked = self.conn.execute("SELECT request_id FROM work_item_requests").fetchone()[0]
        self.waits(self.one, "answer", question=asked)
        closed, identity = self.item("Closed")
        ended, _identity = self.item("Ended")
        self.by(self.one, 0, lambda: ask(closed, "?"))
        self.by(self.one, 0, lambda: ask(ended, "?"))
        self.conn.execute(
            "UPDATE work_items SET state_id = (SELECT state_id FROM workflow_states"
            " WHERE category = 'cancelled') WHERE work_item_id = ?",
            (identity,),
        )
        self.conn.execute(
            "INSERT INTO work_item_events(work_item_id, action, detail, call_id, created_at)"
            " SELECT work_item_id, 'comment_resolved', id, call_id, created_at"
            " FROM work_item_comments ORDER BY id DESC LIMIT 1"
        )
        self.conn.commit()
        self.assertEqual(
            (FINISHED, {"cl-one": [f"the owner's answer on {ref}"]}), self.expected(80)
        )

    def test_a_question_just_asked_of_it_starts_it(self) -> None:
        self.by(
            self.asker,
            60,
            lambda: requests.ask_sessions(
                self.conn, self.reference, sessions=["cl-one"], prompt="Which?", fields=[FIELD]
            ),
        )
        self.assertEqual([AT_WORK, FINISHED], [self.found(minute) for minute in (69, 71)])

    def test_words_just_written_on_its_work_start_it_and_its_own_do_not(self) -> None:
        goal = planning.create_work_item(self.conn, space="MAIN", title="Goal", kind="goal")
        planning.update_work_item(self.conn, self.reference, parent=str(goal["reference"]))
        blocker, _identity = self.item("Blocker")
        neighbour, _identity = self.item("Neighbour")
        planning.link_work_items(self.conn, blocker, self.reference, "blocks")
        self.conn.commit()
        self.claim("cl-one", self.reference, 0)
        step = planning.set_checklist(self.conn, self.item("Step")[0], ["First"])
        self.by(
            self.two,
            0,
            lambda: planning.claim_checklist_item(
                self.conn, str(step["reference"]), step["checklist"][0]["id"]
            ),
        )
        followed = planning.create_work_item(self.conn, space="MAIN", title="Followed", kind="goal")
        self.conn.execute(
            "INSERT INTO work_item_subscriptions(work_item_id, session_id, follows, call_id)"
            " SELECT ?, 'cl-two', 1, MAX(id) FROM execution_events",
            (followed["work_item_id"],),
        )
        self.conn.commit()
        for minute, said, who, item, found in (
            (100, "a person on the item it holds", calls.browser(), self.reference, AT_WORK),
            (200, "a person on the goal over it", calls.browser(), goal["reference"], AT_WORK),
            (300, "Valkama on the goal over it", calls.valkama(), goal["reference"], AT_WORK),
            (400, "an agent on what blocks it", self.asker, blocker, AT_WORK),
            (500, "an agent on the goal over it", self.asker, goal["reference"], FINISHED),
            (600, "a person on another item", calls.browser(), neighbour, FINISHED),
            (800, "a person on the item of its step", calls.browser(), step["reference"], AT_WORK),
            (900, "a person on what it follows", calls.browser(), followed["reference"], AT_WORK),
            (1000, "an agent on what it follows", self.asker, followed["reference"], FINISHED),
        ):
            with self.subTest(said):
                write = functools.partial(planning.comment_work_item, self.conn, str(item), "look")
                self.by(who, minute, write)
                self.assertEqual(found, self.found(minute + 9))
                self.assertEqual(FINISHED, self.found(minute + 11))
        self.by(
            self.one, 1100, lambda: planning.comment_work_item(self.conn, self.reference, "done")
        )
        self.conn.execute("UPDATE sessions SET last_seen = ? WHERE id = 'cl-one'", (stamp(0),))
        self.conn.commit()
        self.assertEqual(FINISHED, self.found(1109))


class UnreadTests(Machine):
    """What is not known is never taken for finished."""

    def setUp(self) -> None:
        super().setUp()
        self.other = Claude(self, "cl")
        self.other.prompt(0)
        self.other.end(1)

    def test_a_transcript_the_reader_is_behind_on(self) -> None:
        self.assertEqual(FINISHED, self.found(20))
        self.other.command(2, "suite")
        self.assertEqual(UNREAD, self.look(20, read=False).found)
        self.assertEqual(AT_WORK, self.found(20))

    def test_a_session_the_reader_never_read(self) -> None:
        self.assertEqual(UNREAD, self.look(20, read=False).found)

    def test_a_run_an_earlier_reading_wrote(self) -> None:
        self.assertEqual(FINISHED, self.found(20))
        self.conn.execute("UPDATE usage_runs SET reading = reading - 1 WHERE session_id = 'cl'")
        self.conn.commit()
        self.assertEqual(UNREAD, self.look(20, read=False).found)

    def test_a_session_that_went_on_in_another_file(self) -> None:
        self.assertEqual(FINISHED, self.found(20))
        moved = self.root / "projects" / "elsewhere.jsonl"
        ClaudeRun(moved, "cl").prompt(120)
        self.conn.execute("UPDATE sessions SET transcript_path = ? WHERE id = 'cl'", (str(moved),))
        self.conn.commit()
        self.assertEqual(UNREAD, self.look(20, read=False).found)


ONE = other_sessions.Session("0d000000-0000-4000-8000-00000000000d", "claude")
TWO = other_sessions.Session("0e000000-0000-4000-8000-00000000000e", "codex")


class WatchTests(Watches):
    """The condition as a watch carries it, over what the sessions are said to be doing."""

    def setUp(self) -> None:
        super().setUp()
        self.others = other_sessions.Others(AT_WORK)
        self.asked: list[str] = []
        self.enterContext(mock.patch.object(other_sessions, "read", self._read))

    def _read(
        self, _conn: object, asker: str, _now: object, kinds: object
    ) -> other_sessions.Others:
        self.assertIs(conditions.KINDS, kinds)
        self.asked.append(asker)
        return self.others

    def test_it_waits_while_they_work_or_are_not_known_and_wakes_its_setter_once(self) -> None:
        declared = declaration_digest(self.conn)
        set_ = self.watch(on="sessions")
        self.assertEqual(
            (
                "when every other session on this machine has finished",
                {"key": "sessions", "values": {}},
            ),
            (set_["condition"], set_["condition_message"]),
        )
        self.sweep(at(minutes=10))
        self.others = other_sessions.Others(UNREAD)
        self.sweep(at(minutes=20))
        self.assertEqual([], self.ended())
        self.others = other_sessions.Others(FINISHED, (ONE,), (TWO,))
        with mock.patch.object(leases, "utc_now", lambda: at(minutes=30)):
            due = watches.time_due(self.conn, sweep.LIMIT)
            first = planning.end_watches(self.conn, due)
            second = planning.end_watches(self.conn, due)
        self.conn.commit()
        self.assertEqual(([set_["watch_id"]], []), (first, second))
        self.sweep(at(minutes=40))
        said = (
            f"1 other session finished ({ONE.session_id}); 1 waiting for the owner's answer"
            f" ({TWO.session_id}); agents in a cloud are not seen"
        )
        self.assertEqual([("watch_fired", f"{set_['watch_id']} {said}")], self.ended())
        self.assertEqual({AS_B["sessionId"]}, set(self.asked), "the setter is the one left out")
        self.assertEqual(declared, declaration_digest(self.conn))

    def test_unknown_to_the_end_it_expires_and_never_fires(self) -> None:
        self.others = other_sessions.Others(UNREAD)
        self.watch(on="sessions", expires_days=1)
        self.sweep(at(days=1))
        self.assertEqual(["watch_expired"], [action for action, _detail in self.ended()])

    def test_it_is_refused_when_they_have_finished_already(self) -> None:
        self.others = other_sessions.Others(FINISHED)
        status, code, message = self.refused(lambda: self.watch(on="sessions"))
        self.assertEqual((400, "watch_impossible"), (status, code))
        self.assertIn("0 other sessions finished; agents in a cloud are not seen", message)
        self.assertEqual(0, self.count())

    def test_the_outcome_counts_all_and_names_ten(self) -> None:
        many = tuple(other_sessions.Session(f"cl-{number}", "claude") for number in range(12))
        self.others = other_sessions.Others(FINISHED, many)
        answer = conditions.KINDS["sessions"].read(
            self.conn, conditions.Wait({"besides": "x"}, ""), NOW
        )
        assert isinstance(answer.outcome, composed.Text)
        self.assertEqual(
            {
                "count": 12,
                "finished": [f"cl-{number}" for number in range(10)],
                "waiting": 0,
                "asking": [],
                "expecting": 0,
                "expected": [],
                "did": None,
            },
            dict(answer.outcome.values),
        )
        self.assertIn("cl-9 and 2 more)", answer.outcome.text)

    def test_the_outcome_says_what_each_of_the_others_waits_for(self) -> None:
        reply = composed.wait("reply", "a reply on MAIN-1", reference="MAIN-1")
        many = tuple(
            composed.wait("owner", f"the owner's answer on MAIN-{number}", reference="MAIN-2")
            for number in range(4)
        )
        self.others = other_sessions.Others(
            FINISHED,
            expecting=(
                other_sessions.Expecting(ONE, (reply,)),
                other_sessions.Expecting(TWO, many),
            ),
        )
        answer = conditions.KINDS["sessions"].read(
            self.conn, conditions.Wait({"besides": "x"}, ""), NOW
        )
        assert isinstance(answer.outcome, composed.Text)
        self.assertEqual(
            (
                2,
                [
                    {"session": ONE.session_id, "on": [reply.message()], "more": 0},
                    {
                        "session": TWO.session_id,
                        "on": [wait.message() for wait in many[:3]],
                        "more": 1,
                    },
                ],
            ),
            (answer.outcome.values["expecting"], answer.outcome.values["expected"]),
        )
        self.assertEqual(
            f"0 other sessions finished; 2 more ended their turns and wait ({ONE.session_id}:"
            f" a reply on MAIN-1; {TWO.session_id}: the owner's answer on MAIN-0, the owner's"
            " answer on MAIN-1, the owner's answer on MAIN-2 and 1 more); agents in a cloud are"
            " not seen",
            answer.outcome.text,
        )

    def test_only_a_watch_takes_it_and_it_takes_no_field(self) -> None:
        with self.assertRaisesRegex(Exception, "when.on"):
            conditions.named(conditions.DEFER, {"on": "sessions"}, own=frozenset())
        _status, code, message = self.refused(lambda: self.watch(on="sessions", item=self.beta))
        self.assertEqual("invalid_request", code)
        self.assertIn("not item", message)


if __name__ == "__main__":
    unittest.main()
