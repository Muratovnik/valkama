<script setup lang="ts">
/**
 * The board in lanes — by goal, by stage or by project (`boardLanes`): a row of
 * state columns per lane, and the states named once above them all.
 *
 * Every lane shares one set of column tracks, so a state stands at the same x in
 * every lane and its name is said once, in a header that stays while the lanes
 * scroll under it. A lane heading stays at the left edge while the board scrolls
 * sideways, because it is what says whose work a row is.
 *
 * A tile moves between the states of its own lane and nowhere else: moving it to
 * another lane would give it another goal, which is an edit of what the work is
 * part of, not of where it stands. Each lane's stacks therefore share a drop
 * group of their own.
 *
 * A lane is as tall as what it holds, not as its fullest state: each cell is its
 * own height and draws only its first few tiles, and an empty one is a low
 * place a tile can still be dropped on, drawn as a ground only while a tile of
 * its lane is dragged. A terminal cell draws none of its tiles, so a lane of
 * finished work is no taller than its open work.
 *
 * A workflow wider than the board leaves some states off to the side, and a
 * lane whose work sits only there read as an empty lane with a blank gap — the
 * gap being the off-screen cell's height. So a lane's heading names the open
 * work it holds out of sight, and on which side: «2 в «Review» →». Finished
 * work is already counted in the heading, so it is named only when nothing of
 * the lane is in view. The heading also stays at the top while its lane passes
 * under the row of state names, so a lane in view always says whose it is.
 *
 * A folded column (`useColumnFolds`) is a narrow track in every lane: the row of state
 * names holds its strip, and a lane's cell there says how many of its tasks it folds away.
 * With nothing there, a lane whose open work was all put off was a heading over a blank gap.
 */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import WorkItemLaneCell from '@/widgets/work-item-views/components/WorkItemLaneCell.vue'
