/**
 * What a goal spent, where the Work list and a goal's card say it. The oracle is the Volumes
 * contract (DESIGN.md «Volumes» and «Work»; the connection contract's `goal-volumes`): a goal's
 * row of the list shows what the goal's row says, without the cancelled, with the total in its hint,
 * and its card shows both where they differ, as the Volumes page reads the same goal; the list asks for the rows of the
 * goals it draws in one read, never one per row and never for a task.
 */

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorCardUsage from '@/widgets/work-item-inspector/components/InspectorCardUsage.vue'
import WorkItemList from '@/widgets/work-item-views/components/WorkItemList.vue'

import { readAddress } from '@/shared/api/analyticsAddress.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { boardItem } from '../fixtures/board.ts'
import { noUsage } from '../fixtures/usage.ts'
import { deferred } from '../fixtures/workItem.ts'
import {
  goalRow,
  goalVolumesDouble,
  serveGoalVolumes,
  spentOf,
  volumesAnswer,
  volumesDouble,
} from '../support/volumesDouble.ts'
import { mountSummary } from './usageSummaryHost.ts'
import { figure, forgetShell, json, mountPage } from './volumesPageHost.ts'

afterEach(() => {
  forgetShell()
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** The Analytics view a card's link opens, as the page reads its own address. */
const addressed = (href = '') =>
  readAddress(parsePlatformRoute(new URL(href, 'http://localhost')).state)

/** A goal that spent two hours and 30K tokens, four with what was cancelled under it. */
const goal = goalRow({
  reference: 'MAIN-1',
  total: 3,
  closed: 1,
  spent: spentOf(7200, 30_000),
  spentWithCancelled: spentOf(14_400, 50_000),
})
/** A stage under it, whose tasks began before usage was counted to a card. */
const stage = goalRow({
  reference: 'MAIN-2',
  kind: 'stage',
  parent: 'MAIN-1',
  total: 2,
  spent: spentOf(0, null, 2),
  spentWithCancelled: spentOf(0, null, 2),
})
const ROWS = [goal, stage]

/** The server's `goal-volumes` beside the Volumes page's read, answering each id with its row. */
const served = goalVolumesDouble(ROWS)
const goalVolumes = (url: URL) => {
  const answer = served.answer(url)
  return answer && json(answer)
}

/** The list's items: the goal, its stage and two tasks, each named by its row's id. */
const items: WorkItemBrief[] = [
  boardItem(1, 'backlog', { kind: 'goal', work_item_id: goal.work_item_id as string }),
  boardItem(2, 'backlog', {
    kind: 'goal',
    work_item_id: stage.work_item_id as string,
    parent_id: goal.work_item_id as string,
  }),
  boardItem(3, 'backlog', { kind: 'task', parent_id: goal.work_item_id as string }),
  boardItem(4, 'backlog', { kind: 'bug' }),
]

async function list(locale: 'en' | 'ru' = 'en', goalVolumesRead = true) {
  const i18n = createAppI18n(locale)
  const wrapper = mount(WorkItemList, {
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: {
      items,
      links: [],
      goalVolumes: goalVolumesRead,
      sort: { key: 'reference', descending: false },
      // Grouped by goal, where a goal's row stands over the work under it.
      tree: { filtered: false, scope: items, space: 'main' },
    },
  })
  await flushPromises()
  return wrapper
}

/** What each row of the list says it spent, by its reference. */
const spendOfRows = () =>
  Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>('tbody tr[data-reference]')].map((row) => [
      row.dataset.reference,
      [...row.querySelectorAll<HTMLElement>('[data-spend]')].map((part) => [
        part.textContent.trim(),
        part.getAttribute('aria-description') ?? '',
      ]),
    ]),
  )

