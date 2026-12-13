/**
 * The hours of «Today» either fit their chart or scroll by a column at least, in the real app over
 * the browser double, at every width of the window, pixel by pixel, through the widths where the
 * chart beside the rail comes short of the room its 24 columns take at the least target a period
 * gets (`--period-reach`, 24px) and on until it scrolls by more than a column. Each period that
 * acts holds that target with its half of the gap on either side, so a span a few pixels short of
 * its room fits: its 24 columns at 24px and their gaps took 622px, and in frames of 636 to 657px,
 * short of that and the scale by less than a column, the chart scrolled by 1 to 22px, a sliver
 * that brought no hour into reach. The oracle is `DESIGN.md`'s rule for the periods' frame and the sweep's, whose least
 * scroll is that target. Each run prints what it measured.
 *
 * The frame is the region `PeriodColumns` documents (`data-region="frame"`) and a period its slot
 * (`data-tooltip-area`); every box is read from where it is drawn.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openPanel, pageAt, record } from './analyticsPage.ts'
import { serveLive } from './liveDouble.ts'
import { WEEK_AND_HOUR } from './served/analyticsOverviewFit.ts'
import { test } from './test.ts'

/** The least target a period that acts gets, after WCAG 2.5.8 (`--period-reach`): a column. */
const COLUMN = 24

/** The hours of a day, the periods of «Today». */
const HOURS = 24

/** The day's chart of the task section, by the frame its plot scrolls in. */
const FRAME = '.spending-days [data-chart="periods"] [data-region="frame"]'

/** How far the frame scrolls sideways, how wide it is, and its periods' slots and their gutter. */
const frameFit = (page: Page) =>
  page.locator(FRAME).evaluate((frame: HTMLElement) => {
    const slots = [...frame.querySelectorAll('[data-tooltip-area]')].map(
      (slot) => slot.getBoundingClientRect().width,
    )
    return {
      frame: frame.clientWidth,
      scroll: frame.scrollWidth - frame.clientWidth,
      slots: slots.length,
      least: Math.min(...slots),
    }
  })
type Fit = Awaited<ReturnType<typeof frameFit>>

/** Lets a change of the window reach the plot, which its frame measures as it is resized. */
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )

/** Keep the whole regression band, then continue to the first full two columns of
 * overflow beyond it. The rail and the scrollbar can move that boundary. */
async function walkWidths(page: Page, from: number, to: number) {
  const seen: Record<number, Fit> = {}
  for (let width = from; width >= to - 2 * COLUMN; width -= 1) {
    await page.setViewportSize({ width, height: 1000 })
    await settle(page)
    seen[width] = await frameFit(page)
    if (width <= to && seen[width].scroll > 2 * COLUMN) break
  }
  return seen
}

/** The widths at which the frame scrolls by less than a column: a sliver. */
const slivers = (seen: Record<number, Fit>) =>
  Object.entries(seen).filter(([, fit]) => fit.scroll > 0 && fit.scroll < COLUMN)

/**
 * The widths at which a period's target, its slot with half the gap on either side, is narrower
 * than a column: the first and the last period have a neighbour on one side only.
 */
const shortTargets = (seen: Record<number, Fit>) =>
  Object.entries(seen).filter(([, fit]) => fit.least + 1 < COLUMN - 0.01)

test('the hours of «Today» beside the rail fit their chart or scroll by a column at least, at every width', async ({
  page,
}, info) => {
  test.setTimeout(240_000)
  await serveLive(page, WEEK_AND_HOUR)
  await page.setViewportSize({ width: 1280, height: 1000 })
  await openPanel(page, pageAt({ by: 'work_item', period: 'today', open: 'section' }))
  await expect(page.locator(FRAME)).toBeVisible()
  // From a window where the hours fit beside the rail to one where they scroll by more than two
  // columns; the band where they came short by a sliver lies between.
  const from = 1230
  const to = 1160
  const seen = await walkWidths(page, from, to)
  await record(info, 'hour-columns walk', seen)
  for (let width = from; width >= to; width -= 1) expect(seen[width]).toBeDefined()
  expect(
    Object.values(seen).every((fit) => fit.frame > 0),
    'the section stays open',
  ).toBe(true)
  expect(
    Object.values(seen).filter((fit) => fit.slots !== HOURS),
    'widths whose chart holds another count of hours',
  ).toEqual([])
  // The walk reaches both sides of the band: widths that fit and widths that scroll by columns.
  expect(Object.values(seen).some((fit) => fit.scroll === 0)).toBe(true)
  expect(Object.values(seen).some((fit) => fit.scroll > 2 * COLUMN)).toBe(true)
  expect(slivers(seen), 'widths where the chart scrolls by less than a column').toEqual([])
  expect(shortTargets(seen), 'widths where a period is a smaller target than a column').toEqual([])
})
