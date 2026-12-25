"""What work on an item or in a session took: the two reads of the usage rows.

Time is two numbers on purpose. `elapsed_seconds` is the union of the rows: two agents
working one hour side by side on one item took one hour. `agent_seconds` is their sum:
those two spent two. Between items, an overlap is real parallel work, so a session's
items may add up to more than the session's own `elapsed_seconds`; `agent_seconds`
always adds up.

Tokens and cost are sums: a request sits in exactly one row, so what a session's items
and its row with no item add up to is what the session spent. A kind no request reported
reads `null` rather than 0. A model with no known price adds nothing to the cost.
`unpriced_models` lists those models the client could name. Beside every cost,
`unpriced_tokens` counts the tokens of the rows with no cost, so a surface can say so
instead of showing an undercount as the cost. A row holds one model, so that is every
token of a model with no price, but not an unpriced request among priced ones in a row,
whose cost is the sum of the priced ones. The cost is an estimate at public API prices, not a
bill, which is what its name and `cost_basis` say.

A row of a turn still running may yet move to another item (`usage_ledger`), and it is
read as it stands.

An item's read also says who spent it and under which account: its stretches of work by
account in time order, the accounts ranked, and its work by role, launch class and effort.
Each of these adds up to the item's own `agent_seconds` and cost exactly, in thousandths of
a second and millionths of a dollar, as the analytics read's figures do: a part is what the
parts up to it add up to, rounded, less what those before it do. A value the store does not
hold is unknown; the launch class of a session's own run is none, which is not unknown.
Who spent a stretch and how its run was launched follow one rule here, `role` and
`launch_class`, which the analytics read groups by too, so the two put the same rows in
the same groups. Their seconds and costs for a group differ only by where each rounds: this
read adds a line's rows and then rounds, the analytics read rounds each row and then adds.
`docs/connection-contract.md` states the bound.

An item's read counts its `sessions` too: those that spent on it and those that wrote to
it, each once (`read_model.session_ids`). Its quota, the share of each account's week its
rows took, is Quota's figure and not Planning's: a caller that can read Quota hands
`for_item` a `QuotaReader`, and the read carries what it answers for the rows it adds up as
`quota`. Without one the read has no `quota`.

What the work's context held is Analytics' split and not Planning's either, and it is read the
same way: a caller that can read it hands `for_item` and `for_session` a `ContextReader`, and
the read carries what it answers for the same work as `context`. An item's read asks it only in
the scope the split counts an item by, its own work or a goal's or a stage's tree, so the two
always speak of the same work; in another scope `context` is `None`.

A read over a period takes the period's grammar from here (`period`), so every such read
answers and refuses about `from`, `to` and `utc_offset` in the same words.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import re
import sqlite3
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field

from .. import utc
from ..intervals import joined
from ..projects import project_registry
from ..sqlite_snapshot import read_snapshot
from ..telemetry.usage_prices import TOKEN_COLUMNS
from . import chain, mcp_activity, model, read_model

ITEM_SCOPE = "item"
COST_BASIS = (
    "An estimate at public API list prices for each request. A subscription pays differently,"
    " so this is not a bill."
)
#: Each kind of token a read reports, with the column that holds it. Analytics reads
#: the same kinds, so a number means the same thing on a card and on its page.
TOKEN_KINDS = tuple(TOKEN_COLUMNS.items())
#: The kinds a request is priced by: reasoning is part of the output and not added again.
PRICED_COLUMNS = tuple(column for kind, column in TOKEN_KINDS if kind != "reasoning")
#: Who did a stretch's work: the session's own agent, a subagent, or an adviser in its own calls.
MAIN = "main"
SUBAGENT = "subagent"
ADVISOR = "advisor"
ROLES = (MAIN, SUBAGENT, ADVISOR)
_OBSERVED = "observed"
_ESTIMATED = "estimated"
_MIXED = "mixed"
#: What reads the quota of some usage rows: the item's rows in, the `quota` object out.
QuotaReader = Callable[[sqlite3.Connection, Sequence[sqlite3.Row]], dict]
#: What reads what some work's context held: the work, by its item's or its session's id, and
#: its rows in, the `context` object out, or `None` with nothing to split.
ContextReader = Callable[[sqlite3.Connection, str, Sequence[sqlite3.Row]], dict | None]
#: The scope of an item's read that takes in everything under it.
TREE_SCOPE = "tree"


@dataclass
class Tally:
    """What some rows add up to: their seconds, their tokens by kind, their cost and the
    tokens of the rows with no cost."""

    seconds: float = 0.0
    tokens: dict[str, int] = field(default_factory=dict)
    cost: float | None = None
    unpriced: int = 0

    def add(self, row: sqlite3.Row) -> None:
        self.seconds += float(row["seconds"])
        for kind, column in TOKEN_KINDS:
            if row[column] is not None:
                self.tokens[kind] = self.tokens.get(kind, 0) + int(row[column])
        if row["estimated_api_cost_usd"] is not None:
            self.cost = (self.cost or 0.0) + float(row["estimated_api_cost_usd"])
        else:
            self.unpriced += sum(int(row[column] or 0) for column in PRICED_COLUMNS)

    def spent(self) -> dict:
        return {
            "tokens": {kind: self.tokens.get(kind) for kind, _ in TOKEN_KINDS},
            "estimated_api_cost_usd": round(self.cost, 6) if self.cost is not None else None,
            "unpriced_tokens": self.unpriced,
        }


def _elapsed(rows: Iterable[sqlite3.Row]) -> float:
    """The length of the union of these rows' spans."""

    spans = (
        (
            utc.parse(str(row["started_at"])).timestamp(),
            utc.parse(str(row["ended_at"])).timestamp(),
        )
        for row in rows
        if float(row["seconds"]) > 0
    )
    return sum((end - start for start, end in joined(spans)), 0.0)


