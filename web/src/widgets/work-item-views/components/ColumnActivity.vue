<script setup lang="ts">
/**
 * Keep the stage total (`data-column-total`) and the part currently working together in a heading.
 * The grouped and plain boards supply the same set of matching cards.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  count: number
  working: number | null
}>()
const { t } = useI18n()
const hint = computed(() =>
  props.working
    ? t('workItem.columnActivity', { working: props.working, total: props.count })
    : t('workItem.columnSignalHint'),
)
const label = computed(() =>
  props.working
    ? t('workItem.columnWorking', { count: props.working })
    : t('workItem.columnNoSignal'),
)
</script>

<template>
  <div class="column-summary">
    <div class="column-stage">
      <slot />
      <span
        class="column-count"
        data-column-total
        >{{ count }}</span
      >
    </div>
    <template v-if="working !== 0">
      <span
        v-tooltip.detail="hint"
        class="column-working one-line"
        >{{ label }}</span
      >
      <span class="visually-hidden">{{ hint }}</span>
    </template>
  </div>
</template>

<style scoped>
/* One line in every lane, so their tiles start level. The activity gives way first and its hint
   says it whole; the total always travels with the state. */
.column-summary,
.column-stage {
  display: flex;
  column-gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.column-summary {
  --color-state-dot: currentcolor;
}

.column-count {
  flex: none;
}

.column-count,
.column-working {
  color: var(--color-text-tertiary);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.column-working {
  flex: 0 9999 auto;
  color: var(--color-text-muted);
}
</style>
