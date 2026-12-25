<script setup lang="ts">
/**
 * The timeline's tracks: where the time of a session and of its subagents went, state by state
 * along one time axis, with the calls each made under it and, for a card, the card's strip over
 * them — who held its claim, its state, its open question and its time with no work.
 *
 * The tracks are a tree of rows (`treeRows`), a subagent under the track that started it and a
 * track's calls under it; the main track starts open and the deeper ones folded. Each row is its
 * name and its lane (`TimelineLane`), the names beside the lanes while the tracks have room for
 * both and over them where they do not. Hours when no track works fold into a mark of one width,
 * which names its length on the axis. Over the axis stands the whole scope (`TimelineOverview`)
 * with the frame of the part shown, which the frame moves. The two are one head
 * (`data-region="head"`) that stays at the top of what scrolls the rows while they pass under it,
 * at `--size-stuck-top`: a scroller with padding at its top sets that to minus the padding, so no
 * row shows above the head.
 *
 * The keyboard walks the rows as every tree does (`useListKeys`): ↑ and ↓ between tracks, → into a
 * track's lane and ← back, and in the lane ← and → between its stretches, Home and End to its
 * ends, + and − zoom. Ctrl with the wheel, or a pinch, zooms about the pointer; the wheel sideways
 * or with Shift moves along. Buttons above the tracks zoom out, in and back to the whole scope at
 * every width, for a reader with neither keys nor a wheel at hand.
 *
 * A lane is drawn as its row comes near what the reader sees (`useNearRows`), so a tree of fifty
 * tracks costs what a windowful of them does, at its opening and at every step of a zoom.
 *
 * A part zoomed into holds the rows of the tracks that worked in it, once it has stood still, and
 * says how many did not (`tracksInPart`).
 *
 * Besides ready, the tracks stand in four states: waiting for their read, the place held by
 * empty lanes that breathe once the wait has lasted, each held row (`data-placeholder="row"`) standing
 * where a read row will; empty, said in words; read in part, a line over them
 * saying how much has been read again so far; and a session still open, its running stretches
 * drawn to now and hatched, and a stretch whose card may still move underlined.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize } from '@vueuse/core'

import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { treeGridAttrs, treeRowAttrs, treeRows } from '@/shared/lib/treeRows.ts'
import type { PeriodSeries } from '@/shared/ui/chartGeometry.ts'
import ChartLegend from '@/shared/ui/ChartLegend.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'
import TimelineAxis from '@/shared/ui/TimelineAxis.vue'
import type { Span, StripRow, TimelineTrack, TimeView } from '@/shared/ui/timelineGeometry.ts'
import {
  axisTicks,
  clampView,
  drawnFolds,
  fitPerMs,
  FOLD_WIDTH,
  foldRoom,
  heightOf,
  idleFolds,
  LOOKS,
  MOST_PER_MS,
  paintOf,
  scaleOf,
  shownSpan,
  viewOfSpan,
  xAt,
  zoomView,
} from '@/shared/ui/timelineGeometry.ts'
import TimelineLane from '@/shared/ui/TimelineLane.vue'
import type { LaneMark, MarkWords } from '@/shared/ui/timelineMarks.ts'
import { callMarks, columnHint, stateMarks, stripMarks } from '@/shared/ui/timelineMarks.ts'
import TimelineOverview from '@/shared/ui/TimelineOverview.vue'
import TimelineZoom from '@/shared/ui/TimelineZoom.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { tracksInPart, useStillPart } from '@/shared/ui/tracksInPart.ts'
import TreeRowLead from '@/shared/ui/TreeRowLead.vue'
import { useListKeys } from '@/shared/ui/useListKeys.ts'
import { useNearRows } from '@/shared/ui/useNearRows.ts'
import WaitStatus from '@/shared/ui/wait/WaitStatus.vue'

const props = withDefaults(
  defineProps<{
    label: string
    now: number
    scope: Span
    tracks: readonly TimelineTrack[]
    /** A coverage note that also replaces the empty-state title while no run is ready. */
    awaiting?: string
    /** The share of runs read again so far, from 0 to 1, while a reread runs; null once all are. */
    counted?: number | null
    /** Folds of the whole read, including tracks beyond the displayed limit. */
    idle?: readonly Span[]
    loading?: boolean
    /** An instant chosen by a link into this timeline. */
    moment?: number
    /** A card's strip over its tracks, on a timeline of a card. */
    strip?: readonly StripRow[]
  }>(),
  { counted: null, loading: false, strip: () => [] },
)

