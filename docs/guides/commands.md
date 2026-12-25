# Command reference

These commands cover the current CLI. From a checkout they run as
`python valkama.py <command>`; the stable command that `launcher status` names
runs the same commands as `valkama <command>`. Planning MCP tools use spaces and
work items; a Kanban card is one view of a work item.

```
python valkama.py <command> [options]
```

| Command | What it does |
| --- | --- |
| `mcp` | speak MCP over stdio — what the installed launcher runs for agent clients |
| `mcp --via-tunnel` | count successful reads and label committed Planning writes from this tunnel registration |
| `mcp --read-space KEY` | optional read-only process for a single space. The client can request a title by full reference or search titles. See [read scope](#read-scope). |
| `serve [--port 8642] [--on-demand] [--development-origin http://127.0.0.1:5173]` | serve the JSON API and Valkama UI; with `--on-demand`, hold the port and load the server on the first connection that needs it; `--development-origin` allows the fixed Vite origin, see [Building the web UI](development.md#building-the-web-ui) |
| `capabilities` | report public interfaces, MCP revisions and tool count as JSON without reading user data |
| `status [--launcher-directory DIR]` | report source, database, runtime and launcher state without opening the database |
| `launcher install [--revision REV] [--checkout DIR] [--releases DIR] [--directory DIR] [--force]` | pin a commit as a release and atomically install or repair the stable client command that runs it |
| `launcher status [--directory DIR]` | verify launcher ownership and hashes, and whether the installed desktop app packs the pinned release's `desktop/` sources (`desktop_app`) |
| `launcher listener status\|stop [--port 8642] [--directory DIR]` | inspect or stop only the Windows listener proven to run through the managed shim |
| `launcher autostart enable [--port PORT] [--force] \| disable [--force] \| status` | on Windows, keep an on-demand listener on the port from login; off until enabled. `--port` defaults to `VALKAMA_PORT`, then `8642`; see [`SERVICE.md`](../../SERVICE.md#holding-the-port-from-login) |
| `launcher uninstall [--directory DIR] [--force]` | remove only the managed launcher files, this launcher's login entries and Valkama's three Git hooks (see [The Git commit hook](client-hooks.md#the-git-commit-hook)) |
| `skill install\|status\|uninstall [--client claude\|codex]... [--launcher-directory DIR] [--force]` | install, inspect or remove the Valkama skill where each client finds it; `--force` is for `install` and `uninstall`; see [`SERVICE.md`](../../SERVICE.md#install-the-skill) |
| `summary [--space KEY]` | a short Planning-space report, meant for session hooks |
| `item REF... [--parts NAME[,NAME]...]` | print work items by reference, for a script without MCP; see [`item`](#item) |
| `triage export --space KEY` | the unseen triage stack as JSON Lines, for a large review |
| `triage check --space KEY FILE` | what a review's proposals and the cards still differ in; see [`triage check`](#triage-check) |
| `released --space KEY --repo PATH --range A..B [--json]` | list the open work items whose attached commits went into a release range; see [`released`](#released) |
| `released --before-prepare --repo PATH --product NAME --version X.Y.Z [--space KEY] [--json]` | refuse while an open bug is bound to that release; see [`released --before-prepare`](#released---before-prepare) |
| `git-hook install\|status\|uninstall [--json] [--launcher-directory DIR]` | install, inspect or remove Valkama's Git commit hook in the global Git configuration; see [The Git commit hook](client-hooks.md#the-git-commit-hook) |
| `hook CLIENT EVENT` | record one client hook event from stdin without a running server; see [Client hooks](client-hooks.md) |
| `statusline [--source=statusline\|mod] [--previous=<base64>]` | Claude Code's status line command: record the quota reading it is given; see [The status line command](client-hooks.md#the-status-line-command) |
| `check add [--every MINUTES] [--timeout SECONDS] -- PROGRAM [ARGUMENT]...` | run a script once and register it as a condition to wait for; see [`check add`](#check-add) |
| `watch-runner` | run the registered scripts while a condition waits for one; Valkama starts it by itself. See [`check add`](#check-add) |
| `runtime` | print this checkout's backend and static identity |
| `projects list\|add\|update\|remove\|bind\|unbind\|check\|apply\|doctor\|rollback\|upgrade\|downgrade\|import\|map-items` | manage the local project inventory and its projection; `map-items` writes the file the work-model migration gives work items their projects by; see [Project registry](configuration.md#project-registry) |
| `config [--json]` | every setting, the layer it came from, and the value in use |
| `setup [--json] [--apply]` | what this installation needs, and the exact command for each gap |
| `adapter check --at URL \| --command ARGV \| --mcp ARGV \| --record FILE [--json]` | ask an adapter for its manifest, then probe it for the calls it should refuse |
| `adapter install --at URL \| --command ARGV \| --mcp ARGV \| --record FILE [--json] [--force]` | check it, then declare it for this installation |
| `adapter remove ADAPTER_ID` | stop declaring an installed adapter |
| `adapter list` | the adapters this installation declares |
| `doctor [--port 8642] [--json] [--no-probe]` | check this installation in four levels — Installation, Projects, Capabilities, Connections — and say what to do about each problem |
| `export [--section planning] [--space KEY]... [--output PATH]` | write every Planning space, every one of its work items and their questions as one JSON export; see [`export`](#export) |
| `transcripts purge [--session ID]... [--before DATE] [--dry-run]` | delete archived transcripts now, on request, whatever retention says; prints counts only; see [The transcript archive](client-hooks.md#the-transcript-archive) |
| `usage rebuild --session ID [--agent ID] \| --all [--dry-run] [--json]` | read a session's usage run again from its transcript; see [`usage rebuild`](#usage-rebuild) |
| `usage pauses [--since WHEN] [--until WHEN] [--client NAME]... [--project ID] [--json]` | how much of the prompt cache model requests read after pauses of each length, per client, role, model and sign-in; reads only; see [`usage pauses`](#usage-pauses) |
| `usage context [--since WHEN] [--until WHEN] [--item REF] [--session ID] [--by class\|source\|listing] [--limit N] [--json]` | what the model context of agent work held over a period and what it cost, by class and source. See [`usage context`](#usage-context) |
| `usage timeline (--session ID \| --item REF \| --items REFS \| --goal REF) [--since WHEN] [--until WHEN] [--width N] [--space KEY] [--json]` | read the stored state and call tracks, their coverage and clock totals. See [`usage timeline`](#usage-timeline) |
| `usage waits [--since WHEN] [--until WHEN] [--by state\|tool\|class\|program\|hook\|work] [--limit N] [--json]` | read measured holding time, call runtime and long cases. See [`usage waits`](#usage-waits) |
| `quota import --source FILE` | import subscription quota samples from a JSON-lines file, one window a line; importing again keeps nothing twice. The format is in [the connection contract](../connection-contract.md#subscription-quota-samples-and-accounts) |
| `migrate work-model [--item-projects FILE] [--dry-run [--into DIR]] [--stop-servers]` | carry a store Valkama 2.9 left to the work model, once, with its servers stopped; see [Migrating a 2.9 store](store-upgrades.md#migrating-a-29-store) |
| `migrate 3.1 [--dry-run [--into DIR]] [--stop-servers]` | carry a store Valkama 3.0 left to this build, once, with its servers stopped, then read every usage run again before letting the store go, with progress on stderr; see [Migrating a 3.0 store](store-upgrades.md#migrating-a-30-store) |
| `migrate 3.2 [--dry-run [--into DIR]] [--stop-servers]` | carry a store at schema 30, 33, 34, 35 or 36 to schema 37. `--stop-servers` first stops the Valkama servers holding the store and leaves the clients open (Windows). See [Migrating a 3.1 store](store-upgrades.md#migrating-a-31-store) |
| `attach NAME PATH [--label TEXT]` | attach another database file as a scope. A copy carries the identity of the store it was taken from, so a file that carries the identity of the main store, of an entry that recorded it or of a readable listed file is refused, since one store is read from one file. The refusal names that entry without calling either file a copy and, for an attached entry, says to detach it if it is the copy. The file's store is recorded unless the main store, or a listed file without a record of its store, cannot be read at that moment, since that file might be the store it was copied from; then it is listed without a record. A file that cannot be read when it is attached is recorded as unread instead, and holds back no later attach. Each attach also records the store of each listed file without a record once the main store and every such file, unread ones aside, can be read, when no other listed file carries the same store; two files that carry one store keep no record, and the order of the list decides between them. An attach reads these files within about a second in all, so locked files do not hold the list for long; a file it has not read by then counts as one that cannot be read. A refusal is printed as a message and the command exits non-zero. One attach or detach changes the list at a time: one that finds another under way waits for it, up to five seconds, and then refuses with "try again" and changes nothing |
| `detach NAME` | drop a scope from every view; the file is untouched. Waits for another attach or detach, and prints a refusal as a message, as `attach` does |
| `scopes [--json]` | list attached scopes and their Planning spaces. One store is read from one file, X: the main store, else the entry that recorded the store when attached, else the first readable file on the list that carries it. Every other file that carries the store is set aside: it shows `SET ASIDE: carries the same store as 'X', which is read instead; if 'X' is the copy, detach it` in place of `ok` (`SET ASIDE: carries the same store as the main store 'personal', which is read instead` when X is the main store), and none of its spaces are listed. The set-aside file is usually a copy, but not always: a store attached while its file could not be read records none, so a copy attached before that file is back is recorded and read, and the store's own file is set aside; detaching the copy makes the store's own file the one read again. A file is not read in place of a recorded entry even while that entry's file cannot be read. The main store is X only while it can be opened: with the main store unreadable, a file that carries its store is listed as read. A file that now holds another store than the one it recorded shows `SET ASIDE: the file holds another store than the one attached as 'NAME', not read`. With `--json` each scope carries `available`, `reason` (`null`, `store_unreadable`, `store_ambiguous` for a set-aside file or `store_replaced` for a replaced file) and `detail`, the text after `SET ASIDE: ` |

## `check add`

An agent waits for what Valkama cannot read itself with a script of its own. It registers the
script in its shell, on Windows:

```powershell
valkama check add --every 30 '--' python C:/work/wait-disk/check.py
```

The command runs the script at once and registers it only when the script exits with 10, "not yet".
It prints an id that a watch or a put-off names, and the files whose change ends the check. Then `valkama watch-runner` runs the script every
30 minutes with your rights, at most two minutes a run, until it exits with 0 (it came) or 20 (it
never will), its code changes, or nothing waits for it any more. Valkama starts that process when a script
is waited for and it ends by itself, so there is nothing to turn on. You are not asked about a script. To stop
all of them, turn off «Scripts of agents» in Settings, under Participation.

What a script is held to and what is not noticed is in
[Scripts as conditions](../connection-contract.md#scripts-as-conditions).

## `item`

`item MAIN-12 MAIN-14` prints each item named as `get_work_item` answers it: one
JSON object a line, in UTF-8, in the order named. `--parts` takes the part names of
that tool, joined by commas; without it each line is the item's card, which holds
its description, conditions, holder and closing summary.

```
valkama item MAIN-12 MAIN-14
valkama item MAIN-12 --parts card,comments,questions
```

All items come from one snapshot of the store, read through a read-only connection:
the command writes nothing and needs no running server. A reference is the full one,
in any case. The exit code says what happened, and stderr names it:

| Code | Meaning |
| --- | --- |
| 0 | every item was printed |
| 1 | the read failed for a reason not listed here |
| 2 | the command line is wrong: no reference, a malformed one or an unknown part. Nothing is printed for it or for the items after it |
| 3 | a reference names no item; the others were printed |
| 4 | the store cannot be read: it is missing, protected from this process, busy or at another build's schema |

## `triage export`

`triage export --space KEY` reads one local Planning space and prints one UTF-8
JSON object per unseen item, in the order of `list_work_items` with
`triage_stack: "unseen"`. It reads the current store in one read-only
transaction. An empty stack prints no lines, and a refused space or store exits
non-zero with an error.

Each row includes the item's `reference`, `priority`, `labels`, `projects`,
`source`, `parent` and `links` as the Planning tools give them.
`parent_title` and `parent_source` add context when there is a parent.
`description` is the first 600 characters and `description_chars` counts the
full text. `similar` uses the existing Planning search hints to list possible
repeats among open items in the same space. Verify their cause and place before
proposing a merge. `points` lists the outermost list entries of the description and
the open steps: what an item of several observations holds.

## `triage check`

`triage check --space KEY FILE` holds the proposals of a triage review, one JSON
object a line, against the cards, in one read-only transaction. Run it before the
writes to get what to write, and after them to find what did not arrive. It prints
one JSON object for each item that is not settled, by `status`:

| `status` | Meaning |
|---|---|
| `invalid` | the proposal cannot be carried out as written; `why` says what it lacks |
| `no_proposal` | the item waits in the stack and no proposal names it |
| `unanswered` | a group answered `drop` would end an item of two or more points; `points` are the ones without an answer |
| `write` | the card is at the revision the review read: `update` and `expected_revision` are the fields to write, `action` and `target` what is left to do |
| `changed` | the card was written since: `differs` holds the `proposed` value of each field beside the one there `now`, and nothing is offered to write |
| `split` | the members of one group stand under different parents |
| `waits` | everything arrived, and the owner has yet to answer about the item or its goal |

A label the proposal does not name is never reported. It exits 1 while a row other
than `waits` is left, and says the counts on stderr. The fields of a proposal are in
[the triage procedure](../../server/skill/valkama/references/triage.md#large-stacks).

## `released`

`released --space KEY --repo PATH --range A..B [--json]` lists the open work
items whose attached commits went into a release range, and how each was found:
`hash` (the commit is in the range), `patch-id` (the same change arrived under
another hash), or one of two weak matches: `changed-patch` (the commit is outside
the range and not in the history before it, and a commit in the range has its
subject with another patch) and `subject` (the object is gone and the subject
recorded for it is that of a commit in the range). Only the commits of the
project registered at `--repo` are compared, and those attached with no
repository by their hash. A hint to check by hand when closing a release: partly
released work shows too, an item with no attached commit cannot, and it changes
neither the store nor the repository.

## `released --before-prepare`

`released --before-prepare --repo PATH --product NAME --version X.Y.Z` lists the
open bugs bound to that release and exits non-zero while there is one, naming
each by reference and title. A bug is bound by the label `NAME-X.Y.Z`, or by
standing, at any depth, under an open goal or stage that carries that label.
Tasks and improvements are never bound. A bug under such a goal or stage that
carries the label of a later version of the product, such as `NAME-1.3.0` when
the release is 1.2.0, has been moved there: it is listed apart and does not refuse. One that keeps the
release's own label stays bound whatever else it carries. Versions compare by
number, so `1.10.0` is later than `1.2.0`.

The space is the one the project registry binds the project registered at
`--repo` to (see [Project registry](configuration.md#project-registry)), unless
`--space` names one. Each thing it cannot find is a refusal that names it, never a
pass: the store, the registry, a project registered at the checkout, or a space
of this store that project is bound to. It reads the store through a read-only
connection and changes nothing. `--json` prints the answer, with `bound` and
`moved`, and still exits non-zero while a bug is bound.

## `export`

`export [--section planning] [--space KEY]... [--output PATH]` writes every
Planning space, every one of its work items and their questions as one JSON
export; `planning` is the only section. `--space` (repeatable) narrows it to
those spaces and records them as `space_filter`; an unknown space exits
non-zero. A space whose items do not add up to its count stops the export.

For `--output`, choose a separate file in an existing directory. Valkama refuses
the source database and its supporting files as destinations. Other files,
including other databases, can be overwritten. Valkama writes the export to a
temporary file beside the destination, renames it into place and prints one
summary line instead of the JSON.

## `usage pauses`

`usage pauses [--since WHEN] [--until WHEN] [--client NAME]... [--project ID] [--json]` reports,
for the model requests sent in a period, how much of each one's context was read
from the prompt cache and how much was written to it again, by the length of the
pause before it. It reads the runs the background usage reader knows and their
transcripts (or archived copies) again; it opens the store read-only and changes
nothing. Each run's file is read whole, so a long period over a large history
takes a while; `--client` and a shorter period read less.

`WHEN` is a date, the start of that day in UTC, or a time with its offset
(`2030-03-04T10:00+02:00`). `--until` defaults to now and `--since` to 30 days
before `--until`. The period is read in whole hours of UTC, `--since` rounded
down to its hour and `--until` up. `--client` (`claude`, `codex`, repeatable)
reads only that client's runs. `--project` (a project id, as `projects list` shows
it) reads only the runs with work in that project in the period, placed as the
Analytics usage read places work: by the planning space of the task the work was
on, or, for work on no task, by the project whose root holds the session's
working directory. A run is counted whole, its requests outside that project's
work included.

What is measured:

- A request is one usage a client's record reports: a Claude response by its
  message id, a Codex `token_usage_record`. An adviser's part is left out. The
  first request of each run has no pause and is counted in no bucket.
- The pause is the time from when the previous request in the same run was sent
  to when this one was sent: the age of the cache it could read. A request
  counts as sent at its last input record: the prompt, tool result, notice or
  hook message it answers.
- `wait` is what the pause waited on:
  - `wake`: a keep-warm wake, a hook message that starts with the literal
    `keepwarm:` (a Claude Stop hook's `asyncRewake` message, a Stop or
    SubagentStop `block` reason, or a Codex Stop `block` reason);
  - `person`: a person's prompt or the answer to a question put to a person;
  - `machine`: everything else.

  The `person` rows are the control sample, because those waits are never
  warmed.
- The buckets are `0-4m`, `4-5m`, `5-6m`, `6-30m`, `30-60m`, `60-70m`, `70m-3h`,
  `3-12h` and `12h+`. Each holds its lower edge and not its upper one. The edges
  sit on either side of the five-minute and one-hour cache lives, so a cliff at
  either one falls between two buckets.
- `auth` is `subscription` for an organization the subscription quota knows,
  and `null` where nothing says.

`--json` prints one object whose `interface_version` is `valkama-usage-pauses`.
Fields are only ever added to it:

| Field | Meaning |
| --- | --- |
| `from`, `to` | the hours read, UTC, `to` not included |
| `project` | the project id `--project` named, or `null` for every run |
| `buckets` | each bucket's `key`, `from_seconds` and `to_seconds` (`null` for the last), in order |
| `waits` | `machine`, `person`, `wake` |
| `cold_share` | a request that read less than this share of its context from the cache counts as cold (0.5) |
| `runs` | `read`, the runs read; `missing`, those with no transcript left to read |
| `rows` | one per environment, wait and bucket that had a request, as below |

Each row:

| Field | Meaning |
| --- | --- |
| `client`, `role`, `model`, `auth` | the environment: `claude` or `codex`; `main` (a session's own run) or `subagent`; the model that answered; `subscription` or `null` |
| `wait`, `bucket` | as above |
| `requests` | requests in the row |
| `context_tokens` | everything they sent: the next four added up |
| `input_tokens`, `cached_read_tokens`, `cache_write_5m_tokens`, `cache_write_1h_tokens` | what they sent by kind; Codex reports one write kind, kept as `cache_write_5m_tokens` |
| `read_share`, `write_share` | cache reads, and cache writes, over `context_tokens`; `null` with no tokens |
| `cold_requests` | requests that read less than `cold_share` of their own context from the cache |
| `estimated_api_cost_usd`, `unpriced_requests` | the subtotal at public API prices for the requests with a price, and how many lacked one. If every request lacked a price, the numeric subtotal is zero and the text report shows a dash. Partial prices give the number of priced requests out of the total |
| `background_known` | whether the client's transcript shows background work: true for Claude, false for Codex |
| `background_requests`, `background_cold_requests` | requests sent while a background command or subagent the run started was still running, and how many of them were cold; `null` where `background_known` is false |

```json
{
 "interface_version": "valkama-usage-pauses",
 "from": "2030-03-01T00:00:00+00:00",
 "to": "2030-03-08T00:00:00+00:00",
 "project": null,
 "buckets": [{"key": "0-4m", "from_seconds": 0, "to_seconds": 240}],
 "waits": ["machine", "person", "wake"],
 "cold_share": 0.5,
 "runs": {"read": 42, "missing": 0},
 "rows": [
  {
   "client": "claude", "role": "subagent", "model": "claude-opus-5-5",
   "auth": "subscription", "wait": "machine", "bucket": "6-30m",
   "requests": 12, "context_tokens": 1450000, "input_tokens": 120,
   "cached_read_tokens": 150000, "cache_write_5m_tokens": 1299880,
   "cache_write_1h_tokens": 0, "read_share": 0.1034, "write_share": 0.8965,
   "cold_requests": 11, "estimated_api_cost_usd": 9.41, "unpriced_requests": 0,
   "background_known": true, "background_requests": 0,
   "background_cold_requests": 0
  }
 ]
}
```

(`buckets` is cut to its first entry here; the answer lists all nine.)

`GET /api/analytics/pauses` answers the same report under `pauses`, with the period
given as the usage read takes it (`from`, `to`, `utc_offset`), `project` as `--project`
takes it, and `space`, which narrows it to the runs with work a planning space holds;
the command has no option for a space. The **Pauses and lost cache** section of
**Analytics** draws it, narrowed to the space and project the page is scoped to.

## `usage context`

`usage context [--since WHEN] [--until WHEN] [--item REF] [--session ID] [--by
class|source|listing] [--limit N] [--json]` reports what the model context of agent
work held over a period and what it cost: the tokens of each kind, the cost estimate,
the records the tokens came from and how many of them were estimated, by the class of
their source (`base`, `instructions`, `skill`, `tool`, `hook`, `reminder`, `subagent`,
`user`, `compaction`, `output`, `advisor`, `unattributed`) and by source. It reads what
the background usage reader recorded; it opens the store read-only and changes nothing.

`WHEN` is a date, the start of that day in UTC, or a time with its offset
(`2030-03-04T10:00+02:00`). `--until` defaults to now and `--since` to 30 days
before `--until`. A stretch of work that crosses either edge counts the part of it that
falls inside, by time. `--item` (a reference such as `MAIN-12`, or a `work_item_id`)
reads only the work on that item, a goal's or a stage's with everything under it.
`--session` reads only that session's work, with its subagents'. `--by` says what the
sources are:

- `source`, the default: each class and subject, such as the tool `Bash`, an MCP
  server's tool `mcp:valkama/get_work_item`, a skill's name, or the skill listing `*`;
- `listing`: the skills of the skill listing, the listing's tokens shared out among them
  by the characters of each skill's lines, so they add up to the listing exactly;
- `class`: none, the classes alone.

`--limit` (1 to 50, 10 by default) is how many sources are listed; the rest are one line.

Last, whatever `--by` is, it lists up to `--limit` skills with what the requests made while
each ran spent: from the record that brings the skill's call into the context to the end of
that turn, with every subagent launched in that time. These lines are not a split: a
request counts under every skill running when it was made, so they overlap the classes,
the sources and one another, and are in no total.

`--json` prints one object whose `interface_version` is `valkama-usage-context`; its
fields and how they add up are in
[the connection contract](../connection-contract.md#what-agent-works-context-held).
Fields are only ever added to it. `GET /api/analytics/context` answers the same object
under `context`, with the period as `from` and `to`, and the MCP tool
`read_context_usage` returns it to an agent, held to 12 000 characters: past them its
last skill windows go first, then its last sources join the rest, and `truncated` says so.

## `usage timeline`

Choose one scope with `--session`, `--item`, `--items` (comma-separated
references), or `--goal`. Use `--space` to resolve short references in a
particular planning space. Both timeline commands accept dates in UTC or times
with a UTC offset. The default window is the 30 days ending at `--until` or now.

```sh
valkama usage timeline --item MAIN-42 --since 2026-12-01 --width 1280 --json
```

The report shows work, waiting and idle time on session and subagent tracks. Item
strips also show recorded workflow states and time held without activity. Use
`--width` (1–4096, default 1280) to choose the display resolution. The report
limits the number of drawn tracks and includes totals for the remaining tracks.
Coverage shows which runs have a timeline and why one may be unavailable.
`--json` returns the `valkama-usage-timeline` envelope.

## `usage waits`

Read the whole period or choose one of the timeline scopes. Use `--project`,
`--client`, or other usage filters to narrow the period. Group by state (the
default), tool, command class, program, hook, or the task and session (`work`)
with `--by`. `work` puts the tasks whose agents waited for a person first.

```sh
valkama usage waits --goal MAIN-42 --since 2026-12-01 --by class --limit 5 --json
```

Each group reports the number of cases, time measured as holding the agent,
time spent running when recorded, and the median and 90th percentile of measured
holding time. `--limit` controls how many long examples each group returns.
`--json` returns the `valkama-usage-waits` envelope. In Analytics, select a long
example to open its moment on the timeline.

## `usage rebuild`

`usage rebuild --session ID [--agent ID] | --all [--dry-run] [--json]` reads a
session's usage run again from its transcript, the way the background reader
reads it, and replaces the run's segments in one transaction; `--agent` names a
subagent's or child thread's run instead.

Only a run still being read, whose transcript (or its archived copy) is there
and no shorter than what was read, is rebuilt: any other run is left as it is
and named with the reason, and without the liveness file beside the store
nothing is rebuilt, since its observed time would come back as estimated.

`--all` first takes a verified `usagerebuild` snapshot in `backups/` and copies
the liveness file beside it as `<snapshot>.liveness`; to restore, put the
snapshot back as [Restoring a snapshot](store-upgrades.md#restoring-a-snapshot)
describes and that copy beside the store as `<store>.liveness`. The snapshot
holds the store's writes off while it is taken, so on a large store hooks may
time out and spool: run `--all` while no agent session is working.

It prints each run's time, tokens and cost before and after, and each work
item's share of them where it moved; `--json` gives every item's. A rebuild
differs from what the reader made only where writes, permission requests, holds,
steps, labels or liveness arrived after the reader passed. `--dry-run` prints
the same and rebuilds nothing.

A rebuilt run is marked current, a run refused for any reason but a move
meanwhile keeps that reason until it is stale again, and a request another run
counts first is left to that run. A run that would give up a request it counted
is refused as `stranded` while a run that left that request to it can no longer
be read, so the request stays counted once. The background reader reads stale
runs again by itself under the same rules, so this command is for one run now or
for a report. Exits non-zero when anything was refused.

## Local backups

`python valkama.py backup` shows the last verification. Use `--now` for an
immediate check or `--if-due` for a scheduled pass. See
[daily recovery points](store-upgrades.md#daily-recovery-points) for automatic
checks, retention and restoring a task with its images.

## Tunnel registration

For a ChatGPT tunnel profile whose launcher arguments are currently just `mcp`,
append `--via-tunnel`. For example, `valkama mcp` becomes
`valkama mcp --via-tunnel`. Keep the launcher path and its quoting.

If the profile already uses `mcp --read-space KEY`, keep those arguments to
preserve access to that space alone. The combined command
`valkama mcp --read-space KEY --via-tunnel` also keeps the same read scope
and skips the counter. See [Read scope](#read-scope) for the available tools.

New Planning write records from the unrestricted tunnel registration carry the tunnel label. Successful Planning and Analytics
reads increment a local counter for the UTC minute when the call finished. That
counter stores only the minute and total. If the database is busy, the process
tries to record the missed increment separately in a `.tunnel-misses-…` file
beside the database. It holds UTC minutes and counts for that store. The file
is local diagnostic history and is not part of a database restore. Missing
reads are a lower bound. A zero count cannot confirm that the tunnel was idle.
Static module discovery and the restricted `--read-space` process leave
the counter untouched.

Use a dedicated registration to measure ChatGPT work separately. Calls from any
client sharing it contribute to the same figures. The flag grants no permissions
and supplies no token count or model runtime. When a running front follows a
release that reports the option as unknown, it warns on stderr and serves that
release without labeling its writes. To start an older launcher directly, use
its original `mcp` command.

## Read scope

Start `python valkama.py mcp --read-space DEMO` only for an existing space
whose titles can be shared. Configure the command outside the client session.
The process opens the primary store read-only, binds to the space identity at
startup, and checks the identity on every lookup. It offers only
`get_work_item` with `id` and `search_work_items` with `q`. Results contain
reference, title, state key, priority and revision. Titles are user text.
No descriptions, links, session data or paths are fetched by these calls.

This restricts that stdio process. It cannot protect the database from a
client with its own access to the filesystem, local HTTP service or unrestricted
launcher. Run the regular launcher for clients that need a full board.
