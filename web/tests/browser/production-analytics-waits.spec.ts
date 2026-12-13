import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { noUsage, usageAnswer } from '../fixtures/usage.ts'
import { openPanel, pageAt, serve, WORLD } from './analyticsPage.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { READ_DOWN_GOAL } from './served/cards.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const AT = '2026-11-11T12:30:04.000Z'
const SESSION = '77777777-7777-4777-8777-777777777777'
const ACTOR = 'worker-2'
const MOMENT = Date.parse(AT)
const TOTALS = { model: 64.1, tool: 160.25 }
const REPORT = { interface_version: 'valkama-analytics-api' }
const RANGE = { from: '2026-11-11T00:00:00.000Z', to: '2026-11-12T00:00:00.000Z' }

const ranking = (by: string | null) => [
  {
    count: 3,
    group: by === 'state' ? 'tool' : 'shell',
    held: 10,
    held_background: 3,
    holding_measured: 2,
    longest: [
      {
        agent_id: ACTOR,
        at: AT,
        call_id: 'call-2',
        held: 7,
        ran: 15,
        session_id: SESSION,
        work_item_id: null,
      },
    ],
    median: 5,
    p90: 7,
    ran: 124.123456,
  },
]

async function serveWaits(page: Page) {
  const requests: URLSearchParams[] = []
  const opens: string[] = []
  await serve(page, WORLD)
  await page.route('**/api/analytics/uses', (route) => {
    const body = route.request().postDataJSON() as { kind: string }
    opens.push(body.kind)
    return route.fulfill({ json: {} })
  })
  let release: (() => void) | undefined
  const regroup = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/analytics/waits?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    requests.push(query)
    const by = query.get('by')
    if (by === 'tool') await regroup
    return route.fulfill({
      json: {
        ...REPORT,
        waits: {
          ...RANGE,
          by,
          scope: query.get('scope') ?? 'all',
          coverage: { current: 1, total: 2 },
          seconds_by_state: TOTALS,
          groups: ranking(by),
        },
      },
    })
  })
  await page.route('**/api/analytics/timeline?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    requests.push(query)
    const from = new Date(query.get('from') ?? '').toISOString()
    const to = new Date(query.get('to') ?? '').toISOString()
    const holdsMoment = Date.parse(from) <= MOMENT && MOMENT < Date.parse(to)
    return route.fulfill({
      json: {
        ...REPORT,
        timeline: {
          scope: 'session',
          from,
          to,
          tracks: holdsMoment
            ? [
                {
                  id: SESSION,
                  session_id: SESSION,
                  client: 'codex',
                  agent_id: ACTOR,
                  parent_id: null,
                  segments: [
                    {
                      start: MOMENT,
                      end: MOMENT + 7000,
                      seconds: 7,
                      state: 'tool',
                      work_item_id: null,
                      provisional: false,
                      outside_claim: false,
                    },
                  ],
                  calls: [
                    {
                      id: 'call-2',
                      call_id: 'call-2',
                      kind: 'call',
                      start: MOMENT,
                      end: MOMENT + 15_000,
                      tool: 'read',
                      command_class: null,
                      program: null,
                      matcher: null,
                      held: 7,
                      held_background: 3,
                      ran: 15,
                      hook_before_ms: 0,
                      hook_after_ms: 0,
                      work_item_id: null,
                    },
                  ],
                  calls_outside_resolution: 1,
                  seconds_by_state: { tool: 7 },
                },
              ]
            : [],
          coverage: holdsMoment
            ? { current: 1, total: 2, unavailable: { waiting: 1 } }
            : { current: 0, total: 2, unavailable: { waiting: 2 } },
          item_strips: [],
          items: {},
          client_limits: holdsMoment
            ? { codex: ['hook_durations', 'permission_waits', 'background_work'] }
            : {},
          seconds_by_state: holdsMoment ? { tool: 7 } : {},
          agent_seconds: holdsMoment ? 9 : 0,
          timeline_agent_seconds: holdsMoment ? 7 : 0,
          unread_agent_seconds: holdsMoment ? 2 : 0,
          more_tracks: { count: 0, seconds_by_state: {} },
          idle_folds: [],
        },
      },
    })
  })
  return { requests, opens, release: () => release?.() }
}

test.use({ timezoneId: 'UTC' })

