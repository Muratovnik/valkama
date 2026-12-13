"""The words a work item is found by: an SQLite FTS5 index of what it says.

One row per item holds three columns: its title, its description, and `notes` --
its labels, source, the ids of its projects and its summary, and the text of its
comments, their decisions and its questions with their current answers.
`search_work_items` matches every word of a query anywhere in that row and ranks
first the hits whose title holds the most of the words, then by bm25 with the title
weighing three times the rest. The pick by any word (`any_rows`) reads the title and
description alone: `similar` names with it the open items of a space reading like a
new item's title, and a search adds it when every word found little.

A word is cut to its first five letters and matched as a prefix, a crude stand-in
for Russian morphology that serves English too: `searching` and `search` meet at
`searc`, and a Russian noun meets its other cases the same way. The letter yo
(U+0451) is read as ie (U+0435), because a person types the one for the other and
the tokenizer folds neither into the other.

The index is derived: everything in it is read from rows the store keeps anyway,
so a lost index is rebuilt, never restored. It keeps no copy of that text (FTS5's
`content=''` with `contentless_delete=1`, SQLite 3.43 or later), which leaves it
about a quarter of the size a copy would add to the store.

What keeps it current is two things that never fail a write. Triggers on the item,
its comments, its questions and its projects mark the item stale in
`work_item_search_rows`, a plain table, so every writer marks it -- an older build, a hook, a cascade, a merge
-- whichever SQLite it runs on. `bring_current` then reads every stale item into the
index; every verb that writes an item's text calls it before it returns, and so does
the store's bring-up. A SQLite without FTS5, or one older than 3.43, cannot reach
the index, so there `bring_current` leaves the marks for one that can, and a search
falls back to the substring match that came before the index: the index lags until a
process with FTS5 next writes an item's text or opens the store. Such a SQLite
cannot dump the store either -- `Connection.iterdump` reads the index -- so it
cannot take a verified recovery point, and an upgrade that needs one is refused
there.

The stale mark's table also owns the index's row ids. An item's own id is text,
and the implicit rowid of its table may change in a VACUUM, so the index's rowid
is the `id` of the item's row here, an INTEGER PRIMARY KEY that VACUUM keeps.
"""

from __future__ import annotations

import json
import re
import sqlite3
from collections.abc import Iterable, Iterator, Sequence

from ..sqlite_snapshot import read_snapshot
from . import model

#: The index itself, and the plain table that marks what it lags behind on.
INDEX = "work_item_search"
ROWS = "work_item_search_rows"

#: The plain half, created on every SQLite, with the triggers that feed it. An
#: item is marked when it is created, when any text it is found by changes, when a
#: comment or a question on it is written, moved or removed, and when it goes. A
#: mark on an item that is gone tells `bring_current` to drop its row.
SCHEMA = """
CREATE TABLE IF NOT EXISTS work_item_search_rows(
    id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL UNIQUE,
    stale INTEGER NOT NULL DEFAULT 1 CHECK(stale IN (0,1))
);
CREATE INDEX IF NOT EXISTS work_item_search_rows_stale
    ON work_item_search_rows(id) WHERE stale = 1;
CREATE TRIGGER IF NOT EXISTS work_items_search_insert
AFTER INSERT ON work_items BEGIN
    INSERT INTO work_item_search_rows(work_item_id) VALUES (NEW.work_item_id);
END;
CREATE TRIGGER IF NOT EXISTS work_items_search_update
AFTER UPDATE OF title, description, labels, source, summary ON work_items BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = NEW.work_item_id;
END;
CREATE TRIGGER IF NOT EXISTS work_items_search_delete
AFTER DELETE ON work_items BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = OLD.work_item_id;
END;
CREATE TRIGGER IF NOT EXISTS work_item_comments_search_insert
AFTER INSERT ON work_item_comments BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = NEW.work_item_id;
END;
CREATE TRIGGER IF NOT EXISTS work_item_comments_search_update
AFTER UPDATE OF work_item_id, body, report, resolution ON work_item_comments BEGIN
    UPDATE work_item_search_rows SET stale = 1
    WHERE work_item_id IN (OLD.work_item_id, NEW.work_item_id);
END;
CREATE TRIGGER IF NOT EXISTS work_item_comments_search_delete
AFTER DELETE ON work_item_comments BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = OLD.work_item_id;
END;
CREATE TRIGGER IF NOT EXISTS work_item_requests_search_insert
AFTER INSERT ON work_item_requests BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = NEW.work_item_id;
END;
CREATE TRIGGER IF NOT EXISTS work_item_requests_search_update
AFTER UPDATE OF work_item_id, prompt, fields_json, answers_json ON work_item_requests BEGIN
    UPDATE work_item_search_rows SET stale = 1
    WHERE work_item_id IN (OLD.work_item_id, NEW.work_item_id);
END;
CREATE TRIGGER IF NOT EXISTS work_item_requests_search_delete
AFTER DELETE ON work_item_requests BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = OLD.work_item_id;
END;
"""

