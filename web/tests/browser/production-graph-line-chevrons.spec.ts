/**
 * Every line says which way it runs without moving, as the built app draws it (`GraphEdge`): a
 * chevron stands on it every 200 pixels on the screen, half a spacing on from its source, its
 * point on the line and farther along it than its arms, which reach 5 pixels back and 5
 * across — each within an eighth of a halving either way, as the live marks keep their size —
 * drawn 1.5 pixels wide and solid in the line's own stroke. A line under 200 pixels on the
 * screen carries none. Close up and far out alike.
 *
 * Served the broad synthetic space with one card worked on (`blockLiveSpace`), so a live line
 * is among those measured, the camera wheeled in over that card from the whole field.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openNearCard, settledZoom, zoomOutUnder } from './graphFieldCamera.ts'
import { blockLiveSpace } from './served/graphs.ts'
import { test } from './test.ts'

const space = blockLiveSpace()
/** How far apart a line's chevrons stand on the screen, in pixels. */
const SPACING = 200
/** How far a chevron's arm reaches from its point on the screen: 5 back and 5 across. */
const ARM = 5 * Math.SQRT2
/** How far a size on the screen may stray: it follows the zoom in quarters of a halving. */
const STRAY = 2 ** (1 / 8)

interface Point {
  x: number
  y: number
}

/** Each line as drawn: its route's path, its chevrons' path and how each is painted. */
const drawnLines = (page: Page) =>
  page.locator('.graph-flow').evaluate((field) =>
    [...field.querySelectorAll<SVGElement>('.vue-flow__edge')].map((edge) => {
      const route = edge.querySelector('path.vue-flow__edge-path')
      const chevrons = edge.querySelector('path[data-chevrons]')
      const painted = chevrons ? getComputedStyle(chevrons) : null
      return {
        id: edge.dataset.id ?? '',
        live: edge.classList.contains('live'),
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
  )

/** The points of a path, in the field's units. */
const pointsOf = (path: string): Point[] =>
  [...path.matchAll(/[ML] (\S+) (\S+)/gu)].map((found) => ({
    x: Number(found[1]),
    y: Number(found[2]),
  }))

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

/** The point on the route nearest `point`: how far off it stands and how far along the route that is. */
function nearestOn(route: readonly Point[], point: Point) {
  let best = { off: Number.POSITIVE_INFINITY, along: 0 }
  let walked = 0
  for (const [index, to] of route.entries()) {
    const from = route[index - 1] ?? to
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    const reach =
      ((point.x - from.x) * (to.x - from.x) + (point.y - from.y) * (to.y - from.y)) /
      Math.max(length ** 2, Number.MIN_VALUE)
    const share = Math.min(1, Math.max(0, reach))
    const off = Math.hypot(
      from.x + (to.x - from.x) * share - point.x,
      from.y + (to.y - from.y) * share - point.y,
    )
    best = off < best.off ? { off, along: walked + length * share } : best
    walked += length
  }
  return { ...best, length: walked }
}

/** Each line's chevrons on the screen at `zoom`: where each stands along its line and off it. */
function placedOn(line: { chevrons: string; route: string }, zoom: number) {
  const route = pointsOf(line.route)
  return {
    length: nearestOn(route, route[0] ?? { x: 0, y: 0 }).length * zoom,
    marks: chevronsOf(line.chevrons).map(({ tip, ends }) => {
      const point = nearestOn(route, tip)
      const [a = tip, b = tip] = ends
      const back = nearestOn(route, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
      return {
        along: point.along * zoom,
        off: point.off * zoom,
        ahead: (point.along - back.along) * zoom,
        arms: ends.map((end) => Math.hypot(end.x - tip.x, end.y - tip.y) * zoom),
      }
    }),
  }
}

/** The middle one of `values`. */
const middleOf = (values: readonly number[]) =>
  [...values].sort((one, other) => one - other)[Math.floor(values.length / 2)] ?? 0

/**
 * The chevrons on the field at the camera's zoom, and those off the rule: a point off its line,
 * pointing back, an arm off its size, a spacing off the rule or a chevron off its half spacing,
 * a stroke not the line's, and a line too short that carries any.
 */
async function measured(page: Page) {
  const zoom = await settledZoom(page)
  const drawn = await drawnLines(page)
  const lines = drawn.map((line) => ({ ...line, ...placedOn(line, zoom) }))
  const gaps = lines.flatMap((line) =>
    line.marks.slice(1).map((mark, index) => mark.along - (line.marks[index]?.along ?? 0)),
  )
  // Every line takes one spacing at a zoom: its middle gap, which the rule bounds below.
  const spacing = middleOf(gaps)
  const strays = lines.flatMap((line) => [
    ...(line.marks.length > 0 && line.length < SPACING / STRAY - 1
      ? [`${line.id}, ${line.length.toFixed(0)}px long, carries ${line.marks.length}`]
      : []),
    ...(line.marks.length === 0 || line.paint === 'true,1.5px,none,non-scaling-stroke'
      ? []
      : [`${line.id} is painted ${line.paint}`]),
    ...line.marks.flatMap((mark, index) => {
      const half = mark.along / spacing - 0.5
      const gap = mark.along - (line.marks[index - 1]?.along ?? mark.along - spacing)
      return [
        ...(mark.off <= 0.5 ? [] : [`${line.id} #${index} stands ${mark.off.toFixed(2)}px off`]),
        ...(mark.ahead > 2 ? [] : [`${line.id} #${index} points back`]),
        ...mark.arms.flatMap((arm) =>
          arm > ARM / STRAY - 0.3 && arm < ARM * STRAY + 0.3
            ? []
            : [`${line.id} #${index} has an arm ${arm.toFixed(2)}px`],
        ),
        ...(Math.abs(half - Math.round(half)) < 0.02
          ? []
          : [`${line.id} #${index} stands ${mark.along.toFixed(1)}px along`]),
        ...(Math.abs(gap - spacing) < 0.5
          ? []
          : [`${line.id} #${index} stands ${gap.toFixed(1)}px past the one before`]),
      ]
    }),
  ])
  return {
    chevrons: lines.reduce((sum, line) => sum + line.marks.length, 0) > 0,
    short: lines.some((line) => line.length < SPACING / STRAY - 1),
    spacing: spacing > SPACING / STRAY - 1 && spacing < SPACING * STRAY + 1,
    live: lines.filter((line) => line.live && line.marks.length > 0).length,
    strays,
  }
}

test('chevrons stand along every line, pointing its way, every 200 pixels on the screen close up and far out', async ({
  page,
}) => {
  const near = await openNearCard(page, space.read, space.linked.work_item_id, 0.65)
  expect(near).toBeGreaterThan(0.6)
  // Close up the live line, from the worked-on card, carries its chevrons too.
  await expect
    .poll(() => measured(page))
    .toEqual({ chevrons: true, short: true, spacing: true, live: 1, strays: [] })
  // Far out, where a spacing set in the field's units would stand a third as far apart.
  const far = await zoomOutUnder(page, near / 3)
  expect(far).toBeGreaterThan(0.1)
  await expect
    .poll(() => measured(page))
    .toEqual({ chevrons: true, short: true, spacing: true, live: expect.any(Number), strays: [] })
})
