"""What agent work spent in a period, cut by up to two of its dimensions.

The measures are the per-item and per-session reads' (`planning.usage`): seconds, tokens
by kind, the cost estimate with its `cost_basis`, `unpriced_tokens` and the quality of
the time. Of those reads' two times this one gives `agent_seconds`, the sum of the
stretches of work: two agents working one hour side by side spent two. Their union
(`elapsed_seconds` there) is not given, because it does not add up across groups or
steps, and every figure here does: the rows add up to the total, the steps of the series
to the total, and the groups of a step to the step, exactly. The whole store read over a
period that holds all of it is what the per-session reads add up to, to within half a
millisecond and half a millionth of a dollar for each stretch.

A stretch of work that crosses a step boundary or an edge of the period is split in
proportion to its time, with its tokens and its cost, in whole units: a token, a
millisecond, a millionth of a dollar. What a stretch has spent by a moment is its total
times the share of its time before that moment, rounded half up; what it spends between
two moments is the difference. So the part that falls between two moments depends on
those moments alone, never on the other cuts of the same read: a period's total is the
same by the hour, by the day and beside a comparison, and two adjacent periods add up to
the one they make. A stretch with no length counts whole at its moment.

A day is the caller's: the request carries its offset from UTC in minutes, and the server
reads no time-zone database. A period across a change of daylight saving time is cut at
one offset; a caller that minds asks for it in two. The period's grammar, with its steps
and its refusals, is the one every read over a period takes (`planning.usage.period`).

| Dimension | Value | Read from |
| --- | --- | --- |
| `account` | the organization a stretch was billed to | the segment, as stored |
| `project` | the project the item names, `SEVERAL` when it names more than one and none when it names none; a goal's or stage's are those of the tasks under it. A filter admits an item that names any project it names. With no item, the project of the place the session stands (`sessions.session_place`), else of the folder its Codex rollout names | the item's projects (`planning.item_projects`), the session and the projects registry |
| `work_item` | the item a stretch is counted to, `null` for work on no item | the segment |
| `executor` | the session a card's holder opens: a subagent's work is its session's | `planning.executors` |
| `role` | who spent it: `main`, a session's own run; `subagent`; `advisor`, a segment an adviser spent, in either | the run and the segment |
| `launch_class` | how a subagent's run was launched, `null` for a session's own run | the run |
| `model`, `effort`, `environment` | as the segment holds them | the segment |
| `seat` | the quota account the stretch was spent on (`quota.accounts`): its organization, a slash, and its UUID or `weekly:` with its weekly reset; `<organization>/` where the organization is known and no sample names the account; `unknown` where neither is known | the quota samples (`quota.seats`) |
| `context`, `context_source` | the class of what a stretch's context held, and the class with its subject: each a part of the stretch rather than the stretch, its tokens and cost cut by time as the stretch is, and with no seconds (`Tally.context`) | the stretch's parts (`context_parts`) |

A value the store does not hold is its own group, `unknown`. Work on no item, a
session's own run, which is launched by no one, and work on an item that names no project
are groups of their own too, and are not unknown: there is nothing to know. So is work on
an item that names several projects: counted to one group rather than to each, so the
groups still add up to the total. Nothing is collected here.

A `work_item` filter that names a goal or a stage admits the work on everything under it now
(`item_tree.work_tree`), the tree its card and its row in Volumes add up, so the three give one
sum over one period: a stretch is on one item, so a session that worked on two items of the
tree gives each its own stretches and the goal their sum. `work_item_scope` `item` admits the
work on the items named alone. The rows still give each item its own work.

A space narrows the read to the work it holds (`space_scope`): its board's items, as a
project filter narrows them, and work on no item whose session stands in one of its
projects.

A `seat` filter that admits an account leaves out its organization's work no sample
placed on an account, `<organization>/`, and a figure of that account alone cannot say
how much of it was the account's. That work, every other filter applied, is answered
beside the figures as `unplaced`, in total and by the same groups, for the period and
for its comparison, so a reader can tell a rise from the samples starting to name the
account. It is in no other figure, and an organization the filter admits itself is not
in it: its work is in the figures already.

Grouped by `context` or `context_source`, and only then, the answer also says what the
requests made while each skill ran spent (`skill_windows`), cut by time as their stretches
are and filtered as they are. A request counts in every window open when it was made, so the
windows overlap the groups and one another, and no total, group or step holds them. Such an
answer also says how far reading the runs again has come (`reading`, as `valkama doctor`
counts it), and a group whose parts hold a turn still running says so (`running`): a later
write can still move it. Grouped by `context_source` alone and asked for `listing`, it says each
skill's share of the skill listing too (`listing`), apart from the rows, which the listing's own
row already holds whole.
"""

from __future__ import annotations

import bisect
import datetime as dt
import json
import operator
import sqlite3
import threading
from collections import Counter
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from contextlib import closing, contextmanager, nullcontext
from dataclasses import dataclass, field
from itertools import batched
from typing import Any, NamedTuple
from urllib.parse import quote

from .. import sessions, utc
from ..planning import executors, item_projects, item_tree, live_sessions
from ..planning import usage as item_usage
from ..planning.usage import MAX_STEPS, STEPS, UsageQueryError, Value
from ..projects import project_registry
from ..quota import accounts, seats
from ..sqlite_snapshot import read_snapshot
from ..sqlite_uri import file_uri
from ..telemetry import usage_reread
from ..telemetry.usage_states import BACKGROUND
from . import context_parts, skill_windows, space_scope, workers
from .context_parts import KINDS, OUTPUT, REASONING
from .timeline_intervals import Interval, joined
from .turns import Turns

ACCOUNT = "account"
PROJECT = "project"
WORK_ITEM = "work_item"
EXECUTOR = "executor"
ROLE = "role"
LAUNCH_CLASS = "launch_class"
MODEL = "model"
EFFORT = "effort"
ENVIRONMENT = "environment"
SEAT = "seat"
CONTEXT = "context"
CONTEXT_SOURCE = "context_source"
DIMENSIONS = (
    ACCOUNT,
    PROJECT,
    WORK_ITEM,
    EXECUTOR,
    ROLE,
    LAUNCH_CLASS,
    MODEL,
    EFFORT,
    ENVIRONMENT,
    SEAT,
    CONTEXT,
    CONTEXT_SOURCE,
)
#: The dimensions a stretch's tokens are cut by rather than the stretch itself: what its
#: context held (`context_parts`). A read groups by one of them at most and filters by neither.
CONTEXT_DIMENSIONS = frozenset({CONTEXT, CONTEXT_SOURCE})
#: Who spent a stretch: a session's own run, a subagent's, or an adviser in either.
ROLES = item_usage.ROLES

_SECOND = 1_000_000
_MILLISECOND = 1000
MAX_GROUPS = 2
MAX_FILTER_VALUES = 100
MAX_VALUE_LENGTH = 512
_CLIENT_ENVIRONMENT = "client:"
_ITEM_SCOPES = (item_usage.TREE_SCOPE, item_usage.ITEM_SCOPE)

# The one read of the period's stretches, with what each dimension needs.
_STARTED, _ENDED, _SECONDS, _QUALITY, _COST, _MODEL = range(6)
_FIRST_TOKEN = 6
_ORGANIZATION = _FIRST_TOKEN + KINDS
_ITEM, _SESSION, _LAUNCH, _EFFORT, _ENVIRONMENT, _ITEM_HELD, _AGENT, _ADVISOR = range(
    _ORGANIZATION + 1, _ORGANIZATION + 9
)
#: The folder a Codex thread's rollout names, kept in its run's state as
#: `usage_collect.FOLDER`, `folder`.
_FOLDER = _ADVISOR + 1
#: The stretch's own id, which its context's parts name (`context_parts`).
_SEGMENT = _FOLDER + 1
#: Whether a later write in the stretch's turn can still move it: the turn is running.
_PROVISIONAL = _SEGMENT + 1
#: Where a row carries its seat's value, added to the read's rows when a seat is needed.
_SEAT = _PROVISIONAL + 1
#: The recorded run client, selected only for client detail or a paired filter.
_CLIENT = _SEAT + 1
#: Only work on no item can take its project from the run's folder. Keep the column
#: in the same position, without decoding run state for any other report or row.
_RUN_FOLDER = "json_extract(r.state, '$.folder')"
#: The token columns stand in `TOKEN_KINDS` order. `i.work_item_id` says whether the store
#: still holds the item; its projects are read for the items the period holds, in one walk.
_SEGMENT_COLUMNS = (
    "SELECT s.started_at, s.ended_at, s.seconds, s.quality, s.estimated_api_cost_usd, s.model,"
    " s.input_tokens, s.cached_read_tokens, s.cache_write_5m_tokens, s.cache_write_1h_tokens,"
    " s.output_tokens, s.reasoning_tokens,"
    " s.organization, s.work_item_id, s.session_id, r.launch_class, s.effort, s.environment,"
    " i.work_item_id, s.agent_id, s.advisor,"
    " CASE WHEN s.work_item_id IS NULL THEN {folder} END, s.id, s.provisional"
)
_SEGMENT_SOURCE = (
    " FROM usage_segments s"
    " LEFT JOIN usage_runs r ON r.id = s.run_id"
    " LEFT JOIN work_items i ON i.work_item_id = s.work_item_id"
    " WHERE s.started_at < ? AND s.ended_at >= ?"
)
SEGMENTS = _SEGMENT_COLUMNS.format(folder=_RUN_FOLDER) + _SEGMENT_SOURCE
_COLUMN_OF = {
    ACCOUNT: _ORGANIZATION,
    WORK_ITEM: _ITEM,
    EXECUTOR: _SESSION,
    EFFORT: _EFFORT,
    ENVIRONMENT: _ENVIRONMENT,
    SEAT: _SEAT,
}


