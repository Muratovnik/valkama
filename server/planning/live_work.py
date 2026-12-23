"""Which items of a space have an agent at work on them right now.

A lease (`leases`) says whether anyone still stands behind a claim, over days.
This says what that someone is doing at this moment, for every item a view
draws, so a graph can move the work that is moving and leave the rest still.
An item takes its state from the sessions behind it:

- its claim: the session of the confirmed call that took it;
- each open step: the session its holder's label names. A subagent's step
  names its parent's session, as its claim does;
- an attempt Valkama runs on it, `starting` or `running`: `working` at once,
  because Valkama's runner holds that process itself.

| A session behind the item, checked in order | The item's state |
|---|---|
| not `active`, no row, or `last_seen` older than the common quiet period of a lease | none |
| `last_seen` older than `LIVE_QUIET` | `quiet`, with `quiet_since` |
| at work in a turn of its own, and this is the item it stands on | `working` |
| at work, and a live subagent of it wrote to this item since that subagent last started | `working` |
| at work, and a live subagent of it holds an open step of this item | `working` |
| at work, this item is in work or held by the session, and the label of a live subagent of it names it by its number | `working` |
| at work, this item is in work or held by the session, and a live subagent of it with no write and no step was given its number first in its packet | `working` |
| at work, and a live subagent of it with no other sign is under a session holding this item and no other | `working` |
| at work, and none of those | `held` |
| otherwise: the turn ended, it waits for a person, or it was opened with no prompt | `waiting`, `long` once `last_seen` is older than `WAITING_LONG`, `asks` while a notice stands in its open turn, with its reason and time |

A session is at work when a turn of its own runs or it has a live subagent.

A turn of its own runs when the last of its own events that open or end a turn, a
real start, a `prompt`, a `turn_end` or a `session_end`, is a `prompt`, and the client
is seen alive in it. Codex can also continue an interrupted turn without a new
prompt. A start with source `resume` then needs the usage reader to have seen the
person's continuation or its own work since that start, within `TURN_SILENT`.
Opening a window alone supplies none of these. Until the reader catches up, the
session waits. The continuation changes neither the prompt history nor the lease.
Codex sends no attention hook. The same reader can see that the only calls left
open in its turn are questions to the person. The wait begins when the last
other call ends, or at the question itself if there was no other call.

A notice (`attention`) reads by its type (`hooks.turns`): one that
waits for a person, a permission, an elicitation or the Enter after a usage limit, comes
in the middle of a turn as often as after one and opens or ends nothing; any other
type, `idle_prompt` and `other` among them, is not read at all.
A notice with no type, as every one before the type was kept, waits for a person. A
`resume`, which a tool call that ends such a wait records, is the client at work again,
read as the last event as a prompt is.
The client is seen alive by its transcript, written with every message and tool
result, as a subagent is: a turn runs while the later of its last event and that
file's time is within `TURN_SILENT`. After a notice the turn runs again once the
transcript is written later than the notice, which is the person's answer arriving:
of 156 recorded notices in the middle of a turn, the next line the client wrote to the
transcript was the person's answer in 154, and the client's own record of a hook or a
request in two. A `permission_prompt` whose row says it was a question (`hooks.asked`)
has the reason `question`. With no file written during this turn, including a file left by an
earlier turn, when the session was last heard from stands in for the file's
time: its own hooks, a launch of a subagent among them, its subagents' hooks and every
call to Planning move that, and no other tool does. A notice then stops the
turn until the next prompt, or a tool call that ends after it. A session whose open
turn a notice stopped `asks`: it stands in the middle of its work until a person
answers, which is not the wait of one whose turn is over.

A session whose own turn runs stands on one item. Among the items it holds, by the
claims its calls took and the open steps it holds itself, that is the one its own
confirmed write named last, whenever that was; the one it holds, when it holds one
and wrote to none; and with several held and none written to, none. Holding nothing,
it stands on the item its own write named last since its last prompt: what it writes
to is what it is working on. Everything else it holds reads `held`. A write is any
Planning write call the session confirmed and that names the item: a claim, a step, a
comment, a link (which names its source item). A session writes to its item when it
takes it and when it hands it over and seldom between, so a rule asking for a write
since the last prompt left the item still for most of the turn spent on it.

A prompt comes with every notice that wakes a coordinator, so its own turn says
little about a subagent working for an hour. What places a live subagent is `ladder`'s
order, the one usage is counted by, strongest first: it wrote to the item since it last
started, it holds an open step, the packet it was given or the label its launch gave it
names the item's number, as `mentions` reads a number in an agent's prose, or else its
parent holds this one item. A parent holding several places it on none: `agents` may say
a subagent stands on each item its parent held when it started and how many those were,
but as a reason to move they would move them all.

A number in a label or a packet is a mention: it can be the work, and it can be an
example, a neighbour or the goal the work belongs to. It places a subagent only on an
item in an `active` state of its workflow, or on one the same session holds, by a claim
or by an open step of its own or of its subagents. A mention of any other item, in
review, triage, deferred, blocked, closed, or ready with no such holder, moves nothing
and is passed over: the next number of the label is asked, and then the parent's one
item. The packet's number comes from the usage reader's pass over the subagent's
transcript, so it arrives up to a pass late, and until then that subagent has only its
lower signs. A session at work only through its subagents, its own turn over, stands
nowhere itself: its items move by them alone.

A live subagent is a subagent row of the session that is `active`, started since the
session's last real start and not fallen silent. A compacted context is reported as a
start too, and it is none: the client runs on with its turn and its subagents
(`sessions.COMPACTED_START`), so it counts neither as a lifecycle event nor as a start
here. A subagent continued later starts again under its own id, and its row's
`last_seen` says when, since only its start and its stop move that time. Only the
items the caller passes are mapped, whatever else a session wrote to.

An item takes the strongest state of its sessions and attempts, `working` before
`held` before `waiting` before a long `waiting` before `quiet`, a session that asks
before one of the same wait that does not, and an item with none stands in no map. A quiet item says when its latest session last gave a sign of
life. An asking item gives the fixed time of its notice. The others carry no time on purpose: `last_seen` moves with every event, and
a time in the map would make every event a new frame of the stream rather than
every change of state. `long` is no time: it turns once, when the session has been
silent for `WAITING_LONG`.

A subagent's own events carry its parent's session id and are about the subagent, so
only the session's own events count as its last one. Last means last to happen, as for
a tool call (`hooks.turns`): an event the spool delivered late is not the last for
arriving last, and what was written after it happened counts as after it. A subagent a
client restart cut off leaves no end, so only one started since the session's last
real start is taken to run. One that fell with the client running leaves no end
either, and its row's `last_seen` cannot tell: between a start and a stop nothing moves it, so an hour
behind is what a subagent working for an hour looks like. What does move is its
transcript, whose time is read as `agents` reads it. So a subagent runs for
`SUBAGENT_SILENT` past the later of its last start and that time. With no such file
to read, time since its start says nothing about its work, and only the day a silent
session gets stops it.

What the rule cannot see: a client that died in the middle of a turn reads as at work
for `TURN_SILENT` more, and one step of a turn that writes nothing for longer reads
`waiting` until it writes. A message a person queues while a notice waits is written to
the transcript too, and reads as the turn going on. A session that went on to another
item it holds stands on the one before until it writes to the new one. A subagent that
fell moves its items for up to `SUBAGENT_SILENT` more, and one in a single step that
writes nothing for longer stops moving until it writes. A label says what its launch
meant and not what the subagent does, so one that names an item in work that it only
reads moves that item. A link moves only its source item, the one its call names. A
session that is not at work puts nothing in the map for an item it only wrote to.

The map is at most eight reads, whatever the number of items: what the store holds, the
claims, the sessions, their lifecycle, who holds an open step, what the sessions at work
hold with where each last wrote, which of the items their subagents mention are in work,
and the attempts. The lifecycle is read only with a session heard from within
`LIVE_QUIET`, and the two reads of what is held only with a session at work. It asks the
status of one file for each session whose open turn is not a prompt within
`TURN_SILENT`, and for each live subagent started longer ago than `SUBAGENT_SILENT`. A
live subagent with no write of its own adds one read for each number its label names. A
store an earlier build wrote may lack what they ask for, and then the map is empty
rather than an error.

`placed` is the same read, and the map it gives is this one. Beside it, it says where
each live subagent stands, on one item by `ladder`'s order, which session each item's
state comes from, and what every session heard from within `LIVE_QUIET` is doing and
on what, which the live-work frame (`live_frame`) lists. It adds no read.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from .. import sessions, utc, utc_time
from ..hooks import turns
from . import agents, calls, ladder, leases, participation
from .states import OPEN_ITEMS

#: How long a live session may stay silent before it reads `quiet`.
LIVE_QUIET = timedelta(hours=24)
#: How long a waiting session may stay silent before it waits `long`, which a view may
#: fold away. Of 1,550 recorded returns to a session waiting in the same run, 99 in 100
#: came within an hour and every one within three: later than that a person comes back
#: by resuming the session, which starts it again.
WAITING_LONG = timedelta(hours=4)
#: How long a turn may go with no event and nothing written to its transcript before it
#: no longer runs. The longest such stretch across hundreds of recorded runs was ten
#: minutes, the limit of one shell command, and of 1,452 recorded turns 99 in 100 were
#: over within fifteen. A subagent gets longer (`SUBAGENT_SILENT`) because nothing ends
#: one that fell, while a session's turn that goes on writes again and runs again.
TURN_SILENT = timedelta(minutes=15)
#: How long a subagent's transcript may stay unwritten before it no longer runs. A
#: running agent's transcript goes unwritten for as long as one tool call or one
#: answer takes: the longest stretch across hundreds of recorded runs, some over three
#: hours long, was ten minutes, the limit of one shell command. Twice the hour a very
#: long step may take leaves it running, at the cost of two hours' motion on a fallen one.
SUBAGENT_SILENT = timedelta(hours=2)

WORKING = "working"
HELD = "held"
WAITING = "waiting"
QUIET = "quiet"
_STRENGTH = {WORKING: 0.0, HELD: 1.0, WAITING: 2.0, QUIET: 3.0}

#: What a turn of a session's own is doing, when it is open and neither over nor silent.
_RUNS = "runs"
_ASKS = "asks"
_WAIT_REASONS = {
    "permission_prompt": "permission",
    turns.QUESTION: "question",
    "elicitation_dialog": "question",
    "elicitation_url_dialog": "question",
    "quota_auto_resume_stale": "quota",
}

_SECOND = 19

#: Whether this store holds every column the reads below ask for. A table that
#: is not there has no rows here, so one answer covers a missing table as well.
_HOLDS_EVERYTHING = (
    "SELECT (SELECT COUNT(*) FROM pragma_table_info('work_items') WHERE name = 'claim_call_id')"
    " + (SELECT COUNT(*) FROM pragma_table_info('sessions')"
    "    WHERE name IN ('parent_session_id', 'agent_id', 'label', 'transcript_path'))"
    " + (SELECT COUNT(*) FROM pragma_table_info('execution_events')"
    "    WHERE name IN ('agent_id', 'work_item_id', 'source'))"
    " + (SELECT COUNT(*) FROM pragma_table_info('executions') WHERE name = 'status')"
    " + (SELECT COUNT(*) FROM pragma_table_info('usage_runs') WHERE name = 'packet_item')"
)
_COLUMNS_ASKED = 10

#: The session of each confirmed call that took a claim on one of these items.
_CLAIMS = (
    "SELECT w.work_item_id, c.session_id FROM work_items w"
    " JOIN execution_events c ON c.id = w.claim_call_id"
    " WHERE w.work_item_id IN (SELECT value FROM json_each(?))"
    " AND w.claim_ref != '' AND c.identity_state = ?"
    " AND COALESCE(c.session_id, '') != ''"
)

#: The rows of these sessions and of every active top-level session heard from
#: since the second given, which may have written to an item without holding it;
#: then the running subagents under all of them. One read, so the map stays small.
#: The subagents are the `sessions_parent` index; the recent sessions are a
#: scan of the session rows, which no index orders by time.
_SESSIONS = (
    "WITH top AS (SELECT value AS id FROM json_each(?1)"
    " UNION SELECT id FROM sessions"
    "  WHERE status = 'active' AND parent_session_id = '' AND last_seen >= ?2)"
    " SELECT id, '' AS parent, '' AS agent_id, '' AS label, status, last_seen,"
    " transcript_path, NULL AS packet_item FROM sessions WHERE id IN (SELECT id FROM top)"
    " UNION ALL"
    " SELECT id, parent_session_id, agent_id, label, status, last_seen, '',"
    " (SELECT u.packet_item FROM usage_runs u WHERE u.session_id = parent_session_id"
    "  AND u.agent_id = sessions.agent_id) FROM sessions"
    " WHERE parent_session_id != '' AND status = 'active'"
    " AND parent_session_id IN (SELECT id FROM top)"
)

#: SQL over `execution_events e`: each kind of a session's own events the lifecycle read
#: takes the last of. A compacted context is no real start.
_OWN = "COALESCE(e.agent_id, '') = ''"
_LAST_OF = {
    "last_event": f"{turns.LAST_EVENT} AND {_OWN}",
    "turn_event": f"{turns.TURN_EVENT} AND {_OWN}",
    "last_start": f"e.kind = 'session_start' AND COALESCE(e.source, '') != ?4 AND {_OWN}",
    "last_prompt": f"e.kind = 'prompt' AND {_OWN}",
}
#: The newest of each by arrival, walking `execution_events_session` back from the
#: session's newest row; then of each the one that happened last (`turns.happened_last`).
_NEWEST_OF = ", ".join(
    "(SELECT e.id FROM execution_events e"  # noqa: S608 - constant text
    f" WHERE e.session_id = j.value AND e.session_id IS NOT NULL AND {where}"
    f" ORDER BY e.id DESC LIMIT 1) AS {name}"
    for name, where in _LAST_OF.items()
)
_HAPPENED_LAST_OF = ", ".join(
    f"{turns.happened_last('newest.session_id', f'newest.{name}', where)} AS {name}"
    for name, where in _LAST_OF.items()
)

#: One row per session: its last lifecycle event of its own, a notice included, and the
#: last that opens or ends a turn, each with its time; when it last really started, a
#: compacted context being neither; and whether it was ever given a prompt. Last means
#: last to happen, as a tool call reads it. Then, in the order they happened, each item
#: its own confirmed write calls named since its last prompt. Then, in that order too,
#: each start of a subagent of it and each of their writes since that real start: what a
#: subagent wrote before it last started is not what it is doing now. A write call is
#: recorded as it is made, so it happened where it arrived; a start the spool delivered
#: late stands among the rows that happened after it (`turns.placed`), and what happened
#: since an event is read as `turns.happened_after` reads it. Each subquery walks
#: `execution_events_session`, and the writes are ranges of that index.
_LIFECYCLE = (
    "WITH newest AS MATERIALIZED (SELECT j.value AS session_id,"  # noqa: S608 - constant text
    f" {_NEWEST_OF} FROM json_each(?1) j),"
    f" last AS MATERIALIZED (SELECT newest.session_id, {_HAPPENED_LAST_OF} FROM newest)"
    " SELECT l.session_id, a.kind AS last_kind,"
    " COALESCE(a.occurred_at, a.received_at) AS last_at, t.kind AS turn_kind,"
    " COALESCE(t.occurred_at, t.received_at) AS turn_at,"
    " (SELECT COALESCE(s.occurred_at, s.received_at) FROM execution_events s"
    "  WHERE s.id = l.last_start) AS started, l.last_prompt IS NOT NULL AS prompted,"
    " NULL AS written, '' AS agent_id, 0 AS happened,"
    f" CASE WHEN a.kind = '{turns.ATTENTION}' AND a.source = '{turns.QUESTION}'"
    " THEN a.source ELSE a.reason END AS notice_type,"
    " CASE WHEN t.client = 'codex' AND (t.kind = 'prompt'"
    "   OR (t.kind = 'session_start' AND t.source = 'resume'))"
    " THEN (SELECT CASE WHEN json_valid(u.state)"
    "   THEN json_array("
    f"    strftime('{utc_time.SQL_MILLISECONDS}', json_extract(u.state, '$.codex.continued_at'), 'unixepoch'),"
    f"    strftime('{utc_time.SQL_MILLISECONDS}', json_extract(u.state, '$.clock.question_since'), 'unixepoch')"
    "   ) END"
    "  FROM usage_runs u JOIN sessions opened ON opened.id = u.session_id"
    "  WHERE u.session_id = l.session_id AND u.agent_id = '' AND u.client = t.client"
    "  AND u.status = 'reading' AND u.path = opened.transcript_path) END AS progress"
    " FROM last l LEFT JOIN execution_events a ON a.id = l.last_event"
    " LEFT JOIN execution_events t ON t.id = l.turn_event"
    " UNION ALL"
    " SELECT l.session_id, NULL, NULL, NULL, NULL, NULL, 0, e.work_item_id, '', e.id, NULL, NULL"
    " FROM last l CROSS JOIN execution_events e"
    " ON e.session_id = l.session_id AND l.last_prompt IS NOT NULL"
    f" AND {turns.happened_after('l.session_id', 'l.last_prompt')}"
    " WHERE e.kind = ?2 AND e.identity_state = ?3 AND e.work_item_id IS NOT NULL"
    " AND COALESCE(e.agent_id, '') = ''"
    " UNION ALL"
    " SELECT l.session_id, NULL, NULL, NULL, NULL, NULL, 0, e.work_item_id, e.agent_id,"
    " CASE WHEN e.kind = 'subagent_start'"
    f" THEN {turns.placed('e.session_id', 'e.id')} ELSE e.id END, NULL, NULL"
    " FROM last l CROSS JOIN execution_events e ON e.session_id = l.session_id"
    f" AND {turns.happened_after('l.session_id', 'l.last_start')}"
    " WHERE COALESCE(e.agent_id, '') != '' AND (e.kind = 'subagent_start'"
    " OR (e.kind = ?2 AND e.identity_state = ?3 AND e.work_item_id IS NOT NULL))"
    " ORDER BY happened"
)

#: What these sessions hold, and where each last wrote among it. First every open item
#: their confirmed calls claimed and still hold, in any space, since closing one ends its claim; the open steps each holds itself
#: are given, since a step's holder is read from its item. Then one row per session that
#: holds anything: the held item its own confirmed write named last. That walks
#: `execution_events_session` back from the session's newest event to the first that
#: names a held item, which a claim is, so it ends at the claim at the latest.
_HOLDS = (
    "WITH held(session_id, item) AS ("  # noqa: S608 - constant text
    f" SELECT c.session_id, w.work_item_id FROM {OPEN_ITEMS}"
    " JOIN execution_events c ON c.id = w.claim_call_id"
    " WHERE w.claim_ref != '' AND c.identity_state = ?1"
    " AND c.session_id IN (SELECT value FROM json_each(?2))"
    " UNION SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')"
    " FROM json_each(?3))"
    " SELECT session_id, item, 0 AS stands FROM held"
    " UNION ALL"
    " SELECT s.session_id, (SELECT e.work_item_id FROM execution_events e"
    "  WHERE e.session_id = s.session_id AND e.session_id IS NOT NULL"
    "  AND e.kind = ?4 AND e.identity_state = ?1 AND COALESCE(e.agent_id, '') = ''"
    "  AND e.work_item_id IN (SELECT h.item FROM held h WHERE h.session_id = s.session_id)"
    "  ORDER BY e.id DESC LIMIT 1), 1"
    " FROM (SELECT DISTINCT session_id FROM held) s"
)

#: Which of these items are in work: in an active state of their workflow.
_IN_WORK = (
    "SELECT w.work_item_id FROM work_items w JOIN workflow_states s ON s.state_id = w.state_id"
    " WHERE w.work_item_id IN (SELECT value FROM json_each(?)) AND s.category = 'active'"
)

#: The items an attempt is running on.
_ATTEMPTS = (
    "SELECT DISTINCT work_item_id FROM executions"
    " WHERE work_item_id IN (SELECT value FROM json_each(?))"
    " AND status IN ('starting', 'running')"
)


def _holds_everything(conn: sqlite3.Connection) -> bool:
    return int(conn.execute(_HOLDS_EVERYTHING).fetchone()[0]) == _COLUMNS_ASKED


@dataclass
class _Lifecycle:
    """What the lifecycle read says of one session."""

    #: Its last own event, a notice included, and when, to the second.
    last_kind: str = ""
    notice_type: str = ""
    last_at: str = ""
    #: The last of its own events that open or end a turn, and when.
    turn_kind: str = ""
    turn_at: str = ""
    #: The latest work of an explicitly continued turn, after this opening.
    continued_at: str = ""
    question_since: str = ""
    started: str = ""
    prompted: bool = False
    #: The item its own latest write since its last prompt named.
    wrote_last: str | None = None
    #: What each subagent wrote to since it last started.
    by_agent: dict[str, set[str]] = field(default_factory=dict)
    #: The item of each subagent's latest write since it last started.
    last_by_agent: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class _Unwritten:
    """What is known of a live subagent that has written nothing since it started."""

    packet_item: str | None
    label: str


@dataclass(frozen=True)
class _SeenOn:
    """What a session heard from within `LIVE_QUIET` is seen doing, at work or not."""

    #: The items its live subagents wrote to.
    items: set[str]
    #: The listed items their labels name, whether or not a mention places anyone there.
    named: set[str]
    #: Its live subagents, each spelled as a holder's label spells it.
    agents: set[str]
    #: What its own turn says before subagents contribute to the item state.
    turn: dict[str, str] | None
    #: The item its own latest write since its last prompt named.
    wrote_last: str | None
    #: When what it is doing now began: its turn's last event, or the end of its last turn.
    since: str
    #: Whether it was ever given a prompt.
    prompted: bool
    #: Its live subagents with no write of their own, and what their launch said of them.
    unwritten: dict[str, _Unwritten] = field(default_factory=dict)
    #: The others, each with the item its latest write named: where `ladder` places it.
    last_written: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class SessionWork:
    """One top-level session heard from within `LIVE_QUIET`, as the live-work frame lists it."""

    #: `working` or `waiting`.
    state: str
    #: Whether it has waited for longer than `WAITING_LONG`.
    long: bool
    #: Whether a notice stands in its open turn: it waits for a person in the middle of it.
    asks: bool
    #: When its current activity began, including a wait seen in its own log.
    since: str
    #: Whether it was ever given a prompt: one opened and left alone waits for nobody.
    prompted: bool
    #: Every item its work is on: what it holds, where it stands, where its subagents stand.
    items: frozenset[str]
    #: How many live subagents it has.
    subagents: int
    #: Only an observed turn, a pending notice or an explicit turn end.
    turn: dict[str, str] | None
    wait_reason: str | None = None


@dataclass(frozen=True)
class Placement:
    """What `placed` reads: the map a graph moves by, and who stands where.

    `agents` counts the live subagents `ladder`'s order places on each item, each on
    one item, so it may name an item the caller did not pass. `shown_by` names, for an
    item of the map, the session its state comes from; an item only an attempt moves
    has none. `sessions` holds every top-level session heard from within `LIVE_QUIET`,
    whether or not any of its work is among the items passed.
    """

    live: dict[str, dict]
    agents: dict[str, int] = field(default_factory=dict)
    shown_by: dict[str, str] = field(default_factory=dict)
    sessions: dict[str, SessionWork] = field(default_factory=dict)


@dataclass(frozen=True)
class _Holds:
    """What the sessions at work hold, in any space."""

    #: By its claims and the open steps it holds itself.
    own: dict[str, set[str]]
    #: Those and the open steps its subagents hold.
    every: dict[str, set[str]]
    #: The open step each subagent holds, by session and agent.
    steps: dict[tuple[str, str], str] = field(default_factory=dict)
    #: Among what it holds itself, the item its own write named last.
    wrote_last: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class _Mentions:
    """The items that numbers in labels and packets place live subagents on."""

    #: By session, every listed item a label of its subagents names.
    items: dict[str, set[str]]
    #: By session and agent, for one with no write and no step: its packet's item, else
    #: the first its label names.
    first: dict[tuple[str, str], str]


@dataclass(frozen=True)
class _LowerSigns:
    """What `_lower_signs` finds for subagents with no write of their own."""

    #: The items the map moves for them, each with the session that moves it: a mentioned
    #: item, or a parent's single hold.
    moved: dict[str, str]
    #: Where each stands, by session and agent, as `ladder` orders the signs.
    placed: dict[tuple[str, str], str]


def _behind(
    conn: sqlite3.Connection, listed: list[Mapping]
) -> tuple[dict[str, dict[str, set[str]]], dict[str, set[str]]]:
    """The sessions behind each item, its claim's and its open steps' holders'.

    Each comes with the subagents of that session that hold an open step of the item.
    Beside them, the listed items each session holds an open step of itself.
    """

    behind: dict[str, dict[str, set[str]]] = {}
    own_steps: dict[str, set[str]] = {}
    # An item whose record says nobody claims it is not read again.
    claimed = [str(item["work_item_id"]) for item in listed if item.get("claim_ref") != ""]
    for row in conn.execute(_CLAIMS, (json.dumps(claimed), calls.CONFIRMED)):
        behind.setdefault(str(row["work_item_id"]), {}).setdefault(str(row["session_id"]), set())
    for item in listed:
        for step in item["checklist"]:
            holder = None if step["done"] else calls.holder_ids(str(step["claimed_by"] or ""))
            if holder is not None:
                identity = str(item["work_item_id"])
                agents = behind.setdefault(identity, {}).setdefault(holder[0], set())
                if holder[1] is not None:
                    agents.add(holder[1])
                else:
                    own_steps.setdefault(holder[0], set()).add(identity)
    return behind, own_steps


def _lifecycle(conn: sqlite3.Connection, awake: list[str]) -> dict[str, _Lifecycle]:
    found = {session: _Lifecycle() for session in awake}
    parameters = (json.dumps(awake), calls.KIND, calls.CONFIRMED, sessions.COMPACTED_START)
    for row in conn.execute(_LIFECYCLE, parameters):
        read = found[str(row["session_id"])]
        agent, item = str(row["agent_id"]), row["written"]
        if agent and item is None:
            read.by_agent[agent] = set()
            read.last_by_agent.pop(agent, None)
        elif agent:
            read.by_agent.setdefault(agent, set()).add(str(item))
            read.last_by_agent[agent] = str(item)
        elif item is not None:
            read.wrote_last = str(item)
        else:
            read.last_kind = str(row["last_kind"] or "")
            read.notice_type = str(row["notice_type"] or "")
            read.last_at = str(row["last_at"] or "")[:_SECOND]
            read.turn_kind = str(row["turn_kind"] or "")
            read.turn_at = str(row["turn_at"] or "")[:_SECOND]
            if row["progress"] and row["turn_at"]:
                # Compare milliseconds before rounding. A second opening or a
                # new prompt may have arrived in the same second as the call.
                continued, question = json.loads(row["progress"])
                if read.turn_kind == "session_start" and continued and continued >= row["turn_at"]:
                    read.continued_at = continued[:_SECOND]
                # A confirmed continuation keeps the same turn, including a
                # question already open when the window was reopened. A new
                # prompt starts another turn and cannot inherit the question.
                if question and (read.continued_at or question >= row["turn_at"]):
                    read.question_since = question[:_SECOND]
            read.started = str(row["started"] or "")[:_SECOND]
            read.prompted = bool(row["prompted"])
    return found


def _named_by(label: str, references: Mapping[str, str]) -> set[str]:
    """The items a subagent's label names by number. A number its cut ran through names none."""

    return {
        references[reference]
        for reference in ladder.named_references(label)
        if reference in references
    }


