import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { centre, openBoard, serve } from './boardPage.ts'
import { test } from './test.ts'
import { currentWorkspaceTab, visibleCard } from './workspacePage.ts'
import { pairOnWideScreen } from './workspacePlacement.ts'

/**
 * A board press in the moment after something has come back into view, before the browser
 * has drawn a frame of it. A scroll made by the page reaches that moment at once, and a main
 * thread busy with anything reaches it after any scroll. Chromium 156 skips the layout of a
 * `content-visibility: auto` element out of sight, and learns that it is back only from that
 * next frame. So a press there could reach no tile, and one that took focus out of the
 * element crashed the renderer. These presses come from a real pointer that stands still.
 */
async function awayAndBack(
  page: Page,
  scroller: Locator,
  target: Locator,
  away: { left?: number; top?: number },
) {
  const frame = () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))))
  await scroller.evaluate((node, to) => node.scrollTo(to), away)
  // Out of the scroller's sight, and known to be: the browser takes a frame to learn it.
  const [seen, around] = await Promise.all([target.boundingBox(), scroller.boundingBox()])
  const inSight =
    (seen?.x ?? 0) + (seen?.width ?? 0) > (around?.x ?? 0) &&
    (seen?.y ?? 0) < (around?.y ?? 0) + (around?.height ?? 0)
  expect(inSight).toBe(false)
  await frame()
  await frame()
  await target.scrollIntoViewIfNeeded()
  const { x, y } = await centre(target)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.up()
}

async function board(page: Page, state?: Record<string, string>) {
  await page.setViewportSize({ width: 820, height: 500 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, state)
}

const tileIn = (where: Locator) =>
  where.locator('.work-item-tile', { has: where.page().locator('[data-facet="kind"]') }).first()

const markOf = (tile: Locator) => tile.locator('[data-facet="kind"]').first()

test('a press on a tile just back in view opens its card, with focus held in it', async ({
  page,
}) => {
  await board(page, {})
  const tile = tileIn(page.locator('.work-item-column').first())
  await tile.locator('.tile-open').focus()
  await awayAndBack(page, page.locator('.work-item-board'), markOf(tile), { left: 30_000 })
  await expect(page.locator('.drawer')).toBeVisible()
})

test('a press on a tile just back in view opens its card, with focus elsewhere', async ({
  page,
}) => {
  await board(page, {})
  const tile = tileIn(page.locator('.work-item-column').first())
  await awayAndBack(page, page.locator('.work-item-board'), markOf(tile), { left: 30_000 })
  await expect(page.locator('.drawer')).toBeVisible()
})

test('a press on a tile in a lane just back in view opens its card, with focus held in it', async ({
  page,
}) => {
  await board(page)
  // A long space. A lane near the fold is laid out all the same, and this one is the last.
  await page.addStyleTag({ content: '.board-lane:first-of-type { padding-bottom: 6000px; }' })
  const tile = page.locator('.board-lane [data-reference="MAIN-264"] .work-item-tile')
  await tile.locator('.tile-open').focus()
  await awayAndBack(
    page,
    page.locator('.work-item-lanes'),
    tile.locator('[data-facet="priority"]'),
    { top: 0 },
  )
  await expect(page.locator('.drawer')).toBeVisible()
})

test('a press on what a lane says keeps focus in that lane, with no ring', async ({ page }) => {
  await board(page)
  const goal = page.locator('.board-lane.open').first()
  const { x, y } = await centre(goal.locator('.lane-counts'))
  await page.mouse.click(x, y)
  await expect(goal).toBeFocused()
  await page.keyboard.press('Shift')
  await expect(goal).toHaveCSS('outline-style', 'none')
  await page.keyboard.press('Tab')
  expect(await goal.evaluate((node) => node.contains(document.activeElement))).toBe(true)
})

/** The card is open and the keys that read it work, so focus is still inside it. */
async function readable(page: Page) {
  await expect(visibleCard(page)).toHaveCSS('transform', 'none')
  await expect(page.locator('.drawer-frame-body > *').first()).toBeVisible()
  // A card long enough to have somewhere to go.
  await page.addStyleTag({
    content: '.drawer-frame-body::after { content: ""; display: block; height: 3000px; }',
  })
  await page.keyboard.press('PageDown')
  await expect
    .poll(() => page.locator('.drawer-frame-body').evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0)
}

test('a double click on a tile leaves its card open, its keys alive', async ({ page }) => {
  await board(page, {})
  const title = tileIn(page.locator('.work-item-column').first()).locator('.tile-open')
  await title.scrollIntoViewIfNeeded()
  const { x, y } = await centre(title)
  await page.mouse.dblclick(x, y)
  // The second press must leave the card opened by the first press readable.
  await readable(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
})

for (const width of [731, 1680]) {
  const split = width === 1680
  const atSecondPress = (reference: string | null) =>
    split ? `[data-board-tile="${reference}"]` : '[data-workspace-card]'
  const checkReader = async (page: Page) => {
    if (!split) return
    // Reopening the same item restores the reader even before its response arrives.
    const reader = page.locator('[data-workspace-card]:focus-within')
    await expect(reader).toBeVisible()
    await page.keyboard.press('F6')
    await expect(page.locator('[data-workspace-panel]:focus-within .work-item-board')).toBeVisible()
    await page.keyboard.press('Shift+F6')
    await expect(reader).toBeVisible()
  }

  test(`a second press past the double click interval, on a card reading slowly, leaves it open at ${width}px`, async ({
    page,
  }) => {
    await board(page, {})
    await page.setViewportSize({ width, height: 1050 })
    // The card reads until the second press has landed: held, not timed.
    const gate: { open?: () => void } = {}
    const answered = new Promise<void>((done) => {
      gate.open = done
    })
    await page.route('**/api/modules/planning/work-item?*', async (route) => {
      await answered
      await route.fallback()
    })
    const reading = page.waitForRequest('**/api/modules/planning/work-item?*')
    const tile = tileIn(page.locator('.work-item-column').first())
    await expect(tile).toHaveAttribute('data-board-tile', /^MAIN-\d+$/u)
    const target = atSecondPress(await tile.getAttribute('data-board-tile'))
    const title = tile.locator('.tile-open')
    await title.scrollIntoViewIfNeeded()
    const { x, y } = await centre(title)
    await page.mouse.click(x, y)
    await reading
    await expect(page.locator('[data-workspace-card]')).toBeVisible()
    await pairOnWideScreen(page)
    await expect(page.locator('.work-item-board')).toBeVisible({ visible: split })
    await expect
      .poll(() =>
        page.evaluate((at) => Boolean(document.elementFromPoint(at.x, at.y)?.closest(at.target)), {
          x,
          y,
          target,
        }),
      )
      .toBe(true)
    // A browser counts this press as a first one, so only where it stands can tell it apart.
    await page.mouse.click(x, y)
    await checkReader(page)
    gate.open?.()
    await readable(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('.drawer')).toHaveCount(0)
  })
}

test('a card closed by Escape leaves no ring around the whole board', async ({ page }) => {
  await board(page, {})
  const mark = markOf(tileIn(page.locator('.work-item-column').first()))
  await mark.scrollIntoViewIfNeeded()
  const { x, y } = await centre(mark)
  await page.mouse.click(x, y)
  await expect(page.locator('.drawer')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  // A press on a mark names no control to go back to, so focus lands on the selected tab.
  await expect(currentWorkspaceTab(page)).toBeFocused()
  await expect(page.locator('.module-stage')).toHaveCSS('outline-style', 'none')
})
