<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

/**
 * The overview of the Analytics page, where the page opens: the period at a glance. Its chart
 * keeps a field tall enough to read, and where the window has no room for it the panel scrolls
 * rather than the chart shrinking.
 *
 * - The period's three figures, which also choose the page's measure (`SpendingTiles`).
 * - What their change from the period before is made of, by project, by model and by task
 *   (`OverviewChanges`), right under them, so the first screen names where a growth went whatever
 *   height the chart takes.
 * - The period's chart by day, or by hour for a single day, across the panel's whole width,
 *   stacked by project, with the period the figures are compared with outlined behind it on the
 *   same scale (`usePeriodBefore`) and the marks of where the accounts changed. Stacked by task it
 *   named a few per cent of the time, the rest «Other» and «No task»; the tasks have their own
 *   section. At a project's scope there is the one project, so it is one plain series with no
 *   legend. It is the period read by project (`useTopValues`), drawn once that read is in hand.
 * - Under it a grid of cards: the first five values of each dimension a person asks about most —
 *   tasks, models and projects;
 *   no project at a project's scope, where every figure is that project's — each asked of the
 *   same read (`useTopValues`). A card's heading opens its section and a row opens its value's
 *   side panel, as a bar of that section does. The roles have no card: there are two of them, and the rail's
 *   tile says both.
 *
 * Its own answer is the read by task, beside the period before, which its tiles and «What
 * changed» read; a press that could not do what
 * it asked says why where it was pressed. Its heading names it, and the heading's «ⓘ» says which
 * projects its figures are of (`scope`) and their caveats once (`useSectionCaveats`).
 */
import { useMutationObserver, useResizeObserver } from '@vueuse/core'

import OverviewChanges from '@/pages/analytics/components/OverviewChanges.vue'
import OverviewTop from '@/pages/analytics/components/OverviewTop.vue'
import PanelLevel from '@/pages/analytics/components/PanelLevel.vue'
import SectionScope from '@/pages/analytics/components/SectionScope.vue'
import SpendingDays from '@/pages/analytics/components/SpendingDays.vue'
import SpendingTiles from '@/pages/analytics/components/SpendingTiles.vue'
import { OVERVIEW_CARDS } from '@/pages/analytics/composables/useOverviewWords.ts'
import type { OverviewCard } from '@/pages/analytics/composables/useOverviewWords.ts'
import { usePeriodBefore } from '@/pages/analytics/composables/usePeriodBefore.ts'
import { useAnewDimmed, usePanelStanding } from '@/pages/analytics/composables/useReadStanding.ts'
import { useSectionCaveats } from '@/pages/analytics/composables/useSectionCaveats.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { useTopValues } from '@/pages/analytics/composables/useTopValues.ts'
import type { AccountsRead } from '@/pages/analytics/composables/useUsageRead.ts'
import type { OwnPeriod, PeriodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'
import { refusedIn } from '@/pages/analytics/utils/panelAnswer.ts'
import type { Refusal, ReportPart } from '@/pages/analytics/utils/panelAnswer.ts'

import type { Measure } from '@/shared/api/analyticsAddress.ts'
import type { Usage, UsageDimension, UsageFilters } from '@/shared/api/analyticsApi.ts'
import { atEdgeRest } from '@/shared/lib/movingEdge.ts'
import { scrollBox } from '@/shared/lib/scrollBox.ts'
import FieldError from '@/shared/ui/FieldError.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{
  /** The period by account behind the answer, for where the accounts that worked changed. */
  accounts: AccountsRead
  /** The period the figures are compared with, which the chart outlines; null when not read. */
  compared: PeriodBounds | null
  /** The filters the answer was read with, its scope's project among them. */
  filters: UsageFilters
  /** The period the answer was asked for, as it was asked, which each card reads too. */
  period: PeriodBounds | null
  /** Whether the page is scoped to one project, which leaves the projects out. */
  projectScoped: boolean
  /** When the answer was asked for, which says which step is not over yet. */
  readAt: Date
  /** Why the last press in a part of the overview did not do what it asked; null otherwise. */
  refused: Refusal | null
  /** Which projects the figures are of, as a sentence: one project's, or every project's. */
  scope: string
  usage: Usage
  /** Whether the period is live, «Now» or «Today»: its chart opens on the step running. */
  live?: boolean
}>()
/**
 * Read the answer again; open a dimension's section; open the side panel of a value of a
 * dimension; narrow the view to a period pressed or to the periods framed in the overview's chart.
 */
const emit = defineEmits<{
  frame: [span: OwnPeriod, label: string]
  inspect: [dimension: UsageDimension, value: string | null, label: string, part: ReportPart]
  open: [dimension: UsageDimension]
  retry: []
  step: [span: OwnPeriod, label: string]
}>()
const measure = defineModel<Measure>('measure', { required: true })
const { t } = useI18n()
const words = useSpendingWords()
const range = ({ from, to }: { from: string; to: string }) =>
  props.usage.period.step === 'minute'
    ? words.period(from, to)
    : `${words.datedClock(from)} – ${words.datedClock(to)}`
