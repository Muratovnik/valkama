"""Compatibility samples from the maintained hook contract, all from a fictional project."""

from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from contextlib import closing, redirect_stderr
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest import mock

from server import store
from server.hooks import entry, input_diagnostics, shape, statusline
from server.ops import doctor
from server.telemetry import record_shapes
from server.telemetry.usage_collect import steps_of
from server.telemetry.usage_targets import CLAUDE, CODEX, Target
from tests.usage_fixtures import HOUR, Case, CodexRun, stamp


class ClientSignalsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = str(self.folder / "fiction.sqlite3")
        with closing(store.connect(self.database)):
            pass
        homes = {client: self.folder / client for client in ("claude", "codex")}
        for home in homes.values():
            home.mkdir()
        environment = {
            "VALKAMA_DB": self.database,
            "VALKAMA_NOTIFY": "off",
            "CLAUDE_CONFIG_DIR": str(homes["claude"]),
            "CODEX_HOME": str(homes["codex"]),
        }
        self.enterContext(mock.patch.dict(os.environ, environment))

    def hook(self, client: str, event: str, body: bytes) -> None:
        output = io.BytesIO()
        with redirect_stderr(io.StringIO()):
            self.assertEqual(0, entry.main([client, event], io.BytesIO(body), output))
        self.assertEqual(b"", output.getvalue())

    def checks(self) -> dict:
        return {row["id"]: row for row in doctor._execution_event_checks(self.database)}

    def test_refused_shape_is_visible_without_claiming_activity_or_leaking_input(self) -> None:
        # Running the doctor or replaying a synthetic hook never needs to start a client.
        with mock.patch("subprocess.Popen", side_effect=AssertionError("client or shell launched")):
            before = self.checks()
            # One line for one cause: no client has sent an event.
            self.assertEqual({"hook-last-event"}, set(before))
            self.assertEqual("unknown", before["hook-last-event"]["status"])
            self.hook(
                "codex",
                "notification",
                b'{"hook_event_name":"Notification","session_id":"fiction"}',
            )
            self.hook(
                "claude",
                "pre-compact",
                b'{"hook_event_name":"ChangedSecret","session_id":"private-input"}',
            )
            checks = self.checks()
            self.assertEqual(
                "hook-input-unsupported", checks["hook-input-codex"]["presentation"]["code"]
            )
            self.assertEqual(
                "hook-input-event-mismatch", checks["hook-input-claude"]["presentation"]["code"]
            )
            self.assertNotIn("hook-unobserved-codex", checks)
            self.assertNotIn("private-input", json.dumps(checks))
            self.assertNotIn("ChangedSecret", json.dumps(checks))
            for client in ("claude", "codex"):
                self.hook(
                    client,
                    "pre-compact",
                    b'{"hook_event_name":"PreCompact","session_id":"fiction"}',
                )
            checks = self.checks()
            self.assertNotIn("hook-unobserved-claude", checks)
            self.assertNotIn("hook-unobserved-codex", checks)
            self.assertEqual("ok", checks["hook-last-event"]["status"])
        with closing(store.connect(self.database)) as conn:
            rows = conn.execute("SELECT client,kind FROM execution_events ORDER BY id")
            self.assertEqual(
                [("claude", "compact"), ("codex", "compact")], [tuple(row) for row in rows]
            )

    def test_a_silent_client_is_named_only_where_this_user_has_it(self) -> None:
        self.hook(
            "claude", "pre-compact", b'{"hook_event_name":"PreCompact","session_id":"fiction"}'
        )
        silent = self.checks()["hook-unobserved-codex"]
        self.assertEqual("unknown", silent["status"])
        self.assertEqual({"client": "Codex"}, silent["presentation"]["parameters"])
        (self.folder / "codex").rmdir()
        self.assertNotIn("hook-unobserved-codex", self.checks())

    def test_without_any_client_no_event_is_no_finding(self) -> None:
        for client in ("claude", "codex"):
            (self.folder / client).rmdir()
        self.assertEqual({}, self.checks())

    def test_truncation_and_missing_identity_are_separate_and_other_stores_see_neither(
        self,
    ) -> None:
        self.hook("claude", "pre-compact", b'{"partial":')
        self.assertEqual(
            "hook-input-invalid-json", self.checks()["hook-input-claude"]["presentation"]["code"]
        )
        self.hook(
            "claude", "pre-compact", b'{"hook_event_name":"PreCompact","session":{"id":"fixture"}}'
        )
        self.assertEqual(
            "hook-input-session-id", self.checks()["hook-input-claude"]["presentation"]["code"]
        )
        self.assertIsNone(
            input_diagnostics.recent(str(self.folder / "other.sqlite3"), "claude", 14)
        )
        marker = next(self.folder.glob("*.claude-hook-input"))
        self.assertEqual(b"pre-compact session-id\n", marker.read_bytes())
        old = (datetime.now(UTC) - timedelta(days=15)).timestamp()
        os.utime(marker, (old, old))
        self.assertNotIn("hook-input-claude", self.checks())

    def test_an_unset_journal_differs_from_a_missing_configured_source(self) -> None:
        _, unset = doctor._journal_health([])
        assert unset is not None
        self.assertEqual("source_not_configured", unset["code"])
        _, unavailable = doctor._journal_health([str(self.folder / "missing")])
        assert unavailable is not None
        self.assertEqual("provider_unavailable", unavailable["code"])
        self.assertNotIn(str(self.folder), str(unavailable))
        self.assertEqual(("ready", None), doctor._journal_health([str(self.folder)]))

    def test_journal_field_drift_and_a_truncated_last_row(self) -> None:
        usage = {"input_tokens": 13, "output_tokens": 2}
        claude = {"type": "assistant", "message": {"id": "fiction", "usage": usage}}
        codex = {
            "type": "event_msg",
            "payload": {"type": "token_count", "info": {"total_token_usage": usage}},
        }

        def inputs(target: Target, record: dict) -> list[int]:
            stamped = {"timestamp": "2026-01-01T12:00:00Z", **record}
            lines = [json.dumps(stamped).encode() + b"\n", b'{"cut":']
            steps = steps_of(lines, target, {})
            return [part.tokens["input"] for step in steps for part in step.parts]

        for client, row, changed in (
            (
                CLAUDE,
                claude,
                {"type": "assistant", "message": {"id": "fiction", "new_usage": usage}},
            ),
            (
                CODEX,
                codex,
                {
                    "type": "event_msg",
                    "payload": {"type": "token_count", "info": {"new_usage": usage}},
                },
            ),
        ):
            with self.subTest(client=client):
                target = Target("fiction", "", client, "journal.jsonl")
                self.assertEqual([13], inputs(target, row))
                self.assertEqual([], inputs(target, changed))

    def shapes(self) -> dict:
        rows = [*doctor._shape_checks(self.database), *doctor._shape_facts(self.database)]
        return {row["id"]: row for row in rows}

    def test_an_accepted_input_with_other_fields_is_recorded_and_named(self) -> None:
        whole = {
            "hook_event_name": "SessionEnd",
            "session_id": "fiction",
            "cwd": "C:/fiction",
            "transcript_path": "",
            "reason": "other",
        }
        self.hook("claude", "session-end", json.dumps(whole).encode())
        self.assertEqual({}, self.shapes())
        changed = {**whole, "transcript_file": "private-value", "bad name": 1}
        del changed["transcript_path"]
        self.hook("claude", "session-end", json.dumps(changed).encode())
        found = self.shapes()
        self.assertEqual({"hook-shape-claude-missing", "hook-shape-claude-new"}, set(found))
        lost, added = found["hook-shape-claude-missing"], found["hook-shape-claude-new"]
        # What a client added is told as a fact: it passes nothing and asks for nothing.
        self.assertEqual("warn", lost["status"])
        self.assertNotIn("status", added)
        self.assertEqual(
            {"client": "Claude Code", "version": "—", "names": "session-end: transcript_path"},
            lost["presentation"]["parameters"],
        )
        self.assertEqual(
            "session-end: transcript_file, session-end: unrecognized",
            added["presentation"]["parameters"]["names"],
        )
        self.assertNotIn("private-value", json.dumps(found))
        # The event itself is kept all the same.
        with closing(store.connect(self.database)) as conn:
            (kept,) = conn.execute("SELECT COUNT(*) FROM execution_events").fetchone()
        self.assertEqual(2, kept)

    def test_a_difference_is_written_once_a_day_and_forgotten_after_the_window(self) -> None:
        body = b'{"hook_event_name":"Stop","session_id":"fiction","cwd":"","transcript_path":""}'
        self.hook("codex", "stop", body)
        marker = next(self.folder.glob("*.codex-hook-shape"))
        self.assertRegex(marker.read_text(), r"^stop missing turn_id \d{4}-\d\d-\d\d\n$")
        with mock.patch.object(input_diagnostics.atomic_files, "write") as write:
            self.hook("codex", "stop", body)
        write.assert_not_called()
        marker.write_text("stop missing turn_id 2020-01-01\n")
        self.assertEqual({}, self.shapes())

    def test_a_field_an_update_stopped_reading_is_no_longer_missing(self) -> None:
        # The warning says to update Valkama, so the update has to end it.
        body = b'{"hook_event_name":"SessionEnd","session_id":"fiction","cwd":""}'
        self.hook("claude", "session-end", body)

        def missing() -> str:
            row = self.shapes()["hook-shape-claude-missing"]
            return row["presentation"]["parameters"]["names"]

        self.assertEqual("session-end: reason, session-end: transcript_path", missing())
        with mock.patch.dict(shape._NEEDED_BY_EVENT, {"session-end": ()}):
            self.assertEqual("session-end: transcript_path", missing())

    def test_a_quota_window_of_another_shape_is_named(self) -> None:
        def show(limits: dict) -> dict:
            body = json.dumps({"session_id": "fiction", "rate_limits": limits}).encode()
            with redirect_stderr(io.StringIO()):
                statusline.main([], io.BytesIO(body), io.BytesIO())
            return self.shapes()

        self.assertEqual({}, show({"five_hour": {"used_percentage": 0}, "seven_day": None}))
        found = show({"five_hour": {"fraction": 0}, "one_month": {"used_percentage": 1}})
        self.assertEqual(
            [
                "statusline: rate_limits.five_hour.used_percentage",
                "statusline: rate_limits.one_month",
            ],
            sorted(row["presentation"]["parameters"]["names"] for row in found.values()),
        )

    def test_quota_shape_drift_is_unknown_and_reported_zero_is_measured(self) -> None:
        now = datetime(2026, 1, 1, tzinfo=UTC)
        sample = {"session_id": "fiction", "rate_limits": {"five_hour": {"used_percentage": 0}}}
        reading = statusline.reading(sample, now)
        assert reading is not None
        self.assertEqual(0, reading.windows[0].percent)
        changed = {**sample, "rate_limits": {"five_hour": {"fraction": 0}}}
        self.assertIsNone(statusline.reading(changed, now))


