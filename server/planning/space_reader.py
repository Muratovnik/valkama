"""Narrow stdio profile. Only a projection, never a filtered full card."""

from __future__ import annotations

import sqlite3

from . import item_tree, model, words

_LIMIT = 30
_MESSAGE = "Request unavailable in this read-only space."
INSTRUCTIONS = (
    "One read-only planning space. Read a title and state by full reference or search titles. "
    "No writes, linked items, reports, project paths or other tools are available."
)


def _tool(name: str, description: str, argument: str, limit: int) -> dict:
    return {
        "name": name,
        "description": description,
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {argument: {"type": "string", "minLength": 1, "maxLength": limit}},
            "additionalProperties": False,
            "required": [argument],
        },
    }


def catalogue() -> list[dict]:
    return [
        _tool("get_work_item", "Title and state by full reference in this space.", "id", 32),
        _tool(
            "search_work_items",
            "Find up to 30 recent titles in this space by word stems.",
            "q",
            120,
        ),
    ]


_SELECT = (
    "SELECT i.number, i.title, i.priority, i.revision, s.key,"
    " CASE WHEN s.category = ? THEN i.work_item_id END AS container_id"
    " FROM work_items i JOIN workflow_states s ON s.state_id = i.state_id"
    " JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id"
    " WHERE i.planning_space_id = ? AND p.key = ?"
)


class Reader:
    def __init__(self, conn: sqlite3.Connection, key: str) -> None:
        self._conn = conn
        conn.execute("PRAGMA query_only=ON")
        row = conn.execute(
            "SELECT planning_space_id, key FROM planning_spaces WHERE key = ?", (key,)
        ).fetchone()
        if row is None:
            raise ValueError("The configured read space is unavailable.")
        self._scope = (str(row[0]), str(row[1]))

    def _page(self, condition: str, parameters: tuple) -> dict:
        """Read the rows and their derived states at the same revision."""

        self._conn.execute("SAVEPOINT space_reader_page")
        try:
            rows = self._conn.execute(
                _SELECT + condition, (model.SERVICE_CATEGORY, *self._scope, *parameters)
            ).fetchall()
            page = rows[:_LIMIT]
            states = item_tree.container_states_in_space(
                self._conn, self._scope[0], (row[-1] for row in page if row[-1] is not None)
            )
            return {
                "work_items": [
                    {
                        "reference": model.human_id(self._scope[1], number),
                        "title": title,
                        "priority": priority,
                        "revision": revision,
                        "state": states[root] if root is not None else state,
                    }
                    for number, title, priority, revision, state, root in page
                ],
                "truncated": len(rows) > _LIMIT,
            }
        finally:
            self._conn.execute("RELEASE space_reader_page")

    def call(self, name: object, arguments: object) -> dict:
        try:
            if not isinstance(arguments, dict):
                raise ValueError
            if name == "get_work_item" and set(arguments) == {"id"}:
                value = model.text_field(arguments["id"], "id", limit=32)
                key, number = model.parse_human_id(value)
                if key == self._scope[1]:
                    items = self._page(" AND i.number = ?", (number,))["work_items"]
                    if items:
                        return items[0]
            if name == "search_work_items" and set(arguments) == {"q"}:
                query = model.text_field(arguments["q"], "q", limit=120)
                clause, values = words.title_clause(self._conn, query)
                return self._page(
                    " AND " + clause + " ORDER BY i.updated_at DESC, i.number DESC LIMIT ?",
                    (*values, _LIMIT + 1),
                )
        except model.PlanningError, ValueError, OverflowError, sqlite3.Error:
            pass
        raise model.PlanningError(_MESSAGE)
