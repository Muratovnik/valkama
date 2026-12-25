/**
 * A panel's edge dragged beside a full board, in the built application.
 *
 * Every step of the drag gives the board a new width. The width the board measured reached every
 * tile by inheritance, so a step styled some six thousand elements, and the tiles far out of sight
 * were laid out and painted with the rest: a frame took three times what it had. DESIGN.md has the
 * edge follow the pointer with nothing waiting for the release, so what is on show takes its new
 * width as the edge moves, and what is out of sight takes it once the edge is let go.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { openBoard } from './boardPage.ts'
import { serveSpace, stillFrames } from './longSpace.ts'
import { space } from './served/boardLoad.ts'
import { styledBy } from './styledBy.ts'
import { test } from './test.ts'

/** The trace's snapshots style the page on their own, which this file counts. */
test.use({ trace: 'off' })

const STEPS = 10

/** Which tiles the browser draws, how wide the first on show stands and where it starts. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-board-tile]')]
    const inside = (tile: HTMLElement) => {
      const box = tile.getBoundingClientRect()
      const port = tile.closest('.column-scroll')?.getBoundingClientRect()
      const board = tile.closest('[data-board-columns]')?.getBoundingClientRect()
      return (
        port !== undefined &&
        board !== undefined &&
        box.bottom > port.top &&
        box.top < port.bottom &&
        box.left < board.right
      )
    }
    const seen = tiles.filter((tile) => inside(tile))
    const skipped = (tile: HTMLElement) =>
      tile.firstElementChild?.checkVisibility({ contentVisibilityAuto: true }) === false
    const first = seen[0]?.getBoundingClientRect()
    return {
      seenSkipped: seen.filter((tile) => skipped(tile)).length,
      skipped: tiles.filter((tile) => skipped(tile)).length,
      tiles: tiles.length,
      top: first?.top,
      width: first?.width ?? 0,
    }
  })

test('an edge follows the pointer without the tiles out of sight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 })
  await installBackend(page)
  await serveSpace(page, space(true))
  await openBoard(page, {})
  await stillFrames(page)
  const inTiles = await page.locator('[data-board-tile] *').count()
  expect(inTiles).toBeGreaterThan(500)
  const rest = await drawn(page)
  expect(rest.skipped).toBe(0)

  const edge = page.getByRole('separator', { name: 'Navigation width' })
  const box = await edge.boundingBox()
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2
  await page.mouse.move(x, 300)
  await page.mouse.down()
  // The first step also marks what is out of sight, so the steps after it are counted.
  await page.mouse.move(x + 6, 300)
  await stillFrames(page)
  const counts = await styledBy(page, async () => {
    for (let step = 2; step <= STEPS; step += 1) {
      await page.mouse.move(x + 6 * step, 300)
      await stillFrames(page)
    }
  })
  const dragged = await drawn(page)
  expect(dragged.width).not.toBe(rest.width)
  expect(dragged.top).toBe(rest.top)
  expect(dragged.seenSkipped).toBe(0)
  // The browser draws a margin about the window, and this board is only a few windows long.
  expect(dragged.skipped).toBeGreaterThan(rest.tiles / 4)
  expect(counts.length).toBeGreaterThanOrEqual(STEPS - 1)
  expect(Math.max(...counts)).toBeLessThan(inTiles / 2)

  await page.mouse.up()
  await stillFrames(page)
  const released = await drawn(page)
  expect(released.skipped).toBe(0)
  expect(released.width).toBe(dragged.width)
  expect(released.top).toBe(rest.top)
})
