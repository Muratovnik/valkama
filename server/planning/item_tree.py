"""What a record derives from the items around it: a container's state, a start, a wait.

A container's state is never stored. An accepted open goal or stage stands in the
workflow's service state, and what a reader sees of it is worked out at every read
from three facts about the work under it:

- whether it had children: it has some now, or a `child_left` event says one left;
- whether any child is open: its stored category is neither completed nor cancelled,
  so a child in triage or deferred is open, and a child container is open until it
  is closed or cancelled;
- whether any descendant started: some item under it, at any depth, has a
  `started_at`. The work under a closed stage counts; work moved out does not.

No children is `not_started`. Children and none open is `awaiting_confirmation`,
even when every one was cancelled before it began: confirming is where the owner
decides what a goal whose work was all cancelled is for. Children with one open is
`in_progress` once anything under it started, and `not_started` until then.

A container records no start of its own: it started when the first thing under it
did. A record also says which open items block it, `waits_for`, by reference, and
which cancelled ones are still linked to block it, `cancelled_blockers`.

A tree also holds what the take-next queue asks of an item and the items over it
(`queue.withheld`): each item's category, what blocks each, which items an open
question to the owner holds up, which goals and stages wait to be cancelled, which
wait for the owner's word to start, which tasks repeats raise (`repeats`) and which wait
for a watch of their own (`work_waits`).

The rule is stated once, here, over a `Tree` of loaded facts, and every read asks
it: one item's record loads the tree below that item, and a read of many items
loads the whole of their spaces in one statement, however many containers they
hold, so a board of a thousand items costs no statement per container.
"""

from __future__ import annotations

import json
import re
import sqlite3
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field, replace

from . import lineage, model, questions, repeats, start_word, states, work_waits

#: What an accepted open container derives, in the order the work goes through them.
CONTAINER_STATES = ("not_started", "in_progress", "awaiting_confirmation")

