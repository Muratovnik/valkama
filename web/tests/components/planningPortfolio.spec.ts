import { h } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import PlanningPortfolio from '@/pages/planning/PlanningPortfolio.vue'
import PlanningPortfolioFrame from '@/pages/planning/PlanningPortfolioFrame.vue'

import { provideSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'

import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import { uiEmpty } from '@/shared/api/platformUiState.ts'
import { messages } from '@/shared/i18n/index.ts'

// The line of projects in no space reads the project registry; this spec is about the cards.
vi.mock('@/shared/api/spaceWindowApi.ts', async () => {
  const { noRegistryModule } = await import('../support/noRegistry.ts')
  return noRegistryModule()
})

const STORE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const spaces: PlatformPlanningReady['spaces'] = [
  {
    space_ref: { data_scope_id: STORE, space_key: 'MAIN' },
    title: 'Main work',
    work_item_count: 12,
    numbers: { triage: 4, ready: 3, active: 2, review: 0, blocked: 0, waiting_owner: 1 },
    numbers_absent: null,
    changed_at: null,
    default_project: 'alpha',
    projects: [
      { project_id: 'alpha', display_name: 'Alpha' },
      { project_id: 'beta', display_name: 'Beta' },
    ],
  },
  {
    space_ref: { data_scope_id: STORE, space_key: 'NEW' },
    title: 'New space',
    work_item_count: 0,
    numbers: { triage: 0, ready: 0, active: 0, review: 0, blocked: 0, waiting_owner: 0 },
    numbers_absent: null,
    changed_at: null,
    default_project: null,
    projects: [],
  },
]

/** A space the directory lists with no numbers, and why. */
const absent = (key: string, reason: 'old_store' | 'unreadable') => ({
  space_ref: { data_scope_id: STORE, space_key: key },
  title: key,
  work_item_count: reason === 'unreadable' ? null : 5,
  numbers: null,
  numbers_absent: reason,
  changed_at: null,
  default_project: null,
  projects: [],
})

function portfolio(locale: 'en' | 'ru' = 'en', shown = spaces) {
  return mount(PlanningPortfolio, {
    props: { spaces: shown },
    global: {
      plugins: [createI18n({ legacy: false, locale, messages })],
      // The line of projects in no space reads the registry; the space window's browser spec
      // drives it against its double, and the cards here need no registry.
      stubs: { UnplacedProjects: true },
    },
  })
}

const route = (space_key: string, cat: string) => [
  {
    module_id: 'planning',
    scope: { kind: 'space', space_ref: { data_scope_id: STORE, space_key } },
    state: { cat },
  },
]

describe('«All spaces»', () => {
  it.each([
    ['en', '12,345', '23,456'],
    ['ru', '12\u{A0}345', '23\u{A0}456'],
  ] as const)('groups large card and board counts in %s without rounding', (locale, own, ready) => {
    const [main] = spaces
    if (!main) throw new Error('expected a space')
    const view = portfolio(locale, [
      {
        ...main,
        work_item_count: 12_345,
        numbers: {
          triage: 0,
          ready: 23_456,
          active: 0,
          review: 0,
          blocked: 0,
          waiting_owner: 12_345,
        },
      },
    ])
    expect(view.get('.space-count').text()).toContain(own)
    const filter = view.get('[data-number="ready"]')
    expect(filter.get('[data-part="figure"]').text()).toBe(ready)
    expect(filter.attributes('aria-label')).toContain(ready)
  })

  it('distinguishes an empty space from a board with a shared project task', async () => {
    const shared = {
      ...absent('LINK', 'old_store'),
      projects: [{ project_id: 'beta', display_name: 'Beta' }],
      numbers_absent: null,
      changed_at: null,
      work_item_count: 0,
      numbers: { triage: 0, ready: 1, active: 0, review: 0, blocked: 0, waiting_owner: 0 },
    }
    const view = portfolio('en', [...spaces, shared])
    const card = view.findAll('article').find((entry) => entry.text().includes('LINK'))
    if (!card) throw new Error('expected the space sharing Beta')
    expect(card.text()).toContain('Own cards: 0')
    const board = card.get('[role="group"]')
    expect(board.attributes('aria-label')).toBe('Work by state')
    const ready = board.get('[data-number="ready"]')
    expect(ready.get('[data-part="figure"]').text()).toBe('1')
    await ready.trigger('click')
    expect(view.emitted('go')).toEqual([route('LINK', 'ready')])
  })

  for (const writable of [false, true]) {
    it.each(['en', 'ru'] as const)(
      'shows first space action according to access in %s',
      (locale) => {
        const root = mount(
          {
            setup() {
              provideSpaceWindow(() => (writable ? STORE : null), vi.fn())
              const state = uiEmpty<PlatformPlanningReady>()
              return () => h(PlanningPortfolioFrame, { portfolio: state })
            },
          },
          { global: { plugins: [createI18n({ legacy: false, locale, messages })] } },
        )
        const frame = root.getComponent(PlanningPortfolioFrame)
        expect(frame.find('[data-part="create-first"]').exists()).toBe(writable)
        root.unmount()
      },
    )
  }

  it('puts questions before active work and idle spaces without conflating equal keys', async () => {
    const [main, empty] = spaces
    if (!main || !empty) throw new Error('expected a working and an empty space')
    const active = {
      ...main,
      numbers: { triage: 0, ready: 0, active: 2, review: 0, blocked: 0, waiting_owner: 0 },
    }
    const waiting = {
      ...main,
      space_ref: { ...main.space_ref, data_scope_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    }
    const input = [empty, active, waiting]
    const wrapper = portfolio('en', input)
    const cards = wrapper.findAll('.portfolio-space')
    expect(cards.map((card) => card.get('.space-key').text())).toEqual([
      'MAIN · bbbbbb…',
      'MAIN · aaaaaa…',
      'NEW',
    ])
    expect(input.map((item) => item.space_ref.space_key)).toEqual(['NEW', 'MAIN', 'MAIN'])
    const [first, second] = cards
    if (!first || !second) throw new Error('expected the waiting and active cards')
    await second.get('[data-part="open-space"]').trigger('click')
    expect(wrapper.emitted('open-space')).toEqual([[active.space_ref]])
  })

  it('shows every space by its name and key, with its work and its projects', () => {
    const cards = portfolio().findAll('.portfolio-space')
    expect(
      cards.map((card) => [
        card.get('.space-title').text(),
        card.get('.space-key').text(),
        card.get('.space-count').text(),
        card.findAll('.project-link, .projects-names').map((entry) => entry.text()),
      ]),
    ).toEqual([
      ['Main work', 'MAIN', 'Own cards: 12', ['Alpha', 'Beta']],
      ['New space', 'NEW', 'Own cards: 0', ['No projects']],
    ])
  })

  it('opens the chosen project in its own space even when a project matches its title', async () => {
    const [main] = spaces
    if (!main) throw new Error('expected a space')
    const view = portfolio('en', [
      { ...main, title: 'Beta', projects: [{ project_id: 'beta', display_name: 'Beta' }] },
    ])
    const project = view.get('.project-link')
    expect(project.text()).toBe('Project tasks')
    expect(project.attributes('aria-label')).toContain('Beta')
    await project.trigger('click')
    expect(view.emitted('go')).toEqual([
      [
        {
          module_id: 'planning',
          scope: { kind: 'space', space_ref: main.space_ref, project_ref: { project_id: 'beta' } },
        },
      ],
    ])
  })

  it('says the same in Russian', () => {
    const card = portfolio('ru').findAll('.portfolio-space')[1]
    expect(card?.get('.space-count').text()).toBe('Своих карточек: 0')
    expect(card?.get('.projects-names').text()).toBe('Проектов нет')
    const enter = card?.get('[data-part="open-space"]')
    expect(enter?.text()).toBe('Открыть пространство')
    expect(enter?.attributes('aria-label')).toBe('Открыть пространство NEW')
    expect(enter?.attributes('data-tooltip')).toBeUndefined()
  })

  it('shows different store markers for copies of a space name and key', () => {
    const [main] = spaces
    if (!main) throw new Error('expected the primary space')
    const attached = {
      ...main,
      space_ref: { ...main.space_ref, data_scope_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    }
    const cards = portfolio('en', [main, attached]).findAll('.portfolio-space')
    expect(cards.map((card) => card.get('.space-title').text())).toEqual(['Main work', 'Main work'])
    expect(cards.map((card) => card.get('.space-key').text())).toEqual([
      'MAIN · aaaaaa…',
      'MAIN · bbbbbb…',
    ])
  })

  it('shows no count for a space whose store could not be read', () => {
    const unread = {
      space_ref: { data_scope_id: STORE, space_key: 'FAR' },
      title: 'FAR',
      work_item_count: null,
      numbers: null,
      numbers_absent: 'unreadable' as const,
      changed_at: null,
      default_project: null,
      projects: [],
    }
    const [card] = portfolio('en', [unread]).findAll('.portfolio-space')
    expect(card?.get('.space-title').text()).toBe('FAR')
    expect(card?.find('.space-count').exists()).toBe(false)
    expect(card?.text()).not.toContain('null')
  })

  it('shows the work states in board order', () => {
    const numbers = portfolio()
      .findAll('.portfolio-space')
      .map((card) =>
        card
          .findAll('[data-number]')
          .map((number) => [
            number.attributes('data-number'),
            number.get('[data-part="label"]').text(),
            number.get('[data-part="figure"]').text(),
          ]),
      )
    expect(numbers).toEqual([
      [
        ['waiting_owner', 'Awaiting answer', '1'],
        ['triage', 'Triage', '4'],
        ['ready', 'Ready', '3'],
        ['active', 'In progress', '2'],
      ],
      [
        ['triage', 'Triage', '0'],
        ['ready', 'Ready', '0'],
        ['active', 'In progress', '0'],
      ],
    ])
    expect(portfolio().find('[data-part="absent"]').exists()).toBe(false)
  })

  it('keeps real zero values on a space with work and reserves dashes for missing data', () => {
    const empty = spaces[1]
    if (!empty) throw new Error('expected an empty space')
    const card = portfolio('en', [{ ...empty, work_item_count: 12 }])
    expect(card.findAll('[data-part="figure"]').map((value) => value.text())).toEqual([
      '0',
      '0',
      '0',
    ])
    expect(card.get('.space-count').text()).toBe('Own cards: 12')
  })

  it.each([
    ['en', ['Awaiting answer', 'Review', 'Blocked'], 'Changed 5\u{A0}min\u{A0}ago'],
    ['ru', ['Ждут ответа', 'Проверка', 'Заблокировано'], 'Изменено 5\u{A0}мин\u{A0}назад'],
  ] as const)(
    'says in %s what waits for the owner and when the work changed',
    (locale, labels, ago) => {
      vi.useFakeTimers({ now: new Date('2026-03-05T12:05:00Z') })
      const [main, empty] = spaces
      if (!main || !empty) throw new Error('expected two spaces')
      const asking = {
        ...main,
        changed_at: '2026-03-05T12:00:00Z',
        numbers: { triage: 0, ready: 0, active: 0, waiting_owner: 7, review: 2, blocked: 30 },
      }
      const [first, second] = portfolio(locale, [asking, empty]).findAll('.portfolio-space')
      vi.useRealTimers()
      expect(
        first
          ?.findAll('[data-number]')
          .map((row) => row.findAll('[data-part]').map((part) => part.text())),
      ).toEqual([
        [labels[0], '7'],
        [labels[1], '2'],
        [labels[2], '30'],
        ...['triage', 'ready', 'active'].map((key) => [
          first?.get(`[data-number="${key}"] [data-part="label"]`).text(),
          '0',
        ]),
      ])
      expect(first?.get('[data-part="changed"]').text()).toBe(ago)
      // A zero of these takes no row, and an empty space names no change.
      expect(second?.findAll('[data-number]')).toHaveLength(3)
      expect(second?.find('[data-part="changed"]').exists()).toBe(false)
    },
  )

  it('opens what waits in the questions section on that space, and the rest on its board', async () => {
    const [main] = spaces
    if (!main?.numbers) throw new Error('expected a space')
    const view = portfolio('en', [{ ...main, numbers: { ...main.numbers, review: 1, blocked: 1 } }])
    await view.get('[data-number="waiting_owner"]').trigger('click')
    expect(view.emitted('requests')).toEqual([
      [{ space: main.space_ref, project: null, kinds: [], labels: [] }],
    ])
    expect(view.emitted('go')).toBeUndefined()
    await view.get('[data-number="review"]').trigger('click')
    await view.get('[data-number="blocked"]').trigger('click')
    expect(view.emitted('go')).toEqual([route('MAIN', 'review'), route('MAIN', 'blocked')])
  })

  it('names the states in Russian', () => {
    const [card] = portfolio('ru').findAll('.portfolio-space')
    expect(card?.findAll('[data-part="label"]').map((label) => label.text())).toEqual([
      'Ждут ответа',
      'Не разобрано',
      'Готово к работе',
      'В работе',
    ])
  })

  it('opens only the requested category, even at zero, without resuming an old view', async () => {
    const wrapper = portfolio()
    const card = wrapper.get('[data-part="open-space"]')
    expect(card.text()).toBe('Open space')
    for (const cat of ['triage', 'ready', 'active']) {
      await wrapper.get(`[data-number="${cat}"]`).trigger('click')
    }
    await wrapper.findAll('[data-number="ready"]')[1]?.trigger('click')
    expect(wrapper.emitted('go')).toEqual([
      route('MAIN', 'triage'),
      route('MAIN', 'ready'),
      route('MAIN', 'active'),
      route('NEW', 'ready'),
    ])
    expect(wrapper.emitted('open-space')).toBeUndefined()
  })

  it('shows «—» for each number a space has none for, and says why', () => {
    const cards = portfolio('en', [
      absent('OLD', 'old_store'),
      absent('FAR', 'unreadable'),
    ]).findAll('.portfolio-space')
    expect(cards).toHaveLength(2)
    expect(cards.map((card) => card.findAll('button[data-number]:disabled').length)).toEqual([3, 3])
    expect(
      cards.map((card) => card.findAll('[data-part="figure"]').map((figure) => figure.text())),
    ).toEqual([
      ['—', '—', '—'],
      ['—', '—', '—'],
    ])
    expect(cards.map((card) => card.get('[data-part="absent"]').text())).toEqual([
      'No data: an earlier build wrote this space’s store.',
      'The space could not be read.',
    ])
    expect(cards[0]?.get('.space-count').text()).toBe('Own cards: 5')
  })

  it('keeps each space accessible even when empty or missing numbers', async () => {
    const wrapper = portfolio('en', [
      ...spaces,
      absent('OLD', 'old_store'),
      absent('FAR', 'unreadable'),
    ])
    const keys = ['NEW', 'MAIN', 'OLD', 'FAR']
    expect(wrapper.findAll('[data-part="open-space"]')).toHaveLength(keys.length)
    for (const key of keys) {
      const entry = wrapper.get<HTMLButtonElement>(
        `button[data-part="open-space"][aria-label="Open space ${key}"]`,
      )
      expect(entry.element.disabled).toBe(false)
      expect(entry.attributes('aria-disabled')).not.toBe('true')
      await entry.trigger('click')
    }
    expect(wrapper.emitted('open-space')).toEqual(
      keys.map((space_key) => [{ data_scope_id: STORE, space_key }]),
    )
  })
})
