import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { noUsage, usageAnswer } from '../fixtures/usage.ts'
import { NOW, openPanel, pageAt, serve, WORLD } from './analyticsPage.ts'
import { choosePeriodListed, pressPeriod } from './periodList.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import {
  ACTOR,
  MANY_WAITS,
  MOMENT,
  serveGoalTimeline,
  serveProjectWaits,
  serveWaits,
  SESSION,
  WORK_WAITS,
} from './served/analyticsWaits.ts'
import { READ_DOWN_GOAL } from './served/cards.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

test.use({ timezoneId: 'UTC' })

const anHourAgo = new Date(NOW.getTime() - 3_600_000)
/** What the names are chosen among: two conversations, the first with more time, a goal, a task. */
const CHOICES: TimedStretch[] = [
  {
    at: anHourAgo,
    group: {
      executor: { ...value(SESSION), title: 'Bind the almanac' },
      work_item: { ...task(264, 'Paper mill'), kind: 'goal' },
    },
    spend: { seconds: 1800 },
  },
  {
    at: anHourAgo,
    group: {
      executor: { ...value('88888888-8888-4888-8888-888888888888'), title: 'Sort the type' },
      work_item: { ...task(404, 'A lost page'), kind: 'task' },
    },
    spend: { seconds: 600 },
  },
]
const LANTERNS = { ...task(401, 'Light the pier'), kind: 'goal' as const }

const scopeWords = {
  en: {
    title: 'Timeline',
    kind: 'Whose time',
    session: 'Conversation',
    work: 'Tasks and goals',
    choose: 'Choose a task or a goal',
    remove: (name: string) => `Remove “${name}”`,
    group: 'Group by',
    hook: 'Hook',
    totals: 'Time by state',
    emptyGroup: 'No waits in this grouping',
    empty: 'No runs in this scope',
    unmeasured: 'No runs in this scope have been measured',
    failed: 'Could not load waits',
    unavailable: 'The timeline could not load',
    request: 'This timeline request was rejected. Check the period and what is chosen.',
    scope: 'This choice could not be opened. Choose another conversation, task or goal.',
    retry: 'Retry',
    states: ['Accepted', 'Ready', 'Done', 'Cancelled'],
  },
  ru: {
    title: 'Хронология',
    kind: 'Чьё время',
    session: 'Беседа',
    work: 'Задачи и цели',
    choose: 'Выберите задачу или цель',
    remove: (name: string) => `Убрать «${name}»`,
    group: 'Группировать по',
    hook: 'Хук',
    totals: 'Время по состояниям',
    emptyGroup: 'В этой группировке нет ожиданий',
    empty: 'За этот период прогонов нет',
    unmeasured: 'За этот период измеренных прогонов нет',
    failed: 'Не удалось загрузить ожидания',
    unavailable: 'Хронология не загрузилась',
    request: 'Запрос хронологии отклонён. Проверьте период и выбранное.',
    scope: 'Не удалось открыть выбранное. Выберите другую беседу, задачу или цель.',
    retry: 'Повторить',
    states: ['Принято', 'Готово к работе', 'Выполнено', 'Отменено'],
  },
}

for (const locale of ['en', 'ru'] as const) {
  for (const width of [390, 1280]) {
    const words = scopeWords[locale]

    test(`in ${locale} at ${width}px the goal card opens its timeline and a rejected choice can be corrected`, async ({
      page,
    }) => {
      await serve(page, CHOICES)
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width, height: 900 })
      const { failNext, reads } = await serveGoalTimeline(page)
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
      await page
        .locator('.drawer')
        .getByRole('tab', { name: /^(Analytics|Аналитика)$/u })
        .click()
      const timeline = page.getByRole('link', { name: words.title, exact: true })
      await timeline.focus()
      await timeline.press('Enter')
      await expect(
        page.getByText(`${workItemRef.reference} · Paper mill`, { exact: true }),
      ).toBeVisible()

      await page.goBack()
      await expect(timeline).toBeInViewport()
      await expect(timeline).toBeFocused()
      await expect(
        page.locator('.drawer').getByRole('tab', { name: /^(Analytics|Аналитика)$/u }),
      ).toHaveAttribute('aria-selected', 'true')
      await openPanel(page, pageAt({ by: 'timeline', period: 'today', open: 'section' }))
      // The timeline opens on the conversation that worked most, whatever its read answers.
      const retry = page.getByRole('button', { name: words.retry, exact: true })
      const named = page.getByRole('combobox', { name: words.session, exact: true })
      await expect(named).toHaveValue('Bind the almanac')
      await expect(page.getByText(words.request, { exact: true })).toBeVisible()
      await expect(retry).toHaveCount(0)

      // Among tasks and goals nothing is chosen for the reader.
      await page.getByRole('combobox', { name: words.kind, exact: true }).click()
      await page.getByRole('option', { name: words.work, exact: true }).click()
      await expect(page.getByText(words.choose, { exact: true })).toBeVisible()
      const works = page.getByRole('combobox', { name: words.work, exact: true })
      const chooseWork = async (title: string) => {
        await works.fill(title)
        await page.getByRole('option', { name: new RegExp(title, 'u') }).click()
        // The list stays open for another choice.
        await works.press('Escape')
      }
      await chooseWork('A lost page')
      await expect(page.getByText(words.scope, { exact: true })).toBeVisible()
      await expect(retry).toHaveCount(0)
      await page.getByRole('button', { name: words.remove('MAIN-404 A lost page') }).click()
      await expect(page.getByText(words.choose, { exact: true })).toBeVisible()
      const before = reads.length
      failNext()
      await chooseWork('Paper mill')
      await expect(page.getByText(words.unavailable, { exact: true })).toBeVisible()
      expect(reads).toHaveLength(before + 1)
      await retry.click()
      for (const name of words.states)
        await expect(page.getByRole('img', { name: new RegExp(name, 'u') })).toBeVisible()
      expect(reads).toHaveLength(before + 2)
      expect(reads[before + 1]).toBe(reads[before])
      await expect(retry).toHaveCount(0)
    })

    test(`in ${locale} at ${width}px an empty breakdown preserves totals and distinguishes missing measurements`, async ({
      page,
    }) => {
      await serve(page)
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width, height: 900 })
      await serveProjectWaits(page)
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

