<script setup lang="ts">
/**
 * One small chart of the span per value, all on one scale whose top is read once by assistive technology, so
 * a short column means less in every chart alike: each a name on one line (cut with an ellipsis,
 * a name of two parts in its first part, `PairName`; whole in its hint), its figure for the whole
 * span, and a column per period. The first and last columns keep their supplied labels below
 * the plot (`data-period-label`), once for a single column. The named marks already announce
 * them to screen readers. The categories come first, in the order given, then the folded
 * tail; work with nothing to file it under and work nobody can place close the chart in a list of
 * their own set apart by air, by name and figure, with no chart and no part in the scale
 * (`placeMultiples`). `SmallMultiplesTable` is the same numbers as a table.
 *
 * A column is drawn in its value's hue (`seriesFill.css`), the one the value has wherever the page
 * draws it, and a name always stands beside it: a hue never speaks alone.
 *
 * Every mark has its hint (`markHints.ts`), beside its value's swatch: a chart's name says its
 * share of the whole where the caller says how a share reads (`formatShare`), whole however it is
 * cut; a period of a chart, where the caller names the periods (`periods`), says its figure and
 * its name. A hint stands at its mark (`data-hint-mark`): a name's at the name, a period's at its
 * column, or at its floor where it has none, and may stand over a neighbouring chart. A period
 * takes the pointer over its whole height and its half of the gap to each neighbour, and a little
 * past the plot's ends and under its floor, so a column a pixel wide answers a pointer aimed at it.
 * The charts are one stop for Tab, walked with the arrows (`useMarkWalk`): → and ← go along a
 * chart's name and then its periods, where they are named, on to the next chart's name, ↓ and ↑ to
 * the same place in the next chart and the one before, and Home and End to the first name and the
 * last place; the names apart close the walk. A period the keyboard stands on is a picture of its
 * figure, named by its hint. A name that only showed, and every period, was out of the keyboard's
 * reach, its hint with it, and each name that acted was a stop of its own.
 * Presentational: a name whose value acts (`MarkAction`) is pressed as its value's row is, a link
 * sent out as `follow` with the press, a button as `select` with the key; the rest only show. A
 * name named by what it does is described by its whole words where that names a part of them.
 */
import { computed, ref, useId } from 'vue'

import { markPartId, markTag, roundAxis } from '@/shared/ui/chartGeometry.ts'
import type { ValueAxis } from '@/shared/ui/chartGeometry.ts'
import ChartTouchSummary from '@/shared/ui/ChartTouchSummary.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { multiplePeriodHint, namedHint } from '@/shared/ui/markHints.ts'
import { placeMultiples, shownValue } from '@/shared/ui/multiplesGeometry.ts'
import type {
  MultiplePeriod,
  MultiplesWords,
  PlacedMultiple,
  SmallMultiple,
} from '@/shared/ui/multiplesGeometry.ts'
import PairName from '@/shared/ui/PairName.vue'
import type { TooltipBody } from '@/shared/ui/tooltipAnchors.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import type { ChartSummaryLabels } from '@/shared/ui/useChartSummaryLabels.ts'
import { useMarkWalk } from '@/shared/ui/useMarkWalk.ts'

const props = defineProps<{
  /** What the charts show, as their accessible name: "Agent time per day of each, by task". */
  label: string
  multiples: readonly SmallMultiple[]
  words: MultiplesWords
  /** The periods in column order, for the time axis and each column's hint. */
  periods?: readonly MultiplePeriod[]
  summaryLabels?: ChartSummaryLabels
  /** The scale, where its top is other than a round step said as `formatValue` says it. */
  valueAxis?: ValueAxis
  /**
   * What each name's share is of, where the caller left out values that say nothing of how much
   * (`drawnLines`); what every chart adds up to by default.
   */
  whole?: number
  /** A share of the whole as the reader reads it, «42 % of the total», for each name's hint. */
  formatShare?: (ratio: number) => string
  /** A value as the reader reads it, for the scale's top and each period's hint. */
  formatValue: (value: number) => string
}>()

