/**
 * Every line says which way it runs without moving, as the built app draws it (`GraphEdge`): a
 * chevron stands on it every 200 pixels on the screen, half a spacing on from its source, its
 * point on the line and farther along it than its arms, which reach 5 pixels back and 5
 * across — each within an eighth of a halving either way, as the live marks keep their size —
 * drawn 1.5 pixels wide and solid in the line's own stroke. A line shorter than one spacing
 * carries none. Close up and far out alike, down to the zoom at which a block's fill says work
 * going on: past it no line carries one, nor a dot, from the moment a wheel crosses it. Where
 * another line runs within 10 pixels of the place a chevron would stand, as in a bundle, none
 * stands there; nor where its arms would come within 5 pixels of those of a chevron that
 * stands, as if no card were in hand, on a line before it in the lines' order, or of one on a
 * line of the card in hand. A line drawn to or from the card in hand keeps every chevron.
 *
 * Served the broad synthetic space with one card worked on (`blockLiveSpace`), so a live line
 * is among those measured, the camera wheeled in over that card from the whole field; and its
 * whole reading, where more lines run side by side, near the card the most of them reach.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import {
  camera,
  fitWhole,
  nearerOn,
  openBroadField,
  openNearCard,
  settledZoom,
  zoomOutUnder,
} from './graphFieldCamera.ts'
import { nearestOn, pointAlong, pointsOf } from './graphLineRoute.ts'
import type { Point } from './graphLineRoute.ts'
import { blockLiveSpace } from './served/graphs.ts'
import { test } from './test.ts'

const space = blockLiveSpace()
/** How far apart a line's chevrons stand on the screen, in pixels. */
const SPACING = 200
/** How far a chevron's arm reaches from its point on the screen: 5 back and 5 across. */
const ARM = 5 * Math.SQRT2
/** How far a size on the screen may stray: it follows the zoom in quarters of a halving. */
const STRAY = 2 ** (1 / 8)
/** How near another line may run to a chevron's place, in pixels on the screen, and leave it drawn. */
const CLEAR = 10
/** How near the arms of two lines' chevrons may come, in pixels on the screen, and both stand. */
const APART = 5
/** How far a measure may stand from a bound and still say on which side it falls, in pixels. */
const SURE = 0.2
/** Under this zoom a block's fill says work going on, and no line carries a chevron. */
const WORK_FILL_ZOOM = 0.125

/**
 * Each line as drawn: its route's path, its chevrons' path and how each is painted, and whether
 * it is drawn to or from the card `chosen`, by the ends the field names it with.
 */
const drawnLines = (page: Page, chosen: string | null) =>
  page.locator('.graph-flow').evaluate(
    (field, card) =>
      [...field.querySelectorAll<SVGElement>('.vue-flow__edge')].map((edge) => {
        const route = edge.querySelector('path.vue-flow__edge-path')
        const chevrons = edge.querySelector('path[data-chevrons]')
        const painted = chevrons ? getComputedStyle(chevrons) : null
        const ends = /^Edge from (\S+) to (\S+)$/u.exec(edge.getAttribute('aria-label') ?? '')
        return {
          id: edge.dataset.id ?? '',
          live: edge.classList.contains('live'),
          lit: edge.classList.contains('lit'),
          own: card !== null && (ends?.[1] === card || ends?.[2] === card),
          route: route?.getAttribute('d') ?? '',
          chevrons: chevrons?.getAttribute('d') ?? '',
          paint: painted
            ? [
                painted.stroke === (route ? getComputedStyle(route).stroke : ''),
                painted.strokeWidth,
                painted.strokeDasharray,
                painted.vectorEffect,
              ].join(',')
            : '',
        }
      }),
    chosen,
  )

/** Each chevron of a path: its point and the middle of its arms' ends, and the arms' ends. */
const chevronsOf = (path: string) =>
  [...path.matchAll(/M (\S+) (\S+) L (\S+) (\S+) L (\S+) (\S+)/gu)].map((found) => {
    const [, ax, ay, tx, ty, bx, by] = found.map(Number)
    return {
      tip: { x: tx, y: ty },
      ends: [
        { x: ax, y: ay },
        { x: bx, y: by },
      ],
    }
  })

