"""Prices against the published tables: every expected value is worked out by hand here."""

from __future__ import annotations

import unittest
from datetime import datetime

from server.telemetry import liveness, usage_prices
from server.telemetry.usage_context import Context
from server.telemetry.usage_ledger import Ledger
from server.telemetry.usage_prices import request_cost
from server.telemetry.usage_sources import OUTPUT, RESPONSE
from server.telemetry.usage_steps import REPLY, Part, Step
from server.telemetry.usage_targets import CODEX

ONE_OF_EACH = {
    "input": 1_000_000,
    "cached_read": 1_000_000,
    "cache_write_5m": 1_000_000,
    "cache_write_1h": 1_000_000,
    "output": 1_000_000,
}


class ClaudeTests(unittest.TestCase):
    def test_the_table_prices_each_kind_apart(self) -> None:
        for model, expected in (
            ("claude-opus-5-6", 4 + 0.20 + 5 + 8 + 20),
            ("claude-sonnet-5-6", 2 + 0.10 + 2.5 + 4 + 10),
            ("claude-opus-5-5", 4 + 0.20 + 5 + 8 + 20),
            ("claude-sonnet-5-5", 2 + 0.10 + 2.5 + 4 + 10),
            ("claude-fable-5-1", 10 + 0.25 + 12.5 + 20 + 50),
            ("claude-opus-5", 5 + 0.5 + 6.25 + 10 + 25),
        ):
            with self.subTest(model):
                self.assertAlmostEqual(expected, request_cost(model, ONE_OF_EACH))

    def test_fable_and_mythos_5_2_price_each_kind_at_its_own_rate(self) -> None:
        # The pricing page, read 2026-11-10, lists both at $8 input, $0.20 cache hits, $10
        # and $16 for five-minute and one-hour writes, $40 output, per million tokens. A
        # different count of each kind, so two rates swapped give another total.
        spent = {
            "input": 1_000_000,
            "cached_read": 2_000_000,
            "cache_write_5m": 3_000_000,
            "cache_write_1h": 4_000_000,
            "output": 5_000_000,
        }
        for model in ("claude-fable-5-2", "claude-mythos-5-2"):
            with self.subTest(model):
                self.assertAlmostEqual(
                    8 + 2 * 0.20 + 3 * 10 + 4 * 16 + 5 * 40, request_cost(model, spent)
                )

    def test_fable_and_mythos_5_2_in_fast_mode_pay_the_pages_fast_prices(self) -> None:
        # The page's fast-mode table: $16 input and $80 output per million tokens for both.
        for model in ("claude-fable-5-2", "claude-mythos-5-2"):
            with self.subTest(model):
                self.assertAlmostEqual(
                    16 + 80,
                    request_cost(model, {"input": 10**6, "output": 10**6}, speed="fast"),
                )

    def test_a_write_for_an_hour_costs_more_than_one_for_five_minutes(self) -> None:
        self.assertAlmostEqual(5.0, request_cost("claude-opus-5-5", {"cache_write_5m": 10**6}))
        self.assertAlmostEqual(8.0, request_cost("claude-opus-5-5", {"cache_write_1h": 10**6}))

    def test_haiku_over_a_hundred_thousand_pays_the_higher_prices_for_all_of_it(self) -> None:
        # The prompt is 100,000 exactly: the lower prices.
        at_limit = {"input": 1_000, "cached_read": 90_000, "cache_write_5m": 9_000, "output": 2_000}
        self.assertAlmostEqual(
            (1_000 * 0.10 + 90_000 * 0.01 + 9_000 * 0.125 + 2_000 * 0.50) / 1e6,
            request_cost("claude-haiku-5-5", at_limit),
        )
        # One more cached token makes the whole request dearer, its cache reads included.
        over = {**at_limit, "cached_read": 90_001}
        self.assertAlmostEqual(
            (1_000 * 0.50 + 90_001 * 0.05 + 9_000 * 0.625 + 2_000 * 2.50) / 1e6,
            request_cost("claude-haiku-5-5", over),
        )

    def test_the_output_does_not_count_towards_the_prompt(self) -> None:
        self.assertAlmostEqual(
            (90_000 * 0.10 + 90_000 * 0.50) / 1e6,
            request_cost("claude-haiku-5-5", {"input": 90_000, "output": 90_000}),
        )

    def test_us_only_inference_costs_a_tenth_more_on_every_kind(self) -> None:
        self.assertAlmostEqual(
            (4 + 0.20 + 5 + 8 + 20) * 1.1, request_cost("claude-opus-5-5", ONE_OF_EACH, geo="us")
        )
        for geo in ("global", "not_available", None):
            with self.subTest(geo):
                self.assertAlmostEqual(
                    4 + 0.20 + 5 + 8 + 20, request_cost("claude-opus-5-5", ONE_OF_EACH, geo=geo)
                )

    def test_fast_mode_doubles_the_models_that_have_it(self) -> None:
        for model in ("claude-opus-5-6", "claude-opus-5-5"):
            self.assertAlmostEqual(
                8 + 40, request_cost(model, {"input": 10**6, "output": 10**6}, speed="fast")
            )
        self.assertAlmostEqual(
            10.0, request_cost("claude-opus-5-5", {"cache_write_5m": 10**6}, speed="fast")
        )
        self.assertAlmostEqual(
            0.4, request_cost("claude-opus-5-5", {"cached_read": 10**6}, speed="fast")
        )

    def test_a_speed_no_page_prices_for_that_model_has_no_price(self) -> None:
        for model in ("claude-sonnet-5-6", "claude-sonnet-5-5"):
            self.assertIsNone(request_cost(model, ONE_OF_EACH, speed="fast"))
        self.assertIsNone(request_cost("claude-opus-5-5", ONE_OF_EACH, speed="warp"))

    def test_a_search_is_charged_on_top_of_tokens(self) -> None:
        self.assertAlmostEqual(
            20.0 + 3 * 0.01, request_cost("claude-opus-5-5", {"output": 10**6}, searches=3)
        )

    def test_a_dated_or_suffixed_id_is_the_same_model(self) -> None:
        self.assertAlmostEqual(5.0, request_cost("claude-opus-4-5-20251101", {"input": 10**6}))
        self.assertAlmostEqual(4.0, request_cost("claude-opus-5-5[1m]", {"input": 10**6}))


