<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef } from 'vue'

import { useEventListener } from '@vueuse/core'

import type { Divider } from '@/app/composables/workspaceGeometry.ts'

import { useMovingEdge } from '@/shared/lib/movingEdge.ts'
import { INSPECTOR_KEYBOARD_STEP } from '@/shared/lib/shellLayout.ts'
import OverlayResizer from '@/shared/ui/OverlayResizer.vue'

const props = defineProps<{ controls: string; divider: Divider; label: string }>()
const emit = defineEmits<{ resize: [ratio: number] }>()
const columns = computed(() => props.divider.axis === 'x')
const orientation = computed(() => (columns.value ? 'vertical' : 'horizontal'))
const position = computed(() => {
  const { x, y, width, height } = props.divider
  return { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` }
})

function resize(value: number) {
  const { minimum, maximum, available, now } = props.divider
  const next = Math.min(maximum, Math.max(minimum, Math.round(value)))
  if (next !== now) emit('resize', next / available)
}

function step(event: KeyboardEvent) {
  const { minimum, maximum, now } = props.divider
  const targets: Record<string, number> = {
    [columns.value ? 'ArrowLeft' : 'ArrowUp']: now - INSPECTOR_KEYBOARD_STEP,
    [columns.value ? 'ArrowRight' : 'ArrowDown']: now + INSPECTOR_KEYBOARD_STEP,
    Home: minimum,
    End: maximum,
  }
  const value = targets[event.key]
  if (value === undefined) return
  event.preventDefault()
  resize(value)
}

const drag = shallowRef<{ handle: HTMLElement; id: number; offset: number; ratio: number }>()
useMovingEdge(() => drag.value !== undefined)

function coordinate(event: PointerEvent) {
  return columns.value ? event.clientX : event.clientY
}

function grab(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || drag.value) return
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  drag.value = {
    handle,
    id: event.pointerId,
    offset: coordinate(event) - props.divider.now,
    ratio: props.divider.ratio,
  }
}

function move(event: PointerEvent) {
  if (drag.value && drag.value.id === event.pointerId) resize(coordinate(event) - drag.value.offset)
}

function finish(event: PointerEvent) {
  if (drag.value?.id === event.pointerId) drag.value = undefined
}

function cancel(event?: PointerEvent) {
  const start = drag.value
  if (!start || (event && start.id !== event.pointerId)) return
  drag.value = undefined
  if (start.handle.hasPointerCapture(start.id)) start.handle.releasePointerCapture?.(start.id)
  emit('resize', start.ratio)
}

useEventListener(
  computed(() => drag.value && window),
  'keydown',
  (event) => {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  },
  { capture: true },
)
onBeforeUnmount(() => cancel())
</script>

<template>
  <div
    class="workspace-edge"
    :style="position"
  >
    <OverlayResizer
      class="workspace-grip"
      :controls="controls"
      :label="label"
      :orientation="orientation"
      :minimum="divider.minimum"
      :maximum="divider.maximum"
      :now="divider.now"
      @keydown="step"
      @pointerdown="grab"
      @pointermove="move"
      @pointerup="finish"
      @pointercancel="cancel"
      @lostpointercapture="cancel"
      @dblclick="emit('resize', 0.5)"
    />
  </div>
</template>

<style scoped>
.workspace-edge {
  position: absolute;
}

.workspace-grip {
  inset: 0;
  width: 100%;
  touch-action: none;
  user-select: none;
}
</style>
