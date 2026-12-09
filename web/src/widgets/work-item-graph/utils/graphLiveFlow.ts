/**
 * Work going on, running along a live line: which stretches of a route carry a dot
 * (`flowCellsOf`), how the dot of each runs it from the line's source toward its target, the way
 * its arrow points (`flowRunOf`), and where they stand when the reader asks for less motion
 * (`flowStillOf`).
 *
 * A line's dots stand on a lattice laid along its route from its source: a cell every
 * `FLOW_SPACING` pixels on the screen, each with a dot that runs its cell and starts over as the
 * dot behind it reaches the cell's start, so the line's dots, run together, flow without a seam.
 * Only the cells in sight and one beside them on each side carry a dot: a dot spread over a
 * whole line left a line thousands of pixels long with a dot in sight now and then, and a
 * line's dots out of sight cost the page as much as those in it. A pan keeps the dots of cells
 * still in sight where they run, and gives the cells it brings in theirs, in step with them.
 *
 * Everything a reader sees is set on the screen, not in the field's units: a dot is `FLOW_DOT`
 * pixels across, travels `FLOW_SPEED` pixels a second and runs `FLOW_SPACING` pixels behind
 * the one before it, close up and far out alike. A speed set in the field's units crept a few
 * pixels a second far out, and that is why the comets that ran along lines before were taken
 * off. The speed is about half a dot's pass a second, near the speed at which an animated line
 * showed its direction best in a study of edge direction (Holten et al., 2011), and slow enough
 * that a line beside it is still read.
 *
 * A dot moves only by its `transform` and fades in and out by its `opacity`, which the browser
 * runs on its compositor: a dash's offset or a point moved along a path is worked out again on
 * the page's thread at every frame, as the comets were.
 *
 * Each line starts its lattice's run a share of a pass in of its own (`phaseOf`), so the dots of
 * the lines meeting at one card do not leave it together.
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

import { routeAt, routeTurns, tenth } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'
import { stretchesInSight } from '@/widgets/work-item-graph/utils/graphSight.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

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

/**
 * The most dots the lines in sight carry together, past which every line's dots run a whole
 * number of spacings apart (`flowStrideOf`). Every dot is a layer of its own the page composes
 * at each frame the camera moves: 156 of them, on the whole space read close up, cost a
 * wheel's zoom a quarter of the page's work again.
 */
const FLOW_BUDGET = 48

/** The widest stride the budget takes the dots to, in spacings. */
const FLOW_STRIDE_MOST = 64

/** How far a dot fades in from the line's start, and out before its end, in pixels on the screen. */
const FLOW_FADE = 8

/** How the dot of one cell runs: its pass along the cell, the same length of time for every cell. */
export interface FlowRun {
  /** How long one pass takes, in milliseconds. */
  duration: number
  /** One pass along the cell: where the dot's centre stands, in the field's units, and how much it shows. */
  keyframes: Keyframe[]
}

/** Where a dot's centre stands, as the style that moves it there. */
const place = (x: number, y: number) => `translate(${tenth(x)}px, ${tenth(y)}px)`

/**
 * The route as the lattice takes it when a pixel on the screen is `scale` of the field's units
 * and the dots run `stride` spacings apart: its turns, its length and a cell's length, in the
 * field's units; null where the route is under `FLOW_SHORTEST` pixels on the screen.
 */
function latticeOf(points: readonly ElkPoint[], scale: number, stride: number) {
  if (!Number.isFinite(scale) || scale <= 0 || stride < 1) return null
  const { turns, length } = routeTurns(points)
  return turns.length < 2 || length / scale < FLOW_SHORTEST
    ? null
    : { turns, length, cell: FLOW_SPACING * stride * scale }
}

/**
 * The cells of the route `points` that carry a dot, by their number from the source: those a
 * stretch of the route in `sight` crosses, and one beside each such run of cells on either
 * side, so a dot comes into sight running and leaves it so. Every cell where there is no sight.
 */
