import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

/**
 * The marks a surface prints, as a reader and a screen reader meet them: the
 * glyph, its word, the tone the state owner gave it, and what a click does.
 */
import { Asterisk } from '@lucide/vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import LabelChip from '@/entities/work-item/components/LabelChip.vue'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { boardItem } from '../fixtures/board.ts'
import { hintOf } from '../support/hint.ts'

const i18n = (locale: 'en' | 'ru' = 'en') =>
  createI18n({ legacy: false, locale, messages, pluralRules })

function marks(
  props: Record<string, unknown> & { item: WorkItemBrief },
  locale: 'en' | 'ru' = 'en',
) {
  return mount(FacetMarks, {
    attachTo: document.body,
    props: { surface: 'tile', ...props },
    global: { plugins: [i18n(locale)] },
  })
}

/** The tone the card's mark of one facet carries, for one item. */
const tone = (overrides: Partial<WorkItemBrief>, facet: string) =>
  marks({ item: boardItem(1, 'backlog', overrides), surface: 'card' })
    .get(`[data-facet="${facet}"]`)
    .attributes('data-tone')

describe('FacetMarks', () => {
  it('draws a lone glyph with its word as the name a screen reader and a pointer get', () => {
    const wrapper = marks({ item: boardItem(1, 'backlog', { kind: 'bug', priority: 'urgent' }) })
    const priority = wrapper.get('[data-facet="priority"]')
    // The word is in the DOM, visually hidden, and the hover text says it too.
    expect(priority.get('.facet-word').text()).toBe('Urgent')
    expect(priority.get('.facet-word').classes()).toContain('facet-word-hidden')
    expect(hintOf(priority)).toBe('Urgent')
    expect(priority.find('svg').exists()).toBe(true)
    expect(wrapper.get('[data-facet="kind"] .facet-word').text()).toBe('Bug')
  })

  it('names each priority level on hover and nothing more, in both languages', () => {
    // The card prints every level as a word, so each level has a mark to hover.
    const hovers = [
      ['en', 'urgent', 'Urgent'],
      ['en', 'high', 'High'],
      ['en', 'medium', 'Medium'],
      ['en', 'low', 'Low'],
      ['ru', 'urgent', 'Срочный'],
      ['ru', 'high', 'Высокий'],
      ['ru', 'medium', 'Средний'],
      ['ru', 'low', 'Низкий'],
    ] as const
    for (const [locale, priority, name] of hovers) {
      const mark = marks(
        { item: boardItem(1, 'backlog', { priority }), surface: 'card', facets: ['priority'] },
        locale,
      ).get('[data-facet="priority"]')
      expect(hintOf(mark), `${locale} ${priority}`).toBe(name)
    }
  })

  it('takes each tone from the state owner: urgent is danger, high warning, a kind none', () => {
    expect(tone({ priority: 'urgent' }, 'priority')).toBe('danger')
    expect(tone({ priority: 'high' }, 'priority')).toBe('warning')
    expect(tone({ priority: 'medium' }, 'priority')).toBe('neutral')
    expect(tone({ kind: 'goal' }, 'kind')).toBe('neutral')
  })

  it('names the kind on its mark, which is what its colour hangs on, and on no other', () => {
    const wrapper = marks({ item: boardItem(1, 'backlog', { kind: 'bug', priority: 'urgent' }) })
    expect(wrapper.get('[data-facet="kind"]').attributes('data-kind')).toBe('bug')
    expect(wrapper.get('[data-facet="priority"]').attributes('data-kind')).toBeUndefined()
  })

  it('prints on a tile of an ordinary workable task its priority alone', () => {
    const wrapper = marks({ item: boardItem(1, 'backlog') })
    expect(wrapper.findAll('.facet-mark').map((mark) => mark.attributes('data-facet'))).toEqual([
      'priority',
    ])
  })

  it('names what an item waits on, in both languages', () => {
    const item = boardItem(1, 'todo', { workable: false })
    const context = { waitingOn: 'MAIN-7' }
    const en = marks({ item, context, surface: 'list', facets: ['readiness'] })
    expect(en.get('[data-facet="readiness"]').text()).toBe('Waiting on MAIN-7')
    expect(en.get('[data-facet="readiness"]').attributes('data-tone')).toBe('danger')
    const ru = marks({ item, context, surface: 'list', facets: ['readiness'] }, 'ru')
    expect(ru.get('[data-facet="readiness"]').text()).toBe('Ждёт MAIN-7')
  })

  it('draws the reference on a tile and still says the whole sentence', () => {
    const item = boardItem(1, 'todo', { workable: false })
    const context = { waitingOn: 'MAIN-7' }
    for (const [locale, sentence] of [
      ['en', 'Waiting on MAIN-7'],
      ['ru', 'Ждёт MAIN-7'],
    ] as const) {
      const mark = marks({ item, context, facets: ['readiness'] }, locale).get(
        '[data-facet="readiness"]',
      )
      // On screen: the glyph and the reference, which the reader cannot hear twice.
      const drawn = mark.get('.facet-word')
      expect(drawn.text()).toBe('MAIN-7')
      expect(drawn.attributes('aria-hidden')).toBe('true')
      expect(mark.find('svg').exists()).toBe(true)
      // Heard and hovered: the sentence.
      expect(mark.get('.facet-word-hidden').text()).toBe(sentence)
      expect(hintOf(mark)).toBe(sentence)
    }
  })

  it('folds a run that must keep one line, keeping the word as name and hover text', () => {
    const item = boardItem(1, 'todo', { workable: false })
    const context = { waitingOn: 'MAIN-7' }
    const loose = marks({ item, context, surface: 'list', facets: ['readiness'] })
    expect(loose.get('.facet-marks').classes()).not.toContain('fold')
    // Unfolded, a glyph shown with its word says it only while a narrow line cuts it.
    expect(tooltipOf(loose.get('[data-facet="readiness"]').element)).toMatchObject({
      kind: 'clipped',
      clipped: true,
    })
    const folded = marks({ item, context, surface: 'list', facets: ['readiness'], fold: true })
    expect(folded.get('.facet-marks').classes()).toContain('fold')
    const mark = folded.get('[data-facet="readiness"]')
    // The word stays in the mark, so a screen reader still reads it out.
    expect(mark.get('.facet-word').text()).toBe('Waiting on MAIN-7')
    expect(hintOf(mark)).toBe('Waiting on MAIN-7')
  })

  it('gives the graph one quiet label for workable, the same words the queue uses', () => {
    const wrapper = marks(
      { item: boardItem(1, 'backlog'), surface: 'graph', facets: ['state', 'readiness'] },
      'ru',
    )
    expect(wrapper.text()).toBe('Можно брать')
    expect(wrapper.get('[data-facet="readiness"]').classes()).toContain('quiet')
    expect(wrapper.find('.semantic-state').exists()).toBe(false)
  })

  it('draws a state as the shared state mark, dot and name', () => {
    const wrapper = marks({
      item: boardItem(1, 'dev', { workable: false }),
      surface: 'list',
      facets: ['state'],
    })
    const state = wrapper.get('.semantic-state')
    expect(state.attributes('data-tone')).toBe('info')
    expect(state.text()).toBe('In progress')
    expect(state.find('svg').exists()).toBe(false)
  })

  it('draws work that was called off with a struck ring, which no hollow dot looks like', () => {
    const { state } = boardItem(1, 'done')
    const item = boardItem(1, 'done', { state: state && { ...state, category: 'cancelled' } })
    const wrapper = marks({ item, surface: 'list', facets: ['state'] })
    expect(wrapper.get('.semantic-state').findAll('svg, .state-dot')).toHaveLength(1)
    expect(wrapper.find('.semantic-state svg').exists()).toBe(true)
  })

  it('is text, not buttons, unless the host lets it filter', () => {
    const item = boardItem(1, 'backlog', { kind: 'bug', priority: 'high', labels: ['ui'] })
    const quiet = marks({ item })
    expect(quiet.findAll('button')).toHaveLength(0)
    expect(quiet.get('.label-chip').element.tagName).toBe('SPAN')
  })

  it('adds a kind, a priority or a label to the filter, and offers to take it out once it is in', async () => {
    const item = boardItem(1, 'backlog', { kind: 'bug', priority: 'high', labels: ['ui', 'board'] })
    const wrapper = marks({
      item,
      surface: 'card',
      filterable: true,
      filter: { text: '', labels: ['ui'] },
    })
    await wrapper.get('[data-facet="kind"]').trigger('click')
    await wrapper.get('[data-facet="priority"]').trigger('click')
    const [ui, board] = wrapper.findAll('.label-chip')
    await board.trigger('click')
    expect(wrapper.emitted('filter')).toEqual([
      [{ facet: 'kind', value: 'bug' }],
      [{ facet: 'priority', value: 'high' }],
      [{ facet: 'labels', value: 'board' }],
    ])
    expect(wrapper.get('[data-facet="kind"]').attributes('aria-label')).toBe('Filter: kind Bug')
    expect(board.attributes('aria-label')).toBe('Filter: label board')
    expect(ui.attributes('aria-label')).toBe('Remove from filter: label ui')
    expect(ui.attributes('data-active')).toBe('true')
  })

  it('keeps its buttons out of the Tab order inside a container that is one Tab stop', () => {
    const item = boardItem(1, 'backlog', { kind: 'bug', labels: ['ui'] })
    const inRow = marks({
      item,
      surface: 'list',
      facets: ['kind'],
      lead: true,
      filterable: true,
      tabbable: false,
    })
    expect(inRow.get('[data-facet="kind"]').attributes('tabindex')).toBe('-1')
    const inTile = marks({ item, filterable: true, tabbable: false })
    expect(inTile.get('.label-chip').attributes('tabindex')).toBe('-1')
    const inCard = marks({ item, surface: 'card', filterable: true })
    expect(inCard.get('[data-facet="kind"]').attributes('tabindex')).toBeUndefined()
  })

  it('draws a tile’s glyphs as text even where its chips filter', async () => {
    const item = boardItem(1, 'backlog', { kind: 'bug', priority: 'high', labels: ['ui'] })
    const wrapper = marks({ item, filterable: true, tabbable: false })
    for (const facet of ['kind', 'priority']) {
      const glyph = wrapper.get(`[data-facet="${facet}"]`)
      expect(glyph.element.tagName, facet).toBe('SPAN')
      expect(glyph.attributes('tabindex'), facet).toBeUndefined()
      await glyph.trigger('click')
    }
    // The glyph keeps its word as the pointer's hover text, not a filter's name.
    expect(hintOf(wrapper.get('[data-facet="priority"]'))).toBe('High')
    expect(wrapper.emitted('filter')).toBeUndefined()
    await wrapper.get('.label-chip').trigger('click')
    expect(wrapper.emitted('filter')).toEqual([[{ facet: 'labels', value: 'ui' }]])
  })

  it('folds labels past the tile’s three into a count', () => {
    const wrapper = marks(
      { item: boardItem(1, 'backlog', { labels: ['a', 'b', 'c', 'd', 'e'] }), facets: ['labels'] },
      'ru',
    )
    expect(wrapper.findAll('.label-chip').map((chip) => chip.text())).toEqual(['a', 'b', 'c'])
    expect(wrapper.get('[data-facet="labels"]').text()).toBe('Ещё 2 метки')
  })
})

