"""The migration that carries a store Valkama 2.9 left to the work model.

Every store here is built as 2.9 left one -- the captured schema-17 catalog with
its word index, rows written as plain SQL in the shapes that build wrote them, the
owner's names for two quota accounts among them --
in a temporary directory, beside a registry of format 4 binding each space's
project to it and a file of item projects that names none, so every task takes its
space's project. The expectations are written out by hand from the rules
of the migration, item by item, rather than read back from the oracle the
migration computes, so a rule both readings got wrong still fails here.
"""

from __future__ import annotations

import contextlib
import dataclasses
import datetime
import hashlib
import io
import itertools
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import time
import unittest
import uuid
from collections.abc import Callable, Iterator, Mapping
from typing import Any
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from server import cli, store, store_backups, store_steps, utc
from server.planning import decisions, model, participation, words
from server.planning import images as planning_images
from server.planning import service as planning_service
from server.planning import store as planning_store
from server.planning import work_model_migration as migration
from server.projects import registry_owner
from server.store_identity.refs import planning_space_entity
from server.telemetry import liveness
from tests import registry_fixtures, schema9, schema17

T0 = "2026-07-26T00:00:00Z"
T1 = "2026-08-01T10:00:00Z"
T2 = "2026-08-02T10:00:00Z"
T3 = "2026-08-03T10:00:00Z"
T4 = "2026-08-04T10:00:00Z"
T5 = "2026-08-05T10:00:00Z"
PICTURE = b"\x89PNG one picture"
#: The steps a migration of a 2.9 store reports, in the order it takes them.
STEP_NAMES = [
    "quota-names",
    "usage-columns",
    "usage-context",
    "analytics-kinds",
    "usage-timeline",
    "usage-holds",
    "oracle",
    "states",
    "history",
    "items",
    "containers",
    "task-holders",
    "children-left",
    "checks",
    "item-projects",
    "labels",
    "spaces",
    "last-route",
    "addressee",
    "ended-requests",
    "waiting-words",
    "deferred-items",
    "confirmations",
    "participation",
    "pending-actions",
    "agent-decisions",
    "commits",
    "commit-refs",
    "refs-without-commits",
    "baselines",
    "triage-marks",
    "watches",
    "option-results",
    "watch-outcomes",
    "check-receipts",
    "description-versions",
    "mcp-activity",
    "discussion-history",
    "named-estimates",
    "closing-indexes",
    "quota-sources",
    "conditions",
]
#: Its postconditions in the order it checks them: a second run, then the fault check, last.
POSTCONDITION_NAMES = [
    "fresh-shape",
    "row-counts",
    "integrity",
    "no-epic",
    "parents",
    "categories",
    "history-keys",
    "containers-unheld",
    "holders",
    "acceptance",
    "started",
    "derived",
    "indexes",
    "identities",
    "known-exceptions",
    "store-identity",
    "space-projects",
    "task-projects",
    "labels-kept",
    "routes",
    "requests-kept",
    "no-closed-waits",
    "requests-ended",
    "deferred-items",
    "awaiting-rows",
    "requests-asked",
    "no-old-waiting",
    "request-shapes",
    "fresh-tables",
    "participation",
    "pending-actions",
    "agent-decisions",
    "agent-basis",
    "triage-marks",
    "no-commit-refs",
    "other-refs",
    "record-pairs",
    "commits-attached",
    "commit-projects",
    "baselines",
    "composed-texts",
    "second-run",
    "recovery-point",
]

#: The work items of the space `WM`, by number: kind, state key, parent number,
#: holder, the step its holder claimed, labels, and the history, as (action,
#: detail, time). Every item was created at T0.
ITEMS: dict[int, tuple] = {
    1: ("epic", "backlog", None, "agent-a", "Plan it", [], [("created", "backlog", T1)]),
    2: (
        "task",
        "todo",
        1,
        "",
        None,
        [],
        [("created", "backlog", T2), ("transitioned", "todo: moved backlog -> todo", T3)],
    ),
    3: (
        "epic",
        "done",
        None,
        "stale-e3",
        None,
        [],
        [("created", "backlog", T1), ("transitioned", "dev", T2), ("transitioned", "done", T4)],
    ),
    4: ("task", "backlog", 3, "", "Look", [], [("created", "backlog", T2)]),
    5: (
        "task",
        "done",
        3,
        "stale-t5",
        None,
        [],
        [
            ("created", "backlog", T1),
            ("claimed", "", T2),
            ("transitioned", "dev", T3),
            ("transitioned", "done", T5),
        ],
    ),
    6: (
        "bug",
        "review",
        None,
        "",
        None,
        ["ui"],
        [("created", "backlog", T1), ("transitioned", "dev -> review", T3)],
    ),
    7: (
        "task",
        "dev",
        6,
        "agent-c",
        None,
        [],
        [("created", "backlog", T2), ("claimed", "", T3), ("transitioned", "dev", T3)],
    ),
    8: (
        "task",
        "dev",
        None,
        "",
        None,
        [],
        [("created", "backlog", T1), ("transitioned", "dev", T4)],
    ),
    9: (
        "task",
        "backlog",
        None,
        "",
        None,
        [],
        [
            ("created", "backlog", T1),
            ("transitioned", "todo", T2),
            ("transitioned", "todo -> backlog", T3),
        ],
    ),
    10: (
        "task",
        "cancelled",
        None,
        "",
        None,
        [],
        [("created", "backlog", T1), ("transitioned", "cancelled: not needed", T2)],
    ),
    11: (
        "task",
        "cancelled",
        None,
        "",
        None,
        [],
        [
            ("created", "backlog", T1),
            ("transitioned", "todo", T2),
            ("transitioned", "cancelled", T3),
        ],
    ),
    12: ("task", "done", None, "", None, [], []),
    13: ("epic", "backlog", None, "", None, [], [("created", "backlog", T1)]),
    14: (
        "task",
        "blocked",
        None,
        "agent-d",
        None,
        [],
        [
            ("created", "backlog", T1),
            ("claimed", "", T2),
            ("transitioned", "dev", T2),
            ("transitioned", "blocked: waits on the vendor", T3),
        ],
    ),
    15: (
        "epic",
        "dev",
        None,
        "",
        None,
        [],
        [("created", "backlog", T1), ("transitioned", "dev", T2)],
    ),
    16: ("epic", "backlog", 15, "", None, [], [("created", "backlog", T1)]),
    17: (
        "task",
        "dev",
        16,
        "agent-e",
        None,
        [],
        [("created", "backlog", T1), ("claimed", "", T3), ("transitioned", "dev", T3)],
    ),
    18: ("epic", "todo", None, "", None, [], [("created", "todo", T1)]),
    19: (
        "task",
        "done",
        18,
        "",
        None,
        [],
        [("created", "backlog", T1), ("transitioned", "done", T4)],
    ),
    20: ("task", "todo", 3, "", None, [], [("created", "todo", T2)]),
    21: (
        "task",
        "review",
        None,
        "stale-t21",
        None,
        [],
        [("created", "backlog", T1), ("transitioned", "review", T3)],
    ),
}

#: What each item of `WM` is after the migration: kind, the category it stands in,
#: when it was accepted (None when it is not), and when it started.
EXPECTED: dict[int, tuple[str, str, str | None, str | None]] = {
    1: ("container", "container", T3, None),
    2: ("task", "ready", T3, None),
    3: ("container", "completed", T2, None),
    4: ("task", "triage", None, None),
    5: ("task", "completed", T3, T2),
    6: ("container", "container", T3, None),
    7: ("task", "active", T3, T3),
    8: ("task", "ready", T4, T4),
    9: ("task", "triage", None, None),
    10: ("task", "cancelled", None, None),
    11: ("task", "cancelled", T2, None),
    12: ("task", "completed", T0, T0),
    13: ("container", "triage", None, None),
    14: ("task", "blocked", T2, T2),
    15: ("container", "container", T2, None),
    16: ("container", "container", T3, None),
    17: ("task", "active", T3, T3),
    18: ("container", "container", T1, None),
    19: ("task", "completed", T4, T4),
    20: ("task", "triage", None, None),
    21: ("task", "review", T3, T3),
}

#: A workflow someone shaped differently, key, name and category in position order.
OTHER_STATES = (
    ("inbox", "Inbox", "backlog"),
    ("next", "Next", "queued"),
    ("doing", "Doing", "active"),
    ("check", "Check", "review"),
    ("shipped", "Shipped", "completed"),
    ("stuck", "Stuck", "blocked"),
    ("dropped", "Dropped", "cancelled"),
)


def _step(text: str, holder: str) -> dict:
    """A checklist step as 2.9 wrote it, its id a UUID of its own."""

    return {
        "claimed_by": holder,
        "done": False,
        "done_by": "",
        "id": str(uuid.uuid4()),
        "text": text,
    }


def populate(conn: sqlite3.Connection) -> dict[str, str]:
    """The rows of the store, as 2.9 wrote them; the ids by reference."""

    conn.row_factory = sqlite3.Row
    schema9.populate(conn)
    space = schema9.old_space(conn, project_id="work-model", name="Work model", key="WM")
    ids = {f"WM-{number}": f"00000000-0000-4000-8000-{number:012d}" for number in ITEMS}
    for number, (kind, state, parent, holder, step, labels, history) in ITEMS.items():
        identity = ids[f"WM-{number}"]
        checklist = [_step(step, holder or "agent-b")] if step else []
        conn.execute(
            "INSERT INTO work_items(work_item_id,planning_space_id,number,workflow_id,state_id,"
            "kind,parent_id,claim_ref,title,checklist,labels,position,revision,created_at,"
            "updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)",
            (
                identity,
                space["planning_space_id"],
                number,
                space["workflow_id"],
                space["states"][state],
                kind,
                ids[f"WM-{parent}"] if parent else None,
                holder,
                f"Searchable item {number} about migration",
                json.dumps(checklist, sort_keys=True, separators=(",", ":")),
                json.dumps(labels),
                float(number),
                T0,
                T0,
            ),
        )
        for action, detail, at in history:
            conn.execute(
                "INSERT INTO work_item_events(work_item_id,action,detail,author,created_at)"
                " VALUES(?,?,?,'agent',?)",
                (identity, action, detail, at),
            )
    conn.execute(
        "UPDATE planning_spaces SET next_number = 22 WHERE planning_space_id = ?",
        (space["planning_space_id"],),
    )
    other = _other_space(conn)
    for number, (state, history) in enumerate(
        (
            ("inbox", [("created", "inbox", T1)]),
            ("next", [("created", "inbox", T1), ("transitioned", "next", T2)]),
        ),
        start=1,
    ):
        identity = f"00000000-0000-4000-9000-{number:012d}"
        ids[f"ALT-{number}"] = identity
        conn.execute(
            "INSERT INTO work_items(work_item_id,planning_space_id,number,workflow_id,state_id,"
            "title,position,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (
                identity,
                other["planning_space_id"],
                number,
                other["workflow_id"],
                other["states"][state],
                f"Other item {number}",
                float(number),
                T0,
                T0,
            ),
        )
        for action, detail, at in history:
            conn.execute(
                "INSERT INTO work_item_events(work_item_id,action,detail,author,created_at)"
                " VALUES(?,?,?,'agent',?)",
                (identity, action, detail, at),
            )
    digest = hashlib.sha256(PICTURE).hexdigest()
    conn.execute(
        "INSERT INTO work_item_images(work_item_id,sha256,media_type,size) VALUES(?,?,?,?)",
        (ids["WM-1"], digest, "image/png", len(PICTURE)),
    )
    ids["space"] = str(space["planning_space_id"])
    ids["workflow"] = str(space["workflow_id"])
    ids["backlog"] = str(space["states"]["backlog"])
    ids["other_workflow"] = str(other["workflow_id"])
    return ids


def _other_space(conn: sqlite3.Connection) -> dict:
    space, workflow = "other-space", "other-workflow"
    states = {key: f"other-{key}" for key, _, _ in OTHER_STATES}
    conn.execute(
        "INSERT INTO planning_spaces(planning_space_id,project_id,name,key) VALUES(?,?,?,?)",
        (space, "other", "Other", "ALT"),
    )
    conn.execute(
        "INSERT INTO workflows(workflow_id,planning_space_id,name,initial_state_id)"
        " VALUES(?,?,'Shaped',?)",
        (workflow, space, states["inbox"]),
    )
    for position, (key, name, category) in enumerate(OTHER_STATES):
        conn.execute(
            "INSERT INTO workflow_states(state_id,workflow_id,key,name,category,position,"
            "is_terminal) VALUES(?,?,?,?,?,?,?)",
            (
                states[key],
                workflow,
                key,
                name,
                category,
                position,
                int(key in ("shipped", "dropped")),
            ),
        )
    conn.executemany(
        "INSERT INTO workflow_transitions(workflow_id,from_state_id,to_state_id) VALUES(?,?,?)",
        [(workflow, a, b) for a in states.values() for b in states.values() if a != b],
    )
    conn.execute("UPDATE planning_spaces SET next_number = 3 WHERE planning_space_id = ?", (space,))
    return {"planning_space_id": space, "workflow_id": workflow, "states": states}


#: The owner's names for two quota accounts as a 2.9 build at 17 wrote them, keyed by
#: organization: the key, the name, when it was given.
QUOTA_NAMES = [
    ("org-1", "Main account", "2026-08-01T09:00:00.000Z"),
    ("org-2", "Second account", "2026-08-02T10:30:00.000Z"),
]


def build(path: str, schema: int = 17) -> dict[str, str]:
    """A populated store as 2.9 leaves it, its picture beside it; the ids by reference.

    At 17 as a 2.9 build before schema 18 left it, its quota names keyed by
    organization; at 18 as 2.9.0 leaves it, the same store carried on by that release's
    step."""

    schema17.build_2_9(path)
    conn = sqlite3.connect(path)
    try:
        ids = populate(conn)
        conn.executemany(
            "INSERT INTO quota_account_names(organization, name, updated_at) VALUES (?,?,?)",
            QUOTA_NAMES,
        )
        with schema17.words_as_2_9():
            words.bring_current(conn)
        conn.commit()
    finally:
        conn.close()
    if schema == 18:
        schema17.raise_to_18(path)
    folder = planning_images.directory_beside(path)
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, planning_images.MARKER), "w", encoding="utf-8") as handle:
        handle.write(DATA_SCOPE)
    with open(os.path.join(folder, hashlib.sha256(PICTURE).hexdigest()), "wb") as handle:
        handle.write(PICTURE)
    return ids


#: The store `build` wrote at each schema, once in a process, and its ids; `built` copies it.
_BUILT: dict[int, tuple[str, dict[str, str]]] = {}


def built(path: str, schema: int = 17) -> dict[str, str]:
    """`build`'s store at `path`, its picture beside it, as a copy of the one `build`
    wrote first in this process: a store of the test's own, with the same rows. The
    template goes when the module that asked for it ends."""

    if schema not in _BUILT:
        directory = tempfile.mkdtemp()
        try:
            source = os.path.join(directory, "valkama.sqlite3")
            _BUILT[schema] = (source, build(source, schema))
        except BaseException:
            shutil.rmtree(directory, ignore_errors=True)
            raise
        unittest.addModuleCleanup(_forget, schema, directory)
    source, ids = _BUILT[schema]
    shutil.copyfile(source, path)
    # The store is in WAL mode: a close that could not checkpoint leaves rows in the log.
    if os.path.exists(f"{source}-wal"):
        shutil.copyfile(f"{source}-wal", f"{path}-wal")
    shutil.copytree(
        planning_images.directory_beside(source),
        planning_images.directory_beside(path),
        dirs_exist_ok=True,
    )
    return dict(ids)


def _forget(schema: int, directory: str) -> None:
    del _BUILT[schema]
    shutil.rmtree(directory, ignore_errors=True)


#: The store identity `schema17.build_2_9` writes, and the project of each space it holds.
DATA_SCOPE = "00000000-0000-4000-8000-000000000029"
SPACE_PROJECTS = {"KEEP": "kept", "WM": "work-model", "ALT": "other"}


def registry(
    case: unittest.TestCase,
    directory: str,
    bound: dict[str, str] | None = None,
    unbound: tuple[str, ...] = (),
    raw: bytes | None = None,
) -> str:
    """A registry of format 4 in a directory of its own, which `LOCALAPPDATA` names for
    the rest of the test: each project in `bound` bound to its space, by key, those in
    `unbound` to none. `raw` writes those bytes instead."""

    folder = registry_file(directory, bound, unbound, raw)
    patcher = mock.patch.dict(os.environ, {"LOCALAPPDATA": folder})
    patcher.start()
    case.addCleanup(patcher.stop)
    return folder