/**
 * Each line's chevrons on the screen at `zoom`: where each stands along its line and off it, and
 * how far its point leads the middle of its arms' ends the way the line runs where it stands.
 * That way is the run's the point stands on, not a nearest point of the route found for the
 * middle: a chevron just past a bend has its arms' ends off the route, nearest the bend.
 */
function placedOn(line: { chevrons: string; route: string }, zoom: number) {
  const route = pointsOf(line.route)
  return {
    length: nearestOn(route, route[0] ?? { x: 0, y: 0 }).length * zoom,
    marks: chevronsOf(line.chevrons).map(({ tip, ends }) => {
      const point = nearestOn(route, tip)
      const [a = tip, b = tip] = ends
      const way = pointAlong(route, point.along)
      return {
        along: point.along * zoom,
        off: point.off * zoom,
        ahead: ((tip.x - (a.x + b.x) / 2) * way.dx + (tip.y - (a.y + b.y) / 2) * way.dy) * zoom,
        arms: ends.map((end) => Math.hypot(end.x - tip.x, end.y - tip.y) * zoom),
      }
    }),
  }
}

/** The two arms of a chevron at `at` on its line, each `arm` long back and across, from its end to its point. */
function armsAt(at: Point & { dx: number; dy: number }, arm: number): [Point, Point][] {
  const back = { x: at.x - at.dx * arm, y: at.y - at.dy * arm }
  return [
    [{ x: back.x - at.dy * arm, y: back.y + at.dx * arm }, at],
    [at, { x: back.x + at.dy * arm, y: back.y - at.dx * arm }],
  ]
}

/** How near the arms `one` and `other` come: the nearest an end of either comes to the other. */
const armsApart = (one: [Point, Point][], other: [Point, Point][]) =>
  Math.min(
    ...one.flatMap((arm) =>
      other.flatMap((across) => [
        ...arm.map((end) => nearestOn(across, end).off),
        ...across.map((end) => nearestOn(arm, end).off),
      ]),
    ),
  )

/** The part of the field in view, in the field's units, where the camera stands. */
async function viewOf(page: Page) {
  const { x, y, zoom } = await camera(page)
  const box = await page.locator('.vue-flow').boundingBox()
  if (!box) throw new Error('the field is drawn')
  return { x: -x / zoom, y: -y / zoom, width: box.width / zoom, height: box.height / zoom }
}

/** Whether `point` stands in the box `view`. */
const inView = (view: { height: number; width: number; x: number; y: number }, point: Point) =>
  point.x >= view.x &&
  point.x <= view.x + view.width &&
  point.y >= view.y &&
  point.y <= view.y + view.height

/**
 * The chevrons on the field at the camera's zoom, and those off the rule: a point off its line,
 * pointing back, an arm off its size, a stroke not the line's; one standing anywhere but a whole
 * spacing and a half on from its line's source, or, on a line not drawn to or from the card
 * `chosen`, where another line runs within `CLEAR` of it or its arms come within `APART` of a
 * chevron that stands on a line before it in the lines' order, as if no card were in hand, or
 * of one on a line of the chosen card. And a place in view the rule gives a chevron with none
 * on it. A line
 * shorter than a spacing has no place for one. With them, whether another line crowds a place
 * in view: on a line not the chosen card's, on one of the chain it lights that is not its own,
 * and on its own; and whether a place clear of other lines gives way to another line's chevron,
 * so the rules are seen at work.
 */
