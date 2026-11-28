<script setup lang="ts">
import { Background } from '@vue-flow/background'
import { PanOnScrollMode, VueFlow } from '@vue-flow/core'
import type { Edge as FlowEdge, Node as FlowNode } from '@vue-flow/core'

/**
 * The flow itself: Vue Flow, held to a field that is read and never edited, and
 * the look of what the library renders round the field's own drawings.
 *
 * Every node is placed by the layout and nothing here moves one: not dragged,
 * connected, selected or focused by Vue Flow, since the card and the frame's
 * header hold the controls. What each node draws comes in through the slots, so
 * the host decides what a card or a frame says and this file how the flow holds
 * them: frames under the lines, cards over them.
 *
 * Nothing on the field moves at rest, so there is nothing to stop: an animation anywhere
 * on it repaints or re-layers the whole field on every frame. A line live work runs along
 * says so by its stroke, held wider in the hue of work under way.
 *
 * A line's stroke is declared here, on the line Vue Flow renders, as `--graph-line-*`
 * properties that the line's own paths read (`GraphEdge`), and so is a context line's
 * dash, which far out is no dash at all.
 */
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import { GRAPH_FIELD_FLOOR } from '@/widgets/work-item-graph/utils/graphCamera.ts'
import { GRAPH_FLOW_ID, PRESS_SLOP } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { GRAPH_ZOOM_MAX, GRAPH_ZOOM_MIN } from '@/widgets/work-item-graph/utils/graphLayout.ts'

const { minZoom = GRAPH_ZOOM_MIN, far = false } = defineProps<{
  edges: FlowEdge[]
  nodes: FlowNode[]
  /** The camera has framed the field, so its drawing may show. */
  settled: boolean
  /** The camera stands far out, where a context line's dash would be under a pixel. */
  far?: boolean
  /** The farthest out the camera goes, for the field as it is drawn now. */
  minZoom?: number
}>()

const emit = defineEmits<{
  'init': []
  'node-click': [id: string]
}>()
</script>

<template>
  <VueFlow
    :id="GRAPH_FLOW_ID"
    class="graph-flow"
    zoom-activation-key-code="Control"
    no-pan-class-name="nopan"
    no-wheel-class-name="nowheel"
    :style="{ '--graph-field-floor': `${GRAPH_FIELD_FLOOR}px` }"
    :class="{ settled, far }"
    :nodes="nodes"
    :edges="edges"
    :nodes-draggable="false"
    :nodes-connectable="false"
    :nodes-focusable="false"
    :disable-keyboard-a11y="true"
    :elements-selectable="false"
    :select-nodes-on-drag="false"
    :selection-key-code="false"
    :pan-on-drag="true"
    :pan-on-scroll="false"
    :pan-on-scroll-mode="PanOnScrollMode.Free"
    :zoom-on-scroll="true"
    :zoom-on-pinch="true"
    :zoom-on-double-click="false"
    :prevent-scrolling="true"
    :min-zoom="minZoom"
    :max-zoom="GRAPH_ZOOM_MAX"
    :pane-click-distance="PRESS_SLOP"
    :apply-default="false"
    @init="emit('init')"
    @node-click="({ node }) => emit('node-click', node.id)"
  >
    <template #edge-routed="{ id, data, markerEnd }">
      <slot
        :id="id"
        name="edge"
        :data="data"
        :marker-end="markerEnd"
      />
    </template>
    <template #node-card="{ data }">
      <slot
        name="card"
        :data="data"
      />
    </template>
    <template #node-frame="{ data }">
      <slot
        name="frame"
        :data="data"
      />
    </template>
    <Background
      variant="dots"
      color="var(--color-rule)"
      :gap="24"
      :size="1"
    />
  </VueFlow>
</template>

