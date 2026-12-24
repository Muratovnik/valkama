/**
 * A goal's work as a reader meets it: finished out of the order it was filed in, one task under
 * way, the rest waiting in turn, a stage of its own, and four findings filed under no goal, one of
 * them found in another. The same goal is served from two cards: its own, and one of its tasks'.
 */
import { chainResponse } from '../../fixtures/chain.ts'
import { workItem, workItemRef } from '../planningFixtures.ts'
import type { Served } from '../servedContracts.ts'

const id = (number: number) =>
  number === workItem.number
    ? workItem.work_item_id
    : `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const ref = (number: number) => `MAIN-${number}`

const STATES = {
  done: { key: 'done', name: 'Done', category: 'completed', is_terminal: true },
  dev: { key: 'dev', name: 'Development', category: 'active', is_terminal: false },
  ready: { key: 'ready', name: 'Ready', category: 'ready', is_terminal: false },
  triage: { key: 'triage', name: 'Triage', category: 'triage', is_terminal: false },
} as const

type Standing = { closed: string } | { state: 'dev' | 'ready' | 'triage' } | { stage: true }

function member(number: number, parent: number | null, title: string, standing: Standing) {
  const closed = 'closed' in standing ? standing.closed : null
  const stage = 'stage' in standing
  const open = 'state' in standing ? STATES[standing.state] : STATES.done
  return {
    work_item_id: id(number),
    reference: ref(number),
    title,
    kind: stage ? 'stage' : 'task',
    state: stage ? null : open,
    open: closed === null,
    container_state: stage ? 'in_progress' : null,
    claim_ref: '',
    claim_state: null,
    parent_reference: parent === null ? null : ref(parent),
    created_at: '2026-10-19T10:00:00Z',
    closed_at: closed,
    workable: 'state' in standing && standing.state === 'ready',
    queue_order: null,
  }
}

type Member = ReturnType<typeof member>

/** The work of goal `goal`, its third finished task being `third`, in the order a read lists it. */
function work(goal: number, third: number): Member[] {
  return [
    member(706, goal, 'Remove the old report', { state: 'ready' }),
    member(707, goal, 'Tell the readers of the reports', { state: 'ready' }),
    member(705, goal, 'Move the monthly report', { state: 'dev' }),
    member(710, goal, 'Check the reports', { stage: true }),
    member(711, 710, 'Compare the totals', { closed: '2026-10-24T10:00:00Z' }),
    member(712, 710, 'Compare the charts', { state: 'triage' }),
    member(701, goal, 'Write the reader of the format', { closed: '2026-10-22T10:00:00Z' }),
    member(702, goal, 'Describe the new format', { closed: '2026-10-20T10:00:00Z' }),
    member(third, goal, 'Move the weekly report', { closed: '2026-10-23T10:00:00Z' }),
  ]
}

/** What the work led to, filed under no goal. */
const FOUND: Member[] = [
  member(801, null, 'The reader drops an empty row', { closed: '2026-10-25T10:00:00Z' }),
  member(802, null, 'The format does not name the time zone', { state: 'triage' }),
  member(803, null, 'The weekly report repeats its heading', { state: 'ready' }),
  member(804, null, 'An empty row has no test', { state: 'triage' }),
]

/** An edge as the read answers it: each names its source and where that stands. */
function edge(members: readonly Member[], from: number, to: number, kind: string) {
  const source = members.find((one) => one.reference === ref(from))
  if (!source) throw new Error(`no ${ref(from)} among the members`)
  return {
    from: id(from),
    to: id(to),
    kind,
    reference: source.reference,
    state_name: source.state?.name ?? null,
    state_category: source.state?.category ?? null,
    is_terminal: !source.open,
    state_unavailable: null,
  }
}

function answer(
  root: Record<string, unknown>,
  scope: 'chain' | 'tree',
  members: Member[],
  edges: object[],
) {
  const closed = members.filter((one) => !one.open).length
  const states = members.flatMap((one) => (one.state ? [one.state.category] : []))
  return {
    root,
    scope,
    total: members.length,
    closed,
    open: members.length - closed,
    workable: members.filter((one) => one.workable).length,
    by_category: Object.fromEntries(
      [...new Set(states)].map((name) => [name, states.filter((one) => one === name).length]),
    ),
    by_container_state: { in_progress: members.filter((one) => one.kind === 'stage').length },
    by_project: [],
    origins: [],
    series: [],
    recent: { days: 7, created: 0, closed: 0, trend: 'steady' },
    members,
    edges,
  }
}

const GOAL_TITLE = 'Move the reports to the new format'
/** The goal the task's card stands under, and the goal over that one's stage. */
const PARENT = 700

function goalAnswers(goal: number, third: number) {
  const tree = work(goal, third)
  const all = [...tree, ...FOUND]
  const root = {
    work_item_id: id(goal),
    reference: ref(goal),
    title: GOAL_TITLE,
    kind: 'goal',
    has_children: true,
    totals: { chain: all.length, tree: tree.length },
    above: [] as object[],
  }
  const blocks = [edge(all, 705, 706, 'blocks'), edge(all, 706, 707, 'blocks')]
  return {
    tree: answer(root, 'tree', tree, blocks),
    chain: answer(root, 'chain', all, [
      ...blocks,
      edge(all, 801, 701, 'discovered-from'),
      edge(all, 802, 702, 'discovered-from'),
      edge(all, 803, third, 'discovered-from'),
      edge(all, 804, 801, 'discovered-from'),
    ]),
  }
}

/** The suite's item as the goal itself: its contents, and the same with what they led to. */
export const planOfGoal = goalAnswers(workItem.number, 703)

/** The suite's item as the goal's third finished task: its own chain, and its goal's contents. */
export const planOfTask = {
  parent: { id: id(PARENT), reference: ref(PARENT), tree: goalAnswers(PARENT, 264).tree },
  chain: answer(
    {
      work_item_id: id(264),
      reference: workItemRef.reference,
      title: 'Move the weekly report',
      kind: 'task',
      has_children: false,
      totals: { chain: 1, tree: 0 },
      above: [
        {
          work_item_id: id(PARENT),
          reference: ref(PARENT),
          title: GOAL_TITLE,
          kind: 'goal',
          state: null,
          container_state: 'in_progress',
          open: true,
        },
      ],
    },
    'chain',
    [FOUND[2]],
    [edge(FOUND, 803, 264, 'discovered-from')],
  ),
}

const CHAIN = '/api/planning/work-item/chain'
export const served: Served[] = [
  {
    name: 'served/planChain.ts planOfGoal chain',
    url: `${CHAIN}?id=${id(264)}&scope=chain`,
    body: chainResponse(planOfGoal.chain as never),
  },
  {
    name: 'served/planChain.ts planOfGoal tree',
    url: `${CHAIN}?id=${id(264)}&scope=tree`,
    body: chainResponse(planOfGoal.tree as never),
  },
  {
    name: 'served/planChain.ts planOfTask chain',
    url: `${CHAIN}?id=${id(264)}&scope=chain`,
    body: chainResponse(planOfTask.chain as never),
  },
  {
    name: 'served/planChain.ts planOfTask parent',
    url: `${CHAIN}?id=${id(PARENT)}&scope=tree`,
    body: chainResponse(planOfTask.parent.tree as never),
  },
]
