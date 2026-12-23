# Kanban planning

Planning holds the work: a space, its workflow, its work items and the links
between them. Agents work it through Valkama's MCP tools, which create, move,
claim, comment, link, and summarise work. You see the same items as a Kanban
board, a list or a graph over one Planning read model. Planning MCP tools use
spaces and work items; a Kanban card is one view of a work item.

The exact shapes of every call are in
[the connection contract](../connection-contract.md). Launching an agent from a
card is in [Launching agents from a card](launching-agents.md).

Open the current view above the work to switch between **Kanban**, **List**
and **Graph**. Use **Saved views** to save or reopen a view in this space.
Scroll horizontally on the board to reach more columns. To change a task's
state, drag its card into the destination column. Press **Escape** before
releasing to cancel.

On a board or list, choose **Sort**, then **Priority** and **Highest first**
to see urgent tasks first within each group. Use **Grouping** to compare
projects in separate groups. To see just one project, open **Filters**,
select the project and choose **Apply**. The panel also lets you restrict
the period by when tasks were created or closed.

Choose **New task** to create a task in the selected space. To create a
different kind of item, change its type in the form.

Choose **Keyboard shortcuts** above **Settings** in navigation. On a narrow
screen open **Sections** first. You can also focus a task and press **?**.
In a work view, search the guide by action or key. Elsewhere it lists
the available workspace shortcuts. On a task, arrow keys move focus
and **Enter** opens the focused task.
In a writable space, **N** on a task opens the create dialog. On the Russian
keyboard layout the same physical key is **Т**. Text fields keep those keys.

## Columns, goals and stages

One column per state of the space's workflow. A new space gets one for each of
the eight categories: Triage, Deferred, Ready, Dev, Review, Done, Blocked and
Cancelled. Beside them the workflow keeps a service state where an accepted open
goal or stage stands; no listing shows it and no input names it. Done is for finished work;
Cancelled is for work closed as not needed, duplicated or superseded, and needs
a closing summary that says why but no ticked checklist.

