"""The account's limits a Codex rollout names, kept as its quota samples by the usage reader."""

from __future__ import annotations

import datetime as dt
from unittest import mock

from server import utc
from server.quota import rollout
from server.telemetry import usage_collect, usage_rebuild, usage_reread
from tests.test_usage_codex import FORK, CodexCase
from tests.usage_fixtures import HOUR, CodexRun, epoch, stamp

ACCOUNT = "acct-1"
WEEK = 7 * 24 * HOUR
NOW = dt.datetime.fromtimestamp(epoch(2 * HOUR), dt.UTC)


def window(percent: float, reset: float, minutes: int = 10080) -> dict:
    return {"used_percent": percent, "window_minutes": minutes, "resets_at": int(epoch(reset))}


def limits(primary: dict | None, secondary: dict | None = None, **stated: object) -> dict:
    return {
        "limit_id": "codex",
        "plan_type": "pro",
        "primary": primary,
        "secondary": secondary,
        **stated,
    }


class LimitsTests(CodexCase):
    def setUp(self) -> None:
        super().setUp()
        clock = mock.patch.object(utc, "now", lambda: NOW)
        clock.start()
        self.addCleanup(clock.stop)
        self.collector = usage_collect.Collector(self.reader, self.store_path, rollout.keep)
        self.ticks((0, 600))

    def says(self, run: CodexRun, at: float, stated: dict) -> None:
        run.token_count(at, {}, limits=stated)

    def samples(self) -> list[tuple]:
        return [
            tuple(row)
            for row in self.conn.execute(
                "SELECT at, kind, percent, resets_at FROM quota_samples ORDER BY at, kind"
            )
        ]

    def test_a_rollouts_limits_are_its_accounts_samples_kept_where_they_change(self) -> None:
        run = self.rollout(creator_account_id=ACCOUNT)
        self.says(run, 10, limits(window(40, WEEK)))
        # The same share, its reset worked out a few seconds apart: nothing changed.
        self.says(run, 20, limits(window(40, WEEK + 3)))
        self.read()
        self.says(run, 30, limits(window(41, WEEK + 2)))
        self.read()
        self.assertEqual(
            [(stamp(10), "week", 40.0, stamp(WEEK)), (stamp(30), "week", 41.0, stamp(WEEK))],
            self.samples(),
        )
        self.assertEqual(
            [("rollout", ACCOUNT, ACCOUNT)],
            [
                tuple(row)
                for row in self.conn.execute(
                    "SELECT DISTINCT source, organization, account_uuid FROM quota_samples"
                )
            ],
        )
        self.assertEqual("pro", self.conn.execute("SELECT plan FROM quota_accounts").fetchone()[0])

    def test_a_window_is_told_by_its_length_and_other_limits_are_left_out(self) -> None:
        run = self.rollout(creator_account_id=ACCOUNT)
        self.says(run, 10, limits(window(12, HOUR, 300), window(40, WEEK)))
        self.says(run, 20, limits(window(77, WEEK), limit_id="one-model"))
        self.says(run, 30, limits(window(78, WEEK, 60)))
        self.says(run, 40, limits(None))
        self.says(run, 50, limits({"used_percent": "50", "window_minutes": 10080}))
        self.read()
        self.assertEqual(
            [
                (stamp(10), "five_hour", 12.0, stamp(HOUR)),
                (stamp(10), "week", 40.0, stamp(WEEK)),
            ],
            self.samples(),
        )
        self.assertEqual([], self.said)

    def test_a_reading_the_store_refuses_costs_only_itself(self) -> None:
        run = self.rollout(creator_account_id=ACCOUNT)
        self.says(run, 3 * HOUR, limits(window(40, WEEK)))
        self.says(run, 20, limits(window(41, WEEK)))
        self.read()
        self.assertEqual([(stamp(20), "week", 41.0, stamp(WEEK))], self.samples())

    def test_a_rollout_that_names_no_account_gives_no_sample(self) -> None:
        run = self.rollout()
        self.says(run, 10, limits(window(40, WEEK)))
        self.read()
        self.assertEqual([], self.samples())

    def test_a_forks_copied_history_is_no_reading_of_now(self) -> None:
        run = self.rollout(FORK, creator_account_id=ACCOUNT, forked_from_id="sess-0")
        self.says(run, 1, limits(window(90, WEEK)))
        self.says(run, 30, limits(window(5, 2 * WEEK)))
        self.read()
        self.assertEqual([(stamp(30), "week", 5.0, stamp(2 * WEEK))], self.samples())

    def test_a_run_read_before_its_limits_were_is_read_again_once(self) -> None:
        run = self.rollout(creator_account_id=ACCOUNT)
        run.started(1)
        self.says(run, 10, limits(window(40, WEEK)))
        run.complete(20)
        former = usage_collect.Collector(self.reader, self.store_path)
        former.run_pass(self.said.append, 30.0)
        self.assertEqual([], self.samples())
        reader = usage_reread.Reader(self.reader, self.store_path, rollout.keep)
        while reader.run_pass(self.said.append):
            pass
        self.assertEqual([(stamp(10), "week", 40.0, stamp(WEEK))], self.samples())
        self.assertEqual(0, usage_reread.mark_limits(self.reader))

    def test_a_rebuild_keeps_the_limits_it_reads(self) -> None:
        run = self.rollout(creator_account_id=ACCOUNT)
        self.says(run, 10, limits(window(40, WEEK)))
        self.read()
        self.conn.execute("DELETE FROM quota_samples")
        self.conn.commit()
        report = usage_rebuild.rebuild(
            self.reader, self.store_path, session="sess-1", keep=rollout.keep
        )
        self.assertFalse(report.failed, usage_rebuild.render(report))
        self.assertEqual([(stamp(10), "week", 40.0, stamp(WEEK))], self.samples())
