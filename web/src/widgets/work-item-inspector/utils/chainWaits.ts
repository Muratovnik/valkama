/**
 * What stands in the way of a chain's open work, derived from the one answer the server sent:
 * the head's line (`InspectorGoalAnswer`) and the chain's own section (`ChainBlockers`) read it
 * here, so they cannot disagree about what waits.
 */
import { openBlocks } from '@/entities/work-item/utils/waiting.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { ChainMember, WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { nobodyWorks } from '@/shared/api/taskWorkModel.ts'

type Code = NonNullable<ChainMember['withheld']>[number]

/** An open item others wait on, in the chain or outside it. */
export interface Block {
  reference: string
  member?: ChainMember
  title?: string
}

/** An open task that waits, with what blocks it and what else the server says keeps it. */
interface ChainWait {
  blockers: Block[]
  item: ChainMember
  reasons: Code[]
}

/** An open item that keeps others from going on, and how many of them. */
interface Obstacle {
  holds: number
  reference: string
}

/** Codes that say where an item stands or who hands it out, not that something is in its way. */
const NOT_IN_THE_WAY = new Set<Code>(['goal_or_stage', 'held', 'not_ready', 'queue_off'])
const keptBack = (codes: ChainMember['withheld'] = []) =>
  codes.some((code) => !NOT_IN_THE_WAY.has(code))

/**
 * The open tasks that wait, in the server's order of work, each with every open item that
 * blocks it: the links into the task and, where a goal or a stage over it waits, the links into
 * that. A holding lease alone describes ongoing work, not a wait.
 */
export function chainWaits(chain: WorkItemChain): ChainWait[] {
  const { members, edges, root } = chain
  const byId = new Map(members.map((item) => [item.work_item_id, item]))
  const byRef = new Map(members.map((item) => [item.reference, item]))
  const incoming = new Map<string, Block[]>()
  for (const link of openBlocks(edges, members)) {
    const list = incoming.get(link.to) ?? []
    const member = byId.get(link.from)
    list.push({ reference: link.reference, member, title: link.title ?? member?.title })
    incoming.set(link.to, list)
  }
  function above(item: ChainMember): Block[] {
    const visited = new Set<string>()
    const found: Block[] = []
    let parent = item.parent_reference
    while (parent && !visited.has(parent)) {
      visited.add(parent)
      const over = parent === root.reference ? root : byRef.get(parent)
      if (!over) break
      found.push(...(incoming.get(over.work_item_id) ?? []))
      parent = byRef.get(parent)?.parent_reference ?? null
    }
    return found
  }
  return members.flatMap((item) => {
    if (!item.open || WORK_ITEM_TREE.isContainer(item)) return []
    const codes = item.withheld ?? []
    const direct = incoming.get(item.work_item_id) ?? []
    if (!direct.length && !keptBack(codes)) return []
    const all = codes.includes('ancestor_waits') ? [...direct, ...above(item)] : direct
    return {
      item,
      blockers: [...new Map(all.map((one) => [one.reference, one])).values()],
      reasons: codes.filter(
        (code) =>
          code !== 'not_ready' && code !== 'goal_or_stage' && (code !== 'waits' || !direct.length),
      ),
    }
  })
}

/**
 * The open members that do not move by themselves: the tasks that wait (`chainWaits`), those at
 * work that nobody works on, which every surface calls waiting (`standingOf`), those put off or
 * stopped by a cause outside the store, and a goal or a stage with no open work of its
 * own that waits for somebody, as one whose finished work is to be confirmed. A container with
 * open work is not counted beside that work.
 */
function waitingMembers(chain: WorkItemChain, waits: readonly ChainWait[]): ChainMember[] {
  const tasks = new Set(waits.map(({ item }) => item.work_item_id))
  const open = chain.members.filter((item) => item.open)
  const withOpenWork = new Set(open.map((item) => item.parent_reference))
  const isStill = (item: ChainMember) =>
    WORK_ITEM_TREE.isContainer(item) &&
    !withOpenWork.has(item.reference) &&
    (item.container_state === 'awaiting_confirmation' || keptBack(item.withheld))
  return open.filter(
    (item) =>
      item.state?.category === 'blocked' ||
      item.state?.category === 'deferred' ||
      nobodyWorks(item) ||
      tasks.has(item.work_item_id) ||
      isStill(item),
  )
}

/**
 * What waits in a chain and what holds it back. `waiting` is every open member that does not
 * move by itself. `obstacles` is every open item that blocks some of them, the one that holds
 * the most first; of two that hold as many, one that waits for nothing itself comes first,
 * since the work can go on there.
 */
export function chainHindrances(chain: WorkItemChain): {
  obstacles: Obstacle[]
  waiting: ChainMember[]
} {
  const waits = chainWaits(chain)
  const waiting = waitingMembers(chain, waits)
  const holds = new Map<string, number>()
  for (const { blockers } of waits)
    for (const { reference } of blockers) holds.set(reference, (holds.get(reference) ?? 0) + 1)
  const stuck = new Set(waiting.map((item) => item.reference))
  const obstacles = [...holds]
    .map(([reference, count]) => ({ reference, holds: count }))
    .sort(
      (left, right) =>
        right.holds - left.holds ||
        Number(stuck.has(left.reference)) - Number(stuck.has(right.reference)),
    )
  return { obstacles, waiting }
}
