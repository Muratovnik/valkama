"""A Codex rollout read into the same rows, its counters made to mean the same."""

from __future__ import annotations

import json
import os
import unittest
from unittest import mock

from server.planning import calls
from server.telemetry import usage_collect
from server.telemetry.usage_steps import PEER, PROMPT, Step, codex_step
from server.telemetry.usage_targets import CLAUDE, CODEX, Finder, Target
from tests.usage_fixtures import HOUR, Case, CodexRun, made, stamp

#: Ids of version 7, which begin with their time: a thread, a turn it ran, two threads forked
#: from it later and the turn each fork started after that.
EARLIER_THREAD = "019f0000-0000-7000-8000-000000000001"
EARLIER_TURN = "019f0000-1000-7000-8000-000000000002"
FORK = "019f0001-0000-7000-8000-000000000003"
FORK_REWRITTEN = "019f0001-0000-7000-8000-000000000004"
OWN_TURN = "019f0001-0300-7000-8000-000000000005"


class CodexCase(Case):
    def rollout(self, thread: str = "sess-1", folder: str = "2030/03/04", **meta: str) -> CodexRun:
        path = self.root / "codex" / folder / f"rollout-{thread}.jsonl"
        run = CodexRun(path, thread, **meta)
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES (?, 'codex', ?, 'active', ?, ?)",
            (thread, str(path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        return run


class CodexTests(CodexCase):
    def test_both_rollout_formats_price_each_record_at_its_date(self) -> None:
        usage = {"input_tokens": 100_000, "output_tokens": 1_000}
        records = (
            ("token_usage_record", {"usage": usage}),
            (
                "event_msg",
                {
                    "type": "token_count",
                    "info": {"total_token_usage": usage, "last_token_usage": usage},
                },
            ),
        )
        for kind, payload in records:
            for at, expected in (("2026-11-30T20:00:00Z", 0.42), ("2026-12-01T20:00:00Z", 0.53)):
                with self.subTest(kind=kind, at=at):
                    step = codex_step(
                        {"type": kind, "timestamp": at, "payload": payload},
                        {"model": "gpt-5.6-sol"},
                    )
                    self.assertIsNotNone(step)
                    assert step is not None
                    self.assertEqual(len(step.parts), 1)
                    cost = step.parts[0].cost
                    assert cost is not None
                    self.assertAlmostEqual(cost, expected)

    def test_a_turn_counts_and_the_idle_time_after_it_does_not(self) -> None:
        run = self.rollout()
        self.ticks((0, 2 * HOUR))
        run.settings(1)
        run.started(1)
        run.call(10, "c1")
        run.output(40, "c1")
        run.usage_record(50, input_tokens=1000, cached=800, output=30, reasoning=10)
        run.complete(60)
        run.started(HOUR + 60)
        run.complete(HOUR + 70)
        self.read()
        self.assertEqual(69.0, self.seconds())
        self.assertEqual(HOUR, self.run_row()["human_seconds"])

    def test_a_turn_that_starts_with_no_notice_after_a_silence_is_no_work_before_it(self) -> None:
        run = self.rollout()
        self.ticks((0, 2 * HOUR))
        run.settings(1)
        run.started(1)
        run.complete(60)
        # The next turn writes its settings and goes straight to a call.
        run.settings(HOUR)
        run.call(HOUR + 1, "c1")
        run.output(HOUR + 11, "c1")
        run.complete(HOUR + 21)
        self.read()
        self.assertEqual(59 + 20, self.seconds())
        self.assertEqual(HOUR + 1 - 60, self.run_row()["human_seconds"])

    def test_input_is_made_to_exclude_the_cache(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        run.usage_record(50, input_tokens=1000, cached=800, output=30, reasoning=10)
        run.complete(60)
        self.read()
        self.assertEqual(200, self.tokens("input_tokens"))
        self.assertEqual(800, self.tokens("cached_read_tokens"))
        self.assertEqual(30, self.tokens("output_tokens"))
        self.assertEqual(10, self.tokens("reasoning_tokens"))
        self.assertAlmostEqual(
            (200 * 2 + 800 * 0.10 + 30 * 10) / 1e6,
            sum(r["estimated_api_cost_usd"] for r in self.segments()),
        )

    def test_a_long_prompt_pays_the_long_prices_and_fast_mode_doubles_them(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1, tier="priority")
        run.started(1)
        run.usage_record(50, input_tokens=300_000, cached=0, output=1_000)
        run.complete(60)
        self.read()
        self.assertAlmostEqual(
            2 * (300_000 * 4 + 1_000 * 15) / 1e6,
            sum(r["estimated_api_cost_usd"] for r in self.segments()),
        )

    def test_an_older_rollout_counts_each_change_of_its_counters_once(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        first = {"input_tokens": 100, "cached_input_tokens": 10, "output_tokens": 1}
        run.token_count(10, first, first)
        run.token_count(11, first, first)
        second = {"input_tokens": 300, "cached_input_tokens": 110, "output_tokens": 3}
        run.token_count(
            20, second, {"input_tokens": 200, "cached_input_tokens": 100, "output_tokens": 2}
        )
        run.complete(30)
        self.read()
        self.assertEqual(90 + 100, self.tokens("input_tokens"))
        self.assertEqual(110, self.tokens("cached_read_tokens"))
        self.assertEqual(3, self.tokens("output_tokens"))

    def test_a_forked_thread_leaves_the_history_copied_into_it_to_its_own_thread(self) -> None:
        # Codex stamps the whole copy with the fork's moment, under turns of the thread it
        # came from: one with a made-up id, one with a random id, one started before.
        copied = ("rollout-2", "3f0c2a51-7d2e-4c55-9a41-0b8f6c1d2e3f", EARLIER_TURN)
        # The thread's own turn may have the same stamp: Codex rewrites a file under one time.
        for name, own_at in (("later", 12.0), ("under the copy's time", 0.4)):
            with self.subTest(case=name):
                thread = FORK if own_at > 1 else FORK_REWRITTEN
                run = self.rollout(thread, forked_from_id=EARLIER_THREAD)
                run.meta(0.1, EARLIER_THREAD)
                spent = 1_000_000
                for turn in copied:
                    run.started(0.2, turn=turn)
                    spent += 50_000
                    run.token_count(
                        0.2,
                        {"input_tokens": spent, "output_tokens": 500},
                        {"input_tokens": 50_000, "output_tokens": 500},
                    )
                run.started(0.3, turn=OWN_TURN)
                run.settings(0.3)
                run.token_count(
                    own_at,
                    {"input_tokens": spent + 700, "output_tokens": 507},
                    {"input_tokens": 700, "output_tokens": 7},
                )
                run.complete(own_at)
                self.read()
                self.assertEqual(700, self.tokens("input_tokens", thread))
                self.assertEqual(7, self.tokens("output_tokens", thread))

    def test_a_forked_thread_whose_turns_say_no_time_counts_what_follows_the_copy(self) -> None:
        run = self.rollout(FORK, forked_from_id=EARLIER_THREAD)
        run.settings(0.1)
        run.started(0.1)
        run.token_count(0.1, {"input_tokens": 900}, {"input_tokens": 900})
        run.started(5)
        run.token_count(15, {"input_tokens": 940}, {"input_tokens": 40})
        self.read()
        self.assertEqual(40, self.tokens("input_tokens", FORK))

    def test_a_rollout_rewritten_under_one_time_keeps_the_time_its_turns_ran(self) -> None:
        run = self.rollout()
        # Two turns of 20 and 5 minutes, ten minutes apart, every record under one time.
        # The first is longer than a silence may be, before the first tick and after it.
        for start, ran in ((1, 1200.0), (1801, 300.0)):
            run.started(1, turn=made(start))
            run.settings(1)
            run.call(1, f"c{start}")
            run.output(1, f"c{start}")
            run.usage_record(1, input_tokens=100, cached=0, output=10)
            run.complete(1, ran=ran)
        # The thread is taken up again, and Codex appends with true stamps.
        run.started(3000, turn=made(3000))
        run.usage_record(3010, input_tokens=100, cached=0, output=10)
        run.complete(3040, ran=40)
        self.ticks((1500, 2 * HOUR))
        self.read()
        self.assertEqual(1200 + 300 + 40, self.seconds())
        self.assertEqual(600 + 899, self.run_row()["human_seconds"])
        self.assertEqual(30, self.tokens("output_tokens"))
        told = sum(row["seconds"] for row in self.segments() if row["quality"] == "estimated")
        self.assertEqual(1500, told)

    def test_a_turn_with_true_stamps_keeps_them(self) -> None:
        run = self.rollout()
        self.ticks((0, 2 * HOUR))
        # The turn waited for a person, which its duration does not say.
        run.started(1.2, turn=made(1))
        run.call(11, "q1", name="request_user_input")
        run.output(611, "q1")
        run.complete(621.4, ran=620.6)
        self.read()
        self.assertAlmostEqual(9.8 + 10.4, self.seconds(), places=2)
        self.assertAlmostEqual(600, self.run_row()["human_seconds"], places=2)

    def test_a_rollout_with_records_ignores_its_token_counts(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        run.usage_record(10, input_tokens=100, cached=0, output=5)
        run.token_count(
            11, {"input_tokens": 100, "output_tokens": 5}, {"input_tokens": 100, "output_tokens": 5}
        )
        run.complete(20)
        self.read()
        self.assertEqual(100, self.tokens("input_tokens"))

    def test_an_unknown_model_has_no_cost(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1, model="codex-auto-review")
        run.started(1)
        run.usage_record(10, input_tokens=100, cached=0, output=5)
        run.complete(20)
        self.read()
        self.assertEqual(100, self.tokens("input_tokens"))
        self.assertIsNone(self.segments()[0]["estimated_api_cost_usd"])

    def test_a_warm_walk_does_not_reuse_paths_after_bounds_change(self) -> None:
        run = self.rollout()
        run.settings(1)
        finder = Finder(self.conn, str(self.root))
        with mock.patch.dict(os.environ, {"VALKAMA_TRANSCRIPT_ROOTS": str(self.root)}):
            self.assertTrue(any(t.path for t in finder.targets(set())))
        with mock.patch.dict(os.environ, {"VALKAMA_TRANSCRIPT_ROOTS": str(self.root / "other")}):
            self.assertFalse(any(t.path for t in finder.targets(set())))
        with mock.patch.dict(os.environ, {"VALKAMA_TRANSCRIPT_ROOTS": str(self.root)}):
            self.assertTrue(any(t.path for t in finder.targets(set())))

    def test_a_child_thread_is_found_beside_it_and_the_day_after(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        run.complete(10)
        child = CodexRun(self.root / "codex" / "2030/03/05" / "rollout-kid.jsonl", "kid", "sess-1")
        child.settings(1)
        child.started(1)
        child.usage_record(5, input_tokens=9, cached=0, output=1)
        child.complete(20)
        grand = CodexRun(self.root / "codex" / "2030/03/04" / "rollout-grand.jsonl", "grand", "kid")
        grand.settings(1)
        grand.started(1)
        grand.complete(31)
        other = CodexRun(self.root / "codex" / "2030/03/04" / "rollout-other.jsonl", "other", "x")
        other.started(1)
        other.complete(5)
        self.read()
        self.assertEqual(19.0, self.seconds("sess-1", "kid"))
        self.assertEqual(9, self.tokens("input_tokens", "sess-1", "kid"))
        self.assertEqual(30.0, self.seconds("sess-1", "grand"))
        self.assertEqual([], self.segments("sess-1", "other"))

    def test_a_child_thread_days_later_and_compressed_is_found_at_any_depth(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        run.complete(10)
        child = CodexRun(self.root / "codex" / "2030/03/08" / "rollout-kid.jsonl", "kid", "sess-1")
        child.settings(1)
        child.started(1)
        child.usage_record(5, input_tokens=9, cached=0, output=1)
        child.complete(20)
        child.compress()
        grand = CodexRun(self.root / "codex" / "2030/03/11" / "rollout-grand.jsonl", "grand", "kid")
        grand.settings(1)
        grand.started(1)
        grand.complete(31)
        grand.compress(sized=False)
        self.read()
        self.assertEqual(9, self.tokens("input_tokens", "sess-1", "kid"))
        self.assertEqual(30.0, self.seconds("sess-1", "grand"))
        self.assertTrue(self.run_row("sess-1", "grand")["path"].endswith(".jsonl.zst"))

    def test_codex_thread_accepts_both_write_shapes_without_borrowing_a_sibling(self) -> None:
        ref, item = self.item()
        wrong, _ = self.item("Not this one")
        self.rollout()
        self.ticks((0, HOUR))
        for thread in ("paired", "legacy"):
            path = self.root / "codex" / "2030/03/04" / f"rollout-{thread}.jsonl"
            child = CodexRun(path, thread, "sess-1")
            child.settings(1)
            child.started(2)
            child.usage_record(5, input_tokens=9, cached=0, output=1)
            child.complete(20)
        self.write("sess-1", ref, 3, "paired")
        self.write("legacy", ref, 3)
        self.write("another-parent", wrong, 4, "paired")
        self.write("sess-1", wrong, 5, "sibling")
        self.conn.execute(
            "UPDATE execution_events SET identity_source = 'codex-meta', client = 'codex'"
            " WHERE kind = 'planning_write'"
        )
        self.conn.commit()
        # These writes arrive later under the same ids, proved by Claude.
        self.write("sess-1", wrong, 4, "paired")
        self.write("legacy", wrong, 4)
        self.read()
        self.read()
        for thread in ("paired", "legacy"):
            with self.subTest(thread=thread):
                self.assertEqual(9, self.tokens("input_tokens", "sess-1", thread))
                self.assertEqual(
                    {item}, {s["work_item_id"] for s in self.segments("sess-1", thread)}
                )

    def test_a_child_with_a_session_row_of_its_own_is_counted_once(self) -> None:
        run = self.rollout()
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        run.complete(10)
        path = self.root / "codex" / "2030/03/04" / "rollout-kid.jsonl"
        child = CodexRun(path, "kid", "sess-1")
        child.settings(1)
        child.started(1)
        child.usage_record(5, input_tokens=9, cached=0, output=1)
        child.complete(20)
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES ('kid', 'codex', ?, 'active', ?, ?)",
            (str(path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        self.read()
        self.assertEqual(9, self.tokens("input_tokens", "sess-1", "kid"))
        self.assertEqual([], self.segments("kid"))

    def test_a_question_to_a_person_and_a_wait_for_an_agent_are_left_out(self) -> None:
        run = self.rollout()
        self.ticks((0, 3 * HOUR))
        run.settings(1)
        run.started(1)
        run.call(10, "q", "request_user_input")
        run.output(HOUR, "q")
        run.call(HOUR + 10, "w", "wait_agent")
        run.output(2 * HOUR, "w")
        run.complete(2 * HOUR + 5)
        self.read()
        row = self.run_row()
        self.assertEqual(HOUR - 10, row["human_seconds"])
        self.assertEqual(HOUR - 10, row["subagent_seconds"])
        self.assertEqual(9 + 10 + 5, self.seconds())


class UsageEventTests(Case):
    """The collector may only borrow a thread name when the run it names is clear."""

    def event(
        self,
        uid: str,
        session: str,
        agent: str | None,
        source: str,
        client: str | None = None,
        *,
        state: str = calls.CONFIRMED,
    ) -> int:
        kind = "attention" if source == "hook" else calls.KIND
        cursor = self.reader.execute(
            "INSERT INTO execution_events(event_uid, kind, session_id, agent_id, identity_source,"
            " identity_state, client, work_item_id, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                uid,
                kind,
                session,
                agent,
                source,
                state,
                client,
                uid if kind == calls.KIND else None,
                stamp(3),
            ),
        )
        assert cursor.lastrowid is not None
        return cursor.lastrowid

    def event_ids(self, target: Target, after: int = 0) -> list[int]:
        return [event[1] for event in self.collector._events(target, after)]

    def test_a_write_uses_the_proving_channel_and_a_launch_uses_its_client(self) -> None:
        # The handshake client name, when present, need not name the channel.
        codex = self.event("codex", "s", None, calls.CODEX_META, CLAUDE)
        pair = self.event("pair", "s", None, calls.CLAUDE_PAIR, CODEX)
        hook = self.event("hook", "s", None, calls.CLAUDE_HOOK)
        self.event("unproved", "s", None, calls.CODEX_META, state=calls.UNCONFIRMED)
        launch = self.event("launch", "s", None, calls.LAUNCH, CODEX)
        notice = self.event("notice", "s", None, "hook", state=calls.UNCONFIRMED)
        question = self.event("question", "s", None, "hook", CLAUDE)
        self.assertEqual([codex, launch, notice], self.event_ids(Target("s", "", CODEX)))
        self.assertEqual([pair, hook, notice, question], self.event_ids(Target("s", "", CLAUDE)))
        self.assertEqual([launch, notice], self.event_ids(Target("s", "", CODEX), after=hook))

    def test_a_standalone_name_requires_one_codex_parent_and_no_root(self) -> None:
        for other, agent in (("second", "two-parents"), ("own-run", "")):
            thread = agent or other
            with self.subTest(thread=thread):
                target = Target("first", thread, CODEX)
                self.collector._run(target, "rollout")
                exact = self.event(f"pair-{thread}", "first", thread, calls.CODEX_META)
                alias = self.event(f"alias-{thread}", thread, None, calls.CODEX_META)
                notice = self.event(f"notice-{thread}", thread, None, "hook")
                self.event(f"claude-{thread}", thread, None, "hook", CLAUDE)
                self.assertEqual([exact, alias, notice], self.event_ids(target))
                self.collector._run(Target(other, agent, CODEX), "conflict")
                self.assertEqual([exact], self.event_ids(target))


class CodexRootTests(CodexCase):
    """Every thread under the Codex roots is read: one whose session names no rollout,
    one archived away from where it was reported, and one the store has no session of."""

    def one_turn(self, run: CodexRun, tokens: int) -> None:
        run.settings(1)
        run.started(1)
        run.usage_record(5, input_tokens=tokens, cached=0, output=1)
        run.complete(20)

    def codex_session(self, session: str, path: str) -> None:
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES (?, 'codex', ?, 'ended', ?, ?)",
            (session, path, stamp(0), stamp(0)),
        )
        self.conn.commit()

    def test_a_session_that_names_no_rollout_is_read_by_its_thread_under_the_set_root(
        self,
    ) -> None:
        root = self.root / "codex"
        self.codex_session("sess-1", "")
        self.ticks((0, HOUR))
        self.one_turn(CodexRun(root / "2030/03/04" / "rollout-sess-1.jsonl", "sess-1"), 7)
        unset = mock.patch.dict(os.environ, {"VALKAMA_CODEX_ROLLOUT_ROOT": ""})
        with unset:
            self.read()
        self.assertIsNone(self.run_row())
        with mock.patch.dict(os.environ, {"VALKAMA_CODEX_ROLLOUT_ROOT": str(root)}):
            self.collector = usage_collect.Collector(self.reader, self.store_path)
            self.read()
        self.assertEqual(7, self.tokens("input_tokens"))

    def test_an_archived_thread_is_read_beside_the_root_its_session_named(self) -> None:
        home = self.root / "codex-home"
        name = "rollout-2030-03-04T09-00-00-sess-1.jsonl"
        self.codex_session("sess-1", str(home / "sessions" / "2030/03/04" / name))
        self.ticks((0, HOUR))
        archived = CodexRun(home / "archived_sessions" / name, "sess-1")
        self.one_turn(archived, 7)
        archived.compress()
        self.read()
        self.assertEqual(7, self.tokens("input_tokens"))

    def test_a_settled_thread_moves_to_the_archive_and_gains_new_bytes(self) -> None:
        home = self.root / "home"
        path = home / "sessions" / "2030/03/04" / "rollout-sess-1.jsonl"
        self.codex_session("sess-1", str(path))
        self.ticks((0, HOUR))
        run = CodexRun(path, "sess-1")
        self.one_turn(run, 7)
        self.read()
        self.read()
        run.started(30)
        run.usage_record(35, input_tokens=13, cached=0, output=1)
        run.complete(40)
        archive = home / "archived_sessions" / path.name
        archive.parent.mkdir()
        path.rename(archive)
        with mock.patch("server.telemetry.usage_targets.WALK_SECONDS", 0):
            self.read()
        self.assertEqual(20, self.tokens("input_tokens"))
        self.assertEqual(str(archive), self.run_row()["path"])

    def test_rollout_metadata_after_a_preamble_and_nested_spawn_identify_children(self) -> None:
        parent = self.rollout()
        for name in ("later", "nested"):
            path = parent.path.with_name(f"rollout-{name}.jsonl")
            child = CodexRun(path, name, "sess-1")
            if name == "later":
                path.write_bytes(
                    b'{"type":"event_msg","payload":{"id":"other"}}\n' + path.read_bytes()
                )
                child.compress()
            else:
                meta = json.loads(path.read_bytes())
                payload = meta["payload"]
                spawn = {"parent_thread_id": payload.pop("parent_thread_id")}
                payload["source"] = {"subagent": {"thread_spawn": spawn}}
                path.write_text(json.dumps(meta) + "\n", encoding="utf-8")
        targets = Finder(self.conn, str(self.root)).targets(set())
        self.assertEqual(
            {(t.session, t.agent, t.parent_thread) for t in targets if t.agent},
            {("sess-1", "later", "sess-1"), ("sess-1", "nested", "sess-1")},
        )

    def test_replacing_an_unregistered_rollout_changes_its_target_after_the_next_walk(self) -> None:
        self.one_turn(self.rollout(), 1)
        path = self.root / "codex" / "2030/03/05" / "rollout-stray.jsonl"
        self.one_turn(CodexRun(path, "stray", cwd="AAA"), 7)
        finder = Finder(self.conn, str(self.root))
        with mock.patch("server.telemetry.usage_targets.WALK_SECONDS", 0):
            first = {t.session: t.folder for t in finder.targets(set())}
            self.assertEqual("AAA", first["stray"])
            previous = path.stat()
            new = path.with_suffix(".tmp")
            new.write_bytes(path.read_bytes().replace(b"AAA", b"BBB"))
            os.utime(new, ns=(previous.st_atime_ns, previous.st_mtime_ns))
            new.replace(path)
            later = {t.session: t.folder for t in finder.targets(set())}
            self.assertEqual("BBB", later.get("stray"))

    def test_a_thread_of_no_session_is_its_own_with_its_folder_from_the_first_day(self) -> None:
        self.one_turn(self.rollout(), 1)
        self.ticks((0, HOUR))
        work = self.root / "work" / "beta"
        stray = CodexRun(
            self.root / "codex" / "2030/03/05" / "rollout-stray.jsonl", "stray", cwd=str(work)
        )
        self.one_turn(stray, 7)
        stray.compress()
        kid = CodexRun(self.root / "codex" / "2030/03/09" / "rollout-kid.jsonl", "kid", "stray")
        self.one_turn(kid, 9)
        kid.compress(sized=False)
        # The day before the first session the store has is the first one walked.
        edge = CodexRun(self.root / "codex" / "2030/03/03" / "rollout-edge.jsonl", "edge")
        self.one_turn(edge, 3)
        old = CodexRun(self.root / "codex" / "2030/03/02" / "rollout-old.jsonl", "old")
        self.one_turn(old, 11)
        self.read()
        self.assertEqual(7, self.tokens("input_tokens", "stray"))
        self.assertEqual(9, self.tokens("input_tokens", "stray", "kid"))
        self.assertEqual(3, self.tokens("input_tokens", "edge"))
        self.assertIsNone(self.run_row("old"))
        # The folder its rollout names places its work and its child's (`analytics.usage`).
        self.assertEqual(
            [str(work), str(work), None],
            [
                json.loads(self.run_row(*run)["state"]).get(usage_collect.FOLDER)
                for run in (("stray", ""), ("stray", "kid"), ("sess-1", ""))
            ],
        )
        before = self.tokens("input_tokens", "stray")
        self.read()
        self.assertEqual(before, self.tokens("input_tokens", "stray"))


class ParentTurnTests(CodexCase):
    """A child thread's next turn, which its parent started: the wait before it is the
    parent's (`parent_seconds`), in a child's run only.

    The record that starts it is `task_started`. A client that attributes turns names the
    agent that started one in `initiating_agent_path` and leaves it null for a person's,
    whatever the trigger says: the parent's turn is triggered as `composer`, `queue` or
    `resume_interrupted_task`, the words a person's turn has. An older client writes no
    attribution, which in a child thread is read as the parent's, and a reviewer thread's
    turn is triggered as `guardian_review`, which belongs to a turn of its parent.
    """

    def child(self, thread: str = "kid") -> CodexRun:
        parent = self.rollout()
        parent.settings(1)
        parent.started(1)
        parent.complete(10)
        run = CodexRun(
            self.root / "codex" / "2030/03/04" / f"rollout-{thread}.jsonl", thread, "sess-1"
        )
        run.settings(1)
        return run

    @staticmethod
    def start_step(**options: object) -> Step:
        payload: dict[str, object] = {"type": "task_started"}
        payload.update(options)
        step = codex_step({"timestamp": stamp(0), "type": "event_msg", "payload": payload}, {})
        assert step is not None
        return step

    def test_a_turn_says_whether_its_parent_may_have_started_it(self) -> None:
        by_parent = {
            "turn_trigger": "composer",
            "initiating_agent_path": "/main",
            "parent_turn_id": "turn-p",
        }
        by_person = {
            "turn_trigger": "composer",
            "initiating_agent_path": None,
            "parent_turn_id": None,
        }
        reviewer = {"turn_trigger": "guardian_review", "parent_turn_id": "turn-p"}
        cases = (
            ("unattributed", None, PROMPT, True),
            ("by parent", by_parent, PROMPT, True),
            ("by person", by_person, PROMPT, False),
            ("reviewer", reviewer, PEER, True),
        )
        for name, attribution, kind, by in cases:
            with self.subTest(name):
                step = (
                    self.start_step()
                    if attribution is None
                    else self.start_step(turn_attribution=attribution)
                )
                self.assertEqual((kind, by), (step.kind, step.by_parent))

    def test_the_wait_before_a_turn_its_parent_started_is_the_parents(self) -> None:
        run = self.child()
        self.ticks((0, 2 * HOUR))
        run.started(1, initiator="/main", parent_turn="turn-p1")
        run.usage_record(5, input_tokens=9, cached=0, output=1)
        run.complete(20)
        run.started(HOUR + 20, initiator="/main", parent_turn="turn-p2")
        run.usage_record(HOUR + 25, input_tokens=9, cached=0, output=1)
        run.complete(HOUR + 40)
        self.read()
        row = self.run_row("sess-1", "kid")
        self.assertEqual(HOUR, row["parent_seconds"])
        self.assertEqual(0, row["human_seconds"])
        self.assertEqual(0, row["subagent_seconds"])
        self.assertEqual(19 + 20, self.seconds("sess-1", "kid"))

    def test_the_wait_before_an_unattributed_next_turn_of_a_child_is_the_parents(self) -> None:
        run = self.child()
        self.ticks((0, 2 * HOUR))
        run.started(1, attributed=False)
        run.complete(20)
        run.started(HOUR + 20, attributed=False)
        run.complete(HOUR + 40)
        self.read()
        row = self.run_row("sess-1", "kid")
        self.assertEqual(HOUR, row["parent_seconds"])
        self.assertEqual(0, row["human_seconds"])

    def test_the_wait_before_a_reviewer_threads_next_turn_is_the_parents(self) -> None:
        run = self.child("reviewer")
        self.ticks((0, 2 * HOUR))
        run.started(1, "guardian_review", parent_turn="turn-p1")
        run.complete(20)
        run.started(HOUR + 20, "guardian_review", parent_turn="turn-p2")
        run.complete(HOUR + 40)
        self.read()
        row = self.run_row("sess-1", "reviewer")
        self.assertEqual(HOUR, row["parent_seconds"])
        self.assertEqual(0, row["human_seconds"])
        self.assertEqual(0, row["subagent_seconds"])

    def test_a_child_threads_turn_a_person_started_waits_for_the_person(self) -> None:
        run = self.child()
        self.ticks((0, 2 * HOUR))
        run.started(1, initiator="/main", parent_turn="turn-p1")
        run.complete(20)
        run.started(HOUR + 20)
        run.complete(HOUR + 40)
        self.read()
        row = self.run_row("sess-1", "kid")
        self.assertEqual(HOUR, row["human_seconds"])
        self.assertEqual(0, row["parent_seconds"])

    def test_a_command_that_ends_after_its_turn_gives_no_background(self) -> None:
        """A rollout says nothing of a command's end but its output, which may come after
        the turn completed; nothing ends a pause as background there. The output ends the
        pause as a record after a turn's end does, and the parent's turn the rest of it."""

        run = self.child()
        self.ticks((0, 2 * HOUR))
        run.started(1, initiator="/main", parent_turn="turn-p1")
        run.call(5, "c1")
        run.complete(10)
        run.output(600, "c1")
        run.started(HOUR, initiator="/main", parent_turn="turn-p2")
        run.complete(HOUR + 20)
        self.read()
        row = self.run_row("sess-1", "kid")
        self.assertEqual(
            (590, HOUR - 600, 0),
            (row["human_seconds"], row["parent_seconds"], row["background_seconds"]),
        )
        self.assertEqual(9 + 20, self.seconds("sess-1", "kid"))

    def test_a_sessions_own_run_keeps_a_person_and_a_subagent_for_these_turns(self) -> None:
        """A main rollout has no parent: an older client's turn is a person's there, and a
        turn of another trigger a subagent's."""

        run = self.rollout()
        self.ticks((0, 3 * HOUR))
        run.settings(1)
        run.started(1, attributed=False)
        run.complete(20)
        run.started(HOUR + 20, attributed=False)
        run.complete(HOUR + 40)
        run.started(2 * HOUR + 40, "guardian_review", parent_turn="turn-p1")
        run.complete(2 * HOUR + 50)
        self.read()
        row = self.run_row()
        self.assertEqual(HOUR, row["human_seconds"])
        self.assertEqual(HOUR, row["subagent_seconds"])
        self.assertEqual(0, row["parent_seconds"])


class CodexSettingsTests(CodexCase):
    """What a rollout says its work ran under: the account and client of the thread, the
    effort of each turn."""

    def test_the_thread_names_its_account_and_client_and_each_turn_its_effort(self) -> None:
        run = self.rollout(
            originator="Codex Desktop", creator_account_id="acct-0001", cli_version="0.99.1-alpha.2"
        )
        self.ticks((0, 2 * HOUR))
        run.settings(1, effort="high")
        run.started(1)
        run.call(10, "c1")
        run.output(20, "c1")
        run.usage_record(25, input_tokens=100, cached=0, output=5)
        run.complete(30)
        run.settings(HOUR, effort="low")
        run.started(HOUR)
        run.usage_record(HOUR + 10, input_tokens=100, cached=0, output=5)
        run.complete(HOUR + 20)
        self.read()
        self.assertEqual(
            [("acct-0001", "app", "high", 29.0), ("acct-0001", "app", "low", 20.0)],
            [
                (row["organization"], row["environment"], row["effort"], row["seconds"])
                for row in self.segments()
            ],
        )
        self.assertIsNone(self.run_row()["launch_class"])
        self.assertEqual("0.99.1-alpha.2", json.loads(self.run_row()["state"])["client_version"])

    def test_a_turn_context_in_a_running_turn_ends_the_row_at_its_record(self) -> None:
        run = self.rollout(originator="codex_vscode")
        self.ticks((0, HOUR))
        run.settings(1, effort="medium")
        run.started(1)
        run.call(10, "c1")
        run.output(20, "c1")
        run.settings(25, effort="xhigh")
        run.complete(30)
        self.read()
        self.assertEqual(
            [("ide", "medium", 24.0), ("ide", "xhigh", 5.0)],
            [(row["environment"], row["effort"], row["seconds"]) for row in self.segments()],
        )

    def test_a_turn_context_in_a_long_model_wait_changes_no_time(self) -> None:
        run = self.rollout(originator="codex_vscode")
        self.ticks((0, HOUR))
        run.settings(0, effort="medium")
        run.started(0)
        run.settings(400, effort="high")
        run.complete(800)
        self.read()
        self.assertEqual(800, self.run_row()["external_seconds"])
        self.assertEqual(0, self.seconds())

    def test_a_rollout_that_names_none_of_it_leaves_the_columns_empty(self) -> None:
        run = self.rollout(originator="someone-else")
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        run.complete(30)
        self.read()
        self.assertEqual(
            [(None, None, None)],
            [(row["organization"], row["environment"], row["effort"]) for row in self.segments()],
        )


if __name__ == "__main__":
    unittest.main()
