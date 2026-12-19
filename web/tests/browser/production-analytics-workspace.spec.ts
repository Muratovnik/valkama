/** The page is still visible to Chromium while its Analytics workspace is in the background. */
import { expect } from '@playwright/test'

import { openPanel, openReport, pageAt, record, serve, WORLD } from './analyticsPage.ts'
import { NOW, serveLive, settled, watchPage } from './liveDouble.ts'
import { HOUR_OF_WORK } from './served/analyticsLive.ts'
import { serveCardTimelines } from './served/analyticsWaits.ts'
import { test } from './test.ts'

test('a hidden workspace misses three live intervals, then reads quota and usage once on return', async ({
  page,
}, info) => {
  await page.clock.install({ time: NOW })
  const { count } = await watchPage(page)
  const double = await serveLive(page, HOUR_OF_WORK)
  let quota = 0
  page.on('request', (request) => {
    quota += Number(new URL(request.url()).pathname === '/api/analytics/quota')
  })
  const counters = async () => {
    await settled(count, double)
    return {
      quota,
      usage: double.asked.length,
      rounds: new Set(
        double.asked
          .filter((query) => query.get('group_by') === 'seat')
          .map((query) => query.get('to')),
      ).size,
    }
  }
  await page.clock.pauseAt(new Date(NOW.getTime() + 10_000))
  const analytics = await openReport(page, 1440, pageAt({ period: 'now' }))
  const opened = await counters()
  await page.clock.runFor(30_000)
  const seen = await counters()
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'Spaces', exact: true })
    .and(page.locator('.module-planning'))
    .click()
  await expect(tabs.getByRole('tab')).toHaveCount(2)
  await expect(analytics).toBeHidden()
  expect(await page.evaluate(() => document.visibilityState)).toBe('visible')
  for (let index = 0; index < 3; index += 1) {
    await page.clock.runFor(30_000)
    await settled(count, double)
  }
  const away = await counters()
  await tabs.getByRole('tab', { name: /Analytics/u }).click()
  await expect(analytics).toBeVisible()
  const back = await counters()
  await page.clock.runFor(30_000)
  const next = await counters()
  await record(info, 'analytics workspace reads', { opened, seen, away, back, next })
  expect(opened).toMatchObject({ quota: 1, rounds: 1 })
  expect(seen).toMatchObject({ quota: 2, rounds: 2 })
  expect(away).toEqual(seen)
  expect(back).toMatchObject({ quota: 3, rounds: 3 })
  expect(next).toMatchObject({ quota: 4, rounds: 4 })
})

test('custom dates at 390px leave the report reachable by keyboard', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await serve(page, WORLD)
  const analytics = await openPanel(page, pageAt({ open: 'section' }))
  await analytics.getByRole('radio', { name: 'Свой' }).click()
  const dates = analytics.locator('input[type="date"]')
  await expect(dates).toHaveCount(2)
  await dates.first().fill('2026-11-09')
  await dates.last().fill('2026-11-11')
  const panel = analytics.getByRole('region', { name: 'Обзор', exact: true })
  const time = panel.locator('[data-measure="time"]').filter({ hasText: /5\sдн\./u })
  await expect(time).toBeVisible()
  const before = await panel.boundingBox()
  await page.screenshot({ path: info.outputPath('custom-range-390.png') })
  const results = analytics.getByRole('button', { name: 'К результатам' })
  await expect(results).toBeVisible()
  await results.press('Enter')
  await expect(panel).toBeFocused()
  await expect(dates.last()).toBeHidden()
  const after = await panel.boundingBox()
  await record(info, 'analytics custom range', { before, after })
  expect(after?.height ?? 0).toBeGreaterThan(before?.height ?? 0)
  await expect(time).toBeInViewport()
  await page.screenshot({ path: info.outputPath('custom-results-390.png') })
  await page.keyboard.press('Tab')
  await expect(analytics.getByRole('button', { name: 'Все разделы' })).toBeFocused()
  await page.keyboard.press('Tab')
  const controls = analytics.getByRole('button', { name: 'К настройкам отчёта' })
  await expect(controls).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dates.first()).toHaveValue('2026-11-09')
  await expect(dates.last()).toHaveValue('2026-11-11')
  await expect(dates.last()).toBeVisible()
})

test('a set of 100 references survives reload and Back, with an actionable refusal for 101', async ({
  page,
}) => {
  await serve(page)
  const reads = await serveCardTimelines(page)
  const analytics = await openPanel(
    page,
    pageAt({ by: 'timeline', open: 'section', period: 'today' }),
  )
  await expect(
    analytics.getByText(
      /period, space and project, including for sessions.*Spending filters do not apply/u,
    ),
  ).toBeVisible()
  await analytics.getByRole('combobox', { name: 'Scope', exact: true }).click()
  await page.getByRole('option', { name: 'Cards', exact: true }).click()
  const input = analytics.getByRole('textbox', { name: 'Card references' })
  const show = analytics.getByRole('button', { name: 'Show timeline' })
  const references = Array.from({ length: 100 }, (_, index) => `MAIN-${index + 100}`)
  await input.fill([...references, 'MAIN-200'].join(', '))
  await expect(input).toHaveAccessibleDescription('Keep at most 100 different card references.')
  await expect(show).toBeDisabled()
  expect(reads).toHaveLength(0)
  const first = references.slice(0, 25)
  await input.fill(first.join(', '))
  await input.press('Enter')
  await expect.poll(() => reads.at(-1)).toBe(first.join(','))
  await input.fill(references.join(', '))
  await show.click()
  await expect.poll(() => reads.at(-1)).toBe(references.join(','))
  await page.goBack()
  await expect(input).toHaveValue(first.join(', '))
  await page.goForward()
  await expect(input).toHaveValue(references.join(', '))
  const count = reads.length
  await page.reload()
  await expect(input).toHaveValue(references.join(', '))
  await expect.poll(() => reads.length).toBeGreaterThan(count)
  expect(reads.at(-1)).toBe(references.join(','))
})
