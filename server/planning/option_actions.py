"""The Valkama writes an agent attaches to the options of its question to the owner.

An agent asking the owner to choose often knows what each choice means for the board:
"cancel these five", "close this one with that summary". An option of a `choice` field
may carry those writes (`request_model.ACTIONS`), and the owner's choice of it carries
them out, so the owner's answer is the last step and no agent has to come back for it.

- **What may be attached** (`KINDS`) is a closed set of writes the service already makes:
  a move to a state (`transition`), a close with its summary (`close`), a tick of a step
  (`tick`), a put-off (`defer`), and a link added or removed (`link`, `unlink`), on the
  item asked about or on another item of its space. Nothing else: no script and no command
  can ride an option.
- **Asking** (`prepare`). Each action is checked against the store as the write it stands
  for would check it now, and refused with that write's words when it could not be made;
  what it names is stored resolved (a reference, a state's key, a step's whole id). Beside
  it the server stores what the asker saw of its item (`seen`), and the line the owner
  reads under the option (`line`, `text`), composed from the action itself and never from
  the agent's words (`composed.ACTIONS`): what is shown is what runs.
- **Answering** (`carry_out`). Only the owner answers such a question, in Valkama, and it
  is never declined or changed (`requests._carries`). The owner's answer carries out the
  actions of each option it chose, in order, as the owner's writes in the call that
  answers, each named as asked by the agent that asked (`service.asked_by`). Each is read
  again first (`inapplicable`): one whose item went another way since is not made, and
  says why. One that still applies is made under every refusal its write meets on its
  item, in a savepoint of its own: a refused one leaves nothing behind and says why, and
  the others still run. The answer stands either way.
- **What is left.** Every action records a line on the item asked about, `option_action`,
  `<outcome>: <line>`, and `: <why>` behind one not carried out, which the agent that
  asked hears with the answer, as it hears what a person did there
  (`option_history`). The request keeps
  each field's results (`option_results`), which the interface shows under the option.

The module sits beside `requests`, which calls it, and below no surface.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable, Mapping

from ..sqlite_snapshot import savepoint
from . import (
    calls,
    composed,
    conditions,
    deferral,
    model,
    option_history,
    read_model,
    request_model,
    service,
    states,
)

#: The writes an option may carry.
KINDS = ("transition", "close", "tick", "defer", "link", "unlink")
#: How one action of a chosen option ended: made, not made because its item went another
#: way since it was asked (`inapplicable`), or not made because its write was refused.
CARRIED_OUT, INAPPLICABLE, REFUSED = OUTCOMES = ("carried_out", "inapplicable", "refused")
#: The writes that move an item: one option moves one item once.
_MOVES = frozenset({"transition", "close", "defer"})
#: What each kind takes besides `do` and `item`, required and optional.
_KEYS: Mapping[str, tuple[frozenset[str], frozenset[str]]] = {
    "transition": (frozenset({"state"}), frozenset({"reason"})),
    "close": (frozenset({"summary"}), frozenset({"state"})),
    "tick": (frozenset({"step"}), frozenset()),
    "defer": (frozenset({"until", "reason"}), frozenset({"then", "when"})),
    "link": (frozenset({"other", "kind"}), frozenset()),
    "unlink": (frozenset({"other", "kind"}), frozenset()),
}
#: One action of each kind, which a refusal of its shape shows.
_EXAMPLES = {
    "transition": '{"do": "transition", "item": "MAIN-4", "state": "ready", "reason": "..."}',
    "close": '{"do": "close", "item": "MAIN-4", "state": "cancelled", "summary": {"done":'
    ' "...", "next": "..."}}',
    "tick": '{"do": "tick", "item": "MAIN-4", "step": "<step item_id>"}',
    "defer": '{"do": "defer", "item": "MAIN-4", "until": "2026-12-01", "reason": "..."}',
    "link": '{"do": "link", "item": "MAIN-4", "other": "MAIN-5", "kind": "blocks"}',
    "unlink": '{"do": "unlink", "item": "MAIN-4", "other": "MAIN-5", "kind": "blocks"}',
}


def carries(fields: object) -> bool:
    """Whether a question's fields, as stored, carry an action on any option."""

    return isinstance(fields, list) and any(
        isinstance(field, dict)
        and any(
            isinstance(option, dict) and option.get(request_model.ACTIONS)
            for option in field.get("options") or []
        )
        for field in fields
    )


