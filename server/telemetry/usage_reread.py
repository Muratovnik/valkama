"""The background reader: what is new first, then the stale runs, each in a time of its own.

A run is stale when an older reading wrote its rows (`usage_store.READING`), when a
request it counted moved to another run, when a price arrived for tokens it holds
without a cost, when it may count a history its thread was forked with, or when it holds a
question to the person as a permission. `Reader.run_pass` reads what is new
(`Collector.run_pass`) and only when nothing new is left reads stale runs again, one run
per transaction, through the rebuild (`usage_rebuild.rebuild_run`). Looking at every
transcript for new bytes can take all the time live reading has, so history has as much
again from when that ended. It starts no run after that, which is how long live reading
waits for it, and it says there is more to do while any run waits, so the next pass comes
as soon as one after a backlog does.

- No liveness file, no reading again: observed time would come back as estimated.
- Before the first run of a process is read again there is a verified snapshot of the
  store with its liveness copy that this process took: the recovery point of the
  migration this process ran (`valkama migrate 3.1`, which reads every run again itself
  through `read_all`), or else one `usage_rebuild.take_snapshot`, once. That one snapshot
  is not cut to the pass's time: the pass that takes it lasts as long as copying the
  store does. A server started after such a migration finds no run waiting, so it takes
  none.
- At its first pass a reader makes stale, once per price table, every run holding tokens
  without a cost of a model this table prices (`mark_priced`).
- A price a person set, changed or took away (`own_prices`) makes stale the runs with
  requests of the time it is for, and only those whose transcript is still there: the others
  keep the cost they have, and how many they are is kept with the price (`Reader._recount`).
- At its first pass a reader also makes stale the runs whose timeline calls a question to
  the person a permission, as a reader before `usage_timeline` told them apart wrote it
  (`mark_questions`), and the Codex runs that may count the requests of the thread theirs
  was forked from, as a reader before `usage_steps.COPY` did (`mark_copies`), those
  with turns under one time (`mark_rewritten`), and the Codex
  runs of the last `LIMITS_DAYS` read before their account's quota was (`mark_limits`). `READING`
  stays: every other run's rows are right, and raising it would read the whole history
  again and hide the timeline of each run whose transcript is gone.
- A run that cannot be read again (its transcript is gone, shorter, changed, unreadable,
  unknown, or the rebuild failed) is tried once per staleness: the refusal is kept with
  the run, for the reading it was refused for, and the run waits until it is stale anew.
  A run that something moved meanwhile is simply tried on a later pass.
- A run too large for what is left of a pass is read in slices: the reading stops between
  chunks at the deadline, is kept in memory, and the next pass goes on with it before
  any other run. Its rows are written only once it is whole, and only while the run still
  stands where the reading started; one the live reading moved meanwhile drops it, goes
  after the other waiting runs and is read from its start. A restart loses it too.

What the runs say is the summary `valkama doctor` prints (`standing`): how many are
current, how many wait, how many were read again, and how many were refused, by reason.

`read_all` is the same reader with no pause between passes, for `valkama migrate 3.1`
while every session is stopped: pass after pass until no run waits, a line of progress
after each. Stopped part way, by Ctrl+C or a failure, it leaves every run it finished
current and the rest waiting for the server's reader, at that reader's pace.
"""

from __future__ import annotations

import dataclasses
import os
import sqlite3
import time
from collections.abc import Callable
from typing import Any

from .. import store, transcript_roots
from ..hooks.asked import QUESTION_TOOL
from ..hooks.light import UnwritableError, open_light
from ..sqlite_snapshot import write_transaction
from . import (
    liveness,
    own_prices,
    price_updates,
    rollouts,
    usage_limits,
    usage_prices,
    usage_rebuild,
)
from .usage_collect import PASS_SECONDS, Collector, Rereading
from .usage_states import CALL, HUMAN_PERMISSION
from .usage_steps import COPY, COPY_SECONDS, TURN
from .usage_store import READING, UNPRICED_RUNS
from .usage_targets import CODEX, Target

#: How long one pass of `read_all` lasts, which is how often it says how far it got.
LINE_SECONDS = 10.0
#: How long `read_all` waits for a writer, as the server's reader does.
_BUSY_MS = 5000

