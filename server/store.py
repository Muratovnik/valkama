"""SQLite storage: the schema, the order a store is brought up in, and the connection.

Everything else in the package reads and writes through `connect()`, or reads a
store that bring-up already finished through `connect_for_read()`, and what
this module owns above all is the *order* of that bring-up: which check refuses
before the first write, when the recovery point is taken, what runs inside the
one transaction, and that the generation stamp is the last statement in it.
That order is a single sequence with no seams, so it stays legible in one
place -- `connect()`, read top to bottom.

The mechanics each step needs live beside it rather than in it: `store_adoption`
moves a directory an earlier generation wrote, `store_backups` makes and
verifies the recovery point, `store_lock` serializes the processes doing any of
this, and `store_rename` carries a store off the former product name. This
module keeps what only it can own -- the schema, the ratchet, the store's own
path, and the sequence.

It depends on the platform schema owners and on those four, and on nothing else
in the server, which is what lets the rest of the package be split up around it.
"""

from __future__ import annotations

import contextlib
import dataclasses
import math
import os
import platform
import shutil
import sqlite3
import sys
import tempfile
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from typing import Any

from . import (
    git_worktrees,
    store_adoption,
    store_backups,
    store_guard,
    store_lock,
    store_rename,
    store_shape,
    store_steps,
    utc,
)
from .analytics import store as analytics_store
from .executions import store as execution_store
from .ops import configuration
from .planning import (
    check_receipts,
    conditions_migration,
    description_versions,
    discussion_history,
    item_projects_map,
    named_estimates,
    work_model_migration,
)
from .planning import images as planning_images
from .planning import store as planning_store
from .planning import words as planning_words
from .platform import core as platform_core
from .platform import migrations as platform_migrations
from .quota import store as quota_store
from .schema_script import execute_script
from .sqlite_snapshot import begin_write, immediate_write
from .sqlite_uri import file_uri
from .store_identity import metadata as store_metadata
from .store_identity import ownership
from .telemetry import liveness, usage_store

MCP_WRITE_INDEXES = """
CREATE INDEX IF NOT EXISTS execution_events_write_time
    ON execution_events(received_at, id) WHERE kind = 'planning_write';
CREATE INDEX IF NOT EXISTS execution_events_write_item
    ON execution_events(work_item_id, session_id) WHERE kind = 'planning_write';
"""

