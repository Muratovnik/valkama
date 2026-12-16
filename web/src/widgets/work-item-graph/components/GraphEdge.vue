<script setup lang="ts">
/**
 * One drawn line, along the route the layout gave it.
 *
 * A line live work runs along looks so by its stroke, which the field gives it (`GraphField`).
 * The dots that run along it are not drawn here but in one layer over the field
 * (`GraphLiveFlow`): a moving thing among the lines would give everything painted after it a
 * layer of its own.
 *
 * A block is one solid path. A context line is dashed, and its dashes are drawn as its
 * straight runs (`routeRuns`), each marked `data-dash` and starting its dash as far into
 * the pattern as the runs before it reach along the route: the browser dashes a straight
 * line only where it is in sight, a bent one along all of it on every frame the camera
 * moves. The whole route is still one path, drawn over the runs so its arrow covers the
 * line's end as before, drawing no stroke of its own; it holds the arrow and the line's
 * length.
 *
 * No path of a line takes the pointer, the library's own wide one included: a click is
 * matched to a line by its route (`useGraphLineJump`), not by what is drawn for it.
 *
 * Zoomed out past `DASH_UNSEEN_ZOOM` a run's dash and its gap together are under a pixel.
 * There the runs are not drawn and the route itself is dashed, with the dash the view hands
 * down (`useGraphFarDash`, from `farDashAt`): a few pixels on the screen, so the line still
 * reads as dashed, and so few dashes to a line that dashing all of it costs little. Only the
 * line's own paths restyle when that dash changes: a value the whole field inherits
 * restyled every card with them, a third of a second on a large space.
 *
 * Along the line stand chevrons that point the way it runs (`lineChevronsOf`), one path for
 * all of them, drawn again as the camera comes to rest (`useGraphCameraRest`), only those in
 * sight or a pan away: a long line seen in part shows its way where its arrow is out of sight.
 * They keep their size on the screen, their stroke too, whatever the zoom. Which stand is the
 * field's to say (`chevronStands`, from the lines and the card in hand `useGraphLineCrowd`
 * hands down): none where another line runs close by or another line's chevron already stands
 * beside it, unless the line is drawn to or from the card in hand, and none at all out where a
 * block's fill says work going on.
 *
 * The stroke and its width come from the field (`GraphField`) as `--graph-line-stroke`
 * and `--graph-line-width`; a chevron takes the stroke.
 */
import { computed } from 'vue'

import { BaseEdge } from '@vue-flow/core'
import type { EdgeProps } from '@vue-flow/core'
import type { ElkPoint } from 'elkjs/lib/elk-api'

import { useGraphCameraRest } from '@/widgets/work-item-graph/composables/useGraphCameraRest.ts'
import { useGraphFarDash } from '@/widgets/work-item-graph/composables/useGraphFarDash.ts'
import { useGraphLineCrowd } from '@/widgets/work-item-graph/composables/useGraphLineCrowd.ts'
import { ROUTE_DASH, routeRuns } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'
import { chevronStands, lineChevronsOf } from '@/widgets/work-item-graph/utils/graphLineChevrons.ts'
import { widened } from '@/widgets/work-item-graph/utils/graphSight.ts'

import type { PlanningEdge } from '@/shared/api/planningModel.ts'
import { polylinePath } from '@/shared/ui/polylinePath.ts'

const props =
  defineProps<
    Pick<
      EdgeProps<{ kind: PlanningEdge['kind']; points: ElkPoint[]; live?: boolean }>,
      'id' | 'data' | 'markerEnd' | 'source' | 'target'
    >
  >()
const farDash = useGraphFarDash()
const points = computed(() => props.data?.points ?? [])
/** The route as one path, as a solid line and a line's arrow, length and hit area take it. */
const path = computed(() => polylinePath(points.value))
const runs = computed(() => (props.data?.kind === 'blocks' ? [] : routeRuns(points.value)))
const RUN_DASH = `${ROUTE_DASH} ${ROUTE_DASH}`
/** Far out, a context line is its route, dashed, and its runs are not drawn. A block never reads the dash. */
const far = computed(() => runs.value.length > 0 && farDash.value !== undefined)
/** Over its runs, the route draws no stroke. */
const routeOpacity = computed(() => (runs.value.length > 0 && !far.value ? 0 : undefined))
const routeDash = computed(() => (far.value ? `${farDash.value} ${farDash.value}` : undefined))
const runDisplay = computed(() => (far.value ? 'none' : undefined))
const { far: tooFar, rest } = useGraphCameraRest()
const { chosen, crowd } = useGraphLineCrowd()
const chevrons = computed(() => {
  if (tooFar.value) return ''
  const { scale, sight, zoom } = rest.value
  const stands = chevronStands(crowd.value, props, { chosen: chosen.value, scale, zoom })
  return lineChevronsOf(points.value, scale, widened(sight), stands)
})
</script>

<template>
  <path
    v-for="run in runs"
    :key="run.from"
    class="graph-edge-dash"
    :d="run.d"
    :stroke-dasharray="RUN_DASH"
    :stroke-dashoffset="run.from"
    :display="runDisplay"
    data-dash
  />
  <BaseEdge
    :id="id"
    :path="path"
    :marker-end="markerEnd"
    :stroke-opacity="routeOpacity"
    :stroke-dasharray="routeDash"
  />
  <path
    v-if="chevrons"
    class="graph-edge-chevrons"
    :d="chevrons"
    data-chevrons
  />
</template>

<style scoped>
.graph-edge-dash {
  fill: none;
  stroke: var(--graph-line-stroke, var(--color-graph-line-muted));
  stroke-width: var(--graph-line-width, 1.6);

  /* A line takes no pointer: a click finds it by its route (`useGraphLineJump`). */
  pointer-events: none;
}

/* A chevron is drawn in its line's stroke, solid on a dashed line too, 1.5px wide on the
   screen at any zoom. */
.graph-edge-chevrons {
  fill: none;
  stroke: var(--graph-line-stroke, var(--color-graph-line-muted));
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
  pointer-events: none;
}
</style>
