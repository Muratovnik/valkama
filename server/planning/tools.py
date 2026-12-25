"""The agent-facing vocabulary of Planning: one tool per neutral operation.

Every tool is named for what it acts on — a WorkItem, a PlanningSpace — and
every one of them delegates to the same boundary the HTTP surface uses, so a
rule cannot hold in one and not the other. The Board era wrote the same
decisions twice and they drifted.

Declarative on purpose: the definitions are data and the handlers are one call
each. A write to a work item narrows its answer to an acknowledgement unless the
caller passes `verbose`, and a list or a search narrows each item to one row; the
boundary underneath still answers in full. The MCP surface decides *which*
catalogue to publish; nothing here knows that a catalogue can change.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable, Mapping

from . import (
    acknowledgements,
    api,
    calls,
    commits,
    conditions,
    continuation,
    deferral,
    github_condition,
    groups,
    images,
    item_projects,
    label_hints,
    label_topic,
    leases,
    mention_records,
    model,
    named_estimates,
    option_actions,
    package_condition,
    page_condition,
    person_events,
    plan_sections,
    planned_files,
    read_model,
    repeats,
    request_model,
    requests,
    service,
    start_word,
    states,
    triage,
    waiting,
    watches,
    words,
)

READ_ONLY = {"readOnlyHint": True, "idempotentHint": True, "openWorldHint": False}
WRITES = {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False}
DESTRUCTIVE = {"readOnlyHint": False, "destructiveHint": True, "openWorldHint": False}

_STR = {"type": "string"}


def _span(limits: tuple[int, int, int]) -> dict:
    """A whole number from the first of `limits` to the second, the third when not sent."""

    least, most, default = limits
    return {"type": "integer", "minimum": least, "maximum": most, "default": default}


def _text(limit: int, **rest: object) -> dict:
    """A string field held to `limit` characters, the limit the server refuses past."""

    return {"type": "string", "maxLength": limit, **rest}


_INT = {"type": "integer"}
_BOOL = {"type": "boolean"}
_CONTINUATION = {
    "type": "boolean",
    "description": "Include the latest report, direct blockers, recent discussions and open questions.",
}
_LABELS = {"type": "array", "items": _text(model.MAX_LABEL_LENGTH)}
#: What a write says of the labels it put, in the description of each tool that puts them.
_LABEL_HINTS = (
    " label_hints names each label the call put that is new to the space or like others in it,"
    " those under similar, with how many items carry each. When one means the same, take it"
    " instead: labels_add it and labels_remove yours in one update."
)
#: The label a list or a search keeps the items of.
_LABEL_FILTER = {
    "type": "string",
    "maxLength": model.MAX_LABEL_LENGTH,
    "description": "Only the items that carry this label themselves.",
}
#: The three ways an edit names labels: the whole set, or a change of the set the item has.
_EDITED_LABELS = {
    "labels": _LABELS
    | {
        "description": "The whole set: replaces every label the item has. To change some, send"
        " labels_add or labels_remove instead.",
    },
    "labels_add": _LABELS
    | {
        "description": "Labels to add; one already there stays once. Not with labels.",
    },
    "labels_remove": _LABELS
    | {
        "description": "Labels to take off; one the item lacks is ignored. Not with labels.",
    },
}
#: The projects an item changes, by their ids in the registry: the whole set.
_PROJECTS = {
    "type": "array",
    "items": _text(item_projects.PROJECT_ID_LIMIT),
    "maxItems": item_projects.MAX_PROJECTS,
    "description": f"The projects it changes, up to {item_projects.MAX_PROJECTS}, by their ids in"
    " the registry.",
}
WORK_ITEM_REFERENCE = {
    "type": "string",
    "maxLength": read_model.REFERENCE_LIMIT,
    "description": "A work item, by its reference (MAIN-142) or its work_item_id.",
}
_SPACE = {
    "type": "string",
    "maxLength": read_model.SPACE_REFERENCE_LIMIT,
    "description": "Planning space, by key (MAIN), name, or planning_space_id.",
}
#: What an item names as the work it stands under.
_PARENT = {
    "type": "string",
    "maxLength": read_model.REFERENCE_LIMIT,
    "description": "The goal or stage it stands under, by its reference (MAIN-142) or its"
    " work_item_id: open, of the same space, at any depth, never the item itself or"
    " one under it. An accepted item does not move under a goal or stage not"
    " accepted; an item in triage moved under goals and stages all accepted is"
    " accepted with them. A task holds no children: convert it first.",
}
#: The one basis of acceptance an agent names itself, read by a creation and a move.
_ACCEPTANCE = {
    "type": "string",
    "enum": [model.NAMED_BASIS],
    "description": "assignment: you accept this work as asked of you. Work under goals and stages"
    " that are all accepted and open is accepted as part of them, whatever this"
    " says, and a claim accepts what it starts without it. Otherwise an item you"
    " create with no state stays in triage unless you name it, and an item with no"
    " basis moved to ready, active, review, blocked or completed without it is"
    " refused with acceptance, force or not.",
}
_STATE = {
    "type": "string",
    "maxLength": states.REFERENCE_LIMIT,
    "description": "Workflow state, by key or state_id, or by a category ("
    + ", ".join(model.PUBLIC_CATEGORIES)
    + ") when exactly one state of the workflow has it. get_planning_space"
    " lists the states of the space's workflow; a name it lacks is refused with them.",
}
_EXPECTED_REVISION = {
    "type": "integer",
    "minimum": 0,
    "description": "Revision read from a previous read; rejects a stale write.",
}
_AUTHOR = {
    "type": "string",
    "maxLength": model.MAX_AUTHOR,
    "description": "Your name for this call, recorded in the history. A claim or a step is held by"
    " the session your client proved, whatever this says; by author only in a call"
    " with no confirmed session.",
}
_FORCE = {
    "type": "boolean",
    "description": "Carry a refusal through. The override is recorded as an event.",
}
#: What an agent says the work it takes will take: beside a claim, and anew while it holds it.
_ESTIMATE = {
    "type": "integer",
    "minimum": named_estimates.LEAST,
    "maximum": named_estimates.MOST,
    "description": "Agent minutes left from now until it closes, your subagents included: agent"
    " work, not human hours or waiting.",
}
#: The four levels of `priority`, each defined; a level added to model.PRIORITIES
#: must be defined here, which the schema test checks.
_PRIORITY_MEANING = (
    "How much the item matters, not when to do it: urgent blocks work or loses data; high is"
    " serious and could block work; medium noticeably affects work, with a workaround; low is"
    " minor. The queue takes urgent work first; otherwise work already started goes before"
    " priority."
)
_VERBOSE = {
    "type": "boolean",
    "description": "Answer with the item's card instead of the short acknowledgement.",
}
#: A step of the item named by its id, or by the start of it a card or a summary quotes.
#: A signal's name as the watch that waits for it and the signal that fires it take it.
_SIGNAL_NAME = _text(conditions.SIGNAL_LIMIT, pattern=conditions.SIGNAL_NAME.pattern)
_WATCH_ID = _text(watches.TEXT_LIMIT)
_STEP_ID = _text(
    model.UUID_LENGTH,
    description=f"A step's item_id, or its first {model.SHORT_ID_LEAST} or more characters"
    " when no other step of the item begins with them.",
)
#: One checklist step as a caller sends it: its text, or its text and whether it is done.
_STEP_TEXT = _text(model.MAX_CHECKLIST_TEXT)
_STEP = {
    "anyOf": [
        _STEP_TEXT,
        {
            "type": "object",
            "properties": {"text": _STEP_TEXT, "done": _BOOL},
            "required": ["text"],
        },
    ]
}
_STEPS_SAID = (
    "The steps, in order: text, or {text, done}. A step whose text repeats one the item has is"
    " that step, keeping its item_id, claim and tick; one sent done=true is recorded as done by"
    " you."
)
_STEPS = {
    "type": "array",
    "maxItems": model.MAX_CHECKLIST,
    "description": _STEPS_SAID,
    "items": _STEP,
}
#: The steps an edit sends, which may name a step by its item_id and say a new text only
#: clarifies it.
_EDITED_STEPS = {
    **_STEPS,
    "description": _STEPS_SAID
    + " A step sent by its item_id as id is that step under a new text; clarifies: true says the"
    " text only clarifies its wording.",
    "items": {
        "anyOf": [
            _STEP_TEXT,
            {
                "type": "object",
                "properties": {
                    "id": _STEP_ID,
                    "text": _STEP_TEXT,
                    "done": _BOOL,
                    "clarifies": _BOOL,
                },
                "required": ["text"],
            },
        ]
    },
}
#: Rows a list answers with when the caller names no limit.
COMPACT_LIMIT = 50
#: Rows a search answers with for each query when the caller names no limit. Most
#: of the rows of a search an agent goes on to name stand in its first ten.
COMPACT_SEARCH_LIMIT = 10
_VERBOSE_ROWS = {
    "type": "boolean",
    "description": "Answer with each item's list record instead of one compact row per item."
    " Without it the answer holds at most limit rows (default"
    f" {COMPACT_LIMIT}).",
}
_OFFSET = {
    "type": "integer",
    "minimum": 0,
    "description": "How many items to skip, for the next page: pass the next_offset"
    " of the previous answer with the same filters.",
}
#: The two parents a reply may name, one at a time.
_REPLY_TO = {
    "type": "integer",
    "minimum": 1,
    "description": "The id of the comment this replies to. Not together with reply_to_request.",
}
_REPLY_TO_REQUEST = {
    "type": "string",
    "maxLength": service.REPLY_TO_REQUEST_LIMIT,
    "description": "The id of the question this replies to. Not together with reply_to.",
}
#: Why the asker recommends an option or a verdict, which the owner reads on the mark.
_WHY = {
    "type": "string",
    "minLength": 1,
    "maxLength": request_model.MAX_OPTION_DESCRIPTION,
    "description": "Markdown: why you recommend it. Give it whenever you recommend; taken only"
    " beside recommended.",
}
#: The Valkama writes an option of a choice field carries out when the owner chooses it.
_OPTION_ACTIONS = {
    "type": "array",
    "minItems": 1,
    "maxItems": request_model.MAX_OPTION_ACTIONS,
    "description": "Only on an option of a choice field in a question to the owner: Valkama writes"
    " the owner's choice of this option carries out, in order, as the owner's. do"
    " is transition (state, reason), close (summary, state: a completed or"
    " cancelled one, completed by default), tick (step: a step's item_id), defer"
    " (until, reason, then, when: as defer takes them), link or unlink (other, kind)."
    " item is the item, of this space, it acts on: this one when left out. Each is"
    " checked now as its write would be. On the answer one whose item moved since, or that is refused, is"
    " not made, and you hear why. Only the owner answers such a question, never"
    " declined or changed.",
    "items": {
        "type": "object",
        "properties": {
            "do": {"type": "string", "enum": list(option_actions.KINDS)},
            "item": WORK_ITEM_REFERENCE,
            "state": _STR,
            "reason": _STR,
            "summary": {
                "type": "object",
                "properties": {
                    name: _text(model.SUMMARY_LIMIT) for name in ("done", "next", "why", "friction")
                },
                "required": ["done", "next"],
            },
            "step": _STR,
            "until": _STR,
            "then": {"type": "string", "enum": list(deferral.THEN)},
            "when": {"type": "object"},
            "other": WORK_ITEM_REFERENCE,
            "kind": {"type": "string", "enum": sorted(model.LINK_KINDS)},
        },
        "required": ["do"],
    },
}
#: One field of a question to the owner or to agent sessions.
_REQUEST_FIELD = {
    "type": "object",
    "properties": {
        "id": _text(request_model.MAX_KEY),
        "label": _text(request_model.MAX_LABEL),
        "type": {
            "type": "string",
            "enum": ["text", "choice", "multi_choice", "boolean", "verdict"],
            "description": "verdict: one row of a review, a point the owner accepts, puts off or"
            " rejects; its options is [] and its answer accept, later or reject.",
        },
        "required": _BOOL,
        "description": {
            "type": "string",
            "minLength": 1,
            "maxLength": request_model.MAX_OPTION_DESCRIPTION,
            "description": "Markdown: what the field asks, or the point a verdict decides.",
        },
        "group": {
            "type": "string",
            "minLength": 1,
            "maxLength": request_model.MAX_LABEL,
            "description": "The section heading; one group's fields stand together. A field under"
            " another leaves it out.",
        },
        "under": {
            "type": "object",
            "description": "Shown and answered only while the answer of an earlier verdict, choice"
            " or multi_choice field holds option: accept, later or reject under a"
            " verdict, an option id otherwise. One level. The steps or ways of a"
            " point go here, as one more entry of fields, never in a label or a"
            " description.",
            "properties": {"field": _STR, "option": _STR},
            "required": ["field", "option"],
        },
        "recommended": {
            "type": "string",
            "enum": list(request_model.VERDICTS),
            "description": "On a verdict only: what the asker recommends. A choice or"
            " multi_choice recommends on its options.",
        },
        "why": _WHY,
        "options": {
            "type": "array",
            "maxItems": 20,
            "items": {
                "type": "object",
                "properties": {
                    "id": _text(request_model.MAX_KEY),
                    "label": _text(request_model.MAX_LABEL),
                    "description": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": request_model.MAX_OPTION_DESCRIPTION,
                        "description": "Markdown: what choosing this option means or costs.",
                    },
                    "recommended": {
                        "type": "boolean",
                        "description": "The option the asker recommends. At most one in a"
                        " choice field; any number in a multi_choice field.",
                    },
                    "why": _WHY,
                    "actions": _OPTION_ACTIONS,
                },
                "required": ["id", "label"],
            },
        },
    },
    "required": ["id", "label", "type", "required", "options"],
}
#: A question's fields, as create_work_item_request and a batch's questions take them.
#: One schema for both: an agent shown a bare object guesses the keys and is refused.
_REQUEST_FIELDS = {
    "type": "array",
    "minItems": 1,
    "maxItems": request_model.MAX_FIELDS,
    "items": _REQUEST_FIELD,
}
#: What got in the way of the work, kept apart from what the work did.
_FRICTION = {
    "type": "string",
    "maxLength": model.SUMMARY_LIMIT,
    "description": "What hindered the work itself: none, or one line per hindrance. It goes here,"
    " not in done, next or why.",
}
# A parameter whose name reads as text but whose value is an object is the one an
# agent writes as bare text, most often once its client has compacted the schema out
# of view. Where the schema admits only an object the client may then fail to read
# the call as JSON, and it never reaches this server. So a transition and a summary
# also admit a text: a state's name is read as the move to it, and a summary's text
# is refused by the server with the object to send instead, so one retry suffices.
# Each such parameter shows its form.
#: What a summary takes: an object, shown as one.
_OUTCOME_FORM = (
    'An object, never bare text, which is refused: {"done": "what was done", "next": "what comes'
    ' next"}, with why and friction when they apply.'
)
#: A summary sent as text. The schema admits one because a client holding an object alone
#: there fails the call itself, where the server's refusal shows the object to send. Codex
#: prints this tool's fields as `{...} | string` without their descriptions, so the tool's
#: own description says that a summary is never bare text.
_BARE_TEXT = {
    "type": "string",
    "description": "That object as JSON text. Any other text is refused.",
}
#: A transition sent as a state's name alone, read as {"state": name}.
_STATE_ALONE = {
    **_STATE,
    "description": 'A state alone, read as {"state": it}.',
}
#: What a batch's one comment takes, and where it stands in the discussion.
_COMMENT_FORM = (
    'One comment, an object, never bare text: {"body": "the text"}, with the other keys beside'
    " body when they apply. Without a parent it is the root of a thread; reply_to or"
    " reply_to_request makes it a reply under that root. Threads are one level deep: a reply to a"
    " reply stands under that reply's root, which applied names. A reply carries no"
    " checklist_item_id."
)
#: What `until` takes wherever work is put off: a defer, and a later group, which puts
#: its items off as a defer does.
_UNTIL = _text(
    deferral.UNTIL_LIMIT,
    description="A day YYYY-MM-DD, coming back at 00:00 UTC; a time with its zone, such as"
    " 2026-12-01T09:00:00Z; a count of new comments and replies from 1 to 999, such as"
    " 3 comments; a count and a day or time, whichever comes first, such as 2026-12-01"
    " or 3 comments; or the reference or work_item_id of the open item whose close it"
    " waits on.",
)
#: The fields of the conditions of the world outside, by their types alone: the skill's table
#: and the refusal of a wrong call, both made from the registry, say what each kind takes.
_OUTSIDE = {
    "check": _text(conditions.TEXT_LIMIT),
    **dict.fromkeys(("repo", "commit"), _STR),
    "release": _text(github_condition.TAG_LIMIT),
    "registry": {"type": "string", "enum": list(package_condition.REGISTRY_NAMES)},
    "name": _text(package_condition.NAME_LIMIT),
    "newer_than": _text(package_condition.VERSION_LIMIT),
    **dict.fromkeys(("pr", "issue", "every_minutes"), _INT),
    "awaits": {"type": "string", "enum": ["merged", "closed", "answered"]},
    "url": _text(page_condition.URL_LIMIT),
    **dict.fromkeys(("field", "contains"), _text(page_condition.TEXT_LIMIT)),
    **{name: {"type": ["string", "number", "boolean"]} for name in ("at_least", "equals")},
    **dict.fromkeys(("exists", "changed"), _BOOL),
}
#: What a batch's defer takes, and what putting work off does.
_DEFER_FORM = (
    "Put the item off until a day, a time, a count of new comments on it, a count or a day"
    " whichever comes first, or another open item's close: until and reason are both required. when"
    " adds a condition a machine can check. On"
    " an item put off already, only what is named changes, then alone included. It"
    " moves to its deferred state and loses its claims; nothing takes it from the"
    " queue. When the wait is over, a cancelled or deleted item ending it as a close does,"
    " accepted work is ready again on the acceptance it had, a goal or stage open again, and work"
    " never accepted returns to triage; with then ask it waits as a question to the"
    " owner: do it, later or drop it. The record's comes_back says which: ready, triage or"
    " question. What the owner chose for then an agent cannot change. An item merged away passes"
    " the wait to the item it merged into. A claim or any transition out of deferred, a cancel included, ends the wait, but while"
    " the question to the owner is open an agent can neither claim the item nor move it anywhere"
    " but cancelled (acceptance_question); a new parent keeps the wait. A goal or stage is put off"
    " the same way: the work under it stays with whoever holds it, and the queue hands out none of"
    " it until it comes back. Refused for an item another session holds unless force. Not with"
    " transition, move_out or convert."
)
#: What a batch's convert takes, and what converting keeps and leaves.
_CONVERT_FORM = (
    "Turn a task into a goal or stage, or a goal or stage with nothing under it back into a task."
    " to is stage for a task under a parent, goal for one without, or task, bug or improvement."
    " The item keeps its number, text, history, links, refs and steps with their ticks; a bug or"
    " improvement kind becomes a label. Claims end, and the holder's session follows the new goal"
    " or stage. A held task leaves its unfinished work in a new task under it, held and started as"
    " it was: leftover names its title and steps, a claimed step always goes, and so do its"
    " projects. Refused while a question to the owner on it is open, in review or closed, and for"
    " an item another session holds unless force. Not with transition, defer or move_out."
)
#: What a batch's transition takes, and the guards it meets.
_TRANSITION_FORM = (
    'An object: {"state": "done"}, with reason, force, acceptance, to_check or cancels when they'
    ' apply; a state\'s name alone is read as {"state": name}. Every change of state goes here,'
    " except putting work off (defer) and taking it out of its goal or stage (move_out). The"
    " guards: an active state needs a holder after the write (executor). Review and a completed"
    " state need every checklist step ticked and a closing summary, and no step ticked by a holder"
    " whose claim lapsed (previous_holder): tick it again. Review also needs to_check, which"
    " becomes the owner's question on the item (review_question). A blocked state needs a stated"
    " reason, for a cause outside Valkama. A cancelled state needs only the summary, saying why"
    " the work stopped; its undone steps stay open. Entering deferred is refused: use defer. An"
    " agent cannot complete an item, convert it or move it out of review while a question to the"
    " owner on it is open (question). An item with no basis, in triage, deferred or cancelled out"
    " of triage, moved to ready, active, review, blocked or completed needs one (acceptance):"
    " inherited under goals and stages that are all accepted and open, else the acceptance you"
    " send. A move to triage takes the basis away. A goal or stage is accepted by a move to ready,"
    " after which it shows state null and its container_state; accepted out of triage or deferred,"
    " it accepts the work in triage under it, stopping at a deferred goal or stage. It then moves"
    " only to completed or cancelled, and one never accepted is cancelled, not completed. It"
    " completes only with nothing open under it (children): when the last item under it closes,"
    " awaiting_confirmation in the answer names it, and completing it is the confirmation."
    " Cancelling one with open work under it is refused with the list of what would close and a"
    " list_token (cancel_list): send the same transition with cancels set to that token; a list"
    " that changed meanwhile is refused again with the new one. An agent moves an item the owner"
    " is asked whether to do or to take up again only to cancelled (acceptance_question), and into"
    " an active state no work under a goal or stage that waits for the owner's word to start"
    " (start_on_word). force carries a refusal through and records it, except executor,"
    " acceptance, deferred, children, question, review_question, cancel_list, acceptance_question,"
    " start_on_word and the refusals that keep a goal or stage out of work. Any state but an"
    " active or blocked one also ends the item's claim and any step claim, whoever holds them. A"
    " close also ends its pending questions and lists. Reopening restores neither. An agent's"
    " close is refused with person_spoke while a person acted on the item in the interface after"
    " both that agent's last write there and what its Valkama hook last handed it; the refusal"
    " quotes it. Write a comment in a call of its own, then close in the next."
)
#: A list the owner ticks under a root comment, a report or a summary: a question of
#: one multi_choice field that nobody waits for.
_LIST = {
    "type": "object",
    "description": "Options the owner may tick under this root, written as a question's options."
    " Nobody waits for it: no alert, and it does not hold the item open. Refused on"
    " a reply and beside a closing transition.",
    "properties": {
        "label": _text(request_model.MAX_LABEL),
        "options": {
            "type": "array",
            "minItems": 1,
            "maxItems": requests.MAX_LIST_OPTIONS,
            "items": {
                "type": "object",
                "properties": {
                    "id": _text(request_model.MAX_KEY),
                    "label": _text(request_model.MAX_LABEL),
                    "description": _text(request_model.MAX_OPTION_DESCRIPTION),
                    "recommended": _BOOL,
                    "why": _WHY,
                },
                "required": ["id", "label"],
            },
        },
    },
    "required": ["label", "options"],
}
#: The other items a comment tells, beside what its text links.
_MENTIONS = {
    "type": "array",
    "maxItems": mention_records.MAX_AGENT_MENTIONS,
    "items": _text(read_model.REFERENCE_LIMIT),
    "description": "Other items to tell, by reference: their holders hear this comment at"
    " their next tool call, and it stays on the item for whoever takes it. A number in the body"
    f" tells nobody. A session names one item at most {mention_records.MAX_PER_HOUR} times an"
    " hour.",
}
#: The other items a summary or a description tells: the same, but a text saved again
#: tells only what the text it replaces did not name.
_TEXT_MENTIONS = {
    **_MENTIONS,
    "description": "Other items the summary or the description tells, by reference, as a comment's"
    " mentions do; a description's go with the description. A number in the text"
    " tells nobody. Saved again, it tells only the items the text it replaces did"
    " not name.",
}
_AWAITS_REPLY = {
    "type": "boolean",
    "description": "Set only before ending your turn to wait for another agent, never for"
    " information: wakes the holders here and of mentions once, and the first reply"
    " by another session or a person wakes you once.",
}
#: A field apply_work_item_changes takes in a second group as well: spelled out once, where
#: it first appears, and named there from the other group. Every agent reads the schema
#: whole on each load, so a copy costs its size every time and tells nothing new.
#: The refusal stays beside the pointer: a summary is most often sent with a closing transition.
_LIST_AS_COMMENTS = {
    "type": "object",
    "description": "The same as comment's list: refused on a reply and beside a closing transition.",
}
_MENTIONS_AS_UPDATES = {
    "type": "array",
    "maxItems": mention_records.MAX_AGENT_MENTIONS,
    "items": _text(read_model.REFERENCE_LIMIT),
    "description": "The same as update's mentions.",
}
#: The most open members one page of get_work_item_chain carries.
CHAIN_PAGE = 200
#: How many of a chain's newest series entries get_work_item_chain carries.
CHAIN_SERIES_ENTRIES = 30
#: One part of a work item by name, the form `parts` takes for each.
_PART = {"type": "string", "enum": list(read_model.PARTS)}
#: What every list and search says about paging, so an agent knows to keep going.
_PAGING = (
    " An answer holds one page: truncated is true when more items match, and"
    " next_offset is the offset to pass for the next page (null on the last one)."
    " Page until next_offset is null to read every match."
)


def _tool(
    name: str,
    title: str,
    description: str,
    annotations: dict,
    properties: dict,
    required: list[str] | None = None,
) -> dict:
    return {
        "name": name,
        "title": title,
        "annotations": dict(annotations, title=title),
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": properties,
            **({"required": required} if required else {}),
        },
    }


TOOLS = [
    _tool(
        "list_planning_spaces",
        "List planning spaces",
        "Every planning space with its key, its projects and default project, its launch"
        " place and how much work it holds. session_space names the space whose project"
        " root holds your session's folder.",
        READ_ONLY,
        {},
    ),
    _tool(
        "get_planning_space",
        "Read a planning space",
        "One space and its workflow: the states, their categories, and the"
        " transitions between them, its projects with their roots, its launch place, and"
        " labels, the ones most open items carry."
        " Read this before asking for a state by name.",
        READ_ONLY,
        {"space": _SPACE},
        ["space"],
    ),
    _tool(
        "create_planning_space",
        "Create a planning space",
        "A new space with the default workflow and no projects. Its key is derived from"
        " the name unless you name one. A project joins a space through the registry"
        " command: valkama projects bind <project> --space <KEY>.",
        WRITES,
        {"name": _text(model.MAX_TITLE), "key": _text(model.MAX_SPACE_KEY)},
        ["name"],
    ),
    _tool(
        "create_work_item",
        "Create a work item",
        "One unit of planned work. kind is task, bug or improvement for work an agent"
        " takes, goal or stage for work that holds other work: a goal stands under no"
        " parent and a stage under one, at any depth. A goal or stage is never claimed or"
        " worked itself; once accepted it shows state null and its container_state."
        " Without state, an item under goals and stages that are all accepted and open"
        " is accepted as part of them; another an agent files starts in triage unless"
        " acceptance accepts it. A goal you propose, or a task you file in an accepted"
        " goal, may wait for the owner: the answer says waits_for_owner and the item"
        " stays in triage until they answer. Accepted, a task starts in ready and a goal"
        " or stage stands accepted at once. A named state meets the refusals a move there does,"
        " and a new item is never created in review, blocked, completed or cancelled:"
        " create it, then move it there with transition (new_item)."
        " A goal you create is followed for your session from the start, as subscribe"
        " true would, so its news reaches you; a stage subscribes nobody."
        " claim, checklist and links act on the new item in the same call, all or"
        " nothing: it is created, then claimed, then given its steps, then linked,"
        " each as the same group of apply_work_item_changes does. A refused step"
        " creates nothing and names the"
        " step and the refusal's code. With any of them, the answer adds applied,"
        " what each changed. The answer's similar names up to three open items of the"
        " space whose title or description share the new title's words, best first,"
        " each by reference and title: read them, and merge the new item into one that"
        " is the same change. A hint, not a check: nothing is refused on it, and an"
        " empty list does not prove there is no duplicate." + _LABEL_HINTS + " projects"
        " names the projects"
        " the item changes. space is where it lies: leave it out and the server places it"
        " under its parent's space, else in the home space of its projects, else in your"
        " session's space. Projects of two spaces need space, one of them. A goal or"
        " stage names no projects. group, with kind goal, a checklist and no parent,"
        " proposes the goal for 2 to 20 tasks waiting for a triage review, or for one of"
        " priority high or urgent: they move under it, and the answer group names (do,"
        " later with until, drop) is carried out at once, or waits for the owner as waits_for_owner says.",
        WRITES,
        {
            "space": _SPACE,
            "title": _text(model.MAX_TITLE),
            "state": _STATE,
            "kind": {"type": "string", "enum": list(model.PUBLIC_KINDS)},
            "priority": {
                "type": "string",
                "enum": list(model.PRIORITIES),
                "description": _PRIORITY_MEANING,
            },
            "description": _text(model.MAX_DESCRIPTION),
            "labels": _LABELS,
            "projects": _PROJECTS,
            "source": {
                "type": "string",
                "maxLength": model.MAX_SOURCE,
                "description": "Anchor into the owning document, e.g."
                " docs/plan.md#kb:a7f3. Point at the immutable <!-- kb:xxxx -->"
                " comment; never copy the plan text into the item.",
            },
            "parent": _PARENT,
            "acceptance": _ACCEPTANCE,
            "split_from": {
                **WORK_ITEM_REFERENCE,
                "description": "An open task to split a part off. A part of the task at hand"
                " that another project, another holder or a later time takes is split off"
                " it, not filed apart: the new item stands beside"
                " it under the same parent, accepted as it is, and takes the steps named in"
                " steps with their ids and ticks. Refused for a task in review and with a"
                " parent, state or acceptance of its own. The answer names split_from and"
                " the moved_steps.",
            },
            "expected_revision": {
                **_EXPECTED_REVISION,
                "description": "With split_from: revision of the source task, checked before"
                " a part is created or any steps are moved.",
            },
            "steps": {
                "type": "array",
                "maxItems": model.MAX_CHECKLIST,
                "items": _STEP_ID,
                "description": "With split_from: the ids of its steps the part takes.",
            },
            "force": {
                "type": "boolean",
                "description": "With split_from: split a part off a task another session"
                " holds, recorded as overridden on it.",
            },
            "claim": {
                "type": "boolean",
                "description": "true claims the new item as claim_work_item does,"
                " which starts it: it is created in its first state and then moved"
                " to the active one. A goal or stage is refused and nothing is created.",
            },
            "estimate_minutes": _ESTIMATE
            | {"description": "With claim, as claim_work_item takes it."},
            "checklist": {
                "type": "object",
                "description": "The new item's steps, as apply_work_item_changes takes"
                ' them: the list alone, ["first condition", {"text": "…", "done": true}], or'
                ' {"items": [...]}; applied after the claim and before the links.',
                "properties": {"items": _STEPS},
                "required": ["items"],
            },
            "links": {
                "type": "array",
                "maxItems": api.MAX_APPLY_ENTRIES,
                "description": "Links from the new item, as apply_work_item_changes takes them:"
                " work found en route links discovered-from the item it was found from.",
                "items": {
                    "type": "object",
                    "properties": {
                        "other": WORK_ITEM_REFERENCE,
                        "kind": {"type": "string", "enum": sorted(model.LINK_KINDS)},
                    },
                    "required": ["other", "kind"],
                },
            },
            "group": {
                "type": "object",
                "description": "The tasks of the triage stack this new goal groups, each"
                " lying under no goal, and your answer about them, applied after the links."
                " The answer's applied.group names the items, the answer and carried_out.",
                "properties": {
                    "items": {
                        "type": "array",
                        "minItems": groups.FEWEST,
                        "maxItems": groups.MOST,
                        "items": WORK_ITEM_REFERENCE,
                    },
                    "answer": {"type": "string", "enum": list(groups.ANSWERS)},
                    "until": {
                        **_UNTIL,
                        "description": "With later alone. " + _UNTIL["description"],
                    },
                    "why": {"type": "string", "maxLength": groups.WHY_LIMIT},
                },
                "required": ["items", "answer", "why"],
            },
            "author": _AUTHOR,
            "verbose": _VERBOSE,
        },
        ["title"],
    ),
    _tool(
        "get_work_item",
        "Read a work item",
        "One item. By default its card: reference, title, kind, priority, state, open,"
        " container_state, acceptance, started_at, waits_for, cancelled_blockers (cancelled"
        " items still linked to block it), blocked_reason (why it stands blocked), awaited (what the watches its holder set"
        " still wait for), wait_outcomes (what its waits brought since it"
        " was last taken), blocked_before (why it was blocked before such an outcome put it back"
        " in the queue), workable,"
        " withheld, left_with_summary (only on an open task nobody holds that already has a"
        " closing summary), repeats (how many sessions wrote on a ready task nobody took),"
        " returned_from_review (what the owner said to fix, until it enters"
        " review again), projects, claim_ref, claim_state, last_claim_ref, lapsed_claim, labels, revision, parent,"
        " url, description, checklist (each condition with its id) and summary, and parts:"
        " every other part it has, with count and size. parts names what to read: "
        + ", ".join(read_model.PARTS[:-2])
        + " and, on a goal or stage, participants, and confirmation while it awaits"
        " confirmation: what was cancelled and moved out under it, with each reason, and"
        " its steps, 0 meaning its description is what to check; each comes as the field"
        " of that name"
        f" beside reference and revision. comments: the {read_model.PART_THREADS} threads"
        " with the newest activity, each root with replies (how many) and last_reply;"
        " thread one thread whole; comments_after every comment after that"
        f" id, roots and replies alike, at most {read_model.COMMENTS_PAGE} with truncated, 0"
        f" starting from the first. events: the newest {read_model.PART_EVENTS} history"
        " events, or the newest n, with events_total and events_truncated."
        " event_id reads a single history record on this item. questions: its"
        " questions in compact form: total, open (waiting for the owner), lists_open (lists on"
        " comments, which nobody waits for), at most"
        f" {requests.ITEM_QUESTIONS} items with the open ones first; requests asked of agent"
        " sessions stay out of them, and addressed_open counts the open ones; after a resume"
        " or a compaction, your session's Valkama note names the items with one asked of"
        " it in Waiting for your answer. claim: the"
        " lease, with"
        " expires_at. description_versions: the last 20 replaced descriptions, newest first,"
        " each with its revision, replaced_by and replaced_at. sections: the description's"
        " sections, by heading or, without"
        " headings, by paragraph, each with its key and size; section reads the ones named,"
        " so a long description is refreshed without reading it all. Each comment names its"
        " parent in reply_to or reply_to_request (null on a root), by_person and"
        " mentions, the items it told. A comment mode, events or section"
        " without parts reads that part alone. An accepted"
        " open goal or stage shows state null and container_state: not_started,"
        " in_progress or awaiting_confirmation. workable says whether its space's queue may"
        " give it now and withheld why not: goal_or_stage, not_ready, held, waits,"
        " question, watch, start_on_word,"
        " no_start, ancestor_triage, ancestor_deferred,"
        " ancestor_start_on_word, ancestor_cancelling,"
        " ancestor_waits, ancestor_closed or queue_off. On a goal or stage start_on_word"
        " says since when it waits for the owner's word to start, null when it does not:"
        " no agent starts work under it. claim.expires_at is when the claim lapses if its session stays"
        " silent, or, for a claim no session proved, the owner's own included, if the item"
        " stays quiet; null while an open question to the owner stops that count. A"
        " checklist step with by_previous_holder was ticked by a holder whose claim"
        " lapsed: tick it again to confirm it before review or closing. lapsed_claim"
        " names the holder whose claim the sweep released, why and when, until the next"
        " claim. work, on a task at work, says whether anybody works on it now or did in the"
        " last half hour, since when nobody has, and what it waits for: question, blocked,"
        " watch, unmerged, merged, not_started or idle. The last three with no work for a day go"
        " back to the queue. unmerged_work, on a task nobody holds, names the commits an"
        " earlier holder left off the main branch and who that was.",
        READ_ONLY,
        {
            "id": WORK_ITEM_REFERENCE,
            "continuation": _CONTINUATION,
            "session_check": {
                "type": "boolean",
                "description": "Proved caller's remaining work here and unattached commits to check.",
            },
            "parts": {
                "anyOf": [_PART, {"type": "array", "items": _PART}],
                "description": "What to read: card, the default, or any other part by"
                " name; one name reads as a list of it.",
            },
            "thread": {
                "type": "integer",
                "minimum": 1,
                "description": "A comment id: read its thread, the root and every reply"
                " oldest first; a reply's id reads its root's thread. Not together with"
                " comments_after.",
            },
            "comments_after": {
                "type": "integer",
                "minimum": 0,
                "description": "A comment id: read one flat page of the comments after it,"
                " oldest first, 0 starting from the first.",
            },
            "events": {
                "type": "integer",
                "minimum": 1,
                "maximum": read_model.PART_EVENTS_MOST,
                "description": "How many of the newest history events to read.",
            },
            "event_id": {
                "type": "integer",
                "minimum": 1,
                "description": "The exact history event id from a Valkama notice. Leave events out.",
            },
            "section": {
                "anyOf": [_STR, {"type": "array", "items": _STR, "minItems": 1}],
                "description": "A key of the description's sections, as the sections part"
                " names them, or a list of keys: read those sections with their text, in the"
                " description's order.",
            },
        },
        ["id"],
    ),
    _tool(
        "read_work_item_image",
        "Read a picture on a work item",
        "One picture pasted into the item's description or discussion, as an image the"
        " client shows you, with its sha256, media_type and size. Name it by the sha256"
        " from get_work_item's images, or the last part of its /api/images/ path.",
        READ_ONLY,
        {
            "id": WORK_ITEM_REFERENCE,
            "sha256": {
                "type": "string",
                "pattern": "^[0-9a-f]{64}$",
                "description": "The picture's SHA-256, as get_work_item lists it.",
            },
        },
        ["id", "sha256"],
    ),
    _tool(
        "list_work_items",
        "List work items",
        "Items in state order, and inside a state in the order of work (see"
        " claim_ready_work_item), filtered by state, category, kind, holder, parent or label. One"
        " compact row per item: reference, title, kind, state, priority, parent, holder and"
        " labels when it has some;"
        " an accepted open goal or stage has state null and adds its container_state. A row"
        " the queue gives adds queue_order, its place in its space's queue; any other row"
        " adds withheld, why the queue does not give it. left_with_summary marks an open task"
        " nobody holds that already has a closing summary: read it before taking the task."
        " repeats: how many sessions wrote on a ready task nobody took, from"
        f" {repeats.RAISED_AT} on. work, on a task at work, says whether anybody works on it"
        " and what it waits for; unplaced_agents counts the subagents that work on no known"
        " task."
        " With space, the list holds that"
        " space's items and other spaces' items that name one of its projects, marked"
        " other_space. project keeps the items that name that project, in every space"
        " unless space is given; a goal or stage names what a task under it names."
        " kind=goal lists the goals, kind=stage the stages. triage_stack unseen lists the"
        " items a triage review is to decide that no review marked, oldest first; seen lists"
        " the marked ones."
        f" A page holds at most {service.MAX_LIST_PAGE} items." + _PAGING,
        READ_ONLY,
        {
            "space": _SPACE,
            "state": _STATE,
            "category": {"type": "string", "enum": list(model.PUBLIC_CATEGORIES)},
            "kind": {"type": "string", "enum": list(model.PUBLIC_KINDS)},
            "owner": {
                "type": "string",
                "maxLength": model.MAX_AUTHOR,
                "description": "Only items held by this holder, spelled exactly as"
                " claim_ref is: a confirmed session holds as 'codex (session <id>)',"
                " which a claim's acknowledgement returns.",
            },
            "parent": {
                "type": "string",
                "maxLength": read_model.REFERENCE_LIMIT,
                "description": "Only the children of this item, by its reference (MAIN-142)"
                " or its work_item_id.",
            },
            "project": {
                "type": "string",
                "maxLength": item_projects.PROJECT_ID_LIMIT,
                "description": "Only the items that name this project, by its id in the"
                " project registry.",
            },
            "triage_stack": {"type": "string", "enum": [triage.UNSEEN, triage.SEEN]},
            "label": _LABEL_FILTER,
            "limit": _INT,
            "offset": _OFFSET,
            "verbose": _VERBOSE_ROWS,
        },
    ),
    _tool(
        "get_work_item_chain",
        "Read a chain of work",
        "What one item's work grew into and whether it converges. scope=tree counts"
        " everything under the item, at any depth; scope=chain (the default) adds,"
        " transitively, every item discovered from it or from a member and every child"
        " of a member; relates-to, duplicates and blocks never widen it. Answers with"
        " total, closed, open, workable, by_category, by_container_state (accepted"
        " goals and stages by what they derive), by_project (member tasks per project,"
        " a task of several projects in each), origins (members grouped by parent),"
        f" the newest {CHAIN_SERIES_ENTRIES} entries of series (one per day with a"
        " change among the member tasks) and recent: the last 7 UTC"
        " days' created and closed tasks and a trend of growing, converging or steady."
        " open_members lists the open members, active first, then review, then"
        " workable, then the rest, each in the order of work; a row's queue_order is its"
        " place in its space's queue, null when the queue does not give it; at most"
        f" {CHAIN_PAGE} per page." + _PAGING,
        READ_ONLY,
        {
            "id": WORK_ITEM_REFERENCE,
            "scope": {"type": "string", "enum": ["chain", "tree"]},
            "offset": _OFFSET,
            "limit": {
                "type": "integer",
                "description": f"Open members per page, {COMPACT_LIMIT} by default; a"
                f" larger limit is answered with at most {CHAIN_PAGE}.",
            },
        },
        ["id"],
    ),
    _tool(
        "search_work_items",
        "Search work items",
        "Find the items holding every word of the query, in any order and in any of their"
        " title, description, labels, projects, summary, comments and questions (a question's"
        " prompt, field and option text and its answer and note), best match first: an item"
        " whose title holds more of the words before one whose title holds fewer, among"
        " equals an open one before a closed one. Each word"
        " matches by its first five letters, so searching finds search; two or three telling"
        " words find more than a sentence. A query that is exactly a reference, such as"
        " MAIN-12 in any case, is read as one phrase and answers that item first; a number"
        " alone, such as 12, answers the item of that number first in each space."
        " queries asks several at once, such as a topic in two languages or a list of"
        " references: each item comes once and names in found_by the queries that found it."
        " When every word of a query of several words finds fewer than"
        f" {service.ANY_WORD_BELOW} items, any_word adds up to {service.ANY_WORD_LIMIT} items"
        " whose title or description holds any of its words, best first: a looser pick,"
        " not a match. similar: true reads the query as the title of an item you are about"
        " to file and answers that pick alone, the one create_work_item's similar makes"
        " after the write; closed items too unless open: true."
        " One compact row per item: reference, title, kind and state, then only what"
        " says something: the priority, parent, holder and withheld of an open item,"
        " claim_state when the claim is not live, labels, and the stretch of the comment"
        " or question holding the words when that is where they are. try_label, when there,"
        " names the label the query's topic stands under: list_work_items with it gives its"
        " open_items open items, more than this page shows."
        f" A page holds {COMPACT_SEARCH_LIMIT} items a query by default and at most"
        f" {service.MAX_SEARCH_PAGE}." + _PAGING,
        READ_ONLY,
        {
            "query": _text(service.MAX_QUERY),
            "queries": {
                "type": "array",
                "items": _text(service.MAX_QUERY),
                "minItems": 1,
                "maxItems": service.MAX_QUERIES,
                # Codex prints a field's description and never its maxItems.
                "description": f"Up to {service.MAX_QUERIES} queries in one call, query counted"
                " among them, each read as query is, with the same filters and page; with"
                " query, query is the first of them.",
            },
            "similar": {
                "type": "boolean",
                "description": "Read the query as the title of an item about to be filed:"
                " the items whose title or description holds any of its words, best first.",
            },
            "space": _SPACE,
            "label": _LABEL_FILTER,
            "exact": {
                "type": "boolean",
                "description": "Match the query as one substring, as written but for the"
                " case of ASCII letters, not by words: a path such as tmp/worktrees/name.",
            },
            "open": {
                "type": "boolean",
                "description": "true keeps the open items, false the closed ones.",
            },
            "limit": _INT,
            "offset": _OFFSET,
            "verbose": {
                "type": "boolean",
                "description": "Answer with each item's list record instead of one compact"
                " row per item. Without it the answer holds at most limit rows a query"
                f" (default {COMPACT_SEARCH_LIMIT}).",
            },
        },
    ),
    _tool(
        "claim_work_item",
        "Claim a work item",
        "Take ownership before working it. Refuses if somebody else holds it;"
        " force takes it over and records the takeover, release hands it back."
        " previous_claim in the answer names the session that held it before and the commits"
        " it left off the main branch: look at its branches before doing the work again."
        " left_outcomes there says what the task's watches and its being put off brought since it was last taken, told"
        " once, with blocked_before when that put a blocked task back in the queue, and"
        " left_waits the conditions its watches still wait for: what you would begin may be"
        " waiting for them."
        " ask_owner_first there says the task was put off until the owner says to do it, and why:"
        " ask them before you start, since your claim ended that wait."
        " A subagent is refused what its own session, or another running agent of it, holds:"
        " handed one step, take that step; handed the whole task, send force."
        " Only a task is held: a goal or stage is refused, a task in review too (the"
        " owner's answer returns it to ready), and a closed one until it is reopened."
        " Claiming a task in a triage, deferred or ready state starts it: it moves to the"
        " workflow's first active state it can reach, and the answer's started"
        " names both states, and left_with_summary there says the task already had a closing"
        " summary: read it before doing the work again; with no active state to reach the"
        " claim is refused. One"
        " not under goals and stages that are all accepted and open is accepted by"
        " assignment. A blocked task stays blocked. Releasing an active task puts it back"
        " in the first ready state, named in requeued, unless one of its checklist steps"
        " is still claimed by other than a stopped subagent; with no ready state to reach the"
        " release is refused, since"
        " nothing at work stands unheld, and so is taking over a stale claim there. A"
        " released blocked task stays blocked, held by nobody, until your watch on it ends or the"
        " owner answers your question with nobody to see it, or nobody writes on it for 30 days. A"
        " released task whose watch of yours still waits is not given by the queue until then; one"
        " that waits for a signal, until a day after your session ends. A transition to any state"
        " but an active or blocked one releases the item already: no release follows it."
        " The answer names the root of each project the task changes in project_roots:"
        " read each one's instructions before editing it. A valkama-files block in the task"
        " description declares repository-relative files; file_overlaps names each shared path,"
        " the other active task and its holder."
        " The answer carries from_person when"
        " a person acted on the item in the interface since an agent last wrote to it:"
        " their words about this work, to read before the next step, each text whole up to"
        " 1500 characters and marked cut past them."
        " It carries waiting when a person's words on a goal or stage above the work found"
        " nobody working there: read them before you start. Refused while the owner has not"
        " answered whether the item, or the goal or stage over an item not yet accepted, is"
        " to be done (acceptance_question). Refused, force or not, while a goal or stage over"
        " it waits for the owner's word to start (start_on_word): do not start. Name"
        " estimate_minutes; where the owner requires it, a claim without one is refused"
        " (estimate), force or not. Claiming again a task you hold needs none, and a new number"
        " says what is left now.",
        WRITES,
        {
            "id": WORK_ITEM_REFERENCE,
            "continuation": _CONTINUATION,
            "author": _AUTHOR,
            "force": _FORCE,
            "release": _BOOL,
            "estimate_minutes": _ESTIMATE,
            "expected_revision": _EXPECTED_REVISION,
            "verbose": _VERBOSE,
        },
        ["id"],
    ),
    _tool(
        "claim_ready_work_item",
        "Claim the next ready work item",
        "Choose and claim in one step the next task the queue gives: a task in a ready"
        " state, unheld, with nothing unfinished blocking it, no open question to the"
        " owner and no watch its last holder left waiting, under no goal or stage that is in triage, deferred, closed, blocked or"
        " waiting for the owner's word to start."
        " Order: urgent first, then a task with repeats, then work already started, then tasks of a goal or stage"
        " already under way, then by priority, oldest first. The queue is one space's:"
        " space, else the space of within, else the space whose project root holds your"
        " session's folder (session_space in list_planning_spaces). within (a goal or"
        " stage, at any depth), label and project narrow it; project keeps the tasks that"
        " name that project. A task of any space is claimed by number with claim_work_item."
        " Refused with queue_off where the owner hands out work by hand."
        " The claim starts the task as claim_work_item does. estimate_due in the answer: name"
        " estimate_minutes in your first write to it, with apply_work_item_changes. The answer names the root of"
        " each project the task changes in project_roots: read each one's instructions"
        " before editing it. started.left_with_summary in work_item says the task already had a"
        " closing summary: read its summary before doing the work again."
        " left_outcomes and left_waits are what claim_work_item says."
        " Answers with nothing when no task is workable; a record's"
        " withheld says why an item is not given."
        " The answer carries waiting when a person's words on a goal or stage above the"
        " work found nobody working there: read them before you start.",
        WRITES,
        {
            "space": _SPACE,
            "within": {
                "type": "string",
                "maxLength": read_model.REFERENCE_LIMIT,
                "description": "A goal or stage, by its reference (MAIN-142) or its"
                " work_item_id: only the tasks under it, at any depth. Beside space it must"
                " be of that space.",
            },
            "label": {
                "type": "string",
                "maxLength": model.MAX_LABEL_LENGTH,
                "description": "Only the tasks that carry this label themselves, not through a"
                " goal or stage over them.",
            },
            "project": {
                "type": "string",
                "maxLength": item_projects.PROJECT_ID_LIMIT,
                "description": "Only the tasks that name this project, by its id in the project"
                " registry; a task that names none is kept by no project.",
            },
            "author": _AUTHOR,
            "continuation": _CONTINUATION,
        },
    ),
    _tool(
        "claim_work_item_checklist_item",
        "Claim one checklist step",
        "Take one step so two agents can split an item without either inventing"
        " a percentage. Refuses another holder's step unless force, though the step of a"
        " subagent that stopped or of a lapsed session needs none, and, as a claim of"
        " the item does, every step of a goal or stage and of a task in review or closed."
        " Claiming a step of a task in a triage, deferred or ready state starts the task"
        " as claiming it would. When the last held step of an active task nobody holds"
        " is released, the task goes back to the first ready state, named in requeued;"
        " with no ready state to reach the release is refused."
        " The answer carries waiting when a person's words on a goal or stage above the"
        " work found nobody working there: read them before you start.",
        WRITES,
        {
            "id": WORK_ITEM_REFERENCE,
            "item_id": _STEP_ID,
            "author": _AUTHOR,
            "force": _FORCE,
            "release": _BOOL,
            "estimate_minutes": _ESTIMATE
            | {"description": "Your own agent minutes from now until you tick this step."},
            "expected_revision": _EXPECTED_REVISION,
            "verbose": _VERBOSE,
        },
        ["id", "item_id"],
    ),
    _tool(
        "merge_work_items",
        "Merge work items into one",
        "Fold items that are one change — one cause, one fix — into the item that"
        " survives (id), all or nothing. Their checklist steps, keeping ids, ticks"
        " and step claims, their discussion threads whole, questions with their"
        " replies, refs, commits, links and projects move to it; each merged item is linked"
        " duplicates to it, gets a summary naming it, is released and closes in its"
        " cancelled state. A project more than one of them names keeps the strongest"
        " source: named, then commits, then migrated. Their history, reports with their threads, description and parent"
        " stay on them. Refused before anything is written:"
        " an item in another space, a closed item, a merged item with children, a goal"
        " or stage with a task (goals and stages merge only with each other),"
        f" more than {model.MAX_CHECKLIST} steps in all, or an item another session"
        " holds unless force; refused with person_spoke, as a close is, for a merged"
        " item a person acted on that you have not been told of, unless force. The"
        " answer lists what each item moved. An item put off until a merged item waits"
        " for the survivor instead, and so does a watch; the watches waiting on a merged item"
        " wait on the survivor, where a signal sent to the merged item still finds them. A"
        " condition in when that the survivor could not take is named in warnings.",
        WRITES,
        {
            "id": {
                "type": "string",
                "maxLength": read_model.REFERENCE_LIMIT,
                "description": "The item that survives, by its reference (MAIN-142) or"
                " its work_item_id.",
            },
            "items": {
                "type": "array",
                "minItems": 1,
                "maxItems": service.MAX_MERGE_ITEMS,
                "items": _text(read_model.REFERENCE_LIMIT),
                "description": f"The items, up to {service.MAX_MERGE_ITEMS}, that merge into id and"
                " close as its duplicates.",
            },
            "reason": {
                "type": "string",
                "maxLength": service.MERGE_REASON_LIMIT,
                "description": "Why they are one change; recorded on both sides.",
            },
            "force": _FORCE,
            "expected_revision": {
                **_EXPECTED_REVISION,
                "description": "The survivor's revision from a previous read; rejects a"
                " stale merge.",
            },
            "author": _AUTHOR,
            "verbose": _VERBOSE,
        },
        ["id", "items"],
    ),
    _tool(
        "apply_work_item_changes",
        "Apply several changes to a work item",
        "Several writes to one item in one call, all or nothing. The groups apply in this order:"
        " claim, estimate_minutes, subscribe, update, convert, checklist, checklist_add,"
        " checklist_ticks, refs, commits, links, comment or comments, questions, summary,"
        " triage_seen, then one of transition, defer or move_out, then start. summary is an"
        " object, {done, next}, never bare text. So a closing transition sees the ticks and the"
        " summary sent with it, and a transition sent with claim moves an item the claim has"
        " already started; a closing transition releases the claim, so no release call follows. A"
        " refused step writes nothing and names the step and the refusal's code. A subagent is"
        " refused update, convert, summary, any state change, and a checklist that takes off or"
        " rewords a step, on what its own session or another running agent of it holds, as"
        " claim_work_item says. Name at least one group. applied says what each group changed,"
        " and from_person what a person did on the item since an agent last wrote, a text past 1500 characters marked cut. The call is one"
        " write: its comment does not lift a closing transition's person_spoke refusal, so send"
        " the comment in a call of its own and close in the next. A write that is the owner's to"
        " make, by a setting only the server reads, is not made: waits_for_owner names the"
        " question the owner answers, and the server makes it then if it still applies. A cancel"
        " of work other sessions hold may wait for them instead (waits_for_sessions). A call that"
        " closes the item while another of its writes waits is refused whole. checklist_reason"
        " says why a step is removed or rewritten; a step sent by its id with"
        " clarifies: true only clarifies its wording and is written at once. checklist.following and"
        " transition.following name the owner's answer such a change, or a cancel, carries"
        " out, which is then asked no more. While the owner has not answered whether an item"
        " is to be done, only a cancel moves it out of triage (acceptance_question)."
        + _LABEL_HINTS,
        WRITES,
        {
            "id": WORK_ITEM_REFERENCE,
            "claim": {
                "type": "boolean",
                "description": "true claims the item as claim_work_item does, starting a triage,"
                " deferred or ready one; the answer then carries waiting as"
                " claim_work_item's does.",
            },
            "estimate_minutes": _ESTIMATE
            | {
                "description": "With claim, as claim_work_item takes it; alone, on a task you hold,"
                " what is left now.",
            },
            "subscribe": {
                "type": "boolean",
                "description": "true: this session hears other sessions' news on the item as its"
                " holder would, a person's acts at its next call. false stops that;"
                " on an item the session holds, or a goal or stage it holds work"
                " under, it mutes other sessions' news there while it holds it (a"
                " person's acts and the replies to its own awaits_reply still"
                " come); on a goal or stage it only follows, it stops following."
                " Lapses with the session.",
            },
            "update": {
                "type": "object",
                "description": "Edit the fields a state transition does not own;"
                " applied.update names the fields sent.",
                "properties": {
                    "title": _text(model.MAX_TITLE),
                    "description": _text(model.MAX_DESCRIPTION),
                    "source": {
                        "type": "string",
                        "maxLength": model.MAX_SOURCE,
                        "description": "Anchor into the owning document, e.g."
                        " docs/plan.md#kb:a7f3. Update the existing marker without"
                        " changing the item's identity or copying plan text into it.",
                    },
                    "priority": {
                        "type": "string",
                        "enum": list(model.PRIORITIES),
                        "description": _PRIORITY_MEANING,
                    },
                    **_EDITED_LABELS,
                    "kind": {
                        "type": "string",
                        "enum": sorted(model.TASK_KINDS),
                        "description": "A task's kind, changed among these; convert makes a goal"
                        " or stage of a task, and back.",
                    },
                    "parent": _PARENT,
                    "projects": _PROJECTS
                    | {
                        "description": "projects replaces the projects the item names;"
                        " the item stays in its space.",
                    },
                    "mentions": _TEXT_MENTIONS,
                },
            },
            "convert": {
                "type": "object",
                "description": _CONVERT_FORM,
                "properties": {
                    "to": {"type": "string", "enum": list(model.PUBLIC_KINDS)},
                    "leftover": {
                        "type": "object",
                        "description": "The new task a held task leaves, or a task nobody holds"
                        " when this is sent: its title, by default the task's own, and"
                        " the item_ids of the steps that go there.",
                        "properties": {
                            "title": _text(model.MAX_TITLE),
                            "steps": {"type": "array", "items": _STEP_ID, "maxItems": 100},
                        },
                    },
                    "force": _FORCE,
                },
                "required": ["to"],
            },
            "checklist": {
                "type": "object",
                "description": "Set the steps, after the claim and before the ticks: the list"
                ' alone, ["first condition", {"text": "…", "done": true}], or'
                ' {"items": [...], "force": true} when force must carry a refusal'
                " through. The list replaces the item's: an open step left out is"
                " taken off, and entering review or completing names it in"
                " conditions_changed, so read the item first; checklist_add appends"
                " without the old steps. checklist_ticks in the same call cannot"
                " name a new step: send it done=true instead. Leaving out a claimed"
                " or completed step is refused, naming it; force discards it.",
                "properties": {
                    "items": _EDITED_STEPS,
                    "force": _FORCE,
                    "following": {
                        "type": "string",
                        "maxLength": service.FOLLOWING_LIMIT,
                        "description": "With removing or rewording a step of a goal or stage only:"
                        " the request_id of the owner's answered question it"
                        " carries out, on this item, a goal or stage over it, or"
                        " one whose text names this item. The change is then"
                        " written at once; any other request_id is refused.",
                    },
                },
                "required": ["items"],
            },
            "checklist_add": {
                "type": "object",
                "description": 'Add steps without sending the item\'s: {"items": ["…", {"text":'
                ' "…", "done": true}], "after": "<item_id>"}, at the end without'
                " after. A text one of the item's steps has is refused."
                " applied.checklist_add lists each new step's item_id.",
                "properties": {
                    "items": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": model.MAX_CHECKLIST,
                        "items": _STEP,
                    },
                    "after": _STEP_ID,
                },
                "required": ["items"],
            },
            "checklist_reason": {
                "type": "string",
                "maxLength": service.STEPS_REASON_LIMIT,
                "description": "With checklist only: why it removes a step, or rewrites one"
                " without clarifies. Required then; the owner reads it.",
            },
            "checklist_ticks": {
                "type": "array",
                "maxItems": api.MAX_APPLY_ENTRIES,
                "description": "Steps to complete, or to reopen with done=false; a step's item_id"
                " alone, as text, ticks it. A tick clears the step's claim; when"
                " that was the last hold on an active task, the batch's end puts"
                " the task back in the first ready state, and with none to reach it"
                " is refused. Ticking a step again confirms a tick its lapsed"
                " holder made (by_previous_holder). A step another agent, your own"
                " subagent included, added during the work to a task it did not"
                " file is ticked only with evidence.",
                "items": {
                    "anyOf": [
                        {
                            "type": "object",
                            "properties": {
                                "item_id": _STEP_ID,
                                "done": _BOOL,
                                "force": _FORCE,
                                "evidence": {
                                    "description": "A run ID from the card's verification.runs, or"
                                    " in skip why this condition has no check or what"
                                    " closes it: a commit, an item or a reason.",
                                    "oneOf": [
                                        {
                                            "type": "object",
                                            "properties": {
                                                "receipt": {"type": "integer", "minimum": 1}
                                            },
                                            "required": ["receipt"],
                                            "additionalProperties": False,
                                        },
                                        {
                                            "type": "object",
                                            "properties": {"skip": _text(400)},
                                            "required": ["skip"],
                                            "additionalProperties": False,
                                        },
                                    ],
                                },
                            },
                            "required": ["item_id"],
                        },
                        _STEP_ID,
                    ]
                },
            },
            "refs": {
                "type": "array",
                "maxItems": api.MAX_APPLY_ENTRIES,
                "description": "Pointers to attach: an AgentMemory record id (kind=memory, its"
                " stable id), for every memory record materially used for this"
                " work, or a url. One-way: nothing is written back to memory. Your"
                " own session needs no ref. Raw logs and files do not belong here.",
                "items": {
                    "type": "object",
                    "properties": {
                        "kind": {"type": "string", "enum": sorted(model.REF_KINDS)},
                        "value": _text(service.REF_VALUE_LIMIT),
                        "label": _text(service.REF_LABEL_LIMIT),
                    },
                    "required": ["kind", "value"],
                },
            },
            "commits": {
                "type": "array",
                "maxItems": api.MAX_APPLY_ENTRIES,
                "description": "Commits to attach to this item, or with remove: true to detach."
                " Valkama attaches the commits a session makes and says so in its"
                " hook answer; use this for a commit it could not place, one made"
                " outside a session, or to move one to the right item. repository"
                " is the registered project id; hash is a full hash or a prefix of"
                " at least 7 hex digits the repository resolves.",
                "items": {
                    "type": "object",
                    "properties": {
                        "repository": _STR,
                        "hash": _STR,
                        "label": _text(commits.LABEL_LIMIT),
                        "remove": _BOOL,
                    },
                    "required": ["repository", "hash"],
                },
            },
            "links": {
                "type": "array",
                "maxItems": api.MAX_APPLY_ENTRIES,
                "description": "Links from this item. blocks carries readiness; relates-to,"
                " discovered-from and duplicates carry meaning. relates-to is one"
                " link, whichever end names it. remove=true takes the link away.",
                "items": {
                    "type": "object",
                    "properties": {
                        "other": WORK_ITEM_REFERENCE,
                        "kind": {"type": "string", "enum": sorted(model.LINK_KINDS)},
                        "remove": _BOOL,
                    },
                    "required": ["other", "kind"],
                },
            },
            "comment": {
                "type": "object",
                "description": _COMMENT_FORM,
                "properties": {
                    "body": _text(service.COMMENT_LIMIT),
                    "checklist_item_id": _STEP_ID,
                    "reply_to": _REPLY_TO,
                    "reply_to_request": _REPLY_TO_REQUEST,
                    "list": _LIST,
                    "mentions": _MENTIONS,
                    "awaits_reply": _AWAITS_REPLY,
                },
                "required": ["body"],
            },
            "comments": {
                "type": "array",
                "maxItems": api.MAX_APPLY_ENTRIES,
                "description": "Comments, each as comment takes it, written in order; not together"
                " with comment. A parent must exist before the call.",
                # Each entry is described by comment above, so only the names, types and bounds stand
                # here, and the list, whose shape a type alone does not give, points at comment's.
                "items": {
                    "type": "object",
                    "properties": {
                        "body": _text(service.COMMENT_LIMIT),
                        "checklist_item_id": _STEP_ID,
                        "reply_to": _INT,
                        "reply_to_request": _text(service.REPLY_TO_REQUEST_LIMIT),
                        "list": _LIST_AS_COMMENTS,
                        "mentions": {
                            "type": "array",
                            "maxItems": mention_records.MAX_AGENT_MENTIONS,
                            "items": _text(read_model.REFERENCE_LIMIT),
                        },
                        "awaits_reply": _BOOL,
                    },
                    "required": ["body"],
                },
            },
            "questions": {
                "type": "array",
                "maxItems": api.MAX_APPLY_ENTRIES,
                "description": "Questions, each as create_work_item_request takes it. Without"
                " addressees it asks the owner; with addressees it asks agent"
                " sessions, as that tool does. applied.questions lists each"
                " request_id. Refused beside a transition that closes the item,"
                " which would end them unanswered.",
                "items": {
                    "type": "object",
                    "properties": {
                        "kind": {"type": "string", "enum": ["question", "decision"]},
                        "prompt": _text(requests.PROMPT_LIMIT),
                        "fields": _REQUEST_FIELDS,
                        "execution_id": _text(requests.SESSION_ID_LIMIT),
                        "session_id": _text(requests.SESSION_ID_LIMIT),
                        "expires_at": _STR,
                        "addressees": {
                            "type": "array",
                            "minItems": 1,
                            "maxItems": requests.MOST_ADDRESSEES,
                            "items": _text(requests.SESSION_ID_LIMIT),
                            "description": "Top-level agent session ids to ask instead of the"
                            " owner, as create_work_item_request takes them.",
                        },
                    },
                    "required": ["kind", "prompt", "fields"],
                },
            },
            "watch": {
                "type": "object",
                "description": "Wait for a condition and, when it holds, wake this session once if"
                " its client is still open: its main conversation, not a subagent. wake in the"
                " answer says until when, or why nobody is woken. The outcome stays on the item for whoever takes it next"
                " (wakes all: the item's other holders too). on names it: state"
                " (item reaches state, a state key or category such as review,"
                " completed, cancelled, started; completed is no merged branch; for a goal or stage ready, once accepted and"
                " open, or awaiting_confirmation), answer (question answered),"
                " silence (no person or agent did anything on item, or question unanswered, for"
                " quiet_days), moment (at a day or time with its zone, or quota"
                " five_hour or week: that window's reset for your session's account), signal (a process runs"
                " the command that send in the answer gives: set the watch first, then start the"
                " process), github (repo with commit: its checks"
                " finished; pr or issue: awaits; release: a newer one), package (a stable"
                " version on npm or pypi), http (a public page or a JSON field) or sessions (every other agent"
                " session on this machine finished, its background work too; a cloud agent is not seen)."
                " github, package and http are read at once: one that cannot be read, or has come,"
                " sets nothing, and"
                " checked.seen in the answer, text from outside, is what stands there now."
                " script: check, the id of a script you registered with `valkama check add` in"
                " your shell, exits 0; no tool registers one. action: wake (default),"
                " to_triage (this item back to triage, unless somebody else took, moved or"
                " accepted it since) or ask (a question to the"
                " owner). While your watch waits, a task you hold is not let go as idle, and one"
                " you release is not given by the queue. It expires after expires_days (default 7, at most 30) and"
                " you hear that too. Refused when the condition cannot come or has"
                " come (watch_impossible), and past 10 waiting per session"
                " (watch_session_limit) or 20 per item (watch_item_limit).",
                "properties": {
                    "on": {"type": "string", "enum": conditions.names(conditions.WATCH)},
                    "item": {
                        **WORK_ITEM_REFERENCE,
                        "description": "The item a state or silence waits on; silence"
                        " defaults to this one.",
                    },
                    "state": _text(64),
                    "question": {
                        **_text(watches.TEXT_LIMIT),
                        "description": "The request_id a watch waits on.",
                    },
                    "quiet_days": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": conditions.MOST_QUIET_DAYS,
                    },
                    "at": _text(watches.TEXT_LIMIT),
                    "quota": {"type": "string", "enum": list(conditions.QUOTA_WINDOWS)},
                    "signal": _SIGNAL_NAME,
                    **_OUTSIDE,
                    "action": {"type": "string", "enum": list(watches.ACTIONS)},
                    "wakes": {"type": "string", "enum": list(watches.WAKES)},
                    "expires_days": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": watches.MOST_DAYS,
                    },
                },
                "required": ["on"],
            },
            "watch_cancel": {
                "description": "Cancel a waiting watch this session set, by its watch_id.",
                "anyOf": [
                    {
                        "type": "object",
                        "properties": {"watch_id": _WATCH_ID},
                        "required": ["watch_id"],
                    },
                    _WATCH_ID,
                ],
            },
            "signal": {
                "description": "Fire every waiting watch on the item that waits for name, and bring"
                " it back when it is put off until that signal. Refused"
                " with signal_unexpected when nothing waits for it. The note reaches the"
                " setter as untrusted text.",
                "anyOf": [
                    {
                        "type": "object",
                        "properties": {
                            "name": _SIGNAL_NAME,
                            "note": _text(watches.NOTE_LIMIT),
                        },
                        "required": ["name"],
                    },
                    _SIGNAL_NAME,
                ],
            },
            "summary": {
                "description": "The closing summary: what was done, what comes next, and why only"
                " when the choice is not obvious. A terminal state needs it. " + _OUTCOME_FORM,
                "anyOf": [
                    {
                        "type": "object",
                        "properties": {
                            "done": _text(model.SUMMARY_LIMIT),
                            "next": _text(model.SUMMARY_LIMIT),
                            "why": _text(model.SUMMARY_LIMIT),
                            "friction": _FRICTION,
                            "list": _LIST_AS_COMMENTS,
                            "mentions": _MENTIONS_AS_UPDATES,
                        },
                        "required": ["done", "next"],
                    },
                    _BARE_TEXT,
                ],
            },
            "triage_seen": {
                "type": "boolean",
                "description": "true marks an item waiting for a triage review as seen, until a"
                " later comment, owner question, move or change of state; false"
                " takes the mark away. Not with transition, defer or move_out.",
            },
            "transition": {
                "description": _TRANSITION_FORM,
                "anyOf": [
                    {
                        "type": "object",
                        "properties": {
                            "state": _STATE,
                            "reason": _STR,
                            "force": _FORCE,
                            "acceptance": _ACCEPTANCE,
                            "to_check": {
                                "type": "string",
                                "maxLength": service.TO_CHECK_LIMIT,
                                "description": "With a move into review only: what the owner is to"
                                " check, asked as the owner's question on the item."
                                " The answer completes the item or returns it to"
                                " work.",
                            },
                            "cancels": {
                                "type": "string",
                                "maxLength": service.CANCELS_LIMIT,
                                "description": "With cancelling a goal or stage only: the"
                                " list_token of the cancel_list refusal, confirming"
                                " that list. Everything open under it is cancelled"
                                " in the same write.",
                            },
                            "following": {
                                "type": "string",
                                "maxLength": service.FOLLOWING_LIMIT,
                                "description": "With a cancel only: the request_id of the owner's"
                                " answered question, on this item or a goal or"
                                " stage over it, that the cancel follows from. It"
                                " then asks the owner nothing, and that answer does"
                                " not count as a person's act against it.",
                            },
                        },
                        "required": ["state"],
                    },
                    _STATE_ALONE,
                ],
            },
            "defer": {
                "type": "object",
                "description": _DEFER_FORM,
                "properties": {
                    "until": _UNTIL,
                    "reason": _text(service.PUT_OFF_REASON_LIMIT),
                    "then": {
                        "type": "string",
                        "enum": list(deferral.THEN),
                        "description": "What is done once the wait is over: work, the default,"
                        " back to work; ask, the owner is asked first, only when what it waits"
                        " for is itself the owner's word, never because the owner put it off"
                        " until something.",
                    },
                    "when": {
                        "type": "object",
                        "description": "A condition that brings the work back before until, a"
                        " day or time, which is then the latest: on and that kind's fields, as"
                        " watch takes github, package, http, script and signal. A new until without"
                        " when drops it.",
                        "properties": {
                            "on": {"type": "string", "enum": conditions.names(conditions.DEFER)},
                            "signal": _SIGNAL_NAME,
                            **_OUTSIDE,
                        },
                        "required": ["on"],
                    },
                    "force": _FORCE,
                },
            },
            "move_out": {
                "type": "object",
                "description": "Take the item out of its goal or stage, with the reason, which"
                " that goal or stage records: it goes to the top level and to"
                " triage, keeps that it started, and loses its claims and its"
                " basis. The one way to clear a parent. Refused under a goal or stage that"
                " waits for the owner's word to start (start_on_word), and for an item another"
                " session holds unless force; not with transition, defer or"
                " convert.",
                "properties": {"reason": _STR, "force": _FORCE},
                "required": ["reason"],
            },
            "start": {
                "type": "object",
                "description": "On an accepted open goal or stage only: word makes it wait for the"
                " owner's word to start, and until then no agent takes work under"
                " it; now lifts that. Send either only when the owner said so.",
                "properties": {
                    "when": {
                        "type": "string",
                        "enum": [request_model.START_WORD, request_model.START_NOW],
                    },
                    "words": {
                        **_text(start_word.WORDS_LIMIT),
                        "description": "The owner's words you follow, quoted. Required.",
                    },
                },
                "required": ["when", "words"],
            },
            "expected_revision": {
                **_EXPECTED_REVISION,
                "description": "Revision from a previous read; a stale one is refused before the"
                " first step.",
            },
            "author": _AUTHOR,
            "verbose": _VERBOSE,
        },
        ["id"],
    ),
    _tool(
        "delete_work_item",
        "Delete a work item",
        "Removes the item and its trail. Refuses while it still has children, and while a"
        " watch of another live session waits on it: close it as cancelled then. Items put"
        " off until it return as if it closed.",
        DESTRUCTIVE,
        {"id": WORK_ITEM_REFERENCE},
        ["id"],
    ),
]

TOOLS.extend(
    [
        _tool(
            "create_work_item_request",
            "Ask for a human answer",
            "Create a typed question or decision on an item. The fields of one question fit in"
            " 64 KiB as stored. A review is a verdict field per proposal, its steps or ways in"
            " a field under it, and a group per area. A decision recommends an answer in every"
            " required field. It may come back answered by that recommendation: then act on"
            " the answer. Does not change workflow or execution lifecycle. addressees asks other agent sessions instead of the person: up to"
            f" {requests.MOST_ADDRESSEES} top-level session ids, as participants, subscribers"
            " and holders name them. Each gets its own request, which wakes it; its answer"
            f" wakes you. A session is asked at most {requests.MOST_ASKS_PER_HOUR} times an"
            " hour by yours (ask_limit). Ask for an answer in fields before you go on; for a"
            " free exchange write a comment with awaits_reply.",
            WRITES,
            {
                "id": WORK_ITEM_REFERENCE,
                "kind": {"type": "string", "enum": ["question", "decision"]},
                "prompt": _text(requests.PROMPT_LIMIT),
                "fields": _REQUEST_FIELDS,
                "author": _AUTHOR,
                "execution_id": _text(requests.SESSION_ID_LIMIT),
                "session_id": _text(requests.SESSION_ID_LIMIT),
                "expires_at": _STR,
                "addressees": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": requests.MOST_ADDRESSEES,
                    "items": _text(requests.SESSION_ID_LIMIT),
                    "description": f"Up to {requests.MOST_ADDRESSEES} top-level agent session"
                    " ids to ask instead of the person;"
                    " the answer is requests, each request_id with its addressee.",
                },
            },
            ["id", "kind", "prompt", "fields"],
        ),
        _tool(
            "get_work_item_request",
            "Read a human request",
            "Read one whole question: its prompt, fields with option descriptions, answers,"
            " own (an own variant by field), field_notes (a comment by field), note (a comment"
            " on the whole question), answer_version, history (the answers a change replaced,"
            " oldest first), replies (its whole thread, oldest first), effective expiry, and"
            " by_person: true when the latest call that closed or changed it came through"
            " Valkama's interface, false for any other call, null while none has. No argument"
            " sets it; a process holding the interface's credentials counts as the interface.",
            READ_ONLY,
            {"id": _text(model.UUID_LENGTH)},
            ["id"],
        ),
        _tool(
            "list_work_item_requests",
            "List human requests",
            "List questions in the primary store, in compact form: id, reference (the work item it"
            " was asked on), status, question (the"
            f" first {request_model.QUESTION_PREVIEW} characters of the prompt), answer as rows of"
            " field, value and label, with own and note when the field has them, note,"
            " answered_by, by_person, answered_at, answer_version, previous (the answer a change"
            " replaced) from version 2, replies and last_reply. A review adds verdicts (each"
            " verdict field by its word) and undecided, and its answer holds only the fields under"
            " another, with under and of, and verdicts with a comment or own variant. A note or a"
            f" written answer is cut at {request_model.MAX_COMPACT_TEXT} characters and one"
            f" question at {request_model.MAX_COMPACT_JSON} characters of JSON, previous first,"
            " then every label, then the later fields, and carries clipped=true when anything was"
            " cut. full=true gives each"
            " whole. With answered_after the oldest answer comes first, a changed answer comes"
            " again, and a page runs past limit rather than part two answers of one time."
            " addressed=true lists the open requests asked of your own session; answer each with"
            " answer_work_item_request." + _PAGING,
            READ_ONLY,
            {
                "space": _SPACE,
                "id": WORK_ITEM_REFERENCE,
                "status": {
                    "type": "string",
                    "enum": ["pending", "answered", "declined", "expired"],
                },
                "decision": {
                    "type": "string",
                    "maxLength": 160,
                    "description": "Find previous human decisions within space or id, including"
                    " superseded answers. Check by_person and history before relying on one.",
                },
                "answered_after": {
                    "type": "string",
                    "description": "An ISO timestamp with a timezone: only answers given after it,"
                    " oldest first, so a reader that keeps the last answered_at it read takes what"
                    " came since. While truncated is true, ask again from the last answered_at.",
                },
                "limit": _INT,
                "offset": _OFFSET,
                "full": {
                    "type": "boolean",
                    "description": "Answer with each whole question instead of the compact form.",
                },
                "addressed": {
                    "type": "boolean",
                    "description": "Only the open requests another session or Valkama asked of"
                    " the session of this call. Without it a request asked of a session is left"
                    " out.",
                },
            },
        ),
        _tool(
            "answer_work_item_request",
            "Answer a human request",
            "Answer a pending question once using the request revision. A required field is"
            " answered by a value or by its own variant; a note no longer stands in for it."
            " change=true replaces the answer of an answered question instead, while its item is"
            " open: the replaced answer is kept as a version. Change one only when the owner asks."
            " Does not resume an execution. A request asked of a session (its addressee) is"
            " answered only by that session, its conversation or any of its subagents; any other"
            " caller, the interface included, is refused with not_addressed. A request whose"
            " addressee ended or went quiet reads expired with session_gone. A question with a"
            " purpose (review, confirm, return, goal, task, cancel, condition), or one a waiting"
            " write carries, carries its answer out in the same write, and is never declined or"
            " changed. Only the owner answers it, in Valkama (owner_only),"
            " and only the session that asked withdraws it (not_asker). A consent request is"
            " answered once, by the session it asks.",
            WRITES,
            {
                "id": _text(model.UUID_LENGTH),
                "answers": {
                    "type": "object",
                    "description": "Field id to answer, each checked against its field.",
                },
                "own": {
                    "type": "object",
                    "description": "Field id to an own variant, at most"
                    f" {request_model.MAX_OWN} characters: in a choice or boolean field instead of"
                    " an option, in a multi_choice field beside the chosen ones. A text field has"
                    " none.",
                },
                "field_notes": {
                    "type": "object",
                    "description": "Field id to a comment on that field, at most"
                    f" {request_model.MAX_FIELD_NOTE} characters. A text field takes none.",
                },
                "note": {
                    "type": "string",
                    "maxLength": request_model.MAX_NOTE,
                    "description": "A comment on the whole question; it answers no field.",
                },
                "change": {
                    "type": "boolean",
                    "description": "Replace the current answer of an answered question. Refused"
                    " when nothing differs, on a closed item, and past"
                    f" {request_model.MAX_ANSWER_VERSIONS} versions.",
                },
                "expected_revision": _EXPECTED_REVISION,
                "author": _AUTHOR,
            },
            ["id", "answers", "expected_revision"],
        ),
        _tool(
            "expire_work_item_request",
            "Withdraw a human request",
            "Explicitly withdraw a pending request, retaining its record. A request asked of a"
            " session, and a question with a purpose, are withdrawn only by the session that"
            " asked, from any of its agents; others are refused with not_asker. Withdrawing the"
            " question of review returns its item to ready, started as it was. Expiring the"
            " question of a write that waits for the owner takes that write back; only the"
            " session that asked can.",
            WRITES,
            {
                "id": _text(model.UUID_LENGTH),
                "expected_revision": _EXPECTED_REVISION,
                "author": _AUTHOR,
            },
            ["id", "expected_revision"],
        ),
    ]
)
TOOLS.append(
    _tool(
        "get_plan_section",
        "Read a plan section",
        plan_sections.DESCRIPTION,
        READ_ONLY,
        {"id": WORK_ITEM_REFERENCE, "space": _SPACE, **plan_sections.PROPERTIES},
    )
)

TOOL_NAMES = frozenset(tool["name"] for tool in TOOLS)

#: Tools this vocabulary no longer publishes, each with the call that does its work.
#: A session started before they went still holds their schemas and calls them; the
#: surface answers such a call with a refusal that names the replacement, so the
#: agent corrects itself in one call. A refusal, not an alias: nothing here runs.
REMOVED_TOOLS: dict[str, str] = {
    "update_work_item": 'apply_work_item_changes with update: {"id": "MAIN-12",'
    ' "update": {"title": "…"}}',
    "transition_work_item": 'apply_work_item_changes with transition: {"id": "MAIN-12",'
    ' "transition": {"state": "done"}}',
    "set_work_item_checklist": 'apply_work_item_changes with checklist: {"id": "MAIN-12",'
    ' "checklist": ["first condition", {"text": "second condition", "done": true}]}',
    "tick_work_item_checklist_item": "apply_work_item_changes with checklist_ticks:"
    ' {"id": "MAIN-12", "checklist_ticks": [{"item_id": "…"}]}',
    "link_work_items": 'apply_work_item_changes with links: {"id": "MAIN-12",'
    ' "links": [{"other": "MAIN-14", "kind": "blocks"}]}',
    "attach_work_item_ref": 'apply_work_item_changes with refs: {"id": "MAIN-12",'
    ' "refs": [{"kind": "memory", "value": "…"}]}',
    "set_work_item_summary": 'apply_work_item_changes with summary: {"id": "MAIN-12",'
    ' "summary": {"done": "…", "next": "…"}}',
    "report_work_item": "apply_work_item_changes with summary, which records the outcome:"
    ' {"id": "MAIN-12", "summary": {"done": "…", "next": "…"}}',
    "select_work_item_summary": "apply_work_item_changes with summary, which records the"
    ' outcome: {"id": "MAIN-12", "summary": {"done": "…", "next": "…"}}',
    "comment_work_item": 'apply_work_item_changes with comment: {"id": "MAIN-12",'
    ' "comment": {"body": "…"}}',
    "decline_work_item_request": "expire_work_item_request, which withdraws a pending"
    ' question: {"id": "<request_id>", "expected_revision": 1}; the owner declines one in'
    " Valkama's interface",
}


def _post(path: str) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        answer = api.handle_post(conn, path, arguments)
        if answer is None:  # pragma: no cover - the path table above is closed
            raise ValueError(f"no planning write at {path}")
        return answer[1]

    return run


def _is_verbose(arguments: Mapping[str, object], name: str = "verbose") -> bool:
    verbose = arguments.get(name, False)
    if not isinstance(verbose, bool):
        raise api.PlanningHttpError(400, "invalid_request", f"{name} must be a boolean")
    return verbose


#: Every field a full record carries: the card's, the parts' and those named off both,
#: which `read_model` keeps apart. What a write answers with beyond them is its own.
_RECORD_FIELDS = frozenset(read_model.CARD_FIELDS + read_model.PARTS + read_model.OFF_CARD)


def _as_card(conn: sqlite3.Connection, answer: dict) -> dict:
    """A write's answer with the item as its card, and what the write itself reports.

    The HTTP boundary answers a write with the full record, which grows with the
    item's history; an agent reads the card in its place, as `get_work_item` gives
    it by default, and the parts by name. Read after the write and inside its
    transaction, the card stands at the revision the write left. The keys a write
    adds beside the record — what it applied, started, requeued, released or merged,
    what the guards warned and a force overrode — stay as the write gave them.
    """

    card = _work_item(conn, {"id": answer["reference"]})
    return {**card, **{name: value for name, value in answer.items() if name not in _RECORD_FIELDS}}


def _acknowledged(
    path: str, acknowledge: acknowledgements.Acknowledge
) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    """A write that answers briefly unless the caller asks for the item's card.

    Both forms are cut from the full record the HTTP boundary returns, so the write
    itself is the same either way.
    """

    write = _post(path)

    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        verbose = _is_verbose(arguments)
        item = write(conn, {name: value for name, value in arguments.items() if name != "verbose"})
        if not isinstance(item, dict):
            return item
        if verbose:
            return _as_card(conn, item)
        return acknowledge(item, arguments)

    return run


def _with_similar(
    write: Callable[[sqlite3.Connection, Mapping[str, object]], object],
) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    """A creation that also names the open items reading most like the new one.

    Read after the write, so the links the same call made are known and left out
    (`words.similar`). The HTTP boundary answers without it: the hint is for an
    agent that has just filed an item and may have filed it twice. The item is found
    by its reference, which the acknowledgement and the card both carry; the card
    names no `work_item_id`.
    """

    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        answer = write(conn, arguments)
        if isinstance(answer, dict) and isinstance(answer.get("reference"), str):
            created = read_model.item_row(conn, answer["reference"])
            answer["similar"] = words.similar(conn, str(created["work_item_id"]))
        return answer

    return run


def _with_label_hints(
    write: Callable[[sqlite3.Connection, Mapping[str, object]], object],
    named: Callable[[Mapping[str, object]], object],
    *,
    created: bool = False,
) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    """A write that also says which labels it put are new here or spelled another way.

    Like `similar`, for an agent alone: the interface offers the labels in use as they are
    typed. `named` reads the labels out of the call's arguments, and `label_hints` is
    absent when there is nothing to say of any of them.
    """

    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        labels = named(arguments)
        before = label_hints.in_use(conn) if labels else {}
        answer = write(conn, arguments)
        if labels and isinstance(answer, dict) and isinstance(answer.get("reference"), str):
            hints = label_hints.after_write(
                conn, answer["reference"], labels, before, created=created
            )
            if hints:
                answer["label_hints"] = hints
        return answer

    return run


def _edited_labels(arguments: Mapping[str, object]) -> object:
    """The labels a batch's `update` may put on its item."""

    update = arguments.get("update")
    if not isinstance(update, Mapping):
        return None
    return update.get("labels") or update.get("labels_add")


