"""Reading transcripts into usage rows, a bounded amount at a time, in the background.

One pass takes what `usage_targets` finds and reads what is new. Sessions still open come
first, so a live item's numbers stay fresh while history fills in behind them, and it
stops starting anything when `PASS_SECONDS` is spent; the rest is the next pass's. Nothing
here runs on a hook's path, and what a hook writes is only read.

How it stays exact across restarts: the place a run was read to and everything the clock
needs to go on are one row, updated in the transaction that writes the segments, and the
update names the offset it read from. So a process dying between two chunks loses
nothing, and a second listener on the same store loses the race and writes nothing.
Reading and parsing happen outside the transaction, so it holds the write lock only for
its few rows, and a hook waiting on it gives up after a second.

Only ids, times, counters and an item id are kept, and for a Codex thread the folder its
rollout names (`FOLDER`), which places the work of a thread no session row places. A
file that is gone or got shorter marks its run and costs the pass nothing. A Codex
rollout is read through `rollouts`, plain or compressed alike.

What the step parser needs of earlier records (`usage_sources.SourceMemo`) and the split of
each request by what its context holds (`usage_context.Context`) go on from one chunk to
the next in the same row, so a tool's result read in a later chunk than its call keeps the
tool's name.

The run's timeline (`usage_timeline`) is written in the same transaction as its segments:
what settled is final, and the open part a chunk before wrote is written again in its place.
A run read before its tracks were kept has none until it is read again whole (`TIMELINE`),
and so has a run whose state keeps them in a layout this build does not read
(`usage_timeline.SavedLayoutError`): its tracks are emptied and it is made stale.

Which run launched a subagent's or a child thread's run, and by which call, is told from the
launching run's records (`LAUNCHES`) and from a Codex child's session metadata (`Target`): written
to the child's row when the launching run's chunk is read, or when the child's row is new.
A Claude subagent whose launching call never returned is named by no record of its parent:
the client's metadata beside its transcript names that call (`Parsed.launch_call`), and the
run of the session whose call track holds it launched the subagent. A subagent may launch
subagents of its own, so that run may be any of the session's. The child finds it when its
chunk is read (`Collector.record`), and the launching run its children when its tracks are
written (`write_launches`), so the order the runs are read in does not matter.
"""

from __future__ import annotations

import json
import math
import os
import sqlite3
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from functools import cache
from typing import BinaryIO

from .. import sessions, transcript_roots, transcripts
from ..executions.drivers.claude_transcript import agent_transcript
from ..hooks.turns import ASKS
from ..planning import agents, calls, ladder
from . import liveness, rollouts, usage_claims, usage_limits, usage_prices, usage_timeline
from .cache import file_identity
from .record_shapes import STATE_KEY, Shapes
from .usage_claims import Claimant
from .usage_clock import BACKGROUND, EXTERNAL, GAP, HUMAN, PARENT, SUBAGENT, Clock
from .usage_context import Context
from .usage_ledger import (
    SELECT_PROVISIONAL,
    Fallback,
    Ledger,
    Row,
    launched_in,
    mark_inheritors,
    moment,
    row_from,
    stamp,
    write_listing_shares,
)
from .usage_sources import SourceMemo, unparsed
from .usage_states import CALL
from .usage_steps import (
    AGENT,
    ATTACHMENT_HEAD,
    ENVIRONMENT,
    HOOK_KEY,
    Spawned,
    Step,
    claude_hook,
    claude_step,
    codex_step,
    environment,
    launch_class,
    restored_marks,
    saved_marks,
    worth_parsing,
)
from .usage_store import READING
from .usage_targets import CLAUDE, CODEX, Finder, Target
from .usage_timeline import SavedLayoutError, Timeline, Tracks, call_id

#: How long one pass may keep starting work. The server has more to do than this: a
#: second of parsing in six is what its other threads can spare, and the whole history
#: of a busy machine, seven gigabytes at 200 MB/s, is minutes of that.
PASS_SECONDS = 1.0
#: How much of one file is read and committed at a time.
CHUNK_BYTES = 8 * 1024 * 1024
#: A longer line is skipped unread: every one measured is a request body nobody needs.
_MOST_LINE_BYTES = 64 * 1024 * 1024
#: A subagent's metadata file beside its transcript, and how much of it is read.
_TRANSCRIPT_SUFFIX = ".jsonl"
_META_SUFFIX = ".meta.json"
_MOST_META_BYTES = 64 * 1024
#: The key of a run's state that holds the folder a Codex thread's rollout names.
FOLDER = "folder"
#: The key of a run's state that holds the last client version its records named, which
#: `valkama doctor` reads by (`usage_store.UNATTRIBUTED_BY_CLIENT`).
CLIENT_VERSION = "client_version"
#: The keys of a run's state that hold the marks no step took yet (`usage_steps.saved_marks`),
#: the open part of its timeline (`Timeline.saved`), and the runs its calls launched, each
#: agent's or thread's id with the id of the call that launched it (None when the call's id
#: is no short plain token).
MARKS = "marks"
TIMELINE = "timeline"
LAUNCHES = "launches"

