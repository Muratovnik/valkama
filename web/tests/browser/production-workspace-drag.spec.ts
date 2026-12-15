import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute, shot } from './boardPage.ts'
import { workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

async function bounds(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected the control on screen')
  return box
}

async function startDrag(tab: Locator, x: number, y: number, kind: string) {
  const page = tab.page()
  const box = await bounds(tab)
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
  await expect(page.locator(`[data-workspace-drop="${kind}"]`)).toBeVisible()
}

async function openBeside(page: Page) {
  await page.setViewportSize({ width: 1643, height: 885 })
  await installBackend(page, {
    card: (read) => ({ ...read, claim: null, claim_ref: '', claim_state: null, links: [] }),
  })
  await page.goto(boardRoute())
  const filter = page.getByRole('combobox', { name: 'Filter work' })
  await filter.fill(workItem.reference)
  await page.locator(`li[data-reference="${workItem.reference}"]`).click()
  const card = visibleCard(page)
  const left = page.locator('[data-workspace-side="left"]')
  const right = page.locator('[data-workspace-side="right"]')
  await expect(right.locator('[data-workspace-card]')).toBeVisible()
  await expect(left.getByRole('combobox', { name: 'Filter work' })).toHaveValue(workItem.reference)
  await expect(card.getByText(workItem.description, { exact: true })).toBeVisible()
  return { card, left, right, filter }
}

test('the card keeps the board in reach and places Claim next to the unassigned holder', async ({
  page,
}, info) => {
  const { card, left, right, filter } = await openBeside(page)
  const priority = card.getByRole('combobox', { name: /^Priority:/u })
  const state = card.getByRole('combobox', { name: /^State:/u })
  const claim = card.getByRole('button', { name: 'Claim', exact: true })
  const holder = card.locator('[data-fact="holder"]').getByText('Unassigned', { exact: true })
  await expect(claim).toBeVisible()
  await expect(holder).toBeVisible()
  const owner = await bounds(holder)
  const action = await bounds(claim)
  expect(action.x).toBeGreaterThanOrEqual(owner.x + owner.width)
  expect(action.x - (owner.x + owner.width)).toBeLessThan(32)
  expect(Math.abs(owner.y + owner.height / 2 - action.y - action.height / 2)).toBeLessThan(4)
  const first = await bounds(priority)
  const second = await bounds(state)
  expect(Math.abs(first.y - second.y)).toBeLessThan(2)
  const text = await bounds(card.getByText(workItem.description, { exact: true }))
  expect(text.y).toBeLessThan(520)
  await page.screenshot(shot(info, 'card-beside-board.png'))
  await filter.focus()
  await expect(left).toHaveAttribute('data-workspace-active', 'true')
  await claim.focus()
  await expect(right).toHaveAttribute('data-workspace-active', 'true')
  await page.setViewportSize({ width: 760, height: 885 })
  await expect(filter).toBeVisible()
  await expect(claim).toBeInViewport({ ratio: 0.99 })
  await page.setViewportSize({ width: 390, height: 885 })
  await expect(filter).toBeHidden()
  await expect(claim).toBeVisible()
  await page.setViewportSize({ width: 1643, height: 885 })
  await expect(filter).toHaveValue(workItem.reference)
})

test('drag preview cancels, rejoins, splits and reorders a dirty card without losing its draft', async ({
  page,
}, info) => {
  const { card, filter } = await openBeside(page)
  const draft = card.locator('.discussion-form').getByRole('textbox')
  await draft.fill('Review these two columns')
  const strip = page.getByRole('tablist', { name: 'Open tabs' })
  const source = strip.getByRole('tab', { name: /Work/u })
  const tab = strip.getByRole('tab', { name: /MAIN-264/u })
  const area = await bounds(page.locator('[data-workspace-panes]'))
  const y = area.y + area.height / 3
  const centre = area.x + area.width / 2
  // Cancelling a drag of the other tab must leave focus on the target of Delete and Move.
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await startDrag(source, centre, y, 'join')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tab).toBeFocused()
  await page.keyboard.press('Alt+Shift+ArrowLeft')
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/MAIN-264/u)
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/Work/u)
  await startDrag(tab, centre, y, 'join')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('[data-workspace-drop]')).toHaveCount(0)
  await expect(filter).toBeVisible()
  await expect(draft).toHaveValue('Review these two columns')
  await startDrag(tab, centre, y, 'join')
  await page.mouse.up()
  await expect(filter).toBeHidden()
  await expect(draft).toHaveValue('Review these two columns')
  await startDrag(tab, area.x + 30, y, 'left')
  await page.screenshot(shot(info, 'split-preview.png'))
  await page.mouse.up()
  await expect(page.locator('[data-workspace-side="left"] [data-workspace-card]')).toBeVisible()
  await expect(filter).toHaveValue(workItem.reference)
  const board = await bounds(source)
  await startDrag(tab, board.x + 5, board.y + board.height / 2, 'order')
  await page.mouse.up()
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/MAIN-264/u)
  await expect(tab).toBeFocused()
  await tab.press('Alt+Shift+ArrowRight')
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/Work/u)
  await expect(tab).toBeFocused()
  await expect(draft).toHaveValue('Review these two columns')
  await expect(filter).toHaveValue(workItem.reference)
})
