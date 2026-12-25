<script setup lang="ts">
/**
 * One lane of the timeline's tracks (`TimelineTracks`): a track's states, its calls, or a row of a
 * card's strip, drawn along the time axis every lane shares. A mark is a band from its start to
 * its end; a fold of hours with no work cuts it, and stands in it as a dotted gap of one width. A
 * track's state of work fills the band, one observed outside work stands as its lower half, and
 * the gap is an outline round the whole band (`heightOf`), so the three read apart by their shape
 * at any width and in grey; each mark says which as `data-height`, `full` or `low`. A pixel where
 * a state thinner than a pixel stands is drawn by a column of the look that took the most of it, at
 * that look's height (`pixelColumns`), over the parts, so the same short states read alike
 * wherever they fall on a pixel; the column takes the pointer and its hint lists the stretches in
 * it, and each of them keeps its stop for the keyboard, drawn by its ring and lift alone. The
 * keyboard's ring is drawn last in the lane, round the stop it holds, so no mark or column
 * covers a side of it. A
 * stretch still running reaches now and is hatched, the one sign of a figure not final yet, and so
 * is the column of a pixel it stands in, whichever look won the pixel; one whose card may still
 * move is underlined; one on another card is muted.
 *
 * A row of a card's strip is drawn whole through the folds (`stripParts`), since a card's state
 * goes on while no track works: a span ends a gap short of the next, so two of one paint stand
 * apart; a span's words stand inside it where its width holds them, measured in the font they
 * are drawn in, in the ground's ink, which every row's fill and its lifted paint stand at 4.5:1
 * or more to (`STRIP_PAINTS`), and in a forced palette's ground, which its ink and its grey do;
 * and a span of a card's state carries along its top a marker in its category's
 * tone, so the states beside each other read apart before their words do.
 *
 * A mark is a picture of its stretch, named by its whole sentence and hinted by the one hint
 * system, walked with the arrows: ← and → go to the stretch before and the next, Home and End to
 * the first and the last of the scope, the view moving to show it (`reach`); ← from the first, or
 * Escape, goes back to the track's row. + and − zoom about the mark. A stretch a fold cuts in two
 * is one stop, on its first part.
 */
import { computed, defineComponent, h, nextTick, ref } from 'vue'

import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { horizontalStep, nextStretch } from '@/shared/lib/navigationKeys.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { laidOutWidth } from '@/shared/lib/textWidth.ts'
import type { TimeField, TimeView } from '@/shared/ui/timelineGeometry.ts'
import {
  drawnFolds,
  drawnParts,
  pixelColumns,
  stripParts,
  withinFold,
} from '@/shared/ui/timelineGeometry.ts'
import type { LaneMark } from '@/shared/ui/timelineMarks.ts'
import TimelineStateMarker from '@/shared/ui/TimelineStateMarker.vue'
import type { TooltipValue } from '@/shared/ui/tooltipAnchors.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useCanvasFont } from '@/shared/ui/useCanvasFont.ts'

