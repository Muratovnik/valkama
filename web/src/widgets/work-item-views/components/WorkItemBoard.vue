<script setup lang="ts">
/**
 * Kanban: one column per workflow state, over the same model the list and the
 * graph read — or, grouped, one lane of those columns per goal, per stage or per
 * project (`boardLanes`).
 *
 * The columns come from `workflow.states`, in the order the workflow gives
 * them, the terminal states last. Nothing here knows there are six, or that one
 * of them is called Dev.
 * A state's tiles stand in the order the view asks for (`orderedWork`), the queue's
 * unless it says, inside each column and each lane: a tile dragged to another column is handed up as the state it
 * goes to, for the page to send. What the move did is said aloud here, because a
 * reader who moved a tile without looking needs to hear where it went.
 *
 * A goal or a stage stands as a tile only while nobody has accepted it (`standsAsTile`);
 * after that it is a lane. A column of work put off starts folded to a strip of its name
 * and count (`useColumnFolds`), flat and over the lanes alike, and a press on the strip or
 * on the open column's head brings that column in and moves focus to the control that undoes
 * it. A column of work under way counts what is worked on and holds what waits with nobody on
 * it in a group of its own under that (`splitWork`, `useWaitingGroups`), which every order and
 * walk of the board takes as the column's lower part. The first such column names the agents at
 * work on a task nothing names. What a state's column stands in across — the open column, the strip, the head over the
 * lanes — carries `data-column-track` with the state's id. The root that owns
 * the track animation carries `data-board-columns`.
 */
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { usePreferredReducedMotion } from '@vueuse/core'