#: The facts of each item the rule reads, from its row and its state's, and whether its
#: workflow lets a claim start it where it stands. An attached store an earlier build
#: wrote is read as it is: it records no start, and its `{started}` reads as null there.
_FACTS = (
    "SELECT i.work_item_id, i.parent_id, i.kind, {started}, s.category,"  # noqa: S608 - constant text
    " CASE WHEN i.kind = 'container' THEN EXISTS (SELECT 1 FROM work_item_events e"
    "  WHERE e.work_item_id = i.work_item_id AND e.action = 'child_left') ELSE 0 END, "
    + states.STARTS_CLAUSE
    + " FROM work_items i JOIN workflow_states s ON s.state_id = i.state_id"
)
#: Every item of the spaces named, as one JSON array.
_SPACES = _FACTS + " WHERE i.planning_space_id IN (SELECT value FROM json_each(?))"  # noqa: S608 - constant text
#: A search shows only the page. A task needs its ancestors' queue facts and a
#: container needs its descendants' starts. Descend from the hits, never their parents.
_HITS = "SELECT value FROM json_each(:hits)"
_IN_SCOPE = " IN (SELECT value FROM json_each(:spaces))"
_PAGE = (
    "WITH RECURSIVE "  # noqa: S608 - fixed expressions, bound page and space ids
    + lineage.up("parents", _HITS, " AND w.planning_space_id" + _IN_SCOPE)
    + ", "
    + lineage.down("branches", _HITS, " WHERE w.planning_space_id" + _IN_SCOPE)
    + " "
    + _FACTS
    + " WHERE i.work_item_id IN (SELECT id FROM parents UNION SELECT id FROM branches)"
    " AND i.planning_space_id" + _IN_SCOPE
)
#: The items named, as one JSON array, and everything under each, at any depth.
_BELOW = (
    f"WITH RECURSIVE {lineage.down('below', 'SELECT value FROM json_each(?)')}"  # noqa: S608 - fixed SQL fragments, values bound separately
    + _FACTS
    + " JOIN below b ON b.id = i.work_item_id"
)
#: The read-only space must constrain both the seed and each descendant.
#: Space membership is a guard. Prefer the id and parent indexes over looking
#: through the whole space for each visited item, even without ANALYZE statistics.
_BELOW_IN_SPACE = "WITH RECURSIVE " + lineage.down(  # noqa: S608 - fixed SQL fragments, values bound separately
    "below",
    "SELECT work_item_id FROM work_items WHERE likely(planning_space_id = ?)"
    " AND work_item_id IN (SELECT value FROM json_each(?))",
    " WHERE likely(w.planning_space_id = ?)",
)
#: Every item over the one named, at any height. `UNION` keeps each once, so a cycle
#: in a damaged store ends instead of looping.
_OVER = (
    "WITH RECURSIVE "  # noqa: S608 - fixed SQL fragments, values bound separately
    + lineage.up("over", "SELECT parent_id FROM work_items WHERE work_item_id = ?")
    + _FACTS
    + " JOIN over o ON o.id = i.work_item_id"
)
#: The items that block each item named and are open or cancelled, by reference, and
#: whether each is open: the open ones are what it waits for, the cancelled ones what
#: its `cancelled_blockers` names.
_WAITS = (
    "SELECT l.to_id, p.key, b.number, bs.is_terminal = 0 FROM work_item_links l"
    " JOIN work_items b ON b.work_item_id = l.from_id"
    " JOIN workflow_states bs ON bs.state_id = b.state_id"
    " JOIN planning_spaces p ON p.planning_space_id = b.planning_space_id"
    " WHERE l.kind = 'blocks' AND (bs.is_terminal = 0 OR bs.category = 'cancelled')"
    " AND l.to_id IN ({targets})"
    " ORDER BY l.to_id, p.key, b.number"
)
_WAITS_IN_SPACES = _WAITS.format(
    targets="SELECT work_item_id FROM work_items"
    " WHERE planning_space_id IN (SELECT value FROM json_each(?))"
)
_WAITS_ON_ITEMS = _WAITS.format(targets="SELECT value FROM json_each(?)")
#: The items of the spaces named and the items named, each as one JSON array, whose
#: cancel waits for the owner or for the sessions it asked (`pending`).
_CANCELLING = (
    "SELECT DISTINCT a.work_item_id FROM pending_actions a"
    " JOIN work_items i ON i.work_item_id = a.work_item_id"
    " WHERE a.outcome IS NULL AND a.point IN ('cancel_outside', 'cancel_shared')"
    " AND (i.planning_space_id IN (SELECT value FROM json_each(?))"
    " OR a.work_item_id IN (SELECT value FROM json_each(?)))"
)


def _facts(conn: sqlite3.Connection, query: str) -> str:
    """The query with the start each row records, or null where the store has none."""

    recorded = conn.execute(
        "SELECT 1 FROM pragma_table_info('work_items') WHERE name = 'started_at'"
    ).fetchone()
    return query.format(started="i.started_at" if recorded else "NULL")


@dataclass(frozen=True)
class _Node:
    parent_id: str | None
    container: bool
    #: Its stored state's category; `model.SERVICE_CATEGORY` for an accepted open container.
    category: str
    #: Accepted and open: a container standing in the service state.
    accepted_open: bool
    #: Its stored category is completed or cancelled.
    closed: bool
    started_at: str | None
    #: A `child_left` event names a child that left it.
    lost_child: bool
    #: Its workflow leads from its state into work (`states.STARTS_CLAUSE`); None
    #: where it was not loaded, as for one task's own record.
    startable: bool | None


