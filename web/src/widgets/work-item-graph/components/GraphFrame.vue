<script setup lang="ts">
/**
 * A goal on the graph, as the frame round its work: or folded, its header
 * alone (`GraphFrameHead`), at the height the layout gave it.
 *
 * The frame is ground a step above the field and its cards a step above it, so
 * it is told by tone and draws no line. A folded frame says what it hides, in
 * words and as the sheets of a stack under it, counted from what can be revealed
 * in this view, at every zoom: «90 open inside», «90 inside» in the overview, and «+90»
 * where a word could no longer be read.
 *
 * Far out a header is a few pixels and the frame round it is what the hand finds, so
 * the ground of an open frame with a goal opens that goal too. It is a shortcut for
 * the pointer alone: the header's button is the same action for the keyboard, so no
 * new stop stands here, and a drag from the ground moves the field and opens nothing. A
 * finger's tap the browser moves from the ground to a card nearby is given back to the
 * ground (`useGraphGroundTap`).
 *
 * The work under no goal is a frame too, with no goal to open. A frame inside
 * a frame is a well cut into it, a step below. Zoomed out past reading, the
 * header keeps the goal's reference and its edge, grown with the field.
 *
 * `data-fold` says what is seen of the work under it, at every zoom, the overview included, where
 * no chevron says it: `open`, its work drawn under the header; `folded`, the header alone, with
 * its work a press away; `bare`, the header alone, with nothing to unfold.
 */
import { computed } from 'vue'

import { Handle, Position } from '@vue-flow/core'

import GraphFrameHead from '@/widgets/work-item-graph/components/GraphFrameHead.vue'
import { NO_PARENT_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { PlacedFrame } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

const {
  frame,
  far = false,
  marked = false,
  overview = false,
  root = false,
  tabStop = null,
  working = 0,
} = defineProps<{
  frame: PlacedFrame
  /** Further still: the overview's words could not be read, so a header says less, larger. */
  far?: boolean
  /** It is the branch the card chose, or holds it folded: edged in the selection accent. */
  marked?: boolean
  /** The field is zoomed out past reading: the header is the reference and the edge. */
  overview?: boolean
  /** Its goal is the root of the chain the field is narrowed to: the outer frame, marked so. */
  root?: boolean
  /** The walk target that takes Tab, when it is one of this frame's. */
  tabStop?: string | null
  /**
   * How many items under it, nested frames' included, an agent is working on
   * now: for a folded frame the one sign of the work moving inside it.
   */
  working?: number
}>()
const emit = defineEmits<{
  blur: [target: string]
  focus: [target: string]
  open: [reference: string]
  toggle: [id: string]
}>()

/** The goal to open; the work under no goal has none. */
const goal = computed(() => (frame.id === NO_PARENT_FRAME ? null : frame.goal))
/** A frame inside a frame is a well cut into the one it stands in. */
const nested = computed(() => frame.parentId !== null)
/** What a reader sees of its work: the `data-fold` the script's head documents. */
const fold = computed(() => {
  if (!frame.folded) return 'open'
  return frame.foldable ? 'folded' : 'bare'
})
/** Far out, the ground of an open frame opens its goal. A folded frame is all header. */
const groundOpens = computed(() => far && !frame.folded && Boolean(goal.value))

function onGround() {
  if (groundOpens.value && goal.value) emit('open', goal.value.reference)
}
</script>

<template>
  <!-- The header's button is this same action for the keyboard. -->
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, vuejs-accessibility/no-static-element-interactions -->
  <section
    class="graph-frame"
    :class="{
      far,
      'folded': frame.folded,
      'ground-opens': groundOpens,
      'holding': frame.folded && frame.foldable,
      marked,
      nested,
      overview,
    }"
    :data-frame="frame.id"
    :data-fold="fold"
    @click.self="onGround"
  >
    <Handle
      id="target"
      class="graph-frame-handle"
      type="target"
      :position="Position.Left"
      :connectable="false"
    />
    <Handle
      id="source"
      class="graph-frame-handle"
      type="source"
      :position="Position.Right"
      :connectable="false"
    />
    <GraphFrameHead
      :frame="frame"
      :far="far"
      :height="frame.header"
      :overview="overview"
      :root="root"
      :tab-stop="tabStop"
      :working="working"
      @blur="(target) => emit('blur', target)"
      @focus="(target) => emit('focus', target)"
      @open="(reference) => emit('open', reference)"
      @toggle="(id) => emit('toggle', id)"
    />
  </section>
</template>

<style scoped>
.graph-frame-handle {
  opacity: 0;
  pointer-events: none;
}

/* One step above the field, as the board's lane is; a frame inside a frame is
   a well, one step below the frame it is cut into. The cards stand a step
   above either. A press on the frame pans the field, as one behind it would. */
.graph-frame {
  position: relative;
  width: 100%;
  height: 100%;
  background: var(--color-surface);
  border-radius: var(--radius-card);

  &.nested {
    background: var(--color-surface-recess);
  }

  &.ground-opens {
    cursor: var(--graph-press-cursor, pointer);

    &:hover {
      background: var(--color-surface-hover);
    }
  }

  /* Folded over work: the sheets of a stack under it, a shape and no hue, inside
     the air the layout leaves below every frame. */
  &.holding {
    box-shadow:
      0 6px 0 -2px var(--color-surface-hover),
      0 12px 0 -4px var(--color-surface-recess);
  }

  &.holding.overview {
    box-shadow:
      0 16px 0 -4px var(--color-surface-hover),
      0 32px 0 -8px var(--color-surface-recess);
  }

  /* The branch the card chose, as its cards are marked: an edge in the selection
     accent, just outside the frame, where neither its header's ground nor its
     progress line covers it; the air round every frame is wider than the ring. */
  &.marked {
    outline: 1px solid var(--color-accent);
    outline-offset: 2px;
  }
}

/* A forced palette clears the ground, so the frame is outlined instead. */
@media (forced-colors: active) {
  .graph-frame {
    outline: 1px solid CanvasText;
  }
}
</style>
