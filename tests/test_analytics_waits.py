"""The waits read keeps critical-path holding distinct from tool runtime."""

import contextlib
import io
import json
import unittest

from server import cli
from server.analytics import api, usage, waits
from server.analytics.waits import Example, Sample, summarize
from server.telemetry.usage_states import (
    BACKGROUND,
    CALL,
    GAP,
    HOOK,
    HUMAN_PERMISSION,
    HUMAN_PROMPT,
    HUMAN_QUESTION,
    MODEL,
    TOOL,
)
from server.telemetry.usage_store import READING
from tests.analytics_fixtures import UsageStore, stamp


def example(which: str, second: int = 0) -> Example:
    return Example("session", None, "item", second * 1000, which)


class WaitScopeTests(unittest.TestCase):
    def test_only_a_single_named_project_in_a_space_restricts_the_timeline(self) -> None:
        for space, projects, missing, expected in (
            ("one", ["app"], False, "app"),
            ("one", [], True, None),
            ("one", ["app"], True, None),
            ("one", ["app", "api"], False, None),
            (None, ["app"], False, None),
        ):
            with self.subTest(space=space, projects=projects, missing=missing):
                period = usage.query(
                    start=stamp(0),
                    end=stamp(10),
                    space=space,
                    filters={usage.PROJECT: projects},
                    none=[usage.PROJECT] if missing else [],
                )
                request = waits.query(period)
                self.assertEqual(request.track.project, expected)
                self.assertEqual(None in request.period.filters[usage.PROJECT], missing)


class WaitQuantileTests(unittest.TestCase):
    def test_partial_measure_keeps_its_count_and_runtime_but_not_its_holding_quantiles(
        self,
    ) -> None:
        rows = [
            Sample("shell", example("first"), held=3, ran=5),
            Sample("shell", example("second", 10), held=7, ran=15, held_background=2),
            Sample("shell", example("partial", 20), held=None, ran=27),
        ]
        [group] = summarize(rows, limit=1)

        self.assertEqual(group["count"], 3)
        self.assertEqual(group["holding_measured"], 2)
        self.assertEqual(group["held"], 10)
        self.assertEqual(group["ran"], 47)
        self.assertEqual(group["held_background"], 2)
        self.assertEqual(group["median"], 5)
        self.assertEqual(group["p90"], 7)
        self.assertEqual([row["call_id"] for row in group["longest"]], ["second"])

    def test_percentile_uses_the_ninetieth_rank_and_ties_are_stable(self) -> None:
        rows = [Sample("read", example(str(value)), held=value) for value in range(1, 11)]
        rows.append(Sample("read", example("late", 30), held=10))
        [group] = summarize(reversed(rows), limit=2)

        self.assertEqual(group["p90"], 10)
        self.assertEqual([row["call_id"] for row in group["longest"]], ["10", "late"])

    def test_an_entirely_unmeasured_group_is_not_zero_seconds(self) -> None:
        [group] = summarize([Sample("tool", example("partial"), held=None)])
        self.assertEqual(group["count"], 1)
        self.assertEqual(group["holding_measured"], 0)
        self.assertIsNone(group["held"])
        self.assertIsNone(group["median"])
        self.assertIsNone(group["p90"])
        self.assertEqual(group["longest"], [])


