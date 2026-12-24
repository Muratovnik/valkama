"""The transcript archive: the copy an ended session leaves, how long it stays, and what it never does.

Every transcript here is synthetic, written by the test into its own temporary
directory. The expectations come from the archive rules: a copy is named by its
content, its row records the source path and the sha256 the test computes
itself, a copy that does not fit the hook is owed until a sweep makes it, and
retention lets a copy go only when no open item refers to the session and 90
days have passed since the later of the session's last sign of life and the
newest terminal transition of an item that refers to it.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from collections.abc import Callable
from compression import zstd
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import file_compression, housekeeping, store, store_lock, transcripts
from server.hooks import ingest, normalize, spool
from server.planning import service as planning

SESSION = "6f1c2a8e-0000-4000-8000-0000000000aa"
OTHER = "7a2d3b9f-0000-4000-8000-0000000000bb"
AGENT = "a1b2c3"
LAST_SEEN = "2026-01-01T00:00:00Z"
#: Exactly 90 days after `LAST_SEEN`, and one second short of it.
BOUNDARY = "2026-04-01T00:00:00Z"
BEFORE_BOUNDARY = "2026-03-31T23:59:59Z"
#: When an item closed long before the test runs, after `LAST_SEEN`.
CLOSED_THEN = "2026-02-01T00:00:00Z"


def synthetic(lines: int, marker: str = "synthetic") -> bytes:
    return b"".join(
        json.dumps({"type": marker, "line": n}).encode("utf-8") + b"\n" for n in range(lines)
    )


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class ArchiveCase(unittest.TestCase):
    """A throwaway store at the current schema, its archive root, and a client directory."""

    def setUp(self) -> None:
        self.home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.home.cleanup)
        self.path = os.path.join(self.home.name, "store", "valkama.sqlite3")
        patch = mock.patch.dict(
            os.environ,
            {"VALKAMA_DB": self.path, "HOME": self.home.name, "USERPROFILE": self.home.name},
        )
        patch.start()
        self.addCleanup(patch.stop)
        # The hook's copy deadline counts from the start of delivery, so on a slow
        # runner a copy a test expects made at once is left pending instead. The
        # tests that are about that deadline set their own.
        budget = mock.patch.object(transcripts, "HOOK_SECONDS", 60.0)
        budget.start()
        self.addCleanup(budget.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.root = transcripts.directory(self.path)
        self.client = os.path.join(self.home.name, "client")
        os.makedirs(self.client)
        self.uids = iter(f"00000000-0000-4000-8000-{n:012d}" for n in range(1, 10_000))

    def transcript(self, name: str, data: bytes) -> str:
        path = os.path.join(self.client, name)
        with open(path, "wb") as handle:
            handle.write(data)
        return path

    def deliver(self, event: str, uid: str | None = None, **payload: object) -> str:
        payload.setdefault("session_id", SESSION)
        record = normalize.lifecycle_event(
            "claude",
            event,
            payload,
            event_uid=uid or next(self.uids),
            occurred_at=normalize.timestamp(time.time_ns()),
        )
        assert record is not None
        return ingest.deliver(
            record,
            store_path=self.path,
            schema_version=store.STORE_SCHEMA_VERSION,
            occurred_ns=time.time_ns(),
            now=normalize.timestamp(time.time_ns()),
        )

    def rows(self, kind: str = transcripts.ARCHIVED) -> list[sqlite3.Row]:
        return self.conn.execute(
            "SELECT * FROM execution_events WHERE kind = ? ORDER BY id", (kind,)
        ).fetchall()

    def files(self) -> list[str]:
        found = []
        for directory, _folders, names in os.walk(self.root):
            found.extend(
                os.path.relpath(os.path.join(directory, name), self.root).replace(os.sep, "/")
                for name in names
            )
        return sorted(found)

    def read_copy(self, relative: str) -> bytes:
        with open(os.path.join(self.root, *relative.split("/")), "rb") as handle:
            return handle.read()

    def sweep(self, **options: object) -> transcripts.SweepResult:
        return transcripts.sweep(self.conn, root=self.root, **options)


class NamingTests(unittest.TestCase):
    def test_a_plain_id_is_its_own_name_and_anything_else_is_a_digest(self) -> None:
        self.assertEqual(SESSION, transcripts.safe(SESSION))
        for unsafe in ("..", ".", "a/b", "a\\b", "CON", "nul.txt", "trail.", "x" * 129, ""):
            with self.subTest(unsafe=unsafe):
                self.assertEqual(
                    hashlib.sha256(unsafe.encode("utf-8")).hexdigest()[:32],
                    transcripts.safe(unsafe),
                )

    def test_a_copy_is_named_by_session_agent_and_content(self) -> None:
        digest = sha(b"x")
        self.assertEqual(
            f"{SESSION}/main-{digest[:16]}.jsonl", transcripts.archive_path(SESSION, None, digest)
        )
        self.assertEqual(
            f"{SESSION}/agent-{AGENT}-{digest[:16]}.jsonl",
            transcripts.archive_path(SESSION, AGENT, digest),
        )


class HookArchiveTests(ArchiveCase):
    """The copy a direct hook write makes, in-process."""

    def test_a_session_end_leaves_a_copy_that_outlives_its_source(self) -> None:
        data = synthetic(50)
        source = self.transcript("session.jsonl", data)
        self.assertEqual("direct", self.deliver("session-end", transcript_path=source))

        (row,) = self.rows()
        self.assertEqual(
            (SESSION, None, source, "valkama", "confirmed"),
            (
                row["session_id"],
                row["agent_id"],
                row["transcript_path"],
                row["identity_source"],
                row["identity_state"],
            ),
        )
        self.assertEqual(sha(data), row["archive_sha256"])
        self.assertEqual(f"{SESSION}/main-{sha(data)[:16]}.jsonl", row["archive_path"])
        self.assertEqual([row["archive_path"]], self.files())

        os.remove(source)
        copy = self.read_copy(row["archive_path"])
        self.assertEqual(data, copy)
        self.assertEqual(row["archive_sha256"], sha(copy))
        self.assertEqual([], transcripts.pending(self.conn))
        self.assertEqual(transcripts.SweepResult(), self.sweep())
        self.assertEqual([row["archive_path"]], self.files())

    def test_no_transcript_content_reaches_the_store(self) -> None:
        source = self.transcript("session.jsonl", synthetic(5, marker="needle-7f3a"))
        self.deliver("session-end", transcript_path=source)
        self.conn.commit()
        with open(self.path, "rb") as handle:
            self.assertNotIn(b"needle-7f3a", handle.read())
        wal = self.path + "-wal"
        if os.path.exists(wal):
            with open(wal, "rb") as handle:
                self.assertNotIn(b"needle-7f3a", handle.read())

    def test_a_subagent_stop_archives_the_subagents_own_transcript(self) -> None:
        main = self.transcript("session.jsonl", synthetic(3))
        own = synthetic(7, marker="agent")
        agent = self.transcript("agent.jsonl", own)
        self.deliver("session-start", transcript_path=main)
        self.deliver("subagent-start", agent_id=AGENT, transcript_path=main)
        self.deliver(
            "subagent-stop", agent_id=AGENT, transcript_path=main, agent_transcript_path=agent
        )
        (row,) = self.rows()
        self.assertEqual((AGENT, agent), (row["agent_id"], row["transcript_path"]))
        self.assertEqual(f"{SESSION}/agent-{AGENT}-{sha(own)[:16]}.jsonl", row["archive_path"])
        self.assertEqual(own, self.read_copy(row["archive_path"]))

    def test_a_subagent_stop_without_its_own_transcript_owes_nothing(self) -> None:
        main = self.transcript("session.jsonl", synthetic(3))
        self.deliver("session-start", transcript_path=main)
        self.deliver("subagent-stop", agent_id=AGENT, transcript_path=main)
        self.assertEqual([], self.rows())
        self.assertEqual([], transcripts.pending(self.conn))

    def spooled(self, client: str, kind: str, agent: str, path: str, **fields: str) -> None:
        now = time.time_ns()
        event = normalize.lifecycle_event(
            client,
            kind,
            dict(session_id=SESSION, agent_id=agent, transcript_path=path, **fields),
            event_uid=next(self.uids),
            occurred_at=normalize.timestamp(now),
        )
        assert event is not None
        directory = spool.directory(self.path)
        spool.write(directory, event, occurred_ns=now, spooled_at=event.occurred_at, reason="busy")
        self.assertEqual(1, ingest.drain(self.conn, directory).inserted)

    def test_a_known_root_filename_is_not_archived_as_a_child_even_on_an_isolated_stop(
        self,
    ) -> None:
        main = self.transcript(f"{SESSION}.jsonl", synthetic(1))
        self.deliver("subagent-stop", agent_id=AGENT, agent_transcript_path=main)
        self.assertEqual([], self.rows())
        self.assertEqual([], transcripts.pending(self.conn))

    def test_an_explicit_stop_cannot_assign_a_siblings_journal_to_another_child(self) -> None:
        os.makedirs(os.path.join(self.client, SESSION, "subagents"))
        sibling = self.transcript(
            os.path.join(SESSION, "subagents", "agent-sibling.jsonl"), synthetic(1)
        )
        self.deliver("subagent-stop", agent_id=AGENT, agent_transcript_path=sibling)
        other = self.transcript(
            f"rollout-2026-01-01T10-00-00-{next(self.uids)}.jsonl", synthetic(2)
        )
        self.spooled("codex", "subagent-stop", next(self.uids), "", agent_transcript_path=other)
        self.assertEqual([], self.rows())
        self.assertEqual([], transcripts.pending(self.conn))
        children = self.conn.execute(
            "SELECT transcript_path FROM sessions WHERE parent_session_id = ?", (SESSION,)
        ).fetchall()
        self.assertEqual(2, len(children))
        self.assertFalse(any(row["transcript_path"] for row in children))

    def legacy_stop(self, agent: str | None, path: str) -> None:
        self.conn.execute(
            "INSERT INTO execution_events(event_uid,kind,identity_state,identity_source,"
            "client,session_id,agent_id,transcript_path)"
            " VALUES (?, 'subagent_stop','confirmed','hook','codex',?,?,?)",
            (next(self.uids), SESSION, agent, path),
        )

    def test_an_older_stop_with_only_one_path_keeps_custom_files_but_not_other_journals(
        self,
    ) -> None:
        # Old stops used a single field for either path. No start survived.
        main = self.transcript(f"rollout-2026-01-01T10-00-00-{SESSION}.jsonl", synthetic(1))
        own = self.transcript("custom.jsonl", synthetic(2))
        sibling = self.transcript(
            f"rollout-2026-01-01T10-00-00-{next(self.uids)}.jsonl", synthetic(3)
        )
        child = next(self.uids)
        for path in (main, sibling, own):
            self.legacy_stop(child, path)
        self.conn.commit()
        self.assertEqual([own], [row.transcript_path for row in transcripts.pending(self.conn)])
        swept = self.sweep()
        self.assertEqual(1, swept.archived, swept.stopped)
        self.assertEqual([own], [row["transcript_path"] for row in self.rows()])

    def test_legacy_stops_from_different_children_cannot_share_a_custom_journal(self) -> None:
        shared = self.transcript("shared.jsonl", synthetic(1))
        own = self.transcript("custom.jsonl", synthetic(2))
        first, second = next(self.uids), next(self.uids)
        # A stop with no identity does not establish a second owner.
        for agent, path in (
            (first, shared),
            (second, shared),
            (first, own),
            (first, own),
            (None, own),
        ):
            self.legacy_stop(agent, path)
        self.conn.commit()
        self.assertEqual([own], [row.transcript_path for row in transcripts.pending(self.conn)])
        self.assertEqual(1, self.sweep().archived)
        self.assertEqual([own], [row["transcript_path"] for row in self.rows()])

    def test_spooled_codex_stops_copy_only_the_named_child_after_each_end(self) -> None:
        child, nested, sibling = (next(self.uids) for _ in range(3))
        data = synthetic(3, "nested")
        main, parent, own = (
            self.transcript(f"rollout-2026-01-01T10-00-00-{key}.jsonl", content)
            for key, content in ((SESSION, synthetic(1)), (child, synthetic(2)), (nested, data))
        )
        self.spooled("codex", "subagent-start", child, parent)
        self.spooled("codex", "subagent-start", nested, own)
        self.spooled("codex", "subagent-start", sibling, main)
        self.spooled("codex", "subagent-stop", sibling, main)
        self.spooled("codex", "subagent-stop", sibling, own)
        self.spooled("codex", "subagent-stop", nested, parent)
        for _ in range(2):
            self.spooled("codex", "subagent-stop", nested, parent, agent_transcript_path=own)
        (owed,) = transcripts.pending(self.conn)
        self.assertEqual((nested, own), (owed.agent_id, owed.transcript_path))
        self.assertEqual(1, self.sweep().archived)
        (row,) = self.rows()
        self.assertEqual(data, self.read_copy(row["archive_path"]))
        self.spooled("codex", "pre-compact", nested, own)
        self.assertEqual(0, self.sweep().archived)
        updated = synthetic(4, "nested")
        self.transcript(own, updated)
        self.spooled("codex", "subagent-stop", nested, own)
        self.assertEqual(1, self.sweep().archived)
        self.assertEqual([sha(data), sha(updated)], [r["archive_sha256"] for r in self.rows()])
        self.assertEqual([], transcripts.pending(self.conn))

    def test_claude_deferred_copy_distinguishes_child_path_from_shared_path(self) -> None:
        main = self.transcript(f"{SESSION}.jsonl", synthetic(1))
        os.makedirs(os.path.join(self.client, SESSION, "subagents"))
        own = self.transcript(
            os.path.join(SESSION, "subagents", f"agent-{AGENT}.jsonl"), synthetic(2)
        )
        self.deliver("session-start", transcript_path=main)
        self.deliver("subagent-start", agent_id=AGENT, transcript_path=own)
        self.deliver("subagent-start", agent_id="other", transcript_path=main)
        self.deliver("subagent-stop", agent_id="other", transcript_path=main)
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 1):
            self.deliver(
                "subagent-stop", agent_id=AGENT, transcript_path=main, agent_transcript_path=own
            )
        self.assertEqual([], self.rows())
        self.assertEqual(1, self.sweep().archived)
        (row,) = self.rows()
        self.assertEqual((AGENT, own), (row["agent_id"], row["transcript_path"]))

    def test_a_large_transcript_is_left_owed_and_the_sweep_copies_it(self) -> None:
        data = synthetic(200)
        source = self.transcript("session.jsonl", data)
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", len(data) - 1):
            self.assertEqual("direct", self.deliver("session-end", transcript_path=source))
        self.assertEqual([], self.rows())
        self.assertEqual([], self.files())
        (owed,) = transcripts.pending(self.conn)
        self.assertEqual(
            (SESSION, None, source), (owed.session_id, owed.agent_id, owed.transcript_path)
        )

        result = self.sweep()
        self.assertEqual(1, result.archived)
        (row,) = self.rows()
        self.assertEqual(sha(data), row["archive_sha256"])
        self.assertEqual(data, self.read_copy(row["archive_path"]))
        self.assertEqual([], transcripts.pending(self.conn))

    def test_a_store_that_names_no_transcript_cannot_owe_a_copy(self) -> None:
        self.assertFalse(transcripts.may_owe(self.conn))
        self.deliver("session-start")
        self.assertFalse(transcripts.may_owe(self.conn))
        # A session that names one owes its copy at its end, or after its silence.
        source = self.transcript("session.jsonl", synthetic(3))
        self.deliver("session-start", transcript_path=source)
        self.assertEqual([], transcripts.pending(self.conn))
        self.assertTrue(transcripts.may_owe(self.conn))

    def test_a_missing_source_keeps_the_event_and_the_sweep_records_it_gone(self) -> None:
        gone = os.path.join(self.client, "never-written.jsonl")
        self.assertEqual("direct", self.deliver("session-end", transcript_path=gone))
        session = self.conn.execute(
            "SELECT status FROM sessions WHERE id = ?", (SESSION,)
        ).fetchone()
        self.assertEqual("ended", session["status"])
        self.assertEqual(1, len(transcripts.pending(self.conn)))

        result = self.sweep()
        self.assertEqual((0, 1), (result.archived, result.missing))
        (row,) = self.rows()
        self.assertEqual(
            (None, None, transcripts.SOURCE_MISSING),
            (row["archive_path"], row["archive_sha256"], row["reason"]),
        )
        self.assertEqual([], transcripts.pending(self.conn))

    def test_a_rollout_compressed_before_its_copy_is_archived_decompressed(self) -> None:
        data = synthetic(200)
        source = self.transcript(f"rollout-2026-01-01T10-00-00-{SESSION}.jsonl", data)
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 1):
            self.deliver("session-end", transcript_path=source)
        with open(source + ".zst", "wb") as out:
            out.write(zstd.compress(data))
        os.remove(source)

        self.assertEqual(transcripts.SweepResult(archived=1), self.sweep())
        (row,) = self.rows()
        self.assertEqual((source, sha(data)), (row["transcript_path"], row["archive_sha256"]))
        self.assertEqual(data, self.read_copy(row["archive_path"]))
        self.assertEqual([], transcripts.pending(self.conn))

    def test_a_loss_is_said_once_and_a_file_that_is_there_again_is_copied(self) -> None:
        source = os.path.join(self.client, f"rollout-2026-01-01T10-00-00-{SESSION}.jsonl")
        self.deliver("session-end", transcript_path=source)
        self.assertEqual(1, self.sweep().missing)
        self.deliver("session-end", transcript_path=source)
        self.assertEqual([], transcripts.pending(self.conn))
        self.assertEqual(transcripts.SweepResult(), self.sweep())
        self.assertEqual(1, len(self.rows()))

        data = synthetic(3)
        with open(source + ".zst", "wb") as out:
            out.write(zstd.compress(data))
        self.assertEqual(transcripts.SweepResult(archived=1), self.sweep())
        self.assertEqual(data, self.read_copy(self.rows()[-1]["archive_path"]))
        self.assertEqual(transcripts.SweepResult(), self.sweep())

        os.remove(source + ".zst")
        self.deliver("session-end", transcript_path=source)
        self.assertEqual(1, self.sweep().missing)
        self.assertEqual(3, len(self.rows()))

    def test_a_damaged_compressed_rollout_stays_owed(self) -> None:
        source = os.path.join(self.client, f"rollout-2026-01-01T10-00-00-{SESSION}.jsonl")
        with open(source + ".zst", "wb") as out:
            out.write(zstd.compress(synthetic(50))[:-4])
        self.deliver("session-end", transcript_path=source)
        self.assertEqual(transcripts.SweepResult(unreadable=1), self.sweep())
        self.assertEqual(1, len(transcripts.pending(self.conn)))
        self.assertEqual([], self.files())

    def test_only_a_subagent_with_a_type_or_a_start_can_lose_its_transcript(self) -> None:
        def stop(agent: str, **fields: str) -> None:
            path = os.path.join(self.client, f"agent-{agent}.jsonl")
            self.deliver("subagent-stop", agent_id=agent, agent_transcript_path=path, **fields)

        stop("internal")
        stop("typed", agent_type="worker")
        self.deliver("subagent-start", agent_id="started")
        stop("started")
        self.assertEqual(
            ["typed", "started"], [owed.agent_id for owed in transcripts.pending(self.conn)]
        )
        self.assertEqual(2, self.sweep().missing)
        self.assertEqual(["typed", "started"], [row["agent_id"] for row in self.rows()])

        # An internal run that did leave a file is copied like any other.
        self.transcript("agent-internal.jsonl", synthetic(2))
        self.assertEqual(transcripts.SweepResult(archived=1), self.sweep())

    def test_an_unreadable_source_stays_owed(self) -> None:
        source = self.transcript("session.jsonl", synthetic(3))
        with mock.patch("builtins.open", side_effect=PermissionError("held")):
            self.deliver("session-end", transcript_path=source)
        self.assertEqual(1, len(transcripts.pending(self.conn)))
        with mock.patch("builtins.open", side_effect=PermissionError("held")):
            self.assertEqual(1, self.sweep().unreadable)
        self.assertEqual(1, len(transcripts.pending(self.conn)))
        self.assertEqual([], self.files())

    def test_an_extended_length_path_is_read_without_its_prefix(self) -> None:
        data = synthetic(4)
        source = self.transcript("session.jsonl", data)
        self.deliver("session-end", transcript_path="\\\\?\\" + source)
        (row,) = self.rows()
        self.assertEqual(source, row["transcript_path"])
        self.assertEqual(data, self.read_copy(row["archive_path"]))
        # The copy itself drops the prefix too, for a path from anywhere else.
        copied = transcripts.copy("\\\\?\\" + source, self.root, "other", None)
        self.assertEqual(sha(data), copied.sha256)

    def test_ending_again_with_the_same_content_reuses_the_file(self) -> None:
        source = self.transcript("session.jsonl", synthetic(5))
        self.deliver("session-end", transcript_path=source)
        self.deliver("session-start", transcript_path=source)
        self.deliver("session-end", transcript_path=source)
        first, second = self.rows()
        self.assertEqual(first["archive_path"], second["archive_path"])
        self.assertEqual(1, len(self.files()))

    def test_a_resumed_session_that_ends_with_new_content_adds_a_file(self) -> None:
        source = self.transcript("session.jsonl", synthetic(5))
        self.deliver("session-end", transcript_path=source)
        with open(source, "ab") as handle:
            handle.write(synthetic(1, marker="resumed"))
        self.deliver("session-start", transcript_path=source)
        self.deliver("session-end", transcript_path=source)
        first, second = self.rows()
        self.assertNotEqual(first["archive_path"], second["archive_path"])
        self.assertEqual(2, len(self.files()))
        self.assertEqual([], transcripts.pending(self.conn))

    def test_a_replayed_end_copies_nothing_again(self) -> None:
        source = self.transcript("session.jsonl", synthetic(5))
        uid = "00000000-0000-4000-8000-0000000000ff"
        self.deliver("session-end", uid=uid, transcript_path=source)
        self.deliver("session-end", uid=uid, transcript_path=source)
        self.assertEqual(1, len(self.rows()))

    def test_a_row_the_store_refuses_leaves_the_copy_for_the_sweep_to_adopt(self) -> None:
        data = synthetic(6)
        source = self.transcript("session.jsonl", data)
        with mock.patch.object(
            transcripts, "_append", side_effect=sqlite3.OperationalError("database is locked")
        ):
            self.assertEqual("direct", self.deliver("session-end", transcript_path=source))
        self.assertEqual([], self.rows())
        self.assertEqual(1, len(transcripts.pending(self.conn)))
        (left,) = self.files()

        os.remove(source)
        self.assertEqual(1, self.sweep().archived)
        (row,) = self.rows()
        self.assertEqual((left, sha(data)), (row["archive_path"], row["archive_sha256"]))
        self.assertEqual([left], self.files())

    def interrupt_copy(self) -> None:
        """Start a copy and run it out of time after its first chunk."""

        data = synthetic(100)
        source = self.transcript("session.jsonl", data)
        ticks = iter([0.0, 0.0])
        with (
            mock.patch.object(transcripts, "CHUNK_BYTES", len(data) // 4),
            mock.patch.object(transcripts.time, "monotonic", side_effect=lambda: next(ticks, 10.0)),
            self.assertRaises(transcripts.DeferredError),
        ):
            transcripts.copy(source, self.root, SESSION, None, deadline=5.0)

    def test_an_interrupted_copy_leaves_nothing_behind(self) -> None:
        self.interrupt_copy()
        self.assertEqual([], self.files())

    def test_a_copy_killed_midway_never_leaves_part_of_a_file_under_an_archive_name(self) -> None:
        """The copy goes through `*.partial`, so a process killed mid-copy leaves only that.

        Nothing cleans up after a killed process; with `_discard` doing nothing,
        what remains is what a crash at that moment would leave.
        """

        with mock.patch.object(transcripts, "_discard"):
            self.interrupt_copy()
        left = self.files()
        self.assertEqual(1, len(left))
        self.assertTrue(left[0].endswith(transcripts.PARTIAL_SUFFIX), left)
        self.assertEqual([], [name for name in left if name.endswith(transcripts.ARCHIVE_SUFFIX)])

    def test_an_out_of_time_hook_copy_stays_owed(self) -> None:
        source = self.transcript("session.jsonl", synthetic(5))
        with mock.patch.object(transcripts, "HOOK_SECONDS", -1.0):
            self.deliver("session-end", transcript_path=source)
        self.assertEqual(([], []), (self.rows(), self.files()))
        self.assertEqual(1, len(transcripts.pending(self.conn)))


class SilentSessionTests(ArchiveCase):
    """A session closed with its window sends no end; its silence stands in for one."""

    def setUp(self) -> None:
        super().setUp()
        self.source = self.transcript("session.jsonl", synthetic(4))

    def later(self, days: float) -> mock._patch:
        """The clock of the archive, `days` from now."""

        moment = time.time_ns() + int(days * 86_400 * 10**9)
        return mock.patch.object(transcripts.time, "time_ns", return_value=moment)

    def test_a_session_silent_for_a_week_is_copied_and_a_live_one_is_not(self) -> None:
        self.deliver("session-start", transcript_path=self.source)
        self.deliver("user-prompt-submit", transcript_path=self.source)
        with self.later(transcripts.QUIET_DAYS - 0.01):
            self.assertEqual(0, self.sweep().archived)
        with self.later(transcripts.QUIET_DAYS + 0.01):
            self.assertEqual(1, self.sweep().archived)
            # The copy answers for the silence: nothing is owed or written again.
            self.assertEqual(transcripts.SweepResult(), self.sweep())
        (row,) = self.rows()
        self.assertEqual((SESSION, None), (row["session_id"], row["agent_id"]))
        self.assertEqual(synthetic(4), self.read_copy(row["archive_path"]))

    def test_work_after_an_end_is_copied_once_it_falls_silent(self) -> None:
        self.deliver("session-end", transcript_path=self.source)
        self.transcript("session.jsonl", synthetic(9))
        self.deliver("session-start", transcript_path=self.source)
        with self.later(transcripts.QUIET_DAYS + 0.01):
            self.assertEqual(1, self.sweep().archived)
        self.assertEqual(
            [synthetic(4), synthetic(9)],
            [self.read_copy(row["archive_path"]) for row in self.rows()],
        )

    def test_an_owed_end_and_the_silence_after_it_owe_one_copy(self) -> None:
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 1):
            self.deliver("session-end", transcript_path=self.source)
        self.deliver("session-start", transcript_path=self.source)
        with self.later(transcripts.QUIET_DAYS + 0.01):
            self.assertEqual(1, len(transcripts.pending(self.conn)))
            self.sweep()
        self.assertEqual(1, len(self.rows()))

    def test_the_event_of_a_subagent_owes_no_copy_by_silence(self) -> None:
        self.deliver("user-prompt-submit", transcript_path=self.source, agent_id="agent-1")
        with self.later(transcripts.QUIET_DAYS + 0.01):
            self.assertEqual([], transcripts.pending(self.conn))

    def test_a_request_to_delete_settles_a_session_that_never_ended(self) -> None:
        self.deliver("session-start", transcript_path=self.source)
        with self.later(0.01):
            result = transcripts.purge_on_request(self.conn, sessions=[SESSION], root=self.root)
        self.assertEqual((1, 1), (result.sessions, result.owed))
        with self.later(transcripts.QUIET_DAYS + 0.01):
            self.assertEqual(0, self.sweep().archived)
        self.assertEqual([], self.files())

    def test_the_summary_dates_the_debt_from_the_day_the_silence_counts(self) -> None:
        self.deliver("session-start", transcript_path=self.source)
        with self.later(transcripts.QUIET_DAYS + 0.5):
            found = transcripts.summary(self.conn, self.root)
        self.assertEqual(1, found["pending"])
        age = self.conn.execute(
            "SELECT julianday(?) - julianday('now')", (found["oldest_pending"],)
        ).fetchone()[0]
        self.assertAlmostEqual(transcripts.QUIET_DAYS, age, places=1)


class OutgrownCopyCase(ArchiveCase):
    """A client writes on in a subagent's transcript after the stop it was copied at."""

    def setUp(self) -> None:
        super().setUp()
        self.first = synthetic(4)
        self.whole = self.first + synthetic(3, marker="after the stop")
        self.source = self.transcript(f"agent-{AGENT}.jsonl", self.first)
        self.stop()
        (row,) = self.rows()
        self.short = row["archive_path"]

    def stop(self) -> None:
        self.deliver("subagent-stop", agent_id=AGENT, agent_transcript_path=self.source)

    def write(self, data: bytes, *, settled: bool = True) -> None:
        self.transcript(f"agent-{AGENT}.jsonl", data)
        if settled:
            self.age(self.source, transcripts.SETTLED_SECONDS + 60)

    def age(self, path: str, seconds: float) -> None:
        moment = time.time() - seconds
        os.utime(path, (moment, moment))

    def copies(self) -> list[bytes]:
        """What the copies that a current row names hold; no other file may be there."""

        named = sorted(transcripts.current(self.conn))
        self.assertEqual(named, self.files())
        return [self.read_copy(path) for path in named]

    def purge(self) -> transcripts.PurgeResult:
        return transcripts.purge_on_request(self.conn, sessions=[SESSION], root=self.root)

    def once_after(self, name: str, act: Callable[[], object]) -> mock._patch:
        """Have `act` happen, once, as soon as the module's function `name` has returned."""

        real, waiting = getattr(transcripts, name), [act]

        def called(*args: object, **options: object) -> object:
            answer = real(*args, **options)
            if waiting:
                waiting.pop()()
            return answer

        return mock.patch.object(transcripts, name, called)


