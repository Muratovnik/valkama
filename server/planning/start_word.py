"""An accepted goal or stage that waits for the owner's word to start.

The owner may take a goal on and still not want it begun. The goal then holds: it stays
accepted and open, and until the owner says to start, no agent takes work under it, at
any depth.

- **What the hold is.** One open request on the goal or stage, with one required field of
  the reserved id `start_on_word` and one option, `start`. Only the server writes such a
  field (`refuse_reserved`), so the field is what a hold is known by: `questions.START_HOLD`
  is the one condition a request row meets to be one. It is no question the owner is
  waited on for: `questions.OWNER_QUESTION` leaves it out, and with it every count, alert,
  lease and guard that reads questions to the owner. A build from before it reads it as a
  plain question.
- **Setting it** (`put`): the owner's answer `do` with `start: word` to the question
  whether to take the goal on, or the step `start` of a batch (`requests.set_start`). An
  item has one open hold at most.
- **While it stands** the queue gives nothing under it (`queue.withheld`), and an agent
  neither claims work there nor moves it into an active state (`refusal`). Work a session
  holds already stays with it, and a person's own claim, launch or move goes through and
  leaves the hold.
- **Lifting it**: the owner answers its question, or an agent sends the step `start` with
  `when: now` and the owner's words. No other answer, decline or withdrawal ends it.
- **Ending it** (`end`): it goes unanswered once the goal no longer stands accepted and
  open. A close ends it as it ends every request (`questions.end`). A merge moves it to a
  survivor that can hold (`merge_refusal`, `follow`), and a held goal is not converted
  into a task (`converting_refusal`).

The module sits above `questions` and the leases and below the item tree, the
transitions and the service, which ask it.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from . import calls, leases, lineage, model, participation, questions, request_model

#: The guard every refusal over a hold names, and the queue's code on the held item.
TAG = "start_on_word"
#: The question a hold is, as an agent and an earlier build read it.
PROMPT = (
    "Accepted, and waits for the owner's word to start. Agents take no work under it until"
    " the owner says to start."
)
#: The longest quotation of the owner's words a hold is set or lifted by.
WORDS_LIMIT = 2000


@dataclass(frozen=True)
class Hold:
    """One open hold: its question, the question's revision, and when it was set."""

    request_id: str
    revision: int
    since: str

    def record(self) -> dict[str, object]:
        """The `start_on_word` of a goal's or stage's record."""

        return {"request_id": self.request_id, "revision": self.revision, "since": self.since}


def holds(
    conn: sqlite3.Connection, *, spaces: Iterable[str] = (), items: Iterable[str] = ()
) -> dict[str, Hold]:
    """The open holds on the items of these spaces and on these items, by item, in one read."""

    return {
        str(row["work_item_id"]): Hold(
            str(row["request_id"]), int(row["revision"]), str(row["created_at"])
        )
        for row in questions.start_holds(conn, spaces=spaces, items=items)
    }


def on(conn: sqlite3.Connection, work_item_id: str) -> Hold | None:
    """The open hold on one item, or None."""

    return holds(conn, items=[work_item_id]).get(work_item_id)


def put(conn: sqlite3.Connection, work_item_id: str, author: str | None, words: str = "") -> str:
    """Hold an accepted goal or stage, by the call in progress; the id of its question.

    `author` is who asked for it, and `words` the owner's words it follows, quoted in the
    question. An item held already keeps the hold it has.
    """

    standing = on(conn, work_item_id)
    if standing is not None:
        return standing.request_id
    return questions.ask(
        conn,
        work_item_id,
        kind="question",
        prompt=f"{PROMPT}\n\nThe owner's words: {words}" if words else PROMPT,
        fields=request_model.fields(request_model.start_word_fields()),
        author=author,
    )


def follow_answer(
    conn: sqlite3.Connection, work_item_id: str, answers: Mapping[str, object], asker: str
) -> None:
    """Hold a goal or stage the owner's answer `do` just took on, when it says to start on
    their word; `asker` asked the question it answers, and hears the word when it comes."""

    if answers.get(request_model.START) == request_model.START_WORD:
        put(conn, work_item_id, asker)


def end(conn: sqlite3.Connection, work_item_id: str, author: str | None) -> None:
    """End the hold on an item, when it has one, unanswered, as withdrawn."""

    standing = on(conn, work_item_id)
    if standing is not None:
        questions.end(conn, work_item_id, "withdrawn", author, request_id=standing.request_id)


