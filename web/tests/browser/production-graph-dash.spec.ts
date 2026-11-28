/**
 * How the field draws a context line's dash (DESIGN.md, the graph's lines): as the route's
 * straight runs, each `data-dash` and carrying the dash on where the run before it left it,
 * over the route that holds the arrow and draws no stroke of its own; a block stays one solid
 * path. The dash and its gap are 4 of the field's units; zoomed out past a quarter of the
 * field's size, where a dash is under a pixel, the line is whole at half its strength, which
 * is what its dashes added up to there, and the browser draws none of them.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute, serve } from './chainFixtures.ts'
import { fitWhole, openBroadField, settledZoom, zoomNow } from './graphFieldCamera.ts'
import { workItemRef } from './planningFixtures.ts'
import { discoveryChain } from './served/graphDiscovery.ts'
import { test } from './test.ts'

const RUN = '[data-dash]'
const LINE = '.vue-flow__edges [data-id]'
/** The path that holds a line's arrow: the whole route. */
const ROUTE = 'path[marker-end]'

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
      return {
        line: (path.closest('[data-id]') as HTMLElement | null)?.dataset.id ?? '',
        start: { x: start.x, y: start.y },
        end: { x: end.x, y: end.y },
        length,
        chord: Math.hypot(end.x - start.x, end.y - start.y),
        offset: Number.parseFloat(style.strokeDashoffset),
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

/** How every run is stroked: its dash and gap in field units, and how much of the stroke it draws. */
const runStrokes = (page: Page) =>
  page.locator(RUN).evaluateAll((found) =>
    found.map((element) => {
      const style = getComputedStyle(element)
      const dash = style.strokeDasharray
      return {
        dash: dash === 'none' ? dash : dash.split(/[\s,]+/u).map((part) => Number.parseFloat(part)),
        strength: style.strokeOpacity,
      }
    }),
  )

/** Nearer in with the field's own control until the camera stands at `zoom` or past it. */
async function nearerTo(page: Page, zoom: number) {
  const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true })
  for (let turn = 0; turn < 30 && (await zoomNow(page)) < zoom; turn += 1) {
    const was = await zoomNow(page)
    await zoomIn.click()
    await expect.poll(() => zoomNow(page)).toBeGreaterThan(was)
  }
}

test('a context line is drawn as its straight runs over a route that draws no stroke, and a block as one path', async ({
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
  // The runs follow the route end to end, each straight, each taking the dash up where
  // the runs before it left it.
  const joints = [whole.start, ...drawn.map((run) => run.end)]
  expect(near(joints[drawn.length], whole.end)).toBe(true)
  let along = 0
  for (const [index, run] of drawn.entries()) {
    expect(near(run.start, joints[index])).toBe(true)
    expect(run.length).toBeCloseTo(run.chord, 2)
    expect(run.offset).toBeCloseTo(-along, 2)
    along += run.length
  }
  expect(along).toBeCloseTo(whole.length, 1)
  // The runs draw the line's stroke; the route under them holds the arrow and draws none.
  for (const run of drawn) {
    expect(run.dash).not.toBe('none')
    expect(run.stroke).toBe(whole.stroke)
    expect(run.width).toBe(whole.width)
  }
  expect(whole.marker).toMatch(/^url\(/u)
  expect(whole.opacity).toBe('0')

  const block = await route(page, false)
  expect(block.marker).toMatch(/^url\(/u)
  expect(block.opacity).toBe('1')
  expect(block.dash).toBe('none')
})

test('far out a context line is whole at half its strength, and nearer in dashed again', async ({
  page,
}) => {
  await openBroadField(page, 1500)
  await fitWhole(page)
  expect(await settledZoom(page)).toBeLessThan(0.25)
  const far = await runStrokes(page)
  expect(far.length).toBeGreaterThanOrEqual(1)
  for (const run of far) {
    expect(run.dash).toBe('none')
    expect(run.strength).toBe('0.5')
  }

  await nearerTo(page, 0.25)
  expect(await settledZoom(page)).toBeGreaterThanOrEqual(0.25)
  const near = await runStrokes(page)
  expect(near.length).toBeGreaterThanOrEqual(1)
  for (const run of near) {
    expect(run.dash).toEqual([4, 4])
    expect(run.strength).toBe('1')
  }
})