const emit = defineEmits<{
  /** The part on show changed; null while the whole is. */
  look: [part: Span | null]
  open: [reference: string]
}>()
const { shown: waitSeen } = useLoadingPresence(() => props.loading)

const { d, n, t } = useI18n()

const clock = (at: number) =>
  view.value.perMs * MINUTE >= 144 ? d(at, { key: 'clock', second: '2-digit' }) : d(at, 'clock')
const length = (milliseconds: number) =>
  milliseconds < MINUTE
    ? t('analytics.time.seconds', {
        count: Math.max(Number(milliseconds > 0), Math.round(milliseconds / 1000)),
      })
    : spanWords(milliseconds, spanWordsOf(t))
/** A fold's length on its mark: its largest unit alone, which the mark's width holds. */
const foldLength = (milliseconds: number) => spanWords(milliseconds, spanWordsOf(t), 1)
/** Whether two moments fall on one day of the reader's calendar. */
const oneDay = (from: number, to: number) =>
  new Date(from).toDateString() === new Date(to).toDateString()
/** A span's two ends by the clock, or each with its day where the span crosses midnight: by the
    clock alone a part shown over three days read as one day's «08:00–22:00». */
function spanOf(start: number, end: number | null) {
  const crosses = !oneDay(start, end ?? props.now)
  const at = (moment: number) => (crosses ? d(moment, 'day') : clock(moment))
  if (end === null) return t('analytics.timeline.untilNow', { start: at(start) })
  return t(crosses ? 'analytics.timeline.spanDays' : 'analytics.timeline.span', {
    end: at(end),
    start: at(start),
  })
}

const words = computed<MarkWords>(() => ({
  calls: {
    background: t('analytics.waits.background'),
    held: t('analytics.timeline.call.held'),
    hook: (event) => t('analytics.timeline.call.hook', { event }),
    ran: t('analytics.timeline.call.ran'),
    unnamed: t('analytics.timeline.call.unnamed'),
  },
  column: {
    head: t('analytics.timeline.column.head'),
    note: t('analytics.timeline.column.note'),
  },
  card: (card) =>
    t(card.own === false ? 'analytics.timeline.otherCard' : 'analytics.timeline.card', {
      reference: card.reference,
    }),
  inState: (span) => t('analytics.timeline.strip.inState', { span }),
  length,
  outsideClaim: t('analytics.timeline.outsideClaim'),
  provisional: t('analytics.timeline.provisional'),
  running: t('analytics.timeline.running'),
  span: spanOf,
  state: (state) => t(`analytics.timeline.states.${state}`),
}))

/** What a pixel of a lane that shows one look for several stretches says of them. */
const hintOfColumn = (held: readonly LaneMark[]) => columnHint(held, words.value)