class OutgrownCopyTests(OutgrownCopyCase):
    def test_the_whole_transcript_takes_the_place_of_the_short_copy_once(self) -> None:
        self.write(self.whole)
        self.assertEqual(transcripts.SweepResult(replaced=1), self.sweep())
        self.assertEqual([self.whole], self.copies())
        (gone,) = self.rows(transcripts.PURGED)
        self.assertEqual((self.short, transcripts.REPLACED), (gone["archive_path"], gone["reason"]))
        self.assertEqual(transcripts.SweepResult(), self.sweep())
        self.assertEqual(2, len(self.rows()))

    def test_a_transcript_compressed_after_it_grew_still_replaces_the_short_copy(self) -> None:
        with open(self.source + ".zst", "wb") as out:
            out.write(zstd.compress(self.whole))
        os.remove(self.source)
        self.age(self.source + ".zst", transcripts.SETTLED_SECONDS + 60)
        self.assertEqual(transcripts.SweepResult(replaced=1), self.sweep())
        self.assertEqual([self.whole], self.copies())

    def test_a_transcript_written_a_moment_ago_is_left_to_settle(self) -> None:
        self.write(self.whole, settled=False)
        self.assertEqual(transcripts.SweepResult(), self.sweep())
        self.assertEqual([self.first], self.copies())

    def test_a_rewritten_transcript_does_not_cost_the_copy_it_no_longer_begins_with(self) -> None:
        rewritten = synthetic(30, marker="rewritten")
        self.write(rewritten)
        self.assertEqual(1, self.sweep().replaced)
        self.assertCountEqual([self.first, rewritten], self.copies())
        self.assertEqual(transcripts.SweepResult(), self.sweep())

    def test_a_shorter_or_deleted_transcript_leaves_the_copy(self) -> None:
        self.write(self.first[:10])
        self.assertEqual(transcripts.SweepResult(), self.sweep())
        os.remove(self.source)
        self.assertEqual(transcripts.SweepResult(), self.sweep())
        self.assertEqual([self.first], self.copies())

    def test_a_death_before_the_rows_leaves_the_short_copy(self) -> None:
        self.write(self.whole)
        for step, target in (
            ("writing", (transcripts.os, "fsync")),
            ("renaming", (transcripts.atomic_files, "replace_when_free")),
            ("recording", (transcripts, "_append")),
        ):
            with (
                self.subTest(step=step),
                mock.patch.object(*target, side_effect=KeyboardInterrupt),
                self.assertRaises(KeyboardInterrupt),
            ):
                self.sweep()
            self.assertEqual([self.short], list(transcripts.current(self.conn)))
            self.assertEqual(self.first, self.read_copy(self.short))
        self.assertEqual(1, self.sweep().replaced)
        self.assertEqual([self.whole], self.copies())

    def test_a_death_after_the_rows_leaves_the_whole_copy(self) -> None:
        self.write(self.whole)
        with (
            mock.patch.object(transcripts, "_discard", side_effect=KeyboardInterrupt),
            self.assertRaises(KeyboardInterrupt),
        ):
            self.sweep()
        (path,) = transcripts.current(self.conn)
        self.assertEqual(self.whole, self.read_copy(path))
        self.assertIn(self.short, self.files())
        self.age(
            os.path.join(self.root, *self.short.split("/")), transcripts.ORPHAN_GRACE_SECONDS + 60
        )
        self.assertEqual(transcripts.SweepResult(orphans=1), self.sweep())
        self.assertEqual([self.whole], self.copies())

    def test_two_sweeps_at_once_replace_a_copy_once(self) -> None:
        self.write(self.whole)
        with self.once_after("copy", lambda: self.assertEqual(1, self.sweep().replaced)):
            self.assertEqual(0, self.sweep().replaced)
        self.assertEqual([self.whole], self.copies())
        self.assertEqual(2, len(self.rows()))

    def test_nothing_brings_back_what_a_person_asked_to_delete(self) -> None:
        self.assertEqual(1, self.purge().files)
        self.write(self.whole)
        main = self.transcript("session.jsonl", self.whole)
        for name, act in (
            ("the transcript grew", lambda: None),
            ("the subagent stopped again", self.stop),
            ("the session ended", lambda: self.deliver("session-end", transcript_path=main)),
        ):
            with self.subTest(name):
                act()
                self.assertEqual([], transcripts.pending(self.conn))
                self.assertEqual(transcripts.SweepResult(), self.sweep())
                self.assertEqual([], self.files())

    def test_a_request_made_while_a_short_copy_is_replaced_wins(self) -> None:
        self.write(self.whole)
        with self.once_after("copy", self.purge):
            self.assertEqual(0, self.sweep().replaced)
        self.assertEqual([], self.copies())

    def test_a_request_made_while_the_hook_copies_wins(self) -> None:
        self.write(self.whole)
        with self.once_after("copy", self.purge):
            self.stop()
        self.assertEqual([], self.copies())

    def test_a_request_made_while_an_owed_copy_is_made_wins(self) -> None:
        self.write(self.whole)
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 0):
            self.stop()
        with self.once_after("copy", self.purge):
            self.assertEqual(0, self.sweep().archived)
        self.assertEqual([], self.copies())

    def test_a_copy_recorded_while_the_request_is_carried_out_goes_too(self) -> None:
        self.write(self.whole)
        with self.once_after("current", self.sweep):
            self.purge()
        self.assertEqual([], self.copies())

    def test_a_request_made_before_the_store_heard_of_the_session_holds(self) -> None:
        transcripts.purge_on_request(self.conn, sessions=[OTHER], root=self.root)
        self.deliver(
            "session-end",
            session_id=OTHER,
            transcript_path=self.transcript("other.jsonl", self.whole),
        )
        self.assertEqual(transcripts.SweepResult(), self.sweep())
        self.assertEqual([self.first], self.copies())

    def test_a_copy_a_dead_process_left_after_the_request_is_removed(self) -> None:
        self.purge()
        folder = os.path.join(self.root, SESSION)
        os.makedirs(folder)
        left = os.path.join(folder, "main-0123456789abcdef.jsonl")
        with open(left, "wb") as handle:
            handle.write(self.whole)
        self.age(left, transcripts.ORPHAN_GRACE_SECONDS + 60)
        self.assertEqual(1, self.sweep().orphans)
        self.assertEqual([], self.files())