const scopeWords = {
  en: {
    title: 'Timeline',
    select: 'Choose a session, card, or goal',
    invalid: 'Enter the IDs or references for this scope',
    group: 'Group by',
    hook: 'Hook',
    totals: 'Time by state',
    emptyGroup: 'No waits in this grouping',
    empty: 'No runs in this scope',
    unmeasured: 'No runs in this scope have been measured yet',
    failed: 'Could not load waits',
    request: 'This timeline request was rejected. Check the period and the selected scope.',
    scope: 'This scope could not be opened. Check the ID or reference, or choose another scope.',
    retry: 'Try again',
    goal: 'Goal reference',
    show: 'Show timeline',
    states: ['Accepted', 'Ready', 'Done', 'Cancelled'],
  },
  ru: {
    title: 'Шкала',
    select: 'Выберите сессию, карточку или цель',
    invalid: 'Укажите идентификаторы или номера для выбранного охвата',
    group: 'Группировать по',
    hook: 'Хук',
    totals: 'Время по состояниям',
    emptyGroup: 'В этой группировке нет ожиданий',
    empty: 'В выбранном охвате нет прогонов',
    unmeasured: 'В выбранном охвате пока нет измеренных прогонов',
    failed: 'Не удалось загрузить ожидания',
    request: 'Запрос шкалы отклонён. Проверьте период и выбранный охват.',
    scope:
      'Не удалось открыть выбранный охват. Проверьте идентификатор или номер либо выберите другой охват.',
    retry: 'Повторить',
    goal: 'Номер цели',
    show: 'Показать шкалу',
    states: ['Принято', 'Готово к работе', 'Выполнено', 'Отменено'],
  },
}

