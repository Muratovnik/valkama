/**
 * The order the work of a chain goes in, and what each piece of it stands under.
 *
 * Both are read off the one answer the server sent: the order from when a member closed, how far
 * an open one has got and what blocks it; the place from its parent and from what it was found in.
 */
import type { ChainMember, WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { chainGroup } from '@/shared/api/planningChainGroups.ts'
import type { ChainGroup } from '@/shared/api/planningChainGroups.ts'

/** How far on open work is, the nearest to its end first. */
const PROGRESS: readonly ChainGroup[] = [
  'done',
  'review',
  'active',
  'waiting',
  'blocked',
  'ready',
  'triage',
  'deferred',
]

/** Where a goal or a stage that derives its state stands among the tasks beside it. */
const DERIVED = { awaiting_confirmation: 'review', in_progress: 'active', not_started: 'ready' }

function progress(member: ChainMember): number {
  const { container_state: derived } = member
  return PROGRESS.indexOf(derived ? (DERIVED[derived] as ChainGroup) : chainGroup(member))
}

function grouped<Item, Key>(items: readonly Item[], keyOf: (item: Item) => Key) {
  const groups = new Map<Key, Item[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** An open item after every open item that blocks it, and otherwise as it came. */
function afterBlockers(open: readonly ChainMember[], edges: WorkItemChain['edges']): ChainMember[] {
  const byId = new Map(open.map((member) => [member.work_item_id, member]))
  const blockers = grouped(
    edges.filter((edge) => edge.kind === 'blocks' && byId.has(edge.from)),
    (edge) => edge.to,
  )
  const placed = new Set<string>()
  const ordered: ChainMember[] = []
  function place(member: ChainMember) {
    if (placed.has(member.work_item_id)) return
    placed.add(member.work_item_id)
    for (const { from } of blockers.get(member.work_item_id) ?? []) {
      const blocker = byId.get(from)
      if (blocker) place(blocker)
    }
    ordered.push(member)
  }
  for (const member of open) place(member)
  return ordered
}

/**
 * The members in the order the work goes: what is finished by when it closed, then what is under
 * way, then what is ahead, in the server's order of work, each after what it waits for.
 */
export function chainOrder({ edges, members }: WorkItemChain): ChainMember[] {
  const finished = members
    .filter((member) => !member.open)
    .sort((left, right) => (left.closed_at ?? '').localeCompare(right.closed_at ?? ''))
  const open = members
    .filter((member) => member.open)
    .sort((left, right) => progress(left) - progress(right))
  return [...finished, ...afterBlockers(open, edges)]
}

/** What a member stands under in the chain's tree; no `parent` at its top level. */
export interface ChainPlace {
  /** It stands where it was found and not where it was planned. */
  found: boolean
  parent: string | null
}

/**
 * Where each member stands: under its goal or stage where the chain holds that, and otherwise
 * under the item it was found in. The chain is walked down from the root, so an item found in two
 * places stands in the first of them, and a member whose own parent was found further along the
 * same way stays where it was found rather than closing a circle.
 */
export function chainPlaces({ edges, members, root }: WorkItemChain): Map<string, ChainPlace> {
  const byId = new Map(members.map((member) => [member.work_item_id, member]))
  const byReference = new Map(members.map((member) => [member.reference, member.work_item_id]))
  byReference.set(root.reference, root.work_item_id)
  const planned = (member: ChainMember) =>
    member.parent_reference === null ? null : (byReference.get(member.parent_reference) ?? null)
  const children = grouped(members, planned)
  const foundIn = grouped(
    edges.filter((edge) => edge.kind === 'discovered-from'),
    (edge) => edge.to,
  )

  const places = new Map<string, ChainPlace>()
  const pending = [root.work_item_id]
  for (const current of pending) {
    const parent = current === root.work_item_id ? null : current
    const reached = [
      ...(children.get(current) ?? []).map((member) => ({ id: member.work_item_id, found: false })),
      ...(foundIn.get(current) ?? []).map((edge) => ({ id: edge.from, found: true })),
    ]
    for (const { id, found } of reached) {
      if (places.has(id) || !byId.has(id)) continue
      places.set(id, { found, parent })
      pending.push(id)
    }
  }

  function under(id: string, over: string): boolean {
    for (let at: string | null = over; at !== null; at = places.get(at)?.parent ?? null)
      if (at === id) return true
    return false
  }
  for (const member of members) {
    const id = member.work_item_id
    const parent = planned(member)
    if (parent === root.work_item_id) places.set(id, { found: false, parent: null })
    else if (parent !== null && !under(id, parent)) places.set(id, { found: false, parent })
  }
  return places
}
