/** A fold changes the visible tree, leaving its measurements and the focused row in place. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { goalRow, spentOf, volumesAnswer } from '../support/volumesDouble.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { drawEveryRow } from './everyRow.ts'
import { spaceScope } from './planningFixtures.ts'
import { insetRingMissing } from './ringSides.ts'
import { test } from './test.ts'

const COUNT = 12
const STAGES = 3

function goals() {
  return Array.from({ length: COUNT }, (_, index) => {
    const number = 100 + 10 * index
    const parent = `MAIN-${number}`
    const children = Array.from({ length: STAGES }, (_, at) =>
      goalRow({
        reference: `MAIN-${number + at + 1}`,
        parent,
        kind: 'stage',
        title: 'Measure the remaining work',
        closed: 3,
        total: 4,
        spent: spentOf(3 * 3600 + 52 * 60, 12_345_600),
        spentWithCancelled: spentOf(5 * 3600 + 41 * 60, 14_832_100),
        remaining: { seconds: 5 * 3600, anew: 12_400, basis: 12, estimated: 1, unestimated: 0 },
      }),
    )
    return goalRow({
      reference: parent,
      children,
      total: 12,
      closed: 9,
      spent: spentOf(11 * 3600 + 36 * 60, 37_036_800),
      spentWithCancelled: spentOf(17 * 3600 + 3 * 60, 44_496_300),
      remaining: { seconds: 15 * 3600, anew: 37_200, basis: 12, estimated: 3, unestimated: 0 },
    })
  })
}

async function open(page: Page, width: number) {
  await installBackend(page)
  const json = volumesAnswer({ goals: goals() })
  await page.route('**/api/planning/volumes?*', (route) => route.fulfill({ json }))
  await page.route('**/api/planning/commits/unattached?*', (route) =>
    route.fulfill({ json: { total: 0, items: [] } }),
  )
  await page.setViewportSize({ width, height: 800 })
  await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state: {} }))
  const table = page.locator('.volumes-goals')
  const frame = table.locator('[data-region="table-frame"]')
  await drawEveryRow(table, frame.locator('tbody tr'), COUNT * (1 + STAGES))
  await page.evaluate(() => document.fonts.ready)
  await frame.scrollIntoViewIfNeeded()
  return frame
}

async function positions(frame: Locator) {
  await expect.poll(() => frame.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true)
  const row = frame.locator('tr[data-reference="MAIN-100"]')
  const ends = await row
    .locator('[data-figure]')
    .evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().right))
  expect(ends).toHaveLength(4)
  return ends
}

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })
/** Whether nothing lies over a row's number and over its title. Runs in the page. */
const partsInSight = (row: Element) =>
  ['reference', 'title'].map((name) => {
    const element = row.querySelector(`[data-part="${name}"]`)
    if (!element) throw new Error('Missing name')
    const { x, y } = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(x + 2, y + 2))
  })

for (const { locale, spent } of [
  { locale: 'ru-RU', spent: 'Потрачено' },
  { locale: 'en-US', spent: 'Spent' },
])
  test.describe(`Goal tree in ${locale}`, () => {
    test.use({ locale })
    for (const width of [1280, 1024])
      test(`folding all stages at ${width}px leaves the figures still`, async ({ page }) => {
        const frame = await open(page, width)
        const before = await positions(frame)
        const parents = frame.locator('tbody [aria-level="1"]')
        await expect(parents).toHaveCount(COUNT)
        for (const [at, key] of ['ArrowLeft', 'ArrowRight'].entries()) {
          for (const row of await parents.all()) await row.press(key)
          await expect(frame.locator('tbody tr')).toHaveCount(COUNT * (1 + at * STAGES))
          await expect(parents.last()).toBeFocused()
          const now = await positions(frame)
          const changes = now.map((end, index) => Math.abs(end - (before[index] ?? Number.NaN)))
          expect
            .soft(Math.max(...changes), JSON.stringify({ before, now }))
            .toBeLessThanOrEqual(0.5)
        }
      })

    for (const width of [1280, 1024])
      test(`the keyboard's ring goes round the whole row at ${width}px`, async ({ page }) => {
        const frame = await open(page, width)
        await frame.locator('tbody tr').first().press('ArrowDown')
        const row = frame.locator('tbody tr').nth(1)
        await expect(row).toBeFocused()
        expect(await insetRingMissing(page, row)).toEqual([])
      })

    test('the narrow tree still sorts, folds and reaches a stage by key', async ({
      page,
    }, info) => {
      const frame = await open(page, 320)
      await frame.locator('thead').getByRole('combobox').press('Enter')
      await page.getByRole('option', { name: spent, exact: true }).click()
      await expect(
        frame.locator('thead [data-numeric="true"]', { hasText: spent }),
      ).toHaveAttribute('aria-sort', 'descending')
      await expect(frame.locator('[data-figure="spent"]').first()).toBeVisible()
      const first = frame.locator('tbody tr').first()
      await first.press('ArrowLeft')
      await expect(first).toHaveAttribute('aria-expanded', 'false')
      await first.press('ArrowRight')
      await expect(first).toHaveAttribute('aria-expanded', 'true')
      await first.press('ArrowDown')
      const stage = frame.locator('tbody tr').nth(1)
      await expect(stage).toBeFocused()
      expect.soft(await stage.evaluate(partsInSight)).toEqual([true, true])
      expect(await frame.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0)
      await page.screenshot(shot(info, `goal-keys-${locale}.png`))
    })
  })
