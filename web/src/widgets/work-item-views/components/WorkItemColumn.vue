<script setup lang="ts">
/**
 * One workflow state as a column of work.
 *
 * The column exists because the workflow declares the state, not because the
 * product has six lanes. Its tone comes from the state's *category*, so a
 * renamed state keeps its reading and a second active state gets the same one.
 * The tiles and the way they cross to another state are the stack's; the column
 * is the ground they lie on, and what it is called.
 *
 * A column draws its tiles as the reader scrolls towards them. A space of a
 * thousand finished items drew a thousand tiles every time the board was
 * opened or regrouped, which held the page for over a tenth of a second while
 * only the first four could be seen. The column draws a page of them, and the
 * next page once the end of what is drawn comes within reach of the scroll. The
 * scroll handler also checks the distance directly. Fast scrolling can keep
 * the marker in view across pages without crossing the observer threshold.
 * The count in the header is always the whole state's.
 *
 * A column of work under way stands in two parts (`splitWork`): over them its count is of what
 * is worked on, then come those tasks, and under them the head of the ones nobody works on
 * (`WorkItemWaitingFold`) and, while it is open, those. It pages through both as one stack.
 *
 * Each column offers folding after its count. The viewport that pages the
 * stack carries `data-column-scroll`.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useIntersectionObserver } from '@vueuse/core'

import ColumnTotal from '@/widgets/work-item-views/components/ColumnTotal.vue'
import WorkItemStack from '@/widgets/work-item-views/components/WorkItemStack.vue'
import WorkItemWaitingFold from '@/widgets/work-item-views/components/WorkItemWaitingFold.vue'
import type { TileDrop } from '@/widgets/work-item-views/composables/useTileDrop.ts'
import { WORK_ITEMS } from '@/widgets/work-item-views/utils/boardColumns.ts'
import type { BoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'

import { splitWork } from '@/entities/work-item/utils/taskWork.ts'
import type { WorkFilter, WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkflowState, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  emptyLabel: string
  filter: WorkFilter
  items: WorkItemBrief[]
  state: WorkflowState
  waiting: Map<string, string>
  writable: boolean
  /** A filter narrows the items, so none worked on among them says nothing of the column. */
  filtered?: boolean
  hintId?: string
  /** What an agent's session is doing on each item with live work, by item id. */
  live?: Readonly<Record<string, LiveWork>>
  moving?: boolean
  selectedId?: string | null
  /** Agents at work on a task nothing names, which this column's head counts. */
  unplaced?: number
  /** The tasks that wait with nobody on them are shown. */
  waitingOpen?: boolean
}>()

const emit = defineEmits<{
  dragging: [active: boolean]
  filter: [token: WorkFilterToken]
  fold: []
  open: [reference: string]
  place: [move: BoardMove, landing: TileDrop]
  /** The head of the tasks that wait was pressed. */
  waiting: []
}>()

const stateName = useStateName()
const name = computed(() => stateName(props.state))
const { t } = useI18n()
const foldLabel = computed(() => t('workItem.columnFold.fold', { state: name.value }))

/** Tiles drawn at first, and added each time the end of them comes near. */
const PAGE = 30

const parts = computed(() => splitWork(props.items))
const waitingHint = computed(() => {
  const count = parts.value.waiting.length
  return count ? t('workItem.work.waitingBeside', { count }) : ''
})
/** The tiles the column can draw now: a folded part's are none of them. */
const tiles = computed(() =>
  props.waitingOpen ? [...parts.value.working, ...parts.value.waiting] : parts.value.working,
)
const dividedAt = computed(() =>
  parts.value.waiting.length ? parts.value.working.length : undefined,
)

const scroll = ref<HTMLElement | null>(null)
const end = ref<HTMLElement | null>(null)
const drawn = ref(PAGE)

watch(
  () => tiles.value.length,
  (count) => {
    drawn.value = Math.max(PAGE, Math.min(drawn.value, count))
  },
)

/** Draws the stack as far as this card, for a return that lands on it. */
function drawTo(reference: string) {
  const at = tiles.value.findIndex((item) => item.reference === reference)
  drawn.value = Math.max(drawn.value, at + 1)
}
const ahead = 600

function drawNearEnd() {
  const box = scroll.value
  if (!box || drawn.value >= tiles.value.length || !box.clientHeight) return
  if (box.scrollHeight - box.scrollTop - box.clientHeight <= ahead) drawn.value += PAGE
}

useIntersectionObserver(
  end,
  ([entry]) => {
    if (entry?.isIntersecting) drawNearEnd()
  },
  { root: scroll, rootMargin: `0px 0px ${ahead}px 0px` },
)
defineExpose({ drawTo })
</script>

