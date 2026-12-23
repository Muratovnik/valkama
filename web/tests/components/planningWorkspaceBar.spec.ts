/**
 * The bar above the work: one row of controls named from the keyboard, and one
 * line of state that answers the filter. The layout itself — one row at 1440
 * and 1024, what folds on a phone — is the browser suite's, which has widths.
 * The view's menu is read through the entries it is handed; the menu itself, its
 * keys and its focus, is `VMenu`'s (`ui-menu.spec.ts`).
 */
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import PlanningWorkspaceBar from '@/pages/planning/PlanningWorkspaceBar.vue'

import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { messages, pluralRules } from '@/shared/i18n/index.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

const COUNTS = { elsewhere: 0, matchedClosed: 0, matchedOpen: 2, open: 2, total: 3 }

/** The view's menu as the bar hands it over: its name and its entries, each to be chosen. */
const MenuStub = defineComponent({
  name: 'VMenu',
  props: {
    entries: { type: Array as () => MenuEntry[], required: true },
    label: { type: String, required: true },
  },
  template: '<div class="menu-stub" :aria-label="label"><slot name="trigger" /></div>',
})

function bar(
  props: Partial<InstanceType<typeof PlanningWorkspaceBar>['$props']> = {},
  locale = 'en',
) {
  const wrapper = mount(PlanningWorkspaceBar, {
    attachTo: document.body,
    props: {
      'busy': false,
      'categories': ['triage', 'active'] as const,
      'chain': null,
      'counts': COUNTS,
      'countsOnStage': true,
      'filter': EMPTY_WORK_FILTER,
      'filtered': false,
      'grouping': 'none' as const,
      'items': [],
      'stored': true,
      'routeState': undefined,
      'viewPlace': 'scope:MAIN',
      'view': 'kanban' as const,
      'writable': true,
      'onUpdate:filter': (next: WorkFilter) => wrapper.setProps({ filter: next }),
      ...props,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale, messages, pluralRules })],
      stubs: { VMenu: MenuStub },
    },
  })
  return wrapper
}

