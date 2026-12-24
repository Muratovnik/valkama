<script setup lang="ts">
/**
 * What agents decided on their own, where a participation point let them go ahead without asking,
 * and the work they took up by assignment: one table of a period's decisions, newest first.
 *
 * The space and the project are the scope choice's, as Volumes and Participation take them: the
 * page has no choice of its own of either, so the scope is chosen once. Its own filters stand in a
 * period bar over the table (`PeriodBar`), which stays in place while the table scrolls in its own
 * frame (`DecisionsTable`): the period — today, this week, the past four weeks or days of the
 * reader's own — the group of decisions, a list where the bar is short, and one participation
 * point of the group. The page opens
 * on the decisions worth checking, those an agent made itself; the work the owner gave is a choice
 * beside it, and each group says how many it holds in the scope and the period, by the server's
 * counts. The view is the page's address: a reload or a pasted link reads the same view back.
 *
 * The read goes page after page (`useDecisionsRead`). Its first wait, its failure and an empty
 * view are the product's shared state panel under the bar: a view with no decision says «No
 * decisions match these filters», and the bar above it is how it is left.
 * A read of another view dims the last one until its first page lands; a refresh that fails keeps
 * what is shown and says so.
 *
 * The event and the card have separate links. Back from either keeps the report and its filters.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import DecisionsTable from '@/pages/decisions/components/DecisionsTable.vue'
import { useDecisionsRead } from '@/pages/decisions/composables/useDecisionsRead.ts'
import {
  DECISION_GROUPS,
  GROUP_POINTS,
  periodBounds,
  readView,
  writeView,
} from '@/pages/decisions/utils/decisionsView.ts'
import type { DecisionGroup, DecisionsView } from '@/pages/decisions/utils/decisionsView.ts'

import PeriodBar from '@/widgets/period-bar/components/PeriodBar.vue'
import PeriodRefresh from '@/widgets/period-bar/components/PeriodRefresh.vue'
import { useReportPeriod } from '@/widgets/period-bar/composables/useReportPeriod.ts'

import type { Decision } from '@/shared/api/decisionsApi.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { PERIODS } from '@/shared/lib/periodDays.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ReportRoom from '@/shared/ui/ReportRoom.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'

const props = withDefaults(
  defineProps<{
    /** The project the scope choice narrows the space to; null for the whole space. */
    projectId?: string | null
    /** The module's part of the address: what `writeView` wrote, or nothing. */
    routeState?: Readonly<Record<string, string | number | boolean>>
    /** The space's key the scope choice stands in; null for every space. */
    space?: string | null
    eventRoute?: (decision: Decision) => PlatformRoute | null
  }>(),
  { eventRoute: undefined, projectId: null, routeState: undefined, space: null },
)
/** The view's new address, in place of the one in hand. */
const emit = defineEmits<{
  go: [route: PlatformRoute]
  state: [state: Record<string, string>]
}>()

const { n, t } = useI18n()

const view = computed(() => readView(props.routeState))
function change(next: Partial<DecisionsView>) {
  emit('state', writeView({ ...view.value, ...next }))
}

const { choosePeriod, order, readDate, today } = useReportPeriod(() => view.value, change)

const ALL = 'all'
const points = computed(() => [
  { value: ALL, label: t('decisions.point.all') },
  ...GROUP_POINTS[view.value.group].map((value) => ({
    value,
    label: t(`decisionPoints.${value}`),
  })),
])
function choosePoint(value: string) {
  change({ point: GROUP_POINTS[view.value.group].find((point) => point === value) ?? null })
}

const read = useDecisionsRead({
  view: () => ({ ...view.value, space: props.space, project: props.projectId }),
  query: () => {
    const bounds = periodBounds(view.value, readDate())
    if (!bounds) return null
    const { group, point } = view.value
    const points = group === 'all' ? [] : GROUP_POINTS[group]
    return {
      ...bounds,
      points: point ? [point] : points,
      project: props.projectId,
      space: props.space,
    }
  },
})

const groups = computed(() =>
  DECISION_GROUPS.map((value) => ({ value, label: t(`decisions.group.${value}`) })),
)
/** How many decisions a group holds in the scope and the period; empty until the server says. */
function countOf(group: DecisionGroup): string {
  const counts = read.counts.value
  return counts ? n(GROUP_POINTS[group].reduce((sum, point) => sum + counts[point], 0)) : ''
}