#: A new run's launching run and call, from the runs of its session that launched it.
_LAUNCHED_BY = """
UPDATE usage_runs SET (parent_run_id, launch_call_id) = (
    SELECT run.id, launch.value FROM usage_runs AS run, json_each(run.state, '$.launches') AS launch
    WHERE run.session_id = :session AND run.id != usage_runs.id AND launch.key = :agent
    ORDER BY run.id LIMIT 1
) WHERE session_id = :session AND agent_id = :agent AND parent_run_id IS NULL
"""

#: A Claude subagent's launching call as the client's metadata names it, and while no launch
#: named its parent, the run of its session whose call track holds that call.
_LAUNCHED_AT = """
UPDATE usage_runs SET launch_call_id = COALESCE(launch_call_id, :call),
parent_run_id = COALESCE(parent_run_id, (
    SELECT calls.run_id FROM usage_run_calls AS calls JOIN usage_runs AS run
    ON run.id = calls.run_id WHERE run.session_id = :session AND run.id != :run
    AND calls.kind = :kind AND calls.call_id = :call ORDER BY calls.run_id LIMIT 1
)) WHERE id = :run
"""

#: The runs of a session with no parent yet whose launching call is one of `:run`'s calls.
_ADOPTED = """
UPDATE usage_runs SET parent_run_id = :run
WHERE session_id = :session AND agent_id != '' AND id != :run AND parent_run_id IS NULL
AND launch_call_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM usage_run_calls AS calls WHERE calls.run_id = :run
    AND calls.kind = :kind AND calls.call_id = usage_runs.launch_call_id
)
"""


@dataclass
class _Pass:
    """What one pass reads once."""

    coverage: liveness.Coverage
    deadline: float
    steps: dict[str, str] | None = None
    holds: dict[str, dict] = field(default_factory=dict)
    backlog: bool = False
    #: The sessions that had something new.
    moved: set[str] = field(default_factory=set)


@dataclass
class Progress:
    """Where the reading of one run stands between two chunks: all the next one starts from."""

    state: dict = field(default_factory=dict)
    packet_item: str | None = None
    events_after: int = 0
    #: The rows a later write of the same turn may still move.
    provisional: list[Row] = field(default_factory=list)

    @classmethod
    def stored(cls, conn: sqlite3.Connection, run: sqlite3.Row) -> Progress:
        """Where a run's row says it stands."""

        return cls(
            json.loads(run["state"]),
            run["packet_item"],
            int(run["events_after"]),
            [row_from(row) for row in conn.execute(SELECT_PROVISIONAL, (int(run["id"]),))],
        )


@dataclass
class Parsed:
    """What one chunk made of a run, before anything is written."""

    progress: Progress
    #: `closed` holds the rows this chunk finished, `rows` the provisional ones, and
    #: `new_requests` what it counted.
    ledger: Ledger
    clock: Clock
    #: The run as `usage_claims`' rule sees it, and the requests it left to another run.
    claimant: Claimant
    yielded: set[int] = field(default_factory=set)
    #: The class a subagent's launch declared, when anything says it (`launch_class`).
    launch_class: str | None = None
    #: The call that launched a Claude subagent as the client's metadata names it.
    launch_call: str | None = None
    #: The context composition of the run as this chunk left it: the parts are on the
    #: ledger's rows, the listing versions it made in `versions`.
    context: Context | None = None
    #: The run's timeline as this chunk left it; None for a run read before tracks were kept.
    timeline: Timeline | None = None
    #: The runs this chunk's calls launched, by agent or thread (`LAUNCHES`).
    launches: dict[str, str | None] = field(default_factory=dict)
    #: What this chunk read of the account's quota (`usage_limits.note`), and whose it is.
    limits: list[usage_limits.LimitReading] = field(default_factory=list)
    account: str | None = None
    #: Whether the run's state kept its timeline in a layout this build does not read: the
    #: chunk was read without one, and the run is to be read again whole.
    refused_timeline: bool = False


@dataclass
class Reading:
    """A run read again from the start of its file, in memory."""

    #: Every segment, the closed ones first and the provisional ones of the last turn after.
    rows: list[Row]
    #: Every request counted, each with the hash of the client's own request id.
    requests: dict[int, int | None]
    #: What the last chunk left, for the run's row; None when there was nothing to read.
    last: Parsed | None
    #: Every request left to another run.
    yielded: set[int] = field(default_factory=set)
    #: Every listing version the reading made, each with its skills' characters.
    versions: list[tuple[int, dict[str, int]]] = field(default_factory=list)
    #: Both tracks of the run's timeline, settled and open.
    tracks: Tracks = field(default_factory=Tracks)
    #: Every reading of the account's quota it held.
    limits: list[usage_limits.LimitReading] = field(default_factory=list)


class SourceMovedError(Exception):
    """The transcript opened for a reading is no longer the one it started from."""


