"""The command-line surface: every subcommand the entry point dispatches to.

  mcp                      MCP stdio server (what the stable launcher runs)
  serve [--port 8642]      JSON API plus the built web UI and session ingest
                           (--on-demand holds the port and loads all that on the
                           first connection)
  capabilities             machine-readable public interfaces and protocol versions
  status                   read-only source, data and launcher status
  launcher ...             install, inspect and supervise the stable service command
  skill ...                install, inspect or remove the Valkama skill for each client
  git-hook ...             install, inspect and remove the Git commit hook
  runtime                  canonical backend/static identity for this checkout
  summary [--space KEY]    short planning-space report for session hooks
  triage export --space KEY
                           print every unseen triage item as JSON Lines
  triage check --space KEY FILE
                           hold a review's proposals against the cards and print
                           what is left to write; exits 1 while anything is
  signal ITEM NAME [--note TEXT]
                           fire the watches on ITEM that wait for the signal NAME;
                           exits 1 when none waits for it
  released --space --repo --range
                           open work items whose commits a release range took in
  released --before-prepare --repo --product --version
                           refuses while an open bug is bound to that version
  scopes | attach | detach attachable database files, federated at read time
  migrate work-model       carry a store Valkama 2.9 left to the work model, once
                           (--item-projects names the file `projects map-items`
                           wrote; --dry-run migrates a copy, --into keeps it)
  migrate 3.1              carry a store Valkama 3.0 left to this build, once
                           (--dry-run and --into as for work-model)
  migrate 3.2              carry a store Valkama 3.1 left to this build, once
                           (--dry-run and --into as for work-model)
                           --stop-servers (Windows) stops the Valkama servers holding
                           the store first and leaves every agent client open

This is the one module allowed to import more than one surface: choosing
between them is exactly what it is for.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import json
import os
import sqlite3
import sys
import tempfile
import time
from collections import Counter
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from . import (
    daily_backups,
    documents,
    launcher,
    launcher_queries,
    listener_ensure,
    on_demand,
    released,
    static_assets,
    store,
    store_servers,
    store_steps,
    transcripts,
    utc,
)
from .analytics import context as usage_context
from .analytics import pauses as usage_pauses
from .analytics import timeline as usage_timeline
from .analytics import usage as usage_summary
from .analytics import uses as analytics_uses
from .analytics import waits as usage_waits
from .federation import federated_spaces
from .hooks import ingest
from .hooks.statusline import INTERFACE as STATUSLINE_INTERFACE
from .http_surface import serve_main
from .mcp_surface import LEGACY_PROTOCOLS, MODERN_PROTOCOL, catalogue, mcp_main
from .ops import adapter_check, configuration, doctor, export, git_hook, setup, skills
from .planning import api as planning_api
from .planning import calls as planning_calls
from .planning import item_projects_map, triage_check, triage_export, watch_scripts
from .planning import model as planning_model
from .planning import read_model as planning_read_model
from .planning import service as planning_service
from .planning import views as planning_views
from .planning.display_links import HOOK_PATH
from .platform import installed
from .projects import project_registry, registry_owner, scopes, space_binding
from .quota import history as quota_history
from .quota import rollout as quota_rollout
from .static_assets import DIST_DIR, SOURCE_ROOT
from .store import connect, data_root, db_path, open_read_only
from .telemetry import usage_rebuild, usage_reread, usage_targets

# --- session-probe summary and routa import ---------------------------------


#: Who a signal sent from the command line is: unproven, as any command is.
SIGNAL_IDENTITY = planning_calls.Identity(
    state=planning_calls.UNCONFIRMED, source=planning_calls.CLI, client=planning_calls.CLI
)


def signal_main(reference: str, name: str, note: str | None) -> None:
    """Send the signal `name` to the item: every watch on it waiting for that name fires.

    A process outside Valkama says this way that what a watch waits for has happened.
    One write, committed whole; a signal no waiting watch expects, or any other refusal,
    writes nothing and exits 1 with the reason on stderr. The note reaches the session
    that set the watch as untrusted text.
    """

    with contextlib.closing(connect()) as conn:
        try:
            with planning_calls.bind(SIGNAL_IDENTITY, "signal"):
                answer = planning_service.send_signal(conn, reference, name, note)
        except planning_model.PlanningError as error:
            conn.rollback()
            print(f"valkama signal: {error}", file=sys.stderr)
            raise SystemExit(1) from error
        conn.commit()
    fired = answer["fired"]
    print(f"signal {name}: {len(fired)} watch{'' if len(fired) == 1 else 'es'} fired")


def _watch_runner_main(options: argparse.Namespace) -> None:
    """Run the scripts of watches, list those the owner approved, or take an approval back."""

    if options.runner_action is None:
        # Loaded by this command alone: nothing that serves an agent holds a way to run one.
        from . import watch_runner

        sys.exit(watch_runner.serve(at_login=options.at_login))
    if options.runner_action == "scripts":
        with contextlib.closing(connect()) as conn:
            print(json.dumps(watch_scripts.listed(conn), ensure_ascii=False, indent=1))
        return
    with contextlib.closing(connect()) as conn:
        try:
            with planning_calls.bind(SIGNAL_IDENTITY, "revoke-script"):
                ended = planning_service.revoke_script(conn, options.hash)
        except planning_model.PlanningError as error:
            conn.rollback()
            print(f"valkama watch-runner revoke: {error}", file=sys.stderr)
            raise SystemExit(1) from error
        conn.commit()
    print(f"the approval is taken back; {len(ended)} watch{'' if len(ended) == 1 else 'es'} ended")


def summary_main(space: str | None) -> None:
    """One planning space in a few lines, for a terminal or a hook."""

    with contextlib.closing(connect()) as conn:
        payload = planning_views.planning_payload(conn, space=space)
    identity = payload["planning_space"]
    if identity is None:
        print("- no planning space exists yet")
        return
    items = payload["work_items"]
    by_state: dict[str, int] = {}
    for item in items:
        # An accepted open goal or stage is counted by what it derives.
        shown = _shown_state(item)
        by_state[shown] = by_state.get(shown, 0) + 1
    counts = ", ".join(f"{name} {count}" for name, count in by_state.items())
    print(f"- space '{identity['name']}' ({identity['key']}): {counts or 'no work items'}.")
    for kind, heading in (("goal", "goals"), ("stage", "stages")):
        containers = [item for item in items if item["kind"] == kind]
        if containers:
            listed = "; ".join(
                f"'{item['title']}' [{_shown_state(item)}] {item['reference']}"
                for item in containers
            )
            print(f"- {heading}: {listed}")
    ready = [item for item in items if item["workable"]]
    if ready:
        listed = "; ".join(f"'{item['title']}' {item['reference']}" for item in ready[:5])
        print(f"- ready to take (unclaimed, startable, waiting for nothing): {listed}")
    held = [item for item in items if item["claim_ref"]]
    if held:
        listed = "; ".join(f"{item['reference']} {item['claim_ref']}" for item in held[:5])
        print(f"- held: {listed}")


def _shown_state(item: dict) -> str:
    """The state a summary line names: its state's name, or what a container derives."""

    state = item["state"]
    return str(state["name"]) if state is not None else str(item["container_state"])


#: The migrations `migrate` names: of a store Valkama 2.9 left, of one Valkama 3.0 left,
#: and of a store at schema 30, 33, 34 or 35.
MIGRATIONS = ("work-model", "3.1", "3.2")


_AFTER_THE_MIGRATION = (
    "the store is migrated. Now run `launcher install` for this release: the sessions left"
    " open switch to it by themselves. Then check HTTP with `valkama launcher ensure-listener` and"
    " MCP with a call from a session. A failure of either says nothing about the store"
)
_AFTER_A_FAILURE = (
    "the store was not changed, and the release that opened it still can. Start its listener"
    " with `valkama launcher ensure-listener`, and reconnect Valkama in a session that says"
    " its server stopped"
)


def _progress(line: str) -> None:
    """A line for the person at the terminal; stdout carries the report."""

    print(line, file=sys.stderr, flush=True)