export function flowCellsOf(
  points: readonly ElkPoint[],
  scale: number,
  stride: number,
  sight: Box | null,
): number[] {
  const lattice = latticeOf(points, scale, stride)
  if (!lattice) return []
  const last = Math.ceil(lattice.length / lattice.cell) - 1
  const cells = new Set<number>()
  for (const [start, end] of stretchesInSight(lattice.turns, sight)) {
    const first = Math.max(0, Math.floor(start / lattice.cell) - 1)
    const final = Math.min(last, Math.floor(end / lattice.cell) + 1)
    for (let cell = first; cell <= final; cell += 1) cells.add(cell)
  }
  return [...cells].sort((left, right) => left - right)
}

/**
 * How many spacings apart the dots in sight run, as `count` says how many dots each stride puts
 * there: one, or the fewest that keep them within `FLOW_BUDGET`, past which a wider stride
 * takes none away. `was` is the stride the dots ran at before: a narrower one is taken again
 * only where it fills no more than three quarters of the budget, so a pan along the edge of it
 * does not switch the dots back and forth.
 */
export function flowStrideOf(count: (stride: number) => number, was = 1): number {
  let stride = Math.max(1, Math.round(was))
  while (stride > 1 && count(stride - 1) <= FLOW_BUDGET * 0.75) stride -= 1
  while (stride < FLOW_STRIDE_MOST && count(stride) > FLOW_BUDGET) {
    if (count(stride + 1) >= count(stride)) break
    stride += 1
  }
  return stride
}

/**
 * How the dot of the cell numbered `cell` runs along the route `points`, when a pixel on the
 * screen is `scale` of the field's units and the dots run `stride` spacings apart: from the
 * cell's start to the next cell's start, where the next dot stands as every pass starts over.
 * The first cell's dot fades in from the source; the last cell's fades out at the target and
 * stays hidden for the rest of its pass, so a line passes a dot as often at its end as along
 * it. Null where the route carries no dot or has no such cell.
 */
export function flowRunOf(
  points: readonly ElkPoint[],
  scale: number,
  stride: number,
  cell: number,
): FlowRun | null {
  const lattice = latticeOf(points, scale, stride)
  if (!lattice || cell < 0 || cell * lattice.cell >= lattice.length) return null
  const { turns, length } = lattice
  const start = cell * lattice.cell
  const end = Math.min(start + lattice.cell, length)
  const from = routeAt(turns, start)
  const to = routeAt(turns, end)
  if (!from || !to) return null
  const share = (reach: number) => (reach - start) / lattice.cell
  const travel = share(end)
  const fade = Math.min((FLOW_FADE * scale) / lattice.cell, travel / 2)
  const first = cell === 0
  const last = end >= length
  const frames = new Map<number, Keyframe>()
  const at = (offset: number, frame: Keyframe) =>
    frames.set(offset, { ...frames.get(offset), ...frame, offset })
  at(0, { transform: place(from.x, from.y), opacity: first ? 0 : 1 })
  for (const turn of turns)
    if (turn.at > start && turn.at < end) at(share(turn.at), { transform: place(turn.x, turn.y) })
  at(travel, { transform: place(to.x, to.y), opacity: last ? 0 : 1 })
  if (first) at(fade, { opacity: 1 })
  if (last) at(travel - fade, { opacity: 1 })
  if (travel < 1) at(1, { transform: place(to.x, to.y), opacity: 0 })
  const keyframes = [...frames.values()].sort(
    (left, right) => (left.offset ?? 0) - (right.offset ?? 0),
  )
  return { keyframes, duration: ((FLOW_SPACING * stride) / FLOW_SPEED) * 1000 }
}

/**
 * Where the dots of the cells `cells` of the route `points` stand when none may move: each in
 * the middle of its cell, as the style that puts its centre there.
 */
export function flowStillOf(
  points: readonly ElkPoint[],
  scale: number,
  stride: number,
  cells: readonly number[],
): string[] {
  const lattice = latticeOf(points, scale, stride)
  if (!lattice) return []
  return cells.flatMap((cell) => {
    const start = cell * lattice.cell
    const at = routeAt(lattice.turns, (start + Math.min(start + lattice.cell, lattice.length)) / 2)
    return start < lattice.length && at ? [place(at.x, at.y)] : []
  })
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
