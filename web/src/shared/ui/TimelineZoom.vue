<script setup lang="ts">
/**
 * The timeline's zoom as buttons, for tracks too narrow to be zoomed by the wheel or the keys
 * alone: move by one interval, zoom out, in, or return to the whole scope. While the whole is
 * shown, the edge buttons and both ways to zoom out stand disabled.
 */
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

defineProps<{
  /** The scale and both edges are constrained by the visible span. */
  closest: boolean
  end: boolean
  span: string
  start: boolean
  whole: boolean
}>()

const emit = defineEmits<{
  pan: [step: number]
  whole: []
  zoom: [factor: number]
}>()

const { t } = useI18n()

const STEP = 2
</script>

<template>
  <div
    class="timeline-zoom-buttons"
    role="group"
    :aria-label="t('analytics.timeline.label')"
  >
    <div class="timeline-zoom-group">
      <VButton
        v-tooltip.name="t('analytics.timeline.zoom.previous')"
        size="compact"
        variant="ghost"
        :disabled="whole || start"
        :aria-label="t('analytics.timeline.zoom.previous')"
        icon
        @click="emit('pan', -1)"
      >
        <VIcon
          name="chevron-left"
          :size="16"
        />
      </VButton>
      <span class="timeline-zoom-span">{{ span }}</span>
      <VButton
        v-tooltip.name="t('analytics.timeline.zoom.next')"
        size="compact"
        variant="ghost"
        :disabled="whole || end"
        :aria-label="t('analytics.timeline.zoom.next')"
        icon
        @click="emit('pan', 1)"
      >
        <VIcon
          name="chevron-right"
          :size="16"
        />
      </VButton>
    </div>
    <div class="timeline-zoom-group">
      <VButton
        v-tooltip.name="t('analytics.timeline.zoom.out')"
        size="compact"
        data-zoom="out"
        :disabled="whole"
        :aria-label="t('analytics.timeline.zoom.out')"
        icon
        reach
        @click="emit('zoom', 1 / STEP)"
      >
        <VIcon
          name="minus"
          :size="16"
        />
      </VButton>
      <VButton
        v-tooltip.name="t('analytics.timeline.zoom.in')"
        size="compact"
        data-zoom="in"
        :disabled="closest"
        :aria-label="t('analytics.timeline.zoom.in')"
        icon
        reach
        @click="emit('zoom', STEP)"
      >
        <VIcon
          name="plus"
          :size="16"
        />
      </VButton>
      <VButton
        size="compact"
        data-zoom="whole"
        :disabled="whole"
        @click="emit('whole')"
      >
        {{ t('analytics.timeline.zoom.whole') }}
      </VButton>
    </div>
  </div>
</template>

<style scoped>
.timeline-zoom-buttons,
.timeline-zoom-group {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.timeline-zoom-buttons {
  justify-content: space-between;
}

.timeline-zoom-group {
  flex-wrap: nowrap;
  min-width: 0;
}

.timeline-zoom-span {
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  text-align: center;
}

@container timeline (width < 580px) {
  .timeline-zoom-group {
    justify-content: center;
    inline-size: 100%;
  }
}
</style>
