<script setup lang="ts">
/**
 * The waits of the period: first what waited, ranked, then how long every run stood in each state.
 * The ranking opens on the tasks and their sessions, those that waited for a person first
 * (`WaitsByWork`), and can be read by state, tool, command, program or hook instead. Its heading
 * and its controls stand from the first moment of the read, so what lands moves neither.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import PanelLevel from '@/pages/analytics/components/PanelLevel.vue'
import SectionScope from '@/pages/analytics/components/SectionScope.vue'
import TimelineScopeSelect from '@/pages/analytics/components/TimelineScopeSelect.vue'
import WaitsByWork from '@/pages/analytics/components/WaitsByWork.vue'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import { momentSpan, timelineDays, timelinePageAddress } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView, TimelineSelection } from '@/shared/api/analyticsAddress.ts'
import { reportAnalyticsUse } from '@/shared/api/analyticsUses.ts'
import { fetchWaits, WAIT_GROUPS } from '@/shared/api/analyticsWaitsApi.ts'
import type { WaitExample, WaitGroup, WaitReport } from '@/shared/api/analyticsWaitsApi.ts'
import type { OperatingScope } from '@/shared/api/platformRoute.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import RankedBars from '@/shared/ui/RankedBars.vue'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{
  refreshes: number
  view: AnalyticsView
  projectId?: string | null
  routeScope?: OperatingScope
  space?: string | null
  stateBytes?: number
}>()
const emit = defineEmits<{ selection: [selection: TimelineSelection | undefined] }>()
const { d, n, t } = useI18n()
const moment = useMoment()
const words = useSpendingWords()
reportAnalyticsUse('waits_open')
const columns = ['name', 'held', 'background', 'ran', 'count', 'median', 'p90', 'longest'] as const
const grouping = ref<WaitGroup>('work')
const options = computed(() =>
  WAIT_GROUPS.map((value) => ({ value, label: t(`analytics.waits.groups.${value}`) })),
)
const filters = computed(() => ({
  ...props.view.filters,
  ...(props.projectId ? { project: [props.projectId] } : {}),
}))
const reading = ref(false)
const failed = ref(false)
const noPeriod = ref(false)
const reload = ref(0)
const data = shallowRef<WaitReport | null>(null)
const identity = computed(() =>
  JSON.stringify([
    props.view.timeline,
    props.view.period,
    props.view.from,
    props.view.to,
    filters.value,
    props.space,
  ]),
)
watch(
  [identity, grouping, () => props.refreshes, reload],
  async ([key], previous, cleanup) => {
    if (key !== previous?.[0]) data.value = null
    failed.value = false
    reading.value = false
    const bounds = periodBounds(props.view, new Date())
    noPeriod.value = !bounds
    if (!bounds) return
    const controller = new AbortController()
    cleanup(() => controller.abort())
    reading.value = true
    try {
      const report = await fetchWaits(
        {
          ...bounds,
          by: grouping.value,
          filters: filters.value,
          selection: props.view.timeline,
          space: props.space,
        },
        controller.signal,
      )
      if (!controller.signal.aborted) data.value = report
    } catch {
      if (!controller.signal.aborted) failed.value = true
    } finally {
      if (!controller.signal.aborted) reading.value = false
    }
  },
  { immediate: true },
)

function chooseGroup(value: string) {
  const group = WAIT_GROUPS.find((entry) => entry === value)
  if (group) grouping.value = group
}

const durationUnit = ref<'compact' | 'seconds'>('compact')
const durationUnits = computed(() =>
  (['compact', 'seconds'] as const).map((value) => ({
    value,
    label: t(`analytics.waits.durationUnits.${value}`),
  })),
)
const seconds = (value: number) =>
  t('analytics.waits.seconds', { value: n(value, { maximumFractionDigits: 6 }) })
/** A span in the chosen format; compact, a span under a minute takes two figures: «1.3 s». */
function elapsedWords(value: number | null) {
  if (value === null) return '—'
  if (durationUnit.value === 'seconds') return seconds(value)
  if (value >= 60) return words.duration(value)
  return t('analytics.waits.seconds', { value: n(value, { maximumSignificantDigits: 2 }) })
}
const stateName = (state: string) => t(`analytics.timeline.states.${state}`)
const stateRows = computed(() =>
  Object.entries(data.value?.seconds_by_state ?? {}).map(([state, elapsed]) => ({
    key: state,
    label: stateName(state),
    value: elapsed,
    valueText: elapsedWords(elapsed),
    detail: seconds(elapsed),
  })),
)
const displaysNumber = (column: (typeof columns)[number]) => column !== 'name'
const groupName = (key: string) => (data.value?.by === 'state' ? stateName(key) : key)
const emptyRanking = computed(() => {
  const coverage = data.value?.coverage
  if (coverage?.total === 0) return { empty: t('analytics.waits.noRuns') }
  if (coverage?.current === 0) return { empty: t('analytics.waits.unmeasured') }
  if (coverage && coverage.current < coverage.total)
    return { empty: t('analytics.waits.emptyIncomplete') }
  return {
    empty: t(stateRows.value.length ? 'analytics.waits.emptyGroup' : 'analytics.waits.empty'),
  }
})
/** Each grouping's heading, which by work names the order the rows stand in. */
const RANKINGS = ['analytics.waits.byWork.ranking', 'analytics.waits.ranking'] as const
const ranking = computed(() => t(RANKINGS[grouping.value === 'work' ? 0 : 1]))
const rankings = computed(() => RANKINGS.map((key) => t(key)))
const byWork = computed(() =>
  grouping.value === 'work' && data.value?.by === 'work' ? data.value : null,
)
/** Nothing of the chosen grouping stands: its first read, or the first under another one. */
const firstRead = computed(() => reading.value && data.value?.by !== grouping.value)
const measuredCount = (group: WaitReport['groups'][number]) =>
  group.holding_measured === group.count
    ? n(group.count)
    : t('analytics.waits.measured', { measured: n(group.holding_measured), total: n(group.count) })
