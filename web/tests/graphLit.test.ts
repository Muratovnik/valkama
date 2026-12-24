/**
 * What the card in hand lights: its own links, all that holds it up and all it holds up. The
 * rule is DESIGN.md's; the links below name each of its cases by hand, and the broad space
 * checks that a card stays apart from the rest where the links join nearly all of it.
 */
import { describe, expect, it } from 'vitest'

import { frameProjection } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import { NO_PARENT_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { neighborhood } from '@/widgets/work-item-graph/utils/graphLayout.ts'

import type { PlanningEdge } from '@/shared/api/planningModel.ts'

import { item, link } from './fixtures/graphFrameItems.ts'
import { broadSpace } from './fixtures/graphSpaces.ts'

/** The goal `g` holds g1 and g2; the other tasks stand under no goal. */
const ITEMS = [
  { ...item('g', 1, { goal: true }), container: true },
  item('g1', 2, { parent: 'g' }),
  item('g2', 3, { parent: 'g' }),
  ...['a', 'b', 'c', 'd', 'e', 'f', 'h', 'alone'].map((id, at) => item(id, 10 + at)),
]

/** What `id` lights among these links, with the goal folded or open: the ids and the lines. */
function lit(id: string, links: PlanningEdge[], { folded = false, holds = true } = {}) {
  const { edges } = frameProjection({
    items: ITEMS,
    links,
    showDone: false,
    choices: { g: folded, [NO_PARENT_FRAME]: false },
  })
  // Every link stands behind a line, so what stays unlit was drawn.
  expect(edges.flatMap((edge) => edge.links)).toHaveLength(links.length)
  const found = neighborhood(edges, id, () => holds)
  return { ids: [...found.ids].sort().join(' '), lines: [...found.edges].sort().join(' ') }
}

describe('a card in hand', () => {
  it('lights all that holds it up and all it holds up, and no other work of its blockers', () => {
    // a → b → c → d → e, and beside them b → f and h → d.
    const chain = [
      link('a', 'b', 'blocks'),
      link('b', 'c', 'blocks'),
      link('c', 'd', 'blocks'),
      link('d', 'e', 'blocks'),
      link('b', 'f', 'blocks'),
      link('h', 'd', 'blocks'),
    ]
    expect(lit('c', chain)).toEqual({ ids: 'a b c d e', lines: 'a>b b>c c>d d>e' })
    expect(lit('alone', chain)).toEqual({ ids: 'alone', lines: '' })
  })

  it('lights the end of a discovery and of a relation, and follows them no further', () => {
    const links = [
      link('b', 'a', 'discovered-from'),
      link('c', 'b', 'relates-to'),
      link('c', 'd', 'relates-to'),
      link('c', 'e', 'blocks'),
    ]
    expect(lit('b', links)).toEqual({ ids: 'a b c', lines: 'a>b c>b' })
  })

  it('lights a block that no longer holds from its own ends alone, and ends in a cycle', () => {
    const chain = [link('a', 'b', 'blocks'), link('b', 'c', 'blocks'), link('c', 'd', 'blocks')]
    expect(lit('c', chain, { holds: false })).toEqual({ ids: 'b c d', lines: 'b>c c>d' })
    const cycle = [link('a', 'b', 'blocks'), link('b', 'c', 'blocks'), link('c', 'a', 'blocks')]
    expect(lit('c', cycle)).toEqual({ ids: 'a b c', lines: 'a>b b>c c>a' })
  })

  it('goes through a folded frame by the task inside it, not by the frame', () => {
    const links = [link('a', 'g1', 'blocks'), link('g2', 'b', 'blocks')]
    expect(lit('a', links, { folded: true })).toEqual({ ids: 'a g g1', lines: 'a>g' })
  })

  it('lights a small part of a space whose links join nearly all of it', () => {
    const { model } = broadSpace()
    const { cards, edges } = frameProjection({
      items: model.work_items,
      links: model.links,
      showDone: true,
    })
    const linked = cards
      .map((card) => card.work_item_id)
      .filter((id) => edges.some((edge) => edge.source === id || edge.target === id))
    expect(linked.length).toBeGreaterThan(100)
    // Every block counted as holding, finished work's too: the most a card can light.
    const most = Math.max(...linked.map((id) => neighborhood(edges, id, () => true).edges.size))
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThan(edges.length / 20)
  })
})
