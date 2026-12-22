"""A notification's type and the tool call that ends a wait, as the hooks record them.

The types and what each says come from Claude Code's hook documentation (the
`Notification` matcher table): a permission prompt, an elicitation and the Enter a
paused task waits for wait for the person in the middle of a turn; the rest say
nothing of the turn: a sign-in, and `idle_prompt`, which comes a minute after `Stop`
already ended it. A row with no type is what every notice was before the type was kept, and keeps
the reading it had: a wait for the person.

The live reading these records make is `test_planning_live_work`'s; here are what is
kept, what a session row does with it, and what a tool call reads and writes.
"""

from __future__ import annotations

import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

from server import sessions, store
from server.hooks import entry, ingest, normalize, notify, spool, turns

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SESSION = "6f1c2a8e-0000-4000-8000-000000000001"

#: The `Notification` matcher values of https://code.claude.com/docs/en/hooks.md, its
#: matcher table as read on 2026-11-28, copied by hand: the oracle for the allowlist.
DOCUMENTED_TYPES = (
    "permission_prompt",
    "idle_prompt",
    "auth_success",
    "auth_storage_failure",
    "elicitation_dialog",
    "elicitation_url_dialog",
    "elicitation_complete",
    "elicitation_response",
    "agent_needs_input",
    "agent_completed",
    "quota_auto_resume_fired",
    "quota_auto_resume_stale",
    "quota_auto_resume_disabled",
    "plugin_notification",
)


class Uids:
    """Event ids for one test, each new."""

    def __init__(self) -> None:
        self.count = 0

    def __call__(self) -> str:
        self.count += 1
        return f"00000000-0000-4000-8000-{self.count:012d}"


def event(
    name: str,
    uid: str,
    at: str,
    *,
    agent: str | None = None,
    session: str = SESSION,
    **fields: str,
) -> normalize.HookEvent:
    payload: dict[str, object] = {"session_id": session, **fields}
    if agent is not None:
        payload["agent_id"] = agent
    record = normalize.lifecycle_event("claude", name, payload, event_uid=uid, occurred_at=at)
    assert record is not None
    return record


def minute(n: int) -> str:
    return f"2026-10-31T10:{n:02d}:00.000Z"


class KeptTypeTests(unittest.TestCase):
    def kept(self, payload: dict) -> str | None:
        record = normalize.lifecycle_event(
            "claude",
            "notification",
            {"session_id": SESSION, **payload},
            event_uid="00000000-0000-4000-8000-000000000001",
            occurred_at=minute(0),
        )
        assert record is not None
        return record.reason

    def test_a_documented_type_is_kept_as_it_came(self) -> None:
        self.assertEqual(set(DOCUMENTED_TYPES), set(turns.NOTIFICATION_TYPES))
        for value in DOCUMENTED_TYPES:
            with self.subTest(value):
                self.assertEqual(value, self.kept({"notification_type": value}))

    def test_any_other_value_is_kept_as_other(self) -> None:
        for value in ("brand_new_type", "Permission_Prompt", "", " permission_prompt", 7, [1]):
            with self.subTest(value=value):
                self.assertEqual(turns.OTHER, self.kept({"notification_type": value}))

    def test_a_notice_with_no_type_keeps_none(self) -> None:
        self.assertIsNone(self.kept({}))
        self.assertIsNone(self.kept({"notification_type": None}))

    def test_the_notice_text_is_never_kept(self) -> None:
        record = normalize.lifecycle_event(
            "claude",
            "notification",
            {
                "session_id": SESSION,
                "message": "Claude needs your permission to use Bash",
                "title": "Permission",
                "notification_type": "permission_prompt",
            },
            event_uid="00000000-0000-4000-8000-000000000001",
            occurred_at=minute(0),
        )
        self.assertNotIn("Bash", json.dumps(record.__dict__ if record else {}))

    def test_another_event_keeps_no_type(self) -> None:
        record = event("stop", "00000000-0000-4000-8000-000000000001", minute(0))
        self.assertIsNone(record.reason)
        typed = event(
            "stop",
            "00000000-0000-4000-8000-000000000002",
            minute(0),
            notification_type="idle_prompt",
        )
        self.assertIsNone(typed.reason)