<style scoped>
.graph-flow {
  /* The field's floor, written over from `GRAPH_FIELD_FLOOR` by the template. */
  --graph-field-floor: 0px;

  /* A context line's dash and the gap after it, in the field's units, and how much of its
     stroke it draws. */
  --graph-line-dash: 4 4;
  --graph-line-dash-strength: 1;

  /* Whether the workspace is phone-wide, read by the camera (`graphZoomFloor.ts`): there it
     goes no further out than the cards read. */
  --graph-phone-wide: 0;

  /* As tall as the row the canvas leaves it between its strips (`GraphView`), and never
     shorter than its floor (`GRAPH_FIELD_FLOOR`): the row grows to the floor and the section
     scrolls, so the floor cannot run the field over the camera's strip, as a 360px floor the
     row did not hold once did.

     The floor stays a finger's target shorter than the section's own height (`100cqh`, the
     section a size container): wherever the section is scrolled, the bands left in sight
     above and below the field show that target between them, the larger at least half of
     it to scroll by. A floor as tall as the section's view left a scroll position where the
     field filled it, and a finger there could only move the camera. */
  width: 100%;
  height: 100%;
  min-height: max(0px, min(var(--graph-field-floor), 100cqh - var(--size-control-target)));
  background: var(--color-surface-recess);
  overflow: hidden;

  /* A finger on the field moves the camera, never the section that scrolls round it in a
     short window. Vue Flow's zoom cancels each move it pans with; saying so here as well
     tells the browser before any script runs, so a busy frame cannot start a scroll. */
  touch-action: none;

  /* A drag here pans, so it runs no text selection and none of the hit tests that costs. */
  user-select: none;

  /* The field and its dots are drawn immediately; only the nodes wait for the
     camera, so opening the graph shows an empty field settling into a graph
     rather than a flash of oversized cards. */
  :deep(.vue-flow__transformationpane) {
    opacity: 0;
    transition: opacity var(--duration-surface) var(--ease-out);
  }

  &.settled :deep(.vue-flow__transformationpane) {
    opacity: 1;
  }

  /* Far out a context line's dash would be under a pixel, so its dashes add up on the
     screen to a whole line at half its strength: drawn so, it looks the same and costs
     the browser none of the dashes it would draw at every frame the camera moves. */
  &.far {
    --graph-line-dash: none;
    --graph-line-dash-strength: 0.5;
  }
}

:deep(.vue-flow__background pattern circle) {
  fill: color-mix(in srgb, var(--color-rule) 70%, transparent);
}

/* Vue Flow draws its own box around a node; the card or the frame inside is
   the whole drawing, so the box gets out of its way. */
:deep(.vue-flow__node.graph-node) {
  border: 0;
  background: transparent;
  overflow: visible;
  border-radius: var(--radius-status);
}

/* A frame is ground the cards in it stand on, and its lines run over it. Its box
   takes the pointer, as Vue Flow writes on every node of a field that listens to
   them: a press there starts the same pan the field's does, and what it means
   besides is the frame's own to say. */
:deep(.vue-flow__node.graph-frame-node) {
  border: 0;
  background: transparent;
}

/* A drag that began on a frame says it is a drag, whatever that frame's ground says at rest. */
:deep(.vue-flow__pane.dragging .graph-frame-node > *) {
  cursor: grabbing;
}

/* A line's hue and width change at once: a read can make it live or stop it
   being live, and a background update is never animated. Only its fading back
   while the pointer or the keyboard lights another lineage is eased, which the
   reader's own hand starts. */
:deep(.vue-flow__edge.graph-edge) {
  --graph-line-stroke: var(--color-graph-line);
  --graph-line-width: 1.6;

  transition: opacity var(--duration-quick) var(--ease-out);
}

/* Only a block is a hard dependency. Everything else the model can link —
   a discovery, a duplicate, a loose relation — is context, and reads as a
   dashed quieter line rather than as structure. */
:deep(.vue-flow__edge.graph-edge:not(.blocks)) {
  --graph-line-stroke: var(--color-graph-line-muted);
}

:deep(.vue-flow__edge.graph-edge.lit) {
  --graph-line-stroke: var(--color-action-primary);
  --graph-line-width: 1.9;
}

/* A line live work runs along keeps its stroke — solid for a block, dashed for
   context — and says «work is going on» by the hue and the width alone,
   lit or not. */
:deep(.vue-flow__edge.graph-edge.live) {
  --graph-line-stroke: var(--color-info);
  --graph-line-width: 3;
}

/* The path Vue Flow draws: a block's stroke, and under a context line's dashes the
   route that holds its arrow and draws no stroke of its own (`GraphEdge`). */
:deep(.vue-flow__edge.graph-edge .vue-flow__edge-path) {
  fill: none;
  stroke: var(--graph-line-stroke);
  stroke-width: var(--graph-line-width);
}

:deep(.vue-flow__edge.graph-edge.recessed) {
  opacity: 0.16;
}

/* The width at which the bar becomes one row and the controls give up their air. */
@container workspace (width <= 586px) {
  .graph-flow {
    --graph-phone-wide: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .graph-flow :deep(.vue-flow__transformationpane),
  :deep(.vue-flow__edge.graph-edge) {
    transition: none;
  }
}

/* In a forced palette a live line takes the colour the palette keeps for what is
   picked out, a colour of the palette's own, and keeps its width. */
@media (forced-colors: active) {
  :deep(.vue-flow__edge.graph-edge.live) {
    --graph-line-stroke: Highlight;

    forced-color-adjust: none;
  }
}
</style>