describe('LabelChip', () => {
  it('filters without opening what it lies in', async () => {
    const opened: string[] = []
    const wrapper = mount(
      {
        components: { LabelChip },
        template: `<div @click="opened.push('card')"><LabelChip label="ui" @filter="(label) => opened.push(label)" /></div>`,
        setup: () => ({ opened }),
      },
      { global: { plugins: [i18n()] } },
    )
    await wrapper.get('.label-chip').trigger('click')
    expect(opened).toEqual(['ui'])
  })
})

describe('FacetMarks in a column', () => {
  it('prints a word form as the word alone, and the lead run as glyphs alone', () => {
    const held = boardItem(1, 'dev', {
      priority: 'high',
      checklist: [
        {
          id: 'a',
          text: 'one',
          done: true,
          claimed_by: '',
          done_by: '',
          by_previous_holder: false,
        },
      ],
    })
    // The steps column names its facet in the heading.
    const column = marks({ item: held, surface: 'list', facets: ['steps'] })
    expect(column.findAll('svg')).toHaveLength(0)
    expect(column.text()).toBe('1/1')
    const lead = marks({ item: held, surface: 'list', facets: ['priority', 'kind'], lead: true })
    expect(lead.findAll('[data-facet]').map((mark) => mark.attributes('data-facet'))).toEqual([
      'priority',
    ])
    expect(lead.get('.facet-word').classes()).toContain('facet-word-hidden')
  })
})

