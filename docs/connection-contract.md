---
status: adopted
---

# The connection contract

What a client learns when it connects to this server, and how the server keeps a
stale build from answering as if it were current. Two topics, one subject: the
process on the other end of the pipe, and whether you can trust what it says.

## Two eras on one pipe

This server is **dual-era**. One process serves MCP revision **2026-07-28** and
the `initialize` handshake that revision replaced, and it picks which from how
the client opens rather than from configuration. The specification provides for
that arrangement by name.

- A request carrying `params._meta` with
  `io.modelcontextprotocol/protocolVersion` is **modern**. There is no session:
  each request is accepted or refused on the version it declares.
- An `initialize` puts the process in the **legacy** era for the rest of its
  life — the scope the specification gives a stdio server. After that, requests
  carry no version of their own, because a client that old never learned to send
  one.

### `server/discover`

`server/discover` answers what this server is — supported versions,
capabilities, identity and `instructions` — in one round trip, replacing what
the handshake used to carry.

It is the one request never refused over its version. A client asks it precisely
when it does not yet know what to speak, so refusing it for asking would close
the loop it exists to open.

It offers only the modern revision, since that is what a request's `_meta` may
name. The handshake versions are a different door, not another item on this
list.

A modern request naming a version this build does not implement is refused with
`UnsupportedProtocolVersionError` (`-32022`). Its `data` carries both what was
asked for and what exists — with no handshake to renegotiate in, that is the
client's whole means of recovery.

### Fields a result must carry

Every modern result carries `resultType`. The two results a client may cache —
`tools/list` and `server/discover` — carry `ttlMs` and `cacheScope` as well.

The revision requires both, and a client that does not get them discards the
answer while the connection still looks healthy. That, not the era, is what made
the Planning tools vanish from Claude Code twice. A legacy answer carries
neither, because those revisions never defined them.

### When the legacy door closes

It stays open for clients that have not moved. That is no longer known to
include Claude Code — a wire capture shows it opening with `server/discover`.

The door closes when nothing knocks on it, and that is established by recording
what a client actually sends, not by reading its changelog.

### Tools

Every tool carries a `title`, a description, a JSON Schema, and MCP behaviour
`annotations`. There are three sets:

| Set | `readOnlyHint` | `destructiveHint` | `idempotentHint` | Tools |
| --- | --- | --- | --- | --- |
| read-only | `true` | — | `true` | the reading tools: `list_planning_spaces`, `get_planning_space`, `get_work_item`, `get_work_item_chain`, `get_plan_section`, `read_work_item_image`, `list_work_items`, `search_work_items`, `list_platform_modules`, `read_context_usage` |
| writing | `false` | `false` | — | everything else |
| destructive | `false` | `true` | — | `delete_work_item` |

`openWorldHint` is `false` throughout, because nothing here leaves the machine.

### Removed tools

The catalogue holds one tool per capability. A write to one item's fields,
steps, refs, commits, links, discussion, summary or state is a group of
`apply_work_item_changes` (see
[Several changes in one call](#several-changes-in-one-call)); the tools that
made one such write each are no longer published, and the HTTP writes behind
them are unchanged. A session that started before the change still holds their
schemas, so a call to one of those names is refused, writing nothing, with
status 404, the code `removed_tool` and a message that names the call doing its
work, with an example:

```json
{"error": {"code": "removed_tool",
 "message": "<name> is no longer a Valkama tool; call apply_work_item_changes with transition: {\"id\": \"MAIN-12\", \"transition\": {\"state\": \"done\"}}. This session's tool list predates the change: restart the client session to load the current one."}}
```

It is a refusal, not an alias: the call does nothing, so an agent repeats it in
the named form. The names and their replacements are listed in the changelog.
Restarting the client session loads the current list.

### Tool results

A tool result is one line of JSON text, without indentation. The one
exception is `read_work_item_image` (see
[Pictures on an item](#pictures-on-an-item)), whose result is an MCP `image`
content block followed by a text block of JSON.

A write to a work item answers with a short acknowledgement instead of the whole
item: `reference`, `url`, `work_item_id`, `revision`, `state` (`key`, `name`,
`is_terminal`; `null` for an accepted open goal or stage, whose `container_state`
alone says what it derives), `open` (whether its work is over), `claim_ref` and
`claim_state`, plus `container_state` where the item has one and what that call
changed. `url` is described in [The address of a work item](#the-address-of-a-work-item).
`revision` is the value to pass as `expected_revision` on the next write.
`claim_state` is the holder's lease, described in
[Claims are leases](#claims-are-leases).

| Tool | Also carries |
| --- | --- |
| `create_work_item` | `title`, `kind`, `priority`; `similar`, up to three open items of the space that read like the new one, each `{reference, title}`, best first and possibly empty; `label_hints` when there are any ([Labels spelled another way](#labels-spelled-another-way)); `applied` when it took `claim`, `links` or `group`, and `waits_for_owner` when a group waits for the owner ([A group of findings](#a-group-of-findings)); `started` and `warnings` from its claim when there are any; `project_roots` when it took `claim` |
| `claim_work_item` | `claim_ref` is the holder and `claim_state` its lease; `estimate` or `estimate_missing` ([Estimates agents name](#estimates-agents-name)); `started`, `previous_claim` ([Work an earlier holder left](#work-an-earlier-holder-left)), `left_outcomes` ([Outcomes nobody took up](#outcomes-nobody-took-up)), `left_waits` ([What a waiting watch means for its task](#what-a-waiting-watch-means-for-its-task)), `ask_owner_first` ([Putting work off](#putting-work-off)), `requeued`, `warnings` and `overridden` when there are any (see [A claim starts the work](#a-claim-starts-the-work)); `project_roots` unless it released |
| `claim_work_item_checklist_item` | `step`: `item_id`, `done`, `claimed_by`, `done_by`, `by_previous_holder`; `estimate` or `estimate_missing`; `started`, `requeued` and `warnings` when the step's claim or release moved the task; `previous_claim`, `left_outcomes`, `left_waits` and `ask_owner_first` when nobody held the task; `overridden` when `force` carried another holder's claim through |
| `apply_work_item_changes` | `applied`, what each group changed, with `applied.triage_seen` (`{seen_at}` or `{cleared: true}`) when the batch marked an item, `estimate` or `estimate_missing` when it claimed or estimated the item, `released` in `applied.transition` when a close released a claim (see [A close ends the claims](#a-close-ends-the-claims)); `started`, `previous_claim`, `left_outcomes`, `left_waits` and `ask_owner_first` from its claim, `overridden` from its steps and its transition, and the `warnings` of both, when there are any; `mentions` when its `update` named other items; `label_hints` when its `update` put labels there is something to say of ([Labels spelled another way](#labels-spelled-another-way)); `project_roots` when it took `claim`; `unreported_commits`, `unreported_total` and `unreported_unread` when a close found any (see [The net at a close](#the-net-at-a-close)) |
| `merge_work_items` | `merged`, what each item moved (see [Merging items that are one change](#merging-items-that-are-one-change)); `warnings` and `overridden` when there are any |

`project_roots` is the root of each project the claimed task changes, or of its
space's default project when it names none: a list of `{project_id, display_name,
root, status}`, `status` one of `mapped`, `missing` (no directory at the root),
`unregistered` (the registry no longer records the project) and `unavailable` (the
registry was not read; `root` and `display_name` are then null, and a task that
names no project has an empty list). The projects of the task's space come first,
its default project before the others, then every other project, each part by
`project_id`; with an unread registry all come by `project_id`. The claim does not
check them. `claim_ready_work_item` carries it beside the `work_item` it took.

A description can declare the files its task plans to edit in a closed,
unindented `valkama-files` fenced block. Each line is a registered project id,
a colon and one path relative to that repository, for example
`example: src/parser.py`. The project must appear among the task's registered
roots. Slash and backslash separate components. Repeated separators and `.`
components collapse. Git path case is preserved. Absolute paths, parent
components, directories ending in a slash, wildcards `*` and `?`, and Git
metadata are ignored. Matching uses the path's spelling without reading the file.

The four MCP answers that name `project_roots` also name `planned_files` when
the held task declares any valid files, each `{project_id, path}`. When another
active task with a current lease declares the same file in that project,
`file_overlaps` names its `reference`, `holder`, `project_id` and `path`.
At most 30 overlaps appear, with `file_overlaps_omitted` counting the rest.
The warning leaves both claims in place. A release carries neither field.

A comment the batch wrote is named in `applied` by its `comment_id`, and the
`reply_to` and `reply_to_request` of the root a reply landed under, as
[Threads](#threads) describes. A comment or a
summary also carries `list_request_id` when the call wrote a
[list](#a-list-on-a-comment), and `mentions` when the call named other items (see
[Mentions](#mentions)).

Every tool that writes to a work item and leaves it standing -- all of the above,
`claim_ready_work_item` and the question tools -- also carries `from_person` when
a person acted on that item
through the interface since an agent last wrote to it, and only then; see
[What a person did reaches the agent](#what-a-person-did-reaches-the-agent).
A claim's answer carries `waiting` beside it when a person's words on a goal or
stage over the work found nobody working there; see
[Words that wait for a session](#words-that-wait-for-a-session).
A `verbose` answer carries both too. `delete_work_item` and `create_planning_space`
never do.

Each of these tools takes an optional boolean `verbose`, false by default. With
`verbose: true` the answer is the item's card, as `get_work_item` returns it
without `parts` (see [The card](#the-card)), with what the write reports beside
it. `claim_ready_work_item` always answers with the item it took, since the agent
needs it, and its `work_item` is the card too. The reads,
`create_planning_space`, `delete_work_item` and the question tools are
unchanged, and so is every refusal. The HTTP API is unchanged: it always
answers with the full item.

`list_work_items` and `search_work_items` answer one compact row per item:
`reference`, `title`, `kind`, `state` (the key), `priority`, `parent` (a
reference, or `null`), `claim_ref` and `claim_state`, plus `comment_hit`,
`question_hit` and `summary_hit` on a search that matched there. The row of an
accepted open goal or stage has `state` `null` and adds its `container_state` (see
[The work model](#the-work-model)). Without a `limit` a list returns at most 50 rows.
A search's row says only what tells its item apart: it leaves out a `null`
`parent`, an empty `claim_ref`, a `claim_state` that is `null` or `live`, and, for
a closed item, `priority`, `claim_ref`, `claim_state` and `withheld`. Without a
`limit` a search returns at most 10 rows a query.
A search reads its query as words: an item matches when its title, description,
labels, source, the ids of its projects (see
[The projects an item changes](#the-projects-an-item-changes)), summary,
comments, reports or questions hold every word, in any order and across
fields, each word matched by its first five letters as a prefix. A project id
is split into words as any text is, so `relay` and `service` each find an item
that names `event-relay-service`; a project's display name is not searched, and
a goal or stage, which names no projects, is not found by those of its tasks.
Words such as `the` or `and` are left out of a query that has others.
An item whose title holds more of the words comes first, among equals an open
item before a closed one, then the best match over every field, the title
weighing three times the rest, and a tie goes to the most recently changed item. `comment_hit` quotes the newest comment or report
holding every word. Reports contribute the text of their fields. `question_hit`
quotes the prompt of the newest matching question. Each excerpt shows the text
around the first match, or the start of the prompt if only another part of the
question matched. It fits on one line, at most 120 characters with `…` where
cut. `summary_hit` is true when the summary holds every word. If the words
match only across fields, the item can appear without any of these hits.
For decisions recorded under the former thread status, search the card's History.
A search whose query is exactly a work-item
reference -- `MAIN-12`, in any case, with surrounding spaces ignored -- is read
as one phrase, as every query was before words: it answers that item first, and
every other match keeps its order, most recently changed first. A query that is
a number alone -- `12` -- does the same for the item numbered 12: in a search
scoped to a space that is one item, and without a space it is each space's item
12. A store whose word index cannot be read -- a SQLite without FTS5, or an
attached store an earlier build wrote -- reads every query as one phrase, and a
phrase finds an item when it stands in the id of one of its projects as well.
A phrase reads the same texts the words do, each as the words read it: a
summary, a report, a question's fields and answer and the labels by the strings
they hold, never by the keys or the JSON punctuation they are stored with,
and its hit is the stretch around the place the phrase stands.

`search_work_items` takes `queries`, a list of at most 10, as well as or instead
of `query`, which is then the first of them; one of the two is required. Each is
read with the same filters, and `limit` and `offset` count places in each
query's own order, as for one query. An item's place is the best one any query
gives it: it comes once, on the page holding that place, with `found_by` naming
every query that found it when there were several, a query placing it on a later
page included. On a page the items stand in the order of the first query finding
them there, each query's in its own order, so walking every `next_offset` until
it is `null` returns each item once. The page is `truncated` when any query's
was, and the next page may then hold fewer items, or none, where the later places
hold items already returned.
When every word of a query of several words finds fewer than three items on a
first page, the answer adds `any_word`: up to five rows a query, none already on
the page, of the items whose title or description holds any of its words, best
first, the title weighing three times the description -- the pick
`create_work_item`'s `similar` makes, a looser one than a match. A reference, a
number alone and an `exact` query add none. `similar: true` reads the query as
the title of an item about to be filed and answers that pick alone, closed items
too unless `open` says otherwise, writing nothing. `GET /api/planning/search`
takes `q` once a query, and `similar=true`; it adds `any_word` only with
`any_word=true`, which the tool always sends, so a screen's search of one `q`
answers as before.

`search_work_items` adds `try_label`, `{label, open_items}`, when the query says a
label's name, its words side by side, at least three rows of that query and half of
them carry it, and three or more open items carry it that the page does not show.
`open_items` counts the open items with the label in the space searched, or in all of
them. It is one label at most, the one the largest share of rows carries, on a first
page only, and never with `label`, `exact`, `similar` or `open: false`. The HTTP search
answers without it. `get_planning_space` answers `labels` over MCP: up to 30 labels that
three or more open items of the space carry, the most used first, each `{label,
open_items}` with the owner's `description` where there is one.

`list_work_items` also takes `parent`, a work item by reference or id, and then
lists only that item's children; the HTTP read `GET /api/planning/work-items`
takes the same `parent` parameter. An unknown `parent` is refused with
`not_found`. With `space`, `list_work_items` and `GET /api/planning/work-items`
read that space: its items, and the items of other spaces that name one of the
projects the registry binds to it. Each item of such a read carries
`other_space`, the `{key, name}` of the space it lies in, or `null` for the
space's own; a compact row carries it only for another space's item. The
space's queue never gives another space's item: its `withheld` adds
`outside_space` and its `queue_order` is `null`, though the queue of its own
space may give it. They take
`project` too, a project id: the list keeps the items that name that project,
in every space unless `space` is given. With `space`, it keeps that space's
items that name it, and other spaces' items that name it when it is one of the
space's projects. A goal or stage stores no projects and names those of every
task under it, at any depth, so it is kept when one of them names the project;
a project no item names lists nothing. They take `triage_stack` as well,
`unseen` or `seen`: the list keeps the items that wait for a triage review (see
`triage_stack` in [The work model](#the-work-model)) that no review marked, or
those one did, oldest entry first. An item entered at its last change of state,
or at its creation when its history records none; a tie goes to the smaller space
key, then the smaller number. Any other value is refused:
`triage_stack must be one of seen, unseen`. The other filters narrow it as they
narrow each other.

Each answer is one page. `truncated` is true when more items match than the page
holds, and `next_offset` is then the offset of the next page; on the last page
it is `null`. A page holds at most 1000 items for `list_work_items` and 200 for
`search_work_items`. A larger `limit` is answered with at most one page, and
`truncated` still says whether more items match. Both tools take an optional
`offset`, a non-negative integer, 0 by default. Calling again with the same
filters and each `next_offset` until it is `null` returns every matching item
exactly once, as long as nothing writes to the store in between: a list orders
every item its filters keep before it cuts the page. A write between two pages
that changes an item's place -- a transition, a priority, a start, a goal or
stage coming under way, a comment that gives a task its `repeats` -- can move it across the boundary; time passing, a lease
lapsing or a question's deadline passing moves no row, only its `queue_order`. An `offset` that is negative or
not an integer is refused with `invalid_request`.

A refused MCP tool call answers with `isError: true` and the same body the HTTP
API sends, both as the text content and as `structuredContent`:
`{"error": {"code": "...", "message": "..."}}`. That holds for a refused
argument (an unknown one, a missing one, a `limit` or `offset` that is not an
integer: `invalid_request`) as much as for a guard refusal or a stale write.

A write waits up to five seconds for its turn while other sessions write to the
store. One that did not get it is refused with `store_busy`: nothing of the call was
written, and the same call can be sent again. Over HTTP the same store answers with
status 503.

A work item named by reference or id that no item answers to is refused with
`not_found`, and over HTTP with status 404, wherever it is named: the item a
read or a write is about, a `parent`, the other end of a link, or a step of a
batch, which keeps its `step`. A reference that does not read as one -- not
`KEY-NUMBER` and no item's id -- is still `invalid_request`: the request is
malformed, not about an item that is missing, and a caller tells a person
something different about each.

With `verbose: true` they answer with each item's list record, the brief record
the HTTP list carries, at the limits they had before (200 for a list, 50 for a
search), and with the same `truncated` and `next_offset`. The HTTP reads `GET /api/planning/work-items` and
`GET /api/planning/search` take the same `offset` parameter and carry the same
two fields.

### The items one session holds

`GET /api/planning/held?session=<session id>` answers which open work items one
agent session holds, so that a client can show a person, beside that session, the
work it is on. It writes nothing and has no MCP tool. The answer names the session
as given and lists its items, most recently changed first:

```json
{"session": "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e",
 "items": [{"reference": "MAIN-12", "title": "Fix the parser",
            "state": {"key": "dev", "name": "Dev", "category": "active"},
            "held_as": "claim", "steps": {"done": 1, "total": 3},
            "pending_questions": 0, "url": "http://127.0.0.1:8642/open/MAIN-12"}]}
```

An item is held when its claim, or a checklist step that is not done, carries a
holder label of the session (see [Who holds a claim or a step](#who-holds-a-claim-or-a-step)):
the label ends in `(session <id>)`, so what a subagent of the session holds counts
as well. `held_as` is `claim` when the item's claim is the session's, else `step`.
Only an item in a state that is not terminal is listed, and only a hold that has not
lapsed: a claim whose lease reads `stale` (see [Claims are leases](#claims-are-leases))
holds nothing here, and neither does a step of a session whose claims would read
`stale`, although nothing has released either yet.

`steps` counts the item's checklist steps and those done. `pending_questions`
counts the questions and decisions on the item that still wait for a person: one
past its deadline or on a finished execution has lapsed, and a
[list on a comment](#a-list-on-a-comment) waits for nobody, so neither is counted.
`url` is the item's
[address](#the-address-of-a-work-item).

A session nothing names answers with no items. A missing or blank `session` is
refused with `invalid_request` and status 400.

### The work model

Since 3.0 every work item is one of five kinds, and its state is one of eight
categories or, for an accepted open goal or stage, what it derives from the work
under it. Why this broke the earlier schemas, and what a client sends and reads
instead, is in
[ADR 0014](decisions/0014-work-model-breaks-the-planning-schemas.md).

| `kind` | What it is |
| --- | --- |
| `task`, `bug`, `improvement` | work an agent takes, holds and finishes |
| `goal` | work that holds other work and stands under no parent |
| `stage` | work that holds other work and stands under a goal or another stage, at any depth |

A goal or a stage is never claimed or worked itself: what stands under it is. A
`kind` sent as `goal` with a parent is read as `stage`; `stage` without one is
refused. An edit changes a kind only among `task`, `bug` and `improvement`; a
task and a goal or stage become each other by
[converting](#converting-a-task-into-a-goal-or-stage).
`list_work_items` with `kind=goal` lists the goals, with `kind=stage` the stages.

| Category | The work in it |
| --- | --- |
| `triage` | not yet decided on: nobody has accepted it |
| `deferred` | put off |
| `ready` | accepted and waiting for someone to take it |
| `active` | being worked: it always has a holder |
| `review` | done and waiting for the owner's answer |
| `completed` | done |
| `blocked` | stopped by hand, with a stated reason, for a cause outside Valkama; work that waits on another item is linked `blocks` and stays where it is |
| `cancelled` | not to be done |

The whole record of an item -- the answer of `GET /api/planning/work-item`, an
item of `GET /api/planning/work-items`, and the HTTP answer of a write to an
item -- and the card `get_work_item` answers with carry these fields of the
model; the card's `state` has no `is_terminal`:

| Field | What it holds |
| --- | --- |
| `state` | `key`, `name`, `category` and `is_terminal` of its workflow state; `null` exactly for an accepted open goal or stage |
| `open` | whether its work is still open: false in a `completed` or `cancelled` state. A reader decides openness by it, since an accepted open goal or stage has no `state` to read `is_terminal` from |
| `container_state` | for an accepted open goal or stage, `not_started`, `in_progress` or `awaiting_confirmation`; `null` for every other item, a goal or stage in `triage`, `deferred`, `completed` or `cancelled` included, whose `state` says where it stands |
| `start_on_word` | on a goal or stage, in its full record and its card: `{request_id, revision, since}` while it [waits for the owner's word to start](#a-goal-that-waits-for-the-owners-word), `null` otherwise. Absent from every other item and from the rows of a list |
| `acceptance` | `{basis, at}`: why and when the work was accepted, the basis being `owner`, `assignment`, `inherited`, `label_rule`, `agent` (an agent's own decision where the owner's participation setting leaves it to the agent) or `migrated`; `null` while it is not, in `triage`, `deferred`, or cancelled before it was |
| `triage_stack` | `{seen_at, seen_by}`, only on an item that waits for a triage review: in a `triage` state, under no goal or stage or under goals and stages all accepted and open, and with no question to the owner open on it. When a review marked it seen and who; both `null` while no review did. Absent from every other item |
| `started_at` | when work on it began: its first claim or its first entry into `active`, `review` or `completed`. A goal's or stage's is the earliest of the work under it |
| `waits_for` | the open items that block it |
| `blocked_reason` | what was said as the item came to the `blocked` state it stands in, only while it stands there and only when something was: in its full record, on its card and in the rows of a space's view. A reason of an earlier spell is never said for this one |
| `awaited` | what the task [waits for itself](#what-a-waiting-watch-means-for-its-task), by watches of whoever holds it or held it last, oldest first: each `watch_id`, `condition` in words, `condition_message` with its [key and values](#texts-the-service-composes) and `expires_at`. Only on an open task and only while there is one |
| `wait_outcomes` | what its [watches](#watches), its being [put off](#putting-work-off), the owner's answer or a forgotten block brought since it was last taken, oldest first and at most the newest 20, only while it is open and has some: in its full record, on its card and, for work in a `ready` state, in the rows of a space's view. See [Outcomes nobody took up](#outcomes-nobody-took-up) |
| `blocked_before` | beside `wait_outcomes`, the reason it was blocked with before such an outcome put it back in the queue, until it moves again |
| `cancelled_blockers` | the cancelled items still linked `blocks` to it, by reference, which `waits_for` no longer names: the work it waited for will not be done. Only on open work and only when there is one; it lasts while the link stands |
| `workable` | whether its space's take-next queue may give it now: `withheld` is empty. It is the rule `claim_ready_work_item` takes work by |
| `withheld` | why the queue does not give it, as codes in this order: `goal_or_stage` (a goal or stage, whose only other codes are `question`, beside it while a question to the owner on it is open, `start_on_word` and `ancestor_start_on_word`; a claim of it is refused with `goal_or_stage` alone), `not_ready` (not in a `ready` state), `held` (a claim, or a claimed step, unless [a subagent that stopped](#who-holds-a-claim-or-a-step) left it), `waits` (an unfinished blocker), `question` (an open question to the owner), `watch` (nobody holds it and a watch its last holder left [still waits](#what-a-waiting-watch-means-for-its-task)), `start_on_word` (a goal or stage that waits for the owner's word to start), `no_start` (in a `ready` state its workflow leads nowhere into work from), `ancestor_triage` and `ancestor_deferred` (a goal or stage over it stands there), `ancestor_start_on_word` (a goal or stage over it waits for the owner's word to start), `ancestor_cancelling` (a cancel of a goal or stage over it waits for the owner or for the sessions it asked), `ancestor_waits` (a goal or stage over it has an unfinished blocker), `ancestor_closed` (a goal or stage over it is closed while it is open), `queue_off` (the owner hands out work in its space by hand: the switch `queue` of the participation setting is off there, and `claim_ready_work_item` refuses that space's queue with `queue_off`), `outside_space` (a read of another space holds it, for a project of that space it names: that space's queue never gives it). Empty exactly when `workable` |
| `left_with_summary` | `true`, only on an open task that already has a closing summary while nobody holds it or a step of it, in a `triage`, `deferred` or `ready` state: its work may be done already, so read the summary before taking it. A reopened task keeps its summary and carries the field too; work under way, blocked, in review or closed never does, and neither does a goal or stage. It says nothing to the queue, which gives such a task in its usual place |
| `repeats` | how many agent sessions wrote a comment on it since it last came to stand in a `ready` state, only on a `ready` task nobody holds and only from 5 on: several sessions met what it describes and nobody took it. A session counts once however much it wrote, a subagent as its session, and a call that proved no session does not count. It puts the task right after urgent work in [the order of work](#the-order-of-work) and asks nobody; a claim or any change of state ends it. A list row, a search row and the acknowledgement of a write carry it too |
| `projects` | the projects it changes, by `project_id`: each with the registry's `display_name` (`null` while the registry does not record it) and its `source`, `named`, `commits` or `migrated` (see [The projects an item changes](#the-projects-an-item-changes)). A goal's or stage's are those of every task under it |

Four other answers carry only some of these fields:

- an MCP list row (`list_work_items`, unless `verbose`) carries `state`, as its
  key (`null` for an accepted open goal or stage), `container_state` where the
  item has one, `queue_order` where the queue gives it, `withheld` where it
  does not and `left_with_summary` where it holds; none of `open`, `acceptance`, `triage_stack`, `started_at`, `waits_for`
  or `workable`;
- an HTTP chain member of `GET /api/planning/work-item/chain` carries `state`,
  `open`, `container_state` and `workable`; none of `acceptance`, `started_at` or
  `waits_for`;
- an MCP `get_work_item_chain` answers no members: its `open_members` are rows of
  `reference`, `title`, `state` (its key), `container_state` where the item has
  one, `claim_ref`, `claim_state`, `workable`, `parent_reference` and
  `queue_order`; none of `open`, `acceptance`, `started_at` or `waits_for`;
- an MCP write acknowledgement carries `state` (`null` for an accepted open goal
  or stage), `open` and `container_state` where the item has one; none of
  `acceptance`, `started_at`, `waits_for` or `workable`.

A goal or stage derives its `container_state` from the items under it. It is
`awaiting_confirmation` when it has had children and none of them is open,
`in_progress` when one is open and work has started on something under it at any
depth, and `not_started` otherwise, a goal with no children included. A child
moved out still counts as one it had.

`basis` `assignment` is the one an agent names, as `acceptance: "assignment"` on
`create_work_item` and in the `transition` group of `apply_work_item_changes`,
and on their HTTP writes. Any other value is refused. A write that accepts work
gives the basis in one order, whoever makes it:

1. work under goals and stages that are all accepted and open is `inherited`,
   whatever the call says;
2. otherwise a write the owner makes in the browser gives `owner`, and an agent's
   gives the `acceptance` it sends; a claim gives `assignment` without one;
3. otherwise the write is refused with the `acceptance` guard, which `force` does
   not carry.

A basis is given only to an item that has none: one in `triage` or `deferred`,
or cancelled before it was accepted, when it moves to `ready`, `active`,
`review`, `blocked` or `completed`, is created in `ready` or `active`, or is
claimed. Accepted work
keeps its basis through a close and a reopening; a move to `triage` takes it away.
An agent's `create_work_item` with no `state` and no basis to give therefore
files the item in `triage` rather than refusing it. `migrated` is the basis the
3.0 migration gives work accepted before it, and no write takes it.

A goal or stage is accepted by a transition to `ready`; it then stands in no
state a reader sees, and shows `state` `null` and its `container_state`. Accepted
out of `triage` or `deferred`, it accepts in the same write the work in `triage`
under it: each task moves to the first `ready` state it can reach and each goal or
stage stands accepted and is descended into; one with nowhere to go stays in
`triage`, named in `warnings`. Each takes its basis in the same order: `inherited`
when, with the goal or stage accepted, every goal and stage above it is accepted
and open, and otherwise the basis the accepting write gave, `owner` from the
browser and the `acceptance` an agent sent. A stage accepted under a goal that is
not accepted thus gives its work the stage's own basis, as a claim of that work
would, and leaves the goal as it is. A goal or stage in `deferred` stops the
descent, and nothing under it changes. An agent's write leaves out an item on
which the owner's question whether to do it stands: it stays in `triage` for the
answer, named in `warnings` as `MAIN-12 stays in triage: the owner has not decided
whether it is to be done (question <id>)`, and a goal or stage left so stops the
descent as a deferred one does. A person's write takes it along, and that ends
the question as withdrawn. A goal or stage that comes back [by its
condition](#putting-work-off), or that an agent opens without `acceptance`, is no
one's word on the work under it: it leaves out the same items, and accepts the rest,
goals and stages too, only where the owner's setting `task_in_goal` is `agent`. Where
it is `human` they stay in `triage`, and `warnings` counts them.

A record carries no `container` and no `ready` field: `kind` says which items
hold others, and `workable` which may be taken.

#### Writes that wait for the owner

The owner decides which of an agent's writes are the agent's to make and which
are the owner's, by a participation setting that only the server reads; no tool
argument or answer says what it is, and the tool descriptions and the skill read
the same at any setting. A point of the setting is `agent` or `human`:

| Point | The agent's write it decides |
| --- | --- |
| `proposed_goal` | `create_work_item` of a goal with no parent, which then lies in `triage`, and a move of such a goal out of `triage` into accepted work without `acceptance`, which accepts it on `agent` |
| `task_in_goal` | a task filed under goals and stages all accepted and open, or moved there by `parent`, or out of `triage` or `deferred` into accepted work without `acceptance` while nobody accepted it |
| `cancel_outside` | a cancel of an item that its own work did not file |
| `cancel_shared` | a cancel of work other live sessions do |
| `condition` | a removal or rewording of a step of a goal or stage |
| `goal_close` | the completion of a goal, which confirms it: its work all closed, or nothing under it |
| `goal_defer` | `defer` of an accepted goal or stage |
| `decision` | a request of kind `decision`: at `agent` it comes back `answered` by its recommendations |
| `finding` | the review of work in `triage`; a finding an agent files lies in `triage` at any setting |

Two switches stand beside them, `queue` (`on`, or `off` where the owner hands out
work by hand, see [The order of work](#the-order-of-work)) and `triage_reminder`.
The switch `agent_scripts` says whether the [scripts agents registered](#scripts-as-conditions)
run; it is `on` until the owner turns it off, no set names it, and only the common setting has
it: a space neither shows nor takes it. Another, `estimate_required`, says whether an agent must name an estimate to take
work ([Estimates agents name](#estimates-agents-name)); it is `off` until the owner
turns it on, and no set names it. There are
four numbers: `triage_age_days` (10, from 1 to 365), `triage_count` (100,
from 1 to 10,000), `lease_quiet_days` (3, from 1 to 60, the
[lease term](#claims-are-leases)) and `recent_close_minutes` (30, from 1 to
1,440). The sets `minimal`, `default`, `maximal` and `manual` name a value for
every point and for the first two switches; a store starts at `default`, which is `human` at
`proposed_goal`, `decision`, `cancel_shared`, `condition` and `finding` and
`agent` at the rest. A space overrides single values and inherits the others,
later changes of the common ones included; a rule of a label says whether a task
that carries it is ready to be accepted and what the label means, and each field
the space's rule sets wins over the common one. `GET /api/planning/participation`,
with `space` or without it for the common setting, reads the scope: its `set`
(`custom` once a value differs from every set), the `sets`, each key's `value`,
whether it is the scope's `own` and what it would have `inherited`, and the label
rules, whose `own` says of each field whether the scope's own record sets it, as
`{"ready": true, "description": false}`. `POST /api/planning/participation`
writes one `key` and `value` (`null` inherits again), a whole `set`, or a `label`
with `ready` and `description`, where a `null` field is taken from above and both
`null` remove the scope's rule, and answers with the read; an agent's call is
refused with `owner_only` (403, `the owner changes participation in Valkama`).

Where the point says `agent`, the write is made at once, and an agent's decision
is marked on the event that records it: `GET /api/planning/decisions` (`space`,
`project`, repeated `point`, `from`, `to`, `limit` up to 200, `offset`) lists
the marks newest first, and the full record's event carries its `point`. `counts`
holds how many marks each point has in the scope and period, whatever `point`
keeps, and `total` how many the read keeps. A mark's `reason`, up to 300
characters, says why an agent cancelled an item or closed a goal: the reason sent
with the move, or else what the item's closing summary says was done; it is `null`
where neither is on record, and at the other points. Where
it says `human`, nothing of the write is written. The item stays as it was, the
owner is asked a question on it, and the answer of the write carries:

```json
"waits_for_owner": {"action": "5f0c2a…", "point": "cancel_outside",
                    "question": "9a41…", "what": "cancel MAIN-12"}
```

`what` is the line the summary of decisions would carry, in English; the
interface says it from its key ([Texts the service composes](#texts-the-service-composes)). A task put off and
accepted by nobody, moved into accepted work, stays put off with the question of
purpose `return`, the one asked once its condition comes ([Putting work
off](#putting-work-off)): no write is kept back for it, so `action` is `null`, and nobody
withdraws it. One cancelled before anybody accepted it is refused with `[acceptance]`: move
it to `triage`, and its move from there asks. The same write sent
again while it waits answers the same and writes nothing; another write of the
point on the item is refused with `[participation]`. The top-level session that
asked follows the item, unless it holds it. A goal waits in `triage` without a
basis, and an agent's claim of it, or of a task with no basis under it, and its
move anywhere but a cancelled state meet `acceptance_question` until the answer.

The question has a `purpose` and one required choice `answer`, the option the
agent asked for recommended: `goal` (`do`, `later` with the text `until`, `drop`
with the text `cancels`, a cancel list's token), `task` (`do`, `later` with
`until`, `out`, `drop`), `cancel` (`cancel` with `cancels`, `keep`), `condition`
(`allow`, `keep`) and, for `goal_close`, the `confirm` of the goal's period of
waiting, or the agent's own for a goal with nothing under it (`confirm`, `leave`,
labelled `Leave it open`: no period of waiting stands behind it, so the goal stays
open and no session is handed it). A question that takes on a goal or stage also
asks [when to start](#a-goal-that-waits-for-the-owners-word), in the optional
`start`.
Only a person answers it, in Valkama (`owner_only`), and its answer is never
declined or changed (`[purpose]`); only the session that asked withdraws it
(`not_asker`). Read whole, it carries the `action`:

```json
"action": {"id": "5f0c2a…", "point": "cancel_shared", "asked_by": "claude (session 3c9e…)",
           "asked_at": "2026-11-16T15:12:00Z", "reason": "superseded by MAIN-40",
           "proposed": {}, "outcome": null,
           "cancel_list": {"cancels": [], "dependents": [], "list_token": "1f2e…"},
           "consent": [{"session": "codex (session 71aa…)", "answer": "object",
                        "reason": "…", "at": "2026-11-16T15:30:00Z"}]}
```

`asked_by` is the holder label of the session whose call asked, `Valkama` for a
question Valkama asked itself (a put-off goal that came back, which nobody
withdraws), and the call's `author` when it proved no session. `proposed` holds
the `until` of a put-off, the steps `removed` (`id`, `text`) and `rewritten`
(`id`, `from`, `to`) of a step change, or the `summary` of a completion.
`cancel_list`, read as it stands, comes with `goal`, `cancel` and `triage`, and
`consent` with `cancel_shared`. The compact form carries `purpose` and `action.point`.

Once the owner answered, an agent's read of a question with an agent's proposal, whole
from `get_work_item_request` or compact, adds `decided`, and the `question_answered`
event an agent is told quotes it in place of the fields, followed by the owner's own
variants, comments and note:

- `The owner approved the proposal: put it off until 2027-02-01.`
- `The owner approved the proposal: take the goal on, to start only on the owner's word.`
- `The owner approved the proposal: move the task to blocked.` A task the agent asked to
  move under a goal reads `move the task into the goal`, and one it filed there `take the
  task on in the goal`.
- `The owner approved the proposal with a change: put off 2 of 3 items until 2027-03-01,
  not until 2027-02-01; left out, back to triage: MAIN-14.`
- `The owner decided otherwise: the proposal was to put it off until 2027-02-01, the owner
  chose to keep it accepted, not put off.`

An answer to an action that ended `dropped` adds that it was not carried out. A question
Valkama asked itself proposes nothing: it has no `decided`, and its answer is quoted by
its fields. The HTTP reads the interface uses do not carry `decided`.

The owner's answer makes the write, if it still applies, as the owner's: the
basis it gives is `owner`. Where the answer is what was proposed, the `accepted`,
`opened`, `transitioned` and `checklist_replaced` events that record it end with `as
asked by <asker>`, after `: ` behind a state key or a count alone and after `; ` behind
a reason; another choice, or a put-off until another date, names nobody. The
action ends `carried_out`, or `declined` for an answer that leaves the item as it
was. One that no longer applies (the item moved, a step it changes was changed,
the goal is no longer in `triage`) ends `dropped` and leaves an `action_dropped`
event, `<point>: <why>`, the answer standing as given; so does one whose item
closes, merges or a person claims or moves meanwhile. A `cancel` or `drop` over
a cancel list that grew or changed is refused with `cancel_list` and the new list.
Expiring the question takes the write back (`withdrawn`).

A cancel of work other live sessions do asks each of them, by a call of
Valkama's for the agent, a request of purpose `consent`, answered by that
session once with `{"answer": "agree"}`, `{"answer": "object", "reason": "…"}`,
or `{"answer": "moved_out"}` once `move_out` took its work out of what the cancel
closes (`[consent]` otherwise). Where `cancel_shared` says `human` the owner is
asked beside them, and the owner's answer decides. Otherwise, and for a cancel
whose `transition.following` names an answered question of the owner on the
item or above it, the write answers:

```json
"waits_for_sessions": {"action": "5f0c2a…", "point": "cancel_shared",
                       "sessions": ["claude (session 3c9e…)", "codex (session 71aa…)"],
                       "until": "2026-11-17T15:12:00Z"}
```

and the cancel is made as Valkama's write once each session agreed, moved its
work out or ended, or passes to the owner on an objection or at `until`, a day
after it was asked. A `following` that names no such question, or comes with any
move but a cancel, is refused with `[participation]`.

An agent's change of an item's steps that removes or rewrites one needs
`checklist_reason` (up to 500 characters; `[checklist]` without it), in the
`apply_work_item_changes` call and as `reason` of
`POST /api/planning/work-item/checklist`; a person's needs none. `force` does not
carry it. A step sent by its `id` with
`clarifies: true` and a new text only clarifies its wording: it is written at
once at any setting, and on a goal or stage marked `condition`. A call whose `transition` closes the
item while another of its writes waits is refused whole with
`close_with_waiting` (409), before any guard of the move, and `force` does not
carry it.

| Code | Status | When |
| --- | --- | --- |
| `[participation]` | 400 | another write of the point waits on the item: `[participation] MAIN-12 already waits for the owner on cancel_outside: withdraw that question first`; a `following` that names no answered question of the owner |
| `close_with_waiting` | 409 | `the checklist change in this call waits for the owner, so the item cannot close in it: close it after the answer, or send the change in another call` |
| `[checklist]` | 400 | `removing or rewriting a step needs checklist_reason`, with an example; a silent tick of [a step another agent added](#steps-added-during-the-work); `clarifies` on a step not named by its `id` with a new text |
| `[consent]` | 400 | a consent answer that is not `agree`, `object` with a `reason` or `moved_out`, or `moved_out` while the session's work is still in the list |
| `owner_only` | 403 | an agent's answer to a question with a purpose but `consent`, or to one a waiting write carries; an agent's write of the setting |
| `not_asker` | 403 | a withdrawal by another session than the one that asked, or of a question Valkama asked |

#### A goal that waits for the owner's word

The owner may take a goal on and not want it begun yet. An accepted open goal or
stage then waits for their word to start, and until it comes no agent starts work
under it, at any depth.

It is set in two ways:

- **By the owner's answer.** The question about a goal in `triage` (purpose
  `goal`, at the point `proposed_goal`), about a group of findings (`triage`) and
  about a goal or stage that came back from being put off (`return`) has one more
  field, optional, under the answer `do`. With `start` `word` the answer takes the
  goal on and makes it wait, in the same write. With `now`, or without `start`, the
  work may start at once. A question asked before this field existed has none, and
  neither has a question about a task or about putting an accepted goal off.

  ```json
  {"id": "start", "label": "When to start", "type": "choice", "required": false,
   "options": [{"id": "now", "label": "At once"}, {"id": "word", "label": "On my word"}],
   "under": {"field": "answer", "option": "do"}}
  ```

- **By the group `start`** of `apply_work_item_changes`, on an accepted open goal or
  stage: `{"when": "word", "words": "…"}`. It comes last, so a call that accepts a
  goal can make it wait as well. `words` quotes what the owner said, up to 2000
  characters, and an agent's call needs it; a person's does not. `applied.start` is
  `{"when": "word", "request_id": "9a41…"}`. On a goal that waits already it changes
  nothing and names the question that stands.

The wait is one open question on the goal, of no purpose, with one required choice
`start_on_word` whose one option is `start`. The item's own list of requests holds
it. It is no question waiting for the owner: it raises no alert, stands in no count
of open questions, in no list of a space's open questions and in no `question` of
`withheld`, stops no lease and keeps no goal from closing. Only the server writes a
field of that id: a request that names one is refused. The goal's record names the
question in `start_on_word`, and the interface's read of what waits lists it apart
from the questions, in [`start_holds`](#the-panel-of-open-questions).

While it stands:

- the queue gives nothing under the goal: a task there says `ancestor_start_on_word`
  in `withheld`, and the goal itself `start_on_word`;
- an agent's claim of a task or of a step, its creation of a task with `claim`, and
  its move of a task into an `active` state are refused with `workflow_guard` (409),
  which `force` does not carry: `[start_on_word] MAIN-3 waits for the owner's word to
  start: do not start MAIN-12. Once the owner says to start, lift it on MAIN-3 with
  start {when: now, words: what the owner said} in apply_work_item_changes`;
- work a session already holds, by its claim or by a step, stays with it and goes on;
- an agent moves nothing out from under it, neither to another goal or stage by `parent`,
  one that waits for a word of its own included, nor to the top level by `move_out`: `[start_on_word]
  MAIN-3 waits for the owner's word to start, and MAIN-12 stays under it until then: …`. So it
  is for work the session holds and for a stage with work under it. A session asked whether
  a cancel may end its work still moves that out;
- tidying goes on: an agent cancels work there, splits it, converts it and merges it with its
  duplicates, and each part waits as the whole does. A merge into a task outside the goal says
  in `warnings` that the merged one waited for the word, and is refused with
  `[start_on_word]` where nobody accepted the survivor: merge that one into the task instead;
- a person's claim, launch or move goes through, and the goal keeps waiting. While the
  launched client runs, its session takes steps there whatever id it names itself by;
- a stage under it says `ancestor_start_on_word` too, and an open question with a purpose,
  about work it holds back, names the goal in `waits_on`: `{"waits_on": "MAIN-3"}`.

It is lifted by the owner's answer `start` to its question, through the route that
answers any question, or by an agent's `start` with `when` `now` and the owner's
`words`. The question then reads answered with `start`, the words in its `note` and
`by_person` false. An answer that lifted it is not changed afterwards: hold the goal
again instead. An agent's answer to it, and anybody's decline or withdrawal of
it, is refused with `[start_on_word]`, and an own variant with `[purpose]`. So is
`start` with `now` on a goal that does not wait, naming the one over it that does, and
with either on one not accepted or closed. Lifted on a stage under a goal that waits as
well, `applied.start` names that goal in `waits_on`: the work goes on waiting for it.

It ends unanswered when the goal is closed, deleted, put off or moved out to
`triage`. An agent that takes such a goal back up finds it waiting again, with the
owner's words it was set by, and the answer's `warnings` says so. So does one that
comes back by its condition. A person's own move
and the owner's answer that takes it on do not. Until then
it has not started, wherever it stands: put off, moved out to `triage` or closed, it is
still not converted into a task, and an agent neither claims work under it by number nor
moves it elsewhere (`[start_on_word]`). Merged into an accepted open goal, waiting or put off as it waited, it
makes that goal wait, which keeps one question when it waited already; a merge into a goal
that is not accepted is refused.

#### Texts the service composes

Some texts a person reads are written by Valkama, not by an agent: the prompt of the
question a waiting write asks, the question a put-off that came back asks, the
sweep's question to confirm a goal, the question a fired watch asks, the `what` of a
decision, the condition of a watch and how a watch ended. They are stored in English, and
an agent reads that text as before. Beside it the answers carry the key the text was
composed from and its values, so the interface says the same in the reader's language
without reading the English: a request's `prompt_message` (the request detail and the list
of `GET /api/modules/planning/requests`), a decision's `what_message`
(`GET /api/planning/decisions`), a watch's `condition_message` (the item's
[`watches`](#watches)) and `outcome_message` (a watch as it ended), each
`{"key": …, "values": {…}}`:

```json
"prompt": "An agent proposes the goal MAIN-3: Exports. Take it on, put it off, or drop it.",
"prompt_message": {"key": "goal_proposed", "values": {"reference": "MAIN-3", "title": "Exports"}}
```

Either is `null` on a text an agent wrote, a review's `to_check` among them, and on a
row written before the store kept keys (schema 24); the interface then shows the
stored text. The values are references, counts, a state's key, titles and the agent's
own reason, summary or step as it wrote it, never a part of the English. The keys,
each with its values, are defined once, in `server/planning/composed.py`:

| Key of a question | Values |
| --- | --- |
| `task_filed`, `task_moved_in` | `reference`, `goal`, `title`: an agent files the task in an accepted goal, or moves it there |
| `task_moved_to` | `reference`, `goal`, `state` (the state's key), `title`: an agent moves a task in a goal to a state |
| `goal_proposed`, `goal_came_back` | `reference`, `title`: an agent proposes a goal; a goal came back from being put off |
| `put_off_asked` | `reference`, `kind` (`goal` or `stage`), `title`, `until` (a day, a time or a reference, or `null`), `comments` (a count of new comments, or `null`; with `until` a day or time, whichever comes first), `reason`, `then` (`work` or `ask`; absent on one asked before schema 37) |
| `put_off_when_asked` | as `put_off_asked`, and `when` (`{key, values}` of a watch's condition): it also comes back when that comes |
| `put_off_when_came` | `reference`, `outcome` (`{key, values}` of a watch's outcome), `note` (untrusted text, or `null`): its wait for a condition is over |
| `put_off_taken_up` | `reference`, `title`: an agent moves a task, put off and accepted by nobody, into accepted work before its condition came |
| `put_off_came` | `reference`, and what came: the moment `until`, the count `comments` or the item `item`, the other two `null` |
| `cancel_asked` | `reference`, `point` (`cancel_outside` or `cancel_shared`), `title`, `reason` or `null`, `sessions_asked`, `objections` (`[{session, reason}]`), `unanswered` (sessions) |
| `cancel_consent` | `reference`, `title`, `reason` or `null`: asked of a session at work |
| `confirm_asked`, `confirm_agent`, `confirm_agent_empty` | `reference`, `kind` (`goal` or `stage`, added when the question is read and never stored), `cancelled` and `moved_out` (`[{reference, reason}]`), `steps`, `hidden` (lines that did not fit); the agent's two add `summary` or `null` |
| `steps_asked` | `reference`, `kind`, `title`, `removed` (texts), `rewritten` (`[{from, to}]`), `reason` |
| `group_asked` | `count`, `title` |
| `watch_fired` | `reference`, `condition` (the watch's `condition_message`): a watch set to ask the owner fired |
| `watch_ended` | `reference`, `condition`, `outcome` (`{key, values}` of a watch's outcome): such a watch ended without its condition |

| Key of an option's action | Values |
| --- | --- |
| `transition` | `reference`, `title`, `state`, `reason` or `null` |
| `close` | `reference`, `title`, `state`, `summary` (`{done, next, why?, friction?}`) |
| `tick` | `reference`, `title`, `step` (the step's text) |
| `defer` | `reference`, `title`, `until`, `reason`, `then` (absent on one asked before schema 37) |
| `defer_when` | as `defer`, and `when` (`{key, values}` of a watch's condition) |
| `link`, `unlink` | `reference`, `title`, `kind`, `other` |

| Key of a decision | Values |
| --- | --- |
| `accepted` | `reference`, `under` (a goal or stage, or `null`), `label` (the rule's label, or `null`) |
| `moved` | `reference`, `under` |
| `cancelled` | `reference`, `question` (the answered question it follows, or `null`) |
| `closed` | `reference` |
| `put_off` | `reference`, `until`, `comments`, as `put_off_asked` has them, `reason` |
| `put_off_when` | the same, and `when` (`{key, values}` of a watch's condition) |
| `steps` | `changes` (`[{change, before, after}]`, `change` `removed`, `rewrote` or `clarified`), `reason` or `null` |
| `chose` | `labels` |
| `group` | `title`, `answer` (`do`, `later` or `drop`), `count` |

A condition, of a watch or of put-off work, is composed each time the item is read, from the
row, and its key is the condition's own name, `on`, or for `github` and `http` the form of it:

| Key of a watch's condition | Values |
| --- | --- |
| `state` | `reference` (the item it waits on, `null` once that item was deleted), `state` (a state's key or a category, as the watch names it) |
| `answer` | `question` (the question's id) |
| `silence` | `reference` or `question`, the other `null` (both `null` once the item was deleted), `days` |
| `moment` | `at` (the stored time), `quota` (`true` for a quota window's reset) |
| `signal` | `signal` (the signal's name) |
| `sessions` | none: every other agent session on this machine has finished |
| `script` | `command` (its arguments in a line, shortened), `every` (minutes): a [registered script](#scripts-as-conditions) exits 0 |
| `github_commit` | `repository`, `commit`: its checks finish |
| `github_release` | `repository`, `tag`: something newer is released |
| `github_thread` | `target` (`owner/name#7`), `what` (`pr` or `issue`), `awaits` (`merged`, `closed` or `answered`) |
| `package` | `registry` (`npm` or `pypi`), `name`, `version`, `newer` (`true` for newer than it, `false` for it or newer) |
| `page` | `url`, `test` (`exists`, `contains`, `equals`, `at_least` or `changed`), `field` (a JSON Pointer, or `null` for the page's text), `value` (`null` for `exists`) |
| `unknown` | `kind`: a condition another build of Valkama knows, by its name |

How a watch ended is composed when it ends and stored with it (`outcome_key` and
`outcome_values` of `work_item_watches`, schema 33), `null` on a watch that ended before
and on one that ended by the owner's word on its script, which schema 37 no longer keeps:

| Key of a watch's outcome | Values |
| --- | --- |
| `came` | `reference`, `state` (as the watch names it), `did`: fired, the item came to the state |
| `answered` | `did`: fired, the question was answered |
| `silent` | `question` (`null` for an item), `days`, `did`: fired, the item or the question stood that long with nothing new |
| `moment` | `at`, `quota`, `did`: fired, the moment came or the quota window reset |
| `signal` | `signal`, `did`: fired, the signal came |
| `sessions` | `count`, `finished`, `waiting`, `asking`, `expecting`, `expected`, `did`: fired, `count` other sessions finished, `waiting` more stand in the middle of a turn for a person's answer and `expecting` more ended their turn and wait for others; `finished` and `asking` name up to ten of each by id, the latest heard first, and `expected` up to ten as `{session, on, more}`: the first three things it waits for, each a key with its values, and how many more there are |
| `script` | `did`: fired, the script exited 0 |
| `script_never` | none: expired, the script answered 20, it never will |
| `script_changed` | `files` (the first five): expired, they are not what was registered, and the script did not run |
| `script_gone` | none: expired, the script is registered no more |
| `script_idle` | `since`, `off`: expired, or the day in `until` came, while the script was due and had not run after `since`, so nobody checked the condition; `off` says that the owner had turned the scripts of agents off |
| `script_broken` | `failure` (`exit`, `timeout` or `start`), `code` (or `null`), `errors` (in a row): expired, the script erred, under an earlier build |
| `ran_out` | none: expired, its time ran out before the condition came |
| `deleted` | none: expired, the item it waited on was deleted |
| `closed` | `reference`, `closed` (the state's key it closed in), `state`: expired, the item closed elsewhere |
| `cannot_come` | `reference`, `state`, `goal` (`true` for a goal or stage, `false` for a task): expired, the item was converted and never comes to that state |
| `unanswerable` | `status` (`declined`, `expired` or `deleted`): expired, the question will not be answered |
| `not_waiting` | none: expired, the question whose silence it waited for no longer waits |
| `checks` | `repository`, `commit`, `result` (`passed` or `failed`), `failed` (the first names), `failures`, `total`, `url`, `did`: fired, the checks finished |
| `github_ended` | `target`, `how` (`merged` or `closed`), `url`, `did`: fired |
| `github_answered` | `target`, `by`, `url`, `did`: fired |
| `github_missed` | `target`, `how`, `awaits`, `url`: expired, it ended so that what was awaited will not come |
| `released` | `repository`, `tag`, `url`, `did`: fired |
| `published` | `registry`, `name`, `version`, `url`, `did`: fired |
| `page` | `url`, `test`, `field`, `value` (what stood there or the title, or `null`), `did`: fired |
| `unreadable` | `error` (`{key, values}`, below), `since`, `gone`: expired, it could not be read for a day, or at once where it is `gone` |
| `cancelled` | `by` (`owner` or `session`, the one that set it) |
| `item_closed` | none: the item it stood on closed; cancelled where the session that set the watch closed it, expired where anybody else did |
| `item_deleted` | `reference`: expired, a person deleted the item it stood on |
| `owner_answered` | `question` (its `request_id`), `status` (`answered` or `declined`): no watch, a blocked task went back to the queue on the owner's answer |
| `block_forgotten` | `days`: no watch, a blocked task went back to the queue after that long with nothing new |

`did` is what a watch's action did, `null` for a watch that only wakes, or
`{"key": …, "values": {…}}`. A watch that expired carries it only where its action did
something. Put-off work that came back for its condition keeps the same keys, `did` `null`:

| Key of what a watch did | Values |
| --- | --- |
| `asked` | none: the owner was asked |
| `to_triage` | none: the item went back to triage |
| `held` | none: the item stayed with somebody else who holds it |
| `overtaken` | none: the item stayed where it stood, since somebody else took it, moved it or accepted it after the watch was set, or a merge brought the watch to it |
| `in_triage`, `closed`, `no_triage` | none: the item stayed, as it stood in triage already, is closed, or its workflow reaches no triage from where it stands |
| `refused` | `refusal` (the refusal's text as the service wrote it): the move back to triage was refused |

How the checks of a condition go is said the same way, in `seen_message` and
`error_message` of [`checked`](#conditions-of-the-world-outside):

| Key of what stands there | Values |
| --- | --- |
| `checks` | `done`, `total` |
| `open`, `none` | none: the pull request or issue is open; nothing stable was released |
| `version` | `version` |
| `missing` | `status`: no page yet, 404 or 410 |
| `page`, `value` | `title`; `value` of the field |
| `script` | `said`: the script answered 10, not yet; the end of what it wrote |

| Key of why it could not be read | Values |
| --- | --- |
| `status` | `status` |
| `timeout`, `network`, `redirects`, `large`, `address`, `limited`, `shape`, `not_json`, `robot`, `broken` | none: too slow, unreachable, redirects that never end, too large, an address that cannot be read, GitHub's limit, another shape, no JSON, a page for robots, a fault of Valkama's own |
| `private` | `host`: no public address |
| `no_field`, `no_version` | `field`; `value`, which is no number and no version |
| `script_exit` | `code`, which is no answer; `said`, the end of what the script wrote |
| `script_timeout`, `script_start` | `seconds` it was given; `reason` it could not be started |

A key or a value not in these lists is new in a release of the server and the web
together.

#### The triage stack

The items that carry `triage_stack` wait for a triage review: in a `triage`
state, under no goal or stage or under goals and stages all accepted and open,
with no question to the owner open on them. A review lists them with the
`triage_stack` filter of the lists, oldest entry first, decides them by a merge,
a [group](#a-group-of-findings) or a move, and marks each one it leaves as it is
with the batch's group `triage_seen`, in `apply_work_item_changes` and
`POST /api/planning/work-item/apply`:

- `true` marks the item seen by the call, and marking it again moves the mark to
  the later call; `false` takes the mark away. The answer carries
  `applied.triage_seen`, `{"seen_at": "…"}` or `{"cleared": true}`. The item
  records a `triage_seen` event with the detail `seen` or `cleared`, which is told
  to nobody, and its revision does not move.
- The group comes after `summary`, so a comment sent in the same call is written
  first and the mark stays. Beside `transition`, `defer` or `move_out` it is
  refused with `invalid_request` (400): `[triage_seen] a mark stays only on an
  item that stays in triage: send it without transition, defer or move_out`.
- An item that does not wait in the stack is refused, for `true` and `false`
  alike, with `workflow_guard` (409): `[triage_seen] MAIN-12 is not waiting for a
  triage review: <why>`, the why being `it is not in triage`, `it waits for the
  owner's answer` or `it lies under MAIN-3`.

The store takes the mark away, with no event of its own, when the item's state or
parent changes, when it gains a comment (a reply, a summary and the note a merge
into it writes among them) or a question to the owner, and when a merge moves a
thread or a pending question to the owner onto it. A change of state takes it
away, so only an item in `triage` holds one. A request asked of a session and a
list under a comment are no questions to the owner and leave it.

A row of the MCP `list_work_items` carries no `triage_stack`, as the list above
says: a review lists the stack with the filter, which already says whether the
rows it gives are marked, and reads when and by whom on `get_work_item`, a
`verbose` list or the HTTP list.

#### A group of findings

A review of work in `triage` proposes tasks that belong together as one new goal:
`create_work_item` of a goal, and `POST /api/planning/work-items`, take the step
`group` after `links`:

```json
{"kind": "goal", "title": "…", "checklist": ["…"],
 "group": {"items": ["MAIN-41", "MAIN-42"], "answer": "later", "until": "2026-12-01", "why": "…"}}
```

`items` names 1 to 20 distinct tasks that wait in the triage stack: in `triage`,
under no goal or stage, in the goal's space, with no question of the owner open
on them. A task alone is one of priority `high` or `urgent`, its priority read
when the group is written. `answer` is `do`, `later` or `drop`; `until`, a day, a time,
a count of new comments, both, or an item's reference as `defer` takes it, comes with
`later` and only with it; `why` is one line of up to 386 characters, the longest that
`agent: later: <why>` holds whole
as a defer reason. A longer one is refused and no reason is cut. The goal names
its conditions in `checklist` and
no `parent`, `acceptance`, `claim` or `state`. The goal is created in `triage`,
the tasks move under it at once, and the answer carries
`applied.group = {items, answer, carried_out}`.

Who decides reads two points, `finding` and `proposed_goal`, and the owner does
if either says `human`; for `drop` also where `cancel_outside` says `human` and
a task was filed outside the agent's own work. Otherwise the same call carries
the answer out (`carried_out: true`): `do` accepts the goal on `agent` with its
tasks `inherited`; `later` puts it off until `until`, its reason
`agent: later: <why>`; `drop` cancels each task, its reason
`Not to be done: <why>`, then the goal. One decision is marked, at `finding`, on
the goal's event that records the answer: `group «<title>»: do 3 items`, or
`do 1 item` for a group of one. A person's group is the owner's write, made at
once.

Where the owner decides, nothing is carried out (`carried_out: false`): the goal
stays in `triage` with its tasks under it, `waits_for_owner` names the point
`finding`, and the question of purpose `triage`, `Group of <n> items: «<title>»`
(`Group of 1 item` for one),
offers `answer` (`do`, `later`, `drop`, the agent's recommended with its
`why`), `items` (a `multi_choice`, one option per task with its lowercase
reference as id and `MAIN-41 · <title>` as label, all recommended), `until`,
`cancels` and [`start`](#a-goal-that-waits-for-the-owners-word). Its
`action.proposed` holds the goal's `conditions` when asked, the
`items` (`reference`, `title`), `answer`, `until` with `later`, and `why`. While
it waits, no agent claims or moves a task of the group (`acceptance_question`),
and no rule of a label accepts one.

The owner's answer is carried out as theirs in the write that gives it, the tasks
it keeps being the ones `items` ticks. First every open child of the goal lying
in `triage` that is not ticked, one put under the goal after the question among
them, leaves it by `move_out` with the reason `owner: not in this group`: it
goes back to the triage stack, unmarked, entering it with the answer. A ticked
task that no longer lies under the goal in `triage` (moved out, accepted,
closed or merged meanwhile) takes no part and stays as it is. Then `do` accepts
the goal on `owner`, and the ticked tasks under it in `triage` take `inherited`;
`later` puts the goal off until the answer's `until`, or the agent's when it
names none, with the reason `owner: later`, the tasks lying under it; `drop`
cancels each ticked task under the goal in `triage` with the reason `owner: not
to be done`, then the goal, whose summary says `Not needed: the owner answered
not to do it` unless it said what was done (the note, when given, is the `why`
of these summaries). Open work not in `triage` under the goal, such as a task a
person accepted meanwhile, was not in the question, and the goal's cancel would
close it: `drop` is then refused with `cancel_list` (409), the list and its
token; answered again with that token in `cancels`, it cancels the goal by the
list, that work with it.
A `do` or `later` with no ticked task left under the goal in `triage` no longer
applies: the action ends `dropped` (`finding: no item ticked lies under the goal
in triage`), the goal staying in `triage` as a card of the stack; so does any
answer once the goal left `triage` or was accepted, with nothing done. The
action ends `carried_out` when the owner's answer is the agent's, `declined`
otherwise. The answer's record says what was done:

```json
"carried_out": {"answer": "do", "moved_out": ["MAIN-42"], "skipped": ["MAIN-43"]}
```

The session that asked may withdraw the question instead, which dissolves the
group as its own write: the action ends `withdrawn`, every child of the goal
lying in `triage` leaves it by `move_out` with the reason `group withdrawn` and
goes back to the triage stack, and the goal, with nothing open left under it, is
cancelled with the reason `group withdrawn`, its summary saying `Not needed: the
group was withdrawn` unless it said what was done. Work a person accepted under
the goal meanwhile keeps the goal open in `triage`, since its cancel would close
that work too.

A person who decides on the goal before answering decides the group by that
write. Moving the goal into accepted work accepts it on `owner`, and the tasks
under it in `triage` take `inherited`; putting it off leaves them under it.
Either ends the question `withdrawn` and the action `dropped`
(`finding: taken by the owner`). Cancelling the goal goes by its cancel list,
the tasks under it included, and the close ends the question as `item_cancelled`
and the action `dropped`.

| Code | Status | When |
| --- | --- | --- |
| `[group]` | 400 | the form: `[group] a group is a new goal without a parent, with its conditions in checklist and 1 to 20 items: <what is wrong>` |
| `[group]` | 409 | a task alone below `high`: `[group] a group of one takes a task of priority high or urgent: MAIN-41 is medium` |
| `[group]` | 409 | a task that does not wait in the stack: `[group] MAIN-41 is not waiting for a triage review: <why>`, the why being `it is in another space`, `it is a goal or stage`, `it is not in triage`, `it lies under MAIN-3` or `it waits for the owner's answer` |
| `[triage]` | 400 | the owner's answer: `do` or `later` with no task ticked, `[triage] tick what is to be done, or answer drop`; `later` with no `until` of its own or the agent's, `[triage] later needs until: a day YYYY-MM-DD, a time with its zone such as 2026-12-01T09:00:00Z, a count such as 3 comments, a count or a day such as 2026-12-01 or 3 comments, or an item's reference` |
| `cancel_list` | 409 | `drop` while open work not in `triage` stands under the goal, and `cancels` is missing or names another list: the list and its `list_token`, as a cancel's first call hands them over |

Either `[group]` refusal creates nothing and spends no number; a `[triage]` or
`cancel_list` refusal of the owner's answer writes nothing and leaves the
question open.

#### Retired words

The words of the model 3.0 replaced are refused wherever an input took them,
with `invalid_request` and before anything is written. The refusal names what
replaces the word; none is read as its replacement.

| Input | Word | The refusal says |
| --- | --- | --- |
| `kind` of a creation, an edit and a list | `epic` | `kind epic is retired: a container is kind goal, or stage under a parent` |
| `scope` of a chain and of an item's usage | `epic` | `scope epic is retired: scope tree reads the item and everything under it` |
| `category` of a list, and `state` wherever it is named | `backlog`, `queued` | `backlog is now triage` or `queued is now ready`, then what the input takes: the categories, or the workflow's states as an unknown name lists them |
| `state` wherever it is named | `todo` | what an unknown state name gets, listing the workflow's states |
| `category` of a list, and `state` wherever it is named | `container` | `container is not a category: an accepted goal or stage shows container_state; accept one with ready` |
| the `update` and `transition` groups, their HTTP writes, and a tool's arguments | the field `rank` | `rank is retired: the order of work is computed — urgent, started, a goal or stage under way, priority, age` |

### The projects an item changes

A task names the projects it changes, at most 20 and each once, by their ids in
the [project registry](guides/configuration.md#project-registry); the space it lies in does
not change with them. `create_work_item` takes them as `projects`, and the
`update` group of `apply_work_item_changes` (and `POST
/api/planning/work-item/update`) replaces the whole set with `projects`, each
project it names then `named`. That edit is guarded by `expected_revision` and
bumps the revision once, records no history event, and writes nothing when the
set and its sources are what the item has. Each project has one `source`: `named`
by whoever filed or edited the item, `commits` derived from the repositories of
its commits, or `migrated`, its space's former project when the migration found
nothing else. A project that comes by two ways keeps the strongest, in that
order.

A goal or stage names no projects. Its `projects` are those of every task under
it at any depth, each project once with the strongest source any of them gives
it. Refused with `invalid_request` and the code `[project]`, before anything is
written:

- a project the registry does not record: `project X is not registered:
  registered projects are …`, or `none` before the first one is registered;
- any project while the registry cannot be read: `the project registry cannot be
  read, so projects cannot be named now`. A write that names no projects passes;
- projects on a goal or stage: `a goal or stage names no projects: the tasks
  under it do`.

### Where a new item lies

`space` is optional on `create_work_item` and on `POST /api/planning/work-items`.
The server places the new item:

1. under a `parent`, in the parent's space;
2. else, with `projects`, in their home space, the space of this store the
   registry binds each to: one home is where the item lies; between several,
   `space` must name one of them; projects without a home need `space`;
3. else in the space it names, and without one in the space of the calling
   session, the space whose project root holds the session's folder. The same
   space is `session_space` in the answer of `list_planning_spaces`, `null`
   when the call proved no session or its folder lies in no space; the HTTP
   list has no session and no such field.

A later edit of `projects` does not move the item: its number stays. Refused
with `invalid_request` and the code `[placement]`, naming the candidates where
there are any, before anything is written:

- projects of two spaces without `space`: `projects A and B live in ALPHA and
  ROVER: name one of them as space`;
- a `space` that is not one of the projects' homes: `space TEST is none of the
  spaces of the item's projects: ALPHA, ROVER`;
- a `space` that is not the parent's: `the parent lies in ALPHA: an item lies in
  its parent's space`;
- projects without a home and no `space`: `project X lives in no space of this
  store: name the space`;
- no parent, projects, space or session space: `name the space, or the projects
  the item changes`.

### The owner's space window

The interface creates, edits and removes a space of the main store with one write,
`POST /api/planning/space/save`. No tool makes it: an agent's call is refused with
`owner_only`. The space is the store's and its projects are the registry's, which
only `registry_owner` writes, here as for `valkama projects`:

```json
{"space": {"data_scope_id": "6f1c2a8e-0000-4000-8000-000000000001", "space_key": "MAIN"},
 "name": "Main work", "key": "MAIN",
 "expected_space": {"planning_space_id": "01bb49c8-0000-4000-8000-000000000001", "name": "Main"},
 "expected_registry": {"app": {"space": {"data_scope_id": "6f1c2a8e-0000-4000-8000-000000000001", "space_key": "MAIN"}, "default": true}},
 "projects": [{"project_id": "app", "default": true}, {"project_id": "docs", "default": false}],
 "new_projects": [{"project_id": "docs", "display_name": "Docs", "canonical_root": "D:/code/docs"}]}
```

`space` is `null` or absent for a creation. `projects` is the whole set the space is
to hold, exactly one of them its default when there is any; a project in
`new_projects` is registered first, from an existing folder, and is one of them.
`key` is optional on a creation, which then derives it from the name (a Russian name by
the Latin letters it sounds by), and on an
edit changes the key only while the space has issued no number. `{"space": …,
"remove": true}` removes a space that holds no work item; its projects stay
registered, with no space.

For edits and removals the window sends `expected_space`, the original
`planning_space_id` and `name` read with `GET /api/planning/space/form?space=KEY&identity=1`.
The form without `identity=1` keeps its original shape. Under the store's write
lock a reused key or a different name returns `space_changed` (409), before
either write. Reopen the space to check its name and projects. When the store
accepted a creation or rename but the registry refused, the next edit uses
the identity and name returned in `space`. Older callers that omit
`expected_space` address the current holder of the key without this check.

A rename omits the project list. Omitting `projects` on an edit keeps the
bindings. Sending `"projects": []` removes them all, including the last one.
For a change that can affect bindings, including removal, the window sends
`expected_registry`. It maps each original member and each registered project
being added to the `space` and `default` it had when the window opened.
An unbound project has `"space": null` and `"default": false`.
A project being registered for the first time has no entry.
In the example, `app` was the only member and `docs` is new.

The server checks this map under the binding reservation before saving.
An unseen addition, removal, move or change of default refuses the save with
`registry_changed` (409). A project elsewhere does not affect the check.
Omitting the map skips this comparison. If the inventory and the published
list disagree, the read reports `unavailable`. A save involving bindings is
refused with `registry` and reason `registry_incomplete`. A rename can still
go through. Reopen the space and check its projects before trying again.
Creating a space, including through `create_planning_space`, or changing its
key also requires a complete reading. A new key cannot inherit project bindings
left by an earlier failure. In this case the window reports `registry` with
reason `key_bound`. Choose a different key or inspect each project's `space`
in `GET /api/planning/projects`. The two files can agree even when a binding still
names a space that no longer exists.

Space creation, the window and `valkama projects bind`, `unbind` and `remove` reserve the bindings
before looking up the space or its projects. They keep that reservation until
the writes or any recovery finish, even for an empty space. Commands that replace
or republish the registry (`import`, `upgrade`, `downgrade`, `rollback` and `apply`)
take the same reservation. The window reports a conflict as `busy`. Plain creation
through HTTP or `create_planning_space` also stops before writing if it cannot
reserve the bindings. Read the current key and membership again before retrying.
Changing a key before the first project is registered leaves the registry absent.

The two writes are ordered by what a failure may leave. A creation or an edit of
the name and the projects commits the store, then writes the registry once; when
the registry refuses, the space stands as saved and the answer's `registry` says
`refused` with its `reason`, so the same save naming the space writes the projects
again. A change of key, or a removal, writes the registry first and commits the store
after it, putting back what that write changed if the commit fails, and only that:
the answer's `code` is then `store_refused`. A project another command changed before
or after that write keeps its change. When that write changed the same project, the
registry is left as it stands rather than overwritten: the store keeps its former
state, and the answer's `code` is `registry_diverged`, its message naming the project
and `valkama projects check`. Run that check and review the bindings before saving
again.

If publication failed and the registry could not restore all its files, the
reason is `registry_restore_failed`. In a successful space response this appears
in `registry.reason`. The space was saved. In a `409 registry` refusal, the
space kept its previous settings. In either case the bindings are uncertain.
Run `valkama projects check`, review the bindings and reopen the space before
making another change.

If the response itself was lost, refresh the list of spaces and check the
key, name and projects before retrying. Before either commits, the registry's changes are
tried, so a missing folder refuses the whole save. The answer is `operation`
(`created`, `edited` or `removed`), the space's record as `GET /api/planning/spaces`
lists it with its `space_ref` (both `null` once removed), and `registry`, whose `status` is `written`, `unchanged` or `refused`.

A refusal changes nothing and carries a `code`: `name_taken`, `key_taken`,
`key_invalid`, `key_underivable` (a name with no Latin or Russian letter), `key_issued`,
`space_not_empty`, `space_missing`, `space_changed`, `not_main_store` (an attached store is
read-only), `invalid_request`, and `registry` with the registry's own `reason`:
`busy` while another command writes it, `key_bound`, `registry_incomplete`, `root_missing`, `root_taken`,
`project_taken`, `project_id_invalid`, `default_leaving` (the default project of a
space that keeps others), `not_registered`, `not_bound`.

The window reads `GET /api/planning/projects`, every registered project with its
`root`, the `space` it is in (`{data_scope_id, space_key}`, or `null`) and whether
it is its space's `default`, beside the registry's `status`; `GET
/api/planning/space/key?name=…`, the key a creation of that name would get, or
`null` with the `refusal`; and `GET /api/planning/space/form?space=KEY`, the space's
`name` and `key`, `key_locked` once a number is issued, its `work_items` and its
`workflow` (`name` and the number of `states`), which without `space` is the
workflow a new space starts with.

### Naming a state

A workflow's states are rows, so their keys belong to the space: the default
workflow keys its active state `dev`, and another workflow may call it something
else. What every workflow shares is the category. Wherever a write names a
state -- the `state` of the `transition` group of `apply_work_item_changes`,
of `create_work_item`, and of their HTTP writes -- it
is read, in this order, as:

1. a `state_id` or a key of the item's workflow;
2. a category (`triage`, `deferred`, `ready`, `active`, `review`, `completed`,
   `blocked`, `cancelled`) that exactly one state of the workflow has.

A key wins over a category, so `review` is the state keyed `review` even in a
workflow that gives the review category to two states. A category that two or
more states share is refused with `invalid_request`, naming their keys:
`category active names 2 states in this workflow: dev, pairing; name one by its
key`. A name that is neither is refused with `invalid_request` listing every
state as `key (category)` and the categories that name a state alone:

```text
this workflow has no state named in_progress; its states are triage (triage),
deferred (deferred), ready (ready), dev (active), review (review), done (completed),
blocked (blocked), cancelled (cancelled); a category names a state when exactly one
state has it: triage, deferred, ready, active, review, completed, blocked, cancelled
```

Both refusals come before any guard and write nothing. Reads keep their two
filters apart: `list_work_items` takes `state` as a key and `category` as a
category. A `state` key that no workflow of the spaces read has is refused the
same way, listing their states, rather than answered with an empty list; a
retired name is refused as [Retired words](#retired-words) says.

### The order of work

The order work is taken in is computed, never set. The key of work puts first
the item that is `urgent`; then one that carries `repeats` (see
[The work model](#the-work-model)); then one already started (`started_at` set), which
includes work the lease sweep handed back; then one whose goal or stage, its
parent, is `in_progress`; then by priority, `high`, `medium`, `low`; then the
older by `created_at`. `claim_ready_work_item` gives the `workable` tasks in
that order, the smaller number first on a tie.

`claim_ready_work_item` and `POST /api/planning/work-item/claim-ready` read the
queue of one space: `space`, else the space of `within`, else the space of the
calling session, the space whose project root holds the session's folder, which
is `session_space` in the answer of `list_planning_spaces`. A call that proved no
session has none, nor does a session whose folder lies under no root of a
project bound to a space, nor any call while the registry cannot be read; the
HTTP write has no session. `within` names a goal or stage, by reference or id,
and keeps the tasks under it at any depth; without `space` it may name one of
any space, and its space is the call's. `label` keeps the tasks that carry that
label themselves, not through a goal or stage over them. `project`, a project
id, keeps the tasks that name that project, as the `project` of a list keeps
them: a task that names no project is kept by none, not even by its space's
default project, and a project of another space keeps the tasks of the call's
space that name it. A label nothing carries and a project nothing names keep
nothing. Each narrows the one queue without reordering it, and together a task
must meet each. Each refusal is `invalid_request` and comes before anything is
written, the release of lapsed leases included:

| Input | Refusal |
| --- | --- |
| `within` names a task | `within names a goal or stage; MAIN-12 is a task` |
| `within` of another space than `space` | `within MAIN-3 is in space MAIN, not OPS` |
| neither `space` nor `within`, and no space of the session | `name a space: no space's project root holds this session's folder; the spaces are MAIN, OPS` |

A task of any space is claimed by number with `claim_work_item`, whatever the
queue a session reads.

Where the owner hands out work by hand, the space's setting `queue` is `off`, and
`claim_ready_work_item` and its HTTP write are refused with `queue_off` (409):
`the owner hands out work in MAIN by hand: take the item they named with
claim_work_item`, the space being the one whose queue the call reads. The refusal
writes nothing, the release of lapsed leases included. Nothing under a goal or
stage whose cancel waits for the owner or for the sessions it asked is given
(`ancestor_cancelling`). An agent's claim of an item the owner is asked whether
to do (a question of purpose `goal`, `task` or `triage`) or to take up again
(`return`), or of an item with no basis under a goal or stage so asked, is
refused with `acceptance_question`, as is its move of that item anywhere but a
cancelled state, and `force` does not carry it. A person's claim or move takes
the item and ends the question `withdrawn` and the write waiting on it `dropped`.
Nothing under a goal or stage that
[waits for the owner's word to start](#a-goal-that-waits-for-the-owners-word) is
given either, and an agent's claim there is refused with `start_on_word`.

Every read of many items stands on one total order: the state's place in its
workflow, the key of work, the space's key, the number. `list_work_items` and its
pages, `GET /api/planning/work-items`, the board's `GET /api/planning`, the
graph built from it, the exact read of a space and the members of a chain all
take it, given and not given rows alike; a goal or stage takes the parts of the
key from its own priority, the earliest start under it and its parent. Without a
space the rows of different spaces interleave, a tie going to the smaller space
key. The key reads stored fields and the tree of items, never the clock or a
lease. A list read with `triage_stack` takes the stack's order instead, which is
total as well.

A row of a list read -- `list_work_items`, its pages, `work_items` of
`GET /api/planning` -- and a chain member carry `queue_order`: the row's 1-based
place in the queue of its own space, 1 for the task `claim_ready_work_item` gives
next unless a lease lapses before the call (the queue releases lapsed leases
first, a read does not), and `null` for every item the queue does not give, whose
`withheld` says why. It is the place at the time of the read, so a row keeps its
place in the list when time passes and only its `queue_order` changes. A single
item's record, its preview, a search and a write's answer carry no
`queue_order`: a place belongs to the list, and any write in the space can change
it.

Nothing places an item by hand. `rank` is retired: the `update` and `transition`
groups of `apply_work_item_changes`, `POST /api/planning/work-item/update`,
`/transition` and the steps of `/apply` refuse it with `invalid_request` before
anything is written, and so does a tool call that carries it as an argument.
The refusal says what [Retired words](#retired-words) lists, after the name of
the group or step it was sent in. An item moved to another state takes the place
the order of work gives it there.

`labels` in the same edit replaces the item's whole set of labels. `labels_add`
and `labels_remove` change the set the item has instead, read under the write
lock, so a caller adds or removes a label without knowing the others. A label
already there is kept once in its place, one the item lacks is ignored, and the
resulting set is held to the same 32 labels as a whole one. `labels` beside
either of them is refused with `invalid_request`, because a replacement and a
change of the set it replaces have no order that is the one the caller meant;
so is a label named in both. `applied.update` names the fields sent, and the
call row's `reason` names `labels` only when the set changed.

An edit of several items shown before it is written goes one item at a time to
`POST /api/planning/work-item/reviewed-field`. Each row names `id`,
`expected_revision` and at least one of `priority`, `labels_add` and `labels_remove`,
which are written together as one revision. The response is the full work item. A row
whose values all stand already keeps its revision. A stale
revision returns `409 revision_conflict` even for a value already present. A
label that would accept a task returns `409 field_changes_state` and rolls back
that row, its priority and its history included. Each successful row is a normal
field edit.

A change of the label set is the one edit the history records. Whichever of the
three fields made it, and through whichever write (the `update` group of
`apply_work_item_changes`, `POST /api/planning/work-item/update` or `/apply`),
the item gains one `labels_changed` event under the call that made
the edit, its author the edit's `author`. An edit that changes the set therefore
answers for its `author` as a comment or a claim does: one over 128 characters,
or holding a carriage return or a NUL, is refused before anything is written,
where an edit of another field still ignores it. Its `detail` is JSON with the
set the item had and the set it has, each in the item's own order:

```json
{"action": "labels_changed", "detail": "{\"from\":[\"bug\",\"triage\"],\"to\":[\"bug\",\"triage\",\"ux\"]}",
 "author": "codex", "at": "2026-11-11T12:00:00Z",
 "identity": {"state": "confirmed", "source": "codex-meta", "session_id": "019a…", "agent_id": null}}
```

An edit that leaves the set as it was writes no event: adding a label the item
has, removing one it lacks, or sending the same labels in another order. Every
other field's edit still writes none. A detail of this event can exceed the 512
characters a caller's detail is held to: a full set of 32 labels of 64
characters before and after is written whole, up to 24,785 characters. A
person's edit of the labels reaches an agent as the edit it is (`from_person`'s
`edited`, naming `labels`), never also as this event. The event exists from
store schema 15 on; see [A build that was already old when it
started](#a-build-that-was-already-old-when-it-started).

Work in `triage` or `deferred` is not accepted and is never given, whatever its
key.

### Labels spelled another way

A label an agent puts is taken as it is, and the answer of `create_work_item` and
`apply_work_item_changes` says in `label_hints` what the space already has near it.
There is one entry for each label the call put on the item, in the call's order:

| Field | Meaning |
| --- | --- |
| `label` | the label the call put |
| `items` | how many other items of the space, open and closed, carry it |
| `new` | `true` when none does; absent otherwise |
| `similar` | up to three labels it is spelled like, each `{label, items}`, the most used first; absent when there are none |

Two labels are alike when they are forms of one word (`hook`, `hooks`; `plan`,
`planning`), when they differ by one letter, or when one is the other cut short
(`perf`, `performance`). Case and separators do not count. Labels whose numbers
differ are not alike. The labels of one call are compared with each other as well.

A label already in use has an entry only when a similar one came in the same call or is
on at least five times as many items, and on ten or more. A label the item already
had, a label with nothing to say of it and a release's label, one holding a
number with a point such as `product-3.0.1`, have none, and `label_hints` is absent when
no label has. The hint refuses nothing, and the HTTP writes answer without it.

### Reading one work item

**Since 3.0.** `get_work_item` reads an item by parts: by default its card, and
any other part by name. Why this broke the earlier read, which answered with the
whole record and took `full`, is in
[ADR 0014](decisions/0014-work-model-breaks-the-planning-schemas.md).

| Argument | Type | What it reads |
| --- | --- | --- |
| `id` | a work item | required: the item |
| `parts` | a part name, or a list of them | those parts, each once in the order named |
| `thread` | integer, at least 1 | one thread |
| `comments_after` | integer, at least 0 | a flat page of comments after that id |
| `events` | integer, 1 to 1000 | that many of the newest history events |
| `section` | a section key, or a list of them | those sections of the description, with their text |

The parts are `card`, `comments`, `events`, `links`, `refs`, `commits`,
`questions`, `mentions`, `sessions`, `images`, `subscribers`, `claim`, `sections`,
`participants` and `confirmation`. Without `parts` and without a mode the read is `["card"]`. A
mode without `parts` reads only the part it cuts: `thread` and
`comments_after` the comments, `events` the events, `section` the sections, and
several modes read each of their parts. Each of these is refused with
`invalid_request`:

| Call | Refusal |
| --- | --- |
| a part no item has | `unknown part 'history'; parts are card, comments, events, links, refs, commits, questions, mentions, sessions, images, subscribers, claim, sections, participants, confirmation` |
| a mode beside a `parts` without its part | `thread reads the comments part: add comments to parts or leave parts out`, and the same for `comments_after`; `events reads the events part: …`; `section reads the sections part: …` |
| `events` outside its bounds | `events must be between 1 and 1000` |
| `thread` with `comments_after` | `thread and comments_after exclude each other` |
| `parts` that is neither a name nor a list of names | `parts must be a part name or a list of them` |
| `section` that is neither a key nor a list of keys | `section must be a section key or a list of them` |
| a key the description does not have | see [Sections of the description](#sections-of-the-description) |
| `full`, the argument 3.0 removed | `get_work_item: unknown argument 'full'; expected 'id' (required), 'parts', …` |

The answer carries `reference` and `revision`, the revision every part was read
at, and beside them the fields of each part named:

| Part | Fields |
| --- | --- |
| `card` | the card's fields below, with `parts` |
| `comments` | `comments`, `comments_total` (every row), `threads_total` (the roots) and `truncated` |
| `events` | `events`, the newest 10 or the newest `events`, oldest first; `events_total` and `events_truncated`, true when some are left out. The flag has its own name because both parts may come in one answer |
| `mentions` | `mentions`, the newest 50, oldest first, and `mentions_total`; see [Mentions](#mentions) |
| `sections` | `sections`, as [Sections of the description](#sections-of-the-description) says |
| `claim` | `claim`, the lease as [Claims are leases](#claims-are-leases) shows it, `null` while nobody holds the item |
| `commits` | `commits`, as [The commits part](#the-commits-part) says |
| `links`, `refs`, `questions`, `sessions`, `images`, `subscribers` | the field of that name, as described below and in [Reading a question](#reading-a-question) |
| `participants` | on a goal or a stage, the field of that name, as [Participants](#participants) shows it; a task has no such part, and naming it is refused with `unknown part 'participants'; a task's parts are card, comments, …` |
| `confirmation` | on a goal or stage awaiting confirmation, the field of that name, as [Completing a goal or stage](#completing-a-goal-or-stage) shows it; on any other item the answer has no such field |

#### The card

The card is how an agent meets an item: `get_work_item` without `parts`, a write
with `verbose: true` and the `work_item` of `claim_ready_work_item` answer with
it. It carries, in this order:

| Field | What it holds |
| --- | --- |
| `reference`, `title`, `kind`, `priority` | as [The work model](#the-work-model) names them |
| `state` | `key`, `name` and `category`; `null` for an accepted open goal or stage. `open` says whether the work is over |
| `open`, `container_state`, `acceptance`, `started_at`, `waits_for`, `awaited`, `blocked_reason`, `wait_outcomes`, `blocked_before`, `workable`, `withheld`, `left_with_summary` | as [The work model](#the-work-model) says |
| `returned_from_review` | only on work the owner returned from review, until it enters review again or closes: `request_id`, `at`, `reason` (the owner's words, `cut: true` past 1500 characters) and `line_remarks` (how many remarks on lines came with it, only when there are any). The steps and the summary are from before the return |
| `projects` | the projects the item changes, each with its `project_id`, `display_name` and `source`, as [The projects an item changes](#the-projects-an-item-changes) says |
| `claim_ref`, `claim_state`, `last_claim_ref`, `lapsed_claim`, `closed_at` | who holds it and how the lease stands; who held it last; whose claim the sweep released, as [Claims are leases](#claims-are-leases) says; and when it closed, when it last entered its finished state as [A close ends the claims](#a-close-ends-the-claims) says, `null` while it is open |
| `work` | on a task at work, whether anybody works on it and what it waits for, as [Who works on a task](#who-works-on-a-task) says |
| `unmerged_work` | on an open task nobody holds, the commits [an earlier holder left](#work-an-earlier-holder-left) off the main branch, only when there are any |
| `labels`, `source`, `revision`, `created_at`, `updated_at` | as in the full record |
| `url` | the item's [address](#the-address-of-a-work-item) |
| `parent` | the parent's reference, or `null` |
| `description` | the whole text |
| `checklist` | each step as `id`, `text` and `done`, plus `claimed_by` and `done_by` only when they are set, and `by_previous_holder: true` only when a lapsed holder ticked it |
| `summary` | the closing summary, only when there is one |
| `parts` | every other part the item has, with its size |

The card leaves out what its reference and parts stand for: `work_item_id`,
`planning_space_id`, `number`, `parent_id`, `summary_comment_id`,
`comment_count`, the `state_id` and `is_terminal` of the state, the lease (the
`claim` part) and every list of the history. A write's answer keeps, beside the
card, what the write itself reports, such as `applied`, `started`, `requeued`,
`released`, `merged`, `similar`, `label_hints`, `warnings`, `overridden`, `from_person` and the
`unreported_*` fields of a close.

`parts` names each other part with what it holds, and leaves out a part with
nothing in it:

| Part | Its entry |
| --- | --- |
| `comments` | `count`, `threads` (the roots) and `chars`, the length of every body and report |
| `events` | `count` and `chars`, the length of every `detail` |
| `questions` | `count`, the questions to the owner and the [lists](#a-list-on-a-comment); `open`, the questions that wait for an answer; `lists_open`, the open lists, which nobody waits for; and `addressed_open`, the open requests asked of agent sessions. It stands while any of them is above 0 |
| `sections` | `count`, and only for a description longer than 2,000 characters; a shorter one is cheaper to read whole |
| `claim` | `count`, 1 while somebody holds the item |
| `commits` | `count`, the commits attached now |
| `links`, `refs`, `mentions`, `sessions`, `images`, `subscribers`, `participants` | `count` |

```json
{"reference": "MAIN-12", "revision": 14, "title": "Widen the check", "kind": "task",
 "priority": "medium", "state": {"key": "dev", "name": "Dev", "category": "active"},
 "open": true, "container_state": null,
 "acceptance": {"basis": "assignment", "at": "2026-11-06T10:00:00Z"},
 "started_at": "2026-11-06T10:00:00Z", "waits_for": [], "workable": false,
 "claim_ref": "claude (session 019a…)", "claim_state": "live", "last_claim_ref": null,
 "closed_at": null, "labels": ["hooks"], "source": "",
 "created_at": "2026-11-06T09:58:00Z", "updated_at": "2026-11-06T11:20:00Z",
 "url": "http://127.0.0.1:8642/open/MAIN-12", "parent": "MAIN-3", "description": "…",
 "checklist": [{"id": "…", "text": "Inventory", "done": true, "done_by": "claude (session 019a…)"},
               {"id": "…", "text": "Tests", "done": false}],
 "parts": {"comments": {"count": 9, "threads": 4, "chars": 5210},
           "events": {"count": 22, "chars": 1830}, "refs": {"count": 3},
           "sessions": {"count": 2}, "claim": {"count": 1}}}
```

#### The comments part

Comments form [threads](#threads). The comments part offers three modes.

| Mode | `comments` holds |
| --- | --- |
| none | the 5 threads with the latest activity -- a thread's activity is the greatest id in it -- oldest first; each root carries `replies` and `last_reply`. `truncated` says older threads are left out |
| `thread: <id>` | that thread: its root and every reply, oldest first. The id of a reply reads the thread of its root. The replies under a question are read with `get_work_item_request` |
| `comments_after: <id>` | at most 50 rows with a greater id, roots and replies alike, including replies under questions, flat and oldest first; `truncated` says more follow, and the next page starts after the last id read. `0` reads from the first |

A reply to an old thread moves that thread up in the read without a mode, so
news is not lost behind five newer roots. Comment ids run across items, so the
id `comments_after` names need not belong to this item: a reader that keeps the
id of the last comment it read takes only what came since.

`replies` counts the thread's replies. `last_reply` is the newest of them, or
`null` with none:

```json
{"id": 57, "author": "user", "by_person": true, "at": "2026-11-03T10:12:00.000000Z",
 "body": "Agreed, take the second option."}
```

Its `body` is cut at 500 characters, and a cut one carries `clipped: true`.

#### The sessions part

`sessions` lists the agent sessions whose confirmed calls wrote to the item, in
the order each first wrote there.

```json
{"session_id": "019a…", "client": "codex", "identity_source": "codex-meta",
 "first_at": "2026-10-31T09:00:00.120Z", "last_at": "2026-10-31T09:40:12.004Z", "writes": 4}
```

Only a `confirmed` call with a session counts, so an unconfirmed call, a browser
write and a write Valkama makes itself are not listed. `client` and
`identity_source` are those of the session's latest call there, and `writes`
counts its calls. A call is counted on the item it acted on first: a link counts
for its source item, not its target. Because Valkama records this itself, a
caller does not attach its own session id as a ref.

#### The commits part

**Since 3.0.** `commits` lists the commits attached to the item now, the newest
attachment first. Valkama attaches the commits a session makes; a caller
attaches one by hand with the `commits` group of
[Several changes in one call](#several-changes-in-one-call). A commit a rewrite
replaced is not listed: its attachments moved to the commit that replaced it. One
the repository went back to is listed again once a later commit stands on it or it
is attached by hand.
`delete_work_item` takes the item's attachments with it, and the commits stay.

```json
{"repository": "valkama", "display_name": "Valkama", "hash": "3f2a9c1…",
 "subject": "fix(hooks): read the record once", "committed_at": "2026-11-20T10:31:02+03:00",
 "session": "019a…", "agent": null, "attached_by": "server", "label": ""}
```

| Field | What it holds |
| --- | --- |
| `repository` | the registered project's id; `null` for a commit whose repository is not known |
| `display_name` | the project's name in the registry, read when the item is; `null` while the registry does not record the project, and beside a `null` `repository` |
| `hash` | the whole hash, in lower case |
| `subject`, `committed_at` | the commit's subject and committer time; `""` and `null` for a commit attached by its whole hash on a machine without the project's root |
| `session`, `agent` | the session and agent that made it; `null` for a commit no session reported |
| `attached_by` | `server` (Valkama, from the session's work), `manual` (a caller or a person) or `migrated` |
| `label` | the words the attachment was given, `""` without them |

#### Sections of the description

**Since 3.0.** A card carries its description whole; an agent that wants to
refresh one piece of a long one reads that piece by its key.

- A line that starts in its first column with one to six `#` and a space, and
  carries text, outside a fenced code block (```` ``` ```` or `~~~`), is a
  heading. Its section is the exact span of the description from that line to
  the next heading of the same or a higher level, blank lines included, so it
  holds its subsections. The text before the first heading is the section
  `(start)`, of level 0, and exists only when that text is not empty.
- A description without a heading is divided into paragraphs: the text between
  blank lines outside a fenced block, without its last line break.
- A heading's key is its text without the opening `#` marks and any closing run
  of `#`, with its spaces run together. A paragraph's key is `p` and the first 8 hex
  digits of the SHA-256 of its text with the spaces run together. A key repeated
  in one description takes ` (2)`, ` (3)` in order, and so does a heading that
  reads `(start)`. Keys compare without case.
- Nothing is stored: each read derives the keys from the text. A heading's key
  changes only when that heading is renamed or headings of the same text are
  reordered; a paragraph's only with its own text. The answer carries
  `revision`, so a reader sees whether the item changed.

`parts: ["sections"]` lists them: `[{key, level, chars}]` for a description
with headings, `[{key, chars, starts}]` for one of paragraphs, `starts` being the
paragraph with its spaces run together, cut at 60 characters with no ellipsis.
`section` with a key or a list of keys answers with those sections and their
text, `[{key, level, chars, text}]` (no `level` for a paragraph), in the
description's order; a key named twice is read once.

```json
{"reference": "MAIN-12", "revision": 14,
 "sections": [{"key": "Steps", "level": 2, "chars": 1012, "text": "## Steps\n\n…\n\n"}]}
```

A key the description does not have, a stale one included, is refused with
`invalid_request` rather than answered with another text:
`unknown section 'Nope'; sections are Goal, Steps, Notes`. The refusal names at
most 20 keys in order and counts the rest as `and N more`; a description with
no section says `sections are none`.

#### The full record over HTTP

The HTTP read `GET /api/planning/work-item` takes the same parts: `parts` as a
comma-separated list of part names, and `section`, which may repeat because a
heading may hold a comma. With either it answers with what the tool answers,
inside `work_item`, and reads `thread`, `comments_after` and
`events` as the tool's modes. Without either it answers with the item's full
record, as before 3.0, and the parameters below are the cuts of that record.

The full record carries every current field of the item -- state, checklist,
links, refs, commits, summary, the lease as `claim`, its followers as `subscribers` --
with every comment and every history event, oldest first, and `mentions` with
`mentions_total`, the texts on other items that named this one (see
[Mentions](#mentions)). A cut adds `comments_total`, `threads_total`,
`events_total` and `history_truncated`, true when fewer
threads, rows or events are shown than exist.

The full record carries no `sessions` and no `images`. It takes these cuts as
opt-in parameters:
`comments` and `events` (non-negative integers, each keeping that many of the
newest entries), `comments_after` and `sessions=true`. With both `comments` and
`comments_after` it keeps that many of the newest comments after the id. A count
that is not a non-negative integer
and a `sessions` other than `true` or `false` are refused with
`invalid_request`; an unknown item is `not_found` (404).

**Since 2.5.** The HTTP read stays flat: comments are rows in id order, each
with its `reply_to` and `reply_to_request`, and a reader groups them into
threads itself. Neither it nor the card's read through the exact space scope
(`GET /api/modules/planning/work-item`) caps how many comments or events it
returns: the web interface draws an item from the whole record, however long its
discussion and history are, and a client must not refuse a record for its length.
Without `parts` the same read takes the comment modes as cuts of the full record:
`comments_after`, `thread=<id>`, and `threads=<count>` for that many threads with
the latest activity.

**Since 2.5.** The card's read through the exact space scope also takes
`brief=true`, which answers in the same envelope with the brief record a space's
list carries instead of the full one: state, title, holder, steps and dates,
with `comment_count` in place of the comments and no history, links, refs or
agents. Its size does not grow with the item's history, and it is what a
preview of a reference such as `MAIN-12` reads. Any other value of `brief` is
refused with 400; an unknown item is 404 and a space that is not there is 409,
as for the full read.

**Since 3.0.** Both forms of that read carry `parent` beside `parent_id`: the
reference of the goal or stage the item stands under, `"MAIN-3"`, or `null` for
an item under none, as an agent's card names it. The read takes a reference and
no id, so this is how a reader of one item reads the item over it, as the
question about a task in a goal reads the goal it shows. The rows of a space's
read, `work_items` of `GET /api/planning`, carry it too, read for all of them at
once: another space's item there stands under a parent in its own space, which
that read does not hold. A write's answer and the rows of `list_work_items` do not
carry it.

### Commits on no card

**Since 3.0.** A commit a session made that no item holds waits on a list until
someone attaches it: the hook answer names it to the agent, and the interface
shows the list to the person. A commit is on it while it has a session, no item
holds it, and no rewrite replaced it. A commit migrated from a ref or attached by
hand never has a session, so it is never on the list; a session's commit
detached from its last item is on it again.

`GET /api/planning/commits/unattached` reads it by one scope:

- `space=<key>` — the commits of the projects the registry binds to the space,
  its default project among them;
- `project=<id>` — the commits of one registered project, bound to a space or
  not;
- neither — every commit of the store on no card, whatever its project. The
  registry gives only the names here, and when it cannot be read every
  `display_name` is `null`.

```json
{"total": 2,
 "items": [{"repository": "valkama", "display_name": "Valkama", "hash": "3f2a9c1…",
            "subject": "fix(hooks): read the record once",
            "committed_at": "2026-11-20T10:31:02+03:00", "session": "019a…",
            "agent": null, "client": "claude", "reported_at": "2026-11-20T07:31:04.120Z"}]}
```

`items` is newest first, by the committer time, with its offset as Git gives it;
`reported_at` is when Valkama learned of the commit. `repository`, `display_name`,
`hash`, `subject`, `committed_at`, `session` and `agent` mean what they mean in
[the commits part](#the-commits-part); `client` is `claude` or `codex`, the
client whose hook reported it.

- `since=<time>`, an ISO time with its offset or `Z`, keeps the commits made at
  that time or later.
- `limit` is how many items the answer lists: 100 when it is left out, 0 to 500.
- `total` counts every commit the scope and `since` keep, however many `limit`
  lists.

Each refusal is `invalid_request` (400): both scopes
(`[commit] the commits on no card are read by a space or by a project, not both`),
a project the registry does not record
(`[commit] <id> is not a registered project: <ids>`), a space the store does not
have (`no planning space named <key>`), a registry that cannot be read for a
space or a project, a `since` without its offset or that is no time, and a
`limit` above 500 or below 0.

`POST /api/planning/work-item/commit` attaches one of them, or with
`"remove": true` detaches a commit, as one entry of the `commits` group of
[Several changes in one call](#several-changes-in-one-call) does, and is
refused as that entry is, by the same `[commit]` texts:

```json
{"reference": "MAIN-12", "repository": "valkama", "hash": "3f2a9c1"}
```

It takes no other field. Written from the interface, it is the person's write:
the attachment is `manual`, and it and its `commit_attached` or
`commit_detached` event are signed by the person. The answer names the item and
the revision it is at, the commit as the item's record lists it (as it is
attached now, or once detached as it was; `null` for a commit a rewrite
replaced, which the record does not list) and whether the write changed
anything; attaching a commit the item holds already changes nothing.

```json
{"reference": "MAIN-12", "revision": 7,
 "commit": {"repository": "valkama", "display_name": "Valkama", "hash": "3f2a9c1…",
            "subject": "fix(hooks): read the record once",
            "committed_at": "2026-11-20T10:31:02+03:00", "session": "019a…",
            "agent": null, "attached_by": "manual", "label": ""},
 "changed": true}
```

### Closed work not on the main branch, and open work that is

An item closes on its steps and its summary, and a close does not ask where its commits
are. This read names the items completed more than a day ago with at least one attached
commit that has not reached the main branch of its repository. A cancelled item is never
on it, and an item leaves it once its code is there.

`GET /api/planning/commits/unlanded` reads it by one scope:

- `space=<key>`: the items the space's board holds;
- `space=<key>&project=<id>`: those of them that name the project;
- neither: every item of the store.

```json
{"total": 1,
 "recent": 1,
 "unchecked": [{"reason": "gone", "items": 2}],
 "items": [{"reference": "MAIN-12", "title": "Read the record once",
            "closed_at": "2026-11-20T07:31:04.120Z",
            "commits": [{"repository": "valkama", "display_name": "Valkama",
                         "hash": "3f2a9c1…", "subject": "fix(hooks): read the record once",
                         "main": "main", "branches": ["fix-hooks"],
                         "branches_total": 1}]}],
 "still_open": {"total": 1,
  "items": [{"reference": "MAIN-9", "title": "Name the reader",
             "touched_at": "2026-11-12T07:31:04.120Z",
             "commits": [{"repository": "valkama", "display_name": "Valkama",
                          "hash": "9b1c4d2…", "subject": "feat: name the reader",
                          "main": "main"}]}]}}
```

`items` is ordered by `closed_at`, the last closed first, and lists at most `limit` of
them: 100 when it is left out, 0 to 500. `total` counts them all, and `recent` those closed in
the last 30 days, which stand first in `items`. `commits` holds only
the commits that did not arrive. `branches` names at most five of the branches that
hold each, the one with the fewest commits of its own first, and is empty for a commit on
no branch; `branches_total` counts them all.

`main` is the branch the repository's `origin` names as its default. Where `origin`
names none, it is `main`, `master` or `trunk` when the repository has exactly one of them. A
commit has arrived when that branch, here or as it was last fetched, holds

- the commit itself;
- another commit with the same change (`git patch-id --stable`), as a cherry-pick or a
  rebase leaves;
- one commit with everything the side branch adds, as a squash leaves;
- for a commit on no branch, another version of it: a commit with the same author and
  author time that changes one of the same files. A rebase, a cherry-pick and an amend
  keep the author and the time while a solved conflict or an edit changes the content;
- at least three quarters of the lines it adds, added to the same files after the commit
  it stands on, as an integration that joins several works in one commit leaves them.
  Lines of fewer than eight characters without white space do not count, and a commit whose
  lines hold under thirty characters is not judged so.

A commit that shares only its subject with one there stays on the list. The files that
`.gitattributes` marks `linguist-generated` are not work: their lines do not count, and a
commit of them alone is a `no_change`.

`unchecked` counts, by reason, the items not on the list that have a commit nothing
could be said of. An item with two reasons counts under both:

| `reason` | The commit |
|---|---|
| `gone` | is no longer in its repository, or, recorded with no repository, is in none that is registered |
| `no_repository` | belongs to a project that has no repository on this machine |
| `no_main_branch` | is in a repository that names no main branch |
| `unreadable` | is in a repository Git could not read |
| `no_change` | is a merge, an empty commit or a commit of generated files alone, and the item has no other to compare |

`still_open` is the other way round: tasks in triage, ready or at work whose every attached
commit has arrived, with no step left undone, no open question to the owner and no open item
that blocks them, which nobody has touched for three days. `touched_at` says since when,
the longest first, and `limit` holds for this list too. A task with a commit that could not
be compared is not on it. The read closes nothing: code on the main branch does not say the
work is finished.

The first read ever goes through each repository's history and can take most of a minute. What
it learned stays in a file beside the store, `<store>.landed`, so later reads, those of the
next process among them, take in only what is new. The listener on the owner's port makes this
read itself five seconds after it starts and every ten minutes. Losing the file costs one slow
read. `GET /api/planning/volumes` does not wait for this read and does not carry the number.

A refusal is `invalid_request` (400): a `project` without its `space`, a space the store
does not have, a registry that cannot be read, and a `limit` above 500 or below 0.

### The net at a close

**Since 3.0.** A commit no hook reported -- one a person made, a client without a
session, a session whose hook is off, or `git am` and a commit inside
`rebase -i`, which fire no commit hook -- reaches no item on its own. So an
agent's transition into a `review` or `completed` state names the commits made
in the card's repositories since the card was taken, and attaches none of them:
the agent attaches the ones that belong with the `commits` group of
[Several changes in one call](#several-changes-in-one-call).

The window opens where the work began, read in the same write before the
transition ends the claim, by the first of these that holds:

1. the item is claimed: when the call that claimed it arrived;
2. it is not, and the caller's holder holds one of its steps: the newest claim or
   takeover of that step by a call of the caller's session, the earliest of them
   when it holds several;
3. neither: the newest claim or takeover of the item by a call of the closing
   session, as for a close from review, whose entry ended the claim;
4. none of these: there is no window, and the answer says nothing of commits.

Once the transition has committed, the records the commit hook left that no
client hook has taken yet -- the closing session's and those of a commit in the
card's projects -- are taken first, in a transaction of their own and in the
order they were written across every session, so a commit a hook did report is
known before anything is named. Then Git is asked, outside any
transaction and for at most 5 seconds, in each root of the card's projects that
is on this machine with a repository of its own:
`git log --branches --tags HEAD --since=<window>`. Of what it lists, a commit is
named when its committer address is the one Git commits with in that root
(`git var GIT_COMMITTER_IDENT`, the environment and then the configuration) and
the store does not hold it for that project. `refs/stash`, a remote's branches
and the notes are not read, and a commit somebody else committed into a local
branch, such as one a pull brought, has another address. A commit of the same
address from another machine, pulled into a local branch while the work was
held, is named too; the agent leaves it. So is the copy a rebase in the window
makes of a commit Valkama did not know: its committer time falls in the window,
and its address is the session's own.

Only an agent's close runs the net. A person's transition in the interface
does not, and its HTTP answer carries none of these fields: the line speaks to
an agent and offers the `commits` group, which a person does not have. The
answer of the agent's transition -- the acknowledgement and the `verbose` card
of `apply_work_item_changes` -- carries each field only when it is not empty:

| Field | Holds |
| --- | --- |
| `unreported_commits` | up to 20 commits, newest first, each `{repository, hash, subject, committed_at}` as [the commits part](#the-commits-part) means them |
| `unreported_total` | how many there are, when there are more than the 20 listed |
| `unreported_unread` | the ids of the projects whose root did not answer: the transition stands all the same |

A line among the answer's `warnings` names them to the agent: "These commits in
the card's repositories were made since the card was taken and no hook reported
them: valkama 3f2a9c1d0, valkama 7b1e2a9c4 and 3 more. Attach the ones that
belong here with the commits group." The card was taken when the window above
began: by its claim, by a step's claim or by the session's last claim of it.

```json
{"reference": "MAIN-12", "state": {"key": "review", "name": "Review", "is_terminal": false},
 "applied": {"transition": {"state": "review", "released": "codex (session 019a…)"}},
 "unreported_commits": [{"repository": "valkama", "hash": "3f2a9c1d0…",
                         "subject": "docs: note the limit",
                         "committed_at": "2026-11-20T10:31:02+03:00"}]}
```

### Reading attached memory

`GET /api/memory/record?work_item_id=<uuid>&id=<id>` reads one attached memory or lesson
on demand. A link in prose cannot authorize this request. The primary store must still
contain the exact item and attachment when the response is returned. The private response
has `interface_version: "valkama-memory-api"`, `work_item_id`, `id`, plain `text` and
`truncated`. The caller displays at most 10,000 characters, with a notice when truncated.
Keep the response out of caches, browser history and logs. A missing record, a disconnected
provider or an unavailable read carries a local error code. See the
[provider boundary](decisions/0009-agent-hub-integration-and-interface-boundaries.md)
for the scope, limits and filtering of this read.

### Pictures on an item

A picture pasted into an item's text in the web
interface is kept for that item, and the text names it as
`![name](</api/images/<sha256>>)`. The `images` part of `get_work_item` lists every
picture the item keeps, oldest first:

```json
{"sha256": "9f86d0…", "media_type": "image/png", "size": 48213,
 "created_at": "2026-11-09T10:12:00.000000Z", "path": "/api/images/9f86d0…"}
```

`read_work_item_image` takes the item's `id` and the picture's `sha256` and answers
with two content blocks: `{"type": "image", "data": <base64>, "mimeType": <type>}`
and a text block with `sha256`, `media_type` and `size`. A hash the item does not
keep is `not_found`, even when another item keeps it. `media_type` is one of
`image/png`, `image/jpeg`, `image/webp` and `image/gif`, decided by the file's first
bytes, and a picture is at most 10 MB. The full record of the HTTP read does not
carry `images`; an HTTP read that names the part does.

Reading a picture hands its bytes to the agent's client, which passes them to its
model provider with the rest of the conversation: a screenshot leaves the machine
the moment an agent reads it. The `images` part lists only what each picture is, so
an agent calls `read_work_item_image` only when its task needs what the picture
shows.

Deleting an item deletes every picture no other item keeps; a merge carries the
pictures of the merged item to the survivor.

### Threads

**Since 2.5.** A comment is either a root or a reply. A root has no parent; a
reply has exactly one, the comment or the question it answers. Comments,
reports and questions can be roots. A thread is one level deep: a reply to a
reply is not refused, it is placed under the root of the reply it named, and the
answer says which root that was. A reply lives on the same item as its root,
carries no `checklist_item_id` (the root carries the step), and a report is
never a reply. The store enforces the same shape, so no writer can break it.

Every read includes these fields on each comment.

| Key | Meaning |
| --- | --- |
| `reply_to` | the id of the comment this one replies to, or `null` |
| `reply_to_request` | the `request_id` of the question this one replies to, or `null` |
| `by_person` | `true` when the call that wrote it came through the interface, `false` for any other call, `null` when the row has no call: one older than call identity, or written by a launch |

A root comment

```json
{"id": 41, "kind": "comment", "author": "codex", "by_person": false,
 "body": "The export leaves out step claims.", "at": "2026-11-03T09:00:00.000000Z",
 "report": null, "checklist_item_id": null, "checklist_item_text": null,
 "reply_to": null, "reply_to_request": null}
```

A reply to it, and a reply under a question:

```json
{"id": 44, "kind": "comment", "author": "user", "by_person": true,
 "body": "Only the claims, the steps are there.", "at": "2026-11-03T09:20:00.000000Z",
 "report": null, "checklist_item_id": null, "checklist_item_text": null,
 "reply_to": 41, "reply_to_request": null}
{"id": 45, "kind": "comment", "author": "codex", "by_person": false,
 "body": "Does the second option include the docs?", "at": "2026-11-03T09:25:00.000000Z",
 "report": null, "checklist_item_id": null, "checklist_item_text": null,
 "reply_to": null, "reply_to_request": "7d1c2a9e-3f4b-4c5d-8e6f-0a1b2c3d4e5f"}
```

**Writing a reply.** The `comment` group of `apply_work_item_changes`, each
entry of its `comments`, and the HTTP write `POST /api/planning/work-item/comment`
take two optional fields, `reply_to` (a comment id) and `reply_to_request` (a
question's `request_id`); naming both is refused with `invalid_request`, and so
is a parent on another item. The answer adds the root the reply landed under, in
`applied.comment` for the batch, and both keys are `null` for a new root; the
HTTP write answers:

```json
{"work_item": "MAIN-12", "comment_count": 9, "comment_id": 46,
 "reply_to": 41, "reply_to_request": null}
```

A report takes no parent. A reply, like a comment, writes no history
event and changes no revision.

**Breaking change with schema 35.** A separate compatibility exception retires
the status of a discussion. It covers only the former `unresolved` read mode,
its `unresolved` and `unresolved_total` counts, the comment field `resolution`,
the `resolutions` write group and its result, the HTTP route
`POST /api/planning/work-item/comment/resolve`, and the `thread_resolved` and
`thread_reopened` notices. Remove these inputs from calls. A batch that still
names the group fails as a whole. Use `parts: ["comments"]` for the discussion
and `thread` for a whole thread. The transport and handshake stay the same.

History still includes every decision as `comment_resolved` with the detail
`<comment id>: <decision>` (just the id for an empty decision), and every
`comment_reopened` with the id. Read `parts: ["events"]` to see who made each
decision and when, including decisions since replaced or withdrawn.

### A comment that waits for a reply

**Since 2.6.** An agent that is about to end its turn to wait for another agent
asks with `awaits_reply: true` on the comment that asks: the batch's `comment`
and each entry of `comments`, and the HTTP write of a comment take it, on a
root or a reply, beside `mentions` too. Anything but a boolean is refused with
`invalid_request`. A comment that only informs does not set it.

A comment that waits says so in every read, with whether it has been answered:

```json
{"id": 41, "kind": "comment", "author": "codex", "by_person": false,
 "body": "Which parser does the export use?", "reply_to": null,
 "reply_to_request": null, "awaits_reply": true, "answered": false, …}
```

`answered` turns true with the first later reply in the same thread written by a
person, or by a confirmed session other than the one whose call wrote the comment;
a reply from the asker's own session, its subagents included, is not an answer.
A decision recorded before schema 35 can end a wait without an answer. When
that decision still applied, the earlier request carries `wait_ended: true`
alongside `awaits_reply: true` and `answered: false`. A later request in the same
thread can still wait. Comments that ask for nothing carry none of these keys.
The flag writes no event and changes no revision. What it makes the client hooks do, wake
the holders of the item and of the items named in `mentions` and then the asker
with the answer, each once, is in the
[hook contract](hook-contract.md#when-another-sessions-news-wakes).

### The address of a work item

`GET /open/<reference>` opens one work item in the web UI, so that an agent can
hand a person a link built from nothing but a number. A client does not turn a
bare number into a link, and the address of a card itself cannot be written from a
number: it names the store and the space.

The reference is read as a search reads one, so `main-12` is `MAIN-12`, and its
prefix names the space. The route is a loopback address under the same `Host` rule
as every other, and it answers:

| The address | Answer |
| --- | --- |
| names an item, followed by a person, with the desktop app installed | `200` and a small page, after starting the app on the card; see below |
| names an item, in any other case | `302` to `/modules/planning/space/<data_scope_id>/<KEY>?entity=<entity>`, the route the card has when it is opened any other way, with `Cache-Control: no-store` |
| is exactly `/open/questions` | as for an item, but the panel of open questions in place of a card; see [The panel of open questions](#the-panel-of-open-questions) |
| names anything else | the app page with `404`, which says what is wrong and offers the next step |
| reaches a store or a project registry that cannot be read | the app page with `503`, which offers another try |

The redirect is the card's own route, so the address bar, Reload and Back behave
as they do after any other navigation. Nothing the address says reaches the
redirect but a reference the grammar accepted and a store confirmed, and the
surface checks the result against the one shape a card route has: `/open//evil`,
`/open/https:%2F%2Fevil` and the like get the app page, never a `Location`. Primary
and attached stores can each keep a space with one key; the primary answers first.
Every space has a card route, whether or not a project is bound to it. The shell
also opens on the project route a card had before 3.0,
`/modules/planning/project/<project>`, so a kept bookmark lands in the app rather
than on an error; what it shows there is the shell's to say.

The page reads why from `GET /api/modules/planning/search`, whose coverage names
each source it read and each it could not: a number nobody filed, a key no store
here holds, and a store that did not answer read differently, and an item is never
called missing while a store that may hold it stayed silent.

An agent client's chat keeps a link only for ordinary schemes and opens it in the
default browser, so a link always arrives through a browser tab, and a scheme of the
product's own would not survive the chat. On Windows the listener therefore hands the
card to the desktop app itself when all of these hold:

- the request is a navigation started outside any page: exactly one each of
  `Sec-Fetch-Site: none`, `Sec-Fetch-Dest: document` and `Sec-Fetch-Mode: navigate`,
  and neither `Sec-Purpose` nor `Purpose`, which mark a prerender of an address still
  being typed. An address opened from another application, typed or bookmarked is
  such a navigation. Nothing a page does is. A redirect keeps those values, so a
  foreign address opened from outside the browser and sent on here does start the app:
  on the card it names, with nothing written and any draft asked about first;
- the query does not say `in=browser`;
- the program the per-user `valkama:` link registration names exists, in a folder
  directly under `%LOCALAPPDATA%\Programs`, where the desktop installer puts it;
- the listener is on the port `VALKAMA_PORT` names, or the default. A second
  `serve --port` keeps its links to itself, because an open window belongs to the
  expected listener and would look the card up in the wrong store.

The app starts detached, with `--open-path=<card route>`, its own directory as working
directory, `VALKAMA_PORT` set to this listener's port and no `ELECTRON_RUN_AS_NODE`. It
takes the argument at first start and on a second launch, ignores any other shape, and
raises its window. A window already showing a current page hands the route to it over
the preload bridge and its router moves, so nothing reloads and a draft is asked about
as on any other departure; a page older than the app gets a load, which its own
`beforeunload` refuses while it holds a draft. The listener returns a `no-store` page
when it starts the app. It reports the request and keeps a link to
`/open/<reference>?in=browser` available if the app cannot show the card. The page
replaces its address with that link, so a reload or a restored session shows the
card in the browser.

If the app cannot be started the answer is the `302`. A child that starts and then
fails is not seen, and a Desktop build older than the listener opens without moving to
the card.

A work item's card in an MCP answer (`get_work_item`, a `verbose` write,
`claim_ready_work_item`) and every write acknowledgement carry the address as
`url`:

```json
{"reference": "MAIN-12", "url": "http://127.0.0.1:8642/open/MAIN-12", "revision": 3}
```

It is an addition: the rows of `list_work_items` and `search_work_items`, the tool
schemas and the HTTP records have no `url`. The port is `VALKAMA_PORT`, the variable
the desktop app already reads, and otherwise the default `serve` listens on, and it
is built in one place. An MCP process cannot ask a listener, so a `serve --port`
started by hand on another port is not seen unless `VALKAMA_PORT` says so too.

The server's instructions tell an agent to write a number as a markdown link to
this address in a message to the owner, except in Claude Code, where Valkama's
display hook shows a plain number as that link, and not in a Valkama comment or
description, where the UI links numbers by itself. Those instructions stay under
4096 characters, the point where Claude Code 2.1.314 cuts them.

The address needs a listener. While nothing listens on the port, following it ends
in the browser's own connection error. On Windows `launcher autostart enable` keeps
a listener on the port from login, which loads the server when the first address is
followed ([`SERVICE.md`](../SERVICE.md#holding-the-port-from-login)).

### The panel of open questions

`/open/questions` is reserved. A reference always ends in `-<number>`, so no item can
be spelled this way, and only this exact lowercase word is reserved: `/open/QUESTIONS`
gets the app page with `404`. It reads no store. Its route is
`/modules/planning/global?panel=questions`, and it reaches the desktop app and the
browser under the same conditions as a card.

`panel=questions` is an order to the page, not part of a route. The panel is the page's
«Needs my answer» section: the page opens it and puts the section's own address,
`/modules/requests/global`, in place of the order, so a reload stays there. A window
already showing a current page opens the section in its one tab, as it was left, and
keeps the other tabs with their drafts.

The panel holds the questions that wait for a person. A
[list on a comment](#a-list-on-a-comment) waits for nobody, so the panel neither
shows nor counts one, and a request asked of an agent session, such as one of
purpose `consent`, is that session's to answer and not shown there.

The panel reads `GET /api/modules/planning/requests` page by page: `limit` (1 to
200, 100 by default) and `offset` cut one page from every source read whole and
sorted, `total` counts them all, and `has_more` says another page follows. It
reads on while `has_more` holds, so it shows the whole list; a page that brings
nothing new ends the read early, the list having changed under it, and then the
panel says that some questions may be missing. A question with a purpose shows
its own form: `review`, `confirm`, `return`, `goal`, `task`, `cancel`,
`condition` and `triage`, each answered once, by the owner, and carried out in
the same write ([Writes that wait for the owner](#writes-that-wait-for-the-owner)).

The read names its scope. `scope_kind=global` reads every source, the set
`counts.waiting_owner` of the Volumes read counts for `global`; `scope_kind=space`
with `data_scope_id` and `space_key` reads one: the questions on that space's own
cards, and with `reference` those of one of them. A space is read as a source on
purpose, since a card's question is opened and answered in its own space and the
global read takes each space once. Two optional parameters read a space instead as
its board holds it, the set a count of the space's work counts, such as
`counts.waiting_owner` of the Volumes read
([How much work stands and what it took](#how-much-work-stands-and-what-it-took)):
`other_spaces=true` adds the questions on other spaces' cards that name one of the
projects the registry binds to the space, and `project_id` keeps the questions on the
cards that name that project, other spaces' among them only when it is one of the
space's projects, as `list_work_items` reads a space ([Tool results](#tool-results)). A
question on another space's card names that space in its `target.space_ref`, where it
is opened and answered. Neither parameter goes with `reference`, and `other_spaces`
takes only `true`: otherwise the read is refused with `invalid_request` (400).

`task_kind` and `task_label`, each optional and repeatable, keep the questions on the
tasks the Volumes read's `kind` and `label` keep, by the same rule
([Filtering by kind and label](#filtering-by-kind-and-label)): a question on a goal or
a stage is never kept, so the read lists what `counts.waiting_owner` counts under that
filter. They go with `scope_kind=global` and with a space, read as a source or as its
board holds it, and not with `reference`. A kind that is no task's, an empty value or
`reference` beside them is refused with `invalid_request` (400). A label no card
carries keeps nothing and is not refused, here and in the Volumes read alike.

`answered_after`, an ISO 8601 time with an offset, goes with `status=answered` alone and
keeps the questions whose answer in force was given after it, whenever they were asked;
the MCP tool's parameter of that name reads the same. With any other `status`, or as
anything but such a time, it is refused with `invalid_request` (400).

`decided=true`, with `status=answered` alone, keeps the questions the owner answered, now or
before a change, the newest answer first, a [list on a comment](#a-list-on-a-comment) the owner
ticked among them. `decision` beside it, up to 160 characters, keeps those that hold every one
of its words in one answer of the owner's with its question, its task's title or number: in the
answer in force or in one it replaced, which stands in the request's `history`. A word matches by
its first five letters, as `search_work_items` matches them. `decision` without `decided`, or
`decided` with another value or `status`, is refused with `invalid_request` (400).

The MCP tool `list_work_item_requests` takes none of the four parameters that read a
space's board or filter by task: its `space` reads the space's own cards.

The first page of a read of what waits, `status=pending` without `reference`, carries
`waiting`: everything that waits for the owner in the scope read, by the one rule
`counts.waiting_owner` of the Volumes read and `numbers.waiting_owner` of the directory of
spaces count by. It is `null` on every other page and read.

| Field of `waiting` | What it holds |
| --- | --- |
| `count` | `answer` and `accept` together, the number the side panel, the window's title and the desktop app's icon by the clock show |
| `answer` | the questions to the owner but those of purpose `review`, and the sessions |
| `accept` | the questions of purpose `review`: results to accept or return |
| `sessions` | the agent sessions stopped in the middle of a turn until a person answers them in their client, the longest wait first; `null` when they could not be read, and the numbers are then of the questions alone |

A session has `session`, `client`, `title` and `folder` (as a turn result names it),
`reason` (`question`, `permission`, `quota` or `unknown`, the `wait_reason` of the
[live-work frame](#the-live-work-frame)), `since`, and `reference`, `task` and `space_ref` of the
open item it works on, the one changed last where there are several; all three are `null`
for a session on none. A read of one space holds the sessions whose item is on its board,
or whose folder is of one of its projects when they work on no item; `task_kind` and
`task_label` keep those whose item matches. The answer is given in the client: nothing in
this read answers a session.

Beside the questions, every answer of that read carries `triage_due`: one line
for each space read whose work waiting for a triage review has grown past the
owner's thresholds, such as
`[{"space_ref": {"data_scope_id": "…", "space_key": "MAIN"}, "space": {"key": "MAIN", "name": "Main"}, "count": 120, "oldest_at": "2026-11-02T09:12:00Z"}]`,
where `space_ref` is the source's, as `coverage` names it, so a reader opens that
space's board by it even where two stores hold a space of one key.
The work counted is the items in `triage` that no question to the owner holds,
with no parent or under goals and stages all accepted and open, that no review
has marked `triage_seen`. A space has a line while its `triage_reminder` is `on`
and that work counts at least `triage_count` items, or the oldest of them came
to `triage` at least `triage_age_days` days ago (see
[the owner's participation](#writes-that-wait-for-the-owner)); `count` is how
many there are and `oldest_at` when the oldest came. The answer carries no clock
of the server: the reader counts the age from `oldest_at`. A line is no
question: it is not in `items`, `total`, `limit`, `offset` or `has_more`, and it
takes no answer. Nothing stores it, so it goes once the work is reviewed, and
the MCP list of requests does not carry it.

The lines belong to the whole list, not to a page, so only the first page
carries them: `triage_due` is empty when `offset` is above 0, and a reader that
reads on while `has_more` holds takes them from that first page. It is empty too
when `status` names anything but `pending` and when `reference` names one item.
A source the read could not reach is named in `coverage` and has no line. A space read
as its board holds it has its own line, its stack whole: a card stands in its own space's
stack, and the line links to the space's board, not to one project of it.

On the same reads as `triage_due`, and empty on any other, `start_holds` lists the goals and
stages that wait for the owner's word to start, the longest wait first, such as
`[{"target": {"space_ref": {"data_scope_id": "…", "space_key": "MAIN"}, "reference": "MAIN-12", "writable": true}, "request_id": "…", "title": "Export", "kind": "goal", "open_tasks": 12, "since": "2026-12-01T09:00:00Z", "waits_on": null}]`.
`request_id` is the question that is the hold, `open_tasks` the open tasks under the goal or stage
at any depth, `since` when it was held, and `waits_on` the nearest goal or stage over it that is
held too, by reference, or `null`: while that one waits, starting this one lets no work go. The
owner put the work off, so a hold is no question left unanswered: it is in neither `items` and
`total` nor any number of `waiting`. The scope keeps the holds as it keeps the questions, by the
goal or stage they stand on: as the space's board holds it with `other_spaces` and `project_id`,
and none of them under `task_kind` or `task_label`. A person starts one by the write its card sends,
`POST /api/planning/work-item/apply` with `{"id": "MAIN-12", "start": {"when": "now"}}`.

### The card's waiting question

`/open/<reference>?reveal=question&request_id=<uuid>` opens the card under the same
conditions as its plain address and asks for that exact pending question on this card.
The listener writes both parameters to the route after checking them. The ID is a
lowercase UUID. An invalid or repeated ID, a repeated order or another value of
`reveal` leaves the card opening as usual. Other query parameters stay off the route.
`/open/questions` ignores the order. The older `?reveal=question` address, with no
ID, still asks for the newest pending question.

This is an order to the page too. The page takes it out of the address before it obeys, so a
reload or Back opens the card without moving. It obeys once the card, its chain and a fresh
read of its questions have answered: the question comes into view under the tabs with the
keyboard on its first field, whichever section the card showed. A question answered or closed
by then leaves the card simply opened, even if a different question still waits.
A window already on this card obeys though its address
does not change, and a window on another card asks about a draft first and drops the order if
the draft is kept.

A [list on a comment](#a-list-on-a-comment) is not a waiting question: the order never
leads to one, and a card whose only pending question is a list opens simply.

### The `valkama:` scheme

The desktop installer registers `valkama:` for the user in `HKCU\Software\Classes` and
an uninstall removes it. A Windows notification opens it, because a click must work
after the process that showed the notification has exited and with nothing listening on
the port: the app starts the server itself. Without the app there are no notifications,
so there is no fallback through a browser.

The app accepts these addresses from a page or any other caller.

| Address | What the window does |
| --- | --- |
| `valkama://open/<REFERENCE>` | opens the card; the reference is in upper case, as Valkama writes it |
| `valkama://open/<REFERENCE>?reveal=question&request_id=<uuid>` | a notification opens the card at the question it names |
| `valkama://open/<REFERENCE>?reveal=question` | an older link opens the card at the newest pending question |
| `valkama://open/questions` | opens the panel of open questions |
| `valkama://open/quota_five_hour`, `valkama://open/quota_week` | a quota notification opens Analytics at the section of the window it warns about |

Anything else is refused: another host, an extra path, any other query, a fragment, a percent
escape, a lower-case reference, or a command line holding a second address. The process
exits without a window and does not raise a running one. Windows starts the app before
anything can read the address, so a refused launch still starts a process briefly.

The app reads the card's route from `/open/<REFERENCE>?in=browser`, preserving a valid
question order and its ID when supplied. This starts nothing. At first start the window loads
that address. A page already up asks for it and moves with its own router, as it does
for a route the listener hands over; a number that leads nowhere is shown by the app page
at that address.

### Windows notification routes

Reads answer under the `Host` rule alone, because an agent's session holds no browser
credential. Writes take the browser's credential and, like every JSON write here, need
`Content-Length` and `Content-Type: application/json` with a JSON object for a body. A
`POST` without a length gets `411`, and one with an empty body and no type, which is what
a bare `fetch` sends, gets `415`: send `{}` where there is nothing to say.

| Route | What it does |
| --- | --- |
| `GET /api/alerts/settings` | the owner's settings: `enabled`, `events`, `content`, `locale` |
| `POST /api/alerts/settings` | changes exactly one setting or one event, preserves the others and returns all settings. For example, `{"events":{"review":false}}` turns off review notifications only. |
| `PUT /api/alerts/settings` | replaces them; an unknown key is refused and a missing one takes its default |
| `GET /api/alerts/status` | `shortcut`, `helper`, `autostart` and `windows`, which is what Windows says. Its first use may compile the helper, and it waits up to five seconds for Windows |
| `POST /api/alerts/test` with `{}` | shows a trial notification, and answers what Windows said with `shown` |
| `POST /api/alerts/presence` | a page reports `{page_id, focused, work_item_id, hub_open}`; a report counts for 30 seconds and is kept in memory only |
| `GET /api/alerts/presence?work_item=<id>` | `{"visible": <bool>}`, whether a focused page shows that item; with `hub=1` the panel of open questions counts too |

The last read is what a process asks before it shows a notification, and it gives up
after 150 ms, which reads as nothing being visible. An on-demand listener answers it with
`false` without loading the server
([`SERVICE.md`](../SERVICE.md#holding-the-port-from-login)).

### What a link says about its other end

A `relates-to` link is one link whichever end names it. Linking it from
the other end, or again from the same one, adds nothing and writes no history;
`remove: true` from either end takes it away, and the history of both items says
so. The store refuses a second record of it. A store in which an earlier build
recorded one relation twice, once from each end, keeps the earlier record when
it is opened, after a verified recovery point labelled `prerelatesonce`. Every
reader therefore sees the link once: `outgoing` from the item that wrote it and
`incoming` from the other. `blocks`, `discovered-from` and `duplicates` stay
directed, and only the end that wrote one removes it.

A reader judges a link by the item at its far end: a `blocks` link holds only
while its blocker is unfinished, and that blocker may live in another space,
under another workflow. So a link names that end's state itself, and nobody has
to read the other item to know.

- In a work item's full record (`GET /api/planning/work-item`) and its `links`
  part, each link, in either direction, names its other end: `state_name`,
  `state_category`, `is_terminal` and `state_unavailable`.
- In a space's view (`links` in `GET /api/planning` and
  `/api/events?view=planning`, `edges` in `GET /api/planning/graph`), the view
  holds the space's items and other spaces' items that name one of its
  projects, as a list with `space` does, and every link with an end among them,
  in either direction and of every kind. So `from` or `to` can name an item the
  view does not hold, and `other_space_ends` names each such end: its
  `work_item_id`, `reference`, `title`, `kind`, `state` (`key`, `name`,
  `category`, `is_terminal`, or `null` for an accepted open goal or stage and
  for a state the store cannot resolve) and `space` as `{key, name}`, and, while
  it stands blocked and something was said as it was blocked, `blocked_reason`.
  An accepted open goal or stage says what it derives in `container_state`.
  Each link names its source end, `from`: its `reference` and the same four state
  fields.
  A graph's `parent` edges carry none of them, and its nodes carry `other_space`
  as the items do. `project` beside `space` narrows the view as it narrows that
  list; without `space` it is refused.
- A chain's `edges` name their source the same way; see
  [Reading a chain of work](#reading-a-chain-of-work).

When the store cannot resolve that end's state, `state_name`, `state_category`
and `is_terminal` are `null` and `state_unavailable` is `state_missing`;
otherwise `state_unavailable` is `null`. An end whose state is unknown is not
open, and as a blocker it blocks nothing. A reader of an older server finds no
such fields and looks the end up among the items it holds.

The search across spaces, `GET /api/modules/planning/search`, marks each result
the same way: `item` carries `kind` and `priority`, and `item.state` carries
`category` and `is_terminal` beside its name. For a verifiable text hit,
`item.match` supplies its `source` and three plain-text pieces: `before`,
`hit`, and `after`. Together they form a fragment of at most 120 characters.
The finder highlights the middle piece in the original spelling. An exact
number identifies the reference itself. An older response can omit the match.

To read further in the mapped search, pass `after=start` with `q` and the optional
`limit` (1–100, default 50). Each paged response adds `next_cursor`. Use that value
as `after` with the same query until it is `null`. Treat the cursor as opaque. A
request without `after` still receives the original response shape, including
`has_more` and no `next_cursor`.

The order starts with the exact matches in the primary store, then exact matches
in attached stores. The remaining rows follow source order, with each source's
search order preserved. With unchanged data and source availability, following
the cursors returns each matching work item once. Each read uses the current
stores and reports the coverage it could search. If items are added, removed or
reordered between pages, a result can repeat or move behind an already-read
position. The finder keeps each store, space and work item identity once. Start
the search again to see the current order after a change.

### Reading a chain of work

A goal's tree is the work that was planned. Work found while doing it is
linked `discovered-from` the item it was found from, and often lands under
another goal or under none, so a goal can be closed with all its work done while
the work it started is still growing. A chain follows that growth.

For a root item and a scope, the members are:

- `tree`: every item under the root, at any depth.
- `chain`, the default: the root's children, then, repeated until nothing new is
  found, every item linked `discovered-from` the root or a member, and every
  child of a member.

The walk goes downward only. It never adds a member's parent and never follows
`discovered-from` from the item that was found to the item it was found from.
`relates-to`, `duplicates` and `blocks` never add a member. The root is never a
member, and members are always in the root's planning space.

`GET /api/planning/work-item/chain?id=<reference or work_item_id>&scope=chain|tree`
answers with `interface_version` and `chain`:

| Field | What it holds |
| --- | --- |
| `root` | `work_item_id`, `reference`, `title`, `kind`, `has_children`, true when any item names the root as its parent, and `totals`, how many members each scope holds (`chain`, `tree`) whichever scope was asked; everything under the root is always a member of its chain, so equal totals mean the two scopes answer the same members; and `above`, the goal and stages the root stands under, the goal first, each with `work_item_id`, `reference`, `title`, `kind`, `state`, `open` and `container_state` |
| `scope` | `chain` or `tree` |
| `total`, `closed`, `open`, `workable` | how many members there are, how many are closed, how many are open, and how many are `workable` |
| `by_category` | members per workflow category, for the categories that have any; an accepted open goal or stage has no category and is counted only in `by_container_state` |
| `by_container_state` | the accepted open goals and stages among the members, per `container_state` |
| `by_project` | the member tasks per project they change, one row per project: `project_id`, `display_name` as an item's `projects` name it (see [The projects an item changes](#the-projects-an-item-changes)), and `count`. A task that names several projects counts in the row of each, so the rows can add up to more than the tasks; a task that names none counts in one row whose `project_id` and `display_name` are `null`. The goals and stages among the members are not counted. The most tasks first, then by `project_id`, and the row of no project last |
| `origins` | members grouped by their parent: `parent_reference` and `parent_title` (`null` for members without a parent), `count` and `open`. The root's own children come first, then the larger groups |
| `series` | one entry per UTC day on which a member task was created or closed, oldest first, the goals and stages among the members not counted: `day` (`YYYY-MM-DD`), `created`, `closed`, and the running totals `total` and `closed_total` |
| `recent` | the last 7 UTC days, today included, of the same tasks: `days` (7), `created`, `closed`, and `trend`, which is `growing` when more were created than closed, `converging` when fewer, and `steady` otherwise |
| `members` | every member, in the order of work: `work_item_id`, `reference`, `title`, `kind`, `state` (`key`, `name`, `category`, `is_terminal`, or `null`), `open`, `container_state`, `claim_ref`, `claim_state`, `parent_reference`, `created_at`, `closed_at`, `workable` and `queue_order`. With `member_reasons=true`, an open member held back by the queue also has its item record’s `withheld` codes |
| `edges` | the `discovered-from` links whose two ends are the root or members, and every `blocks` link into the root or a member, wherever its source lives: `from`, `to` (work item ids), `kind`, and the source's `reference`, `state_name`, `state_category`, `is_terminal`, `state_unavailable` and `container_state` |

A member's `closed_at` is when it closed, if its state is terminal: when it last
entered its finished state, the moment every read gives a closed item (see
[A close ends the claims](#a-close-ends-the-claims)). It is `null` for an open
member. `workable` is the rule every work item record
uses (see [The work model](#the-work-model)).

An edge names its source because a member waits on its blocker whether or not
that blocker belongs to the chain, or to the space, so `from` need not be a
member. When the store cannot resolve the source's state, `state_name`,
`state_category` and `is_terminal` are `null` and `state_unavailable` is
`state_missing`; such a source is unknown, not open, and blocks nothing.

The members come in the total order of every read of many items, as described in
[The order of work](#the-order-of-work), not by number. A member's `queue_order`
is its place in its space's queue, as a list row's is, and `null` when the queue
does not give it. It is counted over the space, not over the chain: a gap means
work outside the chain is given between them.

A `scope` other than `chain` or `tree` is refused with `invalid_request`, and
`epic` names `tree` in its refusal; an unknown item is `not_found` (404), as on
`GET /api/planning/work-item`.

The MCP tool `get_work_item_chain` takes `id`, `scope`, `offset` and `limit`, and
answers with the same fields except `members` and `edges`, with only the newest
30 entries of `series`. In their place it carries `open_members`, one compact
row per open member: `reference`, `title`, `state` (the key, or `null`),
`container_state` when it has one, `claim_ref`, `workable`, `parent_reference` and
`queue_order`. They come in the order a reader acts on them: active members, then
members in review, then workable ones, then the rest,
each group in the order of `members`. The rows are paged like a list: at most `limit` per answer, 50
by default and at most 200, with `truncated` and `next_offset`.

### Reading a plan section

An item that comes from a plan carries `source` as `path#kb:<id>`, pointing at a
`<!-- kb:<id> -->` comment in a Markdown file. The MCP tool `get_plan_section`
reads the section that comment marks in one call. It takes `id`, an item whose
`source` is read, or `space` and `source`, held to the length of an item's
`source`; naming both or neither is `invalid_request`. A `source` copied from a
person's remark on a passage, `docs/plan.md#kb:<id>:~:text=…`, reads the section the
passage stands in. It only reads: no file is written.

The path is resolved as the document viewer resolves it, through
`GET /api/documents/resolve` from the root of the project the registry binds to
the space, and the file is read as `GET /api/documents/read` reads it, with the
same boundary and the same refusal codes (`outside_root`, `not_markdown`,
`not_found`, `directory`, `space_unbound`, `too_large` and the rest, listed in
`docs/guides/project-documents.md`). There is no other way from this tool to the
disk.

```json
{"project": "example-project", "path": "docs/plan.md", "revision": "9f2c41d0a7b3e655",
 "anchor": "kb:a7f3", "heading": "Stage two", "lines": [41, 96],
 "markdown": "## Stage two <!-- kb:a7f3 -->\n...", "truncated": false}
```

- **What an anchor is.** A comment that holds the anchor alone, as the page's
  plan-section check reads one: `<!-- see kb:a7f3 -->` and a comment escaped
  with a backslash are text. The two read the same anchors in every text of
  `web/tests/fixtures/kb-anchor-samples.json`. They still differ on two forms:
  a comment in a code block indented by four spaces counts here and not on the
  page, and a comment spanning lines counts on the page and not here.
- **What a section is.** An anchor on a heading's line takes that heading's
  section: up to the next heading of the same or a higher level, its
  subsections included. A comment on a line of its own hands its anchor to the
  next block, as the viewer places it: when that block is a heading, the section
  is the heading's and starts at the comment; otherwise it runs from the comment
  to the next heading. A section ends where the next one starts, so an anchor
  on its own line above the next heading belongs to that heading. Headings and
  comments in fenced code, in a code span or in the front matter are text. Only
  `#` headings count; an underlined heading is read as text.
- **`lines`** are the first and the last line shown, counted from 1 in the whole
  file. `markdown` is those lines joined with `\n`, without trailing blank lines.
- **The limit.** An answer carries at most 48 KiB of the section as UTF-8. A
  longer one stops before the last subsection start that fits, a heading or the
  anchor above it, and says `truncated: true`, `continue_at` (the first anchor not
  shown, null when none follows) and `next_line` (the first line not shown). A
  section with no subsection start inside the limit stops at the last whole line
  that fits.
- **`outline: true`** answers `outline` instead of the text: the anchors in the
  section, or in the whole file when `source` names no anchor, each as `anchor`,
  `heading`, `level` (null for an anchor without a heading), `line` and `lines`,
  the section's length in lines. It lists at most 300, with `truncated`.

| Code | When |
| --- | --- |
| `anchor_missing` | The file has no such anchor. `closest` names up to five of its anchors, the most similar first, and is empty when it has none |
| `anchor_repeated` | The anchor stands in the file more than once. `lines` names every line it is on |
| `no_source` | The item has no `source` |
| `invalid_request` | `id` with `space` or `source`, neither, a `source` whose `#` part is not `kb:`, or an anchorless `source` without `outline` |

### How much work an item took

A server listening for connections reads the clients' transcripts in the background
into usage rows: how long an agent actually worked, on which item, with which model,
and what its requests spent. A live item's numbers are about a minute old, and history
fills in at about a second of reading every six or seven. A session still open that has
given no sign for a day is looked at every ten minutes. No message or command text is
stored.

The time between two neighbouring records of one transcript counts as work, except:

| Left out as | When |
| --- | --- |
| `human` | a turn ended and the next thing is a person's prompt; a question to a person, from its call to its answer; a permission request until the call goes on |
| `subagent` | a coordinator waiting for a subagent, whose own transcript carries that time. A subagent with no transcript of its own leaves it with the coordinator, as work |
| `external` | after an API error until the next reply, and a wait for the model over 600 s |
| `gap` | what falls outside the server's liveness intervals, and everything between the last record of a run that fell and the next one |

Waiting for a script counts, including a background command from its start to its
notice, even when the turn ended meanwhile, for at most three hours from its own start: past
that it is a server left running rather than a script anyone waits for, and the wait is left
out as a turn's that ended. A background command that never sends a notice counts only up to
the end of its turn.

A server ticks once a minute. Ticks no more than 180 s apart make one liveness interval
in a file beside the store, `<store>.liveness`: a gap in them means the machine was off
or asleep or no server ran, so no work was observed. Time from before the first tick
has no such record. It is marked `estimated`, and each gap in it counts for 900 s at most.

Every stretch of work and every token goes to at most one item, by the first of these
signals that answers:

| Signal | Who | What it means |
| --- | --- | --- |
| `next_write` | any | the agent's next write in the same turn names the item |
| `last_write` | any | the last write in the same turn named it |
| `earlier_write` | any | a turn with no write: the agent's last write before it named it |
| `held_step` | subagent | it holds an open step of the item |
| `packet_number` | subagent | the first item number in its first prompt names the item |
| `label_number` | subagent | the first item number in its launch description does |
| `single_hold` | any | the session holds this item and no other |

What none of them places has no item and stands as a line of its own in a session's
read. A stretch of a turn still running reads under the item the rule gives so far, and
a later write in that turn moves it there.

A request's tokens count once in the whole store, even when a client copied its record
into a second transcript. The request counts in one run: a session's own before a
subagent's, then the run whose first record is earlier, then the one read first. A
subagent transcript's records that name another session are copies and count nothing.
A run whose rows an older reading wrote, or whose model has since been priced, is read
again in the background once nothing new is left to read, so its numbers can change
after they were first read.

Each stretch of work also records what it ran under, as far as its transcript says, and
ends where any of it changes: the organization its requests were made for (at Codex, the
account that created the thread), how the client ran (`ide`, `terminal`, `app` or
`headless`, with `@wsl:<distribution>` for a transcript written in WSL), the effort the
requests ran with, and the adviser its turn had configured. An advisor call's tokens are
a stretch of their own with no time, flagged as an advisor's, even when the advisor runs
the executor's model. A change of any of these changes nothing about what the time counts
as. A Claude subagent's run records the class its launch description declares in front of
a colon, and keeps the first one recorded. What a transcript does not say, or says as
something other than a short label, stays unknown. An item's read below returns the
account, the launch class, the effort and who did the work; the session's read does not.

`GET /api/planning/work-item/usage?id=<reference or work_item_id>&scope=item|chain|tree`
reads one item, or with `chain` or `tree` the item with the members
[its chain](#reading-a-chain-of-work) has in that scope. `GET
/api/planning/session/usage?session_id=<id>` reads one session with its subagents. Each
answers with `interface_version` and `usage`:

| Field | What it holds |
| --- | --- |
| `mcp` | [MCP write counts and coverage](#mcp-activity-and-journal-coverage) across the same scope, for all time. Omitted when there are no matching writes. A session read includes only confirmed calls. |
| `elapsed_seconds` | the union of the rows: two agents working one hour side by side on one item took one hour. Between items an overlap is real parallel work, so items may add up to more than their session or goal |
| `agent_seconds` | the sum of the rows: those two agents spent two hours. This one always adds up |
| `tokens` | `input`, `cached_read`, `cache_write_5m`, `cache_write_1h`, `output` and `reasoning`, each `null` when no request reported that kind. `input` excludes the cache at both clients. `reasoning` is the part of `output` spent on reasoning. `cache_write_5m` holds a client's shorter cache retention and `cache_write_1h` its longer |
| `estimated_api_cost_usd` | what the requests would cost at public API prices, per request, since a price depends on a request's size; `null` when no request has a known price |
| `cost_basis` | what that number is: an estimate, and not a bill, since a subscription pays differently |
| `unpriced_models` | names of models that spent tokens and have no known price. A missing or unusable name groups under the unknown model (`null`) and has no entry in this list. Its tokens still count towards `unpriced_tokens` when no price is known. Use that count to check whether the cost is complete. |
| `unpriced_tokens` | how many tokens the cost leaves out: the `input`, `cached_read`, `cache_write_5m`, `cache_write_1h` and `output` of every stretch of work with no cost at all, and `0` when there is none. `reasoning` is part of `output` and is not counted again. A stretch holds one model, so a model with no price is counted in full; a request with no price among priced requests of its model, such as one at a speed with no price, is not. A surface prints it beside the cost rather than presenting an undercount as the cost |
| `agents` | by run: `session_id`, `agent_id` (`null` for the session's own), `seconds`, `tokens`, `estimated_api_cost_usd`, `unpriced_tokens` |
| `models` | `model`, `seconds`, `tokens`, `estimated_api_cost_usd`, `unpriced_tokens`. A model only called on the side has no seconds of its own |
| `signals` | `signal` (`null` for no item), `seconds` and `share` of the time |
| `quality` | `observed`, `estimated`, `mixed`, or `null` when no time was counted; `estimated_seconds` says how much |
| `by_item` | one line per item: `work_item_id`, `reference`, `title`, `elapsed_seconds`, `agent_seconds`, `tokens`, `estimated_api_cost_usd`, `unpriced_tokens`. A chain's starts at its root and lists every member; a session's lists the items it worked on, then its line with no item, whose `work_item_id` is `null`. An item since deleted keeps its id, with a `null` number and title |

An item's read adds `work_item_id`, `reference`, `title` and `scope`, and says who spent
the work, under which account and how much of each account's week it took:

| Field | What it holds |
| --- | --- |
| `sessions` | how many sessions worked on the item, or with `chain` or `tree` on any of its members: each session whose stretches of work went to it, with its subagents', and each session whose confirmed write calls acted on it, counted once. It can be larger than the list of sessions on the item's card, which holds only the writers |
| `quota` | `weeks` and `unknown_share`, below |
| `account_stretches` | the work in time order, one line for each run of stretches under one account: `account`, `started_at` (its first stretch's start), `ended_at` (the latest end among them), `seconds`, `tokens`, `estimated_api_cost_usd`, `unpriced_tokens`. Two neighbouring lines never share an account, and an unknown account is a value of its own, so not every line after the first is a change of account: a change is a line under a known account after one under a different known account, with or without lines under an unknown account between them, and a line under an unknown account is never one. `a`, unknown, `a` has no change; `a`, unknown, `b` has one, where `b` starts. Stretches of agents working side by side follow one another by their start |
| `accounts` | each account the work ran under, the most time first, then the most cost: `account`, `share` of `agent_seconds`, and the same figures |
| `roles` | the work by who did it, ranked the same way: `role` — `main` for the session's own agent, `subagent`, or `advisor` for an adviser's own calls, whoever it advised — with `launch_class`, `effort` and the same figures |

`account`, `launch_class` and `effort` each carry `id` and `unknown`, as a value of the
[period read](#what-agent-work-spent-in-a-period) does. `account` is the organization the
requests were made for. `unknown` is `true` where the store does not hold the value: an
account or an effort the transcript did not say, a subagent's class nobody recorded. A
value that is none by its nature has an `id` of `null` and `unknown` `false`: the launch
class of the session's own agent. An adviser keeps the class of the run it advised in and
the effort its segment holds, as the period read's `role` does, so `roles` added up by
`role` and `launch_class`, or by `role` and `effort`, gives the groups of that read's answer
for the item grouped the same way over a period that holds all its work, with the same
tokens, and seconds and costs within the bound below.

The `seconds` of each of these lists add up to `agent_seconds` and their costs to
`estimated_api_cost_usd` exactly, in thousandths of a second and millionths of a dollar,
and their tokens and `unpriced_tokens` to the item's. A line's figure is what the lines up
to it add up to, rounded, less what those before it do, so it is within one unit of its
own and the last line ends on the item's total. A line whose stretches had no price has a
cost of `null`.

This read and the period read round in different places. This one adds up a line's
segments and then rounds, as above; the period read rounds each segment to a whole millisecond and a whole
millionth of a dollar, half up, and then adds. So where `m` lines of `roles` add up to a
group of the period read that holds `n` segments, the two figures differ by at most
`m + n / 2` units, a thousandth of a second or a millionth of a dollar: each line is within
one unit of what its segments add up to, and each segment the period read adds is within
half a unit of its own figure. Three segments of 10.0004 s at $0.0000304 each make one line
of 30.001 s and $0.000091 here, and 30.0 s and $0.00009 in the period read. Where every
segment's seconds and cost are whole units, the two are equal.

`quota` is the item's part of each account's weekly quota, for the same stretches of work
as the rest of the read, so with `tree` for the whole tree. Each stretch is on the seat the
[quota samples](#subscription-quota-samples-and-accounts) put it on. `weeks` has one line per
seat the work was on, the latest week first:

| Field | What it holds |
| --- | --- |
| `account` | `organization`, and `account_uuid`, `null` for a seat no account, or two, can be shown to name |
| `seat` | the seat, which names one week of that account |
| `week_ends_at` | when that week resets |
| `share` | the item's cost at API prices on that seat, divided by the cost of every stretch on the seat that week, the item's and everyone else's; `null` when the seat's work that week had no cost |
| `week_used_percent` | how much of the week is spent, by the latest `week` sample of the seat; `null` with none |
| `percent` | `share` times `week_used_percent`, rounded to two places; `null` when either is |

`unknown_share` is the part of the item's cost on stretches with no seat that can be shown,
`null` when the item's work had no cost. No figure is a sum of percentages: lines of
different accounts and weeks are never added up, as in
[each account's quota](#each-accounts-subscription-quota). The figure assumes a quota is
spent in proportion to the API price, which no published formula confirms. It also leans
high: a week's percent holds work no stretch here records, such as another client's or a
chat in a browser, while the share counts only the recorded stretches.

A session's adds
`session_id`, `first_at`, `last_at`, `excluded` (`human`, `subagent`, `parent`,
`background`, `external` and `gap` in seconds; `parent` is the time a subagent's run waited
for its main agent, and `background` the time a run waited for its own background work
after its turn ended) and `runs`, one per transcript: `agent_id`, `client`, `status`
(`reading`, or `missing`, `truncated` or `unreadable` for one that cannot be read now),
`first_at`, `last_at`, `read_at` and its own `excluded`. For any run, work and
`excluded` add up to its span. A session not read yet reads empty rather than unknown.

The tools an agent calls do not carry these numbers: they would cost it context. One
tool is the exception, by the owner's choice: `read_context_usage` answers
[what agent work's context held](#what-agent-works-context-held), and the limit on its
answer, 12 000 characters, bounds what a call costs.

### What agent work spent in a period

The Analytics module reads the same usage rows over a period rather than for one item or
session: in total, by up to two dimensions, step by step, and beside the period before.
It answers `GET /api/analytics/usage` with `interface_version`
`valkama-analytics-api` and `usage`. A later build only adds fields to this answer. No
MCP tool reads it, for the same reason as above, except through its two context
dimensions: `read_context_usage` answers the [context read](#what-agent-works-context-held),
which groups by them, held to 12 000 characters.

For this GET the web client sends `X-Valkama-Cancel-On-Close: 1`. It gives up the
answer if it closes its sending side of the connection. The server may then skip
a pending calculation or stop between batches. A client that finishes sending
and still expects an answer must omit this header. Without it a half-close
leaves the read intact. An older server may finish the calculation either way.

| Parameter | What it takes |
| --- | --- |
| `from`, `to` | required. A date, `2030-03-04`, meaning the start of that day at `utc_offset`, or a time with its own offset, `2030-03-04T09:00:00Z` or `2030-03-04T09:00:00%2B03:00`: in a query string a `+` reads as a space, so it is sent as `%2B`. `to` is not included and must be later than `from`. Both, and with `compare` the period before too, lie between 1970 and the start of 9999 |
| `step` | `day` (the default), `hour` or `minute` |
| `utc_offset` | the caller's offset from UTC in minutes, from `-840` to `840`; `0` by default. A day, an hour or a minute of the series starts at the caller's midnight, full hour or full minute. The server has no time-zone database: a period across a change of daylight saving time is cut at one offset, so a caller that minds asks for it in two |
| `group_by` | none, one or two dimensions, separated by a comma: `account`, `project`, `work_item`, `executor`, `role`, `launch_class`, `model`, `effort`, `environment`, `seat`, `context`, `context_source`; at most one of the last two |
| a dimension's name | a filter: the values admitted, separated by a comma, up to 100 of 1 to 512 characters; `role` takes only `main`, `subagent` and `advisor`, and `context` and `context_source` take no filter. A work item is named by its `work_item_id`, an executor by its session id, a project by its `project_id`, a seat by its `id`. A goal or a stage stands for everything under it now, at any depth, cancelled items too: the tree its card and `spent_with_cancelled` of `goal-volumes` add up, so the three agree over one period |
| `work_item_scope` | `tree` (the default) reads each item a `work_item` filter names with everything under it, `item` each alone. A stretch of work is on one item, so a session that worked on two items of a goal counts once to each for what it spent there |
| `none` | the dimensions, separated by a comma, whose missing value a filter admits: work on no item for `work_item`, a session's own run for `launch_class`, work on an item that names no project for `project`, an unknown value for the rest; neither `context` nor `context_source`. `none=launch_class` does not admit a subagent's run whose launch class is unknown, `none=project` does not admit work whose project is unknown, and `none=role` admits nothing, since every stretch has a role. Alone it keeps only the work with no value there |
| `environment_detail` | `client` groups `environment` by recorded run client and segment surface. Requires `environment` in `group_by`. Omit it to group by surface alone |
| `compare` | `true` adds the preceding period of the same length; `false` by default |
| `space` | the one space the work is narrowed to, by its key, as the other reads that take a space name it, or by its id or name; every space by default |
| `listing` | `true`, grouped by `context_source` alone, adds each skill's share of the skill listing (`listing`, below); refused with any other `group_by`. `false` by default |

A filter admits a stretch of work when its value is among those named, and every filter
must admit it. A parameter given with an empty value, `model=` or `none=`, is taken as
not given, as on the reads above. A period may hold at most 2,400 steps: forty hours by
the minute, a hundred days by the hour. Any other parameter, a repeated one, a value out of its range or a list with an empty entry, such
as `model=m-1,,m-2`, is refused with `400` and
`{"error": {"code": "invalid_request", "message": …}}`, the shape the reads above refuse
with.

A space holds the work on the items its board holds: the space's items, and the items
of other spaces that name one of the projects the registry binds to the space, as
`list_work_items` reads a space (see [Tool results](#tool-results)). With `project`, it
holds the space's items that name one of the projects named, and other spaces' items
that name one when that project is one of the space's; a project of another space that
the space's items name brings only the space's own. `none=project` keeps the space's
items that name no project. Work on no item is the space's when the project of the place
its session stands in, the one `project` reads such work by, is one of the space's projects;
work whose place is unknown is no space's, and a gone item's is none either. When the
projects registry cannot be read, a space holds its own items alone. A space the store
does not hold is refused as any bad value is. Without `space`, `project` reads the items
that name it in every space.

```json
{"interface_version": "valkama-analytics-api",
 "usage": {
   "period": {"from": "2030-03-04T00:00:00+03:00", "to": "2030-03-06T00:00:00+03:00",
              "step": "day", "utc_offset": 180},
   "group_by": ["work_item"],
   "cost_basis": "An estimate at public API list prices for each request. …",
   "last_event_at": "2030-03-05T18:12:40.512Z",
   "total": {"agent_seconds": 5400.0, "estimated_seconds": 0.0, "quality": "observed",
             "tokens": {"input": 1060, "cached_read": 20000, "cache_write_5m": 300,
                        "cache_write_1h": null, "output": 408, "reasoning": 2},
             "estimated_api_cost_usd": 0.26, "unpriced_tokens": 57,
             "unpriced_models": ["claude-unknown-9"]},
   "rows": [{"group": {"work_item": {"id": "6f1c2a8e-0000-4000-8000-000000000010",
                                     "unknown": false, "reference": "MAIN-12",
                                     "title": "Answer a review in one form",
                                     "kind": "task"}},
             "agent_seconds": 3600.0, "…": "the measures"},
            {"group": {"work_item": {"id": null, "unknown": false,
                                     "reference": null, "title": null,
                                     "kind": null}},
             "agent_seconds": 1800.0, "…": "the measures"}],
   "series": [{"start": "2030-03-04T00:00:00+03:00", "end": "2030-03-05T00:00:00+03:00",
               "agent_seconds": 0.0, "…": "the measures", "groups": []},
              {"start": "2030-03-05T00:00:00+03:00", "end": "2030-03-06T00:00:00+03:00",
               "agent_seconds": 5400.0, "…": "the measures",
               "groups": [{"group": {"work_item": {"…": "as in rows"}},
                           "agent_seconds": 3600.0, "…": "the measures"}]}],
   "unplaced": null,
   "comparison": null}}
```

| Field | What it holds |
| --- | --- |
| `period` | the period and step asked for, with `from` and `to` at the caller's offset |
| `group_by` | the dimensions asked for, in order |
| `cost_basis` | what the cost is: an estimate at public API prices, not a bill |
| `last_event_at` | the newest transcript record read into the store, of any session, so a screen can say how fresh the numbers are; `null` before anything was read |
| `total` | the measures of the whole period, and `unpriced_models` as the reads above give it |
| `rows` | one line per group of values that spent anything, the most time first: `group`, one value per dimension of `group_by`, and the measures. With no `group_by` it is one line with an empty `group` |
| `series` | one point per step, oldest first, every step present: `start`, `end`, the measures, and `groups`, the step broken down by the groups of `rows`: by the one dimension of `group_by`, or by the pair of both with two, each `group` naming every dimension as a row's does; empty with none |
| `unplaced` | with a `seat` filter that admits an account, the work of that account's organization no sample places on an account, `<organization>/`, which the filter leaves out: `total` and `rows`, grouped as `rows` are and held to every other filter, for each organization of an admitted account whose own `<organization>/` the filter does not admit. It is in no other figure. `null` with no `seat` filter, or one that admits no account |
| `skill_windows` | grouped by `context` or `context_source`, what the requests made while each skill ran spent, one line per skill, the most tokens first; in no other figure (see below). Absent grouped by neither |
| `reading` | grouped by `context` or `context_source`, how far reading the runs again has come, over the whole store as `valkama doctor` counts it: `runs_current`, the runs the current reading wrote, and `runs_waiting`, the runs waiting to be read again, whose stretches stand as `unattributed` `not_reread` until they are. A run that cannot be read again is in neither. Absent grouped by neither |
| `listing` | With `listing=true`, each skill's share of the skill listing's part, `context_source` `skill/*`, the most tokens first. Each line gives `skill` (the name as the client wrote it, or `null` if no shares were kept), `share` (its fraction of the listing's tokens to four places, or `null` for no tokens) and a context group's measures. The [listing split](#what-agent-works-context-held) uses the length of each skill's lines and keeps a valid reasoning count within the allocated output. The shares add up to the listing's row exactly and appear in no row, `total`, point or `comparison`. Absent otherwise. |
| `filter_items` | each item the `work_item` filter names, in order of id, as a `work_item` group is written: `id`, `unknown`, `reference`, `title` and `kind`, the last three `null` for one the store no longer holds. A goal rarely has work of its own and so no row to name it. Absent when the filter names no item |
| `trees` | with `group_by=work_item` alone: the goals and stages that have no row of their own and hold, at any depth, an item that has one. Each is `item`, written as a `work_item` group is, and `agent_seconds`, the time of the rows under it, the most first |
| `comparison` | with `compare=true`, `period` (`from`, `to`), `total`, `rows`, `unplaced`, and `skill_windows` when the answer has it, of the preceding period of the same length; otherwise `null` |

The measures are the reads' above: `agent_seconds`, `estimated_seconds`, `quality`
(`observed`, `estimated`, `mixed`, or `null` when no time was counted), `tokens` by
kind, `estimated_api_cost_usd` and `unpriced_tokens`, each with the meaning given
there. The answer holds no subscription quota and no percentage of any limit: `seat`
says only which account the work was spent on.

Seconds here are `agent_seconds` only: the sum of each stretch of work's own seconds.
Two agents working one hour side by side spent two hours, a subagent's time counts
beside its coordinator's, and nothing is taken as a union. The union, `elapsed_seconds`
above, is not given, because it does not add up across groups or steps. These do: the
rows add up to `total`, the points of `series` add up to `total`, a point's `groups` add
up to the point, and the `rows` of `comparison` add up to its `total`, exactly: each
stretch of work is counted in whole units, a millisecond, a millionth of a dollar and a
token, and the figures are published at that precision.

A stretch of work that crosses a step boundary or an edge of the period is split in
proportion to its time. What it has spent of a figure by a moment is that figure times
the share of its time before the moment, rounded half up to a whole unit; what it spends
between two moments is the difference.

Reasoning tokens are part of the output. For a recorded pair with
`0 ≤ reasoning ≤ output`, first round the output spent by a moment.
Round reasoning half up in proportion to that output. For a
stretch lasting three seconds with two output tokens including one reasoning token,
the successive seconds have output counts 1, 0, 1 and reasoning counts 1, 0, 0.
The same rule applies within a skill window. A missing count stays missing. If either
count is missing or the recorded reasoning exceeds the recorded output, each available
count keeps its own time share. The read preserves the original measurements.

What falls between two moments depends on
those moments alone: a period's total is the same by the minute, by the hour and by the
day, with `compare` and without, and two adjacent periods add up to the one they make. A stretch
with no length, a model called on the side, counts whole in the step that holds its
moment.

A period that holds the whole store gives the same figures as the per-session reads
above added up, and an item's row the same as that item's read, with tokens equal and
seconds and cost to within the rounding of each stretch: half a millisecond and half a
millionth of a dollar per stretch, and the rounding of each read's own sum.

A value in `group` carries `id` and `unknown`, which is `true` when the store does not
hold the value; such a value is its own group and no string stands in for it. Work on no
item, for `launch_class` a session's own run, and for `project` work on an item that names
no project or several, are groups of their own too, with an `id` of `null` and `unknown`
`false`: there is nothing to know.

| Dimension | Value | Beside `id` |
| --- | --- | --- |
| `account` | the organization the work was billed to, as the usage rows hold it; unknown until the reader fills it | — |
| `project` | the project the item names (see [The projects an item changes](#the-projects-an-item-changes)), in whichever space the item lies; a goal or stage names the projects of the tasks under it. An item that names several is one group of its own, `id` `null` and `unknown` `false`, rather than a share in each, so the groups still add up to the total; an item that names none is its own group too, with `combinations` `null`. A filter admits an item by any project it names, so a project's row in a breakdown is smaller than the filter on it by the work on items naming several, and `none=project` admits the items that name none. For work on no item, the project whose registered root holds the session's folder, the folder that places it in the live-work frame (see [The live-work frame](#the-live-work-frame)). Unknown when the item is gone, the session has no folder or no root holds it, and for work on no item whenever the projects registry cannot be read | `name`, as the projects registry gives it, or `null`; `combinations`, on the group of several, every set of projects the work in that group names, each a list of `{"id", "name"}` by id, the sets ordered by their ids; `null` on every other value |
| `work_item` | the item the work is counted to | `reference`, `title` and `kind`, the kind the item's card shows (`goal` or `stage` for an item that holds others), `null` for an item since deleted |
| `executor` | the session a card's holder opens: a subagent's work is its session's | `family`, `opened_in` and `opened_host`, as a card's executor gives them, and `title`, the name its client gave the session, as the live work beside the board names it, or `null` when there is none to read. Not its live `state`, which changes while the period's figures do not |
| `role` | who spent it: `main`, a session's own run; `subagent`, a subagent's run; `advisor`, an adviser the agent consulted, in whichever run it was. Never unknown. An adviser's row keeps the launch class, effort and model its segment has, so `role` beside `launch_class` or `model` tells whose adviser it was and which model advised | — |
| `launch_class` | how a subagent's run was launched, as the usage rows hold it. A session's own run is launched by no one, so it has none (`unknown` `false`); a subagent's run that does not say is unknown | — |
| `model`, `effort` | as the usage rows hold them | — |
| `environment` | the surface as the usage segment holds it. With `environment_detail=client`, a pair written `client:<client>:<surface>`, for example `client:codex:app` or `client:claude:terminal@wsl:Ubuntu` | — |
| `seat` | the subscription account the work was spent on, read from the quota samples when the answer is made: a stretch is on the seat the latest sample of each feed at or before it says, until that window resets, its own session's feeds first, and the seat is the account the rules of [Subscription quota samples and accounts](#subscription-quota-samples-and-accounts) make it. The `id` is the account's key: its organization, a `/` and its UUID, `org-a/0b7d4e19-…`, or, for an account no sample names a UUID for, `weekly:` and the time of week its week resets, `org-a/weekly:5T09:00Z`, which holds from week to week. The organization and a `/` alone, `org-a/`, is that organization's work no sample places on an account: one group per organization, never counted to an account. The same UUID in two organizations is two accounts. Unknown where the work names no organization: one group | `organization`, `account_uuid` and `weekly_reset`, the parts of the `id`, with `weekly_reset` also for an account known by its UUID whose samples name a week; and `shared`, `true` for an account known by its weekly reset that two accounts' readings run under. `null` and `false` where the `id` does not say them |
| `context` | the class of what the stretches' model context held: `base`, `instructions`, `skill`, `tool`, `hook`, `reminder`, `subagent`, `user`, `compaction`, `output`, `advisor` or `unattributed`; see below. Never unknown | — |
| `context_source` | the class and its subject: a tool's, a skill's or an MCP server's name as the client wrote it, the kind of an instruction file or a reminder, the event of a hook, or for `unattributed` the reason; the `id` is the class, a `/` and the subject, `tool/Bash`. A subject the store holds no plain word for is unknown under its class: `id` `null`, `unknown` `true` | `class` and `subject`, the parts of the `id`; `subject` `null` where unknown |

A client-qualified environment uses the client recorded on the usage run and the surface
recorded on the segment. An absent component is empty, as in `client::app` or
`client:codex:`. If both are absent or a qualified key cannot fit in 512 characters,
the group has `id` null and `unknown` true. Split a qualified key at the first colon
after `client:`, then percent-decode each component. Colons and `@` in the surface
remain literal, so the WSL suffix is readable. Non-text, empty, whitespace-only and
non-printable components count as absent. The client comes from the recorded run, regardless of the model
or any subsequently observed session.

The environment filter accepts plain surfaces such as `app` across clients and qualified
values such as `client:codex:app` for exactly that pair. Both kinds may appear in one
filter, including without `environment_detail` and when grouped by another dimension.
Send the returned identifier as a query value, encoding it as usual for the query string.
`none=environment` continues to admit stretches whose surface is missing.

Grouped by `context` or `context_source`, a group is a part of what the model's context
held rather than a set of stretches of work. The usage reader records, for each stretch,
how its tokens and cost share out among the sources of its requests' context, and the
period read cuts those parts by time as it cuts the stretch: what the parts up to one have
spent by a moment, less what those before it have, in whole tokens and millionths of a
dollar. At each boundary the stretch's rounded spend is split between its last source and
the preceding sources in proportion to their whole counts, rounding the preceding share
half up. This repeats for the preceding sources with their share as the budget.
When every source's reasoning fits within its output, the reader splits reasoning and
the rest of the output separately, then adds them to get each source's output. Each
such source gains reasoning only along with output. Otherwise the reader divides the
two budgets independently to preserve the recorded counts. As time advances no source
can lose a unit. In every step a stretch's parts add up to it exactly, and the groups add up to
`total`, a point's `groups` to the point and the `rows` of `comparison` to its `total`, for
any period and filters, as the other dimensions' do. A stretch with tokens and no recorded
parts, read before they were kept and not read again yet, is one `unattributed` part with
the subject `not_reread`. Time does not divide by source: a context group's
`agent_seconds`, `estimated_seconds` and `quality` are `null`, while `total` and every point
of `series` keep their own. A context group adds five measures:

| Measure | What it holds |
| --- | --- |
| `calls` | how many transcript records its tokens came from; `null` where none was its own |
| `appended_tokens` | how many tokens those records added to the context when they came |
| `estimated_tokens` | how many of its tokens were shared out by characters, among several sources that came at once or in the first request of a context, rather than measured from one source alone |
| `attribution` | `measured` when none of its tokens were estimated, `estimated` when all were, `mixed` between, `null` with no tokens |
| `running` | `true` when some of its tokens are of a turn still running, whose stretches a later write in the turn can still move to another item, so the group's figures will still change |

Grouped by `context` or `context_source`, the answer also says what the requests made while
each skill ran spent, in `skill_windows`. A skill's window runs from the record that brings
its call into the context, the Skill tool's result or a skill's message, to the end of that
turn, and takes in every subagent launched within it, whole: Claude Code subagents, whose
launch names them; a Codex child thread is not tied to the window it was launched in. The
request that called the skill has not read it and is outside. A request counts in every
window open when it was made, so the windows overlap the groups and one another: they are
in no `total`, row, point or share, and adding them up says nothing. Each is cut by time and
filtered as its stretches are. A line holds `skill`, the name as the client wrote it or
`null` for a call that names none; `requests`, how many requests were made in it, cut by
time as tokens are; `tokens` by kind, `estimated_api_cost_usd` and `unpriced_tokens`.

The answer carries ids, the names and numbers a card already shows, times and counts.
It holds no path and no folder. The one text from a transcript is an executor's
`title`: Claude Code writes the name it shows for a session into the session's
transcript, a name a person gave winning over the one it made, and the server reads it
from the file's tail, where the live work reads it, and keeps it nowhere. A Codex session's
comes from the index of thread names beside its rollouts. A transcript is
read once per answer and again only after it changed, so a period of many sessions
costs the status of their files once each has been read. Because a person can rename a
session, the `title` is one of two values in the answer that two reads of the same rows may
give differently. The other is `seat`: a quota sample that arrives later, such as imported
history, can say where earlier work was, and one that names an account's UUID turns an
account known by its weekly reset into the account of that UUID.

### What agent work's context held

`GET /api/analytics/context` answers what the model context of agent work held over a
period and what it cost, by class and source. The answer is `{"interface_version":
"valkama-analytics-api", "context": {...}}`. The object under `context` is what `valkama
usage context --json` prints ([`usage context`](guides/commands.md#usage-context)) and what
the MCP tool `read_context_usage` returns for the same request. Its figures are the
[period read](#what-agent-work-spent-in-a-period)'s grouped by `context_source`, to the
token and the millionth of a dollar, over whole days of UTC.

| Parameter | What it takes |
| --- | --- |
| `from`, `to` | a date, the start of that day in UTC, or a time with its offset. `to` is now and `from` 30 days before it when not given; `to` is not included. The command takes them as `--since` and `--until`, the tool as `since` and `until` |
| `item` | a work item's reference or `work_item_id`: only the work on it, a goal's or a stage's with everything under it, as its card counts it |
| `session` | a session id: only its work, with its subagents' |
| `by` | what the sources are: `source` (the default), each class and subject; `listing`, the skills of the skill listing; `class`, none |
| `limit` | how many sources, 1 to 50; 10 by default |

Any other parameter, or a value out of its range, is refused with `400` and
`invalid_request`; an item the store does not hold with `404` and `not_found`. The tool
refuses a call in the same body, as an error result.

| Field | What it holds |
| --- | --- |
| `interface_version` | `valkama-usage-context` |
| `period` | `from` and `to`, in UTC |
| `item` | the item named, with `work_item_id`, `reference`, `title`, `kind` and `scope`: `tree` for a goal or stage, `item` otherwise; `null` with none |
| `session`, `by`, `limit` | as the request named them, `session` `null` with none |
| `cost_basis` | what the cost is: an estimate at public API prices, not a bill |
| `attribution_basis` | how a request's tokens are shared out among its sources |
| `total` | the measures of all the work read |
| `classes` | each class that spent anything, `class` and the measures, the most tokens first. They add up to `total` |
| `sources` | the first `limit` sources by tokens, each with the measures: by `source`, `class` and `subject` (`null` where the store holds no word for it), every class but `unattributed`; by `listing`, each skill of the listing as `skill` (`null` for a listing version whose shares were not kept), with `share`, its part of the listing's tokens; by `class`, none |
| `rest` | the sources past the first ones as one line: `count` and the measures; `null` when there are none |
| `unattributed` | the tokens no record explains, one line per `reason`, such as `not_reread` (read before parts were kept), `no_records` (growth with no record between two requests), `inherited` (a context a run took over from another) or `unknown_kind` (a record of a kind the reader does not know) |
| `window_basis` | what a skill's window is, and that the windows add up with nothing |
| `skill_windows` | the first `limit` skills by tokens, each what the requests made while it ran spent, as the [period read](#what-agent-work-spent-in-a-period) gives it: `skill`, `requests`, `tokens` by kind, `estimated_api_cost_usd` and `unpriced_tokens`. Whatever `by` is. They overlap `classes`, `sources` and one another, and no field adds them up |
| `skill_windows_left` | how many skills' windows past the first ones are not shown |
| `truncated` | `true` when the tool's limit on length left windows out or moved sources into `rest` |

The measures of a line are `tokens` by kind, `estimated_api_cost_usd`, `unpriced_tokens`,
`calls`, `appended_tokens`, `estimated_tokens` and `attribution`, as a context group of the
period read has them; reasoning is part of `output` and counts once. By `source`, the
`sources`, `rest` and `unattributed` add up to `total`. By `listing`, the listing's part,
the source `skill/*`, is shared out among its skills by the characters of each skill's
lines in the listing version each stretch had: every kind, the cost and the appended
tokens in whole units, the largest remainders taking the odd ones, so `sources` and `rest`
add up to the listing exactly. For a part with `0 ≤ reasoning ≤ output`, if rounding
by length would give a skill more reasoning than output, the reader uses the output
counts already allocated to the skills as the weights for that part's reasoning.
The split uses the part of each stretch inside the selected
period once, whatever step is used to draw the chart. A skill's tokens there are all
estimated, and its `calls`
are `null`: each record of the listing names every skill.

The tool's answer is at most 12 000 characters as one line of JSON, the form a tool's
answer takes. A longer one leaves out its last skill windows first, counting them in
`skill_windows_left`, then moves its last sources into `rest`, until it fits, and says
`truncated: true`. The command and the HTTP read give every source and window the limit
allows, so their answer is the tool's whenever the tool's needs no cutting. The store is only read.

### Project skill profile

`GET /api/analytics/skill-profile?project=<id>` reads the current local skill settings for
one registered project bound to this store. The browser requests it when someone opens
**Project skill profile** in **Context composition**. It requires a same-origin fetch and
returns `Cache-Control: no-store`. Missing or repeated project ids and extra parameters
give 400. A project with no accessible registered root gives 404. The request accepts no
filesystem path. There is no write operation.

The answer carries `interface_version` `valkama-analytics-api` and a `profile` with
`project` and `clients`. Each client (`claude`, `codex`) has a `status` and `entries`.
`absent` means the client folder was not found. `unavailable` means its settings could
not be read. `partial` means discovery skipped sources. `ready` means the local scan
completed. These states describe a read, not a running session.

| Entry | Meaning |
| --- | --- |
| `name` | Skill name, qualified by plugin where applicable. Session usage groups by name and cannot identify the installation. |
| `source`, `location` | A path relative to the project root (`project`), user home (`agents`) or client directory (`user`, `bundled`, `plugin`). Together with the client they distinguish installations. |
| `plugin` | Plugin key or `null`. A plugin switch can affect all its skills and tools. |
| `state` | `on`, `off`, `name-only`, `user-invocable-only`, `model-only`, `shadowed` by a personal skill or `unknown` when the effective setting cannot be determined. |
| `rule` | `default`, `user`, `project`, `local`, skill `metadata`, a user selector by `name` or `path`, precedence of a `personal` copy, or `unknown`. |

Claude Code reads `skillOverrides` and `enabledPlugins` from local project, shared
project and user settings in that order. The plugin index is restricted to that
project and user installations in the client cache. Codex reads user
`[[skills.config]]` selectors in order, with the last match winning. Trusted project
settings can override user switches for plugins and bundled skills. Cached plugin
files alone do not establish activation.

The profile covers direct `SKILL.md` folders in the clients' standard skill locations
and conventional plugin `skills/` directories. It skips linked paths and unsupported
metadata. Each client scan examines up to 512 directory entries, reads up to 16 KiB
of each skill header and accepts settings files up to 2 MiB. Managed policies, session
flags, extra directories and permission rules can affect what a client actually offers.
The profile starts no client. A preview describes a possible change in the browser
and leaves client settings and the store untouched.

### How much work stands and what it took

The Volumes read counts the work of a scope by where it stands: how much waits in each
category now, which card has stood there longest, and how much came to be completed or
cancelled in a period, what waits for the owner, which commits stand on no card, what
each goal took and what its open work has left, what work stands outside goals, how work
flowed day by day, and the done work its estimates are judged by. It answers
`GET /api/planning/volumes` with `interface_version` `valkama-planning-api` and
`volumes`; `GET /api/planning/goal-volumes` gives the rows of the goals and stages it is asked for,
whole (see [A goal's row](#a-goals-row)). A later build only adds fields and sections to
these answers. No MCP tool reads them: the numbers would cost an agent context.

| Parameter | What it takes |
| --- | --- |
| `scope_kind` | required: `global`, every space of the store this service writes and of each store attached beside it, as the answer's parts say below, or `space` |
| `data_scope_id`, `space_key` | with `space`, required: the space, named exactly as the shell names it |
| `project_id` | with `space`, optional: a project, which narrows the space to the items that name it |
| `from`, `to` | required: a date or a time with its offset, as in [What agent work spent in a period](#what-agent-work-spent-in-a-period). The period holds at most 2,400 days |
| `utc_offset` | required. Minutes east of UTC at the start of the period, from `-840` to `840`. Without `day_offsets` the same offset applies to the whole read |
| `day_offsets` | optional. The caller's changes of UTC offset, including the history used for pace. With this parameter `from` and `to` must be dates |
| `kind` | optional, repeatable: `task`, `bug` or `improvement`; the read keeps the tasks of any kind named (see [Filtering by kind and label](#filtering-by-kind-and-label)) |
| `label` | optional, repeatable: a label; the read keeps the tasks carrying every label named |

The browser uses the reader's time zone at each event. This is the same calendar
as the Work filter uses for creation and closure. An address keeps the dates, so
readers in different zones can see different cards for the same date.

Send `day_offsets` as up to 256 comma-separated `minute:offset` pairs. Start at
minute zero of 1970-01-01 UTC, then give each change in increasing order of
UTC minutes since that epoch. Each offset is a whole number of minutes east
of UTC in the same range as `utc_offset`. It applies from the given minute
until the next change. The last continues after the list ends. Include changes
through today and through the exclusive end of the report, even when asking
about an earlier period. The server needs no time-zone database.

For example, with `from=2026-03-29`, `to=2026-03-30`, `utc_offset=60` and
`day_offsets=0:60,29579100:120`, the clock advances an hour at 01:00 UTC
on March 29. The day starts at 23:00 UTC on March 28 and ends at 22:00 UTC
on March 29. A repeated hour counts both occurrences. When midnight repeats,
the first occurrence starts the day. When the clock skips midnight, the day
starts at its first valid time. A date skipped entirely cannot be an endpoint
and has no row in `flow.days`.

A space's scope holds the items the space's board holds, so a number opens the board on
the same work: the space's items, and the items of other spaces that name one of the
projects the registry binds to the space, as `list_work_items` reads a space (see
[Tool results](#tool-results)). A goal or stage names what the tasks under it name, at
any depth. With `project_id`, the scope keeps the space's items that name the project,
and other spaces' items that name it when it is one of the space's projects; a project
of another space that the space's items name keeps only the space's own.

```json
{"interface_version": "valkama-planning-api",
 "volumes": {
   "scope": {"kind": "space",
             "space_ref": {"data_scope_id": "6f1c2a8e-0000-4000-8000-000000000001",
                           "space_key": "MAIN"},
             "project_ref": null},
   "period": {"from": "2030-03-04T00:00:00+03:00", "to": "2030-03-11T00:00:00+03:00",
              "utc_offset": 180},
   "filter": null,
   "measured_from": "2030-02-17T16:03:29.000Z",
   "coverage": [{"space_ref": {"data_scope_id": "6f1c2a8e-0000-4000-8000-000000000001",
                               "space_key": "MAIN"},
                 "status": "searched", "reason": null}],
   "attached_work": false,
   "counts": {
     "categories": [
       {"category": "triage", "tasks": 40, "goals": 1, "stages": 1,
        "oldest": {"work_item_id": "6f1c2a8e-0000-4000-8000-000000000012",
                   "reference": "MAIN-12", "since": "2030-01-03T10:00:00Z"},
        "unreviewed": 9, "spaces": null},
       {"category": "completed", "tasks": 31, "goals": 1, "stages": 0, "oldest": null,
        "unreviewed": null, "spaces": null},
       {"…": "the other six categories"}],
     "task_labels": ["docs", "ui"],
     "waiting_owner": {"count": 12,
                       "oldest": {"request_id": "6f1c2a8e-0000-4000-8000-000000000090",
                                  "reference": "MAIN-90", "since": "2030-02-28T09:00:00.000Z"}},
     "unattached_commits": 3},
   "goals": [{"…": "a goal's row, with the rows of its stages in children"}],
   "outside": {
     "tasks": 43,
     "by_project": [
       {"project": {"id": "app", "unknown": false, "name": "App", "combinations": null},
        "categories": {"triage": 30, "deferred": 2, "ready": 3, "active": 1, "review": 0,
                       "completed": 4, "blocked": 0, "cancelled": 1}},
       {"…": "a row for several projects, and one for none"}],
     "by_label": [
       {"label": "ui", "categories": {"triage": 9, "…": "the other seven categories"}},
       {"label": null, "categories": {"triage": 21, "…": "the other seven categories"}}]},
   "flow": {
     "days": [{"day": "2030-03-04", "created": 14, "closed": 11, "decisions": 6, "commits": 9},
              {"…": "every other day of the period"}],
     "totals": {"created": 70, "closed": 64, "decisions": 24, "commits": 51},
     "pace": {"open": 640,
              "recent": {"days": 7, "created": 70, "closed": 64, "trend": "growing"},
              "series": [{"day": "2030-01-03", "created": 3, "closed": 0, "total": 3,
                          "closed_total": 0}]}},
   "estimates": {
     "min_basis": 5, "basis": 210,
     "rows": [
       {"level": "project_kind",
        "project": {"id": "app", "unknown": false, "name": "App", "combinations": null},
        "space": null, "kind": "task", "label": null, "tasks": 64,
        "agent_seconds": {"median": 1260.0, "q1": 540.0, "q3": 2880.0, "mean": 2310.5},
        "tokens_anew": {"median": 61000, "q1": 24000, "q3": 150000, "mean": 118000},
        "estimated_api_cost_usd": {"median": 2.1, "q1": 0.85, "q3": 5.4, "mean": 4.75}},
       {"level": "project_kind_label", "label": "ui", "…": "the same project and kind"}]}}}
```

| Field | What it holds |
| --- | --- |
| `scope` | the scope read: `kind`, `space_ref` (`{data_scope_id, space_key}`, or `null` for `global`) and `project_ref` (`{project_id}`, or `null`) |
| `period` | the period asked for, with `from` and `to` each at its own offset and `utc_offset` at the start |
| `filter` | the filter asked for, `{"kinds": [...], "labels": [...]}` with each in the order named and once, or `null` when the read names no `kind` and no `label` |
| `measured_from` | the start of the first stretch of agent work counted to an item in this store, as the usage rows hold it, or `null` when none is: an item started before it may have spent more than its usage says (see [How much work an item took](#how-much-work-an-item-took)) |
| `coverage` | each source the read covers, as the mapped search and request reads name theirs ([Reading a question](#reading-a-question)): `space_ref`, `status` `searched` or `unavailable`, and `reason`, the stable code of why, or `null`. A `space` read names the space alone; a `global` read names every source the read of every source's questions names, from the same list and with the same codes, so a store the questions section says it skipped is skipped here too and counted in no number |
| `attached_work` | `true` when a `global` read counts a store attached beside the one this service writes that holds at least one work item: its work is in `counts.categories` and `counts.waiting_owner`, and not in the sections below them. `false` otherwise, and always for a `space` read |
| `counts.categories` | the eight categories, every one, in the order of [The work model](#the-work-model): `category`, `tasks`, `goals`, `stages`, `oldest`, `unreviewed` and `spaces`. `unreviewed` says how many of the cards in `triage` wait in the triage stack with no review's mark, `null` for every other category. `spaces` says in a `global` read how many of the category's cards lie in each space, the one with the most first, each with its `space_ref`, `name` and `count`; a `space` read gives `null`. Under a filter `goals` and `stages` are `null` |
| `counts.task_labels` | sorted, distinct labels of the tasks counted in `categories`, including tasks under goals and stages. The same scope, period and filters apply. A goal or stage contributes no labels of its own. |
| `counts.waiting_owner` | what waits for the owner in the scope, as `waiting` of [the read of the questions](#reading-a-question) adds it up: `count`, the questions still open on the scope's items and the sessions waiting in their client; `sessions`, how many of them are sessions; and `oldest`, the question asked first, with `request_id`, the `reference` of its item and its `created_at` as `since`, or `null` when no question waits |
| `counts.unattached_commits` | how many commits stand on no card: the `total` of [Commits on no card](#commits-on-no-card) read by the project, by the space, or, for `global`, of the whole store; `null` when that list refuses the scope, a project only items name or a space or project read while the projects registry cannot be read, and the rest of the answer stands |
| `goals` | the scope's open goals and the goals that came to be completed or cancelled inside the period, by space key and number, each a [goal's row](#a-goals-row) |
| `outside` | the scope's tasks under no goal: `tasks`, how many, and the rows `by_project` and `by_label` (see below) |
| `flow` | how work flowed through the scope: `days`, `totals` and `pace` (see [The flow](#the-flow)) |
| `estimates` | the scope's done work that estimates are judged by: `min_basis`, `basis` and `rows` (see [Estimates](#estimates)) |

A category counts the items of the scope that stand in a state of it. An accepted open
goal or stage stands in no category and is in none of these counts. Work in an open
category is counted as it stands now; `completed` and `cancelled` count the items that
came to stand there inside the period, and only those. An item came to stand where it
is at its last state entry in history order: the last `created`, `transitioned` or
`opened` event of its history as written (the highest id, not the latest `created_at`),
or at its creation when its history holds none. `oldest` is the item of an
open category that came to stand there first, with that moment as `since`; it is `null`
for a category nothing stands in, and always for `completed` and `cancelled`. How long
ago that was is the reader's to say: the answer holds no clock of the server.

A question waits for the owner while it is pending, asks the owner rather than an agent
session, is no list on a comment, and has not run out past its deadline or with its
execution: the same test the owner's alert and the queue's `question` apply. The commits
on no card do not depend on which items the scope holds, only on its projects: those of
the project read, those the registry binds to the space, or every commit of the store.

`outside` counts the scope's tasks with no parent, each as the categories count it: in
an open category as it stands now, in `completed` or `cancelled` only when it came to
stand there inside the period; `tasks` is how many count. Each row says how many of its
tasks stand in each of the eight categories, all eight named, and the rows come with the
most tasks first. `by_project` gives each task one row, so its rows add up to `tasks`:
the project it names, its tasks naming several projects together, or those naming none.
`project` is written as the `project` group of
[What agent work spent in a period](#what-agent-work-spent-in-a-period) is: `id` and
`name`, as the projects registry gives it or `null`, with `unknown` `false`; the row of
several has `id` `null` and lists in `combinations` every set of projects its tasks
name, each as `{"id", "name"}`, which the other rows hold as `null`. `by_label` gives a
task the row of each of its labels, and a task with none the row whose `label` is `null`,
so those rows add up to no total.

Read for `global`, `counts.categories` and `counts.waiting_owner` count every space «All
spaces» lists: those of the store this service writes and of each attached store that
opens, as the directory of spaces and the read of every source's questions take them
([The panel of open questions](#the-panel-of-open-questions)). Each `oldest` is chosen
across the stores. A source those reads could not reach is named in `coverage` with
their reason and counted nowhere: an attached store that does not open, or opens and names no identity
(`store_unreadable`), which names no identity, so only a space the registry binds there
is named; an attached store with no questions (`requests_unavailable`); and a space the
registry binds in a store this service neither writes nor has attached. A store an earlier build wrote counts its questions alone, since its
states stand in the categories of before. The rest of the answer, `measured_from`,
`counts.unattached_commits`, `goals`, `outside`, `flow` and `estimates`, counts the store
this service writes alone, where usage, the owner's decisions and the commits are
written, as Analytics and the agents' decisions read it. A space of an attached store is
refused rather than counted short.

| Refusal (`400`, `invalid_request`) | When |
| --- | --- |
| `scope_kind must be global or space` | `scope_kind` is missing or neither |
| `a space scope names data_scope_id and space_key` | a space scope lacks one of them |
| `a global scope names no space and no project` | a global scope names one |
| `volumes read the store this service writes; <KEY> lives in an attached store` | the space is in an attached store |
| `no planning space <KEY>` | the store holds no such space, or the `data_scope_id` is no store this service knows |
| `no project <id>` | neither the projects registry nor any item of the store names the project |
| `kind filters tasks: task, bug or improvement` | a `kind` that is no kind of a task, `goal` and `stage` among them |
| the period's refusals of [What agent work spent in a period](#what-agent-work-spent-in-a-period), in its words: `from must be a date or a time with its offset` (and the same of `to`), `to must be later than from`, `from and to must lie between 1970 and 9999, …`, `the period holds more than 2400 steps of one day`, `utc_offset must be from -840 to 840 minutes` | the period |
| `utc_offset must be a whole number of minutes`, `<name> is required`, `<name> must occur at most once`, `<name> is not a parameter` | a parameter missing, repeated or not one of these |
| `day_offsets …` | malformed or out-of-range pairs, too many entries, missing minute zero, unordered or duplicate changes, timestamps in place of dates, an absent boundary date, or disagreement with `utc_offset` at `from` |

#### A goal's row

A row says what a goal or a stage took over all its time, whatever the period. The
`goals` of the Volumes read holds one for each goal, with the rows of the stages under
it in `children`, in number order; `GET /api/planning/goal-volumes` gives the rows of
the goals and stages it names, without `children`, in the order named.

```json
{"work_item_id": "6f1c2a8e-0000-4000-8000-000000000007", "reference": "MAIN-7",
 "title": "Ship the importer", "kind": "goal",
 "state": null, "container_state": "in_progress", "open": true, "parent_reference": null,
 "other_space": null, "partial": false,
 "tasks": {"total": 120, "closed": 78, "completed": 74, "cancelled": 4,
           "by_category": {"triage": 6, "deferred": 2, "ready": 20, "active": 5, "review": 7,
                           "completed": 74, "blocked": 2, "cancelled": 4}},
 "baseline": {"tasks": 70, "basis": "accepted", "taken_at": "2030-01-05T09:00:00Z"},
 "baseline_absent": null,
 "spent": {"agent_seconds": 79200.0,
           "tokens": {"input": 120000, "cached_read": 9000000, "cache_write_5m": 300000,
                      "cache_write_1h": null, "output": 410000, "reasoning": null},
           "estimated_api_cost_usd": 412.5, "unpriced_tokens": 0, "quality": "mixed",
           "partly_measured": 0},
 "spent_with_cancelled": {"agent_seconds": 81000.0, "…": "the same figures"},
 "sessions": 61, "commits": 140, "commits_unknown_repository": 3,
 "remaining": {"agent_seconds": 30100.0,
               "tokens": {"input": 41000, "cached_read": 2100000, "cache_write_5m": 90000,
                          "cache_write_1h": 0, "output": 120000, "reasoning": 0},
               "estimated_api_cost_usd": 150.2, "basis": 31, "estimated": 40, "unestimated": 2},
 "last_activity": {"at": "2030-03-06T09:40:00Z", "reference": "MAIN-31"},
 "children": [{"…": "the row of each stage directly under it"}]}
```

| Field | What it holds |
| --- | --- |
| `kind` | `goal`, or `stage` for one under a parent |
| `state`, `container_state` | where it stands, as a record says it: `state` a public state, or `null` for an accepted open goal or stage, whose `container_state` is what it derives (see [The work model](#the-work-model)) |
| `open` | whether it stands in neither completed nor cancelled |
| `parent_reference` | the goal or stage it is filed under, or `null` |
| `other_space` | `{key, name}` of the goal's space when that is not the space read; `null` for the space's own goals, in a `global` read and in `goal-volumes` |
| `partial` | some of the items under it are outside the scope, which adds up only the rest |
| `last_activity` | the latest entry of history or comment on it or on anything under it that the read counts: `at` and the `reference` of the item it stands on; or `null` with none |
| `tasks` | its tasks (`task`, `bug`, `improvement`) under it now, at any depth and in any state, that the scope holds: `total`, `closed` of them, `completed` and `cancelled`, and `by_category`, the eight categories, every one |
| `baseline` | how many tasks stood under it when it was accepted: `tasks`, `basis` and `taken_at`; or `null` |
| `baseline_absent` | why `baseline` is `null`, or `null` when it is given |
| `spent` | what its items spent, leaving out every item that stands cancelled now |
| `spent_with_cancelled` | what all its items spent |
| `sessions` | the sessions that spent on any of its items or made a confirmed write to one, each once |
| `commits` | the commits of a known repository attached to any of its items, each once |
| `commits_unknown_repository` | the records of commits of no known repository attached to its items: records, not commits |
| `remaining` | what its open tasks have left by their estimates: `agent_seconds`, `tokens` by kind and `estimated_api_cost_usd`, with `basis`, `estimated` and `unestimated` (see [Estimates](#estimates)); `null` when no open task stands under it |

The items of a goal are the items under it now, at any depth, with the goal itself.
An item moved out of it, or filed under another goal, leaves with what it spent; a move
between its own stages changes nothing of the goal. A goal's spending leaves out the
items that were cancelled; the sum with them stands beside it. An item cancelled takes
only its own work out of `spent`, and the items under it count by where each stands: a
stage cancelled takes its work and its cancelled tasks out, and a task done under it
stays. For each of the two numbers, a row is its own work, the rows of its stages and
the work of the tasks directly under it, and `spent_with_cancelled` of a goal read
whole is what [How much work an item took](#how-much-work-an-item-took) gives for it
with scope `tree`.

Each number holds `agent_seconds`, `tokens` by kind, `estimated_api_cost_usd` and
`unpriced_tokens` as an item's usage holds them, with `quality` and `partly_measured` of
the items it adds up. Time is agent time, the sum of the stretches: it adds up from
tasks to goals; the union a card's line shows does not. `partly_measured` counts the
tasks it adds up that started before `measured_from`, or were created before it when
they never started: each may have spent more than its usage says.

`tasks` counts the cancelled tasks too: `cancelled` is how many there are. A task moved
out of the goal is not among them, wherever it went.

`baseline` is the count of the tasks under the goal or stage, at any depth and in any
state, when it was accepted (`basis` `accepted`). One accepted with no task under it
takes the count when the first task under it starts (`basis` `started`): a plan of
nothing says nothing. Entering triage or deferred takes the acceptance away and the
count with it; accepted again, it is counted anew. Without a count, `baseline_absent`
says why, the first of these that holds:

| `baseline_absent` | When |
| --- | --- |
| `filtered` | the read names a `kind` or a `label`: the count is of all its tasks, of every kind and label, and a task's kind and labels change after it (see [Filtering by kind and label](#filtering-by-kind-and-label)) |
| `partial` | the row is `partial`: the count is of all its tasks, `tasks` only of the scope's |
| `not_accepted` | it is not accepted: it stands in triage or deferred, or was closed from there |
| `migrated` | it was accepted before the work model, which kept no count of what stood under it then |
| `not_started` | it was accepted with no task under it, and none under it has started yet |

`sessions` counts the sessions of [How much work an item took](#how-much-work-an-item-took)
over all its items at once: a session that worked on two of them is one session, so a
row's number is not the sum of its tasks' and stages'. `commits` counts the commits
attached now, a commit a rewrite replaced not among them, the way an item's read lists
them; a commit attached to two of its items is one. A commit of no known repository
keeps its hash as it was written, abbreviated too, so one commit may stand as two
records: those are counted apart, as records.

A space's read adds up what its scope holds of each goal. A goal of the space is all
its own work there, unless a project narrows the read; a goal of another space comes
into it through the tasks that name one of the space's projects, and only they and
the goals and stages over them are added up. A row with anything else under it is
`partial`.

`goal-volumes` takes `id`, a reference or a work item id, from 1 to 100 times, and reads
each goal or stage whole: its row is never `partial` and names no `other_space`. It
answers `interface_version` `valkama-planning-api` and `goals`.

| Refusal | When |
| --- | --- |
| `400` `invalid_request`: `id takes 1 to 100 goals or stages` | no `id`, or more than 100 |
| `400` `invalid_request`: `<REF> is a task: goal volumes read goals and stages` | an `id` names a task |
| `404` `not_found`: `no work item <id>` | an `id` names no item |

#### The flow

`flow` says how work moved through the scope on each day of the period in the
caller's calendar. `days` holds every day the period touches, oldest first,
the quiet ones too, and `totals` adds them up.

| Field | What a day counts |
| --- | --- |
| `created` | the scope's tasks created that day |
| `closed` | the scope's tasks whose present entry into completed or cancelled fell on that day: a task reopened and closed again counts on the later day |
| `decisions` | the owner's decisions: requests of the scope's items answered or declined that day by a call from the interface. The latest call that answered, changed or declined a request says whose it is, so an agent's answer is no decision, and an answer changed later is still one decision, on the day of its latest change |
| `commits` | the commits of a known repository made that day, by the committer time Git gave or, without one, when Valkama learned of the commit, that are attached now to an item of the scope or stand on no card of its projects; each commit once |

Only tasks are created and closed here: making or closing a goal or a stage is not work
flowing. The projects whose commits on no card a scope holds are the project read, the
projects the registry binds to the space read, or, in a `global` read, every known
repository. A commit of no known repository is left out: its hash is kept as it was
written, so one commit may stand as two records.

`pace` reads the scope's tasks as [Reading a chain of work](#reading-a-chain-of-work)
reads a chain's members, with a day of the caller's clock in place of a UTC day: `open`,
how many stand open now; `recent`, the last 7 days up to today, whatever the period; and
`series`, each day with a change since the first. With `utc_offset` `0` and no `day_offsets`, the pace of a
scope that holds one goal's tasks and nothing else is what the chain of that goal gives
in scope `tree`.

#### Estimates

An estimate says what an open task has left, judged by done tasks like it. The done
tasks it is judged by, the basis, are the tasks of the store (`task`, `bug`,
`improvement`) that stand completed, spent agent time, and were counted whole: they
started, or were created when they never started, no earlier than `measured_from`. A
cancelled task's spending says nothing of what done work costs, and a task done with
nothing spent was carried over or closed with no work.

A task's group is its project and its kind; a task naming several projects or none
adds its space, so that work of no project in two spaces is not mixed. An open task
that has spent `s` of agent time is judged on the first rung of this ladder that holds
at least `min_basis`, five, done tasks that spent more than `s`:

1. its group, the tasks sharing a label with it;
2. its group;
3. its project, or its space's tasks of several projects or of none, of any kind.

Its time left is the mean of `v - s` over those tasks, `v` being what each spent,
without the tenth of them, rounded down, that had the most left: a few very long
tasks would otherwise pull the mean up. Its tokens of each kind and its cost left are
the mean of `v - s` over the same tasks, and never below zero. A task with no such
rung has no estimate: it has spent more than the work it could be judged by, and
nothing left would be untrue. A task's cost is what its priced rows cost.

A goal's or stage's `remaining` adds up the estimates of all its open tasks that the
scope holds, in triage and deferred too: the goal does not close while they are open,
and `tasks.by_category` says how many of them are put off. `estimated` and
`unestimated` count its open tasks with an estimate and without one, and `basis` the
different done tasks its estimates were judged by. With no open task under it
`remaining` is `null`; when none of them has an estimate it holds zeros with
`estimated` `0`. A reader shows `basis` beside the estimate, and says the estimate is
incomplete while `unestimated` is above zero.

The groups are read across the store whatever the scope: a project is one project in
every space. The table describes the basis the scope holds. Each row of
`level` `project_kind` holds the done tasks of one project and kind, the most tasks
first, and is followed by a row of `level` `project_kind_label` for each label one of
them carries, the most tasks first; a task with no label stands only in the row of its
project and kind. `project` is written as in `outside`, and `space` is `{key, name}` of
the space in a row of several projects or of none, `null` otherwise. `tasks` is how
many done tasks a row holds; `agent_seconds`, `tokens_anew` (the input, cache write and
output tokens) and `estimated_api_cost_usd` each give their `median`, the quartiles
`q1` and `q3` by linear interpolation between the values in order, and `mean`, tokens
in whole units. The mean, not the median, is what adds up over a goal's tasks. `basis`
is how many done tasks the scope holds.

An estimate is a rough figure. About half of the goals checked halfway through their
work came within a factor of two, so a reader rounds it, to an hour and a million
tokens, rather than show it to the second.

#### Filtering by kind and label

`kind` and `label` keep the scope's tasks that match, by the rules of the board's
filter, so a number under a filter opens the board on the same tasks with the same
filter: a task matches when its kind is any of the kinds named, or any kind when none
is, and when it carries every label named. Both together keep what both keep:
`kind=bug&kind=task&label=ui` keeps the bugs and the tasks labelled `ui`. A goal or a
stage never matches: it has no kind of a task, and its labels are not labels of work.
A filter narrows the tasks every section counts; a goal row then adds up only those
tasks, without the work of its goals and stages, and carries no count at acceptance.

| Part | Under a filter |
| --- | --- |
| `counts.categories` | `tasks` counts the tasks that match and `oldest` is the one of them that came to stand there first; `goals` and `stages` are `null`, not `0` |
| `counts.waiting_owner` | the questions to the owner on the tasks that match, and the sessions waiting at work on them |
| `counts.unattached_commits` | as without a filter: a commit on no card has no task whose kind and labels could match, and the number opens the list a commit is attached from |
| `goals` | the goals, and in `children` the stages, with a task that matches under them; the others have no row. A row is the rows of its stages and its tasks that match: `spent`, `spent_with_cancelled`, `sessions`, `commits`, `tasks` and `remaining` count those tasks alone, never the work of a goal or stage itself. `baseline` is `null` with `baseline_absent` `filtered`: the count was taken of every task, and how many of them were of a kind or carried a label then is not known. What each task has left is what it has left without a filter, since the groups it is judged by are read across the store; the filter only chooses whose estimates add up |
| `outside` | the tasks that match with no parent; with a `label` named, `by_label` holds the rows of the labels named alone, since a row of another label would only show where it meets the filter |
| `flow` | `created`, `closed` and `pace` read the tasks that match, `decisions` their requests and `commits` the commits attached to them; no commit on no card is counted |
| `estimates` | the table describes the done tasks of the scope's basis that match, and `basis` counts them; with a `label` named, the rows of `level` `project_kind_label` are those of the labels named alone, since a row of another label would only show where it meets the filter |

#### A space's card in the portfolio

The directory of spaces, `GET /api/platform/planning` at global scope, lists each space
with `numbers`, those of its card, and `changed_at`. With `directory_only=true` it names no
work items; with `without_numbers=true` it leaves out `numbers`, `numbers_absent` and
`changed_at`, which count every space's board, and the interface reads it with both. Either
option takes `true` alone and asks for global scope, or the read is refused with status 400.
Like the unfiltered Volumes read, they include cards from other spaces that name a
project bound to this space. The categories cover only part of the board, so their
sum can be above or below `work_item_count`. The count of what waits for the owner is of the
same scope, so it opens «Needs my answer» narrowed to the space's board. The directory also counts spaces in attached stores because
none of the numbers needs usage data.

```json
{"space_ref": {"data_scope_id": "6f1c2a8e-0000-4000-8000-000000000001", "space_key": "MAIN"},
 "title": "Main work", "work_item_count": 412,
 "numbers": {"triage": 41, "ready": 20, "active": 5, "review": 2, "blocked": 3, "waiting_owner": 12},
 "numbers_absent": null, "changed_at": "2030-03-05T12:00:00Z",
 "default_project": "app", "projects": [{"project_id": "app", "display_name": "App"}]}
```

| Field | What it holds |
| --- | --- |
| `work_item_count` | all of the space's own tasks, goals and stages, including closed cards. The value is `null` when its store could not be read |
| `numbers.triage` | every card of the space's scope in triage: its tasks, goals and stages |
| `numbers.ready`, `numbers.active`, `numbers.review`, `numbers.blocked` | the scope's tasks in each of these categories |
| `numbers.waiting_owner` | what waits for the owner in the space's scope: `waiting.count` of the questions read for the space with `other_spaces=true`, and `counts.waiting_owner.count` of its Volumes read |
| `numbers_absent` | why `numbers` is `null`, or `null` when they are given |
| `changed_at` | when a card of the space's scope last changed, its latest `updated_at`; `null` for a scope with no card and where `numbers` is `null` |

| `numbers_absent` | When |
| --- | --- |
| `old_store` | an earlier build wrote the space's store, which is attached and read as it is: its states stand in the categories of before. The rest of the record is what the store gives |
| `unreadable` | the space's store was listed when the read began, then did not open or did not answer. The record holds what is known without it: `space_ref`, the projects the registry binds, the key as `title`, and `work_item_count` `null`, since no count is known. The directory still answers for every other space |

### The stored timeline and waits

`GET /api/analytics/timeline` requires `from`, `to` and `scope` (`session`,
`item`, `items`, or `goal`). Pass each scope reference as an `id`. Optional
parameters are `space`, `utc_offset` and `width` (1–4096 pixels, default 1280).
The `timeline` member holds the drawn `tracks`, work-item state and holding
strips, coverage and clock totals. `more_tracks` reports how many runs were
rolled up and their state totals. `coverage.unavailable` gives reasons runs
have no current timeline. `client_limits` names unavailable client measurements.
A track holds about `width` marks, spent on the time its runs worked: the hours no run
worked, folded in the drawing, take one mark. A stretch of the period read alone, by a
narrower `from` and `to`, is therefore finer than the same stretch inside the whole.

`GET /api/analytics/waits` requires `from` and `to`. It accepts the same scope
reference parameters, or reads across the period when the scope is omitted.
It accepts the usage filters, a goal's or a stage's with everything under it, `client`, `by` (`state` by default, `tool`,
`class`, `program`, `hook`, or `work`) and `limit` (10 longest cases per group by
default). The `waits` member gives coverage, state totals and the measured
holding and running time of each group. A group's `median` and `p90` use the
`holding_measured` cases. `longest` supplies the run and moment for each case.

`by=work` groups the waits by task and session. `subject` names both as the usage
read's `work_item` and `executor` groups do. `person` holds the seconds the agent
stood until a person answered it (`answer`: a question, a permission or a notice)
and until a person wrote after its turn ended (`message`). The groups with the
longest `answer` in whole minutes come first, then those with the longest
`message`. `longest` puts the waits a person ended first, the longest of both kinds
leading, then the rest, and names each case's `state`. With any other `by` these
fields are `null`. A wait is in the report once it has ended.

Claude Code sends a `permission_prompt` notice for its own question to the person
as well. The wait counts as `human.question` when that question is the only call
open, and as `human.permission` otherwise.

Both GETs read saved history and return the normal Analytics interface version.
A long period is read by several processes at once. Each run is whole in the answer,
but while the store is being written to, one run may be a moment newer than another.
Times in the reports are in seconds. See [the CLI commands](guides/commands.md#usage-timeline).

### MCP activity and journal coverage

A session can change work over an MCP bridge without leaving a local transcript.
`GET /api/analytics/mcp-activity?from=2030-03-01&to=2030-03-08` reads the saved
Planning calls in the service's own store. It accepts the usage read's `from`
(inclusive), `to` (exclusive), `utc_offset`, `space`, `project`, `work_item`,
`executor` and `none`; a goal or a stage stands for everything under it, as in the
usage read. It rejects other dimensions. A filter on a model or account
would require a measurement that the caller may lack.

The response holds `interface_version` `valkama-analytics-api` and `activity`.
Its `period` gives `from` and `to` at the requested offset. The same counters
appear in `total`, in each row and in the item and session usage reads.

| Field | What it counts |
| --- | --- |
| `writes` | Successful calls to Planning write tools. A claim on an empty queue counts once. Two committed calls with the same client call ID count twice. |
| `tunnel_writes` | Of those calls, how many came from a process explicitly registered for the tunnel. |
| `unconfirmed_writes` | Of those calls, how many cannot be attributed to a confirmed session. They may also be tunnel calls. |
| `sessions` | Distinct confirmed sessions behind these calls. |
| `pairs` | Distinct confirmed session and task pairs per client family. A call without a task adds no pair. |
| `measured_pairs` | Pairs with a usage segment for the same client family, session and task in the period. |
| `partial_sessions` | Confirmed sessions with a measurement on some but not all of those pairs. |
| `without_usage` | Confirmed sessions with no usage segment for any of the session and item pairs counted here. In a period the segment must also intersect that period. |
| `first_at`, `last_at` | UTC receipt times of the earliest and latest calls, both `null` if there were none. |

`tools` lists tool names and write counts (`tool`, `writes`). `rows` groups
by `session_id` and `work_item_id`, with the current `reference` and the
`client` when known. An unconfirmed call has no session id in the response.
A bare `codex` or `claude` name without a version may come from the channel
default and appears as `null`. A legacy Codex thread counts under its parent
only when its journal names one parent and the thread has no standalone run.
At most 100 groups appear, most recent first. `truncated` says whether more
groups matched. The totals and tool counts cover the full selection. A session
can occur on several rows. Its task with a journal and its task without one
have different coverage even though the session counts once in the total.

Use `activity.choices.executors` and `activity.choices.items` (task ID and
nullable reference) for the MCP filters. These lists include all matching
values in the period, space and project before applying session and task
filters or limiting rows. `activity.changed_items` counts distinct primary
tasks with evidence of a change from a linked event, comment, field edit or
deletion. A missing history entry can leave an older change uncounted.

`activity.tunnel_reads` is a separate anonymous count of successful read-only
calls registered by a writable tunnel process. One row holds only a UTC minute
and a count. No tool name, caller, item, query or response is saved with a read.
The count is available for the whole store when both time bounds are whole
minutes. With a filter, a space or a partial minute the field is `null`.
Zero means no reads were recorded. It cannot establish whether collection was
enabled. `activity.tunnel_missed` gives a lower bound on the successful reads
whose counter update failed. It is `null` under the same scope restrictions or
when the separate counter cannot be read. Neither failure changes a tool reply.
The read-only space server never records these counts.

For example, three calls on one task by a confirmed session with no matching segment
give `writes: 3`, `sessions: 1` and `without_usage: 1`. After a matching journal
is collected, `without_usage` falls to zero and `measured_pairs` rises to one. Coverage says nothing about
the completeness of a journal. The gap between calls is never used as elapsed
time. A missing journal supplies no token count or price.

When a dedicated tunnel registration already runs the launcher with `mcp`
alone, append `--via-tunnel` to identify future calls. Keep ordinary registrations
and all `--read-space KEY` restrictions intact. The restricted server does not count reads.
The flag also enables anonymous read counts. It is independent of client identity
and gives no additional permissions. Historical unmarked calls may have used
a bridge. Their route cannot be recovered from the reported client name.

The write counts exclude browser actions, internal changes, tool reads,
failed attempts with no committed event and activity on other MCP servers.
The daily counter for `read_context_usage` remains in the separate surface
usage report. No request arguments, comment bodies or transcript paths enter
the activity response.

### How often each analytics surface is opened

The Analytics module counts openings of its surfaces and tasks opened from them. It also
counts successful reads by its timeline, waits and context CLI commands and the context
MCP tool.
A count is kept per day and kind and holds nothing
else: no text, no item, no session and no time finer than the day. Nothing is sent
anywhere. The server takes these kinds and no other. The store holds only what the name
of one looks like, words of small letters joined by underscores, so a new kind changes no
schema:

| Kind | Counts |
| --- | --- |
| `page_open` | an opening of the Analytics page |
| `panel_open` | a task's side panel opened on the page |
| `mini_open` | an opening of a miniature analytics view |
| `task_open` | a task opened from any of those |
| `overview_open` | an opening of the Overview section, which the page opens on |
| `token_kind_open` | an opening of the Token kinds section |
| `quota_five_hour_open`, `quota_week_open` | an opening of the quota's five hours or week |
| `pauses_open` | an opening of the Pauses and lost cache section |
| `context_open` | an opening of the page's context composition section |
| `timeline_open` | an opening of the Timeline section |
| `waits_open` | an opening of the Waits section |
| `mcp_activity_open` | an opening of the MCP activity section |
| `by_seat_open`, `by_account_open`, `by_project_open`, `by_work_item_open`, `by_executor_open`, `by_role_open`, `by_launch_class_open`, `by_model_open`, `by_effort_open`, `by_environment_open` | an opening of the section of that dimension |
| `timeline_cli` | a successful `valkama usage timeline` read |
| `waits_cli` | a successful `valkama usage waits` read |
| `context_cli` | a successful `valkama usage context` read |
| `context_mcp` | a successful `read_context_usage` call |

The page reports nothing from a browser that says it is driven (`navigator.webdriver`,
true under Playwright, Selenium and other WebDriver automation). A browser that does not
say so is counted as a person's, an agent's too: one driven by an extension or over a
debugging connection, and a headless one started without automation. The `_cli` and `_mcp`
kinds count agents' reads as well.

A section is opened as it comes on show: the page opened on it, a press on the rail or a
card's heading, or Back. Read again, filtered or resized it stays the same opening until
another section was on show. On a narrow page the list of sections counts as none.

To see how the interface is used, read the counts from a running Valkama, here for a week
on the default port:

```sh
curl "http://127.0.0.1:8642/api/analytics/uses?from=2030-03-01&to=2030-03-08"
```

The CLI and MCP tool count successful reads on the machine's local day. If the current
store is unwritable or busy, the report still returns without a count. The context HTTP
read leaves both context command counters alone.

`POST /api/analytics/uses` counts one use, under the rules of every write from the page
([local HTTP security](guides/http-security.md#browser-writes-and-the-installation-token)): an allowed `Origin`
(`origin_refused`, 403), `Sec-Fetch-Site: same-origin` (`fetch_metadata_refused`, 403)
and the page's session credential in `X-Valkama-Session` (401 without it), with a JSON
object for a body:

```json
{"kind": "page_open", "utc_offset": 180}
```

`utc_offset` is the caller's offset from UTC in minutes, from `-840` to `840`, as the
usage read takes it, and is required: the use is counted on the day it is then at that
offset. A body with another field or without one of these, a kind outside the opening kinds, or
an offset that is not a whole number in that range is refused with `400` and
`{"error": {"code": "invalid_request", "message": …}}`, and counts nothing. The answer is
the day's count of that kind, the use included:

```json
{"interface_version": "valkama-analytics-api",
 "use": {"day": "2030-03-04", "kind": "page_open", "count": 3}}
```

`GET /api/analytics/uses?from=2030-03-01&to=2030-03-08` reads the counts back. It is
answered as the usage read is, to the page and to a local tool alike, and writes
nothing. `from` and `to` are required
dates, the days as the callers counted them; `to` is not included and must be later
than `from`. Any other parameter, a repeated one or a value that is not a date is
refused as above.

```json
{"interface_version": "valkama-analytics-api",
 "uses": {"from": "2030-03-01", "to": "2030-03-08",
          "total": {"page_open": 3, "panel_open": 0, "mini_open": 0, "task_open": 1,
                    "overview_open": 3, …, "context_mcp": 0},
          "days": [{"day": "2030-03-04",
                    "counts": {"page_open": 3, "panel_open": 0, "mini_open": 0,
                               "task_open": 1, "overview_open": 3, …, "context_mcp": 0}}]}}
```

`total` names every kind, `0` for one not counted in the period; `days` lists each day
with a count, oldest first, with every kind. Read the counters through HTTP.

### Pauses before model requests

`GET /api/analytics/pauses?from=…&to=…&utc_offset=…[&project=…][&space=…]` answers how much of
the prompt cache model requests read after pauses of each length, per client, role, model and
sign-in. The period is given as the usage read takes it: a date at `utc_offset`, or a
time with its offset. It is read in whole hours of UTC. `project` narrows it to the
runs with work in that project, as `--project` does. `space` narrows it to the runs with
work the space holds, named and held as the usage read names and holds a space
([What agent work spent in a period](#what-agent-work-spent-in-a-period)), with `project`
beside it narrowing the space as it narrows there; a space the store does not hold is
refused as that read refuses it. A run is counted whole either way. Any other parameter
is refused (`invalid_request`, 400). The answer is `{"interface_version":
"valkama-analytics-api", "pauses": {...}}`. The object under `pauses` is the report that
`valkama usage pauses --json` prints, with the same fields and meaning
([`usage pauses`](guides/commands.md#usage-pauses)). It is read again from the
transcripts, and only the files that changed since the last read are read again. The
store is only read. No MCP tool reads it.

A first read can have thousands of transcripts to find and gigabytes to parse. A read that
has not done both within about 4 seconds answers `202` with how far it got:
`{"interface_version": "valkama-analytics-api", "reading": {"runs_read": 640,
"runs_left": 1199}}`. The server goes on parsing after that answer and keeps what it parsed,
so the same read asked again goes on from there. Ask again until the answer is `200` with
the report. The CLI waits for the whole
report and never answers this way.

### Subscription quota samples and accounts

Analytics will read the subscription quota from samples the store keeps, beside the
usage rows and apart from them. This is what a sample and an account hold, what writes
them, and how a usage segment is given its seat. `GET /api/analytics/quota` reads them
under `valkama-analytics-api` and keeps this section's rules
([Each account's subscription quota](#each-accounts-subscription-quota)); no MCP tool
reads them.

A sample is one reading of one window of one account. It holds:

| Field | What it holds |
| --- | --- |
| `at` | when the source read it, UTC to the millisecond: `2030-03-04T09:00:00.000Z` |
| `source` | `statusline`, the Claude Code status line command; `mod`, the Claude Code mod; `poll`, the poll of the usage endpoint; `import`, history imported from a file; `rollout`, the limits Codex writes into its rollouts, which builds before schema 36 kept as `import` |
| `organization` | the organization's id, for `poll`, `import` and `rollout` |
| `session_id` | the session the reading came through, for `statusline` and `mod`. Its organization is not written: it is read when the sample is read, from the session's usage rows at `at` |
| `account_uuid` | the account's UUID, where the source gave it: the poll, imported history that carries it, and a rollout, whose account is its own organization. `null` otherwise, and always for `statusline` and `mod`, whose readings name no account; such a sample's account is read from its seat |
| `seat` | `week:` and the week's reset to the nearest ten minutes, `week:2030-03-08T09:00Z`; `null` when the reading showed no week, or imported history named none. It tells the seats of one organization apart within one week. A sample without a seat belongs to no seat's series, and a forecast does not read it |
| `kind` | the window: `five_hour`, `week`, `week_model` (the week of one model), `extra_usage` (usage credits past the plan's limits) or `spend_limit` (a gateway's spend limit) |
| `model` | the model of a `week_model` window as the source names it; `null` for every other kind |
| `percent` | the share of the window spent, from 0; above 100 only where the source reports an overrun. Required except for `extra_usage` |
| `resets_at` | when the window resets, as `at` is written; `null` when the source did not say |
| `amount`, `currency` | money spent, for `extra_usage` and `spend_limit` only. A currency the source did not state is `null`: not recorded, never assumed |

Every source names its windows its own way, and each name is one kind here:

| Source | Its window | Kind |
| --- | --- | --- |
| `statusline` | `rate_limits.five_hour`, `rate_limits.seven_day`, `rate_limits.spend_limit` | `five_hour`, `week`, `spend_limit` |
| `mod` | `five_hour`, `seven_day` | `five_hour`, `week` |
| `poll` | `limits[].kind` `session`, `weekly_all`, `weekly_scoped` (its model apart); the older buckets `five_hour`, `seven_day`; `spend` | `five_hour`, `week`, `week_model`; `five_hour`, `week`; `extra_usage` |
| a Codex rollout, kept as `import` | `rate_limits.primary` and `rate_limits.secondary` of a `token_count`, told by `window_minutes`: 300, 10080 | `five_hour`, `week` |

A Codex rollout names its account's limits with every answer, so the usage reader keeps them
as it reads the rollout, with nothing to set up. The organization and the account's UUID of
such a sample are both the account that created the thread, and that is what tells it from
other imported history. A limit of one model's own (`limit_id` other than `codex`), a window
of another length and the history a fork copied are passed over. The first start of a
version that reads them reads the Codex runs of the last 15 days again.

Every source writes through one function, `server.quota.samples.record`, with a reading:
its source, its time, its windows, its seat, its organization or its session, and the
account's UUID when an organization's source knows it. A
source that sees the week passes the seat `samples.seat_of` gives for its windows; the
seat is never filled in for it. A window is kept only when it differs, in its percent,
reset, amount or currency, from the latest sample of its series at or before the
reading. The series is the organization or the session, the account's UUID, the seat, the
kind and the model, whatever the source. So a gap between two samples means the value did not
change, a reading given twice keeps nothing the second time, and history imported
again adds nothing. A sample is never rewritten. Samples older than a year are deleted
when a server starts.

An account is an organization and the account's UUID in it. Its row holds the plan a
source named, and nothing else of a profile: no e-mail address and no name. A reading that
names an organization and an account's UUID makes the row if it is not there yet, and a
plan it names replaces the one there; a plan comes only with the UUID. The UUID does not
change when a week resets, so the row and whatever is kept against the account hold from
week to week. The name the owner gives an account is kept apart, by the account's key or
its organization's id ([The owner's names for accounts](#the-owners-names-for-accounts)),
and no source writes it.

A seat key comes from the week's reset, so it changes every week, and two seats whose
weeks reset within the same ten minutes cannot be told apart by it and share one key. A
session's sample carries no organization of its own: it is the one the session's usage
rows say it worked for at the sample's time, and a session that changes its login, or a
subagent still running under the login before, can make that the wrong one. So the account
a seat's samples are on is decided from every sample of that seat, whatever span a read
covers, and a seat is the same account in every read (`server.quota.accounts`):

1. A sample with a UUID is that account's, in the organization it names.
2. Where two counters run under one seat, as the next paragraph but one says, a sample
   without a UUID cannot be told apart and stays in the organization it was read for, as
   that organization's account known by its weekly reset, marked `shared`.
3. Otherwise, where exactly one account of the sample's own organization names the seat
   with its UUID, it is that account's; where two do, it is the account known by its weekly
   reset, marked `shared`.
4. Otherwise, where exactly one account of any organization names the seat with its UUID,
   it is that account's, in that account's organization: the sample was read for the wrong
   one.
5. Otherwise the seat's organization is the one most of its samples were read for, the
   latest of them on a tie. Within it, an account whose UUID names the seat; else the one
   account whose week resets at the same time of week in the nearest week that has one, and
   which names no other seat within a week of this one; else the account known only by its
   weekly reset. Two accounts tied for nearest leave the account known by its weekly reset,
   marked `shared`.

An account's key is its organization, a `/`, and its UUID, or `weekly:` and its weekly
reset: the ISO weekday and the time to ten minutes, in UTC, at which its week resets,
`<ISO weekday>T<HH:MM>Z`. An organization's id holds no `/`, so the two never meet. A week
resets at the same time of week every week, so an account known by its weekly reset holds
from week to week; without a source that gives the UUID, two accounts whose weeks reset
within the same ten minutes are one such account.

Two counters run under one seat when two feeds disagree while both are current: a reading
of one feed, taken within `fresh_for_seconds` of another feed's latest, is apart from it, a
week's share by more than two points or a five-hour window's reset by more than ten
minutes, and that other feed's next reading is still apart from it. The last condition
tells two counters from a window's count that restarted, after which every feed falls and
the one that read high agrees again. Accounts of one seat never read near the same time do
not show this way.

A usage segment holds its organization and no seat, because a change of seat leaves no
trace in a transcript. Its seat is read from the samples, and a sample that arrives
later rewrites nothing. Samples are kept only when a value changes, so a quiet stretch
has none and the last sample still says where things stand: the seat is a state, not the
sample nearest in time.

1. A feed is the samples with a seat that one identity made of one window: one session,
   or the organization's poll and imports, and one kind with its model. A feed's latest
   sample at or before a moment is its state then. The state holds until that sample's
   window resets, or the week its seat names ends when that comes first; the next sample
   of the feed replaces it.
2. The feeds whose latest sample at or before the segment's end still holds at the
   segment's start count, and of them the most recent sample names the seat. A sample
   after the segment's end does not.
3. The feeds of the segment's own session come first, and a session's feed counts only
   while that session was working for the segment's organization at its latest sample's
   time.
4. Without one, the feeds of the organization count: its poll's and imports', and another
   session's while that session was working for it.
5. With none, the seat is unknown, and the segment is its organization's work on no known
   account. A segment with no organization is on a seat unknown, of no organization.
6. The account is the one the naming sample's seat is by the rules above.

The read says which rule named the seat: `session` or `organization`, with that sample's
time, and the account.

Percentages and money never share a figure. No answer carries a sum of percentages: a
percentage belongs to one account and one window, and the percentages of different
accounts are never added. Money stays with its window and is never added to the API-price
estimate of the usage reads.

`valkama quota import --source FILE` imports history from a file of JSON lines, one
sample a line:

```json
{"organization": "6f1c2a8e-0000-4000-8000-000000000001", "at": "2030-03-04T09:00:00Z",
 "kind": "week", "percent": 42, "resets_at": "2030-03-08T09:00:00Z",
 "seat": "week:2030-03-08T09:00Z", "account_uuid": "0b7d4e19-0000-4000-8000-000000000002"}
```

`organization`, `at` and `kind` are required, and the other fields of a sample may be
left out. Each line is kept through the same function, as the `import` source, oldest
first, in one transaction. A line's seat and account's UUID are kept as the line gives
them and never derived from its reset. Any other field, a line that is not such an object, or a value a sample
cannot hold refuses the whole file, naming the line, and writes nothing. The command
prints the lines read, how many were added, how many matched the sample before them
(`unchanged`) or were older than a year (`expired`), and each organization's first and
last time.

### Each account's subscription quota

`GET /api/analytics/quota` answers, under `interface_version` `valkama-analytics-api`,
where every account's quota windows stand now, from the samples above. It is answered as
the usage read is, to the page and to a local tool alike, and writes nothing. A later
build only adds fields, kinds and sources to this answer. No MCP tool reads it.

Its parameters are `utc_offset`, the caller's offset from UTC in minutes, from `-840`
to `840`, `0` by default, at which every time in the answer is written, and `from`, a time
with its offset: the start of the period a page shows, given so that each window of a share
holds the windows before it in that period (`earlier`, below). Without `from` the answer is
as it was before `from` existed, with no `earlier`. Any other parameter, a repeated one, an
offset out of its range or a `from` that is not a time with its offset (a date alone is
refused) is refused with `400` and
`{"error": {"code": "invalid_request", "message": …}}`, as the usage read refuses it. An
empty store answers with no account. A sample or a stretch of work dated after `now`, as a
source whose clock runs ahead could write, is left out until `now` reaches it.

```json
{"interface_version": "valkama-analytics-api",
 "quota": {
   "now": "2030-03-06T13:00:00.000+03:00", "utc_offset": 180, "fresh_for_seconds": 900,
   "accounts": [
     {"account": "org-a/acct-a", "organization": "org-a", "account_uuid": "acct-a",
      "weekly_reset": "5T09:00Z", "shared": false, "plan": "Max",
      "name": null, "organization_name": "Work", "no_source": false,
      "unread_time_share": null,
      "windows": [
        {"kind": "five_hour", "model": null, "state": "fresh",
         "resets_at": "2030-03-06T16:00:00.000+03:00",
         "latest": {"at": "2030-03-06T12:55:00.000+03:00", "source": "poll",
                    "used_percent": 50.0},
         "started_at": "2030-03-06T11:00:00.000+03:00", "even_percent": 40.0,
         "readings": [{"at": "2030-03-06T12:00:00.000+03:00", "used_percent": 20.0,
                       "source": "poll"},
                      {"at": "2030-03-06T12:55:00.000+03:00", "used_percent": 50.0,
                       "source": "poll"}],
         "restarts": [],
         "forecast": {"outcome": "runs_out",
                      "runs_out_at": "2030-03-06T13:40:00.000+03:00",
                      "at_reset_percent": null, "basis": "blend"}},
        {"kind": "week", "model": null, "state": "fresh",
         "resets_at": "2030-03-08T12:00:00.000+03:00",
         "latest": {"…": "as above", "used_percent": 41.0},
         "started_at": "2030-03-01T12:00:00.000+03:00", "even_percent": 72.02,
         "readings": ["…"], "restarts": [],
         "forecast": {"low_percent": 56.93, "high_percent": 61.2}}]},
     {"account": "org-b/", "organization": "org-b", "account_uuid": null,
      "weekly_reset": null, "shared": false, "plan": null,
      "name": null, "organization_name": null, "no_source": true,
      "unread_time_share": 0.25, "windows": []},
     {"account": "org-c/weekly:5T09:00Z", "organization": "org-c", "account_uuid": null,
      "weekly_reset": "5T09:00Z", "shared": false, "plan": null,
      "name": null, "organization_name": null, "no_source": false,
      "unread_time_share": null,
      "windows": [
        {"kind": "spend_limit", "model": null, "state": "silent", "resets_at": null,
         "latest": {"at": "2030-03-06T12:00:00.000+03:00", "source": "statusline"}}]}]}}
```

| Field | What it holds |
| --- | --- |
| `now` | the moment the answer was worked out; every pace and state is as of it |
| `fresh_for_seconds` | how old a window's latest sample may be and still be fresh: 900, the span the quota alerts read too |
| `retained_from` | the oldest moment the store keeps a sample at `now`: 365 days before it. No window before it is ever `previous` or answered by the past read |
| `accounts` | one entry per account with a sample in the last seven days, and one per organization with a usage segment in that span and no such sample. An account known by its weekly reset is one entry however many weeks it was read in, and one read only in a week that has ended stands with that week silent. Ordered by `account` |
| `account` | the account's key, as the `seat` dimension gives it: `<organization>/<UUID>`, `<organization>/weekly:<reset>` for an account no sample names a UUID for, or `<organization>/` for an organization with no sample |
| `organization` | the organization's id |
| `account_uuid` | the account's UUID by the rules above; `null` for an account known by its weekly reset and for an organization with no sample |
| `weekly_reset` | the time of week the account's week resets, `5T09:00Z`, where its samples name a week; `null` otherwise |
| `shared` | `true` for an account known by its weekly reset that two accounts' readings run under, by the rule above: its windows may hold both. `false` otherwise |
| `plan` | the plan a source named for the account, or `null` |
| `name` | the name the owner gave the account itself, as the next section says: by its key, or for an account known by its UUID by its weekly-reset key; `null` when none is set and for an organization with no sample |
| `organization_name` | the name the owner gave the account's organization, or `null`. Every entry of one organization has it |
| `no_source` | `true` for an organization whose work no quota source has read in the seven days; its `windows` are empty. An account with samples is `false` |
| `unread_time_share` | how much of all agents' time of the seven days, from 0 to 1, the organization's work took, where `no_source` is `true`: a stretch that began before them counts by its part inside, and work of no known organization is in the whole. `null` where no work of the seven days has any time, and for an account with samples |
| `windows` | the account's windows, in the kinds' order above, a model's week by model: one per `kind` and `model` its samples have |

A window that is a share of a limit, `five_hour`, `week` or `week_model`, holds:

| Field | What it holds |
| --- | --- |
| `kind`, `model` | the window, as a sample names it |
| `state` | `fresh` while its latest sample is at most `fresh_for_seconds` old, `silent` once it is older. Samples are kept only when a value changed, so a silent window has not moved since; it does not say the source stopped. A fresh `0.0` is a value, not a missing one |
| `latest` | the window's latest sample: `at`, `source` (`statusline`, `mod`, `poll`, `import` or `rollout`, a Codex rollout) and `used_percent`, the share of the window it said was spent |
| `resets_at` | when the window resets, as its latest sample said; `null` when the window has not started |
| `started_at` | its reset less its length, five hours or seven days; `null` without a reset |
| `even_percent` | how much of the window steady use from its start would have spent by `now`: the pace tick. `null` without a reset or once the reset has passed |
| `readings` | its samples since `started_at` that name this reset, oldest first, each with `at`, `used_percent` and `source`, for a step line. The samples of every source of the account are in it, so one source's reading can be lower than another's before it, and a source's own reading falls where the window's count restarted |
| `restarts` | the moments, oldest first, at which the window's count restarted inside it, its reset unchanged: one feed's reading fell ten points or more below that feed's previous reading of the window, and as far below the count. A feed is one session's samples, or the organization's poll and imports. The forecast reads only the readings from the latest restart on. Another feed's lower reading is no restart but a stale one, and is left out of the forecast. Empty where the count never restarted. What zeroed the counter is not said: the samples cannot tell |
| `previous` | how the window before this one ended: the latest window of the same account, `kind` and `model` whose reset is at or before this one's `started_at`, or, where this one names no start, its latest reading. Five-hour windows are not contiguous, since one starts at the first use after the last reset, so after a gap this is the latest kept window, however far back, never the one a fixed length before. It holds `started_at`, `resets_at`, `latest` as above and `ran_out`, `true` where a reading of that window reached 100. `null` where the store keeps no reading of an earlier window since `retained_from` |
| `earlier` | only where `from` was given: every window of the same account, `kind` and `model` before this one whose reset is after `from`, or after `retained_from` where that is later, oldest first, so a window that started before `from` and reset after it is in. Each is whole, from its start to its reset: `started_at`, `resets_at`, and `readings` and `restarts` as above, of its own samples. The window itself is never among them, and none of them has a pace or a forecast. Empty where the period starts inside this window, and where the store keeps none. It is what the store holds over the period, whatever the period's distance from now; what a line draws of it is the reader's: the page's line holds these windows only where the period starts further back from now than this window lasts, so after a mid-week reset «This week» gets the week before here and still draws the current week alone |
| `forecast` | `null` while the window has too little history or its reset has passed. The five-hour window gives its point answer: `outcome` `lasts` with `at_reset_percent`, the share of the window its pace will have spent by the reset, at most 100 and rounded to the hundredth as a week's range is; `runs_out` with `runs_out_at`; or `spent`. `runs_out_at` and `at_reset_percent` are `null` for the other outcomes. `basis` is the pace it read (`recent`, `blend` or `window`; `null` when spent). A week, and a model's week, give only a range: `low_percent` and `high_percent`, the share of the week the slower and the faster of its paces would have spent by the reset, above 100 when the week runs out first. A week never has a point forecast here |

A window of `extra_usage` or `spend_limit` is its own kind and holds `kind`, `model`,
`state`, `resets_at` and `latest` with `at` and `source` alone: no percent, no amount
and no forecast. The answer holds no money.

No field is a sum or a total of percentages. A percentage belongs to one window of one
account: the windows of an account are not added, and neither are two accounts'
percentages, of one organization or of two. A reading whose organization is not known
yet, because the session's transcript has not been read that far, or that names neither
an account's UUID nor a seat, belongs to no account and is not in the answer.

### The quota at a glance

`GET /api/analytics/quota/glance` answers, under the same `interface_version`, what a tray
icon has room to say. It takes `utc_offset` alone and reads the answer above, so it never
says another figure than the page does.

```json
{"interface_version": "valkama-analytics-api",
 "quota_glance": {
   "now": "2030-03-06T13:00:00.000+03:00", "fresh_for_seconds": 900,
   "tightest": {"account": "org-a/acct-a", "label": "Work", "kind": "five_hour",
                "model": null, "used_percent": 50.0, "state": "fresh",
                "verdict": "runs_out", "resets_at": "2030-03-06T16:00:00.000+03:00"},
   "accounts": [{"account": "org-a/acct-a", "label": "Work",
                 "windows": [{"kind": "five_hour", "…": "as above"},
                             {"kind": "week", "…": "as above"}]}]}}
```

| Field | What it holds |
| --- | --- |
| `tightest` | the window nearest its limit across accounts, five hours and weeks together, by the rule of the page's tiles; `null` where no window stands |
| `accounts` | each account with a window that stands, the one of `tightest` first. A window whose reset has passed, and one only the poll reads while the poll is off, are left out |
| `label` | the account's name, else its login address where the answer above holds one, else its organization's name or the start of its id |
| `verdict` | whether what is left lasts to the reset: `lasts`, `may_run_out` where only the faster of a week's paces spends it, `runs_out`, `spent`, or `unknown` with no forecast |

The page at `/limits` shows the whole of the answer above in a window of its own, and at
`/limits?mini` without forecasts: the desktop app opens the first at its icon and keeps the
second over other windows. Neither is a module's address, and a browser opens both.

### One past quota window

`GET /api/analytics/quota/window` answers, under the same `interface_version`, one past
window of one account, so a reader steps back through the windows the store keeps:

```text
GET /api/analytics/quota/window?account=org-a/acct-a&kind=week&before=2030-03-01T12:00:00%2B03:00&utc_offset=180
```

`account` is an account's key as the quota answer gives it, and an organization's key with
nothing after its slash is refused. `kind` is `five_hour`, `week` or `week_model`, and
`model` is given for `week_model` and for no other kind. `before` is a time with its
offset: the answer is the latest window that reset at or before it, or at `now` where that
is earlier, so a window that has not reset yet is never answered. A current window's
`started_at` gives its `previous`, and that window's `started_at` the one before it.
`utc_offset` is as above. A missing, repeated or unknown parameter, or any other value, is
refused with `400` and `invalid_request`.

```json
{"interface_version": "valkama-analytics-api",
 "quota_window": {
   "now": "2030-03-06T13:00:00.000+03:00", "utc_offset": 180, "fresh_for_seconds": 900,
   "retained_from": "2029-03-06T13:00:00.000+03:00",
   "account": "org-a/acct-a", "kind": "week", "model": null,
   "before": "2030-03-01T12:00:00.000+03:00",
   "window": {"kind": "week", "model": null, "state": "silent",
              "resets_at": "2030-03-01T12:00:00.000+03:00",
              "latest": {"at": "2030-02-28T22:00:00.000+03:00", "source": "poll",
                         "used_percent": 62.0},
              "started_at": "2030-02-22T12:00:00.000+03:00", "even_percent": null,
              "readings": ["…"], "restarts": [], "forecast": null,
              "previous": {"started_at": "2030-02-15T12:00:00.000+03:00",
                           "resets_at": "2030-02-22T12:00:00.000+03:00",
                           "latest": {"…": "as above", "used_percent": 35.0},
                           "ran_out": false}}}}
```

`account`, `kind`, `model` and `before` say what was asked, `before` as the moment the
answer read to. `window` is the window as a current window of a share is given above, with
its `readings`, `restarts` and `previous`; past its reset it has no `even_percent` and no
`forecast`. It is `null` where the store keeps no such window since `retained_from`. An
account's past windows are looked for by the seats that may be its: those its UUID names,
and those whose week resets at its time of week, which for an account known by its UUID
no UUID names.

### The owner's names for accounts

The usage rows and the quota samples hold ids and nothing that names them, so the owner
names them, and Valkama keeps the names in the store's `quota_account_names` table:
`account`, the key a name is given to, `name` and `updated_at`, the UTC time of the write
to the millisecond. A key is one of two:

- an account's key, as the `seat` dimension and the quota answer give it: its
  organization, a slash, and its UUID or `weekly:` with the time of week its week resets,
  `<ISO weekday>T<HH:MM>Z` in UTC;
- an organization's id alone. Its name labels the organization, and each of its accounts
  that has no name of its own.

An account known by its UUID also answers to the name given to its weekly-reset key, so a
name given before the UUID turned up stays with it. A key with no name has no row.
Settings writes the name; the Analytics page on every device and the quota alerts read it,
and the store's snapshots and restore carry it with the other quota tables. Other server
modules read it through `server.quota.names.names_of(conn, keys)`, which answers the names
of any number of keys in one query, by key, leaving out one with none.

| Route | What it does |
| --- | --- |
| `GET /api/quota/account-names` | every name: `{"names": {"<key>": "<name>"}}`, `{"names": {}}` until one is given |
| `PUT /api/quota/account-names` | `{"names": {"<key>": "<name>"}, "replace": true}` names each key given, or with an empty name takes its name away, in one transaction, and answers every name then stored in the read's shape. `replace` may be left out and is `true`; with `false` a name is stored only for a key that has none, and an empty one changes nothing |

A name is one line: its runs of spaces and line breaks are collapsed to one space and its
ends trimmed, and what is left is at most 80 characters, counted as characters rather than
UTF-16 units, with no control character. A key is 1 to 512 characters with no NUL, and one
with a slash is an account's key as above. A write that breaks either rule, names more than
1000 accounts, or carries a field other than `names` and `replace` is refused whole with
`400`, `{"error": {"code": "invalid_request", "message": "<why>"}}`, and changes nothing.
The read answers under the `Host` rule alone; the write takes the browser's credential, as
the quota settings do.

A device that kept names of its own, as builds before this one did in the settings each
browser and the desktop app keep, writes them once with `"replace": false` the first time
it opens Settings or Analytics, so a name given since on another device stays, and drops
them once the write succeeded. A write that failed leaves them for the next open.

A quota alert names the account by the name the owner gave it, else by its organization's,
before the share spent, and says no name where there is neither, nor where the owner chose
notifications whose text reveals nothing of the work.

### Collecting all day

Readings, the poll and the quota alerts live in the listener. One that login started holds
the port and loads the server on the first connection, so until then nothing is read. With
collecting on, the autostart entry carries `--collect` and the server loads at login:
`valkama launcher autostart enable --collect`, or the switch in Settings. The entry is the
only record of it. `--no-collect` and the switch's off state return the entry to loading on
the first connection, and `valkama launcher autostart disable` takes it out.

| Route | What it does |
| --- | --- |
| `GET /api/quota/collecting` | `{"available": true, "on": false, "autostart": "enabled"}`: `autostart` is the entry's state as `launcher autostart status` names it, or `unmanaged` for a listener the managed launcher did not start |
| `PUT /api/quota/collecting` | takes `{"on": true}` or `{"on": false}`; a listener that is not `available` refuses with 400, and an entry that cannot be written with 409 |

A listener loaded this way also keeps the desktop app's
[icon by the clock](guides/desktop-and-tray.md#the-apps-own-icon) up.

### The poll of the usage endpoint

The `poll` source asks the usage endpoint Claude Code's `/usage` reads, for the account
Claude Code is signed in to on this machine. It is off on a clean install and runs only
after the owner of the installation switches it on in Settings: the endpoint is
undocumented, and Anthropic's terms do not explicitly permit this use of it. Only the
listener runs it, and switching it on or off there takes effect at once, with no restart.

| Route | What it does |
| --- | --- |
| `GET /api/quota/settings` | the owner's quota settings: `{"poll": false}` until switched on |
| `PUT /api/quota/settings` | replaces them and starts or stops the poll in the listener; an unknown key is refused and a missing one takes its default |

The read answers under the `Host` rule alone; the write takes the browser's credential,
as the notification settings do.

- **The sign-in.** The token is read from Claude Code's `.credentials.json` in its home
  (`CLAUDE_CONFIG_DIR`, else `~/.claude`) for each request and held only for that
  request. It is sent in one header to `api.anthropic.com` over HTTPS, no redirect is
  followed, and it is written nowhere: not to the store, a log, the doctor's answer or an
  error's text. The poll never refreshes a sign-in. The Claude desktop app's sign-in is
  not read.
- **What is kept.** A reading is recorded as the `poll` source, by the organization the
  profile names, with the account's UUID and the plan. While polling is on, the local
  listener may include the current profile's optional `email` in the quota response for
  an exact organization and account UUID match. A shared reset is insufficient. When
  the same organization has no readings, a separate `current_login` names the signed-in
  profile and plan without attributing the work to that account. A changed or missing
  sign-in file or an expired login hides the address on the next read. The address
  lives in memory only. Turning off the poll removes it from subsequent reads.
  The display name, samples, status file and diagnostic reports never carry that address.
- **The pace.** Five minutes while a usage segment of the organization ended in the last
  ten minutes, fifteen otherwise, each lengthened by up to a tenth at random. After a 429,
  ten minutes, doubled for each one in a row up to thirty, or the server's `Retry-After`
  when that is longer; after any other failure the same from one minute. A sign-in that
  was refused (401 or 403), has expired, or is missing is looked at again each minute,
  and a refused one is tried again only once the file has changed.
- **Beside the session readings.** While a `statusline` or `mod` reading of a session of
  the organization is under ten minutes old, the poll waits out the fifteen minutes from
  its last request.

`valkama doctor` reports the poll under Capabilities as `quota-poll`: off, working,
paused after a 429, sign-in refused (a 401 or 403, or an expired sign-in), no sign-in, a
failing endpoint, or switched on with no listener polling, each with what to do. It reads
the setting from the store and the poll's state from `<store>.quota-poll.json`, which the
listener writes and which names no account.

### Model prices

A request is priced from the price table of the build. Since the table changes only with a
release, Valkama can also read [LiteLLM's public price
list](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json):
once when a person presses «Update» in Settings, and by itself after they switch that on.
The switch is off on a clean install, and until one of the two happens nothing asks for the
list.

| Route | What it does |
| --- | --- |
| `GET /api/prices` | the switch, the last look at the list and the prices of the models used in the last 30 days |
| `PUT /api/prices/settings` | `{"auto": true}` or `{"auto": false}` turns the updates that run by themselves on or off; any other payload is refused with `400` |
| `PUT /api/prices/own` | adds, replaces or takes away one price the owner set: `{"price": {…}, "replaces": null}` adds, a `replaces` of `{"model": …, "since": …}` puts `price` in place of that one, and with `price` `null` takes it away |
| `POST /api/prices/refresh` | reads the list now and answers once that is done. A list that could not be read is a `200` whose `failure` says why |

Each answers with the read's shape. The read answers under the `Host` rule alone; the writes
take the browser's credential, as the quota settings do.

```json
{"auto": false, "checked_at": "2030-03-05T12:00:00Z", "failure": null,
 "models": [
   {"model": "gpt-example-5", "source": "litellm", "since": "2030-03-05T12:00:00Z",
    "prices": {"input": 1.5, "cached_read": 0.15, "cache_write_5m": null,
               "cache_write_1h": null, "output": 12.0},
    "long": null,
    "before": {"input": 1.75, "cached_read": 0.175, "cache_write_5m": null,
               "cache_write_1h": null, "output": 14.0}, "published": true}],
 "unnamed": false,
 "own": [
   {"model": "claude-example-5", "since": "2030-03-01T00:00:00Z", "until": null,
    "prices": {"input": 2.0, "cached_read": 0.1, "cache_write_5m": 2.5,
               "cache_write_1h": 4.0, "output": 10.0},
    "long": null, "state": "in_force", "instead": null, "recounting": false, "kept": 0}],
 "own_readable": true, "known": ["claude-example-5", "gpt-example-5"]}
```

| Field | Meaning |
| --- | --- |
| `auto` | whether the updates run by themselves |
| `checked_at` | when the list was last read, `null` until it was |
| `failure` | the look after that one which failed: `at` and `reason`; `null` after a look that did not |
| `models` | by name, each under the id it is listed under, without a date or a context suffix |
| `prices` | USD per million tokens for a prompt of the ordinary length, `null` for a model without a price; a kind of token with no known price is `null` |
| `long` | what a request pays for all of it once its prompt is over `above` tokens: `above` and `prices`; `null` for a model of one price |
| `source` | `own` for a price the owner set, `release` for the build's table, `litellm` for a price taken from the list, `null` without one |
| `since`, `before` | for a known price the list changed: from when the new one applies, and what it was; `null` otherwise |
| `published` | `false` for a model whose vendor gives no public price |
| `unnamed` | whether requests of the last 30 days spent tokens and name no model, so that no price can be theirs |
| `own` | the prices the owner set. `state` is `in_force`, `replaced` while a later one of theirs stands over it, `planned` or `ended`; `instead` the `source` and `prices` that would apply now without it; `recounting` whether requests it reaches wait to be recounted; `kept` how many runs keep their former cost, since their transcripts are gone |
| `own_readable` | `false` while the file of those prices cannot be read: none applies, and a change is refused |
| `known` | every model the records or the price table name, for a field to offer |

- **The request.** One `GET` of a fixed address on `raw.githubusercontent.com` over HTTPS.
  It carries no query and nothing about this installation, and no redirect is followed.
- **What it changes.** A model with no price takes the list's for all its requests. A known
  model whose price the list gives differently takes the new one from the moment that was
  noticed, since the list has no dates, and its earlier requests keep their cost. A model, or
  a kind of token, the list does not name keeps what it has. A later release's own price
  replaces a fetched one from the release's date.
- **The owner's own price.** `price` is `model`, `since`, `until`, `prices` and `long`, all
  present, the times with their offset from UTC. It applies to the requests made from `since`
  up to `until`, or on with `until` `null`, instead of the price of the list and of the
  release, which are still followed under it. The multipliers of a request's speed and region
  apply over it as over theirs. `cache_write_5m` and `cache_write_1h` may be `null`: a request
  with such tokens then has no cost. A price with no end gives way to a later one of the same
  model while that lasts; two that start together, or one that starts before the end of
  another, are refused. A refusal is a `400` whose `error` has the code `own_price_refused`,
  the `field` (`model`, `since`, `until`, `prices.input`, `long.above`, …), the `problem`
  (`missing`, `invalid`, `negative`, `before_start`, `overlap`, `gone`, …) and, for an
  overlap, the start of the other price as `about`.
- **A change of an own price** reaches the requests already recorded in its time and no
  others. The background reader reads their runs again, each request priced by what was in
  force when it was made. A run whose transcript is gone keeps the cost it has.
- **The costs already recorded.** The background reader prices the runs of a model that had
  no price once more, a few at a time, so their cost appears after the answer.
- **The pace.** With the switch on, the list is read once a day, at once when a model without
  a price comes into use, and an hour after a failure. Only the listener does it.
- **What is kept.** The switch, the fetched prices and the last look stand in
  `<store>.prices.json` beside the store. Without the file the build's table prices alone.
  The owner's own prices stand in `<store>.own-prices.json`. A file there that cannot be read
  is left as it is.

`valkama doctor` reports a model that spent tokens and has no price, in the table or in that
file, under `usage-prices`.

### A space without its items

`GET /api/planning/space` takes `data_scope_id` and `space_key`, of the main store or an
attached one, and answers what a card, a new task and the space's settings need of a
space, without the items beside them: `planning_space` and `workflow` as the whole read
below gives them, and `labels`, each label the space's own items carry with how many carry
it. Any other parameter is refused with 400.

`GET /api/planning/space/parents` takes the same two and answers `parents`, the space's
open goals and stages by number, which a choice of a parent offers: each with `work_item_id`,
`reference`, `number`, `title`, `kind`, `parent_id`, `open`, `state` and `container_state`, as
its row in the whole read has them.

What a card shows of its own item it reads from the item: the full form of the card's read
through the exact space scope carries `timing`, as the item's row in the whole read does, and
`parent_kind` beside `parent`, the kind of the item over it or `null` for a root. An open
item's `timing` says since when it stands in its state (`state_since`, `null` for an accepted
goal or stage) and when anything last happened on it (`last_activity_at`). For a goal or a
stage that is the newest over everything under it, at any depth and in any state, as in its
row of `goal-volumes`, and `last_activity_of` is the reference of the item it happened on,
`null` for the goal or the stage itself.

### The space's stream

`GET /api/planning` answers a space's whole read model, and
`GET /api/events?view=planning` sends it again as an unnamed event each time it
changes. Both carry `revision` first: the SHA-256, in hex, of the model's compact JSON
without it. Two reads that answer the same model carry the same revision, and any
difference in what the model says, an item, a link or `live_work`, changes it. Each
frame of the stream also names it as its event `id`.

The page reads the space and only then opens its stream, with that read's revision as
`since`. When the model still has that revision, sending it would repeat the read, so
the stream sends this short event in its place, and its first frame is the next change:

```text
id: 3f9c…
event: current
data: 3f9c…
```

A change that landed between the read and the stream gives the model another revision,
and that model is the stream's first frame. `since` is taken once, not empty, and only
with `view=planning`; any other use of it is refused with 400.

Streams open on one space, with the same `project` or none, share one read of the model:
each change is read once, and every one of them hears it. The live-work frame is shared
the same way between streams that ask alike for `turns`.

A browser that lost the stream reconnects to the same address by itself and sends the
last event's `id` as `Last-Event-ID`. A request that carries that header is sent the
model whatever `since` says: the page may by then hold a model newer than the read the
address names, and it takes the first frame after a dropped connection as news even
when that frame says what the page has.

### The live-work frame

The browser asks for the session's own turn with `turns=1` on both the
`live` and `planning` streams and with `"turns": true` in a pin request.
Without that opt-in the server omits the optional `turns` field. Pages open
across an upgrade can keep reading the original strict frame.

One small read says where work is going on now, across every space of the primary
store. The interface's side panel draws it, and the picker of
[mentions](#mentions) offers its rows first. It reads every open item and every
[pinned](#pins) one in one query and gives each the state a graph moves by
(`working`, `held`, `waiting` or `quiet`). Beside the items it lists the sessions
that work or wait on none of them. It carries no history and no time that moves, so
it changes only when a state does: with a write to the store, with a client writing its
transcript or falling silent, and with a session's title. Attached stores are not read.

```json
{"spaces": [{"key": "MAIN", "name": "Main",
   "projects": [{"project_id": "example-project", "display_name": "Example project"}],
   "default_project": "example-project",
   "rows": [
     {"reference": "MAIN-4", "title": "Structured answers", "kind": "goal", "parent": null,
      "state": null, "agents": 0, "long": false, "asks": false, "since": null,
      "quiet_since": null, "executor": null, "pinned": false, "state_name": "",
      "is_terminal": false, "open": true, "container_state": "in_progress",
      "updated_at": "2026-10-28T08:00:00Z"},
     {"reference": "MAIN-12", "title": "Answer a review in one form", "kind": "task",
      "parent": "MAIN-4", "state": "working", "agents": 2, "long": false, "asks": false,
      "since": "2026-11-04T10:08:12Z", "quiet_since": null,
      "executor": {"session": "6f1c2a8e-0000-4000-8000-000000000002", "agent": null,
                   "opened_in": "ide", "opened_host": "vscode", "family": "claude",
                   "state": "live"},
      "pinned": false, "state_name": "Dev", "is_terminal": false,
      "open": true, "container_state": null,
      "updated_at": "2026-11-04T10:15:00Z"},
     {"reference": "MAIN-15", "title": "Read the answers back", "kind": "task",
      "parent": "MAIN-4", "state": "waiting", "agents": 0, "long": false, "asks": true,
      "wait_reason": "permission", "since": "2026-11-04T10:11:30Z", "quiet_since": null,
      "executor": {"session": "6f1c2a8e-0000-4000-8000-000000000003", "agent": null,
                   "opened_in": "terminal", "opened_host": "", "family": "claude",
                   "state": "live"},
      "pinned": false, "state_name": "Dev", "is_terminal": false,
      "open": true, "container_state": null,
      "updated_at": "2026-11-04T10:05:00Z"},
     {"reference": "MAIN-13", "title": "Tell other work", "kind": "task",
      "parent": "MAIN-4", "state": "quiet", "agents": 0, "long": false, "asks": false,
      "since": null, "quiet_since": "2026-11-03T18:02:11Z",
      "executor": {"session": "6f1c2a8e-0000-4000-8000-000000000004", "agent": null,
                   "opened_in": "", "opened_host": "", "family": "claude",
                   "state": "live"},
      "pinned": false, "state_name": "Dev", "is_terminal": false,
      "open": true, "container_state": null,
      "updated_at": "2026-11-03T17:40:00Z"},
     {"reference": "MAIN-7", "title": "Old migration", "kind": "task", "parent": null,
      "state": null, "agents": 0, "long": false, "asks": false, "since": null,
      "quiet_since": null, "executor": null, "pinned": true, "state_name": "Done",
      "is_terminal": true, "open": false, "container_state": null,
      "updated_at": "2026-10-02T12:00:00Z"}],
   "sessions": [
     {"session": "6f1c2a8e-0000-4000-8000-000000000001", "title": "Compare two exports",
      "folder": "example-project", "state": "working", "long": false, "asks": false,
      "agents": 1, "since": "2026-11-04T10:02:40Z",
      "executor": {"session": "6f1c2a8e-0000-4000-8000-000000000001", "agent": null,
                   "opened_in": "ide", "opened_host": "vscode", "family": "claude",
                   "state": "live"}}]}],
 "elsewhere": []}
```

| Field | What it holds |
| --- | --- |
| `key`, `name` | the space |
| `projects` | the projects the registry binds to the space, each with its `project_id` and `display_name`, the default one first and the others by id; empty when none is bound, and `null` when the registry could not be read |
| `default_project` | the `project_id` of the space's default project, `null` when no project is bound or the registry could not be read |
| `rows` | the space's rows, in the order they are drawn |
| `sessions` | the sessions under this space that work or wait on no row, freshest first |
| `elsewhere` | the same list for sessions whose folder lies under no space |
| `turns` | optional map keyed by a session id already in the frame. Each entry describes that session’s own turn, independently of its subagents. `state` is `working` during an observed turn or `waiting` after a recorded turn end or while a notice needs a reply. Only the notice includes `wait_reason`. `since` dates the session’s last turn event. With no entry, the session’s own activity is unknown. |
| `reference`, `title`, `kind` | the item |
| `parent` | the reference of the item's parent, which is then a row of the same space, or `null` |
| `state` | the live state: `working`, `held`, `waiting`, `quiet`, or `null` for a row with no live work |
| `agents` | the live subagents placed on this item, by the order usage counts by (see [How much work an item took](#how-much-work-an-item-took)), each on one item; a number in a label or a packet counts here only for an item in work or held by the same session; a session's own run is not counted, since `state` already says it |
| `long` | for a `waiting` row, whether its session has been silent for more than 4 hours; `false` for any other row. It turns once and is no time |
| `asks` | whether a client notice in an open turn is still waiting for the person |
| `wait_reason` | only while `asks`: `permission` for a permission prompt, `question` for a question the client asks or a client elicitation, `quota` when continuation after a usage limit needs confirmation, or `unknown` when the notice supplied no type. `since` dates that notice. The planning read model carries the same reason in `live_work` and dates it with `asked_at`. |
| `since` | for a `waiting` or a `working` row a session stands behind, when that session began what it is doing now: its last prompt or notice while its turn is open, or the end of its last turn. Only the session's own lifecycle events move it. `null` for any other row |
| `quiet_since` | for a `quiet` row, when its session last gave a sign of life; `null` otherwise. It does not move while the row stays quiet |
| `executor` | the session the row's state comes from, as a holder is read (see [Who holds a claim or a step](#who-holds-a-claim-or-a-step)), so a client can open that session from the row; `null` for a row with no live work and for one only an attempt Valkama runs moves |
| `pinned` | whether a person pinned the item |
| `state_name`, `is_terminal` | the item's workflow state, as a link names the state of its other end; an accepted open goal or stage has an empty `state_name` |
| `open`, `container_state` | as an item record has them (see [The work model](#the-work-model)) |
| `updated_at` | when the item last changed, as its card says it. Only a write to the item moves it, so a frame read again over an unchanged store keeps it |

A session of `sessions` or `elsewhere`:

| Field | What it holds |
| --- | --- |
| `session` | the session's id, which a click opens (see [What a click opens](#what-a-click-opens)) |
| `title` | the name its client shows for it, or `null` when there is none to read |
| `folder` | the last part of the folder that places it (see below), or empty |
| `state` | `working` while a turn of its own runs or it has a live subagent, else `waiting` |
| `long` | for a `waiting` session, whether it has been silent for more than 4 hours |
| `asks` | for a `waiting` session, whether it stopped in the middle of a turn to ask a person |
| `wait_reason` | only while `asks`, with the same client-reported reason and `since` as an item row |
| `agents` | how many live subagents it has |
| `since` | when what it is doing now began: its last prompt or notice while its turn is open, else the end of its last turn. Only the session's own lifecycle events move it |
| `executor` | where the session is open and whose settings cover it, as a holder has (see [Who holds a claim or a step](#who-holds-a-claim-or-a-step)) |

**Which rows.** An open item whose state is `working`, `held`, `waiting` or
`quiet`; a pinned item, open or closed, whatever its state; and every parent of
those, so that `parent` always names a row. A `quiet` row is one whose session has
been silent for more than a day; it is shown, muted, so a claim nobody works on is
seen. Each item is one row, so a goal or stage is its group's heading with its
own state. A space with no rows and no sessions is not in the
frame.

**Which sessions.** A session that is active, was heard from within the last day,
is at work or was ever given a prompt, and none of whose work is a row: neither an
item it holds or stands on, nor one a live subagent of it is placed on. A session
that works on an item is seen through that item's row and is not listed twice. One
opened and left with no prompt waits for nobody and is not listed, and one that
ended or fell silent for more than a day leaves the frame.

**A session's title.** Claude Code writes the name it shows for a session into that
session's transcript, and the frame reads it from the end of that file: the name a
person gave, or else the one the client made. It may say what the person asked for,
so it is computed for the frame and kept nowhere: it never enters the store, a log
or a diagnostic. Nothing else of a transcript's content is read for the frame. Codex keeps
its thread names in an index beside its rollouts, which is read the same way; another client's
files are not read. A session with no such name goes by the label the store has for it, else
has `title: null`. Turn results name a session from the same place.

`GET /api/planning/sessions?session_id=<id>&session_id=<id>` gives that name for up to 200
sessions at once, and it is where a page learns what to call a conversation it draws. Each entry
of `sessions` has `session_id`, `title` (`null` where the client gave it none), `folder`, the last
part of the folder it works in and never a path, `client` (`claude`, `codex` or `other`) and
`started_at`. The entries follow the order asked. A session the store has no record of is left
out. A read with neither `session_id` nor `q`, with both, or with more than 200 sessions is
refused with `invalid_request`.

`GET /api/planning/sessions?q=<text>` finds up to 8 of them for a person who knows the name and
not the id, in entries of the same shape. Every word typed has to be found, by its start, in the
title or the folder of one of the 300 sessions heard from last; four or more characters that
start an id find that session however old it is. The ones whose title holds every word come
first, then those known by their folder, and those with no title last, the freshest first among
equals. Subagents are not found. A search reads the same names from the same files and keeps
nothing.

**Order.** Spaces by key. In a space, a row that is another row's parent is a
group: the groups come first, by the place of their state in its workflow and
then by number, each followed by its own rows, and then the rows with neither a
parent nor rows of their own. A group has no urgency or start of its own in the
queue's sense, and its number is its age. Rows that are not groups stand by number, so a change of state does
not move a row, and a pinned row stands at its number among the others. The frame
is already in order, and a client that lists it as it came does not sort it. The
interface's side panel draws its own order from it: the rows at work, freshest
`updated_at` first; the rest folded or apart (see `DESIGN.md`).

**`sessions` and `elsewhere`.** A session is placed by its first folder that is
not empty: for Claude Code the folder its transcript names, then its
`opened_folder`, then its `cwd`; for Codex its `opened_folder`, then its `cwd`. The
project whose root is the longest one that contains that folder holds it, compared
as the platform compares paths (on Windows without regard to case) and without
following links, and the session's space is the space that project is bound to in
this store. A shorter root does not stand in: a session under a project that binds
no space here is in no space, even inside the root of one that does. Such a
session, and one whose folder lies under no root, is listed in `elsewhere`.
Analytics counts a session's work on no item to the project of the same place (see
[What agent work spent in a period](#what-agent-work-spent-in-a-period)). This
places a row and nothing more: nothing is written, nothing is routed, and no
binding is ever inferred from a folder.

**How it arrives.** There is no route to poll. A stream opened with
`GET /api/events?view=planning`, with or without an exact scope, carries the frame
as an event of its own beside the space's read model, and `view=live` is a stream
that carries only that event:

```text
event: live
data: {"spaces": [...], "elsewhere": []}
```

A stream sends the frame when it opens and again only when the frame differs from
the one it sent last. The frame is read from the primary store, not from the store
of the space the stream follows. It is computed at most once every 2 seconds and at
the stream's 60-second reread; a change that lands sooner is computed when the 2
seconds have passed. `view=live` takes no scope: with one it is refused as any view
other than `planning` is. A page whose space stream is open takes the frame from
that stream, and a page with none opens `view=live`, so a tab holds one stream.

The start is the one exception, and it is bounded. A space stream opens only after
the space has been read, which on a large space takes seconds, so the shell opens
`view=live` as it starts, before it knows what it shows. That stream lives only
until a space stream has delivered its own `live` event, and then closes; the list
is never without a source between the two. When the shell turns out to show a page
with no space stream, the same stream stays open as that page's. The start happens
once per tab: a space stream that drops and reconnects does not open it again.

### Stopping a launch

`POST /api/execution/stop` requires `work_item` and the selected attempt's
`execution_id` from execution history. It asks to end that attempt's agent
client along with every process it started. The item keeps its claim and history.
A refused stop returns 422 with `"error": "launch_refused"` and a `message`
explaining the refusal. No process is stopped if the attempt ID is missing,
the selected attempt is no longer current, or the launch is still starting
or already being stopped. Otherwise the response is 200 with the launch's `reference`, `launch_id`,
`execution_id`, `session_id` and `client_session_id`, and the fields that say what
came of it:

| `stopped` | `exit_code` | Meaning |
|---|---|---|
| `true` | the code it exited with | The stop saw the process end. Its attempt is recorded `cancelled`, unless its client had delivered its result before it went: then the attempt is judged by that result, as an ending the server sees by itself is. `tree` is `false` when not every process the client started was seen to end, and the item's note says so. |
| `false` | the code it exited with | The process had already ended when the stop came, before the server saw it. The stop did not end it, and the attempt keeps its own verdict, recorded as if the server had seen it end by itself. |
| `false` | `null` | Not confirmed: the process was not seen to end. `failed` is `true` when stopping its processes raised, and absent when they were asked to stop and the client still runs. Nothing about the attempt has ended. The server still watches the launch: it can be stopped again, and its end is recorded when it comes, as the stop's unless its client delivered a result first. The item gets a note that the stop is not confirmed. |

An unconfirmed stop whose kill raised, with the identifiers shortened:

```json
{"reference": "MAIN-12", "launch_id": "launch-…", "execution_id": "…",
 "session_id": "…", "client_session_id": "…",
 "stopped": false, "exit_code": null, "tree": false, "failed": true}
```

A stop that ended the process also carries the `cwd` it ran in. The web client tells
the owner beside the Stop button when a stop was refused or is not confirmed; a stop
with an exit code needs no word there, since the attempt's record says how it ended.

### Pins

A person pins an item to keep it in the side panel whether or not anyone is
working on it. Pins live in the store, one per item, so the browser and the desktop
app show the same ones. Only the interface pins: no tool does.

`POST /api/planning/work-item/pin` takes the browser's credential and
`{"id": "MAIN-20", "pinned": true}`, or `"pinned": false` to remove the pin, and
answers with the [live-work frame](#the-live-work-frame) as it now stands. `id` is
a reference or a work item id of an item in the primary store; another is
`not_found` (404), and a `pinned` that is not a boolean is `invalid_request` (400).
A pin that is already as asked writes nothing.

A pin is the person's own list and not a change to the item: it writes no history
event, changes no revision and takes no `expected_revision`. The call is recorded
with its identity, as every write is, and it is never told to an agent: it is not
in `from_person`, in a notice or in a wake.

A pin outlives the item's close. A pinned closed item stays a row, with
`is_terminal: true`, until a person removes the pin; reopening the item makes it an
open row again. A merge gives the survivor the pins of the items merged into it, a
deleted item takes its pin with it, and an export carries the pins as
`planning.pins`, each `{"reference": "MAIN-20", "work_item_id": "…", "pinned_at": "…"}`.

### Watches

A watch is a condition an agent session sets on a work item, which Valkama reads for it
and which wakes that session once when it holds. The batch's `watch` group sets one,
`watch_cancel` ends one and `signal` fires those that wait for a signal; the
[skill's reference](../server/skill/valkama/references/watches.md) gives the fields.
Each is a row of `work_item_watches`, waiting until it fires, expires or is cancelled;
the item's record lists the waiting ones in `watches`, each with `watch_id`, `on`,
`condition` in words and its key and values in `condition_message`
([Texts the service composes](#texts-the-service-composes)), `action` (`wake`, `to_triage` or `ask`), `wakes` (`all` or
`setter`), `by` (`session_id`, `agent_id`), `since`, `expires_at`, `state` and
[`wake`](#whether-a-watch-wakes-its-session). Its history
records `watch_set`, and `watch_fired`, `watch_expired` or `watch_cancelled` with the
detail `<watch_id> <outcome>`, the outcome followed by `; note (untrusted text): …`
where a signal carried a note. A watch whose condition or action another build wrote is
listed under the name it has, `on` or `action`, and does nothing until its time runs out. Each of these events, read on the item, carries `watch`,
the words a person reads it in, from the row of the watch its detail names:
`condition` (as `condition_message`), `action`, `outcome` (as `outcome_message`, `null`
while it waits or for one that ended before schema 33) and `note` (or `null`). An event
whose watch is gone carries none. A watch set to `to_triage` moves its item with the note
`a watch fired: <watch_id>`. So does the return of a [blocked task](#outcomes-nobody-took-up),
with `a watch ended: <watch_id>` where the watch expired.

A watch fires once: the UPDATE that ends it requires it to be waiting, and its event
and its action are written in the same transaction. A state and an answer are read at
the end of the write that makes them, whichever path wrote its `transitioned`, `opened`,
`awaiting_confirmation` or `request_answered`, and again at every pass of the sweep, as they
stand then; a moment, a silence, [the other sessions' end](#watches-on-the-other-sessions) and an
expiry are the [sweep's](#the-planning-sweep), and
a condition outside Valkama its [checks'](#conditions-of-the-world-outside).
A watch that expires carries its action out as one that fired does: what it waited for did
not come, and somebody must hear of it. `to_triage` moves only an item the watch still speaks
for: open, held by nobody else, and neither taken, moved to another state nor accepted by
anybody but the watch's session since the watch was set. Otherwise the item stays, and the
outcome, which the item's holder hears too, says why (`held`, `overtaken`). A lease that ran out is
nobody's decision. `ask` puts no question on a closed item.

A close of the item ends every watch left on it (`item_closed`) and does none of their
actions: cancelled where the session that set the watch closed the item, and expired, which
wakes that session, where anybody else did. An agent's `delete_work_item` is refused while a
watch of another live session waits on the item: close it as `cancelled` instead. A session that
ended, or was silent past its lease, stops no delete. A person's delete always passes: each
watch of another live session ends as expired with `item_deleted`, on the goal or stage over the
item or, with none, on an item that session worked on, and wakes it; the others go with the item.
That item's history keeps the line, and its `wait_outcomes` leave it out: it says nothing of its work.

A [merge](#merging-items-that-are-one-change) ends no watch: those on the merged item wait on
the survivor. A task converted into a goal or stage leaves its watches on the new task its work
went to, and those for a state of the task itself or for silence on it wait for the same of the
new one. A wait that left an item so is still found by that item's number: a `signal` sent to it
fires the watch, or brings back the put-off work, where that stands now, and the session that
set the watch cancels it by it. A watch of the same name that never stood on that item is not fired.

A goal or stage is waited for by `ready`, which it comes to once accepted and open,
`awaiting_confirmation`, once all work under it is closed, `completed`, `cancelled`,
`deferred` and `triage`; a task by any state its workflow lets it come to. Any other state
is refused as it is set, with what to wait for instead. A `silence` on an item is counted
from the last act of a person or an agent on it, a commit included; what Valkama writes by
itself, such as a claim it released, does not break it. A `quota` moment is the reset of the
account the calling session works under, which `condition` names; where the store does not
know that account, the watch is refused, and `at` takes the time.

A fault of Valkama's own in reading one condition, or in carrying out what it brought, stops
neither the write that met it nor any other watch. It stands in the watch's `checked`, with
the `error_message` `broken` and when it is tried again, and `valkama doctor` counts such
watches (`conditions-broken`); what came is kept and carried out later. After a day of the
machine's work with six tries the watch ends: `unreadable` where the condition could not be
read, or its own outcome with what was not done.
What a watch's action writes fires no other watch in that write; one that waits for the
state it brought fires at the sweep's next pass. A watch's end wakes the session that
set it, where its client is still open, whatever else it hears of the item, outside the hourly limit of other sessions'
wakes, and the item's other holders within that limit, unless `wakes` is `setter`.

Refusals: `watch_impossible` (400) for a condition that cannot come or has come
already, `condition_unreadable` (400) for one of the world outside that could not be read
as it was set, `watch_session_limit` (429) past 10 waiting for one session,
`watch_item_limit` (429) past 20 on one item, `watch_needs_session` (403) for a call
that proved no agent session, `watch_not_found` (404), `watch_not_yours` (403) for an
agent cancelling another session's watch, and `signal_unexpected` (409) for a signal that neither a
waiting watch nor the put-off item expects. An early signal is not kept, so the watch comes
first. The answer to a watch on a signal, and to a put-off until one, gives the command
in `send`: `command`, one line that Git Bash and PowerShell both run as it is, by the full path
of the installed launcher, and `argv` for a program, neither of which needs `PATH`. A path with
a character a shell reads as its own is given by its short Windows name; on a drive that keeps
none it is quoted, which PowerShell does not run, and `argv` is what is left.
`valkama signal <item> <name> [--note <text>]`
sends a signal from the command line and exits 1 on a refusal. Its answer is `signal`,
`fired` (the watches) and `returned` (whether the put-off item came back, or its owner was
asked).

#### Whether a watch wakes its session

`wake` on a waiting watch says whether its session can be woken: `{"will": true, "until": "…"}`,
or `{"will": false, "reason": "…"}`. It is read from what the client hooks leave beside the store
([the watcher](hook-contract.md#the-watcher)) and written nowhere, so it holds as of the read. A
client closed later wakes nobody. The answer to the batch's `watch` adds `text`, the same in words
for the agent, which names `defer` where nobody is woken or the watch may outlast `until`, and
says to a subagent that its session's main conversation is the one woken. Beside `wake` that answer
carries `gives_back`, `{"will": false, "text": "…"}`, when the item stands blocked or put off by
somebody else's decision, so that [what the watch brings leaves it there](#outcomes-nobody-took-up).
Where a person made that decision, neither text names `defer`: they tell the agent to ask. A
move into a blocked state says the same in `warnings` when only watches of other sessions wait on
the task.

| `reason` | When |
|---|---|
| `notices_off` | `notify` is off |
| `codex_off` | no executable is set for [Codex wakes](guides/client-hooks.md#idle-codex-notifications) |
| `no_hooks` | the session left no trace of the hook that waits, or its client has none |
| `one_turn` | the client prints one turn and exits |
| `client_closed` | the session ended; on a card only |
| `stopped` | the waiting process ended, at its `timeout` or with its client, and no turn has started another; on a card only |

For Claude Code `until` counts from the `timeout` the hook is registered with, less the hour a
watcher may already have waited when a turn ends. A Codex wait lasts as long as the watch does.

#### Conditions of the world outside

A watch's `on`, and the `on` of a put-off's [`when`](#putting-work-off), takes three kinds
that Valkama itself reads over the network: `github`, `package` (npm and PyPI) and `http`, a public
`https` page or its JSON. The [skill's table](../server/skill/valkama/references/watches.md#setting-a-watch)
gives the fields of each form; a wrong call is answered with the same forms. `every_minutes`,
5 to 1440, sets how often one is read.

**As it is set** it is read once, before the write and outside any transaction, at most five
conditions a call and ten seconds an address. One that has come already, or cannot be read,
is refused and nothing is written; a page waited for by `url` alone may answer 404. The
answer to an agent carries `untrusted_preview`, the start of a page's text, beside the
condition, and never again after that. A waiting watch and `deferred.when` carry `checked`:

| Field | What it says |
| --- | --- |
| `at`, `next_at` | when it was last read, and when it is read next |
| `seen`, `seen_message` | what stood there, in words and by its key and values; `null` before the first read |
| `error`, `error_message`, `error_since` | why the reads since that moment failed; `null` while they do not |
| `off` | only on a [script](#scripts-as-conditions), and only as `true`: the owner switched the scripts of agents off, so it is not run |
| `unrun_since` | only on a script whose run is more than 15 minutes of the machine's work overdue: when it last ran |

**While it waits** one process of the store reads what is due, once a minute, on a thread of
its own (`valkama-condition-checks`) in every process that runs the
[planning sweep](#the-planning-sweep), under the lease `condition-checks`. The same address
asked by several conditions is read once a pass. The outcome is written as a call of
`valkama` under the tool `condition-check`, only while the row is the one that was read, so
two checks at once bring one outcome.

| What a read finds | What follows |
| --- | --- |
| it came | the watch fires, the put-off work comes back |
| it never will, such as a pull request closed without a merge | the watch expires, the put-off work comes back, with that outcome |
| no answer, a timeout, a 5xx, a 403, another shape | nothing: it is read again after 5 minutes, then twice as long each time up to an hour. After six failures in a row over 24 hours of the machine's work it ends as `unreadable` |
| 401, 404 or 410 on two reads in a row | it ends as `unreadable`, `gone`; for a page waited for by `url` alone 404 and 410 mean not yet |
| GitHub's limit on requests | it waits until the limit resets, which is no failure |

The checks of a commit count as finished on two reads that found the same finished set, so
a check added late is not missed. An expiry that passed while the machine was off waits for
one check first.

Requests are reads with the client name `valkama` and nothing about the machine or its
owner. An address is resolved first and refused unless every address it has is public, on
each redirect too, and the connection goes to the address that was checked. GitHub is read
through `gh` where it is installed and signed in, and otherwise as anyone may read it;
Valkama neither stores nor writes down its token.

`POST /api/planning/work-item/watch/cancel` takes the browser's credential and
`{"id": "MAIN-20", "watch_id": "…"}`, cancels that waiting watch whoever set it, and
answers with the watch as it ended: `state: "cancelled"`, `ended_at`, `outcome` and
`outcome_message`.

#### What a waiting watch means for its task

A waiting watch is the task's own wait when the session that set it held the task, by its claim
or by a step, as it set the watch or took it since, and nobody else took the task, moved it to
another state or accepted it since the watch was set. A lease that ran out decides nothing. A
watch of anybody else is that session's wait alone, and so is a watch for a state of the very
item it stands on, which only work on the task brings. While a task waits for itself:

- `awaited` names what for, on the item, its card and every row;
- `work` says that it waits (`watch`), so a live session that holds it does not lose it as
  [idle](#who-works-on-a-task). The lease itself is no longer for it: the session's end or
  silence releases the task;
- once nobody holds it, the queue does not give it (`withheld`: `watch`) until the watch ends,
  or until another watch of the same session on it ended and that session has not heard: what
  came is then for whoever takes the task next. A wait for a `signal` stops keeping it a day
  after the session that set it ended, or, for one that never said it ended, a day after its
  [lease](#who-holds-a-claim-or-a-step) would have lapsed: the process that was to send the
  signal may have gone with it, and nobody would know. A condition Valkama reads itself keeps
  the task as long as it waits;
- a claim by its number is let through, and its answer names each condition that still waits:

```json
{"left_waits": [{"watch_id": "…", "condition": "on the signal key-came",
                 "expires_at": "2026-12-08T09:00:00Z"}]}
```

#### Outcomes nobody took up

A session whose client was closed hears nothing, and work that comes back from being
[put off](#putting-work-off) wakes nobody, so what either brought stays with the item.
`wait_outcomes` lists both together, in the order of the history, since the item was last
taken, by a `claimed` or `taken_over` of its history; a launch's claim, made before its agent
runs, does not count. A goal or stage is never taken: a taking of work under it ends its list.
Nothing more is stored for it. Each entry has:

- `event_id`: the history event that says it;
- `source`: `watch`, `put_off` for a return, `question` for the owner's answer that put a blocked
  task back in the queue, or `block` for a block nobody came back to;
- `condition`: what was waited for, in words; for a return, what the move that put it off
  said, `until 2026-12-01: the vendor answers by then`, absent where the history has none;
- `state`: `fired` when the condition came, `expired` when the wait is over without it. A
  cancelled watch brings nothing;
- `at`, `outcome` in words, `outcome_message` with its [key and
  values](#texts-the-service-composes), `null` for a key this build does not know, and `note`,
  a process's untrusted text, when there is one.

A watch says `state` by its own row. A return has only its event and the row beside it
(`work_item_return_outcomes`), so its state follows from the outcome's key: the keys that say
the condition did not come are `ran_out`, `deleted`, `closed`, `cannot_come`, `unanswerable`,
`not_waiting`, `unreadable`, `github_missed`, `script_broken`, `script_never`, `script_changed`,
`script_gone`, `script_idle`, `item_closed`, `item_deleted`, `block_forgotten` and `circle`
(`composed.NOT_COME`), and every other key says that it came. A close, a
cancel or a delete of the item that put-off work waited for ends that wait as its condition
does, `put_off_item`. An outcome added later that says a condition did not come is named in
that set. A key the build does not know reads `expired`, with the event's own line. A return
of a build before schema 37 has no such row, and its key and values are read from its line.

The answer to an agent's claim of the item, or of a step of it while nobody holds the item,
carries them once more:

```json
{"left_outcomes": {"blocked_before": "the vendor's key is late", "outcomes": [
  {"source": "watch", "condition": "on the signal key-came", "state": "fired",
   "outcome": "the signal key-came came", "at": "2026-12-01T09:00:00Z",
   "untrusted_note": "in the vault"}]}}
```

A blocked task that nobody holds, by a claim or a step of a running agent, goes back to the
first `ready` state its workflow reaches, its acceptance as it was, when a watch the block stands
for has an outcome nobody saw. The block stands for a watch when the last move of the task, the
one into the block, is of the session that set the watch, or that session held the task as it set
the watch or took it since; and nobody else has moved or accepted the task since the watch was
set. Taking it and letting it go decides nothing. A person's block stands for no watch, and neither does one made before a
[merge](#merging-items-that-are-one-change) brought the watch. Any other watch leaves its outcome
on the item and moves nothing. The sweep's step `outcomes` and `claim_ready_work_item` do it, whether the watch
ended first or the holder went first, as a call of `valkama` under the tool `watch-outcome`;
`blocked_before` then holds the reason it was blocked with. So does it on a question of the work
that the owner answered or declined, under the tool `question-outcome`, when the session that
asked has not heard; a question a watch asked has no such session. It does not matter who asked it
or when: whether the block rests on it only its reason says, and whoever takes the task reads both.
A block a person made goes back only on a question asked after it, since the owner then answered
knowing of it. Somebody saw an outcome when, since the watch ended:

- the session that set the watch made a call: a `planning_write` of its own conversation, or a
  `turn_end` where its client reads a hook's answer there, which Codex does not, or where a
  `prompt` came before it. A `prompt` alone counts while its turn may still go on, as
  [live work](#the-live-work-frame) reads it. A turn that a usage limit or an error
  of the service ends as it begins leaves its `prompt` alone, since Claude Code runs
  `StopFailure` and not `Stop`; once its session is silent for 15 minutes, nobody saw the
  outcome. With `wakes: all`, so did the session that held
  the item as the watch ended. A subagent's call, `session_end` and what is recorded of a
  transcript do not count;
- somebody took the item or a step of it;
- the item moved to another state, so it was blocked or put off knowing it.

Work [put off](#putting-work-off) that nobody holds comes back on such an outcome too, by the same
rule of whose watch it is: one a merge brought does not bring it back before its day. It goes
where its day would take it, by the `then` it was put off with. Where that is the owner's to say,
as after `ask`, it stays put off until its day, with the outcome on the card.

A blocked task that nobody holds, with no open blocker, no waiting watch and no open question,
goes back the same way once neither a person nor an agent did anything on it for 30 days, a
commit included, as a `silence` is counted: the sweep's step `forgotten`, under the tool
`block-forgotten`, at most 10 in a day. Its outcome asks whoever takes it whether the reason still
holds. The owner is asked nothing. Blocked anew, it has 30 days again. A block a person made
stays until somebody undoes it.

A watch on a state of its own item puts nothing back. The end of a watch lets no hold go: a claim
lapses by the [rules of leases](#who-holds-a-claim-or-a-step).

#### Watches on the other sessions

`{"on": "sessions"}` takes no field and holds when every other top-level session on this
machine has finished. A session has finished when all of this holds at once:

- its last turn is over, or stands waiting for a person;
- it has no live subagent, no background command, monitor or background subagent, as the
  usage reader keeps them of its transcript, and no call without a result;
- nothing it waits for starts it again soon and by itself, as below;
- nothing was heard of it for 10 minutes, or for 60 where it may go on with work the store
  does not show: a client other than Claude Code, and a turn whose end no hook told.

A session that ended needs the silence alone, and so does one known only by its writes to
Planning. The session that set the watch, one that had no prompt and wrote nothing, and one last heard before the machine started do not count, and what started
before then is not taken to run. An attempt Valkama runs counts as a session at work.

A session whose turn is over may wait for something. Whether that is work depends on who
brings it, which every kind of condition says of itself:

| What brings it | Conditions | The session |
| --- | --- | --- |
| something outside or time, soon | `signal`, `script` unless the owner turned the scripts of agents off, the checks of a `github` `commit`, and a `moment`, a quota window's reset or the end of a `silence` at most 6 hours ahead | at work: it goes on by itself |
| the other sessions or a person | `state`, `answer`, `sessions`; a question it asked and a comment of its with `awaits_reply`, while nobody answered | finished: with the rest finished only a person can bring it, and two sessions that wait for each other do not keep each other at work |
| something outside or time, far off or at an unknown moment | a `moment` or a `silence` that ends further ahead, `github` `pr`, `issue` and `release`, `package`, `http` | finished |

A session's watches are those it and its subagents set, and a watch that wakes `all` counts
for whoever holds its item too. The outcome names the finished sessions that still wait, with
what they wait for: a key of the conditions above under `condition`, or `owner`, `session` and
`reply`, each with the `reference` it was asked on. What was just written for a session counts
as work for 10 minutes, the time its client needs to wake it: the end of its watch, a question
asked of it, an answer or a reply to its own, anything others wrote on an item it holds or on
what blocks one, and what a person or Valkama wrote on a goal or stage over it or on what it
follows. Past that nobody took it up, and it no longer counts. A watch of a session that ended
wakes nobody.

A transcript the reader has not read to its end leaves the condition unread, and so does a
session that waits on a condition another build of Valkama wrote: the watch
neither fires nor ends, and waits for the next pass. Agents in a cloud are not in the store,
so the outcome's text says that they are not seen; nor is a client with no hooks and no calls
to Valkama. A watch set when the others have finished
already is refused as `watch_impossible`, and the refusal says what the outcome would. Only a
watch takes this condition.

#### Scripts as conditions

An agent registers a script of its own with a command in its shell, and a condition names it by
the id the command prints, on a watch or in a put-off's `when`: `{"on": "script", "check": "k7f3"}`.
Nobody is asked. Whoever can give that command already starts programs with the owner's rights;
a client without a shell gains none, because no MCP tool and no HTTP address registers a script,
and a call that sends anything of one is `invalid_request` (400). An import contract in
`pyproject.toml` keeps the modules that register and run scripts out of every process that serves.

`valkama check add [--every MINUTES] [--timeout SECONDS] -- PROGRAM [ARGUMENT]...` runs the script
once, in the folder it is given in, and registers it only when it answers "not yet". The exit code is
the answer: 0, it came; 10, not yet; 20, it never will. Any other code, an error Python did not
catch (1) among them, a script that cannot start and one stopped by its time say nothing of the
condition. The command exits 0 with the id, or 1 with nothing written and the reason on stderr:
a script that has its answer already, one that gives none, one that changed its own code, more
than 200 files or 16 MB of code in its folder, the owner's switch, a store that cannot be written, as from a
client's sandbox, and an installation that has no way to start the runner, which is Windows' alone.
The same command with the same files keeps its id.

**What a script is held to.** The row in `registered_checks` keeps the command and the digest of
the script and of every file of code in its folder and the folders inside. The script is the first file of
code the command names, or the first file an interpreter is given; `python -m` stands for the folder it runs in, and
a command that names no script, such as `gh pr checks`, has no file fixed with it. Code is told by its extension.
Data is never held: a log named in an argument or the script's own state beside it may change. The
command prints what it fixed. `__pycache__` and `.git` are passed over, and a linked folder is held by where it leads. The files
are read before every run and after it. A difference ends every wait on the script with
`script_changed` and the script does not run; what a run answered while they changed is dropped.
Packages, modules of other folders, programs it starts and files it opens by itself are not
watched.

The program is held by its name, not by its content, so it outlives its own update. A bare name that the
account's PATH leads to the same program is kept as a name and found anew before each run. Any other program is
kept by its path, such as `python` of a project's environment. The versioned folder of a program from Microsoft Store is
never kept: such a program is registered by the name of its app execution alias, or refused where it has none.

**A run** starts as a list of arguments with no shell and no window, with the variables Windows gives
every process of the account and that account's PATH, and with no token. It ends with every
process it started after `--timeout` seconds (1 to 120, 60 by default), or once nothing waits for it. The end of
its output, 4096 characters, is the outcome's untrusted note.

**Who runs it.** `valkama watch-runner` is the one process that does, held to one per store by a
lease. The thread that reads [the world outside](#conditions-of-the-world-outside) starts it, apart from its client, while
a condition waits for a script and the runner has not passed for five minutes. It looks once a minute, runs each script
that is due once for all who wait on it and at most once in five minutes, and settles the answer by the
table above, as a call of `valkama` under the tool `script-check`. It ends by itself once nothing waits or the scripts are off, and when
the launcher names another release it starts that one's runner in its place. Nothing starts it at login:
after one the first client or window of Valkama does. A watch whose expiry passed while the machine was off waits up to 30 minutes of its work for the run it is owed.

**The owner's switch**, `agent_scripts` of the [participation setting](#writes-that-wait-for-the-owner), stops every script
at once, one that runs included. Setting a condition on one is then `watch_impossible`, a waiting one carries
`checked.off`, and put-off work comes back by its `until`.

A registered script no condition has named for 30 days is deleted by the
[planning sweep](#the-planning-sweep).

A build at schema 36, which no release carried, ran a script once the owner had approved its
text. Schema 37 took that approval away with everything that served it. A watch such a build set
on a script stays in the record and the history with its command. One still waiting runs nothing
and ends when its time runs out. One whose script broke (`script_broken`) stays in `watches` until its
`expires_at`.

### Subscriptions

**Since 2.6.** An agent session hears what other sessions write on the items it
holds (see the [hook contract](hook-contract.md#another-agent-sessions-news)). A
session that depends on an item it does not hold subscribes to it, and hears that
item's news as a holder would, a person's acts there included, though those wait
for its next tool call and never wake it; it unsubscribes when it no longer needs
the item.
There is no tool of its own: the `subscribe` group of `apply_work_item_changes`
takes a boolean, and `applied.subscribe` says what now stands:

| Sent | The session holds the item | Writes | `applied.subscribe` |
| --- | --- | --- | --- |
| `true` | either way | a subscription | `following` |
| `false` | yes | a mute, while the session holds the item: other sessions' news there is not told, a person's still is, and so are the replies to the session's own `awaits_reply` comment | `muted` |
| `false` | no | nothing, and forgets a subscription | `not_following` |

"The session" is the confirmed session and agent of the call, never `author`: a
subagent's subscription tells that subagent and its orchestrator, and its mute
silences only itself, while an orchestrator's covers what it hears. A call that
proved no session, and the interface, are refused with `invalid_request`. Asking
for what already stands changes nothing. `subscribe` applies right after `claim`,
so a batch that claims an item and sends `false` mutes it.

A subscription is not a change to the item: no history event, no revision, and
nobody is told of it. Its call is recorded, naming the item, as every write's is.
It lapses with its session by the rule a [claim](#claims-are-leases) lapses by:
its session has no row, failed, ended more than 12 hours ago or has not been seen
for 14 days. That silence is a subscription's own and longer than a lease's three
days: a subscription left over costs a row and a name among the subscribers, while
one lost leaves a session deaf to the owner's answer it still waits for. A lapsed subscription or mute reads as gone at once, to the card and
to the hook alike, and [the planning sweep](#the-planning-sweep) that releases
lapsed claims removes it; a session that comes back within its grace finds it standing. A merge
gives the survivor the subscriptions of the items merged into it, keeping the
survivor's own where both have one, and a carried one hears the survivor from the
merge on; a deleted item takes them with it.

Every full record of an item, the HTTP item read and the web card's read alike,
and the `subscribers` part of `get_work_item` list the sessions that follow it
now, oldest first; a mute and a lapsed one are not listed:

```json
"subscribers": [{"session": "019a…", "client": "codex", "agent": null,
                 "label": "codex (session 019a…)", "since": "2026-11-06T09:00:00Z"}]
```

`client` is the client the subscribing call came from, and `agent` the subagent
that subscribed, or `null` for the session's own conversation. `label` is the
holder a claim by that session, or by that subagent, records in `claim_ref`: named
after the channel that proved the session, not after `client`, and with an id too
long for a label replaced by its digest, as a claim's is. So a reader that compares
it with `claim_ref` tells which subscriber holds the item.

A goal an agent creates is followed from the start by the conversation of the
agent's session, `agent` null, even when a subagent created it: the goal outlives
the subagent, and its news is for the conversation leading the work. A stage
subscribes nobody, and a goal the interface creates nobody either. This
subscription, too, writes no event.

### Participants

A goal or a stage also says who works on it: the sessions that are live and that,
themselves or through a subagent, hold the claim or an open step of a task anywhere
under it, or follow it or an item over it. A participant is always a session's own
conversation. Live is one rule for all three: the session has a row, has neither
ended nor failed, and was seen within the 14 days of a claim's lease. An ended
session is no participant from the moment it ended, though its claim stands through
its 12 hours of grace; resumed, it is one again while its claim or subscription
stands. Nothing is stored: every read derives them from the holders and the
subscriptions.

The card's read (`/api/modules/planning/work-item`) and the HTTP read of one item
(`/api/planning/work-item`) carry them on a goal or a stage, and `get_work_item`
reads them as its `participants` part, which the card counts; its card, every
answer of a write and the brief records of a list do not carry them, and a task has
none:

```json
"participants": [{"session": "019a…", "client": "claude-code",
                  "label": "claude (session 019a…)", "holds": ["MAIN-12", "MAIN-15"],
                  "follows": false, "last_seen": "2026-11-16T09:12:03Z"}]
```

`client` is the client the session's row names, and `label` the holder its own
conversation records, as in `subscribers`. `holds` names up to 20 tasks under the
item that the session or its subagents hold, by reference; `follows` says whether
it follows the item or an item over it. They stand in the order of `label`, at
most 50.

### Checking a browser submission

Two HTTP writes from the authorized browser take an optional `intent_id`, a
fresh lowercase UUIDv4 for each deliberate submission. Keep the same ID and
the same request fields if a response is lost.

- `POST /api/planning/work-items` takes it with `space` and `title`. Keep the
  original `kind`, `priority`, `description`, `labels`, `parent`, `projects`,
  `state`, `checklist`, `source` and `links` when present. A claim needs a
  separate write when using a submission ID.
- `POST /api/planning/work-item/comment` takes it with `id` and `body`. Keep
  the original `checklist_item_id`, `reply_to` or `reply_to_request` and
  `mentions` when present. Both writes also accept `author`.

To check without writing, POST to the same path with the entire original
request under `check_intent`, including its `intent_id` and any `author`.
Only `author` may accompany `check_intent` at the top level. An older server
cannot create a task or comment from this request because it has no top-level
`title` or `body`.

A saved submission returns the current task or the original comment ID and
its thread parent, with the current comment count. A retry of the same write
returns that result too, without adding another item, comment or notification.
The order of object fields does not matter. Reusing a saved ID for a different
path or different fields gives `400 invalid_request`. On the same path the
`[intent_saved]` guard tells the form that an earlier version was saved and
the new fields were not applied.

A reply restored after a tab reload keeps its text and ID. The earlier
notification choices are cleared. Its read-only check can omit `mentions`
when every other field matches. A write still needs the full original
request to match a saved reply. If the earlier reply arrived
after a check found nothing, a retry without those mentions gives
`409 intent_changed` and leaves that reply in place.

| Check result | Next action |
| --- | --- |
| `409 intent_missing` | No receipt was found. Retry with the original ID in case the first request is still arriving. |
| `409 intent_changed` | The write succeeded, but the task is now closed, renamed or missing, or the comment is no longer on its original task. Inspect the card before making another submission. |
| No usable answer | Keep the draft and its ID. Check again. |

### Confirming a refused move in the browser

When `POST /api/planning/work-item/transition` returns `409 workflow_guard`,
the browser can send the exact `error.message` as `expected_refusal` with
`force: true` and the `expected_revision` the reader saw. The server compares
the refusal under the write lock. If the reasons changed or disappeared,
the move returns `409 workflow_guard` and leaves the item in place. Check the
current card before moving it again. The field is optional and does not
override a guard that disallows force.

### Several changes in one call

`apply_work_item_changes` applies several writes to one item in one call, all or
nothing. It is the one MCP tool that edits an item's fields, sets and ticks its
steps, attaches refs and commits, links it, adds comments and replies,
records its summary and moves its state. It takes `id`, `author`, `expected_revision`,
`verbose` and any of these groups, and applies them in this order:

| Group | Shape | HTTP write of one step |
| --- | --- | --- |
| `claim` | `true`; `false` is no change | `/claim`, as `claim_work_item` |
| `estimate_minutes` | whole minutes, 1 to 6000: with `claim`, the claim's; alone, a new estimate of a task the caller holds | `/claim` takes it too; alone only here, see [Estimates agents name](#estimates-agents-name) |
| `subscribe` | `true` or `false` | [Subscriptions](#subscriptions); only here |
| `update` | `{title?, description?, labels?, labels_add?, labels_remove?, priority?, kind?, parent?, source?, mentions?}` | `/update` |
| `convert` | `{to, leftover?: {title?, steps?}, force?}`; not with `transition`, `defer` or `move_out` | `/convert`, see [Converting a task into a goal or stage](#converting-a-task-into-a-goal-or-stage) |
| `checklist` | the steps' list, or `{items, force?}`; each step text or `{text, done?}` | `/checklist` |
| `checklist_ticks` | list of `{item_id, done?, force?, evidence?}`, `done` true by default | `/checklist/tick` |
| `refs` | list of `{kind, value, label?}`, `kind` one of `memory`, `session`, `url`; `commit` is refused, naming the `commits` group | `/ref` |
| `commits` | list of `{repository, hash, label?, remove?}` | only here |
| `links` | list of `{other, kind, remove?}`, linking from this item | `/link` |
| `comment` or `comments` | `{body, checklist_item_id?, reply_to?, reply_to_request?, list?, mentions?, awaits_reply?}`, or a list of them | `/comment` |
| `questions` | list of `{kind, prompt, fields, expires_at?, execution_id?, session_id?, addressees?}` | `/request`, as `create_work_item_request` |
| `summary` | `{done, next, why?, friction?, list?, mentions?}` | `/summary` |
| `triage_seen` | `true` or `false`; not with `transition`, `defer` or `move_out` | only here, see [The triage stack](#the-triage-stack) |
| `transition` | `{state, reason?, force?, acceptance?, to_check?, cancels?}` | `/transition` |
| `defer` | `{until, reason, then?, when?, force?}`, or on an item put off already any one of `until`, `reason`, `then` and `when`; not with `transition`, `move_out` or `convert` | `/defer`, see [Putting work off](#putting-work-off) |
| `move_out` | `{reason, force?}`; not with `transition`, `defer` or `convert` | `/move-out`, see [Moving work out of a goal or stage](#moving-work-out-of-a-goal-or-stage) |
| `start` | `{when, words}`: `when` is `word` or `now`; on an accepted open goal or stage only | only here, see [A goal that waits for the owner's word](#a-goal-that-waits-for-the-owners-word) |

Each path in the last column is under `POST /api/planning/work-item`.

A summary or a report is `done` and `next`, with `why` only when the choice is not
obvious and `friction`, what hindered the work itself: `none` or a line per
hindrance. Each is text of at most 4000 characters, kept apart in every read, so a
closing summary's friction stands on its own line instead of ending its `done`. A
person closes work with one text: a write of the interface may leave `next` out, and
every read then answers it empty. An agent's summary without it is refused. The
same four keys go to `POST /api/planning/work-item/summary` and
`POST /api/planning/work-item/report`.

Each step is the write its HTTP path makes, with the same guards, events,
revision bumps and refusals, so a closing transition is judged after the ticks
and the summary sent with it. The call is still one write: what its earlier
groups wrote does not count as the agent having read what a person did, so a
`comment` sent beside a closing `transition` does not lift the
[`person_spoke` guard](#a-close-over-what-a-person-did): the comment goes in a call
of its own, and the close in the next.

`checklist` sets the steps. A step sent
with the text of a step the item has is that step: it keeps its `item_id`, its
claim, its tick and who made them, and its `by_previous_holder`, and duplicate
texts match in order. So steps
are appended by sending the item's steps and then the new ones, and a step is
renamed by sending `{"id": "…", "text": "…"}`, a shape the published schema
does not advertise but every write takes. Leaving out a claimed or completed step is refused, naming it, and
`force` discards it explicitly; a step with neither needs only an agent's `checklist_reason`.
A new step gets a new `item_id`, and `applied.checklist` lists every step as
`{item_id, text, done}`, so `checklist_ticks` in the same call can name only
steps the item already had. A step that is done when it is set is sent as
`{"text": "…", "done": true}` instead: it is recorded done by the caller, with
the `checklist_completed` event a tick writes, so a call that sets done steps,
a summary and a closing transition closes the item. A repeated step sent done
is ticked the same way, and refused as a tick is when someone else holds it,
unless `force`; one sent without `done` keeps its tick, and a step is reopened
only by a tick with `done: false`. A tick through `checklist_ticks` or
`/api/planning/work-item/checklist/tick` of a step already done ticks it again:
ticking a step again confirms a tick its lapsed holder made and clears
`by_previous_holder`. A step that names an `id` the item
does not have is one carried over and keeps the state it carries. A list holds
at most 100 entries. At least one
group must name a change, and an entry with a field its group does not take is
refused; both are `invalid_request` before anything is written.
`expected_revision` is checked once, against the item as the call found it.
It belongs to the call: `update` takes none of its own.

`update` edits the item: a field that is absent or
null is left alone, and an edit writes no history event. It is applied after
the claim. `parent` moves the item under another goal or stage; `parent: ""`,
which cleared the parent, is refused with `[parent]`, `invalid_request`, naming
`move_out`: an item leaves its goal or stage only with the reason that group
records. `convert`, `transition`, `defer` and `move_out` each change the state,
and a call that names two of them is refused with `invalid_request` before anything is
written.

`comments` writes up to 100 comments in the order sent, each as `comment`
writes one. The older `comment` group, one comment, still
works; a call that names both is refused with `invalid_request`. A parent named
in `reply_to` must already exist when that entry is written: the id of a
comment the same call writes is not known to the caller, so a reply to it is a
second call.

**Since 3.0.** `commits` attaches commits by hand, or detaches them with
`remove: true`. Valkama attaches the commits a session makes and says so in the
hook answer, as `docs/hook-contract.md` describes; this group places a commit it
could not place, one made outside a session, or one on the wrong item, which
moves by a `remove` there and an attachment on the right one.

- `repository` is a registered project's id. `hash` is a whole hash or its
  start of at least 7 hex digits, in either case.
- An attachment asks the project's root `git rev-parse --verify <hash>^{commit}`
  for the whole hash, and records a commit Valkama did not know with its subject
  and time and no session. On a machine without the project's root a whole hash
  is recorded as it is.
- The attachment is signed `manual`. On a task it adds the commit's project with
  the source `commits`, as
  [The projects an item changes](#the-projects-an-item-changes) says; a goal or
  stage takes the commit and no project.
- A detach names one of the commits attached to the item, by its whole hash or
  a start, and asks no repository. The commit stays, and a session's commit
  attached nowhere else is on no card again. A task loses the commit's project
  when it held it by its commits alone and no other attached commit is of it.
- Each attachment and detachment writes the history event `commit_attached` or
  `commit_detached` with the detail `<repository> <hash>`. An attachment the item
  has already writes nothing.
- A commit an amend or a rebase replaced is on no card. Attaching one that a branch
  or a tag of its repository still has, as after a `git reset` back to it, shows it
  again and answers `attached`, also where the item had it already.

An entry is refused with `invalid_request`:

| Entry | Refusal |
| --- | --- |
| a project the registry does not record | `[commit] <repository> is not a registered project: <ids>` |
| a hash its repository holds no commit of, or one that is no hash | `[commit] <hash> is not a commit in <repository>` |
| a commit of another repository one or two folders inside the project's root | the same, ending `: it is in <folder>, a repository of its own inside the project's root. Register <folder> as a project, or move the project's root to it, to attach its commits` |
| a commit a rewrite replaced that no branch or tag has | `[commit] <repository> <hash> was rewritten as <newer> and no branch or tag has it: attach <newer>` |
| a start of a hash, on a machine without the project's root | `[commit] <repository> has no root on this machine, so the short hash <hash> cannot be resolved: send the full hash` |
| a start that more than one object of the repository begins with | `[commit] <hash> is ambiguous in <repository>: send more digits` |
| `remove` of a commit the item does not have | `[commit] <repository> <hash> is not attached to <REF>` |

`questions` asks up to 100 questions, each with what `create_work_item_request`
takes and checked by the same rules. Without `addressees` each is that tool's
question: it waits in the owner's list and raises the owner's alert once the call
is committed. With `addressees` an entry asks those sessions instead, as that tool
does, one request each, and waits in no owner's list. A call that asks a question
and closes the item with its `transition` is refused, `invalid_request` on the `transition` step, and
`force` does not carry it: the close ends every request still pending on the item in
the same write, so the question would be asked and ended unanswered at once. The
refusal reads `transition: a question on an item this call closes would end
unanswered in the same write: ask it in a call that leaves the item open`. An
agent's call that asks the owner and completes the item meets the
[`question` guard](#review-asks-the-owner) first, `workflow_guard` on the same step.
A question asked by an earlier call does not stop a person's close, nor an agent's
cancellation; the close ends it, as below. A closed item takes no question, and `questions` is applied before
`transition`, so a call that reopens an item cannot also ask on it.

The steps run inside one transaction. When one is refused, none of them is
written, and the error body keeps the refusal's code, prefixes its message with
the step, and names the step:

```json
{"error": {"code": "workflow_guard",
 "message": "transition: [checklist] WIR-3 has 1 open checklist step(s); …",
 "step": {"group": "transition", "index": 0}}}
```

`index` is the entry's position in a list group and 0 for the others. An entry
refused for its shape, one that is not an object or names a field its group
does not take, is named the same way. A refused
stale revision keeps `expected` and `actual` beside it. The call is recorded as
one call with its identity, and every row its steps write points to that call.

The acknowledgement's `applied` names only the groups that changed something.
`update` lists the fields sent;
`commits` is `{attached, removed, unchanged}`: the `{repository, hash}` of each
commit attached and removed, and how many entries named a commit attached
already;
`comments` and `questions` list every comment and question the call wrote, so
a reply or a withdrawal needs no read first. A question with `addressees` lists its
`requests`, each `request_id` with its `addressee`, in place of `request_id` and
`revision`. A comment or a summary that carried a
[list](#a-list-on-a-comment) adds its `list_request_id`, and a comment or a summary
that named other items adds who will hear them as [`mentions`](#mentions). Who will
hear the items an `update`'s description named stands beside `applied`, as
`mentions`:

```json
{"claim": true, "update": ["title", "priority"],
 "checklist": [{"item_id": "…", "text": "write it", "done": false}],
 "checklist_ticks": [{"item_id": "…", "done": true}], "refs": 1,
 "commits": {"attached": [{"repository": "valkama", "hash": "3f2a9c1…"}], "removed": [],
             "unchanged": 0},
 "links": 1,
 "comments": [{"comment_id": 41, "reply_to": null, "reply_to_request": null}],
 "questions": [{"request_id": "…", "revision": 0}],
 "summary": {"summary_comment_id": 42},
 "transition": {"state": "review", "review_request_id": "…"}}
```

The batch is also the HTTP write `POST /api/planning/work-item/apply`, which
takes the same body and answers with the full item and `applied`. Each HTTP path
of one step stays as it is; the MCP tools that made one step each are gone (see
[Removed tools](#removed-tools)).

**Since 2.5.** The `comment` group takes a parent, and `applied.comment` then
carries `reply_to` and `reply_to_request` beside
`comment_id`.

#### Steps added during the work

A step that an agent adds to a task it did not file is often what its change leaves
undone. Another agent ticks it only with `evidence`, `{"receipt": 12}` or
`{"skip": "closed by commit 1a2b3c4"}`, which names a commit, an item or a reason;
without it the tick is refused with `[checklist]`, and `force` does not carry it. A
`checklist` that sends the step `done: true` is refused the same way, since a list
takes no `evidence`: tick the step in `checklist_ticks` of the same call. An agent is a
session with the subagent inside it, so a subagent and the conversation that started it
are two.

The steps a task was filed with, those its author added, those a person added and those
with no record of who added them are ticked without it, and so is any step by the agent
that added it or by a person. Goals and stages are not covered. The record is the
`checklist_replaced` event, whose detail names such steps by the first eight characters
of their `item_id` (`5, added 1a2b3c4d 5e6f7a8b`) and whose call says who added them.

### Creating an item with its claim, steps and links

`create_work_item` (`POST /api/planning/work-items`) takes `kind` as
[The work model](#the-work-model) names it, `acceptance: "assignment"` to accept
the new work on the owner's word, and three optional arguments that act on the
item it creates:

| Argument | Shape | Works as |
| --- | --- | --- |
| `claim` | `true` | `claim_work_item`, refused for a goal or stage; `false` is no change |
| `checklist` | the steps' list or `{items}`, as the batch's group takes it, without `force` | the batch's `checklist` |
| `links` | list of `{other, kind}`, linking from the new item, at most 100 | the batch's `links` |

They apply in the same transaction as the creation: the item is created, then
claimed, then given its steps, then linked, each step being the write the
batch's group makes, with its events. The claim starts the new item, so an item
created with `claim: true` answers in its active state with `started`. Work
found en route is filed in one call this way, linked `discovered-from` the item
it was found from. A malformed `claim`, `checklist` or `links`, or an entry
with a field its argument does not take, is refused with `invalid_request`
before anything is written. When a step is refused — a link
to an unknown item, say — nothing is created, no number is spent, and the error
names the step the way a refused batch step does:

```json
{"error": {"code": "not_found",
 "message": "links[1]: no work item WIR-99",
 "step": {"group": "links", "index": 1}}}
```

The answer adds `applied`, in the batch's style: `{"claim": true, "links": 2}`.
The call is recorded once with its identity, and the creation's, the claim's and
both ends of each link's events point to it. Without `claim`, `checklist` or
`links`, the call and its answer are what they were before.

A named `state` meets the refusals a move there does. A new item stands in
`triage`, `ready` or, with `claim`, its active state: a state of the categories
`review`, `blocked`, `completed` or `cancelled` is refused with the `new_item`
guard (`409 workflow_guard`), which `force` does not carry, before anything is
written. Entering one asks for what a creation does not carry — what the owner
is to check, the reason, the summary — so the item is created, then moved there
with a transition.

With `split_from`, the call splits a new task from an existing open task instead.
`steps` names the checklist entries to move with their IDs and recorded completion;
an empty list leaves all entries on the source. The new task stands beside the source
under the same parent and inherits its acceptance, so `parent`, `state` and
`acceptance` cannot be supplied for the part. A closed task, a goal or stage, a task
in review, or a step absent from the source is refused before a new item is created.
A task another session holds requires `force`.

The optional `expected_revision` belongs to the source named by `split_from`. It is
checked under the write lock before creating the new item or moving any steps. A stale
revision returns `revision_conflict` without changing either task. The browser sends
the source revision it displayed and asks for a new selection if a chosen unfinished
step has since been completed or removed. Other callers may still explicitly move
completed steps. The response adds `split_from` and `moved_steps` to the new item.

### Merging items that are one change

`merge_work_items` (`POST /api/planning/work-item/merge`) folds items that turned
out to be one change into the item that survives. It takes `id`, the survivor;
`items`, 1 to 20 items that merge into it; and optional `reason`, `force`,
`expected_revision` (the survivor's), `author` and `verbose`. It is all or
nothing, in one transaction.

What moves to the survivor:

- the checklist steps, after its own, with their `item_id`s, ticks and step
  claims, so a step's holder finds it by the same id;
- the discussion comments, including those bound to a step;
- the requests, so a pending one goes on standing on the survivor and can be
  answered there; a [list](#a-list-on-a-comment) goes with the comment it stands
  under, so the list of a report stays with the report on the merged item.
  A merged item's [question of review](#review-asks-the-owner) is the exception:
  it asks about the work as it stood in review in the merged item, so the merge
  ends it `expired` with `expired_reason: withdrawn` and it moves to the survivor
  closed, as history. Only a review the survivor asked itself completes or
  returns it. When the survivor and a merged item both stand in review, the
  survivor's own question ends the same way and the merge asks one new question
  of review on the survivor, as entering review asks one: its `to_check` holds the
  `to_check` of each item in review under that item's reference, the survivor's
  first, and a merge whose joined `to_check` would pass 8000 characters is
  refused, writing nothing. A survivor elsewhere is asked when it enters review
  with a `to_check` that covers the merged work. A warning names each question
  the merge ended this way and the one it asked;
- **since 2.5**, a comment moves with its replies. A report stays on the
  merged item with its thread. Replies under a question move with the question. `moved.comments`
  counts the rows that moved;
- the refs, except one the survivor already has, which stays where it was;
- **since 3.0**, the attached commits, except one the survivor has already,
  whose attachment to the merged item goes; `moved.commits` counts those that
  moved. The projects they gave move with the item's projects;
- the [pin](#pins), which the survivor keeps when it has one already;
- the links, each in its own direction: `MAIN-13 blocks MAIN-20` becomes
  `MAIN-12 blocks MAIN-20`. A link to the survivor or to another item of the
  same merge stays on the merged item, because moved it would tie the survivor
  to itself. A `blocks` link that arrives can make the survivor block work it
  did not block before, and one into it can make it wait.
- the [projects](#the-projects-an-item-changes), a project more than one of them
  names keeping the strongest source: `named`, then `commits`, then `migrated`.
  `moved.projects` counts the merged item's projects;
- the waits. The [watches](#watches) waiting on the merged item wait on the survivor;
  `moved.watches` counts them, absent when there are none. A watch for a state of the merged item, or for silence on it,
  waits for the same of the survivor, and comes with the merge where the survivor stands there
  already. One the survivor would hold for a state of its own ends with the merged item
  instead, and its session hears. A condition put-off work waited for beside its `until`, such as
  a signal, goes to a survivor that is put off as well and has none of its own; where it cannot, a
  warning names it, since nothing waits for it any more. What the merged item's waits
  [brought unseen](#outcomes-nobody-took-up) shows on the survivor until somebody takes it.

Each merged item is then linked `duplicates` to the survivor, gets a summary
naming it ("Merged into MAIN-12, which now holds its 2 steps, 1 comment, 0 refs,
3 commits, 1 link and 0 projects.", `next` "Continue in MAIN-12.", `why` the
reason), loses its claim and closes in the first `cancelled` state its workflow reaches from
where it stands, with the reason `duplicate of MAIN-12`. The survivor gets a comment
saying what came in. What describes the merged item itself stays with it: its
history, the [mentions](#mentions) of it, its reports, its description, labels and
parent. The
survivor keeps its own state, holder, fields and parent; nothing is reopened or
claimed.

Refused with `invalid_request` before anything is written, naming the item:
the survivor in `items`, an item named twice, an item in another planning space,
a closed survivor or merged item, a merged item with children, more than 100
steps in all, a workflow with no reachable cancelled state, and an item another
session holds. A stale lease does not count, and a claim held by the caller is
its own. `force` carries another session's claim through and is recorded as an
`overridden` event with the detail `claim` on that item, and it carries a guard
that refuses the close the way a transition does.

Every write is one an ordinary write makes, with its event: `linked` and
`unlinked` on both ends of each link, `checklist_replaced`, `released`,
`summarized`, `transitioned` and `overridden`. No event action, field or table is
new, so a build from before merging reads a merge as those ordinary changes. The
call is recorded once, against the survivor.

The answer is the survivor with `merged`, one entry per item in the order given,
and `warnings` and `overridden` when there are any:

```json
{"reference": "MAIN-12", "revision": 9, "merged": [
  {"reference": "MAIN-13", "work_item_id": "…", "state": "cancelled",
   "moved": {"steps": 2, "comments": 1, "refs": 0, "commits": 3, "links": 1,
             "projects": 0, "watches": 1}}],
 "warnings": ["MAIN-13 stays under MAIN-4; MAIN-12 keeps its own parent"]}
```

A warning names a merged item that had another parent than the survivor, one
whose question of review the merge ended, the survivor's new question of review,
and one whose pending requests now wait on the survivor. The HTTP write answers with the full survivor and the same
`merged`, `warnings` and `overridden`; the tool answers with the acknowledgement
unless `verbose` is true. Why it moves what it moves is
[ADR 0013](decisions/0013-merging-work-items.md).

### Argument names

The published schemas name one spelling for each argument. A Planning tool also
reads a few other spellings, because a caller that no longer has the schema in
view writes the argument the way it would say it: `reference` or `ref` for an
`id`, and `planning_space_id` for the `space` of `create_work_item`, `list_work_items`,
`search_work_items` and `get_planning_space` (which also reads `id`). The
canonical name is used when both are given with the same value. Both given with
different values is refused. The schemas do not list these spellings, and
nothing below the MCP surface reads them.

A Planning tool refuses an argument its schema does not have, and a required
argument that is missing, naming the tool, the argument and the arguments the
tool takes, for example
`get_work_item: unknown argument 'item'; expected 'id' (required), 'parts', 'thread', 'comments_after', 'events', 'section'`.

Prompts and resources are deliberately not offered. Planning tools manage work;
project context belongs elsewhere.

### Call identity

Every Planning write call records who made it: one row in the execution tree
per call, which every event, comment and ref the call writes points to. The row
is `confirmed` when the client proved the session, and `unconfirmed` otherwise.
An unconfirmed call is still accepted and runs exactly as before. The `author`
argument is text the caller writes about itself and is never identity, and
neither is the environment of the server process.

The server reads identity from the request, not from the arguments a model
writes:

| Client sends | Result | `source` |
| --- | --- | --- |
| `params._meta.sessionId` (Codex) | `confirmed`. The session is `sessionId`; the agent is `_meta.threadId` when it differs from `sessionId` (a subagent's own thread); `_meta.callId` is kept as the tool use id. | `codex-meta` |
| the same, with an `_identity` argument that names another session, call or agent | `unconfirmed`, with the session from `_meta` | `codex-meta-mismatch` |
| `params._meta["claudecode/toolUseId"]` (Claude Code), and the [call pair](hook-contract.md#the-call-pair) its `PreToolUse` hook left for that id | `confirmed`, with the session and agent from the pair | `claude-pair` |
| no pair for that id, and an `_identity` argument whose `tool_use_id` equals it | `confirmed`, with the session and agent from `_identity` | `claude-hook` |
| no pair, and an `_identity` argument whose `tool_use_id` differs from it | `unconfirmed`, with the session and agent from `_identity` | `claude-hook-mismatch` |
| no pair and no `_identity` | `unconfirmed`, no session | `claude-no-pair` |
| an `_identity` argument and no `claudecode/toolUseId` in `_meta` | `unconfirmed`, with the session and agent from `_identity` | `claude-hook-unverified` |
| none of these | `unconfirmed`, no session | `mcp` |

A model cannot know the id of the call it is about to make, so it can neither
leave a pair for that id nor type an `_identity` that names it; a matching
`tool_use_id` is what tells either from a guess. A pair counts only for the call
whose id it carries, and wins over an `_identity` sent beside it. Neither `_meta`
key is documented by its client; both are checked, never assumed, and each
call's row records in `source` which way its session was found, which is what
`valkama doctor` reads to warn about a client that stopped sending one.

`_identity` is the argument the `PreToolUse` hook of an earlier release added to
every call of this server; the current hook leaves the call unchanged and writes
the call pair instead. The server still reads it, so a session that runs that
hook keeps its confirmation until it restarts:

```json
{"session_id": "<hook session id>", "tool_use_id": "<hook tool use id>", "agent_id": "<optional>", "agent_type": "<optional>"}
```

Each value is a string of at most 200 characters, and other keys are ignored. A
call pair has the same shape, with `place` beside it, and is read by the same
rules: a malformed one is no pair. The server removes `_identity` from the
arguments of every tool, reads included, before it checks them against the
tool's schema, so no tool refuses it and no
handler sees it. No published input schema names it, and `tools/list` is the
same with or without a hook. An `_identity` that does not match this shape is
dropped: the call runs and is recorded as if it carried none.

The name and version the client gives itself are recorded with each call: from the
`clientInfo` of `initialize`, or from `io.modelcontextprotocol/clientInfo` in the
`_meta` of a modern request, which a client may leave out. Without either the client
is named after the identity channel (`codex`, `claude`), and a call that came through
none has no name. The name proves nothing. Nothing else from `_meta` is stored.

Every history event that the `events` part of `get_work_item` or the HTTP item
read answers with carries its call's identity:

```json
{"action": "claimed", "detail": "", "author": "codex", "at": "2026-10-31T09:00:00Z",
 "identity": {"state": "confirmed", "source": "codex-meta", "session_id": "019a…", "agent_id": null}}
```

An event written before calls were recorded, or by the execution runner outside
any call, has
`{"state": "unconfirmed", "source": null, "session_id": null, "agent_id": null}`.
A write from the browser UI is `confirmed` with source `browser` and no session;
see [Local HTTP security](guides/http-security.md#whose-write-it-is).

`browser` means this and no more: the request carried the fetch metadata a
browser sets on its own -- `Sec-Fetch-Site: same-origin` -- together with the
process's browser session token, and the token itself was handed out only to a
request that carried the same metadata. A browser sets that header on every
request to 127.0.0.1 and does not let a page change it; an HTTP client a local
process runs sends none unless it forges it on purpose, and both the token
bootstrap and every browser-credential write refuse a request without it, with
`403` and the code `fetch_metadata_refused`. A local process that deliberately
forges the header is outside this model: it runs as the owner and could edit
the store file directly. The adapter endpoint, `/api/ingest` with the
installation bearer and no `Origin`, is unchanged and needs no fetch metadata.
`POST /api/hooks/message-display` writes nothing, records no call and takes no
credential; it refuses `Origin` and `Sec-Fetch-Site` instead, see
[the hook contract](hook-contract.md#work-item-numbers-as-links-on-the-screen).

A write Valkama
makes on its own account, which today is only releasing an expired lease, is
`confirmed` with source `valkama`, client `valkama` and tool `lease-expiry`, and
its events are signed `valkama`.

A call row of an edit (the batch's `update`, `POST /api/planning/work-item/update`)
names in `reason` the fields it changed, comma-separated, as the columns are
named: `title`, `description`, `source`, `priority`, `labels`, `kind`,
`parent_id`. An edit logs no event, so this is the record that a person edited
an item rather than only moved it; an edit that changed no field leaves it
null. Other Planning call rows leave it null.

A confirmed call with a session is also a sign of life of that session. The
first write of the call moves `last_seen` of the session row forward, creating
the row when it is missing, exactly as a hook event does. Inside a subagent the
call names its parent session, and the parent's row is the one that moves. A
session whose row says `ended` before the call arrived was resumed by its
client without a new session start, so the call makes it `active` again and its
claims stay live. A `failed` session stays failed until a session start.

### The owner's unopened turn results

`GET /api/planning/turn-results` lists the last completed top-level turn of each
local session whose result has yet to be opened. A session with a newer turn under way is not
listed: its own end brings the result. Nor is a turn that ended over seven days ago. `items`
contains at most 25 rows,
newest first, with `session`, `event_id`, `at`, `client`, the nullable `reference` and
title (`task`) of its task, how many more it has (`more_tasks`), the session's own nullable
`title`, its `folder` and `message`. The task is the one a launch named, else the one the turn
wrote to most, else the one the session holds. The title and the folder are those of the live-work frame. `message` is how the
answer that ended the turn begins, past a table it opens with, at most 600 characters of its
markdown and «…» where it is cut, or `null` with no journal to read. `has_more` indicates a further page after these results are opened. The
optional `data_scope_id` and `space_key` identify a space together. `project_id`,
repeated `task_kind` and `task_label` narrow the list as they narrow its questions.
A session whose turn wrote to no work item appears only in the unfiltered list.
The message is read from the end of the session's transcript at each change of the file and kept
nowhere, so the list answers only a same-origin fetch of the web client, as a transcript does
(403 otherwise). The folder is its last part alone, never a path.

After an opening through Valkama, `POST /api/planning/turn-results/opened` takes the
exact `{session, event_id}` and returns `{event_id}`. A reader who had the conversation itself in
sight sends `{session, until}` instead, the time it was seen up to, to the second, and the turn that had ended
by then is opened. Repeating it has no effect on a newer result. Opening the list, copying a command or declining a session launch leaves
the result in the list. Pending questions and review decisions retain their own lifecycle.

### Changes in the planning spaces

`GET /api/planning/space-changes` reads every space of the primary store, or one
with that store's `data_scope_id` and `space_key`, which go together. Optional
`project_id`, of a space, `task_kind` and `task_label` narrow the
feed. It includes changes to requests addressed to the owner and newly attached
commits. A first request without `after` returns an empty page at the current
position; `recent=1` starts it a day back instead, and is refused beside `after`.
Use `after=0` to read from the beginning. Each page contains up to
25 items in increasing event ID order. While `has_more` is true, fetch the next
page with the returned `cursor` as `after`.

Use `anchored=1` from the first request and keep the returned `anchor` with
its cursor. Send both on the next request. If deletion or restoration invalidates
that position, the response has `reset=true`, an empty list and a zero cursor.
Restart from zero to avoid skipping events. Older readers using only a numeric
position cannot detect a reused event ID.

### The latest events

`GET /api/planning/activity` gives the newest events of the primary store's spaces, or
of the one `space` names. `list` chooses what is told:

| `list` | Events | Told once |
| --- | --- | --- |
| `course` | an item filed, moved or reported on, a goal or stage that awaits confirmation, a question asked, answered or declined | for each write to an item, by its newest event, or by the filing when it filed the item |
| absent | every event | |

Each has its `event_id`, the item's `reference`, `title` and whether it is a goal or
stage (`goal_or_stage`), the `action` with its `detail`, the `state_category` a transition
led to, the `author` and the time `at`. `limit` is at most 500, 100 by default; the
newest comes first.

### What the work came to, by the day

`GET /api/planning/outcomes` tells the latest days that saw an end of work, in the caller's
days: `utc_offset` is required, in minutes east of UTC. An end is a transition into a review,
completed, blocked or cancelled state, or a goal or stage filed, and an item is told once, on
the day of its newest. `days` is how many days, at most 14 and 2 by default, `rows` how many
rows each gives, at most 50 and 5 by default, and a day named in `whole`, which may repeat,
gives up to 300. `space` narrows the read to one space.

Each of `days`, the newest first, has its date (`day`), how many items came to each end
(`ended`: `completed`, `review`, `blocked`, `cancelled` and `filed`), its `rows` and how many
rows it did not give (`left`). A row stands for the top goal of the tasks that ended under it, or
for a task under no goal or alone of its goal that day: its `reference`, `title` and
`goal_or_stage`, the end it came to itself (`came_to`, or `null`), how many came to each end
`under` it, and when the newest did (`at`). The rows given are the ones with the most ends,
and they stand by `at`, the newest first. `more` says whether an earlier day saw an end.

### Claims are leases

A claim records the call that took it, and through that call the session that
holds the item. Whether that session is still there is computed at every read
and never written by one:

| Checked in order | `claim_state` |
| --- | --- |
| nobody holds the item | `null` |
| the claim names no call, the call is not `confirmed`, or it has no session | `unconfirmed` |
| the session has no row, is `ended` or `failed`, or was last seen longer ago than the lease term | `stale` |
| otherwise | `live` |

The lease term is the setting `lease_quiet_days` of the item's space, 3 days unless
the owner changed it ([Writes that wait for the owner](#writes-that-wait-for-the-owner)).
What is read about a session with no item, how long it counts as live and the
notices of its hook among it, takes the common value.

A claim made before calls were recorded, by a build that does not record them,
or in the browser reads `unconfirmed`: none of them names a session.

An open question to the owner on the item stops the count of silence: the holder
waits for the owner rather than having left the work. The pause is the item's,
so it covers its claim and every claimed step on it, whoever holds them, and no
other item the same session holds. An end or a missing session row still
counts, and a question addressed to a session does not stop anything.

A lease is the session's, not the record's. A claimed step records no call of its
own: it stands on the session its holder names, read from that session's newest
confirmed call, and lapses with it. When a session's lease lapses, its claim and
its claimed steps on the item are released together.

Nobody stands behind a tick that holder made any more, so the same write marks
every step the lapsed holder ticked `by_previous_holder: true`, whether the item
was at work or blocked; a tick someone else made stays as it is, and taking a
live lease over with `force` marks nothing; a `claim-idle` release leaves the marking to
[the next session's claim](#work-an-earlier-holder-left). Entering a `review` or `completed`
state while a step stands marked is refused with the `previous_holder` guard:
`MAIN-12 has 2 step(s) ticked by a holder whose lease lapsed: tick them again to
confirm them, or reopen them`. A tick of the step, even of one already done,
confirms it and clears the mark, and so does reopening it; `force` carries the
move past the guard and records `overridden`. A cancelled close is not asked. A
step stored without the field reads `false`.

The record says whose claim the sweep released until somebody claims the item
again: `lapsed_claim` is `{"holder": …, "reason": "session-ended", "at": …}`,
read from the newest `released` event the lease expiry wrote -- `holder` as that
event names it, `reason` its cause (`session-ended`, `session-missing`,
`lease-expired` or `claim-idle`) and `at` its time. An HTTP read that does not ask for
[`work`](#who-works-on-a-task) gives `claim-idle` as `lease-expired`. It is `null` once a claim followed that
release, while somebody holds the item, on a closed item, and on an item only
steps held, whose release names a step rather than its holder. It is derived
from the history, never stored, and stands in the full record and in every
brief record; the compact rows of `list_work_items` and `search_work_items` do
not carry it.

A session that resumes or is compacted is told these releases in its
[resume note](hook-contract.md#the-resume-note): a step marked
`by_previous_holder` stands there `(to confirm)`, and the line
`No longer held by you: …` names the open items whose claim, by this
`lapsed_claim`, or whose claimed step the sweep released after the session's
last write call.

`stale` says nobody is working the item now, not that the claim is gone. A
session that ended may come back: a client restart ends the session and resumes
it under the same id seconds later, so a lease whose session is `ended` keeps its
claim for 12 hours after `ended_at`, its grace. A `session_start` hook event or a
confirmed call from that session within the grace makes the lease `live` again,
with no write to the item. A session with no `ended_at` has no grace, and neither
has a `failed` one, which only a session start reopens.

The `claim` part of `get_work_item` and the full record of the HTTP item read
carry the lease as `claim`; the card carries only `claim_ref` and `claim_state`,
and its `parts` counts the lease:

```json
{"holder": "codex (session 019a…)", "state": "live", "session_id": "019a…", "agent_id": null,
 "source": "codex-meta", "acquired_at": "2026-10-31T09:00:00.120Z",
 "last_seen": "2026-10-31T09:40:12Z", "expires_at": "2026-11-14T09:40:12Z"}
```

`holder` is `claim_ref`. `acquired_at` is when the claiming call arrived and is
`null` for a claim that names no call; `last_seen` is the session's, and
`expires_at` is `last_seen` plus the lease term while the lease is `live`, and for an
`unconfirmed` claim the item's last history event (its `updated_at` when it has
none) plus the lease term; `null` while an open question to the owner stops the count,
and for a `stale` lease. It answers how long a session that shows no sign of
life keeps a live lease, and promises nothing about a session that ends: from
that moment the lease is `stale`, `expires_at` is `null`, and the grace above
applies. `claim` is
`null` when nobody holds the item. `claim_state` stands beside `claim_ref` in the
card, the full record, an item of an HTTP list, a compact row of `list_work_items` and
`search_work_items`, an HTTP chain member, a row of `open_members`, a row of
`stale_claims` in `GET /api/planning` and a write acknowledgement; `claim_ref`
means what it meant. Three projections carry
`claim_ref` alone: a node of `GET /api/planning/graph`, a hit of the platform
search and an item of the Exact Project read.

### Who works on a task

A live lease says that somebody answers for the task, not that it is worked on: one
session may hold thirty. `work` says that of each task in an `active` state, computed at
every read and never stored, so a pause leaves no event and no revision:

```json
{"working": false, "last_work_at": "2026-12-23T16:05:10Z",
 "taken_at": "2026-12-23T09:12:44Z", "waits": "unmerged", "commits": 2}
```

`working` is true while `live_work` reads `working` for the task, and for 30 minutes after
the last sign of work while a session that holds it is live. A sign counts from
`taken_at`, when that session's hold began, and is one of:

- a confirmed write to the task by the session or a subagent of it. A call that takes the
  task or a step of it is none;
- a commit attached to the task;
- the end of a subagent that stood on it;
- the end of the session's own turn, when its conversation stood on the task. A session
  that only took it and launched subagents since hands the work out, and its turn is no
  sign.

A subagent stands on one task: the one its latest write since it last started names, else
one it holds a step of, else the first its packet and then its label names, of those at
work or held by its session, else its session's one hold. `live_work`, the live-work frame
and `work` place it alike.

`last_work_at` is the last sign, `null` for none. While somebody is at work it does not
move with every event. `waits` is `null` while `working`; otherwise it is the first of
these that holds:

| `waits` | What the task waits for |
| --- | --- |
| `question` | the owner's answer to an open question on it |
| `blocked` | the open tasks its `waits_for` names |
| `watch` | a condition a session that holds it [set a watch for](#what-a-waiting-watch-means-for-its-task); `awaited` names it |
| `unmerged` | the merge of its commits that the main branch lacks; `commits`, present only here, counts them |
| `merged` | its close: every commit is on the main branch, beside those that change nothing |
| `not_started` | its holder, which took it and shows no sign of work since |
| `idle` | nobody: the last sign is `last_work_at` |

What is on a main branch is decided as
[the read of closed work](#closed-work-not-on-the-main-branch-and-open-work-that-is)
decides it. No read here waits for Git: the listener asks every ten minutes and keeps the
answers beside the store. A commit it has not asked about is unknown, and so is one it
could never compare: its repository, its main branch or the commit itself is not on this
machine. An unknown commit gives no reason, and a task that has one is never `merged` and
never returned. One that was compared before keeps that answer when it no longer can be. A
commit that changes nothing itself, a merge for one, counts for nothing.

A hold no client proved, the browser's own and a launch's among them, shows no work, so it
is not judged: `{"working": true, "last_work_at": null, "taken_at": null, "waits": null}`.

The card and the rows of `list_work_items` carry `work`, a row without its nulls. An HTTP
read carries it when asked with `work=true`, since a page refuses a field it does not
know: `GET /api/planning`, its stream `GET /api/events?view=planning`,
`GET /api/planning/work-items`, `GET /api/planning/work-item`,
`GET /api/modules/planning/work-item`, `brief` or not, both searches,
`GET /api/planning/search` and `GET /api/modules/planning/search`, and the members and edges
of `GET /api/planning/work-item/chain`. A full record read so says it of the other end of each
of its `links`, and a space's read of its `other_space_ends`. With it the space's read, its
stream and a list also carry `unplaced_agents`: how many running subagents stand on no
task, of the sessions whose folder lies in a project of the space, or of all sessions for
a list with no `space`.

**The return.** The [sweep](#the-planning-sweep) and `claim_ready_work_item` release every
hold on a task that waits as `merged`, `not_started` or `idle` once 24 hours passed since
the last sign of work or the last taking. They are hours in which a Valkama server was
seen running on this machine, so one that was off or asleep returns nothing for that time,
and a store with no such record returns nothing at all. The day starts again when a wait
ends: a question on the task is settled or lapses, a blocker closes or its link goes, a watch
on it ends, the task moves, its commits are first seen on the main branch, or another item is merged into
it. The release is written as any expiry, with
the reason `claim-idle`, and the holder hears of it at its next tool call. It leaves alone

- a hold whose session is not live, which lapses by its own term, and one not judged;
- every task of a session one of whose running subagents stands on no known task;
- a task with an unknown commit, or with a hold or an ended question whose time is not
  known.

### Work an earlier holder left

Work on a branch stays there when a claim ends. The card, and the full record read with
`work=true`, name it on an open task nobody holds, only while the main branch lacks a
commit of it:

```json
{"unmerged_work": {"holder": "claude (session 019a…)", "commits_total": 1,
  "commits": [{"repository": "valkama", "hash": "3f2a9c1…", "subject": "fix: read once",
               "main": "main", "branches": ["fix-read"], "branches_total": 1}]}}
```

`holder` held the task before its last release, `null` when nobody did. `commits` lists
the newest 20 and names at most five branches of each.

An agent's claim answers with `previous_claim`: the same `holder`, `commits` and
`commits_total`, with `reason`, `at` and `live`. `reason` is the sweep's, `released` for a
release by hand, or `taken_over` for a claim `force` ends in this call, whose `at` is
`null`; `live` says whether that session is live. It is there when such commits exist, or
when the claim was released as `claim-idle`, and never when the same session held the task.

A session released as `claim-idle` is alive and answers for its ticks, so that release marks
none. The claim of another session marks them `by_previous_holder`; the same session taking
the task back finds it as it left it.

### Who holds a claim or a step

A claim and a checklist step record their holder as text: `claim_ref`, and a
step's `claimed_by` and `done_by`. When the write call is `confirmed` with a
session -- source `codex-meta`, `claude-pair` or `claude-hook`, or a launch's
`launch` when the session it starts is the client's own -- the holder is that
session, whatever `author` the call signs with:

| The call comes from | The holder reads |
| --- | --- |
| a Codex session | `codex (session <sessionId>)` |
| a Codex subagent (`threadId` differs) | `codex agent <threadId> (session <sessionId>)` |
| a Claude Code session, through the hook | `claude (session <session_id>)` |
| a Claude Code subagent | `claude agent <agent_id> (session <session_id>)` |
| a launch that assigns or resumes the client's session (Claude Code, or a Codex resume) | `<client> (session <session_id>)`, `claude` or `codex` |

The name is the identity channel's, not the handshake's `clientInfo`, so one
client reads the same either way it opens; a launch's is the client it launched.
An id is carried as it is when it is
at most 40 letters, digits, `.`, `_`, `:` or `-`, which both clients' ids are;
any other id is carried as the first 16 hex digits of its SHA-256, which keeps
the holder within the 128 characters a holder may have.

Every other call holds by its `author`, as every claim did before: an
`unconfirmed` call, a call with no identity, the browser (`user` unless the
payload names someone), and a fresh launch of a client that announces its
session only once it runs, as Codex does (`<client>:<role>`): its claim is the
lease of the launch's own id (`launch-…`), which no client runs under, so it hears
nothing and is no participant. A launch held by its author before it could hold as
its session, and such a claim keeps that text. `author` itself is what
the history records about the call: each event, comment and ref keeps the
author the call signed, beside the identity its call row proved.

Holding by session changes three comparisons:

- Two sessions that sign with the same author hold two different claims and
  two different steps, so one cannot tick or release the other's step without
  `force`, and one subagent's step is not another's.
- A step held under a signature -- by an unconfirmed call, or before this
  change -- is still its signer's: a call whose `author` is that signature may
  tick or release it, whether or not its own session is confirmed.
- `list_work_items` with `owner` matches `claim_ref` exactly, so a session finds
  its own items by the holder its claim acknowledgement returned.

The text is the `name (session id)` spelling the web already reads as a name
and a session; MCP and HTTP answers carry the full label, and every web surface
prints a holder the same way: the name, then
the first two groups of the session id (`codex · 019a3c2e-5b7d`), because
UUIDv7 ids share their first group for sessions started within about a minute
of each other. A store keeps one
format: an earlier build reads the label as the name it always held, and no
row changes meaning, so the store schema stays where it is. Claims taken before
this change keep the text they were taken with until they are claimed again.

Who may release or take over a claim follows the lease:

- A call from the conversation of the session that holds a `live` or `stale` lease is
  the holder, whatever `author` it signs with and whichever of its subagents took it.
- A call from a subagent is the holder of what it took itself, or what another
  subagent of its session took and then stopped. `claim_work_item` on an item its
  session's own conversation holds, or another subagent still running, needs `force`,
  to take it and to release it: `MAIN-12 is already held by claude (session …), of
  your own session: to do one step of it, take that step with
  claim_work_item_checklist_item; pass force only when the whole task was handed to
  you`. The holder may instead release the item first, and the subagent then claims
  it as anybody would.
- The same subagent does not change the card itself: a transition, `defer`, `move_out`,
  `convert`, `split_from`, a merge, a delete, `update`, `summary`, a `checklist` that
  takes off or rewords a step, and a `watch` that moves the item to triage are refused
  with nothing written: `MAIN-12 is held by claude (session …), of your own session, and
  only its holder may move it to another state: tick your step and report in a comment;
  when the whole task was handed to you, take it first with claim_work_item and force`.
  A transition's refusal is the guard `claim`; a cancel of a goal or stage meets it for
  each held task it would close. Where a write takes `force`, `force` carries it, and
  `overridden` with `claim` records it. Comments, links, refs, commits, questions, ticks
  and steps added stay open to it, and a browser write is not judged by this.
- Any other call needs `force` against a `live` lease, including a call from
  another session that signs with the same `author`, and a call with no
  confirmed session at all.
- `claim_work_item` on an item under a `stale` lease, or an `unconfirmed` claim
  past its lease term, releases it before it does anything else, in the grace or
  not, with the steps the same session holds there: whoever asks for that item
  takes it now, without `force`, and the session that comes back later finds it
  taken. Its history reads `released` and then `claimed`.
  `claim_work_item` with `release` on a stale lease stops after that release.
- `claim_ready_work_item` first releases every lapsed hold in its space, as the
  sweep below does, except one the calling session holds. It neither gives nor releases an item whose lease is in the
  grace, because nobody asked for that item in particular.
- A task in an active state whose workflow lets it reach no `ready` state keeps
  its stale lease: releasing it would leave work with no holder, so every sweep
  skips it, and `claim_work_item` on it, a takeover included, is refused with
  `[transition]` until the task is moved.
- The release is a `released` event with the detail `<reason>: <holder>`, written
  by Valkama under its own call; an item it leaves unheld in an active state is
  put back in the queue under the same call, as any release does (see
  [A claim starts the work](#a-claim-starts-the-work)). A released step is a
  `checklist_released` event with the step's text under the same call. The
  reason names what happened to the session:

  | Reason | The session |
  | --- | --- |
  | `session-ended` | ended or failed |
  | `session-missing` | has no row |
  | `lease-expired` | was last seen longer ago than the lease term, or, for a claim or step no session proved, the item had no event for that term |
  | `claim-idle` | is live, and nobody worked on the task for a day ([Who works on a task](#who-works-on-a-task)) |

  Releases written before the reasons were told apart say `lease-expired`,
  whatever the cause, and stay as they were written.
- A checklist step's claim records no call of its own, so it lapses with the
  session its holder names, by the same rules, read from that session's newest
  confirmed call. Releasing a lapsed lease releases the steps the same holder
  holds there in the same write, whether the grace is over or a caller asked for
  the item. A step of any other holder is released once its own lease lapses, by
  the same sweeps that release a lease, whether or not somebody holds the item,
  and a task left at work with nothing holding it goes back to the queue. A done
  step is nobody's hold, and a step of a closed item never lapses. A claim or a
  step of the session making the call stays, as `claim_work_item` keeps its
  claim: the call is that session's sign of life.
- `claim_work_item_checklist_item` on a step whose lease is `stale`, or whose
  `unconfirmed` hold is past its lease term, releases that step before it does
  anything else, without `force`, as `claim_work_item` does for an item. Its history
  reads `checklist_released` and then `checklist_claimed`, and the task does not
  leave its state on the way.
- The step of a subagent that stopped -- its stop event ended its row, and neither a
  start event nor a confirmed Planning write of its own followed -- may be taken,
  ticked or released by any call without `force` and without an `overridden` event.
  Taking it reads `checklist_taken_over`. Until somebody asks, the step stays held:
  its lease is still its session's, every read shows it, and no sweep releases it for
  the stop. It holds the step and not the task: `withheld` does not say `held` for it, and
  a task at work whose claim is released goes to its `ready` state with the step as it is.
  With no ready state to reach the task stays at work.
  A subagent whose client reports no stop reads as running.
- An `unconfirmed` claim is compared by `author`, as every claim was before
  leases. It has no session to go quiet, so it lapses when its item has had no
  history event for the lease term, and so does a step whose holder no session proved.
  The owner's own claim made in the browser lapses the same way. It reads
  `unconfirmed` until the release.

With nobody calling, [the planning sweep](#the-planning-sweep) releases every
lapsed hold: each claim and claimed step whose stale lease is past its grace, or
whose `unconfirmed` hold is past its lease term. A grace is over at exactly 12 hours
after `ended_at`, so a pass at that second releases the lease.

The space's list of abandoned claims (`stale_claims` in the read model) holds
every claim of an item at work or blocked whose lease is `stale`, in its grace or
not, and every `unconfirmed` claim whose lease term without an event is over, until
a release takes it away.

A claim still counts as the executor that starting an item requires. Starting
an item under an `unconfirmed` or a `stale` claim answers with a warning, not a
refusal, unless the claim was taken in the browser.

### The planning sweep

Of Planning's rules only the planning sweep acts by time rather than on a call.
An MCP server and `serve` run its first pass when they start, before the first
request and within the start-up budget, and then again every 10 minutes on a
connection of their own, on the thread `valkama-planning-sweep`, for as long as
they run. Two processes passing at once need no agreement: a step changes
nothing the second time, and every write checks the revision it read. Ten minutes is a
margin against terms of 12 hours and a lease term of a day or more, and between passes
`claim_ready_work_item` and `claim_work_item` still release what they meet.

A pass runs its steps in order, each in a transaction of its own:

| Step | What it does |
| --- | --- |
| `leases` | releases every lapsed claim and claimed step, as [above](#who-holds-a-claim-or-a-step), and marks the lapsed holder's ticks; releases a task [nobody worked on for a day](#who-works-on-a-task) |
| `waiting` | leaves [words waiting](#words-that-wait-for-a-session) on a goal or stage that a session stopped working on while its claim, step or subscription still stands -- it ended, or went quiet past the lease -- once no live session works there; the words are what a person did there after that session's last call, and they wait under a call of `valkama` with the tool `waiting-recovery` |
| `subscriptions` | removes every [subscription](#subscriptions) and mute whose session lapsed |
| `returns` | brings back [work put off](#putting-work-off) whose day or time passed, or whose item closed by a path that did not bring it back, one call of `valkama` under the tool `deferral-return` per item |
| `circles` | breaks each circle of [work that waits for itself](#work-that-waits-for-itself), one call of `valkama` under the tool `watch`, `deferral-return` or `wait-circle` per circle |
| `watches` | ends the [watches](#watches) whose moment came, whose silence lasted its days, whose state or answer came by a write that did not fire them, whose condition can no longer come, or whose time ran out, and ends those left on a closed item, one call of `valkama` under the tool `watch` per watch |
| `outcomes` | gives back a blocked or put-off task nobody holds when the watch it waited for ended, or the owner answered the question it waited for, and [nobody saw the outcome](#outcomes-nobody-took-up), one call of `valkama` under the tool `watch-outcome` or `question-outcome` per task |
| `forgotten` | puts a task an agent blocked, nobody holds and nobody wrote on for 30 days [back in the queue](#outcomes-nobody-took-up) for its reason to be checked, at most 10 a day, one call of `valkama` under the tool `block-forgotten` per task |
| `commits` | takes the commit records no client hook took within an hour, each decided by its session, and deletes those that change nothing, as the [hook contract](hook-contract.md#taking-the-records) describes; a record it applied is deleted at the next pass |
| `confirmations` | asks the owner to confirm a goal or stage that awaits confirmation with no live session working there, or unconfirmed a day after its wait began, once in a period of waiting, under the tool `confirmation-question`; and records the wait, with its event, of one a write left unrecorded (see [Completing a goal or stage](#completing-a-goal-or-stage)) |
| `scripts` | deletes a [registered script](#scripts-as-conditions) no condition has named for 30 days, and notes once a day those one names |

Every step keeps the same contract:

1. A second pass in a row changes nothing.
2. It writes as Valkama's own call, with the step's name as the call's tool
   unless its writes carry a name of their own -- a lease expiry is `released`
   by `valkama` under the tool `lease-expiry`, one call per item -- so the history
   says who released what and why.
3. It changes at most 200 items in one pass; the next pass takes the rest, by
   number.
4. It reads the time from the one clock the lease terms are read against.

A step asks first, without the write lock, whether it has anything to do, and
one that has nothing takes no lock. A store another writer holds is given up
after a quarter of a second, and the step waits for the next pass. A step that
fails is rolled back and said once on the process's stderr -- again only after
a pass it got through -- and the steps after it still run. So does the rest of a step that
settles items one by one, `leases`, `returns`, `watches` and `outcomes`: what failed on one
item is undone alone and said the same way. The start-up pass
says on stderr how many items it released a hold on, and which steps it left
for the next pass.

### A claim starts the work

The decision and the alternatives it was chosen over are in
[ADR 0012](decisions/0012-claims-start-work.md).

Taking an item is the moment its work starts, so a claim moves an item that has
not started into the workflow's active state, and a release moves work under way
back to where the take-next queue finds it. Both follow the state's category,
never its name. The rule holds for every write that claims: `claim_work_item`,
`claim_ready_work_item`, the `claim` of `create_work_item` and of
`apply_work_item_changes`, their HTTP writes, the browser, and a launch.

Only a task is held. A claim of a goal or stage, or of one of its steps, is
refused: `a goal or stage has no holder; claim a task under it`.

| The task is in | A claim (a take or a takeover) | A release (by its holder, `force`, or lease expiry) |
| --- | --- | --- |
| a `triage`, `deferred` or `ready` state | moves it to the first `active` state, in workflow order, that a transition of the workflow reaches from where it stands; from `triage` or `deferred` it is accepted, `inherited` under goals and stages that are all accepted and open, `owner` for a claim in the browser and `assignment` otherwise | moves nothing |
| an `active` state | moves nothing | moves it to the first reachable `ready` state, unless a step of it is still claimed by other than a subagent that stopped |
| a `blocked` state | moves nothing | moves nothing; the holder is gone |
| a `review` state | refused: the owner's answer returns it to `ready` | moves nothing |
| a `completed` or `cancelled` state | refused: reopen it first | moves nothing |

A claim of a step of a task in `triage`, `deferred` or `ready` starts the task as
a claim of the task does, and is refused where a claim of the task is. The last
hold on an active task ending -- its claim released or expired, or its last claimed
step released or ticked, with nobody holding the item -- requeues it the same way.
In `apply_work_item_changes` that is decided once, at the end of the batch: a
batch that releases the last step and then moves the task to `review` moves it
from work to review, not by way of `ready`.

A move is the transition a `transition` group of `apply_work_item_changes`
makes: the workflow's guards judge it, it writes a `transitioned` event whose
detail is the new key and the reason (`dev: claimed`, `ready: released`,
`ready: session-ended`, `dev: launched` for a launch), it bumps the revision once
more, and the item goes last in its new state. A claim's move needs no further
executor, because the claim is it. Its answer, full or acknowledged, adds
`started: {"from": "triage", "to": "dev"}`, with `"left_with_summary": true` when the
task already had a closing summary before the claim, to be read before the work is
done again; a release's adds
`requeued: {"from": "dev", "to": "ready"}`; and the move's warnings, such as a
claim no session confirmed, arrive in `warnings`.

An active item whose checklist still has a claimed step is released and stays
active, because that step's holder is still its executor. Two cases are refused
with `workflow_guard` instead, before anything is written, because a holder stands
only on work at work or blocked and work at work always has one:

- A claim of a startable item whose workflow lets it reach no active state:
  `[transition] MAIN-12 stays in Triage: its workflow has no active state it can
  move to`.
- A write that would end the last hold on an active item with no reachable
  `ready` state, a return to `triage` being no way back since it would undo the
  acceptance: `[transition] MAIN-12 would stand at work with nobody holding it:
  its workflow lets it reach no ready state to go back to; move it first`. The
  release, the step release or tick, and the takeover of a stale claim on it are
  each refused; a lease sweep leaves its lease in place.

A blocked task says something a claim does not undo, so a claim takes it over
without moving it. Release requeues because a claim starts its item: without it,
a released or expired claim would leave work in an active state with no holder,
which the model never allows, that `claim_ready_work_item` never offers again. A
requeued task keeps its checklist, comments and history, and goes to `ready`,
never back to `triage`, so the queue offers it before work nobody has accepted.

`transition` sent beside `claim` in one `apply_work_item_changes` call applies
after the claim's move: `{"claim": true, "summary": {…}, "transition": {"state":
"review", "to_check": "…"}}` moves a task in `triage` with no open step to `dev` and
then to `review`.

### Estimates agents name

An agent says what work will take as it takes it: `estimate_minutes`, whole minutes from
1 to 6000, on `claim_work_item`, `claim_work_item_checklist_item` and, with `claim`, on
`create_work_item` and `apply_work_item_changes`, and on their HTTP writes. The number
is agent time, the time a card counts, subagents included, left from that moment until
the task closes; on a step, the agent's own time until it is ticked. Each estimate is
kept, with the call that named it, and leaves an `estimated` event whose detail is the
minutes, or `45: <step>`. None is ever changed.

- **The plan** is a task's first estimate, when it was named as an agent first took the
  task. A task first taken without one has no plan, whatever is named later.
- **A new estimate** by the holder, in another claim or in `estimate_minutes` of
  `apply_work_item_changes` alone, says what is left now. Anybody else is refused with
  `workflow_guard`.
- **Whoever takes the work over** names their own. The holder who claims again what they
  hold needs none. A step's estimate changes nothing of the task's.

A claim answers `estimate`, `{minutes, plan_minutes}` with the newest estimate of the
task and its plan or `null`; a step's claim answers `{minutes}` of the step. An agent's
claim that rests on no estimate of its own answers `estimate_missing: true`.

Where the owner has `estimate_required` on, such a claim is refused with
`workflow_guard` (409) and `[estimate]`, after every other refusal and before
anything is written, so the same call with the number passes. The refusal says how long
the store's done tasks took once five are measured. `force` does not lift it. A release
needs no estimate, and neither does a person's claim in the browser.

The queue and a launch give a task its new holder has not read. `claim_ready_work_item`
answers `estimate_due: true` in its `work_item`. With `estimate_required` on, the holder's
next write to the item is refused until it names `estimate_minutes` or releases the item;
with it off, the answer only says so and the write passes. Named there, the estimate is the
plan; after another write it is not.

`GET /api/planning/work-item/plan-fact` with `id` reads one task's estimates beside its
agent time, as `plan_fact`:

| Field | What it holds |
| --- | --- |
| `reference`, `closed_at` | the task and when it closed, `null` while it is open |
| `plan_minutes` | the plan, or `null` |
| `spent_seconds` | the agent time since the first estimate, up to the close or to now |
| `left_seconds` | what the newest estimate leaves of itself, never below 0; `null` once closed |
| `forecast_seconds` | the two together: what the task should take in all since its first estimate |
| `calendar_seconds` | from the first time an agent took the task to its close, or to now |
| `estimates` | each estimate of the task in order: `minutes`, `named_at`, `session_id`, `agent_id`, `model`, the one that did most of that agent's work on the task, `plan` and `spent_seconds`, the time on the task from it on |
| `steps` | each estimate of a step: `step_id`, `text`, `minutes`, `named_at`, `session_id`, `agent_id`, `spent_seconds`, that agent's time on the task until it ticked the step or `null`, and `together`, `true` where the agent held another step at the same time, so the time is not the step's alone |

With no estimate of the task the three figures of time but `calendar_seconds` are `null`.

`GET /api/planning/plan-fact` compares them over a scope, given as `volumes` takes it,
with its filters `kind` and `label` and no period. It reads the completed tasks agents
took since the store's first estimate, `since`. A pair is a task with a plan and at least
a minute of agent time after it. `without_plan` counts those with no plan and
`after_work` those estimated when the work was done. `total`, each row of `by_model`
(`model` and `effort`, those the agent that named the plan did most of its work with, `null`
where none is known) and each of `by_project_kind` (named as the
rows of [Estimates](#estimates)) hold:

| Field | What it holds |
| --- | --- |
| `pairs` | how many pairs it adds up |
| `fact_to_plan` | the median of fact over plan; below 1 the plans were too long |
| `within_twice` | the share, 0 to 1, whose fact and plan are within two times of each other |
| `typical_miss` | by how many times the median pair is off, whichever way |
| `calendar_seconds` | `{median, p85}` from the first claim to the close |

Below `min_pairs` (20) every figure but `pairs` is `null`.

### A close ends the claims

A claim says somebody is working the item, and nobody works a closed one, nor
one in `triage`, `ready` or `review`. So a transition into any state but an
`active` or `blocked` one -- a terminal state, `completed` or `cancelled` by
`is_terminal`, among them -- releases the item's claim in the same write, whoever
holds it.
The rule is in the one transition every surface makes: the `transition` group
of `apply_work_item_changes`, the HTTP transition, a
drop on the board's Done column and the card's state menu. Closing therefore
takes one write, and the item stops reading as held at once instead of when its
lease runs out. `merge_work_items` already released each merged item before
closing it, and still does.

The history records the release beside the transition, with the same author
and call: `transitioned` (`done`), then `released` with the holder's
`claim_ref` as its detail. The answer names that holder as `released`, in the
acknowledgement, the `verbose` card and the HTTP answer, and in
`applied.transition` of a batch: `{"state": "done", "released": "codex (session 019a…)"}`.
A close of an item nobody holds releases nothing and carries no `released`. A
move to `ready`, `triage` or `review` releases the same way; a move among the
`active` and `blocked` states keeps the claim.

A close also ends every request still pending on the item -- a question or a
decision, asked of the owner or of an agent session, and a list under a comment --
in the same write. Each is written `expired`, with `expired_reason: item_completed`
when the item closes into a `completed` state and `item_cancelled` when it closes
into a `cancelled` one, and gets a `request_expired` event naming the request, after
the `transitioned` one, with the close's author and call. When a person closes the
item, the agent that asked hears it as `question_withdrawn`, as it hears any question
a person takes back (see [the hook contract](hook-contract.md#who-is-told)), and
reads the reason on the request. A request that had already lapsed, past its
deadline or on an execution that ended, is written with that reason, `deadline` or
`execution_closed`, and gets no event: the close did not end it.

A checklist step's claim ends too, recorded as `checklist_released` with the
step's text. A completed close never has one: the guard requires every step
ticked, and a tick clears the step's claim. A cancelled close leaves its undone
steps open, and so can a close `force` carried past the checklist guard; those
steps stay open and become unheld, so a reopened item does not read as being
worked by their former holders.

Reopening a closed item -- a transition back to an open state -- restores no
claim and no request: whoever takes the work again claims it, and a question the
close ended stays ended, since it was about the item before the close; one still
needed is asked again.

Who held the item is still on the record. The card (`get_work_item`, a
`verbose` answer), the full record (`GET /api/planning/work-item`) and the briefs of the HTTP
reads (`GET /api/planning`, `GET /api/planning/work-items`) and the nodes of
`GET /api/planning/graph` carry two fields
that are `null` for open work; the compact rows of `list_work_items` and
`search_work_items` do not:

| Field | For a closed item |
| --- | --- |
| `closed_at` | when it last entered its finished state: its last `created`, `transitioned` or `opened` event in history order, or its creation when the history holds none. An edit after the close does not move it |
| `last_claim_ref` | who held it when it closed, as `claim_ref` names a holder; `null` when it closed unheld |

That moment is the one every read gives a closed item: a chain member's `closed_at`
follows it, and `GET /api/planning/volumes` counts the item closed at it. An item filed
straight into a finished state, which never moved, closed when it was filed.

A move into the finished state the item already stands in is no entry: it writes
nothing, so `closed_at`, `last_claim_ref`, the revision and the history stay as the
close left them, and the answer is the item as it stands with the warning `MAIN-12 is
in Done already`. A move from one finished state into another, and a close after a
reopen, are new entries.

The Work filter's «Closed in a period» reads `closed_at`, and keeps exactly the cards
`GET /api/planning/volumes` counts as completed or cancelled for the same days. The board's
address names that condition by the planning module's state keys `period` (`today`, `week`,
`weeks4` or `custom`) and, for `custom`, `from` and `to`, the first and the last day taken
in, `2026-11-12`; with `cat=completed` or `cat=cancelled` it is one category's closed work.

`last_claim_ref` is the claim still on the item, for one a build before this
rule closed with its claim left live; otherwise the holder named by the newest
`released` event since the item's latest transition -- the release the close
wrote, or a separate release sent after an older close, including a lease that
expired then. A release before the close is not the holder at the close, and
the field is `null`.

The card's own read says more about who that was: `last_claim_executor` is the
same `executor` its claim, steps and agents carry, for the holder
`last_claim_ref` names, with `state` `none` when there is no session to open.

### Completing a goal or stage

A goal or stage is done when nothing under it is open, so a move of one to a
`completed` state is refused with the `children` guard (409 `workflow_guard`) while
an item under it, at any depth, is open, one in `triage` or `deferred` included.
`force` does not carry it, and a person meets it as an agent does. The message names
up to five of the open items and counts the rest: `[children] MAIN-3 has 7 open
item(s) under it: MAIN-4, MAIN-5, MAIN-6, MAIN-8, MAIN-9 and 2 more; close, cancel or
move out what is open under it, and it awaits confirmation once nothing is`. When a
ticked step of the goal or stage names some of them, it goes on: `Its ticked steps name
MAIN-5, MAIN-6: check each, and close what is done rather than move it out`.

Work moved out to clear the way for the close stands open in triage. When a ticked step
names such an item, and it stands open under no other goal or stage, the answer that
completes the goal or stage says so in `warnings`: `MAIN-3 has ticked steps naming work
that left it and is still open: MAIN-5; check each, and close what is done`. Valkama
closes none of them: a ticked step does not prove the item it names is done.

**Awaiting confirmation.** The write that closes, moves out, moves away or deletes
the last open item under an accepted open goal or stage brings it to
`container_state: awaiting_confirmation`, and in the same transaction:

- the answer of that write, over HTTP and as an MCP acknowledgement, adds
  `awaiting_confirmation`, the references of the goals and stages that came to wait
  in it. Confirming the last open stage under a goal is such a write: the goal comes
  to wait in it;
- Valkama records `awaiting_confirmation` on the goal or stage in a call of its own,
  with the tool `awaiting-confirmation` and the author `valkama`. Its detail names
  what closed without being done and what left, such as `cancelled MAIN-12, MAIN-14;
  moved out MAIN-15`, at most 512 characters, the references that do not fit counted
  as `and N more`. A goal or stage with no steps ends it with `no steps: check it
  against its description`. The record's kind asks for a session, so it wakes the
  sessions working there (see [the hook contract](hook-contract.md));
- when an agent's write did it, that agent's top-level session follows the goal or
  stage, so a coordinator whose subagent closed the last task hears it. A person's
  write and Valkama's own subscribe nobody.

While it waits, a read of it by parts names the part `confirmation` in its card's
`parts`, with `count` the items it lists, and reads it by that name:

| Field | What it holds |
| --- | --- |
| `since` | when this period of waiting began |
| `steps` | how many steps the goal or stage has; 0 means it is checked against its description |
| `cancelled` | the items under it that were cancelled, each `{reference, reason}`: the reason of the move that cancelled it, else its summary's `why`, else its `done`, else `null` |
| `moved_out` | the items that left it and did not come back, each `{reference, reason}`: the reason the move out gave, or `moved under MAIN-7`; `null` where the move recorded none |
| `asked` | the id of the owner's confirmation question, once it is asked; `null` before |
| `left_for_next_session` | when the owner left it to the next session; `null` otherwise |

A goal or stage that does not wait has no such part, and a read that names it answers
without the field.

**Confirming.** Any session or a person confirms it by completing it, under the guards
a task meets: every step ticked and a summary. Whoever confirms checks its steps, or
its description when it has none, against what was done; when something is missing,
they file a task under it, which brings it back to work. A new or reopened item under
it, or one moved under it, ends the wait in that write, and an open confirmation
question ends `expired` with `expired_reason: withdrawn`.

**The owner's question.** The planning sweep's `confirmations` step asks the owner
when no live session works on the goal or stage (see [Participants](#participants)),
or when a day has passed since the wait began and nobody confirmed it. It asks once
in a period of waiting, in a call of Valkama's own with the tool
`confirmation-question`: `kind` `question`, purpose `confirm`, the prompt `All work
under MAIN-3 is closed: confirm it, or leave it to the next session that takes work in
this space.` followed by what was cancelled and what moved out, each with its reason,
and its steps, or `It has no steps: check what was done against its description.`,
and one required choice field, `answer`, with the options `confirm` (`Confirm it`)
and `leave` (`Leave it to the next session`).

Only a person answers it, in Valkama (`owner_only`, 403, for an agent), and as with
[review's question](#review-asks-the-owner) it is not declined, its answer is not
changed and an own variant is no answer to it (`[purpose]`). Valkama asked it, so
nobody withdraws it (`not_asker`, 403): the write that ends the wait ends it. The
answer is carried out in the write that gives it, and a refused move refuses the
answer; the answer's record says what it did as `carried_out`:

- `confirm` ticks the open steps as the person's, writes the summary `done`
  `Confirmed by the owner: all work under it is closed.`, `next` `Nothing: the work
  under it is closed.` and the answer's note as `why`, and moves it to the first
  `completed` state of its workflow: `carried_out: completed`;
- `leave` leaves it as [words that wait](#words-that-wait-for-a-session) for the first
  session that takes work anywhere in its space, with the scope `space`, and records
  `left_for_next_session`: `carried_out: left_for_next_session`. It goes on waiting,
  and no question is asked again in this period.

A session's confirmation while the question is open completes it, which ends the
question with `expired_reason: item_completed`. A confirmation question does not hold
that completion (see [the `question` guard](#review-asks-the-owner)).

### Cancelling a goal or stage

A goal or stage is cancelled with the open work under it, at any depth, so a cancel
of one with open work under it takes two calls: the first answers with what would
close, the second confirms it.

The first call, a move of the goal or stage to a `cancelled` state without
`cancels`, is refused with code `cancel_list` (409), and nothing is written. `force`
does not carry it, and a person meets it as an agent does. Its body carries, beside
`code` and `message`:

| Field | What it holds |
| --- | --- |
| `cancels` | the open items under it, at any depth, in number order: `reference`, `title`, `kind`, `state` (`{key, name, category}`, `null` for an accepted open goal or stage) with `container_state`, and `holder`, who holds the item or one of its steps, empty when nobody does |
| `dependents` | the open items outside that list that wait on one of its items or on the goal or stage itself: `reference`, `title`, `kind`, `waits_on` and `how`, `blocks` for a `blocks` link and `deferred` for work [put off](#putting-work-off) until it; one row for each item waited on |
| `list_token` | 16 hexadecimal digits that fingerprint the list |

The second call is the same move with `cancels` set to `list_token`. The server
builds the list again and cancels exactly that list when its token matches; when
it does not, because work was filed under the goal, a holder or a state changed, or
a dependent came or went, the call is refused again with the new list and its
token, and nothing is cancelled. A new title, description or comment changes no
token. The token is the first 16 hexadecimal digits of the SHA-256 of
`{"cancels": [[reference, state, holders], ...], "dependents": [[reference, waits_on,
how], ...]}` written as JSON with sorted keys, no spaces and ASCII only, where
`state` is the item's state key or, for an accepted open goal or stage, its
`container_state`, `holders` is the sorted `holder` list, and each table is sorted.
It holds nothing on the server, so any caller that read the list gets the same one.

In that one write every item of the list moves to the first `cancelled` state its
workflow reaches, the deepest first, with the reason `cancelled with MAIN-3`, so its
`transitioned` detail reads `cancelled: cancelled with MAIN-3`. The guard for what a
person did holds for the goal or stage named, not for the work under it. Each
closes with a summary written as a new report: one without a summary gets `done`
`Cancelled with MAIN-3.` and `next` `Nothing: the goal or stage it served was
cancelled.`; one with a summary keeps its `done` and gets `next` `Nothing: cancelled
with MAIN-3, the goal or stage it served.`, the summary before staying a report in
its comments. The goal's or stage's `reason`, when the move gives one, is each
summary's `why`. Their claims and step claims end and their requests end as
[a close ends the claims](#a-close-ends-the-claims) says. What was put off until an
item of the list comes back as that item closes, as [putting work off](#putting-work-off)
says, unless the cancel closes it too: the goal or stage itself, or another item of the
list, put off until its own work is cancelled where it stands, and the cancel ends its
condition. An item of the list whose
workflow reaches no `cancelled` state refuses the whole cancel, before any list is
handed over: `[transition] MAIN-14 is under MAIN-3 and cannot be cancelled from where
it stands`. `cancels` with any other move, a task's cancel among them, is refused with
`invalid_request`.

The answer, and `applied.transition` of a batch, adds `cancelled`, the references of
the items under it the cancel closed, and `released`, a list of `{reference,
holder}` for each claim it ended on them, in place of the one holder a close names.

A cancel of a task, or of a goal or stage with nothing open under it, is one call.
Any close, completed or cancelled, adds `freed`: the open items it blocked that
nothing open blocks any more, by reference. An open item still linked `blocks` to a
cancelled one names it in `cancelled_blockers`.

### Moving work out of a goal or stage

An item leaves its goal or stage with a reason, by the `move_out` group of
`apply_work_item_changes` or `POST /api/planning/work-item/move-out` with
`{id, reason, force?, expected_revision?, author?}`. In one write:

- it goes to the top level, and to the first `triage` state its workflow reaches
  from where it stands, or stays in the `triage` state it is in; its
  `transitioned` detail reads `triage: moved out of MAIN-3: <reason>`;
- it keeps `started_at`, its claims and step claims end (`released`), and its
  basis goes, as every move to triage takes it;
- a goal or stage takes the work under it along and becomes a goal; an accepted
  one goes to triage too, though no move puts one there, and the work under it
  stays as it was, which the queue does not give while the goal stands in triage;
- the goal or stage it left records `child_left` with the detail `MAIN-12:
  <reason>`, which its [`confirmation` part](#completing-a-goal-or-stage) reads,
  and comes to await confirmation when nothing under it is open any more.

The answer adds `moved_out: {from, reason}`, `from` the reference of the goal or
stage it left; over MCP the acknowledgement carries it, and `applied.move_out`
says `state`, the key of the triage state, and `released`. It is refused with
`invalid_request`, nothing written, without a `reason` (`[move_out]`), for an item
under no goal or stage or a closed one (`[move_out]`), for one whose workflow
reaches no `triage` state (`[move_out]`), and for one another session holds:
`MAIN-12 is held by …; pass force to move it out anyway`. `force` carries the
last through and records `overridden` with `claim`. An agent moves nothing out, here or by
`parent`, from under a goal or stage that [waits for the owner's word to
start](#a-goal-that-waits-for-the-owners-word): `[start_on_word]`, 409, `force` or not.

**Moving under another goal or stage** is the edit `update {parent}`. The goal
or stage it left records `child_left` with the detail `MAIN-12: moved under
MAIN-7`, and both come to await confirmation, or stop, in that write. The new
parent meets the rules of a creation's, and two more:

- an accepted open item, one with a basis and in neither `triage` nor
  `deferred`, is refused under a goal or stage that, or one over which, stands in
  `triage` or `deferred`: `[parent] an accepted item does not move under a goal or
  stage that is not accepted: accept it first, or move the item out`;
- an item in `triage` moved under goals and stages all accepted and open is
  accepted with them, as if filed there: basis `inherited`, a task in the first
  `ready` state its workflow reaches, a goal or stage in the service state with
  the work in triage under it, and the reason `moved under MAIN-7`. An item put
  off stays put off.

A parent in another space is refused as before.

### Converting a task into a goal or stage

A task becomes a goal or stage, and a goal or stage with nothing under it a task
again, by the `convert` group of `apply_work_item_changes` or
`POST /api/planning/work-item/convert` with `{id, to, leftover?, force?,
expected_revision?, author?}`. `to` is `stage` for a task under a parent and
`goal` for one without, the word its place gives, or `task`, `bug` or
`improvement` for a goal or stage. In one write:

- the item keeps its number, title, description, comments, history, links,
  questions, subscribers, refs, steps with their ticks and the wait it was put
  off on; a `bug` or `improvement` made a goal or stage takes its kind as a label;
- a task accepted and open comes to stand in the service state, recorded `opened`
  with `converted from a task`, and loses `started_at`, which a goal or stage
  reads from the work under it; a goal or stage accepted and open goes to the first
  `ready` state, recorded `transitioned` with `<key>: converted from a goal`; each
  keeps its basis, and one in `triage` or `deferred` stays there;
- its claim and step claims end (`released`, `checklist_released`);
- a held task, by its claim or a claim of a step, leaves the work at hand in a new
  task under it: its holder with the call that took the claim, so the lease reads
  as it did, every claimed step with its claim (`claimed`, `checklist_claimed`),
  the steps `leftover.steps` names by `item_id`, with their ids and ticks, the
  title `leftover.title` or the task's own, its kind, priority, `started_at` and
  projects. It stands in the first `active` state, or in the task's `blocked`
  state for the same reason, with the basis `inherited` under goals and stages all
  accepted and open, else the task's. A task nobody holds leaves one only when
  `leftover` is sent, in the first `ready` state, or `triage` when the item is in
  triage or deferred; without one the task's projects are dropped, since a goal
  or stage names none;
- the top-level session of each holder follows the converted item;
- the goal or stage it stands under, and the item, are marked: a goal or stage
  made a task stops awaiting confirmation, and its `confirm` question is
  withdrawn.

The item records `converted` with the detail `task -> stage`, then `; leftover
MAIN-15: 2 steps`, how many steps went to the new task, and `; projects dropped:
alpha` when so. The answer adds `converted:
{from, to, leftover, projects_dropped}`, `from` and `to` the kinds, `leftover`
the new task's reference or null; over MCP the acknowledgement carries it, and
`applied.convert` says `kind`, `state` (null for a goal or stage accepted and
open, with its `container_state`) and `released`. It is refused with
`invalid_request`, nothing written, for another word, naming the one that passes
(`[convert]`), for a closed item, one in `review`, a goal or stage with any item
under it (one that left does not count) or with `leftover`, and a step
`leftover` does not find (`[convert]`); with `workflow_guard` for an agent's
conversion while a question to the owner other than a `confirm` one is open on
it (`question`, which `force` does not carry); and for an item another session
holds: `MAIN-12 is held by …; pass force to convert it anyway`. `force` carries
the last through and records `overridden` with `claim`.

The refusals that lead here name the word that passes: a parent that is a task,
`MAIN-12 is a task and holds no children: convert it first, with convert {to:
stage} in apply_work_item_changes` (`goal` for one without a parent); an edit of
a task's kind to a goal or stage, `an edit changes kind among task, bug and
improvement: MAIN-12 becomes a stage with convert {to: stage}`; and of a goal's or
stage's kind to a task, `an edit does not make a goal or stage a task: MAIN-12
becomes one with convert {to: task}, and goal or stage follows from the parent`.

### Putting work off

Work that is to wait is put off by the `defer` group of `apply_work_item_changes`
or `POST /api/planning/work-item/defer` with `{id, until, reason, then?, when?, force?,
expected_revision?, author?}`. A `transition` into a `deferred` state is refused,
naming `defer`. `until` is one of:

- a day, `2026-12-01`, which comes at 00:00 UTC;
- a time with its zone, such as `2026-12-01T09:00:00Z` or `2026-12-01T12:00:00+03:00`;
- a count of new comments from 1 to 999, `3 comments` or `1 comment`: every comment
  and reply written on the item after the put-off counts, a person's or an agent's;
- a count and a day or time joined by `or`, in either order, whichever comes first:
  `2026-12-01 or 3 comments`;
- the reference or `work_item_id` of the open item whose close it waits on: not
  the item itself, and not one that [waits for it](#work-that-waits-for-itself), such as a
  goal or stage it stands under. A count goes with no item.

`reason`, at most 400 characters, says why the work waits; the owner reads it when
it comes back. `then` says what is done once the condition comes: `work`, which is what
leaving it out means, sends the work back by itself, and `ask` asks the owner first. An
agent sends `ask` only when what the work waits for is itself the owner's word ("when
the owner asks for it again"); work the owner put off until something goes back when
that comes, since its coming carries their decision out. In one write the item moves to the first `deferred` state its
workflow reaches, with the `transitioned` detail `deferred: until 2026-12-01:
<reason>` (`until 3 comments: …`, `until 2026-12-01 or 3 comments: …`); its claims and step
claims end (`released`), as on every move there, and it shows no `acceptance` while it
waits: the basis and its date are kept with the condition, through another put-off too,
and given back as it returns.

`when` names a condition that brings the work back before the day in `until`, which it needs
beside it (a day or time, with a count too): `{"on": "github", …}`, `package`, `http`
([conditions of the world outside](#conditions-of-the-world-outside)) or `signal`. Another
kind is refused with what to use instead: `for state, name the item in until, which waits for
its close`. A condition that will never come, or can no longer be read, brings the work back
too, with that outcome. No limit of a session counts them.

An item put off already stays where it is, and only what the call names changes: `then`
alone, `reason` alone, `when` alone, which replaces the condition, or a new `until`, which
starts a count of new comments anew and, sent without `when`, takes the condition away, as a
warning of the answer says. What
the owner chose for `then`, in the form, by an option or by an answer that put the work
off, an agent's call does not change: `[deferral] the owner chose what is done once
MAIN-12 comes back: only they change then; send until or reason without it`. The answer adds `deferred`, and `applied.defer` of a batch says `state`,
`deferred` and `released`. It is refused with `invalid_request`, nothing written,
without `until` or `reason` on an item not put off yet, with none of the three on one
that is, for a `then` that is neither word, for an `until` that is no day, time, count of 1 to 999
comments, one count and one day or time, or open item it may wait on, for a count
joined with an item, or a moment already past, and for a closed item
(`[deferral]`); and for one another session holds: `MAIN-12 is
held by …; pass force to put it off anyway`. `force` carries the last through and
records `overridden` with `claim`.

The full record and the card of an item put off carry `deferred`:

| Field | What it says |
| --- | --- |
| `until`, `until_comments`, `until_item` | the moment it comes back, the count of new comments it waits for, or both, whichever comes first; or the reference of the item it waits on alone. What it does not wait on is `null` |
| `reason`, `since`, `by` | why, when and who put it off: `by` is `{author, session_id}` of that call; the card leaves these to the history |
| `reached_at` | when its condition came while the owner is asked whether to take it up; otherwise `null` |
| `when` | the condition beside its `until`, or `null`: `on`, `condition` in words and `condition_message`, `since`, and `checked`, `null` for a signal |
| `then` | what was chosen: `work` or `ask`; `null` on work put off before schema 37 |
| `comes_back` | what will happen once the condition comes, as the tree and the owner's settings stand now: `ready`, `question` (the owner is asked) or `triage` |

The full record of open work that is not put off carries `if_put_off`, `question` or `triage`,
where a put-off with `then` `work` would end anywhere but back to work; the form says so before
the write.

**Coming back.** The work comes back when its day or time passes, read by the
sweep's `returns` step and by `claim_ready_work_item` for its space before it reads
the queue; in the write that settles the check of its `when`, or of the signal it waits for;
in the write of the comment that reaches its count, as that write ends,
and at the sweep's next pass for a comment the store holds by another path; and in
the write that completes, cancels or deletes the item it waits on. A count and a moment come back
on whichever came first: a moment that passed before the comment that reaches the
count, though no pass read it yet, came first. An item merged away passes the wait
to the item it merged into.

Where it goes, the first line that holds decides, and `comes_back` says it beforehand:

| The work | Where it goes |
| --- | --- |
| put off before schema 37 (`then` `null`) | under goals and stages all accepted and open, the owner is asked; else `triage` |
| `then` `ask` | the owner is asked |
| `then` `work`, accepted as it was put off | the first `ready` state its workflow reaches, or open again for a goal or stage, on the basis and the date it had |
| `then` `work`, not accepted then, but under goals and stages all accepted and open now | the same, on the basis `inherited`, where `task_in_goal` is `agent`; the owner is asked where it is `human` |
| `then` `work`, never accepted | `triage`, and a goal with no parent is asked about there where `proposed_goal` is `human` |

Where its workflow reaches no such state, the owner is asked. The return is Valkama's own
call and no word of the owner's: it answers no question they are asked, a goal that waited
for [their word to start](#a-goal-that-waits-for-the-owners-word) waits for it again, and
the work in `triage` under a goal is taken on only as
[acceptance](#the-work-model) says. The move
has the `transitioned` detail `ready: returned, date 2026-12-01` or `triage: returned,
date 2026-12-01`, or the `opened` detail `returned, date 2026-12-01`, and beside it a `returned` event whose detail is `date
2026-12-01`, `comments 3`, `completed MAIN-12`, `cancelled MAIN-12`, `deleted
MAIN-12`, or `condition ` and what came of its `when`, with `; note (untrusted text): …`
where a note came with it. The store keeps that event's key and values (`work_item_return_outcomes`), in
the form of a [composed text](#texts-the-service-composes): `put_off_date` with `until`,
`put_off_comments` with `comments`, `put_off_item` with `reference` and `how`
(`completed`, `cancelled` or `deleted`), or `circle` with `circle`, the items that [waited for
each other](#work-that-waits-for-itself) in order, and for a `when` the key and values of
[a watch's outcome](#texts-the-service-composes), with the note. Wherever the item went, its
record says what it came back with in [`wait_outcomes`](#outcomes-nobody-took-up). A
close or a delete that brought work back answers with `brought_back`, the
references it brought back.

Where the owner is asked, the item stays put off with `reached_at` set, and Valkama asks them
a question of purpose `return`: `MAIN-12 was put off until 2026-12-01; that
has come. Do it, put it off again, or drop it.` (`until 3 new comments` for a
count; `MAIN-12 was put off, and its wait is over: …` for its `when`, whose outcome is kept
and comes with the work once they answer). It is asked once: the item waited on closing again, or being deleted, or
more comments, asks nothing more. A delete of that item, before
or after its close, leaves `until` at the moment the condition came and
`until_item` `null`. Its one required choice, `answer`,
takes `do`, `later` with the text `until`, or `drop` with the optional text
`cancels`, a cancel list's token; a goal or stage is also asked
[when to start](#a-goal-that-waits-for-the-owners-word). As with
[review](#review-asks-the-owner), only a
person answers it, and the answer is carried out in the same write: `do` moves the
item to its first `ready` state (`carried_out: ready`), past a workflow that has no such move, recorded as `overridden`; `later` puts it off until
the new condition (`deferred`), when it asks again (`then` `ask`, as after `later` to any
question whether to do the work), whose count of new comments starts with the answer, `drop` cancels it with a summary saying the owner
dropped it (`cancelled`). While the question is open an agent's claim of the item,
and its move anywhere but a cancelled state, is refused with
`acceptance_question`, which `force` does not carry.

The same question is asked before the condition comes, by the
`put_off_taken_up` text, when an agent moves a task that nobody accepted from `deferred`
into accepted work under accepted goals and `task_in_goal` is `human`. What comes meanwhile
asks nothing more.

An agent may take work put off with `then` `ask` before its condition comes, by its number. The answer to that claim, of the item or a step, says whose
word was awaited: `"ask_owner_first": {"reason": "when the owner asks for it again", "since":
"2026-12-01T09:00:00Z"}`. A move of such work into accepted work says the same in `warnings`.

A claim, or any move out of `deferred`, a cancel included, ends the condition and
withdraws its question; moving the item under another parent keeps them, and so does a launch
that failed. A part split off waits for the same condition; a merge keeps the survivor's. The
move under another parent is held to what a move of the work not put off is: an agent's move
of a task under accepted goals asks the owner where `task_in_goal` is `human`, and accepted work does not go under a goal
nobody accepted. A fired watch set to move the item to `triage` leaves it where it stands
while the question is open. A comment
that reaches the count, or finds the day passed, in the same `apply_work_item_changes`
as a claim, a `transition` or a new `defer` brings nothing back and asks nothing: the
write ends with the item where its own move put it, and that move ended or replaced
the condition. A person who sends `then` `work` on work they are asked about withdraws the
question, and the work goes back at the sweep's next pass. Merged into an item that is not put off, the item's question ends withdrawn in the merge
and moves to the survivor closed, since its answer `do` would move the survivor
from wherever it stands. A survivor put off takes the question still waiting, one for both
where it is asked already, and stays put off until the answer, whatever its own condition
does. It asks first (`then` `ask`) where the merged item was to, and what the owner chose
there stays their choice. A read
writes nothing: a condition that came stands until a write brings the work back.

**A goal or stage put off** keeps the work under it with whoever holds it, and the
queue gives none of it (`ancestor_deferred`) until it comes back. The sessions
working under it hear that it was put off and that it came back, once each; an
agent's write wakes none of them, a person's wakes them all.

### Work that waits for itself

An item waits for another that it is put off until or that blocks it, and work under a goal or
stage waits with it, unless somebody works on it already; a goal or stage closes once nothing
under it is open. A write that would lead these waits back to where they started is refused
with `[wait_circle]` (400), which names the items on the way and why each waits: a put-off, an
option of a question that puts work off or links it, a `blocks` link, a new parent, a
conversion and a merge.

A task waits as well for the state that a [watch](#watches) of its own waits for: one of the
session that holds it or let it go, since the queue does not give such a task. A watch that
would close a circle is refused in the same way as it is set, such as one for the close of a
task that this one blocks, or of the goal it stands under. A watch of any other session holds
nothing and closes none. Other writes are not refused for a circle through a watch.

A circle that arose otherwise, as when a closed item is reopened, a task somebody worked on is
handed back, or a link or a move closed one through a watch, is broken by the
[sweep](#the-planning-sweep). It ends the watch of the circle first, as expired with the outcome
`circle` and none of its action, which wakes its session. In a circle with no watch it brings back the work put off last, with the outcome `circle`, to `ready` or `triage` as its
condition would have, and to `triage` where the owner was to be asked, whom it asks nothing.
Where only links make the circle, it takes off the newest and says so in a comment on the
item that was blocked.

### Review asks the owner

A move into a `review` state from a state of another category is an agent handing
its result to the owner, so it needs what a close needs and says what to check:

- every step done and a summary (`checklist`, `summary`), and no step marked
  `by_previous_holder` (`previous_holder`); `force` carries these;
- `to_check`, text of at most 8000 characters naming what the owner is to check.
  Without it the move is refused with `review_question`, which `force` does not
  carry. `to_check` on a move to any other state is refused with `invalid_request`.

A move between two `review` states is no entry and asks nothing.

The move asks the owner a question in the same write: `kind` `question`, purpose
`review`, the `to_check` text as its prompt and one required choice field,
`answer`, with the options `accept` (`Accept it`) and `return` (`Return it to
work`). The transition's answer names it as `review_request_id`, in
`applied.transition` of a batch too. The owner's alert for it is the review alert,
not a question alert; another question asked in the same call still raises its own.

Only a person answers it, in Valkama: an agent's answer is refused with
`owner_only` (403). It is not declined and its answer is not changed, and an own
variant is no answer to it: each is refused with `invalid_request`, the message
starting `[purpose]`. The answer is carried out in the same write as the move it
names, under the same guards, and a refused move refuses the answer: `accept`
moves the item to the workflow's first `completed` state, `return` to its first
`ready` state, with the answer's note as the move's reason when it fits. The
answer's record says which as `carried_out`, `completed` or `ready`. Only the
session that asked withdraws the question (`not_asker`, 403, for anyone else, a
person included); the withdrawal, `expired` with `expired_reason: withdrawn`,
returns the item to `ready` with the reason `review withdrawn`, and its record
says `carried_out: ready`. A returned item keeps `started_at`.

An item has one live question of review: the latest one asked on it, by its last
move into review or by a merge that joined work in review into it while it stood
there (see [merging](#merging-items-that-are-one-change)), and only while it stands there. Entering review
ends any older question of review still pending on the item, `expired` with
`expired_reason: withdrawn`, before it asks the new one. Only the live question
moves the item. A merge by an earlier build could leave another one pending on its
survivor, in review or elsewhere; its answer or withdrawal is recorded, moves
nothing, and its record carries no `carried_out` but `warnings`, one line starting
`this review question no longer applies`.

A person's move from review to a `triage`, `ready` or `active` state is a return
too: it answers the live question as `return`, with the move's `reason` as the
note, and is refused with `invalid_request` without one, the message starting
`[purpose]`. The item goes to the state the move names.

Leaving review by any other move ends the question: a close as
[a close ends the claims](#a-close-ends-the-claims) says, and a move to another
open state as `expired` with `expired_reason: withdrawn`.

An agent waits for the owner's answer. An agent's move that completes an item, or
that takes it out of `review` to anything but a `cancelled` state, is refused with
the `question` guard while a question asked of the owner is open on the item, and
`force` does not carry it: `[question] MAIN-12 has 1 open question(s) to the owner,
and an agent does not complete it over them: wait for the owner's answer, or
withdraw a question you asked`. A question asked of an agent session does not
count, and a confirmation question does not hold a completion. A person's move is
not held.

A launch moves nothing. The ending of a launch writes its comment and leaves the
item where its agent left it; the launched agent moves the item to `review` with
`to_check` when the work is done. A task its launch left at work goes back to
`ready` when the launch's claim lapses. That claim is taken in a call of the
launch's own (`identity_source` `launch`) and is the lease of the session the
launch started, so it lapses 12 hours after that session ends. The session is
the client's own when the launch assigns or resumes it, and the launch's
(`launch-…`) on a fresh run of a client that announces its session once it runs,
as Codex does; the session that client announces does not hold the claim, and a
resume of that item reattaches to it.

### What a person did reaches the agent

A person works in the interface and an agent through its tools, on the same item
and with no channel between them. So the next agent write to an item says what a
person did there that no agent has been told yet, and an agent cannot close the
item over it without saying so.

**Who is a person.** A write is a person's when its call came through the
interface: its call row's `identity_source` is `browser` and it went to a
Planning path (`/api/planning/...`). That is a fact about the call, not about the
name it is signed with, so an agent signing `author: "user"` is still an agent,
and a person's write signed with any name is still the person's. A launch writes
under the interface's credential too, but what it writes is the launch's, not
the person's words, and it is not counted.

**The window.** A person's writes count from the last write an agent made to the
item: any call row on that item that is neither `browser` nor `valkama`, found
through the item's events and comments, or through the call rows themselves for
a write that logs neither, an edit or a ref. A claim is such a write, so after a
claim only what came later counts, and before any agent wrote, everything a
person did since the item was made. The window keeps no state: an agent's write
moves it by being written, a refused write is rolled back and moves nothing, and
whichever agent writes next -- an orchestrator or its subagent -- is the one told,
once. A write that only files the item among others is not work on it: an edit of
nothing but `labels`, `priority`, `projects`, `parent`, `kind` or `source`, a link, a
`triage_seen` mark, or these together. Its answer carries `from_person` like any
other, and it moves the window only for the session and agent that made it, so
whoever takes the item next is still told. Valkama's own release of a lapsed claim and a write made outside any call
are on neither side. An agent's write to another item -- the far end of a link, or
a comment there that [mentions](#mentions) this one -- does not move this item's
window. Order is the call rows' ids.

**What is told.** Each event, oldest first:

| Field | Meaning |
| --- | --- |
| `kind` | `comment`; `report` (a person recorded a summary); `status` (a state change, `text` the new key and any reason); `claimed`, `released`, `taken_over`; `edited`; `steps_edited`, `step_claimed`, `step_taken_over`, `step_released`, `step_completed`, `step_reopened`; `linked`, `unlinked`; `summary_selected` (an earlier report made current); `question_asked`, `question_answered`, `question_declined`, `question_withdrawn` |
| `via` | always `interface`: the one thing the store proves about who did it |
| `at` | when, as the row records it |
| `comment_id` | for `comment` and `report` |
| `request_id` | for the question kinds |
| `fields` | for `edited`: the fields it changed |
| `text` | what it said, at most 1500 characters, the last one `…` when cut: a comment's body, a report's `done`, an answer as `label: choice` pairs and its note, or a review's summary (see [Reading a question](#reading-a-question)), the prompt of a question asked, declined or withdrawn, an edit's fields as they read now, a step's or a link's detail; absent when there is nothing to quote |
| `cut` | `true` when `text` was cut at the 1500 characters, the rest being in `get_work_item`; absent when it is whole |

**Since 2.5**, four more kinds:

| `kind` | When | Also carries |
| --- | --- | --- |
| `reply` | a person replied in a thread; a new root is still told as `comment` | `comment_id`; `reply_to` or `reply_to_request`, the root; `text`, the reply |
| `question_changed` | a person changed a given answer | `request_id`; `text`, [what changed](#the-difference-between-two-answers), within the 1500 characters |

```json
{"kind": "reply", "via": "interface", "at": "2026-11-03T10:12:00.000000Z",
 "comment_id": 57, "reply_to": 41, "text": "Agreed, take the second option."}
{"kind": "question_changed", "via": "interface", "at": "2026-11-03T12:00:00.000000Z",
 "request_id": "7d1c2a9e-3f4b-4c5d-8e6f-0a1b2c3d4e5f",
 "text": "changed: route flat→threads"}
```

All four count in the window and in the `person_spoke` guard as any act of a
person does.

One more kind is a person's words about this item written on another one:

| `kind` | When | Also carries |
| --- | --- | --- |
| `mentioned` | a person named this item in the `mentions` of a comment, a report, a summary or a description on another item (see [Mentions](#mentions)) | `comment_id`; `from`, the reference of the item that comment stands on; `text`, the comment. For a description: `in: "description"` and no `comment_id`; `from`, the item whose description it is; `text`, the description from the line that names this item |

```json
{"kind": "mentioned", "via": "interface", "at": "2026-11-05T20:31:00.000000Z",
 "comment_id": 61, "from": "MAIN-12", "text": "Decided to keep the old route; MAIN-14 can drop it."}
```

It counts in the window and in the `person_spoke` guard as the other kinds do. Another
agent's mention is never one of these events: it is an agent's words, and it reaches
the holders through the hook and the item's `mentions`, never through `from_person`.

**Since 3.0** a text is whole up to 1500 characters, where it was cut at 300, and a
cut one says `cut: true`; the one bound holds for `from_person` and for the hook's
notices alike. The whole text is in `get_work_item` and `get_work_item_request`. Filing an item,
attaching a session and a recorded override are never told. A drag within a
state, or an edit that changed nothing, says nothing.

**On every agent write.** The answer carries the window as it stood before that
write, as `from_person`, and no key at all when it is empty. It holds the newest
20 events, and `from_person_omitted` counts the earlier ones it left out. It is
read inside the write's own transaction, so a person's write that lands while the
call runs is either in this answer or in the next window, never in neither. An
HTTP write answers without it, and no schema of the interface changed.

### Words that wait for a session

A goal or a stage is never held, so what a person does on one reaches the agent
sessions that work under it, through their hooks, and nobody when no live session
works there. **Since 3.0** such words wait on the goal or stage for the next
session that takes work under it. A person's act on a goal or stage -- a comment,
an edit or any kind above -- while no live session holds work under it or under a
goal or stage over it, or follows one of them, leaves its words waiting from that
act on. Filing a goal or a stage leaves nothing. One record waits per goal or
stage: a later act adds to what it holds rather than adding another. Words also
wait when the session that worked there went quiet past its lease or ended
without hearing them: Valkama's release of its lapsed claim leaves what a person
did over the work after that session's last call, if nobody else works there.
A session can stop working there before anything is released -- it ended while
its claim waits out its grace, or it went quiet past the lease while its
subscription stands -- and the [planning sweep](#the-planning-sweep) leaves the
same words for it.
A record Valkama makes on a goal or stage in a call of its own waits the same way
when its kind is one that asks for a session, which wakes whoever works there; no
kind asks yet, so today only a person's words wait.

A claim of a task, or of one of its steps, by an agent session its client proved
takes every word waiting on the goals and stages over the task, in the claim's
own transaction: a refused claim takes nothing. The MCP answer of the claim --
`claim_work_item`, `claim_ready_work_item`, `claim_work_item_checklist_item`, and
`apply_work_item_changes` or `create_work_item` with `claim` -- then carries
`waiting`, one entry per goal or stage that still holds words for the session:

```json
"waiting": [{"reference": "MAIN-10", "title": "Release 3.0",
  "said": [{"kind": "comment", "via": "interface", "at": "2026-11-16T09:12:03Z",
            "comment_id": 412, "text": "Keep the old route until the docs are out."}]}]
```

`said` holds what a person did there from the act that left the words to the
claim, as the entries of `from_person`, and such a record of Valkama's with
`via: "valkama"`: the newest 20, with `omitted` counting the
earlier ones when there are more, and each text whole up to 1500 characters, a
longer one cut there with `cut: true`. A whole text has no `cut`. The words are
taken once: the next claim under the same goal gets nothing until a person acts
there again with nobody working. A session also hears each act once: a goal or
stage whose acts it already got through another of its open words is no entry,
though both stay as the record. They never lapse, and they go with their item.
The key is absent when nothing waited for the session, and the HTTP answer of a
claim never has it: the interface takes no work for an agent.

### A close over what a person did

An agent's transition into a terminal state, by `is_terminal`, is refused with the
guard `person_spoke` while a person did something on the item that the closing
agent has not been told. The refusal names the events, newest 20, with their
text, and the form that passes: a comment on the item saying what the agent did
about them, in a call of its own, and the close in the next call. What a call
itself writes does not count for its own close, so a `comment` group sent beside
the closing `transition` leaves the refusal standing. `force: true` carries the
close through as it does every guard and records `overridden` with
`person_spoke`, and the answer still carries `from_person`. A cancel whose
`transition.following` names an answered question leaves out that question's
`question_answered` event: the guard reads the rest, so any other act of a person
still refuses.

What the owner's answer to a question on another item did on this one, such as
accepting the tasks of a group with its goal, is left out of a completion by an agent
whose session asked that question and which was told of the answer: its own last write
on the question's item, or its hook's place there, is that answer's call or a later
one. A cancel or a merge undoes what the answer did, so there it still refuses. The
call that carried the answer decides this: whatever it wrote here is left out, and a
write of any other call of a person still refuses. For the agent that asked, and the
orchestrator of its session, the hook's place on the question's item counts even where
the agent does not hold that item, because the answer is addressed to them.

**What the agent has been told.** When the closing call proves its session and
the client hook keeps a marks file for that session and agent (see
[Where each agent's place is kept](hook-contract.md#where-each-agents-place-is-kept)),
the agent has been told what a person did up to the later of two calls:

- its own last write on the item: the newest confirmed call row of that session
  and agent on the item, the closing call left out;
- its hook's place on the item: the last call through which the hook handed it
  everything a person did there. The place counts only when the hook last read the
  item while the agent held it, because otherwise the hook tells only what is
  addressed to the agent.

Another agent's write does not count. A subagent being told does not tell its
orchestrator, and the orchestrator being told does not tell its subagent.

When the call proves no session, or there is no marks file for that session and
agent, the item's window decides instead: the close is refused while the window
is not empty, and any agent's write empties it, as [above](#what-a-person-did-reaches-the-agent),
another agent's filing apart. That covers a client without the
hook, notices switched off, and a marks file that does not read.

The place is read when the close is judged. A hook of a parallel call of the same
agent can record a notice in the seconds between the agent composing the close and
the close arriving, and that notice counts.

A person closing an item is not guarded, nor is a write made outside any call. An
item a person closed or cancelled is told to the agent by its next write's
`from_person`; writing to a closed item behaves as before. `merge_work_items`
judges each merged item before anything moves, because the merge moves its
comments to the survivor. A merged item with something its merging agent has not
been told refuses the merge with `person_spoke`, judged as a close is, and `force`
records it on that item once.

### Mentions

A number in a text is a link and tells nobody: texts name other items all the
time. To tell the work on another item, the write that puts the text names that
item in `mentions`, a list of items by reference or work item id. The text stays
where it is written, and the item it names gets a record that points to it.

**Writing.** These writes take `mentions`:

| The text | Writes |
| --- | --- |
| a comment, a root or a reply alike | `POST /api/planning/work-item/comment`, the `comment` group of `apply_work_item_changes` and each comment where a batch writes several |
| a report | `POST /api/planning/work-item/report` |
| the summary | `POST /api/planning/work-item/summary`, the batch's `summary` |
| the description | `POST /api/planning/work-item/update` beside `description`, the batch's `update` |

The text is not changed and is not read for references.

```json
{"id": "MAIN-12", "body": "Decided to keep the old route; MAIN-14 can drop it.",
 "mentions": ["MAIN-14", "MAIN-15"]}
```

A summary and a description are written again and again, so their write tells
only the items the text it replaces did not name, as prose names them: saving the
same words twice wakes nobody twice, and an item a save leaves out of the text is
news again when a later save names it. A report made current replaces the summary
and follows the same rule; any other report, and every comment, tells each item it
names. An item left out this way is checked like the others, but it gets no record
and counts toward no hour.

A call through the interface names at most 20 items, any other call at most 5, and
a session mentions one item at most 3 times an hour. Refused before anything is
written:

| Case | Refusal |
| --- | --- |
| more items than the call may name | `invalid_request`: `mentions holds at most 5 items` (20 for the interface) |
| an item named twice | `invalid_request`: `mentions names MAIN-14 twice` |
| the item written on | `invalid_request`: `an item does not mention itself` |
| an item that does not exist | `not_found` |
| a fourth mention of one item within an hour by one session | `mention_limit`: `MAIN-14 was mentioned 3 times in the last hour by this session; write once there, or wait` |
| an edit that names items and sends no `description` | `invalid_request`: `mentions are told by a description: send it with them` |

The hour counts the mentions of that item whose confirmed call names the same
session, its subagents included. A call with no session, the interface's or an
unconfirmed one, is not counted, and an unconfirmed call tells nobody either. A
closed item can be mentioned: the record is written and nobody is told. Over HTTP,
`mention_limit` answers 429.

**What is written.** Each item named gets one history event, `mentioned`, under the
call that wrote the text. Its detail says where the words are: the comment's id, a
report and a summary being comments too, or `description:` and the work item id of
the item whose description it is. That call belongs to the item written on, so a
mention does not move the [window](#what-a-person-did-reaches-the-agent) of the
item it names, as the far end of a link does not.

**The answer** says who will hear, beside the comment's own keys:

```json
{"work_item": "MAIN-12", "comment_count": 10, "comment_id": 61,
 "reply_to": null, "reply_to_request": null,
 "mentions": [{"reference": "MAIN-14", "holders": ["claude (session 019a…)"]},
              {"reference": "MAIN-15", "holders": [],
               "told": "nobody yet: no holder, it stays on the item"}]}
```

`holders` are the holder of the item's claim and of each held step, as `claim_ref`
and `claimed_by` name them. `told` is there only when they will not hear it:
`nobody yet: no holder, it stays on the item`, `nobody: closed`, or `nobody: this
call proved no session`. The tools' acknowledgements carry it as `mentions`, and
only when the call told an item. An HTTP answer that is the whole item -- the
report, summary and edit writes -- carries it as `mentions_told`, since that
item's own `mentions` are the records described below. A batch's
`applied.comment`, each entry of `applied.comments` and `applied.summary` carry
the same `mentions`; an `update`'s stand beside `applied`.

**Reading.** Every comment, in every read, carries `mentions`, the references it
named, `[]` when it named none. The `mentions` part of `get_work_item` is the 50
newest texts that named this item, oldest first, with `mentions_total`; the card
only counts them in its `parts`, and so a tool's `verbose` answer carries none.
The HTTP item read carries the newest 50 and the total, and so does every HTTP
answer that is the whole item, the HTTP writes among them.

```json
{"in": "comment", "comment_id": 61, "from": "MAIN-12",
 "at": "2026-11-05T20:31:00.000000Z", "by_person": false, "author": "codex",
 "quote": "Decided to keep the old route; MAIN-14 can drop it."}
```

`in` says where the words are: `comment` for a comment or a reply, `report`,
`summary` for a report that is its item's summary now, or `description`.
`comment_id` is that comment's id, and null for a description. `from` is the
reference of the item the words stand on now, and `quote` the first 300
characters of a comment's body or a report's `done`, or of a description from the
start of the line that names this item, the last one `…` when cut. When that
comment, or that description, went with a deleted item, the record stays and both
are `null`. `by_person` is read from the call, as on a comment. The card of the
item named shows each record as a quiet line in its discussion, by time, leading
to the comment; it is not a thread there, and an answer goes in the comment's own
thread.

**Who hears.** A person's mention is the person's act on the item named: it is a
`mentioned` event in [`from_person`](#what-a-person-did-reaches-the-agent), counts
in the `person_spoke` guard, and wakes an idle holder as any act of a person does.
An agent's mention is never a person's, whatever `author` it signs: it is not in
`from_person` and does not count in `person_spoke`. The holders hear it at their
next tool call, in a block of the notice of its own. It wakes a session or
continues its turn only when its comment
[waits for a reply](#a-comment-that-waits-for-a-reply): then it wakes the holders
of the item named, once and within a day of being written. Who is told and when is
in [the hook contract](hook-contract.md#who-is-told). With nobody holding the item,
the record waits on it for whoever takes it next.

**Merging.** A record stays where it was written: the mentions of a merged item
stay on it and do not move to the survivor. A comment that moves in a merge keeps
what it named, and its records then name the survivor in `from`. A description
stays on its item, so its records go on naming the merged item.

### Questions and decisions

`create_work_item_request` creates a persistent question or decision for one work
item. `get_work_item_request` and `list_work_item_requests` are read-only tools.
The answer, decline and expire tools take the request's own `expected_revision`;
it is independent of the work item revision. Only one concurrent resolution can
succeed. An ended bound execution or elapsed deadline prevents a late answer,
and so does the end of the session a request was
[asked of](#a-question-asked-of-an-agent-session); those are read, not written, and
reading effective expiry does not write to an attached store. A close of the item
ends the request in its own write ([closing](#a-close-ends-the-claims)), and a
closed item takes no new request.

A request record says why one ended unanswered in `expired_reason`: `deadline`,
`withdrawn`, `execution_closed`, `item_completed`, `item_cancelled`, or the
`session_gone` that is only read; `null` otherwise. `purpose` names what the owner's
answer carries out -- `review`, `confirm`, `return`, `goal`, `task`, `cancel`,
`condition` or `triage` -- or, on a request asked of a session, `consent`, and is
`null` on every other request. A question a write that waits for the owner
carries also names its `action_id`
([Writes that wait for the owner](#writes-that-wait-for-the-owner)). The compact form of `get_work_item`'s `questions` carries each of
the two only where it is set.

Fields have stable IDs and one of five types: `text`, `choice`, `multi_choice`,
`boolean` or `verdict`. A required boolean can be answered `false`; omission is
different. There is no implicit permission grant or automatic execution resume.

A field is `{id, label, type, required, options}` and may add five keys:

| Key | Value | Rule |
| --- | --- | --- |
| `description` | markdown of 1 to 8000 characters | on a field of any type: what the field asks, or the point it decides. The interface folds it as it folds an option's description |
| `group` | text of 1 to 200 characters | the fields of one group stand together, and the interface draws them as one section under that heading |
| `under` | `{field, option}` | the field is shown and answered only while the answer of `field` holds `option`; see below |
| `recommended` | `accept`, `later` or `reject` | on a `verdict` only; a `choice` and a `multi_choice` recommend on their options |
| `why` | markdown of 1 to 8000 characters | beside `recommended` only: why the asker recommends that verdict. The interface shows it where the person points at or focuses the recommendation |

A question holds 1 to 40 fields, a field at most 20 options, and the fields of one
question fit in 64 KiB as stored; a refusal names the limit. What a field or an
option was not given it does not say on the way back, and a question written
without the five keys is what it always was. The published schema of
`create_work_item_request` names every key, so an agent reads them from the server
whatever its skill says.

**A verdict** is one line of a review: a point the person accepts, puts off or
rejects. Its `options` is `[]`, its answer is `accept`, `later` or `reject`, and the
interface names the three in the person's language. Like a `choice`, it takes an
own variant in place of the verdict, and a comment.

**A field under another** belongs to the answer of an earlier field, its parent:
the steps of an accepted point, the way of doing it, the detail of one option. The
parent is a `verdict`, `choice` or `multi_choice` field that stands earlier and is
under nothing itself, so there is one level. `option` is `accept`, `later` or
`reject` under a verdict, and one of the parent's option ids under a `choice` or a
`multi_choice`. A parent holds it when that is its verdict, its chosen option, or
one of its chosen options; an own variant holds none. The field stands in its
parent's group: it leaves `group` out or repeats the parent's. A schema stays flat:
a field under another is one more entry of `fields`, never nested in it.

While its parent does not hold `option`, the field is hidden. An answer gives a
hidden field nothing: no value, no own variant and no comment. A required field is
required only while it is shown. The parent is never worked out from what is
chosen under it: steps all left out under `accept` are an error to correct, not a
third state of the verdict.

Two points of a review, one with its steps and one with its way under `accept`:

```json
[{"id": "p4", "label": "P4 Checks: false alarms", "type": "verdict", "required": false,
  "options": [], "group": "Checks", "recommended": "accept",
  "why": "All fourteen were the same rule.",
  "description": "Fourteen refusals last week were false alarms."},
 {"id": "p4-steps", "label": "Steps", "type": "multi_choice", "required": true,
  "under": {"field": "p4", "option": "accept"},
  "options": [{"id": "p4a", "label": "Mark the 14 refusals, then narrow the rule", "recommended": true},
              {"id": "p4b", "label": "Check the claim against the file it names", "recommended": true},
              {"id": "p4c", "label": "Skip the check on an intermediate stop"}]},
 {"id": "p13", "label": "P13 A 400-line limit for .vue files", "type": "verdict",
  "required": false, "options": [], "group": "Web code", "recommended": "accept"},
 {"id": "p13-way", "label": "How", "type": "choice", "required": true,
  "under": {"field": "p13", "option": "accept"},
  "options": [{"id": "per_block", "label": "vue/max-lines-per-block", "recommended": true,
               "why": "The rule already exists; no file moves."},
              {"id": "css_file", "label": "Styles in CSS files"},
              {"id": "split_first", "label": "Split the files first"}]}]
```

`recommended` is what the interface fills a draft from, and filling sends nothing.
Choosing `accept` on a verdict with a field under it fills that field once, the
first time: a `multi_choice` with its recommended options, or all of them when none
is, and a `choice` with its recommended option, or nothing. "Accept recommended"
gives every verdict still undecided its recommendation and leaves what the person
already chose.

Each refusal names the field and how to put it right, with `invalid_request` and
nothing written:

| Mistake | Refusal |
| --- | --- |
| options on a verdict | `field p1: a verdict takes no options; put steps or ways in a field with under: {field: p1, option: accept}` |
| a parent no earlier field is | `field p4-steps: under names p4, which no earlier field has; a parent stands before its children` |
| a parent of another type | `field p4-steps: under names p4, a text field; a parent is a verdict, choice or multi_choice field` |
| an option the parent lacks | `field p4-steps: p4 is a verdict, so under.option is accept, later or reject`; `field web-detail: option x is not an option of areas` |
| more than one level | `field x: under names y, which stands under z; one level: put it under z` |
| another group than the parent's | `field p4-steps: a field under p4 stands in p4's group; leave group out` |
| `recommended` on a field that is no verdict | `field p11: recommended on a field is for a verdict; in a choice put it on the option` |
| `why` on a field without `recommended` | `field p4: why says why recommended; give recommended or leave why out` |
| `why` on an option not recommended | `option keep: why says why it is recommended; give recommended: true or leave why out` |
| a group split by another | `group Checks is split by Web code: fields of one group stand together` |
| more than 40 fields | `fields must contain between 1 and 40 fields` |
| a key a field does not take, or one it requires missing | `each field requires id, label, type, required and options and may add description, group, under, recommended and why; one field: {"id": "scope", "label": "Scope", "type": "choice", "required": true, "options": [{"id": "small", "label": "Small"}, {"id": "full", "label": "Full"}]}` |
| a field or option id that is not a lowercase identifier | `field and option ids must be stable lowercase identifiers (a-z first, then a-z, 0-9, _ or -; at most 64), as in {"id": "scope", …}`, with the same field in full |

A field without a group between two fields of one group splits it as well, and the
refusal names that field: `group Checks is split by p7, which has no group: fields
of one group stand together`. An answer is refused the same way:

| Mistake | Refusal |
| --- | --- |
| a value, own variant or comment for a hidden field | `answer p4-steps stands under p4=accept, and p4 is later; leave it out` |
| a required field left empty while it is shown | `answer p4-steps is required because p4 is accept; give an option or your own variant in own` |
| a verdict that is none of the three | `answer p1 is accept, later or reject` |

In the first, the parent reads as its answer: its verdict, its chosen option ids,
`own variant`, or `unanswered`.

An option is `{id, label, description?, recommended?, why?, actions?}` and takes no other key.
`description` is markdown of 1 to 8000 characters and `recommended` a boolean, true
on at most one option of a `choice` and on any number of a `multi_choice`. `why` is
markdown of 1 to 8000 characters on an option whose `recommended` is true, and
nowhere else: why the asker recommends it. A list under a comment takes the same
option.

#### Options that carry writes

**Since schema 33**, an option of a `choice` field may carry `actions`: 1 to 20
Valkama writes the owner's choice of that option carries out. The set is closed, and
no script or command can be attached:

| `do` | Keys | The write |
| --- | --- | --- |
| `transition` | `state`, `reason?` | moves the item to a state that is not terminal, deferred or review, and not the one it stands in |
| `close` | `summary` (`{done, next, why?, friction?}`), `state?` | closes the item with its summary, in `completed` unless `state` names another terminal state |
| `tick` | `step` | ticks an open step of the item, named by its `item_id` or a prefix of it |
| `defer` | `until`, `reason`, `then?` | puts the item off, as the defer of `apply_work_item_changes` does; `then` is the owner's choice once they choose the option, and left out it keeps what was chosen on work put off already |
| `link`, `unlink` | `other`, `kind` | adds a link the item lacks, or removes one it has |

Every action may name the item it acts on in `item`, an item of the same space;
without it the action acts on the item asked about. One option moves an item once:
`transition`, `close` and `defer` together name each item at most once.

The server checks each action when the question is asked, as its write would be
checked, and refuses the question naming the option: `[option_actions] option drop:
MAIN-4 stands in ready already`. It stores the action as checked, with `seen`, where
its item stood (`state`, and a tick's `step_text`), and with the line under the option
it composed from the action itself: `text`, the English an agent reads, and `line`,
its key and values ([Texts the service composes](#texts-the-service-composes)):

```json
{"do": "close", "item": "MAIN-41", "state": "cancelled",
 "summary": {"done": "The route is gone.", "next": "Nothing."},
 "seen": {"state": "triage"},
 "line": {"key": "close", "values": {"reference": "MAIN-41", "title": "Docs of the old route",
          "state": "cancelled", "summary": {"done": "The route is gone.", "next": "Nothing."}}},
 "text": "Close MAIN-41 «Docs of the old route» in cancelled, with the summary: The route is gone."}
```

`actions` on any other field, on a list under a comment or on a question to a session
is refused, and so is a decision the agent decides itself: only the owner's answer
carries them out. Such a question is answered only by the owner, from the interface;
it is never declined, its answer is never changed, and an own variant in place of the
choice carries nothing out. Only the session that asked withdraws it. The asking
session follows the item.

When the owner answers, each action of the chosen option is checked again against
`seen`. One that no longer applies is not made: its item is gone or closed, a move
finds its item in another state, a tick finds its step gone, reworded or ticked, a
link finds the link there already or an unlink gone already. The rest are made one
by one, each under its item's ordinary refusals; one refused is undone whole and the
others still run. Each records an `option_action` event on the item asked about,
`<outcome>: <text>`, with `: <why>` behind one not made, which the asking agent hears
as the owner's act. Read on the item, the event carries `option`, what a person reads it
from: the action's `line`, its `outcome` and `why`; an event whose question is gone has
none. The question keeps the results by field in `option_results`,
present once an answer carried out some:

```json
"option_results": {"route": [{"outcome": "carried_out", "why": null},
                             {"outcome": "inapplicable", "why": "the step of MAIN-40 was ticked since"}]}
```

`outcome` is `carried_out`, `inapplicable` or `refused`, and `why` is the server's
reason, `null` for one carried out.

`answer_work_item_request` and `POST /api/modules/planning/request/answer` take
`answers` and an optional `note` of at most 8000 characters. A comment over an open
question is not an answer, and neither is a reply in its thread.

**Since 2.5**, an answer has four parts, each optional where the field allows it:

| Part | Shape | Meaning |
| --- | --- | --- |
| `answers` | `{field: value}` | the chosen option, options or text of a field |
| `own` | `{field: text}`, at most 8000 characters each | the person's own variant of a `choice`, `multi_choice`, `boolean` or `verdict` field. It replaces the choice of a `choice`, `boolean` or `verdict` field, so that field takes one or the other, and stands beside the chosen options of a `multi_choice`. A `text` field has none: its text is already free |
| `field_notes` | `{field: text}`, at most 2000 characters each | a comment on any field but a `text` one, which is refused: its text is its own comment |
| `note` | text, at most 8000 characters | a comment on the whole question |

A required field is answered when it has a value or an own variant, and every
part that is given is checked against its field. **The note no
longer stands in for required fields**: an answer that leaves one out is refused,
naming it, with `answer <field> is required; give an option or your own variant in
own; a note no longer stands in for a field`. An answer given before 2.5 with a note
in place of a field stays as it was written and reads as that field unanswered and
a comment on the question.

A question stays a request and writes no comment. The answer in force is kept in
`answers_json` as one flat object, with three keys no field id can take: `_own`,
`_notes` and `_note`.

```json
{"route": "threads", "areas": ["ui", "mcp"],
 "_own": {"release": "In a week, after acceptance"},
 "_notes": {"route": "Threads serve the digest too"},
 "_note": "A comment on the whole question"}
```

A review is answered just as flat. A verdict's value is its word, a field under
another is one more key, and a point's comment and own variant are the field's:

```json
{"p1": "accept", "p12": "later", "p15": "reject",
 "p4": "accept", "p4-steps": ["p4a", "p4c"],
 "p13": "accept", "p13-way": "per_block",
 "_notes": {"p15": "Frozen until spring"}, "_own": {"p9": "Labels only, no filtering"}}
```

So a comment on one point, an own variant, versions, search and export work on a
review as on any question.

Every read gives the parts apart, as `answers`, `own`, `field_notes` and `note`,
with `note: null` when there is none. A
reader that opens `answers_json` itself, or a build from before 2.5, sees those
keys among the answers.

**Changing an answer**, since 2.5. A given answer can be changed while its item is
open, by a person or by an agent: `answer_work_item_request` with `change: true`,
or `POST /api/modules/planning/request/change` (`/api/planning/request/change` on
the neutral boundary). The body is the answer's, with the request's
`expected_revision` required:

```json
{"data_scope_id": "…", "space_key": "MAIN",
 "id": "7d1c2a9e-3f4b-4c5d-8e6f-0a1b2c3d4e5f", "expected_revision": 2,
 "author": "user", "answers": {"route": "threads"},
 "field_notes": {"route": "Threads serve the digest too"}}
```

A change gives the whole new answer: a part it leaves out, an own variant or a
comment, is not carried over from the answer it replaces. A change keeps the replaced answer as a version, writes the new one in its place,
raises `answer_version` and the request's `revision`, moves `resolved_at` to the
time of the change and writes the history event `request_changed` with the
request's id as its detail. A reader that asks with `answered_after` therefore
gets a changed answer as a new one. Refused, with nothing written:

- an answer equal to the one in force, with `invalid_request` (`unchanged`); the
  options of a `multi_choice` are a set, so the same ones in another order are equal;
- a request that is not answered, an item that is closed, and a request with 50
  versions, with `workflow_guard`;
- a stale `expected_revision`, with `revision_conflict`.

An answer without `change` is still given once: a second one is refused with
`workflow_guard`. Who changed it is in `by_person` of each version.

#### The difference between two answers

A change is told and shown as what it changed, row by row: two whole answers of a
review do not fit in one notice. One rule makes the difference, on the server for
the text of `question_changed` and in the card for its previous answers, and the
example below holds both to it.

The difference compares the two answers field by field, in the order of the
fields, and then the note on the whole question. Each part of a field that differs
is one row, its value first, then its own variant, then its comment:

| What differs | The row reads |
| --- | --- |
| the value of a `verdict`, `choice` or `boolean` | `p12 later→accept`, the ids or words as stored; no value on one side is `—`: `p17 —→accept`, `p13-way per_block→—` |
| the options of a `multi_choice` | `p10-steps +lock −glob`: the added ones, then the removed ones, each in the order the field offers them |
| the text of a `text` field | `scope rewritten` |
| an own variant | `p9 own variant: Labels only` when given or changed; `p9 own variant removed` |
| a field's comment | `p15 comment: Frozen until spring`; `p15 comment removed` |
| the note on the question | `note: Ship it after the docs`; `note removed` |

A quoted own variant, comment or note is cut at 60 characters, the last one `…`.
The text of `question_changed` is `changed: ` and the rows joined by `; `, within
1500 characters: rows that do not fit are left out from the end and counted, as
`; and 4 more`. The card draws the same rows in the same order in the person's
words, with labels in place of ids, for a question it draws as a review (one with a
`group`, or with more than 8 verdict fields); it shows any other question's versions
whole, as before.

The replaced answer and the one in force:

```json
{"p1": "accept", "p10": "accept", "p10-steps": ["glob", "scan"], "p12": "later", "p15": "reject"}
{"p1": "accept", "p10": "accept", "p10-steps": ["scan", "lock"], "p12": "accept", "p15": "reject",
 "_notes": {"p15": "Frozen until spring"}}
```

with `p10-steps` offering `glob`, `scan` and `lock` in that order, differ in three
rows, and `question_changed` says:

```text
changed: p10-steps +lock −glob; p12 later→accept; p15 comment: Frozen until spring
```

#### Reading a question

An agent reads a question three ways:

- The `questions` part of `get_work_item`, which the card counts in its `parts`
  as `count`, `open`, `lists_open` and `addressed_open`:
  `{"total": 6, "open": 2, "lists_open": 1, "items": […], "truncated": true, "addressed_open": 0}`.
  At most 5 items: the open questions first, then the open lists, then the newest
  closed. A [list on a comment](#a-list-on-a-comment) is in `total` but never in `open`:
  the owner is not told of it, so an item with `open` 0 waits for no answer. A request asked
  of an agent session is none of them and counts in none of the numbers but
  `addressed_open`, the open ones. The full record of the HTTP read has no such
  key; an HTTP read that names the part does.
- `list_work_item_requests` takes `space`, `id` (one item), `status`,
  `answered_after`, `decision`, `limit`, `offset` and `addressed`, and answers in the compact
  form below, or whole with `full: true`. It leaves out every request asked of an
  agent session, unless `addressed: true`: then it lists only the open requests
  asked of the session of the call, and refuses a call that proved none. Its page
  says `truncated` and `next_offset` as every list does. `answered_after` keeps only
  answers given after that timestamp, oldest first by `answered_at` and then by id,
  so a reader takes what came since by passing the last `answered_at` it read and
  asking again while `truncated` is true. A page never ends between two answers of
  one time: it runs past `limit` by the tie, because the next page starts after that
  time. Without `answered_after` the newest question comes first. `decision`, within `space`
  or `id`, finds the owner's earlier decisions by their words, as the read above does, the
  newest answer first; a request found by a replaced answer shows the one in force.
- `get_work_item_request` answers with one question whole.

The compact form carries no options and no descriptions:

```json
{"id": "…", "reference": "MAIN-12", "status": "answered", "question": "Which way?",
 "answer": [{"field": "path", "value": "keep", "label": "Keep it"},
            {"field": "areas", "value": ["api", "web"], "label": "The API, The web"},
            {"field": "sure", "value": false, "label": null}],
 "note": "And the docs.", "answered_by": "user", "by_person": true,
 "answered_at": "2026-11-02T09:00:00.000000Z"}
```

`reference` is the work item the question was asked on.
`question` is the first 160 characters of the prompt, with `…` when it was cut.
`status` is the effective one. `field` is the field's id and `value` the answer as
stored; `label` is what was chosen in a `choice` or `multi_choice` and null for a
`boolean` or `text`. A field left out or empty has no row. `answered_by`, `by_person`
and `answered_at` are null with no answer; `by_person` keeps its meaning below on a
declined or withdrawn question, and the other two stay null there.

The compact form stays cheap to pull. A note, a written answer and a label are cut at
500 characters with `…`, and one question is at most 2000 characters of JSON: past
that it leaves out the labels first, every row's `label` then reading `null`, and
only then its later fields, so a reader learns every field that was answered
before it loses one. An item that lost anything
this way carries `clipped: true`, and one that lost nothing has no such key. The
whole text is in `get_work_item_request` and in the list with `full: true`.

**Since 2.5**, a row of `answer` carries `own` and `note` (the field's comment) when
there are any, and a field answered only with its own variant has a row with
`value: null`. A question carries `answer_version`, `replies` (how many replies
its thread has) and `last_reply` (as a thread root carries it, or `null`), and from
version 2 on `previous`, the version the answer in force replaced:

```json
{"id": "…", "reference": "MAIN-12", "status": "answered", "question": "Which way?",
 "answer": [{"field": "route", "value": "threads", "label": "Threads",
             "note": "Threads serve the digest too"},
            {"field": "release", "value": null, "label": null,
             "own": "In a week, after acceptance"}],
 "note": "A comment on the whole question", "answered_by": "user", "by_person": true,
 "answered_at": "2026-11-03T12:00:00.000000Z", "answer_version": 2,
 "previous": {"answer": [{"field": "route", "value": "flat", "label": "Flat"}],
              "note": null, "answered_at": "2026-11-03T09:00:00.000000Z"},
 "replies": 1, "last_reply": {"id": 45, "author": "codex", "by_person": false,
   "at": "2026-11-03T09:25:00.000000Z", "body": "Does the second option include the docs?"}}
```

`answered_at` is when the answer in force was given; the first answer's time is that
of version 1. `previous` is the first thing left out when a question runs past 2000
characters, before any label, and its loss is marked with `clipped` as any other.

**A review in the compact form.** A question with a `verdict` field carries two
keys more, and its `answer` holds only what says more than a verdict does:

```json
{"id": "…", "reference": "MAIN-14", "status": "answered", "question": "Decisions on the review of the checks",
 "verdicts": {"accept": ["p1", "p4", "p13"], "later": ["p12"], "reject": ["p15"]},
 "undecided": ["p17"],
 "answer": [{"field": "p4-steps", "under": "p4", "of": 3, "value": ["p4a", "p4c"], "label": null},
            {"field": "p9", "value": null, "label": null, "own": "Labels only, no filtering"},
            {"field": "p13-way", "under": "p13", "value": "per_block",
             "label": "vue/max-lines-per-block"},
            {"field": "p15", "value": "reject", "label": null, "note": "Frozen until spring"}],
 "note": null, "answered_by": "user", "by_person": true,
 "answered_at": "2026-11-05T18:40:00.000000Z", "answer_version": 1,
 "replies": 0, "last_reply": null}
```

- `verdicts` names every verdict field that was given a verdict, under its word.
  All three words are always there, with `[]` for one nobody chose.
- `undecided` names every verdict field that is shown and was given neither a
  verdict nor an own variant, `[]` when there is none. A verdict with an own variant
  is decided: it is in neither list and has a row in `answer`. A hidden verdict field
  is in neither.
- `answer` has a row for each field under another, each verdict with a comment or an
  own variant, and each field of another type, as any question has. A verdict with
  neither has no row: `verdicts` already says it.
- A row of a field under another carries `under`, its parent's id. A `multi_choice`
  under another carries `of`, how many options it offers, and never a label, so its
  steps read as "2 of 3" and labels do not crowd out rows; they are in
  `get_work_item_request`.
- The two lists stand whole before any row, and past 2000 characters only rows are
  lost, labels first. Forty ids near their 64-character limit can fill the room
  alone: the question then has no rows and `clipped: true`.
- `previous` has the same shape: `verdicts`, `undecided`, `answer`, `note` and
  `answered_at`.

A question without a verdict field has neither key and reads as above.

A `request_id` the store holds no question by, as after its item was deleted, is `not_found`
(404) wherever a call names one, so a reader tells a question that is gone from a read that
failed. A question asked on an item since merged into another is read under the survivor's
`reference` and `work_item_id`.

The whole form -- `get_work_item_request`, the list with `full: true`, an export and
the interface's reads (`GET /api/modules/planning/request` and
`GET /api/modules/planning/requests`) -- carries, since 2.5, `own`, `field_notes`,
`answer_version` and `history`. `own` and `field_notes` are `null` while `answers`
is, and `{}` for an answer without them. `answer_version` is 0 with no answer, 1 for
the first one and one more for each change. `history` holds the replaced versions,
oldest first, `[]` when there is none:

```json
{"request_id": "7d1c2a9e-3f4b-4c5d-8e6f-0a1b2c3d4e5f", "status": "answered",
 "answers": {"route": "threads"}, "own": {"release": "In a week, after acceptance"},
 "field_notes": {"route": "Threads serve the digest too"},
 "note": "A comment on the whole question", "answer_version": 2,
 "answered_by": "user", "by_person": true, "resolved_at": "2026-11-03T12:00:00.000000Z",
 "revision": 3,
 "history": [{"version": 1, "answers": {"route": "flat"}, "own": {}, "field_notes": {},
              "note": null, "answered_by": "codex", "by_person": false,
              "answered_at": "2026-11-03T09:00:00.000000Z"}]}
```

(The request's other keys are as before and left out here.) A version's
`by_person` is read from the call that gave it, and is `null`, as on a comment,
for a version no call gave: one older than call identity, or written by a launch.
The answer in force takes its `by_person` from the latest `request_answered` or
`request_changed` event.
`get_work_item_request`, and its HTTP read `GET /api/planning/request`, also carry
`replies`: the question's whole thread, as comments in the flat form. No other read
of a question carries it: the interface and an export read those replies among the
item's comments, where they are not duplicated. `answer_text`, the one line a notice
and a refusal quote, includes own variants and comments.

Every whole read of a question also carries `comment_id`: the comment a
[list](#a-list-on-a-comment) stands under, and `null` for any other question. The
compact form carries it only on a list.

For a question with a `verdict` field, `answer_text` is a summary that fits a
notice: the verdict most fields have, as a count, then the other two by their
fields, each in the order accept, later, reject; then the own variants, the fields
under another (a `multi_choice` as chosen/offered, a `choice` as its option id),
any other field as `label: choice`, the undecided fields and the note. A comment
follows its field, and a commented field of the counted verdict is named after the
count, as `accept 15, p3 (comment: …)`. A tie for the count goes to the earlier
word. The answer above reads:

```text
accept 3; later: p12; reject: p15 (comment: Frozen until spring); p9 own variant: Labels only, no filtering; p4-steps 2/3; p13-way: per_block; undecided: p17
```

`by_person` says whether the call that closed the question was a browser write, as
[above](#call-identity) defines it: true for one, false for any other call that
answered, declined or withdrew it, and null while no call has, which covers a question
still open, one that ran out by itself, and an answer written with no call, as on a
comment: one older than call identity, or written by a launch. Every read of a question has the key: the
HTTP reads a screen draws from, the answer of a write, the tools and an export. It is
read from that call's row, so no argument sets it, and `author` has no part in it: an
agent that signs as the owner reads `false`. It means "through the interface" and no
more. `GET /api/security/bootstrap` gives its token to any request with the fetch
metadata a browser sends, so a local process that sends them counts as the interface.
That is the boundary of local credentials, not a proof of who was at the keyboard.

`search_work_items` also reads a question's prompt, the labels and descriptions of
its fields and options, its answers and its note, and a row found that way carries
`question_hit`, the prompt. An option that was offered and not chosen is found too.
An export carries every question in `planning.requests`, whole. Since 2.5 a search
also reads own variants and field comments. Historical discussion decisions
are available in the card's history.

The browser's mapped search and request endpoints read every space of the
primary store and of each attached store, and every space the registry binds a
project to that cannot be read; a space with no project is read like any other.
Each result names its exact Planning space in `target.space_ref`, and each source
of the coverage is one space, by `space_ref`. Their list envelopes include source
coverage and a truncation flag. A source that was not read says why in `reason`,
as one stable code: `store_not_attached` (a project's space lives in a store this
server neither owns nor has attached), `store_unreadable` (an attached store could
not be opened, or opened and named no identity, or its file now holds another store
than the one it held when attached: such a store costs its own spaces alone,
wherever it stands on the list, and a copy of it is not read in its place while
the main store or an entry that recorded it stands for it),
`attached_list_unreadable` (the list of attached stores could not be read),
`store_ambiguous` (only a set-aside file holds the space: a file that carries the
identity of a store read from another file on the list). One identity is read from
one file: the main store for its own; else the attached entry that recorded that
identity when it was attached, first on the list, whether its file can be read now
or not; else, among the entries that record none, the first readable file on the
list that carries it. Every other file carrying the identity is set aside, and the
directory and every read take the same file. The set-aside file is usually a copy,
as `store.copy_store` makes one, but the files cannot tell a copy from its store:
an entry attached while its file could not be read records none, so a copy of that
store attached while the file still could not be read records the identity, and
the store's own file is set aside once it is back. A set-aside file's `detail`
therefore names the entry read instead without calling either file a copy, and,
when that entry is attached rather than the main store, says to detach it if it is
the copy. `GET /api/scopes` and `valkama scopes --json` give a set-aside file
`available: false` with `store_ambiguous` in `reason`, or `store_replaced` for a
file that holds another store than the one it recorded, and list none of its
spaces; the search across scopes (`GET /api/search?scope=all`) names either in
`skipped` and returns none of its hits. Further codes:
`space_missing` (the store holds no such space), `search_failed` (the
store opened but the search failed there) or `requests_unavailable` (an attached
store predates human requests). The exact reads and writes name one space by
`scope_kind=space` with `data_scope_id` and `space_key`; a read may narrow it with
`project_id`, a project of the space or one its items name: a project the
registry does not hold is 404, and a registered one that is neither is 409. The
mapped search answers the item a reference query names first, the primary
store's ahead of an attached store's, before it cuts the page; a query that is a number alone answers each source's item of that number
first the same way. A request detail or mutation returns the confirmed request with
its target; attached stores remain read-only. Existing Planning searches and
the complete space read model keep their existing scope and limits.

Each entry of the list of attached stores records the store its file carried, in
one of three forms: no `data_scope_id` key (attached before identities were
recorded), `null` (its file could not be read when it was attached) or the
identity its file carried then. An attach records the identity of
the new file only while the main store and every listed entry without the key can
be read, since such a file might be the store it was copied from; it records the
identity of an entry that has none, in either form, under the same condition, when
that entry's file can be read and no other listed file carries the identity. An
entry recorded `null` holds back no attach: its file named no store when attached,
and it may be a path a store is created at later. Two files on the list that carry
one identity and record none therefore keep none, and the order of the list
decides between them. An attach reads the files it needs, the new one first, and
spends about a second on them in all, so locked files do not hold the list for
long; a file it has not read by then counts as one that cannot be read.

An attached store is read as it is and never migrated, so one another build wrote
may lack a table or a column a read names. The stamp does not tell, since an added
table or column does not raise it; the read itself does. Such a read of a card
answers 409 with the code `store_schema_mismatch`:
`GET /api/modules/planning/work-item` in the state envelope
(`{"interface_version": "valkama-ui-state", "status": "unavailable", "reason":
"store_schema_mismatch"}`), and a read of the whole space, `GET /api/planning`, as
`{"error": {"code": "store_schema_mismatch", "message": "..."}}`. Neither carries
SQLite's words, and nothing is retried: asking again cannot change what the store
holds. A store that is busy or failing is not this refusal. `/open/<reference>`
still leads to such a card, because it asks only whether the item is there, and the
card says why it cannot be read. What such a store can answer it still answers: its
listing, the mapped search and its requests. To read its cards, open that file once
as the primary store with this build, which migrates it after its backup, or read it
with the build that wrote it. It covers a store a later build wrote only where that
build dropped what this one reads; a later build that changed what a row means is
not told apart. No MCP tool opens an attached store: an agent's connection is the
primary, where `get_work_item` for such an item answers `not_found`.

### A list on a comment

An agent that reports several findings can offer them as a list the person ticks,
under its own comment. The list is a question with one `multi_choice` field, and
the comment it stands under is its `comment_id`. Answering, changing an answer, an
own variant, a comment, `by_person`, search and export are a question's. What sets
a list apart is that nobody waits for it.

**Writing one.** The `comment` and `summary` groups of
`apply_work_item_changes` and each comment where a batch writes several take
`list`, and so do the HTTP writes of a comment, a report and the summary:

```json
{"id": "MAIN-12", "body": "Found five places where the check misfires.",
 "list": {"label": "What to take on",
          "options": [{"id": "a", "label": "Widen the check", "recommended": true},
                      {"id": "b", "label": "Fix the docs", "description": "The two pages that name it."}]}}
```

`label` is text of 1 to 200 characters and `options` 1 to 20 options, written as a
question's options are. The list becomes a question of kind `question` whose prompt
is the label and whose one field is
`{"id": "items", "label": <label>, "type": "multi_choice", "required": false, "options": <options>}`,
so its answer is `{"items": ["a"]}`. The comment and its list are one write in one
transaction, under the call that writes the comment: both are written or neither.
The answer adds `list_request_id`, and a batch's `applied.comment` or
`applied.summary` carries it beside the comment's id:

```json
{"work_item": "MAIN-12", "comment_count": 11, "comment_id": 62,
 "reply_to": null, "reply_to_request": null,
 "list_request_id": "3f0c9a1e-6b2d-4e7f-9a8b-1c2d3e4f5a6b"}
```

Refused with `invalid_request`, nothing written:

| Case | Refusal |
| --- | --- |
| a list on a reply | `a list stands on a root, and this is a reply` |
| a key a list does not take, or options outside 1 to 20 | `list requires label and options and takes nothing else` |
| a list on an item that is closed | `a list on a closed item could never be answered; reopen it first, or leave the list out` |
| a list in a call that closes the item | `transition: a list on an item this call closes would end unticked in the same write: write it in a call that leaves the item open`, on the `transition` step |

**What it does not do.** A list holds nothing: its item closes with a list
unticked, as with no question at all. It raises no Windows notification and takes
none back. It is not in [the panel of open questions](#the-panel-of-open-questions)
or its count, not on the "waiting for an answer" mark of a card or a row, and the
interface's read of every open question, `GET /api/modules/planning/requests`
without a target, leaves it out. It is read where its item is read:
`get_work_item`'s `questions`, `list_work_item_requests`, `get_work_item_request`,
the card's read of its item's questions, and an export. There it counts as a
question, open while it is pending, and its `comment_id` tells it apart. The
interface draws it in its comment, under the text, with no author of its own,
since the comment has one, and no "Do not answer", since nobody waits for it.

**Ticking.** Ticks are sent with one button, and ticking alone sends nothing, so
five ticks are one answer and one notice. A send with nothing ticked is allowed and
answers `{"items": []}`: the person has not decided the list, which is neither a
refusal of every option nor an answer with something missing. The compact form of a
list says so in `undecided`, `["items"]` while nothing on it is ticked and `[]`
once something is, in `previous` too, and the notice of that answer reads
`<label>: not decided`, as does the notice of a change that unticks everything,
before the ids it removed. A person's answer is a
`question_answered` event: the agent that wrote the list and the item's holders
hear it, as for any question (see
[the hook contract](hook-contract.md#who-is-told)), and the next agent write
carries it in `from_person`. Changing it is changing an answer.

**Close and reopen.** The close of its item ends a pending list as it ends any
pending question there: `expired`, with `expired_reason` `item_completed` or
`item_cancelled`, and reopening the item leaves it so. An answered list on a closed
item cannot be changed (`[item_closed]`); once the item reopens it can. The
interface keeps ticks not yet sent in view and says that the item is closed and the
ticks reach nobody. An agent that wants the ticks keeps the item open until they
come.

**Merging.** A list goes with its comment: a comment root's list moves to the
survivor with it, and a report's list stays with the report on the merged item. A
comment is deleted only with its item, and its list with it.

### A question asked of an agent session

A request can ask one top-level agent session instead of the owner: its record
names that session in `addressee`, which is `null` on a question to the owner.
Several sessions asked one question get one request each, written in one call, with
the fields of any question. A session asked must be known, live, a top-level one rather than a subagent's, and
not the caller's own; one that is not is refused with `invalid_request`, naming
the session, and nothing is written.

**How an agent asks.** `create_work_item_request` with `addressees`, a list of 1 to
5 top-level session ids, as `participants`, `subscribers` and holders name them,
asks those sessions instead of the owner: one request each, in one write, with the
`kind`, `prompt`, `fields` and `expires_at` of the call. The session that asked is
the one the call proved, whichever of its agents made it. The answer names each
request and the session it asks:

```json
{"requests": [{"request_id": "…", "addressee": "019a3c2e-…"}]}
```

The interface writes through the same route
(`POST /api/planning/work-item/request`) and is refused like any call that proved
no agent session. Refused before anything is written, the message naming the
session where there is one:

| Case | Refusal |
| --- | --- |
| a call that proved no agent session, the interface's or an unconfirmed one | `invalid_request` |
| a session that is not known, has ended or has been quiet longer than a lease lasts | `invalid_request`, naming the session |
| the caller's own session, or a subagent's rather than a top-level one | `invalid_request`, naming the session |
| a session named twice, more than 5, or none | `invalid_request` |
| `execution_id` or `session_id` beside `addressees`: those bind a question to the owner | `invalid_request` |
| a closed item | `invalid_request`, as for any request |
| a fourth request from one session to one other within an hour | `ask_limit` (429): `session <id> was asked 3 times in the last hour by this session; write once there, or wait` |

The hour counts the requests asked of that session whose confirmed call names the
asking session, its subagents included; a refused call asked nothing and counts
toward no hour, and Valkama's own requests count toward none. The batch's
`questions` take `addressees` as well: an entry with them asks those sessions in the
same write as the batch's other groups and answers with `requests`, as above. A
refused entry refuses the whole batch and writes nothing of it.

**Who answers.** Only a call whose session a client proved and that is the
`addressee` answers it, changes the answer or declines it, from that session's
conversation or any of its subagents. Only the session that asked, from any of its
agents, or Valkama withdraws it with `expire_work_item_request`:

| Case | Refusal |
| --- | --- |
| an answer, a change or a decline from any other caller, the interface included | `not_addressed` (403) |
| a withdrawal by anyone but the session that asked or Valkama | `not_asker` (403) |

**When the session is gone.** While the `addressee` has ended, or has been quiet
longer than a lease lasts, the request reads `expired` with
`expired_reason: session_gone`, from the moment the session ends and with no grace,
and an answer is refused as on any expired request. Nothing is written: when the
session resumes, the request waits for its answer again. A deadline (`expires_at`)
is what gives one a stored end.

**What it does not do.** It is no question to the owner: it raises no Windows
notification and takes none back, it is not in
[the panel of open questions](#the-panel-of-open-questions) or any count of what
waits for the owner, it holds nothing up, and a merge moves it with the work but
does not say it waits on the survivor. `GET /api/modules/planning/requests`,
`list_work_item_requests` without `addressed` and `get_work_item`'s `questions`
leave it out; `get_work_item_request`, a read by its id, and an export read it as
any request.

**Who is told.** Where Valkama's client hooks are installed, the asking wakes the
session asked, and what becomes of the request reaches that session and the one that
asked, nobody else: see
[asked of a session](hook-contract.md#asked-of-a-session). That news is told
once; while a request still waits, the session asked finds its item again in the
line `Waiting for your answer: …` of its
[resume note](hook-contract.md#the-resume-note) after a resume or a compaction,
and none of its subagents does.

### A text of several lines

A description, a comment, a summary, a question or a note is kept as it was written, the
indent of its first line included, because Markdown reads that indent: four columns make
the line code, and in a text of several lines the others are nested by it. What Markdown
gives no meaning is dropped: blank lines before the text, blank space after it, and an
indent of less than four columns on a text of one line.

### Steps from a comment

A comment or a report that holds a Markdown list can become steps of its item in
one action of the interface. This is the interface's alone and uses the existing
write: no tool, store change or notice is added.

- **Where.** An action on the head of a root, a reply or a report, shown only when
  its text holds at least one list item, the card can be written and the item is
  open.
- **What it offers.** Every item of every list in the text, in order, a nested one
  as a step of its own. A step's text is the item's Markdown as written, because
  steps are drawn as Markdown. All are ticked, except an item whose text matches a
  step the item has, or an earlier item, after trimming and collapsing spaces, case
  kept: that one reads as already there and cannot be ticked. An item longer than
  1000 characters cannot be ticked, and the form says why. The form counts the
  steps there will be, out of 100, and past 100 it cannot send and says how many to
  untick.
- **The write.** `POST /api/planning/work-item/checklist` with the item's steps by
  their `id`, then the new ones by text, and the `expected_revision` the card read.
  A stale revision is `revision_conflict`, and the form offers to read the item
  again with its ticks kept. The server checks its limits as it always does.
- **What follows.** The steps are ordinary steps, with their ids, claims and ticks,
  and nothing ties a step to the comment it came from. A holder hears
  `steps_edited`, as for any change of steps a person makes; with no holder, whoever
  claims the item next finds them.

### What a click opens

`GET /api/open-plan` says what a click on a session, a file or a folder should do.
The desktop app and the browser carry out the same plan, and neither decides where
a session goes:

```text
GET /api/open-plan?target=session&session=<id>&surface=desktop|browser
                  [&fallback=<place>][&always=<place>][&liveness=live|ended]
GET /api/open-plan?target=file&project=<id>&path=<relative>[&line=<n>]&surface=desktop|browser
                  [&fallback=<editor>]
GET /api/open-plan?target=folder&project=<id>&path=<relative>&surface=desktop|browser
                  [&fallback=<editor>]
```

The answer names local paths, so the route takes the same fetch metadata as the
session bootstrap: an `Origin`, when there is one, must be allowed
(`origin_refused`) and `Sec-Fetch-Site` must be `same-origin`
(`fetch_metadata_refused`), both 403. The desktop app's main process sends that
header itself, as any local process may. Every plan carries
`Cache-Control: no-store`. A request outside the closed values is `invalid_request`
(400), and it names the parameter.

`fallback` and `always` take `vscode`, `vscode-insiders`, `cursor`, `windsurf`,
`terminal`, `claude-desktop` or `codex-app`; a place of another client is ignored.
`liveness` is the caller's own check of the process, which replaces
`sessions.status`.

A session opens where it was last open. The planner tries the place recorded in
its row, or for a row older than that record the place its transcript names, then
`fallback`, then VS Code. `always` replaces that chain with the one place it names,
and when that place cannot be opened the plan says so instead of going elsewhere. A
subagent opens through its parent. A file or a folder opens in the editor `fallback`
names, VS Code by default, and only inside the project named: the path goes through
the same check as `GET /api/documents/read`, and the plan is the one place the
absolute path it found is told to the page. A path in a document Valkama shows is
named the same way: the page asks `GET /api/documents/resolve` with that
document's `project` as the base, and takes `project` and `relative` from the
answer.

```json
{"target": {"kind": "session", "session": "<id>", "agent": ""},
 "surface": "browser", "client": "claude", "state": "ended",
 "place": {"opened_in": "ide", "opened_host": "vscode", "source": "recorded", "first_open": false},
 "opens": {"opened_in": "ide", "opened_host": "vscode", "source": "recorded", "missed": ""},
 "one_action": false,
 "steps": [{"kind": "focus-folder", "ide": "vscode", "folder": "...", "link": "vscode://file/..."},
           {"kind": "open-link", "scheme": "vscode", "link": "vscode://anthropic.claude-code/open?session=<id>"}]}
```

- `place` is where the session is open, and `source` is `recorded`, `derived` or
  `none`. `first_open` means the place came from a Codex rollout, which names the
  thread's creator and not its last place.
- `opens` is where the click goes, or `null` when the plan only explains. Its
  `source` adds `fallback` and `always`, and `missed` names a place that was passed
  over because it is not installed.
- `state` is `live`, `ended`, `gone`, `headless` or `none`.
- `one_action` says one click may run every step. Otherwise each step takes its own
  action from the person. In the app a window and the link in it are one action: it
  waits for the editor to start the window, pauses and sends the link. In a browser
  they are two, because a browser may refuse a second outside program on one press.

| Step | Fields | Who carries it out |
| --- | --- | --- |
| `focus-folder` | `ide`, `folder`; `link` for the browser | the app starts the editor on the folder, the browser follows the link |
| `open-link` | `scheme`, `link` | both |
| `resume-in-terminal` | `client`, `session`, `folder` | the app |
| `desktop-resume` | `session` | the app |
| `open-file` | `ide`, `path`, `line`; `link` for the browser | the app starts the editor on the file, the browser follows the link |
| `copy` | `text` | both |
| `explain` | `reason`; `host`, `archived` or `code` where they apply | both |

`scheme` is one of `vscode`, `vscode-insiders`, `cursor`, `windsurf`, `claude`,
`codex` or `claude-cli`. A `folder` or a `path` is on a drive (`C:\…`), with no
`..` segment, no control character and at most 1024 characters; the folder of a
`resume-in-terminal` also holds no `;`, which Windows Terminal reads as the start of
another command. The app refuses a whole plan with one step it does not take, so
the server offers no other: a session whose folder breaks the rule explains
`no-folder` or, for a terminal, goes on to the next way to resume it, and a file
in a project on a network share is `path-refused` with `invalid_path`.
`tests/fixtures/folder-samples.json` holds the cases both sides are tested
against. `reason` is one of:

| `reason` | Meaning |
| --- | --- |
| `no-session`, `invalid-session` | No such session, or an id that cannot go into a link or a command line |
| `unsupported-client` | A client other than Claude Code or Codex |
| `gone` | The session ended and its client deleted the transcript. `archived` says whether Valkama keeps a copy. No link is offered, because one would start an empty conversation |
| `live-headless` | It runs without a window. Stopping it is the attempt's business |
| `live-in-terminal` | It runs in a terminal Valkama cannot raise, and a second process would write to the same transcript. Steps after this one look at it elsewhere. `silent_since` is present when the row's last signal is more than a day old and the caller's `liveness` did not say `live`: the client may have crashed with no end signal. The plan's last step then resumes it (`resume-in-terminal`, or in a browser `copy` of the command), which is an offer for the person to press on its own, with a warning about two processes on one transcript; it is not one of the steps that look at it |
| `live-elsewhere` | It runs somewhere else, and no route here is safe for a live session |
| `no-folder` | No folder is known for the session, and a link without a window opens an empty conversation |
| `not-installed` | `host` is not installed: its scheme has no live handler, or its editor lacks the extension |
| `path-refused` | A file or folder target that opens nothing. `code` is `project_unknown`, `invalid_path`, `outside_root`, `not_found`, `not_a_file`, `unreadable`, `directory` (a file target that is a folder) or `not_a_folder` (a folder target that is not one) |

`GET /api/open-places` answers `{"places": {"vscode": true, "cursor": false, ...}}`
for each value `fallback` and `always` take, under the same fetch metadata, so the
settings offer what the machine can open. A terminal is always `true`, because
without Windows Terminal a plan copies the command instead.

Which schemes are installed comes from the Windows classes the shell itself
resolves a scheme through. A key that carries `URL Protocol` counts, unless its
`shell\open\command` names a program that no longer exists.

Four routes and behaviours are undocumented or could not be settled by reading,
and each stays off in `url_schemes.SEEN_LIVE` until it has been watched working:
`claude://code/continue`, `/resume` through `claude-cli://`, the extension's "still
open somewhere else" notice holding its input, and
`vscode://openai.chatgpt/local/<id>`. Until then the plan takes the documented way
round: `desktop-resume`, a command to copy, only the explanation, and the Codex app.
A link landing in the window just opened is not on this list. Its window cannot be
waited for any better than a pause, a miss costs one more press, and so the app
takes it as a matter of course. Every client detail a plan depends on is listed in
[What a client update can change](hook-contract.md#what-a-client-update-can-change).

### Server identity

The `serverInfo` in the discovery result reports version `1.0.0+<build>`, where
the build is the first twelve hex characters of a digest over the modules the
process started with.

The release number alone was a literal that had never moved, so two servers from
different checkouts introduced themselves identically.

### Installation diagnostics

`GET /api/doctor` and `valkama doctor --json` return the `valkama-doctor`
report. `levels[].checks[]` holds each finding's status, CLI wording and
`presentation` with its localization code and parameters. `summary` counts
`ok`, `off`, `warn`, `fail` and `unknown`. An unconfigured optional journal,
client or knowledge directory is `off`. A configured journal whose directory
cannot be found warns. Each client binary is checked once under execution
drivers. `facts[]` is separate from the counts. Each fact carries `id`, `title`,
`detail` and `presentation`. The terminal prints these after the checks. Fields a client added
to its journals or hook inputs that this build does not know are facts; one it needs and did not
find is a check that warns.

A missing migration snapshot gives `backups-none-yet` for a store known to
be at the schema where it was created. A known migration followed by a missing
snapshot gives `backups-missing`. The doctor's read compares the database's
committed SQLite `user_version` and immutable scope ID with the initial
observation in its existing `.migration.lock`. A restore of an older version
is judged by its restored version. Old, copied, missing or unreadable lock
history can leave the result `backups-history-unknown`. Creating a daily
recovery point does not record a schema migration. Reading this report never
creates a marker. Failure to record the optional observation leaves the
migration's verified recovery point and atomic schema transaction in effect.

## Running one version against another's data

A stdio MCP server is spawned by its client and lives as long as the session
does. The client owns that process, and a server that killed itself mid-call
would lose the call rather than repair anything. What can change is what runs
behind the pipe.

### A release switch under a running session

When the launcher's command starts `valkama.py mcp` and the launcher still
names that release, the process is a **front**, not the server. It holds the
client's stdin and stdout for the session and runs the server as a
**backend**: a child process, `<interpreter> <release>/valkama.py mcp`, of the
release the launcher names now. Any other start of `valkama.py mcp` serves
in-process. The design and the alternatives it was chosen over are in
[ADR 0011](decisions/0011-release-switch-through-a-stdio-front.md).

What the client sees:

- **Its requests arrive unchanged.** Each line reaches the backend as the bytes
  the client wrote, so `_meta`, `_identity` and request ids are untouched.
- **`tools.listChanged` is declared.** The front adds `"listChanged": true` to
  `capabilities.tools` in an `initialize` result and a `server/discover`
  result. Nothing else in an answer changes, except the warning below.
- **`subscriptions/listen` is answered by the front.** On a connection with no
  handshake, the front acknowledges a stream with
  `notifications/subscriptions/acknowledged` carrying the listen request's id in
  `_meta["io.modelcontextprotocol/subscriptionId"]`, and agrees to
  `toolsListChanged` only, the one notification it can send. The stream stays
  open until the client sends `notifications/cancelled` for that id; when the
  session ends, the front answers the listen request with
  `{"resultType": "complete"}` and the same `_meta`. A listen request naming a
  version the backend does not serve is refused with
  `UnsupportedProtocolVersionError` (`-32022`). After an `initialize` it is
  passed to the backend, which does not know the method: the handshake
  revisions have no streams.
- **stdout carries only protocol frames.** A backend line that is not a
  JSON-RPC message is dropped and reported on stderr. A backend's stderr is
  passed through to the front's.

How a switch goes:

1. The front reads the launcher manifest before every request it forwards, and
   every 2 seconds while the client is idle. A launcher that is not `installed`
   names no release, and the session keeps the one it has. A read that names no
   release, or that fails, is made again at the next check even when the
   manifest has not changed since, so a file that could not be read for a
   moment does not hold the session back.
2. A switch waits for the request in flight to be answered: one lock covers a
   request's round trip and a switch, so a request finishes on the backend that
   received it and is never sent twice.
3. The new release is asked for `capabilities`, which reads no user data. If
   that fails, the old backend goes on serving.
4. The old backend is stopped: its stdin is closed, and its process tree is
   killed if it has not exited within 5 seconds. Only then does the new one
   start, so two backends of one session never run at once, and an old release
   of that session never writes a store its new one has migrated. A backend
   that still has not exited is never joined by another: the next request is
   answered with an error and the front exits. Each session switches on its
   own, so until another session has switched, its old release can still
   finish the one request it has in flight.
5. The new backend is asked `server/discover`, and must answer within 120
   seconds. A client that made a handshake has its `initialize`, and its
   `notifications/initialized`, replayed to it, so the backend knows the
   client's era and `clientInfo`.
6. The front asks the new backend for its tools and compares them with the last
   list the client received. When they differ, it sends
   `notifications/tools/list_changed`: bare to a client that made a handshake,
   and on every stream that agreed to `toolsListChanged`, with that stream's
   `subscriptionId`, to a client that did not. A client with neither hears
   nothing.

A release that fails after the old backend stopped — a store it refuses, an
exit before it answers — is stopped, and the previous release is started
again. Either way the next tool result carries one more content block, appended
after the payload, that names the release and why it failed, and that release
is tried again only once the launcher names another one. Pinning the same
commit again names the same release; restarting the session starts it afresh,
which is the way to retry a failure that has passed. If the previous release
cannot start either, which is the case when the failed one migrated the store
first, the request is answered with a JSON-RPC error that carries the store's
refusal, and the front exits.

One failure passes by itself: a release that waited a minute for the store's
bring-up lock while another process held it exits with status 75, and the
front tries that release again 10 seconds later, up to three times, without
waiting for the launcher to name another one. Its warning says so, once; a
release still refused after the third try gets the usual warning and waits
for another pin like any other.

A fault of the front's own while it follows the launcher costs that one
attempt and not the session: it is reported on stderr, once while it repeats,
the request goes on to the backend the session has, and the next poll or
request tries again. A fault while the new release starts stops that release
and counts as its failure to start, as above.

A backend that exits mid-session ends the session's server the same way: the
request it held is answered with an error, never resent, and the front exits
with status 1, which leaves restarting the server to the client.

Measured on Windows 11 with Python 3.15.2 and a throwaway store, switching a
running session between two releases of this repository:
`notifications/tools/list_changed` arrived 2.4 to 4.6 seconds after
`launcher install` returned, and the first `server/discover` through the
launcher took a median of 0.29 seconds with the front against 0.21 seconds for
a release without it, over 10 starts each.

What the clients do with the notification, as of 2026-10-31:

| Client | Revision it opens with | On `notifications/tools/list_changed` |
| --- | --- | --- |
| Claude Code 2.1.304, CLI | 2026-07-28 on stdio by default | Opens `subscriptions/listen` itself when the discovery result declares `listChanged`, and lists the tools again. A tool schema the model has already loaded can stay in its context. |
| Codex CLI 0.166.0 | the handshake revisions by default | Logs it. With the `mcp_tool_list_changed` feature, which is off by default, it lists the tools again at its next catalog read. |

So in Codex, by default, every call reaches the new release, but a tool the new
release added stays invisible until the session restarts.

The front itself is the one part a switch does not replace: a session keeps
the front it started with. A front that is killed from outside leaves its
backend to see stdin close and exit on its own.

The Valkama skill does not travel through the front. Its copies change only
when `launcher install` refreshes them or `skill install` writes them (see
[Install the skill](../SERVICE.md#install-the-skill)), and each client rereads
them on its own: a session can run the new release's tools with the skill text
it loaded before the switch until its client picks up the changed copy.

### A process that went stale while it ran

`static_assets.SourceWatch` covers a process with no front: a checkout run
whose sources changed, a session opened with a release from before the front,
or a release the launcher started while its own files had drifted. The first
tool result after the drift carries an extra content block saying so and naming
the one fix: restart the client session. The agent keeps that block in its
context, so it is not repeated on every answer: a reminder follows only when at
least 30 minutes have passed since the last one, and a process sends three in
all.

It is appended, never prepended — `content[0]` stays the payload.

The check is two signals, so it can be asked on every call. A stat-only stamp
says something *may* have happened; only then are the modules read to see
whether anything did. A `git checkout` that restores identical bytes is
therefore not reported as a change.

Drift is one-way. A process cannot become current again.

### A build that was already old when it started

`store.STORE_SCHEMA_VERSION` covers the opposite case: a checkout moved back, an
installed copy left behind.

The generation lives in `PRAGMA user_version` and is read before the first
write of any kind, including the schema script. A store written by a newer build raises
`StoreTooNew` and is not touched. A front that switches to such a build gets
that refusal as the build's failure to start, and keeps the release it had.

Raise the number in the same commit that changes what an existing row *means*.
Migrations here are forward-only and idempotent, so it is the change of meaning,
not an added column, that this exists to stop.

A new history action is such a change. The set of actions is closed three
times over: by the `CHECK` of the store's event table, by the interface's strict
reader of a card, and by this contract. A build that does not know an action
refuses the whole card of an item whose history holds it. Schema 15 is the step
that added `labels_changed`: a store at 14 is opened by taking a verified
snapshot labelled `preschema15` and then rebuilding the event table under the
wider `CHECK`, every event kept with its id (a store at 13 takes both steps in
one open under `preschema14`). A store already at 15 opens without either. A
build of the previous release, at schema 14, refuses a store at 15 with
`StoreTooNew` and leaves it untouched rather than show cards it would refuse;
going back to it means restoring the `preschema15` snapshot with its pictures
(see [Restoring a snapshot](guides/store-upgrades.md#restoring-a-snapshot)), which
loses everything written since.
