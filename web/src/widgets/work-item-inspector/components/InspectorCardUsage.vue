<script setup lang="ts">
/**
 * A card has one account of its work. A goal's tree includes cancelled items. Only when
 * cancellation changes the figures or coverage do its agent time and tokens need a separate
 * comparison. The clock and price still belong to the whole tree. The two reads can finish
 * at different times, so compare full amounts before substituting the breakdown.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorUsageLine from '@/widgets/work-item-inspector/components/InspectorUsageLine.vue'
import {
  itemAnalyticsLink,
  itemTimelineLink,
} from '@/widgets/work-item-inspector/utils/analyticsLink.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { ESTIMATE, isEstimated } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import { useGoalSpendWords } from '@/entities/work-item/composables/useGoalSpendWords.ts'
import { useGoalVolumes } from '@/entities/work-item/composables/useGoalVolumes.ts'

import { tokensAnew } from '@/shared/lib/tokensAnew.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

defineProps<{ expanded?: boolean }>()
const emit = defineEmits<{ details: [] }>()
const { t } = useI18n()
const words = useGoalSpendWords()
const usage = injectInspectorUsage()
const { rows } = useGoalVolumes({
  enabled: () => Boolean(usage?.readable() && usage.isContainer.value),
  ids: () => (usage ? [usage.reference()] : []),
  news: () => usage?.news(),
})

const row = computed(() =>
  usage?.isContainer.value ? rows.value.get(usage.reference()) : undefined,
)
/** The same work on the Analytics page: what it spent, then when it went. */
const links = computed(() => {
  const read = usage?.read.usage.value
  const identity = read?.work_item_id ?? row.value?.work_item_id
  if (!usage || !identity) return []
  const scope = usage.isContainer.value ? 'goal' : 'item'
  return [
    { key: 'report', href: itemAnalyticsLink(identity, read), label: t('workItem.usage.spending') },
    {
      key: 'timeline',
      href: itemTimelineLink(usage.reference(), scope, read),
      label: t('workItem.usage.timeline'),
    },
  ]
})
const tree = computed(() => {
  const read = usage?.read.usage.value
  return read?.scope === 'tree' &&
    (read.elapsed_seconds > 0 || read.estimated_api_cost_usd !== null)
    ? read
    : null
})
const mismatch = computed(() => {
  const all = row.value?.spent_with_cancelled
  const read = tree.value
  return Boolean(
    all &&
    read &&
    (all.agent_seconds !== read.agent_seconds ||
      tokensAnew(all.tokens) !== tokensAnew(read.tokens)),
  )
})
const figures = computed(() => {
  const goal = row.value
  if (!goal || mismatch.value) return []
  const parts = words.summary(goal, tree.value?.elapsed_seconds)
  if (parts.length === 1 && tree.value && !parts[0].figure.hint) return []
  return parts.map((part) => {
    const spent = part.key === 'spent' ? goal.spent : goal.spent_with_cancelled
    const estimate = spent.agent_seconds > 0 && isEstimated(spent) ? ESTIMATE : ''
    const label = part.key === 'spent' ? t('workItem.usage.excludingCancelled') : part.label
    return {
      ...part,
      label: parts.length === 1 ? t('workItem.usage.agentTotals') : label,
      text: estimate + part.figure.text,
      description: part.figure.hint || undefined,
    }
  })
})
</script>

<template>
  <InspectorUsageLine
    :separate-agent-totals="Boolean(tree && figures.length)"
    :expanded="expanded"
    @details="emit('details')"
  />
  <div
    v-if="figures.length || mismatch"
    class="goal-spend"
    data-part="goal-spend"
    data-hint-walk
  >
    <p
      v-if="mismatch"
      class="metric-label"
      role="status"
    >
      {{ t('workItem.usage.totalsDiffer') }}
    </p>
    <p
      v-if="figures.length > 1"
      class="goal-label"
    >
      {{ t('workItem.usage.agentTotals') }}
    </p>
    <dl
      v-if="figures.length"
      class="metric-group goal-measures"
    >
      <div
        v-for="part in figures"
        :key="part.key"
        v-tooltip.detail="part.figure.hint"
        class="metric"
        :data-spend="part.key"
        :aria-description="part.description"
      >
        <dt class="metric-label">{{ `${part.label} ` }}</dt>
        <dd class="metric-value">{{ part.text }}</dd>
      </div>
    </dl>
  </div>
  <div
    v-if="links.length"
    class="usage-links"
  >
    <ScreenLink
      v-for="link in links"
      :key="link.key"
      :data-card-analytics="link.key"
      :href="link.href"
      >{{ link.label }}</ScreenLink
    >
    <slot />
  </div>
</template>

<style scoped src="@/shared/ui/metricGroup.css"></style>
<style scoped>
.usage-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
  align-items: baseline;
  font: var(--font-detail);
}

.goal-spend {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  font: var(--font-detail);
}

.goal-label {
  margin: var(--space-2) 0 0;
  font: var(--font-row-title);
}

.goal-spend > .metric-label {
  margin: 0;
}

.goal-measures {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  width: 100%;

  & > :only-child {
    grid-column: 1 / -1;
  }
}
</style>
