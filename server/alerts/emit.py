"""Deciding that an alert is due, and delivering it after the write that raised it.

An alert is tied to a write, never to a read of the store. The process that wrote
is alive at that moment and knows what it did, so nothing has to keep running to
notice, and a restart replays nothing: at most once, by construction. A process
killed between the commit and the toast loses the toast and keeps the question,
which still waits in the owner's list.

What a call wrote is read from the history rows that carry its `call_id`, not
from the name of the tool. That covers a transition inside
`apply_work_item_changes` and a close by `merge_work_items` with no table of
tools to keep. Only an agent's write raises an alert: the owner does not need to
be told what they just did. One write of the owner's is told all the same: the approval of a
script, since a press by an agent that drives the browser reads as the owner's. Its toast
heeds neither the page in focus, which such an agent has, nor the settings it could change,
beyond the language and how much a toast says. Any write can take one back: an answered question
removes the toast that asked it, whoever answered.

The writer prepares each notification on its own connection. After the 2.5-second
window the emitter rechecks each question in a separate read-only connection: another
process may already have answered it. Each owner question keeps its own tag and expiry.
Repeated news about the same request shares one notification. Other item events can
share a summary.

The thread. `threading.Timer` is the library's one-shot wait, but it can neither
be extended by a later event nor told to fire early, so this waits on an event
with a timeout. The thread exists only while something is due and is not a
daemon: a daemon thread is stopped abruptly at shutdown and would lose the
question asked just before a session ended. `atexit` cannot shorten the wait,
because the interpreter joins non-daemon threads before it runs `atexit`
callbacks, so the surface that owns the process calls `flush` when its client is
gone. Any other way out still delivers, at the end of the window.
"""

from __future__ import annotations

import http.client
import json
import sqlite3
import threading
import time
from collections.abc import Iterable
from contextlib import closing
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from urllib.parse import urlencode

from ..executions import results as execution_results
from ..ops import configuration, toast
from ..planning import calls, model, questions, read_model, watch_scripts
from . import messages
from . import settings as alert_settings

#: How long events gather before they go out; see the module's note.
WINDOW = 2.5
#: How long the listener is given to say whether a page already shows the item.
PRESENCE_TIMEOUT = 0.15

_CLOSED_QUESTION = frozenset({"request_answered", "request_declined", "request_expired"})
_REVIEW = "review"


@dataclass(frozen=True)
class Show:
    """One toast the owner should see."""

    tag: str
    message: messages.Message
    #: The item it is about; `None` for the quota's toast and an approval's, which no page
    #: silences and no summary of items takes in.
    work_item_id: str | None
    #: What a summary of this and other toasts is written with.
    settings: alert_settings.Settings
    #: A question is also shown by the panel of open questions, not only by its card.
    question: bool = False
    request_id: str | None = None
    database: str | None = None


@dataclass(frozen=True)
class TakeBack:
    """One toast that no longer says anything true."""

    tag: str


Due = Show | TakeBack


def _category_before(conn: sqlite3.Connection, item: sqlite3.Row, first_move: int) -> str | None:
    """The category an item stood in before this call moved it, from its history.

    Every state an item enters is written down as one of `model.STATE_ENTRY_ACTIONS`.
    A `created` or `transitioned` row's detail starts with the state's key; a key
    cannot hold a colon, and what follows one is the reason. An `opened` row is a
    container that came to stand accepted and open, in no category: its detail is
    only a reason.
    """

    before = conn.execute(
        "SELECT action, detail FROM work_item_events WHERE work_item_id=? AND id<?"
        " AND action IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 1",
        (item["work_item_id"], first_move, json.dumps(model.STATE_ENTRY_ACTIONS)),
    ).fetchone()
    if before is None or before["action"] == "opened":
        return None
    state = conn.execute(
        "SELECT category FROM workflow_states WHERE workflow_id=? AND key=?",
        (item["workflow_id"], str(before["detail"]).partition(":")[0].strip()),
    ).fetchone()
    return None if state is None else str(state["category"])


def question_tag(request_id: str) -> str:
    """One local owner's toast for precisely this request, across writing processes."""
    return f"owner:{request_id}"


def _still_waiting(due: Show) -> bool:
    if not due.database or not due.request_id:
        return True
    # Another process can answer during the coalescing window. Read without opening or migrating a store.
    try:
        uri = Path(due.database).as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True, timeout=0.15)) as conn:
            return (
                conn.execute(
                    "SELECT 1 FROM work_item_requests WHERE request_id=? AND status='pending'"
                    " AND (expires_at IS NULL OR julianday(expires_at)>julianday('now'))",
                    (due.request_id,),
                ).fetchone()
                is not None
            )
    except OSError, sqlite3.Error, ValueError:
        return False


