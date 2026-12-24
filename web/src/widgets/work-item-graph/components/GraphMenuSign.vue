<script setup lang="ts">
/**
 * The «…» at the corner of the card a mouse is over or the keyboard stands on, or of a goal's
 * header: the sign that the card has a menu, and a press that opens it.
 *
 * There is one for the whole field, drawn where the camera carries it: a card is one button and
 * holds no other, and a sign on every card would be a mark on each of several hundred. It
 * straddles the corner, so it covers no word, and stays one size on the screen at any zoom. The
 * keyboard has Shift+F10 and the menu key on the card itself, so the sign is no Tab stop.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useVueFlow } from '@vue-flow/core'

import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  box: Box
  /** Its menu is open. */
  expanded: boolean
  flowId: string
  reference: string
}>()
const emit = defineEmits<{ open: [sign: Element] }>()
const { t } = useI18n()
const { viewport } = useVueFlow(props.flowId)

/** At the box's end corner, and as large on the screen at any zoom. */
const place = computed(() => ({
  left: `${props.box.x + props.box.width}px`,
  top: `${props.box.y}px`,
  transform: `translate(-65%, -50%) scale(${1 / viewport.value.zoom})`,
}))

function press(event: MouseEvent) {
  if (event.currentTarget instanceof Element) emit('open', event.currentTarget)
}
</script>

<template>
  <button
    v-tooltip.name="t('graph.menu.of', { reference })"
    class="graph-menu-sign nopan"
    type="button"
    tabindex="-1"
    aria-haspopup="menu"
    :aria-expanded="expanded"
    :aria-label="t('graph.menu.of', { reference })"
    :style="place"
    data-graph-menu-sign
    @mousedown.prevent
    @click="press"
  >
    <VIcon
      name="more"
      :size="16"
    />
  </button>
</template>

<style scoped>
.graph-menu-sign {
  position: absolute;
  display: grid;
  place-items: center;
  width: var(--size-control-inline);
  height: var(--size-control-inline);
  padding: 0;
  border: 1px solid var(--color-rule-strong);
  color: var(--color-text-muted);
  background: var(--color-surface);
  border-radius: var(--radius-control);
  pointer-events: auto;
  cursor: pointer;

  &:hover,
  &[aria-expanded='true'] {
    color: var(--color-text);
    background: var(--color-surface-active);
  }
}
</style>
