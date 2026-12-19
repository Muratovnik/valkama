/**
 * A small chart's period hint stands at its own column, in the built app. Placed as a detail,
 * below its period and 20rem wide, it stood over the charts of the next row; kept inside its own
 * chart from the chart's top, it stood at the chart's top left corner, over the column pointed at
 * and far from the second column the pointer was on. A period's hint is a chart mark's now
 * (`data-hint-mark`, `hintPlacement.ts`): beside its column, level with its top, or at its floor
 * where it has none. It may stand over a neighbouring chart, since it lets the pointer through to
 * whatever it covers, but it stays inside the window and never covers its own column, at 1440
 * and 1024px. How near it stands is measured with every other mark in
 * `production-analytics-hint-at-mark.spec.ts`.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { openReport, pageAt, serve } from './analyticsPage.ts'
import { test } from './test.ts'

/** Longer than the rest a hint waits for, and the grace it stays after the pointer leaves. */
const PAST_REST = 1000
/** The room a hint keeps from the window's edge (`EDGE` in `hintPlacement.ts`). */
const EDGE = 8

/** Rests the pointer on the middle of `what`, from a place with no hint, past the rest. */
async function restOn(page: Page, what: Locator) {
  await page.mouse.move(2, 2)
  await page.clock.runFor(PAST_REST)
  const box = await what.boundingBox()
  expect(box, 'the period, drawn').not.toBeNull()
  await page.mouse.move(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2,
  )
  await page.clock.runFor(PAST_REST)
}

const PROJECT_COUNT = 6
const DAYS = ['9 Mon', '10 Tue', '11 Wed']

/** Advancing the clock ends the rest, but the first hint can still be loading.
 * Match the visible project and day, including when a neighbouring period is empty. */
async function periodHint(page: Page, project: string, day: string) {
  const hint = page
    .locator('[data-hint-surface]')
    .filter({ has: page.getByText(project, { exact: true }) })
    .filter({ has: page.getByText(day, { exact: true }) })
  await expect(hint).toBeInViewport()
  return hint
}

/** Measure the mark under the pointer, including the floor of a zero column. */
async function standing(period: Locator, surface: Locator) {
  const box = await period.locator('[data-hint-mark]').evaluate((mark) => {
    const { left, right, top, bottom } = mark.getBoundingClientRect()
    return { left, right, top, bottom }
  })
  return surface.evaluate(
    (element, { column, edge }) => {
      const hint = element.getBoundingClientRect()
      const covers =
        Math.min(hint.right, column.right) - Math.max(hint.left, column.left) > 1 &&
        Math.min(hint.bottom, column.bottom) - Math.max(hint.top, column.top) > 1
      const { clientWidth, clientHeight } = document.documentElement
      const out =
        hint.left < edge - 1 ||
        hint.right > clientWidth - edge + 1 ||
        hint.top < edge - 1 ||
        hint.bottom > clientHeight - edge + 1
      if (covers) return 'over its own column'
      return out ? 'out of the window' : 'at its column'
    },
    { column: box, edge: EDGE },
  )
}

/**
 * Six projects over the three days of the week so far: small charts enough for two rows. The
 * projects are named by identifiers, so their section draws small charts, which the tasks' does
 * not.
 */
const PROJECTS: TimedStretch[] = Array.from({ length: PROJECT_COUNT * 2 }, (_, index) => ({
  at: new Date(2026, 10, 9 + (index % 3), 10),
  group: {
    project: value(`project-${String(index % PROJECT_COUNT)}`),
    account: value('5b0c7e21-4a3f-4d8e-9c16-2f7a8b9d0e1f'),
  },
  spend: { seconds: (13 - index) * 3600, tokens: 1000, cost: 1 },
}))

/** Analytics' small multiples drawn as charts, at this window. */
async function openMultiples(page: Page, width: number) {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'en'))
  // The hint's delay runs on this clock, so each rest is read after it.
  await page.clock.install()
  await serve(page, PROJECTS)
  await openReport(page, width, pageAt({ by: 'project' }))
  const multiples = page.locator('.spending-multiples')
  await multiples.scrollIntoViewIfNeeded()
  if ((await multiples.getAttribute('data-shown')) !== 'chart')
    await multiples.getByRole('radio', { name: 'Chart', exact: true }).click()
  const cells = multiples.getByRole('listitem').filter({ has: page.getByRole('img') })
  await expect(cells).toHaveCount(PROJECT_COUNT)
  await expect(cells.first().getByRole('img').first()).toBeVisible()
  return cells
}

for (const width of [1440, 1024]) {
  test(`at ${width}px no period's hint of a small chart covers its column or leaves the window`, async ({
    page,
  }) => {
    const cells = await openMultiples(page, width)
    const stood: { at: string; where: string }[] = []
    for (let index = 0; index < PROJECT_COUNT; index += 1) {
      const project = `project-${index}`
      const cell = cells.filter({ has: page.getByText(project, { exact: true }) })
      await cell.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      const periods = cell.getByRole('img')
      await expect(periods).toHaveCount(DAYS.length)
      for (const [period, day] of DAYS.entries()) {
        const target = periods.nth(period)
        await restOn(page, target)
        const hint = await periodHint(page, project, day)
        stood.push({
          at: `chart ${index}, period ${period}`,
          where: await standing(target, hint),
        })
      }
    }
    expect(stood.filter(({ where }) => where !== 'at its column')).toEqual([])
  })
}

test('the pointer reaches the next period under a small chart’s hint, which follows it', async ({
  page,
}) => {
  const cells = await openMultiples(page, 1440)
  const cell = cells.first()
  await cell.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  const periods = cell.getByRole('img')
  await restOn(page, periods.first())
  const hint = await periodHint(page, 'project-0', '9 Mon')
  const first = await hint.textContent()
  // Along the plot to the next period, under the hint standing beside the first column.
  const next = await periods.nth(1).boundingBox()
  await page.mouse.move(
    (next?.x ?? 0) + (next?.width ?? 0) / 2,
    (next?.y ?? 0) + (next?.height ?? 0) / 2,
    {
      steps: 4,
    },
  )
  await page.clock.runFor(200)
  const moved = await periodHint(page, 'project-0', '10 Tue')
  await expect(moved).toBeVisible()
  await expect(moved).not.toHaveText(first ?? '')
  expect(await standing(periods.nth(1), moved)).toBe('at its column')
})
