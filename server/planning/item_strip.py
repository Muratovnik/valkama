"""Chronological Planning lanes for an item and its visible descendants."""

from __future__ import annotations

import json
import sqlite3
from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from itertools import pairwise

from .. import utc
from . import calls, event_detail, item_tree, leases, model, questions

# Only these states interrupt held idle. Calls overlay work, but a consumer
# that supplies them separately can pass hook intervals as well.
_BUSY = frozenset({"model", "tool", "hook", "background"})
_CAN_HOLD = frozenset({"active", "blocked"})
_STATE_EVENTS = frozenset({"created", "transitioned", "opened"})
_ITEMS = (
    "SELECT work_item_id, parent_id, created_at, claim_ref"
    " FROM work_items WHERE work_item_id IN (SELECT value FROM json_each(?))"
    " ORDER BY planning_space_id, number"
)
_EVENTS = (
    "SELECT e.work_item_id, e.action, e.detail, e.created_at, s.category,"  # noqa: S608 - fixed SQL fragments, values bound separately
    " c.identity_state, c.identity_source, c.session_id, c.agent_id"
    " FROM work_item_events e JOIN work_items i ON i.work_item_id = e.work_item_id"
    " LEFT JOIN workflow_states s ON e.action IN ('created', 'transitioned')"
    "  AND s.workflow_id = i.workflow_id"
    f"  AND s.key = {event_detail.STATE_KEY_SQL}"
    " LEFT JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.work_item_id IN (SELECT value FROM json_each(?))"
    " AND e.action IN ('created', 'transitioned', 'opened', 'claimed', 'taken_over', 'released')"
    " ORDER BY e.id"
)
_STEP_EVENTS = (
    "SELECT e.work_item_id, e.action, e.detail, e.created_at, s.category,"  # noqa: S608 - fixed SQL fragments, values bound separately
    " c.identity_state, c.identity_source, c.session_id, c.agent_id"
    " FROM work_item_events e JOIN work_items i ON i.work_item_id = e.work_item_id"
    " LEFT JOIN workflow_states s ON e.action = 'transitioned' AND s.workflow_id = i.workflow_id"
    f" AND s.key = {event_detail.STATE_KEY_SQL}"
    " LEFT JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.work_item_id IN (SELECT value FROM json_each(?))"
    " AND e.action IN ('checklist_claimed', 'checklist_taken_over', 'checklist_released',"
    " 'checklist_completed', 'checklist_removed', 'transitioned')"
    " ORDER BY e.id"
)