const windows = computed(() => {
  const { period, comparison } = props.usage
  const current = range(period)
  return comparison
    ? t('analytics.days.windows', { current, previous: range(comparison.period) })
    : t('analytics.days.current', { current })
})
const caveats = useSectionCaveats()
/**
 * The exact bounds of the two periods, which projects the figures are of, then the caveats of
 * them, as its heading's «ⓘ» says: the bar names the period and each tile the one before it.
 */
const about = computed(() => [windows.value, props.scope, ...caveats.spending(props.usage)])

const cards = computed<OverviewCard[]>(() =>
  OVERVIEW_CARDS.filter((card) => !(props.projectScoped && card === 'project')),
)

const periodBefore = usePeriodBefore({
  usage: () => props.usage,
  filters: () => props.filters,
  compared: () => props.compared,
})
/** What the chart stacks the period by: its projects, one at a project's scope. */
const CHART_BY: UsageDimension = 'project'
const top = useTopValues({
  usage: () => props.usage,
  filters: () => props.filters,
  period: () => props.period,
  dimensions: () => [...new Set([...cards.value, CHART_BY])],
})
/** The period by project, for the chart; null until it is first read. */
const chart = computed(() => top.answers.value[CHART_BY] ?? null)
const chartFailed = computed(() => !chart.value && top.reads.value[CHART_BY] === 'failed')
const chartWaits = computed(() => !chart.value && !chartFailed.value)

const noticeIn = (part: ReportPart) => refusedIn(props.refused, part)

/** Dimmed while a new view is read in place of this answer (`readPending.css`). */
const pending = useAnewDimmed(usePanelStanding())

/**
 * The chart's drawing field — where its columns stand, without the scale's figures and the
 * steps' names — is never lower than 200 pixels (`--period-field-height`), whatever else the
 * overview holds: the figures, the marks and notes of where the accounts changed, the cards.
 * Over that floor it takes the room the panel's box leaves under the cards, so a tall window gives
 * that room to the chart; a box that lacks the room for the floor scrolls, and the chart keeps it.
 * The room is laid out, not worked out: the panel takes the rest of the column of the box it
 * scrolls in, and the chart, drawn, takes what the rest of the overview leaves of it
 * (`PanelLevel`, `SpendingDays`, `fill`). So the field stands at its room in the frame that first
 * shows it, whenever its read lands, and a change of a height no markup carries, as a font
 * arriving, is laid out the same way; shown as its table, the chart stands at the table's height.
 *
 * A box short of the floor by no more than the air the panel keeps under its content gives up
 * that much of the air instead (`air`): the content stands whole inside the box, and a scroll
 * would have moved nothing but a few pixels of air. Shorter still, the panel keeps all its air
 * and scrolls, and what it scrolls to is content. "No more" is counted as the browser scrolls, by
 * whole pixels, rounding a reach past the box's edge of under half a pixel away and one of half
 * or more up to a pixel: counted to the fraction, a reach of 24.45 pixels past a padding of 24 kept
 * the air, and the panel scrolled 24 pixels, all of them air but half a pixel.
 *
 * The air given up is the panel's end margin, and it is never more than the content's own reach
 * past the room: the panel's end less what the drawn field took over its floor, which is all the
 * room the layout gave it. So the margin adds no room the field could take, and the panel's box
 * stands where its content ends whatever the margin: a write from the panel's own observer, or
 * the box's, resizes neither (no ResizeObserver loop). A change of what the panel holds works the
 * air out again as it lands, before the browser lays it out, since a content shorter than the
 * air leaves the panel's box where it stood.
 */
const panel = ref<HTMLElement | null>(null)
const air = ref(0)

/** A layout unit of the browser, the finest step a box's edge moves by. */
const UNIT = 1 / 64

/**
 * How much air the panel gives up: how far its content reaches past the room the box leaves
 * inside its end padding, where that is no more than the padding, with the field drawn at its
 * floor; none while no field is drawn. The content's end is the panel's, unscrolled, less what the
 * field stands over its floor (`data-region="field"`, `PeriodColumns`), rounded down to the
 * browser's unit so the margin never exceeds it.
 */
