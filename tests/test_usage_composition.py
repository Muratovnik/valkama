"""What each transcript record puts into the model's context, as the step parser names it.

Every transcript here is made up: names, paths, ids and texts are invented. Records are
written in the key order the clients write them, because an attachment the parser skips
unparsed is told by the beginning of its line, and its size by its object's bytes there.
"""

from __future__ import annotations

import json
import unittest

from server.telemetry.usage_collect import steps_of
from server.telemetry.usage_sources import (
    ALL_SKILLS,
    ATTACHMENT,
    BASE,
    CALL,
    CLASSES,
    COMPACTION,
    CONTEXT,
    FILE,
    HOOK,
    INSTRUCTIONS,
    LAUNCH,
    LISTING,
    OUTPUT,
    REINSERT,
    REMINDER,
    REPORT,
    RESPONSE,
    RESULT,
    SKILL,
    SUBAGENT,
    SUMMARY,
    TEXT,
    TOOL,
    UNATTRIBUTED,
    UNKNOWN_KIND,
    USER,
    Source,
    SourceMemo,
    subject,
)
from server.telemetry.usage_steps import REPLY, Step, claude_step
from server.telemetry.usage_targets import CLAUDE, CODEX, Target

SESSION = "0c0c0c0c-0000-4000-8000-00000000000c"
OTHER = "0d0d0d0d-0000-4000-8000-00000000000d"
STAMP = "2030-03-04T09:00:00.000Z"


def _line(row: dict) -> bytes:
    return json.dumps(row, separators=(",", ":")).encode()


def _span(attachment: dict) -> int:
    """An attachment's size as the parser reads it: its object's bytes in the line."""

    return len(json.dumps(attachment, separators=(",", ":")).encode())


def _sources(steps: list[Step]) -> list[Source]:
    return [source for step in steps for source in step.sources]


def _keys(sources: list[Source]) -> list[tuple[str, str | None, str | None]]:
    return [(source.klass, source.subject, source.part) for source in sources]


class ClaudeLines:
    """A Claude transcript's lines, with ids made up as they go."""

    def __init__(self, *, subagent: bool = False) -> None:
        self.lines: list[bytes] = []
        self.subagent = subagent
        self._uuid = 0

    def _id(self) -> str:
        self._uuid += 1
        return f"00000000-0000-4000-8000-{self._uuid:012d}"

    def attachment(self, attachment: dict, session: str = SESSION) -> None:
        self.lines.append(
            _line(
                {
                    "parentUuid": self._id(),
                    "isSidechain": self.subagent,
                    "attachment": attachment,
                    "type": "attachment",
                    "uuid": self._id(),
                    "timestamp": STAMP,
                    "rendered": [{"content": "rendered text the parser leaves alone"}],
                    "cwd": "C:/work",
                    "sessionId": session,
                    "version": "2.1.400",
                }
            )
        )

    def record(self, kind: str, message: dict, **fields: object) -> None:
        row = {
            "parentUuid": self._id(),
            "isSidechain": self.subagent,
            "type": kind,
            "message": message,
            "uuid": self._id(),
            "timestamp": STAMP,
            "sessionId": SESSION,
            **fields,
        }
        self.lines.append(_line(row))

    def prompt(self, text: str, **fields: object) -> None:
        self.record("user", {"role": "user", "content": text}, **fields)

    def reply(self, *blocks: dict, request: str = "msg_1") -> None:
        self.record(
            "assistant",
            {
                "id": request,
                "role": "assistant",
                "model": "claude-opus-5-5",
                "content": list(blocks),
                "stop_reason": "tool_use",
                "usage": {"input_tokens": 1, "output_tokens": 1},
            },
        )

    def result(self, ident: str, text: str) -> None:
        self.record(
            "user",
            {
                "role": "user",
                "content": [{"type": "tool_result", "tool_use_id": ident, "content": text}],
            },
        )

    def shape(self, system: list[str], tools: list[dict]) -> None:
        self.lines.append(
            _line(
                {
                    "type": "api-request-shape",
                    "sessionId": SESSION,
                    "shapeHash": "ab" * 32,
                    "timestamp": STAMP,
                    "shape": {
                        "system": [{"type": "text", "text": text} for text in system],
                        "tools": tools,
                    },
                }
            )
        )

    def steps(self) -> list[Step]:
        return steps_of(self.lines, Target(SESSION, "", CLAUDE, "C:/x/main.jsonl"), {})


