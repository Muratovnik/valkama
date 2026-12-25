<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

/**
 * How much work stands in each state of a scope, what each goal took and has left, the work
 * outside goals, how work flowed in a period and the done work estimates are judged by: one read
 * of `GET /api/planning/volumes` (`useVolumesRead`), with a choice of sections. The scope,
 * coverage warnings and numbers stay visible for every choice.
 *
 * The space and the project are the scope choice's, as Agent decisions and Participation take
 * them, so the scope is chosen once. Its own filters are the period — today, this week, the past
 * four weeks or days of the reader's own — and task kinds and labels, in a period bar over
 * the sections (`PeriodBar`), which stays in place while they scroll. Under the kind and label
 * filter only matching tasks add up, and the goals' count at acceptance stands as «—» with its
 * reason. The label's choice offers the labels the read itself names: a label outside it would
 * narrow nothing. The same field finds a goal by its number or a word of its title and brings its
 * row into view, narrowing nothing. The view, its section with it, is the page's address: a reload
 * or a pasted link reads it back.
 *
 * On top stand the numbers (`VolumesNumbers`), with what came and what closed lately at the end of
 * their second line (`VolumesPace`); an open category's opens the board narrowed to it,
 * Done's and Cancelled's the Work list narrowed to what closed so in the page's period,
 * «Waiting for me» the questions section narrowed to the page's space, project, kinds and labels
 * (`requests`), so it lists the questions the number counts, and «Commits on no card» opens their
 * list over the report (`VolumesCommits`), where an attach reads the page again, as «Closed in 30
 * days, code not merged» does its cards (`VolumesUnlanded`), read on their own (`useVolumesUnlanded`). Over them a
 * source the read could not reach is said as the questions section says it (`VolumesCoverage`).
 * Under them the goals' tree (`VolumesGoals`), the work outside goals (`VolumesOutside`), the flow
 * (`VolumesFlow`), the estimates (`VolumesEstimates`) and how those agents named went
 * (`VolumesPlanFact`, a read of its own), which count the main store alone and say so while an attached store the numbers count holds work (`VolumesOwnStore`).
 *
 * The first wait, a failure and a scope with no work are the product's shared state panel under
 * the bar: «There is no work in this scope». A read of another view dims the last one until its
 * answer lands; a refresh that fails keeps what is shown and says so. The panel is a container of
 * its own height, which the goals' table frame is held to (`volumes-panel`), so a bar of two rows
 * on a phone leaves it no less room than it has.
 */
import { until } from '@vueuse/core'

import VolumesCommits from '@/pages/volumes/components/VolumesCommits.vue'
import VolumesCoverage from '@/pages/volumes/components/VolumesCoverage.vue'
import VolumesEstimates from '@/pages/volumes/components/VolumesEstimates.vue'
import VolumesFlow from '@/pages/volumes/components/VolumesFlow.vue'
import VolumesGoals from '@/pages/volumes/components/VolumesGoals.vue'
import VolumesNumbers from '@/pages/volumes/components/VolumesNumbers.vue'
import VolumesOutside from '@/pages/volumes/components/VolumesOutside.vue'
import VolumesOwnStore from '@/pages/volumes/components/VolumesOwnStore.vue'
import VolumesPace from '@/pages/volumes/components/VolumesPace.vue'
import VolumesPlanFact from '@/pages/volumes/components/VolumesPlanFact.vue'
import VolumesUnlanded from '@/pages/volumes/components/VolumesUnlanded.vue'
import { useVolumesCommits } from '@/pages/volumes/composables/useVolumesCommits.ts'
import { useVolumesFilter } from '@/pages/volumes/composables/useVolumesFilter.ts'
import { useVolumesPlanFact } from '@/pages/volumes/composables/useVolumesPlanFact.ts'
import { useVolumesRead } from '@/pages/volumes/composables/useVolumesRead.ts'
import { useVolumesUnlanded } from '@/pages/volumes/composables/useVolumesUnlanded.ts'
import { volumeDays } from '@/pages/volumes/utils/volumeDays.ts'
import type { VolumesTarget } from '@/pages/volumes/utils/volumesTargets.ts'
import { readView, SECTIONS, writeView } from '@/pages/volumes/utils/volumesView.ts'
import type { Section, ShownSection, VolumesView } from '@/pages/volumes/utils/volumesView.ts'

