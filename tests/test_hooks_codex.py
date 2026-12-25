"""Codex hears Valkama on prompts and matching tool calls, never through a subagent's hook.

The tree of `test_hooks_tree_notices`: goal G holds stage S1 with tasks T1 and T3 and stage S2
with task T2, and goal H holds task U. A is a Claude Code session with the subagent a1. X is a
Codex session with the subagent x1 and holds T5, outside the tree; B and C are Codex sessions,
B holding T2 under G and C holding U under H. Every Codex call proves its session in `_meta`,
`threadId` naming the subagent; so does A's here, which is the shortest door in a test.

Each hook runs as the client runs it: `valkama.py hook codex <event>` in its own process, its
input shaped by the Codex hook input schemas and its answer held to their output schemas, with
`VALKAMA_DB` on the test's store and `VALKAMA_PROTECTED_STORE` on the owner's real one.

The expectations come from the hook contract, "When it is told": Codex reads a notice at
`UserPromptSubmit` and `PostToolUse` without a visible warning. A Codex subagent's
hook carries its parent's `session_id`, so an input with `agent_id` is a subagent's and is told
nothing, its places untouched; `Stop` cannot tell a subagent's turn apart, so it is never
answered and the news waits for the next prompt.
"""

from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest import mock, skipUnless

from server import mcp_surface, pinned_release, processes, store_shape
from server.alerts import settings as alert_settings
from server.hooks import codex_notice, codex_wake, entry, handover, marks, notify, wake_state
from server.ops import configuration
from server.planning import calls, leases, model, requests, service, sweep
from tests.test_hooks_tree_notices import (
    A1,
    AS_A1,
    AS_B,
    AS_C,
    COMMENT,
    FROM_AGENTS,
    A,
    B,
    C,
    Harness,
)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
X = "0f100000-0000-4000-8000-0000000000f1"
X1 = "0f100000-0000-4000-8000-0000000000f2"
AS_X = {"sessionId": X}
AS_X1 = {"sessionId": X, "threadId": X1}

#: What the Codex hook input schemas require of each event, and what else they allow; every
#: input has `additionalProperties: false`. `Stop` has no `agent_id`.
_COMMON = {"session_id", "turn_id", "transcript_path", "cwd", "hook_event_name", "model"}
_COMMON |= {"permission_mode"}
INPUT_REQUIRED = {
    "user-prompt-submit": _COMMON | {"prompt"},
    "post-tool-use": _COMMON | {"tool_name", "tool_input", "tool_response", "tool_use_id"},
    "stop": _COMMON | {"stop_hook_active", "last_assistant_message"},
}
INPUT_OPTIONAL = {
    "user-prompt-submit": {"agent_id", "agent_type"},
    "post-tool-use": {"agent_id", "agent_type"},
    "stop": set(),
}
HOOK_EVENT = {
    "user-prompt-submit": "UserPromptSubmit",
    "post-tool-use": "PostToolUse",
    "stop": "Stop",
}
#: What the Codex hook output schemas allow at the top and in `hookSpecificOutput`.
OUTPUT_FIELDS = {"continue", "decision", "hookSpecificOutput", "reason", "stopReason"}
OUTPUT_FIELDS |= {"suppressOutput", "systemMessage"}
SPECIFIC_FIELDS = {
    "user-prompt-submit": {"hookEventName", "additionalContext"},
    "post-tool-use": {"hookEventName", "additionalContext", "updatedMCPToolOutput"},
}
PROMPT = "May the work be cancelled?"
CHOICE = {
    "id": "choice",
    "label": "Cancel it?",
    "type": "choice",
    "required": True,
    "options": [{"id": "agree", "label": "Agree"}, {"id": "object", "label": "Object"}],
}
TURN = "0f100000-0000-4000-8000-0000000000f3"
NEXT_TURN = "0f100000-0000-4000-8000-0000000000f4"


class CodexHarness(Harness):
    def setUp(self) -> None:
        super().setUp()
        self.t5 = self.made("T5")
        # The person's line is read in the owner's alert language, else the system's.
        alert_settings.write(self.conn, {"locale": "en"})
        self.conn.commit()
        self.turns = 0

    def codex(
        self,
        event: str,
        session: str,
        agent_id: str | None = None,
        *,
        stop_hook_active: bool = False,
    ) -> dict | None:
        """One hook process on a recorded input: its answer, parsed and checked, or None."""

        self.turns += 1
        payload: dict = {
            "session_id": session,
            "turn_id": f"turn-{self.turns}",
            "transcript_path": None,
            "cwd": ROOT,
            "hook_event_name": HOOK_EVENT[event],
            "model": "gpt-5.5-codex",
            "permission_mode": "default",
        }
        if event == "user-prompt-submit":
            payload["prompt"] = "Go on"
        elif event == "post-tool-use":
            payload.update(
                tool_name="mcp__valkama__get_work_item",
                tool_input={"id": self.t5},
                tool_response={"content": [{"type": "text", "text": "{}"}]},
                tool_use_id=f"call_{self.turns}",
            )
        else:
            payload.update(stop_hook_active=stop_hook_active, last_assistant_message="Done.")
        self.assertEqual(INPUT_REQUIRED[event], set(payload), "the schema's required fields")
        if agent_id is not None:
            # The schema has no `agent_id` on `Stop`; sent there, it is still a subagent's.
            payload.update(agent_id=agent_id, agent_type="worker")
            if event != "stop":
                self.assertLessEqual(set(payload), INPUT_REQUIRED[event] | INPUT_OPTIONAL[event])
        environ = {
            **os.environ,
            "VALKAMA_DB": self.path,
            "VALKAMA_PROTECTED_STORE": self.environ["VALKAMA_PROTECTED_STORE"],
        }
        self.assertNotEqual(environ["VALKAMA_DB"], environ["VALKAMA_PROTECTED_STORE"])
        done = subprocess.run(
            [sys.executable, os.path.join(ROOT, "valkama.py"), "hook", "codex", event],
            input=json.dumps(payload).encode(),
            capture_output=True,
            env=environ,
            timeout=60,
            check=False,
        )
        self.assertEqual((0, b""), (done.returncode, done.stderr), done.stderr[:400])
        if not done.stdout:
            return None
        answer = json.loads(done.stdout)
        self.assertLessEqual(set(answer), OUTPUT_FIELDS, "the output schema's fields")
        self.assertNotIn("systemMessage", answer, "Codex displays this field as a warning")
        specific = answer["hookSpecificOutput"]
        self.assertLessEqual(set(specific), SPECIFIC_FIELDS[event])
        self.assertEqual(HOOK_EVENT[event], specific["hookEventName"])
        return dict(answer)

    def context(self, event: str, session: str, agent_id: str | None = None) -> str | None:
        answer = self.codex(event, session, agent_id)
        return None if answer is None else str(answer["hookSpecificOutput"]["additionalContext"])

    def settle_codex(self, *sessions: str) -> None:
        """Each Codex session's prompt has read up to now."""

        for session in sessions:
            self.codex("user-prompt-submit", session)
            self.assertIsNone(self.codex("user-prompt-submit", session), f"{session} has read all")

    def places(self) -> dict[str, bytes]:
        """Every file of the hook's places, by name."""

        state = Path(self.path).parent / marks.STATE_DIRECTORY
        return {
            path.relative_to(state).as_posix(): path.read_bytes()
            for path in sorted(state.rglob("*"))
            if path.is_file()
        }


