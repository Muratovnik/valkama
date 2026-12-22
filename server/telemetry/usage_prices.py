"""What one request would cost at public API prices. An estimate, not a bill.

A subscription pays differently, so nothing computed here says what anyone paid. The
price depends on the size of each request, so it is worked out per request when a
transcript is read, and the row keeps `PRICE_BOOK` to say which table it came from.
A model neither page names has no price: the answer is None and never a guess.

Anthropic, read 2026-11-05 at https://platform.claude.com/docs/en/about-claude/pricing
and https://platform.claude.com/docs/en/agents-and-tools/tool-use/advisor-tool, and the
pricing page read again 2026-11-10 for Claude Fable 5.2 and Claude Mythos 5.2, which it
lists at the same prices, and 2026-12-23 for Claude Opus 5.6 and Claude Sonnet 5.6, listed
at the prices of Opus 5.5 and Sonnet 5.5:

- Claude Haiku 5.5 is priced by prompt length, over 100,000 tokens the whole request
  pays the higher prices, and the length counts cache reads and writes too.
- `inference_geo: "us"` multiplies every token price by 1.1.
- Fast mode (`speed: "fast"`) doubles Fable 5.2, Mythos 5.2, Opus 5.6, Opus 5.5, Opus 5
  and Opus 4.8, and the cache multipliers apply on top of it, which doubles those too.
- `server_tool_use.web_search_requests` costs $10 per 1,000 searches, on top of tokens.
- An advisor call is a sub-inference at the advisor model's own prices. The top-level
  usage leaves it out, and `usage.iterations` is where it is reported.

OpenAI, standard tier, read 2026-11-05 at https://developers.openai.com/api/docs/pricing
and the model pages under https://developers.openai.com/api/docs/models:

- A prompt over 272,000 input tokens pays the long prices for the full request. They
  are 2x input and cache and 1.5x output, listed here as the page lists them.
- Fast mode, formerly priority processing, is 2x the applicable rates.
- GPT-6.2 Astra and Sol, checked 2026-12-10 on their model pages, have a 3x
  Ultrafast promotion until March 1, 2027 at midnight Pacific time (08:00 UTC),
  then 6x. A missing timestamp uses the listed non-promotional rate.
- GPT-6.3 Astra, read 2026-12-23, has the prices of GPT-6.2 Astra and no Ultrafast mode.
- GPT-5.6 Sol's model page was checked again on 2026-12-09. Its promotional
  rates are kept for requests from 2026-08-21 through 2026-11-30 by UTC date.
- A cache write is priced for the 30-minute retention the page shows first.
- Codex names Luna Reserve `gpt-reserve`. It is GPT-5.6 Luna and pays its prices, as
  https://help.openai.com/en/articles/20001499 said on 2026-12-23.

Reasoning tokens are part of the output count at both, so they cost nothing apart.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, fields
from datetime import UTC, datetime

PRICE_BOOK = "2026-12-23"

#: Tokens per unit a price is stated in.
_MILLION = 1_000_000
_HAIKU_LONG_PROMPT = 100_000
_OPENAI_LONG_PROMPT = 272_000
SEARCH_USD = 0.01
_US_ONLY = 1.1
_FAST = 2.0


@dataclass(frozen=True)
class Rates:
    """USD per million tokens. None where the page lists no price for that kind."""

    input: float
    cached_read: float
    cache_write_5m: float | None
    cache_write_1h: float | None
    output: float


#: The token kinds a price applies to, named as `Rates` names them. `reasoning` is part
#: of `output` and has no price of its own.
PRICED_KINDS = tuple(field.name for field in fields(Rates))
PROMPT_KINDS = tuple(kind for kind in PRICED_KINDS if kind != "output")
TOKEN_COLUMNS = {kind: f"{kind}_tokens" for kind in (*PRICED_KINDS, "reasoning")}


@dataclass(frozen=True)
class Listing:
    """One model as this table prices it, for comparing the table with another list.

    `long` is what a request pays for all of it once its prompt is over `long_prompt`
    tokens; a model without one pays `rates` at any length.
    """

    vendor: str
    rates: Rates
    long: Rates | None = None
    long_prompt: int | None = None


_FABLE_52 = Rates(8, 0.20, 10, 16, 40)
_FABLE = Rates(10, 0.25, 12.5, 20, 50)
_FABLE_5 = Rates(10, 1, 12.5, 20, 50)
_OPUS_FORMER = Rates(5, 0.5, 6.25, 10, 25)
_OPUS_OLD = Rates(15, 1.5, 18.75, 30, 75)
_SONNET_FORMER = Rates(3, 0.3, 3.75, 6, 15)
_OPUS = Rates(4, 0.20, 5, 8, 20)
_SONNET = Rates(2, 0.10, 2.50, 4, 10)
_HAIKU_55 = Rates(0.10, 0.01, 0.125, 0.20, 0.50)
_HAIKU_55_LONG = Rates(0.50, 0.05, 0.625, 1, 2.50)

_ANTHROPIC: dict[str, Rates] = {
    "claude-fable-5-2": _FABLE_52,
    "claude-mythos-5-2": _FABLE_52,
    "claude-fable-5-1": _FABLE,
    "claude-mythos-5-1": _FABLE,
    "claude-fable-5": _FABLE_5,
    "claude-mythos-5": _FABLE_5,
    "claude-opus-5-6": _OPUS,
    "claude-opus-5-5": _OPUS,
    "claude-opus-5": _OPUS_FORMER,
    "claude-opus-4-8": _OPUS_FORMER,
    "claude-opus-4-7": _OPUS_FORMER,
    "claude-opus-4-6": _OPUS_FORMER,
    "claude-opus-4-5": _OPUS_FORMER,
    "claude-opus-4-1": _OPUS_OLD,
    "claude-opus-4": _OPUS_OLD,
    "claude-sonnet-5-6": _SONNET,
    "claude-sonnet-5-5": _SONNET,
    "claude-sonnet-5": Rates(2, 0.20, 2.50, 4, 10),
    "claude-sonnet-4-6": _SONNET_FORMER,
    "claude-sonnet-4-5": _SONNET_FORMER,
    "claude-sonnet-4": _SONNET_FORMER,
    "claude-haiku-5-5": _HAIKU_55,
    "claude-haiku-4-5": Rates(1, 0.10, 1.25, 2, 5),
    "claude-haiku-3-5": Rates(0.80, 0.08, 1, 1.60, 4),
}
#: The prices a request pays for all of it once its prompt is over the length named.
_ANTHROPIC_LONG: dict[str, tuple[Rates, int]] = {
    "claude-haiku-5-5": (_HAIKU_55_LONG, _HAIKU_LONG_PROMPT),
}
_ANTHROPIC_FAST = frozenset(
    {
        "claude-fable-5-2",
        "claude-mythos-5-2",
        "claude-opus-5-6",
        "claude-opus-5-5",
        "claude-opus-5",
        "claude-opus-4-8",
    }
)

#: `(short, long)` by model; a model the long table has no prices for has only one.
_OPENAI: dict[str, tuple[Rates, Rates | None]] = {
    "gpt-6.3-astra": (Rates(8, 0.40, 10, 20, 40), Rates(16, 0.80, 20, 40, 60)),
    "gpt-6.2-astra": (Rates(8, 0.40, 10, 20, 40), Rates(16, 0.80, 20, 40, 60)),
    "gpt-6.2-sol": (Rates(2, 0.10, 2.5, 5, 10), Rates(4, 0.20, 5, 10, 15)),
    "gpt-6-astra": (Rates(10, 1, 12.5, 25, 50), Rates(20, 2, 25, 50, 75)),
    "gpt-6.1-sol": (Rates(2, 0.10, 2.5, 5, 10), Rates(4, 0.20, 5, 10, 15)),
    "gpt-6.1-terra": (Rates(1, 0.05, 1.25, 2.5, 5), Rates(2, 0.10, 2.5, 5, 7.5)),
    "gpt-6-luna": (Rates(0.10, 0.01, 0.125, 0.25, 0.50), Rates(0.20, 0.02, 0.25, 0.5, 0.75)),
    "gpt-6-sol": (Rates(2, 0.20, 2.5, 5, 10), Rates(4, 0.40, 5, 10, 15)),
    "gpt-5.6-sol": (Rates(5, 0.50, 6.25, 12.5, 30), Rates(10, 1, 12.5, 25, 45)),
    "gpt-5.6-terra": (Rates(2, 0.20, 2.5, 5, 12), Rates(4, 0.40, 5, 10, 18)),
    "gpt-5.6-luna": (Rates(0.20, 0.02, 0.25, 0.5, 1.20), Rates(0.40, 0.04, 0.5, 1, 1.80)),
    "gpt-5.5": (Rates(5, 0.50, None, None, 30), Rates(10, 1, None, None, 45)),
    "gpt-5.4": (Rates(2.5, 0.25, None, None, 15), Rates(5, 0.50, None, None, 22.5)),
    "gpt-5.3-codex": (Rates(1.75, 0.175, None, None, 14), None),
}
#: The listed model behind a name only the client gives it.
_OPENAI_NAMES = {"gpt-reserve": "gpt-5.6-luna"}
#: Models a client names that their vendor gives no public price, so there is none to add:
#: Codex's own reviewer of approval requests, which only its subscription service runs.
UNLISTED = frozenset({"codex-auto-review"})

_ULTRAFAST_CUTOVER = datetime(2027, 3, 1, 8, tzinfo=UTC).timestamp()
_SOL_PROMOTION_START = datetime(2026, 8, 21, tzinfo=UTC).timestamp()
_SOL_PROMOTION_END = datetime(2026, 12, 1, tzinfo=UTC).timestamp()
_SOL_PROMOTION_RATES = (Rates(4, 0.40, 5, 10, 20), Rates(8, 0.80, 10, 20, 30))

_DATED = re.compile(r"-\d{8}$")


def _anthropic_name(model: str) -> str:
    """A model id without the date or the context suffix a client may give it."""

    return _DATED.sub("", model.partition("[")[0])


def prompt_tokens(tokens: Mapping[str, int]) -> int:
    """How long a request's prompt was: what it sent, read from the cache or not."""

    return sum(tokens.get(kind, 0) for kind in PROMPT_KINDS)