def _runs(subagent: sqlite3.Row, session: str, transcript: str, now: datetime) -> bool:
    """Whether a subagent started since its session really started has not fallen silent."""

    started = str(subagent["last_seen"])[:_SECOND]
    if started >= (now - SUBAGENT_SILENT).strftime(utc_time.PREFIX):
        return True
    written = agents.transcript_moment(transcript, session, str(subagent["agent_id"]))
    if written:
        return written >= (now - SUBAGENT_SILENT).strftime(utc_time.PREFIX)
    return started >= (now - LIVE_QUIET).strftime(utc_time.PREFIX)


def _turn(read: _Lifecycle, transcript: str, heard: str, now: datetime) -> str:
    """What an open turn of the session's own is doing: `_RUNS`, `_ASKS`, or neither.

    Neither is a turn that is over, or one whose client has not been seen alive in it
    for `TURN_SILENT`. `heard` is when the session was last heard from, which stands
    in for a transcript there is none to read: its hooks and its calls to Planning move
    it, so a client that fell does not read as at work for the day a silent session gets.
    """

    limit = (now - TURN_SILENT).strftime(utc_time.PREFIX)
    if read.turn_kind != "prompt" and not read.continued_at:
        return ""
    if read.question_since and read.question_since <= now.strftime(utc_time.PREFIX):
        return _ASKS
    # The read counts only a notice that waits for the person.
    noticed = read.last_kind == turns.ATTENTION
    if read.turn_kind != "prompt":
        if not limit <= read.continued_at <= now.strftime(utc_time.PREFIX):
            return ""
        if not noticed:
            return _RUNS
    if not noticed and read.last_at >= limit:
        return _RUNS
    written = agents.session_transcript_moment(transcript)
    if noticed and written <= read.last_at:
        return _ASKS
    # A previous turn's file tells us nothing about this one. A file written
    # in the prompt's second may already belong to this turn. A later hook
    # from a child should not overrule it or answer a pending notice.
    if written < read.turn_at:
        written = ""
    return _RUNS if max(written or heard, read.last_at) >= limit else ""


