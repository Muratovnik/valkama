<script setup lang="ts">
/**
 * The Work filter's panel: the period, the quick filters and every facet as one kind of chips.
 *
 * It holds a draft, so a run of presses writes the address once, on Apply. What is chosen is said
 * by the chips themselves: a list of the chosen over them said it twice, and pushed every chip
 * down as the first one was pressed.
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import PlanningClosedDays from '@/pages/planning/PlanningClosedDays.vue'
import PlanningFilterGroup from '@/pages/planning/PlanningFilterGroup.vue'
import PlanningPeriod from '@/pages/planning/PlanningPeriod.vue'

import { useWorkFilter } from '@/features/work-filter/useWorkFilter.ts'

import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'
import { withoutTokens } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import FilterDrawer from '@/shared/ui/FilterDrawer.vue'

const props = defineProps<{
  categories: readonly NonNullable<WorkItemBrief['state']>['category'][]
  items: readonly WorkItemBrief[]
  /** The work is still being read: its facets stand in their places and wait inside. */
  reading: boolean
}>()
const emit = defineEmits<{ apply: []; cancel: [] }>()
const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()
const periodId = useId()
const draft = defineModel<WorkFilter>('filter', { required: true })
const work = useWorkFilter({
  filter: draft,
  items: () => props.items,
  categories: () => props.categories,
  reading: () => props.reading,
})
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
/** The facets a reader looks a value up in by its name. */
const NAMED = ['holder', 'labels', 'project'] as const
const nameOf = (id: string) => {
  const named = NAMED.find((facet) => facet === id)
  return named && t(`workItem.filter.names.${named}`)
}
const quick = computed(() => ({
  name: t('workItem.filter.quick'),
  search: undefined,
  /** A press takes a condition in and out, which its outline says. */
  hint: undefined,
  turn: (key: string) => work.turn(key, null),
  values: () => ({ rows: work.source.conditions?.()?.rows ?? [] }),
}))
const groups = computed(() => [
  quick.value,
  ...work.source.facets().flatMap(({ id, name }) => {
    const turned = { hint: work.turnHint, turn: (key: string) => work.turn(key, id) }
    if (id === 'goal')
      return (['goal', 'stage'] as const).map((kind) => ({
        name: t(`workItem.kind.${kind}`),
        search: t(`workItem.filter.names.${kind}`),
        ...turned,
        values: (): ReturnType<typeof work.source.values> => ({
          waits: props.reading,
          rows: containers.value.filter((row) => stages.value.has(row.key) === (kind === 'stage')),
        }),
      }))
    return [{ name, search: nameOf(id), ...turned, values: () => work.source.values(id) }]
  }),
])
</script>
<template>
  <FilterDrawer
    v-model:open="open"
    :disabled="reversed"
    :empty="!work.count.value"
    @apply="emit('apply')"
    @cancel="emit('cancel')"
    @reset="draft = withoutTokens(draft)"
  >
    <div
      class="filter-period"
      role="group"
      :aria-labelledby="periodId"
    >
      <span
        :id="periodId"
        class="filter-period-name"
        >{{ t('workItem.filter.period') }}</span
      >
      <PlanningPeriod v-model:filter="draft" />
      <PlanningClosedDays v-model:filter="draft" />
    </div>
    <PlanningFilterGroup
      v-for="group in groups"
      :key="group.name"
      :name="group.name"
      :press-hint="group.hint"
      :search="group.search"
      :values="group.values"
      @pick="group.turn"
      @choose="work.choose"
    />
  </FilterDrawer>
</template>
<style scoped>
/* Named as the facets under it are, and its choice as far from the name as their chips. */
.filter-period {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.filter-period-name {
  flex: 0 0 100%;
  color: var(--color-text-muted);
  font: var(--font-disclosure);
}
</style>
