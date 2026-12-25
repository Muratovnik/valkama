"""Durable requests with independent revisions and read-only expiry.

A request asks the owner, or, with an `addressee`, one top-level agent session
(`ask_sessions`). Only that session answers or declines one asked of it, from its
conversation or any of its subagents, and only the session that asked it, or Valkama,
withdraws it. A session that ended or went quiet past its lease answers nothing: its
requests read expired with `session_gone` while it stays so, and wait again when it
resumes. That reason is read, never stored, as `deadline` is. Closing the item ends
every request still pending on it, stored as done or cancelled (`questions.end`).

A question with a purpose, such as the one a move into review asks, is the owner's
to answer, in Valkama; its answer is carried out in the write that gives it
(`carry_out`), so it is never declined or changed, and only the session that asked
it withdraws it. A question about a write that waits for the owner (`pending`) carries
that write out, declines it or drops it, by its point (`CARRIERS`); the answer about a
triage review's group of findings is carried out by `groups.carry_out`, and its
withdrawal dissolves the group (`groups.withdrawn`). A question whose options carry
Valkama writes (`option_actions`) is answered the same way: only by the owner, in
Valkama, never declined or changed, and its answer carries out the chosen option's writes.
The hold of a goal that starts on the owner's word (`start_word`) is a question too: only
its one answer from the owner, or an agent's `set_start` with the owner's words, lifts it.

A decision recommends an answer in every required field. Where the owner's setting
leaves decisions to the agent, an agent's decision to the owner is answered by those
recommendations in the write that asks it (`create`).
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

from .. import utc_time
from ..sqlite_snapshot import atomic_write
from . import (
    calls,
    closing,
    composed,
    consent,
    decisions,
    deferral,
    groups,
    leases,
    model,
    option_actions,
    participation,
    pending,
    proposals,
    questions,
    read_model,
    request_model,
    service,
    split,
    start_word,
    states,
    store,
    waiting,
    watch_scripts,
    words,
)

#: How many questions a read of one item carries; `questions.total` says the rest.
ITEM_QUESTIONS = 5
#: The longest prompt a question carries.
PROMPT_LIMIT = 8000
#: The longest session or execution id a question names.
SESSION_ID_LIMIT = 128
#: How many sessions an agent's call asks at once (`addressees`).
MOST_ADDRESSEES = 5
#: How often one session may ask one other session within the hour.
MOST_ASKS_PER_HOUR = 3
#: The most requests one page of a list holds: the person's list reads every page.
PAGE = 200

#: The requests one session's confirmed calls asked of one other session within the last
#: hour, counted by their `request_created` events: from the requests asked of that
#: session, each event found among its item's.
_ASKED_THIS_HOUR = (
    "SELECT COUNT(*) FROM work_item_requests r"  # noqa: S608 - only the fixed UTC format
    " JOIN work_item_events e ON e.work_item_id = r.work_item_id"
    " AND e.action = 'request_created' AND e.detail = r.request_id"
    " JOIN execution_events c ON c.id = e.call_id"
    " WHERE r.addressee = ? AND c.session_id = ? AND c.identity_state = ?"
    f" AND e.created_at >= strftime('{utc_time.SECONDS}','now','-1 hour')"
)

#: The author of an outgoing question is the browser call that wrote it, never the
#: name it signed. Match the request across merges, which keep that event in place.
_BROWSER_ASKED = (
    "r.addressee IS NOT NULL AND EXISTS (SELECT 1 FROM work_item_events e"
    " JOIN execution_events c ON c.id = e.call_id"
    " WHERE e.action = 'request_created' AND e.detail = r.request_id"
    " AND c.identity_source = ?)"
)


def _row(conn: sqlite3.Connection, identity: object) -> sqlite3.Row:
    """A request by its id, or by the start of one no other request of the store begins.

    The store is every space's, so a start unique in it is unique in its space.
    """

    request_id = questions.request_id(conn, identity)
    row = conn.execute(
        "SELECT * FROM work_item_requests WHERE request_id=?", (request_id,)
    ).fetchone()
    if row is None:
        raise model.RequestNotFoundError("that request does not exist")
    return row


def _expired(conn: sqlite3.Connection, row: sqlite3.Row, at: str) -> str | None:
    """Why a request no longer waits for an answer, or None while it still does.

    What lapses any request is `questions.lapse`; a request asked of an agent
    session lapses as well while that session is gone (`session_gone`), read
    rather than written, so it waits again once the session is back.
    """

    reason = questions.expired(conn, str(row["request_id"]), at)
    if reason is not None or row["status"] != "pending":
        return reason
    addressee = _addressee(row)
    if addressee is not None and not leases.session_live(
        conn.execute(
            "SELECT status, ended_at, last_seen FROM sessions WHERE id=?", (addressee,)
        ).fetchone(),
        settings=participation.load(conn),
    ):
        return "session_gone"
    return None


def _addressee(row: sqlite3.Row) -> str | None:
    """The agent session a request row asks; None for the owner, as on a store from before."""

    # `in` on a row reads its values, so its column names are asked for by name.
    columns = row.keys()
    return row["addressee"] if "addressee" in columns else None


def _present(conn: sqlite3.Connection, row: sqlite3.Row, at: str) -> dict:
    item = read_model.item_by_id(conn, row["work_item_id"])
    reason = _expired(conn, row, at)
    parts = request_model.split_answers(
        json.loads(row["answers_json"]) if row["answers_json"] is not None else None
    )
    # `in` on a row reads its values, so its column names are asked for by name.
    columns = row.keys()
    return {
        "request_id": row["request_id"],
        "work_item_id": row["work_item_id"],
        "reference": read_model.reference(conn, item),
        "title": item["title"],
        "kind": row["kind"],
        "prompt": row["prompt"],
        # The key and values of a prompt the service composed; null on one an agent wrote,
        # on one stored before keys and on an attached store from before them.
        "prompt_message": _prompt_message(row, columns, item),
        "fields": json.loads(row["fields_json"]),
        "answers": parts["answers"],
        "own": parts["own"],
        "field_notes": parts["field_notes"],
        "note": parts["note"],
        # An attached store from before answers had versions is read as it is:
        # what it answered, it answered once.
        "answer_version": int(row["answer_version"])
        if "answer_version" in columns
        else int(row["status"] == "answered"),
        "status": "expired" if reason else row["status"],
        "author": row["author"],
        "answered_by": row["answered_by"],
        "execution_id": row["execution_id"],
        "session_id": row["session_id"],
        # The agent session asked instead of the owner; an attached store from before
        # such requests has none.
        "addressee": _addressee(row),
        "expires_at": row["expires_at"],
        "created_at": row["created_at"],
        "resolved_at": row["resolved_at"],
        "revision": int(row["revision"]),
        "expired_reason": reason,
        # The comment a list stands under; an attached store from before lists has none.
        "comment_id": row["comment_id"] if "comment_id" in columns else None,
        # What the owner's answer carries out; an attached store from before has none.
        "purpose": row["purpose"] if "purpose" in columns else None,
        # The write waiting for the owner the question is about, only on such a question.
        **_action_part(conn, row),
        # What the answer carried out of its options' actions, only on such an answer.
        **(
            {"option_results": json.loads(row["option_results"])}
            if "option_results" in columns and row["option_results"]
            else {}
        ),
    }


def _prompt_message(row: sqlite3.Row, columns: Sequence[str], item: sqlite3.Row) -> dict | None:
    if "prompt_key" not in columns or row["prompt_key"] is None:
        return None
    key = str(row["prompt_key"])
    read = {"kind": closing.container_word(item)} if key in composed.READ_WITH else {}
    return {"key": key, "values": {**json.loads(row["prompt_values"]), **read}}


def _action_part(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    """The `action` of a question about a write that waits for the owner; nothing on any other."""

    action = pending.of_request(row)
    if action is None:
        return {}
    return {"action": pending.part(conn, action, _purpose(row), str(row["author"]))}


def get(conn: sqlite3.Connection, identity: object, *, replies: bool = False) -> dict:
    """One whole request; with `replies`, also every reply in its thread, oldest first.

    Only the agent's read asks for the thread: the interface and an export read
    those replies among the item's comments, and a strict reader of the interface
    refuses a key it does not know. `decided` comes with it for the same reason.
    """

    [record] = _complete(conn, [_present(conn, _row(conn, identity), request_model.now())])
    if not replies:
        return record
    # A store older than question threads has no reply to read.
    thread = (
        read_model.request_replies(conn, record["request_id"])
        if store.has_table(conn, "work_item_request_answers")
        else []
    )
    return {**_decided(conn, record), "replies": thread}


def _decided(conn: sqlite3.Connection, record: dict) -> dict:
    """The record with `decided`, what the owner's answer made of an agent's proposal, on
    an answered question that carries one; for an agent's reads alone, as `replies` is."""

    action = record.get("action")
    if action is None or record["status"] != "answered" or action["asked_by"] == pending.VALKAMA:
        return record
    # The record keeps no kind or arguments of the write, which say what was asked for.
    stored = pending.get(conn, str(action["id"]))
    asked = {"kind": stored.kind, "params": stored.params, "proposed": stored.proposed}
    said = proposals.told(stored.point, asked, stored.outcome, record["answers"] or {})
    return record if said is None else {**record, "decided": said}


def _complete(conn: sqlite3.Connection, records: list[dict]) -> list[dict]:
    """Requests with who closed each one and the answers each current one replaced, and
    beside an open one whose answer carries out something, whose start its work waits on."""

    completed = _with_history(conn, questions.with_by_person(conn, records))
    asked = [one for one in completed if one["purpose"] and one["status"] == "pending"]
    waited = start_word.waited_on(conn, [str(one["work_item_id"]) for one in asked])
    for one in asked:
        if one["work_item_id"] in waited:
            one["waits_on"] = waited[one["work_item_id"]]
    by_id = {
        record["request_id"]: record
        for record in completed
        if record["status"] in {"answered", "declined"}
    }
    if by_id:
        from ..hooks import receipts
        from ..store_identity.metadata import database_file

        store_path = database_file(conn)
        # Only the newest response belongs to the answer this read displays.
        answers = conn.execute(
            "SELECT detail, MAX(id) FROM work_item_events"
            " WHERE action IN ('request_answered','request_changed','request_declined')"
            " AND detail IN (SELECT value FROM json_each(?)) GROUP BY detail",
            (json.dumps(list(by_id)),),
        ).fetchall()
        deliveries = receipts.read(conn, store_path, (("event", event) for _, event in answers))
        for identity, event in answers:
            if delivery := deliveries.get(("event", event)):
                by_id[identity]["delivery"] = delivery
    return completed