class CodexLines:
    """A Codex rollout's lines."""

    def __init__(self) -> None:
        self.lines: list[bytes] = []

    def row(self, kind: str, payload: dict) -> None:
        self.lines.append(
            _line({"timestamp": STAMP, "ordinal": 0, "type": kind, "payload": payload})
        )

    def item(self, payload: dict) -> None:
        self.row("response_item", payload)

    def message(self, role: str, *texts: str) -> None:
        content = [{"type": "input_text", "text": text} for text in texts]
        self.item({"type": "message", "role": role, "content": content})

    def call(self, ident: str, code: str, name: str = "exec", **fields: object) -> None:
        self.item(
            {"type": "custom_tool_call", "call_id": ident, "name": name, "input": code, **fields}
        )

    def output(self, ident: str, text: str, item: str = "custom_tool_call_output") -> None:
        self.item(
            {"type": item, "call_id": ident, "output": [{"type": "input_text", "text": text}]}
        )

    def steps(self, memo: SourceMemo | None = None) -> list[Step]:
        return steps_of(self.lines, Target("thread-1", "", CODEX, "C:/x/rollout.jsonl"), {}, memo)


#: A Codex skills listing: two roots, three skills, one with a plugin's prefix.
LISTING_TEXT = (
    "<skills_instructions>\n## Skills\n### Skill roots\n"
    "- `r0` = `D:/kit-root/.codex/skills`\n"
    "- `r1` = `D:/kit-root/.codex/plugins/cache/kit/1.0.0/skills`\n"
    "- alpha: Reads alpha things. (file: r0/alpha/SKILL.md)\n"
    "- kit:beta: Writes beta things. (file: r1/beta/SKILL.md)\n"
    "- gamma: Does gamma. (file: r0/gamma/SKILL.md)\n"
    "</skills_instructions>"
)


