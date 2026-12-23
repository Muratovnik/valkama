"""Prices fetched since this build: when to look for them, what changes, where they are kept.

The price table (`usage_prices`) changes only with a release, so a model that came out
after it has no price until the next one. This module fills that gap from LiteLLM's public
list (`price_list`), when the owner presses for it or, once they switched it on in
Settings, by itself. Without one of the two nothing here goes to the network.

- A model that spent tokens and has no price gets the list's, for all its requests: there
  is no earlier price to keep.
- A price the list gives a known model differently applies from the moment that was
  noticed, and what the model cost before stays with it, so earlier requests keep their
  cost. The list has no dates, so that moment is the best one there is.
- A model or a kind of token the list does not name changes nothing.

What was fetched and the switch stand in one file beside the store, as the state of the
quota poll does, and not in the store itself: a table there is a new schema, which every
session would have to stop for. Losing the file loses no request and no cost already
worked out; the prices are fetched again.
"""

from __future__ import annotations

import json
import math
import sqlite3
import threading
import time
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import asdict, dataclass, replace
from typing import Any

from .. import atomic_files, utc_time
from . import price_list, usage_prices
from .usage_prices import PRICED_KINDS, Listing, Period, Rates
from .usage_store import UNPRICED_RUNS

#: How long the list is taken to stay as it was read.
FRESH_SECONDS = 24 * 3600.0
#: How long after a failure the list is asked for again.
RETRY_SECONDS = 3600.0
#: How far back a model's last use puts it among the models a person is shown.
SHOWN_SECONDS = 30 * 24 * 3600.0


@dataclass(frozen=True)
class State:
    """The owner's switch, the periods fetched and how the last look at the list went."""

    auto: bool = False
    #: Unix times: of the last answer read, and of the failure after it, if there was one.
    checked_at: float | None = None
    failed_at: float | None = None
    failure: str | None = None
    #: The models with no price when the list was last asked for.
    looked_for: tuple[str, ...] = ()
    periods: tuple[Period, ...] = ()


class SettingsError(ValueError):
    """A settings payload this build does not accept, with the reason."""


#: One change of the file at a time within this process.
_LOCK = threading.Lock()


def path_for(store_path: str) -> str:
    """Where a store's fetched prices stand: beside it, under its name."""

    return f"{store_path}.prices.json"


def read(store_path: str) -> State:
    """What the file holds; nothing fetched and the switch off when it holds nothing readable."""

    try:
        with open(path_for(store_path), encoding="utf-8") as handle:
            document = json.load(handle)
        return State(
            **{
                **document,
                "auto": document["auto"] is True,
                "looked_for": tuple(document["looked_for"]),
                "periods": tuple(_period(entry) for entry in document["periods"]),
            }
        )
    except OSError, ValueError, TypeError, KeyError, RecursionError:
        return State()


def _period(entry: Mapping) -> Period:
    since = entry["since"]
    return Period(
        str(entry["model"]),
        _listing(entry["listing"]),
        None if since is None else float(since),
        _listing(entry["before"]) if entry["before"] else None,
    )


def _listing(entry: Mapping) -> Listing:
    long = entry["long"]
    return Listing(
        entry["vendor"],
        Rates(**entry["rates"]),
        Rates(**long) if long else None,
        entry["long_prompt"],
    )


def _write(store_path: str, state: State) -> State:
    document = json.dumps(asdict(state), indent=1, sort_keys=True)
    atomic_files.write(path_for(store_path), document.encode("utf-8"))
    return state


def load(store_path: str) -> State:
    """Price with what was fetched for this store from now on."""

    state = read(store_path)
    usage_prices.use(state.periods)
    return state


def switch(store_path: str, payload: object) -> State:
    """Turn the updates on or off as the payload says, or `SettingsError`."""

    if not isinstance(payload, Mapping) or set(payload) != {"auto"}:
        raise SettingsError("the price settings are one field, auto")
    if not isinstance(payload["auto"], bool):
        raise SettingsError("auto must be true or false")
    with _LOCK:
        return _write(store_path, replace(read(store_path), auto=payload["auto"]))


def unpriced(conn: sqlite3.Connection) -> tuple[str, ...]:
    """The models that spent tokens and have no price, by the id a list would give them."""

    models = {str(model) for _run, model in conn.execute(UNPRICED_RUNS) if model}
    return tuple(
        sorted(
            {
                usage_prices.listed_name(model)
                for model in models - usage_prices.UNLISTED
                if not usage_prices.priced(model)
            }
        )
    )


