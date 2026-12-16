<script setup lang="ts">
/**
 * How a chain's scope moved: everything it has ever held, and how much of that
 * is closed. The distance between the two lines is the open work, shaded so the
 * question the owner asks — is this converging — is answered by its shape before
 * any number is read.
 *
 * One axis and two cumulative series on it. The drawing stretches to the card's
 * width, so the strokes do not scale with it and every label is HTML beside the
 * drawing rather than SVG text the stretch would distort. The numbers are in the
 * accessible name and in the readout, never only in a line's colour.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { dayFormat, seriesDate } from '@/widgets/work-item-inspector/utils/chainSummary.ts'

import type { ChainDay } from '@/shared/api/planningChainApi.ts'
import { statePresentation } from '@/shared/lib/uiSystem.ts'
import {
  STEP_HEIGHT,
  STEP_WIDTH,
  stepAcross,
  stepPath,
  stepX,
  stepY,
} from '@/shared/ui/windowGeometry.ts'
import type { StepFrame } from '@/shared/ui/windowGeometry.ts'

const props = defineProps<{ series: readonly ChainDay[] }>()

const { t, locale } = useI18n()

const ceiling = computed(() => Math.max(1, ...props.series.map((day) => day.total)))

/**
 * Time runs along the x axis by calendar day. The series lists only the days
 * something changed, so spacing points evenly would squeeze a quiet month into
 * one step; and because the totals are cumulative, each value holds until the
 * next change, which is why the lines are drawn as steps: the step line's own
 * plot and path (`windowGeometry`), from the first day to the last.
 */
const moments = computed(() => props.series.map((day) => seriesDate(day.day).valueOf()))
const frame = computed<StepFrame>(() => ({
  from: moments.value[0] ?? 0,
  to: moments.value.at(-1) ?? 0,
  top: ceiling.value,
}))

const x = (index: number) => stepX(frame.value, moments.value[index] ?? frame.value.from)
const y = (value: number) => stepY(frame.value, value)

function line(read: (day: ChainDay) => number): string {
  const points = props.series.map((day, index) => ({
    at: moments.value[index] ?? frame.value.from,
    value: read(day),
  }))
  return stepPath(frame.value, points, frame.value.to)
}

const totalPath = computed(() => line((day) => day.total))
const closedPath = computed(() => line((day) => day.closed_total))

/**
 * The open gap: forward along the scope steps, down to the closed line at the
 * last day, then back along the closed steps undone in reverse. A forecast's
 * range (`corridorIn`) runs between two straight edges, not steps, so it is
 * not this shape.
 */
const gapPath = computed(() => {
  const closed = props.series.map((day) => y(day.closed_total).toFixed(2))
  const last = props.series.length - 1
  const back: string[] = []
  for (let index = last; index > 0; index -= 1)
    back.push(`V${closed[index - 1]}`, `H${x(index - 1).toFixed(2)}`)
  return `${totalPath.value} V${closed[last]} ${back.join(' ')} Z`
})

const format = computed(() => dayFormat(locale.value))
function dayLabel(day: string): string {
  return format.value.format(seriesDate(day))
}

const hovered = ref<number | null>(null)
const shown = computed(() => hovered.value ?? props.series.length - 1)
const point = computed(() => props.series[shown.value])
const crosshair = computed(() =>
  stepAcross(frame.value, moments.value[shown.value] ?? frame.value.from),
)

function readout(day: ChainDay) {
  return {
    day: dayLabel(day.day),
    total: day.total,
    closed: day.closed_total,
    open: day.total - day.closed_total,
  }
}

const summary = computed(() => {
  const first = props.series[0]
  const last = props.series.at(-1)
  if (!first || !last) return ''
  return t('workItem.chain.chartSummary', {
    from: dayLabel(first.day),
    to: dayLabel(last.day),
    start: first.total,
    ...readout(last),
  })
})

function track(event: PointerEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  if (box.width === 0 || props.series.length < 2) return
  const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  const { from, to } = frame.value
  const target = from + ratio * (to - from)
  // The value on a day is the last change on or before it.
  const after = moments.value.findIndex((at) => at > target)
  hovered.value = after === -1 ? moments.value.length - 1 : Math.max(0, after - 1)
}
</script>