def _question(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    reference: str,
    request_id: str,
    open_rows: list[sqlite3.Row],
    settings: alert_settings.Settings,
) -> Show:
    request = conn.execute(
        "SELECT kind,prompt,expires_at FROM work_item_requests WHERE request_id=?", (request_id,)
    ).fetchone()
    database = next(
        (name for _, alias, name in conn.execute("PRAGMA database_list") if alias == "main"), ""
    )
    tag = question_tag(request_id)
    return Show(
        tag=tag,
        request_id=request_id,
        database=database,
        message=messages.build(
            "question",
            reference=reference,
            title=str(item["title"]),
            settings=settings,
            kind=str(request["kind"]),
            open_questions=len(open_rows),
            request_id=request_id,
            prompt=str(request["prompt"]),
            expires_at=request["expires_at"],
            tag=tag,
            logo=toast.logo_uri(),
        ),
        work_item_id=str(item["work_item_id"]),
        question=True,
        settings=settings,
    )


def _plain(
    event: str,
    item: sqlite3.Row,
    reference: str,
    settings: alert_settings.Settings,
) -> Show:
    return Show(
        tag=reference,
        message=messages.build(
            event,
            reference=reference,
            title=str(item["title"]),
            settings=settings,
            logo=toast.logo_uri(),
        ),
        work_item_id=str(item["work_item_id"]),
        settings=settings,
    )


def _item_dues(
    conn: sqlite3.Connection,
    work_item_id: str,
    events: list[sqlite3.Row],
    settings: alert_settings.Settings | None,
) -> list[Due]:
    item = read_model.item_by_id(conn, work_item_id)
    reference = read_model.reference(conn, item)
    state = read_model.state_by_id(conn, str(item["state_id"]))
    moves = [int(event["id"]) for event in events if event["action"] == "transitioned"]
    created, reviews = _asked(
        conn, [str(event["detail"]) for event in events if event["action"] == "request_created"]
    )
    open_rows = questions.open_rows(conn, work_item_id)
    # A decision its recommendation answered in the write that asked it waits for nobody.
    still_open = {str(row["request_id"]) for row in open_rows}
    created = [request_id for request_id in created if request_id in still_open]
    # Work enters review by a move, which asks its question; a merge into work standing in
    # review asks one without a move, and that question is the same news.
    review_asked = any(request_id in still_open for request_id in reviews)
    born = {str(event["detail"]) for event in events if event["action"] == "request_created"}
    closed = dict.fromkeys(
        str(event["detail"]) for event in events if event["action"] in _CLOSED_QUESTION
    )
    dues: list[Due] = [
        TakeBack(question_tag(identity)) for identity in closed if identity not in born
    ]
    closing = (moves and state["is_terminal"]) or any(
        event["action"] in _CLOSED_QUESTION for event in events
    )
    if closing and not open_rows:
        dues.append(TakeBack(reference))
    if settings is None:
        return dues
    if created and open_rows:
        if alert_settings.wants(settings, "question"):
            dues.extend(
                _question(conn, item, reference, identity, open_rows, settings)
                for identity in dict.fromkeys(created)
            )
    elif (
        state["category"] == _REVIEW
        and alert_settings.wants(settings, _REVIEW)
        and (_category_before(conn, item, moves[0]) != _REVIEW if moves else review_asked)
    ):
        dues.append(_plain(_REVIEW, item, reference, settings))
    return dues


def _asked(conn: sqlite3.Connection, created: list[str]) -> tuple[list[str], set[str]]:
    """The questions a write asked that are news of their own, of the requests it created,
    and apart from them the questions of review it asked.

    A move into review asks the owner what to check in the same write, and that
    question is the move's news: the move raises the review toast, which the
    owner's `review` setting turns on and off. A merge that asks one on work already in
    review raises that toast too. Any other question the write asked is a question toast,
    and stands above the move.
    """

    if not created:
        return [], set()
    review = {
        str(row[0])
        for row in conn.execute(
            "SELECT request_id FROM work_item_requests WHERE purpose = ?"
            " AND request_id IN (SELECT value FROM json_each(?))",
            (_REVIEW, json.dumps(created)),
        )
    }
    return [request_id for request_id in created if request_id not in review], review


