"""Who works on each task at work, what the others wait for, and which go back to the queue.

The rule under test, from `task_work`: a claim says who answers for a task, and is no work on
it. A task reads as worked on while an agent stands on it and for half an hour after the last
sign of work; then it says what it waits for. One that waits for nothing and that nobody
worked on for a day goes back to the queue.

Writes and hooks go through the real paths. `at` moves the one clock and dates what is
written inside it, since the store dates a write by the machine's own. What Git says of a
commit is given as the listener keeps it; `test_unlanded` asks a real repository.
"""

from __future__ import annotations

import contextlib
import json
import os
import sqlite3
import tempfile
import uuid
from collections.abc import Callable, Iterator
from datetime import timedelta
from unittest import mock

from server import mcp_surface
from server.hooks import notify
from server.planning import (
    calls,
    chain,
    landings,
    leases,
    model,
    participation,
    read_model,
    requests,
    service,
    views,
)
from server.planning.stream import PlanningStream
from server.projects import project_registry
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
from server.telemetry import liveness
from tests.registry_fixtures import project_entry
from tests.test_planning_live_work import NOW, SPACE, LiveWorkCase, confirmed

FIELD = {"id": "answer", "label": "Answer", "type": "text", "required": True, "options": []}
MINUTE = 1 / 60
NO_REGISTRY: dict = {"status": "ok", "projects": []}


def holder(session: str, agent: str | None = None) -> str:
    return f"claude{f' agent {agent}' if agent else ''} (session {session})"