def _time(rows: Sequence[sqlite3.Row], tally: Tally) -> dict:
    """The two numbers of time. A row's stamps round to the millisecond and its seconds do not."""

    return {
        "elapsed_seconds": round(min(_elapsed(rows), tally.seconds), 3),
        "agent_seconds": round(tally.seconds, 3),
    }


def model_name(value: object) -> str | None:
    """Keep the ledger's missing-model key private and expose only usable names.

    The web contract bounds a name in UTF-16 code units. Truncating could join two models.
    """

    if not isinstance(value, str) or len(value) > 200 or not value.strip() or "\x00" in value:
        return None
    if len(value) > 100 and len(value.encode("utf-16-le")) > 400:
        return None
    return value


def _breakdown(rows: Sequence[sqlite3.Row], name: str) -> list[tuple[object, Tally]]:
    """These rows added up by one column, the most time first."""

    tallies: dict[object, Tally] = {}
    for row in rows:
        key = model_name(row[name]) if name == "model" else row[name]
        tallies.setdefault(key, Tally()).add(row)
    return sorted(tallies.items(), key=lambda entry: -entry[1].seconds)


def _agents(rows: Sequence[sqlite3.Row]) -> list[dict]:
    tallies: dict[tuple[str, str], Tally] = {}
    for row in rows:
        tallies.setdefault((str(row["session_id"]), str(row["agent_id"])), Tally()).add(row)
    return [
        {
            "session_id": session,
            "agent_id": agent or None,
            "seconds": round(tally.seconds, 3),
            **tally.spent(),
        }
        for (session, agent), tally in sorted(tallies.items(), key=lambda e: -e[1].seconds)
    ]


