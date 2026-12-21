"""What agent work's context held over a period: the read behind `valkama usage context`.

The command prints it, `GET /api/analytics/context` answers it and the MCP tool
`read_context_usage` returns it, one answer for the same request. It is the period read's
(`usage`) grouped by `context_source`, so its figures are that read's to the token and the
millionth of a dollar, written for a reader who asks what the tokens went to:

- `classes`, every class of what the context held that spent anything, add up to `total`;
- `sources` are the first `limit` sources by tokens and `rest` the others as one line; with
  `unattributed`, the tokens no record explains by reason, they add up to `total` too;
- by `listing`, the sources are the skills of the skill listing instead, each its share of the
  listing by the characters of its lines (`context_parts.split_listing`), and with `rest` they
  add up to the listing's part exactly; by `class`, there are none;
- `skill_windows`, the first `limit` skills by tokens, say what the requests made while each
  skill ran spent (`skill_windows`), and `skill_windows_left` how many more there are. They are
  not a split: a request counts in every window open when it was made, so they overlap the
  classes and one another, and nothing adds them up or gives them a share.

The tool's answer is held to `MAX_CHARACTERS` as one line of JSON, the form a tool's answer
takes: past it the last skill windows go first, then the last sources go into `rest`, until it
fits, and `truncated` says so. The command and the HTTP read give every source and window the
limit allows.

A request names a period, by default the `DEFAULT_DAYS` days up to now; with `item` the work on
that item, a goal's or a stage's with everything under it, as its card counts it; with
`session` that session's work with its subagents'.
"""

from __future__ import annotations

import datetime as dt
import json
import sqlite3
import time
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from .. import utc
from ..planning import item_tree, model, read_model
from ..planning import usage as item_usage
from ..sqlite_snapshot import read_snapshot
from ..telemetry.usage_sources import UNATTRIBUTED
from . import skill_windows, usage
from .usage import UsageQueryError

INTERFACE = "valkama-usage-context"
BY_CLASS = "class"
BY_SOURCE = "source"
BY_LISTING = "listing"
BY = (BY_CLASS, BY_SOURCE, BY_LISTING)
DEFAULT_BY = BY_SOURCE
DEFAULT_LIMIT = 10
MAX_LIMIT = 50
#: The longest answer the tool gives, as one line of JSON: the 90th percentile of the
#: answers Valkama's tools gave over a week when the limit was set.
MAX_CHARACTERS = 12_000
#: How far back a request with no `since` reads.
DEFAULT_DAYS = 30
#: The longest item reference or session id a request names.
MAX_NAME = 512
ATTRIBUTION_BASIS = (
    "A request splits by its sources: what grew between two requests goes to the records that"
    " came between them, measured when one source added it and shared by characters when"
    " several did; what a request read again goes to each source by its live tokens."
)
WINDOW_BASIS = (
    "A skill's window is what the requests from its call to the end of its turn, and the"
    " subagents launched meanwhile, spent. A request counts in every window open when it was"
    " made, so the windows overlap the classes and one another and add up with neither."
)
_DAY = 86_400


class ItemNotFoundError(UsageQueryError):
    """An item the request names that the store does not hold."""


@dataclass(frozen=True)
class ContextQuery:
    """One request, checked: the period in microseconds since the epoch, and its cuts."""

    start: int
    end: int
    item: str | None = None
    session: str | None = None
    by: str = DEFAULT_BY
    limit: int = DEFAULT_LIMIT


def query(
    *,
    since: str | None = None,
    until: str | None = None,
    item: str | None = None,
    session: str | None = None,
    by: str | None = None,
    limit: object = None,
    now: float | None = None,
) -> ContextQuery:
    """A request checked whole, or a refusal naming the first thing wrong in it.

    `since` and `until` are a date, the start of that day in UTC, or a time with its offset;
    `until` is now and `since` `DEFAULT_DAYS` days before it when not given."""

    end = (
        _moment(until)
        if until is not None
        else dt.datetime.fromtimestamp(time.time() if now is None else now, dt.UTC)
    )
    start = _moment(since) if since is not None else end - dt.timedelta(days=DEFAULT_DAYS)
    begins, ends = item_usage.period(start.isoformat(), end.isoformat(), step="day")
    chosen = DEFAULT_BY if by is None else by
    if chosen not in BY:
        raise UsageQueryError(f"by is one of {', '.join(BY)}, not {chosen}")
    count = DEFAULT_LIMIT if limit is None else limit
    if not isinstance(count, int) or isinstance(count, bool) or not 1 <= count <= MAX_LIMIT:
        raise UsageQueryError(f"limit must be a whole number from 1 to {MAX_LIMIT}")
    return ContextQuery(
        start=begins,
        end=ends,
        item=_name(item, "item"),
        session=_name(session, "session"),
        by=chosen,
        limit=count,
    )