/* The field: the width the lanes draw in, the scope's folds and the part of it shown. */
const axis = ref<InstanceType<typeof TimelineAxis> | null>(null)
const { width: measured } = useElementSize(axis)
const width = computed(() => Math.floor(measured.value))
const folds = computed(() => props.idle ?? idleFolds(props.tracks, props.scope, props.now))
const field = computed(() => ({
  folds: folds.value,
  foldWidth: foldRoom(folds.value.length, width.value, FOLD_WIDTH),
  scope: props.scope,
  width: width.value,
}))
/** The reader's zoom and place; none shows the whole scope. */
const chosen = ref<TimeView | null>(null)
// Appending the latest work on refresh must not reset a reader inspecting an earlier moment.
watch(
  () => props.scope.start,
  () => (chosen.value = null),
)
const view = computed(() =>
  chosen.value ? clampView(chosen.value, field.value) : { offset: 0, perMs: fitPerMs(field.value) },
)
const whole = computed(() => chosen.value === null || view.value.perMs <= fitPerMs(field.value))

function choose(next: TimeView) {
  chosen.value = next.perMs <= fitPerMs(field.value) ? null : next
}

function select(span: Span) {
  choose(viewOfSpan(span, field.value))
}

function zoom(factor: number, anchor = width.value / 2) {
  choose(zoomView(view.value, factor, anchor, field.value))
}
const pan = (offset: number) => choose(clampView({ ...view.value, offset }, field.value))

/** Ctrl with the wheel, which a pinch sends too, zooms about the pointer; sideways moves along. */
function wheel(event: WheelEvent) {
  const box = (axis.value?.$el as HTMLElement | undefined)?.getBoundingClientRect()
  if (!box || props.loading || event.clientX < box.left || event.clientX > box.right) return
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    zoom(Math.exp(-event.deltaY * 0.002), event.clientX - box.left)
    return
  }
  const along = event.shiftKey ? event.deltaY : event.deltaX
  if (Math.abs(along) <= Math.abs(event.shiftKey ? event.deltaX : event.deltaY)) return
  event.preventDefault()
  pan(view.value.offset + along)
}

// Panning on the ruler leaves selection, tooltips and native vertical scrolling in the lanes intact.
let ruler: { offset: number; pointer: number; x: number } | null = null
function startPan(event: PointerEvent) {
  if (ruler || whole.value || props.loading || event.button !== 0) return
  const axisNode = event.currentTarget
  if (!(axisNode instanceof HTMLElement)) return
  axisNode.setPointerCapture(event.pointerId)
  ruler = { pointer: event.pointerId, x: event.clientX, offset: view.value.offset }
}
function movePan(event: PointerEvent) {
  if (ruler?.pointer === event.pointerId) pan(ruler.offset + ruler.x - event.clientX)
}
function endPan(event: PointerEvent) {
  if (ruler?.pointer === event.pointerId) ruler = null
}

const shown = computed(() => shownSpan(view.value, field.value))
watch([whole, () => shown.value.start, () => shown.value.end], ([all, start, end]) =>
  emit('look', all ? null : { start, end }),
)
const still = useStillPart(() => (whole.value ? null : shown.value))
const selectedTrack = computed(() => props.tracks.find((track) => track.selected)?.id)
/** The track whose row holds the focus, which no zoom takes from under the keyboard. */
const heldTrack = ref<string>()
/** The row that holds the focus, of a track, its calls or the card's strip. */
const heldRow = ref<string>()
const inPart = computed(() =>
  tracksInPart(props.tracks, still.value, {
    kept: [selectedTrack.value, heldTrack.value],
    now: props.now,
  }),
)
const closest = computed(() => view.value.perMs >= MOST_PER_MS)
const atStart = computed(() => view.value.offset <= 0)
const atEnd = computed(() => shown.value.end >= props.scope.end)
const momentX = computed(() => {
  const at = props.moment
  return at !== undefined && at >= shown.value.start && at < shown.value.end
    ? xAt(scaleOf(field.value, view.value), at) - view.value.offset
    : undefined
})
const shownWords = computed(() =>
  t('analytics.timeline.overview.frame', { span: spanOf(shown.value.start, shown.value.end) }),
)

/* The axis: round moments outside the folds, and each fold's length on its mark; which of
   them it writes is the axis's to place (`TimelineAxis`). */
