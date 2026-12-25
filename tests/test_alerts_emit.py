"""What an agent's write owes the owner, and that it arrives once, after the commit.

These cases write the way a client does, through `mcp_surface.run_tool_call` with
a proved session, or as the browser binds a write, and read what reached the
executor. The executor is always replaced: nothing here shows or removes a toast,
and the presence question goes to a stand-in, not to a listener.

The window is held long where a case needs events to land inside it and ended by
`flush`, so no case sleeps through it.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from typing import ClassVar
from unittest import mock

from server import mcp_surface, store
from server.alerts import emit, messages
from server.alerts import settings as alert_settings
from server.ops import toast
from server.planning import (
    api,
    calls,
    participation,
    questions,
    read_model,
    requests,
    service,
    watch_scripts,
)
from server.planning import model as planning_model

ROOT = Path(__file__).resolve().parent.parent
#: Codex proves its session in `_meta`, the shortest door in a test.
AGENT = {"sessionId": "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e"}
FIELD = {"id": "answer", "label": "Answer", "type": "text", "required": True, "options": []}
#: What a move into review sends besides its state: the closing summary it needs, and
#: what the owner is to check, which becomes the owner's question on the item.
SUMMARY = {"done": "the order is set", "next": "nothing"}
TO_CHECK = "Read the rollout order against the plan."
LONG = 60.0
STDIO_META = {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}


class EmitHarness(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        environment = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "emit.sqlite3")}
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Quality", key="MAIN")
        self.conn.commit()
        self.ref = self.item("Rollout order")
        self.log = os.path.join(directory.name, "valkama-alerts.log")

        self.shown: list[dict] = []
        self.removed: list[tuple[str, str]] = []
        self.asked: list[tuple[str, bool]] = []
        self.checked_requests: list[str] = []
        self.visible: set[str] = set()
        for patch in (
            mock.patch.object(toast, "active", return_value=True),
            mock.patch.object(toast, "log_path", return_value=self.log),
            mock.patch.object(toast, "logo_uri", return_value=None),
            mock.patch.object(toast, "show", side_effect=self._show),
            mock.patch.object(toast, "cancel_question"),
            mock.patch.object(
                toast,
                "show_question",
                side_effect=lambda msg, waiting: waiting() and toast.show(msg),
            ),
            mock.patch.object(toast, "remove", side_effect=self._remove),
            mock.patch.object(emit, "listener_sees", side_effect=self._sees),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.use_window(LONG)
        self.addCleanup(lambda: emit.EMITTER.flush(5))

    def use_window(self, window: float) -> None:
        patch = mock.patch.object(emit, "EMITTER", emit.Emitter(window=window))
        patch.start()
        self.addCleanup(patch.stop)

    def _show(self, message: dict) -> bool:
        self.shown.append(message)
        return True

    def _remove(self, tag: str, group: str) -> bool:
        self.removed.append((tag, group))
        return True

    def _sees(self, work_item_id: str, *, question: bool, request_id: str | None = None) -> bool:
        self.asked.append((work_item_id, question))
        if request_id is not None:
            self.checked_requests.append(request_id)
        return work_item_id in self.visible

    def item(self, title: str, state: str = "dev") -> str:
        """An item asked for as work, at work by default: claimed, as work starts."""

        filed = "ready" if state == "dev" else state
        record = service.create_work_item(
            self.conn, space="MAIN", title=title, state=filed, acceptance="assignment"
        )
        if state == "dev":
            service.claim_work_item(self.conn, str(record["reference"]), author="worker")
        self.conn.commit()
        return str(record["reference"])

    def work_item_id(self, reference: str) -> str:
        return str(service.get_work_item(self.conn, reference)["work_item_id"])

    def agent(self, tool: str, **arguments: object) -> object:
        return mcp_surface.run_tool_call(self.conn, tool, arguments, meta=AGENT)

    def ask(self, reference: str | None = None, **fields: object) -> dict:
        answer = self.agent(
            "create_work_item_request",
            id=reference or self.ref,
            kind="question",
            prompt="Which order?",
            fields=[FIELD],
            **fields,
        )
        assert isinstance(answer, dict)
        return answer

    def to_review(self, reference: str | None = None, **groups: object) -> object:
        """An agent's move into review, with what that move needs, and any other groups."""

        return self.agent(
            "apply_work_item_changes",
            id=reference or self.ref,
            summary=SUMMARY,
            transition={"state": "review", "to_check": TO_CHECK},
            **groups,
        )

    def request_tags(self) -> list[str]:
        rows = self.conn.execute("SELECT request_id FROM work_item_requests ORDER BY rowid")
        return [emit.question_tag(row[0]) for row in rows]

    def settle(self) -> None:
        """Let the window end and what it held be delivered."""

        emit.EMITTER.flush(5)


