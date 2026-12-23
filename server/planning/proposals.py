"""What the owner's answer made of the write an agent proposed, as an agent is told it.

A question about a waiting action (`pending`) carries a proposal: the choice the agent
asked for, and for putting work off the date. The owner approves it, approves it with a
change (another date, items of a group left out) or decides otherwise. The notice of the
answer and an agent's read of the question say which (`noticed`, `told`), and the history
names the asker behind a write only where the answer is what it asked for (`as_proposed`).

A question Valkama asked itself carries no proposal: its readers leave it out before they
come here. The module only words stored values, so a client hook can load it.
"""

from __future__ import annotations

from collections.abc import Mapping

from . import request_model as asked

#: The point of a group of findings, whose proposal names its own answer and its items.
GROUP = "finding"
#: The choice every other point's question asks the owner for.
CHOICES = {
    "proposed_goal": asked.RETURN_DO,
    "task_in_goal": asked.RETURN_DO,
    "cancel_outside": asked.CANCEL_CANCEL,
    "cancel_shared": asked.CANCEL_CANCEL,
    "condition": asked.CONDITION_ALLOW,
    "goal_close": asked.CONFIRM_CONFIRM,
    "goal_defer": asked.RETURN_LATER,
}
_CANCEL = {asked.CANCEL_CANCEL: "cancel it", asked.CANCEL_KEEP: "keep it as it is"}
#: What each choice does, read after `to`; `{until}` and `{items}` are filled in.
_DEEDS: dict[str, dict[str, str]] = {
    "proposed_goal": {
        asked.RETURN_DO: "take the goal on",
        asked.RETURN_LATER: "put it off until {until}",
        asked.RETURN_DROP: "drop it",
    },
    "task_in_goal": {
        asked.RETURN_DO: "take the task on in the goal",
        asked.RETURN_LATER: "put it off until {until}",
        asked.TASK_OUT: "keep it out of the goal",
        asked.RETURN_DROP: "drop it",
    },
    "cancel_outside": _CANCEL,
    "cancel_shared": _CANCEL,
    "condition": {
        asked.CONDITION_ALLOW: "change the steps",
        asked.CONDITION_KEEP: "keep the steps as they are",
    },
    "goal_close": {
        asked.CONFIRM_CONFIRM: "complete it",
        asked.CONFIRM_LEAVE: "leave it open",
    },
    "goal_defer": {
        asked.RETURN_DO: "keep it accepted, not put off",
        asked.RETURN_LATER: "put it off until {until}",
        asked.RETURN_DROP: "drop it",
    },
    GROUP: {
        asked.RETURN_DO: "take on {items}",
        asked.RETURN_LATER: "put off {items} until {until}",
        asked.RETURN_DROP: "cancel {items} as not to be done",
    },
}
#: What the agent asked for about a task in a goal, by the kind of its action, in place of
#: taking the task on; `{state}` is the state it asked to move the task to.
_TASK_MOVES = {"transition": "move the task to {state}", "parent": "move the task into the goal"}
#: What an answer that takes a goal on adds when its work starts only on the owner's word.
_ON_WORD = ", to start only on the owner's word"
#: How an action that no longer applied when it was answered ends (`pending.DROPPED`).
_DROPPED = "dropped"


def as_proposed(point: str, proposed: Mapping[str, object], answers: Mapping[str, object]) -> bool:
    """Whether the answer is the write the agent proposed: its choice and, for putting
    work off, its date. Items left out of a group change nothing done to the rest."""

    return answers.get(asked.REVIEW_ANSWER) == _choice(point, proposed) and not _moved(
        proposed, answers
    )


