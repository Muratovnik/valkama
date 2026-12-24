"""The tables that say how much was worked on what, and what it would cost at API prices.

Added with schema 11, and additive: `store.connect()` runs this script against an
upgraded store under its recovery point, exactly as against a fresh one. Everything
here is derived from the clients' transcripts and can be read again from them; no
message or command text is stored, only ids, times, counters and one work item id.

`usage_runs`: one row for each transcript being read, a session's own or a subagent's.
It holds where reading stopped, the state of the reader as JSON of ids, times and
counters, the time left out by class, and the item its packet named.

`usage_segments`: one row per stretch of work with no hole in it, so a reader can take
the union of rows from any number of agents. A new row starts when the item, the
model, the quality or what the work ran under (`organization`, `environment`, `effort`,
`advisor_model`) changes, after every hole, and at every write. `provisional` is
1 while a later write in the same turn can still move the row to its own item; such a
row already names the item the rule gives it so far, so a reader takes it as it is.

A token column holds what that row's requests reported, and NULL when none reported
that kind. `input_tokens` excludes the cache at both clients, so the kinds do not
overlap and add up to what was sent. `reasoning_tokens` is the part of `output_tokens`
spent on reasoning and is not priced apart. `cache_write_5m_tokens` holds the shorter
retention a client offers, thirty minutes at OpenAI, and `cache_write_1h_tokens` the
longer. `estimated_api_cost_usd` is an estimate at public API prices (`usage_prices`,
named by `price_book`), not a bill: a subscription pays differently. It is NULL for
a row with no request and for a model no price is known for.

`usage_requests`: which run counts each request, by a hash of its id (`request_key`),
one row per request in the whole store since schema 16, so a resumed session writing
old records again, or a file copied into another session's folder, counts nothing twice.
`request_id` is the same hash of the client's own request id where a Claude record
carries one. Which run a request met in two runs belongs to is `usage_claims`' rule.

`usage_yields`, since schema 16: one row for each request a run met and left to whichever
run holds it. No run both holds and leaves the same request, and a row names no holder,
so nothing here changes when a claim moves.

Schema 16 added, all empty or 0 in an upgraded store until its runs are read again:

- to a segment, what its work ran under, read from the transcript alone and NULL where
  the transcript says nothing, never a guess. Only ids and short labels are kept: no
  e-mail, name or path, and a value that is no short plain token is NULL. A change of
  any of them ends a row at its moment and changes nothing about what the time was: a
  record that only says what the work after it runs under is no record of the work.

  - `organization`: the id of the organization the requests were made for, the only
    account identifier kept. At Claude it is the latest `credential_org` attachment
    before the row: the client writes one before a request whenever the organization
    changed, so a row before the first one is NULL and a row ends at each new one. At
    Codex it is the account that created the thread (`creator_account_id` in the
    rollout's first record), for the whole rollout.
  - `environment`: how the client ran, one of `ide` (an IDE extension), `terminal` (the
    CLI), `app` (a desktop application) and `headless` (the SDK, no window), from
    Claude's `entrypoint` or the `originator` a Codex rollout starts with. A transcript
    a client in WSL wrote, whose reported path is on the distribution's share
    (`\\\\wsl.localhost\\<distribution>\\...` or `\\\\wsl$\\<distribution>\\...`), adds
    `@wsl:<distribution>`: `terminal@wsl:Ubuntu`. NULL for a client outside the list,
    whatever the path, and for a distribution whose name is not letters, digits, `.`,
    `_` and `-`, up to 64 of them.
  - `effort`: the effort the requests ran with, as the client names it (`low` to
    `max`): Claude's per-turn override where the turn has one that is such a word, else
    the session's; at Codex the one each turn's `turn_context` names.
  - `advisor`: 1 on a row holding an advisor call's tokens. Such a row is its own, with
    no seconds and the adviser's `model`, even when that is the executor's model.
  - `advisor_model`: the adviser the turn had configured. On the executor's rows it is
    the one its requests named, NULL with none or with a name that is no model id
    (letters, digits, `.`, `_`, `-` and `:`, up to 128 of them); on an advisor row, the
    adviser that ran. Within a run, the rows with one `advisor_model` are the
    executor's work with that adviser and the adviser's own calls, so what the advisor
    cost an executor is the cost of its run's rows with `advisor` 1, beside the
    executor's own rows.

- to a run, `launch_class`: the class a Claude subagent's launch declared in front of its
  description (`<class>: ...`), read from the client's metadata file beside the
  transcript (`agent-<id>.meta.json`) while it is there, else from the label the hooks
  recorded for the launch. NULL for a session's own run, a Codex thread and a description
  that declares none, and a class once read stays. Also to a run: `reading`, the reading its rows
  were written by (`READING`), and 0 for rows from before readings were counted or that
  a later input outside the transcript (a price) made stale; `reread_refused` with
  `refused_reading`, why re-reading it was refused and for which reading;
  `reread_at`, when its rows were last read again whole; and `priced_with`, the price
  table it was last read or checked against.

Schema 26 added to a run `parent_seconds`, the time a subagent's or a child thread's run
waited for its main agent (`usage_clock.PARENT`), and after it `background_seconds`, the
time a run waited for its own background work after its turn ended
(`usage_clock.BACKGROUND`), both declared last so that a column appended to an older store
stands where a fresh store has it.

Schema 27 added what each segment's tokens were in the model's context
(`usage_context`), all empty in an upgraded store until its runs are read again:

- `usage_context_parts`: one row per segment, class, subject, part and listing version,
  whose tokens of each kind, cost, `estimated_tokens`, records (`calls`), characters and
  `appended_tokens` (what its records added to the context) are that part's share of its
  segment. The parts of a segment add up to its tokens kind by kind, and their cost to its
  cost in whole millionths of a dollar. The class and the part come from a closed
  vocabulary; `listing_version` names the skill listing's version on the listing's part
  (`skill`, `*`, `listing`) alone.
- `usage_skill_listing_shares`: one row per run, listing version and skill, the characters
  of the skill's lines in that version, which a reader divides the listing's part by.
- `usage_skill_windows`: one row per segment and skill, what the requests made while a
  skill ran spent: how many, their tokens of each kind and their cost. A skill runs from the
  record that brings its call into the context to the end of that turn, and a subagent
  launched meanwhile runs within it from its first record to its last (`usage_ledger`). A
  window overlaps the parts and other windows, so it adds up with neither.

Schema 28 added each run's timeline (`usage_timeline`), all empty in an upgraded store until
its runs are read again, and two columns to a run:

- `usage_run_states`, the state track: one row per stretch of a run with one state (a closed
  vocabulary: `model`, `tool`, `compaction`, the person's `human.*` pauses and the clock's
  classes), with its work item and `provisional` by the ledger's rule. A run's rows do not
  overlap and cover its time from its first record to its last with no hole; `ordinal`
  orders them.
- `usage_run_calls`, the call track: one row per call or measured hook
  (`kind`), with the client's id of the call, its tool, a command's class (a
  closed vocabulary, `usage_commands`) and program, a hook's event (a closed vocabulary;
  NULL for one the vocabulary lacks) and matcher, the seconds it held of `tool` and of
  `background`, how long it ran, the milliseconds of its own hooks before and after it, and
  its item. The hook row gives the measured start and end. The call's phase totals
  reflect the hooks received while it could still be updated.
- `usage_run_call_holds`, added in schema 29: the portions of the clock a call held,
  each with its bounds, duration, state, work item and `provisional`. The row belongs
  to the call track's `(run_id, ordinal)` and is rewritten with that call.
- to a run, `parent_run_id`, the run of the agent that launched a subagent's or a child
  thread's run (NULL for a session's own run and until the parent is read), and
  `launch_call_id`, the parent's call that launched it, where the parent's records name
  one or the client's metadata beside a Claude subagent's transcript does. A subagent
  whose launching call never returned is named by that call alone: its parent is the
  run of the session whose call track holds it, a subagent's run too, and the call may
  stand on its row before that run is read.

A subject, a skill and an advisor's model are short labels as the client wrote them (a
skill's, a tool's or an MCP server's name), checked to be a short plain word and NULL
otherwise: none is a person's or an account's name, so the rule above, that no e-mail,
name or path is kept, stands. No text, path, command or argument is.

A run is stale while `reading` is below `READING`, and the reader reads it again
(`usage_reread`); one refused for the current reading waits until it is stale anew.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Sequence

from ..schema_script import execute_script
from .usage_commands import CLASSES as COMMAND_CLASSES
from .usage_prices import PRICED_KINDS, PROMPT_KINDS, TOKEN_COLUMNS
from .usage_sources import LISTING, PART_CLASSES, PARTS, SKILL
from .usage_states import BACKGROUND, CALL, HOOK, HOOK_EVENTS, STATES, TOOL

#: The reading the current reader gives. Raise it with any change that makes rows an
#: earlier reader wrote incomplete or wrong: every run read before is then stale and is
#: read again. 1 is the first reading counted: it skips a subagent file's records of
#: another session, counts a request once in the whole store and fills `request_id`. 2
#: keeps an advisor's tokens apart from the executor's when both run one model, which 1
#: counted over again with every record of the request, and fills what a segment ran
#: under (`organization`, `environment`, `effort`, `advisor`, `advisor_model`) and a
#: run's `launch_class`. 3 stops the clock only at a notice that waits for the person
#: (`hooks.turns.ASKS`) or has no type, where 2 stopped it at every notice: a run read at 2
#: left out the work that followed an `idle_prompt` or `auth_success` notice, so it is read
#: again. 4 reads the waits of a subagent's and a child thread's run, and a run's wait for
#: its own background work: the reply after a service record (a stop hook's summary, a
#: hook's message, a keep-warm wake) is work where 3 started a person's turn with it; the
#: wait before a turn the main agent started is `parent_seconds`, where 3 put it in
#: `subagent_seconds` (a Claude coordinator's message, a Codex reviewer thread's turn) or in
#: `human_seconds` (a Codex turn an agent started, or one whose client names nobody); and a
#: pause its own background work ends (its notice, a Monitor event, a keep-warm wake while
#: it runs) is `background_seconds`, with no limit and nothing rewritten later, where 3
#: counted up to three hours of it as work once its notice came and left the rest as a
#: person's. The background work is the one a subagent's result's text alone names, a
#: command moved to the background included, and its notice the one a subagent's
#: transcript hands over as a `queued_command`; a notice that its task was lost at a resume
#: and a TaskStop result end it with nothing counted. 5 keeps what each segment's tokens
#: were in the model's context (`usage_context_parts`) and each skill's share of a run's
#: listing (`usage_skill_listing_shares`): a run read at 4 has segments with no parts. 6
#: keeps what the requests made while a skill ran spent (`usage_skill_windows`): a run read
#: at 5 has segments with no windows. 7 keeps each run's timeline (`usage_run_states`,
#: `usage_run_calls`) and the run and call that launched it, a subagent whose launching
#: call never returned too, and keeps each id a record names as a short token or its
#: stand-in (`usage_sources.kept_id`): a run read at 6 has no tracks, and its state may
#: hold an id as its record wrote it. 8 keeps each measured hook's own interval and
#: the intervals a call held in the foreground or background (`usage_run_call_holds`).
#: 9 reads a wait between an unconfirmed notice and a new input as a gap.
#: 10 also attaches confirmed Codex writes reported with a parent and a child thread.
#: 11 corrects context attribution for date, language, silent reminders and empty
#: asynchronous hook completions.
READING = 11

# Segments can omit counts. A missing count contributes zero to the cost estimate.
_PRICED = " + ".join(f"COALESCE({TOKEN_COLUMNS[kind]}, 0)" for kind in PRICED_KINDS)
_UNPRICED = f"SELECT run_id, model, {_PRICED} AS spent, started_at FROM usage_segments WHERE estimated_api_cost_usd IS NULL"  # noqa: S608 - fixed token columns
UNPRICED_BY_MODEL = f"SELECT model, COUNT(*), SUM(spent), MIN(started_at) FROM ({_UNPRICED}) WHERE spent > 0 GROUP BY model ORDER BY 3 DESC, model"  # noqa: S608 - fixed query
UNPRICED_RUNS = f"SELECT DISTINCT run_id, model FROM ({_UNPRICED}) WHERE spent > 0"  # noqa: S608 - fixed query


#: The one table schema 16 rebuilds rather than extends: its key became the request alone.
_REQUESTS_TABLE = """CREATE TABLE IF NOT EXISTS usage_requests(
    request INTEGER PRIMARY KEY,
    run_id INTEGER NOT NULL,
    request_id INTEGER
);"""
_REQUESTS_INDEX = "CREATE INDEX IF NOT EXISTS usage_requests_run ON usage_requests(run_id);"
#: The requests a run met and left to whichever run holds each.
_YIELDS = """CREATE TABLE IF NOT EXISTS usage_yields(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    request INTEGER NOT NULL,
    PRIMARY KEY (run_id, request)
);
CREATE INDEX IF NOT EXISTS usage_yields_request ON usage_yields(request);"""

#: Columns appended to a table an older store already has, in the order the tables above
#: declare them last: schema 16's, then schema 26's `parent_seconds` and
#: `background_seconds`, then schema 28's `parent_run_id` and `launch_call_id`.
_ADDED_COLUMNS = {
    "usage_runs": (
        ("launch_class", "TEXT"),
        ("reading", "INTEGER NOT NULL DEFAULT 0"),
        ("reread_refused", "TEXT"),
        ("refused_reading", "INTEGER"),
        ("reread_at", "TEXT"),
        ("priced_with", "TEXT"),
        ("parent_seconds", "REAL NOT NULL DEFAULT 0"),
        ("background_seconds", "REAL NOT NULL DEFAULT 0"),
        ("parent_run_id", "INTEGER REFERENCES usage_runs(id) ON DELETE SET NULL"),
        ("launch_call_id", "TEXT"),
    ),
    "usage_segments": (
        ("organization", "TEXT"),
        ("environment", "TEXT"),
        ("effort", "TEXT"),
        ("advisor", "INTEGER NOT NULL DEFAULT 0"),
        ("advisor_model", "TEXT"),
    ),
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS usage_runs(
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    client TEXT NOT NULL,
    path TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'reading'
        CHECK(status IN ('reading','missing','truncated','unreadable')),
    read_offset INTEGER NOT NULL DEFAULT 0,
    events_after INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT '{}',
    packet_item TEXT,
    human_seconds REAL NOT NULL DEFAULT 0,
    subagent_seconds REAL NOT NULL DEFAULT 0,
    external_seconds REAL NOT NULL DEFAULT 0,
    gap_seconds REAL NOT NULL DEFAULT 0,
    first_at TEXT,
    last_at TEXT,
    read_at TEXT,
    launch_class TEXT,
    reading INTEGER NOT NULL DEFAULT 0,
    reread_refused TEXT,
    refused_reading INTEGER,
    reread_at TEXT,
    priced_with TEXT,
    parent_seconds REAL NOT NULL DEFAULT 0,
    background_seconds REAL NOT NULL DEFAULT 0,
    parent_run_id INTEGER REFERENCES usage_runs(id) ON DELETE SET NULL,
    launch_call_id TEXT,
    UNIQUE(session_id, agent_id)
);
CREATE TABLE IF NOT EXISTS usage_segments(
    id INTEGER PRIMARY KEY,
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    model TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    seconds REAL NOT NULL,
    work_item_id TEXT,
    signal TEXT,
    input_tokens INTEGER,
    cached_read_tokens INTEGER,
    cache_write_5m_tokens INTEGER,
    cache_write_1h_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    estimated_api_cost_usd REAL,
    price_book TEXT,
    quality TEXT NOT NULL CHECK(quality IN ('observed','estimated')),
    provisional INTEGER NOT NULL DEFAULT 0,
    organization TEXT,
    environment TEXT,
    effort TEXT,
    advisor INTEGER NOT NULL DEFAULT 0,
    advisor_model TEXT
);
CREATE INDEX IF NOT EXISTS usage_segments_item
    ON usage_segments(work_item_id, started_at) WHERE work_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS usage_segments_session
    ON usage_segments(session_id, agent_id, started_at);
CREATE INDEX IF NOT EXISTS usage_segments_provisional
    ON usage_segments(run_id) WHERE provisional = 1;
"""
SCHEMA += _REQUESTS_TABLE + "\n" + _REQUESTS_INDEX + "\n" + _YIELDS + "\n"