const props = defineProps<{
  field: TimeField
  /** States, calls or a strip's row: how tall its marks stand. */
  kind: 'calls' | 'states' | 'strip'
  label: string
  marks: readonly LaneMark[]
  now: number
  view: TimeView
  /** What a pixel that shows one look for several stretches says of them; none by default. */
  columnHint?: (marks: readonly LaneMark[]) => TooltipValue
  /**
   * Whether the lane is drawn: one far from what the reader sees keeps its place with nothing in
   * it. A question and not an answer, so that a lane coming near draws itself alone.
   */
  drawn?: () => boolean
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
/** A track's state observed outside work: the lower half of the states' band, on its foot. */
const LOW_BAND = { top: 12, size: 7 }
/** Where a strip's words start inside their span, and the room they keep before its end. */
const WORDS_INSET = 6
/** The ground left between a strip's span and the next, in pixels. */
const STRIP_GAP = 2
/** How tall a span's marker of its state stands along the top of its band. */
const MARKER = 3
const ZOOM_STEP = 2

const band = computed(() => BANDS[props.kind])
const strip = computed(() => props.kind === 'strip')
/** Where a mark stands in the lane: its kind's band, or that band's lower half where it is low. */
const bandOf = (mark: LaneMark) => (mark.height === 'low' ? LOW_BAND : band.value)

const drawing = ref<SVGSVGElement | null>(null)
const font = useCanvasFont(drawing)

/** A span's words, where its drawn width holds them with their inset on both sides. */
function wordsOf(mark: LaneMark, width: number) {
  if (!mark.text || !font.value) return ''
  return laidOutWidth(mark.text, font.value) + 2 * WORDS_INSET <= width ? mark.text : ''
}

const shows = computed(() => props.drawn?.() ?? true)
const placed = computed(() => {
  if (!shows.value) return []
  return strip.value
    ? stripParts(
        props.marks.map((mark) => ({ end: mark.end ?? props.now, start: mark.start })),
        props.field,
        props.view,
      )
    : drawnParts(props.marks, props.field, props.view, props.now)
})

/** A lane of states draws each pixel a part thinner than a pixel stands in as one look. */
const states = computed(() => props.kind === 'states')

const columns = computed(() =>
  states.value
    ? pixelColumns(
        placed.value,
        (index) => props.marks[index]?.look ?? '',
        props.field.width,
      ).flatMap((column) => {
        const mark = props.marks[column.winner]
        if (!mark) return []
        const held = column.indexes.flatMap((index) => props.marks[index] ?? [])
        const { size, top } = bandOf(mark)
        const hint = props.columnHint?.(held) ?? null
        // A pixel that holds a stretch still running is not final either, whichever look won it.
        const running = held.some((one) => one.end === null)
        return [{ ...column, hint, key: `column:${column.x}`, mark, running, size, top }]
      })
    : [],
)

type Column = (typeof columns.value)[number]

/**
 * What a pixel's column says as data: the look that won it, its paint, the stretches in it, and
 * whether one of them still runs.
 */
function columnAttrs({ indexes, mark, running }: Column) {
  return {
    'data-height': mark.height,
    'data-look': mark.look,
    'data-muted': mark.muted ? '' : undefined,
    'data-open': running ? '' : undefined,
    'data-parts': indexes.join(' '),
    'data-slot': mark.slot,
    'data-tone': mark.tone,
  }
}

const drawn = computed(() => {
  const parts = placed.value
  // A part is keyed by its place in its stretch, so a pan moves it rather than draws it anew.
  let piece = 0
  return parts.flatMap((part, at) => {
    const mark = props.marks[part.index]
    if (!mark) return []
    const first = at === 0 || parts[at - 1]?.index !== part.index
    piece = first ? 0 : piece + 1
    const width = strip.value ? part.width - Math.min(STRIP_GAP, part.width / 2) : part.width
    const words = first ? wordsOf(mark, width) : ''
    return [{ ...part, first, key: `${mark.key}:${piece}`, mark, width, words }]
  })
})

/** The folds' gaps a lane of tracks draws; a strip is drawn whole through them. */
const folds = computed(() => (strip.value ? [] : drawnFolds(props.field, props.view)))

type Part = (typeof drawn.value)[number]

/**
 * What a part says of its stretch, as data the styles and the tests read. The first part of each
 * stretch is its stop; the rest are pictures of it, hidden. A mark that is not muted, or not
 * running, carries no attribute for it at all, which is what the styles read.
 */
function partAttrs({ first, index, mark, width }: Part) {
  const said = first
    ? { 'role': 'img', 'aria-label': mark.name, 'tabindex': -1 }
    : { 'aria-hidden': 'true' as const }
  return {
    ...said,
    'data-folded': states.value && width < 1 ? '' : undefined,
    'data-height': mark.height,
    'data-look': mark.look,
    'data-muted': mark.muted ? '' : undefined,
    'data-open': mark.end === null ? '' : undefined,
    'data-slot': mark.slot,
    'data-selected': mark.selected ? '' : undefined,
    'data-stretch': index,
    'data-tone': mark.tone,
  }
}
const partClass = (part: Part) => ({ hatched: part.mark.end === null })
const center = (part: Part) => part.x + part.width / 2

const markOf = (index: number) =>
  drawing.value?.querySelector<SVGElement>(`[data-stretch="${index}"][tabindex]`)

function backToRow(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  placeFocus(drawing.value?.closest<HTMLElement>('tr'))
}

/**
 * The stretch whose stop took focus last, whose ring the lane draws over all it draws
 * (`lane-ring`). The ring stands only while a mark of the lane shows the keyboard's focus, as the
 * styles say, so focus a press placed shows none, and neither does focus gone from the lane.
 */
const holding = ref<number | null>(null)

function hold(event: FocusEvent) {
  const stretch = (event.target as SVGElement | null)?.dataset.stretch
  holding.value = stretch === undefined ? null : Number(stretch)
}

/**
 * How far the ring stands outside the box it rings: its width and its gap (`--size-focus-ring`
 * and the offset `.lane-ring` gives it). The lane clips what it draws at its field's ends, so the
 * columns never pass them, and a ring there keeps this much room inside the field.
 */
const RING_ROOM = 3

/**
 * The box the ring goes round: the stop's own, kept a ring's room inside the field. A stop at an
 * end is ringed that much in from it, whole, rather than cut by the lane's edge; a stop thinner
 * than the room left keeps its width and moves in.
 */
function ringBox(x: number, width: number) {
  const left = Math.max(x, RING_ROOM)
  const right = Math.min(x + width, props.field.width - RING_ROOM)
  return right > left
    ? { width: right - left, x: left }
    : { width, x: Math.min(left, props.field.width - RING_ROOM - width) }
}

const ring = computed(() => {
  const part = drawn.value.find((one) => one.first && one.index === holding.value)
  return part ? { ...bandOf(part.mark), ...ringBox(part.x, part.width) } : null
})

/**
 * The ring as a component of its own, so that only it draws again when focus moves: the lane's
 * render, with every mark in it, reads nothing of where the ring stands: drawing the lane again
 * at each key made a walk along the worst case take about two fifths longer.
 */
function drawRing() {
  const at = ring.value
  return at
    ? h('rect', {
        'aria-hidden': 'true',
        'data-mark': 'ring',
        'height': at.size,
        'width': at.width,
        'x': at.x,
        'y': at.top,
      })
    : null
}

const LaneRing = defineComponent({ setup: () => drawRing })

/** Where a key goes along the stretches, past any a fold holds whole, which draws nothing of it. */
// Unlike useListKeys, this walk skips folded time and returns to the row at its left edge.
function nextShown(from: number, key: string): number | null {
  const onward = { End: 'ArrowLeft', Home: 'ArrowRight' }[key] ?? key
  let to = nextStretch(props.marks.length, from, key)
  while (
    to !== null &&
    !strip.value &&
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
  if (event.shiftKey || horizontalStep(index, props.marks.length, event.key) === undefined) return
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
    @focusin="hold"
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
        :y="bandOf(part.mark).top"
        :width="part.width"
        :height="bandOf(part.mark).size"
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
      <TimelineStateMarker
        v-if="part.mark.category"
        :category="part.mark.category"
        :x="part.x"
        :y="band.top"
        :width="part.width"
        :height="MARKER"
      />
      <svg
        v-if="part.words"
        class="lane-words"
        aria-hidden="true"
        :x="part.x"
        :y="band.top"
        :width="part.width"
        :height="band.size"
      >
        <text
          class="lane-word"
          :x="WORDS_INSET"
          :y="band.size / 2 + 4"
        >
          {{ part.words }}
        </text>
      </svg>
    </template>
    <!-- A pixel of thin states, one look over the parts; the keyboard walks the parts under it. -->
    <rect
      v-for="column in columns"
      :key="column.key"
      v-tooltip.detail="column.hint"
      class="lane-column series-fill"
      aria-hidden="true"
      data-mark="column"
      :class="{ hatched: column.running }"
      :x="column.x"
      :y="column.top"
      :width="column.width"
      :height="column.size"
      data-hint-mark
      v-bind="columnAttrs(column)"
    />
    <!-- The keyboard's ring round the stop it holds, over every mark and column. -->
    <LaneRing class="lane-ring" />
  </svg>
</template>

<style scoped src="@/shared/ui/seriesFill.css"></style>

<style scoped src="@/shared/ui/hatch.css"></style>

<style scoped>
/* The lane draws at its field's width, its marks at their moments' places, its words in the
   font they are measured in. */
.timeline-lane {
  display: block;
  font: var(--font-detail);
  overflow: hidden;
}

/* A mark lifts under the pointer and the keyboard, as every chart's mark does. */
.lane-mark {
  shape-rendering: crispedges;

  &[data-selected] {
    stroke: var(--color-focus-ring);
    stroke-width: var(--size-focus-ring);
  }

  &:hover,
  &:focus-visible {
    fill: var(--series-lifted);
  }

  /* The gap lifts the outline it is drawn with and keeps the ground inside it. */
  &[data-tone='bare']:is(:hover, :focus-visible) {
    fill: transparent;
    stroke: var(--series-lifted);
  }

  &[data-muted] {
    opacity: 0.4;
  }

  /* A part a pixel's column draws keeps its stop, its paint left to the column over it, which
     takes the pointer; the keyboard's ring and lift still show where it stands. */
  &[data-folded] {
    pointer-events: none;

    &:not(:focus-visible) {
      fill: transparent;
      stroke: transparent;
    }
  }
}

/* A pixel's column, crisp as the marks and lifting as they do. A gap that wins a pixel is the
   line its outline draws there, the whole band tall. */
.lane-column {
  shape-rendering: crispedges;

  &:hover {
    fill: var(--series-lifted);
  }

  &[data-tone='bare'] {
    fill: var(--series-bare);
    stroke: none;

    &:hover {
      fill: var(--series-lifted);
    }
  }

  &[data-muted] {
    opacity: 0.4;
  }
}

/* The keyboard's ring, an outline round the band of the stop it holds, drawn last in the lane: a
   ring the mark drew itself lay under every neighbour and column drawn after it. It stands while
   a mark of the lane shows the keyboard's focus; a forced palette draws it in its colour of a
   selection, as every chart's ring. */
.lane-ring {
  display: none;
  outline: var(--size-focus-ring) solid var(--color-focus-ring);
  outline-offset: var(--space-hair);
  fill: none;
  pointer-events: none;

  /* A sibling and not the lane's `:has()`: that restyled every mark of the lane at each key. */
  .lane-mark:focus-visible ~ & {
    display: inline;
  }

  @media (forced-colors: active) {
    outline-color: Highlight;
  }
}

/* The fold's gap in each lane, in the tertiary ink the axis names its length in. */
.lane-fold {
  font: var(--font-line);
  fill: var(--color-text-tertiary);
}

/* A card that may still move, as the legend names it: a hair under its stretch, in the ink. */
.lane-provisional {
  fill: var(--color-text);

  @media (forced-colors: active) {
    fill: CanvasText;
  }
}

/* A strip's words stand inside their span, drawn only where they fit it, in the ground's ink. */
.lane-word {
  fill: var(--color-canvas);
  pointer-events: none;

  @media (forced-colors: active) {
    fill: Canvas;
  }
}
</style>