def refuse_any(fields: list[dict], why: str) -> None:
    """Refuse fields that carry actions where no owner's answer would carry them out."""

    if carries(fields):
        raise model.PlanningError(f"[option_actions] {why}")


# -- asking --------------------------------------------------------------------------


def prepare(conn: sqlite3.Connection, item: sqlite3.Row, fields: list[dict]) -> list[dict]:
    """The fields with every option's actions checked and stored as checked.

    `item` is the item asked about. Each action is refused, naming its option, as the
    write it stands for refuses it now; the fields as stored still fit their size.
    """

    prepared = []
    for field in fields:
        options = []
        for option in field["options"]:
            raw = option.get(request_model.ACTIONS)
            if raw is None:
                options.append(option)
                continue
            actions = [_checked(conn, item, option["id"], action) for action in raw]
            _moves_once(option["id"], actions)
            options.append({**option, request_model.ACTIONS: actions})
        prepared.append({**field, "options": options})
    if len(model.dumps(prepared).encode("utf-8")) > request_model.MAX_FIELDS_BYTES:
        raise model.PlanningError("the fields of one question must fit in 64 KiB as stored")
    return prepared


def _checked(conn: sqlite3.Connection, asked: sqlite3.Row, option: str, raw: dict) -> dict:
    """One action as stored, or its refusal naming the option."""

    try:
        return _check(conn, asked, raw)
    except model.PlanningError as error:
        raise model.PlanningError(f"[option_actions] option {option}: {error}") from error


def _check(conn: sqlite3.Connection, asked: sqlite3.Row, raw: dict) -> dict:
    kind = raw.get("do")
    if kind not in KINDS:
        raise model.PlanningError(f"do is one of {', '.join(KINDS)}, as in {_EXAMPLES['close']}")
    required, optional = _KEYS[kind]
    given = set(raw) - {"do", "item"}
    if not required <= given or given - required - optional:
        raise model.PlanningError(f"{kind} takes {_listed(required, optional)}: {_EXAMPLES[kind]}")
    row = _target(conn, asked, raw.get("item"))
    if read_model.state_by_id(conn, str(row["state_id"]))["is_terminal"]:
        raise model.PlanningError(f"{read_model.reference(conn, row)} is closed")
    checked = _PREPARE[kind](conn, row, raw)
    reference = read_model.reference(conn, row)
    seen = _seen(conn, row, checked)
    shown = checked
    if kind == "defer" and "then" not in checked:
        # It leaves what was chosen as the work was put off, which the owner reads too.
        kept = deferral.held(conn, str(row["work_item_id"]))
        standing = None if kept is None or kept.then is None else kept.then.action
        shown = {**checked, "then": standing}
    line = _line(conn, kind, reference, str(row["title"]), shown, seen)
    return {
        "do": kind,
        "item": reference,
        **checked,
        "seen": seen,
        "line": line.message(),
        "text": line.text,
    }


def _listed(required: frozenset[str], optional: frozenset[str]) -> str:
    said = " and ".join(sorted(required))
    return f"{said}, and may add {', '.join(sorted(optional))}" if optional else said


def _target(conn: sqlite3.Connection, asked: sqlite3.Row, named: object) -> sqlite3.Row:
    """The item an action acts on: the one asked about, or another of its space."""

    if named is None:
        return asked
    row = read_model.item_row(conn, named)
    if row["planning_space_id"] != asked["planning_space_id"]:
        raise model.PlanningError(
            f"{read_model.reference(conn, row)} is in another space: an option acts on items"
            " of the space it is asked in"
        )
    return row


