"""The words a work item is found by: an SQLite FTS5 index of what it says.

One row per item holds three columns: its title, its description, and `notes` --
its labels, source, the ids of its projects and its summary, and the text of its
comments and its questions with their current answers.
`search_work_items` matches every word of a query anywhere in that row and ranks
first the hits whose title holds the most of the words, among those the open items, then
by bm25 with the title weighing three times the rest. The pick by any word (`any_rows`) reads the title and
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
every open of the store (`refresh`). A SQLite without FTS5, or one older than 3.43, cannot reach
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
from dataclasses import dataclass

from .. import excerpts
from ..reference_sql import human_id_sql
from ..schema_script import execute_script
from ..sqlite_snapshot import immediate_write, is_busy, read_snapshot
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
AFTER UPDATE OF work_item_id, body, report ON work_item_comments BEGIN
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

# -- what an item is found by --------------------------------------------------
#
# One declaration serves the three readers of an item's text: the index's refill,
# the substring match that reads the store where the index cannot be read, and the
# explanation that says which comment, question or field a hit stands in. Each
# reads a field the same way, so what finds an item and what names the place it was
# found cannot drift apart.

#: How a stored column reads as text. `TEXT` as it is. `LIST` a JSON array of
#: strings: the index takes the column whole, since the tokenizer drops the
#: punctuation between them. `FIELDS` a summary or a report: the strings of a JSON
#: value, or the text itself when it is no JSON. `KEYS` the strings of a JSON value
#: held under one of `_FIELD_TEXT`'s keys, and `JSON` every string of a JSON value;
#: malformed JSON reads as nothing there. `REFERENCE` the item's `KEY-NUMBER`.
TEXT, LIST, FIELDS, KEYS, JSON, REFERENCE = "text", "list", "fields", "keys", "json", "reference"

#: The keys of a question's fields and options whose text is read.
_FIELD_TEXT = ("label", "description", "why")


@dataclass(frozen=True)
class Field:
    """One text an item is found by: where a hit there is said to stand, the column
    it is read from, and how it reads."""

    source: str
    column: str
    reading: str = TEXT


@dataclass(frozen=True)
class Group:
    """The rows under an item in one table, each found by its fields."""

    table: str
    alias: str
    fields: tuple[Field, ...]


TITLE = Field("title", "title")
DESCRIPTION = Field("description", "description")
SUMMARY = Field("summary", "summary", FIELDS)
#: The ids of the projects an item names: a project's name is the registry's, which
#: no search reads, and a goal or stage, which names none, is not found by its tasks'.
PROJECTS = Group("work_item_projects", "j", (Field("project", "project_id"),))
BODY = Field("comment", "body")
REPORT = Field("report", "report", FIELDS)
COMMENTS = Group("work_item_comments", "c", (BODY, REPORT))
#: A question: its prompt, the labels, descriptions and reasons of its fields and
#: their options, and its current answer's text.
QUESTIONS = Group(
    "work_item_requests",
    "q",
    (
        Field("question", "prompt"),
        Field("question", "fields_json", KEYS),
        Field("answer", "answers_json", JSON),
    ),
)

#: Every text an item is found by, column by column of the index, each column in the
#: order it holds them. The reference is a word of the notes, so a query for a space's
#: key still finds the space's items.
COLUMNS: dict[str, tuple[Field | Group, ...]] = {
    "title": (TITLE,),
    "description": (DESCRIPTION,),
    "notes": (
        Field("reference", "number", REFERENCE),
        Field("label", "labels", LIST),
        Field("source", "source"),
        PROJECTS,
        SUMMARY,
        COMMENTS,
        QUESTIONS,
    ),
}


#: The tables under an item that it is found by.
_GROUPS = tuple(part for parts in COLUMNS.values() for part in parts if isinstance(part, Group))


def _text_sql(field: Field, alias: str) -> str:
    """A field as the index reads it: one text, the strings of a JSON value joined by
    spaces. The value a JSON value is walked under is named by the column's first
    letter."""

    column = f"{alias}.{field.column}"
    walk = field.column[0]
    if field.reading == REFERENCE:
        return human_id_sql("p.key", "i.number")
    if field.reading in (TEXT, LIST):
        return column
    if field.reading == FIELDS:
        return (
            f"CASE WHEN json_valid({column}) THEN coalesce(("  # noqa: S608 - this module's declared names, no value
            f"SELECT group_concat({walk}.atom, ' ') FROM json_tree({column}) {walk}"
            f" WHERE {walk}.type = 'text'), '') ELSE {column} END"
        )
    return (
        f"coalesce((SELECT group_concat({walk}.atom, ' ')"  # noqa: S608 - this module's declared names, no value
        f" FROM json_tree(CASE WHEN json_valid({column}) THEN {column} END) {walk}"
        f" WHERE {_strings_sql(field, walk)}), '')"
    )


def _strings_sql(field: Field, walk: str) -> str:
    """Which rows of `json_tree` over a JSON field hold its text."""

    if field.reading == KEYS:
        return f"{walk}.key IN ({', '.join(f"'{key}'" for key in _FIELD_TEXT)})"
    return f"{walk}.type = 'text'"


def _part_sql(part: Field | Group) -> str:
    if isinstance(part, Field):
        return _text_sql(part, "i")
    texts = " || ' ' || ".join(_text_sql(field, part.alias) for field in part.fields)
    return (
        f"coalesce((SELECT group_concat({texts}, ' ') FROM {part.table} {part.alias}"  # noqa: S608 - this module's declared names, no value
        f" WHERE {part.alias}.work_item_id = i.work_item_id), '')"
    )


def _folded_sql(parts: tuple[Field | Group, ...]) -> str:
    """A column of the index: its parts joined by spaces, the letter yo read as ie."""

    joined = " || ' ' || ".join(_part_sql(part) for part in parts)
    return f"replace(replace({joined}, char(1105), char(1077)), char(1025), char(1045))"


def index_columns(*, projects: bool) -> str:
    """The indexed text before or after the item gains its project list."""

    return ", ".join(
        _folded_sql(tuple(part for part in parts if projects or part is not PROJECTS))
        for parts in COLUMNS.values()
    )


#: An item's text as the index holds it, every column folded.
_REFILL = (
    f"INSERT INTO work_item_search(rowid, {', '.join(COLUMNS)})"  # noqa: S608 - this module's declared names, no value
    f" SELECT d.id, {index_columns(projects=True)}"
    " FROM work_item_search_rows d JOIN work_items i ON i.work_item_id = d.work_item_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " WHERE d.stale = 1"
)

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
    """Give the store the index, and fill one just made. Idempotent; the caller commits.

    Run inside the bring-up's transaction, after every step that adds a column or a
    table the triggers name: `work_item_projects` is one. A store opened by a SQLite without FTS5 still gets the marks and
    the triggers, with every item marked, and the first open by one with FTS5
    creates the index and reads them all.

    An index the store already had is left as it stands, marks and all: they are rows any
    hook leaves between two opens, and reading them is `refresh`'s, outside the
    transaction that answers for the whole store's references.
    """

    execute_script(conn, SCHEMA)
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


def _marked(conn: sqlite3.Connection) -> bool:
    row = conn.execute("SELECT 1 FROM work_item_search_rows WHERE stale = 1 LIMIT 1").fetchone()
    return row is not None


def refresh(conn: sqlite3.Connection) -> None:
    """Read what the marks name into the index, in a short transaction of its own.

    For the open of a store, which must not fail over a derived index: while another
    writer holds the store past the busy timeout, the marks wait for the next write or open.
    """

    if not _marked(conn):
        return
    try:
        with immediate_write(conn):
            bring_current(conn)
    except sqlite3.OperationalError as error:
        if not is_busy(error):
            raise


def bring_current(conn: sqlite3.Connection) -> None:
    """Read every item marked stale into the index, and drop the rows of items gone.

    Writes nothing when nothing is marked, and nothing at all where the index cannot
    be reached: the marks wait there for a SQLite that has FTS5.
    """

    try:
        if not _marked(conn):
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


def holds(query: str, texts: Iterable[str]) -> bool:
    """Whether texts read outside the index hold every word of a query, as a search of
    the index matches them; a query with no word in it is looked for as it is written."""

    asked = stems(query)
    if not asked:
        return any(_fold(query.strip()) in _fold(text) for text in texts)
    said = {term[:STEM] for text in texts for term in terms(text)}
    return all(any(term.startswith(stem) for term in said) for stem in asked)


def _expression(found: list[str], joiner: str) -> str:
    """An FTS5 query matching each stem as a prefix. A stem is letters and digits
    only, so quoting it is all the escaping it needs."""

    return joiner.join(f'"{stem}"*' for stem in found)


def _strings(value: object, keys: tuple[str, ...] | None = None) -> list[str]:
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


#: What `_parsed` answers for text that is no JSON.
_NO_JSON = object()


def _parsed(text: str) -> object:
    """A text's JSON value, or `_NO_JSON` where `json_valid` would say it is none."""

    try:
        return json.loads(text)
    except ValueError:
        return _NO_JSON


