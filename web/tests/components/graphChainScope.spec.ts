/**
 * The graph field scoped to a chain, and the whole-space field that draws
 * every open item in its frame: what is drawn, how closed work reads, and the
 * controls that change either. A chain grown from a goal, drawn in frames, has
 * a spec of its own.
 */
import { flushPromises } from '@vue/test-utils'
import ELK from 'elkjs/lib/elk.bundled.js'
import { describe, expect, it, vi } from 'vitest'

import GraphFrame from '@/widgets/work-item-graph/components/GraphFrame.vue'
import GraphNodeCard from '@/widgets/work-item-graph/components/GraphNodeCard.vue'

import type { PlanningEdge } from '@/shared/api/planningModel.ts'

import {
  chain,
  DONE,
  drawn,
  flowLines,
  id,
  items,
  keyedGroups,
  known,
  OPEN,
  openGraph,
  openKey,
  openTaskChain,
  taskEdges,
  taskItems,
} from '../fixtures/graphChainScope.ts'
import { vueFlowField } from '../support/vueFlowField.ts'

const flow = vueFlowField({ width: 1200, height: 680 })
const { viewport } = flow

vi.mock('@vue-flow/core', async (original) => ({
  ...(await original<typeof import('@vue-flow/core')>()),
  useVueFlow: () => flow,
}))

vi.mock('@/widgets/work-item-graph/utils/graphLayoutEngine.ts', () => ({
  createGraphLayoutEngine: () => {
    const elk = new ELK()
    return { layout: elk.layout.bind(elk), terminateWorker: vi.fn() }
  },
}))

const namesLive = async (graph: ReturnType<typeof openGraph>) => {
  const key = await openKey(graph)
  return key.find('[data-line="live"]').exists()
}

describe('the whole-space graph and the items no link touches', () => {
  it('draws every open item in its frame, with no switch to leave the unlinked out', async () => {
    const graph = openGraph()
    // 3 is tied to nothing but its goal, 4 only to closed work hidden here, and
    // 7 and 8 to nothing: each still stands in its frame.
    expect(await drawn(graph)).toEqual(['MAIN-3', 'MAIN-4', 'MAIN-5', 'MAIN-6', 'MAIN-7', 'MAIN-8'])
    expect(graph.find('[role="switch"]').exists()).toBe(false)
    // The open/all filter still works.
    await graph.get('[role="radio"][aria-checked="false"]').trigger('click')
    expect(await drawn(graph)).toContain('MAIN-2')
    // The whole space has no root to mark.
    expect(graph.find('.flow-node-root').exists()).toBe(false)
  })

  it('keeps its key behind one sign after the camera controls, closed until asked', async () => {
    const graph = openGraph()
    await drawn(graph)
    const sign = graph.get('.graph-camera-actions button[aria-label="Marks on the graph"]')
    expect(sign.attributes()).toMatchObject({
      'aria-expanded': 'false',
      'aria-label': 'Marks on the graph',
    })
    expect(document.querySelector('.graph-legend')).toBeNull()
    await openKey(graph)
    expect(sign.attributes('aria-expanded')).toBe('true')
    expect(document.querySelectorAll('.graph-legend')).toHaveLength(1)
  })

  it('names in its key neither a dot nor a chevron out past where the field draws them', async () => {
    const graph = openGraph({ live: { [id(6)]: { state: 'working' } } })
    await drawn(graph)
    const key = await openKey(graph)
    const lines = () => key.findAll('[data-line]').map((entry) => entry.attributes('data-line'))
    expect(lines()).toEqual(['solid', 'dashed', 'chevron', 'live', 'flow'])
    viewport.value = { x: 0, y: 0, zoom: 0.1 }
    await flushPromises()
    expect(lines()).toEqual(['solid', 'dashed', 'live'])
    viewport.value = { x: 0, y: 0, zoom: 1 }
    await flushPromises()
  })

  it('names live work in its key only while a drawn card shows it', async () => {
    const said = async (graph: ReturnType<typeof openGraph>) => {
      await drawn(graph)
      const key = await openKey(graph)
      return {
        signs: key.findAll('[data-sign]').map((entry) => entry.attributes('data-sign')),
        moving: key.find('[data-line="live"]').exists(),
      }
    }
    expect(await said(openGraph())).toEqual({ signs: [], moving: false })
    // Each sign a drawn card shows, once, in the key's order: an asking session apart from one
    // whose turn is over.
    const live = openGraph({
      live: {
        [id(5)]: { state: 'held' },
        [id(6)]: { state: 'working' },
        [id(7)]: { state: 'waiting', long: false, asks: true },
        [id(8)]: { state: 'waiting', long: false, asks: false },
        [id(3)]: { state: 'held' },
      },
    })
    expect(await said(live)).toEqual({
      signs: ['working', 'asks', 'waiting', 'held'],
      moving: true,
    })
    // Held work hidden with the closed items is not on the field, so the key says nothing of it.
    const hidden = openGraph({ live: { [id(2)]: { state: 'held' } } })
    expect(await said(hidden)).toEqual({ signs: [], moving: false })
    // Work moving under a drawn frame moves on the field, card or no card: the
    // frame counts it.
    const underFrame = openGraph({ live: { [id(2)]: { state: 'working' } } })
    expect(await said(underFrame)).toEqual({ signs: [], moving: true })
  })

  it('names no live line for work the chain leaves off the field', async () => {
    const chain = {
      members: [id(2), id(3), id(4)],
      reference: 'MAIN-1',
      scope: 'chain' as const,
      total: 3,
    }
    const moving = (work: number) =>
      openGraph({
        scopeKind: 'chain',
        scopeRootId: id(1),
        chain,
        live: { [id(work)]: { state: 'working' } },
      })
    const outside = moving(7)
    expect(await drawn(outside)).not.toContain('MAIN-7')
    expect(await namesLive(outside)).toBe(false)
    const inside = moving(3)
    await drawn(inside)
    expect(await namesLive(inside)).toBe(true)
  })
})