async function measured(page: Page, chosen: string | null = null) {
  const zoom = await settledZoom(page)
  const view = await viewOf(page)
  const drawn = await drawnLines(page, chosen)
  const lines = drawn.map((line) => ({
    ...line,
    ...placedOn(line, zoom),
    route: pointsOf(line.route),
  }))
  // A line's chevrons stand a whole number of spacings apart: the least gap is one, near enough
  // to count the spacings to each chevron, which stands a whole number and a half of them from
  // its line's source. Their sum over every chevron gives the spacing itself: the least gap,
  // taken between points rounded in the path, falls a tenth of a pixel short, a pixel short a
  // few thousand pixels along.
  const gaps = lines.flatMap((line) =>
    line.marks.slice(1).map((mark, index) => mark.along - (line.marks[index]?.along ?? 0)),
  )
  const roughly = Math.min(...gaps.filter((gap) => gap > 0))
  const marks = lines.flatMap((line) => line.marks)
  const spacing = Number.isFinite(roughly)
    ? marks.reduce((sum, mark) => sum + mark.along, 0) /
      marks.reduce((sum, mark) => sum + Math.round(mark.along / roughly - 0.5) + 0.5, 0)
    : roughly
  /** How far, in pixels, the nearest line but `own` runs from `point`. */
  const clearance = (own: string, point: Point) =>
    Math.min(
      ...lines
        .filter((other) => other.id !== own)
        .map((other) => nearestOn(other.route, point).off * zoom),
    )
  // A chevron's arms keep to its spacing: 5 pixels to its 200, in the field's units here.
  const arm = spacing / zoom / 40
  const every = lines.flatMap((line) =>
    Array.from({ length: Math.floor(line.length / spacing) }, (_, index) => {
      const along = (index + 0.5) * spacing
      const point = pointAlong(line.route, along / zoom)
      return { line, along, point, arms: armsAt(point, arm) }
    }),
  )
  const near = 2 * ARM * STRAY + APART
  type Place = (typeof every)[number]
  const close = (one: Place, other: Place) =>
    other.line !== one.line &&
    Math.abs(other.point.x - one.point.x) * zoom < near &&
    Math.abs(other.point.y - one.point.y) * zoom < near
  /**
   * How a chevron stands with no card in hand: whether it does, how near its arms come to one
   * that does, and whether that is sure.
   */
  type Standing = { gap: number; stands: boolean; sure: boolean }
  const resting = new Map<Place, Standing>()
  /**
   * How near, in pixels, the arms of the chevron `place` come to those of one that stands as if
   * no card were in hand on a line before it in the lines' order, and whether that is sure: no
   * measure it rests on within `SURE` of its bound, nor the standing of such a chevron.
   */
  function restingBefore(place: Place) {
    let gap = Number.POSITIVE_INFINITY
    let sure = true
    for (const other of every) {
      const apart =
        other.line.id < place.line.id && close(place, other)
          ? armsApart(place.arms, other.arms) * zoom
          : Number.POSITIVE_INFINITY
      if (apart > APART + SURE) continue
      const before = rests(other)
      if (!before.sure || (before.stands && apart >= APART - SURE)) sure = false
      if (before.stands) gap = Math.min(gap, apart)
    }
    return { gap, sure }
  }
  /**
   * Whether the chevron `place` stands as if no card were in hand: `CLEAR` from other lines and
   * `APART` from one that does on a line before it.
   */
  function rests(place: Place): Standing {
    const known = resting.get(place)
    if (known) return known
    const clear = clearance(place.line.id, place.point)
    const before =
      clear > CLEAR ? restingBefore(place) : { gap: Number.POSITIVE_INFINITY, sure: true }
    const told = {
      gap: before.gap,
      stands: clear > CLEAR && before.gap > APART,
      sure: before.sure && Math.abs(clear - CLEAR) > SURE,
    }
    resting.set(place, told)
    return told
  }
  /**
   * How near, in pixels, the arms of the chevron `place` would come to those of one that stands
   * on a line before it with no card in hand, or to those of one on a line of the chosen card;
   * and whether that is sure.
   */
  const beside = (place: Place) => {
    let { gap, sure } = rests(place)
    for (const other of every)
      if (other.line.own && close(place, other)) {
        const apart = armsApart(place.arms, other.arms) * zoom
        if (Math.abs(apart - APART) <= SURE) sure = false
        gap = Math.min(gap, apart)
      }
    return { gap, sure }
  }
  const places = every
    .filter(({ point }) => inView(view, point))
    .map((place) => ({ ...place, clear: clearance(place.line.id, place.point) }))
    .filter(({ clear }) => Math.abs(clear - CLEAR) > SURE)
    .map((place) => ({
      ...place,
      ...(place.clear > CLEAR && !place.line.own
        ? beside(place)
        : { gap: Number.POSITIVE_INFINITY, sure: true }),
    }))
    .filter(({ sure }) => sure)
  const strays = [
    ...lines.flatMap((line) => [
      ...(line.marks.length === 0 || line.paint === 'true,1.5px,none,non-scaling-stroke'
        ? []
        : [`${line.id} is painted ${line.paint}`]),
      ...line.marks.flatMap((mark, index) => [
        ...(mark.off <= 0.5 ? [] : [`${line.id} #${index} stands ${mark.off.toFixed(2)}px off`]),
        ...(mark.ahead > 2 ? [] : [`${line.id} #${index} points back`]),
        ...mark.arms.flatMap((arm) =>
          arm > ARM / STRAY - 0.3 && arm < ARM * STRAY + 0.3
            ? []
            : [`${line.id} #${index} has an arm ${arm.toFixed(2)}px`],
        ),
        ...(Array.from({ length: Math.floor(line.length / spacing) }, (_, place) =>
          Math.abs((place + 0.5) * spacing - mark.along),
        ).some((off) => off < 0.5)
          ? []
          : [`${line.id} #${index} stands ${mark.along.toFixed(1)}px along, off every place`]),
      ]),
    ]),
    ...places.flatMap(({ line, along, clear, gap }) => {
      const stands = line.marks.some((mark) => Math.abs(mark.along - along) < 0.5)
      const wanted = line.own || (clear > CLEAR && gap > APART)
      if (stands === wanted) return []
      if (!stands)
        return [`${line.id} at ${along.toFixed(0)}px, ${clear.toFixed(1)}px clear, has no chevron`]
      return clear > CLEAR
        ? [`${line.id} at ${along.toFixed(0)}px stands ${gap.toFixed(1)}px from another's chevron`]
        : [`${line.id} at ${along.toFixed(0)}px stands ${clear.toFixed(1)}px from another line`]
    }),
  ]
  return {
    chevrons: lines.reduce((sum, line) => sum + line.marks.length, 0) > 0,
    short: lines.some((line) => line.length < spacing - 1),
    spacing: spacing > SPACING / STRAY - 1 && spacing < SPACING * STRAY + 1,
    live: lines.filter((line) => line.live && line.marks.length > 0).length,
    crowded: places.some(({ line, clear }) => !line.own && clear < CLEAR),
    litCrowded: places.some(({ line, clear }) => line.lit && !line.own && clear < CLEAR),
    ownCrowded: places.some(({ line, clear }) => line.own && clear < CLEAR),
    givesWay: places.some(({ clear, gap }) => clear > CLEAR && gap < APART),
    strays,
  }
}

