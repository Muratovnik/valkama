"""Prices a person sets for a model: what is accepted, what they stand over, what is recounted.

Expected values come from the rule that a request is priced by what was in force when it was
made, and from the refusals `own_prices` names. Every model and price is invented.
"""

from __future__ import annotations

import datetime as dt
import os
import unittest
from collections.abc import Mapping
from typing import Any

from server.ops import doctor
from server.telemetry import own_prices, price_updates, usage_prices, usage_reread
from server.telemetry.usage_prices import Listing, Own, Period, Rates, request_cost
from tests.test_price_updates import KNOWN, NEW, OUTPUT, UpdateCase, entry, known
from tests.usage_fixtures import HOUR, epoch, usage

RATES = {
    "input": 2,
    "cached_read": 0.5,
    "cache_write_5m": 3,
    "cache_write_1h": 4,
    "output": 10,
}


def day(number: int) -> str:
    """The start of a day of March 2030 three hours east of UTC, as a browser there says it."""

    return f"2030-03-{number:02d}T00:00:00+03:00"


def at(number: int) -> float:
    return dt.datetime.fromisoformat(day(number)).timestamp()


def price(model: str = NEW, since: str | None = day(1), **more: Any) -> dict:
    return {"model": model, "since": since, "until": None, "prices": RATES, "long": None, **more}


class InForceTests(unittest.TestCase):
    """Whose price a request pays."""

    MINE = Listing("anthropic", Rates(1, 0.1, None, None, 3))
    MONTH = Listing("anthropic", Rates(1, 0.1, None, None, 2))

    def setUp(self) -> None:
        self.addCleanup(usage_prices.use, ())

    def cost(self, model: str, when: float) -> float | None:
        return request_cost(model, OUTPUT, at=when)

    def test_an_own_price_stands_over_the_others_in_its_time_alone(self) -> None:
        fetched = Period(NEW, Listing("anthropic", Rates(1, 0.1, None, None, 7)))
        usage_prices.use([fetched], [Own(NEW, self.MINE, 100, 200), Own(KNOWN, self.MINE, 100)])
        self.assertEqual([7, 3, 3, 7], [self.cost(NEW, when) for when in (99, 100, 199, 200)])
        self.assertEqual([20, 3], [self.cost(KNOWN, when) for when in (99, 100)])
        self.assertEqual(3, self.cost(f"{KNOWN}-20300101[1m]", 100))
        listed = usage_prices.listed_at(NEW, 150)
        assert listed is not None
        self.assertEqual(7, listed.rates.output)

    def test_a_price_for_a_time_within_one_without_an_end_gives_way_to_it_again(self) -> None:
        usage_prices.use((), [Own(NEW, self.MINE, 100), Own(NEW, self.MONTH, 200, 300)])
        self.assertEqual([None, 3, 2, 3], [self.cost(NEW, when) for when in (99, 199, 200, 300)])

    def test_a_token_kind_with_no_own_price_leaves_the_cost_unknown(self) -> None:
        usage_prices.use((), [Own(KNOWN, self.MINE, 100)])
        self.assertIsNone(request_cost(KNOWN, {"output": 5, "cache_write_5m": 1}, at=100))

    def test_the_long_price_is_the_persons_own(self) -> None:
        tiers = Listing("openai", Rates(1, 1, None, None, 3), Rates(2, 2, None, None, 6), 1000)
        usage_prices.use((), [Own("gpt-made-up", tiers, 100)])
        for prompt, cost in ((1000, 0.001), (1001, 0.002002)):
            self.assertAlmostEqual(
                cost, request_cost("gpt-made-up", {"input": prompt}, at=100) or 0
            )


class OwnCase(UpdateCase):
    def change(self, new: Mapping | None, replaces: Mapping | None = None) -> own_prices.State:
        return own_prices.change(self.store_path, {"price": new, "replaces": replaces})

    def refused(self, new: object, replaces: object = None) -> tuple[str, str]:
        with self.assertRaises(own_prices.RefusedError) as refusal:
            own_prices.change(self.store_path, {"price": new, "replaces": replaces})
        return refusal.exception.field, refusal.exception.problem


