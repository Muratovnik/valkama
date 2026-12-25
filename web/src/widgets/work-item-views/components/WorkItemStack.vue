<script setup lang="ts">
/**
 * The tiles of one state, in the order of work the server computed.
 *
 * Nothing places a tile by hand. A tile dragged to another stack ends as a
 * move naming the state it goes to, which the board hands up; a tile dropped
 * back among its own stack's tiles moves nothing. The drop library moves the
 * element it dragged, and a list Vue rendered must not be rearranged under it,
 * so the element goes back where it came from the moment the drop is read; the
 * tile moves when the move comes back down as data. A refused move therefore
 * needs nothing undone, which is what the old drop got wrong: it left the tile
 * in the column the server had just refused. Several stacks share one `group`
 * when a tile may cross between them — the columns of a board, or the cells of
 * one lane.
 *
 * The arrows move focus. A stack is one Tab stop — the tile
 * last focused in it — so a board of a thousand tiles is a handful of stops,
 * not a thousand; ↑ and ↓ walk the stack, Home and End go to its ends, and ←
 * and → go to the nearest stack beside it that holds a tile, in the same row of
 * the board: the next column, or the next cell of the same lane. The presses
 * that stand among the tiles, a lane cell's Show all and the head of the tasks
 * that wait, are steps of the same walk, so they are reached like a tile and the
 * arrows lead from them back to the tiles.
 *
 * A stack may stand in two parts with a head between them (`dividedAt`, the
 * `divider` slot): one list, so a tile that passes from one part to the other as
 * its work starts or stops keeps its element, and focus that stood on it. Where
 * it went into a part that is folded, focus goes to that part's head.
 *
 * A stack may draw only its first `limit` tiles. A tile dropped on it lands
 * last until the next read places it, and the completed state's stack, ordered
 * by when its items closed, takes it on top, since the newest close leads.
 */
import { computed, nextTick, onBeforeUnmount, onBeforeUpdate, ref, watch } from 'vue'

import { useSortable } from '@vueuse/integrations/useSortable'
import Sortable from 'sortablejs'
import type { SortableEvent } from 'sortablejs'

