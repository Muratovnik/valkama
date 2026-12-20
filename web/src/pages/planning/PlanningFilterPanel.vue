<script setup lang="ts">
import { computed, onMounted, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener } from '@vueuse/core'

import PlanningClosedDays from '@/pages/planning/PlanningClosedDays.vue'
import PlanningFilterGroup from '@/pages/planning/PlanningFilterGroup.vue'
import PlanningPeriod from '@/pages/planning/PlanningPeriod.vue'

import { filterIndicator } from '@/features/work-filter/filterOptions.ts'
import { useWorkFilter } from '@/features/work-filter/useWorkFilter.ts'

import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import FacetFilterChips from '@/shared/ui/FacetFilterChips.vue'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  categories: readonly NonNullable<WorkItemBrief['state']>['category'][]
  filter: WorkFilter
  held: number | null
  items: readonly WorkItemBrief[]
}>()
const emit = defineEmits<{ close: [filter?: WorkFilter] }>()
const { t } = useI18n()
const draft = shallowRef(props.filter)
const work = useWorkFilter({
  filter: draft,
  items: () => props.items,
  categories: () => props.categories,
  held: () => props.held,
})
const panel = useTemplateRef('panel')
function focusPanel() {
  placeFocus(panel.value?.querySelector('button'))
}
onMounted(focusPanel)
useEventListener(panel, 'keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  event.stopPropagation()
  event.preventDefault()
  emit('close')
})
// The period and simple switches already show their draft state. Value chips
// also carry the include/exclude control, even when their group is collapsed.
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
  <section
    ref="panel"
    class="filter-panel"
    :aria-label="t('workItem.filter.conditions')"
  >
    <div class="filter-head">
      <h2 class="panel-title">{{ t('workItem.filter.conditions') }}</h2>
      <VButton
        variant="ghost"
        @click="emit('close')"
        >{{ t('workItem.filter.cancel') }}</VButton
      >
    </div>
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
      @leave="focusPanel"
    />
    <div class="filter-body">
      <div class="filter-line">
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
      <p class="filter-rules">{{ t('workItem.filter.rules') }}</p>
      <PlanningFilterGroup
        v-for="group in groups"
        :key="group.name"
        :name="group.name"
        :searchable="group.searchable"
        :values="group.values"
        @pick="pick($event, group.id)"
        @choose="work.choose"
      />
    </div>
    <VButton
      variant="primary"
      :disabled="reversed"
      @click="emit('close', draft)"
      >{{ t('workItem.filter.apply') }}</VButton
    >
  </section>
</template>
<style scoped>
.filter-panel {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0;
  z-index: 121;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: min(100%, 26rem);
  padding: var(--space-3);
  background: var(--color-surface);
  box-shadow: var(--shadow-overlay);
}

.filter-head,
.filter-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.filter-head {
  justify-content: space-between;

  .panel-title {
    margin: 0;
    font: var(--font-control);
  }
}

.label-summary {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.filter-panel .draft-chips {
  flex: none;
}

.filter-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-1);
  overflow: auto;

  & > * {
    flex: none;
  }
}

.filter-rules {
  margin: 0;
  color: var(--color-text-muted);
}
</style>
