/**
 * The small chain at reading size with its open work found on the way made a row of blocks,
 * the row's first item blocking its last as well: a line four steps long, far longer than the
 * field is wide. And what the line specs read off it: the field's box, every card's box and
 * every line's route, all on the screen.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute, serve, smallChain } from './chainFixtures.ts'
import { settledCamera } from './graphFieldCamera.ts'

export type Point = { x: number; y: number }
export type Rect = { bottom: number; left: number; right: number; top: number }

/** Every target the keyboard walks, a card or a header's button, by its id: a card's is its item's. */
export const TARGET = '.graph-flow [data-walk-target]'
/** A drawn line, and the path along its whole route. */
const LINE = '.vue-flow__edges [data-id]'
const ROUTE = 'path[marker-end]'

export const inside = (point: Point, rect: Rect, margin = 0) =>
  point.x >= rect.left + margin &&
  point.x <= rect.right - margin &&
  point.y >= rect.top + margin &&
  point.y <= rect.bottom - margin

export const within = (box: Rect, rect: Rect) =>
  box.left >= rect.left &&
  box.right <= rect.right &&
  box.top >= rect.top &&
  box.bottom <= rect.bottom

export const apart = (box: Rect, rect: Rect) =>
  box.right < rect.left || box.left > rect.right || box.bottom < rect.top || box.top > rect.bottom

export const centre = (rect: Rect): Point => ({
  x: (rect.left + rect.right) / 2,
  y: (rect.top + rect.bottom) / 2,
})

export const distance = (left: Point, right: Point) =>
  Math.hypot(left.x - right.x, left.y - right.y)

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

export const routeDistance = (route: Point[], point: Point) =>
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

/** The row's items, by reference: their ids and titles, as the fixture files them. */
export const rowItems = new Map(rowChain().items.map((item) => [item.reference, item]))

/** A drawer can push more than one label onto the same part of the visible edge. */
export async function clickPointerLabelFor(page: Page, task: string, reference: string) {
  const carrier = page.locator(
    `[data-edge-label="${task}"], [data-edge-label^="${task},"], [data-edge-label$=",${task}"], [data-edge-label*=",${task},"]`,
  )
  await expect(carrier).toBeVisible()
  await expect(carrier).toHaveAttribute('tabindex', '-1')
  const grouped = (await carrier.getAttribute('aria-haspopup')) === 'menu'
  const edge = await carrier.evaluate((node) => {
    const box = node.getBoundingClientRect()
    return { x: box.width - 1, y: box.height / 2 }
  })
  await carrier.click({ position: edge, timeout: 5000 })
  if (grouped) {
    await page.getByRole('menuitem', { name: new RegExp(`^${reference} `, 'u') }).click()
  }
}

export async function openRow(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = rowChain()
  await serve(page, chain, items, edges)
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
}

/** The field's box, every walk target's box by its id and every line's route, all on the screen. */
export async function readField(page: Page) {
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
export const groundAt = (page: Page, point: Point) =>
  page.evaluate(({ x, y }) => {
    const under = document.elementFromPoint(x, y)
    return Boolean(under?.closest('.graph-flow') && !under.closest('.nopan'))
  }, point)

/** The box of the card `id` on the screen, and whether all of it is inside the field. */
export async function cardInSight(page: Page, id: string) {
  const { cards, flow } = await readField(page)
  const box = cards.get(id)
  return Boolean(box && within(box, flow))
}