class OneQuestionTests(EmitHarness):
    def test_a_question_from_an_agent_is_one_toast_for_its_item_after_the_write(self) -> None:
        self.ask(expires_at="2099-01-01T09:30:00Z")
        self.settle()

        (message,) = self.shown
        self.assertEqual(self.request_tags(), [message["tag"]])
        self.assertEqual(messages.GROUP, message["group"])
        self.assertEqual("2099-01-01T09:30:00Z", message["expires_at"])
        identity = message["tag"].removeprefix("owner:")
        self.assertIn(
            f'"valkama://open/{self.ref}?reveal=question&amp;request_id={identity}"',
            message["xml"],
        )
        self.assertIn("Rollout order", message["xml"])
        reader = store.connect()
        self.addCleanup(reader.close)
        self.assertEqual(
            1,
            reader.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[0],
            "the question was committed by the time the toast left",
        )

    def test_the_answer_to_the_tool_does_not_wait_for_the_window(self) -> None:
        started = time.monotonic()
        self.ask()
        self.assertLess(time.monotonic() - started, LONG / 2)
        self.assertEqual([], self.shown, "the toast is still in its window")
        self.settle()
        self.assertEqual(1, len(self.shown))

    def test_a_window_ends_by_itself(self) -> None:
        self.use_window(0.01)
        self.ask()
        deadline = time.monotonic() + 5
        while not self.shown and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertEqual(1, len(self.shown))

    def test_a_refused_call_raises_no_alert(self) -> None:
        with self.assertRaises(planning_model.PlanningError):
            self.agent(
                "create_work_item_request",
                id=self.ref,
                kind="question",
                prompt="Which order?",
                fields=[FIELD],
                expires_at="2001-01-01T00:00:00Z",
            )
        self.conn.rollback()
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_failed_commit_hands_nothing_over(self) -> None:
        conn = mock.MagicMock(wraps=self.conn)
        conn.commit.side_effect = RuntimeError("disk full")
        with (
            mock.patch.object(emit, "due_after_write", return_value=[emit.TakeBack(self.ref)]),
            mock.patch.dict(mcp_surface._OPS, {"list_platform_modules": lambda *_: {}}),
            self.assertRaises(RuntimeError),
        ):
            mcp_surface.run_tool_call(conn, "list_platform_modules", {}, meta=AGENT)
        self.settle()
        self.assertEqual([], self.removed)


class BatchQuestionTests(EmitHarness):
    """A question asked in apply_work_item_changes owes the owner what the single tool's does."""

    QUESTION: ClassVar[dict] = {"kind": "question", "prompt": "Which order?", "fields": [FIELD]}

    def test_a_question_in_a_batch_is_the_toast_the_single_tool_raises(self) -> None:
        twin = self.item("Rollout order")
        self.ask(twin, expires_at="2099-01-01T09:30:00Z")
        self.settle()
        self.agent(
            "apply_work_item_changes",
            id=self.ref,
            comments=[{"body": "Asking"}],
            questions=[{**self.QUESTION, "expires_at": "2099-01-01T09:30:00Z"}],
        )
        self.settle()

        alone, batched = self.shown
        self.assertEqual(self.request_tags(), [alone["tag"], batched["tag"]])
        self.assertEqual(alone["expires_at"], batched["expires_at"])
        alone_id = alone["tag"].removeprefix("owner:")
        batch_id = batched["tag"].removeprefix("owner:")
        self.assertNotEqual(alone_id, batch_id)
        self.assertIn(f"&amp;request_id={alone_id}", alone["xml"])
        self.assertIn(f"&amp;request_id={batch_id}", batched["xml"])
        self.assertEqual(
            alone["xml"].replace(twin, self.ref).replace(alone_id, batch_id), batched["xml"]
        )
        self.assertEqual([(self.work_item_id(self.ref), True)], self.asked[1:])

    def test_each_question_in_one_batch_has_its_own_toast(self) -> None:
        self.agent("apply_work_item_changes", id=self.ref, questions=[self.QUESTION] * 2)
        self.settle()
        self.assertEqual(self.request_tags(), [emit.question_tag(r) for r in self.checked_requests])
        self.assertEqual(self.request_tags(), [message["tag"] for message in self.shown])
        self.assertEqual(2, len(self.shown))

    def test_a_refused_batch_asks_nothing(self) -> None:
        with self.assertRaises(api.PlanningHttpError):
            self.agent(
                "apply_work_item_changes",
                id=self.ref,
                questions=[self.QUESTION],
                comments=[{"body": "Under", "reply_to": 10_000}],
            )
        self.conn.rollback()
        self.settle()
        self.assertEqual([], self.shown)
        self.assertEqual([], questions.open_rows(self.conn))