class SharedSweepTests(OutgrownCopyCase):
    """Every process of the store starts a sweep, and one at a time does the work."""

    def setUp(self) -> None:
        super().setUp()
        self.said: list[str] = []
        pause = mock.patch.object(store_lock, "TURN_PAUSE_SECONDS", 0.01)
        pause.start()
        self.addCleanup(pause.stop)

    def owe(self, session_id: str = OTHER) -> str:
        """An ended session whose copy the hook left to the sweep; its transcript."""

        source = self.transcript(f"{session_id}.jsonl", self.whole)
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 0):
            self.deliver("session-end", session_id=session_id, transcript_path=source)
        return source

    def start(self) -> threading.Thread:
        thread = housekeeping.start_transcript_sweep(self.conn, self.said.append)
        assert thread is not None
        self.addCleanup(thread.join, 30)
        return thread

    def finish(self, *threads: threading.Thread) -> None:
        for thread in threads:
            thread.join(30)
            self.assertFalse(thread.is_alive())

    def test_sweeps_started_at_once_make_each_copy_and_each_replacement_once(self) -> None:
        self.write(self.whole)
        source = self.owe()
        read: list[str] = []
        entered, go_on = threading.Event(), threading.Event()
        real = transcripts.copy

        def slow(path: str, *args: object, **options: object) -> transcripts.Copy:
            read.append(path)
            entered.set()
            go_on.wait(30)
            return real(path, *args, **options)

        with (
            mock.patch.object(transcripts, "copy", slow),
            mock.patch.object(transcripts, "sweep", wraps=transcripts.sweep) as passes,
        ):
            first = self.start()
            self.assertTrue(entered.wait(30))
            others = [self.start() for _ in range(5)]
            time.sleep(0.2)
            go_on.set()
            self.finish(first, *others)
        self.assertEqual([source, self.source], read)
        # The first began before the others asked, so one of them looks again for all.
        self.assertEqual(2, passes.call_count)
        self.assertEqual(3, len(self.rows()))
        self.assertEqual([self.whole, self.whole], self.copies())
        self.assertEqual([], self.said)

    def test_a_killed_sweep_is_taken_over_and_a_deleted_session_stays_deleted(self) -> None:
        self.owe()
        self.owe("asked-to-delete")
        holder = subprocess.Popen(
            [
                sys.executable,
                "-c",
                "import sys, time; from server import store_lock\n"
                "def work():\n    print('at work', flush=True); time.sleep(120)\n"
                "store_lock.take_turn(sys.argv[1], 'transcript-sweep', work)",
                self.path,
            ],
            cwd=ROOT,
            stdout=subprocess.PIPE,
        )
        assert holder.stdout is not None
        self.addCleanup(holder.stdout.close)
        self.addCleanup(holder.wait)
        self.addCleanup(holder.kill)
        self.assertEqual(b"at work", holder.stdout.readline().strip())
        waiting = self.start()
        waiting.join(0.3)
        self.assertTrue(waiting.is_alive())
        self.assertEqual(1, len(self.rows()))
        transcripts.purge_on_request(self.conn, sessions=["asked-to-delete"], root=self.root)
        holder.kill()
        self.finish(waiting)
        self.assertCountEqual([self.first, self.whole], self.copies())

    def ran_after(self, *, finished: bool) -> int:
        """How many of two callers that asked during a pass work after it, given that they finish."""

        ran: list[int] = []

        def work() -> bool:
            ran.append(1)
            return finished

        waiting = [
            threading.Thread(
                target=store_lock.take_turn, args=(self.path, "transcript-sweep", work)
            )
            for _ in range(2)
        ]

        def first() -> bool:
            for thread in waiting:
                thread.start()
            time.sleep(0.2)
            return True

        self.assertTrue(store_lock.take_turn(self.path, "transcript-sweep", first))
        self.finish(*waiting)
        return len(ran)

    def test_a_pass_that_did_not_finish_stands_for_nobody_else(self) -> None:
        self.assertEqual(1, self.ran_after(finished=True))
        self.assertEqual(2, self.ran_after(finished=False))

    def test_a_debt_answered_while_it_was_being_copied_is_recorded_once(self) -> None:
        # A process of an earlier release waits for nobody.
        for case, name in (("copied", "copy"), ("gone", "_adoptable")):
            source = self.owe(case)
            if case == "gone":
                os.remove(source)
            with self.subTest(case), self.once_after(name, self.sweep):
                self.assertEqual(0, self.sweep().archived)
                self.assertEqual(1, len([r for r in self.rows() if r["session_id"] == case]))

    def test_a_transcript_that_grew_while_it_was_copied_keeps_both_copies(self) -> None:
        source = self.owe()

        def grow_and_answer() -> None:
            with open(source, "ab") as handle:
                handle.write(self.first)
            self.assertEqual(1, self.sweep().archived)

        with self.once_after("copy", grow_and_answer):
            self.assertEqual(1, self.sweep().archived)
        self.assertCountEqual([self.first, self.whole, self.whole + self.first], self.copies())


