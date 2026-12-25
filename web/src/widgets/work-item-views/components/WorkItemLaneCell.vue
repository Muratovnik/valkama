<script setup lang="ts">
/**
 * One state of one lane: a ground with the lane's tiles in that state.
 *
 * It is as tall as what it draws, and it draws the first few tiles with the
 * rest one click away. A lane of ninety backlog items used to be ninety tiles
 * tall, and every lane under it that far down the board. The first tiles are
 * the ones the order of work puts next, so they are the ones worth seeing. A
 * tile dropped past what the cell draws opens the cell, so the tile is drawn
 * where it went.
 *
 * A terminal cell (Done, Cancelled) draws none of its tiles: that work is
 * finished, so the cell says how much there is and offers it as a line of text,
 * with no ground under it. A ground holding only that offer stood as tall as a
 * tile in every lane of the board, and a lane of finished work now stands no
 * taller than its open work does.
 *
 * The offer is a disclosure, and it closes as it opens. Opened, the cell grows
 * below where the reader was and focus goes to the first tile it revealed;
 * closed, focus comes back to the toggle, which stays at the end of the cell.
 * Either way focus lands on something drawn, never on the page. The toggle is
 * part of the cell's arrow walk, so an arrow key always leads back to the tiles.
 *
 * A cell of work under way draws, limits and offers so what is worked on, and under it stands
 * the head of the lane's tasks that wait with nobody on them (`WorkItemWaitingFold`). Open, it
 * draws as many of them as of the others, and the offer stands under them for the whole cell: a
 * search opens every group at once, and hundreds of tiles were drawn for the first few.
 */
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import WorkItemStack from '@/widgets/work-item-views/components/WorkItemStack.vue'
import WorkItemWaitingFold from '@/widgets/work-item-views/components/WorkItemWaitingFold.vue'
import { clearOfHeading } from '@/widgets/work-item-views/composables/useLaneClearance.ts'
import type { TileDrop } from '@/widgets/work-item-views/composables/useTileDrop.ts'
import { drawnInCell } from '@/widgets/work-item-views/utils/boardLanes.ts'
import type { BoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'

import { splitWork } from '@/entities/work-item/utils/taskWork.ts'
import type { WorkFilter, WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkflowState, WorkItemBrief } from '@/shared/api/planningModel.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  filter: WorkFilter
  /** The lane's drop group: a tile crosses between the cells of its lane only. */
  group: string
  items: WorkItemBrief[]
  /** A tile of this lane is being dragged, so this cell can take it. */
  landable: boolean
  /** What an agent's session is doing on each item with live work, by item id. */
  live: Readonly<Record<string, LiveWork>>
  /** A move has landed in this cell while it was closed, so it is drawn whole. */
  revealed: boolean
  state: WorkflowState
  waiting: Map<string, string>
  writable: boolean
  hintId?: string
  moving?: boolean
  selectedId?: string | null
  /** The stage each tile stands under, by its id, which its second line names. */
  stages?: ReadonlyMap<string, WorkItemBrief>
  /** The lane's tasks that wait with nobody on them are shown. */
  waitingOpen?: boolean
}>()

const emit = defineEmits<{
  /** The reader closed the cell, which takes back a landing that opened it. */
  collapse: []
  dragging: [active: boolean]
  filter: [token: WorkFilterToken]
  open: [reference: string]
  place: [move: BoardMove, landing: TileDrop]
  /** The head of the tasks that wait was pressed. */
  waiting: []
}>()

const { t } = useI18n()
const stackId = useId()

const cell = ref<HTMLElement | null>(null)
const stack = ref<InstanceType<typeof WorkItemStack> | null>(null)

const parts = computed(() => splitWork(props.items))
/** Tiles this cell draws unasked; a terminal cell draws none. */
const drawn = computed(() => drawnInCell(props.state))

/**
 * The operator asked to see the whole cell, for as long as it is drawn. A move
 * that lands past what the cell draws is shown whole by the lanes, which hold it.
 */