@dataclass
class Rereading:
    """A reading again in progress: where it stands, kept in memory between passes.

    `end` is the `read_offset` it started from and reads to; `offset` how far it has got.
    Nothing of it is in the store, so a process that stops loses it and starts over.
    """

    target: Target
    path: str
    end: int
    run_id: int
    work: _Pass
    source_stat: os.stat_result
    offset: int = 0
    progress: Progress = field(default_factory=Progress)
    rows: list[Row] = field(default_factory=list)
    counted: dict[int, int | None] = field(default_factory=dict)
    yielded: set[int] = field(default_factory=set)
    versions: list[tuple[int, dict[str, int]]] = field(default_factory=list)
    tracks: Tracks = field(default_factory=Tracks)
    limits: list[usage_limits.LimitReading] = field(default_factory=list)
    last: Parsed | None = None

    @classmethod
    def start(
        cls, target: Target, path: str, end: int, coverage: liveness.Coverage, run_id: int
    ) -> Rereading:
        """A reading of `path` from its start to `end`, not begun."""

        return cls(target, path, end, run_id, _Pass(coverage, math.inf), os.stat(path))

    def same_source(self) -> bool:
        """A transcript may grow by appends while we read its original prefix."""

        try:
            current = os.stat(self.path)
        except OSError:
            return False
        if not os.path.samestat(current, self.source_stat):
            return False
        if current.st_size <= self.source_stat.st_size:
            return file_identity(current) == file_identity(self.source_stat)
        # Remember the growth so a later rewrite of that length is caught too.
        self.source_stat = current
        return True

    @property
    def done(self) -> bool:
        return self.offset >= self.end

    def reading(self) -> Reading:
        """What the whole reading gave, once `done`."""

        tracks = Tracks(list(self.tracks.states), list(self.tracks.calls))
        if self.last is not None and self.last.timeline is not None:
            tracks.extend(self.last.timeline.tail())
        return Reading(
            [*self.rows, *self.progress.provisional],
            self.counted,
            self.last,
            self.yielded,
            self.versions,
            tracks,
            self.limits,
        )


def _launched(step: Step, found: dict[str, str | None]) -> None:
    """The runs a step says its calls launched, into `found` by agent or thread: a Claude
    subagent by the result of the call that ran it, at once or in the background, and a Codex
    child thread by the record of the call that started it. The first call that names a run
    launched it: a later one that names it again does not replace it."""

    for call, agent in zip(step.closed, step.agents, strict=False):
        found.setdefault(agent, call_id(call))
    for call, entry in step.background.items():
        task = entry.get("task")
        if entry.get("kind") == AGENT and task:
            found.setdefault(str(task), call_id(call))
    for mark in step.marks:
        if isinstance(mark, Spawned):
            found.setdefault(mark.thread, call_id(mark.call))


def write_launches(
    conn: sqlite3.Connection, run_id: int, session: str, launches: dict[str, str | None]
) -> None:
    """Name `run_id` and its call on the runs of `session` its calls launched, inside the
    caller's transaction and after its tracks are written: the runs its records name, and
    those with no parent yet whose launching call is on its call track (`_ADOPTED`). A run
    not read yet is named when its row is made (`_LAUNCHED_BY`) or read (`record`)."""

    if launches:
        conn.executemany(
            "UPDATE usage_runs SET parent_run_id = ?, launch_call_id = ?"
            " WHERE session_id = ? AND agent_id = ? AND agent_id != '' AND id != ?",
            [(run_id, call, session, agent, run_id) for agent, call in launches.items()],
        )
    conn.execute(_ADOPTED, {"run": run_id, "session": session, "kind": CALL})


def _spawner(target: Target) -> tuple[str, str] | None:
    """The run a Codex child thread's session metadata names as the one that spawned it, as
    `(session, agent)`: the session's own run when that is the session's own thread."""

    if target.client != CODEX or not target.agent or not target.parent_thread:
        return None
    thread = target.parent_thread
    return (target.session, "" if thread == target.session else thread)


def source(target: Target, bounds: tuple[str, ...] | None = None) -> str | None:
    """The file a run is read from: its own path while it is there, else Valkama's archive.

    A Codex rollout's own path is there compressed as well (`rollouts.located`).
    """

    own = rollouts.located(target.path)
    if own is not None and transcript_roots.readable(own, bounds):
        return own
    return target.archive if target.archive and os.path.isfile(target.archive) else None


def _meta(transcript: str) -> dict:
    """The metadata file a client keeps beside a subagent's transcript
    (`agent-<id>.meta.json`), or an empty one when there is none to read."""

    if not transcript.endswith(_TRANSCRIPT_SUFFIX):
        return {}
    path = transcript[: -len(_TRANSCRIPT_SUFFIX)] + _META_SUFFIX
    if not transcript_roots.readable(path):
        return {}
    try:
        with open(path, "rb") as handle:
            found = json.loads(handle.read(_MOST_META_BYTES))
    except OSError, ValueError, RecursionError:
        return {}
    return found if isinstance(found, dict) else {}


