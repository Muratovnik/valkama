<script setup lang="ts">
/**
 * The whole scope over the timeline's tracks (`TimelineTracks`): how busy every stretch of it
 * was, all the tracks together, as columns against the busiest, each fold of hours with no work a
 * narrow gap of its own, and over them the frame of the part the tracks show.
 *
 * The frame is a slider of where the tracks stand in the scope. It is dragged with a mouse, a pen
 * or a finger, and a press beside it brings it there, centred on the press; ← and → move it a
 * tenth of its width, Page Up and Page Down a whole one, Home and End to the scope's ends. It says
 * the moments it shows. At full width a drag selects the interval to inspect; Shift starts a
 * new selection even when zoomed in. The zoom buttons provide the same reach without a drag.
 */
import { computed, ref } from 'vue'

import { useElementSize, useEventListener } from '@vueuse/core'

import type {
  OverviewColumn,
  Span,
  TimeField,
  TimelineTrack,
  TimeView,
} from '@/shared/ui/timelineGeometry.ts'
import {
  fitPerMs,
  foldRoom,
  OVERVIEW_FOLD_WIDTH,
  scaleOf,
  scaleWidth,
  shownSpan,
  timeAt,
  workColumns,
  xAt,
} from '@/shared/ui/timelineGeometry.ts'

const props = defineProps<{
  /** The tracks' field, whose view the frame shows. */
  field: TimeField
  label: string
  now: number
  tracks: readonly TimelineTrack[]
  /** What the frame says it shows. */
  valueText: string
  view: TimeView
}>()

const emit = defineEmits<{
  /** The tracks' view moved to stand `offset` pixels into their scale. */
  pan: [offset: number]
  select: [span: Span]
  whole: []
  zoom: [factor: number]
}>()

const box = ref<HTMLElement | null>(null)
const { width: measured } = useElementSize(box)
useEventListener(box, 'dblclick', () => emit('whole'))

/** The overview's own field: the whole scope across its width. */
const own = computed(() => {
  const width = measured.value
  const foldWidth = foldRoom(props.field.folds.length, width, OVERVIEW_FOLD_WIDTH)
  const field = { ...props.field, foldWidth, width }
  return scaleOf(field, { perMs: fitPerMs(field) })
})

const columns = computed(() =>
  measured.value > 0 ? workColumns(props.tracks, own.value, props.now) : [],
)
/** A column stands as tall as its share of the busiest column's work. */
const columnStyle = (column: OverviewColumn) => ({
  insetInlineStart: `${column.x}px`,
  inlineSize: `${column.width}px`,
  blockSize: `${Math.round(column.share * 100)}%`,
})
const folds = computed(() =>
  own.value.folds.map((fold, index) => ({ index, x: xAt(own.value, fold.start) })),
)

/** The narrowest the frame is drawn, in pixels: room for its ring on each side and a gap
    between them, so a deep zoom still shows a ring and not a filled bar (four `--space-half`). */
const FRAME_LEAST = 8

/** The frame's two ends on the overview, in pixels; one narrower than `FRAME_LEAST` is drawn
    that wide about its start, kept inside the overview. */
const selection = ref<{ size: number; start: number } | null>(null)
const full = computed(() => props.view.perMs <= fitPerMs(props.field))
const frame = computed(() => {
  if (selection.value) return selection.value
  const shown = shownSpan(props.view, props.field)
  const start = xAt(own.value, shown.start)
  const size = Math.max(xAt(own.value, shown.end) - start, FRAME_LEAST)
  return { size, start: Math.max(0, Math.min(start, measured.value - size)) }
})

/** How far into the scope the tracks stand, as a share for the slider. */
const share = computed(() => {
  const room = scaleWidth(scaleOf(props.field, props.view)) - props.field.width
  return room > 0 ? Math.round((props.view.offset / room) * 100) : 0
})

/** The tracks' offset that puts the frame's start at `x` on the overview. */
function offsetAt(x: number) {
  return xAt(scaleOf(props.field, props.view), timeAt(own.value, Math.max(0, x)))
}

type DragMode = 'start' | 'end' | 'pan' | 'select'
let grip: { from: number; mode: DragMode; pointer: number } | null = null

function position(event: PointerEvent) {
  const left = box.value?.getBoundingClientRect().left ?? 0
  return Math.min(measured.value, Math.max(0, event.clientX - left))
}

function press(event: PointerEvent) {
  if (event.button !== 0 || !box.value || grip) return
  const at = position(event)
  const inside = at >= frame.value.start && at <= frame.value.start + frame.value.size
  const start = inside ? frame.value.start : at - frame.value.size / 2
  const edge = event.target instanceof HTMLElement ? event.target.dataset.edge : undefined
  let mode: DragMode = 'pan'
  if (event.shiftKey) mode = 'select'
  else if (edge === 'start' || edge === 'end') mode = edge
  else if (full.value) mode = 'select'
  if (mode === 'pan' && !inside) emit('pan', offsetAt(start))
  const fixed = {
    start: frame.value.start + frame.value.size,
    end: frame.value.start,
    pan: at - start,
    select: at,
  }
  grip = { from: fixed[mode], pointer: event.pointerId, mode }
  box.value.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function drag(event: PointerEvent) {
  if (!grip || event.pointerId !== grip.pointer) return
  let at = position(event)
  const { mode, from } = grip
  if (mode === 'pan') {
    emit('pan', offsetAt(at - from))
    return
  }
  if (mode === 'start') at = Math.min(at, from - FRAME_LEAST)
  if (mode === 'end') at = Math.max(at, from + FRAME_LEAST)
  const size = Math.abs(at - from)
  selection.value = size >= FRAME_LEAST ? { start: Math.min(at, from), size } : null
}

function release(event: PointerEvent) {
  if (grip?.pointer !== event.pointerId) return
  if (
    event.type === 'pointerup' &&
    grip.mode !== 'pan' &&
    (grip.mode === 'select' || selection.value)
  ) {
    drag(event)
    if (selection.value) {
      const { start, size } = selection.value
      emit('select', { start: timeAt(own.value, start), end: timeAt(own.value, start + size) })
    }
  }
  grip = null
  selection.value = null
}

const STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -0.1,
  ArrowRight: 0.1,
  PageDown: 1,
  PageUp: -1,
}