class ListTests(EmitHarness):
    """A list under a comment waits for nobody, so it neither raises a toast nor takes one back."""

    LIST: ClassVar[dict] = {"label": "Take on", "options": [{"id": "a", "label": "A"}]}

    def listed(self) -> str:
        answer = self.agent(
            "apply_work_item_changes", id=self.ref, comment={"body": "Findings", "list": self.LIST}
        )
        assert isinstance(answer, dict)
        return str(answer["applied"]["comment"]["list_request_id"])

    def test_a_list_raises_no_toast_and_a_question_beside_it_counts_alone(self) -> None:
        self.listed()
        self.settle()
        self.assertEqual([], self.shown)
        self.agent(
            "apply_work_item_changes",
            id=self.ref,
            comments=[{"body": "More findings", "list": self.LIST}],
            questions=[{"kind": "question", "prompt": "Which order?", "fields": [FIELD]}],
        )
        self.settle()
        (message,) = self.shown
        # One open question carries no count; two would read ": 2<".
        self.assertNotRegex(message["xml"], r": \d+<", "the lists are no open questions")

    def test_a_request_asked_of_a_session_raises_no_toast_and_takes_none_back(self) -> None:
        other = "019a3c2e-6c8e-7c11-9e0f-2f4b6d8a1c3e"
        self.conn.execute("INSERT INTO sessions(id, client) VALUES(?, 'codex')", (other,))
        self.conn.commit()
        elsewhere = self.item("Asked of a session")
        self.ask()
        self.settle()
        self.assertEqual(1, len(self.shown), "the owner's question raises its toast")
        asking = calls.Identity(
            state=calls.CONFIRMED, source=calls.CODEX_META, session_id=AGENT["sessionId"]
        )
        with calls.bind(asking, "test"):
            [asked] = requests.ask_sessions(
                self.conn, elsewhere, sessions=[other], prompt="Agree?", fields=[FIELD]
            )
            self.assertEqual([], emit.due_after_write(self.conn))
        answering = calls.Identity(state=calls.CONFIRMED, source=calls.CODEX_META, session_id=other)
        with calls.bind(answering, "test"):
            requests.resolve(
                self.conn,
                asked["request_id"],
                status="answered",
                expected_revision=asked["revision"],
                answers={"answer": "yes"},
            )
            self.assertEqual(
                [],
                emit.due_after_write(self.conn),
                "an answer the owner never saw takes nothing back",
            )

    def test_a_person_ticking_a_list_takes_no_toast_back(self) -> None:
        listed = self.listed()
        self.settle()
        path = "/api/planning/request/answer"
        with calls.bind(calls.browser(), path):
            api.handle_post(
                self.conn, path, {"id": listed, "expected_revision": 0, "answers": {"items": ["a"]}}
            )
            self.conn.commit()
            emit.after_write(self.conn)
        self.settle()
        self.assertEqual([], self.removed)
        self.agent(
            "apply_work_item_changes", id=self.ref, transition={"state": "cancelled", "force": True}
        )
        self.settle()
        self.assertIn((self.ref, messages.GROUP), self.removed, "positive control: a close does")


