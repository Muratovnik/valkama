"""Record the checks a shell hook reports: which one ran, on what tree, and its outcome.

What is a check is `check_command`'s to say. The outcome is the client's:

- Claude Code runs `PostToolUse` after a shell call that succeeded and
  `PostToolUseFailure` after one that did not. A non-zero exit is a failure for it,
  except the exit 1 of a few searches and comparisons, and none of those is a check.
  So the event says the outcome, and the failure's first line gives the code.
- Codex runs `PostToolUse` after either and passes the output alone. Its exit code is in
  the session journal, which may be written after this hook runs, so what is not there
  yet is read again after the session's next check and when a condition is ticked with
  the receipt (`planning.check_receipts`).

Anything else leaves the outcome unknown, and an unknown outcome backs no condition.
Output is never read for an outcome or kept.
"""

from __future__ import annotations

import os

from . import check_command

TYPE_CHECKING = False
if TYPE_CHECKING:
    import sqlite3

#: What a heavy-process gate exits with when it had no room: the check never started.
_NOT_STARTED = 75
#: The longest command the card takes.
_MAX_COMMAND = 400
#: Said by Claude Code of a call whose exit status it did not take at its word.
_QUALIFIED = ("exitMeaning", "hiddenRunFailure", "returnCodeInterpretation", "timedOutAfterMs")


def observed(
    client: str, event: str, payload: dict
) -> tuple[list[str], str, int | None, bool] | None:
    """The check a shell call ran: its words, place, exit code when known, and if it failed."""

    args = payload.get("tool_input")
    if not isinstance(args, dict) or args.get("run_in_background"):
        return None
    command = args.get("command", args.get("cmd"))
    cwd = args.get("workdir") or payload.get("cwd")
    if not isinstance(command, str) or not isinstance(cwd, str) or not os.path.isabs(cwd):
        return None
    response = payload.get("tool_response")
    if isinstance(response, dict) and (
        response.get("session_id") or response.get("backgroundTaskId")
    ):
        return None
    found = check_command.recognise(
        command,
        cwd,
        # Codex names its shell tool `Bash` whatever the shell is.
        powershell=payload.get("tool_name") == "PowerShell"
        or (client == "codex" and os.name == "nt"),
        # A `cd` in the main conversation of Claude Code moves the `cwd` of its hooks.
        moved=client == "claude" and not payload.get("agent_id"),
    )
    if found is None:
        return None
    code, failed = _outcome(client, event, payload, response)
    return None if code == _NOT_STARTED else (*found, code, failed)


def _outcome(client: str, event: str, payload: dict, response: object) -> tuple[int | None, bool]:
    if client == "claude":
        # The hooks of managed settings get a failed call here too, its error as the text.
        error = payload.get("error") if event == "post-tool-use-failure" else response
        if event == "post-tool-use-failure" or isinstance(error, str):
            first = error.partition("\n")[0] if isinstance(error, str) else ""
            digits = first.removeprefix("Exit code ")
            known = digits != first and digits.isdecimal() and len(digits) <= 5
            return int(digits) if known else None, True
        if not isinstance(response, dict):
            return None, False
        if response.get("interrupted") is not False:
            return None, response.get("interrupted") is True
        return None if any(response.get(key) for key in _QUALIFIED) else 0, False
    if not isinstance(response, dict):
        return None, False
    raw = response.get("exit_code", response.get("exitCode"))
    code = raw if type(raw) is int and -65535 <= raw <= 65535 else None
    return code, response.get("interrupted") is True


def _shown(words: list[str], cwd: str, root: str) -> str | None:
    """The command as the card shows it, or None when it checks something outside `root`."""

    for word in words[1:]:
        for path in {word, word.partition("=")[2]}:
            parts = path.replace("\\", "/").split("/")
            if ".." in parts or parts[0].endswith(":") or (path[:1] == "/" and len(path) > 1):
                if not _inside(check_command.place(cwd, path), root):
                    return None
    line = " ".join(f'"{word}"' if " " in word or not word else word for word in words)
    below = os.path.relpath(os.path.realpath(cwd), root).replace("\\", "/")
    line = line if below == "." else f"cd {below} && {line}"
    return line if len(line) <= _MAX_COMMAND else None


def _inside(path: str, root: str) -> bool:
    try:
        common = os.path.commonpath((os.path.realpath(path), root))
        return os.path.normcase(common) == os.path.normcase(root)
    except ValueError:
        return False  # another drive


def _owner(conn: sqlite3.Connection, root: str, session: str, agent: str) -> tuple | None:
    import json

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


def record(client: str, event: str, payload: dict) -> str | None:
    """Keep the check this call ran for the item its session holds; what to tell the agent.

    The line comes once, from the call that wrote the receipt, and never for a failure,
    which the agent sees in the call itself.
    """

    run = observed(client, event, payload)
    if run is None:
        return None
    session = payload.get("session_id")
    agent = payload.get("agent_id", "") or ""
    call = payload.get("tool_use_id")
    if not all(isinstance(value, str) and len(value) <= 128 for value in (session, agent, call)):
        return None
    if not session or not call:
        return None

    import contextlib
    import json
    import sqlite3
    import subprocess

    from .. import store
    from ..planning import check_receipts, deferral
    from ..sqlite_snapshot import immediate_write
    from . import light, notify

    path = notify.settings()[0]
    if path is None:
        return None
    words, cwd, code, failed = run
    try:
        root = check_receipts.repository(cwd)
    except OSError, ValueError, subprocess.SubprocessError:
        return None  # no working tree to say the check was about
    command = _shown(words, cwd, root)
    if command is None:
        return None
    with contextlib.closing(light.open_light(path, store.STORE_SCHEMA_VERSION)) as conn:
        conn.row_factory = sqlite3.Row
        owner = _owner(conn, root, session, agent)
        if owner is None:
            return None
        head, digest, dirty = check_receipts.snapshot(root)
        late: dict[str, int] = {}
        if client == "codex" and code is None and not failed:
            late = check_receipts.late_outcomes(conn, session, agent, call)
            code = late.pop(call, None)
            if code == _NOT_STARTED:
                return None
        with immediate_write(conn):
            if _owner(conn, root, session, agent) != owner:
                return None
            item, revision, project, conditions = owner
            check_receipts.settle(conn, session, agent, late)
            written = conn.execute(
                "INSERT INTO work_item_check_receipts(work_item_id,client,session_id,agent_id,"
                "tool_use_id,project_id,worktree,command,exit_code,failed,revision,head,fingerprint,"
                "dirty_paths,conditions) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(client,session_id,agent_id,tool_use_id) DO NOTHING RETURNING id",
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
            ).fetchone()
        if written is None or failed or code:
            return None
        said = (
            f"Valkama recorded your check on {deferral.reference(conn, item)}: receipt {written[0]}"
        )
    evidence = f'evidence {{"receipt": {written[0]}}}'
    if not digest:
        return f"{said}. It backs no condition: the working tree could not be read whole."
    if code == 0:
        return f"{said}, passed. Tick a condition it proves with {evidence}."
    if client == "codex":
        return f"{said}. Its outcome is read when you tick a condition with {evidence}."
    return f"{said}, outcome unknown. It backs no condition."