@dataclass(frozen=True)
class Tree:
    """The loaded facts of some items, and the rule that reads them."""

    nodes: Mapping[str, _Node]
    #: The open items that block each item, by reference.
    waits: Mapping[str, tuple[str, ...]]
    children: Mapping[str, tuple[str, ...]] = field(init=False)
    _open_parents: frozenset[str] = field(init=False)
    _first_starts: Mapping[str, str] = field(init=False)
    #: The cancelled items that block each item, by reference: a link that stands to
    #: work that will not be done.
    cancelled: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    #: The items over the ones loaded with what is under them: one task's record loads
    #: its own row and these, and nothing here derives what they derive.
    over: Mapping[str, _Node] = field(default_factory=dict)
    #: The items an open question to the owner holds up (`questions.asked`); None
    #: where the tree was loaded without them, as for what a link's end derives.
    asked: frozenset[str] | None = None
    #: The items whose cancel waits (`cancelling`); None where the tree was loaded
    #: without them, as `asked`.
    waiting_cancel: frozenset[str] | None = None
    #: The goals and stages that wait for the owner's word to start (`start_word`); None
    #: where the tree was loaded without them, as `asked`.
    holds: Mapping[str, start_word.Hold] | None = None
    #: The ready tasks nobody holds that enough sessions came back to, each with their
    #: number (`repeats.raised`); None where the tree was loaded without them, as `asked`.
    raised: Mapping[str, int] | None = None
    #: The watches each task waits for itself (`work_waits.awaited`); None where the tree was
    #: loaded without them, as `asked`.
    waited: Mapping[str, work_waits.Awaited] | None = None

    def __post_init__(self) -> None:
        children: dict[str, list[str]] = {}
        open_parents: set[str] = set()
        starts: list[tuple[str, str]] = []
        for identity, node in self.nodes.items():
            parent = node.parent_id
            if parent is None:
                continue
            children.setdefault(parent, []).append(identity)
            if not node.closed:
                open_parents.add(parent)
            if node.started_at is not None:
                starts.append((node.started_at, parent))
        object.__setattr__(
            self, "children", {parent: tuple(found) for parent, found in children.items()}
        )
        object.__setattr__(self, "_open_parents", frozenset(open_parents))
        object.__setattr__(self, "_first_starts", self._starts(starts))

    def _starts(self, starts: list[tuple[str, str]]) -> dict[str, str]:
        """The earliest start, even under a closed stage, reaches each ancestor once.

        A climb stops where an earlier one already reached the rest of the chain.
        This also ends a cycle in a damaged tree.
        """
        first: dict[str, str] = {}
        starts.sort()
        for at, parent in starts:
            current: str | None = parent
            while current is not None and current not in first and current in self.nodes:
                first[current] = at
                current = self.nodes[current].parent_id
        return first

    def descendants(self, identity: str) -> set[str]:
        return lineage.descendants(identity, self.children)

    def container_state(self, identity: str) -> str | None:
        """What an accepted open container derives; None for any other item."""

        node = self.nodes.get(identity)
        if node is None or not node.accepted_open:
            return None
        children = self.children.get(identity, ())
        if not children and not node.lost_child:
            return "not_started"
        if identity not in self._open_parents:
            return "awaiting_confirmation"
        return "in_progress" if identity in self._first_starts else "not_started"

    def confirmable(self, identity: str) -> bool:
        """Whether completing the item now confirms it: an accepted open container with
        nothing open under it, awaiting its confirmation or with nothing under it at all."""

        node = self.nodes.get(identity)
        return node is not None and node.accepted_open and identity not in self._open_parents

    def started_at(self, identity: str) -> str | None:
        """When the item started: a task's own record, a container's earliest descendant's."""

        node = self.nodes.get(identity)
        if node is None:
            return None
        return self._first_starts.get(identity) if node.container else node.started_at

    def waits_for(self, identity: str) -> list[str]:
        """The open items that block this one, by reference; none for a closed item."""

        node = self.nodes.get(identity)
        if node is not None and node.closed:
            return []
        return list(self.waits.get(identity, ()))

    def cancelled_blockers(self, identity: str) -> list[str]:
        """The cancelled items still linked `blocks` to this open one, by reference.

        `waits_for` no longer names them, and this says why the wait ended: the work it
        waited for will not be done. It lasts while the link stands; a closed item has none.
        """

        node = self.nodes.get(identity)
        if node is not None and node.closed:
            return []
        return list(self.cancelled.get(identity, ()))

    def startable(self, identity: str) -> bool | None:
        """Whether a claim can start the item where it stands; None when it was not loaded."""

        node = self.nodes.get(identity)
        return None if node is None else node.startable

    def node(self, identity: str) -> _Node | None:
        """The loaded facts of one item, wherever in the tree they were loaded."""

        return self.nodes.get(identity) or self.over.get(identity)

    def ancestors(self, identity: str) -> list[str]:
        """Every item over this one up to its root, nearest first, as far as the tree holds them."""

        def parent(item: str) -> str | None:
            node = self.node(item)
            return node.parent_id if node else None

        return list(lineage.ancestors(identity, parent))

    def question(self, identity: str) -> bool:
        """Whether an open question to the owner holds this item up."""

        if self.asked is None:
            raise LookupError("this tree was loaded without the questions to the owner")
        return identity in self.asked

    def cancel_waits(self, identity: str) -> bool:
        """Whether a cancel of this item waits for the owner or for the sessions it asked."""

        if self.waiting_cancel is None:
            raise LookupError("this tree was loaded without the cancels that wait")
        return identity in self.waiting_cancel

    def hold(self, identity: str) -> start_word.Hold | None:
        """The hold of a goal or stage that waits for the owner's word to start, or None."""

        if self.holds is None:
            raise LookupError("this tree was loaded without the holds for the owner's word")
        return self.holds.get(identity)

    def repeats(self, identity: str) -> int | None:
        """How many sessions came back to this raised task, or None for any other item."""

        if self.raised is None:
            raise LookupError("this tree was loaded without the repeats")
        return self.raised.get(identity)

    def awaited(self, identity: str) -> work_waits.Awaited | None:
        """The watches this task waits for itself, or None for one that waits for none."""

        if self.waited is None:
            raise LookupError("this tree was loaded without the waits of its tasks")
        return self.waited.get(identity)