function viewMenu(wrapper: ReturnType<typeof bar>) {
  const menus = wrapper.findAllComponents(MenuStub)
  const entries = menus.find((menu) => menu.props('label') === 'View')?.props('entries') ?? []
  const grouping = menus
    .flatMap((menu) => menu.props('entries'))
    .find((entry) => entry.key === 'grouping')
  return { entries, grouping: grouping?.kind === 'choice' ? grouping : undefined }
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('the work bar', () => {
  it('shows a pending form and ignores repeated clicks', async () => {
    const wrapper = bar({ reading: true, creating: true })
    const action = wrapper.get('.workspace-action')
    expect(action.text()).toContain('Opening form')
    expect(action.attributes('aria-busy')).toBe('true')
    await action.trigger('click')
    expect(wrapper.emitted('create')).toBeUndefined()
    await wrapper.setProps({ creating: false })
    await action.trigger('click')
    expect(wrapper.emitted('create')).toHaveLength(1)
    wrapper.unmount()
  })

  it('claims no missing right while the store is still being asked', async () => {
    const wrapper = bar({ writable: false, accessPending: true })
    expect(wrapper.find('.workspace-note').exists()).toBe(false)
    // The action keeps its place in the row, so nothing moves when the answer comes.
    expect(wrapper.get('.workspace-action').classes()).toContain('workspace-action-awaited')
    await wrapper.setProps({ accessPending: false })
    expect(wrapper.find('.workspace-note').exists()).toBe(true)
    expect(wrapper.find('.workspace-action').exists()).toBe(false)
    wrapper.unmount()
  })

  it('holds one view menu, one filter field and the action in one row', () => {
    const wrapper = bar()
    const row = wrapper.get('.workspace-tools')
    expect(row.findAll('.menu-stub')).toHaveLength(3)
    expect(row.find('[role="radiogroup"]').exists()).toBe(false)
    expect(row.get('button[aria-label="View: Kanban"]').text()).toBe('Kanban')
    expect(row.get('input[role="combobox"]').attributes('aria-label')).toBe('Filter work')
    // The view leads, then what is looked for in it and the filters, then how the view is
    // arranged and kept.
    const controls = [
      '.menu-stub[aria-label="View"]',
      'input[role="combobox"]',
      '.filter-trigger',
      '.menu-stub[aria-label="Grouping"]',
      '.menu-stub[aria-label="Saved views"]',
      '.workspace-action',
    ].map((selector) => row.get(selector).element)
    for (const [index, control] of controls.slice(1).entries())
      expect(controls[index]?.compareDocumentPosition(control)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    // Presets and individual grouping values stay out of the row.
    const buttons = row.findAll('button').map((button) => button.text())
    for (const word of ['Workable', 'Has an assignee', 'Has a holder', 'Assigned', 'By goal'])
      expect(buttons).not.toContain(word)
    // The one primary action ends the row, not the line of state under it.
    expect(row.get('.workspace-action').text()).toBe('+New task')
    expect(wrapper.get('.workspace-status').find('.workspace-action').exists()).toBe(false)
    // No queue of five segments beside a search: the filter is one model.
    expect(wrapper.find('[aria-label="Work queue"]').exists()).toBe(false)
  })

  it('says how many filters are on at their button and nowhere else, and takes them out there', async () => {
    const filter: WorkFilter = {
      text: 'x',
      asked: true,
      closed: { period: 'today', from: '', to: '' },
      labels: ['ui'],
      not: { labels: ['old'] },
    }
    const wrapper = bar({ filtered: true, filter })
    const trigger = wrapper.get('.filter-trigger')
    // The text is in the field and is no filter of the panel.
    expect(trigger.text()).toBe('Filters4')
    expect(trigger.attributes('aria-label')).toBe('Filters, 4 on')
    for (const words of ['Waiting for my answer', 'Closed today', 'Label', 'old'])
      expect(wrapper.text()).not.toContain(words)
    await wrapper.get('button[aria-label="Reset filters"]').trigger('click')
    expect(wrapper.emitted<[WorkFilter]>('update:filter')?.at(-1)?.[0]).toEqual({ text: 'x' })
    expect(wrapper.get('.filter-trigger').text()).toBe('Filters')
    expect(wrapper.find('button[aria-label="Reset filters"]').exists()).toBe(false)
    // The cross went with the filters; the focus is on the button beside it, not on the page.
    expect(document.activeElement).toBe(wrapper.get('.filter-trigger').element)
  })

  it('offers the groupings of the current view and omits arrangement on the graph', async () => {
    const wrapper = bar({ grouping: 'goal', sort: { key: 'queue', descending: false } })
    expect(wrapper.find('button[aria-label="Sort: Queue order…"]').exists()).toBe(true)
    const { grouping } = viewMenu(wrapper)
    expect(grouping).toMatchObject({ label: 'Grouping', value: 'goal' })
    expect(grouping?.options.map((option) => option.label)).toEqual(['No grouping', 'By goal'])
    grouping?.select('none')
    expect(wrapper.emitted('group')).toEqual([['none']])
    await wrapper.setProps({ grouping: 'none' })
    expect(viewMenu(wrapper).grouping?.value).toBe('none')
    viewMenu(wrapper).grouping?.select('goal')
    expect(wrapper.emitted('group')).toEqual([['none'], ['goal']])
    await wrapper.setProps({ view: 'list', groupings: ['none', 'goal', 'project'] })
    expect(viewMenu(wrapper).grouping?.options.map((option) => option.label)).toEqual([
      'No grouping',
      'By goal',
      'By project',
    ])
    await wrapper.setProps({ view: 'graph', grouping: null, groupings: [], sort: null })
    const graph = viewMenu(wrapper)
    expect(graph.grouping).toBeUndefined()
    expect(graph.entries.map((entry) => entry.key)).toEqual(['mode'])
    expect(wrapper.find('button[aria-label^="Sort:"]').exists()).toBe(false)
    expect(wrapper.findAllComponents(MenuStub).map((menu) => menu.props('label'))).toEqual([
      'View',
      'Saved views',
    ])
    expect(wrapper.get('[data-workspace-view]').text()).toBe('Graph')
  })

  it('switches modes independently from grouping and saved views', async () => {
    const wrapper = bar()
    expect(wrapper.findAllComponents(MenuStub).map((menu) => menu.props('label'))).toEqual([
      'View',
      'Grouping',
      'Saved views',
    ])
    const { entries } = viewMenu(wrapper)
    const mode = entries[0]
    if (mode?.kind !== 'choice') throw new Error('Missing view modes')
    expect(mode).toMatchObject({ key: 'mode', value: 'kanban', label: 'View' })
    expect(mode.options.map((option) => option.label)).toEqual(['Kanban', 'List', 'Graph'])
    mode.select('list')
    expect(wrapper.emitted('view')).toEqual([['list']])
    await wrapper.setProps({ view: 'list' })
    expect(viewMenu(wrapper).entries[0]).toMatchObject({ value: 'list' })
    expect(wrapper.get('button[aria-label="View: List"]').text()).toBe('List')
  })

  it.each([
    ['en', 2, 3, '2 open of 3'],
    ['ru', 1, 3, '1\u{A0}открытая из 3'],
    // The few form of the adjective agrees with the nominative count: «3 открытые».
    ['ru', 3, 30, '3\u{A0}открытые из 30'],
    ['ru', 21, 30, '21\u{A0}открытая из 30'],
  ])('says how much is open, unfiltered (%s, %i)', (locale, open, total, line) => {
    const wrapper = bar({ counts: { ...COUNTS, open, total } }, locale)
    expect(wrapper.get('.workspace-figures').text()).toBe(line)
  })

  it.each([
    ['en', false, '2 open of 3 and 2 from other spaces'],
    ['ru', false, '2\u{A0}открытые из 3 и 2 из других пространств'],
    ['en', true, '2 of 2 open and 2 from other spaces'],
    ['ru', true, '2 из 2\u{A0}открытых и 2 из других пространств'],
  ] as const)(
    'says another space’s cards apart from this space’s work (%s, filtered: %s)',
    (locale, filtered, line) => {
      const filter = filtered ? { text: 'x' } : EMPTY_WORK_FILTER
      const wrapper = bar({ counts: { ...COUNTS, elsewhere: 2 }, filter, filtered }, locale)
      expect(wrapper.get('.workspace-figures').text()).toBe(line)
    },
  )

  it.each([
    ['en', [42, 319, 0], '42 of 319 open'],
    ['en', [5, 319, 2], '5 of 319 open · 2 closed'],
    ['ru', [42, 319, 0], '42 из 319\u{A0}открытых'],
    ['ru', [1, 21, 1], '1 из 21\u{A0}открытой · 1\u{A0}закрытая'],
    // With nothing open let through, the closed ones that came with it are said.
    ['en', [0, 319, 1], '1 closed · 0 of 319 open'],
    ['en', [0, 319, 3], '3 closed · 0 of 319 open'],
    ['ru', [0, 319, 1], '1\u{A0}закрытая · 0 из 319\u{A0}открытых'],
    ['ru', [0, 319, 2], '2\u{A0}закрытые · 0 из 319\u{A0}открытых'],
    ['ru', [0, 319, 5], '5\u{A0}закрытых · 0 из 319\u{A0}открытых'],
    ['ru', [0, 319, 21], '21\u{A0}закрытая · 0 из 319\u{A0}открытых'],
    // Nothing let through is a number too, not the open count it is out of.
    ['en', [0, 319, 0], '0 of 319 open'],
    ['ru', [0, 319, 0], '0 из 319\u{A0}открытых'],
    // The word agrees with the open count it follows, not with what matched.
    ['ru', [2, 21, 0], '2 из 21\u{A0}открытой'],
  ] as const)(
    'answers the filter (%s, %j: let through, open, closed let through)',
    (locale, [matchedOpen, open, matchedClosed], line) => {
      const wrapper = bar(
        {
          counts: { ...COUNTS, matchedClosed, matchedOpen, open },
          filter: { text: 'x' },
          filtered: true,
        },
        locale,
      )
      expect(wrapper.get('.workspace-figures').text()).toBe(line)
    },
  )

  it.each([
    ['en', { period: 'today' }, [0, 0], 'Closed 0'],
    ['ru', { period: 'week' }, [0, 3], 'Закрыто 3'],
    ['ru', { period: 'today', event: 'created' }, [0, 0], 'Создано 0'],
    ['en', { period: 'week', event: 'created' }, [2, 1], 'Created 3'],
  ] as const)(
    'counts the selected date event in %s even with no matches (%j)',
    (locale, closed, [matchedOpen, matchedClosed], expected) => {
      const wrapper = bar(
        {
          counts: { ...COUNTS, matchedOpen, matchedClosed },
          filter: { text: '', closed: { from: '', to: '', ...closed } },
          filtered: true,
        },
        locale,
      )
      expect(wrapper.get('.workspace-figures').text()).toBe(expected)
    },
  )

  it('marks a negated value in the menu as in the filter, and a press takes it out', async () => {
    const wrapper = bar({
      filter: { text: '', not: { kind: ['bug'] } },
      filtered: true,
      items: [],
    })
    await wrapper.get('input[role="combobox"]').trigger('keydown', { key: 'ArrowDown' })
    const kind = wrapper.findAll('[role="option"]').find((option) => option.text() === 'Kind')
    await kind?.trigger('click')
    const bug = wrapper.findAll('[role="option"]').find((option) => option.text() === 'Bug')
    expect(bug?.attributes('aria-selected')).toBe('true')
    expect(bug?.attributes('aria-label')).toBe('Bug, excluded')
    await bug?.trigger('click')
    expect(wrapper.emitted<[WorkFilter]>('update:filter')?.at(-1)?.[0]).toEqual({ text: '' })
  })

  it('says when the address cannot keep the whole filter', () => {
    const wrapper = bar({ stored: false, filtered: true, filter: { text: 'x' } })
    expect(wrapper.text()).toContain('a reload keeps only part of it')
  })

  it('names the chain with the number the counts give, and leaves it on request', async () => {
    const wrapper = bar({ chain: { reference: 'MAIN-1', scope: 'chain' } })
    const chip = wrapper.get('.workspace-chip')
    expect(chip.text()).toBe('With discoveries · MAIN-1 · 3')
    expect(wrapper.get('.workspace-figures').text()).toBe('2 open of 3')
    await chip.trigger('click')
    expect(wrapper.emitted('exit-chain')).toHaveLength(1)
  })

  it('names the one project the address narrows the space to, and leaves it on request', async () => {
    const wrapper = bar({ narrowed: { id: 'alpha', name: 'Alpha' } })
    const chip = wrapper.get('.workspace-chip')
    expect(chip.text()).toBe('Project: Alpha')
    await chip.trigger('click')
    expect(wrapper.emitted('exit-project')).toHaveLength(1)
    await wrapper.setProps({ narrowed: undefined })
    expect(wrapper.find('.workspace-chip').exists()).toBe(false)
  })

  it.each([
    [
      'a filter over a view that says no counts',
      { view: 'list' as const, countsOnStage: false, filtered: true, filter: { text: 'x' } },
    ],
    ['work a filter found and the view leaves out', { filtered: true, revealTarget: 'triage' }],
    ['one project', { narrowed: { id: 'alpha', name: 'Alpha' } }],
    ['a chain', { chain: { reference: 'MAIN-1', scope: 'chain' as const } }],
    ['a way back', { returnLabel: 'Back to the filter' }],
    ['a filter the address cannot keep', { stored: false }],
    ['a store that cannot be written', { writable: false }],
  ])(
    'gives the line of state no room while it has nothing to say, and some with %s',
    async (_, props) => {
      const wrapper = bar()
      expect(wrapper.get('.workspace-status').attributes('data-quiet')).toBe('true')
      await wrapper.setProps(props)
      expect(wrapper.get('.workspace-status').attributes('data-quiet')).toBeUndefined()
    },
  )

  it('passes the filter’s search over every project up to the page', async () => {
    const wrapper = bar()
    await wrapper.get('input[role="combobox"]').setValue('MAIN-9')
    const row = wrapper
      .findAll('[role="option"]')
      .find((option) => option.text() === 'Search for “MAIN-9” in all projects')
    await row?.trigger('click')
    expect(wrapper.emitted('find')).toEqual([['MAIN-9']])
  })
})