def _texts(field: Field, value: object) -> list[str]:
    """A stored value of `field` as the texts it is found by, read as the index reads it."""

    text = "" if value is None else str(value)
    if field.reading in (TEXT, REFERENCE):
        return [text]
    parsed = _parsed(text)
    if field.reading == FIELDS:
        return [text if parsed is _NO_JSON else " ".join(_strings(parsed))]
    if parsed is _NO_JSON:
        return []
    return _strings(parsed, _FIELD_TEXT if field.reading == KEYS else None)


def _read(row: sqlite3.Row, field: Field) -> list[str]:
    """A row's texts of `field`; none where the row has no such column, as a store an
    earlier build wrote may not."""

    return _texts(field, row[field.column]) if field.column in row.keys() else []  # noqa: SIM118 - sqlite3.Row keys are not its values


class Words:
    """A word query: a text holds it when each stem begins one of its words."""

    def __init__(self, found: Sequence[str]) -> None:
        self.found = tuple(found)

    def holds(self, said: Iterable[str]) -> bool:
        """Whether the texts together hold a word beginning with each stem."""

        held = {word for text in said for word in _WORD.findall(_fold(text))}
        return all(any(word.startswith(stem) for word in held) for stem in self.found)

    def first(self, text: str) -> tuple[int, int] | None:
        """Where the first word beginning with one of the stems stands in `text`."""

        return next(
            (
                word.span()
                for word in _WORD.finditer(text)
                if _fold(word.group()).startswith(self.found)
            ),
            None,
        )