def migrate_main(
    target: str,
    *,
    dry_run: bool = False,
    into: str | None = None,
    item_projects: str | None = None,
    stop_servers: bool = False,
) -> None:
    """Run the one named migration and print its report as JSON.

    `work-model` carries a store Valkama 2.9 left, `3.1` one Valkama 3.0 left and `3.2`
    one at schema 30, 33, 34 or 35. The
    permission is this command and nothing else: `connect()` refuses either store, and
    no environment value or setting a spawned session could inherit lets it through. A dry run copies the store with `VACUUM INTO` and
    migrates the copy, in `into` when it is named and kept there, or in a directory
    that goes when the run ends; the store itself is only read. A SQLite the
    migration refuses is refused before the copy too. A run that fails
    prints its report too, naming the step or the postconditions, and exits 1; one
    refused before it starts prints its report and exits with the refusal.

    `stop_servers` stops the Valkama servers holding the store first (`store_servers`),
    and what is left to do comes on stderr after the report: the migration's outcome is
    the exit status, and neither the install nor a server that starts later changes it.

    `3.1` then reads every run again to the end before it lets the store go
    (`usage_reread.read_all`), a line of progress on stderr after each pass; a dry run
    does not, since its copy has no liveness file to read them with.
    """

    if target not in MIGRATIONS:
        raise SystemExit(f"unknown migration target {target!r}")
    work_model = target == "work-model"
    if item_projects is not None:
        if not work_model:
            raise SystemExit("--item-projects is the work-model migration's alone")
        item_projects = os.path.abspath(os.path.expanduser(item_projects))

    said: list[str] = []

    def clear(path: str) -> Mapping[str, object]:
        def say(line: str) -> None:
            said.append(line)
            _progress(line)

        return store_servers.clear(path, say)

    def migrate(path: str, *, read_again: bool = False) -> dict[str, Any]:
        clearing = clear if stop_servers else None
        if work_model:
            return store.migrate_work_model(path, item_projects=item_projects, clear=clearing)
        if target == "3.2":
            return store.migrate_release_3_2(path, clear=clearing)
        reading = _read_all_saying if read_again else None
        return store.migrate_release_3_1(path, read_again=reading, clear=clearing)

    source = db_path()
    try:
        if not dry_run or store.store_generation(source) == "current":
            _print_report(migrate(source, read_again=True))
            if said:
                _progress(_AFTER_THE_MIGRATION)
            return
        refused = store_steps.new_report(target)
        refused.update(dry_run=True, source=os.path.abspath(source))
        if work_model:
            store.refuse_an_old_sqlite(refused)
        with contextlib.ExitStack() as stack:
            directory = into or stack.enter_context(
                tempfile.TemporaryDirectory(prefix="valkama-trial-", ignore_cleanup_errors=True)
            )
            started = time.perf_counter()
            copy = store.copy_store(source, directory)
            copied = round(time.perf_counter() - started, 6)
            report = migrate(copy)
            report["phases"].insert(0, {"name": "copy", "seconds": copied})
            report.update(dry_run=True, source=os.path.abspath(source), kept=into is not None)
            _print_report(report)
    except store_steps.RunFailedError as failed:
        _print_report(failed.report)
        if said:
            _progress(_AFTER_A_FAILURE)
        raise SystemExit(1) from failed
    except store.WorkModelPreconditionError as refused:
        _print_report(refused.report)
        if said:
            _progress(_AFTER_A_FAILURE)
        raise SystemExit(str(refused)) from refused
    except (OSError, RuntimeError, sqlite3.Error) as error:
        raise SystemExit(str(error)) from error


def _read_all_saying(path: str) -> dict[str, Any]:
    """`migrate 3.1`'s reading again, its progress on stderr: stdout carries the report."""

    return usage_reread.read_all(path, _progress, keep=quota_rollout.keep)


def _print_report(report: dict[str, Any]) -> None:
    print(json.dumps(report, ensure_ascii=False, indent=1))


def runtime_main() -> None:
    """Print the canonical identity a new server process would expose."""

    launcher_queries.print_runtime()


def capabilities_main() -> None:
    """Publish stable component identity without reading or creating user data."""

    payload = {
        "schema_version": 1,
        "component": "valkama",
        "interfaces": {
            "mcp": {
                "modern_protocol": MODERN_PROTOCOL,
                "legacy_protocols": list(LEGACY_PROTOCOLS),
                "tools": len(catalogue()),
            },
            "http": {
                "bind": "127.0.0.1",
                "default_port": 8642,
                "port": configuration.listener_port(),
                "hooks": {
                    "claude": {
                        "MessageDisplay": f"http://127.0.0.1:{configuration.listener_port()}"
                        f"{HOOK_PATH}",
                    },
                },
            },
            "desktop": {"platform": "windows"},
            # `valkama statusline`, dispatched before the parser like `hook`. What registers
            # it as Claude Code's status line checks this first: a release without the
            # receiver would take the user's status line and show nothing in its place.
            "statusline": {"command": "statusline", "version": STATUSLINE_INTERFACE},
        },
        "commands": [
            "capabilities",
            "status",
            "launcher",
            "skill",
            "mcp",
            "serve",
            "runtime",
            "summary",
            "triage",
            "config",
            "setup",
            "doctor",
            "adapter",
            "backup",
            "export",
            "migrate",
            "scopes",
            "attach",
            "detach",
        ],
    }
    print(static_assets.canonical_json(payload))


def status_main(launcher_directory: str | None) -> None:
    """Report service-owned paths without opening or migrating the database."""

    database = db_path()
    try:
        launcher_status = launcher.status(launcher_directory)
    except launcher.LauncherError as error:
        launcher_status = {"state": "unavailable", "detail": str(error)}
    payload = {
        "schema_version": 1,
        "component": "valkama",
        "source": {
            "root": SOURCE_ROOT,
            "entry_point": os.path.join(SOURCE_ROOT, "valkama.py"),
        },
        "database": {
            "root": data_root(),
            "path": database,
            "exists": os.path.isfile(database),
        },
        "runtime": static_assets.runtime_identity(SOURCE_ROOT, DIST_DIR),
        "launcher": launcher_status,
    }
    print(static_assets.canonical_json(payload))


def _adapter_command(options) -> None:
    """The four things an owner does with an adapter, and the rule between them."""

    if options.adapter_command == "list":
        records, refusals = installed.read_records()
        for record in records:
            manifest, transport = record["manifest"], record["transport"]
            where = transport.get("base_url") or " ".join(transport.get("command", []))
            print(f"{manifest['adapter_id']}  {manifest['version']}  {where}")
        for refusal in refusals:
            print(f"refused {refusal['path']}: {refusal['reason']}")
        if not records and not refusals:
            print("no external adapters are declared")
        return
    if options.adapter_command == "remove":
        # The declaration is all there is: no table holds an installed adapter.
        declared = installed.remove(options.adapter_id)
        print(
            f"removed the declaration of {options.adapter_id}"
            if declared
            else f"{options.adapter_id} was not declared here"
        )
        return
    if options.adapter_command not in ("check", "install"):
        raise SystemExit("valkama adapter check|install|remove|list")

    # A different name from the `record` the listing loop binds: mypy infers
    # that one as a plain dict, and reusing it here hid the optional.
    report, installation = _adapter_report(options)
    print(
        json.dumps(report, ensure_ascii=False, indent=1)
        if options.json
        else adapter_check.render(report)
    )
    if options.adapter_command == "check":
        # Same rule as the doctor: a warning is a normal adapter, a failure is
        # one that answered something it should have declined.
        if report["status"] == "fail":
            raise SystemExit(1)
        return
    if report["status"] == "fail" and not options.force:
        raise SystemExit("refusing to install an adapter that failed its check; --force overrides")
    if installation is None:
        raise SystemExit("nothing to install: the adapter served no usable manifest")
    try:
        path = installed.install(installation["manifest"], installation["transport"])
    except ValueError as failure:
        raise SystemExit(f"nothing to install: {failure}") from failure
    print(f"declared at {path}")


def _adapter_report(options) -> tuple[dict, dict | None]:
    """One report, and the record it was made from when there is one."""

    if options.record:
        return adapter_check.inspect_file(options.record)
    if options.at:
        transport = {"kind": "http", "base_url": options.at}
        where = options.at
    elif options.mcp_argv:
        transport = {"kind": "mcp", "command": list(options.mcp_argv)}
        where = " ".join(options.mcp_argv)
    else:
        transport = {"kind": "cli", "command": list(options.adapter_argv)}
        where = " ".join(options.adapter_argv)
    return adapter_check.inspect_source(transport, where)


def _expected_owner(raw: str) -> dict[str, object]:
    try:
        return launcher_queries.expected_owner(raw)
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from error