import PeriodBar from '@/widgets/period-bar/components/PeriodBar.vue'
import PeriodRefresh from '@/widgets/period-bar/components/PeriodRefresh.vue'
import { useReportPeriod } from '@/widgets/period-bar/composables/useReportPeriod.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { periodDays, PERIODS } from '@/shared/lib/periodDays.ts'
import { scrollBox } from '@/shared/lib/scrollBox.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import FacetDrawer from '@/shared/ui/FacetDrawer.vue'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import FacetFilterChips from '@/shared/ui/FacetFilterChips.vue'
import FilterTrigger from '@/shared/ui/FilterTrigger.vue'
import { vHoldPlace } from '@/shared/ui/holdPlace.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ReportRoom from '@/shared/ui/ReportRoom.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    /** The scope chosen: every space, a space, or a space narrowed to a project. */
    scope: OperatingScope
    /** The module's part of the address: what `writeView` wrote, or nothing. */
    routeState?: Readonly<Record<string, string | number | boolean>>
  }>(),
  { routeState: undefined },
)
const emit = defineEmits<{
  /** The board or the list a number opens, in the page's scope. */
  go: [route: PlatformRoute]
  /** «Waiting for me» pressed: the questions section opens on the page's scope and filter, or on every space's. */
  requests: [scope: QuestionScope | null]
  /** The view's new address, in place of the one in hand. */
  state: [state: Record<string, string>]
}>()

const { t } = useI18n()

const sectionOptions = computed(() => [
  { value: 'all' as const, label: t('volumes.sections.all') },
  ...SECTIONS.map((value) => ({ value, label: t(`volumes.${value}.label`) })),
])

const view = computed(() => readView(props.routeState))
function change(next: Partial<VolumesView>) {
  emit('state', writeView({ ...view.value, ...next }))
}

const space = computed(() => (props.scope.kind === 'space' ? props.scope.space_ref : null))
const project = computed(() =>
  props.scope.kind === 'space' ? (props.scope.project_ref?.project_id ?? null) : null,
)

const { choosePeriod, now, order, readDate, today } = useReportPeriod(() => view.value, change)

const read = useVolumesRead({
  // Every section stands on the one read, so choosing another asks for nothing.
  view: () => ({ ...view.value, section: undefined, scope: props.scope }),
  query: () => {
    const asOf = readDate()
    const days = periodDays(view.value, asOf)
    if (!days) return null
    return {
      ...volumeDays(days, asOf),
      kinds: view.value.kinds,
      labels: view.value.labels,
      project: project.value,
      space: space.value,
    }
  },
})

/** The read on show, or the last one while another is on its way. */
const shown = computed<Volumes | null>(() => {
  const state = read.state.value
  return state.status === 'ready' || state.status === 'degraded' ? state.payload : null
})

const previous = computed(() => read.state.value.status === 'degraded')
const snapshotTime = computed(() => {
  const state = read.state.value
  return state.status === 'degraded' ? new Date(state.observed_at) : now.value
})

/** Start with the goals when present. In a space with none, the work outside goals
 * remains visible alongside the explanation. A reader's choice wins across filters. */
const section = computed(() => view.value.section ?? (shown.value?.goals.length ? 'goals' : 'all'))
const showsSection = (value: Section) => section.value === 'all' || section.value === value
const report = useTemplateRef<HTMLElement>('report')

/** The newest section asked for; a wait for one before it ends when it sees a newer. */
const sectionsAsked = shallowRef(0)
/**
 * A section is chosen in the address, which answers later than a tick. Until it does, the
 * sections before the change stand here, and a place found among them is lost when they go.
 * Whether that section came: another chosen or opened meanwhile ends the wait, which would
 * otherwise move the page when this one is opened later.
 */
async function showSection(value: ShownSection) {
  const before = section.value
  const run = (sectionsAsked.value += 1)
  change({ section: value })
  if (value !== before)
    await until(() => section.value !== before || sectionsAsked.value !== run).toBe(true, {
      flush: 'post',
    })
  return sectionsAsked.value === run && section.value === value
}

/** What must stay in sight under the choice of sections: a section's heading and its first rows. */
const SEEN_PX = 280
/**
 * The page stays where it is, so the choice stays under the pointer that pressed it. Pressed at
 * the foot of the window it would change nothing in sight, and only then the section comes up.
 */
async function chooseSection(value: ShownSection) {
  if (!(await showSection(value)) || !report.value) return
  const foot = scrollBox(report.value)?.getBoundingClientRect().bottom ?? window.innerHeight
  if (foot - report.value.getBoundingClientRect().top < SEEN_PX)
    report.value.scrollIntoView({ block: 'start' })
}

const goalsTree = useTemplateRef<{ show: (id: string) => Promise<void> }>('goalsTree')
/** A goal found by the field: its section shown, whatever section was, and its row reached. */
async function findGoal(id: string) {
  if (!showsSection('goals') && !(await showSection('goals'))) return
  await goalsTree.value?.show(id)
}