class JournalShapeTests(Case):
    """A journal whose records changed is read as far as it can be, and the doctor says so."""

    def shapes(self) -> dict:
        rows = [*doctor._shape_checks(self.store_path), *doctor._shape_facts(self.store_path)]
        return {row["id"]: row for row in rows}

    def reply(self, at: float, usage: object, **row: object) -> str:
        message = {"id": f"reply-{at}", "model": "made-up", "content": [], "usage": usage}
        return json.dumps(
            {
                "type": "assistant",
                "sessionId": "sess-1",
                "version": "9.9.9",
                "timestamp": stamp(at),
                "message": message,
                **row,
            }
        )

    def test_the_records_the_fixtures_write_are_all_known(self) -> None:
        self.ticks((0, HOUR))
        run = self.session()
        run.prompt(0)
        run.reply(5)
        run.bookkeeping()
        run.end_turn(9)
        self.read()
        self.assertEqual({}, self.shapes())
        self.assertNotIn("shapes", json.loads(self.run_row()["state"]))

    def test_renamed_claude_usage_is_named_with_the_version_across_chunks(self) -> None:
        self.ticks((0, HOUR))
        run = self.session()
        run.prompt(0)
        run.raw(self.reply(5, {"tokens_in": 13, "output_tokens": 2}) + "\n")
        self.read()
        run.raw(json.dumps({"type": "spend-note", "note": "private-value"}) + "\n")
        self.read()
        found = self.shapes()
        self.assertEqual({"record-shape-claude-missing", "record-shape-claude-new"}, set(found))
        lost, added = found["record-shape-claude-missing"], found["record-shape-claude-new"]
        # What a client added is told as a fact: it passes nothing and asks for nothing.
        self.assertEqual("warn", lost["status"])
        self.assertNotIn("status", added)
        self.assertEqual(
            {
                "client": "Claude Code",
                "version": "9.9.9",
                "names": "assistant.message.usage.input_tokens",
            },
            lost["presentation"]["parameters"],
        )
        self.assertEqual(
            "assistant.message.usage.tokens_in, spend-note",
            added["presentation"]["parameters"]["names"],
        )
        self.assertNotIn("private-value", json.dumps(found) + self.run_row()["state"])

    def test_a_claude_reply_without_a_time_or_usage_is_named(self) -> None:
        self.ticks((0, HOUR))
        run = self.session()
        run.prompt(0)
        run.raw(self.reply(5, None, timestamp=None) + "\n")
        self.read()
        self.assertEqual(
            "assistant.message.usage, assistant.timestamp",
            self.shapes()["record-shape-claude-missing"]["presentation"]["parameters"]["names"],
        )

    def test_renamed_codex_usage_is_named_and_an_empty_first_count_is_not(self) -> None:
        path = self.root / "codex" / "rollout-sess-1.jsonl"
        self.session(client="codex", path=path)
        self.ticks((0, HOUR))
        run = CodexRun(path, "sess-1", cli_version="9.9.9")
        run.started(1)
        run._row(2, "event_msg", {"type": "token_count", "info": None})
        run.complete(3)
        self.read()
        self.assertEqual({}, self.shapes())
        run.started(4)
        run._row(5, "event_msg", {"type": "token_count", "info": {"totals": {}}})
        run._row(6, "event_msg", {"type": "usage_update"})
        self.read()
        found = self.shapes()
        self.assertEqual(
            {"client": "Codex", "version": "9.9.9", "names": "token_count.total_token_usage"},
            found["record-shape-codex-missing"]["presentation"]["parameters"],
        )
        self.assertEqual(
            "event_msg.usage_update",
            found["record-shape-codex-new"]["presentation"]["parameters"]["names"],
        )

    def test_a_name_a_later_build_knows_is_no_longer_new(self) -> None:
        self.ticks((0, HOUR))
        run = self.session()
        run.prompt(0)
        run.raw(json.dumps({"type": "spend-note", "timestamp": stamp(5)}) + "\n")
        self.read()
        self.assertIn("record-shape-claude-new", self.shapes())
        known = {**record_shapes.KNOWN, CLAUDE: record_shapes.KNOWN[CLAUDE] | {"spend-note"}}
        with mock.patch.object(record_shapes, "KNOWN", known):
            self.assertEqual({}, self.shapes())