def _read_lines(handle: BinaryIO, offset: int, limit: int) -> tuple[list[bytes], int, bool]:
    """Whole lines from `offset`, about `limit` bytes of them; where they end; whether more.

    `handle` is the file as `rollouts.open_bytes` opens it. It is moved only when it does
    not stand at `offset`, since moving in a compressed rollout reads it again from its
    start.
    """

    lines: list[bytes] = []
    if handle.tell() != offset:
        handle.seek(offset)
    position = offset
    while position - offset < limit:
        line = handle.readline(_MOST_LINE_BYTES)
        if not line:
            return lines, position, False
        if line.endswith(b"\n"):
            lines.append(line)
            position += len(line)
        elif len(line) == _MOST_LINE_BYTES:
            while line and not line.endswith(b"\n"):
                position += len(line)
                line = handle.readline(_MOST_LINE_BYTES)
            position += len(line)
        else:
            # The client is still writing this one, or it fell writing it.
            return lines, position, False
    return lines, position, True


def chunks(path: str) -> Iterator[list[bytes]]:
    """A whole file's lines, a chunk at a time, as `_read_lines` gives them."""

    offset, more = 0, True
    with rollouts.open_bytes(path) as handle:
        while more:
            lines, offset, more = _read_lines(handle, offset, CHUNK_BYTES)
            yield lines


def steps_of(
    lines: list[bytes],
    target: Target,
    memo: dict,
    sources: SourceMemo | None = None,
    shapes: Shapes | None = None,
) -> list[Step]:
    """The steps of a transcript's whole lines, in their order, read as `target`'s client.

    `memo` is what a Codex rollout's later records need of its earlier ones, carried from
    one chunk to the next by whoever reads the rollout; a Claude transcript needs none.
    `sources` is what naming a record's sources needs of earlier ones (`usage_sources`),
    for a caller that carries it on; without it, it lasts as long as these lines.
    `shapes` notes each record whose form this build does not know.
    """

    steps: list[Step] = []
    joins = SourceMemo() if sources is None else sources
    own = target.session.encode()
    claude = target.client == CLAUDE
    # The path the client reported, which names a WSL distribution the client ran in.
    reported = target.path or target.parent
    for line in lines:
        if not worth_parsing(line):
            if claude:
                hook_at = line.find(HOOK_KEY, 0, ATTACHMENT_HEAD)
                if hook_at >= 0:
                    hook = claude_hook(line, own, hook_at)
                    if hook is not None:
                        joins.marks.append(hook)
                found = unparsed(line, own, joins)
                if found:
                    joins.pending += found
            continue
        try:
            row = json.loads(line)
        except ValueError, RecursionError:
            continue
        if not isinstance(row, dict):
            continue
        if shapes is not None:
            shapes.look(row)
        step = claude_step(row, target.session, joins) if claude else codex_step(row, memo, joins)
        if step is not None:
            if ENVIRONMENT in step.settings:
                step.settings[ENVIRONMENT] = environment(step.settings[ENVIRONMENT], reported)
            steps.append(step)
    return steps


