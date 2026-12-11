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
from server.hooks import entry, input_diagnostics, statusline
from server.ops import doctor
from server.telemetry.journal import LocalJournalUsageProvider


class ClientSignalsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = str(self.folder / "fiction.sqlite3")
        with closing(store.connect(self.database)):
            pass
        self.enterContext(
            mock.patch.dict(os.environ, {"VALKAMA_DB": self.database, "VALKAMA_NOTIFY": "off"})
        )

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
            self.assertEqual("unknown", before["hook-unobserved-claude"]["status"])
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
            self.assertEqual("unknown", checks["hook-unobserved-codex"]["status"])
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
        for client, row, changed, parser in (
            (
                "claude",
                claude,
                {"type": "assistant", "message": {"id": "fiction", "new_usage": usage}},
                LocalJournalUsageProvider._claude_usage,
            ),
            (
                "codex",
                codex,
                {
                    "type": "event_msg",
                    "payload": {"type": "token_count", "info": {"new_usage": usage}},
                },
                LocalJournalUsageProvider._codex_usage,
            ),
        ):
            with self.subTest(client=client):
                journal = self.folder / (client + ".jsonl")
                journal.write_text(json.dumps(row) + '\n{"cut":', encoding="utf-8")
                observed = parser(journal)
                self.assertTrue(observed["observed"])
                self.assertEqual(13, observed["tokens"]["input_tokens"])
                journal.write_text(json.dumps(changed) + '\n{"cut":', encoding="utf-8")
                self.assertFalse(parser(journal)["observed"])

    def test_quota_shape_drift_is_unknown_and_reported_zero_is_measured(self) -> None:
        now = datetime(2026, 1, 1, tzinfo=UTC)
        sample = {"session_id": "fiction", "rate_limits": {"five_hour": {"used_percentage": 0}}}
        reading = statusline.reading(sample, now)
        assert reading is not None
        self.assertEqual(0, reading.windows[0].percent)
        changed = {**sample, "rate_limits": {"five_hour": {"fraction": 0}}}
        self.assertIsNone(statusline.reading(changed, now))