def _states(
    conn: sqlite3.Connection,
    named: set[str],
    references: Mapping[str, str],
    horizon: timedelta,
) -> tuple[dict[str, dict], dict[str, _SeenOn]]:
    """The state of every live session, named or recently heard from, and what it is seen on.

    A session at work reads `working` here; which items it moves is the item's
    question, answered in `placed`. `references` are the items a label can name.
    `horizon` is how long a session may be silent and still be live: the common
    quiet period of a lease, since a session has no item of its own to take a
    space's from.
    """

    now = leases.utc_now()
    recent = utc.seconds(now - LIVE_QUIET)
    live: dict[str, dict] = {}
    heard: dict[str, str] = {}
    subagents: dict[str, list[sqlite3.Row]] = {}
    transcripts: dict[str, str] = {}
    for row in conn.execute(_SESSIONS, (json.dumps(sorted(named)), recent)):
        if row["parent"]:
            subagents.setdefault(str(row["parent"]), []).append(row)
            continue
        transcripts[str(row["id"])] = str(row["transcript_path"] or "")
        seen = leases.moment(row["last_seen"])
        if row["status"] != "active" or seen is None or seen < now - horizon:
            continue
        if seen < now - LIVE_QUIET:
            live[str(row["id"])] = {"state": QUIET, "quiet_since": utc.seconds(seen)}
        else:
            live[str(row["id"])] = {
                "state": WAITING,
                "long": seen < now - WAITING_LONG,
                "asks": False,
            }
            heard[str(row["id"])] = utc.seconds(seen)
    awake = sorted(heard)
    if not awake:
        return live, {}
    seen_on: dict[str, _SeenOn] = {}
    for session, read in _lifecycle(conn, awake).items():
        items: set[str] = set()
        named_items: set[str] = set()
        running: set[str] = set()
        unwritten: dict[str, _Unwritten] = {}
        last_written: dict[str, str] = {}
        for row in subagents.get(session, []):
            # A subagent started in the second its session started counts, as a
            # claim and a launch in one second do in `agents`.
            if str(row["last_seen"])[:_SECOND] >= read.started and _runs(
                row, session, transcripts[session], now
            ):
                agent, label = str(row["agent_id"]), str(row["label"] or "")
                running.add(calls.label_id(agent))
                written = read.by_agent.get(agent, set())
                items |= written
                named_items |= _named_by(label, references)
                if written:
                    last_written[calls.label_id(agent)] = read.last_by_agent[agent]
                else:
                    packet = row["packet_item"]
                    unwritten[calls.label_id(agent)] = _Unwritten(
                        str(packet) if packet else None, label
                    )
        turn = _turn(read, transcripts[session], heard[session][:_SECOND], now)
        since = read.last_at if read.turn_kind == "prompt" else read.turn_at
        if turn == _ASKS and read.question_since:
            since = read.question_since
        stamp = f"{since}Z" if since else heard[session]
        own = None
        if turn == _RUNS:
            own = {"state": WORKING, "since": stamp}
        elif turn == _ASKS:
            own = {
                "state": WAITING,
                "since": stamp,
                "wait_reason": "question"
                if read.question_since
                else _WAIT_REASONS.get(read.notice_type, "unknown"),
            }
        elif read.turn_kind == "turn_end":
            own = {"state": WAITING, "since": stamp}
        seen_on[session] = _SeenOn(
            items=items,
            named=named_items,
            agents=running,
            turn=own,
            wrote_last=read.wrote_last,
            since=stamp,
            prompted=read.prompted,
            unwritten=unwritten,
            last_written=last_written,
        )
        if turn == _RUNS or running:
            live[session] = {"state": WORKING}
        elif own and "wait_reason" in own:
            live[session].update(asks=True, wait_reason=own["wait_reason"], asked_at=stamp)
    return live, seen_on