def _with_history(conn: sqlite3.Connection, records: list[dict]) -> list[dict]:
    """Requests with the answers each current answer replaced, oldest first.

    Each version is read as the current answer is, with `by_person` from the
    call that gave it, and null, as on a comment, for a version no call gave.
    One statement for every request of a read.
    """

    versions: dict[str, list[dict]] = {}
    changed = [record["request_id"] for record in records if record["answer_version"] >= 2]
    if changed and store.has_table(conn, "work_item_request_answers"):
        for row in conn.execute(
            "SELECT a.request_id, a.version, a.answers_json, a.answered_by, a.answered_at,"
            " a.call_id, c.identity_source FROM work_item_request_answers a"
            " LEFT JOIN execution_events c ON c.id = a.call_id"
            " WHERE a.request_id IN (SELECT value FROM json_each(?))"
            " ORDER BY a.request_id, a.version",
            (json.dumps(changed),),
        ):
            versions.setdefault(str(row["request_id"]), []).append(
                {
                    "version": int(row["version"]),
                    **request_model.split_answers(json.loads(row["answers_json"])),
                    "answered_by": row["answered_by"],
                    "answered_at": row["answered_at"],
                    "by_person": None
                    if row["call_id"] is None
                    else row["identity_source"] == calls.BROWSER,
                }
            )
    return [{**record, "history": versions.get(record["request_id"], [])} for record in records]


def compact_all(conn: sqlite3.Connection, records: list[dict]) -> list[dict]:
    """Requests in the compact form, each with how many replies its thread has and the latest.

    One statement for every request of a read.
    """

    identities = [record["request_id"] for record in records]
    threads = (
        read_model.request_threads(conn, identities)
        if identities and store.has_table(conn, "work_item_request_answers")
        else {}
    )
    shown = []
    for record in records:
        replies, newest = threads.get(record["request_id"], (0, None))
        shown.append(
            request_model.compact(
                _decided(conn, record), replies=replies, last_reply=read_model.last_reply(newest)
            )
        )
    return shown


def of_item(conn: sqlite3.Connection, work_item_id: str) -> list[dict]:
    """Every request on one item, newest first and with no page limit."""

    at = request_model.now()
    return _complete(
        conn,
        [
            _present(conn, row, at)
            for row in conn.execute(
                "SELECT * FROM work_item_requests WHERE work_item_id=?"
                " ORDER BY created_at DESC,request_id",
                (work_item_id,),
            ).fetchall()
        ],
    )


def open_owner_prompts(conn: sqlite3.Connection, identity: str, limit: int) -> list[sqlite3.Row]:
    """Only pending owner questions, following the same lapse rules as the card."""

    at = request_model.now()
    found: list[sqlite3.Row] = []
    for row in conn.execute(
        "SELECT r.* FROM work_item_requests r WHERE r.work_item_id = ? AND "  # noqa: S608 - fixed owner predicate
        f"{questions.OWNER_QUESTION} ORDER BY r.created_at DESC, r.request_id",
        (identity,),
    ):
        if not _expired(conn, row, at):
            found.append(row)
            if len(found) >= limit:
                break
    return found


def item_questions(conn: sqlite3.Connection, work_item_id: str) -> dict:
    """What an agent reading an item learns of its questions without another call.

    Open ones first, because they are what is waiting, then the open lists on comments,
    then the newest closed; how many there are in all and whether this is all of them.
    `open` counts what waits for the owner's answer; nobody waits for a list, nor is the
    owner told of one, so those have a count of their own, `lists_open`. A request asked of
    an agent session is left out, and `addressed_open` counts the open ones: that
    session reads them, and they would take the places of the owner's questions.
    """

    every = of_item(conn, work_item_id)
    found = [record for record in every if record["addressee"] is None]
    addressed_open = sum(
        1 for record in every if record["addressee"] is not None and record["status"] == "pending"
    )
    # A hold stands open beside them, and nobody waits on the owner for it (`start_word`).
    waiting = sorted(
        (record for record in found if record["status"] == "pending"),
        key=lambda record: record["comment_id"] is not None,
    )
    lists_open = sum(record["comment_id"] is not None for record in waiting)
    closed = sorted(
        (record for record in found if record["status"] != "pending"),
        key=lambda record: record["resolved_at"] or record["created_at"],
        reverse=True,
    )
    shown = (waiting + closed)[:ITEM_QUESTIONS]
    return {
        "total": len(found),
        "open": sum(not request_model.is_start_hold(record["fields"]) for record in waiting)
        - lists_open,
        "lists_open": lists_open,
        "items": compact_all(conn, shown),
        "truncated": len(shown) < len(found),
        "addressed_open": addressed_open,
    }


def question_counts(conn: sqlite3.Connection, work_item_id: str) -> dict[str, int]:
    """What `item_questions` counts on one item: every question to the owner, the open ones,
    the open lists (`lists_open`) and the open requests asked of agent sessions
    (`addressed_open`).

    Counted rather than read: only a pending row can be open, and only it is read,
    to ask whether it has lapsed as `item_questions` would.
    """

    total = int(
        conn.execute(
            "SELECT COUNT(*) FROM work_item_requests WHERE work_item_id=? AND addressee IS NULL",
            (work_item_id,),
        ).fetchone()[0]
    )
    at = request_model.now()
    waiting = [
        row
        for row in conn.execute(
            "SELECT * FROM work_item_requests WHERE work_item_id=? AND status='pending'",
            (work_item_id,),
        ).fetchall()
        if not _expired(conn, row, at)
    ]
    of_owner = [row for row in waiting if _addressee(row) is None]
    lists_open = sum(row["comment_id"] is not None for row in of_owner)
    return {
        "count": total,
        "open": sum(not _is_hold(row) for row in of_owner) - lists_open,
        "lists_open": lists_open,
        "addressed_open": sum(_addressee(row) is not None for row in waiting),
    }


def list_requests(
    conn: sqlite3.Connection,
    *,
    space: str | None = None,
    status: str | None = None,
    limit: int = 100,
    reference: str | None = None,
    lists: bool = True,
) -> list[dict]:
    """One page of requests, newest first, for a reader that asks for what it can draw."""

    return list_page(
        conn, space=space, status=status, limit=limit, reference=reference, lists=lists
    )["requests"]


def _matches_decision(record: dict, query: str | None) -> bool:
    """Whether the owner answered it, now or before a change, and one of the owner's
    answers with its question holds every word of the query (`words.holds`).

    An earlier answer is found without being revived: the record says which is in force.
    """

    for entry in (record, *record["history"]):
        if entry["by_person"] is not True:
            continue
        if query is None:
            return True
        texts = [
            record["reference"],
            record["title"],
            record["prompt"],
            entry.get("note"),
            *entry["answers"].values(),
            *request_model.chosen_labels(record["fields"], entry["answers"]),
            *entry.get("own", {}).values(),
            *entry.get("field_notes", {}).values(),
        ]
        if words.holds(query, [str(text) for text in texts if text is not None]):
            return True
    return False


def list_page(
    conn: sqlite3.Connection,
    *,
    space: str | None = None,
    status: str | None = None,
    limit: int | None = 100,
    offset: int = 0,
    reference: str | None = None,
    answered_after: object = None,
    decision: str | None = None,
    decided: bool = False,
    lists: bool = True,
    addressed: bool = False,
    session: str | None = None,
    within: tuple[Sequence[str], Sequence[object]] | None = None,
    outgoing: bool = False,
) -> dict:
    """One page of requests and whether more follow.

    Public callers supply a limit capped at `PAGE`. The cross-store inbox passes
    None to merge all matching requests before paging across sources.

    Newest first, or, asked for what was answered after a time, oldest answer first
    by `resolved_at` and then `request_id`, so a reader that keeps the last time it
    read moves forward through them. Such a page never ends between two answers of
    one time: it runs past `limit` by the tie, because the next page starts after
    that time and would otherwise skip the other one.

    `decided=True` keeps the questions the owner answered, one whose answer an agent
    changed since among them, and `decision` those of them holding its words
    (`_matches_decision`). Both read the newest answer first.

    The hold of a goal that starts on the owner's word (`start_word`) is read with its item
    alone while it is open: nobody waits on the owner for it. A request asked of an agent
    session is left out. `lists=False` leaves out every
    list on a comment as well: a reader of what waits for a person, which nobody waits
    on a list for. `addressed=True` reads instead the open requests asked of the
    session the call in progress proved, and refuses a call that proved none.
    `session` names that session instead, for a reader with no call of its own, the
    note a session start gets (`waiting_items`); no surface passes it.
    `outgoing` is the browser's separate, item-scoped list of questions it asked.
    `within` keeps the requests on the items that conditions on `work_items i` hold,
    with their parameters, such as the items a read of a space holds as its board does.
    """

    query_words = None
    if decision is not None:
        if not space and not reference and within is None:
            raise model.PlanningError("decision needs an exact space or item")
        query_words = model.text_field(decision, "decision", limit=160)
        decided = True
    if decided:
        if addressed or status not in (None, "answered"):
            raise model.PlanningError("decision searches answered owner questions only")
        status = "answered"
    if status is not None:
        model.enum_field(status, request_model.STATUSES, "status")
    clauses: list[str] = []
    parameters: list[object] = []
    if addressed:
        if status not in (None, "pending"):
            raise model.PlanningError("addressed lists the open requests; leave status out")
        status = "pending"
        clauses.append("r.addressee=?")
        parameters.append(_own_session() if session is None else session)
    if space is not None:
        clauses.append("i.planning_space_id=?")
        parameters.append(read_model.space_identity(conn, space))
    if reference is not None:
        item = read_model.item_row(conn, reference)
        if space is not None and item["planning_space_id"] != parameters[-1]:
            raise model.PlanningError("work item is outside the exact planning space")
        clauses.append("r.work_item_id=?")
        parameters.append(item["work_item_id"])
    if within is not None:
        clauses.extend(within[0])
        parameters.extend(within[1])
    if status == "pending":
        clauses.append("r.status='pending'")
    elif decided:
        clauses.append("r.status='answered'")
    after = request_model.timestamp(answered_after, "answered_after")
    if after is not None:
        # `resolved_at` of an answered row is when its current answer was given,
        # so a change comes again after the time a reader kept; it has the one
        # format `now` writes.
        clauses.append("r.status='answered' AND r.resolved_at>?")
        parameters.append(after)
    if outgoing:
        if reference is None or addressed:
            raise model.PlanningError("outgoing requests require one work item")
        clauses.append(_BROWSER_ASKED)
        parameters.append(calls.BROWSER)
    elif not addressed:
        clauses.append(questions.OWNER_ASKED if not lists else "r.addressee IS NULL")
        if reference is None:
            clauses.append(f"NOT (r.status='pending' AND {questions.START_HOLD})")
    # Effective expiry depends on item/execution state. Filter after projection,
    # fetching in pages so terminal history cannot hide a pending request.
    query = service.with_clauses(
        f"SELECT r.* FROM {_requests_table(conn)} r"  # noqa: S608 - column names, no value
        " JOIN work_items i ON i.work_item_id=r.work_item_id",
        clauses,
    )
    query += (
        " ORDER BY r.resolved_at,r.request_id"
        if after is not None
        else " ORDER BY r.resolved_at DESC,r.request_id"
        if decided
        else " ORDER BY r.created_at DESC,r.request_id"
    )
    bounded = None if limit is None else max(1, min(int(limit), PAGE))
    start = model.count_field(offset, "offset")
    result: list[dict] = []
    at = request_model.now()
    seen = 0
    cursor = conn.execute(query, parameters)
    more = False
    while not more and (rows := cursor.fetchmany(PAGE)):
        records = (_present(conn, row, at) for row in rows)
        if decided:
            # Resolve call identity and prior answers in batches, before paging.
            batch = _with_history(conn, questions.with_by_person(conn, list(records)))
            records = (entry for entry in batch if _matches_decision(entry, query_words))
        for presented in records:
            if status is not None and presented["status"] != status:
                continue
            seen += 1
            if seen <= start:
                continue
            if (
                bounded is not None
                and len(result) >= bounded
                and not (
                    after is not None and presented["resolved_at"] == result[-1]["resolved_at"]
                )
            ):
                more = True
                break
            result.append(presented)
    return {
        "requests": _complete(conn, result),
        "truncated": more,
        "next_offset": start + len(result) if more else None,
    }