class ClaudeCompositionTests(unittest.TestCase):
    def test_client_attachments_do_not_duplicate_system_text_or_invent_hook_context(self) -> None:
        run = ClaudeLines()
        run.attachment({"type": "date", "date": "2026-11-25"})
        run.attachment({"type": "language", "language": "French"})
        run.shape(["The session date is 2026-11-25. Reply in French."], [])
        quiet_hook = {
            "type": "async_hook_response",
            "hookEvent": "Stop",
            "hookName": "test observer",
            "exitCode": 0,
            "processId": "test-process",
            "response": {},
            "stdout": "",
            "stderr": "an internal diagnostic",
        }
        run.attachment(quiet_hook)
        reminder = {"type": "silent_turn_reminder", "text": "Remember the earlier request."}
        run.attachment(reminder)
        critical = {"type": "critical_system_reminder", "text": "An unverified reminder."}
        run.attachment(critical)
        unverified_hook = {**quiet_hook, "response": {"systemMessage": "Possible model context"}}
        run.attachment(unverified_hook)
        run.reply({"type": "text", "text": "done"})

        sources = _sources(run.steps())
        self.assertEqual(
            _keys(sources),
            [
                (BASE, "system", "base"),
                (REMINDER, "silent_turn_reminder", ATTACHMENT),
                (UNATTRIBUTED, UNKNOWN_KIND, None),
                (UNATTRIBUTED, UNKNOWN_KIND, None),
                (OUTPUT, RESPONSE, RESPONSE),
            ],
        )
        self.assertTrue(sources[1].estimated)
        self.assertEqual(
            [source.chars for source in sources[1:4]],
            [_span(reminder), _span(critical), _span(unverified_hook)],
        )

    def test_a_session_names_every_class_its_records_carry(self) -> None:
        run = ClaudeLines()
        run.shape(
            ["You are a made-up agent.", "Be brief."],
            [
                {"name": "Read", "description": "reads", "input_schema": {"type": "object"}},
                {"name": "mcp__desk__open", "description": "opens", "input_schema": {}},
            ],
        )
        global_file = "global rules " * 3
        run.attachment(
            {
                "type": "instructions",
                "files": [
                    {
                        "path": "D:/kit-root/.claude/CLAUDE.md",
                        "type": "User",
                        "content": global_file,
                    },
                    {"path": "C:/work/CLAUDE.md", "type": "Project", "content": "project"},
                    {"path": "C:/work/.claude/rules/style.md", "type": "Project", "content": "r"},
                ],
            }
        )
        environment = {"type": "environment", "snapshot": {"platform": "linux"}}
        run.attachment(environment)
        run.attachment({"type": "prompt_snapshot", "prompt": "not read"})
        run.attachment(
            {
                "type": "hook_success",
                "hookName": "SessionStart:startup",
                "hookEvent": "SessionStart",
                "content": "plain context for the model",
                "stdout": "plain context for the model",
            }
        )
        run.prompt("fix the thing", origin={"kind": "human"})
        run.reply(
            {"type": "thinking", "thinking": "plan"},
            {"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": "C:/a.py"}},
        )
        run.result("t1", "file text")
        run.reply({"type": "tool_use", "id": "t2", "name": "mcp__desk__open", "input": {}})
        run.result("t2", "opened")
        run.reply({"type": "tool_use", "id": "t3", "name": "Skill", "input": {"skill": "kit:beta"}})
        run.result("t3", "Launching skill: kit:beta")
        run.prompt("Base directory for this skill: C:/kit\n\nThe body.", isMeta=True)
        run.lines[-1] = run.lines[-1].replace(
            b'"isMeta":true', b'"isMeta":true,"sourceToolUseID":"t3"'
        )
        run.reply(
            {
                "type": "tool_use",
                "id": "t4",
                "name": "Agent",
                "input": {"subagent_type": "explorer", "prompt": "look"},
            }
        )
        run.result("t4", "the report")
        context = {
            "type": "hook_additional_context",
            "content": ["extra context"],
            "hookName": "UserPromptSubmit",
            "toolUseID": "u1",
            "hookEvent": "UserPromptSubmit",
        }
        run.attachment(context)
        surprise = {"type": "brand_new_kind", "text": "never seen"}
        run.attachment(surprise)
        run.attachment(
            {
                "type": "queued_command",
                "prompt": "and also this",
                "commandMode": "prompt",
            }
        )
        run.prompt("<task-notification><task-id>b1</task-id></task-notification>")
        run.prompt("Summary of the work so far.", isCompactSummary=True)
        run.attachment(
            {
                "type": "invoked_skills",
                "skills": [{"name": "kit:beta", "path": "C:/kit/SKILL.md", "content": "body"}],
            }
        )
        listing = "- alpha: Reads alpha.\n- kit:beta: Writes\n  beta things.\n"
        run.attachment(
            {
                "type": "skill_listing",
                "content": listing,
                "skillCount": 2,
                "isInitial": True,
                "names": ["alpha", "kit:beta"],
            }
        )
        run.attachment({"type": "file", "filename": "C:/a.py", "content": "x"})
        run.reply({"type": "text", "text": "done"}, request="msg_2")

        sources = _sources(run.steps())

        self.assertEqual(
            _keys(sources),
            [
                (BASE, "system", "base"),
                (BASE, "tools:builtin", "base"),
                (BASE, "tools:desk", "base"),
                (INSTRUCTIONS, "global", FILE),
                (INSTRUCTIONS, "project", FILE),
                (INSTRUCTIONS, "rules", FILE),
                (REMINDER, "environment", ATTACHMENT),
                (HOOK, "SessionStart", CONTEXT),
                (USER, TEXT, TEXT),
                (OUTPUT, RESPONSE, RESPONSE),
                (TOOL, "Read", RESULT),
                (OUTPUT, RESPONSE, RESPONSE),
                (TOOL, "mcp:desk/open", RESULT),
                (OUTPUT, RESPONSE, RESPONSE),
                (SKILL, "kit:beta", CALL),
                (SKILL, "kit:beta", CALL),
                (OUTPUT, RESPONSE, RESPONSE),
                (SUBAGENT, "explorer", REPORT),
                (HOOK, "UserPromptSubmit", CONTEXT),
                (UNATTRIBUTED, UNKNOWN_KIND, None),
                (USER, "queued", TEXT),
                (USER, "queued", TEXT),
                (COMPACTION, SUMMARY, SUMMARY),
                (SKILL, "kit:beta", REINSERT),
                (SKILL, ALL_SKILLS, LISTING),
                (REMINDER, "file", ATTACHMENT),
                (OUTPUT, RESPONSE, RESPONSE),
            ],
        )
        by_key = {(source.klass, source.subject, source.part): source for source in sources}
        self.assertEqual(
            by_key[(BASE, "system", "base")].chars,
            len(
                '{"type":"text","text":"You are a made-up agent."},{"type":"text","text":"Be brief."}],'
            ),
        )
        self.assertEqual(by_key[(INSTRUCTIONS, "global", FILE)].chars, len(global_file))
        self.assertEqual(by_key[(REMINDER, "environment", ATTACHMENT)].chars, _span(environment))
        self.assertEqual(by_key[(HOOK, "UserPromptSubmit", CONTEXT)].chars, _span(context))
        self.assertEqual(by_key[(UNATTRIBUTED, UNKNOWN_KIND, None)].chars, _span(surprise))
        self.assertEqual(by_key[(TOOL, "Read", RESULT)].chars, len("file text"))
        self.assertEqual(by_key[(OUTPUT, RESPONSE, RESPONSE)].chars, len("done"))
        listed = by_key[(SKILL, ALL_SKILLS, LISTING)]
        self.assertEqual(listed.chars, len(listing))
        assert listed.listing is not None
        self.assertEqual(
            listed.listing.skills,
            {
                "alpha": len("- alpha: Reads alpha.") + 1,
                "kit:beta": len("- kit:beta: Writes\n  beta things.\n"),
            },
        )
        # Its entries are all of its text, a character each.
        self.assertEqual(listed.chars, sum(listed.listing.skills.values()))
        self.assertFalse(listed.listing.delta)
        self.assertTrue(by_key[(REMINDER, "file", ATTACHMENT)].estimated)
        self.assertFalse(by_key[(REMINDER, "environment", ATTACHMENT)].estimated)
        # Every class but those only Codex records or the split's arithmetic give.
        self.assertEqual({source.klass for source in sources}, CLASSES)

    def test_records_that_are_no_step_hand_their_sources_to_the_next_step(self) -> None:
        run = ClaudeLines()
        run.attachment({"type": "environment", "snapshot": {}})
        run.attachment({"type": "task_status", "status": "running"})
        run.reply({"type": "text", "text": "hi"})
        run.attachment({"type": "future_client_setting", "setting": "new value"})

        memo = SourceMemo()
        steps = steps_of(run.lines, Target(SESSION, "", CLAUDE, "x"), {}, memo)

        self.assertEqual([step.kind for step in steps], [REPLY])
        self.assertEqual(
            _keys(list(steps[0].sources)),
            [
                (REMINDER, "environment", ATTACHMENT),
                (REMINDER, "task_status", ATTACHMENT),
                (OUTPUT, RESPONSE, RESPONSE),
            ],
        )
        # The last record waits for a step the caller has not read yet.
        self.assertEqual(_keys(memo.pending), [(UNATTRIBUTED, UNKNOWN_KIND, None)])

    def test_a_record_of_another_session_puts_nothing_in_this_runs_context(self) -> None:
        run = ClaudeLines()
        run.attachment({"type": "environment", "snapshot": {}}, session=OTHER)
        run.attachment({"type": "environment", "snapshot": {}})
        run.reply({"type": "text", "text": "hi"})

        self.assertEqual(
            _keys(_sources(run.steps())),
            [(REMINDER, "environment", ATTACHMENT), (OUTPUT, RESPONSE, RESPONSE)],
        )

    def test_hook_outputs_that_never_reach_the_model_are_not_sources(self) -> None:
        run = ClaudeLines()
        for event, output in (("SessionStart", '{"hookSpecificOutput": {}}'), ("PreToolUse", "ok")):
            run.attachment(
                {
                    "type": "hook_success",
                    "hookName": event,
                    "hookEvent": event,
                    "content": output,
                    "stdout": output,
                }
            )
        run.attachment({"type": "hook_system_message", "content": "shown to the person"})
        run.reply({"type": "text", "text": "hi"})

        self.assertEqual(_keys(_sources(run.steps())), [(OUTPUT, RESPONSE, RESPONSE)])

    def test_a_subagents_first_prompt_is_its_task_and_a_delta_listing_says_so(self) -> None:
        run = ClaudeLines(subagent=True)
        run.prompt("Find where the parser lives.", parentUuid=None)
        run.attachment(
            {
                "type": "skill_listing",
                "content": "- alpha: Reads alpha.",
                "skillCount": 1,
                "isInitial": False,
                "names": ["alpha"],
            }
        )
        run.prompt("Also check the tests.", origin={"kind": "coordinator"})

        sources = _sources(run.steps())

        self.assertEqual(
            _keys(sources),
            [(SUBAGENT, None, LAUNCH), (SKILL, ALL_SKILLS, LISTING), (SUBAGENT, None, LAUNCH)],
        )
        assert sources[1].listing is not None
        self.assertTrue(sources[1].listing.delta)

    def test_a_record_read_alone_names_its_own_sources(self) -> None:
        row = {
            "type": "user",
            "message": {"role": "user", "content": "hello"},
            "timestamp": STAMP,
            "sessionId": SESSION,
            "origin": {"kind": "human"},
        }

        step = claude_step(row, SESSION)

        assert step is not None
        self.assertEqual(_keys(list(step.sources)), [(USER, TEXT, TEXT)])


