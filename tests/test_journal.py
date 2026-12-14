"""Pure/temp-store checks for the read-only analytics projection."""

from __future__ import annotations

import json
import os
import pathlib
import tempfile
import time
import unittest
from compression import zstd
from unittest import mock

from server.telemetry import journal as analytics


class JournalTests(unittest.TestCase):
    def _write_codex_journal(self, path: str, session_id: str, input_tokens: int = 2) -> None:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(
                json.dumps(
                    {
                        "type": "session_meta",
                        "payload": {"id": session_id},
                    }
                )
                + "\n"
            )
            handle.write(
                json.dumps(
                    {
                        "timestamp": "2026-01-01T00:00:00Z",
                        "type": "event_msg",
                        "payload": {
                            "token_count": {
                                "total_token_usage": {
                                    "input_tokens": input_tokens,
                                    "output_tokens": 1,
                                }
                            }
                        },
                    }
                )
                + "\n"
            )

    def test_local_usage_dedupes_codex_cumulative_and_claude_message_ids(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            codex = os.path.join(directory, "rollout-codex.jsonl")
            with open(codex, "w", encoding="utf-8") as handle:
                handle.write(
                    json.dumps(
                        {
                            "session_id": "codex",
                            "type": "event_msg",
                            "payload": {
                                "token_count": {
                                    "total_token_usage": {"input_tokens": 2, "output_tokens": 1}
                                }
                            },
                        }
                    )
                    + "\n"
                )
                handle.write(
                    json.dumps(
                        {
                            "session_id": "codex",
                            "type": "event_msg",
                            "payload": {
                                "token_count": {
                                    "total_token_usage": {"input_tokens": 5, "output_tokens": 3}
                                }
                            },
                        }
                    )
                    + "\n"
                )
            usage = analytics.LocalJournalUsageProvider(codex_roots=[codex]).usage_for_session(
                "codex", "codex"
            )
            self.assertEqual({"input_tokens": 5, "output_tokens": 3}, usage["tokens"])

            claude = os.path.join(directory, "claude.jsonl")
            with open(claude, "w", encoding="utf-8") as handle:
                handle.writelines(
                    json.dumps(
                        {
                            "type": "assistant",
                            "message": {
                                "id": "m1",
                                "model": "x",
                                "usage": {"input_tokens": count},
                            },
                            "cost_usd": count / 2,
                        }
                    )
                    + "\n"
                    for count in (2, 4)
                )
                handle.write(
                    json.dumps(
                        {
                            "type": "assistant",
                            "message": {"id": "m2", "model": "x", "usage": {"input_tokens": 3}},
                            "cost_usd": 3,
                        }
                    )
                    + "\n"
                )
            usage = analytics.LocalJournalUsageProvider(claude_roots=[claude]).usage_for_session(
                "claude", "claude"
            )
            self.assertEqual(7, usage["tokens"]["input_tokens"])
            self.assertIsNone(usage["cost"])
            self.assertEqual("unknown", usage["cost_quality"])

    def test_codex_token_counts_are_read_where_a_rollout_puts_them(self) -> None:
        """A rollout carries the counters under `info` of a `token_count` event, not by that name."""

        with tempfile.TemporaryDirectory() as directory:
            rollout = os.path.join(directory, "rollout.jsonl")
            with open(rollout, "w", encoding="utf-8", newline="\n") as handle:
                for stamp, total in (
                    ("2026-01-01T00:00:00Z", {"input_tokens": 10, "output_tokens": 1}),
                    ("2026-01-01T00:00:05Z", {"input_tokens": 25, "output_tokens": 4}),
                ):
                    handle.write(
                        json.dumps(
                            {
                                "timestamp": stamp,
                                "type": "event_msg",
                                "payload": {
                                    "type": "token_count",
                                    "info": {"total_token_usage": total},
                                },
                            }
                        )
                        + "\n"
                    )
                # What a client writes before its first response: no counters yet.
                handle.write(
                    json.dumps(
                        {
                            "timestamp": "2026-01-01T00:00:06Z",
                            "type": "event_msg",
                            "payload": {"type": "token_count", "info": None},
                        }
                    )
                    + "\n"
                )
            read = analytics.LocalJournalUsageProvider._codex_usage(pathlib.Path(rollout))
        self.assertTrue(read["observed"])
        self.assertEqual({"input_tokens": 25, "output_tokens": 4}, read["tokens"])

    def test_codex_rollout_session_meta_identity_is_exact_and_observed(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            session_id = "123e4567-e89b-12d3-a456-426614174000"
            rollout = os.path.join(
                directory,
                f"rollout-2026-08-07T00-46-21-{session_id}.jsonl",
            )
            with open(rollout, "w", encoding="utf-8") as handle:
                handle.write(
                    json.dumps(
                        {
                            "type": "session_meta",
                            "payload": {"id": session_id.upper(), "cwd": directory},
                        }
                    )
                    + "\n"
                )
                handle.write(
                    json.dumps(
                        {
                            "type": "event_msg",
                            "payload": {
                                "token_count": {
                                    "total_token_usage": {"input_tokens": 11, "output_tokens": 7}
                                }
                            },
                        }
                    )
                    + "\n"
                )
            stamp = os.stat(directory).st_mtime_ns
            usage = analytics.LocalJournalUsageProvider(
                codex_roots=[directory],
            ).usage_for_session(session_id, "codex")
            self.assertTrue(usage["observed"])
            self.assertEqual({"input_tokens": 11, "output_tokens": 7}, usage["tokens"])
            self.assertEqual("local_journal", usage["source"])
            self.assertEqual("derived/internal", usage["quality"])
            # Codex compresses a cold rollout beside it and then removes the plain one.
            with open(rollout, "rb") as handle:
                packed = zstd.compress(handle.read())
            with open(rollout + ".zst", "wb") as handle:
                handle.write(packed)
            # A rename or removal can share the timestamp of the last directory scan.
            os.utime(directory, ns=(stamp, stamp))
            both = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            self.assertEqual(usage["tokens"], both.usage_for_session(session_id, "codex")["tokens"])
            os.remove(rollout)
            os.utime(directory, ns=(stamp, stamp))
            for path in (None, rollout):
                with self.subTest(path=path):
                    packed_usage = analytics.LocalJournalUsageProvider(
                        codex_roots=[directory]
                    ).usage_for_session(session_id, "codex", path)
                    self.assertTrue(packed_usage["observed"])
                    self.assertEqual(usage["tokens"], packed_usage["tokens"])

    def test_reopened_rollout_rechecks_the_current_session_with_a_cached_directory(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            plain = pathlib.Path(directory) / "rollout-sample.jsonl"
            self._write_codex_journal(str(plain), "cold-session")
            packed = plain.with_suffix(".jsonl.zst")
            packed.write_bytes(zstd.compress(plain.read_bytes()))
            plain.unlink()
            stamp = os.stat(directory).st_mtime_ns
            provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            self.assertTrue(provider.usage_for_session("cold-session", "codex")["observed"])

            self._write_codex_journal(str(plain), "different-session", input_tokens=31)
            os.utime(directory, ns=(stamp, stamp))
            for path in (None, str(packed)):
                with self.subTest(path=path):
                    self.assertFalse(
                        provider.usage_for_session("cold-session", "codex", path)["observed"]
                    )
                    reopened = provider.usage_for_session("different-session", "codex", path)
                    self.assertEqual(31, reopened["tokens"]["input_tokens"])

            with (
                mock.patch.dict(
                    os.environ, {"VALKAMA_TRANSCRIPT_ROOTS": str(plain.parent / "other")}
                ),
                mock.patch.object(
                    analytics.rollouts, "open_text", wraps=analytics.rollouts.open_text
                ) as opened,
            ):
                for path in (None, str(packed)):
                    self.assertFalse(
                        provider.usage_for_session("different-session", "codex", path)["observed"]
                    )
                opened.assert_not_called()

            only_packed = analytics.LocalJournalUsageProvider(codex_roots=[str(packed)])
            for path in (None, str(packed)):
                with self.subTest(single_file=path):
                    self.assertFalse(
                        only_packed.usage_for_session("different-session", "codex", path)[
                            "observed"
                        ]
                    )
                    original = only_packed.usage_for_session("cold-session", "codex", path)
                    self.assertEqual(2, original["tokens"]["input_tokens"])

    def test_journal_alias_does_not_hide_an_ambiguous_session(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            first, second = (
                pathlib.Path(directory).resolve() / f"{name}.jsonl" for name in ("one", "two")
            )
            for candidate in (first, second):
                self._write_codex_journal(str(candidate), "shared")
            provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            # An alias named shared.jsonl points to one.jsonl. The index stores resolved files.
            index = {"shared": [first], "one": [first], "two": [second]}
            with mock.patch.object(provider, "_index", return_value=index):
                self.assertFalse(provider.usage_for_session("shared", "codex")["observed"])

    def test_ambiguous_journal_match_stays_unknown(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            first = os.path.join(directory, "one", "session.jsonl")
            second = os.path.join(directory, "two", "session.jsonl")
            os.makedirs(os.path.dirname(first))
            os.makedirs(os.path.dirname(second))
            for path in (first, second):
                with open(path, "w", encoding="utf-8") as handle:
                    handle.write(
                        json.dumps(
                            {
                                "session_id": "shared",
                                "type": "event_msg",
                                "payload": {
                                    "token_count": {"total_token_usage": {"input_tokens": 1}}
                                },
                            }
                        )
                        + "\n"
                    )
            usage = analytics.LocalJournalUsageProvider(codex_roots=[directory]).usage_for_session(
                "shared", "codex"
            )
            self.assertFalse(usage["observed"])
            self.assertIsNone(usage["tokens"])

    def test_codex_daily_deltas_are_positive_and_reset_is_unknown(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "codex.jsonl")
            rows = [
                {
                    "timestamp": "2026-01-01T00:00:00Z",
                    "payload": {
                        "token_count": {
                            "total_token_usage": {"input_tokens": 2, "output_tokens": 1}
                        }
                    },
                },
                {
                    "timestamp": "2026-01-01T01:00:00Z",
                    "payload": {
                        "token_count": {
                            "total_token_usage": {"input_tokens": 5, "output_tokens": 3}
                        }
                    },
                },
                {
                    "timestamp": "2026-01-02T00:00:00Z",
                    "payload": {
                        "token_count": {
                            "total_token_usage": {"input_tokens": 1, "output_tokens": 1}
                        }
                    },
                },
                {
                    "timestamp": "2026-01-02T01:00:00Z",
                    "payload": {
                        "token_count": {
                            "total_token_usage": {"input_tokens": 4, "output_tokens": 2}
                        }
                    },
                },
                {
                    "timestamp": "2026-01-03T00:00:00Z",
                    "payload": {
                        "token_count": {
                            "total_token_usage": {"input_tokens": 9, "output_tokens": 5}
                        }
                    },
                },
            ]
            with open(path, "w", encoding="utf-8") as handle:
                handle.writelines(json.dumps(row) + "\n" for row in rows)
            usage = analytics.LocalJournalUsageProvider(codex_roots=[path]).usage_for_session(
                "codex", "codex", as_of="2026-01-02T12:00:00Z"
            )
            by_day = {row["date"]: row for row in usage["daily"]}
            self.assertEqual(
                {"input_tokens": 3, "output_tokens": 2}, by_day["2026-01-01"]["tokens"]
            )
            self.assertTrue(by_day["2026-01-01"]["unknown"])
            self.assertTrue(by_day["2026-01-02"]["unknown"])
            self.assertNotIn("2026-01-03", by_day)
            self.assertTrue(usage["daily_unknown"])

    def test_claude_daily_series_dedupes_message_ids_and_marks_cost_unknown(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "claude.jsonl")
            rows = [
                {
                    "timestamp": "2026-01-01T00:00:00Z",
                    "type": "assistant",
                    "message": {"id": "m1", "model": "x", "usage": {"input_tokens": 2}},
                    "cost_usd": 1,
                },
                {
                    "timestamp": "2026-01-01T00:01:00Z",
                    "type": "assistant",
                    "message": {"id": "m1", "model": "x", "usage": {"input_tokens": 4}},
                    "cost_usd": 2,
                },
                {
                    "timestamp": "2026-01-02T00:00:00Z",
                    "type": "assistant",
                    "message": {"id": "m2", "model": "x", "usage": {"input_tokens": 3}},
                    "cost_usd": 3,
                },
            ]
            with open(path, "w", encoding="utf-8") as handle:
                handle.writelines(json.dumps(row) + "\n" for row in rows)
            usage = analytics.LocalJournalUsageProvider(claude_roots=[path]).usage_for_session(
                "claude", "claude"
            )
            self.assertEqual(7, usage["tokens"]["input_tokens"])
            self.assertIsNone(usage["cost"])
            self.assertTrue({row["date"]: row for row in usage["daily"]}["2026-01-01"]["unknown"])

    def test_replacement_with_identical_size_and_time_invalidates_the_cached_usage(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "journal.jsonl"
            new = path.with_suffix(".tmp")
            self._write_codex_journal(str(path), "thread", input_tokens=2)
            provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            first = provider.usage_for_session("thread", "codex", str(path))
            previous = path.stat()
            self._write_codex_journal(str(new), "thread", input_tokens=7)
            self.assertEqual(previous.st_size, new.stat().st_size)
            os.utime(new, ns=(previous.st_atime_ns, previous.st_mtime_ns))
            new.replace(path)
            later = provider.usage_for_session("thread", "codex", str(path))
            self.assertEqual(2, first["tokens"]["input_tokens"])
            self.assertEqual(7, later["tokens"]["input_tokens"])

    def test_an_index_hit_and_a_supplied_path_both_obey_narrowed_bounds(self) -> None:
        with tempfile.TemporaryDirectory() as directory, tempfile.TemporaryDirectory() as other:
            path = os.path.join(directory, "thread.jsonl")
            self._write_codex_journal(path, "thread")
            provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            self.assertTrue(provider.usage_for_session("thread", "codex")["observed"])
            with mock.patch.dict(os.environ, {"VALKAMA_TRANSCRIPT_ROOTS": other}):
                for given in (None, path):
                    self.assertFalse(
                        provider.usage_for_session("thread", "codex", given)["observed"]
                    )

    def test_neither_the_index_nor_a_compressed_alternative_may_leave_a_root(self) -> None:
        with tempfile.TemporaryDirectory() as directory, tempfile.TemporaryDirectory() as other:
            external = pathlib.Path(other) / "thread.jsonl"
            self._write_codex_journal(str(external), "thread")
            local = pathlib.Path(directory) / external.name
            try:
                local.symlink_to(external)
            except OSError as error:
                self.skipTest(str(error))
            provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            with mock.patch.object(
                analytics.rollouts, "open_text", wraps=analytics.rollouts.open_text
            ) as opened:
                with self.subTest("indexed"):
                    self.assertFalse(provider.usage_for_session("thread", "codex")["observed"])
                local.unlink()
                compressed = external.with_suffix(".jsonl.zst")
                compressed.write_bytes(zstd.compress(external.read_bytes()))
                local.with_suffix(".jsonl.zst").symlink_to(compressed)
                self.assertFalse(
                    provider.usage_for_session("thread", "codex", str(local))["observed"]
                )
                opened.assert_not_called()

    def test_repeated_identity_projection_does_not_rescan_jsonl(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "journal.jsonl")
            self._write_codex_journal(path, "session-one")
            provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            original = analytics.LocalJournalUsageProvider._identity_values_uncached
            calls: list[str] = []

            def counted(cls, candidate: pathlib.Path):
                calls.append(str(candidate))
                return original.__func__(cls, candidate)

            with mock.patch.object(
                analytics.LocalJournalUsageProvider,
                "_identity_values_uncached",
                classmethod(counted),
            ):
                first = provider.usage_for_session("session-one", "codex")
                second = provider.usage_for_session("session-one", "codex")
            self.assertTrue(first["observed"])
            self.assertEqual(first["tokens"], second["tokens"])
            self.assertEqual(1, len(calls))

    def test_one_journal_stat_change_invalidates_only_that_identity_record(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            first_path = os.path.join(directory, "first.jsonl")
            second_path = os.path.join(directory, "second.jsonl")
            self._write_codex_journal(first_path, "session-one")
            self._write_codex_journal(second_path, "session-two")
            provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
            original = analytics.LocalJournalUsageProvider._identity_values_uncached
            calls: list[str] = []

            def counted(cls, candidate: pathlib.Path):
                calls.append(str(candidate))
                return original.__func__(cls, candidate)

            with mock.patch.object(
                analytics.LocalJournalUsageProvider,
                "_identity_values_uncached",
                classmethod(counted),
            ):
                provider.usage_for_session("session-one", "codex")
                provider.usage_for_session("session-two", "codex")
                calls.clear()
                with open(first_path, "a", encoding="utf-8") as handle:
                    handle.write("{}\n")
                os.utime(first_path, ns=(time.time_ns(), time.time_ns()))
                fresh_provider = analytics.LocalJournalUsageProvider(codex_roots=[directory])
                fresh_provider.usage_for_session("session-one", "codex")
                fresh_provider.usage_for_session("session-two", "codex")
            self.assertEqual([os.path.realpath(first_path)], calls)

    def test_nested_journal_changes_invalidate_index_without_rescanning_unrelated_roots(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory) / "journals"
            nested = root / "nested"
            nested.mkdir(parents=True)
            first_path = nested / "first.jsonl"
            self._write_codex_journal(str(first_path), "session-one")
            provider = analytics.LocalJournalUsageProvider(codex_roots=[str(root)])
            self.assertTrue(provider.usage_for_session("session-one", "codex")["observed"])

            second_path = nested / "second.jsonl"
            self._write_codex_journal(str(second_path), "session-two")
            self.assertTrue(provider.usage_for_session("session-two", "codex")["observed"])

            first_path.unlink()
            self.assertFalse(provider.usage_for_session("session-one", "codex")["observed"])

    def test_fresh_provider_discovers_a_direct_journal_root_created_after_empty_index(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            journal = pathlib.Path(directory) / "late-session.jsonl"
            first = analytics.LocalJournalUsageProvider(codex_roots=[str(journal)])
            self.assertFalse(first.usage_for_session("late-session", "codex")["observed"])

            self._write_codex_journal(str(journal), "late-session")
            fresh = analytics.LocalJournalUsageProvider(codex_roots=[str(journal)])
            self.assertTrue(fresh.usage_for_session("late-session", "codex")["observed"])


if __name__ == "__main__":
    unittest.main()