def told(
    point: str, action: Mapping[str, object], outcome: object, answers: Mapping[str, object]
) -> str | None:
    """What the owner decided about the proposal of a stored `action` (its `kind`, `params`
    and `proposed`), naming what was approved, or what was proposed and what the owner
    chose; None for a choice it has no words for."""

    proposed, state = _part(action, "proposed"), _part(action, "params").get("state")
    deeds = _deeds(point, action.get("kind"), state)
    wanted, given = _choice(point, proposed), str(answers.get(asked.REVIEW_ANSWER))
    if not isinstance(wanted, str) or wanted not in deeds or given not in deeds:
        return None
    theirs = str(proposed.get("until") or "")
    offered = _references(proposed)
    left_out = _left_out(offered, answers)
    chosen = deeds[given].format(
        until=str(answers.get(asked.RETURN_UNTIL) or theirs).strip(),
        items=_count(len(offered), len(left_out)),
        state=state,
    )
    if given == asked.RETURN_DO and answers.get(asked.START) == asked.START_WORD:
        chosen += _ON_WORD
    if given != wanted:
        was = deeds[wanted].format(until=theirs, items=_count(len(offered), 0), state=state)
        said = (
            f"The owner decided otherwise: the proposal was to {was}, the owner chose to {chosen}"
        )
    elif _moved(proposed, answers):
        said = f"The owner approved the proposal with a change: {chosen}, not until {theirs}"
    elif left_out:
        said = f"The owner approved the proposal with a change: {chosen}"
    else:
        said = f"The owner approved the proposal: {chosen}"
    if left_out:
        said += f"; left out, back to triage: {', '.join(left_out)}"
    if outcome == _DROPPED:
        said += ". It no longer applied when answered, so it was not carried out"
    return f"{said}."


def noticed(
    point: str,
    action: Mapping[str, object],
    outcome: object,
    descriptors: list[dict],
    stored: dict,
) -> str | None:
    """`told` with the owner's own words after it, for the notice of an answer."""

    said = told(point, action, outcome, asked.split_answers(stored)["answers"] or {})
    if said is None:
        return None
    return " ".join([said, *asked.owners_words(descriptors, stored)])


def _part(action: Mapping[str, object], name: str) -> Mapping[str, object]:
    found = action.get(name)
    return found if isinstance(found, Mapping) else {}


def _deeds(point: str, kind: object, state: object) -> Mapping[str, str]:
    """What each choice at the point does. Taking on a task the agent asked to move is
    that move; a move whose state was not kept reads as taking the task on."""

    deeds = _DEEDS.get(point, {})
    move = _TASK_MOVES.get(str(kind)) if point == "task_in_goal" else None
    if move is None or (kind == "transition" and not state):
        return deeds
    return {**deeds, asked.RETURN_DO: move}


def _choice(point: str, proposed: Mapping[str, object]) -> object:
    return proposed.get("answer") if point == GROUP else CHOICES.get(point)


def _moved(proposed: Mapping[str, object], answers: Mapping[str, object]) -> bool:
    """Whether the owner puts the work off until something else than the agent named; an
    answer that names nothing keeps the agent's."""

    given = str(answers.get(asked.RETURN_UNTIL) or "").strip()
    if answers.get(asked.REVIEW_ANSWER) != asked.RETURN_LATER or not given:
        return False
    return _condition(given) != _condition(str(proposed.get("until") or ""))


def _condition(until: str) -> list[str]:
    """An `until` as it compares: a day and its first moment are one, and so are a count
    and a day in either order."""

    parts = until.strip().casefold().split(" or ")
    return sorted(part.strip().removesuffix("t00:00:00z") for part in parts)


def _references(proposed: Mapping[str, object]) -> list[str]:
    items = proposed.get("items")
    return [str(entry["reference"]) for entry in items] if isinstance(items, list) else []


def _left_out(offered: list[str], answers: Mapping[str, object]) -> list[str]:
    ticked = answers.get(asked.TRIAGE_ITEMS)
    kept = set(ticked) if isinstance(ticked, list) else set()
    return [reference for reference in offered if reference.lower() not in kept]


def _count(offered: int, left_out: int) -> str:
    whole = "1 item" if offered == 1 else f"{offered} items"
    return f"{offered - left_out} of {whole}" if left_out else whole


__all__ = ["CHOICES", "as_proposed", "noticed", "told"]