class DecidedTests(EmitHarness):
    """A decision answered by its recommendation in the write that asks it waits for nobody."""

    DECISION: ClassVar[list[dict]] = [
        {
            "id": "order",
            "label": "Order",
            "type": "choice",
            "required": True,
            "options": [
                {"id": "a", "label": "A first", "recommended": True},
                {"id": "b", "label": "B"},
            ],
        }
    ]

    def test_a_decision_the_agent_took_raises_no_toast_beside_an_open_question(self) -> None:
        participation.write_set(
            self.conn, read_model.space_identity(self.conn, "MAIN"), participation.MINIMAL
        )
        self.conn.commit()
        self.ask()
        self.settle()
        self.assertEqual(1, len(self.shown), "the owner's question raises its toast")
        decided = self.agent(
            "create_work_item_request",
            id=self.ref,
            kind="decision",
            prompt="Which order?",
            fields=self.DECISION,
        )
        assert isinstance(decided, dict)
        self.assertEqual("answered", decided["status"])
        self.settle()
        self.assertEqual((1, []), (len(self.shown), self.removed))
        # Positive control: a decision that waits for the owner is a toast of its own.
        participation.write_set(
            self.conn, read_model.space_identity(self.conn, "MAIN"), participation.DEFAULT
        )
        self.conn.commit()
        self.agent(
            "create_work_item_request",
            id=self.ref,
            kind="decision",
            prompt="Which order?",
            fields=self.DECISION,
        )
        self.settle()
        self.assertEqual(2, len(self.shown))


class WhoWroteTests(EmitHarness):
    def question_as(self, identity: calls.Identity) -> None:
        with calls.bind(identity, "test"):
            requests.create(self.conn, self.ref, kind="question", prompt="?", fields=[FIELD])
            self.conn.commit()
            emit.after_write(self.conn)

    def test_the_interface_writing_raises_nothing(self) -> None:
        self.question_as(calls.browser())
        self.settle()
        self.assertEqual([], self.shown)

    def test_valkama_writing_on_its_own_account_raises_nothing(self) -> None:
        self.question_as(calls.valkama())
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_write_outside_any_call_raises_nothing(self) -> None:
        self.assertIsNone(calls.current())
        requests.create(self.conn, self.ref, kind="question", prompt="?", fields=[FIELD])
        self.conn.commit()
        emit.after_write(self.conn)
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_person_refused_review_raises_nothing(self) -> None:
        # A person does not ask themselves what to check, so their move into review is
        # refused, and a refusal is news to nobody.
        path = "/api/planning/work-item/transition"
        with calls.bind(calls.browser(), path):
            with self.assertRaises(planning_model.WorkflowGuardError) as refusal:
                api.handle_post(self.conn, path, {"id": self.ref, "state": "review"})
            self.conn.rollback()
            emit.after_write(self.conn)
        self.assertIn("[review_question]", str(refusal.exception))
        self.settle()
        self.assertEqual([], self.shown)


class ApprovedScriptTests(EmitHarness):
    """An approval is told even to the owner who gave it: a browser an agent drives answers
    with the same call as the owner's own."""

    def answer(self, choice: str) -> dict:
        text = watch_scripts.Text(("C:\\tools\\python.exe", "check.py"), "C:\\work")
        with mock.patch.object(service, "_fix_script", return_value=text):
            watch = self.agent(
                "apply_work_item_changes",
                id=self.ref,
                watch={"on": "script", "argv": list(text.argv), "cwd": text.cwd},
            )
            assert isinstance(watch, dict)
            run = watch["applied"]["watch"]["run"]
            path = "/api/planning/request/answer"
            with calls.bind(calls.browser(), path):
                api.handle_post(
                    self.conn,
                    path,
                    {
                        "id": run["request_id"],
                        "answers": {"answer": choice},
                        "expected_revision": 0,
                    },
                )
                self.conn.commit()
                emit.EMITTER.flush(5)
                self.shown.clear()
                emit.after_write(self.conn)
        self.settle()
        return dict(run)

    def test_an_approval_is_told_past_the_open_page_and_the_settings(self) -> None:
        settings = alert_settings.read(self.conn)
        alert_settings.write(
            self.conn,
            {**settings, "enabled": False, "events": dict.fromkeys(settings["events"], False)},
        )
        self.visible.add(self.work_item_id(self.ref))
        run = self.answer("approve")
        (toast_shown,) = self.shown
        self.assertIn("python.exe check.py", toast_shown["xml"])
        start = run["hash"][: watch_scripts.HASH_START]
        self.assertIn(f"watch-runner revoke {start}", toast_shown["xml"])
        self.assertIn(f"valkama://open/{self.ref}", toast_shown["xml"])
        with calls.bind(calls.browser(), "test"):
            service.revoke_script(self.conn, start)
        self.assertIsNone(watch_scripts.approved(self.conn, run["hash"]))

    def test_a_refusal_raises_nothing(self) -> None:
        self.answer("refuse")
        self.assertEqual([], self.shown)