// The headings stay cell by cell, and over the blocks of a phone the whole row with their order.
for (const [width, held] of [
  [1440, 'thead th'],
  [390, 'thead'],
] as const) {
  test(`at ${width}px the page scrolls the waits' rows under their headings, clear of a link the keyboard reaches`, async ({
    page,
  }, info) => {
    await serve(page, [...WORLD])
    await serveWaits(page, MANY_WAITS)
    await page.setViewportSize({ width, height: 640 })
    await openPanel(page, pageAt({ by: 'waits', period: 'today', open: 'section' }))
    const table = page.getByRole('table', {
      name: 'Which sessions waited longest for your answer',
    })
    const works = table.locator('[data-part="work-wait"]')
    await expect(works).toHaveCount(MANY_WAITS.length)
    await works.last().evaluate((row) => row.scrollIntoView({ block: 'start' }))
    // The rows have left the window, and what orders them has not.
    await expect(works.first()).not.toBeInViewport()
    const order = table.locator(held).first()
    await expect(order).toBeInViewport({ ratio: 0.99 })
    await page.screenshot({ path: info.outputPath(`waits-head-${width}.png`) })
    const link = works.nth(1).getByRole('link').first()
    await link.focus()
    await expect
      .poll(async () => {
        const [head, reached] = [await order.boundingBox(), await link.boundingBox()]
        return Math.round((reached?.y ?? 0) - ((head?.y ?? 0) + (head?.height ?? 0)))
      })
      .toBeGreaterThanOrEqual(0)
  })
}

