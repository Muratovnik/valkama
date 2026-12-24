"""Model prices fetched from LiteLLM's list: what is read, what changes, and when it is asked.

Expected values come from the rules the sources state (`price_list`, `price_updates` and
the periods of `usage_prices`) and from documents written here in the list's shape. Every
model and price is invented. Nothing here reaches the network: the list is a document
handed over, or one served by a local server.
"""

from __future__ import annotations

import http.client
import http.server
import json
import os
import threading
import unittest
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from unittest import mock

from server import housekeeping
from server.ops import doctor
from server.telemetry import price_list, price_updates, usage_prices, usage_reread
from server.telemetry.usage_prices import Listing, Period, Rates, request_cost
from tests.usage_fixtures import HOUR, START, Case, usage

DAY = 24 * HOUR
#: A model no table lists, and one the server's own table does.
NEW = "claude-unlisted-9"
KNOWN = "claude-opus-5-5"
OUTPUT = {"output": 1_000_000}


def entry(vendor: str = "anthropic", **prices: Any) -> dict:
    """A model of the list at made-up prices, in USD per token as the list states them."""

    return {
        "litellm_provider": vendor,
        "input_cost_per_token": 3e-06,
        "cache_read_input_token_cost": 3e-07,
        "cache_creation_input_token_cost": 3.75e-06,
        "cache_creation_input_token_cost_above_1hr": 6e-06,
        "output_cost_per_token": 7e-06,
        **prices,
    }


def known(**prices: Any) -> dict:
    """The table's own model at the table's own prices, but for the ones given."""

    return entry(
        **{
            "input_cost_per_token": 4e-06,
            "cache_read_input_token_cost": 2e-07,
            "cache_creation_input_token_cost": 5e-06,
            "cache_creation_input_token_cost_above_1hr": 8e-06,
            "output_cost_per_token": 2e-05,
            **prices,
        }
    )


class QuoteTests(unittest.TestCase):
    def test_a_model_is_quoted_per_million_tokens_with_its_long_prices(self) -> None:
        listed = entry(
            "openai",
            cache_creation_input_token_cost_above_12hr=7.5e-06,
            input_cost_per_token_above_272k_tokens=6e-06,
            cache_read_input_token_cost_above_272k_tokens=6e-07,
            output_cost_per_token_above_272k_tokens=1.05e-05,
        )
        quote = price_list.quote({"gpt-made-up": listed}, "gpt-made-up")
        assert quote is not None
        self.assertEqual(("openai", 272_000), (quote.vendor, quote.long_prompt))
        for kind, price in (
            ("input", 3),
            ("cached_read", 0.3),
            ("cache_write_5m", 3.75),
            ("cache_write_1h", 7.5),
            ("output", 7),
        ):
            self.assertAlmostEqual(price, quote.rates[kind] or 0, msg=kind)
        assert quote.long is not None
        self.assertAlmostEqual(6, quote.long["input"] or 0)
        self.assertAlmostEqual(10.5, quote.long["output"] or 0)
        self.assertIsNone(quote.long["cache_write_5m"])

    def test_a_dated_id_is_the_model_and_its_own_id_comes_first(self) -> None:
        dated = entry(output_cost_per_token=9e-06)
        self.assertIsNotNone(price_list.quote({f"{NEW}-20300101": dated}, NEW))
        both = price_list.quote({f"{NEW}-20300101": dated, NEW: entry()}, NEW)
        assert both is not None
        self.assertAlmostEqual(7, both.rates["output"] or 0)

    def test_what_cannot_price_a_request_is_no_quote(self) -> None:
        for reason, listed in {
            "another vendor's resale": entry("bedrock"),
            "a zero nobody entered a price over": entry(output_cost_per_token=0),
            "no price for output": {**entry(), "output_cost_per_token": None},
            "a price in words": {**entry(), "input_cost_per_token": "3e-06"},
            "a price below nothing": entry(input_cost_per_token=-1e-06),
            "two long lengths": entry(
                input_cost_per_token_above_128k_tokens=1e-05,
                input_cost_per_token_above_200k_tokens=2e-05,
            ),
        }.items():
            with self.subTest(reason=reason):
                self.assertIsNone(price_list.quote({NEW: listed}, NEW))


