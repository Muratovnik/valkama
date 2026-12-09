import { expect } from '@playwright/test'

import { answerUsage } from '../fixtures/analytics.ts'
import { openReport, pageAt, serve } from './analyticsPage.ts'
import { RAIL, WORLD } from './served/analyticsNames.ts'
import { test } from './test.ts'

test('the executor report shows period background beside the same work time', async ({ page }) => {
  await serve(page, WORLD)
  await page.clock.setSystemTime(new Date(2026, 10, 11, 14, 30))
  let backgroundMeasured = true
  await page.route('**/api/analytics/usage?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    const answer = answerUsage(WORLD, query)
    if (query.get('group_by') === 'executor') {
      Object.assign(answer.usage, {
        background: backgroundMeasured
          ? { seconds: 1800, executors: { [RAIL.id]: 1800 }, unavailable_filters: [] }
          : { seconds: null, executors: {}, unavailable_filters: ['model'] },
      })
    }
    await route.fulfill({ json: answer })
  })

  const address = pageAt({ by: 'executor', period: 'today', measure: 'time' })
  const table = page.getByRole('table').filter({
    has: page.getByRole('columnheader', { name: 'Background', exact: true }),
  })
  const row = table.getByRole('row').filter({ hasText: 'Fix the rail' })
  const work = row.locator('[data-measure="time"]')
  const background = row.locator('[data-measure="time"] + [data-measure="background"]')
  const summary = page.getByRole('radio').filter({
    has: page.locator('[data-measure="time"]'),
  })

  await openReport(page, 1280, address)
  await expect(work).toHaveText(/^5\s*h$/u)
  await expect(background).toHaveText(/^30\s*min$/u)
  await expect(summary).toContainText(/Background · 30\s*min/u)

  backgroundMeasured = false
  await openReport(page, 390, address)
  await expect(work).toHaveText(/^5\s*h$/u)
  await expect(background).toHaveText('—')
  await expect(summary).toContainText('Background data unavailable for this filter')
})
