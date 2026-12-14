/**
 * The list's rows as one composite: a single Tab stop that follows the row last
 * focused, arrows, Home/End and Page Up/Down that walk the rows, and Enter or a
 * click anywhere in a row that opens a card; and the head that offers a narrow
 * list's folded orders as one choice.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import WorkItemList from '@/widgets/work-item-views/components/WorkItemList.vue'
import WorkItemListHead from '@/widgets/work-item-views/components/WorkItemListHead.vue'
import { LIST_COLUMNS } from '@/widgets/work-item-views/utils/listColumns.ts'
import type { Level } from '@/widgets/work-item-views/utils/listColumns.ts'

import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { i18n as appI18n } from '@/shared/i18n/index.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import { boardItem } from '../fixtures/board.ts'
import { atListWidth } from '../fixtures/listRoom.ts'
import { keptOrder } from '../support/listOrder.ts'
import { i18n } from '../support/workItemBoardHarness.ts'

/** `ChoiceSelect` is generic over its options, which test-utils cannot read its props through. */
interface ChoiceProps {
  modelValue: string
  options: readonly ChoiceOption[]
}

// Sorted by number for the reader's sake: the list sorts by Updated, and these
// were updated in the order of their numbers, so the newest leads.
const items = [1, 2, 3, 4].map((number) =>
  boardItem(number, 'backlog', { updated_at: `2026-10-0${number}T10:00:00Z` }),
)

async function list() {
  const host = keptOrder()
  const wrapper = host.hold(
    mount(WorkItemList, {
      attachTo: document.body,
      props: { items, links: [], ...host.props },
      global: { plugins: [i18n()] },
    }),
  )
  // The list listens once for all its rows, from the moment it is in the page.
  await flushPromises()
  return wrapper
}

const buttons = (wrapper: Awaited<ReturnType<typeof list>>) =>
  wrapper.findAll<HTMLButtonElement>('tbody .list-open')
const focusedReference = () => document.activeElement?.textContent?.trim()
const press = (key: string, extra: KeyboardEventInit = {}) =>
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }),
  )

