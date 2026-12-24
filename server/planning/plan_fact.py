"""What agents said their work would take beside what it took: the plan and the fact.

The estimates are the rows of `named_estimates`; the fact is the usage rows the card counts,
cut at the moment an estimate was named (`usage.segment_work_milliseconds`), so there is one
count of agent time. An estimate says what is left from its moment on, so each is held against
what was spent from there: the plan, against the time until the task closed, and one of a step,
against its own agent's time on the task until that agent ticked the step.

One task (`of_item`) reads for its card. A scope (`compare`) reads for the Volumes page: its
completed tasks that agents took since the store's first estimate. A pair is a task with a plan
and at least `LEAST_FACT` of work after it. A task with less was taken when its work was already
done, so its number was no plan, and it is counted apart, as one with no plan is. The figures of
a pair are ratios, so medians say how the estimates lean and how far they miss; a mean would say
how one task went. Calendar time stands beside them as history alone: agent time does not
foretell it.
"""

from __future__ import annotations

import json
import math
import sqlite3
import statistics
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from .. import utc
from . import estimates, item_projects, model, named_estimates, read_model, usage

#: The fewest pairs a row of the comparison gives figures for.
MIN_PAIRS = 20
#: The least work after its plan, in seconds, that makes a task a pair.
LEAST_FACT = 60
#: How far apart a plan and its fact may be and still agree, as a ratio either way.
AGREES = 2
_LATE = 85


class _Spent:
    """The usage rows of some items, cut by moment and by agent."""

    def __init__(self, conn: sqlite3.Connection, items: Iterable[str]) -> None:
        self._rows: dict[str, list[sqlite3.Row]] = {}
        for row in conn.execute(
            "SELECT work_item_id, session_id, agent_id, model, effort, started_at, ended_at, seconds"
            " FROM usage_segments WHERE work_item_id IN (SELECT value FROM json_each(?))",
            (json.dumps(list(items)),),
        ):
            self._rows.setdefault(str(row["work_item_id"]), []).append(row)

    def seconds(
        self, item: str, start: int, end: int, agent: tuple[str, str] | None = None
    ) -> float:
        """The agent time on `item` from `start` up to `end`, of one agent when named."""

        return (
            sum(
                usage.segment_work_milliseconds(
                    str(row["started_at"]), str(row["ended_at"]), float(row["seconds"]), start, end
                )
                for row in self._rows.get(item, [])
                if agent is None or agent == (str(row["session_id"]), str(row["agent_id"]))
            )
            / 1000
        )

    def model(self, item: str, agent: tuple[str, str]) -> str | None:
        """The model that did most of an agent's work on `item`; None when none is known."""

        return _most(
            (usage.model_name(row["model"]), float(row["seconds"])) for row in self._of(item, agent)
        )

    def effort(self, item: str, agent: tuple[str, str], model: str | None) -> str | None:
        """The effort `model` did most of that work at; None when none is known."""

        return _most(
            (row["effort"], float(row["seconds"]))
            for row in self._of(item, agent)
            if usage.model_name(row["model"]) == model
        )

    def _of(self, item: str, agent: tuple[str, str]) -> Iterable[sqlite3.Row]:
        return (
            row
            for row in self._rows.get(item, [])
            if agent == (str(row["session_id"]), str(row["agent_id"]))
        )


def _most(timed: Iterable[tuple[str | None, float]]) -> str | None:
    """The name with the most seconds, the first by the alphabet of equal ones."""

    totals: dict[str, float] = {}
    for name, seconds in timed:
        if name:
            totals[name] = totals.get(name, 0.0) + seconds
    return min(totals, key=lambda name: (-totals[name], name), default=None)


# -- one task ----------------------------------------------------------------------


def of_item(conn: sqlite3.Connection, reference: object) -> dict:
    """The estimates of one task beside what it took, for its card.

    `spent_seconds` is the agent time since the first estimate of the whole task, `left_seconds`
    what the newest one leaves of itself, never below zero, on an open task, and
    `forecast_seconds` the two together. All three are null with no estimate of the task.
    `plan_minutes` is null when the first estimate is no plan. `calendar_seconds` runs from the
    first taking to the close, or to now.
    """

    row = read_model.item_row(conn, reference)
    item = str(row["work_item_id"])
    named = named_estimates.of_items(conn, [item]).get(item, [])
    taking = named_estimates.first_takings(conn, [item]).get(item)
    closed_at = read_model.closings(conn, [row]).get(item, (None, None))[0]
    end = usage.micro(utc.now()) if closed_at is None else usage.stored_micro(closed_at)
    spent = _Spent(conn, [item])
    plan = named_estimates.plan(conn, taking, named)
    whole = [one for one in named if one.step is None]
    since = left = None
    if whole:
        since = spent.seconds(item, usage.stored_micro(whole[0].named_at), end)
        if closed_at is None:
            newest = whole[-1]
            passed = spent.seconds(item, usage.stored_micro(newest.named_at), end)
            left = max(newest.minutes * 60 - passed, 0.0)
    return {
        "reference": read_model.reference(conn, row),
        "closed_at": closed_at,
        "plan_minutes": None if plan is None else plan.minutes,
        "spent_seconds": since,
        "left_seconds": left,
        "forecast_seconds": None if since is None or left is None else round(since + left, 3),
        "calendar_seconds": None if taking is None else _seconds(taking.at, end),
        "estimates": [_shown(one, one is plan, spent, end) for one in whole],
        "steps": _steps(conn, row, [one for one in named if one.step is not None], spent, end),
    }