import WorkItemTile from '@/widgets/work-item-views/components/WorkItemTile.vue'
import { ordersByClosing } from '@/widgets/work-item-views/utils/boardOrder.ts'
import type { BoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'
import { afterRelease, endDropClickWait } from '@/widgets/work-item-views/utils/dropClick.ts'

import type { WorkFilter, WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkflowState, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { motionOf } from '@/shared/lib/glide.ts'
import type { Spot } from '@/shared/lib/glide.ts'
import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'
import { placeFocus, showAcross } from '@/shared/lib/scriptedFocus.ts'
import { markDragGhost } from '@/shared/ui/dragGhost.ts'

/** The drop's provisional place, so a lane can expand its destination cell. */
export interface StackLanding {
  /** The place on the window the tile was let go over. */
  from: Spot
  position: number
}

const props = defineProps<{
  /** The filter in force, which a tile's chips read. */
  filter: WorkFilter
  /** Stacks a tile may move between share this name. */
  group: string
  items: WorkItemBrief[]
  /** What an agent's session is doing on each item with live work, by item id. */
  live: Readonly<Record<string, LiveWork>>
  state: WorkflowState
  /** Each item's open blocker, by item id. */
  waiting: Map<string, string>
  writable: boolean
  /** How many tiles stand over the head of the second part; absent for a stack of one part. */
  dividedAt?: number
  /** The element the keyboard hint is read from. */
  hintId?: string
  /** Draw only this many tiles; every item is still read. */
  limit?: number
  selectedId?: string | null
  /** The stage each tile stands under, by its id, which its second line names. */
  stages?: ReadonlyMap<string, WorkItemBrief>
}>()

const emit = defineEmits<{
  dragging: [active: boolean]
  filter: [token: WorkFilterToken]
  open: [reference: string]
  place: [move: BoardMove, landing: StackLanding]
}>()

const list = ref<HTMLElement | null>(null)
/** A release's own task is under way: a click in it is that release, not a press of its own. */
let releasing = false
/** What the stack says of its order, which a drop into it reads. */
const order = computed(() => (ordersByClosing(props.state) ? 'closing' : undefined))

const shown = computed(() =>
  props.limit === undefined ? props.items : props.items.slice(0, props.limit),
)
/** What the stack lists: its tiles, and between its two parts the head of the second, as null. */
const rows = computed<(WorkItemBrief | null)[]>(() => {
  const at = props.dividedAt ?? Infinity
  return shown.value.length < at
    ? shown.value
    : [...shown.value.slice(0, at), null, ...shown.value.slice(at)]
})
/**
 * The item whose tile is this stack's Tab stop: the one last focused while it is
 * still drawn here, otherwise the first. Held by item rather than by place, so
 * the stop moves with its tile when a read puts it elsewhere.
 */
const active = ref<string | null>(null)
const stop = computed(() => {
  const held = shown.value.some((item) => item.work_item_id === active.value)
  return held ? active.value : (shown.value[0]?.work_item_id ?? null)
})

const waitingOn = (item: WorkItemBrief) => props.waiting.get(item.work_item_id) ?? null
const stageOf = (item: WorkItemBrief) => props.stages?.get(item.work_item_id) ?? null
const openedBeside = (item: WorkItemBrief) => item.work_item_id === props.selectedId

// Sortable dispatches the original event, although its types omit it.
// production-board-release exercises this boundary with the real library.
type TileDrag = SortableEvent & { originalEvent?: Event }
let cancelType: 'pointercancel' | 'touchcancel' | undefined

// Sortable has no cancel method. Let its own document listener remove the
// ghost, stop edge scrolling and end the gesture just as on a browser cancel.
function cancelDrag() {
  if (cancelType) document.dispatchEvent(new Event(cancelType))
}

function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  cancelDrag()
}

function startDrag({ from, originalEvent }: TileDrag) {
  // Sortable moves the real tile between stacks. If this was the tallest
  // stack, keep the lane from shrinking out from under the pointer.
  if (from.classList.contains('lane-stack'))
    from.style.minHeight = `${from.getBoundingClientRect().height}px`
  cancelType = originalEvent?.type.startsWith('pointer') ? 'pointercancel' : 'touchcancel'
  window.addEventListener('keydown', escape, true)
  window.addEventListener('blur', cancelDrag)
  if (Sortable.ghost) markDragGhost(Sortable.ghost)
  // The tiles make room by a transition the library writes inline, so less motion stills it
  // (`shell.css`).
  sortable.option('animation', motionOf(from, '--duration-quick').duration)
  emit('dragging', true)
}

function endDrag() {
  list.value?.style.removeProperty('min-height')
  cancelType = undefined
  window.removeEventListener('keydown', escape, true)
  window.removeEventListener('blur', cancelDrag)
}
onBeforeUnmount(() => {
  cancelDrag()
  endDrag()
})

function sameRow(from: HTMLElement, to: HTMLElement) {
  const row = from.closest('[data-board-row]')
  return row !== null && row === to.closest('[data-board-row]')
}

function releasePoint(event?: Event) {
  if (event instanceof MouseEvent && (event.type === 'pointerup' || event.type === 'mouseup'))
    return event
  if (event?.type === 'touchend' && event instanceof TouchEvent) return event.changedTouches[0]
  return null
}

/**
 * Sortable previews a stack every 50ms. Only an actual release in the
 * source row can commit a move. The whole cell, including its padding,
 * belongs to its stack. A column owns its header but lanes share theirs.
 */
function landedIn({ item, originalEvent, from, to }: TileDrag): HTMLElement {
  const release = releasePoint(originalEvent)
  if (!release || !props.writable) return from
  // The element itself is no answer: just read, it is still gliding to its place
  // and can be passing under the pointer on the way.
  const pointed = document
    .elementsFromPoint(release.clientX, release.clientY)
    .find((element) => !item.contains(element))
  const surface = pointed?.closest('.lane-cell, .work-item-column')
  const under = surface?.querySelector<HTMLElement>('.work-item-stack')
  if (!under || under.dataset.group !== props.group || !sameRow(from, under)) return from
  if (under !== from && under !== to) under.append(item)
  return under
}

/** Until the release is over (`afterRelease`), a click is that release, not a press of its own. */
function release() {
  releasing = true
  afterRelease(() => {
    releasing = false
    endDropClickWait()
  })
}

/**
 * Where the tile's place in its stack is. A quick hand lets go while the library still moves the
 * tile there from the stack it left, and read as it is drawn it would set off from that stack.
 */
function placeOf(item: HTMLElement): Spot {
  const { left, top } = item.getBoundingClientRect()
  const { e, f } = new DOMMatrixReadOnly(getComputedStyle(item).transform)
  return { left: left - e, top: top - f }
}

/** The last place of a stack a tile was just dropped on: over the head of its second part, if any. */
function lastPlace(stack: HTMLElement): number {
  const head = [...stack.children].findIndex((row) => row.classList.contains('stack-divider'))
  return head < 0 ? stack.children.length : head + 1
}

function dropped(event: TileDrag) {
  const to = landedIn(event)
  endDrag()
  emit('dragging', false)
  release()
  const { from, item } = event
  const oldIndex = event.oldIndex ?? 0
  const reference = item.dataset.reference
  const state = to.dataset.state
  // The optimistic drop stands last, or first where the newest close leads.
  const landing = {
    from: placeOf(item),
    position: to.dataset.order === 'closing' ? 1 : lastPlace(to),
  }
  // Back where Vue put it; the move is drawn from the data that comes back.
  const focused = document.activeElement
  item.remove()
  from.insertBefore(item, from.children[oldIndex] ?? null)
  if (from === to) {
    if (focused === document.body || item.contains(focused))
      placeFocus(item.querySelector<HTMLElement>('.tile-open'), { preventScroll: true })
  } else if (reference && state) emit('place', { reference, state }, landing)
}

const sortable = useSortable(list, [], {
  group: props.group,
  disabled: !props.writable,
  // The head between the parts is no tile.
  draggable: '>.stack-item',
  // No stack is ordered by hand: a tile only crosses to another one.
  sort: false,
  // The pointer's own copy of the tile, drawn by the page rather than the
  // platform, so it looks the same in every engine and stays on top of a
  // column that clips its overflow.
  forceFallback: true,
  fallbackOnBody: true,
  // A hand shakes by a few pixels on a press (`strayPress`): that is a click, not a drag.
  fallbackTolerance: 4,
  onMove: ({ from, to }) => sameRow(from, to),
  onStart: startDrag,
  onEnd: dropped,
  onUpdate() {
    // The integration's default reorders the array it was handed and the DOM
    // with it; this stack orders neither, so the default is replaced by nothing.
  },
})
watch(
  () => props.writable,
  (writable) => {
    if (!writable) cancelDrag()
    sortable.option('disabled', !writable)
  },
)
watch(
  () => props.group,
  (group) => {
    cancelDrag()
    sortable.option('group', group)
  },
)

function open(reference: string) {
  if (!releasing) emit('open', reference)
}

function tabStop(item: WorkItemBrief): 0 | -1 {
  return item.work_item_id === stop.value ? 0 : -1
}

/** The tiles a stack draws, as the open targets focus lands on. */
function tilesOf(stack: Element): HTMLElement[] {
  return [...stack.querySelectorAll<HTMLElement>(':scope > li .tile-open')]
}

const STEPS = '.tile-open, .lane-more, [data-waiting-toggle]'

/**
 * What an arrow walks through in a stack, as it is drawn: its tiles, its cell's Show
 * all and the head of the tasks that wait, so what is closed is still reached and what
 * is open can be closed from the keyboard without leaving the walk.
 */
const walkOf = (stack: Element): HTMLElement[] => [
  ...(stack.parentElement?.querySelectorAll<HTMLElement>(STEPS) ?? []),
]

/** The tile at `index`, or the last one, in the nearest stack of this row that has any. */
function across(step: -1 | 1, index: number): HTMLElement | undefined {
  const own = list.value
  const row = own?.closest('[data-board-row]')
  if (!own || !row) return undefined
  const stacks = [...row.querySelectorAll('.work-item-stack')].filter(
    (stack) => stack.closest('[data-board-row]') === row,
  )
  for (let at = stacks.indexOf(own) + step; at >= 0 && at < stacks.length; at += step) {
    const tiles = walkOf(stacks[at])
    if (tiles.length) return tiles[Math.min(index, tiles.length - 1)]
  }
  return undefined
}

const WALKS = new Set<string>([
  NAVIGATION_KEYS.previous,
  NAVIGATION_KEYS.next,
  NAVIGATION_KEYS.left,
  NAVIGATION_KEYS.right,
  NAVIGATION_KEYS.first,
  NAVIGATION_KEYS.last,
])

/** Where a bare arrow, Home or End sends focus from the step at `index`. */
function target(key: string, index: number): HTMLElement | undefined {
  const own = list.value === null ? [] : walkOf(list.value)
  if (key === NAVIGATION_KEYS.previous) return own[index - 1]
  if (key === NAVIGATION_KEYS.next) return own[index + 1]
  if (key === NAVIGATION_KEYS.first) return own[0]
  if (key === NAVIGATION_KEYS.last) return own.at(-1)
  return across(key === NAVIGATION_KEYS.left ? -1 : 1, index)
}

/**
 * A walk past the last tile stays where it is. It does not fall through to the
 * scroller either, which would slide the focused tile away from the reader. A walk
 * across to a column past the board's edge brings the whole of it in, not the tile's title alone.
 */
function walked(event: KeyboardEvent, index: number) {
  if (!WALKS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return
  event.preventDefault()
  const to = target(event.key, index)
  walkFocus(to)
  const column = to?.closest('[data-column-track]') ?? to?.closest('.work-item-stack')
  if (column) showAcross(column)
}

/** Focus the tile drawn at `index`, as the cell does with the first one it reveals. */
function focusAt(index: number) {
  if (list.value !== null) placeFocus(tilesOf(list.value)[index])
}

/** A key pressed on a step of the walk: a tile, the cell's toggle or the head between the parts. */
function walkFrom(event: KeyboardEvent) {
  if (list.value === null || !(event.target instanceof Element)) return
  const from = event.target.closest<HTMLElement>(STEPS)
  const index = from ? walkOf(list.value).indexOf(from) : -1
  if (index >= 0) walked(event, index)
}

/**
 * The browser drops focus from a row a read moves within the list. It goes back to the same tile
 * where that stands now, or, where the tile went into the folded part, to that part's head.
 */
onBeforeUpdate(() => {
  const own = list.value
  const held = document.activeElement
  if (!own?.contains(held) || !(held instanceof HTMLElement)) return
  const reference = held.closest<HTMLElement>('.stack-item')?.dataset.reference
  void nextTick(() => {
    if (document.activeElement !== document.body) return
    const beside = reference ? '[data-waiting-toggle]' : '.tile-open'
    const landing = held.isConnected ? held : own.querySelector<HTMLElement>(beside)
    placeFocus(landing, { preventScroll: true })
  })
})

defineExpose({ focusAt, walkFrom })
</script>

<template>
  <ul
    ref="list"
    class="work-item-stack"
    :data-state="props.state.key"
    :data-order="order"
    :data-group="props.group"
  >
    <li
      v-for="item in rows"
      :key="item?.work_item_id ?? 'divider'"
      :class="{ 'stack-item': item, 'stack-divider': !item }"
      :data-reference="item?.reference"
      @focusin="active = item?.work_item_id ?? active"
    >
      <slot
        v-if="item === null"
        name="divider"
        :walk="walkFrom"
      />
      <WorkItemTile
        v-else
        :item="item"
        :opened="openedBeside(item)"
        :stage="stageOf(item)"
        :waiting-on="waitingOn(item)"
        :live="props.live[item.work_item_id] ?? null"
        :filter="props.filter"
        :tab-stop="tabStop(item)"
        :hint-id="props.hintId"
        @keydown="walkFrom"
        @filter="emit('filter', $event)"
        @open="open"
      />
    </li>
  </ul>
</template>

<style scoped>
/* The space between two sheets belongs to the stack, so it is a gap and is
   never spent after the last one. The floor is a drop target's height, so an
   empty stack can still take a tile. */

/* What the board measures and what a folding column moves through is inherited by the grids and
   the heads of the board, and goes no further than here: each frame of a fold, and each step of
   a panel's edge under the pointer, styled every tile again. */
.work-item-stack {
  --board-fold-width: 0px;
  --board-visible-width: 0px;
  --column-width: 0px;
  --lane-tracks: none;

  /* As far apart as they stand from the edge of their column, or of their lane's cell. */
  display: grid;
  gap: var(--space-stack);
  align-content: start;
  min-height: 18px;
  padding: 0;
  margin: 0;

  /* A tile carried over the others stays under a lane's own heading. */
  isolation: isolate;
  list-style: none;
}

/* Under a panel's edge being dragged (`movingEdge.ts`) every tile takes a new width in every
   frame, and the board draws many times more of them than its window shows: laid out and
   painted with the rest, those out of sight cost most of each frame. They keep the height they
   had, so what is on show stays where it stands, and take their new one when the edge is let go.
   At rest no tile is skipped: a press on one just back in view reached nothing. */
.stack-item {
  contain-intrinsic-block-size: auto 96px;

  [data-edge-moving] & {
    content-visibility: auto;
  }
}
</style>
