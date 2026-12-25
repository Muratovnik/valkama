# The work model

How work is cut into items and handed to agents. Read it before filing several
items, splitting or grouping work, or delegating items to other agents. The
sources at the end are the ones each rule draws on.

## An item is one change

An item is a change that can be integrated and reverted on its own — usually
one branch or one pull request — and is small enough to finish in hours to a
couple of days. It closes on a "done when" a test can check, run by a verify
command written in the item, so whoever closes it can show the result rather
than assert it. Work that cannot finish within a few days is more than one
change: split it into items that each integrate on their own, under a goal
or stage when they share one [DORA, Devin].

## A finding is a task of its own

A finding — a failing check, a review remark, a defect or a hindrance seen in
passing — that is not a step of the item at hand is a task of its own, filed
without a parent in triage with a topic label and `discovered-from` the item it
was found on. Evidence of a finding already open is a comment on it that names
the task it was met on; on accepted work,
[capacity](triage.md#capacity-for-accepted-work) says when it starts blocking a
goal.

Findings that share a cause, a fix or one mechanical rule are one item, kept as
its steps or its links. When the same change was filed twice, merge the extras
into one survivor with `merge_work_items`, or close them as duplicates of it.
A triage review gathers findings of one topic under a proposed goal; see
[the triage procedure](triage.md).

Never group work by area or by a set of files alone. "Everything in the parser"
or "all the UI bugs" is a list that has no single "done": it cannot be
integrated, reverted or closed as one change. Group by what can be finished
independently [Shape Up].

## The brief lives in the item

What an agent needs to do the work is on the item: the description (goal,
context, constraints), the checklist, the "done when" and its verify command.
A plan kept in the repository is fine; the item points at it with `source`
instead of copying it. Do not keep a second tracker beside Valkama — a folder
of task or packet files that says what the items already say drifts from them
[Codex, ExecPlans, Devin].

## One agent, several items

Give one agent several items only when:

- they are really one change — then merge them first and give it one item;
- they are a mechanical sweep under one rule, where fixing the first teaches
  how to fix the rest [GitHub];
- they are sequential edits of the same files that need one context, where
  two agents would overwrite each other [Claude Code teams].

Never give one session unrelated items: the context of the first weighs on
every later one and the results get worse [Claude Code, Codex].

## Handing out work

Before launching workers, check each task you hand out:

- the answer that filed, grouped or accepted it has no `waits_for_owner`. While the
  owner has not answered, every claim under that goal is refused, `force` or not;
- its card's `withheld` is empty, or holds only what your own claim put there
  (`not_ready`, `held`) or `queue_off`, which stops the queue and not a claim by
  number. Any other reason, such as `question`, `waits` or one that begins with
  `ancestor_`, means it is not to be started: launch nobody for it.

In Claude Code with Valkama's hooks, a launch whose task your session could not claim is
refused with the reason. Name the tasks in the prompt on a line of their own,
`Valkama: MAIN-1, MAIN-2`, or `Valkama: none` when the worker takes none, takes one over
with `force` or takes only a step of a task another session holds. Without the line the
hook reads the numbers the packet seems to hand over, and may take a reference for a task.

A worker launched all the same reads its whole brief before it learns of the refusal.
So the packet begins with the claim, before the brief, the item's text or any code,
and says to stop and return the refusal if there is one. The packet names one of two:

- **One step.** You keep the claim of the item. The worker's first call is
  `claim_work_item_checklist_item` with the `item_id` you give it, and it ticks that
  step when done. Its `claim_work_item` on your item is refused.
- **The whole task.** Leave the task unclaimed, or release it: the worker's first call
  is `claim_work_item`. If you keep holding it until the worker starts, the packet
  says so and tells the worker to send `force: true`, which the history records.

What the worker's change leaves undone goes on the item before its report. If somebody
has to act on it, the worker adds it with `checklist_add` as an open step of its task: a
line of the report is lost at the next compaction, an open step keeps the task from
closing. A limit accepted as it is stays a `Not covered:` line of the report. You tick
such a step with `evidence` naming the commit, the item or the reason that closes it;
taking it off needs `checklist_reason`.

When the worker stops, its unfinished step can be taken, ticked or released without
`force`. A worker you continue claims its step again first; a refusal names who has
it now.

## Who writes what

Workers write to their own item: the claim, the ticks, the refs and the
comments. The delegating agent files the new items a worker reports and closes
them, after triaging findings by cause, so that two reports of one cause become
one item and not two [Claude Code teams].

## Flow

Take work from the queue (`claim_ready_work_item`, or the list row whose
`queue_order` is 1) rather than by preference. Keep the work in
progress within what can be verified and merged: a change counts once it is
integrated, and every further open item adds coordination and delays the
feedback on the others [DORA, Claude Code teams].

## Goals and stages

A goal or stage is done when nothing under it is open, at any depth; completing
it before then is refused (`children`). When the last open item under it closes,
moves out or is deleted, it awaits confirmation: the write that did it answers
with `awaiting_confirmation`, the top-level session of the agent that wrote it
follows the goal or stage, and Valkama records the wait there, which wakes the
sessions working on it.

Confirming is completing it. Read its `confirmation` part: what was cancelled and
what moved out under it, each with its reason, and how many steps it has. Check
its steps, or its description when it has none, against what was done, tick
them, write the summary and complete it. When something is missing, file a task
under it instead: the goal or stage goes back to work.

When no live session works on it, or none has confirmed it a day after its wait
began, Valkama asks the owner, once in that wait. Only the owner answers:
`confirm` completes it with its steps ticked, `leave` leaves it to the next
session that takes work in the space, which hears it as words left for it. A
session that confirms it meanwhile ends the question.

Work that does not belong to its goal or stage leaves it with the reason
(`move_out`): it goes to the top level and to triage, keeps that it started,
and loses its claims and its basis; the goal or stage records the reason, and a
confirmer reads it. A goal or stage moved out takes its work along and becomes
a goal. An edit does not clear a parent (`[parent]`), so the reason is never
skipped. Moving an item under another goal or stage is an edit of `parent`, and
the one it left records `moved under` it. Accepted work does not move under a
goal or stage that is not accepted (`[parent]`): accept that one first, or move
the item out. Work in triage moved under goals and stages all accepted is
accepted with them, as if filed there.

A task that turns out to be several is converted into a goal or stage
(`convert`, `to: stage` under a parent, `to: goal` without one), and an
edit of its kind or a child filed under it is refused naming that word. It
keeps its number, text, discussion, history, links, questions, subscribers,
refs and steps with their ticks; a bug or improvement keeps its kind as a
label. A goal or stage is held by nobody, so a held task leaves its work at
hand in a new task under it: the same holder, every claimed step with its
claim, the steps `leftover.steps` names, started as it was and with its
projects, and each holder's top-level session follows the new goal or stage.
A goal or stage with nothing under it becomes a task again with `to: task`.
An agent does not convert an item while a question to the owner on it is open, and nobody
converts a goal or stage the owner has not said to start, put off or not: ask them.

A task of which only a part is to go elsewhere, later or to another holder,
splits that part off: `create_work_item` with `split_from` and the `steps` it
takes. To guard against a concurrent edit, pass the source task's revision as
`expected_revision`. If it has changed, the call creates no part and moves no
steps. Read the source again before choosing which steps to move.

The part stands beside the task under the same parent, accepted as the
task is, and its steps keep their ids and ticks. When the task enters review or
completes, its answer names where its steps went and which were taken off or
reworded (`conditions_changed`), so the close says what it stands for.

Work that is to wait is put off with `defer`, never by a move into a deferred
state: `until` names the day (`2026-12-01`, from 00:00 UTC), a time with its zone,
a count of new comments from 1 to 999 (`3 comments`, `1 comment`), a count and a
day or time joined by `or`, whichever comes first (`2026-12-01 or 3 comments`), or
the open item whose close it waits on, and `reason` says why, which the owner reads
when it comes back. The count takes every comment and reply written on the item
after it was put off, a person's or an agent's, yours included. It loses its claims, and the queue gives
none of it, nor of the work under a goal or stage put off; whoever holds work under
one keeps it and hears that it was put off and that it came back. When the day
comes, the count is reached (as the write of the comment that reaches it ends), or that
item completes, is cancelled or deleted, the work comes back by itself: accepted work
to ready on the acceptance it had, a goal or stage open again, and work never
accepted to triage. What it came back with stands in its `wait_outcomes` until somebody
takes it, and the claim that does says it in `left_outcomes`. An item merged away
passes the wait to the one it merged into, as it does a watch. The record's `comes_back` says beforehand
which it will be: `ready`, `triage` or `question`.

`then` decides whether the owner is asked first:

- **Leave it out** (`work`) when a fact ends the wait: a day, a release, another item.
  That holds when the owner put the work off until it, too: "come back to this when the
  vendor answers" is their decision already, and its coming carries it out. Asking them
  again asks for what they said.
- **Send `then: "ask"`** only when what the work waits for is the owner's word itself:
  "when the owner asks for it again", "when they come back to the mod". Then nothing but
  their answer says to do it.

To change it on work put off already, send `defer: {"then": "ask"}` alone: what you do
not name, the count of comments included, stands. What the owner chose you cannot
change, and their `later` to a question whether to do the work means `ask`.

When the owner is asked, the work stays put off with the question: do it, later or drop
it. Until they answer, you can neither claim it nor move it anywhere but cancelled
(`acceptance_question`): wait for the answer. A claim of work put off with `ask` before that
answers with `ask_owner_first`, the reason it waited for the owner: ask them before you do
anything, because your claim ended the wait and nobody else asks. If they say to wait, put
it off again with `then: "ask"`. A claim, or any move out of
deferred, ends the wait, and so does merging it into work that is not put off; a
comment sent in the same call as that claim, move or a new `defer` brings nothing
back.

### Putting work off until something happens

When a machine can tell that the wait is over, say it in `when`, beside the latest day in
`until`: whichever comes first brings the work back, saying what came.

```json
{"id": "MAIN-12", "defer": {"until": "2027-03-01", "reason": "needs the stable 27",
  "when": {"on": "package", "registry": "npm", "name": "electron-builder", "at_least": "27.0.0"}}}
```

`when` takes `github`, `package`, `http`, `signal` and
[a script of your own](watches.md#waiting-for-a-script-of-your-own), with the fields of
[a watch](watches.md#setting-a-watch); for another item, a day or comments name them in
`until`. One of the first three is read as you set it, `deferred.when.checked` says what stands there, and no
limit of a session counts it. It also ends when what you wait for will never come or can no
longer be read, and the work then comes back with that reason instead of waiting for the
day. A new `until` without `when` takes the condition away; a new `when` replaces it. Choose
the day as the date to look yourself if nothing has come.

### A goal that waits for the owner's word

An accepted goal may still have to wait: the owner approved the plan and said not to
start it. A comment that says so is missed by the next session, so set it on the goal:

- When you put a plan or a goal before the owner, ask when to start as a separate
  field of your question, with two options: at once, or on my word. The questions
  Valkama asks about a goal have that field already.
- When they choose their word, or say in the conversation not to start yet, send
  `start: {"when": "word", "words": "<what they said>"}` on the goal or stage. It goes
  in the same call as the transition that accepts it, when you accept it on their word.
- While it stands, the queue gives nothing under the goal, and a claim, a step, a new
  task with `claim: true` and a move into an active state are refused
  (`start_on_word`), `force` or not. Work already held goes on. You may still file
  tasks there and prepare their descriptions and steps.
- Never work around the refusal: do not file a copy of the task elsewhere or do the work
  unclaimed. Moving it to another goal or out of this one is refused too, work you hold
  included. Tell the owner what waits for their word.
- Tidying goes on: cancel what is not to be done, merge duplicates. Merge a finding nobody
  accepted into the task that waits, not the other way round. When a merge into accepted work
  warns that the merged task waited for the word, leave what only that task asked for.
- When the owner says to start, send `start: {"when": "now", "words": "<what they
  said>"}`. Your own judgement that the time has come is not their word, and neither is
  another agent's. The owner can also start it in Valkama, and you hear it as the
  answer to a question.

The goal's `start_on_word` says since when it waits, `null` when it does not. The wait
ends by itself when the goal is closed, put off or moved out to triage, and stands again
when you take that goal back up or its put-off ends.

## Sources

Read on 2026-11-01.

- [DORA] DORA, "Capabilities: Working in small batches",
  <https://dora.dev/capabilities/working-in-small-batches/> — batches completed
  "in small increments of time, meaning hours to a couple days", as
  independent as possible, and "any batch of code that takes longer than a
  week to complete and check is too big".
- [Shape Up] Ryan Singer, *Shape Up*, chapter 12 "Map the Scopes",
  <https://basecamp.com/shapeup/3.3-chapter-12> — scopes are "integrated
  slices" that can be finished independently, organised by the structure of
  the project; "grab bags" such as "bugs" never get to be done.
- [GitHub] GitHub Docs, "About security campaigns",
  <https://docs.github.com/en/code-security/securing-your-organization/fixing-security-alerts-at-scale/about-security-campaigns>
  — a campaign groups closely related alerts so that developers build on what
  they learned fixing one to fix several more.
- [Claude Code] Claude Code docs, "Best practices for Claude Code",
  <https://code.claude.com/docs/en/best-practices> — `/clear` between unrelated
  tasks; a session that collected unrelated tasks keeps re-reading them.
- [Claude Code teams] Claude Code docs, "Orchestrate teams of Claude Code
  sessions", <https://code.claude.com/docs/en/agent-teams> — same-file edits
  and sequential work suit a single session; tasks are self-contained units
  with a clear deliverable; each teammate owns a different set of files; the
  lead creates tasks and teammates claim and complete them.
- [ExecPlans] OpenAI Cookbook, "Using PLANS.md for multi-hour problem solving",
  <https://github.com/openai/openai-cookbook/blob/main/articles/codex_exec_plans.md>
  — a plan is a self-contained living document from which the work can
  restart, with acceptance phrased as observable behaviour and exact test
  commands.
- [Codex] OpenAI, Codex "Best practices",
  <https://learn.chatgpt.com/guides/best-practices> — a prompt names the goal,
  context, constraints and "done when"; one chat per coherent unit of work.
- [Devin] Devin docs, "When to Use Devin",
  <https://docs.devin.ai/essential-guidelines/when-to-use-devin> — tasks with
  a clear start and end and explicit success criteria; break work longer than
  about three hours into smaller sessions.
