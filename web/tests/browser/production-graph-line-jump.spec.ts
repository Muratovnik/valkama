/**
 * A click on a line takes the camera to the line's other end (DESIGN.md, the graph's lines):
 * the end farther from where the camera looks, brought into sight at the operator's zoom. The
 * line is found within a reach round its route, 6px under a mouse, so a click beside its thin
 * stroke finds it and one a little further out is the ground's. A click on a line whose far end
 * is in sight already moves nothing, and goes on to the ground as if no line were there. A drag
 * that starts on a line pans the field as one anywhere on its ground does.
 *
 * The field is the small chain at reading size, with its open work found on the way made a
 * row of blocks, the row's first item blocking its last as well: a line four steps long, far
 * longer than the field is wide. Each test picks a line whose ends are both cards, one of them
 * in sight and the other wholly out of it, or both in sight, and a point on its route in sight
 * that only the field's ground lies under — no card, no header — with no other line near it.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { camera, settledCamera } from './graphFieldCamera.ts'
import {
  apart,
  cardInSight,
  centre,
  distance,
  groundAt,
  inside,
  openRow,
  readField,
  routeDistance,
  within,
} from './graphRowField.ts'
import type { Point } from './graphRowField.ts'
import { test } from './test.ts'

/** How far from the route the click beside the stroke lands: off a 2px stroke, inside the reach. */
const BESIDE = 4
/** How far from the route a click lands just outside the reach. */
const OUTSIDE = 8
/** How far from the press point every other line stands: further than the click beside reaches. */
const CLEAR = 30

/** Points along a route, every 4px, each with the points `BESIDE` and `OUTSIDE` it across its run. */
function* alongRoute(route: Point[]) {
  for (const [index, end] of route.slice(1).entries()) {
    const start = route[index]
    const length = distance(start, end)
    const across = { x: -(end.y - start.y) / length, y: (end.x - start.x) / length }
    for (let along = 0; along <= length; along += 4) {
      const point = {
        x: start.x + ((end.x - start.x) * along) / length,
        y: start.y + ((end.y - start.y) * along) / length,
      }
      const off = (by: number) => ({ x: point.x + across.x * by, y: point.y + across.y * by })
      yield { point, beside: off(BESIDE), outside: off(OUTSIDE) }
    }
  }
}

/**
 * A line whose `near` end is a card wholly in sight and whose other end a card wholly out of
 * it and farther from the field's centre, and a point on its route in sight, `CLEAR` of every
 * other line, with the ground under it and under the point `BESIDE` it.
 */
async function lineFrom(page: Page, near: 'source' | 'target') {
  const { cards, flow, lines } = await readField(page)
  const middle = centre(flow)
  const candidates = lines.flatMap((line) => {
    const nearBox = cards.get(line[near])
    const far = near === 'source' ? line.target : line.source
    const farBox = cards.get(far)
    if (!nearBox || !farBox || !within(nearBox, flow) || !apart(farBox, flow)) return []
    if (distance(centre(nearBox), middle) >= distance(centre(farBox), middle)) return []
    const others = lines.filter((other) => other.id !== line.id)
    return [...alongRoute(line.route)]
      .filter(({ point }) => inside(point, flow, CLEAR))
      .filter(({ point }) => others.every((other) => routeDistance(other.route, point) >= CLEAR))
      .map((press) => ({ far, ...press }))
  })
  for (const candidate of candidates)
    if (await onGround(page, [candidate.point, candidate.beside, candidate.outside]))
      return candidate
  throw new Error(`no line on the field has its ${near} in sight and its other end out of it`)
}

/** Whether only the field's ground lies under every one of `points`. */
async function onGround(page: Page, points: Point[]) {
  for (const point of points) if (!(await groundAt(page, point))) return false
  return true
}

/** How far clear of the field's edges a card stands that the camera needs not move for. */
const SIGHT = 40

