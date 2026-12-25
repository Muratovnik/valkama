"""Everything that can be wrong with this installation, each with what to do.

A red status is not a diagnosis. §19.4 says every result carries an actionable
fix, and that requirement is what shapes this file: a check that cannot say what
to do about its own failure is a check that makes somebody read source code, and
they will read it at the worst moment.

The checks are not invented. Every one of them is a failure this product has
actually had, most of them more than once:

* a listener serving a bundle older than the checkout, so a green screenshot
  proved the build it replaced;
* a store written by a newer build than the one opening it;
* attempts left `running` by a process that no longer exists, making the newest
  attempt on an item look live forever;
* a client binary that is not on PATH, discovered when a launch failed rather
  than when it was configured.

Read-only throughout. A diagnosis that changes the thing it is diagnosing is one
nobody can run twice, and the first thing anybody does with a doctor is run it
again after the fix.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import sqlite3
import sys
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib import error

from .. import (
    launcher,
    runner,
    sessions,
    snapshot_readings,
    static_assets,
    store,
    store_backups,
    store_lock,
    transcripts,
    utc,
    utc_time,
)
from ..alerts import readiness as alert_readiness
from ..executions import drivers as execution_drivers
from ..hooks import commit_records, ingest, input_diagnostics, pairs, spool
from ..memory import service as memory_service
from ..planning import calls as planning_calls
from ..planning import commits as planning_commits
from ..planning import watch_scripts
from ..platform import installed
from ..platform.transports import http_opener
from ..projects import project_registry, scopes
from ..quota import poll as quota_poll
from ..quota import settings as quota_settings
from ..store_identity import metadata as store_metadata
from ..telemetry import (
    price_updates,
    record_shapes,
    usage_prices,
    usage_reread,
    usage_store,
    usage_targets,
)
from . import configuration, desktop_app, git_hook, skills, toast

#: What a check can conclude. `warn` is a real answer, not a soft failure: a
#: store with no recent snapshot works perfectly until the day it matters.
#: `off` is an optional thing nobody set up -- a journal reader, a client that is
#: not installed, the login listener. Nothing is broken and nothing was checked
#: that could pass, so it is neither a warning nor a pass, and no verdict counts
#: it: an installation that uses what it set up is green.
STATUSES = ("ok", "off", "warn", "fail", "unknown")

#: How long the runtime probe waits. A listener that cannot answer in this is
#: not one an operator is about to use.
PROBE_TIMEOUT = 0.5
#: How long a listener holding the port on demand gets to become the server.
ON_DEMAND_LOAD_TIMEOUT = 15.0


def _bounded(value: str, limit: int) -> str:
    # The browser counts UTF-16 code units. A non-BMP character takes two of them.
    if len(value) <= limit // 2:
        return value
    encoded = value.encode("utf-16-le", errors="replace")
    if len(encoded) <= 2 * limit:
        return value
    return encoded[: 2 * (limit - 1)].decode("utf-16-le", errors="ignore") + "…"


def _presentation(code: str, parameters: Mapping[str, object] | None) -> dict:
    """Bound variable-length readings to the browser's scalar and flat-record contract."""

    def scalar(value: object) -> object:
        return _bounded(value, 2048) if isinstance(value, str) else value

    result: dict[str, object] = {}
    for key, value in (parameters or {}).items():
        if isinstance(value, list):
            result[key] = [
                {name: scalar(field) for name, field in row.items()} for row in value[:32]
            ]
        else:
            result[key] = scalar(value)
    return {"code": code, "parameters": result}


def _check(
    identifier: str,
    title: str,
    status: str,
    detail: str,
    fix: str = "",
    *,
    presentation_code: str,
    parameters: Mapping[str, object] | None = None,
) -> dict:
    if status not in STATUSES:
        raise ValueError(f"unknown doctor status {status!r}")
    return {
        "id": identifier,
        "title": _bounded(title, 160),
        "status": status,
        "detail": _bounded(detail, 4096),
        "fix": _bounded(fix, 4096),
        # The CLI keeps the complete English diagnosis above. The browser owns
        # localization and progressive disclosure, so it receives a stable
        # semantic code plus bounded facts rather than parsing those sentences.
        "presentation": _presentation(presentation_code, parameters),
    }


def _fact(
    identifier: str,
    title: str,
    detail: str,
    *,
    presentation_code: str,
    parameters: Mapping[str, object] | None = None,
) -> dict:
    """A number the report carries that no status judges.

    Shaped like a check without `status` and `fix`, so the CLI prints it from the
    same English fields and the browser translates it by the same code.
    """

    return {
        "id": identifier,
        "title": _bounded(title, 160),
        "detail": _bounded(detail, 4096),
        "presentation": _presentation(presentation_code, parameters),
    }


#: OPS-005's four levels, and the groups of checks each one answers with.
#:
#: The order is causal, not cosmetic. A store that cannot be opened makes every
#: capability underneath it unknowable, and a project root that has moved makes
#: its adapters answer about nothing, so a reader who works down this list fixes
#: a cause before its symptoms. That is why the levels keep their order even
#: when a later one is the red thing on the screen: worst-first is right inside
#: a level and wrong across them, because across them it invites somebody to
#: start at the end.
LEVELS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("installation", "Installation", ("configuration", "store", "runtime", "skills", "commits")),
    ("projects", "Projects", ("projects",)),
    ("capabilities", "Capabilities", ("drivers", "quota", "quota-poll")),
    ("connections", "Connections", ("adapters",)),
)


def diagnose(*, port: int = 8642, probe: bool = True, wait: bool = True) -> dict:
    """Run every check and summarise.

    Nothing here writes anything but one derived note of the listener's: without `wait` a
    thread reads the recovery point whole and keeps when it did (`snapshot_readings`), and
    the report says what the latest reading found.
    """

    # Each group is guarded, because a diagnostic that dies on the problem it
    # exists to name is worse than no diagnostic: a malformed configuration
    # file stops the product on purpose, and it used to stop the doctor with
    # it — leaving a traceback where a sentence and a fix belonged.
    groups = {
        "configuration": _guarded("configuration", "Configuration file", _configuration_checks),
        "store": _guarded("store", "Store", lambda: _store_checks(wait=wait)),
        "runtime": _guarded("runtime", "Runtime", lambda: _runtime_checks(port, probe=probe)),
        "skills": _guarded("skills", "Valkama skill", _skill_checks),
        "commits": _guarded("commits", "Git commit hook", _commit_checks),
        "drivers": _guarded("drivers", "Execution drivers", _driver_checks),
        "quota": _guarded("quota", "Quota sources", _quota_source_checks),
        "quota-poll": _guarded("quota-poll", "Quota poll", _quota_poll_checks),
        "adapters": _guarded("adapters", "Adapters", _adapter_checks),
        "projects": _guarded("projects", "Projects", _project_checks),
    }
    if probe:
        _attempts_from_listener(groups, port)
    # A group nobody's level names would simply not appear, and a diagnostic
    # that quietly stops asking a question reads exactly like one that asked it
    # and got a pass. So the two lists have to agree, and disagreeing is an
    # error here rather than a gap a reader has to notice.
    named = {name for _, _, names in LEVELS for name in names}
    if named != set(groups):
        raise RuntimeError(f"doctor levels do not cover {sorted(set(groups) ^ named)}")
    levels: list[dict] = []
    for identifier, title, names in LEVELS:
        checks = [check for name in names for check in groups[name]]
        levels.append(
            {"id": identifier, "title": title, "status": worst_of(checks), "checks": checks}
        )
    every = [check for level in levels for check in level["checks"]]
    return {
        "interface_version": "valkama-doctor",
        "checked_at": utc.auto(utc.now()),
        # Levels rather than a flat list with a level field: the grouping is the
        # answer, and a reader that had to assemble it would be assembling a
        # second one that could differ from this.
        "levels": levels,
        "summary": {
            status: sum(1 for item in every if item["status"] == status) for status in STATUSES
        },
        "status": worst_of(every),
        # Counters rather than checks: what the hooks delivered and who wrote to
        # Planning. They have no status and are in no level, so they never add to
        # what passed and never stand in for a question nobody asked.
        "facts": _facts(),
    }


_SEVERITY = ("fail", "warn", "unknown", "ok")


def worst_of(checks: list[dict]) -> str:
    """One word for a set of checks, chosen by its worst member.

    Nine greens and one failure is a failure, not ninety percent. An empty set
    is `unknown` rather than `ok`: nothing was asked, so nothing passed. What is
    not set up is left out, and a set of nothing else is `off` itself.
    """

    if not checks:
        return "unknown"
    asked = [check for check in checks if check["status"] != "off"]
    return min((check["status"] for check in asked), key=_SEVERITY.index, default="off")


def _guarded(identifier: str, title: str, run: Callable[[], list[dict]]) -> list[dict]:
    """One group of checks, or one check saying the group could not run.

    A doctor is what somebody reaches for when the installation is already
    broken, so a group that raises has to become a finding rather than a
    traceback. The exception text is the detail: it is the most specific thing
    anyone has about a failure nothing anticipated.

    `unknown` rather than `fail`: what failed is the check, and the installation
    it covers may be fine. The group goes to the browser by its id, which the
    page names in the reader's language; the title is for the terminal.
    """

    try:
        return run()
    # A diagnostic may not choose which failures it survives: the whole reason
    # it is being run is that something unanticipated is wrong.
    except Exception as error:  # noqa: BLE001
        return [
            _check(
                identifier,
                title,
                "unknown",
                f"this check could not run: {type(error).__name__}: {error}",
                "Fix what the message names, or report it: a check that cannot"
                " run leaves everything it covers unknown.",
                presentation_code="check-failed",
                parameters={"group": identifier},
            )
        ]


def _configuration_checks() -> list[dict]:
    """Whether the configuration file can be read, and whether it resolved.

    §19.4 lists missing secrets among the things a doctor checks, and a
    reference to a variable nobody set is exactly that: the value is not blank,
    it is a piece of text that looks like a path and is not one. Nothing else
    in the product would notice — a store path of `${VALKAMA_DB_PATH}` is a
    filename SQLite will happily create.
    """

    try:
        file = configuration.read_file()
    except configuration.ConfigurationError as error:
        return [
            _check(
                "configuration",
                "Configuration file",
                "fail",
                str(error),
                "Fix the file or remove it; every setting has a default and an"
                " environment override.",
                presentation_code="configuration-invalid",
                parameters={"path": str(configuration.config_path())},
            )
        ]
    if not file:
        return [
            _check(
                "configuration",
                "Configuration file",
                "ok",
                f"no file at {configuration.config_path()}; defaults and environment only",
                presentation_code="configuration-defaults",
                parameters={"path": str(configuration.config_path())},
            )
        ]
    reading = configuration.report({})
    unresolved = [item for item in reading["settings"] if not item["resolved"]]
    if unresolved:
        names = ", ".join(item["key"] for item in unresolved)
        return [
            _check(
                "configuration",
                "Configuration file",
                "fail",
                f"unresolved reference for {names}: {unresolved[0]['reason']}",
                "Set the variable the reference names, or give the reference a ${VAR:-default}.",
                presentation_code="configuration-unresolved",
                parameters={"names": names},
            )
        ]
    named = ", ".join(sorted(file))
    return [
        _check(
            "configuration",
            "Configuration file",
            "ok",
            f"{configuration.config_path()} sets {named}",
            presentation_code="configuration-file",
            parameters={"names": named, "path": str(configuration.config_path())},
        )
    ]


