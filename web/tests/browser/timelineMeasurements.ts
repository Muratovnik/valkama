/** Geometry shared by checks of loading, loaded and zoomed timeline tracks. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { copiedTexts } from './pageClipboard.ts'

export async function rect(locator: Locator) {
  return (await locator.boundingBox()) ?? { height: 0, width: 0, x: 0, y: 0 }
}

/** Set the query container's width directly so native scrollbar widths cannot move the boundary. */
export async function setTracksWidth(tracks: Locator, width: number) {
  await tracks.evaluate((figure, inlineSize) => {
    figure.style.inlineSize = `${inlineSize}px`
  }, width)
}

export async function trackLayout(page: Page, tracks: Locator) {
  const row = page.locator('tr[data-id="main"]')
  const [name, lane, frame] = await Promise.all([
    rect(row.locator('th')),
    rect(row.locator('td')),
    rect(tracks),
  ])
  const layout = () => {
    if (lane.y >= name.y + name.height - 1 && Math.abs(lane.x - name.x) < 0.5) return 'stacked'
    if (
      lane.x >= name.x + name.width &&
      Math.abs(lane.y + lane.height / 2 - (name.y + name.height / 2)) < 2
    )
      return 'beside'
    return 'misaligned'
  }
  return { width: frame.width, layout: layout() }
}

/** The lane of a row, once it has measured its width. */
export async function laneOf(page: Page, id: string): Promise<{ lane: Locator; width: number }> {
  const lane = page.locator(`tr[data-id="${id}"] svg[data-kind]`)
  await expect(lane).not.toHaveAttribute('width', '0')
  return { lane, width: Number(await lane.getAttribute('width')) }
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

/** Resize the overview with the two grips, move the ruler, then reset and zoom by keyboard. */
export async function checkIntervalGestures(page: Page) {
  const widthOf = async (locator: Locator) => {
    const box = await rect(locator)
    return box.width
  }
  const copy = page.locator('tr[data-id="main"] .session-copy')
  await copy.press('Enter')
  await copy.press('Space')
  const id = '5a0b91e2-0000-4000-8000-000000000003'
  await expect.poll(() => copiedTexts(page)).toEqual([id, id])
  const bar = page.locator('[data-region="overview"]')
  const slider = bar.getByRole('slider')
  const axis = page.locator('[data-region="axis"]')
  await expect(bar).toBeVisible()
  const area = await rect(bar)
  const drag = async (element: Locator, by: number) => {
    const box = await rect(element)
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + by, y, { steps: 5 })
    await page.mouse.up()
  }
  await drag(bar.locator('[data-edge="end"]'), -area.width * 0.3)
  await expect.poll(() => widthOf(slider)).toBeLessThan(area.width * 0.78)
  await drag(bar.locator('[data-edge="start"]'), area.width * 0.25)
  await expect.poll(() => widthOf(slider)).toBeLessThan(area.width * 0.55)
  const start = await rect(slider)
  await drag(axis, -area.width * 0.2)
  await expect
    .poll(async () => {
      const moved = await rect(slider)
      return moved.x
    })
    .toBeGreaterThan(start.x + 5)
  await bar.dblclick()
  await expect.poll(() => widthOf(slider)).toBeCloseTo(area.width, 0)
  await slider.press('w')
  await expect.poll(() => widthOf(slider)).toBeLessThan(area.width * 0.65)
  await slider.press('s')
  await expect.poll(() => widthOf(slider)).toBeCloseTo(area.width, 0)
}
