import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { workItem } from './planningFixtures.ts'
import { visibleCard } from './workspacePage.ts'

export async function placeCardRight(page: Page) {
  await expect(page.locator('[data-workspace-card]:visible')).toBeVisible()
  await page
    .getByRole('button', { name: /^(Arrange the selected tab|Расположить выбранную вкладку)$/u })
    .press('Enter')
  await page
    .getByRole('menuitem', { name: /^(Place on the right|Разместить справа)$/u })
    .press('Enter')
  await expect(page.locator('[data-workspace-side="right"] [data-workspace-card]')).toBeVisible()
}

export async function openBeside(page: Page) {
  await page.setViewportSize({ width: 1643, height: 885 })
  await installBackend(page, {
    card: (read) => ({ ...read, claim: null, claim_ref: '', claim_state: null, links: [] }),
  })
  await page.goto(boardRoute())
  const filter = page.getByRole('combobox', { name: 'Filter work' })
  await filter.fill(workItem.reference)
  const tile = page.locator(`[data-board-tile="${workItem.reference}"]`)
  const original = await tile.evaluate((node) => getComputedStyle(node).backgroundColor)
  await page.locator(`li[data-reference="${workItem.reference}"]`).click()
  await placeCardRight(page)
  const card = visibleCard(page)
  const left = page.locator('[data-workspace-side="left"]')
  const right = page.locator('[data-workspace-side="right"]')
  await expect(right.locator('[data-workspace-card]')).toBeVisible()
  await expect(left.getByRole('combobox', { name: 'Filter work' })).toHaveValue(workItem.reference)
  await expect(card.getByText(workItem.description, { exact: true })).toBeVisible()
  return { card, left, right, filter, tile, original }
}

export async function pairOnWideScreen(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 732) await placeCardRight(page)
}
