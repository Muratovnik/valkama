"""`valkama hook <client> <event>`: the command a client hook runs.

It reads one hook input from stdin. A lifecycle event is written into the
store, or spooled when the store cannot take it. `claude pre-tool-use` leaves
the pair of one Valkama tool call beside the store (`pairs`), where the server
handling that call reads its session, and prints nothing: it neither changes the
call nor decides its permission, and never opens the store. `post-tool-use`,
`user-prompt-submit` and `stop` may also answer with a notice of what a person
did on the work this session holds, and `claude watch` is the background hook
that wakes an idle session with that notice (`notify`). `claude launch-check` runs before
the Agent tool and may deny a launch whose worker could not take its task
(`launch_check`). A `session-start` after
a resume or a compaction may answer with a note of the work the session holds
(`held_note`). Before anything else, `post-tool-use` and Claude Code's
`post-tool-use-failure` take into the store the commit records the Git hook left
for their session (`commit_records`, `planning.commits`). After them, a Claude Code
tool call that ends its agent's wait for a person records a `resume` (`turns`), and a
shell call that was one check leaves its receipt (`check_runs`). Those are the ways a
tool hook writes the store, each only when there is something to
record: otherwise a tool call reads one row.

The hooks exit 0 and print only the notice, the note, the denial of a launch or the
decision to discard an obsolete wake before it reaches the Codex model. A hook that failed its client
because Valkama is down would make Valkama the thing that breaks a session, and
Claude adds `SessionStart` stdout to the model's context, so a stray line there
is a prompt injection. A diagnostic goes to stderr. The one other exit status
is the watcher's 2, which is how Claude Code's `asyncRewake` is told to wake.

`valkama.py` dispatches here before it imports the command line, so a hook
loads neither the MCP nor the HTTP surface. No module is imported here at module
level: `post-tool-use` runs on every tool call, and the notice path loads only
`notify`. The note loads the planning modules, and only for a start it answers.
The lifecycle path imports the store module for the store's path and
schema version; the call pair takes the path from `notify.settings`, as the
status line command does, and does not.
"""

from __future__ import annotations

import sys

from . import note

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Callable
    from typing import BinaryIO

    from . import normalize, place

#: The most stdin a hook reads. A Valkama call's arguments are far below it;
#: anything larger is not an input this command was written for.
MAX_INPUT_BYTES = 1024 * 1024

USAGE = "usage: valkama hook <claude|codex> <event>"

#: The call pair's event, and the clients it is for. Codex carries the session
#: in every call's `_meta`, so it needs no pair.
IDENTITY_EVENT = "pre-tool-use"
IDENTITY_CLIENTS = frozenset({"claude"})
#: `launch_check.EVENT`, which another event does not load.
LAUNCH_EVENT = "launch-check"
#: `normalize.AGENT_TOOLS`, which a hook on any other tool does not load.
_AGENT_TOOLS = frozenset({"Agent", "Task"})
#: The tools whose call may be a check (`check_runs`), which another tool does not load.
_SHELL_TOOLS = frozenset({"Bash", "PowerShell", "exec_command", "functions.exec_command"})
#: The one event that reads where its session is open, ancestors included.
SESSION_START = "session-start"
#: The event whose prompt can be a question, which only the session's transcript tells.
NOTIFICATION = "notification"
#: The events after a shell call, which take the commit records the Git hook left
#: for their session (`commit_records`). Claude Code runs `PostToolUse` only after a
#: call that succeeded, and `PostToolUseFailure` after one that did not; Codex runs
#: its `PostToolUse` after either.
FAILURE_EVENT = "post-tool-use-failure"
#: How Claude Code names it in an answer that adds to the model's context.
FAILURE_HOOK_EVENT = "PostToolUseFailure"
COMMIT_EVENTS = {
    "claude": frozenset({"post-tool-use", FAILURE_EVENT}),
    "codex": frozenset({"post-tool-use"}),
}
#: The Claude Code events after a tool call, which end a wait for a person (`turns`).
RESUME_EVENTS = frozenset({"post-tool-use", FAILURE_EVENT})