def _summary(rows: Sequence[sqlite3.Row]) -> dict:
    whole = Tally()
    for row in rows:
        whole.add(row)
    estimated = sum(float(row["seconds"]) for row in rows if row["quality"] == _ESTIMATED)
    observed = whole.seconds - estimated
    return {
        **_time(rows, whole),
        **whole.spent(),
        "cost_basis": COST_BASIS,
        "unpriced_models": sorted(
            {
                name
                for row in rows
                if row["estimated_api_cost_usd"] is None
                and (name := model_name(row["model"])) is not None
                and any(row[column] for _, column in TOKEN_KINDS)
            }
        ),
        "agents": _agents(rows),
        "models": [
            {"model": name, "seconds": round(tally.seconds, 3), **tally.spent()}
            for name, tally in _breakdown(rows, "model")
        ],
        "signals": [
            {
                "signal": name,
                "seconds": round(tally.seconds, 3),
                "share": round(tally.seconds / whole.seconds, 4) if whole.seconds else 0.0,
            }
            for name, tally in _breakdown(rows, "signal")
        ],
        "quality": quality(observed, estimated),
        "estimated_seconds": round(estimated, 3),
    }


def spent_by(total: int, moment: int, started: int, ended: int) -> int:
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


def segment_work_milliseconds(
    started_at: str, ended_at: str, seconds: float, start: int, end: int
) -> int:
    """What one usage row spent from `start` up to `end`, in microseconds since the epoch:
    the one cut of a row by time, so parts of a row always add up to it."""

    total = whole_units(seconds * 1000)
    started, ended = stored_micro(started_at), stored_micro(ended_at)
    return spent_by(total, max(start, end), started, ended) - spent_by(total, start, started, ended)


def quality(observed: float, estimated: float) -> str | None:
    """`estimated` time has no liveness record behind it: gaps were only cut at a limit."""

    if estimated <= 0:
        return _OBSERVED if observed > 0 else None
    return _ESTIMATED if observed <= 0 else _MIXED


def whole_units(value: float) -> int:
    """A figure in whole units, rounded half up."""

    return math.floor(value + 0.5)


class _Mark:
    """A value that is no string: one the store does not hold, or several at once."""

    __slots__ = ("_name",)

    def __init__(self, name: str) -> None:
        self._name = name

    def __repr__(self) -> str:
        return self._name


#: A value the store does not hold, where `None` is a value of its own.
UNKNOWN = _Mark("UNKNOWN")
#: More than one value at once, counted as one group of its own rather than to each:
#: the projects of an item that names several.
SEVERAL = _Mark("SEVERAL")
#: A dimension's value as the reads hold it: a string, `None` for none, `UNKNOWN` for
#: one the store does not hold where none is a value of its own, and `SEVERAL`.
Value = str | _Mark | None


def value(held: Value, *, unknown: bool = True) -> dict:
    """A dimension's value as the reads give it: `id`, and `unknown` when the store does not
    hold it. Where none is a value of its own, such as work on no item, `unknown=False` says
    so, and only `UNKNOWN` is unknown. `SEVERAL` has no `id` and is known."""

    return {
        "id": held if isinstance(held, str) else None,
        "unknown": held is UNKNOWN or (held is None and unknown),
    }


def ranking(seconds: float, cost: float | None, values: Iterable[Value]) -> tuple:
    """Where a group stands in a breakdown: the most time first, then the most cost, then by
    value with several, then none and then unknown last."""

    return (
        -seconds,
        -(cost or 0),
        tuple(
            (
                not isinstance(held, str),
                held is None or held is UNKNOWN,
                held is UNKNOWN,
                held if isinstance(held, str) else "",
            )
            for held in values
        ),
    )


def project_names(held: Iterable[frozenset[str]]) -> dict[str, str]:
    """The registry's name of each project these sets name; none when it cannot be read."""

    named: set[str] = set().union(*held)
    if not named:
        return {}
    listing = project_registry.read_registry()
    if listing["status"] != "available":
        return {}
    return {
        str(entry["project_id"]): str(entry["display_name"])
        for entry in listing["projects"]
        if str(entry["project_id"]) in named
    }


def project_group(group: Value, names: dict[str, str], sets: Iterable[frozenset[str]]) -> dict:
    """A group's project as a project group of the Analytics read is written: its `id` and
    `name`, null for none and for several, and for several each set of projects named."""

    return {
        **value(group, unknown=False),
        "name": names.get(group) if isinstance(group, str) else None,
        "combinations": [
            [{"id": project, "name": names.get(project)} for project in projects]
            for projects in sorted(sorted(found) for found in set(sets))
        ]
        if group is SEVERAL
        else None,
    }