def _launcher_parser(commands: argparse._SubParsersAction) -> None:
    launcher_command = commands.add_parser(
        "launcher",
        help="install, inspect or supervise the stable service command",
    )
    actions = launcher_command.add_subparsers(dest="launcher_action", required=True)
    for name in ("install", "status", "uninstall"):
        action = actions.add_parser(name)
        action.add_argument("--directory", default=None)
        if name in {"install", "uninstall"}:
            action.add_argument("--force", action="store_true")
        if name == "install":
            action.add_argument("--revision", default="HEAD")
            action.add_argument("--checkout", default=None)
            action.add_argument("--releases", default=None)
    listener = actions.add_parser(
        "listener",
        help="inspect or stop the HTTP listener owned by the managed launcher",
    )
    listener_actions = listener.add_subparsers(dest="listener_action", required=True)
    for name in ("status", "stop"):
        action = listener_actions.add_parser(name)
        action.add_argument("--directory", default=None)
        action.add_argument("--port", type=int, default=8642)
        if name == "stop":
            action.add_argument(
                "--expected-owner",
                type=_expected_owner,
                metavar="JSON",
                help="refuse if the managed process in this earlier listener status has changed",
            )
    ensure = actions.add_parser(
        "ensure-listener",
        help="reuse, start or restart the managed HTTP listener; prints one JSON outcome",
    )
    ensure.add_argument("--directory", default=None)
    ensure.add_argument("--port", type=int, default=None)
    ensure.add_argument(
        "--restart",
        choices=listener_ensure.RESTART_POLICIES,
        default=None,
        help="stale: restart a listener of another runtime; always: restart it whatever it serves",
    )
    ensure.add_argument(
        "--expected-owner",
        type=_expected_owner,
        metavar="JSON",
        help="refuse the restart if the managed process in this earlier listener status has changed",
    )
    ensure.add_argument(
        "--serve",
        action="store_true",
        help="when the port is free, hold it and serve in this process instead of starting another",
    )
    runner = actions.add_parser(
        "watch-runner",
        help="start the runner of the scripts watches wait on at Windows login; off unless"
        " you turn it on",
    )
    runner_actions = runner.add_subparsers(dest="runner_action", required=True)
    for name in ("enable", "disable", "status"):
        action = runner_actions.add_parser(name)
        action.add_argument("--directory", default=None)
        if name != "status":
            action.add_argument("--force", action="store_true")
    autostart = actions.add_parser(
        "autostart",
        help="start the on-demand listener at Windows login; off unless you turn it on",
    )
    autostart_actions = autostart.add_subparsers(dest="autostart_action", required=True)
    for name in ("enable", "disable", "status"):
        action = autostart_actions.add_parser(name)
        action.add_argument("--directory", default=None)
        if name == "enable":
            action.add_argument("--port", type=int, default=None)
            action.add_argument(
                "--collect",
                action=argparse.BooleanOptionalAction,
                default=None,
                help="load the server at login, so usage and quota are collected with nothing"
                " open; without either word the entry keeps its mode",
            )
        if name != "status":
            action.add_argument("--force", action="store_true")


def _watch_runner_autostart(options: argparse.Namespace) -> dict[str, object]:
    if options.runner_action == "status":
        return launcher.watch_runner_status(options.directory)
    return launcher.set_watch_runner(
        options.runner_action == "enable", options.directory, force=options.force
    )


def _autostart_main(options: argparse.Namespace) -> dict[str, object]:
    if options.autostart_action == "enable":
        return launcher.enable_autostart(
            options.directory, port=options.port, force=options.force, collect=options.collect
        )
    if options.autostart_action == "disable":
        return launcher.disable_autostart(options.directory, force=options.force)
    return launcher.autostart_status(options.directory)


def _ensure_listener_main(parser: argparse.ArgumentParser, options: argparse.Namespace) -> None:
    port = configuration.listener_port() if options.port is None else options.port
    if not 1 <= port <= 65535:
        parser.error(f"invalid listener port {port}")
    owner = options.expected_owner
    if owner is not None and owner["port"] != port:
        parser.error("the expected owner belongs to another port")
    launcher_queries.ensure_listener(
        options.directory, port, restart=options.restart, expected_owner=owner, serve=options.serve
    )


def _uninstalled_git_hook() -> dict[str, object]:
    """`git-hook uninstall`'s answer for `launcher uninstall`, or the failure named in it."""
    try:
        return {"git_hook": git_hook.uninstall()}
    except git_hook.GitHookError as error:
        return {"git_hook_error": str(error)}


def _launcher_main(parser: argparse.ArgumentParser, options: argparse.Namespace) -> None:
    # Initial ownership and listener checks precede hook removal. If the shim changes
    # during removal, preserve the edit and report what happened to the hooks too.
    # Never point Git back at a file whose contents are no longer ours.
    uninstalled_hook: dict[str, object] = {}

    def take_out_the_hook() -> None:
        uninstalled_hook.update(_uninstalled_git_hook())

    if options.launcher_action == "ensure-listener":
        _ensure_listener_main(parser, options)
        return
    try:
        if options.launcher_action == "autostart":
            result = _autostart_main(options)
        elif options.launcher_action == "watch-runner":
            result = _watch_runner_autostart(options)
        elif options.launcher_action == "install":
            result = launcher.install(
                options.directory,
                force=options.force,
                checkout=options.checkout,
                revision=options.revision,
                releases=options.releases,
            )
        elif options.launcher_action == "uninstall":
            result = launcher.uninstall(
                options.directory, force=options.force, before_removal=take_out_the_hook
            )
        elif options.launcher_action == "listener" and options.listener_action == "stop":
            owner = options.expected_owner
            if owner is None:
                result = launcher.stop_listener(options.directory, port=options.port)
            elif owner["port"] != options.port:
                parser.error("the expected owner belongs to another port")
            else:
                result = launcher.stop_listener(
                    options.directory, port=options.port, expected=owner
                )
        elif options.launcher_action == "listener":
            result = launcher.listener_status(options.directory, port=options.port)
        else:
            result = launcher.report(options.directory)
    except launcher.LauncherError as error:
        detail = str(error)
        hooks = uninstalled_hook.get("git_hook")
        if isinstance(hooks, dict) and hooks.get("removed"):
            detail += ". Git hooks already removed: " + ", ".join(hooks["removed"])
        if "git_hook_error" in uninstalled_hook:
            detail += f". Git hook removal failed: {uninstalled_hook['git_hook_error']}"
        parser.error(detail)
    if options.launcher_action == "install":
        # The skill follows the pin: every copy Valkama manages moves to the
        # release just pinned. A failure here leaves the launcher installed and
        # says so, rather than reporting the install itself as failed.
        try:
            result = {**result, "skills": skills.refresh(options.directory)}
        except (OSError, skills.SkillError) as error:
            result = {**result, "skills": [], "skills_error": str(error)}
        # The Git hook follows it the same way: a hook that is there gets the
        # command of the launcher just installed, and a failure is said, not raised.
        try:
            result = {**result, "git_hook": git_hook.refresh(options.directory)}
        except git_hook.GitHookError as error:
            result = {**result, "git_hook_error": str(error)}
    launcher_queries.print_document({**result, **uninstalled_hook})


def _skill_parser(commands: argparse._SubParsersAction) -> None:
    command = commands.add_parser(
        "skill",
        help="install, inspect or remove the Valkama skill where each client finds it",
    )
    actions = command.add_subparsers(dest="skill_action", required=True)
    for name in ("install", "status", "uninstall"):
        action = actions.add_parser(name)
        action.add_argument(
            "--client",
            action="append",
            choices=skills.CLIENTS,
            default=None,
            help="a client to act on; repeat for both. Default: every client this user has",
        )
        action.add_argument("--launcher-directory", default=None)
        if name != "status":
            action.add_argument("--force", action="store_true")


def _skill_main(parser: argparse.ArgumentParser, options: argparse.Namespace) -> None:
    try:
        if options.skill_action == "install":
            result = skills.install(
                options.client,
                force=options.force,
                launcher_directory=options.launcher_directory,
            )
        elif options.skill_action == "uninstall":
            result = skills.uninstall(options.client, force=options.force)
        else:
            result = skills.report(options.launcher_directory)
    except (OSError, skills.SkillError) as error:
        parser.error(str(error))
    print(json.dumps(result, ensure_ascii=False, indent=1, sort_keys=True))
    clients = result.get("clients")
    if isinstance(clients, list) and any(
        isinstance(entry, dict) and entry.get("action") == "refused" for entry in clients
    ):
        raise SystemExit(1)


def _git_hook_parser(commands: argparse._SubParsersAction) -> None:
    # `git-hook run` is what Git starts; `valkama.py` and the launcher's shim answer it
    # before this module is imported, so it has no parser here.
    command = commands.add_parser(
        "git-hook",
        help="install, inspect and remove the Git commit hook",
    )
    actions = command.add_subparsers(dest="git_hook_action", required=True)
    for name in ("install", "status", "uninstall"):
        action = actions.add_parser(name)
        action.add_argument("--json", action="store_true")
        if name != "uninstall":
            action.add_argument("--launcher-directory", default=None)


