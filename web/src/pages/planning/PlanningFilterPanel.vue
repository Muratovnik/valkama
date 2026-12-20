<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import PlanningClosedDays from '@/pages/planning/PlanningClosedDays.vue'
import PlanningFilterGroup from '@/pages/planning/PlanningFilterGroup.vue'
import PlanningPeriod from '@/pages/planning/PlanningPeriod.vue'

import { filterIndicator } from '@/features/work-filter/filterOptions.ts'
import { useWorkFilter } from '@/features/work-filter/useWorkFilter.ts'

import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import FacetFilterChips from '@/shared/ui/FacetFilterChips.vue'
import FilterDrawer from '@/shared/ui/FilterDrawer.vue'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  categories: readonly NonNullable<WorkItemBrief['state']>['category'][]
  held: number | null
  items: readonly WorkItemBrief[]
}>()
const emit = defineEmits<{ apply: []; cancel: [] }>()
const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()
const draft = defineModel<WorkFilter>('filter', { required: true })
const work = useWorkFilter({
  filter: draft,
  items: () => props.items,
  categories: () => props.categories,
  held: () => props.held,
})
const period = useTemplateRef<HTMLElement>('period')
function focusPeriod() {
  placeFocus(period.value?.querySelector('button'))
}
// Value chips keep the include/exclude control even when their group is collapsed.
const valueChips = computed(() => work.chips.value.filter((chip) => chip.operator))
const conditions = computed(() => work.source.conditions?.()?.rows)
function pick(key: string, facet: string | null) {
  work.pick(key, facet, draft.value.text)
}
const reversed = computed(
  () => draft.value.closed?.period === 'custom' && draft.value.closed.from > draft.value.closed.to,
)
const stages = computed(
  () =>
    new Set(
      props.items.filter((item) => item.kind === 'stage').map((item) => `goal:${item.reference}`),
    ),
)
const containers = computed(() => work.source.values('goal').rows)
const groups = computed(() =>
  work.source.facets().flatMap(({ id, name }) => {
    if (id === 'goal')
      return ['goal', 'stage'].map((kind) => ({
        id,
        name: t(`workItem.kind.${kind}`),
        searchable: true,
        values: (): ReturnType<typeof work.source.values> => ({
          rows: containers.value.filter((row) => stages.value.has(row.key) === (kind === 'stage')),
        }),
      }))
    return [
      {
        id,
        name,
        searchable: ['holder', 'labels', 'project'].includes(id),
        values: () => work.source.values(id),
      },
    ]
  }),
)
</script>
<template>
  <FilterDrawer
    v-model:open="open"
    :disabled="reversed"
    @apply="emit('apply')"
    @cancel="emit('cancel')"
  >
    <span
      v-if="work.labelSummary.value"
      class="label-summary"
      >{{ work.labelSummary.value }}</span
    >
    <FacetFilterChips
      class="draft-chips"
      :aria-description="work.labelSummary.value"
      :chips="valueChips"
      :label="t('workItem.filter.tokens')"
      bounded
      @remove="work.remove"
      @negate="work.negate"
      @leave="focusPeriod"
    />

    <div
      ref="period"
      class="filter-line"
    >
      <PlanningPeriod v-model:filter="draft" />
      <PlanningClosedDays v-model:filter="draft" />
    </div>
    <div class="filter-line">
      <ToggleChip
        v-for="row in conditions"
        :key="row.key"
        :indicator="filterIndicator(row, 'bar')"
        :aria-label="row.name ?? row.text"
        :pressed="!!row.selected"
        @toggle="pick(row.key, null)"
        >{{ row.text }}</ToggleChip
      >
    </div>
    <VDisclosure trailing
      ><template #summary>{{ t('workItem.filter.help') }}</template>
      <p class="filter-rules">{{ t('workItem.filter.rules') }}</p></VDisclosure
    >
    <PlanningFilterGroup
      v-for="group in groups"
      :key="group.name"
      :name="group.name"
      :searchable="group.searchable"
      :values="group.values"
      @pick="pick($event, group.id)"
      @choose="work.choose"
    />
  </FilterDrawer>
</template>
<style scoped>
.filter-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.label-summary {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.draft-chips {
  flex: none;
}

.filter-rules {
  margin: 0;
  color: var(--color-text-muted);
}
</style>