def due(state: State, wanted: Iterable[str], now: float) -> bool:
    """Whether updates that run by themselves ask for the list now.

    Once a day; at once when a model without a price came into use since the last look;
    an hour after a failure.
    """

    if not state.auto:
        return False
    if state.failed_at is not None:
        return now - state.failed_at >= RETRY_SECONDS
    if state.checked_at is None or now - state.checked_at >= FRESH_SECONDS:
        return True
    return not set(wanted) <= set(state.looked_for)


def refresh(
    conn: sqlite3.Connection,
    store_path: str,
    *,
    now: float | None = None,
    fetch: Callable[[], Mapping[str, object]] = price_list.fetch,
) -> State:
    """Read the list once and keep what it changes. A failure is kept and changes no price.

    The list is waited for before anything here is held, so the switch answers meanwhile.
    """

    document, failure = None, None
    try:
        document = fetch()
        if not any(price_list.quote(document, name) for name in usage_prices.listings()):
            failure = "the list names no model known here"
    except price_list.PriceListError as error:
        failure = str(error)
    with _LOCK:
        state = load(store_path)
        at = time.time() if now is None else now
        wanted = unpriced(conn)
        if document is None or failure is not None:
            failed = replace(state, failed_at=at, failure=failure, looked_for=wanted)
            return _write(store_path, failed)
        periods = (*state.periods, *_changes(document, wanted, state.periods, at))
        usage_prices.use(periods)
        return _write(store_path, State(state.auto, at, None, None, wanted, periods))


def _changes(
    document: Mapping[str, object], wanted: Iterable[str], held: Iterable[Period], at: float
) -> Iterator[Period]:
    for name in wanted:
        quote = price_list.quote(document, name)
        if quote is not None:
            yield Period(name, _merged(None, quote))
    for name in sorted({*usage_prices.listings(), *(period.model for period in held)}):
        quote = price_list.quote(document, name)
        before = usage_prices.listing_at(name, at)
        if quote is None or before is None:
            continue
        after = _merged(before, quote)
        if after != before:
            yield Period(name, after, at, before)


def _merged(held: Listing | None, quote: price_list.Quote) -> Listing:
    """The held prices with the list's in place of each it gives differently."""

    rates = _rates(held.rates if held else None, quote.rates)
    long, long_prompt = (held.long, held.long_prompt) if held else (None, None)
    if quote.long is not None:
        long = _rates(long if long_prompt == quote.long_prompt else None, quote.long)
        long_prompt = quote.long_prompt
    return Listing(quote.vendor, rates, long, long_prompt)


def _rates(held: Rates | None, listed: Mapping[str, float | None]) -> Rates:
    found: dict[str, Any] = {}
    for kind in PRICED_KINDS:
        ours, theirs = getattr(held, kind, None), listed[kind]
        if theirs is None or (ours is not None and math.isclose(ours, theirs, rel_tol=1e-9)):
            found[kind] = ours
        else:
            # Stated per token there, so a price per million comes back with a float's tail.
            found[kind] = round(theirs, 9)
    return Rates(**found)


def view(conn: sqlite3.Connection, store_path: str, *, now: float | None = None) -> dict:
    """What Settings shows: the switch, the last look and the prices of the models in use."""

    state = load(store_path)
    at = time.time() if now is None else now
    used = {
        usage_prices.listed_name(str(model))
        for (model,) in conn.execute(
            "SELECT DISTINCT model FROM usage_segments WHERE started_at >= ? AND model IS NOT NULL",
            (utc_time.prefix(at - SHOWN_SECONDS),),
        )
    }
    failure = None
    if state.failed_at is not None:
        failure = {"at": _moment(state.failed_at), "reason": state.failure}
    return {
        "auto": state.auto,
        "checked_at": _moment(state.checked_at),
        "failure": failure,
        "models": [_shown(name, state.periods, at) for name in sorted(used)],
    }


def _moment(at: float | None) -> str | None:
    return None if at is None else utc_time.prefix(at) + "Z"


def _shown(name: str, periods: tuple[Period, ...], at: float) -> dict:
    listing = usage_prices.listing_at(name, at)
    source, fetched = None, None
    if listing is not None:
        source = "release"
        if listing != usage_prices.listings().get(name):
            fetched = next(
                (p for p in reversed(periods) if p.model == name and p.listing == listing), None
            )
    if fetched is not None:
        source = "litellm"
    return {
        "model": name,
        "prices": _prices(listing),
        "source": source,
        "since": _moment(fetched.since) if fetched else None,
        "before": _prices(fetched.before) if fetched else None,
        "published": name not in usage_prices.UNLISTED,
    }


def _prices(listing: Listing | None) -> dict | None:
    if listing is None:
        return None
    rates = listing.rates
    return {"input": rates.input, "cached_read": rates.cached_read, "output": rates.output}
