/** Reveal work once, without moving focus or reclaiming a manual scroll. */
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { installBackend } from './backend.ts'
import { openBoard } from './boardPage.ts'
import { brief, serveSpace, stateOf, stillFrames } from './longSpace.ts'
import { test } from './test.ts'

async function openWithEmptyBacklog(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await installBackend(page)
  await serveSpace(page, [brief(141, stateOf(2)), brief(142, stateOf(2))])
  await openBoard(page, {})
  const board = page.locator('.work-item-board')
  const first = board.locator('.work-item-column').first()
  await expect(first).toHaveAttribute('data-state', 'backlog')
  await expect(board.locator('li[data-reference="MAIN-141"]')).toBeInViewport({ ratio: 0.9 })
  await expect(board.locator(':focus')).toHaveCount(0)

  return { board, first }
}

test('a phone opens on work and lets the user scroll back to the empty drop target', async ({
  page,
}) => {
  const { board, first } = await openWithEmptyBacklog(page, 390)
  await expect(first).not.toBeInViewport()
  await board.evaluate((element) => element.scrollTo({ left: 0 }))
  await expect(first).toBeInViewport({ ratio: 0.9 })
  await page.setViewportSize({ width: 410, height: 844 })
  await stillFrames(page)
  await expect(first).toBeInViewport({ ratio: 0.9 })
})

test('a wide board keeps the empty backlog beside the populated column', async ({ page }) => {
  const { first } = await openWithEmptyBacklog(page, 1440)
  await expect(first).toBeInViewport({ ratio: 0.9 })
})

test('a desktop opens on work beyond several empty columns without claiming focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 820 })
  await installBackend(page)
  await serveSpace(page, [brief(141, stateOf(4)), brief(142, stateOf(4))])
  await openBoard(page, {})
  const board = page.locator('.work-item-board')
  await expect(board.locator('li[data-reference="MAIN-141"]')).toBeInViewport({ ratio: 0.9 })
  await expect(board.locator(':focus')).toHaveCount(0)
  await board.evaluate((element) => element.scrollTo({ left: 0 }))
  await page.setViewportSize({ width: 1040, height: 820 })
  await stillFrames(page)
  await expect(board.locator('.work-item-column').first()).toBeInViewport({ ratio: 0.9 })
})

test('a populated first column stays in view on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await serveSpace(page, [brief(141, stateOf(0)), brief(142, stateOf(2))])
  await openBoard(page, {})
  await stillFrames(page)
  await expect(page.locator('.work-item-board li[data-reference="MAIN-141"]')).toBeInViewport({
    ratio: 0.9,
  })
})