#: From this many stretches in its period on, a report is worked out in a process of its own
#: (`workers`): about a tenth of a second here, more than passing it there and back takes.
APART_STRETCHES = 5_000

#: One read is worked out at a time in this process. The work is Python under one interpreter
#: lock, so reads side by side cannot finish sooner than one after another; what they did
#: instead was trade that lock on every row the store handed back, each read costing several
#: times its own work, and every one of a page's reads answered only at the end of all of
#: them. In turn, the first is answered in its own time.
#:
#: A read of one item's or one session's work takes turns with the period reads that wait:
#: a card's first figures stand on it, and behind a page of period reads it waited for all
#: of them.
_ONE_AT_A_TIME = Turns()

#: Where `None` is a group of its own and not unknown: work on no item, a session's own run,
#: an item that names no project. Outside these `None` is a value the store does not hold;
#: inside them that is `UNKNOWN`.
_NONE_IS_A_VALUE = frozenset({WORK_ITEM, LAUNCH_CLASS, PROJECT})
_TRACK_LOCATION_DIMENSIONS = frozenset({WORK_ITEM, PROJECT, EXECUTOR, LAUNCH_CLASS})


@dataclass(frozen=True)
class UsageQuery:
    """One request, checked: the period in microseconds since the epoch, and its cuts."""

    start: int
    end: int
    step: str
    utc_offset: int
    group_by: tuple[str, ...] = ()
    #: The values each filtered dimension admits; `None` admits work with none.
    filters: Mapping[str, frozenset[Value]] = field(default_factory=dict)
    compare: bool = False
    #: The space the work is narrowed to, by its key, id or name; `None` reads every space.
    space: str | None = None
    #: Grouped by `context_source`, the skill listing's part is also shared out among its
    #: skills. Those shares overlap the listing's own row and stay separate from the
    #: source groups, including the comparison and any work unplaced by account.
    listing: bool = False
    environment_by_client: bool = False
    #: What an item the `work_item` filter names admits: everything under it too, or itself alone.
    work_item_scope: str = item_usage.TREE_SCOPE

    @property
    def context_index(self) -> int | None:
        """Where the group's key holds a source of context, if it does."""
        return next((i for i, name in enumerate(self.group_by) if name in CONTEXT_DIMENSIONS), None)


def _dimensions(names: Iterable[str], parameter: str) -> list[str]:
    found = list(names)
    for name in found:
        if name not in DIMENSIONS:
            raise UsageQueryError(
                f"{parameter} names no dimension called {name}; the dimensions are "
                + ", ".join(DIMENSIONS)
            )
    if len(set(found)) != len(found):
        raise UsageQueryError(f"{parameter} names a dimension twice")
    return found


def _not_context(dimension: str, parameter: str) -> None:
    if dimension in CONTEXT_DIMENSIONS:
        raise UsageQueryError(f"{parameter} takes no {dimension}: it is a dimension to group by")


def _admitted(values: Sequence[str], dimension: str) -> set[Value]:
    if len(values) > MAX_FILTER_VALUES:
        raise UsageQueryError(f"{dimension} takes at most {MAX_FILTER_VALUES} values")
    for value in values:
        if not value or len(value) > MAX_VALUE_LENGTH:
            raise UsageQueryError(f"{dimension} takes values of 1 to {MAX_VALUE_LENGTH} characters")
        if dimension == ROLE and value not in ROLES:
            raise UsageQueryError(f"role is one of {', '.join(ROLES)}, not {value}")
    return set(values)


def query(
    *,
    start: str,
    end: str,
    step: str = "day",
    utc_offset: int = 0,
    group_by: Sequence[str] = (),
    filters: Mapping[str, Sequence[str]] | None = None,
    none: Sequence[str] = (),
    compare: bool = False,
    space: str | None = None,
    listing: bool = False,
    environment_detail: str | None = None,
    work_item_scope: str | None = None,
) -> UsageQuery:
    """A request checked whole, or a refusal naming the first thing wrong in it; a space the
    store does not hold is refused when the request is read. `listing` asks for each skill's
    share of the skill listing, grouped by `context_source` alone."""

    begins, ends = item_usage.period(start, end, step=step, utc_offset=utc_offset, compare=compare)
    grouped = _dimensions(group_by, "group_by")
    if len(grouped) > MAX_GROUPS:
        raise UsageQueryError(f"group_by takes at most {MAX_GROUPS} dimensions")
    if len(CONTEXT_DIMENSIONS.intersection(grouped)) > 1:
        raise UsageQueryError(f"group_by takes one of {CONTEXT} and {CONTEXT_SOURCE}, not both")
    if listing and grouped != [CONTEXT_SOURCE]:
        raise UsageQueryError(f"listing is read grouped by {CONTEXT_SOURCE} alone")
    if environment_detail is not None and (
        environment_detail != "client" or ENVIRONMENT not in grouped
    ):
        raise UsageQueryError("environment_detail takes client when grouping by environment")
    if work_item_scope not in (None, *_ITEM_SCOPES):
        raise UsageQueryError(f"work_item_scope is one of {', '.join(_ITEM_SCOPES)}")
    admitted: dict[str, set[Value]] = {}
    for dimension, values in (filters or {}).items():
        _dimensions([dimension], "a filter")
        _not_context(dimension, "a filter")
        admitted[dimension] = _admitted(values, dimension)
    for dimension in _dimensions(none, "none"):
        _not_context(dimension, "none")
        admitted.setdefault(dimension, set()).add(None)
    return UsageQuery(
        start=begins,
        end=ends,
        step=step,
        utc_offset=utc_offset,
        group_by=tuple(grouped),
        filters={dimension: frozenset(values) for dimension, values in admitted.items()},
        compare=compare,
        space=space,
        listing=listing,
        environment_by_client=environment_detail == "client",
        work_item_scope=work_item_scope or item_usage.TREE_SCOPE,
    )


def admitted_values(
    conn: sqlite3.Connection, request: UsageQuery
) -> Mapping[str, frozenset[Value]]:
    """The values each filter admits, each item the `work_item` filter names standing for its
    whole tree unless the request takes it alone. An item the store no longer holds stays
    admitted by its id. One statement, however many items stand under the ones named."""

    named = _items_named(request)
    if not named or request.work_item_scope == item_usage.ITEM_SCOPE:
        return request.filters
    under = item_tree.work_tree(conn, named).nodes
    return {**request.filters, WORK_ITEM: request.filters[WORK_ITEM] | under.keys()}


def _items_named(request: UsageQuery) -> list[str]:
    return sorted(item for item in request.filters.get(WORK_ITEM, ()) if isinstance(item, str))


# -- the pass ------------------------------------------------------------------


@dataclass
class Tally:
    """What the parts of some stretches add up to, in whole units."""

    milliseconds: int = 0
    estimated: int = 0
    #: By kind, in `TOKEN_KINDS` order; `None` while no part reported that kind.
    tokens: list[int | None] = field(default_factory=lambda: [None] * KINDS)
    #: Millionths of a dollar; `None` while no part had a price.
    micro_usd: int | None = None
    unpriced: int = 0
    #: A group of what the context held: its time is the stretches', which no source divides,
    #: and it has the context's own figures instead.
    context: bool = False
    #: The records its parts came from; `None` while no part had records of its own.
    calls: int | None = None
    appended: int = 0
    estimated_tokens: int = 0
    #: Whether a part of a turn still running is in it, which a later write can move.
    running: bool = False

    def _spending(self, tokens: Sequence[int | None], micro_usd: int | None, unpriced: int) -> None:
        # A context part holds the same token columns first, followed by its own figures.
        for index in range(KINDS):
            count = tokens[index]
            if count is not None:
                held = self.tokens[index]
                self.tokens[index] = count if held is None else held + count
        if micro_usd is not None:
            self.micro_usd = (self.micro_usd or 0) + micro_usd
        self.unpriced += unpriced

    def _details(self, calls: int | None, appended: int, estimated: int) -> None:
        if calls is not None:
            self.calls = (self.calls or 0) + calls
        self.appended += appended
        self.estimated_tokens += estimated

    def add(self, part: _Part | Tally) -> None:
        self.milliseconds += part.milliseconds
        self.estimated += part.estimated
        self._spending(part.tokens, part.micro_usd, part.unpriced)

    def add_context(self, figures: context_parts.Figures) -> None:
        cost = figures[context_parts.MICROS]
        self._spending(figures, cost, 0 if cost is not None else context_parts.priced(figures))
        self._details(
            figures[context_parts.CALLS],
            figures[context_parts.APPENDED] or 0,
            figures[context_parts.ESTIMATED] or 0,
        )

    def join(self, other: Tally) -> None:
        """Add another tally's figures to this one's, as if its parts had been added here."""

        self.add(other)
        self._details(other.calls, other.appended, other.estimated_tokens)
        self.running = self.running or other.running

    def priced(self) -> int:
        """Its tokens of the priced kinds: `reasoning` is part of `output`."""

        return context_parts.priced(self.tokens)

    def measures(self) -> dict:
        spent = {
            "tokens": {
                kind: self.tokens[index] for index, (kind, _) in enumerate(item_usage.TOKEN_KINDS)
            },
            "estimated_api_cost_usd": (
                None if self.micro_usd is None else self.micro_usd / _SECOND
            ),
            "unpriced_tokens": self.unpriced,
        }
        if self.context:
            return {
                "agent_seconds": None,
                "estimated_seconds": None,
                "quality": None,
                **spent,
                **self.context_measures(),
                "running": self.running,
            }
        return {
            "agent_seconds": self.milliseconds / _MILLISECOND,
            "estimated_seconds": self.estimated / _MILLISECOND,
            "quality": item_usage.quality(self.milliseconds - self.estimated, self.estimated),
            **spent,
        }

    def context_measures(self) -> dict:
        """The context's own figures: records, appended and estimated tokens, and the basis."""

        return {
            "calls": self.calls,
            "appended_tokens": self.appended,
            "estimated_tokens": self.estimated_tokens,
            "attribution": attribution(self.priced(), self.estimated_tokens),
        }