describe('the list rows', () => {
  it('keeps the open card distinct from the row reached by the keyboard', async () => {
    const wrapper = await list()
    const opened = items[0]!
    await wrapper.setProps({ selectedId: opened.work_item_id })
    buttons(wrapper)[0]!.element.focus()
    await flushPromises()
    const current = wrapper.get('tr[aria-current="true"]')
    expect(current.text()).toContain(opened.reference)
    expect(current.text()).toContain('Open in next pane')
    expect(document.activeElement).toBe(buttons(wrapper)[0]!.element)
    await wrapper.setProps({ selectedId: null })
    expect(wrapper.find('tr[aria-current="true"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Open in next pane')
    wrapper.unmount()
  })

  it('are one Tab stop, the first row until another is focused', async () => {
    const wrapper = await list()
    const stops = buttons(wrapper).filter((button) => button.attributes('tabindex') === '0')
    expect(stops.map((button) => button.text())).toEqual(['MAIN-4'])
    buttons(wrapper)[2].element.focus()
    await wrapper.vm.$nextTick()
    const after = buttons(wrapper).filter((button) => button.attributes('tabindex') === '0')
    expect(after.map((button) => button.text())).toEqual(['MAIN-2'])
  })

  it('walk with the arrows, Home and End, stop at the end, and go up into the head', async () => {
    const wrapper = await list()
    buttons(wrapper)[0].element.focus()
    press('ArrowDown')
    expect(focusedReference()).toBe('MAIN-3')
    press('End')
    expect(focusedReference()).toBe('MAIN-1')
    press('ArrowDown')
    expect(focusedReference()).toBe('MAIN-1')
    press('Home')
    expect(focusedReference()).toBe('MAIN-4')
    // Above the first row is the head, the sort over the reference, and ↓ comes back.
    press('ArrowUp')
    expect(focusedReference()).toBe('Ref')
    press('ArrowDown')
    expect(focusedReference()).toBe('MAIN-4')
    // A modified arrow is someone else's shortcut.
    press('ArrowDown', { shiftKey: true })
    expect(focusedReference()).toBe('MAIN-4')
    await wrapper.vm.$nextTick()
    expect(buttons(wrapper)[0].attributes('tabindex')).toBe('0')
  })

  it('open the focused row’s card', async () => {
    const wrapper = await list()
    await buttons(wrapper)[1].trigger('click')
    expect(wrapper.emitted('open')).toEqual([['MAIN-3']])
  })

  it('page down and up a screen of rows, and at least one', async () => {
    const wrapper = await list()
    buttons(wrapper)[0].element.focus()
    // The test page lays nothing out, so a screen here is one row.
    const event = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
    document.activeElement?.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(focusedReference()).toBe('MAIN-3')
    press('PageUp')
    expect(focusedReference()).toBe('MAIN-4')
    press('PageUp')
    expect(focusedReference()).toBe('MAIN-4')
  })

  it('open a card from a click anywhere in the row, from its reference', async () => {
    const wrapper = await list()
    await wrapper.findAll('tbody .list-name')[1].trigger('click')
    expect(wrapper.emitted('open')).toEqual([['MAIN-3']])
    // Focused, so that closing the card comes back to this row.
    expect(focusedReference()).toBe('MAIN-3')
  })

  it('leave a click that ends a text selection, or one on a heading, alone', async () => {
    const wrapper = await list()
    const name = wrapper.findAll('tbody .list-name')[1]
    const range = document.createRange()
    range.selectNodeContents(name.element)
    document.getSelection()?.addRange(range)
    await name.trigger('click')
    document.getSelection()?.removeAllRanges()
    await wrapper.get('thead .list-sort').trigger('click')
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('keep the Tab stop on the row a new order moved', async () => {
    const wrapper = await list()
    buttons(wrapper)[1].element.focus()
    await wrapper.get('thead .list-sort').trigger('click')
    const stops = buttons(wrapper).filter((button) => button.attributes('tabindex') === '0')
    expect(stops.map((button) => button.text())).toEqual(['MAIN-3'])
  })

  it('show the steps as a fraction under their heading, and a year only when it is not this one', async () => {
    const year = new Date().getFullYear()
    const wrapper = mount(WorkItemList, {
      props: {
        items: [
          boardItem(7, 'backlog', {
            updated_at: `${year}-03-04T10:00:00Z`,
            checklist: [
              {
                id: 'a',
                text: 'one',
                done: true,
                claimed_by: '',
                done_by: '',
                by_previous_holder: false,
              },
              {
                id: 'b',
                text: 'two',
                done: false,
                claimed_by: '',
                done_by: '',
                by_previous_holder: false,
              },
            ],
          }),
          boardItem(8, 'backlog', { updated_at: `${year - 1}-03-04T10:00:00Z` }),
        ],
        links: [],
      },
      // The application's own formats, which name the shortened date.
      global: { plugins: [appI18n] },
    })
    await flushPromises()
    const [recent, older] = wrapper.findAll('tbody tr').map((row) => row.findAll('td'))
    expect(recent[6].text()).toBe('1/2')
    expect(recent[7].text()).toContain('Mar')
    expect(recent[7].text()).not.toContain(String(year))
    expect(older[6].text()).toBe('—')
    expect(older[7].text()).toContain(String(year - 1))
  })
})

const OTHER = '00000000-0000-4000-8000-000000009999'

async function rows(rowItems: WorkItemBrief[], links: PlanningEdge[] = []) {
  const wrapper = mount(WorkItemList, {
    attachTo: document.body,
    props: { items: rowItems, links },
    global: { plugins: [i18n()] },
  })
  await flushPromises()
  return wrapper
}
const cells = (wrapper: Awaited<ReturnType<typeof rows>>, index: number) =>
  wrapper.findAll('tbody tr')[index].findAll('td')

describe('the facets a list row prints', () => {
  it('says nobody holds an unheld item with a dash, never that it is workable', async () => {
    const wrapper = await rows([boardItem(1, 'backlog', { workable: true })])
    const holder = cells(wrapper, 0)[5]
    expect(holder.text()).toBe('—')
    expect(wrapper.get('tbody').text()).not.toContain('Workable')
  })

  it('says who held a closed item although its close ended the claim', async () => {
    const wrapper = await rows([
      boardItem(1, 'done', { last_claim_ref: 'claude (session 5937aa01-1234-4c00)' }),
      boardItem(2, 'done', { last_claim_ref: null }),
    ])
    expect(cells(wrapper, 0)[5].text()).toBe('Previously responsible: claude · 5937aa01-1234')
    expect(cells(wrapper, 1)[5].text()).toBe('—')
  })

  it('leads every reference with one kind slot, filled or not, and drops the kind word', async () => {
    const wrapper = await rows([
      boardItem(1, 'backlog', { kind: 'improvement', priority: 'urgent' }),
      boardItem(2, 'backlog', { kind: 'task', priority: 'medium' }),
    ])
    for (const index of [0, 1])
      expect(cells(wrapper, index)[0].findAll('.list-slot')).toHaveLength(1)
    const glyphs = (index: number) =>
      cells(wrapper, index)[0]
        .findAll('.facet-mark')
        .map((mark) => mark.attributes('data-facet'))
    // The priority column says the priority, so the reference leads with the kind alone.
    expect(glyphs(0)).toEqual(['kind'])
    expect(glyphs(1)).toEqual([])
    // The kind is the glyph; the title says only the title.
    expect(cells(wrapper, 0)[1].text()).toBe('Item 1')
  })

  it('says each priority once a row: its word in the column, and no glyph beside the reference', async () => {
    const wrapper = await rows([
      boardItem(1, 'backlog', { priority: 'medium' }),
      boardItem(2, 'backlog', { priority: 'high' }),
      boardItem(3, 'backlog', { priority: 'low' }),
    ])
    const medium = cells(wrapper, 0)[4].get('.facet-mark')
    expect(medium.text()).toBe('Medium')
    expect(medium.classes()).toContain('quiet')
    for (const [index, word, tone] of [
      [1, 'High', 'warning'],
      [2, 'Low', 'neutral'],
    ] as const) {
      const column = cells(wrapper, index)[4].get('.facet-mark')
      expect(column.text()).toBe(word)
      // The word alone, in the tone its glyph has where the column folds away.
      expect(column.classes()).toContain('facet-word-alone')
      expect(column.attributes('data-tone')).toBe(tone)
      const glyphs = wrapper
        .findAll('tbody tr')
        [index].findAll('.facet-mark[data-facet="priority"] .facet-glyph')
      expect(glyphs).toHaveLength(0)
    }
    for (const index of [0, 1, 2])
      expect(cells(wrapper, index)[4].find('.facet-glyph').exists()).toBe(false)
  })

  it('where the priority column folds away, its glyph follows the reference, after the kind', async () => {
    // A list of 700px folds the goal and stage, the state, the priority and the holder columns.
    await atListWidth(700, async () => {
      const wrapper = await rows([boardItem(1, 'backlog', { kind: 'bug', priority: 'urgent' })])
      const head = cells(wrapper, 0)[0]
        .findAll('[data-facet], .list-open')
        .map((part) => part.attributes('data-facet') ?? 'reference')
      expect(head).toEqual(['kind', 'reference', 'priority'])
      wrapper.unmount()
    })
  })

  it('filters by a glyph without opening the row, and keeps the row one Tab stop', async () => {
    const wrapper = await rows([boardItem(1, 'backlog', { kind: 'bug', priority: 'high' })])
    const kind = cells(wrapper, 0)[0].get('[data-facet="kind"]')
    expect(kind.element.tagName).toBe('BUTTON')
    expect(kind.attributes('tabindex')).toBe('-1')
    await kind.trigger('click')
    expect(wrapper.emitted('filter')).toEqual([[{ facet: 'kind', value: 'bug' }]])
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('names what an item waits on, a blocker in another space included', async () => {
    const link: PlanningEdge = {
      from: OTHER,
      to: boardItem(1).work_item_id,
      kind: 'blocks',
      reference: 'OTH-7',
      state_name: 'Review',
      state_category: 'review',
      is_terminal: false,
      state_unavailable: null,
    }
    const wrapper = await rows([boardItem(1)], [link])
    expect(cells(wrapper, 0)[1].text()).toContain('Waiting on OTH-7')
    await wrapper.setProps({
      links: [{ ...link, state_name: 'Done', state_category: 'completed', is_terminal: true }],
    })
    expect(cells(wrapper, 0)[1].text()).not.toContain('Waiting on')
  })
})

describe('the list head on a narrow list', () => {
  const folded = LIST_COLUMNS.filter((column) => !['reference', 'title'].includes(column.key))

  function head(sortKey: (typeof LIST_COLUMNS)[number]['key'], level: Level = 'narrow') {
    return mount(WorkItemListHead, {
      props: {
        columns: LIST_COLUMNS.filter((column) => !folded.includes(column)),
        folded,
        level,
        sort: { key: sortKey, descending: true },
      },
      global: { plugins: [i18n()] },
    })
  }

  it('offers the folded columns as one choice rather than a run of buttons', () => {
    const wrapper = head('title')
    expect(wrapper.findAll('.list-sort').map((sort) => sort.text())).toEqual(['Ref', 'Title'])
    const choice = wrapper.getComponent(ChoiceSelect)
    expect((choice.props() as ChoiceProps).options.map((option) => option.value)).toEqual(
      folded.map((column) => column.key),
    )
    // Nothing to turn over until a folded order is the list's.
    expect((choice.props() as ChoiceProps).modelValue).toBe('')
    choice.vm.$emit('update:modelValue', 'priority')
    expect(wrapper.emitted('sort')).toEqual([[{ key: 'priority', descending: true }]])
  })

  it('turns a chosen folded order over from the same choice', () => {
    const wrapper = head('updated')
    const choice = wrapper.getComponent(ChoiceSelect)
    expect((choice.props() as ChoiceProps).modelValue).toBe('updated')
    const turn = (choice.props() as ChoiceProps).options.at(-1)
    expect(turn?.label).toBe('Sort ascending')
    choice.vm.$emit('update:modelValue', turn?.value)
    expect(wrapper.emitted('sort')).toEqual([[{ key: 'updated', descending: false }]])
  })

  it('keeps one choice of order through every level, hidden where the folded sorts are buttons', async () => {
    const wrapper = head('title')
    const choice = wrapper.get('.list-sort-choice').element
    expect(choice.hasAttribute('hidden')).toBe(false)
    for (const level of ['full', 'wide', 'narrow', 'bare'] as const) {
      await wrapper.setProps({ level })
      expect(wrapper.get('.list-sort-choice').element, level).toBe(choice)
      expect(choice.hasAttribute('hidden'), level).toBe(level === 'full' || level === 'wide')
    }
  })

  it('shows its words in every level but the last, which bares the choice to its chevron', () => {
    const named = head('title').get('.list-sort-choice')
    expect(named.classes()).not.toContain('bare')
    expect(named.get('.choice-value').classes()).not.toContain('visually-hidden')
    expect(named.get('.choice-trigger').attributes('aria-describedby')).toBeUndefined()
    const bare = head('title', 'bare').get('.list-sort-choice')
    expect(bare.classes()).toContain('bare')
    // The words stay the value assistive technology reads, and the hint says them.
    expect(bare.get('.choice-value').classes()).toContain('visually-hidden')
    expect(bare.get('.choice-value').text()).toBe('Order')
    const trigger = bare.get('.choice-trigger')
    expect(trigger.attributes('aria-label')).toBe('Sort by')
    expect(trigger.attributes('aria-describedby')).toBeTruthy()
  })
})