/**
 * Turn the wheel over the field's middle, out until the camera stands well past `under`, then to
 * and fro there, a step every two frames, so the camera never stands still long enough to rest;
 * after each step, the zoom, the chevrons and the dots drawn, how long the step took, and
 * whether the wheel had turned back. Asked `back`, once it has stood past `under` a while it
 * turns back in, out to well over `under`, and to and fro there too.
 */
const wheelAcross = (page: Page, under: number, back = false) =>
  page.evaluate(
    async ([ceiling, returns]) => {
      const pane = document.querySelector('.vue-flow__pane')
      const moved = document.querySelector('.vue-flow__transformationpane')
      if (!pane || !moved) throw new Error('the field is drawn')
      const box = pane.getBoundingClientRect()
      const zoomNow = () =>
        Number(/scale\(([-\d.e]+)\)/u.exec(moved.getAttribute('style') ?? '')?.[1])
      const samples: {
        back: boolean
        chevrons: number
        dots: number
        took: number
        zoom: number
      }[] = []
      /** Out toward `aim`, or `back` in toward it, then to and fro, until `count` steps stand across the ceiling. */
      const leg = async (back: boolean, aim: number, count: number) => {
        const toward = back ? -1 : 1
        let across = 0
        for (let step = 0; step < 60 && across < count; step += 1) {
          const started = performance.now()
          const toAndFro = step % 2 === 0 ? -20 : 20
          pane.dispatchEvent(
            new WheelEvent('wheel', {
              bubbles: true,
              cancelable: true,
              clientX: box.x + box.width / 2,
              clientY: box.y + box.height / 2,
              deltaY: Math.sign(zoomNow() - aim) === toward ? 60 * toward : toAndFro,
            }),
          )
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
          const zoom = zoomNow()
          if (zoom < ceiling !== back) across += 1
          samples.push({
            back,
            zoom,
            chevrons: document.querySelectorAll('.graph-flow path[data-chevrons]').length,
            dots: document.querySelectorAll('[data-flow-line]').length,
            took: performance.now() - started,
          })
        }
      }
      await leg(false, ceiling * 0.9, 12)
      if (returns) await leg(true, ceiling * 1.1, 6)
      return samples
    },
    [under, back] as const,
  )