#: A project an item gains or loses (`planning.item_projects`) is a word of its notes,
#: so a row of `work_item_projects` inserted or deleted marks its item. A changed
#: source changes no word. The work-model migration creates these two as well, in the
#: step that creates the table they stand on.
PROJECT_TRIGGERS = {
    "work_item_projects_search_insert": ("INSERT", "NEW"),
    "work_item_projects_search_delete": ("DELETE", "OLD"),
}
PROJECT_TRIGGER_STATEMENTS = tuple(
    f"""CREATE TRIGGER IF NOT EXISTS {name}
AFTER {event} ON work_item_projects BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = {row}.work_item_id;
END"""  # noqa: S608 - trigger DDL from this module's own constants, no value
    for name, (event, row) in PROJECT_TRIGGERS.items()
)
SCHEMA += "".join(f"{statement};\n" for statement in PROJECT_TRIGGER_STATEMENTS)

#: The FTS5 half, which only a SQLite built with FTS5 can create or read.
_INDEX_DDL = (
    "CREATE VIRTUAL TABLE work_item_search USING fts5("
    "title, description, notes, content='', contentless_delete=1, tokenize='unicode61')"
)

#: An item's text as the index holds it. Its reference is a word of its notes, so a
#: query for a space's key still finds the space's items, and so is the id of each
#: project it names: a project's name is the registry's, which the index never reads,
#: and a goal or stage, which names none, is not found by its tasks' projects. A
#: summary and a report are read as the text of their fields, not their names; a
#: question as its prompt, the labels, descriptions and reasons of its fields, and its
#: current answer's text. The letter yo becomes ie in every column.
_REFILL = """
INSERT INTO work_item_search(rowid, title, description, notes)
SELECT d.id,
    replace(replace(i.title, char(1105), char(1077)), char(1025), char(1045)),
    replace(replace(i.description, char(1105), char(1077)), char(1025), char(1045)),
    replace(replace(
        p.key || '-' || i.number || ' ' || i.labels || ' ' || i.source
        || ' ' || coalesce((
            SELECT group_concat(j.project_id, ' ') FROM work_item_projects j
            WHERE j.work_item_id = i.work_item_id
        ), '') || ' '
        || CASE WHEN json_valid(i.summary) THEN coalesce((
            SELECT group_concat(s.atom, ' ') FROM json_tree(i.summary) s WHERE s.type = 'text'
        ), '') ELSE i.summary END
        || ' ' || coalesce((
            SELECT group_concat(
                c.body || ' '
                || CASE WHEN json_valid(c.report) THEN coalesce((
                    SELECT group_concat(r.atom, ' ') FROM json_tree(c.report) r
                    WHERE r.type = 'text'
                ), '') ELSE c.report END
                || ' ' || c.resolution, ' ')
            FROM work_item_comments c WHERE c.work_item_id = i.work_item_id
        ), '')
        || ' ' || coalesce((
            SELECT group_concat(
                q.prompt || ' ' || coalesce((
                    SELECT group_concat(f.atom, ' ')
                    FROM json_tree(CASE WHEN json_valid(q.fields_json) THEN q.fields_json END) f
                    WHERE f.key IN ('label', 'description', 'why')
                ), '') || ' ' || coalesce((
                    SELECT group_concat(a.atom, ' ')
                    FROM json_tree(CASE WHEN json_valid(q.answers_json) THEN q.answers_json END) a
                    WHERE a.type = 'text'
                ), ''), ' ')
            FROM work_item_requests q WHERE q.work_item_id = i.work_item_id
        ), ''),
        char(1105), char(1077)), char(1025), char(1045))
FROM work_item_search_rows d JOIN work_items i ON i.work_item_id = d.work_item_id
JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id
WHERE d.stale = 1
"""

