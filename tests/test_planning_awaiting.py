"""What waits for the owner, as the three places that show the number read it.

The questions section's read, the top of Volumes and a space's card in the portfolio each
answer for one scope, and must say one number. The expected numbers are counted by hand
from the case below, never by one of the reads under test. The sessions reach the store
through the client hooks a client sends and, for Codex, through the reader of its rollout.
"""

from __future__ import annotations

import io
import json
import os
import sqlite3
import uuid
from datetime import timedelta
from pathlib import Path
from unittest import mock

from server import transcript_roots
from server.hooks import entry, ingest, normalize
from server.planning import (
    awaiting,
    exact_api,
    interactions,
    leases,
    live_frame,
    requests,
    service,
    task_filter,
    volumes,
)
from server.planning.routing import PlanningRouting
from server.planning.volume_period import period
from server.projects import project_registry
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
from tests.registry_fixtures import project_entry, registry_bytes
from tests.test_planning_held import FIELD
from tests.test_planning_live_work import NOW, SPACE, LiveWorkCase, ago, second
from tests.usage_fixtures import START, Case, CodexRun, stamp

OTHER = "NEXT"


class AwaitingCase(LiveWorkCase):
    def setUp(self) -> None:
        super().setUp()
        service.create_planning_space(self.conn, name="Next", key=OTHER)
        self.scope_id = str(read_store_metadata(self.conn)["data_scope_id"])
        self.root = Path(os.environ["VALKAMA_DB"]).parent
        entries = []
        for project, key in (("live", SPACE), ("next", OTHER)):
            made = project_entry(project, self.root / project)
            made["planning_binding"] = {
                **planning_space_entity({"data_scope_id": self.scope_id, "space_key": key}),
                "default": True,
            }
            entries.append(made)
        registry = mock.patch.object(
            project_registry, "_read_registry_bytes", return_value=registry_bytes(entries)
        )
        registry.start()
        self.addCleanup(registry.stop)

    def ask(self, reference: str, purpose: str | None = None) -> str:
        made = requests.create(
            self.conn, reference, kind="question", prompt="Which way?", fields=[FIELD]
        )
        identity = str(made["request_id"])
        self.conn.execute(
            "UPDATE work_item_requests SET purpose = ? WHERE request_id = ?", (purpose, identity)
        )
        return identity

    def asks(self, minutes: float, *, folder: str = "", kind: str = "permission_prompt") -> str:
        """A session whose turn a notice stopped that long ago."""

        session = str(uuid.uuid4())
        opened = {"cwd": folder} if folder else {}
        self.hook(session, "session-start", ago(minutes=minutes + 20), **opened)
        self.hook(session, "user-prompt-submit", ago(minutes=minutes + 10))
        self.hook(session, "notification", ago(minutes=minutes), notification_type=kind)
        return session

    def routing(self) -> PlanningRouting:
        self.conn.commit()
        return PlanningRouting(self.conn, os.environ["VALKAMA_DB"])

    def window(self, space: str | None = None, **more: str) -> dict:
        parameters = {"scope_kind": "global", "status": "pending"}
        if space is not None:
            parameters |= {"scope_kind": "space", "data_scope_id": self.scope_id}
            parameters |= {"space_key": space, "other_spaces": "true"}
        return interactions.request_list(
            self.routing(), {key: [value] for key, value in (parameters | more).items()}
        )

    def volumes(self, space: str | None = None, kinds: tuple[str, ...] = ()) -> dict:
        self.conn.commit()
        named = {} if space is None else {"data_scope_id": self.scope_id, "space_key": space}
        scope = volumes.scope(self.conn, "global" if space is None else "space", **named)
        named_tasks = task_filter.named(kinds, ())
        with volumes.sources(self.conn, scope) as sources:
            answer = volumes.read(
                self.conn,
                volumes.Request(
                    scope,
                    period("2030-01-01", "2030-01-08", 0),
                    named_tasks,
                    sources.stores,
                    sources.coverage,
                ),
            )
        return dict(answer["counts"]["waiting_owner"])

    def cards(self) -> dict[str, dict]:
        answer = exact_api.planning_payload(
            self.routing(), {"scope_kind": ["global"], "directory_only": ["true"]}
        )
        return {
            space["space_ref"]["space_key"]: space["numbers"]
            for space in answer["state"]["payload"]["spaces"]
        }


