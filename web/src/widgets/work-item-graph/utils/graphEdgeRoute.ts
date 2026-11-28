/**
 * How a line's route becomes what the field draws.
 *
 * A route is the layout's polyline, straight runs only. A context line is dashed, and
 * the browser's rasteriser dashes a polyline along its whole length, out of sight too,
 * on every frame the camera moves: a large space's lines ran to millions of dashes a
 * frame. A straight two-point line is dashed only where it is in sight, so a dashed
 * line is drawn as its straight runs, each starting its dash where the run before it
 * left off. Far out, where a dash and its gap together are under a pixel, there is no
 * dash to see and none is drawn.
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

/** A context line's dash, and the gap after it, in the field's units. */
export const ROUTE_DASH = 4

/** Below this zoom a dash and its gap together are under a pixel on the screen. */
export const DASH_UNSEEN_ZOOM = 1 / (2 * ROUTE_DASH)

/** The route as one path, as a solid line and a line's arrow, length and hit area take it. */
export function routePath(points: readonly ElkPoint[]): string {
  return points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
}

/** One straight run of a route, and how far along the route it starts. */
export interface RouteRun {
  d: string
  from: number
}

/** The route's straight runs, in order, a run of no length left out. */
export function routeRuns(points: readonly ElkPoint[]): RouteRun[] {
  const runs: RouteRun[] = []
  let from = 0
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]
    const end = points[index]
    if (!start || !end) continue
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    if (length === 0) continue
    runs.push({ d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`, from })
    from += length
  }
  return runs
}