function chooseGroup(value: string) {
  const group = DECISION_GROUPS.find((one) => one === value)
  if (group) change({ group, point: null })
}
/** The groups as a list says them where the bar has no room for the three beside the period. */
const listedGroups = computed(() =>
  groups.value.map(({ label, value }) => ({ value, label: `${label} ${countOf(value)}`.trim() })),
)
/** Under this many ems the bar holds the groups as a list, so it stays the one line. */
const GROUPS_ROOM = 67
const isShort = (ems: number) => ems > 0 && ems < GROUPS_ROOM

const emptyDescription = computed(() => {
  const state = read.state.value
  return state.status === 'empty' && state.reason === 'decisions.empty'
    ? t('decisions.emptyDescription')
    : undefined
})

const bar = useTemplateRef<{ scopeTarget: HTMLElement | null }>('bar')
defineExpose({
  refresh: read.refresh,
  scopeTarget: computed(() => bar.value?.scopeTarget ?? null),
})
</script>

<template>
  <section
    class="decisions-page report-page"
    :aria-label="t('decisions.title')"
  >
    <PeriodBar
      ref="bar"
      class="decisions-bar report-bar"
      :from="view.from"
      :line-room="0"
      :holds="[view.point]"
      :order="order"
      :period="view.period"
      :periods="PERIODS"
      :to="view.to"
      :today="today"
      @days="(next) => change(next)"
      @period="choosePeriod"
    >
      <template #default="{ ems }">
        <ChoiceSelect
          v-if="isShort(ems)"
          class="decisions-group-list"
          size="compact"
          :label="t('decisions.group.label')"
          :model-value="view.group"
          :options="listedGroups"
          @update:model-value="chooseGroup"
        />
        <SegmentedControl
          v-else
          class="decisions-groups"
          size="compact"
          :label="t('decisions.group.label')"
          :model-value="view.group"
          :options="groups"
          @update:model-value="chooseGroup"
        >
          <template #option="{ option }">
            {{ option.label }}
            <span
              class="decisions-group-count"
              :data-group-count="option.value"
              >{{ countOf(option.value) }}</span
            >
          </template>
        </SegmentedControl>
      </template>
      <template #end>
        <div class="decisions-actions">
          <ChoiceSelect
            class="decisions-point"
            size="compact"
            :label="t('decisions.point.label')"
            :model-value="view.point ?? ALL"
            :options="points"
            @update:model-value="choosePoint"
          />
          <PeriodRefresh
            :label="t('decisions.refresh')"
            :reading="read.reading.value"
            @click="read.refresh"
          />
        </div>
      </template>
    </PeriodBar>
    <ReportRoom>
      <div
        class="decisions-panel report-body report-sheet"
        :inert="read.pending.value"
        :aria-busy="read.reading.value"
        :class="{ 'decisions-pending': read.pending.value }"
      >
        <PlatformStatePanel
          outline="table"
          :state="read.state.value"
          :empty-description="emptyDescription"
          @retry="read.refresh"
        >
          <template #default="{ payload }">
            <DecisionsTable
              class="decisions-shown"
              :event-route="eventRoute"
              :items="payload.items"
              :reading="payload.reading"
              :received="payload.received"
              :total="payload.total"
              @go="(route) => emit('go', route)"
            />
          </template>
        </PlatformStatePanel>
      </div>
    </ReportRoom>
  </section>
</template>

<style scoped>
/* The table takes the panel's height and no more, its frame scrolling inside it; it stands at its
   own height when shorter, and never below its least, under which the panel scrolls instead. */
.decisions-shown {
  flex: 0 1 auto;
  min-block-size: 12rem;
}

/* A quick filter response should never flash a dimmed frame. */
.decisions-pending {
  opacity: 0.5;
  transition: opacity var(--duration-quick) var(--ease-out);
}

/* The kind and the refresh keep together at the line's end. */
.decisions-actions {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.decisions-groups,
.decisions-group-list {
  flex: none;
}

/* The number's room is kept from the start, so its arrival moves no segment. */
.decisions-group-count {
  display: inline-block;
  min-inline-size: 3ch;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
  text-align: start;
}

.decisions-point {
  flex: 1 1 auto;
  min-width: 0;
}

@container (width > 30rem) {
  .decisions-actions {
    flex: none;
    min-inline-size: max-content;
  }
}

/* On a phone the group, its kind and the refresh share the bar's second row. */
@container (width <= 30rem) {
  .decisions-actions {
    display: contents;
  }

  .decisions-group-list {
    min-width: 0;
  }

  .decisions-point {
    grid-column: 2 / 4;
  }
}
</style>

<style scoped src="@/shared/ui/reportPage.css"></style>
