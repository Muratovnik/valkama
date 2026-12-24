import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { volumesAnswer } from '../support/volumesDouble.ts'
import { pageAt } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { serveLive } from './liveDouble.ts'
import { dayFields, ownPeriod } from './periodList.ts'
import { spaceScope } from './planningFixtures.ts'
import { DAYS } from './served/analyticsBarBand.ts'
import { test } from './test.ts'

/** The bar's own controls stand whole and apart, and the panel of the days inside the window. */
async function verifyDays(page: Page) {
  const bar = page.locator('.period-bar')
  await expect(dayFields(page)).toHaveCount(2)
  await page.evaluate(() => document.fonts.ready)
  for (const width of [740, 900, 940, 961, 1024, 1440, 560]) {
    await page.setViewportSize({ width, height: 768 })
    await expect
      .poll(
        () =>
          bar.evaluate((element) => {
            const bounds = element.getBoundingClientRect()
            const inside = (box: DOMRect) =>
              box.left >= bounds.left - 1 && box.right <= bounds.right + 1 && box.width > 20
            const controls = Array.from(
              element.querySelectorAll(
                '[role=combobox], .period-bar-periods, .period-bar-end button',
              ),
            )
            const seen = controls.map((el) => el.getBoundingClientRect())
            const overlap = seen.some((a, i) =>
              seen
                .slice(i + 1)
                .some(
                  (b) =>
                    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
                ),
            )
            const dates = [...element.querySelectorAll('input[type=date]')].map((field) =>
              field.getBoundingClientRect(),
            )
            return {
              dates: dates.filter((box) => inside(box) && box.width > 80).length,
              inside: seen.length >= 3 && seen.every((box) => inside(box)),
              readable: controls.some(
                (control, i) =>
                  control.matches('[role=combobox]') &&
                  seen[i].width >= (control.matches('input') ? 55 : 130),
              ),
              overlap,
            }
          }),
        { message: `Visible dates and controls at ${width}` },
      )
      .toEqual({ dates: 2, inside: true, readable: true, overlap: false })
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
})

test('point and custom dates remain visible together', async ({ page }) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'decisions',
      scope: spaceScope,
      state: { point: 'goal_close' },
    }),
  )
  await page.getByRole('radio', { name: 'Свой' }).click()
  const bar = page.locator('.period-bar')
  await expect(bar.getByRole('combobox', { name: 'Вид решения' })).toContainText('Закрытие цели')
  await expect(bar.getByRole('combobox', { name: 'Вид решения' })).toBeVisible()
  await expect(bar.getByRole('combobox', { name: 'Какие решения' })).toBeVisible()
  await verifyDays(page)
})

test('volume filter and custom dates remain visible together', async ({ page }) => {
  await installBackend(page)
  await page.route('**/api/planning/volumes?*', (route) => route.fulfill({ json: volumesAnswer() }))
  await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope }))
  await page.getByRole('radio', { name: 'Свой' }).click()
  await expect(page.locator('.period-bar').getByRole('combobox')).toBeVisible()
  await verifyDays(page)
})

test('analytics filter and custom dates remain visible together', async ({ page }) => {
  await serveLive(page, DAYS)
  await page.goto(pageAt({ period: 'custom', from: '2026-11-09', to: '2026-11-11' }))
  await ownPeriod(page).click()
  await expect(page.locator('.period-bar').getByRole('combobox')).toBeVisible()
  await verifyDays(page)
})

test('settings tabs stay in place across changes of scope', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  const tabs = page.locator('.settings-page-sections')
  await expect(tabs).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const choices = tabs.getByRole('tab')
  await expect(choices).toHaveCount(6)
  const top = () => tabs.evaluate((el) => el.getBoundingClientRect().top)
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 768 })
    const start = await top()
    for (const index of [1, 2, 3, 4, 0]) {
      await choices.nth(index).click()
      await expect(choices.nth(index)).toHaveAttribute('aria-selected', 'true')
      await expect.poll(top).toBe(start)
    }
  }
})
