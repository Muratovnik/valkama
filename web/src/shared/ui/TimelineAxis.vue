<script setup lang="ts">
/**
 * The time axis of the timeline's tracks (`TimelineTracks`): the moments it names and, on each
 * fold of idle hours, the fold's length, on one line over the lanes. Each word is measured as it
 * is drawn and written only where it keeps a space from every other word and stands inside the
 * axis (`placeLabels`): a fold's length first where its own mark holds it, then each day's first
 * moment, then the other moments, then the lengths that run past their marks, and where a fold's
 * length has no room, its bare mark «⋯». A fold keeps its mark and its hint whatever its words.
 *
 * A reader of the page selects it by `data-region="axis"`, a fold by `data-fold` (its place among
 * the scope's folds) and the words a fold writes by `data-part="fold-words"`.
 */
import { computed, ref, shallowRef, watch } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import ChartTicks from '@/shared/ui/ChartTicks.vue'
import type { AxisLabel } from '@/shared/ui/timelineGeometry.ts'
import { placeLabels } from '@/shared/ui/timelineGeometry.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  /** The folds the field shows: where each starts, how wide its mark is, its words and hint. */
  folds: readonly { hint: string; index: number; text: string; width: number; x: number }[]
  /** The moments the axis could name, each the first of its day or not. */
  ticks: readonly { at: number; day: boolean; text: string; x: number }[]
  /** How wide the field is, in pixels. */
  width: number
  /** Position of a chosen instant inside the visible field. */
  momentX?: number
}>()

/** A fold's bare mark, written where its length has no room. */
const FOLD_MARK = '⋯'
const RANKS = { day: 1, foldInside: 0, foldMark: 4, foldOver: 3, moment: 2 }

const ruler = ref<HTMLElement | null>(null)
const rulerWords = computed(() => [
  ...new Set([
    ...props.ticks.map((tick) => tick.text),
    ...props.folds.map((fold) => fold.text),
    FOLD_MARK,
  ]),
])
const probes = shallowRef<HTMLSpanElement[]>([])
const widths = shallowRef(new Map<string, number>())

function readWidths() {
  widths.value = new Map(
    probes.value.map((probe) => [probe.textContent ?? '', probe.getBoundingClientRect().width]),
  )
}

watch(
  [ruler, rulerWords],
  () => {
    probes.value = Array.from(ruler.value?.querySelectorAll('span') ?? [])
    readWidths()
  },
  { flush: 'post' },
)
useResizeObserver(probes, readWidths)

// Place a label only after its width on the page is known, including the fallback font.
const measure = (text: string) => widths.value.get(text) ?? Number.POSITIVE_INFINITY

const placed = computed(() => {
  const labels: AxisLabel[] = props.ticks.map((tick) => ({
    group: `tick:${tick.at}`,
    key: `tick:${tick.at}`,
    rank: tick.day ? RANKS.day : RANKS.moment,
    width: measure(tick.text),
    x: tick.x,
  }))
  for (const fold of props.folds) {
    const width = measure(fold.text)
    const middle = fold.x + fold.width / 2
    const group = `fold:${fold.index}`
    const rank = width <= fold.width ? RANKS.foldInside : RANKS.foldOver
    labels.push(
      { group, key: `fold:${fold.index}`, rank, width, x: middle },
      {
        group,
        key: `mark:${fold.index}`,
        rank: RANKS.foldMark,
        width: measure(FOLD_MARK),
        x: middle,
      },
    )
  }
  return placeLabels(labels, props.width)
})

const shownTicks = computed(() =>
  props.ticks
    .filter((tick) => placed.value.has(`tick:${tick.at}`))
    .map((tick) => ({
      edge: 'middle' as const,
      key: tick.at,
      offset: props.width ? tick.x / props.width : 0,
      text: tick.text,
    })),
)

/** Each fold with the words it writes, where they start against its mark, or none. */
const shownFolds = computed(() =>
  props.folds.map((fold) => {
    const length = placed.value.get(`fold:${fold.index}`)
    const mark = placed.value.get(`mark:${fold.index}`)
    if (length !== undefined) return { ...fold, words: fold.text, wordsAt: length - fold.x }
    if (mark !== undefined) return { ...fold, words: FOLD_MARK, wordsAt: mark - fold.x }
    return { ...fold, words: '', wordsAt: 0 }
  }),
)
</script>

<template>
  <div
    class="timeline-axis"
    data-region="axis"
  >
    <span
      ref="ruler"
      class="timeline-axis-ruler"
      aria-hidden="true"
    >
      <span
        v-for="word in rulerWords"
        :key="word"
        class="timeline-axis-probe"
        >{{ word }}</span
      >
    </span>
    <ChartTicks
      along="inline"
      :ticks="shownTicks"
    />
    <span
      v-if="momentX !== undefined"
      class="timeline-moment"
      aria-hidden="true"
      data-part="chosen-moment"
      :style="{ insetInlineStart: `${momentX}px` }"
    />
    <span
      v-for="fold in shownFolds"
      :key="fold.index"
      v-tooltip.detail="fold.hint"
      class="timeline-fold"
      role="img"
      :aria-label="fold.hint"
      :data-fold="fold.index"
      :style="{ insetInlineStart: `${fold.x}px`, inlineSize: `${fold.width}px` }"
    >
      <span
        v-if="fold.words"
        class="timeline-fold-words"
        aria-hidden="true"
        data-part="fold-words"
        :style="{ insetInlineStart: `${fold.wordsAt}px` }"
        >{{ fold.words }}</span
      >
    </span>
  </div>
</template>

<style scoped>
/* One line over the lanes, in the figures the axis's names are drawn and measured in. */
.timeline-axis {
  position: relative;
  min-block-size: var(--space-5);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
}

.timeline-axis-ruler {
  position: absolute;
  display: grid;
  inline-size: 0;
  block-size: 0;
  overflow: hidden;
  pointer-events: none;
  visibility: hidden;
}

.timeline-axis-probe {
  inline-size: max-content;
  white-space: nowrap;
}

.timeline-moment {
  position: absolute;
  inset-block: 0;
  inline-size: 2px;
  background-color: var(--color-text);
  pointer-events: none;
}

/* A fold's mark takes the pointer for its hint; its words stand where the placing put them. */
.timeline-fold {
  position: absolute;
  inset-block: 0;
}

.timeline-fold-words {
  position: absolute;
  inset-block: 0;
  display: grid;
  align-items: center;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}
</style>