def _holds(
    conn: sqlite3.Connection,
    at_work: list[str],
    own_steps: Mapping[str, set[str]],
    held_steps: Mapping[str, str] | None,
) -> _Holds:
    """What the sessions at work hold in any space, and where each last wrote among it."""

    found = _Holds({session: set() for session in at_work}, {session: set() for session in at_work})
    if not at_work:
        return found
    for session in at_work:
        found.own[session] |= own_steps.get(session, set())
    held = ladder.held_steps(conn) if held_steps is None else held_steps
    for holder, item in held.items():
        ids = calls.holder_ids(holder)
        if ids is None or ids[0] not in found.own:
            continue
        if ids[1] is None:
            found.own[ids[0]].add(item)
        else:
            found.every[ids[0]].add(item)
            found.steps[(ids[0], ids[1])] = item
    stepped = [[session, item] for session in at_work for item in sorted(found.own[session])]
    parameters = (calls.CONFIRMED, json.dumps(at_work), json.dumps(stepped), calls.KIND)
    for row in conn.execute(_HOLDS, parameters):
        session = str(row["session_id"])
        if not row["stands"]:
            found.own[session].add(str(row["item"]))
        elif row["item"] is not None:
            found.wrote_last[session] = str(row["item"])
    for session in at_work:
        found.every[session] |= found.own[session]
    return found


