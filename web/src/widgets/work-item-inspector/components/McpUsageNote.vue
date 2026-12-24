<script setup lang="ts">
/**
 * The writes an item or a session made over MCP: the way to their journal with how many there
 * are, in the row of the usage's other links, and in words only what the measuring missed. The
 * work of a tree has no journal of its own, so its count is said without a way to open it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { mcpActivityAddress } from '@/shared/api/analyticsAddress.ts'
import type { McpCounts } from '@/shared/api/mcpActivityModel.ts'
import type { UsageScope } from '@/shared/api/planningUsageApi.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'

const props = defineProps<{
  counts: McpCounts
  measured: boolean
  scope: UsageScope | 'session'
  value: string
}>()
const { t, n } = useI18n()
const { nameOf } = useSessionNames()
const missed = computed(() => {
  const { without_usage, partial_sessions } = props.counts
  const sentences: string[] = []
  if (!props.measured) sentences.push(t('mcpActivity.noMeter'))
  else if (without_usage) sentences.push(t('mcpActivity.partial', { count: n(without_usage) }))
  if (partial_sessions) {
    sentences.push(t('mcpActivity.partialNote', { count: n(partial_sessions) }))
  }
  return sentences.join(' ')
})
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
    ? t('mcpActivity.openSession', { session: nameOf(props.value) || t('session.plain') })
    : t('mcpActivity.openItem'),
)
</script>
<template>
  <span class="mcp-usage">
    <ScreenLink
      v-if="href"
      :href="href"
      :aria-label="linkName"
      >{{ t('mcpActivity.open') }} {{ n(counts.writes) }}</ScreenLink
    >
    <template v-else>{{ t('mcpActivity.note', { count: n(counts.writes) }) }}</template>
    <span v-if="missed">{{ missed }}</span>
  </span>
</template>

<style scoped>
.mcp-usage {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
