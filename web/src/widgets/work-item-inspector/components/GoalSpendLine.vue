<script setup lang="ts">
/**
 * What a goal or a stage spent, on its card under the line of what its work took: both numbers
 * of the Volumes page's row for it, without the cancelled and with them, in that page's words
 * (`useGoalSpendWords`), so the goal reads the same on its card, in the Work list and on the
 * page. The line above is the whole tree's usage read, the cancelled work in it; this one says
 * how much of that the cancelled work took.
 *
 * It reads `goal-volumes` for the card alone, again with the card's other numbers, and only on a
 * goal or a stage of the store this service writes. A card without its row yet, or whose read
 * failed, has no line: a figure is never what a card waits on. A figure the read has no data for
 * is «—», its hint saying why. Each number carries `data-spend`: `spent` or `spent-all`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { itemTimelineLink } from '@/widgets/work-item-inspector/utils/analyticsLink.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'

import { useGoalSpendWords } from '@/entities/work-item/composables/useGoalSpendWords.ts'
import { useGoalVolumes } from '@/entities/work-item/composables/useGoalVolumes.ts'

import ScreenLink from '@/shared/ui/ScreenLink.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const { t } = useI18n()
const words = useGoalSpendWords()
const usage = injectInspectorUsage()
const timeline = computed(() =>
  usage ? itemTimelineLink(usage.reference(), 'goal', usage.read.usage.value) : '',
)

const { rows } = useGoalVolumes({
  enabled: () => Boolean(usage?.readable() && usage.isContainer.value),
  ids: () => (usage ? [usage.reference()] : []),
  news: () => usage?.news(),
})

const figures = computed(() => {
  const row = usage ? rows.value.get(usage.reference()) : undefined
  if (!row || !usage?.isContainer.value) return []
  return [
    { key: 'spent', label: t('volumes.goals.spent'), figure: words.spent(row.spent) },
    {
      key: 'spent-all',
      label: t('volumes.goals.spentAll'),
      figure: words.spent(row.spent_with_cancelled),
    },
    // A figure with nothing to explain has no description, so nothing empty is read out.
  ].map((part) => ({ ...part, description: part.figure.hint || undefined }))
})
</script>

<template>
  <div
    v-if="figures.length"
    class="goal-spend"
    data-part="goal-spend"
    data-hint-walk
  >
    <dl class="metric-group goal-measures">
      <div
        v-for="part in figures"
        :key="part.key"
        v-tooltip.detail="part.figure.hint"
        class="metric"
        :data-spend="part.key"
        :aria-description="part.description"
      >
        <dt class="metric-label">{{ part.label }}{{ ' ' }}</dt>
        <dd class="metric-value">{{ part.figure.text }}</dd>
      </div>
    </dl>
    <ScreenLink
      v-if="timeline"
      :href="timeline"
      >{{ t('analytics.timeline.section') }}</ScreenLink
    >
  </div>
</template>

<style scoped src="@/shared/ui/metricGroup.css"></style>
<style scoped>
.goal-spend {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  margin-block-start: var(--space-4);
  font: var(--font-detail);
}

.goal-measures {
  width: 100%;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
</style>