class SpoolLineTests(unittest.TestCase):
    def back(
        self, record: normalize.HookEvent, **changed: object
    ) -> tuple[normalize.HookEvent, str] | None:
        line = json.loads(spool_line(record))
        line.update(changed)
        return normalize.read_spool_line(line)

    def test_a_typed_notice_and_a_resume_come_back_as_they_went(self) -> None:
        notice = event("notification", Uids()(), minute(0), notification_type="idle_prompt")
        resumed = normalize.resume_event(
            "post-tool-use-failure",
            {"session_id": SESSION, "agent_id": "a1"},
            event_uid="00000000-0000-4000-8000-000000000009",
            occurred_at=minute(1),
        )
        assert resumed is not None
        for record in (notice, resumed):
            with self.subTest(record.kind):
                read = self.back(record)
                assert read is not None
                self.assertEqual(record, read[0])

    def test_a_notice_whose_type_was_never_kept_this_way_is_set_aside(self) -> None:
        notice = event("notification", Uids()(), minute(0), notification_type="permission_prompt")
        self.assertIsNone(self.back(notice, reason="Claude needs your permission"))

    def test_a_question_comes_back_as_one_and_no_other_notice_can(self) -> None:
        for sent, kept in (("permission_prompt", turns.QUESTION), ("elicitation_dialog", None)):
            with self.subTest(sent):
                notice = normalize.lifecycle_event(
                    "claude",
                    "notification",
                    {"session_id": SESSION, "notification_type": sent},
                    event_uid="00000000-0000-4000-8000-000000000001",
                    occurred_at=minute(0),
                    question=True,
                )
                assert notice is not None
                self.assertEqual(kept, notice.source)
                self.assertEqual((notice, "2026-10-31T11:00:00.000Z"), self.back(notice))
                self.assertIsNone(self.back(notice, source="AskUserQuestion"))
                self.assertIsNone(self.back(notice, source=turns.QUESTION, reason="idle_prompt"))

    def test_a_resume_under_a_hook_that_cannot_record_one_is_set_aside(self) -> None:
        resumed = normalize.resume_event(
            "post-tool-use",
            {"session_id": SESSION},
            event_uid="00000000-0000-4000-8000-000000000009",
            occurred_at=minute(1),
        )
        assert resumed is not None
        self.assertIsNone(self.back(resumed, hook_event="Stop"))


def spool_line(record: normalize.HookEvent) -> bytes:
    return normalize.spool_line(record, spooled_at="2026-10-31T11:00:00.000Z", reason="busy")


class StoreCase(unittest.TestCase):
    """A throwaway store at the current schema, as the hooks find it."""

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
        os.environ.pop("VALKAMA_PROTECTED_STORE", None)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.uid = Uids()

    def write(self, *records: normalize.HookEvent) -> None:
        conn = ingest.open_light(self.path, store.STORE_SCHEMA_VERSION)
        try:
            ingest.write(conn, [(record, None) for record in records], delivery="direct")
        finally:
            conn.close()

    def lived(self, *names: str, agent: str | None = None, **fields: str) -> None:
        """These events of the session, a minute apart, the last with `fields`."""

        self.write(
            *(
                event(
                    name,
                    self.uid(),
                    minute(index),
                    agent=agent,
                    **(fields if index == len(names) - 1 else {}),
                )
                for index, name in enumerate(names)
            )
        )

    def attention(self, session: str = SESSION) -> str:
        row = self.conn.execute(
            "SELECT attention FROM sessions WHERE id = ?", (session,)
        ).fetchone()
        return str(row[0])

    def rows(self, kind: str) -> list:
        return self.conn.execute(
            "SELECT * FROM execution_events WHERE kind = ? ORDER BY id", (kind,)
        ).fetchall()

    def waits(self, agent: str | None = None) -> bool:
        conn = entry_connect(self.path)
        try:
            return turns.waits(conn, SESSION, agent)
        finally:
            conn.close()


