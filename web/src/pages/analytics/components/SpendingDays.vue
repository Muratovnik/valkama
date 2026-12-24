<script setup lang="ts">
/**
 * The period day by day: a column per day of the chosen measure, stacked by the largest values
 * of the dimension and «other» for the rest, the series `other` wherever a series' key is read
 * (`data-series`); work with no value there and unknown work stack
 * apart, as in the bars, and never inside «other». The day not over yet is hatched, its hint
 * says it is running and the legend names the hatch, «in progress», so its short column does not
 * read as a fall; a line stands where the known accounts
 * with a figure in the measure shown changed from the last day a known account had one, the
 * legend names it, «account change», and that day's hint, name and table row say the change by
 * the accounts that came and left, «Account change: +b, −a» (`accountChanges`):
 * work whose organization nobody recorded is no account and marks nothing. The marks are the ones
 * read with the answer shown; a read of the accounts that failed is said where the page says its
 * reads failed (`useUsageRead`), and the chart draws no mark rather than a note of its own, its
 * legend keeping the room of the mark's key (`unread`), as it does while the accounts are read.
 *
 * Each period that has begun is a control, in the chart and in its table, that narrows the view to
 * that period alone and breaks it down by task: a day, an hour of a single day or a minute of the
 * live hour, each going out as `step` with the reader's own period it names (`stepsSpan`). A
 * frame along the chart (`frames`) goes out as `frame` with the span of the periods it covers, the
 * moments they run between or their days, and leaves the breakdown as it is. A
 * value's segment, legend entry and figure in the table do what its row does (`useLineMarks`): a
 * value the read can filter by opens its side panel, going out as `inspect`. The
 * axis names a day by its weekday, «27 Tue», and the first day it names and the first of each
 * later month by the date with its month, «Oct 27» (`stepName`, `dayTicks`); the table names each
 * in full.
 *
 * A single day stands as its hours and the live hour as its minutes, each named by its clock time;
 * an hour or a minute still to come has nothing to narrow to, and only shows. A minute after the
 * newest record read has no data yet, which it
 * shows and says rather than a zero; that a minute's figures are an estimate is the section's
 * to say, in its «ⓘ» (`useSectionCaveats`). Given the steps of the period
 * before (`before`), each column carries the figure of the step it is compared with, drawn as a
 * short mark at its height on the same scale, named in the legend and said in the period's hint
 * and the table; while those steps are read, and when they could not be read, there is no mark,
 * and the page says the read failed where it says its reads fail (`useUsageRead`); the legend
 * keeps the room of the key of a mark whose read is under way or failed, so the read that lands
 * after the chart, or the retry that reads it, moves nothing. A read that lands with nothing to
 * mark, no step of the period before above zero in the measure or no change of the accounts,
 * drops its key.
 *
 * Split by a second dimension (`across`), the answer is read by both and the stack is of its
 * pairs, «claude-opus-5-5 · high», each in its hue of the page, the rest folded into «other» as
 * values are; a pair's segment acts as its first value does.
 *
 * Under the cost or the tokens, a step's hint says what an hour of agent time took of them in that
 * step, as the summary tiles say it of the period (`perHour`), first among what it says of the
 * step: «An estimate at API prices of an hour of agent time: $17.9/h», named as the tiles' line
 * is, the cost's as an estimate, and keyed `per-hour` (`data-note`). It is a line across the hint
 * and not a row of its figures, so a hint narrowed beside its column on a phone keeps the room of
 * its names. It is a ratio, so it reads the same at every step: an hour or a minute is priced by
 * the agent time it holds as a day is, and the step still running by the time it has worked so
 * far. A step that worked no time, or has no figure in the measure, has no line, nor has any step
 * under the time; it has no «was», since the step compared with is said beside the sum. The chart
 * draws no axis for it, and its table no column. A partial cost has no hourly rate. The
 * hint, spoken description and table all say what the sum leaves out.
 *
 * A chart that fills (`fill`) takes the rest of the column its host lays it in, its plot growing
 * over its own height (`ChartSection`, `PeriodColumns`); as its table it stands at the table's.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ChartSection from '@/pages/analytics/components/ChartSection.vue'
import { useColourPlaces } from '@/pages/analytics/composables/useColourPlaces.ts'
import { useDayPairs } from '@/pages/analytics/composables/useDayPairs.ts'
import { useDayWords } from '@/pages/analytics/composables/useDayWords.ts'
import { useLineMarks } from '@/pages/analytics/composables/useLineActions.ts'
import type { BeforeSteps } from '@/pages/analytics/composables/usePeriodBefore.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import type { AccountsRead } from '@/pages/analytics/composables/useUsageRead.ts'
import { stepsSpan } from '@/pages/analytics/utils/analyticsPeriod.ts'
import type { OwnPeriod } from '@/pages/analytics/utils/analyticsPeriod.ts'
import { accountChanges, dayColumns, stackLines } from '@/pages/analytics/utils/dayFigures.ts'
import type { StackLine } from '@/pages/analytics/utils/dayFigures.ts'
import { perHour } from '@/pages/analytics/utils/panelAnswer.ts'
import { figureOf, partialCost, spentOf } from '@/pages/analytics/utils/usageFigures.ts'

import { MEASURES } from '@/shared/api/analyticsAddress.ts'
import type { Measure } from '@/shared/api/analyticsAddress.ts'
import type { Usage, UsageDimension, UsageReadFilters } from '@/shared/api/analyticsApi.ts'
import type { PeriodChartProps, PeriodLayer } from '@/shared/ui/chartGeometry.ts'
import PeriodColumns from '@/shared/ui/PeriodColumns.vue'
import PeriodColumnsTable from '@/shared/ui/PeriodColumnsTable.vue'
import { useChartSummaryLabels } from '@/shared/ui/useChartSummaryLabels.ts'

const props = defineProps<{
  /** The period by account behind the answer, for the account marks; none until it lands. */
  accounts: AccountsRead
  by: UsageDimension
  measure: Measure
  /** When the answer was asked for, which says which day is not over yet. */
  readAt: Date
  usage: Usage
  /** The second dimension the section is split by, which `usage` is read by too; null for none. */
  across?: UsageDimension | null
  /** The steps of the period before, to mark over each column; none marked without. */
  before?: BeforeSteps | null
  /** Whether the drawn chart takes the rest of its host's column, its plot growing into it. */
  fill?: boolean
  filters?: UsageReadFilters
  /** Whether the period is live, «Now» or «Today»: its chart opens on the step running. */
  live?: boolean
  /** Why the last press here did not narrow the view, in words; empty otherwise. */
  notice?: string
  /** The scope already names the only value this dimension can have. */
  scopedValue?: boolean
}>()
/**
 * A period pressed to narrow the view to it, or the periods a frame covers, as the reader's own
 * period they name and its name in full; or a value pressed, to open its side panel.
 */