def waiting_items(conn: sqlite3.Connection, session: str) -> list[str]:
    """The items with an open request asked of `session`, by reference, each once.

    The item of the newest such request comes first. The requests are those
    `list_page` reads with `addressed`, asked of `session` rather than of a call's
    proved session, which the hook of a session start does not have.
    """

    found: dict[str, None] = {}
    offset = 0
    while True:
        page = list_page(conn, addressed=True, session=session, limit=200, offset=offset)
        for record in page["requests"]:
            found.setdefault(str(record["reference"]), None)
        if page["next_offset"] is None:
            return list(found)
        offset = int(page["next_offset"])


#: The columns a reader of requests names that a store an earlier build wrote may lack.
_LATER_COLUMNS = ("comment_id", "addressee", "purpose")


def _requests_table(conn: sqlite3.Connection) -> str:
    """The requests table, or for a store an earlier build wrote one that reads null in
    each column it lacks: that build wrote nothing such a column would hold.

    One statement asks which columns there are.
    """

    have = {
        str(row[0])
        for row in conn.execute(
            "SELECT name FROM pragma_table_info('work_item_requests')"
            " WHERE name IN (SELECT value FROM json_each(?))",
            (json.dumps(_LATER_COLUMNS),),
        )
    }
    missing = [name for name in _LATER_COLUMNS if name not in have]
    if not missing:
        return "work_item_requests"
    standing = ", ".join(f"NULL AS {name}" for name in missing)
    return f"(SELECT *, {standing} FROM work_item_requests)"  # noqa: S608 - column names


def _own_session() -> str:
    """The session the call in progress proved, or a refusal saying why one is needed."""

    identity = calls.current()
    if identity is None or identity.state != calls.CONFIRMED or identity.session_id is None:
        raise model.PlanningError(
            "addressed lists the requests asked of your own session, and this call proved"
            " no agent session"
        )
    return identity.session_id


def _bindings(
    conn: sqlite3.Connection, item: sqlite3.Row, execution_id: object, session_id: object
) -> tuple[str | None, str | None]:
    execution = None
    session = None
    if execution_id is not None:
        execution = model.text_field(execution_id, "execution_id", limit=SESSION_ID_LIMIT)
        row = conn.execute(
            "SELECT work_item_id FROM executions WHERE execution_id=?", (execution,)
        ).fetchone()
        if row is None or row["work_item_id"] != item["work_item_id"]:
            raise model.PlanningError("execution must belong to this work item")
    if session_id is not None:
        session = model.text_field(session_id, "session_id", limit=SESSION_ID_LIMIT)
        exists = conn.execute("SELECT 1 FROM sessions WHERE id=?", (session,)).fetchone()
        linked = conn.execute(
            "SELECT 1 FROM execution_sessions l JOIN executions e ON e.execution_id=l.execution_id WHERE l.session_id=? AND e.work_item_id=?",
            (session, item["work_item_id"]),
        ).fetchone()
        direct = conn.execute(
            "SELECT 1 FROM sessions WHERE id=? AND work_item_id=?",
            (session, item["work_item_id"]),
        ).fetchone()
        ref = conn.execute(
            "SELECT 1 FROM work_item_refs WHERE work_item_id=? AND kind='session' AND value=?",
            (item["work_item_id"], session),
        ).fetchone()
        if exists is None or not (linked or direct or ref):
            raise model.PlanningError(
                "session must be an exact stored identity associated with this item"
            )
        if (
            execution
            and conn.execute(
                "SELECT 1 FROM execution_sessions WHERE execution_id=? AND session_id=?",
                (execution, session),
            ).fetchone()
            is None
        ):
            raise model.PlanningError("session must belong to the bound execution")
    return execution, session


def create(
    conn: sqlite3.Connection,
    reference: str,
    *,
    kind: object,
    prompt: object,
    fields: object,
    author: str | None = None,
    execution_id: object = None,
    session_id: object = None,
    expires_at: object = None,
) -> dict:
    """Ask the owner a question or a decision on an item.

    A decision recommends an answer in every required field. Where the owner's
    setting of the item's space leaves decisions to the agent (`decision`), an
    agent's decision is answered in the same write by its recommendations, in the
    asker's name, and the summary of decisions marks the answer.

    An option of a choice field may carry Valkama writes (`option_actions`), each checked
    now as its write would be and stored as checked, with the line the owner reads under
    the option; the agent that asks follows the item, to hear what the answer did. Such a
    decision is refused where the agent's recommendation would answer it in this write:
    nothing but the owner's answer carries an option's writes out.
    """

    parsed_kind, parsed_prompt, parsed_fields = _request_parts(kind, prompt, fields)
    deadline = request_model.timestamp(expires_at)
    live = "a request requires a live work item, live execution and future deadline"
    with atomic_write(conn):
        item = read_model.item_row(conn, reference)
        execution, session = _bindings(conn, item, execution_id, session_id)
        _refuse_closed(conn, item, live)
        acting = option_actions.carries(parsed_fields)
        if acting:
            if parsed_kind == "decision" and _agent_decides(conn, item):
                option_actions.refuse_any(
                    parsed_fields,
                    "the owner's setting leaves decisions in this space to you, so your"
                    " recommendation answers this one now and no owner's answer would carry"
                    " an option's actions out: make those writes yourself, or ask a question",
                )
            parsed_fields = option_actions.prepare(conn, item, parsed_fields)
        identity = questions.ask(
            conn,
            str(item["work_item_id"]),
            kind=parsed_kind,
            prompt=parsed_prompt,
            fields=parsed_fields,
            author=author,
            execution_id=execution,
            session_id=session,
            expires_at=deadline,
        )
        if acting:
            pending.follow_asker(conn, str(item["work_item_id"]))
        row = _row(conn, identity)
        if _expired(conn, row, request_model.now()):
            raise model.PlanningError(live)
        if parsed_kind == "decision" and _agent_decides(conn, item):
            _decide_by_recommendation(conn, row, parsed_fields, author)
    words.bring_current(conn)
    return get(conn, identity)


def _request_parts(kind: object, prompt: object, fields: object) -> tuple[str, str, list[dict]]:
    """The kind, prompt and fields of a request as given, checked; a decision's fields
    recommend an answer in every required field."""

    parsed_kind = model.enum_field(kind, frozenset({"question", "decision"}), "kind")
    parsed_prompt = model.multiline_field(prompt, "prompt", limit=PROMPT_LIMIT)
    if not parsed_prompt:
        raise model.PlanningError("prompt is required")
    parsed_fields = request_model.fields(fields)
    start_word.refuse_reserved(parsed_fields)
    if parsed_kind == "decision":
        request_model.recommends_every_required(parsed_fields)
    return parsed_kind, parsed_prompt, parsed_fields


def _agent_decides(conn: sqlite3.Connection, item: sqlite3.Row) -> bool:
    """Whether an agent's decision on this item is the agent's to take, by the owner's
    setting of its space; the owner's and Valkama's own requests ask as they always did."""

    if not calls.from_agent():
        return False
    mode = participation.load(conn).mode(str(item["planning_space_id"]), "decision")
    return mode == participation.AGENT


def _decide_by_recommendation(
    conn: sqlite3.Connection, row: sqlite3.Row, fields: list[dict], author: str | None
) -> None:
    """Answer a decision just asked by its recommendations, as the session that asked it,
    and mark the answer in the summary of decisions with what it chose."""

    given = request_model.recommended_answers(fields)
    stored = request_model.stored_answers(given, request_model.RECOMMENDED_NOTE)
    event = _close(
        conn,
        row,
        "answered",
        stored,
        answered_by=calls.holder(author),
        author=author,
        at=request_model.now(),
    )
    labels = request_model.chosen_labels(fields, given)
    chosen = ", ".join(f"«{label}»" for label in labels)
    decisions.mark(
        conn, event, "decision", composed.decision("chose", f"chose {chosen}", labels=labels)
    )


def _close(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    status: str,
    stored: dict | None,
    *,
    answered_by: str,
    author: str | None,
    at: str,
) -> int:
    """Close a pending request at its revision as `status`, with its answer as stored
    when it is answered, and record the event; answer the event's id.

    Refused when the request is no longer pending or it changed meanwhile.
    """

    changed = conn.execute(
        "UPDATE work_item_requests SET status=?,answers_json=?,answered_by=?,resolved_at=?,expired_reason=?,answer_version=?,revision=revision+1 WHERE request_id=? AND revision=? AND status='pending' AND (expires_at IS NULL OR julianday(expires_at)>julianday('now'))",
        (
            status,
            model.dumps(stored) if stored is not None else None,
            answered_by,
            at,
            "withdrawn" if status == "expired" else None,
            1 if stored is not None else 0,
            row["request_id"],
            row["revision"],
        ),
    )
    if changed.rowcount != 1:
        raise model.WorkflowGuardError("request is no longer pending")
    return questions.log_event(
        conn, row["work_item_id"], f"request_{status}", str(row["request_id"]), author
    )