def _moment(text: str) -> dt.datetime:
    """A date as the start of that day in UTC, or a time with its own offset."""

    if not isinstance(text, str):
        raise UsageQueryError("since and until must be a date or a time with its offset")
    try:
        if len(text) == len("2030-03-04"):
            return dt.datetime.combine(dt.date.fromisoformat(text), dt.time(), dt.UTC)
        moment = utc.parse(text)
    except ValueError as error:
        raise UsageQueryError(f"{text} is neither a date nor a time with its offset") from error
    if moment.tzinfo is None:
        raise UsageQueryError(f"{text} is a time with no offset")
    return moment


def _name(value: object, what: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not 1 <= len(value) <= MAX_NAME:
        raise UsageQueryError(f"{what} takes a value of 1 to {MAX_NAME} characters")
    return value


def read(
    conn: sqlite3.Connection, request: ContextQuery, *, max_characters: int | None = None
) -> dict:
    """The answer to one request; with `max_characters`, held to that many (see the module)."""

    # Read the selected item tree and all of its usage at the same revision.
    with read_snapshot(conn):
        return _read(conn, request, max_characters)


def _read(conn: sqlite3.Connection, request: ContextQuery, max_characters: int | None) -> dict:
    item, items = _item(conn, request.item)
    filters: dict[str, frozenset[item_usage.Value]] = {}
    if items is not None:
        filters[usage.WORK_ITEM] = frozenset(items)
    if request.session is not None:
        filters[usage.EXECUTOR] = frozenset({request.session})
    _, groups, windows = usage.tallies(
        conn,
        usage.UsageQuery(
            start=request.start,
            end=request.end,
            step="day",
            utc_offset=0,
            group_by=(usage.CONTEXT_SOURCE,),
            filters=filters,
            listing=request.by == BY_LISTING,
        ),
    )
    sources: dict[tuple[str, str | None], usage.Tally] = {}
    skills: dict[str | None, usage.Tally] = {}
    for (value,), tally in groups.items():
        # Every part has a class, so every value of this read is a string.
        value = str(value)
        if value.startswith(usage.LISTED):
            skills[value[len(usage.LISTED) :] or None] = tally
        else:
            sources[usage.source_of(value)] = tally
    classes: dict[str, usage.Tally] = {}
    for (klass, _), tally in sources.items():
        classes.setdefault(klass, usage.Tally(context=True)).join(tally)
    total = _sum(classes.values())
    head = {
        "interface_version": INTERFACE,
        "period": {"from": _at(request.start), "to": _at(request.end)},
        "item": item,
        "session": request.session,
        "by": request.by,
        "limit": request.limit,
        "cost_basis": item_usage.COST_BASIS,
        "attribution_basis": ATTRIBUTION_BASIS,
        "window_basis": WINDOW_BASIS,
        "total": _measures(total),
        "classes": [
            {"class": klass, **_measures(tally)} for klass, tally in _ranked(classes.items())
        ],
    }
    unattributed = [
        {"reason": subject, **_measures(tally)}
        for (_, subject), tally in _ranked(
            ((klass, subject), tally)
            for (klass, subject), tally in sources.items()
            if klass == UNATTRIBUTED
        )
    ]
    if request.by == BY_CLASS:
        ranked: list[tuple[dict, usage.Tally]] = []
    elif request.by == BY_SOURCE:
        ranked = [
            ({"class": klass, "subject": subject}, tally)
            for (klass, subject), tally in _ranked(sources.items())
            if klass != UNATTRIBUTED
        ]
    else:
        listed = _sum(skills.values()).priced()
        ranked = [
            ({"skill": skill, "share": _share(tally.priced(), listed)}, tally)
            for skill, tally in _ranked(skills.items())
        ]
    windowed = skill_windows.lines(windows)
    shown = min(request.limit, len(ranked))
    opened = min(request.limit, len(windowed))
    while True:
        answer = {
            **head,
            "sources": [{**named, **_measures(tally)} for named, tally in ranked[:shown]],
            "rest": _rest([tally for _, tally in ranked[shown:]]),
            "unattributed": unattributed,
            "skill_windows": windowed[:opened],
            "skill_windows_left": len(windowed) - opened,
            "truncated": shown < min(request.limit, len(ranked))
            or opened < min(request.limit, len(windowed)),
        }
        if max_characters is None or characters(answer) <= max_characters:
            return answer
        if opened > 0:
            opened -= 1
        elif shown > 0:
            shown -= 1
        else:
            return answer


def characters(answer: Mapping) -> int:
    """How long an answer is as one line of JSON, the form a tool's answer takes."""

    return len(json.dumps(answer, ensure_ascii=False, separators=(",", ":")))


def _item(conn: sqlite3.Connection, reference: str | None) -> tuple[dict | None, set[str] | None]:
    """The item a request names, as the answer gives it, and the items whose work it reads:
    a goal's or a stage's whole tree, a task alone."""

    if reference is None:
        return None, None
    try:
        row = read_model.item_row(conn, reference)
    except model.WorkItemNotFoundError as error:
        raise ItemNotFoundError(str(error)) from error
    except model.PlanningError as error:
        raise UsageQueryError(str(error)) from error
    root = str(row["work_item_id"])
    kind = model.outward_kind(row["kind"], row["parent_id"])
    tree = row["kind"] == model.CONTAINER_KIND
    items = {root}
    if tree:
        below = item_tree.subtrees_in_space(conn, str(row["planning_space_id"]), [root])
        items.update(below.descendants(root))
    named = item_usage.item_names(conn, [root])[root]
    return {
        "work_item_id": root,
        "reference": named["reference"],
        "title": named["title"],
        "kind": kind,
        "scope": "tree" if tree else "item",
    }, items


def _measures(tally: usage.Tally) -> dict:
    """A line's figures: tokens by kind, cost, unpriced tokens and the context's own."""

    measures = tally.measures()
    return {
        "tokens": measures["tokens"],
        "estimated_api_cost_usd": measures["estimated_api_cost_usd"],
        "unpriced_tokens": measures["unpriced_tokens"],
        **tally.context_measures(),
    }


def _sum(tallies: Iterable[usage.Tally]) -> usage.Tally:
    whole = usage.Tally(context=True)
    for tally in tallies:
        whole.join(tally)
    return whole


def _rest(tallies: list[usage.Tally]) -> dict | None:
    """The sources past the first ones as one line, with how many they are; `None` with none."""

    if not tallies:
        return None
    return {"count": len(tallies), **_measures(_sum(tallies))}


def _ranked[K](entries: Iterable[tuple[K, usage.Tally]]) -> list[tuple[K, usage.Tally]]:
    """The most tokens first, then the most cost, then by name with no name last."""

    def order(entry: tuple[K, usage.Tally]) -> tuple:
        name, tally = entry
        names = name if isinstance(name, tuple) else (name,)
        return (
            -tally.priced(),
            -(tally.micro_usd or 0),
            tuple((part is None, part or "") for part in names),
        )

    return sorted(entries, key=order)


def _share(part: int, whole: int) -> float | None:
    return round(part / whole, 4) if whole else None


def _at(moment: int) -> str:
    return item_usage.at(moment, dt.UTC)


def render(answer: Mapping) -> str:
    """The answer as text: the total, each class, the sources and what is unattributed."""

    period = answer["period"]
    lines = [f"Context of agent work, {period['from']} to {period['to']}, by {answer['by']}"]
    if answer["item"] is not None:
        item = answer["item"]
        whole = ", with everything under it" if item["scope"] == "tree" else ""
        lines.append(f"Work on {item['reference']}{whole}")
    if answer["session"] is not None:
        lines.append(f"Work of session {answer['session']} with its subagents")
    lines.append(f"{'':<44} {'tokens':>14} {'cost $':>10} {'estimated':>9}")
    lines.append(_line("total", answer["total"]))
    lines += ["", "Classes"]
    lines += [_line(row["class"], row) for row in answer["classes"]]
    if answer["by"] != BY_CLASS:
        lines += ["", "Skills of the listing" if answer["by"] == BY_LISTING else "Sources"]
        for row in answer["sources"]:
            name = (
                row["skill"] or "(no share kept)"
                if answer["by"] == BY_LISTING
                else f"{row['class']} {row['subject'] or '(no name)'}"
            )
            lines.append(_line(name, row))
        if answer["rest"] is not None:
            lines.append(_line(f"{answer['rest']['count']} more", answer["rest"]))
    if answer["unattributed"]:
        lines += ["", "Unattributed"]
        lines += [_line(row["reason"] or "(no reason)", row) for row in answer["unattributed"]]
    if answer["skill_windows"]:
        lines += ["", "While each skill ran (overlapping the above and each other, in no total)"]
        for row in answer["skill_windows"]:
            requests = f"{row['requests']} request{'' if row['requests'] == 1 else 's'}"
            name = f"{row['skill'] or '(no name)'}, {requests}"
            lines.append(_line(name, row, estimated_share=False))
        if answer["skill_windows_left"]:
            lines.append(f"  {answer['skill_windows_left']} more")
    return "\n".join(lines)


def _line(name: str, row: Mapping, *, estimated_share: bool = True) -> str:
    tokens = sum(count or 0 for kind, count in row["tokens"].items() if kind != "reasoning")
    cost = row["estimated_api_cost_usd"]
    estimated = _percent(row["estimated_tokens"], tokens) if estimated_share else ""
    shown = "-" if cost is None else f"{cost:.2f}"
    return f"  {name[:42]:<42} {tokens:>14,} {shown:>10} {estimated:>9}"


def _percent(part: int, whole: int) -> str:
    return "-" if not whole else f"{part * 100 / whole:.0f}%"


__all__ = [
    "BY",
    "DEFAULT_LIMIT",
    "INTERFACE",
    "MAX_CHARACTERS",
    "MAX_LIMIT",
    "WINDOW_BASIS",
    "ContextQuery",
    "ItemNotFoundError",
    "characters",
    "query",
    "read",
    "render",
]
