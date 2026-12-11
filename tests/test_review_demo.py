"""The review exercise never opens the configured store."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tests.review_demo import exercise, preview


class ExerciseTests(unittest.TestCase):
    def test_two_runs_and_an_untouched_working_store(self) -> None:
        with tempfile.TemporaryDirectory() as home:
            sentinel = Path(home) / "live.sqlite3"
            sentinel.write_bytes(b"unrelated content")
            with patch.dict(os.environ, {"VALKAMA_DB": str(sentinel)}):
                with exercise() as conn:
                    first = preview(conn)
                    db = Path(os.environ["VALKAMA_DB"])
                    self.assertNotEqual(db, sentinel)
                self.assertFalse(db.exists())
                self.assertEqual(os.environ["VALKAMA_DB"], str(sentinel))
                with exercise() as conn:
                    self.assertEqual(first, preview(conn))
                self.assertEqual(sentinel.read_bytes(), b"unrelated content")
                self.assertEqual(list(Path(home).iterdir()), [sentinel])
        self.assertTrue(first[0]["pending"])
        self.assertEqual(first[1]["waits_for"], ["DEMO-1"])
        self.assertEqual(first[2]["state"], "review")
        self.assertTrue(first[2]["pending"])
        self.assertEqual(first[3]["state"], "ready")
        self.assertIn("last letter", first[3]["feedback"][0])
