/**
 * A graph node's facets, as the reader meets them: workable said quietly in
 * the state's place rather than in the boldest ink on the card, what a node
 * waits on named, the priority and kind as glyphs before the reference, and a
 * chain edge in the same hue as the state's dot.
 */
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import GraphNodeCard from '@/widgets/work-item-graph/components/GraphNodeCard.vue'
import {
  NO_PARENT_FRAME,
  NODE_HEIGHT,
  NODE_WIDTH,
} from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

import { chainGroup } from '@/shared/api/planningChainGroups.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'

import { boardItem, boardState } from '../fixtures/board.ts'
import type { BoardStateKey } from '../fixtures/board.ts'

const node = (
  state: BoardStateKey = 'backlog',
  overrides: Partial<PlacedNode> = {},
): PlacedNode => ({
  ...boardItem(4, state),
  x: 0,
  y: 0,
  width: NODE_WIDTH,
  height: NODE_HEIGHT,
  frameId: NO_PARENT_FRAME,
  ...overrides,
})

function card(props: Record<string, unknown> & { node: PlacedNode }) {
  return mount(GraphNodeCard, {
    attachTo: document.body,
    props: { ready: false, recessed: false, ...props },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages, pluralRules })],
      stubs: { Handle: true },
    },
  })
}

/** A tone read as present, so two missing tones never pass as one. */
function toneOf(wrapper: ReturnType<typeof card>, selector: string) {
  const tone = wrapper.get(selector).attributes('data-tone')
  expect(tone, selector).toBeTruthy()
  return tone
}
const chainTone = (wrapper: ReturnType<typeof card>) => toneOf(wrapper, '.flow-node-chain')
const dotTone = (wrapper: ReturnType<typeof card>) =>
  toneOf(wrapper, '.flow-node-state .semantic-state')