describe('a chain grown from a task, drawn flat', () => {
  it('draws the root and the open members, and the closed ones only when the switch is thrown', async () => {
    const graph = openTaskChain()
    expect(await drawn(graph)).toEqual(['MAIN-1', 'MAIN-3', 'MAIN-4'])
    expect(graph.findAllComponents(GraphFrame)).toHaveLength(0)
    // One switch, and it is the closed one: a chain has no unlinked toggle and
    // no open/all filter.
    const toggle = graph.get('[role="switch"]')
    expect(graph.findAll('[role="switch"]')).toHaveLength(1)
    expect(toggle.text()).toBe('Closed · 1')
    expect(toggle.attributes('aria-label')).toBe('Draw the closed members of the chain')
    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(graph.find('.graph-filter').exists()).toBe(false)
    // The chip still counts the whole chain.
    expect(graph.get('.graph-chip').text()).toBe('With discoveries · MAIN-1 · 3')

    await toggle.trigger('click')
    expect(await drawn(graph)).toEqual(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-4'])
    expect(graph.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    const cards = graph.findAllComponents(GraphNodeCard)
    const card = (reference: string) =>
      cards.find((entry) => entry.props('node').reference === reference)
    expect(card('MAIN-2')?.props('recessed')).toBe(true)
    expect(card('MAIN-3')?.props('recessed')).toBe(false)
    expect(card('MAIN-2')?.props('chainGroup')).toBe('done')
    expect(card('MAIN-3')?.props('chainGroup')).toBe('ready')
  })

  it('takes the closed switch from its host, and hands a change back rather than keeping it', async () => {
    const graph = openTaskChain({ showClosed: true })
    // An address that says closed draws the closed members from the start.
    expect(await drawn(graph)).toEqual(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-4'])
    await graph.get('[role="switch"]').trigger('click')
    expect(graph.emitted('update:showClosed')).toEqual([[false]])
    await graph.setProps({ showClosed: false })
    expect(await drawn(graph)).toEqual(['MAIN-1', 'MAIN-3', 'MAIN-4'])
  })

  it('marks the root with a word and in its accessible name, closed or not', async () => {
    const closedRoot = taskItems.map((entry) =>
      entry.reference === 'MAIN-1' ? { ...entry, open: false, state: DONE } : entry,
    )
    const graph = openTaskChain({ items: closedRoot })
    expect(await drawn(graph)).toEqual(['MAIN-1', 'MAIN-3', 'MAIN-4'])
    const cards = graph.findAllComponents(GraphNodeCard)
    const root = cards.find((entry) => entry.props('node').reference === 'MAIN-1')
    expect(root?.props('root')).toBe(true)
    // Closed, it still stands above the closed work rather than with it.
    expect(root?.props('recessed')).toBe(false)
    expect(root?.get('.flow-node-root').text()).toBe('root')
    expect(root?.get('button').attributes('aria-label')).toBe('MAIN-1 item 1 · Done · chain root')
    // Every other card drawn, read one by one: none says root.
    const others = cards.filter((entry) => entry.props('node').reference !== 'MAIN-1')
    expect(others.map((entry) => entry.find('.flow-node-root').exists())).toEqual([false, false])
  })

  it('says what a member waits on outside the chain, and draws no link to work it does not draw', async () => {
    // 3 is blocked by 5, of this space but not of the chain; 4 by an item of
    // another space; the root by a finished item of another space.
    const edges: PlanningEdge[] = [
      ...taskEdges,
      { from: id(5), to: id(3), kind: 'blocks', reference: 'MAIN-5', ...known(true) },
      { from: id(9001), to: id(4), kind: 'blocks', reference: 'OTH-7', ...known(true) },
      { from: id(9002), to: id(1), kind: 'blocks', reference: 'OTH-8', ...known(false) },
    ]
    const graph = openTaskChain({ edges, showClosed: true })
    expect(await drawn(graph)).toEqual(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-4'])
    const cards = graph.findAllComponents(GraphNodeCard)
    const waiting = (reference: string) =>
      cards.find((entry) => entry.props('node').reference === reference)?.props('waitingOn')
    expect([waiting('MAIN-3'), waiting('MAIN-4'), waiting('MAIN-1')]).toEqual([
      'MAIN-5',
      'OTH-7',
      null,
    ])
    // Only the links between two drawn nodes are drawn: each from the work the
    // other was found on.
    expect(flowLines(graph)).toEqual([
      [id(1), id(2)],
      [id(1), id(3)],
      [id(2), id(4)],
    ])
  })

  it('names in its legend the groups it draws, and the closed one once the switch adds it', async () => {
    const graph = openTaskChain()
    await drawn(graph)
    // Every open member is in the one queued state, so the key says its name,
    // as the board's column and the card's chain section do.
    expect(keyedGroups(await openKey(graph))).toEqual(['Ready'])
    await graph.get('[role="switch"]').trigger('click')
    await drawn(graph)
    expect(keyedGroups(await openKey(graph))).toEqual(['Done', 'Ready'])
  })

  it('keeps the group’s own word in its legend where the members span several states', async () => {
    const waiting = { ...OPEN, state_id: 'waiting', key: 'waiting', name: 'Waiting' }
    const queued = { ...OPEN, state_id: 'queued', key: 'queued', name: 'Queued' }
    const legendOf = async (states: Record<string, typeof OPEN>) => {
      const staged = taskItems.map((entry) =>
        states[entry.work_item_id] ? { ...entry, state: states[entry.work_item_id] } : entry,
      )
      const graph = openTaskChain({ items: staged })
      await drawn(graph)
      return keyedGroups(await openKey(graph))
    }
    // Two ready states among the members: neither names the group.
    expect(await legendOf({ [id(3)]: waiting, [id(4)]: queued })).toEqual(['Ready'])
    // One state they share names it.
    expect(await legendOf({ [id(3)]: queued, [id(4)]: queued })).toEqual(['Queued'])
  })

  it('marks a member nobody works on as waiting, on its card and in the key', async () => {
    const dev = { ...OPEN, state_id: 'dev', key: 'dev', name: 'Dev', category: 'active' }
    const held = { [id(3)]: true, [id(4)]: false }
    const staged = taskItems.map((entry) =>
      entry.work_item_id in held
        ? { ...entry, state: dev, work: { working: held[entry.work_item_id], waits: null } }
        : entry,
    )
    const graph = openTaskChain({ items: staged })
    await drawn(graph)
    const groups = graph
      .findAllComponents(GraphNodeCard)
      .map((card) => [card.props('node').work_item_id, card.props('chainGroup')])
    expect(Object.fromEntries(groups)).toMatchObject({ [id(3)]: 'active', [id(4)]: 'waiting' })
    expect(keyedGroups(await openKey(graph))).toEqual(['In progress', 'Waiting', 'Ready'])
  })

  it('orders its legend as the card’s map runs a lane: finished, under way with review first, then ahead', async () => {
    const dev = { ...OPEN, state_id: 'dev', key: 'dev', name: 'Dev', category: 'active' }
    const review = {
      ...OPEN,
      state_id: 'review',
      key: 'review',
      name: 'Review',
      category: 'review',
    }
    const staged = taskItems.map((entry) => {
      if (entry.work_item_id === id(3)) return { ...entry, state: dev }
      return entry.work_item_id === id(4) ? { ...entry, state: review } : entry
    })
    const graph = openTaskChain({ items: staged })
    await drawn(graph)
    // The root's card is the ready one.
    expect(keyedGroups(await openKey(graph))).toEqual(['Review', 'In progress', 'Ready'])
  })
})

describe('the graph scoped to one chain', () => {
  const chainEdges: PlanningEdge[] = [{ from: id(4), to: id(2), kind: 'discovered-from' }]

  it('leaves out the origin chip that would only repeat the root, and keeps any other', async () => {
    // 3 is filed under the root itself; 4 under a goal outside the chain.
    const filed = items.map((entry) =>
      entry.reference === 'MAIN-4' ? { ...entry, parent_id: id(5) } : entry,
    )
    const graph = openGraph({
      scopeKind: 'chain',
      scopeRootId: id(1),
      chain,
      edges: chainEdges,
      items: filed,
    })
    await drawn(graph)
    const cards = graph.findAllComponents(GraphNodeCard)
    const card = (reference: string) =>
      cards.find((entry) => entry.props('node').reference === reference)
    expect(card('MAIN-3')?.props('parentReference')).toBeUndefined()
    expect(card('MAIN-3')?.find('.flow-node-goal').exists()).toBe(false)
    expect(card('MAIN-4')?.get('.flow-node-goal').text()).toBe('MAIN-5')
  })

  it('names the chain in a chip that leads back to the whole space', async () => {
    const graph = openGraph({ scopeKind: 'chain', scopeRootId: id(1), chain, edges: chainEdges })
    await drawn(graph)
    const chip = graph.get('.graph-chip')
    expect(chip.text()).toBe('With discoveries · MAIN-1 · 3')
    expect(chip.attributes('aria-label')).toBe('Leave chain MAIN-1 and show the whole space')
    await chip.trigger('click')
    expect(graph.emitted('exit-chain')).toHaveLength(1)
  })

  it('draws each node as its colour and reference once the field is zoomed out past reading', async () => {
    const graph = openGraph({ scopeKind: 'chain', scopeRootId: id(1), chain, edges: chainEdges })
    await drawn(graph)
    expect(graph.find('.flow-node-overview').exists()).toBe(false)
    viewport.value = { x: 0, y: 0, zoom: 0.3 }
    await flushPromises()
    const cards = graph.findAllComponents(GraphNodeCard)
    expect(cards).toHaveLength(2)
    expect(cards.every((card) => card.props('overview'))).toBe(true)
    const card = cards.find((entry) => entry.props('node').reference === 'MAIN-3')
    expect(card?.get('.flow-node-overview').text()).toBe('MAIN-3')
    expect(card?.find('.flow-node-title').exists()).toBe(false)
    // Its accessible name still says everything the card does.
    expect(card?.get('button').attributes('aria-label')).toBe('MAIN-3 item 3 · Ready')
    viewport.value = { x: 0, y: 0, zoom: 1 }
    await flushPromises()
    expect(graph.find('.flow-node-overview').exists()).toBe(false)
  })
})