def _listed(values: frozenset[str]) -> str:
    return ", ".join(f"'{value}'" for value in sorted(values))


#: The token columns of a part and of a window, as a segment has them.
_TOKENS = """    input_tokens INTEGER,
    cached_read_tokens INTEGER,
    cache_write_5m_tokens INTEGER,
    cache_write_1h_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    estimated_api_cost_usd REAL"""

#: Schema 27's tables, which every store gains whole: a fresh one from `SCHEMA`, an upgraded
#: one from the step that creates them (`store.USAGE_CONTEXT`).
CONTEXT_SCHEMA = f"""
CREATE TABLE IF NOT EXISTS usage_context_parts(
    segment_id INTEGER NOT NULL REFERENCES usage_segments(id) ON DELETE CASCADE,
    class TEXT NOT NULL CHECK(class IN ({_listed(PART_CLASSES)})),
    subject TEXT,
    part TEXT CHECK(part IS NULL OR part IN ({_listed(PARTS)})),
    listing_version INTEGER,
    calls INTEGER NOT NULL DEFAULT 0,
    chars INTEGER NOT NULL DEFAULT 0,
    appended_tokens INTEGER NOT NULL DEFAULT 0,
{_TOKENS},
    estimated_tokens INTEGER NOT NULL DEFAULT 0,
    CHECK(listing_version IS NULL OR (class = '{SKILL}' AND subject = '*' AND part = '{LISTING}'))
);
CREATE INDEX IF NOT EXISTS usage_context_parts_segment ON usage_context_parts(segment_id);
CREATE TABLE IF NOT EXISTS usage_skill_listing_shares(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    skill TEXT NOT NULL,
    chars INTEGER NOT NULL,
    PRIMARY KEY(run_id, version, skill)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS usage_skill_windows(
    segment_id INTEGER NOT NULL REFERENCES usage_segments(id) ON DELETE CASCADE,
    skill TEXT,
    requests INTEGER NOT NULL DEFAULT 0,
{_TOKENS}
);
CREATE INDEX IF NOT EXISTS usage_skill_windows_segment ON usage_skill_windows(segment_id);
"""
SCHEMA += CONTEXT_SCHEMA

