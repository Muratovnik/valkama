/** A successful retry removes the failure and leaves keyboard focus in Pauses. */
import { expect } from '@playwright/test'

import { PAUSES, pausesAnswer } from '../fixtures/pauses.ts'
import { pageAt, serve } from './analyticsPage.ts'
import { focusedByKey, inSightClear } from './heldWrite.ts'
import { test } from './test.ts'

for (const { width, locale } of [
  { width: 1440, locale: 'en-US' },
  { width: 390, locale: 'ru-RU' },
]) {
  test.describe(`Pauses retry at ${String(width)} in ${locale}`, () => {
    test.use({ locale })

    test('a successful retry leaves focus in the loaded section', async ({ page }) => {
      await serve(page)
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      let failed = true
      await page.route('**/api/analytics/pauses?*', (route) =>
        failed
          ? route.fulfill({ status: 500, json: {} })
          : route.fulfill({ json: pausesAnswer(PAUSES) }),
      )
      await page.goto(pageAt({ by: 'pauses', period: 'today', open: 'section' }))
      const panel = page.locator('.pauses-panel')
      const retry = panel.locator('.platform-state-retry')
      await expect(retry).toBeVisible()

      failed = false
      await retry.focus()
      await page.keyboard.press('Enter')

      await expect(retry).toHaveCount(0)
      await expect(panel.locator('[data-environment]').first()).toBeVisible()
      const landing = page.locator('.pauses-panel:focus, .pauses-panel :is(h2,h3):focus')
      await expect(landing).toHaveCount(1)
      await focusedByKey(landing)
      // By its middle: the «ⓘ» beside the heading answers a finger over the heading's last letters.
      expect(await inSightClear(landing, false)).toBe(true)
    })
  })
}