#: How long a list of the waiting runs is followed before they are looked up anew, which
#: reads the whole table with the state of every run in it. A run that becomes stale
#: meanwhile joins then, and one that no longer waits is found out when its turn comes.
WAITING_SECONDS = 60.0
#: How many waiting runs' transcripts are looked for at once: more than a pass reads.
_AT_ONCE = 32

#: The runs waiting to be read again, newest first: stale, and not refused for the current
#: reading. A session's runs come together, where its main run stands, the main run first:
#: a subagent's windows are those the main run's reading says its launch was made in
#: (`usage_ledger.launched_in`), so one read before it would be read again after it. Both
#: take `READING` twice.
_WAITING = (
    "SELECT run.id, run.session_id, run.agent_id FROM usage_runs AS run WHERE run.reading < ?"
    " AND (run.refused_reading IS NULL OR run.refused_reading < ?)"
    " ORDER BY COALESCE((SELECT main.id FROM usage_runs AS main"
    " WHERE main.session_id = run.session_id AND main.agent_id = ''), run.id) DESC,"
    " run.agent_id != '', run.id DESC"
)
_WAITING_RUN = (
    "SELECT * FROM usage_runs WHERE id = ? AND reading < ?"
    " AND (refused_reading IS NULL OR refused_reading < ?)"
)


def mark_priced(conn: sqlite3.Connection) -> int:
    """Make stale every run with tokens of a model this table now prices and no cost for them.

    Once per set of prices (`usage_prices.book`): a run checked against this one is not
    marked again, so a run that is refused, or whose cost stays unknown for another
    reason, is not read again at every start. How many runs it marked.
    """

    runs = sorted(
        {
            int(run_id)
            for run_id, model in conn.execute(UNPRICED_RUNS)
            if model and usage_prices.listed_at(str(model)) is not None
        }
    )
    if not runs:
        return 0
    marked, book = 0, usage_prices.book()
    with write_transaction(conn):
        for run_id in runs:
            marked += conn.execute(
                "UPDATE usage_runs SET reading = 0, reread_refused = NULL, refused_reading = NULL,"
                " priced_with = ? WHERE id = ? AND COALESCE(priced_with, '') != ?",
                (book, run_id, book),
            ).rowcount
    return marked


#: The runs whose timeline holds a permission wait with no call open in it but a question,
#: which the reader gives as `human.question`: a run read again has none left.
_MISNAMED_QUESTIONS = f"""
SELECT DISTINCT run.id, run.path, run.read_offset FROM usage_runs AS run
JOIN usage_run_states AS wait ON wait.run_id = run.id AND wait.state = '{HUMAN_PERMISSION}'
WHERE run.reading >= ? AND run.status = 'reading' AND (
    SELECT COUNT(*) > 0 AND SUM(call.tool IS NOT '{QUESTION_TOOL}') = 0
    FROM usage_run_calls AS call
    WHERE call.run_id = run.id AND call.kind = '{CALL}' AND call.started_at < wait.ended_at
    AND (call.ended_at IS NULL OR call.ended_at > wait.started_at)
)"""  # noqa: S608 - fixed words


def mark_questions(conn: sqlite3.Connection) -> int:
    """Make stale every run whose timeline calls a question to the person a permission.

    Only a run whose transcript still holds what was read: a refused one would lose the
    timeline it has over one word. How many runs it marked.
    """

    return _mark(conn, _MISNAMED_QUESTIONS)


#: The Codex runs with tokens spent within `COPY_SECONDS` of their first record, which is
#: when a copied history is stamped, whose memo does not say whether there was one: a
#: reader that knows of copies has not read them. One whose file Codex rewrote under one
#: time is read again too, once, to the same rows.
_EARLY_TOKENS = f"""
WITH early AS MATERIALIZED (
    SELECT DISTINCT run.id FROM usage_runs AS run
    JOIN usage_segments AS part ON part.run_id = run.id
    WHERE run.client = '{CODEX}' AND run.reading >= ? AND run.status = 'reading'
    AND julianday(part.ended_at) <= julianday(run.first_at, '+{COPY_SECONDS} seconds')
    AND COALESCE(part.input_tokens, 0) + COALESCE(part.cached_read_tokens, 0)
        + COALESCE(part.output_tokens, 0) > 0
)
SELECT run.id, run.path, run.read_offset FROM early JOIN usage_runs AS run ON run.id = early.id
WHERE json_type(run.state, '$.codex.{COPY}') IS NULL"""  # noqa: S608 - fixed words