const emit = defineEmits<{ follow: [key: string, press: MouseEvent]; select: [key: string] }>()

const placed = computed(() =>
  placeMultiples(props.multiples, props.valueAxis ?? roundAxis(props.formatValue)),
)
const top = computed(() => placed.value.topText)

/** A chart's figure over the span: what its periods add up to, the ones it does not name too. */
const figureOf = (one: SmallMultiple) =>
  one.values.reduce<number>(
    (sum, value) => sum + (value !== null && Number.isFinite(value) && value > 0 ? value : 0),
    0,
  )

/** What each name's hint says its share of: the caller's whole, or what every chart adds up to. */
const whole = computed(
  () => props.whole ?? props.multiples.reduce((sum, one) => sum + figureOf(one), 0),
)

/** The hue a chart's swatch draws in: its columns', where it draws a chart; none apart. */
const slotOf = (one: PlacedMultiple) =>
  placed.value.shared.includes(one) ? (one.slot ?? 'other') : undefined

const nameHint = (one: PlacedMultiple) =>
  namedHint(
    { label: one.label, labelRuns: one.labelRuns, value: figureOf(one), slot: slotOf(one) },
    whole.value,
    props.formatShare,
  )

function figureAt(one: PlacedMultiple, index: number) {
  const value = shownValue(one, index)
  return value === null || value === undefined
    ? (props.words.absent ?? '—')
    : props.formatValue(value)
}

/** A period of a chart in its hint: its name and its figure, where the periods are named. */
function periodHint(one: PlacedMultiple, index: number) {
  const period = props.periods?.[index]
  const figure = figureAt(one, index)
  return period
    ? multiplePeriodHint(
        { label: one.label, labelRuns: one.labelRuns, slot: slotOf(one) },
        period.label,
        figure,
      )
    : undefined
}

const summaryPeriods = computed(() =>
  (props.periods ?? []).map((period) => ({ value: period.key, label: period.label })),
)

const summaryInitial = computed(() => summaryPeriods.value.at(-1)?.value ?? '')

function summaryBody(key: string): TooltipBody | undefined {
  const index = props.periods?.findIndex((period) => period.key === key) ?? -1
  const period = props.periods?.[index]
  if (!period) return undefined

  return {
    head: { name: period.label },
    rows: placed.value.shared.map((one) => ({
      key: one.key,
      name: one.label,
      runs: one.labelRuns,
      slot: slotOf(one),
      figure: figureAt(one, index),
    })),
  }
}

const ids = useId()
/** The id of a chart's words, which describe its name where its action says a part of them. */
const wordsId = (one: PlacedMultiple) => markPartId(ids, one.key, 'words')

/**
 * A name that acts is named by what it does, where it says so, else by its words; where what it
 * does names a part of its words only (`actsOnPart`), the whole words describe it.
 */
const nameAttrs = (one: PlacedMultiple) =>
  one.href || one.actionable
    ? {
        'href': one.href,
        'type': one.href ? undefined : 'button',
        'aria-label': one.action,
        'aria-describedby': one.action && one.actsOnPart ? wordsId(one) : undefined,
      }
    : {}

function press(one: PlacedMultiple, event: MouseEvent) {
  if (one.href) emit('follow', one.key, event)
  else if (one.actionable) emit('select', one.key)
}

/** A middle press on a link opens it elsewhere, and is a press on it all the same. */
function pressAside(one: PlacedMultiple, event: MouseEvent) {
  if (one.href && event.button === 1) emit('follow', one.key, event)
}

const columnStyle = (height: number) => ({ blockSize: `${height * 100}%` })

/** The walk's keys of a chart's name and of its period `index`, which never meet. */
const nameWalk = (one: PlacedMultiple) => `name:${one.key}`
const periodWalk = (one: PlacedMultiple, index: number) => `period:${one.key}:${index}`
/** Whether the periods are named, which gives each its hint and makes it a mark of the walk. */
const named = computed(() => Boolean(props.periods?.length))
const periodNamed = (index: number) => props.periods?.[index] !== undefined
function periodLabels(one: PlacedMultiple) {
  const last = one.heights.length - 1
  return props.periods?.filter((_, index) => index <= last && (index === 0 || index === last))
}

