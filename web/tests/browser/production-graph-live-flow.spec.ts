/**
 * Work going on runs along its lines, as the built app draws it (`GraphLiveFlow`): dots travel
 * each line a worked-on card is an end of toward its target, the way its arrow points, at one
 * speed on the screen however far out the camera stands — 40 pixels a second, within an eighth
 * of a halving either way, as the live marks keep their size — down to the zoom at which a
 * block's fill says work going on: past it no dot is drawn, and the key keeps the dots' word
 * in its place unseen. The part of the line in sight
 * carries a dot every 80 pixels, and no dot runs far out of sight. A line's dots run in step,
 * a spacing apart along it, and a pan that brings more of the line into sight brings its dots
 * in step with those already there. Each moves by its transform and its opacity alone, in one
 * layer the camera carries over every card. Under a preference for reduced motion no dot
 * moves, and each stands on its line.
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
  openNearCard,
  settledCamera,
  settledZoom,
  zoomOutUnder,
} from './graphFieldCamera.ts'
import { middleOf, nearestOn, pointsOf } from './graphLineRoute.ts'
import type { Point } from './graphLineRoute.ts'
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
/** The farthest a dot's centre stands off its line, in pixels. */
const ON = 2
/** How far apart a line's dots run on the screen, in pixels. */
const SPACING = 80
/** How far a dot may stand off its place in step with the others of its line, in pixels. */
const IN_STEP = 1
/** Under this zoom a block's fill says work going on, and no line carries a dot. */
const WORK_FILL_ZOOM = 0.125

const workedId = space.linked.work_item_id

/** Open the field and wheel in over the worked-on card, so its line stands in sight close up. */
const serve = (page: Page) => openNearCard(page, space.read, workedId, 0.65)

/** The turns of the line `line`'s route where they stand on the screen. */
async function routeOf(page: Page, line: string): Promise<Point[]> {
  const { path, matrix } = await page.evaluate((id) => {
    const route = document.querySelector<SVGPathElement>(
      `.vue-flow__edge[data-id="${CSS.escape(id)}"] path.vue-flow__edge-path`,
    )
    const screen = route?.getScreenCTM()
    if (!route || !screen) throw new Error(`the line ${id} is drawn`)
    const { a, b, c, d, e, f } = screen
    return { path: route.getAttribute('d') ?? '', matrix: { a, b, c, d, e, f } }
  }, line)
  return pointsOf(path).map(({ x, y }) => ({
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f,
  }))
}

/** How the first dot of a live line moves on the screen over one pass. */
interface Pass {
  /** How much farther along its line, toward the target, it stands at nine tenths of the pass than at a tenth, in pixels. */
  ahead: number
  line: string
  /** Pixels a second along its way, from a tenth into the pass to nine tenths. */
  speed: number
}

/**
 * The first dot of each live line, its run stepped through one pass and set back to run on as
 * it did: how fast it travels on the screen, and how much farther along its line it stands at
 * nine tenths of the pass than at a tenth. A dot whose pass the screen has not yet stood still
 * for long enough to start is measured as it stands.
 */