def _store_checks(*, wait: bool = True) -> list[dict]:
    path = store.db_path()
    if not os.path.exists(path):
        return [
            _check(
                "store",
                "Primary store",
                "warn",
                f"no store at {path}",
                "Start Valkama once; the store is created on first open.",
                presentation_code="store-missing",
                parameters={"path": path},
            ),
            # A hook spools while there is no store, so the spool is worth
            # reading exactly when this check is not green.
            *_spool_checks(path),
        ]
    try:
        with store.read_only(path) as conn:
            stored = int(conn.execute("PRAGMA user_version").fetchone()[0])
            label = _migration_label(conn) if stored <= store.STORE_SCHEMA_VERSION else None
    except store.StoreTooOldError as failure:
        if failure.stored in store.DEVELOPMENT_SCHEMAS:
            return [
                _check(
                    "store-schema",
                    "Store schema",
                    "fail",
                    f"this build cannot migrate development schema {stored}",
                    "Keep the original and its images. Open a separate copy with the build that created it.",
                    presentation_code="store-schema-development",
                    parameters={"stored": stored},
                )
            ]
        return [
            _check(
                "store-schema",
                "Store schema",
                "fail",
                f"schema {stored} lacks the starting point for migration",
                "Keep the original and open a separate copy with Valkama 2.9 first.",
                presentation_code="store-schema-legacy",
                parameters={"stored": stored},
            )
        ]
    except sqlite3.Error as failure:
        return [
            _check(
                "store",
                "Primary store",
                "fail",
                f"{path} cannot be opened read-only: {failure}",
                "Close anything holding the file and check the disk; a restore is in ~/.valkama/backups.",
                presentation_code="store-unreadable",
                parameters={"path": path},
            )
        ]

    if label is not None:
        command = f"valkama migrate {_MIGRATIONS[label]}"
        return [
            _check(
                "store-schema",
                "Store schema",
                "warn",
                f"schema {stored} requires migration before this build can open it",
                f"Stop all sessions and run `{command}`.",
                presentation_code="store-schema-migration",
                parameters={"stored": stored, "command": command},
            ),
            _backup_check(path, wait=wait),
        ]
    checks = []
    if stored > store.STORE_SCHEMA_VERSION:
        checks.append(
            _check(
                "store-schema",
                "Store schema",
                "fail",
                f"the store is at schema {stored} and this build understands"
                f" {store.STORE_SCHEMA_VERSION}",
                "Restart the client so it spawns the server from the current checkout.",
                presentation_code="store-schema-newer",
                parameters={"stored": stored, "supported": store.STORE_SCHEMA_VERSION},
            )
        )
    else:
        checks.append(
            _check(
                "store-schema",
                "Store schema",
                "ok",
                f"schema {stored}, understood by this build",
                presentation_code="store-schema-supported",
                parameters={"stored": stored},
            )
        )
    checks.append(_backup_check(path, wait=wait))
    checks.append(_open_execution_check())
    checks.extend(_spool_checks(path))
    checks.extend(_execution_event_checks(path))
    checks.extend(_shape_checks(path))
    checks.append(_transcript_check(path))
    checks.append(_unpriced_usage_check(path))
    checks.append(_usage_copies_check(path))
    checks.append(_usage_reading_check(path))
    checks.append(_usage_organization_check(path))
    checks.append(_usage_context_check(path))
    return checks


#: How far back the delivery and identity counters look.
EVENT_WINDOW_DAYS = 14
#: How far back an agent write that found no confirmed session makes the identity
#: check warn: what a client does now, not what it did before a fix.
RECENT_FALLBACK_HOURS = 24

#: Writes that are not an agent's: the owner's UI, Valkama itself, the command line.
_NOT_AGENT_SOURCES = (planning_calls.BROWSER, planning_calls.VALKAMA, planning_calls.CLI)
#: What to do about each way an agent write can fail to find its session.
_FALLBACK_FIXES = {
    planning_calls.CLAUDE_NO_PAIR: (
        "claude-no-pair: Claude Code sent `claudecode/toolUseId`, but its PreToolUse hook left"
        " no pair beside the store. Register `valkama hook claude pre-tool-use` for the"
        " mcp__valkama__ tools and check that the store's directory exists."
    ),
    planning_calls.CLAUDE_HOOK_UNVERIFIED: (
        "claude-hook-unverified: an older hook's `_identity` came without `claudecode/toolUseId`"
        " to check it against. Restart that session so it runs the current hook."
    ),
    planning_calls.CLAUDE_HOOK_MISMATCH: (
        "claude-hook-mismatch: an `_identity` named another call than the one it came with,"
        " which is what a model typing one looks like."
    ),
    planning_calls.CODEX_META_MISMATCH: (
        "codex-meta-mismatch: an `_identity` disagreed with the session Codex sent."
    ),
}
#: The same for a call that carried no session at all, by the family of the client that
#: made it; "" is a call that did not say.
_NO_SESSION_FIXES = {
    "claude": (
        "mcp: Claude Code sent no `claudecode/toolUseId` in `_meta`: it stopped sending the"
        " key. Its calls stay unconfirmed, and its claims hold by author, until it sends it"
        " again."
    ),
    "codex": (
        "mcp: Codex sent no `sessionId` in `_meta`. Its calls stay unconfirmed, and its claims"
        " hold by author, until it sends it again."
    ),
    "": (
        "mcp: the call carried neither a session nor the client's name, so Valkama cannot say"
        " what made it. Compare the time with what was running, and update that client."
    ),
}


def _spool_checks(path: str) -> list[dict]:
    """Hook events still waiting beside the store, and files set aside as unreadable."""

    directory = spool.directory(path)
    waiting = spool.summary(directory)
    if waiting["pending"]:
        pending = _check(
            "hook-spool",
            "Hook spool",
            "warn",
            f"{waiting['pending']} hook event file(s) wait in {directory},"
            f" the oldest from {waiting['oldest'] or 'an unknown time'}",
            "Open the store once with the current build (start any MCP session or `serve`):"
            " hooks then write directly and drain the spool. Files that stay belong to a"
            " hook build whose schema the store does not match; reinstall the launcher.",
            presentation_code="hook-spool-pending",
            parameters={
                "count": waiting["pending"],
                "oldest": waiting["oldest"] or "",
                "path": directory,
            },
        )
    else:
        pending = _check(
            "hook-spool",
            "Hook spool",
            "ok",
            "no hook event waits in the spool",
            presentation_code="hook-spool-empty",
            parameters={"path": directory},
        )
    if not waiting["rejected"]:
        return [pending]
    rejected = _check(
        "hook-spool-rejected",
        "Rejected hook events",
        "warn",
        f"{waiting['rejected']} spool file(s) in {directory} could not be read and were set aside",
        "Read the `.rejected` files; they are never retried. Delete each once it is understood.",
        presentation_code="hook-spool-rejected",
        parameters={"count": waiting["rejected"], "path": directory},
    )
    return [pending, rejected]


def _execution_event_checks(path: str) -> list[dict]:
    """What the execution tree says about delivery and identity, read without writing."""

    try:
        with store.read_only(path) as conn:
            latest = conn.execute(
                "SELECT client, MAX(COALESCE(occurred_at, received_at)) FROM execution_events"
                " WHERE identity_source = ? GROUP BY client ORDER BY client",
                (ingest.IDENTITY_SOURCE,),
            ).fetchall()
            fallbacks = conn.execute(
                "SELECT identity_source, client, COUNT(*), MAX(received_at) FROM execution_events"  # noqa: S608 - only the fixed UTC format
                " WHERE kind = 'planning_write' AND identity_state = ?"
                " AND identity_source NOT IN (?,?,?)"
                f" AND received_at >= strftime('{utc_time.SQL_MILLISECONDS}', 'now', ?)"
                " GROUP BY identity_source, client ORDER BY identity_source, client",
                (
                    planning_calls.UNCONFIRMED,
                    *_NOT_AGENT_SOURCES,
                    f"-{RECENT_FALLBACK_HOURS} hours",
                ),
            ).fetchall()
    except sqlite3.Error as failure:
        return [
            _check(
                "execution-events",
                "Execution events",
                "unknown",
                f"the execution tree could not be read: {failure}",
                "Open the store once with the current build; it adds the table.",
                presentation_code="execution-events-unreadable",
            )
        ]
    checks = _write_identity_checks(fallbacks)
    observed_clients = {row[0] for row in latest}
    for client, title in skills.CLIENT_TITLES.items():
        evidence = input_diagnostics.recent(path, client, EVENT_WINDOW_DAYS)
        if evidence is not None:
            event, reason, at = evidence
            checks.append(
                _check(
                    f"hook-input-{client}",
                    f"{client} rejected hook input",
                    "warn",
                    f"{client} rejected {event} at {at}: {reason}. No session was inferred.",
                    "Compare the handler and the event shape in docs/hook-contract.md.",
                    presentation_code=f"hook-input-{reason}",
                    parameters={"client": title, "event": event, "at": at},
                )
            )
        # A client this user does not have sends nothing and owes nothing, and with no
        # event from any client the one line below says so for all of them.
        if latest and client not in observed_clients and skills.client_home(client).is_dir():
            checks.append(
                _check(
                    f"hook-unobserved-{client}",
                    f"{client} hook signals",
                    "unknown",
                    "No accepted lifecycle event from this client is recorded.",
                    "Check hook registration and permissions in the client. A quiet store cannot establish whether work is running.",
                    presentation_code="hook-input-unobserved",
                    parameters={"client": title},
                )
            )
    if latest:
        last = ", ".join(f"{client} {at}" for client, at in latest)
        checks.append(
            _check(
                "hook-last-event",
                "Last hook event",
                "ok",
                f"last hook event per client: {last}",
                presentation_code="hook-last-event",
                parameters={
                    "clients": [
                        {
                            "client": client,
                            "title": skills.CLIENT_TITLES.get(client, client),
                            "at": at,
                        }
                        for client, at in latest
                    ]
                },
            )
        )
    elif any(skills.client_home(client).is_dir() for client in skills.CLIENT_TITLES):
        checks.append(
            _check(
                "hook-last-event",
                "Last hook event",
                "unknown",
                "no client hook has written an event into this store",
                "Register the client hooks that run `valkama hook`; until then sessions are"
                " seen only through tool calls and launches.",
                presentation_code="hook-last-event-none",
            )
        )
    return checks


#: How many names of one sort a line about a client's changed format shows.
_SHAPES_SHOWN = 8


@dataclass(frozen=True)
class _Shape:
    """What one client's hooks or journals said in a form this build does not know."""

    source: str
    client: str
    #: A field the reader needs and did not find, or else one the client added.
    lost: bool
    names: list[str]
    version: str

    @property
    def title(self) -> str:
        return skills.CLIENT_TITLES.get(self.client, self.client)


def _client_shapes(path: str) -> list[_Shape]:
    """Each form of the last `EVENT_WINDOW_DAYS` days this build does not know, by client.

    Raises what reading the store raises.
    """

    since = utc.milliseconds((utc.now() - timedelta(days=EVENT_WINDOW_DAYS)).replace(microsecond=0))
    records: dict[str, dict[tuple[str, str], set[str]]] = {}
    versions: dict[str, str] = {}
    hooks = {
        client: found
        for client in ("claude", "codex")
        if (found := input_diagnostics.recent_shapes(path, client, EVENT_WINDOW_DAYS))
    }
    with store.read_only(path) as conn:
        for client, saved in conn.execute(usage_store.SHAPES_BY_CLIENT, {"since": since}):
            run = json.loads(saved)
            for differing in record_shapes.unknown(str(client), run):
                names = records.setdefault(str(client), {}).setdefault(differing, set())
                names.add(str(run.get("version") or ""))
        for client in hooks:
            row = conn.execute(usage_store.NEWEST_VERSION, {"client": client}).fetchone()
            versions[client] = str(row[0] or "") if row else ""
    shapes: list[_Shape] = []
    for sort in (record_shapes.MISSING, record_shapes.NEW):
        lost = sort == record_shapes.MISSING
        for client, met in sorted(records.items()):
            named = sorted(name for kind, name in met if kind == sort)
            seen = {version for name in named for version in met[sort, name]}
            shapes.append(
                _Shape("record", client, lost, named, ", ".join(sorted(filter(None, seen))))
            )
        for client, fields in sorted(hooks.items()):
            named = [f"{event}: {name}" for event, kind, name in fields if kind == sort]
            shapes.append(_Shape("hook", client, lost, named, versions[client]))
    return [shape for shape in shapes if shape.names]


def _shape_checks(path: str) -> list[dict]:
    """The fields of the clients' hooks and journals the reader needs and did not find: what
    they held is not counted. Nothing when all were there."""

    try:
        found = _client_shapes(path)
    except (sqlite3.Error, ValueError) as failure:
        return [
            _check(
                "client-shapes",
                "Client record formats",
                "unknown",
                f"what the runs say of their records could not be read: {failure}",
                "Open the store once with the current build.",
                presentation_code="client-shapes-unreadable",
            )
        ]
    return [_lost_shape(shape) for shape in found if shape.lost]


