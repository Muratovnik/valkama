"""What a launch owes the work item it runs.

The runner owns process shape and nothing else: it can spawn a client, say a
process ended and with which exit code, but not what any of that means for the
work. This module is the other half — it claims the item before the process
exists, starts it, records the session that carries the attempt, and when the
process ends pays out a session status, a note, and a transition the workflow is
allowed to refuse.

The attempt itself is now a row, written before the process exists. That order
is the point: a client that mints its own session identity announces it only
once it has started speaking, so an execution created afterwards could be
matched to its session by nothing better than time. Created first, the identity
travels into the child in its environment and is read back out.

A resume still reads the exact client session the previous launch linked to its
attempt rather than searching for one that looks related; correlating an attempt
to a task by anything less exact stays forbidden.
"""

from __future__ import annotations

import contextlib
import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime

from .. import runner, sessions
from ..planning import calls as planning_calls
from ..planning import deferral as planning_deferral
from ..planning import item_projects
from ..planning import model as planning_model
from ..planning import service as planning_service
from ..sessions import op_ingest_session_event
from ..sqlite_snapshot import immediate_write, savepoint
from . import results
from . import service as execution_service
from .drivers import capabilities_for


def launch_work_item(conn: sqlite3.Connection, payload: dict) -> dict:
    """Start a work item on an agent: claim it, spawn the client, record it.

    The claim is taken in the store before the process exists, so a launch
    cannot hand the same item to two agents even when two people press the
    button at the same moment.
    """

    packet = runner.validate_packet(payload)
    space_key, number = planning_model.parse_human_id(payload.get("work_item"))
    reference = planning_model.human_id(space_key, number)
    runner.client_binary(packet.client, environment=packet.environment)
    launcher = runner.RUNNER
    with launcher.reserve(reference) as reservation:
        return _launch_reserved(conn, payload, reference, space_key, packet, launcher, reservation)


