/**
 * Whether the overview's panel scrolls, in the real app over the browser double. The oracle is
 * the requirement: the panel may scroll only where the chart's drawing field would otherwise be
 * lower than 200 pixels, and then what it scrolls to is content; a scroll of no more than the air
 * under the cards, the panel's end padding, is a defect, as the browser scrolls it: by whole
 * pixels, so a reach of half a pixel or more past that air is a pixel of scroll more. So the
 * panel either does not scroll or scrolls by more than its end padding, and the field keeps its
 * 200 pixels: at 1440 by 900 and 1920 by 1080 in every period, at every window height, pixel by
 * pixel, from over the field's floor to well under it, and after the panel was scrolled and its
 * box changed. Each run prints what it measured.
 *
 * Every box is read from where it is drawn; the panel's scroll is read as its scroll height.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { pageAt, record } from './analyticsPage.ts'
import { serveLive } from './liveDouble.ts'
import { WEEK_AND_HOUR } from './served/analyticsOverviewFit.ts'
import { test } from './test.ts'
/** How far the panel scrolls, how far its content reaches past its visible edge, the field. */
const panelFit = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('.analytics-panel')
    const overview = document.querySelector('.overview-panel')
    const field = document.querySelector('.overview-chart .period-field')
    if (!panel || !overview || !field) throw new Error('no overview')
    return {
      scroll: panel.scrollHeight - panel.clientHeight,
      padding: Number.parseFloat(getComputedStyle(panel).paddingBlockEnd),
      past:
        overview.getBoundingClientRect().bottom +
        panel.scrollTop -
        panel.getBoundingClientRect().bottom,
      field: field.getBoundingClientRect().height,
    }
  })
type Fit = Awaited<ReturnType<typeof panelFit>>

/** The panel scrolls by no more than the air under its content: by air, but for a sliver. */
const scrollsByAir = (fit: Fit) => fit.scroll > 0 && fit.scroll <= fit.padding

/** Lets a change of the window reach the field, which the panel works out as it is resized. */
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )

/**
 * The window height at which the field comes down to its floor of 200, from a window `opened` that
 * high where the field stands over its floor.
 */
async function floorHeight(page: Page, opened = 900) {
  const { field } = await panelFit(page)
  expect(Math.round(field), 'the field over its floor where the walk starts').toBeGreaterThan(200)
  return opened - Math.round(field - 200)
}

/** Opens the overview of a period and waits until its field holds still. */
async function openPeriod(page: Page, period: string) {
  await page.goto(pageAt(period === 'week' ? {} : { period }))
  const panel = page.locator('.analytics-panel')
  await expect(panel.locator('.overview-panel')).toBeVisible()
  for (const card of await panel.locator('.overview-top').all())
    await expect(card.locator('.ranked-row').first()).toBeVisible()
  let last = Number.NaN
  await expect
    .poll(async () => {
      await settle(page)
      const { field } = await panelFit(page)
      const still = field === last
      last = field
      return still
    })
    .toBe(true)
}

for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
] as const)
  test(`at ${width} by ${height} the overview fits its panel or scrolls to content, in every period`, async ({
    page,
  }, info) => {
    await serveLive(page, WEEK_AND_HOUR)
    await page.setViewportSize({ width, height })
    const seen: Record<string, Fit> = {}
    for (const period of ['now', 'today', 'week', 'weeks4']) {
      await openPeriod(page, period)
      const fit = await panelFit(page)
      seen[period] = fit
      expect(Math.round(fit.field), `${period}: the field`).toBeGreaterThanOrEqual(200)
      expect(scrollsByAir(fit), `${period}: the panel scrolls by air alone`).toBe(false)
    }
    await record(info, `overview-fit ${width}x${height}`, seen)
  })

/**
 * Walks the window down a pixel at a time from `from` to `to` and reads the panel at each height:
 * a reach past the air of a fraction of a pixel falls on one height or another of them.
 */
async function walkHeights(page: Page, from: number, to: number) {
  const seen: Record<number, Fit> = {}
  for (let height = from; height >= to; height -= 1) {
    await page.setViewportSize({ width: 1440, height })
    await settle(page)
    seen[height] = await panelFit(page)
  }
  return seen
}

/** The heights where the field fell under its floor or the panel scrolled by its air. */
const misses = (seen: Record<number, Fit>) =>
  Object.entries(seen).filter(([, fit]) => Math.round(fit.field) < 200 || scrollsByAir(fit))

for (const period of ['now', 'week'])
  test(`a panel short of the field’s floor by no more than its air fits, never scrolling by the air: ${period}`, async ({
    page,
  }, info) => {
    await serveLive(page, WEEK_AND_HOUR)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await openPeriod(page, period)
    // The window height at which the field comes down to its floor, and every height under it
    // to well past the air; the week's walk covers 878 to 924 pixels, where its content reaches
    // past the air by half a pixel at one of them.
    const floor = await floorHeight(page, 1000)
    const seen = await walkHeights(page, floor + 12, floor - 40)
    await record(info, `overview-fit heights, ${period}`, { floor, seen })
    expect(Object.keys(seen)).toHaveLength(53)
    // The walk reaches both sides of the air: heights that fit and heights that scroll to content.
    expect(Object.values(seen).some((fit) => fit.scroll === 0)).toBe(true)
    expect(Object.values(seen).some((fit) => fit.scroll > fit.padding)).toBe(true)
    expect(misses(seen), 'heights where the field is short or the panel scrolls by air').toEqual([])
  })

test('a panel scrolled to its end keeps the field at its floor when its box changes', async ({
  page,
}, info) => {
  await serveLive(page, WEEK_AND_HOUR)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openPeriod(page, 'now')
  const floor = await floorHeight(page)
  // Well under the floor: the panel scrolls to its cards.
  await page.setViewportSize({ width: 1440, height: floor - 120 })
  await settle(page)
  const before = await panelFit(page)
  await page
    .locator('.analytics-panel')
    .evaluate((panel) => panel.scrollTo({ top: panel.scrollHeight }))
  // A box a pixel narrower is worked out again where it stands, scrolled.
  await page.setViewportSize({ width: 1439, height: floor - 120 })
  await settle(page)
  const after = await panelFit(page)
  await record(info, 'overview-fit scrolled', { floor, before, after })
  expect(Math.round(before.field)).toBe(200)
  expect(Math.round(after.field), 'the field after a change of a scrolled box').toBe(200)
})