def _stands(session: str, seen: _SeenOn, holds: _Holds) -> str | None:
    """The one item a session whose own turn runs stands on; see the module's rule."""

    own = holds.own[session]
    if not own:
        return seen.wrote_last
    if session in holds.wrote_last:
        return holds.wrote_last[session]
    return next(iter(own)) if len(own) == 1 else None


def _mentioned(
    conn: sqlite3.Connection,
    at_work: list[str],
    seen_on: Mapping[str, _SeenOn],
    holds: _Holds,
) -> _Mentions:
    """Where the numbers in labels and packets place subagents; see the module's rule."""

    ordered: dict[tuple[str, str], list[str]] = {}
    named: dict[str, set[str]] = {}
    for session in at_work:
        named[session] = set(seen_on[session].named)
        for agent, known in seen_on[session].unwritten.items():
            signs = [] if known.packet_item is None else [known.packet_item]
            signs.extend(ladder.named_items(conn, known.label))
            ordered[(session, agent)] = signs
            named[session].update(signs)
    asked = sorted(set().union(*named.values()))
    in_work = (
        {str(row[0]) for row in conn.execute(_IN_WORK, (json.dumps(asked),))} if asked else set()
    )
    counted = {
        session: items & (in_work | holds.every[session]) for session, items in named.items()
    }
    first: dict[tuple[str, str], str] = {}
    for key, signs in ordered.items():
        item = next((sign for sign in signs if sign in counted[key[0]]), None)
        if item is not None:
            first[key] = item
    return _Mentions(
        {session: items & seen_on[session].named for session, items in counted.items()}, first
    )


