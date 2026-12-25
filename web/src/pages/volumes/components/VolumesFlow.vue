<script setup lang="ts">
/**
 * How work flowed in the period: how many tasks came in and came to a close, the owner's
 * decisions made in the interface and the commits of a known repository, for the whole period
 * and day by day, newest first, the days adding up to the period's figures. The recent pace
 * has its own rolling window, which stays put when the selected dates change.
 *
 * The days' table scrolls in its own frame where a long period has more days than its room. Each
 * day's row carries `data-day`; each figure `data-measure`, its scaled bar `data-flow-bar`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useVolumesWords } from '@/pages/volumes/composables/useVolumesWords.ts'

import { useChainForecast } from '@/widgets/work-item-inspector/utils/useChainForecast.ts'

import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { dayFrom, localDay } from '@/shared/lib/periodDays.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'

const props = defineProps<{
  flow: Volumes['flow']
  /** The moment the page was read at, whose day the pace counts to. */
  now: Date
  period: Volumes['period']
}>()

const { d, n, t } = useI18n()
const words = useVolumesWords()
const selectedPeriod = computed(() =>
  t('volumes.flow.selectedPeriod', { range: words.dateRange(props.period) }),
)

const forecast = useChainForecast(
  () => props.flow.pace,
  () => localDay(props.now),
  'volumes.flow.recentFacts',
)

const { pace, verdict } = forecast

const MEASURES = ['created', 'closed', 'decisions', 'commits'] as const

const totals = computed(() =>
  MEASURES.map((measure) => ({
    measure,
    label: t(`volumes.flow.${measure}`),
    count: props.flow.totals[measure],
  })),
)

/** The days newest first, as a reader looks back from today. */
const days = computed(() =>
  [...props.flow.days].reverse().map((day) => ({ ...day, label: d(dayFrom(day.day), 'weekDay') })),
)
/** A shared scale for task counts; decisions and commits have their own units. */
const peaks = computed(() => {
  const top = { created: 0, closed: 0, decisions: 0, commits: 0 }
  for (const day of props.flow.days) {
    for (const key of MEASURES) top[key] = Math.max(top[key], day[key])
  }
  top.created = top.closed = Math.max(top.created, top.closed)
  return top
})

function barWidth(day: (typeof days.value)[number], measure: (typeof MEASURES)[number]) {
  const peak = peaks.value[measure]
  return peak ? `${(100 * day[measure]) / peak}%` : '0%'
}

const emptyWords = computed(() => ({ empty: t('volumes.flow.empty') }))
</script>

<template>
  <section
    class="volumes-flow"
    :aria-label="t('volumes.flow.label')"
  >
    <h2 class="volumes-heading">{{ t('volumes.flow.label') }}</h2>
    <h3 class="volumes-part-heading">
      {{ selectedPeriod }}
    </h3>
    <dl class="volumes-flow-totals">
      <div
        v-for="total in totals"
        :key="total.measure"
        class="volumes-flow-total"
        :data-measure="total.measure"
      >
        <dt class="volumes-flow-total-name">{{ total.label }}</dt>
        <dd class="volumes-figure volumes-flow-total-figure">{{ n(total.count) }}</dd>
      </div>
    </dl>
    <div
      v-if="pace || verdict"
      class="volumes-flow-recent"
      data-region="pace"
    >
      <h3 class="volumes-part-heading">{{ t('volumes.flow.recentPace') }}</h3>
      <p
        v-if="pace"
        class="volumes-flow-pace"
      >
        {{ pace }}
      </p>
      <p
        v-if="verdict"
        class="volumes-flow-pace"
      >
        {{ verdict }}
      </p>
    </div>
    <ChartTable
      class="volumes-flow-days"
      :empty="!days.length"
      :label="t('volumes.flow.byDay')"
      :words="emptyWords"
    >
      <thead>
        <tr>
          <th
            scope="col"
            class="chart-cell chart-heading"
          >
            {{ t('volumes.flow.day') }}
          </th>
          <th
            v-for="total in totals"
            :key="total.measure"
            scope="col"
            class="chart-cell chart-heading"
            data-numeric="true"
          >
            {{ total.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="day in days"
          :key="day.day"
          :data-day="day.day"
        >
          <th
            scope="row"
            class="chart-cell chart-name"
          >
            {{ day.label }}
          </th>
          <td
            v-for="measure in MEASURES"
            :key="measure"
            class="chart-cell volumes-figure"
            data-numeric="true"
            :data-measure="measure"
          >
            <span
              class="volumes-flow-track"
              aria-hidden="true"
            >
              <span
                class="volumes-flow-level"
                :style="{ width: barWidth(day, measure) }"
                data-flow-bar
              />
            </span>
            {{ n(day[measure]) }}
          </td>
        </tr>
      </tbody>
    </ChartTable>
  </section>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
.volumes-flow {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

/* The period's four figures in a row, each its name over its figure, wrapping on a phone. */
.volumes-flow-totals {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-6);
  margin: 0;
}

.volumes-flow-total {
  display: grid;
}

.volumes-flow-total-name {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.volumes-flow-total-figure {
  margin: 0;
  font: var(--font-heading);
}

.volumes-flow-pace {
  margin: 0;
  color: var(--color-text-muted);
}

.volumes-flow-recent {
  display: grid;
  gap: var(--space-1);
  padding-block: var(--space-2);
}

.volumes-flow-days .volumes-figure[data-measure] {
  position: relative;
}

.volumes-flow-track {
  position: absolute;
  inset-block-end: 0;
  inset-inline: var(--space-2) max(var(--space-2), var(--chart-table-padding-reduced));
  display: flex;
  justify-content: flex-end;
  height: var(--space-1);
}

.volumes-flow-level {
  background: var(--color-text-tertiary);
  border-radius: var(--radius-control);
}

/* A long period's days scroll in the table's own frame rather than lengthening the page. */
.volumes-flow-days {
  position: relative;
  max-block-size: 24rem;
  overflow: auto;
}
</style>