def _launch_reserved(
    conn: sqlite3.Connection,
    payload: dict,
    reference: str,
    space_key: str,
    packet: runner.LaunchPacket,
    launcher: runner.Runner,
    reservation: object,
) -> dict:
    """Persist and spawn while this process owns the item reservation."""

    actor = f"{packet.client}:{packet.role}"

    # The attempt exists before the process does: evidence about a launch has to
    # be taken from before the launch. The claim, move and attempt must commit
    # together, so an attempt-insert failure cannot strand an active item.
    execution_id = execution_service.new_execution_id()
    with immediate_write(conn):
        record = planning_service.get_work_item(conn, reference)
        # Nobody works a goal or a stage: it is refused before its state is read,
        # since an accepted open one shows none, with the refusal every claim gives.
        if record["kind"] in ("goal", "stage"):
            raise planning_model.container_unheld()
        resume_session_id = _resumable_session(conn, record, packet.client) if packet.resume else ""
        state_before = str(record["state"]["key"])
        # The claim as it stood, with the call that took it: a launch that never
        # started puts it back as it was, confirmed or not.
        claim_before = planning_service.claim_of(conn, reference)
        # Put off, the item stands on a condition the claim below takes away with the
        # move out; a launch that never started puts it back with the state.
        deferred_before = planning_service.deferral_of(conn, reference)
        assigned = runner.session_identity(packet, resume_session_id)
        launch_id = runner.new_launch_id()
        session = _LaunchSession.of(conn, packet, assigned or launch_id, own=bool(assigned))
        # The reservation proves no launch of this item runs here any more, so an
        # earlier launch's claim is this one's to take over, though its end awaits
        # the next reap and its session still reads live.
        earlier = (record.get("claim") or {}).get("source") == planning_calls.LAUNCH
        with session.proving():
            planning_service.claim_work_item(
                conn,
                reference,
                author=actor,
                force=packet.force or earlier,
                start_reason="launched",
            )
        session.open(conn)
        launched = planning_service.get_work_item(conn, reference)
        execution_service.open_execution(
            conn,
            execution_id=execution_id,
            work_item_id=str(record["work_item_id"]),
            project_id=_project_id(conn, str(record["work_item_id"])),
            packet=packet.as_dict(),
            adapter_lineage_id=capabilities_for(packet.client).adapter_lineage_id,
        )

    try:
        # The same rule applied to the checkout, which is why it is resolved
        # here and not left to the spawn: for a worktree environment the client
        # edits a sibling checkout, so a baseline read from `packet.repo` would
        # describe a directory nobody touches — and the reap measures the change
        # against the one that was edited. On a worktree's first launch the two
        # agree by accident; on a reused or diverged one they do not. Resolved,
        # then read, then handed to the runner so all three name one directory.
        # The roots beside it are read too, the ones this run passes the client:
        # an attempt may change only one of them.
        directory = runner.launch_directory(packet, reference)
        added = _added_roots(conn, str(record["work_item_id"]), packet)
        execution_service.record_baseline(
            conn, execution_id, execution_service.observe_baseline(directory[0], added)
        )
        conn.commit()
        started = launcher.launch(
            reference,
            payload,
            space_key,
            resume_session_id,
            execution_id=execution_id,
            correlation=_correlation(conn, execution_id, record),
            directory=directory,
            reservation=reservation,
            added_dirs=[root["root"] for root in added],
            session_id=assigned,
            launch_id=launch_id,
        )
    except Exception as error:
        # Baseline and correlation may fail outside LaunchError. Drop any
        # partial write before the guarded compensation takes its own lock.
        conn.rollback()
        _restore(
            conn,
            reference,
            state_before,
            claim_before,
            launched,
            actor,
            execution_id,
            error,
            session,
            deferred=deferred_before,
        )
        raise

    # From here the child exists and a client retry would repeat real work.
    # An unavailable store delays only the record, never the process itself.
    try:
        _record_start(conn, packet, started)
    except Exception as failure:  # noqa: BLE001 -- no failure here can unspawn a client
        launcher.set_start_pending(reference, launch_id, pending=True)
        started["warnings"].append(
            "client started; its start record is pending, do not launch again"
        )
        runner.warn_launch(
            f"could not record the start of launch {launch_id!r} on {reference}:"
            f" {type(failure).__name__}"
        )
    return started


def _record_start(
    conn: sqlite3.Connection,
    packet: runner.LaunchPacket,
    started: dict,
    *,
    recovering: bool = False,
) -> None:
    reference = started["reference"]
    session_identity = started["session_id"]
    execution_id = started["execution_id"]
    resume_session_id = started["resumed_from"]
    # The session's start and the attempt's link to it commit together. An earlier
    # attempt's end, which a resume's session may share, is recorded before this
    # launch's reservation, which the runner refuses until it is (`Runner.reserve`),
    # or after the reservation, when it reads that link in the transaction it writes
    # in (`_end_sessions`) and leaves the session be. Between the claim and this
    # start it would end the session and leave the claim abandoned to any caller.
    # A replay of an acknowledged start must roll back on a normal return.
    conn.execute("BEGIN IMMEDIATE")
    try:
        # The commit may have succeeded despite a lost reply. A late start
        # must neither replay a committed event nor reopen a settled attempt.
        row = conn.execute(
            "SELECT w.title FROM executions e JOIN work_items w USING(work_item_id)"
            " WHERE e.execution_id=? AND e.status='starting' AND e.ended_at IS NULL"
            " AND e.launch_id=''",
            (execution_id,),
        ).fetchone()
        if row is None:
            conn.rollback()
            return
        execution_service.mark_running(
            conn,
            execution_id,
            launch_id=started["launch_id"],
            cwd=started["cwd"],
            resumed_from=resume_session_id,
        )
        execution_service.link_session(
            conn,
            execution_id,
            session_identity,
            "resumed" if resume_session_id else "launched",
        )
        # The claim already opened the session. If its event or the card's
        # note fails again, preserve at least the exact link and running row.
        try:
            with savepoint(conn) if recovering else contextlib.nullcontext():
                _describe_start(conn, packet, started, str(row[0]))
        except Exception as failure:
            if not recovering:
                raise
            runner.warn_launch(
                f"incomplete start record for launch {started['launch_id']!r}"
                f" on {reference}: {type(failure).__name__}"
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def _describe_start(
    conn: sqlite3.Connection, packet: runner.LaunchPacket, started: dict, title: str
) -> None:
    actor = f"{packet.client}:{packet.role}"
    reference = started["reference"]
    session_identity = started["session_id"]
    resume_session_id = started["resumed_from"]
    op_ingest_session_event(
        conn,
        {
            "session_id": session_identity,
            "client": packet.client,
            "event": "session_start",
            "cwd": started["cwd"],
            "label": f"{reference} {title}"[:200],
            "work_item": reference,
            "detail": {
                "role": packet.role,
                "environment": packet.environment,
                "expected_effect": packet.expected_effect,
                "review_mode": packet.review_mode,
                "interface_version": packet.interface_version,
                "launch_id": started["launch_id"],
                "resumed_from": started["resumed_from"],
            },
        },
    )
    planning_service.attach_ref(
        conn,
        reference,
        "session",
        session_identity,
        label=f"{packet.client} {packet.role}",
        author=actor,
    )
    planning_service.comment_work_item(
        conn, reference, _start_note(packet, started, resume_session_id), author=actor
    )


def _store_busy(failure: Exception) -> bool:
    # Extended SQLite result codes carry their primary code in the low byte.
    return isinstance(failure, sqlite3.OperationalError) and (
        getattr(failure, "sqlite_errorcode", 0) & 0xFF
    ) in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)


