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

const COUNTS = { elsewhere: 0, held: 1, matchedClosed: 0, matchedOpen: 2, open: 2, total: 3 }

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
      'exclusion': null,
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
    const menu = row.get('.menu-stub[aria-label="View"]').element
    const field = row.get('input[role="combobox"]').element
    expect(menu.compareDocumentPosition(field)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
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

  it('shows each applied condition once and keeps its controls in the panel', () => {
    const wrapper = bar({
      filtered: true,
      filter: { text: '', asked: true, closed: { period: 'today', from: '', to: '' } },
    })
    expect(wrapper.get('input[role="combobox"]').attributes('placeholder')).toBe(
      'Search by reference or title',
    )
    const buttons = wrapper
      .get('header')
      .findAll('button')
      .map((button) => button.text())
    expect(buttons.filter((word) => word === 'Filters')).toHaveLength(1)
    expect(buttons.filter((word) => word === 'Waiting for my answer')).toHaveLength(1)
    expect(wrapper.get('[aria-label="Remove from filter: Waiting for my answer"]').text()).toBe(
      'Waiting for my answer',
    )
    expect(wrapper.get('[aria-label="Remove from filter: Closed today"]').text()).toBe(
      'Closed today',
    )
    expect(wrapper.find('[aria-label="Period"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Date event"]').exists()).toBe(false)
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

  it('switches modes independently from grouping, saved views and task actions', async () => {
    const wrapper = bar({ bulk: true })
    expect(wrapper.findAllComponents(MenuStub).map((menu) => menu.props('label'))).toEqual([
      'View',
      'Grouping',
      'Saved views',
    ])
    await wrapper.get('button[aria-label="Bulk edit tasks…"]').trigger('click')
    expect(wrapper.emitted('bulk')).toEqual([[]])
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
    ['en', true, '2 of 2 open and 2 from other spaces · Reset'],
    ['ru', true, '2 из 2\u{A0}открытых и 2 из других пространств · Сбросить'],
  ] as const)(
    'says another space’s cards apart from this space’s work (%s, filtered: %s)',
    (locale, filtered, line) => {
      const filter = filtered ? { text: 'x' } : EMPTY_WORK_FILTER
      const wrapper = bar({ counts: { ...COUNTS, elsewhere: 2 }, filter, filtered }, locale)
      expect(wrapper.get('.workspace-figures').text()).toBe(line)
    },
  )

  it.each([
    ['en', 1, 'Goals and stages outside columns: 1 (1 open)'],
    ['en', 2, 'Goals and stages outside columns: 2 (1 open)'],
    ['ru', 1, 'Цели и этапы вне колонок: 1 (открытых: 1)'],
    ['ru', 2, 'Цели и этапы вне колонок: 2 (открытых: 1)'],
    ['ru', 5, 'Цели и этапы вне колонок: 5 (открытых: 1)'],
    ['ru', 21, 'Цели и этапы вне колонок: 21 (открытых: 1)'],
  ] as const)('says how many containers are outside columns (%s, %i)', (locale, goals, text) => {
    const wrapper = bar(
      { grouping: 'goal', exclusion: { kind: 'containers', count: goals, open: 1 } },
      locale,
    )
    // Unfiltered, the rows come last on the counts line: no Reset follows them.
    expect(wrapper.get('.workspace-figures').text().endsWith(`· ${text}`)).toBe(true)
  })

  it('keeps the exclusion for a flat board and removes it when the view draws containers', async () => {
    const wrapper = bar({ grouping: 'none', exclusion: { kind: 'containers', count: 2, open: 1 } })
    expect(wrapper.get('.workspace-figures').text()).toContain(
      'Goals and stages outside columns: 2 (1 open)',
    )
    await wrapper.setProps({ grouping: null, exclusion: null })
    expect(wrapper.get('.workspace-figures').text()).not.toContain('outside columns')
  })

  it.each([
    ['en', [42, 319, 0], '42 of 319 open · Reset'],
    ['en', [5, 319, 2], '5 of 319 open · 2 closed · Reset'],
    ['ru', [42, 319, 0], '42 из 319\u{A0}открытых · Сбросить'],
    ['ru', [1, 21, 1], '1 из 21\u{A0}открытой · 1\u{A0}закрытая · Сбросить'],
    // With nothing open let through, the closed ones that came with it are said.
    ['en', [0, 319, 1], '1 closed · 0 of 319 open · Reset'],
    ['en', [0, 319, 3], '3 closed · 0 of 319 open · Reset'],
    ['ru', [0, 319, 1], '1\u{A0}закрытая · 0 из 319\u{A0}открытых · Сбросить'],
    ['ru', [0, 319, 2], '2\u{A0}закрытые · 0 из 319\u{A0}открытых · Сбросить'],
    ['ru', [0, 319, 5], '5\u{A0}закрытых · 0 из 319\u{A0}открытых · Сбросить'],
    ['ru', [0, 319, 21], '21\u{A0}закрытая · 0 из 319\u{A0}открытых · Сбросить'],
    // Nothing let through is a number too, not the open count it is out of.
    ['en', [0, 319, 0], '0 of 319 open · Reset'],
    ['ru', [0, 319, 0], '0 из 319\u{A0}открытых · Сбросить'],
    // The word agrees with the open count it follows, not with what matched.
    ['ru', [2, 21, 0], '2 из 21\u{A0}открытой · Сбросить'],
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
    ['en', { period: 'today' }, [0, 0], 'Closed 0 · Reset'],
    ['ru', { period: 'week' }, [0, 3], 'Закрыто 3 · Сбросить'],
    ['ru', { period: 'today', event: 'created' }, [0, 0], 'Создано 0 · Сбросить'],
    ['en', { period: 'week', event: 'created' }, [2, 1], 'Created 3 · Reset'],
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

  it('takes the filter back to nothing from the line of state', async () => {
    const wrapper = bar({ filter: { text: 'x', labels: ['ui'] }, filtered: true })
    await wrapper.get('.workspace-figures button').trigger('click')
    expect(wrapper.emitted<[WorkFilter]>('update:filter')?.at(-1)?.[0]).toEqual(EMPTY_WORK_FILTER)
    // The button went with the filter; the caret is in the field, not on the page.
    expect(document.activeElement).toBe(wrapper.get('input').element)
  })

  it('shows each picked facet as a chip that takes itself out', async () => {
    const wrapper = bar({
      filter: { text: '', labels: ['ui'], priority: ['high'] },
      filtered: true,
    })
    const chips = wrapper.findAll('.workspace-chips .filter-chip')
    expect(chips.map((chip) => chip.text())).toEqual(['Priority: High', 'Label: ui'])
    expect(chips[1]?.attributes('aria-label')).toBe('Remove from filter: Label: ui')
    await chips[1]?.trigger('click')
    expect(wrapper.emitted<[WorkFilter]>('update:filter')?.at(-1)?.[0]).toEqual({
      text: '',
      priority: ['high'],
    })
  })

  it('switches a chip’s value to «is not» and back, the chip keeping its place and focus', async () => {
    const wrapper = bar({ filter: { text: '', labels: ['ui'], ready: true }, filtered: true })
    // A condition is no value of a facet, and has no operator.
    expect(wrapper.findAll('.workspace-chips .filter-chip-operator')).toHaveLength(1)
    const operator = wrapper.get('.workspace-chips .filter-chip-operator')
    expect(operator.text()).toBe('=')
    expect(operator.attributes('aria-pressed')).toBe('false')
    expect(operator.attributes('aria-label')).toBe('Is not: Label: ui')
    ;(operator.element as HTMLButtonElement).focus()
    await operator.trigger('click')
    expect(wrapper.emitted<[WorkFilter]>('update:filter')?.at(-1)?.[0]).toEqual({
      text: '',
      ready: true,
      not: { labels: ['ui'] },
    })
    const switched = wrapper.get('.workspace-chips .filter-chip-operator')
    expect(switched.text()).toBe('≠')
    expect(switched.attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(switched.element)
    const chip = wrapper.findAll('.workspace-chips .filter-chip').at(-1)
    expect(chip?.text()).toBe('Label: not ui')
    expect(chip?.attributes('aria-label')).toBe('Remove from filter: Label: not ui')

    await switched.trigger('click')
    expect(wrapper.emitted<[WorkFilter]>('update:filter')?.at(-1)?.[0]).toEqual({
      text: '',
      ready: true,
      labels: ['ui'],
    })
  })

  it('says «and» before a negated label even where any label will do', () => {
    const wrapper = bar({
      filter: { text: '', labels: ['ui', 'api'], labelsMatch: 'any', not: { labels: ['old'] } },
      filtered: true,
    })
    expect(wrapper.findAll('.filter-chip-join').map((word) => word.text())).toEqual(['or', 'and'])
  })

  it.each([
    [undefined, 'Labels: all of those picked'],
    ['any', 'Labels: any of those picked'],
  ] as const)(
    'names the label rule once for a long selection (labelsMatch=%s)',
    (labelsMatch, rule) => {
      const labels = ['ui', 'api', 'board']
      const wrapper = bar({
        filtered: true,
        filter: { text: '', labels, labelsMatch, not: { labels: ['old'] } },
      })
      expect(wrapper.get('.workspace-chips').text()).toContain(`${rule} (3)`)
      expect(wrapper.findAll('.filter-chip-join')).toHaveLength(0)
      expect(wrapper.findAll('.filter-chip').map((chip) => chip.text())).toEqual([
        ...labels,
        'Label: not old',
      ])
      expect(wrapper.get('[aria-label="Remove from filter: Label: board"]').text()).toBe('board')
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

  it('leaves the grouped board’s goals to the lanes, and says nothing is left out of the graph', async () => {
    const wrapper = bar({ grouping: 'goal' })
    expect(wrapper.find('.workspace-left-out').exists()).toBe(false)
    await wrapper.setProps({ grouping: null, view: 'graph', exclusion: null })
    expect(wrapper.find('.workspace-left-out').exists()).toBe(false)
    // The same line where something is left out: what the view holds was not all read.
    await wrapper.setProps({ stored: false })
    expect(wrapper.find('.workspace-left-out').exists()).toBe(true)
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