class NumberTests(AwaitingCase):
    def setUp(self) -> None:
        super().setUp()
        held, asked = self.item(), self.item()
        other = service.create_work_item(self.conn, space=OTHER, title="Beside")["reference"]
        self.ask(asked)
        self.ask(str(other), "review")
        self.on_item = self.asks(6)
        self.claim(held, self.on_item)
        self.on_folder = self.asks(3, folder=str(self.root / "next" / "part"))
        self.nowhere = self.asks(9, kind="elicitation_dialog")
        self.held = held
        # Not waiting: a turn that is over, and one whose subagents work after it ended.
        done = str(uuid.uuid4())
        self.hook(done, "session-start", ago(minutes=30))
        self.hook(done, "user-prompt-submit", ago(minutes=20))
        self.hook(done, "stop", ago(minutes=10))

    def test_every_place_says_one_number_of_one_scope(self) -> None:
        # Everywhere: a question, a review and three sessions. In LIVE: its question and the
        # session on its card. In NEXT: its review and the session in its project's folder.
        for space, answer, accept in ((None, 4, 1), (SPACE, 2, 0), (OTHER, 1, 1)):
            with self.subTest(space=space):
                waiting = self.window(space)["waiting"]
                self.assertEqual((answer, accept), (waiting["answer"], waiting["accept"]))
                self.assertEqual(answer + accept, waiting["count"])
                self.assertEqual(answer + accept, self.volumes(space)["count"])
                if space is not None:
                    self.assertEqual(answer + accept, self.cards()[space]["waiting_owner"])

    def test_a_goal_the_owner_put_off_until_their_word_grows_none_of_them(self) -> None:
        def numbers() -> list[object]:
            read = [self.window(space) for space in (None, SPACE)]
            return [
                *((answer["waiting"], answer["total"]) for answer in read),
                *(self.volumes(space) for space in (None, SPACE)),
                self.cards()[SPACE]["waiting_owner"],
                live_frame.frame(self.conn)["turns"].keys(),
            ]

        before = numbers()
        goal = service.create_work_item(
            self.conn, space=SPACE, title="Later", kind="goal", acceptance="assignment"
        )
        requests.set_start(self.conn, str(goal["reference"]), {"when": "word"}, author="user")
        self.assertEqual(before, numbers())
        self.assertEqual(1, len(self.window(SPACE)["start_holds"]))

    def test_a_row_says_why_for_how_long_and_where_the_session_works(self) -> None:
        rows = self.window()["waiting"]["sessions"]
        self.assertEqual(
            [
                (self.nowhere, "question", second(minutes=9), None, None),
                (self.on_item, "permission", second(minutes=6), self.held, SPACE),
                (self.on_folder, "permission", second(minutes=3), None, OTHER),
            ],
            [
                (
                    row["session"],
                    row["reason"],
                    row["since"],
                    row["reference"],
                    row["space_ref"] and row["space_ref"]["space_key"],
                )
                for row in rows
            ],
        )
        self.assertEqual("part", rows[2]["folder"], "the folder's last part, never a path")

    def test_the_side_panel_shows_each_of_them_waiting(self) -> None:
        turns = live_frame.frame(self.conn)["turns"]
        self.assertEqual(
            {self.nowhere: "question", self.on_item: "permission", self.on_folder: "permission"},
            {key: turn["wait_reason"] for key, turn in turns.items() if "wait_reason" in turn},
        )

    def test_a_filter_of_tasks_keeps_the_sessions_on_the_tasks_it_keeps(self) -> None:
        service.update_work_item(self.conn, self.held, kind="bug")
        found = self.window(task_kind="bug")["waiting"]
        self.assertEqual([self.on_item], [row["session"] for row in found["sessions"]])
        self.assertEqual((1, 0), (found["answer"], found["accept"]))
        self.assertEqual({"count": 1, "sessions": 1, "oldest": None}, self.volumes(kinds=("bug",)))

    def test_a_session_working_through_its_subagents_still_waits(self) -> None:
        self.hook(self.on_item, "subagent-start", ago(minutes=1), agent="a1")
        self.assertIn(
            self.on_item, [row["session"] for row in self.window()["waiting"]["sessions"]]
        )

    def test_an_answer_in_the_client_takes_the_session_off(self) -> None:
        self.hook(self.on_item, "user-prompt-submit", ago(minutes=1))
        waiting = self.window()["waiting"]
        self.assertEqual(4, waiting["count"])
        self.assertEqual(4, self.volumes()["count"])
        self.assertNotIn(self.on_item, [row["session"] for row in waiting["sessions"]])

    def test_unread_sessions_leave_the_questions_and_say_so(self) -> None:
        with mock.patch.object(awaiting, "sessions", side_effect=sqlite3.Error):
            answer = self.window()
        self.assertEqual(
            {"count": 2, "answer": 1, "accept": 1, "sessions": None}, answer["waiting"]
        )
        self.assertEqual(2, len(answer["items"]))

    def test_only_the_read_of_what_waits_carries_it(self) -> None:
        self.assertIsNone(self.window(offset="1")["waiting"])
        self.assertIsNone(self.window(status="answered")["waiting"])