/** Whether the field holds any chevron, and any line. */
const counted = (page: Page) =>
  page.locator('.graph-flow').evaluate((field) => ({
    chevrons: field.querySelectorAll('path[data-chevrons]').length > 0,
    lines: field.querySelectorAll('.vue-flow__edge').length > 0,
  }))

test('chevrons stand along every line, pointing its way, every 200 pixels on the screen close up and far out', async ({
  page,
}) => {
  const near = await openNearCard(page, space.read, space.linked.work_item_id, 0.65)
  expect(near).toBeGreaterThan(0.6)
  // Close up the live line, from the worked-on card, carries its chevrons too.
  await expect
    .poll(() => measured(page))
    .toMatchObject({
      chevrons: true,
      short: true,
      spacing: true,
      live: 1,
      strays: [],
    })
  // Far out, where a spacing set in the field's units would stand a third as far apart, and
  // lines run close enough that some places are crowded and stay bare.
  const far = await zoomOutUnder(page, near / 3)
  expect(far).toBeGreaterThan(WORK_FILL_ZOOM)
  await expect
    .poll(() => measured(page))
    .toMatchObject({
      chevrons: true,
      short: true,
      spacing: true,
      crowded: true,
      strays: [],
    })
})

test("the chosen card's own lines keep every chevron in a bundle, the rest of the chain it lights keeps to the rule", async ({
  page,
}) => {
  const chosen = space.linked.work_item_id
  const near = await openNearCard(page, space.read, chosen, 0.65)
  // Far enough out that lines run within reach of each other's chevrons.
  expect(await zoomOutUnder(page, near / 3)).toBeGreaterThan(WORK_FILL_ZOOM)
  await page.locator(`[data-walk-target="${chosen}"]`).focus()
  await expect(page.locator('.graph-flow .vue-flow__edge.lit').first()).toBeAttached()
  await expect
    .poll(() => measured(page, chosen))
    .toMatchObject({ chevrons: true, litCrowded: true, ownCrowded: true, strays: [] })
})

/** The card the most lines of the field are drawn to or from. */
const busiestCard = (page: Page) =>
  page.locator('.graph-flow').evaluate((field) => {
    const cards = new Set(
      [...field.querySelectorAll<HTMLElement>('[data-walk-target]')].map(
        (card) => card.dataset.walkTarget,
      ),
    )
    const reached = new Map<string, number>()
    for (const edge of field.querySelectorAll('.vue-flow__edge')) {
      const ends = /^Edge from (\S+) to (\S+)$/u.exec(edge.getAttribute('aria-label') ?? '')
      for (const end of ends?.slice(1) ?? [])
        if (cards.has(end)) reached.set(end, (reached.get(end) ?? 0) + 1)
    }
    return [...reached].sort((one, other) => other[1] - one[1])[0]?.[0] ?? ''
  })

