/**
 * The overview of the Analytics page as its specs open it: a week of work to Wednesday
 * afternoon beside the same days of the week before, and the opener that waits for every read
 * of the overview to land. Every id, name and number is made up.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { pageAt } from './analyticsPage.ts'
import { holdBack } from './heldWrite.ts'
export { WORLD } from './served/overviewPage.ts'

/** A name under the pointer must stay put when the age of the report updates. */
export async function expectNameThroughTick(panel: Locator, hint: Locator, text: string) {
  const offset = await panel.evaluate((node) => node.scrollTop)
  expect(offset).toBeGreaterThan(0)
  await expect(hint).toBeVisible()
  await expect(hint).toHaveText(text)

  // The age ticks while the pointer stays over this name. A scroll adjustment on each
  // tick used to carry the next row under it and close the hint.
  const age = panel.page().locator('.analytics-bar-fresh-shown')
  await expect(age).toBeVisible()
  await expect(age).toHaveText(/\S/u)
  await expect(age).not.toHaveText((await age.textContent()) ?? '')
  await expect(panel).toHaveJSProperty('scrollTop', offset)
  await expect(hint).toBeVisible()
  await expect(hint).toHaveText(text)
}

/** Opens the page at an address and waits until the overview's reads have all landed. */
export async function openOverview(page: Page, width: number, height: number, address = pageAt()) {
  await page.setViewportSize({ width, height })
  await page.goto(address)
  const panel = page.locator('.analytics-panel')
  await expect(panel.locator('.overview-panel')).toBeVisible()
  await expect(panel.locator('.overview-top')).not.toHaveCount(0)
  for (const card of await panel.locator('.overview-top').all())
    await expect(card.locator('.ranked-row').first()).toBeVisible()
  await expect(panel.locator('.period-before').first()).toBeAttached()
  return panel
}

/** A change of period replaces the current entry and evicts the overview from the cache. */
export async function backToOverview(page: Page, panel: Locator, changePeriod: boolean) {
  if (!changePeriod) {
    await page.goBack()
    return
  }
  await page.getByRole('radio', { name: 'Today', exact: true }).click()
  await expect(panel.locator('.dimension-panel:not([inert])')).toBeVisible()
  await panel.focus()
  const { held, release } = holdBack()
  await page.route('**/api/analytics/usage?*', async (route) => {
    await held
    await route.fallback()
  })
  try {
    await page.goBack()
    await expect(panel.locator('.overview-panel[inert]')).toBeVisible()
    await expect(panel).toBeFocused()
  } finally {
    release()
  }
}
