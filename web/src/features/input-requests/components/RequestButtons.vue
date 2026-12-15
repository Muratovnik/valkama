<script setup lang="ts">
/** Keep the buttons in the layout so a write cannot move the next question under the pointer. */
import RequestProgress from '@/features/input-requests/components/RequestProgress.vue'

defineProps<{ sending: boolean }>()
</script>

<template>
  <div
    class="request-buttons"
    :aria-busy="sending"
  >
    <slot />
    <RequestProgress
      v-if="sending"
      class="request-writing"
      progress="writing"
    />
  </div>
</template>

<style scoped>
.request-buttons {
  position: relative;
}

.request-writing {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: var(--color-control-disabled-surface);
  border-radius: var(--radius-control);
  pointer-events: none;

  @media (forced-colors: active) {
    background: Canvas;
    outline: 1px solid CanvasText;
  }
}
</style>
