import { expect } from '@playwright/test'

import { filterRouteState } from '@/entities/work-item/utils/workFilter.ts'

import { installBackend } from './backend.ts'
import { boardSpace } from './boardFixtures.ts'
import { boardRoute, openBoard, serve as serveLanes } from './boardPage.ts'
import { requireBackend } from './browserDoubles.ts'
import { serve } from './columnFoldFixture.ts'
import { hint } from './hintFramesPage.ts'
import { identity, workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'
import { placeCardRight } from './workspacePlacement.ts'

test('the active count route opens on the match and refining it leaves it in place', async ({
  page,
}) => {
  await serve(page, 'en', 800)
  await page.goto(boardRoute(filterRouteState({ text: '', category: ['active'] })))
  const match = page.locator('[data-board-tile="MAIN-610"]')
  const board = page.locator('[data-board-columns]')
  await expect(match).toBeInViewport({ ratio: 0.98 })
  const left = await board.evaluate((node) => node.scrollLeft)
  const field = page.getByRole('combobox', { name: 'Filter work' })
  await field.fill('blocker')
  await field.press('Escape')
  await expect(field).toHaveValue('blocker')
  await expect(match).toBeInViewport({ ratio: 0.98 })
  expect(await board.evaluate((node) => node.scrollLeft)).toBe(left)
})

for (const width of [390, 1280])
  for (const [query, count, target] of [
    ['MAIN-610', 1, 'In progress'],
    ['blocker', 2, 'Ready'],
  ] as const)
    test(`the action reveals the first of ${count} cards without pulling a swipe back at ${width}`, async ({
      page,
    }) => {
      await serve(page, 'en', width)
      await page.goto(boardRoute())
      const board = page.locator('[data-board-columns]')
      const tiles = board.locator('[data-board-tile]')
      const field = page.getByRole('combobox', { name: 'Filter work' })
      const reveal = page.getByRole('button', { name: `To the match · ${target}`, exact: true })
      await expect(board.locator('[data-board-tile="MAIN-601"]')).toBeInViewport()
      await field.fill(query)
      await field.press('Escape')
      await expect(tiles).toHaveCount(count)
      await expect(tiles.first()).toBeInViewport()
      await expect(field).toBeFocused()
      // A match in sight needs no way to it.
      await expect(reveal).toHaveCount(0)
      await page.setViewportSize({ width: 390, height: 844 })
      await board.evaluate((node) => {
        node.scrollLeft = 0
      })
      await expect(tiles.first()).not.toBeInViewport()
      await reveal.click()
      await expect(tiles.first()).toBeInViewport({ ratio: 0.98 })
      await expect(reveal).toHaveCount(0)
      const opener = tiles.first().getByRole('button', { name: /MAIN-6(09|10) /u })
      await expect(opener).toBeFocused()
      await board.evaluate((node) => {
        node.scrollLeft = 0
      })
      await field.fill('missing title')
      await expect(reveal).toHaveCount(0)
      await field.fill(query)
      await field.press('Escape')
      await expect(tiles).toHaveCount(count)
      await expect(tiles.first()).toBeInViewport()
      await board.evaluate((node) => {
        node.scrollLeft = 0
      })
      await reveal.press('Enter')
      await expect(opener).toBeFocused()
      await expect(tiles.first()).toBeInViewport({ ratio: 0.98 })
      await page.getByRole('button', { name: 'Clear the text', exact: true }).click()
      await expect(field).toHaveValue('')
      await expect(board.locator('[data-board-tile="MAIN-601"]')).toBeAttached()
    })

for (const width of [390, 1280]) {
  test(`show a closed result inside a folded goal at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await installBackend(page)
    await serveLanes(page)
    await openBoard(page)
    const field = page.getByRole('combobox', { name: 'Filter work' })
    const lane = page.getByRole('region', { name: 'The first board' })
    await field.fill('MAIN-421')
    await field.press('Escape')
    const result = page.locator('[data-board-tile="MAIN-421"]')
    const reveal = page.getByRole('button', { name: 'To the match · Done' })
    const fold = lane.getByRole('button', { name: /The first board/u }).first()
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    await fold.press('Enter')
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await expect(reveal).toBeVisible()
    await expect(result).toHaveCount(0)
    await reveal.press('Enter')
    await expect(result).toBeInViewport({ ratio: 0.98 })
    await expect(result.getByRole('button', { name: /MAIN-421 /u })).toBeFocused()
    await field.fill('nothing matches this')
    await expect(reveal).toHaveCount(0)
    // The words say it and offer the way out, with neither the number hidden nor a reason.
    const nothing = page.locator('.workspace-stage .data-empty').and(page.getByRole('status'))
    await expect(nothing).toContainText('No tasks match these filters')
    await expect(nothing).not.toContainText(/\d/u)
    await nothing.getByRole('button', { name: 'Reset filters', exact: true }).click()
    await expect(field).toHaveValue('')
    await expect(field).toBeFocused()
    await expect(lane).toBeVisible()
  })
}

test('jumping to a filtered card by keyboard reveals its cut title until Escape', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await installBackend(page)
  await serveLanes(page)
  const title = `${'Read the entire title of the card '.repeat(5)}including the end`
  requireBackend(page, 'long title').boardItems = () =>
    boardSpace().map((row) => (row.reference === 'MAIN-421' ? { ...row, title } : row))
  await openBoard(page, {})
  const field = page.getByRole('combobox', { name: 'Filter work' })
  await field.fill('MAIN-421')
  await field.press('Escape')
  const jump = page.getByRole('button', { name: 'To the match · Done' })
  const opener = page.getByRole('button', { name: /MAIN-421 Read the entire title/u })
  const scrollAway = () =>
    page.locator('[data-board-columns]').evaluate((board) => {
      board.scrollLeft = 0
    })
  await expect(opener).toBeInViewport()
  await scrollAway()
  await jump.click()
  await expect(opener).toBeFocused()
  await expect(hint(page)).toHaveCount(0)
  await scrollAway()
  await jump.press('Enter')
  await expect(opener).toBeFocused()
  await expect(hint(page)).toContainText('including the end')
  await page.keyboard.press('Escape')
  await expect(hint(page)).toHaveCount(0)
  await expect(opener).toBeFocused()
})

function closedExample() {
  const item = boardSpace().find((item) => item.reference === 'MAIN-421')
  if (!item) throw new Error('Missing closed work')
  return item
}

for (const group of ['none', 'goal']) {
  test(`a short board keeps the open tile in view while the reader scrolls to the description (${group})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 420 })
    await installBackend(page)
    await page.goto(boardRoute({ group }))
    const tile = page.locator(`[data-board-tile="${workItem.reference}"]`)
    await tile.locator('.tile-open').click()
    await placeCardRight(page)
    const marker = tile.getByText('Open in next pane')
    await expect(marker).toBeInViewport({ ratio: 1 })
    await expect(tile.locator('.tile-open')).toBeInViewport({ ratio: 1 })
    const card = visibleCard(page)
    const description = card.getByText(workItem.description, { exact: true })
    await expect(description).toBeVisible()
    await card.hover()
    await page.mouse.wheel(0, 220)
    await expect(description).toBeInViewport()
    await expect(marker).toBeInViewport({ ratio: 1 })
  })
}