def stamp(hour: float) -> str:
    return (NOW + timedelta(hours=hour)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


class TaskWorkCase(LiveWorkCase):
    def setUp(self) -> None:
        super().setUp()
        # A write's own time comes from SQLite, and `at` moves it.
        self.conn.execute("DROP TRIGGER execution_events_append_only_update")
        self.session = self.opened()
        self.commits = 0
        self.ran((-48, 400))

    def ran(self, *spans: tuple[float, float]) -> None:
        """The machine was seen running in these hours after the start, and in no others."""

        path = liveness.path_for(os.environ["VALKAMA_DB"])
        liveness.tick(os.environ["VALKAMA_DB"], NOW.timestamp())
        with contextlib.closing(sqlite3.connect(path)) as conn, conn:
            conn.execute("DELETE FROM liveness")
            conn.executemany(
                "INSERT INTO liveness(started_at, last_at) VALUES (?, ?)",
                [(stamp(start)[:19] + "Z", stamp(end)[:19] + "Z") for start, end in spans],
            )

    def opened(self) -> str:
        """A session a person started and gave a prompt, two minutes before the clock starts."""

        session = str(uuid.uuid4())
        self.hook(session, "session-start", stamp(-2 * MINUTE), source="startup")
        self.hook(session, "user-prompt-submit", stamp(-MINUTE))
        return session

    @contextlib.contextmanager
    def at(self, hour: float) -> Iterator[None]:
        """Everything inside happens `hour` hours after the start."""

        rows = (
            ("execution_events", "received_at", "id"),
            ("work_item_events", "created_at", "id"),
            ("work_item_commits", "created_at", "rowid"),
            ("work_item_links", "created_at", "id"),
        )
        before = [
            self.conn.execute(f"SELECT COALESCE(MAX({key}), 0) FROM {table}").fetchone()[0]
            for table, _column, key in rows
        ]
        with mock.patch.object(leases, "utc_now", return_value=NOW + timedelta(hours=hour)):
            yield
            for (table, column, key), last in zip(rows, before, strict=True):
                self.conn.execute(
                    f"UPDATE {table} SET {column} = ? WHERE {key} > ?", (stamp(hour), last)
                )

    def take(self, hour: float, *references: str, agent: str | None = None) -> None:
        with self.at(hour):
            for reference in references:
                self.claim(reference, self.session, agent)

    def watch(self, hour: float, reference: str, session: str, **entry: object) -> None:
        """A watch `session` sets on the task, on a signal unless `entry` says otherwise."""

        condition = {} if "on" in entry else {"on": "signal", "signal": "built"}
        with self.at(hour), calls.bind(confirmed(session), "apply_work_item_changes"):
            service.set_watch(self.conn, reference, {**condition, **entry})

    def note(self, hour: float, reference: str, agent: str | None = None) -> None:
        with self.at(hour):
            self.comment(reference, self.session, agent)

    def ends(self, hour: float, event: str = "stop") -> None:
        self.hook(self.session, event, stamp(hour))

    def launch(self, hour: float, agent: str, label: str = "Look around") -> None:
        self.hook(self.session, "subagent-start", stamp(hour), agent=agent)
        self.hook(
            self.session,
            "post-tool-use",
            stamp(hour),
            tool_name="Agent",
            tool_response={"agentId": agent},
            tool_input={"description": label},
        )

    def committed(
        self, hour: float, reference: str, landing: dict | None, project: str = "p"
    ) -> landings.Commit:
        """A commit attached to the task, with what Git said of it, or None for not asked."""

        self.commits += 1
        commit = (project, f"{self.commits:040x}")
        with self.at(hour):
            self.conn.execute(
                "INSERT INTO commits(project_id, hash, subject, reported_at) VALUES(?, ?, ?, ?)",
                (*commit, f"feat: {self.commits}", stamp(hour)),
            )
            self.conn.execute(
                "INSERT INTO work_item_commits(work_item_id, commit_id, attached_by)"
                " VALUES(?, last_insert_rowid(), 'server')",
                (self.identity(reference),),
            )
        if landing is not None:
            self.said(hour, commit, landing)
        return commit

    def said(self, hour: float, commit: landings.Commit, landing: dict) -> None:
        landings.keep(self.conn, [(commit, landing)], stamp(hour)[:19] + "Z")

    def work(self, hour: float, *references: str) -> list[dict]:
        """What the space's read says of each task; `{}` for one not at work."""

        with self.at(hour):
            read = views.planning_payload(self.conn, space=SPACE, work=True)
        said = {item["reference"]: item.get("work", {}) for item in read["work_items"]}
        return [said[reference] for reference in references]

    def waits(self, hour: float, *references: str) -> list[str | None]:
        """What each waits for: `working` while somebody works on it."""

        return [
            "working" if work.get("working") else work.get("waits")
            for work in self.work(hour, *references)
        ]

    def sweep(self, hour: float) -> int:
        with self.at(hour):
            return service.expire_leases(self.conn)

    def claim_of(self, reference: str) -> str:
        return str(service.get_work_item(self.conn, reference)["claim_ref"])

    def call(self, name: str, session: str, **arguments: object) -> dict:
        """One MCP call of a session a Codex client proved."""

        meta = {"sessionId": session, "threadId": session, "callId": "c"}
        answer = mcp_surface.call_tool(self.conn, name, arguments, meta=meta)
        assert isinstance(answer, dict)
        return answer


MISSING = {"state": landings.MISSING, "main": "main", "branches": ["feat-x"], "branches_total": 1}
LANDED = {"state": landings.LANDED}
NO_CHANGE = {"state": landings.NO_CHANGE}


class OwnersCasesTests(TaskWorkCase):
    """The owner's cases as he named them."""

    def test_a_coordinator_of_thirty_tasks_and_twenty_subagents_shows_twenty_at_work(self) -> None:
        tasks = [self.item() for _ in range(30)]
        self.take(0, *tasks)
        for index, reference in enumerate(tasks[:20]):
            self.launch(MINUTE, f"a{index}", f"Build {reference}")
        self.ends(2 * MINUTE)
        expected = ["working"] * 20 + ["not_started"] * 10
        self.assertEqual(expected, self.waits(3 * MINUTE, *tasks))
        with self.at(3 * MINUTE):
            frame = views.planning_payload(self.conn, space=SPACE, work=True)
            listed = self.call("list_work_items", self.session, space=SPACE, limit=100)
            cards = [self.call("get_work_item", self.session, id=each) for each in tasks]
        moving = [
            item["reference"]
            for item in frame["work_items"]
            if frame["live_work"][item["work_item_id"]]["state"] == "working"
        ]
        self.assertCountEqual(tasks[:20], moving, "the graph moves the same twenty")
        rows = {row["reference"]: row["work"] for row in listed["work_items"]}
        for reference, card, wanted in zip(tasks, cards, expected, strict=True):
            for work in (rows[reference], card["work"]):
                self.assertEqual(wanted, "working" if work["working"] else work["waits"], reference)
        # Another one is taken with no refusal.
        self.take(4 * MINUTE, self.item())

    def test_one_subagent_with_ten_tasks_works_on_one(self) -> None:
        tasks = [self.item() for _ in range(10)]
        self.launch(0, "a1", f"Build {', '.join(tasks)}")
        self.take(MINUTE, *tasks, agent="a1")
        self.note(2 * MINUTE, tasks[3], "a1")
        self.ends(2 * MINUTE)
        expected = ["not_started"] * 10
        expected[3] = "working"
        self.assertEqual(expected, self.waits(3 * MINUTE, *tasks))

    def test_a_subagent_that_committed_and_ended_leaves_a_task_to_merge(self) -> None:
        task = self.item()
        self.take(0, task)
        self.launch(0, "a1", f"Build {task}")
        self.ends(MINUTE)
        self.committed(1, task, MISSING)
        self.hook(self.session, "subagent-stop", stamp(1.1), agent="a1")
        self.assertEqual(["working"], self.waits(1.5, task), "for half an hour more")
        [work] = self.work(1.7, task)
        self.assertEqual(
            {
                "working": False,
                "last_work_at": "2030-01-01T13:06:00Z",
                "taken_at": "2030-01-01T12:00:00Z",
                "waits": "unmerged",
                "commits": 1,
            },
            work,
        )
        self.hook(self.session, "user-prompt-submit", stamp(47))
        self.hook(self.session, "stop", stamp(47))
        self.assertEqual(0, self.sweep(48), "work not merged is not given away")

    def test_a_closed_session_works_on_nothing_and_keeps_its_tasks_for_twelve_hours(self) -> None:
        task = self.item()
        self.take(0, task)
        self.note(0.1, task)
        self.committed(0.1, task, MISSING)
        self.ends(0.2, "session-end")
        self.conn.execute(
            "UPDATE sessions SET ended_at = ? WHERE id = ?", (stamp(0.2), self.session)
        )
        self.assertEqual(["unmerged"], self.waits(0.3, task))
        self.assertEqual(0, self.sweep(12.1))
        self.assertEqual(1, self.sweep(12.3))
        with self.at(12.4):
            card = self.call("get_work_item", str(uuid.uuid4()), id=task)
        self.assertNotIn("work", card, "a task in the queue is not at work")
        left = card["unmerged_work"]
        self.assertEqual((holder(self.session), 1), (left["holder"], left["commits_total"]))
        self.assertEqual(
            {
                "repository": "p",
                "hash": f"{1:040x}",
                "subject": "feat: 1",
                "main": "main",
                "branches": ["feat-x"],
                "branches_total": 1,
            },
            left["commits"][0],
        )

    def test_a_client_that_fell_stops_working_by_its_own_and_its_subagents_silence(self) -> None:
        own, handed = self.item(), self.item()
        self.take(0, handed)
        self.launch(0, "a1", f"Build {handed}")
        self.take(MINUTE, own)
        self.note(2 * MINUTE, own)
        with tempfile.TemporaryDirectory() as directory:
            transcript = os.path.join(directory, f"{self.session}.jsonl")
            self.conn.execute(
                "UPDATE sessions SET transcript_path = ? WHERE id = ?", (transcript, self.session)
            )
            os.makedirs(os.path.join(directory, self.session, "subagents"))
            for path in (
                transcript,
                os.path.join(directory, self.session, "subagents", "agent-a1.jsonl"),
            ):
                with open(path, "w", encoding="utf-8"):
                    pass
                fell = (NOW + timedelta(hours=1)).timestamp()
                os.utime(path, (fell, fell))
            self.assertEqual(["working", "working"], self.waits(1.4, own, handed))
            self.assertEqual(["idle", "working"], self.waits(1.6, own, handed))
            [own_work, handed_work] = self.work(3.1, own, handed)
        self.assertEqual(
            ["idle", "idle", "2030-01-01T13:00:00Z", "2030-01-01T13:00:00Z"],
            [
                own_work["waits"],
                handed_work["waits"],
                own_work["last_work_at"],
                handed_work["last_work_at"],
            ],
        )

    def test_a_resumed_session_finds_what_went_not_back_and_hears_of_what_did(self) -> None:
        kept, given_back = self.item(), self.item()
        self.take(0, kept, given_back)
        self.committed(1, kept, MISSING)
        self.ends(1)
        self.conn.commit()
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as state:
            notify.collect(self.conn, state, self.session, None)
            self.assertEqual(1, self.sweep(25.1))
            self.hook(self.session, "session-start", stamp(26), source="resume")
            self.conn.commit()
            news = {
                reference: [(entry["kind"], entry["text"]) for entry in entries]
                for reference, _title, entries in notify.collect(
                    self.conn, state, self.session, None
                )
            }
        self.assertEqual(
            [holder(self.session), ""], [self.claim_of(each) for each in (kept, given_back)]
        )
        self.assertIn(("released", f"claim-idle: {holder(self.session)}"), news[given_back])
        self.assertNotIn(kept, news)
        self.take(26, given_back)
        self.assertEqual(holder(self.session), self.claim_of(given_back), "back in one call")

    def test_a_task_with_no_commits_is_idle_and_goes_back_after_a_day(self) -> None:
        task = self.item()
        self.take(0, task)
        self.note(1, task)
        self.ends(1)
        self.assertEqual(["idle"], self.waits(2, task))
        self.assertEqual(0, self.sweep(24.9))
        self.assertEqual(1, self.sweep(25.1))
        self.assertEqual(0, self.sweep(25.1), "a second pass changes nothing")
        item = service.get_work_item(self.conn, task, work=True)
        self.assertEqual(("", "ready"), (item["claim_ref"], item["state"]["key"]))
        self.assertEqual(
            {
                "holder": holder(self.session),
                "reason": "claim-idle",
                "at": "2030-01-02T13:06:00.000Z",
            },
            item["lapsed_claim"],
        )
        self.assertEqual(
            [
                ("released", f"claim-idle: {holder(self.session)}"),
                ("transitioned", "ready: claim-idle"),
            ],
            [
                (event["action"], event["detail"])
                for event in item["events"]
                if event["author"] == "valkama"
            ],
        )

    def test_a_commit_that_changes_nothing_counts_for_nothing(self) -> None:
        for others, reason in (([], "idle"), ([LANDED], "merged")):
            with self.subTest(reason):
                self.session = self.opened()
                task = self.item()
                self.take(0, task)
                for landing in (*others, NO_CHANGE):
                    self.committed(1, task, landing)
                self.ends(1)
                self.assertEqual([reason], self.waits(2, task))
                self.assertEqual(1, self.sweep(25.1))


class ReasonTests(TaskWorkCase):
    def test_the_first_reason_that_holds_is_named(self) -> None:
        task, blocker = self.item(), self.item()
        self.ends(-MINUTE / 2)
        self.take(0, task)
        said = [self.waits(1, task)]
        self.note(1, task)
        said.append(self.waits(2, task))
        commit = self.committed(1, task, MISSING)
        self.said(1, commit, LANDED)
        said.append(self.waits(2, task))
        self.committed(1, task, MISSING)
        said.append(self.waits(2, task))
        self.watch(1, task, self.session)
        said.append(self.waits(2, task))
        service.link_work_items(self.conn, blocker, task, "blocks")
        said.append(self.waits(2, task))
        requests.create(self.conn, task, kind="question", prompt="Which?", fields=[FIELD])
        said.append(self.waits(2, task))
        self.launch(2, "a1", f"Build {task}")
        said.append(self.waits(2, task))
        self.assertEqual(
            [
                "not_started",
                "idle",
                "merged",
                "unmerged",
                "watch",
                "blocked",
                "question",
                "working",
            ],
            [reason for (reason,) in said],
        )

    def test_a_commit_git_said_nothing_of_is_no_reason_and_keeps_the_task(self) -> None:
        # What an earlier build kept of a commit it could not compare says nothing either.
        cases: dict[str, tuple[dict | None, list[dict]]] = {
            "alone": (None, []),
            "beside one that is merged": (None, [LANDED]),
            "kept by an earlier build": ({"state": "none"}, []),
            "kept beside one that is merged": ({"state": "none"}, [LANDED]),
        }
        for name, (unknown, others) in cases.items():
            with self.subTest(name):
                self.session = self.opened()
                task = self.item()
                self.take(0, task)
                self.committed(1, task, unknown)
                for landing in others:
                    self.committed(1, task, landing)
                self.ends(1)
                self.assertEqual(["idle"], self.waits(2, task))
                self.assertEqual(0, self.sweep(30))

    def test_a_hold_no_session_proved_is_not_judged_and_stays(self) -> None:
        by_name, by_person, launched = (self.item() for _ in range(3))
        with self.at(0):
            service.claim_work_item(self.conn, by_name, author="someone")
            with calls.bind(calls.browser(), "claim"):
                service.claim_work_item(self.conn, by_person)
            with calls.bind(calls.launch(self.session, "claude", own_session=True), "launch"):
                service.claim_work_item(self.conn, launched)
        not_judged = {"working": True, "last_work_at": None, "taken_at": None, "waits": None}
        self.assertEqual([not_judged] * 3, self.work(30, by_name, by_person, launched))
        self.assertEqual(0, self.sweep(30))

    def test_the_end_of_a_turn_counts_where_the_session_did_the_work_itself(self) -> None:
        older, own = self.item(), self.item()
        self.take(0, older, own)
        self.ends(3)
        self.assertEqual(["not_started", "working"], self.waits(3.4, older, own))
        # It only took the last one, and launched subagents: it hands the work out.
        self.session = self.opened()
        first, last = self.item(), self.item()
        self.take(0, first, last)
        self.launch(MINUTE, "a1", f"Build {first}")
        self.ends(3)
        self.hook(self.session, "subagent-stop", stamp(3.1), agent="a1")
        self.assertEqual(["working", "not_started"], self.waits(3.4, first, last))

    def test_a_step_follows_the_rule_of_a_claim(self) -> None:
        task = self.item(["one"])
        with self.at(0):
            self.hold_step(task, self.session)
        self.ends(0)
        self.launch(0, "a1")
        self.hook(self.session, "subagent-stop", stamp(0.1), agent="a1")
        self.assertEqual(["idle"], self.waits(2, task), "its session's one hold")
        self.assertEqual(0, self.sweep(23))
        self.assertEqual(1, self.sweep(25))
        item = service.get_work_item(self.conn, task)
        self.assertEqual(("", "ready"), (item["checklist"][0]["claimed_by"], item["state"]["key"]))

    def test_a_subagent_on_no_known_task_is_counted_in_its_sessions_space(self) -> None:
        tasks = [self.item(), self.item()]
        self.take(0, *tasks)
        self.launch(0, "a1")
        self.launch(0, "a2", f"Build {tasks[0]}")
        self.ends(MINUTE)
        with tempfile.TemporaryDirectory() as root:
            self.conn.execute("UPDATE sessions SET cwd = ? WHERE id = ?", (root, self.session))
            scope = str(read_store_metadata(self.conn)["data_scope_id"])
            entry = project_entry(
                "here",
                root,
                bindings=[
                    {
                        "resource_ref": planning_space_entity(
                            {"data_scope_id": scope, "space_key": SPACE}
                        )
                    }
                ],
            )
            listing = {"status": "ok", "projects": [entry]}
            with mock.patch.object(project_registry, "read_registry", return_value=listing):
                service.create_planning_space(self.conn, name="Other", key="OTH")
                with self.at(0.1):
                    counts = [
                        views.planning_payload(self.conn, space=key, work=True)["unplaced_agents"]
                        for key in (SPACE, "OTH")
                    ]
                    listed = self.call("list_work_items", self.session)["unplaced_agents"]
        self.assertEqual(([1, 0], 1), (counts, listed))


class RequeueTests(TaskWorkCase):
    def test_what_waits_for_something_stays_and_gets_a_day_when_the_wait_ends(self) -> None:
        def question(task: str) -> Callable[[], object]:
            with self.at(1):
                requests.create(self.conn, task, kind="question", prompt="Which?", fields=[FIELD])

            def answer() -> None:
                with calls.bind(calls.browser(), "answer"):
                    [asked] = requests.list_requests(self.conn, reference=task)
                    requests.resolve(
                        self.conn,
                        asked["request_id"],
                        status="answered",
                        expected_revision=asked["revision"],
                        answers={"answer": "this"},
                    )

            return answer

        def blocker(task: str) -> Callable[[], object]:
            other = self.item()
            with self.at(1):
                service.link_work_items(self.conn, other, task, "blocks")
            return lambda: service.transition_work_item(
                self.conn, other, "cancelled", force=True, reason="not needed"
            )

        def unmerged(task: str) -> Callable[[], object]:
            commit = self.committed(1, task, MISSING)
            return lambda: self.said(40, commit, LANDED)

        def watched(task: str) -> Callable[[], object]:
            self.watch(1, task, self.session)
            return lambda: self.call(
                "apply_work_item_changes", str(uuid.uuid4()), id=task, signal="built"
            )

        for build in (question, blocker, unmerged, watched):
            with self.subTest(build.__name__):
                self.session = self.opened()
                task = self.item()
                self.take(0, task)
                self.ends(1)
                end = build(task)
                self.assertEqual(0, self.sweep(39))
                with self.at(40):
                    end()
                self.assertEqual(0, self.sweep(41), "its holder has a day from here")
                self.assertEqual(holder(self.session), self.claim_of(task))
                self.assertEqual(1, self.sweep(64.5))
                self.assertEqual("", self.claim_of(task))

    def test_a_watch_keeps_the_task_only_for_the_session_that_waits(self) -> None:
        """The holder of a step waits as the holder of the task does. Another session's watch
        is that session's wait, and one for a state of the task itself waits for its work."""

        stepped, watched, own_state = self.item(["one"]), self.item(), self.item()
        with self.at(0):
            self.hold_step(stepped, self.session)
        self.take(0, watched, own_state)
        self.watch(1, stepped, self.session)
        self.watch(1, watched, self.opened())
        self.watch(1, own_state, self.session, on="state", item=own_state, state="review")
        self.ends(1)
        tasks = (stepped, watched, own_state)
        self.assertEqual(["watch", "not_started", "idle"], self.waits(20, *tasks))
        self.assertEqual(2, self.sweep(30))
        self.assertEqual(
            ["dev", "ready", "ready"],
            [service.get_work_item(self.conn, one)["state"]["key"] for one in tasks],
        )

    def test_a_watch_that_ran_out_leaves_its_holder_a_day(self) -> None:
        task = self.item()
        self.take(0, task)
        self.watch(1, task, self.session, expires_days=1)
        self.ends(1)
        with self.at(25.5):
            service.sweep_watches(self.conn, limit=10)
        self.assertEqual(0, self.sweep(49))
        self.assertEqual(1, self.sweep(50))

    def test_a_watch_does_not_keep_the_hold_of_a_session_that_went(self) -> None:
        """The lease is stronger: the task goes back, and the queue holds it for the watch."""

        task = self.item()
        self.take(0, task)
        self.watch(1, task, self.session, expires_days=30)
        self.ends(1)
        self.assertEqual(0, self.sweep(71))
        self.assertEqual(1, self.sweep(74), "silent for three days")
        [record] = [
            one
            for one in views.planning_payload(self.conn, space=SPACE)["work_items"]
            if one["reference"] == task
        ]
        self.assertEqual(("", "ready"), (record["claim_ref"], record["state"]["key"]))
        self.assertEqual((False, ["watch"]), (record["workable"], record["withheld"]))

    def test_the_day_is_counted_in_hours_the_machine_ran(self) -> None:
        cases: dict[str, tuple[tuple[tuple[float, float], ...], float, int]] = {
            "off for a weekend": (((-48, 2), (65, 66)), 66, 0),
            "off for a night, a minute short of a day": (((0, 12), (22, 40)), 34.9, 0),
            "off for a night, a day in all": (((0, 12), (22, 40)), 35.1, 1),
            "seen for less than a day": (((60, 70),), 70, 0),
            "never seen": ((), 70, 0),
        }
        for name, (spans, hour, returned) in cases.items():
            with self.subTest(name):
                self.session = self.opened()
                task = self.item()
                self.take(0, task)
                self.ends(1)
                self.ran(*spans)
                self.assertEqual(returned, self.sweep(hour))
                with self.at(hour), calls.bind(confirmed(self.session), "claim"):
                    service.claim_work_item(self.conn, task, release=True, force=True)

    def test_a_store_with_no_record_of_its_own_running_returns_nothing(self) -> None:
        self.take(0, self.item())
        self.ends(0)
        path = os.environ["VALKAMA_DB"]
        kept = f"{path}.kept"
        self.assertTrue(liveness.copy_for(path, kept))
        os.replace(liveness.path_for(kept), liveness.path_for(path))
        self.assertEqual(0, self.sweep(30), "the record came with a copy of another store")
        with open(liveness.path_for(path), "wb") as handle:
            handle.write(b"no database at all, " * 100)
        self.assertEqual(0, self.sweep(30), "a record that cannot be read")
        os.remove(liveness.path_for(path))
        self.assertEqual(0, self.sweep(30), "no record")
        self.ran((0, 40))
        self.assertEqual(1, self.sweep(30))

    def test_a_question_that_lapsed_gives_a_day_from_its_deadline(self) -> None:
        task = self.item()
        self.take(0, task)
        self.ends(1)
        requests.create(
            self.conn,
            task,
            kind="question",
            prompt="Which?",
            fields=[FIELD],
            expires_at=stamp(48)[:19] + "Z",
        )
        self.hook(self.session, "user-prompt-submit", stamp(47))
        self.hook(self.session, "stop", stamp(47))
        self.take(0, task)
        self.assertEqual(["question"], self.waits(47.9, task))
        self.assertEqual(0, self.sweep(48 + MINUTE))
        self.assertEqual(0, self.sweep(71.9))
        self.assertEqual(1, self.sweep(72.1))

    def test_a_step_that_came_with_a_merge_has_a_day_from_the_merge(self) -> None:
        survivor, folded = self.item(), self.item(["one"])
        self.take(0, survivor)
        self.ends(0)
        with self.at(29):
            self.hold_step(folded, self.opened())
        with self.at(30), calls.bind(confirmed(self.opened()), "merge_work_items"):
            service.merge_work_items(self.conn, survivor, [folded], force=True)
        self.assertEqual(0, self.sweep(31))
        self.assertEqual(0, self.sweep(53.9))
        self.assertEqual(1, self.sweep(54.1))

    def test_a_hold_whose_beginning_nothing_says_has_not_run_out(self) -> None:
        task = self.item(["one"])
        self.take(0, task)
        self.ends(0)
        steps = service.get_work_item(self.conn, task)["checklist"]
        steps[0]["claimed_by"] = holder(self.opened())
        self.conn.execute(
            "UPDATE work_items SET checklist = ? WHERE work_item_id = ?",
            (json.dumps(steps), self.identity(task)),
        )
        self.assertEqual(0, self.sweep(30))

    def test_a_commit_first_seen_merged_gives_a_day_to_close_the_task(self) -> None:
        task = self.item()
        self.take(0, task)
        commit = self.committed(1, task, None)
        self.ends(1)
        # As an earlier build kept it: merged, with no word of when that was seen.
        landings.landed_known.keep(
            landings.landed_known.path_for(os.environ["VALKAMA_DB"]),
            landings._PLACE,
            [("landing", landings.key(commit), b'{"state": "landed", "at": null}')],
        )
        self.assertEqual(["merged"], self.waits(30, task))
        self.assertEqual(0, self.sweep(30), "nobody knows since when it could be closed")
        self.said(30, commit, LANDED)
        self.assertEqual(
            {"state": "landed", "at": None, "seen": "2030-01-02T18:00:00Z"},
            landings.known(self.conn)[landings.key(commit)],
        )
        self.said(40, commit, LANDED)
        self.assertEqual(0, self.sweep(53.9))
        self.assertEqual(1, self.sweep(54.1))

    def test_a_subagent_on_no_known_task_keeps_every_task_of_its_session(self) -> None:
        tasks = [self.item(), self.item()]
        self.take(0, *tasks)
        self.ends(0)
        self.launch(24, "a1")
        self.assertEqual(0, self.sweep(25))
        self.hook(self.session, "subagent-stop", stamp(25), agent="a1")
        self.assertEqual(2, self.sweep(25.1))

    def test_a_silent_session_keeps_what_waits_for_three_days(self) -> None:
        left, waiting = self.item(), self.item()
        self.take(0, left, waiting)
        self.committed(0, waiting, MISSING)
        self.ends(0)
        self.assertEqual(1, self.sweep(25))
        self.assertEqual(
            ["", holder(self.session)], [self.claim_of(one) for one in (left, waiting)]
        )
        self.assertEqual(0, self.sweep(71))
        self.assertEqual(1, self.sweep(73))

    def test_nothing_is_written_while_a_task_only_pauses(self) -> None:
        task = self.item()
        self.take(0, task)
        self.note(1, task)
        self.ends(1)
        before = service.get_work_item(self.conn, task)
        for hour in (1.2, 2, 20):
            self.work(hour, task)
            self.sweep(hour)
        after = service.get_work_item(self.conn, task)
        self.assertEqual(
            (before["revision"], before["events"]), (after["revision"], after["events"])
        )


class NextHolderTests(TaskWorkCase):
    """What the next holder is told, and whose the ticks are."""

    def given_back(self, landing: dict | None = None) -> str:
        task = self.item(["one", "two"])
        self.take(0, task)
        with self.at(0), calls.bind(confirmed(self.session), "tick"):
            step = service.get_work_item(self.conn, task)["checklist"][0]["id"]
            service.tick_checklist_item(self.conn, task, step)
        self.ends(0)
        self.sweep(25)
        self.assertEqual("", self.claim_of(task))
        self.assertEqual([False, False], self.marks(task), "its session answers for the tick")
        if landing is not None:
            self.committed(25, task, landing)
        return task

    def marks(self, reference: str) -> list[bool]:
        item = service.get_work_item(self.conn, reference)
        return [step["by_previous_holder"] for step in item["checklist"]]

    def test_the_same_session_takes_it_back_as_it_left_it(self) -> None:
        task = self.given_back(MISSING)
        with self.at(26), calls.bind(confirmed(self.session), "claim_work_item"):
            answer = service.claim_work_item(self.conn, task)
        self.assertNotIn("previous_claim", answer)
        self.assertEqual([False, False], self.marks(task))

    def test_an_estimate_required_of_the_next_claim_costs_none_of_it(self) -> None:
        with calls.bind(calls.browser(), "participation"):
            participation.write_value(self.conn, None, "estimate_required", "on")
        for name, session in {"the same session": None, "another": str(uuid.uuid4())}.items():
            with self.subTest(name):
                self.session = self.opened()
                with mock.patch.object(service, "_estimate_asked"):
                    task = self.given_back(MISSING)
                taker, before = session or self.session, service.get_work_item(self.conn, task)
                with self.at(26):
                    with self.assertRaisesRegex(model.WorkflowGuardError, r"\[estimate\]"):
                        self.call("claim_work_item", taker, id=task)
                    self.assertEqual(before, service.get_work_item(self.conn, task))
                    answer = self.call("claim_work_item", taker, id=task, estimate_minutes=20)
                self.assertEqual(20, answer["estimate"]["minutes"])
                self.assertEqual(session is not None, "previous_claim" in answer)
                self.assertEqual([session is not None, False], self.marks(task))

    def test_a_holder_that_claims_again_is_not_told_of_its_own_commits(self) -> None:
        task, by_step = self.item(), self.item(["one"])
        self.take(0, task)
        with self.at(0):
            self.hold_step(by_step, self.session)
        for reference in (task, by_step):
            self.committed(0, reference, MISSING)
        with self.at(0.1), calls.bind(confirmed(self.session), "claim_work_item"):
            step = service.get_work_item(self.conn, by_step)["checklist"][0]["id"]
            answers = [
                service.claim_work_item(self.conn, task),
                service.claim_checklist_item(self.conn, by_step, step),
            ]
        for answer in answers:
            self.assertNotIn("previous_claim", answer)

    def test_another_session_is_told_whose_it_was_and_confirms_the_ticks(self) -> None:
        ways: dict[str, Callable[[str, str], dict]] = {
            # First, while no case before it left another task in the queue.
            "from the queue": lambda other, _task: self.call(
                "claim_ready_work_item", other, space=SPACE
            )["work_item"],
            "by number": lambda other, task: self.call("claim_work_item", other, id=task),
            "in a batch": lambda other, task: self.call(
                "apply_work_item_changes", other, id=task, claim=True
            ),
            "by a step": lambda other, task: self.call(
                "claim_work_item_checklist_item",
                other,
                id=task,
                item_id=service.get_work_item(self.conn, task)["checklist"][1]["id"],
            ),
        }
        for name, claim in ways.items():
            with self.subTest(name):
                self.session = self.opened()
                task = self.given_back(MISSING)
                with self.at(26):
                    answer = claim(str(uuid.uuid4()), task)
                self.assertEqual(task, answer["reference"])
                previous = answer["previous_claim"]
                self.assertEqual(
                    (holder(self.session), "claim-idle", True, 1, ["feat-x"]),
                    (
                        previous["holder"],
                        previous["reason"],
                        previous["live"],
                        previous["commits_total"],
                        previous["commits"][0]["branches"],
                    ),
                )
                self.assertEqual([True, False], self.marks(task))

    def test_a_release_and_a_takeover_name_unmerged_commits_and_mark_nothing(self) -> None:
        for name, reason in {"released": "released", "forced": "taken_over"}.items():
            for landing in (MISSING, LANDED):
                with self.subTest(name, landing=landing["state"]):
                    self.session = self.opened()
                    task = self.item()
                    self.take(0, task)
                    self.committed(0, task, landing)
                    if name == "released":
                        with self.at(0.1), calls.bind(confirmed(self.session), "claim"):
                            service.claim_work_item(self.conn, task, release=True)
                    with self.at(0.2):
                        answer = self.call(
                            "claim_work_item",
                            str(uuid.uuid4()),
                            id=task,
                            force=name == "forced",
                        )
                    if landing is LANDED:
                        self.assertNotIn("previous_claim", answer)
                    else:
                        previous = answer["previous_claim"]
                        self.assertEqual(
                            (holder(self.session), reason, 1),
                            (previous["holder"], previous["reason"], previous["commits_total"]),
                        )


class ReadTests(TaskWorkCase):
    def test_a_page_that_does_not_ask_gets_no_field_and_no_reason_it_does_not_know(self) -> None:
        left, held = self.item(), self.item()
        self.take(0, left)
        self.ends(0)
        self.sweep(25)
        self.take(25, held)
        plain = views.planning_payload(self.conn, space=SPACE)
        self.assertNotIn("unplaced_agents", plain)
        items = {item["reference"]: item for item in plain["work_items"]}
        self.assertNotIn("work", items[held])
        self.assertEqual("lease-expired", items[left]["lapsed_claim"]["reason"])
        full = service.get_work_item(self.conn, held)
        self.assertNotIn("work", full)
        asked = views.planning_payload(self.conn, space=SPACE, work=True)
        reasons = [item["lapsed_claim"] for item in asked["work_items"] if item["lapsed_claim"]]
        self.assertEqual(["claim-idle"], [lapsed["reason"] for lapsed in reasons])

    def test_every_read_that_names_a_task_says_of_it_what_its_card_says(self) -> None:
        """A chain's member and edge, a link's other end, what a search found and what a goal's
        cancel would close: one task read «at work» in the plan and «waits» on its card."""

        root, idle, busy = self.item(), self.item(), self.item()
        goal = service.create_work_item(self.conn, space=SPACE, title="Goal", kind="goal")
        for task in (idle, busy):
            service.update_work_item(self.conn, task, parent=goal["reference"])
        self.take(0, idle)
        self.take(3, busy)
        self.note(3, busy)
        for other in (idle, busy):
            service.link_work_items(self.conn, other, root, "discovered-from")
        service.link_work_items(self.conn, idle, root, "blocks")
        title = service.get_work_item(self.conn, idle)["title"]
        with self.at(3):
            said = {
                reference: service.get_work_item(self.conn, reference, work=True)["work"]
                for reference in (idle, busy)
            }
            self.assertEqual([False, True], [work["working"] for work in said.values()])
            asked = chain.chain(self.conn, root, work=True)
            self.assertEqual(
                said, {member["reference"]: member["work"] for member in asked["members"]}
            )
            self.assertEqual(
                [said[edge["reference"]] for edge in asked["edges"]],
                [edge["work"] for edge in asked["edges"]],
            )
            links = service.get_work_item(self.conn, root, work=True)["links"]
            self.assertEqual(3, len(links))
            for link in links:
                self.assertEqual(said[link["reference"]], link["work"])
            found = service.search_work_items_page(self.conn, title, work=True)["work_items"]
            self.assertEqual(said[idle], {row["reference"]: row for row in found}[idle]["work"])
            closing = read_model.cancel_preview(self.conn, goal["reference"])["cancels"]
            self.assertEqual(said, {row["reference"]: row["work"] for row in closing})
        plain = chain.chain(self.conn, root)
        self.assertFalse(any("work" in one for one in [*plain["members"], *plain["edges"]]))
        self.assertNotIn("work", service.get_work_item(self.conn, root)["links"][0])

    def test_the_stream_sends_a_frame_when_a_task_begins_to_wait(self) -> None:
        task = self.item()
        self.take(0, task)
        self.note(0, task)
        self.ends(0)
        stream = PlanningStream()

        def frame(hour: float) -> dict | None:
            with self.at(hour):
                return stream.refresh(self.conn, space=SPACE, work=True)

        with mock.patch.object(project_registry, "read_registry", return_value=NO_REGISTRY):
            self.assertIsNotNone(frame(0.1))
            self.assertIsNone(frame(0.4))
            changed = frame(0.6)
            self.assertIsNone(frame(0.7))
        assert changed is not None
        self.assertEqual("idle", changed["work_items"][0]["work"]["waits"])

    def test_the_answers_of_git_are_read_again_only_when_the_file_changed(self) -> None:
        commit = self.committed(0, self.item(), MISSING)
        self.assertEqual("missing", landings.known(self.conn)[landings.key(commit)]["state"])
        with mock.patch.object(landings.landed_known, "read") as read:
            landings.known(self.conn)
            self.said(1, commit, MISSING)
            read.assert_not_called()
        self.said(2, commit, LANDED)
        self.assertEqual(
            {"state": "landed", "at": "2030-01-01T14:00:00Z", "seen": "2030-01-01T14:00:00Z"},
            landings.known(self.conn)[landings.key(commit)],
        )