#: What a call wrote that can be news for the owner's alert: its moves, and what it did
#: to the requests that ask the owner.
_OWNER_NEWS = (
    "SELECT e.id,e.work_item_id,e.action,e.detail FROM work_item_events e WHERE e.call_id=?"  # noqa: S608 - constant text
    " AND e.action IN"
    " ('request_created','request_answered','request_declined','request_expired','transitioned')"
    " AND NOT EXISTS (SELECT 1 FROM work_item_requests r"
    " WHERE r.request_id = e.detail AND NOT (" + questions.OWNER_ASKED + "))"
    " ORDER BY e.id"
)


def _approvals(conn: sqlite3.Connection, call_id: int) -> list[Due]:
    """A toast for each script the call approved: about no item, so no open page silences it
    and no summary takes it in."""

    approved = watch_scripts.approved_by(conn, call_id)
    if not approved:
        return []
    settings = alert_settings.read(conn)
    return [
        Show(
            tag=f"script:{script_hash[:32]}",
            message=messages.approved(
                script_hash, command, reference, settings, logo=toast.logo_uri()
            ),
            work_item_id=None,
            settings=settings,
        )
        for script_hash, command, reference in approved
    ]


def _write_dues(conn: sqlite3.Connection) -> list[Due]:
    written = calls.written(conn)
    if written is None:
        return []
    return [*_approvals(conn, written[0]), *_news_dues(conn, written[0])]


def _news_dues(conn: sqlite3.Connection, call_id: int) -> list[Due]:
    # Only a request that asks the owner is news for the owner's alert: a list on a
    # comment waits for nobody and a request asked of an agent session waits for that
    # session. Left in, either beside a real question would raise or take back that
    # question's toast.
    events = conn.execute(_OWNER_NEWS, (call_id,)).fetchall()
    if not events:
        return []
    by_item: dict[str, list[sqlite3.Row]] = {}
    for event in events:
        by_item.setdefault(str(event["work_item_id"]), []).append(event)
    settings = alert_settings.read(conn) if calls.from_agent() else None
    dues = [
        due
        for work_item_id, written_events in by_item.items()
        for due in _item_dues(conn, work_item_id, written_events, settings)
    ]
    # A summary names several items under its own tag, so no item's removal reaches
    # it. It says answers are waiting, which stops being true only here.
    if any(isinstance(due, TakeBack) for due in dues) and not questions.open_rows(conn):
        dues.append(TakeBack(messages.SUMMARY_TAG))
    return dues


def due_after_write(conn: sqlite3.Connection) -> list[Due]:
    """What the call in progress owes the owner. Reads only, and never raises.

    To be called while the call is still bound. A failure here is a line in the log:
    an alert is never worth a failed write. Where toasts are switched off nothing is
    read, gathered or asked, so no thread starts and no listener is called.
    """

    if not toast.active():
        return []
    try:
        return _write_dues(conn)
    except Exception as error:  # noqa: BLE001 -- nothing about an alert may break a write
        toast.log(f"alert not decided: {type(error).__name__}: {error}")
        return []


def _reap_dues(conn: sqlite3.Connection, ended: list[dict]) -> list[Due]:
    settings = alert_settings.read(conn)
    dues: list[Due] = []
    event = "launchFailed"
    for launch in ended:
        # A launch moves nothing: the agent it ran moves its work into review, and that
        # move raises its own toast. What a launch can still owe is word of its failure.
        if launch["result"]["outcome"] not in execution_results.FAILED_OUTCOMES:
            continue
        if alert_settings.wants(settings, event):
            reference = str(launch["reference"])
            dues.append(_plain(event, read_model.item_row(conn, reference), reference, settings))
    return dues


def after_reap(conn: sqlite3.Connection, ended: list[dict]) -> None:
    """Tell the owner what the launches that just ended owe them. Never raises.

    The reaper writes outside any bound call, and hands over each launch once, so a
    later pass has nothing to repeat.
    """

    if not toast.active() or not ended:
        return
    try:
        dues = _reap_dues(conn, ended)
    except Exception as error:  # noqa: BLE001 -- nothing about an alert may stop the reaper
        toast.log(f"alert not decided after a launch: {type(error).__name__}: {error}")
        return
    send(dues)


def listener_sees(work_item_id: str, *, question: bool, request_id: str | None = None) -> bool:
    """Whether a page in focus already shows this. No answer is a no: then no page is open."""

    query = {"work_item": work_item_id, **({"hub": "1"} if question else {})}
    if request_id is not None:
        query["request_id"] = request_id
    connection = http.client.HTTPConnection(
        "127.0.0.1", configuration.listener_port(), timeout=PRESENCE_TIMEOUT
    )
    try:
        connection.request("GET", f"/api/alerts/presence?{urlencode(query)}")
        response = connection.getresponse()
        answer = json.loads(response.read(256)) if response.status == 200 else None
    except OSError, http.client.HTTPException, ValueError:
        return False
    finally:
        connection.close()
    return isinstance(answer, dict) and answer.get("visible") is True