class CodexCompositionTests(unittest.TestCase):
    def test_a_rollout_names_every_class_its_records_carry(self) -> None:
        base = "You are a made-up coding agent."
        run = CodexLines()
        run.row("session_meta", {"id": "thread-1", "base_instructions": {"text": base}})
        run.item(
            {
                "type": "additional_tools",
                "role": "developer",
                "tools": [
                    {"type": "namespace", "name": "functions", "tools": [{"name": "exec"}]},
                    {"type": "namespace", "name": "mcp__desk", "tools": [{"name": "open"}]},
                ],
            }
        )
        run.message("developer", base)
        run.message(
            "developer",
            LISTING_TEXT,
            "<permissions instructions>ask</permissions instructions>",
            "<tools>more</tools>",
        )
        run.message(
            "user",
            "# AGENTS.md instructions for C:/work\n\nBe careful.",
            "<environment_context>cwd</environment_context>",
        )
        run.message("user", "Please fix it.")
        run.item({"type": "reasoning", "summary": [{"type": "summary_text", "text": "thinking"}]})
        run.call(
            "c1",
            'tools.exec_command({cmd: "Get-Content D:\\\\kit-root\\\\.codex\\\\skills\\\\alpha\\\\SKILL.md"})',
        )
        run.output("c1", "alpha body")
        run.call(
            "c2",
            "tools.exec_command({cmd: 'cat D:/kit-root/.codex/skills/gamma/SKILL.md "
            "D:/kit-root/.codex/plugins/cache/kit/1.0.0/skills/beta/SKILL.md'})",
        )
        run.output("c2", "x" * 11)
        run.call("c3", "await tools.mcp__desk__open({}); await tools.exec_command({cmd: 'ls'})")
        run.output("c3", "y" * 10)
        run.call("c4", "await tools.mcp__desk__open({})")
        run.output("c4", "z" * 4)
        run.item(
            {
                "type": "function_call",
                "call_id": "c5",
                "name": "close",
                "namespace": "mcp__desk",
                "arguments": "{}",
            }
        )
        run.output("c5", "closed", item="function_call_output")
        run.call(
            "c6",
            "tools.exec_command({cmd: 'Set-Content D:/kit-root/.codex/skills/alpha/SKILL.md x'})",
        )
        run.output("c6", "written")
        run.item(
            {
                "type": "agent_message",
                "author": "/main/worker_1",
                "recipient": "/main",
                "content": [{"type": "input_text", "text": "report"}],
            }
        )
        run.item(
            {
                "type": "agent_message",
                "author": "/main",
                "recipient": "/main/worker_1",
                "content": [{"type": "input_text", "text": "task"}],
            }
        )
        run.message("user", '<hook_prompt hook_run_id="h">keep going</hook_prompt>')
        run.message("user", "<skill>\n<name>alpha</name>\nbody</skill>")
        run.message("assistant", "All done.")
        run.row(
            "compacted",
            {
                "message": "",
                "replacement_history": [
                    {
                        "type": "message",
                        "role": "developer",
                        "content": [
                            {
                                "type": "input_text",
                                "text": "<collaboration_mode>x</collaboration_mode>",
                            }
                        ],
                    }
                ],
            },
        )
        run.row("event_msg", {"type": "task_complete"})

        memo = SourceMemo()
        sources = _sources(run.steps(memo))

        self.assertEqual(
            _keys(sources),
            [
                (BASE, "system", "base"),
                (BASE, "tools:builtin", "base"),
                (BASE, "tools:desk", "base"),
                (SKILL, ALL_SKILLS, LISTING),
                (REMINDER, "permissions", ATTACHMENT),
                (BASE, "tools:builtin", "base"),
                (INSTRUCTIONS, "project", FILE),
                (REMINDER, "environment_context", ATTACHMENT),
                (USER, TEXT, TEXT),
                (OUTPUT, RESPONSE, RESPONSE),
                (OUTPUT, RESPONSE, RESPONSE),
                (SKILL, "alpha", CALL),
                (OUTPUT, RESPONSE, RESPONSE),
                (SKILL, "gamma", CALL),
                (SKILL, "kit:beta", CALL),
                (OUTPUT, RESPONSE, RESPONSE),
                (TOOL, "mcp:desk/open", RESULT),
                (TOOL, "exec", RESULT),
                (OUTPUT, RESPONSE, RESPONSE),
                (TOOL, "mcp:desk/open", RESULT),
                (OUTPUT, RESPONSE, RESPONSE),
                (TOOL, "mcp:desk/close", RESULT),
                (OUTPUT, RESPONSE, RESPONSE),
                (TOOL, "exec", RESULT),
                (SUBAGENT, None, REPORT),
                (SUBAGENT, None, LAUNCH),
                (HOOK, "Stop", CONTEXT),
                (SKILL, "alpha", CALL),
                (OUTPUT, RESPONSE, RESPONSE),
                (COMPACTION, SUMMARY, SUMMARY),
                (REMINDER, "collaboration_mode", ATTACHMENT),
            ],
        )
        self.assertEqual(sources[0].chars, len(base))
        listing = sources[3].listing
        assert listing is not None
        self.assertEqual(
            listing.skills,
            {
                "alpha": len("- alpha: Reads alpha things. (file: r0/alpha/SKILL.md)") + 1,
                "kit:beta": len("- kit:beta: Writes beta things. (file: r1/beta/SKILL.md)") + 1,
                "gamma": len("- gamma: Does gamma. (file: r0/gamma/SKILL.md)") + 1,
            },
        )
        # One call naming two skills, and one calling a tool beside a command, share their
        # output equally and say the shares are estimated; a call naming one is not.
        self.assertEqual([(s.chars, s.estimated) for s in sources[13:15]], [(6, True), (5, True)])
        self.assertEqual([(s.chars, s.estimated) for s in sources[16:18]], [(5, True), (5, True)])
        self.assertEqual((sources[19].chars, sources[19].estimated), (4, False))
        self.assertEqual((sources[11].chars, sources[11].estimated), (len("alpha body"), False))
        summary = sources[29]
        self.assertEqual((summary.chars, summary.estimated), (0, True))
        # Every class a rollout's records can carry: an unattributed source only comes
        # from the split of growth no record explains, which no record names.
        self.assertEqual({source.klass for source in sources}, CLASSES - {UNATTRIBUTED})

    def test_the_memo_keeps_no_path_of_a_listed_skill(self) -> None:
        run = CodexLines()
        run.message("developer", LISTING_TEXT)
        memo = SourceMemo()

        run.steps(memo)

        self.assertEqual(sorted(memo.skills.values()), ["alpha", "gamma", "kit:beta"])
        for key in memo.skills:
            self.assertRegex(key, r"\A[0-9a-f]{16}\Z")

    def test_every_subject_is_a_short_plain_word(self) -> None:
        run = CodexLines()
        run.message("user", "<weird tag>text</weird tag>", "<a b c d>")
        run.call("c1", "x", name="has spaces in it")
        run.output("c1", "out")

        sources = _sources(run.steps())

        self.assertEqual(len(sources), 4)
        for source in sources:
            self.assertIn(source.klass, CLASSES)
            if source.subject is not None:
                self.assertEqual(subject(source.subject), source.subject)
        self.assertEqual(sources[3].subject, None)


if __name__ == "__main__":
    unittest.main()
