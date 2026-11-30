/**
 * Live work as a card and a frame say it: a word and the session's sign on the
 * card, the one every screen draws for that state, held still as everything on the
 * field is, and the same sign on the block zoomed out; a ring round a card being worked
 * on, at either zoom; and how many items under a frame are being worked on, beside the
 * working sign, held still too.
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import GraphFrame from '@/widgets/work-item-graph/components/GraphFrame.vue'
import GraphNodeCard from '@/widgets/work-item-graph/components/GraphNodeCard.vue'
import { NO_PARENT_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { LiveWork, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

import { i18n } from '@/shared/i18n/index.ts'

import { boardItem } from '../fixtures/board.ts'
import { hintOf } from '../support/hint.ts'

afterEach(() => {
  document.body.innerHTML = ''
  i18n.global.locale.value = 'en'
})

const node = (overrides: Partial<PlacedNode> = {}): PlacedNode => ({
  ...boardItem(7, 'dev', { claim_ref: 'agent-1', claim_state: 'live' }),
  x: 0,
  y: 0,
  width: 264,
  height: 112,
  frameId: NO_PARENT_FRAME,
  ...overrides,
})

function card(live: LiveWork | null, options: { overview?: boolean } = {}) {
  return mount(GraphNodeCard, {
    attachTo: document.body,
    props: { node: node(), ready: false, recessed: false, live, ...options },
    global: { plugins: [i18n], stubs: { Handle: true } },
  })
}

const QUIET: LiveWork = { state: 'quiet', quiet_since: '2026-11-02T08:00:00Z' }

/** The card's sign: which one it is, and whether it is held still. */
function signOn(wrapper: ReturnType<typeof card>) {
  const svg = wrapper.get('.graph-live .session-sign')
  const sign = svg.classes().find((name) => name.startsWith('session-sign-'))
  return { sign: sign?.slice('session-sign-'.length), still: svg.classes().includes('still') }
}

/** Whether the card draws the ring round work going on (`data-live-ring`). */
const rung = (live: LiveWork | null, overview: boolean) =>
  card(live, { overview }).find('[data-live-ring]').exists()

/** The card's own style, where it sets one. */
const style = (live: LiveWork | null, overview = false) =>
  card(live, { overview }).get('.flow-node-card').attributes('style')