def main(
    argv: list[str] | None = None,
    stdin: BinaryIO | None = None,
    stdout: BinaryIO | None = None,
) -> int:
    """Run one hook and return its exit status: 0, or the watcher's 2 to wake. A watcher
    another one started tells that one more by its own (`handover`)."""

    arguments = sys.argv[2:] if argv is None else argv
    try:
        status = _run(
            arguments,
            stdin if stdin is not None else sys.stdin.buffer,
            stdout if stdout is not None else sys.stdout.buffer,
        )
    # A hook never fails its client: whatever went wrong is reported where the
    # client does not read it, and the session goes on.
    except Exception as error:  # noqa: BLE001
        note(f"{type(error).__name__}: {error}")
        return _failed(arguments)
    return status


def _failed(arguments: list[str]) -> int:
    """0, but to the watcher that started this one, which goes on itself (`handover`)."""

    if arguments != ["claude", "watch"]:
        return 0
    import os

    from . import handover

    return handover.FAILED if handover.carried(os.environ) else 0


def _run(arguments: list[str], stdin: BinaryIO, stdout: BinaryIO) -> int:
    if len(arguments) == 4 and arguments[:2] == ["codex", "watch"]:
        from . import codex_wake

        codex_wake.watch(arguments[2], arguments[3])
        return 0
    if len(arguments) != 2:
        note(USAGE)
        return 0
    client, event = arguments
    raw = stdin.read(MAX_INPUT_BYTES + 1)
    if event == IDENTITY_EVENT and client in IDENTITY_CLIENTS:
        _identity(raw)
        return 0
    from . import notify

    if event == notify.WATCH_EVENT and client == "claude":
        payload = notify.parse(raw) if len(raw) <= MAX_INPUT_BYTES else None
        return notify.watch(payload) if payload is not None else 0
    payload = notify.parse(raw) if len(raw) <= MAX_INPUT_BYTES else None
    if event == LAUNCH_EVENT and client == "claude":
        if payload is not None and payload.get("tool_name") in _AGENT_TOOLS:
            from . import launch_check

            _write(stdout, launch_check.answer(payload))
        return 0
    # Each stage stands alone: a notice that failed must not cost the lifecycle
    # event, and a session end must stop its watcher whatever the store says.
    if event == "session-end" and payload is not None and client == "claude":
        _stage(notify.session_ended, payload)
    if (
        client == "codex"
        and payload is not None
        and event in ("user-prompt-submit", "stop", "session-end")
    ):
        from . import codex_wake

        _stage(codex_wake.lifecycle, event, payload)
    if event == SESSION_START:
        _session_start(client, payload, stdout)
        return 0
    lines = None
    if event in COMMIT_EVENTS.get(client, frozenset()) and payload is not None:
        lines = _stage(_commits, client, payload)
        if payload.get("tool_name") in _SHELL_TOOLS:
            from . import check_runs

            checked = _stage(check_runs.record, client, event, payload)
            lines = "\n".join(line for line in (lines, checked) if line) or None
    if event in RESUME_EVENTS and client == "claude" and payload is not None:
        _stage(_resume, event, payload)
    if event == FAILURE_EVENT:
        # The commit lines alone: a failed call is no point a notice is delivered at.
        if lines:
            _write(stdout, notify.output(FAILURE_HOOK_EVENT, lines))
        return 0  # a failed tool call is no lifecycle event of its own
    delivery = notify.DELIVERY_EVENTS.get(client, {}).get(event)
    if delivery is not None and payload is not None:
        shown: list[tuple[str, str, dict]] = []
        delivered_to: list[tuple[str, str, str | None]] = []
        wake = None
        if client == "codex" and event == "user-prompt-submit":
            from . import codex_wake

            if codex_wake.is_wake(payload.get("prompt")):
                wake = _stage(codex_wake.pending_wake, payload)
                if wake is None:
                    return 0
                reason = _stage(codex_wake.obsolete_question, wake)
                if reason is not None:
                    import json

                    _stage(codex_wake.discard_wake, payload, wake)
                    _write(stdout, json.dumps({"decision": "block", "reason": reason}).encode())
                    return 0
        answer = _stage(
            notify.deliver,
            client,
            event,
            payload,
            None,
            lines or "",
            shown,
            wake.address if wake else None,
            delivered_to,
        )
        if answer is None and lines:
            answer = notify.output(delivery, lines)  # the notice failed; the lines still go
        _write(stdout, answer)
        if delivered_to:
            from . import receipts

            store, session, agent = delivered_to[0]
            _stage(receipts.record, store, client, session, agent, shown, "hook_output")
        if client == "codex" and answer is not None and shown:
            from . import codex_wake

            _stage(codex_wake.delivered, event, payload, shown, wake)
    if event == "post-tool-use" and (
        client != "claude" or payload is None or payload.get("tool_name") not in _AGENT_TOOLS
    ):
        return 0  # only the Agent tool's answer is a lifecycle event
    _lifecycle(client, event, payload)
    return 0


