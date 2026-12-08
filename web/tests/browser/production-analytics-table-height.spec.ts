/**
 * A section's table held to about the window's height never scrolls up and down by less than a
 * row, in the real app over the browser double. The oracle is the requirement (`DESIGN.md`,
 * Analytics): the table is held to about the window's height so it and its heading line stand in
 * the window together, and one taller than that by less than a row stands at its own height
 * instead of scrolling by the sliver; taller by more, it scrolls inside its frame. The fourteen
 * tasks of the fixture are about a pixel taller than the hold at 1280×768 and some twenty at
 * 1280×750, where they stand at their own height, and taller by more than a row at 1280×600, where
 * they scroll by more than one. Each run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { record, serve, TASK_REPORT } from './analyticsPage.ts'
import { test } from './test.ts'

/** The tasks of the fixture, a row each. */
const ROWS = 14

/**
 * How the table's frame stands against the height it is held to: how far it scrolls up and down,
 * the hold without the room a near table is given (`--section-table-slack`), its table's height
 * and the height of its shortest and tallest rows.
 */
async function held(page: Page, height: number) {
  await serve(page)
  await page.setViewportSize({ width: 1280, height })
  await page.goto(TASK_REPORT)
  await expect(page.locator('.section-table-frame tbody tr')).toHaveCount(ROWS)
  await page.evaluate(() => document.fonts.ready)
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>('.section-table-frame')
    const table = frame?.querySelector('table')
    if (!frame || !table) throw new Error('the table drew no frame')
    const style = getComputedStyle(frame)
    const rows = [...table.querySelectorAll('tbody tr')].map(
      (row) => row.getBoundingClientRect().height,
    )
    return {
      scroll: frame.scrollHeight - frame.clientHeight,
      hold:
        Number.parseFloat(style.maxBlockSize) -
        (Number.parseFloat(style.getPropertyValue('--section-table-slack')) || 0),
      table: table.getBoundingClientRect().height,
      shortest: Math.min(...rows),
      tallest: Math.max(...rows),
    }
  })
}

for (const height of [768, 750])
  test(`at 1280×${height} a table a sliver taller than its hold stands at its own height`, async ({
    page,
  }, info) => {
    const at = await held(page, height)
    await record(info, `table held 1280x${height}`, at)
    expect(at.table, 'the table no taller than its hold').toBeGreaterThan(at.hold)
    expect(at.table - at.hold, 'the table taller than its hold by a row').toBeLessThan(at.shortest)
    expect(at.scroll, 'the table scrolls up and down by a sliver').toBe(0)
  })

test('at 1280×600 a table taller than its hold by more than a row scrolls by more than one', async ({
  page,
}, info) => {
  const at = await held(page, 600)
  await record(info, 'table held 1280x600', at)
  expect(at.table - at.hold, 'the table taller than its hold by less than a row').toBeGreaterThan(
    at.tallest,
  )
  expect(at.scroll, 'the table scrolls by less than a row').toBeGreaterThanOrEqual(at.tallest)
})