class OpenAiTests(unittest.TestCase):
    def test_up_to_the_limit_is_short_and_past_it_the_whole_request_is_long(self) -> None:
        short = {"input": 72_000, "cached_read": 200_000, "output": 10_000}
        self.assertAlmostEqual(
            (72_000 * 2 + 200_000 * 0.10 + 10_000 * 10) / 1e6, request_cost("gpt-6.1-sol", short)
        )
        long_prompt = {**short, "input": 72_001}
        self.assertAlmostEqual(
            (72_001 * 4 + 200_000 * 0.20 + 10_000 * 15) / 1e6,
            request_cost("gpt-6.1-sol", long_prompt),
        )

    def test_62_prices_use_the_context_and_pacific_ultrafast_cutover(self) -> None:
        before = datetime.fromisoformat("2027-03-01T07:59:59Z").timestamp()
        after = before + 1
        for model, short, long_cost in (
            ("gpt-6.2-sol", 0.1 * 2 + 0.1 * 0.10 + 10, 0.3 * 4 + 15),
            ("gpt-6.2-astra", 0.1 * 8 + 0.1 * 0.40 + 40, 0.3 * 16 + 60),
        ):
            with self.subTest(model=model):
                tokens = {"input": 100_000, "cached_read": 100_000, "output": 1_000_000}
                self.assertAlmostEqual(short, request_cost(model, tokens))
                long_tokens = {"input": 300_000, "output": 1_000_000}
                self.assertAlmostEqual(
                    2 * long_cost, request_cost(model, long_tokens, speed="fast")
                )
                for at, factor in ((before, 3), (after, 6)):
                    self.assertAlmostEqual(
                        factor * short, request_cost(model, tokens, speed="ultrafast", at=at)
                    )
        self.assertIsNone(request_cost("gpt-6.2-sol-wm", {"input": 1}))

    def test_63_astra_pays_the_page_s_rates_and_has_no_ultrafast(self) -> None:
        # Its model page, read 2026-12-23: $8, $0.40, $10 and $40 per million tokens, over
        # 272,000 input tokens $16 and $60, Batch at half and Fast mode at twice the rate.
        tokens = {
            "input": 100_000,
            "cached_read": 100_000,
            "cache_write_5m": 50_000,
            "output": 10**6,
        }
        short = 0.1 * 8 + 0.1 * 0.40 + 0.05 * 10 + 40
        for speed, expected in ((None, short), ("batch", short / 2), ("fast", short * 2)):
            with self.subTest(speed=speed):
                self.assertAlmostEqual(expected, request_cost("gpt-6.3-astra", tokens, speed=speed))
        self.assertAlmostEqual(
            0.3 * 16 + 60, request_cost("gpt-6.3-astra", {"input": 300_000, "output": 10**6})
        )
        self.assertIsNone(request_cost("gpt-6.3-astra", tokens, speed="ultrafast"))

    def test_luna_reserve_pays_the_prices_of_the_model_it_runs(self) -> None:
        # OpenAI's help page calls it additional usage with GPT-5.6 Luna: $0.20 and $1.20.
        self.assertAlmostEqual(
            0.1 * 0.20 + 1.20, request_cost("gpt-reserve", {"input": 100_000, "output": 10**6})
        )
        # A name only Codex gives it, which no other price list would have.
        self.assertNotIn("gpt-reserve", usage_prices.listings())

    def test_the_flagship_is_priced(self) -> None:
        self.assertAlmostEqual(
            0.1 * 10 + 0.1 * 1 + 50,
            request_cost(
                "gpt-6-astra", {"input": 100_000, "cached_read": 100_000, "output": 10**6}
            ),
        )

    def test_long_prices_of_the_models_the_page_gives_them_for(self) -> None:
        over = {"input": 300_000, "output": 1_000_000}
        for model, expected in (
            ("gpt-6-astra", 0.3 * 20 + 75),
            ("gpt-6-luna", 0.3 * 0.20 + 0.75),
            ("gpt-5.6-sol", 0.3 * 10 + 45),
            ("gpt-6.1-terra", 0.3 * 2 + 7.5),
            ("gpt-6-sol", 0.3 * 4 + 15),
            ("gpt-5.6-terra", 0.3 * 4 + 18),
            ("gpt-5.6-luna", 0.3 * 0.40 + 1.80),
        ):
            with self.subTest(model):
                self.assertAlmostEqual(expected, request_cost(model, over))

    def test_sol_prices_use_the_utc_dates_of_the_promotion(self) -> None:
        for at, input_rate, output_rate in (
            ("2026-08-20T23:59:59Z", 5, 30),
            ("2026-08-21T00:00:00Z", 4, 20),
            ("2026-11-30T23:59:59Z", 4, 20),
            ("2026-12-01T00:00:00Z", 5, 30),
        ):
            with self.subTest(at=at):
                timestamp = datetime.fromisoformat(at).timestamp()
                self.assertAlmostEqual(
                    0.1 * input_rate + output_rate,
                    request_cost("gpt-5.6-sol", {"input": 100_000, "output": 10**6}, at=timestamp),
                )
                self.assertAlmostEqual(
                    0.3 * 2 * input_rate + 1.5 * output_rate,
                    request_cost("gpt-5.6-sol", {"input": 300_000, "output": 10**6}, at=timestamp),
                )

    def test_the_sol_listing_carries_the_current_cache_rates(self) -> None:
        sol = usage_prices.listings()["gpt-5.6-sol"]
        self.assertEqual(sol.rates, usage_prices.Rates(5, 0.50, 6.25, 12.5, 30))
        self.assertEqual(sol.long, usage_prices.Rates(10, 1, 12.5, 25, 45))

    def test_a_model_with_no_long_prices_keeps_its_only_ones(self) -> None:
        self.assertAlmostEqual(
            0.3 * 1.75 + 14, request_cost("gpt-5.3-codex", {"input": 300_000, "output": 10**6})
        )

    def test_fast_is_twice_the_tier_it_falls_in(self) -> None:
        self.assertAlmostEqual(
            2 * (0.3 * 4 + 15),
            request_cost("gpt-6.1-sol", {"input": 300_000, "output": 10**6}, speed="priority"),
        )

    def test_a_tier_nobody_has_seen_has_no_price(self) -> None:
        self.assertIsNone(request_cost("gpt-6.1-sol", {"input": 1}, speed="flex"))

    def test_the_inference_geo_of_another_vendor_changes_nothing(self) -> None:
        self.assertAlmostEqual(0.2, request_cost("gpt-6.1-sol", {"input": 100_000}, geo="us"))

    def test_a_cache_write_with_no_listed_price_leaves_the_request_unpriced(self) -> None:
        self.assertIsNone(request_cost("gpt-5.3-codex", {"cache_write_5m": 1}))
        self.assertAlmostEqual(0.0, request_cost("gpt-5.3-codex", {"cache_write_5m": 0}))