test("where a bundle's lines run a little over 10 pixels apart, a chevron gives way to the one beside it on a line that comes first", async ({
  page,
}) => {
  await openBroadField(page, 1500, 900, space.read)
  const lines = page.locator('.graph-flow .vue-flow__edge')
  const open = await lines.count()
  await page.locator('.graph [role="radio"]', { hasText: 'All' }).first().click()
  await expect.poll(() => lines.count()).toBeGreaterThan(open)
  await fitWhole(page)
  // A bundle's lines stand 12 units apart: 11 pixels here, clear of each other's chevrons by
  // the 10-pixel rule, though two chevrons side by side would all but touch.
  const card = page.locator(`[data-walk-target="${await busiestCard(page)}"]`)
  expect(await nearerOn(page, card, 0.9)).toBeLessThan(1)
  await expect
    .poll(() => measured(page))
    .toMatchObject({ chevrons: true, spacing: true, givesWay: true, strays: [] })
})

test('a wheel crossing out past the zoom at which a block fills takes every mark off at once, before the camera rests', async ({
  page,
}) => {
  const near = await openNearCard(page, space.read, space.linked.work_item_id, 0.65)
  expect(await zoomOutUnder(page, near / 3)).toBeGreaterThan(WORK_FILL_ZOOM)
  await expect.poll(() => counted(page)).toEqual({ chevrons: true, lines: true })
  const samples = await wheelAcross(page, WORK_FILL_ZOOM)
  const over = samples.filter(({ zoom }) => zoom >= WORK_FILL_ZOOM)
  const past = samples.filter(({ zoom }) => zoom < WORK_FILL_ZOOM)
  // The camera never stood still for the 0.2s it rests after, and the marks were there to go.
  expect(Math.max(...samples.map(({ took }) => took))).toBeLessThan(150)
  expect(past).toHaveLength(12)
  expect(over.some(({ chevrons }) => chevrons > 0)).toBe(true)
  expect(over.some(({ dots }) => dots > 0)).toBe(true)
  expect(past.filter(({ chevrons, dots }) => chevrons + dots > 0)).toEqual([])
})

test('a wheel turned back in before the camera rests brings no mark back until it rests', async ({
  page,
}) => {
  const near = await openNearCard(page, space.read, space.linked.work_item_id, 0.65)
  expect(await zoomOutUnder(page, near / 3)).toBeGreaterThan(WORK_FILL_ZOOM)
  await expect.poll(() => counted(page)).toEqual({ chevrons: true, lines: true })
  const samples = await wheelAcross(page, WORK_FILL_ZOOM, true)
  const over = samples.filter(({ back, zoom }) => back && zoom >= WORK_FILL_ZOOM)
  // Still turning, so the camera never rested nearer in: the last rest's marks would stand
  // there at its size and place.
  expect(Math.max(...samples.map(({ took }) => took))).toBeLessThan(150)
  expect(samples.filter(({ back, zoom }) => !back && zoom < WORK_FILL_ZOOM)).toHaveLength(12)
  expect(over).toHaveLength(6)
  expect(over.filter(({ chevrons, dots }) => chevrons + dots > 0)).toEqual([])
  // Once it rests there, they come back.
  await expect.poll(() => counted(page)).toEqual({ chevrons: true, lines: true })
})

test('out past the zoom at which a block fills, no line carries a chevron', async ({ page }) => {
  await openNearCard(page, space.read, space.linked.work_item_id, 0.65)
  await expect.poll(() => counted(page)).toEqual({ chevrons: true, lines: true })
  await fitWhole(page)
  expect(await settledZoom(page)).toBeLessThan(WORK_FILL_ZOOM)
  await expect.poll(() => counted(page)).toEqual({ chevrons: false, lines: true })
})
