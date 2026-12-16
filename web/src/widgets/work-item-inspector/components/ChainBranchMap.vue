<script setup lang="ts">
/**
 * The chain as a branch map: one lane per origin of work, every member one
 * unit along it, and each lane branching off the lane it was discovered from.
 *
 * Read left to right, a lane is finished work, then what is under way, then
 * its grey tail of what is ahead, so its length is its volume. The drawing is
 * one SVG of a handful of paths per lane however many members it has; what the
 * pointer is over is worked out from its x position rather than from a listener
 * per member, and the keyboard reaches the same tasks through one focusable
 * element per lane.
 *
 * Colour is never the only signal: the legend names every state the lanes
 * draw, each lane's counts are text, and the task under the pointer or the
 * keyboard cursor is named in full.
 */
import { computed, onMounted, ref, useId, useTemplateRef } from 'vue'

import { useElementSize, useResizeObserver } from '@vueuse/core'

import ChainBranchKey from '@/widgets/work-item-inspector/components/ChainBranchKey.vue'
import ChainBranchTip from '@/widgets/work-item-inspector/components/ChainBranchTip.vue'
import {
  drawBranches,
  markAt,
  tipAt,
} from '@/widgets/work-item-inspector/utils/chainBranchDrawing.ts'
import type { LaneDrawing } from '@/widgets/work-item-inspector/utils/chainBranchDrawing.ts'
import type { Box } from '@/widgets/work-item-inspector/utils/chainBranchHead.ts'
import { layoutBranches } from '@/widgets/work-item-inspector/utils/chainBranchLayout.ts'
import type { GroupLabels } from '@/widgets/work-item-inspector/utils/chainSummary.ts'
import { useBranchCursor } from '@/widgets/work-item-inspector/utils/useBranchCursor.ts'
import { useBranchText } from '@/widgets/work-item-inspector/utils/useBranchText.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { statePresentation } from '@/shared/lib/uiSystem.ts'
import { useFontRevision } from '@/shared/lib/useFontRevision.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  chain: WorkItemChain
  /** The lane the member list is narrowed to, by key, or null for every lane. */
  filter: string | null
  /** The section's word for each group, which the legend and the lane names say too. */
  labels: GroupLabels
}>()

const emit = defineEmits<{
  lane: [key: string]
  open: [reference: string]
}>()

const { describe, laneCounts, laneLabel, laneName, laneTexts, legend, position, summary, t } =
  useBranchText((group) => props.labels[group].text)

const canvas = ref<HTMLElement | null>(null)
const measured = ref(0)
useResizeObserver(canvas, (entries) => {
  measured.value = entries[0]?.contentRect.width ?? 0
})
// Before the first paint. An observer answers only after a first layout, and that layout
// held the guess's height, so a place restored to it landed off by the difference.
onMounted(() => {
  measured.value = canvas.value?.clientWidth ?? 0
})
/**
 * Until the element has been measured — and in a test DOM, which never measures —
 * a phone's width. A drawing laid out at that guess is never shown: the canvas
 * stays hidden until it has a width of its own, so the map cannot paint at one
 * width and then jump to another.
 */
const FALLBACK_WIDTH = 342
const width = computed(() => (measured.value > 0 ? measured.value : FALLBACK_WIDTH))
const guessed = computed(() => measured.value <= 0)

const layout = computed(() => layoutBranches(props.chain))
const keys = computed(() => legend(layout.value.lanes))
const fonts = useFontRevision()
const drawing = computed(() => {
  void fonts.value
  return drawBranches(layout.value, width.value, laneTexts)
})
/** A lane's label narrows the list to it, which takes another lane to choose it over. */
const choosable = computed(() => drawing.value.lanes.length > 1)

const { announcement, cursorOf, enter, exit, leave, move, openAt, point, roomAbove, shown } =
  useBranchCursor({
    canvas,
    describe,
    drawing,
    open: (reference) => emit('open', reference),
  })

/** The lane the member list is narrowed to says so: it is the current one. */
const isFiltered = (lane: LaneDrawing) => props.filter === lane.lane.key

/**
 * While the list is narrowed to one lane, every other lane steps back, so the
 * map shows which lane the list below is and the label is not the only mark.
 */
const recedes = (lane: LaneDrawing) => props.filter !== null && !isFiltered(lane)

const currentOf = (lane: LaneDrawing) => (isFiltered(lane) ? 'true' : undefined)

const positionOf = (lane: LaneDrawing) => position(cursorOf(lane.lane), lane.lane.members.length)

const caption = computed(() => summary(layout.value.lanes, layout.value.total))

/** A length of the drawing as a style value; an absent one sets nothing. */
function px(value: number | undefined): string | undefined {
  return value === undefined ? undefined : `${value}px`
}

