/**
 * The part of the field in sight, in the field's units, from where the camera stands
 * (`sightOf`), and whether a line or a point of the field stands there. What the field draws
 * only where it is seen, the dots of work going on and the chevrons along a line, reads it as
 * the camera last came to rest (`useGraphCameraRest`).
 */
import { pointToRendererPoint } from '@vue-flow/core'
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
    ...pointToRendererPoint({ x: 0, y: 0 }, viewport),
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
  const rect = {
    left: sight.x,
    top: sight.y,
    right: sight.x + sight.width,
    bottom: sight.y + sight.height,
  }
  const stretches: [number, number][] = []
  for (const [index, to] of turns.entries()) {
    const from = turns[index - 1]
    const shares = from ? clipSegment(from, to, rect) : null
    if (!from || !shares) continue
    const begins = from.at + (to.at - from.at) * shares.enters
    const ends = from.at + (to.at - from.at) * shares.leaves
    const before = stretches.at(-1)
    if (before && before[1] >= begins) before[1] = ends
    else stretches.push([begins, ends])
  }
  return stretches
}

/** The edge of the field a label stands on. */
export type EdgeSide = 'bottom' | 'left' | 'right' | 'top'

interface Rect {
  bottom: number
  left: number
  right: number
  top: number
}

/** The sides a run can leave through, in the order `clipSegment` reads them. */
const SIDES: readonly EdgeSide[] = ['left', 'right', 'top', 'bottom']

/**
 * Where the run from `start` to `end` enters and leaves `rect`, and through which side; the
 * side is null when the run ends inside. Null when no part of the run is inside (Liang–Barsky).
 */
export function clipSegment(
  start: ElkPoint,
  end: ElkPoint,
  rect: Rect,
): { enters: number; leaves: number; side: EdgeSide | null } | null {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const towards = [-dx, dx, -dy, dy]
  const room = [
    start.x - rect.left,
    rect.right - start.x,
    start.y - rect.top,
    rect.bottom - start.y,
  ]
  let enters = 0
  let leaves = 1
  let side: EdgeSide | null = null
  for (const [index, step] of towards.entries()) {
    if (step === 0) {
      if (room[index] < 0) return null
      continue
    }
    const along = room[index] / step
    if (step < 0) enters = Math.max(enters, along)
    else if (along < leaves) {
      leaves = along
      side = SIDES[index]
    }
  }
  return enters <= leaves ? { enters, leaves, side } : null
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