#: The items a match finds, narrowed by space, label and state. `{order}` is the
#: ranking of the one query using it; the newest change breaks a tie, as it ordered
#: every substring hit.
_MATCHING = """
SELECT i.*, p.key AS space_key FROM work_item_search
JOIN work_item_search_rows d ON d.id = work_item_search.rowid
JOIN work_items i ON i.work_item_id = d.work_item_id
JOIN workflow_states s ON s.state_id = i.state_id
JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id
WHERE work_item_search MATCH ? AND (? IS NULL OR i.planning_space_id = ?)
  AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(i.labels) WHERE value = ?))
  AND (? IS NULL OR s.is_terminal = ?)
  AND i.work_item_id NOT IN (SELECT value FROM json_each(?))
  AND (? IS NULL OR i.work_item_id IN (SELECT value FROM json_each(?)))
ORDER BY {order}, i.updated_at DESC, i.work_item_id
LIMIT ? OFFSET ?
"""

#: How many of the query's stems an item's title holds, one subquery a stem: an item
#: whose title holds more of them ranks above one that holds fewer, whatever its body
#: says. bm25 alone let many hits in a description and comments outrank a title
#: holding every word.
_TITLE_HOLDS = "(d.id IN (SELECT rowid FROM work_item_search WHERE work_item_search MATCH ?))"

#: A search over every column, the title weighing three times the rest.
_EVERY_COLUMN = "bm25(work_item_search, 3.0, 1.0, 1.0)"

#: The pick by any word: title and description only, since what was said under an
#: item is not what it is about, the title weighing three times the description.
_ANY_COLUMNS = "bm25(work_item_search, 3.0, 1.0, 0.0)"


def _unreachable(error: sqlite3.OperationalError) -> bool:
    """Whether an error says the index cannot be reached here, rather than that it failed.

    A SQLite without FTS5 says `no such module`, one older than 3.43 refuses the
    index's options, and a store this build has not brought up says `no such table`:
    each is the plain SQLITE_ERROR. A busy, locked, full or failing store is another
    code, and is raised.
    """

    return getattr(error, "sqlite_errorname", "") == "SQLITE_ERROR"


def migration_needed(conn: sqlite3.Connection) -> bool:
    """Whether a populated store is about to gain the index's tables and triggers."""

    names = {
        str(row[0])
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
            " AND name IN ('work_items', 'work_item_search_rows')"
        )
    }
    return names == {"work_items"}


def migrate(conn: sqlite3.Connection) -> None:
    """Give the store the index and bring it current. Idempotent; the caller commits.

    Run inside the bring-up's transaction, after every step that adds a column or a
    table the triggers name: `work_item_projects` is one. A store opened by a SQLite without FTS5 still gets the marks and
    the triggers, with every item marked, and the first open by one with FTS5
    creates the index and reads them all.
    """

    statement = ""
    for character in SCHEMA:
        statement += character
        if character == ";" and sqlite3.complete_statement(statement):
            conn.execute(statement.strip())
            statement = ""
    # Every item the triggers have not seen: all of them in a store gaining the
    # index, none afterwards, since from then on the triggers see every write.
    conn.execute(
        "INSERT INTO work_item_search_rows(work_item_id) SELECT work_item_id FROM work_items"
        " WHERE work_item_id NOT IN (SELECT work_item_id FROM work_item_search_rows)"
    )
    absent = (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_item_search'"
        ).fetchone()
        is None
    )
    if absent:
        try:
            conn.execute(_INDEX_DDL)
        except sqlite3.OperationalError as error:
            if not _unreachable(error):
                raise
            return
        # A new index holds nothing, whatever the marks say.
        conn.execute("UPDATE work_item_search_rows SET stale = 1 WHERE stale = 0")
    bring_current(conn)


