/**
 * How the field draws a context line's dash (DESIGN.md, the graph's lines): as the route's
 * straight runs, each `data-dash`, under the route that holds the arrow and draws no stroke
 * of its own; a block stays one solid path. A dash and its gap are 4 of the field's units
 * and the dash carries on round a bend, so a point `p` along the route is in a dash when
 * `p mod 8 < 4`. Zoomed out past an eighth of the field's size, where that dash and its gap
 * together are under a pixel, the runs are not drawn and the route itself is dashed, its dash
 * 4 units doubled until it is 2 to 4 pixels on the screen: the browser draws a few long dashes
 * where it drew millions at every frame the camera moved. That dash steps only once the camera
 * has rested 150 ms: while it moves, a line keeps the dash it had.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute, serve } from './chainFixtures.ts'
import { fitWhole, openBroadField, settledZoom, zoomNow } from './graphFieldCamera.ts'
import { standClock } from './pageClock.ts'
import { workItemRef } from './planningFixtures.ts'
import { discoveryChain } from './served/graphDiscovery.ts'
import { test } from './test.ts'

const RUN = '[data-dash]'
const LINE = '.vue-flow__edges [data-id]'
/** The path that holds a line's arrow: the whole route. */
const ROUTE = 'path[marker-end]'
/** An eighth of the field's size: there a dash and its gap together are one pixel. */
const DASH_UNSEEN_ZOOM = 1 / 8
/** How long the camera stays put before a line's far dash steps (DESIGN.md). */
const REST_MS = 150
/** One wheel turn of 100 the field takes as a zoom of `2 ** 0.2` (Vue Flow's wheel). */
const TURN = 2 ** 0.2

/** A point read in the field's own units, which the layout placed the route in. */
type Point = { x: number; y: number }

const near = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y) < 0.01

