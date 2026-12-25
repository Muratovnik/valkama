/** The graph's key, which opens from the «i» after the camera's controls and stands over the page. */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

/** Open the key by a press on its sign, called `name` in the page's language. */
export async function openKey(page: Page, name = 'Marks on the graph') {
  await page.locator('.graph-camera-actions').getByRole('button', { name, exact: true }).click()
  const key = page.locator('.graph-legend')
  await expect(key).toBeVisible()
  return key
}

export async function closeKey(page: Page) {
  await page.keyboard.press('Escape')
  await expect(page.locator('.graph-legend')).toHaveCount(0)
}

/** The lines and the marks on them the key names now (`data-line`), in its order. */
export async function keyedLines(page: Page) {
  const key = await openKey(page)
  const lines = await key
    .locator('[data-line]')
    .evaluateAll((entries) => entries.map((entry) => (entry as HTMLElement).dataset.line ?? ''))
  await closeKey(page)
  return lines
}