def _git_hook_main(parser: argparse.ArgumentParser, options: argparse.Namespace) -> None:
    try:
        if options.git_hook_action == "install":
            result = git_hook.install(options.launcher_directory)
        elif options.git_hook_action == "uninstall":
            result = git_hook.uninstall()
        else:
            result = git_hook.status(options.launcher_directory)
    except git_hook.GitHookError as error:
        parser.error(str(error))
    print(
        json.dumps(result, ensure_ascii=False, indent=1)
        if options.json
        else git_hook.render(result)
    )


def _export_main(options: argparse.Namespace) -> None:
    """Print the export, or write it to a file and print one line about it.

    A refused space or a count that does not add up exits non-zero with the
    reason, and nothing is printed or written in its place.
    """

    conn = connect()
    try:
        if options.output is not None:
            export.check_output(conn, options.output, configured=db_path())
        sections = tuple(options.section or export.SECTIONS)
        spaces = tuple(options.space) if options.space else None
        payload = export.export_installation(conn, sections=sections, spaces=spaces)
    except (planning_model.PlanningError, export.ExportIncompleteError, ValueError) as error:
        raise SystemExit(f"export: {error}") from error
    finally:
        conn.close()
    if options.output is None:
        print(export.render(payload))
        return
    try:
        written = export.write(payload, options.output)
    except OSError as error:
        raise SystemExit(f"export: cannot write {options.output}: {error}") from error
    print(export.summary(payload, written))


def _triage_export_main(space: str) -> None:
    """Print one snapshot of the unseen stack without bringing up the store."""

    try:
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("BEGIN")
            rows = triage_export.read(conn, space)
    except (OSError, sqlite3.Error, planning_model.PlanningError) as error:
        raise SystemExit(f"triage export: {error}") from error
    for row in rows:
        print(json.dumps(row, ensure_ascii=False, separators=(",", ":")))


#: What `item` exits with when a reference names no item, and when the store may not or
#: cannot be read. Apart from 1, which any failure ends in, and 2, a wrong command line.
ITEM_NOT_FOUND = 3
STORE_UNREADABLE = 4


def _item_main(references: list[str], parts: str) -> None:
    """Print each item named as `get_work_item` answers it, one JSON object a line.

    One read-only snapshot for all of them. A reference no item answers to is named on
    stderr and the others are still printed.
    """

    named = [part.strip() for part in parts.split(",")]
    missing = []
    try:
        planning_read_model.part_names(named)
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("BEGIN")
            for reference in references:
                try:
                    answer = planning_api.handle_get(
                        conn,
                        "/api/planning/work-item",
                        {"id": [reference], "parts": [",".join(named)]},
                    )
                except planning_model.WorkItemNotFoundError as error:
                    missing.append(f"item: {error}")
                    continue
                if answer is None:  # pragma: no cover - the boundary answers this path
                    raise ValueError("no planning work item read")
                print(json.dumps(answer[1]["work_item"], ensure_ascii=False, separators=(",", ":")))
    except planning_model.PlanningError as error:
        print(f"item: {error}", file=sys.stderr)
        raise SystemExit(2) from error
    except (OSError, RuntimeError, sqlite3.Error) as error:
        print(f"item: cannot read the store: {error}", file=sys.stderr)
        raise SystemExit(STORE_UNREADABLE) from error
    if missing:
        print("\n".join(missing), file=sys.stderr)
        raise SystemExit(ITEM_NOT_FOUND)


def _triage_check_main(space: str, path: str) -> None:
    """Print what a review's proposals and the cards differ in, and exit 1 while something
    is left to do; the counts go to stderr."""

    try:
        with open(path, encoding="utf-8-sig") as lines:
            proposals = [json.loads(line) for line in lines if line.strip()]
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("BEGIN")
            rows = triage_check.check(conn, space, proposals)
    except (OSError, ValueError, sqlite3.Error, planning_model.PlanningError) as error:
        raise SystemExit(f"triage check: {error}") from error
    for row in rows:
        print(json.dumps(row, ensure_ascii=False, separators=(",", ":")))
    counts = Counter(str(row["status"]) for row in rows)
    said = ", ".join(f"{status} {count}" for status, count in counts.items()) or "all settled"
    print(f"triage check: {len(proposals)} proposals: {said}", file=sys.stderr)
    if counts.keys() - triage_check.SETTLED:
        raise SystemExit(1)


def _map_items(options: argparse.Namespace) -> dict[str, Any]:
    """`projects map-items`: the file the work-model migration carries labels by.

    The store is read through a copy `VACUUM INTO` takes from a read-only
    connection, the registry and Git only read; the one file written is the
    output, created and never replaced.
    """

    output = os.path.abspath(os.path.expanduser(options.output))
    if os.path.exists(output):
        raise item_projects_map.RefusedError(f"{output} already exists: name a new file")
    chosen: dict[str, str] = {}
    for pair in options.label:
        label, separator, project_id = pair.partition("=")
        if not separator or not label or not project_id:
            raise item_projects_map.RefusedError(f"--label {pair} must read <label>=<project>")
        chosen[label] = project_id
    source = db_path()
    if store.store_generation(source) != "2.9":
        raise item_projects_map.RefusedError(
            "the store is already at the work model: it needs no item projects file"
        )
    listing = project_registry.read_registry()
    with tempfile.TemporaryDirectory(prefix="valkama-map-", ignore_cleanup_errors=True) as tmp:
        copy = store.copy_store(source, tmp)
        with store.read_only(copy) as conn:
            started = time.perf_counter()
            document, summary = item_projects_map.build(conn, listing, chosen)
            seconds = round(time.perf_counter() - started, 6)
    with open(output, "x", encoding="utf-8", newline="\n") as handle:
        handle.write(item_projects_map.dumps(document))
    return {"output": output, "store": source, "seconds": seconds, **summary}


def _binding_of(inventory: Path, options: argparse.Namespace) -> dict[str, Any] | None:
    """Read a registered project's binding, distinguishing an unbound project from a missing one."""

    for entry in registry_owner.read_inventory(inventory):
        if entry["project_id"] == options.project_id:
            return entry["planning_binding"]
    raise registry_owner.RegistryOwnerError(f"project is not registered: {options.project_id}")


def _change_binding(inventory: Path, target: Path, options: argparse.Namespace) -> dict[str, Any]:
    # A space can be renamed or removed between reading the store and publishing
    # its binding. Hold the same guard as the space editor across both operations.
    with registry_owner.binding_guard(target):
        if options.projects_command == "remove":
            return {
                "changed": registry_owner.update(
                    inventory, target, [registry_owner.Remove(options.project_id)]
                )
            }
        if options.projects_command == "unbind":
            bound = _binding_of(inventory, options)
            changed = bound is not None and registry_owner.update(
                inventory,
                target,
                [registry_owner.Unbind(options.project_id, bound["resource_id"])],
            )
            return {"changed": changed, "planning_binding": None}
        with store.read_only(space_binding.store_path(db_path(), options.scope)) as conn:
            try:
                binding = space_binding.of_space(conn, options.space)
            except registry_owner.RegistryOwnerError as error:
                raise registry_owner.RegistryOwnerError(
                    f"{error} in data scope {options.scope}"
                ) from error
        changed = registry_owner.update(
            inventory,
            target,
            [registry_owner.Bind(options.project_id, binding, options.default)],
        )
        return {"changed": changed, "planning_binding": _binding_of(inventory, options)}


def _publish_inventory(inventory: Path, target: Path, options: argparse.Namespace) -> bool:
    """Replace a projection or a full inventory while a space edit cannot interleave."""

    match options.projects_command:
        case "import":
            source = Path(options.source).expanduser()
            return registry_owner.import_inventory(inventory, target, source)
        case "rollback":
            return registry_owner.rollback(inventory, target)
        case "upgrade":
            return registry_owner.upgrade(inventory, target)
        case "downgrade":
            return registry_owner.downgrade(inventory, target)
        case "apply":
            return registry_owner.update(inventory, target)
        case _:
            raise ValueError("unknown inventory operation")


def _edit_project(inventory: Path, target: Path, options: argparse.Namespace) -> bool:
    change: registry_owner.Change
    if options.projects_command == "add":
        change = registry_owner.Add(
            {
                "project_id": options.project_id,
                "display_name": options.name,
                "canonical_root": options.root,
                "planning_binding": None,
            }
        )
    else:
        change = registry_owner.Edit(options.project_id, options.name, options.root)
    return registry_owner.update(inventory, target, [change])