const charts = ref<HTMLElement | null>(null)
/** A chart a line: its name, then its periods where they are named; the names apart after them. */
const { markAttrs } = useMarkWalk(charts, () => [
  ...placed.value.shared.map((one) => [
    nameWalk(one),
    ...one.heights.flatMap((_, index) => (periodNamed(index) ? [periodWalk(one, index)] : [])),
  ]),
  ...placed.value.apart.map((one) => [nameWalk(one)]),
])
/** A name as a control where its value acts, and as the mark of the walk whatever it does. */
const nameMark = (one: PlacedMultiple) => ({ ...nameAttrs(one), ...markAttrs(nameWalk(one)) })
/** The periods' plot is read through each period where they are named, and hidden where not. */
const plotHidden = computed(() => (named.value ? undefined : 'true'))
/** A period the keyboard stands on is a picture its hint names; one with no name is none. */
const periodAttrs = (one: PlacedMultiple, index: number) =>
  periodNamed(index) ? { role: 'img', ...markAttrs(periodWalk(one, index)) } : {}
</script>

<template>
  <figure
    ref="charts"
    class="small-multiples"
    :aria-label="label"
  >
    <DataEmptyState
      v-if="!multiples.length"
      :title="words.empty"
      :description="words.emptyDescription"
      compact
    />
    <template v-else>
      <ChartTouchSummary
        v-if="summaryLabels && summaryPeriods.length && placed.shared.length"
        :labels="summaryLabels"
        :options="summaryPeriods"
        :initial="summaryInitial"
        :body-for="summaryBody"
      />
      <p class="multiples-scale visually-hidden">{{ words.scale }} {{ top }}</p>
      <ul class="multiples-grid">
        <li
          v-for="one in placed.shared"
          :key="one.key"
          class="multiple"
          :data-key="one.key"
          :data-kind="one.kind"
        >
          <component
            :is="markTag(one, 'span')"
            v-tooltip.detail="nameHint(one)"
            class="multiple-name one-line"
            v-bind="nameMark(one)"
            data-hint-mark
            @click="(event: MouseEvent) => press(one, event)"
            @auxclick="(event: MouseEvent) => pressAside(one, event)"
            ><span :id="wordsId(one)"
              ><PairName
                :name="one.label"
                :end="one.labelEnd"
                :runs="one.labelRuns" /></span
          ></component>
          <span class="multiple-value">{{ one.valueText }}</span>
          <span
            class="multiple-plot"
            :aria-hidden="plotHidden"
          >
            <span
              v-for="(height, index) in one.heights"
              :key="index"
              v-tooltip.detail="periodHint(one, index)"
              class="multiple-period"
              v-bind="periodAttrs(one, index)"
            >
              <span
                v-if="height"
                class="multiple-column series-fill"
                :data-slot="one.slot ?? 'other'"
                :style="columnStyle(height)"
                data-hint-mark
              />
              <!-- A period of nothing: its hint stands at its floor. -->
              <span
                v-else
                class="multiple-floor"
                data-hint-mark
              />
            </span>
          </span>
          <span
            v-if="named && one.heights.length"
            class="multiple-axis"
            aria-hidden="true"
          >
            <span
              v-for="period in periodLabels(one)"
              :key="period.key"
              data-period-label
              >{{ period.label }}</span
            >
          </span>
        </li>
      </ul>
      <ul
        v-if="placed.apart.length"
        class="multiples-apart"
      >
        <li
          v-for="one in placed.apart"
          :key="one.key"
          class="multiple-rest"
          :data-key="one.key"
          :data-kind="one.kind"
        >
          <component
            :is="markTag(one, 'span')"
            v-tooltip.detail="nameHint(one)"
            class="multiple-name one-line"
            v-bind="nameMark(one)"
            data-hint-mark
            @click="(event: MouseEvent) => press(one, event)"
            @auxclick="(event: MouseEvent) => pressAside(one, event)"
            ><span :id="wordsId(one)"
              ><PairName
                :name="one.label"
                :end="one.labelEnd"
                :runs="one.labelRuns" /></span
          ></component>
          <span class="multiple-value">{{ one.valueText }}</span>
        </li>
      </ul>
    </template>
  </figure>
