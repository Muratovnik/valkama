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
 * Where another line runs within `CHEVRON_CLEAR` pixels of a chevron's point, as the lines of a
 * bundle do a few pixels apart, the chevron is left out (`clear`): its arms reach across onto
 * its neighbours, and a bundle's chevrons ran together into slanting bars pointing both ways.
 * A line drawn to or from the card in hand keeps every chevron.
 */
import type { ElkPoint } from 'elkjs/lib/elk-api'

import { routeAt, routeTurns, tenth } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'
import type { FieldPoint } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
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

/**
 * How near another line may run to a chevron's point at `zoom`, in the field's units: the 10
 * pixels at the zoom itself, not at the marks' step of it, which strays up to an eighth of a
 * halving either way.
 */
export const chevronClearReach = (zoom: number) => CHEVRON_CLEAR / zoom

/**
 * The chevrons of the route `points` as one path, when a pixel on the screen is `scale` of the
 * field's units: one every spacing, the first half a spacing from the line's source, those in
 * `sight` only, and of those only where `clear` says no other line runs near the chevron's
 * point (`chevronClearReach`); every one where `clear` is not given. Empty where none is.
 */
export function lineChevronsOf(
  points: readonly ElkPoint[],
  scale: number,
  sight: Box | null,
  clear?: (point: FieldPoint) => boolean,
): string {
  if (!Number.isFinite(scale) || scale <= 0 || !inSight(points, sight)) return ''
  const { turns, length } = routeTurns(points)
  const step = CHEVRON_SPACING * scale
  const arm = CHEVRON_ARM * scale
  const chevrons: string[] = []
  for (let index = 0; index < Math.floor(length / step); index += 1) {
    const at = routeAt(turns, (index + 0.5) * step)
    if (!at || !holds(sight, at) || (clear && !clear(at))) continue
    const backX = at.x - at.dx * arm
    const backY = at.y - at.dy * arm
    chevrons.push(
      `M ${tenth(backX - at.dy * arm)} ${tenth(backY + at.dx * arm)}` +
        ` L ${tenth(at.x)} ${tenth(at.y)}` +
        ` L ${tenth(backX + at.dy * arm)} ${tenth(backY - at.dx * arm)}`,
    )
  }
  return chevrons.join(' ')
}
