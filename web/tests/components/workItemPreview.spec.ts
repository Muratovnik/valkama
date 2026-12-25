import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

/**
 * The hover card of a work item as a reader meets it, state by state: what it
 * prints, what it leaves out, and the sentences a screen reader hears instead.
 */
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import WorkItemPreview from '@/entities/work-item/components/WorkItemPreview.vue'
import { useWorkItemPreviewWords } from '@/entities/work-item/composables/useWorkItemPreviewWords.ts'
import type { WorkItemPreviewSubject } from '@/entities/work-item/composables/useWorkItemPreviewWords.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'
import { i18n as appI18n, messages, pluralRules } from '@/shared/i18n/index.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { boardItem } from '../fixtures/board.ts'
import { waitSeen } from '../fixtures/waits.ts'
import { present } from '../support/present.ts'

const i18n = (locale: 'en' | 'ru') =>
  createI18n({
    legacy: false,
    locale,
    messages,
    pluralRules,
    datetimeFormats: appI18n.global.datetimeFormats.value,
  })

const thisYear = new Date().getFullYear()
const UPDATED = new Date(thisYear, 10, 3, 22, 40).toISOString()
const CLOSED = new Date(thisYear, 10, 2, 18, 5).toISOString()
/** The list's date words for this year: month, day and time, no year. */
const day = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso))

const steps = (done: number, total: number) =>
  Array.from({ length: total }, (_, index) => ({
    id: `00000000-0000-4000-8000-00000000070${index}`,
    text: `Step ${index}`,
    done: index < done,
    claimed_by: '',
    done_by: '',
    by_previous_holder: false,
  }))

const item = (overrides: Partial<WorkItemBrief>, state: 'backlog' | 'dev' | 'done' = 'dev') =>
  boardItem(1394, state, { title: 'Show a short card on hover', updated_at: UPDATED, ...overrides })

const CLAIMED = item({
  kind: 'bug',
  claim_ref: 'claude (session f5f838f4-74fc-4a1b-9c2d-0123456789ab)',
  claim_state: 'live',
  checklist: steps(1, 5),
})
const CLOSED_ITEM = item(
  { claim_ref: '', last_claim_ref: 'claude', closed_at: CLOSED, checklist: steps(3, 3) },
  'done',
)

function card(subject: Partial<WorkItemPreviewSubject>, locale: 'en' | 'ru' = 'en') {
  return mount(WorkItemPreview, {
    attachTo: document.body,
    props: { reference: 'MAIN-1394', item: null, ...subject },
    global: { plugins: [i18n(locale)] },
  })
}

function spoken(subject: WorkItemPreviewSubject, locale: 'en' | 'ru' = 'en') {
  const Probe = defineComponent({
    setup() {
      const { describe } = useWorkItemPreviewWords()
      return () => h('p', describe(subject))
    },
  })
  return mount(Probe, { global: { plugins: [i18n(locale)] } }).text()
}

