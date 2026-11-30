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
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from ..planning import usage as item_usage
from ..telemetry.usage_context import NOT_REREAD
from ..telemetry.usage_sources import ALL_SKILLS, SKILL, UNATTRIBUTED

#: The figures of a part, in this order: the token kinds of `TOKEN_KINDS`, then millionths of a
#: dollar, records, appended tokens and estimated tokens.
KINDS = len(item_usage.TOKEN_KINDS)
MICROS = KINDS
CALLS = KINDS + 1
APPENDED = KINDS + 2
ESTIMATED = KINDS + 3
FIGURES = KINDS + 4

#: A part's figures: a token kind or the cost is `None` where its stretch holds none; the
#: records may be `None` on a skill's share of the listing, whose records name every skill.
Figures = list[int | None]

#: The parts of the stretches of a period, grouped by source and listing version: the stretch,
#: class, subject, listing version, the six token kinds, the cost in whole millionths, records,
#: appended and estimated tokens, and the stretch's run. A stretch's time bounds are those the
#: period read takes (`usage.SEGMENTS`).
PARTS = (
    "SELECT p.segment_id, p.class, p.subject, p.listing_version,"
    " SUM(p.input_tokens), SUM(p.cached_read_tokens), SUM(p.cache_write_5m_tokens),"
    " SUM(p.cache_write_1h_tokens), SUM(p.output_tokens), SUM(p.reasoning_tokens),"
    " SUM(CAST(ROUND(p.estimated_api_cost_usd * 1000000) AS INTEGER)),"
    " SUM(p.calls), SUM(p.appended_tokens), SUM(p.estimated_tokens), s.run_id"
    " FROM usage_context_parts p JOIN usage_segments s ON s.id = p.segment_id"
    " WHERE s.started_at < ? AND s.ended_at >= ?"
    " GROUP BY p.segment_id, p.class, p.subject, p.listing_version"
)
#: Each skill's characters in each listing version of the runs named.
SHARES = (
    "SELECT run_id, version, skill, chars FROM usage_skill_listing_shares"
    " WHERE run_id IN (SELECT value FROM json_each(?))"
)


@dataclass(frozen=True)
class Source:
    """What a part is: its class, its subject (`None` where the store holds no plain word for
    it) and, on the listing, its version and the run that version is of."""

    klass: str
    subject: str | None
    version: int | None = None
    run: int | None = None

    def order(self) -> tuple:
        return (self.klass, self.subject is None, self.subject or "", self.version or 0)


@dataclass(frozen=True)
class Part:
    source: Source
    figures: Figures


class Stored:
    """The stored parts of the stretches of a period, read once, and the listing's shares."""

    def __init__(self, conn: sqlite3.Connection, until: str, since: str, *, listing: bool) -> None:
        self._parts: dict[int, list[tuple[Source, list[int]]]] = {}
        runs: set[int] = set()
        for row in conn.execute(PARTS, (until, since)):
            segment, klass, subject, version = int(row[0]), str(row[1]), row[2], row[3]
            listed = klass == SKILL and subject == ALL_SKILLS
            run = int(row[14]) if listed and version is not None else None
            if run is not None:
                runs.add(run)
            figures = [int(value or 0) for value in row[4:14]]
            self._parts.setdefault(segment, []).append(
                (
                    Source(klass, None if subject is None else str(subject), version, run),
                    figures,
                )
            )
        #: Each skill's characters, by run and version.
        self.shares: dict[tuple[int, int], dict[str, int]] = {}
        if listing and runs:
            for run, version, skill, chars in conn.execute(SHARES, (json.dumps(sorted(runs)),)):
                self.shares.setdefault((int(run), int(version)), {})[str(skill)] = int(chars)

    def whole(
        self, segment: int, tokens: Sequence[int | None], micro_usd: int | None
    ) -> list[Part]:
        """The parts of one stretch, made whole against its tokens and cost (see the module)."""

        stored = sorted(self._parts.get(segment, ()), key=lambda found: found[0].order())
        if not stored:
            if all(count is None for count in tokens) and micro_usd is None:
                return []
            return [
                Part(
                    Source(UNATTRIBUTED, NOT_REREAD),
                    [*tokens, micro_usd, 0, 0, 0],
                )
            ]
        parts = [Part(source, list[int | None](figures)) for source, figures in stored]
        for index, whole_figure in enumerate((*tokens, micro_usd)):
            if whole_figure is None:
                for part in parts:
                    part.figures[index] = None
                continue
            missing = whole_figure - sum(int(part.figures[index] or 0) for part in parts)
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

    total = sum(weights.values())
    shares = {name: whole * weight // total for name, weight in weights.items()}
    left = whole - sum(shares.values())
    ranked = sorted(weights, key=lambda name: (-(whole * weights[name] % total), name))
    for name in ranked[:left]:
        shares[name] += 1
    return shares


def split_listing(figures: Figures, chars: Mapping[str, int]) -> list[tuple[str, Figures]]:
    """A listing part's figures shared out among its skills by their characters.

    Every token kind, the cost and the appended tokens are shared by `largest_remainder`, so the
    skills add up to the part exactly. All of a skill's tokens are estimated, since a share by
    characters is an estimate, and no records are a skill's own: each record of the listing names
    every skill.
    """

    shared: dict[str, Figures] = {skill: [None] * FIGURES for skill in chars}
    for index in (*range(KINDS), MICROS, APPENDED):
        value = figures[index]
        if value is None:
            continue
        for skill, share in largest_remainder(value, chars).items():
            shared[skill][index] = share
    for found in shared.values():
        found[ESTIMATED] = priced(found)
    return sorted(shared.items())


def priced(figures: Figures) -> int:
    """The tokens of the priced kinds: `reasoning` is part of `output` and is not counted again."""

    return sum(int(figures[index] or 0) for index in PRICED)


#: Where each priced kind stands among a part's figures.
PRICED = tuple(
    index
    for index, (_, column) in enumerate(item_usage.TOKEN_KINDS)
    if column in item_usage.PRICED_COLUMNS
)


__all__ = [
    "FIGURES",
    "Part",
    "Source",
    "Stored",
    "largest_remainder",
    "priced",
    "split_listing",
]
