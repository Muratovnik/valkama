"""`GET /api/analytics/quota/glance`: the one window an icon can name, and a line per account.

What is held here is the owner's question, "will what is left last": which window is the
tightest, and the word for it. That the choice agrees with the page's own is held by
`web/tests/quotaGlance.test.ts`. Every name, share and time is invented.
"""

from __future__ import annotations

import copy
import itertools
import json
import unittest
from pathlib import Path

from server.analytics import quota_glance

#: The order both this read and the page keep, in one file for the two of them.
TIGHTNESS = Path(__file__).resolve().parents[1] / "web/tests/fixtures/quotaTightness.json"
NOW = "2030-03-06T10:00:00+00:00"
#: The latest reading of a window nobody has worked under for two days.
IDLE = "2030-03-04T10:00:00+00:00"


def window(
    kind: str, used: float, forecast: dict | None, *, resets: str | None = None, **changes: object
) -> dict:
    return {
        "kind": kind,
        "model": None,
        "state": "fresh",
        "resets_at": resets
        or ("2030-03-06T13:00:00+00:00" if kind == "five_hour" else "2030-03-08T10:00:00+00:00"),
        "latest": {"at": NOW, "source": "statusline", "used_percent": used},
        "readings": [{"at": NOW, "used_percent": used, "source": "statusline"}],
        "forecast": forecast,
        **changes,
    }


def lasts(percent: float) -> dict:
    return {
        "outcome": "lasts",
        "runs_out_at": None,
        "at_reset_percent": percent,
        "basis": "window",
    }


def ends(at: str) -> dict:
    return {"outcome": "runs_out", "runs_out_at": at, "at_reset_percent": None, "basis": "window"}


def week_range(low: float, high: float) -> dict:
    return {"low_percent": low, "high_percent": high}


def account(name: str | None, *windows: dict, **changes: object) -> dict:
    return {
        "account": f"org/{name}",
        "organization": "organization-1",
        "account_uuid": "uuid-of-the-account",
        "name": name,
        "organization_name": None,
        "windows": list(windows),
        **changes,
    }


def glance(*accounts: dict, poll: bool = False) -> dict:
    return quota_glance.of(
        {
            "now": NOW,
            "fresh_for_seconds": 900,
            "poll": {"on": poll, "only": ["extra_usage", "week_model"]},
            "accounts": copy.deepcopy(list(accounts)),
        }
    )


class TightestTests(unittest.TestCase):
    def test_what_runs_out_first_comes_first_and_the_share_spent_only_last(self) -> None:
        rule = json.loads(TIGHTNESS.read_text(encoding="utf-8"))
        windows = [
            window(
                one["kind"],
                one["used_percent"],
                one["forecast"],
                state=one["state"],
                latest={
                    "at": IDLE if one.get("idle") else NOW,
                    "source": "statusline",
                    "used_percent": one["used_percent"],
                },
            )
            for one in rule["windows"]
        ]
        self.assertGreaterEqual(len(windows), 10)
        for tighter, looser in itertools.pairwise(windows):
            for pair in ((tighter, looser), (looser, tighter)):
                found = glance(*(account(str(i), one) for i, one in enumerate(pair)))["tightest"]
                self.assertEqual(
                    (tighter["kind"], tighter["latest"]["used_percent"], tighter["state"]),
                    (found["kind"], found["used_percent"], found["state"]),
                    pair,
                )

    def test_a_window_that_has_reset_or_that_nothing_reads_is_not_named(self) -> None:
        over = window("five_hour", 99, None, resets="2030-03-06T09:59:00+00:00")
        models = window("week_model", 98, None, model="model-a")
        week = window("week", 12, None)
        self.assertEqual("week", glance(account("a", over, models, week))["tightest"]["kind"])
        self.assertEqual(
            "week_model", glance(account("a", models, week), poll=True)["tightest"]["kind"]
        )
        polled = {**models, "readings": [{"at": NOW, "used_percent": 98, "source": "poll"}]}
        self.assertEqual("week_model", glance(account("a", polled, week))["tightest"]["kind"])
        self.assertEqual(
            (None, []), tuple(glance(account("a", over))[k] for k in ("tightest", "accounts"))
        )

    def test_money_past_a_limit_is_no_share_and_is_left_out(self) -> None:
        credit = {"kind": "extra_usage", "model": None, "state": "fresh", "resets_at": None}
        found = glance(account("a", credit, window("week", 12, None)), poll=True)
        self.assertEqual(["week"], [one["kind"] for one in found["accounts"][0]["windows"]])


class VerdictTests(unittest.TestCase):
    def test_each_forecast_has_its_word(self) -> None:
        for used, forecast, word in (
            (20, None, "unknown"),
            (20, lasts(60), "lasts"),
            (20, ends("2030-03-06T11:00:00+00:00"), "runs_out"),
            (20, week_range(40, 99.9), "lasts"),
            (20, week_range(40, 100), "may_run_out"),
            (20, week_range(100, 140), "runs_out"),
            (100, None, "spent"),
        ):
            with self.subTest(forecast=forecast):
                kind = "week" if forecast and "low_percent" in forecast else "five_hour"
                found = glance(account("a", window(kind, used, forecast)))["tightest"]
                self.assertEqual(word, found["verdict"])


class AccountTests(unittest.TestCase):
    def test_accounts_stand_from_the_tightest_and_say_the_best_name_they_have(self) -> None:
        calm, tight = window("week", 10, None), window("week", 90, None)
        found = glance(
            account(None, calm),
            account("Home", tight),
            account(None, calm, email="ann@example.invalid"),
            account(None, calm, organization_name="Lab"),
            account(None, calm, account_uuid=None),
            account(None, no_source=True),
        )
        self.assertEqual(
            ["Home", "uuid-of-", "ann@example.invalid", "Lab", "organiza"],
            [one["label"] for one in found["accounts"]],
        )
        self.assertEqual("Home", found["tightest"]["label"])


if __name__ == "__main__":
    unittest.main()
