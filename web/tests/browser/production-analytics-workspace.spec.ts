/** The page is still visible to Chromium while its Analytics workspace is in the background. */
import { expect } from '@playwright/test'

import { openPanel, openReport, pageAt, record, serve, WORLD } from './analyticsPage.ts'
import { NOW, serveLive, settled, watchPage } from './liveDouble.ts'
import { chooseOwnPeriod, choosePeriodListed, dayFields, periodList } from './periodList.ts'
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
    .getByRole('button', { name: 'Home', exact: true })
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
  await chooseOwnPeriod(page)
  const dates = dayFields(page)
  await expect(dates).toHaveCount(2)
  await dates.first().fill('2026-11-09')
  await dates.last().fill('2026-11-11')
  const panel = analytics.getByRole('region', { name: 'Обзор', exact: true })
  const time = panel.locator('[data-measure="time"]').filter({ hasText: /5\sдн\./u })
  await expect(time).toBeVisible()
  // Escape puts the dates away; the list says them.
  await page.keyboard.press('Escape')
  await expect(dates).toHaveCount(0)
  await expect(periodList(page)).toHaveText(/9–\u{2060}11\sнояб\./u)
  const before = await panel.boundingBox()
  await page.screenshot({ path: info.outputPath('custom-range-390.png') })
  const results = analytics.getByRole('button', { name: 'К результатам' })
  await expect(results).toBeVisible()
  await results.press('Enter')
  await expect(panel).toBeFocused()
  await expect(periodList(page)).toBeHidden()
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
  await expect(periodList(page)).toHaveText(/9–\u{2060}11\sнояб\./u)
  await choosePeriodListed(page, 'Изменить дни')
  await expect(dates.first()).toHaveValue('2026-11-09')
  await expect(dates.last()).toHaveValue('2026-11-11')
})

test('a hundred tasks of a link stand by name, one is taken away at once, and Back returns it', async ({
  page,
}) => {
  await serve(page)
  const reads = await serveCardTimelines(page)
  const references = Array.from({ length: 100 }, (_, index) => `MAIN-${index + 100}`)
  const analytics = await openPanel(
    page,
    pageAt({
      by: 'timeline',
      open: 'section',
      period: 'today',
      timeline: JSON.stringify({ scope: 'items', references }),
    }),
  )
  const names = analytics.getByRole('button', { name: /^Remove “MAIN-\d+”$/u })
  await expect(names).toHaveCount(100)
  await expect.poll(() => reads.at(-1)).toBe(references.join(','))
  await names.first().click()
  await expect(names).toHaveCount(99)
  await expect.poll(() => reads.at(-1)).toBe(references.slice(1).join(','))
  await page.goBack()
  await expect(names).toHaveCount(100)
  await page.goForward()
  await expect(names).toHaveCount(99)
  const count = reads.length
  await page.reload()
  await expect(names).toHaveCount(99)
  await expect.poll(() => reads.length).toBeGreaterThan(count)
  expect(reads.at(-1)).toBe(references.slice(1).join(','))
})