#: Schema 28's tables, which every store gains whole: a fresh one from `SCHEMA`, an upgraded
#: one from the step that creates them (`store.USAGE_TIMELINE`). Each is keyed by the run
#: and the row's place in its track (`usage_timeline.write_chunk`).
TIMELINE_SCHEMA = f"""
CREATE TABLE IF NOT EXISTS usage_run_states(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ({_listed(frozenset(STATES))})),
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    seconds REAL NOT NULL,
    work_item_id TEXT,
    provisional INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(run_id, ordinal)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS usage_run_states_item
    ON usage_run_states(work_item_id, started_at) WHERE work_item_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS usage_run_calls(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('{CALL}', '{HOOK}')),
    call_id TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    tool TEXT,
    command_class TEXT
        CHECK(command_class IS NULL OR command_class IN ({_listed(COMMAND_CLASSES)})),
    program TEXT,
    hook_event TEXT CHECK(hook_event IS NULL OR hook_event IN ({_listed(HOOK_EVENTS)})),
    hook_matcher TEXT,
    held_seconds REAL NOT NULL DEFAULT 0,
    held_background_seconds REAL NOT NULL DEFAULT 0,
    ran_seconds REAL,
    hook_before_ms INTEGER NOT NULL DEFAULT 0,
    hook_after_ms INTEGER NOT NULL DEFAULT 0,
    hook_timed_out INTEGER NOT NULL DEFAULT 0,
    work_item_id TEXT,
    provisional INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(run_id, ordinal)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS usage_run_calls_item
    ON usage_run_calls(work_item_id, started_at) WHERE work_item_id IS NOT NULL;
"""
SCHEMA += TIMELINE_SCHEMA