def bring_current(conn: sqlite3.Connection) -> None:
    """Read every item marked stale into the index, and drop the rows of items gone.

    Writes nothing when nothing is marked, and nothing at all where the index cannot
    be reached: the marks wait there for a SQLite that has FTS5.
    """

    try:
        marked = conn.execute(
            "SELECT 1 FROM work_item_search_rows WHERE stale = 1 LIMIT 1"
        ).fetchone()
        if marked is None:
            return
        conn.execute(
            "DELETE FROM work_item_search"
            " WHERE rowid IN (SELECT id FROM work_item_search_rows WHERE stale = 1)"
        )
    except sqlite3.OperationalError as error:
        if not _unreachable(error):
            raise
        return
    conn.execute(_REFILL)
    conn.execute(
        "DELETE FROM work_item_search_rows WHERE stale = 1"
        " AND work_item_id NOT IN (SELECT work_item_id FROM work_items)"
    )
    conn.execute("UPDATE work_item_search_rows SET stale = 0 WHERE stale = 1")


# -- reading -------------------------------------------------------------------

_WORD = re.compile(r"[^\W_]+")
#: Words too common to tell items apart, dropped from a query that has others.
_STOP = frozenset(
    {
        # Russian words, not lookalikes of Latin letters.
        *"и в на по для с из не к от что как при это или до без за".split(),  # noqa: RUF001, SIM905
        *"the a an of to in for and is on with".split(),  # noqa: SIM905
    }
)
#: How many of a query's words are matched; a pasted paragraph is not a query.
MAX_WORDS = 24
#: How long a stem is: the first five letters of a word.
STEM = 5
#: How many words of a title make a query of their own; a shorter title takes the
#: first words of the description after its own.
_TITLE_WORDS = 5
#: How many similar items a new item's answer names.
SIMILAR_LIMIT = 3
#: How long a hit's excerpt is: the stretch of a comment, report or question around
#: the first word that matched. The first 240 characters of a closing report were
#: often its opening field and never the words asked for.
EXCERPT = 120
#: The shortest word the pick by any word asks for: a two-letter word is noise in a
#: query any of whose words counts.
ANY_SHORTEST = 3


def _fold(text: str) -> str:
    return text.lower().replace("ё", "е")  # noqa: RUF001 - the Cyrillic letters


def stems(text: str, *, shortest: int = 1) -> list[str]:
    """The stems a query matches: each word's first five letters, in order, once.

    Common words, and words shorter than `shortest`, go when the query has others, so
    `fix the search` asks for `fix` and `searc`, while `the` alone still asks for `the`.
    """

    words = _WORD.findall(_fold(text))
    meaningful = [word for word in words if word not in _STOP and len(word) >= shortest] or words
    return list(dict.fromkeys(word[:STEM] for word in meaningful))[:MAX_WORDS]


def terms(text: str) -> list[str]:
    """The whole words the index splits `text` into, folded as a query is folded:
    `event-relay-service` is `event`, `relay` and `service`."""

    return _WORD.findall(_fold(text))


def _expression(found: list[str], joiner: str) -> str:
    """An FTS5 query matching each stem as a prefix. A stem is letters and digits
    only, so quoting it is all the escaping it needs."""

    return joiner.join(f'"{stem}"*' for stem in found)