def _refuse_closed(conn: sqlite3.Connection, item: sqlite3.Row, message: str) -> None:
    """Refuse a request on a closed item: its close ended every one, and a new one
    would wait for an answer nobody acts on."""

    if read_model.state_by_id(conn, str(item["state_id"]))["is_terminal"]:
        raise model.PlanningError(message)


def ask_sessions(
    conn: sqlite3.Connection,
    reference: str,
    *,
    sessions: object,
    prompt: object,
    fields: object,
    expires_at: object = None,
    author: str | None = None,
    kind: object = "question",
    request_id: str | None = None,
) -> list[dict]:
    """Ask agent sessions instead of the owner: one request on the item for each, in one write.

    Each is a question (or a `kind` of `decision`) with these fields, asked of one
    top-level session, written by the call in progress, which is who asked. Refused,
    naming the session, when one is unknown, has ended or gone quiet past its lease,
    is the caller's own, is a subagent's rather than a top-level one, or is named
    twice; and when none is named. An agent session that asked one session
    `MOST_ASKS_PER_HOUR` times in the last hour is refused with `AskLimitError`;
    Valkama's own asking counts toward no hour. A refusal writes nothing. A decision
    recommends an answer in every required field, as one asked of the owner does,
    and waits for the session's answer at any setting.
    """

    parsed_kind, parsed_prompt, parsed_fields = _request_parts(kind, prompt, fields)
    option_actions.refuse_any(
        parsed_fields, "only the owner's answer carries an option's actions out: ask the owner"
    )
    deadline = request_model.timestamp(expires_at)
    identities: list[str] = []
    with atomic_write(conn):
        asked = _addressees(conn, sessions)
        if request_id is not None and len(asked) != 1:
            raise model.PlanningError("a request id names one question")
        item = read_model.item_row(conn, reference)
        live = "a request requires a live work item and future deadline"
        _refuse_closed(conn, item, live)
        for session in asked:
            identity = questions.ask(
                conn,
                str(item["work_item_id"]),
                kind=parsed_kind,
                prompt=parsed_prompt,
                fields=parsed_fields,
                author=author,
                expires_at=deadline,
                addressee=session,
                request_id=request_id,
            )
            if _expired(conn, _row(conn, identity), request_model.now()):
                raise model.PlanningError(live)
            identities.append(identity)
    words.bring_current(conn)
    return [get(conn, identity) for identity in identities]


class _UnavailableSessionError(model.PlanningError):
    """The named session cannot answer a request."""


def ask_executor(
    conn: sqlite3.Connection,
    reference: str,
    *,
    expected_revision: int,
    expected_session: object,
    request_id: object,
    prompt: object,
) -> dict:
    """Ask the current top-level holder from the browser, using a stable request id.

    Check the item's revision and lease under the write lock. Replaying a send whose
    response was lost returns that same question, even if the holder has since changed.
    """

    if not calls.by_person():
        raise model.OwnerOnlyError("only the owner's browser can ask the current executor")
    session = model.text_field(expected_session, "session", limit=SESSION_ID_LIMIT)
    identity = model.identifier(request_id, "request_id")
    text = model.multiline_field(prompt, "prompt", limit=PROMPT_LIMIT)
    with atomic_write(conn):
        item = read_model.item_row(conn, reference)
        prior = conn.execute(
            f"SELECT r.work_item_id, r.addressee, r.prompt, {_BROWSER_ASKED}"  # noqa: S608
            " FROM work_item_requests r WHERE r.request_id = ?",
            (calls.BROWSER, identity),
        ).fetchone()
        if prior is not None:
            if tuple(prior) != (item["work_item_id"], session, text, 1):
                raise model.WorkflowGuardError("request id already names a different question")
            return get(conn, identity)
        actual = int(item["revision"])
        if actual != expected_revision:
            raise model.RevisionConflictError(expected_revision, actual)
        claim = leases.lease(conn, item, settings=participation.load(conn))
        if claim is None or claim.agent_id is not None or claim.session_id != session:
            raise model.WorkflowGuardError("the work item no longer has that executor")
        unavailable = "[executor_unavailable] the current executor cannot answer"
        if claim.state != leases.LIVE:
            raise model.WorkflowGuardError(unavailable)
        try:
            return ask_sessions(
                conn,
                str(item["work_item_id"]),
                sessions=[session],
                prompt=text,
                fields=[
                    {
                        "id": "answer",
                        "label": "Answer",
                        "type": "text",
                        "required": True,
                        "options": [],
                    }
                ],
                author=calls.OWNER_ACTOR,
                request_id=identity,
            )[0]
        except _UnavailableSessionError as error:
            raise model.WorkflowGuardError(unavailable) from error


def _addressees(conn: sqlite3.Connection, sessions: object) -> list[str]:
    """The sessions a request may be asked of, as named, or the refusal of the first that may not."""

    if not isinstance(sessions, list) or not sessions:
        raise model.PlanningError("sessions names at least one agent session to ask")
    identity = calls.current()
    own = (
        identity.session_id if identity is not None and identity.state == calls.CONFIRMED else None
    )
    settings = participation.load(conn)
    asked: list[str] = []
    for value in sessions:
        session = model.text_field(value, "sessions", limit=SESSION_ID_LIMIT)
        if session in asked:
            raise model.PlanningError(f"session {session} is named twice; ask it once")
        if session == own:
            raise model.PlanningError(
                f"session {session} is your own; ask another session, or the owner"
            )
        row = conn.execute(
            "SELECT status, ended_at, last_seen, parent_session_id FROM sessions WHERE id=?",
            (session,),
        ).fetchone()
        if row is None:
            raise _UnavailableSessionError(f"no session {session} is known to Valkama")
        if row["parent_session_id"]:
            raise _UnavailableSessionError(
                f"session {session} is a subagent's; ask the session it works for,"
                f" {row['parent_session_id']}"
            )
        if not leases.session_live(row, settings=settings):
            raise _UnavailableSessionError(
                f"session {session} has ended or gone quiet past its lease, and would not answer"
            )
        asked.append(session)
    # The limit comes after every session is known to be one that may be asked, so a
    # list that names one wrongly is refused for that, as a well-formed one is not.
    for session in asked if own is not None else []:
        found = conn.execute(_ASKED_THIS_HOUR, (session, own, calls.CONFIRMED)).fetchone()
        if int(found[0]) >= MOST_ASKS_PER_HOUR:
            raise model.AskLimitError(
                f"session {session} was asked {MOST_ASKS_PER_HOUR} times in the last hour by"
                " this session; write once there, or wait"
            )
    return asked


def ask_from_agent(
    conn: sqlite3.Connection,
    reference: str,
    *,
    addressees: object,
    kind: object,
    prompt: object,
    fields: object,
    expires_at: object = None,
    author: str | None = None,
) -> dict:
    """An agent's `create_work_item_request` with `addressees`: `ask_sessions` in its call.

    Only a call that proved an agent session asks one, since the session that asked
    is who withdraws it and whom its answer wakes; the interface and an unproved call
    are refused. At most `MOST_ADDRESSEES` sessions at once. The answer names each
    request and the session it asks.
    """

    identity = calls.current()
    if (
        identity is None
        or identity.state != calls.CONFIRMED
        or identity.session_id is None
        or not calls.from_agent()
    ):
        raise model.PlanningError(
            "addressees asks other agent sessions, and only a call that proved its agent"
            " session asks one; this call proved none"
        )
    if not isinstance(addressees, list) or not addressees:
        raise model.PlanningError("addressees names at least one agent session to ask")
    if len(addressees) > MOST_ADDRESSEES:
        raise model.PlanningError(f"addressees names at most {MOST_ADDRESSEES} sessions")
    asked = ask_sessions(
        conn,
        reference,
        sessions=addressees,
        kind=kind,
        prompt=prompt,
        fields=fields,
        expires_at=expires_at,
        author=author,
    )
    return {
        "requests": [
            {"request_id": record["request_id"], "addressee": record["addressee"]}
            for record in asked
        ]
    }


def _check_closer(conn: sqlite3.Connection, row: sqlite3.Row, status: str) -> None:
    """Refuse a caller who may not close or change a request asked of an agent session.

    That session answers, changes and declines it, from its conversation or any of
    its subagents; the session that asked, from any of its agents, or Valkama
    withdraws it. Code of the server outside any call counts as Valkama. A
    question to the owner is closed by whoever closes it today.
    """

    addressee = _addressee(row)
    if addressee is None:
        return
    identity = calls.current()
    proved = (
        identity.session_id if identity is not None and identity.state == calls.CONFIRMED else None
    )
    if status != "expired":
        if proved != addressee:
            raise model.NotAddressedError(
                f"this request was asked of session {addressee}; only that session or one of"
                " its subagents answers it"
            )
        return
    if identity is None or identity.source == calls.VALKAMA:
        return
    if proved is None or proved != _asker(conn, row):
        raise model.NotAskerError(
            "only the session that asked this request, or Valkama, withdraws it"
        )


def _asker(conn: sqlite3.Connection, row: sqlite3.Row) -> str | None:
    """The session that asked this request; None when Valkama or nobody proved asked it.

    A request about a waiting action was asked by whoever asked the action
    (`pending.asked_session`), even where a call of Valkama's own wrote the request on
    that agent's behalf; any other, by the proved call that wrote it.
    """

    action = pending.of_request(row)
    if action is not None:
        return pending.asked_session(conn, pending.get(conn, action))
    found = conn.execute(
        "SELECT c.session_id FROM work_item_events e JOIN execution_events c ON c.id = e.call_id"
        " WHERE e.action = 'request_created' AND e.detail = ? AND c.identity_state = ?"
        " ORDER BY e.id LIMIT 1",
        (str(row["request_id"]), calls.CONFIRMED),
    ).fetchone()
    return None if found is None or found[0] is None else str(found[0])


#: The most options a list on a comment offers: as many as a question's field.
MAX_LIST_OPTIONS = 20
#: The id of a list's one field, which its answer is keyed under: `{"items": [...]}`.
LIST_FIELD = "items"