def _node(row: sqlite3.Row | tuple[object, ...]) -> _Node:
    container = str(row[2]) == model.CONTAINER_KIND
    return _Node(
        parent_id=None if row[1] is None else str(row[1]),
        container=container,
        category=str(row[4]),
        accepted_open=container and str(row[4]) == model.SERVICE_CATEGORY,
        closed=str(row[4]) in model.TERMINAL_CATEGORIES,
        started_at=None if row[3] is None else str(row[3]),
        lost_child=bool(row[5]),
        startable=None if len(row) < 7 or row[6] is None else bool(row[6]),
    )


def _waits(rows: Iterable[sqlite3.Row]) -> dict[str, dict[str, tuple[str, ...]]]:
    """The blockers of each item, by reference, as `Tree` takes them: `waits` the open
    ones, `cancelled` the cancelled ones."""

    found: dict[str, dict[str, list[str]]] = {"waits": {}, "cancelled": {}}
    for target, key, number, blocking in rows:
        side = found["waits" if blocking else "cancelled"]
        side.setdefault(str(target), []).append(model.human_id(str(key), int(number)))
    return {
        name: {target: tuple(references) for target, references in side.items()}
        for name, side in found.items()
    }


def blockers(conn: sqlite3.Connection, items: Iterable[str]) -> dict[str, tuple[str, ...]]:
    """The open items that block each of these, by reference, as `Tree.waits_for` says it."""

    return _waits(conn.execute(_WAITS_ON_ITEMS, (json.dumps(list(items)),)))["waits"]


def cancelling(
    conn: sqlite3.Connection, *, spaces: Iterable[str] = (), items: Iterable[str] = ()
) -> frozenset[str]:
    """The items of these spaces and these items whose cancel waits, in one read; none in
    a store an earlier build wrote, which kept no write waiting."""

    try:
        rows = conn.execute(
            _CANCELLING, (json.dumps(sorted(set(spaces))), json.dumps(sorted(set(items))))
        ).fetchall()
    except sqlite3.OperationalError as error:
        if str(error) != "no such table: pending_actions":
            raise
        return frozenset()
    return frozenset(str(row[0]) for row in rows)


def of_spaces(
    conn: sqlite3.Connection, space_ids: Iterable[str], *, page: Iterable[str] | None = None
) -> Tree:
    """The spaces' facts, optionally limited to what the records of one page need."""

    named = sorted(set(space_ids))
    spaces = json.dumps(named)
    if page is None:
        rows = conn.execute(_facts(conn, _SPACES), (spaces,))
    else:
        rows = conn.execute(_facts(conn, _PAGE), {"spaces": spaces, "hits": json.dumps(list(page))})
    nodes = {str(row[0]): _node(row) for row in rows}
    if page is None:
        blockers = _waits(conn.execute(_WAITS_IN_SPACES, (spaces,)))
    else:
        blockers = _waits(conn.execute(_WAITS_ON_ITEMS, (json.dumps(list(nodes)),)))
    return Tree(
        nodes=nodes,
        waits=blockers["waits"],
        cancelled=blockers["cancelled"],
        asked=questions.asked(conn, spaces=named),
        waiting_cancel=cancelling(conn, spaces=named),
        holds=start_word.holds(conn, spaces=named),
        raised=repeats.raised(conn, spaces=named)
        if page is None
        else repeats.raised(conn, items=nodes),
        waited=work_waits.awaited(conn, spaces=named)
        if page is None
        else work_waits.awaited(conn, items=nodes),
    )