for (const locale of ['en', 'ru'] as const) {
  for (const width of [390, 1280]) {
    const words = scopeWords[locale]
    test(`in ${locale} at ${width}px the goal card opens its timeline and a rejected scope can be corrected`, async ({
      page,
    }) => {
      await serve(page, WORLD)
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width, height: 900 })
      const goal = '00000000-0000-4000-8000-000000000401'
      const categories = ['container', 'ready', 'completed', 'cancelled']
      await page.route('**/api/analytics/timeline?*', (route) => {
        const query = new URL(route.request().url()).searchParams
        const ref = query.get('id')
        if (ref === 'MAIN-404')
          return route.fulfill({
            status: 404,
            json: { error: { code: 'not_found', message: 'Unknown work item' } },
          })
        if (ref !== workItemRef.reference || query.get('scope') !== 'goal')
          return route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'invalid_request',
                message: 'the period holds more than 2400 steps of one day',
              },
            },
          })
        return route.fulfill({
          json: {
            ...REPORT,
            timeline: {
              ...RANGE,
              scope: 'goal',
              tracks: [],
              coverage: { current: 0, total: 0, unavailable: {} },
              item_strips: [
                {
                  work_item_id: goal,
                  parent_id: null,
                  states: categories.map((category, index) => ({
                    category,
                    start_at: new Date(MOMENT + index * 3_600_000).toISOString(),
                    end_at: new Date(MOMENT + (index + 1) * 3_600_000).toISOString(),
                    unknown_reason: null,
                  })),
                  holders: [],
                  questions: [],
                  held_idle: [],
                },
              ],
              items: {
                [goal]: { reference: workItemRef.reference, title: 'Paper mill', own: true },
              },
              client_limits: {},
              seconds_by_state: {},
              agent_seconds: 0,
              timeline_agent_seconds: 0,
              unread_agent_seconds: 0,
              more_tracks: { count: 0, seconds_by_state: {} },
              idle_folds: [],
            },
          },
        })
      })
      await page.route('**/api/modules/planning/work-item?*', (route) =>
        route.fulfill({ json: itemAnswer(spaceScope, workItemRef, READ_DOWN_GOAL) }),
      )
      const usage = noUsage({ reference: workItemRef.reference, scope: 'tree' })
      await page.route('**/api/planning/work-item/usage?*', (route) =>
        route.fulfill({ json: usageAnswer(usage) }),
      )
      await page.goto(
        serializePlatformRoute({
          module_id: 'planning',
          scope: spaceScope,
          entity: planningWorkItemEntity(workItemRef),
        }),
      )
      await page.getByRole('link', { name: words.title, exact: true }).click()
      await expect(
        page.getByText(`${workItemRef.reference} · Paper mill`, { exact: true }),
      ).toBeVisible()

      await openPanel(page, pageAt({ by: 'timeline', period: 'today', open: 'section' }))
      await expect(page.getByText(words.select, { exact: true })).toBeVisible()
      const scope = page.getByRole('combobox', {
        name: locale === 'en' ? 'Scope' : 'Охват',
        exact: true,
      })
      await scope.click()
      await page
        .getByRole('option', { name: locale === 'en' ? 'Goal' : 'Цель', exact: true })
        .click()
      const reference = page.getByRole('textbox', { name: words.goal })
      const show = page.getByRole('button', { name: words.show })
      const retry = page.getByRole('button', { name: words.retry, exact: true })
      await reference.fill('  ')
      await reference.press('Enter')
      await expect(reference).toHaveAccessibleDescription(words.invalid)
      await expect(page.getByText(words.select, { exact: true })).toBeVisible()
      await reference.fill('MAIN-999')
      await show.click()
      await expect(page.getByText(words.request, { exact: true })).toBeVisible()
      await expect(retry).toHaveCount(0)
      await reference.fill('MAIN-404')
      await show.click()
      await expect(page.getByText(words.scope, { exact: true })).toBeVisible()
      await expect(retry).toHaveCount(0)
      await reference.fill(workItemRef.reference)
      await show.click()
      for (const name of words.states)
        await expect(page.getByRole('img', { name: new RegExp(name, 'u') })).toBeVisible()
    })

    test(`in ${locale} at ${width}px an empty breakdown preserves totals and distinguishes missing measurements`, async ({
      page,
    }) => {
      await serve(page)
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width, height: 900 })
      let failed = false
      await page.route('**/api/analytics/waits?*', (route) => {
        const query = new URL(route.request().url()).searchParams
        const by = query.get('by')
        const project = query.get('project')
        if (project === 'second' && !failed) {
          failed = true
          return route.fulfill({ status: 503, json: {} })
        }
        const measured = project === 'first'
        const total = measured || !project ? 1 : 0
        return route.fulfill({
          json: {
            ...REPORT,
            waits: {
              from: new Date(query.get('from') ?? '').toISOString(),
              to: new Date(query.get('to') ?? '').toISOString(),
              scope: 'all',
              by,
              coverage: { current: measured ? 1 : 0, total },
              seconds_by_state: measured ? TOTALS : {},
              groups: measured && by === 'state' ? ranking(by) : [],
            },
          },
        })
      })
      const open = (project?: string) =>
        openPanel(
          page,
          pageAt({
            by: 'waits',
            ...(project
              ? { period: 'today' }
              : { period: 'custom', from: '2026-11-10', to: '2026-11-10' }),
            open: 'section',
            filters: JSON.stringify(project ? { project: [project] } : {}),
          }),
        )
      const totals = page.getByRole('figure', { name: words.totals })
      const empty = page.locator('[data-region="table-empty"]')
      await open('first')
      await expect(totals).toBeVisible()
      await page.getByRole('combobox', { name: words.group }).click()
      await page.getByRole('option', { name: words.hook, exact: true }).click()

      await expect(empty).toHaveText(words.emptyGroup)
      await expect(totals).toBeVisible()
      await open('second')
      await expect(page.getByRole('status').filter({ hasText: words.failed })).toBeVisible()
      await page.getByRole('button', { name: words.retry, exact: true }).click()
      await expect(empty).toHaveText(words.empty)
      await expect(totals).toBeHidden()
      await open()
      await expect(empty).toHaveText(words.unmeasured)
      expect(
        await empty.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1)
    })
  }
}