class UnknownTests(unittest.TestCase):
    def test_a_model_on_neither_page_has_no_price_and_not_a_zero(self) -> None:
        for model in ("codex-auto-review", "gpt-99", "claude-opus-9-9", "<synthetic>", ""):
            with self.subTest(model):
                self.assertIsNone(request_cost(model, ONE_OF_EACH))

    def test_a_model_known_to_have_no_public_price_is_not_priced(self) -> None:
        self.assertIn("codex-auto-review", usage_prices.UNLISTED)
        self.assertEqual(
            [], [model for model in usage_prices.UNLISTED if usage_prices.priced(model)]
        )

    def test_reasoning_costs_nothing_apart(self) -> None:
        self.assertAlmostEqual(
            20.0, request_cost("claude-opus-5-5", {"output": 10**6, "reasoning": 10**6})
        )

    def test_the_listings_carry_the_long_prices_and_where_they_start(self) -> None:
        listed = usage_prices.listings()
        self.assertEqual(
            (100_000, 0.50),
            (listed["claude-haiku-5-5"].long_prompt, listed["claude-haiku-5-5"].long.input),
        )
        self.assertEqual(
            (272_000, 4), (listed["gpt-6.1-sol"].long_prompt, listed["gpt-6.1-sol"].long.input)
        )
        self.assertIsNone(listed["gpt-5.3-codex"].long)
        self.assertEqual("openai", listed["gpt-6.1-sol"].vendor)
        self.assertEqual("anthropic", listed["claude-fable-5-2"].vendor)

    def test_each_listing_holds_the_prices_a_request_pays(self) -> None:
        # The release check compares the listings with another list, so they must be
        # what requests are priced at, the long prices past their length included.
        for model, listing in usage_prices.listings().items():
            with self.subTest(model):
                for kind in usage_prices.PRICED_KINDS:
                    rate = getattr(listing.rates, kind)
                    # A thousand tokens stays under every length a long price starts at.
                    cost = request_cost(model, {kind: 1_000})
                    if rate is None or cost is None:
                        self.assertEqual(rate, cost, kind)
                    else:
                        self.assertAlmostEqual(rate, cost * 1_000, msg=kind)
                if listing.long is not None and listing.long_prompt is not None:
                    over = listing.long_prompt + 1
                    self.assertAlmostEqual(
                        listing.long.input * over / 1e6, request_cost(model, {"input": over})
                    )

    def test_record_date_prices_the_context_parts_and_the_whole_request(self) -> None:
        for moment, inputs, outputs in (
            ("2026-11-30T23:59:59Z", 4_000, 20_000),
            ("2026-12-01T00:00:00Z", 5_000, 30_000),
        ):
            with self.subTest(moment=moment):
                at = datetime.fromisoformat(moment).timestamp()
                context = Context(None, CODEX)
                ledger = Ledger(
                    [],
                    {},
                    liveness.Coverage([]),
                    lambda _n: False,
                    lambda _at: (None, None),
                    context,
                )
                model = "gpt-5.6-sol"
                tokens = {"input": 1_000, "output": 1_000}
                part = Part(model, tokens, request_cost(model, tokens, at=at))
                ledger.count(Step(at, REPLY, request="req_1", parts=[part]))
                context.flush()
                parts = ledger.rows[0].parts
                self.assertEqual(outputs, parts[OUTPUT, RESPONSE, RESPONSE, None].micros)
                self.assertEqual(inputs + outputs, sum(p.micros or 0 for p in parts.values()))

    def test_the_book_is_a_date(self) -> None:
        self.assertRegex(usage_prices.PRICE_BOOK, r"^\d{4}-\d{2}-\d{2}$")


if __name__ == "__main__":
    unittest.main()