def subtrees_in_space(conn: sqlite3.Connection, space_id: str, roots: list[str]) -> Tree:
    """Load these subtrees without following links or leaving the space."""

    if not roots:
        return Tree(nodes={}, waits={})
    query = _BELOW_IN_SPACE + _FACTS + " JOIN below b ON b.id = i.work_item_id"
    rows = conn.execute(_facts(conn, query), (space_id, json.dumps(roots), space_id))
    return Tree(nodes={str(row[0]): _node(row) for row in rows}, waits={})


def container_states_in_space(
    conn: sqlite3.Connection, space_id: str, identities: Iterable[str]
) -> dict[str, str | None]:
    """Derive public states from these subtrees without following links or leaving the space."""

    roots = list(identities)
    tree = subtrees_in_space(conn, space_id, roots)
    return {root: tree.container_state(root) for root in roots}


def work_tree(conn: sqlite3.Connection, identities: Iterable[str]) -> Tree:
    """The items whose work counts to the ones named: each with everything under it now, at
    any depth, whatever its state.

    Every read of what a goal or a stage took asks this: the card, Volumes, Analytics and
    its timeline. A task has nothing under it and stands for itself. An item moved out of a
    goal is under it no more, so its past work leaves with it. One statement, however many
    items are named or stand under them.
    """

    named = json.dumps(sorted(set(identities)))
    return Tree(
        nodes={str(row[0]): _node(row) for row in conn.execute(_facts(conn, _BELOW), (named,))},
        waits={},
    )


def below(conn: sqlite3.Connection, identities: Iterable[str]) -> Tree:
    """The items named and everything under them, with what blocks the items named.

    Two statements, however many items: what a read of a few items, such as the
    other ends of a record's links, derives from.
    """

    unique = sorted(set(identities))
    if not unique:
        return Tree(nodes={}, waits={})
    blockers = _waits(conn.execute(_WAITS_ON_ITEMS, (json.dumps(unique),)))
    return replace(
        work_tree(conn, unique), waits=blockers["waits"], cancelled=blockers["cancelled"]
    )


#: An item and every item over it, nearest first: its id, its kind and its state's
#: category. Keep depth out of the recursive key so a cycle ends at the first repeat.
_ABOVE = (
    f"WITH RECURSIVE {lineage.up('above', 'SELECT ?')}"  # noqa: S608 - fixed SQL fragments, values bound separately
    " SELECT a.id, i.kind, s.category, i.parent_id FROM above a JOIN work_items i ON i.work_item_id = a.id"
    " JOIN workflow_states s ON s.state_id = i.state_id"
)


def above(conn: sqlite3.Connection, identity: str) -> list[tuple[str, str, str]]:
    """`identity` and every item over it up to the root, nearest first, in one statement.

    Each is its id, its stored kind and its state's category: what the rules of a
    parent read, the cycle a new parent would close and the chain of accepted
    containers an item inherits its acceptance from.
    """

    rows = {row[0]: row for row in conn.execute(_ABOVE, (identity,))}

    def parent(item: str) -> str | None:
        return rows[item][3] if item in rows else None

    return [
        (item, str(rows[item][1]), str(rows[item][2]))
        for item in (identity, *lineage.ancestors(identity, parent))
        if item in rows
    ]