/** Each run of a dashed line, in order: its line, its ends, its length and how it is stroked. */
const runs = (page: Page) =>
  page.locator(RUN).evaluateAll((found) =>
    found.map((element) => {
      const path = element as SVGPathElement
      const length = path.getTotalLength()
      const start = path.getPointAtLength(0)
      const end = path.getPointAtLength(length)
      const style = getComputedStyle(path)
      const route = path.closest('[data-id]')?.querySelector('path[marker-end]')
      return {
        line: (path.closest('[data-id]') as HTMLElement | null)?.dataset.id ?? '',
        start: { x: start.x, y: start.y },
        end: { x: end.x, y: end.y },
        length,
        chord: Math.hypot(end.x - start.x, end.y - start.y),
        // SVG paints in document order, so the route after a run is drawn over it.
        under: Boolean(
          route && path.compareDocumentPosition(route) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
        dash: style.strokeDasharray,
        stroke: style.stroke,
        width: style.strokeWidth,
      }
    }),
  )

/** A line's route: its ends, its length, its arrow and how it is stroked. */
const route = (page: Page, dashed: boolean) =>
  page
    .locator(LINE)
    .filter(dashed ? { has: page.locator(RUN) } : { hasNot: page.locator(RUN) })
    .locator(ROUTE)
    .evaluate((element) => {
      const path = element as SVGPathElement
      const length = path.getTotalLength()
      const start = path.getPointAtLength(0)
      const end = path.getPointAtLength(length)
      const style = getComputedStyle(path)
      return {
        start: { x: start.x, y: start.y },
        end: { x: end.x, y: end.y },
        length,
        marker: path.getAttribute('marker-end'),
        opacity: style.strokeOpacity,
        dash: style.strokeDasharray,
        stroke: style.stroke,
        width: style.strokeWidth,
      }
    })

/** How every run is drawn: whether it is, and its dash and gap in field units, none when solid. */
const runStrokes = (page: Page) =>
  page.locator(RUN).evaluateAll((found) =>
    found.map((element) => {
      const style = getComputedStyle(element)
      const dash = style.strokeDasharray
      return {
        drawn: style.display !== 'none',
        dash: dash === 'none' ? [] : dash.split(/[\s,]+/u).map((part) => Number.parseFloat(part)),
      }
    }),
  )

/**
 * How the route of every line with runs is stroked: its dash and gap in field units, none
 * when solid, and how much of the stroke it draws.
 */
const contextRoutes = (page: Page) =>
  page
    .locator(LINE)
    .filter({ has: page.locator(RUN) })
    .locator(ROUTE)
    .evaluateAll((found) =>
      found.map((element) => {
        const style = getComputedStyle(element)
        const dash = style.strokeDasharray
        return {
          dash: dash === 'none' ? [] : dash.split(/[\s,]+/u).map((part) => Number.parseFloat(part)),
          strength: style.strokeOpacity,
        }
      }),
    )

/**
 * On every run of every dashed line, whether the browser draws the middle of the dash and the
 * middle of the gap the rule puts there: the run starting `from` along its route, the point `t`
 * into it stands at `from + t`, mid-dash where that is 2 past a multiple of 8 and mid-gap 4 on.
 * A run whose `from` is about 2 past a multiple of 4 tells a dash started the wrong way round
 * from one carried on: its pattern would stand there 4 off.
 */
const bends = (page: Page) =>
  page
    .locator(LINE)
    .filter({ has: page.locator(RUN) })
    .evaluateAll((lines) => {
      const checks: { dash: boolean; gap: boolean; telling: boolean }[] = []
      for (const line of lines) {
        let along = 0
        // The page runs this, so the selector is written out rather than taken from RUN.
        for (const element of line.querySelectorAll('[data-dash]')) {
          const run = element as SVGPathElement
          const from = along
          const length = run.getTotalLength()
          along += length
          const dashAt = (((2 - from) % 8) + 8) % 8
          if (dashAt + 4 > length) continue
          const phase = from % 4
          checks.push({
            telling: phase > 1.5 && phase < 2.5,
            dash: run.isPointInStroke(run.getPointAtLength(dashAt)),
            gap: run.isPointInStroke(run.getPointAtLength(dashAt + 4)),
          })
        }
      }
      return checks
    })

/** Whether `dash` is a far dash at `zoom`: 4 units doubled, 2 to 4 pixels on the screen. */
const farAt = (dash: number[], zoom: number) => {
  const [length = 0, gap = 0] = dash
  return (
    dash.length === 2 &&
    gap === length &&
    Number.isInteger(Math.log2(length / 4)) &&
    length * zoom >= 2 &&
    length * zoom < 4
  )
}

/** Whether every context line's route is dashed as far out at `zoom` (`farAt`). */
async function routesFarAt(page: Page, zoom: number) {
  const lines = await contextRoutes(page)
  return lines.every((line) => farAt(line.dash, zoom))
}

/** A point of bare ground on the field: in it, and on no node or line, so the wheel zooms there. */
const ground = (page: Page) =>
  page.evaluate(() => {
    const field = document.querySelector('.graph-flow')?.getBoundingClientRect()
    if (!field) return null
    for (let row = 1; row < 20; row += 1)
      for (let column = 1; column < 20; column += 1) {
        const x = field.left + (field.width * column) / 20
        const y = field.top + (field.height * row) / 20
        const found = document.elementFromPoint(x, y)
        if (found?.closest('.graph-flow') && !found.closest('[data-id]')) return { x, y }
      }
    return null
  })

/** Nearer in with the field's own control until the camera stands at `zoom` or past it. */
async function nearerTo(page: Page, zoom: number) {
  const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true })
  for (let turn = 0; turn < 30 && (await zoomNow(page)) < zoom; turn += 1) {
    const was = await zoomNow(page)
    await zoomIn.click()
    await expect.poll(() => zoomNow(page)).toBeGreaterThan(was)
  }
}

