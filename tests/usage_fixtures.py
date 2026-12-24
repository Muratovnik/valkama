"""Made-up transcripts for the usage tests: every id, time and count here is invented.

`ClaudeRun` and `CodexRun` write records as those clients write them, in the shapes
measured on real files, so a test reads as what happened: a prompt, a reply, a script.
A time is seconds after `START`, and the same `Case` drives the collector over them with
ticks of the test's choosing.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sqlite3
import tempfile
import unittest
import uuid
from compression import zstd
from pathlib import Path
from unittest import mock

from server import store
from server.hooks import ingest
from server.planning import calls
from server.planning import service as planning
from server.telemetry import liveness, usage_collect, usage_store

START = dt.datetime(2030, 3, 4, 9, 0, 0, tzinfo=dt.UTC)
SPACE = "MAIN"
HOUR = 3600
MINUTE = 60


def stamp(seconds: float) -> str:
    moment = START + dt.timedelta(seconds=seconds)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def epoch(seconds: float) -> float:
    return (START + dt.timedelta(seconds=seconds)).timestamp()


def usage(
    *,
    input_tokens: int = 10,
    read: int = 100,
    write_5m: int = 20,
    write_1h: int = 0,
    output: int = 5,
    **more: object,
) -> dict:
    return {
        "input_tokens": input_tokens,
        "cache_read_input_tokens": read,
        "cache_creation_input_tokens": write_5m + write_1h,
        "cache_creation": {
            "ephemeral_5m_input_tokens": write_5m,
            "ephemeral_1h_input_tokens": write_1h,
        },
        "output_tokens": output,
        "service_tier": "standard",
        "inference_geo": "global",
        **more,
    }


#: Two organizations' made-up ids, as `credential_org` names one.
ORG_A = "0a0a0a0a-0000-4000-8000-00000000000a"
ORG_B = "0b0b0b0b-0000-4000-8000-00000000000b"


def advised(adviser: str) -> dict:
    """A request's usage with one advisor call, run by `adviser`."""

    return usage(
        input_tokens=4,
        read=0,
        write_5m=0,
        output=6,
        iterations=[
            {"type": "message", "input_tokens": 4, "output_tokens": 6},
            {"type": "advisor_message", "model": adviser, "input_tokens": 100, "output_tokens": 20},
        ],
    )


def notification(tool: str, task: str, status: str | None, more: str = "") -> str:
    """A notice's text: the ids it names, its status when it has one, then `more`."""

    text = "<task-notification>"
    if task:
        text += f"<task-id>{task}</task-id>"
    if tool:
        text += f"<tool-use-id>{tool}</tool-use-id>"
    if status:
        text += f"<status>{status}</status>"
    return text + more + "</task-notification>"