def role(agent_id: str, advisor: object) -> str:
    """Who spent a stretch: an adviser's segment is the adviser's in whichever run it is,
    and any other is the session's own agent's on its own run, `agent_id` empty, or a
    subagent's."""

    if advisor:
        return ADVISOR
    return MAIN if agent_id == "" else SUBAGENT


def launch_class(agent_id: str, held: str | None) -> Value:
    """How a stretch's run was launched: none for a session's own run, which no one
    launches, and unknown for a subagent's run that does not say. An adviser's segment has
    its run's, so beside `role` it tells whose adviser it was."""

    if agent_id == "":
        return None
    return UNKNOWN if held is None else held


def _cut(parts: Sequence[float | None], whole: float | None, places: int) -> list[float | None]:
    """These parts at `places` decimals, adding up to `whole` as the read rounds it exactly.

    A part is what the parts up to it add up to, rounded, less what those before it do, so
    each is within one unit of its own figure and the last edge is the whole. A part with no
    figure stays without one.
    """

    if whole is None:
        return [None for _ in parts]
    unit = 10**places
    target = whole_units(round(whole, places) * unit)
    last = max((index for index, part in enumerate(parts) if part is not None), default=-1)
    shares: list[float | None] = []
    reached, before = 0.0, 0
    for index, part in enumerate(parts):
        if part is None:
            shares.append(None)
            continue
        reached += part
        edge = target if index == last else min(whole_units(reached * unit), target)
        shares.append((edge - before) / unit)
        before = edge
    return shares


def _parts(tallies: Sequence[Tally], whole: Tally) -> list[dict]:
    """What each of these tallies spent, cut so that together they are the whole."""

    seconds = _cut([tally.seconds for tally in tallies], whole.seconds, 3)
    costs = _cut([tally.cost for tally in tallies], whole.cost, 6)
    return [
        {
            "seconds": spent_seconds,
            **tally.spent(),
            "estimated_api_cost_usd": cost,
        }
        for tally, spent_seconds, cost in zip(tallies, seconds, costs, strict=True)
    ]


def _ranked(
    rows: Sequence[sqlite3.Row], key: Callable[[sqlite3.Row], tuple]
) -> list[tuple[tuple, Tally]]:
    """These rows added up by `key`, in the order of `ranking`."""

    tallies: dict[tuple, Tally] = {}
    for row in rows:
        tallies.setdefault(key(row), Tally()).add(row)
    return sorted(tallies.items(), key=lambda e: ranking(e[1].seconds, e[1].cost, e[0]))


def _accounts(rows: Sequence[sqlite3.Row], whole: Tally) -> dict:
    """The work by the account it ran under: each stretch of one account in time order, cut
    wherever the next row's account differs, and each account whole with its share.

    Neighbouring stretches differ in account, and an unknown account is a value of its own
    here, so not every stretch after the first is a change of account: one is where a known
    account follows a different known one, with or without unknown stretches between them.
    The read gives the stretches; a reader applies that rule."""

    stretches: list[tuple[str | None, list[sqlite3.Row]]] = []
    for row in rows:
        if stretches and stretches[-1][0] == row["organization"]:
            stretches[-1][1].append(row)
        else:
            stretches.append((row["organization"], [row]))
    tallies = []
    for _, found in stretches:
        tally = Tally()
        for row in found:
            tally.add(row)
        tallies.append(tally)
    ranked = _ranked(rows, lambda row: (row["organization"],))
    shown = round(whole.seconds, 3)
    return {
        "accounts": [
            {
                "account": value(account),
                "share": round(part["seconds"] / shown, 4) if shown else 0.0,
                **part,
            }
            for ((account,), _), part in zip(
                ranked, _parts([tally for _, tally in ranked], whole), strict=True
            )
        ],
        "account_stretches": [
            {
                "account": value(account),
                "started_at": found[0]["started_at"],
                "ended_at": max(str(row["ended_at"]) for row in found),
                **part,
            }
            for (account, found), part in zip(stretches, _parts(tallies, whole), strict=True)
        ],
    }