class AcceptedTests(OwnCase):
    def test_a_refusal_names_the_field_and_what_is_wrong_and_keeps_nothing(self) -> None:
        def rates(**more: Any) -> dict:
            return {"prices": {**RATES, **more}}

        for reason, payload, said in (
            ("no model", price(" "), ("model", "missing")),
            ("a model in words", price("my model"), ("model", "invalid")),
            ("below nothing", price(**rates(output=-1)), ("prices.output", "negative")),
            ("no price", price(**rates(input=None)), ("prices.input", "missing")),
            ("a price in words", price(**rates(input="2")), ("prices.input", "invalid")),
            ("no number", price(**rates(input=float("nan"))), ("prices.input", "invalid")),
            ("no day", price(since=None), ("since", "missing")),
            ("a day of no place", price(since="2030-03-01"), ("since", "invalid")),
            ("an end first", price(until=day(1)), ("until", "before_start")),
            (
                "no length",
                price(long={"above": None, "prices": RATES}),
                ("long.above", "missing"),
            ),
            (
                "a long price below nothing",
                price(long={"above": 1000, "prices": {**RATES, "input": -2}}),
                ("long.input", "negative"),
            ),
        ):
            with self.subTest(reason=reason):
                self.assertEqual(said, self.refused(payload))
        self.assertEqual(own_prices.State(), own_prices.read(self.store_path))

    def test_two_prices_of_one_moment_are_refused_and_others_are_not(self) -> None:
        self.change(price(since=day(5), until=day(10)))
        for since, until, field in (
            (5, None, "since"),
            (9, None, "since"),
            (1, 6, "until"),
        ):
            with self.subTest(since=since, until=until):
                new = price(since=day(since), until=until and day(until))
                self.assertEqual((field, "overlap"), self.refused(new))
        self.change(price(since=day(1)))
        self.change(price(since=day(10)))
        self.change(price("gpt-made-up", since=day(5)))
        self.assertEqual(4, len(own_prices.read(self.store_path).prices))

    def test_a_price_is_replaced_and_taken_away_by_its_model_and_start(self) -> None:
        self.change(price(f"{NEW}-20300101"))
        named = {"model": NEW, "since": day(1)}
        self.change(price(since=day(2)), named)
        self.assertEqual(
            [(NEW, at(2))], [(o.model, o.since) for o in own_prices.read(self.store_path).prices]
        )
        self.assertEqual(("price", "gone"), self.refused(price(), named))
        self.change(None, {"model": NEW, "since": day(2)})
        self.assertEqual((), own_prices.read(self.store_path).prices)

    def test_a_file_that_cannot_be_read_is_kept_and_refuses_a_change(self) -> None:
        self.change(price())
        path = own_prices.path_for(self.store_path)
        with open(path, "w", encoding="utf-8") as file:
            file.write('{"prices": [')
        self.assertEqual(("price", "unreadable"), self.refused(price(KNOWN)))
        with open(path, encoding="utf-8") as file:
            self.assertEqual('{"prices": [', file.read())
        self.assertFalse(self.view()["own_readable"])