class CoalescingTests(EmitHarness):
    def test_questions_on_three_items_keep_their_own_identity(self) -> None:
        references = [self.ref, self.item("Second"), self.item("Third")]
        for reference in references:
            self.ask(reference)
        self.settle()

        self.assertEqual(self.request_tags(), [message["tag"] for message in self.shown])
        for reference, message in zip(references, self.shown, strict=True):
            self.assertIn(f"valkama://open/{reference}?reveal=question", message["xml"])

    def test_two_questions_on_one_item_have_distinct_tags(self) -> None:
        self.ask()
        self.ask()
        self.settle()

        self.assertEqual(self.request_tags(), [message["tag"] for message in self.shown])
        self.assertEqual(2, len(set(self.request_tags())))
        for message in self.shown:
            identity = message["tag"].removeprefix("owner:")
            self.assertIn(
                f'"valkama://open/{self.ref}?reveal=question&amp;request_id={identity}"',
                message["xml"],
            )

    def test_replaying_one_request_does_not_hide_a_second_or_resurrect_a_closed_one(self) -> None:
        with mock.patch.object(emit, "send") as held:
            first = self.ask()
            original = list(held.call_args.args[0])
        emit.send(original + original)
        self.settle()
        emit.send(original)
        self.ask()
        self.settle()
        self.assertEqual(self.request_tags(), [message["tag"] for message in self.shown])
        self.agent(
            "expire_work_item_request", id=first["request_id"], expected_revision=first["revision"]
        )
        self.settle()
        other_process = emit.Emitter(window=LONG)
        other_process.submit(original)
        other_process.flush(5)
        self.assertEqual(2, len(self.shown))

    def test_a_later_window_is_its_own_toast(self) -> None:
        self.ask()
        self.settle()
        self.ask()
        self.settle()
        self.assertEqual(self.request_tags(), [message["tag"] for message in self.shown])

    def test_the_open_question_outranks_a_move_into_review_on_the_same_item(self) -> None:
        alert_settings.write(self.conn, {"locale": "en"})
        self.ask()
        self.to_review()
        self.settle()

        (message,) = self.shown
        self.assertIn("your answer is needed", message["xml"])

    def test_each_toast_keeps_its_own_deadline(self) -> None:
        self.ask(expires_at="2099-01-01T00:00:00Z")
        self.ask(expires_at="2098-01-01T00:00:00Z")
        self.settle()
        self.assertEqual(
            ["2099-01-01T00:00:00Z", "2098-01-01T00:00:00Z"],
            [message["expires_at"] for message in self.shown],
        )

        other = self.item("No deadline on one")
        self.ask(other)
        self.ask(other, expires_at="2098-01-01T00:00:00Z")
        self.settle()
        self.assertIsNone(self.shown[-2]["expires_at"])
        self.assertEqual("2098-01-01T00:00:00Z", self.shown[-1]["expires_at"])


class SettingsTests(EmitHarness):
    def test_alerts_turned_off_raise_nothing(self) -> None:
        alert_settings.write(self.conn, {"enabled": False})
        self.ask()
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_question_alert_turned_off_raises_nothing(self) -> None:
        alert_settings.write(self.conn, {"events": {"question": False}})
        self.ask()
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_review_alert_turned_off_raises_nothing(self) -> None:
        alert_settings.write(self.conn, {"events": {"review": False}})
        self.to_review()
        self.settle()
        self.assertEqual([], self.shown, "the question of review raises no question toast")

    def test_turned_off_still_takes_a_toast_back(self) -> None:
        answer = self.ask()
        self.settle()
        alert_settings.write(self.conn, {"enabled": False})
        self.agent(
            "expire_work_item_request",
            id=answer["request_id"],
            expected_revision=answer["revision"],
        )
        self.settle()
        self.assertIn((self.ref, messages.GROUP), self.removed)

    def test_the_stored_language_writes_the_toast(self) -> None:
        alert_settings.write(self.conn, {"locale": "ru"})
        self.ask()
        self.settle()
        self.assertIn("нужен ваш ответ", self.shown[0]["xml"])