def _role(row: sqlite3.Row) -> tuple[str, Value, str | None]:
    """Who did a row's work, with the class its run was launched with and the effort the
    row holds, by the rule the analytics read groups `role` and `launch_class` by."""

    agent = str(row["agent_id"])
    return role(agent, row["advisor"]), launch_class(agent, row["launch_class"]), row["effort"]


def _roles(rows: Sequence[sqlite3.Row], whole: Tally) -> list[dict]:
    """The work by role, launch class and effort, ranked."""

    ranked = _ranked(rows, _role)
    return [
        {
            "role": who,
            # None is a class of its own, a session's own run's; unknown is `UNKNOWN`.
            "launch_class": value(launched, unknown=False),
            "effort": value(effort),
            **part,
        }
        for ((who, launched, effort), _), part in zip(
            ranked, _parts([tally for _, tally in ranked], whole), strict=True
        )
    ]


def item_names(conn: sqlite3.Connection, items: Iterable[str]) -> dict[str, dict]:
    """The number, title and kind, as a reader sees it, of items that still exist."""

    return {
        str(row["work_item_id"]): {
            "reference": model.human_id(str(row["key"]), int(row["number"])),
            "title": row["title"],
            "kind": model.outward_kind(row["kind"], row["parent_id"]),
        }
        for row in conn.execute(
            "SELECT i.work_item_id, i.number, i.title, i.kind, i.parent_id, p.key FROM work_items i"
            " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
            " WHERE i.work_item_id IN (SELECT value FROM json_each(?))",
            (json.dumps(sorted(items)),),
        )
    }


def _item_line(item: str | None, names: dict[str, dict], rows: Sequence[sqlite3.Row]) -> dict:
    tally = Tally()
    for row in rows:
        tally.add(row)
    named = names.get(item, {}) if item is not None else {}
    return {
        "work_item_id": item,
        "reference": named.get("reference"),
        "title": named.get("title"),
        **_time(rows, tally),
        **tally.spent(),
    }


def for_item(
    conn: sqlite3.Connection,
    reference: object,
    scope: str | None = None,
    *,
    quota: QuotaReader | None = None,
    context: ContextReader | None = None,
) -> dict:
    """One item's usage, or with `scope` chain or tree its whole chain's, root first; with
    `quota` and `context`, what each answers for the same rows (see the module)."""

    with read_snapshot(conn):
        return _for_item(conn, reference, scope, quota, context)


def _for_item(
    conn: sqlite3.Connection,
    reference: object,
    scope: str | None,
    quota: QuotaReader | None,
    context: ContextReader | None,
) -> dict:
    item = read_model.item_row(conn, reference)
    root = str(item["work_item_id"])
    order = [root]
    if scope is not None and scope != ITEM_SCOPE:
        order.extend(chain.ordered_members(conn, item, scope))
    rows = conn.execute(
        "SELECT s.*, r.launch_class, r.client AS run_client FROM usage_segments s"
        " LEFT JOIN usage_runs r ON r.id = s.run_id"
        " WHERE s.work_item_id IN (SELECT value FROM json_each(?))"
        " ORDER BY s.started_at, s.id",
        (json.dumps(order),),
    ).fetchall()
    names = item_names(conn, order)
    sessions = read_model.session_ids(conn, order)
    by_item: dict[str, list[sqlite3.Row]] = {item: [] for item in order}
    whole = Tally()
    for row in rows:
        by_item[str(row["work_item_id"])].append(row)
        whole.add(row)
    found = {
        "work_item_id": root,
        "reference": names[root]["reference"],
        "title": names[root]["title"],
        "scope": scope or ITEM_SCOPE,
        "sessions": len({session for named in sessions.values() for session in named}),
        **_summary(rows),
        **mcp_activity.for_items(conn, order, rows),
        **_accounts(rows, whole),
        "roles": _roles(rows, whole),
        "by_item": [_item_line(item, names, by_item[item]) for item in order],
    }
    if quota is not None:
        found["quota"] = quota(conn, rows)
    if context is not None:
        # The scope the split counts this item by: a goal's or a stage's tree, any other's own.
        split = TREE_SCOPE if item["kind"] == model.CONTAINER_KIND else ITEM_SCOPE
        found["context"] = (
            context(conn, root, rows) if (scope or ITEM_SCOPE) in {split, TREE_SCOPE} else None
        )
    return found


