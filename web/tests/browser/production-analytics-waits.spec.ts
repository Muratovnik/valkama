import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { noUsage, usageAnswer } from '../fixtures/usage.ts'
import { openPanel, pageAt, serve, WORLD } from './analyticsPage.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import {
  ACTOR,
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
    unmeasured: 'No runs in this scope have been measured',
    failed: 'Could not load waits',
    unavailable: 'The timeline could not load',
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
    unmeasured: 'В выбранном охвате нет измеренных прогонов',
    failed: 'Не удалось загрузить ожидания',
    unavailable: 'Шкала не загрузилась',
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
      const before = reads.length
      failNext()
      await reference.fill(workItemRef.reference)
      await show.click()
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

for (const width of [1280, 390]) {
  test(`at ${width}px waiting totals and rankings use the scope, and Enter opens the longest example`, async ({
    page,
  }) => {
    await serve(page, WORLD)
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
    // The section opens on the tasks and their sessions, what waited for a person first, and the
    // heading over the rows names that order.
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
      /MAIN-101 Bottle the river letters/u,
      /MAIN-102 Wind the tower clock/u,
      /MAIN-103 Count the lanterns/u,
    ])
    await expect(works.first().getByRole('cell').first()).toHaveText('23 min')
    await expect(works.first()).toContainText('A question to a person open')
    // The last waited for no person, so it has no longest wait for one.
    await expect(works.last().getByRole('cell').last()).toHaveText('—')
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
      '0 s · Nov 11, 2026, 12:30 PM',
    ])
    await expect(page.locator('[data-part="waits-coverage"]')).toHaveText(
      'Measured runs in scope: 1 of 2, before filtering time and calls.',
    )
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
    const concurrentCall = page.getByRole('img', {
      name: /lookup,.*Held 7\s+s, Background time 3\s+s, Ran 15\s+s$/u,
    })
    await expect(concurrentCall).toBeVisible()
    await expect(concurrentCall).not.toHaveAttribute('data-selected', '')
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

    await page
      .getByRole('radiogroup', { name: 'Period', exact: true })
      .getByRole('radio', { name: 'Now', exact: true })
      .click()
    await expect(page.getByText('3 runs awaiting processing', { exact: true })).toBeVisible()
    await expect(page.locator('[data-part="timeline-moment"]')).toHaveCount(0)
    await expect(page.locator('[data-part="chosen-moment"]')).toHaveCount(0)
    await expect(page.getByText('No work in this scope')).toHaveCount(0)
  })
}