def _recover_starts(conn: sqlite3.Connection) -> None:
    """The watcher retries only the transaction, before taking any endings.

    A store that still refuses the launch's own row leaves it held for the
    next pass. It was reported on the first failure. Other launches can end.
    """

    launcher = runner.RUNNER
    for packet, started in launcher.pending_starts():
        try:
            _record_start(conn, packet, started, recovering=True)
        except Exception as failure:  # noqa: BLE001 -- a rejected row belongs to one launch
            if _store_busy(failure):
                break  # one busy timeout per pass, not one per pending launch
        else:
            launcher.set_start_pending(started["reference"], started["launch_id"], pending=False)


def _added_roots(
    conn: sqlite3.Connection, work_item_id: str, packet: runner.LaunchPacket
) -> list[item_projects.AddedRoot]:
    """The roots this run passes its client beside the one it runs in
    (`item_projects.added_roots`): none on a run its driver takes none on, such
    as a Codex resume."""

    if not capabilities_for(packet.client).takes_added_dirs(resume=packet.resume):
        return []
    return item_projects.added_roots(conn, work_item_id)


def _project_id(conn: sqlite3.Connection, work_item_id: str) -> str:
    """The project of the root a launch from this item runs in, or an empty string
    when no project is chosen or known (`item_projects.launch_root`)."""

    return item_projects.launch_root(conn, work_item_id)["project_id"] or ""


def _correlation(conn: sqlite3.Connection, execution_id: str, record: dict) -> dict[str, str]:
    """The exact identities a spawned client should stamp on whatever it exports.

    Named in OpenTelemetry's resource-attribute form because that is where they
    go. There is no installation attribute: this build has no installation
    identity, and inventing one here would put a value in every exported trace
    that nothing else in the product could resolve.
    """

    return {
        "valkama.execution.id": execution_id,
        "valkama.project.id": _project_id(conn, str(record["work_item_id"])),
        "valkama.planning_space.id": str(record["planning_space_id"]),
        "valkama.work_item.id": str(record["work_item_id"]),
        "valkama.work_item.reference": str(record["reference"]),
    }