def registry_file(
    directory: str,
    bound: dict[str, str] | None = None,
    unbound: tuple[str, ...] = (),
    raw: bytes | None = None,
) -> str:
    """The registry `registry` writes, written alone; the folder `LOCALAPPDATA` is to name."""

    folder = os.path.join(directory, "localappdata")
    os.makedirs(os.path.join(folder, "Valkama"), exist_ok=True)
    entries = [
        {
            "project_id": project,
            "display_name": project.title(),
            "canonical_root": os.path.join(directory, "roots", project),
            "planning_binding": planning_space_entity(
                {"data_scope_id": DATA_SCOPE, "space_key": key}
            ),
        }
        for key, project in sorted((SPACE_PROJECTS if bound is None else bound).items())
    ] + [
        {
            "project_id": project,
            "display_name": project.title(),
            "canonical_root": os.path.join(directory, "roots", project),
            "planning_binding": None,
        }
        for project in unbound
    ]
    with open(os.path.join(folder, "Valkama", "projects.json"), "wb") as handle:
        handle.write(registry_fixtures.registry_bytes(entries) if raw is None else raw)
    return folder


def items_digest(path: str) -> str:
    """The contract's fingerprint of a store's items, read here from its rows: SHA-256
    of every item id, sorted, one a line."""

    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        identities = sorted(
            str(row[0]) for row in conn.execute("SELECT work_item_id FROM work_items")
        )
    finally:
        conn.close()
    return hashlib.sha256("".join(f"{value}\n" for value in identities).encode()).hexdigest()


def item_projects_file(
    store_path: str,
    directory: str,
    items: dict | None = None,
    labels: dict | None = None,
    **overrides: object,
) -> str:
    """The file `projects map-items` writes, written out here: by default it names no
    project, so every task takes its space's."""

    document = {
        "data_scope_id": DATA_SCOPE,
        "format": "valkama-item-projects",
        "items": items or {},
        "items_digest": items_digest(store_path),
        "labels": labels or {},
        "version": 1,
        **overrides,
    }
    path = os.path.join(directory, "item-projects.json")
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(document, handle, sort_keys=True)
    return path


def identity(path: str) -> tuple[int, str]:
    """The store's schema number and what it logically holds."""

    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        return int(
            conn.execute("PRAGMA user_version").fetchone()[0]
        ), store_backups.logical_identity(conn)
    finally:
        conn.close()


def listed(directory: str) -> list[str]:
    """The directory without SQLite's own journal files, which a reader of a store in
    WAL mode leaves beside it and which hold none of its rows."""

    return sorted(name for name in os.listdir(directory) if not name.endswith(("-wal", "-shm")))


def file_digest(path: str) -> str:
    with open(path, "rb") as handle:
        return hashlib.sha256(handle.read()).hexdigest()


class StoreCase(unittest.TestCase):
    """A 2.9 store of its own in a temporary directory, at `SCHEMA`."""

    #: 17, as a 2.9 build before schema 18 left the store, or 18, as 2.9.0 leaves it.
    SCHEMA = 17

    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.directory.cleanup)
        self.path = os.path.join(self.directory.name, "valkama.sqlite3")
        self.ids = built(self.path, self.SCHEMA)
        registry(self, self.directory.name)
        self.file = item_projects_file(self.path, self.directory.name)

    def read(self, sql: str, parameters: tuple = ()) -> list[sqlite3.Row]:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        try:
            return conn.execute(sql, parameters).fetchall()
        finally:
            conn.close()

    def item(self, reference: str) -> sqlite3.Row:
        return self.read(
            "SELECT w.*, s.key AS state_key, s.category FROM work_items w"
            " JOIN workflow_states s ON s.state_id = w.state_id WHERE w.work_item_id = ?",
            (self.ids[reference],),
        )[0]

    def events(self, reference: str, *actions: str) -> list[tuple[str, str, str]]:
        return [
            (str(row[0]), str(row[1]), str(row[2]))
            for row in self.read(
                "SELECT action, detail, author FROM work_item_events WHERE work_item_id = ?"
                f" AND action IN ({','.join('?' * len(actions))}) ORDER BY id",
                (self.ids[reference], *actions),
            )
        ]

    def migrate(self) -> dict:
        return store.migrate_work_model(self.path, item_projects=self.file)


def relocated(value: Any, old: str, new: str) -> Any:
    """`value`, a report, with every text that names the directory `old` naming `new`."""

    if isinstance(value, str):
        return value.replace(old, new)
    if isinstance(value, dict):
        return {key: relocated(each, old, new) for key, each in value.items()}
    if isinstance(value, (list, tuple)):
        return type(value)(relocated(each, old, new) for each in value)
    return value