class SubagentInputTests(CodexHarness):
    def test_a_codex_hook_with_an_agent_id_tells_nothing_and_moves_no_place(self) -> None:
        """K1: x1 holds a step of X's T5, so its own hook would hear a person there."""

        self.agent("claim_work_item", AS_X, id=self.t5)
        self.agent("apply_work_item_changes", AS_X, id=self.t5, checklist={"items": ["one"]})
        step = service.get_work_item(self.conn, self.t5)["checklist"][0]["id"]
        self.agent("claim_work_item_checklist_item", AS_X1, id=self.t5, item_id=step)
        self.settle_codex(X)
        self.person(COMMENT, id=self.t5, body="Use the other library, marker K-1")
        before = self.places()
        for event in ("user-prompt-submit", "post-tool-use", "stop"):
            with self.subTest(event=event):
                self.assertIsNone(self.codex(event, X, X1), "a subagent's hook says nothing")
                self.assertEqual(before, self.places(), "and moves no place")
        told = self.context("user-prompt-submit", X)
        assert told is not None, "the same prompt without agent_id is the orchestrator's"
        self.assertIn("marker K-1", told)

    def test_codex_stop_says_nothing_and_the_news_waits_for_the_prompt(self) -> None:
        """K6: a request asked of X would wake it; Codex `Stop` still answers nothing."""

        self.agent("claim_work_item", AS_X, id=self.t5)
        self.settle_codex(X)
        with calls.bind(calls.valkama(), "test"):
            asked = requests.ask_sessions(
                self.conn, self.t5, sessions=[X], prompt=PROMPT, fields=[CHOICE]
            )
        self.conn.commit()
        before = self.places()
        self.assertIsNone(self.codex("stop", X), "no continuation of the turn")
        self.assertEqual(before, self.places(), "the place stays")
        answer = self.codex("user-prompt-submit", X)
        assert answer is not None, "the request waits for the next prompt"
        told = answer["hookSpecificOutput"]["additionalContext"]
        self.assertTrue(told.startswith(FROM_AGENTS), told)
        self.assertIn("- question asked of this session at ", told)
        self.assertIn(f"answer_work_item_request id={asked[0]['request_id']}", told)
        self.assertIn(self.t5, told)
        self.assertIsNone(self.codex("user-prompt-submit", X), "once")

    def test_codex_stop_never_answers_a_person_either(self) -> None:
        """A person's act on held work continues a Claude Code turn; never a Codex one."""

        self.agent("claim_work_item", AS_X, id=self.t5)
        self.settle_codex(X)
        self.person(COMMENT, id=self.t5, body="Stop here, marker K-6")
        for active in (False, True):
            with self.subTest(stop_hook_active=active):
                self.assertIsNone(self.codex("stop", X, stop_hook_active=active))
        answer = self.codex("user-prompt-submit", X)
        assert answer is not None
        self.assertIn("marker K-6", answer["hookSpecificOutput"]["additionalContext"])
        self.assertIn(self.t5, answer["hookSpecificOutput"]["additionalContext"])