def _told(
    write: Callable[[sqlite3.Connection, Mapping[str, object]], object],
) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    """A write that also says what a person did on its item since an agent last wrote there.

    Read after the write and inside its transaction, leaving its own call out,
    which is what "before this write" has to mean: the write lock is held, so
    nothing a person commits can fall between what this answer tells and the
    boundary this write sets, and the item is the one the call recorded, whether
    the tool named it, named a request, or took it from the queue. A refused
    write answers with its refusal and moves nothing. The key is absent when
    there is nothing to tell.

    A claim says, beside it, the words a person left on a goal or stage over the
    work while nobody worked there, which the claim took (`waiting`).
    """

    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        answer = write(conn, arguments)
        own = calls.written(conn) if calls.from_agent() else None
        if own is None or not isinstance(answer, dict):
            return answer
        told: dict[str, object] = {}
        events = (
            person_events.since_last_agent_write(
                conn, own[1], own_call=own[0], asking=calls.caller()
            )
            if own[1] is not None
            else []
        )
        if events:
            shown = events[-person_events.MOST_SHOWN :]
            told["from_person"] = shown
            if len(events) > len(shown):
                told["from_person_omitted"] = len(events) - len(shown)
        left = waiting.delivered(conn, own[0])
        if left:
            told["waiting"] = left
        return {**answer, **told} if told else answer

    return run