def _projects_main(options: argparse.Namespace) -> None:
    inventory = registry_owner.inventory_path()
    target = registry_owner.projection_path()
    command = options.projects_command
    try:
        payload: dict[str, Any]
        if command == "list":
            payload = {"projects": registry_owner.read_inventory(inventory)}
        elif command in {"check", "doctor"}:
            payload = registry_owner.check(inventory, target, db_path())
        elif command == "map-items":
            payload = _map_items(options)
        elif command in {"import", "apply", "rollback", "upgrade", "downgrade"}:
            with registry_owner.binding_guard(target):
                payload = {"changed": _publish_inventory(inventory, target, options)}
        elif command in {"bind", "unbind", "remove"}:
            payload = _change_binding(inventory, target, options)
        elif command in {"add", "update"}:
            payload = {"changed": _edit_project(inventory, target, options)}
        else:
            raise ValueError("unknown project command")
        print(json.dumps(payload, ensure_ascii=False, indent=1, sort_keys=True))
        if command in {"check", "doctor"} and not payload["ok"]:
            raise SystemExit(1)
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SystemExit(f"projects: {error}") from error


def _usage_rebuild_main(parser: argparse.ArgumentParser, options: argparse.Namespace) -> None:
    """Rebuild one run or every run and print the report; a refusal exits non-zero."""

    if options.all and options.agent:
        parser.error("--agent names a run of --session")
    # The store is brought up as every command brings it up; then the rebuild takes the
    # reader's kind of connection, since each run is a transaction it begins itself.
    # A run that fails is in the report; what fails here, such as the snapshot, stops all.
    try:
        connect().close()
        with contextlib.closing(ingest.open_light(db_path(), store.STORE_SCHEMA_VERSION)) as conn:
            report = usage_rebuild.rebuild(
                conn,
                db_path(),
                session=None if options.all else options.session,
                agent=options.agent,
                dry_run=options.dry_run,
                keep=quota_rollout.keep,
            )
    except (OSError, RuntimeError, sqlite3.Error, ingest.UnwritableError) as error:
        raise SystemExit(f"usage rebuild: {error}") from error
    print(
        json.dumps(report.as_dict(), ensure_ascii=False, indent=1)
        if options.json
        else usage_rebuild.render(report)
    )
    if report.failed:
        raise SystemExit(1)


#: How far back `usage pauses` reads when no `--since` is given.
_PAUSES_DAYS = 30


def _pauses_moment(text: str) -> float:
    """A `--since` or `--until`: a date, the start of that day in UTC, or a time with its offset."""

    try:
        if len(text) == len("2030-03-04"):
            return dt.datetime.combine(dt.date.fromisoformat(text), dt.time(), dt.UTC).timestamp()
        moment = utc.parse(text)
    except ValueError as error:
        raise argparse.ArgumentTypeError("a date or a time with its offset") from error
    if moment.tzinfo is None:
        raise argparse.ArgumentTypeError("a time needs its offset")
    return moment.timestamp()


def _usage_pauses_main(options: argparse.Namespace) -> None:
    """Print the report of pauses before model requests; the store is only read."""

    until = options.until if options.until is not None else time.time()
    since = options.since if options.since is not None else until - _PAUSES_DAYS * 86400
    try:
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            report = usage_pauses.read(
                conn, start=since, end=until, clients=options.client, project=options.project
            )
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SystemExit(f"usage pauses: {error}") from error
    print(
        json.dumps(report, ensure_ascii=False, indent=1)
        if options.json
        else usage_pauses.render(report)
    )


def _usage_context_main(options: argparse.Namespace) -> None:
    """Print what agent work's context held over a period."""

    try:
        request = usage_context.query(
            since=options.since,
            until=options.until,
            item=options.item,
            session=options.session,
            by=options.by,
            limit=options.limit,
        )
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            answer = usage_context.read(conn, request)
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SystemExit(f"usage context: {error}") from error
    analytics_uses.count_read("context_cli")
    print(
        json.dumps(answer, ensure_ascii=False, indent=1)
        if options.json
        else usage_context.render(answer)
    )


def _usage_track_scope(options: argparse.Namespace) -> tuple[str | None, list[str]]:
    for name in ("session", "item", "items", "goal"):
        if (reference := getattr(options, name)) is not None:
            return name, reference.split(",") if name == "items" else [reference]
    return None, []


def _usage_track_window(options: argparse.Namespace) -> tuple[str, str]:
    end = options.until if options.until is not None else time.time()
    start = options.since if options.since is not None else end - _PAUSES_DAYS * 86400
    return dt.datetime.fromtimestamp(start, dt.UTC).isoformat(), dt.datetime.fromtimestamp(
        end, dt.UTC
    ).isoformat()


def _usage_timeline_main(options: argparse.Namespace) -> None:
    """Print the timeline of work stored for this scope."""

    scope, references = _usage_track_scope(options)
    if scope is None:
        raise SystemExit("usage timeline: select a session, item, set of items or goal")
    try:
        start, end = _usage_track_window(options)
        request = usage_timeline.query(
            scope=scope,
            references=references,
            start=start,
            end=end,
            width=options.width,
            space=options.space,
        )
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            report = usage_timeline.read(conn, request)
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SystemExit(f"usage timeline: {error}") from error
    analytics_uses.count_read("timeline_cli")
    if options.json:
        print(
            json.dumps(
                {"interface_version": "valkama-usage-timeline", "timeline": report},
                ensure_ascii=False,
            )
        )
        return
    coverage = report["coverage"]
    print(
        f"{report['agent_seconds']:,.3f} s of work; {coverage['current']} of {coverage['total']} runs read"
    )
    for state, seconds in sorted(report["seconds_by_state"].items()):
        print(f"  {state:<20} {seconds:>12,.3f} s")


def _usage_waits_main(options: argparse.Namespace) -> None:
    scope, references = _usage_track_scope(options)
    try:
        start, end = _usage_track_window(options)
        period = usage_summary.query(
            start=start,
            end=end,
            space=options.space,
            filters={
                dimension: values
                for dimension in usage_summary.DIMENSIONS
                if (values := getattr(options, dimension, None)) is not None
            },
            none=options.none,
        )
        request = usage_waits.query(
            period,
            scope=scope,
            references=references,
            by=options.by,
            limit=options.limit,
            clients=options.client,
        )
        with contextlib.closing(open_read_only()) as conn:
            conn.row_factory = sqlite3.Row
            report = usage_waits.read(conn, request)
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SystemExit(f"usage waits: {error}") from error
    analytics_uses.count_read("waits_cli")
    if options.json:
        print(
            json.dumps(
                {"interface_version": "valkama-usage-waits", "waits": report}, ensure_ascii=False
            )
        )
        return
    coverage = report["coverage"]
    print(f"{coverage['current']} of {coverage['total']} runs read")
    for group in report["groups"]:
        held = group["held"]
        duration = "unknown" if held is None else f"{held:,.3f} s"
        name = group["group"]
        if subject := group["subject"]:
            name = f"{subject['work_item']['reference'] or '-'} {subject['executor']['id']}"
        print(f"  {name:<20} {duration:>14}  ({group['holding_measured']}/{group['count']})")


def _usage_main(parser: argparse.ArgumentParser, options: argparse.Namespace) -> None:
    if options.usage_command == "pauses":
        _usage_pauses_main(options)
    elif options.usage_command == "context":
        _usage_context_main(options)
    elif options.usage_command == "timeline":
        _usage_timeline_main(options)
    elif options.usage_command == "waits":
        _usage_waits_main(options)
    else:
        _usage_rebuild_main(parser, options)


def _quota_import_main(options: argparse.Namespace) -> None:
    """Import quota samples from a file and print what was kept; a refusal exits non-zero."""

    try:
        with (
            open(options.source, encoding="utf-8") as lines,
            contextlib.closing(connect()) as conn,
        ):
            report = quota_history.import_lines(conn, lines)
    except (OSError, UnicodeDecodeError, ValueError, sqlite3.Error) as error:
        raise SystemExit(f"quota import: {error}") from error
    print(json.dumps(report.as_dict(), ensure_ascii=False, indent=1))


#: Each mode of `released` and the options it cannot go without.
_RELEASED_NEEDS = {True: ("product", "version"), False: ("space", "revisions")}
#: What a store `released` cannot read is refused as: it is never brought up.
_STORE_REFUSALS = (
    store.StoreTooNewError,
    store.StoreTooOldError,
    store.WorkModelMigrationRequiredError,
    store.ReleaseMigrationRequiredError,
    store.Release32MigrationRequiredError,
)