class RetentionTests(ArchiveCase):
    """Retention: kept while an open item refers to the session, and 90 days after the later anchor."""

    def setUp(self) -> None:
        super().setUp()
        self.data = synthetic(5)
        self.source = self.transcript("session.jsonl", self.data)
        self.deliver("session-end", transcript_path=self.source)
        self.conn.execute("UPDATE sessions SET last_seen = ? WHERE id = ?", (LAST_SEEN, SESSION))
        self.conn.commit()
        (self.archive,) = self.files()
        planning.create_planning_space(self.conn, name="Test", key="TST")
        self.conn.commit()

    def item(self, state: str = "dev") -> str:
        """An item asked for as work, at work by default: claimed, as work starts."""

        filed = "ready" if state == "dev" else state
        record = planning.create_work_item(
            self.conn, space="TST", title="refers", state=filed, acceptance="assignment"
        )
        if state == "dev":
            planning.claim_work_item(self.conn, str(record["reference"]), author="worker")
        self.conn.commit()
        return str(record["reference"])

    def close(self, reference: str) -> str:
        planning.transition_work_item(
            self.conn, reference, "done", force=True, acceptance="assignment"
        )
        self.conn.commit()
        return str(
            self.conn.execute(
                "SELECT MAX(created_at) FROM work_item_events WHERE action = 'transitioned'"
            ).fetchone()[0]
        )

    def after(self, at: str, modifier: str) -> str:
        return str(
            self.conn.execute(
                "SELECT strftime('%Y-%m-%dT%H:%M:%SZ', ?, ?)", (at, modifier)
            ).fetchone()[0]
        )

    def call_row(self, work_item_id: str | None) -> int:
        cursor = self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, work_item_id) VALUES (?, 'planning_write', 'confirmed', 'mcp', ?, ?)",
            (next(self.uids), SESSION, work_item_id),
        )
        self.conn.commit()
        return int(cursor.lastrowid or 0)

    def execution(self, work_item_id: str, session_id: str) -> None:
        """An attempt at the item, with `session_id` linked to it as Executions links one."""

        execution_id = next(self.uids)
        self.conn.execute(
            "INSERT INTO sessions(id, client) VALUES (?, 'codex') ON CONFLICT(id) DO NOTHING",
            (session_id,),
        )
        self.conn.execute(
            "INSERT INTO executions(execution_id, work_item_id, client_family, role,"
            " environment, expected_effect, status) VALUES (?,?,?,?,?,?,?)",
            (execution_id, work_item_id, "codex", "executor", "local", "change", "running"),
        )
        self.conn.execute(
            "INSERT INTO execution_sessions(execution_id, session_id, relation)"
            " VALUES (?, ?, 'launched')",
            (execution_id, session_id),
        )
        self.conn.commit()

    def item_id(self, reference: str) -> str:
        return str(planning.get_work_item(self.conn, reference)["work_item_id"])

    def test_the_copy_goes_at_the_ninety_day_boundary_and_not_a_second_before(self) -> None:
        self.assertEqual(0, self.sweep(now=BEFORE_BOUNDARY).purged)
        self.assertEqual([self.archive], self.files())
        self.assertEqual(1, self.sweep(now=BOUNDARY).purged)
        self.assertEqual([], self.files())
        (purge,) = self.rows(transcripts.PURGED)
        self.assertEqual(
            (self.archive, sha(self.data), transcripts.RETENTION, SESSION),
            (purge["archive_path"], purge["archive_sha256"], purge["reason"], purge["session_id"]),
        )
        self.assertEqual({}, transcripts.current(self.conn))
        self.assertFalse(os.path.exists(os.path.join(self.root, SESSION)))

    def test_an_open_item_that_refers_to_the_session_keeps_the_copy(self) -> None:
        later = str(
            self.conn.execute("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+1 year')").fetchone()[
                0
            ]
        )
        ways = {
            "session ref": lambda ref: planning.attach_ref(self.conn, ref, "session", SESSION),
            "short session ref": lambda ref: planning.attach_ref(
                self.conn, ref, "session", SESSION[:8]
            ),
            "subagent ref": lambda ref: planning.attach_ref(
                self.conn, ref, "session", f"{SESSION}:{AGENT}"
            ),
            "call row": lambda ref: self.call_row(self.item_id(ref)),
            "claim": lambda ref: self.conn.execute(
                "UPDATE work_items SET claim_call_id = ? WHERE work_item_id = ?",
                (self.call_row(None), self.item_id(ref)),
            ),
            "execution": lambda ref: self.execution(self.item_id(ref), SESSION),
            "execution of a subagent": lambda ref: self.execution(
                self.item_id(ref), f"{SESSION}:{AGENT}"
            ),
            "launched for the item": lambda ref: self.conn.execute(
                "UPDATE sessions SET work_item_id = ? WHERE id = ?", (self.item_id(ref), SESSION)
            ),
        }
        references = []
        for name, refer in ways.items():
            with self.subTest(name):
                reference = self.item()
                refer(reference)
                self.conn.commit()
                references.append(reference)
                self.assertEqual(0, self.sweep(now=later).purged)
                self.assertEqual([self.archive], self.files())
                # Only this item refers now; closing it hands the decision back to time.
                planning.transition_work_item(
                    self.conn, reference, "cancelled", force=True, acceptance="assignment"
                )
                self.conn.commit()
        self.assertEqual(1, self.sweep(now=later).purged)

    def test_the_close_restarts_the_clock(self) -> None:
        reference = self.item()
        planning.attach_ref(self.conn, reference, "session", SESSION)
        closed = self.close(reference)
        self.assertEqual(0, self.sweep(now=self.after(closed, "+89 days")).purged)
        self.assertEqual(1, self.sweep(now=self.after(closed, "+90 days")).purged)

    def closed_then(self) -> str:
        """An item that refers to the session, closed on `CLOSED_THEN` and not touched since."""

        reference = self.item()
        planning.attach_ref(self.conn, reference, "session", SESSION)
        self.close(reference)
        item = self.item_id(reference)
        self.conn.execute(
            "UPDATE work_items SET updated_at = ? WHERE work_item_id = ?", (CLOSED_THEN, item)
        )
        self.conn.execute(
            "UPDATE work_item_events SET created_at = ? WHERE work_item_id = ?", (CLOSED_THEN, item)
        )
        self.conn.commit()
        return reference

    def assert_kept_until(self, written: str) -> None:
        """Kept 90 days after the close, and after it until 90 days after `written`."""

        self.assertEqual(0, self.sweep(now=self.after(CLOSED_THEN, "+90 days")).purged)
        self.assertEqual(0, self.sweep(now=self.after(written, "+89 days")).purged)
        self.assertEqual(1, self.sweep(now=self.after(written, "+90 days")).purged)

    def test_an_edit_after_the_close_keeps_the_copy_longer(self) -> None:
        reference = self.closed_then()
        planning.update_work_item(self.conn, reference, title="edited after the close")
        self.conn.commit()
        (edited,) = self.conn.execute(
            "SELECT updated_at FROM work_items WHERE work_item_id = ?", (self.item_id(reference),)
        ).fetchone()
        self.assert_kept_until(str(edited))

    def test_a_comment_after_the_close_keeps_the_copy_longer(self) -> None:
        reference = self.closed_then()
        written = planning.comment_work_item(self.conn, reference, "a note after the close")
        self.conn.commit()
        (commented,) = self.conn.execute(
            "SELECT created_at FROM work_item_comments WHERE id = ?", (written["comment_id"],)
        ).fetchone()
        self.assert_kept_until(str(commented))

    def test_an_unrelated_open_item_does_not_keep_the_copy(self) -> None:
        reference = self.item()
        planning.attach_ref(self.conn, reference, "session", "another-session")
        self.conn.commit()
        self.assertEqual(1, self.sweep(now=BOUNDARY).purged)

    def test_the_purge_is_recorded_before_the_file_is_deleted(self) -> None:
        seen = []
        witness = ingest.open_light(self.path, store.STORE_SCHEMA_VERSION)
        self.addCleanup(witness.close)
        discard = transcripts._discard

        def checked(path: str) -> None:
            seen.append(
                witness.execute(
                    "SELECT COUNT(*) FROM execution_events WHERE kind = ? AND archive_path = ?",
                    (transcripts.PURGED, self.archive),
                ).fetchone()[0]
            )
            discard(path)

        with mock.patch.object(transcripts, "_discard", side_effect=checked):
            self.sweep(now=BOUNDARY)
        self.assertEqual([1], seen)

    def test_a_crash_between_the_purge_row_and_the_delete_is_finished_later(self) -> None:
        with mock.patch.object(transcripts, "_discard"):
            self.sweep(now=BOUNDARY)
        self.assertEqual([self.archive], self.files())
        # Still inside the grace period: the file may be one a hook just renamed into place.
        self.assertEqual(0, self.sweep(now=BOUNDARY).orphans)
        old = time.time() - transcripts.ORPHAN_GRACE_SECONDS - 1
        os.utime(os.path.join(self.root, *self.archive.split("/")), (old, old))
        self.assertEqual(1, self.sweep(now=BOUNDARY).orphans)
        self.assertEqual([], self.files())
        self.assertEqual(1, len(self.rows(transcripts.PURGED)))


