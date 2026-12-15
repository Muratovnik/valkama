<script setup lang="ts">
/**
 * How much work stands in each state of a scope, what each goal took and has left, the work
 * outside goals, how work flowed in a period and the done work estimates are judged by: one read
 * of `GET /api/planning/volumes` (`useVolumesRead`), with a local choice of sections. The scope,
 * coverage warnings and numbers stay visible for every choice.
 *
 * The space and the project are the context bar's, as Agent decisions and Participation take
 * them, so the scope is chosen once. Its own filters are the period — today, this week, the past
 * four weeks or days of the reader's own — and task kinds and labels, in a period bar over
 * the sections (`PeriodBar`), which stays in place while they scroll. Under the kind and label
 * filter only matching tasks add up, and the goals' count at acceptance stands as «—» with its
 * reason. The label's choice offers the labels the read itself names: a label outside it would
 * narrow nothing. The view is the page's address: a reload or a pasted link reads it back.
 *
 * On top stand the numbers (`VolumesNumbers`); an open category's opens the board narrowed to it,
 * Done's and Cancelled's the Work list narrowed to what closed so in the page's period,
 * «Waiting for me» the questions window narrowed to the page's space, project, kinds and labels
 * (`requests`), so it lists the questions the number counts, and «Commits on no card» opens their
 * list over the report (`VolumesCommits`), where an attach reads the page again. Over them a
 * source the read could not reach is said as the questions window says it (`VolumesCoverage`).
 * Under them the goals' tree (`VolumesGoals`), the work outside goals (`VolumesOutside`), the flow
 * (`VolumesFlow`) and the estimates (`VolumesEstimates`), which count the main store alone and say
 * so while an attached store the numbers count holds work (`VolumesOwnStore`).
 *
 * The first wait, a failure and a scope with no work are the product's shared state panel under
 * the bar: «There is no work in this scope». A read of another view dims the last one until its
 * answer lands; a refresh that fails keeps what is shown and says so. The panel is a container of
 * its own height, which the goals' table frame is held to (`volumes-panel`), so a bar of two rows
 * on a phone leaves it no less room than it has.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import VolumesCommits from '@/pages/volumes/components/VolumesCommits.vue'
import VolumesCoverage from '@/pages/volumes/components/VolumesCoverage.vue'
import VolumesEstimates from '@/pages/volumes/components/VolumesEstimates.vue'
import VolumesFlow from '@/pages/volumes/components/VolumesFlow.vue'
import VolumesGoals from '@/pages/volumes/components/VolumesGoals.vue'
import VolumesNumbers from '@/pages/volumes/components/VolumesNumbers.vue'
import VolumesOutside from '@/pages/volumes/components/VolumesOutside.vue'
import VolumesOwnStore from '@/pages/volumes/components/VolumesOwnStore.vue'
import { useVolumesCommits } from '@/pages/volumes/composables/useVolumesCommits.ts'
import { useVolumesFilter } from '@/pages/volumes/composables/useVolumesFilter.ts'
import { useVolumesRead } from '@/pages/volumes/composables/useVolumesRead.ts'
import type { VolumesTarget } from '@/pages/volumes/utils/volumesTargets.ts'
import { readView, writeView } from '@/pages/volumes/utils/volumesView.ts'
import type { VolumesView } from '@/pages/volumes/utils/volumesView.ts'

import PeriodBar from '@/widgets/period-bar/components/PeriodBar.vue'
import PeriodRefresh from '@/widgets/period-bar/components/PeriodRefresh.vue'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { customDays, localDay, periodDays, PERIODS } from '@/shared/lib/periodDays.ts'
import type { Period } from '@/shared/lib/periodDays.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import FacetFilterChips from '@/shared/ui/FacetFilterChips.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    /** The context bar's scope: every space, a space, or a space narrowed to a project. */
    scope: OperatingScope
    /** The module's part of the address: what `writeView` wrote, or nothing. */
    routeState?: Readonly<Record<string, string | number | boolean>>
  }>(),
  { routeState: undefined },
)
const emit = defineEmits<{
  /** The board or the list a number opens, in the page's scope. */
  go: [route: PlatformRoute]
  /** «Waiting for me» pressed: the questions window opens on the page's scope and filter, or on every space's. */
  requests: [scope: QuestionScope | null]
  /** The view's new address, in place of the one in hand. */
  state: [state: Record<string, string>]
}>()

const { t } = useI18n()

const sections = ['goals', 'outside', 'flow', 'estimates'] as const
type Section = (typeof sections)[number]
const pickedSection = ref<Section | 'all' | null>(null)
const sectionOptions = computed(() => [
  { value: 'all' as const, label: t('volumes.sections.all') },
  ...sections.map((value) => ({ value, label: t(`volumes.${value}.label`) })),
])

