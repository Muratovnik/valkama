/** Geometry shared by checks of loading, loaded and zoomed timeline tracks. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

export async function rect(locator: Locator) {
  return (await locator.boundingBox()) ?? { height: 0, width: 0, x: 0, y: 0 }
}

const toHalf = (value = 0) => Math.round(value * 2) / 2

/** The parts a read in progress holds the place of, as it stands loading and once read. */
const HELD = {
  lane: [
    '[data-placeholder="row"] >> nth=0 >> .timeline-placeholder-lane',
    'tbody tr >> nth=0 >> td',
  ],
  overview: ['.timeline-placeholder-overview', '[data-region="overview"]'],
  rows: ['[data-placeholder="row"]', 'tbody tr[data-id]'],
} as const

/** How many rows a read in progress holds the place of. */
const HELD_ROWS = 3

/** Where those parts stand, read or not, to half a pixel: the overview's band whole, the axis's
    top, where the first row's lane starts and the top of each of the first three rows. */
export async function heldPlaces(page: Page) {
  const read =
    (await page.locator('figure[data-state]').getAttribute('data-state')) === 'loading' ? 0 : 1
  const rows = page.locator(HELD.rows[read])
  expect(await rows.count()).toBeGreaterThanOrEqual(HELD_ROWS)
  const [axis, lane, overview] = await Promise.all(
    ['[data-region="axis"]', HELD.lane[read], HELD.overview[read]].map((part) =>
      rect(page.locator(part)),
    ),
  )
  const tops = await rows.evaluateAll(
    (all, count) => all.slice(0, count).map((row) => row.getBoundingClientRect().top),
    HELD_ROWS,
  )
  return {
    axisTop: toHalf(axis?.y),
    laneStart: toHalf(lane?.x),
    overview: [overview?.x, overview?.y, overview?.width, overview?.height].map((value) =>
      toHalf(value),
    ),
    rowTops: tops.map((top) => toHalf(top)),
  }
}
