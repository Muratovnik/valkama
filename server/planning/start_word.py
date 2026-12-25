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
- **Work stays under it.** An agent moves nothing out from under the hold, to another goal or
  to the top level (`leaving_refusal`), where it could be taken without the word. Tidying goes
  on: work there is cancelled, split and merged with its duplicates, and a merge into work
  outside is refused only where nobody accepted that (`merged_away`).
- **Listing it** (`waiting`): the read of the owner's questions carries the holds beside
  them, each with the open tasks under it, so the owner starts work from one place.
- **Lifting it**: the owner answers its question, or an agent sends the step `start` with
  `when: now` and the owner's words. No other answer, decline or withdrawal ends it.
- **Ending it** (`end`): it goes unanswered once the goal no longer stands accepted and
  open. A close ends it as it ends every request (`questions.end`). An agent that takes
  such a goal up again finds it held as before (`resume`): no word came meanwhile. So does
  one Valkama brings back as its condition comes.
- **Before that** the goal has not started, though nothing stands open on it (`_unstarted`):
  put off, moved out to triage or closed, it is held to what it was held to. An agent starts no work
  under it by its number (`refusal`), and it is not converted into a task
  (`converting_refusal`). A merge moves the hold, open or ended so, to a survivor that can
  hold, and is refused into any other (`merge_refusal`, `follow`).

The module sits above `questions` and the leases and below the item tree, the
transitions and the service, which ask it.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Mapping, Sequence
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
    prompt = f"{PROMPT}\n\nThe owner's words: {words}" if words else PROMPT
    return _ask(conn, work_item_id, author, prompt)


def _ask(conn: sqlite3.Connection, work_item_id: str, author: str | None, prompt: str) -> str:
    return questions.ask(
        conn,
        work_item_id,
        kind="question",
        prompt=prompt,
        fields=request_model.fields(request_model.start_word_fields()),
        author=author,
    )


def resume(conn: sqlite3.Connection, work_item_id: str, reference: str, author: str | None) -> str:
    """Hold again a goal or stage just taken back up by an agent, or brought back by Valkama as
    its condition came, when its last hold ended with no word of the owner's: closed, put off
    or moved out, it was never started. One the owner opened with no hold since then stays
    started. The warning the agent hears; empty when nothing is held.

    Brought back by Valkama, the hold is asked as whoever asked the last one, who hears the
    owner's word when it comes."""

    if not calls.without_the_owner():
        return ""
    last = _unstarted(conn, work_item_id, but=calls.call_id(conn, work_item_id))
    if last is None:
        return ""
    asker = str(last["author"]) if calls.by_valkama() else author
    _ask(conn, work_item_id, asker, str(last["prompt"]))
    return (
        f"{reference} waits for the owner's word to start, as it did before: do not start work"
        " under it"
    )