def _released_main(options: argparse.Namespace) -> None:
    """Print the open items a release range took commits from, or with `--before-prepare`
    the open bugs bound to the version about to ship; a refusal exits non-zero, and so
    does a bound bug."""

    missing = [
        "--range" if name == "revisions" else f"--{name}"
        for name in _RELEASED_NEEDS[options.before_prepare]
        if getattr(options, name) is None
    ]
    if missing:
        mode = "--before-prepare" if options.before_prepare else "a range"
        raise SystemExit(f"released: {mode} needs {' and '.join(missing)}")
    try:
        with contextlib.closing(released.open_store()) as conn:
            if options.before_prepare:
                report = released.bound_bugs(
                    conn,
                    repository=options.repo,
                    product=options.product,
                    version=options.version,
                    space=options.space,
                )
            else:
                report = released.released_items(
                    conn, space=options.space, repository=options.repo, revisions=options.revisions
                )
    except (ValueError, *_STORE_REFUSALS, sqlite3.Error) as error:
        raise SystemExit(f"released: {error}") from error
    refused = options.before_prepare and bool(report["bound"])
    if options.json:
        print(json.dumps(report, ensure_ascii=False, indent=1))
    else:
        text = (released.render_bound if options.before_prepare else released.render)(report)
        if refused:
            raise SystemExit(text)
        print(text)
    if refused:
        raise SystemExit(1)


def _projects_parser(commands: argparse._SubParsersAction) -> None:
    projects_cmd = commands.add_parser("projects", help="manage the local project inventory")
    projects_sub = projects_cmd.add_subparsers(dest="projects_command", required=True)
    projects_sub.add_parser("list", help="list registered projects")
    add_cmd = projects_sub.add_parser("add", help="register an existing project root")
    add_cmd.add_argument("project_id")
    add_cmd.add_argument("--name", required=True)
    add_cmd.add_argument("--root", required=True)
    update_cmd = projects_sub.add_parser("update", help="change a project name or root")
    update_cmd.add_argument("project_id")
    update_details = update_cmd.add_argument_group("changes")
    update_details.add_argument("--name")
    update_details.add_argument("--root")
    remove_cmd = projects_sub.add_parser("remove", help="remove only the project registration")
    remove_cmd.add_argument("project_id")
    bind_cmd = projects_sub.add_parser("bind", help="bind an existing Planning space")
    bind_cmd.add_argument("project_id")
    bind_cmd.add_argument("--space", required=True)
    bind_cmd.add_argument("--scope", default=scopes.PRIMARY_SCOPE)
    bind_cmd.add_argument(
        "--default", action="store_true", help="make it the space's default project"
    )
    unbind_cmd = projects_sub.add_parser(
        "unbind", help="take a project out of its Planning space; it stays registered"
    )
    unbind_cmd.add_argument("project_id")
    projects_sub.add_parser("check", help="compare inventory and projection")
    projects_sub.add_parser("apply", help="project the current inventory")
    projects_sub.add_parser("doctor", help="report inventory and projection health")
    projects_sub.add_parser(
        "rollback", help="undo the last change, restoring the bytes it replaced"
    )
    projects_sub.add_parser(
        "upgrade", help="carry the registry to inventory format 2 and projection format 4"
    )
    projects_sub.add_parser(
        "downgrade",
        help="restore the exact inventory, projection and rollback bytes the upgrade or the"
        " first import replaced",
    )
    import_cmd = projects_sub.add_parser(
        "import", help="import a former inventory of format 1 once"
    )
    import_cmd.add_argument("--source", required=True)
    map_cmd = projects_sub.add_parser(
        "map-items",
        help="write the file the work-model migration gives work items their projects by",
    )
    map_cmd.add_argument("--output", required=True, metavar="PATH")
    map_cmd.add_argument(
        "--label",
        action="append",
        default=[],
        metavar="LABEL=PROJECT",
        help="carry a label that is not a project id into that project, in any space",
    )


def _reporting_parser(commands: argparse._SubParsersAction) -> None:
    summary = commands.add_parser("summary")
    summary.add_argument("--space", default=None)
    item_cmd = commands.add_parser(
        "item", help="print work items by reference, one JSON object a line; changes nothing"
    )
    item_cmd.add_argument("references", nargs="+", metavar="REF", help="such as MAIN-12")
    item_cmd.add_argument(
        "--parts",
        default="card",
        metavar="NAME[,NAME]...",
        help="the parts get_work_item names; the card by default",
    )
    triage_cmd = commands.add_parser("triage", help="read the triage stack")
    triage_sub = triage_cmd.add_subparsers(dest="triage_command", required=True)
    triage_export_cmd = triage_sub.add_parser("export", help="print the unseen stack as JSON Lines")
    triage_export_cmd.add_argument("--space", required=True, metavar="KEY")
    triage_check_cmd = triage_sub.add_parser(
        "check", help="print what a review's proposals and the cards still differ in"
    )
    triage_check_cmd.add_argument("--space", required=True, metavar="KEY")
    triage_check_cmd.add_argument("file", metavar="FILE", help="the proposals, as JSON Lines")
    released_cmd = commands.add_parser(
        "released",
        help="list open work items whose commits a release range took in, or with"
        " --before-prepare refuse while an open bug is bound to the version; changes nothing",
    )
    released_cmd.add_argument(
        "--space",
        metavar="KEY",
        help="needed with --range; before prepare, the checkout's project's space by default",
    )
    released_cmd.add_argument("--repo", required=True, metavar="PATH", help="the release checkout")
    released_cmd.add_argument(
        "--range", dest="revisions", metavar="A..B", help="such as v1.0.0..v1.1.0"
    )
    released_cmd.add_argument(
        "--before-prepare",
        action="store_true",
        help="refuse while an open bug carries <product>-<version> or stands under a goal"
        " or stage that does",
    )
    released_cmd.add_argument(
        "--product", metavar="NAME", help="the label's prefix, before prepare"
    )
    released_cmd.add_argument("--version", metavar="X.Y.Z", help="the version, before prepare")
    released_cmd.add_argument("--json", action="store_true")


def _installation_parser(commands: argparse._SubParsersAction) -> None:
    scopes_cmd = commands.add_parser(
        "scopes", help="list attached database scopes and their planning spaces"
    )
    scopes_cmd.add_argument("--json", action="store_true")
    attach_cmd = commands.add_parser("attach", help="attach another database file")
    attach_cmd.add_argument("name")
    attach_cmd.add_argument("path")
    attach_cmd.add_argument("--label", default="")
    detach_cmd = commands.add_parser(
        "detach", help="remove a scope from every view; the file is untouched"
    )
    detach_cmd.add_argument("name")
    doctor_cmd = commands.add_parser(
        "doctor",
        help="check this installation and say what to do about each problem",
    )
    doctor_cmd.add_argument("--port", type=int, default=8642)
    doctor_cmd.add_argument("--json", action="store_true")
    doctor_cmd.add_argument(
        "--no-probe",
        action="store_true",
        help="skip the loopback runtime check; everything else is local",
    )
    setup_cmd = commands.add_parser(
        "setup",
        help="report what this installation needs, and the exact command for each gap",
    )
    setup_cmd.add_argument("--json", action="store_true")
    setup_cmd.add_argument(
        "--apply",
        action="store_true",
        help="run the proposed registration commands; without it nothing is changed",
    )


def _adapter_parser(commands: argparse._SubParsersAction) -> None:
    adapter_cmd = commands.add_parser(
        "adapter",
        help="check whether an external adapter conforms to the contract",
    )
    adapter_sub = adapter_cmd.add_subparsers(dest="adapter_command")
    for name, help_text in (
        ("check", "ask an adapter for its manifest, then probe it for its refusals"),
        ("install", "check an adapter, then declare it for this installation"),
    ):
        command = adapter_sub.add_parser(name, help=help_text)
        # A destination rather than a manifest file, because the manifest no
        # longer carries one: it is published to the browser and may not hold a
        # path or an argv. The owner says where, the adapter says what it is.
        source = command.add_mutually_exclusive_group(required=True)
        source.add_argument("--at", metavar="URL", help="an adapter serving http(s)")
        source.add_argument(
            "--command",
            # An explicit dest: the top-level subcommand already uses `command`,
            # and without this the argv list overwrote it, so the dispatcher
            # matched nothing and the program exited silently with status zero.
            dest="adapter_argv",
            nargs=argparse.REMAINDER,
            metavar="ARG",
            help="an adapter run as a process; everything after this is its argv",
        )
        source.add_argument(
            "--mcp",
            dest="mcp_argv",
            nargs=argparse.REMAINDER,
            metavar="ARG",
            help="an adapter that is already an MCP server; everything after is its argv",
        )
        source.add_argument(
            "--record", metavar="FILE", help="an installation record already on disk"
        )
        command.add_argument("--json", action="store_true")
        if name == "install":
            command.add_argument(
                "--force",
                action="store_true",
                help="install despite a failing check; the failures print either way",
            )
    remove_cmd = adapter_sub.add_parser("remove", help="stop declaring an installed adapter")
    remove_cmd.add_argument("adapter_id")
    adapter_sub.add_parser("list", help="the adapters this installation declares")