/** A box of the drawing as a style, in the logical properties the map is laid out by. */
function place(box: Box) {
  return {
    insetBlockStart: px(box.top),
    insetBlockEnd: px(box.bottom),
    insetInlineStart: px(box.left),
    insetInlineEnd: px(box.right),
    width: px(box.width),
    height: px(box.height),
    minWidth: px(box.minWidth),
    maxWidth: px(box.maxWidth),
  }
}

/** The mark over the task being looked at, and its readout over the lane. */
const TIP_WIDTH = 280
/**
 * The readout's size as drawn, whose height decides whether it fits above a lane. Read again as
 * it changes, after layout and before the frame is painted, so a title of several lines is placed
 * by its own height on the frame it first shows in.
 */
const tipBox = useElementSize(useTemplateRef('readout'), undefined, { box: 'border-box' })
const mark = computed(() => {
  const current = shown.value
  return current && { ...markAt(current.lane, current.index), group: current.group }
})
const tipStyle = computed(() => {
  const current = shown.value
  if (!current) return {}
  const tip = { height: tipBox.height.value, room: roomAbove(current.lane), width: TIP_WIDTH }
  return place(tipAt(current.lane, current.index, drawing.value, tip))
})

const hintId = useId()
function countId(lane: LaneDrawing): string {
  return `${hintId}-count-${drawing.value.lanes.indexOf(lane)}`
}
</script>

<template>
  <figure class="branch-map">
    <figcaption class="visually-hidden">{{ caption }}</figcaption>
    <!-- A key tells states apart: one state is named, with its count, by the list's heading. -->
    <ChainBranchKey
      v-if="keys.length > 1"
      :entries="keys"
    />
    <div
      ref="canvas"
      class="branch-map-canvas"
      :class="{ guessed }"
      :style="{ height: `${drawing.height}px` }"
    >
      <svg
        class="branch-map-svg"
        aria-hidden="true"
        focusable="false"
        :width="drawing.width"
        :height="drawing.height"
        :viewBox="`0 0 ${drawing.width} ${drawing.height}`"
      >
        <g
          v-for="lane in drawing.lanes"
          :key="lane.lane.key"
          class="branch-map-drawn"
          :class="{ receded: recedes(lane) }"
        >
          <path
            v-if="lane.stem"
            class="branch-map-stem"
            :d="lane.stem"
          />
          <path
            v-for="path in lane.paths"
            :key="path.group"
            class="branch-map-run"
            :d="path.d"
            :data-tone="statePresentation('work-item-chain-group', path.group).tone"
          />
          <path
            v-for="path in lane.raised"
            :key="`raised-${path.group}`"
            class="branch-map-run raised"
            :d="path.d"
            :data-tone="statePresentation('work-item-chain-group', path.group).tone"
          />
          <path
            v-for="path in lane.dots"
            :key="`dot-${path.group}`"
            class="branch-map-dot"
            :d="path.d"
            :data-tone="statePresentation('work-item-chain-group', path.group).tone"
          />
        </g>
        <rect
          v-if="mark"
          class="branch-map-mark"
          rx="2"
          :x="mark.x"
          :y="mark.y"
          :width="mark.width"
          :height="mark.height"
          :data-tone="statePresentation('work-item-chain-group', mark.group).tone"
        />
      </svg>

      <template
        v-for="lane in drawing.lanes"
        :key="lane.lane.key"
      >
        <div
          class="branch-map-head"
          :class="{ before: lane.before, stacked: lane.stacked, receded: recedes(lane) }"
          :style="place(lane.head)"
        >
          <span
            v-if="!choosable"
            class="branch-map-label"
            >{{ laneName(lane.lane) }}</span
          >
          <button
            v-else
            v-tooltip.detail="lane.lane.title"
            class="branch-map-label chooses"
            type="button"
            :class="{ selected: isFiltered(lane) }"
            :aria-current="currentOf(lane)"
            :aria-label="t('workItem.chain.map.filterLane', { name: laneName(lane.lane) })"
            :aria-describedby="countId(lane)"
            @click="emit('lane', lane.lane.key)"
          >
            {{ laneName(lane.lane) }}
          </button>
          <span
            :id="countId(lane)"
            v-tooltip.clipped="laneCounts(lane.lane)"
            class="branch-map-count one-line"
            >{{ laneCounts(lane.lane) }}</span
          >
        </div>
        <div
          class="branch-map-lane"
          role="slider"
          tabindex="0"
          aria-orientation="horizontal"
          aria-valuemin="1"
          :aria-valuemax="lane.lane.members.length"
          :aria-valuenow="cursorOf(lane.lane) + 1"
          :aria-valuetext="positionOf(lane)"
          :aria-label="laneLabel(lane.lane)"
          :aria-describedby="hintId"
          :style="place(lane.band)"
          @pointermove="point(lane, $event)"
          @pointerleave="leave"
          @click="openAt(lane, $event)"
          @keydown="move(lane, $event)"
          @focus="enter(lane)"
          @blur="exit(lane)"
        />
        <span
          v-for="label in lane.labels"
          :key="label.reference"
          class="branch-map-reference"
          aria-hidden="true"
          :class="{ receded: recedes(lane) }"
          :style="place(label.box)"
          >{{ label.reference }}</span
        >
      </template>

      <ChainBranchTip
        v-if="shown"
        ref="readout"
        :style="tipStyle"
        :group="shown.group"
        :member="shown.member"
        :position="shown.index + 1"
        :total="shown.lane.lane.members.length"
      />
    </div>
    <p
      :id="hintId"
      class="visually-hidden"
    >
      {{ t('workItem.chain.map.hint') }}
    </p>
    <p
      class="branch-map-announcement visually-hidden"
      aria-live="polite"
    >
      {{ announcement }}
    </p>
  </figure>
