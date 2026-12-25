# Upgrading the store and going back

Valkama keeps its data in a local SQLite store, `~/.valkama/valkama.sqlite3`
unless `store` or `VALKAMA_DB` names another file (see
[Configuration](configuration.md)). This guide says what happens when a newer
build opens an older store, how a snapshot is restored, and how to go back to an
earlier build.

## Migrating an older store

This build opens schema 37. Stores at schema 30 (Valkama 3.1), 33 (preview), 34
(Valkama 3.2), 35 or 36 require `valkama migrate 3.2`. A 3.0 store (schema 25)
requires `valkama migrate 3.1`. Opening one of these stores leaves it untouched.
A store Valkama 2.9 left -- schema 18 with its word index, or
17 with it from a 2.9 build before schema 18 -- is refused with "run `valkama migrate
work-model` once" and left as it was. An older store, or one at 17 without the index, is refused with
"open it with Valkama 2.9 first" and left exactly as it was, with no snapshot and no
write. Open it with Valkama 2.9 once, which carries a store of any earlier schema
forward under its own snapshots as that release describes, and then come back.

Development schemas 19–24, 26–29, 31 and 32 have no migration in this build.
Keep the original store and its images together. Open a *separate copy* with
the build that created it, or restore a snapshot from a supported release.
Valkama 2.9 cannot downgrade these stores. Changing SQLite's `user_version` by
hand leaves the tables and their contents unchanged and risks data loss.

A store still in the directory an earlier product name left, `~/.agent-hub` or
`~/.agent-kanban`, is checked the same way before it is moved to `~/.valkama`: one
this build refuses stays where it is, with nothing moved, renamed or noted. When
the move stops after the directory was moved, for instance because another program
held one of its files, the next start finishes it and opens no new store until it
has.

## Migrating a 3.1 store

The same command upgrades stores at schemas 33, 34, 35 and 36. First try
`valkama migrate 3.2 --dry-run` to migrate a disposable copy.

On Windows run:

```powershell
valkama migrate 3.2 --stop-servers
valkama launcher install --revision <commit>
```

Run both with the release you upgrade to, from its checkout with
`python valkama.py` in place of `valkama`: an earlier release does not know this
migration. Agent clients stay open, see
[Stopping the servers](#stopping-the-servers). Elsewhere stop the listener and
the server of every agent client, wait three minutes, and run the command
without the option.

It migrates the configured store as the 3.0 store's migration below does, with what the
work-model migration says of a server still running, the report, `--dry-run` and
`--into`. Before its first write it takes a verified snapshot labelled `pre3.2` in
`backups/` beside the store, with the pictures beside it. Then, in one transaction, it
counts the application rows. Starting at schema 30 it creates the empty table of watches,
adds to the table of questions the empty column of what the owner's answer did with the
writes its chosen option carried, builds the table of work item events again, every
event kept with its id, so that it takes the four events that record a watch set and how
it ended and the one that records each write an answer carried out or did not. Later schemas
already have these changes.
Stores at 30 and 33 gain two indexes for Planning writes and empty tables for check receipts,
previous descriptions and anonymous read counts. Only a dedicated registration
marked with `--via-tunnel` can record new reads. Its postconditions are those of the 3.0 store's migration.
No usage run is read again.

Starting before schema 35, the step `discussion-history` keeps discussion
decisions in card history and removes the status columns. It
replays changes by event id, preserving previous decisions and withdrawals.
For each current mark it verifies the root, item, author, call, time and text.
It restores a missing decision from the matching mark. The event time must
match the mark exactly or equal its UTC time with fractional seconds dropped.
Earlier builds stamped the mark first and the event a moment later, so a mark at
`12:00:00.999999Z` can stand beside an event at `12:00:01Z`. A later whole
second is accepted only when both records name the same write call, which proves
that one transaction wrote them. The event inherits the mark's full precision.
The report counts `events`, `marks` and `decisions_filled`. After the upgrade,
search the card's History for a decision.

The steps from `named-estimates` to `quota-sources`, and `analytics-kinds` before them,
bring every store to what schema 36 kept, and the last, `conditions`, to schema 37.
`analytics-kinds` builds the table of Analytics openings again, every count kept, so that
it holds what the name of a counted kind looks like rather than a list of the kinds, and a
section counted later needs no migration. `named-estimates` creates the
empty table of the estimates agents name as they take work, and builds the
events and the owner's participation setting again, every row kept, so that they take
the event `estimated` and the switch `estimate_required`, which is off until the
owner turns it on. `closing-indexes` adds two indexes of the history, from which a board
reads its closed items. `quota-sources` builds the quota samples again so that a sample can
name `rollout`, a Codex rollout, as its source. A sample an earlier build read from a
rollout stays `import`.

`conditions` builds the tables of watches and of work put off again, every row kept. A
condition is stored by its kind's name and its parameters from then on, so that a kind
added later needs no migration.

- Work put off gains the acceptance its item had: the last one its history records with no
  move to triage after it, or, where the history records none, the state it was put off
  from. It comes back as before the upgrade: to triage, or with a question to you under
  goals and stages all accepted.
- The approvals of scripts go, with the text of each. A watch that waited on a script keeps
  its command and how its last run went, but nothing runs it, and its time ends it. A
  question about a script still open is withdrawn. Approvals exist only at schema 36, and
  the `pre3.2` snapshot is the one copy of them.
- The tables of registered checks and of the outcomes of returns, which this step creates,
  are empty.

#### When discussion history does not match

Any other mismatch stops the migration and rolls back the transaction, so the
store stays at its earlier schema. The error in the report names the comment, the
event and what differs: the card, author, call, time or decision text. Nearness
in time never decides.

1. Go on working with the build that created the store. Keep the store and the
   `pre3.2` snapshot.
2. Make a copy with `valkama migrate 3.2 --dry-run --into DIRECTORY` and look at
   the two records there with any SQLite viewer: the comment in
   `work_item_comments` (`resolved_at`, `resolved_by`, `resolution`,
   `resolved_call_id`) and the event in `work_item_events`.
3. Report the problem with the error text. Leave out the decision text if it is
   private. Do not select the nearest event or edit the history to make it fit.

To go back, [restore the `pre3.2` snapshot](#restoring-a-snapshot)
and pin the build that created the original store with
`launcher install --revision <commit>`. The restored store excludes all changes
after the migration, including watches and the results of option writes.
The old build cannot open a store at 37.

### Stopping the servers

Only Valkama's own servers hold the store: the HTTP listener, and one server for
each open client session. A client application does not hold it, so a session can
stay open. `--stop-servers`, for each `migrate` command on Windows:

1. Asks Windows which processes have the store open. A program that is not a
   Valkama server is named and the command ends with exit code 1, no server
   stopped. So does an agent Valkama launched that is still at work.
2. Holds the store's lock, which a server waits for before it opens the store,
   and stops the Valkama servers found.
3. Waits until no process holds the store and no server has been seen running for
   three minutes, and stops a server that opened it meanwhile. After seven
   minutes without that quiet it gives up and names what held the store.
4. Migrates the store as without the option.

Until the new release is installed, a session that calls Valkama gets an error
that its server stopped, and has to connect Valkama again. A session that made
no call goes on: after `launcher install` it switches to the new release by itself.
A session opened during the wait starts without Valkama.

The exit code and the JSON report on stdout say how the migration went and
nothing else. The stopped servers are under `servers`. What follows has results
of its own, and a failure there leaves the migrated store as it is:

- `valkama launcher install` answers whether the release is installed, and under
  `on_demand_listener` what became of the listener.
- `valkama launcher ensure-listener` starts the HTTP listener or finds it
  running, and answers which.
- A Valkama call from an open session shows that MCP answers.

If the migration fails, the store is at its earlier schema and the release that
opened it still can. Start its listener with `valkama launcher ensure-listener`.

## Migrating a 3.0 store

[Stop the servers](#stopping-the-servers) with `--stop-servers` on Windows, or
stop the listener and every agent client yourself and wait three minutes:

```powershell
valkama migrate 3.1 --stop-servers
```

It migrates the configured store as the work-model migration below does, with what
that section says of a server still running, the report, `--dry-run` and `--into`.
Before its first write it takes a verified snapshot labelled `pre3.1` in `backups/`
beside the store, with the pictures beside it and a copy of the liveness file, which
reading usage again needs. Then, in one transaction, it counts every table's rows,
appends schema 26's two columns to the usage runs (`parent_seconds` and
`background_seconds`, 0 on every run) and schema 28's two (the run that launched a
subagent's or a child thread's run and the call that did, empty on every run), creates
the empty tables of the context composition and creates empty tables for each run's
states, calls, hooks and the intervals each call held. The Analytics counter table
keeps its existing counts and accepts the context, Timeline and Waits section
openings, successful reads from their CLI commands, and successful context reads
from MCP. It takes the 3.1 store's steps as well: the empty table of watches, the
empty column of the options' results, the events built again to take theirs and the
empty columns of the watches' composed outcomes. Its postconditions hold the
store to the shape of a fresh one, every row to where it was, the keys and pages to
SQLite's checks, a second run to having nothing to do and the snapshot to holding the
store as it was.

Every usage run is then read again from its transcript, which fills the new tables and
the new columns. A run not read again has no timeline: what it reads later adds none until
it is read again whole. The command does that itself before it lets the store go, pass after
pass with no pause, and the `pre3.1` snapshot is the recovery point for it, so no
`usagerebuild` snapshot is taken. Like the server's reader, it first reads what no build
has read yet, such as the Codex threads this build reads and 3.0 did not; its lines
then show no run read again and the same number waiting, which is expected. After each
pass of about ten seconds it prints a line
to stderr with the runs read again, those still waiting, those refused and the time so
far, and at the end the summary `valkama doctor` gives: how many runs are current, how
many wait, how many were read again and how many were refused, by reason. The report on
stdout holds the same as `read_again`. A listener or a session started meanwhile waits
up to a minute for the store and then gives up, so start them once the command has
ended. A server started after a reading that ran to the end finds no run waiting and
takes no snapshot.

Each run is read again in a transaction of its own. Ctrl+C or a failure part way stops
the reading and not the migration: the store stays at 37 and consistent, the runs read
so far stay current, the one being read keeps the rows it had, the command says how
many are left, and the server's background reader reads those at its own pace, about a
second of work in six, after a `usagerebuild` snapshot of its own. Without the liveness file beside the store no run is read again,
by the command or by the server, and the command says so. `--dry-run` reads nothing
again, since its copy has no liveness file.

To go back to Valkama 3.0, [restore the `pre3.1` snapshot](#restoring-a-snapshot)
and pin the 3.0 release with `launcher install --revision <commit>`.
The restored store excludes all changes after the migration.
A 3.0 build refuses a store at 37.

## Migrating a 2.9 store

To carry a 2.9 store to the work model, first upgrade the project registry
(`projects upgrade`, which writes an empty one on a machine with no registry),
register and bind the projects its spaces hold (`projects add`,
`projects bind`), and write the file that gives each work item its projects:

```powershell
valkama projects map-items --output item-projects.json
```

`map-items` reads a copy of the store, the registry and the registered repositories,
and writes nothing else. It reads the text of each commit ref for the commits it
names: every hash of 7 to 64 hex digits, except the left end of a range `X..Y` and
the hash right after `base`, `from`, `onto` or `от`, which name where work started.
An address `…/<name>/commit/<hash>` (or GitLab's `…/<name>/-/commit/<hash>`) reads as
`<name>@<hash>`. A hash with a registered project's id before it (`project@hash`,
`project hash`, `project:hash`, `owner/project@hash`) belongs to that project;
otherwise it belongs to the one registered repository holding it, and with none or
several it is kept without a project. Another address becomes a `url` ref, and a
text naming no hash is dropped. The file holds one record of each commit ref under
`commit_refs`: its commits as project and hash, with the subject and time Git gave,
the hashes it skipped, and whether it becomes a `url` ref or is dropped. Set `drop`
on a record, or take a commit out of it, to carry less.

For each task its commits decide first: it takes the registered projects of its
commits. Without such a commit, a label equal to the id of a project bound to the
task's space names that project, and `--label LABEL=PROJECT`
carries another label in any space, provided its words are words of the project's
id. A task with neither keeps its space's project. A carried label leaves the task,
and the project's id still finds it in a search. The command prints the tasks it
counted by space and by source, each task whose label names another project than
its commits, and each task holding the label of a project of another space. Under
`commit_refs` it prints the commits by project and those without one, the refs that
become `url` refs, those dropped and those that skipped a hash, and each commit two
refs of one item label differently. Read the file before migrating, and add a
project where it is right. It refuses a file that already exists.

Then [stop the servers](#stopping-the-servers) with `--stop-servers` on Windows,
or stop the listener and every agent client yourself and wait three minutes:

```powershell
valkama migrate work-model --item-projects item-projects.json --stop-servers
```

It migrates the configured store (`store` or `VALKAMA_DB`). First it checks that the
Python running it has SQLite 3.47.1 or newer, since the migration has crashed on an
older one: an older SQLite refuses the run with "this Python runs SQLite `<version>`,
and the work-model migration needs SQLite 3.47.1 or newer: run it again with a Python
whose SQLite is 3.47.1 or newer; nothing was written", a `refused` report and exit
code 1, and `--dry-run` refuses the same way before it copies the store. Python
prints its SQLite with `python -c "import sqlite3; print(sqlite3.sqlite_version)"`.
The service itself still runs on SQLite 3.43 or newer. Then it checks that no
Valkama server is still running: the listener and each client's server mark the
liveness file beside the store (`<store>.liveness`) once a minute, so a mark less
than three minutes old refuses the run with "a Valkama server was running `<n>` s
ago", what to stop, how long to wait and "nothing was written", a `refused` report and exit code 1. Then it checks, only
reading, that the registry is format 4 and binds each space's project to it, that no
two spaces share a name, and that the file belongs to this store as it is now and
names registered projects only, holds a well-formed record of every commit ref, and
derives a task's project from commits only when it carries one of them; a store
holding work items needs the file. A refusal names what to run, and nothing is
written. Before its first write it takes a verified snapshot labelled `pre3.0` in `backups/` beside the store, with
the pictures in a `.images` folder beside it, and then runs every step and checks
every postcondition in one transaction: a step that fails or a postcondition that
does not hold rolls all of it back and leaves the store at the schema it had. The
command prints a JSON report with the time and result of each step and
postcondition and of the snapshot, and exits 1 when the run failed, naming what
failed. A second run finds the store current and changes nothing.

A store at 17 first takes the step Valkama 2.9.0 takes at schema 18, in the same
transaction: the owner's names for the quota accounts are keyed by account
(`quota_account_names.account`, `organization` before), keeping every name. A store
at 18 already has them so, and both reach the same store.

Among its steps, the migration attaches each commit a record carries to the ref's
item, marked as carried over, and adds the `url` refs; several refs of one item
naming one commit give one attachment, with the label, author and time of the first
of them that has a label. A label gets the ref's text after it when that text is an
address or a note rather than a hash. Every commit ref then leaves the store, and
the refs table is rebuilt to refuse the kind `commit`, as a fresh store's does.

`--dry-run` migrates a copy instead and only reads the store: `--into <directory>`
keeps the copy and its snapshot there, and without it the copy goes when the run
ends. The copy has no liveness file, so a dry run needs no server stopped. The copy
takes the pictures its rows name; when one of them is taken back while the copy is
made, the dry run stops before it migrates anything and asks to be run again.
To go back to Valkama 2.9 after the migration,
[restore the `pre3.0` snapshot](#restoring-a-snapshot).
Then, still with this release, run `valkama projects downgrade`. Valkama 2.9 cannot read the registry
format `projects upgrade` wrote, and the downgrade returns the bytes it replaced
([Project registry](configuration.md#project-registry)). Only then pin the 2.9
release with `launcher install --revision <commit>`; everything written since the
migration, and every registry change since the upgrade, is lost. A 2.9 build
refuses a store at 37. The work-model migration takes the steps of the 3.0 and 3.1
stores' migrations as well, so a 2.9 store reaches 37 in one run.

The sections below describe the snapshots the earlier upgrades took and how to go
back from them.

## Restoring a snapshot

A verified snapshot contains the SQLite database and the images referenced by
its rows. For example, `example.sqlite3` and `example.images/` form one recovery
point. The folder contains the hidden `.store` file identifying its owner and
each image under the SHA-256 digest of its contents. A store with no image
references needs only the database. A missing folder by itself does not prove
that there were no images.

1. Choose the snapshot and the build that can open its schema. Keep the
   original files unchanged. The snapshot excludes every later change.
2. Copy the `.sqlite3` file into a *new, empty directory* as `valkama.sqlite3`.
   If the snapshot has a matching `.images` folder, copy it alongside as
   `images`, including `.store`. Never merge pictures from two snapshots.
3. Set `VALKAMA_DB` to this copy in a separate shell. Use the matching build to
   check the expected items and open their images. Stop if any are missing or
   the folder belongs to another store. For a 2.9 rollback, follow the registry
   downgrade instructions under [Migrating a 2.9 store](#migrating-a-29-store)
   before switching builds.
4. Before a live switch, stop every process using either copy. Keep the
   previous database, its `-wal` and `-shm` files and its images together for
   rollback. Point the configuration at the tested copy in its own directory.
   If you must reuse the original path, move the old files aside together first.
   Never remove or replace a neighbouring store's `images` directory. Use the
   new directory when ownership is uncertain.

The `preschema14` snapshot predates image support. Restoring it and pinning the
earlier release returns the store to schema 13 without later pictures.

## Changes that took no migration

The order set by hand took no migration of its own before 3.0. A placement was
written to the item's `position`, a column every schema-9 store already had, so no
snapshot was taken for it, and an earlier schema-9 build opened a schema-9 store
that held placements and listed its states in the placed order. From 3.0 the order
is computed, and `valkama migrate work-model` drops `position`: the `pre3.0`
snapshot is what keeps the placements.

Notes on answers and option descriptions took no migration either. A schema-9
build from before them opens a schema-9 store that holds them, and its tools read
and answer those questions, with the note among the `answers` as `_note`. Its web
interface is strict about what it reads, so it reports that it could not update
the questions: on the card of a question with a note or a described option, and for
the whole "waiting for my answer" list while a pending question has a described
option. Everything else in that build works.

## Going back to a build at schema 8

To go back to a build at schema 8, first stop every process that holds the
store: the listener and every agent client, since each one runs its own server.
Pin the earlier release with `launcher install --revision <commit>`. Then
either stamp the store back with `PRAGMA user_version=8`, which keeps
every row including those written since the upgrade (a schema-8 build creates
the dropped tables again, empty), or put the `preschema9` snapshot in its place,
which loses everything written since. Before replacing the file, delete the
`-wal` and `-shm` files beside it: a write-ahead log left behind would be
applied to the snapshot on the next open.

## Going back to a build at schema 9

Going back to a build at schema 9 has one way, and its order matters. Stop every
process that holds the store, delete the `-wal` and `-shm` files, put the
`preschema10` snapshot in place of the store, and only then pin the earlier
release with `launcher install --revision <commit>`. Pinned first, the release
reaches every running session through its stdio front within seconds and
refuses the store that is still at 10, so the board disappears from all of
them. Everything written since the upgrade is lost. Stamping the store back to
9 is not a way back here: a schema-9 build would show a reply as a comment of
its own and misread the new keys in an answer.

The hook spool changed in the same release. A session start that has to wait in
the spool is written as spool version 2, which carries where the session is open;
every other event keeps version 1. After going back, the earlier build delivers a
version-1 file left in the spool and sets a version-2 one aside as `*.rejected`,
which `doctor` counts until the file is deleted. That session start belonged to
the upgraded store going back discards, so nothing more is lost.

## Snapshots

Before changing a store, an upgrade takes a clean SQLite snapshot in the
`backups/` directory beside the configured database. The generated filename
begins `valkama-` and includes a migration label such as `pre3.2`. The
[restore procedure](#restoring-a-snapshot) covers the matching images.
For each store Valkama keeps the three newest generated snapshots, whatever
their labels, and deletes older ones when it takes the next. Two kinds stay
beyond that limit: the newest snapshot of an earlier schema, the way back from
the last migration, and the last day's newest snapshot under each label, since
one upgrade can take several. A copy under a name of your own is never deleted.
The doctor checks migration snapshots against the store
identity and source schema, runs SQLite integrity and foreign key checks and
verifies their images. The running server does not make a report wait for the
SQLite checks: it reads a snapshot in full in the background once a day, notes the time
in `backups/read-whole.json`, and the report shows it. Other copies, such as daily backups, are tracked
separately. These checks cannot confirm which items you expected to find.

A snapshot that a retry would reuse but that cannot be read --
half a file left by a process killed while writing it -- is renamed with the
suffix `.unverified`, kept, and replaced by a fresh snapshot; remove it by hand
once you no longer need it.

## Daily recovery points

Run `python valkama.py backup --now` to verify a local recovery point. To repeat
the check every 24 hours, set `"daily_backups": "on"` in the
[configuration file](configuration.md) and restart the main listener.
It checks as soon as the server starts serving and every ten minutes thereafter.
The first request wakes an on-demand listener. While the listener is stopped,
a scheduler can run `python valkama.py backup --if-due` instead. The two paths
share a lock. After a gap, one pass catches up, however many days went by.

Run `python valkama.py backup` for the directory, the last verified file, time
in UTC, intervals missed before that check, whether another check is due and
the latest failure. The timestamp records the last successful verification.
Replacing the database with a different store or schema at the same path
makes another check due immediately. Status checks the snapshot's image
inventory and owner marker without hashing the files. Missing or unexpected
files make another check due. Run `python valkama.py backup --if-due` to
refresh the copy from the source, or `python valkama.py backup --now` to
verify the contents immediately.

A failure keeps the previous success for the same store. A write failure
can prevent status updates, so check the command or listener's error output.
The copy holds the store as it was when the check began, and work goes on
beside it: writers wait only while that moment's images are copied, not while
SQLite is checked and the rows are copied and compared. Allow time and disk
space for a full copy. Identical data can reuse a verified file. The five most
recent daily copies for each store have their own retention limit and cannot
displace migration snapshots.

Follow [Restoring a snapshot](#restoring-a-snapshot) to test a daily copy.

These copies contain private task data. Keep them out of repositories and
shared folders. They do not survive loss of the disk. Configuration, access
tokens, transcript files and browser state live separately. Recreate credentials
on the destination and check local paths before starting its listener.
