# Kanban planning

Planning holds the work: a space, its workflow, its work items and the links
between them. Agents work it through Valkama's MCP tools, which create, move,
claim, comment, link, and summarise work. You see the same items as a Kanban
board, a list or a graph over one Planning read model. Planning MCP tools use
spaces and work items; a Kanban card is one view of a work item.

The exact shapes of every call are in
[the connection contract](../connection-contract.md). Starting an agent
through the local HTTP API is in [Launching agents over HTTP](launching-agents.md).

Open the current view above the work to switch between **Kanban**, **List** and
**Graph**. Use **Saved views** to save or reopen a view in this space. Scroll
horizontally on the board to reach more columns. To change a task's state, drag its card
into the destination column. Press <kbd>Escape</kbd> before releasing to cancel.

On a board or list, choose **Sort**, then **Priority** and **Highest first** to see
urgent tasks first within each group. Use **Grouping** to compare projects in separate
groups. To see just one project, open **Filters**, select the project and choose
**Apply**. The panel also lets you restrict the period by when tasks were created or
closed.

To find work that has stopped moving, sort by **Time in state** with **Longest first**.
Each card then shows how long it has stood in its state instead of the age of its last
activity. Connecting a session, reading a card or marking it in a triage review changes
neither. An open goal or stage takes its state from its contents and shows only its last
activity.

If you open a card from a list, the arrows at its top lead to the previous and the next
card of that list, with the position between them. A card that stopped matching the
filter leaves the sequence. **Back** at the top of a card returns to the card whose
link you followed. Closing the card returns to its row in the list, or to the
neighboring row if it is gone.

Choose **New task** to create a task in the selected space. To create a
different kind of item, change its **Kind** in the form.

Choose **Keyboard shortcuts** beside **Settings** in navigation. On a narrow screen open
**Sections** first. You can also focus a task and press <kbd>?</kbd>. In a work view,
search the guide by action or key. Elsewhere it lists the available workspace shortcuts.
On a task, arrow keys move focus and <kbd>Enter</kbd> opens the focused task. In a
writable space, <kbd>N</kbd> on a task opens the create dialog. On the Russian keyboard
layout the same physical key is <kbd>Т</kbd>. Text fields keep those keys.

## Columns, goals and stages

One column per state of the space's workflow. A new space gets one for each of the eight
categories: Triage, Deferred, Ready, In progress, Review, Done, Blocked and Cancelled.
Agents and the API call In progress `dev`. Beside them the workflow keeps a service
state where an accepted open goal or stage stands; no listing shows it and no input
names it. Done is for finished work; Cancelled is for work closed as not needed,
duplicated or superseded, and needs a closing summary that says why but no ticked
checklist.