HOLD_SCHEMA = f"""
CREATE TABLE IF NOT EXISTS usage_run_call_holds(
    run_id INTEGER NOT NULL,
    call_ordinal INTEGER NOT NULL,
    ordinal INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ({_listed(frozenset({TOOL, BACKGROUND}))})),
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    seconds REAL NOT NULL,
    work_item_id TEXT,
    provisional INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(run_id, call_ordinal, ordinal),
    FOREIGN KEY(run_id, call_ordinal) REFERENCES usage_run_calls(run_id, ordinal) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS usage_run_call_holds_window
    ON usage_run_call_holds(run_id, started_at, ended_at);
"""
SCHEMA += HOLD_SCHEMA

#: The segments from `:since` on whose parts do not add up to them, kind by kind or in
#: whole millionths of their cost; each `(id, run_id)`. None, while the reader writes them.
#: The parts hold the cost rounded to millionths half to even (`usage_ledger.micros`), so
#: they differ from it by half a millionth at most: a cost of an odd half rounds down
#: there and up in SQLite's `ROUND`, and only a larger difference is one.
PARTS_UNEVEN = """
SELECT segment.id, segment.run_id FROM usage_segments AS segment
JOIN usage_context_parts AS part ON part.segment_id = segment.id
WHERE segment.started_at >= :since
GROUP BY segment.id
HAVING COALESCE(segment.input_tokens, 0) != SUM(part.input_tokens)
    OR COALESCE(segment.cached_read_tokens, 0) != SUM(part.cached_read_tokens)
    OR COALESCE(segment.cache_write_5m_tokens, 0) != SUM(part.cache_write_5m_tokens)
    OR COALESCE(segment.cache_write_1h_tokens, 0) != SUM(part.cache_write_1h_tokens)
    OR COALESCE(segment.output_tokens, 0) != SUM(part.output_tokens)
    OR COALESCE(segment.reasoning_tokens, 0) != SUM(part.reasoning_tokens)
    OR ABS(COALESCE(segment.estimated_api_cost_usd, 0) - COALESCE(SUM(part.estimated_api_cost_usd), 0))
        > 0.00000051
"""