def attribution(tokens: int, estimated: int) -> str | None:
    """How a context group's tokens were attributed: `measured` when none was estimated,
    `estimated` when all were, `mixed` between, and `None` with no tokens."""

    if tokens <= 0:
        return None
    if estimated <= 0:
        return MEASURED
    return ESTIMATED if estimated >= tokens else MIXED


MEASURED = "measured"
ESTIMATED = "estimated"
MIXED = "mixed"


class _Part(NamedTuple):
    """What one stretch spends between two moments, in whole units."""

    milliseconds: int
    estimated: int
    tokens: Sequence[int | None]
    micro_usd: int | None
    unpriced: int


def _bounds(request: UsageQuery) -> tuple[list[int], int]:
    """Every moment the stretches are cut at, and which interval is the period's first step.

    With a comparison the interval before the period's first is the preceding period
    of equal length, read whole.
    """

    length, shift = STEPS[request.step] * _SECOND, request.utc_offset * 60 * _SECOND
    edges = [request.start]
    edge = ((request.start + shift) // length + 1) * length - shift
    while edge < request.end:
        edges.append(edge)
        edge += length
    edges.append(request.end)
    if not request.compare:
        return edges, 0
    return [2 * request.start - request.end, *edges], 1


def _intervals(started: int, ended: int, bounds: Sequence[int]) -> range:
    """The intervals a stretch spends time in; one with no length, the one holding it."""

    last = len(bounds) - 1
    first = max(bisect.bisect_right(bounds, started) - 1, 0)
    if ended == started:
        return range(first, first + 1) if bounds[0] <= started < bounds[-1] else range(0)
    return range(first, min(bisect.bisect_left(bounds, ended), last))


def _spent(total: int, moment: int, started: int, ended: int) -> int:
    """How much of a stretch's whole count it has spent by this moment, rounded half up.

    Exact: the share of its time is a ratio of whole microseconds, and the rounding is
    done on integers. A stretch with no length has spent nothing up to its moment and
    everything after it.
    """

    if moment <= started:
        return 0
    if moment >= ended:
        return total
    length = ended - started
    return (2 * total * (moment - started) + length) // (2 * length)


def _counts_at(
    totals: Sequence[int | None], moment: int, started: int, ended: int, *, tokens_at: int | None
) -> list[int]:
    """Spend reasoning as output arrives. A cut with no new output spends no reasoning."""

    counts = [_spent(total or 0, moment, started, ended) for total in totals]
    if tokens_at is not None:
        output = totals[tokens_at + OUTPUT]
        reasoning = totals[tokens_at + REASONING]
        if output and reasoning and reasoning <= output:
            counts[tokens_at + REASONING] = _spent(reasoning, counts[tokens_at + OUTPUT], 0, output)
    return counts


def _cut(
    totals: Sequence[int | None],
    started: int,
    ended: int,
    bounds: Sequence[int],
    *,
    tokens_at: int | None,
) -> list[tuple[int, list[int | None]]]:
    """What a stretch's whole counts spend in each interval it falls in, by time: a count
    `None` stays `None`."""

    intervals = _intervals(started, ended, bounds)
    if not intervals:
        return []
    if (
        len(intervals) == 1
        and bounds[intervals.start] <= started
        and ended <= bounds[intervals.stop]
    ):
        return [(intervals.start, list(totals))]
    found = []
    low = _counts_at(totals, bounds[intervals.start], started, ended, tokens_at=tokens_at)
    for interval in intervals:
        high = _counts_at(totals, bounds[interval + 1], started, ended, tokens_at=tokens_at)
        share = [None if total is None else high[i] - low[i] for i, total in enumerate(totals)]
        found.append((interval, share))
        low = high
    return found


def segment_work_milliseconds(
    started_at: str, ended_at: str, seconds: float, start: int, end: int
) -> int:
    """The period share of one ledger segment, using the same rounding as the summary."""

    totals = [item_usage.whole_units(seconds * _MILLISECOND)]
    parts = _cut(totals, _stored(started_at), _stored(ended_at), (start, end), tokens_at=None)
    return int(parts[0][1][0] or 0) if parts else 0


def _parts(row: Sequence, bounds: Sequence[int]) -> list[tuple[int, _Part]]:
    """What a stretch spends in each interval it falls in."""

    started, ended = _stored(str(row[_STARTED])), _stored(str(row[_ENDED]))
    milliseconds = item_usage.whole_units(float(row[_SECONDS]) * _MILLISECOND)
    estimated = milliseconds if row[_QUALITY] == "estimated" else 0
    cost = row[_COST]
    micro_usd = None if cost is None else item_usage.whole_units(float(cost) * _SECOND)
    tokens: list[int | None] = [
        None if count is None else int(count) for count in row[_FIRST_TOKEN:_ORGANIZATION]
    ]
    totals = [milliseconds, estimated, micro_usd, *tokens]
    parts = []
    for interval, share in _cut(totals, started, ended, bounds, tokens_at=3):
        spent_tokens = share[3:]
        parts.append(
            (
                interval,
                _Part(
                    milliseconds=int(share[0] or 0),
                    estimated=int(share[1] or 0),
                    tokens=spent_tokens,
                    micro_usd=share[2],
                    unpriced=0 if micro_usd is not None else context_parts.priced(spent_tokens),
                ),
            )
        )
    return parts


def _source_edge(
    parts: Sequence[context_parts.Part],
    totals: Sequence[int],
    moment: int,
    started: int,
    ended: int,
) -> list[context_parts.Figures]:
    """Each source's cumulative share of the stretch's rounded spend at one moment.

    Split the budget between the last source and the prefix before it, then repeat
    on that prefix. One more unit can only raise a prefix by zero or one, so neither
    side loses units as time advances. Rounding each prefix independently by time
    could give a source a negative share between two moments.
    """

    if moment >= ended and moment > started:
        return [part.figures for part in parts]
    whole = list(totals)
    budget = _counts_at(totals, moment, started, ended, tokens_at=0)
    # Split two disjoint counts so a source can only gain reasoning along with output.
    # A missing output count provides no basis for splitting it.
    nested = totals[REASONING] > 0 and all(
        (part.figures[REASONING] or 0) <= (part.figures[OUTPUT] or 0) for part in parts
    )
    if nested:
        whole[OUTPUT] -= whole[REASONING]
        budget[OUTPUT] -= budget[REASONING]
    shares = []
    for part in reversed(parts):
        figures: context_parts.Figures = []
        for index, value in enumerate(part.figures):
            if nested and index == OUTPUT and value is not None:
                value -= part.figures[REASONING] or 0
            if not value:
                figures.append(value)
                continue
            prefix = whole[index] - value
            prior = _spent(prefix, budget[index], 0, whole[index])
            figures.append(budget[index] - prior)
            whole[index], budget[index] = prefix, prior
        if nested and (reasoning := figures[REASONING]):
            figures[OUTPUT] = (figures[OUTPUT] or 0) + reasoning
        # An estimate is a subset of this source's tokens. Its progress follows
        # those tokens, excluding reasoning already counted in output.
        estimated = part.figures[context_parts.ESTIMATED]
        if estimated:
            figures[context_parts.ESTIMATED] = _spent(
                estimated, context_parts.priced(figures), 0, context_parts.priced(part.figures)
            )
        shares.append(figures)
    shares.reverse()
    return shares


def _whole_interval(started: int, ended: int, bounds: Sequence[int], intervals: range) -> bool:
    return (
        len(intervals) == 1
        and bounds[intervals.start] <= started
        and ended <= bounds[intervals.stop]
    )


def _context_totals(row: Sequence) -> tuple[int | None, ...]:
    cost = row[_COST]
    micro_usd = None if cost is None else item_usage.whole_units(float(cost) * _SECOND)
    return (*row[_FIRST_TOKEN:_ORGANIZATION], micro_usd)


def _whole_stretches(
    batch: Sequence[tuple[Sequence, bool]], bounds: Sequence[int]
) -> dict[int, context_parts.Whole]:
    """Only for a single context dimension: within a step the destination then depends
    on placement and running state alone. Crossed dimensions keep each stretch separate."""
    whole = {}
    for row, placed in batch:
        started, ended = _stored(str(row[_STARTED])), _stored(str(row[_ENDED]))
        intervals = _intervals(started, ended, bounds)
        if _whole_interval(started, ended, bounds, intervals):
            whole[int(row[_SEGMENT])] = context_parts.Whole(
                intervals.start, placed, bool(row[_PROVISIONAL]), _context_totals(row)
            )
    return whole


def _context_parts(
    row: Sequence,
    stored: context_parts.Stored,
    bounds: Sequence[int],
) -> list[list[context_parts.Part]]:
    """What each part of a stretch's context spends in each interval `_parts` gives it, in
    the same order.

    The parts are cut as their stretch is, in whole units, and so that in every interval they
    add up to what the stretch spends there exactly: what a part spends between two moments
    is what the parts up to it have spent by them, less what those before it have.
    """

    segment = int(row[_SEGMENT])
    combined = stored.combined.get(segment)
    if combined is not None:
        return [combined]
    started, ended = _stored(str(row[_STARTED])), _stored(str(row[_ENDED]))
    expected = _context_totals(row)
    parts = stored.whole(segment, expected[:-1], expected[-1])
    intervals = _intervals(started, ended, bounds)
    # Almost every stretch fits in one step. Its whole parts already sum to the
    # stretch, so no cumulative rounding or second subtraction is necessary.
    if _whole_interval(started, ended, bounds, intervals):
        return [parts]

    totals = [
        sum(part.figures[index] or 0 for part in parts) for index in range(context_parts.FIGURES)
    ]
    before = _source_edge(parts, totals, bounds[intervals.start], started, ended)
    found = []
    for interval in intervals:
        after = _source_edge(parts, totals, bounds[interval + 1], started, ended)
        cut = []
        for part, low, high in zip(parts, before, after, strict=True):
            figures = [
                None if value is None else value - int(earlier or 0)
                for value, earlier in zip(high, low, strict=True)
            ]
            cut.append(context_parts.Part(part.source, figures))
        found.append(cut)
        before = after
    return found


#: The value of a skill's share of the listing among the groups returned by `tallies`: this and
#: the skill's name, or this alone for a version no share was kept for. No class has a `:`, so
#: no source's value starts with it.
LISTED = "listing:"


def source_value(klass: str, subject: str | None) -> str:
    """A source's value: its class, a slash and its subject, or its class and a slash where the
    store holds no word for its subject. No class has a slash, so the first one splits it."""

    return f"{klass}/{subject or ''}"


def source_of(value: str) -> tuple[str, str | None]:
    """The class and subject a `source_value` names."""

    klass, _, subject = value.partition("/")
    return klass, subject or None


def _stored(text: str) -> int:
    """A moment as the usage rows store it, in microseconds since the epoch."""

    return item_usage.micro(utc.parse(text))


def stored_bound(micro: int, *, up: bool) -> str:
    """A moment in the stored form, to the millisecond, rounded the way that widens a range."""

    milliseconds = -(-micro // _MILLISECOND) if up else micro // _MILLISECOND
    moment = item_usage.EPOCH + dt.timedelta(milliseconds=milliseconds)
    return utc.milliseconds(moment)


def scoped_runs(
    conn: sqlite3.Connection,
    *,
    start: float,
    end: float,
    project: str | None = None,
    space: str | None = None,
) -> set:
    """The runs, as `(session, agent)`, with work between `start` and `end` (seconds since the
    epoch) that this read narrows to `project` and to `space`: each stretch a filter by the
    project admits (`_ProjectReads.admits`), on an item that names it or on no item in a place
    of it, and that the space holds (`_in_space`). With neither, every run with work in the
    period; a space the store does not hold is refused (`UsageQueryError`)."""

    rows = conn.execute(
        SEGMENTS,
        (
            stored_bound(round(end * _SECOND), up=True),
            stored_bound(round(start * _SECOND), up=False),
        ),
    ).fetchall()
    listing = project_registry.read_registry()
    reads = _ProjectReads(conn, rows, listing)
    admitted = None if project is None else frozenset({project})
    tests: list[Callable[[Sequence], bool]] = []
    if admitted is not None:
        tests.append(lambda row: reads.admits(row, admitted))
    if space is not None:
        tests.append(_in_space(conn, space, admitted, listing, reads))
    return {
        (str(row[_SESSION]), str(row[_AGENT]))
        for row in rows
        if all(admits(row) for admits in tests)
    }


@dataclass
class _Window:
    """What one period adds up to, in total and by group."""

    total: Tally = field(default_factory=Tally)
    groups: dict[tuple[Value, ...], Tally] = field(default_factory=dict)
    combinations: dict[tuple[Value, ...], set[frozenset[str]]] = field(default_factory=dict)
    unpriced_models: set[str] = field(default_factory=set)
    #: What the requests made while each skill ran spent, read beside the context's parts
    #: and added to none of the figures above (`skill_windows`).
    skills: dict[str | None, skill_windows.Window] = field(default_factory=dict)


def _with_seats(
    conn: sqlite3.Connection, rows: Sequence[Sequence]
) -> tuple[list[Sequence], dict[str, dict]]:
    """The rows, each with its seat's value added, and what each value names.

    The value is the key of the quota account the stretch was spent on
    (`accounts.Account.key`), so neither an account in two organizations nor one weekly
    reset in two is one group; where no sample names the account, the stretch's
    organization and a slash (`accounts.unknown_key`); `None`, unknown, where the
    organization is not known either. All rows are resolved in one pass over the samples
    (`seats.seats_of_segments`).
    """

    found = seats.seats_of_segments(
        conn,
        [
            seats.Segment(
                str(row[_SESSION]), row[_ORGANIZATION], str(row[_STARTED]), str(row[_ENDED])
            )
            for row in rows
        ],
    )
    named: dict[str, dict] = {}
    seated: list[Sequence] = []
    for row, seat in zip(rows, found, strict=True):
        value = None
        if seat.account is not None:
            value = seat.account.key
            if value not in named:
                named[value] = {
                    "organization": seat.account.organization,
                    "account_uuid": seat.account.account_uuid,
                    "weekly_reset": seat.account.weekly_reset,
                    "shared": seat.account.shared,
                }
        elif row[_ORGANIZATION] is not None:
            value = accounts.unknown_key(str(row[_ORGANIZATION]))
            named.setdefault(value, {**_UNNAMED[SEAT], "organization": str(row[_ORGANIZATION])})
        seated.append((*row, value) if len(row) == _SEAT else (*row[:_SEAT], value, row[_CLIENT]))
    return seated, named


class _ProjectReads:
    """The project dimension of the period's rows.

    An item's projects are the ones it names (`planning.item_projects`), read for every
    item of the period in one walk; a goal's or stage's are those of the tasks under it.
    Work on no item is the project of the place its session stands, as every reader of a
    session's place has it. A Codex thread with no session row, or whose row names no
    folder, stands in the folder its rollout names, which its run keeps.
    """

    def __init__(
        self,
        conn: sqlite3.Connection,
        rows: Sequence[Sequence],
        listing: project_registry.RegistryResult,
    ) -> None:
        self._items = item_projects.ids_of_items(
            conn, (str(row[_ITEM]) for row in rows if row[_ITEM_HELD] is not None)
        )
        cardless = [row for row in rows if row[_ITEM] is None]
        folders: dict[str, str] = {}
        for row in cardless:
            if row[_FOLDER]:
                folders.setdefault(str(row[_SESSION]), str(row[_FOLDER]))
        self._places = {
            session: None if place is None else str(place["project_id"])
            for session, place in sessions.session_places(
                conn, (str(row[_SESSION]) for row in cardless), listing, folders
            ).items()
        }

    def of(self, row: Sequence) -> frozenset[str] | None:
        """The projects a stretch's work is counted to, `None` when that is unknown: its
        item is gone, or work on no item stands under no root or the registry is unread."""

        if row[_ITEM] is not None:
            return None if row[_ITEM_HELD] is None else self._items[str(row[_ITEM])]
        place = self._places.get(row[_SESSION])
        return None if place is None else frozenset((place,))

    def value(self, row: Sequence) -> Value:
        """The group a stretch stands in: its one project, `SEVERAL`, none, or unknown."""

        held = self.of(row)
        if held is None:
            return item_usage.UNKNOWN
        if len(held) > 1:
            return item_usage.SEVERAL
        return next(iter(held), None)

    def admits(self, row: Sequence, admitted: frozenset[Value]) -> bool:
        """Whether a filter admits the stretch: it names one of the projects admitted, or,
        with `none`, it names none. Work whose project is unknown is never admitted."""

        held = self.of(row)
        if held is None:
            return False
        return not held.isdisjoint(admitted) if held else None in admitted


def _model_name(row: Sequence) -> str | None:
    return item_usage.model_name(row[_MODEL])


def _readers(
    project_reads: _ProjectReads | None, needed: set[str]
) -> dict[str, Callable[[Sequence], Value]]:
    """How each needed dimension's value is read off a row."""

    readers: dict[str, Callable[[Sequence], Value]] = {}
    for dimension in needed:
        if dimension in _COLUMN_OF:
            readers[dimension] = operator.itemgetter(_COLUMN_OF[dimension])
    if MODEL in needed:
        readers[MODEL] = _model_name
    if LAUNCH_CLASS in needed:
        readers[LAUNCH_CLASS] = _launch_class
    if ROLE in needed:
        readers[ROLE] = _role
    if project_reads is not None:
        readers[PROJECT] = project_reads.value
    for dimension in CONTEXT_DIMENSIONS & needed:
        # A stretch has no one value here: each of its parts takes the place (`_context_parts`).
        readers[dimension] = _no_value
    return readers


def _no_value(_row: Sequence) -> Value:
    return None


def _is_client_environment(value: Value) -> bool:
    return (
        isinstance(value, str)
        and value.startswith(_CLIENT_ENVIRONMENT)
        and ":" in value[len(_CLIENT_ENVIRONMENT) :]
    )


def _environment_key_part(value: object, *, safe: str = "") -> str:
    if isinstance(value, str) and value and not value.isspace() and value.isprintable():
        return quote(value, safe=safe)
    return ""


def _client_environment(row: Sequence) -> str | None:
    """The recorded pair, with the delimiter reserved in the client and WSL syntax intact."""

    client = _environment_key_part(row[_CLIENT])
    surface = _environment_key_part(row[_ENVIRONMENT], safe=":@")
    if client or surface:
        key = f"{_CLIENT_ENVIRONMENT}{client}:{surface}"
        if len(key) <= MAX_VALUE_LENGTH:
            return key
    return None


def _named_work(filters: Mapping[str, frozenset[Value]]) -> tuple[str, tuple[str, ...]]:
    """SQL that keeps the stretches of the items and sessions the filters admit, and its values.

    `_filters` admits the same rows. Here they are found by index, so a read of one item's
    work costs what that work is and not what its period holds.
    """

    clauses, parameters = "", []
    for dimension, column in ((WORK_ITEM, "s.work_item_id"), (EXECUTOR, "s.session_id")):
        admitted = filters.get(dimension)
        if admitted is None:
            continue
        named = f"{column} IN (SELECT value FROM json_each(?))"  # noqa: S608 - constant columns
        clauses += f" AND ({named} OR {column} IS NULL)" if None in admitted else f" AND {named}"
        parameters.append(json.dumps(sorted(value for value in admitted if isinstance(value, str))))
    return clauses, tuple(parameters)


def _segment_read(
    filters: Mapping[str, frozenset[Value]], *, client: bool = False, projects: bool = False
) -> str:
    columns = _SEGMENT_COLUMNS.format(folder=_RUN_FOLDER if projects else "NULL")
    if client or any(_is_client_environment(value) for value in filters.get(ENVIRONMENT, ())):
        # The NULL keeps the seat slot at the same offset before the optional client column.
        columns += ", NULL, r.client"
    return columns + _SEGMENT_SOURCE


def _filters(
    readers: Mapping[str, Callable[[Sequence], Value]],
    project_reads: _ProjectReads | None,
    filters: Mapping[str, frozenset[Value]],
) -> list[Callable[[Sequence], bool]]:
    """One test per filtered dimension. A project filter admits an item by any project
    it names, not by its group: an item naming two is admitted by either."""

    def held_in(dimension: str, admitted: frozenset[Value]) -> Callable[[Sequence], bool]:
        if dimension == PROJECT and project_reads is not None:
            return lambda row: project_reads.admits(row, admitted)
        reader = readers[dimension]
        if dimension == ENVIRONMENT:
            paired = frozenset(value for value in admitted if _is_client_environment(value))
            if paired:
                surfaces = admitted - paired
                return lambda row: reader(row) in surfaces or _client_environment(row) in paired
        return lambda row: reader(row) in admitted

    return [held_in(dimension, admitted) for dimension, admitted in filters.items()]


_TRACK_PLACES = """
WITH selected(id) AS (SELECT value FROM json_each(:runs)),
places(run_id, item) AS (
    SELECT t.run_id, t.work_item_id FROM usage_run_states t JOIN selected s ON s.id = t.run_id
    WHERE t.started_at < :end AND t.ended_at >= :start
    UNION
    SELECT t.run_id, t.work_item_id FROM usage_run_calls t JOIN selected s ON s.id = t.run_id
    WHERE t.started_at < :end AND (t.ended_at >= :start OR t.ended_at IS NULL)
)
SELECT p.item, r.session_id, r.agent_id, r.launch_class, CASE WHEN p.item IS NULL THEN {folder} END,
       i.work_item_id
FROM places p JOIN usage_runs r ON r.id = p.run_id
LEFT JOIN work_items i ON i.work_item_id = p.item
"""

type TrackPlace = tuple[str, str, str | None]


def _track_place(row: Sequence) -> TrackPlace:
    return str(row[_SESSION]), str(row[_AGENT]), row[_ITEM]


def _track_filter_row(place: Sequence) -> Sequence:
    row: list[Any] = [None] * (_CLIENT + 1)
    row[_ITEM], row[_SESSION], row[_AGENT], row[_LAUNCH], row[_FOLDER], row[_ITEM_HELD] = place
    return row


def track_windows(
    conn: sqlite3.Connection, request: UsageQuery, runs: Sequence[int], interval: Interval
) -> dict[TrackPlace, tuple[Interval, ...]]:
    """Where each track's rows pass the usage filters.

    Item, project, executor, and launch class follow the run and its item. Account, model,
    effort, environment, role, and seat may change within a run. Their time is read from the
    same ledger rows as Usage; where no ledger row records them they are unknown, except for
    the run's ordinary role.
    """
    bounds = {
        "start": stored_bound(request.start, up=False),
        "end": stored_bound(request.end, up=True),
    }
    cursor = conn.cursor()
    cursor.row_factory = None
    static = {
        key: values
        for key, values in admitted_values(conn, request).items()
        if key in _TRACK_LOCATION_DIMENSIONS
    }
    dynamic = {key: values for key, values in request.filters.items() if key not in static}
    listing = (
        project_registry.read_registry() if PROJECT in static or request.space is not None else None
    )
    location_sql = _TRACK_PLACES.format(folder=_RUN_FOLDER if listing is not None else "NULL")
    places = [
        _track_filter_row(row)
        for row in cursor.execute(location_sql, {**bounds, "runs": json.dumps(runs)})
    ]
    projects = None if listing is None else _ProjectReads(conn, places, listing)
    location = _filters(_readers(projects, set(static)), projects, static)
    if request.space is not None and listing is not None and projects is not None:
        location.append(_in_space(conn, request.space, static.get(PROJECT), listing, projects))
    eligible = {_track_place(row): row for row in places if all(test(row) for test in location)}
    if not dynamic:
        return dict.fromkeys(eligible, (interval,))

    readers = _filters(_readers(None, set(dynamic)), None, dynamic)
    rows = [
        row
        for row in cursor.execute(_segment_read(dynamic), (bounds["end"], bounds["start"]))
        if _track_place(row) in eligible
    ]
    if SEAT in dynamic:
        rows, _ = _with_seats(conn, rows)

    seen: dict[TrackPlace, list[Interval]] = {}
    matching: dict[TrackPlace, list[Interval]] = {}
    for row in rows:
        key = _track_place(row)
        span = Interval(_stored(row[_STARTED]) // 1000, _stored(row[_ENDED]) // 1000)
        part = span.inside(interval)
        if part is not None:
            seen.setdefault(key, []).append(part)
            if all(test(row) for test in readers):
                matching.setdefault(key, []).append(part)

    windows = {}
    for key, row in eligible.items():
        spans = matching.get(key, [])
        if all(test(row) for test in readers):
            reached = interval.start
            for covered in joined(seen.get(key, ())):
                if reached < covered.start:
                    spans.append(Interval(reached, covered.start))
                reached = covered.end
            if reached < interval.end:
                spans.append(Interval(reached, interval.end))
        windows[key] = tuple(joined(spans))
    return windows


def _executor_background(conn: sqlite3.Connection, request: UsageQuery) -> dict:
    """The background clock, kept alongside the work ledger in the executor report."""
    unknown = sorted(request.filters.keys() - _TRACK_LOCATION_DIMENSIONS)
    if unknown:
        return {"seconds": None, "executors": {}, "unavailable_filters": unknown}

    start = stored_bound(request.start, up=False)
    end = stored_bound(request.end, up=True)
    window = Interval(request.start, request.end)
    parts = conn.execute(
        "SELECT t.run_id, r.session_id, r.agent_id, t.work_item_id, t.started_at, t.ended_at, t.seconds"
        " FROM usage_run_states t JOIN usage_runs r ON r.id = t.run_id"
        " WHERE t.state = ? AND t.started_at < ? AND t.ended_at > ?",
        (BACKGROUND, end, start),
    ).fetchall()
    # The window for track filters is in milliseconds; the reported duration uses the exact request.
    accepted = (
        track_windows(
            conn,
            request,
            list({row[0] for row in parts}),
            Interval(window.start // 1000, -(-window.end // 1000)),
        )
        if request.filters or request.space is not None
        else None
    )
    by_executor: dict[str, float] = {}
    for _run, session, agent, item, begins, finishes, seconds in parts:
        if accepted is not None and not accepted.get((session, agent, item)):
            continue
        span = Interval(_stored(begins), _stored(finishes))
        within = span.inside(window)
        if within is not None:
            spent = seconds * (within.end - within.start) / (span.end - span.start)
            by_executor[session] = by_executor.get(session, 0) + spent
    return {
        "seconds": round(sum(by_executor.values()), 6),
        "executors": {session: round(seconds, 6) for session, seconds in by_executor.items()},
        "unavailable_filters": [],
    }


def _in_space(
    conn: sqlite3.Connection,
    space: str,
    projects: Iterable[Value] | None,
    listing: project_registry.RegistryResult,
    project_reads: _ProjectReads,
) -> Callable[[Sequence], bool]:
    """The test of a space, narrowed by the projects a filter admits: work on an item it
    holds, or on no item in a place of one of its projects."""

    held = space_scope.holding(conn, space, projects, listing)

    def admits(row: Sequence) -> bool:
        if row[_ITEM] is None:
            return held.admits_place(project_reads.of(row))
        return row[_ITEM_HELD] is not None and held.admits_item(str(row[_ITEM]))

    return admits


def _launch_class(row: Sequence) -> Value:
    """How the run was launched, by the item read's rule (`planning.usage.launch_class`)."""

    return item_usage.launch_class(str(row[_AGENT]), row[_LAUNCH])


def _role(row: Sequence) -> Value:
    """Who spent the stretch, by the item read's rule (`planning.usage.role`)."""

    return item_usage.role(str(row[_AGENT]), row[_ADVISOR])


# -- the answer ----------------------------------------------------------------

#: What a value of each labelled dimension carries beside its id when nothing names it.
_UNNAMED: dict[str, dict] = {
    WORK_ITEM: {"reference": None, "title": None, "kind": None},
    PROJECT: {"name": None, "combinations": None},
    EXECUTOR: {"family": "", "opened_in": "", "opened_host": "", "title": None},
    SEAT: {"organization": None, "account_uuid": None, "weekly_reset": None, "shared": False},
}

#: What a session's executor says of it that the answer carries: where it was opened.
_PLACE = ("family", "opened_in", "opened_host")


def _labels(
    conn: sqlite3.Connection,
    dimension: str,
    ids: set[str],
    projects: Sequence[Mapping],
    seat_names: Mapping[str, dict],
) -> dict[str, dict]:
    """What a person already sees for each of these values: an item's number and title,
    a project's name, where a session was opened and the name its client gave it, as
    the live work beside the board names it (`planning.live_sessions.titles`). Only that
    name can change while the figures do not, when a person renames the session; each
    transcript is read once per read, and again only once it has changed."""

    if dimension == WORK_ITEM:
        return item_usage.item_names(conn, ids)
    if dimension == PROJECT:
        return {
            str(project["project_id"]): {"name": project["display_name"]}
            for project in projects
            if project["project_id"] in ids
        }
    if dimension == EXECUTOR:
        named = sorted(ids)
        titles = live_sessions.titles(conn, named)
        return {
            session: {
                **{name: executor[name] for name in _PLACE},
                "title": titles.get(session),
            }
            for session, executor in executors.session_executors(conn, named).items()
        }
    if dimension == SEAT:
        return {value: seat_names[value] for value in ids}
    return {}


def _named(dimension: str, value: Value, labels: Mapping[str, dict]) -> dict:
    return {
        # Work on no item, a session's own launch class, an item naming no project
        # and one naming several are groups of their own.
        **item_usage.value(value, unknown=dimension not in _NONE_IS_A_VALUE),
        **_UNNAMED.get(dimension, {}),
        **(labels.get(value, {}) if isinstance(value, str) else {}),
    }


def named_values(
    conn: sqlite3.Connection, dimension: str, values: Iterable[str | None]
) -> dict[str | None, dict]:
    """Items or sessions as the usage read names them, for another read that groups by them."""

    found = set(values)
    labels = _labels(conn, dimension, {value for value in found if value is not None}, (), {})
    return {value: _named(dimension, value, labels) for value in found}


class _Namer:
    """Turns a group's raw values into the objects the answer carries."""

    def __init__(
        self,
        conn: sqlite3.Connection,
        group_by: Sequence[str],
        windows: Sequence[_Window],
        projects: Sequence[Mapping],
        seat_names: Mapping[str, dict],
    ) -> None:
        self.group_by = group_by
        found: list[set[str]] = [set() for _ in group_by]
        for window in windows:
            for key in window.groups:
                for index, value in enumerate(key):
                    if isinstance(value, str):
                        found[index].add(value)
            for sets in window.combinations.values():
                found[group_by.index(PROJECT)].update(*sets)
        self.labels = [
            _labels(conn, dimension, ids, projects, seat_names) if ids else {}
            for dimension, ids in zip(group_by, found, strict=True)
        ]

    def value(self, index: int, value: Value, sets: Iterable[frozenset[str]]) -> dict:
        dimension = self.group_by[index]
        if dimension == CONTEXT_SOURCE and isinstance(value, str):
            # A subject the store holds no plain word for is unknown; its class still says
            # which group of that class it is.
            klass, subject = source_of(value)
            return {
                **item_usage.value(value if subject is not None else None),
                "class": klass,
                "subject": subject,
            }
        return {
            **_named(dimension, value, self.labels[index]),
            **(self._combinations(index, sets) if value is item_usage.SEVERAL else {}),
        }

    def _combinations(self, index: int, sets: Iterable[frozenset[str]]) -> dict:
        """The sets of projects the group's work names, each by id with its name, in order."""

        labels = self.labels[index]
        return {
            "combinations": [
                [{"id": project, "name": labels.get(project, {}).get("name")} for project in ids]
                for ids in sorted(sorted(held) for held in sets)
            ]
        }

    def group(self, window: _Window, key: tuple[Value, ...]) -> dict:
        sets = window.combinations.get(key, ())
        return {
            self.group_by[index]: self.value(index, value, sets) for index, value in enumerate(key)
        }


def _order(entry: tuple[tuple[Value, ...], Tally]) -> tuple:
    """The most time first, then the most cost, then by value with none and unknown last."""

    key, tally = entry
    return item_usage.ranking(tally.milliseconds, tally.micro_usd, key)


def _rows(window: _Window, namer: _Namer) -> list[dict]:
    return [
        {"group": namer.group(window, key), **tally.measures()}
        for key, tally in sorted(window.groups.items(), key=_order)
    ]


def _total(window: _Window) -> dict:
    return {**window.total.measures(), "unpriced_models": sorted(window.unpriced_models)}


def _unplaced_seats(admitted: frozenset[Value] | None) -> frozenset[Value]:
    """The seats of the work no sample placed on an account, of the organizations of the
    accounts a `seat` filter admits (`accounts.unknown_key`), save one the filter admits
    itself. Empty with no such filter, or one that admits no account."""

    if not admitted:
        return frozenset()
    organizations = {
        value.partition("/")[0]
        for value in admitted
        if isinstance(value, str) and accounts.is_account_key(value)
    }
    return frozenset(accounts.unknown_key(organization) for organization in organizations) - (
        admitted
    )


_MAX_SHARED = 32_768
_PLAIN_SEGMENTS = _segment_read({})


@dataclass
class _Period:
    """Only concurrent HTTP readers of one file and interval share work.

    The queue lock guards membership. The report lock serializes all other
    access, including use of the read-only SQLite version observer.
    """

    path: str
    readers: int = 0
    rows_valid: bool = False
    observer: sqlite3.Connection | None = None
    version: int | None = None
    rows: list[Sequence] | None = None
    projection: str = ""
    cuts: dict[int, tuple[Sequence, list[tuple[int, _Part]]]] = field(default_factory=dict)
    size: int = 0

    def check_snapshot(self, conn: sqlite3.Connection) -> None:
        # data_version is comparable only on the same connection. Sample it
        # around the first real read (BEGIN alone doesn't pin a snapshot).
        self.rows_valid = False
        try:
            if self.observer is None:
                self.observer = sqlite3.connect(
                    file_uri(self.path, "ro"), uri=True, check_same_thread=False, timeout=0
                )
            before = self.observer.execute("PRAGMA data_version").fetchone()[0]
            conn.execute("SELECT 1 FROM sqlite_schema LIMIT 1").fetchone()
            after = self.observer.execute("PRAGMA data_version").fetchone()[0]
        except sqlite3.OperationalError:
            return
        if before == after:
            if before != self.version:
                self.rows = None
                self.version = before
            self.rows_valid = True

    def segments(
        self, cursor: sqlite3.Cursor, sql: str, parameters: tuple[str, str]
    ) -> Iterable[Sequence]:
        if self.rows_valid and self.rows is not None and self.projection == sql:
            yield from self.rows
            return
        cursor.execute(sql, parameters)
        # Keep one projection. A project or client lookup may need extra
        # columns, but must not evict the rows used by the other tiles.
        if not self.rows_valid or (self.rows is not None and sql != _PLAIN_SEGMENTS):
            yield from cursor
            return
        batch: list[Sequence] = []
        for row in cursor:
            yield row
            if len(batch) == _MAX_SHARED:
                yield from cursor
                return
            batch.append(row)
        self.rows, self.projection = batch, sql

    def parts(self, row: Sequence, bounds: Sequence[int]) -> list[tuple[int, _Part]]:
        # Even an unrelated commit invalidates the rows. A cut still applies
        # if every input to _parts agrees on the freshly selected stretch.
        segment = row[_SEGMENT]
        previous = self.cuts.get(segment)
        if previous is not None and (
            previous[0] is row or previous[0][:_ORGANIZATION] == row[:_ORGANIZATION]
        ):
            return previous[1]
        parts = _parts(row, bounds)
        size = 1 + len(parts)
        if self.size + size <= 2 * _MAX_SHARED:
            self.cuts[segment] = row, parts
            self.size += size
        return parts


_QUEUE = threading.Lock()
_PERIODS: dict[tuple[str, int, int, str, int, bool], _Period] = {}


@contextmanager
def _queued(conn: sqlite3.Connection, request: UsageQuery) -> Iterator[_Period | None]:
    databases = conn.execute("PRAGMA database_list").fetchall()
    if len(databases) != 1 or not (path := databases[0][2]):
        yield None
        return
    key = path, request.start, request.end, request.step, request.utc_offset, request.compare
    with _QUEUE:
        period = _PERIODS.setdefault(key, _Period(path))
        period.readers += 1
    try:
        yield period
    finally:
        with _QUEUE:
            period.readers -= 1
            if not period.readers:
                del _PERIODS[key]
                if period.observer is not None:
                    period.observer.close()


def _apart(
    conn: sqlite3.Connection, request: UsageQuery, checkpoint: Callable[[], None] | None
) -> dict | None:
    """The report from a process of its own, or None where it is worked out here.

    The reports of one page then stand in no queue, and what else the server answers does not
    share its processor time with them. A read of one work is short, and stays here to take
    its turn ahead of them.
    """

    if {WORK_ITEM, EXECUTOR} & request.filters.keys():
        return None
    path = workers.store_path(conn)
    if path is None:
        return None
    bounds, _ = _bounds(request)
    held = conn.execute(
        "SELECT COUNT(*) FROM (SELECT 1 FROM usage_segments"
        " WHERE started_at < ? AND ended_at >= ? LIMIT ?)",
        (stored_bound(bounds[-1], up=True), stored_bound(bounds[0], up=False), APART_STRETCHES),
    ).fetchone()[0]
    if held < APART_STRETCHES:
        return None
    parts = workers.WORKERS.map(path, _report, [request], checkpoint=checkpoint)
    return None if parts is None else parts[0]


def _report(conn: sqlite3.Connection, request: UsageQuery) -> dict:
    return _read(conn, request, None, None)


def read(
    conn: sqlite3.Connection,
    request: UsageQuery,
    *,
    checkpoint: Callable[[], None] | None = None,
    share_segments: bool = False,
) -> dict:
    """`share_segments` is for the server's own HTTP connections: a long report is then worked
    out in a process of its own, and short ones over the same period share its stretches."""

    if share_segments:
        apart = _apart(conn, request, checkpoint)
        if apart is not None:
            return apart
    share = (
        share_segments
        and not conn.in_transaction
        and len(request.group_by) == 1
        and request.context_index is None
    )
    period_context = _queued(conn, request) if share else nullcontext()
    with period_context as period, _ONE_AT_A_TIME:
        # A report can lose its reader while waiting behind the previous report.
        if checkpoint is not None:
            checkpoint()
        with read_snapshot(conn):
            if period is not None:
                period.check_snapshot(conn)
            return _read(conn, request, checkpoint, period)


@dataclass
class _Pass:
    """What one pass over the period's stretches added up, before it is named and written."""

    bounds: list[int]
    first: int
    main: _Window
    listing: dict[str | None, Tally]
    earlier: _Window
    #: The work the seat filter leaves out that no sample placed on an account (`unplaced`).
    loose: _Window
    loose_earlier: _Window
    loose_seats: frozenset[Value]
    steps: list[Tally]
    by_step: list[dict[tuple[Value, ...], Tally]]
    projects: Sequence[Mapping]
    seat_names: dict[str, dict]


# Each stretch can have dozens of sources. Keep only a batch of their details
# in memory, and look them up by the indexed stretch ids after applying filters.
_CONTEXT_BATCH = 1024


def _admitted_stretches(
    rows: Iterable[Sequence],
    filters: Sequence[Callable[[Sequence], bool]],
    seats: frozenset[Value] | None,
    loose_seats: frozenset[Value],
) -> Iterable[tuple[Sequence, bool]]:
    for row in rows:
        if filters and not all(admits(row) for admits in filters):
            continue
        seat = row[_SEAT] if seats is not None else None
        placed = seats is None or seat in seats
        if placed or seat in loose_seats:
            yield row, placed


def _with_context(
    conn: sqlite3.Connection,
    rows: Iterable[tuple[Sequence, bool]],
    *,
    context: bool,
    combine: Sequence[int] | None,
    listing: bool,
    checkpoint: Callable[[], None] | None,
) -> Iterable[tuple[Sequence, bool, context_parts.Stored | None, Sequence[tuple]]]:
    for batch in batched(rows, _CONTEXT_BATCH, strict=False):
        if checkpoint is not None:
            checkpoint()
        if not context:
            for row, placed in batch:
                yield row, placed, None, ()
            continue
        segments = [int(row[_SEGMENT]) for row, _ in batch]
        whole = _whole_stretches(batch, combine) if combine and len(batch) > 1 else None
        stored = context_parts.Stored(conn, segments, listing=listing, whole=whole)
        windows = skill_windows.stored(conn, segments)
        for row, placed in batch:
            yield row, placed, stored, windows.get(int(row[_SEGMENT]), ())


type _SkillWeights = tuple[tuple[str, int], ...]


class _ListingShares:
    """The selected period's secondary breakdown, separate from the additive rows."""

    def __init__(self) -> None:
        self._listings: dict[tuple[_SkillWeights, bool], context_parts.Listing] = {}
        self._unknown: Tally | None = None

    def add_stretch(
        self,
        cuts: Sequence[Sequence[context_parts.Part]],
        stored: context_parts.Stored,
        running: bool,
    ) -> None:
        """Allocate once per selected stretch, independently of the chart's step."""
        if not cuts:
            return
        for index, part in enumerate(cuts[0]):
            if part.source.run is None:
                continue
            if len(cuts) > 1:
                figures = [
                    None if value is None else sum(cut[index].figures[kind] or 0 for cut in cuts)
                    for kind, value in enumerate(part.figures)
                ]
                part = context_parts.Part(part.source, figures)
            self._add(part, stored, running)

    def _add(self, part: context_parts.Part, stored: context_parts.Stored, running: bool) -> None:
        chars = stored.skills(part.source)
        if not chars:
            if self._unknown is None:
                self._unknown = Tally(context=True)
            self._unknown.add_context(part.figures)
            self._unknown.running |= running
            return
        # An unpriced token stays unpriced even when the same skill also has a price.
        key = (tuple(chars.items()), part.figures[context_parts.MICROS] is not None)
        listing = self._listings.get(key)
        if listing is None:
            self._listings[key] = listing = context_parts.Listing(chars)
        listing.add(part.figures, running=running)

    def totals(self) -> dict[str | None, Tally]:
        totals: dict[str | None, Tally] = {}
        if self._unknown is not None:
            totals[None] = self._unknown
        for listing in self._listings.values():
            for skill, figures in context_parts.split_listing(listing):
                tally = _group_tally(totals, skill, context=True)
                tally.add_context(figures)
                tally.running |= listing.running
        return totals


def _group_tally[K](groups: dict[K, Tally], key: K, *, context: bool) -> Tally:
    tally = groups.get(key)
    if tally is None:
        groups[key] = tally = Tally(context=context)
    return tally


def _collect(
    conn: sqlite3.Connection,
    request: UsageQuery,
    checkpoint: Callable[[], None] | None = None,
    *,
    series: bool = True,
    period: _Period | None = None,
) -> _Pass:
    # A traceback can keep a half-read stream and its snapshot alive after an error.
    with closing(conn.cursor()) as cursor:
        cursor.row_factory = None
        return _collect_segments(cursor, request, checkpoint, series=series, period=period)


def _collect_segments(
    cursor: sqlite3.Cursor,
    request: UsageQuery,
    checkpoint: Callable[[], None] | None,
    *,
    series: bool,
    period: _Period | None,
) -> _Pass:
    conn = cursor.connection
    # A totals-only read has no comparison or graph. The ends of the selected
    # period still cut partial stretches exactly as they do in a series.
    bounds, first = _bounds(request) if series else ([request.start, request.end], 0)
    needed = {*request.group_by, *request.filters}
    needs_projects = PROJECT in needed or request.space is not None
    # Stored to the millisecond: rounded outward, the range holds every stretch that can
    # spend time inside, and `_parts` decides exactly.
    sql = _segment_read(
        request.filters, client=request.environment_by_client, projects=needs_projects
    )
    parameters = stored_bound(bounds[-1], up=True), stored_bound(bounds[0], up=False)
    values = admitted_values(conn, request)
    rows: Iterable[Sequence]
    if period is None:
        named, chosen = _named_work(values)
        rows = cursor.execute(sql + named, (*parameters, *chosen))
    else:
        # The reports that share these rows filter them each in its own way.
        rows = period.segments(cursor, sql, parameters)
    seat_names: dict[str, dict] = {}
    listing = project_registry.read_registry() if needs_projects else None
    projects = [] if listing is None else listing["projects"]
    # Only dimensions that need a preliminary pass keep every segment in memory.
    project_reads = None
    if SEAT in needed or listing is not None:
        batch: Sequence[Sequence] = list(rows)
        if SEAT in needed:
            batch, seat_names = _with_seats(conn, batch)
        if listing is not None:
            project_reads = _ProjectReads(conn, batch, listing)
        rows = batch
    readers = _readers(project_reads, needed)
    grouping = [
        _client_environment
        if dimension == ENVIRONMENT and request.environment_by_client
        else readers[dimension]
        for dimension in request.group_by
    ]
    filters = _filters(
        readers,
        project_reads,
        {dimension: admitted for dimension, admitted in values.items() if dimension != SEAT},
    )
    if request.space is not None and listing is not None and project_reads is not None:
        filters.append(
            _in_space(
                conn, str(request.space), request.filters.get(PROJECT), listing, project_reads
            )
        )
    seat_admits = request.filters.get(SEAT)
    loose_seats = _unplaced_seats(seat_admits)
    split = request.context_index
    admitted = _admitted_stretches(rows, filters, seat_admits, loose_seats)
    shares = _ListingShares()
    main, earlier = _Window(), _Window()
    loose, loose_earlier = _Window(), _Window()
    steps = [Tally() for _ in range(len(bounds) - 1 - first)]
    by_step: list[dict[tuple[Value, ...], Tally]] = [{} for _ in steps]
    for row, placed, stored, windows in _with_context(
        conn,
        admitted,
        context=split is not None,
        combine=bounds if len(grouping) == 1 else None,
        listing=request.listing,
        checkpoint=checkpoint,
    ):
        parts = _parts(row, bounds) if period is None else period.parts(row, bounds)
        if not parts:
            continue
        key = tuple(reader(row) for reader in grouping)
        cuts = _context_parts(row, stored, bounds) if stored is not None else None
        held = (
            project_reads.of(row)
            if project_reads is not None and item_usage.SEVERAL in key
            else None
        )
        if windows and placed:
            _add_windows(row, windows, bounds, first, main, earlier)
        # Only a group of what the context held says its turn is still running.
        running = cuts is not None and bool(row[_PROVISIONAL])
        if request.listing and placed and cuts and stored is not None:
            # The comparison occupies at most one interval, before the first step.
            shares.add_stretch(cuts[1:] if parts[0][0] < first else cuts, stored, running)
        unpriced_model = (
            _model_name(row)
            if row[_COST] is None and any(row[_FIRST_TOKEN:_ORGANIZATION])
            else None
        )
        for at, (interval, part) in enumerate(parts):
            if placed:
                window = earlier if interval < first else main
            else:
                window = loose_earlier if interval < first else loose
            window.total.add(part)
            if unpriced_model is not None:
                window.unpriced_models.add(unpriced_model)
            step = None
            if placed and interval >= first:
                steps[interval - first].add(part)
                if key:
                    step = by_step[interval - first]
            if cuts is None or split is None:
                if held:
                    window.combinations.setdefault(key, set()).add(held)
                _group_tally(window.groups, key, context=False).add(part)
                if step is not None:
                    _group_tally(step, key, context=False).add(part)
                continue
            # Add a source once, to the step when it has one.
            groups = step if step is not None else window.groups
            for entry in cuts[at]:
                source = entry.source
                value = (
                    source.klass
                    if request.group_by[split] == CONTEXT
                    else source_value(source.klass, source.subject)
                )
                group = (value,) if len(key) == 1 else (*key[:split], value, *key[split + 1 :])
                if held:
                    window.combinations.setdefault(group, set()).add(held)
                _group_tally(groups, group, context=True).add_context(entry.figures)
                if running:
                    # The running marker belongs to the source for the period only.
                    _group_tally(window.groups, group, context=True).running = True
    if split is not None:
        for groups in by_step:
            for key, tally in groups.items():
                _group_tally(main.groups, key, context=True).join(tally)
    return _Pass(
        bounds=bounds,
        first=first,
        main=main,
        listing=shares.totals(),
        earlier=earlier,
        loose=loose,
        loose_earlier=loose_earlier,
        loose_seats=loose_seats,
        steps=steps,
        by_step=by_step,
        projects=projects,
        seat_names=seat_names,
    )


def _add_windows(
    row: Sequence,
    windows: Iterable[tuple[str | None, skill_windows.Figures]],
    bounds: Sequence[int],
    first: int,
    main: _Window,
    earlier: _Window,
) -> None:
    """A stretch's skill windows, each cut by time as the stretch is, to the period's skills."""

    started, ended = _stored(str(row[_STARTED])), _stored(str(row[_ENDED]))
    for skill, figures in windows:
        for interval, share in _cut(figures, started, ended, bounds, tokens_at=0):
            into = earlier if interval < first else main
            if skill not in into.skills:
                into.skills[skill] = skill_windows.Window()
            into.skills[skill].add(share)


def tallies(
    conn: sqlite3.Connection, request: UsageQuery
) -> tuple[Tally, dict[tuple[Value, ...], Tally], dict[str | None, skill_windows.Window]]:
    """What the period's work added up to, in total, by group and, grouped by what the context
    held, in each skill's window, before anything names it: the figures `read` publishes, for a
    read that writes them its own way (`context`)."""

    one_work = bool({WORK_ITEM, EXECUTOR} & request.filters.keys())
    with _ONE_AT_A_TIME.turn(ahead=one_work), read_snapshot(conn):
        found = _collect(conn, request, series=False)
    for skill, tally in found.listing.items():
        found.main.groups[(LISTED + (skill or ""),)] = tally
    return found.main.total, found.main.groups, found.main.skills


def _listing_lines(listed: Mapping[str | None, Tally]) -> list[dict]:
    """The skills' shares of the listing, the most tokens first, as the context read ranks
    them, each with its share of the listing's tokens to four places."""

    whole = sum(tally.priced() for tally in listed.values())
    ranked = sorted(
        listed.items(),
        key=lambda entry: (
            -entry[1].priced(),
            -(entry[1].micro_usd or 0),
            entry[0] is None,
            entry[0] or "",
        ),
    )
    return [
        {
            "skill": skill,
            "share": round(tally.priced() / whole, 4) if whole else None,
            **tally.measures(),
        }
        for skill, tally in ranked
    ]


def _trees(conn: sqlite3.Connection, window: _Window) -> list[dict]:
    """The goals and stages with no row of their own over the items that have one, each with
    the time of the rows under it, the most first: a filter takes such a goal with its
    subtasks, so a reader that offers the rows alone cannot offer it."""

    spent = {
        key[0]: tally.milliseconds
        for key, tally in window.groups.items()
        if isinstance(key[0], str)
    }
    above: Counter[str] = Counter()
    for item, parent in conn.execute(
        "WITH RECURSIVE climb(item, id) AS (SELECT value, value FROM json_each(?)"
        " UNION SELECT c.item, w.parent_id FROM climb c JOIN work_items w ON w.work_item_id = c.id"
        " WHERE w.parent_id IS NOT NULL) SELECT item, id FROM climb WHERE id != item",
        (json.dumps(sorted(spent)),),
    ):
        if parent not in spent:
            above[parent] += spent[item]
    values = named_values(conn, WORK_ITEM, above)
    return [
        {"item": values[item], "agent_seconds": milliseconds / 1000}
        for item, milliseconds in sorted(above.items(), key=lambda one: (-one[1], one[0]))
    ]


def _read(
    conn: sqlite3.Connection,
    request: UsageQuery,
    checkpoint: Callable[[], None] | None,
    period: _Period | None,
) -> dict:
    found = _collect(conn, request, checkpoint, period=period)
    bounds, first, main, earlier = found.bounds, found.first, found.main, found.earlier
    background = _executor_background(conn, request) if request.group_by == (EXECUTOR,) else None
    if background is not None:
        for session in background["executors"]:
            _group_tally(main.groups, (session,), context=False)
    namer = _Namer(
        conn,
        request.group_by,
        (main, earlier, found.loose, found.loose_earlier),
        found.projects,
        found.seat_names,
    )

    def unplaced(window: _Window) -> dict | None:
        if not found.loose_seats:
            return None
        return {"total": _total(window), "rows": _rows(window, namer)}

    zone = dt.timezone(dt.timedelta(minutes=request.utc_offset))

    def at(moment: int) -> str:
        return item_usage.at(moment, zone)

    last = conn.execute("SELECT MAX(last_at) FROM usage_runs").fetchone()[0]
    answer: dict[str, Any] = {
        "period": {
            "from": at(request.start),
            "to": at(request.end),
            "step": request.step,
            "utc_offset": request.utc_offset,
        },
        "group_by": list(request.group_by),
        "cost_basis": item_usage.COST_BASIS,
        "last_event_at": last,
        "total": _total(main),
        "rows": _rows(main, namer),
        "series": [
            {
                "start": at(bounds[first + index]),
                "end": at(bounds[first + index + 1]),
                **tally.measures(),
                # The step by the same groups as `rows`: by the pair when there are two.
                "groups": [
                    {"group": namer.group(main, key), **group.measures()}
                    for key, group in sorted(found.by_step[index].items(), key=_order)
                ],
            }
            for index, tally in enumerate(found.steps)
        ],
        "unplaced": unplaced(found.loose),
        "comparison": (
            {
                "period": {"from": at(bounds[0]), "to": at(bounds[1])},
                "total": _total(earlier),
                "rows": _rows(earlier, namer),
                "unplaced": unplaced(found.loose_earlier),
            }
            if request.compare
            else None
        ),
    }
    # Only a read by the context carries the windows: an answer by any other dimension keeps
    # the keys it had before them, for a reader whose schema admits no other.
    if request.context_index is not None:
        answer["skill_windows"] = skill_windows.lines(main.skills)
        if answer["comparison"] is not None:
            answer["comparison"]["skill_windows"] = skill_windows.lines(earlier.skills)
        standing = usage_reread.standing(conn)
        answer["reading"] = {"runs_current": standing.current, "runs_waiting": standing.waiting}
    if request.listing:
        answer["listing"] = _listing_lines(found.listing)
    if background is not None:
        answer["background"] = background
    if request.group_by == (WORK_ITEM,):
        answer["trees"] = _trees(conn, main)
    if filtered := _items_named(request):
        # Only items with work of their own in the period have a row, and a goal seldom has:
        # a reader needs the name and the kind of what was filtered to say what the figures cover.
        names = item_usage.item_names(conn, filtered)
        answer["filter_items"] = [
            {**item_usage.value(item), **_UNNAMED[WORK_ITEM], **names.get(item, {})}
            for item in filtered
        ]
    return answer


__all__ = [
    "DIMENSIONS",
    "MAX_GROUPS",
    "MAX_STEPS",
    "SEGMENTS",
    "STEPS",
    "UsageQuery",
    "UsageQueryError",
    "admitted_values",
    "query",
    "read",
    "scoped_runs",
    "stored_bound",
    "tallies",
]
