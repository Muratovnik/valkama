<script setup lang="ts">
/**
 * One drawn line, along the route the layout gave it.
 *
 * A line live work runs along looks so by its stroke alone, which the field gives it
 * (`GraphField`): nothing runs along it, since anything moving on the field repaints the
 * whole field on every frame.
 */
import { computed } from 'vue'

import { BaseEdge } from '@vue-flow/core'
import type { EdgeProps } from '@vue-flow/core'
import type { ElkPoint } from 'elkjs/lib/elk-api'

import type { PlanningEdge } from '@/shared/api/planningModel.ts'

const props =
  defineProps<
    Pick<
      EdgeProps<{ kind: PlanningEdge['kind']; points: ElkPoint[]; live?: boolean }>,
      'id' | 'data' | 'markerEnd'
    >
  >()
const path = computed(
  () =>
    props.data?.points
      .map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`)
      .join(' ') ?? '',
)
</script>

<template>
  <BaseEdge
    :id="id"
    :path="path"
    :marker-end="markerEnd"
  />
</template>