for (const width of [1280, 390]) {
  test(`at ${width}px waiting totals and rankings use the scope, and Enter opens the longest example`, async ({
    page,
  }) => {
    const { requests, opens, release } = await serveWaits(page)
    await page.setViewportSize({ width, height: 900 })
    await openPanel(
      page,
      pageAt({
        by: 'waits',
        period: 'today',
        open: 'section',
        filters: JSON.stringify({ model: ['model-a'] }),
      }),
    )
    await expect(page.getByRole('heading', { name: 'Waits', exact: true })).toBeVisible()
    await expect(page.locator('[data-part="waits-coverage"]')).toHaveText(
      'Measured runs in scope: 1 of 2, before filtering time and calls.',
    )
    const chart = page.getByRole('figure', { name: 'Time by state' })
    await expect(chart.locator('.ranked-value')).toHaveText(['2 min', '1 min'])
    const widths = await chart
      .locator('.ranked-bar')
      .evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().width))
    expect(widths[0]).toBeGreaterThan(0)
    expect(widths[1] / widths[0]).toBeCloseTo(0.4, 2)

    await page.getByRole('combobox', { name: 'Scope', exact: true }).click()
    await page.getByRole('option', { name: 'Goal', exact: true }).click()
    await page.getByRole('textbox', { name: 'Goal reference' }).fill('MAIN-401')
    await page.getByRole('button', { name: 'Show waits' }).click()
    const table = page.getByRole('table', { name: 'Ranked waits' })
    await expect(table).toBeVisible()
    const group = page.getByRole('combobox', { name: 'Group by' })
    const groupTop = () => group.evaluate((element) => element.getBoundingClientRect().top)
    await group.scrollIntoViewIfNeeded()
    const before = await groupTop()
    await group.click()
    try {
      await page.getByRole('option', { name: 'Tool', exact: true }).click()
      await expect.poll(() => requests.at(-1)?.get('by')).toBe('tool')
      await expect(chart).toBeVisible()
      await expect(table).toBeHidden()
      expect(Math.abs((await groupTop()) - before)).toBeLessThanOrEqual(1)
    } finally {
      release()
    }
    const shell = table.getByRole('row').filter({ hasText: 'shell' })
    await expect(shell.getByRole('cell')).toHaveText([
      '10 s',
      '3 s',
      '2 min',
      '2 of 3 measured',
      '5 s',
      '7 s',
      '7 s · Nov 11, 2026, 12:30 PM',
    ])
    const units = page.getByRole('radiogroup', { name: 'Duration format' })
    await units.getByRole('radio', { name: 'Compact', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(units.getByRole('radio', { name: 'Seconds', exact: true })).toBeChecked()
    await expect(shell.getByRole('cell').nth(2)).toHaveText('124.123456 s')
    await expect(chart.locator('.ranked-value')).toHaveText(['160.25 s', '64.1 s'])
    expect(Object.fromEntries(requests.at(-1) ?? [])).toMatchObject({
      by: 'tool',
      scope: 'goal',
      id: 'MAIN-401',
      model: 'model-a',
    })

    const longest = shell.getByRole('link')
    await longest.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Timeline', exact: true })).toBeVisible()
    await expect(page.locator('[data-part="timeline-moment"]')).toContainText(
      'Nov 11, 2026, 12:30 PM',
    )
    await expect(page.locator('[data-part="timeline-moment"]')).toContainText('Selected call: read')
    await expect(page.locator('[data-part="chosen-moment"]')).toBeVisible()
    const selectedCall = page.getByRole('img', {
      name: /read,.*Held 7\s+s, Background time 3\s+s, Ran 15\s+s$/u,
    })
    await expect(selectedCall).toHaveAttribute('data-selected', '')
    await expect(
      page.getByText('1 call left out of this read. Zoom shows only loaded calls.'),
    ).toBeVisible()
    await expect(page.getByText('1 run awaiting processing')).toBeVisible()
    await expect(page.locator('[data-note="recording-limits"]')).toHaveText(
      'Codex does not record hook durations, permission waits, and background work for the timeline.',
    )
    await expect(page.getByText('Agent time without timeline measurements: 2 s')).toBeVisible()
    await expect
      .poll(() => opens.filter((kind) => kind === 'waits_open' || kind === 'timeline_open'))
      .toEqual(['waits_open', 'timeline_open'])
    const timeline = requests.at(-1)
    expect(timeline?.get('scope')).toBe('session')
    expect(timeline?.get('id')).toBe(SESSION)
    expect(timeline?.get('agent')).toBe(ACTOR)
    expect(timeline?.get('call')).toBe('call-2')
    expect(Date.parse(timeline?.get('from') ?? '')).toBeLessThan(MOMENT)
    expect(Date.parse(timeline?.get('to') ?? '')).toBeGreaterThan(MOMENT)

    await page.getByRole('radio', { name: 'Now', exact: true }).click()
    await expect(page.getByText('2 runs awaiting processing', { exact: true })).toBeVisible()
    await expect(page.locator('[data-part="timeline-moment"]')).toHaveCount(0)
    await expect(page.locator('[data-part="chosen-moment"]')).toHaveCount(0)
    await expect(page.getByText('No work in this scope')).toHaveCount(0)
  })
}