class MigratedStoreTests(StoreCase):
    """One migration of the populated store, read back step by step.

    The class builds and migrates the store once, in a directory of its own; each test
    reads a copy of that whole directory, the recovery point and the registry among it,
    and the report with every path in it naming the copy: what the same migration run
    in the test's own directory leaves, and no test sees another's writes."""

    migrated: tuple[str, dict[str, str], dict]

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        template = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(template.cleanup)
        path = os.path.join(template.name, "valkama.sqlite3")
        ids = build(path, cls.SCHEMA)
        folder = registry_file(template.name)
        file = item_projects_file(path, template.name)
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": folder}):
            report = store.migrate_work_model(path, item_projects=file)
        cls.migrated = (template.name, ids, report)

    def setUp(self) -> None:
        template, ids, report = self.migrated
        self.directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.directory.cleanup)
        shutil.copytree(template, self.directory.name, dirs_exist_ok=True)
        self.path = os.path.join(self.directory.name, "valkama.sqlite3")
        self.ids = dict(ids)
        registry(self, self.directory.name)
        self.file = os.path.join(self.directory.name, "item-projects.json")
        self.report = relocated(report, template, self.directory.name)

    def test_the_run_is_reported_and_every_postcondition_holds(self) -> None:
        self.assertEqual("migrated", self.report["status"])
        self.assertEqual(
            {"from": self.SCHEMA, "to": store.STORE_SCHEMA_VERSION}, self.report["schema"]
        )
        self.assertEqual(STEP_NAMES, [step["name"] for step in self.report["steps"]])
        # Schema 18's step is taken on a store at 17 alone.
        [quota_names] = [step for step in self.report["steps"] if step["name"] == "quota-names"]
        self.assertEqual(self.SCHEMA == 17, quota_names["needed"])
        self.assertEqual(
            [(name, True) for name in POSTCONDITION_NAMES],
            [(entry["name"], entry["passed"]) for entry in self.report["postconditions"]],
        )
        phases = [phase["name"] for phase in self.report["phases"]]
        for name in (
            "recovery_point",
            "recovery_point.source_identity",
            "recovery_point.vacuum_into",
            "recovery_point.snapshot_identity",
            "commit",
            "bring_current",
            "total",
        ):
            self.assertIn(name, phases)
        for entry in self.report["steps"] + self.report["postconditions"]:
            self.assertGreaterEqual(entry["seconds"], 0)
        self.assertTrue(self.report["environment"]["sqlite"])
        json.dumps(self.report)

    def test_the_store_opens_at_the_new_schema_afterwards(self) -> None:
        self.assertEqual(store.STORE_SCHEMA_VERSION, identity(self.path)[0])
        conn = store.connect(self.path)
        conn.close()

    def test_the_recovery_point_holds_the_store_as_it_was_with_its_picture(self) -> None:
        point = self.report["recovery_point"]
        self.assertIn("-pre3.0-", os.path.basename(point))
        self.assertEqual(os.path.join(self.directory.name, "backups"), os.path.dirname(point))
        digest = hashlib.sha256(PICTURE).hexdigest()
        self.assertTrue(os.path.isfile(os.path.join(store_backups.images_beside(point), digest)))
        marker = os.path.join(store_backups.images_beside(point), planning_images.MARKER)
        with open(marker, encoding="utf-8") as handle:
            self.assertEqual(DATA_SCOPE, handle.read())
        # Restored as the store upgrades guide says: the copy in the store's place opens as
        # the store 2.9 left, which this build refuses until the migration runs again.
        restored = os.path.join(self.directory.name, "restored", "valkama.sqlite3")
        os.makedirs(os.path.dirname(restored))
        shutil.copyfile(point, restored)
        self.assertEqual(self.SCHEMA, identity(restored)[0])
        self.assertEqual("2.9", store.store_generation(restored))
        with self.assertRaises(store.WorkModelMigrationRequiredError):
            store.connect(restored)
        # The names as the store held them: keyed by organization at 17, by account at 18.
        key = "organization" if self.SCHEMA == 17 else "account"
        held = sqlite3.connect(f"file:{restored}?mode=ro", uri=True)
        try:
            self.assertEqual(
                QUOTA_NAMES,
                held.execute(
                    f"SELECT {key}, name, updated_at FROM quota_account_names ORDER BY 1"
                ).fetchall(),
            )
        finally:
            held.close()

    def test_the_quota_names_keep_their_keys_under_account(self) -> None:
        self.assertEqual(
            QUOTA_NAMES,
            [
                tuple(row)
                for row in self.read(
                    "SELECT account, name, updated_at FROM quota_account_names ORDER BY 1"
                )
            ],
        )
        # The renamed key keeps its bound, declared as a fresh store declares it.
        fresh = os.path.join(self.directory.name, "fresh", "valkama.sqlite3")
        os.makedirs(os.path.dirname(fresh))
        store.connect(fresh).close()

        def definition(path: str) -> str:
            conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
            try:
                sql = conn.execute(
                    "SELECT sql FROM sqlite_master WHERE name = 'quota_account_names'"
                ).fetchone()[0]
            finally:
                conn.close()
            text = re.sub(r"\s+", " ", str(sql).replace('"', "")).strip()
            return text.replace(" IF NOT EXISTS ", " ")

        self.assertEqual(definition(fresh), definition(self.path))

    def test_the_usage_columns_since_2_9_are_appended_last_in_their_order(self) -> None:
        """A 2.9 store's runs have no `parent_seconds`, `background_seconds`, `parent_run_id`
        or `launch_call_id`: the step appends exactly those, after every column the store
        had, as a fresh store declares them, and `fresh-shape` holds the table to that
        declaration."""

        [step] = [step for step in self.report["steps"] if step["name"] == "usage-columns"]
        appended = [
            "usage_runs.parent_seconds",
            "usage_runs.background_seconds",
            "usage_runs.parent_run_id",
            "usage_runs.launch_call_id",
        ]
        self.assertEqual((True, {"columns": appended}), (step["needed"], step["result"]))
        columns = [str(row[1]) for row in self.read("PRAGMA table_info(usage_runs)")]
        self.assertEqual(
            [
                "priced_with",
                "parent_seconds",
                "background_seconds",
                "parent_run_id",
                "launch_call_id",
            ],
            columns[-5:],
        )

    def test_the_timeline_s_tracks_are_created_empty(self) -> None:
        """A 2.9 store reaches this schema with both tracks and empty holding intervals, as a
        fresh store declares them: reading the runs again fills them. The watches start empty."""

        [step] = [step for step in self.report["steps"] if step["name"] == "usage-timeline"]
        tables = ["usage_run_states", "usage_run_calls"]
        self.assertEqual((True, {"tables": tables}), (step["needed"], step["result"]))
        [holds] = [step for step in self.report["steps"] if step["name"] == "usage-holds"]
        self.assertEqual(
            (True, {"tables": ["usage_run_call_holds"]}), (holds["needed"], holds["result"])
        )
        self.assertEqual([(37,)], [tuple(row) for row in self.read("PRAGMA user_version")])
        tables += [
            "usage_run_call_holds",
            "work_item_watches",
            "work_item_check_receipts",
            "work_item_description_versions",
            "watch_runner",
            "registered_checks",
            "work_item_return_outcomes",
            "work_item_estimates",
        ]
        for table in tables:
            self.assertEqual(
                [(0,)], [tuple(row) for row in self.read(f"SELECT COUNT(*) FROM {table}")]
            )

    def test_states_gives_the_default_workflow_the_eight_categories_and_the_service_state(
        self,
    ) -> None:
        states = [
            tuple(row)
            for row in self.read(
                "SELECT key, name, category, position, is_terminal FROM workflow_states"
                " WHERE workflow_id = ? ORDER BY position",
                (self.ids["workflow"],),
            )
        ]
        self.assertEqual(
            [
                ("triage", "Triage", "triage", 0, 0),
                ("deferred", "Deferred", "deferred", 1, 0),
                ("ready", "Ready", "ready", 2, 0),
                ("dev", "Dev", "active", 3, 0),
                ("review", "Review", "review", 4, 0),
                ("done", "Done", "completed", 5, 1),
                ("blocked", "Blocked", "blocked", 6, 0),
                ("cancelled", "Cancelled", "cancelled", 7, 1),
                ("container", "Accepted", "container", 8, 0),
            ],
            states,
        )
        moves = self.read(
            "SELECT COUNT(*) FROM workflow_transitions WHERE workflow_id = ?",
            (self.ids["workflow"],),
        )[0][0]
        self.assertEqual(72, moves)
        initial = self.read(
            "SELECT initial_state_id FROM workflows WHERE workflow_id = ?", (self.ids["workflow"],)
        )[0][0]
        self.assertEqual(self.ids["backlog"], initial)

    def test_states_keeps_the_keys_of_a_workflow_shaped_differently(self) -> None:
        states = [
            tuple(row)
            for row in self.read(
                "SELECT key, category FROM workflow_states WHERE workflow_id = ? ORDER BY position",
                (self.ids["other_workflow"],),
            )
        ]
        self.assertEqual(
            [
                ("inbox", "triage"),
                ("deferred", "deferred"),
                ("next", "ready"),
                ("doing", "active"),
                ("check", "review"),
                ("shipped", "completed"),
                ("stuck", "blocked"),
                ("dropped", "cancelled"),
                ("container", "container"),
            ],
            states,
        )

    def test_history_renames_a_key_only_where_a_key_stands(self) -> None:
        self.assertEqual(
            [
                ("created", "triage", "agent"),
                ("transitioned", "ready: moved backlog -> todo", "agent"),
            ],
            self.events("WM-2", "created", "transitioned"),
        )
        self.assertEqual(
            [
                ("created", "triage", "agent"),
                ("transitioned", "ready", "agent"),
                ("transitioned", "ready -> triage", "agent"),
            ],
            self.events("WM-9", "created", "transitioned"),
        )
        self.assertEqual(
            [("created", "inbox", "agent"), ("transitioned", "next", "agent")],
            self.events("ALT-2", "created", "transitioned"),
        )

    def test_items_gives_each_item_its_kind_acceptance_and_start(self) -> None:
        for number, (kind, category, accepted_at, started_at) in EXPECTED.items():
            with self.subTest(item=number):
                row = self.item(f"WM-{number}")
                self.assertEqual(
                    (kind, category, "migrated" if accepted_at else None, accepted_at, started_at),
                    (
                        row["kind"],
                        row["category"],
                        row["acceptance"],
                        row["accepted_at"],
                        row["started_at"],
                    ),
                )
        self.assertNotIn("owner_ref", self.item("WM-1").keys())
        self.assertEqual(["ui", "bug"], json.loads(self.item("WM-6")["labels"]))
        self.assertEqual([], json.loads(self.item("WM-1")["labels"]))
        other = self.item("ALT-2")
        self.assertEqual(
            ("ready", "migrated", T2),
            (other["category"], other["acceptance"], other["accepted_at"]),
        )
        self.assertIsNone(self.item("ALT-1")["acceptance"])

    def test_items_drops_the_order_set_by_hand_and_indexes_a_state_without_it(self) -> None:
        fresh = os.path.join(self.directory.name, "fresh", "valkama.sqlite3")
        os.makedirs(os.path.dirname(fresh))
        store.connect(fresh).close()
        for path in (self.path, fresh):
            with self.subTest(store=os.path.basename(os.path.dirname(path))):
                conn = sqlite3.connect(path)
                try:
                    columns = {str(row[1]) for row in conn.execute("PRAGMA table_info(work_items)")}
                    indexed = [
                        str(row[2]) for row in conn.execute("PRAGMA index_info(work_items_state)")
                    ]
                finally:
                    conn.close()
                self.assertNotIn("position", columns)
                self.assertEqual(["planning_space_id", "state_id"], indexed)
        [items] = [step for step in self.report["steps"] if step["name"] == "items"]
        self.assertIn("work_items_state", items["result"]["indexes_and_triggers_recreated"])

    def test_containers_releases_every_container_and_opens_the_accepted_ones(self) -> None:
        first = self.item("WM-1")
        self.assertEqual(("", None), (first["claim_ref"], first["claim_call_id"]))
        self.assertEqual("", json.loads(first["checklist"])[0]["claimed_by"])
        author = migration.AUTHOR
        self.assertEqual(
            [
                ("released", "agent-a", author),
                ("checklist_released", "Plan it", author),
                ("opened", "3.0 migration", author),
            ],
            self.events("WM-1", "released", "checklist_released", "opened"),
        )
        self.assertEqual(
            [("released", "stale-e3", author)], self.events("WM-3", "released", "opened")
        )
        for number in (6, 15, 16, 18):
            self.assertEqual(
                [("opened", "3.0 migration", author)], self.events(f"WM-{number}", "opened")
            )
        self.assertEqual([], self.events("WM-13", "opened", "accepted"))
        accepted = self.read("SELECT COUNT(*) FROM work_item_events WHERE action = 'accepted'")
        self.assertEqual(0, accepted[0][0])

    def test_task_holders_leaves_holders_only_on_work_and_readies_a_task_nobody_holds(self) -> None:
        author = migration.AUTHOR
        self.assertEqual("", self.item("WM-5")["claim_ref"])
        self.assertEqual([("released", "stale-t5", author)], self.events("WM-5", "released"))
        self.assertEqual([("released", "stale-t21", author)], self.events("WM-21", "released"))
        for reference, holder in (("WM-7", "agent-c"), ("WM-14", "agent-d"), ("WM-17", "agent-e")):
            self.assertEqual(holder, self.item(reference)["claim_ref"])
        self.assertEqual(
            [("transitioned", "dev", "agent"), ("transitioned", "ready: 3.0 migration", author)],
            self.events("WM-8", "transitioned"),
        )
        self.assertEqual("ready", self.item("WM-8")["state_key"])

    def test_children_left_takes_the_open_children_out_of_a_closed_container(self) -> None:
        author = migration.AUTHOR
        for reference in ("WM-4", "WM-20"):
            row = self.item(reference)
            self.assertEqual(
                (None, "triage", None), (row["parent_id"], row["state_key"], row["acceptance"])
            )
        self.assertEqual(self.ids["WM-3"], self.item("WM-5")["parent_id"])
        self.assertEqual(
            [
                ("child_left", "WM-20: closed before 3.0", author),
                ("child_left", "WM-4: closed before 3.0", author),
            ],
            sorted(self.events("WM-3", "child_left")),
        )
        self.assertEqual(
            [("transitioned", "triage: 3.0 migration", author)],
            self.events("WM-20", "transitioned"),
        )
        self.assertEqual(
            [("checklist_released", "Look", author)], self.events("WM-4", "checklist_released")
        )
        moved = self.report["postconditions"][14]["detail"]["taken_out_of_closed_containers"]
        self.assertEqual(
            [{"reference": "WM-20", "from": "WM-3"}, {"reference": "WM-4", "from": "WM-3"}], moved
        )

    def test_checks_makes_the_store_keep_each_kind_in_its_states(self) -> None:
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        service = conn.execute(
            "SELECT state_id FROM workflow_states WHERE workflow_id = ? AND key = 'container'",
            (self.ids["workflow"],),
        ).fetchone()[0]
        with self.assertRaisesRegex(sqlite3.IntegrityError, "service state"):
            conn.execute(
                "UPDATE work_items SET state_id = ? WHERE work_item_id = ?",
                (service, self.ids["WM-9"]),
            )
        conn.rollback()

    def test_addressee_lets_a_request_name_a_session_and_leaves_each_one_asking_the_owner(
        self,
    ) -> None:
        columns = [row[1] for row in self.read("PRAGMA table_info(work_item_requests)")]
        self.assertEqual(
            ["addressee", "purpose", "action_id"],
            columns[-6:-3],
            "in the order a fresh store declares them",
        )
        [index] = self.read(
            "SELECT sql FROM sqlite_master WHERE name = 'work_item_requests_addressee'"
        )
        self.assertIn("(addressee, status) WHERE addressee IS NOT NULL", index[0])
        self.assertEqual(
            [("kept-request", None)],
            [
                tuple(row)
                for row in self.read("SELECT request_id, addressee FROM work_item_requests")
            ],
        )
        [step] = [step for step in self.report["steps"] if step["name"] == "addressee"]
        self.assertEqual((True, {"column_added": True}), (step["needed"], step["result"]))
        [entry] = [
            entry for entry in self.report["postconditions"] if entry["name"] == "requests-asked"
        ]
        self.assertEqual({"requests": 1}, entry["detail"])

    def test_waiting_words_creates_the_waiting_words_empty_and_shaped_as_a_fresh_store(
        self,
    ) -> None:
        names = {
            str(row[0])
            for row in self.read(
                "SELECT name FROM sqlite_master WHERE tbl_name = 'work_item_waiting_notices'"
            )
        }
        self.assertLessEqual(
            {
                "work_item_waiting_notices",
                "work_item_waiting_notices_open",
                "work_item_waiting_notices_delivered",
            },
            names,
        )
        [(rows,)] = self.read("SELECT COUNT(*) FROM work_item_waiting_notices")
        self.assertEqual(0, rows, "nothing waits from before 3.0")
        [step] = [step for step in self.report["steps"] if step["name"] == "waiting-words"]
        self.assertEqual((True, {"table_created": True}), (step["needed"], step["result"]))
        details = {
            entry["name"]: entry["detail"]
            for entry in self.report["postconditions"]
            if entry["name"] in ("no-old-waiting", "request-shapes", "fresh-tables")
        }
        self.assertEqual(
            {
                "no-old-waiting": {"rows": 0},
                "request-shapes": {
                    "refused": ["scope 'other'", "delivered_call without delivered_at"]
                },
                "fresh-tables": {
                    "added": [
                        "agent_decisions",
                        "analytics_tunnel_reads",
                        "label_settings",
                        "participation_settings",
                        "pending_actions",
                        "registered_checks",
                        "triage_marks",
                        "watch_runner",
                        "work_item_check_receipts",
                        "work_item_deferrals",
                        "work_item_description_versions",
                        "work_item_estimates",
                        "work_item_return_outcomes",
                        "work_item_waiting_notices",
                        "work_item_watches",
                    ]
                },
            },
            details,
        )

    def test_commits_creates_the_commit_tables_empty_and_shaped_as_a_fresh_store(self) -> None:
        names = {
            (str(row[0]), str(row[1]))
            for row in self.read(
                "SELECT type, name FROM sqlite_master"
                " WHERE tbl_name IN ('commits', 'work_item_commits')"
            )
        }
        self.assertLessEqual(
            {
                ("table", "commits"),
                ("index", "commits_pair"),
                ("index", "commits_session"),
                ("table", "work_item_commits"),
                ("index", "work_item_commits_by_commit"),
            },
            names,
        )
        [step] = [step for step in self.report["steps"] if step["name"] == "commits"]
        self.assertEqual(
            (True, {"tables_created": ["commits", "work_item_commits"]}),
            (step["needed"], step["result"]),
        )
        details = {entry["name"]: entry["detail"] for entry in self.report["postconditions"]}
        # `fresh-shape` compared their shape with a fresh store's and probed the hash CHECK;
        # `row-counts` counts both, at nothing, and `fresh-tables` leaves them to it.
        self.assertEqual(0, details["row-counts"]["tables"]["commits"])
        self.assertEqual(0, details["row-counts"]["tables"]["work_item_commits"])
        self.assertNotIn("commits", details["fresh-tables"]["added"])

    def test_the_refs_are_rebuilt_to_take_no_commit_as_a_fresh_store(self) -> None:
        [step] = [step for step in self.report["steps"] if step["name"] == "refs-without-commits"]
        self.assertTrue(step["needed"])
        self.assertEqual(
            (["commit", "memory", "session", "url"], ["memory", "session", "url"]),
            (step["result"]["kinds_before"], step["result"]["kinds"]),
        )
        details = {entry["name"]: entry["detail"] for entry in self.report["postconditions"]}
        self.assertEqual(
            {"commit_refs_left": 0, "kinds": ["memory", "session", "url"]},
            details["no-commit-refs"],
        )
        conn = sqlite3.connect(self.path)
        try:
            with self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK constraint failed"):
                conn.execute(
                    "INSERT INTO work_item_refs(work_item_id, kind, value) VALUES(?, 'commit', ?)",
                    (self.ids["WM-1"], "abcdef0"),
                )
        finally:
            conn.close()

    def test_confirmations_gives_a_row_to_each_goal_or_stage_awaiting_confirmation(self) -> None:
        """Every child of WM-18 is done: it awaits, since the migration, with no call."""

        rows = self.read(
            "SELECT work_item_id, since, call_id, request_id, left_at FROM work_item_confirmations"
        )
        self.assertEqual(
            [(self.ids["WM-18"], None, None, None)],
            [(row[0], row[2], row[3], row[4]) for row in rows],
        )
        # The moment every record of the migration carries.
        [(moment,)] = self.read(
            "SELECT DISTINCT created_at FROM work_item_events WHERE author = ?",
            (migration.AUTHOR,),
        )
        self.assertEqual(moment, rows[0][1])
        self.assertEqual([], self.events("WM-18", "awaiting_confirmation"), "no event, no call")
        [follows] = self.read("SELECT COUNT(*) FROM work_item_subscriptions")
        self.assertEqual(0, follows[0], "no session follows it")
        steps = {step["name"]: step for step in self.report["steps"]}
        self.assertEqual(
            (True, {"table_created": True, "awaiting": ["WM-18"]}),
            (steps["confirmations"]["needed"], steps["confirmations"]["result"]),
        )
        [post_awaiting_rows] = [
            entry for entry in self.report["postconditions"] if entry["name"] == "awaiting-rows"
        ]
        self.assertEqual({"rows": 1}, post_awaiting_rows["detail"])
        [post_fresh_tables] = [
            entry for entry in self.report["postconditions"] if entry["name"] == "fresh-tables"
        ]
        self.assertNotIn("work_item_confirmations", post_fresh_tables["detail"]["added"])

    def test_known_exceptions_lists_each_known_exception_a_person_reads_after_the_migration(
        self,
    ) -> None:
        """The children taken out of the closed WM-3, the one task left in review and the
        one goal awaiting confirmation, WM-18, whose children are all done."""

        [post_known_exceptions] = [
            entry for entry in self.report["postconditions"] if entry["name"] == "known-exceptions"
        ]
        self.assertEqual(
            {
                "taken_out_of_closed_containers": [
                    {"reference": "WM-20", "from": "WM-3"},
                    {"reference": "WM-4", "from": "WM-3"},
                ],
                "tasks_left_in_review": ["WM-21"],
                "awaiting_confirmation": ["WM-18"],
            },
            post_known_exceptions["detail"],
        )

    def test_item_projects_gives_every_task_its_space_project_and_shapes_the_table_as_a_fresh_one(
        self,
    ) -> None:
        tasks = [number for number, expected in EXPECTED.items() if expected[0] == "task"]
        step = next(entry for entry in self.report["steps"] if entry["name"] == "item-projects")
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        held = {
            (str(row[0]), str(row[1]), str(row[2]))
            for row in conn.execute(
                "SELECT work_item_id, project_id, source FROM work_item_projects"
            )
        }
        # Nothing in the file names a project, so each task takes its space's former
        # one; a container none.
        expected = {(self.ids[f"WM-{number}"], "work-model", "migrated") for number in tasks}
        expected |= {(self.ids[f"ALT-{number}"], "other", "migrated") for number in (1, 2)}
        self.assertEqual(expected, {row for row in held if row[1] != "kept"})
        self.assertEqual({"migrated"}, {row[2] for row in held})
        self.assertEqual({"rows": len(held), "migrated": len(held)}, step["result"])
        conn.execute(
            "INSERT INTO work_item_projects(work_item_id, project_id, source) VALUES(?,?,?)",
            (self.ids["WM-9"], "valkama", "named"),
        )
        # A project gained marks the item for the word index, as in a fresh store.
        self.assertEqual(
            (1,),
            conn.execute(
                "SELECT stale FROM work_item_search_rows WHERE work_item_id = ?",
                (self.ids["WM-9"],),
            ).fetchone()[:],
        )
        with self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK"):
            conn.execute(
                "INSERT INTO work_item_projects(work_item_id, project_id, source) VALUES(?,?,?)",
                (self.ids["WM-9"], "other", "label"),
            )
        conn.rollback()

    def test_spaces_takes_the_project_off_each_space_and_keeps_the_rest_as_it_was(self) -> None:
        columns = "planning_space_id, key, name, provider_kind, next_number, created_at, updated_at"
        point = self.report["recovery_point"]
        with contextlib.closing(sqlite3.connect(point)) as before:
            kept = sorted(
                tuple(row) for row in before.execute(f"SELECT {columns} FROM planning_spaces")
            )
            identity = before.execute(
                "SELECT data_scope_id FROM platform_store_metadata"
            ).fetchone()
        self.assertTrue(kept)
        after = self.read(f"SELECT {columns}, launch_place FROM planning_spaces")
        self.assertEqual(kept, sorted(tuple(row)[:-1] for row in after))
        self.assertEqual({"space"}, {row["launch_place"] for row in after})
        self.assertNotIn(
            "project_id", {row[1] for row in self.read("PRAGMA table_info(planning_spaces)")}
        )
        self.assertEqual(
            tuple(identity),
            tuple(self.read("SELECT data_scope_id FROM platform_store_metadata")[0]),
        )
        step_spaces = next(step for step in self.report["steps"] if step["name"] == "spaces")
        self.assertEqual(len(kept), step_spaces["result"]["spaces"])
        post_store_identity = next(
            entry for entry in self.report["postconditions"] if entry["name"] == "store-identity"
        )
        self.assertEqual(len(kept), post_store_identity["detail"]["spaces"])
        # A name is a space's alone now, as a fresh store holds it.
        with self.assertRaisesRegex(sqlite3.IntegrityError, "UNIQUE"):
            self.read(
                "INSERT INTO planning_spaces(planning_space_id, name, key) VALUES('x', ?, 'ZZ')",
                (kept[0][2],),
            )

    def test_the_derived_states_are_reported(self) -> None:
        derived = self.report["postconditions"][11]["detail"]["derived"]
        # WM-1 waits on a ready task nobody started; WM-6, WM-15 and WM-16 have work
        # started under them; every child of WM-18 is done.
        self.assertEqual({"awaiting_confirmation": 1, "in_progress": 3, "not_started": 1}, derived)

    def test_deferred_items_creates_the_conditions_empty_as_a_fresh_store_has_them(
        self,
    ) -> None:
        """No 2.9 state was deferred: the table comes empty, and its postcondition holds."""

        names = {
            str(row[0])
            for row in self.read(
                "SELECT name FROM sqlite_master WHERE tbl_name = 'work_item_deferrals'"
            )
        }
        self.assertEqual(
            {
                "work_item_deferrals",
                "work_item_deferrals_next_check",
                "work_item_deferrals_until_at",
                "work_item_deferrals_until_item",
                "sqlite_autoindex_work_item_deferrals_1",
            },
            names,
        )
        # A condition may count new comments, alone or with a moment (schema 25).
        self.assertEqual(
            [
                "work_item_id",
                "until_at",
                "until_item_id",
                "until_comments",
                "comments_after",
                "reason",
                "call_id",
                "since",
                "reached_at",
                "condition",
                "params",
                "condition_since",
                "seen",
                "checked_at",
                "next_check_at",
                "check_error",
                "check_error_since",
                "check_failures",
                "then_action",
                "then_call",
                "accepted_basis",
                "accepted_at",
            ],
            [str(row[1]) for row in self.read("PRAGMA table_info(work_item_deferrals)")],
        )
        [(rows,)] = self.read("SELECT COUNT(*) FROM work_item_deferrals")
        self.assertEqual(0, rows)
        [step] = [step for step in self.report["steps"] if step["name"] == "deferred-items"]
        self.assertEqual((True, {"table_created": True}), (step["needed"], step["result"]))
        [found] = [
            entry for entry in self.report["postconditions"] if entry["name"] == "deferred-items"
        ]
        self.assertEqual((True, {"rows": 0, "deferred": 0}), (found["passed"], found["detail"]))

    def test_participation_starts_at_the_default_set(self) -> None:
        """Both tables come empty and declared as a fresh store declares them, and every
        space reads each point and switch at the default set."""

        declared = {
            str(row[0]): str(row[1])
            for row in self.read(
                "SELECT name, tbl_name FROM sqlite_master"
                " WHERE tbl_name IN ('participation_settings', 'label_settings')"
            )
        }
        self.assertEqual(
            {
                "participation_settings": "participation_settings",
                "participation_settings_scope": "participation_settings",
                "label_settings": "label_settings",
                "label_settings_scope": "label_settings",
            },
            declared,
        )
        for table in ("participation_settings", "label_settings"):
            self.assertEqual(0, self.read(f"SELECT COUNT(*) FROM {table}")[0][0], table)
        default = {
            "queue": "on",
            "finding": "human",
            "proposed_goal": "human",
            "task_in_goal": "agent",
            "decision": "human",
            "cancel_outside": "agent",
            "cancel_shared": "human",
            "condition": "human",
            "goal_close": "agent",
            "goal_defer": "agent",
            "triage_reminder": "on",
        }
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        settings = participation.load(conn)
        spaces = [
            str(row[0]) for row in conn.execute("SELECT planning_space_id FROM planning_spaces")
        ]
        self.assertEqual(3, len(spaces))
        for space in spaces:
            self.assertEqual(default, settings.chosen(space), space)
            self.assertEqual("default", participation.set_of(settings.chosen(space)))
        steps = {step["name"]: step for step in self.report["steps"]}
        self.assertEqual(
            (True, {"tables_created": ["participation_settings", "label_settings"]}),
            (steps["participation"]["needed"], steps["participation"]["result"]),
        )
        [found] = [
            entry for entry in self.report["postconditions"] if entry["name"] == "participation"
        ]
        self.assertEqual((True, {"set": "default"}), (found["passed"], found["detail"]))
        # `fresh-shape` held both to a fresh store's declaration, and a second run takes no step.
        held = {
            entry["name"]: (entry["passed"], entry["detail"])
            for entry in self.report["postconditions"]
            if entry["name"] in ("fresh-shape", "second-run")
        }
        self.assertTrue(held["fresh-shape"][0])
        self.assertEqual((True, {"steps_needed_again": []}), held["second-run"])

    def test_agent_decisions_start_empty(self) -> None:
        """The summary comes empty and declared as a fresh store declares it: no decision
        an agent took before the migration is marked."""

        declared = [
            (str(row[0]), str(row[1]))
            for row in self.read(
                "SELECT type, name FROM sqlite_master WHERE tbl_name = 'agent_decisions'"
                " AND sql IS NOT NULL"
            )
        ]
        self.assertEqual([("table", "agent_decisions")], declared)
        self.assertEqual(0, self.read("SELECT COUNT(*) FROM agent_decisions")[0][0])
        steps = {step["name"]: step for step in self.report["steps"]}
        self.assertEqual(
            (True, {"tables_created": ["agent_decisions"]}),
            (steps["agent-decisions"]["needed"], steps["agent-decisions"]["result"]),
        )
        held = {
            entry["name"]: (entry["passed"], entry["detail"])
            for entry in self.report["postconditions"]
            if entry["name"] in ("agent-decisions", "fresh-shape", "second-run")
        }
        self.assertEqual((True, {"rows": 0}), held["agent-decisions"])
        # `fresh-shape` held it to a fresh store's declaration, and a second run takes no step.
        self.assertTrue(held["fresh-shape"][0])
        self.assertEqual((True, {"steps_needed_again": []}), held["second-run"])
        # A mark goes with the event it marks, in the migrated store as in a fresh one.
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        event = conn.execute(
            "SELECT e.id, e.work_item_id FROM work_item_events e"
            " WHERE e.action = 'transitioned' ORDER BY e.id LIMIT 1"
        ).fetchone()
        decisions.mark(conn, int(event[0]), "goal_close", "closed the goal")
        conn.execute("DELETE FROM work_items WHERE work_item_id = ?", (event[1],))
        self.assertEqual(0, conn.execute("SELECT COUNT(*) FROM agent_decisions").fetchone()[0])
        conn.rollback()

    def test_no_request_waits_on_an_action_after_migration(self) -> None:
        """The table of waiting writes comes empty and declared as a fresh store declares
        it; every request the store kept names no action and carries no purpose of the
        owner's participation, and the history holds no dropped action but takes one."""

        declared = {
            str(row[0]): str(row[1])
            for row in self.read(
                "SELECT name, tbl_name FROM sqlite_master WHERE sql IS NOT NULL AND name IN"
                " ('pending_actions', 'pending_actions_open', 'work_item_requests_action')"
            )
        }
        self.assertEqual(
            {
                "pending_actions": "pending_actions",
                "pending_actions_open": "pending_actions",
                "work_item_requests_action": "work_item_requests",
            },
            declared,
        )
        self.assertEqual(0, self.read("SELECT COUNT(*) FROM pending_actions")[0][0])
        self.assertEqual(
            [("kept-request", None, None)],
            [
                tuple(row)
                for row in self.read(
                    "SELECT request_id, action_id, purpose FROM work_item_requests"
                )
            ],
        )
        self.assertEqual(
            0,
            self.read("SELECT COUNT(*) FROM work_item_events WHERE action = 'action_dropped'")[0][
                0
            ],
        )
        steps = {step["name"]: step for step in self.report["steps"]}
        self.assertEqual(
            (
                True,
                {
                    "created": [
                        "pending_actions",
                        "pending_actions_open",
                        "work_item_requests_action",
                    ]
                },
            ),
            (steps["pending-actions"]["needed"], steps["pending-actions"]["result"]),
        )
        held = {
            entry["name"]: (entry["passed"], entry["detail"])
            for entry in self.report["postconditions"]
            if entry["name"] in ("pending-actions", "fresh-shape", "second-run")
        }
        self.assertEqual(
            (True, {"actions": 0, "requests": 0, "dropped": 0}), held["pending-actions"]
        )
        # `fresh-shape` held the table, the requests and the events to a fresh store's declaration,
        # and a second run takes no step.
        self.assertTrue(held["fresh-shape"][0])
        self.assertEqual((True, {"steps_needed_again": []}), held["second-run"])
        self.assertEqual("current", store.migrate_work_model(self.path)["status"])
        # The migrated store opens with every row it held, and its history takes a
        # dropped action, which a fresh store's takes.
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        events = conn.execute("SELECT COUNT(*) FROM work_item_events").fetchone()[0]
        self.assertEqual(self.read("SELECT COUNT(*) FROM work_item_events")[0][0], events)
        conn.execute(
            "INSERT INTO work_item_events(work_item_id, action, detail)"
            " SELECT work_item_id, 'action_dropped', 'proposed_goal: test' FROM work_items LIMIT 1"
        )
        conn.rollback()

    def test_no_item_is_accepted_by_an_agent_after_migration(self) -> None:
        """No item stands accepted on an agent's own decision: no 2.9 setting let one
        decide. The rebuilt items take that basis, as a fresh store's do, and a second
        run changes nothing."""

        bases = {str(row[0]) for row in self.read("SELECT DISTINCT acceptance FROM work_items")}
        self.assertNotIn("agent", bases)
        self.assertIn("migrated", bases, "the store held accepted work to look at")
        held = {
            entry["name"]: (entry["passed"], entry["detail"])
            for entry in self.report["postconditions"]
            if entry["name"] in ("agent-basis", "fresh-shape", "second-run")
        }
        self.assertEqual((True, {"accepted_by_agent": 0}), held["agent-basis"])
        self.assertTrue(held["fresh-shape"][0])
        self.assertEqual((True, {"steps_needed_again": []}), held["second-run"])
        before = file_digest(self.path)
        self.assertEqual("current", self.migrate()["status"])
        self.assertEqual(before, file_digest(self.path))
        # The migrated store takes an agent's decision, which a fresh one takes.
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        conn.execute(
            "UPDATE work_items SET acceptance = 'agent' WHERE work_item_id ="
            " (SELECT work_item_id FROM work_items WHERE acceptance = 'migrated' LIMIT 1)"
        )
        self.assertEqual(
            1,
            conn.execute("SELECT COUNT(*) FROM work_items WHERE acceptance = 'agent'").fetchone()[
                0
            ],
        )
        conn.rollback()

    def test_triage_marks_start_empty(self) -> None:
        """The table of the triage marks and its five triggers come as a fresh store
        declares them, word for word; no item is marked and no `triage_seen` is in the
        history, since no review has run; a second run would take no step; and the
        triggers act on the migrated store, after the steps that rebuild their tables."""

        fresh_path = os.path.join(self.directory.name, "fresh", "valkama.sqlite3")
        os.makedirs(os.path.dirname(fresh_path))
        store.connect(fresh_path).close()
        declaration = (
            "SELECT name, sql FROM sqlite_master WHERE name = 'triage_marks'"
            " OR (type = 'trigger' AND name LIKE 'triage_marks%') ORDER BY name"
        )
        fresh = sqlite3.connect(fresh_path)
        try:
            declared = fresh.execute(declaration).fetchall()
        finally:
            fresh.close()
        self.assertEqual(
            sorted(["triage_marks", *planning_store.TRIAGE_MARK_TRIGGERS]),
            [str(row[0]) for row in declared],
        )
        self.assertEqual(declared, [tuple(row) for row in self.read(declaration)])
        self.assertEqual(0, self.read("SELECT COUNT(*) FROM triage_marks")[0][0])
        self.assertEqual(
            0, self.read("SELECT COUNT(*) FROM work_item_events WHERE action = 'triage_seen'")[0][0]
        )
        [step] = [step for step in self.report["steps"] if step["name"] == "triage-marks"]
        self.assertEqual(
            (True, {"created": ["triage_marks", *planning_store.TRIAGE_MARK_TRIGGERS]}),
            (step["needed"], step["result"]),
        )
        details = {entry["name"]: entry for entry in self.report["postconditions"]}
        self.assertEqual(
            (True, {"marks": 0, "triage_seen_events": 0}),
            (details["triage-marks"]["passed"], details["triage-marks"]["detail"]),
        )
        for name in ("fresh-shape", "indexes"):
            self.assertTrue(details[name]["passed"], name)
        # `fresh-tables` holds the table it finds added to be declared fresh and empty.
        self.assertIn("triage_marks", details["fresh-tables"]["detail"]["added"])
        self.assertEqual([], details["second-run"]["detail"]["steps_needed_again"])
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        conn.execute(
            "INSERT INTO triage_marks(work_item_id, seen_at, author) VALUES(?, ?, 'worker-a')",
            (self.ids["WM-9"], T5),
        )
        conn.execute(
            "INSERT INTO work_item_comments(work_item_id, body) VALUES(?, 'Seen again')",
            (self.ids["WM-9"],),
        )
        self.assertEqual(0, conn.execute("SELECT COUNT(*) FROM triage_marks").fetchone()[0])
        conn.rollback()

    def test_baselines_creates_the_counts_at_acceptance_empty_as_a_fresh_store_declares_them(
        self,
    ) -> None:
        """Every goal and stage 2.9 left accepted is `migrated`: none gets a row, the table
        comes as a fresh store declares it, and its CHECK takes only the two bases."""

        fresh_path = os.path.join(self.directory.name, "fresh", "valkama.sqlite3")
        os.makedirs(os.path.dirname(fresh_path))
        store.connect(fresh_path).close()
        declaration = "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?"
        fresh = sqlite3.connect(fresh_path)
        try:
            [(fresh_sql,)] = fresh.execute(declaration, ("work_item_baselines",)).fetchall()
        finally:
            fresh.close()
        [(migrated_sql,)] = self.read(declaration, ("work_item_baselines",))
        self.assertEqual(fresh_sql, migrated_sql)
        [(rows,)] = self.read("SELECT COUNT(*) FROM work_item_baselines")
        self.assertEqual(0, rows)
        [step] = [step for step in self.report["steps"] if step["name"] == "baselines"]
        self.assertEqual((True, {"table_created": True}), (step["needed"], step["result"]))
        details = {entry["name"]: entry for entry in self.report["postconditions"]}
        self.assertEqual(
            (True, {"rows": 0}), (details["baselines"]["passed"], details["baselines"]["detail"])
        )
        # `row-counts` counts it at nothing and `fresh-tables` leaves it to `row-counts`; a
        # second run would not take the step again.
        self.assertEqual(0, details["row-counts"]["detail"]["tables"]["work_item_baselines"])
        self.assertNotIn("work_item_baselines", details["fresh-tables"]["detail"]["added"])
        self.assertEqual([], details["second-run"]["detail"]["steps_needed_again"])
        conn = store.connect(self.path)
        self.addCleanup(conn.close)
        insert = (
            "INSERT INTO work_item_baselines(work_item_id, tasks, basis, taken_at)"
            " VALUES(?, ?, ?, ?)"
        )
        for basis in ("accepted", "started"):
            conn.execute(insert, (self.ids["WM-15"], 3, basis, T5))
            conn.execute("DELETE FROM work_item_baselines")
        for basis, tasks in (("migrated", 3), ("owner", 3), ("accepted", -1)):
            with (
                self.subTest(basis=basis, tasks=tasks),
                self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK constraint failed"),
            ):
                conn.execute(insert, (self.ids["WM-15"], tasks, basis, T5))
        conn.rollback()

    def test_a_second_run_changes_nothing_and_says_the_migration_ran(self) -> None:
        backups = sorted(os.listdir(os.path.join(self.directory.name, "backups")))
        before = file_digest(self.path)
        again = self.migrate()
        self.assertEqual("current", again["status"])
        self.assertEqual("the work-model migration has already run", again["message"])
        self.assertEqual(before, file_digest(self.path))
        self.assertEqual(backups, sorted(os.listdir(os.path.join(self.directory.name, "backups"))))