test('a shorter board keeps the selected tile until the reader scrolls away', async ({ page }) => {
  await page.setViewportSize({ width: 1458, height: 780 })
  await installBackend(page)
  await serveLanes(page)
  const fixture = requireBackend(page, 'closed work')
  const last = closedExample()
  const earlier = Array.from({ length: 29 }, (_, i) => ({
    ...last,
    reference: `MAIN-${700 + i}`,
    number: 700 + i,
    work_item_id: identity(700 + i),
    closed_at: '2026-10-25T10:00:00Z',
  }))
  fixture.boardItems = () => [...earlier, last]
  await openBoard(page, {})
  const tile = page.locator('[data-board-tile="MAIN-421"]')
  await tile.getByRole('button', { name: /MAIN-421 /u }).click()
  await placeCardRight(page)
  await expect(tile).toBeInViewport()
  await page.setViewportSize({ width: 1024, height: 420 })
  await expect(tile).toBeInViewport({ ratio: 0.95 })
  const top = page.locator('[data-board-tile="MAIN-728"]')
  await top.scrollIntoViewIfNeeded()
  await expect(top).toBeInViewport()
  await expect(tile).not.toBeInViewport()
  await page.setViewportSize({ width: 1458, height: 780 })
  await expect(tile).not.toBeInViewport()
  await expect(top).toBeInViewport()
})