def _unstarted(
    conn: sqlite3.Connection, work_item_id: str, *, but: int | None = None
) -> sqlite3.Row | None:
    """The last hold of an item that has not started: it ended with no word of the owner's, and
    nobody opened the item since. None for any other item, one held now among them. `but` is
    a call whose own opening of the item does not count."""

    last: sqlite3.Row | None = conn.execute(_LAST, (work_item_id,)).fetchone()
    if last is None or last["status"] != "expired":
        return None
    opened = conn.execute(_OPENED_SINCE, (work_item_id, str(last["request_id"]), but)).fetchone()
    return last if opened is None else None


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

    A hold on any goal or stage over it does, the nearest named, and so does one of them put
    off, moved out or closed before the owner said to start it. Work the caller holds already, by its
    claim or a step's, goes on, and a person is not held to it.
    """

    if row["parent_id"] is None or not calls.from_agent():
        return ""
    over = _not_started(conn, str(row["parent_id"]))
    if not over or _mine(conn, row, author):
        return ""
    held = next((one.reference for one in over if one.held), None)
    if held is None:
        left = over[0].reference
        return (
            f"{left} left accepted work before the owner said to start it: do not start"
            f" {reference}. Ask the owner; once they say to start, accept {left} again and lift"
            " its wait with start {when: now, words: what the owner said} in"
            " apply_work_item_changes"
        )
    return (
        f"{held} waits for the owner's word to start: do not start {reference}. Once the owner"
        f" says to start, lift it on {held} with start {{when: now, words: what the owner said}}"
        " in apply_work_item_changes"
    )


@dataclass(frozen=True)
class _NotStarted:
    """A goal or stage that waits for the owner's word: by an open hold (`held`), or because it
    left accepted work before the word came."""

    work_item_id: str
    reference: str
    held: bool


def _not_started(conn: sqlite3.Connection, work_item_id: str) -> list[_NotStarted]:
    """An item and those over it that wait for the owner's word, the nearest first: held now,
    or not accepted and open now and not started since the owner was to say when
    (`_unstarted`)."""

    chain = _chain(conn, work_item_id)
    standing = holds(conn, items=chain)
    found = []
    for one, (_id, _parent, key, number, category) in chain.items():
        held = one in standing
        if held or (category != model.SERVICE_CATEGORY and _unstarted(conn, one) is not None):
            found.append(_NotStarted(one, model.human_id(str(key), int(number)), held))
    return found


def _chain(conn: sqlite3.Connection, work_item_id: str) -> dict[str, sqlite3.Row]:
    """An item and each one over it up to its root, in that order, by id (`_CHAINS`)."""

    found = {str(row[0]): row for row in conn.execute(_CHAINS, (json.dumps([work_item_id]),))}
    over = lineage.ancestors(work_item_id, lambda item: found[item][1])
    return {one: found[one] for one in (work_item_id, *over)}


def _leaving(conn: sqlite3.Connection, row: sqlite3.Row, to: str | None) -> str | None:
    """The nearest goal or stage over the item `row` that waits for the owner's word and would
    no longer stand over it under `to`, None being the top level; None when none would."""

    if row["parent_id"] is None:
        return None
    waits = _not_started(conn, str(row["parent_id"]))
    kept = _chain(conn, to) if waits and to is not None else {}
    return next((one.reference for one in waits if one.work_item_id not in kept), None)


def leaving_refusal(
    conn: sqlite3.Connection, row: sqlite3.Row, reference: str, to: str | None
) -> str:
    """What stops an agent from moving the item `row` under `to`, or to the top level: a goal or
    stage it would leave waits for the owner's word, and elsewhere the work could be taken
    without it. Held work is no exception: it goes on where it stands."""

    left = _leaving(conn, row, to) if calls.from_agent() else None
    if left is None:
        return ""
    return (
        f"{left} waits for the owner's word to start, and {reference} stays under it until then:"
        " elsewhere it could be started without that word. Ask the owner; a duplicate you merge"
        " and work not to be done you cancel where it stands"
    )


def merged_away(conn: sqlite3.Connection, row: sqlite3.Row, survivor: sqlite3.Row) -> str:
    """The goal or stage whose word the task `row` waits for and the task `survivor`, which an
    agent merges it into, does not; empty when there is none."""

    if row["kind"] == model.CONTAINER_KIND or not calls.from_agent():
        return ""
    to = None if survivor["parent_id"] is None else str(survivor["parent_id"])
    return _leaving(conn, row, to) or ""


def converting_refusal(conn: sqlite3.Connection, work_item_id: str, reference: str) -> str:
    """What stops a goal or stage that has not started, held now or put off or moved out as it
    waited, from becoming a task, which holds nothing and could be taken at once; whoever
    converts it."""

    if on(conn, work_item_id) is None and _unstarted(conn, work_item_id) is None:
        return ""
    return (
        f"{reference} waits for the owner's word to start, and a task cannot: ask the owner,"
        " and convert it once they started it"
    )


def merge_refusal(
    conn: sqlite3.Connection, reference: str, accepted_open: bool, merged: list[str]
) -> str:
    """What stops a merge that would lose a merged item's hold, or the wait it was put off
    with: a survivor that does not stand accepted and open has nowhere to keep it.
    `reference` names the survivor."""

    if accepted_open:
        return ""
    if not holds(conn, items=merged) and not any(_unstarted(conn, one) for one in merged):
        return ""
    return (
        f"work merged into {reference} waits for the owner's word to start, and {reference} is"
        " not accepted, so the hold would be lost: accept it first, or start the work"
    )


def follow(conn: sqlite3.Connection, merged: str, survivor: str, author: str | None) -> bool:
    """Ready a merged item's hold for the merge to move with its questions; whether the
    survivor waits by it from now on.

    A survivor that holds already keeps its own, and the merged item's ends: one item has
    one hold. A merged item that was put off as it waited has no open one to move, so the
    survivor is held anew, asked as whoever asked the last one.
    """

    if on(conn, merged) is None:
        last = _unstarted(conn, merged)
        if last is None or on(conn, survivor) is not None:
            return False
        _ask(conn, survivor, str(last["author"]), str(last["prompt"]))
        return True
    if on(conn, survivor) is None:
        return True
    end(conn, merged, author)
    return False


#: The last hold of one item, whether it stands or ended.
_LAST = (
    "SELECT r.request_id, r.status, r.prompt, r.author FROM work_item_requests r"  # noqa: S608 - constant text
    f" WHERE r.work_item_id = ? AND {questions.START_HOLD}"
    " ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1"
)
#: An opening of the item after the hold named ended, made by another call than this one.
_OPENED_SINCE = (
    "SELECT 1 FROM work_item_events o WHERE o.work_item_id = ? AND o.action = 'opened'"
    " AND o.id > (SELECT MAX(e.id) FROM work_item_events e"
    "  WHERE e.work_item_id = o.work_item_id AND e.action = 'request_expired' AND e.detail = ?)"
    " AND o.call_id IS NOT ? LIMIT 1"
)
#: The items named and each one over them up to its root, with its parent, its reference and the category it stands in.
_CHAINS = (
    f"WITH RECURSIVE {lineage.up('over', 'SELECT value FROM json_each(?)')}"  # noqa: S608 - fixed SQL fragments, values bound separately
    " SELECT i.work_item_id, i.parent_id, p.key, i.number, s.category FROM over o"
    " JOIN work_items i ON i.work_item_id = o.id"
    " JOIN workflow_states s ON s.state_id = i.state_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
)


def waited_on(conn: sqlite3.Connection, items: Iterable[str]) -> dict[str, str]:
    """For each of these items that stands held or under a held goal or stage, the nearest
    one held, by reference: whose start its own work waits on. Two reads for them all."""

    named = sorted(set(items))
    if not named:
        return {}
    chain = {str(found[0]): found for found in conn.execute(_CHAINS, (json.dumps(named),))}
    standing = holds(conn, items=chain)

    def parent(item: str) -> str | None:
        return chain[item][1] if item in chain else None

    waited = {}
    for item in named:
        held = next((at for at in (item, *lineage.ancestors(item, parent)) if at in standing), None)
        if held is not None:
            waited[item] = model.human_id(str(chain[held][2]), int(chain[held][3]))
    return waited


#: Each goal or stage named, with how many open tasks stand under it at any depth.
_TASKS_UNDER = (
    f"WITH RECURSIVE {lineage.down('under', 'SELECT value, value FROM json_each(?)', roots=True)}"  # noqa: S608 - fixed SQL fragments, values bound separately
    " SELECT i.work_item_id, i.parent_id, i.kind, i.title, p.key, i.number,"
    " SUM(w.kind <> ? AND s.is_terminal = 0) AS open_tasks"
    " FROM under u JOIN work_items i ON i.work_item_id = u.root"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " JOIN work_items w ON w.work_item_id = u.id"
    " JOIN workflow_states s ON s.state_id = w.state_id GROUP BY u.root"
)


def waiting(
    conn: sqlite3.Connection, clauses: Sequence[str] = (), parameters: Sequence[object] = ()
) -> list[dict]:
    """The goals and stages waiting for the owner's word, the longest wait first, of those the
    `clauses` on `work_items i` keep.

    `open_tasks` counts the open tasks under one at any depth, and `waits_on` names the
    nearest goal or stage over it that is held too: starting it alone lets no work go. Four
    statements however many wait, and one when none does.
    """

    found = questions.start_holds_on(conn, " AND ".join(clauses) or "1 = 1", parameters)
    if not found:
        return []
    named = json.dumps([str(row["work_item_id"]) for row in found])
    items = {
        str(row["work_item_id"]): row
        for row in conn.execute(_TASKS_UNDER, (named, model.CONTAINER_KIND))
    }
    over = waited_on(conn, (str(row["parent_id"]) for row in items.values() if row["parent_id"]))
    rows = []
    for held in found:
        item = items[str(held["work_item_id"])]
        rows.append(
            {
                "request_id": str(held["request_id"]),
                "reference": model.human_id(str(item["key"]), int(item["number"])),
                "title": str(item["title"]),
                "kind": model.outward_kind(item["kind"], item["parent_id"]),
                "open_tasks": int(item["open_tasks"]),
                "since": str(held["created_at"]),
                "waits_on": over.get(str(item["parent_id"])),
            }
        )
    return sorted(rows, key=lambda row: (row["since"], *model.parse_human_id(row["reference"])))


def _mine(conn: sqlite3.Connection, row: sqlite3.Row, author: str | None) -> bool:
    """Whether the caller holds the item already: its claim, or one of its steps, by any
    agent of the caller's session, or a launch of the person's that runs on it. That launch
    is the person's act, and a client that names its own session only once it runs, as Codex
    does, is not the session the claim names."""

    caller, actor = calls.current(), model.actor(author)
    lease = leases.lease(conn, row, settings=participation.load(conn))
    if lease is not None and (
        leases.held_by(lease, caller, actor)
        or (lease.source == calls.LAUNCH and lease.state == leases.LIVE)
    ):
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
    "leaving_refusal",
    "merge_refusal",
    "merged_away",
    "on",
    "put",
    "refusal",
    "refuse_reserved",
    "resume",
    "waited_on",
    "waiting",
]
