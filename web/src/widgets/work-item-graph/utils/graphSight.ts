/**
 * The part of the field in sight, in the field's units, from where the camera stands
 * (`sightOf`), and whether a line or a point of the field stands there. What the field draws
 * only where it is seen, the dots of work going on and the chevrons along a line, reads it as
 * the camera last came to rest (`useGraphCameraRest`).
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

import type { RouteTurn } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

/**
 * The part of the field in sight with the camera at `viewport` over a view `view` pixels in
 * size; null before the view has a size.
 */
export function sightOf(
  viewport: { x: number; y: number; zoom: number },
  view: { height: number; width: number },
): Box | null {
  if (![viewport.zoom, view.width, view.height].every((size) => size > 0)) return null
  return {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: view.width / viewport.zoom,
    height: view.height / viewport.zoom,
  }
}

/** `sight` grown by its own size on every side: all a pan of up to a view's width or height brings in. */
export function widened(sight: Box | null): Box | null {
  return (
    sight && {
      x: sight.x - sight.width,
      y: sight.y - sight.height,
      width: sight.width * 3,
      height: sight.height * 3,
    }
  )
}

/** Whether the route `points` crosses `sight`, by its bounds; every route does where there is none. */
export function inSight(points: readonly ElkPoint[], sight: Box | null): boolean {
  if (!sight || points.length === 0) return sight === null
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  return (
    Math.max(...xs) >= sight.x &&
    Math.min(...xs) <= sight.x + sight.width &&
    Math.max(...ys) >= sight.y &&
    Math.min(...ys) <= sight.y + sight.height
  )
}

/**
 * The stretches of the route of `turns` in `sight`, each as how far along the route it begins
 * and ends, in order; the whole route where there is no sight. A route's bounds can cross the
 * sight where no stretch of it does: a line bent round it.
 */
export function stretchesInSight(
  turns: readonly RouteTurn[],
  sight: Box | null,
): [number, number][] {
  const end = turns.at(-1)
  if (!end || turns.length < 2) return []
  if (!sight) return [[0, end.at]]
  const stretches: [number, number][] = []
  for (const [index, to] of turns.entries()) {
    const from = turns[index - 1]
    const shares = from ? clipped(from, to, sight) : null
    if (!from || !shares) continue
    const begins = from.at + (to.at - from.at) * shares[0]
    const ends = from.at + (to.at - from.at) * shares[1]
    const before = stretches.at(-1)
    if (before && before[1] >= begins) before[1] = ends
    else stretches.push([begins, ends])
  }
  return stretches
}

/**
 * The share of the straight run from `from` to `to` inside `box`, as where it enters and where
 * it leaves, 0 to 1; null where none of it is (Liang and Barsky's clipping).
 */
function clipped(from: ElkPoint, to: ElkPoint, box: Box): [number, number] | null {
  const dx = to.x - from.x
  const dy = to.y - from.y
  let enters = 0
  let leaves = 1
  const sides: [number, number][] = [
    [-dx, from.x - box.x],
    [dx, box.x + box.width - from.x],
    [-dy, from.y - box.y],
    [dy, box.y + box.height - from.y],
  ]
  for (const [toward, room] of sides) {
    if (toward === 0 && room < 0) return null
    if (toward < 0) enters = Math.max(enters, room / toward)
    if (toward > 0) leaves = Math.min(leaves, room / toward)
  }
  return enters <= leaves ? [enters, leaves] : null
}

/** Whether `point` stands in `sight`; every point does where there is none. */
export function holds(sight: Box | null, point: { x: number; y: number }): boolean {
  return (
    !sight ||
    (point.x >= sight.x &&
      point.x <= sight.x + sight.width &&
      point.y >= sight.y &&
      point.y <= sight.y + sight.height)
  )
}
