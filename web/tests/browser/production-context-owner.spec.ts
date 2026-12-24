import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { globalScope, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { openScope, scopeButton, viewButton } from './workspacePage.ts'

test('The home’s tab, its entry in the panel and the logo open the one page and Back restores board shortcuts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installBackend(page, { includeEmptySpace: true })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await expect(page.locator('[data-part="open-space"]')).toHaveCount(2)
  await page
    .getByRole('article')
    .filter({ hasText: 'MAIN' })
    .locator('[data-part="open-space"]')
    .click()
  await expect(viewButton(page)).toBeVisible()
  const address = page.url()
  await page
    .getByRole('tablist', { name: 'Open tabs' })
    .getByRole('tab', { name: 'Home', exact: true })
    .click()
  await expect(viewButton(page)).toBeHidden()
  const overview = page.getByRole('main', { name: 'Home' })
  await expect(overview).toBeVisible()
  await expect(overview.locator('[data-part="open-space"]')).toHaveCount(2)
  for (const entry of [
    page
      .getByRole('navigation', { name: 'Sections' })
      .getByRole('button', { name: 'Home', exact: true })
      .and(page.locator('.module-planning')),
    page.getByRole('button', { name: 'Valkama', exact: true }),
  ]) {
    await page.goBack()
    await expect(page).toHaveURL(address)
    await expect(viewButton(page)).toBeVisible()
    await entry.press('Enter')
    await expect(overview).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Home', selected: true })).toHaveCount(1)
  }
  await page.goBack()
  await expect(page).toHaveURL(address)
  await expect(viewButton(page)).toBeVisible()
  await page.keyboard.press('/')
  await expect(page.getByRole('combobox', { name: 'Filter work' })).toBeFocused()
})

test('In a report’s chooser, Escape leaves the space list before the dialog', async ({ page }) => {
  await installBackend(page, { includeEmptySpace: true })
  await page.goto(serializePlatformRoute({ module_id: 'decisions', scope: spaceScope }))
  const dialog = await openScope(page)
  const picker = dialog.locator('[data-scope-choice="space"]').getByRole('combobox')
  await picker.click()
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  await expect(dialog).toBeVisible()
  await expect(picker).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(scopeButton(page)).toBeFocused()
})
