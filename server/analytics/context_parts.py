"""What each stretch of work's tokens were in the model's context, as the period read takes them.

The reader keeps a stretch's parts (`usage_context_parts`): its tokens of each kind, its cost,
records, appended tokens and estimated tokens, by class, subject and part. This module reads
them for the stretches of a period and makes them whole against their stretch, so that the
period read (`usage`) can cut them by time and still add up to the stretch exactly:

- A part is a class, a subject and, for the skill listing alone, its version; the parts of a
  skill's call and of its reinsertion after a compaction are one source.
- A kind the stretch holds no figure of holds none in its parts either, and a stretch with no
  price leaves its parts with none.
- What the stored parts miss of their stretch, kind by kind and in whole millionths of a dollar
  (the reader keeps the cost to half a millionth), goes to the part with the most of it.
- A stretch with tokens and no parts, read before parts were kept and not read again, is one
  `unattributed` part with the reason `not_reread`, as the reader writes such tokens.

The listing is one part a run's listing version names. `split_listing` shares it out among the
skills by the characters of each one's lines in that version (`usage_skill_listing_shares`), kind
by kind and in whole units, the largest remainders taking the odd ones, so the skills of a part
add up to it exactly. A version no share was kept for stays whole, under no skill.
"""

from __future__ import annotations

import json
import sqlite3
from collections import Counter
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass

from ..planning import usage as item_usage
from ..telemetry.usage_context import NOT_REREAD
from ..telemetry.usage_sources import ALL_SKILLS, SKILL, UNATTRIBUTED

#: The figures of a part, in this order: the token kinds of `TOKEN_KINDS`, then millionths of a
#: dollar, records, appended tokens and estimated tokens.
_NAMES = tuple(kind for kind, _ in item_usage.TOKEN_KINDS)
KINDS = len(_NAMES)
OUTPUT = _NAMES.index("output")
REASONING = _NAMES.index("reasoning")
#: Reasoning is included in output and never increases the priced count.
PRICED = tuple(
    index
    for index, (_, column) in enumerate(item_usage.TOKEN_KINDS)
    if column in item_usage.PRICED_COLUMNS
)
MICROS = KINDS
CALLS = KINDS + 1
APPENDED = KINDS + 2
ESTIMATED = KINDS + 3
FIGURES = KINDS + 4

#: A part's figures: a token kind or the cost is `None` where its stretch holds none; the
#: records may be `None` on a skill's share of the listing, whose records name every skill.
Figures = list[int | None]

#: Exactly the same whole units for checking a stretch and adding its parts.
_SPEND = (
    " SUM(p.input_tokens), SUM(p.cached_read_tokens), SUM(p.cache_write_5m_tokens),"
    " SUM(p.cache_write_1h_tokens), SUM(p.output_tokens), SUM(p.reasoning_tokens),"
    " SUM(CAST(ROUND(p.estimated_api_cost_usd * 1000000) AS INTEGER))"
)
_BY_SEGMENT = "SELECT p.segment_id,"
_PARTS = " FROM usage_context_parts p"
_IN_BATCH = " WHERE p.segment_id IN (SELECT value FROM json_each(?))"
_RUN = " JOIN usage_segments s ON s.id = p.segment_id"
_TOTALS = _BY_SEGMENT + _SPEND + _PARTS + _IN_BATCH + " GROUP BY p.segment_id"
_SOURCE = (
    " p.class, p.subject, p.listing_version,"
    + _SPEND
    + ", SUM(p.calls), SUM(p.appended_tokens), SUM(p.estimated_tokens),"
    " CASE WHEN p.listing_version IS NOT NULL THEN s.run_id END"
)
#: One row per stretch, source and listing version, before correction or cutting.
PARTS = (
    _BY_SEGMENT
    + _SOURCE
    + _PARTS
    + _RUN
    + _IN_BATCH
    + " GROUP BY p.segment_id, p.class, p.subject, p.listing_version"
)
#: Each inner array holds stretches with the same destination. A listing must still
#: round its shares once per stretch, even for the same version of the same run.
_BUCKETS = (
    " FROM json_each(?) bucket CROSS JOIN json_each(bucket.value) selected"
    " CROSS JOIN usage_context_parts p ON p.segment_id = selected.value"
)
_TOGETHER = (
    "SELECT bucket.key,"
    + _SOURCE
    + _BUCKETS
    + _RUN
    + " GROUP BY bucket.key, p.class, p.subject, p.listing_version,"
    " CASE WHEN p.listing_version IS NOT NULL THEN p.segment_id END"
)
#: Each skill's characters in each listing version of the runs named.
SHARES = (
    "SELECT run_id, version, skill, chars FROM usage_skill_listing_shares"
    " WHERE run_id IN (SELECT value FROM json_each(?))"
)


