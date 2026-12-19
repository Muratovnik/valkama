/** A destination keeps its place across changes of width and navigation layout. */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { settledBox } from './editorPage.ts'
import { globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

test('keeps moved destinations in order on the rail, its icons and the phone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: globalScope }))
  const edge = page.getByRole('separator', { name: 'Navigation width' })
  const move = page.getByRole('button', { name: 'Move Analytics', exact: true })
  const analytics = page.locator('.app-nav .module-analytics')
  const first = page.locator('.app-nav .nav-item').first()
  await expect(first).toHaveText('Spaces')
  await expect(move).toBeVisible()
  await edge.press('Home')
  await expect(edge).toHaveAttribute('aria-valuenow', '200')
  const label = await settledBox(analytics)
  const handle = await settledBox(move)
  expect(label.x + label.width).toBeLessThanOrEqual(handle.x)
  await move.click()
  await page.getByRole('menuitem', { name: 'Move up' }).click()
  await expect(move).toBeFocused()
  await expect(first).toHaveText('Analytics')
  await expect(page.locator('.nav-item.module-settings')).toHaveAttribute('aria-current', 'page')
  await page.reload()
  await expect(first).toHaveText('Analytics')
  await edge.press('End')
  await expect(edge).toHaveAttribute('aria-valuenow', '480')
  await page.getByRole('button', { name: 'Collapse navigation' }).click()
  await expect(move).toBeHidden()
  await expect(first).toHaveText('Analytics')
  await analytics.press('Alt+Shift+ArrowDown')
  await expect(analytics).toBeFocused()
  await expect(first).toHaveText('Spaces')
  await analytics.press('Alt+Shift+ArrowUp')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.nav-destinations').click()
  const headings = page.getByRole('dialog', { name: 'Product areas' }).locator('.nav-group-heading')
  await expect(headings).toHaveCount(0)
  await expect(first).toHaveText('Analytics')
  await move.click()
  await page.getByRole('menuitem', { name: 'Restore default order' }).click()
  await expect(move).toBeFocused()
  await expect(first).toHaveText('Spaces')
  await expect(headings).not.toHaveCount(0)
  await analytics.click()
  await expect(page.locator('.nav-destinations')).toHaveAttribute('aria-expanded', 'false')
})
