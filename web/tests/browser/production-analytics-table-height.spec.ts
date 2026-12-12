/**
 * A section's table held to about the window's height never scrolls up and down by less than a
 * row, in the real app over the browser double. The oracle is the requirement (`DESIGN.md`,
 * Analytics): the table is held to about the window's height so it and its heading line stand in
 * the window together, and one taller than that by less than a row stands at its own height
 * instead of scrolling by the sliver; taller by more, it scrolls inside its frame. A heading may
 * wrap to a different number of lines. Check the original windows and resize from the measured
 * height to exercise both a pixel of overflow and half a row.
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
  return measure(page)
}

function measure(page: Page) {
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

for (const [height, overflow, target] of [
  [768, 'a pixel', () => 1],
  [750, 'half a row', (row: number) => row / 2],
] as const)
  test(`at 1280×${height} and with ${overflow} of overflow the table stands at its own height`, async ({
    page,
  }, info) => {
    const initial = await held(page, height)
    await record(info, `table held 1280x${height}`, initial)
    expect(initial.scroll).toBe(0)
    const excess = target(initial.shortest)
    const resized = Math.floor(height + initial.table - initial.hold - excess)
    await page.setViewportSize({ width: 1280, height: resized })
    await expect.poll(() => measure(page)).toMatchObject({ scroll: 0 })
    const at = await measure(page)
    await record(info, `table held 1280x${resized} with ${overflow} of overflow`, at)
    expect(at.table, 'the table no taller than its hold').toBeGreaterThan(at.hold)
    expect(at.table - at.hold).toBeGreaterThanOrEqual(excess)
    expect(at.table - at.hold).toBeLessThan(excess + 1)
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
