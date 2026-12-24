"""What a state change is allowed to claim, and what it may only warn about.

One choke point, so a drag in Kanban, a row action in List and an MCP call
cannot end up with three different rules. The guards are written against a
state's *category*, never its name: an installation that renames Dev to
`In flight` keeps the same refusals, and one that adds a second active state
gets them for free.

A refusal names its guard. `force` carries a move through and is recorded as an
override, so overriding is a decision on the record rather than a workaround.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Mapping

from ..hooks import marks
from ..store_identity import metadata as store_metadata
from . import (
    calls,
    item_tree,
    leases,
    model,
    participation,
    person_events,
    questions,
    start_word,
)

Finding = tuple[str, str]

#: The guards `force` does not carry: past them the store would hold what the work
#: model has no place for — a container at work, accepted work with no basis, a
#: task at work with nobody holding it, a deferral with no condition to end it, a
#: new item standing where only a move with its reason or summary leads, open work
#: under a goal or stage that is done, or work in review with nothing for the owner
#: to answer — or an agent would go over the owner's open question, where
#: withdrawing its own question is its way out, or decide for the owner whether work
#: in triage or put off is to be done (`acceptance_question`), or start work under a goal or
#: stage that waits for the owner's word (`start_on_word`), or cancel work under a goal or stage
#: it was never shown (`cancel_list`, which the service refuses with the list).
UNFORCED = frozenset(
    {
        "goal_or_stage",
        "container_state",
        "deferred",
        "acceptance",
        "executor",
        "new_item",
        "children",
        "question",
        "review_question",
        "cancel_list",
        "acceptance_question",
        start_word.TAG,
    }
)
#: How many of the open items under a goal or stage its `children` refusal names.
NAMED_OPEN = 5
#: The category whose entry asks the owner what to check, and which the answer leaves.
REVIEW = "review"

#: Where a new item is never created: the move there carries what entering asks for
#: — what the owner is to check, the reason, the summary — and a creation has none.
MOVED_INTO_ONLY = ("review", "blocked", "completed", "cancelled")


def refuse(refusals: list[Finding], force: bool, *, expected_refusal: str | None = None) -> None:
    """An override can cover only what its reader saw. A workflow change need
    not touch the item's revision, so compare the findings under the write lock.
    """

    message = "; ".join(f"[{guard}] {detail}" for guard, detail in refusals)
    if force and expected_refusal is not None and message != expected_refusal:
        raise model.WorkflowGuardError(
            message or "[transition] There is no longer a refusal to override. Try the move again."
        )
    if any(guard in UNFORCED for guard, _ in refusals) or (refusals and not force):
        raise model.WorkflowGuardError(message)


def placement(
    item: Mapping[str, object] | sqlite3.Row,
    current: sqlite3.Row | None,
    target: sqlite3.Row,
    *,
    reference: str,
    basis: object,
    undecided: bool = False,
) -> list[Finding]:
    """What the work model refuses of an item standing in `target`, coming from `current`.

    `current` is None for an item being created. `basis` is the acceptance the item
    has or the write gives it. These refusals hold however the item gets there —
    created, moved or started by a claim — and none of them is forced. A new item
    asked to stand in review, blocked or a closed state is refused that alone: the
    move it is told to make there meets the rest. `undecided` says the owner's question
    whether to do the item is open (`acceptance_question`), which refuses the move by
    itself: the missing basis is then no refusal of its own, since its advice, an
    assignment, would meet that question again.
    """

    found: list[Finding] = []
    container = item["kind"] == model.CONTAINER_KIND
    category = str(target["category"])
    was = None if current is None else str(current["category"])
    if was is None and category in MOVED_INTO_ONLY:
        return [
            (
                "new_item",
                f"{reference} cannot be created in {target['name']}: create it, then move it"
                " there with transition, which carries what that move needs (to_check,"
                " reason, summary)",
            )
        ]
    if container and category in model.TASK_ONLY_CATEGORIES:
        found.append(
            (
                "goal_or_stage",
                f"{reference} is a goal or stage: nobody works one, so it never stands in"
                f" {target['name']}; accept it with ready, and work the tasks under it",
            )
        )
    if category == "deferred" and was != "deferred":
        found.append(
            (
                "deferred",
                f"{reference} is put off with defer, which names the day or item it comes"
                " back on, not by a move",
            )
        )
    if container and category == "triage" and was == model.SERVICE_CATEGORY:
        found.append(
            (
                "container_state",
                f"{reference} is an accepted goal or stage: it is closed or cancelled,"
                " never put back in triage",
            )
        )
    if container and category == "completed" and was in (None, *model.UNACCEPTED_CATEGORIES):
        found.append(
            (
                "container_state",
                f"{reference} was never accepted: work that is not to be done is cancelled,"
                " not completed",
            )
        )
    if category in model.ACCEPTED_CATEGORIES and not basis and not undecided:
        found.append(
            (
                "acceptance",
                f"{reference} is not accepted: pass acceptance {model.NAMED_BASIS} for work"
                " you were asked to do, or leave it to the owner to accept",
            )
        )
    return found


def findings(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    target: sqlite3.Row,
    *,
    reason: str = "",
    basis: object = None,
    held: bool | None = None,
    to_check: str = "",
    following: str | None = None,
    author: str | None = None,
    settings: participation.Settings,
) -> tuple[list[Finding], list[str]]:
    """Hard refusals and soft warnings for moving `item` to `target` state.

    `basis` is the acceptance the item has or the move gives it. `held` says
    whether a holder stands on the item after the write, for a write that takes
    the claim itself; left out, it is read from the item. `to_check` is what the
    owner is to check, which a move into review needs: it becomes the owner's
    question there, and review asks what a close asks besides. `following` is the
    owner's answered question a cancel follows from, whose answer does not count
    as a person's act (`person_spoke`). `author` is what the caller signs, which says
    whether a caller with no proved session holds the item. `settings` is the write's
    snapshot of the participation setting, which the lease is read by.
    """

    current = conn.execute(
        "SELECT * FROM workflow_states WHERE state_id = ?", (item["state_id"],)
    ).fetchone()
    if current is None:
        raise model.PlanningError("this work item points at a state its workflow does not have")
    if current["workflow_id"] != target["workflow_id"]:
        raise model.PlanningError("a work item cannot move into another workflow's state")

    refusals: list[Finding] = []
    warnings: list[str] = []
    reference = model.human_id(_space_key(conn, item["planning_space_id"]), int(item["number"]))
    checklist = model.checklist(item["checklist"])

    if current["state_id"] != target["state_id"]:
        permitted = conn.execute(
            "SELECT 1 FROM workflow_transitions WHERE workflow_id = ? AND from_state_id = ?"
            " AND to_state_id = ? LIMIT 1",
            (target["workflow_id"], current["state_id"], target["state_id"]),
        ).fetchone()
        if permitted is None:
            refusals.append(
                (
                    "transition",
                    f"{reference} cannot move from {current['name']} to {target['name']}:"
                    " the workflow has no such transition",
                )
            )

    entering = (
        current["category"] != target["category"] or current["state_id"] != target["state_id"]
    )
    undecided = acceptance_question(conn, item, current, target, reference)
    refusals += placement(
        item, current, target, reference=reference, basis=basis, undecided=bool(undecided)
    )
    if (
        target["category"] == "active"
        and current["category"] != "active"
        and item["kind"] != model.CONTAINER_KIND
    ):
        # Coming in from anywhere else, a task at work has a holder after the write: a
        # claim this write takes, or one it already has, as a blocked task keeps it.
        if held is None:
            held = bool(item["claim_ref"]) or any(step["claimed_by"] for step in checklist)
        if not held:
            refusals.append(
                (
                    "executor",
                    f"{reference} has no executor: claim the item or claim one of its"
                    " checklist steps before starting it",
                )
            )
        waits = start_word.refusal(conn, item, reference, author)
        if waits:
            refusals.append((start_word.TAG, waits))
        warning = lease_warning(conn, item, reference, settings=settings)
        if warning:
            warnings.append(warning)
    if target["category"] == "review" and entering:
        # A confirmed write names its session as well as a session ref does, and
        # agents no longer attach one by hand now that Valkama records it. A commit
        # counts while it is attached as the card shows it, not rewritten.
        evidence = (
            conn.execute(
                "SELECT 1 FROM work_item_refs WHERE work_item_id = ? AND kind = 'session'"
                " UNION ALL SELECT 1 FROM work_item_commits a"
                " JOIN commits c ON c.commit_id = a.commit_id"
                " WHERE a.work_item_id = ? AND c.rewritten_to IS NULL LIMIT 1",
                (item["work_item_id"], item["work_item_id"]),
            ).fetchone()
            or conn.execute(
                "SELECT 1 FROM execution_events WHERE work_item_id = ? AND kind = 'planning_write'"
                " AND identity_state = 'confirmed' AND COALESCE(session_id, '') <> '' LIMIT 1",
                (item["work_item_id"],),
            ).fetchone()
        )
        if evidence is None:
            warnings.append(
                f"{reference} enters {target['name']} with no session ref or attached commit"
            )
    if target["category"] in ("review", "completed") and entering:
        if any("proof" in step for step in checklist):
            from . import check_receipts

            checked = check_receipts.review(conn, item, checklist)
            if checked and any(
                result["state"] not in ("current", "skipped")
                for result in checked["conditions"].values()
            ):
                refusals.append(
                    (
                        "checklist",
                        f"{reference}: rerun the recorded condition checks"
                        " or attach a reason for skipping them",
                    )
                )
        unconfirmed = previous_holder(reference, checklist)
        if unconfirmed:
            refusals.append(("previous_holder", unconfirmed))
    closing = bool(target["is_terminal"]) and entering
    # Work offered for the owner's check is offered as done: review asks what a
    # completed close asks, and what the owner is to check besides.
    into_review = target["category"] == REVIEW and current["category"] != REVIEW
    if closing or into_review:
        doing = "closing it" if closing else f"moving it to {target['name']}"
        # Cancelled work closes with the steps it never did still open: ticking
        # them would claim work that did not happen. The summary still has to
        # say why it stopped.
        open_steps = [step for step in checklist if not step["done"]]
        if open_steps and target["category"] != "cancelled":
            refusals.append(
                (
                    "checklist",
                    f"{reference} has {len(open_steps)} open checklist step(s); tick or"
                    f" reopen them honestly before {doing}",
                )
            )
        if not item["summary"]:
            refusals.append(
                (
                    "summary",
                    f"{reference} has no closing summary; record what was done and what"
                    f" comes next before {doing}",
                )
            )
    if into_review and not to_check.strip():
        refusals.append(
            (
                "review_question",
                f"{reference} enters {target['name']} only with to_check, what the owner is to"
                " check: it becomes the owner's question on the item, whose answer completes"
                " it or returns it to work",
            )
        )
    asked = owner_question(conn, item, current, target, reference)
    if asked:
        refusals.append(("question", asked))
    if undecided:
        refusals.append(("acceptance_question", undecided))
    if closing:
        spoke = person_spoke(
            conn,
            item,
            reference,
            following=following,
            completing=target["category"] == "completed",
        )
        if spoke:
            refusals.append(("person_spoke", spoke))
    if target["category"] == "completed" and entering and item["kind"] == model.CONTAINER_KIND:
        under = children(conn, item, reference)
        if under:
            refusals.append(("children", under))
    if target["category"] == "blocked" and entering and not reason.strip():
        # Blocked is set by hand for a cause outside Valkama. Work that waits on
        # another item is linked `blocks` and stays where it is, showing waits_for.
        refusals.append(
            (
                "blocker",
                f"{reference} needs a stated reason to be blocked: blocking by hand is for a"
                " cause outside Valkama; an item that waits on another is linked blocks and"
                " stays where it is",
            )
        )
    return refusals, warnings


def children(conn: sqlite3.Connection, item: sqlite3.Row, reference: str) -> str:
    """What stops a goal or stage from completing: the open work under it, at any depth.

    Done means nothing under it is open, an item in triage or deferred included: when
    the last item closes it comes to await confirmation, and completing it then is
    the confirmation. Forcing it would leave open work under work that is done.
    """

    found = item_tree.open_under(conn, str(item["work_item_id"]))
    if not found:
        return ""
    named = ", ".join(found[:NAMED_OPEN])
    more = f" and {len(found) - NAMED_OPEN} more" if len(found) > NAMED_OPEN else ""
    ticked = item_tree.named_by_done_steps(item, found)
    check = (
        f". Its ticked steps name {', '.join(ticked)}: check each, and close what is done"
        " rather than move it out"
        if ticked
        else ""
    )
    return (
        f"{reference} has {len(found)} open item(s) under it: {named}{more}; close, cancel or"
        f" move out what is open under it, and it awaits confirmation once nothing is{check}"
    )


def previous_holder(reference: str, checklist: list[dict]) -> str:
    """What stops review or a close while a lapsed holder's ticks wait for confirmation.

    Nobody stands behind a tick whose holder's lease lapsed, so a fresh tick
    confirms the work it claims before that work is offered as done. A cancelled
    close claims nothing, so it is not asked.
    """

    flagged = sum(1 for step in checklist if step["done"] and step[model.PREVIOUS_HOLDER])
    if not flagged:
        return ""
    return (
        f"{reference} has {flagged} step(s) ticked by a holder whose lease lapsed:"
        " tick them again to confirm them, or reopen them"
    )


def owner_question(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    current: sqlite3.Row,
    target: sqlite3.Row,
    reference: str,
) -> str:
    """What stops an agent's move over a question to the owner still open on the item.

    An agent does not complete an item, or take it out of review anywhere but a
    cancel, while the owner has a question on it to answer: the answer is the
    owner's decision, and moving past it decides for them. A cancel stays open and
    ends the questions as it closes. A person is not held to it: closing an item
    they were asked about is their answer. The question that a goal or stage awaits
    its confirmation by does not stop that confirmation, which completes it.
    """

    category = str(target["category"])
    completing = category == "completed" and current["category"] != "completed"
    leaving = current["category"] == REVIEW and category not in (REVIEW, "cancelled")
    if not (completing or leaving) or not calls.from_agent():
        return ""
    spared = {"confirm"} if completing else set()
    found = [
        row
        for row in questions.open_rows(conn, str(item["work_item_id"]))
        if row["purpose"] not in spared
    ]
    if not found:
        return ""
    doing = "complete it" if completing else f"move it out of {current['name']}"
    return (
        f"{reference} has {len(found)} open question(s) to the owner, and an agent does not"
        f" {doing} over them: wait for the owner's answer, or withdraw a question you asked"
    )


def converting_question(conn: sqlite3.Connection, item: sqlite3.Row, reference: str) -> str:
    """What stops an agent's conversion of an item while a question to the owner is open on it.

    The question was asked of the item as it is, and converting it changes what it is.
    A person is not held to it, as with a close. The question a goal or stage awaits
    its confirmation by does not stop it: made a task, it awaits nothing, and the
    question ends with the wait.
    """

    if not calls.from_agent():
        return ""
    found = [
        row
        for row in questions.open_rows(conn, str(item["work_item_id"]))
        if row["purpose"] != "confirm"
    ]
    if not found:
        return ""
    return (
        f"{reference} has {len(found)} open question(s) to the owner, and an agent does not"
        " convert it over them: wait for the owner's answer, or withdraw a question you asked"
    )


def acceptance_question(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    current: sqlite3.Row,
    target: sqlite3.Row,
    reference: str,
) -> str:
    """What stops an agent's move of work the owner is asked whether to do.

    Whether work in triage or put off is to be done is the owner's question while it
    is open on the item, or over an item with no basis (`questions.acceptance_asked`):
    a move out, or putting it off again, would answer it for them, and so would a move
    that names an assignment. Only a cancel goes before the answer, and ends the
    question as it closes; a person's move is their answer.
    """

    if current["category"] not in model.UNACCEPTED_CATEGORIES:
        return ""
    if target["category"] == "cancelled" or not calls.from_agent():
        return ""
    asked = questions.acceptance_asked(conn, item)
    if asked is None:
        return ""
    return (
        f"the owner has not decided whether {reference} is to be done"
        f" (question {asked['request_id']}): wait for the answer; only a cancel moves it"
        " before then"
    )


def person_spoke(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    reference: str,
    *,
    following: str | None = None,
    completing: bool = False,
    act: str = "close",
) -> str:
    """What a person did that the agent closing this item has not been told.

    Only an agent answers to this: a person closes as they see fit, and the runner
    is not deciding anything. What this call itself wrote is left out, so a batch's
    comment does not clear the way for its own transition. `following` is the owner's
    answered question a cancel follows from: the agent named that answer, so it is
    left out; any other act of a person still refuses. `act` names in the refusal
    what the call was doing, a close or a merge.

    Told is the agent's own: its last write on the item, or what its client hook
    has handed it (`hooks.marks`), whichever is later. That needs a confirmed
    session and a marks file for it; a call without either, a client with no hook
    or a damaged file, answers to the item's window instead, which any agent's
    write ends. What the owner's answer to a question on another item did here is left
    out of a completion by the session that asked it and was told of the answer
    (`_heard_answers`): the work the answer took on is done. A cancel or a merge
    undoes what the answer did, so there it still refuses.
    """

    if not calls.from_agent():
        return ""
    own = calls.written(conn)
    own_call = None if own is None else own[0]
    work_item_id = str(item["work_item_id"])
    told = _told_through(conn, work_item_id)
    spared = _heard_answers(conn, work_item_id, own_call) if completing else frozenset()
    if told is None:
        events = person_events.since_last_agent_write(
            conn, work_item_id, own_call=own_call, spared=spared, asking=calls.caller()
        )
        since = "since an agent last wrote to it"
    else:
        identity, through = told
        events = person_events.since_told(
            conn,
            work_item_id,
            identity[0],
            identity[1],
            through,
            own_call=own_call,
            spared=spared,
        )
        since = "that you have not been told of"
    if following is not None:
        events = [
            event
            for event in events
            if not (event["kind"] == "question_answered" and event.get("request_id") == following)
        ]
    if not events:
        return ""
    named = (
        " The answer that `following` names does not count here." if following is not None else ""
    )
    return (
        f"a person acted on {reference} through the interface {since}:"
        f" {person_events.describe(events)}. Read the item with get_work_item; then write"
        f" what you did about it as a comment on {reference} in a call of its own, and"
        f" {act} in the next call: a comment sent in the same call as the {act} does not"
        f" count. Or pass force to {act} over it.{named}"
    )


def _heard_answers(
    conn: sqlite3.Connection, work_item_id: str, own_call: int | None
) -> frozenset[int]:
    """The calls that wrote on this item only by carrying out the owner's answer to a
    question on another one, which the calling agent's session asked and the agent was
    told of: a task the answer to its group took on is no news to who asked for it.

    Told is the agent's place on the question's item: its own last write there, or its
    hook's. The hook tells the answer to whoever asked, and to the asker's orchestrator,
    even where they do not hold that item, so for these its place counts either way.
    """

    identity = calls.current()
    if identity is None or identity.state != calls.CONFIRMED or not identity.session_id:
        return frozenset()
    session, agent = identity.session_id, identity.agent_id
    store = store_metadata.database_file(conn)
    heard = set()
    for call, asked_on, question in person_events.carried_here(conn, work_item_id):
        asker = person_events.author_of(conn, asked_on, {"request_id": question})
        if asker is None or asker[0] != session:
            continue
        through = (
            marks.told_through(
                store, session, agent, asked_on, addressed=agent is None or agent == asker[1]
            )
            if store
            else None
        )
        told = person_events.place(conn, asked_on, session, agent, through or 0, own_call=own_call)
        if call <= told:
            heard.add(call)
    return frozenset(heard)


def _told_through(
    conn: sqlite3.Connection, work_item_id: str
) -> tuple[tuple[str, str | None], int] | None:
    """The calling agent and how far its hook told it about the item; None for the old rule."""

    identity = calls.current()
    if identity is None or identity.state != calls.CONFIRMED or not identity.session_id:
        return None
    store = store_metadata.database_file(conn)
    if not store:
        return None
    through = marks.told_through(store, identity.session_id, identity.agent_id, work_item_id)
    if through is None:
        return None
    return (identity.session_id, identity.agent_id), through


def lease_warning(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    reference: str,
    *,
    settings: participation.Settings,
) -> str:
    """What to say when the executor the guard accepted may not be there.

    A claim still counts as an executor: refusing an unconfirmed one would
    refuse every claim made before identity existed and every client without
    it. A claim the owner took in the browser needs no such remark. `settings`
    is the snapshot of the write that asks.
    """

    lease = leases.lease(conn, item, settings=settings)
    if lease is None or lease.source == calls.BROWSER:
        return ""
    if lease.state == leases.UNCONFIRMED:
        return f"{reference} starts under a claim by {lease.holder} that no session confirmed"
    if lease.state == leases.STALE:
        return f"{reference} starts under a stale claim by {lease.holder}: its session is gone"
    return ""


def _space_key(conn: sqlite3.Connection, planning_space_id: str) -> str:
    row = conn.execute(
        "SELECT key FROM planning_spaces WHERE planning_space_id = ?", (planning_space_id,)
    ).fetchone()
    if row is None:
        raise model.PlanningError("planning space does not exist")
    return str(row[0])
