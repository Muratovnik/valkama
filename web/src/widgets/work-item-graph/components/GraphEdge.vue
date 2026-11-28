<script setup lang="ts">
/**
 * One drawn line, along the route the layout gave it.
 *
 * A line live work runs along looks so by its stroke alone, which the field gives it
 * (`GraphField`): nothing runs along it, since anything moving on the field repaints the
 * whole field on every frame.
 *
 * A block is one solid path. A context line is dashed, and its dashes are drawn as its
 * straight runs (`routeRuns`), each marked `data-dash` and taking up the dash where the
 * run before it left it: the browser dashes a straight line only where it is in sight,
 * a bent one along all of it on every frame the camera moves. The whole route is still
 * one path under them, drawing no stroke of its own, that holds the line's arrow, its
 * length and the area a pointer finds it by.
 *
 * The stroke, its width and the dash come from the field (`GraphField`) as
 * `--graph-line-stroke`, `--graph-line-width`, `--graph-line-dash` and
 * `--graph-line-dash-strength`: far out, the dash is none and the runs draw half
 * the stroke.
 */
import { computed } from 'vue'

import { BaseEdge } from '@vue-flow/core'
import type { EdgeProps } from '@vue-flow/core'
import type { ElkPoint } from 'elkjs/lib/elk-api'

import { routePath, routeRuns } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'

import type { PlanningEdge } from '@/shared/api/planningModel.ts'

const props =
  defineProps<
    Pick<
      EdgeProps<{ kind: PlanningEdge['kind']; points: ElkPoint[]; live?: boolean }>,
      'id' | 'data' | 'markerEnd'
    >
  >()
const points = computed(() => props.data?.points ?? [])
const path = computed(() => routePath(points.value))
const runs = computed(() => (props.data?.kind === 'blocks' ? [] : routeRuns(points.value)))
/** Under its runs, the route draws no stroke. */
const routeOpacity = computed(() => (runs.value.length > 0 ? 0 : undefined))
</script>

<template>
  <BaseEdge
    :id="id"
    :path="path"
    :marker-end="markerEnd"
    :stroke-opacity="routeOpacity"
  />
  <path
    v-for="run in runs"
    :key="run.from"
    class="graph-edge-dash"
    :d="run.d"
    :stroke-dashoffset="-run.from"
    data-dash
  />
</template>

<style scoped>
.graph-edge-dash {
  fill: none;
  stroke: var(--graph-line-stroke, var(--color-graph-line-muted));
  stroke-dasharray: var(--graph-line-dash, 4 4);
  stroke-opacity: var(--graph-line-dash-strength, 1);
  stroke-width: var(--graph-line-width, 1.6);

  /* The route under the dashes is what a pointer finds the line by. */
  pointer-events: none;
}
</style>