def stop_work_item(
    conn: sqlite3.Connection, reference: str, *, execution_id: str | None = None
) -> dict:
    """Stop a launch this platform owns; the item keeps its claim and history."""

    try:
        reference = planning_model.human_id(*planning_model.parse_human_id(reference))
    except planning_model.PlanningError as error:
        raise runner.LaunchError(str(error)) from error
    stopped = runner.RUNNER.stop(reference, execution_id=execution_id)
    if stopped.get("pending"):
        return stopped
    ending = stopped.pop("ending", None)
    if ending is not None:
        # Its process ended, before the stop came or under it, and the runner handed the
        # launch over. Recorded as the reap records it, so a result its client delivered
        # on its way out keeps its verdict, and an end without one is the stop's.
        if not _record_handed_over(conn, ending):
            stopped["pending"] = True
        return stopped
    if not stopped["stopped"]:
        # The process still runs, or its stop failed: the runner keeps it, so a second
        # stop can try again and the reap records its end. Nothing about the attempt
        # has ended.
        seen = (
            "stopping the launch's processes failed"
            if stopped.get("failed")
            else "the launch's process is still running"
        )
        planning_service.comment_work_item(
            conn,
            reference,
            f"stop not confirmed: {seen}; stop it again, or its ending is recorded when it exits",
            author="runner",
        )
        conn.commit()
    return stopped


def reap_launches(conn: sqlite3.Connection) -> list[dict]:
    """Record every launch that ended: its session status and a note on its item.

    A busy store holds back the untouched endings for the next pass. Errors
    specific to one launch must not cost any other launch its verdict. If the
    loop is interrupted, release only the endings it never reached.
    """

    _recover_starts(conn)
    waiting = iter(runner.RUNNER.reap())
    ended = []
    try:
        for item in waiting:
            if not _record_handed_over(conn, item):
                runner.RUNNER.defer_endings(list(waiting))
                break
            ended.append(item)
    finally:
        for item in waiting:
            runner.RUNNER.recorded(str(item["launch_id"]))
    return ended


def _record_handed_over(conn: sqlite3.Connection, item: dict) -> bool:
    """Retry a busy ending only if none of its effects survived.

    A lock before the first write leaves total_changes untouched. A busy
    commit instead leaves the single verdict transaction open for rollback.
    Once committed, even a lost reply must not replay the session events.
    """

    before = conn.total_changes
    deferred = False
    try:
        _record_ending(conn, item)
    except Exception as failure:  # noqa: BLE001 -- one item's failure is not the batch's
        uncommitted = conn.in_transaction or conn.total_changes == before
        conn.rollback()
        if uncommitted and _store_busy(failure):
            runner.RUNNER.defer_endings([item])
            deferred = True
        else:
            _warn_ending_failure(item, failure)
            if uncommitted:
                _close_after_failure(conn, item)
    finally:
        if not deferred:
            item.pop("_final_artifact", None)
            runner.RUNNER.recorded(str(item["launch_id"]))
    return not deferred


def _record_ending(conn: sqlite3.Connection, item: dict) -> None:
    """Commit a launch's verdict with the end of every session it still owns."""

    result = item["result"]
    stopped = result["outcome"] == results.STOPPED
    failed = result["outcome"] in results.FAILED_OUTCOMES
    execution_id = str(item.get("execution_id") or "")
    client = str(item["client"])
    if execution_id and "_final_artifact" not in item:
        # Measure Git once, before taking the write lock. A retry describes
        # this checkout, not whatever has changed in it by the next pass.
        base = _base_artifact(conn, execution_id)
        try:
            item["_final_artifact"] = execution_service.observe_outcome(str(item["cwd"]), base)
        except Exception as failure:  # noqa: BLE001 -- missing evidence cannot keep a session live
            _warn_ending_failure(item, failure)
            item["_final_artifact"] = None

    status = "error" if failed else result["outcome"]
    detail = None
    if stopped:
        status = "stopped"
    else:
        detail = {
            "exit_code": item["exit_code"],
            "launch_id": item["launch_id"],
            "outcome": result["outcome"],
            "expected_effect": result["expected_effect"],
            "structured": result["structured"],
        }

    # _record_handed_over checks in_transaction before rollback to distinguish
    # a blocked commit from a lost reply after the commit succeeded.
    conn.execute("BEGIN IMMEDIATE")
    _end_sessions(conn, item, client, status=status, detail=detail)
    _keep_announced_session(conn, item, client)
    recorded = False
    if execution_id:
        recorded = execution_service.close_execution(
            conn,
            execution_id,
            status=execution_service.status_for_outcome(result["outcome"]),
            outcome=result["outcome"],
            exit_code=item["exit_code"],
            result=result,
            final_artifact=item["_final_artifact"],
        )
    conn.commit()

    # A refused note cannot roll back a verdict or leave its own transaction
    # open. Work goes to review only when the agent asks the owner to check it.
    leftover = (
        "its client ended, but not every process it started was seen to end"
        if item.get("tree") is False
        else ""
    )
    if stopped:
        note = (
            "launch stopped from the platform; its process ended after the stop"
            f" (exit {item['exit_code']})" + (f"; {leftover}" if leftover else "")
        )
        if execution_id and not recorded:
            note += "; its attempt was already recorded and was left as it stood"
    else:
        note = _note(item, result, failed) + (f"\n{leftover}" if leftover else "")
    with conn:
        planning_service.comment_work_item(conn, str(item["reference"]), note, author="runner")


