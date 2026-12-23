"""LiteLLM's public price list: fetched, and one model's prices read out of it.

The list is one JSON file the LiteLLM project keeps on GitHub, in USD per token. Two
readers share this module, so both read a field the same way: the release check, which
compares the price table with the list (`windows/release.py`), and the service, which
fills in a model the table does not carry (`price_updates`). It imports nothing of the
server, because the release check loads it from its file.

The request carries nothing about this installation: one GET of a fixed address, with no
query, and no redirect is followed.
"""

from __future__ import annotations

import http.client
import json
import math
import re
import ssl
from collections.abc import Callable, Mapping
from dataclasses import dataclass

HOST = "raw.githubusercontent.com"
PATH = "/BerriAI/litellm/main/model_prices_and_context_window.json"
URL = f"https://{HOST}{PATH}"
TIMEOUT_SECONDS = 30.0
#: Several times what the list takes, and small enough to hold in memory.
_MOST_BYTES = 64 * 1024 * 1024
_MILLION = 1_000_000

#: The list's field for each kind a price applies to. It names a vendor's longer cache
#: retention by its length, which `_LONGER_CACHE` supplies.
_FIELDS = {
    "input": "input_cost_per_token",
    "cached_read": "cache_read_input_token_cost",
    "cache_write_5m": "cache_creation_input_token_cost",
    "cache_write_1h": "cache_creation_input_token_cost_above_{longer}",
    "output": "output_cost_per_token",
}
KINDS = tuple(_FIELDS)
_LONGER_CACHE = {"anthropic": "1hr", "openai": "12hr"}
VENDORS = tuple(_LONGER_CACHE)
#: The prices of prompts over some length.
_LONG = re.compile(r"input_cost_per_token_above_(\d+)k_tokens")
_DATED = re.compile(r"-\d{8}$")


class PriceListError(RuntimeError):
    """The list could not be read; the message says why."""


@dataclass(frozen=True)
class Quote:
    """One model's prices as the list gives them, in USD per million tokens.

    A kind the list has no price for is None. `long` is what a request pays for all of it
    once its prompt is over `long_prompt` tokens, or None.
    """

    vendor: str
    rates: Mapping[str, float | None]
    long: Mapping[str, float | None] | None = None
    long_prompt: int | None = None


def _connect() -> http.client.HTTPConnection:
    # The default context verifies the certificate and the host name.
    # nosemgrep: python.lang.security.audit.httpsconnection-detected.httpsconnection-detected
    return http.client.HTTPSConnection(
        HOST, 443, timeout=TIMEOUT_SECONDS, context=ssl.create_default_context()
    )


def fetch(connect: Callable[[], http.client.HTTPConnection] = _connect) -> dict[str, object]:
    """The whole list, or `PriceListError`. `connect` is for a test that serves it itself."""

    connection = connect()
    try:
        connection.request(
            "GET", PATH, headers={"Accept": "application/json", "User-Agent": "valkama"}
        )
        response = connection.getresponse()
        body = response.read(_MOST_BYTES + 1)
    except (OSError, http.client.HTTPException) as failure:
        raise PriceListError(f"no answer: {failure}") from failure
    finally:
        connection.close()
    if response.status != http.client.OK:
        raise PriceListError(f"HTTP {response.status}")
    if len(body) > _MOST_BYTES:
        raise PriceListError("the answer is larger than a price list")
    try:
        document = json.loads(body)
    except (ValueError, RecursionError) as failure:
        raise PriceListError(f"the answer is not JSON: {failure}") from failure
    if not isinstance(document, dict):
        raise PriceListError("the answer is not a price list")
    return document


def field(vendor: str, kind: str, long_prompt: int | None = None) -> str:
    """The list's name for a vendor's price of one kind, over `long_prompt` tokens when given."""

    name = _FIELDS[kind].format(longer=_LONGER_CACHE[vendor])
    return name if long_prompt is None else f"{name}_above_{long_prompt // 1000}k_tokens"


def price(entry: Mapping[str, object], name: str) -> float | None:
    """What the entry lists under a field, in USD per million tokens, or None."""

    value = entry.get(name)
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return value * _MILLION if math.isfinite(value) and value >= 0 else None


def long_prompts(entry: Mapping[str, object]) -> list[int]:
    """The prompt lengths over which the entry lists prices of their own."""

    return sorted(int(match[1]) * 1000 for name in entry if (match := _LONG.fullmatch(name)))


def entries(
    document: Mapping[str, object], model: str, vendor: str
) -> list[tuple[str, Mapping[str, object]]]:
    """A vendor's entries for a model by their ids: a dated id of a Claude model is that model."""

    return sorted(
        (key, entry)
        for key, entry in document.items()
        if (key == model or (vendor == "anthropic" and _DATED.sub("", key) == model))
        and isinstance(entry, dict)
        and entry.get("litellm_provider") == vendor
    )


def quote(document: Mapping[str, object], model: str) -> Quote | None:
    """The prices the list gives a model, or None where they cannot price a request.

    The entry under the model's own id comes before a dated one. Input, cache reads and
    output must have a price, and the first and the last not a zero, which the list also
    writes for a price nobody entered. Prices for more than one long prompt length are
    more than a request is priced by here.
    """

    for vendor in VENDORS:
        found = entries(document, model, vendor)
        if not found:
            continue
        entry = dict(found).get(model) or found[-1][1]
        lengths = long_prompts(entry)
        if len(lengths) > 1:
            return None
        rates = {kind: price(entry, field(vendor, kind)) for kind in KINDS}
        if not rates["input"] or not rates["output"] or rates["cached_read"] is None:
            return None
        if not lengths:
            return Quote(vendor, rates)
        long = {kind: price(entry, field(vendor, kind, lengths[0])) for kind in KINDS}
        if not long["input"] or not long["output"] or long["cached_read"] is None:
            return None
        return Quote(vendor, rates, long, lengths[0])
    return None