describe('the words of a mark', () => {
  it('follows a change of language though it keeps what it has looked up', async () => {
    const plugin = i18n('en')
    const wrapper = mount(FacetMarks, {
      props: {
        surface: 'list',
        item: boardItem(1, 'backlog', { kind: 'bug' }),
        facets: ['kind'],
        filterable: true,
      },
      global: { plugins: [plugin] },
    })
    const name = () => wrapper.get('[data-facet="kind"]').attributes('aria-label')
    const english = name()
    expect(english).toContain('Bug')
    plugin.global.locale.value = 'ru'
    await nextTick()
    expect(name()).not.toBe(english)
    plugin.global.locale.value = 'en'
    await nextTick()
    expect(name()).toBe(english)
  })

  it('says a pressed glyph in its name and draws no second word for it', () => {
    const wrapper = marks({
      surface: 'list',
      item: boardItem(1, 'backlog', { kind: 'bug' }),
      facets: ['kind'],
      filterable: true,
    })
    const mark = wrapper.get('[data-facet="kind"]')
    expect(mark.attributes('aria-label')).toContain('Bug')
    expect(mark.find('.facet-word').exists()).toBe(false)
  })
})

/** The sign a tile draws after its executor's client glyph, by its state, or null for none. */
function signOf(wrapper: ReturnType<typeof marks>) {
  const sign = wrapper.find('[data-facet="holder"] .facet-session')
  return sign.exists()
    ? (sign.classes().find((name) => name.startsWith('session-sign-')) ?? 'unnamed')
    : null
}