def refuse_reserved(fields: list[dict]) -> None:
    """Refuse a field of the reserved id to a question the server does not write itself."""

    if any(field["id"] == request_model.START_ON_WORD for field in fields):
        raise model.PlanningError(
            f"the field id {request_model.START_ON_WORD} is Valkama's own: name the field"
            " otherwise, and hold a goal or stage with start in apply_work_item_changes"
        )


def refusal(conn: sqlite3.Connection, row: sqlite3.Row, reference: str, author: str | None) -> str:
    """What stops an agent from starting the item `row`; empty when nothing does.

    A hold on any goal or stage over it does, the nearest named. Work the caller holds
    already, by its claim or a step's, goes on, and a person is not held to it.
    """

    if row["parent_id"] is None or not calls.from_agent():
        return ""
    held = _over(conn, str(row["work_item_id"]))
    if held is None or _mine(conn, row, author):
        return ""
    return (
        f"{held} waits for the owner's word to start: do not start {reference}. Once the owner"
        f" says to start, lift it on {held} with start {{when: now, words: what the owner said}}"
        " in apply_work_item_changes"
    )


def converting_refusal(conn: sqlite3.Connection, work_item_id: str, reference: str) -> str:
    """What stops a held goal or stage from becoming a task, which holds nothing and could be
    taken at once; whoever converts it."""

    if on(conn, work_item_id) is None:
        return ""
    return (
        f"{reference} waits for the owner's word to start, and a task cannot: start it or put"
        " it off first, then convert it"
    )


def merge_refusal(
    conn: sqlite3.Connection, reference: str, accepted_open: bool, merged: list[str]
) -> str:
    """What stops a merge that would lose a merged item's hold: a survivor that does not
    stand accepted and open has nowhere to keep it. `reference` names the survivor."""

    if accepted_open or not holds(conn, items=merged):
        return ""
    return (
        f"work merged into {reference} waits for the owner's word to start, and {reference} is"
        " not accepted, so the hold would be lost: accept it first, or start the work"
    )


def follow(conn: sqlite3.Connection, merged: str, survivor: str, author: str | None) -> bool:
    """Ready a merged item's hold for the merge to move with its questions; whether it moves.

    A survivor that holds already keeps its own, and the merged item's ends: one item has
    one hold.
    """

    if on(conn, merged) is None:
        return False
    if on(conn, survivor) is None:
        return True
    end(conn, merged, author)
    return False


#: The item named and each one over it up to its root, with its parent and its reference.
_CHAIN = (
    f"WITH RECURSIVE {lineage.up('over', 'SELECT ?')}"  # noqa: S608 - fixed SQL fragments, values bound separately
    " SELECT i.work_item_id, i.parent_id, p.key, i.number FROM over o"
    " JOIN work_items i ON i.work_item_id = o.id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
)


def _over(conn: sqlite3.Connection, work_item_id: str) -> str | None:
    """The nearest held goal or stage over the item, by reference."""

    chain = {str(found[0]): found for found in conn.execute(_CHAIN, (work_item_id,))}

    def parent(item: str) -> str | None:
        return chain[item][1] if item in chain else None

    above = list(lineage.ancestors(work_item_id, parent))
    standing = holds(conn, items=above)
    for identity in above:
        if identity in standing:
            return model.human_id(str(chain[identity][2]), int(chain[identity][3]))
    return None


def _mine(conn: sqlite3.Connection, row: sqlite3.Row, author: str | None) -> bool:
    """Whether the caller holds the item already: its claim, or one of its steps, by any
    agent of the caller's session."""

    caller, actor = calls.current(), model.actor(author)
    lease = leases.lease(conn, row, settings=participation.load(conn))
    if lease is not None and leases.held_by(lease, caller, actor):
        return True
    label = calls.holder(author)
    label = calls.session_holder(label) or label
    held = [str(step["claimed_by"]) for step in model.checklist(row["checklist"])]
    return any(step and (calls.session_holder(step) or step) == label for step in held)


__all__ = [
    "PROMPT",
    "TAG",
    "WORDS_LIMIT",
    "Hold",
    "converting_refusal",
    "end",
    "follow",
    "follow_answer",
    "holds",
    "merge_refusal",
    "on",
    "put",
    "refusal",
    "refuse_reserved",
]
