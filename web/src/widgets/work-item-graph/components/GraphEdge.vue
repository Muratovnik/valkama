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
 * The stroke and its width come from the field (`GraphField`) as `--graph-line-stroke`
 * and `--graph-line-width`.
 */
import { computed } from 'vue'

import { BaseEdge } from '@vue-flow/core'
import type { EdgeProps } from '@vue-flow/core'
import type { ElkPoint } from 'elkjs/lib/elk-api'

import { useGraphFarDash } from '@/widgets/work-item-graph/composables/useGraphFarDash.ts'
import { ROUTE_DASH, routePath, routeRuns } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'

import type { PlanningEdge } from '@/shared/api/planningModel.ts'

const props =
  defineProps<
    Pick<
      EdgeProps<{ kind: PlanningEdge['kind']; points: ElkPoint[]; live?: boolean }>,
      'id' | 'data' | 'markerEnd'
    >
  >()
const farDash = useGraphFarDash()
const points = computed(() => props.data?.points ?? [])
const path = computed(() => routePath(points.value))
const runs = computed(() => (props.data?.kind === 'blocks' ? [] : routeRuns(points.value)))
const RUN_DASH = `${ROUTE_DASH} ${ROUTE_DASH}`
/** Far out, a context line is its route, dashed, and its runs are not drawn. A block never reads the dash. */
const far = computed(() => runs.value.length > 0 && farDash.value !== undefined)
/** Over its runs, the route draws no stroke. */
const routeOpacity = computed(() => (runs.value.length > 0 && !far.value ? 0 : undefined))
const routeDash = computed(() => (far.value ? `${farDash.value} ${farDash.value}` : undefined))
const runDisplay = computed(() => (far.value ? 'none' : undefined))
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
</template>

<style scoped>
.graph-edge-dash {
  fill: none;
  stroke: var(--graph-line-stroke, var(--color-graph-line-muted));
  stroke-width: var(--graph-line-width, 1.6);

  /* A line takes no pointer: a click finds it by its route (`useGraphLineJump`). */
  pointer-events: none;
}
</style>