import WorkItemColumn from '@/widgets/work-item-views/components/WorkItemColumn.vue'
import WorkItemColumnFold from '@/widgets/work-item-views/components/WorkItemColumnFold.vue'
import WorkItemLanes from '@/widgets/work-item-views/components/WorkItemLanes.vue'
import type { StackLanding } from '@/widgets/work-item-views/components/WorkItemStack.vue'
import { useColumnFit } from '@/widgets/work-item-views/composables/useColumnFit.ts'
import { useColumnFolds } from '@/widgets/work-item-views/composables/useColumnFolds.ts'
import { clearOfHeading } from '@/widgets/work-item-views/composables/useLaneClearance.ts'
import { useTileLanding } from '@/widgets/work-item-views/composables/useTileLanding.ts'
import { useWaitingGroups } from '@/widgets/work-item-views/composables/useWaitingGroups.ts'
import {
  byState,
  FOLDED_COLUMN,
  standsAsTile,
  terminalLast,
} from '@/widgets/work-item-views/utils/boardColumns.ts'
import { boardLanes } from '@/widgets/work-item-views/utils/boardLanes.ts'
import type { BoardGrouping } from '@/widgets/work-item-views/utils/boardLanes.ts'
import { newestClosedFirst } from '@/widgets/work-item-views/utils/boardOrder.ts'
import type { BoardMove, ConfirmedBoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'
import { visitLanding } from '@/widgets/work-item-views/utils/listVisit.ts'
import type { ListVisit } from '@/widgets/work-item-views/utils/listVisit.ts'
import { orderedWork, QUEUE_ORDER } from '@/widgets/work-item-views/utils/workOrder.ts'
import type { ViewSort } from '@/widgets/work-item-views/utils/workOrder.ts'

import { splitWork } from '@/entities/work-item/utils/taskWork.ts'
import { waitingOn } from '@/entities/work-item/utils/waiting.ts'
import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter, WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type {
  PlanningEdge,
  PlanningWorkflow,
  WorkflowState,
  WorkItemBrief,
} from '@/shared/api/planningModel.ts'
import { motionOf } from '@/shared/lib/glide.ts'
import { placeFocus, showAcross } from '@/shared/lib/scriptedFocus.ts'
import { useStandingName, useStateName } from '@/shared/lib/useStateName.ts'

const props = withDefaults(
  defineProps<{
    items: WorkItemBrief[]
    links: PlanningEdge[]
    workflow: PlanningWorkflow
    confirmedMoves?: readonly ConfirmedBoardMove[]
    /** The filter in force, so a label chip already in it offers to come out. */
    filter?: WorkFilter
    /** A queue or search filter narrowed `items`. */
    filtered?: boolean
    grouping?: BoardGrouping
    /** What an agent's session is doing on each item with live work, by item id. */
    live?: Readonly<Record<string, LiveWork>>
    /** The space's projects, which the lanes by project are; none where it has none. */
    projects?: readonly { display_name: string; project_id: string }[] | null
    /** The items the board is scoped to before any filter; `items` when absent. */
    scopeItems?: WorkItemBrief[]
    selectedId?: string | null
    /** The order inside each column; the queue's unless it says. */
    sort?: ViewSort
    /** The planning space, which names goals outside the scope and owns the folded lanes. */
    spaceId?: string
    spaceItems?: WorkItemBrief[]
    /** The agents at work on a task nothing names (`unplaced_agents`). */
    unplacedAgents?: number
    visible?: boolean
    writable?: boolean
  }>(),
  {
    filter: () => EMPTY_WORK_FILTER,
    filtered: false,
    grouping: 'none',
    projects: null,
    scopeItems: undefined,
    sort: () => QUEUE_ORDER,
    spaceId: '',
    spaceItems: undefined,
    selectedId: null,
    unplacedAgents: 0,
    visible: true,
    writable: true,
  },
)

const emit = defineEmits<{
  chain: [reference: string]
  /** A tile's label, kind or priority was clicked: the token the filter gains or loses. */
  filter: [token: WorkFilterToken]
  open: [reference: string]
  place: [move: BoardMove]
}>()

const { locale, t } = useI18n()
const hintId = `${useId()}-keys`

const nameOf = useStateName()
const standingName = useStandingName()
/**
 * The items in the order the board draws them. In the queue's order, from its start,
 * Done stands newest closed first, as it always has: the queue gives none of it.
 */
const ordered = computed(() => {
  const tiles = props.items.filter(standsAsTile)
  const sorted = orderedWork(tiles, props.sort, standingName, {
    locale: locale.value,
    scope: props.scopeItems,
  })
  const drawn =
    props.sort.key === 'queue' && !props.sort.descending ? newestClosedFirst(sorted) : sorted
  // What waits is the lower part of its column, whatever the order.
  const { working, waiting: idle } = splitWork(drawn)
  return [...working, ...idle]
})
const columns = computed(() => terminalLast(byState(props.workflow, ordered.value)))
const states = computed(() => columns.value.map((column) => column.state))
/** How many tiles each state's column draws, which a folded strip says. */
const held = computed(
  () => new Map(columns.value.map((column) => [column.state.state_id, column.items.length])),
)
const folds = useColumnFolds({
  filtered: () => props.filtered,
  holds: (state) => held.value.get(state.state_id) ?? 0,
  space: () => props.spaceId,
})
const folded = computed(
  () => new Set(states.value.filter((state) => folds.folded(state)).map((state) => state.state_id)),
)
const isFolded = (state: WorkflowState) => folded.value.has(state.state_id)
const movingColumn = ref<string>()
const columnIsMoving = (state: WorkflowState) => movingColumn.value === state.state_id
const renderedWidth = '--board-fold-width'
/** The track list is shared by the flat board, the grouped header and every lane. */
const tracks = computed(() =>
  states.value
    .map(({ state_id }) => {
      if (movingColumn.value === state_id) return `var(${renderedWidth})`
      return folded.value.has(state_id) ? `${FOLDED_COLUMN}px` : 'var(--column-width)'
    })
    .join(' '),
)
/** What each item waits on, judged against the whole space so a filtered-out blocker still counts. */
const waiting = computed(() => waitingOn(props.links, props.spaceItems ?? props.items))
const lanes = computed(() =>
  props.grouping === 'none'
    ? []
    : boardLanes({
        filtered: props.filtered,
        grouping: props.grouping,
        projects: props.projects,
        scope: props.scopeItems ?? props.items,
        space: props.spaceItems ?? props.items,
        visible: ordered.value,
      }),
)
const grouped = computed(() => props.grouping !== 'none')
/** The lower part of each column of work under way, or of its cell in each lane. */
const groups = useWaitingGroups({
  filter: () => (props.filtered ? JSON.stringify(props.filter) : ''),
  idle: () =>
    columns.value.flatMap(({ items, state }) => {
      const { waiting: idle, working } = splitWork(items)
      return idle.length && !working.length ? [state.state_id] : []
    }),
  space: () => props.spaceId,
})
/** The column that names the agents at work on no known task: a filter would not count them. */
const unplacedIn = computed(() =>
  props.unplacedAgents && !props.filtered
    ? states.value.find((state) => state.category === 'active')?.state_id
    : undefined,
)
const waitingShown = (state: WorkflowState) => groups.isOpen(state.state_id)
const flipWaiting = (state: WorkflowState) => groups.toggle(state.state_id)
const unplaced = (state: WorkflowState) =>
  state.state_id === unplacedIn.value ? props.unplacedAgents : 0

/** Flat, the columns are one row the arrows cross; grouped, each lane is its own. */
const boardRow = computed(() => (grouped.value ? undefined : ''))

/** What the last move did, for a screen reader; a polite live region reads it. */
const announcement = ref('')
const dragging = ref(false)
const root = ref<HTMLElement | null>(null)
/** Flat, the board is its own scroller and its own track; grouped, the lanes size theirs. */
const flatRoot = computed(() => (grouped.value ? null : root.value))
const firstColumn = computed(() =>
  columns.value.find(({ items, state }) => items.length && !isFolded(state)),
)
const laneView = ref<InstanceType<typeof WorkItemLanes> | null>(null)
const firstMatch = computed(() => {
  if (!props.filtered || !props.visible) return undefined
  const lane = lanes.value.find((row) => row.items.length)
  if (grouped.value && !lane) return undefined
  for (const { state, items } of columns.value) {
    const item = lane
      ? lane.items.find((candidate) => candidate.state?.state_id === state.state_id)
      : items[0]
    if (item) return { state, lane, reference: item.reference }
  }
  return undefined
})
const revealTarget = computed(() => {
  const match = firstMatch.value
  return match && nameOf(match.state)
})
async function revealFirst(focus = true) {
  const match = firstMatch.value
  if (!match) return
  stopColumnMotion()
  if (isFolded(match.state)) folds.toggle(match.state)
  if (match.lane) laneView.value?.reveal(match.lane, match.state)
  await nextTick()
  const tile = root.value?.querySelector(`[data-board-tile="${CSS.escape(match.reference)}"]`)
  if (!tile) return
  if (focus) placeFocus(tile.querySelector<HTMLElement>('.tile-open'))
  else tile.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const track = flatRoot.value && columnTrack(match.state.state_id)
  showAcross(track ?? tile)
  if (match.lane) clearOfHeading(tile)
}
const { columnWidth, measured } = useColumnFit(flatRoot, flatRoot, () => columns.value.length)

// Even a desktop can open on several empty states with all work off screen.
// Reveal the nearest populated column once, without reclaiming a user's
// position on later resizes, filters or live reads.
let openedSpace: string | undefined
watch(
  [flatRoot, () => props.spaceId, measured],
  async ([board, space, { width }]) => {
    if (!board || width === null || openedSpace === space) return
    openedSpace = space
    if (props.filtered || board.scrollLeft || board.contains(document.activeElement)) return

    const first = firstColumn.value
    if (!first || first === columns.value[0]) return
    // The width can be known in the flush that mounts the board, before the columns take it.
    await nextTick()
    const target = board.querySelector(`[data-column-track="${first.state.state_id}"]`)
    if (target) showAcross(target)
  },
  { flush: 'post' },
)

function hasVisibleResult(board: HTMLElement) {
  const frame = board.getBoundingClientRect()
  for (const tile of board.querySelectorAll('[data-board-tile]')) {
    const box = tile.getBoundingClientRect()
    if (!box.width || box.left < frame.left || box.right > frame.right) continue
    const top =
      tile.closest('.board-lane')?.querySelector('.lane-head')?.getBoundingClientRect().bottom ??
      tile.closest('.column-scroll')?.getBoundingClientRect().top ??
      frame.top
    if (box.bottom > top && box.top < frame.bottom) return true
  }
  return false
}
watch(
  [
    root,
    // A board returning from zero results still has fallback tracks until measured.
    () => Boolean(firstMatch.value) && (grouped.value || measured.value.width !== null),
    () => props.spaceId,
    () => JSON.stringify(props.filter),
  ],
  ([board, ready], _, onCleanup) => {
    if (!board || !ready) return
    const frame = requestAnimationFrame(() => {
      if (!dragging.value && !hasVisibleResult(board)) void revealFirst(false)
    })
    onCleanup(() => cancelAnimationFrame(frame))
  },
  { flush: 'post' },
)

const reduced = usePreferredReducedMotion()
let motion: Animation | undefined
let revealFrame = 0

function stopColumnMotion() {
  motion?.cancel()
  motion = undefined
  movingColumn.value = undefined
  cancelAnimationFrame(revealFrame)
}

watch([dragging, reduced], stopColumnMotion, { flush: 'sync' })
watch([grouped, () => props.spaceId], stopColumnMotion, { flush: 'sync' })
onBeforeUnmount(stopColumnMotion)

// Keep a visible selection through pane and column resizes. A scroll away
// releases it until the reader opens a card again.
watch(
  [() => props.selectedId, root, grouped, () => props.visible],
  ([id, board, inLanes, visible], _, onCleanup) => {
    if (!board || !id || !visible) return
    const tile = board.querySelector<HTMLElement>('[data-board-tile]:has([aria-current="true"])')
    const port = tile?.closest<HTMLElement>(inLanes ? '.work-item-lanes' : '.column-scroll')
    if (!tile || !port) return

    const across = inLanes ? port : board
    let revealedAt: number | undefined
    const resize = new ResizeObserver(() => {
      if (!tile.isConnected || !port.clientHeight || !board.clientWidth) return
      const nearest = { block: 'nearest', inline: 'nearest' } as const
      tile.scrollIntoView(nearest)
      if (inLanes) clearOfHeading(tile)
      else if (tile.offsetHeight > port.clientHeight)
        tile.querySelector('.tile-opened')?.scrollIntoView(nearest)
      revealedAt = across.scrollLeft
    })
    function release() {
      resize.disconnect()
      board?.removeEventListener('scroll', scrolled, true)
    }
    function scrolled(event: Event) {
      if (!tile || !board || !port || !port.clientHeight || !board.clientWidth) return
      if (event.target !== board && event.target !== port) return
      // A sliver of the next column can remain even at the start of the row.
      const moved = revealedAt !== undefined && across.scrollLeft !== revealedAt
      const box = tile.getBoundingClientRect()
      const down = port.getBoundingClientRect()
      if (moved || box.bottom <= down.top || box.top >= down.bottom) release()
    }
    resize.observe(board)
    resize.observe(port)
    board.addEventListener('scroll', scrolled, true)
    onCleanup(release)
  },
  { flush: 'post' },
)

const columnTrack = (id: string) => root.value?.querySelector(`[data-column-track="${id}"]`)

/**
 * The fold choice and focus change immediately. The selected track alone eases between its
 * measured widths, so every grid agrees on its geometry and an interrupted press can start
 * at the width on screen. Only the focused fold control may ask to keep the track in view.
 */
function fold(state: WorkflowState) {
  const board = root.value
  const id = state.state_id
  const track = columnTrack(id)
  const style = track && getComputedStyle(track)
  const width = Number.parseFloat(style?.getPropertyValue('--column-width') ?? '')
  const from = track?.getBoundingClientRect().width
  const to = isFolded(state) ? width : FOLDED_COLUMN

  stopColumnMotion()
  folds.toggle(state)
  if (
    board?.animate &&
    track &&
    from &&
    Number.isFinite(width) &&
    from !== to &&
    !dragging.value &&
    reduced.value === 'no-preference' &&
    typeof CSS.registerProperty === 'function'
  ) {
    movingColumn.value = id
    motion = board.animate(
      { [renderedWidth]: [`${from}px`, `${to}px`] },
      {
        ...motionOf(track),
        fill: 'both',
      },
    )
  }
  const current = motion
  void nextTick(() => {
    const entered = columnTrack(id)
    const control = board?.querySelector<HTMLElement>(`[data-column-fold="${id}"]`)
    if (entered) showAcross(entered)
    placeFocus(control)
    if (!current || !entered) return

    const reveal = () => {
      if (motion !== current) return
      if (control === document.activeElement) showAcross(entered)
      revealFrame = requestAnimationFrame(reveal)
    }
    revealFrame = requestAnimationFrame(reveal)
    current.onfinish = () => {
      if (motion !== current) return
      stopColumnMotion()
      void nextTick(() => {
        if (control === document.activeElement) showAcross(entered)
      })
    }
  })
}

function announce(text: string) {
  // Cleared first so the same sentence twice in a row is read twice.
  announcement.value = ''
  void nextTick(() => {
    announcement.value = text
  })
}

const land = useTileLanding(root, () => props.confirmedMoves)
function requestMove(move: BoardMove, { from }: StackLanding) {
  announcement.value = ''
  emit('place', move)
  land(move, from)
}

/** Only the current sorted column or lane can say where the confirmed item stands. */
function moveWords(move: ConfirmedBoardMove): string {
  const column = columns.value.find(({ state }) => state.key === move.state)
  const named = { reference: move.reference, state: column ? nameOf(column.state) : move.state }
  const inLane = lanes.value.find((lane) =>
    lane.items.some((item) => item.work_item_id === move.itemId),
  )
  const { working: items } = splitWork(
    (grouped.value
      ? inLane?.items.filter((item) => item.state?.key === move.state)
      : column?.items) ?? [],
  )
  const index = items.findIndex((item) => item.work_item_id === move.itemId)
  return index >= 0
    ? t('workItem.order.moved', { ...named, position: index + 1, total: items.length })
    : t('workItem.order.movedToState', named)
}

watch(
  () => props.confirmedMoves,
  (moves) => {
    if (moves?.length) announce(moves.map((move) => moveWords(move)).join('. '))
  },
  { flush: 'post' },
)

const columnViews = useTemplateRef<InstanceType<typeof WorkItemColumn>[]>('columnViews')
/** The cards the board shows as it is read: down each open column, or lane by lane. */
const visitReferences = computed(() =>
  grouped.value
    ? (laneView.value?.readingOrder ?? [])
    : columns.value
        .filter((column) => !isFolded(column.state))
        .flatMap(({ items, state }) =>
          (waitingShown(state) ? items : splitWork(items).working).map((item) => item.reference),
        ),
)
const captureVisit = (reference: string): ListVisit => ({
  reference,
  references: visitReferences.value,
})
/** Puts the reader back on the card a visit went on to, or on the nearest one still here. */
async function restoreVisit(visit: ListVisit) {
  const reference = visitLanding(visit, visitReferences.value)
  if (!reference) return
  laneView.value?.drawTo(reference)
  for (const column of columnViews.value ?? []) column.drawTo(reference)
  await nextTick()
  const tile = root.value?.querySelector(`[data-board-tile="${CSS.escape(reference)}"]`)
  if (!tile) return
  placeFocus(tile.querySelector<HTMLElement>('.tile-open'))
  if (grouped.value) clearOfHeading(tile)
}
defineExpose({ captureVisit, restoreVisit, revealFirst, revealTarget, visitReferences })
</script>

<template>
  <div
    v-show="props.visible"
    ref="root"
    class="work-item-board"
    :inert="!props.visible"
    :class="{ dragging, grouped }"
    :data-board-row="boardRow"
    :style="{
      '--column-count': columns.length,
      '--column-width': columnWidth,
      '--board-tracks': tracks,
    }"
    data-board-columns
    @touchmove.passive="stopColumnMotion"
    @wheel.passive="stopColumnMotion"
  >
    <WorkItemLanes
      v-if="grouped"
      ref="laneView"
      :lanes="lanes"
      :selected-id="props.selectedId"
      :states="states"
      :folded="folded"
      :moving-column="movingColumn"
      :tracks="tracks"
      :waiting="waiting"
      :live="props.live"
      :filter="props.filter"
      :filtered="props.filtered"
      :hint-id="hintId"
      :space-id="props.spaceId"
      :unplaced="unplaced"
      :waiting-open="groups.isOpen"
      :writable="props.writable"
      @chain="emit('chain', $event)"
      @dragging="dragging = $event"
      @filter="emit('filter', $event)"
      @fold="fold"
      @open="emit('open', $event)"
      @place="requestMove"
      @waiting="groups.toggle"
    />
    <template v-else>
      <template
        v-for="column in columns"
        :key="column.state.state_id"
      >
        <WorkItemColumnFold
          v-if="isFolded(column.state)"
          :state="column.state"
          :items="column.items"
          @unfold="fold(column.state)"
        />
        <WorkItemColumn
          v-else
          ref="columnViews"
          :state="column.state"
          :items="column.items"
          :selected-id="props.selectedId"
          :waiting="waiting"
          :live="props.live"
          :filter="props.filter"
          :filtered="props.filtered"
          :hint-id="hintId"
          :writable="props.writable"
          :empty-label="t('workItem.columnEmpty')"
          :moving="columnIsMoving(column.state)"
          :unplaced="unplaced(column.state)"
          :waiting-open="waitingShown(column.state)"
          @fold="fold(column.state)"
          @dragging="dragging = $event"
          @filter="emit('filter', $event)"
          @open="emit('open', $event)"
          @place="requestMove"
          @waiting="flipWaiting(column.state)"
        />
      </template>
    </template>
    <p
      :id="hintId"
      class="visually-hidden"
    >
      {{ t('workItem.order.hint') }}
    </p>
  </div>
  <p
    class="visually-hidden"
    role="status"
    aria-live="polite"
    data-board-placement
  >
    {{ announcement }}
  </p>
