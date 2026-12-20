import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { workItem } from './planningFixtures.ts'
import { visibleCard } from './workspacePage.ts'

/** Include the space taken by the ellipsis when the rest is clipped. */
export async function expectTabStart(part: Locator, start: string) {
  await expect(part).toContainText(start)
  const fits = await part.evaluate((element, text) => {
    const node = element.firstChild
    if (!node?.textContent?.startsWith(text)) return false
    const prefix = document.createRange()
    prefix.setStart(node, 0)
    prefix.setEnd(node, text.length)
    const ellipsis =
      element.scrollWidth > element.clientWidth
        ? Number.parseFloat(getComputedStyle(element).fontSize)
        : 0
    return prefix.getBoundingClientRect().width + ellipsis <= element.clientWidth + 1
  }, start)
  expect(fits).toBe(true)
}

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