describe('a goal’s row of the Work list', () => {
  it('says what the goal spent and in the hint the total with cancelled work, as the Volumes page', async () => {
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ goals: [{ ...goal, children: [stage] }] })),
      undefined,
      { other: goalVolumes },
    )
    await flushPromises()
    const spent = figure(page, 'MAIN-1', 'spent')
    const onPage = { spent: spent.text(), all: spent.attributes('aria-description') }
    // The page says the cost after the time and the tokens, which the list leaves to the card,
    // and the total with cancelled work in the figure's hint.
    const cost = { spent: ' · ≈\u{A0}$0.03', all: ' · ≈\u{A0}$0.05' }
    const said = { spent: '2\u{A0}h · 30K tokens', all: '4\u{A0}h · 50K tokens' }
    expect(onPage).toEqual({
      spent: said.spent + cost.spent,
      all: `Including cancelled: ${said.all}${cost.all}.`,
    })

    await list()
    expect(spendOfRows()).toEqual({
      'MAIN-1': [[`Spent ${said.spent}`, `Including cancelled: ${said.all}.`]],
      // «—», never 0, with the hint that says why.
      'MAIN-2': [['Spent —', 'Not counted: its tasks began before usage was counted.']],
      'MAIN-3': [],
      'MAIN-4': [],
    })
  })

  it('keeps an empty line where the figure will stand, until its read ends either way', async () => {
    const waiting = () => document.querySelectorAll('[data-part="spend-wait"]')
    const answer = deferred<Response>()
    vi.stubGlobal('fetch', () => answer.promise)
    await list()
    expect(waiting()).toHaveLength(2)
    expect(document.querySelectorAll('[data-spend]')).toHaveLength(0)
    answer.reject(new TypeError('offline'))
    await flushPromises()
    expect(waiting()).toHaveLength(0)
    expect(document.querySelectorAll('[data-spend]')).toHaveLength(0)
  })

  it('asks for the rows of the goals it draws in one read, and for no task', async () => {
    const asked = serveGoalVolumes(ROWS)
    await list()
    // One read naming both, the goal's id before the stage's as the double numbers them.
    expect(asked).toEqual([[goal.work_item_id, stage.work_item_id]])
  })

  it('asks nothing where its work is not in the store the read answers for', async () => {
    const asked = serveGoalVolumes(ROWS)
    await list('en', false)
    expect(asked).toEqual([])
    expect(document.querySelectorAll('[data-spend]')).toHaveLength(0)
    expect(document.querySelectorAll('tbody tr[data-reference]')).toHaveLength(4)
  })

  it('says it in Russian', async () => {
    serveGoalVolumes(ROWS)
    await list('ru')
    expect(spendOfRows()['MAIN-1']).toEqual([
      [
        'Потрачено 2\u{A0}ч · 30\u{A0}тыс. токенов',
        'С отменёнными: 4\u{A0}ч · 50\u{A0}тыс. токенов.',
      ],
    ])
  })

  it('says one figure where the total with cancelled work reads the same', async () => {
    const close = {
      ...goal,
      spent: spentOf(7200, 10_200_000),
      spent_with_cancelled: spentOf(7200, 10_201_000),
    }
    const page = mountPage(volumesDouble(() => volumesAnswer({ goals: [close] })))
    await flushPromises()
    const spent = figure(page, 'MAIN-1', 'spent')
    expect(spent.text()).toBe('2\u{A0}h · 10.2M tokens · ≈\u{A0}$10.20')
    expect(spent.attributes('aria-description') ?? '').not.toContain('Including cancelled')
    page.unmount()
    serveGoalVolumes([close])
    await list('ru')
    expect(spendOfRows()['MAIN-1']).toEqual([['Потрачено 2\u{A0}ч · 10,2\u{A0}млн токенов', '']])
  })

  it('names a second time only where its two largest units differ', async () => {
    serveGoalVolumes([
      { ...goal, spent: spentOf(20, 12), spent_with_cancelled: spentOf(22.5, 12) },
      { ...stage, spent: spentOf(86_400, 50), spent_with_cancelled: spentOf(90_000, 50) },
    ])
    await list()
    expect(spendOfRows()['MAIN-1']).toEqual([['Spent <1\u{A0}min · 12 tokens', '']])
    expect(spendOfRows()['MAIN-2']).toEqual([
      ['Spent 1\u{A0}d · 50 tokens', 'Including cancelled: 1\u{A0}d\u{A0}1\u{A0}h · 50 tokens.'],
    ])
  })
})

/** What a card's line says it spent, number by number. */
const figures = () =>
  [...document.querySelectorAll<HTMLElement>('[data-spend]')].map((part) => [
    part.dataset.spend,
    part.textContent.trim(),
  ])

const tree = (all = spentOf(14_400, 50_000)) =>
  noUsage({
    reference: 'MAIN-1',
    scope: 'tree',
    elapsed_seconds: 3600,
    agent_seconds: all.agent_seconds,
    estimated_api_cost_usd: all.estimated_api_cost_usd,
    tokens: all.tokens,
  })

