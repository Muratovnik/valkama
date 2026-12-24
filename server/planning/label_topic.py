"""What an agent looking for work is told of the labels it could narrow by.

An agent does not see the labels of a space, so it gathers a topic by words: a search
that also reads descriptions and comments, finds what only mentions the topic and cuts
the rest to a page. Two answers name labels at the moment they can change the choice.

A search names one label (`of_search`) when the query says its name and the page itself
agrees: at least half of its rows, and `ROWS` of them, carry it, and `LEFT` open items
more carry it that the page does not show. The name alone is not enough: `review` or
`windows` in a query is mostly just a word, and the page tells the two apart.

A space names its most used labels (`of_space`) for whoever is about to put one.
"""

from __future__ import annotations

import re
import sqlite3
from collections import Counter
from collections.abc import Mapping, Sequence

from . import model, participation

#: How many rows of a page must carry the label, beside half of them.
ROWS = 3
#: How many open items with the label the page must leave out.
LEFT = 3
#: How many labels a space names, and on how many open items the least of them stands.
MOST = 30
USED = 3

_WORDS = re.compile(r"\w+")
_OPEN = (
    " FROM workflow_states s CROSS JOIN work_items i ON i.state_id = s.state_id"
    " CROSS JOIN json_each(i.labels) label"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " WHERE s.is_terminal = 0"
)
_CARRY = "SELECT p.key, i.number" + _OPEN + " AND label.value = ?"
_COUNTS = (
    "SELECT label.value, COUNT(*) AS items"
    + _OPEN
    + " AND i.planning_space_id = ? GROUP BY label.value HAVING items >= ?"
    " ORDER BY items DESC, label.value LIMIT ?"
)


def _said(label: str, query: str) -> bool:
    """Whether the query holds the label's words side by side: `heavy gate` says `heavy-gate`."""

    name = _WORDS.findall(label.casefold())
    words = _WORDS.findall(query.casefold())
    return bool(name) and any(
        words[at : at + len(name)] == name for at in range(len(words) - len(name) + 1)
    )


def of_search(
    conn: sqlite3.Connection,
    queries: Sequence[str],
    items: Sequence[Mapping],
    space_key: str | None,
) -> dict | None:
    """The one label worth narrowing by, `{label, open_items}`, or None.

    `items` are the page's, each with its `labels`, and `found_by` when several queries
    were asked: a query is held against the rows it found. `space_key` is the space
    searched, or None for all of them.
    """

    shares: dict[str, float] = {}
    for query in queries:
        rows = [item for item in items if query in item.get("found_by", (query,))]
        for label, carried in Counter(name for row in rows for name in set(row["labels"])).items():
            if carried >= ROWS and carried * 2 >= len(rows) and _said(label, query):
                shares[label] = max(shares.get(label, 0.0), carried / len(rows))
    shown = {str(item["reference"]) for item in items}
    for label in sorted(shares, key=lambda name: (-shares[name], name)):
        carrying = {
            model.human_id(str(key), int(number))
            for key, number in conn.execute(_CARRY, (label,))
            if space_key is None or key == space_key
        }
        if len(carrying - shown) >= LEFT:
            return {"label": label, "open_items": len(carrying)}
    return None


def of_space(conn: sqlite3.Connection, space_id: str) -> list[dict]:
    """The labels most of the space's open items carry, the most used first, each with
    what the owner says it means where they said it."""

    settings = participation.load(conn)
    found = []
    for name, items in conn.execute(_COUNTS, (space_id, USED, MOST)):
        entry: dict[str, object] = {"label": str(name), "open_items": int(items)}
        if meaning := settings.label(space_id, str(name)).description:
            entry["description"] = meaning
        found.append(entry)
    return found
