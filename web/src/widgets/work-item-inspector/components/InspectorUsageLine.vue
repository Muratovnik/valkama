<script setup lang="ts">
/**
 * How much work the item took, in one quiet line under its facts: the time, the estimated cost
 * and the tokens processed anew. An item with nothing to say has no line and none of its room.
 *
 * The line says the numbers and a press goes to the Agents tab, where what they are stands in
 * words. It has no hover hint: three to five sentences about the method stood over the card at
 * every pass of the pointer, and the tab says them. A screen reader hears them as the line's
 * description. The first number is the clock's, «Time spent»; where agents worked side by
 * side, the sum of what each spent stands beside it as «Agent time», the words Analytics gives
 * the same sum, so the two figures are never read as one.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import McpUsageNote from '@/widgets/work-item-inspector/components/McpUsageNote.vue'
import UsageFacts from '@/widgets/work-item-inspector/components/UsageFacts.vue'
import { itemTimelineLink } from '@/widgets/work-item-inspector/utils/analyticsLink.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { isEstimated, useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import ScreenLink from '@/shared/ui/ScreenLink.vue'

const emit = defineEmits<{ details: [] }>()

const { t } = useI18n()
const { agentTime, itemCost, notes, sideBySide, time, tokens } = useUsageWords()
const context = injectInspectorUsage()
const read = context?.read
const usage = computed(() => read?.usage.value ?? null)
const mcpDimension = computed<'work_item' | undefined>(() =>
  usage.value?.scope === 'item' ? 'work_item' : undefined,
)
const timeline = computed(() =>
  context && !context.isContainer.value
    ? itemTimelineLink(context.reference(), 'item', usage.value)
    : '',
)

/**
 * The label rides the first figure there is, so what wraps is a figure and not the label; the
 * agents' time has its own.
 */
const facts = computed(() => {
  const shown = usage.value
  if (!shown) return []
  const label = t(shown.scope === 'item' ? 'workItem.usage.work' : 'workItem.usage.workTree')
  const agents = sideBySide(shown) ? agentTime(shown) : ''
  return [
    { key: 'time', text: time(shown.elapsed_seconds, isEstimated(shown)) },
    { key: 'agents', text: agents, label: t('workItem.usage.allAgents') },
    { key: 'cost', text: itemCost(shown) },
    { key: 'tokens', text: tokens(shown.tokens) },
  ]
    .filter((fact) => fact.text)
    .map((fact, index) => (index === 0 && !fact.label ? { ...fact, label } : fact))
})

const explanation = computed(() => {
  const shown = usage.value
  if (!shown) return ''
  return [
    t('workItem.usage.lineMeaning'),
    ...(shown.scope === 'item' ? [] : [t('workItem.usage.lineChildren')]),
    ...notes(shown),
    t('workItem.usage.lineDetails'),
  ].join('\n')
})
</script>

<template>
  <div
    v-if="facts.length"
    class="usage-actions"
  >
    <button
      class="usage-line"
      type="button"
      :aria-description="explanation"
      @click="emit('details')"
    >
      <UsageFacts
        :facts="facts"
        summary
      />
    </button>
    <ScreenLink
      v-if="timeline"
      :href="timeline"
      >{{ t('analytics.timeline.section') }}</ScreenLink
    >
  </div>
  <McpUsageNote
    v-else-if="usage?.mcp?.writes"
    :counts="usage.mcp"
    :measured="false"
    :dimension="mcpDimension"
    :value="usage.work_item_id"
  />
</template>

<style scoped>
.usage-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: baseline;
  font: var(--font-detail);
}

/* A line of text and not a control: it gives back the height a button is given, and takes only
   the ink under the pointer. */
.usage-line {
  display: flex;
  align-items: center;
  max-width: 100%;
  min-block-size: var(--size-control-inline);
  padding: 0;
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: start;
  background: none;
  border-radius: var(--radius-status);
  cursor: pointer;

  &:hover {
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: 2px;
  }
}
</style>