class IdleWakeTests(CodexHarness):
    def setUp(self) -> None:
        super().setUp()
        home = Path(self.path).parent
        sessions = home / ".codex" / "sessions"
        sessions.mkdir(parents=True)
        self.rollout = sessions / f"rollout-2026-01-01T10-00-00-{X}.jsonl"
        self.write_rollout()
        self.payload = {
            "session_id": X,
            "turn_id": TURN,
            "transcript_path": str(self.rollout),
        }
        self.wake_env = {
            **self.environ,
            "VALKAMA_NOTIFY": "on",
            "VALKAMA_CODEX_WAKE_EXECUTABLE": sys.executable,
            "CODEX_HOME": "wrong-home",
            "CODEX_SESSION_ID": X,
            "CODEX_THREAD_ID": X,
            "PATH": "irrelevant-path",
            "PYTHONSTARTUP": "untrusted.py",
            "PYTHONPATH": "untrusted",
            "HOME": str(home),
            "USERPROFILE": str(home),
        }
        self.enterContext(mock.patch.object(Path, "home", return_value=home))
        self.spawn = self.enterContext(mock.patch.object(processes, "start_detached"))
        self.enterContext(mock.patch.object(notify, "shown_language", return_value="en"))
        self.agent("claim_work_item", AS_X, id=self.t5)
        self.settle_codex(X)

    def write_rollout(self, **overrides: str) -> None:
        meta = {"id": X, "session_id": X, "source": "vscode", "thread_source": "user"}
        self.rollout.write_text(
            json.dumps({"type": "session_meta", "payload": {**meta, **overrides}}) + "\n",
            encoding="utf-8",
        )

    def wake_hook(self, event: str, **fields: object) -> bytes:
        import io

        payload = {
            **self.payload,
            "hook_event_name": {**HOOK_EVENT, "session-end": "SessionEnd"}[event],
            **fields,
        }
        output = io.BytesIO()
        with mock.patch.dict(os.environ, self.wake_env, clear=True):
            status = entry.main(["codex", event], io.BytesIO(json.dumps(payload).encode()), output)
        self.assertEqual(status, 0)
        return output.getvalue()

    def arm(self) -> list[str]:
        self.wake_hook("user-prompt-submit", prompt="Wait for an answer.")
        self.assertEqual(self.wake_hook("stop", stop_hook_active=False), b"")
        self.spawn.assert_called_once()
        (arguments,) = self.spawn.call_args.args
        self.assertEqual(arguments[-5:], ["hook", "codex", "watch", X, TURN])
        return arguments[-4:]

    @skipUnless(os.name == "nt", "Windows extended-length paths")
    def test_idle_wake_accepts_an_extended_windows_path_inside_codex_sessions(self) -> None:
        outside = self.rollout.parent.parent / self.rollout.name
        outside.write_bytes(self.rollout.read_bytes())
        outside_path = "\\\\?\\" + str(outside)
        self.wake_hook("user-prompt-submit", prompt="Wait.", transcript_path=outside_path)
        self.wake_hook("stop", stop_hook_active=False, transcript_path=outside_path)
        self.spawn.assert_not_called()

        self.payload["transcript_path"] = "\\\\?\\" + str(self.rollout)
        self.arm()

    def run_watcher(self, arguments: list[str]) -> None:
        import io

        with mock.patch.dict(os.environ, self.wake_env, clear=True):
            self.assertEqual(entry.main(arguments, io.BytesIO(), io.BytesIO()), 0)

    def queued_message(self, arguments: list[str]) -> str:
        with (
            mock.patch("server.hooks.codex_wake.time.monotonic", side_effect=[0, 0, 86401]),
            mock.patch("server.hooks.codex_wake.time.sleep"),
            mock.patch.object(
                subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stderr=b"")
            ) as cli,
        ):
            self.run_watcher(arguments)
        cli.assert_called_once()
        return cli.call_args.args[0][-1]

    def ask_codex(self) -> dict:
        asked = self.agent(
            "create_work_item_request",
            AS_A1,
            id=self.t5,
            kind="question",
            prompt=PROMPT,
            fields=[CHOICE],
            addressees=[X],
        )
        [question] = asked["requests"]
        return requests.get(self.conn, question["request_id"])

    def withdraw(self, asked: dict) -> None:
        self.agent(
            "expire_work_item_request",
            AS_A1,
            id=asked["request_id"],
            expected_revision=asked["revision"],
        )

    def watch_fires(self) -> None:
        """X sets a watch on T5 for two minutes ahead, and the sweep finds it come."""

        now = datetime.now(UTC).replace(microsecond=0)
        at = (now + timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.agent("apply_work_item_changes", AS_X, id=self.t5, watch={"on": "moment", "at": at})
        with mock.patch.object(leases, "utc_now", lambda: now + timedelta(minutes=3)):
            done = sweep.run_pass(self.conn)
        self.assertEqual(1, done.changed.get(sweep.WATCHES))

    def test_a_watch_that_fires_wakes_the_idle_codex_session_that_set_it(self) -> None:
        # Codex wakes enabled by the file the owner writes, not by the variable.
        del self.wake_env["VALKAMA_CODEX_WAKE_EXECUTABLE"]
        enabled = Path(self.wake_env["USERPROFILE"]) / ".valkama" / wake_state.EXECUTABLE_FILE
        enabled.parent.mkdir(exist_ok=True)
        enabled.write_text(sys.executable, encoding="utf-8")
        arguments = self.arm()
        self.watch_fires()
        self.assertEqual(f"Valkama · Work item updated · {self.t5}", self.queued_message(arguments))

    def test_without_codex_wakes_enabled_a_watch_wakes_no_codex_session(self) -> None:
        del self.wake_env["VALKAMA_CODEX_WAKE_EXECUTABLE"]
        self.wake_hook("user-prompt-submit", prompt="Wait for the watch.")
        self.assertEqual(self.wake_hook("stop", stop_hook_active=False), b"")
        self.spawn.assert_not_called()
        self.watch_fires()
        self.spawn.assert_not_called()

    def test_withdrawn_question_leaves_codex_idle_until_a_pending_question_arrives(self) -> None:
        arguments = self.arm()
        withdrawn = self.ask_codex()
        self.withdraw(withdrawn)
        with (
            mock.patch("server.hooks.codex_wake.time.monotonic", side_effect=[0, 0, 86401]),
            mock.patch("server.hooks.codex_wake.time.sleep"),
            mock.patch.object(subprocess, "run") as cli,
        ):
            self.run_watcher(arguments)
        cli.assert_not_called()

        pending = self.ask_codex()
        prompt = self.queued_message(arguments)
        self.assertEqual(prompt, f"Valkama · New question · {self.t5}")
        delivered = json.loads(
            self.wake_hook("user-prompt-submit", prompt=prompt, turn_id=NEXT_TURN)
        )
        context = delivered["hookSpecificOutput"]["additionalContext"]
        self.assertTrue(
            context.splitlines()[0].endswith(f"question-asked request_id={pending['request_id']}")
        )
        self.assertIn(f"answer_work_item_request id={pending['request_id']}", context)
        self.assertNotIn(f"answer_work_item_request id={withdrawn['request_id']}", context)
        self.assertEqual(
            self.wake_hook("user-prompt-submit", prompt=prompt, turn_id=NEXT_TURN), b""
        )

    def test_question_withdrawn_after_selection_is_not_sent_to_the_codex_queue(self) -> None:
        arguments = self.arm()
        asked = self.ask_codex()
        select = codex_notice.select

        def select_then_withdraw(session: str, news: notify.News) -> codex_notice.Notice:
            address = select(session, news)
            assert address is not None
            self.withdraw(asked)
            return address

        with (
            mock.patch.object(codex_notice, "select", side_effect=select_then_withdraw) as selected,
            mock.patch("server.hooks.codex_wake.time.monotonic", side_effect=[0, 0, 1, 86401]),
            mock.patch("server.hooks.codex_wake.time.sleep"),
            mock.patch.object(subprocess, "run") as cli,
        ):
            self.run_watcher(arguments)
        selected.assert_called_once()
        self.assertEqual("expired", requests.get(self.conn, asked["request_id"])["status"])
        cli.assert_not_called()

    def test_codex_discards_a_queued_question_withdrawn_before_the_prompt(self) -> None:
        arguments = self.arm()
        asked = self.ask_codex()
        prompt = self.queued_message(arguments)
        self.withdraw(asked)
        self.spawn.reset_mock()

        rejected = json.loads(
            self.wake_hook("user-prompt-submit", prompt=prompt, turn_id=NEXT_TURN)
        )
        self.assertEqual("block", rejected["decision"])
        self.assertNotIn("hookSpecificOutput", rejected)
        self.spawn.assert_called_once()
        next_watch = self.spawn.call_args.args[0][-4:]
        self.assertEqual(next_watch[-2:], [X, NEXT_TURN])

        active = self.ask_codex()
        next_prompt = self.queued_message(next_watch)
        self.assertEqual(next_prompt, prompt)
        later_turn = "0f100000-0000-4000-8000-0000000000f5"
        told = json.loads(
            self.wake_hook("user-prompt-submit", prompt=next_prompt, turn_id=later_turn)
        )["hookSpecificOutput"]["additionalContext"]
        self.assertIn(f"answer_work_item_request id={active['request_id']}", told)
        self.assertIn("question_withdrawn", told)
        self.assertNotIn(f"answer_work_item_request id={asked['request_id']}", told)

    def test_an_addressed_question_survives_a_burst_and_codex_wakes_again(self) -> None:
        waiting = self.arm()
        initial = self.ask_codex()["request_id"]
        prompt = self.queued_message(waiting)
        newer = []
        for number in range(12):
            with calls.bind(calls.valkama(), "test"):
                [asked] = requests.ask_sessions(
                    self.conn, self.t5, sessions=[X], prompt=f"Question {number}?", fields=[CHOICE]
                )
            self.conn.commit()
            newer.append(asked["request_id"])
        self.person(COMMENT, id=self.t5, body="Another eligible event from the owner.")

        received = json.loads(
            self.wake_hook("user-prompt-submit", prompt=prompt, turn_id=NEXT_TURN)
        )
        context = received["hookSpecificOutput"]["additionalContext"]
        self.assertTrue(context.splitlines()[0].endswith(f"question-asked request_id={initial}"))
        self.assertIn(f"answer_work_item_request id={initial}", context)
        self.assertIn(f"answer_work_item_request id={newer[-1]}", context)
        self.assertIn("Another eligible event from the owner.", context)
        self.assertIn("list_work_item_requests", context)
        self.assertLessEqual(len(context), notify.CLIENT_CHARACTERS["codex"])
        self.assertEqual(
            self.wake_hook("user-prompt-submit", prompt=prompt, turn_id=NEXT_TURN), b""
        )
        pending = self.agent("list_work_item_requests", AS_X, addressed=True, limit=30, full=True)
        self.assertEqual(len(pending["requests"]), 13)

        self.spawn.reset_mock()
        self.wake_hook("stop", stop_hook_active=False, turn_id=NEXT_TURN)
        self.spawn.assert_called_once()
        next_watch = self.spawn.call_args.args[0][-4:]
        following = self.ask_codex()["request_id"]
        replay = self.queued_message(next_watch)
        later_turn = "0f100000-0000-4000-8000-0000000000f5"
        data = json.loads(self.wake_hook("user-prompt-submit", prompt=replay, turn_id=later_turn))
        told = data["hookSpecificOutput"]["additionalContext"]
        self.assertTrue(told.splitlines()[0].endswith(f"question-asked request_id={following}"))
        self.assertNotIn(initial, told)

    def test_idle_wake_addresses_one_comment_and_the_normal_hook_delivers_the_batch(self) -> None:
        self.person(
            "/api/planning/work-item/update", id=self.t5, title="Untrusted title ; $unexpected"
        )
        self.settle_codex(X)
        arguments = self.arm()
        self.person(COMMENT, id=self.t5, body="Earlier reply")
        comment = self.person(COMMENT, id=self.t5, body="Reply正文 ; $unexpected")
        before = {name: data for name, data in self.places().items() if name.endswith(".marks")}
        fake = self.rollout.parent / "fake_cli.py"
        receipt = fake.with_suffix(".json")
        fake.write_text(
            "import json, os, sys\n"
            "from pathlib import Path\n"
            "p = Path(__file__).with_suffix('.json')\n"
            "assert not p.exists()\n"
            "p.write_text(json.dumps([sys.argv[1:], sorted(os.environ)]), encoding='utf-8')\n",
            encoding="utf-8",
        )
        run = subprocess.run

        def fake_cli(argv: list[str], **kwargs) -> subprocess.CompletedProcess[bytes]:
            self.assertFalse(kwargs["shell"])
            self.assertEqual(argv[0], sys.executable)
            return run([sys.executable, "-I", str(fake), *argv[1:]], **kwargs)

        with mock.patch.object(subprocess, "run", side_effect=fake_cli) as cli:
            self.run_watcher(arguments)
            self.run_watcher(arguments)
        self.assertEqual(cli.call_count, 1)
        argv, env = json.loads(receipt.read_text(encoding="utf-8"))
        self.assertEqual(argv[:-1], ["queue", "--thread", X, "--message"])
        message = argv[-1]
        self.assertEqual(message, f"Valkama · New comment · {self.t5}")
        self.assertFalse(
            set(env) & {"CODEX_HOME", "CODEX_THREAD_ID", "PYTHONSTARTUP", "PYTHONPATH"}
        )
        self.assertEqual(
            before, {name: data for name, data in self.places().items() if name.endswith(".marks")}
        )
        delivered = json.loads(
            self.wake_hook("user-prompt-submit", prompt=argv[-1], turn_id=NEXT_TURN)
        )
        context = delivered["hookSpecificOutput"]["additionalContext"]
        self.assertNotIn("systemMessage", delivered)
        first_address = context.splitlines()[0]
        self.assertRegex(
            first_address,
            rf"^\[Valkama v1 vd1_[0-9a-f]{{32}}\] {self.t5} comment comment_id={comment['comment_id']}$",
        )
        self.assertIn("Reply正文 ; $unexpected", context)
        self.assertIn("Earlier reply", context)
        thread = self.agent("get_work_item", AS_X, id=self.t5, thread=comment["comment_id"])[
            "comments"
        ]
        self.assertEqual(thread[0]["body"], "Reply正文 ; $unexpected")
        self.assertEqual(self.wake_hook("stop", stop_hook_active=False), b"")
        self.spawn.assert_called_once()
        self.assertEqual(
            self.wake_hook("user-prompt-submit", prompt=argv[-1], turn_id=NEXT_TURN), b""
        )
        self.assertEqual(self.wake_hook("stop", stop_hook_active=False, turn_id=NEXT_TURN), b"")
        next_arguments = self.spawn.call_args.args[0][-4:]
        self.assertEqual(next_arguments, ["codex", "watch", X, NEXT_TURN])
        receipt.unlink()
        second = self.person(COMMENT, id=self.t5, body="A second answer.")
        with mock.patch.object(subprocess, "run", side_effect=fake_cli) as cli:
            self.run_watcher(next_arguments)
            self.run_watcher(next_arguments)
        cli.assert_called_once()
        second_argv = json.loads(receipt.read_text(encoding="utf-8"))[0]
        self.assertEqual(second_argv, argv)
        self.assertEqual(
            self.wake_hook("user-prompt-submit", prompt=first_address, turn_id=X1), b""
        )
        answer = self.wake_hook("user-prompt-submit", prompt=second_argv[-1], turn_id=X1)
        context = json.loads(answer)["hookSpecificOutput"]["additionalContext"]
        second_address = context.splitlines()[0]
        self.assertNotEqual(second_address.split("]")[0], first_address.split("]")[0])
        self.assertTrue(second_address.endswith(f"comment_id={second['comment_id']}"))
        self.assertIn("A second answer.", context)
        self.assertEqual(
            self.wake_hook("user-prompt-submit", prompt=second_argv[-1], turn_id=X1), b""
        )
        self.assertEqual(self.spawn.call_count, 2)

    def test_question_notice_reads_the_answer_and_its_replacement(self) -> None:
        asked = self.agent(
            "create_work_item_request",
            AS_X,
            id=self.t5,
            kind="question",
            prompt=PROMPT,
            fields=[CHOICE],
        )
        request = asked["request_id"]
        waiting = self.arm()
        self.person(
            "/api/planning/request/answer",
            id=request,
            expected_revision=0,
            answers={"choice": "agree"},
            note="The first decision.",
        )
        with mock.patch.object(notify, "shown_language", return_value="ru"):
            message = self.queued_message(waiting)
        self.assertEqual(message, f"Valkama · Ответ на вопрос · {self.t5}")
        answer = self.agent("get_work_item_request", AS_X, id=request)
        self.assertEqual((answer["note"], answer["answer_version"]), ("The first decision.", 1))
        self.assertTrue(answer["by_person"])
        first_output = self.wake_hook("user-prompt-submit", prompt=message, turn_id=NEXT_TURN)
        first_context = json.loads(first_output)["hookSpecificOutput"]["additionalContext"]
        first_address = first_context.splitlines()[0]
        self.assertRegex(
            first_address,
            rf"^\[Valkama v1 vd1_[0-9a-f]{{32}}\] {self.t5} question-answered request_id={request}$",
        )
        self.assertIn("The first decision.", first_context)
        self.wake_hook("stop", stop_hook_active=False, turn_id=NEXT_TURN)
        self.person(
            "/api/planning/request/change",
            id=request,
            expected_revision=1,
            answers={"choice": "object"},
            note="The revised decision.",
        )
        with mock.patch.object(notify, "shown_language", return_value="ru"):
            changed = self.queued_message(self.spawn.call_args.args[0][-4:])
        self.assertEqual(changed, f"Valkama · Ответ обновлён · {self.t5}")
        second_output = self.wake_hook("user-prompt-submit", prompt=changed, turn_id=X1)
        changed_context = json.loads(second_output)["hookSpecificOutput"]["additionalContext"]
        changed_address = changed_context.splitlines()[0]
        self.assertRegex(changed_address, rf" {self.t5} question-changed request_id={request}$")
        self.assertNotEqual(changed_address.split("]")[0], first_address.split("]")[0])
        answer = self.agent("get_work_item_request", AS_X, id=request)
        self.assertEqual((answer["note"], answer["answer_version"]), ("The revised decision.", 2))

    def test_state_notice_reads_its_durable_event_on_the_named_item(self) -> None:
        waiting = self.arm()
        self.person("/api/planning/work-item/transition", id=self.t5, state="ready")
        message = self.queued_message(waiting)
        self.assertEqual(message, f"Valkama · Status changed · {self.t5}")
        result = self.wake_hook("user-prompt-submit", prompt=message, turn_id=NEXT_TURN)
        address = json.loads(result)["hookSpecificOutput"]["additionalContext"].splitlines()[0]
        self.assertRegex(address, rf" {self.t5} state-changed event_id=[1-9][0-9]*$")
        event_id = int(address.rsplit("=", 1)[1])
        record = self.agent("get_work_item", AS_X, id=self.t5, event_id=event_id)
        self.assertEqual(len(record["events"]), 1)
        event = record["events"][0]
        self.assertEqual((event["event_id"], event["action"]), (event_id, "transitioned"))
        self.assertIn("ready", event["detail"].lower())
        with self.assertRaisesRegex(model.PlanningError, rf"event {event_id} is not on {self.t1}"):
            mcp_surface.call_tool(
                self.conn, "get_work_item", {"id": self.t1, "event_id": event_id}, meta=AS_X
            )
        with self.assertRaisesRegex(model.PlanningError, "leave events out"):
            mcp_surface.call_tool(
                self.conn,
                "get_work_item",
                {"id": self.t5, "event_id": event_id, "events": 1},
                meta=AS_X,
            )

    def test_unknown_or_mismatched_address_cannot_consume_or_rearm_the_wait(self) -> None:
        waiting = self.arm()
        self.person(COMMENT, id=self.t5, body="Only for the verified chat.")
        message = self.queued_message(waiting)
        spent = str(self.rollout.parents[2] / marks.STATE_DIRECTORY / f"{X}.codex-spent")
        receipt = codex_wake._receipt(spent)
        assert receipt is not None
        address = receipt.address
        assert address is not None
        unknown = address.message.replace(address.delivery_id, "vd1_" + "0" * 32)
        self.assertIsNotNone(codex_notice.parse(unknown))
        before = self.places()
        for invalid, extra in (
            (unknown, {}),
            (address.message.replace("vd1_", "vd1_" + "0"), {}),
            (message.replace(self.t5, self.t1), {}),
            (message.replace("New comment", "Question answered"), {}),
            (address.message + "\nextra", {}),
            (message, {"session_id": X1}),
            (message, {"agent_id": X1}),
            (message, {"transcript_path": ""}),
            (codex_wake.MESSAGE, {}),
        ):
            with self.subTest(invalid=invalid, extra=extra):
                self.assertEqual(
                    self.wake_hook(
                        "user-prompt-submit", prompt=invalid, turn_id=NEXT_TURN, **extra
                    ),
                    b"",
                )
                self.assertEqual(self.places(), before)
        self.wake_hook("stop", stop_hook_active=False, turn_id=NEXT_TURN)
        self.spawn.assert_called_once()
        self.assertIn(
            "Only for the verified chat.",
            self.wake_hook(
                "user-prompt-submit", prompt=address.message, turn_id=NEXT_TURN
            ).decode(),
        )

    def test_a_legacy_message_reads_once_and_arms_the_next_wait(self) -> None:
        self.arm()
        state = self.rollout.parents[2] / marks.STATE_DIRECTORY
        spent = state / f"{X}.codex-spent"
        (state / f"{X}.codex-idle").rename(spent)
        spent.write_bytes(f"{TURN}\nqueued-resume-failed\n".encode())
        self.person(COMMENT, id=self.t5, body="A message for the older watcher.")
        prompt = {"prompt": codex_wake.MESSAGE, "turn_id": NEXT_TURN}
        self.assertIn(
            "A message for the older watcher.",
            self.wake_hook("user-prompt-submit", **prompt).decode(),
        )
        self.assertEqual(self.wake_hook("user-prompt-submit", **prompt), b"")
        self.wake_hook("stop", stop_hook_active=False, turn_id=NEXT_TURN)
        self.assertEqual(self.spawn.call_count, 2)

    def test_a_legacy_queue_caller_still_sends_the_fixed_message(self) -> None:
        with mock.patch.object(
            subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stderr=b"")
        ) as cli:
            result = codex_wake._queue(sys.executable, X, str(self.rollout.parent), self.wake_env)
        self.assertEqual(result, "accepted")
        self.assertEqual(cli.call_args.args[0][-2:], ["--message", codex_wake.MESSAGE])

    def test_an_edit_without_a_recoverable_record_waits_for_the_ordinary_hook(self) -> None:
        waiting = self.arm()
        self.person("/api/planning/work-item/update", id=self.t5, title="A new title")
        with (
            mock.patch("server.hooks.codex_wake.time.monotonic", side_effect=[0, 0, 86401]),
            mock.patch("server.hooks.codex_wake.time.sleep"),
            mock.patch.object(subprocess, "run") as cli,
        ):
            self.run_watcher(waiting)
        cli.assert_not_called()
        self.assertIn("A new title", self.context("user-prompt-submit", X) or "")

    def test_a_pending_address_does_not_rearm_when_its_news_was_already_read(self) -> None:
        waiting = self.arm()
        self.person(COMMENT, id=self.t5, body="Read this through an ordinary tool.")
        message = self.queued_message(waiting)
        self.assertIn("ordinary tool.", self.context("post-tool-use", X) or "")
        self.person(COMMENT, id=self.t5, body="A different unread comment.")
        self.assertIn(
            "A different unread comment.",
            self.wake_hook("user-prompt-submit", prompt=message, turn_id=NEXT_TURN).decode(),
        )
        self.wake_hook("stop", stop_hook_active=False, turn_id=NEXT_TURN)
        self.spawn.assert_called_once()

    def test_other_ids_subagents_and_wrong_turns_cannot_arm_a_wake(self) -> None:
        self.wake_hook("user-prompt-submit", prompt="Wait.")
        for fields in (
            {"turn_id": X1},
            {"session_id": X1},
            {"session_id": "../x"},
            {"agent_id": X1},
            {"stop_hook_active": True},
        ):
            with self.subTest(fields=fields):
                self.wake_hook("stop", **{"stop_hook_active": False, **fields})
        self.write_rollout(thread_source="subagent", parent_thread_id=X1)
        self.wake_hook("stop", stop_hook_active=False)
        self.spawn.assert_not_called()
        self.write_rollout()
        self.wake_hook("stop", stop_hook_active=False)
        self.spawn.assert_called_once()

    def test_queue_failure_is_one_attempt_and_the_persons_reply_stays_available(self) -> None:
        arguments = self.arm()
        self.person(COMMENT, id=self.t5, body="The reply survives a failed queue.")
        with mock.patch.object(
            subprocess, "run", side_effect=subprocess.TimeoutExpired("codex", 10)
        ) as cli:
            self.run_watcher(arguments)
            self.run_watcher(arguments)
        cli.assert_called_once()
        self.assertIn("The reply survives", self.context("user-prompt-submit", X) or "")

    def test_native_result_controls_whether_queue_is_attempted(self) -> None:
        for outcome, expected in (
            (None, "accepted"),
            ("unavailable", "accepted"),
            ("rejected", "accepted"),
            ("accepted", "native-accepted"),
            ("unknown", "native-unknown"),
        ):
            with self.subTest(outcome=outcome):
                native = None if outcome is None else mock.Mock(return_value=outcome)
                queue = mock.Mock(return_value="accepted")
                self.assertEqual(codex_wake._route(native, queue), expected)
                self.assertEqual(queue.call_count, int(expected == "accepted"))
                if native is not None:
                    native.assert_called_once_with()

    def test_idle_watcher_checks_news_after_commit_and_skips_quiet_ticks(self) -> None:
        arguments = self.arm()
        checks = 0

        def wait(_seconds: float) -> None:
            nonlocal checks
            checks += 1
            if checks == 2:
                self.person(COMMENT, id=self.t5, body="Committed after the watcher started.")

        with (
            mock.patch.object(codex_wake.time, "sleep", side_effect=wait),
            mock.patch.object(notify, "collect", wraps=notify.collect) as collect,
            mock.patch.object(
                subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stderr=b"")
            ) as cli,
        ):
            self.run_watcher(arguments)
        self.assertEqual(checks, 2)
        self.assertEqual(collect.call_count, 2)
        cli.assert_called_once()

    def test_uncertain_attempt_survives_end_and_is_reconciled_by_an_ordinary_prompt(self) -> None:
        waiting = self.arm()
        self.person(COMMENT, id=self.t5, body="Uncertain before an ordinary prompt.")
        with mock.patch.object(
            subprocess, "run", side_effect=subprocess.TimeoutExpired("codex", 10)
        ):
            self.run_watcher(waiting)
        base = str(self.rollout.parents[2] / marks.STATE_DIRECTORY / X)
        receipt = codex_wake._marker(base, "spent")
        original = codex_wake._receipt(receipt)
        assert original is not None
        self.assertEqual(original.result, "timeout")
        self.assertFalse(original.received_turn)
        [comment] = service.get_work_item(self.conn, self.t5)["comments"]
        self.assertEqual(
            [(r["state"], r["session"]) for r in comment["delivery"]], [("queue_uncertain", X)]
        )
        self.wake_hook("session-end")
        self.assertEqual(codex_wake._receipt(receipt), original)

        # A restarted watcher can neither repeat the attempted event nor
        # send another while its outcome is unresolved.
        codex_wake._transition(base, NEXT_TURN, "user-prompt-submit")
        self.assertTrue(codex_wake._transition(base, NEXT_TURN, "stop"))
        self.assertFalse(codex_wake._transition(base, NEXT_TURN, "send", message=original.message))
        notice = self.wake_hook("user-prompt-submit", prompt="Continue.", turn_id=X1)
        self.assertIn("Uncertain before an ordinary prompt.", notice.decode())
        observed = codex_wake._receipt(receipt)
        assert observed is not None
        self.assertEqual(observed.received_turn, X1)
        [comment] = service.get_work_item(self.conn, self.t5)["comments"]
        self.assertEqual(
            [(r["state"], r["session"]) for r in comment["delivery"]], [("hook_output", X)]
        )
        self.assertEqual(observed.result, "timeout")
        self.assertEqual(observed.message, original.message)
        self.assertEqual(
            self.wake_hook("user-prompt-submit", prompt=original.message, turn_id=NEXT_TURN), b""
        )

    def test_an_active_watcher_stops_if_the_store_changes_to_a_different_schema_31(self) -> None:
        arguments = self.arm()

        def replace_shape(_delay: float) -> None:
            self.conn.execute(
                "ALTER TABLE work_item_description_versions RENAME TO old_development_table"
            )
            self.conn.commit()

        with (
            mock.patch.object(codex_wake.time, "sleep", side_effect=replace_shape) as slept,
            mock.patch.object(notify, "collect", return_value=[]) as collect,
            mock.patch.object(codex_wake, "_queue") as queue,
        ):
            self.run_watcher(arguments)
        slept.assert_called_once()
        collect.assert_called_once()
        queue.assert_not_called()

    def test_a_store_that_grew_a_schema_is_left_to_the_pinned_releases_watcher(self) -> None:
        # The migration comes before the launcher names the release that reads the store:
        # the watcher waits for the pin, then starts that release's watcher in its place.
        self.wake_env[handover.LAUNCHER_ENVIRONMENT] = "C:/launcher"
        arguments = self.arm()
        self.assertEqual("C:/launcher", self.spawn.call_args.kwargs["env"]["VALKAMA_LAUNCHER_DIR"])
        now = datetime.now(UTC).replace(microsecond=0)
        at = (now + timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.agent("apply_work_item_changes", AS_X, id=self.t5, watch={"on": "moment", "at": at})
        grown = store_shape.SCHEMA_VERSION + 1

        def grow(_delay: float) -> None:
            self.conn.execute(f"PRAGMA user_version = {grown}")
            self.conn.commit()

        pin = pinned_release.Pin("C:/python.exe", "C:/releases/next/valkama.py", "next")
        self.spawn.reset_mock()
        with (
            mock.patch.object(codex_wake.time, "sleep", side_effect=grow) as slept,
            mock.patch.object(pinned_release.ManifestPins, "__call__", side_effect=[None, pin]),
            mock.patch.object(codex_wake, "_queue") as queue,
        ):
            self.run_watcher(arguments)
        self.assertEqual(2, slept.call_count, "one look at the store, one at the pin")
        queue.assert_not_called()
        self.spawn.assert_called_once()
        (command,) = self.spawn.call_args.args
        shim = os.path.join("C:/launcher", "valkama-launcher.py")
        self.assertEqual(["C:/python.exe", shim, "hook", *arguments], command)

        with (
            mock.patch.object(store_shape, "SCHEMA_VERSION", grown),
            mock.patch.object(leases, "utc_now", lambda: now + timedelta(minutes=3)),
        ):
            self.assertEqual(1, sweep.run_pass(self.conn).changed.get(sweep.WATCHES))
            self.assertEqual(
                f"Valkama · Work item updated · {self.t5}", self.queued_message(command[-4:])
            )

    def test_a_day_ends_the_wait_unless_a_condition_is_still_to_come(self) -> None:
        arguments = self.arm()
        clock = [0.0]

        def later(_pause: float) -> None:
            clock[0] += 3600
            if clock[0] > 5 * 86400:
                raise InterruptedError

        def waits() -> float:
            clock[0] = 0.0
            with (
                mock.patch.object(codex_wake.time, "monotonic", lambda: clock[0]),
                mock.patch.object(codex_wake.time, "sleep", later),
                contextlib.suppress(InterruptedError),
            ):
                codex_wake.watch(X, TURN, self.wake_env)
            return clock[0] / 86400

        self.assertEqual(arguments[-2:], [X, TURN])
        self.assertAlmostEqual(1, waits(), delta=0.1)
        self.agent(
            "apply_work_item_changes",
            AS_X,
            id=self.t5,
            watch={"on": "signal", "signal": "built", "expires_days": 30},
        )
        self.assertGreater(waits(), 5)

    def test_idle_watcher_catches_up_after_a_read_connection_failure(self) -> None:
        arguments = self.arm()
        self.person(COMMENT, id=self.t5, body="Waiting before the observer connects.")
        conn = notify.connect(self.path)
        assert conn is not None
        self.addCleanup(conn.close)
        with (
            mock.patch.object(notify, "connect", side_effect=[None, conn]) as connect,
            mock.patch.object(codex_wake.time, "sleep") as wait,
            mock.patch.object(
                subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stderr=b"")
            ) as cli,
        ):
            self.run_watcher(arguments)
        self.assertEqual(connect.call_count, 2)
        wait.assert_called_once()
        cli.assert_called_once()

    def test_session_end_or_a_normal_prompt_can_cancel_a_reserved_send(self) -> None:
        for event, after_turn in (("session-end", None), ("user-prompt-submit", NEXT_TURN)):
            with self.subTest(event=event):
                base = str(self.rollout.parents[2] / marks.STATE_DIRECTORY / event)
                message = (
                    "[Valkama v1 vd1_1234567890abcdef1234567890abcdef] MAIN-7 comment comment_id=5"
                )
                codex_wake._transition(base, TURN, "user-prompt-submit")
                self.assertTrue(codex_wake._transition(base, TURN, "stop"))
                self.assertTrue(codex_wake._transition(base, TURN, "send", message=message))
                codex_wake._transition(base, after_turn, event)
                self.assertFalse(codex_wake._transition(base, TURN, "dispatch"))
                receipt = codex_wake._receipt(codex_wake._marker(base, "spent"))
                assert receipt is not None
                self.assertEqual(receipt.result, "cancelled")

    def test_missing_executable_switches_and_session_end_cancel_watching(self) -> None:
        arguments = self.arm()
        self.person(COMMENT, id=self.t5, body="Unread after cancellation.")
        executable = self.wake_env["VALKAMA_CODEX_WAKE_EXECUTABLE"]
        with mock.patch.object(subprocess, "run") as cli:
            for variable, value in (
                ("VALKAMA_CODEX_WAKE_EXECUTABLE", str(self.rollout.parent / "missing.exe")),
                ("VALKAMA_NOTIFY", "off"),
            ):
                with mock.patch.dict(self.wake_env, {variable: value}):
                    self.run_watcher(arguments)
            self.assertEqual(self.wake_env["VALKAMA_CODEX_WAKE_EXECUTABLE"], executable)
            self.wake_hook("session-end")
            self.run_watcher(arguments)
        cli.assert_not_called()
        self.assertIn("Unread after cancellation", self.context("user-prompt-submit", X) or "")

    def test_opt_in_file_keeps_older_shared_configuration_readable(self) -> None:
        self.wake_env.pop("VALKAMA_CODEX_WAKE_EXECUTABLE")
        directory = Path(self.wake_env["USERPROFILE"]) / ".valkama"
        directory.mkdir()
        shared = directory / "config.json"
        shared.write_text('{"notify":"on"}', encoding="utf-8")
        sidecar = directory / "codex-wake-executable"
        self.wake_hook("user-prompt-submit", prompt="Wait without opt-in.")
        self.wake_hook("stop", stop_hook_active=False)
        self.spawn.assert_not_called()
        sidecar.write_text(sys.executable + "\n", encoding="utf-8-sig")
        arguments = self.arm()
        self.assertEqual(configuration.read_file(str(shared)), {"notify": "on"})
        self.person(COMMENT, id=self.t5, body="Reply after disabling the watcher.")
        sidecar.unlink()
        with mock.patch.object(subprocess, "run") as cli:
            self.run_watcher(arguments)
        cli.assert_not_called()
        self.assertIn("Reply after disabling", self.context("user-prompt-submit", X) or "")

    def test_unrelated_agent_news_does_not_queue_and_resume_warning_is_preserved(self) -> None:
        arguments = self.arm()
        self.agent(
            "apply_work_item_changes",
            AS_B,
            id=self.t5,
            comment={"body": "Ordinary progress from another agent."},
        )
        with (
            mock.patch("server.hooks.codex_wake.time.monotonic", side_effect=[0, 0, 86401]),
            mock.patch("server.hooks.codex_wake.time.sleep") as wait,
            mock.patch.object(subprocess, "run") as cli,
        ):
            self.run_watcher(arguments)
        wait.assert_called_once()
        cli.assert_not_called()
        with calls.bind(calls.valkama(), "test"):
            requests.ask_sessions(self.conn, self.t5, sessions=[X], prompt=PROMPT, fields=[CHOICE])
        self.conn.commit()
        warning = b"Warning: message was queued, but could not resume thread"
        with mock.patch.object(
            subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stderr=warning)
        ) as cli:
            self.run_watcher(arguments)
            self.run_watcher(arguments)
        cli.assert_called_once()
        spent = next(data for name, data in self.places().items() if name.endswith(".codex-spent"))
        self.assertIn(b"queued-resume-failed", spent)


