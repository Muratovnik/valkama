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

import { LONG_TAIL, openReport, record, serve, TASK_REPORT } from './analyticsPage.ts'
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
  [800, 'half a row', (row: number) => row / 2],
] as const)
  test(`at 1280×${height} and with ${overflow} of overflow the table stands at its own height`, async ({
    page,
  }, info) => {
    const initial = await held(page, height)
    await record(info, `table held 1280x${height}`, initial)
    await expect.poll(() => measure(page)).toMatchObject({ scroll: 0 })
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

// The highest window whose table is over its hold by more than a row, and a much lower one.
for (const height of [700, 600])
  test(`at 1280×${height} a table taller than its hold by more than a row scrolls by more than one`, async ({
    page,
  }, info) => {
    const at = await held(page, height)
    await record(info, `table held 1280x${height}`, at)
    expect(at.table - at.hold, 'the table taller than its hold by less than a row').toBeGreaterThan(
      at.tallest,
    )
    expect(at.scroll, 'the table scrolls by less than a row').toBeGreaterThanOrEqual(at.tallest)
  })

test('the last task remains between the column names and the total as the panel narrows', async ({
  page,
}, info) => {
  await serve(page, LONG_TAIL)
  const report = await openReport(page, 1280)
  const frame = report
    .locator('[data-region="table-frame"]')
    .filter({ has: page.locator('tfoot [data-total]') })
  const rows = frame.locator('tbody tr[data-key]')
  await expect(rows).toHaveCount(LONG_TAIL.length)
  const sort = frame.getByRole('columnheader').first().getByRole('button')
  await sort.focus()
  await expect(sort).toBeInViewport({ ratio: 1 })
  await rows
    .nth(LONG_TAIL.length - 2)
    .getByRole('link')
    .focus()
  await page.keyboard.press('Tab')
  await expect(rows.last().getByRole('link')).toBeFocused()
  await page.setViewportSize({ width: 390, height: 1000 })
  await expect(rows.last().getByRole('link')).toBeFocused()
  const panel = report.locator('.analytics-panel')
  await panel.evaluate((box) => {
    box.scrollTop = box.scrollHeight
  })
  const edge = await panel.evaluate((box) => box.getBoundingClientRect().top + box.clientTop)
  const head = frame.getByRole('columnheader').first()
  await expect
    .poll(() => frame.evaluate((box) => box.getBoundingClientRect().top))
    .toBeLessThan(edge - 10)
  await expect
    .poll(() => head.evaluate((box) => box.getBoundingClientRect().top))
    .toBeCloseTo(edge, 0)
  await expect(sort).toBeInViewport({ ratio: 1 })
  const tail = await rows.last().evaluate((row) => row.getBoundingClientRect())
  const bottom = await head.evaluate((box) => box.getBoundingClientRect().bottom)
  const total = await frame.locator('tfoot').evaluate((box) => box.getBoundingClientRect().top)
  expect(tail.top).toBeGreaterThanOrEqual(bottom - 1)
  expect(tail.bottom).toBeLessThanOrEqual(total + 1)
  const inside = await frame.evaluate((box) => box.scrollTop)
  expect(inside).toBeGreaterThan(0)
  await record(info, 'last task', {
    edge,
    frame: await frame.boundingBox(),
    bottom,
    tail,
    total,
    inside,
  })
  await frame.evaluate((box) => {
    box.scrollTop /= 2
  })
  expect(await frame.evaluate((box) => box.scrollTop)).toBeLessThan(inside)
  await expect(sort).toBeInViewport({ ratio: 1 })
  await sort.press('Enter')
  await expect(head).toHaveAttribute('aria-sort', /ascending|descending/u)
})