/** A line with both its ends cards wholly in sight, `SIGHT` clear of the field's edges, and a point on its route as `lineFrom` picks one. */
async function lineInSight(page: Page) {
  const { cards, flow, lines } = await readField(page)
  const clear = {
    left: flow.left + SIGHT,
    top: flow.top + SIGHT,
    right: flow.right - SIGHT,
    bottom: flow.bottom - SIGHT,
  }
  const candidates = lines.flatMap((line) => {
    const ends = [cards.get(line.source), cards.get(line.target)]
    if (!ends.every((box) => box && within(box, clear))) return []
    const others = lines.filter((other) => other.id !== line.id)
    return [...alongRoute(line.route)]
      .filter(({ point }) => inside(point, flow, CLEAR))
      .filter(({ point }) => others.every((other) => routeDistance(other.route, point) >= CLEAR))
  })
  for (const candidate of candidates) if (await onGround(page, [candidate.point])) return candidate
  throw new Error('no line on the field has both its ends in sight')
}

/** Count the clicks that reach the page's document, where a click the field let go on ends up. */
const countClicks = (page: Page) =>
  page.evaluate(() => {
    const seen = { clicks: 0 }
    document.addEventListener('click', () => (seen.clicks += 1))
    Object.assign(window, { seenClicks: seen })
  })
const clicksSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { seenClicks: { clicks: number } }).seenClicks.clicks)

test('a click on a line brings its end out of sight into sight, at the same zoom', async ({
  page,
}) => {
  await openRow(page)
  const line = await lineFrom(page, 'source')
  expect(await cardInSight(page, line.far)).toBe(false)
  const before = await camera(page)
  await page.mouse.click(line.point.x, line.point.y)
  await expect.poll(() => cardInSight(page, line.far)).toBe(true)
  const after = await camera(page)
  expect(after.zoom).toBe(before.zoom)
  // The click was the line's: it opened no card.
  await expect(page.locator('.drawer')).toHaveCount(0)
})

test('a click goes to the end farther from the view, against the arrow too', async ({ page }) => {
  await openRow(page)
  const there = await lineFrom(page, 'source')
  await page.mouse.click(there.point.x, there.point.y)
  await expect.poll(() => cardInSight(page, there.far)).toBe(true)
  // Now an arrow's end is in sight and its line's start out of it: the start is the far end.
  const back = await lineFrom(page, 'target')
  expect(await cardInSight(page, back.far)).toBe(false)
  await page.mouse.click(back.point.x, back.point.y)
  await expect.poll(() => cardInSight(page, back.far)).toBe(true)
})

test('a click beside the stroke, inside its reach, finds the line', async ({ page }) => {
  await openRow(page)
  const line = await lineFrom(page, 'source')
  await page.mouse.click(line.beside.x, line.beside.y)
  await expect.poll(() => cardInSight(page, line.far)).toBe(true)
})

test('a drag that starts on a line pans the field and goes nowhere else', async ({ page }) => {
  await openRow(page)
  const line = await lineFrom(page, 'source')
  const before = await camera(page)
  await page.mouse.move(line.point.x, line.point.y)
  await page.mouse.down()
  await page.mouse.move(line.point.x - 80, line.point.y - 40, { steps: 8 })
  await page.mouse.up()
  const after = await settledCamera(page)
  expect(after.x - before.x).toBeCloseTo(-80, 0)
  expect(after.y - before.y).toBeCloseTo(-40, 0)
  expect(after.zoom).toBe(before.zoom)
  expect(await cardInSight(page, line.far)).toBe(false)
})

test('a click just outside the reach finds no line, and one inside it does', async ({ page }) => {
  await openRow(page)
  const line = await lineFrom(page, 'source')
  const before = await camera(page)
  await page.mouse.click(line.outside.x, line.outside.y)
  expect(await settledCamera(page)).toEqual(before)
  expect(await cardInSight(page, line.far)).toBe(false)
  await page.mouse.click(line.beside.x, line.beside.y)
  await expect.poll(() => cardInSight(page, line.far)).toBe(true)
})

test('a click on a line whose far end is in sight moves nothing and goes on to the ground', async ({
  page,
}) => {
  await openRow(page)
  await countClicks(page)
  const line = await lineInSight(page)
  const before = await camera(page)
  await page.mouse.click(line.point.x, line.point.y)
  expect(await settledCamera(page)).toEqual(before)
  expect(await clicksSeen(page)).toBe(1)
  // A click that takes the camera to a far end is the line's, and goes no further.
  const away = await lineFrom(page, 'source')
  await page.mouse.click(away.point.x, away.point.y)
  await expect.poll(() => cardInSight(page, away.far)).toBe(true)
  expect(await clicksSeen(page)).toBe(1)
})