async function passes(page: Page): Promise<Pass[]> {
  const runs = await page.locator('[data-live-flow]').evaluate((layer) => {
    const first = new Map<string, HTMLElement>()
    for (const dot of layer.querySelectorAll<HTMLElement>('[data-flow-line]')) {
      const line = dot.dataset.flowLine ?? ''
      if (!first.has(line)) first.set(line, dot)
    }
    return [...first].map(([line, dot]) => {
      const [run] = dot.getAnimations()
      if (!run?.effect) {
        const box = dot.getBoundingClientRect()
        const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        return { line, speed: 0, from: centre, to: centre }
      }
      const { currentTime, playState, startTime } = run
      run.pause()
      const duration = Number(run.effect.getComputedTiming().duration)
      const at = (share: number) => {
        run.currentTime = share * duration
        const box = dot.getBoundingClientRect()
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
      const steps = 200
      const from = at(0.1)
      let travelled = 0
      let last = from
      for (let step = 1; step <= steps; step += 1) {
        const now = at(0.1 + (0.8 * step) / steps)
        travelled += Math.hypot(now.x - last.x, now.y - last.y)
        last = now
      }
      // Back on the clock it ran by, so it stays in step with the other dots of its line.
      if (startTime === null) {
        run.currentTime = currentTime
        if (playState === 'running') run.play()
      } else run.startTime = startTime
      return { line, speed: travelled / ((0.8 * duration) / 1000), from, to: last }
    })
  })
  return Promise.all(
    runs.map(async ({ line, speed, from, to }) => {
      const route = await routeOf(page, line)
      return { line, speed, ahead: nearestOn(route, to).along - nearestOn(route, from).along }
    }),
  )
}

/**
 * The dots and the live lines as they stand: how many dots, how many stand in the field's view
 * and how many far out of it, and how long a stretch of the live lines the view holds, in pixels.
 */
const seen = (page: Page) =>
  page.evaluate((spacing) => {
    const view = document.querySelector('.vue-flow')?.getBoundingClientRect()
    if (!view) throw new Error('the field is drawn')
    const off = (point: { x: number; y: number }) =>
      Math.hypot(
        Math.max(view.left - point.x, 0, point.x - view.right),
        Math.max(view.top - point.y, 0, point.y - view.bottom),
      )
    const dots = [...document.querySelectorAll('[data-flow-line]')].map((dot) => {
      const box = dot.getBoundingClientRect()
      return off({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
    })
    let held = 0
    for (const route of document.querySelectorAll<SVGPathElement>(
      '.vue-flow__edge.graph-edge.live path.vue-flow__edge-path',
    )) {
      const matrix = route.getScreenCTM()
      const length = route.getTotalLength()
      const step = 2 / (matrix?.a ?? 1)
      for (let at = step / 2; matrix && at < length; at += step)
        held += off(route.getPointAtLength(at).matrixTransform(matrix)) === 0 ? 2 : 0
    }
    return {
      dots: dots.length,
      inView: dots.filter((distance) => distance === 0).length,
      farOut: dots.filter((distance) => distance > 3 * spacing).length,
      held,
    }
  }, SPACING)

/**
 * At one instant, every animation the document runs on something inside the field, with its
 * target's hook and properties, and how many dots the field holds.
 */
const fieldAnimations = (page: Page) =>
  page.evaluate(() => {
    const field = document.querySelector('.graph-flow')
    if (!field) throw new Error('the field is drawn')
    const running = document.getAnimations().flatMap((animation) => {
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
    return { dots: field.querySelectorAll('[data-flow-line]').length, running }
  })

/** Whether the field holds a dot for each live line and more, and as many animations as dots. */
async function eachDotRuns(page: Page) {
  const { dots, running } = await fieldAnimations(page)
  return dots >= LIVE_LINES && running.length === dots
}

/** How long a stretch of the live lines the field's view holds, in pixels. */
async function heldOf(page: Page) {
  const { held } = await seen(page)
  return held
}

/**
 * The live lines' first dots that stray off the rule at the camera's zoom: one off its speed on
 * the screen, or not running toward its line's target; and the dots that leave the part of the
 * line in sight short of one every spacing, or run far out of sight. None when all hold to it.
 */
async function strays(page: Page) {
  const zoom = await settledZoom(page)
  const measured = await passes(page)
  const low = SPEED / STRAY - SLACK * SPEED
  const high = SPEED * STRAY + SLACK * SPEED
  const { dots, farOut, held, inView } = await seen(page)
  // A dot every spacing along the stretch in sight, the one at each end that may stand just out of it aside.
  const wanted = Math.floor(held / (SPACING * STRAY)) - 1
  return {
    lines: measured.length,
    strays: [
      ...measured.flatMap((pass) => [
        ...(pass.speed > low && pass.speed < high
          ? []
          : [`${pass.line} runs ${pass.speed.toFixed(1)}px/s at ${zoom}`]),
        ...(pass.ahead > SPACING / STRAY / 2
          ? []
          : [`${pass.line} moves ${pass.ahead.toFixed(1)}px toward its target`]),
      ]),
      ...(inView >= wanted ? [] : [`${inView} dots of ${dots} on ${held}px in view at ${zoom}`]),
      ...(farOut === 0 ? [] : [`${farOut} dots of ${dots} run far out of view at ${zoom}`]),
    ],
  }
}

/** The dots of the first live line at one instant: each one's cell, how much it shows, and its centre on the screen. */
const lineDots = (page: Page) =>
  page.locator('[data-live-flow]').evaluate((layer) => {
    const dots = [...layer.querySelectorAll<HTMLElement>('[data-flow-line]')]
    const line = dots[0]?.dataset.flowLine ?? ''
    return {
      line,
      dots: dots
        .filter((dot) => dot.dataset.flowLine === line)
        .map((dot) => {
          const box = dot.getBoundingClientRect()
          return {
            cell: Number(dot.dataset.flowCell),
            shown: Number(getComputedStyle(dot).opacity),
            centre: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
          }
        }),
    }
  })

/**
 * The first live line's dots as they stand at one instant: the cells that carry one, its shown
 * dots by cell with how far along the line each stands on the screen, and the spacing they run
 * at, the middle of how far each stands from the shown dot before it for every cell between.
 */
async function stepping(page: Page) {
  const { line, dots } = await lineDots(page)
  const route = dots.length > 0 ? await routeOf(page, line) : []
  const shown = dots
    .filter((dot) => dot.shown > 0)
    .map((dot) => ({
      cell: dot.cell,
      centre: dot.centre,
      along: nearestOn(route, dot.centre).along,
    }))
    .sort((one, other) => one.cell - other.cell)
  const spans = shown.slice(1).map((dot, index) => {
    const before = shown[index] ?? dot
    return { cell: dot.cell, span: (dot.along - before.along) / (dot.cell - before.cell) }
  })
  return {
    cells: dots.map((dot) => dot.cell),
    shown,
    spans,
    spacing: middleOf(spans.map(({ span }) => span)),
  }
}

/**
 * Whether the first live line's dots run in step: three or more shown, a spacing apart within
 * the rule, and those that stand off a spacing for every cell between them and the one before.
 */
async function inStep(page: Page) {
  const { shown, spacing, spans } = await stepping(page)
  return {
    shown: shown.length >= 3,
    spacing: spacing > SPACING / STRAY - IN_STEP && spacing < SPACING * STRAY + IN_STEP,
    strays: spans.flatMap(({ cell, span }) =>
      Math.abs(span - spacing) < IN_STEP
        ? []
        : [`the dot of cell ${cell} stands ${(span - spacing).toFixed(1)}px off its place a cell`],
    ),
  }
}

/** How many of the first live line's cells carry a dot now that did not in `cells`. */
async function cellsGained(page: Page, cells: readonly number[]) {
  const now = await stepping(page)
  return now.cells.filter((cell) => !cells.includes(cell)).length
}

/** The point of the field's ground nearest the middle of its view, with nothing drawn on it. */
const groundNearMiddle = (page: Page) =>
  page.locator('.vue-flow__pane').evaluate((pane) => {
    const view = pane.getBoundingClientRect()
    const middle = { x: view.x + view.width / 2, y: view.y + view.height / 2 }
    let best: { x: number; y: number } | null = null
    for (let y = view.top + 20; y < view.bottom - 20; y += 20)
      for (let x = view.left + 20; x < view.right - 20; x += 20) {
        const nearer =
          !best ||
          Math.hypot(x - middle.x, y - middle.y) < Math.hypot(best.x - middle.x, best.y - middle.y)
        if (nearer && document.elementFromPoint(x, y) === pane) best = { x, y }
      }
    if (!best) throw new Error('the field shows its ground')
    return best
  })

/**
 * Drag the field from its ground back along the first live line by `reach` pixels, so the part
 * of the line past its last shown dot comes into sight, and wait for the camera to stand still.
 */
async function panAlong(page: Page, reach: number) {
  const { shown } = await stepping(page)
  const [before, last] = shown.slice(-2)
  if (!before || !last) throw new Error('the live line shows two dots')
  const length = Math.hypot(last.centre.x - before.centre.x, last.centre.y - before.centre.y)
  const by = {
    x: ((before.centre.x - last.centre.x) / length) * reach,
    y: ((before.centre.y - last.centre.y) / length) * reach,
  }
  const start = await groundNearMiddle(page)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + by.x, start.y + by.y, { steps: 8 })
  await page.mouse.up()
  await settledCamera(page)
}

/** Whether the key names the dots, shown, and whether it keeps their word's place unseen. */
const flowWord = (page: Page) =>
  page.evaluate(() => {
    const words = [...document.querySelectorAll('.graph-legend-flow')]
    return {
      shown: words.some((word) => !word.classList.contains('held')),
      held: words.some((word) => word.classList.contains('held')),
    }
  })

test('dots run along the lines work goes on along, toward their targets, at one speed and spacing on the screen close up and far out, and none past the zoom at which a block fills', async ({
  page,
}) => {
  const near = await serve(page)
  expect(near).toBeGreaterThan(0.6)
  // The live line crosses the view for two spacings and more, so its dots in sight are counted.
  await expect.poll(() => heldOf(page)).toBeGreaterThan(2 * SPACING)
  await expect.poll(() => strays(page)).toEqual({ lines: LIVE_LINES, strays: [] })
  await expect.poll(() => flowWord(page)).toEqual({ shown: true, held: false })
  // Far out, where a speed in the field's units would run a third as fast or slower.
  const far = await zoomOutUnder(page, near / 3)
  expect(far).toBeGreaterThan(WORK_FILL_ZOOM)
  await expect.poll(() => heldOf(page)).toBeGreaterThan(2 * SPACING)
  await expect.poll(() => strays(page)).toEqual({ lines: LIVE_LINES, strays: [] })
  // Over the whole field a line is too short to run along and a dot reads as a card at work.
  await fitWhole(page)
  expect(await settledZoom(page)).toBeLessThan(WORK_FILL_ZOOM)
  await expect.poll(() => page.locator('[data-flow-line]').count()).toBe(0)
  await expect.poll(() => flowWord(page)).toEqual({ shown: false, held: true })
  await expect(page.locator('.graph-flow .vue-flow__edge.live')).not.toHaveCount(0)
})

test("a line's dots run in step a spacing apart, and a pan brings new ones in step with them", async ({
  page,
}) => {
  await serve(page)
  await expect.poll(() => heldOf(page)).toBeGreaterThan(2 * SPACING)
  await expect.poll(() => inStep(page)).toEqual({ shown: true, spacing: true, strays: [] })
  const { cells } = await stepping(page)
  await panAlong(page, 2 * SPACING)
  // The pan brought cells into sight that carried no dot before.
  await expect.poll(() => cellsGained(page, cells)).toBeGreaterThan(0)
  await expect.poll(() => inStep(page)).toEqual({ shown: true, spacing: true, strays: [] })
})

test('a dot moves by its transform and its opacity alone, in one layer over every card', async ({
  page,
}) => {
  await serve(page)
  await expect(page.locator('[data-live-flow]')).toHaveCount(1)
  await expect.poll(() => eachDotRuns(page)).toBe(true)
  const { running } = await fieldAnimations(page)
  expect(running.length).toBeGreaterThanOrEqual(LIVE_LINES)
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
  const { running } = await fieldAnimations(page)
  expect(running).toEqual([])
  const { line, dots: placed } = await lineDots(page)
  const route = await routeOf(page, line)
  expect(placed.length).toBeGreaterThanOrEqual(LIVE_LINES)
  // A dot that waits for its run shows nothing; a still one shows whole.
  expect(placed.map((dot) => dot.shown)).toEqual(placed.map(() => 1))
  for (const dot of placed) expect(nearestOn(route, dot.centre).off).toBeLessThanOrEqual(ON)
})