const emit = defineEmits<{
  frame: [span: OwnPeriod, label: string]
  inspect: [value: string | null, label: string]
  step: [span: OwnPeriod, label: string]
}>()

const { t } = useI18n()
const summaryLabels = useChartSummaryLabels()
const words = useSpendingWords(() => props.usage.rows)
const dayWords = useDayWords()

/** How the period is cut: by days, by hours or by minutes. */
const step = computed(() => props.usage.period.step)

const title = computed(() =>
  words.stepChartTitle(props.measure, props.by, step.value, props.across),
)
/** The title under every measure, whose room its heading row keeps. */
const titles = computed(() =>
  MEASURES.map((each) => words.stepChartTitle(each, props.by, step.value, props.across)),
)

const { pairs, columns } = useDayPairs(props, words.duration)

/** Whether a read the chart's marks wait on has not brought them: it is under way, or failed. */
const unreadAs = (read: AccountsRead | BeforeSteps | null | undefined) =>
  read === 'loading' || read === 'failed'

/**
 * The marks whose read is under way or failed: the steps of the period before, the accounts. Their
 * keys keep their room from the chart's first drawing, so the read that lands after it moves
 * nothing under the legend.
 */
const unread = computed(() => {
  const held: PeriodLayer[] = []
  if (unreadAs(props.before)) held.push('outline')
  if (unreadAs(props.accounts)) held.push('change')
  return held
})

/** Give the chart, its spoken description and its table the same basis for each sum. */
function stepFigures(index: number) {
  const prior = pairs.value[index]?.previous
  const before = prior ? spentOf(prior) : null
  const point = columns.value.series[index]
  const now = point ? spentOf(point) : null
  const notes = [...(pairs.value[index]?.notes ?? [])]
  if (now && partialCost(props.measure, now))
    notes.push(t('analytics.figures.costExcluded', { tokens: words.unpriced(now) }))
  if (before && partialCost(props.measure, before))
    notes.push(t('analytics.table.moved.absent.cost.partialBefore'))
  return {
    ...(before ? { before: figureOf(props.measure, before) } : {}),
    ...(notes.length ? { notes } : {}),
    ...(now ? hourPriceOf(now) : {}),
  }
}

function hourPriceOf(spent: ReturnType<typeof spentOf>) {
  if (props.measure === 'time') return {}
  const rate = perHour(props.measure, spent, null)
  if (!rate) return {}
  const said = words.perHour(props.measure, rate)
  return { aside: { key: 'per-hour', name: said.detail, figure: said.short } }
}

/** A series' name: its value's, or «Other, 3 more» for the rest, as the rings and bars say it. */
function seriesName({ folded, line }: StackLine) {
  return line
    ? words.lineLabel(props.by, line)
    : t('analytics.values.other', { count: folded.length }, folded.length)
}