class Phrase:
    """A query read as one substring, ASCII letters in either case, as `LIKE` reads it."""

    def __init__(self, query: str) -> None:
        self._pattern = re.compile(re.escape(query), re.IGNORECASE | re.ASCII)

    def holds(self, said: Iterable[str]) -> bool:
        """Whether one of the texts holds the phrase."""

        return any(self._pattern.search(text) for text in said)

    def first(self, text: str) -> tuple[int, int] | None:
        """Where the phrase first stands in `text`, as it is written there."""

        match = self._pattern.search(text)
        return None if match is None else match.span()


def excerpt(text: str, matcher: Words | Phrase) -> str:
    """The stretch of a text around the first place `matcher` finds in it, on one line
    (`excerpts.window`). A text it finds nothing in is cut from its start."""

    start, end = matcher.first(text) or (0, 0)
    return "".join(excerpts.window(text, start, end, width=EXCERPT))


def _like_sql(field: Field, alias: str) -> str:
    """Whether a field of a row under `alias` holds the `LIKE` pattern: one of its texts
    does, each string of a JSON value apart, so the names of the stored keys match
    nothing and text that is not ASCII is read as written."""

    column = f"{alias}.{field.column}"
    if field.reading == REFERENCE:
        return f"({human_id_sql('p.key', 'i.number')}) LIKE ? ESCAPE '!'"
    if field.reading == TEXT:
        return f"{column} LIKE ? ESCAPE '!'"
    # Text that is no JSON is the one string a summary or a report holds.
    other = f" ELSE json_quote({column})" if field.reading == FIELDS else ""
    walk = field.column[0]
    return (
        f"EXISTS (SELECT 1 FROM json_tree(CASE WHEN json_valid({column}) THEN {column}{other}"  # noqa: S608 - this module's declared names, no value
        f" END) {walk} WHERE {_strings_sql(field, walk)} AND {walk}.atom LIKE ? ESCAPE '!')"
    )