def list_question(value: object) -> tuple[str, list[dict]]:
    """A list as its question stores it: the label as the prompt, and one `multi_choice` field.

    A list is a question that stands under a comment, so its options are a
    question's options and are checked by the same rules. Read before anything is
    written, so a refused list leaves no comment behind either.
    """

    if (
        not isinstance(value, dict)
        or set(value) != {"label", "options"}
        or not isinstance(value["options"], list)
        or not 1 <= len(value["options"]) <= MAX_LIST_OPTIONS
    ):
        raise model.PlanningError("list requires label and options and takes nothing else")
    label = model.text_field(value["label"], "list.label", limit=request_model.MAX_LABEL)
    field = {
        "id": LIST_FIELD,
        "label": label,
        "type": "multi_choice",
        "required": False,
        "options": value["options"],
    }
    return label, request_model.fields([field])


def create_list(
    conn: sqlite3.Connection,
    work_item_id: str,
    comment_id: int,
    question: tuple[str, list[dict]],
    author: str | None = None,
) -> str:
    """Put a list under a root comment of its item; the answer is the list's request id.

    Written by the call that wrote the comment, inside its transaction, so the two
    are one write. A closed item takes none: its close ended every request on
    it, and a list written now could only be ticked after the item reopened.
    """

    prompt, fields = question
    with atomic_write(conn):
        _refuse_closed(
            conn,
            read_model.item_by_id(conn, work_item_id),
            "a list on a closed item could never be answered; reopen it first,"
            " or leave the list out",
        )
        identity = questions.ask(
            conn,
            work_item_id,
            kind="question",
            prompt=prompt,
            fields=fields,
            author=author,
            comment_id=comment_id,
        )
    words.bring_current(conn)
    return identity


def resolve(
    conn: sqlite3.Connection,
    identity: str,
    *,
    status: str,
    expected_revision: object,
    answers: object = None,
    own: object = None,
    field_notes: object = None,
    note: object = None,
    author: str | None = None,
) -> dict:
    """Close a pending request: answer it, decline it or withdraw it, once.

    The first answer is version 1 of the answer; declining or withdrawing gives none.
    A question with a purpose carries its answer, or its withdrawal, out in the same
    write (`carry_out`), and the record says what it did as `carried_out`, or in
    `warnings` why it did nothing (`Inapplicable`); a refusal of that writes neither.
    """

    expected_revision = model.count_field(expected_revision, "expected_revision")
    model.enum_field(status, frozenset({"answered", "declined", "expired"}), "status")
    said = _note(note)
    with atomic_write(conn):
        row = _row(conn, identity)
        if row["revision"] != expected_revision:
            raise model.RevisionConflictError(expected_revision, row["revision"])
        _check_closer(conn, row, status)
        _check_hold(row, status)
        _check_purpose(conn, row, status)
        at = request_model.now()
        if row["status"] != "pending" or _expired(conn, row, at):
            raise model.WorkflowGuardError("request is no longer pending")
        if status == "answered" and _purpose(row) == pending.CONSENT:
            consent.check_answer(conn, row, answers, own)
        parsed = _stored(row, answers, own, field_notes, said) if status == "answered" else None
        if parsed is not None and _is_hold(row):
            if parsed.get(request_model.START_ON_WORD) != request_model.START_OPTION:
                raise pending.own_variant([request_model.START_OPTION])
        _close(conn, row, status, parsed, answered_by=model.actor(author), author=author, at=at)
        carried = carry_out(conn, row, parsed, said, author)
    words.bring_current(conn)
    record = get(conn, identity)
    if isinstance(carried, Inapplicable):
        record["warnings"] = [carried.warning]
        if carried.outcome is not None:
            record["carried_out"] = carried.outcome
    elif carried is not None:
        record["carried_out"] = carried
    return record


def _purpose(row: sqlite3.Row) -> str | None:
    """What a request row's answer carries out; None for any other, as on a store from before."""

    # `in` on a row reads its values, so its column names are asked for by name.
    columns = row.keys()
    purpose: str | None = row["purpose"] if "purpose" in columns else None
    return purpose


def _carries(conn: sqlite3.Connection, row: sqlite3.Row) -> str | None:
    """What a question's answer carries out: its purpose, `action` for one a waiting write
    carries with none, `actions` for one whose options carry writes (`option_actions`),
    `start_on_word` for a hold, whose answer lets the work start, `script` for one about a
    script of a watch, and None for a question whose answer is only recorded."""

    if watch_scripts.asked_by(conn, str(row["request_id"])) is not None:
        return "script"
    purpose = _purpose(row)
    if purpose is None and pending.of_request(row) is not None:
        return "action"
    if purpose is None and option_actions.carries(json.loads(row["fields_json"])):
        return "actions"
    if purpose is None and _is_hold(row):
        return start_word.TAG
    return purpose


def _is_hold(row: sqlite3.Row) -> bool:
    """Whether a request row is the hold of a goal that starts on the owner's word."""

    return request_model.is_start_hold(json.loads(row["fields_json"]))


def _check_hold(row: sqlite3.Row, status: str) -> None:
    """Refuse to close a hold but by the owner's own answer: a decline, a withdrawal or an
    agent's answer would let the work start without the owner's word on the record."""

    if not _is_hold(row) or (status == "answered" and calls.by_person()):
        return
    raise model.WorkflowGuardError(
        f"[{start_word.TAG}] this is the hold of work that starts on the owner's word: the owner"
        " lifts it in Valkama, or, once they said to start, an agent does with start {when: now,"
        " words: what the owner said} in apply_work_item_changes"
    )


def set_start(
    conn: sqlite3.Connection, reference: str, step: Mapping[str, object], *, author: str | None
) -> dict:
    """The step `start` of a batch: hold an accepted open goal or stage until the owner says
    to start (`when` is `word`), or lift its hold (`now`).

    An agent quotes in `words` the owner's words it follows: they stand in the question that
    is the hold, or in the note of the answer that lifts it, given in the agent's name. A
    person's call needs none. Holding one held already changes nothing, and lifting what is
    not held is refused, naming the one over it that is. Answers `when`, the hold's
    `request_id` and, where the work goes on waiting for one over it, `waits_on`.
    """

    when = model.enum_field(
        step.get("when"),
        frozenset({request_model.START_WORD, request_model.START_NOW}),
        "start.when",
    )
    given = step.get("words")
    quoted = (
        ""
        if given is None
        else model.multiline_field(given, "start.words", limit=start_word.WORDS_LIMIT)
    )
    if not quoted and calls.from_agent():
        raise model.PlanningError(
            "start.words is required: quote what the owner said about when to start"
        )
    with atomic_write(conn):
        item = read_model.item_row(conn, reference)
        identity, named = str(item["work_item_id"]), read_model.reference(conn, item)
        _refuse_unheld(conn, item, named)
        standing = start_word.on(conn, identity)
        over = None
        if when == request_model.START_WORD:
            request_id = start_word.put(conn, identity, author, quoted)
        else:
            parent = str(item["parent_id"] or "")
            over = start_word.waited_on(conn, [parent]).get(parent) if parent else None
            if standing is None:
                raise model.WorkflowGuardError(
                    f"[{start_word.TAG}] {named} does not wait for the owner's word"
                    + (f" itself: {over} over it does, lift it there" if over else "")
                )
            request_id = standing.request_id
            _close(
                conn,
                _row(conn, request_id),
                "answered",
                request_model.stored_answers(
                    {request_model.START_ON_WORD: request_model.START_OPTION}, quoted
                ),
                answered_by=calls.holder(author),
                author=author,
                at=request_model.now(),
            )
    words.bring_current(conn)
    return {"when": when, "request_id": request_id, **({"waits_on": over} if over else {})}


def _refuse_unheld(conn: sqlite3.Connection, item: sqlite3.Row, named: str) -> None:
    """Refuse the step `start` on what waits for no word: a task, a closed goal or stage, or
    one the owner has not taken on."""

    if item["kind"] != model.CONTAINER_KIND:
        raise model.PlanningError(
            f"start is for a goal or stage, and {named} is a task: send it on the goal or stage"
            " over it"
        )
    state = read_model.state_by_id(conn, str(item["state_id"]))
    if state["category"] == model.SERVICE_CATEGORY:
        return
    stands = "closed" if state["is_terminal"] else "not accepted"
    raise model.WorkflowGuardError(
        f"[{start_word.TAG}] {named} is {stands}: only an accepted open goal or stage waits for"
        " the owner's word to start"
    )


def _check_purpose(conn: sqlite3.Connection, row: sqlite3.Row, status: str) -> None:
    """Refuse a caller who may not close a question with a purpose, or one a waiting
    write carries, this way.

    Its answer is carried out as it is given, so it is never declined. It decides
    what the owner decides, so only the owner answers it, from Valkama's
    interface, whatever its purpose where a waiting write stands on its answer: an
    agent that answered it would accept its own work, or make the write the owner
    was asked about. The one exception is a session's consent to a cancel of its
    work, which that session answers. Only the session that asked it withdraws it,
    from any of its agents (`_asker`): one Valkama asked ends only with the write that
    ends it, and a question withdrawn by anyone else would take work out of review,
    or leave the owner without the question that was to reach them.
    """

    purpose = _carries(conn, row)
    if purpose is None:
        return
    if status == "declined":
        raise model.PlanningError(
            f"[purpose] this question carries out its answer ({purpose}): it is answered or"
            " withdrawn, never declined"
        )
    if status == "answered":
        # A session asked about a cancel of its work answers for itself (`_check_closer`).
        if purpose != pending.CONSENT and not calls.by_person():
            raise model.OwnerOnlyError("this is the owner's to answer, in Valkama")
        return
    identity = calls.current()
    proved = (
        identity.session_id if identity is not None and identity.state == calls.CONFIRMED else None
    )
    if proved is None or proved != _asker(conn, row):
        raise model.NotAskerError("only the session that asked this question withdraws it")


#: Work returned with no word of what to fix leaves the next agent to guess.
_WHAT_TO_FIX = "a return says what to fix"