const filter = useVolumesFilter({
  change,
  findGoal,
  view: () => view.value,
  shown: () => shown.value,
  scope: () =>
    JSON.stringify(['volumes', props.scope, view.value.period, view.value.from, view.value.to]),
})
const { tasks, chips, field, row, text, refused } = filter
const filtered = computed(() => chips.value.length > 0)
const focusChips = () => row.value?.focusLast()
const focusField = () => field.value?.takeFocus()

const commits = useVolumesCommits(
  () => ({ project: project.value, space: space.value }),
  read.restart,
)
const { open: commitsOpen, unread: commitsUnread, said: attachNotice } = commits
const commitsScope = computed(() => JSON.stringify([space.value, project.value]))
watch(commitsScope, commits.reset)

const unlanded = useVolumesUnlanded(() => ({ project: project.value, space: space.value }))
const {
  count: unlandedCount,
  open: unlandedOpen,
  state: unlandedState,
  stillOpen: unlandedStillOpen,
} = unlanded
const planFact = useVolumesPlanFact(() => ({
  kinds: view.value.kinds,
  labels: view.value.labels,
  project: project.value,
  space: space.value,
}))
const { state: planFactState } = planFact
function refresh() {
  const report = read.refresh()
  void unlanded.refresh()
  void planFact.refresh()
  return report
}

function open(target: VolumesTarget) {
  if (read.pending.value) return
  switch (target.kind) {
    case 'board':
    case 'list': {
      emit('go', target.route)
      break
    }
    case 'questions': {
      const { kinds, labels } = tasks.value
      const narrowed = space.value !== null || kinds.length > 0 || labels.length > 0
      emit(
        'requests',
        narrowed ? { space: space.value, project: project.value, kinds, labels } : null,
      )
      break
    }
    case 'commits': {
      commits.show()
      break
    }
    case 'unlanded': {
      unlandedOpen.value = true
      break
    }
    // The number's own menu opens the space chosen in it.
    case 'spaces':
    case 'none': {
      break
    }
  }
}

const emptyDescription = computed(() => {
  const state = read.state.value
  return state.status === 'empty' && state.reason === 'volumes.empty'
    ? t('volumes.emptyDescription')
    : undefined
})

const bar = useTemplateRef<{ scopeTarget: HTMLElement | null }>('bar')
defineExpose({
  refresh,
  scopeTarget: computed(() => bar.value?.scopeTarget ?? null),
})
</script>