class PresenceTests(EmitHarness):
    def test_a_page_showing_the_item_silences_its_toast(self) -> None:
        self.visible.add(self.work_item_id(self.ref))
        self.ask()
        self.settle()
        self.assertEqual([], self.shown)
        self.assertEqual([(self.work_item_id(self.ref), True)], self.asked)

    def test_a_review_alert_does_not_count_the_panel_of_questions(self) -> None:
        self.to_review()
        self.settle()
        self.assertEqual([(self.work_item_id(self.ref), False)], self.asked)
        self.assertEqual(1, len(self.shown))

    def test_the_two_unseen_questions_keep_separate_toasts(self) -> None:
        second, third = self.item("Second"), self.item("Third")
        self.visible.add(self.work_item_id(second))
        for reference in (self.ref, second, third):
            self.ask(reference)
        self.settle()

        first_message, third_message = self.shown
        self.assertIn(self.ref, first_message["xml"])
        self.assertIn(third, third_message["xml"])
        self.assertNotIn(second, first_message["xml"] + third_message["xml"])

    def test_of_two_items_the_one_on_screen_leaves_a_plain_toast(self) -> None:
        second = self.item("Second")
        self.visible.add(self.work_item_id(second))
        self.ask()
        self.ask(second)
        self.settle()
        self.assertEqual(self.request_tags()[:1], [message["tag"] for message in self.shown])