def _seconds(start: str, end: int) -> float:
    return max(end - usage.stored_micro(start), 0) / 1_000_000


def _shown(
    named: named_estimates.Named,
    plan: bool,
    spent: _Spent,
    end: int,
) -> dict:
    """One estimate of the whole task, with all the work on the task from it on."""

    return {
        "minutes": named.minutes,
        "named_at": named.named_at,
        "session_id": named.session_id,
        "agent_id": named.agent_id,
        "model": spent.model(named.item, named.agent),
        "plan": plan,
        "spent_seconds": spent.seconds(named.item, usage.stored_micro(named.named_at), end),
    }


def _steps(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    named: Sequence[named_estimates.Named],
    spent: _Spent,
    end: int,
) -> list[dict]:
    """The estimates of the task's steps, each with its agent's time until it ticked the step.

    `spent_seconds` is null when that agent has not ticked it. Usage names the task and not the
    step, so of steps one agent held at once, `together`, none has a time of its own.
    """

    texts = {str(step["id"]): str(step["text"]) for step in model.checklist(row["checklist"])}
    spans = []
    for one in named:
        ticked = _ticked(conn, one, texts.get(str(one.step)))
        spans.append((usage.stored_micro(one.named_at), end if ticked is None else ticked, ticked))
    found = []
    for index, one in enumerate(named):
        start, stop, ticked = spans[index]
        together = any(
            other.agent == one.agent and other.step != one.step and start < upto and begun < stop
            for other, (begun, upto, _) in zip(named, spans, strict=True)
        )
        found.append(
            {
                "step_id": one.step,
                "text": texts.get(str(one.step)),
                "minutes": one.minutes,
                "named_at": one.named_at,
                "session_id": one.session_id,
                "agent_id": one.agent_id,
                "spent_seconds": None
                if ticked is None
                else spent.seconds(one.item, start, ticked, one.agent),
                "together": together,
            }
        )
    return found


def _ticked(conn: sqlite3.Connection, named: named_estimates.Named, text: str | None) -> int | None:
    """When the agent that named a step's estimate next ticked it; None when it has not.
    The history names a step by the start of its text, so one reworded since is not found."""

    if text is None or named.call_id is None:
        return None
    found = conn.execute(
        "SELECT c.received_at FROM work_item_events e JOIN execution_events c ON c.id = e.call_id"
        " WHERE e.work_item_id = ? AND e.action = 'checklist_completed' AND e.detail = ?"
        " AND e.call_id >= ? AND c.session_id IS ? AND c.agent_id IS ? ORDER BY e.id LIMIT 1",
        (
            named.item,
            text[: model.STEP_DETAIL_LIMIT],
            named.call_id,
            named.session_id,
            named.agent_id,
        ),
    ).fetchone()
    return None if found is None else usage.stored_micro(str(found[0]))


# -- a scope -----------------------------------------------------------------------


@dataclass(frozen=True)
class Pair:
    """One completed task's plan and what the work after it took."""

    planned: float
    fact: float
    calendar: float
    model: str | None
    effort: str | None
    task: estimates.Task

    @property
    def ratio(self) -> float:
        return self.fact / self.planned


_DONE = (
    "SELECT i.*, p.key AS space_key, p.name AS space_name FROM work_items i"
    " JOIN workflow_states s ON s.state_id = i.state_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " WHERE s.category = 'completed' AND i.kind IN (SELECT value FROM json_each(?))"
    " AND EXISTS (SELECT 1 FROM work_item_events e WHERE e.work_item_id = i.work_item_id"
    "  AND e.action IN ('claimed', 'taken_over') AND e.created_at >= ?)"
    " AND ({where})"
)