class ClaudeRun:
    """One transcript being written, a session's or a subagent's."""

    def __init__(self, path: Path, session: str, agent: str = "") -> None:
        self.path = path
        self.session = session
        self.agent = agent
        path.parent.mkdir(parents=True, exist_ok=True)
        self.model = "claude-opus-5-5"
        #: The client every record names in `entrypoint`; None writes no such field.
        self.entrypoint: str | None = None
        self._requests = 0
        # A request id is the client's and unique to the response it names, so two
        # transcripts share one only when one copied the other's records.
        self._request_prefix = f"msg_{session}_{agent}"

    def _write(self, row: dict) -> None:
        # Compact, as the client writes it: what `worth_parsing` skips unparsed is told by
        # these bytes.
        with self.path.open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(json.dumps(row, separators=(",", ":")) + "\n")

    def raw(self, text: str) -> None:
        with self.path.open("a", encoding="utf-8", newline="") as handle:
            handle.write(text)

    def _base(self, at: float, kind: str) -> dict:
        row = {
            "type": kind,
            "timestamp": stamp(at),
            "uuid": str(uuid.uuid4()),
            "sessionId": self.session,
            "parentUuid": None,
            "isSidechain": bool(self.agent),
        }
        if self.agent:
            row["agentId"] = self.agent
        if self.entrypoint is not None:
            row["entrypoint"] = self.entrypoint
        return row

    def credential(self, at: float, organization: str) -> None:
        """The attachment a client writes before a request made for another organization."""

        row = {
            "parentUuid": str(uuid.uuid4()),
            "isSidechain": bool(self.agent),
            "attachment": {"type": "credential_org", "organizationUuid": organization},
            "type": "attachment",
            "timestamp": stamp(at),
            "uuid": str(uuid.uuid4()),
            "sessionId": self.session,
        }
        if self.entrypoint is not None:
            row["entrypoint"] = self.entrypoint
        self._write(row)

    def prompt(
        self, at: float, text: str = "do it", origin: str | None = "human", **more: object
    ) -> None:
        row = self._base(at, "user")
        row["message"] = {"role": "user", "content": text}
        if origin is not None:
            row["origin"] = {"kind": origin}
        self._write({**row, **more})

    def reply(
        self,
        at: float,
        *,
        tools: tuple[tuple[str, str], ...] = (),
        stop: str | None = None,
        request: str | None = None,
        model: str | None = None,
        spent: dict | None = None,
        background: bool = False,
        inputs: dict[str, dict] | None = None,
        **more: object,
    ) -> str:
        """An assistant record; `tools` are (id, name), and `inputs` a call's input by its id.
        A new request unless one is named."""

        if request is None:
            self._requests += 1
            request = f"{self._request_prefix}_{self._requests}"
        content = [
            {
                "type": "tool_use",
                "id": ident,
                "name": name,
                "input": (inputs or {}).get(
                    ident, {"run_in_background": background} if background else {}
                ),
            }
            for ident, name in tools
        ] or [{"type": "text", "text": "done"}]
        row = self._base(at, "assistant")
        row["message"] = {
            "id": request,
            "role": "assistant",
            "model": model or self.model,
            "content": content,
            "stop_reason": stop or ("tool_use" if tools else None),
            "usage": spent if spent is not None else usage(),
        }
        self._write({**row, **more})
        return request

    def end_turn(self, at: float, **options: object) -> str:
        return self.reply(at, stop="end_turn", **options)

    def result(self, at: float, ident: str, **result: object) -> None:
        row = self._base(at, "user")
        row["message"] = {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": ident, "content": "ok"}],
        }
        if result:
            row["toolUseResult"] = result
        self._write(row)

    def background_result(self, at: float, ident: str, task: str) -> None:
        self.result(at, ident, backgroundTaskId=task, stdout="", stderr="")

    def text_result(self, at: float, ident: str, text: str) -> None:
        """A tool call's result as a subagent's transcript writes it: its text and no
        `toolUseResult`."""

        row = self._base(at, "user")
        row["message"] = {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": ident, "content": text}],
        }
        self._write(row)

    def background_text_result(self, at: float, ident: str, task: str) -> None:
        """A background command's start as a subagent's transcript writes it: no
        `toolUseResult`, and the command's id only in the result's text."""

        self.text_result(
            at,
            ident,
            f"Command running in background with ID: {task}. Output is being written to: out",
        )

    def moved_text_result(self, at: float, ident: str, task: str, printed: str = "") -> None:
        """A command moved to the background as it ran, as a subagent's transcript writes
        it: what the command printed, then the client's line naming its id."""

        self.text_result(
            at,
            ident,
            f"{printed}Command was moved to the background (ID: {task}) after running for "
            "180s. Output is being written to: out",
        )

    def task_stop_result(self, at: float, ident: str, task: str, *, in_text: bool) -> None:
        """A TaskStop call's result: in `toolUseResult`, or in the text alone as a
        subagent's transcript writes it."""

        stopped = {
            "message": f"Successfully stopped task: {task} (sleep 600)",
            "task_id": task,
            "task_type": "local_bash",
            "command": "sleep 600",
        }
        if in_text:
            self.text_result(at, ident, json.dumps(stopped, separators=(",", ":")))
            return
        self.result(at, ident, **stopped)

    def agent_launched(self, at: float, ident: str, agent: str) -> None:
        self.result(at, ident, status="async_launched", agentId=agent, isAsync=True)

    def agent_done(self, at: float, ident: str, agent: str) -> None:
        """A foreground subagent call's result, once the subagent it ran has finished."""

        self.result(at, ident, status="completed", agentId=agent)

    def skill(self, at: float, ident: str, name: str, **options: object) -> str:
        """A reply that calls the Skill tool for `name`."""

        return self.reply(at, tools=((ident, "Skill"),), inputs={ident: {"skill": name}}, **options)

    def skill_loaded(self, at: float, ident: str, name: str) -> None:
        """What the client writes when a Skill call runs: the call's result, then the skill's
        body as a message of its own that names the call."""

        self.text_result(at, ident, f"Launching skill: {name}")
        row = self._base(at, "user")
        row["message"] = {
            "role": "user",
            "content": [{"type": "text", "text": "Base directory for this skill: x\n\nbody"}],
        }
        self._write({**row, "isMeta": True, "sourceToolUseID": ident})

    def enqueue(
        self, at: float, *, tool: str = "", task: str = "", status: str | None = "completed"
    ) -> None:
        self._write(
            {
                "type": "queue-operation",
                "operation": "enqueue",
                "timestamp": stamp(at),
                "sessionId": self.session,
                "content": notification(tool, task, status, "<summary>finished</summary>"),
            }
        )

    def queued_notice(
        self, at: float, *, tool: str = "", task: str = "", status: str | None = "completed"
    ) -> None:
        """A notice as a subagent's transcript hands it over: a `queued_command` attachment,
        its keys in the client's order, so its type sits as far into the line as it does."""

        row: dict[str, object] = {"parentUuid": str(uuid.uuid4()), "isSidechain": bool(self.agent)}
        if self.agent:
            row["agentId"] = self.agent
        row |= {
            "attachment": {
                "type": "queued_command",
                "prompt": notification(tool, task, status, "<summary>finished</summary>"),
                "commandMode": "task-notification",
                "origin": {"kind": "task-notification"},
            },
            "type": "attachment",
            "uuid": str(uuid.uuid4()),
            "timestamp": stamp(at),
            "sessionId": self.session,
        }
        self._write(row)

    def notice(
        self, at: float, *, tool: str = "", task: str = "", status: str | None = "completed"
    ) -> None:
        self.prompt(at, notification(tool, task, status), origin="task-notification")

    def wake(self, at: float, message: str = "keepwarm: still running") -> None:
        """A keep-warm wake as each role's transcript hands it over: a subagent's stop hook
        feedback, and a session's asyncRewake notice with its enqueue."""

        if self.agent:
            self.prompt(at, f"Stop hook feedback:\n{message}", origin=None, isMeta=True)
            return
        text = (
            "<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n"
            f'<system-reminder>\nStop hook blocking error from command "Stop": {message}\n'
            "</system-reminder>"
        )
        self._write(
            {
                "type": "queue-operation",
                "operation": "enqueue",
                "timestamp": stamp(at),
                "sessionId": self.session,
                "content": text,
            }
        )
        self.prompt(at, text, origin="task-notification")

    def system(self, at: float, subtype: str) -> None:
        row = self._base(at, "system")
        row["subtype"] = subtype
        self._write(row)

    def bookkeeping(self) -> None:
        """Records with no time, which say nothing about it."""

        self._write({"type": "last-prompt", "sessionId": self.session, "lastPrompt": "secret text"})
        self._write({"type": "mode", "sessionId": self.session, "mode": "default"})
        self._write({"type": "api-request-blob", "sessionId": self.session, "message": "x" * 200})
        self._write(
            {
                "parentUuid": None,
                "isSidechain": False,
                "attachment": {"type": "hook_success", "hookName": "Stop"},
                "type": "attachment",
                "timestamp": stamp(10**7),
                "uuid": str(uuid.uuid4()),
                "sessionId": self.session,
            }
        )