def _lost_shape(shape: _Shape) -> dict:
    names, version = _shown(shape.names), shape.version or "—"
    if shape.source == "record":
        kind = "journal format"
        detail = f"the journal of {shape.title} {version} lacks: {names}"
        fix = (
            "Update Valkama. If it is current, report the names above with the client version;"
            " no transcript text is needed. Usage of these records may be missing."
        )
    else:
        kind = "hook input"
        detail = (
            f"hook inputs of {shape.title} lack: {names}; its newest journal names version"
            f" {version}"
        )
        fix = (
            "Compare the fields with docs/hook-contract.md and update Valkama. If it is current,"
            " report the names above with the client version."
        )
    return _check(
        f"{shape.source}-shape-{shape.client}-missing",
        f"{shape.title} {kind}",
        "warn",
        detail,
        fix,
        presentation_code="record-shape-missing"
        if shape.source == "record"
        else "hook-shape-missing",
        parameters={"client": shape.title, "version": version, "names": names},
    )


def _shape_facts(path: str) -> list[dict]:
    """The records and fields a client added that this build does not know.

    A fact and no check: clients add them with most updates, and every field the reader needs is
    still there. Counted as a passed check it stood in green and said that something is not read.
    """

    try:
        found = _client_shapes(path)
    except sqlite3.Error, ValueError:
        # Said once, by the check of the same reading.
        return []
    return [
        _fact(
            f"{shape.source}-shape-{shape.client}-new",
            f"New in {shape.title} {'journals' if shape.source == 'record' else 'hook inputs'}",
            f"{shape.title} {shape.version or '—'} writes what this build does not know:"
            f" {_shown(shape.names)}",
            presentation_code="record-shape-new" if shape.source == "record" else "hook-shape-new",
            parameters={
                "client": shape.title,
                "version": shape.version or "—",
                "names": _shown(shape.names),
            },
        )
        for shape in found
        if not shape.lost
    ]


def _shown(names: list[str]) -> str:
    more = len(names) - _SHAPES_SHOWN
    return ", ".join(names[:_SHAPES_SHOWN]) + (f" (+{more})" if more > 0 else "")


def _writer(source: str, client: str | None) -> tuple[str, str]:
    """The family of the client behind an unconfirmed write, and what to call it.

    A client names itself; one that did not is told by a source only one client leaves,
    and otherwise has neither a family nor a name.
    """

    family = sessions.client_family(client or source)
    if family == "other" and client and source != planning_calls.MCP:
        family = sessions.client_family(source)
    if family in skills.CLIENT_TITLES:
        return family, skills.CLIENT_TITLES[family]
    return ("other", client) if client else ("", "")


def _write_identity_checks(fallbacks: list[tuple]) -> list[dict]:
    """The recent agent writes with no confirmed session, by the client that made them.

    Claude Code and Codex prove their session, so one of theirs that did not is a fault to
    act on, and so is one from a client that gave no name. A script or another client has
    no session to prove: its writes are named, as something the owner may not know of, and
    nothing is asked for.
    """

    faults: list[tuple] = []
    others: list[tuple] = []
    for source, client, count, at in fallbacks:
        family, name = _writer(source, client)
        (others if family == "other" else faults).append((family, name, source, count, at))
    checks = []
    if faults:
        fixes = dict.fromkeys(
            _NO_SESSION_FIXES[family]
            if source == planning_calls.MCP
            else _FALLBACK_FIXES.get(source, f"{source}: the call proved no session.")
            for family, _, source, _, _ in faults
        )
        checks.append(
            _check(
                "planning-write-identity-fallback",
                "Unconfirmed Planning writes",
                "warn",
                f"In the last {RECENT_FALLBACK_HOURS} hours agent writes found no confirmed"
                f" session: {_writers(faults)}",
                " ".join(fixes),
                presentation_code="planning-write-identity-fallback",
                parameters={
                    "count": sum(row[3] for row in faults),
                    "hours": RECENT_FALLBACK_HOURS,
                    "at": max(row[4] for row in faults),
                    "clients": _by_client(faults),
                },
            )
        )
    if others:
        checks.append(
            _check(
                "planning-write-other-clients",
                "Planning writes of other clients",
                "ok",
                f"In the last {RECENT_FALLBACK_HOURS} hours clients other than Claude Code and"
                f" Codex, such as scripts, wrote without a session: {_writers(others)}",
                presentation_code="planning-write-other-clients",
                parameters={
                    "count": sum(row[3] for row in others),
                    "hours": RECENT_FALLBACK_HOURS,
                    "at": max(row[4] for row in others),
                    "clients": _by_client(others),
                },
            )
        )
    return checks


def _writers(rows: list[tuple]) -> str:
    named = ", ".join(
        f"{name or 'a client that gave no name'} {count} ({source})"
        for _, name, source, count, _ in rows
    )
    return f"{named}, the newest at {max(row[4] for row in rows)}"


def _by_client(rows: list[tuple]) -> list[dict]:
    counts: dict[str, int] = {}
    for _, name, _, count, _ in rows:
        counts[name] = counts.get(name, 0) + count
    return [{"client": name, "count": count} for name, count in counts.items()]


def _facts() -> list[dict]:
    """The report's counters, or none when there is no store to count in.

    A store that is missing or cannot be read is already a finding of the store
    checks, so its absence here is said once, there.
    """

    # The same rule `_guarded` keeps for a check: a counter that raises -- even
    # resolving the store's path, from a configuration file that does not parse --
    # must not take the whole report with it. Nothing reads a fact to decide anything.
    try:
        path = store.db_path()
        return [*_event_facts(path), *_shape_facts(path)] if os.path.exists(path) else []
    except Exception:  # noqa: BLE001
        return []


def _event_facts(path: str) -> list[dict]:
    """What the hooks delivered through the spool and who wrote to Planning, lately."""

    since = f"-{EVENT_WINDOW_DAYS} days"
    try:
        with store.read_only(path) as conn:
            spooled = conn.execute(
                "SELECT COUNT(*) FROM execution_events WHERE delivery = 'spooled'"  # noqa: S608 - only the fixed UTC format
                f" AND received_at >= strftime('{utc_time.SQL_MILLISECONDS}', 'now', ?)",
                (since,),
            ).fetchone()[0]
            identities = conn.execute(
                "SELECT identity_state, identity_source, COUNT(*) FROM execution_events"  # noqa: S608 - only the fixed UTC format
                " WHERE kind = 'planning_write'"
                f" AND received_at >= strftime('{utc_time.SQL_MILLISECONDS}', 'now', ?)"
                " GROUP BY identity_state, identity_source ORDER BY 1, 2",
                (since,),
            ).fetchall()
    except sqlite3.Error:
        return []
    window = f"in the last {EVENT_WINDOW_DAYS} days"
    writes = ", ".join(f"{state}/{source} {count}" for state, source, count in identities)
    left = pairs.summary(path, now=utc.now().timestamp())
    identity_detail = (
        f"Planning writes {window} by identity and source: {writes}"
        if writes
        else f"no Planning write recorded its identity {window}"
    )
    if left["unclaimed"]:
        identity_detail += (
            f"; {left['unclaimed']} call pair(s) the Claude Code hook left in"
            f" {pairs.directory(path)} were taken by no call, the newest"
            f" {left['newest_age_seconds']} s old"
        )
    return [
        _fact(
            "hook-delivery",
            "Spooled hook events",
            f"{spooled} hook event(s) {window} reached the store through the spool",
            presentation_code="hook-delivery",
            parameters={"count": int(spooled), "days": EVENT_WINDOW_DAYS},
        ),
        _fact(
            "planning-write-identity",
            "Planning write identity",
            identity_detail,
            presentation_code="planning-write-identity",
            # Each pair as data, as `hook-last-event` sends its clients: the
            # states are `planning.calls.STATES` and the sources its `SOURCES`,
            # which the page puts in words. At most one row per state and source.
            parameters={
                "writes": [
                    {"state": str(state), "source": str(source), "count": int(count)}
                    for state, source, count in identities
                ],
                "days": EVENT_WINDOW_DAYS,
                "unclaimed_pairs": left["unclaimed"],
            },
        ),
    ]


#: How old the oldest owed copy may be before the archive check warns. A copy
#: too large for its hook is owed until the next sweep, which is normal.
TRANSCRIPT_PENDING_WARN_DAYS = 1


def _transcript_check(path: str) -> dict:
    """The transcript archive: copies kept, copies owed, and files no row names."""

    root = transcripts.directory(path)
    try:
        with store.read_only(path) as conn:
            found = transcripts.summary(conn, root)
            stale = bool(
                found["oldest_pending"]
                and conn.execute(
                    "SELECT julianday('now') - julianday(?) >= ?",
                    (found["oldest_pending"], TRANSCRIPT_PENDING_WARN_DAYS),
                ).fetchone()[0]
            )
    except sqlite3.Error as failure:
        return _check(
            "transcript-archive",
            "Transcript archive",
            "unknown",
            f"the execution tree could not be read: {failure}",
            "Open the store once with the current build; it adds the table.",
            presentation_code="transcript-archive-unreadable",
        )
    detail = (
        f"{found['archived']} transcript copy(ies), {found['bytes']} bytes"
        f" ({found['disk_bytes']} on disk), in {root};"
        f" {found['pending']} copy(ies) owed"
        + (f" since {found['oldest_pending']}" if found["oldest_pending"] else "")
        + f"; {found['orphans']} file(s) no row names"
        + (f"; {found['lost']} recorded copy(ies) missing from disk" if found["lost"] else "")
    )
    parameters = {
        key: found[key]
        for key in ("archived", "bytes", "disk_bytes", "pending", "orphans", "lost", "path")
    }
    if found["lost"] or found["orphans"] or stale:
        return _check(
            "transcript-archive",
            "Transcript archive",
            "warn",
            detail,
            "Owed copies are settled by the transcript sweep a long-running Valkama process"
            " runs; an owed copy whose source the client already deleted is recorded as gone."
            " A file no row names is never deleted by Valkama: after a store restore it may be"
            " the only copy left, so keep it or remove it by hand. A recorded copy missing"
            " from disk was removed outside Valkama and cannot be restored from here.",
            presentation_code="transcript-archive-attention",
            parameters=parameters,
        )
    return _check(
        "transcript-archive",
        "Transcript archive",
        "ok",
        detail,
        presentation_code="transcript-archive",
        parameters=parameters,
    )


def _unpriced_usage_check(path: str) -> dict:
    """Models that spent tokens and have no price, in the table or among those fetched since.

    Such a row adds nothing to any cost, so an estimate reads low without a word
    when a model comes into use before its price is added. A model that has one by now is
    no finding though its rows still wait for the background reader, and neither is one its
    vendor gives no public price (`usage_prices.UNLISTED`), which is named: nobody can add
    what is not published. One aggregate query.
    """

    try:
        with store.read_only(path) as conn:
            found = conn.execute(usage_store.UNPRICED_BY_MODEL).fetchall()
    except sqlite3.Error as failure:
        return _check(
            "usage-prices",
            "Usage prices",
            "unknown",
            f"the usage rows could not be read: {failure}",
            "Open the store once with the current build; it adds the table.",
            presentation_code="usage-prices-unreadable",
        )
    price_updates.load(path)
    # At the first of its unpriced requests: a price set by hand may start after them.
    found = [
        row
        for row in found
        if not (row[0] and usage_prices.priced(row[0], utc.parse(row[3]).timestamp()))
    ]
    if not found:
        return _check(
            "usage-prices",
            "Usage prices",
            "ok",
            "every model that spent tokens has a price",
            presentation_code="usage-prices",
        )
    missing = [row for row in found if row[0] not in usage_prices.UNLISTED]
    unlisted = [row for row in found if row[0] in usage_prices.UNLISTED]
    unpriceable = (
        f"{len(unlisted)} model(s) have no public price, so no cost includes them:"
        f" {_spent_by_model(unlisted)}"
    )
    if not missing:
        return _check(
            "usage-prices",
            "Usage prices",
            "ok",
            f"every model with a public price has it here; {unpriceable}",
            presentation_code="usage-prices-unlisted",
            parameters={
                "models": ", ".join(str(row[0]) for row in unlisted),
                "count": len(unlisted),
            },
        )
    listed = _spent_by_model(missing)
    return _check(
        "usage-prices",
        "Usage prices",
        "warn",
        f"{len(missing)} model(s) spent tokens with no price, so every cost that includes"
        f" them reads low: {listed}" + (f". {unpriceable}" if unlisted else ""),
        "Open Settings, Model prices, and press Update, or switch on automatic updates there."
        " A model LiteLLM's public list names gets its price, and the background reader reads"
        " the runs holding such rows again once, which prices them too. A model it does not"
        " name can be given a price of your own there.",
        presentation_code="usage-prices-missing",
        parameters={"models": listed, "count": len(missing)},
    )