def _strings(value: object, keys: frozenset[str] | None = None) -> list[str]:
    """Every string in a JSON value, as `json_tree` reads its text atoms; with `keys`,
    only the strings held under one of those keys."""

    if isinstance(value, str):
        return [value] if keys is None else []
    inner = (
        value.items()
        if isinstance(value, dict)
        else enumerate(value)
        if isinstance(value, list)
        else ()
    )
    found: list[str] = []
    for key, child in inner:
        if isinstance(child, str):
            if keys is None or key in keys:
                found.append(child)
        else:
            found.extend(_strings(child, keys))
    return found


def _json(text: object) -> object:
    try:
        return json.loads(str(text or "null"))
    except ValueError:
        return None


def _plain(text: str) -> str:
    """A summary or a report as the index reads it: the text of its fields."""

    if not text.startswith(("{", "[")):
        return text
    value = _json(text)
    return text if value is None else " ".join(_strings(value))


def holds(text: object, found: list[str]) -> bool:
    """Whether a text has a word beginning with each of the stems, as the index reads it."""

    words = set(_WORD.findall(_fold(_plain(str(text or "")))))
    return all(any(word.startswith(stem) for word in words) for stem in found)


def excerpt(text: object, found: list[str], *, width: int = EXCERPT) -> str:
    """The stretch of a text around the first word beginning with one of the stems.

    Read as the index reads it -- a report or summary as the text of its fields --
    on one line, at most `width` characters, an ellipsis standing where it was cut.
    A text with none of the stems is cut from its start.
    """

    plain = " ".join(_plain(str(text or "")).split())
    if len(plain) <= width:
        return plain
    folded = _fold(plain)
    start = 0
    if len(folded) == len(plain):  # a lowering that changes a length would shift the cut
        start = next(
            (
                word.start()
                for word in _WORD.finditer(folded)
                if any(word.group().startswith(stem) for stem in found)
            ),
            0,
        )
    # A little of what leads up to the word, from a word's start.
    begin = max(0, start - width // 4)
    if begin:
        space = plain.rfind(" ", 0, begin + 1)
        begin = space + 1 if space >= 0 and start - space <= width // 2 else begin
    end = min(len(plain), begin + width - (1 if begin else 0) - 1)
    piece = plain[begin:end].rstrip()
    return ("…" if begin else "") + piece + ("…" if end < len(plain) else "")


#: The keys of a question's fields and options whose text the index reads.
_FIELD_TEXT = frozenset({"label", "description", "why"})


def _question_text(request: sqlite3.Row) -> str:
    """A question as the index reads it: its prompt, the labels, descriptions and
    reasons of its fields and their options, and the text of its current answer."""

    return " ".join(
        [
            str(request["prompt"]),
            *_strings(_json(request["fields_json"]), _FIELD_TEXT),
            *_strings(_json(request["answers_json"])),
        ]
    )


def _thread(conn: sqlite3.Connection, first: sqlite3.Row, older: str) -> Iterator[sqlite3.Row]:
    """Only read older entries when needed.

    Keep both cursors in one read snapshot. A concurrent merge could otherwise
    move the first question away and OFFSET 1 would skip the one left behind.
    """

    yield first
    if first["has_older"]:
        yield from conn.execute(older, (first["work_item_id"],))


def _comments(
    conn: sqlite3.Connection, ids: Iterable[str]
) -> Iterator[tuple[str, Iterator[sqlite3.Row]]]:
    keys = list(ids)
    if not keys:
        return
    # Probe the item/id index twice without loading old bodies. A grouped scan
    # would have to read the entire thread even if the first entry matched.
    latest = conn.execute(
        "SELECT c.*, EXISTS (SELECT 1 FROM work_item_comments"
        " WHERE work_item_id=c.work_item_id AND id<c.id) AS has_older"
        " FROM work_item_comments c WHERE c.id IN ("
        " SELECT (SELECT id FROM work_item_comments WHERE work_item_id=j.value"
        " ORDER BY id DESC LIMIT 1) FROM json_each(?) j)",
        (json.dumps(keys),),
    )
    older = (
        "SELECT * FROM work_item_comments WHERE work_item_id=? ORDER BY id DESC LIMIT -1 OFFSET 1"
    )
    for row in latest:
        yield _identity(row), _thread(conn, row, older)


def _questions(
    conn: sqlite3.Connection, ids: Iterable[str]
) -> Iterator[tuple[str, Iterator[sqlite3.Row]]]:
    keys = list(ids)
    if (
        not keys
        or not conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_item_requests'"
        ).fetchone()
    ):
        return
    # Preserve the former backwards index order for questions with equal timestamps.
    latest = conn.execute(
        "SELECT EXISTS (SELECT 1 FROM work_item_requests"
        " WHERE work_item_id=q.work_item_id LIMIT 1 OFFSET 1) AS has_older,"
        " work_item_id, prompt, fields_json, answers_json FROM work_item_requests q"
        " WHERE q.rowid IN (SELECT (SELECT rowid FROM work_item_requests"
        " WHERE work_item_id=j.value ORDER BY created_at DESC, rowid DESC LIMIT 1)"
        " FROM json_each(?) j)",
        (json.dumps(keys),),
    )
    older = (
        "SELECT work_item_id, prompt, fields_json, answers_json FROM work_item_requests"
        " WHERE work_item_id=? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET 1"
    )
    for row in latest:
        yield _identity(row), _thread(conn, row, older)