def _lower_signs(
    at_work: list[str], seen_on: Mapping[str, _SeenOn], holds: _Holds, mentions: _Mentions
) -> _LowerSigns:
    """What subagents with no write of their own stand on, by the rest of `ladder`'s order.

    A step it holds, wherever that is, leaves nothing to add to the map: `placed`
    moves a listed one, and an unlisted one still says this subagent is on it and not
    on its parent's.
    """

    found = _LowerSigns({}, {})
    for session in at_work:
        for agent in seen_on[session].unwritten:
            key = (session, agent)
            step = holds.steps.get(key)
            if step is not None:
                found.placed[key] = step
            elif key in mentions.first:
                found.moved[mentions.first[key]] = session
                found.placed[key] = mentions.first[key]
            elif len(holds.every[session]) == 1:
                found.moved.update(dict.fromkeys(holds.every[session], session))
                found.placed[key] = next(iter(holds.every[session]))
    return found


def _strength(state: Mapping) -> float:
    strength = _STRENGTH[state["state"]]
    return strength + (0.5 if state.get("long") else 0.0) - (0.25 if state.get("asks") else 0.0)


def _outdoes(first: dict | None, second: dict) -> bool:
    """Whether an item that shows `first` shows `second` instead, once both stand behind it."""

    if first is None or _strength(second) < _strength(first):
        return True
    return first["state"] == second["state"] == QUIET and (
        second["quiet_since"] > first["quiet_since"]
    )


