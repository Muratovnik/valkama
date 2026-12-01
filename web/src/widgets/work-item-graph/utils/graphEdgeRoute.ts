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
 * costs little on the whole route. It grows by fours, so it changes at every other
 * halving of the zoom: each change restyles every context line in its frame.
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

/** A context line's dash, and the gap after it, in the field's units. */
export const ROUTE_DASH = 4

/** Below this zoom a dash and its gap together are under a pixel on the screen. */
const DASH_UNSEEN_ZOOM = 1 / (2 * ROUTE_DASH)

/** Far out, a dash is at least this many pixels on the screen, and under `FAR_DASH_STEP` times as many. */
const FAR_DASH_PIXELS = 2

/** How many times longer a far dash grows at each step. */
const FAR_DASH_STEP = 4

/**
 * The dash a context line takes at `zoom`, in the field's units, where its own dash
 * and gap are under a pixel (`DASH_UNSEEN_ZOOM`): `ROUTE_DASH` taken `FAR_DASH_STEP`
 * times until it is `FAR_DASH_PIXELS` to `FAR_DASH_STEP` times that on the screen, so
 * it changes only at each quartering of the zoom. Nearer in, none.
 */
export function farDashAt(zoom: number): number | undefined {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom >= DASH_UNSEEN_ZOOM) return undefined
  let dash = ROUTE_DASH
  while (dash * zoom < FAR_DASH_PIXELS) dash *= FAR_DASH_STEP
  return dash
}

/** A length written short enough for a path or a style, to a tenth of a unit. */
export const tenth = (value: number) => Math.round(value * 10) / 10

/** A turn of a route, and how far along the route it stands. */
export interface RouteTurn {
  at: number
  x: number
  y: number
}

/** The route's turns with how far along it each stands, a turn that adds no length left out, and its length. */
export function routeTurns(points: readonly ElkPoint[]): { length: number; turns: RouteTurn[] } {
  const turns: RouteTurn[] = []
  let at = 0
  for (const [index, point] of points.entries()) {
    const before = points[index - 1]
    if (before) {
      const step = Math.hypot(point.x - before.x, point.y - before.y)
      if (step === 0) continue
      at += step
    }
    turns.push({ at, x: point.x, y: point.y })
  }
  return { turns, length: at }
}

/** Where a route stands, and the way it runs there as a step of one unit. */
export interface RoutePlace {
  dx: number
  dy: number
  x: number
  y: number
}

/** Where the route of `turns` stands `reach` along it from its first turn; null on a route of fewer than two. */
export function routeAt(turns: readonly RouteTurn[], reach: number): RoutePlace | null {
  const index = Math.max(
    1,
    turns.findIndex((turn) => turn.at >= reach),
  )
  const from = turns[index - 1]
  const to = turns[index]
  if (!from || !to) return null
  const run = to.at - from.at
  const share = (reach - from.at) / run
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
    dx: (to.x - from.x) / run,
    dy: (to.y - from.y) / run,
  }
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