#: `sessions` as the Board era declared it, under a name of its own until it takes the
#: place of the one the catalog holds. The cutover renamed `card_id` to `work_item_id`
#: and kept its type; the columns added since were appended by `ALTER TABLE`.
BOARD_SESSIONS = """CREATE TABLE sessions_board(
    id TEXT PRIMARY KEY,
    client TEXT NOT NULL,
    cwd TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    card_id INTEGER,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','ended','failed')),
    attention TEXT NOT NULL DEFAULT '',
    attention_seen INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    last_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    ended_at TEXT
)"""
BOARD_COLUMNS = (
    "id,client,cwd,label,card_id,status,attention,attention_seen,started_at,last_seen,ended_at"
)
APPENDED_COLUMNS = (
    "parent_session_id",
    "agent_id",
    "transcript_path",
    "client_version",
    "opened_in",
    "opened_host",
    "opened_folder",
    "host_session_id",
)


def reshape_sessions_as_the_board_left_them(path: str, item: str) -> None:
    """Give a built store the `sessions` of one that passed the Board cutover, holding
    sessions that name no item and sessions that name one by its text id."""

    conn = sqlite3.connect(path)
    try:
        conn.execute(BOARD_SESSIONS)
        conn.execute(
            f"INSERT INTO sessions_board({BOARD_COLUMNS})"
            f" SELECT {BOARD_COLUMNS.replace('card_id', 'work_item_id')} FROM sessions"
        )
        conn.execute("DROP TABLE sessions")
        conn.execute("ALTER TABLE sessions_board RENAME TO sessions")
        conn.execute("ALTER TABLE sessions RENAME COLUMN card_id TO work_item_id")
        for column in APPENDED_COLUMNS:
            conn.execute(f"ALTER TABLE sessions ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
        conn.execute(
            "CREATE INDEX sessions_parent ON sessions(parent_session_id)"
            " WHERE parent_session_id != ''"
        )
        for number in range(3):
            conn.execute(
                "INSERT INTO sessions(id,client,label,work_item_id,started_at,last_seen)"
                " VALUES(?,'codex','unbound',NULL,?,?)",
                (f"board-session-{number}", T1, T1),
            )
        conn.execute(
            "INSERT INTO sessions(id,client,label,work_item_id,parent_session_id,agent_id,"
            "started_at,last_seen) VALUES('board-child','claude','bound',?,'board-session-0',"
            "'agent-1',?,?)",
            (item, T2, T2),
        )
        conn.commit()
    finally:
        conn.close()


#: The steps that came in together, in the order they keep among themselves.
TOGETHER = (
    (
        "oracle",
        "states",
        "history",
        "items",
        "containers",
        "task-holders",
        "children-left",
        "checks",
    ),
    ("item-projects", "labels", "spaces", "last-route"),
    ("addressee", "waiting-words"),
    ("deferred-items", "confirmations"),
    ("participation", "pending-actions", "agent-decisions"),
    ("commits", "commit-refs", "refs-without-commits"),
)
#: Each step another must follow, and the step that follows it.
BEFORE = (
    # The one rebuild of the requests copies the column `addressee` appends.
    ("addressee", "ended-requests"),
    # `confirmations` writes its rows by what each container derives once these are done.
    ("containers", "confirmations"),
    ("task-holders", "confirmations"),
    ("children-left", "confirmations"),
    ("checks", "confirmations"),
    # `item-projects` reads the project each space held, which `spaces` takes off.
    ("item-projects", "spaces"),
    # `commit-refs` writes to the tables `commits` creates; the refs are rebuilt once no
    # commit is one.
    ("commits", "commit-refs"),
    ("commit-refs", "refs-without-commits"),
)


def order_breaks(names: list[str]) -> list[str]:
    """The relations an order of the steps breaks: one step after the step it must
    precede, steps that came in together out of their order, and a last step other
    than the triage marks, whose triggers would otherwise see the migration's writes."""

    place = {name: index for index, name in enumerate(names)}
    broken = [f"{first} after {then}" for first, then in BEFORE if place[first] > place[then]]
    broken += [
        f"{' '.join(group)} out of order"
        for group in TOGETHER
        if [name for name in names if name in group] != list(group)
    ]
    if names[-1] != "triage-marks":
        broken.append(f"{names[-1]} last")
    return broken


def rebuilds(case: StoreCase) -> tuple[dict, list[tuple[str, str]]]:
    """Migrate the case's store: its report, and each table rebuilt, as (step, table),
    in the order the rebuilds ran."""

    taken: list[tuple[str, str]] = []
    running = ["before the steps"]
    rebuild = planning_store.rebuild_table

    def counted(conn: sqlite3.Connection, table: str, definition: str, rows: str) -> list[str]:
        taken.append((running[-1], table))
        return rebuild(conn, table, definition, rows)

    def named(step: store_steps.Step) -> store_steps.Step:
        def run(conn: sqlite3.Connection, context: store_steps.Context) -> Mapping[str, Any] | None:
            running.append(step.name)
            return step.run(conn, context)

        return dataclasses.replace(step, run=run)

    steps = tuple(named(step) for step in migration.STEPS)
    with (
        mock.patch.object(migration, "STEPS", steps),
        mock.patch.object(store, "LINE_3_2_STEPS", tuple(named(s) for s in store.LINE_3_2_STEPS)),
        mock.patch.object(planning_store, "rebuild_table", counted),
    ):
        report = case.migrate()
    return report, taken


#: The tables a 2.9 store has rebuilt, once each, by the step that rebuilds it.
REBUILT = [
    ("states", "workflow_states"),
    ("items", "work_item_events"),
    ("items", "work_items"),
    ("spaces", "planning_spaces"),
    ("ended-requests", "work_item_requests"),
    ("refs-without-commits", "work_item_refs"),
    ("quota-sources", "quota_samples"),
]


class DiscussionHistoryTests(StoreCase):
    def test_an_old_index_hit_only_in_a_decision_moves_to_history(self) -> None:
        identity = self.ids["WM-1"]
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute(
                "UPDATE work_items SET title='Violet' WHERE work_item_id=?", (self.ids["WM-2"],)
            )
            root = conn.execute(
                "INSERT INTO work_item_comments(work_item_id, body, resolved_at, resolved_by, resolution)"
                " VALUES (?, 'Orange','2030-03-04T10:01:00.654321Z','Lee','Violet')",
                (identity,),
            ).lastrowid
            conn.execute(
                "INSERT INTO work_item_events(work_item_id,action,detail,author,created_at)"
                " VALUES(?,'comment_resolved',?,'Lee','2030-03-04T10:01:00Z')",
                (identity, f"{root}: Violet"),
            )
            with schema17.words_as_2_9():
                words.bring_current(conn)
            conn.commit()
        self.migrate()
        self.assertEqual(
            [("comment_resolved", f"{root}: Violet", "Lee")],
            self.events("WM-1", "comment_resolved"),
        )
        for word, reference in (("Violet", "WM-2"), ("Orange", "WM-1")):
            rows = self.read(
                "SELECT d.work_item_id FROM work_item_search_rows d JOIN work_item_search"
                " ON work_item_search.rowid=d.id WHERE work_item_search MATCH ?",
                (word,),
            )
            self.assertEqual([self.ids[reference]], [row[0] for row in rows])


class StepOrderTests(StoreCase):
    """Where each step stands, by the relations its work needs."""

    def test_the_steps_keep_every_relation_their_work_needs(self) -> None:
        self.assertEqual([], order_breaks([step.name for step in migration.STEPS]))

    def test_an_order_that_breaks_a_relation_is_told(self) -> None:
        names = [step.name for step in migration.STEPS]

        def moved(name: str, after: str) -> list[str]:
            order = [each for each in names if each != name]
            order.insert(order.index(after) + 1, name)
            return order

        for order, told in (
            (moved("addressee", "ended-requests"), "addressee after ended-requests"),
            (moved("confirmations", "items"), "containers after confirmations"),
            (moved("item-projects", "spaces"), "item-projects after spaces"),
            (
                moved("commit-refs", "refs-without-commits"),
                "commit-refs after refs-without-commits",
            ),
            (moved("pending-actions", "agent-decisions"), "participation pending-actions"),
            (moved("baselines", "triage-marks"), "baselines last"),
        ):
            with self.subTest(told=told):
                self.assertTrue(
                    any(broken.startswith(told) for broken in order_breaks(order)),
                    order_breaks(order),
                )

    def test_each_table_is_rebuilt_once_at_most_and_a_second_run_takes_no_step(self) -> None:
        report, taken = rebuilds(self)
        self.assertEqual("migrated", report["status"])
        self.assertEqual(REBUILT, taken)
        [post_second_run] = [
            entry for entry in report["postconditions"] if entry["name"] == "second-run"
        ]
        self.assertEqual({"steps_needed_again": []}, post_second_run["detail"])


class BoardEraSessionsTests(StoreCase):
    """A store that passed the Board cutover keeps `sessions.work_item_id` as INTEGER."""

    def setUp(self) -> None:
        super().setUp()
        reshape_sessions_as_the_board_left_them(self.path, self.ids["WM-7"])
        self.before = self.sessions()
        self.parent_index = self.index_sql()

    def sessions(self) -> list[tuple]:
        return [
            tuple(row)
            for row in self.read(
                "SELECT *, typeof(work_item_id) FROM sessions ORDER BY id"  # the stored type too
            )
        ]

    def index_sql(self) -> list[tuple]:
        return [
            tuple(row)
            for row in self.read(
                "SELECT type, name, sql FROM sqlite_master WHERE tbl_name = 'sessions'"
                " AND type IN ('index', 'trigger')"
                " AND sql IS NOT NULL ORDER BY name"
            )
        ]

    def test_the_fixture_is_shaped_as_the_board_left_it(self) -> None:
        declared = {row[1]: row[2] for row in self.read("PRAGMA table_info(sessions)")}
        self.assertEqual("INTEGER", declared["work_item_id"])
        self.assertEqual(
            ["null", "null", "null", "text", "text"], sorted(row[-1] for row in self.before)
        )

    def test_items_rebuilds_sessions_to_the_fresh_declaration_and_keeps_its_rows(self) -> None:
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        self.assertEqual(
            [(name, True) for name in POSTCONDITION_NAMES],
            [(entry["name"], entry["passed"]) for entry in report["postconditions"]],
        )
        declared = {row[1]: row[2] for row in self.read("PRAGMA table_info(sessions)")}
        self.assertEqual("TEXT", declared["work_item_id"])
        self.assertEqual(self.before, self.sessions())
        self.assertEqual(self.parent_index, self.index_sql())
        step_items = next(step for step in report["steps"] if step["name"] == "items")
        self.assertEqual(["sessions_parent"], step_items["result"]["sessions_rebuilt"])
        events = self.read("SELECT COUNT(*) FROM session_events WHERE session_id = 'kept-session'")
        self.assertEqual(1, events[0][0])

    def test_sessions_are_rebuilt_once_by_items_beside_every_other_table(self) -> None:
        report, taken = rebuilds(self)
        self.assertEqual("migrated", report["status"])
        self.assertEqual(sorted([("items", "sessions"), *REBUILT]), sorted(taken))


#: A task at work whose holder took a step, and one whose step is all that holds it.
def remember_route(path: str, scope: dict) -> str:
    """Leave the shell's last route in the store, as 2.9 wrote it."""

    record = json.dumps({"module_id": "planning", "scope": scope}, separators=(",", ":"))
    conn = sqlite3.connect(path)
    try:
        conn.execute(
            "INSERT INTO platform_ui_prefs(key, record_json, updated_at)"
            " VALUES ('last-route', ?, '2026-01-02T03:04:05Z')",
            (record,),
        )
        conn.commit()
    finally:
        conn.close()
    return record


class LastRouteTests(StoreCase):
    """The last route a project scoped has no address in 3.0, so the shell starts afresh."""

    def route(self) -> list[str]:
        return [str(row[0]) for row in self.read("SELECT record_json FROM platform_ui_prefs")]

    def test_last_route_drops_a_route_a_project_scoped_and_row_counts_and_routes_hold(self) -> None:
        remember_route(self.path, {"kind": "project", "project_ref": {"project_id": "valkama"}})
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        self.assertEqual(
            [(name, True) for name in POSTCONDITION_NAMES],
            [(entry["name"], entry["passed"]) for entry in report["postconditions"]],
        )
        step_oracle = next(step for step in report["steps"] if step["name"] == "oracle")
        self.assertEqual(1, step_oracle["result"]["remembered_routes_to_drop"])
        step_last_route = next(step for step in report["steps"] if step["name"] == "last-route")
        self.assertEqual({"dropped": 1}, step_last_route["result"])
        self.assertEqual([], self.route())

    def test_a_global_route_is_kept_as_it_was(self) -> None:
        record = remember_route(self.path, {"kind": "global"})
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        step_oracle = next(step for step in report["steps"] if step["name"] == "oracle")
        self.assertEqual(0, step_oracle["result"]["remembered_routes_to_drop"])
        post_routes = next(entry for entry in report["postconditions"] if entry["name"] == "routes")
        self.assertEqual(
            (True, {"dropped": [], "kept": 1}), (post_routes["passed"], post_routes["detail"])
        )
        self.assertEqual([record], self.route())
        # The kept route is one this build writes, so the store opens with it.
        store.connect(self.path).close()


KEPT_STEPS = {"WM-7": ("Wire it", "agent-c"), "WM-8": ("Try it", "agent-f")}


#: Requests a 2.9 store holds on items of the fixture, as (id, item, kind, status,
#: stored reason): what 2.9 read `task_closed` and left pending, one it stored so, and
#: the ones `ended-requests` leaves as they are.
CLOSED_ITEM_REQUESTS = (
    ("on-done", "WM-5", "question", "pending", None),
    ("on-cancelled", "WM-10", "decision", "pending", None),
    ("stored-closed", "WM-11", "question", "expired", "task_closed"),
    ("answered-on-done", "WM-12", "question", "answered", None),
    ("on-open", "WM-8", "question", "pending", None),
)


def add_requests(path: str, ids: dict[str, str], rows: tuple = CLOSED_ITEM_REQUESTS) -> None:
    conn = sqlite3.connect(path)
    try:
        for request_id, item, kind, status, reason in rows:
            conn.execute(
                "INSERT INTO work_item_requests(request_id,work_item_id,kind,prompt,fields_json,"
                "author,status,created_at,expired_reason,resolved_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (
                    request_id,
                    ids[item],
                    kind,
                    "Which way?",
                    "[]",
                    "agent-a",
                    status,
                    T1,
                    reason,
                    T2 if status != "pending" else None,
                ),
            )
        with schema17.words_as_2_9():
            words.bring_current(conn)
        conn.commit()
    finally:
        conn.close()