function giveUpAir() {
  const own = panel.value
  const frame = scrollBox(own)
  const field = own?.querySelector<HTMLElement>('[data-region="field"]')
  if (!own || !frame || !field) {
    air.value = 0
    return
  }
  const over =
    field.getBoundingClientRect().height - Number.parseFloat(getComputedStyle(field).minBlockSize)
  const end = own.getBoundingClientRect().bottom + frame.scrollTop - Math.max(0, over)
  const padding = Number.parseFloat(getComputedStyle(frame).paddingBlockEnd) || 0
  const short = end - (frame.getBoundingClientRect().bottom - padding)
  // Whole pixels, as the browser scrolls; what is left past the box once the air is given up is
  // under half a pixel, which the browser does not scroll by.
  air.value = short > 0 && Math.round(short) <= padding ? Math.floor(short / UNIT) * UNIT : 0
}

const fitAir = atEdgeRest(giveUpAir)
useMutationObserver(panel, fitAir, {
  attributes: true,
  characterData: true,
  childList: true,
  subtree: true,
})
useResizeObserver(panel, fitAir)
useResizeObserver(() => scrollBox(panel.value), fitAir)
</script>

<template>
  <div
    ref="panel"
    class="overview-panel"
    :class="{ 'read-pending': pending }"
    :style="{ '--overview-air': `${air}px` }"
  >
    <PanelLevel
      level="section"
      as="div"
      :title="t('analytics.frame.overview')"
      :about="about"
      fill
    >
      <template #beside>
        <SectionScope />
      </template>
      <SpendingTiles
        v-model:measure="measure"
        :usage="usage"
        :read-at="readAt"
      />
      <OverviewChanges
        :before="periodBefore.reads.value"
        :measure="measure"
        :now="{ project: top.reads.value.project, model: top.reads.value.model }"
        :project-scoped="projectScoped"
        :usage="usage"
        @inspect="(by, value, label) => emit('inspect', by, value, label, 'bars')"
        @retry="emit('retry')"
      />
      <div
        class="overview-chart"
        :class="{ 'overview-chart-wait': chartWaits }"
      >
        <WaitPlace
          form="plot"
          :waiting="chartWaits"
        >
          <SpendingDays
            v-if="chart"
            :accounts="accounts"
            :filters="filters"
            :before="periodBefore.steps.value"
            :by="CHART_BY"
            :scoped-value="projectScoped"
            :measure="measure"
            :live="live"
            :notice="noticeIn('days')"
            :read-at="readAt"
            :usage="chart"
            fill
            @frame="(span, label) => emit('frame', span, label)"
            @step="(span, label) => emit('step', span, label)"
            @inspect="(value, label) => emit('inspect', CHART_BY, value, label, 'days')"
          />
          <FieldError
            v-else-if="chartFailed"
            role="alert"
          >
            {{ t('analytics.overview.chartFailed') }}
          </FieldError>
        </WaitPlace>
      </div>
      <FieldError
        v-if="noticeIn('bars')"
        role="alert"
      >
        {{ noticeIn('bars') }}
      </FieldError>
      <PanelLevel
        class="overview-cards"
        level="group"
        as="div"
        columns="fit"
        column-min="var(--overview-card-min)"
        :class="{ 'overview-three': !projectScoped }"
      >
        <OverviewTop
          v-for="card in cards"
          :key="card"
          :dimension="card"
          :measure="measure"
          :read="top.reads.value[card] ?? 'loading'"
          @open="emit('open', card)"
          @inspect="(value, label) => emit('inspect', card, value, label, 'bars')"
        />
      </PanelLevel>
    </PanelLevel>
  </div>
</template>

<style scoped>
/* A section of the panel (`PanelLevel`): the figures across it, the chart across it under them,
   what changed between the two, and the cards under the chart, a block's air apart. The section takes the
   panel's height and the chart, drawn, the rest of it (`fill`). */
.overview-panel {
  /* The chart's drawing field at its floor, which it grows from into the room (`fill`). */
  --period-field-height: 200px;

  /* The air under the content the panel gives up rather than scroll by it alone (`air`). */
  --overview-air: 0px;

  display: flex;
  flex-direction: column;
  min-width: 0;
  margin-block-end: calc(-1 * var(--overview-air));
  container-type: inline-size;
}

/* Reserve enough room for a model name beside its share: as many columns as keep it. Where all
   three cards stand side by side the tasks take the spare width, since a title is a sentence and
   an identifier is not. */
.overview-cards {
  --overview-card-min: 16rem;
}

@container (width >= 54rem) {
  .overview-three {
    --level-fit-columns: minmax(0, 1.4fr) repeat(2, minmax(0, 1fr));
  }
}

/* The chart and the words of its failed read stand as parts of the section itself, so the chart
   drawn takes the rest of its column. */
.overview-chart {
  display: contents;
}

/* The chart's place while its read is awaited, its outline in it: its field at the floor, its heading, a legend of a
   line and the steps' names. Without it the cards stood under the figures and jumped off the
   first screen as the chart landed over them. */
.overview-chart-wait {
  display: block;
  flex: 1 0 calc(var(--period-field-height) + 8.5rem);
}
</style>

<style scoped src="@/pages/analytics/components/readPending.css"></style>