def phrase_clause(conn: sqlite3.Connection, like: str) -> tuple[str, list[str]]:
    """The condition on an item `i` of a space `p` that a `LIKE` pattern escaped with `!`
    (`model.like_pattern`) finds in a text the item is found by, and its parameters.

    An attached store an earlier build wrote is read as it is: a table or a column it
    lacks, such as the projects table, holds nothing there.
    """

    tables = ["work_items", *(part.table for part in _GROUPS)]
    present: dict[str, set[str]] = {}
    for table, column in conn.execute(
        "SELECT m.name, c.name FROM sqlite_master m, pragma_table_info(m.name) c"
        " WHERE m.type = 'table' AND m.name IN (SELECT value FROM json_each(?))",
        (json.dumps(tables),),
    ):
        present.setdefault(str(table), set()).add(str(column))
    clauses = []
    for parts in COLUMNS.values():
        for part in parts:
            if isinstance(part, Field):
                if part.column in present.get("work_items", ()):
                    clauses.append(_like_sql(part, "i"))
                continue
            held = [
                _like_sql(field, part.alias)
                for field in part.fields
                if field.column in present.get(part.table, ())
            ]
            if held:
                clauses.append(
                    f"EXISTS (SELECT 1 FROM {part.table} {part.alias}"  # noqa: S608 - this module's declared names, no value
                    f" WHERE {part.alias}.work_item_id = i.work_item_id"
                    f" AND ({' OR '.join(held)}))"
                )
    clause = "(" + " OR ".join(clauses) + ")"
    return clause, [like] * clause.count("?")


#: The columns of a question that it is found by, as `_questions` reads them.
_QUESTION_COLUMNS = ", ".join(field.column for field in QUESTIONS.fields)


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
        "SELECT EXISTS (SELECT 1 FROM work_item_requests"  # noqa: S608 - this module's declared names, no value
        " WHERE work_item_id=q.work_item_id LIMIT 1 OFFSET 1) AS has_older,"
        f" work_item_id, {_QUESTION_COLUMNS} FROM work_item_requests q"
        " WHERE q.rowid IN (SELECT (SELECT rowid FROM work_item_requests"
        " WHERE work_item_id=j.value ORDER BY created_at DESC, rowid DESC LIMIT 1)"
        " FROM json_each(?) j)",
        (json.dumps(keys),),
    )
    older = (
        f"SELECT work_item_id, {_QUESTION_COLUMNS} FROM work_item_requests"  # noqa: S608 - this module's own column names
        " WHERE work_item_id=? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET 1"
    )
    for row in latest:
        yield _identity(row), _thread(conn, row, older)


def _identity(row: sqlite3.Row) -> str:
    return str(row["work_item_id"])


def _entries(group: Group, entries: Iterable[sqlite3.Row]) -> Iterator[tuple[str, str]]:
    """The texts of rows under an item, newest first, each named by its field."""

    for entry in entries:
        for field in group.fields:
            for text in _read(entry, field):
                yield field.source, text


def _said(comments: Iterator[sqlite3.Row], matcher: Words | Phrase) -> str | None:
    for comment in comments:
        body, report = _read(comment, BODY), _read(comment, REPORT)
        if matcher.holds(body) or matcher.holds(report):
            return (report if comment["report"] else body)[0]
    return None


def page_hits(
    conn: sqlite3.Connection, rows: Sequence[sqlite3.Row], matcher: Words | Phrase
) -> dict[str, dict[str, object]]:
    """Where each item a search found holds the query, as a hit says it.

    `comment_hit` is the newest comment or report holding it;
    `question_hit` the prompt of the newest question; `summary_hit` whether
    the summary does. An item may hold the words only between them, and then none is
    named. Only the history needed is read, even for items with long ones, and an
    attached store is read as it is, so a missing table or column names nothing.
    """

    answers: dict[str, dict[str, object]] = {_identity(row): {} for row in rows}
    with read_snapshot(conn):
        for identity, comments in _comments(conn, answers):
            said = _said(comments, matcher)
            if said:
                answers[identity]["comment_hit"] = excerpt(said, matcher)
        for identity, questions in _questions(conn, answers):
            for question in questions:
                if matcher.holds(text for _, text in _entries(QUESTIONS, [question])):
                    if question["prompt"]:
                        answers[identity]["question_hit"] = excerpt(question["prompt"], matcher)
                    break
    for row in rows:
        if matcher.holds(_read(row, SUMMARY)):
            answers[_identity(row)]["summary_hit"] = True
    return answers