/** A scope of one day names its moments by the clock; one of several names each day's first. */
const days = computed(() => !oneDay(props.scope.start, props.scope.end))
/** A day by its date at midnight, where the hour says nothing, and with its hour later in it. */
const dayName = (at: number) => d(at, new Date(at).setHours(0, 0, 0, 0) === at ? 'monthDay' : 'day')
const ticks = computed(() => {
  if (props.loading) return []
  let day = ''
  return axisTicks(field.value, view.value).map((tick) => {
    const date = new Date(tick.at).toDateString()
    const first = days.value && date !== day
    day = date
    return { at: tick.at, day: first, text: first ? dayName(tick.at) : clock(tick.at), x: tick.x }
  })
})
const foldMarks = computed(() =>
  (props.loading ? [] : drawnFolds(field.value, view.value)).map((fold) => ({
    hint: t('analytics.timeline.fold.hint', {
      span: spanWords(fold.end - fold.start, spanWordsOf(t)),
    }),
    index: fold.index,
    text: t('analytics.timeline.fold.mark', { span: foldLength(fold.end - fold.start) }),
    width: fold.width,
    x: fold.x,
  })),
)

/* The rows: the strip's first, then the tracks as a tree, each track's calls first under it. */
type RowItem =
  | { id: string; kind: 'calls' | 'track'; track: TimelineTrack }
  | { id: string; kind: 'strip'; place: number; row: StripRow }

const items = computed<RowItem[]>(() => [
  ...props.strip.map((row, place) => ({
    id: `strip:${row.tree?.id ?? row.key}`,
    kind: 'strip' as const,
    place,
    row,
  })),
  ...inPart.value.tracks.flatMap((track) => [
    { id: track.id, kind: 'track' as const, track },
    ...(track.calls.length ? [{ id: `${track.id}:calls`, kind: 'calls' as const, track }] : []),
  ]),
])
const RANKS = { calls: 1, strip: 0, track: 2 }
function order(left: RowItem, right: RowItem) {
  if (left.kind !== right.kind) return RANKS[left.kind] - RANKS[right.kind]
  if (left.kind === 'strip' && right.kind === 'strip') return left.place - right.place
  if (left.kind === 'strip' || right.kind === 'strip') return 0
  const first = (item: RowItem & { track: TimelineTrack }) =>
    item.track.segments[0]?.start ?? Number.MAX_SAFE_INTEGER
  return first(left) - first(right)
}

/** The reader's folds, by row; a track nobody folded is open at the top and folded deeper. */
const folded = ref(new Map<string, boolean>())
const itemOf = computed(() => new Map(items.value.map((item) => [item.id, item])))
const selectedPath = computed(() => {
  const path = new Set<string>()
  const tracks = new Map(props.tracks.map((track) => [track.id, track]))
  let track = selectedTrack.value ? tracks.get(selectedTrack.value) : undefined
  while (track && !path.has(track.id)) {
    path.add(track.id)
    track = track.parentId ? tracks.get(track.parentId) : undefined
  }
  return path
})
function foldedNow(id: string) {
  const item = itemOf.value.get(id)
  return (
    folded.value.get(id) ??
    (item?.kind === 'track' && item.track.parentId !== null && !selectedPath.value.has(id))
  )
}

const tree = computed(() =>
  treeRows<RowItem>(
    {
      id: (item) => item.id,
      isContainer: (item) =>
        item.kind === 'track' || (item.kind === 'strip' && item.row.key === 'group'),
      isOpen: () => false,
      parentId: (item) => {
        if (item.kind === 'strip') {
          const parent = item.row.tree?.parentId
          return parent ? `strip:${parent}` : null
        }
        return item.kind === 'calls' ? item.track.id : item.track.parentId
      },
    },
    { folded: foldedNow, items: items.value, matches: null, order },
  ),
)
const rows = computed(() => tree.value.rows)
const placeOf = computed(() => new Map(rows.value.map((row, at) => [row.id, at])))

