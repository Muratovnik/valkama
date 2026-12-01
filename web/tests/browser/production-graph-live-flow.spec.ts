/**
 * Work going on runs along its lines, as the built app draws it (`GraphLiveFlow`): dots travel
 * each line a worked-on card is an end of, from the line's source to its target, the way its
 * arrow points, at one speed on the screen however far out the camera stands — 40 pixels a
 * second, within an eighth of a halving either way, as the live marks keep their size. Each
 * moves by its transform and its opacity alone, in one layer the camera carries over every
 * card. Under a preference for reduced motion no dot moves, and each stands on its line.
 *
 * Served the broad synthetic space with one card worked on that blocks two open items under no
 * goal, so the field draws live the one line both links take, from that card to the frame of
 * work under no goal (`blockLiveSpace`). Only a line in sight carries dots, so the camera is
 * wheeled in over that card from the whole field.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import {
  fitWhole,
  nearerOn,
  openBroadField,
  settledZoom,
  zoomOutUnder,
} from './graphFieldCamera.ts'
import { blockLiveSpace } from './served/graphs.ts'
import { test } from './test.ts'

const space = blockLiveSpace()
/** The lines the worked-on card is an end of: one, to the frame of the two it blocks. */
const LIVE_LINES = 1
/** The speed the rule sets on the screen, in pixels a second. */
const SPEED = 40
/** How far the speed on the screen may stray: it follows the zoom in quarters of a halving. */
const STRAY = 2 ** (1 / 8)
/** Room for a pass sampled in steps that cut a bend's corner, and for pixels rounded. */
const SLACK = 0.03
/** The farthest a dot's centre stands off its line, or off a card at its line's end, in pixels. */
const ON = 2

const workedId = space.linked.work_item_id

/** Open the field and wheel in over the worked-on card, so both its lines stand in sight close up. */
async function serve(page: Page) {
  await openBroadField(page, 1500, 900, space.read)
  await fitWhole(page)
  return nearerOn(page, page.locator(`[data-walk-target="${workedId}"]`), 0.65)
}

/** How the first dot of a live line moves on the screen over one pass. */
interface Pass {
  endOff: number
  line: string
  /** Pixels a second along its way, from a tenth into the pass to nine tenths. */
  speed: number
  /** How far its centre stands at the pass's start from the worked-on card, and at its end. */
  startOff: number
}

/**
 * The first dot of each live line, its run held and stepped through one pass: a dot whose
 * pass the screen has not yet stood still for long enough to start is measured as it stands.
 */