def _maintenance_parser(commands: argparse._SubParsersAction) -> None:
    config_cmd = commands.add_parser(
        "config",
        help="show every setting, the layer it came from, and the value in use",
    )
    config_cmd.add_argument("--json", action="store_true")
    backup = commands.add_parser("backup", help="show the last verified local recovery point")
    actions = backup.add_mutually_exclusive_group()
    actions.add_argument("--now", action="store_true", help="verify a recovery point now")
    actions.add_argument("--if-due", action="store_true", help="catch up once if a day has passed")
    export_cmd = commands.add_parser(
        "export",
        help="write the planning trail as one file",
    )
    export_cmd.add_argument(
        "--section",
        action="append",
        choices=export.SECTIONS,
        help="export only this section; repeatable, default is everything",
    )
    export_cmd.add_argument(
        "--space",
        action="append",
        metavar="KEY",
        help="export only this planning space; repeatable, default is every space",
    )
    export_cmd.add_argument(
        "--output",
        metavar="PATH",
        help="write the export to this file, replacing it whole, and print a summary",
    )
    migrate_cmd = commands.add_parser(
        "migrate", help="run one named forward-only data migration, once"
    )
    migrate_cmd.add_argument("target", choices=MIGRATIONS)
    migrate_cmd.add_argument(
        "--dry-run",
        action="store_true",
        help="migrate a copy and report what would change; the store is only read",
    )
    migrate_cmd.add_argument(
        "--item-projects",
        metavar="PATH",
        help="the file `projects map-items` wrote; required when the store holds work items",
    )
    migrate_cmd.add_argument(
        "--into",
        metavar="DIRECTORY",
        help="with --dry-run, make the copy in this directory and keep it there",
    )
    migrate_cmd.add_argument(
        "--stop-servers",
        action="store_true",
        help="stop the Valkama servers that hold the store and wait three quiet minutes,"
        " with every agent client left open (Windows)",
    )
    signal_cmd = commands.add_parser(
        "signal", help="fire the watches on an item that wait for a signal of this name"
    )
    signal_cmd.add_argument("item", help="the item's reference, such as MAIN-12")
    signal_cmd.add_argument("name", help="the signal: 1 to 40 of a-z, 0-9 and -")
    signal_cmd.add_argument("--note", default=None, help="at most 500 characters for the setter")
    runner_cmd = commands.add_parser(
        launcher.WATCH_RUNNER_COMMAND,
        help="run the scripts watches wait on, each only as the owner approved it",
    )
    runner_cmd.add_argument(
        launcher.AT_LOGIN_FLAG,
        action="store_true",
        help="end once `launcher watch-runner disable` took the login entry away",
    )
    runner_sub = runner_cmd.add_subparsers(dest="runner_action")
    runner_sub.add_parser("scripts", help="the scripts the owner's approval stands on")
    revoke_cmd = runner_sub.add_parser("revoke", help="take back the approval of a script")
    revoke_cmd.add_argument("hash", help="its hash, as `scripts` prints it, or its first 12 signs")
    transcripts_cmd = commands.add_parser("transcripts", help="act on the transcript archive")
    transcripts_sub = transcripts_cmd.add_subparsers(dest="transcripts_command", required=True)
    purge_cmd = transcripts_sub.add_parser(
        "purge", help="delete archived transcripts now, whatever retention says"
    )
    purge_cmd.add_argument("--session", action="append", default=[], metavar="ID")
    purge_cmd.add_argument("--before", type=transcripts.before_argument, metavar="DATE")
    purge_cmd.add_argument("--dry-run", action="store_true")


def _usage_pauses_parser(usage_sub: argparse._SubParsersAction) -> None:
    pauses_cmd = usage_sub.add_parser(
        "pauses",
        help="how much of the prompt cache requests read after pauses of each length;"
        " reads the store and the transcripts, changes nothing",
    )
    pauses_cmd.add_argument(
        "--since",
        type=_pauses_moment,
        metavar="WHEN",
        help=f"a date (UTC) or a time with its offset; {_PAUSES_DAYS} days before --until if not given",
    )
    pauses_cmd.add_argument(
        "--until",
        type=_pauses_moment,
        metavar="WHEN",
        help="a date (UTC) or a time with its offset; now if not given",
    )
    pauses_cmd.add_argument(
        "--client",
        action="append",
        default=[],
        choices=("claude", "codex"),
        help="only this client's runs; repeat for more",
    )
    pauses_cmd.add_argument(
        "--project",
        metavar="ID",
        help="only the runs with work in this project, as the usage read places work",
    )
    pauses_cmd.add_argument("--json", action="store_true")


def _usage_context_parser(usage_sub: argparse._SubParsersAction) -> None:
    context_cmd = usage_sub.add_parser(
        "context",
        help="what agent work's model context held over a period and what it cost, by class"
        " and source; reads the store, changes nothing",
    )
    context_cmd.add_argument(
        "--since",
        metavar="WHEN",
        help=f"a date (UTC) or a time with its offset; {usage_context.DEFAULT_DAYS} days before"
        " --until if not given",
    )
    context_cmd.add_argument(
        "--until", metavar="WHEN", help="a date (UTC) or a time with its offset; now if not given"
    )
    context_cmd.add_argument(
        "--item",
        metavar="REF",
        help="only the work on this item; a goal's or a stage's with everything under it",
    )
    context_cmd.add_argument(
        "--session", metavar="ID", help="only this session's work, with its subagents'"
    )
    context_cmd.add_argument(
        "--by",
        choices=usage_context.BY,
        default=usage_context.DEFAULT_BY,
        help="what the sources are: none (class), each class and subject (source), or the"
        " skills of the skill listing (listing); source if not given",
    )
    context_cmd.add_argument(
        "--limit",
        type=int,
        default=usage_context.DEFAULT_LIMIT,
        metavar="N",
        help=f"how many sources, 1 to {usage_context.MAX_LIMIT};"
        f" {usage_context.DEFAULT_LIMIT} if not given",
    )
    context_cmd.add_argument("--json", action="store_true")


def _usage_tracks_parser(usage_sub: argparse._SubParsersAction) -> None:
    timeline_cmd = usage_sub.add_parser("timeline", help="read the stored timeline of one scope")
    timeline_scope = timeline_cmd.add_mutually_exclusive_group(required=True)
    timeline_scope.add_argument("--session", metavar="ID")
    timeline_scope.add_argument("--item", metavar="REF")
    timeline_scope.add_argument("--items", metavar="REF,REF")
    timeline_scope.add_argument("--goal", metavar="REF")
    timeline_cmd.add_argument("--since", type=_pauses_moment, metavar="WHEN")
    timeline_cmd.add_argument("--until", type=_pauses_moment, metavar="WHEN")
    timeline_cmd.add_argument("--width", type=int, default=usage_timeline.DEFAULT_WIDTH)
    timeline_cmd.add_argument("--space", metavar="SPACE")
    timeline_cmd.add_argument("--json", action="store_true")
    waits_cmd = usage_sub.add_parser("waits", help="read the stored waits and longest examples")
    waits_scope = waits_cmd.add_mutually_exclusive_group()
    waits_scope.add_argument("--session", metavar="ID")
    waits_scope.add_argument("--item", metavar="REF")
    waits_scope.add_argument("--items", metavar="REF,REF")
    waits_scope.add_argument("--goal", metavar="REF")
    waits_cmd.add_argument("--since", type=_pauses_moment, metavar="WHEN")
    waits_cmd.add_argument("--until", type=_pauses_moment, metavar="WHEN")
    waits_cmd.add_argument("--space", metavar="SPACE")
    waits_cmd.add_argument("--by", choices=usage_waits.BY, default=usage_waits.DEFAULT_BY)
    waits_cmd.add_argument("--limit", type=int, default=usage_waits.DEFAULT_LIMIT)
    waits_cmd.add_argument("--client", action="append", default=[], metavar="NAME")
    wait_dimensions = [
        name for name in usage_summary.DIMENSIONS if name not in usage_summary.CONTEXT_DIMENSIONS
    ]
    for dimension in wait_dimensions:
        waits_cmd.add_argument("--" + dimension.replace("_", "-"), action="append", metavar="VALUE")
    waits_cmd.add_argument("--none", action="append", default=[], choices=wait_dimensions)
    waits_cmd.add_argument("--json", action="store_true")