def carry_out(
    conn: sqlite3.Connection, row: sqlite3.Row, answers: dict | None, note: str, author: str | None
) -> str | dict | Inapplicable | None:
    """What the answer to a question with a purpose does, in the write that gives it.

    `answers` is the answer as stored, None for a withdrawal. Review's answer
    `accept` moves the work to its first completed state, `return` to its first
    ready state, started as it was, and so does its asker's withdrawal. The move is
    the answerer's, held to its guards, so a refusal refuses the answer with it.
    The owner's note is the move's reason when it fits the event that records the
    move; the answer keeps it whole either way. The answer to confirm a goal or
    stage is carried out by `_confirmed`, and the answer about put-off work that came
    back by `_returned`, and the writes on the options an answer chose by
    `option_actions.carry_out`. Only the item's live question of review moves it
    (`_review_gone`); an answer to any other moves nothing and says why (`Inapplicable`).
    Answers what the move did: the category it reached, `deferred` or
    `left_for_next_session`; None for a question with no purpose.
    """

    script = watch_scripts.asked_by(conn, str(row["request_id"]))
    if script is not None:
        return _answer_script(conn, row, script, answers)
    action = pending.of_request(row)
    if action is not None:
        return _carry_action(conn, row, pending.get(conn, action), answers, note, author)
    purpose = _purpose(row)
    if purpose is None and answers is not None:
        # The record keeps what the chosen options' writes did (`option_results`).
        option_actions.carry_out(conn, row, answers, author)
        return None
    if purpose == closing.CONFIRM:
        return _confirmed(conn, row, answers, note, author)
    if purpose == deferral.RETURN:
        return _returned(conn, row, answers, note, author)
    if purpose != "review":
        return None
    given = None if answers is None else answers.get(request_model.REVIEW_ANSWER)
    if answers is not None and given not in (
        request_model.REVIEW_ACCEPT,
        request_model.REVIEW_RETURN,
    ):
        raise model.PlanningError(
            f"[purpose] answer is {request_model.REVIEW_ACCEPT} or {request_model.REVIEW_RETURN}:"
            " an own variant carries nothing out; say more in note"
        )
    if given == request_model.REVIEW_RETURN and not any(request_model.split_review_note(note)):
        raise model.PlanningError(f"[purpose] {_WHAT_TO_FIX}, in note: words, line remarks or both")
    item = read_model.item_by_id(conn, str(row["work_item_id"]))
    gone = _review_gone(conn, row, item)
    if gone is not None:
        return Inapplicable(gone)
    category = "completed" if given == request_model.REVIEW_ACCEPT else "ready"
    key = _first_state(conn, item, category)
    if given == request_model.REVIEW_RETURN:
        note = request_model.review_summary(note)
    reason = _said(note if answers is not None else "review withdrawn", key)
    service.transition_work_item(
        conn, read_model.reference(conn, item), key, reason=reason, author=author
    )
    return category


#: Where work a person takes out of review goes to be done again. A close answers for itself,
#: and a hold or a put-off says its own reason.
_BACK_TO_WORK = frozenset({"triage", "ready", "active"})


def returned_by_move(
    conn: sqlite3.Connection, reference: str, state: str, reason: str, author: str | None
) -> str:
    """Answer the item's live question of review as a return, where a person's move is one.

    A person returns work by answering the question, or by moving the item back to open
    work, from its card or on the board. Either way the agent reads what to fix in one
    place (`returned_from_review`), so the move answers the question with its reason as
    the note, in the write of the move the caller makes next, and with no reason it is
    refused as the answer is. Any other move, and one of work whose review asks nothing,
    leaves the question to `service.transition_work_item`.

    The reason may carry remarks on lines, as the answer's note does: the note keeps them
    whole, and what is left is the reason the move records, which this returns. Remarks with
    no question of review to answer are refused, since nothing else would keep them.
    """

    if not calls.by_person():
        return reason
    item = read_model.item_row(conn, reference)
    if read_model.state_by_id(conn, str(item["state_id"]))["category"] != "review":
        return _without_remarks(reason)
    if states.resolve(conn, str(item["workflow_id"]), state)["category"] not in _BACK_TO_WORK:
        return _without_remarks(reason)
    asked = questions.latest_asked(conn, str(item["work_item_id"]), "review")
    at = request_model.now()
    if asked is None or asked["status"] != "pending" or _expired(conn, asked, at):
        return _without_remarks(reason)
    note = _note(reason) if reason.strip() else ""
    if not any(request_model.split_review_note(note)):
        raise model.PlanningError(f"[purpose] {_WHAT_TO_FIX}: give it as the move's reason")
    answers = {request_model.REVIEW_ANSWER: request_model.REVIEW_RETURN}
    stored = request_model.stored_answers(answers, note)
    _close(conn, asked, "answered", stored, answered_by=model.actor(author), author=author, at=at)
    return request_model.review_summary(note)


def _without_remarks(reason: str) -> str:
    """The reason of a move that answers no review, refused where it carries remarks on lines."""

    if request_model.split_review_note(reason)[1]:
        raise model.PlanningError(
            "[purpose] remarks on lines go only with a return from review, and no question of"
            " review waits here: write them in a comment"
        )
    return reason


@dataclass(frozen=True)
class Inapplicable:
    """An answer, or a withdrawal, of a question that no longer applies: recorded as given,
    it moved nothing, and `warning` says why, in the answer's `warnings`."""

    warning: str
    outcome: str | None = None


def _review_gone(conn: sqlite3.Connection, row: sqlite3.Row, item: sqlite3.Row) -> str | None:
    """Why the question of review `row` no longer applies to its item; None while it does.

    An item has one live question of review: the latest asked on it, by its last move into
    review or by a merge that joined work in review into it, and only while it stands
    there. Entering review ends any older one still pending, but
    a store an earlier build wrote may hold more: a merge used to move a merged item's
    question to its survivor pending, wherever the survivor stood.
    """

    reference = read_model.reference(conn, item)
    if read_model.state_by_id(conn, str(item["state_id"]))["category"] != "review":
        return (
            f"this review question no longer applies: {reference} is not in review,"
            " so the answer moved nothing"
        )
    live = questions.latest_asked(conn, str(item["work_item_id"]), "review")
    if live is None or str(live["request_id"]) != str(row["request_id"]):
        return (
            f"this review question no longer applies: {reference} answers only the latest"
            " review question asked on it, so the answer moved nothing"
        )
    return None


def _answer_script(
    conn: sqlite3.Connection, row: sqlite3.Row, script_hash: str, answers: dict | None
) -> str | Inapplicable:
    """The owner's answer about a script of a watch (`service.script_answered`). Only the
    option itself approves: an own variant, a note or anything else is refused."""

    choices = (watch_scripts.APPROVE, watch_scripts.REFUSE)
    given = None if answers is None else answers.get(watch_scripts.ANSWER_FIELD)
    if given not in choices:
        raise pending.own_variant(choices)
    approve = given == watch_scripts.APPROVE
    why = service.script_answered(conn, script_hash, str(row["work_item_id"]), approve=approve)
    if why is not None:
        return Inapplicable(why, pending.DROPPED)
    return pending.CARRIED_OUT if approve else pending.DECLINED


@dataclass(frozen=True)
class Carrier:
    """What carries out the owner's answer at one point.

    `outcomes` gives the outcome of the action by the answer's choice: `carried_out`
    for the choice that makes the write, `declined` for one that leaves it unmade.
    `run` does what the choice says, as the person who answered, held to the guards
    of the write it makes: a refusal refuses the answer with it. It gets the question,
    the action, the answer as stored and its note. `by_list` is the choice whose write
    is a cancel by its list: a cancel list that changed since it was asked does not drop
    the action on that choice, and the list's token decides instead (`cancel_list`).
    """

    outcomes: Mapping[str, str]
    run: Callable[[sqlite3.Connection, sqlite3.Row, pending.Action, dict, str, str | None], object]
    by_list: str | None = None


#: The carrier of each point, by the point; a point its gate does not keep back yet has none.
CARRIERS: dict[str, Carrier] = {}


def _carry_action(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    action: pending.Action,
    answers: dict | None,
    note: str,
    author: str | None,
) -> str | dict | Inapplicable | None:
    """The answer to a question about a write that waits for the owner, or its withdrawal.

    A withdrawal withdraws the action, and every other question and request of it
    ends with it; a group's dissolves the group too (`groups.withdrawn`). An answer to
    a request asked of a session carries nothing out here, but a session's answer about
    a cancel of its work may settle that cancel (`consent.settle`).
    The owner's answer to an action that no longer applies drops it (`pending.inapplicable`),
    the answer standing as given; to one that still does, the action ends with the
    outcome its carrier gives the choice, and then the carrier does what the choice
    says, so the write it makes finds the action already ended; the events that record
    that write name who asked for it where the answer is what was proposed
    (`pending.asker_as_proposed`). A cancel whose list
    alone changed is the owner's to confirm on the list as it stands (`Carrier.by_list`).
    Answers the outcome.
    """

    if answers is None:
        if action.kind == "group":
            # The group dissolves with its question: its tasks go back to the stack.
            groups.withdrawn(conn, action, author)
            return pending.WITHDRAWN
        pending.end(conn, action, pending.WITHDRAWN, author=author)
        if action.point == "goal_close":
            # The confirmation the asker withdrew is the sweep's to ask again.
            closing.unasked(conn, action.work_item_id, str(row["request_id"]))
        return pending.WITHDRAWN
    if _addressee(row) is not None:
        # A session's answer about a cancel of its work may be the one that decides it.
        if action.point == "cancel_shared":
            consent.settle(conn, action)
        return None
    if action.kind == "group":
        # The owner's answer about a group of findings: it moves out the tasks they did
        # not keep before it decides whether it still applies (`groups.carry_out`).
        return groups.carry_out(conn, row, action, answers, note, author)
    carrier = CARRIERS.get(action.point)
    given = answers.get(request_model.REVIEW_ANSWER)
    why = pending.inapplicable(conn, action)
    if why == pending.LIST_CHANGED and carrier is not None and given == carrier.by_list:
        why = None
    if why is not None:
        pending.end(conn, action, pending.DROPPED, author=author, why=why)
        return Inapplicable(why, pending.DROPPED)
    if carrier is None:
        raise model.PlanningError(
            f"[purpose] this build carries out no answer on {action.point}; withdraw the question"
        )
    outcome = carrier.outcomes.get(str(given)) if given is not None else None
    if outcome is None:
        raise pending.own_variant(carrier.outcomes)
    pending.end(conn, action, outcome, author=author)
    # The owner makes the write; its events say who asked for it, where it is what was asked.
    with service.asked_by(pending.asker_as_proposed(conn, action, str(row["author"]), answers)):
        carrier.run(conn, row, action, answers, note, author)
    return outcome


#: What a summary the owner's confirmation writes says comes next.
CONFIRMED_NEXT = "Nothing: the work under it is closed."