def listings() -> dict[str, Listing]:
    """Every model this table prices, by the id it is listed under."""

    found = {}
    for name, rates in _ANTHROPIC.items():
        long = _ANTHROPIC_LONG.get(name)
        found[name] = Listing(
            "anthropic", rates, long[0] if long else None, long[1] if long else None
        )
    for name, (short, long_prompt) in _OPENAI.items():
        found[name] = Listing(
            "openai", short, long_prompt, _OPENAI_LONG_PROMPT if long_prompt else None
        )
    return found


def priced(model: str) -> bool:
    """Whether this table has a price for a model, under any id a client gives it."""

    return _rates(model, 0) is not None


def _rates(model: str, prompt: int, at: float | None = None) -> tuple[Rates, bool] | None:
    name = _anthropic_name(model)
    rates = _ANTHROPIC.get(name)
    if rates is not None:
        long = _ANTHROPIC_LONG.get(name)
        if long is not None and prompt > long[1]:
            return long[0], True
        return rates, True
    tiers = _OPENAI.get(_OPENAI_NAMES.get(model, model))
    if tiers is None:
        return None
    if (
        model == "gpt-5.6-sol"
        and at is not None
        and _SOL_PROMOTION_START <= at < _SOL_PROMOTION_END
    ):
        tiers = _SOL_PROMOTION_RATES
    short, long_prompt = tiers
    return (
        long_prompt if long_prompt is not None and prompt > _OPENAI_LONG_PROMPT else short
    ), False