class FetchTests(unittest.TestCase):
    """The request itself, against a server on this machine."""

    def serve(self, status: int, body: bytes) -> dict | price_list.PriceListError:
        asked: list[tuple[str, set[str]]] = []
        self.asked = asked

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                asked.append((self.path, {name.lower() for name in self.headers}))
                self.send_response(status)
                self.send_header("Location", "/elsewhere")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args: object) -> None:
                pass

        server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            return price_list.fetch(
                lambda: http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=60)
            )
        except price_list.PriceListError as failure:
            return failure
        finally:
            server.shutdown()
            server.server_close()
            thread.join(2)

    def test_the_list_is_asked_for_once_and_nothing_is_said_of_this_machine(self) -> None:
        self.assertEqual({NEW: entry()}, self.serve(200, json.dumps({NEW: entry()}).encode()))
        ((path, headers),) = self.asked
        self.assertEqual(price_list.PATH, path)
        self.assertEqual({"host", "accept", "accept-encoding", "user-agent"}, headers)

    def test_anything_but_the_list_is_a_failure_that_says_why(self) -> None:
        for status, body, said in (
            (302, b"{}", "HTTP 302"),
            (500, b"{}", "HTTP 500"),
            (200, b"<html>rate limited</html>", "not JSON"),
            (200, b"[]", "not a price list"),
        ):
            with self.subTest(status=status, body=body):
                self.assertIn(said, str(self.serve(status, body)))
                self.assertEqual(1, len(self.asked), "a redirect was followed")

    def test_a_host_that_does_not_answer_is_a_failure(self) -> None:
        def unreachable() -> http.client.HTTPConnection:
            connection = mock.Mock()
            connection.request.side_effect = OSError("no route to host")
            return connection

        with self.assertRaisesRegex(price_list.PriceListError, "no route to host"):
            price_list.fetch(unreachable)


class PeriodTests(unittest.TestCase):
    """What a request pays when fetched periods stand beside the table."""

    NOW = 2_000_000_000.0
    CHEAP = Listing("anthropic", Rates(1, 0.1, 1.25, 2, 5))
    DEAR = Listing("anthropic", Rates(2, 0.2, 2.5, 4, 10))

    def setUp(self) -> None:
        self.addCleanup(usage_prices.use, ())

    def cost(self, model: str, at: float | None = None) -> float | None:
        return request_cost(model, OUTPUT, at=at)

    def test_a_model_with_no_price_before_pays_the_fetched_one_at_any_time(self) -> None:
        self.assertIsNone(self.cost(NEW))
        usage_prices.use([Period(NEW, self.CHEAP)])
        for at in (None, 0.0, self.NOW):
            self.assertEqual(5, self.cost(NEW, at))
        self.assertEqual(5, self.cost(f"{NEW}-20300101[1m]"))
        usage_prices.use(())
        self.assertIsNone(self.cost(NEW))

    def test_a_changed_price_leaves_earlier_requests_at_the_former_one(self) -> None:
        usage_prices.use(
            [
                Period(NEW, self.CHEAP),
                Period(NEW, self.DEAR, self.NOW, self.CHEAP),
                Period(KNOWN, self.DEAR, self.NOW, usage_prices.listings()[KNOWN]),
            ]
        )
        self.assertEqual((5, 10), (self.cost(NEW, self.NOW - 1), self.cost(NEW, self.NOW)))
        self.assertEqual((20, 10), (self.cost(KNOWN, self.NOW - 1), self.cost(KNOWN, self.NOW)))
        self.assertEqual(10, self.cost(KNOWN))

    def test_a_table_checked_later_prices_from_its_own_date(self) -> None:
        checked = "2033-06-01"
        day = 2_001_196_800.0
        change = Period(KNOWN, self.DEAR, self.NOW, self.CHEAP)
        with mock.patch.object(usage_prices, "PRICE_BOOK", checked):
            usage_prices.use([Period(KNOWN, self.CHEAP), change])
        self.assertEqual(5, self.cost(KNOWN, self.NOW - 1))
        self.assertEqual(10, self.cost(KNOWN, day - 1))
        self.assertEqual(20, self.cost(KNOWN, day))

    def test_a_table_that_learned_the_model_replaces_what_was_fetched_for_it(self) -> None:
        usage_prices.use([Period(KNOWN, self.CHEAP)])
        self.assertEqual(20, self.cost(KNOWN))

    def test_the_book_names_the_table_and_what_stands_beside_it(self) -> None:
        self.assertEqual(usage_prices.PRICE_BOOK, usage_prices.book())
        usage_prices.use([Period(NEW, self.CHEAP)])
        first = usage_prices.book()
        usage_prices.use([Period(NEW, self.DEAR)])
        self.assertEqual(3, len({usage_prices.PRICE_BOOK, first, usage_prices.book()}))
        usage_prices.use([Period(NEW, self.CHEAP)])
        self.assertEqual(first, usage_prices.book())


