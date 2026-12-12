<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  items: readonly WorkItemBrief[]
  live: Readonly<Record<string, LiveWork>>
}>()
const { t } = useI18n()
// Count matching cards, including off-screen pages and work on individual checklist steps.
const working = computed(
  () => props.items.filter((item) => props.live[item.work_item_id]?.state === 'working').length,
)
const hint = computed(() =>
  t('workItem.columnActivity', { working: working.value, total: props.items.length }),
)
</script>

<template>
  <span
    v-tooltip="hint"
    class="column-working"
    >{{ t('workItem.columnWorking', { count: working }) }}</span
  >
  <span class="visually-hidden">{{ hint }}</span>
</template>

<style scoped>
.column-working {
  flex: none;
  color: var(--color-text-muted);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
