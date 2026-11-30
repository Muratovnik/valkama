/**
 * A click on a line takes the camera to the line's other end (DESIGN.md, the graph's lines):
 * the end farther from where the camera looks, brought into sight at the operator's zoom. The
 * line is found within a reach round its route, so a click beside its thin stroke finds it, and
 * a drag that starts on a line pans the field as one anywhere on its ground does.
 *
 * The field is the small chain at reading size, with its open work found on the way made a
 * row of blocks, the row's first item blocking its last as well: a line four steps long, far
 * longer than the field is wide. Each test picks a line whose ends are both cards, one of them
 * in sight and the other wholly out of it, and a point on its route in sight that only the
 * field's ground lies under — no card, no header — with no other line near it.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute, serve, smallChain } from './chainFixtures.ts'
import { camera, settledCamera } from './graphFieldCamera.ts'
import { test } from './test.ts'

type Point = { x: number; y: number }
type Rect = { bottom: number; left: number; right: number; top: number }

/** Every target the keyboard walks, a card or a header's button, by its id: a card's is its item's. */
const TARGET = '.graph-flow [data-walk-target]'
/** A drawn line, and the path along its whole route. */
const LINE = '.vue-flow__edges [data-id]'
const ROUTE = 'path[marker-end]'
/** How far from the route the click beside the stroke lands: off a 3px stroke, inside the reach. */
const BESIDE = 9
/** How far from the press point every other line stands: further than the click beside reaches. */
const CLEAR = 30

const inside = (point: Point, rect: Rect, margin = 0) =>
  point.x >= rect.left + margin &&
  point.x <= rect.right - margin &&
  point.y >= rect.top + margin &&
  point.y <= rect.bottom - margin

const within = (box: Rect, rect: Rect) =>
  box.left >= rect.left &&
  box.right <= rect.right &&
  box.top >= rect.top &&
  box.bottom <= rect.bottom

const apart = (box: Rect, rect: Rect) =>
  box.right < rect.left || box.left > rect.right || box.bottom < rect.top || box.top > rect.bottom

const centre = (rect: Rect): Point => ({
  x: (rect.left + rect.right) / 2,
  y: (rect.top + rect.bottom) / 2,
})

const distance = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y)

/** How far `point` lies from the straight run `start`–`end`. */
function runDistance(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const squared = dx * dx + dy * dy || 1
  const along = Math.min(
    1,
    Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared),
  )
  return distance(point, { x: start.x + along * dx, y: start.y + along * dy })
}

const routeDistance = (route: Point[], point: Point) =>
  Math.min(...route.slice(1).map((end, index) => runDistance(point, route[index], end)))

/** The small chain, its open found work MAIN-1105 … MAIN-1110 a row of blocks, and 1105 blocking 1110. */
function rowChain() {
  const small = smallChain()
  const id = (reference: string) =>
    small.items.find((item) => item.reference === reference)?.work_item_id ?? ''
  const blocks = (from: string, to: string) => ({
    from: id(from),
    to: id(to),
    kind: 'blocks' as const,
  })
  const row = ['MAIN-1105', 'MAIN-1106', 'MAIN-1107', 'MAIN-1108', 'MAIN-1110']
  const edges = [
    ...small.edges,
    ...row.slice(1).map((to, index) => blocks(row[index], to)),
    blocks('MAIN-1105', 'MAIN-1110'),
  ]
  return { chain: { ...small.chain, edges }, items: small.items, edges }
}

async function openRow(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = rowChain()
  await serve(page, chain, items, edges)
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
}

/** The field's box, every walk target's box by its id and every line's route, all on the screen. */
async function readField(page: Page) {
  const { x, y, zoom } = await settledCamera(page)
  const box = await page.locator('.graph-flow').boundingBox()
  if (!box) throw new Error('the field is drawn')
  const flow = { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height }
  const cards = new Map(
    await page.locator(TARGET).evaluateAll((found) =>
      found.map((card) => {
        const rect = card.getBoundingClientRect()
        const { left, right, top, bottom } = rect
        return [
          (card as HTMLElement).dataset.walkTarget ?? '',
          { left, right, top, bottom },
        ] as const
      }),
    ),
  )
  const lines = await page.locator(LINE).evaluateAll(
    (found, route) =>
      found.map((line) => ({
        id: (line as SVGElement).dataset.id ?? '',
        d: line.querySelector(route)?.getAttribute('d') ?? '',
      })),
    ROUTE,
  )
  // The route is drawn in the field's own units; the camera puts it on the screen.
  const onScreen = (d: string) =>
    [...d.matchAll(/[ML] (?<x>[-\d.e]+) (?<y>[-\d.e]+)/gu)].map((match) => ({
      x: box.x + x + Number(match.groups?.x) * zoom,
      y: box.y + y + Number(match.groups?.y) * zoom,
    }))
  // A line leaves from the right side of the card it starts on and lands its arrow on the left
  // side of the card it ends on.
  const cardOn = (point: Point | undefined, side: 'left' | 'right') =>
    [...cards].find(
      ([, rect]) =>
        point !== undefined &&
        Math.abs(rect[side] - point.x) < 1 &&
        point.y >= rect.top &&
        point.y <= rect.bottom,
    )?.[0] ?? ''
  return {
    cards,
    flow,
    lines: lines.map((line) => {
      const route = onScreen(line.d)
      const source = cardOn(route.at(0), 'right')
      const target = cardOn(route.at(-1), 'left')
      return { ...line, source, target, route }
    }),
  }
}

/** Whether only the field's ground lies under a point: no card and no header, which pan nothing. */
const groundAt = (page: Page, point: Point) =>
  page.evaluate(({ x, y }) => {
    const under = document.elementFromPoint(x, y)
    return Boolean(under?.closest('.graph-flow') && !under.closest('.nopan'))
  }, point)

/** Points along a route, every 4px, each with the point `BESIDE` it across its run. */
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
      yield { point, beside: { x: point.x + across.x * BESIDE, y: point.y + across.y * BESIDE } }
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
    if ((await groundAt(page, candidate.point)) && (await groundAt(page, candidate.beside)))
      return candidate
  throw new Error(`no line on the field has its ${near} in sight and its other end out of it`)
}

/** The box of the card `id` on the screen, and whether all of it is inside the field. */
async function cardInSight(page: Page, id: string) {
  const { cards, flow } = await readField(page)
  const box = cards.get(id)
  return Boolean(box && within(box, flow))
}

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