class UpdateCase(Case):
    """A store with one finished run of a model the table does not list."""

    def setUp(self) -> None:
        super().setUp()
        self.addCleanup(usage_prices.use, ())
        self.ticks((0, 3 * HOUR))
        run = self.session("unpriced")
        run.model = NEW
        run.prompt(0)
        run.end_turn(30, spent=usage(output=1000))
        self.read()
        self.now = START.timestamp() + HOUR

    def refresh(self, document: Mapping | Exception, now: float | None = None):
        fetch = mock.Mock(side_effect=[document])
        state = price_updates.refresh(
            self.reader, self.store_path, now=self.now if now is None else now, fetch=fetch
        )
        fetch.assert_called_once_with()
        return state

    def view(self) -> dict:
        return price_updates.view(self.reader, self.store_path, now=self.now)

    def shown(self, name: str) -> dict:
        (found,) = [model for model in self.view()["models"] if model["model"] == name]
        return found


class RefreshTests(UpdateCase):
    def costs(self) -> list[float | None]:
        return [
            row[0]
            for row in self.reader.execute(
                "SELECT estimated_api_cost_usd FROM usage_segments WHERE output_tokens > 0"
            )
        ]

    def test_a_model_without_a_price_gets_the_lists_and_its_requests_a_cost(self) -> None:
        self.assertEqual([None], self.costs())
        self.assertEqual((NEW,), price_updates.unpriced(self.reader))
        self.refresh({NEW: entry(), KNOWN: known()})
        self.assertEqual((), price_updates.unpriced(self.reader))
        reader = usage_reread.Reader(self.reader, self.store_path)
        while reader.run_pass(self.said.append):
            pass
        (cost,) = self.costs()
        assert cost is not None
        # The turn's 10 input tokens, 100 read from the cache and 20 written to it, too.
        self.assertAlmostEqual(1000 * 7e-06 + 10 * 3e-06 + 100 * 3e-07 + 20 * 3.75e-06, cost)
        self.assertEqual(
            {
                "model": NEW,
                "prices": {
                    "input": 3.0,
                    "cached_read": 0.3,
                    "cache_write_5m": 3.75,
                    "cache_write_1h": 6.0,
                    "output": 7.0,
                },
                "long": None,
                "source": "litellm",
                "since": None,
                "before": None,
                "published": True,
            },
            self.shown(NEW),
        )

    def test_a_reader_already_running_takes_up_prices_fetched_since(self) -> None:
        reader = usage_reread.Reader(self.reader, self.store_path)
        while reader.run_pass(self.said.append):
            pass
        self.assertEqual([None], self.costs())
        self.refresh({NEW: entry(), KNOWN: known()})
        usage_prices.use(())  # as in another process, which only the file tells
        while reader.run_pass(self.said.append):
            pass
        self.assertNotIn(None, self.costs())

    def test_a_changed_price_applies_from_the_look_that_noticed_it(self) -> None:
        self.refresh({KNOWN: known(output_cost_per_token=2.5e-05)})
        self.assertEqual(20, request_cost(KNOWN, OUTPUT, at=self.now - 1))
        self.assertEqual(25, request_cost(KNOWN, OUTPUT, at=self.now))
        # The same list again changes nothing more.
        state = self.refresh({KNOWN: known(output_cost_per_token=2.5e-05)}, self.now + DAY)
        self.assertEqual(1, len(state.periods))
        state = self.refresh({KNOWN: known()}, self.now + 2 * DAY)
        self.assertEqual(2, len(state.periods))
        self.assertEqual(25, request_cost(KNOWN, OUTPUT, at=self.now + DAY))
        self.assertEqual(20, request_cost(KNOWN, OUTPUT, at=self.now + 2 * DAY))

    def test_a_fetched_price_is_followed_when_the_list_changes_it(self) -> None:
        self.refresh({NEW: entry(), KNOWN: known()})
        self.refresh({NEW: entry(output_cost_per_token=8e-06), KNOWN: known()}, self.now + DAY)
        self.now += 2 * DAY
        shown = self.shown(NEW)
        self.assertEqual((8.0, 7.0), (shown["prices"]["output"], shown["before"]["output"]))
        self.assertIsNotNone(shown["since"])

    def test_what_the_list_leaves_out_keeps_its_price(self) -> None:
        partial = known()
        del partial["cache_creation_input_token_cost_above_1hr"]
        self.assertEqual((), self.refresh({KNOWN: partial}).periods)
        self.assertEqual((NEW,), price_updates.unpriced(self.reader))
        self.assertIsNone(self.shown(NEW)["prices"])

    def test_a_failure_is_named_and_changes_no_price(self) -> None:
        self.refresh({NEW: entry(), KNOWN: known()})
        held = price_updates.read(self.store_path)
        for failure in (
            price_list.PriceListError("the list did not answer"),
            {"some-other-model": entry()},
        ):
            with self.subTest(failure=failure):
                state = self.refresh(failure, self.now + DAY)
                self.assertEqual((held.checked_at, held.periods), (state.checked_at, state.periods))
                self.assertTrue(state.failure)
                self.assertEqual(state.failure, self.view()["failure"]["reason"])
        self.assertIsNone(self.refresh({KNOWN: known()}, self.now + 2 * DAY).failure)
        self.assertIsNone(self.view()["failure"])

    def test_a_file_that_cannot_be_read_is_a_fresh_start(self) -> None:
        self.refresh({NEW: entry(), KNOWN: known()})
        for broken in ("", "[]", "{}", '{"auto": true, "looked_for": [], "periods": [{}]}'):
            with self.subTest(broken=broken):
                with open(price_updates.path_for(self.store_path), "w", encoding="utf-8") as file:
                    file.write(broken)
                self.assertEqual(price_updates.State(), price_updates.load(self.store_path))
                self.assertEqual((NEW,), price_updates.unpriced(self.reader))

    def test_the_doctor_names_a_model_until_a_price_is_fetched_for_it(self) -> None:
        self.assertEqual("warn", self.finding()["status"])
        self.refresh({NEW: entry(), KNOWN: known()})
        usage_prices.use(())  # as in the command, which only the file tells
        # Its runs are priced in the background, and the reader is told nothing is missing.
        self.assertEqual([None], self.costs())
        self.assertEqual("ok", self.finding()["status"])

    def finding(self) -> dict:
        (check,) = [c for c in doctor._store_checks() if c["id"] == "usage-prices"]
        return check