def _rooted(
    write: Callable[[sqlite3.Connection, Mapping[str, object]], object],
    claims: Callable[[Mapping[str, object]], bool],
    *,
    handoff: bool = False,
) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    """A write whose claim began or held the item answers with its `project_roots`.

    The roots are what the agent reads each project's instructions from before it
    edits there, and they are named where the claim is, short answer or verbose.
    The HTTP boundary answers without them: a browser does not edit a checkout.
    The item is found by its reference, which the acknowledgement and the card
    both carry; the card names no `work_item_id`.
    """

    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        include = handoff and _is_verbose(arguments, "continuation")
        if handoff and "continuation" in arguments:
            arguments = {k: v for k, v in arguments.items() if k != "continuation"}
        answer = write(conn, arguments)
        if not claims(arguments) or not isinstance(answer, dict):
            return answer
        item = answer.get("work_item", answer)
        if not isinstance(item, dict) or not isinstance(item.get("reference"), str):
            return answer
        claimed = read_model.item_row(conn, item["reference"])
        extra = planned_files.claim_context(conn, claimed)
        if include:
            extra["continuation"] = continuation.read(conn, claimed)
        return {**answer, **extra}

    return run


def _claim_asked(arguments: Mapping[str, object]) -> bool:
    """Whether a creation or a batch names `claim: true`, its one claim group."""

    return arguments.get("claim") is True