</template>

<style scoped src="@/shared/ui/seriesFill.css"></style>

<style scoped>
.small-multiples {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
}

.multiple-axis {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  justify-content: space-between;
  overflow-wrap: anywhere;

  & > :only-child {
    margin-inline: auto;
  }
}

.multiples-scale,
.multiple-axis {
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

/* Make room for a client and its surface. Empty tracks must not crowd actual series. */
.multiples-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
  gap: var(--space-4) var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.multiple {
  display: grid;
  grid-template-rows: auto auto var(--space-12);
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  min-width: 0;
}

/* A name that acts is a line of the chart, not a control standing in it: the same words and box,
   with the pointer's hand and an underline as a name that opens something in a table has. A
   button takes no control's row height: «No task», which only acts as one, stood 40 pixels tall
   and its name 11 pixels under its neighbour's, a task's link. What a pointer presses reaches
   over the air above and under the line instead, to the 24 pixels WCAG 2.5.8 asks: padding the
   margin takes back, since the name's ellipsis clips anything drawn past its box. */
.multiple-name {
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: var(--color-text);
  font: var(--font-detail);
  text-align: start;
  text-decoration: none;
  background: none;

  &:is([type='button'], [href]) {
    padding-block: var(--space-1);
    margin-block: calc(-1 * var(--space-1));
    text-decoration: underline;
    text-decoration-color: var(--color-rule-strong);
    text-underline-offset: var(--space-half);
    cursor: pointer;

    &:hover {
      text-decoration-color: currentcolor;
    }
  }
}

.multiple-value {
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  white-space: normal;
}

/* A column per period standing on a floor, the full height being the shared scale's top. */
.multiple-plot {
  display: flex;
  gap: var(--space-half);
  align-items: flex-end;
  min-width: 0;
  border-block-end: 1px solid var(--color-rule-strong);
}

.multiple-period {
  position: relative;
  display: flex;
  flex: 1 1 0;
  align-items: flex-end;
  min-width: 0;
  block-size: 100%;

  /* Where the pointer finds a period: its whole height and its half of the gap to each
     neighbour, and past the plot's ends and under its floor as far as a pointer aimed at the
     column may stand off it (`hintReach.ts`). A span of sixty minutes draws columns a pixel
     wide, and 3px past the last one the pointer stood on nothing. */
  &::after {
    content: '';
    position: absolute;
    inset-block: 0 calc(-1 * var(--space-1));
    inset-inline: calc(-0.5 * var(--space-half));
  }

  &:first-child::after {
    inset-inline-start: calc(-1 * var(--space-1));
  }

  &:last-child::after {
    inset-inline-end: calc(-1 * var(--space-1));
  }
}

/* A period's column lifts under the pointer (`seriesFill.css`): the period's whole height is
   where the pointer finds it, so a short column lifts as a tall one does. */
.multiple-column {
  display: block;
  inline-size: 100%;
  min-block-size: 1px;
  border-start-start-radius: calc(var(--radius-status) - var(--space-1));
  border-start-end-radius: calc(var(--radius-status) - var(--space-1));

  .multiple-period:hover > & {
    background: var(--series-lifted);
  }
}

/* Where a period of nothing would rise from, for its hint to stand at. */
.multiple-floor {
  display: block;
  inline-size: 100%;
  block-size: 0;
}

/* What is no value of the dimension reads as a note on the charts, as in a ranked chart: apart
   by air, in the quiet ink, slanted, by its figure alone. */
.multiples-apart {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: var(--space-3) 0 0;
  list-style: none;
}

.multiple-rest {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-3);

  & .multiple-name {
    color: var(--color-text-tertiary);
    font-style: italic;
  }
}
</style>