def made(at: float) -> str:
    """The id of a turn made at `at`, of version 7."""

    text = f"{round(epoch(at) * 1000):012x}"
    return f"{text[:8]}-{text[8:]}-7000-8000-000000000001"


class CodexRun:
    """One rollout being written."""

    def __init__(self, path: Path, thread: str, parent: str = "", **meta_fields: str) -> None:
        """`meta_fields` go into the first record as they are, `originator` and
        `creator_account_id` among them."""

        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        meta: dict[str, object] = {
            "id": thread,
            "session_id": parent or thread,
            "timestamp": stamp(0),
            **meta_fields,
        }
        if parent:
            meta["parent_thread_id"] = parent
        self._row(0, "session_meta", meta)
        self._responses = 0
        self._thread = thread

    def meta(self, at: float, thread: str) -> None:
        """Another thread's first record, as a history copied from it brings one."""

        self._row(at, "session_meta", {"id": thread, "timestamp": stamp(at)})

    def compress(self, *, sized: bool = True) -> Path:
        """Compress the rollout in place as Codex does a cold one: `<name>.zst` beside it,
        the plain file gone. `sized=False` writes a stream that declares no size."""

        data = self.path.read_bytes()
        packed = self.path.with_name(self.path.name + ".zst")
        if sized:
            packed.write_bytes(zstd.compress(data))
        else:
            with zstd.ZstdFile(packed, "wb") as out:
                out.write(data)
        self.path.unlink()
        return packed

    def _row(self, at: float, kind: str, payload: dict) -> None:
        row = {"timestamp": stamp(at), "ordinal": 0, "type": kind, "payload": payload}
        with self.path.open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(json.dumps(row) + "\n")

    def settings(
        self,
        at: float,
        model: str = "gpt-6.1-sol",
        tier: str = "default",
        effort: str | None = None,
    ) -> None:
        context = {"model": model, "turn_id": "t"}
        if effort is not None:
            context["effort"] = effort
        self._row(at, "turn_context", context)
        self._row(
            at,
            "event_msg",
            {
                "type": "thread_settings_applied",
                "thread_settings": {"model": model, "service_tier": tier},
            },
        )

    def started(
        self,
        at: float,
        trigger: str = "composer",
        *,
        initiator: str | None = None,
        parent_turn: str | None = None,
        attributed: bool = True,
        turn: str | None = None,
    ) -> None:
        """A turn's start. `initiator` is the path of the agent that started it, which a
        client writes in a child thread whose parent started the turn and leaves null for a
        person's; an older client writes no attribution at all (`attributed=False`)."""

        payload: dict[str, object] = {"type": "task_started"}
        if turn is not None:
            payload["turn_id"] = turn
        if attributed:
            payload["turn_attribution"] = {
                "turn_trigger": trigger,
                "initiating_agent_path": initiator,
                "parent_turn_id": parent_turn,
            }
        self._row(at, "event_msg", payload)

    def complete(self, at: float, *, ran: float | None = None) -> None:
        """A turn's end, with how many seconds the client says the turn ran."""

        payload: dict[str, object] = {"type": "task_complete"}
        if ran is not None:
            payload["duration_ms"] = round(ran * 1000)
        self._row(at, "event_msg", payload)

    def call(self, at: float, ident: str, name: str = "exec") -> None:
        self._row(at, "response_item", {"type": "custom_tool_call", "call_id": ident, "name": name})

    def output(self, at: float, ident: str) -> None:
        self._row(at, "response_item", {"type": "custom_tool_call_output", "call_id": ident})

    def spawned(self, at: float, ident: str, thread: str) -> None:
        """The record of a child thread the call `ident` started, as a turn writes it."""

        item = {"type": "SubAgentActivity", "id": ident, "kind": "started"}
        payload = {
            "type": "item_completed",
            "thread_id": self._thread,
            "turn_id": "turn-1",
            "item": {**item, "agent_thread_id": thread, "agent_path": "/main/worker"},
            "started_at_ms": int(epoch(at) * 1000),
            "completed_at_ms": int(epoch(at) * 1000),
        }
        self._row(at, "event_msg", payload)

    def message(self, at: float, role: str = "assistant", text: str = "") -> None:
        self._row(
            at,
            "response_item",
            {"type": "message", "role": role, "content": [{"type": "input_text", "text": text}]},
        )

    def usage_record(
        self, at: float, *, input_tokens: int, cached: int, output: int, reasoning: int = 0
    ) -> None:
        self._responses += 1
        self._row(
            at,
            "token_usage_record",
            {
                "response_id": f"resp_{self._thread}_{self._responses}",
                "usage": {
                    "input_tokens": input_tokens,
                    "cached_input_tokens": cached,
                    "cache_write_input_tokens": 0,
                    "output_tokens": output,
                    "reasoning_output_tokens": reasoning,
                    "total_tokens": input_tokens + output,
                },
            },
        )

    def token_count(
        self, at: float, cumulative: dict, last: dict | None = None, limits: dict | None = None
    ) -> None:
        payload: dict[str, object] = {
            "type": "token_count",
            "info": {"total_token_usage": cumulative, "last_token_usage": last},
        }
        if limits is not None:
            payload["rate_limits"] = limits
        self._row(at, "event_msg", payload)