describe('a card with live work', () => {
  it('says «working» beside the working sign, held still', () => {
    const wrapper = card({ state: 'working' })
    expect(wrapper.get('.graph-live-word').text()).toBe('working')
    expect(signOn(wrapper)).toEqual({ sign: 'working', still: true })
    expect(wrapper.get('.flow-node-card').attributes('aria-label')).toBe(
      'MAIN-7 Item 7 · In progress · Assigned to agent-1 · working',
    )
  })

  it('says «waiting» with the waiting sign when the turn is over', () => {
    const wrapper = card({ state: 'waiting', long: false, asks: false })
    expect(wrapper.get('.graph-live-word').text()).toBe('waiting')
    expect(signOn(wrapper).sign).toBe('waiting')
    expect(wrapper.get('.graph-live').attributes('data-live')).toBe('waiting')
  })

  it('says «спрашивает» with the asking sign for a session stopped mid-turn for a person', () => {
    i18n.global.locale.value = 'ru'
    const wrapper = card({ state: 'waiting', long: true, asks: true })
    expect(wrapper.get('.graph-live-word').text()).toBe('спрашивает')
    expect(signOn(wrapper).sign).toBe('asks')
    expect(wrapper.get('.graph-live').attributes('data-live')).toBe('asks')
    expect(wrapper.get('.flow-node-card').attributes('aria-label')).toBe(
      'MAIN-7 Item 7 · В работе · Закреплено за agent-1 · спрашивает',
    )
    i18n.global.locale.value = 'en'
    expect(card({ state: 'waiting', long: false, asks: true }).get('.graph-live-word').text()).toBe(
      'asking',
    )
  })

  it('says «у сессии» with the paused sign for an item its session holds but does not work on now', () => {
    i18n.global.locale.value = 'ru'
    const wrapper = card({ state: 'held' })
    expect(wrapper.get('.graph-live-word').text()).toBe('у сессии')
    expect(signOn(wrapper).sign).toBe('held')
    expect(wrapper.get('.flow-node-card').attributes('aria-label')).toBe(
      'MAIN-7 Item 7 · В работе · Закреплено за agent-1 · у сессии',
    )
  })

  it('says since when a silent session has said nothing, with the quiet sign, and never «ended»', () => {
    i18n.global.locale.value = 'ru'
    const wrapper = card(QUIET)
    const word = wrapper.get('.graph-live-word').text()
    // The day alone: silence is only called after a day, so the hour says nothing.
    expect(word).toBe('молчит с 02 нояб.')
    expect(signOn(wrapper).sign).toBe('quiet')
    expect(wrapper.get('.flow-node-card').attributes('aria-label')).toContain(word)
  })

  it('drops «Claimed by» from the foot beside live work, and keeps it in the name', () => {
    const wrapper = card({ state: 'working' })
    expect(wrapper.find('.flow-node-owner-state').exists()).toBe(false)
    expect(wrapper.get('.flow-node-owner-name').text()).toBe('agent-1')
    expect(wrapper.get('.flow-node-card').attributes('aria-label')).toContain('Assigned to agent-1')
    // Without live work the foot still says who holds it and how.
    expect(card(null).get('.flow-node-owner-state').text()).toBe('Assigned to')
  })

  it('draws one sign per state, each its own and all of one size', () => {
    const lives: LiveWork[] = [
      { state: 'working' },
      { state: 'waiting', long: false, asks: true },
      { state: 'waiting', long: false, asks: false },
      { state: 'held' },
      QUIET,
    ]
    const drawn = lives.map((live) => {
      const wrapper = card(live)
      const svg = wrapper.get('.graph-live .session-sign')
      return [signOn(wrapper).sign, svg.attributes('width'), svg.attributes('height')]
    })
    expect(drawn).toEqual([
      ['working', '14', '14'],
      ['asks', '14', '14'],
      ['waiting', '14', '14'],
      ['held', '14', '14'],
      ['quiet', '14', '14'],
    ])
  })

  it('says nothing of live work on an item in Dev that no session is at', () => {
    const wrapper = card(null)
    expect(wrapper.find('.graph-live').exists()).toBe(false)
    expect(wrapper.find('.session-sign').exists()).toBe(false)
    expect(wrapper.get('.flow-node-card').attributes('aria-label')).toBe(
      'MAIN-7 Item 7 · In progress · Assigned to agent-1',
    )
  })

  it('zoomed out, draws the sign its card draws, held still, and keeps the word in its name and tooltip', () => {
    const wrapper = card({ state: 'working' }, { overview: true })
    const sign = wrapper.get('.flow-node-overview [data-live]')
    expect(sign.attributes('data-live')).toBe('working')
    expect(sign.get('.session-sign').classes()).toEqual(
      expect.arrayContaining(['session-sign-working', 'still']),
    )
    expect(wrapper.find('.graph-live').exists()).toBe(false)
    const held = card({ state: 'held' }, { overview: true })
    expect(held.get('.flow-node-overview [data-live]').attributes('data-live')).toBe('held')
    expect(card(null, { overview: true }).find('.flow-node-overview [data-live]').exists()).toBe(
      false,
    )
    const button = wrapper.get('.flow-node-card')
    expect(button.attributes('aria-label')).toContain('working')
    expect(hintOf(button)).toContain('working')
  })

  it('rings only work going on, close up and zoomed out alike', () => {
    expect([false, true].map((overview) => rung({ state: 'working' }, overview))).toEqual([
      true,
      true,
    ])
    expect([false, true].map((overview) => rung({ state: 'held' }, overview))).toEqual([
      false,
      false,
    ])
    expect([false, true].map((overview) => rung(null, overview))).toEqual([false, false])
  })

  it("follows the zoom only on a card that draws a ring or a block's sign", () => {
    // Outside a view nothing hands the scale down, so the marks take their size at zoom 1:
    // the ring 2px off the card and 2px wide, the disc 18px across, 9px out of its corner.
    const atOne =
      '--live-ring-gap: 2px; --live-ring-width: 2px; --live-disc: 18px; --live-disc-out: 9px;'
    expect(style({ state: 'working' })).toBe(atOne)
    expect(style({ state: 'held' }, true)).toBe(atOne)
    expect(style({ state: 'held' })).toBeUndefined()
    expect(style(null, true)).toBeUndefined()
  })
})

describe('a frame with live work under it', () => {
  const GOAL = boardItem(12, 'dev', { kind: 'goal', title: 'Frames' })
  const frame = (working: number) =>
    mount(GraphFrame, {
      attachTo: document.body,
      props: {
        frame: {
          id: GOAL.work_item_id,
          goal: GOAL,
          parentId: null,
          folded: true,
          foldable: true,
          x: 0,
          y: 0,
          width: 288,
          height: 72,
          header: 72,
          progress: { done: 1, review: 0, active: 2, blocked: 0, ahead: 0, total: 3 },
          members: [],
        },
        working,
      },
      global: { plugins: [i18n], stubs: { Handle: true } },
    })

  it('says how many items an agent is working on, in the open target’s name too', () => {
    i18n.global.locale.value = 'ru'
    const wrapper = frame(2)
    expect(wrapper.get('.graph-frame-working').text().replaceAll(/\s+/gu, ' ')).toBe('2 работают')
    expect(wrapper.get('button.graph-frame-open').attributes('aria-label')).toBe(
      'Цель MAIN-12 «Frames» · 1 из 3 выполнено · 2 в работе · 2 открытых внутри · 2 работают',
    )
  })

  it('writes nothing of it while nothing under it moves', () => {
    expect(frame(0).find('.graph-frame-working').exists()).toBe(false)
  })

  it('draws the working sign, held still', () => {
    const sign = frame(1).get('.graph-frame-working .session-sign')
    expect(sign.classes()).toEqual(expect.arrayContaining(['session-sign-working', 'still']))
  })
})
