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
    numbers: { triage: 4, ready: 3, active: 2, waiting_owner: 1 },
    numbers_absent: null,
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
    numbers: { triage: 0, ready: 0, active: 0, waiting_owner: 0 },
    numbers_absent: null,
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

describe('«All spaces»', () => {
  for (const writable of [false, true]) {
    it.each([
      ['en', 'Agent results · primary store'],
      ['ru', 'Результаты агентов · основное хранилище'],
    ] as const)(
      `offers results without spaces in %s, writable ${writable}`,
      async (locale, label) => {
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
        const results = frame.get('[data-part="primary-results"]')
        expect(results.text()).toBe(label)
        await results.trigger('click')
        expect(frame.emitted('requests')).toEqual([[null, 'results']])
        root.unmount()
      },
    )
  }

  it('puts questions before active work and idle spaces without conflating equal keys', async () => {
    const [main, empty] = spaces
    if (!main || !empty) throw new Error('expected a working and an empty space')
    const active = { ...main, numbers: { triage: 0, ready: 0, active: 2, waiting_owner: 0 } }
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
    const answer = first.get('button[data-part="waiting"]')
    await answer.trigger('click')
    expect(wrapper.emitted('requests')).toEqual([
      [{ space: waiting.space_ref, project: null, labels: [], kinds: [] }],
    ])
    expect(second.find('button[data-part="waiting"]').exists()).toBe(false)
    await second.get('[data-part="open-space"]').trigger('click')
    expect(wrapper.emitted('open-space')).toEqual([[active.space_ref]])
    await wrapper.get('[data-part="primary-results"]').trigger('click')
    expect(wrapper.emitted('requests')?.at(-1)).toEqual([null, 'results'])
  })

  it('keeps owner questions on zero local tasks when its board includes work from a different space', () => {
    const empty = spaces[1]
    if (!empty) throw new Error('expected an empty space')
    const waiting = { ...empty, numbers: { triage: 0, ready: 0, active: 0, waiting_owner: 1 } }
    const card = portfolio('ru', [waiting])
    expect(card.get('button[data-part="waiting"]').text()).toContain('1')
    expect(card.get('.space-count').text()).toBe('Задач: 0')
  })

  it('shows every space by its name and key, with its work and its projects', () => {
    const cards = portfolio().findAll('.portfolio-space')
    expect(
      cards.map((card) => [
        card.get('.space-title').text(),
        card.get('.space-key').text(),
        card.get('.space-count').text(),
        card.get('.projects-names').text(),
      ]),
    ).toEqual([
      ['Main work', 'MAIN', '12 work items', 'Alpha · Beta'],
      ['New space', 'NEW', '0 work items', 'No projects'],
    ])
  })

  it('says the same in Russian', () => {
    const card = portfolio('ru').findAll('.portfolio-space')[1]
    expect(card?.get('.space-count').text()).toBe('Задач: 0')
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
      default_project: null,
      projects: [],
    }
    const [card] = portfolio('en', [unread]).findAll('.portfolio-space')
    expect(card?.get('.space-title').text()).toBe('FAR')
    expect(card?.find('.space-count').exists()).toBe(false)
    expect(card?.text()).not.toContain('null')
  })

  it('shows questions separately from the work states they can overlap', () => {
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
        ['triage', 'Triage', '4'],
        ['ready', 'Ready', '3'],
        ['active', 'In progress', '2'],
      ],
      [],
    ])
    expect(
      portfolio()
        .findAll('[data-part="waiting"]')
        .map((row) => row.text()),
    ).toEqual(['Waiting for your answer: 1'])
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
    expect(card.get('.space-count').text()).toBe('12 work items')
    expect(card.find('[data-part="waiting"]').exists()).toBe(false)
  })

  it('names the states and pending questions in Russian', () => {
    const [card] = portfolio('ru').findAll('.portfolio-space')
    expect(card?.findAll('[data-part="label"]').map((label) => label.text())).toEqual([
      'Не разобрано',
      'Готово к работе',
      'В работе',
    ])
    expect(card?.get('[data-part="waiting"]').text()).toBe('Ждут вашего ответа: 1')
  })

  it('shows «—» for each number a space has none for, and says why', () => {
    const cards = portfolio('en', [
      absent('OLD', 'old_store'),
      absent('FAR', 'unreadable'),
    ]).findAll('.portfolio-space')
    expect(cards).toHaveLength(2)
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
    expect(cards[0]?.get('.space-count').text()).toBe('5 work items')
  })

  it('opens the whole space a card stands for, an empty one as well', async () => {
    const wrapper = portfolio()
    const cards = wrapper.findAll('.portfolio-space')
    expect(
      cards.map((card) => card.get('[data-part="open-space"]').attributes('aria-label')),
    ).toEqual(['Resume board for MAIN', 'Open space NEW'])
    await cards[1]?.get('[data-part="open-space"]').trigger('click')
    await cards[0]?.get('[data-part="open-space"]').trigger('click')
    expect(wrapper.emitted('open-space')).toEqual([
      [{ data_scope_id: STORE, space_key: 'NEW' }],
      [{ data_scope_id: STORE, space_key: 'MAIN' }],
    ])
  })
})