#: How many segments from `:since` on have tokens and no parts: of runs a reader before
#: schema 27 read that are not read again yet.
PARTS_MISSING = f"""
SELECT COUNT(*) FROM usage_segments AS segment
WHERE segment.started_at >= :since
    AND {_PRICED} != 0
    AND NOT EXISTS (SELECT 1 FROM usage_context_parts WHERE segment_id = segment.id)
"""  # noqa: S608 - fixed token columns

#: The context tokens of the segments from `:since` on, by the run's client and the client
#: version its records named last ('' for none: `usage_collect.CLIENT_VERSION` in the run's
#: state, a short label of numbers and dots), and how many of them are `unattributed`: the
#: most first. Parts not read again (`not_reread`) are left out: they say how far reading
#: again has come, not how well a client's records explain its context. Summed by run
#: first: a run's state is read once, not once for each of its parts.
_PROMPT = " + ".join(f"part.{TOKEN_COLUMNS[kind]}" for kind in PROMPT_KINDS)
UNATTRIBUTED_BY_CLIENT = f"""
SELECT run.client, COALESCE(json_extract(run.state, '$.client_version'), ''), SUM(spent.tokens),
    SUM(spent.unattributed)
FROM (
    SELECT segment.run_id,
        SUM({_PROMPT}) AS tokens,
        SUM(CASE WHEN part.class = 'unattributed' THEN {_PROMPT} ELSE 0 END) AS unattributed
    FROM usage_segments AS segment
    JOIN usage_context_parts AS part ON part.segment_id = segment.id
    WHERE segment.started_at >= :since
        AND NOT (part.class = 'unattributed' AND part.subject IS 'not_reread')
    GROUP BY segment.run_id
) AS spent
JOIN usage_runs AS run ON run.id = spent.run_id
GROUP BY 1, 2 ORDER BY 3 DESC
"""  # noqa: S608 - fixed prompt columns

