"""What the requests made while a skill ran spent, as the period read takes it.

The reader keeps, for each stretch of work and each skill whose window its requests were made
in, how many requests, their tokens of each kind and their cost (`usage_skill_windows`). A
skill's window runs from the record that brings its call into the context to the end of its
turn, with every subagent launched within it (`telemetry.usage_ledger`). A request counts in
every window open when it is made, so windows overlap the parts of the context and one another:
they add up with neither, and nothing here is added to a total, a group or a share of one.

The period read (`usage`) cuts a window by time as it cuts its stretch, in whole units, and adds
it up by skill (`Window`) for the stretches its filters admit.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass, field

from ..planning import usage as item_usage

KINDS = len(item_usage.TOKEN_KINDS)
#: The figures of a stretch's window, in this order: the token kinds of `TOKEN_KINDS`, then
#: millionths of a dollar, then requests.
MICROS = KINDS
REQUESTS = KINDS + 1

#: The windows of the stretches of a period: the stretch, the skill, its token kinds, its cost in
#: whole millionths and its requests. A stretch's time bounds are those the period read takes
#: (`usage.SEGMENTS`).
WINDOWS = (
    "SELECT w.segment_id, w.skill,"
    " SUM(w.input_tokens), SUM(w.cached_read_tokens), SUM(w.cache_write_5m_tokens),"
    " SUM(w.cache_write_1h_tokens), SUM(w.output_tokens), SUM(w.reasoning_tokens),"
    " SUM(CAST(ROUND(w.estimated_api_cost_usd * 1000000) AS INTEGER)), SUM(w.requests)"
    " FROM usage_skill_windows w JOIN usage_segments s ON s.id = w.segment_id"
    " WHERE s.started_at < ? AND s.ended_at >= ?"
    " GROUP BY w.segment_id, w.skill"
)

#: A window's figures, as `WINDOWS` gives them: a kind or the cost is `None` where none was kept.
Figures = list[int | None]


def stored(conn: sqlite3.Connection, until: str, since: str) -> dict[int, list[tuple]]:
    """The windows of the stretches of a period, by stretch: each `(skill, figures)`."""

    found: dict[int, list[tuple]] = {}
    for row in conn.execute(WINDOWS, (until, since)):
        figures: Figures = [None if value is None else int(value) for value in row[2:]]
        found.setdefault(int(row[0]), []).append((row[1], figures))
    return found


@dataclass
class Window:
    """What one skill's windows add up to over the stretches read, in whole units."""

    requests: int = 0
    #: By kind, in `TOKEN_KINDS` order; `None` while no window reported that kind.
    tokens: list[int | None] = field(default_factory=lambda: [None] * KINDS)
    #: Millionths of a dollar; `None` while no window had a price.
    micro_usd: int | None = None
    #: The tokens of the priced kinds of windows with no price.
    unpriced: int = 0

    def add(self, figures: Sequence[int | None]) -> None:
        for index, count in enumerate(figures[:KINDS]):
            if count is not None:
                held = self.tokens[index]
                self.tokens[index] = count if held is None else held + count
        cost = figures[MICROS]
        if cost is not None:
            self.micro_usd = (self.micro_usd or 0) + cost
        else:
            self.unpriced += sum(int(figures[index] or 0) for index in PRICED)
        self.requests += int(figures[REQUESTS] or 0)

    def priced(self) -> int:
        """Its tokens of the priced kinds: `reasoning` is part of `output`."""

        return sum(int(self.tokens[index] or 0) for index in PRICED)

    def measures(self) -> dict:
        return {
            "requests": self.requests,
            "tokens": {
                kind: self.tokens[index] for index, (kind, _) in enumerate(item_usage.TOKEN_KINDS)
            },
            "estimated_api_cost_usd": (
                None if self.micro_usd is None else self.micro_usd / 1_000_000
            ),
            "unpriced_tokens": self.unpriced,
        }


#: Where each priced kind stands among a window's figures.
PRICED = tuple(
    index
    for index, (_, column) in enumerate(item_usage.TOKEN_KINDS)
    if column in item_usage.PRICED_COLUMNS
)


def ranked(windows: dict[str | None, Window]) -> list[tuple[str | None, Window]]:
    """The most tokens first, then the most cost, then by name with no name last."""

    return sorted(
        windows.items(),
        key=lambda entry: (
            -entry[1].priced(),
            -(entry[1].micro_usd or 0),
            entry[0] is None,
            entry[0] or "",
        ),
    )


def lines(windows: dict[str | None, Window]) -> list[dict]:
    """Each skill's window as a line of an answer, `skill` first, the most tokens first."""

    return [{"skill": skill, **window.measures()} for skill, window in ranked(windows)]


__all__ = ["WINDOWS", "Window", "lines", "ranked", "stored"]