/** The least height of a row, in pixels: its lane's. */
const LEAST_ROW = 24
const table = ref<HTMLElement | null>(null)
const keys = useListKeys(
  table,
  () => ({
    count: () => rows.value.length,
    heightAt: () => LEAST_ROW,
    idAt: (index) => rows.value[index]?.id,
    placeOf: (id) => placeOf.value.get(id) ?? -1,
    reveal: () => false,
  }),
  (reference) => emit('open', reference),
  {
    kind: 'row',
    tree: {
      expanded: (id) => rows.value.find((row) => row.id === id)?.expanded ?? null,
      parentOf: (id) => tree.value.parentOf(id),
      toggle: (id) => folded.value.set(id, !foldedNow(id)),
    },
  },
)

const marks = computed(() => {
  const all = new Map<string, LaneMark[]>()
  for (const item of items.value) {
    if (item.kind === 'strip') all.set(item.id, stripMarks(item.row, words.value))
    else if (item.kind === 'calls') all.set(item.id, callMarks(item.track, props.now, words.value))
    else all.set(item.id, stateMarks(item.track, props.now, words.value))
  }
  return all
})

function nameOf(item: RowItem) {
  if (item.kind === 'strip') return item.row.label
  return item.kind === 'calls' ? t('analytics.timeline.calls') : item.track.name
}
function laneLabel(item: RowItem) {
  if (item.kind === 'strip') return item.row.label
  const name = item.track.name
  return t(item.kind === 'calls' ? 'analytics.timeline.callsOf' : 'analytics.timeline.statesOf', {
    name,
  })
}

/** The keyboard went to a stretch: the view moves to show it where it stands out of sight. */
function reach(id: string, index: number) {
  const mark = marks.value.get(id)?.[index]
  if (!mark) return
  const end = mark.end ?? props.now
  if (end > shown.value.start && mark.start < shown.value.end) return
  const at = xAt(scaleOf(field.value, view.value), mark.start)
  pan(at - width.value / 10)
}

/** Each row's lane, which focus given to its cell goes into. */
const lanes = new Map<string, InstanceType<typeof TimelineLane>>()
function keepLane(id: string, lane: unknown) {
  if (lane) lanes.set(id, lane as InstanceType<typeof TimelineLane>)
  else lanes.delete(id)
}

/* The legend, over the rows it reads: each look the tracks draw, its swatch in the look's shape,
   whole, low or an outline, the hatch while a stretch runs, the underline of a card that may
   still move. While the first read waits the legend of every look, unseen, holds its lines. */
const segments = computed(() => props.tracks.flatMap((track) => track.segments))
const legend = computed<PeriodSeries[]>(() => {
  const drawnLooks = new Set([...marks.value.values()].flat().map((mark) => mark.look))
  return LOOKS.filter((look) => props.loading || drawnLooks.has(look)).map((look) => ({
    key: look,
    label: t(`analytics.timeline.looks.${look}`),
    ...paintOf(look),
    ...(heightOf(look) === 'low' ? { height: 'low' as const } : {}),
  }))
})
const running = computed(
  () =>
    segments.value.some((segment) => segment.end === null) ||
    props.tracks.some((track) => track.calls.some((call) => call.end === null)),
)
const provisional = computed(() => segments.value.some((segment) => segment.provisional))

const empty = computed(
  () =>
    !props.loading &&
    props.strip.length === 0 &&
    !segments.value.some(
      (segment) =>
        (segment.end ?? props.now) > props.scope.start && segment.start < props.scope.end,
    ),
)
const countedWords = computed(() => {
  if (props.awaiting) return props.awaiting
  if (props.counted === null) return ''
  return t('analytics.timeline.counted', {
    share: n(props.counted, { style: 'percent', maximumFractionDigits: 0 }),
  })
})
const PLACEHOLDERS = 3

