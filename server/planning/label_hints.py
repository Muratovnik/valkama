"""What a write says of the labels it put on an item: which of them the space already spells
another way, and which it never had.

An agent does not see the labels of a space, so it makes names up again: `testing` beside
`tests`. A filter by label finds one exact name, so each such pair splits the work it was
to gather. The write stands whatever this finds: a hint, not a guard.

Two labels are alike when they are one word in two forms (`hook`, `hooks`; `plan`,
`planning`), differ by one letter, or one is the other cut short (`perf`, `performance`).
Labels whose numbers differ are never alike, since a number tells a phase or a version
from its neighbour, and a release's label is said nothing of. Synonyms are not found: the
labels of items reading like this one named the synonym too rarely to be worth the others.
"""

from __future__ import annotations

import functools
import json
import re
import sqlite3
from collections.abc import Mapping
from dataclasses import dataclass

from . import calls, model, read_model

#: The most similar labels named for one label, the most used first.
MOST_SIMILAR = 3
#: A label in use is named as well when a similar one is on this many times more items,
#: and on enough of them to be the space's own word: otherwise the second write of a
#: name that should not have been taken is already silent.
RARE_TIMES = 5
RARE_AGAINST = 10

_WORDS = re.compile(r"[^\W_]+")
_NUMBERS = re.compile(r"\d+")
#: A label that ties an item to a release: `product-3.0.1`.
_RELEASE = re.compile(r"\d+\.\d+")
#: A cut word keeps this much, and loses this much: `code` does not cut `codex`.
_CUT_KEEPS = 4
_CUT_LOSES = 3
#: Two shorter words one letter apart are as often two words.
_TYPO_LENGTH = 6


def _stem(label: str) -> str:
    """The word a label is a form of, its separators dropped: enough to tell forms apart."""

    word = "".join(_WORDS.findall(label))
    for ending in ("ings", "ing"):
        if word.endswith(ending) and len(word) - len(ending) >= 3:
            word = word.removesuffix(ending)
            break
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        word = word[:-1]
    if len(word) > 4 and word.endswith("ed"):
        word = word[:-1]
    if len(word) > 4 and word.endswith("e"):
        word = word[:-1]
    if len(word) > 4 and word[-1] == word[-2]:
        word = word[:-1]
    return word


@dataclass(frozen=True)
class _Form:
    """What a label is compared by, worked out once: a write holds each of its labels
    against every label of the space, with other sessions waiting for the lock."""

    text: str
    stem: str
    numbers: tuple[str, ...]
    #: It holds a word of one letter, as `delivery-a` does: one of a series, not a slip.
    lettered: bool
    release: bool


@functools.lru_cache(maxsize=4096)
def _form(label: str) -> _Form:
    text = label.casefold()
    return _Form(
        text,
        _stem(text),
        tuple(_NUMBERS.findall(text)),
        any(len(word) == 1 for word in _WORDS.findall(text)),
        _RELEASE.search(text) is not None,
    )


def _one_letter_apart(one: str, other: str) -> bool:
    shorter = min(len(one), len(other))
    if abs(len(one) - len(other)) > 1 or shorter < _TYPO_LENGTH:
        return False
    same = next((at for at in range(shorter) if one[at] != other[at]), shorter)
    left, right = one[same:], other[same:]
    swapped = left[:2] == right[:2][::-1] and left[2:] == right[2:]
    return left[1:] == right[1:] or left == right[1:] or left[1:] == right or swapped


def _cut_short(one: str, other: str) -> bool:
    short, whole = (one, other) if len(one) < len(other) else (other, one)
    return (
        whole.startswith(short)
        and len(short) >= _CUT_KEEPS
        and len(whole) - len(short) >= _CUT_LOSES
        and whole.isalpha()
    )


def alike(one: str, other: str) -> bool:
    """Whether two different labels read as two spellings of one."""

    left, right = _form(one), _form(other)
    if left.release or right.release or left.numbers != right.numbers:
        return False
    if left.stem == right.stem or _cut_short(left.text, right.text):
        return True
    return not (left.lettered or right.lettered) and _one_letter_apart(left.text, right.text)


def in_use(conn: sqlite3.Connection) -> dict[str, dict[str, int]]:
    """Every label of each space, by the space's id, with how many items carry it.

    For a write about to put labels, read before it takes the write lock: it reads every
    item, and other sessions wait for that lock.
    """

    found: dict[str, dict[str, int]] = {}
    for space, label, count in conn.execute(
        "SELECT i.planning_space_id, label.value, COUNT(*)"
        " FROM work_items AS i, json_each(i.labels) AS label"
        " GROUP BY i.planning_space_id, label.value"
    ).fetchall():
        found.setdefault(str(space), {})[str(label)] = int(count)
    return found


def _changed(conn: sqlite3.Connection, item: sqlite3.Row) -> tuple[set[str], set[str]]:
    """The labels the item had before the call in progress, and the ones the call put.

    Its own `labels_changed` event holds both sets; a creation writes none.
    """

    own = calls.written(conn)
    row = conn.execute(
        "SELECT detail FROM work_item_events"
        " WHERE work_item_id = ? AND action = 'labels_changed' AND call_id = ?"
        " ORDER BY id LIMIT 1",
        (item["work_item_id"], own[0] if own is not None else None),
    ).fetchone()
    if row is None:
        return set(), set()
    change = json.loads(row[0])
    return set(change["from"]), set(change["to"]) - set(change["from"])


def _of(label: str, used: Mapping[str, int], beside: list[str]) -> dict | None:
    """What is worth saying of one label the call put, or None."""

    if _form(label).release:
        return None
    items = used.get(label, 0)
    enough = max(RARE_AGAINST, RARE_TIMES * items) if items else 0
    similar = {
        other: used.get(other, 0)
        for other in {*used, *beside}
        if other != label and (other in beside or used[other] >= enough) and alike(label, other)
    }
    if items and not similar:
        return None
    hint: dict[str, object] = {"label": label, "items": items}
    if not items:
        hint["new"] = True
    if similar:
        ordered = sorted(similar.items(), key=lambda entry: (-entry[1], entry[0]))
        hint["similar"] = [
            {"label": other, "items": count} for other, count in ordered[:MOST_SIMILAR]
        ]
    return hint


def after_write(
    conn: sqlite3.Connection,
    reference: str,
    named: object,
    before: Mapping[str, Mapping[str, int]],
    *,
    created: bool,
) -> list[dict]:
    """What to say of each label the call named and put on the item, in the call's order.

    `before` is `in_use` as it stood before the write. `items` counts the space's other
    items with that label, and `new` says there are none.
    """

    item = read_model.item_row(conn, reference)
    placed = model.labels(named)
    used = dict(before.get(str(item["planning_space_id"]), {}))
    if not created:
        had, put = _changed(conn, item)
        placed = [label for label in placed if label in put]
        for label in had:
            used[label] = used.get(label, 1) - 1
    others = {label: count for label, count in used.items() if count > 0}
    return [hint for label in placed if (hint := _of(label, others, placed)) is not None]