class ClosedItemRequestsTests(StoreCase):
    """`ended-requests`: a request a close left pending ends as its item closed, done or cancelled.

    The requests are rebuilt from the fresh declaration; a stored `task_closed` and
    a request pending on a closed item end `expired` with the reason of the item's
    category, with no event; every other row keeps its item, kind and status
    (`requests-kept`), none waits on a closed item (`no-closed-waits`), and the
    ones ended are those foreseen (`requests-ended`).
    """

    def setUp(self) -> None:
        super().setUp()
        add_requests(self.path, self.ids)

    def requests(self) -> dict[str, tuple]:
        return {
            str(row[0]): (str(row[1]), row[2], str(row[3]))
            for row in self.read(
                "SELECT request_id, status, expired_reason, revision FROM work_item_requests"
            )
        }

    def test_every_request_keeps_its_prompt_and_gains_no_composed_key(self) -> None:
        """A prompt 2.9 stored is English alone: each request keeps it as written and
        carries no key or values to say it from, so the interface shows its text; the
        summary of decisions holds the same two columns for a mark, empty."""

        before = {
            str(row[0]): str(row[1])
            for row in self.read("SELECT request_id, prompt FROM work_item_requests")
        }
        self.assertGreaterEqual(len(before), len(CLOSED_ITEM_REQUESTS) + 1)
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        after = {
            str(row[0]): (str(row[1]), row[2], row[3])
            for row in self.read(
                "SELECT request_id, prompt, prompt_key, prompt_values FROM work_item_requests"
            )
        }
        self.assertEqual({key: (prompt, None, None) for key, prompt in before.items()}, after)
        self.assertEqual(
            ["event_id", "point", "what", "what_key", "what_values"],
            [str(row[1]) for row in self.read("PRAGMA table_info(agent_decisions)")],
        )
        details = {entry["name"]: entry for entry in report["postconditions"]}
        self.assertEqual(
            (True, {"keyed": 0}),
            (details["composed-texts"]["passed"], details["composed-texts"]["detail"]),
        )

    def test_ended_requests_ends_the_requests_a_close_left_waiting_by_the_items_category(
        self,
    ) -> None:
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        self.assertEqual(
            [(name, True) for name in POSTCONDITION_NAMES],
            [(entry["name"], entry["passed"]) for entry in report["postconditions"]],
        )
        held = self.requests()
        self.assertEqual(("expired", "item_completed", "1"), held["on-done"])
        self.assertEqual(("expired", "item_cancelled", "1"), held["on-cancelled"])
        self.assertEqual(("expired", "item_cancelled", "1"), held["stored-closed"])
        self.assertEqual(("answered", None, "0"), held["answered-on-done"])
        self.assertEqual(("pending", None, "0"), held["on-open"])
        self.assertEqual(("pending", None, "0"), held["kept-request"])
        [ended] = self.read(
            "SELECT answered_by, resolved_at FROM work_item_requests WHERE request_id = 'on-done'"
        )
        self.assertEqual(migration.AUTHOR, ended[0])
        self.assertIsNotNone(ended[1])
        [kept] = self.read(
            "SELECT resolved_at FROM work_item_requests WHERE request_id = 'stored-closed'"
        )
        self.assertEqual(T2, kept[0], "a close already ended it then")
        self.assertEqual(
            0,
            self.read("SELECT COUNT(*) FROM work_item_events WHERE action = 'request_expired'")[0][
                0
            ],
        )
        [step] = [step for step in report["steps"] if step["name"] == "ended-requests"]
        self.assertTrue(step["needed"])
        self.assertEqual({"item_cancelled": 2, "item_completed": 1}, step["result"]["ended"])
        details = {
            entry["name"]: entry["detail"]
            for entry in report["postconditions"]
            if entry["name"] in ("requests-kept", "no-closed-waits", "requests-ended")
        }
        self.assertEqual(
            {
                "requests-kept": {"requests": 6},
                "no-closed-waits": {"pending_on_closed": 0},
                "requests-ended": {
                    "ended": {"item_cancelled": 2, "item_completed": 1},
                    "lapsed": {},
                },
            },
            details,
        )
        again = self.migrate()
        self.assertEqual("current", again["status"])

    def test_a_reason_task_closed_is_refused_by_the_migrated_store(self) -> None:
        self.migrate()
        conn = sqlite3.connect(self.path)
        try:
            with self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK constraint failed"):
                conn.execute(
                    "UPDATE work_item_requests SET expired_reason = 'task_closed'"
                    " WHERE request_id = 'on-done'"
                )
            conn.execute(
                "UPDATE work_item_requests SET purpose = 'review' WHERE request_id = 'on-open'"
            )
            with self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK constraint failed"):
                conn.execute(
                    "UPDATE work_item_requests SET purpose = 'acceptance'"
                    " WHERE request_id = 'on-open'"
                )
        finally:
            conn.rollback()
            conn.close()

    def test_ended_requests_ends_a_request_that_had_lapsed_on_a_closed_item_as_it_lapsed(
        self,
    ) -> None:
        """A pending request past its deadline, or on a run that ended, on a closed item
        ends `deadline` or `execution_closed`, resolved when it lapsed, not as the close."""

        conn = sqlite3.connect(self.path)
        try:
            conn.execute(
                "INSERT INTO executions(execution_id, work_item_id, client_family, role,"
                " environment, expected_effect, status, ended_at)"
                " VALUES ('run-1', ?, 'claude', 'r', 'e', 'x', 'complete', ?)",
                (self.ids["WM-10"], T2),
            )
            conn.execute(
                "INSERT INTO work_item_requests(request_id,work_item_id,kind,prompt,fields_json,"
                "author,status,created_at,expires_at) VALUES"
                " ('overdue', ?, 'question', 'By noon?', '[]', 'agent-a', 'pending', ?, ?)",
                (self.ids["WM-5"], T1, T2),
            )
            conn.execute(
                "INSERT INTO work_item_requests(request_id,work_item_id,kind,prompt,fields_json,"
                "author,status,created_at,execution_id) VALUES"
                " ('run-bound', ?, 'question', 'During the run?', '[]', 'agent-a', 'pending', ?,"
                " 'run-1')",
                (self.ids["WM-10"], T1),
            )
            conn.commit()
        finally:
            conn.close()
        add_requests(self.path, self.ids, ())
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        self.assertTrue(all(entry["passed"] for entry in report["postconditions"]))
        [step] = [step for step in report["steps"] if step["name"] == "ended-requests"]
        self.assertEqual(
            {"deadline": 1, "execution_closed": 1, "item_cancelled": 2, "item_completed": 1},
            step["result"]["ended"],
        )
        [post_requests_ended] = [
            entry for entry in report["postconditions"] if entry["name"] == "requests-ended"
        ]
        self.assertEqual(
            {
                "ended": {"item_cancelled": 2, "item_completed": 1},
                "lapsed": {"deadline": 1, "execution_closed": 1},
            },
            post_requests_ended["detail"],
        )
        held = {
            str(row[0]): (row[1], row[2], row[3], row[4])
            for row in self.read(
                "SELECT request_id, status, expired_reason, resolved_at, answered_by"
                " FROM work_item_requests WHERE request_id IN ('overdue', 'run-bound', 'on-done')"
            )
        }
        self.assertEqual(("expired", "deadline", T2), held["overdue"][:3])
        self.assertEqual(("expired", "execution_closed", T2), held["run-bound"][:3])
        self.assertNotEqual(migration.AUTHOR, held["overdue"][3], "no close ended it")
        self.assertEqual(("expired", "item_completed"), held["on-done"][:2])
        self.assertEqual("current", self.migrate()["status"])

    def test_deadlines_around_the_migration_second_and_their_recovery_point(self) -> None:
        now = "2030-01-02T12:00:00Z"
        deadlines = [
            ("before", "2030-01-02T11:59:59.999999Z"),
            ("equal", "2030-01-02T12:00:00.000000Z"),
            ("whole", now),
            ("after", "2030-01-02T12:00:00.000001Z"),
        ]
        add_requests(
            self.path,
            self.ids,
            tuple((key, "WM-5", "question", "pending", None) for key, _ in deadlines),
        )
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.executemany(
                "UPDATE work_item_requests SET expires_at = ? WHERE request_id = ?",
                [(stamp, key) for key, stamp in deadlines],
            )
            conn.commit()
        with mock.patch.object(utc, "now", return_value=datetime.datetime.fromisoformat(now)):
            report = self.migrate()
        self.assertEqual("migrated", report["status"])
        reasons = dict(self.read("SELECT request_id, expired_reason FROM work_item_requests"))
        for key, _ in deadlines:
            self.assertEqual(reasons[key], "item_completed" if key == "after" else "deadline", key)
        restored = os.path.join(self.directory.name, "restored.sqlite3")
        shutil.copyfile(report["recovery_point"], restored)
        with contextlib.closing(sqlite3.connect(restored)) as conn:
            pending = dict(
                conn.execute(
                    "SELECT request_id, expires_at FROM work_item_requests WHERE status='pending'"
                )
            )
        self.assertEqual([(key, pending[key]) for key, _ in deadlines], deadlines)

    def test_a_stored_task_closed_on_an_item_open_again_is_refused_and_nothing_written(
        self,
    ) -> None:
        add_requests(
            self.path, self.ids, (("reopened", "WM-8", "question", "expired", "task_closed"),)
        )
        before, digest = identity(self.path), file_digest(self.path)
        with self.assertRaises(store_steps.RunFailedError) as raised:
            self.migrate()
        self.assertEqual(["ended-requests"], raised.exception.report["failed"])
        self.assertIn("reopened", raised.exception.report["steps"][-1]["error"])
        self.assertEqual((before, digest), (identity(self.path), file_digest(self.path)))