for (const [width, choosePeriod] of [
  [1280, pressPeriod],
  [390, choosePeriodListed],
] as const) {
  test(`at ${width}px waiting totals and rankings use the choice, and Enter opens the longest example`, async ({
    page,
  }) => {
    await serve(page, [
      ...WORLD,
      { at: anHourAgo, group: { work_item: LANTERNS }, spend: { seconds: 60 } },
    ])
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
      'Not every run is measured: 1 of 2.',
    )
    const chart = page.getByRole('figure', { name: 'Time by state' })
    await expect(chart.locator('.ranked-value')).toHaveText(['2 min', '1 min'])
    const widths = await chart
      .locator('.ranked-bar')
      .evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().width))
    expect(widths[0]).toBeGreaterThan(0)
    expect(widths[1] / widths[0]).toBeCloseTo(0.4, 2)

    await page.getByRole('combobox', { name: 'Whose time', exact: true }).click()
    await page.getByRole('option', { name: 'Tasks and goals', exact: true }).click()
    await page.getByRole('combobox', { name: 'Tasks and goals', exact: true }).fill('pier')
    await page.getByRole('option', { name: /MAIN-401 Light the pier/u }).click()
    await expect.poll(() => requests.at(-1)?.get('id')).toBe('MAIN-401')
    await page.keyboard.press('Escape')
    // The section opens on the tasks and their sessions, the longest whole wait for a person first,
    // which the first column says.
    const byWork = page.getByRole('table', {
      name: 'Which sessions waited longest for your answer',
    })
    await expect(byWork).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Which sessions waited longest for your answer' }),
    ).toBeVisible()
    const works = byWork.locator('[data-part="work-wait"]')
    await expect(works).toHaveCount(WORK_WAITS.length)
    await expect(works.locator('.waits-work a')).toHaveText([
      /MAIN-102 Wind the tower clock/u,
      /MAIN-101 Bottle the river letters/u,
      /MAIN-103 Count the lanterns/u,
    ])
    await expect(works.first().getByRole('cell').first()).toHaveText('7 h 12 min')
    await expect(works.nth(1).getByRole('cell').first()).toHaveText('23 min')
    // The longest wait says how long it was, and under it what for and from when to when.
    await expect(works.first().getByRole('cell').last()).toHaveText(
      /^7\sh\s12\smin\s*After its turn\s*Nov 11, 12:30\s–\s7:42\sPM$/u,
    )
    await expect(works.nth(1).getByRole('cell').last()).toHaveText(
      /^23\smin\s*Question\s*Nov 11, 12:30\s–\s12:53\sPM$/u,
    )
    // Every column is in sight without scrolling sideways, on a phone as blocks.
    const frame = byWork.locator('..')
    expect(await frame.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2)
    await expect(works.first().getByRole('link').last()).toBeInViewport({ ratio: 1 })
    // The last waited for no person, so it has no longest wait for one; a block leaves the cell out.
    await expect(works.last().locator('[data-label="Longest wait for you"]')).toHaveText('—')
    const table = page.getByRole('table', { name: 'Ranked waits' })
    const group = page.getByRole('combobox', { name: 'Group by' })
    const groupTop = () => group.evaluate((element) => element.getBoundingClientRect().top)
    await group.scrollIntoViewIfNeeded()
    const before = await groupTop()
    await group.click()
    try {
      await page.getByRole('option', { name: 'Tool', exact: true }).click()
      await expect.poll(() => requests.at(-1)?.get('by')).toBe('tool')
      await expect(chart).toBeVisible()
      await expect(byWork).toBeHidden()
      await expect(table).toBeHidden()
      expect(Math.abs((await groupTop()) - before)).toBeLessThanOrEqual(1)
    } finally {
      release()
    }
    const shell = table.getByRole('row').filter({ hasText: 'shell' })
    const background = table.getByRole('row').filter({ hasText: 'download' })
    await expect(background.getByRole('cell')).toHaveText([
      '0 s',
      '1.3 s',
      '6 s',
      '1',
      '0 s',
      '0 s',
      '0 s · Nov 11, 12:30 PM',
    ])
    await expect(page.locator('[data-part="waits-coverage"]')).toHaveText(
      'Not every run is measured: 1 of 2.',
    )
    await expect(shell.getByRole('cell')).toHaveText([
      '10 s',
      '3 s',
      '2 min',
      '2 of 3 measured',
      '5 s',
      '7 s',
      '7 s · Nov 11, 12:30 PM',
    ])
    // A bar's hint says the exact time its figure rounds.
    await chart.locator('.ranked-row').first().hover()
    await expect(page.getByRole('tooltip')).toContainText('160.25 s')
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
    await expect(page.locator('[data-part="timeline-moment"]')).toContainText('Nov 11, 12:30 PM')
    await expect(page.locator('[data-part="timeline-moment"]')).toContainText('Selected call: read')
    await expect(page.locator('[data-part="chosen-moment"]')).toBeVisible()
    const selectedCall = page.getByRole('img', {
      name: /read,.*Held 7\s+s, Background time 3\s+s, Ran 15\s+s$/u,
    })
    await expect(selectedCall).toHaveAttribute('data-selected', '')
    const concurrentCall = page.getByRole('img', {
      name: /lookup,.*Held 7\s+s, Background time 3\s+s, Ran 15\s+s$/u,
    })
    await expect(concurrentCall).toBeVisible()
    await expect(concurrentCall).not.toHaveAttribute('data-selected', '')
    await expect(page.getByText('1 run awaiting processing')).toBeVisible()
    await expect(page.locator('[data-note="recording-limits"]')).toHaveText(
      'Codex does not record hook durations, permission waits, and background work for the timeline.',
    )
    // What the read left out is the section's own detail.
    await page.getByRole('button', { name: 'About this section', exact: true }).click()
    await expect(page.getByRole('tooltip')).toContainText(
      'Agent time without timeline measurements: 2 min',
    )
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

    // Another period, the choice kept: its runs wait to be read, and no moment stands.
    await choosePeriod(page, 'Now')
    await expect(page.getByText('3 runs awaiting processing', { exact: true })).toBeVisible()
    await expect(page.locator('[data-part="timeline-moment"]')).toHaveCount(0)
    await expect(page.locator('[data-part="chosen-moment"]')).toHaveCount(0)
    await expect(page.getByText('No work in this scope')).toHaveCount(0)
  })
}
