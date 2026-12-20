"""Change fan-out shared by every surface.

One watcher registry shared by the surfaces. All three
surfaces publish through the same instance, so this cannot live inside any one
of them without making the other two import it.
"""

from __future__ import annotations

import contextlib
import queue
import threading
import time

from .alerts import emit as alert_emit
from .executions.lifecycle import reap_launches
from .runner import warn_launch
from .store import connect


def reap_finished_launches(conn) -> list[dict]:
    """Reap without an outer transaction.

    Each launch commits its verdict with its session endings, then writes the
    note separately. A busy store can defer a verdict to a later pass. Only
    the endings handed back here are ready to notify streams and the owner.
    """

    try:
        ended = reap_launches(conn)
        if conn.in_transaction:
            conn.commit()
        return ended
    except Exception:
        conn.rollback()
        raise


class Watchers:
    """Fan out board changes to open event streams.

    Agents write to the database from their own processes, so this server
    cannot be told about their changes directly. SQLite's data_version counter
    bumps whenever *another* connection commits, which makes noticing a change
    an O(1) pragma rather than a query, and the board is only rebuilt and
    pushed when something actually happened.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._queues: list[queue.Queue[str]] = []
        #: The last reap failure reported, so a fault that repeats every two
        #: seconds is one line rather than a console full of copies.
        self._reported_reap_failure = ""

    def subscribe(self) -> queue.Queue[str]:
        stream: queue.Queue[str] = queue.Queue(maxsize=1)
        with self._lock:
            self._queues.append(stream)
        return stream

    def unsubscribe(self, stream: queue.Queue[str]) -> None:
        with self._lock:
            if stream in self._queues:
                self._queues.remove(stream)

    def publish(self, message: str) -> None:
        with self._lock:
            listeners = list(self._queues)
        for stream in listeners:
            # A wakeup asks for the latest snapshot. One pending wake covers
            # every commit until the subscriber takes it, before its next read.
            with contextlib.suppress(queue.Full):
                stream.put_nowait(message)

    def _report_reap_failure(self, failure: BaseException) -> None:
        """Say a reap cycle failed, once per distinct failure.

        This thread has no caller to return to and no logger, and its own
        channel carries board changes rather than diagnostics, so stderr is
        where it says what it found — the same place the listener reports a
        missing build. Deduplicated because the interesting fact is that reaping
        broke, and a locked store would otherwise repeat it every two seconds
        for as long as the platform runs.
        """

        text = f"{type(failure).__name__}: {failure}"
        if text == self._reported_reap_failure:
            return
        self._reported_reap_failure = text
        warn_launch(f"reaping finished launches failed: {text}")

    def run(
        self,
        interval: float = 0.4,
        cycles: int | None = None,
        *,
        alerts: bool = True,
        store_path: str | None = None,
    ) -> None:
        """Watch for change until the process ends.

        `cycles` bounds the loop so a test can run it to completion; the server
        passes nothing and this never returns. `alerts` is whether a launch that
        ended tells the owner: not from a second listener on another port, whose
        store and links are not the ones the owner's toast would lead to.
        """

        # The thread's own connection, for the life of the process when `cycles` is
        # None; closed when a bounded run returns.
        with contextlib.closing(
            connect(store_path) if store_path is not None else connect()
        ) as conn:
            version = conn.execute("PRAGMA data_version").fetchone()[0]
            ticks = 0
            while cycles is None or ticks < cycles:
                time.sleep(interval)
                ticks += 1
                # A launch that ended has to be noticed even when nobody is looking:
                # its card owes a session status and a comment.
                # One failed cycle must not end the thread that owes every later
                # one — reaping, the alert of a failed launch, and every change notification
                # a stream is waiting on all live here — so a failure is reported
                # and the loop goes on. The helper keeps its own rollback-and-raise
                # contract; the isolation belongs to the thing that must not die.
                if ticks % 5 == 0:
                    try:
                        reaped = reap_finished_launches(conn)
                    except Exception as failure:  # noqa: BLE001 -- this loop is the boundary
                        self._report_reap_failure(failure)
                    else:
                        self._reported_reap_failure = ""
                        if reaped:
                            if alerts:
                                try:
                                    alert_emit.after_reap(conn, reaped)
                                except Exception as failure:  # noqa: BLE001 -- an alert must not stop the reaper
                                    self._report_reap_failure(failure)
                            version = conn.execute("PRAGMA data_version").fetchone()[0]
                            self.publish("changed")
                            continue
                with self._lock:
                    idle = not self._queues
                if idle:
                    continue
                current = conn.execute("PRAGMA data_version").fetchone()[0]
                if current != version:
                    version = current
                    self.publish("changed")


WATCHERS = Watchers()
