<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { mcpActivityAddress } from '@/shared/api/analyticsAddress.ts'
import type { McpCounts } from '@/shared/api/mcpActivityModel.ts'
import type { UsageScope } from '@/shared/api/planningUsageApi.ts'
import { sessionStart } from '@/shared/lib/actor.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'

const props = defineProps<{
  counts: McpCounts
  measured: boolean
  scope: UsageScope | 'session'
  value: string
}>()
const { t, n } = useI18n()
/** A single item filter would silently drop writes by descendants or linked items. */
const href = computed(() => {
  const { counts, scope, value } = props
  if (!value || (scope !== 'item' && scope !== 'session')) return null
  return mcpActivityAddress(
    scope === 'session' ? 'executor' : 'work_item',
    value,
    counts.first_at,
    counts.last_at,
  )
})
const linkName = computed(() =>
  props.scope === 'session'
    ? t('mcpActivity.openSession', { session: sessionStart(props.value) })
    : t('mcpActivity.openItem'),
)
</script>
<template>
  <div class="mcp-usage-note">
    <span>
      <span class="mcp-scope">{{ t(`mcpActivity.scope.${scope}`) }}</span>
      {{ t('mcpActivity.note', { count: n(counts.writes) }) }}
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
      :aria-label="linkName"
      >{{ t('mcpActivity.open') }}</ScreenLink
    >
  </div>
</template>
<style scoped>
.mcp-usage-note {
  display: grid;
  grid-column: 1 / -1;
  gap: var(--space-2) var(--space-3);
  place-items: baseline start;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.mcp-scope {
  color: var(--color-text);
  font-weight: 600;

  &::after {
    content: ' ·' / '';
  }
}

@container drawer (width >= 560px) {
  .mcp-usage-note {
    grid-template-columns: minmax(0, auto) max-content;
    justify-content: start;
  }
}
</style>
