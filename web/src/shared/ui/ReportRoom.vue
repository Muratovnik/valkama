<script setup lang="ts">
import { ref } from 'vue'

import { useResizeObserver } from '@vueuse/core'

const room = ref<HTMLElement | null>(null)

/** A focused row can switch between two scroll containers without a focus event. */
useResizeObserver(room, () => {
  const target = document.activeElement
  if (!(target instanceof HTMLElement) || !room.value?.contains(target)) return
  requestAnimationFrame(() => {
    if (target === document.activeElement && room.value?.contains(target))
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
})
</script>

<template>
  <div
    ref="room"
    class="report-room"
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
