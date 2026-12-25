"""Work that waits for itself: the one rule that finds a circle of waits.

An item waits for another in three ways, and each alone is an ordinary state: it is put off
until that item closes (`deferral`), that item blocks it (`blocks`), or it stands under a
goal or stage that waits. A circle of them never ends by itself, and nobody is told: the
queue gives none of its items, and none of them closes. So every write that can close one
asks `refuse` before it is kept, and the sweep looks for one that arose otherwise (`first`).

What waits for what, over open items only, since a closed one holds nobody:

- a task **starts** once what it is put off until and what blocks it closed, and once the
  goal or stage over it starts, which holds back the work under it while it waits itself;
- a task **closes** once it started;
- a goal or stage **starts**, that is, lets the work under it go, once what it is put off
  until and what blocks it closed and the one over it starts;
- a goal or stage **closes** once those closed and nothing under it is open.

A task under way (`UNDER_WAY`) stays with whoever has it while a goal over it waits, so
that goal does not hold it: a goal may be put off until a task somebody works on. When that
task is handed back, the circle is there, and the sweep finds it. A put-off whose condition
came waits for the owner's answer, not for its item.

A write is asked about by what it is about to change (`Change`), read over the store as it
stands. A read takes the items one step of the chain away at a time, a few statements for
each, and only what the item waits for: never the whole store.

It reads and writes nothing else, and sits below the read model and the service.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass, field

from . import model

#: The tag of a refusal of a write that would close a circle.
TAG = "wait_circle"
#: The two moments of an item that others wait for.
_START, _CLOSE = "start", "close"
_Node = tuple[str, str]
#: Why one waits for the other.
PUT_OFF, BLOCKED, STANDS_UNDER, HOLDS = "put_off", "blocked", "stands_under", "holds"
#: A task in one of these is held, or waits on the owner's review: a goal that waits over it
#: does not keep it from closing.
UNDER_WAY = frozenset({"active", "blocked", "review"})
#: The most steps of a circle a refusal names.
MOST_SAID = 8

#: The open ones of the items named, as one JSON array: the parent, the kind, the state's
#: category and the item each is put off until while that has not come.
_ITEMS = (
    "SELECT i.work_item_id, i.parent_id, i.kind, s.category, d.until_item_id"
    " FROM json_each(?) j CROSS JOIN work_items i ON i.work_item_id = j.value"
    " JOIN workflow_states s ON s.state_id = i.state_id AND s.is_terminal = 0"
    " LEFT JOIN work_item_deferrals d ON d.work_item_id = i.work_item_id"
    " AND d.reached_at IS NULL"
)
_BLOCKERS = (
    "SELECT l.to_id, l.from_id FROM json_each(?) j"
    " CROSS JOIN work_item_links l ON l.to_id = j.value AND l.kind = 'blocks' ORDER BY l.id"
)
_UNDER = (
    "SELECT w.parent_id, w.work_item_id FROM json_each(?) j"
    " CROSS JOIN work_items w ON w.parent_id = j.value"
    " JOIN workflow_states s ON s.state_id = w.state_id AND s.is_terminal = 0"
)
#: Every open item that is put off until an open item or blocked by one. A circle holds one:
#: standing under a goal alone closes none.
_WAITING = (
    "SELECT d.work_item_id FROM work_item_deferrals d"
    " JOIN work_items w ON w.work_item_id = d.until_item_id"
    " JOIN workflow_states s ON s.state_id = w.state_id AND s.is_terminal = 0"
    " WHERE d.reached_at IS NULL"
    " UNION SELECT l.to_id FROM work_item_links l"
    " JOIN work_items b ON b.work_item_id = l.from_id"
    " JOIN workflow_states bs ON bs.state_id = b.state_id AND bs.is_terminal = 0"
    " JOIN work_items w ON w.work_item_id = l.to_id"
    " JOIN workflow_states s ON s.state_id = w.state_id AND s.is_terminal = 0"
    " WHERE l.kind = 'blocks'"
)
_REFERENCES = (
    "SELECT i.work_item_id, p.key, i.number FROM work_items i JOIN planning_spaces p"
    " ON p.planning_space_id = i.planning_space_id"
    " WHERE i.work_item_id IN (SELECT value FROM json_each(?))"
)


@dataclass(frozen=True)
class Change:
    """What a write is about to change about the item: the goal or stage it stands under, the
    item it is put off until, or one more item that blocks it; one of them, or none to ask
    about the item as the write left it."""

    item: str
    parent: str | None = None
    until: str | None = None
    blocker: str | None = None


@dataclass(frozen=True)
class Step:
    """One wait of a circle: `item` waits for `other`, and why."""

    item: str
    other: str
    why: str


Circle = tuple[Step, ...]


@dataclass
class _Item:
    parent: str | None
    container: bool
    under_way: bool
    until: str | None
    blockers: list[str] = field(default_factory=list)


class _Waits:
    """What waits for what, read as it is asked for and kept."""

    def __init__(self, conn: sqlite3.Connection, change: Change | None) -> None:
        self._conn = conn
        self._change = change
        self._items: dict[str, _Item | None] = {}
        self._under: dict[str, list[str]] = {}

    def load(self, nodes: Iterable[_Node]) -> None:
        """Read what `after` needs of these nodes, in at most three statements."""

        asked = list(nodes)
        new = json.dumps(sorted({item for item, _moment in asked} - self._items.keys()))
        if new != "[]":
            self._items.update(dict.fromkeys(json.loads(new)))
            for item, parent, kind, category, until in self._conn.execute(_ITEMS, (new,)):
                self._items[str(item)] = _Item(
                    parent, kind == model.CONTAINER_KIND, category in UNDER_WAY, until
                )
            for item, blocker in self._conn.execute(_BLOCKERS, (new,)):
                found = self._items[str(item)]
                if found is not None:
                    found.blockers.append(str(blocker))
            self._changed()
        closing = {
            item
            for item, moment in asked
            if moment == _CLOSE
            and item not in self._under
            and (found := self._items[item]) is not None
            and found.container
        }
        if closing:
            self._under.update({item: [] for item in closing})
            for parent, item in self._conn.execute(_UNDER, (json.dumps(sorted(closing)),)):
                self._under[str(parent)].append(str(item))
            if self._change is not None and self._change.parent is not None:
                self._moved(self._change.item, self._change.parent, closing)

    def _changed(self) -> None:
        change = self._change
        found = None if change is None else self._items.get(change.item)
        if change is None or found is None:
            return
        if change.parent is not None:
            found.parent = change.parent
        if change.until is not None:
            # Put off, it is under way no more.
            found.until, found.under_way = change.until, False
        if change.blocker is not None and change.blocker not in found.blockers:
            found.blockers.append(change.blocker)

    def _moved(self, item: str, parent: str, loaded: set[str]) -> None:
        for one in loaded:
            if one != parent and item in self._under[one]:
                self._under[one].remove(item)
        if parent in loaded and item not in self._under[parent]:
            self._under[parent].append(item)

    def after(self, node: _Node) -> list[tuple[_Node, str]]:
        """What this moment of the item waits for, and why; `load` was asked for it."""

        identity, moment = node
        item = self._items[identity]
        if item is None:
            return []
        if moment == _CLOSE and not item.container:
            # A task closes once it started: the same waits, so no step of its own.
            return self.after((identity, _START))
        found: list[tuple[_Node, str]] = []
        if item.until is not None:
            found.append(((item.until, _CLOSE), PUT_OFF))
        found += [((blocker, _CLOSE), BLOCKED) for blocker in item.blockers]
        if moment == _CLOSE:
            found += [((under, _CLOSE), HOLDS) for under in self._under[identity]]
        elif item.parent is not None and not item.under_way:
            found.append(((item.parent, _START), STANDS_UNDER))
        return found

    def task(self, identity: str) -> bool:
        """Whether the item, read already, is a task: its two moments are one wait."""

        found = self._items[identity]
        return found is not None and not found.container


def _through(waits: _Waits, start: _Node) -> Circle | None:
    """The shortest circle that passes `start`."""

    came: dict[_Node, tuple[_Node, str]] = {}
    level = [start]
    while level:
        waits.load(level)
        ahead: list[_Node] = []
        for node in level:
            for other, why in waits.after(node):
                if other == start or (other[0] == start[0] and waits.task(start[0])):
                    steps = [Step(node[0], other[0], why)]
                    while node != start:
                        before, reason = came[node]
                        steps.append(Step(before[0], node[0], reason))
                        node = before
                    return tuple(reversed(steps))
                if other not in came:
                    came[other] = (node, why)
                    ahead.append(other)
        level = ahead
    return None


def of(conn: sqlite3.Connection, change: Change) -> Circle | None:
    """The circle the item would stand in after the change, or stands in now with none."""

    waits = _Waits(conn, change)
    return _through(waits, (change.item, _START)) or _through(waits, (change.item, _CLOSE))


def refuse(conn: sqlite3.Connection, change: Change) -> None:
    """Refuse a write that would leave its item waiting for itself, naming the circle."""

    found = of(conn, change)
    if found is not None:
        raise model.PlanningError(
            f"[{TAG}] this wait would never end: {said(conn, found)}. Put the work off until a"
            " day, or take one of these waits away first"
        )


def first(conn: sqlite3.Connection) -> Circle | None:
    """A circle that stands in the store, or None: what the sweep asks. Everything an open
    item waits for is read once, and each wait is looked at once."""

    waits = _Waits(conn, None)
    starts: list[_Node] = [(str(item), _START) for (item,) in conn.execute(_WAITING)]
    level, seen = starts, set(starts)
    while level:
        waits.load(level)
        ahead = dict.fromkeys(other for node in level for other, _why in waits.after(node))
        level = [node for node in ahead if node not in seen]
        seen.update(level)
    done: set[_Node] = set()
    for start in starts:
        # The path being walked, in order, and what each item on it has still to look at.
        path = {start: iter(waits.after(start))} if start not in done else {}
        while path:
            node = next(reversed(path))
            other = next((found for found, _why in path[node]), None)
            if other is None:
                path.popitem()
                done.add(node)
            elif other in path:
                return _through(waits, other)
            elif other not in done:
                path[other] = iter(waits.after(other))
    return None


def references(conn: sqlite3.Connection, circle: Circle) -> list[str]:
    """The items of the circle by reference, in its order."""

    named = _references(conn, circle)
    return [named[step.item] for step in circle]


def _references(conn: sqlite3.Connection, circle: Circle) -> dict[str, str]:
    asked = json.dumps(sorted({step.item for step in circle}))
    return {
        str(item): model.human_id(str(key), int(number))
        for item, key, number in conn.execute(_REFERENCES, (asked,))
    }


#: One wait of a circle, as a person reads it.
_SAID = {
    PUT_OFF: "{item} is put off until {other} closes",
    BLOCKED: "{item} is blocked by {other}",
    STANDS_UNDER: "{item} stands under {other}, which holds it back while it waits",
    HOLDS: "{item} closes only once nothing under it is open, and {other} is",
}


def said(conn: sqlite3.Connection, circle: Circle) -> str:
    """The circle in words, wait by wait, by the numbers of its items."""

    named = _references(conn, circle)
    waits = [
        _SAID[step.why].format(item=named[step.item], other=named[step.other])
        for step in circle[:MOST_SAID]
    ]
    more = len(circle) - MOST_SAID
    return "; ".join(waits) + (f"; and {more} more" if more > 0 else "")


__all__ = [
    "BLOCKED",
    "MOST_SAID",
    "PUT_OFF",
    "TAG",
    "Change",
    "Circle",
    "Step",
    "first",
    "of",
    "references",
    "refuse",
    "said",
]