def _transition(conn: sqlite3.Connection, row: sqlite3.Row, raw: dict) -> dict:
    state = states.resolve(conn, str(row["workflow_id"]), raw["state"])
    category, key = str(state["category"]), str(state["key"])
    if state["is_terminal"]:
        raise model.PlanningError(f"{key} closes the item: close it, with its summary")
    if category == "deferred":
        raise model.PlanningError(f"{key} puts the item off: defer it, with until and reason")
    if category == "review":
        raise model.PlanningError(
            f"{key} is review, which asks the owner a question of its own: move it there yourself"
        )
    if state["state_id"] == row["state_id"]:
        raise model.PlanningError(f"{read_model.reference(conn, row)} stands in {key} already")
    reason = raw.get("reason")
    said = "" if reason is None else service.transition_reason(str(reason), key)
    return {"state": key, **({"reason": said} if said else {})}


def _close(conn: sqlite3.Connection, row: sqlite3.Row, raw: dict) -> dict:
    state = states.resolve(conn, str(row["workflow_id"]), raw.get("state") or "completed")
    if not state["is_terminal"]:
        raise model.PlanningError(f"{state['key']} does not close the item: use transition")
    summary = model.summary(raw["summary"])
    return {"state": str(state["key"]), "summary": summary}


def _tick(conn: sqlite3.Connection, row: sqlite3.Row, raw: dict) -> dict:
    steps = model.checklist(row["checklist"])
    reference = read_model.reference(conn, row)
    wanted = model.short_identifier(
        raw["step"], "step", (str(step["id"]) for step in steps), reference
    )
    [step] = [step for step in steps if step["id"] == wanted]
    if step["done"]:
        raise model.PlanningError(f"the step {wanted} of {reference} is ticked already")
    return {"step": wanted}


def _defer(conn: sqlite3.Connection, row: sqlite3.Row, raw: dict) -> dict:
    chosen, when = service.put_off_checked(
        conn, row, raw["until"], raw["reason"], raw.get("then"), raw.get("when")
    )
    return {
        "until": str(raw["until"]).strip(),
        "reason": str(raw["reason"]).strip(),
        **({} if chosen is None else {"then": chosen}),
        # Checked as the question is asked; the owner's answer sets it as it stands here.
        **({} if when is None else {"when": when.stored()}),
    }


def _link(conn: sqlite3.Connection, row: sqlite3.Row, raw: dict, *, remove: bool) -> dict:
    other = read_model.item_row(conn, raw["other"])
    kind = model.link_kind(raw["kind"])
    named, to = read_model.reference(conn, row), read_model.reference(conn, other)
    if other["work_item_id"] == row["work_item_id"]:
        raise model.PlanningError("a work item cannot be linked to itself")
    if other["planning_space_id"] != row["planning_space_id"]:
        raise model.PlanningError(f"{to} is in another space")
    there = service.stored_link(conn, str(row["work_item_id"]), str(other["work_item_id"]), kind)
    if remove and there is None:
        raise model.PlanningError(f"{named} has no link {kind} {to}")
    if not remove and there is not None:
        raise model.PlanningError(f"{named} has the link {kind} {to} already")
    return {"other": to, "kind": kind}


_PREPARE: Mapping[str, Callable[[sqlite3.Connection, sqlite3.Row, dict], dict]] = {
    "transition": _transition,
    "close": _close,
    "tick": _tick,
    "defer": _defer,
    "link": lambda conn, row, raw: _link(conn, row, raw, remove=False),
    "unlink": lambda conn, row, raw: _link(conn, row, raw, remove=True),
}


def _moves_once(option: str, actions: list[dict]) -> None:
    moved = [action["item"] for action in actions if action["do"] in _MOVES]
    twice = sorted({item for item in moved if moved.count(item) > 1})
    if twice:
        raise model.PlanningError(
            f"[option_actions] option {option} moves {', '.join(twice)} more than once:"
            " one option moves one item once"
        )


def _seen(conn: sqlite3.Connection, row: sqlite3.Row, checked: dict) -> dict:
    """What the asker saw of the item, which the answer must still find: where it stood,
    and the text of the step a tick ticks."""

    seen = {"state": str(read_model.state_by_id(conn, str(row["state_id"]))["key"])}
    if "step" in checked:
        steps = model.checklist(row["checklist"])
        [step] = [step for step in steps if step["id"] == checked["step"]]
        seen["step_text"] = str(step["text"])
    return seen