def entry_connect(path: str) -> sqlite3.Connection:
    """The read-only connection the hook opens."""

    conn = notify.connect(path)
    assert conn is not None
    return conn


class SessionRowTests(StoreCase):
    def test_only_a_notice_that_waits_for_the_person_blocks_the_session(self) -> None:
        for value, expected in (
            ("permission_prompt", "blocked"),
            ("elicitation_dialog", "blocked"),
            (None, "blocked"),
            ("idle_prompt", ""),
            ("auth_success", ""),
            ("brand_new_type", ""),
        ):
            with self.subTest(value=value):
                session = f"S-{value}"
                fields = {} if value is None else {"notification_type": value}
                self.write(
                    event("user-prompt-submit", self.uid(), minute(0), session=session),
                    event("notification", self.uid(), minute(1), session=session, **fields),
                )
                self.assertEqual(expected, self.attention(session))

    def test_an_idle_prompt_after_the_turn_end_rings_nothing_again(self) -> None:
        self.lived("user-prompt-submit", "stop")
        self.assertEqual(sessions.WAITING_ATTENTION, self.attention())
        self.conn.execute("UPDATE sessions SET attention_seen = 1 WHERE id = ?", (SESSION,))
        self.conn.commit()
        self.write(event("notification", self.uid(), minute(2), notification_type="idle_prompt"))
        row = self.conn.execute(
            "SELECT attention, attention_seen FROM sessions WHERE id = ?", (SESSION,)
        ).fetchone()
        self.assertEqual((sessions.WAITING_ATTENTION, 1), tuple(row), "the person saw it")

    def test_a_resume_clears_what_the_notice_blocked(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        self.assertEqual("blocked", self.attention())
        resumed = normalize.resume_event(
            "post-tool-use", {"session_id": SESSION}, event_uid=self.uid(), occurred_at=minute(5)
        )
        assert resumed is not None
        self.write(resumed)
        self.assertEqual("", self.attention())


class WaitsTests(StoreCase):
    def test_a_notice_that_waits_for_the_person_is_a_wait(self) -> None:
        for value in (*sorted(turns.ASKS), None):
            with self.subTest(value=value):
                fields = {} if value is None else {"notification_type": value}
                self.lived("user-prompt-submit", "notification", **fields)
                self.assertTrue(self.waits())

    def test_no_other_last_event_is_a_wait(self) -> None:
        cases: tuple[tuple[tuple[str, ...], dict[str, str]], ...] = (
            (("user-prompt-submit",), {}),
            (("user-prompt-submit", "stop"), {}),
            (("user-prompt-submit", "notification"), {"notification_type": "idle_prompt"}),
            (("user-prompt-submit", "notification"), {"notification_type": "auth_success"}),
            (("user-prompt-submit", "notification"), {"notification_type": "brand_new_type"}),
        )
        for names, fields in cases:
            with self.subTest(names=names, fields=fields):
                self.lived(*names, **fields)
                self.assertFalse(self.waits())

    def test_a_notice_that_says_nothing_of_the_turn_leaves_a_wait_standing(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        self.lived("notification", notification_type="auth_success")
        self.assertTrue(self.waits())

    def test_a_wait_ends_with_its_turn_or_its_session(self) -> None:
        for end in ("stop", "session-end"):
            with self.subTest(end=end):
                session = f"S-{end}"
                self.write(
                    event("user-prompt-submit", self.uid(), minute(0), session=session),
                    event(
                        "notification",
                        self.uid(),
                        minute(1),
                        session=session,
                        notification_type="permission_prompt",
                    ),
                    event(end, self.uid(), minute(2), session=session),
                )
                conn = entry_connect(self.path)
                try:
                    self.assertFalse(turns.waits(conn, session, None))
                finally:
                    conn.close()

    def test_a_compaction_answers_no_wait(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        self.lived("pre-compact", "session-start", source="compact")
        self.assertTrue(self.waits())

    def test_the_key_is_the_session_and_the_agent(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        self.assertFalse(self.waits("a1"), "a subagent's call does not answer its parent's wait")
        self.lived("notification", agent="a2", notification_type="permission_prompt")
        self.assertTrue(self.waits("a2"))
        self.assertTrue(self.waits(), "the parent's own wait stands beside the subagent's")

    def steps(self, earlier: int) -> int:
        """SQLite's VM steps for a subagent's read, `earlier` parent rows before its start.

        Those rows arrived before the subagent started, as a real run has them: the read
        takes the rows that arrived since its start happened.
        """

        session = f"S-{earlier}"
        self.write(event("user-prompt-submit", self.uid(), minute(0), session=session))
        self.conn.executemany(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, received_at) VALUES (?, 'planning_call', 'confirmed', 'hook', ?, ?)",
            [(self.uid(), session, "2026-10-31T10:00:30.000Z") for _ in range(earlier)],
        )
        self.conn.commit()
        self.write(event("subagent-start", self.uid(), minute(1), session=session, agent="a1"))
        conn = entry_connect(self.path)
        try:
            conn.execute("SELECT 1 FROM execution_events LIMIT 1").fetchall()  # load the schema
            counted = [0]

            def step() -> int:
                counted[0] += 1
                return 0

            conn.set_progress_handler(step, 1)
            self.assertFalse(turns.waits(conn, session, "a1"))
            conn.set_progress_handler(None, 1)
        finally:
            conn.close()
        return counted[0]

    def test_a_notice_the_stores_clock_stamped_before_its_time_is_still_read(self) -> None:
        """The store's clock reads behind a hook's: a notice of .300 is stamped .290.

        A prompt of .295 that the spool delivers next is then the newest row, though the
        notice happened after it, and arrived, by the store's clock, before it happened.
        """

        self.conn.executemany(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " occurred_at, received_at, session_id, reason, delivery)"
            " VALUES (?, ?, 'confirmed', 'hook', ?, ?, ?, ?, ?)",
            [
                (self.uid(), "prompt", minute(0), minute(0), SESSION, None, "direct"),
                (
                    self.uid(),
                    "attention",
                    "2026-10-31T10:05:00.300Z",
                    "2026-10-31T10:05:00.290Z",
                    SESSION,
                    "permission_prompt",
                    "direct",
                ),
                (
                    self.uid(),
                    "prompt",
                    "2026-10-31T10:05:00.295Z",
                    "2026-10-31T10:05:01.000Z",
                    SESSION,
                    None,
                    "spooled",
                ),
            ],
        )
        self.conn.commit()
        self.assertTrue(self.waits())

    def test_a_subagents_read_stops_at_its_start_however_long_the_session(self) -> None:
        few, many = self.steps(100), self.steps(10_000)
        self.assertGreater(few, 0)
        self.assertLessEqual(many, few + 20, f"{few} steps behind 100 rows, {many} behind 10 000")

    def test_the_read_walks_the_sessions_index_and_scans_no_table(self) -> None:
        plan = self.conn.execute("EXPLAIN QUERY PLAN " + turns._LAST, (SESSION, "")).fetchall()
        details = " | ".join(str(row[-1]) for row in plan)
        self.assertEqual(1, len(plan), details)
        self.assertIn("USING INDEX execution_events_session", details)
        self.assertNotIn("SCAN", details)

    def test_the_read_of_what_happened_last_scans_no_table(self) -> None:
        plan = self.conn.execute(
            "EXPLAIN QUERY PLAN " + turns._HAPPENED_LAST, (SESSION, "", 1)
        ).fetchall()
        searches = [str(row[-1]) for row in plan if str(row[-1]).startswith(("SEARCH", "SCAN"))]
        self.assertEqual(4, len(searches), searches)
        for detail in searches:
            self.assertRegex(
                detail, r"^SEARCH \w+ USING (INDEX execution_events_session|INTEGER PRIMARY KEY)"
            )


class ToolCallTests(StoreCase):
    """`valkama hook claude post-tool-use` in-process: what one tool call reads and writes."""

    def call(
        self, hook: str = "post-tool-use", *, client: str = "claude", **fields: object
    ) -> None:
        payload = {
            "session_id": SESSION,
            "hook_event_name": normalize.RESUME_HOOKS[hook],
            "tool_name": "Bash",
            "tool_input": {"command": "ls"},
            **fields,
        }
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            code = entry.main(
                [client, hook], io.BytesIO(json.dumps(payload).encode()), io.BytesIO()
            )
        self.assertEqual((0, ""), (code, err.getvalue()))

    def test_a_tool_call_after_a_wait_records_one_resume_and_the_next_none(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        self.call()
        (resumed,) = self.rows(turns.RESUME)
        self.assertEqual(
            ("PostToolUse", SESSION, None, "hook", "direct"),
            (
                resumed["hook_event"],
                resumed["session_id"],
                resumed["agent_id"],
                resumed["identity_source"],
                resumed["delivery"],
            ),
        )
        self.assertEqual("", self.attention())
        self.call()
        self.assertEqual(1, len(self.rows(turns.RESUME)), "nothing waits any more")

    def test_two_parallel_calls_after_one_permission_record_one_resume(self) -> None:
        """Both calls read the wait before either writes; each opens its own connections."""

        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        read = turns.waits
        both_read = threading.Barrier(2, timeout=10)
        local = threading.local()

        def waits(conn: sqlite3.Connection, session_id: object, agent_id: object) -> bool:
            answer = read(conn, session_id, agent_id)
            if not getattr(local, "read", False):
                local.read = True
                both_read.wait()
            return answer

        payload = json.dumps(
            {
                "session_id": SESSION,
                "hook_event_name": "PostToolUse",
                "tool_name": "Bash",
                "tool_input": {"command": "ls"},
            }
        ).encode()
        codes: list[int] = []

        def call() -> None:
            codes.append(entry.main(["claude", "post-tool-use"], io.BytesIO(payload), io.BytesIO()))

        err = io.StringIO()
        with mock.patch.object(turns, "waits", waits), mock.patch.object(sys, "stderr", err):
            calls = [threading.Thread(target=call) for _ in range(2)]
            for thread in calls:
                thread.start()
            for thread in calls:
                thread.join(30)
        self.assertEqual(([0, 0], ""), (codes, err.getvalue()))
        self.assertEqual([], spool.pending(spool.directory(self.path)))
        self.assertEqual(1, len(self.rows(turns.RESUME)))

    def test_a_resume_the_spool_delivers_after_the_wait_ended_adds_none(self) -> None:
        """A call's resume waits in the spool; the next call ends the same wait directly."""

        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        with mock.patch.object(ingest, "open_light", side_effect=ingest.UnwritableError("busy")):
            self.call()
        self.call()
        conn = ingest.open_light(self.path, store.STORE_SCHEMA_VERSION)
        try:
            self.assertEqual(0, ingest.drain(conn, spool.directory(self.path)).inserted)
        finally:
            conn.close()
        self.assertEqual([], spool.pending(spool.directory(self.path)))
        self.assertEqual(1, len(self.rows(turns.RESUME)))

    def test_a_late_tool_call_after_the_turn_ended_reopens_nothing(self) -> None:
        self.write(
            event("user-prompt-submit", self.uid(), minute(0)),
            event("notification", self.uid(), minute(1), notification_type="permission_prompt"),
            event("stop", self.uid(), minute(2)),
        )
        self.call()
        self.assertEqual([], self.rows(turns.RESUME))
        self.assertEqual(sessions.WAITING_ATTENTION, self.attention())

    def test_a_failed_tool_call_ends_a_wait_too(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="elicitation_dialog")
        self.call("post-tool-use-failure")
        (resumed,) = self.rows(turns.RESUME)
        self.assertEqual("PostToolUseFailure", resumed["hook_event"])

    def test_a_tool_call_with_nothing_waiting_writes_nothing(self) -> None:
        self.lived("user-prompt-submit")
        before = self.conn.execute("SELECT COUNT(*) FROM execution_events").fetchone()[0]
        for hook in sorted(normalize.RESUME_HOOKS):
            self.call(hook)
        after = self.conn.execute("SELECT COUNT(*) FROM execution_events").fetchone()[0]
        self.assertEqual(before, after)

    def test_a_subagents_tool_call_leaves_its_parents_wait(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        self.call(agent_id="a1", agent_type="Explore")
        self.assertEqual([], self.rows(turns.RESUME))
        self.assertEqual("blocked", self.attention())

    def test_a_subagents_own_wait_is_ended_by_its_own_call(self) -> None:
        self.lived(
            "subagent-start", "notification", agent="a1", notification_type="permission_prompt"
        )
        self.call(agent_id="a1", agent_type="Explore")
        (resumed,) = self.rows(turns.RESUME)
        self.assertEqual("a1", resumed["agent_id"])
        self.assertEqual("", self.attention(sessions.subagent_session_id(SESSION, "a1")))

    def drained(self, *records: normalize.HookEvent) -> None:
        """Deliver these events as a later drain of the spool does, after what is there."""

        directory = spool.directory(self.path)
        for index, record in enumerate(records):
            spool.write(
                directory,
                record,
                occurred_ns=index + 1,
                spooled_at="2026-10-31T11:00:00.000Z",
                reason="busy",
            )
        conn = ingest.open_light(self.path, store.STORE_SCHEMA_VERSION)
        try:
            self.assertEqual(len(records), ingest.drain(conn, directory).inserted)
        finally:
            conn.close()

    def resumes(self, session: str = SESSION) -> list:
        return [row for row in self.rows(turns.RESUME) if row["session_id"] == session]

    def test_a_prompt_drained_after_the_permission_it_preceded_leaves_the_wait(self) -> None:
        """The prompt of 10:01 reaches the store after the permission request of 10:02."""

        for hook in sorted(normalize.RESUME_HOOKS):
            with self.subTest(hook=hook):
                session = f"late-prompt-{hook}"
                self.write(
                    event("user-prompt-submit", self.uid(), minute(0), session=session),
                    event(
                        "notification",
                        self.uid(),
                        minute(2),
                        session=session,
                        notification_type="permission_prompt",
                    ),
                )
                self.drained(event("user-prompt-submit", self.uid(), minute(1), session=session))
                self.call(hook, session_id=session)
                self.assertEqual(1, len(self.resumes(session)))
                self.assertEqual("", self.attention(session))
                self.call(hook, session_id=session)
                self.assertEqual(1, len(self.resumes(session)), "the next call finds the resume")

    def test_a_notice_committed_before_the_resume_it_followed_is_still_the_wait(self) -> None:
        """Two hooks waiting on the store's lock commit in either order, both directly.

        A tool call ends after a granted permission and records its resume at
        10:02:00.100; a parallel call asks for another at 10:02:00.300, and that notice
        takes the lock first. The newest row is then the resume, though the notice
        happened after it.
        """

        resumed = normalize.resume_event(
            "post-tool-use",
            {"session_id": SESSION},
            event_uid=self.uid(),
            occurred_at="2026-10-31T10:02:00.100Z",
        )
        assert resumed is not None
        self.write(
            event("user-prompt-submit", self.uid(), minute(0)),
            event("notification", self.uid(), minute(1), notification_type="permission_prompt"),
            event(
                "notification",
                self.uid(),
                "2026-10-31T10:02:00.300Z",
                notification_type="permission_prompt",
            ),
        )
        self.write(resumed)
        self.assertEqual(["direct"] * 2, [row["delivery"] for row in self.rows("attention")])
        self.call()
        self.assertEqual(2, len(self.resumes()))
        self.assertEqual("", self.attention())

    def test_a_subagents_start_drained_after_its_permission_leaves_the_wait(self) -> None:
        self.write(
            event("user-prompt-submit", self.uid(), minute(0)),
            event("notification", self.uid(), minute(2), notification_type="permission_prompt"),
            event(
                "notification",
                self.uid(),
                minute(3),
                agent="a1",
                notification_type="permission_prompt",
            ),
        )
        self.drained(event("subagent-start", self.uid(), minute(1), agent="a1"))
        self.call(agent_id="a1", agent_type="Explore")
        (resumed,) = self.resumes()
        self.assertEqual("a1", resumed["agent_id"])
        self.assertEqual("blocked", self.attention(), "the parent's own wait is its own")
        self.call()
        self.assertEqual(["a1", None], [row["agent_id"] for row in self.resumes()])

    def test_a_newer_prompt_or_resume_still_ends_the_wait_whatever_arrives_late(self) -> None:
        for newer in ("user-prompt-submit", turns.RESUME):
            with self.subTest(newer=newer):
                session = f"newer-{newer}"
                if newer == turns.RESUME:
                    answer = normalize.resume_event(
                        "post-tool-use",
                        {"session_id": session},
                        event_uid=self.uid(),
                        occurred_at=minute(3),
                    )
                    assert answer is not None
                else:
                    answer = event(newer, self.uid(), minute(3), session=session)
                self.write(
                    event(
                        "notification",
                        self.uid(),
                        minute(2),
                        session=session,
                        notification_type="permission_prompt",
                    ),
                    answer,
                )
                before = len(self.resumes(session))
                self.drained(event("user-prompt-submit", self.uid(), minute(1), session=session))
                self.call(session_id=session)
                self.assertEqual(before, len(self.resumes(session)))

    def test_codex_and_a_protected_store_record_nothing(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        self.call(client="codex")
        with mock.patch.dict(os.environ, {"VALKAMA_PROTECTED_STORE": self.path}):
            self.call()
        self.assertEqual([], self.rows(turns.RESUME))

    def test_a_store_that_cannot_take_it_now_spools_it(self) -> None:
        self.lived("user-prompt-submit", "notification", notification_type="permission_prompt")
        with mock.patch.object(ingest, "open_light", side_effect=ingest.UnwritableError("busy")):
            self.call()
        (path,) = spool.pending(spool.directory(self.path))
        records = spool.read(os.path.join(spool.directory(self.path), path))
        assert records is not None
        ((record, _spooled),) = records
        assert isinstance(record, normalize.HookEvent)
        self.assertEqual((turns.RESUME, "PostToolUse"), (record.kind, record.hook_event))


class ToolCallProcessTests(StoreCase):
    def test_a_tool_call_with_nothing_waiting_loads_no_store_module(self) -> None:
        script = (
            "import io, sys\n"
            "from server.hooks import entry\n"
            "entry.main(['claude', 'post-tool-use'],"
            ' io.BytesIO(b\'{"session_id": "S", "tool_name": "Bash"}\'), io.BytesIO())\n'
            "sys.stdout.write(str('server.store' in sys.modules))\n"
        )
        done = subprocess.run(
            [sys.executable, "-c", script],
            capture_output=True,
            cwd=ROOT,
            env=dict(os.environ),
            timeout=60,
            check=True,
        )
        self.assertEqual(b"False", done.stdout, done.stderr[:400])


if __name__ == "__main__":
    unittest.main()
