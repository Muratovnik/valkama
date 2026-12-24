"""The prices a person set for models themselves: what is accepted, and where they are kept.

An own price stands over the fetched prices and the release's table for the requests made
from its start to its end, or on with no end (`usage_prices.Own`). A change of one reaches
the requests already recorded in that time and no others: it is kept here as `pending`
until the background reader has marked the runs holding them to be read again
(`usage_reread`), so a server stopped in between forgets nothing.

They stand in a file of their own beside the store. A table would be a new schema, which
every session has to stop for. The file of the fetched prices (`price_updates`) can be lost
without harm and is begun anew when it cannot be read; what a person typed cannot be
fetched again, so a file that cannot be read here is left as it is and refuses every
change until somebody has looked at it.
"""

from __future__ import annotations

import json
import math
import re
import threading
from collections.abc import Iterable, Mapping
from dataclasses import asdict, dataclass, replace
from typing import Any

from .. import atomic_files, utc
from .usage_prices import PRICED_KINDS, Listing, Own, Rates, listed_name

#: The kinds that must have a price: without one for a cache write a request holding such
#: tokens has no known cost, which is never taken for zero.
NEEDED = ("input", "cached_read", "output")
#: USD per million tokens; a price over it is a slip of the hand.
MOST_USD = 100_000.0
MOST_PROMPT = 100_000_000
MOST_PRICES = 500
_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@+\[\]-]{0,127}")


class RefusedError(ValueError):
    """An own price that is not kept: `field` it is about and `problem`, a closed word.

    `about` is the start of the price it overlaps, where that is the problem.
    """

    def __init__(self, field: str, problem: str, about: float | None = None) -> None:
        super().__init__(f"{field}: {problem}")
        self.field, self.problem, self.about = field, problem, about


@dataclass(frozen=True)
class Span:
    """A time in which the requests of a model cost something else than they are recorded at."""

    model: str
    since: float
    until: float | None


@dataclass(frozen=True)
class State:
    prices: tuple[Own, ...] = ()
    pending: tuple[Span, ...] = ()
    #: By price (`key`), the runs that keep their former cost: their transcripts are gone.
    kept: tuple[tuple[str, int], ...] = ()
    readable: bool = True


#: One change of the file at a time within this process.
_LOCK = threading.Lock()


def path_for(store_path: str) -> str:
    return f"{store_path}.own-prices.json"


def key(model: str, since: float) -> str:
    """What names an own price: no two of one model start at one moment."""

    return f"{model}@{since:.0f}"


def read(store_path: str) -> State:
    try:
        with open(path_for(store_path), encoding="utf-8") as handle:
            document = json.load(handle)
        return State(
            tuple(_own(entry) for entry in document["prices"]),
            tuple(Span(**entry) for entry in document["pending"]),
            tuple((str(name), int(count)) for name, count in document["kept"]),
        )
    except FileNotFoundError:
        return State()
    except OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError:
        return State(readable=False)


def _own(entry: Mapping) -> Own:
    listing = entry["listing"]
    long = listing["long"]
    until = entry["until"]
    return Own(
        str(entry["model"]),
        Listing(
            listing["vendor"],
            Rates(**listing["rates"]),
            Rates(**long) if long else None,
            listing["long_prompt"],
        ),
        float(entry["since"]),
        None if until is None else float(until),
    )


def _write(store_path: str, state: State) -> State:
    document = {
        "prices": [asdict(own) for own in state.prices],
        "pending": [asdict(span) for span in state.pending],
        "kept": [list(entry) for entry in state.kept],
    }
    atomic_files.write(
        path_for(store_path), json.dumps(document, indent=1, sort_keys=True).encode("utf-8")
    )
    return state


def change(store_path: str, payload: object) -> State:
    """Add, replace or take away one price as the payload says, or `RefusedError`.

    `price` is what to keep, null to keep none, and `replaces` names the one it stands in
    place of by its model and start, null for a new one.
    """

    if not isinstance(payload, Mapping) or set(payload) != {"price", "replaces"}:
        raise RefusedError("price", "shape")
    price, replaces = payload["price"], payload["replaces"]
    if price is None and replaces is None:
        raise RefusedError("price", "shape")
    new = None if price is None else parsed(price)
    with _LOCK:
        state = read(store_path)
        if not state.readable:
            raise RefusedError("price", "unreadable")
        old = None if replaces is None else _named(state.prices, replaces)
        others = tuple(own for own in state.prices if own is not old)
        if new is not None:
            _fits(new, others)
        kept = dict(state.kept)
        former = kept.pop(key(old.model, old.since), 0) if old else 0
        prices = others
        if new is not None:
            prices = tuple(sorted((*others, new), key=lambda own: (own.model, own.since)))
            # Only the times changed: the runs left at a former cost before still are.
            if former and old and (old.model, old.listing) == (new.model, new.listing):
                kept[key(new.model, new.since)] = former
        pending = (*state.pending, *_changed(old, new))
        return _write(store_path, State(prices, pending, tuple(kept.items())))


