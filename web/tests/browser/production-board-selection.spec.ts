import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { deferred } from '../fixtures/workItem.ts'
import { installBackend } from './backend.ts'
import { openBoard } from './boardPage.ts'
import { brief, serveSpace, stateOf } from './longSpace.ts'
import { workItem } from './planningFixtures.ts'
import { test } from './test.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function preview(page: Page) {
  await page.getByRole('button', { name: /^Choose action/u }).click()
  const dialog = page.getByRole('dialog', { name: 'Bulk edit tasks' })
  await expect(dialog.getByRole('combobox', { name: 'Add labels', exact: true })).toBeFocused()
  // Typed and not chosen from the list: the press on Preview keeps it.
  await page.keyboard.type('delivery')
  await dialog.getByRole('button', { name: /^Preview/u }).click()
  return dialog
}

// Scroll to the column heading first so that the lane heading is pinned. Cross its lower
// edge by just over a checkbox, without scrolling another task in at the foot of the board.
async function scrollMarks(marks: Locator, position: 'column' | 'clear' | 'lane') {
  await marks.first().evaluate((node, where) => {
    const port = node.closest('.work-item-lanes')
    const column = port?.querySelector('.lanes-head')?.getBoundingClientRect()
    const lane = node.closest('[data-lane]')?.querySelector('.lane-head')?.getBoundingClientRect()
    if (!port || !column || !lane) throw new Error('No grouped board headings')
    const box = node.getBoundingClientRect()
    const gap = box.height / 2 + 2
    const besideLane = where === 'clear' ? lane.bottom + gap : lane.bottom - gap
    const target = where === 'column' ? column.top + column.height / 2 : besideLane
    port.scrollTop += box.top + box.height / 2 - target
  }, position)
  const positions = await marks.evaluateAll((nodes) => {
    const port = nodes[0].closest('.work-item-lanes')
    if (!port) throw new Error('No lane scroller')
    const top = port.getBoundingClientRect().top
    return nodes.map((node) => {
      const box = node.getBoundingClientRect()
      return {
        reference: node.closest<HTMLElement>('[data-board-tile]')?.dataset.boardTile,
        inside: box.top >= top && box.bottom <= top + port.clientHeight,
        hit: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node,
      }
    })
  })
  const inside = positions.filter((row) => row.inside)
  const reachable = inside.filter((row) => row.hit).map((row) => row.reference)
  expect(reachable.length).toBeGreaterThan(0)
  await expect(marks.page().getByRole('button', { name: /^Open on screen/u })).toHaveText(
    `Open on screen (${reachable.length})`,
  )
  return { inside: inside.map((row) => row.reference), reachable }
}

for (const width of [390, 1280]) {
  test(`Open on screen omits marks under the sticky column and lane headings at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 })
    await installBackend(page)
    const items = Array.from({ length: 12 }, (_, index) =>
      brief(101 + index, stateOf(0), { title: `Select record ${101 + index}` }),
    )
    await serveSpace(page, items)
    await openBoard(page, { group: 'goal', sort: 'reference' })
    await button(page, 'Show all · 12').click()
    await button(page, 'Bulk edit tasks…').click()
    const marks = page.getByRole('checkbox', { name: /^Select MAIN-/u })
    await expect(marks).toHaveCount(12)
    await page.evaluate(() => document.fonts.ready)
    const column = await scrollMarks(marks, 'column')
    expect(column.inside).toContain('MAIN-101')
    expect(column.reachable).not.toContain('MAIN-101')
    const clear = await scrollMarks(marks, 'clear')
    expect(clear.reachable).toContain('MAIN-101')
    const lane = await scrollMarks(marks, 'lane')
    expect(lane.inside).toEqual(clear.inside)
    expect(lane.reachable).not.toContain('MAIN-101')
    expect(await scrollMarks(marks, 'clear')).toEqual(clear)
    expect(await scrollMarks(marks, 'lane')).toEqual(lane)
    await button(page, `Open on screen (${lane.reachable.length})`).click()
    const dialog = await preview(page)
    const rows = dialog.getByRole('listitem')
    await expect(rows).toHaveCount(lane.reachable.length)
    const results = await rows.allTextContents()
    expect(results.map((row) => row.match(/MAIN-\d+/u)?.[0])).toEqual(lane.reachable)
  })
}

async function startSaving(page: Page) {
  await installBackend(page)
  const items = [brief(101, stateOf(0)), brief(102, stateOf(0))]
  await serveSpace(page, items)
  const hold = deferred<void>()
  await page.route('**/api/planning/work-item/reviewed-field', async (route) => {
    const body = route.request().postDataJSON() as { id: string }
    const item = items.find((task) => task.work_item_id === body.id)
    if (!item) throw new Error('Unknown write target')
    await hold.promise
    await route.fulfill({
      json: {
        ...workItem,
        work_item_id: item.work_item_id,
        reference: item.reference,
        number: item.number,
        labels: ['delivery'],
        revision: item.revision + 1,
      },
    })
  })
  await openBoard(page, { group: 'none', sort: 'reference' })
  await button(page, 'Bulk edit tasks…').click()
  await button(page, 'Open matches (2)').click()
  const dialog = await preview(page)
  await button(page, 'Apply (2)').press('Enter')
  return { dialog, hold }
}

test('focus follows Apply through Pause and Continue to Close', async ({ page }) => {
  const { dialog, hold } = await startSaving(page)
  const pause = button(page, 'Pause after this task')
  await expect(pause).toBeFocused()
  await pause.press('Enter')
  hold.resolve()
  const resume = button(page, 'Continue (1)')
  await expect(resume).toBeFocused()
  await resume.press('Enter')
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Saved' })).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
})

test('a bulk reply respects focus moved while waiting', async ({ page }) => {
  const { dialog, hold } = await startSaving(page)
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  await cancel.focus()
  hold.resolve()
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Saved' })).toHaveCount(2)
  await expect(cancel).toBeFocused()
})
