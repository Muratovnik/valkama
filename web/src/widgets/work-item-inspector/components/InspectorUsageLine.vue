<script setup lang="ts">
/**
 * How much work the item took, in the summary under its facts: the time, the estimated cost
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
import { itemTimelineLink } from '@/widgets/work-item-inspector/utils/analyticsLink.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { isEstimated, useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import ScreenLink from '@/shared/ui/ScreenLink.vue'

const props = defineProps<{ separateAgentTotals?: boolean }>()
const emit = defineEmits<{ details: [] }>()

const { t } = useI18n()
const { agentTime, itemCost, notes, pricingGap, sideBySide, time, tokenFigure } = useUsageWords()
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

/** Keep the meaning with each reading, even when the first one is missing. */
const facts = computed(() => {
  const shown = usage.value
  if (!shown) return []
  const label = t(shown.scope === 'item' ? 'workItem.usage.work' : 'workItem.usage.workTree')
  const agents = !props.separateAgentTotals && sideBySide(shown) ? agentTime(shown) : ''
  return [
    { key: 'time', text: time(shown.elapsed_seconds, isEstimated(shown)), label },
    { key: 'agents', text: agents, label: t('workItem.usage.allAgents') },
    { key: 'cost', text: itemCost(shown), label: t('workItem.usage.cost') },
    {
      key: 'tokens',
      text: props.separateAgentTotals ? '' : tokenFigure(shown.tokens),
      label: t('workItem.usage.tokensLabel'),
    },
  ].filter((fact) => fact.text)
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
      <span
        class="usage-facts metric-group"
        :class="{ paired: separateAgentTotals }"
      >
        <span
          v-for="fact in facts"
          :key="fact.key"
          class="metric"
          :data-fact="fact.key"
        >
          <span class="metric-label">{{ fact.label }}&nbsp;</span>
          <span class="metric-value">{{ fact.text }}</span>
        </span>
      </span>
      <span
        v-if="usage?.unpriced_tokens"
        class="usage-price-note"
        >{{ pricingGap(usage) }}</span
      >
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

<style scoped src="@/shared/ui/metricGroup.css"></style>
<style scoped>
.usage-actions {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  font: var(--font-detail);
}

.usage-facts {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.usage-price-note {
  display: block;
  margin-block-start: var(--space-2);
}

@container drawer (width >= 640px) {
  .usage-facts:not(.paired) {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.usage-line {
  display: block;
  width: 100%;
  min-block-size: var(--size-control-inline);
  padding: var(--space-2) 0;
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