#: The open items under one, at any depth, by reference in number order: open as the
#: rule reads it, in a state of any category but completed and cancelled.
#: A reference as a step's text names one: a space key and a number, as one word.
_REFERENCE_WORD = re.compile(r"\b[A-Za-z][A-Za-z0-9]*-\d+\b")
_OPEN_UNDER = (
    f"WITH RECURSIVE {lineage.under()}"  # noqa: S608 - fixed SQL fragments, values bound separately
    " SELECT p.key, i.number FROM under u JOIN work_items i ON i.work_item_id = u.id"
    " JOIN workflow_states s ON s.state_id = i.state_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " WHERE s.category NOT IN ('completed', 'cancelled')"
    " ORDER BY i.number"
)


def open_under(conn: sqlite3.Connection, identity: str) -> list[str]:
    """Every open item under `identity`, at any depth, by reference: what keeps it from closing."""

    return [
        model.human_id(str(key), int(number))
        for key, number in conn.execute(_OPEN_UNDER, (identity,))
    ]


def named_by_done_steps(row: sqlite3.Row, references: Iterable[str]) -> list[str]:
    """Which of `references` a ticked step of the goal or stage `row` names, in their order.

    A ticked step does not prove that the item it names is done: it says where to look
    before that item is left open.
    """

    said = " ".join(str(s["text"]) for s in model.checklist(row["checklist"]) if s["done"])
    named = {word.upper() for word in _REFERENCE_WORD.findall(said)}
    return [reference for reference in references if reference.upper() in named]


def accepted_chain(conn: sqlite3.Connection, parent_id: str | None) -> bool:
    """Whether an item under `parent_id` stands in accepted open containers all the way up.

    The owner's decision about a goal covers the work inside it, so work under such
    a chain is accepted as part of it. One container above that is not accepted, or
    no container at all, and the chain is not there.
    """

    if parent_id is None:
        return False
    chain = above(conn, parent_id)
    return bool(chain) and all(
        kind == model.CONTAINER_KIND and category == model.SERVICE_CATEGORY
        for _identity, kind, category in chain
    )


def of_item(conn: sqlite3.Connection, row: sqlite3.Row, category: str) -> Tree:
    """One item and what is under it, or over it: all a record of that item derives from.

    `category` is the item's own state's. A container's record derives from what is
    under it, and the queue gives no container whatever is over it; it asks only
    whether a question to the owner on it is open and whether it, or one over it, waits
    for the owner's word to start, which an open one can. A task has
    nothing under it to read, so its facts come from its row; the queue asks about
    the items over it, what blocks it and them, and its questions to the owner. Its
    own row says whether the store records a start, so that costs no statement, and
    a closed task has no open question to ask for: closing ended them
    (`questions.lapse`).
    """

    identity = str(row["work_item_id"])
    if str(row["kind"]) == model.CONTAINER_KIND:
        loaded = below(conn, [identity])
        if category in model.TERMINAL_CATEGORIES:
            return replace(loaded, asked=frozenset(), holds={}, raised={}, waited={})
        above = _OVER.format(started="NULL")
        found = conn.execute(above, (identity,)) if row["parent_id"] else ()
        over = {str(one[0]): _node(one) for one in found}
        return replace(
            loaded,
            over=over,
            asked=questions.asked(conn, items=[identity]),
            holds=start_word.holds(conn, items=[identity, *over]),
            raised={},
            waited={},
        )
    columns = row.keys()  # `in row` would search a Row's values, not its names
    recorded = "started_at" in columns
    started = row["started_at"] if recorded else None
    node = _node((identity, row["parent_id"], row["kind"], started, category, 0))
    query = _OVER.format(started="i.started_at" if recorded else "NULL")
    over = {str(found[0]): _node(found) for found in conn.execute(query, (identity,))}
    blockers = _waits(conn.execute(_WAITS_ON_ITEMS, (json.dumps([identity, *over]),)))
    return Tree(
        nodes={identity: node},
        waits=blockers["waits"],
        cancelled=blockers["cancelled"],
        over=over,
        asked=frozenset() if node.closed else questions.asked(conn, items=[identity]),
        waiting_cancel=frozenset() if node.closed or not over else cancelling(conn, items=over),
        holds={} if node.closed or not over else start_word.holds(conn, items=over),
        raised=repeats.raised(conn, items=[identity])
        if category in model.WORKABLE_CATEGORIES and not row["claim_ref"]
        else {},
        waited={} if node.closed else work_waits.awaited(conn, items=[identity]),
    )