class OrphanTests(ArchiveCase):
    def place(self, relative: str, *, age: float) -> str:
        path = os.path.join(self.root, *relative.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as handle:
            handle.write(b"{}\n")
        when = time.time() - age
        os.utime(path, (when, when))
        return path

    def test_only_abandoned_partials_go_and_files_without_a_row_stay(self) -> None:
        source = self.transcript("session.jsonl", synthetic(3))
        self.deliver("session-end", transcript_path=source)
        (kept,) = self.files()
        old = transcripts.ORPHAN_GRACE_SECONDS + 60
        os.utime(os.path.join(self.root, *kept.split("/")), (time.time() - old,) * 2)
        self.place("stray/main-0123456789abcdef.jsonl", age=old)
        self.place("stray/.abc.partial", age=old)
        self.place("young/.def.partial", age=0)
        self.place("stray/notes.txt", age=old)

        self.assertEqual(1, self.sweep().orphans)
        self.assertEqual(
            sorted(
                [kept, "stray/main-0123456789abcdef.jsonl", "stray/notes.txt", "young/.def.partial"]
            ),
            self.files(),
        )

    def test_an_archive_restored_without_its_rows_survives_every_sweep(self) -> None:
        """A store restored from a snapshot older than its archive, or another store
        sharing the directory, has no row for these files; they may be the only copies left."""

        old = transcripts.ORPHAN_GRACE_SECONDS * 10
        restored = [
            self.place(f"{SESSION}/main-0123456789abcdef.jsonl", age=old),
            self.place(f"{SESSION}/agent-{AGENT}-fedcba9876543210.jsonl", age=old),
            self.place("another-session/main-00112233445566ff.jsonl", age=old),
        ]
        for _ in range(3):
            self.assertEqual(0, self.sweep().orphans)
        self.assertTrue(all(os.path.exists(path) for path in restored))
        self.assertEqual(3, transcripts.summary(self.conn, self.root)["orphans"])

    def test_a_file_whose_newest_row_is_its_purge_is_removed(self) -> None:
        source = self.transcript("session.jsonl", synthetic(3))
        self.deliver("session-end", transcript_path=source)
        (kept,) = self.files()
        (archived,) = self.rows()
        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, archive_path, archive_sha256, reason) VALUES (?,?,?,?,?,?,?,?)",
            (
                next(self.uids),
                transcripts.PURGED,
                "confirmed",
                "valkama",
                SESSION,
                kept,
                archived["archive_sha256"],
                transcripts.RETENTION,
            ),
        )
        self.conn.commit()
        old = time.time() - transcripts.ORPHAN_GRACE_SECONDS - 1
        os.utime(os.path.join(self.root, *kept.split("/")), (old, old))
        self.assertEqual(1, self.sweep().orphans)
        self.assertEqual([], self.files())

    def test_the_summary_counts_copies_owed_orphans_and_lost(self) -> None:
        data = synthetic(3)
        self.deliver("session-end", transcript_path=self.transcript("a.jsonl", data))
        self.deliver(
            "session-end", session_id="second", transcript_path=self.transcript("b.jsonl", data * 2)
        )
        os.remove(os.path.join(self.root, "second", f"main-{sha(data * 2)[:16]}.jsonl"))
        self.place("stray/main-0123456789abcdef.jsonl", age=0)
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 0):
            self.deliver(
                "session-end", session_id="third", transcript_path=self.transcript("c.jsonl", data)
            )
        found = transcripts.summary(self.conn, self.root)
        self.assertEqual(
            {"archived": 1, "bytes": len(data), "lost": 1, "pending": 1, "orphans": 1},
            {key: found[key] for key in ("archived", "bytes", "lost", "pending", "orphans")},
        )
        self.assertTrue(found["oldest_pending"])

    def test_a_sweep_out_of_time_starts_nothing(self) -> None:
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 0):
            self.deliver("session-end", transcript_path=self.transcript("a.jsonl", synthetic(2)))
        self.assertEqual(transcripts.SweepResult(), self.sweep(seconds=-1.0))
        self.assertEqual(1, len(transcripts.pending(self.conn)))

    def test_a_store_error_stops_the_sweep(self) -> None:
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 0):
            self.deliver("session-end", transcript_path=self.transcript("a.jsonl", synthetic(2)))
        with mock.patch.object(
            transcripts, "_append", side_effect=sqlite3.OperationalError("database is locked")
        ):
            result = self.sweep()
        self.assertEqual("database is locked", result.stopped)

    def test_the_default_root_is_beside_the_configured_store(self) -> None:
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 0):
            self.deliver("session-end", transcript_path=self.transcript("a.jsonl", synthetic(2)))
        self.assertEqual(1, transcripts.sweep(self.conn).archived)
        self.assertEqual(os.path.join(os.path.dirname(self.path), "transcripts"), self.root)
        self.assertEqual(1, len(self.files()))