describe('a goal’s card', () => {
  it('distinguishes overlapping time from agent totals and counts each figure once', async () => {
    serveGoalVolumes(ROWS)
    const card = mountSummary(tree(), { container: true, part: InspectorCardUsage, locale: 'ru' })
    await flushPromises()
    expect(card.get('.usage-line').text()).toContain('Время с подзадачами')
    expect(card.get('.usage-line').text()).toContain('Стоимость')
    expect(card.text()).toContain('Время агентов и токены')
    expect(figures()).toEqual([
      ['spent', 'Без отменённых 2\u{A0}ч · 30\u{A0}тыс. токенов'],
      ['spent-all', 'С отменёнными 4\u{A0}ч · 50\u{A0}тыс. токенов'],
    ])
    expect(card.text().split('50\u{A0}тыс.')).toHaveLength(2)
    expect(card.text().split('4\u{A0}ч')).toHaveLength(2)
  })

  it('writes both totals in two units when a breakdown replaces the agent total', async () => {
    const all = spentOf(3601, 50_000)
    serveGoalVolumes([{ ...goal, spent: spentOf(1800, 30_000), spent_with_cancelled: all }])
    const card = mountSummary(tree(all), { container: true, part: InspectorCardUsage })
    await flushPromises()
    expect(card.get('[data-fact="time"]').text()).toContain('1\u{A0}h')
    expect(figures()).toEqual([
      ['spent', 'Excluding cancelled 30\u{A0}min · 30K tokens'],
      ['spent-all', 'Including cancelled 1\u{A0}h · 50K tokens'],
    ])
    expect(card.get('.usage-line').attributes('aria-description')).toContain('in parallel')
  })

  it('writes a measured time below one minute in the one form, never as nothing', async () => {
    const all = spentOf(23.125, 12)
    serveGoalVolumes([{ ...goal, spent: all, spent_with_cancelled: all }])
    const card = mountSummary(
      { ...tree(all), elapsed_seconds: 23 },
      {
        container: true,
        part: InspectorCardUsage,
        locale: 'ru',
      },
    )
    await flushPromises()
    expect(card.get('[data-fact="time"]').text()).toContain('<1\u{A0}мин')
    expect(card.text()).not.toMatch(/23|—/u)
    expect(figures()).toEqual([])
  })

  it('keeps only the primary figures when cancelled work changes nothing', async () => {
    const all = spentOf(7200, 30_000)
    serveGoalVolumes([{ ...goal, spent_with_cancelled: all }])
    const usage = tree(all)
    const card = mountSummary(usage, { container: true, part: InspectorCardUsage })
    await flushPromises()
    expect(card.get('.usage-line').text()).toContain('Agent time')
    expect(card.get('.usage-line').text()).toContain('30K')
    expect(figures()).toEqual([])
    // The goal's spending, then its timeline, each on its own section of the page.
    const [spending, timeline] = card
      .findAll('a')
      .map((link) => ({ text: link.text(), view: addressed(link.attributes('href')) }))
    expect([spending.text, timeline.text]).toEqual(['Usage', 'Timeline'])
    expect(spending.view).toMatchObject({
      by: 'work_item',
      open: true,
      filters: { work_item: [usage.work_item_id] },
    })
    expect(timeline.view).toMatchObject({
      by: 'timeline',
      timeline: { scope: 'goal', references: [usage.reference] },
    })
  })

  it('does not pair a stale breakdown with a different tree total', async () => {
    serveGoalVolumes(ROWS)
    const card = mountSummary(tree(spentOf(14_400, 50_001)), {
      container: true,
      part: InspectorCardUsage,
    })
    await flushPromises()
    expect(card.get('.usage-line').text()).toContain('Agent time')
    expect(card.get('[role="status"]').text()).toContain('totals differ')
    expect(figures()).toEqual([])
  })

  it('says both numbers of the goal, read by its reference', async () => {
    const asked = serveGoalVolumes(ROWS)
    mountSummary(noUsage({ reference: 'MAIN-1', scope: 'tree' }), {
      container: true,
      part: InspectorCardUsage,
    })
    await flushPromises()
    expect(asked).toEqual([['MAIN-1']])
    expect(figures()).toEqual([
      ['spent', 'Excluding cancelled 2\u{A0}h · 30K tokens'],
      ['spent-all', 'Including cancelled 4\u{A0}h · 50K tokens'],
    ])
  })

  it('keeps one figure and its hint when cancellation changes nothing', async () => {
    serveGoalVolumes(ROWS)
    mountSummary(noUsage({ reference: 'MAIN-2', scope: 'tree' }), {
      container: true,
      part: InspectorCardUsage,
    })
    await flushPromises()
    expect(figures()).toEqual([['spent', 'Agent time and tokens —']])
    expect(
      document.querySelector('[data-spend="spent"]')?.getAttribute('aria-description'),
    ).toContain('Not counted')
  })

  it('asks nothing and says nothing on a task’s card', async () => {
    const asked = serveGoalVolumes(ROWS)
    mountSummary(noUsage({ reference: 'MAIN-3' }), { part: InspectorCardUsage })
    await flushPromises()
    expect(asked).toEqual([])
    expect(figures()).toEqual([])
  })
})
