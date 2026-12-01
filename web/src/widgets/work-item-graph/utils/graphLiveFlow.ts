/**
 * Work going on, running along a live line: how many dots a line's route carries
 * (`flowCountOf`), how they travel it from the line's source to its target, the way its arrow
 * points (`flowRunOf`), and where they stand when the reader asks for less motion
 * (`flowStillOf`).
 *
 * Everything a reader sees is set on the screen, not in the field's units: a dot is
 * `FLOW_DOT` pixels across, travels `FLOW_SPEED` pixels a second and follows the one before
 * it `FLOW_SPACING` pixels behind, close up and far out alike. A speed set in the field's units
 * crept a few pixels a second far out, and that is why the comets that ran along lines before
 * were taken off. The speed is about half a dot's pass a second, near the speed at which an
 * animated line showed its direction best in a study of edge direction (Holten et al., 2011),
 * and slow enough that a line beside it is still read.
 *
 * A dot moves only by its `transform` and fades in and out by its `opacity`, which the browser
 * runs on its compositor: a dash's offset or a point moved along a path is worked out again on
 * the page's thread at every frame, as the comets were.
 *
 * Each line starts its dots a share of a pass into their run of its own (`phaseOf`), so the
 * dots of the lines meeting at one card do not leave it together.
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

/** How fast a dot travels on the screen, in pixels a second. */
const FLOW_SPEED = 40

/** How far apart a line's dots run on the screen, in pixels: one passes a point every two seconds. */
const FLOW_SPACING = 80

/** How wide a dot is on the screen, in pixels. */
export const FLOW_DOT = 6

/** How much wider a dot stands with the ring of the field's ground that parts it from its line. */
export const FLOW_RINGED = 1.5

/** The fewest pixels a route measures on the screen for a dot to run along it: shorter, one would only flicker. */
const FLOW_SHORTEST = 16

/** The most dots one line carries, however long it is on the screen. */
const FLOW_MOST = 12

/**
 * The most dots the lines in sight carry together, past which each carries fewer, one at
 * least. Every dot is a layer of its own the page composes at each frame the camera moves:
 * 156 of them, on the whole space read close up, cost a wheel's zoom a quarter of the page's
 * work again.
 */
const FLOW_BUDGET = 48

/** How far a dot fades in from the line's start, and out before its end, in pixels on the screen. */
const FLOW_FADE = 8

/** How one line's dots run: the same pass for each, started at its own share into it. */
export interface FlowRun {
  /** How far into its pass each dot starts, as a negative delay in milliseconds, one per dot. */
  delays: number[]
  /** How long one pass takes, in milliseconds. */
  duration: number
  /** One pass along the route: where the dot's centre stands, in the field's units, and how much it shows. */
  keyframes: Keyframe[]
}

/** A number written short enough for a style, to a tenth of a unit. */
const short = (value: number) => Math.round(value * 10) / 10

/** Where a dot's centre stands, as the style that moves it there. */
const place = (x: number, y: number) => `translate(${short(x)}px, ${short(y)}px)`

interface Turn {
  at: number
  x: number
  y: number
}