class DueTests(unittest.TestCase):
    """When the updates that run by themselves ask for the list."""

    NOW = 2_000_000_000.0

    def due(self, wanted: tuple[str, ...] = (), **state: object) -> bool:
        held = price_updates.State(**{"auto": True, **state})  # type: ignore[arg-type]
        return price_updates.due(held, wanted, self.NOW)

    def test_never_while_the_switch_is_off(self) -> None:
        self.assertFalse(self.due((NEW,), auto=False))

    def test_at_first_and_then_once_a_day(self) -> None:
        self.assertTrue(self.due())
        self.assertFalse(self.due(checked_at=self.NOW - DAY + 1))
        self.assertTrue(self.due(checked_at=self.NOW - DAY))

    def test_at_once_for_a_model_not_looked_for_yet_and_not_again(self) -> None:
        recent = self.NOW - 60
        self.assertTrue(self.due((NEW,), checked_at=recent))
        self.assertFalse(self.due((NEW,), checked_at=recent, looked_for=(NEW,)))

    def test_an_hour_after_a_failure(self) -> None:
        stale = self.NOW - 5 * DAY
        self.assertFalse(self.due((NEW,), checked_at=stale, failed_at=self.NOW - HOUR + 1))
        self.assertTrue(self.due(checked_at=stale, failed_at=self.NOW - HOUR))


class BackgroundTests(UpdateCase):
    """The listener's own look, with the switch off and on."""

    def looks(self, answer: Mapping | Exception, passes: int = 1) -> int:
        """How often the thread's body asks for the list in so many passes."""

        fetch = mock.Mock(side_effect=lambda: answer)
        if isinstance(answer, Exception):
            fetch.side_effect = answer
        refresh = price_updates.refresh
        with (
            mock.patch.object(housekeeping, "_periodic") as periodic,
            mock.patch.object(housekeeping.store, "db_path", return_value=self.store_path),
            mock.patch.object(
                price_updates,
                "refresh",
                side_effect=lambda conn, path: refresh(conn, path, fetch=fetch),
            ),
        ):
            housekeeping.start_prices(self.said.append)
            for _ in range(passes):
                periodic.call_args.args[2]()
        return fetch.call_count

    def test_nothing_is_asked_until_the_owner_switches_it_on(self) -> None:
        document = {NEW: entry(), KNOWN: known()}
        self.assertEqual(0, self.looks(document, passes=2))
        price_updates.switch(self.store_path, {"auto": True})
        self.assertEqual(1, self.looks(document, passes=2))
        self.assertEqual((), price_updates.unpriced(self.reader))
        self.assertTrue(price_updates.read(self.store_path).auto, "a look turned the switch off")

    def test_a_failure_is_said_once_and_not_retried_on_the_next_pass(self) -> None:
        price_updates.switch(self.store_path, {"auto": True})
        failure = price_list.PriceListError("the list did not answer")
        self.assertEqual(1, self.looks(failure, passes=3))
        self.assertEqual(["model prices were not updated: the list did not answer"], self.said)


