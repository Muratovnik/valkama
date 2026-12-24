"""What one request would cost at public API prices. An estimate, not a bill.

A subscription pays differently, so nothing computed here says what anyone paid. The
price depends on the size of each request, so it is worked out per request when a
transcript is read, and the row keeps `book()` to say which prices it came from.
A model neither page names has no price: the answer is None and never a guess.

The table is what this build knows. Prices the owner had fetched since (`price_updates`)
stand beside it as periods (`use`): they price a model the table does not carry, and a
model whose price changed from the moment that was noticed, so a request pays what was in
force when it was made. A newer table is authoritative from its own date on.

A price a person set (`own_prices`) stands over both for the requests of its time, and what
the others say then is still there to be named beside it (`listed_at`).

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

import hashlib
import math
import re
import time
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, fields
from datetime import UTC, datetime

#: The day this table was last checked against the vendors' pages.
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


@dataclass(frozen=True)
class Period:
    """Prices of one model fetched since this build, and the time they apply to.

    `since` is the Unix time a change of a known price was noticed at, and `before` what the
    model cost until then. Without `since` the model had no price, so there is no earlier
    one to keep and these apply to every request.
    """

    model: str
    listing: Listing
    since: float | None = None
    before: Listing | None = None


@dataclass(frozen=True)
class Own:
    """A price a person set for a model, for requests from `since` up to `until`.

    With no `until` it goes on, and a later one of the model's stands over it while it lasts.
    """

    model: str
    listing: Listing
    since: float
    until: float | None = None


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


def listed_name(model: str) -> str:
    """The id a model is listed under, from any id a client gives it.

    A Claude id may carry a date or a context suffix; Codex names a model of its own.
    """

    name = _DATED.sub("", model.partition("[")[0])
    return name if name.startswith("claude-") else _OPENAI_NAMES.get(model, model)


def prompt_tokens(tokens: Mapping[str, int]) -> int:
    """How long a request's prompt was: what it sent, read from the cache or not."""

    return sum(tokens.get(kind, 0) for kind in PROMPT_KINDS)


def listings() -> dict[str, Listing]:
    """Every model this table prices, by the id it is listed under."""

    return {
        name: listing
        for name in (*_ANTHROPIC, *_OPENAI)
        if (listing := _table_listing(name)) is not None
    }


def _table_listing(name: str) -> Listing | None:
    rates = _ANTHROPIC.get(name)
    if rates is not None:
        long, long_prompt = _ANTHROPIC_LONG.get(name, (None, None))
        return Listing("anthropic", rates, long, long_prompt)
    tiers = _OPENAI.get(name)
    if tiers is None:
        return None
    return Listing("openai", *tiers, _OPENAI_LONG_PROMPT if tiers[1] else None)


#: What a model's requests pay from each moment on, the latest first, for the models with
#: fetched periods. Replaced whole and never changed in place: every thread reads it.
_STEPS: dict[str, tuple[tuple[float, Listing], ...]] = {}
#: The prices a person set, by model, the latest start first. Replaced whole as `_STEPS` is.
_OWN: dict[str, tuple[Own, ...]] = {}
_BOOK = PRICE_BOOK


def use(periods: Iterable[Period], own: Iterable[Own] = ()) -> None:
    """Price with these fetched periods beside the table and the person's own prices over both,
    in place of any before them."""

    global _STEPS, _OWN, _BOOK
    by_model: dict[str, list[Period]] = {}
    held = tuple(periods)
    for period in held:
        by_model.setdefault(period.model, []).append(period)
    _STEPS = {name: steps for name, found in by_model.items() if (steps := _steps(name, found))}
    mine: dict[str, tuple[Own, ...]] = {}
    for one in sorted(own, key=lambda one: one.since, reverse=True):
        mine[one.model] = (*mine.get(one.model, ()), one)
    _OWN = mine
    beside = repr((held, tuple(sorted(mine.items())))) if mine else repr(held)
    digest = hashlib.sha256(beside.encode()).hexdigest()[:12]
    _BOOK = f"{PRICE_BOOK}+{digest}" if held or mine else PRICE_BOOK


def _steps(name: str, periods: list[Period]) -> tuple[tuple[float, Listing], ...]:
    table = _table_listing(name)
    changes = sorted(
        ((period.since, period) for period in periods if period.since is not None),
        key=lambda change: change[0],
    )
    always = next((period.listing for period in periods if period.since is None), None)
    if not changes:
        return () if table is not None or always is None else ((-math.inf, always),)
    steps = [(since, period.listing) for since, period in changes]
    first = changes[0][1].before or table or always
    if first is not None:
        steps.append((-math.inf, first))
    checked = datetime.fromisoformat(PRICE_BOOK).replace(tzinfo=UTC).timestamp()
    if table is not None and checked > changes[0][0]:
        steps.append((checked, table))
    return tuple(sorted(steps, key=lambda step: step[0], reverse=True))


def book() -> str:
    """Which prices a cost is worked out from now: the table's date and the periods beside it."""

    return _BOOK


def own_at(model: str, at: float | None = None) -> Own | None:
    """The price a person set that is in force for a model at a Unix time, or now."""

    found = _OWN.get(listed_name(model))
    if found is None:
        return None
    when = time.time() if at is None else at
    return next(
        (one for one in found if one.since <= when and (one.until is None or when < one.until)),
        None,
    )


def listing_at(model: str, at: float | None = None) -> Listing | None:
    """What a model's requests pay at a Unix time, or by the latest prices without one."""

    own = own_at(model, at) if _OWN else None
    return own.listing if own is not None else listed_at(model, at)


def listed_at(model: str, at: float | None = None) -> Listing | None:
    """The same as the table and the fetched prices have it, whatever a person set."""

    name = listed_name(model)
    if name == "gpt-5.6-sol" and at is not None and _SOL_PROMOTION_START <= at < _SOL_PROMOTION_END:
        return Listing("openai", *_SOL_PROMOTION_RATES, _OPENAI_LONG_PROMPT)
    steps = _STEPS.get(name)
    if steps is None:
        return _table_listing(name)
    when = math.inf if at is None else at
    return next((listing for start, listing in steps if when >= start), None)


def priced(model: str, at: float | None = None) -> bool:
    """Whether a model has a price at a Unix time or now, under any id a client gives it."""

    return listing_at(model, at) is not None


def _rates(model: str, prompt: int, at: float | None = None) -> tuple[Rates, bool] | None:
    listing = listing_at(model, at)
    if listing is None:
        return None
    anthropic = listing.vendor == "anthropic"
    if listing.long is not None and prompt > (listing.long_prompt or 0):
        return listing.long, anthropic
    return listing.rates, anthropic


def _speed_factor(model: str, anthropic: bool, speed: str | None, at: float | None) -> float | None:
    """What a request's speed does to its price, or None when no page says."""

    if anthropic:
        if speed in (None, "standard"):
            return 1.0
        return _FAST if speed == "fast" and listed_name(model) in _ANTHROPIC_FAST else None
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
