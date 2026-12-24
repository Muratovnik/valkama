/**
 * Which chains a card's menu on the graph offers. The oracle is the server's own rule for a chain,
 * children and discoveries down from its root: every chain offered holds the card, and one the
 * card is not in is not offered.
 */
import { describe, expect, it } from 'vitest'

import { chainHolders } from '@/widgets/work-item-graph/utils/chainHolders.ts'

const item = (id: string, parent: string | null = null) => ({
  work_item_id: id,
  reference: `MAIN-${id}`,
  title: `Work ${id}`,
  parent_id: parent,
})
const edge = (from: string, kind: 'blocks' | 'discovered-from' | 'relates-to', to: string) => ({
  from,
  kind,
  to,
})
const names = (id: string, items: ReturnType<typeof item>[], edges: ReturnType<typeof edge>[]) =>
  chainHolders(id, items, edges).map(({ reference, why }) => `${why} ${reference}`)

describe('the chains a card is in', () => {
  const items = [item('1'), item('2', '1'), item('3', '2'), item('4'), item('5'), item('6', '3')]

  it('names its own, then what stands over it nearest first, then where it was found', () => {
    expect(names('3', items, [edge('3', 'discovered-from', '4')])).toEqual([
      'own MAIN-3',
      'parent MAIN-2',
      'parent MAIN-1',
      'source MAIN-4',
    ])
  })

  it('has no chain of its own where nothing stands under it or was found in it', () => {
    expect(names('6', items, [edge('6', 'relates-to', '5'), edge('4', 'blocks', '6')])).toEqual([
      'parent MAIN-3',
      'parent MAIN-2',
      'parent MAIN-1',
    ])
  })

  it('counts a discovery as growth', () => {
    expect(names('5', items, [edge('4', 'discovered-from', '5')])).toEqual(['own MAIN-5'])
  })

  it('offers a root once, and none this space does not hold', () => {
    expect(
      names('2', items, [edge('2', 'discovered-from', '1'), edge('2', 'discovered-from', '9')]),
    ).toEqual(['own MAIN-2', 'parent MAIN-1'])
    expect(names('9', items, [])).toEqual([])
  })

  it('ends on a parent that names itself', () => {
    expect(names('7', [item('7', '8'), item('8', '7')], [])).toEqual([
      'own MAIN-7',
      'parent MAIN-8',
    ])
  })
})