@dataclass(frozen=True, slots=True)
class Source:
    """What a part is: its class, its subject (`None` where the store holds no plain word for
    it) and, on the listing, its version and the run that version is of."""

    klass: str
    subject: str | None
    version: int | None = None
    run: int | None = None

    def order(self) -> tuple:
        return (self.klass, self.subject is None, self.subject or "", self.version or 0)


@dataclass(frozen=True, slots=True)
class Part:
    source: Source
    figures: Figures


@dataclass(frozen=True, slots=True)
class Whole:
    """Where the entire stretch goes and what its parts must add up to."""

    interval: int
    placed: bool
    running: bool
    totals: tuple[int | None, ...]


def _parts(cursor: sqlite3.Cursor) -> Iterator[tuple[int, Part]]:
    sources: dict[tuple, Source] = {}
    for row in cursor:
        key, klass, subject, version = row[:4]
        listed = klass == SKILL and subject == ALL_SKILLS and version is not None
        run = int(row[14]) if listed else None
        identity = (klass, subject, version, run)
        source = sources.get(identity)
        if source is None:
            source = sources[identity] = Source(klass, subject, version, run)
        yield key, Part(source, [value or 0 for value in row[4:14]])


def _together(cursor: sqlite3.Cursor, whole: Mapping[int, Whole]) -> dict[int, list[Part]]:
    """Add exact stretches by destination, keeping absent figures distinct from zero.

    Return each bucket's parts once, on its first stretch. An empty list marks the other
    contributors. A stretch not returned here still needs the individual read below.
    """
    if len(whole) < 2:
        return {}
    groups: dict[tuple, list[int]] = {}
    for row in cursor.execute(_TOTALS, (json.dumps(list(whole)),)):
        segment = row[0]
        target = whole[segment]
        if any(
            total is not None and total != (value or 0)
            for total, value in zip(target.totals, row[1:], strict=True)
        ):
            continue
        absent = tuple(i for i, count in enumerate(target.totals) if count is None)
        key = (target.interval, target.placed, target.running, absent)
        groups.setdefault(key, []).append(segment)
    buckets = [(ids, key[-1]) for key, ids in groups.items() if len(ids) > 1]
    if not buckets:
        return {}
    combined: dict[int, list[Part]] = {segment: [] for ids, _ in buckets for segment in ids}
    selections = json.dumps([ids for ids, _ in buckets])
    for index, part in _parts(cursor.execute(_TOGETHER, (selections,))):
        ids, absent = buckets[index]
        for column in absent:
            part.figures[column] = None
        combined[ids[0]].append(part)
    return combined


class Stored:
    """The parts and the listing's shares of a batch of selected stretches."""

    def __init__(
        self,
        conn: sqlite3.Connection,
        segments: Sequence[int],
        *,
        listing: bool,
        whole: Mapping[int, Whole] | None = None,
    ) -> None:
        cursor = conn.cursor()
        cursor.row_factory = None
        try:
            self.combined = _together(cursor, whole or {})
        except sqlite3.OperationalError as error:
            # An individual part may fit in SQLite while their sum needs Python integers.
            if str(error) != "integer overflow":
                raise
            self.combined = {}
        self._parts: dict[int, list[Part]] = {}
        individual = [segment for segment in segments if segment not in self.combined]
        if individual:
            for segment, part in _parts(cursor.execute(PARTS, (json.dumps(individual),))):
                self._parts.setdefault(segment, []).append(part)
        #: Each skill's characters, by run and version.
        self.shares: dict[tuple[int, int], dict[str, int]] = {}
        if not listing:
            return
        runs = {
            part.source.run
            for groups in (self._parts, self.combined)
            for parts in groups.values()
            for part in parts
            if part.source.run is not None
        }
        if runs:
            for run, version, skill, chars in conn.execute(SHARES, (json.dumps(sorted(runs)),)):
                self.shares.setdefault((int(run), int(version)), {})[str(skill)] = int(chars)

    def whole(
        self, segment: int, tokens: Sequence[int | None], micro_usd: int | None
    ) -> list[Part]:
        """The parts of one stretch, made whole against its tokens and cost (see the module)."""

        stored = sorted(self._parts.get(segment, ()), key=lambda found: found.source.order())
        if not stored:
            if all(count is None for count in tokens) and micro_usd is None:
                return []
            return [
                Part(
                    Source(UNATTRIBUTED, NOT_REREAD),
                    [*tokens, micro_usd, 0, 0, 0],
                )
            ]
        parts = [Part(part.source, part.figures.copy()) for part in stored]
        for index, whole_figure in enumerate((*tokens, micro_usd)):
            if whole_figure is None:
                for part in parts:
                    part.figures[index] = None
                continue
            missing = whole_figure - sum(part.figures[index] or 0 for part in parts)
            if missing:
                largest = max(parts, key=lambda part: int(part.figures[index] or 0))
                largest.figures[index] = int(largest.figures[index] or 0) + missing
        return parts

    def skills(self, source: Source) -> dict[str, int] | None:
        """The characters of each skill in a listing part's version; `None` when none were kept."""

        if source.run is None or source.version is None:
            return None
        found = self.shares.get((source.run, source.version))
        return found if found and sum(found.values()) > 0 else None


