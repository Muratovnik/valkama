<script setup lang="ts">
/**
 * One lane of the timeline's tracks (`TimelineTracks`): a track's states, its calls, or a row of a
 * card's strip, drawn along the time axis every lane shares. A mark is a band from its start to
 * its end; a fold of hours with no work cuts it, and stands in it as a dotted gap of one width. A
 * stretch still running reaches now and is hatched, the one sign of a figure not final yet; one
 * whose card may still move is underlined; one on another card is muted.
 *
 * A mark is a picture of its stretch, named by its whole sentence and hinted by the one hint
 * system, walked with the arrows: ← and → go to the stretch before and the next, Home and End to
 * the first and the last of the scope, the view moving to show it (`reach`); ← from the first, or
 * Escape, goes back to the track's row. + and − zoom about the mark. A stretch a fold cuts in two
 * is one stop, on its first part.
 */
import { computed, nextTick, ref } from 'vue'

import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import type { TimeField, TimeView } from '@/shared/ui/timelineGeometry.ts'
import { drawnFolds, drawnParts, nextStretch, withinFold } from '@/shared/ui/timelineGeometry.ts'
import type { LaneMark } from '@/shared/ui/timelineMarks.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  field: TimeField
  /** States, calls or a strip's row: how tall its marks stand. */
  kind: 'calls' | 'states' | 'strip'
  label: string
  marks: readonly LaneMark[]
  now: number
  view: TimeView
}>()

const emit = defineEmits<{
  /** The keyboard went to a stretch, which the view is to show. */
  reach: [index: number]
  /** + or − on a mark, about its place in the field. */
  zoom: [factor: number, anchor: number]
}>()

/** The lane's height and its marks' band in it, in pixels. */
const HEIGHT = 24
const BANDS = {
  calls: { top: 9, size: 6 },
  states: { top: 5, size: 14 },
  strip: { top: 3, size: 18 },
}
/** The room a strip's words need inside a span before they are drawn there. */
const WORDS_ROOM = 48
const ZOOM_STEP = 2

const band = computed(() => BANDS[props.kind])

const drawn = computed(() => {
  const parts = drawnParts(props.marks, props.field, props.view, props.now)
  // A part is keyed by its place in its stretch, so a pan moves it rather than draws it anew.
  let piece = 0
  return parts.flatMap((part, at) => {
    const mark = props.marks[part.index]
    if (!mark) return []
    const first = at === 0 || parts[at - 1]?.index !== part.index
    piece = first ? 0 : piece + 1
    return [{ ...part, first, key: `${mark.key}:${piece}`, mark }]
  })
})

const folds = computed(() => drawnFolds(props.field, props.view))

type Part = (typeof drawn.value)[number]

/**
 * What a part says of its stretch, as data the styles and the tests read. The first part of each
 * stretch is its stop; the rest are pictures of it, hidden. A mark that is not muted, or not
 * running, carries no attribute for it at all, which is what the styles read.
 */
function partAttrs({ first, index, mark }: Part) {
  const said = first
    ? { 'role': 'img', 'aria-label': mark.name, 'tabindex': -1 }
    : { 'aria-hidden': 'true' as const }
  return {
    ...said,
    'data-look': mark.look,
    'data-muted': mark.muted ? '' : undefined,
    'data-open': mark.end === null ? '' : undefined,
    'data-slot': mark.slot,
    'data-stretch': index,
    'data-tone': mark.tone,
  }
}
const partClass = (part: Part) => ({ hatched: part.mark.end === null })
const center = (part: Part) => part.x + part.width / 2

const drawing = ref<SVGSVGElement | null>(null)
const markOf = (index: number) =>
  drawing.value?.querySelector<SVGElement>(`[data-stretch="${index}"][tabindex]`)

function backToRow(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  placeFocus(drawing.value?.closest<HTMLElement>('tr'))
}

/** Where a key goes along the stretches, past any a fold holds whole, which draws nothing of it. */
function nextShown(from: number, key: string): number | null {
  const onward = { End: 'ArrowLeft', Home: 'ArrowRight' }[key] ?? key
  let to = nextStretch(props.marks.length, from, key)
  while (
    to !== null &&
    withinFold(props.marks[to] ?? { end: 0, start: 0 }, props.field.folds, props.now)
  )
    to = nextStretch(props.marks.length, to, onward)
  return to
}

