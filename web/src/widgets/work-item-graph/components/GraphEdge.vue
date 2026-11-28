<script setup lang="ts">
/**
 * One drawn line, along the route the layout gave it.
 *
 * A line live work runs along looks so by its stroke alone, which the field gives it
 * (`GraphField`): nothing runs along it, since anything moving on the field repaints the
 * whole field on every frame.
 *
 * A block is one solid path. A context line is dashed, and its dashes are drawn as its
 * straight runs (`routeRuns`), each marked `data-dash` and starting its dash as far into
 * the pattern as the runs before it reach along the route: the browser dashes a straight
 * line only where it is in sight, a bent one along all of it on every frame the camera
 * moves. The whole route is still one path, drawn over the runs so its arrow covers the
 * line's end as before, drawing no stroke of its own; it holds the arrow, the line's
 * length and the area a pointer finds it by.
 *
 * Zoomed out past `DASH_UNSEEN_ZOOM` a dash and its gap together are under a pixel, so the
 * runs draw no dash, at half the stroke, which is about what their dashes added up to.
 * The host says when (`dashUnseen`), and only the runs restyle: a value the whole field
 * inherits restyled every card with them, a third of a second on a large space.
 *
 * The stroke and its width come from the field (`GraphField`) as `--graph-line-stroke`
 * and `--graph-line-width`.
 */
import { computed } from 'vue'

import { BaseEdge } from '@vue-flow/core'
import type { EdgeProps } from '@vue-flow/core'
import type { ElkPoint } from 'elkjs/lib/elk-api'

import { ROUTE_DASH, routePath, routeRuns } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'

import type { PlanningEdge } from '@/shared/api/planningModel.ts'

const props = defineProps<
  Pick<
    EdgeProps<{ kind: PlanningEdge['kind']; points: ElkPoint[]; live?: boolean }>,
    'id' | 'data' | 'markerEnd'
  > & {
    /** The camera stands where a dash and its gap together are under a pixel. */
    dashUnseen?: boolean
  }
>()
const points = computed(() => props.data?.points ?? [])
const path = computed(() => routePath(points.value))
const runs = computed(() => (props.data?.kind === 'blocks' ? [] : routeRuns(points.value)))
/** Over its runs, the route draws no stroke. */
const routeOpacity = computed(() => (runs.value.length > 0 ? 0 : undefined))
const runDash = computed(() => (props.dashUnseen ? 'none' : `${ROUTE_DASH} ${ROUTE_DASH}`))
const runStrength = computed(() => (props.dashUnseen ? 0.5 : undefined))
</script>

<template>
  <path
    v-for="run in runs"
    :key="run.from"
    class="graph-edge-dash"
    :d="run.d"
    :stroke-dasharray="runDash"
    :stroke-dashoffset="run.from"
    :stroke-opacity="runStrength"
    data-dash
  />
  <BaseEdge
    :id="id"
    :path="path"
    :marker-end="markerEnd"
    :stroke-opacity="routeOpacity"
  />
</template>

<style scoped>
.graph-edge-dash {
  fill: none;
  stroke: var(--graph-line-stroke, var(--color-graph-line-muted));
  stroke-width: var(--graph-line-width, 1.6);

  /* The route over the runs is what a pointer finds the line by. */
  pointer-events: none;
}
</style>
