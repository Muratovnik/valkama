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
import { pageAt, serve, TASK_REPORT } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { drawEveryRow } from './everyRow.ts'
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
      const goals = page.locator('.volumes-goals')
      const rows = goals.locator('tbody tr[data-reference]')
      await drawEveryRow(goals, rows, 40)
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
  await drawEveryRow(tree, tree.locator('tbody tr[data-reference]'), 40)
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

test('picking a section in a short pane shows both the choice and the new figures', async ({
  page,
}) => {
  await serve(page)
  await page.setViewportSize({ width: 1440, height: 390 })
  await page.goto(pageAt({}))
  const rail = page.locator('.analytics-rail')
  const panel = page.locator('.analytics-panel')
  const figures = panel.locator('.spending-tiles')
  const heading = panel.getByRole('heading').first()
  for (const section of ['environment', 'role']) {
    const choice = rail.locator(`[data-section="${section}"]`)
    await choice.click()
    await expect(choice).toHaveAttribute('aria-current', 'page')
    await expect.poll(() => inSightClear(choice)).toBe(true)
    await expect.poll(() => inSightClear(heading)).toBe(true)
    await expect(figures).toBeInViewport()
    await panel
      .locator('.spending-days')
      .first()
      .evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await expect(heading).not.toBeInViewport()
    await expect.poll(() => inSightClear(choice)).toBe(true)
  }
})

async function lowerReport(page: Page) {
  await serveGoals(page)
  await page.setViewportSize({ width: 1440, height: 768 })
  await page.goto(boardRoute())
  const filter = page.getByRole('combobox', { name: 'Filter work' })
  await filter.fill(workItem.reference)
  await page.locator('.nav-item.module-volumes').click()
  const goals = page.locator('.volumes-goals')
  const rows = goals.locator('tbody tr[data-reference]')
  await drawEveryRow(goals, rows, 40)
  await page.getByRole('button', { name: 'Arrange the selected tab' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Place below' }).press('Enter')
  const divider = page.getByRole('separator', { name: /Top pane height/u })
  await expect(divider).toBeVisible()
  await divider.press('End')
  await expect(filter).toBeVisible()
  const frame = page.locator('.volumes-goals .section-table-frame')
  const excess = () => frame.evaluate((box) => box.scrollHeight - box.clientHeight)
  await expect.poll(excess).toBe(0)
  return { filter, rows, excess }
}

test('a report in the lower pane scrolls without disturbing work above it', async ({ page }) => {
  const { filter, rows } = await lowerReport(page)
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

const visits = [
  {
    via: 'F6',
    leave: async (page: Page) => {
      await page.keyboard.press('F6')
      await expect(
        page.locator('[data-workspace-panel]:focus-within .work-item-board'),
      ).toBeVisible()
    },
    back: (page: Page) => page.keyboard.press('Shift+F6'),
  },
  {
    via: 'tabs',
    leave: async (page: Page) => {
      await page.locator('.nav-item.module-decisions').click()
      await expect(page.locator('.decisions-page')).toBeVisible()
    },
    back: (page: Page) =>
      page
        .locator('[data-workspace-tabs]')
        .getByRole('tab', { name: /Volumes/u })
        .click(),
  },
]

for (const { via, leave, back } of visits) {
  test(`return through ${via} after changing the height keeps the target on screen`, async ({
    page,
  }) => {
    const { rows, filter, excess } = await lowerReport(page)
    await rows.first().focus()
    await page.keyboard.press('End')
    const last = rows.last()
    const reference = last.locator('[data-part="reference"]')
    await expect(last).toBeFocused()
    await expect.poll(() => inSightClear(reference)).toBe(true)
    for (const [height, scrolls] of [
      [1800, true],
      [768, false],
    ] as const) {
      await leave(page)
      await page.setViewportSize({ width: 1440, height })
      await expect.poll(async () => (await excess()) > 0).toBe(scrolls)
      await back(page)
      await expect(last).toBeFocused()
      await expect.poll(() => inSightClear(reference)).toBe(true)
      await expect(filter).toHaveValue(workItem.reference)
    }
  })
}

test('a short panel exposes both ends of a sortable report', async ({ page }) => {
  const decisions = decisionsDouble(decisionsBack(40, new Date(Date.now() - 60_000)))
  await installBackend(page, { decisions: (query) => decisions.read(query) })
  await page.setViewportSize({ width: 568, height: 320 })
  await page.goto(
    serializePlatformRoute({ module_id: 'decisions', scope: spaceScope, state: { group: 'all' } }),
  )
  const table = page.locator('.decisions-table')
  const rows = table.locator('tbody tr[data-event]')
  await drawEveryRow(table, rows, 40)
  // The table stands as blocks here, and one choice orders it in the headings' place.
  const sort = page.locator('.decisions-table thead').getByRole('combobox', { name: 'Sort by' })
  await sort.click()
  await page.getByRole('option', { name: 'Session', exact: true }).click()
  const last = page.locator('.decisions-table thead th').last()
  await expect(last).toHaveAttribute('aria-sort', 'ascending')
  for (const row of [rows.first(), rows.last()]) {
    const event = row.getByRole('link', { name: /^Open the decision event for MAIN-/u })
    await event.focus()
    await expect(event).toBeFocused()
    await expect.poll(() => inSightClear(event)).toBe(true)
  }
  const active = rows.last().getByRole('link', { name: /^Open the decision event for MAIN-/u })
  await active.hover()
  await page.mouse.wheel(0, -20_000)
  // The bar is short here, so its groups are a list beside the kind of decision.
  const choices = page.locator('.decisions-bar').getByRole('combobox')
  await expect(choices).toHaveCount(2)
  await expect(choices.first()).toBeInViewport({ ratio: 1 })
  await expect(choices.last()).toBeInViewport({ ratio: 1 })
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