describe('WorkItemPreview', () => {
  it('shows a held item: reference, kind, state, title, holder as the board names it, steps, date', () => {
    const wrapper = card({ item: CLAIMED })
    expect(wrapper.get('.preview-reference').text()).toBe('MAIN-1394')
    expect(wrapper.get('[data-facet="kind"]').text()).toBe('Bug')
    expect(wrapper.get('.preview-head').text()).toContain('In progress')
    expect(wrapper.get('.preview-title').text()).toBe('Show a short card on hover')
    expect(wrapper.get('[data-facet="holder"]').text()).toBe('claude')
    expect(wrapper.get('[data-facet="steps"]').text()).toBe('1/5')
    expect(wrapper.get('time').text()).toBe(day(UPDATED, 'en'))
    expect(wrapper.get('time').attributes('datetime')).toBe(UPDATED)
  })

  it('gives each line one question: which item and its state, what it is, who holds it', () => {
    const wrapper = card({ item: { ...CLAIMED, priority: 'urgent' }, waitingOn: 'MAIN-12' })
    const parts = (line: string) =>
      wrapper
        .findAll(
          `[data-preview-part="${line}"] :is([data-facet], .preview-reference, .semantic-state)`,
        )
        .map((part) => part.attributes('data-facet') ?? part.classes()[0])
    expect(parts('head')).toEqual(['preview-reference', 'semantic-state'])
    expect(parts('about')).toEqual(['kind', 'priority', 'readiness'])
    expect(parts('facts')).toEqual(['holder', 'steps'])
  })

  it('prints nothing for nobody, no steps and an ordinary priority', () => {
    const wrapper = card({ item: item({ priority: 'medium' }, 'backlog') })
    expect(wrapper.find('[data-facet="holder"]').exists()).toBe(false)
    expect(wrapper.find('[data-facet="steps"]').exists()).toBe(false)
    expect(wrapper.find('[data-facet="priority"]').exists()).toBe(false)
    expect(wrapper.find('.preview-facts').exists()).toBe(false)
  })

  it('marks a stale claim as the tile does, beside the holder', () => {
    const wrapper = card({ item: item({ claim_ref: 'codex', claim_state: 'stale' }) })
    expect(wrapper.get('.preview-facts').text()).toContain('Stale claim')
    expect(wrapper.get('[data-facet="holder"]').attributes('data-tone')).toBe(
      wrapper.get('.preview-facts .semantic-state').attributes('data-tone'),
    )
  })

  it('shows a finished item’s former holder and its close, without steps', () => {
    const wrapper = card({ item: CLOSED_ITEM })
    expect(wrapper.get('[data-facet="holder"]').text()).toBe('Held by: claude')
    expect(wrapper.find('[data-facet="steps"]').exists()).toBe(false)
    expect(wrapper.get('time').text()).toBe(day(CLOSED, 'en'))
  })

  it('keeps a 200-letter title whole', () => {
    const title = 'Ж'.repeat(200)
    expect(
      card({ item: item({ title }) })
        .get('.preview-title')
        .text(),
    ).toBe(title)
  })

  it('says what an item waits on, and the space of an item from elsewhere', () => {
    const wrapper = card({
      item: item({}, 'backlog'),
      waitingOn: 'MAIN-12',
      space: 'Main',
    })
    expect(wrapper.get('[data-facet="readiness"]').text()).toBe('Waiting on MAIN-12')
    expect(wrapper.get('.preview-space').text()).toBe('Main')
    expect(wrapper.get('.preview-when time').text()).toBe(day(UPDATED, 'en'))
  })

  it.each([
    ['failed', 'Could not read the work item.'],
    ['missing', 'Task MAIN-1394 was not found.'],
    ['unavailable', "The work item's store is unavailable right now."],
  ] as const)('without an item (%s) the reference stands with one line', (failure, line) => {
    const wrapper = card({ failure })
    expect(wrapper.get('.preview-reference').text()).toBe('MAIN-1394')
    expect(wrapper.get('.preview-note').text()).toBe(line)
    expect(wrapper.find('.preview-title').exists()).toBe(false)
  })

  describe('while its item is read', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('holds its line empty for a read that answers inside the delay, then shows the item', async () => {
      const wrapper = card({})
      expect(wrapper.get('.preview-note').text()).toBe('')
      await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 1)
      expect(wrapper.get('.preview-note').text()).toBe('')
      await wrapper.setProps({ item: CLAIMED })
      expect(wrapper.get('.preview-title').text()).toBe(CLAIMED.title)
      expect(wrapper.find('.preview-note').exists()).toBe(false)
    })

    it('says the wait once it has lasted, counted from the read, and keeps it long enough to read', async () => {
      // The read began 120 ms before the card opened: the word is due 180 ms after it.
      const wrapper = card({ since: Date.now() - 120 })
      await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 121)
      expect(waitSeen(wrapper.get('.preview-note'))).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(waitSeen(wrapper.get('.preview-note'))).toBe(true)
      await wrapper.setProps({ item: CLAIMED })
      // The item that answered just after the word waits until the word has been read.
      expect(waitSeen(wrapper.get('.preview-note'))).toBe(true)
      expect(wrapper.find('.preview-title').exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS - 1)
      expect(wrapper.find('.preview-title').exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.get('.preview-title').text()).toBe(CLAIMED.title)
    })
  })

  it('hides its facts from assistive technology and brings hover text only to its controls', () => {
    const wrapper = card({ item: { ...CLAIMED, priority: 'urgent' }, waitingOn: 'MAIN-12' })
    for (const line of ['.preview-title', '.preview-facts', '.preview-when'])
      expect(wrapper.get(line).attributes('aria-hidden'), line).toBe('true')
    // Every mark of the head is hidden; the number's two buttons between them are not.
    const marks = wrapper.findAll('.preview-head .semantic-state')
    expect(marks.length).toBeGreaterThan(0)
    for (const mark of marks) expect(mark.element.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(wrapper.get('.head-reference').element.closest('[aria-hidden]')).toBeNull()
    expect(wrapper.attributes('aria-hidden')).toBeUndefined()
    expect(wrapper.findAll('[data-tooltip]').map((node) => node.element.tagName)).toEqual([
      'BUTTON',
      'BUTTON',
    ])
  })

  it('copies the exact attached preview rather than another card of the same number', async () => {
    const space_ref = { data_scope_id: '66666666-6666-4666-8666-666666666666', space_key: 'MAIN' }
    const target = { reference: 'MAIN-1394', space_ref, writable: false }
    const wrapper = card({ item: CLAIMED, target })
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    try {
      await wrapper.get('button.identity-link').trigger('click')
      expect(write).toHaveBeenCalledTimes(1)
      const route = parsePlatformRoute(present(write.mock.calls[0]?.[0], 'copied link'))
      expect(planningWorkItemRef(route.entity)).toEqual({ space_ref, reference: 'MAIN-1394' })
    } finally {
      write.mockRestore()
      wrapper.unmount()
    }
  })

  it('speaks in Russian with the same words as the board', () => {
    const wrapper = card({ item: CLOSED_ITEM }, 'ru')
    expect(wrapper.get('[data-facet="holder"]').text()).toBe('Исполнитель: claude')
    expect(wrapper.get('time').text()).toBe(day(CLOSED, 'ru'))
  })
})

