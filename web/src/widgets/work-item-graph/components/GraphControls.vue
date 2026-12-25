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
 * floor is the limit (`partial`), the fit shows the drawing's beginning, so the control is
 * named for it, «Go to graph start», and takes the camera back there after a pan; «Zoom out»
 * turns off there as at any limit. A readable destination is available here and in the overview.
 *
 * What the marks on the field mean opens from the «i» after them (`GraphLegend`, the `key` slot),
 * so a reader who knows them sees the field alone.
 *
 * What the field has to say of itself, that it is being laid out or what it could not read,
 * stands at the strip's end (the slot), so nothing said there moves the field.
 *
 * The zoom glyphs carry accessible names; camera destinations have visible labels.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { ControlButton } from '@vue-flow/controls'
import { useVueFlow } from '@vue-flow/core'

import InfoTip from '@/shared/ui/InfoTip.vue'
import VButton from '@/shared/ui/VButton.vue'

const { flowId, keyed, overview, partial } = defineProps<{
  flowId: string
  /** There is a mark on the field to explain. */
  keyed: boolean
  overview: boolean
  partial: boolean
}>()
const emit = defineEmits<{ 'fit': []; 'read-node': [] }>()
const { t } = useI18n()
const { maxZoom, minZoom, viewport, zoomIn, zoomOut } = useVueFlow(flowId)
const atMax = computed(() => viewport.value.zoom >= maxZoom.value)
const atMin = computed(() => viewport.value.zoom <= minZoom.value)
/** Where the framing control takes the camera: the whole drawing, or its beginning at the floor. */
const fitLabel = computed(() => t(partial ? 'graph.zoomStart' : 'graph.zoomReset'))
</script>

<template>
  <div class="graph-camera-strip">
    <div class="graph-camera-actions">
      <div
        class="graph-controls"
        role="group"
        :aria-label="t('graph.zoom')"
      >
        <ControlButton
          class="control-button"
          :aria-disabled="atMax"
          @click="!atMax && zoomIn()"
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
          :aria-disabled="atMin"
          @click="!atMin && zoomOut()"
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
          @click="emit('fit')"
        >
          {{ fitLabel }}
        </ControlButton>
      </div>
      <VButton
        v-if="partial || overview"
        size="compact"
        variant="ghost"
        @click="emit('read-node')"
        >{{ t('graph.readNode') }}</VButton
      >
      <InfoTip
        v-if="keyed"
        :label="t('graph.key')"
      >
        <slot name="key" />
      </InfoTip>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.control-glyph {
  display: block;
  color: var(--color-text);
  font: var(--font-heading);
}

.graph-controls {
  display: flex;
  flex-flow: row wrap;
  max-width: 100%;
  border: 1px solid var(--color-rule);
  overflow: hidden;
  border-radius: var(--radius-status);
}

.graph-camera-strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  align-items: center;
  padding: var(--space-2) var(--space-3) var(--space-3);
}

.graph-camera-actions {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--space-2);
  align-items: center;
  max-width: 100%;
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
  &:hover:not([aria-disabled='true']) {
    color: var(--color-text);
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    color: var(--color-text);
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));
  }

  &[aria-disabled='true'] {
    opacity: 0.35;
    cursor: default;
  }
}

.control-action {
  width: auto;
  padding: 0 var(--space-3);
  font: var(--font-chip);
}

/* A phone-wide field is about three hundred pixels: the three controls keep one
   row there by giving up some of the air round them, the glyph buttons a
   little width, and the labelled ones some of their inner air. */
@container workspace (width <= 586px) {
  .graph-camera-strip {
    padding: var(--space-1);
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