def _line(
    conn: sqlite3.Connection, kind: str, reference: str, title: str, checked: dict, seen: dict
) -> composed.Text:
    """The line under the option, composed from the action alone and what its item showed
    (`seen`: a tick's step by its text)."""

    named = f"{reference} «{title}»"
    if kind == "transition":
        reason = checked.get("reason")
        text = f"Move {named} to {checked['state']}" + (f": {reason}" if reason else "")
        return composed.action(
            kind, text, reference=reference, title=title, state=checked["state"], reason=reason
        )
    if kind == "close":
        summary = checked["summary"]
        text = f"Close {named} in {checked['state']}, with the summary: {summary['done']}"
        return composed.action(
            kind, text, reference=reference, title=title, state=checked["state"], summary=summary
        )
    if kind == "tick":
        step = str(seen["step_text"])
        return composed.action(
            kind, f"Tick «{step}» on {named}", reference=reference, title=title, step=step
        )
    if kind == "defer":
        asks = ", then ask" if checked["then"] == deferral.ASK else ""
        when = conditions.Stated.of(checked.get("when"))
        waits = None if when is None else conditions.said(conn, when.condition, when.params)
        either = "" if waits is None else f", or {waits.text}"
        text = f"Put {named} off until {checked['until']}{either}{asks}: {checked['reason']}"
        return composed.action(
            kind if waits is None else "defer_when",
            text,
            reference=reference,
            title=title,
            until=checked["until"],
            reason=checked["reason"],
            then=checked["then"],
            **({} if waits is None else {"when": waits.message()}),
        )
    verb = "Link" if kind == "link" else "Unlink"
    text = f"{verb} {named} {checked['kind']} {checked['other']}"
    return composed.action(
        kind, text, reference=reference, title=title, kind=checked["kind"], other=checked["other"]
    )


# -- answering -----------------------------------------------------------------------


def carry_out(
    conn: sqlite3.Connection, row: sqlite3.Row, answers: dict, author: str | None
) -> dict[str, list[dict]] | None:
    """Carry out the actions of each option the owner's answer `answers` chose, in the call
    that answers the question `row`; the results by field, None when it chose none.

    Each result is `{outcome, why}`, `why` null for one carried out. Each action records
    its line on the item asked about, and the request keeps the results.
    """

    asker = _asker(conn, row)
    results: dict[str, list[dict]] = {}
    for field in json.loads(row["fields_json"]):
        option = option_history.chosen(field, answers)
        if option is None:
            continue
        results[field["id"]] = [
            _carry(conn, str(row["work_item_id"]), action, asker, author)
            for action in option[request_model.ACTIONS]
        ]
    if not results:
        return None
    conn.execute(
        "UPDATE work_item_requests SET option_results = ? WHERE request_id = ?",
        (model.dumps(results), row["request_id"]),
    )
    return results


def _carry(
    conn: sqlite3.Connection, asked: str, action: dict, asker: str, author: str | None
) -> dict:
    """One action of the chosen option: made, or why not; its line on the item asked about."""

    why = inapplicable(conn, action)
    result: dict[str, str | None]
    if why is None:
        try:
            with savepoint(conn), service.asked_by(asker):
                _RUN[str(action["do"])](conn, action, author)
        except model.PlanningError as error:
            result = {"outcome": REFUSED, "why": str(error)}
        else:
            result = {"outcome": CARRIED_OUT, "why": None}
    else:
        result = {"outcome": INAPPLICABLE, "why": why}
    conn.execute(
        "INSERT INTO work_item_events(work_item_id,action,detail,author,call_id) VALUES(?,?,?,?,?)",
        (
            asked,
            model.event_action(option_history.EVENT),
            option_history.detail(action, result),
            model.actor(author),
            calls.call_id(conn, asked),
        ),
    )
    return result