class KeptStepClaimTests(StoreCase):
    """A step claimed on a task at work stays claimed, and `identities` compares it as it is."""

    def setUp(self) -> None:
        super().setUp()
        conn = sqlite3.connect(self.path)
        try:
            for reference, (text, holder) in KEPT_STEPS.items():
                conn.execute(
                    "UPDATE work_items SET checklist = ? WHERE work_item_id = ?",
                    (
                        json.dumps([_step(text, holder)], sort_keys=True, separators=(",", ":")),
                        self.ids[reference],
                    ),
                )
            with schema17.words_as_2_9():
                words.bring_current(conn)
            conn.commit()
        finally:
            conn.close()
        self.checklists = {reference: self.item(reference)["checklist"] for reference in KEPT_STEPS}

    def test_a_claimed_step_on_a_task_at_work_is_kept_and_identities_holds(self) -> None:
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        self.assertEqual(
            [(name, True) for name in POSTCONDITION_NAMES],
            [(entry["name"], entry["passed"]) for entry in report["postconditions"]],
        )
        for reference in KEPT_STEPS:
            with self.subTest(item=reference):
                row = self.item(reference)
                self.assertEqual(self.checklists[reference], row["checklist"])
                self.assertEqual("active", row["category"])
                self.assertEqual([], self.events(reference, "checklist_released"))

    def test_identities_refuses_a_migration_that_clears_a_kept_claim(self) -> None:
        identity_before, digest = identity(self.path), file_digest(self.path)
        clear = writing(
            "UPDATE work_items SET checklist = json_set(checklist, '$[0].claimed_by', '')"
            " WHERE work_item_id = ?",
            (self.ids["WM-7"],),
        )
        step = store_steps.Step("fault", "clears a kept claim", clear)
        with with_step(step), self.assertRaises(store_steps.RunFailedError) as raised:
            self.migrate()
        report = raised.exception.report
        self.assertIn("identities", report["failed"])
        post_identities = next(
            entry for entry in report["postconditions"] if entry["name"] == "identities"
        )
        self.assertIn(f"{self.ids['WM-7']} changed its checklist", post_identities["error"])
        self.assertEqual((identity_before, digest), (identity(self.path), file_digest(self.path)))


#: The tables a store that never had planning holds no row of, before and after.
PLANNING_TABLES = ("planning_spaces", "workflows", "workflow_states", "work_items")


class NeverPlannedStoreTests(StoreCase):
    """A store 2.9 left in which no space was ever created, beside a registry of no
    project: every step that reshapes a table reshapes it with no row to carry, and the
    store comes out a 3.0 store that still never had planning."""

    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.directory.cleanup)
        self.path = os.path.join(self.directory.name, "valkama.sqlite3")
        schema17.build_2_9(self.path)
        self.set_registry()
        self.file = item_projects_file(self.path, self.directory.name)

    def set_registry(self) -> None:
        registry(self, self.directory.name, bound={})

    def assert_never_planned(self) -> None:
        self.assertEqual(
            dict.fromkeys(PLANNING_TABLES, 0),
            {
                table: int(self.read(f"SELECT count(*) FROM {table}")[0][0])
                for table in PLANNING_TABLES
            },
        )

    def test_it_migrates_every_postcondition_holds_and_a_second_run_changes_nothing(
        self,
    ) -> None:
        self.assert_never_planned()
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        self.assertEqual(STEP_NAMES, [step["name"] for step in report["steps"]])
        self.assertEqual(
            [(name, True) for name in POSTCONDITION_NAMES],
            [(entry["name"], entry["passed"]) for entry in report["postconditions"]],
        )
        self.assertEqual(store.STORE_SCHEMA_VERSION, identity(self.path)[0])
        self.assert_never_planned()
        before = file_digest(self.path)
        again = self.migrate()
        self.assertEqual("current", again["status"])
        self.assertEqual(before, file_digest(self.path))

    def test_the_migrated_store_takes_its_first_space_and_item(self) -> None:
        self.assertEqual("migrated", self.migrate()["status"])
        conn = store.connect(self.path)
        try:
            # The default workflow holds a state of every category of the work model,
            # the service state among them: a table still declared as 2.9 refuses four.
            planning_service.create_planning_space(conn, name="Alpha", key="ALPHA")
            item = planning_service.create_work_item(conn, space="ALPHA", title="First work")
            goal = planning_service.create_work_item(
                conn, space="ALPHA", title="First goal", kind="goal"
            )
            conn.commit()
        finally:
            conn.close()
        self.assertEqual(("ALPHA-1", "triage"), (item["reference"], item["state"]["category"]))
        self.assertEqual("ALPHA-2", goal["reference"])
        self.assertEqual(
            {
                "triage",
                "deferred",
                "ready",
                "active",
                "review",
                "blocked",
                "completed",
                "cancelled",
                "container",
            },
            {str(row[0]) for row in self.read("SELECT category FROM workflow_states")},
        )


class NoRegistryStoreTests(NeverPlannedStoreTests):
    """The same store on a machine that never registered a project: no inventory and no
    projection. `projects upgrade` writes the empty registry, and the migration reads it
    as it reads one of a store that never had a space."""

    def set_registry(self) -> None:
        folder = os.path.join(self.directory.name, "localappdata")
        os.makedirs(os.path.join(folder, "Valkama"))
        patcher = mock.patch.dict(os.environ, {"LOCALAPPDATA": folder})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.assertTrue(
            registry_owner.upgrade(
                registry_owner.inventory_path(), registry_owner.projection_path()
            )
        )


class RefusalTests(unittest.TestCase):
    """A store that is not one Valkama 2.9 left is refused and left as it was."""

    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.directory.cleanup)
        self.path = os.path.join(self.directory.name, "valkama.sqlite3")

    def assert_refused(self, error: type[BaseException], text: str) -> None:
        before = listed(self.directory.name)
        digest = file_digest(self.path) if os.path.exists(self.path) else None
        with self.assertRaisesRegex(error, text):
            store.migrate_work_model(self.path)
        self.assertEqual(before, listed(self.directory.name))
        if digest is not None:
            self.assertEqual(digest, file_digest(self.path))

    def test_a_store_at_17_without_the_word_index_is_older_than_2_9(self) -> None:
        schema17.build(self.path)
        self.assert_refused(store.StoreTooOldError, "open it with Valkama 2.9 first")

    def test_a_store_below_17_is_refused(self) -> None:
        schema17.build_2_9(self.path)
        conn = sqlite3.connect(self.path)
        conn.execute("PRAGMA user_version=16")
        conn.close()
        self.assert_refused(store.StoreTooOldError, "open it with Valkama 2.9 first")

    def test_a_store_from_a_newer_build_is_refused(self) -> None:
        conn = sqlite3.connect(self.path)
        conn.execute(f"PRAGMA user_version={store.STORE_SCHEMA_VERSION + 1}")
        conn.close()
        self.assert_refused(store.StoreTooNewError, "newer")

    def test_a_file_holding_no_store_is_refused(self) -> None:
        open(self.path, "wb").close()
        self.assert_refused(store.StoreTooOldError, "open it with Valkama 2.9 first")

    def test_no_file_is_refused(self) -> None:
        self.assert_refused(FileNotFoundError, "no store")

    def test_a_fresh_store_of_this_build_is_reported_current(self) -> None:
        conn = store.connect(self.path)
        conn.close()
        report = store.migrate_work_model(self.path)
        self.assertEqual("current", report["status"])
        self.assertEqual([], report["steps"])


@contextlib.contextmanager
def with_step(step: store_steps.Step) -> Iterator[None]:
    """The migration with `step` taken last, after the later lines' steps too."""

    with mock.patch.object(store, "LINE_3_2_STEPS", (*store.LINE_3_2_STEPS, step)):
        yield


def fault(
    name: str, sql: str, parameters: Callable[[dict[str, str]], tuple] = lambda _ids: ()
) -> tuple:
    return name, sql, parameters


def again(_conn: sqlite3.Connection, _context: store_steps.Context) -> None:
    """A step that does nothing and is always needed: one a second run takes again."""


def writing(
    sql: str, parameters: tuple
) -> Callable[[sqlite3.Connection, store_steps.Context], None]:
    """A step that issues one write."""

    def write(conn: sqlite3.Connection, _context: store_steps.Context) -> None:
        conn.execute(sql, parameters)

    return write


#: For each postcondition, a write after the steps that leaves a store it refuses.
FAULTS = (
    fault("fresh-shape", "CREATE INDEX work_items_extra ON work_items(title)"),
    fault("row-counts", "DELETE FROM work_item_comments"),
    fault(
        "integrity",
        "INSERT INTO work_item_comments(work_item_id,author,body) VALUES('nobody','agent','x')",
    ),
    fault(
        "no-epic",
        "UPDATE work_items SET kind = 'task' WHERE work_item_id = ?",
        lambda ids: (ids["WM-13"],),
    ),
    fault(
        "parents",
        "UPDATE work_items SET parent_id = ? WHERE work_item_id = ?",
        lambda ids: (ids["WM-16"], ids["WM-15"]),
    ),
    fault(
        "categories",
        "DELETE FROM workflow_states WHERE workflow_id = ? AND key = 'deferred'",
        lambda ids: (ids["workflow"],),
    ),
    fault(
        "history-keys",
        "UPDATE work_item_events SET detail = 'backlog' WHERE work_item_id = ? AND action = 'created'",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "containers-unheld",
        "UPDATE work_items SET claim_ref = 'x' WHERE work_item_id = ?",
        lambda ids: (ids["WM-13"],),
    ),
    fault(
        "holders",
        "UPDATE work_items SET claim_ref = 'x' WHERE work_item_id = ?",
        lambda ids: (ids["WM-5"],),
    ),
    fault(
        "acceptance",
        "UPDATE work_items SET acceptance = 'migrated', accepted_at = 'x' WHERE work_item_id = ?",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "started",
        "UPDATE work_items SET started_at = 'x' WHERE work_item_id = ?",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "derived",
        "UPDATE work_items SET started_at = NULL WHERE work_item_id = ?",
        lambda ids: (ids["WM-17"],),
    ),
    fault("indexes", "DROP INDEX work_items_parent"),
    fault(
        "identities",
        "UPDATE work_items SET title = 'Renamed by a fault' WHERE work_item_id = ?",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "known-exceptions",
        "UPDATE work_items SET state_id = (SELECT state_id FROM workflow_states"
        " WHERE workflow_id = work_items.workflow_id AND key = 'done') WHERE work_item_id = ?",
        lambda ids: (ids["WM-21"],),
    ),
    fault(
        "requests-asked",
        "UPDATE work_item_requests SET addressee = 'kept-session' WHERE request_id = 'kept-request'",
    ),
    fault(
        "no-old-waiting",
        "INSERT INTO work_item_waiting_notices(work_item_id,scope,from_call,created_call)"
        " VALUES(?,'tree',0,0)",
        lambda ids: (ids["WM-1"],),
    ),
    fault("request-shapes", "DROP INDEX work_item_waiting_notices_delivered"),
    fault(
        "requests-kept",
        "UPDATE work_item_requests SET status = 'declined' WHERE request_id = 'kept-request'",
    ),
    fault(
        "no-closed-waits",
        "UPDATE work_item_requests SET work_item_id = ? WHERE request_id = 'kept-request'",
        lambda ids: (ids["WM-5"],),
    ),
    fault(
        "requests-ended",
        "UPDATE work_item_requests SET status = 'expired', expired_reason = 'item_cancelled'"
        " WHERE request_id = 'kept-request'",
    ),
    fault("fresh-tables", "CREATE TABLE stray_rows(id INTEGER PRIMARY KEY)"),
    fault(
        "row-counts",
        "INSERT INTO commits(project_id, hash, reported_at)"
        " VALUES('alpha', 'abcdef0', '2026-01-02T03:04:05Z')",
    ),
    fault(
        "other-refs",
        "INSERT INTO work_item_refs(work_item_id, kind, value) VALUES(?, 'url', 'https://x.invalid')",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "commits-attached",
        "INSERT INTO commits(project_id, hash, reported_at)"
        " VALUES('alpha', 'abcdef0', '2026-01-02T03:04:05Z')",
    ),
    fault(
        "commit-projects",
        "INSERT INTO work_item_projects(work_item_id, project_id, source)"
        " VALUES(?, 'stray', 'commits')",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "participation",
        "INSERT INTO participation_settings(planning_space_id, key, value, updated_at)"
        " SELECT planning_space_id, 'finding', 'agent', 'x' FROM planning_spaces WHERE key = 'WM'",
    ),
    fault(
        "agent-decisions",
        "INSERT INTO agent_decisions(event_id, point, what)"
        " SELECT MAX(id), 'goal_close', 'closed' FROM work_item_events",
    ),
    fault(
        "pending-actions",
        "UPDATE work_item_requests SET purpose = 'goal' WHERE request_id = 'kept-request'",
    ),
    fault("agent-basis", "UPDATE work_items SET acceptance = 'agent' WHERE acceptance IS NOT NULL"),
    fault("awaiting-rows", "UPDATE work_item_confirmations SET left_at = since"),
    fault(
        "baselines",
        "INSERT INTO work_item_baselines(work_item_id, tasks, basis, taken_at)"
        " VALUES(?, 3, 'accepted', '2026-01-02T03:04:05Z')",
        lambda ids: (ids["WM-15"],),
    ),
    fault(
        "triage-marks",
        "INSERT INTO triage_marks(work_item_id, seen_at, author)"
        " VALUES(?, '2026-01-02T03:04:05Z', 'worker-a')",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "triage-marks",
        "INSERT INTO work_item_events(work_item_id, action, detail) VALUES(?, 'triage_seen', 'seen')",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "composed-texts",
        "UPDATE work_item_requests SET prompt_key = 'goal_proposed', prompt_values = '{}'"
        " WHERE request_id = 'kept-request'",
    ),
    fault(
        "store-identity",
        "UPDATE planning_spaces SET next_number = next_number + 1 WHERE key = 'ALT'",
    ),
    fault(
        "space-projects",
        "UPDATE planning_spaces SET launch_place = 'item_project' WHERE key = 'WM'",
    ),
    fault(
        "task-projects",
        "DELETE FROM work_item_projects WHERE work_item_id = ?",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "labels-kept",
        """UPDATE work_items SET labels = '["stray"]' WHERE work_item_id = ?""",
        lambda ids: (ids["WM-9"],),
    ),
    fault(
        "routes",
        "INSERT INTO platform_ui_prefs(key, record_json, updated_at)"
        " VALUES ('last-route', ?, '2026-01-02T03:04:05Z')",
        lambda _ids: ('{"module_id":"planning","scope":{"kind":"project"}}',),
    ),
)