def _named(prices: Iterable[Own], replaces: object) -> Own:
    if not isinstance(replaces, Mapping) or set(replaces) != {"model", "since"}:
        raise RefusedError("price", "shape")
    since = _moment(replaces["since"], "price")
    for own in prices:
        if own.model == replaces["model"] and own.since == since:
            return own
    raise RefusedError("price", "gone")


def _changed(old: Own | None, new: Own | None) -> tuple[Span, ...]:
    """The times whose requests cost something else once `new` stands in place of `old`."""

    if old and new and (old.model, old.listing) == (new.model, new.listing):
        moved = []
        if old.since != new.since:
            moved.append(Span(new.model, *sorted((old.since, new.since))))
        if old.until != new.until:
            ends = sorted((_end(old), _end(new)))
            moved.append(Span(new.model, ends[0], None if ends[1] == math.inf else ends[1]))
        return tuple(moved)
    return tuple(Span(own.model, own.since, own.until) for own in (old, new) if own)


def _end(own: Own) -> float:
    return math.inf if own.until is None else own.until


def _fits(new: Own, others: tuple[Own, ...]) -> None:
    """Refuse a price whose time another of the model already has.

    A price with no end gives way to a later one while that lasts, so a price for one month
    can stand within it. Two that start together, or one that starts before the end somebody
    gave the other, say two prices of one moment.
    """

    if len(others) >= MOST_PRICES:
        raise RefusedError("price", "too_many")
    for other in others:
        if other.model != new.model:
            continue
        if other.since == new.since:
            raise RefusedError("since", "overlap", other.since)
        first, second = sorted((new, other), key=lambda own: own.since)
        if first.until is not None and first.until > second.since:
            raise RefusedError("since" if second is new else "until", "overlap", other.since)


def parsed(price: object) -> Own:
    """The price a payload states, or `RefusedError` with the first field that is wrong."""

    fields = {"model", "since", "until", "prices", "long"}
    if not isinstance(price, Mapping) or set(price) != fields:
        raise RefusedError("price", "shape")
    typed = price["model"]
    if not isinstance(typed, str) or not typed.strip():
        raise RefusedError("model", "missing")
    if not _MODEL.fullmatch(typed.strip()):
        raise RefusedError("model", "invalid")
    model = listed_name(typed.strip())
    rates = _rates(price["prices"], "prices")
    long, above = None, None
    if price["long"] is not None:
        tier = price["long"]
        if not isinstance(tier, Mapping) or set(tier) != {"above", "prices"}:
            raise RefusedError("long", "shape")
        above = tier["above"]
        if isinstance(above, bool) or not isinstance(above, int) or not 0 < above <= MOST_PROMPT:
            raise RefusedError("long.above", "missing" if above is None else "invalid")
        long = _rates(tier["prices"], "long")
    since = _moment(price["since"], "since")
    until = None if price["until"] is None else _moment(price["until"], "until")
    if until is not None and until <= since:
        raise RefusedError("until", "before_start")
    vendor = "anthropic" if model.startswith("claude-") else "openai"
    return Own(model, Listing(vendor, rates, long, above), since, until)


def _rates(stated: object, where: str) -> Rates:
    if not isinstance(stated, Mapping) or set(stated) != set(PRICED_KINDS):
        raise RefusedError(where, "shape")
    found: dict[str, Any] = {}
    for kind in PRICED_KINDS:
        rate = stated[kind]
        if rate is None:
            if kind in NEEDED:
                raise RefusedError(f"{where}.{kind}", "missing")
            found[kind] = None
            continue
        if isinstance(rate, bool) or not isinstance(rate, int | float):
            raise RefusedError(f"{where}.{kind}", "invalid")
        if rate < 0:
            raise RefusedError(f"{where}.{kind}", "negative")
        if not rate <= MOST_USD:
            raise RefusedError(f"{where}.{kind}", "invalid")
        found[kind] = rate
    return Rates(**found)


def _moment(stated: object, field: str) -> float:
    if stated is None:
        raise RefusedError(field, "missing")
    try:
        moment = utc.parse(stated) if isinstance(stated, str) else None
    except ValueError:
        moment = None
    if moment is None or moment.tzinfo is None or not 2000 <= moment.year < 2200:
        raise RefusedError(field, "invalid")
    # Whole seconds, as the read says it back.
    return math.floor(moment.timestamp())


def settle(store_path: str, done: tuple[Span, ...], kept: Mapping[str, int]) -> None:
    """Take away the changes whose runs were marked, and add the runs left as they were."""

    with _LOCK:
        state = read(store_path)
        if not state.readable:
            return
        counts = dict(state.kept)
        standing = {key(own.model, own.since) for own in state.prices}
        for name, count in kept.items():
            if name in standing and count:
                counts[name] = counts.get(name, 0) + count
        left = tuple(span for span in state.pending if span not in done)
        _write(store_path, replace(state, pending=left, kept=tuple(counts.items())))