</template>

<style scoped>
/* A typed width can interpolate and be inherited by every grid on the board. */
@property --board-fold-width {
  syntax: '<length>';
  inherits: true;
  initial-value: 0;
}

/* Read by the board's own grid alone. Inherited, its changing width styled every tile of the
   board again in each frame of a fold. */
@property --board-tracks {
  syntax: '*';
  inherits: false;
}

/* One track per state, sized by the workflow rather than by a constant. The
   board scrolls sideways when the workflow is wider than the module; each
   column owns its own vertical scroll, so the header row never leaves. */
.work-item-board {
  /* The count comes from the workflow as an inline custom property; the
     declaration here is the fallback, so a board with no inline style is one
     wide rather than zero. */
  --column-count: 1;
  --column-width: minmax(268px, 1fr);
  --board-fold-width: 0px;

  /* One track per column, a folded one at its strip's width: the board says which inline. */
  --board-tracks: repeat(var(--column-count), var(--column-width));

  position: relative;
  display: grid;
  grid-template-columns: var(--board-tracks);
  gap: var(--space-2);
  height: 100%;
  min-height: 0;

  /* The scroller runs from edge to edge of the panel, its inset inside it: a column that goes on
     past the window is cut by the panel's edge. Cut at the inset, it stood chopped in open
     ground, with nothing there to hide it. */
  padding-inline: var(--size-page-inset);
  margin-inline: calc(-1 * var(--size-page-inset));
  overflow: auto hidden;
  scroll-padding-inline: var(--size-page-inset);

  /* This board owns horizontal scrolling. Paint containment keeps off-screen
     lanes from enlarging the hidden Planning shell while preserving access
     to every lane through this scrollport. */
  contain: paint;

  /* Grouped, the lanes own both scrolls, lay out their own tracks and take the inset. */
  &.grouped {
    display: block;
    padding-inline: 0;
    overflow: hidden;
  }

  &.dragging {
    cursor: grabbing;
  }
}

/* Where about one column fits, a swipe rests on a column's start. On a wider board several
   stand side by side, and a rest at the nearest start took back what an arrow had just brought
   in: the focused tile stood cut at the board's edge. */
@container workspace (width <= 624px) {
  .work-item-board {
    scroll-snap-type: x proximity;
  }
}
</style>