class Emitter:
    """Gathers dues for a window and delivers them from a thread of its own."""

    def __init__(self, *, window: float = WINDOW) -> None:
        self._window = window
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._pending: dict[str, Show] = {}
        self._removals: list[str] = []
        self._sent_requests: dict[str, None] = {}
        self._deadline: float | None = None
        self._flushing = False
        self._thread: threading.Thread | None = None

    def submit(self, dues: Iterable[Due]) -> None:
        """Take dues and return at once; the thread does everything that can wait."""

        with self._lock:
            for due in dues:
                current = self._pending.pop(due.tag, None)
                if isinstance(due, TakeBack):
                    # The worker may already be awaiting this question's native acknowledgement.
                    toast.cancel_question(due.tag)
                    self._removals.append(due.tag)
                elif current is not None and current.question and not due.question:
                    # The open question is what the owner still has to act on.
                    self._pending[due.tag] = current
                else:
                    self._pending[due.tag] = due
            if not self._pending:
                self._deadline = None
            elif self._deadline is None:
                self._deadline = time.monotonic() + self._window
            if not self._pending and not self._removals:
                return
            self._wake.set()
            if self._thread is not None:
                return
            try:
                worker = threading.Thread(target=self._run, name="valkama-alerts")
                worker.start()
            except (OSError, RuntimeError) as error:
                # The caller has already committed. Drop this undeliverable window
                # and let the next one try again with a new worker.
                failure = type(error).__name__
                self._pending.clear()
                self._removals.clear()
                self._deadline = None
            else:
                self._thread = worker
                return
        toast.log(f"alert worker did not start: {failure}")

    def flush(self, wait: float = 0.0) -> None:
        """End the window now, waiting up to `wait` seconds for the delivery."""

        with self._lock:
            thread = self._thread
            if thread is None:
                return
            self._flushing = True
            self._wake.set()
        if wait:
            thread.join(wait)

    def _run(self) -> None:
        while True:
            self._wake.clear()
            with self._lock:
                removals, self._removals = self._removals, []
                now = time.monotonic()
                ready = self._deadline is not None and (self._flushing or now >= self._deadline)
                shows = list(self._pending.values()) if ready else []
                if ready:
                    self._pending.clear()
                    self._deadline = None
                delay = None if self._deadline is None else self._deadline - now
                if not removals and not shows and delay is None:
                    self._flushing = False
                    self._thread = None
                    return
            if removals or shows:
                self._deliver(removals, shows)
            else:
                self._wake.wait(delay)

    def _deliver(self, removals: list[str], shows: list[Show]) -> None:
        try:
            for tag in removals:
                toast.remove(tag, messages.GROUP)
                self._sent_requests.pop(tag, None)
            for due in shows:
                if due.work_item_id is None:
                    toast.show(due.message)
            unseen = [
                due
                for due in shows
                if due.work_item_id is not None
                and not (
                    listener_sees(due.work_item_id, question=True, request_id=due.request_id)
                    if due.request_id is not None
                    else listener_sees(due.work_item_id, question=due.question)
                )
            ]
            asked_items = {due.work_item_id for due in unseen if due.question}
            for due in unseen:
                if due.question and due.tag not in self._sent_requests:
                    if toast.show_question(due.message, partial(_still_waiting, due)):
                        self._sent_requests[due.tag] = None
                        if len(self._sent_requests) > 2048:
                            self._sent_requests.pop(next(iter(self._sent_requests)))
            unseen = [
                due for due in unseen if not due.question and due.work_item_id not in asked_items
            ]
            if len(unseen) == 1:
                toast.show(unseen[0].message)
            elif unseen:
                toast.show(
                    messages.summary(
                        [due.tag for due in unseen],
                        questions=sum(due.question for due in unseen),
                        settings=unseen[-1].settings,
                        logo=toast.logo_uri(),
                    )
                )
        except Exception as error:  # noqa: BLE001 -- this thread has no caller to raise to
            toast.log(f"alert not delivered: {type(error).__name__}: {error}")


#: The one this process delivers through; read it through this module, so a test
#: that swaps it reaches every caller.
EMITTER = Emitter()


def send(dues: Iterable[Due]) -> None:
    EMITTER.submit(dues)


def flush() -> None:
    EMITTER.flush()


def after_write(conn: sqlite3.Connection) -> None:
    """For a surface whose write is already committed, with the call still bound."""

    send(due_after_write(conn))