function key(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  if (event.code === 'KeyW' || event.code === 'KeyS' || ['+', '-', '='].includes(event.key)) {
    event.preventDefault()
    emit('zoom', event.code === 'KeyS' || event.key === '-' ? 0.5 : 2)
    return
  }
  if (event.key === '0') {
    event.preventDefault()
    emit('whole')
    return
  }
  const step = ({ KeyA: -0.1, KeyD: 0.1 } as Record<string, number>)[event.code] ?? STEPS[event.key]
  const width = props.field.width
  let offset: number | null = null
  if (step !== undefined) offset = props.view.offset + step * width
  else if (event.key === 'Home') offset = 0
  else if (event.key === 'End') offset = Number.MAX_SAFE_INTEGER
  if (offset === null) return
  event.preventDefault()
  emit('pan', offset)
}
</script>

<template>
  <div
    ref="box"
    class="timeline-overview"
    data-region="overview"
    @pointerdown="press"
    @pointermove="drag"
    @pointerup="release"
    @pointercancel="release"
    @lostpointercapture="release"
  >
    <span
      v-for="column in columns"
      :key="column.x"
      class="overview-column"
      aria-hidden="true"
      :style="columnStyle(column)"
    />
    <span
      v-for="fold in folds"
      :key="fold.index"
      class="overview-fold"
      aria-hidden="true"
      :style="{ insetInlineStart: `${fold.x}px`, inlineSize: `${own.foldWidth}px` }"
      >⋯</span
    >
    <span
      class="overview-frame"
      role="slider"
      tabindex="0"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-orientation="horizontal"
      data-region="frame"
      aria-keyshortcuts="W S A D"
      :class="{ 'overview-select': full || selection }"
      :aria-label="label"
      :aria-valuenow="share"
      :aria-valuetext="valueText"
      :style="{ insetInlineStart: `${frame.start}px`, inlineSize: `${frame.size}px` }"
      @keydown="key"
    >
      <template v-if="frame.size >= 32">
        <span
          aria-hidden="true"
          class="overview-edge"
          data-edge="start"
        />
        <span
          aria-hidden="true"
          class="overview-edge"
          data-edge="end"
        />
      </template>
    </span>
  </div>
</template>

<style scoped>
/* A band as tall as two lines of the axis's figures, the columns standing on its floor. A finger
   on it drags the frame, so it scrolls nothing. */
.timeline-overview {
  position: relative;
  block-size: var(--space-8);
  background: var(--color-surface-recess);
  overflow: hidden;
  border-radius: var(--radius-control);
  touch-action: none;
  cursor: pointer;
}

.overview-column {
  position: absolute;
  inset-block-end: 0;
  background: var(--color-text-tertiary);

  @media (forced-colors: active) {
    background: GrayText;
    forced-color-adjust: none;
  }
}

.overview-fold {
  position: absolute;
  inset-block: 0;
  display: grid;
  place-items: center;
  color: var(--color-text-tertiary);
  font: var(--font-count);
}

/* The part the tracks show: a tint of the ink over the columns, edged by a line of the ink
   between two lines of the ground, so the edge stands out of the bare ground and of a column
   alike. The band clips what passes its ends, so the keyboard's ring is drawn inside the edge,
   over the line of the ink, with a wider line of the ground inside it. */
.overview-frame {
  position: absolute;
  inset-block: 0;
  border: 1px solid currentcolor;
  color: var(--color-accent);
  background: color-mix(in srgb, var(--color-accent) 12%, transparent);
  border-radius: var(--radius-control);
  box-shadow:
    0 0 0 1px var(--color-surface-recess),
    inset 0 0 0 1px var(--color-surface-recess);
  cursor: grab;

  &.overview-select {
    cursor: crosshair;
  }

  &:focus-visible {
    outline-offset: calc(-1 * var(--size-focus-ring));
    box-shadow:
      0 0 0 1px var(--color-surface-recess),
      inset 0 0 0 calc(var(--size-focus-ring) + 1px) var(--color-surface-recess);
  }

  @media (forced-colors: active) {
    color: CanvasText;
    background: Highlight;
    opacity: 0.4;
    forced-color-adjust: none;
  }
}

.overview-edge {
  position: absolute;
  inset-block: 0;
  display: grid;
  place-items: center;
  inline-size: var(--space-3);
  cursor: ew-resize;

  &[data-edge='start'] {
    inset-inline-start: 0;
  }

  &[data-edge='end'] {
    inset-inline-end: 0;
  }

  &::before {
    content: '';
    inline-size: var(--space-1);
    block-size: 65%;
    background: currentcolor;
    border-radius: var(--radius-control);
    box-shadow: 0 0 0 1px var(--color-surface-recess);
  }
}
</style>
