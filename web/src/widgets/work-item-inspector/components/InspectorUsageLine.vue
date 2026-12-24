<script setup lang="ts">
/** Clock time and agent time differ when agents worked in parallel. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { saysAnything, useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

const props = defineProps<{ expanded?: boolean; separateAgentTotals?: boolean }>()
const emit = defineEmits<{ details: [] }>()

const { t } = useI18n()
const { durations, itemCost, notes, pricingGap, tokenFigure } = useUsageWords()
const read = injectInspectorUsage()?.read
const usage = computed(() => read?.usage.value ?? null)

/** Keep the meaning with each reading, even when the first one is missing. */
const facts = computed(() => {
  const shown = usage.value
  if (!shown || !saysAnything({ ...shown, seconds: shown.agent_seconds })) return []
  const label = t(shown.scope === 'item' ? 'workItem.usage.work' : 'workItem.usage.workTree')
  const { elapsed, agents } = durations(shown)
  return [
    { key: 'time', text: elapsed, label },
    {
      key: 'agents',
      text: props.separateAgentTotals ? '' : agents,
      label: t('workItem.usage.allAgents'),
    },
    {
      key: 'cost',
      text: itemCost(shown) || t('workItem.usage.noData'),
      label: t('workItem.usage.cost'),
    },
    {
      key: 'tokens',
      text: props.separateAgentTotals ? '' : tokenFigure(shown.tokens),
      label: t('workItem.usage.newTokens'),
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
    class="usage-summary"
  >
    <button
      class="usage-line"
      type="button"
      :aria-description="explanation"
      :aria-expanded="expanded"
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
          <span class="usage-reading">
            <span class="metric-value">{{ fact.text }}</span>
            <span
              v-if="fact.key === 'cost' && usage?.unpriced_tokens"
              class="metric-detail usage-price-note"
              >{{ pricingGap(usage) }}</span
            >
          </span>
        </span>
      </span>
    </button>
  </div>
</template>

<style scoped src="@/shared/ui/metricGroup.css"></style>
<style scoped>
.usage-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  container: card-usage / inline-size;
}

.usage-reading {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-inline-size: 0;
}

.usage-price-note {
  text-wrap: pretty;
}

.usage-facts {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

@container card-usage (width >= 44rem) {
  .usage-facts:not(.paired) {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.usage-line {
  display: block;
  justify-self: stretch;
  min-inline-size: 0;
  min-block-size: var(--size-control-inline);
  padding: var(--space-2) var(--space-fill-inset);
  margin-inline-start: calc(-1 * var(--space-fill-inset));
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: start;
  background: none;
  border-radius: var(--radius-status);
  cursor: pointer;

  &:hover {
    color: var(--color-text);
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: var(--space-half);
  }
}
</style>