def _confirmed(
    conn: sqlite3.Connection, row: sqlite3.Row, answers: dict | None, note: str, author: str | None
) -> str | None:
    """The owner's answer to confirm a goal or stage whose work is all closed.

    `confirm` ticks the steps still open, as the owner's, writes the summary
    (`closing.CONFIRMED`, with the note as its `why`) and moves the goal or stage to
    its workflow's first completed state; `leave` leaves it to the next session that
    takes work in its space, and the period of waiting asks the owner nothing again.
    Valkama asked it, so nobody withdraws it: the write that ends the wait ends it.
    """

    if answers is None:
        return None
    given = answers.get(request_model.REVIEW_ANSWER)
    if given not in (request_model.CONFIRM_CONFIRM, request_model.CONFIRM_LEAVE):
        raise model.PlanningError(
            f"[purpose] answer is {request_model.CONFIRM_CONFIRM} or"
            f" {request_model.CONFIRM_LEAVE}: an own variant carries nothing out; say more in note"
        )
    identity = str(row["work_item_id"])
    if given == request_model.CONFIRM_LEAVE:
        _left_to_next(conn, identity)
        return "left_for_next_session"
    item = read_model.item_by_id(conn, identity)
    reference = read_model.reference(conn, item)
    for step in model.checklist(item["checklist"]):
        if not step["done"]:
            service.tick_checklist_item(conn, reference, str(step["id"]), author=author, force=True)
    summary = {"done": closing.CONFIRMED, "next": CONFIRMED_NEXT}
    if note:
        summary["why"] = note[: model.SUMMARY_LIMIT]
    service.set_summary(conn, reference, summary, author=author)
    key = _first_state(conn, item, "completed")
    service.transition_work_item(conn, reference, key, author=author)
    return "completed"


def _left_to_next(conn: sqlite3.Connection, identity: str) -> None:
    """The owner leaves a goal or stage awaiting confirmation to the next session that takes
    work in its space, and the period of waiting asks them nothing again."""

    waiting.leave(conn, identity, waiting.SPACE)
    closing.left(conn, identity)


#: What a summary the owner's drop of put-off work writes says comes next.
DROPPED_NEXT = "Nothing: the owner dropped it when it came back."


def _returned(
    conn: sqlite3.Connection, row: sqlite3.Row, answers: dict | None, note: str, author: str | None
) -> str | None:
    """The owner's answer about put-off work whose condition came under accepted goals.

    `do` moves it to its workflow's first ready state, accepted as a move there is, and
    holds a goal or stage it says to start on the owner's word (`start_word`);
    `later` puts it off again until the answer's `until` (`service.defer_again`);
    `drop` cancels it, with the answer's `cancels` for a goal or stage with open work
    under it, writing a summary that keeps what it says was done. Valkama asked it,
    so nobody withdraws it: the write that takes the item out of deferred ends it.
    """

    if answers is None:
        return None
    given = answers.get(request_model.REVIEW_ANSWER)
    choices = (request_model.RETURN_DO, request_model.RETURN_LATER, request_model.RETURN_DROP)
    if given not in choices:
        raise model.PlanningError(
            f"[purpose] answer is {choices[0]}, {choices[1]} or {choices[2]}: an own variant"
            " carries nothing out; say more in note"
        )
    identity = str(row["work_item_id"])
    item = read_model.item_by_id(conn, identity)
    reference = read_model.reference(conn, item)
    if given == request_model.RETURN_LATER:
        service.defer_again(conn, identity, answers.get(request_model.RETURN_UNTIL))
        return "deferred"
    if given == request_model.RETURN_DO:
        key = _first_state(conn, item, "ready")
        service.transition_work_item(conn, reference, key, reason=_said(note, key), author=author)
        start_word.follow_answer(conn, identity, answers, str(row["author"]))
        return "ready"
    _drop(
        conn,
        item,
        answers,
        note,
        author,
        done="Nothing: it was put off, and dropped when it came back.",
        then=DROPPED_NEXT,
    )
    return "cancelled"


def _drop(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    answers: dict,
    note: str,
    author: str | None,
    *,
    done: str,
    then: str,
    reason: str | None = None,
) -> None:
    """Cancel the item the owner's answer drops, with the answer's `cancels` for a goal
    or stage with open work under it, writing a summary that keeps what it says was
    done, or else says `done`, and what comes next, `then`. The cancel's reason is
    `reason`, or else the note when it fits."""

    reference = read_model.reference(conn, item)
    said = model.stored_summary(item["summary"])
    kept = "" if said is None else str(said.get("done") or "").strip()
    summary = {"done": kept or done, "next": then}
    if note:
        summary["why"] = note[: model.SUMMARY_LIMIT]
    service.set_summary(conn, reference, summary, author=author)
    key = _first_state(conn, item, "cancelled")
    service.transition_work_item(
        conn,
        reference,
        key,
        reason=_said(note, key) if reason is None else reason,
        author=author,
        cancels=answers.get(request_model.RETURN_CANCELS) or None,
    )


#: What a summary the owner's drop of a goal they were asked about says comes next.
GOAL_DROPPED_NEXT = "Nothing: the owner dropped it when asked whether to take it on."
#: The reason a goal the owner's answer puts off records, when the answer's note
#: does not fit it.
GOAL_LATER = "the owner put it off when asked whether to take it on"


def _goal(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    action: pending.Action,
    answers: dict,
    note: str,
    author: str | None,
) -> None:
    """The owner's answer about a goal lying in triage: one an agent proposed, or one
    that came back from being put off.

    `do` accepts it, as the owner's, with the work in triage under it
    (`inherited`), and holds it when the answer says to start on the owner's word
    (`start_word`); `later` puts it off until the answer's `until`, the note its
    reason when it fits; `drop` cancels it, with the answer's `cancels` for a goal
    with open work under it.
    """

    item = read_model.item_by_id(conn, action.work_item_id)
    reference = read_model.reference(conn, item)
    given = answers.get(request_model.REVIEW_ANSWER)
    if given == request_model.RETURN_DO:
        key = _first_state(conn, item, "ready")
        service.transition_work_item(conn, reference, key, reason=_said(note, key), author=author)
        start_word.follow_answer(conn, action.work_item_id, answers, str(row["author"]))
    elif given == request_model.RETURN_LATER:
        service.defer_work_item(
            conn,
            reference,
            until=answers.get(request_model.RETURN_UNTIL),
            reason=note if note and len(note) <= service.PUT_OFF_REASON_LIMIT else GOAL_LATER,
            author=author,
        )
    else:
        _drop(
            conn,
            item,
            answers,
            note,
            author,
            done="Nothing: it was not taken on.",
            then=GOAL_DROPPED_NEXT,
        )


CARRIERS["proposed_goal"] = Carrier(
    {
        request_model.RETURN_DO: pending.CARRIED_OUT,
        request_model.RETURN_LATER: pending.DECLINED,
        request_model.RETURN_DROP: pending.DECLINED,
    },
    _goal,
)


#: The reason a task the owner's answer drops is cancelled with.
TASK_DROPPED = "owner: not needed"
#: The reason a task the owner's answer moves out of its goal leaves with, when the
#: answer's note does not fit it.
TASK_OUT = "the owner moved it out when asked whether to take it on"
#: The most characters of the owner's note a task moved out leaves with as its reason.
_OUT_REASON_LIMIT = 200


def _task(
    conn: sqlite3.Connection,
    _row: sqlite3.Row,
    action: pending.Action,
    answers: dict,
    note: str,
    author: str | None,
) -> None:
    """The owner's answer about a task an agent filed in an accepted goal, lying there in
    triage, or one it moved there, which stayed where it was (an action of kind `parent`).

    `do` takes it on in the goal: a task lying there moves to its first ready state,
    `inherited` as filing it there would make it, or, where the agent moved it out of
    triage to another state (an action of kind `transition`), to that state with the
    reason and what to check the agent sent; a moved one is moved there now,
    accepted from triage the same way. `later` puts it off under the goal until the
    answer's `until`, a moved one moved there first. `out` takes a task lying there out
    of the goal to triage (`split.move_out`), linked as discovered from the goal, and
    leaves a moved one where it was. `drop` cancels it, as `owner: not needed`.
    """

    item = read_model.item_by_id(conn, action.work_item_id)
    reference = read_model.reference(conn, item)
    goal = read_model.reference(conn, read_model.item_by_id(conn, str(action.params["parent"])))
    moving = action.kind == "parent"
    given = answers.get(request_model.REVIEW_ANSWER)
    if moving and given in (request_model.RETURN_DO, request_model.RETURN_LATER):
        service.update_work_item(conn, reference, parent=goal, author=author)
    if given == request_model.RETURN_DO and action.kind == "transition":
        service.transition_work_item(
            conn,
            reference,
            str(action.params["state"]),
            reason=str(action.params.get("reason") or ""),
            to_check=action.params.get("to_check"),
            author=author,
        )
    elif given == request_model.RETURN_DO and not moving:
        key = _first_state(conn, item, "ready")
        service.transition_work_item(conn, reference, key, reason=_said(note, key), author=author)
    elif given == request_model.RETURN_LATER:
        service.defer_work_item(
            conn,
            reference,
            until=answers.get(request_model.RETURN_UNTIL),
            reason=note if note and len(note) <= service.PUT_OFF_REASON_LIMIT else GOAL_LATER,
            author=author,
        )
    elif given == request_model.TASK_OUT and not moving:
        reason = note if note and len(note) <= _OUT_REASON_LIMIT else TASK_OUT
        split.move_out(conn, reference, reason=reason, author=author)
        service.link_work_items(conn, reference, goal, "discovered-from", author=author)
    elif given == request_model.RETURN_DROP:
        _drop(
            conn,
            item,
            answers,
            note,
            author,
            done="Nothing: it was not taken on.",
            then=GOAL_DROPPED_NEXT,
            reason=TASK_DROPPED,
        )


CARRIERS["task_in_goal"] = Carrier(
    {
        request_model.RETURN_DO: pending.CARRIED_OUT,
        request_model.RETURN_LATER: pending.DECLINED,
        request_model.TASK_OUT: pending.DECLINED,
        request_model.RETURN_DROP: pending.DECLINED,
    },
    _task,
)