def _claim_ready(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    """The item the queue handed over as its card: the agent needs the item it just took."""

    answer = _post("/api/planning/work-item/claim-ready")(conn, arguments)
    if isinstance(answer, dict) and isinstance(answer.get("work_item"), dict):
        return {**answer, "work_item": _as_card(conn, answer["work_item"])}
    return answer


def _get(
    path: str, *names: str, unwrap: str | None = None, **fixed: str
) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    """Turn named arguments into query parameters, and answer with the thing asked for.

    A read that names one entity returns that entity rather than an envelope
    around it, so a tool answer reads the same whether it came from a read or
    from the write that produced it. `fixed` are parameters every call sends.
    """

    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        parameters = {name: [value] for name, value in fixed.items()} | {
            name: [str(arguments[name])]
            for name in names
            if name in arguments and arguments[name] is not None
        }
        answer = api.handle_get(conn, path, parameters)
        if answer is None:  # pragma: no cover - the path table above is closed
            raise ValueError(f"no planning read at {path}")
        return answer[1][unwrap] if unwrap else answer[1]

    return run


#: The part each mode of get_work_item cuts, which a read naming no parts reads alone.
_MODE_PARTS = {
    "comments_after": "comments",
    "thread": "comments",
    "events": "events",
    "event_id": "events",
    "section": "sections",
}


def _work_item(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> dict:
    """One item by parts: its card unless the caller names others or a mode.

    The boundary reads the parts, so a read over HTTP that names them answers the
    same. A mode without `parts` reads the part it cuts and nothing else.
    """

    modes = {
        "comments_after": arguments.get("comments_after"),
        "thread": arguments.get("thread"),
        "events": arguments.get("events"),
        "event_id": arguments.get("event_id"),
        "section": _section_keys(arguments.get("section")),
    }
    named = [_MODE_PARTS[mode] for mode, value in modes.items() if value is not None]
    # Each name is held to the parts before the list is joined, so a comma inside
    # one cannot make two of it.
    parameters = {
        "id": [str(arguments["id"])],
        "parts": [",".join(read_model.part_names(_part_names(arguments.get("parts"), named)))],
    }
    for mode, value in modes.items():
        if mode == "events" and value is not None:
            parameters[mode] = [str(read_model.events_count(value))]
        elif isinstance(value, list):
            parameters[mode] = value
        elif value is not None:
            parameters[mode] = [str(model.count_field(value, mode))]
    answer = api.handle_get(conn, "/api/planning/work-item", parameters)
    if answer is None:  # pragma: no cover - the path table above is closed
        raise ValueError("no planning work item read")
    item = answer[1]["work_item"]
    if _is_verbose(arguments, "continuation"):
        item["continuation"] = continuation.read(conn, read_model.item_row(conn, arguments["id"]))
    if _is_verbose(arguments, "session_check"):
        item["session_check"] = continuation.session_check(
            conn, read_model.item_row(conn, arguments["id"])
        )
    return item


def _section_keys(keys: object) -> list[str] | None:
    """`section` as a list of keys: one key or a list of them, or None when not named."""

    if keys is None:
        return None
    if isinstance(keys, str):
        return [keys]
    if isinstance(keys, list) and keys and all(isinstance(key, str) for key in keys):
        return keys
    raise model.PlanningError("section must be a section key or a list of them")


def _part_names(names: object, by_modes: list[str]) -> list[str]:
    """`parts` as a list of names: one name, a list of them, or what the modes read.

    Without `parts`, the parts the modes cut, or the card when no mode is named.
    """

    if names is None:
        return by_modes or ["card"]
    if isinstance(names, str):
        return [names]
    if isinstance(names, list) and names and all(isinstance(name, str) for name in names):
        return names
    raise model.PlanningError("parts must be a part name or a list of them")


def _image(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    """One picture the item holds, for the surface to hand over as an image."""

    return images.read(conn, arguments.get("sha256"), item=arguments.get("id") or "")


def _search(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    """`query` reads better than `q` in a tool call; the boundary keeps `q`, given once
    a query. An agent always gets the pick by any word when every word found little,
    which the boundary adds only when asked: a screen's suggestions do not."""

    queries = arguments.get("queries")
    if queries is not None and (
        not isinstance(queries, list) or not all(isinstance(text, str) for text in queries)
    ):
        raise api.PlanningHttpError(400, "invalid_request", "queries must be a list of strings")
    asked = ([] if arguments.get("query") is None else [arguments["query"]]) + (queries or [])
    if not asked:
        raise api.PlanningHttpError(400, "invalid_request", "query or queries is required")
    parameters = {"q": [str(text) for text in asked], "any_word": ["true"]}
    for name in ("space", "label", "limit", "offset"):
        if arguments.get(name) is not None:
            parameters[name] = [str(arguments[name])]
    for name in ("exact", "open", "similar"):
        if arguments.get(name) is not None:
            parameters[name] = ["true" if _is_verbose(arguments, name) else "false"]
    answer = api.handle_get(conn, "/api/planning/search", parameters)
    if answer is None:  # pragma: no cover - the path table above is closed
        raise ValueError("no planning search boundary")
    return _with_label_topic(conn, answer[1], parameters)


def _with_label_topic(
    conn: sqlite3.Connection, answer: dict, parameters: Mapping[str, list[str]]
) -> dict:
    """The first page of a search by words, with the label that gathers its topic, if any.

    A search already narrowed by a label, of closed work alone, of one substring or of a
    title about to be filed is not after a topic's open work.
    """

    if (
        any(name in parameters for name in ("label", "offset"))
        or parameters.get("open") == ["false"]
        or "true" in (*parameters.get("exact", ()), *parameters.get("similar", ()))
    ):
        return answer
    space = parameters.get("space")
    key = None if space is None else str(read_model.space_row(conn, space[0])["key"])
    found = label_topic.of_search(conn, parameters["q"], answer["work_items"], key)
    return answer if found is None else answer | {"try_label": found}


def _compact_row(conn: sqlite3.Connection, item: dict) -> dict:
    """One item as a row: what a caller scans a list for, and nothing it must open."""

    parent = item["parent_id"]
    row = {
        "reference": item["reference"],
        "title": item["title"],
        "kind": item["kind"],
        "state": item["state"]["key"] if item["state"] is not None else None,
        "priority": item["priority"],
        "parent": read_model.reference(conn, read_model.item_by_id(conn, parent))
        if parent
        else None,
        "claim_ref": item["claim_ref"],
        "claim_state": item["claim_state"],
    }
    # What a reader narrows a list by, and an empty set says nothing.
    if item["labels"]:
        row["labels"] = item["labels"]
    # What an accepted open goal or stage derives, where it stands in no state.
    if item["container_state"] is not None:
        row["container_state"] = item["container_state"]
    # Its place in its space's queue, or why the queue does not give it; a search
    # row carries no place, since a place is the list's and not the item's.
    if item.get("queue_order") is not None:
        row["queue_order"] = item["queue_order"]
    if item["withheld"]:
        row["withheld"] = item["withheld"]
    # Whether anybody works on it, and what it waits for.
    if item.get("work"):
        row["work"] = {name: value for name, value in item["work"].items() if value is not None}
    # Its work may be done already: the summary is read before the task is taken.
    if item.get("left_with_summary"):
        row["left_with_summary"] = True
    # Several sessions met what it describes while nobody took it.
    if item.get("repeats"):
        row["repeats"] = item["repeats"]
    # The space an item of another space lies in, where a space's list holds it.
    if item.get("other_space") is not None:
        row["other_space"] = item["other_space"]
    # Why a search returned the item; a row without it cannot be told from noise.
    hits = ("comment_hit", "question_hit", "summary_hit", "found_by")
    return row | {name: item[name] for name in hits if name in item}


#: What a closed item's row leaves out: nobody holds it, the queue never gives it,
#: and how much it mattered is no reason to open it now.
_CLOSED_NOISE = ("priority", "claim_ref", "claim_state", "withheld")


def _search_row(conn: sqlite3.Connection, item: dict) -> dict:
    """A list's row with only what tells this item apart: a search answers many
    closed items, and every row carried an empty parent and holder and the same
    `withheld` for each of them."""

    row = _compact_row(conn, item)
    if not item["open"]:
        for name in _CLOSED_NOISE:
            row.pop(name, None)
    if row.get("claim_state") == leases.LIVE:
        del row["claim_state"]
    return {name: value for name, value in row.items() if value not in (None, "", [])}


def _listing(
    read: Callable[[sqlite3.Connection, Mapping[str, object]], object],
    shown: Callable[[sqlite3.Connection, dict], dict] = _compact_row,
    default: int = COMPACT_LIMIT,
) -> Callable[[sqlite3.Connection, Mapping[str, object]], object]:
    """A read of many items, answered as rows unless the caller wants the items.

    The boundary answers every item with its checklist and labels, which is what
    a screen draws from and what floods a model that only wanted to find one
    reference. `verbose` returns that answer untouched. Otherwise each item is
    `shown` as a row, the search's `any_word` too, and the default limit is
    `default`; either way the boundary's page says whether it was cut and where the
    next page starts.
    """

    def run(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
        verbose = _is_verbose(arguments)
        rest = {name: value for name, value in arguments.items() if name != "verbose"}
        if verbose:
            return read(conn, rest)
        if rest.get("limit") is None:
            rest["limit"] = default
        answer = read(conn, rest)
        if not isinstance(answer, dict):  # pragma: no cover - both reads answer a mapping
            return answer
        return answer | {
            name: [shown(conn, item) for item in answer[name]]
            for name in ("work_items", "any_word")
            if name in answer
        }

    return run


def _open_rank(member: dict) -> int:
    """Where an open chain member is listed: work under way first, then work waiting
    on a reviewer, then work anyone could take now, then everything else, an
    accepted goal or stage among it: it is worked through what stands under it."""

    category = member["state"]["category"] if member["state"] is not None else None
    if category == "active":
        return 0
    if category == "review":
        return 1
    return 2 if member["workable"] else 3


def _count_argument(arguments: Mapping[str, object], name: str, default: int) -> int:
    value = arguments.get(name)
    return default if value is None else model.count_field(value, name)


def _chain(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    """The chain as the HTTP read answers it, without the parts a model need not scan.

    The members and edges a screen draws are left out; the open members come as
    compact rows, one page at a time, and the series keeps its newest days.
    """

    offset = _count_argument(arguments, "offset", 0)
    size = max(1, min(_count_argument(arguments, "limit", COMPACT_LIMIT), CHAIN_PAGE))
    parameters = {"id": [str(arguments["id"])]}
    if arguments.get("scope") is not None:
        parameters["scope"] = [str(arguments["scope"])]
    answer = api.handle_get(conn, "/api/planning/work-item/chain", parameters)
    if answer is None:  # pragma: no cover - the path table above is closed
        raise ValueError("no planning chain read")
    found = dict(answer[1]["chain"])
    members = found.pop("members")
    found.pop("edges")
    found["series"] = found["series"][-CHAIN_SERIES_ENTRIES:]
    # The members come in the order of work; a stable sort keeps it inside each group.
    open_members = sorted((member for member in members if member["open"]), key=_open_rank)
    found["open_members"] = [
        {
            "reference": member["reference"],
            "title": member["title"],
            "state": member["state"]["key"] if member["state"] is not None else None,
            **(
                {"container_state": member["container_state"]}
                if member["container_state"] is not None
                else {}
            ),
            "claim_ref": member["claim_ref"],
            "claim_state": member["claim_state"],
            "workable": member["workable"],
            "parent_reference": member["parent_reference"],
            "queue_order": member["queue_order"],
        }
        for member in open_members[offset : offset + size]
    ]
    truncated = len(open_members) > offset + size
    found["truncated"] = truncated
    found["next_offset"] = offset + size if truncated else None
    return found


def _request_list(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    """Questions as an agent scans them; the HTTP list a screen draws from stays whole."""

    parameters = {
        name: [str(arguments[name])]
        for name in ("space", "id", "status", "answered_after", "decision", "limit", "offset")
        if arguments.get(name) is not None
    }
    if arguments.get("addressed") is not None:
        parameters["addressed"] = ["true" if arguments["addressed"] is True else "false"]
    read = api.handle_get(conn, "/api/planning/requests", parameters)
    if read is None:  # pragma: no cover - the path table above is closed
        raise ValueError("no planning requests read")
    answer = read[1]
    if _is_verbose(arguments, "full"):
        return answer
    return {**answer, "requests": requests.compact_all(conn, answer["requests"])}


def _answer(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    """An answer, or with `change` a change of one: the same body to two writes."""

    rest = {name: value for name, value in arguments.items() if name != "change"}
    if _is_verbose(arguments, "change"):
        return _post("/api/planning/request/change")(conn, rest)
    return _post("/api/planning/request/answer")(conn, rest)


def _spaces(conn: sqlite3.Connection, _arguments: Mapping[str, object]) -> object:
    """The spaces, and the calling session's among them: the one its folder stands in.

    Only a tool call has a session; the HTTP list a screen draws from has none.
    """

    read = api.handle_get(conn, "/api/planning/spaces", {})
    if read is None:  # pragma: no cover - the path table above is closed
        raise ValueError("no planning spaces read")
    session_space = item_projects.session_space(conn, calls.confirmed_session())
    return {**read[1], "session_space": session_space}


def _space(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    (shown,) = item_projects.spaces_shown(
        conn, [service.get_planning_space(conn, str(arguments["space"]))]
    )
    return {**shown, "labels": label_topic.of_space(conn, str(shown["planning_space_id"]))}


OPS: dict[str, Callable[[sqlite3.Connection, Mapping[str, object]], object]] = {
    "list_planning_spaces": _spaces,
    "get_planning_space": _space,
    "create_planning_space": _post("/api/planning/spaces"),
    "create_work_item": _rooted(
        _with_label_hints(
            _with_similar(_acknowledged("/api/planning/work-items", acknowledgements.created)),
            lambda arguments: arguments.get("labels"),
            created=True,
        ),
        _claim_asked,
    ),
    "get_work_item": _work_item,
    "read_work_item_image": _image,
    "list_work_items": _listing(
        _get(
            "/api/planning/work-items",
            "space",
            "state",
            "category",
            "kind",
            "owner",
            "parent",
            "project",
            "triage_stack",
            "label",
            "limit",
            "offset",
            work="true",
        )
    ),
    "get_work_item_chain": _chain,
    "search_work_items": _listing(_search, _search_row, COMPACT_SEARCH_LIMIT),
    "claim_work_item": _rooted(
        _acknowledged("/api/planning/work-item/claim", acknowledgements.claimed),
        lambda arguments: arguments.get("release") is not True,
        handoff=True,
    ),
    "claim_ready_work_item": _rooted(_claim_ready, lambda _arguments: True, handoff=True),
    "claim_work_item_checklist_item": _acknowledged(
        "/api/planning/work-item/checklist/claim", acknowledgements.step_changed
    ),
    "merge_work_items": _acknowledged("/api/planning/work-item/merge", acknowledgements.merged),
    "apply_work_item_changes": _rooted(
        _with_label_hints(
            _acknowledged("/api/planning/work-item/apply", acknowledgements.applied),
            _edited_labels,
        ),
        _claim_asked,
    ),
    "delete_work_item": _post("/api/planning/work-item/delete"),
    "create_work_item_request": _post("/api/planning/work-item/request"),
    "get_work_item_request": _get("/api/planning/request", "id", unwrap="request"),
    "list_work_item_requests": _request_list,
    "answer_work_item_request": _answer,
    "expire_work_item_request": _post("/api/planning/request/expire"),
    "get_plan_section": plan_sections.get_plan_section,
}
for _write_tool in TOOLS:
    # Every write that leaves its item standing: a deleted one has nobody to tell.
    if _write_tool["annotations"].get("destructiveHint") is False:
        OPS[_write_tool["name"]] = _told(OPS[_write_tool["name"]])