def _spent_by_model(rows: Sequence[Sequence[object]]) -> str:
    return "; ".join(
        f"{model or 'no model recorded'}: {segments} segment(s), {tokens} token(s)"
        for model, segments, tokens, _first in rows
    )


def _usage_copies_check(path: str) -> dict:
    """Requests met in more than one usage run: what a copied transcript leaves.

    Each is counted once, by the run `usage_claims`' rule picks, and each of the others
    keeps a row for it in `usage_yields`. The reader skips the copies it knows of, so a
    number here is a new source of copies to find rather than one to assume away. One
    aggregate query over that table: each request once, however many runs left it.
    """

    try:
        with store.read_only(path) as conn:
            requests, runs = conn.execute(
                "SELECT COUNT(DISTINCT request), COUNT(DISTINCT run_id) FROM usage_yields"
            ).fetchone()
    except sqlite3.Error as failure:
        return _check(
            "usage-copies",
            "Requests in more than one run",
            "unknown",
            f"the requests left to another run could not be read: {failure}",
            "Open the store once with the current build; it adds the table.",
            presentation_code="usage-copies-unreadable",
        )
    if not requests:
        return _check(
            "usage-copies",
            "Requests in more than one run",
            "ok",
            "no request was met in more than one usage run",
            presentation_code="usage-copies-none",
        )
    return _check(
        "usage-copies",
        "Requests in more than one run",
        "ok",
        f"{requests} request(s) were met in more than one usage run: {runs} run(s) left them"
        " to the run that counts each, so each is counted once",
        presentation_code="usage-copies-found",
        parameters={"requests": int(requests), "runs": int(runs)},
    )


#: The usage segments and their seconds, all and those that name their organization.
_ORGANIZATION_SHARE = (
    "SELECT COUNT(*), COALESCE(SUM(organization IS NOT NULL), 0), COALESCE(SUM(seconds), 0),"
    " COALESCE(SUM(CASE WHEN organization IS NOT NULL THEN seconds ELSE 0 END), 0)"
    " FROM usage_segments"
)


def _share(part: float, whole: float) -> float:
    return round(100.0 * part / whole, 1) if whole else 0.0


def _usage_organization_check(path: str) -> dict:
    """What share of the usage segments, and of their seconds, names its organization.

    The reader takes the organization from the transcript alone, so a transcript older
    than the record a client writes leaves its rows unknown. None known at all, with
    rows to know it for, says the reader finds no such record anywhere. One query.
    """

    try:
        with store.read_only(path) as conn:
            segments, known, seconds, known_seconds = conn.execute(_ORGANIZATION_SHARE).fetchone()
    except sqlite3.Error as failure:
        return _check(
            "usage-organization",
            "Usage by organization",
            "unknown",
            f"the usage segments could not be read: {failure}",
            "Open the store once with the current build; it adds the columns.",
            presentation_code="usage-organization-unreadable",
        )
    parameters = {
        "segments": int(segments),
        "known": int(known),
        "seconds": round(float(seconds), 3),
        "known_seconds": round(float(known_seconds), 3),
        "share": _share(known, segments),
        "seconds_share": _share(known_seconds, seconds),
    }
    detail = (
        f"{parameters['known']} of {parameters['segments']} usage segment(s)"
        f" ({parameters['share']}%) and {round(float(known_seconds))} of"
        f" {round(float(seconds))} second(s) ({parameters['seconds_share']}%) name the"
        " organization they ran for"
    )
    if segments and not known:
        return _check(
            "usage-organization",
            "Usage by organization",
            "off",
            detail,
            "Claude Code names the organization before its requests and Codex in a rollout's"
            " first record; a transcript older than that names none, and its rows stay"
            " unknown. With none known at all, see whether the usage reading line still has"
            " runs waiting to be read again, and whether recent sessions were read.",
            presentation_code="usage-organization-none",
            parameters=parameters,
        )
    return _check(
        "usage-organization",
        "Usage by organization",
        "ok",
        detail,
        presentation_code="usage-organization",
        parameters=parameters,
    )


#: How many client versions the context check names in its line; its parameters carry up to 32.
_CONTEXT_VERSIONS_SHOWN = 6


def _usage_context_check(path: str) -> dict:
    """The context composition of the segments of the last `EVENT_WINDOW_DAYS` days: the
    share of `unattributed` context tokens by client and client version, and the segments
    whose parts do not add up to them. Three queries, each from the segments of the window.

    A client version whose share is larger than the others' says its records explain less
    of its context, as a new format the reader does not know would. Parts that do not add
    up are a defect of the reader, and so warn.
    """

    since = utc.milliseconds((utc.now() - timedelta(days=EVENT_WINDOW_DAYS)).replace(microsecond=0))
    try:
        with store.read_only(path) as conn:
            uneven = conn.execute(usage_store.PARTS_UNEVEN, {"since": since}).fetchall()
            (missing,) = conn.execute(usage_store.PARTS_MISSING, {"since": since}).fetchone()
            found = conn.execute(usage_store.UNATTRIBUTED_BY_CLIENT, {"since": since}).fetchmany(32)
    except sqlite3.Error as failure:
        return _check(
            "usage-context",
            "Context composition",
            "unknown",
            f"the context parts could not be read: {failure}",
            "Open the store once with the current build; it adds the tables.",
            presentation_code="usage-context-unreadable",
        )
    clients = [
        {
            "client": str(client),
            "version": str(version),
            "tokens": int(tokens or 0),
            "unattributed": int(unattributed or 0),
            # Two places: a share of a tenth of a percent is what tells one version from another.
            "share": round(100.0 * (unattributed or 0) / tokens, 2) if tokens else 0.0,
        }
        for client, version, tokens, unattributed in found
    ]
    shown = "; ".join(
        f"{entry['client']} {entry['version'] or '(no version)'} {entry['share']}%"
        for entry in clients[:_CONTEXT_VERSIONS_SHOWN]
    )
    detail = (
        f"unattributed context tokens of the last {EVENT_WINDOW_DAYS} days by client version:"
        f" {shown or 'no parts yet'}; {len(uneven)} segment(s) whose parts do not add up,"
        f" {int(missing)} with no parts yet"
    )
    parameters = {
        "days": EVENT_WINDOW_DAYS,
        "clients": clients,
        "uneven": len(uneven),
        "missing": int(missing),
    }
    if uneven:
        return _check(
            "usage-context",
            "Context composition",
            "warn",
            detail,
            "A segment's parts are written with it and add up to its tokens and cost; ones"
            " that do not are a defect of the reader. `valkama usage rebuild --session <id>`"
            " writes a run's parts again.",
            presentation_code="usage-context-uneven",
            parameters=parameters,
        )
    return _check(
        "usage-context",
        "Context composition",
        "ok",
        detail,
        presentation_code="usage-context",
        parameters=parameters,
    )


def _usage_reading_check(path: str) -> dict:
    """Where reading the usage runs again stands, from what the runs say. One query."""

    try:
        with store.read_only(path) as conn:
            found = usage_reread.standing(conn)
    except sqlite3.Error as failure:
        return _check(
            "usage-reading",
            "Usage read again",
            "unknown",
            f"the usage runs could not be read: {failure}",
            "Open the store once with the current build; it adds the columns.",
            presentation_code="usage-reading-unreadable",
        )
    detail = found.describe()
    parameters = {
        "current": found.current,
        "waiting": found.waiting,
        "reread": found.reread,
        "refused": found.listed(),
    }
    if "failed" in found.refused:
        return _check(
            "usage-reading",
            "Usage read again",
            "warn",
            detail,
            "A run whose reading again failed keeps the rows an older reading wrote, and is"
            " not tried again until a newer reading makes it stale. `valkama usage rebuild"
            " --session <id>` on one of them names the error.",
            presentation_code="usage-reading-failed",
            parameters=parameters,
        )
    return _check(
        "usage-reading",
        "Usage read again",
        "ok",
        detail,
        presentation_code="usage-reading",
        parameters=parameters,
    )


def _snapshot_header(entry: os.DirEntry[str]) -> bool:
    """Check a snapshot's SQLite header and page extent without reading its contents."""

    with open(entry.path, "rb") as handle:
        header = handle.read(100)
        size = os.fstat(handle.fileno()).st_size
    if len(header) != 100 or not header.startswith(b"SQLite format 3\x00"):
        return False
    page = int.from_bytes(header[16:18], "big")
    if page == 1:
        page = 65536
    return 512 <= page <= 65536 and page & (page - 1) == 0 and size >= page and size % page == 0


_MIGRATIONS = {
    store.WORK_MODEL_LABEL: "work-model",
    store.RELEASE_3_1_LABEL: "3.1",
    store.RELEASE_3_2_LABEL: "3.2",
}


def _migration_label(conn: sqlite3.Connection) -> str | None:
    """Use the migration gate itself, including the checks for ambiguous generations."""

    try:
        store.refuse_another_generation(conn)
    except store.WorkModelMigrationRequiredError:
        return store.WORK_MODEL_LABEL
    except store.ReleaseMigrationRequiredError:
        return store.RELEASE_3_1_LABEL
    except store.Release32MigrationRequiredError:
        return store.RELEASE_3_2_LABEL
    return None


def _verify_migration_copy(
    path: str, label: str, owner: tuple[str, str], *, wait: bool
) -> snapshot_readings.Reading | None:
    """Raise when the snapshot is not this store's or is damaged; when it was last read whole.

    Without `wait` it is never read whole here: a reading that is due goes to a thread, and
    None says that this snapshot has not been read yet.
    """

    with store.read_only(path, immutable=True) as conn:
        if store_backups.owner_identity(conn) != owner or _migration_label(conn) != label:
            raise RuntimeError("snapshot does not match the store or migration")
        conn.execute("SELECT work_item_id, title FROM work_items LIMIT 0")
    store_backups.verify_pictures(path)
    last = snapshot_readings.last(path)
    if last is None or last.due():
        if wait:
            return snapshot_readings.read(path)
        snapshot_readings.read_in_background(path)
        if snapshot_readings.refused(path):
            raise RuntimeError("the snapshot is damaged")
    return last


def _backup_check(path: str, *, wait: bool = True) -> dict:
    location = store.backup_location(path)
    prefix = f"{location.prefix}-"
    try:
        with store.read_only(path) as conn:
            owner = store_backups.owner_identity(conn)
            version = int(conn.execute("PRAGMA user_version").fetchone()[0])
    except sqlite3.Error, ValueError:
        owner = None
    try:
        try:
            entries = os.scandir(location.directory)
        except FileNotFoundError:
            entries = None
        readings: list[snapshot_readings.Reading | None] = []
        refused = False
        if entries is not None:
            with entries:
                for entry in entries:
                    if not (entry.name.startswith(prefix) and entry.name.endswith(".sqlite3")):
                        continue
                    if not entry.is_file(follow_symlinks=False) or not _snapshot_header(entry):
                        refused = True
                        continue
                    label = store_backups.snapshot_label(entry.name, location.prefix)
                    if label is None or label not in _MIGRATIONS:
                        continue
                    if owner is None:
                        refused = True
                        continue
                    try:
                        readings.append(_verify_migration_copy(entry.path, label, owner, wait=wait))
                    except OSError, RuntimeError, ValueError, sqlite3.Error:
                        refused = True
    except OSError as failure:
        return _check(
            "store-backups",
            "Recovery point",
            "unknown",
            f"the migration snapshots cannot be listed: {failure}",
            "Check that the backups directory is accessible.",
            presentation_code="backups-unreadable",
        )
    whole = [reading.read_at for reading in readings if reading is not None]
    if whole:
        read_at = utc.auto(datetime.fromtimestamp(min(whole), UTC).replace(microsecond=0))
        return _check(
            "store-backups",
            "Recovery point",
            "ok",
            f"{len(whole)} snapshot(s) in {location.directory}, read whole at {read_at}",
            presentation_code="backups-available",
            parameters={"count": len(whole), "path": location.directory, "read_at": read_at},
        )
    if readings:
        return _check(
            "store-backups",
            "Recovery point",
            "ok",
            f"{len(readings)} snapshot(s) in {location.directory} belong to this store; they are"
            " being read whole now, and the next report says whether they are sound",
            presentation_code="backups-reading",
            parameters={"count": len(readings), "path": location.directory},
        )
    if refused:
        return _check(
            "store-backups",
            "Recovery point",
            "unknown",
            "no candidate passed the store, schema, integrity and image checks",
            "Check the files and their ownership against an independent backup.",
            presentation_code="backups-unreadable",
        )
    history = store_lock.migration_history(path, owner[1], version) if owner else "unknown"
    if history == "migrated":
        return _check(
            "store-backups",
            "Recovery point",
            "warn",
            "the migration backup directory has no recovery point",
            "Locate the earlier migration snapshot or restore it from an independent backup.",
            presentation_code="backups-missing",
        )
    if history != "fresh":
        return _check(
            "store-backups",
            "Recovery point",
            "unknown",
            "no migration snapshot found; this store's earlier schema is unknown",
            "Check the store's migration records or independent backups.",
            presentation_code="backups-history-unknown",
        )
    return _check(
        "store-backups",
        "Recovery point",
        "ok",
        "none yet: the first schema migration automatically takes a snapshot",
        presentation_code="backups-none-yet",
    )


