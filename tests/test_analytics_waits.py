"""The waits read keeps critical-path holding distinct from tool runtime."""

import contextlib
import io
import json
import unittest

from server import cli
from server.analytics import api, timeline, usage, waits
from server.analytics.timeline_intervals import Interval
from server.analytics.waits import Example, Sample, summarize
from server.telemetry.usage_states import CALL, HOOK, TOOL
from server.telemetry.usage_store import READING
from tests.analytics_fixtures import UsageStore, stamp


def example(which: str, second: int = 0) -> Example:
    return Example("session", None, "item", f"2030-03-04T10:00:{second:02}Z", which)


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
    def test_clipped_held_time_is_unknown_and_attached_hooks_keep_their_phase(self) -> None:
        self.segment("session", 0, 15)
        run = self.runs["session", ""]
        self.conn.executemany(
            "INSERT INTO usage_run_calls(run_id, ordinal, kind, call_id, started_at,"
            " ended_at, tool, hook_event, held_seconds, ran_seconds, hook_before_ms, hook_after_ms)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (run, 0, CALL, "whole", stamp(3), stamp(7), "exec", None, 2, 4, 125, 250),
                (run, 1, CALL, "clipped", stamp(8), stamp(15), "exec", None, 6, 7, 500, 0),
                (run, 2, HOOK, None, stamp(1), stamp(3), None, "SessionStart", 0, 2, 0, 0),
            ],
        )
        report = waits.query(usage.query(start=stamp(2), end=stamp(10)))
        scope, [run_row], _ = timeline.selection(self.conn, report.track)
        self.assertIsNone(scope.items)
        calls = self.conn.execute(
            "SELECT * FROM usage_run_calls WHERE run_id = ? ORDER BY ordinal", (run,)
        ).fetchall()
        window = Interval(timeline.millis(stamp(2)), timeline.millis(stamp(10)))

        [tools] = summarize(waits.call_samples(run_row, calls, window, "tool"))
        self.assertEqual((tools["count"], tools["holding_measured"]), (2, 1))
        self.assertEqual((tools["held"], tools["ran"]), (2, 4))
        self.assertEqual([row["call_id"] for row in tools["longest"]], ["whole"])
        hooks = {
            entry["group"]: entry
            for entry in summarize(waits.call_samples(run_row, calls, window, "hook"))
        }
        self.assertEqual(hooks["SessionStart"]["held"], 1)
        self.assertEqual(hooks["after-call"]["held"], 0.25)
        self.assertEqual(hooks["before-call"]["held"], 0.125)
        self.assertEqual(hooks["before-call"]["count"], 2)

    def test_http_and_cli_apply_time_varying_filters_and_keep_timeline_totals(self) -> None:
        reference, item = self.item()
        self.segment("session", 0, 5, item=item, model="first")
        self.segment("session", 5, 10, item=item, model="second")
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
        self.conn.commit()
        opts = {"scope": ["item"], "id": [reference], "from": [stamp(0)], "to": [stamp(10)]}

        _, timeline_response = api.handle_get(self.conn, api.TIMELINE_PATH, opts)
        _, by_state = api.handle_get(self.conn, api.WAITS_PATH, opts)
        self.assertEqual(
            by_state["waits"]["seconds_by_state"], timeline_response["timeline"]["seconds_by_state"]
        )

        _, body = api.handle_get(
            self.conn, api.WAITS_PATH, {**opts, "model": ["first"], "by": ["tool"]}
        )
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
        self.assertEqual(report["seconds_by_state"], {TOOL: 5})
        [group] = report["groups"]
        self.assertEqual((group["count"], group["holding_measured"]), (1, 0))
        self.assertEqual(group["longest"], [])
