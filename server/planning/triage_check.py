"""A review's proposals held against the cards, before its writes and after them.

A large review is settled in a list of proposals and written item by item, and what the
two differ in is silent: a member of a new group gets its parent and never its label, and
an item of several observations is dropped on the answer to most of them. The same read
finds both, as often as it is asked: before the writes it answers what to write, after
them what did not arrive. It writes nothing.

One row stands for each reference that is not settled, by its `status`:

- `invalid`: the proposal cannot be carried out as written, and `why` says what is wrong;
- `no_proposal`: the item waits in the stack and no proposal names it;
- `unanswered`: the proposal drops an item of several points and leaves some unanswered;
- `write`: the card stands as the review read it. `update` is what the `update` group of
  the write takes, with its `expected_revision`, and `action` what is left to do;
- `changed`: the card was written since, so nothing is offered to write: `differs` holds
  the proposed value of each field beside the one there now;
- `split`: the members of one group ended up under different parents;
- `waits`: every field arrived, and the owner has yet to answer about the item.
"""

from __future__ import annotations

import re
import sqlite3
from collections import Counter
from collections.abc import Mapping, Sequence

from . import model, questions, read_model, service, triage

#: The actions of a proposal, and those whose `target` names an item there is.
ACTIONS = (
    "merge",
    "decide_repeat",
    "move_under_goal",
    "check_home",
    "keep_parent",
    "move_out",
    "group",
    "review_goal",
    "mark_seen",
)
_ON_ITEM = frozenset({"merge", "decide_repeat", "move_under_goal"})
#: What a group's answer may be; `drop` ends the items under it.
_ANSWERS = ("do", "later", "drop")
#: The rows that leave nothing for the review to do.
SETTLED = frozenset({"waits"})

_POINT = re.compile(r"(?:[-*+]|\d{1,3}[.)])\s+(\S.*)")
_POINT_CHARS = 200


def points(description: str, checklist: Sequence[Mapping[str, object]]) -> list[str]:
    """What an item holds that each needs an answer of its own: the outermost entries of
    the lists in its description, then its open steps. A list in a code block is none."""

    found = []
    fenced = False
    for line in description.splitlines():
        if line.lstrip().startswith(("```", "~~~")):
            fenced = not fenced
        elif not fenced and (entry := _POINT.match(line)):
            found.append(entry[1].strip())
    found.extend(str(step["text"]) for step in checklist if not step["done"])
    return [text[:_POINT_CHARS] for text in found]


def check(conn: sqlite3.Connection, space: str, proposals: Sequence[object]) -> list[dict]:
    """Every reference not settled yet, in the order of the proposals, then the items of
    the stack without one. The caller holds one read transaction."""

    unseen = [
        str(record["reference"])
        for record in service.list_work_items(
            conn, space=space, triage_stack=triage.UNSEEN, limit=None
        )
    ]
    named = Counter(
        str(proposal.get("reference")) for proposal in proposals if isinstance(proposal, dict)
    )
    rows: list[dict] = []
    parents: dict[str, dict[str, str]] = {}
    for proposal in proposals:
        if not isinstance(proposal, dict):
            why = "a proposal is a JSON object"
            rows.append({"reference": None, "status": "invalid", "why": why})
            continue
        try:
            card, target = _read(conn, proposal, named)
        except model.PlanningError as error:
            row = {"reference": proposal.get("reference"), "status": "invalid", "why": str(error)}
            rows.append(row)
            continue
        rows.extend(_compared(conn, proposal, card, target, card["reference"] in unseen))
        if proposal["action"] == "group" and card["parent"]:
            parents.setdefault(str(target), {})[card["reference"]] = card["parent"]
    rows.extend(
        {"reference": None, "status": "split", "target": key, "parents": members}
        for key, members in parents.items()
        if len(set(members.values())) > 1
    )
    rows.extend(
        {"reference": reference, "status": "no_proposal"}
        for reference in unseen
        if reference not in named
    )
    return rows