const exampleLabel = (example: WaitExample) =>
  `${elapsedWords(example.held)} · ${moment(example.at)}`
const about = computed(() => [t('analytics.waits.about.ended'), t('analytics.waits.about.person')])

/** Give the exact instant a short interval on either side, with a day as a clock-change fallback. */
function exampleHref(example: WaitExample) {
  const at = Date.parse(example.at)
  const side = 5 * 60_000
  const span = momentSpan(new Date(at - side), new Date(at + side))
  const period = span.from < span.to ? span : timelineDays(example.at, example.at)
  return timelinePageAddress(
    {
      scope: 'session',
      references: [example.session_id],
      focus: { agentId: example.agent_id, callId: example.call_id },
    },
    period,
    example.at,
    props.routeScope,
  )
}
/** An example in the table by work, whose rows need the width a year would take. */
const exampleLink = (example: WaitExample) => ({
  href: exampleHref(example),
  label: `${elapsedWords(example.held)} · ${d(new Date(example.at), 'day')}`,
})
</script>

<template>
  <PanelLevel
    level="section"
    :title="t('analytics.waits.section')"
    :about="about"
  >
    <template #beside>
      <SectionScope />
    </template>
    <div class="waits-panel">
      <TimelineScopeSelect
        :view="view"
        :state-bytes="stateBytes"
        allow-all
        @selection="(selection) => emit('selection', selection)"
      />
      <DataEmptyState
        v-if="noPeriod"
        :title="t('analytics.timeline.noPeriod')"
        compact
      />
      <div
        v-if="failed"
        role="status"
      >
        {{ t('analytics.waits.failed') }}
        <VButton
          variant="text"
          size="compact"
          @click="reload++"
          >{{ t('analytics.timeline.retry') }}</VButton
        >
      </div>
      <PanelLevel
        level="group"
        :title="ranking"
        :titles="rankings"
      >
        <template #actions="{ size, wrap }">
          <SegmentedControl
            v-model="durationUnit"
            :size="size"
            :wrap="wrap"
            :label="t('analytics.waits.durationUnits.label')"
            :options="durationUnits"
          />
          <ChoiceSelect
            class="waits-group"
            :model-value="grouping"
            :options="options"
            :label="t('analytics.waits.group')"
            @update:model-value="chooseGroup"
          />
        </template>
        <WaitPlace
          form="rows"
          :waiting="firstRead"
        >
          <WaitsByWork
            v-if="byWork"
            :key="identity"
            :example="exampleLink"
            :groups="byWork.groups"
            :label="ranking"
            :span="elapsedWords"
            :state-name="stateName"
            :empty-words="emptyRanking"
          />
          <ChartTable
            v-else-if="data && data.by === grouping"
            :empty="!data.groups.length"
            :label="ranking"
            :words="emptyRanking"
          >
            <thead>
              <tr>
                <th
                  v-for="column in columns"
                  :key="column"
                  scope="col"
                  class="chart-cell chart-heading"
                  :data-numeric="displaysNumber(column)"
                >
                  {{ t(`analytics.waits.${column}`) }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="group in data.groups"
                :key="group.group"
              >
                <th
                  scope="row"
                  class="chart-cell chart-name"
                >
                  {{ groupName(group.group) }}
                </th>
                <td
                  class="chart-cell"
                  data-numeric="true"
                >
                  {{ elapsedWords(group.held) }}
                </td>
                <td
                  class="chart-cell"
                  data-numeric="true"
                >
                  {{ elapsedWords(group.held_background) }}
                </td>
                <td
                  class="chart-cell"
                  data-numeric="true"
                >
                  {{ elapsedWords(group.ran) }}
                </td>
                <td
                  class="chart-cell"
                  data-numeric="true"
                >
                  {{ measuredCount(group) }}
                </td>
                <td
                  class="chart-cell"
                  data-numeric="true"
                >
                  {{ elapsedWords(group.median) }}
                </td>
                <td
                  class="chart-cell"
                  data-numeric="true"
                >
                  {{ elapsedWords(group.p90) }}
                </td>
                <td
                  class="chart-cell"
                  data-numeric="true"
                >
                  <ScreenLink
                    v-if="group.longest[0]"
                    :href="exampleHref(group.longest[0])"
                  >
                    {{ exampleLabel(group.longest[0]) }}
                  </ScreenLink>
                  <span v-else>—</span>
                </td>
              </tr>
            </tbody>
          </ChartTable>
        </WaitPlace>
        <p
          v-if="data"
          class="waits-note"
          data-part="waits-coverage"
        >
          {{ t('analytics.waits.coverage', data.coverage) }}
        </p>
      </PanelLevel>
      <PanelLevel
        v-if="stateRows.length"
        level="group"
        :title="t('analytics.waits.states')"
      >
        <RankedBars
          :label="t('analytics.waits.states')"
          :rows="stateRows"
          :words="{
            category: t('analytics.waits.groups.state'),
            value: t('analytics.waits.held'),
            empty: t('analytics.waits.empty'),
          }"
        />
      </PanelLevel>
    </div>
  </PanelLevel>
</template>

<style scoped>
.waits-panel {
  display: grid;
  gap: var(--space-section-part);
  min-inline-size: 0;
}

.waits-group {
  justify-self: start;
}

.waits-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>

<style scoped src="@/shared/ui/chartTable.css"></style>
