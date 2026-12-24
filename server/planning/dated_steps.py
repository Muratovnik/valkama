"""The open steps whose text names a day that has come, for the note of a session start.

A step has no field for a date, so its text says it. Dates stand in steps for many other
reasons (when something was decided, a version, a file's name), so only these forms are a
day the step waits for, all in use on real boards:

- the step starts with a day and a colon: `2026-12-05: compare the runs`,
  `05.12: compare the runs`, `05.12 or later: compare the runs`;
- a day follows `not before`, `no earlier than`, `by`, `due` or `no later than`, or the
  Russian `не раньше` and `не позже`, anywhere in the text. After `by` and `due` only a
  whole `YYYY-MM-DD` counts.

A day is `YYYY-MM-DD`, `DD.MM.YYYY` or `DD.MM`, the last with two digits in each part, as
versions rarely have. `DD.MM` is the first such day on or after the item was created.

The module imports little on purpose: every session start reads it.
"""

from __future__ import annotations

import datetime as dt
import json
import re
import sqlite3
from typing import NamedTuple

from . import lineage, model

_ISO = r"\d{4}-\d{2}-\d{2}"
_DAY = rf"(?P<day>{_ISO}|\d{{2}}\.\d{{2}}(?:\.\d{{4}})?)(?![\d.-]*\d)"
_FORMS = (
    re.compile(rf"\A{_DAY}(?: (?:or later|или позже))?:(?!\d)", re.IGNORECASE),
    re.compile(
        rf"\b(?:not before|no earlier than|no later than|не раньше|не позже) {_DAY}",
        re.IGNORECASE,
    ),
    re.compile(rf"\b(?:by|due) (?P<day>{_ISO})(?![\d-])", re.IGNORECASE),
)
#: Open items of a space nobody holds that may hold a dated step: not put off, nor under
#: anything put off, which come back by their own day. The states are named by subquery so
#: that the index on space and state reads no closed item, of which a space has thousands.
_IN_SPACE = (
    "w.planning_space_id = (SELECT planning_space_id FROM planning_spaces WHERE key = :space)"
    " AND w.state_id IN (SELECT state_id FROM workflow_states WHERE "
)
_CANDIDATES = (
    "WITH RECURSIVE "  # noqa: S608 - fixed SQL fragments, values bound separately
    + lineage.down(
        "put_off",
        f"SELECT w.work_item_id FROM work_items w WHERE {_IN_SPACE}category = 'deferred')",  # noqa: S608 - fixed SQL fragments
    )
    + " SELECT w.number, w.checklist, w.created_at FROM work_items w"  # noqa: S608 - fixed SQL fragments
    f" WHERE {_IN_SPACE}is_terminal = 0) AND w.claim_ref = ''"
    " AND (w.checklist GLOB '*[0-9][0-9].[0-9][0-9]*' OR w.checklist GLOB '*-[0-9][0-9]-*')"
    " AND w.work_item_id NOT IN (SELECT id FROM put_off)"
)


class Overdue(NamedTuple):
    """One open step whose day has come."""

    day: dt.date
    reference: str
    text: str


def day_of(text: str, written: dt.date) -> dt.date | None:
    """The day a step waits for, None when its text names none; `written` dates `DD.MM`."""

    for form in _FORMS:
        found = form.search(text)
        if found is not None:
            return _day(found["day"], written)
    return None


def _day(word: str, written: dt.date) -> dt.date | None:
    try:
        if "-" in word:
            return dt.date.fromisoformat(word)
        day, month, *year = (int(part) for part in word.split("."))
        if year:
            return dt.date(year[0], month, day)
        this_year = dt.date(written.year, month, day)
        return this_year if this_year >= written else this_year.replace(year=written.year + 1)
    except ValueError:
        return None  # no such day


def overdue(conn: sqlite3.Connection, space_key: str, today: dt.date) -> list[Overdue]:
    """The open steps of the space's open items that nobody holds, due by `today`, oldest first."""

    found = []
    for number, checklist, created_at in conn.execute(_CANDIDATES, {"space": space_key}):
        written = dt.date.fromisoformat(str(created_at)[:10])
        for step in json.loads(checklist):
            if step["done"] or step.get("claimed_by"):
                continue
            day = day_of(str(step["text"]), written)
            if day is not None and day <= today:
                reference = model.human_id(space_key, int(number))
                found.append(Overdue(day, reference, str(step["text"])))
    return sorted(found, key=lambda step: step.day)