</template>

<style scoped>
.branch-map {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
}

.branch-map-canvas {
  position: relative;
  min-width: 0;

  &.guessed {
    visibility: hidden;
  }
}

.branch-map-svg {
  position: absolute;
  inset: 0;
  display: block;
  overflow: visible;
  pointer-events: none;
}

.branch-map-stem {
  fill: none;
  stroke: var(--color-graph-line-muted);
  stroke-linecap: round;
  stroke-width: 2;
}

/* The lanes the narrowed list does not hold, stepped back behind the one it
   does: their drawing fades, and their words take the quiet tone, which a
   reader can still read and choose. */
.branch-map-drawn.receded {
  opacity: 0.3;
}

.branch-map-reference.receded,
.receded .branch-map-label,
.receded .branch-map-count {
  color: var(--color-text-tertiary);
}

/* Each state's colour, named once for every mark that draws it: the neutral
   grey of work ahead unless a tone says otherwise. That grey is the legend's
   neutral key, and lighter than the stems, so the stretch ahead reads as part
   of a lane and not as one more connector on the ground. */
.branch-map-run,
.branch-map-dot,
.branch-map-mark {
  --lane-tone: var(--color-text-muted);

  &[data-tone='success'] {
    --lane-tone: var(--color-success);
  }

  &[data-tone='info'] {
    --lane-tone: var(--color-info);
  }

  &[data-tone='warning'] {
    --lane-tone: var(--color-warning);
  }

  &[data-tone='danger'] {
    --lane-tone: var(--color-danger);
  }
}

/* A lane is a status edge: 3px in the colour of the state it carries. */
.branch-map-run {
  fill: none;
  stroke: var(--lane-tone);
  stroke-width: 3;

  /* Where a unit is a pixel or two, work under way or stuck would vanish at the
     line's weight; it stands out of the lane as a rounded mark instead. */
  &.raised {
    stroke-linecap: round;
    stroke-width: 7;
  }
}

.branch-map-dot,
.branch-map-mark {
  fill: var(--lane-tone);
}

/* The task being looked at stands out of its lane by a ring in the text tone,
   which reads against every state colour. */
.branch-map-mark {
  stroke: var(--color-text);
  stroke-width: 1.5;
}

.branch-map-head {
  position: absolute;
  display: flex;
  gap: var(--space-2);
  align-items: center;
  width: max-content;
  height: 24px;

  /* Two lines where one fits nowhere: the label, and its counts under it. */
  &.stacked {
    flex-direction: column;
    gap: 0;
    align-items: flex-start;
    height: auto;
  }

  /* A label line ending at its stem holds both lines against it. */
  &.stacked.before {
    align-items: flex-end;
  }
}

.branch-map-label {
  flex: 0 0 auto;
  padding: 0;
  border: 0;
  color: var(--color-text);
  font: var(--font-group-heading);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  background: none;

  &.chooses {
    min-block-size: 24px;
    cursor: pointer;

    &:hover,
    &:focus-visible,
    &.selected {
      text-decoration: underline;
      text-underline-offset: 3px;
    }

    &.selected {
      color: var(--color-accent);
    }

    &:focus-visible {
      border-radius: var(--radius-status);
      outline: var(--size-focus-ring) solid var(--color-focus-ring);
      outline-offset: 2px;
    }
  }
}

/* The counts stand at the lane's end when the lane is long enough to hold
   them, and follow the label when it is not. */
.branch-map-count {
  max-width: 100%;
  margin-inline-start: auto;
  color: var(--color-text-muted);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
}

.branch-map-lane {
  position: absolute;
  border-radius: var(--radius-status);
  cursor: pointer;

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: 1px;
  }
}

.branch-map-reference {
  position: absolute;
  color: var(--color-text-muted);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
  pointer-events: none;
}
</style>
