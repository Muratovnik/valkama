/**
 * Which way a line runs, drawn standing on it: a chevron every `CHEVRON_SPACING` pixels on the
 * screen along its route, its point toward the line's target, the way its arrow points. The
 * arrow stands only at the line's end, so a long line seen in part, as most lines between
 * frames far apart are, said nothing of its way; a chevron is in sight wherever a stretch of
 * the line is longer than a spacing. A line shorter than that on the screen carries none: its
 * arrow is never far.
 *
 * A chevron keeps its size and its spacing on the screen at the step of the zoom the live marks
 * take, as the camera last came to rest (`useGraphCameraRest`), and stands where the same
 * spacing from the line's source puts it, so a pan shows the same chevrons. Only those in
 * `sight` are drawn: a long route held a chevron for every spacing along all of it.
 *
 * Which of them stand is the field's to say (`chevronStands`). Where another line runs within
 * `CHEVRON_CLEAR` pixels of a chevron's point, as the lines of a bundle do a few pixels apart,
 * the chevron is left out: its arms reach across onto its neighbours, and a bundle's chevrons
 * ran together into slanting bars pointing both ways. Two lines a little farther apart could
 * still set their chevrons side by side, arms all but touching: of two whose arms come within
 * `CHEVRON_APART` pixels, the one of the line later in the lines' order is left out. A line
 * drawn to or from the card in hand keeps every chevron, and another line's gives way to it.
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

import { routeAt, routeTurns, tenth } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'
import type { RoutePlace } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'
import { runDistance } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import type {
  CrowdRun,
  FieldPoint,
  LineCrowd,
} from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import { holds, inSight } from '@/widgets/work-item-graph/utils/graphSight.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

/** How far apart a line's chevrons stand on the screen, in pixels. */
const CHEVRON_SPACING = 200

/** How far each arm of a chevron reaches back from its point, along the line and across it, in pixels on the screen. */
const CHEVRON_ARM = 5

/**
 * How near another line may run to a chevron's point and leave it drawn, in pixels on the
 * screen: its arm reaches 5 across, and its end stands 5 more from the next line.
 */
const CHEVRON_CLEAR = 10

/** How near the arms of two lines' chevrons may come and both stand, in pixels on the screen. */
const CHEVRON_APART = 5

/**
 * How near another line may run to a chevron's point at `zoom`, in the field's units: the 10
 * pixels at the zoom itself, not at the marks' step of it, which strays up to an eighth of a
 * halving either way.
 */
export const chevronClearReach = (zoom: number) => CHEVRON_CLEAR / zoom

/** A line as its chevrons ask about it: its id, which orders it among the lines, and its drawn ends. */
export interface ChevronLine {
  id: string
  source: string
  target: string
}

/** Whether `line` is drawn to or from the card `chosen`. */
export const drawnFromChosen = (line: ChevronLine, chosen: string | null) =>
  chosen !== null && (line.source === chosen || line.target === chosen)

/** A chevron's two arms, each from its end to its point, at `place` with arms `arm` long. */
function armsOf(place: RoutePlace, arm: number): [FieldPoint, FieldPoint][] {
  const back = { x: place.x - place.dx * arm, y: place.y - place.dy * arm }
  return [
    [{ x: back.x - place.dy * arm, y: back.y + place.dx * arm }, place],
    [place, { x: back.x + place.dy * arm, y: back.y - place.dx * arm }],
  ]
}

/**
 * How near two arms come, as the nearest an end of either comes to the other. Two arms that
 * cross come nearer than that, but then an end of one stands within half an arm of the other,
 * under 4 pixels and so under `CHEVRON_APART`: whether they come within it is told the same.
 */
const armGap = ([a, b]: [FieldPoint, FieldPoint], [c, d]: [FieldPoint, FieldPoint]) =>
  Math.min(runDistance(a, c, d), runDistance(b, c, d), runDistance(c, a, b), runDistance(d, a, b))

/** How near the arms of two chevrons come. */
const armsApart = (one: [FieldPoint, FieldPoint][], other: [FieldPoint, FieldPoint][]) =>
  Math.min(...one.flatMap((arm) => other.map((across) => armGap(arm, across))))