class ClientQuestionTests(AwaitingCase):
    def client(self, session: str, event: str, minutes: float, **fields: object) -> None:
        """The hook as Claude Code runs it, on its recorded input."""

        moment = NOW - timedelta(minutes=minutes)
        payload = {"session_id": session, "transcript_path": str(self.transcript), **fields}
        self.conn.commit()
        with mock.patch("time.time_ns", return_value=int(moment.timestamp()) * 1_000_000_000):
            entry.main(["claude", event], io.BytesIO(json.dumps(payload).encode()), io.BytesIO())

    def test_a_question_in_claude_code_comes_and_goes_with_its_answer(self) -> None:
        self.transcript = self.root / "talk.jsonl"
        call = {"type": "tool_use", "id": "t1", "name": "AskUserQuestion", "input": {}}
        line = {"type": "assistant", "message": {"id": "m1", "content": [call]}}
        self.transcript.write_text(json.dumps(line) + "\n", encoding="utf-8")
        os.utime(self.transcript, (0, (NOW - timedelta(minutes=5)).timestamp()))
        session = str(uuid.uuid4())
        self.client(session, "session-start", 9, hook_event_name="SessionStart", source="startup")
        self.client(session, "user-prompt-submit", 8, hook_event_name="UserPromptSubmit")
        self.assertEqual(0, self.window()["waiting"]["count"])
        self.client(
            session,
            "notification",
            4,
            hook_event_name="Notification",
            notification_type="permission_prompt",
        )
        waiting = self.window()["waiting"]
        self.assertEqual(
            [(session, "question")],
            [(row["session"], row["reason"]) for row in waiting["sessions"]],
        )
        self.assertEqual((1, 1), (waiting["count"], self.volumes()["count"]))
        self.client(
            session,
            "post-tool-use",
            2,
            hook_event_name="PostToolUse",
            tool_name="AskUserQuestion",
        )
        self.assertEqual((0, 0), (self.window()["waiting"]["count"], self.volumes()["count"]))

    def setUp(self) -> None:
        super().setUp()
        roots = mock.patch.object(transcript_roots, "readable", return_value=True)
        roots.start()
        self.addCleanup(roots.stop)


class CodexQuestionTests(Case):
    def test_a_question_in_codex_comes_and_goes_with_its_answer(self) -> None:
        thread = str(uuid.uuid4())
        path = self.root / "codex" / "2030/03/04" / f"rollout-{thread}.jsonl"
        rollout = CodexRun(path, thread)
        for event, at in (("session-start", 0), ("user-prompt-submit", 1)):
            payload = {"session_id": thread, "transcript_path": str(path), "source": "startup"}
            self.codex(event, payload, at)
        rollout.started(2)
        rollout.call(5, "q", "request_user_input")
        self.read()
        self.assertEqual([(thread, "question")], self.waiting(60))
        rollout.output(90, "q")
        self.read()
        self.assertEqual([], self.waiting(100))

    def codex(self, event: str, payload: dict, at: float) -> None:
        record = normalize.lifecycle_event(
            "codex", event, payload, event_uid=str(uuid.uuid4()), occurred_at=stamp(at)
        )
        assert record is not None
        ingest.record(self.conn, record, delivery="direct")
        self.conn.commit()

    def waiting(self, at: float) -> list[tuple[str, str]]:
        with mock.patch.object(leases, "utc_now", return_value=START + timedelta(seconds=at)):
            found = awaiting.sessions(self.conn)
        return [(one.asking.session, one.asking.reason) for one in found]


class AnsweredTests(AwaitingCase):
    def test_the_answers_given_after_a_moment_whenever_their_question_was_asked(self) -> None:
        reference = self.item()
        early, late, foreign = (self.ask(reference) for _ in range(3))
        for identity, answered in (
            (early, "2030-01-01T09:00:00.000000Z"),
            (late, "2030-01-03T09:00:00.000000Z"),
        ):
            self.conn.execute(
                "UPDATE work_item_requests SET status = 'answered', resolved_at = ?,"
                " answers_json = ?, answer_version = 1, revision = 1 WHERE request_id = ?",
                (answered, json.dumps({FIELD["id"]: "x"}), identity),
            )
        found = self.window(status="answered", answered_after="2030-01-02T00:00:00Z")
        self.assertEqual([late], [one["request"]["request_id"] for one in found["items"]])
        self.assertNotIn(foreign, [one["request"]["request_id"] for one in found["items"]])

    def test_a_moment_is_refused_without_answers_to_read_after_it(self) -> None:
        for more in (
            {"answered_after": "2030-01-02T00:00:00Z"},
            {"status": "answered", "answered_after": "yesterday"},
        ):
            with self.subTest(more=more), self.assertRaises(interactions.api.PlanningHttpError):
                self.window(**more)