def _item_fields(row: sqlite3.Row, item: dict) -> Iterator[tuple[str, str]]:
    """An item's own texts in the order the index holds them: its projects as its brief
    names them, and neither what was said under it nor its reference, which come later."""

    for parts in COLUMNS.values():
        for part in parts:
            if part is PROJECTS:
                for project in item["projects"]:
                    yield "project", project["project_id"]
            elif isinstance(part, Field) and part.reading != REFERENCE:
                for text in _read(row, part):
                    yield part.source, text


def finder_details(
    conn: sqlite3.Connection,
    rows: Sequence[sqlite3.Row],
    items: list[dict],
    query: str,
    matcher: Words | Phrase,
) -> None:
    """Explain local fields first, then load history only for unexplained matches."""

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
        detail = _match(_item_fields(row, item), matcher)
        if detail:
            item.update(detail)
        else:
            waiting[_identity(row)] = item
    if not waiting:
        return
    with read_snapshot(conn):
        for history, group in ((_comments, COMMENTS), (_questions, QUESTIONS)):
            for identity, entries in history(conn, waiting):
                detail = _match(_entries(group, entries), matcher)
                if detail:
                    waiting.pop(identity).update(detail)
    for item in waiting.values():
        item.update(_match([("reference", item["reference"])], matcher))


def _match(fields: Iterable[tuple[str, str]], matcher: Words | Phrase) -> dict:
    """The first field `matcher` finds anything in, and the stretch around it."""

    for source, value in fields:
        span = matcher.first(value) if value else None
        if span is None:
            continue
        before, hit, after = excerpts.window(value, *span, width=EXCERPT)
        return {"match": {"source": source, "before": before, "hit": hit, "after": after}}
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

    Best is the item whose title holds the most of the stems, among equals an open one,
    then bm25 over every column with the title weighing three times the rest: work done
    long ago stood above the task at hand that reads the same. `label` keeps the items
    that carry it themselves, `closed` the closed items, or with False the open
    ones, and `among` the items it names by id."""

    tiers = " + ".join([_TITLE_HOLDS] * len(found))
    return _matching(
        conn,
        _expression(found, " "),
        f"({tiers}) DESC, s.is_terminal, {_EVERY_COLUMN}",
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
            "reference": model.human_id(found_row["space_key"], found_row["number"]),
            "title": str(found_row["title"]),
        }
        for found_row in rows or []
    ]


def title_clause(conn: sqlite3.Connection, query: str) -> tuple[str, tuple]:
    """The read-only profile cannot refresh the index. Match stale titles directly."""
    found = stems(query)
    if not found:
        return "0", ()
    matcher = Words(found)
    conn.create_function(
        "matches_title", 1, lambda text: matcher.holds((text,)), deterministic=True
    )
    try:
        conn.execute("SELECT rowid FROM work_item_search LIMIT 0")
    except sqlite3.OperationalError as error:
        if not _unreachable(error):
            raise
        return "matches_title(i.title)", ()
    return (
        "(i.work_item_id IN (SELECT d.work_item_id FROM work_item_search"
        " JOIN work_item_search_rows d ON d.id=work_item_search.rowid"
        " WHERE work_item_search MATCH ? AND d.stale=0)"
        " OR (i.work_item_id IN (SELECT work_item_id FROM work_item_search_rows WHERE stale=1)"
        " AND matches_title(i.title)))",
        ("title : (" + _expression(found, " AND ") + ")",),
    )


__all__ = [
    "COLUMNS",
    "INDEX",
    "PROJECT_TRIGGERS",
    "PROJECT_TRIGGER_STATEMENTS",
    "ROWS",
    "SCHEMA",
    "Phrase",
    "Words",
    "any_rows",
    "any_stems",
    "bring_current",
    "finder_details",
    "migrate",
    "migration_needed",
    "page_hits",
    "phrase_clause",
    "refresh",
    "search_rows",
    "similar",
    "stems",
    "terms",
    "title_clause",
]