import WorkItemLaneHead from '@/widgets/work-item-views/components/WorkItemLaneHead.vue'
import WorkItemLanesHead from '@/widgets/work-item-views/components/WorkItemLanesHead.vue'
import { useColumnFit } from '@/widgets/work-item-views/composables/useColumnFit.ts'
import { useColumnsInView } from '@/widgets/work-item-views/composables/useColumnsInView.ts'
import { useLandedCells } from '@/widgets/work-item-views/composables/useLandedCells.ts'
import { useLaneClearance } from '@/widgets/work-item-views/composables/useLaneClearance.ts'
import { useLaneCollapse } from '@/widgets/work-item-views/composables/useLaneCollapse.ts'
import type { TileDrop } from '@/widgets/work-item-views/composables/useTileDrop.ts'
import { drawnInCell, outOfSight } from '@/widgets/work-item-views/utils/boardLanes.ts'
import type { BoardLane, HeldIn } from '@/widgets/work-item-views/utils/boardLanes.ts'
import type { BoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'
import { laneTitle } from '@/widgets/work-item-views/utils/laneTitle.ts'

import { splitWork } from '@/entities/work-item/utils/taskWork.ts'
import type { WorkFilter, WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkflowState, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'

const props = defineProps<{
  /** The filter in force, which a tile's chips read. */
  filter: WorkFilter
  /** A queue or search filter is narrowing what the lanes draw. */
  filtered: boolean
  folded: ReadonlySet<string>
  lanes: BoardLane[]
  /** Whose folded lanes these are: the planning space. */
  spaceId: string
  states: WorkflowState[]
  tracks: string
  /** Each item's open blocker, by item id. */
  waiting: Map<string, string>
  writable: boolean
  hintId?: string
  /** What an agent's session is doing on each item with live work, by item id. */
  live?: Readonly<Record<string, LiveWork>>
  movingColumn?: string
  selectedId?: string | null
  /** The agents at work on a task nothing names that a column's head counts. */
  unplaced?: (state: WorkflowState) => number
  /** Whether a lane's tasks that wait with nobody on them are shown, by `groupId`. */
  waitingOpen?: (id: string) => boolean
}>()

const emit = defineEmits<{
  chain: [reference: string]
  dragging: [active: boolean]
  filter: [token: WorkFilterToken]
  fold: [state: WorkflowState]
  open: [reference: string]
  place: [move: BoardMove, landing: TileDrop]
  /** The head of a lane's tasks that wait was pressed. */
  waiting: [id: string]
}>()

const { t } = useI18n()
const stateName = useStateName()
const prefix = useId()
const { folded, toggle } = useLaneCollapse(() => props.spaceId)
const openedBeside = (lane: BoardLane) => lane.goal?.work_item_id === props.selectedId

const { isLanded, land, settle, revealCell } = useLandedCells(() => props.states)

const scroller = ref<HTMLElement | null>(null)
const track = ref<HTMLElement | null>(null)
const { columnWidth, measured, visibleWidth } = useColumnFit(
  scroller,
  track,
  () => props.states.length,
)

const isFoldedState = (state: WorkflowState) => props.folded.has(state.state_id)
const columnIsMoving = (state: WorkflowState) => props.movingColumn === state.state_id
/** The folded columns by index, which a sideways scroll reads as narrow. */
const narrow = computed(
  () => new Set(props.states.flatMap((state, index) => (isFoldedState(state) ? [index] : []))),
)

const inView = useColumnsInView(
  scroller,
  measured,
  () => props.states.length,
  () => narrow.value,
)
useLaneClearance(scroller)

/**
 * The lane a tile is being dragged in, if any. Every cell stands as tall as its
 * lane while a drag is under way, and the cells of that lane — the only ones
 * the tile can land in — draw their ground.
 */
const draggingLane = ref<string | null>(null)
const dragging = computed(() => draggingLane.value !== null)

/**
 * Each lane's tiles by state, read once per change rather than once per cell. An accepted
 * open goal or stage stands in no state, so it has no column to stand in.
 */
const cells = computed(() => {
  const byLane = new Map<string, Map<string, WorkItemBrief[]>>()
  for (const lane of props.lanes) {
    const byState = new Map<string, WorkItemBrief[]>()
    for (const item of lane.items) {
      if (!item.state) continue
      const held = byState.get(item.state.state_id)
      if (held === undefined) byState.set(item.state.state_id, [item])
      else held.push(item)
    }
    byLane.set(lane.id, byState)
  }
  return byLane
})

/** What each column holds across the lanes drawn, for the header that names it. */
const stateItems = computed(() => {
  const items = new Map<string, WorkItemBrief[]>()
  for (const lane of props.lanes) {
    for (const item of lane.items) {
      if (!item.state) continue
      const id = item.state.state_id
      const column = items.get(id)
      if (column) column.push(item)
      else items.set(id, [item])
    }
  }
  return items
})

const columns = computed(() =>
  props.states.map((state) => ({
    state,
    items: stateItems.value.get(state.state_id) ?? [],
  })),
)
const tileActivity = computed(() => props.live ?? {})

function isFolded(lane: BoardLane): boolean {
  return folded(lane, props.filtered)
}

function isOpen(lane: BoardLane): boolean {
  return !isFolded(lane)
}

function bodyId(lane: BoardLane): string {
  return `${prefix}-${lane.id}`
}

function title(lane: BoardLane): string {
  return laneTitle(lane.head, t)
}

function inState(lane: BoardLane, state: WorkflowState): WorkItemBrief[] {
  return cells.value.get(lane.id)?.get(state.state_id) ?? []
}

const groupId = (lane: BoardLane, state: WorkflowState) => `${lane.id}/${state.state_id}`
const waitingShown = (lane: BoardLane, state: WorkflowState) =>
  props.waitingOpen?.(groupId(lane, state)) ?? false

/** «2 в «Review», 1 в «Blocked»», and of work under way only what is worked on: «2 в «Dev», ждут 5». */
function heldWords(lane: BoardLane, held: HeldIn<WorkflowState>[]): string {
  return held
    .flatMap(({ state }) => {
      const { waiting, working } = splitWork(inState(lane, state))
      const named = { count: working.length, state: stateName(state) }
      return [
        ...(working.length ? [t('workItem.lanes.inState', named)] : []),
        ...(waiting.length ? [t('workItem.work.waitingBeside', { count: waiting.length })] : []),
      ]
    })
    .join(', ')
}

/** What a folded column holds of a lane, under the strip that names the column: «2 в «Отложено»». */
const foldedWords = (lane: BoardLane, state: WorkflowState) =>
  t('workItem.lanes.inState', { count: inState(lane, state).length, state: stateName(state) })

/** Each open lane's work out of sight, to the left and to the right of the states in view. */
const elsewhere = computed(() => {
  const notes = new Map<string, { left: string; right: string }>()
  const first = inView.first.value
  const last = inView.last.value
  if (first === 0 && last === props.states.length - 1) return notes
  for (const lane of props.lanes) {
    if (!isOpen(lane) || isEmpty(lane)) continue
    const { left, right } = outOfSight(
      props.states,
      first,
      last,
      (state) => inState(lane, state).length,
    )
    if (left.length || right.length)
      notes.set(lane.id, { left: heldWords(lane, left), right: heldWords(lane, right) })
  }
  return notes
})

/** What the lane's heading says it holds out of sight on one side; empty when nothing. */
function away(lane: BoardLane, side: 'left' | 'right'): string {
  return elsewhere.value.get(lane.id)?.[side] ?? ''
}

function drag(lane: BoardLane, active: boolean) {
  draggingLane.value = active ? lane.id : null
  emit('dragging', active)
}

function isEmpty(lane: BoardLane): boolean {
  return lane.open + lane.closed === 0
}

/** A tile of this lane is being dragged, so its cells can take it. */
function isLanding(lane: BoardLane): boolean {
  return draggingLane.value === lane.id
}

function laneGroup(lane: BoardLane): string {
  return `lane:${lane.id}`
}
function reveal(lane: BoardLane, state: WorkflowState) {
  if (isFolded(lane)) toggle(lane, props.filtered)
  if (state.is_terminal) revealCell(lane, state)
}
/** What the open lanes hold, lane after lane, each in the order of its open columns. */
const readingOrder = computed(() =>
  props.lanes
    .filter((lane) => isOpen(lane))
    .flatMap((lane) =>
      props.states
        .filter((state) => !isFoldedState(state))
        .flatMap((state) => {
          const items = inState(lane, state)
          return (waitingShown(lane, state) ? items : splitWork(items).working).map(
            (item) => item.reference,
          )
        }),
    ),
)
/** Opens the cell that holds this card where the card stands past what the cell draws. */
function drawTo(reference: string) {
  for (const lane of props.lanes)
    for (const state of props.states) {
      const { waiting, working } = splitWork(inState(lane, state))
      const places = [working, waiting].map((part) =>
        part.findIndex((item) => item.reference === reference),
      )
      if (places.some((at) => at >= drawnInCell(state))) revealCell(lane, state)
    }
}
defineExpose({ drawTo, readingOrder, reveal })
</script>

<template>
  <div
    ref="scroller"
    class="work-item-lanes"
    :class="{ dragging }"
    :style="{
      '--column-count': props.states.length,
      '--column-width': columnWidth,
      '--board-visible-width': visibleWidth,
      '--lane-tracks': props.tracks,
    }"
  >
    <div
      ref="track"
      class="lanes-track"
    >
      <WorkItemLanesHead
        :columns="columns"
        :folded="props.folded"
        :moving-column="props.movingColumn"
        :unplaced="props.unplaced"
        @fold="emit('fold', $event)"
      />
      <!-- A press inside keeps focus inside: see `.board-lane`. -->
      <!-- eslint-disable-next-line vuejs-accessibility/no-noninteractive-tabindex -->
      <section
        v-for="lane in props.lanes"
        :key="lane.id"
        class="board-lane"
        tabindex="-1"
        :class="{ open: isOpen(lane) }"
        :aria-label="title(lane)"
        :data-lane="lane.id"
      >
        <WorkItemLaneHead
          :lane="lane"
          :opened="openedBeside(lane)"
          :open="isOpen(lane)"
          :body-id="bodyId(lane)"
          :board-width="visibleWidth"
          :left="away(lane, 'left')"
          :right="away(lane, 'right')"
          @toggle="toggle(lane, props.filtered)"
          @open="emit('open', $event)"
          @chain="emit('chain', $event)"
        />
        <template v-if="isOpen(lane)">
          <DataEmptyState
            v-if="isEmpty(lane)"
            :id="bodyId(lane)"
            class="lane-quiet"
            :title="t('workItem.lanes.empty')"
            inline
          />
          <div
            v-else
            :id="bodyId(lane)"
            class="lane-cells"
            data-board-row
          >
            <template
              v-for="state in props.states"
              :key="state.state_id"
            >
              <div
                v-if="isFoldedState(state)"
                class="lane-folded"
                :data-drop-group="laneGroup(lane)"
                :data-state="state.key"
              >
                <template v-if="inState(lane, state).length">
                  <span aria-hidden="true">{{ inState(lane, state).length }}</span>
                  <span class="visually-hidden">{{ foldedWords(lane, state) }}</span>
                </template>
              </div>
              <WorkItemLaneCell
                v-else
                :group="laneGroup(lane)"
                :state="state"
                :items="inState(lane, state)"
                :selected-id="props.selectedId"
                :stages="lane.stages"
                :waiting="props.waiting"
                :live="tileActivity"
                :filter="props.filter"
                :hint-id="props.hintId"
                :landable="isLanding(lane)"
                :revealed="isLanded(lane, state)"
                :moving="columnIsMoving(state)"
                :writable="props.writable"
                :waiting-open="waitingShown(lane, state)"
                @collapse="settle(lane, state)"
                @dragging="(active) => drag(lane, active)"
                @filter="emit('filter', $event)"
                @open="emit('open', $event)"
                @waiting="emit('waiting', groupId(lane, state))"
                @place="
                  (move, landing) => (land(lane, move, landing), emit('place', move, landing))
                "
              />
            </template>
          </div>
        </template>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* One scroller for both axes: the lanes stack downwards and the states run
   sideways, and the header row and each lane heading stay where they are read.
   The visible width a heading is held to is measured, because a container
   query counts the vertical scrollbar in and cut the heading's last action by
   the bar's width; the container stays for the fallback and the narrow wrap. */
.work-item-lanes {
  --column-count: 1;
  --column-width: minmax(268px, 1fr);

  /* What a lane heading is held to until the scroller has been measured. */
  --board-visible-width: 100cqi;

  /* One track list for the header row and every lane. */
  --lane-tracks: repeat(var(--column-count), var(--column-width));

  /* The sticky lane headings and the scroll inset share this row's height. */
  --lanes-head-block: var(--size-control-height);

  position: relative;
  height: 100%;
  min-height: 0;

  /* The panel's inset, inside the scroller as on the flat board. A lane heading's buttons stand
     at its edge and draw their rings into it. */
  padding-inline: var(--size-page-inset);
  overflow: auto;
  overscroll-behavior: contain;

  /* A tile focused or brought into view stops below the sticky row of state
     names and a lane heading of one row held under it, with the room it keeps
     above for a ring, and short of the bottom edge by more than its focus ring
     reaches. A heading of more rows is as tall as its words make it, so the lane's
     own heading is read for the rest (`useLaneClearance`). Sideways, a column
     stops where the tracks start, inside the room kept for the rings. */
  scroll-padding-block: calc(
      var(--lanes-head-block) + var(--size-control-height) + var(--space-1) + var(--space-2)
    )
    var(--space-2);
  scroll-padding-inline: var(--size-page-inset);
  container: board-lanes / inline-size;
}

/* A swipe rests on a column's start where about one fits, as on the flat board. */
@container workspace (width <= 624px) {
  .work-item-lanes {
    scroll-snap-type: x proximity;
  }
}

/* Every row of the board lays itself on the same tracks, so a state stands at
   one x in every lane. */
.lanes-track {
  display: grid;
  grid-template-columns: var(--lane-tracks);
  gap: var(--space-2);

  /* As wide as its tracks, or the scroller ends at the last column with no inset after it. */
  inline-size: max-content;
  min-inline-size: 100%;
  padding-bottom: var(--space-4);
}

/* A lane is its heading and a row of grounds; the space above the next heading
   is what separates two lanes, so nothing is drawn between them. */

/* A lane repeats the tracks rather than borrowing them as a subgrid: the tracks
   are measured widths, so they line up the same, and a lane that stands on its
   own can skip layout while it is scrolled out of sight. Laying out every lane
   of a space was most of what regrouping the board cost.

   A lane not yet laid out is reserved its likely height, a folded one its
   heading's: a single guess for both made the scrollbar of a space with a
   hundred folded lanes half again too long until it had been scrolled through.

   A lane draws nothing outside itself (`content-visibility` below), and its heading's
   rings reach past its tracks at either side and, folded, below: it stands that reach
   past them and takes it back as margin, so nothing moves. */
.board-lane {
  display: grid;
  grid-template-columns: var(--lane-tracks);
  grid-column: 1 / -1;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-1) var(--space-1);
  margin: 0 calc(-1 * var(--space-1)) calc(-1 * var(--space-1));
  outline: none;
  contain-intrinsic-size: auto calc(var(--size-control-height) + var(--space-3));

  /* A lane that holds focus is laid out wherever it stands, and the moment focus leaves it
     one out of sight stops being. A press inside took focus out to the page, and a lane just
     back in view, which the browser would have learnt only from its next frame, stopped being
     laid out under that press: the tab crashed (Chromium 156, in Chrome and the desktop app).
     So a press inside leaves focus inside, on the lane if nothing nearer takes it. A tile has
     no such rule because it is not skipped: it saved 20ms of a board's first layout at most,
     and a press on a tile just back in view reached nothing. */
  content-visibility: auto;

  /* An open lane is a block of tiles, and only more air above its heading than
     under it says whose they are. Folded ones are lines of one list. */
  &.open {
    padding-top: var(--space-6);
    contain-intrinsic-size: auto 480px;
  }
}

/* A cell folded to the strip's width, on a cell's ground while it holds work; its number stands
   level with the first line of a tile beside it. */
.lane-folded:not(:empty) {
  position: relative;
  align-self: start;
  padding-block: var(--space-4);
  color: var(--color-text-tertiary);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
  text-align: center;
  background: var(--color-surface);
  border-radius: var(--radius-card);

  /* A forced palette clears the ground, so it takes an edge as a cell does. */
  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }
}

/* The lane places the line; how it reads is the shared empty state's. */
.lane-quiet {
  grid-column: 1 / -1;
  margin-inline: var(--space-8);
}

/* Each cell is as tall as its own tiles, so a lane of one card is one card
   tall. While a tile is dragged every cell stretches to its lane, so an empty
   state is a whole lane's height to drop on rather than a strip. */
.lane-cells {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: start;

  .dragging & {
    align-items: stretch;
  }
}
</style>
