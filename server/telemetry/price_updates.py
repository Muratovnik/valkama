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
- A price a person set (`own_prices`) stands over both, and the list is still followed under
  it: that is what applies outside its time and once it is taken away.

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
from . import own_prices, price_list, usage_prices
from .usage_prices import PRICED_KINDS, Listing, Own, Period, Rates
from .usage_store import READING, UNPRICED_RUNS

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
    """Price with what was fetched for this store, and the prices set by hand, from now on."""

    state = read(store_path)
    usage_prices.use(state.periods, own_prices.read(store_path).prices)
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
    """The models that spent tokens and no source prices, by the id a list would give them.

    One priced by hand alone is among them while a request of its is left without a cost.
    """

    models = {str(model) for _run, model in conn.execute(UNPRICED_RUNS) if model}
    return tuple(
        sorted(
            {
                usage_prices.listed_name(model)
                for model in models - usage_prices.UNLISTED
                if usage_prices.listed_at(model) is None
            }
        )
    )


def wanted(conn: sqlite3.Connection, store_path: str) -> tuple[str, ...]:
    """The models to look for: those without a cost, and those priced by hand alone, whose
    price in the list a person can then weigh against their own."""

    own = {one.model for one in own_prices.read(store_path).prices}
    alone = {model for model in own if usage_prices.listed_at(model) is None}
    return tuple(sorted({*unpriced(conn), *(alone - usage_prices.UNLISTED)}))


def due(state: State, sought: Iterable[str], now: float) -> bool:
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
    return not set(sought) <= set(state.looked_for)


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
        sought = wanted(conn, store_path)
        if document is None or failure is not None:
            failed = replace(state, failed_at=at, failure=failure, looked_for=sought)
            return _write(store_path, failed)
        periods = (*state.periods, *_changes(document, sought, state.periods, at))
        usage_prices.use(periods, own_prices.read(store_path).prices)
        return _write(store_path, State(state.auto, at, None, None, sought, periods))


def _changes(
    document: Mapping[str, object], sought: Iterable[str], held: Iterable[Period], at: float
) -> Iterator[Period]:
    for name in sought:
        quote = price_list.quote(document, name)
        if quote is not None:
            yield Period(name, _merged(None, quote))
    for name in sorted({*usage_prices.listings(), *(period.model for period in held)}):
        quote = price_list.quote(document, name)
        before = usage_prices.listed_at(name, at)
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
    """What Settings shows: the switch, the last look, the prices of the models in use and
    the prices a person set."""

    state, own = load(store_path), own_prices.read(store_path)
    at = time.time() if now is None else now
    recent = (utc_time.prefix(at - SHOWN_SECONDS),)
    used = {usage_prices.listed_name(str(model)) for (model,) in conn.execute(_USED, recent)}
    ever = {
        usage_prices.listed_name(str(model))
        for (model,) in conn.execute(
            "SELECT DISTINCT model FROM usage_segments WHERE model IS NOT NULL AND model != ''"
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
        "unnamed": conn.execute(_UNNAMED, recent).fetchone() is not None,
        "own": [_own(conn, one, own, state.periods, at) for one in own.prices],
        "own_readable": own.readable,
        "known": sorted({*ever, *usage_prices.listings()}),
    }


_USED = (
    "SELECT DISTINCT model FROM usage_segments"
    " WHERE started_at >= ? AND model IS NOT NULL AND model != ''"
)
#: Tokens the client named no model for: nothing says whose price they would take.
_UNNAMED = (
    "SELECT 1 FROM usage_segments WHERE started_at >= ? AND COALESCE(model, '') = ''"
    " AND COALESCE(input_tokens, 0) + COALESCE(cached_read_tokens, 0)"
    " + COALESCE(output_tokens, 0) > 0 LIMIT 1"
)


def _moment(at: float | None) -> str | None:
    return None if at is None else utc_time.prefix(at) + "Z"


def _listed(
    name: str, periods: tuple[Period, ...], at: float
) -> tuple[Listing | None, str | None, Period | None]:
    """A model's price without the person's own, whose it is, and the update that gave it."""

    listing = usage_prices.listed_at(name, at)
    if listing is None:
        return None, None, None
    if listing != usage_prices.listings().get(name):
        for period in reversed(periods):
            if period.model == name and period.listing == listing:
                return listing, "litellm", period
    return listing, "release", None


def _shown(name: str, periods: tuple[Period, ...], at: float) -> dict:
    own = usage_prices.own_at(name, at)
    listing, source, fetched = (
        (own.listing, "own", None) if own is not None else _listed(name, periods, at)
    )
    return {
        "model": name,
        **_prices(listing),
        "source": source,
        "since": _moment(fetched.since) if fetched else None,
        "before": _prices(fetched.before)["prices"] if fetched else None,
        "published": name not in usage_prices.UNLISTED,
    }


def _own(
    conn: sqlite3.Connection,
    one: Own,
    state: own_prices.State,
    periods: tuple[Period, ...],
    at: float,
) -> dict:
    """A price a person set, whether it is in force, and what would apply in its place."""

    standing = "in_force" if usage_prices.own_at(one.model, at) == one else "replaced"
    if at < one.since:
        standing = "planned"
    elif one.until is not None and one.until <= at:
        standing = "ended"
    listing, source, _fetched = _listed(one.model, periods, at)
    waits = any(span.model == one.model for span in state.pending) or any(
        True for _run in runs_priced_by(conn, one.model, one.since, one.until, waiting=True)
    )
    return {
        "model": one.model,
        **_prices(one.listing),
        "since": _moment(one.since),
        "until": _moment(one.until),
        "state": standing,
        "instead": {"source": source, "prices": _prices(listing)["prices"]} if listing else None,
        "recounting": waits,
        "kept": dict(state.kept).get(own_prices.key(one.model, one.since), 0),
    }


def runs_priced_by(
    conn: sqlite3.Connection,
    model: str,
    since: float,
    until: float | None,
    *,
    waiting: bool = False,
) -> Iterator[int]:
    """The runs with tokens a model spent in a time, or those of them still to be read again."""

    names = [
        str(name)
        for (name,) in conn.execute(
            "SELECT DISTINCT model FROM usage_segments WHERE model IS NOT NULL"
        )
        if usage_prices.listed_name(str(name)) == model
    ]
    query = (
        "SELECT DISTINCT part.run_id FROM usage_segments AS part"
        " JOIN usage_runs AS run ON run.id = part.run_id"
        " WHERE part.model = ? AND part.ended_at >= ? AND part.started_at < ?"
        " AND part.output_tokens IS NOT NULL"
    )
    if waiting:
        query += (
            f" AND run.reading < {READING}"
            f" AND (run.refused_reading IS NULL OR run.refused_reading < {READING})"
        )
    end = "9999" if until is None else utc_time.prefix(until)
    for name in names:
        for (run_id,) in conn.execute(query, (name, utc_time.prefix(since), end)):
            yield int(run_id)


def _prices(listing: Listing | None) -> dict:
    """The prices of a prompt of the ordinary length, and of a long one where it pays others."""

    if listing is None:
        return {"prices": None, "long": None}
    long = listing.long
    return {
        "prices": asdict(listing.rates),
        "long": {"above": listing.long_prompt, "prices": asdict(long)} if long else None,
    }
