<script setup lang="ts">
/**
 * The timeline's zoom as buttons, for tracks too narrow to be zoomed by the wheel or the keys
 * alone: out, in, and back to the whole scope. Out and back do nothing while the whole scope is
 * shown, and say so by standing disabled.
 */
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

defineProps<{
  /** Whether the tracks show the whole scope. */
  whole: boolean
}>()

const emit = defineEmits<{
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
</template>

<style scoped>
.timeline-zoom-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
</style>
