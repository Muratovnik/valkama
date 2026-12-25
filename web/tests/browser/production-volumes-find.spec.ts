/**
 * Finding a goal from the Volumes page's field in the real app, against a double of the server's
 * read. The oracle is the page's contract in DESIGN.md («Volumes»): a goal found by its number or a
 * word of its title stands in sight with the focus on it, however long the table, the menu gone,
 * and the line over the numbers and the table keep to the window.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { goalRow, spentOf, volumesAnswer } from '../support/volumesDouble.ts'
import { installBackend } from './backend.ts'
import { inSightClear } from './heldWrite.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const partial = { ...spentOf(90_000, 12_300_000), unpriced_tokens: 400_000 }

function answer() {
  const goals = Array.from({ length: 40 }, (_, index) =>
    goalRow({
      reference: `MAIN-${100 + index}`,
      title: index === 30 ? 'Measure the harbour' : `Goal number ${index}`,
      total: 3,
      closed: 1,
      spent: partial,
      remaining: { seconds: 7200, anew: 40_000, basis: 7, estimated: 2, unestimated: 0 },
    }),
  )
  return volumesAnswer({ categories: { active: 3 }, goals })
}

for (const [locale, width] of [
  ['ru-RU', 1440],
  ['ru-RU', 1024],
  ['ru-RU', 390],
  ['en-US', 390],
] as const) {
  test.describe(`${locale} at ${width}px`, () => {
    test.use({ locale })

    test('a goal is found by its number and by a word of its title', async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 })
      await installBackend(page)
      await page.route('**/api/planning/volumes?*', (route) => route.fulfill({ json: answer() }))
      await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope }))
      await expect(page.locator('[data-count-window="current"]')).toBeInViewport({ ratio: 1 })
      // The goal looked for stands past the first rows the table draws.
      await expect(page.locator('tbody tr[data-reference]')).toHaveCount(30)

      const field = page.locator('.volumes-filter').getByRole('combobox')
      const options = page.getByRole('option')
      const row = page.locator('tr[data-reference="MAIN-130"]')
      for (const text of ['130', 'harbour']) {
        await field.click()
        await field.fill(text)
        await expect(options).toHaveText([/MAIN-130 Measure the harbour/u])
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(row).toBeFocused()
        await expect(options).toHaveCount(0)
        await expect.poll(() => inSightClear(row.locator('[data-part="reference"]'))).toBe(true)
      }
      await expect(row.locator('[data-figure="spent"]')).toContainText(/\((?:partial|частично)\)/u)
      const sideways = await page
        .locator('.volumes-goals [data-region="table-frame"]')
        .evaluate((frame) => frame.scrollWidth - frame.clientWidth)
      expect(sideways).toBeLessThanOrEqual(0)
      await page.screenshot({ path: info.outputPath(`found-${locale}-${width}.png`) })
    })
  })
}
