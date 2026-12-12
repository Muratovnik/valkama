<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { mcpActivityAddress } from '@/shared/api/analyticsAddress.ts'
import type { McpCounts } from '@/shared/api/mcpActivityModel.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
const props = defineProps<{
  counts: McpCounts
  measured: boolean
  dimension?: 'work_item' | 'executor'
  value?: string
}>()
const { t, n } = useI18n()
const href = computed(() =>
  props.dimension && props.value
    ? mcpActivityAddress(props.dimension, props.value, props.counts.first_at, props.counts.last_at)
    : null,
)
</script>
<template>
  <div class="mcp-usage-note">
    <span
      >{{ t('mcpActivity.note', { count: n(counts.writes) }) }}
      <template v-if="!measured">{{ t('mcpActivity.noMeter') }}</template><template
        v-else-if="counts.without_usage"
        >{{ t('mcpActivity.partial', { count: n(counts.without_usage) }) }}</template
      ><template v-if="counts.partial_sessions">
        {{ t('mcpActivity.partialNote', { count: n(counts.partial_sessions) }) }}
      </template></span
    >
    <ScreenLink
      v-if="href"
      :href="href"
      >{{ t('mcpActivity.open') }}</ScreenLink
    >
  </div>
</template>
<style scoped>
.mcp-usage-note {
  display: grid;
  gap: var(--space-1) var(--space-3);
  place-items: baseline start;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

@container drawer (width >= 560px) {
  .mcp-usage-note {
    grid-template-columns: minmax(0, auto) max-content;
    justify-content: start;
  }
}
</style>