#: What the records of the runs read lately said in a form this build does not know, by
#: client (`record_shapes.Shapes.saved`). The word is looked for before the JSON is read:
#: a run's state is long, and nearly every one holds none.
SHAPES_BY_CLIENT = """
SELECT client, json_extract(state, '$.shapes') FROM usage_runs
WHERE read_at >= :since AND instr(state, '"shapes"') > 0
    AND json_extract(state, '$.shapes.at') >= :since
"""
#: The client version the newest run of a client names.
NEWEST_VERSION = """
SELECT json_extract(state, '$.client_version') FROM usage_runs
WHERE client = :client AND last_at IS NOT NULL ORDER BY last_at DESC LIMIT 1
"""

#: Schema 27's tables, in the order `CONTEXT_SCHEMA` declares them.
CONTEXT_TABLES = ("usage_context_parts", "usage_skill_listing_shares", "usage_skill_windows")
#: Schema 28's tables, in the order `TIMELINE_SCHEMA` declares them.
TIMELINE_TABLES = ("usage_run_states", "usage_run_calls")
HOLD_TABLES = ("usage_run_call_holds",)
SCHEMA_TABLES = (
    "usage_runs",
    "usage_segments",
    "usage_requests",
    "usage_yields",
    *CONTEXT_TABLES,
    *TIMELINE_TABLES,
    *HOLD_TABLES,
)