A work item is a task, a bug or an improvement, which an agent takes, holds and
finishes, or a **goal** or a **stage**, which holds other work and is never claimed
itself. A goal stands under no parent; a stage stands under a goal or another stage,
at any depth, so which of the two it is follows from whether it has a parent: a goal
created with a parent is a stage, and a stage created without one is refused. Only an
open goal or stage can be a parent: filing work under a task or under closed work is
refused, and so is moving an item under itself or anything under it. An accepted open
goal or stage stands in no state of its own: it shows what it derives from the work
under it, Not started, In progress or Awaiting confirmation. The exact rules are in
[the connection contract](../connection-contract.md#the-work-model).

**The board reads by goal.** On the board, open **Kanban** and choose
**By goal** under **Grouping**. Each goal is a lane
headed by its reference, title, open and closed counts and a fold, and holds all the
work under it, through its stages at any depth. A goal is its lane's heading, not a card
in it. A stage heads no lane: it is work of its goal's lane, a card there while it stands
in a column. Lanes with open work come first, and the work under no parent comes last,
in a lane of its own.
A lane with nothing open starts folded, and the board remembers the lanes you fold or
unfold, per space, in the browser. A lane's Chain action narrows the board to the
chain of the goal or stage heading it, and the chain stays when you switch to List or
Graph. The chain chip removes that restriction in the current view.

**Returning from a chain graph.** When **Show on graph** replaces a view in
this tab, the return button above the graph names that view. For example,
**Restore filter · Kanban** brings back the board, its original filter and
grouping, and the position of its columns. If you started from a list of a
goal’s contents and opened the graph with discoveries, returning restores
that contents list. The graph of the full space keeps its own zoom and
position even when you visited the chain from a list or board. The return
button remains available when the chain has no matches. Leaving the chain
with its chip keeps the current graph and filter. A direct link or reload
has no earlier view to return to.

## What keeps a card honest

What makes a card honest about its own progress:

- **A checklist with stable ids.** Agents claim a step with
  `claim_work_item_checklist_item` and complete it by id in the
  `checklist_ticks` of `apply_work_item_changes`. No invented percentages, and
  two agents splitting a work item each hold their own step.
  A comment accepts an optional `checklist_item_id`: the saved comment
  keeps a quote of that step even after it is renamed or removed.
- **Typed refs** — memory entry ids and urls — attached in the `refs` of
  `apply_work_item_changes`, so the next agent reads pointers instead of doing
  archaeology. An agent's own session needs no ref: Valkama records the
  confirmed session behind every write, and the `sessions` part of
  `get_work_item` lists those sessions.
- **Commits.** Valkama attaches each commit an agent's session makes to the
  task it holds; the `commits` group of `apply_work_item_changes` attaches or
  moves one by hand, as a registered project and a hash. The card lists them
  as its `commits`, and `GET /api/commit?repository=<id>&hash=<hash>` shows
  one from its project's repository. A commit is not a ref: `refs` refuses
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

From a writable board or list, choose **Bulk edit tasks…**.

- On the board, check the cards you want to change. **Open on screen**
  selects eligible open cards currently in view. **Open matches** includes open
  tasks in folded columns and beyond the screen. Closed tasks are left out;
  **Closed ones too** appears when the filter matches any and adds them. Check the selection count in the
  bottom bar before choosing an action. Changing the board filter clears
  the selection.
- In the list, check individual tasks or Shift-click two rows to select a
  range. Searching keeps your selection and shows how many selected tasks
  are hidden. **Select only open shown** replaces the selection with the
  open tasks among the displayed rows. **Replace with open matches** selects
  every open local match and drops selections outside the filter. **Replace
  with all matches, closed too** adds the closed ones.

Choose what to change: labels to add, labels to remove, a priority, or all
of them in one pass. The preview says how many tasks each part changes and
shows the old and new values of each task.
The Apply count excludes tasks already at those values.
You can pause after the current task. Continue in the same dialog to apply
the remaining changes. Each row has its own revision and result. If it changed meanwhile, read the current version and decide whether
to apply that row again. A label that would also accept the task is refused.

**Undo all** returns the whole pass at once. It stands in the results and,
after you close the window or reload the page, in a strip under the board or
list for 24 hours or until your next bulk edit. The pass is remembered in the
browser where you made it. Undo returns only what the pass changed: a priority
someone changed later stays, and so do later edits of other fields. The window
lists each task it left and why.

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

## Opening a turn result

Open **Needs my answer** and select **New**. Select a result's
name to read the conversation in Valkama when available. Use the separate
client action to open it externally. Both leave the result unread.
Select **Show older results** to continue through the list.

Select **Mark as read** to remove that turn from the list in both the
browser and desktop. A later turn from the same session appears again.
Reading or marking a result leaves the question waiting until someone answers it.
Only questions contribute to the navigation badge.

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

A claim also says whether anyone is still behind it. When the client proves its
session, the claim is a lease on that session: `live` while the session is
active and has shown a sign of life — a hook event or a Valkama write — in the
lease term of the item's space, `lease_quiet_days` (3 days unless the owner
changed it), `stale` once it ended or went quiet, and `unconfirmed` when no
session was proved, which is also how every older claim and every claim made in
the browser reads. An `unconfirmed` claim lapses after that many days without an event
on the item, the owner's own included. An open question to the owner on the item
stops both counts. Another session needs `force` to take a live claim, even when
it signs with the same author. So does a subagent, to take the whole task its own
session holds: a worker that was handed one step claims that step, and the session
keeps the task. A stale claim is released by whoever meets it
next, or by the
[planning sweep](../connection-contract.md#the-planning-sweep) a running server
repeats every ten minutes, and taking it over needs no `force`; the history
shows the expiry as a `released` event by `valkama`, and the claimed steps of
that session go with it. A checklist step's claim lapses with its session the
same way. When a subagent stops, the step it held may be taken, ticked or released
without `force`; if the agent is continued, it claims the step again. The board marks stale claims, and the inspector shows the lease
and when it expires. The exact rules are in
[the connection contract](../connection-contract.md#claims-are-leases).

## Discussion and outcomes

The inspector keeps editable descriptions and a shared discussion. A comment can
target a checklist step, and a reply stands under the comment, report or question
it answers, one level deep. The discussion shows every thread. For earlier
decisions and changes of decision, open History on the card. Agents can read
[threads](../connection-contract.md#threads) with `get_work_item`. Work
reports show in the discussion with “What was done / Why / What comes next”: an
agent's closing summary is one, and in the card any of them can be selected as
the task outcome. Closing a task
that has no outcome asks a person for one: what was done and what comes next. System
and execution history have filters, date groups and expandable details. Their
search covers the records loaded for that task.

## Reading a session

Open the conversation from Work, the Agents tab of a card or a session link.
Use the search field under Work to find a task or session even in a collapsed
group. Escape clears the search and restores the previous groups.
Select a holder's name or session ID to read the conversation in Valkama.
Use the separate launch button to open the client where available. Verified
IDs in the participants and subscribers rows also lead to their conversations.
In a question, **Conversation actions** offers **Preview conversation** so you
can check a message without leaving your answer. Selecting a session link again
returns to that session. Selecting an existing tab resumes its current branch.

The activity beside a session describes its own turn. An open client or a
claim alone gives no indication that a request is running. A request for your
permission, your answer or for a reason the client did not name also says how
long ago the client reported it. A child can keep
working while its parent awaits permission. A fresh tool call in the open
conversation can narrow the action to reading a file or running a command.
The activity label omits arguments and stays still with reduced motion.

In a discussion, an agent's name links to the session that wrote that comment,
question or answer when the local store can prove the author. An answer can
come from a different session. A person's name and an unverified name stay
plain text. The session a question is about does not identify its author.

When a session has a readable journal, the link opens the conversation
directly. The header offers the actions available for that session. In a
browser, **Copy the command** puts the command on the clipboard. You can
open **Session details** from a session link to check the full identifier
and return to the same conversation.

The viewer formats Markdown in messages and keeps tool output as text.
It opens at the latest messages in a Claude Code or Codex journal. Scroll
up to load earlier entries. An active session receives updates while you
read. **Go to latest** returns to the end, even in a finished conversation.
A group of calls shows the number of calls and the tool names. Expand the
group, then an individual call to read its input or output. Errors and
pending calls stay visible outside the group. **Copy tool input** and
**Copy tool output** copy the corresponding text. Opening the transcript
never resumes the client or runs the commands in it.

Expand **Subagents** to see the sessions below the current one. Select a
child to read its conversation in the same pane. Choose **Back to parent
conversation** to return to the message you were reading, or select an
earlier conversation in the path above the messages.

On a goal or stage, **Agents** counts each agent once across the tree.
Expand the group for subtasks to find additional conversations. A main
agent and its subagent can share a session.

Open **Analytics** on the card for time, cost and new tokens. A goal's
totals include cancelled work. The summary shows how excluding it changes
agent time and new tokens. Expand **Usage breakdown** for individual items
or **Agent shares including subtasks** for each agent's contribution.
**Whole session** can include work outside the goal. **Open in Analytics**
shows the goal's timeline. The separate report link says when it covers
only the goal itself.

The holder of an open item says when its session last gave a sign and with which
tool, such as «last signal 2 min ago · Bash». The card asks again every ten seconds
while it is on show. After fifteen minutes of silence, two hours for a subagent,
«no activity seen» stands before the time.

The **Agents** tab groups subagents by their parent session. The last signal
shows when Valkama saw a sign of work. An agent may have stopped without
reporting an end. For visible agents with an active session record, the tab can
show up to three recent tool names and their descriptions. You can also
see the latest call in an expanded **Subagents** list while both sessions
are active. When either session ends, the last call already shown stays
until the list closes. Opening a finished branch does not fetch another
preview. Previews are on by
default. Turn off **Settings → General → Subagent tool activity** in each
browser or desktop app where you want to stop automatic tool previews.

Missing files, unverified session identities and files outside the allowed
roots can make a transcript unavailable. Individual records can be skipped
or shortened. A transcript can contain credentials, local file names and
private answers. Review what is on screen before sharing it.
See [local HTTP security](http-security.md#session-transcripts).

## Questions and decisions

Questions and decisions live in the task's discussion and a shared inbox. Agents
create typed requests; the owner answers, in their own words if they prefer, or
declines the exact request, and can change an answer while the task is open.
Expired requests stop accepting answers, and sending an answer does not
automatically resume an execution.

Use `create_work_item_request` for a question or decision that needs an explicit
answer. Each request has 1–12 named fields: text, one choice, multiple choices or
a boolean. Optional execution and session bindings must belong to the task.
`get_work_item_request` and `list_work_item_requests` expose the current status;
`answer_work_item_request` and `expire_work_item_request` require that
request's `expected_revision`; a person declines a request in the card. A terminal
task, ended execution or elapsed deadline closes the pending request. An option
can explain itself in a `description` and be `recommended`. A field with options
is answered with an option or the person's own variant, and may carry a comment;
a note comments on the whole question and does not answer a required field. While
the task is open, a given answer can be changed, in the card or with
`answer_work_item_request` and `change: true`, and the answers it replaced are
kept ([details](../connection-contract.md#questions-and-decisions)). Answers are
stored separately from comments and do not change the task's workflow.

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
nobody sets it: urgent work first, then work already started, then work whose
goal or stage is under way, then by priority, then the older. Dropping a card in
another column moves it to that state, and the move is announced to a screen
reader; a drop within its own column changes nothing. Agents see the same order:
`claim_ready_work_item` takes the first workable task of one space's queue, the
space it names, else that of the goal or stage it names in `within`, else the
space whose project root holds the agent session's folder; `within`, `label` and
`project` narrow that queue without reordering it. `list_work_items` lists each
state in the same order, a row the queue would give carries its place there as
`queue_order`, and a `rank` sent to place an item is refused. A task that nobody
holds and that already has an outcome keeps its place and says «Has an outcome»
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

Open a complete text patch to mark it as reviewed. This browser saves the
card, space and commit identities and a digest for each file. The text and
paths stay out of that record. A new revision of a file starts unmarked.
A different attached commit set, incomplete review or stale check can show
a warning in the review request. The marks do not approve the work. A
partial listing or binary patch cannot establish complete review.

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

В представлении с фильтром «Ждёт разбора» откройте карточку, затем нажмите «Оставить в Triage» (или имя состояния вашего процесса). До подтверждения сервером остаётся открытой текущая карточка. После отметки открывается следующая подходящая, после последней — само представление. Enter нажимает кнопку в фокусе. При отказе причина появится рядом с ней. Отметка общая для пространства, новый комментарий возвращает задачу в очередь разбора.

«Вид → Сортировка → Время в состоянии» ставит в начало открытые задачи, которые дольше других находятся в одном состоянии. На плитке и в карточке этот срок указан отдельно от возраста последней записи о работе: комментария, перехода, решения или другого события истории. Подключение сессии, фоновое чтение и отметка разбора срок не меняют. У открытых целей и этапов, состояние которых рассчитывается по детям, показывается только последняя запись.

Если открыть задачу из списка, стрелки в карточке ведут по исходной выборке. Рядом указана позиция. Карточка, которая перестала подходить по фильтру, выпадает из последовательности. Кнопка «Назад» возвращает к связанной карточке, из которой вы перешли. Закрытие возвращает в список к исходной строке или к соседней, если текущая исчезла. У автора комментария, ответа и вопроса ссылка на сессию доступна, когда Valkama знает её полный идентификатор.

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

«Краткое задание» в обзоре карточки собирает номер, ссылку и невыполненные условия в редактируемый текст. Следующий шаг берётся из выбранного отчёта, только если история и время обновления подтверждают его актуальность. Перед копированием можно убрать лишнее. Комментарии и ответы в задание не подставляются, получатель ничего не получает автоматически.

## Reading changes in a space

Open **Needs my answer**, choose a local space in its menu and select **New**, then
**Changes in the spaces**.
The first visit lets you choose the starting point. The next visit shows new
questions, decisions and attached commits. Select a reference to open its card.
Only **Mark as read** advances the position. Two events in the same second
remain distinct. Each browser profile keeps its own position per space and
filter. Clearing browser storage clears these positions.