def compare(
    conn: sqlite3.Connection, where: str = "1 = 1", parameters: Sequence[object] = ()
) -> dict:
    """The plans and facts of the completed tasks that `where` and its `parameters`,
    conditions on `work_items i`, keep: all together, by the model and the effort of the agent
    that named the plan, and by project and kind."""

    first = conn.execute("SELECT MIN(named_at) FROM work_item_estimates").fetchone()[0]
    pairs: list[Pair] = []
    unplanned = after_work = 0
    if first is not None:
        # An event keeps whole seconds, an estimate their thousandths.
        since = str(first)[:19] + "Z"
        rows = {
            str(row["work_item_id"]): row
            for row in conn.execute(
                _DONE.format(where=where),
                (json.dumps(sorted(model.TASK_KINDS)), since, *parameters),
            )
        }
        takings = {
            item: taking
            for item, taking in named_estimates.first_takings(conn, rows).items()
            if taking.at >= since
        }
        named = named_estimates.of_items(conn, takings)
        closed = read_model.closings(conn, [rows[item] for item in takings])
        projects = item_projects.ids_of_items(conn, list(takings))
        spent = _Spent(conn, takings)
        for item, taking in takings.items():
            plan = named_estimates.plan(conn, taking, named.get(item, []))
            if plan is None:
                unplanned += 1
                continue
            end = usage.stored_micro(str(closed[item][0]))
            fact = spent.seconds(item, usage.stored_micro(plan.named_at), end)
            if fact < LEAST_FACT:
                after_work += 1
                continue
            row = rows[item]
            task = estimates.task(
                item,
                str(row["kind"]),
                str(row["labels"]),
                projects.get(item, frozenset()),
                (str(row["space_key"]), str(row["space_name"])),
                usage.Tally(),
            )
            by_model = spent.model(item, plan.agent)
            pairs.append(
                Pair(
                    plan.minutes * 60,
                    fact,
                    _seconds(taking.at, end),
                    by_model,
                    spent.effort(item, plan.agent, by_model),
                    task,
                )
            )
    return {
        "min_pairs": MIN_PAIRS,
        "since": first,
        "without_plan": unplanned,
        "after_work": after_work,
        "total": _figures(pairs),
        "by_model": _by_model(pairs),
        "by_project_kind": _by_project_kind(pairs),
    }


def _by_model(pairs: Sequence[Pair]) -> list[dict]:
    """One row for each model at each effort, the most pairs first, an unnamed one last."""

    groups: dict[tuple[str | None, str | None], list[Pair]] = {}
    for pair in pairs:
        groups.setdefault((pair.model, pair.effort), []).append(pair)
    return [
        {"model": name, "effort": effort, **_figures(found)}
        for (name, effort), found in sorted(
            groups.items(),
            key=lambda entry: (-len(entry[1]), [(part is None, part or "") for part in entry[0]]),
        )
    ]


def _by_project_kind(pairs: Sequence[Pair]) -> list[dict]:
    groups: dict[tuple, list[Pair]] = {}
    for pair in pairs:
        groups.setdefault(pair.task.group, []).append(pair)
    names = usage.project_names(pair.task.projects for pair in pairs)
    return [
        {
            **estimates.group_shown(found[0].task, names, [pair.task for pair in found]),
            **_figures(found),
        }
        for _key, found in sorted(
            groups.items(), key=lambda entry: estimates.ranked(entry[0], len(entry[1]))
        )
    ]


def _figures(pairs: Sequence[Pair]) -> dict:
    """How the estimates of these pairs went; every figure null under `MIN_PAIRS` of them.

    `fact_to_plan` is the median of fact over plan, below one where the plans were too long;
    `within_twice` the share that agree within `AGREES`; `typical_miss` by how many times the
    median pair is off, whichever way; `calendar_seconds` the time from the first taking to the
    close, its median and the time `_LATE` of a hundred closed in.
    """

    if len(pairs) < MIN_PAIRS:
        return {
            "pairs": len(pairs),
            "fact_to_plan": None,
            "within_twice": None,
            "typical_miss": None,
            "calendar_seconds": None,
        }
    misses = [2 ** abs(math.log2(pair.ratio)) for pair in pairs]
    calendar = sorted(pair.calendar for pair in pairs)
    return {
        "pairs": len(pairs),
        "fact_to_plan": round(statistics.median(pair.ratio for pair in pairs), 3),
        "within_twice": round(sum(miss <= AGREES for miss in misses) / len(pairs), 3),
        "typical_miss": round(statistics.median(misses), 3),
        "calendar_seconds": {
            "median": round(statistics.median(calendar), 3),
            "p85": round(statistics.quantiles(calendar, n=100, method="inclusive")[_LATE - 1], 3),
        },
    }
