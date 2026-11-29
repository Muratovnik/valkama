/**
 * How a line's route becomes what the field draws.
 *
 * A route is the layout's polyline, straight runs only. A context line is dashed, and
 * the browser's rasteriser dashes a polyline along its whole length, out of sight too,
 * on every frame the camera moves: a large space's lines ran to millions of dashes a
 * frame. A straight two-point line is dashed only where it is in sight, so a dashed
 * line is drawn as its straight runs, each starting its dash where the run before it
 * left off. Far out, where that dash and its gap together are under a pixel, the dash
 * grows instead to stay a few pixels on the screen (`farDashAt`), and so long a dash
 * costs little on the whole route. It grows as the camera comes to rest, not in the
 * frames it moves (`movingFarDash`).
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

/** A context line's dash, and the gap after it, in the field's units. */
export const ROUTE_DASH = 4

/** Below this zoom a dash and its gap together are under a pixel on the screen. */
const DASH_UNSEEN_ZOOM = 1 / (2 * ROUTE_DASH)

/** Far out, a dash is at least this many pixels on the screen, and under twice as many. */
const FAR_DASH_PIXELS = 2

/**
 * The dash a context line takes at `zoom`, in the field's units, where its own dash
 * and gap are under a pixel (`DASH_UNSEEN_ZOOM`): `ROUTE_DASH` doubled until it is
 * `FAR_DASH_PIXELS` to twice that on the screen, so it changes only at each halving
 * of the zoom. Nearer in, none.
 */
export function farDashAt(zoom: number): number | undefined {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom >= DASH_UNSEEN_ZOOM) return undefined
  let dash = ROUTE_DASH
  while (dash * zoom < FAR_DASH_PIXELS) dash *= 2
  return dash
}

/**
 * The far dash at `zoom` while the camera moves, given the zoom it last came to rest at and
 * the dash it drew a moment ago (`last`). Past `DASH_UNSEEN_ZOOM` and back the dash comes and
 * goes at once: a run's own dash out there is the cost the far dash removes. Out there it
 * keeps the dash of the zoom it rested at, or the one it took on its way out, and takes the
 * new one only once it rests: a dash that changed in a moving frame restyled every context
 * line in it, a frame of its own on a large space.
 */
export function movingFarDash(
  zoom: number,
  restingZoom: number,
  last: number | undefined,
): number | undefined {
  const now = farDashAt(zoom)
  return now === undefined || last === undefined ? now : (farDashAt(restingZoom) ?? last)
}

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