const shownState = computed(() => {
  if (props.loading) return 'loading'
  return empty.value ? 'empty' : 'ready'
})
const hatchName = computed(() => (running.value ? t('analytics.timeline.running') : undefined))
const underlineName = computed(() =>
  provisional.value ? t('analytics.timeline.provisional') : undefined,
)

/** A lane is drawn as its row comes near the window; the row the keyboard stands on always is. */
const near = useNearRows(table, () => rows.value.map((row) => row.id), LEAST_ROW)

/** What each row draws: its name, its lane's marks, and what it says to assistive technology. */
const lines = computed(() =>
  rows.value.map((row) => ({
    depth: row.depth,
    drawn: () => near(row.id) || row.id === heldRow.value,
    expanded: row.expanded,
    id: row.id,
    lane: row.item.kind === 'track' ? ('states' as const) : row.item.kind,
    laneLabel: laneLabel(row.item),
    marks: marks.value.get(row.id) ?? [],
    name: nameOf(row.item),
    session: row.item.kind === 'track' ? row.item.track.session : undefined,
    row,
  })),
)
type Line = (typeof lines.value)[number]
/** A row's place in the tree, its Tab stop and, since a row drawn as a grid loses its role in
    some browsers, its role said. */
function rowAttrs(line: Line) {
  return {
    ...treeRowAttrs(line.row),
    'data-id': line.id,
    'data-kind': line.row.item.kind,
    'data-selected': line.id === selectedTrack.value ? '' : undefined,
    'role': 'row',
    'tabindex': keys.tabStop(line.id),
  }
}
function holdTrack(event: FocusEvent) {
  const row = (event.target as HTMLElement).closest<HTMLElement>('[data-id]')
  const item = itemOf.value.get(row?.dataset.id ?? '')
  heldRow.value = item?.id
  heldTrack.value = item?.kind === 'strip' ? undefined : item?.track.id
}
function letTrack() {
  heldRow.value = undefined
  heldTrack.value = undefined
}
/** The conversation's name is the row's second stop, only in the row Tab comes to. */
const nameTabStop = (line: Line) => keys.tabStop(line.id)
const toggle = (line: Line) => keys.toggle(line.id)
const enter = (line: Line) => lanes.get(line.id)?.enter()

/** The head of the overview and the axis, whose height a row brought into view stops below. */
const head = ref<HTMLElement | null>(null)
const { height: headHeight } = useElementSize(head)
</script>

