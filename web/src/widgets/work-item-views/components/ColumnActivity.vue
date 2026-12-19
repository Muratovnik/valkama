<script setup lang="ts">
/**
 * Keep the stage total (`data-column-total`) and the part currently working together in a heading.
 * The grouped and plain boards supply the same set of matching cards.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkflowState, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  category: WorkflowState['category']
  items: readonly WorkItemBrief[]
  live: Readonly<Record<string, LiveWork>>
}>()
const { t } = useI18n()
// Count matching cards, including off-screen pages and work on individual checklist steps.
const working = computed(
  () => props.items.filter((item) => props.live[item.work_item_id]?.state === 'working').length,
)
const hint = computed(() =>
  working.value
    ? t('workItem.columnActivity', { working: working.value, total: props.items.length })
    : t('workItem.columnSignalHint'),
)
const label = computed(() =>
  working.value
    ? t('workItem.columnWorking', { count: working.value })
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
        >{{ items.length }}</span
      >
    </div>
    <template v-if="category === 'active' && items.length">
      <span
        v-tooltip.detail="hint"
        class="column-working"
        >{{ label }}</span
      >
      <span class="visually-hidden">{{ hint }}</span>
    </template>
  </div>
</template>

<style scoped>
/* Only the activity can move down. The total always travels with the state. */
.column-summary,
.column-stage {
  display: flex;
  column-gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.column-summary {
  --color-state-dot: currentcolor;

  flex-wrap: wrap;
}

.column-count,
.column-working {
  flex: none;
  color: var(--color-text-tertiary);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.column-working {
  color: var(--color-text-muted);
}
</style>
