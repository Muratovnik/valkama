# Triage review

A triage review decides what waits in triage in one space: findings filed
outside accepted goals, goals nobody has accepted, and tasks waiting inside
accepted goals. The owner starts one, when a line among their questions says it
is time or at any moment. Run it as an item of its own, `Triage review: <space>`,
filed with `acceptance: "assignment"`: the owner asking for the review is that
word. It is done when `triage_stack: "unseen"` lists nothing in the space; give
its counts in the closing summary.

## What waits

`list_work_items` with `space` and `triage_stack: "unseen"` lists what waits and
no review has marked, oldest first; `"seen"` lists what an earlier review left
as it was. A list row does not show the mark itself: `get_work_item`, or the
list with `verbose`, says when a review marked the item and who. An item stops
waiting when it is accepted, deferred, cancelled, merged, moved under a goal
nobody has accepted yet, or given a question for the owner, until the answer. A
mark is cleared by a new comment, a merge into the item, a question for the
owner, a move, or a change of state; an item that still waits is listed unseen
again.

## Steps

1. An item back with its doubtful-repeat decision answered: merge it or keep it
   as the answer says.
2. Give each item a topic label and a priority.
3. Findings that share a cause or a fix are one change, not a group. Merge
   obvious repeats, the same defect in the same place: the same screen, command
   or code path. The same steps failing in another environment (another OS,
   device or browser) are the same place, so they are an obvious repeat. Copy
   the evidence the survivor lacks as comments in one `apply_work_item_changes`
   call, then `merge_work_items` with up to 20 items. The merge clears the
   survivor's mark: if the review leaves the survivor as it is, mark it
   `triage_seen` in a later call. The survivor may be open work accepted
   already, outside the stack, which `search_work_items` finds: it takes no
   mark, and [capacity](#capacity-for-accepted-work) says when it starts
   blocking a goal.
4. A repeat you are not sure of, such as the same symptom in another place or
   two defects one fix would end, is a `decision` on the newer item, the later
   by `created_at`, then by number. Its choice field, `answer`, offers `merge`
   into the older one and `keep`, with your recommendation. Mark the older item
   as step 7 says when the review leaves it; the newer one, its question open,
   joins no group until the question comes back. When it comes back answered,
   act on the answer as step 1 says.
5. Group by topic: a topic is an outcome one goal finishes, not an area or a
   component, as "Never group work by area" in [the work model](work-model.md)
   says. A group is 2 to 20 tasks without a parent that one goal would finish;
   a finding of priority high or urgent that none shares a topic with is a
   group of one. A finding of another kind, such as an improvement, joins a
   group only when the goal's outcome needs it; otherwise mark it as step 7
   says. File the goal with `create_work_item`: `kind: "goal"`, a title that
   names the subject and not what to do with it (`Findings on the old fork`, not
   `Drop the findings on the old fork`), a description of what the group
   achieves, its conditions as `checklist`, and `group` with `items`, your
   `answer` and `why`. The owner reads the title beside the button that approves
   your answer, and a title that is itself an order leaves it unclear which of
   the two the button carries out. Answer `do`, `later` with
   `until`, or `drop` for work that is no longer needed. The tasks move under
   the goal at once; the answer is carried out, or waits for the owner as one
   question, as `waits_for_owner` says.
6. A goal waiting in triage: accept it with a transition to ready, put it off
   with `defer`, cancel it when no work is left under it, or leave it. A task
   waiting inside an accepted goal: accept it with a transition to ready when
   the goal's conditions need it, otherwise take it out with `move_out`. The
   answer says when a step waits for the owner.
7. Mark every item you leave as it is with `triage_seen: true`, a comment on
   why in the same call when it helps the next review. Accept or cancel a
   single finding only as part of a group.
8. Close the review item when `triage_stack: "unseen"` lists nothing, even
   while answers wait: the questions of groups and decisions stay on their own
   items. Its summary gives merged, groups and their answers, decisions asked,
   goals blocked for capacity, marked.

## Large stacks

Start with `valkama triage export --space KEY`. It prints the entire unseen
stack as UTF-8 JSON Lines, in the same order as `list_work_items`. Save it once
as the inventory. Use `reference` as the key. It gives the same `priority`,
`labels`, `projects`, `source`, `parent` and `links` as the tools.
`parent_title` and `parent_source` identify the existing home, and
`description_chars` tells you whether the excerpt was cut. Open the full
card only where the excerpt or link evidence leaves a decision open.

Collect repeated issues for review using `duplicates` links and the ranked
`similar` hints, which also include open work outside the stack. Give one
reviewer all candidates for a repeat when possible. Read the cards to check
the cause and place before proposing a merge. A match by words is only a
lead. A chain of suggestions can contain separate defects. For uncertain
repeats, use step 4, even if the candidates came out next to one another.

Divide the remaining inventory by accepted work and intended outcome. An
explicit task in an accepted plan takes precedence over current parentage,
which takes precedence over a new group. Use `source`, the parent and links
to find evidence, and read the accepted goal or stage's description and
conditions and the plan's source when needed. A project, label or similar
title helps find the place to read. A move needs a condition or plan unit that
requires the work. If two homes still seem plausible, leave the item out of a
new group while you settle its home. Use `check_home` to carry the suggested
home, the evidence for it and what someone must verify before moving the item.

Use the same proposal fields for every batch:

| Field | What to provide |
|---|---|
| `reference`, `revision` | The inventory item and the revision reviewed |
| `priority`, `labels` | The proposed values, using the tool's field names; not for `merge` |
| `action` | `merge`, `decide_repeat`, `move_under_goal`, `check_home`, `keep_parent`, `move_out`, `group`, `review_goal` or `mark_seen` |
| `target` | The survivor, older repeat, accepted goal or stage, or proposed group key, where the action needs one |
| `answer` | For `group`: the group's `do`, `later` or `drop` |
| `points` | For a `drop` of an item with two or more `points` in the inventory: one answer for each, in their order. An item with a point nobody checked is not dropped |
| `why` | Evidence for the action. For a move, cite the plan unit or the accepting goal's condition |

Use a unique group key across batches and write the intended outcome and
conditions once for that key. Save the proposals as JSON Lines and, before writing,
run `valkama triage check --space KEY FILE`. Settle its `invalid`, `no_proposal` and
`unanswered` rows first. A `write` row gives the `update` and `expected_revision` to
send as they are. For a `changed` row re-read the card: a later decision there
stands, so correct the proposal and its `revision`, not the card, unless your own
write moved it; an empty `differs` leaves only the `action` to do. Re-read the
target of a proposed move.
`move_under_goal` uses `apply_work_item_changes` with `update.parent`, subject
to the existing rules for writes into accepted goals and stages.

After a batch of writes run the same check: what it still prints did not arrive, a
member of a new group without its label among it, and `waits` rows wait for the
owner. The review is written when it exits 0. Finish with the unseen-stack check
in step 8.

## Capacity for accepted work

Open work with `acceptance` set, whose cause came back after `acceptance.at` in
two independent tasks, blocks the goal that pays for it. Apply this whenever
you record such a repeat: when step 3 merges a finding into that work, or when
you add evidence to it as a comment, as
[the work model](work-model.md#a-finding-is-a-task-of-its-own) says. The
accepted work's `comments` and `links` parts hold what to count.

- **A repeat** is a finding that is the same change as the accepted work: one
  cause, fix or mechanical rule, as step 3 judges it or a step 4 decision
  answers `merge`. Count only repeats met after `acceptance.at`, each by the
  task it was met on: a merged finding by the `discovered-from` link it
  brought, a comment by the task it names.
- **Independent tasks** are two different tasks, neither of them the accepted
  work. Repeats met on one task, or on a task and a part split off it, count
  once.
- **The goal that pays** is the goal over both tasks. Link the accepted work
  `blocks` to it, in the `links` group on the accepted work with the goal as
  `other`. The goal's `waits_for` then names that work, and the queue gives no
  task under the goal until the work closes (`ancestor_waits` in `withheld`);
  work already held there goes on. The accepted work is the goal's first work
  from then: whoever comes for its next task finds it in `waits_for` and takes
  it with `claim_work_item`.
- When no one goal stands over both tasks, or the accepted work stands under
  that goal and would wait for itself, ask the owner what it blocks, as a
  `decision` on the accepted work.

## What the owner's answer does

The notice of the answer, and `decided` on the question when you read it, say what
became of your proposal:

- `The owner approved the proposal: cancel 6 items as not to be done.` It is done.
  Do not ask again what it means or whether to go on; do what follows from it.
- `The owner approved the proposal with a change: put off 2 of 3 items until
  2027-03-01, not until 2027-02-01; left out, back to triage: MAIN-14.` The same, with
  the owner's date and without the items left out.
- `The owner decided otherwise: the proposal was to put off 3 items until 2027-02-01,
  the owner chose to take on 3 items.` Carry the owner's choice out as given. Never
  put off, cancel or move the items back on your own because you proposed it; when
  new facts speak against the choice, ask with those facts.

Told of the answer, you complete a task it moved without a comment first. To cancel
or merge one, first write why as a comment on it; anything else the owner does on the
task stops the close too.

`do` accepts the goal and every task left ticked. `later` puts the goal off with
the tasks under it until the date or the item. `drop` cancels the ticked tasks
and the goal; when accepted work stands under the goal, the owner confirms its
cancel list first. A task the owner unticks leaves the goal for triage and waits
for the next review; it is not cancelled. A `do` or `later` that finds none of
its ticked tasks still under the goal changes nothing, and the goal waits in
triage for the next review.

Expiring the question, which only your session can do, withdraws the group: the
tasks still in triage leave the goal for triage, unmarked, and the goal is
cancelled, unless work a person accepted stands under it: then it stays in
triage with that work for the next review. A person who accepts, puts off or
cancels the goal before answering decides the group that way, and the question
ends.