class RouteTests(UpdateCase):
    """The routes, through the listener."""

    def setUp(self) -> None:
        super().setUp()
        from server import http_surface

        self.server = http_surface.PlatformHTTPServer(
            ("127.0.0.1", 0),
            http_surface.Handler,
            token_path=Path(self.store_path).with_name("installation-token"),
        )
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        port = mock.patch.dict(os.environ, {"VALKAMA_PORT": str(self.server.server_port)})
        port.start()
        self.addCleanup(port.stop)

    def call(
        self, method: str, path: str, payload: object = None, *, browser: bool = True
    ) -> tuple[int, dict]:
        client = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=60)
        headers = {"Content-Type": "application/json"}
        if browser:
            headers |= {
                "Origin": f"http://127.0.0.1:{self.server.server_port}",
                "Sec-Fetch-Site": "same-origin",
                "X-Valkama-Session": self.server.security_context.browser_session_token,
            }
        try:
            client.request(method, path, None if payload is None else json.dumps(payload), headers)
            response = client.getresponse()
            raw = response.read()
            return response.status, json.loads(raw) if raw else {}
        finally:
            client.close()

    def test_the_switch_is_kept_and_a_payload_of_another_shape_refused(self) -> None:
        status, answer = self.call("GET", "/api/prices")
        self.assertEqual((200, False, None), (status, answer["auto"], answer["checked_at"]))
        status, answer = self.call("PUT", "/api/prices/settings", {"auto": True})
        self.assertEqual((200, True), (status, answer["auto"]))
        refused: tuple[object, ...] = (
            {},
            {"auto": 1},
            {"auto": False, "source": "elsewhere"},
            [],
        )
        for payload in refused:
            with self.subTest(payload=payload):
                self.assertEqual(400, self.call("PUT", "/api/prices/settings", payload)[0])
        self.assertTrue(self.call("GET", "/api/prices")[1]["auto"])

    def test_an_own_price_is_kept_and_a_refusal_names_its_field(self) -> None:
        rates = {"input": 2, "cached_read": 0, "cache_write_5m": None, "cache_write_1h": None}
        price = {
            "model": NEW,
            "since": "2030-03-01T00:00:00+03:00",
            "until": None,
            "prices": {**rates, "output": 10},
            "long": None,
        }
        status, answer = self.call("PUT", "/api/prices/own", {"price": price, "replaces": None})
        self.assertEqual((200, 1), (status, len(answer["own"])))
        self.assertEqual("2030-02-28T21:00:00Z", answer["own"][0]["since"])
        status, answer = self.call("PUT", "/api/prices/own", {"price": price, "replaces": None})
        self.assertEqual(400, status)
        self.assertEqual(
            ("own_price_refused", "since", "overlap", "2030-02-28T21:00:00Z"),
            tuple(answer["error"][name] for name in ("code", "field", "problem", "about")),
        )

    def test_a_press_fetches_and_answers_with_what_is_known_then(self) -> None:
        with mock.patch.object(
            price_updates.refresh,
            "__kwdefaults__",
            {"now": None, "fetch": lambda: {NEW: entry(), KNOWN: known()}},
        ):
            status, answer = self.call("POST", "/api/prices/refresh", {})
        self.assertEqual((200, None, False), (status, answer["failure"], answer["auto"]))
        self.assertIsNotNone(answer["checked_at"])
        self.assertEqual((), price_updates.unpriced(self.reader))

    def test_a_write_without_the_browsers_credential_asks_for_nothing(self) -> None:
        fetch = mock.Mock()
        with mock.patch.object(
            price_updates.refresh, "__kwdefaults__", {"now": None, "fetch": fetch}
        ):
            for method, path in (("POST", "refresh"), ("PUT", "settings"), ("PUT", "own")):
                status, _ = self.call(method, f"/api/prices/{path}", {"auto": True}, browser=False)
                self.assertGreaterEqual(status, 400)
        fetch.assert_not_called()
        self.assertFalse(price_updates.read(self.store_path).auto)


if __name__ == "__main__":
    unittest.main()