def _session_start(client: str, payload: dict | None, stdout: BinaryIO) -> None:
    """Record the start, then answer it with the note of the work the session holds.

    The start goes first because a resume is how an ended session comes back.
    Every normal exit ends the session, and the leases of an ended session read
    `stale`, so a note read before the start is recorded would tell the resumed
    session it holds nothing. Recorded, the start makes the session active, and
    the note reads its holds as any read after the start does. A start the store
    cannot take now waits in the spool and does not count yet.
    """

    from . import notify

    _stage(_lifecycle, client, SESSION_START, payload)
    if client in notify.DELIVERY_EVENTS and payload is not None:
        from . import held_note

        _write(stdout, _stage(held_note.answer, payload))


def _write(stdout: BinaryIO, answer: bytes | None) -> None:
    if answer is not None:
        stdout.write(answer)
        stdout.flush()


def _stage[T](action: Callable[..., T], *arguments: object) -> T | None:
    """One stage of a hook; a failure is reported on stderr and the next stage runs."""

    try:
        return action(*arguments)
    except Exception as error:  # noqa: BLE001 -- a hook never fails its client
        note(f"{type(error).__name__}: {error}")
        return None


def _commits(client: str, payload: dict) -> str | None:
    """Take this call's commit records into the store; the lines about them, or None.

    With no record of its session the hook stays what it was, a reader: the store
    is not opened here at all. With one, it opens the store for writing for one
    transaction, and deletes the files that transaction is through with once it
    commits. A store that is busy or cannot be opened leaves every record where it
    is, for the next hook of the session, and the answer says nothing of them. A
    commit of a subagent that holds no task is left to the session's conversation.
    """

    import time

    from . import commit_records, notify

    store_path = notify.settings()[0]
    if store_path is None:
        return None  # the store is protected in this environment
    now_ns = time.time_ns()
    records = commit_records.taken(client, payload, store_path, notify.loads, now_ns)
    if not records:
        return None
    import _sqlite3

    from .. import store
    from ..planning import calls, commits
    from ..sqlite_snapshot import immediate_write
    from . import light

    try:
        conn = light.open_light(store_path, store.STORE_SCHEMA_VERSION)
    except light.UnwritableError:
        return None
    conn.row_factory = _sqlite3.Row  # the planning reads take rows by name
    agent = payload.get("agent_id")
    hook = commits.Hook(
        client=client,
        session_id=str(payload["session_id"]),
        agent_id=agent if isinstance(agent, str) and agent else None,
        now=commit_records.timestamp(now_ns),
    )
    try:
        with immediate_write(conn):
            with calls.bind(calls.valkama(), commits.HOOK_TOOL):
                taken = commits.take(conn, records, hook)
    except _sqlite3.Error:
        return None  # busy past the light open's wait: the records wait for the next hook
    finally:
        conn.close()
    for path in taken.done:
        commit_records.remove(path)
    for path, record, maker in taken.left:
        commit_records.leave(path, record, maker)
    return taken.answer or None