def _ended_sessions(item: dict) -> list[str]:
    """The sessions a launch's end ends, from what the runner handed over.

    The session the launch ran under from its start (`session_id`), whose end its
    claim's lease follows; and the client's own when it announced a different one
    as it ran, because the process that ran it ended too. Nothing a claim reads
    follows the second.
    """

    named = (str(item.get("session_id") or ""), str(item.get("client_session_id") or ""))
    return [session_id for session_id in dict.fromkeys(named) if session_id]


def _end_sessions(
    conn: sqlite3.Connection,
    item: dict,
    client: str,
    *,
    status: str,
    detail: dict | None = None,
) -> None:
    """End the sessions a launch's end ends (`_ended_sessions`), reaped or stopped alike.

    As the client that ran them: an event may create its session's row, and a row
    created under another name is a session no client can open again. A session
    a newer attempt already runs under, as a resume does, is left to that
    attempt's end, with the claim that follows it (`_carried_by_another_attempt`).
    That is read and the end written in one transaction, and a launch links its
    session in the one it records its start in (`_launch_reserved`), so no start
    falls between them.
    """

    execution_id = str(item.get("execution_id") or "")
    for session_id in _ended_sessions(item):
        event: dict[str, object] = {
            "session_id": session_id,
            "client": client,
            "event": "session_end",
            "work_item": str(item["reference"]),
            "status": status,
        }
        if detail is not None:
            event["detail"] = detail
        if not _carried_by_another_attempt(conn, session_id, execution_id):
            op_ingest_session_event(conn, event)


def _carried_by_another_attempt(
    conn: sqlite3.Connection, session_id: str, execution_id: str
) -> bool:
    """Whether another attempt still runs under this session: linked to it, its row
    open, and its launch registered with the runner.

    The runner registers a launch before the launch records its start and link,
    so an attempt linked by then is already held. A row left open with no launch
    behind it, as one is whose ending could not be recorded, carries nothing.
    """

    return any(
        runner.RUNNER.holds(other)
        for other in execution_service.open_attempts_on(conn, session_id, execution_id)
    )


def _keep_announced_session(conn: sqlite3.Connection, item: dict, client: str) -> None:
    """Bind the session the client announced to its attempt and its item.

    The identity a client mints arrives on its own output, so a launch's end, a
    reap or a stop, is the first moment a Codex attempt can be bound to the
    client's own session, the one a resume reattaches to (`_resumable_session`);
    the session the launch ran under was linked at its start. A client hook that
    started that session's row links nothing. The link is idempotent, so a client
    that assigned its identity up front is simply linked once.
    """

    announced = str(item.get("client_session_id") or "")
    if not announced:
        return
    planning_service.attach_ref(
        conn,
        str(item["reference"]),
        "session",
        announced,
        label=f"{client} exact task",
        author="runner",
    )
    if item.get("execution_id"):
        execution_service.link_session(conn, str(item["execution_id"]), announced, "launched")