def for_session(
    conn: sqlite3.Connection, session_id: str, *, context: ContextReader | None = None
) -> dict:
    """One session's usage with its subagents', by item, with what no item took as a line;
    with `context`, what it answers for the same rows."""

    with read_snapshot(conn):
        return _for_session(conn, session_id, context)


def _for_session(conn: sqlite3.Connection, session_id: str, context: ContextReader | None) -> dict:
    rows = conn.execute(
        "SELECT s.*,r.client AS run_client FROM usage_segments s JOIN usage_runs r ON r.id=s.run_id"
        " WHERE s.session_id = ? ORDER BY s.started_at,s.id",
        (session_id,),
    ).fetchall()
    runs = conn.execute(
        "SELECT * FROM usage_runs WHERE session_id = ? ORDER BY agent_id", (session_id,)
    ).fetchall()
    grouped: dict[str | None, list[sqlite3.Row]] = {}
    for row in rows:
        grouped.setdefault(row["work_item_id"], []).append(row)
    names = item_names(conn, [item for item in grouped if item is not None])
    # The time no item took stands last, however much of it there is.
    lines = sorted(
        (_item_line(item, names, found) for item, found in grouped.items()),
        key=lambda line: (line["work_item_id"] is None, -line["agent_seconds"]),
    )
    first = [str(run["first_at"]) for run in runs if run["first_at"]]
    last = [str(run["last_at"]) for run in runs if run["last_at"]]
    found = {
        "session_id": session_id,
        "first_at": min(first) if first else None,
        "last_at": max(last) if last else None,
        **_summary(rows),
        **mcp_activity.for_session(conn, session_id, rows),
        "excluded": _excluded(runs),
        "by_item": lines,
        "runs": [
            {
                "agent_id": str(run["agent_id"]) or None,
                "client": run["client"],
                "status": run["status"],
                "first_at": run["first_at"],
                "last_at": run["last_at"],
                "read_at": run["read_at"],
                "excluded": _excluded((run,)),
            }
            for run in runs
        ],
    }
    if context is not None:
        found["context"] = context(conn, session_id, rows)
    return found


def _excluded(runs: Iterable[sqlite3.Row]) -> dict:
    """The time left out by class, which together with the work is a run's whole span."""

    found = list(runs)
    return {
        name: round(sum(float(run[f"{name}_seconds"]) for run in found), 3)
        for name in ("human", "subagent", "parent", "background", "external", "gap")
    }


# -- the period ----------------------------------------------------------------

#: The length of each step a period is read by, in seconds. A day is always 24 hours at one
#: offset.
STEPS = {"minute": 60, "hour": 3600, "day": 86400}
#: Forty hours by the minute, a hundred days by the hour, or six and a half years by the day.
MAX_STEPS = 2400
#: The furthest any zone is from UTC.
MAX_OFFSET_MINUTES = 14 * 60

_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
#: The moment a period's microseconds count from.
EPOCH = dt.datetime(1970, 1, 1, tzinfo=dt.UTC)
_MICRO = dt.timedelta(microseconds=1)
#: The moments a period and its comparison may lie between: nothing is stored before
#: the first, and a date past the second could not be written at every offset.
_EARLIEST = 0
_LATEST = (dt.datetime(9999, 1, 1, tzinfo=dt.UTC) - EPOCH) // _MICRO


