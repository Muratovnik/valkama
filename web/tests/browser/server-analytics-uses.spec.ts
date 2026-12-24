import { expect } from '@playwright/test'
import type { APIRequestContext } from '@playwright/test'

import { asPersonsBrowser } from './personBrowser.ts'
import { valkama } from './serverCommand.ts'
import { test } from './test.ts'

/**
 * Opening the Analytics page counts one opening, through the real server rather than
 * mocked routes, and the count is read back through `GET /api/analytics/uses`
 * (connection contract, "How often each analytics surface is opened"). The browser this spec
 * drives says so (`navigator.webdriver`), and its opening is not counted until the page is made
 * to answer as a person's browser does.
 *
 * Runs only with VALKAMA_BROWSER_STORE naming a store for the server. Several runs may
 * share one store, so the test compares the count with the one it read before.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** A date as the counts name days. */
function date(moment: Date) {
  return moment.toISOString().slice(0, 10)
}

/**
 * The openings of the page counted from yesterday to tomorrow in UTC: wide enough to
 * hold the day the page counts on at any offset from UTC.
 */
async function pageOpenings(request: APIRequestContext) {
  const now = Date.now()
  const query = new URLSearchParams({
    from: date(new Date(now - DAY_MS)),
    to: date(new Date(now + 2 * DAY_MS)),
  })
  const response = await request.get(`/api/analytics/uses?${query}`)
  expect(response.status()).toBe(200)
  const answer = (await response.json()) as { uses: { total: { page_open: number } } }
  return answer.uses.total.page_open
}

test('the Analytics page counts an opening by a person, not by a driven browser', async ({
  context,
  page,
  request,
}) => {
  // The report verifies its primary store even when no project has been registered yet.
  valkama('projects', 'upgrade')
  const before = await pageOpenings(request)

  // The driven browser first, and its tab stays open: the count waited for below is one above,
  // so a report of its opening, sent before the person's, would show as two.
  await page.goto('/modules/analytics/global')
  await expect(page.locator('.analytics-page')).toBeVisible()
  expect(await page.evaluate(() => navigator.webdriver)).toBe(true)

  const person = await context.newPage()
  await asPersonsBrowser(person)
  await person.goto('/modules/analytics/global')
  await expect(person.locator('.analytics-page')).toBeVisible()
  await expect.poll(() => pageOpenings(request), { timeout: 10_000 }).toBe(before + 1)
})