const view = computed(() => readView(props.routeState))
function change(next: Partial<VolumesView>) {
  emit('state', writeView({ ...view.value, ...next }))
}

const space = computed(() => (props.scope.kind === 'space' ? props.scope.space_ref : null))
const project = computed(() =>
  props.scope.kind === 'space' ? (props.scope.project_ref?.project_id ?? null) : null,
)

/** The day the page was opened or last read on, the last a day of the reader's own can name. */
const now = ref(new Date())
const today = computed(() => localDay(now.value))

const periods = computed(() =>
  PERIODS.map((value) => ({ value, label: t(`volumes.period.${value}`) })),
)
const barWords = computed(() => ({
  from: t('volumes.period.from'),
  label: t('volumes.period.label'),
  reversed: t('volumes.period.reversed'),
  to: t('volumes.period.to'),
}))
function choosePeriod(period: Period) {
  change(period === 'custom' ? { period, ...customDays(now.value, view.value) } : { period })
}

/** What the line gives up while it has no room for all it holds. */
const ORDER = ['words', 'gaps', 'span'] as const

const read = useVolumesRead({
  view: () => ({ ...view.value, scope: props.scope }),
  query: () => {
    now.value = new Date()
    const days = periodDays(view.value, now.value)
    if (!days) return null
    return {
      ...days,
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

/** Start with the goals when present. In a space with none, the work outside goals
 * remains visible alongside the explanation. A reader's choice wins across filters. */
const section = computed(() => pickedSection.value ?? (shown.value?.goals.length ? 'goals' : 'all'))
const showsSection = (value: Section) => section.value === 'all' || section.value === value
const report = useTemplateRef<HTMLElement>('report')

async function chooseSection(value: Section | 'all') {
  pickedSection.value = value
  await nextTick()
  report.value?.scrollIntoView?.({ block: 'start' })
}

const filter = useVolumesFilter({
  change,
  view: () => view.value,
  shown: () => shown.value,
  scope: () => JSON.stringify([props.scope, view.value.period, view.value.from, view.value.to]),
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
watch(commitsScope, () => {
  commits.reset()
  pickedSection.value = null
})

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
    case 'none': {
      break
    }
  }
}

defineExpose({ refresh: read.refresh })
</script>

<template>
  <section
    class="volumes-page"
    :aria-label="t('volumes.title')"
  >
    <PeriodBar
      class="volumes-bar"
      :from="view.from"
      :line-room="40"
      :under="filtered"
      :refused="refused"
      :order="ORDER"
      :period="view.period"
      :periods="periods"
      :to="view.to"
      :today="today"
      :words="barWords"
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
      />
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
          @click="read.refresh"
        />
      </template>
    </PeriodBar>
    <div
      class="volumes-panel"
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
        :state="read.state.value"
        :empty-description="t('volumes.emptyDescription')"
        @retry="read.refresh"
      >
        <template #default="{ payload }">
          <div class="volumes-shown">
            <VolumesCoverage :coverage="payload.coverage" />
            <VolumesNumbers
              :commits-open="commitsOpen"
              :commits-unread="commitsUnread"
              :counts="payload.counts"
              :now="now"
              :period="payload.period"
              :scope="scope"
              :view="view"
              @open="open"
            />
          </div>
          <div
            ref="report"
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
              :goals="payload.goals"
              :measured-from="payload.measured_from"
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
              :now="now"
              :period="payload.period"
            />
            <VolumesEstimates
              v-show="showsSection('estimates')"
              :estimates="payload.estimates"
            />
          </div>
        </template>
      </PlatformStatePanel>
    </div>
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
  </section>
</template>

<style scoped>
/* The bar over the panel, the whole of the module's frame: the frame does not scroll, the panel
   does, and it is a container of its own height, which the goals' table frame is held to. */
.volumes-page {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  height: 100%;
  min-height: 0;
  color: var(--color-text);
  container: volumes-page / inline-size;
}

.volumes-bar {
  padding: var(--space-4) var(--size-page-gutter) var(--space-4) var(--space-5);
}

.volumes-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: var(--space-3) var(--size-page-gutter) var(--space-6) var(--space-5);
  overflow-y: auto;
  overscroll-behavior: contain;
  container: volumes-panel / size;
}

@container main (width <= 586px) {
  .volumes-bar,
  .volumes-panel {
    padding-inline-start: var(--space-3);
  }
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
  --size-facet-filter-menu-width: min(24rem, 100%);

  min-width: 0;
}

.volumes-chips {
  --filter-chip-shrink: 1;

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
    grid-area: 2 / 1 / 3 / 4;
  }

  .volumes-chips {
    grid-area: 3 / 1 / 4 / -1;
  }

  .volumes-refresh {
    grid-area: 2 / 4 / 3 / 5;
  }
}
</style>