def live_work(
    conn: sqlite3.Connection, items: Iterable[Mapping], *, settings: participation.Settings
) -> dict[str, dict]:
    """The items with live work on them, each with its state; see the module's rule.

    `items` are records as a list read presents them: an id, a claim and a checklist. One
    with no `claim_ref` has its claim read.
    `settings` is the read's snapshot of the participation setting.
    """

    listed = list(items)
    if not listed:
        return {}
    return placed(conn, listed, settings=settings).live


def placed(
    conn: sqlite3.Connection,
    items: Iterable[Mapping],
    *,
    settings: participation.Settings,
    held_steps: Mapping[str, str] | None = None,
) -> Placement:
    """The map `live_work` gives, with where each live subagent stands and what each session does.

    One read for both: the map is the graph's, unchanged, and the rest is what the
    live-work frame lists. A subagent stands where `ladder` places it: the item of
    its latest write since it last started, else an open step it holds, the item its
    packet names first, the first item its label names, or its session's one hold. A
    number counts only for an item in work or held by the same session.

    `settings` is the read's snapshot of the participation setting, which gives the
    common quiet period a session is live within (`leases.quiet_period`).
    `held_steps` is `ladder.held_steps` as the caller already read it, by holder,
    for a caller whose items are every open item: it saves the read of them all.
    """

    listed = list(items)
    if not _holds_everything(conn):
        return Placement({})
    order = [str(item["work_item_id"]) for item in listed]
    identities = json.dumps(order)
    behind, own_steps = _behind(conn, listed)
    references = {
        str(item["reference"]): str(item["work_item_id"]) for item in listed if "reference" in item
    }
    states, seen_on = _states(
        conn,
        {session for held in behind.values() for session in held},
        references,
        leases.quiet_period(settings, None),
    )
    at_work = sorted(session for session in seen_on if states[session]["state"] == WORKING)
    holds = _holds(conn, at_work, own_steps, held_steps)
    mentions = _mentioned(conn, at_work, seen_on, holds)
    found: dict[str, dict] = {}
    shown_by: dict[str, str] = {}
    for identity, holders in behind.items():
        for session, holding in holders.items():
            state = states.get(session)
            if state is None:
                continue
            if state["state"] == WORKING and not holding & seen_on[session].agents:
                state = {"state": HELD}
            if _outdoes(found.get(identity), state):
                found[identity] = state
                shown_by[identity] = session
    # Where a session at work stands and what its subagents are seen on moves,
    # whether the session holds the item or not.
    mapped = set(order)
    stands: dict[str, str] = {}
    for session in at_work:
        seen = seen_on[session]
        moved = seen.items | mentions.items[session]
        running = seen.turn is not None and seen.turn["state"] == WORKING
        own = _stands(session, seen, holds) if running else None
        if own is not None:
            stands[session] = own
            moved.add(own)
        for identity in moved & mapped:
            found[identity] = {"state": WORKING}
            shown_by[identity] = session
    lower = _lower_signs(at_work, seen_on, holds, mentions)
    for identity, session in lower.moved.items():
        if identity in mapped:
            found[identity] = {"state": WORKING}
            shown_by[identity] = session
    for row in conn.execute(_ATTEMPTS, (identities,)):
        identity = str(row["work_item_id"])
        if found.get(identity, {}).get("state") != WORKING:
            # The attempt moves the row, so it shows no session's state: the one
            # that waits behind the item is not what the row says.
            found[identity] = {"state": WORKING}
            shown_by.pop(identity, None)
    # In the items' order, so an unchanged map is an unchanged frame of the stream.
    live = {identity: found[identity] for identity in order if identity in found}
    agents: dict[str, int] = {}
    known: dict[str, SessionWork] = {}
    for session, seen in seen_on.items():
        state = states[session]
        work = {identity for identity, holders in behind.items() if session in holders}
        if state["state"] == WORKING:
            standing = dict(seen.last_written)
            for agent in seen.unwritten:
                item = lower.placed.get((session, agent))
                if item is not None:
                    standing[agent] = item
            for item in standing.values():
                agents[item] = agents.get(item, 0) + 1
            work |= seen.items | mentions.items[session] | set(standing.values())
            if session in stands:
                work.add(stands[session])
        known[session] = SessionWork(
            state=str(state["state"]),
            long=bool(state.get("long")),
            asks=bool(state.get("asks")),
            since=seen.since,
            prompted=seen.prompted,
            items=frozenset(work),
            subagents=len(seen.agents),
            turn=seen.turn,
            wait_reason=state.get("wait_reason"),
        )
    return Placement(
        live,
        agents,
        {identity: shown_by[identity] for identity in live if identity in shown_by},
        known,
    )