<template>
  <section
    class="volumes-page report-page"
    :aria-label="t('volumes.title')"
  >
    <PeriodBar
      ref="bar"
      class="volumes-bar report-bar"
      :from="view.from"
      :line-room="40"
      :under="filtered"
      :refused="refused"
      :order="order"
      :period="view.period"
      :periods="PERIODS"
      :to="view.to"
      :today="today"
      @days="(next) => change(next)"
      @period="choosePeriod"
    >
      <FacetFilter
        ref="field"
        v-model:text="text"
        class="volumes-filter"
        :chips="chips.length"
        :clear-label="t('workItem.filter.clearText')"
        :label="t('volumes.filter.field')"
        :menu-label="t('workItem.filter.menuLabel')"
        :placeholder="t('volumes.filter.placeholder')"
        :short-placeholder="t('workItem.filter.placeholderShort')"
        :source="filter.source"
        :words="filter.words.value"
        @chips="focusChips"
        @pick="filter.pick"
        @remove-last="filter.takeOutLast"
      >
        <template #trigger>
          <FilterTrigger
            v-model:open="filter.panel.open.value"
            :dirty="filter.panel.dirty.value"
          />
        </template>
      </FacetFilter>
      <template #under>
        <div
          v-if="chips.length"
          class="volumes-chips"
        >
          <FacetFilterChips
            ref="row"
            :chips="chips"
            :label="t('workItem.filter.tokens')"
            @leave="focusField"
            @remove="filter.pick"
          />
          <VButton
            size="compact"
            variant="ghost"
            @click="filter.clear"
            >{{ t('workItem.filter.reset') }}</VButton
          >
        </div>
      </template>
      <template #end>
        <PeriodRefresh
          class="volumes-refresh"
          :label="t('volumes.refresh')"
          :reading="read.reading.value"
          @click="refresh"
        />
      </template>
    </PeriodBar>
    <ReportRoom>
      <div
        class="volumes-panel report-body report-sheet"
        :inert="read.pending.value"
        :aria-busy="read.reading.value"
        :class="{ 'volumes-pending': read.pending.value }"
      >
        <p
          v-if="!commitsOpen && attachNotice"
          class="volumes-attach-result"
          role="status"
        >
          {{ attachNotice }}
        </p>
        <PlatformStatePanel
          outline="report"
          :state="read.state.value"
          :empty-description="emptyDescription"
          @retry="read.refresh"
        >
          <template #default="{ payload }">
            <div class="volumes-shown">
              <VolumesCoverage :coverage="payload.coverage" />
              <VolumesNumbers
                :commits-open="commitsOpen"
                :commits-unread="commitsUnread"
                :counts="payload.counts"
                :previous="previous"
                :now="snapshotTime"
                :period="payload.period"
                :scope="scope"
                :unlanded="unlandedCount"
                :unlanded-open="unlandedOpen"
                :unlanded-still-open="unlandedStillOpen"
                :view="view"
                @open="open"
              >
                <VolumesPace
                  :attached="payload.attached_work"
                  :pace="payload.flow.pace"
                  @open="chooseSection('flow')"
                />
              </VolumesNumbers>
            </div>
            <div
              ref="report"
              v-hold-place="section"
              class="volumes-shown"
            >
              <SegmentedControl
                class="volumes-sections"
                :label="t('volumes.sections.label')"
                :model-value="section"
                :options="sectionOptions"
                wrap
                @update:model-value="chooseSection"
              />
              <VolumesOwnStore v-if="payload.attached_work" />
              <VolumesGoals
                v-show="showsSection('goals')"
                ref="goalsTree"
                :goals="payload.goals"
                :measured-from="payload.measured_from"
                :now="snapshotTime"
                :space="space?.space_key ?? ''"
              />
              <VolumesOutside
                v-show="showsSection('outside')"
                :outside="payload.outside"
                :selected-labels="payload.filter?.labels ?? []"
              />
              <VolumesFlow
                v-show="showsSection('flow')"
                :flow="payload.flow"
                :now="snapshotTime"
                :period="payload.period"
              />
              <VolumesEstimates
                v-show="showsSection('estimates')"
                :estimates="payload.estimates"
              />
              <VolumesPlanFact
                v-show="showsSection('estimates')"
                :state="planFactState"
                @retry="planFact.refresh"
              />
            </div>
          </template>
        </PlatformStatePanel>
      </div>
    </ReportRoom>
    <FacetDrawer
      v-model:open="filter.panel.open.value"
      :source="filter.facets"
      :empty="filter.draftEmpty.value"
      :refused="refused"
      @pick="filter.pick"
      @apply="filter.panel.apply"
      @cancel="filter.panel.cancel"
      @reset="filter.resetDraft"
    />
    <DialogFrame
      placement="start"
      :as-form="false"
      :close-label="t('volumes.numbers.closeCommits')"
      :open="commitsOpen"
      :title="t('volumes.commits.label')"
      reader
      @close="commits.close"
    >
      <VolumesCommits
        :key="commitsScope"
        :commits="commits"
      />
    </DialogFrame>
    <DialogFrame
      placement="start"
      :as-form="false"
      :close-label="t('volumes.unlanded.hide')"
      :open="unlandedOpen"
      :title="t('volumes.unlanded.label')"
      reader
      @close="unlandedOpen = false"
    >
      <VolumesUnlanded
        :state="unlandedState"
        @retry="unlanded.refresh"
      />
    </DialogFrame>
  </section>
</template>

<style scoped>
.volumes-page {
  container: volumes-page / inline-size;
}

.volumes-panel {
  container: volumes-panel / size;
}

/* The sections one under another, a section's room between them. */
.volumes-shown {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-6);
  min-width: 0;

  & + .volumes-shown {
    margin-block-start: var(--space-6);
    scroll-margin-block-start: var(--space-2);
  }
}

.volumes-attach-result {
  margin: 0;
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.volumes-sections {
  justify-self: start;
  max-width: 100%;
}

/* The last view while another one's answer is on its way: drawn as it stood, dimmed. */
.volumes-pending {
  opacity: 0.5;
  transition: opacity var(--duration-quick) var(--ease-out);
}

.volumes-filter {
  --size-facet-filter-menu-width: 24rem;

  min-inline-size: 10rem;
}

.volumes-chips {
  --filter-chip-shrink: 1;

  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-inline-size: 0;
  max-block-size: 20dvh;
  overflow-y: auto;
}

@container (width <= 30rem) {
  .volumes-filter {
    --size-facet-filter-menu-width: min(24rem, 100%);

    grid-area: 2 / 1 / 3 / 4;
    min-inline-size: 0;
  }

  .volumes-chips {
    grid-area: 3 / 1 / 4 / -1;
  }

  .volumes-refresh {
    grid-area: 2 / 4 / 3 / 5;
  }
}
</style>

<style scoped src="@/shared/ui/reportPage.css"></style>
