<script setup lang="ts">
/**
 * How agents' own estimates went, under the done work the page's estimates are judged by: one line
 * saying whether tasks take longer or less than planned, what was left out of the comparison, and
 * one table of the closed tasks with a plan, all of them, by model and effort, and by project and
 * kind. A row of too few tasks (`min_pairs`) says so in place of its figures. The line over it says
 * that what goals have left does not rest on these estimates.
 *
 * Each row carries `data-level`: `total`, `model` or `project_kind`.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useVolumesWords } from '@/pages/volumes/composables/useVolumesWords.ts'

import { useTableFit } from '@/widgets/section-table/composables/useTableFit.ts'

import { CLOSED_SHARE } from '@/shared/api/planFactApi.ts'
import type { PlanFactComparison, PlanFactFigures } from '@/shared/api/planFactApi.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'

const props = defineProps<{ state: PlatformUiState<PlanFactComparison> }>()
const emit = defineEmits<{ retry: [] }>()

const COLUMNS = ['ratio', 'within', 'miss', 'median', 'most'] as const

const { n, t, te } = useI18n()
const words = useVolumesWords()

const read = computed(() => (props.state.status === 'ready' ? props.state.payload : null))

function figuresOf(row: PlanFactFigures): string[] | null {
  const { calendar_seconds: calendar, fact_to_plan: ratio, typical_miss: miss } = row
  const { within_twice: within } = row
  if (calendar === null || ratio === null || miss === null || within === null) return null
  return [
    n(ratio, 'percent'),
    n(within, 'percent'),
    t('volumes.planFact.times', { times: n(miss, { maximumFractionDigits: 1 }) }),
    words.span(calendar.median),
    words.span(calendar.p85),
  ]
}

function modelName({ model, effort }: PlanFactComparison['by_model'][number]) {
  const known = `analytics.values.effort.${effort}`
  return [
    model ?? t('volumes.planFact.noModel'),
    effort !== null && te(known) ? t(known) : (effort ?? ''),
  ]
    .filter(Boolean)
    .join(' · ')
}

const line = (level: string, name: string, row: PlanFactFigures) => ({
  level,
  name,
  pairs: n(row.pairs),
  figures: figuresOf(row),
})

const groups = computed(() => {
  const shown = read.value
  if (!shown?.total.pairs) return []
  return [
    {
      key: 'total',
      label: '',
      rows: [line('total', t('volumes.planFact.total'), shown.total)],
    },
    {
      key: 'model',
      label: t('volumes.planFact.byModel'),
      rows: shown.by_model.map((row) => line('model', modelName(row), row)),
    },
    {
      key: 'project_kind',
      label: t('volumes.planFact.byKind'),
      rows: shown.by_project_kind.map((row) => line('project_kind', words.groupName(row), row)),
    },
  ]
})

/** How much of its plan a task usually takes, or that there are too few to say. */
const verdict = computed(() => {
  const shown = read.value
  if (!shown?.total.pairs) return ''
  const { fact_to_plan: ratio, pairs } = shown.total
  return ratio === null
    ? t('volumes.planFact.few', { count: n(pairs), least: n(shown.min_pairs) })
    : t('volumes.planFact.usual', { share: n(ratio, 'percent') })
})

const leftOut = computed(() => {
  const shown = read.value
  if (!shown) return ''
  return [
    shown.without_plan && t('volumes.planFact.noPlan', { count: n(shown.without_plan) }),
    shown.after_work && t('volumes.planFact.afterWork', { count: n(shown.after_work) }),
  ]
    .filter(Boolean)
    .join(' ')
})

const root = useTemplateRef<HTMLElement>('root')
/** Its headings at their longest words where that brings every column into the frame. */
const fit = useTableFit(root, [() => groups.value], () => ({
  steps: ['one', 'least'],
  otherwise: 'one',
}))

const emptyWords = computed(() => ({
  empty: t(read.value?.since === null ? 'volumes.planFact.none' : 'volumes.planFact.noneClosed'),
  emptyDescription: t('volumes.planFact.noneWhy'),
}))
</script>

<template>
  <section
    ref="root"
    class="volumes-plan-fact volumes-figures"
    :aria-label="t('volumes.planFact.label')"
    :data-fit="fit"
  >
    <h3 class="volumes-plan-fact-heading">{{ t('volumes.planFact.label') }}</h3>
    <PlatformStatePanel
      outline="rows"
      :state="state"
      compact
      @retry="emit('retry')"
    >
      <div class="volumes-plan-fact-shown">
        <p
          v-if="verdict"
          class="volumes-plan-fact-verdict"
          data-region="plan-fact-verdict"
        >
          {{ verdict }}
        </p>
        <p class="volumes-subheading">{{ t('volumes.planFact.about') }}</p>
        <ChartTable
          :empty="!groups.length"
          :label="t('volumes.planFact.label')"
          :words="emptyWords"
        >
          <thead>
            <tr>
              <th
                scope="col"
                class="chart-cell chart-heading"
              >
                {{ t('volumes.planFact.group') }}
              </th>
              <th
                v-for="column in ['pairs', ...COLUMNS]"
                :key="column"
                scope="col"
                class="chart-cell chart-heading"
                data-numeric="true"
              >
                {{ t(`volumes.planFact.${column}`, { share: n(CLOSED_SHARE, 'percent') }) }}
              </th>
            </tr>
          </thead>
          <tbody
            v-for="group in groups"
            :key="group.key"
          >
            <tr v-if="group.label">
              <th
                scope="rowgroup"
                class="chart-cell volumes-plan-fact-group"
                :colspan="COLUMNS.length + 2"
              >
                {{ group.label }}
              </th>
            </tr>
            <tr
              v-for="(row, at) in group.rows"
              :key="at"
              :data-level="row.level"
            >
              <th
                scope="row"
                class="chart-cell chart-name"
              >
                {{ row.name }}
              </th>
              <td
                class="chart-cell volumes-figure"
                data-numeric="true"
              >
                {{ row.pairs }}
              </td>
              <template v-if="row.figures">
                <td
                  v-for="(figure, index) in row.figures"
                  :key="COLUMNS[index]"
                  class="chart-cell volumes-figure"
                  data-numeric="true"
                >
                  {{ figure }}
                </td>
              </template>
              <td
                v-else
                class="chart-cell volumes-plan-fact-little"
                :colspan="COLUMNS.length"
              >
                {{ t('volumes.planFact.little') }}
              </td>
            </tr>
          </tbody>
        </ChartTable>
        <p
          v-if="leftOut"
          class="volumes-subheading"
          data-region="plan-fact-left-out"
        >
          {{ leftOut }}
        </p>
      </div>
    </PlatformStatePanel>
  </section>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
.volumes-plan-fact,
.volumes-plan-fact-shown {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.volumes-plan-fact-heading {
  margin: 0;
  font: var(--font-name);
}

.volumes-plan-fact-verdict {
  margin: 0;
  font: var(--font-line);
}

.volumes-plan-fact-group {
  padding-block-start: var(--space-4);
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

.volumes-plan-fact-little {
  color: var(--color-text-tertiary);
}

[data-level='total'] > .chart-name {
  font-weight: 600;
}
</style>
