"""Recognize completed check commands in a native shell hook; discard their output."""

from __future__ import annotations

import contextlib
import json
import os
import re
import sqlite3

# Only complete, foreground test invocations. Shell expressions, arbitrary commands and flags
# that print help, list tests, persist secrets or change the exit status never qualify.
_COMMAND = re.compile(
    r"(?:python(?:3(?:\.\d+)?)? -m unittest(?: (?:discover|-v|-q|[A-Za-z0-9_][\w./:.-]*))*"
    r"|(?:python(?:3)? -m )?pytest(?: (?:-q|-v|-x|[A-Za-z0-9_][\w./:.-]*))*"
    r"|npm (?:test|run (?:test|typecheck|lint))|cargo test|go test(?: [.\w][.\w/-]*)*)"
)
_CODEX_STATUS = re.compile(
    r"\AChunk ID: [a-zA-Z0-9_-]+\nWall time: [\d.]+ seconds\nProcess exited with code (-?\d+)\n"
    r"(?:Original token count: \d+\n)?(?:Final output|Output):(?:\n|\Z)"
)


def observed(client: str, event: str, payload: dict) -> tuple[str, str, int | None, bool] | None:
    name = payload.get("tool_name")
    args = payload.get("tool_input")
    if name not in ("Bash", "exec_command", "functions.exec_command") or not isinstance(args, dict):
        return None
    command = args.get("command" if name == "Bash" else "cmd")
    cwd = args.get("workdir") or payload.get("cwd")
    if not isinstance(command, str) or len(command) > 400 or not _COMMAND.fullmatch(command):
        return None
    if not isinstance(cwd, str) or not os.path.isabs(cwd) or args.get("run_in_background"):
        return None
    response = payload.get("tool_response")
    code = None
    failed = event == "post-tool-use-failure"
    if isinstance(response, dict):
        if response.get("session_id") or response.get("backgroundTaskId"):
            return None
        raw = response.get("exit_code", response.get("exitCode"))
        code = raw if type(raw) is int and -65535 <= raw <= 65535 else None
        failed |= response.get("interrupted") is True
    elif client == "codex" and isinstance(response, str):
        matched = _CODEX_STATUS.match(response)
        if matched and len(matched[1]) <= 5:
            code = int(matched[1])
    return command, cwd, code, failed


def _owner(conn: sqlite3.Connection, root: str, session: str, agent: str) -> tuple | None:
    from ..planning import calls, check_receipts, held, item_projects, leases, model, participation

    found = []
    settings = participation.load(conn)
    for row in held.held_by_holder(conn, session, agent or None, settings=settings):
        steps = model.checklist(row["checklist"])
        holds = [leases.lease(conn, row, settings=settings)]
        holds.extend(
            leases.of_step(conn, row, step["claimed_by"], settings=settings)
            for step in steps
            if not step["done"]
            and step["claimed_by"]
            and calls.holder_ids(step["claimed_by"])
            == (calls.label_id(session), calls.label_id(agent) if agent else None)
        )
        if not any(
            h and h.state == leases.LIVE and h.session_id == session and (h.agent_id or "") == agent
            for h in holds
        ):
            continue
        for project in item_projects.project_roots(conn, row["work_item_id"]):
            if project["status"] != "mapped":
                continue
            if not check_receipts.registered_tree(project["root"], root):
                continue
            found.append(
                (
                    row["work_item_id"],
                    row["revision"],
                    project["project_id"],
                    json.dumps({step["id"]: step["text"] for step in steps}),
                )
            )
    return found[0] if len(found) == 1 else None


def record(client: str, event: str, payload: dict) -> None:
    run = observed(client, event, payload)
    if run is None:
        return
    session = payload.get("session_id")
    agent = payload.get("agent_id", "") or ""
    call = payload.get("tool_use_id")
    if not all(isinstance(value, str) and len(value) <= 128 for value in (session, agent, call)):
        return
    if not session or not call:
        return
    from .. import store
    from ..planning import check_receipts
    from ..sqlite_snapshot import immediate_write
    from . import light, notify

    path = notify.settings()[0]
    if path is None:
        return
    command, cwd, code, failed = run
    root = check_receipts.repository(cwd)
    with contextlib.closing(light.open_light(path, store.STORE_SCHEMA_VERSION)) as conn:
        conn.row_factory = sqlite3.Row
        owner = _owner(conn, root, session, agent)
        if owner is None:
            return
        head, digest, dirty = check_receipts.snapshot(root)
        with immediate_write(conn):
            if _owner(conn, root, session, agent) != owner:
                return
            item, revision, project, conditions = owner

            conn.execute(
                "INSERT INTO work_item_check_receipts(work_item_id,client,session_id,agent_id,"
                "tool_use_id,project_id,worktree,command,exit_code,failed,revision,head,fingerprint,"
                "dirty_paths,conditions) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(client,session_id,agent_id,tool_use_id) DO NOTHING",
                (
                    item,
                    client,
                    session,
                    agent,
                    call,
                    project,
                    root,
                    command,
                    code,
                    failed,
                    revision,
                    head,
                    digest,
                    json.dumps(dirty),
                    conditions,
                ),
            )