def inapplicable(conn: sqlite3.Connection, action: Mapping[str, object]) -> str | None:
    """Why an action no longer applies to its item as it stands now; None while it does.

    Read when the owner answers, against what the asker saw: the item is gone or closed,
    a move finds it in another state than it stood in, a tick finds its step gone,
    reworded or ticked, a link finds it there already and an unlink gone already.
    """

    reference = str(action["item"])
    try:
        row = read_model.item_row(conn, reference)
    except model.PlanningError:
        return f"{reference} is gone"
    state = read_model.state_by_id(conn, str(row["state_id"]))
    seen = action.get("seen")
    seen = seen if isinstance(seen, Mapping) else {}
    if state["is_terminal"]:
        return f"{reference} closed in {state['key']} since"
    kind = action["do"]
    if kind in _MOVES and state["key"] != seen.get("state"):
        return f"{reference} moved from {seen.get('state')} to {state['key']} since"
    if kind == "tick":
        return _step_changed(row, action, seen, reference)
    if kind in ("link", "unlink"):
        return _link_changed(conn, row, action, reference)
    return None


def _step_changed(
    row: sqlite3.Row, action: Mapping[str, object], seen: Mapping[str, object], reference: str
) -> str | None:
    found = [step for step in model.checklist(row["checklist"]) if step["id"] == action["step"]]
    if not found:
        return f"the step is gone from {reference}"
    if found[0]["text"] != seen.get("step_text"):
        return f"the step of {reference} was reworded since"
    return f"the step of {reference} was ticked since" if found[0]["done"] else None


def _link_changed(
    conn: sqlite3.Connection, row: sqlite3.Row, action: Mapping[str, object], reference: str
) -> str | None:
    named = str(action["other"])
    try:
        other = read_model.item_row(conn, named)
    except model.PlanningError:
        return f"{named} is gone"
    kind = str(action["kind"])
    there = service.stored_link(conn, str(row["work_item_id"]), str(other["work_item_id"]), kind)
    if action["do"] == "link" and there is not None:
        return f"{reference} got the link {kind} {named} since"
    if action["do"] == "unlink" and there is None:
        return f"{reference} lost the link {kind} {named} since"
    return None


def _run_transition(
    conn: sqlite3.Connection, action: Mapping[str, object], author: str | None
) -> None:
    service.transition_work_item(
        conn,
        str(action["item"]),
        str(action["state"]),
        reason=str(action.get("reason") or ""),
        author=author,
    )


def _run_close(conn: sqlite3.Connection, action: Mapping[str, object], author: str | None) -> None:
    service.set_summary(conn, str(action["item"]), action["summary"], author=author)
    service.transition_work_item(conn, str(action["item"]), str(action["state"]), author=author)


def _run_tick(conn: sqlite3.Connection, action: Mapping[str, object], author: str | None) -> None:
    service.tick_checklist_item(conn, str(action["item"]), str(action["step"]), author=author)


def _run_defer(conn: sqlite3.Connection, action: Mapping[str, object], author: str | None) -> None:
    service.defer_work_item(
        conn,
        str(action["item"]),
        until=action["until"],
        reason=action["reason"],
        # A question asked before the field was names none.
        then=action.get("then"),
        when=conditions.Stated.of(action.get("when")),
        author=author,
    )


def _run_link(conn: sqlite3.Connection, action: Mapping[str, object], author: str | None) -> None:
    service.link_work_items(
        conn,
        str(action["item"]),
        str(action["other"]),
        str(action["kind"]),
        remove=action["do"] == "unlink",
        author=author,
    )


_RUN: Mapping[str, Callable[[sqlite3.Connection, Mapping[str, object], str | None], None]] = {
    "transition": _run_transition,
    "close": _run_close,
    "tick": _run_tick,
    "defer": _run_defer,
    "link": _run_link,
    "unlink": _run_link,
}

#: The call that asked a question: the one whose `request_created` names it.
_ASKING_CALL = (
    "SELECT c.identity_state, c.identity_source, c.session_id, c.agent_id"
    " FROM work_item_events e JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.action = 'request_created' AND e.detail = ? ORDER BY e.id LIMIT 1"
)


def _asker(conn: sqlite3.Connection, row: sqlite3.Row) -> str:
    """Who asked the question, as a holder is named, or its `author` where its call proved
    no session: the events of the writes its answer makes name them."""

    found = conn.execute(_ASKING_CALL, (str(row["request_id"]),)).fetchone()
    if found is not None and found["identity_state"] == calls.CONFIRMED and found["session_id"]:
        held = calls.channel_holder(
            str(found["identity_source"]), str(found["session_id"]), found["agent_id"]
        )
        if held is not None:
            return held
    return str(row["author"])