def _usage_parser(commands: argparse._SubParsersAction) -> None:
    usage_cmd = commands.add_parser("usage", help="act on the usage read from transcripts")
    usage_sub = usage_cmd.add_subparsers(dest="usage_command", required=True)
    rebuild_cmd = usage_sub.add_parser(
        "rebuild",
        help="read runs again from their transcripts and replace their segments",
    )
    which = rebuild_cmd.add_mutually_exclusive_group(required=True)
    which.add_argument("--session", metavar="ID", help="the session whose run to rebuild")
    which.add_argument(
        "--all",
        action="store_true",
        help="every run, after a verified snapshot of the store; run it while no agent session"
        " is working, since the snapshot holds the store's writes off and hooks may time out",
    )
    rebuild_cmd.add_argument(
        "--agent", default="", metavar="ID", help="its subagent's or child thread's run instead"
    )
    rebuild_cmd.add_argument(
        "--dry-run",
        action="store_true",
        help="report what a rebuild would change; rebuilds nothing",
    )
    rebuild_cmd.add_argument("--json", action="store_true")
    _usage_pauses_parser(usage_sub)
    _usage_context_parser(usage_sub)
    _usage_tracks_parser(usage_sub)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command")
    mcp = commands.add_parser("mcp")
    mcp.add_argument("--read-space", metavar="KEY")
    mcp.add_argument(
        "--via-tunnel",
        action="store_true",
        help="label Planning writes and count successful reads by UTC minute (except with --read-space)",
    )
    serve = commands.add_parser("serve")
    serve.add_argument("--port", type=int, default=8642)
    serve.add_argument(
        "--on-demand",
        action="store_true",
        help="hold the port and load the server on the first connection",
    )
    serve.add_argument(
        "--collect",
        action="store_true",
        help="with --on-demand, load the server as soon as the port is held",
    )
    serve.add_argument(
        "--development-origin",
        choices=("http://127.0.0.1:5173",),
        help="allow the fixed Vite development origin",
    )
    commands.add_parser("capabilities")
    status = commands.add_parser("status")
    status.add_argument("--launcher-directory", default=None)
    _launcher_parser(commands)
    _skill_parser(commands)
    _git_hook_parser(commands)
    commands.add_parser(
        "runtime",
        help="print the canonical backend/static identity for the local checkout",
    )
    _projects_parser(commands)
    _reporting_parser(commands)
    _installation_parser(commands)
    _adapter_parser(commands)
    _maintenance_parser(commands)
    _usage_parser(commands)
    quota_cmd = commands.add_parser("quota", help="act on the subscription quota samples")
    quota_sub = quota_cmd.add_subparsers(dest="quota_command", required=True)
    quota_import_cmd = quota_sub.add_parser(
        "import",
        help="import samples from a JSON-lines file, one window a line; importing again"
        " keeps nothing twice",
    )
    quota_import_cmd.add_argument("--source", required=True, metavar="FILE")
    return parser


def _backup_main(options: argparse.Namespace) -> None:
    try:
        path = db_path()
        if options.now or options.if_due:
            report = daily_backups.run(path, force=options.now)
        else:
            report = daily_backups.status(path)
        _print_report({"enabled": daily_backups.enabled(), **report})
    except (OSError, RuntimeError, sqlite3.Error, ValueError) as error:
        raise SystemExit(f"backup: {error}") from error


def _setup_main(options: argparse.Namespace) -> None:
    # The reading is what `--apply` runs, rather than a fresh one: a second
    # inspection could propose a different set from the one just shown.
    reading = setup.inspect()
    applied = setup.apply(reading) if options.apply else None
    if options.json:
        print(json.dumps({**reading, "applied": applied}, ensure_ascii=False, indent=1))
    else:
        print(setup.render(reading, applied))
    if reading["status"] == "fail" and not options.apply:
        raise SystemExit(1)


def _config_main(options: argparse.Namespace) -> None:
    # The effective values come from the modules that own them rather than
    # from a second copy here: a configuration report that computed its own
    # store path would be exactly the disagreement it exists to find.
    reading = configuration.report(
        {
            "store": db_path(),
            "document_roots": os.pathsep.join(documents.doc_roots()),
            **{
                key: os.pathsep.join(usage_targets.configured_roots(key))
                for key in (usage_targets.CLAUDE_ROOT, usage_targets.CODEX_ROOT)
            },
            # Planning owns the `agent` fallback, so the name in use comes from it.
            "author": planning_model.actor(configuration.configured("author")),
        }
    )
    print(
        json.dumps(reading, ensure_ascii=False, indent=1)
        if options.json
        else configuration.render(reading)
    )


def _doctor_main(options: argparse.Namespace) -> None:
    report = doctor.diagnose(port=options.port, probe=not options.no_probe)
    print(
        json.dumps(report, ensure_ascii=False, indent=1) if options.json else doctor.render(report)
    )
    # The exit code is the summary a script reads. A warning is not a
    # failure: an unconfigured optional source is a normal installation.
    if report["status"] == "fail":
        raise SystemExit(1)


def _scopes_main(options: argparse.Namespace) -> None:
    try:
        listing = federated_spaces()
    except scopes.ScopeError as error:
        raise SystemExit(f"scopes: {error}") from error
    if options.json:
        print(json.dumps(listing, ensure_ascii=False, indent=1))
    else:
        for scope in listing["scopes"]:
            mark = "primary" if scope["primary"] else "attached"
            if scope["available"]:
                state = "ok"
            elif scope["reason"] in ("store_ambiguous", "store_replaced"):
                state = f"SET ASIDE: {scope['detail']}"
            else:
                state = f"UNAVAILABLE: {scope['detail']}"
            print(f"{scope['name']:<16} {mark:<9} {state}  {scope['path']}")
        for space in listing["planning_spaces"]:
            print(
                f"  {space['scope']}#{space['key']}: {space['work_items']} items,"
                f" {space['open']} open, {space['active']} active"
            )


def _transcripts_main(options: argparse.Namespace) -> None:
    with contextlib.closing(connect()) as conn:
        try:
            purged = transcripts.purge_on_request(
                conn, sessions=options.session, before=options.before, dry_run=options.dry_run
            )
        except ValueError as error:
            raise SystemExit(f"transcripts purge: {error}") from error
    print(transcripts.render_purge(purged))


def main(argv: list[str] | None = None) -> None:
    """Route one command line. `argv` defaults to this process's, as usual.

    Named rather than read straight from `sys.argv` so the surface can be
    driven by a test: every command below reached production through a
    subprocess and nothing else, which is why the module had no coverage at all
    while its behavior was assumed.
    """
    launcher_queries.write_utf8()
    parser = _parser()
    options = parser.parse_args(argv)
    match options.command:
        case "serve" if options.on_demand:
            sys.exit(
                on_demand.run(
                    options.port,
                    development_origin=options.development_origin,
                    collect=options.collect,
                )
            )
        case "serve":
            serve_main(options.port, development_origin=options.development_origin)
        case "capabilities":
            capabilities_main()
        case "status":
            status_main(options.launcher_directory)
        case "launcher":
            _launcher_main(parser, options)
        case "skill":
            _skill_main(parser, options)
        case "git-hook":
            _git_hook_main(parser, options)
        case "runtime":
            runtime_main()
        case "projects":
            _projects_main(options)
        case "backup":
            _backup_main(options)
        case "export":
            _export_main(options)
        case "setup":
            _setup_main(options)
        case "config":
            _config_main(options)
        case "doctor":
            _doctor_main(options)
        case "adapter":
            _adapter_command(options)
        case "migrate":
            if options.into and not options.dry_run:
                parser.error("--into names where a dry run makes its copy; add --dry-run")
            if options.stop_servers and options.dry_run:
                parser.error("--stop-servers is for the store itself; a dry run only reads it")
            migrate_main(
                options.target,
                dry_run=options.dry_run,
                into=options.into,
                item_projects=options.item_projects,
                stop_servers=options.stop_servers,
            )
        case "summary":
            summary_main(options.space)
        case "item":
            _item_main(options.references, options.parts)
        case "triage":
            if options.triage_command == "check":
                _triage_check_main(options.space, options.file)
            else:
                _triage_export_main(options.space)
        case "signal":
            signal_main(options.item, options.name, options.note)
        case launcher.WATCH_RUNNER_COMMAND:
            _watch_runner_main(options)
        case "released":
            _released_main(options)
        case "scopes":
            _scopes_main(options)
        case "attach":
            try:
                attached = scopes.attach(db_path(), options.name, options.path, options.label)
            except scopes.ScopeError as error:
                raise SystemExit(f"attach: {error}") from error
            print(json.dumps([item["name"] for item in attached]))
        case "detach":
            try:
                remaining = scopes.detach(db_path(), options.name)
            except scopes.ScopeError as error:
                raise SystemExit(f"detach: {error}") from error
            print(json.dumps([item["name"] for item in remaining]))
        case "transcripts":
            _transcripts_main(options)
        case "usage":
            _usage_main(parser, options)
        case "quota":
            _quota_import_main(options)
        case "mcp" if options.read_space is not None:
            from .mcp_surface import read_space_main

            read_space_main(options.read_space)
        case "mcp" if options.via_tunnel:
            mcp_main(via_tunnel=True)
        case "mcp" | None:
            mcp_main()


if __name__ == "__main__":
    main()