test('a context line is drawn as its straight runs under a route that draws no stroke, and a block as one path', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = discoveryChain()
  await serve(page, chain, items, edges)
  await page.goto(graphRoute({ chain: workItemRef.reference, chain_scope: 'chain' }))
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  // The chain links a discovery, which is context, and a block.
  await expect(page.locator(LINE)).toHaveCount(2)
  await expect(page.locator(LINE).filter({ has: page.locator(RUN) })).toHaveCount(1)

  const drawn = await runs(page)
  expect(drawn.length).toBeGreaterThanOrEqual(1)
  const whole = await route(page, true)
  expect(new Set(drawn.map((run) => run.line)).size).toBe(1)
  // The runs follow the route end to end, each straight.
  const joints = [whole.start, ...drawn.map((run) => run.end)]
  expect(near(joints[drawn.length], whole.end)).toBe(true)
  for (const [index, run] of drawn.entries()) {
    expect(near(run.start, joints[index])).toBe(true)
    expect(run.length).toBeCloseTo(run.chord, 2)
  }
  expect(drawn.reduce((sum, run) => sum + run.length, 0)).toBeCloseTo(whole.length, 1)
  // The runs draw the line's stroke under the route, whose arrow covers the line's end
  // and which draws no stroke of its own.
  for (const run of drawn) {
    expect(run.dash).not.toBe('none')
    expect(run.stroke).toBe(whole.stroke)
    expect(run.width).toBe(whole.width)
    expect(run.under).toBe(true)
  }
  expect(whole.marker).toMatch(/^url\(/u)
  expect(whole.opacity).toBe('0')

  const block = await route(page, false)
  expect(block.marker).toMatch(/^url\(/u)
  expect(block.opacity).toBe('1')
  expect(block.dash).toBe('none')
})

test('far out a context line is its route dashed a few pixels long; nearer in its runs, the dash carried on round each bend', async ({
  page,
}) => {
  await openBroadField(page, 1500)
  await fitWhole(page)
  const zoom = await settledZoom(page)
  expect(zoom).toBeLessThan(DASH_UNSEEN_ZOOM)
  // The dash steps once the camera rests.
  await expect.poll(() => routesFarAt(page, zoom)).toBe(true)
  const far = await runStrokes(page)
  expect(far.length).toBeGreaterThanOrEqual(1)
  for (const run of far) expect(run.drawn).toBe(false)
  const routes = await contextRoutes(page)
  expect(routes.length).toBeGreaterThanOrEqual(1)
  for (const route of routes) {
    expect(route.strength).toBe('1')
    expect(route.dash).toHaveLength(2)
    const [dash = 0, gap = 0] = route.dash
    expect(gap).toBe(dash)
    // 4 units doubled, and 2 to 4 pixels at the camera's zoom.
    expect(Number.isInteger(Math.log2(dash / 4))).toBe(true)
    expect(dash * zoom).toBeGreaterThanOrEqual(2)
    expect(dash * zoom).toBeLessThan(4)
  }

  await nearerTo(page, DASH_UNSEEN_ZOOM)
  expect(await settledZoom(page)).toBeGreaterThanOrEqual(DASH_UNSEEN_ZOOM)
  const nearer = await runStrokes(page)
  expect(nearer).toHaveLength(far.length)
  for (const run of nearer) {
    expect(run.drawn).toBe(true)
    expect(run.dash).toEqual([4, 4])
  }
  const nearerRoutes = await contextRoutes(page)
  expect(nearerRoutes).toHaveLength(routes.length)
  for (const route of nearerRoutes) {
    expect(route.strength).toBe('0')
    expect(route.dash).toEqual([])
  }
  const checks = await bends(page)
  expect(checks.filter((check) => check.telling).length).toBeGreaterThanOrEqual(1)
  for (const check of checks) {
    expect(check.dash).toBe(true)
    expect(check.gap).toBe(false)
  }
})

test('far out a context line keeps its dash while the camera moves, and takes the new one once it rests', async ({
  page,
}) => {
  await page.clock.install()
  // A smaller window than the test above, so the whole view stands out past a sixteenth.
  await openBroadField(page, 1000, 650)
  await fitWhole(page)
  const fit = await settledZoom(page)
  // Six turns in more than double the zoom, so a step of the dash lies between, and stay out
  // past an eighth.
  expect(fit * TURN ** 6).toBeLessThan(DASH_UNSEEN_ZOOM)
  await expect.poll(() => routesFarAt(page, fit)).toBe(true)
  const rested = await contextRoutes(page)
  expect(rested.length).toBeGreaterThanOrEqual(1)
  const point = await ground(page)
  expect(point).not.toBeNull()
  await page.mouse.move(point?.x ?? 0, point?.y ?? 0)

  await standClock(page)
  for (let turn = 0; turn < 6; turn += 1) await page.mouse.wheel(0, -100)
  const moved = await zoomNow(page)
  expect(moved).toBeGreaterThanOrEqual(fit * 2)
  expect(moved).toBeLessThan(DASH_UNSEEN_ZOOM)
  // Moving, every line keeps the dash it rested with, which is no longer the zoom's own.
  const moving = await contextRoutes(page)
  expect(moving).toEqual(rested)
  for (const line of moving) expect(farAt(line.dash, moved)).toBe(false)

  await page.clock.runFor(REST_MS - 1)
  expect(await contextRoutes(page)).toEqual(rested)
  await page.clock.runFor(1)
  const stepped = await contextRoutes(page)
  expect(stepped).toHaveLength(rested.length)
  for (const line of stepped) expect(farAt(line.dash, moved)).toBe(true)
})
