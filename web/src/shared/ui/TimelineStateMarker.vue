<script setup lang="ts">
/**
 * The marker of a card's state along the top of a span of its strip (`TimelineLane`): a bar of
 * a few pixels in the tone the state's category reads in everywhere (`statePresentation`), so
 * states beside each other on the strip read apart before their words do. A forced palette draws
 * it in the palette's ink; the span's words and its hint still name the state.
 */
import { statePresentation } from '@/shared/lib/uiSystem.ts'

defineProps<{
  /** The category of the state the card stood in over the span. */
  category: string
  height: number
  width: number
  x: number
  y: number
}>()
</script>

<template>
  <rect
    class="state-marker"
    aria-hidden="true"
    data-mark="marker"
    :data-tone="statePresentation('work-item-state', category).tone"
    :x="x"
    :y="y"
    :width="width"
    :height="height"
  />
</template>

<style scoped>
.state-marker {
  fill: var(--color-text-tertiary);
  pointer-events: none;

  &[data-tone='info'] {
    fill: var(--color-info);
  }

  &[data-tone='success'] {
    fill: var(--color-success);
  }

  &[data-tone='warning'] {
    fill: var(--color-warning);
  }

  &[data-tone='danger'] {
    fill: var(--color-danger);
  }

  @media (forced-colors: active) {
    fill: CanvasText;
  }
}
</style>
