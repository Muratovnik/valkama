# Client hooks

Claude Code and Codex tell Valkama about their sessions through hooks: small
commands the client runs on session events. They keep a session visible on the
work item it serves, record the subscription quota, tell a working agent what a
person did, and archive the session's transcript. What each hook keeps, and how
it is registered, is in [the client hook contract](../hook-contract.md).

## The hook command

`valkama hook <client> <event>` is the command Claude Code and Codex hooks run.
It reads the hook input from stdin and records the session event straight into
the store, so sessions stay visible while neither `serve` nor an MCP session is
running. When the store is busy, missing or at another schema version, the
event goes to a spool beside the store and lands later. The command exits 0 —
only `claude watch` exits 2, which is how it wakes its session — and a lifecycle
event prints nothing of its own, so it never blocks a client session. The one
exception among them is `session-start`: after a resume or a compaction it prints a short
note of the work the session holds, and at any start the step
[overdue](../hook-contract.md#what-is-overdue) longest in the folder's space
([details](../hook-contract.md#the-resume-note)).

```
valkama hook claude session-start   < hook-input.json
valkama hook codex stop             < hook-input.json
valkama hook claude pre-tool-use    < hook-input.json
```

The events are `session-start`, `session-end`, `subagent-start`,
`subagent-stop`, `stop`, `user-prompt-submit` and `pre-compact` for both
clients, plus `notification` and `post-tool-use` for Claude Code. Each one updates
the session row that `GET /api/session` and work-item context read.
`claude post-tool-use` names the agent an Agent tool call started. `claude
pre-tool-use` leaves, beside the store, the pair that tells the server which
session and agent make a Valkama tool call; it prints nothing and leaves the call
as it is ([details](../hook-contract.md#the-call-pair)). `claude launch-check`, on the
Agent tool, refuses to start a subagent whose task the session could not take, because it
waits for you, is closed or another session holds it
([details](../hook-contract.md#the-launch-check)). `session-start`
also records where the session is open — an IDE extension, its terminal, a
terminal, Claude Desktop or the Codex app — from a few named environment
variables and, on Windows, the names of the programs above the hook, which is
where a click on the session opens it. What is kept is the kind of place, the
product, the folder the session started in and Claude Desktop's own id for it,
never a variable's value
([details](../hook-contract.md#where-a-session-is-open)). Only an
allowlisted set of fields is kept: never the prompt, tool arguments other than an
Agent call's short description, or assistant text.

## The status line command

`valkama statusline` is the command Claude Code runs as its status line. It
records the `rate_limits` the status line input carries, the five-hour window
and the week, as quota samples of that session, through the same store-or-spool
path, and prints nothing of its own. A status line command the user already had
is passed as `--previous=<base64 of its UTF-8 text>`; it then runs with the same
input through the same shell, and its output is what the status line shows.
Only terminal sessions run a status line; the VS Code extension does not.
`valkama statusline --help` states the interface, and
[the hook contract](../hook-contract.md#the-status-line-command) says how to
write and restore the setting.

```
valkama statusline                       < statusline-input.json
valkama statusline --previous=Y2F0       < statusline-input.json
valkama statusline --source=mod          < mod-reading.json
```

## The Claude Code quota mod

The same quota comes from Valkama's Claude Code mod, `valkama-quota` in
`server/mod/valkama-quota`, in every session, the VS Code extension's included.
After each model response, and when a window moves during a turn, the mod hands
the session's reading to `valkama statusline --source=mod` through the managed
launcher, as the same JSON fields the status line sends; the reading is recorded
under the source `mod`. The hand-over runs after the hook has answered, one at a
time, and is stopped after 10 seconds, so a missing, slow or failing Valkama
costs the reading and never a turn. The repository is a Claude Code marketplace
named `valkama`. With the launcher installed from a release that has
`--source=mod` (`valkama statusline --help` lists it), install the mod at the
prompt of a Claude Code terminal session:

```
/plugin install valkama-quota --marketplace Muratovnik/valkama
```

or from a checkout, in a shell:

```
claude plugin marketplace add <checkout>
claude plugin install valkama-quota@valkama
```

`claude plugin disable valkama-quota@valkama` switches it off. Its own tests run
with `claude plugin test server/mod/valkama-quota`, and
[the hook contract](../hook-contract.md#the-mod) says what it hands over and
when.

## Telling the agent what a person did

When you comment, answer a question, change a status or cancel work, Valkama
sends a short notice to the agent working on it.

- **Codex** receives the notice at the next prompt or after a matching shell
  call. Valkama sends it to the agent without showing a warning in the chat.
  [Idle notifications](#idle-codex-notifications) are optional and use a
  separate message to wake the chat.
- **Claude Code** receives notices through `post-tool-use`, `user-prompt-submit`
  and `stop`. In the main chat you also see one line per item saying whose
  news the agent received. The orchestrator hears about everything its session
  holds. A subagent hears about the items where it holds the claim or a step,
  replies in its own threads and answers to its own questions, each event once.
  `claude watch`, registered with Claude Code's `asyncRewake`, wakes an idle
  orchestrator, for example while it waits for a background subagent. The `timeout` it is
  registered with is how long an idle session can be woken: use 2073600, 24 days, so that a
  session hears of a condition it waits for. With nothing to wait for the process
  leaves after a day. It goes on across an update of Valkama by itself.

`notify` switches these notices off (see
[Configuration](configuration.md)), and
[the hook contract](../hook-contract.md#telling-the-agent-what-a-person-did)
says who is told, what a notice holds and what it costs.

In the work item, open **Notification delivery** below a comment, mention or answer.
Each entry identifies the receiving session and agent, the target item and the time.
A confirmed hook output means the client hook wrote that entry; a long entry can be
marked as an excerpt. A Codex queue result records the earlier wake attempt.
Below an entry whose notice failed to reach the queue, or may have failed, a line says
so without opening the section. So does a line below another agent's entry that asked for
the session past [six wakes an hour](../hook-contract.md#when-another-sessions-news-wakes):
it waits for that session's next action. Your own entries are never held back this way.

While the work item is open, the section's title changes to **Notification delivery: not
confirmed** when an entry was meant for a session and Valkama has no record of handing
it over, or to **Notification delivery: not confirmed for everyone** when it has one for
some of the sessions only. That covers your comment or a comment awaiting a reply on an
item a session already held, a work item such an entry names and your answer to an
agent's question. The agent may still have seen the text: the record can be missing, for
example when notices are off. If that session replied later in the thread, the line says
so separately. An entry meant for no session shows no section. These records cannot tell
you whether the agent read the message.

### Idle Codex notifications

Create `~/.valkama/codex-wake-executable` with the absolute path to your local
Codex executable on a single line of UTF-8 text. On Windows choose the `.exe`.
Its help must list `queue --thread` and `--message`. The chat needs
the `UserPromptSubmit`, `Stop` and `SessionEnd` hooks and a local user-thread
rollout in the default Codex home. Submit a normal prompt to start the first
wait. When the turn stops, Valkama checks for committed changes every two
seconds for ten minutes, then every ten seconds. It checks pending news once
a minute even on a quiet database. An idle wait ends after 24 hours if the chat
has not sent `SessionEnd` or received another prompt. While a condition the chat set a
watch on is still to come, it lasts until that watch ends, and an update of Valkama does not end it.

The reserve on Codex Desktop uses the queue when the server that owns the
chat has no verified event connection. An eligible reply or other event with
a readable address queues a short message such as `Valkama · Question answered · MAIN-42`,
in the owner's alert language. A loaded chat can pick it up. A closed chat
does so on its next ordinary turn. The notification hook gives the agent the
exact record address together with the work news. The queue result
and the hook's delivery are recorded separately. An error or uncertain result
gets no automatic retry. An ordinary prompt still lets the chat read pending news.

Remove `~/.valkama/codex-wake-executable` to disable wakeups. If you enabled
them with `VALKAMA_CODEX_WAKE_EXECUTABLE`, remove that variable before starting the
client again. Setting `notify` to `off` in `config.json` also stops wakeups.

## The transcript archive

When a session ends, the hook also copies the session's transcript, and a
subagent's own transcript when the client reports one, into `transcripts/`
beside the store, and records the copy's sha256. The copy survives the client
deleting its original. A transcript too large to copy within the hook's time
budget is left for the transcript sweep to copy later. The sweep also replaces a
subagent's copy when its transcript grew after the subagent stopped. Copies stay
on this machine and never appear in an export. They are kept while an open work
item refers to the session, and for at least 90 days after the later of the
session's last activity and the closing of the last item that refers to it.
Transcripts can contain secrets and personal data, so treat the store's
directory accordingly.

On Windows, Valkama's main listener, the one on the configured port, compresses
the copies in the background where they lie. A copy keeps its name, size and
content, so anything that reads it, an older Valkama included, needs no change;
only the room it takes on the disk shrinks. Copies already in the archive are
compressed too, a little at a time. A copy stays uncompressed where the drive's
file system does not support this (it needs NTFS), on another system, and until
the listener has run. To see the difference, compare *Size* with *Size on
disk* in a file's properties in Windows, or read the transcript archive line of `doctor`.
`compact /U /EXE <file>` expands a copy; the running listener compresses it again
later.

To delete copies when someone asks, without waiting for retention:

```text
valkama transcripts purge --session <id> [--session <id> ...] [--dry-run]
valkama transcripts purge --before 2026-01-01 [--dry-run]
```

`--session` names sessions by exact id; `--before` takes the sessions whose last
activity is earlier than that date (UTC) or time. Given both, a session must
match both. The copies go even while an open work item refers to the session,
and the command says how many such items there were. A copy still owed for those
sessions is never made, and neither is any later one: a session that goes on
after its deletion is no longer archived. The store keeps only the fact of each
deletion and the copy's hash, never its content, and the command prints counts
of sessions, files and bytes, never a session id or a path. `--dry-run` prints
the same counts and changes nothing.

## What doctor reports

`doctor` reports spool files still waiting, rejected spool files, the last
hook event from each client, and the transcript archive: copies kept with
their size and the size they take on the disk, copies still owed and files no
record names. For the usage read from transcripts it
reports the models that spent tokens with no price, the requests met in more
than one run, how many runs are current, wait to be read again, were read
again, or were refused by reason, and what share of the usage segments, and of
their seconds, names the organization they ran for. For the segments of the last
two weeks it reports what share of their context tokens is unattributed, by client
and client version, and warns about segments whose context parts do not add up to
them. The fields, the spool format, the session
rules and the archive's retention are in
[the client hook contract](../hook-contract.md).

## The Git commit hook

Valkama attaches each commit an agent's shell makes to the task that agent
holds. It learns of the commit from Git hooks it keeps in the global Git
configuration, the file `git config --global` writes:

```
valkama git-hook install
valkama git-hook status
valkama git-hook uninstall
```

`install` writes three hooks, `valkama-commit` for `post-commit`,
`valkama-rewrite` for `post-rewrite` and `valkama-merge` for `post-merge`, each
as `hook.<name>.command` and `hook.<name>.event`. It needs the stable launcher
and refuses without it: each command runs the launcher's shim on the
interpreter its manifest records, so the hooks follow the pinned release.
`launcher install` rewrites the command of each hook that is there; if that
fails, its answer names the failure in `git_hook_error` and the launcher stays
installed. Nothing else in the file is read for a decision or changed: not
`core.hooksPath`, not the hook directory, not another program's hooks.
`uninstall` removes the three sections whole, which leaves the file as it was
before the install when nothing else changed it. `launcher uninstall` takes the
same three out before it removes the launcher, so they never run a shim that is
gone; if that removal fails, its answer names the failure in `git_hook_error`
and the launcher is removed all the same.

Git runs these hooks in addition to the hook directory's scripts. Each command
first checks that the environment names a Claude Code or Codex session, so a
commit made outside one — yours, a build's — ends in the shell Git started and
never starts Python. Inside a session, a commit to a repository registered in
the [project registry](configuration.md#project-registry) leaves one small JSON record: the
repository and its project, the work tree and branch, each commit's hash, parents, subject and time, the
old and new hashes of an amend or a rebase, and the client's session ids;
never a file's content or a diff. The record goes to `commits/` beside the
store, or to `valkama/commits/` in the repository's Git directory when the
store's directory takes no file. The client's next hook takes it into the store
and deletes it; a record no hook took for an hour is taken by the planning
sweep. The hook prints nothing and always exits 0. To switch one hook off in
one repository: `git config hook.valkama-commit.enabled false`.

`status` reads each hook as `installed`, `missing`, `stale` (a command or event
other than the current launcher's), `disabled` (`hook.<name>.enabled` is false
in the global file) or `unsupported` (Git does not list it in `git hook list`:
this Git runs no hooks from its configuration), and counts the records waiting
with the directories they wait in; `--json` gives the fields `global_file`,
`hooks`, `records` and `record_directories`. `doctor` reports the hooks and the
records that waited for over an hour or were set aside in `commits/rejected/`,
and `setup` offers the install. Which task a commit goes to, and what the agent
is told, is in [the client hook contract](../hook-contract.md#commits).
