/**
 * The order a chain's work reads in and what each piece of it stands under, worked by hand from
 * the rules `chainOrder.ts` states, on the plan the browser suite serves.
 */
import { describe, expect, it } from 'vitest'

import { chainOrder, chainPlaces } from '@/widgets/work-item-inspector/utils/chainOrder.ts'

import type { ChainMember, WorkItemChain } from '@/shared/api/planningChainApi.ts'

import { planOfGoal } from './browser/served/planChain.ts'

const chain = planOfGoal.chain as unknown as WorkItemChain
const references = (members: readonly ChainMember[]) => members.map((member) => member.reference)

/** Each member as «what it stands under > itself», and `*` where it was found there. */
function placed(of: WorkItemChain) {
  const names = new Map(of.members.map((member) => [member.work_item_id, member.reference]))
  const places = chainPlaces(of)
  return of.members.map((member) => {
    const place = places.get(member.work_item_id)
    const over = place?.parent ? names.get(place.parent) : 'root'
    return `${over} > ${member.reference}${place?.found ? '*' : ''}`
  })
}

describe('the order the work goes in', () => {
  it('runs by the day of closing, then what is under way, then what is ahead', () => {
    expect(references(chainOrder(planOfGoal.tree as unknown as WorkItemChain))).toEqual([
      'MAIN-702',
      'MAIN-701',
      'MAIN-703',
      'MAIN-711',
      'MAIN-705',
      'MAIN-710',
      'MAIN-706',
      'MAIN-707',
      'MAIN-712',
    ])
  })

  it('puts a task after the open work it waits for, whatever order the read gave', () => {
    const [ready, next] = chain.members
    const reversed = { ...chain, members: [next, ready] }
    expect(references(chainOrder({ ...reversed, edges: [] }))).toEqual(['MAIN-707', 'MAIN-706'])
    expect(references(chainOrder(reversed))).toEqual(['MAIN-706', 'MAIN-707'])
  })

  it('ends on work that blocks itself in a circle, each item once', () => {
    const [first, second] = chain.members
    const block = (from: ChainMember, to: ChainMember) => ({
      ...chain.edges[0],
      from: from.work_item_id,
      to: to.work_item_id,
    })
    const circle = [block(first, second), block(second, first)]
    const ordered = chainOrder({ ...chain, members: [first, second], edges: circle })
    expect(references(ordered).toSorted()).toEqual(['MAIN-706', 'MAIN-707'])
  })
})

describe('what a member stands under', () => {
  it('is its stage where the plan has one, and otherwise the work it was found in', () => {
    expect(placed(chain).toSorted()).toEqual(
      [
        'root > MAIN-701',
        'root > MAIN-702',
        'root > MAIN-703',
        'root > MAIN-705',
        'root > MAIN-706',
        'root > MAIN-707',
        'root > MAIN-710',
        'MAIN-710 > MAIN-711',
        'MAIN-710 > MAIN-712',
        'MAIN-701 > MAIN-801*',
        'MAIN-702 > MAIN-802*',
        'MAIN-703 > MAIN-803*',
        'MAIN-801 > MAIN-804*',
      ].toSorted(),
    )
  })

  it('stays the plan for a task both planned and found', () => {
    const found = chain.edges.find((edge) => edge.kind === 'discovered-from')
    const task = chain.members.find((member) => member.reference === 'MAIN-712')
    if (!task || !found) throw new Error('no MAIN-712 or no finding in the plan')
    const edges = [...chain.edges, { ...found, from: task.work_item_id }]
    expect(placed({ ...chain, edges })).toContain('MAIN-710 > MAIN-712')
  })

  it('never closes a circle where a goal was found in its own work', () => {
    // MAIN-801, found in MAIN-701, is filed under MAIN-804, which was found in MAIN-801.
    const members = chain.members.map((member) =>
      member.reference === 'MAIN-801' ? { ...member, parent_reference: 'MAIN-804' } : member,
    )
    const places = placed({ ...chain, members })
    expect(places).toContain('MAIN-701 > MAIN-801*')
    expect(places).toContain('MAIN-801 > MAIN-804*')
  })
})