def mark_copies(conn: sqlite3.Connection) -> int:
    """Make stale every Codex run that may count requests of the thread it was forked from.

    Only a run whose transcript still holds what was read, as `mark_questions`. How many
    runs it marked.
    """

    return _mark(conn, _EARLY_TOKENS)


#: The Codex runs with more output in one row than its time could hold, whose memo does not
#: say what turn it was at: Codex rewrote their rollouts under one time, and a reader before
#: `usage_steps.TURN` believed the stamps. A run of a model that fast is read again too,
#: once, to the same rows.
_FLAT_SECONDS = 2.0
_FLAT_TOKENS = 500
_FLAT_TURNS = f"""
SELECT DISTINCT run.id, run.path, run.read_offset FROM usage_runs AS run
JOIN usage_segments AS part ON part.run_id = run.id
WHERE run.client = '{CODEX}' AND run.reading >= ? AND run.status = 'reading'
AND part.seconds < {_FLAT_SECONDS} AND part.output_tokens >= {_FLAT_TOKENS}
AND json_type(run.state, '$.codex.{TURN}') IS NULL"""  # noqa: S608 - fixed words


def mark_rewritten(conn: sqlite3.Connection) -> int:
    """Make stale every Codex run whose rollout may hold turns stamped with one time.

    Only a run whose transcript still holds what was read, as `mark_questions`. How many
    runs it marked.
    """

    return _mark(conn, _FLAT_TURNS)


#: How far back a run is read again for the quota it names: this week's window and the one
#: before it, which is what the quota report opens on.
LIMITS_DAYS = 15
_LIMITS_UNREAD = f"""
SELECT id, path, read_offset FROM usage_runs
WHERE client = '{CODEX}' AND reading >= ? AND status = 'reading'
AND julianday(last_at) >= julianday('now', '-{LIMITS_DAYS} days')
AND json_type(state, '$.codex.{usage_limits.LIMITS}') IS NULL"""  # noqa: S608 - fixed words


def mark_limits(conn: sqlite3.Connection) -> int:
    """Make stale the recent Codex runs whose rollouts were read without the limits they name.

    Only a run whose transcript still holds what was read, as `mark_questions`. How many
    runs it marked.
    """

    return _mark(conn, _LIMITS_UNREAD)


def _mark(conn: sqlite3.Connection, query: str) -> int:
    """Make stale the runs a query finds by `READING`, but those that cannot be read again."""

    return _make_stale(
        conn,
        [
            int(run_id)
            for run_id, path, offset in conn.execute(query, (READING,))
            if transcript_roots.readable(str(path)) and rollouts.holds(str(path), int(offset))
        ],
    )


def _make_stale(conn: sqlite3.Connection, runs: list[int]) -> int:
    if runs:
        with write_transaction(conn):
            conn.executemany(
                "UPDATE usage_runs SET reading = 0, reread_refused = NULL,"
                " refused_reading = NULL WHERE id = ?",
                [(run_id,) for run_id in runs],
            )
    return len(runs)


#: The usage runs by where their reading stands: current, waiting to be read again, or
#: refused for the current reading by reason, each with how many were read again.
_READING_BY_CLASS = (
    "SELECT CASE WHEN reading >= :reading THEN 'current'"
    " WHEN reread_refused IS NOT NULL AND refused_reading >= :reading"
    " THEN 'refused:' || reread_refused ELSE 'waiting' END AS class,"
    " COUNT(*), COALESCE(SUM(reread_at IS NOT NULL), 0)"
    " FROM usage_runs GROUP BY class ORDER BY class"
)


@dataclasses.dataclass(frozen=True)
class Standing:
    """Where reading the runs again stands, as the runs say it."""

    current: int
    waiting: int
    #: Runs read again at some time, whatever they are now.
    reread: int
    #: Runs refused for the current reading, by reason, in the reasons' order.
    refused: dict[str, int]

    def listed(self) -> str:
        return ", ".join(f"{reason} {count}" for reason, count in self.refused.items())

    def describe(self) -> str:
        return (
            f"{self.current} usage run(s) current, {self.waiting} stale and waiting to be read"
            f" again, {self.reread} read again; "
            + (f"not readable again: {self.listed()}" if self.refused else "none refused")
        )