def _identity(row: sqlite3.Row) -> str:
    return str(row["work_item_id"])


def _said(comments: Iterator[sqlite3.Row], found: list[str]) -> str | None:
    """A matching body or report takes precedence over even a more recent decision."""

    decision = None
    for comment in comments:
        if holds(comment["body"], found) or holds(comment["report"], found):
            return comment["report"] or comment["body"]
        if decision is None and "resolution" in comment.keys():  # noqa: SIM118
            resolution = comment["resolution"]
            if resolution and holds(resolution, found):
                decision = resolution
    return decision


def page_hits(
    conn: sqlite3.Connection, rows: Sequence[sqlite3.Row], found: list[str]
) -> dict[str, dict[str, object]]:
    """Keep only the selected fragments, even for items with long histories."""

    answers: dict[str, dict[str, object]] = {_identity(row): {} for row in rows}
    with read_snapshot(conn):
        for identity, comments in _comments(conn, answers):
            said = _said(comments, found)
            if said:
                answers[identity]["comment_hit"] = excerpt(said, found)
        for identity, questions in _questions(conn, answers):
            for question in questions:
                if holds(_question_text(question), found):
                    if question["prompt"]:
                        answers[identity]["question_hit"] = excerpt(question["prompt"], found)
                    break
    for row in rows:
        if holds(row["summary"], found):
            answers[_identity(row)]["summary_hit"] = True
    return answers


def hits(conn: sqlite3.Connection, row: sqlite3.Row, found: list[str]) -> dict[str, object]:
    """Where an item a word search found holds every word, as a phrase hit says it.

    `comment_hit` is the newest comment or report holding them, else the newest
    decision; `question_hit` the prompt of the newest question; `summary_hit` whether
    the summary does. The item may hold the words only between them, and then none is
    named. An attached store is read as it is, so a missing table or column names
    nothing there.
    """

    return page_hits(conn, [row], found)[_identity(row)]


def _item_fields(row: sqlite3.Row, item: dict) -> Iterator[tuple[str, str]]:
    yield "title", row["title"]
    yield "description", row["description"]
    yield "summary", _plain(row["summary"] or "")
    for label in item["labels"]:
        yield "label", label
    yield "source", row["source"]
    for project in item["projects"]:
        yield "project", project["project_id"]


def _comment_fields(comments: Iterator[sqlite3.Row]) -> Iterator[tuple[str, str]]:
    for comment in comments:
        yield "report", _plain(comment["report"] or "")
        yield "comment", comment["body"]
        if "resolution" in comment.keys():  # noqa: SIM118 - sqlite3.Row keys are not its values
            yield "decision", comment["resolution"]


