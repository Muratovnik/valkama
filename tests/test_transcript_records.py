"""Synthetic client records for the driver's public transcript contract."""

from __future__ import annotations

import json
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

from server.executions.drivers import driver_for

SESSION = "00000000-0000-4000-8000-000000000001"
CHILD = "00000000-0000-4000-8000-000000000002"
OTHER = "00000000-0000-4000-8000-000000000003"
AT = "2026-04-04T22:15:00Z"


def claude(role, content, **fields):
    return {
        "type": role,
        "sessionId": SESSION,
        "timestamp": AT,
        "message": {"role": role, "content": content},
        **fields,
    }


def codex(envelope, **fields):
    return {"type": envelope, "timestamp": AT, "payload": fields}


def rollout(thread):
    return f"rollout-2026-04-04T22-15-00-{thread}.jsonl"


class ClaudeTranscriptTests(unittest.TestCase):
    driver = driver_for("claude")

    def read(self, row, agent=None):
        return self.driver.read_transcript_record(row, session_id=SESSION, agent_id=agent)

    def test_authored_text_and_mixed_blocks_keep_role_and_order(self):
        self.assertEqual(
            self.read(claude("user", "fix the count"))[0],
            {"kind": "user", "text": "fix the count", "at": AT},
        )
        row = claude(
            "assistant",
            [
                {"type": "thinking", "thinking": "private", "signature": "opaque"},
                {"type": "text", "text": "checking"},
                {
                    "type": "tool_use",
                    "name": "Bash",
                    "input": {"command": "wc sample", "env": "secret"},
                },
                {"type": "image", "source": {"data": "private"}},
            ],
        )
        self.assertEqual(
            self.read(row),
            [
                {"kind": "assistant", "text": "checking", "at": AT},
                {
                    "kind": "tool",
                    "name": "Bash",
                    "text": "wc sample",
                    "opening": "wc sample",
                    "at": AT,
                },
            ],
        )

    def test_only_a_reply_that_ended_its_turn_is_final(self):
        def reply(reason, role="assistant", content=None):
            row = claude(role, content or [{"type": "text", "text": "done"}])
            row["message"]["stop_reason"] = reason
            return self.read(row)[0].get("final")

        self.assertTrue(reply("end_turn"))
        self.assertTrue(reply("end_turn", content="done"))
        for reason in ("tool_use", "pause_turn", None):
            self.assertIsNone(reply(reason), reason)
        self.assertIsNone(reply("end_turn", role="user"))

    def test_result_belongs_to_tool_and_only_typed_child_can_be_followed(self):
        parts = [
            {
                "type": "tool_result",
                "tool_use_id": "t1",
                "is_error": True,
                "content": [
                    {"type": "text", "text": "failed"},
                    {"type": "image", "source": {"data": "secret"}},
                ],
            }
        ]
        row = claude("user", parts, toolUseResult={"agentId": "a9b5", "other": "secret"})
        result, child = self.read(row)
        self.assertEqual(
            result,
            {"kind": "result", "text": "failed", "status": "error", "at": AT, "call_id": "t1"},
        )
        self.assertEqual(
            child["child"], {"client": "claude", "session_id": SESSION, "agent_id": "a9b5"}
        )
        row["toolUseResult"]["agentId"] = "../another"
        self.assertEqual(self.read(row), [result])
        self.assertEqual(self.read(claude("user", '{"agentId":"a9b5"}'))[0]["kind"], "user")

    def test_a_tool_the_models_server_ran_has_its_result_in_the_reply(self):
        def answered(content: dict) -> list[dict]:
            part = {"type": "server_tool_use", "id": "s1", "name": "advisor", "input": {}}
            came = {"type": "advisor_tool_result", "tool_use_id": "s1", "content": content}
            return self.read(claude("assistant", [part, came]))

        for content, status in (
            ({"type": "advisor_redacted_result", "encrypted_content": "secret"}, "ok"),
            ({"type": "advisor_tool_result_error", "error_code": "secret"}, "error"),
        ):
            call, result = answered(content)
            self.assertEqual(call["call_id"], "s1")
            self.assertEqual(
                result, {"kind": "result", "status": status, "at": AT, "call_id": "s1"}
            )

    def test_main_fork_and_sibling_content_do_not_mix(self):
        row = claude("assistant", "child reply", agentId="a1", isSidechain=True)
        self.assertEqual(self.driver.transcript_identity(row), (SESSION, "a1"))
        self.assertEqual(self.read(row, "a1")[0]["text"], "child reply")
        self.assertEqual(self.read(row), [])
        self.assertEqual(self.read(row, "a2"), [])
        self.assertEqual(self.read(claude("user", "main"), "a1"), [])
        self.assertEqual(self.read(dict(row, sessionId=OTHER), "a1"), [])
        self.assertEqual(self.read(claude("assistant", "unknown child", isSidechain=True)), [])

    def test_client_metadata_and_mismatched_message_role_stay_private(self):
        for row in [
            claude("user", "private", isMeta=True),
            claude("user", "private", isCompactSummary=True),
            claude("user", "private", origin={"kind": "task-notification"}),
            claude("user", "<system-reminder>private</system-reminder>"),
            claude("user", "private", message={"role": "system", "content": "private"}),
            claude("system", "private"),
            claude("assistant", [{"type": "redacted_thinking", "data": "private"}]),
        ]:
            with self.subTest(row=row):
                self.assertEqual(self.read(row), [])

    def test_filename_and_candidate_require_both_exact_ids(self):
        source = str(Path("project") / f"{SESSION}.jsonl")
        path = self.driver.subagent_transcript_path(source, session_id=SESSION, agent_id="a1")
        if path is None:
            self.fail("missing subagent path")
        self.assertEqual(path, str(Path("project") / SESSION / "subagents" / "agent-a1.jsonl"))
        self.assertTrue(self.driver.transcript_filename(path, session_id=SESSION, agent_id="a1"))
        self.assertFalse(self.driver.transcript_filename(path, session_id=OTHER, agent_id="a1"))
        self.assertFalse(self.driver.transcript_filename(path, session_id=SESSION))
        self.assertIsNone(
            self.driver.subagent_transcript_path(source, session_id=SESSION, agent_id="../x")
        )
        self.assertFalse(self.driver.transcript_filename("renamed.jsonl", session_id=SESSION))

    def test_explicit_flat_paths_can_use_the_full_agent_id(self):
        def matches(path):
            return self.driver.transcript_filename(
                path, session_id=SESSION, agent_id="agent-4", allow_custom=True
            )

        self.assertTrue(matches("agent-4.jsonl"))
        self.assertTrue(matches("agent-agent-4.jsonl"))
        self.assertFalse(matches("agent-other.jsonl"))
        self.assertFalse(matches(f"{OTHER}/subagents/agent-agent-4.jsonl"))
        self.assertFalse(matches(f"{SESSION}/subagents/agent-4.jsonl"))