def _time(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return utc.as_utc(value)
    if not isinstance(value, str):
        return None
    try:
        return _time(utc.parse(value))
    except ValueError:
        return None


def _stamp(value: datetime) -> str:
    return utc.auto(value)


@dataclass(frozen=True)
class _Span:
    start: datetime
    end: datetime

    def clip(self, start: datetime, end: datetime) -> _Span | None:
        start, end = max(self.start, start), min(self.end, end)
        return _Span(start, end) if start < end else None

    def record(self, **fields: object) -> dict:
        return {"start_at": _stamp(self.start), "end_at": _stamp(self.end), **fields}


@dataclass(frozen=True)
class _Holder:
    start: datetime
    label: str | None = None
    session_id: str | None = None
    agent_id: str | None = None

    def fields(self, end_label: str | None) -> dict:
        label = end_label or self.label
        session: str | None
        agent: str | None
        if label == self.label and self.session_id is not None:
            session, agent = self.session_id, self.agent_id
        else:
            session, agent = calls.holder_ids(label or "") or (None, None)
        return {
            "holder": label,
            "session_id": session,
            "agent_id": agent,
            "unknown_reason": None if label else "holder_unavailable",
        }


def _claim(row: sqlite3.Row, at: datetime) -> _Holder:
    if row["identity_state"] == calls.CONFIRMED and row["session_id"]:
        label = calls.channel_holder(row["identity_source"], row["session_id"], row["agent_id"])
        if label:
            return _Holder(at, label, row["session_id"], row["agent_id"])
    return _Holder(at)


def _event_times(rows: list[sqlite3.Row]) -> list[tuple[datetime, sqlite3.Row]]:
    # Stable sort retains the original event-id order for simultaneous writes.
    events = [(at, row) for row in rows if (at := _time(row["created_at"])) is not None]
    return sorted(events, key=lambda event: event[0])


def _item_history(
    item: sqlite3.Row, events: list[tuple[datetime, sqlite3.Row]], window: _Span
) -> tuple[list[dict], list[tuple[_Span, dict]]]:
    states: list[dict] = []
    holders: list[tuple[_Span, dict]] = []
    hold: _Holder | None = None
    state_start = _time(item["created_at"])
    last_unheld = state_start
    category: str | None = None

    def state_until(end: datetime) -> None:
        if state_start is not None and (span := window.clip(state_start, end)):
            states.append(
                span.record(
                    category=category, unknown_reason=None if category else "state_unavailable"
                )
            )

    def hold_until(end: datetime, label: str | None = None, *, reason: str | None = None) -> None:
        if hold is not None and (span := window.clip(hold.start, end)):
            fields = hold.fields(label)
            if reason:
                fields["unknown_reason"] = reason
            holders.append((span, fields))

    def missing_start(end: datetime, label: str | None) -> None:
        if label and last_unheld is not None and (span := window.clip(last_unheld, end)):
            fields = _Holder(last_unheld, label).fields(None)
            fields["unknown_reason"] = "hold_start_unavailable"
            holders.append((span, fields))

    for index, (at, row) in enumerate(events):
        action = row["action"]
        if action in _STATE_EVENTS:
            next_category = model.SERVICE_CATEGORY if action == "opened" else row["category"]
            if next_category != category or state_start is None:
                state_until(at)
                state_start, category = at, next_category
            if category is not None and category not in _CAN_HOLD:
                if hold is not None:
                    next_event = events[index + 1] if index + 1 < len(events) else None
                    if next_event and next_event[0] == at and next_event[1]["action"] == "released":
                        hold_until(at, leases.released_holder(next_event[1]["detail"]))
                    else:
                        hold_until(at)
                    hold = None
                last_unheld = at
        elif action == "released":
            label = leases.released_holder(row["detail"])
            if hold is None:
                missing_start(at, label)
            else:
                hold_until(at, label)
            hold = None
            last_unheld = at
        else:
            claiming = _claim(row, at)
            if (
                action == "claimed"
                and hold is not None
                and hold.label is not None
                and claiming.label == hold.label
            ):
                continue
            previous = row["detail"] if action == "taken_over" else None
            if hold is None:
                missing_start(at, previous)
            else:
                hold_until(at, previous)
            hold = claiming

    state_until(window.end)
    current = item["claim_ref"] or None
    if hold is None:
        missing_start(window.end, current)
    elif current and (hold.label is None or hold.label == current):
        hold_until(window.end, current)
    else:
        # A missing or different present claim leaves the last hold's end unknown.
        hold_until(window.end, reason="hold_end_unavailable")
    return states, holders


def _question(row: sqlite3.Row, window: _Span) -> dict | None:
    start = _time(row["created_at"])
    if start is None:
        return None
    answered = _time(row["first_answered_at"])
    resolved = _time(row["resolved_at"])
    deadline = _time(row["expires_at"])
    execution_end = _time(row["execution_ended_at"])
    ends = (answered or resolved, deadline, execution_end)
    ended = min((at for at in ends if at is not None), default=None)
    missing_first_answer = answered is None and row["answer_version"] > 1
    missing_resolution = resolved is None and row["status"] != "pending" and ended is None
    # A deadline later than creation does not locate an execution's earlier end.
    missing_execution_end = (
        resolved is None
        and execution_end is None
        and questions.lapse(row, row["created_at"]) == "execution_closed"
    )
    unknown = missing_first_answer or missing_resolution or missing_execution_end
    if span := window.clip(start, ended or window.end):
        reason = "question_end_unavailable" if unknown else None
        return span.record(request_id=row["request_id"], unknown_reason=reason)
    return None


_Actor = tuple[str, str, str | None]
_Activity = Mapping[_Actor, list[tuple[_Span, bool]]]


def _activity_rows(rows: Iterable[Mapping[str, object]], selected: Collection[str]) -> _Activity:
    activity: dict[_Actor, list[tuple[_Span, bool]]] = defaultdict(list)
    for row in rows:
        item, session = row.get("work_item_id"), row.get("session_id")
        if not isinstance(item, str) or item not in selected or not isinstance(session, str):
            continue
        agent, state = row.get("agent_id"), row.get("state")
        if state is not None and (not isinstance(state, str) or state not in _BUSY):
            continue
        start, end = _time(row.get("started_at")), _time(row.get("ended_at"))
        if start is not None and end is not None and start < end:
            actor = item, session, (str(agent) if agent else None)
            activity[actor].append((_Span(start, end), state is None))
    return activity


def _idle(item: str, span: _Span, holder: dict, activity: _Activity) -> list[dict]:
    session = holder["session_id"]
    reason = holder["unknown_reason"]
    if reason or not session:
        return [span.record(**{**holder, "unknown_reason": reason or "activity_unavailable"})]

    changes: dict[datetime, list[int]] = {span.start: [0, 0], span.end: [0, 0]}
    for observed, unavailable in activity.get((item, session, holder["agent_id"]), ()):
        if clipped := span.clip(observed.start, observed.end):
            changes.setdefault(clipped.start, [0, 0])[int(unavailable)] += 1
            changes.setdefault(clipped.end, [0, 0])[int(unavailable)] -= 1
    busy = missing = 0
    intervals: list[tuple[_Span, str | None]] = []
    for start, end in pairwise(sorted(changes)):
        busy += changes[start][0]
        missing += changes[start][1]
        if busy:
            continue
        reason = "activity_unavailable" if missing else None
        if intervals and intervals[-1][0].end == start and intervals[-1][1] == reason:
            start = intervals.pop()[0].start
        intervals.append((_Span(start, end), reason))
    return [span.record(**{**holder, "unknown_reason": reason}) for span, reason in intervals]


def _ordered(records: Iterable[dict]) -> list[dict]:
    return sorted(records, key=lambda record: utc.parse(record["start_at"]))


def read_step_holds(
    conn: sqlite3.Connection, selected: Collection[str], *, start_at: str, end_at: str
) -> list[dict]:
    """The dated part of checklist holds that the history establishes for this selection.

    Step events recorded the shortened text as their key. A repeated key or a removed
    title cannot attest the relation across that change. A change to another step
    leaves a known hold intact. A later confirmed claim provides a new starting point.
    """

    start, end = _time(start_at), _time(end_at)
    if start is None or end is None or start >= end:
        raise ValueError("step history needs an increasing time window")
    window = _Span(start, end)
    encoded = json.dumps(sorted(selected))
    repeated = {
        row["work_item_id"]: {
            text
            for text, count in Counter(
                step["text"][: model.STEP_DETAIL_LIMIT]
                for step in model.checklist(row["checklist"])
            ).items()
            if count > 1
        }
        for row in conn.execute(
            "SELECT work_item_id, checklist FROM work_items WHERE work_item_id IN (SELECT value FROM json_each(?))",
            (encoded,),
        )
    }
    active: dict[str, dict[str, _Holder]] = defaultdict(dict)
    found = []

    def close(item: str, key: str, at: datetime) -> None:
        holder = active[item].pop(key, None)
        if holder is not None and holder.session_id and (span := window.clip(holder.start, at)):
            found.append(span.record(work_item_id=item, **holder.fields(None)))

    for at, row in _event_times(conn.execute(_STEP_EVENTS, (encoded,)).fetchall()):
        if at >= end:
            break
        item, key, action = row["work_item_id"], row["detail"], row["action"]
        if (
            action == "transitioned"
            and row["category"] is not None
            and row["category"] not in _CAN_HOLD
        ):
            for previous in tuple(active[item]):
                close(item, previous, at)
            continue
        if action == "transitioned" or key in repeated.get(item, ()):
            continue
        close(item, key, at)
        if action in {"checklist_claimed", "checklist_taken_over"}:
            active[item][key] = _claim(row, at)
    for item, opened in active.items():
        for key in tuple(opened):
            close(item, key, end)
    return _ordered(found)


def read_item_strip(
    conn: sqlite3.Connection,
    item_id: str,
    *,
    start_at: str,
    end_at: str,
    descendants: bool = False,
    activity: Iterable[Mapping[str, object]] = (),
    visible_item_ids: Collection[str] | None = None,
) -> list[dict]:
    """Read four per-item lanes in a half-open window, with the named item first.

    Activity is supplied by the caller, keyed by item and exact holder. A row
    with no state supplies the bounds of known missing activity history.
    """

    selected = set(item_tree.work_tree(conn, [item_id]).nodes) if descendants else {item_id}
    if visible_item_ids is not None:
        selected = selected.intersection(visible_item_ids) if item_id in visible_item_ids else set()
    strips = read_item_strips(conn, selected, start_at=start_at, end_at=end_at, activity=activity)
    return sorted(strips, key=lambda row: row["work_item_id"] != item_id)


def read_item_strips(
    conn: sqlite3.Connection,
    selected: Collection[str],
    *,
    start_at: str,
    end_at: str,
    activity: Iterable[Mapping[str, object]] = (),
    holders_only: bool = False,
) -> list[dict]:
    """The strips of an already checked selection, in board order."""

    start, end = _time(start_at), _time(end_at)
    if start is None or end is None or start >= end:
        raise ValueError("item history needs an increasing time window")
    window = _Span(start, end)
    if not selected:
        return []
    encoded = json.dumps(sorted(selected))
    items = conn.execute(_ITEMS, (encoded,))
    events: dict[str, list[sqlite3.Row]] = defaultdict(list)
    for row in conn.execute(_EVENTS, (encoded,)):
        events[row["work_item_id"]].append(row)
    owner_questions: dict[str, list[dict]] = defaultdict(list)
    for row in () if holders_only else questions.owner_history(conn, sorted(selected)):
        if question := _question(row, window):
            owner_questions[row["work_item_id"]].append(question)
    observed = _activity_rows(activity, selected)

    found = []
    for item in items:
        identity = item["work_item_id"]
        states, holders = _item_history(item, _event_times(events[identity]), window)
        strip = {
            "work_item_id": identity,
            "holders": [span.record(**fields) for span, fields in holders],
        }
        found.append(strip)
        if holders_only:
            continue
        strip.update(
            {
                "parent_id": item["parent_id"] if item["parent_id"] in selected else None,
                "states": states,
                "questions": _ordered(owner_questions[identity]),
                "held_idle": _ordered(
                    idle
                    for span, fields in holders
                    for idle in _idle(identity, span, fields, observed)
                ),
            }
        )
    return found
