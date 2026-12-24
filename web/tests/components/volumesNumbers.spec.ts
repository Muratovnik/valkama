/**
 * The Volumes page's numbers against a double of the server's read (`volumesDouble`). The oracle
 * is the page's contract in DESIGN.md («Volumes»): ten numbers on top, an open category's and the
 * first question's with their age; an open category's number opens the board of the scope
 * narrowed to it with the page's kind and label, Done and Cancelled the Work list with the page's
 * kind, label and «Closed in a period» for its period, «Waiting for me» the questions section in
 * either scope with the page's kind and label, so it lists what the number counts, and a number
 * that opens nothing — every category in every space — is a figure whose hint says why.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { readWorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { VOLUMES_STORE, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import {
  forgetShell,
  GLOBAL,
  mountPage,
  NOW,
  number,
  PROJECT,
  shell,
  SPACE,
  went,
} from './volumesPageHost.ts'

it('does not prescribe different filters for reversed dates', async () => {
  const page = mountPage(
    volumesDouble(() => volumesAnswer({})),
    undefined,
    { state: { period: 'custom', from: '2030-03-03', to: '2030-03-02' } },
  )
  await flushPromises()
  expect(page.text()).toContain('Choose the first and the last day')
  expect(page.text()).not.toContain('Change the filters or date range.')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  forgetShell()
})

const CATEGORY_NUMBERS = [
  'triage',
  'deferred',
  'ready',
  'active',
  'review',
  'completed',
  'blocked',
  'cancelled',
]

describe('the Volumes page’s numbers', () => {
  for (const [locale, title, cards, questions] of [
    ['en', 'Current snapshot', 'Longest time in current state', 'Oldest unanswered question'],
    ['ru', 'Срез на сейчас', 'Дольше всего в текущем статусе', 'Самый давний вопрос без ответа'],
  ] as const) {
    it.each([
      [0, 0, title],
      [2, 0, `${title} · ${cards}`],
      [0, 2, `${title} · ${questions}`],
      [2, 2, `${title} · ${cards} · ${questions}`],
    ] as const)(
      `explains only visible ages in ${locale} (%i active, %i waiting)`,
      async (active, waiting, heading) => {
        const page = mountPage(
          volumesDouble(() =>
            volumesAnswer({ categories: { active, completed: 1 }, waiting, space: null }),
          ),
          GLOBAL,
          { locale },
        )
        await flushPromises()
        expect(page.get('[data-count-window="current"] h2').text()).toBe(heading)
      },
    )
  }

  it('shows eleven numbers, an open category’s and the first question’s with their age', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({
          categories: { triage: 4, active: 2, completed: 3 },
          unreviewed: 3,
          waiting: 2,
          unattached: 5,
        }),
      ),
    )
    await flushPromises()

    const keys = page.findAll('[data-number]').map((one) => one.attributes('data-number'))
    expect(keys).toEqual([
      'triage',
      'deferred',
      'ready',
      'active',
      'review',
      'blocked',
      'waiting',
      'commits',
      'unlanded',
      'completed',
      'cancelled',
    ])
    expect(number(page, 'triage').text()).toBe('Triage43 new · 2\u{A0}d')
    expect(number(page, 'triage').attributes('aria-description')).toContain('New ones have not')
    expect(number(page, 'active').text()).toBe('In progress22\u{A0}d')
    expect(number(page, 'active').attributes('aria-description')).toContain('oldest 2\u{A0}d')
    expect(number(page, 'completed').text()).toBe('Done3')
    expect(number(page, 'waiting').text()).toBe('Waiting for me22\u{A0}d')
    expect(number(page, 'waiting').attributes('aria-description')).toContain('oldest 2\u{A0}d')
    expect(page.get('[data-count-window="current"]').findAll('[data-number]')).toHaveLength(9)
    expect(
      page
        .get('[data-count-window="period"]')
        .findAll('[data-number]')
        .map((one) => one.attributes('data-number')),
    ).toEqual(['completed', 'cancelled'])
    expect(number(page, 'commits').text()).toBe('Commits on no card5')
  })

  it('writes the age of a half-minute wait in the short unit', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-01T09:00:30Z'), toFake: ['Date'] })
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ categories: { triage: 1 }, waiting: 1 })),
    )
    await flushPromises()

    expect(number(page, 'triage').text()).toBe('Triage1<1\u{A0}min')
    expect(number(page, 'waiting').text()).toBe('Waiting for me1<1\u{A0}min')
  })

  it('opens the board of the scope narrowed to an open category', async () => {
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ categories: { active: 2 } })),
      PROJECT,
    )
    await flushPromises()

    await number(page, 'active').trigger('click')
    expect(went).toEqual([{ module_id: 'planning', scope: PROJECT, state: { cat: 'active' } }])
  })

  it('opens the board with the page’s kind and label beside the category', async () => {
    const filtered = { kinds: ['bug' as const], labels: ['ui'] }
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ categories: { ready: 1 }, filter: filtered })),
      SPACE,
      { state: { kind: 'bug', label: 'ui' } },
    )
    await flushPromises()

    await number(page, 'ready').trigger('click')
    expect(went).toEqual([
      { module_id: 'planning', scope: SPACE, state: { cat: 'ready', kind: 'bug', labels: 'ui' } },
    ])
  })

  it('narrows a label alone to the three kinds of a task, so no goal carrying it comes in', async () => {
    const filtered = { kinds: [], labels: ['ui'] }
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ categories: { ready: 1 }, filter: filtered })),
      SPACE,
      { state: { label: 'ui' } },
    )
    await flushPromises()

    await number(page, 'ready').trigger('click')
    expect(went[0].state).toEqual({ cat: 'ready', kind: 'task,bug,improvement', labels: 'ui' })
  })

  it('opens the questions section on the scope from «Waiting for me», and on every space at the top', async () => {
    for (const scope of [SPACE, PROJECT, GLOBAL]) {
      const page = mountPage(
        volumesDouble(() =>
          volumesAnswer({ waiting: 1, space: scope.kind === 'space' ? 'MAIN' : null }),
        ),
        scope,
      )
      await flushPromises()
      await number(page, 'waiting').trigger('click')
      page.unmount()
    }
    const main = { data_scope_id: VOLUMES_STORE, space_key: 'MAIN' }
    const none = { kinds: [], labels: [] }
    expect(shell.questions).toEqual([
      { space: main, project: null, ...none },
      { space: main, project: 'alpha', ...none },
      null,
    ])
    expect(went).toEqual([])
  })

  it('opens the questions section with the page’s kind and label, in a space and at the top', async () => {
    const views: Record<string, string>[] = [
      { kind: 'bug' },
      { label: 'ui' },
      { kind: 'bug', label: 'ui' },
    ]
    for (const scope of [PROJECT, GLOBAL])
      for (const state of views) {
        const page = mountPage(
          volumesDouble(() =>
            volumesAnswer({ waiting: 1, space: scope.kind === 'space' ? 'MAIN' : null }),
          ),
          scope,
          { state },
        )
        await flushPromises()
        await number(page, 'waiting').trigger('click')
        page.unmount()
      }
    const main = { data_scope_id: VOLUMES_STORE, space_key: 'MAIN' }
    const filters = [
      { kinds: ['bug'], labels: [] },
      { kinds: [], labels: ['ui'] },
      { kinds: ['bug'], labels: ['ui'] },
    ]
    expect(shell.questions).toEqual([
      ...filters.map((filter) => ({ space: main, project: 'alpha', ...filter })),
      ...filters.map((filter) => ({ space: null, project: null, ...filter })),
    ])
  })

  it('opens the Work list from Done and Cancelled, with «Closed in a period» for the page’s preset', async () => {
    // The page reads no period as this week; the filter reads none as no condition, so it is written.
    const cases: [Record<string, string>, string][] = [
      [{}, 'week'],
      [{ period: 'today' }, 'today'],
      [{ period: 'weeks4' }, 'weeks4'],
    ]
    for (const [state, period] of cases) {
      const page = mountPage(
        volumesDouble(() => volumesAnswer({ categories: { completed: 3, cancelled: 1 } })),
        PROJECT,
        { state },
      )
      await flushPromises()
      expect(number(page, 'completed').attributes('aria-description')).toBe(
        '3 tasks, 0 goals, 0 stages · Open in the list',
      )
      await number(page, 'completed').trigger('click')
      await number(page, 'cancelled').trigger('click')
      page.unmount()
      expect(went.splice(0)).toEqual([
        {
          module_id: 'planning',
          scope: PROJECT,
          state: { cat: 'completed', period, view: 'list' },
        },
        {
          module_id: 'planning',
          scope: PROJECT,
          state: { cat: 'cancelled', period, view: 'list' },
        },
      ])
    }
  })

  it('opens the Work list for days of the reader’s own, the last one taken in', async () => {
    const days = { period: 'custom', from: '2026-02-23', to: '2026-03-01' }
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ categories: { cancelled: 2 } })),
      SPACE,
      { state: days },
    )
    await flushPromises()

    await number(page, 'cancelled').trigger('click')
    expect(went).toEqual([
      { module_id: 'planning', scope: SPACE, state: { cat: 'cancelled', ...days, view: 'list' } },
    ])
    expect(readWorkFilter(went[0].state).closed).toEqual(days)
  })

  it('opens the Work list from Done with the page’s kind and label beside the period', async () => {
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({ categories: { completed: 1 }, filter: { kinds: ['bug'], labels: ['ui'] } }),
      ),
      SPACE,
      { state: { kind: 'bug', label: 'ui', period: 'today' } },
    )
    await flushPromises()

    await number(page, 'completed').trigger('click')
    expect(went[0].state).toEqual({
      cat: 'completed',
      period: 'today',
      kind: 'bug',
      labels: 'ui',
      view: 'list',
    })
  })

  it('opens the Work list from Done under a label alone with the three kinds of a task', async () => {
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({ categories: { completed: 1 }, filter: { kinds: [], labels: ['ui'] } }),
      ),
      SPACE,
      { state: { label: 'ui' } },
    )
    await flushPromises()

    await number(page, 'completed').trigger('click')
    expect(went[0].state).toEqual({
      cat: 'completed',
      period: 'week',
      kind: 'task,bug,improvement',
      labels: 'ui',
      view: 'list',
    })
  })

  it('draws every category as a figure in every space, which has no board of its own', async () => {
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ categories: { active: 1, ready: 2 }, space: null })),
      GLOBAL,
    )
    await flushPromises()

    for (const key of CATEGORY_NUMBERS) {
      expect(number(page, key).element.tagName).toBe('DIV')
      expect(number(page, key).attributes('aria-description')).toContain('choose a space')
    }
    expect(number(page, 'waiting').element.tagName).toBe('BUTTON')
  })

  it('says «—» for the commits on no card where their list cannot be read for the scope', async () => {
    const page = mountPage(volumesDouble(() => volumesAnswer({ unattached: null })))
    await flushPromises()

    expect(number(page, 'commits').text()).toBe('Commits on no card—')
    expect(number(page, 'commits').attributes('aria-description')).toBe(
      'The commits on no card cannot be read for this scope. · Show the commits on no card',
    )
  })
})