/**
 * The places along the run `run` where its line's chevrons stand, every `step` from half a step
 * in, within `reach` of `point` along it. A place where two runs meet is the earlier run's, as
 * `routeAt` puts it.
 */
function placesAlong(run: CrowdRun, step: number, point: FieldPoint, reach: number): RoutePlace[] {
  const dx = run.end.x - run.start.x
  const dy = run.end.y - run.start.y
  const span = Math.hypot(dx, dy)
  const foot = Math.min(
    span,
    Math.max(0, ((point.x - run.start.x) * dx + (point.y - run.start.y) * dy) / span),
  )
  const low = run.from + Math.max(0, foot - reach)
  const high = run.from + Math.min(span, foot + reach)
  const last = Math.floor(run.routeLength / step) - 1
  const places: RoutePlace[] = []
  for (let index = Math.max(0, Math.ceil(low / step - 0.5)); index <= last; index += 1) {
    const along = (index + 0.5) * step
    if (along > high) break
    if (along <= run.from) continue
    const share = (along - run.from) / span
    places.push({
      x: run.start.x + dx * share,
      y: run.start.y + dy * share,
      dx: dx / span,
      dy: dy / span,
    })
  }
  return places
}

/**
 * Whether a chevron of `line` stands at a place on it, among the lines of `crowd`, while
 * `chosen` is the card in hand, a pixel on the screen is `scale` of the field's units at the
 * marks' step and the camera's zoom is `zoom`. On a line drawn to or from that card, everywhere.
 * Elsewhere, where no other line runs within `CHEVRON_CLEAR` pixels of the chevron's point, and
 * its arms come no nearer than `CHEVRON_APART` to those of a chevron that rule leaves on a line
 * before it in the lines' order, or on a line of the card in hand. Whether that chevron itself
 * gives way to another does not count: which of two stands is the two lines' to say, so a pan
 * that brings a third into sight changes nothing.
 */
export function chevronStands(
  crowd: LineCrowd,
  line: ChevronLine,
  { chosen, scale, zoom }: { chosen: string | null; scale: number; zoom: number },
): (place: RoutePlace) => boolean {
  if (drawnFromChosen(line, chosen)) return () => true
  const reach = chevronClearReach(zoom)
  const apart = CHEVRON_APART / zoom
  const arm = CHEVRON_ARM * scale
  const step = CHEVRON_SPACING * scale
  // Two chevrons' arms come within `apart` only where their points do within this.
  const near = 2 * Math.SQRT2 * arm + apart
  return (place) => {
    if (!crowd.clearOf(line.id, place, reach)) return false
    const arms = armsOf(place, arm)
    return crowd.runsNear(place, near).every((run) => {
      const first = drawnFromChosen(run, chosen)
      return (
        run.id === line.id ||
        (!first && run.id > line.id) ||
        placesAlong(run, step, place, near).every(
          (other) =>
            armsApart(arms, armsOf(other, arm)) >= apart ||
            (!first && !crowd.clearOf(run.id, other, reach)),
        )
      )
    })
  }
}

/**
 * The chevrons of the route `points` as one path, when a pixel on the screen is `scale` of the
 * field's units: one every spacing, the first half a spacing from the line's source, those in
 * `sight` only, and of those only where `stands` keeps them (`chevronStands`); every one where
 * `stands` is not given. Empty where none is.
 */
export function lineChevronsOf(
  points: readonly ElkPoint[],
  scale: number,
  sight: Box | null,
  stands?: (place: RoutePlace) => boolean,
): string {
  if (!Number.isFinite(scale) || scale <= 0 || !inSight(points, sight)) return ''
  const { turns, length } = routeTurns(points)
  const step = CHEVRON_SPACING * scale
  const arm = CHEVRON_ARM * scale
  const chevrons: string[] = []
  for (let index = 0; index < Math.floor(length / step); index += 1) {
    const at = routeAt(turns, (index + 0.5) * step)
    if (!at || !holds(sight, at) || (stands && !stands(at))) continue
    const [[end], [, otherEnd]] = armsOf(at, arm)
    chevrons.push(
      `M ${tenth(end.x)} ${tenth(end.y)} L ${tenth(at.x)} ${tenth(at.y)}` +
        ` L ${tenth(otherEnd.x)} ${tenth(otherEnd.y)}`,
    )
  }
  return chevrons.join(' ')
}