class NoListenerTests(unittest.TestCase):
    """The real question, against a port nothing listens on and one that never answers."""

    def test_no_listener_means_no_page_is_open(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_PORT": "1"}):
            self.assertFalse(emit.listener_sees("anything", question=True))

    def test_a_listener_that_does_not_answer_in_time_means_no_page_either(self) -> None:
        import socket

        with socket.socket() as held:
            held.bind(("127.0.0.1", 0))
            held.listen(1)
            port = held.getsockname()[1]
            started = time.monotonic()
            with mock.patch.dict(os.environ, {"VALKAMA_PORT": str(port)}):
                self.assertFalse(emit.listener_sees("anything", question=False))
        self.assertLess(time.monotonic() - started, 2.0, "and the question does not hang")


class ReviewTests(EmitHarness):
    def test_a_move_into_review_is_one_review_toast_and_no_question_toast(self) -> None:
        # The move asks the owner what to check, and the move is the news.
        alert_settings.write(self.conn, {"locale": "en"})
        self.to_review()
        self.settle()
        (message,) = self.shown
        self.assertEqual(self.ref, message["tag"])
        self.assertIn("ready for review", message["xml"])
        self.assertNotIn("your answer is needed", message["xml"])

    def test_another_question_in_the_same_batch_is_a_question_toast(self) -> None:
        alert_settings.write(self.conn, {"locale": "en"})
        self.to_review(questions=[{"kind": "question", "prompt": "Which?", "fields": [FIELD]}])
        self.settle()
        (message,) = self.shown
        self.assertIn("your answer is needed", message["xml"])
        self.assertIn(": 2<", message["xml"], "it counts both open questions")

    def test_a_move_inside_a_batch_counts(self) -> None:
        self.to_review()
        self.settle()
        self.assertEqual([self.ref], [message["tag"] for message in self.shown])

    def test_a_merge_that_asks_a_review_question_is_a_review_toast(self) -> None:
        # Work in review merged into work in review: the survivor asks one new question
        # without moving, and that question is the news.
        alert_settings.write(self.conn, {"locale": "en"})
        survivor = self.item("Rollout plan")
        self.to_review()
        self.to_review(survivor)
        self.settle()
        self.shown.clear()

        self.agent("merge_work_items", id=survivor, items=[self.ref], force=True)
        self.settle()

        (message,) = self.shown
        self.assertEqual(survivor, message["tag"])
        self.assertIn("ready for review", message["xml"])

    def test_review_to_review_is_nothing(self) -> None:
        self.to_review()
        self.settle()
        self.shown.clear()
        self.agent("apply_work_item_changes", id=self.ref, transition={"state": "review"})
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_creation_refused_in_review_is_nothing(self) -> None:
        # Work reaches review only by a move, which is what a toast tells of.
        with self.assertRaises(planning_model.WorkflowGuardError) as refusal:
            self.agent(
                "create_work_item",
                space="MAIN",
                title="Filed in review",
                state="review",
                acceptance="assignment",
            )
        self.assertIn("[new_item]", str(refusal.exception))
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_move_elsewhere_is_nothing(self) -> None:
        self.agent(
            "apply_work_item_changes",
            id=self.ref,
            transition={"state": "blocked", "reason": "waiting"},
        )
        self.settle()
        self.assertEqual([], self.shown)

    def test_a_claim_starting_an_item_is_nothing(self) -> None:
        reference = self.item("Queued", state="ready")
        self.agent("claim_work_item", id=reference)
        self.settle()
        self.assertEqual([], self.shown)


class TakingBackTests(EmitHarness):
    def test_closing_an_item_takes_its_toast_back(self) -> None:
        self.agent(
            "apply_work_item_changes", id=self.ref, transition={"state": "cancelled", "force": True}
        )
        self.settle()
        self.assertIn((self.ref, messages.GROUP), self.removed)
        self.assertEqual([], self.shown)

    def test_withdrawing_the_last_question_takes_it_back_and_a_summary_with_it(self) -> None:
        answer = self.ask()
        self.settle()
        self.agent(
            "expire_work_item_request",
            id=answer["request_id"],
            expected_revision=answer["revision"],
        )
        self.settle()
        self.assertEqual(
            [
                (emit.question_tag(answer["request_id"]), messages.GROUP),
                (self.ref, messages.GROUP),
                (messages.SUMMARY_TAG, messages.GROUP),
            ],
            self.removed,
        )

    def test_withdrawing_one_of_two_only_removes_that_questions_toast(self) -> None:
        answer = self.ask()
        self.ask()
        self.settle()
        self.agent(
            "expire_work_item_request",
            id=answer["request_id"],
            expected_revision=answer["revision"],
        )
        self.settle()
        self.assertEqual([(emit.question_tag(answer["request_id"]), messages.GROUP)], self.removed)

    def test_the_summary_stays_while_another_item_has_an_open_question(self) -> None:
        other = self.item("Other")
        answer = self.ask()
        self.ask(other)
        self.settle()
        self.agent(
            "expire_work_item_request",
            id=answer["request_id"],
            expected_revision=answer["revision"],
        )
        self.settle()
        self.assertEqual(
            [(emit.question_tag(answer["request_id"]), messages.GROUP), (self.ref, messages.GROUP)],
            self.removed,
        )

    def test_a_question_withdrawn_inside_its_window_never_shows(self) -> None:
        answer = self.ask()
        self.agent(
            "expire_work_item_request",
            id=answer["request_id"],
            expected_revision=answer["revision"],
        )
        self.settle()
        self.assertEqual([], self.shown)
        self.assertIn((self.ref, messages.GROUP), self.removed)

    def test_taking_back_does_not_wait_for_the_window(self) -> None:
        answer = self.ask()
        other = self.item("Other")
        self.ask(other)
        self.agent(
            "expire_work_item_request",
            id=answer["request_id"],
            expected_revision=answer["revision"],
        )
        deadline = time.monotonic() + 5
        while len(self.removed) < 2 and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertEqual(
            [(emit.question_tag(answer["request_id"]), messages.GROUP), (self.ref, messages.GROUP)],
            self.removed,
        )
        self.assertEqual([], self.shown, "the other item's window is still open")


class FailuresTests(EmitHarness):
    def test_only_a_confirmed_show_suppresses_another_delivery_of_the_same_question(self) -> None:
        with mock.patch.object(emit, "send") as prepared:
            self.ask()
        dues = prepared.call_args.args[0]
        with mock.patch.object(toast, "show_question", side_effect=(False, True)) as deliver:
            for _ in range(3):
                emit.send(dues)
                self.settle()
        self.assertEqual(2, deliver.call_count)

    def test_the_writer_can_answer_while_the_helper_is_waiting(self) -> None:
        self.use_window(0)
        started = threading.Event()
        resolved = threading.Event()
        cancelled: set[str] = set()
        accepted = []

        def helper(message, still_waiting):
            self.assertTrue(still_waiting())
            started.set()
            # This writer commits the answer after our last read, while dispatch is in flight.
            accepted.append(resolved.wait(3) and message["tag"] not in cancelled)
            return accepted[-1]

        with (
            mock.patch.object(toast, "show_question", side_effect=helper),
            mock.patch.object(toast, "cancel_question", side_effect=cancelled.add),
        ):
            answer = self.ask()
            try:
                self.assertTrue(started.wait(3))
                self.agent(
                    "expire_work_item_request",
                    id=answer["request_id"],
                    expected_revision=answer["revision"],
                )
            finally:
                resolved.set()
            self.settle()
        self.assertEqual([False], accepted)

    def test_a_failed_decision_leaves_the_write_committed_and_a_log_line(self) -> None:
        with mock.patch.object(emit, "_write_dues", side_effect=sqlite_failure()):
            answer = self.ask()
        self.assertEqual("pending", answer["status"])
        reader = store.connect()
        self.addCleanup(reader.close)
        self.assertEqual(1, reader.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[0])
        self.assertIn("alert not decided", Path(self.log).read_text(encoding="utf-8"))

    def test_a_failed_delivery_is_a_log_line_and_the_next_window_still_delivers(self) -> None:
        with mock.patch.object(toast, "show", side_effect=OSError("no helper")):
            self.ask()
            self.settle()
        self.assertIn("alert not delivered", Path(self.log).read_text(encoding="utf-8"))
        self.ask()
        self.settle()
        self.assertEqual(1, len(self.shown))

    def test_switched_off_nothing_is_read_or_started(self) -> None:
        threads = threading.active_count()
        with (
            mock.patch.object(toast, "active", return_value=False),
            mock.patch.object(emit, "_write_dues", side_effect=AssertionError("read")),
        ):
            self.ask()
        self.assertEqual(threads, threading.active_count())
        self.assertFalse(os.path.exists(self.log))

    def test_the_real_executor_stays_silent_under_the_suite_switch(self) -> None:
        """What keeps this suite off the desktop of whoever runs it."""

        self.assertEqual("1", os.environ.get(toast.SWITCH))


def sqlite_failure() -> Exception:
    return RuntimeError("database is locked")


# Run in its own process: this is about how that process ends. Everything it would
# show is written to a file instead, with the two executor calls replaced before
# the server starts, and the presence port is one nothing listens on.
_SESSION = """
import json, sys
from server import mcp_surface
from server.alerts import emit
from server.ops import toast

def record(kind):
    def recorded(*arguments):
        with open(sys.argv[1], "a", encoding="utf-8") as seen:
            seen.write(json.dumps([kind, arguments[0]["tag"] if kind == "show" else arguments[0]]) + "\\n")
        return True
    return recorded

toast.active = lambda: True
toast.show = record("show")
toast.cancel_question = lambda tag: None
toast.show_question = lambda message, waiting: waiting() and toast.show(message)
toast.remove = record("remove")
emit.EMITTER = emit.Emitter(window=float(sys.argv[2]))
mcp_surface.mcp_main()
"""


class SessionEndTests(unittest.TestCase):
    def session(self, window: float, frames: list[dict]) -> tuple[list, float]:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
            seen = os.path.join(directory, "seen.jsonl")
            started = time.monotonic()
            subprocess.run(
                [sys.executable, "-c", _SESSION, seen, str(window)],
                input="".join(json.dumps(frame) + "\n" for frame in frames).encode(),
                capture_output=True,
                timeout=60,
                check=True,
                cwd=ROOT,
                env={
                    **os.environ,
                    "VALKAMA_DB": os.path.join(directory, "session.sqlite3"),
                    "VALKAMA_PORT": "1",
                    "VALKAMA_NO_TRAY": "1",
                },
            )
            elapsed = time.monotonic() - started
            if not os.path.exists(seen):
                return [], elapsed
            lines = Path(seen).read_text(encoding="utf-8").splitlines()
            return [json.loads(line) for line in lines], elapsed

    @staticmethod
    def call(number: int, tool: str, **arguments: object) -> dict:
        return {
            "jsonrpc": "2.0",
            "id": number,
            "method": "tools/call",
            "params": {
                "name": tool,
                "arguments": arguments,
                "_meta": {**STDIO_META, **AGENT},
            },
        }

    def frames(self) -> list[dict]:
        return [
            self.call(1, "create_planning_space", name="Quality", key="MAIN"),
            self.call(2, "create_work_item", space="MAIN", title="Rollout order"),
            self.call(
                3,
                "create_work_item_request",
                id="MAIN-1",
                kind="question",
                prompt="Which order?",
                fields=[FIELD],
            ),
        ]

    def test_a_session_ending_inside_the_window_shows_before_it_exits_and_does_not_wait(
        self,
    ) -> None:
        seen, elapsed = self.session(LONG, self.frames())
        self.assertEqual(1, len(seen))
        self.assertEqual("show", seen[0][0])
        self.assertRegex(seen[0][1], r"^owner:[0-9a-f-]{36}$")
        self.assertLess(elapsed, LONG / 2, "the window ended with the session, not by its clock")


if __name__ == "__main__":
    unittest.main()