class UsageQueryError(ValueError):
    """A request a usage read cannot answer, saying what in it is wrong."""


def micro(moment: dt.datetime) -> int:
    """A moment in microseconds since the epoch, the unit a period is held in."""

    return (moment - EPOCH) // _MICRO


def stored_micro(text: str) -> int:
    """A moment as the store writes it, in microseconds since the epoch; one with no offset is UTC."""

    moment = utc.parse(text)
    return micro(utc.as_utc(moment))


#: When usage was first counted to an item in this store, as `first`: work begun before
#: it spent more than its rows say.
FIRST_COUNTED = "SELECT MIN(started_at) AS first FROM usage_segments WHERE work_item_id IS NOT NULL"


def counted_whole(begun: str, first: int | None) -> bool:
    """Whether all of an item's work was counted: it began, started or else was created, no
    earlier than usage was first counted to an item (`first`, in microseconds since the
    epoch), or no usage has been counted to an item yet."""

    return first is None or stored_micro(begun) >= first


def at(moment: int, zone: dt.tzinfo) -> str:
    """A moment held in microseconds since the epoch, written as a time in the caller's zone."""

    return (EPOCH + dt.timedelta(microseconds=moment)).astimezone(zone).isoformat()


def _moment(text: str, name: str, zone: dt.tzinfo) -> int:
    """A date as the start of that day in the caller's zone, or a time with its own offset."""

    try:
        if _DATE.fullmatch(text):
            return micro(dt.datetime.combine(dt.date.fromisoformat(text), dt.time(), zone))
        moment = utc.parse(text)
        if moment.tzinfo is None:
            raise UsageQueryError(f"{name} must be a date or a time with its offset")
        return micro(moment)
    except (ValueError, OverflowError) as error:
        if isinstance(error, UsageQueryError):
            raise
        raise UsageQueryError(f"{name} must be a date or a time with its offset") from error


def caller_zone(utc_offset: int) -> dt.timezone:
    """The caller's zone, from its offset from UTC in minutes, or a refusal of the offset."""

    if not -MAX_OFFSET_MINUTES <= utc_offset <= MAX_OFFSET_MINUTES:
        raise UsageQueryError(
            f"utc_offset must be from {-MAX_OFFSET_MINUTES} to {MAX_OFFSET_MINUTES} minutes"
        )
    return dt.timezone(dt.timedelta(minutes=utc_offset))


def check_range(begins: int, ends: int, *, compare: bool = False) -> None:
    """Keep the requested moments and any comparison inside the store's time range."""

    if ends <= begins:
        raise UsageQueryError("to must be later than from")
    if (2 * begins - ends if compare else begins) < _EARLIEST or ends > _LATEST:
        raise UsageQueryError(
            "from and to must lie between 1970 and 9999, and with compare the period before too"
        )


def period(
    start: str, end: str, *, step: str = "day", utc_offset: int = 0, compare: bool = False
) -> tuple[int, int]:
    """The period from `start` up to `end`, which it does not hold, in microseconds since the
    epoch, or a refusal naming the first thing wrong in it.

    A date is the start of that day in the caller's zone, `utc_offset` minutes from UTC, and
    a time carries its own offset. The period lies between 1970 and 9999, with `compare` the
    period of equal length before it too, and holds at most `MAX_STEPS` steps of one `step`
    counted on the caller's clock.
    """

    if step not in STEPS:
        raise UsageQueryError("step must be minute, hour or day")
    zone = caller_zone(utc_offset)
    begins, ends = _moment(start, "from", zone), _moment(end, "to", zone)
    check_range(begins, ends, compare=compare)
    length = dt.timedelta(seconds=STEPS[step]) // _MICRO
    shift = dt.timedelta(minutes=utc_offset) // _MICRO
    steps = -(-(ends + shift) // length) - (begins + shift) // length
    if steps > MAX_STEPS:
        raise UsageQueryError(f"the period holds more than {MAX_STEPS} steps of one {step}")
    return begins, ends