describe('a graph node', () => {
  it('says workable quietly, in place of its state, and in no heavier ink', () => {
    const wrapper = card({ node: node('backlog', { workable: true }), ready: true })
    const state = wrapper.get('.flow-node-state')
    expect(state.text()).toBe('Workable')
    expect(state.find('.semantic-state').exists()).toBe(false)
    const mark = state.get('[data-facet="readiness"]')
    expect(mark.classes()).toContain('quiet')
    expect(mark.attributes('data-tone')).toBe('neutral')
    // No rule lifts the readiness above the card's own text.
    expect(wrapper.html()).not.toMatch(/font-weight/)
    expect(wrapper.get('.flow-node-card').attributes('aria-label')).toContain('Workable')
  })

  it('names what it waits on, and keeps its state word otherwise', () => {
    const waiting = card({ node: node('todo'), waitingOn: 'OTH-7' })
    const mark = waiting.get('.flow-node-state [data-facet="readiness"]')
    expect(mark.text()).toBe('Waiting on OTH-7')
    expect(mark.attributes('data-tone')).toBe('danger')
    expect(waiting.get('.flow-node-card').attributes('aria-label')).toContain('Waiting on OTH-7')

    const plain = card({ node: node('dev') })
    expect(plain.get('.flow-node-state .semantic-state').text()).toBe('In progress')
  })

  it('says why it is blocked in its holder’s place, and to a reader both', () => {
    const blocked_reason = 'Waits for the `export` key'
    const wrapper = card({ node: node('dev', { blocked_reason, claim_ref: 'codex' }) })
    expect(wrapper.get('[data-part="blocked-reason"] .one-line').text()).toBe(
      'Waits for the export key',
    )
    expect(wrapper.find('.flow-node-owner').exists()).toBe(false)
    const name = wrapper.get('.flow-node-card').attributes('aria-label')
    expect(name).toContain('Waits for the export key')
    expect(name).toContain('codex')

    const open = card({ node: node('dev', { claim_ref: 'codex' }) })
    expect(open.find('[data-part="blocked-reason"]').exists()).toBe(false)
    expect(open.find('.flow-node-owner').exists()).toBe(true)
  })

  it('says that a task nobody works on waits, and for what in its holder’s place', () => {
    const work = { working: false, waits: 'unmerged' as const, commits: 2 }
    const wrapper = card({ node: node('dev', { claim_ref: 'codex', work }) })
    expect(wrapper.get('.flow-node-state .semantic-state').text()).toBe('Waiting')
    expect(wrapper.get('[data-part="wait-reason"]').text()).toBe('2 commits not on the main branch')
    expect(wrapper.find('.flow-node-owner').exists()).toBe(false)
    const name = wrapper.get('.flow-node-card').attributes('aria-label')
    expect(name).toContain('Waiting · ')
    expect(name).toContain('2 commits not on the main branch')
    expect(name).not.toContain('In progress')
  })

  it('reads its head as every surface does — kind, reference, high or urgent — as glyphs that do not filter', () => {
    const wrapper = card({
      node: node('dev', { priority: 'urgent', kind: 'bug', claim_ref: 'codex' }),
    })
    const head = wrapper
      .findAll('.flow-node-meta [data-facet], .flow-node-meta .flow-node-id')
      .map((part) => part.attributes('data-facet') ?? 'reference')
    expect(head.slice(0, 3)).toEqual(['kind', 'reference', 'priority'])
    // The foot names who holds it and nothing else.
    expect(wrapper.findAll('.flow-node-owner [data-facet]')).toHaveLength(0)
    expect(wrapper.get('.flow-node-owner').text()).toContain('codex')
    // The card is the one button; nothing inside it is another control.
    expect(wrapper.findAll('button')).toHaveLength(1)
    const quiet = card({ node: node('dev', { priority: 'low', kind: 'task' }) })
    expect(quiet.findAll('[data-facet="kind"], [data-facet="priority"]')).toHaveLength(0)
    expect(quiet.find('.flow-node-owner').exists()).toBe(false)
  })

  it.each([true, false])(
    'names the parent and the priority the graph marks, overview %s',
    (overview) => {
      const marked = card({
        node: node('dev', { priority: 'high' }),
        parentReference: 'MAIN-17',
        overview,
      })
      const label = marked.get('.flow-node-card').attributes('aria-label')
      expect(label).toContain('Parent MAIN-17')
      expect(label).toContain('Priority High')
      const plain = card({ node: node('dev', { priority: 'medium' }), overview })
      const other = plain.get('.flow-node-card').attributes('aria-label')
      expect(other).not.toContain('Parent')
      expect(other).not.toContain('Priority')
    },
  )

  it('names who held finished work although the close ended the claim', () => {
    const closed = card({
      node: node('done', { claim_ref: '', last_claim_ref: 'claude (session 5937aa01-1234-4c00)' }),
    })
    const owner = closed.get('.flow-node-owner')
    expect(owner.get('.flow-node-owner-state').text()).toBe('Previously responsible')
    expect(owner.get('.flow-node-owner-name').text()).toBe('claude')
    const unheld = card({ node: node('done', { claim_ref: '', last_claim_ref: null }) })
    expect(unheld.find('.flow-node-owner').exists()).toBe(false)
  })

  it('draws its chain edge in the hue of its state’s dot', () => {
    for (const state of ['backlog', 'todo', 'dev', 'done'] as const) {
      // Not workable, so the state itself is what the node says.
      const item = node(state, { workable: false })
      const wrapper = card({ node: item, chainGroup: chainGroup(item) })
      expect(chainTone(wrapper), state).toBe(dotTone(wrapper))
    }
    const review = node('dev', {
      state: { ...boardState('dev'), key: 'review', name: 'Review', category: 'review' },
    })
    const blocked = node('dev', {
      state: { ...boardState('dev'), key: 'blocked', name: 'Blocked', category: 'blocked' },
    })
    for (const item of [review, blocked]) {
      const wrapper = card({ node: item, chainGroup: chainGroup(item) })
      expect(chainTone(wrapper), item.state?.key).toBe(dotTone(wrapper))
    }
  })
})
