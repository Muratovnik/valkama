import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { finderRow } from './finderRows.ts'
import { spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

// The keyboard path a reader uses all day: search, close, open again, type. The
// query kept from the first search must be replaced by the first keystroke.
for (const { method, select } of [
  { method: 'keyboard', select: (page: Page, _row: Locator) => page.keyboard.press('End') },
  { method: 'pointer', select: (_page: Page, row: Locator) => row.hover() },
]) {
  test(`a reopened finder forgets the previous ${method} command target`, async ({ page }) => {
    await installBackend(page)
    await page.route('**/api/modules/planning/search?*', (route) =>
      route.fulfill({
        json: {
          interface_version: 'valkama-planning-search',
          query: new URL(route.request().url()).searchParams.get('q'),
          limit: 50,
          has_more: false,
          next_cursor: null,
          items: [
            finderRow({ reference: workItemRef.reference, title: 'First task', writable: true }, 1),
            finderRow({ reference: 'MAIN-300', title: 'Second task', writable: true }, 2),
          ],
          coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
        },
      }),
    )
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await expect(page.locator('.work-item-board')).toBeVisible()
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
    const search = dialog.getByRole('combobox')
    await search.fill('task')
    const second = dialog.getByRole('option').nth(1)
    await expect(second).toBeVisible()
    await select(page, second)
    await expect(second).toHaveAttribute('data-highlighted', '')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await page.keyboard.press('Control+k')
    await expect(dialog.getByRole('option').first()).toHaveAttribute('data-highlighted', '')
    await dialog.getByRole('radio', { name: 'Actions', exact: true }).click()
    await search.fill('>open')
    const command = dialog.getByRole('option').first()
    await expect(command).toHaveAttribute('aria-disabled', 'true')
    await expect(command).not.toContainText('MAIN-300')
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: 'Tasks', exact: true }).click()
    await expect(search).toHaveValue('task')
    await expect(dialog.getByRole('option').first()).toBeVisible()
    await search.click()
    await page.keyboard.press('Home')
    await dialog.getByRole('radio', { name: 'Actions', exact: true }).click()
    await search.fill('>open')
    await expect(command).toBeEnabled()
    await expect(command).toContainText(workItemRef.reference)
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-workspace-card]')).toBeVisible()
  })
}
