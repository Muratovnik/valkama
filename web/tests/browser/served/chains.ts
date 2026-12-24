/**
 * The chains the browser suite serves, built into this suite's space: a small one
 * that draws legibly, the card's large one renamed into the space, the unit
 * fixture's long one filed in it, and the space each of them is read beside.
 */
import { chainResponse, largeGoalChain } from '../../fixtures/chain.ts'
import { branchedChain, smallBranchedChain } from '../../fixtures/chainMap.ts'
import { longChainSpace } from '../../fixtures/chainSpace.ts'
import { planningReadModel, workItem, workItemRef } from '../planningFixtures.ts'
import { SPACE_READ, spaceModelWith } from '../servedAnswers.ts'
import type { SpaceModel } from '../servedAnswers.ts'
import type { Served } from '../servedContracts.ts'

const identity = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`

/** The large chain, renamed into this suite's space and rooted at its item. */
export function largeChainHere() {
  const chain = JSON.parse(
    JSON.stringify(largeGoalChain()).replaceAll('MAIN-384', 'MAIN-264'),
  ) as ReturnType<typeof largeGoalChain>
  return { ...chain, root: { ...chain.root, work_item_id: workItem.work_item_id } }
}

const [BACKLOG, DEV, DONE] = planningReadModel.workflow.states.map(
  ({ position: _position, ...state }) => state,
)

/**
 * A chain small enough to draw legibly: six children of MAIN-264, four of them
 * closed, and ten items discovered from them, filed under no goal.
 */
export function smallChain() {
  const brief = (number: number, state: typeof DEV, parent: string | null) => ({
    ...planningReadModel.work_items[1],
    work_item_id: identity(number),
    reference: `MAIN-${number}`,
    number,
    title: `Chain step ${number}`,
    state,
    claim_ref: state === DEV ? 'codex' : '',
    claim_state: state === DEV ? ('unconfirmed' as const) : null,
    parent_id: parent,
    open: !state.is_terminal,
    workable: state === BACKLOG,
    // The record says why the queue does not give an item exactly when it is not workable.
    withheld: state === BACKLOG ? [] : (['not_ready'] as const),
  })
  const children = [DONE, DONE, DONE, DONE, DEV, BACKLOG].map((state, index) =>
    brief(1001 + index, state, workItem.work_item_id),
  )
  const found = [DONE, DONE, DEV, DEV, BACKLOG, BACKLOG, BACKLOG, BACKLOG, DONE, BACKLOG].map(
    (state, index) => brief(1101 + index, state, null),
  )
  const items = [...children, ...found]
  const edges = [
    ...found.map((item, index) => ({
      from: item.work_item_id,
      to: children[index % children.length].work_item_id,
      kind: 'discovered-from' as const,
    })),
    { from: found[2].work_item_id, to: found[4].work_item_id, kind: 'blocks' as const },
  ]
  const closed = items.filter((item) => item.state.is_terminal).length
  const chain = {
    root: {
      work_item_id: workItem.work_item_id,
      reference: workItemRef.reference,
      title: workItem.title,
      kind: 'goal' as const,
      has_children: true,
      totals: { chain: items.length, tree: 6 },
      above: [],
    },
    scope: 'chain' as const,
    total: items.length,
    closed,
    open: items.length - closed,
    workable: items.filter((item) => item.workable).length,
    by_category: {},
    by_container_state: {},
    by_project: [],
    origins: [
      { parent_reference: workItemRef.reference, parent_title: null, count: 6, open: 2 },
      { parent_reference: null, parent_title: null, count: 10, open: 7 },
    ],
    series: [
      { day: '2026-10-01', created: 6, closed: 0, total: 6, closed_total: 0 },
      { day: '2026-10-20', created: 10, closed: 7, total: 16, closed_total: 7 },
    ],
    recent: { days: 7, created: 10, closed: 7, trend: 'growing' as const },
    members: items.map((item) => ({
      work_item_id: item.work_item_id,
      reference: item.reference,
      title: item.title,
      kind: item.kind,
      state: {
        key: item.state.key,
        name: item.state.name,
        category: item.state.category,
        is_terminal: item.state.is_terminal,
      },
      open: item.open,
      container_state: null,
      claim_ref: item.claim_ref,
      claim_state: item.claim_state,
      parent_reference: item.parent_id ? workItemRef.reference : null,
      created_at: '2026-10-01T10:00:00Z',
      closed_at: item.state.is_terminal ? '2026-10-20T10:00:00Z' : null,
      workable: item.workable,
      queue_order: null,
    })),
    edges,
  }
  return { chain, items, edges }
}

/** A long-chain item's reference here, clear of the numbers the space already uses. */
const reference = (number: number) => `MAIN-${10_000 + number}`

/**
 * The long chain of the unit fixture, as this suite's space carries it: rooted at
 * MAIN-264, its 609 members filed in the space, and the answer the chain endpoint
 * gives for them.
 */
export function longChainHere() {
  const { root, scope, source } = longChainSpace()
  const members = new Set(scope.members)
  const byId = new Map(source.nodes.map((node) => [node.work_item_id, node]))
  // The unit fixture numbers its ids the way this suite's fixtures do, so its
  // ids move to a range of their own, and its root becomes MAIN-264.
  const moved = (value: string) =>
    value === root.work_item_id
      ? workItem.work_item_id
      : value.replace('-4000-8000-', '-4000-9000-')
  const parentId = (parent: string | null) => (parent === null ? null : moved(parent))
  const parentReference = (parent: string | null) => {
    if (parent === null) return null
    if (parent === root.work_item_id) return workItemRef.reference
    const node = byId.get(parent)
    return node ? reference(node.number) : null
  }
  const nodes = source.nodes.filter((node) => members.has(node.work_item_id))
  const items = nodes.map((node) => ({
    ...planningReadModel.work_items[1],
    work_item_id: moved(node.work_item_id),
    reference: reference(node.number),
    number: 10_000 + node.number,
    title: node.title,
    kind: node.kind,
    state: node.state?.is_terminal ? DONE : BACKLOG,
    claim_ref: '',
    claim_state: null,
    parent_id: parentId(node.parent_id),
    open: !node.state?.is_terminal,
    workable: !node.state?.is_terminal,
    withheld: node.state?.is_terminal ? (['not_ready'] as const) : [],
  }))
  const edges = source.edges
    .filter((edge) => members.has(edge.from) && members.has(edge.to))
    .map((edge) => ({
      from: moved(edge.from),
      to: moved(edge.to),
      kind: edge.kind as 'blocks' | 'discovered-from',
    }))
  const closed = items.filter((item) => item.state.is_terminal).length
  const total = items.length
  const chain = {
    ...smallChain().chain,
    total,
    closed,
    open: total - closed,
    workable: items.filter((item) => item.workable).length,
    origins: [],
    series: [{ day: '2026-10-20', created: total, closed, total, closed_total: closed }],
    members: nodes.map((node, index) => ({
      work_item_id: items[index].work_item_id,
      reference: items[index].reference,
      title: node.title,
      kind: node.kind,
      state: {
        key: items[index].state.key,
        name: items[index].state.name,
        category: items[index].state.category,
        is_terminal: items[index].state.is_terminal,
      },
      open: items[index].open,
      container_state: null,
      claim_ref: '',
      claim_state: null,
      parent_reference: parentReference(node.parent_id),
      created_at: '2026-10-01T10:00:00Z',
      closed_at: node.state?.is_terminal ? '2026-10-20T10:00:00Z' : null,
      workable: items[index].workable,
      queue_order: null,
    })),
    edges,
  }
  return { chain, items, edges }
}

/** The space's read with the items and links a chain needs that the space does not hold. */
export const withChain =
  (extraItems: unknown[] = [], extraLinks: unknown[] = []) =>
  (model: SpaceModel) => ({
    work_items: [...model.work_items, ...extraItems],
    links: [...model.links, ...extraLinks],
  })

const CHAIN_READ = `/api/planning/work-item/chain?id=${workItem.work_item_id}&scope=chain`

/** What `serve` answers for `chain` and the items and links beside it. */
export const servedChain = (
  name: string,
  chain: unknown,
  items: unknown[] = [],
  links: unknown[] = [],
): Served[] => [
  { name: `${name}: chain`, url: CHAIN_READ, body: chainResponse(chain as never) },
  { name: `${name}: space`, url: SPACE_READ, body: spaceModelWith(withChain(items, links)) },
]

const small = smallChain()
const long = longChainHere()
const mapRoot = {
  id: workItem.work_item_id,
  reference: workItemRef.reference,
  title: workItem.title,
}

export const served: Served[] = [
  ...servedChain('served/chains.ts largeChainHere()', largeChainHere()),
  ...servedChain('served/chains.ts smallChain()', small.chain, small.items, small.edges),
  ...servedChain('served/chains.ts longChainHere()', long.chain, long.items, long.edges),
  ...servedChain('fixtures/chainMap.ts branchedChain()', branchedChain(mapRoot, 'MAIN')),
  ...servedChain('fixtures/chainMap.ts smallBranchedChain()', smallBranchedChain(mapRoot, 'MAIN')),
]