def _open_execution_check() -> dict:
    """Attempts a previous process left running, which nothing can now reap."""

    try:
        conn = store.open_read_only()
    except Exception as failure:  # noqa: BLE001 -- the store check above names the cause
        return _check(
            "executions-open",
            "Open attempts",
            "unknown",
            f"the store could not be opened: {failure}",
            "Fix the store check above first.",
            presentation_code="attempts-store-unavailable",
        )
    # The server closes what a previous process left open only when it starts, so
    # an attempt this process is running has no end either. The runner is what
    # holds those; everything else open has no process left to end it.
    try:
        held = {str(entry["execution_id"]) for entry in runner.RUNNER.running()}
        scope = store_metadata.read_store_metadata(conn)["data_scope_id"]
        rows = conn.execute("SELECT execution_id FROM executions WHERE ended_at IS NULL").fetchall()
        open_count = sum(1 for row in rows if str(row[0]) not in held)
    except sqlite3.Error as failure:
        return _check(
            "executions-open",
            "Open attempts",
            "unknown",
            f"attempts could not be read: {failure}",
            "",
            presentation_code="attempts-unreadable",
        )
    finally:
        conn.close()
    return _open_attempts(scope, open_count)


def _open_attempts(scope: str, open_count: int) -> dict:
    if not open_count:
        return _check(
            "executions-open",
            "Open attempts",
            "ok",
            "no attempt is left open",
            presentation_code="attempts-clear",
            parameters={"scope": scope},
        )
    return _check(
        "executions-open",
        "Open attempts",
        "warn",
        f"{open_count} attempt(s) have no end, and a launch cannot outlive its process",
        "Start the server once: it closes attempts it can no longer poll, stop or reap.",
        presentation_code="attempts-open",
        parameters={"count": open_count, "scope": scope},
    )


#: What each state of a client's copy of the skill says, and what to do about it.
_SKILL_FINDINGS = {
    "installed": ("ok", "skill-installed", "", ""),
    "missing": (
        "warn",
        "skill-missing",
        "{title} has no Valkama skill, so its agents work the planning tools without"
        " the procedure around them",
        "Run `valkama skill install --client {client}`.",
    ),
    "outdated": (
        "warn",
        "skill-outdated",
        "{title}'s Valkama skill is from another release than the one the launcher"
        " pins, so it can describe tools that changed",
        "Run `valkama skill install --client {client}`; `valkama launcher install`"
        " also refreshes it.",
    ),
    "drifted": (
        "warn",
        "skill-drifted",
        "{title}'s Valkama skill differs from what Valkama wrote: {detail}",
        "Run `valkama skill install --client {client} --force` to put Valkama's back;"
        " that discards the edits.",
    ),
    "unmanaged": (
        "warn",
        "skill-unmanaged",
        "{path} holds a skill named valkama that Valkama did not write: {detail}",
        "Remove it, or replace it with `valkama skill install --client {client} --force`.",
    ),
}


#: How long a registered status line, or an enabled mod, may go without a reading before
#: the doctor calls it silent. A reading is kept only when a value changed, and a session
#: that works changes its five-hour share with every response.
STATUSLINE_SILENT_DAYS = 3
#: `valkama statusline` in a status line command, however the command names Valkama:
#: the stable command, the launcher's shim or a checkout's entry point.
_STATUSLINE_COMMAND = re.compile(
    r"""(?:^|[\s/\\'"])(?:valkama|valkama\.cmd|valkama\.py|valkama-launcher\.py)['"]?"""
    r"\s+statusline(?=\s|$)",
    re.IGNORECASE,
)


def status_line_command(settings: Path) -> str | None:
    """The status line command a Claude Code settings file names, or None.

    Read-only. A missing file names none; one that cannot be read or is not a JSON
    object raises `OSError` or `ValueError`.
    """

    document = _json_object(settings)
    if document is None:
        return None
    status_line = document.get("statusLine")
    if not isinstance(status_line, dict) or status_line.get("type") != "command":
        return None
    command = status_line.get("command")
    return command if isinstance(command, str) else None


def _last_reading(path: str, source: str) -> str | None:
    """When the latest sample of a live quota source was read, or None."""

    if not os.path.isfile(path):
        return None
    try:
        with store.read_only(path) as conn:
            row = conn.execute(
                "SELECT MAX(at) FROM quota_samples WHERE source = ?", (source,)
            ).fetchone()
    except sqlite3.Error:
        return None
    return row[0] if row and isinstance(row[0], str) else None


def _silent(last: str | None) -> bool:
    since = utc.now() - timedelta(days=STATUSLINE_SILENT_DAYS)
    return last is None or last < utc.milliseconds(since)


#: The sources that feed the quota as sessions run, as the report's sentences name them.
_LIVE_SOURCES = {"statusline": "the status line", "mod": "the mod", "poll": "the quota poll"}


def _quota_source_checks() -> list[dict]:
    """Whether each source a session feeds the quota by does: the status line and the mod.

    One live source is enough, so a source that is not set up asks for something only
    while none of the others (`_LIVE_SOURCES`) has a recent reading. The same goes for a
    silent status line, which the VS Code extension never runs. A silent mod is a finding
    either way: it reads in every session, wherever that runs.
    """

    path = store.db_path()
    feeding = [source for source in _LIVE_SOURCES if not _silent(_last_reading(path, source))]
    return [
        _status_line_source_check([one for one in feeding if one != "statusline"]),
        _mod_source_check([one for one in feeding if one != "mod"]),
    ]


def _fed_by(others: Sequence[str]) -> str:
    """The sentence that says which other sources feed the quota; empty for none."""

    named = " and ".join(_LIVE_SOURCES[one] for one in others)
    return f" The quota arrives from {named}." if named else ""


def _status_line_source_check(others: Sequence[str]) -> dict:
    """Whether Claude Code's status line feeds the quota: off, silent or working.

    `others` are the other live sources with a recent reading.
    """

    settings = skills.client_home("claude") / "settings.json"
    scope = (
        f" Only {settings} is read: sessions under WSL or under another CLAUDE_CONFIG_DIR"
        " are not checked."
    )
    title = "Status line quota source"
    parameters: dict[str, object] = {"settings": str(settings)}
    try:
        command = status_line_command(settings)
    except (OSError, ValueError) as failure:
        return _check(
            "quota-statusline",
            title,
            "unknown",
            f"{settings} cannot be read: {failure}.{scope}",
            "Make the file valid JSON; Claude Code does not read it as it is either.",
            presentation_code="quota-statusline-unreadable",
            parameters=parameters,
        )
    if command is None or not _STATUSLINE_COMMAND.search(command):
        return _check(
            "quota-statusline",
            title,
            "off",
            "off: Claude Code's status line does not run `valkama statusline`, so no"
            f" quota is read from it.{_fed_by(others)}{scope}",
            "Make `valkama statusline` the status line command; a status line command"
            " already set stays shown when it is passed with `--previous`.",
            presentation_code="quota-statusline-off",
            parameters=parameters,
        )
    last = _last_reading(store.db_path(), "statusline")
    # A parameter is text, a number or a flag: the page refuses the whole report for a null.
    parameters = {**parameters, "last": last or "", "days": STATUSLINE_SILENT_DAYS}
    if _silent(last) and others:
        return _check(
            "quota-statusline",
            title,
            "ok",
            "set up: `valkama statusline` is Claude Code's status line. No status line"
            f" reading reached the store in {STATUSLINE_SILENT_DAYS} days (last:"
            f" {last or 'never'}), which is expected while no session runs in a terminal:"
            f" the VS Code extension runs no status line.{_fed_by(others)}{scope}",
            presentation_code="quota-statusline-idle",
            parameters=parameters,
        )
    if _silent(last):
        return _check(
            "quota-statusline",
            title,
            "warn",
            "silent: `valkama statusline` is Claude Code's status line, but no status"
            f" line reading reached the store in {STATUSLINE_SILENT_DAYS} days"
            f" (last: {last or 'never'}). Claude Code runs the status line only in"
            " terminal sessions, not in the VS Code extension, and reports the quota only"
            f" for a subscription account, after a session's first response.{scope}",
            "Work in a Claude Code terminal session; a reading the store could not take"
            " waits in the hook spool and arrives with the next hook event.",
            presentation_code="quota-statusline-silent",
            parameters=parameters,
        )
    return _check(
        "quota-statusline",
        title,
        "ok",
        f"working: Claude Code's status line runs `valkama statusline`; last reading {last}."
        f"{scope}",
        presentation_code="quota-statusline-working",
        parameters=parameters,
    )


#: Valkama's Claude Code mod, `server/mod/valkama-quota`, by the name its manifest gives it.
MOD_NAME = "valkama-quota"


def _json_object(path: Path) -> dict | None:
    """A client file read as a JSON object; None when it is missing.

    One that cannot be read or is not a JSON object raises `OSError` or `ValueError`.
    """

    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    document = json.loads(text)
    if not isinstance(document, dict):
        raise ValueError(f"{path.name} is not a JSON object")
    return document


def _plugin_name(folder: Path) -> str | None:
    try:
        manifest = _json_object(folder / ".claude-plugin" / "plugin.json")
    except OSError, ValueError:
        return None
    name = manifest.get("name") if manifest else None
    return name if isinstance(name, str) else None


def mod_installation(home: Path) -> tuple[str, str]:
    """Whether Claude Code loads Valkama's mod for this user: a state and how.

    The state is `on`, `disabled` (installed, not enabled) or `absent`. The mod is on
    when the user's settings enable `valkama-quota@<marketplace>` and the plugin record
    has it installed, or when `CLAUDE_CODE_PLUGIN_DIRS` in the settings' `env` names a
    folder that holds it. Read-only: a settings file or plugin record that cannot be
    read raises `OSError` or `ValueError`.
    """

    settings = _json_object(home / "settings.json") or {}
    record = _json_object(home / "plugins" / "installed_plugins.json") or {}
    installed = record.get("plugins")
    keys = [
        key
        for key, entries in (installed.items() if isinstance(installed, dict) else ())
        if isinstance(key, str) and key.partition("@")[0] == MOD_NAME and entries
    ]
    enabled = settings.get("enabledPlugins")
    for key in keys:
        if isinstance(enabled, dict) and enabled.get(key) is True:
            return "on", f"installed as {key} and enabled"
    environment = settings.get("env")
    folders = environment.get("CLAUDE_CODE_PLUGIN_DIRS") if isinstance(environment, dict) else None
    for folder in folders.split(os.pathsep) if isinstance(folders, str) else ():
        if folder.strip() and _plugin_name(Path(folder.strip()).expanduser()) == MOD_NAME:
            return "on", f"loaded from {folder.strip()} by CLAUDE_CODE_PLUGIN_DIRS"
    if keys:
        return "disabled", f"installed as {keys[0]} but not enabled"
    return "absent", "not installed"