class TreeTests(CodexHarness):
    def test_a_codex_session_under_the_goal_hears_the_close(self) -> None:
        """K2: a1 of the Claude Code session A closes T1; B holds T2 under the same goal."""

        self.agent("claim_work_item", AS_B, id=self.t2)
        self.settle_codex(B)
        self.close(AS_A1, self.t1)
        answer = self.codex("user-prompt-submit", B)
        assert answer is not None, "B works under the goal and hears where T1 stands"
        told = answer["hookSpecificOutput"]["additionalContext"]
        self.assertIn(f"\n{self.line(self.t1, self.goal)}\n", told)
        self.assertRegex(told, rf"\n- status at \S+ by agent {A1} of session {A}: «done»\n")
        self.assertIsNone(self.codex("user-prompt-submit", B), "once")

    def test_a_codex_orchestrator_hears_its_agent_at_its_next_prompt(self) -> None:
        """K3: x1 claims T5 and closes it in its own calls, `_meta.threadId` naming it."""

        self.agent("claim_work_item", AS_X1, id=self.t5)
        self.settle_codex(X)
        self.agent(
            "apply_work_item_changes",
            AS_X1,
            id=self.t5,
            transition={"state": "done"},
            summary={"done": "Parser rewritten, marker K-3", "next": "Nothing"},
        )
        closed = [
            event["identity"]
            for event in service.get_work_item(self.conn, self.t5)["events"]
            if event["action"] == "transitioned"
        ][-1]
        self.assertEqual((X, X1), (closed["session_id"], closed["agent_id"]), "x1 of session X")
        self.assertIsNone(self.codex("user-prompt-submit", X, X1), "x1's own hook: nothing")
        answer = self.codex("user-prompt-submit", X)
        assert answer is not None
        told = answer["hookSpecificOutput"]["additionalContext"]
        self.assertRegex(told, rf"\n- status at \S+ by your agent {X1}\n")
        self.assertNotIn("marker K-3", told, "one short line that quotes nothing")
        self.assertIn(self.t5, told)

    def test_a_codex_session_outside_the_goal_hears_nothing(self) -> None:
        """K4: C holds U under H; B, under G, is the control that hears the close."""

        self.agent("claim_work_item", AS_C, id=self.u)
        self.agent("claim_work_item", AS_B, id=self.t2)
        self.settle_codex(B, C)
        self.close(AS_A1, self.t1)
        self.assertIsNone(self.codex("user-prompt-submit", C), "C works under H only")
        self.assertIn(self.t1, self.context("user-prompt-submit", B) or "")

    def test_a_codex_notice_fits_its_limit(self) -> None:
        """K7: a person writes 4 000 Cyrillic characters on G."""

        self.agent("claim_work_item", AS_B, id=self.t2)
        self.settle_codex(B)
        self.person(COMMENT, id=self.goal, body="д" * 4000)
        told = self.context("user-prompt-submit", B)
        assert told is not None
        self.assertLessEqual(len(told), 2400)
        self.assertIn("«" + "д" * 1499 + "…»", told, "cut at 1 500, the ellipsis counted")
        self.assertNotIn("д" * 1500, told)
        self.assertTrue(told.endswith(notify.READ_THE_REST), told[-200:])