def _question_fields(questions: Iterator[sqlite3.Row]) -> Iterator[tuple[str, str]]:
    for request in questions:
        yield "question", request["prompt"]
        for field in _strings(_json(request["fields_json"]), _FIELD_TEXT):
            yield "question", field
        for answer in _strings(_json(request["answers_json"])):
            yield "answer", answer


def finder_details(
    conn: sqlite3.Connection,
    rows: Sequence[sqlite3.Row],
    items: list[dict],
    query: str,
    found: list[str] | None,
) -> None:
    """Explain local fields first, then load history only for unexplained matches."""

    phrase = re.compile(re.escape(query), re.IGNORECASE | re.ASCII) if found is None else None
    prefixes = tuple(found or ())
    waiting: dict[str, dict] = {}
    for row, item in zip(rows, items, strict=True):
        if model.names_exactly(query, item["reference"]):
            item["match"] = {
                "source": "reference",
                "before": "",
                "hit": item["reference"],
                "after": "",
            }
            continue
        detail = _match(_item_fields(row, item), phrase, prefixes)
        if detail:
            item.update(detail)
        else:
            waiting[_identity(row)] = item
    if not waiting:
        return
    with read_snapshot(conn):
        for history, fields in ((_comments, _comment_fields), (_questions, _question_fields)):
            for identity, entries in history(conn, waiting):
                detail = _match(fields(entries), phrase, prefixes)
                if detail:
                    waiting.pop(identity).update(detail)
    for item in waiting.values():
        item.update(_match([("reference", item["reference"])], phrase, prefixes))