class Case(unittest.TestCase):
    """A store of its own, its transcripts in a folder of their own, and one collector."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.store_path = str(self.root / "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.store_path})
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        planning.create_planning_space(self.conn, name="Work", key=SPACE)
        self.conn.commit()
        self.reader = ingest.open_light(self.store_path, store.STORE_SCHEMA_VERSION)
        self.addCleanup(self.reader.close)
        self.reader.execute("PRAGMA busy_timeout = 5000")
        self.collector = usage_collect.Collector(self.reader, self.store_path)
        self.said: list[str] = []

    def item(self, title: str = "Work", **fields: object) -> tuple[str, str]:
        created = planning.create_work_item(self.conn, space=SPACE, title=title, **fields)
        self.conn.commit()
        return str(created["reference"]), str(created["work_item_id"])

    def session(
        self, session: str = "sess-1", client: str = "claude", path: Path | None = None
    ) -> ClaudeRun:
        transcript = path or self.root / "projects" / f"{session}.jsonl"
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES (?, ?, ?, 'active', ?, ?)",
            (session, client, str(transcript), stamp(0), stamp(0)),
        )
        self.conn.commit()
        return ClaudeRun(transcript, session)

    def subagent(self, session: str, agent: str, label: str = "") -> ClaudeRun:
        parent = self.root / "projects" / f"{session}.jsonl"
        path = parent.parent / session / "subagents" / f"agent-{agent}.jsonl"
        self.conn.execute(
            "INSERT INTO sessions(id, client, parent_session_id, agent_id, label, status, started_at,"
            " last_seen) VALUES (?, 'claude', ?, ?, ?, 'active', ?, ?)",
            (f"{session}/{agent}", session, agent, label, stamp(0), stamp(0)),
        )
        self.conn.commit()
        return ClaudeRun(path, session, agent)

    def write(self, session: str, reference: str, at: float, agent: str | None = None) -> None:
        """A confirmed write call that names `reference`, at that moment."""

        identity = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id=session,
            agent_id=agent,
            client="claude",
        )
        with calls.bind(identity, "comment_work_item"):
            planning.comment_work_item(self.conn, reference, "a note")
        self.conn.commit()
        self.conn.execute("DROP TRIGGER IF EXISTS execution_events_append_only_update")
        self.conn.execute(
            "UPDATE execution_events SET received_at = ? WHERE id ="
            " (SELECT MAX(id) FROM execution_events)",
            (stamp(at),),
        )
        self.conn.commit()

    def claim(self, session: str, reference: str, at: float) -> None:
        identity = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id=session,
            client="claude",
        )
        with calls.bind(identity, "claim_work_item"):
            planning.claim_work_item(self.conn, reference)
        self.conn.commit()
        self.conn.execute(
            "UPDATE work_item_events SET created_at = ? WHERE id ="
            " (SELECT MAX(id) FROM work_item_events WHERE action = 'claimed')",
            (stamp(at).replace(".000Z", "Z"),),
        )
        self.conn.commit()

    def ticks(self, *ranges: tuple[float, float]) -> None:
        """A tick each minute across each range, so the intervals are what the case says."""

        for start, end in ranges:
            moment = start
            while moment < end:
                liveness.tick(self.store_path, epoch(moment))
                moment += MINUTE
            liveness.tick(self.store_path, epoch(end))

    def read(self, *, seconds: float = 30.0) -> bool:
        return self.collector.run_pass(self.said.append, seconds)

    def segments(self, session: str = "sess-1", agent: str = "") -> list[sqlite3.Row]:
        self.reader.row_factory = sqlite3.Row
        return self.reader.execute(
            "SELECT * FROM usage_segments WHERE session_id = ? AND agent_id = ? ORDER BY started_at, id",
            (session, agent),
        ).fetchall()

    def parts(self, segment: int) -> list[tuple]:
        """A segment's context parts, each its columns but the segment's id, in order."""

        return sorted(
            (
                tuple(row)[1:]
                for row in self.reader.execute(
                    "SELECT * FROM usage_context_parts WHERE segment_id = ?", (segment,)
                )
            ),
            key=repr,
        )

    def assert_parts_add_up(self) -> None:
        """Every segment with tokens has parts, and they add up to it kind by kind and in
        whole millionths of its cost: the store's own check (`usage_store.PARTS_UNEVEN`)."""

        self.assertEqual(
            [], self.reader.execute(usage_store.PARTS_UNEVEN, {"since": ""}).fetchall()
        )
        self.assertEqual(
            (0,), tuple(self.reader.execute(usage_store.PARTS_MISSING, {"since": ""}).fetchone())
        )

    def run_row(self, session: str = "sess-1", agent: str = "") -> sqlite3.Row:
        return self.reader.execute(
            "SELECT * FROM usage_runs WHERE session_id = ? AND agent_id = ?", (session, agent)
        ).fetchone()

    def left(self, session: str = "sess-1", agent: str = "") -> set[int]:
        """The requests a run met and left to the run that counts each."""

        return {
            int(row[0])
            for row in self.reader.execute(
                "SELECT request FROM usage_yields WHERE run_id ="
                " (SELECT id FROM usage_runs WHERE session_id = ? AND agent_id = ?)",
                (session, agent),
            )
        }

    def assert_yields_hold(self) -> None:
        """No run left a request it counts.

        That every run that left a request is still there is the schema's to hold, not
        this check's: `usage_yields` references `usage_runs` with `ON DELETE CASCADE` and
        the store's connections enforce it, as `test_usage_claims.YieldsFollowTheirRunTests`
        shows.
        """

        self.assertEqual(
            [],
            self.reader.execute(
                "SELECT leaving.run_id, leaving.request FROM usage_yields AS leaving"
                " JOIN usage_requests AS claim"
                " ON claim.request = leaving.request AND claim.run_id = leaving.run_id"
            ).fetchall(),
            "a run both counts and leaves a request",
        )

    def seconds(self, session: str = "sess-1", agent: str = "") -> float:
        return round(sum(float(row["seconds"]) for row in self.segments(session, agent)), 3)

    def tokens(self, column: str, session: str = "sess-1", agent: str = "") -> int | None:
        values = [row[column] for row in self.segments(session, agent) if row[column] is not None]
        return sum(values) if values else None