def _cancel(
    conn: sqlite3.Connection,
    _row: sqlite3.Row,
    action: pending.Action,
    answers: dict,
    _note: str,
    author: str | None,
) -> None:
    """The owner's answer about an agent's cancel of an item filed outside its work, or
    of work other sessions do; the owner's answer ends what the sessions were asked.

    `cancel` makes the cancel the agent asked for, to the state and with the reason it
    named, as the owner's: a goal or stage with open work under it by the cancel list,
    whose token is the answer's `cancels`, or, sent without one, the list as it stands
    while nothing new or changed came into it since the agent asked. A list that did
    change refuses the answer with the list as it stands now (`cancel_list`), for the
    owner to confirm it. `keep` leaves the item as it is.
    """

    if answers.get(request_model.REVIEW_ANSWER) != request_model.CANCEL_CANCEL:
        return
    item = read_model.item_by_id(conn, action.work_item_id)
    cancels = answers.get(request_model.RETURN_CANCELS) or None
    if (
        cancels is None
        and item["kind"] == model.CONTAINER_KIND
        and not pending.list_changed(conn, action)
    ):
        listing = closing.cancel_list(conn, item)
        cancels = None if listing is None else listing.token
    service.transition_work_item(
        conn,
        read_model.reference(conn, item),
        str(action.params["state"]),
        reason=str(action.params.get("reason") or ""),
        author=author,
        cancels=cancels,
    )


CARRIERS["cancel_outside"] = CARRIERS["cancel_shared"] = Carrier(
    {
        request_model.CANCEL_CANCEL: pending.CARRIED_OUT,
        request_model.CANCEL_KEEP: pending.DECLINED,
    },
    _cancel,
    by_list=request_model.CANCEL_CANCEL,
)


def _steps(
    conn: sqlite3.Connection,
    _row: sqlite3.Row,
    action: pending.Action,
    answers: dict,
    _note: str,
    author: str | None,
) -> None:
    """The owner's answer about steps of a goal or stage an agent removes or rewords.

    `allow` makes the change on the steps as they stand, as the owner's write with the
    agent's reason: the steps it removes go and the ones it rewords take the new text,
    each recorded `checklist_removed` with the text it had. `keep` leaves them.
    """

    if answers.get(request_model.REVIEW_ANSWER) != request_model.CONDITION_ALLOW:
        return
    item = read_model.item_by_id(conn, action.work_item_id)
    removed = set(action.params.get("remove") or [])
    rewritten = {entry["id"]: entry["to"] for entry in action.params.get("rewrite") or []}
    steps = [
        {"id": step["id"], "text": rewritten.get(step["id"], step["text"]), "done": step["done"]}
        for step in model.checklist(item["checklist"])
        if step["id"] not in removed
    ]
    service.set_checklist(
        conn,
        read_model.reference(conn, item),
        steps,
        force=bool(action.params.get("force")),
        author=author,
        reason=action.reason,
    )


CARRIERS["condition"] = Carrier(
    {
        request_model.CONDITION_ALLOW: pending.CARRIED_OUT,
        request_model.CONDITION_KEEP: pending.DECLINED,
    },
    _steps,
)


def _goal_closed(
    conn: sqlite3.Connection,
    _row: sqlite3.Row,
    action: pending.Action,
    answers: dict,
    _note: str,
    author: str | None,
) -> None:
    """The owner's answer about an agent's confirmation of a goal: `confirm` makes the close
    the agent asked for, with the steps it ticked and the summary it wrote, as the owner's;
    `leave` leaves the goal to the next session, as the answer to the question the sweep
    asks does; a goal with nothing under it has no period of waiting to record that in,
    and stays as it was. The close runs no net for commits: the agent's write that asked
    ran it."""

    if answers.get(request_model.REVIEW_ANSWER) == request_model.CONFIRM_LEAVE:
        if closing.waits(conn, action.work_item_id):
            _left_to_next(conn, action.work_item_id)
        return
    item = read_model.item_by_id(conn, action.work_item_id)
    service.transition_work_item(
        conn,
        read_model.reference(conn, item),
        str(action.params["state"]),
        reason=str(action.params.get("reason") or ""),
        author=author,
    )


CARRIERS["goal_close"] = Carrier(
    {
        request_model.CONFIRM_CONFIRM: pending.CARRIED_OUT,
        request_model.CONFIRM_LEAVE: pending.DECLINED,
    },
    _goal_closed,
)

#: What a summary the owner's drop of a goal or stage an agent put off says comes next.
PUT_OFF_DROPPED_NEXT = "Nothing: the owner dropped it when asked whether to put it off."


def _put_off(
    conn: sqlite3.Connection,
    _row: sqlite3.Row,
    action: pending.Action,
    answers: dict,
    note: str,
    author: str | None,
) -> None:
    """The owner's answer about an accepted goal or stage an agent puts off: `do` keeps it
    accepted as it is; `later` puts it off until the answer's `until`, or the agent's when
    the answer names none, with the agent's reason; `drop` cancels it, with the answer's
    `cancels` for one with open work under it."""

    given = answers.get(request_model.REVIEW_ANSWER)
    if given == request_model.RETURN_DO:
        return
    item = read_model.item_by_id(conn, action.work_item_id)
    reference = read_model.reference(conn, item)
    if given == request_model.RETURN_LATER:
        service.defer_work_item(
            conn,
            reference,
            until=answers.get(request_model.RETURN_UNTIL) or action.params["until"],
            reason=action.params["reason"],
            author=author,
        )
        return
    _drop(
        conn,
        item,
        answers,
        note,
        author,
        done="Nothing: the owner dropped it when an agent put it off.",
        then=PUT_OFF_DROPPED_NEXT,
    )


CARRIERS["goal_defer"] = Carrier(
    {
        request_model.RETURN_DO: pending.DECLINED,
        request_model.RETURN_LATER: pending.CARRIED_OUT,
        request_model.RETURN_DROP: pending.DECLINED,
    },
    _put_off,
)


def _said(note: str, key: str) -> str:
    """The owner's note as a move's reason, when it fits the event that records the move."""

    try:
        return service.transition_reason(note, key)
    except model.PlanningError:
        return ""


def _first_state(conn: sqlite3.Connection, item: sqlite3.Row, category: str) -> str:
    """The key of the first state of `category` in the item's workflow, for an answer to move it to."""

    target = states.first_state(conn, str(item["workflow_id"]), category)
    if target is None:
        raise model.WorkflowGuardError(
            f"[transition] {read_model.reference(conn, item)} has no {category} state in its"
            " workflow for this answer to move it to"
        )
    return str(target["key"])


def change(
    conn: sqlite3.Connection,
    identity: str,
    *,
    expected_revision: object,
    answers: object,
    own: object = None,
    field_notes: object = None,
    note: object = None,
    author: str | None = None,
) -> dict:
    """Replace the answer to an answered question, keeping the replaced one as a version.

    Held to the rules of a first answer. Refused for a question with a purpose,
    whose answer was carried out as it was given (`[purpose]`), for one that is not
    answered, on a closed item (`[item_closed]`: nobody is left to act on the
    change, and a goal or stage is closed as a task is), when nothing
    differs from the current answer, and past `MAX_ANSWER_VERSIONS`. The current
    answer stays on the request row and moves `resolved_at`, so a reader of what
    was answered after a time finds the change; the replaced one keeps the call
    that gave it.
    """

    expected_revision = model.count_field(expected_revision, "expected_revision")
    said = _note(note)
    with atomic_write(conn):
        row = _row(conn, identity)
        if row["revision"] != expected_revision:
            raise model.RevisionConflictError(expected_revision, row["revision"])
        _check_closer(conn, row, "answered")
        purpose = _carries(conn, row)
        if purpose is not None:
            raise model.PlanningError(
                f"[purpose] this question carried out its answer ({purpose}) when it was"
                " given: that answer is not changed"
            )
        if row["status"] != "answered":
            raise model.WorkflowGuardError("only an answered question's answer can be changed")
        item = read_model.item_by_id(conn, row["work_item_id"])
        if read_model.state_by_id(conn, item["state_id"])["is_terminal"]:
            raise model.WorkflowGuardError(
                "[item_closed] the work item is closed; reopen it to change the answer"
            )
        version = int(row["answer_version"])
        if version >= request_model.MAX_ANSWER_VERSIONS:
            raise model.WorkflowGuardError(
                f"[answer_versions] an answer has at most {request_model.MAX_ANSWER_VERSIONS}"
                " versions, and this one has them all"
            )
        parsed = _stored(row, answers, own, field_notes, said)
        if request_model.same_answer(
            json.loads(row["fields_json"]), parsed, json.loads(row["answers_json"])
        ):
            raise model.PlanningError("[unchanged] that is the answer already given")
        given = conn.execute(
            "SELECT call_id FROM work_item_events WHERE detail=?"
            " AND action IN ('request_answered','request_changed') ORDER BY id DESC LIMIT 1",
            (row["request_id"],),
        ).fetchone()
        conn.execute(
            "INSERT INTO work_item_request_answers(request_id,version,answers_json,answered_by,"
            "answered_at,call_id) VALUES(?,?,?,?,?,?)",
            (
                row["request_id"],
                version,
                row["answers_json"],
                row["answered_by"],
                row["resolved_at"],
                given[0] if given is not None else None,
            ),
        )
        changed = conn.execute(
            "UPDATE work_item_requests SET answers_json=?,answered_by=?,resolved_at=?,"
            "answer_version=answer_version+1,revision=revision+1"
            " WHERE request_id=? AND revision=? AND status='answered'",
            (
                model.dumps(parsed),
                model.actor(author),
                request_model.now(),
                row["request_id"],
                expected_revision,
            ),
        )
        if changed.rowcount != 1:  # pragma: no cover - the row was read under the write lock
            raise model.WorkflowGuardError("only an answered question's answer can be changed")
        questions.log_event(conn, row["work_item_id"], "request_changed", row["request_id"], author)
    words.bring_current(conn)
    return get(conn, row["request_id"])


def _note(note: object) -> str:
    """The comment on the whole question, or nothing."""

    return (
        model.multiline_field(note, "note", limit=request_model.MAX_NOTE)
        if note is not None
        else ""
    )


def _stored(row: sqlite3.Row, answers: object, own: object, field_notes: object, note: str) -> dict:
    """An answer as `answers_json` holds it, every part checked against the question's fields."""

    descriptors = json.loads(row["fields_json"])
    variants = request_model.per_field(own, descriptors, "own", limit=request_model.MAX_OWN)
    comments = request_model.per_field(
        field_notes, descriptors, "field_notes", limit=request_model.MAX_FIELD_NOTE
    )
    return request_model.stored_answers(
        request_model.answers(answers, descriptors, own=variants, field_notes=comments),
        note,
        own=variants,
        field_notes=comments,
    )