def _mod_source_check(others: Sequence[str]) -> dict:
    """Whether Valkama's Claude Code mod feeds the quota: off, silent or working.

    `others` are the other live sources with a recent reading.
    """

    home = skills.client_home("claude")
    scope = (
        f" Only {home} is read, at the user scope: a mod enabled for one project, loaded"
        " with --plugin-dir or from a shell's CLAUDE_CODE_PLUGIN_DIRS, or under WSL or"
        " another CLAUDE_CONFIG_DIR is not checked."
    )
    title = "Mod quota source"
    parameters: dict[str, object] = {"config": str(home), "mod": MOD_NAME}
    try:
        state, how = mod_installation(home)
    except (OSError, ValueError) as failure:
        return _check(
            "quota-mod",
            title,
            "unknown",
            f"Claude Code's settings or plugin record cannot be read: {failure}.{scope}",
            "Make the file valid JSON; Claude Code does not read it as it is either.",
            presentation_code="quota-mod-unreadable",
            parameters=parameters,
        )
    parameters = {**parameters, "state": state}
    if state != "on":
        return _check(
            "quota-mod",
            title,
            "off",
            f"off: Valkama's Claude Code mod `{MOD_NAME}` is {how}, so no quota is read"
            f" from it.{_fed_by(others)}{scope}",
            "Install and enable it as docs/guides/client-hooks.md says; the mod reads"
            " the quota in every session, the VS Code extension's too.",
            presentation_code="quota-mod-off",
            parameters=parameters,
        )
    last = _last_reading(store.db_path(), "mod")
    parameters = {**parameters, "last": last or "", "days": STATUSLINE_SILENT_DAYS}
    if _silent(last):
        return _check(
            "quota-mod",
            title,
            "warn",
            f"silent: Valkama's Claude Code mod is {how}, but no mod reading reached the"
            f" store in {STATUSLINE_SILENT_DAYS} days (last: {last or 'never'}). The mod"
            " reads the quota only for a subscription account, after a model response, and"
            f" hands it to the managed launcher's `valkama statusline --source=mod`.{scope}",
            "Run `valkama launcher install` if the launcher is missing or pins a release"
            " from before the mod, and work in a Claude Code session; a reading the store"
            " could not take waits in the hook spool.",
            presentation_code="quota-mod-silent",
            parameters=parameters,
        )
    return _check(
        "quota-mod",
        title,
        "ok",
        f"working: Valkama's Claude Code mod is {how}; last reading {last}.{scope}",
        presentation_code="quota-mod-working",
        parameters=parameters,
    )


#: What to do about each state of the Git hook but `installed`, by the state the three read as.
_COMMIT_HOOK_FIXES = {
    "missing": "Run `valkama git-hook install` (or `valkama setup --apply`): Valkama then"
    " attaches each commit an agent's shell makes to the task its session holds.",
    "stale": "Run `valkama git-hook install`: the hooks then run the launcher installed now."
    " `valkama launcher install` does the same for every hook that is there.",
    "disabled": "Git skips a hook whose `hook.<name>.enabled` is false. To run it again:"
    " `git config --global --unset hook.<name>.enabled`.",
    "unsupported": "This Git runs no hooks from its configuration (`git hook list` does not"
    " show them). Install a Git that does; until then the closing check still names the"
    " commits no hook reported.",
}


def _commit_checks() -> list[dict]:
    """Valkama's Git hook in the global configuration, and the commit records it left."""

    return [_commit_hook_check(), _commit_records_check()]


def _commit_hook_check() -> dict:
    reading = git_hook.hook_states()
    state = git_hook.overall(reading["hooks"])
    names = ", ".join(entry["name"] for entry in reading["hooks"] if entry["state"] == state)
    parameters = {"state": state, "names": names, "path": reading["global_file"]}
    if state == "installed":
        return _check(
            "commit-hook",
            "Git commit hook",
            "ok",
            f"Git runs {names} from {reading['global_file']}",
            presentation_code="commit-hook-installed",
            parameters=parameters,
        )
    return _check(
        "commit-hook",
        "Git commit hook",
        "warn",
        f"{state}: {names} in {reading['global_file']}",
        _COMMIT_HOOK_FIXES[state],
        presentation_code=f"commit-hook-{state}",
        parameters=parameters,
    )


def _commit_records_check() -> dict:
    """Records no client hook took for an hour, and the files set aside as unreadable.

    The planning sweep takes a record after an hour (`planning.commits.SWEEP_AGE_NS`),
    so one older than that waits for a process to run the sweep. A file it could not
    read for a week is in `commits/rejected/` and is never retried.
    """

    found = git_hook.waiting()
    now = time.time_ns()
    old = [at for at, _key, _path in found["files"] if at <= now - planning_commits.SWEEP_AGE_NS]
    rejected = found["rejected"]
    parameters = {
        "waiting": len(found["files"]),
        "count": len(old),
        "oldest": commit_records.timestamp(old[0]) if old else "",
        "rejected": sum(rejected.values()),
        "paths": ", ".join(rejected),
    }
    if not old and not rejected:
        return _check(
            "commit-records",
            "Commit records",
            "ok",
            f"{parameters['waiting']} commit record(s) waiting, none for over an hour",
            presentation_code="commit-records-current",
            parameters=parameters,
        )
    parts = []
    fixes = []
    if old:
        parts.append(
            f"{len(old)} commit record(s) waited over an hour, the oldest from"
            f" {parameters['oldest']}"
        )
        fixes.append(
            "Start any MCP session or `serve`: its sweep takes the records older than an"
            " hour every ten minutes."
        )
    if rejected:
        parts.append(
            f"{parameters['rejected']} unreadable record(s) set aside in {parameters['paths']}"
        )
        fixes.append(
            "Read the files in `commits/rejected/`; they are never retried. Delete each once"
            " it is understood."
        )
    # Each state has its own code with the words for its counts: a check that waits and
    # sets records aside must not show the one and hide the other.
    if old and rejected:
        code = "commit-records-waiting-rejected"
    elif old:
        code = "commit-records-waiting"
    else:
        code = "commit-records-rejected"
    return _check(
        "commit-records",
        "Commit records",
        "warn",
        "; ".join(parts),
        " ".join(fixes),
        presentation_code=code,
        parameters=parameters,
    )


def _skill_checks() -> list[dict]:
    """Each client's copy of the skill, for the clients this user has."""

    present = [
        entry for entry in skills.copies() if entry["detected"] or entry["state"] != "missing"
    ]
    if not present:
        return [
            _check(
                "skill",
                "Valkama skill",
                "off",
                "neither Claude Code nor Codex is set up for this user, so no skill is needed",
                presentation_code="skill-no-client",
            )
        ]
    checks = []
    for entry in present:
        client = str(entry["client"])
        title = skills.CLIENT_TITLES[client]
        status, code, detail, fix = _SKILL_FINDINGS[str(entry["state"])]
        if entry.get("fix"):
            code = "skill-unsafe"
            detail = "{title}'s Valkama skill needs manual inspection: {detail}"
        facts = {
            "client": client,
            "title": title,
            "path": str(entry["path"]),
            "detail": str(entry["detail"] or ""),
        }
        checks.append(
            _check(
                f"skill-{client}",
                f"Valkama skill for {title}",
                status,
                detail.format(**facts) if detail else f"installed at {entry['path']}",
                str(entry.get("fix") or fix.format(**facts)),
                presentation_code=code,
                parameters={"client": client, "title": title, "path": str(entry["path"])},
            )
        )
    return checks


def _runtime_checks(port: int, *, probe: bool) -> list[dict]:
    snapshot = static_assets.capture_runtime_snapshot(
        static_assets.SOURCE_ROOT, static_assets.DIST_DIR
    )
    checks = [
        _check(
            "web-build",
            "Built interface",
            "ok",
            f"{static_assets.DIST_DIR} carries a build",
            presentation_code="web-build-available",
            parameters={"path": static_assets.DIST_DIR},
        )
        if "index.html" in snapshot.assets
        else _check(
            "web-build",
            "Built interface",
            "fail",
            f"{static_assets.DIST_DIR} has no index.html",
            "Run `npm ci && npm run build` in web/.",
            presentation_code="web-build-missing",
            parameters={"path": static_assets.DIST_DIR},
        )
    ]
    checks.extend(_autostart_check())
    checks.extend(_watch_runner_check())
    checks.extend(_conditions_check())
    checks.extend(_alerts_check())
    checks.extend(_desktop_app_check())
    if not probe:
        return checks
    checks.append(_listener_check(port, snapshot.identity))
    return checks


def _alerts_check() -> list[dict]:
    """One line: whether a toast can reach the owner, from what is on disk.

    It asks only `readiness.installed`: Windows' own answer needs the helper, which
    would compile here, and this report writes nothing. The settings screen asks that
    question and can show a trial toast. No toast is ever shown from here.
    """

    if sys.platform != "win32":
        return []
    title = "Windows notifications"
    if os.environ.get(toast.SWITCH):
        return [
            _check(
                "alerts",
                title,
                "off",
                f"off: {toast.SWITCH} is set",
                presentation_code="alerts-switched-off",
                parameters={"switch": toast.SWITCH},
            )
        ]
    found = alert_readiness.installed()
    if not found["shortcut"]:
        if desktop_app.installed_path() is None:
            return [
                _check(
                    "alerts",
                    title,
                    "off",
                    "off: they need the desktop app, which is not installed",
                    presentation_code="alerts-no-desktop",
                )
            ]
        return [
            _check(
                "alerts",
                title,
                "warn",
                "the Start menu has no Valkama shortcut, so Windows drops every toast",
                "Reinstall the desktop app",
                presentation_code="alerts-no-shortcut",
            )
        ]
    if not found["helper"]:
        return [
            _check(
                "alerts",
                title,
                "warn",
                "the toast helper cannot be built: this Windows lacks the .NET Framework 4 "
                "compiler or the WinRT metadata",
                "Turn on .NET Framework 4 in Windows features",
                presentation_code="alerts-no-helper",
            )
        ]
    return [
        _check(
            "alerts",
            title,
            "ok",
            f"shortcut found, helper can be built, listener at login {found['autostart']}",
            presentation_code="alerts-ready",
            parameters={"autostart": found["autostart"]},
        )
    ]


def _desktop_app_check() -> list[dict]:
    """One line: whether the desktop app packs the desktop sources of the pinned release.

    `launcher install` leaves the app as it was, and the app's version does not move
    with its sources, so an app built from an older commit runs on, looking current,
    until something says so. The reading is `launcher status`'s own, which reads only.
    """

    try:
        reading = launcher.report()["desktop_app"]
    except launcher.LauncherError:
        return []
    if not isinstance(reading, dict) or reading.get("state") == "unsupported":
        return []
    title = "Desktop app"
    state = reading["state"]
    release = reading.get("release")
    revision = Path(release).name[:12] if isinstance(release, str) else ""
    fix = str(reading.get("fix", ""))
    if state == "absent":
        return [
            _check(
                "desktop-app",
                title,
                "off",
                "not installed",
                presentation_code="desktop-app-absent",
            )
        ]
    if state == "no-release":
        return [
            _check(
                "desktop-app",
                title,
                "unknown",
                "the launcher pins no release to compare the installed app with",
                fix,
                presentation_code="desktop-app-no-release",
            )
        ]
    if state == "current":
        return [
            _check(
                "desktop-app",
                title,
                "ok",
                f"packs the desktop sources of release {revision}",
                presentation_code="desktop-app-current",
                parameters={"revision": revision},
            )
        ]
    if state == "differs":
        differs = [str(path) for path in reading.get("differs", [])]
        return [
            _check(
                "desktop-app",
                title,
                "warn",
                f"packs other desktop sources than release {revision}: {', '.join(differs)}",
                fix,
                presentation_code="desktop-app-differs",
                parameters={"revision": revision, "count": len(differs)},
            )
        ]
    return [
        _check(
            "desktop-app",
            title,
            "warn",
            f"cannot be compared with release {revision}: {reading.get('detail')}",
            fix,
            presentation_code="desktop-app-unreadable",
            parameters={"revision": revision},
        )
    ]


def _autostart_check() -> list[dict]:
    """One line: whether login starts the listener that keeps work item links working."""

    try:
        reading = launcher.autostart_status()
    except launcher.LauncherError:
        return []
    state, port = reading["state"], reading["port"]
    if state == "unsupported":
        return []
    if state == "disabled":
        return [
            _check(
                "autostart",
                "Listener at login",
                "off",
                "off: a work item link opens only while a server is running",
                presentation_code="autostart-off",
            )
        ]
    if state == "enabled":
        return [
            _check(
                "autostart",
                "Listener at login",
                "ok",
                f"on: login holds port {port} until a link is followed",
                presentation_code="autostart-on",
                parameters={"port": str(port)},
            )
        ]
    return [
        _check(
            "autostart",
            "Listener at login",
            "warn",
            "the autostart value runs another command than this launcher would write",
            "Run `valkama launcher autostart enable` to replace it"
            if state == "stale"
            else "It is not this launcher's: `valkama launcher autostart enable --force` replaces it.",
            # Spelled out rather than built from `state`, so every code this
            # file can emit is a literal its message test can read.
            presentation_code="autostart-stale" if state == "stale" else "autostart-foreign",
        )
    ]