class StoredWaitsTests(UsageStore):
    def test_reads_tracks_in_batches_and_keeps_equal_call_ordinals_separate(self) -> None:
        for index in range(24):
            run = self.add_run(f"worker-{index}")
            self.conn.execute(
                "UPDATE usage_runs SET reading=?, last_at=? WHERE id=?", (READING, stamp(10), run)
            )
            self.conn.execute(
                "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds)"
                " VALUES (?, 0, ?, ?, ?, 10)",
                (run, TOOL, stamp(0), stamp(10)),
            )
            self.conn.execute(
                "INSERT INTO usage_run_calls(run_id, ordinal, kind, started_at, ended_at, tool)"
                " VALUES (?, 0, ?, ?, ?, 'build')",
                (run, CALL, stamp(0), stamp(1)),
            )
            if index == 0:
                self.conn.execute(
                    "INSERT INTO usage_run_call_holds(run_id, call_ordinal, ordinal, state,"
                    " started_at, ended_at, seconds) VALUES (?, 0, 0, ?, ?, ?, 5)",
                    (run, BACKGROUND, stamp(1), stamp(6)),
                )
        period = usage.query(start=stamp(2), end=stamp(10))
        for by in waits.BY:
            with self.subTest(by=by):
                statements: list[str] = []
                self.conn.set_trace_callback(statements.append)
                try:
                    report = waits.read(self.conn, waits.query(period, by=by))
                finally:
                    self.conn.set_trace_callback(None)
                self.assertEqual(report["seconds_by_state"], {TOOL: 192})
                if by in ("hook", "work"):
                    self.assertEqual(report["groups"], [])
                elif by == "state":
                    self.assertEqual(report["groups"][0]["count"], 24)
                else:
                    [group] = report["groups"]
                    self.assertEqual((group["count"], group["held_background"]), (1, 4))
                    self.assertEqual(group["longest"][0]["session_id"], "worker-0")
                    self.assertEqual(group["longest"][0]["at"], stamp(2))
                self.assertLess(len(statements), 24)

    def states(self, session: str, *rows: tuple[str, float, float, str | None]) -> None:
        """A run of `session` in the states given, each from and to a second, on an item."""

        self.segment(session, 0, 1)
        run = self.runs[session, ""]
        self.conn.execute(
            "UPDATE usage_runs SET reading=?, last_at=? WHERE id=?", (READING, stamp(9000), run)
        )
        self.conn.executemany(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds,"
            " work_item_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                (run, at, state, stamp(start), stamp(end), end - start, item)
                for at, (state, start, end, item) in enumerate(rows)
            ],
        )

    def test_by_work_the_tasks_that_waited_for_a_person_come_first(self) -> None:
        asked_reference, asked = self.item("Asked")
        _, left = self.item("Left after its turn")
        _, machine = self.item("Ran in the background")
        self.states(
            "one",
            (HUMAN_QUESTION, 0, 200, asked),
            (TOOL, 200, 4000, asked),
            (BACKGROUND, 4000, 4900, asked),
            (HUMAN_PERMISSION, 4900, 5000, asked),
            (HUMAN_PROMPT, 5000, 5250, asked),
        )
        # An answer in seconds puts no task before one a person kept waiting longer.
        self.states("two", (HUMAN_PROMPT, 0, 3000, left), (GAP, 3000, 8000, left))
        self.states("three", (HUMAN_QUESTION, 0, 5, machine), (BACKGROUND, 5, 8000, machine))
        self.states("four", (HUMAN_PROMPT, 0, 600, None), (MODEL, 600, 700, None))
        period = usage.query(start=stamp(0), end=stamp(9000))
        groups = waits.read(self.conn, waits.query(period, by="work"))["groups"]
        self.assertEqual(
            [
                (asked, "one", {"answer": 300, "message": 250}, 1450),
                (left, "two", {"answer": 0, "message": 3000}, 3000),
                (None, "four", {"answer": 0, "message": 600}, 600),
                (machine, "three", {"answer": 5, "message": 0}, 8000),
            ],
            [
                (
                    group["subject"]["work_item"]["id"],
                    group["subject"]["executor"]["id"],
                    group["person"],
                    group["held"],
                )
                for group in groups
            ],
        )
        self.assertEqual(asked_reference, groups[0]["subject"]["work_item"]["reference"])
        # The longest wait of the first task is its background command, and a person's lead,
        # the longest first whether it was for a message or for an answer.
        self.assertEqual(
            [HUMAN_PROMPT, HUMAN_QUESTION, HUMAN_PERMISSION, BACKGROUND],
            [case["state"] for case in groups[0]["longest"]],
        )

    def test_a_run_whose_transcript_was_never_found_is_in_no_period(self) -> None:
        self.states("read", (TOOL, 0, 10, None))
        lost = self.add_run("lost")
        self.conn.execute(
            "UPDATE usage_runs SET status='missing', first_at=NULL, last_at=NULL WHERE id=?",
            (lost,),
        )
        unread = self.add_run("unread")
        self.conn.execute("UPDATE usage_runs SET first_at=NULL, last_at=NULL WHERE id=?", (unread,))
        report = waits.read(self.conn, waits.query(usage.query(start=stamp(0), end=stamp(10))))
        self.assertEqual(2, report["coverage"]["total"])

    def test_window_counts_clipped_holds_background_after_return_and_each_hook_once(self) -> None:
        self.segment("session", 0, 15)
        run = self.runs["session", ""]
        self.conn.execute(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds)"
            " VALUES (?, 0, ?, ?, ?, 15)",
            (run, TOOL, stamp(0), stamp(15)),
        )
        self.conn.executemany(
            "INSERT INTO usage_run_calls(run_id, ordinal, kind, call_id, started_at,"
            " ended_at, tool, hook_event, held_seconds, ran_seconds, hook_before_ms, hook_after_ms)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (run, 0, CALL, "whole", stamp(3), stamp(7), "exec", None, 2, 4, 125, 250),
                (run, 1, CALL, "clipped", stamp(8), stamp(15), "exec", None, 6, 7, 500, 0),
                (run, 2, HOOK, None, stamp(1), stamp(3), None, "SessionStart", 0, 2, 0, 0),
                (run, 3, CALL, "background", stamp(0), stamp(1), "exec", None, 0, 1, 0, 0),
                (run, 4, HOOK, "whole", stamp(3), stamp(3.125), None, "PreToolUse", 0, 0.125, 0, 0),
                (run, 5, HOOK, "whole", stamp(7), stamp(7.25), None, "PostToolUse", 0, 0.25, 0, 0),
            ],
        )
        self.conn.executemany(
            "INSERT INTO usage_run_call_holds(run_id, call_ordinal, ordinal, state,"
            " started_at, ended_at, seconds) VALUES (?, ?, 0, ?, ?, ?, ?)",
            [
                (run, 0, TOOL, stamp(4), stamp(6), 2),
                (run, 1, TOOL, stamp(9), stamp(15), 6),
                (run, 3, BACKGROUND, stamp(1), stamp(3), 2),
            ],
        )
        self.conn.execute("UPDATE usage_runs SET reading=? WHERE id=?", (READING, run))
        report = waits.query(usage.query(start=stamp(2), end=stamp(10)))
        [tools] = waits.read(self.conn, waits.query(report.period, by="tool"))["groups"]
        self.assertEqual((tools["count"], tools["holding_measured"]), (3, 3))
        self.assertEqual((tools["held"], tools["ran"], tools["held_background"]), (3, 4, 1))
        self.assertEqual(
            [row["call_id"] for row in tools["longest"]], ["whole", "clipped", "background"]
        )
        hooks = {
            entry["group"]: entry
            for entry in waits.read(self.conn, waits.query(report.period, by="hook"))["groups"]
        }
        self.assertEqual(hooks["SessionStart"]["held"], 1)
        self.assertEqual(hooks["SessionStart"]["longest"][0]["call_id"], "hook:2")
        self.assertEqual(hooks["PostToolUse"]["held"], 0.25)
        self.assertEqual(hooks["PreToolUse"]["held"], 0.125)
        self.assertEqual(hooks["PreToolUse"]["count"], 1)

    def test_overlapping_hooks_only_hold_their_share_of_work(self) -> None:
        self.segment("session", 0, 8)
        run = self.runs["session", ""]
        self.conn.execute("UPDATE usage_runs SET reading=? WHERE id=?", (READING, run))
        self.conn.execute(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds)"
            " VALUES (?, 0, ?, ?, ?, 8)",
            (run, TOOL, stamp(0), stamp(8)),
        )
        self.conn.executemany(
            "INSERT INTO usage_run_calls(run_id, ordinal, kind, started_at, ended_at,"
            " hook_event, ran_seconds) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                (run, 0, HOOK, stamp(1), stamp(5), "PreToolUse", 4),
                (run, 1, HOOK, stamp(3), stamp(9), "PostToolUse", 6),
                (run, 2, HOOK, stamp(9), stamp(10), "Stop", 1),
            ],
        )
        period = usage.query(start=stamp(0), end=stamp(10))
        report = waits.read(self.conn, waits.query(period, by="hook"))
        groups = {entry["group"]: (entry["held"], entry["ran"]) for entry in report["groups"]}
        self.assertEqual(groups, {"PreToolUse": (2, 4), "PostToolUse": (5, 6), "Stop": (0, 1)})
        self.assertEqual(report["seconds_by_state"][HOOK], 7)

    def test_http_and_cli_apply_time_varying_filters_and_keep_timeline_totals(self) -> None:
        _, goal = self.item("Goal", kind="goal")
        reference, item = self.item(parent=goal)
        self.segment("session", 0, 5, item=item, model="first", environment="app")
        self.segment("session", 5, 10, item=item, model="second", environment="terminal")
        run = self.runs["session", ""]
        self.conn.execute("UPDATE usage_runs SET reading=? WHERE id=?", (READING, run))
        self.conn.execute(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds,"
            " work_item_id) VALUES (?, 0, ?, ?, ?, 10, ?)",
            (run, TOOL, stamp(0), stamp(10), item),
        )
        self.conn.execute(
            "INSERT INTO usage_run_calls(run_id, ordinal, kind, call_id, started_at, ended_at,"
            " tool, held_seconds, ran_seconds, work_item_id) VALUES (?, 0, ?, ?, ?, ?, ?, 7, 8, ?)",
            (run, CALL, "span", stamp(1), stamp(9), "exec", item),
        )
        self.conn.execute(
            "INSERT INTO usage_run_call_holds(run_id, call_ordinal, ordinal, state,"
            " started_at, ended_at, seconds, work_item_id) VALUES (?, 0, 0, ?, ?, ?, 7, ?)",
            (run, TOOL, stamp(2), stamp(9), item),
        )
        self.conn.commit()
        opts = {"scope": ["item"], "id": [reference], "from": [stamp(0)], "to": [stamp(10)]}

        timeline_result = api.handle_get(self.conn, api.TIMELINE_PATH, opts)
        state_result = api.handle_get(self.conn, api.WAITS_PATH, opts)
        assert timeline_result is not None and state_result is not None
        _, timeline_response = timeline_result
        _, by_state = state_result
        self.assertEqual(
            by_state["waits"]["seconds_by_state"], timeline_response["timeline"]["seconds_by_state"]
        )

        tool_result = api.handle_get(
            self.conn, api.WAITS_PATH, {**opts, "model": ["first"], "by": ["tool"]}
        )
        assert tool_result is not None
        _, body = tool_result
        with contextlib.redirect_stdout(io.StringIO()) as output:
            cli.main(
                [
                    "usage",
                    "waits",
                    "--item",
                    reference,
                    "--since",
                    stamp(0),
                    "--until",
                    stamp(10),
                    "--model",
                    "first",
                    "--by",
                    "tool",
                    "--json",
                ]
            )
        report = body["waits"]
        self.assertEqual(report, json.loads(output.getvalue())["waits"])
        paired = api.handle_get(
            self.conn,
            api.WAITS_PATH,
            {**opts, "environment": ["client:claude:app"], "by": ["tool"]},
        )
        self.assertEqual((200, body), paired)
        filtered = {name: opts[name] for name in ("from", "to")}
        by_goal = api.handle_get(
            self.conn,
            api.WAITS_PATH,
            {**filtered, "work_item": [goal], "model": ["first"], "by": ["tool"]},
        )
        assert by_goal is not None
        self.assertEqual(report["seconds_by_state"], by_goal[1]["waits"]["seconds_by_state"])
        self.assertEqual(report["seconds_by_state"], {TOOL: 5})
        [group] = report["groups"]
        self.assertEqual((group["count"], group["holding_measured"], group["held"]), (1, 1, 3))
        self.assertIsNone(group["ran"])
        self.assertEqual([row["call_id"] for row in group["longest"]], ["span"])
        self.assertEqual(
            1,
            self.conn.execute(
                "SELECT SUM(count) FROM analytics_surface_uses WHERE kind = 'waits_cli'"
            ).fetchone()[0],
        )