def _warn_ending_failure(item: dict, failure: BaseException) -> None:
    """Report a missed part of the ending on the watcher's diagnostic stream."""

    reference = str(item.get("reference") or "")
    runner.warn_launch(
        f"could not record the ending of launch {item.get('launch_id')!r}"
        f" on {reference}: {type(failure).__name__}: {failure}"
    )


def _close_after_failure(conn: sqlite3.Connection, item: dict) -> None:
    """Still close the row if possible. A second refusal must leave the
    connection ready for the next launch in the batch."""

    execution_id = str(item.get("execution_id") or "")
    if not execution_id:
        return
    result = item["result"]
    with contextlib.suppress(Exception), conn:
        execution_service.close_execution(
            conn,
            execution_id,
            status=execution_service.status_for_outcome(result["outcome"]),
            outcome=result["outcome"],
            exit_code=item["exit_code"],
            result=result,
        )


def _base_artifact(conn: sqlite3.Connection, execution_id: str) -> dict | None:
    """The checkout this attempt started from, so its change is measured from there."""

    row = conn.execute(
        "SELECT base_artifact_json FROM executions WHERE execution_id = ?",
        (execution_id,),
    ).fetchone()
    if row is None or not row[0]:
        return None
    try:
        record = json.loads(str(row[0]))
    except ValueError, RecursionError:
        return None
    return record if isinstance(record, dict) else None


def _resumable_session(conn: sqlite3.Connection, record: dict, client: str) -> str:
    """The exact client session a resume must reattach to, or a refusal.

    This reads the client's session the previous launch linked to its attempt
    (`execution_service.resumable_session`), never the launch's own id; it does
    not search for a session that merely looks related. A launch with no such
    link cannot be resumed, which is the honest answer.
    """

    found = execution_service.resumable_session(conn, str(record["work_item_id"]), client)
    if found is None:
        raise runner.LaunchError(
            f"{record['reference']} has no exact resumable {client} session;"
            " heuristic task correlation is forbidden"
        )
    return found


def _restore(
    conn: sqlite3.Connection,
    reference: str,
    state: str,
    claim: planning_service.PriorClaim | None,
    launched: dict,
    actor: str,
    execution_id: str,
    error: BaseException,
    session: _LaunchSession,
    *,
    deferred: planning_deferral.Held | None = None,
) -> None:
    """Compensate only the unchanged launch-owned item, with the write lock held.

    A claim the launch took over goes back with the call that took it, so it is
    as confirmed as it was. The launch's own release is made in the launch's call,
    since only the session its claim names holds it; a session the claim opened is
    ended, because its process never ran. An item the launch took out of deferred
    goes back with `deferred`, the condition it stood there on.
    """

    with immediate_write(conn):
        current = planning_service.get_work_item(conn, reference)
        held_as = session.holder(actor)
        owned = (
            current["revision"] == launched["revision"]
            and current["state"]["state_id"] == launched["state"]["state_id"]
            and current["claim_ref"] == launched["claim_ref"] == held_as
        )
        if owned:
            restored = planning_service.put_back_after_launch(
                conn,
                reference,
                state,
                author=actor,
                expected_revision=int(launched["revision"]),
                deferred=deferred,
                claim=claim,
            )
            # The state was put back above, so the release may not move it: it
            # would requeue it. A move out of work has already let the launch's
            # claim go, and a second release would only write a second, empty
            # `released`.
            if claim is None and restored["claim_ref"] == held_as:
                with session.proving():
                    planning_service.claim_work_item(
                        conn,
                        reference,
                        author=actor,
                        release=True,
                        expected_revision=int(restored["revision"]),
                        move_state=False,
                    )
        session.close_unstarted(conn)
        unresolved = (
            "nothing ran; the prior state and claim were restored"
            if owned
            else "nothing ran; work item changed after launch, so its current state and claim were kept"
        )
        execution_service.close_execution(
            conn,
            execution_id,
            status="failed",
            outcome="launch_failed",
            result={
                "outcome": "launch_failed",
                "delivery": "",
                "oracle": f"the client never started: {error}",
                "unresolved": unresolved,
                "structured": False,
            },
        )
        note = f"launch_failed: {error}"
        if not owned:
            note += "; compensation skipped because the work item changed after launch"
        planning_service.comment_work_item(conn, reference, note, author=actor)