<template>
  <figure
    class="timeline-tracks"
    :aria-label="label"
    :data-state="shownState"
  >
    <WaitStatus :shown="waitSeen" />
    <DataEmptyState
      v-if="empty"
      :title="awaiting ?? t('analytics.timeline.empty')"
      compact
    />
    <div
      v-else
      class="timeline-body"
      :style="{ '--timeline-head-size': `${headHeight}px` }"
    >
      <p
        v-if="countedWords"
        class="timeline-counted"
        data-note="counted"
      >
        {{ countedWords }}
      </p>
      <div
        ref="head"
        class="timeline-head"
        data-region="head"
        @wheel="wheel"
      >
        <TimelineZoom
          class="timeline-zoom"
          :class="{ 'timeline-zoom-pending': loading }"
          :whole="whole"
          :closest="closest"
          :start="atStart"
          :end="atEnd"
          :span="spanOf(shown.start, shown.end)"
          @pan="(step) => pan(view.offset + step * width)"
          @zoom="zoom"
          @whole="chosen = null"
        />
        <TimelineOverview
          v-if="!loading"
          class="timeline-lanes-column"
          :field="field"
          :label="t('analytics.timeline.overview.label')"
          :now="now"
          :tracks="tracks"
          :value-text="shownWords"
          :view="view"
          @pan="pan"
          @select="select"
          @zoom="zoom"
          @whole="chosen = null"
        />
        <span
          v-else
          class="timeline-lanes-column timeline-placeholder timeline-placeholder-overview"
          aria-hidden="true"
        />
        <TimelineAxis
          ref="axis"
          class="timeline-lanes-column"
          :folds="foldMarks"
          :ticks="ticks"
          :width="width"
          :moment-x="momentX"
          :class="{ 'timeline-ruler': !whole && !loading }"
          @pointerdown="startPan"
          @pointermove="movePan"
          @pointerup="endPan"
          @pointercancel="endPan"
          @lostpointercapture="endPan"
          @dblclick="chosen = null"
        />
      </div>
      <ChartLegend
        class="timeline-legend"
        :class="{ 'timeline-legend-held': loading }"
        :series="legend"
        :hatch="hatchName"
        :underline="underlineName"
      />
      <div
        v-if="loading"
        class="timeline-rows timeline-rows-loading"
      >
        <div
          class="timeline-placeholder-rows"
          aria-hidden="true"
          :class="{ 'wait-breath': waitSeen }"
        >
          <div
            v-for="place in PLACEHOLDERS"
            :key="place"
            class="timeline-row"
            data-placeholder="row"
          >
            <span class="timeline-placeholder-cell timeline-placeholder-name-cell">
              <span class="timeline-placeholder timeline-placeholder-name" />
            </span>
            <span class="timeline-placeholder-cell timeline-placeholder-lane-cell">
              <span class="timeline-placeholder timeline-placeholder-lane" />
            </span>
          </div>
        </div>
      </div>
      <table
        v-else
        ref="table"
        class="timeline-rows"
        v-bind="treeGridAttrs({ rowCount: rows.length, windowed: false })"
        :aria-label="label"
        @focusin="holdTrack"
        @focusout="letTrack"
        @wheel="wheel"
      >
        <tbody class="timeline-rows-body">
          <!-- The row holds its name's whole words, so focus on it shows them where they are cut;
               the pointer raises them only over the name. -->
          <tr
            v-for="line in lines"
            :key="line.id"
            v-tooltip.clipped="line.name"
            class="timeline-row row-state"
            v-bind="rowAttrs(line)"
          >
            <!-- A cell drawn as a grid loses its role in some browsers, so the role stays said. -->
            <!-- eslint-disable-next-line vuejs-accessibility/no-redundant-roles -->
            <th
              class="timeline-name"
              role="rowheader"
              scope="row"
            >
              <TreeRowLead
                :depth="line.depth"
                :expanded="line.expanded"
                :name="line.name"
                @toggle="toggle(line)"
              />
              <span
                class="timeline-name-words one-line"
                data-tooltip-words
                ><SessionLink
                  v-if="line.session"
                  :session="line.session.id"
                  :agent="line.session.agent"
                  :client="line.session.client"
                  :name="line.name"
                  :tab-stop="nameTabStop(line)"
                /><template v-else>{{ line.name }}</template></span
              >
            </th>
            <td
              class="timeline-lane-cell"
              role="gridcell"
              tabindex="-1"
              @focus="enter(line)"
            >
              <TimelineLane
                :ref="(lane) => keepLane(line.id, lane)"
                :column-hint="hintOfColumn"
                :drawn="line.drawn"
                :field="field"
                :kind="line.lane"
                :label="line.laneLabel"
                :marks="line.marks"
                :now="now"
                :view="view"
                @reach="(index: number) => reach(line.id, index)"
                @zoom="zoom"
              />
            </td>
          </tr>
        </tbody>
      </table>
      <p
        v-if="inPart.idle"
        class="timeline-counted"
        data-note="idle-tracks"
      >
        {{ t('analytics.timeline.idleTracks', { count: inPart.idle }, inPart.idle) }}
      </p>
    </div>
  </figure>
</template>

<style scoped src="@/shared/ui/wait/waitBreath.css"></style>
<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped src="@/shared/ui/timelineTracks.css"></style>

<style scoped>
.row-state[data-selected] .timeline-name {
  color: var(--color-focus-ring);
}
</style>
