<script setup lang="ts">
/**
 * The field's camera controls, in the strip under it.
 *
 * They stand outside the flow, so no node is ever drawn under them, whatever
 * the camera does. That is also why they are not Vue Flow's `Controls` panel:
 * the panel finds the camera through the flow it is rendered in, and these are
 * rendered beside it, so they name the field's camera by its id. Each button is
 * still Vue Flow's own camera button, and the zoom steps stop where the field's
 * zoom does, as the panel's would. «Fit whole graph» says only that it was pressed:
 * the field's camera knows the whole view, which is also that limit.
 *
 * On a phone-wide field that view goes no further out than the cards read: where that
 * floor is the limit (`floored`), the fit shows the drawing's beginning, «Zoom out» turns off there as at any limit, and
 * «Fit whole graph» stays pressable. The nearby message explains what the fit can show
 * and describes the control. A readable destination is available here and in the overview.
 *
 * The zoom glyphs carry accessible names; camera destinations have visible labels.
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { ControlButton } from '@vue-flow/controls'
import { useVueFlow } from '@vue-flow/core'

import { GRAPH_FLOW_ID } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ overview: boolean; partial: boolean }>()
const emit = defineEmits<{ 'fit': []; 'read-node': [] }>()
const { t } = useI18n()
const { maxZoom, minZoom, viewport, zoomIn, zoomOut } = useVueFlow({
  id: GRAPH_FLOW_ID,
})
const atMax = computed(() => viewport.value.zoom >= maxZoom.value)
const atMin = computed(() => viewport.value.zoom <= minZoom.value)
const descriptionId = useId()
const fitDescription = computed(() => {
  if (props.partial) return t('graph.zoomFloor')
  return props.overview ? t('graph.zoomOverview') : ''
})
const fitDescriptionId = computed(() => (fitDescription.value ? descriptionId : undefined))
</script>

<template>
  <div class="graph-camera-strip">
    <div class="graph-controls">
      <ControlButton
        class="control-button"
        :disabled="atMax"
        @click="zoomIn()"
      >
        <span
          class="control-glyph"
          aria-hidden="true"
          >+</span
        >
        <span class="visually-hidden">{{ t('graph.zoomIn') }}</span>
      </ControlButton>
      <ControlButton
        class="control-button"
        :disabled="atMin"
        @click="zoomOut()"
      >
        <span
          class="control-glyph"
          aria-hidden="true"
          >−</span
        >
        <span class="visually-hidden">{{ t('graph.zoomOut') }}</span>
      </ControlButton>
      <ControlButton
        class="control-button control-action"
        :aria-describedby="fitDescriptionId"
        @click="emit('fit')"
      >
        {{ t('graph.zoomReset') }}
      </ControlButton>
    </div>
    <div
      v-if="fitDescription"
      class="graph-fit-feedback"
    >
      <span
        :id="descriptionId"
        role="status"
        >{{ fitDescription }}</span
      >
      <VButton
        size="compact"
        variant="ghost"
        @click="emit('read-node')"
        >{{ t('graph.readNode') }}</VButton
      >
    </div>
  </div>
</template>

<style scoped>
.control-glyph {
  display: block;
  color: var(--color-text);
  font: 600 var(--font-size-emphasis)/var(--line-height-flat) var(--font-family-interface);
}

.graph-controls {
  display: flex;
  flex-flow: row wrap;
  justify-self: start;
  max-width: calc(100% - var(--space-6));
  margin: var(--space-2) var(--space-3) var(--space-3);
  border: 1px solid var(--color-rule);
  overflow: hidden;
  border-radius: var(--radius-status);
}

.graph-camera-strip,
.graph-fit-feedback {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}

.graph-fit-feedback {
  flex: 1 1 20rem;
  gap: var(--space-1);
  padding: 0 var(--space-3) var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.control-button {
  box-sizing: border-box;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-right: 1px solid var(--color-rule);
  color: var(--color-text-muted);
  background: var(--color-surface-sheet);

  &:last-child {
    border-right: 0;
  }

  /* One step above the sheet the buttons rest on: `--color-surface-muted` is the
     sheet's own tone, so a hover written with it drew nothing — and the keyboard's
     focus, which had its ring taken away for that fill, drew nothing either. */
  &:hover:not(:disabled) {
    color: var(--color-text);
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    color: var(--color-text);
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: -2px;
  }

  &:disabled {
    opacity: 0.35;
    cursor: default;
  }
}

.control-action {
  width: auto;
  padding: 0 var(--space-3);
  font: var(--font-chip);
}

/* A phone-wide field is about three hundred pixels: the four controls keep one
   row there by giving up some of the air round them, the glyph buttons a
   little width, and the labelled ones some of their inner air. */
@container workspace (width <= 586px) {
  .graph-controls {
    max-width: calc(100% - var(--space-2));
    margin: var(--space-1) var(--space-1) var(--space-2);
  }

  .control-button {
    width: 30px;
  }

  .control-action {
    width: auto;
    padding: 0 var(--space-2);
  }
}
</style>