def standing(conn: sqlite3.Connection) -> Standing:
    """Where reading the runs again stands. One query."""

    found = conn.execute(_READING_BY_CLASS, {"reading": READING}).fetchall()
    counts = {str(name): int(count) for name, count, _again in found}
    current = counts.pop("current", 0)
    waiting = counts.pop("waiting", 0)
    return Standing(
        current,
        waiting,
        sum(int(again) for _name, _count, again in found),
        {name.removeprefix("refused:"): count for name, count in counts.items()},
    )


@dataclasses.dataclass(frozen=True)
class _Prepared:
    """One run whose discovery spent the pass. Never keep a settled finder."""

    inputs: tuple
    target: Target | None
    coverage: liveness.Coverage


class Reader:
    """One store's background reader."""

    def __init__(
        self, conn: sqlite3.Connection, store_path: str, keep: usage_limits.Keep | None = None
    ) -> None:
        """`keep` is the `Collector`'s."""

        self.collector = Collector(conn, store_path, keep)
        self._keeps_limits = keep is not None
        #: A collector of its own: the targets it finds settle nothing for the live one.
        self._history = Collector(conn, store_path, keep)
        self.conn = conn
        self.store_path = store_path
        #: The prices the runs without a cost were last checked against.
        self._priced = ""
        self._corrected = False
        self._prepared: _Prepared | None = None
        self._roots: tuple[str, ...] = ()
        #: A run read in part and how far it got: resumed first.
        self._unfinished: tuple[int, Rereading] | None = None
        #: Runs whose reading in part was dropped because they moved: they go last.
        self._moving: set[int] = set()
        #: The waiting runs in the order they are read, by id, each with its session and
        #: agent, and when they were looked up.
        self._queue: dict[int, tuple[str, str]] = {}
        self._queued_at = 0.0
        #: What this reader did: runs read again, and runs refused for the current reading.
        self.rebuilt = 0
        self.refused = 0

    def run_pass(self, report: Callable[[str], None], seconds: float = PASS_SECONDS) -> bool:
        """Read what is new, then stale runs, each for about `seconds`; whether anything is left."""

        price_updates.load(self.store_path)
        if self._priced != usage_prices.book():
            mark_priced(self.conn)
            self._priced = usage_prices.book()
            # A run read in part so far was priced by the former prices up to there.
            self._unfinished = None
        if not self._corrected and os.path.isfile(liveness.path_for(self.store_path)):
            mark_questions(self.conn)
            mark_copies(self.conn)
            mark_rewritten(self.conn)
            if self._keeps_limits:
                mark_limits(self.conn)
            self._corrected = True
        self._recount()
        if self.collector.run_pass(report, seconds):
            self._prepared = None
            return True
        return self._reread(report, time.monotonic() + seconds)

    def _recount(self) -> None:
        """Make stale the runs whose requests a change of the person's own prices reaches."""

        state = own_prices.read(self.store_path)
        if not state.pending or not os.path.isfile(liveness.path_for(self.store_path)):
            return
        reached = {
            span: set(price_updates.runs_priced_by(self.conn, span.model, span.since, span.until))
            for span in state.pending
        }
        found = [
            run
            for run_id in sorted(set().union(*reached.values()))
            if (
                run := self.conn.execute(
                    "SELECT * FROM usage_runs WHERE id = ?", (run_id,)
                ).fetchone()
            )
        ]
        wanted = {(str(run["session_id"]), str(run["agent_id"])) for run in found}
        targets = {
            (target.session, target.agent): target
            for target in self._history.finder.targets(set(), wanted=wanted)
        }
        again = {
            int(run["id"])
            for run in found
            if usage_rebuild.readable(run, targets.get((run["session_id"], run["agent_id"])))
        }
        _make_stale(self.conn, sorted(again))
        kept: dict[str, int] = {}
        for own in state.prices:
            left: set[int] = set()
            within = set(price_updates.runs_priced_by(self.conn, own.model, own.since, own.until))
            for span, runs in reached.items():
                if span.model == own.model:
                    left |= (runs & within) - again
            kept[own_prices.key(own.model, own.since)] = len(left)
        own_prices.settle(self.store_path, state.pending, kept)
        self._unfinished = self._prepared = None
        self._queue = {}

    def _waiting(self) -> dict[int, tuple[str, str]]:
        """The queue, looked up anew once it is empty or `WAITING_SECONDS` old."""

        now = time.monotonic()
        if not self._queue or now - self._queued_at >= WAITING_SECONDS:
            found = [
                (int(run_id), (str(session), str(agent)))
                for run_id, session, agent in self.conn.execute(_WAITING, (READING, READING))
            ]
            found.sort(key=lambda run: run[0] in self._moving)
            self._queue, self._queued_at = dict(found), now
        return self._queue

    def _reread(self, report: Callable[[str], None], deadline: float) -> bool:
        prepared, self._prepared = self._prepared, None
        if not os.path.isfile(liveness.path_for(self.store_path)):
            return False
        if not self._waiting():
            self._unfinished = None
            return False
        if time.monotonic() >= deadline:
            return True
        if liveness.recovery_point(self.store_path) is None:
            snapshot = usage_rebuild.take_snapshot(self.conn, self.store_path)
            report(f"usage reader: recovery point before reading runs again: {snapshot}")
        if time.monotonic() >= deadline:
            return True
        # Neither a prepared target nor a partially read transcript can carry
        # permission to open a file across a change of the configured roots.
        roots = transcript_roots.read_roots()
        if roots != self._roots:
            prepared = self._unfinished = None
            self._roots = roots
        # The live pass refreshed the archive index used to count subagent time.
        self._history.finder.archives = self.collector.finder.archives
        unfinished, self._unfinished = self._unfinished, None
        if unfinished is not None:
            run_id, again = unfinished
            run = self._run(run_id)
            if run is not None and self._one(
                run, again.target, again.work.coverage, deadline, again
            ):
                return True
        if prepared is not None and self._queue and time.monotonic() < deadline:
            run = self._run(next(iter(self._queue)))
            if (
                run is not None
                and prepared.inputs == self._inputs(run)
                and self._one(run, prepared.target, prepared.coverage, deadline, None)
            ):
                return True
        waiting = list(self._queue)
        for start in range(0, len(waiting), _AT_ONCE):
            if time.monotonic() >= deadline or self._batch(
                waiting[start : start + _AT_ONCE], deadline
            ):
                return True
        return bool(self._waiting())

    def _inputs(self, run: sqlite3.Row) -> tuple:
        """A prepared target belongs only to the same run, session and allowed sources."""

        session = run["session_id"]
        owner = self.conn.execute(
            "SELECT client, transcript_path, parent_session_id FROM sessions WHERE id = ?",
            (session,),
        ).fetchone()
        return (
            run["id"],
            session,
            run["agent_id"],
            run["client"],
            run["status"],
            run["path"],
            run["read_offset"],
            tuple(owner) if owner else None,
            self.collector.finder.archives.get(session, {}).get(run["agent_id"]),
        )

    def _batch(self, waiting: list[int], deadline: float) -> bool:
        """Read these waiting runs again; whether the pass's time ended before them."""

        first = next((run for run_id in waiting if (run := self._run(run_id)) is not None), None)
        if first is None:
            return False
        inputs = self._inputs(first)
        coverage = liveness.Coverage(liveness.intervals(self.store_path))
        wanted = {self._queue[run_id] for run_id in waiting if run_id in self._queue}
        targets = {
            (found.session, found.agent): found
            for found in self._history.finder.targets(set(), wanted=wanted)
        }
        if time.monotonic() >= deadline:
            # Discovery that spends every pass would leave even the first run waiting
            # forever. Only this one target survives until the next pass.
            found = targets.get((first["session_id"], first["agent_id"]))
            self._prepared = _Prepared(inputs, found, coverage)
            return True
        for run_id in waiting:
            if time.monotonic() >= deadline:
                return True
            run = self._run(run_id)
            if run is None:
                continue
            target = targets.get((run["session_id"], run["agent_id"]))
            if self._one(run, target, coverage, deadline, None):
                return True
        return False

    def _run(self, run_id: int) -> sqlite3.Row | None:
        """The run while it still waits; one that does not leaves the queue."""

        run = self.conn.execute(_WAITING_RUN, (run_id, READING, READING)).fetchone()
        if run is None:
            self._queue.pop(run_id, None)
        return run

    def _one(
        self,
        run: sqlite3.Row,
        target: Target | None,
        coverage: liveness.Coverage,
        deadline: float,
        resume: Rereading | None,
    ) -> bool:
        """Read one waiting run again, or go on with it; whether it is left unfinished."""

        run_id = int(run["id"])
        if time.monotonic() >= deadline:
            if resume is not None:
                self._unfinished = (run_id, resume)
            return True
        line = usage_rebuild.rebuild_run(
            self._history, run, target, coverage, deadline=deadline, resume=resume
        )
        if line.rereading is not None:
            self._unfinished = (run_id, line.rereading)
            return True
        self._queue.pop(run_id, None)
        if resume is not None and line.reason == "moved":
            self._moving.add(run_id)
        elif line.outcome == usage_rebuild.REBUILT:
            self._moving.discard(run_id)
            self.rebuilt += 1
        elif line.reason not in usage_rebuild.RETRIED:
            self.refused += 1
        usage_rebuild.record_refusal(self.conn, line)
        return False