SCHEMA = (
    planning_store.SCHEMA
    + check_receipts.SCHEMA
    + description_versions.SCHEMA
    + named_estimates.SCHEMA
    + """
CREATE TABLE IF NOT EXISTS sessions(
    id TEXT PRIMARY KEY,
    client TEXT NOT NULL,
    cwd TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    work_item_id TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','ended','failed')),
    attention TEXT NOT NULL DEFAULT '',
    attention_seen INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    last_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    ended_at TEXT,
    parent_session_id TEXT NOT NULL DEFAULT '',
    agent_id TEXT NOT NULL DEFAULT '',
    transcript_path TEXT NOT NULL DEFAULT '',
    client_version TEXT NOT NULL DEFAULT '',
    opened_in TEXT NOT NULL DEFAULT '',
    opened_host TEXT NOT NULL DEFAULT '',
    opened_folder TEXT NOT NULL DEFAULT '',
    host_session_id TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS session_events(
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    klass TEXT NOT NULL CHECK(klass IN ('analytics','stream')),
    kind TEXT NOT NULL,
    tool TEXT NOT NULL DEFAULT '',
    server TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS session_events_session ON session_events(session_id, id);
CREATE INDEX IF NOT EXISTS session_events_klass ON session_events(klass, id);
"""
    # The execution tree: what clients reported through their hooks, and every
    # Planning write call with the identity it carried. Appended to and never
    # edited, which the two triggers hold. Nothing here points out: history
    # outlives a deleted work item, and a replayed event must not fail on a
    # session row that has not been written yet. Planning rows point in.
    + """
CREATE TABLE IF NOT EXISTS execution_events(
    id INTEGER PRIMARY KEY,
    event_uid TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    identity_state TEXT NOT NULL,
    identity_source TEXT NOT NULL,
    delivery TEXT NOT NULL DEFAULT 'direct',
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    occurred_at TEXT,
    spooled_at TEXT,
    client TEXT,
    client_version TEXT,
    hook_event TEXT,
    tool TEXT,
    session_id TEXT,
    agent_id TEXT,
    agent_type TEXT,
    parent_session_id TEXT,
    turn_id TEXT,
    tool_use_id TEXT,
    permission_mode TEXT,
    model TEXT,
    source TEXT,
    reason TEXT,
    cwd TEXT,
    transcript_path TEXT,
    archive_path TEXT,
    archive_sha256 TEXT,
    work_item_id TEXT
);
CREATE INDEX IF NOT EXISTS execution_events_session
    ON execution_events(session_id, id) WHERE session_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS execution_events_append_only_update
BEFORE UPDATE ON execution_events
BEGIN
    SELECT RAISE(ABORT, 'execution_events is append-only');
END;
CREATE TRIGGER IF NOT EXISTS execution_events_append_only_delete
BEFORE DELETE ON execution_events
BEGIN
    SELECT RAISE(ABORT, 'execution_events is append-only');
END;
"""
    # After both of the tables it points at: an execution names a work item and
    # the sessions that carried it, and a foreign key wants its target to exist.
    + MCP_WRITE_INDEXES
    + execution_store.SCHEMA
    + platform_core.SCHEMA
    # The owner's Windows alert settings, added with schema 10: one row, and no
    # row means the defaults `alerts.settings` keeps. Additive and empty in an
    # upgraded store, so this script is the whole of its migration.
    + """
CREATE TABLE IF NOT EXISTS owner_alert_settings(
    key TEXT PRIMARY KEY CHECK(key='settings'),
    record_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""
    # How much was worked on what, added with schema 11. Additive and empty in an
    # upgraded store, so this script is the whole of its migration.
    + usage_store.SCHEMA
    # How often each analytics surface was opened, added with schema 16. Additive
    # and empty in an upgraded store, so this script is the whole of its migration.
    + analytics_store.SCHEMA
    # The quota accounts, samples and settings, added with schema 17. Additive and empty in an
    # upgraded store, so this script is the whole of its migration, but for schema 18's
    # rename of the names' key (`quota_store.migrate`).
    + quota_store.SCHEMA
)


# The store's own schema generation, stamped into `PRAGMA user_version`. The
# lifecycle and registry meanings share this ratchet. Raise it in the same
# commit that changes what an existing row means,
# and a build made before that change refuses the store instead of reading it
# wrongly. Migrations here are forward-only and idempotent, which is why an
# older build gets away with so much: it is the change of meaning, not the added
# column, that this number exists to stop.
#
# Note what it cannot do. It is read when a process opens the store, so it
# governs a server that is spawned old -- a checkout moved back, an installed
# copy left behind. A server that was current when it started and went stale
# while it ran already holds its connection; `static_assets.SourceWatch` is what
# notices that one.
#
# 9 dropped the extension registry's tables, the module rows with their audit,
# and `integration_settings`. A build at 8 would create them again, empty, and
# stamp the store back to 8; the ratchet makes it refuse a store at 9 instead.
#
# 10 made a comment either the root of a thread or a reply under one, put a
# person's own option and per-field notes into an answer beside its `_note`, and
# let an answer be replaced. A build at 9 would show a reply as a root of its
# own, read the new answer keys as fields its own interface then refuses, carry
# replies away from their root in a merge, and accept a note in place of a
# required field; the ratchet makes it refuse a store at 10 instead.
#
# 11 added the usage tables, and no existing row changed its meaning. It is raised
# so the upgrade takes a recovery point of its own, and because a build at 10 would
# run on while nothing keeps those tables current, which reads as work that stopped.
#
# 12 let a question stand on a root comment as the list of choices under it
# (`work_item_requests.comment_id`), added the `mentioned` event and a person's
# pins (`pinned_work_items`). A build at 11 would refuse a whole card over the
# event it does not know, raise an alert for a list as if it were a question
# waiting on the person, and carry a list away from its comment in a merge; the
# ratchet makes it refuse a store at 12 instead.
#
# 13 added what a session follows beside what it holds (`work_item_subscriptions`)
# and a comment that waits for a reply (`work_item_comments.awaits_reply`, 0 on
# every comment there was), with an index of the links by the item they point to.
# No existing row changed its meaning. It is raised so the upgrade takes a recovery
# point of its own, and because a build at 12 would leave a merged item's
# subscriptions on the closed duplicate and never let a lapsed one go, so a session
# would go on hearing an item it had left.
#
# 14 added the pictures pasted into an item's text (`work_item_images`), whose files
# live in `images/` beside the store. No existing row changed its meaning. It is
# raised so the upgrade takes a recovery point of its own, and because a build at
# 13 would delete an item and leave its pictures' files behind, and a screenshot
# that outlives the item it was pasted into is what deleting the item promised to
# take away. 14 also lets a summary and a description mention other items: a
# `mentioned` event's detail is then `description:` and the id of the item whose
# description named it, where every earlier one was a comment's id, which a build
# at 13 reads as a number and refuses the whole card over.
#
# 15 added the `labels_changed` event, the label set before and after an edit that
# changed it. The event table is rebuilt for its CHECK, so the upgrade takes a
# recovery point of its own, and a build at 14 would refuse a whole card over the
# event it does not know; the ratchet makes it refuse a store at 15 instead.
#
# 16 counts a request once in the whole store: `usage_requests` is keyed by the request
# alone, where every run kept its own rows, and the upgrade keeps one row of each request
# several runs counted. A build at 15 would take a request another run counts for one
# its own run never counted, add its tokens again, and lose its own row to the key
# without a word (`INSERT OR IGNORE`). 16 also gives a usage run the
# reading its rows came from (every run stale after the upgrade, so the reader reads it
# again), the requests each run left to another (`usage_yields`, empty until the runs are
# read again), a segment the columns its later dimensions fill, and Analytics the counts of
# how often each of its surfaces was opened (`analytics_surface_uses`, empty).
#
# 17 added the subscription quota's accounts, the owner's names for them, samples, the
# alerts given about them and the owner's settings for its sources (`quota_accounts`,
# `quota_account_names`, `quota_samples`, `quota_alerts`, `quota_settings`), empty in an
# upgraded store, and no existing row changed its meaning.
# It is raised so the upgrade takes a recovery point of its own, and because what opens
# a store without bringing it up -- a hook's `ingest.open_light`, the listener's reader,
# `open_read_only` -- takes the stamp for the catalog: a quota source of this build would
# write into a store at 16 that has no quota tables yet, where stamped 17 it waits for a
# full open, and a build at 16 would keep samples past their year.
#
# 18 renamed the key of the owner's names for the quota accounts (`quota_account_names`)
# from `organization` to `account`: a name is given to an account, by its organization
# and its UUID or weekly reset, as well as to an organization, and every name there was
# keeps its organization's id as its key. It is raised so the upgrade takes a recovery
# point of its own, and because a build at 17 reads and writes the names by the column
# `organization`, so every name it read or wrote in a store at 18 would fail; the
# ratchet makes it refuse the store instead, and what opens a store without bringing it
# up waits on a store at 17 for a full open.
#
# 19 is the work model: eight categories in place of `backlog` and `queued` with a
# service state beside them in every workflow, the `container` kind in place of
# `epic`, the `accepted`, `opened` and `child_left` events, and a trigger that keeps a
# container out of the states work is held in. Existing rows change their meaning, so
# no build before it may read a store at 19, and this one opens a store Valkama 2.9
# left, at 17 or at 18, only once `migrate work-model` has carried it forward.
#
# 20 stores how a request on a closed item ended. A close writes every request still
# pending on its item `expired`, as `item_completed` or `item_cancelled`, where a
# build at 19 left the row pending and read it `task_closed` while the item stayed
# closed; a request also names its `purpose`. A build at 19 would read a request
# ended by a close as pending again once its item reopened, and refuse the whole
# request over a reason it does not know; the ratchet makes it refuse a store at 20.
#
# 21 keeps the owner's participation setting and the rules of the labels
# (`participation_settings`, `label_settings`), empty in a migrated store, which reads
# as the default set. The owner sets there where an agent's decision waits for them; a
# build at 20 would read none of it and let an agent go ahead where the owner chose to
# decide, so the ratchet makes it refuse a store at 21. The same schema marks the
# decisions an agent took on its own (`agent_decisions`), and holds the writes that wait
# for the owner's answer (`pending_actions`, named by their questions' `action_id`), both
# empty in a migrated store.
#
# 22 keeps how many tasks stood under a goal or stage when it was accepted, or when the
# first task under one accepted empty started (`work_item_baselines`), empty in a
# migrated store: every acceptance 2.9 left is `migrated`, and its count is not known.
# A write that accepts a goal or stage, starts the first task under it, or takes its
# acceptance away (triage, deferred) takes or drops its row; a build at 21 would do
# neither and leave a row standing for an acceptance that no longer holds, or none for
# one that does, so the ratchet makes it refuse a store at 22.
#
# 23 keeps the marks a triage review leaves on the items it saw (`triage_marks`), empty
# in a migrated store, and the five triggers through which the store takes a mark away
# when the item leaves triage, moves under a goal or out of one, or gains a comment, a
# thread or a question to the owner. A store a build at 22 brought to its number has
# neither, and would pass for current; the ratchet makes this build refuse it, and a
# build at 22 refuse a store at 23.
#
# 24 stores, beside a text the service composes for a person, the key and values the
# interface says it from in the reader's language (`planning.composed`): the prompt of a
# question it asks (`work_item_requests.prompt_key`, `prompt_values`) and what the
# summary of agent decisions says (`agent_decisions.what_key`, `what_values`), null on
# a text an agent wrote. A build at 23 would write every new prompt and mark without
# them, and its rows would read in English alone; the ratchet makes it refuse a store at
# 24. The work-model migration carries a store at 18 straight to 24, and one at 17 too,
# through 18's rename first; the requests it carries keep their text and gain no key.
#
# 25 lets work put off come back after a count of new comments, alone or with a day or a
# time, whichever comes first: a condition (`work_item_deferrals`) gains the count
# (`until_comments`) and the newest comment's id when it started (`comments_after`), and
# may hold no moment and no item. A build at 24 reads every condition by its moment or its
# item, so it would take a count alone for an item it cannot name and never bring that
# work back; the ratchet makes it refuse a store at 25. The work-model migration creates
# the table empty from the fresh declaration, and carries a store at 18 straight to 25.
#
# 26 keeps two waits apart on a run: the time a subagent's or a child thread's run waited
# for its main agent (`usage_runs.parent_seconds`), and the time a run waited for its own
# background work after its turn ended (`usage_runs.background_seconds`). A build at 25
# would leave both at 0 on every run it reads while it wrote that time as a person's, a
# subagent's or work; the ratchet makes it refuse a store at 26. The work-model migration
# appends both columns in a step of its own (`USAGE_COLUMNS`) and carries a store at 18
# straight to 26.
#
# 27 keeps what each segment's tokens were in the model's context: its parts
# (`usage_context_parts`), each skill's share of a run's listing by version
# (`usage_skill_listing_shares`) and what the requests spent while a skill ran
# (`usage_skill_windows`), and lets Analytics count an opening of its context composition
# section (`context_open` in `analytics_surface_uses`). A build at 26 would write segments
# with no parts while a reading at 27 marks their runs current, and would refuse to count the
# section; the ratchet makes it refuse a store at 27. The work-model migration creates the
# tables and widens the kinds in steps of their own (`USAGE_CONTEXT`, `ANALYTICS_KINDS`) and
# carries a store at 18 straight to 27. A store Valkama 3.0 left, at 25, is refused with
# `ReleaseMigrationRequiredError` until `migrate 3.1` carries it to 27 with schema 26's
# columns and the same steps (`migrate_release_3_1`).
#
# 28 keeps each run's timeline: its state track (`usage_run_states`) and its call track
# (`usage_run_calls`), written in the transaction that writes the run's segments, and on a
# run the run that launched it and the call that did (`usage_runs.parent_run_id`,
# `usage_runs.launch_call_id`). A build at 27 would go on writing segments with no tracks
# beside them and leave a stale open part of a track standing; the ratchet makes it refuse a
# store at 28. Both migrations create the tables in a step of their own (`USAGE_TIMELINE`)
# and append the columns with `USAGE_COLUMNS`: the work-model migration carries a store at
# 18 straight to 28, and `migrate 3.1` one at 25. Reading 7 makes every run read before
# stale: `migrate 3.1` reads each again into both tracks before it lets the store go, and
# the server's reader does so for a store already at 28. Until then a run read before has
# empty tracks, and its new records add none.
#
# 29 keeps the measured holding intervals of each call and the precise times of hooks
# associated with calls. The new table is added by USAGE_HOLDS, and reading 8 fills it
# and the hook rows when the 3.1 migration reads the runs again.
#
# 30 widens the Analytics counters' CHECK to record openings of Timeline and Waits
# and successful reads by their CLI commands. ANALYTICS_KINDS copies the earlier counts
# into the widened table on both supported migration paths. Valkama 3.1.0 leaves a store
# here, which `migrate 3.2` carries to this build.
#
# 33 adds three things, each in a step of `LINE_3_2_STEPS` in this order. The watches set
# on work items (`work_item_watches`, `planning.watches`) and the four events that record
# one set and how it ended (`watch_set`, `watch_fired`, `watch_expired`,
# `watch_cancelled`), in `WATCHES`, which creates the table and widens the events' CHECK.
# An option of a question that carries Valkama writes the owner's choice of it carries out
# (`planning.option_actions`): the requests' column of what an answer carried out
# (`option_results`) and the event that records each action (`option_action`), in
# `OPTION_RESULTS`. The key and values a watch's outcome was composed from beside its
# English (`work_item_watches.outcome_key` and `outcome_values`, `planning.composed.OUTCOMES`),
# so the interface says how a watch ended in the reader's language, in `WATCH_OUTCOMES`,
# after the watches' step has created the table without them. A build at 30 would neither
# fire nor expire a watch, would refuse to write beside its events and would carry out
# nothing an answer chose; the ratchet makes it refuse a store at 33. Builds of the 3.2 line
# made before 3.1.0 took 30 numbered these at 30 to 32, so 31 and 32 name no released
# declaration and a store at either is refused. The work-model migration carries a store at
# 18 straight to 33, `migrate 3.1` one at 25, and `migrate 3.2` one 3.1.0 left at 30.
# 34 adds check receipts, description history and anonymous tunnel read counts.
# Stores from the schema-33 preview keep their watches, outcomes and option results on the same explicit 3.2 route.
# 35 keeps historical thread decisions in the event stream alone.
# 36 keeps the estimates agents name as they take work (`planning.named_estimates`), with their
# event and the setting that requires them, gives the read of closed items two indexes of the
# history (`planning.store.CLOSING_INDEXES`), lets a quota sample say it was read from a
# Codex rollout, and lets a watch wait on a script the owner approved,
# with the runner's last pass. The counts of Analytics take a
# kind by what its name looks like, no longer by a list of them (`analytics.store`). No earlier
# row changes: a sample kept as `import` stays so.
# 37 keeps a condition by its kind's name and parameters as JSON, on a watch and on work put
# off alike, with how its last check went (`planning.conditions`), so that a new kind is a
# change of the code alone. A put-off gains room for a condition, for what is done once it
# comes and for the acceptance its item had, which the step reads from the history. The owner's
# approval of scripts is gone with its tables; registered checks have one of their own, and so
# have the outcomes of returns. `planning.conditions_migration` is the step.
STORE_SCHEMA_VERSION = 37


class StoreTooNewError(RuntimeError):
    """This build is older than the store it was pointed at."""

    def __init__(self, stored: int, supported: int) -> None:
        super().__init__(
            f"this store is at schema {stored} and this build understands {supported}."
            " It was written by a newer Valkama, so opening it here could misread"
            " rows a later version defined. Restart the client so it spawns the"
            " release the launcher now pins; if that release is the one refusing,"
            " pin a newer one with `launcher install`."
        )
        self.stored = stored
        self.supported = supported


#: The schema Valkama 2.9.0 leaves a store at, and the one a 2.9 build before its
#: schema 18 left: the work-model migration carries a store at either, the older
#: through schema 18's step first. A store of 2.9 at either number holds the word index;
#: 2.8 left 17 without it, so a store of 2.9 at 17 is told apart by that index.
RELEASE_2_9_SCHEMA_VERSION = 18
EARLIER_2_9_SCHEMA_VERSION = 17
SCHEMAS_2_9 = (EARLIER_2_9_SCHEMA_VERSION, RELEASE_2_9_SCHEMA_VERSION)


DEVELOPMENT_SCHEMAS = (*range(19, 25), *range(26, 30), 31, 32)


class StoreTooOldError(RuntimeError):
    """No migration starts at this schema, so this build leaves the store untouched.

    The steps that carried a store from an earlier generation are Valkama 2.9's, and
    that release keeps them: opened there first, the store reaches the shape the
    work-model migration starts from.
    """

    def __init__(self, stored: int) -> None:
        if stored in DEVELOPMENT_SCHEMAS:
            self.stored = stored
            super().__init__(
                f"schema {stored} is an unsupported development schema. Keep the original"
                " store and its images together. Open a separate copy with the build that"
                " created it or restore a pre-upgrade snapshot. Do not edit user_version."
            )
            return
        super().__init__(
            f"this store is at schema {stored} and only a store that Valkama 2.9 left,"
            f" at schema {EARLIER_2_9_SCHEMA_VERSION} or {RELEASE_2_9_SCHEMA_VERSION}"
            " with its word index, can be carried to this build: open it with Valkama 2.9"
            " first."
        )
        self.stored = stored


class WorkModelMigrationRequiredError(RuntimeError):
    """A store Valkama 2.9 left, which this build opens only after the work-model migration.

    Its rows mean what the old model meant, so nothing of this build reads or writes
    them until the one explicit command has carried the store forward.
    """

    def __init__(self, stored: int) -> None:
        super().__init__(
            f"this store is at schema {stored}; run `valkama migrate work-model` once"
            " with its servers stopped (`--stop-servers` does that on Windows, clients left open);"
            " it takes a verified recovery point first"
        )
        self.stored = stored


#: The schema Valkama 3.0 leaves a store at, which `migrate 3.1` carries to this build.
RELEASE_3_0_SCHEMA_VERSION = 25
#: The schema Valkama 3.1 leaves a store at, which `migrate 3.2` carries to this build.
RELEASE_3_1_SCHEMA_VERSION = 30
PREVIEW_3_2_SCHEMA_VERSION = 33
RELEASE_3_2_SCHEMA_VERSION = 34
#: The schema that keeps thread decisions in the history alone, as builds after 3.2.0 left it.
THREADS_RETIRED_SCHEMA_VERSION = 35
#: The schema whose watches wait on scripts the owner approved, before conditions by name.
SCRIPTS_APPROVED_SCHEMA_VERSION = 36
#: What a store at 36 did not have yet, and what those at 34 and 35 did not.
_BEFORE_CONDITIONS = frozenset(planning_store.CONDITION_TABLES) - {"watch_runner"}
_BEFORE_ESTIMATES = _BEFORE_CONDITIONS | {named_estimates.TABLE, "watch_runner"}


class ReleaseMigrationRequiredError(RuntimeError):
    """A store Valkama 3.0 left, which this build opens only after `migrate 3.1`.

    Its runs hold no context parts and miss the columns schema 26 added, so nothing of
    this build reads or writes it until the one explicit command has carried it forward.
    """

    def __init__(self, stored: int) -> None:
        super().__init__(
            f"this store is at schema {stored}; run `valkama migrate 3.1` once"
            " with its servers stopped (`--stop-servers` does that on Windows, clients left open);"
            " it takes a verified recovery point first"
        )
        self.stored = stored


class Release32MigrationRequiredError(RuntimeError):
    """A store at schema 30, 33, 34, 35 or 36 awaiting the explicit 3.2 migration."""

    def __init__(self, stored: int) -> None:
        super().__init__(
            f"this store is at schema {stored}; run `valkama migrate 3.2` once"
            " with its servers stopped (`--stop-servers` does that on Windows, clients left open);"
            " it takes a verified recovery point first"
        )
        self.stored = stored


class WorkModelPreconditionError(RuntimeError):
    """A store a migration does not start on, and why: a 2.9 store the work-model
    migration refuses, or a store either migration finds a server still holding.

    Raised before the recovery point and before any write, so the store is left as
    it was. `report` is the run's report, its status `refused`.
    """

    def __init__(self, message: str, report: dict[str, Any]) -> None:
        super().__init__(message)
        self.report = report


class DanglingReferenceError(RuntimeError):
    """A schema change that would leave rows naming a parent that is not there.

    Raised before the commit, which therefore never happens: the store is left as it
    was before the transaction. `tables` names each table holding such a row.
    """

    def __init__(self, tables: list[str]) -> None:
        super().__init__(
            "the schema change would leave rows naming a missing parent in "
            f"{', '.join(tables)}; it was rolled back and nothing was written"
        )
        self.tables = tables


@contextlib.contextmanager
def schema_change(
    conn: sqlite3.Connection,
    *,
    committing: Callable[[], contextlib.AbstractContextManager[object]] = contextlib.nullcontext,
) -> Iterator[None]:
    """One transaction that may change the schema, by SQLite's procedure for it.

    Foreign keys go off before `BEGIN IMMEDIATE`, where SQLite takes the pragma: a
    table rebuilt inside drops its old copy, and while keys are enforced that drop
    deletes its rows and cascades into every table that references them. A
    transaction that wrote anything, schema or rows, commits only if
    `PRAGMA foreign_key_check` comes back empty; otherwise it rolls back with
    `DanglingReferenceError`. One that wrote nothing commits without the check, which
    reads the whole store under the migration lock. An open of a store that is already
    current must therefore write nothing here: what such a store may still owe, as its
    search does, is written in a transaction of its own after the lock. After the commit,
    or the rollback of a failed change, the keys are on again, as every connection
    of the package holds them.
    `committing` surrounds the check and the commit, for a caller that times them.
    """

    conn.execute("PRAGMA foreign_keys=OFF")
    begin_write(conn)
    try:
        schema = _schema_cookie(conn)
        changes = conn.total_changes
        yield
        with committing():
            if conn.total_changes != changes or _schema_cookie(conn) != schema:
                found = conn.execute("PRAGMA foreign_key_check").fetchall()
                if found:
                    raise DanglingReferenceError(sorted({str(row[0]) for row in found}))
            conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON")


def _schema_cookie(conn: sqlite3.Connection) -> int:
    """The counter SQLite moves on every change to the schema."""

    return int(conn.execute("PRAGMA schema_version").fetchone()[0])


DATA_ROOT = ".valkama"
DATA_PREFIX = "valkama"

# Every store layout this product has written, newest first. Two renames have
# now happened, and a workstation that sat out the middle one still has a real
# board under the oldest name, so adoption walks the chain rather than assuming
# whatever it finds is exactly one rename behind.


def data_root() -> str:
    return os.path.join(os.path.expanduser("~"), DATA_ROOT)


#: One exact path a suite run must never resolve to, recorded by the suite
#: or by its isolated runner before redirecting the home directory.
#:
#: It holds a path rather than a flag because the adoption tests legitimately go
#: through the default: they point the home directory at a temporary one and then
#: check that a store there is adopted. What must be unreachable is the owner's
#: real file, and only comparing against it distinguishes the two.
#:
#: Why at all: thirty tests clear `VALKAMA_DB` in their cleanup, and each clear
#: handed whatever ran next the real database. One of them converted it.
PROTECTED_PATH_ENV = store_guard.PROTECTED_PATH_ENV


def _default_db_path() -> str:
    return os.path.join(data_root(), f"{DATA_PREFIX}.sqlite3")


def db_path() -> str:
    # Through the one resolution, so an owner may set this in the file as well
    # as in the environment. The default below is unchanged and stays here: it
    # is this module's to know, and moving it would put the store's own path in
    # a module the store imports.
    if not os.environ.get("VALKAMA_DB"):
        # The same profile may redirect the database through its configuration.
        store_guard.check(_default_db_path())
    resolved = configuration.configured("store") or _default_db_path()
    store_guard.check(resolved)
    return resolved


def backup_location(path: str | None = None) -> store_backups.BackupLocation:
    """Where recovery points go, which follows the store's own path, with its pictures.

    The configured store's, or the one at `path`.
    """

    path = path or db_path()
    return store_backups.BackupLocation(
        os.path.join(os.path.dirname(path), "backups"),
        DATA_PREFIX,
        planning_images.directory_beside(path),
    )


def adopt_legacy_store() -> str | None:
    """Adopt a store an earlier generation of this product wrote, once.

    The mechanics are `store_adoption`'s; the three things it needs are this
    module's to know -- where the store lives now, what its files are called,
    and which stores this build refuses to open (`refuse_another_generation`),
    which are refused before anything is moved.
    """

    # Resolve before any rename, including the last step of an interrupted move.
    if os.environ.get("VALKAMA_DB") or db_path() != _default_db_path():
        return None
    return store_adoption.adopt(
        current_root=data_root(),
        current_prefix=DATA_PREFIX,
        refuse_another_generation=lambda path: _probe_generation(path, before_interactions=True),
    )


SCHEMA_TABLES = (
    *planning_store.SCHEMA_TABLES,
    check_receipts.TABLE,
    description_versions.TABLE,
    named_estimates.TABLE,
    "sessions",
    "session_events",
    "execution_events",
    *execution_store.SCHEMA_TABLES,
    *platform_core.SCHEMA_TABLES,
    "owner_alert_settings",
    *usage_store.SCHEMA_TABLES,
    *analytics_store.SCHEMA_TABLES,
    *quota_store.SCHEMA_TABLES,
)

#: What a session row learned to say about itself when session identity
#: arrived: the session a subagent row belongs to (or the one a resumed session
#: continues), the subagent's own id, the transcript the client reported and its
#: version. Appended to an existing table, declared last in the base schema.
_SESSION_IDENTITY_COLUMNS = (
    "parent_session_id",
    "agent_id",
    "transcript_path",
    "client_version",
)


def _identity_migration_needed(conn: sqlite3.Connection) -> bool:
    """Whether an existing store predates session identity.

    Asked before the first write, like every other gate on a recovery point:
    the answer decides whether a verified snapshot is taken first.
    """

    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "sessions" not in tables:
        return False
    columns = {row[1] for row in conn.execute("PRAGMA table_info(sessions)")}
    return (
        "execution_events" not in tables
        or not set(_SESSION_IDENTITY_COLUMNS) <= columns
        or planning_store.identity_migration_needed(conn)
    )


def _migrate_session_identity(conn: sqlite3.Connection) -> None:
    """Give an existing `sessions` table the identity columns, once.

    Additive: every column is text with an empty default, the table's own
    style, so an older build's insert still lands and no row changes meaning.
    """

    columns = {row[1] for row in conn.execute("PRAGMA table_info(sessions)")}
    for column in _SESSION_IDENTITY_COLUMNS:
        if column not in columns:
            conn.execute(f"ALTER TABLE sessions ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    # Here rather than in the base schema: that runs before this, against a
    # table that does not have the column yet.
    conn.execute(
        "CREATE INDEX IF NOT EXISTS sessions_parent ON sessions(parent_session_id)"
        " WHERE parent_session_id != ''"
    )


#: Where a session was last opened, added with schema 10: how (`opened_in`), in
#: what (`opened_host`), the folder of the last session start, and the id the
#: host application gives the session. Appended after the identity columns and
#: declared last in the base schema in the same order.
_SESSION_PLACE_COLUMNS = ("opened_in", "opened_host", "opened_folder", "host_session_id")


def _migrate_session_place(conn: sqlite3.Connection) -> None:
    """Give an existing `sessions` table the place columns, once.

    Additive and empty, like the identity columns: an empty value reads as "not
    known", which is true of every session recorded before them.
    """

    columns = {row[1] for row in conn.execute("PRAGMA table_info(sessions)")}
    for column in _SESSION_PLACE_COLUMNS:
        if column not in columns:
            conn.execute(f"ALTER TABLE sessions ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")


def _assert_current_catalog(conn: sqlite3.Connection) -> None:
    """Refuse to stamp a store missing a table or column this build declares.

    Every table in `SCHEMA_TABLES` is checked, so a table added to the base
    schema is checked here without a line of its own.
    """

    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    missing = sorted(set(SCHEMA_TABLES) - tables)
    if missing:
        raise RuntimeError(f"post-migration store lacks {', '.join(missing)}")
    columns = {row[1] for row in conn.execute("PRAGMA table_info(sessions)")}
    absent = [column for column in _SESSION_PLACE_COLUMNS if column not in columns]
    if absent:
        raise RuntimeError(f"post-migration sessions lacks {', '.join(absent)}")
    planning_store.assert_threads_postconditions(conn)
    planning_store.assert_links_postconditions(conn)
    usage_store.assert_current(conn)
    quota_store.assert_current(conn)


def _read_stored_version_without_write(path: str) -> int:
    with read_only(path) as probe:
        return int(probe.execute("PRAGMA user_version").fetchone()[0])


def _require_review_schema(conn: sqlite3.Connection, *, before_interactions: bool = False) -> None:
    """Reject an incompatible declaration before a full or lightweight connection can use it."""

    issue = store_shape.problem(conn, before_interactions=before_interactions)
    if issue:
        raise sqlite3.OperationalError(
            f"this store has a different declaration at the same schema number ({issue})."
            " Use the build that created it. No migration between development branches exists."
        )


def _require_primary(conn: sqlite3.Connection) -> None:
    issue = ownership.primary_problem(conn)
    if issue:
        raise sqlite3.OperationalError(issue)


def refuse_another_generation(
    conn: sqlite3.Connection, *, before_interactions: bool = False
) -> None:
    """Refuse a store of any schema but this build's, naming what brings it here.

    Newer is `StoreTooNewError`. A store Valkama 3.0 left (`RELEASE_3_0_SCHEMA_VERSION`)
    is `ReleaseMigrationRequiredError`, one Valkama 3.1 left (`RELEASE_3_1_SCHEMA_VERSION`)
    `Release32MigrationRequiredError`. A store Valkama 2.9 left, at one of its schemas
    (`SCHEMAS_2_9`) with the word index, is `WorkModelMigrationRequiredError`; any
    other, a store of 2.8 at 17 included, is `StoreTooOldError`. A file that holds no table
    yet is not a store of an earlier build: it is created as a fresh one, as a
    missing file is.
    """

    stored_version = int(conn.execute("PRAGMA user_version").fetchone()[0])
    if stored_version > STORE_SCHEMA_VERSION:
        raise StoreTooNewError(stored_version, STORE_SCHEMA_VERSION)
    if before_interactions and store_shape.empty(conn):
        return  # Only full startup may initialize a store, even with a current stamp.
    if stored_version == STORE_SCHEMA_VERSION:
        _require_review_schema(conn, before_interactions=before_interactions)
        return
    if store_shape.empty(conn):
        raise StoreTooOldError(stored_version)
    if stored_version == RELEASE_3_0_SCHEMA_VERSION:
        _require_primary(conn)
        raise ReleaseMigrationRequiredError(stored_version)
    if stored_version == PREVIEW_3_2_SCHEMA_VERSION and (
        planning_store.watches_missing(conn)
        or planning_store.watch_outcomes_missing(conn)
        or planning_store.option_results_missing(conn)
    ):
        raise sqlite3.OperationalError("this store does not have the schema-33 preview declaration")
    if stored_version == RELEASE_3_2_SCHEMA_VERSION:
        issue = store_shape.problem(conn, legacy_threads=True, lacks=_BEFORE_ESTIMATES)
        if issue or store_shape.thread_columns(conn) != store_shape.THREAD_MARKS:
            raise sqlite3.OperationalError(
                f"this store does not have the schema-34 declaration ({issue or 'discussion columns'})"
            )
    if stored_version == THREADS_RETIRED_SCHEMA_VERSION:
        issue = store_shape.problem(conn, lacks=_BEFORE_ESTIMATES)
        if issue:
            raise sqlite3.OperationalError(
                f"this store does not have the schema-35 declaration ({issue})"
            )
    if stored_version == SCRIPTS_APPROVED_SCHEMA_VERSION:
        issue = store_shape.problem(conn, lacks=_BEFORE_CONDITIONS)
        if issue is None and not all(
            planning_store.has_table(conn, name) for name in conditions_migration.APPROVAL_TABLES
        ):
            issue = "missing the scripts of watches"
        if issue:
            raise sqlite3.OperationalError(
                f"this store does not have the schema-36 declaration ({issue})"
            )
    if stored_version in (
        RELEASE_3_1_SCHEMA_VERSION,
        PREVIEW_3_2_SCHEMA_VERSION,
        RELEASE_3_2_SCHEMA_VERSION,
        THREADS_RETIRED_SCHEMA_VERSION,
        SCRIPTS_APPROVED_SCHEMA_VERSION,
    ):
        _require_primary(conn)
        raise Release32MigrationRequiredError(stored_version)
    indexed = (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            (planning_words.ROWS,),
        ).fetchone()
        is not None
    )
    if stored_version in SCHEMAS_2_9 and indexed:
        _require_primary(conn)
        raise WorkModelMigrationRequiredError(stored_version)
    raise StoreTooOldError(stored_version)


def _probe_generation(path: str, *, before_interactions: bool = False) -> None:
    """`refuse_another_generation` on an existing file, through a read-only connection."""

    with read_only(path) as probe:
        refuse_another_generation(probe, before_interactions=before_interactions)


def open_read_only() -> sqlite3.Connection:
    """The store for one quick read: nothing is created, migrated, locked or written.

    A store this build did not bring to its own schema is refused rather than read,
    the same rule a hook's direct write keeps. A store that is not there is an
    `sqlite3.OperationalError` too, and the short timeout makes a busy one a refusal.
    """

    conn = sqlite3.connect(file_uri(db_path(), "ro"), uri=True, timeout=0.25)
    try:
        stored_version = int(conn.execute("PRAGMA user_version").fetchone()[0])
        if stored_version != STORE_SCHEMA_VERSION:
            raise sqlite3.OperationalError("the store is not at this build's schema")
        _require_review_schema(conn)
    except BaseException:
        conn.close()
        raise
    return conn


@contextlib.contextmanager
def read_only(path: str, *, immutable: bool = False) -> Iterator[sqlite3.Connection]:
    """The store file at `path` for a look that writes nothing, closed when the block ends.

    Nothing is created, migrated or locked, and a missing file is an
    `sqlite3.OperationalError`. The close is the point: `with` on a connection only
    ends a transaction, and a connection left to the garbage collector keeps the file
    open until a collection finds it, so on Windows a backup, a restore or a rename of
    the file fails in the meantime. `immutable` reads a file nothing holds open as one
    that cannot change, so SQLite creates no journal or index beside it; the caller
    answers for that being so.
    """

    store_guard.check(path)
    conn = sqlite3.connect(file_uri(path, "ro", immutable=immutable), uri=True)
    try:
        yield conn
    finally:
        conn.close()


def connect_for_read(*, across_threads: bool = False) -> sqlite3.Connection:
    """The store for a request that commits nothing: `connect()` without a bring-up it
    does not need. `across_threads` lets threads that take turns share the connection,
    and refuses a store that needs the bring-up.

    `connect()` holds the migration lock across the whole bring-up, which on a store
    already at this build's schema still runs every check and the picture sweep, tens
    of milliseconds of statements. Reads that arrived together therefore went one at a
    time, each waiting out the lock for all the ones before it. A store at this build's
    schema is opened here as `connect()` leaves it -- rows by name, foreign keys on, the
    same busy timeout -- with no lock and no write. Any other store, or none, goes
    through `connect()`, which adopts, creates, migrates or refuses it as it always has.

    Nothing is lost by the skip: once `connect()` has returned, its connection holds no
    lock either, so a migration by another process could already commit between any two
    statements of a read.
    """

    try:
        conn = sqlite3.connect(
            file_uri(db_path(), "rw"), uri=True, timeout=5, check_same_thread=not across_threads
        )
    except sqlite3.OperationalError:
        if across_threads:
            raise
        return connect()
    try:
        current = int(conn.execute("PRAGMA user_version").fetchone()[0]) == STORE_SCHEMA_VERSION
        if current and not store_shape.empty(conn):
            _require_review_schema(conn)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys=ON")
            return conn
    except BaseException:
        conn.close()
        raise
    conn.close()
    if across_threads:
        raise sqlite3.OperationalError("the store is not at this build's schema")
    return connect()


def connect(path: str | None = None) -> sqlite3.Connection:
    """The configured store brought up to this build, or the one at `path`.

    A store at `path` is the caller's own -- a fresh one to compare another with --
    so no earlier generation's directory is adopted for it.
    """

    if path is None:
        adopt_legacy_store()
        path = db_path()
    else:
        store_guard.check(path)
    located = path

    def locate() -> store_backups.BackupLocation:
        return backup_location(located)

    # Refuse a store of another generation, newer or older, before even the
    # migration lock/directory can be created. The in-lock probes below repeat
    # this check against a concurrent replacement of the file.
    if os.path.exists(path):
        _probe_generation(path, before_interactions=True)
    if parent := os.path.dirname(path):
        os.makedirs(parent, exist_ok=True)
    with (
        store_steps.SlowSteps("waiting for the migration lock") as steps,
        store_lock.migration_lock(path) as migration_handle,
    ):
        steps.begin("reading what it needs and its recovery point")
        if os.path.exists(path):
            # A read-only probe is deliberately first. A stale binary therefore
            # refuses without creating or changing the database file. Beside a
            # store in WAL mode SQLite may still leave empty `-wal` and `-shm`
            # files, which hold nothing and are rebuilt on the next open.
            _probe_generation(path, before_interactions=True)
        conn = sqlite3.connect(path, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            # A different process may have created the file after the path check.
            refuse_another_generation(conn, before_interactions=True)
            first_store = store_shape.empty(conn)
            stored_version = int(conn.execute("PRAGMA user_version").fetchone()[0])

            # Classify and snapshot before the first persistent pragma or schema
            # write. Every upgrade of an existing store takes one named, reusable
            # recovery point, labelled for the oldest step it covers. A store
            # older than 8 still goes through the classification and the
            # historical row migrations, under the label those have always used;
            # a store at 8 needs the step that drops the retired tables and is
            # labelled for it; a store at 9 needs only schema 10's steps, one at
            # 10 only schema 11's to 18's, one at 11 only schema 12's to 18's, one
            # at 12 only schema 13's to 18's, one at 13 only schema 14's to 18's, one
            # at 14 only schema 15's to 18's, one at 15 only schema 16's to 18's, one
            # at 16 only schema 17's and 18's, and one at 17 only schema 18's.
            #
            # The schema-9 steps are bound to `stored_version < 9`, not to
            # "older than this build": bound to the ratchet, they would give a
            # store at 9 a recovery point named for a step it does not take and
            # the schema-8 catalog to drop again.
            upgrade = not first_store and stored_version < STORE_SCHEMA_VERSION
            historical = upgrade and stored_version < 8
            before_schema9 = upgrade and stored_version < 9
            source_identity = None
            source_generation = None
            recovery_point = None
            if historical:
                source_generation = platform_migrations.classify_product_model_source(
                    conn, stored_version
                )
                recovery_point, source_identity = store_backups.verified_snapshot(
                    conn, "preproductmodel", locate=locate
                )
            elif before_schema9:
                recovery_point, source_identity = store_backups.verified_snapshot(
                    conn, "preschema9", locate=locate
                )
            elif upgrade:
                recovery_point, source_identity = store_backups.verified_snapshot(
                    conn, f"preschema{stored_version + 1}", locate=locate
                )
            if recovery_point is not None:
                # From schema 16 on the upgrade leaves every usage run to be read again,
                # and what a reading makes of time depends on the liveness file, which
                # no snapshot of the store holds: its verified copy goes beside it.
                liveness.copy_beside(path, recovery_point, DATA_PREFIX)
            elif store_rename.predates_rename(conn) or store_metadata.store_owner_migration_needed(
                conn
            ):
                _, source_identity = store_backups.verified_snapshot(
                    conn, "prerename", locate=locate
                )

            if planning_store.interactions_migration_needed(conn) and source_identity is None:
                _, source_identity = store_backups.verified_snapshot(
                    conn, "preinteractions", locate=locate
                )
            # A `relates-to` link stored from both ends loses its later record, which
            # only a recovery point keeps; an upgrade's covers it, and a store already
            # at this schema takes its own. The step raises no schema: a build before
            # it reads the one record as it read any link, and the index turns its
            # `INSERT OR IGNORE` of a mirror into nothing.
            if planning_store.symmetric_mirrors_present(conn) and source_identity is None:
                _, source_identity = store_backups.verified_snapshot(
                    conn, "prerelatesonce", locate=locate
                )
            # Session identity is additive, so it takes its own recovery point
            # only when nothing above took one already for this same open.
            if source_identity is None and _identity_migration_needed(conn):
                _, source_identity = store_backups.verified_snapshot(
                    conn, "preidentity", locate=locate
                )
            # The word index adds tables and triggers and changes no row, so it takes
            # its own recovery point only when nothing above took one for this open.
            if source_identity is None and planning_words.migration_needed(conn):
                _, source_identity = store_backups.verified_snapshot(
                    conn, "prewords", locate=locate
                )

            if (
                source_identity is None
                and not first_store
                and store_shape.needs_subscriptions(conn)
            ):
                _, source_identity = store_backups.verified_snapshot(
                    conn, "presubscriptions", locate=locate
                )

            conn.execute("PRAGMA journal_mode=WAL")
            store_shape.limit_journal(conn)
            steps.begin("its schema steps")
            with schema_change(
                conn, committing=lambda: store_steps.SlowSteps("the check of its references")
            ):
                # Recheck under the write lock before creating tables or seeding an identity.
                if first_store != store_shape.empty(conn):
                    raise sqlite3.OperationalError("store changed during startup")
                refuse_another_generation(conn, before_interactions=True)
                if (
                    not first_store
                    and source_identity is None
                    and store_shape.needs_subscriptions(conn)
                ):
                    raise RuntimeError("adding subscriptions requires a pre-mutation snapshot")
                if source_identity is not None:
                    store_backups.integrity_check(conn, source="source store")
                    if store_backups.logical_identity(conn) != source_identity:
                        raise RuntimeError("source store drifted after its migration snapshot")

                if store_rename.predates_rename(conn):
                    store_rename.migrate_off_former_name(conn)
                if platform_migrations.module_registry_migration_needed(conn):
                    platform_migrations.migrate_module_registry(conn)
                # A table this build adds, schema 10's included, is declared in
                # `SCHEMA` alone, with its name in `SCHEMA_TABLES`: run against an
                # upgraded store inside this transaction and under its recovery
                # point, the script creates it exactly as in a fresh store, and
                # `_assert_current_catalog` checks it by that name.
                execute_script(conn, SCHEMA)
                if before_schema9:
                    # The steps below were written against schema 8's catalog, which
                    # this build no longer declares; the last step drops it again.
                    platform_migrations.ensure_schema8_catalog(conn)
                planning_store.migrate_discussion(conn)
                planning_store.migrate_interactions(conn)
                planning_store.migrate_identity(conn)
                _migrate_session_identity(conn)
                # Schema 10: columns cannot come from the script, which leaves an
                # existing table alone, so they are appended here.
                planning_store.migrate_threads(conn)
                # A mirror written between the read above and this transaction would be
                # deleted with no recovery point holding it: refused, the next open takes one.
                if planning_store.symmetric_mirrors_present(conn) and source_identity is None:
                    raise RuntimeError("merging mirrored links requires a pre-mutation snapshot")
                planning_store.migrate_symmetric_links(conn)
                _migrate_session_place(conn)
                # Schema 16: the usage columns, and one row per request in the whole store.
                usage_store.migrate(conn)
                # Schema 18: the names of the quota accounts keyed by account.
                quota_store.migrate(conn)
                # The word index, after every step that adds a column its triggers name.
                planning_words.migrate(conn)
                audit_migration = platform_migrations.schema_migration_needed(conn)
                audit_order_migration = platform_migrations.registry_audit_order_migration_needed(
                    conn
                )
                authorization_migration = platform_migrations.authorization_owner_migration_needed(
                    conn
                )
                owner_migration = store_metadata.store_owner_migration_needed(conn)
                if (
                    audit_migration
                    or audit_order_migration
                    or authorization_migration
                    or owner_migration
                ) and source_identity is None:
                    # This branch is retained for additive pre-ratchet stores. The
                    # schema-4 cutover always used the verified snapshot above.
                    raise RuntimeError("platform migration requires a pre-mutation snapshot")
                if audit_migration:
                    platform_migrations.migrate_schema(conn)
                if audit_migration or audit_order_migration:
                    # `migrate_schema` appends the column, so a store that has just
                    # gained it needs the same normalization as one that gained it
                    # long ago.
                    platform_migrations.migrate_registry_audit_order(conn)
                if owner_migration:
                    store_metadata.migrate_store_owner(conn)
                if authorization_migration:
                    platform_migrations.migrate_authorization_owner_model(conn)
                if historical and source_generation not in {
                    "planning-only",
                    "neutral-catalog",
                }:
                    platform_migrations.migrate_product_model(conn)
                if historical:
                    platform_migrations.retire_work_support_modules(conn)
                if before_schema9:
                    # Schema 9: the registry's tables, the module rows with their
                    # audit, and the integration switches nothing has written since
                    # the registry replaced them. The recovery point holds them.
                    platform_migrations.drop_retired_tables(conn)
                    conn.execute("DROP TABLE IF EXISTS integration_settings")
                # Only a genuinely new store may acquire an identity here.
                if not first_store:
                    _require_primary(conn)
                platform_core.initialize(conn, path, caller_owns_transaction=True)
                _require_review_schema(conn)
                platform_migrations.assert_product_model_postconditions(conn)
                _assert_current_catalog(conn)
                # The full check reads every page, so it runs where something was
                # migrated -- a recovery point was taken or the stamp moves -- and
                # not on every open of a store that is already current.
                if stored_version != STORE_SCHEMA_VERSION or source_identity is not None:
                    store_backups.integrity_check(conn, source="post-migration store")
                # Under this open's write lock, so no upload stands between its file and
                # its row: a picture file no row names is nobody's and goes.
                planning_images.sweep(conn)
                if first_store or upgrade:
                    scope = store_metadata.read_store_metadata(conn)["data_scope_id"]
                    store_lock.remember_origin(
                        migration_handle,
                        scope,
                        STORE_SCHEMA_VERSION if first_store else stored_version,
                        created=first_store,
                    )
                # The schema ratchet is the final statement in the same transaction.
                if stored_version != STORE_SCHEMA_VERSION:
                    conn.execute(f"PRAGMA user_version={STORE_SCHEMA_VERSION}")
        except BaseException:
            conn.rollback()
            conn.close()
            raise
    # The marks hooks left since the last open are read once the lock is free: every
    # process opening the store waits for that lock, and none has to wait for a search.
    try:
        with store_steps.SlowSteps("reading changed items into its search"):
            planning_words.refresh(conn)
    except BaseException:
        conn.close()
        raise
    return conn


# -- the work-model migration ----------------------------------------------------

#: The label of the recovery point `migrate_work_model` takes before its first write.
WORK_MODEL_LABEL = "pre3.0"


#: What `migrate 3.2` carries, by the schema a store stands at.
_GENERATIONS_3_2 = {
    RELEASE_3_1_SCHEMA_VERSION: "3.1",
    PREVIEW_3_2_SCHEMA_VERSION: "3.2 preview",
    RELEASE_3_2_SCHEMA_VERSION: "3.2",
    THREADS_RETIRED_SCHEMA_VERSION: "3.2 at schema 35",
    SCRIPTS_APPROVED_SCHEMA_VERSION: "3.2 at schema 36",
}


def store_generation(path: str) -> str:
    """`current` for a store of this build, `2.9` for one Valkama 2.9 left, `3.0` for one
    Valkama 3.0 left, `3.1` for one Valkama 3.1 left, `3.2 preview` for schema 33, `3.2` for schema 34
    and `3.2 at schema 35` or `3.2 at schema 36` for a later build's.

    Any other store is refused as `refuse_another_generation` refuses it, and a file
    that holds no table as a store older than 2.9 would be: none of them is one a
    migration carries. Read through a read-only connection, so a refused store is left
    as it was.
    """

    if not os.path.isfile(path):
        raise FileNotFoundError(f"there is no store at {path}")
    with read_only(path) as probe:
        try:
            refuse_another_generation(probe)
        except WorkModelMigrationRequiredError:
            return "2.9"
        except ReleaseMigrationRequiredError:
            return "3.0"
        except Release32MigrationRequiredError as error:
            return _GENERATIONS_3_2[error.stored]
        stored = int(probe.execute("PRAGMA user_version").fetchone()[0])
        if stored != STORE_SCHEMA_VERSION:
            raise StoreTooOldError(stored)
        return "current"


def _stamp(path: str) -> tuple[int, int] | None:
    """What a write to the file at `path` changes, or None when it cannot be read."""

    try:
        found = os.stat(path)
    except OSError:
        return None
    return found.st_size, found.st_mtime_ns


def copy_store(source: str, directory: str) -> str:
    """A copy of the store at `source` in `directory`, with its pictures beside it.

    `VACUUM INTO` through a read-only connection: a store in WAL mode keeps its latest
    commits in its journal, which a copy of the file alone would miss, and the source
    is never opened for writing. `directory` must hold neither a store nor a pictures'
    directory already.

    A store with no journal beside it is open nowhere, and its file holds every
    commit. A read-only connection to it would create the journal and its index and,
    unable to checkpoint, leave both beside the source, so it is read as immutable
    instead; a store that was opened or written while that copy was taken refuses it.

    The pictures are files beside the rows, and nothing here holds the source's
    writers off: the copy must leave the store in use as it is. So the pictures
    copied are those the copied rows name, read from the copy. A picture added after
    the rows were copied is then not carried without its row, and one its row names
    that is gone from the source is asked about again: a source that no longer names
    it took it back while the copy was made, and the copy is refused, while one that
    still names it lacked it already, and the copy lacks it as its source does. A
    refused copy leaves nothing in `directory`.
    """

    destination = os.path.join(directory, f"{DATA_PREFIX}.sqlite3")
    store_guard.check(source)
    store_guard.check(destination)
    os.makedirs(directory, exist_ok=True)
    # A journal left behind without the database may still hold its last
    # commits. SQLite must not open or replace it while creating a trial copy.
    for suffix in ("", "-wal", "-shm", "-journal"):
        if os.path.lexists(destination + suffix):
            raise FileExistsError(f"{destination}{suffix} already exists")
    copies = planning_images.directory_beside(destination)
    # A refused copy removes the pictures' directory it made, so it must make it:
    # one already there, the source's own among them when `directory` holds the
    # source, is never the copy's to remove.
    if os.path.lexists(copies):
        raise FileExistsError(f"{copies} already exists")
    if git_worktrees.canonical(copies) == git_worktrees.canonical(
        planning_images.directory_beside(source)
    ):
        raise FileExistsError(f"{directory} holds the store it would copy")
    unopened = not os.path.lexists(f"{source}-wal")
    before = _stamp(source) if unopened else None
    # Reserve an empty file exclusively before SQLite opens it by name.
    # VACUUM INTO accepts an empty file, including one created here.
    with open(destination, "xb"):
        pass
    owns_pictures = False
    try:
        with read_only(source, immutable=unopened) as conn:
            conn.execute("VACUUM INTO ?", (destination,))
        with read_only(destination, immutable=True) as copied:
            named = store_backups.source_pictures(copied, planning_images.directory_beside(source))
        if named:
            os.mkdir(copies)
            owns_pictures = True
        missing = set(
            store_backups.copy_pictures(
                planning_images.directory_beside(source), copies, names=named
            )
        )
        if missing:
            with read_only(source, immutable=unopened) as conn:
                taken_back = missing - store_backups.picture_names(conn)
            if taken_back:
                raise RuntimeError(
                    f"{source} took back {len(taken_back)} picture(s) while it was copied;"
                    " copy it again"
                )
        if unopened and (os.path.lexists(f"{source}-wal") or _stamp(source) != before):
            raise RuntimeError(f"{source} was opened while it was copied; copy it again")
    except BaseException:
        os.remove(destination)
        if owns_pictures:
            shutil.rmtree(copies, ignore_errors=True)
        raise
    return destination


#: The oldest SQLite the work-model migration runs on. On SQLite 3.45.1 the process
#: ended with an access violation in the step that drops labels, while the word index
#: deleted rows of its contentless FTS5 table by rowid; 3.47.1 and later ran the same
#: store through. The cause is not pinned to one SQLite fix, so this is the
#: oldest release seen to pass. The service itself needs only 3.43 (`planning.words`).
WORK_MODEL_SQLITE = (3, 47, 1)


def _running_sqlite() -> str:
    """The version of the SQLite this interpreter runs, read here and nowhere else."""

    return sqlite3.sqlite_version


def older_than_work_model_floor(found: str) -> bool:
    """Whether the SQLite version `found` is older than `WORK_MODEL_SQLITE`."""

    return tuple(int(part) for part in found.split(".")) < WORK_MODEL_SQLITE


def work_model_floor_text() -> str:
    """`WORK_MODEL_SQLITE` as the dotted version a message names."""

    return ".".join(str(part) for part in WORK_MODEL_SQLITE)


def refuse_an_old_sqlite(report: dict[str, Any]) -> None:
    """Refuse the work-model migration on a SQLite older than `WORK_MODEL_SQLITE`.

    Called before the migration lock, the copy of a dry run, the recovery point and
    any write, so a refused run leaves nothing beside the store. Records the refusal
    in `report` and raises `WorkModelPreconditionError`.
    """

    found = _running_sqlite()
    if not older_than_work_model_floor(found):
        return
    floor = work_model_floor_text()
    message = (
        f"this Python runs SQLite {found}, and the work-model migration needs SQLite"
        f" {floor} or newer: run it again with a Python whose SQLite is {floor} or newer;"
        " nothing was written"
    )
    report.update(status="refused", message=message)
    raise WorkModelPreconditionError(message, report)


def _environment(path: str) -> dict[str, Any]:
    """What the timing of a run depends on: the machine, the SQLite and the store's size."""

    with read_only(path) as probe:
        pages = int(probe.execute("PRAGMA page_count").fetchone()[0])
        page_size = int(probe.execute("PRAGMA page_size").fetchone()[0])
    memory = sqlite3.connect(":memory:")
    try:
        memory.execute("CREATE VIRTUAL TABLE probe USING fts5(text)")
        fts5 = True
    except sqlite3.OperationalError:
        fts5 = False
    finally:
        memory.close()
    journal = path + "-wal"
    return {
        "platform": platform.platform(),
        "machine": platform.machine(),
        "processor": platform.processor(),
        "cpus": os.cpu_count(),
        "python": sys.version.split()[0],
        "sqlite": _running_sqlite(),
        "fts5": fts5,
        "pages": pages,
        "page_size": page_size,
        "store_bytes": os.path.getsize(path),
        "journal_bytes": os.path.getsize(journal) if os.path.exists(journal) else 0,
    }


@contextlib.contextmanager
def _fresh_store() -> Iterator[sqlite3.Connection]:
    """A store as this build creates one, in a directory of its own that goes after it."""

    with tempfile.TemporaryDirectory(prefix="valkama-fresh-", ignore_cleanup_errors=True) as tmp:
        conn = connect(os.path.join(tmp, f"{DATA_PREFIX}.sqlite3"))
        try:
            yield conn
        finally:
            conn.close()


def _recovery_point_holds(
    conn: sqlite3.Connection, context: store_steps.Context
) -> Mapping[str, Any]:
    """`recovery-point`: the recovery point holds the store exactly as the migration found it.

    Its logical identity is the source's, read when it was taken and again inside the
    migration's transaction before the first write, and every picture is beside it.
    Restoring it is copying it into the store's place, as `docs/guides/store-upgrades.md`
    describes.
    """

    del conn
    held = store_backups.snapshot_identity(context.recovery_point)
    if held != context.source_identity:
        raise store_steps.UnmetError("the recovery point does not hold the source store")
    if context.identity_before != context.source_identity:
        raise store_steps.UnmetError(
            "the store changed between its recovery point and the migration"
        )
    try:
        store_backups.verify_pictures(context.recovery_point)
    except RuntimeError as error:
        raise store_steps.UnmetError(str(error)) from error
    return {"recovery_point": context.recovery_point, "identity": held}


RECOVERY_POINT = store_steps.Postcondition(
    "recovery-point", "the recovery point holds the store as it was", _recovery_point_holds
)


def _quota_names_keyed_otherwise(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    columns = tuple(str(row[1]) for row in conn.execute("PRAGMA table_info(quota_account_names)"))
    return columns != quota_store.NAMES_COLUMNS


def _key_quota_names_by_account(
    conn: sqlite3.Connection, context: store_steps.Context
) -> Mapping[str, Any]:
    del context
    quota_store.migrate(conn)
    names = int(conn.execute("SELECT COUNT(*) FROM quota_account_names").fetchone()[0])
    return {"names": names}


def _quota_names_keyed_by_account(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    del context
    quota_store.assert_current(conn)


#: Schema 18's step, the one Valkama 2.9.0 takes as it opens a store at 17: the names
#: of the quota accounts keyed by `account`. The work-model migration takes it first, so
#: a store a 2.9 build left at 17 reaches what one at 18 holds before the work model's
#: steps read either; on a store at 18 it has nothing to do. Here rather than among
#: Planning's steps, which read nothing of Quota.
QUOTA_NAMES = store_steps.Step(
    "quota-names",
    "the names of the quota accounts keyed by account",
    _key_quota_names_by_account,
    _quota_names_keyed_otherwise,
    _quota_names_keyed_by_account,
)


def _usage_columns_missing(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    return bool(usage_store.columns_missing(conn))


def _append_usage_columns(
    conn: sqlite3.Connection, context: store_steps.Context
) -> Mapping[str, Any]:
    del context
    return {"columns": usage_store.add_columns(conn)}


def _usage_columns_present(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    del context
    usage_store.assert_current(conn)


#: The usage columns appended after Valkama 2.9's schema, schema 26's `parent_seconds` and
#: `background_seconds`, in the order a fresh store declares them, so that `fresh-shape`
#: holds. Each later column a usage table gains is appended here too, from the one list
#: `usage_store` keeps. Beside `QUOTA_NAMES` for the same reason: Planning reads no usage.
USAGE_COLUMNS = store_steps.Step(
    "usage-columns",
    "the usage columns added since Valkama 2.9",
    _append_usage_columns,
    _usage_columns_missing,
    _usage_columns_present,
)


def _usage_tables(name: str, title: str, schema: str, tables: Sequence[str]) -> store_steps.Step:
    """A step that creates usage tables a store lacks, empty, from their fresh declaration."""

    def missing(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
        del context
        return bool(usage_store.tables_missing(conn, tables))

    def create(conn: sqlite3.Connection, context: store_steps.Context) -> Mapping[str, Any]:
        del context
        return {"tables": usage_store.add_tables(conn, schema, tables)}

    def present(conn: sqlite3.Connection, context: store_steps.Context) -> None:
        del context
        lacking = usage_store.tables_missing(conn, tables)
        if lacking:
            raise store_steps.UnmetError(f"the store lacks {', '.join(lacking)}")

    return store_steps.Step(name, title, create, missing, present)


#: Schema 27's tables of the context composition, empty: reading the runs again fills them.
USAGE_CONTEXT = _usage_tables(
    "usage-context",
    "the tables of the context composition",
    usage_store.CONTEXT_SCHEMA,
    usage_store.CONTEXT_TABLES,
)

#: Schema 28's tracks of each run's timeline, empty: reading the runs again fills them.
USAGE_TIMELINE = _usage_tables(
    "usage-timeline",
    "the tracks of each run's timeline",
    usage_store.TIMELINE_SCHEMA,
    usage_store.TIMELINE_TABLES,
)

USAGE_HOLDS = _usage_tables(
    "usage-holds",
    "the measured intervals each call held",
    usage_store.HOLD_SCHEMA,
    usage_store.HOLD_TABLES,
)


def _kinds_listed(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    return analytics_store.kinds_listed(conn)


def _free_kinds(conn: sqlite3.Connection, context: store_steps.Context) -> Mapping[str, Any]:
    del context
    return {"counts": analytics_store.free_kinds(conn)}


def _kinds_free(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    del context
    if analytics_store.kinds_listed(conn):
        raise store_steps.UnmetError("the open counts still list the kinds they take")


#: The Analytics counts by the name of a kind rather than a list of them, since schema 36.
ANALYTICS_KINDS = store_steps.Step(
    "analytics-kinds",
    "the kinds the open counts of Analytics take",
    _free_kinds,
    _kinds_listed,
    _kinds_free,
)

#: `migrate work-model` and `migrate 3.1` apply the steps of the 3.1 line in this order;
#: `migrate 3.2` starts from a store Valkama 3.1 left, which already has them.
LINE_3_1_STEPS = (USAGE_COLUMNS, USAGE_CONTEXT, ANALYTICS_KINDS, USAGE_TIMELINE, USAGE_HOLDS)


def _watches_missing(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    return planning_store.watches_missing(conn)


def _add_watches(conn: sqlite3.Connection, context: store_steps.Context) -> Mapping[str, Any]:
    del context
    return planning_store.add_watches(conn)


def _watches_present(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    del context
    if planning_store.watches_missing(conn):
        raise store_steps.UnmetError("the store lacks the watches or their events")


#: Schema 33's watches: their table, empty, and the events that record them, which the
#: events' CHECK refuses before it, widened by rebuilding that table with every row.
WATCHES = store_steps.Step(
    "watches",
    "the watches on work items and their events",
    _add_watches,
    _watches_missing,
    _watches_present,
)


def _option_results_missing(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    return planning_store.option_results_missing(conn)


def _add_option_results(
    conn: sqlite3.Connection, context: store_steps.Context
) -> Mapping[str, Any]:
    del context
    return planning_store.add_option_results(conn)


def _option_results_present(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    del context
    if planning_store.option_results_missing(conn):
        raise store_steps.UnmetError("the store lacks the results of option actions or their event")


#: Schema 33's results of the actions on a question's options: the requests' column, null
#: on every row, and the event that records each action, which the events' CHECK refuses
#: before it.
OPTION_RESULTS = store_steps.Step(
    "option-results",
    "the results of the actions on a question's options and their event",
    _add_option_results,
    _option_results_missing,
    _option_results_present,
)


def _watch_outcomes_missing(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    return planning_store.watch_outcomes_missing(conn)


def _add_watch_outcomes(
    conn: sqlite3.Connection, context: store_steps.Context
) -> Mapping[str, Any]:
    del context
    return planning_store.add_watch_outcomes(conn)


def _watch_outcomes_present(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    del context
    if planning_store.watch_outcomes_missing(conn):
        raise store_steps.UnmetError("the store lacks the composed outcomes of watches")


#: Schema 33's composed outcome of a watch: the watches' two columns, null on every row, so
#: a watch that ended before them is shown as its outcome's text.
WATCH_OUTCOMES = store_steps.Step(
    "watch-outcomes",
    "the key and values a watch's outcome was composed from",
    _add_watch_outcomes,
    _watch_outcomes_missing,
    _watch_outcomes_present,
)

MCP_ACTIVITY = _usage_tables(
    "mcp-activity",
    "anonymous tunnel reads by minute and indexes for Planning calls",
    analytics_store.TUNNEL_READS_SCHEMA + MCP_WRITE_INDEXES,
    ("analytics_tunnel_reads",),
)
CHECK_RECEIPTS = _usage_tables(
    "check-receipts",
    "observed results of working-tree checks",
    check_receipts.SCHEMA,
    (check_receipts.TABLE,),
)
DESCRIPTION_VERSIONS = _usage_tables(
    "description-versions",
    "previous work-item descriptions",
    description_versions.SCHEMA,
    (description_versions.TABLE,),
)


def _closing_indexes_missing(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    return planning_store.closing_indexes_missing(conn)


def _add_closing_indexes(conn: sqlite3.Connection, context: store_steps.Context) -> None:
    del context
    for statement in planning_store.CLOSING_INDEXES:
        conn.execute(statement)


#: Schema 36's indexes for the read of every closed item.
CLOSING_INDEXES = store_steps.Step(
    "closing-indexes",
    "the indexes the read of closed items takes from the history",
    _add_closing_indexes,
    _closing_indexes_missing,
)


def _sources_refused(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del context
    return bool(quota_store.sources_refused(conn))


def _widen_sources(conn: sqlite3.Connection, context: store_steps.Context) -> Mapping[str, Any]:
    del context
    refused = quota_store.sources_refused(conn)
    definition = quota_store.SAMPLES.replace(
        "CREATE TABLE IF NOT EXISTS quota_samples",
        f"CREATE TABLE quota_samples{planning_store.REPLACEMENT}",
    )
    planning_store.rebuild_table(conn, "quota_samples", definition, "SELECT * FROM quota_samples")
    return {"sources": refused}


#: Schema 36's source of a quota sample, `rollout`: the samples' table built again, each row as
#: it was. What an earlier build read from a rollout it kept as `import`, and it stays so.
QUOTA_SOURCES = store_steps.Step(
    "quota-sources",
    "the sources a quota sample may name",
    _widen_sources,
    _sources_refused,
)

#: Each migration applies the 3.2 steps in this order; steps already present verify themselves.
LINE_3_2_STEPS = (
    WATCHES,
    OPTION_RESULTS,
    WATCH_OUTCOMES,
    CHECK_RECEIPTS,
    DESCRIPTION_VERSIONS,
    MCP_ACTIVITY,
    discussion_history.STEP,
    named_estimates.STEP,
    CLOSING_INDEXES,
    QUOTA_SOURCES,
    conditions_migration.STEP,
)


#: Clears a store of running servers before a migration, given its path; answers what it
#: did, for the report, or raises `RuntimeError` saying what stands in the way. The
#: command passes `store_servers.clear`, which knows processes; this module does not.
Clear = Callable[[str], Mapping[str, Any]]


def migrate_work_model(
    path: str | None = None, *, item_projects: str | None = None, clear: Clear | None = None
) -> dict[str, Any]:
    """Carry a store Valkama 2.9 left to the work model, once, and report the run.

    The only way a store at Valkama 2.9's schema reaches this build: `connect()`
    refuses one with `WorkModelMigrationRequiredError`, which names this. A store of
    this build is left alone and reported `current`; any other is refused as
    `store_generation` refuses it, a store Valkama 3.0 left as one this does not carry,
    untouched. A SQLite older than `WORK_MODEL_SQLITE` is refused next
    (`refuse_an_old_sqlite`), before the lock and before any write.

    Under the store's migration lock the conditions to start are read first: that no
    Valkama server was seen running in the last `liveness.BREAK_SECONDS`
    (`_refuse_a_live_server`), then those read from the store, the project registry
    and the file `item_projects` names, which `valkama projects map-items` wrote
    (`planning.item_projects_map`); one that does not hold raises
    `WorkModelPreconditionError`, the report `refused`, before any write. Then a
    verified recovery point labelled `WORK_MODEL_LABEL` is taken, with the pictures
    beside it. Then, with
    foreign keys off -- set before the transaction, since SQLite ignores the pragma
    inside one -- schema 18's step (`QUOTA_NAMES`), which a store at 17 needs and one
    at 18 does not, the steps of the 3.1 line (`LINE_3_1_STEPS`), the steps of
    `planning.work_model_migration`, and those of the 3.2 line (`LINE_3_2_STEPS`) on
    the tables the work model left, run in one transaction, the schema is stamped and every postcondition is checked; a failed
    step or postcondition rolls all of it back and raises `store_steps.RunFailedError`
    carrying the report. After the commit the word index is brought current.

    Every phase is timed in the report, which also says what the run ran on.
    """

    def preconditions(conn: sqlite3.Connection, report: dict[str, Any]) -> dict[str, Any]:
        return _preconditions(conn, item_projects, report)

    def after(conn: sqlite3.Connection) -> None:
        with immediate_write(conn):
            planning_words.bring_current(conn)

    return _migrate(
        path,
        _Migration(
            "work-model",
            ("2.9",),
            WORK_MODEL_LABEL,
            (QUOTA_NAMES, *LINE_3_1_STEPS, *work_model_migration.STEPS, *LINE_3_2_STEPS),
            (*work_model_migration.POSTCONDITIONS, RECOVERY_POINT),
            preconditions,
            after,
            sqlite_floor=True,
        ),
        clear,
    )


#: The label of the recovery point `migrate_release_3_1` takes before its first write.
RELEASE_3_1_LABEL = "pre3.1"


def _count_rows(conn: sqlite3.Connection, context: store_steps.Context) -> Mapping[str, Any]:
    """`rows-before`: what every table holds before the first write, for `rows-kept`."""

    context.memo["rows_before"] = work_model_migration.row_counts(conn)
    return {"tables": len(context.memo["rows_before"])}


def _holds_rows_kept(conn: sqlite3.Connection, context: store_steps.Context) -> Mapping[str, Any]:
    """`rows-kept`: every table holds the rows it held, and a table the store gained none. A
    table a step dropped, carrying over what stays of it, holds none to compare."""

    dropped = context.memo.get("tables_dropped", ())
    before = {
        table: rows
        for table, rows in context.memo.get("rows_before", {}).items()
        if table not in dropped
    }
    after = work_model_migration.row_counts(conn)
    found = [
        f"{table} holds {after.get(table)} rows, not {rows}"
        for table, rows in sorted(before.items())
        if after.get(table) != rows
    ]
    gained = sorted(set(after) - set(before))
    found += [f"{table} holds {after[table]} rows, not 0" for table in gained if after[table]]
    if found:
        raise store_steps.UnmetError(f"rows: {'; '.join(found)}")
    return {"tables": len(after), "gained": gained, "rows": sum(after.values())}


def _rows_uncounted(conn: sqlite3.Connection, context: store_steps.Context) -> bool:
    del conn
    return "rows_before" not in context.memo


ROWS_BEFORE = store_steps.Step(
    "rows-before", "count every table's rows", _count_rows, _rows_uncounted
)
ROWS_KEPT = store_steps.Postcondition(
    "rows-kept", "every row kept; the new tables empty", _holds_rows_kept
)


def migrate_release_3_1(
    path: str | None = None,
    *,
    read_again: Callable[[str], Mapping[str, Any]] | None = None,
    clear: Clear | None = None,
) -> dict[str, Any]:
    """Carry a store Valkama 3.0 left to this build once, and
    report the run.

    The only way such a store reaches this build: `connect()` refuses it with
    `ReleaseMigrationRequiredError`, which names this. A store of this build is left alone
    and reported `current`; any other is refused as `store_generation` refuses it, a store
    Valkama 2.9 left as one the work-model migration carries, untouched.

    It is the work-model migration's procedure with the 3.1 line's steps: under the
    store's migration lock, no Valkama server seen running in the last
    `liveness.BREAK_SECONDS` (`WorkModelPreconditionError` otherwise, before any write), a
    verified recovery point labelled `RELEASE_3_1_LABEL` with the pictures and the liveness
    file beside it, then in one transaction with foreign keys off every table's rows
    counted (`ROWS_BEFORE`), `LINE_3_1_STEPS` and `LINE_3_2_STEPS`, the stamp, and the
    postconditions: the
    shape of a fresh store, keys and pages, every row kept, a second run with nothing to
    do and the recovery point holding the store as it was. A failed step or
    postcondition rolls all of it back and raises `store_steps.RunFailedError` with the
    report. Every run is left stale by `usage_store.READING`, to be read again to fill the
    new tables.

    `read_again`, given the store's path, reads them after the commit, still under the
    lock, so no server opens the store meanwhile, and its report goes into the run's as
    `read_again`; the command passes `usage_reread.read_all`, which this module cannot
    import, since reading imports the store. Without it the server's reader reads them at
    its own pace.
    """

    return _migrate(
        path,
        _Migration(
            "3.1",
            ("3.0",),
            RELEASE_3_1_LABEL,
            (ROWS_BEFORE, *LINE_3_1_STEPS, *LINE_3_2_STEPS),
            _RELEASE_POSTCONDITIONS,
            liveness_beside=True,
            read_again=read_again,
        ),
        clear,
    )


#: What a release's migration leaves true: the shape of a fresh store, keys and pages,
#: every row kept, a second run with nothing to do and the recovery point as it was.
_RELEASE_POSTCONDITIONS = (
    work_model_migration.FRESH_SHAPE,
    work_model_migration.INTEGRITY,
    ROWS_KEPT,
    work_model_migration.SECOND_RUN,
    RECOVERY_POINT,
)

#: The label of the recovery point `migrate_release_3_2` takes before its first write.
RELEASE_3_2_LABEL = "pre3.2"


def migrate_release_3_2(path: str | None = None, *, clear: Clear | None = None) -> dict[str, Any]:
    """Carry a store at schema 30, 33, 34, 35 or 36 to this build once and report the run.

    The only way such a store reaches this build: `connect()` refuses it with
    `Release32MigrationRequiredError`, which names this. A store of this build is left alone
    and reported `current`; any other is refused as `store_generation` refuses it, untouched.

    The procedure of `migrate_release_3_1` with the 3.2 line's steps: no Valkama server seen
    running in the last `liveness.BREAK_SECONDS`, a verified recovery point labelled
    `RELEASE_3_2_LABEL`, then in one transaction with foreign keys off every table's rows
    counted (`ROWS_BEFORE`), `LINE_3_2_STEPS`, the stamp and the release postconditions. A
    failed step or postcondition rolls all of it back and raises
    `store_steps.RunFailedError` with the report. No run is left to be read again.
    """

    return _migrate(
        path,
        _Migration(
            "3.2",
            tuple(_GENERATIONS_3_2.values()),
            RELEASE_3_2_LABEL,
            (ROWS_BEFORE, ANALYTICS_KINDS, *LINE_3_2_STEPS),
            _RELEASE_POSTCONDITIONS,
        ),
        clear,
    )


def _no_preconditions(conn: sqlite3.Connection, report: dict[str, Any]) -> dict[str, Any]:
    del conn, report
    return {}


@dataclasses.dataclass(frozen=True)
class _Migration:
    """One explicit migration: the generation it carries, its recovery point, its steps
    and postconditions, the conditions read before its first write and what follows its
    commit."""

    name: str
    generations: tuple[str, ...]
    label: str
    steps: tuple[store_steps.Step, ...]
    postconditions: tuple[store_steps.Postcondition, ...]
    preconditions: Callable[[sqlite3.Connection, dict[str, Any]], dict[str, Any]] = (
        _no_preconditions
    )
    after: Callable[[sqlite3.Connection], None] | None = None
    #: Whether a SQLite older than `WORK_MODEL_SQLITE` is refused (`refuse_an_old_sqlite`).
    sqlite_floor: bool = False
    #: Whether the liveness file's verified copy goes beside the recovery point, which a
    #: migration that leaves every run to be read again needs (see `connect`).
    liveness_beside: bool = False
    #: What reads the runs again after the commit, given the store's path, while the lock
    #: is still held; its report becomes the run's `read_again`.
    read_again: Callable[[str], Mapping[str, Any]] | None = None


def _migrate(path: str | None, migration: _Migration, clear: Clear | None) -> dict[str, Any]:
    path = os.path.abspath(path or db_path())
    store_guard.check(path)
    report = store_steps.new_report(migration.name)
    report.update(store=path, schema={"from": STORE_SCHEMA_VERSION, "to": STORE_SCHEMA_VERSION})
    with store_steps.phase(report, "total"):
        try:
            _run_migration(path, report, migration, clear)
        except store_steps.RunFailedError:
            report["status"] = "failed"
            raise
    return report


def _carried(path: str, migration: _Migration, report: dict[str, Any]) -> bool:
    """Whether the store at `path` is one `migration` carries; False, the report saying
    so, for a store of this build. Another generation is refused before any write."""

    generation = store_generation(path)
    if generation == "current":
        report.update(status="current", message=f"the {migration.name} migration has already run")
        return False
    if generation not in migration.generations:
        message = (
            f"this store is one Valkama {generation} left, which `valkama migrate"
            f" {migration.name}` does not carry; nothing was written"
        )
        report.update(status="refused", message=message)
        raise WorkModelPreconditionError(message, report)
    return True


#: The client applications may stay open: only their servers hold the store.
_STOP_THE_SERVERS = (
    "add --stop-servers to have this command stop them and wait, with every agent client"
    " left open, or stop the listener and the clients yourself"
    if os.name == "nt"
    else "stop the listener and every agent client"
)


def _refuse_a_live_server(path: str, report: dict[str, Any]) -> None:
    """Refuse the migration while a Valkama server may still hold the store.

    A server 2.9 left open would go on reading and writing the store after the
    migration commits, with the code of 2.9. The long-lived servers, MCP and HTTP,
    tick the store's liveness file once every `liveness.TICK_SECONDS`, so an interval
    that ended less than `liveness.BREAK_SECONDS` ago may belong to one still running.
    Hooks are short processes and do not tick, and they wait for the store's lock. A
    store with no liveness file, such as the copy a dry run makes, has none to wait
    for, and neither has a copy that brought the intervals of its store (`liveness.last_seen`). Only reads, and writes nothing to the store.
    """

    seen = liveness.last_seen(path)
    if seen is None:
        return
    ago = time.time() - seen
    if ago >= liveness.BREAK_SECONDS:
        return
    message = (
        f"a Valkama server was running {max(0, math.floor(ago))} s ago: {_STOP_THE_SERVERS},"
        f" wait {math.ceil(liveness.BREAK_SECONDS - ago)} s and run this again;"
        " nothing was written"
    )
    report.update(status="refused", message=message)
    raise WorkModelPreconditionError(message, report)


def _preconditions(
    conn: sqlite3.Connection, item_projects: str | None, report: dict[str, Any]
) -> dict[str, Any]:
    """The conditions to start, read through `conn` before any write; the memo they leave."""

    with store_steps.phase(report, "preconditions"):
        try:
            raw = None
            if item_projects is not None:
                with open(item_projects, "rb") as handle:
                    raw = handle.read()
            return item_projects_map.preconditions(conn, raw)
        except (OSError, item_projects_map.RefusedError) as error:
            report.update(status="refused", message=str(error))
            raise WorkModelPreconditionError(str(error), report) from error


def _clear(path: str, report: dict[str, Any], clear: Clear) -> None:
    """Run `clear` under the store's lock, which keeps a server started meanwhile out."""

    with store_steps.phase(report, "servers"):
        try:
            report["servers"] = dict(clear(path))
        except RuntimeError as error:
            message = f"{error}; nothing was written"
            report.update(status="refused", message=message)
            raise WorkModelPreconditionError(message, report) from error


def _run_migration(
    path: str, report: dict[str, Any], migration: _Migration, clear: Clear | None
) -> None:
    if not _carried(path, migration, report):
        return
    report["environment"] = _environment(path)
    report["schema"]["from"] = _read_stored_version_without_write(path)
    if migration.sqlite_floor:
        refuse_an_old_sqlite(report)
    with store_lock.migration_lock(path) as migration_handle:
        # Again under the lock: another process may have run it meanwhile.
        if not _carried(path, migration, report):
            return
        report["schema"]["from"] = _read_stored_version_without_write(path)
        if clear is not None:
            _clear(path, report, clear)
        _refuse_a_live_server(path, report)
        conn = sqlite3.connect(path, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            _require_primary(conn)
            memo = migration.preconditions(conn, report)
            timings: dict[str, float] = {}
            with store_steps.phase(report, "recovery_point"):
                recovery_point, source_identity = store_backups.verified_snapshot(
                    conn,
                    migration.label,
                    locate=lambda: backup_location(path),
                    timings=timings,
                )
                if migration.liveness_beside:
                    liveness.copy_beside(path, recovery_point, DATA_PREFIX)
            report["phases"] += [
                {"name": f"recovery_point.{name}", "seconds": seconds}
                for name, seconds in timings.items()
            ]
            report["recovery_point"] = recovery_point
            with schema_change(conn, committing=lambda: store_steps.phase(report, "commit")):
                with store_steps.phase(report, "identity_in_transaction"):
                    _require_primary(conn)
                    before = store_backups.logical_identity(conn)
                context = store_steps.Context(
                    now=utc.seconds(utc.now()),
                    recovery_point=recovery_point,
                    source_identity=source_identity,
                    identity_before=before,
                    reference=_fresh_store,
                    memo=memo,
                )
                store_steps.run(
                    conn,
                    steps=migration.steps,
                    postconditions=migration.postconditions,
                    context=context,
                    report=report,
                    schema=STORE_SCHEMA_VERSION,
                )
                scope = store_metadata.read_store_metadata(conn)["data_scope_id"]
                store_lock.remember_origin(
                    migration_handle, scope, report["schema"]["from"], created=False
                )
            if migration.after is not None:
                with store_steps.phase(report, "bring_current"):
                    migration.after(conn)
        finally:
            conn.close()
        report["status"] = "migrated"
        if migration.read_again is not None:
            with store_steps.phase(report, "read_again"):
                report["read_again"] = dict(migration.read_again(path))