def _watch_runner_check() -> list[dict]:
    """Whether the process that runs the scripts conditions wait on passes, asked only while
    one waits for it and the owner lets scripts run: otherwise a runner that is not there misses
    nothing. Valkama starts it by itself."""

    try:
        with contextlib.closing(store.open_read_only()) as conn:
            found = watch_scripts.runner(conn)
    except sqlite3.Error:
        return []  # the store's own checks say what is wrong with it
    if not found.wanted:
        return []
    parameters = {"scripts": found.scripts, "at": found.passed_at or ""}
    if not found.stopped:
        return [
            _check(
                "watch-runner",
                "Watch runner",
                "ok",
                f"runs scripts for {found.scripts} condition(s), last pass"
                f" {found.passed_at or 'about to come'}",
                presentation_code="watch-runner-on",
                parameters=parameters,
            )
        ]
    return [
        _check(
            "watch-runner",
            "Watch runner",
            "warn",
            f"stopped: {found.scripts} condition(s) wait for a script that does not run, last"
            f" pass {found.passed_at or 'never'}",
            "Valkama starts it by itself while a client or the interface is open. If this stays,"
            " run `valkama watch-runner` to see why it ends",
            presentation_code="watch-runner-stopped",
            parameters=parameters,
        )
    ]


#: What waits on a condition Valkama itself fails to read or to carry out, with the error.
_BROKEN_CONDITIONS = """
SELECT DISTINCT p.key || '-' || i.number AS reference, w.error FROM (
    SELECT work_item_id, json_extract(check_error, '$.text') AS error,
        json_extract(check_error, '$.key') AS key FROM work_item_watches
        WHERE state = 'waiting' AND check_failures > 0
    UNION ALL SELECT work_item_id, json_extract(check_error, '$.text'),
        json_extract(check_error, '$.key') FROM work_item_deferrals WHERE check_failures > 0
) w JOIN work_items i ON i.work_item_id = w.work_item_id
JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id
WHERE w.key = 'broken' ORDER BY p.key, i.number"""
#: The most items the check names; it counts them all.
_MOST_BROKEN = 10


def _conditions_check() -> list[dict]:
    """Whether Valkama fails to read what some work waits for, by a fault of its own."""

    try:
        with contextlib.closing(store.open_read_only()) as conn:
            return conditions_check(conn)
    except sqlite3.Error:
        return []  # the store's own checks say what is wrong with it


def conditions_check(conn: sqlite3.Connection) -> list[dict]:
    found = conn.execute(_BROKEN_CONDITIONS).fetchall()
    if not found:
        return []
    items = list(dict.fromkeys(str(row["reference"]) for row in found))
    named = ", ".join(items[:_MOST_BROKEN])
    return [
        _check(
            "conditions",
            "Conditions work waits for",
            "warn",
            f"Valkama fails on what {len(items)} item(s) wait for: {named}; the first says:"
            f" {found[0]['error']}",
            "It tries again by itself and tells whoever waits after a day. Update Valkama, or"
            " report the error if it stays",
            presentation_code="conditions-broken",
            parameters={"count": len(items), "references": named},
        )
    ]


def _read_listener_identity(port: int, timeout: float) -> dict:
    url = f"http://127.0.0.1:{int(port)}/api/runtime"
    # A loopback URL built from an integer port. No caller supplies a scheme.
    # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
    with http_opener(direct=True).open(url, timeout=timeout) as response:
        return json.loads(response.read(64 * 1024).decode("utf-8"))


def _holds_port_on_demand(port: int) -> bool:
    try:
        reading = launcher.listener_status(port=port)
    except launcher.LauncherError:
        return False
    return reading["state"] == "managed" and bool(reading.get("on_demand"))


def _read_listener_report(port: int, timeout: float) -> object:
    # Connect directly to the listener: a redirect or proxy cannot answer for
    # the process running this store's attempts.
    from http import client as http_client

    conn = http_client.HTTPConnection("127.0.0.1", int(port), timeout=timeout)
    try:
        conn.request("GET", "/api/doctor")
        reply = conn.getresponse()
        if reply.status != 200:
            raise ValueError(f"doctor returned HTTP {reply.status}")
        limit = 1024 * 1024
        data = reply.read(limit + 1)
        if len(data) > limit:
            raise ValueError("doctor report exceeded the read limit")
        return json.loads(data)
    except http_client.HTTPException as failure:
        raise OSError("the listener did not return a complete report") from failure
    finally:
        conn.close()


def _attempts_from_listener(groups: dict[str, list[dict]], port: int) -> None:
    """Take the open-attempts answer from the listener when it is this build.

    The listener is the only process that runs attempts, and only its runner knows
    which of the rows with no end are live. Asked from a terminal, whose runner is
    empty, the same check counted every attempt the listener was running as left
    open, and the terminal disagreed with the page. So when the probe found a
    listener serving this checkout, its own answer replaces this process's.

    A current listener must also report this store's immutable scope. If it cannot
    identify the running attempts, the terminal leaves their state unknown. With no
    current listener it keeps the local reading.
    """

    if not any(check["presentation"]["code"] == "listener-current" for check in groups["runtime"]):
        return
    local = next((row for row in groups["store"] if row["id"] == "executions-open"), None)
    if local is None or local["presentation"]["code"] != "attempts-open":
        return
    offline = (error.URLError, TimeoutError, OSError, ValueError)
    try:
        served = _read_listener_report(port, ON_DEMAND_LOAD_TIMEOUT)
    except offline:
        served = None
    levels = served.get("levels") if isinstance(served, dict) else None
    theirs = [
        check
        for level in (levels if isinstance(levels, list) else [])
        if isinstance(level, dict) and isinstance(level.get("checks"), list)
        for check in level["checks"]
        if isinstance(check, dict) and check.get("id") == "executions-open"
    ]
    # The build identity belongs to the checkout; another profile can serve that
    # same build. Its execution count cannot answer for this store.
    remote = theirs[0].get("presentation") if len(theirs) == 1 else None
    data = remote.get("parameters") if isinstance(remote, dict) else None
    answer = None
    if (
        isinstance(remote, dict)
        and isinstance(data, dict)
        and data.get("scope") == local["presentation"]["parameters"]["scope"]
    ):
        if theirs[0].get("status") == "ok" and remote.get("code") == "attempts-clear":
            answer = _open_attempts(data["scope"], 0)
        elif (
            theirs[0].get("status") == "warn"
            and remote.get("code") == "attempts-open"
            and type(data.get("count")) is int
            and data["count"] > 0
        ):
            answer = _open_attempts(data["scope"], data["count"])
    if answer is None:
        answer = _check(
            "executions-open",
            "Open attempts",
            "unknown",
            "the listener did not confirm which open attempts belong to this store",
            "Read the diagnosis served by the listener for this store.",
            presentation_code="attempts-unreadable",
        )
    groups["store"] = [answer if row is local else row for row in groups["store"]]


def _same_build(served: Mapping[str, object], identity: Mapping[str, object]) -> bool:
    """Whether two runtimes differ only in the directory they run from.

    An installed release is a copy of a commit, so from the checkout it was pinned
    from its identity always differs, while the code and the interface are the same.
    """

    def digests(runtime: Mapping[str, object]) -> list[object]:
        halves = (runtime.get("backend"), runtime.get("static"))
        return [half.get("sha256") if isinstance(half, Mapping) else None for half in halves]

    return None not in digests(identity) and digests(served) == digests(identity)


def _listener_check(port: int, identity: Mapping[str, object]) -> dict:
    """Whether the listener on this port serves the checkout it was started from.

    The failure this exists for: a server serves the `web/dist` snapshot it read
    at startup, so a browser check against a listener that predates the build
    inspects the bundle that build replaced. The tray compares runtime
    identities and refuses every click when they differ, and that refusal used
    to be silent.

    A listener holding the port on demand loads the server when this asks, which
    takes longer than the probe waits, and it is given that time rather than being
    reported as nothing at all.
    """

    offline = (error.URLError, TimeoutError, OSError, ValueError)
    try:
        try:
            served = _read_listener_identity(port, PROBE_TIMEOUT)
        except offline:
            if not _holds_port_on_demand(port):
                raise
            served = _read_listener_identity(port, ON_DEMAND_LOAD_TIMEOUT)
    except offline:
        return _check(
            "listener",
            "Listener identity",
            "warn",
            f"nothing is answering on port {port}",
            f"Start it with `python -B valkama.py serve --port {port}`.",
            presentation_code="listener-offline",
            parameters={"port": port},
        )
    same_directory = served.get("identity") == identity.get("identity")
    if same_directory or _same_build(served, identity):
        return _check(
            "listener",
            "Listener identity",
            "ok",
            f"the listener on {port} serves this checkout"
            if same_directory
            else f"the listener on {port} serves this same build from another directory",
            presentation_code="listener-current",
            parameters={"port": port},
        )
    return _check(
        "listener",
        "Listener identity",
        "fail",
        f"the listener on {port} serves a different build than this checkout",
        "Publish this checkout with `launcher install`, which restarts a listener held on"
        " demand; until then a browser check inspects the bundle the last build replaced.",
        presentation_code="listener-stale",
        parameters={"port": port},
    )


#: What `valkama doctor` says for each state the quota poll writes: the presentation code,
#: the level, the finding and what to do about it. Each code is written out whole, because
#: the web's texts are held to the codes this file's source names.
_QUOTA_POLL_STATES: dict[str, tuple[str, str, str, str]] = {
    quota_poll.WAITING: (
        "quota-poll-waiting",
        "ok",
        "switched on, waiting for its first request",
        "",
    ),
    quota_poll.OK: ("quota-poll-ok", "ok", "working", ""),
    quota_poll.RATE_LIMITED: (
        "quota-poll-rate-limited",
        "ok",
        "paused after HTTP 429 from the usage endpoint; it asks again by itself, waiting"
        " longer after each refusal",
        "",
    ),
    quota_poll.REFUSED: (
        "quota-poll-refused",
        "warn",
        "sign-in refused: the usage endpoint turned the Claude Code sign-in away",
        "Sign in to Claude Code again (/login); the poll tries a new sign-in within a minute.",
    ),
    quota_poll.EXPIRED: (
        "quota-poll-expired",
        "warn",
        "sign-in refused: the Claude Code sign-in has expired",
        "Use Claude Code once so it renews its sign-in; the poll picks it up within a minute.",
    ),
    quota_poll.NO_LOGIN: (
        "quota-poll-no-login",
        "warn",
        "no Claude Code sign-in on this machine",
        "Sign in to Claude Code (/login), or switch the poll off in Settings.",
    ),
    quota_poll.FAILING: (
        "quota-poll-failing",
        "warn",
        "the usage endpoint did not answer with a reading",
        "It retries by itself. If this lasts, the undocumented endpoint may have changed:"
        " switch the poll off in Settings.",
    ),
}


def _quota_poll_checks() -> list[dict]:
    """Whether the quota poll is off, working, paused or refused, from its setting and status.

    The setting is read from the store and the state from the file the listener's poll
    writes beside it; neither holds a token or names the account.
    """

    path = store.db_path()
    title = "Quota poll"
    try:
        with store.read_only(path) as conn:
            on = quota_settings.read(conn)["poll"]
    except sqlite3.Error as failure:
        return [
            _check(
                "quota-poll",
                title,
                "unknown",
                f"its setting could not be read: {failure}",
                "Open the store once with the current build; it adds the settings table.",
                presentation_code="quota-poll-unreadable",
            )
        ]
    if not on:
        return [
            _check(
                "quota-poll",
                title,
                "off",
                "off: the usage endpoint is not asked",
                "To read the quota from the usage endpoint, switch the poll on in Settings."
                " The endpoint is undocumented, and Anthropic's terms do not explicitly"
                " permit this use.",
                presentation_code="quota-poll-off",
            )
        ]
    status = quota_poll.read_status(path)
    if status is None or status.state == quota_poll.STOPPED:
        return [
            _check(
                "quota-poll",
                title,
                "unknown",
                "switched on, but no listener is polling",
                "Start the listener (valkama serve); it starts the poll when it starts.",
                presentation_code="quota-poll-not-running",
            )
        ]
    code, level, said, fix = _QUOTA_POLL_STATES[status.state]
    facts = [said, f"since {status.at}"]
    if status.last_reading_at is not None:
        facts.append(f"last reading {status.last_reading_at}")
    if status.next_at is not None:
        facts.append(f"next request {status.next_at}")
    if status.http_status is not None and status.state != quota_poll.OK:
        facts.append(f"HTTP {status.http_status}")
    return [
        _check(
            "quota-poll",
            title,
            level,
            "; ".join(facts),
            fix,
            presentation_code=code,
            parameters={
                "state": status.state,
                "since": status.at,
                "next": status.next_at or "",
                "last": status.last_reading_at or "",
            },
        )
    ]