def _speed_factor(model: str, anthropic: bool, speed: str | None, at: float | None) -> float | None:
    """What a request's speed does to its price, or None when no page says."""

    if anthropic:
        if speed in (None, "standard"):
            return 1.0
        return _FAST if speed == "fast" and _anthropic_name(model) in _ANTHROPIC_FAST else None
    if speed in (None, "default", "auto", "standard"):
        return 1.0
    if speed == "ultrafast" and model in ("gpt-6.2-astra", "gpt-6.2-sol"):
        return 3.0 if at is not None and at < _ULTRAFAST_CUTOVER else 6.0
    if speed == "batch" and model in ("gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol"):
        return 0.5
    return _FAST if speed in ("priority", "fast") else None


def kind_prices(
    model: str, tokens: Mapping[str, int], *, at: float | None = None
) -> dict[str, float] | None:
    """What a token of each kind costs in a request of `tokens`, in USD per million.

    The prices of the tier the request's prompt length selects, before what its speed,
    region and searches add: those multiply every kind alike or stand apart from the
    tokens, so the prices say how a request's cost divides between its kinds. None when no
    price is known; a kind the page lists no price for is left out. The mapping is shared
    by every request of the same prices: read it, never change it.
    """

    found = _rates(model, prompt_tokens(tokens), at)
    if found is None:
        return None
    rates = found[0]
    prices = _KIND_PRICES.get(rates)
    if prices is None:
        prices = _KIND_PRICES[rates] = {
            kind: price for kind in PRICED_KINDS if (price := getattr(rates, kind)) is not None
        }
    return prices


#: `kind_prices` by the table's rates, made once each: a reading asks for every request.
_KIND_PRICES: dict[Rates, dict[str, float]] = {}


def request_cost(
    model: str,
    tokens: Mapping[str, int],
    *,
    at: float | None = None,
    geo: str | None = None,
    speed: str | None = None,
    searches: int = 0,
) -> float | None:
    """The estimated API cost in USD of one request, or None when no price is known.

    `tokens` holds non-overlapping kinds: `input`, `cached_read`, `cache_write_5m`,
    `cache_write_1h`, `output`. `reasoning` may be there and costs nothing apart.
    `at` is the record's Unix timestamp. Without it, use the latest listed rates.
    """

    found = _rates(model, prompt_tokens(tokens), at)
    if found is None:
        return None
    rates, anthropic = found
    factor = _speed_factor(model, anthropic, speed, at)
    if factor is None:
        return None
    if anthropic and geo == "us":
        factor *= _US_ONLY
    total = 0.0
    for kind, price in (
        ("input", rates.input),
        ("cached_read", rates.cached_read),
        ("cache_write_5m", rates.cache_write_5m),
        ("cache_write_1h", rates.cache_write_1h),
        ("output", rates.output),
    ):
        count = tokens.get(kind, 0)
        if count:
            if price is None:
                return None
            total += count * price
    return total * factor / _MILLION + searches * SEARCH_USD