const passes = (page: Page, worked: string): Promise<Pass[]> =>
  page.locator('[data-live-flow]').evaluate((layer, card) => {
    const source = document.querySelector(`[data-walk-target="${card}"]`)?.getBoundingClientRect()
    if (!source) throw new Error('the worked-on card is drawn')
    const off = (point: { x: number; y: number }) =>
      Math.hypot(
        Math.max(source.left - point.x, 0, point.x - source.right),
        Math.max(source.top - point.y, 0, point.y - source.bottom),
      )
    const first = new Map<string, HTMLElement>()
    for (const dot of layer.querySelectorAll<HTMLElement>('[data-flow-line]')) {
      const line = dot.dataset.flowLine ?? ''
      if (!first.has(line)) first.set(line, dot)
    }
    return [...first].map(([line, dot]) => {
      const [run] = dot.getAnimations()
      if (!run?.effect) throw new Error(`a dot of ${line} runs`)
      run.pause()
      run.effect.updateTiming({ delay: 0 })
      const duration = Number(run.effect.getComputedTiming().duration)
      const at = (share: number) => {
        run.currentTime = share * duration
        const box = dot.getBoundingClientRect()
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
      const steps = 200
      let travelled = 0
      let last = at(0.1)
      for (let step = 1; step <= steps; step += 1) {
        const now = at(0.1 + (0.8 * step) / steps)
        travelled += Math.hypot(now.x - last.x, now.y - last.y)
        last = now
      }
      return {
        line,
        speed: travelled / ((0.8 * duration) / 1000),
        startOff: off(at(0)),
        endOff: off(at(0.999)),
      }
    })
  }, worked)

/** Every animation the document runs on something inside the field: its target's hook and properties. */
const fieldAnimations = (page: Page) =>
  page.evaluate(() => {
    const field = document.querySelector('.graph-flow')
    if (!field) throw new Error('the field is drawn')
    return document.getAnimations().flatMap((animation) => {
      const effect = animation.effect instanceof KeyframeEffect ? animation.effect : null
      const target = effect?.target
      if (!target || !field.contains(target)) return []
      const properties = new Set(
        effect
          .getKeyframes()
          .flatMap((frame) =>
            Object.keys(frame).filter(
              (key) => !['composite', 'computedOffset', 'easing', 'offset'].includes(key),
            ),
          ),
      )
      return [
        {
          dot: target instanceof HTMLElement && target.dataset.flowLine !== undefined,
          properties: [...properties].sort(),
        },
      ]
    })
  })

/**
 * The live lines' first dots that stray off the rule at the camera's zoom: one off its speed on
 * the screen, or not leaving the worked-on card; none when every one holds to it.
 */
async function strays(page: Page) {
  const zoom = await settledZoom(page)
  const measured = await passes(page, workedId)
  const low = SPEED / STRAY - SLACK * SPEED
  const high = SPEED * STRAY + SLACK * SPEED
  return {
    lines: measured.length,
    strays: measured.flatMap((pass) => [
      ...(pass.speed > low && pass.speed < high
        ? []
        : [`${pass.line} runs ${pass.speed.toFixed(1)}px/s at ${zoom}`]),
      ...(pass.startOff <= ON ? [] : [`${pass.line} starts ${pass.startOff.toFixed(1)}px off`]),
      ...(pass.endOff > pass.startOff + 40 ? [] : [`${pass.line} ends where it starts`]),
    ]),
  }
}

test('dots run along the lines work goes on along, from the worked-on card, at one speed on the screen close up, far out and over the whole field', async ({
  page,
}) => {
  const near = await serve(page)
  expect(near).toBeGreaterThan(0.6)
  await expect.poll(() => strays(page)).toEqual({ lines: LIVE_LINES, strays: [] })
  // Far out, where a speed in the field's units would run a third as fast or slower.
  const far = await zoomOutUnder(page, near / 3)
  expect(far).toBeGreaterThan(0.1)
  await expect.poll(() => strays(page)).toEqual({ lines: LIVE_LINES, strays: [] })
  // Over the whole field, where the comets set in the field's units crept.
  await fitWhole(page)
  expect(await settledZoom(page)).toBeLessThan(0.1)
  await expect.poll(() => strays(page)).toEqual({ lines: LIVE_LINES, strays: [] })
})

test('a dot moves by its transform and its opacity alone, in one layer over every card', async ({
  page,
}) => {
  await serve(page)
  await expect(page.locator('[data-live-flow]')).toHaveCount(1)
  const dots = page.locator('[data-flow-line]')
  await expect.poll(() => dots.count()).toBeGreaterThanOrEqual(LIVE_LINES)
  const running = await fieldAnimations(page)
  expect(running).toHaveLength(await dots.count())
  for (const animation of running) {
    expect(animation.dot).toBe(true)
    expect(animation.properties).toEqual(['opacity', 'transform'])
  }
  const order = await page.locator('[data-live-flow]').evaluate((layer) => {
    const cards = [...document.querySelectorAll('[data-walk-target]')]
    return {
      cards: cards.length,
      before: cards.filter(
        (card) => card.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).length,
      z: Number(getComputedStyle(layer).zIndex),
      dotsOutside:
        document.querySelectorAll('[data-flow-line]').length -
        layer.querySelectorAll('[data-flow-line]').length,
    }
  })
  expect(order.cards).toBeGreaterThan(0)
  expect(order.before).toBe(order.cards)
  expect(order.z).toBeGreaterThan(0)
  expect(order.dotsOutside).toBe(0)
})

test('under reduced motion no dot moves, and each stands shown on its line', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await serve(page)
  const dots = page.locator('[data-flow-line]')
  await expect.poll(() => dots.count()).toBeGreaterThanOrEqual(LIVE_LINES)
  expect(await fieldAnimations(page)).toEqual([])
  const placed = await page.locator('[data-live-flow]').evaluate((layer) =>
    [...layer.querySelectorAll<HTMLElement>('[data-flow-line]')].map((dot) => {
      const shown = getComputedStyle(dot).opacity
      const route = document.querySelector<SVGPathElement>(
        `.vue-flow__edge[data-id="${CSS.escape(dot.dataset.flowLine ?? '')}"] path.vue-flow__edge-path`,
      )
      const matrix = route?.getScreenCTM()
      if (!route || !matrix) return { off: Number.POSITIVE_INFINITY, shown }
      const box = dot.getBoundingClientRect()
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      const length = route.getTotalLength()
      let nearest = Number.POSITIVE_INFINITY
      for (let at = 0; at <= length; at += 1) {
        const point = route.getPointAtLength(at).matrixTransform(matrix)
        nearest = Math.min(nearest, Math.hypot(point.x - centre.x, point.y - centre.y))
      }
      return { off: nearest, shown }
    }),
  )
  expect(placed.length).toBeGreaterThanOrEqual(LIVE_LINES)
  // A dot that waits for its run shows nothing; a still one shows whole.
  expect(placed.map((dot) => dot.shown)).toEqual(placed.map(() => '1'))
  for (const dot of placed) expect(dot.off).toBeLessThanOrEqual(ON)
})
