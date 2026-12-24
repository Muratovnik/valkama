<script setup lang="ts">
/**
 * Fields in a panel under the control that opened it: a dialog that holds nothing back, since the
 * page stays in reach beside it. The host draws it while it is open, right after the control in a
 * positioned box, so Tab goes from the control to the panel's fields and on to what follows them,
 * each part of a date a stop of its own. A panel carried to the document's end would have to send
 * Tab back from its last field, which a date's own stops do not tell apart from its first.
 *
 * Its first field takes focus as it opens. Escape and Enter close it and give focus back to the
 * control; a press or focus going elsewhere only closes it. A press on the control is the host's.
 */
import { computed, onMounted, toRef, useTemplateRef } from 'vue'

import { autoUpdate, offset, shift, useFloating } from '@floating-ui/vue'
import { useEventListener } from '@vueuse/core'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useArrival } from '@/shared/ui/arrival.ts'
import { dismissOnSuspension } from '@/shared/ui/overlayScope.ts'

const props = defineProps<{
  /** The control the panel stands under. */
  anchor: HTMLElement
  /** What the panel is called. */
  label: string
  /** The box it keeps within across the page. */
  room: HTMLElement
}>()
/** The panel to be closed, focus given back to the control where `back`. */
const emit = defineEmits<{ close: [back: boolean] }>()

const panel = useTemplateRef<HTMLElement>('panel')
onMounted(() => placeFocus(panel.value?.querySelector('input')))

const within = (target: EventTarget | null) =>
  target instanceof Node && (panel.value?.contains(target) || props.anchor.contains(target))
useEventListener(document, 'pointerdown', (event) => {
  if (!within(event.target)) emit('close', false)
})
/** Focus that goes nowhere, as when the window loses it, leaves the panel open. */
function leave(event: FocusEvent) {
  if (event.relatedTarget && !within(event.relatedTarget)) emit('close', false)
}
dismissOnSuspension(
  () => true,
  () => emit('close', false),
)

const { x, y } = useFloating(toRef(props, 'anchor'), panel, {
  placement: 'bottom-start',
  strategy: 'absolute',
  whileElementsMounted: autoUpdate,
  middleware: computed(() => [offset(4), shift({ boundary: props.room })]),
})
const place = computed(() => ({
  left: `${Math.round(x.value)}px`,
  top: `${Math.round(y.value)}px`,
}))
/** The host draws the panel by the press that asked for it. */
const arrival = useArrival(() => true, 'under', { mounted: true })
</script>

<template>
  <!-- The keys close the panel from any of its fields; the dialog is no control itself. -->
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
  <div
    ref="panel"
    class="popup-panel"
    role="dialog"
    :aria-label="label"
    :style="place"
    :data-arrive="arrival"
    data-popup-surface
    @focusout="leave"
    @keydown.enter.prevent="emit('close', true)"
    @keydown.esc.stop="emit('close', true)"
  >
    <slot />
  </div>
</template>

<style scoped>
.popup-panel {
  position: absolute;
  z-index: 1;
  inline-size: max-content;
  max-inline-size: 100%;
  padding: var(--space-3);
  border: 1px solid var(--color-rule-strong);
  color: var(--color-text);
  background: var(--color-surface);
  border-radius: var(--radius-control);
  box-shadow: 0 14px 34px var(--color-shadow);
}
</style>