<template>
  <section
    class="work-item-column"
    :class="{ moving: props.moving }"
    :data-column-track="props.state.state_id"
    :data-drop-group="WORK_ITEMS"
    :data-state="props.state.key"
    :data-category="props.state.category"
  >
    <header class="column-head">
      <ColumnTotal
        class="column-title"
        :count="parts.working.length"
        :hint="waitingHint"
        :unplaced="props.unplaced"
      >
        <h2 class="column-name">
          <SemanticState
            aria-hidden="true"
            dimension="work-item-state"
            :state="props.state.category"
            :label="name"
          />
          <span class="visually-hidden">{{ name }}</span>
        </h2>
      </ColumnTotal>
      <VButton
        v-tooltip.name="foldLabel"
        class="column-fold-button"
        variant="ghost"
        size="inline"
        aria-expanded="true"
        :aria-label="foldLabel"
        :data-column-fold="props.state.state_id"
        icon
        reach
        @click="emit('fold')"
      >
        <VIcon
          class="column-fold-sign"
          name="chevron-left"
          :size="16"
        />
      </VButton>
    </header>
    <div
      ref="scroll"
      class="column-scroll"
      data-column-scroll
      @scroll.passive="drawNearEnd"
    >
      <WorkItemStack
        class="column-stack"
        :group="WORK_ITEMS"
        :state="props.state"
        :items="tiles"
        :divided-at="dividedAt"
        :selected-id="props.selectedId"
        :limit="drawn"
        :waiting="props.waiting"
        :live="props.live ?? {}"
        :filter="props.filter"
        :hint-id="props.hintId"
        :writable="props.writable"
        @dragging="emit('dragging', $event)"
        @filter="emit('filter', $event)"
        @open="emit('open', $event)"
        @place="(move, landing) => emit('place', move, landing)"
      >
        <template #divider="{ walk }">
          <WorkItemWaitingFold
            :waiting="parts.waiting"
            :open="props.waitingOpen"
            :nobody="!props.filtered && !parts.working.length"
            @keydown="walk"
            @toggle="emit('waiting')"
          />
        </template>
      </WorkItemStack>
      <div
        v-if="drawn < tiles.length"
        ref="end"
        class="column-end"
        aria-hidden="true"
      />
      <DataEmptyState
        v-if="!props.items.length"
        class="column-empty"
        :title="props.emptyLabel"
        compact
      />
    </div>
  </section>
</template>

<style scoped>
/* A ground the sheets lie on, separated by a tonal step and a radius rather
   than by an outline. The end inset is the start inset less the scrollbar the
   stack keeps a gutter for, whether the lane scrolls or not. The bar is drawn 2px
   inside its strip, so its thumb stands 4px from the lane's edge, and the stack
   keeps the same 4px between its sheets and the thumb. */
.work-item-column {
  --space-stack: var(--space-3);

  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  min-height: 0;
  padding: var(--space-2) calc(var(--space-3) - var(--size-scrollbar)) var(--space-2) var(--space-3);
  background: var(--color-surface);
  overflow: hidden;
  border-radius: var(--radius-card);
  scroll-snap-align: start;

  /* A forced palette clears the ground, and with it where one state ends and the next begins. */
  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }

  /* The count belongs beside the state's name, not at the far edge of the
     column: six numbers pushed right form a column of their own that means
     nothing read alone. */
  .column-head {
    display: flex;
    flex: 0 0 auto;
    gap: var(--space-2);
    align-items: center;
    padding: 0 0 var(--space-2);

    /* To the lane's own edge, over the scrollbar's strip. */
    margin-inline-end: calc(var(--size-scrollbar) - var(--space-3));
  }

  .column-name {
    display: flex;
    min-width: 0;
    margin: 0;
  }

  /* The sign stands over the thumb of the lane's scrollbar, the two on one middle 7px from
     the lane's edge. So close to the edge a press's ground would be cut by it, and the press
     answers with the sign's ink alone, as a folded lane's strip does; its box and what a finger
     presses reach in from the edge. The sign's own box is wider than its ink and passes the
     lane's edge by a pixel. */
  .column-fold-button {
    flex-shrink: 0;
    justify-content: flex-end;
    margin-inline-start: auto;

    &:hover:not(:disabled) {
      --color-button-fill-hover: transparent;
    }

    &:focus-visible {
      outline-offset: calc(-1 * var(--size-focus-ring));
    }

    &::before {
      inset-inline: min(0px, 100% - var(--size-control-target)) 0;
    }
  }

  .column-fold-sign {
    margin-inline-end: calc(-1 * var(--space-hair));
  }

  &.moving {
    /* The button already has focus at strip width. Keep it inside the moving
       edge while the heading's words fit into the rest of the track. */
    .column-head {
      position: relative;
      min-block-size: calc(var(--size-control-inline) + var(--space-2));
      padding-inline-end: min(100%, var(--size-control-inline) + var(--space-2));
    }

    .column-title {
      overflow: clip;
    }

    /* Over the last of the way the sign moves from over the scrollbar to the middle of the
       strip, where the folded lane draws its own. */
    .column-fold-button {
      position: absolute;
      inset-block-start: 0;
      inset-inline-end: max(0px, 13px - (var(--board-fold-width) - 40px) / 4);
    }
  }
}

/* A tile brought into view stops short of the edge by more than its focus ring
   reaches (2px out, 2px wide), so the moved tile's ring is seen whole at the
   top and at the bottom; flush with the edge, only one side of it was. */
.column-scroll {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 72px;
  padding: var(--space-1) var(--space-half) var(--space-1) 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scroll-padding-block: var(--space-2);

  .moving & {
    /* Keep tile text at its final measure while the column clips the reveal. */
    min-inline-size: calc(var(--column-width) - 2 * var(--space-3) + var(--size-scrollbar));
  }
}

/* The stack fills the column, so a tile dropped anywhere below the last one
   lands last rather than nowhere; the empty note lies over that floor. */
.column-stack {
  flex: 1 0 auto;
}

.column-end {
  flex: 0 0 1px;
}

.column-empty {
  position: absolute;
  inset: var(--space-1) 0 auto;
  pointer-events: none;
}
</style>
