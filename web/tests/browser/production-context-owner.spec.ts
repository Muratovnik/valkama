import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { globalScope, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { boardScope, openBoardScope } from './workspacePage.ts'

test('Back dismisses the portfolio space list and gives the board its keyboard back', async ({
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
  await expect(boardScope(page)).toBeVisible()
  const address = page.url()
  await page
    .getByRole('tablist', { name: 'Open tabs' })
    .getByRole('tab', { name: 'Work', exact: true })
    .click()
  await expect(boardScope(page)).toBeHidden()
  const area = page.locator('header [data-scope-choice="space"]')
  await expect(area).toBeVisible()
  await area.getByRole('combobox').click()
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(address)
  await expect(boardScope(page)).toBeVisible()
  await expect(area).toBeHidden()
  await expect(list).toBeHidden()
  await page.keyboard.press('/')
  await expect(page.getByRole('combobox', { name: 'Filter work' })).toBeFocused()
})

test('In the board chooser, Escape leaves the space list before the dialog', async ({ page }) => {
  await installBackend(page, { includeEmptySpace: true })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  const dialog = await openBoardScope(page)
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
  await expect(boardScope(page)).toBeFocused()
})
