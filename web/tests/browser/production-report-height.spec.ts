/**
 * When the filters and a wrapping sort row would cover the data, the pane
 * scrolls from the controls to the last record. On returning to the taller
 * layout the focused name is still readable between sticky headings.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { goalRow, volumesAnswer } from '../support/volumesDouble.ts'
import { serve, TASK_REPORT } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { inSightClear } from './heldWrite.ts'
import { spaceScope, workItem } from './planningFixtures.ts'
import { TASKS } from './served/analyticsOneScroll.ts'
import { test } from './test.ts'

async function serveGoals(page: Page) {
  const many = Array.from({ length: 40 }, (_, index) =>
    goalRow({ reference: `MAIN-${100 + index}`, total: 3, closed: 1 }),
  )
  await installBackend(page)
  const json = volumesAnswer({ categories: { active: 3, completed: 1 }, goals: many })
  await page.route('**/api/planning/volumes?*', (route) => route.fulfill({ json }))
}

test.describe('A short report', () => {
  test.use({ locale: 'ru-RU' })

  for (const [width, height] of [
    [568, 320],
    [844, 390],
    [320, 640],
    [390, 544],
  ] as const) {
    test(`the goals stay readable by keyboard and wheel at ${width}×${height}`, async ({
      page,
    }) => {
      await serveGoals(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(
        serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state: {} }),
      )
      const rows = page.locator('.volumes-goals tbody tr[data-reference]')
      await expect(rows).toHaveCount(40)
      await page.setViewportSize({ width, height })
      const first = rows.first()
      const last = rows.last()
      const reference = (row: typeof first) => row.locator('[data-part="reference"]')
      await first.focus()
      await page.keyboard.press('End')
      await expect(last).toBeFocused()
      await expect.poll(() => inSightClear(reference(last))).toBe(true)
      await page.keyboard.press('Home')
      await expect(first).toBeFocused()
      await expect.poll(() => inSightClear(reference(first))).toBe(true)
      await page.keyboard.press('PageDown')
      await expect(first).not.toBeFocused()
      await expect(last).not.toBeFocused()
      const current = page.locator('.volumes-goals tbody tr:focus')
      await expect.poll(() => inSightClear(reference(current))).toBe(true)
      await reference(current).hover()
      await page.mouse.wheel(0, -20_000)
      await expect(page.locator('.volumes-refresh')).toBeInViewport({ ratio: 1 })
    })
  }
})

test('sort headings follow the panel after opening the tree in a short pane', async ({ page }) => {
  await serveGoals(page)
  await page.setViewportSize({ width: 568, height: 320 })
  await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state: {} }))
  const tree = page.locator('.volumes-goals')
  const rows = tree.locator('tbody tr[data-reference]')
  await expect(rows).toHaveCount(40)
  await page.getByRole('radio', { name: 'All sections', exact: true }).click()
  const frame = tree.locator('[data-region="table-frame"]')
  await expect.poll(() => frame.evaluate((box) => box.scrollHeight - box.clientHeight)).toBe(0)
  await page.setViewportSize({ width: 1440, height: 900 })
  const panel = page.locator('.volumes-panel')
  const heading = frame.getByRole('columnheader').first()
  await expect(heading).toBeVisible()
  await expect
    .poll(() => frame.evaluate((box) => box.scrollHeight - box.clientHeight))
    .toBeGreaterThan(0)
  await frame.evaluate((box) => box.scrollIntoView({ block: 'start' }))
  const edge = await panel.evaluate((box) => box.getBoundingClientRect().top + box.clientTop)
  const aligned = () =>
    expect
      .poll(() => heading.evaluate((cell) => cell.getBoundingClientRect().top))
      .toBeCloseTo(edge, 0)
  await aligned()
  await panel.evaluate((box) => box.scrollBy(0, 120))
  await expect
    .poll(() => frame.evaluate((box) => box.getBoundingClientRect().top))
    .toBeLessThan(edge - 100)
  await aligned()
})

test('a report in the lower pane scrolls without disturbing work above it', async ({ page }) => {
  await serveGoals(page)
  await page.setViewportSize({ width: 1440, height: 768 })
  await page.goto(boardRoute())
  const filter = page.getByRole('combobox', { name: 'Filter work' })
  await filter.fill(workItem.reference)
  await page.locator('.nav-item.module-volumes').click()
  const rows = page.locator('.volumes-goals tbody tr[data-reference]')
  await expect(rows).toHaveCount(40)
  await page.getByRole('button', { name: 'Arrange the selected tab' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Place below' }).press('Enter')
  const divider = page.getByRole('separator', { name: /Top pane height/u })
  await expect(divider).toBeVisible()
  await divider.press('End')
  await expect(filter).toBeVisible()
  const position = await filter.boundingBox()
  await rows.first().focus()
  await page.keyboard.press('End')
  const last = rows.last()
  const reference = last.locator('[data-part="reference"]')
  await expect(last).toBeFocused()
  await expect.poll(() => inSightClear(reference)).toBe(true)
  await page.keyboard.press('F6')
  await expect(page.locator('[data-workspace-panel]:focus-within .work-item-board')).toBeVisible()
  await page.keyboard.press('Shift+F6')
  await expect(last).toBeFocused()
  await expect.poll(() => inSightClear(reference)).toBe(true)
  expect(await filter.boundingBox()).toEqual(position)
  await expect(filter).toHaveValue(workItem.reference)
})

test('a short panel exposes both ends of a sortable report', async ({ page }) => {
  const decisions = decisionsDouble(decisionsBack(40, new Date(Date.now() - 60_000)))
  await installBackend(page, { decisions: (query) => decisions.read(query) })
  await page.setViewportSize({ width: 568, height: 320 })
  await page.goto(serializePlatformRoute({ module_id: 'decisions', scope: spaceScope, state: {} }))
  const rows = page.locator('.decisions-table tbody tr[data-event]')
  await expect(rows).toHaveCount(40)
  const sort = page.locator('.decisions-table thead th').last()
  await sort.getByRole('button').click()
  await expect(sort).toHaveAttribute('aria-sort', 'ascending')
  for (const row of [rows.first(), rows.last()]) {
    const event = row.getByRole('link', { name: /^Open the decision event for MAIN-/u })
    await event.focus()
    await expect(event).toBeFocused()
    await expect.poll(() => inSightClear(event)).toBe(true)
  }
  const active = rows.last().getByRole('link', { name: /^Open the decision event for MAIN-/u })
  await active.hover()
  await page.mouse.wheel(0, -20_000)
  await expect(page.locator('.decisions-bar').getByRole('combobox')).toBeInViewport({ ratio: 1 })
  await rows
    .first()
    .getByRole('link', { name: /^Open the decision event for MAIN-/u })
    .focus()
  await active.focus()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(active).toBeFocused()
  await expect.poll(() => inSightClear(active)).toBe(true)
})

test('a focused name stays clear when the filters would take the whole report', async ({
  page,
}) => {
  await serve(page, TASKS)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(TASK_REPORT)
  const rows = page.locator('.spending-table tbody tr')
  await expect(rows).toHaveCount(44)
  const task = rows.nth(30).getByRole('rowheader').getByRole('link')
  await task.focus()
  await expect(task).toBeInViewport()
  for (const [width, height] of [
    [568, 320],
    [844, 390],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(task).toBeFocused()
    await expect.poll(() => inSightClear(task)).toBe(true)
  }
})