#: `work_item_waiting_notices` as a fresh store declares it, but with neither CHECK.
_UNCHECKED_WAITING = planning_store.WAITING_NOTICES.replace(
    " CHECK(scope IN ('tree','space'))", ""
).replace(",\n    CHECK((delivered_call IS NULL) = (delivered_at IS NULL))", "")


def once(
    title: str, write: Callable[[sqlite3.Connection, store_steps.Context], None]
) -> store_steps.Step:
    """A fault step a second run would not take again, so `second-run` holds beside it and the
    report names only what the fault breaks."""

    ran: list[bool] = []

    def run(conn: sqlite3.Connection, context: store_steps.Context) -> None:
        write(conn, context)
        ran.append(True)

    return store_steps.Step("fault", title, run, lambda _conn, _context: not ran)


def rebuilt(
    table: str, old: str, new: str
) -> Callable[[sqlite3.Connection, store_steps.Context], None]:
    """A step that rebuilds `table` with `old` in its definition written as `new`."""

    def write(conn: sqlite3.Connection, _context: store_steps.Context) -> None:
        sql = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)
        ).fetchone()[0]
        assert old in sql, (table, old)
        definition = re.sub(
            rf'^CREATE TABLE\s+"?{table}"?',
            f"CREATE TABLE {table}{planning_store.REPLACEMENT}",
            sql.replace(old, new, 1),
        )
        planning_store.rebuild_table(conn, table, definition, f"SELECT * FROM {table}")

    return write


def without_trigger(
    write: Callable[[sqlite3.Connection, store_steps.Context], None],
) -> Callable[[sqlite3.Connection, store_steps.Context], None]:
    """`write` with the trigger keeping each kind in its states dropped around it: it
    reads `workflow_states`, so that table cannot be renamed while it stands."""

    def around(conn: sqlite3.Connection, context: store_steps.Context) -> None:
        for name in planning_store.STATE_FITS_KIND_TRIGGERS:
            conn.execute(f"DROP TRIGGER {name}")
        write(conn, context)
        for statement in planning_store.STATE_FITS_KIND:
            conn.execute(statement)

    return around


def emptied(half: str) -> Callable[[sqlite3.Connection, store_steps.Context], None]:
    """A step that leaves one half of the trigger keeping each kind in its states in
    place, under its name, refusing nothing."""

    def write(conn: sqlite3.Connection, _context: store_steps.Context) -> None:
        name = f"work_items_state_fits_kind_{half}"
        conn.execute(f"DROP TRIGGER {name}")
        conn.execute(
            f"CREATE TRIGGER {name} BEFORE {planning_store.STATE_FITS_KIND_TRIGGERS[name]}"
            " ON work_items BEGIN SELECT 1; END"
        )

    return write


#: For each `fresh-shape` probe, a store that passes the pragmas and fails the probe alone: the
#: fault, and what `fresh-shape` says of it, with the postconditions that fail when
#: `fresh-shape` is not alone.
FRESH_SHAPE_FAULTS = (
    (
        "the update half of the trigger refuses nothing",
        emptied("update"),
        "moving a task into the service state is taken, a fresh store refuses it",
    ),
    (
        "the insert half of the trigger refuses nothing",
        emptied("insert"),
        "inserting a task into the service state is taken, a fresh store refuses it",
    ),
    (
        "the events table refuses an action a fresh store takes",
        rebuilt("work_item_events", "'accepted',", ""),
        "with {'action': 'accepted'} is refused (CHECK constraint failed",
        # `named-estimates` would widen the table again.
        ["fresh-shape", "second-run"],
    ),
    (
        "the states table takes a category the work model retired",
        without_trigger(rebuilt("workflow_states", "'triage',", "'backlog','triage',")),
        "with {'category': 'backlog'} is taken, a fresh store refuses it",
    ),
    (
        "the commits take a hash of six characters",
        rebuilt("commits", "length(hash) BETWEEN 7 AND 64", "length(hash) BETWEEN 6 AND 64"),
        "with {'hash': '000000'} is taken, a fresh store refuses it",
    ),
    (
        "the commits take a hash in capitals",
        rebuilt("commits", " AND hash NOT GLOB '*[^0-9a-f]*'", ""),
        f"with {{'hash': '{'A' * 40}'}} is taken, a fresh store refuses it",
    ),
    (
        "the counts at acceptance refuse the basis started",
        rebuilt("work_item_baselines", "'accepted','started'", "'accepted'"),
        "with {'basis': 'started'} is refused (CHECK constraint failed",
    ),
    (
        "a table holds a CHECK a fresh store does not declare",
        rebuilt(
            "work_item_refs", "value TEXT NOT NULL,", "value TEXT NOT NULL CHECK(value != ''),"
        ),
        "work_item_refs declares 2 CHECK clauses, a fresh store 1",
    ),
)


def several(
    statements: Callable[[dict[str, str]], list[tuple[str, tuple]]], ids: dict[str, str]
) -> Callable[[sqlite3.Connection, store_steps.Context], None]:
    """A step that issues each of `statements`, in order."""

    def write(conn: sqlite3.Connection, _context: store_steps.Context) -> None:
        for sql, parameters in statements(ids):
            conn.execute(sql, parameters)

    return write


def _quiet(sql: str, parameters: tuple) -> list[tuple[str, tuple]]:
    """`sql` on one item, and its word index row marked current again, so the fault
    stays one `indexes` does not see."""

    return [
        (sql, parameters),
        (
            "UPDATE work_item_search_rows SET stale = 0 WHERE work_item_id = ?",
            (parameters[-1],),
        ),
    ]


#: For one clause of a postcondition each, a write after the steps that only that
#: clause sees: the postcondition, what it says, the writes, and every postcondition
#: that fails. Where a second one fails as well, it is the row count of a table the
#: fault had to add to or take from.
CLAUSE_FAULTS: tuple[
    tuple[str, str, Callable[[dict[str, str]], list[tuple[str, tuple]]], list[str]], ...
] = (
    (
        "triage-marks",
        "triage_marks_comment is declared otherwise",
        lambda _ids: [
            ("DROP TRIGGER triage_marks_comment", ()),
            (
                "CREATE TRIGGER triage_marks_comment AFTER INSERT ON work_item_comments"
                " BEGIN SELECT 1; END",
                (),
            ),
        ],
        ["triage-marks"],
    ),
    (
        "known-exceptions",
        "awaiting confirmation [], the oracle expected ['WM-18']",
        lambda ids: [
            ("DELETE FROM work_item_confirmations WHERE work_item_id = ?", (ids["WM-18"],))
        ],
        # The row the table lacks, the row its own postcondition misses and the step a
        # second run would take again to give it back.
        ["row-counts", "known-exceptions", "awaiting-rows", "second-run"],
    ),
    (
        "request-shapes",
        "work_item_waiting_notices takes a row with scope 'other'",
        lambda _ids: [
            ("DROP TABLE work_item_waiting_notices", ()),
            (_UNCHECKED_WAITING, ()),
            (planning_store.WAITING_OPEN_INDEX, ()),
            (planning_store.WAITING_DELIVERED_INDEX, ()),
        ],
        ["fresh-shape", "request-shapes"],
    ),
    (
        "fresh-tables",
        "table stray_rows is not one a fresh store declares",
        lambda _ids: [("CREATE TABLE stray_rows(id INTEGER PRIMARY KEY)", ())],
        ["fresh-shape", "fresh-tables"],
    ),
    (
        "fresh-tables",
        "table work_item_waiting_notices holds 1 rows, not 0",
        lambda ids: [
            (
                "INSERT INTO work_item_waiting_notices(work_item_id,scope,from_call,created_call)"
                " VALUES(?,'tree',0,0)",
                (ids["WM-1"],),
            )
        ],
        ["integrity", "no-old-waiting", "fresh-tables"],
    ),
    (
        "row-counts",
        "commits holds 1 rows, not 0",
        lambda _ids: [
            (
                "INSERT INTO commits(project_id, hash, reported_at)"
                " VALUES('alpha', 'abcdef0', '2026-01-02T03:04:05Z')",
                (),
            )
        ],
        # A commit attached to nothing, which the commits' own postcondition sees too.
        ["row-counts", "commits-attached"],
    ),
    (
        "row-counts",
        "work_item_commits holds 1 rows, not 0",
        lambda ids: [
            (
                "INSERT INTO work_item_commits(work_item_id, commit_id, attached_by)"
                " VALUES(?, 1, 'manual')",
                (ids["WM-9"],),
            )
        ],
        # The attachment names a commit no row holds, which the foreign keys see too.
        ["row-counts", "integrity"],
    ),
    (
        "pending-actions",
        "the request kept-request (cancel) carries a purpose of participation",
        lambda _ids: [
            (
                "UPDATE work_item_requests SET purpose = 'cancel' WHERE request_id = 'kept-request'",
                (),
            )
        ],
        ["pending-actions"],
    ),
    (
        "pending-actions",
        "the history holds 1 action_dropped, not 0",
        lambda ids: [
            (
                "INSERT INTO work_item_events(work_item_id, action, detail)"
                " VALUES(?, 'action_dropped', 'proposed_goal: dropped')",
                (ids["WM-1"],),
            )
        ],
        ["row-counts", "pending-actions"],
    ),
    (
        "baselines",
        "WM-15 holds a count at acceptance and was accepted migrated",
        lambda ids: [
            (
                "INSERT INTO work_item_baselines(work_item_id, tasks, basis, taken_at)"
                " VALUES(?, 3, 'accepted', '2026-01-02T03:04:05Z')",
                (ids["WM-15"],),
            )
        ],
        # A row the migration did not foresee, which `row-counts` counts too.
        ["row-counts", "baselines"],
    ),
    (
        "baselines",
        "WM-9 holds a count at acceptance and is no goal or stage",
        lambda ids: [
            (
                "INSERT INTO work_item_baselines(work_item_id, tasks, basis, taken_at)"
                " VALUES(?, 0, 'started', '2026-01-02T03:04:05Z')",
                (ids["WM-9"],),
            )
        ],
        ["row-counts", "baselines"],
    ),
    (
        "requests-asked",
        "the request kept-request asks the session kept-session",
        lambda _ids: [
            (
                "UPDATE work_item_requests SET addressee = 'kept-session'"
                " WHERE request_id = 'kept-request'",
                (),
            )
        ],
        ["requests-asked"],
    ),
    (
        "requests-asked",
        "requests differ: missing ['kept-request'], extra ['other-request']",
        lambda _ids: [
            (
                "UPDATE work_item_requests SET request_id = 'other-request'"
                " WHERE request_id = 'kept-request'",
                (),
            )
        ],
        ["requests-asked"],
    ),
    (
        "row-counts",
        "work_item_projects holds",
        lambda ids: _quiet(
            "INSERT INTO work_item_projects(work_item_id, project_id, source)"
            " VALUES(?, 'stray', 'named')",
            (ids["WM-9"],),
        ),
        ["row-counts", "task-projects"],
    ),
    (
        "history-keys",
        "no opened record for the container",
        lambda ids: [
            (
                "UPDATE work_item_events SET detail = 'opened elsewhere'"
                " WHERE work_item_id = ? AND action = 'opened'",
                (ids["WM-6"],),
            )
        ],
        ["history-keys"],
    ),
    (
        "containers-unheld",
        "stands in cancelled, not triage",
        lambda ids: [
            (
                "UPDATE work_items SET state_id = (SELECT state_id FROM workflow_states"
                " WHERE workflow_id = work_items.workflow_id AND key = 'cancelled')"
                " WHERE work_item_id = ?",
                (ids["WM-13"],),
            )
        ],
        ["containers-unheld"],
    ),
    (
        "holders",
        "WM-10 reads as closed",
        lambda ids: [
            (
                "UPDATE work_item_events SET created_at = ?"
                " WHERE work_item_id = ? AND action = 'transitioned'",
                (T5, ids["WM-10"]),
            )
        ],
        ["holders"],
    ),
    (
        "holders",
        "the release on WM-21 comes before its last move",
        lambda ids: [
            (
                "UPDATE work_item_events SET id = (SELECT MAX(id) + 1 FROM work_item_events)"
                " WHERE id = (SELECT MAX(id) FROM work_item_events"
                " WHERE work_item_id = ? AND action = 'transitioned')",
                (ids["WM-21"],),
            )
        ],
        ["holders"],
    ),
    (
        "acceptance",
        f"WM-2 has migrated at {T5}, not migrated at {T3}",
        lambda ids: [
            ("UPDATE work_items SET accepted_at = ? WHERE work_item_id = ?", (T5, ids["WM-2"]))
        ],
        ["acceptance"],
    ),
    (
        "indexes",
        "a search for 'searc' finds other items",
        lambda ids: [
            (
                f"DELETE FROM {words.INDEX} WHERE rowid ="
                f" (SELECT id FROM {words.ROWS} WHERE work_item_id = ?)",
                (ids["WM-9"],),
            )
        ],
        # The tables FTS5 keeps the index in are not counted: `indexes` holds the index.
        ["indexes"],
    ),
    (
        "indexes",
        "the index marks",
        lambda _ids: [(f"INSERT INTO {words.ROWS}(work_item_id, stale) VALUES('nobody', 0)", ())],
        ["row-counts", "indexes"],
    ),
    (
        "identities",
        "the set of space and number pairs changed",
        lambda ids: [("UPDATE work_items SET number = 99 WHERE work_item_id = ?", (ids["WM-9"],))],
        ["identities"],
    ),
    (
        "identities",
        "changed its labels",
        lambda ids: _quiet(
            "UPDATE work_items SET labels = '[ ]' WHERE work_item_id = ?", (ids["WM-9"],)
        ),
        ["identities"],
    ),
    (
        "identities",
        "changed its checklist",
        lambda ids: [
            ("UPDATE work_items SET checklist = '[ ]' WHERE work_item_id = ?", (ids["WM-9"],))
        ],
        ["identities"],
    ),
    (
        "identities",
        "changed its checklist beyond the claims released",
        lambda ids: [
            (
                "UPDATE work_items SET checklist = json_set(checklist, '$[0].text', 'Look again')"
                " WHERE work_item_id = ?",
                (ids["WM-4"],),
            )
        ],
        ["identities"],
    ),
    (
        "identities",
        "has the labels",
        lambda ids: _quiet(
            """UPDATE work_items SET labels = '["ui"]' WHERE work_item_id = ?""", (ids["WM-6"],)
        ),
        # The kind label `items` adds is gone, which the labels' own postcondition sees too.
        ["identities", "labels-kept"],
    ),
)