<template>
  <figure
    class="chain-chart"
    role="img"
    :aria-label="summary"
  >
    <!-- The day leads: the three figures after it are that day's. -->
    <div
      class="chain-legend"
      aria-hidden="true"
    >
      <span class="chain-day">{{ dayLabel(point.day) }}</span>
      <span class="chain-key"
        ><span class="chain-swatch swatch-total" />{{
          t('workItem.chain.seriesTotal', { count: point.total })
        }}</span
      >
      <span class="chain-key"
        ><span
          class="chain-swatch swatch-closed"
          :data-tone="statePresentation('work-item-chain-group', 'done').tone"
        />{{ t('workItem.chain.seriesClosed', { count: point.closed_total }) }}</span
      >
      <span class="chain-key"
        ><span class="chain-swatch swatch-open" />{{
          t('workItem.chain.seriesOpen', { count: point.total - point.closed_total })
        }}</span
      >
    </div>
    <!-- Pointer-only enhancement: the readout above follows the pointer; the
         same numbers are in the figure's accessible name and the summary line. -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
    <div
      class="chain-plot"
      aria-hidden="true"
      @pointermove="track"
      @pointerleave="hovered = null"
    >
      <span class="chain-ceiling">{{ ceiling }}</span>
      <svg
        class="chain-svg"
        preserveAspectRatio="none"
        focusable="false"
        :viewBox="`0 0 ${STEP_WIDTH} ${STEP_HEIGHT}`"
      >
        <line
          class="chain-baseline"
          x1="0"
          vector-effect="non-scaling-stroke"
          :y1="STEP_HEIGHT"
          :x2="STEP_WIDTH"
          :y2="STEP_HEIGHT"
        />
        <path
          class="chain-gap"
          :d="gapPath"
        />
        <path
          class="chain-line line-total"
          vector-effect="non-scaling-stroke"
          :d="totalPath"
        />
        <path
          class="chain-line line-closed"
          vector-effect="non-scaling-stroke"
          :d="closedPath"
          :data-tone="statePresentation('work-item-chain-group', 'done').tone"
        />
      </svg>
      <span
        v-if="hovered !== null"
        class="chain-crosshair"
        :style="{ insetInlineStart: crosshair }"
      />
    </div>
    <div
      class="chain-axis"
      aria-hidden="true"
    >
      <span>{{ dayLabel(series[0].day) }}</span>
      <span>{{ dayLabel(series[series.length - 1].day) }}</span>
    </div>
  </figure>
</template>

<style scoped>
.chain-chart {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
}

.chain-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  align-items: center;
  color: var(--color-text-muted);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
}

.chain-key {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
}

.chain-day {
  color: var(--color-text);
}

.chain-swatch {
  width: 14px;
  height: 3px;
  border-radius: var(--radius-status);

  &.swatch-total {
    background: var(--color-text);
  }

  /* Closed work in the chain's own colour for finished work, as the branch
     map draws it; the swatch is a mark, so the tone is its ink. */
  &.swatch-closed {
    color: var(--color-text-tertiary);
    background: currentcolor;

    &[data-tone='success'] {
      color: var(--color-success);
    }
  }

  &.swatch-open {
    height: 10px;
    background: color-mix(in srgb, var(--color-text) 16%, transparent);
  }
}

/* The ceiling's figure stands in a band of its own above the drawing, so a
   scope line at the ceiling runs under it rather than through it. */
.chain-plot {
  position: relative;
  height: 76px;
  padding-top: var(--space-4);
}

.chain-ceiling {
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: 0;
  color: var(--color-text-tertiary);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
}

.chain-svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.chain-baseline {
  stroke: var(--color-rule-strong);
  stroke-width: 1;
}

.chain-gap {
  fill: color-mix(in srgb, var(--color-text) 16%, transparent);
}

.chain-line {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2;

  &.line-total {
    stroke: var(--color-text);
  }

  &.line-closed {
    stroke: var(--color-text-tertiary);

    &[data-tone='success'] {
      stroke: var(--color-success);
    }
  }
}

.chain-crosshair {
  position: absolute;
  inset-block: var(--space-4) 0;
  width: 1px;
  background: var(--color-rule-strong);
  pointer-events: none;
}

.chain-axis {
  display: flex;
  justify-content: space-between;
  color: var(--color-text-tertiary);
  font: var(--font-count);
}
</style>
