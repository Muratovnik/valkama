<script setup lang="ts">
import { ref, shallowRef } from 'vue'

import { useEventListener, useIntersectionObserver, useResizeObserver } from '@vueuse/core'

import { showFocusedRow } from '@/shared/lib/moveFocus.ts'

const room = ref<HTMLElement | null>(null)

/** What focus stands on in the room, its row where it has one. */
const focused = shallowRef<HTMLElement | null>(null)
/**
 * The reader still has it in sight. An observer of sight reports after one of size in a frame, so
 * a resize reads here how the row stood before it.
 */
let inSight = true
useEventListener(room, 'focusin', ({ target }) => {
  inSight = true
  focused.value =
    target instanceof HTMLElement ? (target.closest<HTMLElement>('tbody tr') ?? target) : null
})
useIntersectionObserver(focused, (entries) => {
  inSight = entries.at(-1)?.isIntersecting ?? true
})

/**
 * A focused row can switch between two scroll containers without a focus event. One the reader
 * had scrolled away from stays there: brought back, it took the page from what they were reading.
 */
useResizeObserver(room, () => {
  const target = document.activeElement
  if (!(target instanceof HTMLElement) || !room.value?.contains(target) || !inSight) return
  requestAnimationFrame(() => {
    if (target === document.activeElement && room.value?.contains(target)) showFocusedRow(target)
  })
})
</script>

<template>
  <div
    ref="room"
    class="report-room"
    data-report-room
  >
    <slot />
  </div>
</template>

<style scoped>
/* Measure what the filters leave in this pane, even when they wrap or disappear. */
.report-room {
  grid-row: 2;
  min-width: 0;
  min-height: 0;
  container: report-room / size;
}
</style>