def _driver_checks() -> list[dict]:
    checks = []
    for capability in execution_drivers.all_capabilities():
        title = skills.CLIENT_TITLES.get(capability.client, capability.client)
        try:
            binary = runner.client_binary(capability.client)
            checks.append(
                _check(
                    f"driver-{capability.client}",
                    f"{capability.client} driver",
                    "ok",
                    f"found at {binary}",
                    presentation_code="driver-available",
                    parameters={"client": capability.client, "title": title, "path": binary},
                )
            )
        except Exception as failure:  # noqa: BLE001 -- the runner names its own refusal
            checks.append(
                _check(
                    f"driver-{capability.client}",
                    f"{capability.client} driver",
                    # Launching from a card is optional and off by default, so a
                    # client this machine does not have is not set up, not broken.
                    "off",
                    str(failure),
                    f"Install {capability.client}, or set"
                    f" VALKAMA_{capability.client.upper()}_BIN to its absolute path."
                    " Launching without it is simply unavailable.",
                    presentation_code="driver-missing",
                    parameters={
                        "client": capability.client,
                        "title": title,
                        "variable": f"VALKAMA_{capability.client.upper()}_BIN",
                    },
                )
            )
    return checks


#: What to do about a diagnostic an adapter reports, where the answer is
#: specific. A generic "this capability is unavailable" is true and useless for
#: the case an operator can actually fix in one line.
_ADAPTER_FIXES = {
    "source_not_configured": (
        "Valkama can read transcripts at paths reported by sessions without a configured folder."
        " To check the clients' folders, set these keys in"
        " ~/.valkama/config.json:"
        # A tilde rather than `${USERPROFILE}`, which exists only on Windows:
        # a clean Linux run printed this advice verbatim and following it would
        # have written a reference nothing could resolve. The tilde is expanded
        # for these settings on every platform, so the one form is correct
        # everywhere and needs no variable at all.
        ' {"claude_session_root": "~/.claude/projects",'
        ' "codex_rollout_root": "~/.codex/sessions"}.'
        " For one run, VALKAMA_CLAUDE_SESSION_ROOT and VALKAMA_CODEX_ROLLOUT_ROOT."
    ),
    "provider_unavailable": (
        "The capability this adapter provides is unavailable until it answers;"
        " nothing else is affected."
    ),
}


def _adapter_check(adapter_id: str, state: str, diagnostics: dict | None) -> dict:
    """One source's health as a check, in the shape the Diagnostics view reads.

    A built-in source is named by its lineage, which outlives a renamed adapter
    id; an installed adapter by the id its manifest declares.
    """

    code = str((diagnostics or {}).get("code", ""))
    # A reader nobody pointed anywhere is opt-in by design, not a broken source.
    status = (
        "off"
        if state == "unavailable" and code == "source_not_configured"
        else {"ready": "ok", "degraded": "warn", "unavailable": "warn"}.get(state, "unknown")
    )
    presentation_code = (
        "adapter-ready"
        if status == "ok"
        else "adapter-unconfigured"
        if code == "source_not_configured"
        else "adapter-unavailable"
    )
    return _check(
        f"adapter-{adapter_id}",
        f"Adapter {adapter_id}",
        status,
        (diagnostics or {}).get("message", state),
        "" if status == "ok" else _ADAPTER_FIXES.get(code, _ADAPTER_FIXES["provider_unavailable"]),
        presentation_code=presentation_code,
        parameters={"adapter": adapter_id},
    )


def _unavailable(code: str, message: str) -> tuple[str, dict]:
    return "unavailable", {"code": code, "message": message}


def _journal_health(roots: list[str]) -> tuple[str, dict | None]:
    if not roots:
        return _unavailable("source_not_configured", "No journal directory is configured")
    try:
        if not any(Path(root).exists() for root in roots[:32]):
            return _unavailable("provider_unavailable", "The configured journal is unavailable")
    except OSError:
        return _unavailable("provider_unavailable", "The configured local provider is unavailable")
    return "ready", None


def _adapter_checks() -> list[dict]:
    """Each local source Valkama reads, then each adapter an owner installed.

    Built from the sources themselves rather than from a registry of them: the
    configured journal directories, Git, and the declarations under the installed-adapters
    directory. A declaration whose destination the policy refuses builds no
    provider and is not listed, as before; a record the contract refuses is
    listed as a warning of its own.

    The execution clients are not here. Whether one can be launched is a question
    about its binary, which the drivers' level already asks, and asking it twice
    made one missing client two findings in two levels.
    """

    checks = [
        _adapter_check(adapter_id, *_journal_health(usage_targets.configured_roots(key)))
        for key, adapter_id in (
            (usage_targets.CLAUDE_ROOT, "claude-journal-telemetry"),
            (usage_targets.CODEX_ROOT, "codex-rollout-telemetry"),
        )
    ]
    checks.append(
        _adapter_check(
            "git-artifacts",
            *(
                ("ready", None)
                if shutil.which("git")
                else _unavailable("provider_unavailable", "Git is not available on PATH")
            ),
        )
    )
    checks.extend(
        _adapter_check(provider.adapter_id, *provider.health())
        for provider in installed.installed_providers()
    )
    _, refused = installed.read_records()
    checks.extend(_refused_record_check(refusal) for refusal in refused)
    return checks


def _refused_record_check(refusal: dict) -> dict:
    """A declaration the installed-adapters directory holds but cannot use.

    Without this the adapter simply vanished from Diagnostics: a record written
    in the manifest's earlier, longer form is refused by name of its extra
    fields, builds no provider, and only `adapter list` said why.
    """

    name = Path(str(refusal["path"])).stem
    return _check(
        f"adapter-record-{name}",
        f"Adapter record {name}",
        "warn",
        f"{refusal['path']}: {refusal['reason']}",
        "Check the adapter again and reinstall it with `valkama adapter install`,"
        " or delete the file if it is no longer used. Nothing else is affected.",
        presentation_code="adapter-record-refused",
        parameters={"adapter": name},
    )


def _planning_store_check(projects: list[dict]) -> dict:
    """Whether every project's planning binding names the main store or an attached one."""

    known, unreadable = scopes.data_scope_ids(store.db_path())
    foreign = project_registry.foreign_bindings(projects, known)
    bindings = ", ".join(
        f"{item['project_id']} ({item['space_key'] or 'no space'} in"
        f" {item['data_scope_id'] or 'no store'})"
        for item in foreign
    )
    if not foreign:
        return _check(
            "planning-stores",
            "Planning store bindings",
            "ok",
            "every planning binding names the main store or an attached store",
            presentation_code="planning-stores-available",
        )
    parameters = {"count": len(foreign), "bindings": bindings, "unreadable": unreadable}
    title = "Planning store bindings"
    if unreadable:
        return _check(
            "planning-stores",
            title,
            "warn",
            f"{unreadable} store(s) cannot be read, so {len(foreign)} binding(s) may name one of"
            f" them: {bindings}",
            "Restore the attached store that cannot be read (valkama scopes lists them), or bind"
            " the project to a space in an attached store with valkama projects bind.",
            presentation_code="planning-stores-unreadable",
            parameters=parameters,
        )
    return _check(
        "planning-stores",
        title,
        "warn",
        f"{len(foreign)} binding(s) name a store that is neither the main nor an attached store:"
        f" {bindings}",
        "Attach the database that holds the space (valkama attach), or bind the project to a"
        " space it holds with valkama projects bind.",
        presentation_code="planning-stores-foreign",
        parameters=parameters,
    )


def _registry_check(listing: project_registry.RegistryResult) -> dict:
    """The project registry: read, not started yet, or lost and what restores it."""

    path = project_registry.registry_path()
    count = len(listing["projects"])
    if listing["status"] == "absent":
        status = "off"
        code = "registry-absent"
        detail = f"no project is registered yet; the first one creates {path}"
        fix = "Create a space on the board and add a project folder to it."
    elif listing["status"] == "available":
        status = "ok"
        code = "registry-available"
        detail = f"{count} project(s) from {path}"
        fix = ""
    else:
        status = "warn"
        code = "registry-unavailable"
        detail = listing["reason"]
        fix = f"Run valkama projects check. It reads {path} and the inventory beside it."
    return _check(
        "registry",
        "Project registry",
        status,
        detail,
        fix,
        presentation_code=code,
        parameters={"count": count, "path": path},
    )


def _project_checks() -> list[dict]:
    listing = project_registry.read_registry()
    projects = listing["projects"]
    checks = [_registry_check(listing)]
    # With no project to look at, "every root exists" would be a pass for a
    # question nobody could ask. The registry line above says why there is none.
    if not projects:
        return checks

    missing = [
        str(project["project_id"])
        for project in projects
        if not os.path.isdir(str(project.get("canonical_root") or ""))
    ]
    checks.append(
        _check(
            "project-roots",
            "Project roots",
            "ok",
            "every mapped root exists",
            presentation_code="project-roots-available",
        )
        if not missing
        else _check(
            "project-roots",
            "Project roots",
            "warn",
            f"missing root for {', '.join(missing)}",
            "The project was moved or removed; update its canonical_root in the registry.",
            presentation_code="project-roots-missing",
            parameters={"projects": ", ".join(missing)},
        )
    )
    if any(project.get("planning_binding") for project in projects):
        checks.append(_planning_store_check(projects))

    without_knowledge = [
        str(project["project_id"])
        for project in projects
        if memory_service.knowledge_root(str(project["project_id"]))["status"] != "mapped"
    ]
    checks.append(
        _check(
            "knowledge-roots",
            "Knowledge roots",
            "ok",
            "every project has a docs/ folder",
            presentation_code="knowledge-roots-available",
            parameters={"directory": memory_service.DEFAULT_KNOWLEDGE_DIRECTORY},
        )
        if not without_knowledge
        else _check(
            "knowledge-roots",
            "Knowledge roots",
            # A project may keep its knowledge elsewhere; Memory search just has
            # nothing to read for it.
            "off",
            f"no {memory_service.DEFAULT_KNOWLEDGE_DIRECTORY}/ in {', '.join(without_knowledge)}",
            "Memory search answers nothing for these projects. Create the folder, or accept"
            " that this project keeps its knowledge elsewhere.",
            presentation_code="knowledge-roots-missing",
            parameters={
                "directory": memory_service.DEFAULT_KNOWLEDGE_DIRECTORY,
                "projects": ", ".join(without_knowledge),
            },
        )
    )
    return checks


def render(report: dict) -> str:
    """The report as a person reads it: by level, worst first inside each.

    What is not set up is one line at the end of its level, with no fix: it asks
    nothing of the reader, and `--json` keeps each one whole. The facts follow
    the levels, since they answer no question a level asks.
    """

    lines = [f"valkama doctor: {report['status']}"]
    for level in report.get("levels", []):
        lines.append(f"  {level['title']} [{level['status']}]")
        asked = [check for check in level["checks"] if check["status"] != "off"]
        for check in sorted(asked, key=lambda item: _SEVERITY.index(item["status"])):
            lines.append(f"    [{check['status']:<7}] {check['title']}: {check['detail']}")
            if check["fix"] and check["status"] != "ok":
                lines.append(f"              fix: {check['fix']}")
        off = [check["title"] for check in level["checks"] if check["status"] == "off"]
        if off:
            lines.append(f"    not set up: {'; '.join(off)}")
    facts = report.get("facts", [])
    if facts:
        lines.append("  Facts")
        lines.extend(f"    {fact['title']}: {fact['detail']}" for fact in facts)
    return "\n".join(lines)


__all__ = ["LEVELS", "PROBE_TIMEOUT", "STATUSES", "diagnose", "render", "worst_of"]