class Collector:
    """The reader of one store, and what it remembers between its passes.

    `keep` stores the account limits the rollouts name (`usage_limits`); without it they
    are passed over.
    """

    def __init__(
        self, conn: sqlite3.Connection, store_path: str, keep: usage_limits.Keep | None = None
    ) -> None:
        conn.row_factory = sqlite3.Row
        self.conn = conn
        self.store_path = store_path
        self.finder = Finder(conn, transcripts.directory(store_path))
        self._keep = keep
        self._visited: set[tuple[str, str]] = set()
        self._backlog = False

    def run_pass(self, report: Callable[[str], None], seconds: float = PASS_SECONDS) -> bool:
        """Read what is new, for about `seconds`; whether anything was left for the next pass."""

        work = _Pass(
            liveness.Coverage(liveness.intervals(self.store_path)), time.monotonic() + seconds
        )
        started = False
        work.backlog = self._backlog
        previous = self.finder.bounds
        for target in self.finder.targets(work.moved):
            if previous != self.finder.bounds:
                self._visited.clear()
                previous = self.finder.bounds
            key = target.session, target.agent
            if key in self._visited:
                # Skipped files cannot establish that an ended session is settled.
                work.moved.add(target.session)
                continue
            if seconds <= 0 or (started and time.monotonic() >= work.deadline):
                self._backlog = work.backlog
                return True
            started = True
            self._visited.add(key)
            try:
                self._read(target, work)
            except (OSError, *rollouts.DAMAGED):
                self._mark(target, "unreadable", source(target, self.finder.bounds))
            except Exception as error:  # noqa: BLE001 -- one run must not cost the others
                report(f"usage reader skipped a run: {type(error).__name__}")
        self._visited.clear()
        self._backlog = False
        return work.backlog

    def keep_limits(self, parsed: Parsed, readings: list[usage_limits.LimitReading]) -> None:
        """Keep what a run read of its account's quota, in the open transaction."""

        if self._keep is not None and parsed.account is not None and readings:
            self._keep(self.conn, parsed.account, readings)

    # -- reading one ----------------------------------------------------------

    def _run(self, target: Target, path: str) -> sqlite3.Row:
        """This run's row. Only a new row or a new path writes: most looks find nothing new."""

        conn = self.conn
        select = (
            "SELECT id, path, status, read_offset FROM usage_runs WHERE session_id = ? AND agent_id = ?",
            (target.session, target.agent),
        )
        found = conn.execute(*select).fetchone()
        if found is not None and found["path"] == path:
            return found
        # A new run's rows are all this reading's own, read with this price table.
        conn.execute(
            "INSERT INTO usage_runs(session_id, agent_id, client, path, reading, priced_with)"
            " VALUES (?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(session_id, agent_id) DO UPDATE SET path = excluded.path",
            (target.session, target.agent, target.client, path, READING, usage_prices.book()),
        )
        if found is None and target.agent:
            conn.execute(_LAUNCHED_BY, {"session": target.session, "agent": target.agent})
        return conn.execute(*select).fetchone()

    def _mark(self, target: Target, status: str, path: str | None) -> None:
        """Say whether the run can be read now. Only a change is written.

        `path` is the file it is read from (`source`), so that a run read from its
        archive is not given its own path here and the archive's back in the next pass.
        """

        run = self._run(target, path or target.path or target.archive)
        if run["status"] != status:
            self.conn.execute("UPDATE usage_runs SET status = ? WHERE id = ?", (status, run["id"]))

    def _read(self, target: Target, work: _Pass) -> None:
        path = source(target, self.finder.bounds)
        if path is None:
            self._mark(target, "missing", path)
            return
        # A compressed file's size can require reading its contents.
        if (
            rollouts.is_compressed(path)
            and path != target.archive
            and not transcript_roots.readable(path)
        ):
            return
        size = rollouts.size(path)
        run = self._run(target, path)
        offset = int(run["read_offset"])
        if size < offset:
            self._mark(target, "truncated", path)
            return
        if size == offset:
            if run["status"] != "reading":
                self._mark(target, "reading", path)
            return
        work.moved.add(target.session)
        if path != target.archive and not transcript_roots.readable(path):
            return
        with rollouts.open_bytes(path) as handle:
            while True:
                lines, reached, more = _read_lines(handle, offset, CHUNK_BYTES)
                if reached == offset:
                    return
                run = self.conn.execute(
                    "SELECT * FROM usage_runs WHERE id = ?", (run["id"],)
                ).fetchone()
                if (
                    run is None
                    or int(run["read_offset"]) != offset
                    or not self._apply(run, target, lines, reached, work)
                ):
                    return
                offset = reached
                if not more:
                    return
                if time.monotonic() >= work.deadline:
                    work.backlog = True
                    return

    def _apply(
        self, run: sqlite3.Row, target: Target, lines: list[bytes], reached: int, work: _Pass
    ) -> bool:
        """Turn one chunk into rows and move the reading place, as one transaction."""

        conn = self.conn
        run_id = int(run["id"])
        parsed = self.parse(
            target,
            Progress.stored(conn, run),
            lines,
            work,
            lambda number: (
                conn.execute(
                    "SELECT 1 FROM usage_requests WHERE request = ? AND run_id = ?",
                    (number, run_id),
                ).fetchone()
                is not None
            ),
            run_id,
        )
        # Losing a claim rolls back even on a normal return of False.
        conn.execute("BEGIN IMMEDIATE")
        try:
            # A claim lost since parsing fails the chunk; the next pass reads it again.
            if not self.record(run_id, run["read_offset"], reached, parsed, target) or not (
                usage_claims.write(
                    conn,
                    parsed.claimant,
                    parsed.ledger.new_requests,
                    parsed.yielded,
                    whole=False,
                )
            ):
                conn.execute("ROLLBACK")
                return False
            parsed.ledger.flush(conn, run_id, target.session, target.agent)
            if parsed.context is not None:
                write_listing_shares(conn, run_id, parsed.context.versions)
            if parsed.timeline is not None:
                usage_timeline.write_chunk(conn, run_id, parsed.timeline)
            elif parsed.refused_timeline:
                usage_timeline.replace(conn, run_id, Tracks())
                conn.execute(
                    "UPDATE usage_runs SET reading = 0, reread_refused = NULL,"
                    " refused_reading = NULL WHERE id = ?",
                    (run_id,),
                )
            write_launches(conn, run_id, target.session, parsed.launches)
            self.keep_limits(parsed, parsed.limits)
            mark_inheritors(conn, target.session, parsed.ledger.launched)
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        return True

    def read_more(self, again: Rereading, deadline: float) -> bool:
        """Go on with a reading again, chunk by chunk, until it is done or `deadline` passed.

        The file is read from its start to the reading's `end` as this reader reads it,
        writing nothing: in the chunks `_read` takes, each through `parse`, with what one
        leaves for the next kept in memory rather than in the store. A request counts as
        seen only when an earlier chunk of this reading counted it, never because the
        store says so. At least one chunk per call, so a reading always gets on. False
        when the bytes no longer end a line where they should: the reading is then of no
        use.
        """

        if again.done:
            return True
        with rollouts.open_bytes(again.path) as handle:
            # A replacement can land between checking the path and opening it.
            if not os.path.samestat(os.fstat(handle.fileno()), again.source_stat):
                raise SourceMovedError
            while not again.done:
                offset, end = again.offset, again.end
                lines, reached, _more = _read_lines(handle, offset, min(CHUNK_BYTES, end - offset))
                if reached == offset or reached > end:
                    return False
                last = self.parse(
                    again.target,
                    again.progress,
                    lines,
                    again.work,
                    again.counted.__contains__,
                    again.run_id,
                )
                again.rows.extend(last.ledger.closed)
                again.counted |= last.ledger.new_requests
                again.yielded |= last.yielded
                again.limits.extend(last.limits)
                if last.context is not None:
                    again.versions.extend(last.context.versions)
                if last.timeline is not None:
                    again.tracks.extend(last.timeline.settled())
                again.progress, again.last, again.offset = last.progress, last, reached
                if time.monotonic() >= deadline:
                    break
        return True

    def parse(
        self,
        target: Target,
        start: Progress,
        lines: list[bytes],
        work: _Pass,
        seen: Callable[[int], bool],
        run_id: int,
    ) -> Parsed:
        """Turn one chunk into rows in memory, from where `start` says the run stands.

        The only path from transcript bytes to segments: the background reader feeds it a
        chunk at a time from the store, and a rebuild (`usage_rebuild`) the same chunks
        from the start of the file, keeping what one chunk leaves for the next in memory.
        `seen` says whether this run already counted a request before this chunk; one
        another run counts is left to it as `usage_claims` advises. Nothing is written
        here.
        """

        state = start.state
        if target.folder:
            state[FOLDER] = target.folder
        packet = {"item": start.packet_item}
        yielded: set[int] = set()
        joins = SourceMemo.restored(state.get("sources"))
        joins.marks = restored_marks(state.get(MARKS))
        # A run read before its context was kept goes on with none of what it held.
        context = Context(
            state.get("context"), target.client, cold="clock" in state and "context" not in state
        )

        def claimant() -> Claimant:
            first = stamp(clock.first) if clock.first is not None else None
            return Claimant(run_id, bool(target.agent), first)

        def counted_before(number: int) -> bool:
            if seen(number):
                return True
            if usage_claims.counts(self.conn, claimant(), number):
                return False
            yielded.add(number)
            return True

        ledger = Ledger(
            start.provisional,
            state.get("ledger", {}),
            work.coverage,
            counted_before,
            self._fallback(target, packet, work),
            context,
        )
        if ledger.inherited is None:
            # A subagent's windows are those its launch was made in, as the first chunk finds
            # them: a later find makes the run stale instead (`mark_inheritors`).
            ledger.inherited = (
                launched_in(self.conn, target.session, target.agent)
                if target.agent and target.client == CLAUDE
                else []
            )
        clock = Clock(
            state.get("clock", {}),
            work.coverage,
            ledger,
            self._keeps(target),
            child=bool(target.agent),
        )
        # A run read before its tracks were kept has none until it is read again whole,
        # and one whose tracks this build cannot go on from joins it (`_apply`).
        refused = False
        try:
            timeline = (
                Timeline(clock, state.get(TIMELINE))
                if "clock" not in state or TIMELINE in state
                else None
            )
        except SavedLayoutError:
            del state[TIMELINE]
            timeline, refused = None, True
        launches: dict[str, str | None] = {}
        shapes = Shapes(
            target.client, target.session, state.get(STATE_KEY), state.get(CLIENT_VERSION)
        )
        steps = self._steps(lines, target, state, joins, shapes)
        if (differing := shapes.saved()) is not None:
            state[STATE_KEY] = differing
        codex = state.get("codex", {})
        # Handed on with this chunk, never carried into the run's state.
        limits = codex.pop(usage_limits.READINGS, [])
        if self._keep is None:
            # Nobody keeps them, so the run stays one whose limits are unread.
            codex.pop(usage_limits.LIMITS, None)
        context.inherited = context.inherited or joins.inherited
        events = self._events(target, start.events_after)
        cursor, after = 0, start.events_after
        for step in steps:
            if step.packet and target.agent and not state.get("packet_read"):
                state["packet_read"] = True
                packet["item"] = ladder.first_named_item(self.conn, step.packet)
            step.packet = None
            while cursor < len(events) and events[cursor][0] <= step.at:
                self._mark_event(clock, timeline, events[cursor])
                after = events[cursor][1]
                cursor += 1
            if step.version is not None:
                state[CLIENT_VERSION] = step.version
            context.see(step)
            if timeline is not None:
                timeline.before(step)
            clock.feed(step)
            if timeline is not None:
                timeline.step(step)
            _launched(step, launches)
        if clock.high is not None:
            # A turn placed by `fallback` is placed again at the latest moment read.
            ledger.place_open_turn(clock.high)
        # The context first: its flush charges the rows, whose splits the ledger's memo keeps.
        state["sources"], state["context"] = joins.saved(), context.state()
        state["clock"], state["ledger"] = clock.state(), ledger.memo()
        state[MARKS] = saved_marks(joins.marks)
        if timeline is not None:
            state[TIMELINE] = timeline.saved()
        # A run an earlier chunk named keeps the call that named it first.
        launches = {
            agent: call for agent, call in launches.items() if agent not in state.get(LAUNCHES, {})
        }
        if launches:
            state[LAUNCHES] = {**state.get(LAUNCHES, {}), **launches}
        declared, launched_by = self._launch(target)
        return Parsed(
            Progress(state, packet["item"], after, ledger.rows),
            ledger,
            clock,
            claimant(),
            yielded,
            launch_class=declared,
            launch_call=launched_by,
            context=context,
            timeline=timeline,
            launches=launches,
            limits=limits,
            account=codex.get(usage_limits.ACCOUNT),
            refused_timeline=refused,
        )

    def record(
        self, run_id: int, read_from: object, reached: int, parsed: Parsed, target: Target
    ) -> bool:
        """Move a run's row to what `parsed` leaves, inside the caller's transaction.

        Only while the row still stands at `read_from`: whether it moved. A reader that
        lost a race to another, or a rebuild that a reader overtook, writes nothing.
        """

        clock = parsed.clock
        # A Codex child thread's spawner, from its session metadata, while no launch named one.
        spawner = _spawner(target) or (None, None)
        moved = (
            self.conn.execute(
                "UPDATE usage_runs SET read_offset = ?, events_after = ?, state = ?, status = ?,"
                " packet_item = COALESCE(?, packet_item),"
                " launch_class = COALESCE(launch_class, ?), human_seconds = ?,"
                " subagent_seconds = ?, parent_seconds = ?, background_seconds = ?,"
                " external_seconds = ?, gap_seconds = ?, first_at = ?,"
                " last_at = ?, read_at = ?, parent_run_id = COALESCE(parent_run_id,"
                " (SELECT id FROM usage_runs WHERE session_id = ? AND agent_id = ?))"
                " WHERE id = ? AND read_offset = ?",
                (
                    reached,
                    parsed.progress.events_after,
                    json.dumps(parsed.progress.state, separators=(",", ":")),
                    "reading",
                    parsed.progress.packet_item,
                    parsed.launch_class,
                    clock.left_out[HUMAN],
                    clock.left_out[SUBAGENT],
                    clock.left_out[PARENT],
                    clock.left_out[BACKGROUND],
                    clock.left_out[EXTERNAL],
                    clock.left_out[GAP],
                    stamp(clock.first) if clock.first is not None else None,
                    stamp(clock.high) if clock.high is not None else None,
                    stamp(time.time()),
                    *spawner,
                    run_id,
                    read_from,
                ),
            ).rowcount
            == 1
        )
        if moved and parsed.launch_call is not None:
            self.conn.execute(
                _LAUNCHED_AT,
                {
                    "run": run_id,
                    "session": target.session,
                    "call": parsed.launch_call,
                    "kind": CALL,
                },
            )
        return moved

    def _steps(
        self,
        lines: list[bytes],
        target: Target,
        state: dict,
        sources: SourceMemo,
        shapes: Shapes,
    ) -> list[Step]:
        memo = state.setdefault("codex", {}) if target.client == CODEX else {}
        return steps_of(lines, target, memo, sources, shapes)

    def _events(
        self, target: Target, after: int
    ) -> list[tuple[float, int, str, str | None, str | None]]:
        """What the store knows of this run since last time: writes and notices.

        Codex can report either the parent/thread pair or the child as a standalone
        session. The latter is an alias only if this is its sole Codex parent and
        there is no run of its own. MCP proves the client by channel, not by the
        name in its handshake. A launch knows the client it started.
        """

        standalone = target.agent if target.client == CODEX and target.agent else None
        return [
            (
                moment(str(row["at"])),
                int(row["id"]),
                str(row["kind"]),
                row["work_item_id"],
                row["reason"],
            )
            for row in self.conn.execute(
                "SELECT id, kind, work_item_id, reason, identity_source, client,"
                " COALESCE(occurred_at, received_at) AS at"
                " FROM execution_events WHERE id > :after AND ("
                " (session_id = :session AND COALESCE(agent_id, '') = :agent)"
                " OR (session_id = :alias AND COALESCE(agent_id, '') = ''"
                " AND NOT EXISTS (SELECT 1 FROM usage_runs WHERE session_id = :alias AND agent_id = '')"
                " AND :session = (SELECT min(session_id) FROM usage_runs"
                " WHERE client = :client AND agent_id = :alias HAVING count(*) = 1)))"
                " AND ((kind = :write AND identity_state = :confirmed AND work_item_id IS NOT NULL)"
                " OR kind = 'attention') ORDER BY id",
                {
                    "after": after,
                    "session": target.session,
                    "agent": target.agent,
                    "alias": standalone,
                    "client": target.client,
                    "write": calls.KIND,
                    "confirmed": calls.CONFIRMED,
                },
            )
            if self._from_client(row, target.client)
        ]

    @staticmethod
    def _from_client(event: sqlite3.Row, client: str) -> bool:
        """Hook notices may lack the client on older rows. Keep those waits."""

        if event["kind"] == "attention":
            return not event["client"] or sessions.client_family(event["client"]) == client
        source = event["identity_source"]
        if source == calls.LAUNCH:
            return sessions.client_family(event["client"]) == client
        if source == calls.CODEX_META:
            return client == CODEX
        return client == CLAUDE and source in (calls.CLAUDE_HOOK, calls.CLAUDE_PAIR)

    @staticmethod
    def _mark_event(
        clock: Clock,
        timeline: Timeline | None,
        event: tuple[float, int, str, str | None, str | None],
    ) -> None:
        at, _identity, kind, item, reason = event
        if kind == calls.KIND and item is not None:
            clock.mark_write(at, item)
        elif kind == "attention" and (reason is None or reason in ASKS):
            if timeline is not None:
                timeline.attention(reason)
            clock.mark_attention(at)

    # -- what places a stretch of work ----------------------------------------

    def _holds_of(self, session: str, work: _Pass) -> dict:
        if session not in work.holds:
            work.holds[session] = agents.session_holds(self.conn, session)
        return work.holds[session]

    def _fallback(self, target: Target, packet: dict, work: _Pass) -> Fallback:
        """What a turn with no write goes to, from the signals under the writes."""

        session = target.session

        def single_hold(at: float) -> tuple[str | None, str | None]:
            moment_text = stamp(at)
            held = agents.single_hold(self._holds_of(session, work), moment_text)
            return (held, ladder.SINGLE_HOLD) if held is not None else (None, None)

        if not target.agent:
            return single_hold

        def for_agent(at: float) -> tuple[str | None, str | None]:
            if work.steps is None:
                work.steps = ladder.held_steps(self.conn)
            holder = calls.holder_label(target.client, session, target.agent)
            held = work.steps.get(holder)
            if held is not None:
                return held, ladder.HELD_STEP
            if packet["item"] is not None:
                return str(packet["item"]), ladder.PACKET_NUMBER
            row = self.conn.execute(
                "SELECT label FROM sessions WHERE parent_session_id = ? AND agent_id = ?",
                (session, target.agent),
            ).fetchone()
            named = ladder.first_named_item(self.conn, str(row[0] or "")) if row else None
            return (named, ladder.LABEL_NUMBER) if named is not None else single_hold(at)

        return for_agent

    def _launch(self, target: Target) -> tuple[str | None, str | None]:
        """The class a Claude subagent's launch declared in front of its description,
        and the call that launched it.

        The description is the one in the client's metadata file beside the transcript
        while it is there, else the one the hooks recorded as the subagent's label. The
        call is the one that file names (`toolUseId`), kept when it is a short plain
        token (`call_id`). A Codex child thread declares neither.
        """

        if not target.agent or target.client != CLAUDE:
            return None, None
        meta = _meta(target.path)
        declared = launch_class(meta.get("description"))
        if declared is None:
            row = self.conn.execute(
                "SELECT label FROM sessions WHERE parent_session_id = ? AND agent_id = ?",
                (target.session, target.agent),
            ).fetchone()
            declared = launch_class(row[0]) if row else None
        return declared, call_id(meta.get("toolUseId"))

    def _keeps(self, target: Target) -> Callable[[str], bool]:
        """Whether a subagent this run started keeps a transcript of its own.

        Its time is then counted in its own run and is left out of this one. The client's
        file says so while it is there; after the client deleted it, Valkama's archived
        copy does, and after that the segments its run already holds. Without the last
        two, reading this run again after a deletion would count the subagent's time in
        both runs.
        """

        # One reading shares a lookup. The next may find a new file, archive or segment.
        @cache
        def keeps(agent: str) -> bool:
            if target.client != CLAUDE or not target.parent:
                return True
            path = agent_transcript(target.parent, target.session, agent)
            archive = self.finder.archives.get(target.session, {}).get(agent, "")
            return (
                (bool(path) and os.path.isfile(path))
                or (bool(archive) and os.path.isfile(archive))
                or self.conn.execute(
                    "SELECT 1 FROM usage_segments WHERE session_id = ? AND agent_id = ? LIMIT 1",
                    (target.session, agent),
                ).fetchone()
                is not None
            )

        return keeps