const ZOOMS: Readonly<Record<string, number>> = {
  '+': ZOOM_STEP,
  '=': ZOOM_STEP,
  '-': 1 / ZOOM_STEP,
}
const WALKS = new Set(['ArrowLeft', 'ArrowRight', 'End', 'Home'])

async function walk(event: KeyboardEvent, index: number, center: number) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const factor = ZOOMS[event.key]
  if (factor !== undefined) {
    event.preventDefault()
    event.stopPropagation()
    emit('zoom', factor, center)
    return
  }
  if (event.key === 'Escape') {
    backToRow(event)
    return
  }
  if (event.shiftKey || !WALKS.has(event.key)) return
  const to = nextShown(index, event.key)
  if (to === null && event.key === 'ArrowLeft') {
    backToRow(event)
    return
  }
  event.preventDefault()
  event.stopPropagation()
  if (to === null) return
  emit('reach', to)
  await nextTick()
  walkFocus(markOf(to))
}

/** Focus given to the lane goes to its first mark the field shows. */
function enter() {
  const first = drawn.value.find((part) => part.first)
  if (first) walkFocus(markOf(first.index))
}

defineExpose({ enter })
</script>

<template>
  <svg
    ref="drawing"
    class="timeline-lane"
    role="group"
    :aria-label="label"
    :data-kind="kind"
    :width="field.width"
    :height="HEIGHT"
    :viewBox="`0 0 ${field.width} ${HEIGHT}`"
  >
    <text
      v-for="fold in folds"
      :key="fold.index"
      class="lane-fold"
      aria-hidden="true"
      text-anchor="middle"
      :data-fold="fold.index"
      :x="fold.x + fold.width / 2"
      :y="HEIGHT / 2 + 4"
    >
      ⋯
    </text>
    <template
      v-for="part in drawn"
      :key="part.key"
    >
      <!-- A stretch is a picture of its state, walked with the arrows as one stop. -->
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
      <rect
        v-tooltip.detail="part.mark.hint"
        class="lane-mark series-fill"
        :class="partClass(part)"
        :x="part.x"
        :y="band.top"
        :width="part.width"
        :height="band.size"
        data-hint-mark
        v-bind="partAttrs(part)"
        @keydown="(event: KeyboardEvent) => walk(event, part.index, center(part))"
      />
      <rect
        v-if="part.mark.provisional"
        class="lane-provisional"
        aria-hidden="true"
        data-mark="provisional"
        height="2"
        :x="part.x"
        :y="band.top + band.size + 1"
        :width="part.width"
      />
      <svg
        v-if="part.mark.text && part.first && part.width >= WORDS_ROOM"
        class="lane-words"
        aria-hidden="true"
        :x="part.x"
        :y="band.top"
        :width="part.width"
        :height="band.size"
      >
        <text
          class="lane-word"
          x="6"
          :y="band.size / 2 + 4"
        >
          {{ part.mark.text }}
        </text>
      </svg>
    </template>
  </svg>
</template>

<style scoped src="@/shared/ui/seriesFill.css"></style>

<style scoped src="@/shared/ui/hatch.css"></style>

<style scoped>
/* The lane draws at its field's width, its marks at their moments' places. */
.timeline-lane {
  display: block;
  overflow: hidden;
}

/* A mark lifts under the pointer and the keyboard, as every chart's mark does; it takes the
   keyboard's ring as its own outline, drawn round its band. */
.lane-mark {
  shape-rendering: crispedges;

  &:hover,
  &:focus-visible {
    fill: var(--series-lifted);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: 1px;
  }

  &[data-muted] {
    opacity: 0.4;
  }
}

/* The fold's gap in each lane, in the tertiary ink the axis names its length in. */
.lane-fold {
  font: var(--font-count);
  fill: var(--color-text-tertiary);
}

/* A card that may still move, as the legend names it: a hair under its stretch, in the ink. */
.lane-provisional {
  fill: var(--color-text);

  @media (forced-colors: active) {
    fill: CanvasText;
  }
}

/* A strip's words stand inside their span, cut at its end. */
.lane-word {
  font: var(--font-detail);
  fill: var(--color-text);
  pointer-events: none;
}
</style>