#: The requests one run counts, where several runs counted it before schema 16: the row
#: of the run `usage_claims.Claimant.key` puts first. A main transcript's run before a
#: subagent's, then the earlier first record, a run with none last, then the lower id.
#: A row whose run is gone comes after every other.
_KEEP_ONE = """
INSERT INTO usage_requests(request, run_id)
SELECT request, run_id FROM (
    SELECT former.request, former.run_id, ROW_NUMBER() OVER (
        PARTITION BY former.request
        ORDER BY run.id IS NULL, run.agent_id != '', run.first_at IS NULL, run.first_at,
            former.run_id
    ) AS rank
    FROM usage_requests_former AS former LEFT JOIN usage_runs AS run ON run.id = former.run_id
) WHERE rank = 1
"""


def _columns(conn: sqlite3.Connection, table: str) -> list[str]:
    return [str(row[1]) for row in conn.execute(f"PRAGMA table_info({table})")]


def columns_missing(conn: sqlite3.Connection) -> list[str]:
    """The appended columns (`_ADDED_COLUMNS`) a store lacks, as `table.column`."""

    missing = []
    for table, added in _ADDED_COLUMNS.items():
        present = set(_columns(conn, table))
        missing += [f"{table}.{name}" for name, _ in added if name not in present]
    return missing


def add_columns(conn: sqlite3.Connection) -> list[str]:
    """Append the columns a store lacks, in their declared order; the ones it appended.

    Appended, every former value stays where it was. Schema 16's migration takes this
    inside its own, and the work-model migration as a step of its own
    (`store.USAGE_COLUMNS`).
    """

    added = columns_missing(conn)
    for table, columns in _ADDED_COLUMNS.items():
        present = set(_columns(conn, table))
        for name, declaration in columns:
            if name not in present:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {declaration}")
    return added


def migrate(conn: sqlite3.Connection) -> None:
    """Schema 16 and 26, once, inside the caller's transaction and under its recovery point.

    The columns are appended (`add_columns`), and every run is stale (`reading` 0).
    `usage_requests` is rebuilt with the request as its key, keeping one row of each
    request several runs counted; nothing else is rewritten, since reading the stale runs
    again settles their tokens.
    """

    add_columns(conn)
    if "request_id" in _columns(conn, "usage_requests"):
        return
    # The script made the index on the former table; it goes with it and comes back.
    conn.execute("DROP INDEX IF EXISTS usage_requests_run")
    conn.execute("ALTER TABLE usage_requests RENAME TO usage_requests_former")
    conn.execute(_REQUESTS_TABLE)
    conn.execute(_KEEP_ONE)
    conn.execute("DROP TABLE usage_requests_former")
    conn.execute(_REQUESTS_INDEX)


def tables_missing(conn: sqlite3.Connection, tables: Sequence[str]) -> list[str]:
    """Which of `tables` (`CONTEXT_TABLES`, `TIMELINE_TABLES`) a store lacks."""

    present = {
        str(row[0]) for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    return [table for table in tables if table not in present]


def add_tables(conn: sqlite3.Connection, schema: str, tables: Sequence[str]) -> list[str]:
    """Create the tables and indexes `schema` declares, empty; which of `tables` it created.

    Inside the caller's transaction: the statements are the schema's own (`CONTEXT_SCHEMA`,
    `TIMELINE_SCHEMA`), so a store that gains them declares them as a fresh one does. Their
    rows come from reading the runs again.
    """

    missing = tables_missing(conn, tables)
    execute_script(conn, schema)
    return missing


def assert_current(conn: sqlite3.Connection) -> None:
    """Refuse to stamp a store whose usage tables lack what schemas 16 and 26 added."""

    missing = columns_missing(conn)
    if missing:
        raise RuntimeError(f"post-migration usage tables lack {', '.join(missing)}")
    key = [str(row[1]) for row in conn.execute("PRAGMA table_info(usage_requests)") if row[5]]
    if key != ["request"]:
        raise RuntimeError("post-migration usage_requests is not keyed by the request alone")


__all__ = [
    "CONTEXT_SCHEMA",
    "CONTEXT_TABLES",
    "HOLD_SCHEMA",
    "HOLD_TABLES",
    "NEWEST_VERSION",
    "PARTS_MISSING",
    "PARTS_UNEVEN",
    "READING",
    "SCHEMA",
    "SCHEMA_TABLES",
    "SHAPES_BY_CLIENT",
    "TIMELINE_SCHEMA",
    "TIMELINE_TABLES",
    "UNATTRIBUTED_BY_CLIENT",
    "UNPRICED_BY_MODEL",
    "UNPRICED_RUNS",
    "add_columns",
    "add_tables",
    "assert_current",
    "columns_missing",
    "migrate",
    "tables_missing",
]
