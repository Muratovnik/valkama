/**
 * The Volumes page's numbers against a double of the server's read (`volumesDouble`). The oracle
 * is the page's contract in DESIGN.md («Volumes»): eleven numbers on top, an open category's and the
 * first question's with their age; an open category's number opens the board of the scope
 * narrowed to it with the page's kind and label, Done and Cancelled the Work list with the page's
 * kind, label and «Closed in a period» for its period, «Needs my answer» the questions section in
 * either scope with the page's kind and label, so it lists what the number counts. In every space,
 * which has no board, a category opens the one space its cards lie in or a menu of those spaces,
 * and one with no card is a figure.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { readWorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { menuEntries, menuWords } from '../support/navRail.ts'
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

/** A board's scope, as the page asks the shell to go to it. */
const inSpace = (space_key: string) => ({
  kind: 'space',
  space_ref: { data_scope_id: VOLUMES_STORE, space_key },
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
  for (const [locale, title, upTo, cards, questions] of [
    [
      'en',
      (open: number) => `Now · ${open} open tasks`,
      'up to 2 d',
      'longest in this state 2 d',
      'oldest question 2 d',
    ],
    [
      'ru',
      (open: number) => `Сейчас · ${open} ${open ? 'открытые задачи' : 'открытых задач'}`,
      'до 2 дн.',
      'дольше всех в этом состоянии 2 дн.',
      'самому давнему вопросу 2 дн.',
    ],
  ] as const) {
    it.each([
      [0, 0],
      [2, 0],
      [0, 2],
      [2, 2],
    ])(
      `explains each visible age in its own hint in ${locale} (%i active, %i waiting)`,
      async (active, waiting) => {
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
        const page = mountPage(
          volumesDouble(() =>
            volumesAnswer({ categories: { active, completed: 1 }, waiting, space: null }),
          ),
          GLOBAL,
          { locale },
        )
        await flushPromises()
        // The heading says when the numbers are of and what they add up to; what an age means is
        // the number's to say.
        expect(page.get('[data-count-window="current"] h2').text()).toBe(title(active))
        const said = (key: string) => {
          const one = number(page, key)
          const hint = one.attributes('aria-description') ?? ''
          return [one.get('[data-part="under"]').text(), hint].map((words) =>
            words.replaceAll('\u{A0}', ' '),
          )
        }
        for (const [key, count, words] of [
          ['active', active, cards],
          ['waiting', waiting, questions],
        ] as const) {
          const [under, hint] = said(key)
          expect(under).toBe(count ? upTo : '')
          expect(hint?.includes(words)).toBe(count > 0)
        }
      },
    )
  }

  it('says under a figure how many goals and stages it holds beside its tasks', async () => {
    const answer = volumesAnswer({ categories: { completed: 5, active: 2 } })
    for (const row of answer.volumes.counts.categories) {
      if (row.category !== 'review') Object.assign(row, { goals: 2, stages: 1 })
      if (row.category === 'active') Object.assign(row, { stages: 0 })
    }
    const page = mountPage(volumesDouble(() => answer))
    await flushPromises()
    const under = (key: string) => number(page, key).get('[data-part="under"]').text()
    expect(number(page, 'completed').text()).toContain('Done8')
    expect(under('completed')).toBe('tasks 5, goals 2, stages 1')
    expect(number(page, 'completed').attributes('aria-description')).not.toContain('tasks 5')
    // An open one says it too, before its age, and names none of what it has none of.
    expect(under('active')).toMatch(/^tasks 2, goals 2 · up to/u)
    expect(under('review')).not.toContain('tasks')
  })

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
      'completed',
      'cancelled',
      'waiting',
      'commits',
      'unlanded',
    ])
    expect(number(page, 'triage').text()).toBe('Triage43 new · up to\u{A0}2\u{A0}d')
    expect(number(page, 'triage').attributes('aria-description')).toContain('New ones have not')
    expect(number(page, 'active').text()).toBe('In progress2up to\u{A0}2\u{A0}d')
    expect(number(page, 'active').attributes('aria-description')).toContain(
      'longest in this state 2\u{A0}d',
    )
    // Closed tasks alone say nothing more; the goals among them are named below the figure.
    expect(number(page, 'completed').text()).toBe('Done3')
    expect(number(page, 'waiting').text()).toBe('Needs my answer2up to\u{A0}2\u{A0}d')
    expect(number(page, 'waiting').attributes('aria-description')).toContain(
      'oldest question 2\u{A0}d',
    )
    // The states stand together, the closed ones apart, and what asks for an action under them.
    expect(
      page.findAll('[data-count-window]').map((group) => ({
        title: group.get('h2').text().replace(/ ·.*/u, ''),
        numbers: group.findAll('[data-number]').length,
      })),
    ).toEqual([
      { title: 'Now', numbers: 6 },
      { title: 'Closed', numbers: 2 },
      { title: 'Needs attention', numbers: 3 },
    ])
    expect(number(page, 'commits').text()).toBe('Commits with no task5')
  })

  it('writes the age of a half-minute wait in the short unit', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-01T09:00:30Z'), toFake: ['Date'] })
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ categories: { triage: 1 }, waiting: 1 })),
    )
    await flushPromises()

    expect(number(page, 'triage').text()).toBe('Triage1up to\u{A0}<1\u{A0}min')
    expect(number(page, 'waiting').text()).toBe('Needs my answer1up to\u{A0}<1\u{A0}min')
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

  it('opens the questions section on the scope from «Needs my answer», and on every space at the top', async () => {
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
      expect(number(page, 'completed').attributes('aria-description')).toBe('Open in the list')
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

  it('opens in every space the board of the one its cards lie in, or of the one chosen', async () => {
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({
          categories: { active: 1, ready: 5 },
          space: null,
          spaces: [
            { key: 'MAIN', name: 'Main', categories: { active: 1, ready: 3 } },
            { key: 'SIDE', name: 'Side', categories: { ready: 2 } },
          ],
        }),
      ),
      GLOBAL,
      { teleported: true },
    )
    await flushPromises()

    await number(page, 'active').trigger('click')
    expect(went).toEqual([
      { module_id: 'planning', scope: inSpace('MAIN'), state: { cat: 'active' } },
    ])

    const several = page.get<HTMLElement>('[data-number="ready"]')
    expect(several.attributes('aria-haspopup')).toBe('menu')
    expect(several.attributes('aria-description')).toContain('Choose a space')
    several.element.focus()
    await several.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(menuWords()).toEqual(['Main · 3', 'Side · 2'])
    menuEntries()[1]?.click()
    await flushPromises()
    expect(went.at(-1)).toEqual({
      module_id: 'planning',
      scope: inSpace('SIDE'),
      state: { cat: 'ready' },
    })

    const shut = CATEGORY_NUMBERS.filter((key) => key !== 'active' && key !== 'ready')
    expect(shut).toHaveLength(6)
    for (const key of shut) expect(number(page, key).element.tagName).toBe('DIV')
  })

  it('says «—» for the commits on no card where their list cannot be read for the scope', async () => {
    const page = mountPage(volumesDouble(() => volumesAnswer({ unattached: null })))
    await flushPromises()

    expect(number(page, 'commits').text()).toBe('Commits with no task—')
    expect(number(page, 'commits').attributes('aria-description')).toBe(
      'The commits with no task cannot be read for this scope. · Show the commits with no task',
    )
  })
})