A work item is a task, a bug or an improvement, which an agent takes, holds and
finishes, or a *goal* or a *stage*, which holds other work and is never claimed
itself. A goal stands under no parent; a stage stands under a goal or another stage,
at any depth, so which of the two it is follows from whether it has a parent: a goal
created with a parent is a stage, and a stage created without one is refused. Only an
open goal or stage can be a parent: filing work under a task or under closed work is
refused, and so is moving an item under itself or anything under it. An accepted open
goal or stage stands in no state of its own: it shows what it derives from the work
under it, Not started, In progress or Awaiting confirmation. The exact rules are in
[the connection contract](../connection-contract.md#the-work-model).

**The board reads by goal.** On the board, open **Grouping** and choose **By goal**.
Each goal is a lane headed by its reference, title, open and closed counts and a fold,
and holds all the work under it, through its stages at any depth. A goal is its lane's
heading, not a card in it. A stage heads no lane: it is work of its goal's lane, a card
there while it stands in a column. Lanes with open work come first, and the work under
no parent comes last, in a lane of its own. A lane with nothing open starts folded, and
the board remembers the lanes you fold or unfold, per space, in the browser. The chain
button of a lane narrows the board to the chain of the goal or stage heading it, and the
chain stays when you switch to List or Graph. The chain chip removes that restriction in
the current view.

**Returning from a chain graph.** Select **Show on graph** on a card's **Relations** tab
to see its chain. When the graph replaces a view in this tab, the return button above it
names that view, such as **Back to Kanban**. It brings back the board with its original
filter and grouping, and the position of its columns. If you started from a list of a
goal's contents and opened the graph with discoveries, returning restores that contents
list. The graph of the full space keeps its own zoom and position even when you visited
the chain from a list or board. The return button remains available when the chain has
no matches. Leaving the chain with its chip keeps the current graph and filter. A direct
link or reload has no earlier view to return to.

## What keeps a card honest

What makes a card honest about its own progress:

- **A checklist with stable ids.** Agents claim a step with
  `claim_work_item_checklist_item` and complete it by id in the
  `checklist_ticks` of `apply_work_item_changes`. No invented percentages, and
  two agents splitting a work item each hold their own step.
  A comment accepts an optional `checklist_item_id`: the saved comment
  keeps a quote of that step even after it is renamed or removed.
- **An estimate named at the claim.** An agent says how many agent minutes the work
  will take as it takes it, and again when it learns better; a step can have its own.
  The first number stays as the plan: the card's **Analytics** tab holds it against what
  the task took, and **Volumes → Estimates** compares the closed tasks.
  To refuse a claim without one, turn on **Settings → Participation → Require an estimate
  when an agent takes work** ([details](../connection-contract.md#estimates-agents-name)).
- **Typed refs** — memory entry ids and urls — attached in the `refs` of
  `apply_work_item_changes`, so the next agent reads pointers instead of doing
  archaeology. An agent's own session needs no ref: Valkama records the
  confirmed session behind every write, and the `sessions` part of
  `get_work_item` lists those sessions.
- **Commits.** Valkama attaches each commit an agent's session makes to the
  task it holds; the `commits` group of `apply_work_item_changes` attaches or
  moves one by hand, as a registered project and a hash. The card lists them
  under **Evidence** on its **Relations** tab, and
  `GET /api/commit?repository=<id>&hash=<hash>` shows one from its project's repository. A refusal
  is `{"error": "…"}`: 400 for what cannot be shown, 503 when Git ran out of time and the same
  read may be asked again. A commit is not a ref: `refs` refuses
  the kind `commit`. Open an attached commit with a full hash to list its
  files. Select a file to see the patch against the first parent. The two
  line numbers refer to the parent and the commit. A root commit compares
  with an empty tree. A short hash still opens the summary.
  **Open working copy** opens the file as it exists locally today. It can
  include later edits. The patch stays tied to the commit. The link appears
  only when Valkama can resolve the file and open it.
  Append `&view=changes` to the same URL with the full attached hash to
  list up to 250 files. Append `&file=<encoded-path>` to read one listed
  file. Each Git response stops at 192 KiB. The view flags partial results
  and identifies binary files.
- **An activity trace.** Creations, moves, claims, takeovers, releases,
  completions and link changes are all recorded with an author. The `events`
  part of `get_work_item` returns the newest of it, up to a thousand events at a
  time, with how many there are, so nobody has to guess who did what.
- **Reading by parts.** `get_work_item` answers with the item's card: its
  fields, its description, its checklist and its summary, and a table of the
  other parts it has with their sizes. An agent reads the discussion, the
  history, the lease or a section of a long description by name when the work
  needs it, so opening an item with a long discussion does not read the
  discussion ([details](../connection-contract.md#reading-one-work-item)).

After editing the priority or labels in a card, use **Restore previous priority**
or **Restore previous labels** in the card to undo the last field edit. Someone
else's intervening change keeps its revision and the card shows the conflict.
A label change that accepted a task, or whose reversal could accept a task in
triage, has no restore action. The editor keeps its own text undo.

## Several changes in one call

An agent that finishes a step usually makes several writes to one card: tick it,
attach the commit, comment, record the summary, move the card.
`apply_work_item_changes` is the one tool for those writes and does them in one
call, in a fixed order and all or nothing, so a closing move sees the ticks and
the summary sent with it. The
exact shapes are in
[the connection contract](../connection-contract.md#several-changes-in-one-call).

Two items filed for one change — the same finding twice, or one cause found in
two places — are folded together with `merge_work_items`. The surviving item
takes their steps, discussion, refs, commits, links and projects, and each merged item
closes as its duplicate with its own history intact
([details](../connection-contract.md#merging-items-that-are-one-change)).

## Starting goals that wait for your word

A goal you accepted with **Start only on my word** waits, and agents take no work
under it. Open **Needs my answer** and select **Start**. The tab is there only
while a goal or stage waits. Each row says how many open tasks stand under it and
since what day it waits.

Select **Start** in a row to let agents take its work. To start them all, select
**Start all** and confirm. A goal that could not be started stays in the list with
the reason, and you can try it again. A row that names another goal above it keeps
waiting until you start that one too.

## Reading what an agent answered

Open **Needs my answer** and select **New**, or select **Replies** under **Latest
events** on the home page. Under each conversation's name stands how its last answer
begins. Select the name to read the conversation: opened from here or from anywhere
else, it leaves the list in both the browser and desktop. Select **Show older
replies** to continue through the list.

Select **Mark as read** to remove an answer without opening its conversation. A later
answer from the same session appears again. A conversation whose next turn is already
under way waits for that turn to end, and an answer older than seven days leaves the
list. Reading or marking an answer leaves a question waiting until someone answers it.
The navigation badge counts what waits for you and leaves unread replies out.

## Coordinating edits to a file

Declare the files a task will edit in its description. Give each path relative to
the root of the registered project it belongs to, one file per line. A new file
can be declared before it exists.

```valkama-files
example: src/parser.py
example: tests/test_parser.py
```

When an agent claims the task, `planned_files` lists its valid declarations. A
matching path on another active task with a current holder appears in
`file_overlaps`, with that task's reference and holder. Coordinate the edits
with that holder. Both claims stay in place. Editing the declaration changes the
next claim's answer, and releasing the other task removes its overlap.

## Claims are leases

`claim_work_item` refuses a competing claim on the current Planning wire. A
claim is a lease held by the agent session that took it, so it lapses once that
session is gone, 12 hours after an ordinary end so that a resumed session keeps
its work.

A claim also says whether anyone is still behind it. When the client proves its session,
the claim is a lease on that session: `live` while the session is active and has shown a
sign of life — a hook event or a Valkama write — in the lease term of the item's space,
`lease_quiet_days` (3 days unless the owner changed it), `stale` once it ended or went
quiet, and `unconfirmed` when no session was proved, which is also how every older claim
and every claim made in the browser reads. An `unconfirmed` claim lapses after that many
days without an event on the item, the owner's own included. An open question to the
owner on the item stops both counts. Another session needs `force` to take a live claim,
even when it signs with the same author. So does a subagent, to take the whole task its
own session holds: a worker that was handed one step claims that step, and the session
keeps the task. Until it has taken the whole task, the worker adds comments, commits and
ticks to the card but does not move, close, edit or sum it up. A stale claim is
released by whoever meets it next, or by the
[planning sweep](../connection-contract.md#the-planning-sweep) a running server repeats
every ten minutes, and taking it over needs no `force`; the history shows the expiry as
a `released` event by `valkama`, and the claimed steps of that session go with it. A
checklist step's claim lapses with its session the same way. When a subagent stops, the
step it held may be taken, ticked or released without `force`; if the agent is
continued, it claims the step again. The board and the holder's row on the card mark
stale claims. The exact rules are in
[the connection contract](../connection-contract.md#claims-are-leases).

A claim says who answers for a task, and a coordinator may hold as many as it hands out.
Whether anybody works on each is read from the agents running and from the writes,
commits and turns behind it. A task nobody has worked on for half an hour says what it
waits for: your answer, another task, a merge, its close, its holder, or nothing. In the
last three cases it goes back to the queue after a day without work, counted while the
computer runs, and the session hears of it and can take it back with one claim. A task
whose commits are not on the main branch stays with its holder, and once a claim on it ends
the card names those commits, their branches and who held it. **In progress** on the board
counts and shows the tasks somebody works on. The rest stand under them as **Waiting**:
press it to see each with what it waits for. The board remembers the choice per space, and a
search opens the group. The list, the graph and the card say **Waiting** for the same tasks. The rules
are in
[Who works on a task](../connection-contract.md#who-works-on-a-task).

## Discussion and outcomes

A card keeps an editable description and a shared discussion. A comment can target a
checklist step, and a reply stands under the comment, report or question it answers, one
level deep. The discussion shows every thread. For earlier decisions and changes of
decision, open **History** on the card. Agents can read
[threads](../connection-contract.md#threads) with `get_work_item`. Work reports show in
the discussion with **What was done**, **Why** and **What comes next**. An agent's
closing summary is one. To make another report the outcome of the task, select **Make
task outcome** on it. Closing a task that has no outcome asks a person for one, in a
single text. The task's history has filters, date groups and expandable details. Its
search covers the records loaded for that task.

## Reading a session

To read a conversation, select its name. It stands under **Conversations** in the side
panel, beside the holder and on the **Agents** tab of a card, and beside a comment or
question an agent wrote. **Find a conversation or its task** looks through the whole
list by name, task, space and folder.

Point at the name, or move the keyboard focus to it, to see what the session is doing,
its client and its folder. From there you can copy its ID or open it in its client.
A conversation opened from a question keeps your unsent answer. Select **Questions**
above the messages to return to it.

The activity beside a session describes its own turn. An open client or a claim alone
gives no indication that a request is running. A request for your permission, your
answer or for a reason the client did not name also says how long ago the client
reported it. A child can keep working while its parent awaits permission. A fresh tool
call in the open conversation can narrow the action to reading a file or running a
command. The activity label omits arguments and stays still with reduced motion.

In a discussion, an agent's name links to the session that wrote that comment,
question or answer when the local store can prove the author. An answer can
come from a different session. A person's name and an unverified name stay
plain text. The session a question is about does not identify its author.

**Session details** above the messages shows the full identifier and the folder, and
can attach the session to a work item. In a browser, a session that can only be
resumed by a command offers **Copy the command** in place of opening it.

The viewer formats Markdown in messages and keeps tool output as text.
It opens at the latest messages in a Claude Code or Codex journal. Scroll
up to load earlier entries. An active session receives updates while you
read. **Go to latest** returns to the end, even in a finished conversation.
Adjacent calls fold into one line that says what they were, such as three commands and
two reads, and how many failed. Expand the line, then an individual call to read its
input or output. **Copy tool input** and **Copy tool output** copy the corresponding
text. Opening the transcript never resumes the client or runs the commands in it.

The agents button above the messages shows how many agents the conversation launched.
Select it to list them beside the conversation, those at work first. Select one to read
what it did. **All agents** returns to the list. From an agent that another agent
launched, **Back to the agent that launched it** goes one step up. **Close agents**
returns to the message you were reading.

On a goal or stage, **Agents** counts each agent once across the tree.
Expand **Agents on subtasks** to find additional conversations. A main
agent and its subagent can share a session.

Open **Analytics** on the card for time, cost and new tokens. A goal's
totals include cancelled work. **Excluding cancelled** shows how leaving it out
changes agent time and new tokens. Expand **Usage breakdown** for individual items
or **Agent shares including subtasks** for each agent's contribution.
**Whole session** can include work outside the goal. **Timeline** opens the goal
on the timeline in Analytics, and **Usage** opens its report.

For a session at work, the details at its name also say when it last gave a sign and
with which tool, such as "last signal 2 min ago · Bash". They ask again every ten
seconds while on show. After fifteen minutes of silence, two hours for a subagent,
"no activity seen" stands before the time.

The **Agents** tab groups subagents by their parent session. The last signal
shows when Valkama saw a sign of work. An agent may have stopped without
reporting an end. For visible agents with an active session record, the tab can
show up to three recent tool names and their descriptions. The list of a
conversation's agents shows the latest call of each one at work. Previews are on by
default. Turn off **Settings → General → Subagent tool activity** in each
browser or desktop app where you want to stop automatic tool previews.

Missing files, unverified session identities and files outside the allowed
roots can make a transcript unavailable. Individual records can be skipped
or shortened. A transcript can contain credentials, local file names and
private answers. Review what is on screen before sharing it.
See [local HTTP security](http-security.md#session-transcripts).

## Questions and decisions

Questions and decisions live in the task's discussion and in **Needs my answer**. Agents
create typed requests; the owner answers, in their own words if they prefer, or
declines the exact request, and can change an answer while the task is open.
Expired requests stop accepting answers, and sending an answer does not
automatically resume an execution.

Use `create_work_item_request` for a question or decision that needs an explicit answer.
Each request has 1–40 named fields: text, one choice, multiple choices, a boolean or a
verdict on one point of a review. Optional execution and session bindings must belong to
the task. `get_work_item_request` and `list_work_item_requests` expose the current
status; `answer_work_item_request` and `expire_work_item_request` require that request's
`expected_revision`; a person declines a request in the card. A terminal task, ended
execution or elapsed deadline closes the pending request. An option can explain itself
in a `description` and be `recommended`. A field with options is answered with an option
or the person's own variant, and may carry a comment; a note comments on the whole
question and does not answer a required field. While the task is open, a given answer
can be changed, in the card or with `answer_work_item_request` and `change: true`, and
the answers it replaced are kept
([details](../connection-contract.md#questions-and-decisions)). Answers are stored
separately from comments. An answer changes a task's state only where the question says
so, as [a review](#guards-and-concurrent-moves) does.

To find what you decided before, open **Needs my answer**, then **Decided**, and
type a few words of the question, your answer or the task. Each decision shows
its task and space, the answer in force with its date, and the answers it
replaced. Agents look with `list_work_item_requests` and `decision`.

## Links between work items

Work items relate to each other the way
[beads](https://github.com/steveyegge/beads) proved useful for agents. A
`blocks` link keeps unfinished dependencies out of `claim_ready_work_item`,
which chooses and claims a ready item in one step. `discovered-from` records
where work found en route came from, and `create_work_item` takes that link and
the claim in the call that files the item. A blocker that is not a work item is
the stated reason of a move to `blocked`.

## Guards and concurrent moves

Guards refuse a move the board could not honestly report: `dev` needs an
executor, `review` and `done` need every checklist item closed and a summary,
`blocked` needs a stated reason. A move into `review` also needs `to_check`, what
the owner is to check, and asks it as a question that only the owner answers:
accepting completes the item, returning it sends it back to `ready`. An agent
does not complete an item, or take it out of review, while a question to the
owner is open on it ([details](../connection-contract.md#review-asks-the-owner)).
A refusal names its guard, and `force=true` carries the move through as a
recorded override; it supplies no `to_check` and does not pass an open question.

**Concurrent moves are resolved, not raced.** A drag sends the revision of the
card as the board last read it. If an agent has moved or edited the card since,
the server answers `409` with the revision it is at, the board says so, and the
card stays where the next read of the space puts it rather than silently undoing
the agent's work.

## The order of work

**The board's order is the order work is taken in.** Valkama computes it and
nobody sets it: urgent work first, then a ready task nobody took although five or
more agent sessions wrote on it, then work already started, then work whose
goal or stage is under way, then by priority, then the older. Dropping a card in
another column moves it to that state, and the move is announced to a screen
reader; a drop within its own column changes nothing. Agents see the same order:
`claim_ready_work_item` takes the first workable task of one space's queue, the
space it names, else that of the goal or stage it names in `within`, else the
space whose project root holds the agent session's folder; `within`, `label` and
`project` narrow that queue without reordering it. `list_work_items` lists each
state in the same order, a row the queue would give carries its place there as
`queue_order`, and a `rank` sent to place an item is refused. A task that nobody
holds and that already has an outcome keeps its place and says **Has an outcome**
on its tile and list row, and the filter offers the same words; a claim of it tells
the agent so. Read the outcome before the work is done twice. The exact rules
are in [the connection contract](../connection-contract.md#the-order-of-work).

What an upgrade does to an existing store, and how to go back, is in
[Upgrading the store and going back](store-upgrades.md).

## Compare and restore a description

Open **Description history** on an editable item. Choose a revision to see
its text beside the current text. **Save this version as current** makes an
ordinary edit. Anyone who edits the item in the meantime invalidates the
preview. Read the card again to compare against their edit.

The store keeps the last 20 different replacements of an item's description.
It records who replaced the text and when. Earlier text overwritten before
history was enabled cannot be recovered here. The versions include Markdown
source only. Restoring text cannot recreate a deleted attachment.

Read `get_work_item` with `parts="description_versions"` to request the history.
Use the revision returned with it as `expected_revision` on the description
update. The revision on each older entry identifies the saved text only.

### Reading attached changes

Open an attached commit under **Evidence** on the card's **Relations** tab, read a
file's patch and select **Mark file as reviewed**. This browser saves the
card, space and commit identities and a digest for each file. The text and
paths stay out of that record. A new revision of a file starts unmarked.
Once you have marked a file, the review request warns you if attached changes are
still unmarked, the set of attached commits changed or a check went stale. The marks
do not approve the work. A partial or binary patch cannot be marked, and a partial
listing never counts as reviewed in full.

## Return to a draft in the same tab

When leaving an item with an unfinished description, reply or answer, choose
**Keep drafts in this tab and leave**. This option is available when every
unsent field supports it. The tab also tries to save those fields on reload.
A blocked or full browser store can prevent recovery. Choosing to discard
the edits clears their recovery copy.

Open the same card in the same space and tab to continue. Compare a saved
description with the current one before resuming it. A restored draft reply
keeps its text and clears the notification choices. Submitting the reply
clears its draft. A pending answer only reappears on its own question. No
draft is sent when the card opens. The text stays in browser session storage,
which can be restored along with a tab by the browser.

## Reviewing triage

1. Open **Filters**, select **Awaiting triage** and choose **Apply**. The board or list
   now holds the cards no triage review has marked yet.
2. Open a card and decide. To leave it where it is, select **Keep in Triage**, which
   names the state as your workflow does. Moving or cancelling the card decides it too.
3. The next card of the view opens once the server confirms the mark. After the last
   one the view itself returns. If the mark is refused, the reason appears beside the
   button and the card stays open.

The mark is shared by everybody who works in the space. A new comment puts the card
back among those that await review.

## Review exercise

From the repository root, run `python -m tests.review_demo`. The example uses
a disposable store, so it can show both sides of a review without contacting
anyone or changing your board.

1. Read `DEMO-1`. The museum needs a language choice. `DEMO-2` waits for that
   task. Answering the question and finishing the task are separate steps.
2. On `DEMO-3`, the agent has claimed the task, checked the sample, recorded a
   summary and moved it to Review with an explicit question about the date.
   This is where a person can accept the proof or send it back with a reason.
3. Compare `DEMO-4`. The owner returned the narrow proof because the last letter
   was missing. The work is Ready again and the feedback survives the return.

On a real assignment use `claim_work_item` with the task reference, then
`apply_work_item_changes` to record progress. When the checks pass, give a
specific `transition.to_check` with the move to Review. The owner decides
whether the result is ready. The sample references exist only in the exercise.

## Handing a task over by hand

To continue a task in a chat Valkama does not reach, open **More** on the card and
select **Prepare handoff text**. It gathers the number, the link and the open
conditions into a text you can edit. The next step comes from the selected report, and
only while the card's history shows that report is still current. Comments and answers
are left out. Remove what the reader does not need and select **Copy task brief**.
Nothing is sent to anyone.

## Reading changes in a space

Open **Needs my answer** and select **New**, then **Changes in the spaces**. To see one
space only, select it under **Question actions**. The list shows new questions,
answers and attached commits since you last marked it as read, and on the first visit
those of the last day. Select a reference to open its card.
Only **Mark as read** advances the position. Two events in the same second
remain distinct. Each browser profile keeps its own position per space and
filter. Clearing browser storage clears these positions.