describe('what a screen reader hears', () => {
  it('reads the card as sentences, in the order it is drawn', () => {
    expect(spoken({ reference: 'MAIN-1394', item: CLAIMED })).toBe(
      `In progress. Show a short card on hover. Bug. Held by claude. Conditions: 1 of 5. Updated ${day(UPDATED, 'en')}.`,
    )
  })

  it('says a finished item’s former holder and its close, and a stale claim', () => {
    expect(spoken({ reference: 'MAIN-1394', item: CLOSED_ITEM })).toBe(
      `Done. Show a short card on hover. Held by: claude. Closed ${day(CLOSED, 'en')}.`,
    )
    expect(
      spoken({ reference: 'MAIN-1394', item: item({ claim_ref: 'codex', claim_state: 'stale' }) }),
    ).toContain('Held by codex. Stale claim.')
  })

  it('names the space of an item from elsewhere, in its order, and never as a project', () => {
    const from = { reference: CLAIMED.reference, item: CLAIMED, space: 'Main' }
    expect(spoken(from)).toContain(`Conditions: 1 of 5. Space Main. Updated ${day(UPDATED, 'en')}.`)
    expect(spoken(from)).not.toContain('Project')
    expect(spoken(from, 'ru')).toContain('Пространство Main')
    expect(spoken(from, 'ru')).not.toContain('Проект')
  })

  it('says what the card says when there is no item', () => {
    expect(spoken({ reference: 'MAIN-77', item: null, failure: 'missing' })).toBe(
      'Task MAIN-77 was not found.',
    )
    expect(spoken({ reference: 'MAIN-77', item: null }, 'ru')).toBe('Загрузка')
  })
})