class RollbackTests(StoreCase):
    """A failed step or postcondition leaves the store exactly as it was."""

    def assert_untouched(self, before: tuple[int, str], digest: str) -> None:
        self.assertEqual(before, identity(self.path))
        self.assertEqual(digest, file_digest(self.path))
        with self.assertRaises(store.WorkModelMigrationRequiredError):
            store.connect(self.path)

    def own_store(self) -> None:
        """A 2.9 store for one subtest: the fault of one the migration did not refuse
        leaves a migrated store, which the next would find already current."""

        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        self.ids = built(self.path)
        self.file = item_projects_file(self.path, directory.name)

    def refused(self, step: store_steps.Step) -> dict:
        before, digest = identity(self.path), file_digest(self.path)
        with with_step(step), self.assertRaises(store_steps.RunFailedError) as raised:
            self.migrate()
        self.assert_untouched(before, digest)
        self.assertEqual("failed", raised.exception.report["status"])
        return raised.exception.report

    def test_a_step_that_fails_rolls_back_every_step_before_it(self) -> None:
        def broken(_conn: sqlite3.Connection, _context: store_steps.Context) -> None:
            raise RuntimeError("the disk is full")

        report = self.refused(store_steps.Step("item-projects", "broken", broken))
        self.assertEqual(["item-projects"], report["failed"])
        self.assertIn("the disk is full", report["steps"][-1]["error"])
        self.assertEqual([], report["postconditions"])

    def test_a_failed_run_leaves_the_quota_names_as_2_9_left_them(self) -> None:
        """At 17 the run renames the names' key before the step that fails, and the
        rollback takes the rename back; at 18 there is nothing to rename."""

        def broken(_conn: sqlite3.Connection, _context: store_steps.Context) -> None:
            raise RuntimeError("the disk is full")

        for schema, key in ((17, "organization"), (18, "account")):
            with self.subTest(schema=schema):
                directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
                self.addCleanup(directory.cleanup)
                self.path = os.path.join(directory.name, "valkama.sqlite3")
                self.ids = built(self.path, schema)
                self.file = item_projects_file(self.path, directory.name)
                report = self.refused(store_steps.Step("item-projects", "broken", broken))
                [quota_names] = [step for step in report["steps"] if step["name"] == "quota-names"]
                self.assertEqual(schema == 17, quota_names["needed"])
                self.assertEqual(schema, identity(self.path)[0])
                self.assertEqual(
                    QUOTA_NAMES,
                    [
                        tuple(row)
                        for row in self.read(
                            f"SELECT {key}, name, updated_at FROM quota_account_names ORDER BY 1"
                        )
                    ],
                )

    def test_each_postcondition_refuses_a_store_that_breaks_it(self) -> None:
        for name, sql, parameters in FAULTS:
            with self.subTest(postcondition=name):
                self.own_store()
                write = writing(sql, parameters(self.ids))
                report = self.refused(store_steps.Step("fault", name, write))
                self.assertIn(name, report["failed"])
                failed = next(entry for entry in report["postconditions"] if entry["name"] == name)
                self.assertFalse(failed["passed"])
                self.assertTrue(failed["error"])

    def assert_only(self, step: store_steps.Step, failed: list[str], name: str, says: str) -> None:
        report = self.refused(step)
        self.assertEqual(failed, report["failed"])
        entry = next(entry for entry in report["postconditions"] if entry["name"] == name)
        self.assertIn(says, entry["error"])

    def test_fresh_shape_probes_each_check_and_both_halves_of_the_trigger(self) -> None:
        for title, write, says, *failed in FRESH_SHAPE_FAULTS:
            with self.subTest(fault=title):
                self.own_store()
                self.assert_only(
                    once(title, write),
                    failed[0] if failed else ["fresh-shape"],
                    "fresh-shape",
                    says,
                )

    def test_each_clause_refuses_a_store_only_it_sees_broken(self) -> None:
        for name, says, statements, failed in CLAUSE_FAULTS:
            with self.subTest(postcondition=name, says=says):
                self.own_store()
                self.assert_only(once(says, several(statements, self.ids)), failed, name, says)

    def test_no_commit_refs_refuses_refs_that_take_a_commit_again_and_hold_one(self) -> None:
        widened = rebuilt("work_item_refs", "'memory',", "'commit','memory',")

        def write(conn: sqlite3.Connection, context: store_steps.Context) -> None:
            widened(conn, context)
            conn.execute(
                "INSERT INTO work_item_refs(work_item_id, kind, value) VALUES(?, 'commit', ?)",
                (self.ids["WM-9"], "abcdef0"),
            )

        report = self.refused(once("the refs take a commit again", write))
        # `fresh-shape` probes the retired kind, `row-counts` counts the row, `other-refs`
        # finds it on its item and `second-run` sees the rebuild needed again.
        self.assertEqual(
            ["fresh-shape", "row-counts", "no-commit-refs", "other-refs", "second-run"],
            report["failed"],
        )
        entry = next(
            entry for entry in report["postconditions"] if entry["name"] == "no-commit-refs"
        )
        self.assertIn("1 refs of the kind commit are left", entry["error"])
        self.assertIn(
            "work_item_refs takes the kinds ['commit', 'memory', 'session', 'url'],"
            " a fresh store ['memory', 'session', 'url']",
            entry["error"],
        )

    def test_second_run_refuses_a_step_a_second_run_would_take_again(self) -> None:
        step = store_steps.Step("again", "always", again)
        self.assertIn("second-run", self.refused(step)["failed"])

    def test_recovery_point_refuses_a_recovery_point_that_no_longer_holds_the_store(self) -> None:
        def spoil(_conn: sqlite3.Connection, context: store_steps.Context) -> None:
            point = sqlite3.connect(context.recovery_point)
            point.execute("DELETE FROM work_item_comments")
            point.commit()
            point.close()

        # The fault step is one a second run would take again, so `second-run` fails beside it.
        report = self.refused(store_steps.Step("fault", "recovery-point", spoil))
        self.assertEqual(["second-run", "recovery-point"], report["failed"])


class MigratedFromEighteenTests(MigratedStoreTests):
    """The same migration of a store Valkama 2.9.0 left at 18, read back the same way."""

    SCHEMA = 18


class EitherStartTests(unittest.TestCase):
    """A store a 2.9 build left at 17 and the same store carried to 18 by 2.9.0, each
    migrated at one moment, are one store at this build's schema, the quota names
    included: schema 18's step brings the first where the second already stands."""

    def migrated(self, source: str, directory: str) -> list[str]:
        path = store.copy_store(source, directory)
        if os.path.basename(directory) == "18":
            schema17.raise_to_18(path)
        file = item_projects_file(path, directory)
        minted = itertools.count(1)
        with (
            mock.patch.object(
                model, "new_id", lambda: f"00000000-0000-4000-9000-{next(minted):012d}"
            ),
            mock.patch.object(
                utc,
                "now",
                return_value=datetime.datetime(2026, 11, 18, 12, tzinfo=datetime.UTC),
            ),
        ):
            report = store.migrate_work_model(path, item_projects=file)
        self.assertEqual("migrated", report["status"])
        self.assertEqual(int(os.path.basename(directory)), report["schema"]["from"])
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            self.assertEqual(
                QUOTA_NAMES,
                conn.execute(
                    "SELECT account, name, updated_at FROM quota_account_names ORDER BY 1"
                ).fetchall(),
            )
            lines = [
                line for line in conn.iterdump() if line not in {"BEGIN TRANSACTION;", "COMMIT;"}
            ]
        finally:
            conn.close()
        # The catalog's own order is when each object was made, which is not the store.
        return sorted(lines)

    def test_a_store_at_17_and_at_18_migrate_to_one_store(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        source = os.path.join(directory.name, "source", "valkama.sqlite3")
        os.makedirs(os.path.dirname(source))
        build(source)
        registry(self, directory.name)
        from_17 = self.migrated(source, os.path.join(directory.name, "17"))
        from_18 = self.migrated(source, os.path.join(directory.name, "18"))
        self.assertEqual(from_17, from_18)


class CommandTests(StoreCase):
    """`valkama migrate work-model`, end to end through the command line."""

    def run_command(self, *arguments: str) -> tuple[int, dict | str]:
        output = io.StringIO()
        with (
            mock.patch.dict(os.environ, {"VALKAMA_DB": self.path}),
            contextlib.redirect_stdout(output),
        ):
            try:
                cli.main(["migrate", "work-model", "--item-projects", self.file, *arguments])
                code = 0
            except SystemExit as exit_:
                code = exit_.code if isinstance(exit_.code, int) else 1
                if not isinstance(exit_.code, int) and exit_.code:
                    return code, str(exit_.code)
        text = output.getvalue()
        return code, json.loads(text) if text else ""

    def test_the_command_migrates_the_configured_store(self) -> None:
        code, report = self.run_command()
        self.assertEqual(0, code)
        assert isinstance(report, dict)
        self.assertEqual(("migrated", self.path), (report["status"], report["store"]))
        self.assertEqual(store.STORE_SCHEMA_VERSION, identity(self.path)[0])
        code, again = self.run_command()
        assert isinstance(again, dict)
        self.assertEqual((0, "current"), (code, again["status"]))

    def test_a_dry_run_migrates_a_copy_and_only_reads_the_store(self) -> None:
        before, digest = identity(self.path), file_digest(self.path)
        into = os.path.join(self.directory.name, "trial")
        code, report = self.run_command("--dry-run", "--into", into)
        self.assertEqual(0, code)
        assert isinstance(report, dict)
        self.assertEqual(
            (True, True, "migrated"), (report["dry_run"], report["kept"], report["status"])
        )
        self.assertEqual("copy", report["phases"][0]["name"])
        copy = os.path.join(into, "valkama.sqlite3")
        self.assertEqual(copy, report["store"])
        self.assertEqual(store.STORE_SCHEMA_VERSION, identity(copy)[0])
        self.assertTrue(os.path.isdir(os.path.join(into, "backups")))
        self.assertEqual((before, digest), (identity(self.path), file_digest(self.path)))
        self.assertFalse(os.path.exists(os.path.join(self.directory.name, "backups")))

    def test_a_dry_run_without_a_directory_leaves_nothing_behind(self) -> None:
        before = listed(self.directory.name)
        code, report = self.run_command("--dry-run")
        assert isinstance(report, dict)
        self.assertEqual((0, False), (code, report["kept"]))
        self.assertFalse(os.path.exists(report["store"]))
        self.assertEqual(before, listed(self.directory.name))

    def test_a_failed_run_prints_its_report_and_exits_1(self) -> None:
        step = store_steps.Step("again", "always", again)
        with with_step(step):
            code, report = self.run_command()
        assert isinstance(report, dict)
        self.assertEqual((1, "failed", ["second-run"]), (code, report["status"], report["failed"]))
        self.assertEqual(17, identity(self.path)[0])

    def test_a_store_older_than_2_9_is_refused_by_name(self) -> None:
        os.remove(self.path)
        schema17.build(self.path)
        code, message = self.run_command()
        self.assertEqual(1, code)
        self.assertIn("open it with Valkama 2.9 first", str(message))

    def test_into_without_a_dry_run_is_refused(self) -> None:
        with self.assertRaises(SystemExit) as raised, contextlib.redirect_stderr(io.StringIO()):
            cli.main(["migrate", "work-model", "--into", self.directory.name])
        self.assertEqual(2, raised.exception.code)
        self.assertEqual(17, identity(self.path)[0])

    def test_the_capabilities_name_the_command(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            cli.main(["capabilities"])
        self.assertIn("migrate", json.loads(output.getvalue())["commands"])


#: The refusal while a server may still hold the store, with the seconds since its last
#: tick and the seconds left to wait, which add up to the three minutes a tick lasts.
LIVE_SERVER = re.compile(
    r"a Valkama server was running (\d+) s ago: .*stop the listener and .*client.*,"
    r" wait (\d+) s and run this again; nothing was written"
)


class LiveServerTests(StoreCase):
    """A server that ticked the liveness file within three minutes may still hold the store."""

    def seen(self, seconds_ago: float) -> None:
        liveness.tick(self.path, time.time() - seconds_ago)

    def test_a_server_seen_30_s_ago_refuses_the_command_before_any_write(self) -> None:
        self.seen(30)
        before = listed(self.directory.name)
        digests = file_digest(self.path), file_digest(liveness.path_for(self.path))
        output = io.StringIO()
        with (
            mock.patch.dict(os.environ, {"VALKAMA_DB": self.path}),
            contextlib.redirect_stdout(output),
            self.assertRaises(SystemExit) as raised,
        ):
            cli.main(["migrate", "work-model", "--item-projects", self.file])
        message = str(raised.exception.code)
        match = LIVE_SERVER.fullmatch(message)
        assert match is not None, message
        ago, wait = int(match[1]), int(match[2])
        self.assertTrue(30 <= ago < 40, message)
        self.assertEqual(180, ago + wait)
        report = json.loads(output.getvalue())
        self.assertEqual(("refused", message), (report["status"], report["message"]))
        self.assertNotIn("recovery_point", report)
        self.assertEqual(
            digests, (file_digest(self.path), file_digest(liveness.path_for(self.path)))
        )
        self.assertEqual(17, identity(self.path)[0])
        self.assertFalse(os.path.exists(os.path.join(self.directory.name, "backups")))
        # The migration lock leaves its file; nothing else appears beside the store.
        self.assertEqual(
            {"valkama.sqlite3.migration.lock"}, set(listed(self.directory.name)) - set(before)
        )

    def test_the_refusal_comes_before_the_conditions_read_from_the_store(self) -> None:
        self.seen(30)
        with (
            mock.patch.object(store, "_preconditions") as preconditions,
            self.assertRaises(store.WorkModelPreconditionError) as raised,
        ):
            self.migrate()
        preconditions.assert_not_called()
        self.assertEqual("refused", raised.exception.report["status"])

    def test_a_server_last_seen_10_min_ago_lets_the_migration_run(self) -> None:
        self.seen(600)
        report = self.migrate()
        self.assertEqual("migrated", report["status"])
        self.assertEqual(store.STORE_SCHEMA_VERSION, identity(self.path)[0])

    def test_a_copy_that_brought_the_ticks_of_a_live_store_migrates_at_once(self) -> None:
        self.seen(30)
        live = self.path
        copy = store.copy_store(live, os.path.join(self.directory.name, "copy"))
        self.assertTrue(liveness.copy_for(live, copy))
        with self.assertRaises(store.WorkModelPreconditionError):
            store._refuse_a_live_server(live, {})
        report: dict = {}
        store._refuse_a_live_server(copy, report)
        self.assertEqual({}, report)
        liveness.tick(copy, time.time())
        with self.assertRaises(store.WorkModelPreconditionError):
            store._refuse_a_live_server(copy, report)

    def test_a_dry_run_migrates_a_copy_while_a_server_holds_the_store(self) -> None:
        self.seen(30)
        digest = file_digest(self.path)
        into = os.path.join(self.directory.name, "trial")
        output = io.StringIO()
        with (
            mock.patch.dict(os.environ, {"VALKAMA_DB": self.path}),
            contextlib.redirect_stdout(output),
        ):
            cli.main(
                ["migrate", "work-model", "--item-projects", self.file, "--dry-run", "--into", into]
            )
        report = json.loads(output.getvalue())
        self.assertEqual((True, "migrated"), (report["dry_run"], report["status"]))
        self.assertFalse(os.path.exists(liveness.path_for(report["store"])))
        self.assertEqual((17, digest), (identity(self.path)[0], file_digest(self.path)))


def old_sqlite_refusal(found: str) -> str:
    """The refusal the migration gives on the SQLite `found`, written out in full."""

    return (
        f"this Python runs SQLite {found}, and the work-model migration needs SQLite 3.47.1"
        " or newer: run it again with a Python whose SQLite is 3.47.1 or newer;"
        " nothing was written"
    )


class OldSqliteTests(StoreCase):
    """A SQLite older than 3.47.1 refuses the migration; the version is made up here."""

    def running(self, version: str) -> contextlib.AbstractContextManager[Any]:
        return mock.patch.object(store, "_running_sqlite", return_value=version)

    def command(self, *arguments: str) -> tuple[str, dict]:
        """Run the command expecting its refusal: the exit's message and the report."""

        output = io.StringIO()
        with (
            mock.patch.dict(os.environ, {"VALKAMA_DB": self.path}),
            contextlib.redirect_stdout(output),
            self.assertRaises(SystemExit) as raised,
        ):
            cli.main(["migrate", "work-model", "--item-projects", self.file, *arguments])
        return str(raised.exception.code), json.loads(output.getvalue())

    def test_sqlite_3_47_0_refuses_the_command_before_any_write(self) -> None:
        before, digest = listed(self.directory.name), file_digest(self.path)
        with self.running("3.47.0"):
            message, report = self.command()
        self.assertEqual(old_sqlite_refusal("3.47.0"), message)
        self.assertEqual(("refused", message), (report["status"], report["message"]))
        self.assertEqual("3.47.0", report["environment"]["sqlite"])
        self.assertEqual({"from": 17, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        self.assertEqual(self.path, report["store"])
        self.assertNotIn("recovery_point", report)
        self.assertEqual([], report["steps"])
        self.assertEqual((17, digest), (identity(self.path)[0], file_digest(self.path)))
        # Refused before the migration lock: not even its file appears beside the store.
        self.assertEqual(before, listed(self.directory.name))

    def test_sqlite_3_47_0_refuses_a_dry_run_before_the_copy(self) -> None:
        before, digest = listed(self.directory.name), file_digest(self.path)
        into = os.path.join(self.directory.name, "trial")
        with (
            self.running("3.47.0"),
            mock.patch.object(store, "copy_store", wraps=store.copy_store) as copy,
        ):
            message, report = self.command("--dry-run", "--into", into)
        self.assertEqual(old_sqlite_refusal("3.47.0"), message)
        self.assertEqual(
            (True, os.path.abspath(self.path), "refused", message),
            (report["dry_run"], report["source"], report["status"], report["message"]),
        )
        copy.assert_not_called()
        self.assertFalse(os.path.exists(into))
        self.assertEqual((17, digest), (identity(self.path)[0], file_digest(self.path)))
        self.assertEqual(before, listed(self.directory.name))

    def test_the_versions_are_compared_by_number(self) -> None:
        for found in ("3.45.1", "3.47.0", "3.5.9"):
            with self.subTest(found=found), self.running(found):
                report: dict[str, Any] = {}
                with self.assertRaises(store.WorkModelPreconditionError) as raised:
                    store.refuse_an_old_sqlite(report)
                self.assertEqual(old_sqlite_refusal(found), str(raised.exception))
                self.assertEqual("refused", raised.exception.report["status"])
        for found in ("3.47.1", "3.53.4", "3.100.0", "4.0.0"):
            with self.subTest(found=found), self.running(found):
                report = {}
                store.refuse_an_old_sqlite(report)
                self.assertEqual({}, report)

    def test_sqlite_3_47_1_lets_the_migration_run(self) -> None:
        with self.running("3.47.1"):
            report = self.migrate()
        self.assertEqual(
            ("migrated", "3.47.1"), (report["status"], report["environment"]["sqlite"])
        )
        self.assertEqual(store.STORE_SCHEMA_VERSION, identity(self.path)[0])

    def test_a_current_store_is_reported_current_on_any_sqlite(self) -> None:
        with self.running("3.47.1"):
            self.migrate()
        with self.running("3.47.0"):
            self.assertEqual("current", self.migrate()["status"])


if __name__ == "__main__":
    unittest.main()