def compressing_volume() -> str:
    """Why the temporary directory's file system cannot compress; empty when it can."""

    with tempfile.TemporaryDirectory() as folder:
        sample = os.path.join(folder, "sample")
        with open(sample, "wb") as handle:
            handle.write(synthetic(3000))
        try:
            file_compression.compress(sample)
        except file_compression.UnsupportedError as refusal:
            return f"no file compression here: {refusal}"
    return ""


class CompressorCase(ArchiveCase):
    def ended(self, session: str, data: bytes) -> str:
        """End a session with this transcript; the absolute path of its copy."""

        source = self.transcript(f"{session}.jsonl", data)
        self.deliver("session-end", session_id=session, transcript_path=source)
        return os.path.join(self.root, session, f"main-{sha(data)[:16]}.jsonl")


class CompressionTests(CompressorCase):
    """Copies the file system really compressed, read by what reads the archive."""

    def setUp(self) -> None:
        if reason := compressing_volume():
            self.skipTest(reason)
        super().setUp()

    def test_a_copy_takes_less_room_and_is_the_same_file_to_every_reader(self) -> None:
        data = synthetic(3000)
        path = self.ended(SESSION, data)
        before = os.stat(path)
        self.assertEqual(len(data), file_compression.size_on_disk(path), "the hook compresses")
        self.assertEqual(len(data), transcripts.summary(self.conn, self.root)["disk_bytes"])

        self.assertFalse(transcripts.Compressor(self.root).run(seconds=60))

        self.assertLess(file_compression.size_on_disk(path), len(data) / 2)
        after = os.stat(path)
        self.assertEqual(
            (len(data), before.st_mtime_ns, before.st_ino),
            (os.path.getsize(path), after.st_mtime_ns, after.st_ino),
        )
        with open(path, "rb") as handle:
            handle.seek(len(data) // 2)
            self.assertEqual(data[len(data) // 2 :], handle.read())
            handle.seek(0)
            self.assertEqual(self.rows()[0]["archive_sha256"], sha(handle.read()))
        found = transcripts.summary(self.conn, self.root)
        self.assertEqual((1, len(data), 0), (found["archived"], found["bytes"], found["orphans"]))
        self.assertEqual(file_compression.size_on_disk(path), found["disk_bytes"])

        removed = transcripts.purge_on_request(self.conn, sessions=[SESSION], root=self.root)
        self.assertEqual((1, len(data)), (removed.files, removed.bytes))
        self.assertEqual([], self.files())

    def test_a_report_asks_for_the_room_of_a_compressed_copy_once(self) -> None:
        data = synthetic(3000)
        path = self.ended(SESSION, data)
        noise = self.ended("noise", os.urandom(100_000))
        self.assertFalse(transcripts.Compressor(self.root).run(seconds=60))
        room = file_compression.size_on_disk(path) + 100_000
        self.assertEqual(room, transcripts.summary(self.conn, self.root)["disk_bytes"])

        with mock.patch.object(
            file_compression, "size_on_disk", side_effect=os.path.getsize
        ) as asked:
            self.assertEqual(room, transcripts.summary(self.conn, self.root)["disk_bytes"])
            self.assertEqual(
                [os.path.normcase(noise)],
                [os.path.normcase(call.args[0]) for call in asked.call_args_list],
                "only the copy that may still be compressed is asked again",
            )
            os.utime(path, ns=(1, 1))
            changed = transcripts.summary(self.conn, self.root)["disk_bytes"]
        self.assertEqual(len(data) + 100_000, changed, "a file written again is asked anew")

    def test_neither_a_compressed_copy_nor_one_that_cannot_shrink_is_tried_again(self) -> None:
        self.ended(SESSION, synthetic(3000))
        noise = self.ended("noise", os.urandom(100_000))
        compressor = transcripts.Compressor(self.root)
        self.assertFalse(compressor.run(seconds=60))
        self.assertEqual(100_000, file_compression.size_on_disk(noise))
        with mock.patch.object(file_compression, "compress") as again:
            self.assertFalse(compressor.run(seconds=60))
        again.assert_not_called()

    def test_a_reader_with_the_copy_open_goes_on_reading_it(self) -> None:
        data = synthetic(3000)
        path = self.ended(SESSION, data)
        with open(path, "rb", buffering=0) as reader:
            start = reader.read(1000)
            transcripts.Compressor(self.root).run(seconds=60)
            self.assertLess(file_compression.size_on_disk(path), len(data))
            self.assertEqual(data, start + reader.read())

    def test_a_process_killed_while_compressing_leaves_the_whole_copy(self) -> None:
        data = synthetic(180_000)
        path = self.ended(SESSION, data)
        child = subprocess.Popen(
            [
                sys.executable,
                "-c",
                "import sys; from server import file_compression\n"
                "print('started', flush=True); file_compression.compress(sys.argv[1])",
                path,
            ],
            cwd=ROOT,
            stdout=subprocess.PIPE,
        )
        with child:
            assert child.stdout is not None
            self.assertEqual(b"started", child.stdout.readline().strip())
            time.sleep(0.05)
            child.kill()
        with open(path, "rb") as handle:
            self.assertEqual(sha(data), sha(handle.read()))
        transcripts.Compressor(self.root).run(seconds=60)
        self.assertLess(file_compression.size_on_disk(path), len(data))
        with open(path, "rb") as handle:
            self.assertEqual(sha(data), sha(handle.read()))

    def test_the_background_loop_compresses_what_the_archive_holds(self) -> None:
        data = synthetic(3000)
        path = self.ended(SESSION, data)
        said: list[str] = []
        with mock.patch.object(housekeeping, "ARCHIVE_COMPRESSION_BACKLOG_PAUSE_SECONDS", 0.01):
            loop = housekeeping.start_archive_compression(said.append)
            assert loop is not None
            try:
                deadline = time.monotonic() + 30
                while file_compression.size_on_disk(path) == len(data):
                    self.assertLess(time.monotonic(), deadline, said)
                    time.sleep(0.01)
            finally:
                loop.stop()
        self.assertEqual([], said)


class CompressorPortionTests(CompressorCase):
    """How the work is divided, with the file system's part replaced: runs on any system."""

    def setUp(self) -> None:
        super().setUp()
        self.paths = [self.ended(f"s{n}", synthetic(5, f"s{n}")) for n in range(3)]
        self.tried: list[str] = []
        self.failure: OSError | None = None
        self.clock = 0.0

        def compress(path: str) -> bool:
            self.tried.append(path)
            self.clock += 1.0
            if self.failure is not None:
                raise self.failure
            return True

        for target, name, stand_in in (
            (file_compression, "compress", compress),
            (file_compression, "size_on_disk", os.path.getsize),
            (transcripts.time, "monotonic", lambda: self.clock),
        ):
            patch = mock.patch.object(target, name, stand_in)
            patch.start()
            self.addCleanup(patch.stop)

    def test_a_portion_stops_at_its_time_and_the_next_goes_on_from_there(self) -> None:
        with open(os.path.join(self.root, "s0", ".x.partial"), "wb") as handle:
            handle.write(b"half")
        compressor = transcripts.Compressor(self.root)
        self.assertTrue(compressor.run(seconds=1.5))
        self.assertEqual(self.paths[:2], self.tried)
        self.assertFalse(compressor.run(seconds=1.5))
        self.assertEqual(self.paths, self.tried)

    def test_a_copy_that_fails_is_left_until_the_archive_is_listed_again(self) -> None:
        self.failure = PermissionError("busy")
        compressor = transcripts.Compressor(self.root)
        self.assertFalse(compressor.run(seconds=60))
        self.assertEqual(self.paths, self.tried)
        for path in self.paths:
            self.assertTrue(os.path.isfile(path))
        self.failure = None
        self.assertFalse(compressor.run(seconds=60))
        self.assertEqual(self.paths * 2, self.tried)

    def test_a_volume_that_cannot_compress_is_asked_once(self) -> None:
        self.failure = file_compression.UnsupportedError("not on this volume")
        compressor = transcripts.Compressor(self.root)
        self.assertFalse(compressor.run(seconds=60))
        self.assertFalse(compressor.run(seconds=60))
        self.assertEqual(self.paths[:1], self.tried)

    def test_no_loop_starts_where_the_system_cannot_compress(self) -> None:
        with mock.patch.object(file_compression, "available", return_value=False):
            self.assertIsNone(housekeeping.start_archive_compression(self.fail))


class PurgeOnRequestTests(ArchiveCase):
    """`valkama transcripts purge`: deletion when a person asks, whatever retention says."""

    def setUp(self) -> None:
        super().setUp()
        self.mine = synthetic(5, marker="mine")
        self.theirs = synthetic(9, marker="theirs")
        self.deliver("session-end", transcript_path=self.transcript("mine.jsonl", self.mine))
        self.deliver(
            "session-end",
            session_id=OTHER,
            transcript_path=self.transcript("theirs.jsonl", self.theirs),
        )
        self.mine_copy = f"{SESSION}/main-{sha(self.mine)[:16]}.jsonl"
        self.their_copy = f"{OTHER}/main-{sha(self.theirs)[:16]}.jsonl"
        self.assertEqual(sorted([self.mine_copy, self.their_copy]), self.files())

    def purge(self, **options: object) -> transcripts.PurgeResult:
        return transcripts.purge_on_request(self.conn, root=self.root, **options)

    def open_item(self) -> None:
        planning.create_planning_space(self.conn, name="Test", key="TST")
        reference = planning.create_work_item(self.conn, space="TST", title="open")["reference"]
        planning.attach_ref(self.conn, reference, "session", SESSION)
        self.conn.commit()

    def test_a_named_session_goes_now_even_with_an_open_item_and_others_stay(self) -> None:
        self.open_item()
        result = self.purge(sessions=[SESSION])
        self.assertEqual(
            transcripts.PurgeResult(
                dry_run=False, sessions=1, files=1, bytes=len(self.mine), open_items=1
            ),
            result,
        )
        self.assertEqual([self.their_copy], self.files())
        (purge,) = self.rows(transcripts.PURGED)
        self.assertEqual(
            (self.mine_copy, sha(self.mine), transcripts.ON_REQUEST, SESSION),
            (purge["archive_path"], purge["archive_sha256"], purge["reason"], purge["session_id"]),
        )
        # Retention's own sweep does not bring it back or touch the other copy.
        self.assertEqual(0, self.sweep().archived)
        self.assertEqual([self.their_copy], self.files())

    def test_the_summary_names_no_session_path_or_content(self) -> None:
        self.open_item()
        text = transcripts.render_purge(self.purge(sessions=[SESSION]))
        for secret in (SESSION, OTHER, self.root, self.client, "mine", "theirs"):
            self.assertNotIn(secret, text)
        self.assertIn("1 file(s)", text)
        self.assertIn("1 open work item(s)", text)

    def test_a_dry_run_counts_and_changes_nothing(self) -> None:
        before = self.rows(transcripts.PURGED)
        result = self.purge(sessions=[SESSION, OTHER], dry_run=True)
        self.assertEqual(
            (2, 2, len(self.mine) + len(self.theirs)),
            (
                result.sessions,
                result.files,
                result.bytes,
            ),
        )
        self.assertEqual(before, self.rows(transcripts.PURGED))
        self.assertEqual(sorted([self.mine_copy, self.their_copy]), self.files())
        self.assertIn("dry run", transcripts.render_purge(result))

    def test_before_selects_sessions_whose_last_activity_is_earlier(self) -> None:
        self.conn.execute("UPDATE sessions SET last_seen = ? WHERE id = ?", (LAST_SEEN, SESSION))
        self.conn.commit()
        result = self.purge(before=transcripts.before_argument("2026-02-01"))
        self.assertEqual(1, result.sessions)
        self.assertEqual([self.their_copy], self.files())
        # Both filters given: a session must match both.
        self.assertEqual(0, self.purge(sessions=[OTHER], before="2026-02-01T00:00:00Z").sessions)
        self.assertEqual([self.their_copy], self.files())

    def test_an_owed_copy_is_settled_and_never_made_later(self) -> None:
        with mock.patch.object(transcripts, "HOOK_MAX_BYTES", 0):
            self.deliver(
                "session-end",
                session_id="third",
                transcript_path=self.transcript("third.jsonl", synthetic(2)),
            )
        self.assertEqual(1, len(transcripts.pending(self.conn)))
        self.assertEqual(1, self.purge(sessions=["third"]).owed)
        self.assertEqual([], transcripts.pending(self.conn))
        self.assertEqual(0, self.sweep().archived)
        self.assertFalse(os.path.exists(os.path.join(self.root, "third")))

    def test_a_named_sessions_copy_without_a_row_goes_too(self) -> None:
        stray = os.path.join(self.root, SESSION, "main-0123456789abcdef.jsonl")
        with open(stray, "wb") as handle:
            handle.write(b"{}\n")
        result = self.purge(sessions=[SESSION])
        self.assertEqual(2, result.files)
        self.assertEqual([self.their_copy], self.files())
        reasons = {row["archive_path"]: row["reason"] for row in self.rows(transcripts.PURGED)}
        self.assertEqual(transcripts.ON_REQUEST, reasons[f"{SESSION}/main-0123456789abcdef.jsonl"])

    def test_a_request_must_name_something(self) -> None:
        with self.assertRaises(ValueError):
            self.purge()
        for bad in ("yesterday", "2026-13-01"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                transcripts.before_argument(bad)
        self.assertEqual("2026-02-01T00:00:00Z", transcripts.before_argument("2026-02-01"))
        self.assertEqual(
            "2026-01-31T21:00:00Z", transcripts.before_argument("2026-02-01T00:00:00+03:00")
        )

    def test_the_command_line(self) -> None:
        from server import cli

        self.conn.commit()
        for argv, expected in (
            (["transcripts", "purge", "--session", SESSION, "--dry-run"], "would remove 1 file(s)"),
            (["transcripts", "purge", "--session", SESSION], "removed 1 file(s)"),
        ):
            with self.subTest(argv=argv):
                printed = io.StringIO()
                with mock.patch.object(sys, "stdout", printed):
                    cli.main(argv)
                self.assertIn(expected, printed.getvalue())
                self.assertNotIn(SESSION, printed.getvalue())
        self.assertEqual([self.their_copy], self.files())
        with mock.patch.object(sys, "stderr", io.StringIO()), self.assertRaises(SystemExit):
            cli.main(["transcripts", "purge"])


class HookProcessTests(unittest.TestCase):
    """The real `valkama hook` entry point as a client runs it, against a synthetic transcript."""

    def setUp(self) -> None:
        self.home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.home.cleanup)
        self.path = os.path.join(self.home.name, "store", "valkama.sqlite3")
        self.env = {
            **os.environ,
            "VALKAMA_DB": self.path,
            "HOME": self.home.name,
            "USERPROFILE": self.home.name,
        }
        with mock.patch.dict(os.environ, self.env):
            store.connect().close()
        self.client = os.path.join(self.home.name, "client")
        os.makedirs(self.client)

    def hook(self, event: str, payload: dict) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, os.path.join(ROOT, "valkama.py"), "hook", "claude", event],
            input=json.dumps(payload).encode("utf-8"),
            capture_output=True,
            env=self.env,
            timeout=60,
            check=False,
        )

    def transcript(self, name: str, data: bytes) -> str:
        path = os.path.join(self.client, name)
        with open(path, "wb") as handle:
            handle.write(data)
        return path

    def connect(self) -> sqlite3.Connection:
        with mock.patch.dict(os.environ, self.env):
            conn = store.connect()
        self.addCleanup(conn.close)
        return conn

    def end(self, session_id: str, transcript_path: str) -> None:
        done = self.hook(
            "session-end",
            {
                "session_id": session_id,
                "transcript_path": transcript_path,
                "hook_event_name": "SessionEnd",
                "reason": "exit",
            },
        )
        self.assertEqual((0, b""), (done.returncode, done.stdout), done.stderr[:400])

    def test_the_hook_archives_small_defers_large_and_survives_missing(self) -> None:
        small = synthetic(20)
        large = synthetic(1) * (transcripts.HOOK_MAX_BYTES // len(synthetic(1)) + 10)
        self.end("small", self.transcript("small.jsonl", small))
        self.end("large", self.transcript("large.jsonl", large))
        self.end("missing", os.path.join(self.client, "missing.jsonl"))
        extended = self.transcript("extended.jsonl", synthetic(3))
        self.end("extended", "\\\\?\\" + extended)

        conn = self.connect()
        ended = {
            row[0]
            for row in conn.execute(
                "SELECT session_id FROM execution_events WHERE kind = 'session_end'"
            )
        }
        self.assertEqual({"small", "large", "missing", "extended"}, ended)
        archived = {
            row["session_id"]: row
            for row in conn.execute(
                "SELECT * FROM execution_events WHERE kind = ?", (transcripts.ARCHIVED,)
            )
        }
        self.assertEqual({"small", "extended"}, set(archived))
        self.assertEqual(sha(small), archived["small"]["archive_sha256"])
        self.assertEqual(extended, archived["extended"]["transcript_path"])
        self.assertEqual(
            {"large", "missing"}, {owed.session_id for owed in transcripts.pending(conn)}
        )

        result = transcripts.sweep(conn, root=transcripts.directory(self.path))
        self.assertEqual((1, 1), (result.archived, result.missing))
        (copied,) = conn.execute(
            "SELECT archive_path, archive_sha256 FROM execution_events"
            " WHERE kind = ? AND session_id = 'large'",
            (transcripts.ARCHIVED,),
        ).fetchall()
        self.assertEqual(sha(large), copied[1])
        root = transcripts.directory(self.path)
        with open(os.path.join(root, *copied[0].split("/")), "rb") as handle:
            self.assertEqual(sha(large), sha(handle.read()))


if __name__ == "__main__":
    unittest.main()