def _match(
    fields: Iterable[tuple[str, str]], phrase: re.Pattern[str] | None, prefixes: tuple[str, ...]
) -> dict:
    for source, value in fields:
        if not value:
            continue
        if phrase is not None:
            # SQLite LIKE saw the literal phrase before whitespace was collapsed for display.
            match = phrase.search(value)
        else:
            match = next(
                (
                    word
                    for word in _WORD.finditer(value)
                    if _fold(word.group()).startswith(prefixes)
                ),
                None,
            )
        if match is None:
            continue
        left = max(0, match.start() - EXCERPT // 4)
        right = min(len(value), left + EXCERPT - 2)
        return {
            "match": {
                "source": source,
                "before": ("…" if left else "") + re.sub(r"\s+", " ", value[left : match.start()]),
                "hit": re.sub(r"\s+", " ", value[match.start() : min(match.end(), right)]),
                "after": re.sub(r"\s+", " ", value[match.end() : right])
                + ("…" if right < len(value) else ""),
            }
        }

    return {}


def _matching(
    conn: sqlite3.Connection,
    match: str,
    order: str,
    ranked: tuple[str, ...],
    *,
    space_id: str | None,
    limit: int,
    offset: int,
    label: str | None,
    closed: bool | None,
    excluded: list[str],
    among: list[str] | None = None,
) -> list[sqlite3.Row] | None:
    """The items `match` finds, best first by `order`, or None when the index cannot
    be read. `ranked` are the values `order` asks for, in its order; `among`, when
    given, keeps only the items it names by id."""

    kept = None if among is None else json.dumps(among)
    try:
        return conn.execute(
            _MATCHING.format(order=order),
            (
                match,
                space_id,
                space_id,
                label,
                label,
                closed,
                closed,
                json.dumps(excluded),
                kept,
                kept,
                *ranked,
                limit,
                offset,
            ),
        ).fetchall()
    except sqlite3.OperationalError as error:
        if not _unreachable(error):
            raise
        return None


def search_rows(
    conn: sqlite3.Connection,
    found: list[str],
    *,
    space_id: str | None,
    limit: int,
    offset: int,
    label: str | None = None,
    closed: bool | None = None,
    among: list[str] | None = None,
) -> list[sqlite3.Row] | None:
    """The items holding every stem, best first, or None when the index cannot be read.

    Best is the item whose title holds the most of the stems, then bm25 over every
    column with the title weighing three times the rest. `label` keeps the items
    that carry it themselves, `closed` the closed items, or with False the open
    ones, and `among` the items it names by id."""

    tiers = " + ".join([_TITLE_HOLDS] * len(found))
    return _matching(
        conn,
        _expression(found, " "),
        f"({tiers}) DESC, {_EVERY_COLUMN}",
        tuple(f'title : "{stem}"*' for stem in found),
        space_id=space_id,
        limit=limit,
        offset=offset,
        label=label,
        closed=closed,
        excluded=[],
        among=among,
    )


def any_stems(text: str) -> list[str]:
    """The stems the pick by any word asks for: those of `text` but its shortest words."""

    return stems(text, shortest=ANY_SHORTEST)


def any_rows(
    conn: sqlite3.Connection,
    found: list[str],
    *,
    space_id: str | None,
    limit: int,
    offset: int = 0,
    label: str | None = None,
    closed: bool | None = None,
    excluded: list[str] | None = None,
    among: list[str] | None = None,
) -> list[sqlite3.Row] | None:
    """The items whose title or description holds any of the stems, best first, or
    None when the index cannot be read.

    The pick `similar` makes, and the looser one a search adds when every word
    found little: bm25 over the title and the description, the title weighing three
    times the description. `excluded` names the items to leave out by id, and
    `among`, when given, the only items to keep."""

    if not found:
        return []
    return _matching(
        conn,
        "{title description} : (" + _expression(found, " OR ") + ")",
        _ANY_COLUMNS,
        (),
        space_id=space_id,
        limit=limit,
        offset=offset,
        label=label,
        closed=closed,
        excluded=excluded or [],
        among=among,
    )


def similar(
    conn: sqlite3.Connection, work_item_id: str, *, limit: int = SIMILAR_LIMIT
) -> list[dict]:
    """The open items of an item's space that read most like it: reference and title.

    The words are its title's, and the description's first words after them when the
    title is short; any of them counts (`any_rows`). The item itself, its parent and
    the items it is linked with are left out, since the caller knows them. A hint,
    not a guard: nothing is refused on it, and where the index cannot be read it
    names nothing. Measured on pairs of items a person later merged as duplicates,
    description words added to a title of five words or more found fewer of the
    pairs, not more.
    """

    row = conn.execute(
        "SELECT title, description, planning_space_id, parent_id FROM work_items"
        " WHERE work_item_id = ?",
        (work_item_id,),
    ).fetchone()
    if row is None:
        return []
    found = any_stems(str(row[0]))
    if len(found) < _TITLE_WORDS:
        found = any_stems(f"{row[0]} {row[1]}")[:_TITLE_WORDS]
    linked = [
        str(other)
        for (other,) in conn.execute(
            "SELECT to_id FROM work_item_links WHERE from_id = ?"
            " UNION SELECT from_id FROM work_item_links WHERE to_id = ?",
            (work_item_id, work_item_id),
        )
    ]
    rows = any_rows(
        conn,
        found,
        space_id=str(row[2]),
        limit=limit,
        closed=False,
        excluded=[work_item_id, *([str(row[3])] if row[3] else []), *linked],
    )
    return [
        {
            "reference": f"{found_row['space_key']}-{found_row['number']}",
            "title": str(found_row["title"]),
        }
        for found_row in rows or []
    ]


__all__ = [
    "INDEX",
    "PROJECT_TRIGGERS",
    "PROJECT_TRIGGER_STATEMENTS",
    "ROWS",
    "SCHEMA",
    "any_rows",
    "any_stems",
    "bring_current",
    "excerpt",
    "finder_details",
    "hits",
    "holds",
    "migrate",
    "migration_needed",
    "page_hits",
    "search_rows",
    "similar",
    "stems",
    "terms",
]