def _read(
    conn: sqlite3.Connection, proposal: Mapping, named: Mapping[str, int]
) -> tuple[dict, str | None]:
    """The card a proposal is about and its target, or the refusal of what it lacks."""

    reference = model.text_field(proposal.get("reference"), "reference")
    if named[reference] > 1:
        raise model.PlanningError(f"{named[reference]} proposals name it: one item has one")
    record = service.get_work_item(conn, reference, comments=0)
    card = {
        **{name: record[name] for name in ("reference", "revision", "priority", "labels")},
        "work_item_id": record["work_item_id"],
        "parent_id": record["parent_id"],
        "parent": read_model.parent_reference(conn, record["parent_id"]),
        "cancelled": (record["state"] or {}).get("category") == "cancelled",
        "links": record["links"],
        "points": points(record["description"], record["checklist"]),
    }
    if type(proposal.get("revision")) is not int:
        raise model.PlanningError("revision is the one the review read, a whole number")
    action = proposal.get("action")
    if action not in ACTIONS:
        raise model.PlanningError(f"action is one of {', '.join(ACTIONS)}")
    target = None
    if action in _ON_ITEM:
        target = read_model.reference(
            conn, read_model.item_row(conn, model.text_field(proposal.get("target"), "target"))
        )
    elif action == "group":
        target = model.text_field(proposal.get("target"), "target")
        if proposal.get("answer") not in _ANSWERS:
            raise model.PlanningError(f"the answer of a group is one of {', '.join(_ANSWERS)}")
    # A merged item closes: the survivor's own proposal names its fields.
    if action != "merge":
        if proposal.get("priority") not in model.PRIORITIES:
            raise model.PlanningError(f"priority is one of {', '.join(model.PRIORITIES)}")
        if not model.labels(proposal.get("labels"), "labels"):
            raise model.PlanningError("labels names no topic label")
    return card, target


def _compared(
    conn: sqlite3.Connection, proposal: Mapping, card: Mapping, target: str | None, unseen: bool
) -> list[dict]:
    row = {"reference": card["reference"]}
    found: list[dict] = []
    if proposal["action"] == "group" and proposal["answer"] == "drop":
        open_points = _unanswered(card["points"], proposal.get("points"))
        if open_points:
            found.append({**row, "status": "unanswered", "points": open_points})
    update = _update(proposal, card, target)
    asked = questions.asked(
        conn, items=[item for item in (card["work_item_id"], card["parent_id"]) if item]
    )
    act = unseen or not _carried_out(proposal["action"], card, target)
    if update or act:
        action = (
            {"action": proposal["action"], **({"target": target} if target else {})} if act else {}
        )
        if card["revision"] == proposal["revision"]:
            row |= {"status": "write", "expected_revision": card["revision"], "update": update}
        else:
            row |= {"status": "changed", "revision": card["revision"]}
            row["differs"] = {
                name: {"proposed": value, "now": card["labels" if name == "labels_add" else name]}
                for name, value in update.items()
            }
        found.append(row | action)
    elif asked:
        found.append({**row, "status": "waits"})
    return found


def _update(proposal: Mapping, card: Mapping, target: str | None) -> dict[str, object]:
    """The fields the card lacks, as the `update` group of a write takes them. A label the
    proposal does not name stays: somebody else put it."""

    if proposal["action"] == "merge":
        return {}
    update: dict[str, object] = {}
    missing = [label for label in model.labels(proposal["labels"]) if label not in card["labels"]]
    if missing:
        update["labels_add"] = missing
    if proposal["priority"] != card["priority"]:
        update["priority"] = proposal["priority"]
    if proposal["action"] == "move_under_goal" and card["parent"] != target:
        update["parent"] = target
    return update


def _carried_out(action: str, card: Mapping, target: str | None) -> bool:
    """Whether the card shows what the action does. Of one that leaves the item where it
    is, the stack says so: an item no review marked still waits there."""

    if action == "merge":
        return card["cancelled"] and any(
            link["kind"] == "duplicates"
            and link["direction"] == "outgoing"
            and link["reference"] == target
            for link in card["links"]
        )
    if action == "group":
        return card["parent"] is not None
    if action == "move_out":
        return card["parent"] is None
    return True


def _unanswered(found: Sequence[str], answers: object) -> list[str]:
    """The points a drop leaves without an answer: `answers` holds one a point, in order.
    An item of one point or none is answered by the proposal's `why`."""

    if len(found) < 2:
        return []
    given = answers if isinstance(answers, list) else []
    return [
        point
        for index, point in enumerate(found)
        if index >= len(given) or not str(given[index] or "").strip()
    ]