def read_all(
    store_path: str,
    say: Callable[[str], None],
    *,
    seconds: float = LINE_SECONDS,
    keep: usage_limits.Keep | None = None,
) -> dict[str, Any]:
    """Read every waiting run again, pass after pass with no pause, and report how it went.

    For `valkama migrate 3.1`, run with every session stopped, after its recovery point:
    that point is the one this process took (`liveness.recovery_point`), so no other
    snapshot is taken. After each pass of `seconds` it says the runs read again, those
    waiting, those refused and the time so far. It ends when nothing is left, or when
    Ctrl+C or a failure stops it: what a run's transaction had not committed is gone,
    every run read before stays current, and the server's reader reads the rest at its
    own pace. Never raises for either; the report says which (`stopped`). `keep` is the
    `Collector`'s.
    """

    started = time.monotonic()
    try:
        conn = open_light(store_path, store.STORE_SCHEMA_VERSION)
    except UnwritableError as refusal:
        say(f"the store could not be opened to read the runs again: {refusal}")
        return {"finished": False, "stopped": f"unwritable: {refusal}", "seconds": 0.0}
    reader = Reader(conn, store_path, keep)
    passes = 0
    stopped: str | None = None
    try:
        conn.execute(f"PRAGMA busy_timeout = {_BUSY_MS}")
        before = standing(conn)
        if not os.path.isfile(liveness.path_for(store_path)):
            stopped = "no-liveness"
            say(
                f"no liveness file beside the store: {before.waiting} run(s) wait, and nothing"
                " reads them again"
            )
        else:
            say(
                f"reading what is new, then again {before.waiting} run(s) that wait,"
                " with no pause between passes"
            )
            try:
                more = True
                while more:
                    more = reader.run_pass(say, seconds)
                    passes += 1
                    say(_progress(reader, standing(conn).waiting, time.monotonic() - started))
            except KeyboardInterrupt:
                stopped = "interrupted"
            except Exception as error:  # noqa: BLE001 -- the store stays migrated; the report says it
                stopped = f"{type(error).__name__}: {error}"
            if conn.in_transaction:
                conn.execute("ROLLBACK")
        after = standing(conn)
    finally:
        conn.close()
    elapsed = round(time.monotonic() - started, 3)
    if stopped not in (None, "no-liveness"):
        say(
            f"stopped ({stopped}) after {elapsed:.0f} s: the store is migrated, every run read"
            f" again so far is kept, and the server reads the {after.waiting} left at its pace"
        )
    say(after.describe())
    return {
        "finished": stopped is None,
        "stopped": stopped,
        "seconds": elapsed,
        "passes": passes,
        "rebuilt": reader.rebuilt,
        "refused": reader.refused,
        "standing": dataclasses.asdict(after),
        "summary": after.describe(),
    }


def _progress(reader: Reader, waiting: int, elapsed: float) -> str:
    return (
        f"read again {reader.rebuilt} run(s), {waiting} waiting, {reader.refused} refused,"
        f" {elapsed:.0f} s"
    )