class RecountTests(OwnCase):
    """The requests already recorded, after a change of an own price."""

    def setUp(self) -> None:
        super().setUp()
        # A run whose requests stand on both sides of a day: an hour apart from midnight.
        self.ticks((4 * HOUR - 60, 4 * HOUR + 120), (50 * HOUR - 60, 50 * HOUR + 120))
        self.run_across = self.session("across")
        self.run_across.model = KNOWN
        for start in (4 * HOUR, 50 * HOUR):
            self.run_across.prompt(start)
            self.run_across.end_turn(start + 30, spent=usage(output=1000))
        self.read()
        self.now = epoch(60 * HOUR)
        self.background = usage_reread.Reader(self.reader, self.store_path)
        self.catch_up()

    def catch_up(self) -> None:
        while self.background.run_pass(self.said.append):
            pass

    def costs(self, session: str = "across") -> list[float | None]:
        return [
            None if cost is None else round(cost, 6)
            for (cost,) in self.reader.execute(
                "SELECT estimated_api_cost_usd FROM usage_segments WHERE output_tokens > 0"
                " AND session_id = ? ORDER BY started_at",
                (session,),
            )
        ]

    #: 10 tokens of input, 100 read from the cache, 20 written to it and 1000 of output, by
    #: the table and by the own prices.
    LISTED = round((10 * 4 + 100 * 0.2 + 20 * 5 + 1000 * 20) / 1e6, 6)
    MINE = round((10 * 2 + 100 * 0.5 + 20 * 3 + 1000 * 10) / 1e6, 6)

    def test_a_past_start_recounts_from_that_day_and_nothing_before_it(self) -> None:
        self.assertEqual([self.LISTED, self.LISTED], self.costs())
        self.change(price(KNOWN, since=day(6)))
        self.assertTrue(self.view()["own"][0]["recounting"])
        self.catch_up()
        self.assertEqual([self.LISTED, self.MINE], self.costs())
        self.assertFalse(self.view()["own"][0]["recounting"])
        self.change(None, {"model": KNOWN, "since": day(6)})
        self.catch_up()
        self.assertEqual([self.LISTED, self.LISTED], self.costs())

    def test_a_model_no_list_names_gets_a_cost_from_its_start(self) -> None:
        self.assertEqual([None], self.costs("unpriced"))
        self.change(price(since=day(5)))
        self.catch_up()
        self.assertEqual([None], self.costs("unpriced"))
        self.assertEqual("warn", self.finding(), "its earlier requests still have no cost")
        self.change(price(since=day(1)), {"model": NEW, "since": day(5)})
        self.catch_up()
        self.assertEqual([self.MINE], self.costs("unpriced"))
        self.assertEqual("ok", self.finding())

    def finding(self) -> str:
        (check,) = [c for c in doctor._store_checks() if c["id"] == "usage-prices"]
        return check["status"]

    def test_only_the_runs_of_the_changed_time_are_read_again(self) -> None:
        self.change(price(KNOWN, since=day(20)))
        self.catch_up()
        self.change(price(KNOWN, since=day(20), until=day(25)), {"model": KNOWN, "since": day(20)})
        self.catch_up()
        self.assertEqual(0, self.background.rebuilt)
        self.change(price(KNOWN, since=day(6)), {"model": KNOWN, "since": day(20)})
        self.catch_up()
        self.assertEqual(1, self.background.rebuilt)

    def test_a_run_whose_transcript_is_gone_keeps_its_cost_and_is_counted(self) -> None:
        os.remove(self.run_across.path)
        self.change(price(KNOWN, since=day(6)))
        self.catch_up()
        self.assertEqual([self.LISTED, self.LISTED], self.costs())
        (own,) = self.view()["own"]
        self.assertEqual((False, 1), (own["recounting"], own["kept"]))

    def test_a_change_made_while_no_reader_runs_is_taken_up_by_the_next(self) -> None:
        self.change(price(KNOWN, since=day(6)))
        self.background = usage_reread.Reader(self.reader, self.store_path)
        self.catch_up()
        self.assertEqual([self.LISTED, self.MINE], self.costs())
        self.assertEqual((), own_prices.read(self.store_path).pending)


class ShownTests(OwnCase):
    def test_a_price_says_whether_it_is_in_force_and_what_it_stands_over(self) -> None:
        self.refresh({NEW: entry(), KNOWN: known()})
        self.change(price(since=day(1)))
        self.change(price(KNOWN, since=day(20)))
        self.change(price("gpt-made-up", since=day(1), until=day(2)))
        shown = {own["model"]: own for own in self.view()["own"]}
        self.assertEqual(
            {NEW: "in_force", KNOWN: "planned", "gpt-made-up": "ended"},
            {name: own["state"] for name, own in shown.items()},
        )
        self.assertEqual(
            ("litellm", 7.0),
            (shown[NEW]["instead"]["source"], shown[NEW]["instead"]["prices"]["output"]),
        )
        self.assertEqual("release", shown[KNOWN]["instead"]["source"])
        self.assertIsNone(shown["gpt-made-up"]["instead"])
        self.assertEqual("own", self.shown(NEW)["source"])

    def test_the_list_is_followed_under_an_own_price(self) -> None:
        self.change(price(KNOWN, since=day(1)))
        self.refresh({KNOWN: known(output_cost_per_token=2.5e-05)})
        self.assertEqual(10, request_cost(KNOWN, OUTPUT, at=self.now))
        self.change(None, {"model": KNOWN, "since": day(1)})
        price_updates.load(self.store_path)
        self.assertEqual(20, request_cost(KNOWN, OUTPUT, at=self.now - 1))
        self.assertEqual(25, request_cost(KNOWN, OUTPUT, at=self.now))

    def test_requests_that_name_no_model_are_told_from_a_model_without_a_price(self) -> None:
        self.assertFalse(self.view()["unnamed"])
        self.reader.execute("UPDATE usage_segments SET model = NULL WHERE output_tokens > 0")
        view = self.view()
        self.assertTrue(view["unnamed"])
        self.assertEqual([], view["models"])


if __name__ == "__main__":
    unittest.main()