class CodexTranscriptTests(unittest.TestCase):
    driver = driver_for("codex")

    def read(self, row, agent=None):
        return self.driver.read_transcript_record(row, session_id=SESSION, agent_id=agent)

    def test_header_distinguishes_thread_parent_and_family(self):
        self.assertEqual(
            self.driver.transcript_identity(codex("session_meta", id=SESSION)), (SESSION, None)
        )
        source = {"subagent": {"thread_spawn": {"parent_thread_id": SESSION}}}
        header = codex("session_meta", id=CHILD, session_id=OTHER, source=source)
        self.assertEqual(self.driver.transcript_identity(header), (SESSION, CHILD))
        header["payload"]["parent_thread_id"] = OTHER
        self.assertIsNone(self.driver.transcript_identity(header))
        self.assertIsNone(self.driver.transcript_identity(codex("session_meta", id="../foreign")))
        self.assertEqual(
            self.driver.transcript_identity(
                codex("session_meta", id=CHILD, parent_thread_id=SESSION)
            ),
            (SESSION, CHILD),
        )

    def test_only_authored_user_events_and_response_text_once(self):
        messages = [
            codex(
                "response_item",
                type="message",
                role="user",
                content=[{"type": "input_text", "text": "context or replay"}],
            ),
            codex("event_msg", type="user_message", message="original", images=["private"]),
            codex("event_msg", type="agent_message", message="replay"),
            codex(
                "response_item",
                type="message",
                role="assistant",
                content=[
                    {"type": "output_text", "text": "answer", "logprobs": ["private"]},
                    {"type": "input_image", "image_url": "private"},
                ],
            ),
            codex(
                "response_item", type="reasoning", summary="private", encrypted_content="private"
            ),
            codex(
                "response_item",
                type="message",
                role="developer",
                content=[{"type": "output_text", "text": "private"}],
            ),
        ]
        self.assertEqual(
            [b["text"] for r in messages for b in self.read(r)], ["original", "answer"]
        )
        user = codex(
            "event_msg",
            type="item_completed",
            thread_id=CHILD,
            item={
                "type": "UserMessage",
                "content": [
                    {"type": "text", "text": "next"},
                    {"type": "image", "image_url": "private"},
                ],
            },
        )
        self.assertEqual(self.read(user), [])
        self.assertEqual(self.read(user, CHILD)[0], {"kind": "user", "text": "next", "at": AT})

    def test_only_a_message_of_the_final_phase_is_final(self):
        def said(**phase):
            text = [{"type": "output_text", "text": "done"}]
            row = codex("response_item", type="message", role="assistant", content=text, **phase)
            return self.read(row)[0].get("final")

        self.assertTrue(said(phase="final_answer"))
        self.assertIsNone(said(phase="commentary"))
        self.assertIsNone(said())
        text = [{"type": "Text", "text": "done"}]
        forked = codex(
            "event_msg",
            type="item_completed",
            thread_id=SESSION,
            item={"type": "AgentMessage", "phase": "final_answer", "content": text},
        )
        answer = self.driver.read_transcript_record(forked, session_id=SESSION, thread_only=True)
        self.assertTrue(answer[0]["final"])

    def test_commands_and_results_drop_opaque_fields_and_unconfirmed_status(self):
        command = codex(
            "response_item",
            type="function_call",
            name="exec_command",
            arguments=json.dumps({"cmd": "pwd", "env": "private"}),
            encrypted_content="private",
        )
        reply = codex(
            "response_item",
            type="function_call_output",
            output=[
                {"type": "input_text", "text": "line one"},
                {"type": "input_audio", "audio": "private"},
                {"type": "input_text", "text": "line two"},
            ],
        )
        self.assertEqual(
            self.read(command)[0],
            {"kind": "tool", "text": "pwd", "opening": "pwd", "name": "exec_command", "at": AT},
        )
        self.assertEqual(
            self.read(reply)[0], {"kind": "result", "text": "line one\nline two", "at": AT}
        )
        shell = codex(
            "response_item",
            type="local_shell_call",
            action={"type": "exec", "command": ["printf", "a b"], "env": {"TOKEN": "private"}},
        )
        self.assertEqual(self.read(shell)[0]["text"], "printf 'a b'")
        tool = codex(
            "response_item", type="custom_tool_call", name="apply_patch", input="patch context"
        )
        self.assertEqual(self.read(tool)[0]["text"], "patch context")
        tool["payload"].update(name="exec", input="await listFiles()")
        self.assertEqual(self.read(tool)[0]["text"], "await listFiles()")
        media = codex(
            "response_item", type="custom_tool_call_output", output="see data:image/png;base64,AAAA"
        )
        self.assertNotIn("AAAA", self.read(media)[0]["text"])
        long = codex("response_item", type="function_call_output", output="x" * 160_000)
        result = self.read(long)[0]
        self.assertTrue(result["truncated"])
        self.assertEqual(len(result["text"]), 120 * 1024)

    def test_only_structured_child_relationships_make_links(self):
        event = codex(
            "event_msg",
            type="item_completed",
            thread_id=CHILD,
            item={
                "type": "CollabAgentToolCall",
                "tool": "spawn_agent",
                "status": "completed",
                "sender_thread_id": CHILD,
                "receiver_thread_ids": [OTHER],
                "prompt": "private",
            },
        )
        target = {"client": "codex", "session_id": CHILD, "agent_id": OTHER}
        self.assertEqual(self.read(event, CHILD)[0]["child"], target)
        self.assertEqual(self.read(event), [])
        event["payload"]["item"]["tool"] = "send_message"
        self.assertEqual(self.read(event, CHILD), [])
        forged = codex(
            "response_item", type="function_call_output", output=json.dumps({"agent_id": OTHER})
        )
        self.assertEqual([b["kind"] for b in self.read(forged)], ["result"])
        self.assertEqual(
            self.read(
                codex(
                    "event_msg",
                    type="collab_agent_spawn_end",
                    sender_thread_id=OTHER,
                    new_thread_id=CHILD,
                )
            ),
            [],
        )
        legacy = codex(
            "event_msg", type="sub_agent_activity", kind="started", agent_thread_id=CHILD
        )
        self.assertEqual(self.read(legacy)[0]["child"]["agent_id"], CHILD)

    @patch("server.transcript_roots.read_roots", return_value=())
    def test_native_filename_and_bounded_child_search(self, _roots):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / "2026" / "04" / "04"
            directory.mkdir(parents=True)
            parent = directory / rollout(SESSION)
            parent.touch()
            child = directory / rollout(CHILD)
            Path(str(child) + ".zst").touch()
            child.touch()
            self.assertTrue(
                self.driver.transcript_filename(str(child), session_id=SESSION, agent_id=CHILD)
            )
            self.assertFalse(self.driver.transcript_filename(str(child), session_id=SESSION))
            self.assertFalse(
                self.driver.transcript_filename(
                    str(child) + ".bak", session_id=SESSION, agent_id=CHILD
                )
            )
            self.assertFalse(
                self.driver.transcript_filename(
                    str(child) + ".zst", session_id=SESSION, agent_id=CHILD
                )
            )
            self.assertEqual(
                self.driver.subagent_transcript_path(
                    str(parent), session_id=SESSION, agent_id=CHILD
                ),
                str(child),
            )
            self.assertIsNone(
                self.driver.subagent_transcript_path(
                    str(parent), session_id=SESSION, agent_id="../sibling"
                )
            )
            with patch("server.executions.drivers.codex_transcript._DIRECTORY_LIMIT", 0):
                self.assertIsNone(
                    self.driver.subagent_transcript_path(
                        str(parent), session_id=SESSION, agent_id=CHILD
                    )
                )

    def test_v7_child_found_across_midnight_without_tree_walk(self):
        with tempfile.TemporaryDirectory() as root:
            parent = Path(root) / "2026/03/01" / rollout(SESSION)
            parent.parent.mkdir(parents=True)
            stamp = int(datetime(2026, 4, 3, 23, tzinfo=UTC).timestamp() * 1000)
            prefix = f"{stamp:012x}"
            v7 = f"{prefix[:8]}-{prefix[8:]}-7000-8000-000000000001"
            child = Path(root) / "2026/04/04" / rollout(v7)
            child.parent.mkdir(parents=True)
            child.touch()
            with patch("server.transcript_roots.read_roots", return_value=(str(parent.parent),)):
                self.assertIsNone(
                    self.driver.subagent_transcript_path(
                        str(parent), session_id=SESSION, agent_id=v7
                    )
                )
            with patch("server.transcript_roots.read_roots", return_value=(root,)):
                self.assertEqual(
                    self.driver.subagent_transcript_path(
                        str(parent), session_id=SESSION, agent_id=v7
                    ),
                    str(child),
                )