/**
 * A tile's executor: its client's glyph, then the session's own sign, the one the side panel
 * and the graph draw for the same state, and its words as the hidden name and the hover.
 */
describe("a tile's executor", () => {
  const CLAUDE = 'claude (session 5937aa01-1234-4c00)'
  const executor = (live: unknown, claim: Partial<WorkItemBrief> = {}, locale?: 'en' | 'ru') =>
    marks(
      {
        item: boardItem(12, 'dev', { claim_ref: CLAUDE, claim_state: 'live', ...claim }),
        facets: ['holder'],
        context: live === undefined ? {} : { live },
      },
      locale,
    )

  it.each([
    [{ state: 'working' }, 'session-sign-working', 'Held by claude · work detected on this task'],
    [
      { state: 'waiting', long: false, asks: true },
      'session-sign-asks',
      'Held by claude · permission or an answer requested on this task',
    ],
    [
      { state: 'waiting', long: false, asks: false },
      'session-sign-waiting',
      'Held by claude — no work detected',
    ],
    [
      { state: 'held' },
      'session-sign-held',
      'Held by claude · session active, no work detected on this task',
    ],
  ])('draws %o as its client and the session’s sign, named in words', (live, sign, words) => {
    const wrapper = executor(live)
    const holder = wrapper.get('[data-facet="holder"]')
    // Claude's glyph, the one every surface draws for the client, at the line's size.
    const glyph = holder.get('svg.facet-glyph')
    const shapes = (svg: Pick<typeof glyph, 'findAll'>) =>
      svg.findAll('*').map((one) => [one.element.tagName, one.attributes('d')])
    expect(shapes(glyph)).toEqual(shapes(mount(Asterisk).get('svg')))
    expect([glyph.attributes('width'), glyph.attributes('height')]).toEqual(['14', '14'])
    expect(signOf(wrapper)).toBe(sign)
    // The sign is the shared one: its size and stroke, after the glyph, hidden from a reader.
    const svg = holder.get('.facet-session')
    expect(svg.classes()).toContain('session-sign')
    expect(svg.classes().includes('session-sign-idle')).toBe(sign === 'session-sign-waiting')
    expect(holder.findComponent(SessionSign).props('size')).toBe(14)
    expect(svg.attributes('aria-hidden')).toBe('true')
    expect(holder.get('.facet-word-hidden').text()).toBe(words)
    expect(hintOf(holder)).toBe(words)
    // None of the old marks is left: no dots, no bare ring. The client's glyph and the sign are
    // the only marks the holder draws.
    expect(holder.findAll('svg')).toHaveLength(2)
  })

  it('says a session asks in Russian apart from one that waits', () => {
    const asks = executor({ state: 'waiting', long: true, asks: true }, {}, 'ru')
    expect(asks.get('.facet-word-hidden').text()).toBe(
      'Держит claude · по задаче нужно разрешение или ответ',
    )
    const waits = executor({ state: 'waiting', long: true, asks: false }, {}, 'ru')
    expect(waits.get('.facet-word-hidden').text()).toBe('Держит claude — нет признаков работы')
  })

  it('draws no sign where no session is at work: idle, stale, silent, or a claim nobody proved', () => {
    expect(signOf(executor(undefined))).toBeNull()
    expect(signOf(executor({ state: 'working' }, { claim_state: 'stale' }))).toBeNull()
    expect(signOf(executor({ state: 'quiet', quiet_since: '2026-11-01T10:00:00Z' }))).toBeNull()
    const unproved = executor(undefined, { claim_ref: 'claude', claim_state: 'unconfirmed' })
    expect(unproved.find('[data-facet="holder"]').exists()).toBe(false)
  })
})