def _identity(raw: bytes) -> None:
    """Leave the pair of this call for the server; print nothing, decide nothing."""

    import json
    import os

    from . import normalize, notify, pairs, place

    payload = normalize.parse_input(raw) if len(raw) <= MAX_INPUT_BYTES else None
    if payload is None:
        return
    # The variables alone: a tool call reads no process snapshot.
    opened_in = place.classify("claude", place.whitelisted(os.environ)).opened_in
    pair = normalize.call_pair(payload, opened_in=opened_in)
    if pair is None:
        return
    store_path = notify.settings()[0]
    if store_path is None:
        return  # the store is protected in this environment
    content = json.dumps(pair, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if pairs.write(store_path, pair["tool_use_id"], content) is None:
        note("no pair left for this call: no store directory, or an id no file can carry")


def _place(client: str) -> place.Place:
    """Where this session start finds its session open.

    The process snapshot is read here only: a session start is when a session
    opens in a client, and the one event that may say where it now is. A
    snapshot that fails costs the host product, never the event.
    """

    import os

    from . import place

    ancestors = _stage(place.ancestors) or ()
    return place.classify(client, place.whitelisted(os.environ), ancestors)


def _question(payload: dict) -> bool:
    """Whether a permission notice reports a question; a read that fails costs only that word."""

    from . import asked

    return bool(_stage(asked.question, payload))


def _shape(client: str, event: str, payload: dict) -> None:
    """Leave word of the fields an accepted input lacks or adds, for the doctor."""

    from . import shape

    differing = shape.of_input(client, event, payload)
    if differing:
        from . import input_diagnostics

        input_diagnostics.remember_shape(client, event, differing)


def _lifecycle(client: str, event: str, payload: dict | None) -> None:
    import time
    import uuid

    from . import normalize

    supported = event in normalize.CLIENT_EVENTS.get(client, frozenset())
    if not supported:
        note(f"no {event!r} event for {client!r}; {USAGE}")
    if client not in normalize.CLIENT_EVENTS:
        return
    if supported and payload is not None:
        occurred_ns = time.time_ns()
        record = normalize.lifecycle_event(
            client,
            event,
            payload,
            event_uid=str(uuid.uuid4()),
            occurred_at=normalize.timestamp(occurred_ns),
            place=_place(client) if event == SESSION_START else None,
            question=event == NOTIFICATION and _question(payload),
        )
        if record is not None:
            _deliver(record, occurred_ns)
            _stage(_shape, client, event, payload)
            return
    from . import input_diagnostics

    reason = input_diagnostics.issue(client, event, payload)
    if reason is not None:
        _stage(input_diagnostics.remember, client, event, reason)


def _resume(event: str, payload: dict) -> None:
    """Record that this tool call ended its agent's wait for a person, when it did.

    One indexed read of the store, read-only, on every call; a write only after a
    notice that waits, which the next call then no longer finds as the last event.
    The write reads the wait again under the store's lock (`ingest.record`), so a
    parallel call that read the same wait adds no second resume.
    """

    import _sqlite3

    from . import notify, turns

    store_path = notify.settings()[0]
    if store_path is None:
        return  # the store is protected in this environment
    conn = notify.connect(store_path)
    if conn is None:
        return
    try:
        waiting = turns.waits(conn, payload.get("session_id"), payload.get("agent_id"))
    except _sqlite3.Error:
        return  # an older store, or one busy past the read's wait: nothing to end now
    finally:
        conn.close()
    if not waiting:
        return
    import time
    import uuid

    from . import normalize

    occurred_ns = time.time_ns()
    record = normalize.resume_event(
        event,
        payload,
        event_uid=str(uuid.uuid4()),
        occurred_at=normalize.timestamp(occurred_ns),
    )
    if record is not None:
        _deliver(record, occurred_ns)


def _deliver(record: normalize.HookEvent, occurred_ns: int) -> None:
    """Write one event into the store, or spool it."""

    import time

    # Only here: the call pair and the notice must not load the store.
    from .. import store
    from . import ingest, normalize

    ingest.deliver(
        record,
        store_path=store.db_path(),
        schema_version=store.STORE_SCHEMA_VERSION,
        occurred_ns=occurred_ns,
        now=normalize.timestamp(time.time_ns()),
    )