/** The route's turns with how far along it each stands, a turn that adds no length left out. */
function along(points: readonly ElkPoint[]) {
  const turns: Turn[] = []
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

/**
 * The route as the screen shows it when a pixel there is `scale` of the field's units, and
 * how many dots it carries: one every `FLOW_SPACING` pixels, at least one and at most
 * `FLOW_MOST`; null where the route is under `FLOW_SHORTEST` pixels on the screen.
 */
function onScreen(points: readonly ElkPoint[], scale: number) {
  if (!Number.isFinite(scale) || scale <= 0) return null
  const { turns, length } = along(points)
  const pixels = length / scale
  if (turns.length < 2 || pixels < FLOW_SHORTEST) return null
  const count = Math.max(1, Math.min(FLOW_MOST, Math.floor(pixels / FLOW_SPACING)))
  return { turns, length, pixels, count }
}

/**
 * How many dots each of the routes carries when a pixel on the screen is `scale` of the field's
 * units: as many as its length takes, or, where together they would pass `FLOW_BUDGET`, each
 * its share of the budget by its length, one at least.
 */
export function flowCountsOf(routes: readonly (readonly ElkPoint[])[], scale: number): number[] {
  const counts = routes.map((points) => onScreen(points, scale)?.count ?? 0)
  const total = counts.reduce((sum, count) => sum + count, 0)
  const shared = (count: number) =>
    count > 0 ? Math.max(1, Math.floor((count * FLOW_BUDGET) / total)) : 0
  return total <= FLOW_BUDGET ? counts : counts.map((count) => shared(count))
}

/** How many dots a route long enough for `wanted` carries when it is given `given`: no more than it takes. */
const carried = (wanted: number, given: number) => Math.max(1, Math.min(wanted, given))

/**
 * How the dots run along the route `points` when a pixel on the screen is `scale` of the
 * field's units, started `phase` (0 to 1) of a pass in, `given` of them where the budget gives
 * it fewer than its length takes; null where it carries none. Each dot's pass is the whole
 * line, so on a line long enough for more than one, a dot leaves its end as the next one behind
 * it arrives a spacing or more short of it. A line shorter than a spacing carries one dot,
 * which runs it at the same speed and then stays hidden for the rest of a spacing's time, so a
 * short line passes a dot as often as a long one.
 */
export function flowRunOf(
  points: readonly ElkPoint[],
  scale: number,
  phase: number,
  given = Number.POSITIVE_INFINITY,
): FlowRun | null {
  const route = onScreen(points, scale)
  if (!route) return null
  const { turns, length, pixels } = route
  const count = carried(route.count, given)
  const pass = Math.max(pixels, FLOW_SPACING)
  const travel = pixels / pass
  const fade = Math.min(FLOW_FADE / pixels, 0.25) * travel
  const frames = new Map<number, Keyframe>()
  const at = (offset: number, frame: Keyframe) =>
    frames.set(offset, { ...frames.get(offset), ...frame, offset })
  for (const turn of turns) at((turn.at / length) * travel, { transform: place(turn.x, turn.y) })
  const end = turns.at(-1)
  if (end && travel < 1) at(1, { transform: place(end.x, end.y) })
  at(0, { opacity: 0 })
  at(fade, { opacity: 1 })
  at(travel - fade, { opacity: 1 })
  at(travel, { opacity: 0 })
  if (travel < 1) at(1, { opacity: 0 })
  const keyframes = [...frames.values()].sort(
    (left, right) => (left.offset ?? 0) - (right.offset ?? 0),
  )
  const duration = (pass / FLOW_SPEED) * 1000
  const share = ((phase % 1) + 1) % 1
  const delays = Array.from(
    { length: count },
    (_, dot) => -(((dot / count + share) % 1) * duration),
  )
  return { keyframes, duration, delays }
}

/** The point `reach` along the route's turns, from its first; no two turns stand at one length. */
function pointAt(turns: readonly Turn[], reach: number) {
  const index = Math.max(
    1,
    turns.findIndex((turn) => turn.at >= reach),
  )
  const from = turns[index - 1]
  const to = turns[index]
  if (!from || !to) return []
  const share = (reach - from.at) / (to.at - from.at)
  return [place(from.x + (to.x - from.x) * share, from.y + (to.y - from.y) * share)]
}

/**
 * Where the dots of the route `points` stand when none may move: as many as would run along
 * it, `given` where the budget gives it fewer, each in the middle of its share of the line, as
 * the style that puts its centre there.
 */
export function flowStillOf(
  points: readonly ElkPoint[],
  scale: number,
  given = Number.POSITIVE_INFINITY,
): string[] {
  const route = onScreen(points, scale)
  if (!route) return []
  const { turns, length } = route
  const count = carried(route.count, given)
  return Array.from({ length: count }, (_, dot) =>
    pointAt(turns, ((dot + 0.5) / count) * length),
  ).flat()
}

/** A part of the field, in its units. */
export interface FieldPart {
  height: number
  width: number
  x: number
  y: number
}

/**
 * The part of the field in sight with the camera at `viewport` over a view `view` pixels in
 * size; null before the view has a size.
 */
export function sightOf(
  viewport: { x: number; y: number; zoom: number },
  view: { height: number; width: number },
): FieldPart | null {
  if (![viewport.zoom, view.width, view.height].every((size) => size > 0)) return null
  return {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: view.width / viewport.zoom,
    height: view.height / viewport.zoom,
  }
}

/** Whether the route `points` crosses `sight`, by its bounds; every route does where there is none. */
export function inSight(points: readonly ElkPoint[], sight: FieldPart | null): boolean {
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

/** A line's own share of a pass, 0 to 1, the same for the same line at every drawing. */
export function phaseOf(id: string): number {
  let hash = 2_166_136_261
  for (const unit of id) {
    hash ^= unit.codePointAt(0) ?? 0
    hash = Math.imul(hash, 16_777_619)
  }
  return (hash >>> 0) / 2 ** 32
}