def largest_remainder(whole: int, weights: Mapping[str, int]) -> dict[str, int]:
    """`whole` shared out by `weights` in whole units that add up to it: each takes the whole
    part of its share, and the units left go one each to the largest remainders, then by name."""

    if not whole:
        return dict.fromkeys(weights, 0)
    total = sum(weights.values())
    shares = {name: whole * weight // total for name, weight in weights.items()}
    left = whole - sum(shares.values())
    if not left:
        return shares
    ranked = sorted(weights, key=lambda name: (-(whole * weights[name] % total), name))
    for name in ranked[:left]:
        shares[name] += 1
    return shares


_SHARED = (*PRICED, MICROS, APPENDED)


class Listing:
    """Parts with the same skill weights and price availability.

    Rounding belongs to each part. Keep counts of identical amounts so a repeated
    amount can be rounded once, without making a row per skill for every part.
    """

    def __init__(self, chars: Mapping[str, int]) -> None:
        self.chars = chars
        self.amounts: dict[int, Counter[int]] = {index: Counter() for index in _SHARED}
        self.reasoning: Counter[tuple[int | None, int]] = Counter()
        self.running = False

    def add(self, figures: Figures, *, running: bool) -> None:
        for index, amounts in self.amounts.items():
            value = figures[index]
            if value is not None:
                amounts[value] += 1
        reasoning = figures[REASONING]
        if reasoning is not None:
            self.reasoning[figures[OUTPUT], reasoning] += 1
        self.running |= running


def split_listing(listing: Listing) -> list[tuple[str, Figures]]:
    """A listing's figures shared out among its skills by their characters.

    Every token kind, the cost and the appended tokens are shared by `largest_remainder`, so the
    skills add up to the part exactly. All of a skill's tokens are estimated, since a share by
    characters is an estimate, and no records are a skill's own: each record of the listing names
    every skill.
    """

    shared: dict[str, Figures] = {skill: [None] * FIGURES for skill in listing.chars}

    def add(index: int, count: int, shares: Mapping[str, int]) -> None:
        for skill, share in shares.items():
            found = shared[skill]
            found[index] = (found[index] or 0) + share * count

    for index, amounts in listing.amounts.items():
        for value, count in amounts.items():
            add(index, count, largest_remainder(value, listing.chars))
    for (output, reasoning), count in listing.reasoning.items():
        shares = largest_remainder(reasoning, listing.chars)
        if output is not None and 0 < reasoning < output:
            # A larger total can give a skill fewer units by largest remainder.
            # Only then share reasoning by the output each skill actually received.
            available = largest_remainder(output, listing.chars)
            if any(share > available[skill] for skill, share in shares.items()):
                shares = largest_remainder(reasoning, available)
        add(REASONING, count, shares)
    for found in shared.values():
        found[ESTIMATED] = priced(found)
    return sorted(shared.items())


def priced(figures: Sequence[int | None]) -> int:
    """The tokens of the priced kinds: `reasoning` is part of `output` and is not counted again."""

    return sum(figures[index] or 0 for index in PRICED)


__all__ = [
    "FIGURES",
    "KINDS",
    "OUTPUT",
    "REASONING",
    "Listing",
    "Part",
    "Source",
    "Stored",
    "largest_remainder",
    "priced",
    "split_listing",
]