@dataclass(frozen=True)
class _LaunchSession:
    """The session a launch's claim names, and whether the claim opened it.

    The launch proves that session (`calls.launch`), so the claim is a lease of
    it, live while it runs and released `leases.ENDED_GRACE` after it ends, and the
    session opens and ends under that one id. It is the client's identity when the
    launch knows it before the process exists, assigned or resumed
    (`runner.session_identity`); on a fresh run of a client that announces its own
    once it runs, it is the launch's id (`runner.new_launch_id`), and the identity
    the client announces is linked to the attempt for a resume and holds nothing.
    """

    session_id: str
    client: str
    #: Whether the session was not open before the claim: the launch opened it, so a
    #: launch that never started ends it again.
    opens: bool
    #: Whether the session is the client's own, assigned or resumed, which the client
    #: runs under and hears through: then the claim holds as it. The launch's own id
    #: holds by the launch's signature (`calls.holder`).
    own: bool

    @classmethod
    def of(
        cls, conn: sqlite3.Connection, packet: runner.LaunchPacket, session_id: str, *, own: bool
    ) -> _LaunchSession:
        row = conn.execute("SELECT status FROM sessions WHERE id = ?", (session_id,)).fetchone()
        opens = row is None or row[0] != "active"
        return cls(session_id, packet.client, opens, own)

    def proving(self) -> contextlib.AbstractContextManager[None]:
        """Make the writes inside this block the launch's call for its session."""

        proved = planning_calls.launch(self.session_id, self.client, own_session=self.own)
        return planning_calls.bind(proved, _TOOL)

    def holder(self, actor: str) -> str:
        """The holder the launch's claim records: the session when it is the client's own,
        else `actor`, the launch's signature."""

        with self.proving():
            return planning_calls.holder(actor)

    def open(self, conn: sqlite3.Connection) -> None:
        """Open the session in the claim's transaction, so the claim reads `live` from the start.

        A resumed session that ended or failed would read `stale`, and the sweep could
        release the claim before the process exists; `session_start` records the
        start itself once it runs.
        """

        if self.opens:
            sessions.transition(conn, self.session_id, "start", at=_now(), client=self.client)

    def close_unstarted(self, conn: sqlite3.Connection) -> None:
        """End the session this launch opened and never ran."""

        if self.opens:
            sessions.transition(conn, self.session_id, "end", at=_now())


#: The tool a launch's own call is recorded under.
_TOOL = "launch_work_item"


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _start_note(packet: runner.LaunchPacket, started: dict, resumed_from: str) -> str:
    """What a launch looks like to somebody reading the item afterwards."""

    note = (
        f"launched on {packet.client} as {packet.role} in {packet.environment}"
        f" ({started['cwd']}); expected_effect={packet.expected_effect}"
    )
    if resumed_from:
        note += f"; resumed exact session {resumed_from}"
    if started["warnings"]:
        note += "\nwarnings: " + "; ".join(started["warnings"])
    return note


def _note(item: dict, result: dict, failed: bool) -> str:
    """The runner's verdict as one readable note, each part bounded."""

    note = (
        f"launch outcome={result['outcome']} exit_code={item['exit_code']}"
        f" structured={str(result['structured']).lower()}"
    )
    for label in ("delivery", "oracle", "unresolved"):
        if result[label]:
            note += f"\n{label}: {result[label][:1000]}"
    if result["review_verdict"]:
        note += f"\nreview verdict: {result['review_verdict']}"
    if result["dispositions"]:
        note += (
            "\ndispositions: "
            + json.dumps(result["dispositions"], ensure_ascii=False, separators=(",", ":"))[:1000]
        )
    if failed and item["detail"]:
        note += f"\nclient detail: {item['detail']}"
    return note


__all__ = ["launch_work_item", "reap_launches", "stop_work_item"]