/** How many of the values a rest holds its key's hint names, the largest first. */
const NAMED = 8
/** What the rest of a stack holds, for its key's hint; nothing for a series of one value. */
function restHolds({ folded }: StackLine) {
  if (!folded.length) return {}
  const names = folded
    .slice(0, NAMED)
    .map((line) => words.lineLabel(props.by, line))
    .join(', ')
  const count = folded.length - NAMED
  return { holds: count > 0 ? t('analytics.values.restNames', { names, count }) : names }
}

/** A series' name in runs where it holds a task's title. */
const seriesRuns = (line: NonNullable<StackLine['line']>) => words.lineRuns(props.by, line)

/** The page's colour keys, which the stack's hues are ranked over (`useColourPlaces`). */
const places = useColourPlaces()
const stacked = computed(() =>
  stackLines({ ...props, places: places.rows(props.by, props.across) }),
)
const marks = useLineMarks({
  words,
  by: () => props.by,
  lines: () => stacked.value.flatMap((one) => (one.line ? [one.line] : [])),
  inspect: (value, label) => emit('inspect', value, label),
})

const series = computed(() =>
  stacked.value.map((one) => ({
    ...one,
    label: seriesName(one),
    ...restHolds(one),
    ...(one.line ? { labelEnd: words.lineEnd(one.line), labelRuns: seriesRuns(one.line) } : {}),
    ...(one.line ? marks.markOf(one.line) : {}),
  })),
)

/** The steps' names in full, as a press of one says what it narrows to. */
function spanName(first: number, last: number) {
  const [from, to] = [props.usage.series[first], props.usage.series[last]]
  if (!from || !to) return ''
  if (step.value === 'day')
    return first === last
      ? words.fullDay(from.start)
      : `${words.fullDay(from.start)} – ${words.fullDay(to.start)}`
  return t('analytics.drill.clock', {
    from: words.stepName(from.start, step.value).label,
    to: words.stepName(to.end, step.value).label,
  })
}

/**
 * What pressing the period at `index` does, as its name: narrow the view to it. An hour or a
 * minute still to come, as an hour of «Today» after the one running, has nothing yet and only
 * shows.
 */
function actionOf(index: number) {
  const start = props.usage.series[index]?.start
  if (!start) return {}
  if (step.value === 'day')
    return { action: t('analytics.drill.day', { day: spanName(index, index) }) }
  if (Date.parse(start) > props.readAt.getTime()) return {}
  return { action: t('analytics.drill.step', { span: spanName(index, index) }) }
}

/** The chart's words, its scale and its axis, in the page's measure and step. */
const said = computed(() => dayWords(props.measure, step.value))

const chart = computed<PeriodChartProps>(() => ({
  label: title.value,
  series: series.value,
  columns: dayColumns({ ...props, usage: columns.value }, series.value, props.readAt).map(
    (column, index) => ({
      ...column,
      ...words.stepName(column.key, step.value),
      ...stepFigures(index),
      ...actionOf(index),
    }),
  ),
  formatShare: words.markShare,
  formatPart: words.share,
  marks:
    typeof props.accounts === 'object'
      ? accountChanges(props.accounts, props.measure).map((change) => ({
          at: change.at,
          label: words.accounts(change.came, change.left),
        }))
      : [],
  unread: unread.value,
  words: said.value.words,
  formatValue: said.value.formatValue,
  valueAxis: said.value.valueAxis,
}))

/** The places of the periods keyed `first` and `last` in the answer's steps. */
const placeOf = (key: string) => props.usage.series.findIndex((point) => point.start === key)

/** A period pressed, in the chart or its table: the view narrowed to it. */
function period(key: string) {
  const at = placeOf(key)
  const span = stepsSpan(props.usage, at, at)
  if (span) emit('step', span, spanName(at, at))
}

/** The periods a frame covers: the page's period set to them. */
function frame(firstKey: string, lastKey: string) {
  const [first, last] = [placeOf(firstKey), placeOf(lastKey)]
  const span = stepsSpan(props.usage, first, last)
  if (span) emit('frame', span, spanName(first, last))
}
</script>

<template>
  <ChartSection
    class="spending-days"
    :title="title"
    :titles="titles"
    :notice="notice"
    :fill="fill"
  >
    <template #chart>
      <PeriodColumns
        :summary-labels="summaryLabels"
        v-bind="chart"
        :fill="fill"
        :live="live"
        :name-single="!scopedValue"
        frames
        @period="period"
        @span="frame"
        @series="marks.select"
        @follow="marks.follow"
      />
    </template>
    <template #table>
      <PeriodColumnsTable
        v-bind="chart"
        @period="period"
        @series="marks.select"
        @follow="marks.follow"
      />
    </template>
  </ChartSection>
</template>
