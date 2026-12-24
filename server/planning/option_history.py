"""What the owner's answer did, as the history of the item asked about tells it.

Every action of a chosen option records one line on that item, `option_action`
(`option_actions.carry_out`): how it ended, the action's own line and, behind one not made,
why. The line is English, as an agent hears it. The question keeps what the line was made of
-- each action's line by its key and values, and each result -- so a read gives the event
those (`history`), and the interface says it in the reader's language from its own words,
never by parsing the English.

`detail` is the one place that writes the line, so an event is found again by the line its
question makes, to the letter.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator, Mapping

from . import request_model

#: The event every action of a chosen option records on the item asked about.
EVENT = "option_action"
#: The longest detail of an event.
DETAIL_LIMIT = 512


def detail(action: Mapping[str, object], result: Mapping[str, object]) -> str:
    """The line one action of the chosen option leaves, by its result `{outcome, why}`."""

    because = f": {result['why']}" if result["why"] else ""
    return f"{result['outcome']}: {action['text']}{because}"[:DETAIL_LIMIT]


def chosen(field: Mapping[str, object], answers: Mapping[str, object]) -> dict | None:
    """The option of a choice field the answer chose, when it carries actions."""

    given = answers.get(str(field["id"]))
    if field.get("type") != "choice" or not isinstance(given, str):
        return None
    options = field.get("options")
    for option in options if isinstance(options, list) else []:
        if option.get("id") == given and option.get(request_model.ACTIONS):
            return dict(option)
    return None


def history(conn: sqlite3.Connection, work_item_id: str, events: list[dict]) -> None:
    """Give each `option_action` event of an item's history (`event.option`) what a person
    reads it from: the action's line by its key and values, how it ended and why it was not
    made. An event whose question is gone, or a store with no results, gets nothing."""

    if not any(event["action"] == EVENT for event in events):
        return
    try:
        rows = conn.execute(
            "SELECT fields_json, answers_json, option_results FROM work_item_requests"
            " WHERE work_item_id = ? AND option_results IS NOT NULL",
            (work_item_id,),
        ).fetchall()
    except sqlite3.OperationalError as error:
        if "no such column" not in str(error):
            raise
        return
    said = {detail(action, result): (action, result) for action, result in _done(rows)}
    for event in events:
        found = said.get(str(event["detail"])) if event["action"] == EVENT else None
        if found is not None:
            action, result = found
            event["option"] = {"line": action["line"], **result}


def _done(rows: list[sqlite3.Row]) -> Iterator[tuple[dict, dict]]:
    """Each action the answered questions `rows` carried out or not, with its result."""

    for row in rows:
        answers = json.loads(row["answers_json"])
        results = json.loads(row["option_results"])
        for field in json.loads(row["fields_json"]):
            option = chosen(field, answers)
            if option is not None and field["id"] in results:
                yield from zip(option[request_model.ACTIONS], results[field["id"]], strict=True)
