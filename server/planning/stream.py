"""Detect unchanged Planning reads on a single primary-store subscription."""

from __future__ import annotations

import json
import sqlite3

from ..projects import project_registry
from ..sqlite_snapshot import read_snapshot
from ..store_identity.metadata import read_store_metadata
from . import leases, live_work, participation, questions, read_model, task_work, views

# External editors can change visible fields without advancing revision.
# Keep the brief fields in SQLite's compact UTF-8. Histories append, or leave with a deleted
# item. Links, project assignments, triage and workflow settings can change
# independently. Cover all spaces because the graph crosses their boundaries.
_GRAPH = (
    "SELECT CAST(json_group_array(json_array(work_item_id, planning_space_id, number,"
    " workflow_id, state_id, kind, parent_id, priority, claim_ref, title, labels, source,"
    " checklist, revision, created_at, updated_at, claim_call_id, acceptance, accepted_at,"
    " started_at)) AS BLOB) FROM work_items",
    "SELECT MAX(id) FROM work_item_events",
    "SELECT MAX(id) FROM work_item_comments",
    "SELECT * FROM planning_spaces",
    "SELECT * FROM workflows",
    "SELECT * FROM workflow_states",
    "SELECT * FROM workflow_transitions",
    "SELECT * FROM work_item_links",
    "SELECT * FROM work_item_projects",
    "SELECT * FROM triage_marks",
    "SELECT work_item_id, point FROM pending_actions WHERE outcome IS NULL",
    "SELECT work_item_id FROM work_item_requests r WHERE " + questions.OWNER_QUESTION,  # noqa: S608 - constant predicate
)


#: What of an item the rules of live work read.
_LIVE_INPUTS = ("work_item_id", "claim_ref", "checklist", "state", "waits_for")


class PlanningStream:
    """Keep the graph's inputs and just enough of it to check live work."""

    def __init__(self) -> None:
        self._inputs: tuple | None = None
        self._items: list[dict] = []
        self._claims: dict[str, str] = {}
        self._space_id: str | None = None
        self._stale: list[dict] = []
        self._live: dict = {}
        #: What the model said of the work on each task, and of agents on none; None when
        #: it was not asked to.
        self._work: tuple[dict[str, dict], int] | None = None
        self._space_key = ""

    @read_model.whole_store_read()
    def refresh(
        self,
        conn: sqlite3.Connection,
        *,
        space: str | None,
        project: str | None = None,
        work: bool = False,
    ) -> dict | None:
        """Return a fresh model or None when the last one still holds."""

        with read_snapshot(conn):
            settings = participation.load(conn)
            asked = frozenset(str(row["work_item_id"]) for row in questions.open_rows(conn))
            inputs = (
                space,
                project,
                work,
                read_store_metadata(conn)["data_scope_id"],
                project_registry.read_registry(),
                settings,
                [conn.execute(query).fetchall() for query in _GRAPH],
                asked,
            )
            if inputs == self._inputs and self._current(conn, settings, asked):
                return None

            model = views.planning_payload(conn, space=space, project=project, work=work)
            self._inputs = inputs
            self._space_id = (model["planning_space"] or {}).get("planning_space_id")
            self._items = [{key: item[key] for key in _LIVE_INPUTS} for item in model["work_items"]]
            self._claims = {
                item["work_item_id"]: item["claim_state"]
                for item in model["work_items"]
                if item["claim_ref"]
            }
            self._stale = model["stale_claims"]
            self._live = model["live_work"]
            self._space_key = str((model["planning_space"] or {}).get("key", ""))
            self._work = None
            if work:
                said = {
                    item["work_item_id"]: item["work"]
                    for item in model["work_items"]
                    if "work" in item
                }
                self._work = (said, model["unplaced_agents"])
            return model

    def _current(
        self, conn: sqlite3.Connection, settings: participation.Settings, asked: frozenset[str]
    ) -> bool:
        if self._space_id is None:
            return True
        # Session liveness and deadlines move without advancing an item's
        # revision. A foreign item's claim is outside this space's stale list.
        if self._claims:
            rows = conn.execute(
                "SELECT work_item_id, planning_space_id, claim_ref, claim_call_id"
                " FROM work_items WHERE work_item_id IN (SELECT value FROM json_each(?))",
                (json.dumps(list(self._claims)),),
            )
            for row in rows:
                identity = str(row["work_item_id"])
                if self._claims[identity] != leases.state(
                    conn, row, settings=settings, asked=identity in asked
                ):
                    return False
        if self._stale != views.stale_claims(conn, settings=settings, space=self._space_id):
            return False
        placement = live_work.placed(conn, self._items, settings=settings)
        return self._live == placement.live and (
            self._work is None
            or self._work
            == (
                task_work.records(conn, self._items, settings=settings, placement=placement),
                task_work.unplaced(conn, placement, self._space_key),
            )
        )