const whole = ref(false)
const showWhole = computed(() => whole.value || props.revealed)
const limit = computed(() => (showWhole.value ? undefined : drawn.value))
const working = computed(() => parts.value.working.slice(0, limit.value))
const waits = computed(() => parts.value.waiting.length > 0)
const opened = computed(() => props.waitingOpen && waits.value)
const tiles = computed(() =>
  opened.value ? [...working.value, ...parts.value.waiting.slice(0, limit.value)] : working.value,
)
/** The parts the cell shows, whose rest it offers. */
const shown = computed(() =>
  opened.value ? [parts.value.working, parts.value.waiting] : [parts.value.working],
)
/** The cell holds more than it draws, so it offers the rest, or offers to put it away again. */
const offered = computed(() => shown.value.some((part) => part.length > drawn.value))
/** The offer ends what is shown: the work, over the tasks that wait, or those once open. */
const offeredOver = computed(() => offered.value && !opened.value)
const dividedAt = computed(() =>
  offeredOver.value || waits.value ? working.value.length : undefined,
)
/** Nothing of the cell is drawn yet, so at rest it has no ground to lay anything on. */
const bare = computed(() => !tiles.value.length)
const toggleLabel = computed(() =>
  showWhole.value
    ? t('platform.actions.showFewer')
    : t('platform.actions.showAll', { count: shown.value.flat().length }),
)

function toggleButton(): HTMLElement | null {
  return cell.value?.querySelector<HTMLElement>('.lane-more') ?? null
}

const walk = (event: KeyboardEvent) => stack.value?.walkFrom(event)

async function flip() {
  if (showWhole.value) {
    whole.value = false
    emit('collapse')
    await nextTick()
    const button = toggleButton()
    // The toggle keeps its element while the cell shrinks above it, so focusing
    // it again scrolls nothing; it is brought back into view here.
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
    if (button) clearOfHeading(button)
    return
  }
  const { length } = parts.value.working
  // The first tile this reveals: past the work drawn, or past the waiting tasks drawn under it.
  const first = length > drawn.value ? drawn.value : length + drawn.value
  whole.value = true
  await nextTick()
  stack.value?.focusAt(first)
}
</script>

<template>
  <div
    ref="cell"
    class="lane-cell"
    :class="{ empty: !props.items.length, bare, landable: props.landable, moving: props.moving }"
    :data-drop-group="props.group"
    :data-state="props.state.key"
  >
    <WorkItemStack
      :id="stackId"
      ref="stack"
      class="lane-stack"
      :group="props.group"
      :state="props.state"
      :items="tiles"
      :divided-at="dividedAt"
      :selected-id="props.selectedId"
      :stages="props.stages"
      :waiting="props.waiting"
      :live="props.live"
      :filter="props.filter"
      :hint-id="props.hintId"
      :writable="props.writable"
      @dragging="emit('dragging', $event)"
      @filter="emit('filter', $event)"
      @open="emit('open', $event)"
      @place="(move, landing) => emit('place', move, landing)"
    >
      <template #divider>
        <VButton
          v-if="offeredOver"
          class="lane-more"
          variant="text"
          size="inline"
          :aria-expanded="showWhole"
          :aria-controls="stackId"
          @click="flip"
          @keydown="walk"
          >{{ toggleLabel }}</VButton
        >
        <WorkItemWaitingFold
          v-if="waits"
          :waiting="parts.waiting"
          :open="props.waitingOpen"
          @keydown="walk"
          @toggle="emit('waiting')"
        />
      </template>
    </WorkItemStack>
    <VButton
      v-if="offered && opened"
      class="lane-more"
      variant="text"
      size="inline"
      :aria-expanded="showWhole"
      :aria-controls="stackId"
      @click="flip"
      @keydown="walk"
      >{{ toggleLabel }}</VButton
    >
  </div>
</template>

<style scoped>
/* A ground like a column's. A cell with no tile drawn keeps its place, so a tile
   can still be dropped there, but takes no ground and no floor until a tile of its
   lane is dragged and could land in it: at rest a row of goals drew five grey
   boxes for every lane, the loudest thing on a board of mostly empty cells. */
.lane-cell {
  --space-stack: var(--space-2);

  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-2);
  background: var(--color-surface);
  border-radius: var(--radius-card);

  /* A forced palette clears the ground, so a cell that has one takes an edge instead. */
  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }

  &.moving {
    /* Taken here because the stack lets the board's own widths no further in. */
    --lane-stack-measure: calc(var(--column-width) - 2 * var(--space-2));

    /* Reveal the final stack a piece at a time; the tiles keep their line breaks. */
    clip-path: inset(0 round var(--radius-card));

    .lane-stack {
      min-inline-size: var(--lane-stack-measure);
    }

    .lane-more {
      white-space: nowrap;
    }
  }

  &.bare:not(.landable) {
    gap: 0;
    background: none;

    /* It keeps the border's room in the ground's colour, so a drag that makes it a landing
       moves nothing inside it. */
    @media (forced-colors: active) {
      border-color: Canvas;
    }

    .lane-stack {
      min-height: 0;
    }
  }
}

.lane-stack {
  flex: 1 0 auto;
}

.lane-more {
  align-self: start;
}
</style>
