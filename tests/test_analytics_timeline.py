"""A timeline read can change its resolution and labels without changing the clock."""

import argparse
import contextlib
import io
import json
import unittest

from server import cli
from server.analytics import api, timeline, usage
from server.analytics.timeline_intervals import (
    FOLD_AFTER_MS,
    Interval,
    Points,
    StateSpan,
    idle_folds,
    overlay_hooks,
    render_spans,
)
from server.telemetry.usage_states import CALL, COMPACTION, HOOK, HUMAN_PROMPT, MODEL, TOOL
from server.telemetry.usage_store import READING
from tests.analytics_fixtures import UsageStore, stamp


class ClockPartitionTests(unittest.TestCase):
    def test_hooks_before_the_run_and_inside_a_pause_cannot_create_work(self) -> None:
        rows = [StateSpan(Interval(4_000, 6_000), HUMAN_PROMPT, 2)]
        hooks = [Interval(0, 3_900), Interval(4_100, 5_000)]
        self.assertEqual(list(overlay_hooks(rows, hooks)), rows)

    def test_concurrent_hooks_relabel_their_union_and_leave_other_states_alone(self) -> None:
        rows = [
            StateSpan(Interval(0, 3_000), MODEL, 3, "item-1", provisional=True),
            StateSpan(Interval(3_000, 4_000), COMPACTION, 1, "item-1"),
            StateSpan(Interval(4_000, 6_000), TOOL, 2, "item-2"),
        ]
        hooks = [Interval(1_000, 3_600), Interval(2_000, 4_500), Interval(7_000, 8_000)]
        self.assertEqual(
            list(overlay_hooks(rows, hooks)),
            [
                StateSpan(Interval(0, 1_000), MODEL, 1, "item-1", provisional=True),
                StateSpan(Interval(1_000, 3_000), HOOK, 2, "item-1", provisional=True),
                rows[1],
                StateSpan(Interval(4_000, 4_500), HOOK, 0.5, "item-2"),
                StateSpan(Interval(4_500, 6_000), TOOL, 1.5, "item-2"),
            ],
        )

    def test_clipping_preserves_the_fraction_of_stored_clock_seconds(self) -> None:
        span = StateSpan(Interval(1_000, 5_000), MODEL, 4.0002)
        part = span.inside(Interval(2_000, 3_000))
        self.assertEqual(part, StateSpan(Interval(2_000, 3_000), MODEL, 1.00005))
        self.assertIsNone(span.inside(Interval(5_000, 6_000)))

    def test_equal_millisecond_endpoints_keep_the_submillisecond_clock(self) -> None:
        span = StateSpan(Interval(2_000, 2_000), MODEL, 0.0002)
        self.assertEqual(span.inside(Interval(2_000, 3_000)), span)
        self.assertIsNone(span.inside(Interval(1_000, 2_000)))
        self.assertEqual(list(overlay_hooks([span], [Interval(1_000, 3_000)])), [span])

    def test_points_preserve_each_state_even_when_a_span_crosses_the_boundary(self) -> None:
        rows = [
            StateSpan(Interval(0, 3), MODEL, 3),
            StateSpan(Interval(3, 5), HOOK, 2),
            StateSpan(Interval(5, 9), TOOL, 4),
        ]
        points = render_spans(rows, Points(Interval(0, 9), 2))
        self.assertEqual(
            [point["seconds_by_state"] for point in points], [{MODEL: 3, HOOK: 2}, {TOOL: 4}]
        )

    def test_the_points_cover_the_time_that_is_drawn_and_a_fold_takes_one(self) -> None:
        # Four hours of work in a window of a hundred, cut into eight points of half an hour.
        hour = 3_600_000
        window, fold = Interval(0, 100 * hour), Interval(4 * hour, 100 * hour)
        rows = [
            StateSpan(
                Interval(at * hour // 4, (at + 1) * hour // 4), MODEL if at % 4 < 2 else TOOL, 900
            )
            for at in range(16)
        ]
        rows.append(StateSpan(Interval(4 * hour, 100 * hour), HUMAN_PROMPT, 96 * 3600))
        drawn = render_spans(rows, Points(window, 8, [fold]))
        self.assertEqual(
            [(point["start"], point["end"], point["state"]) for point in drawn],
            [
                (at * hour // 2, (at + 1) * hour // 2, MODEL if at % 2 == 0 else TOOL)
                for at in range(8)
            ]
            + [(4 * hour, 100 * hour, HUMAN_PROMPT)],
        )

    def test_a_wait_across_many_points_is_one_mark_with_its_whole_time(self) -> None:
        rows = [
            StateSpan(Interval(0, 10), MODEL, 10),
            StateSpan(Interval(10, 90), HUMAN_PROMPT, 80),
            StateSpan(Interval(90, 100), MODEL, 10),
        ]
        drawn = render_spans(rows, Points(Interval(0, 100), 10))
        self.assertEqual(
            [(point["state"], point["start"], point["end"], point["seconds"]) for point in drawn],
            [(MODEL, 0, 10, 10), (HUMAN_PROMPT, 10, 90, 80), (MODEL, 90, 100, 10)],
        )
        self.assertEqual(drawn[1]["seconds_by_state"], {HUMAN_PROMPT: 80})

    def test_pauses_clip_to_claims_but_work_stays_and_session_labels_the_rest(self) -> None:
        rows = [
            StateSpan(Interval(0, 1000), MODEL, 1, "item"),
            StateSpan(Interval(1000, 9000), HUMAN_PROMPT, 8, "item"),
        ]
        actor: timeline.Actor = ("main", None)
        holds: dict[timeline.ClaimKey, list[Interval]] = {
            ("item", actor): [Interval(2000, 3000), Interval(4000, 6000)]
        }
        item = list(timeline._show_nonwork(rows, (actor,), holds, session_scope=False))
        session = list(timeline._show_nonwork(rows, (actor,), holds, session_scope=True))
        self.assertEqual(
            [(row.interval, row.seconds) for row in item],
            [(rows[0].interval, 1), (Interval(2000, 3000), 1), (Interval(4000, 6000), 2)],
        )
        self.assertEqual(
            [row.interval for row in session if row.outside_claim],
            [Interval(1000, 2000), Interval(3000, 4000), Interval(6000, 9000)],
        )


class IdleFoldsTests(unittest.TestCase):
    def test_all_tracks_contribute_and_at_most_thirty_minutes_stays_open(self) -> None:
        unit = FOLD_AFTER_MS
        window = Interval(0, 10 * unit)
        busy = [
            Interval(-2 * unit, unit),
            Interval(2 * unit, 3 * unit),
            Interval(5 * unit, 6 * unit),
            Interval(6 * unit, 7 * unit),
            Interval(9 * unit, 11 * unit),
        ]
        self.assertEqual(
            idle_folds(window, busy), [Interval(3 * unit, 5 * unit), Interval(7 * unit, 9 * unit)]
        )


class ScopeReadsTests(UsageStore):
    def test_a_session_includes_a_codex_child_stored_under_its_own_session_id(self) -> None:
        parent = self.add_run("main-session")
        child = self.add_run("child-session")
        self.add_run("unrelated-session")
        self.conn.execute("UPDATE usage_runs SET parent_run_id=? WHERE id=?", (parent, child))
        request = timeline.query(
            scope="session", references=["main-session"], start=stamp(0), end=stamp(20)
        )

        found = timeline.runs(self.conn, request, timeline.resolve(self.conn, request))

        self.assertEqual([row["id"] for row in found], [parent, child])

    def test_goal_includes_descendants_and_keeps_unread_runs_in_coverage(self) -> None:
        goal, _ = self.item("Goal", kind="goal")
        stage, _ = self.item("Stage", kind="stage", parent=goal)
        _, child = self.item("Child", parent=stage)
        _, other = self.item("Other goal's work")
        self.segment("old", 5, 15, item=child)
        self.segment("stranger", 5, 15, item=other)
        request = timeline.query(scope="goal", references=[goal], start=stamp(5), end=stamp(10))

        scope = timeline.resolve(self.conn, request)
        found = timeline.runs(self.conn, request, scope)

        assert scope.items is not None
        self.assertIn(child, scope.items)
        self.assertNotIn(other, scope.items)
        self.assertEqual([(row["session_id"], row["reading"]) for row in found], [("old", 0)])

    def test_timeline_window_and_space_admit_only_their_states(self) -> None:
        run = self.add_run("session")
        _, item = self.item()
        self.conn.executemany(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds, work_item_id)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                (run, 0, MODEL, stamp(0), stamp(10), 10, item),
                (run, 1, TOOL, stamp(10), stamp(11.432), 1.432123, item),
                (run, 2, TOOL, stamp(11.432), stamp(12), 0.568, None),
                (run, 3, MODEL, stamp(13), stamp(17), 4, item),
            ],
        )
        request = timeline.query(
            scope="session", references=["session"], start=stamp(5), end=stamp(15), space="MAIN"
        )

        scope = timeline.resolve(self.conn, request)

        self.assertEqual(
            timeline.states(self.conn, request.window, {run: scope.visible})[run],
            [
                StateSpan(
                    Interval(timeline.millis(stamp(5)), timeline.millis(stamp(10))), MODEL, 5, item
                ),
                StateSpan(
                    Interval(timeline.millis(stamp(10)), timeline.millis(stamp(11.432))),
                    TOOL,
                    1.432123 * 1432 / 1432,
                    item,
                ),
                StateSpan(
                    Interval(timeline.millis(stamp(13)), timeline.millis(stamp(15))), MODEL, 2, item
                ),
            ],
        )

    def test_scoped_http_read_restricts_states_and_keeps_unprocessed_project_runs(self) -> None:
        _, alpha = self.item("First project work", projects=["alpha"])
        _, beta = self.item("Second project work", projects=["beta"])
        self.segment("session", 0, 5, item=alpha)
        self.segment("session", 5, 10, item=beta)
        self.segment("session", 2, 4, item=alpha, agent="pending-alpha")
        self.segment("session", 2, 4, item=beta, agent="pending-beta")
        run = self.runs["session", ""]
        self.conn.execute("UPDATE usage_runs SET reading=? WHERE id=?", (READING, run))
        self.conn.executemany(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds, work_item_id)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                (run, 0, MODEL, stamp(0), stamp(5), 5, alpha),
                (run, 1, TOOL, stamp(5), stamp(10), 5, beta),
            ],
        )
        base = {
            "scope": ["session"],
            "id": ["session"],
            "from": [stamp(0)],
            "to": [stamp(10)],
            "space": ["MAIN"],
        }
        whole = api._timeline(self.conn, base)["timeline"]
        self.assertEqual(
            whole["coverage"], {"current": 1, "total": 3, "unavailable": {"waiting": 2}}
        )
        self.assertEqual(whole["seconds_by_state"], {MODEL: 5, TOOL: 5})

        report = api._timeline(self.conn, {**base, "project": ["alpha"]})["timeline"]
        self.assertEqual(
            report["coverage"], {"current": 1, "total": 2, "unavailable": {"waiting": 1}}
        )
        self.assertEqual(report["seconds_by_state"], {MODEL: 5})
        self.assertEqual(report["unread_agent_seconds"], 2)
        [track] = report["tracks"]
        self.assertEqual({segment["work_item_id"] for segment in track["segments"]}, {alpha})

    def test_requested_parallel_call_survives_resolution_sampling_on_its_agent(self) -> None:
        main = self.add_run("session")
        child = self.add_run("session", "worker")
        self.conn.executemany(
            "UPDATE usage_runs SET reading=? WHERE id=?", [(READING, main), (READING, child)]
        )
        self.conn.executemany(
            "INSERT INTO usage_run_calls(run_id, ordinal, kind, call_id, started_at, ended_at,"
            " tool, held_seconds, held_background_seconds, ran_seconds)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (main, 0, CALL, "inspected", stamp(0), stamp(8), "edit", 6, 0, 8),
                (child, 0, CALL, "longer", stamp(0), stamp(8), "exec", 6, 1, 8),
                (child, 1, CALL, "inspected", stamp(0), stamp(3), "read", 1, 2, 3),
            ],
        )
        base = {
            "scope": ["session"],
            "id": ["session"],
            "from": [stamp(0)],
            "to": [stamp(10)],
            "width": ["1"],
        }
        whole = api._timeline(self.conn, base)["timeline"]
        self.assertEqual(
            {
                track["agent_id"]: [call["id"] for call in track["calls"]]
                for track in whole["tracks"]
            },
            {None: ["inspected"], "worker": ["longer"]},
        )
        focused = api._timeline(self.conn, {**base, "agent": ["worker"], "call": ["inspected"]})[
            "timeline"
        ]
        by_agent = {track["agent_id"]: track for track in focused["tracks"]}
        self.assertEqual(set(by_agent), {None, "worker"})
        self.assertEqual(by_agent["worker"]["calls_outside_resolution"], 1)
        # The name the launch gave the agent, and none where the store holds no record of it.
        self.assertEqual(
            [track["agent_label"] for track in whole["tracks"]], [None, None], whole["tracks"]
        )
        self.conn.execute(
            "INSERT INTO sessions(id, client, label, parent_session_id, agent_id)"
            " VALUES ('worker-row', 'claude', 'find: parser callers', 'session', 'worker')"
        )
        named = api._timeline(self.conn, base)["timeline"]["tracks"]
        self.assertEqual(
            {track["agent_id"]: track["agent_label"] for track in named},
            {None: None, "worker": "find: parser callers"},
        )
        [selected] = by_agent["worker"]["calls"]
        self.assertEqual(
            (selected["id"], selected["tool"], selected["held_background"]),
            ("inspected", "read", 2),
        )

    def test_a_long_idle_stretch_takes_no_marks_from_the_work_beside_it(self) -> None:
        # Two hours of work, a state each quarter of an hour, in a window of a hundred hours.
        run, quarter = self.add_run("session"), 900
        self.conn.execute("UPDATE usage_runs SET reading=? WHERE id=?", (READING, run))
        self.conn.executemany(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            [
                (
                    run,
                    half,
                    MODEL if half // 2 % 2 == 0 else TOOL,
                    stamp(half * quarter / 2),
                    stamp((half + 1) * quarter / 2),
                    quarter / 2,
                )
                for half in range(16)
            ],
        )
        [track] = api._timeline(
            self.conn,
            {
                "scope": ["session"],
                "id": ["session"],
                "from": [stamp(0)],
                "to": [stamp(400 * quarter)],
                "width": ["8"],
            },
        )["timeline"]["tracks"]
        start = timeline.millis(stamp(0))
        self.assertEqual(
            [
                ((one["start"] - start) / 1000, (one["end"] - start) / 1000, one["state"])
                for one in track["segments"]
            ],
            [(at * quarter, (at + 1) * quarter, MODEL if at % 2 == 0 else TOOL) for at in range(8)],
        )

    def test_cli_and_http_report_the_same_item_hours_as_usage(self) -> None:
        reference, item = self.item()
        self.segment("session", 0, 10, item=item)
        self.segment("session", 10, 20)
        run = self.runs["session", ""]
        self.conn.execute("UPDATE usage_runs SET reading=? WHERE id=?", (READING, run))
        self.conn.executemany(
            "INSERT INTO usage_run_states(run_id, ordinal, state, started_at, ended_at, seconds, work_item_id)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                (run, 0, MODEL, stamp(0), stamp(10), 10, item),
                (run, 1, TOOL, stamp(10), stamp(20), 10, None),
            ],
        )
        self.conn.commit()
        params = {"scope": ["item"], "id": [reference], "from": [stamp(5)], "to": [stamp(15)]}
        answer = api.handle_get(self.conn, api.TIMELINE_PATH, params)
        assert answer is not None
        status, response = answer
        summary = usage.read(
            self.conn,
            usage.query(start=stamp(5), end=stamp(15), filters={usage.WORK_ITEM: [item]}),
        )
        options = argparse.Namespace(
            item=reference,
            items=None,
            session=None,
            goal=None,
            since=timeline.millis(stamp(5)) / 1000,
            until=timeline.millis(stamp(15)) / 1000,
            width=timeline.DEFAULT_WIDTH,
            space=None,
            json=True,
        )
        with contextlib.redirect_stdout(io.StringIO()) as output:
            cli._usage_timeline_main(options)

        self.assertEqual(status, 200)
        self.assertEqual(response["timeline"], json.loads(output.getvalue())["timeline"])
        self.assertEqual(response["timeline"]["agent_seconds"], summary["total"]["agent_seconds"])
        self.assertEqual(response["timeline"]["agent_seconds"], 5)
        self.assertEqual(len(response["timeline"]["tracks"][0]["segments"]), 2)
        self.assertEqual(
            1,
            self.conn.execute(
                "SELECT SUM(count) FROM analytics_surface_uses WHERE kind = 'timeline_cli'"
            ).fetchone()[0],
        )

    def test_cli_and_http_share_session_item_set_and_goal_scope(self) -> None:
        goal, _ = self.item("Goal", kind="goal")
        first, one = self.item("First", parent=goal)
        second, two = self.item("Second", parent=goal)
        alone, outside = self.item("Outside")
        for start, end, item in [(0, 3, one), (3, 5, two), (5, 10, outside)]:
            self.segment("session", start, end, item=item)
        for scope, reference, seconds in [
            ("session", "session", 10),
            ("items", f"{first},{second},{first}", 5),
            ("goal", goal, 5),
            # A goal among tasks counts with everything under it, and a task of its own beside it.
            ("items", f"{goal},{first}", 5),
            ("items", f"{goal},{alone}", 10),
        ]:
            with self.subTest(scope=scope, reference=reference):
                params = {
                    "scope": [scope],
                    "id": [reference],
                    "from": [stamp(0)],
                    "to": [stamp(10)],
                }
                answer = api.handle_get(self.conn, api.TIMELINE_PATH, params)
                assert answer is not None
                status, response = answer
                with contextlib.redirect_stdout(io.StringIO()) as output:
                    cli.main(
                        [
                            "usage",
                            "timeline",
                            f"--{scope}",
                            reference,
                            "--since",
                            stamp(0),
                            "--until",
                            stamp(10),
                            "--json",
                        ]
                    )
                self.assertEqual(status, 200)
                self.assertEqual(response["timeline"], json.loads(output.getvalue())["timeline"])
                self.assertEqual(response["timeline"]["agent_seconds"], seconds)
