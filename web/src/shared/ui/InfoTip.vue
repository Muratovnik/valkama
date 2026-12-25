<script lang="ts">
// Hover can linger until after another control is tapped. A document has one reading panel.
// A dialog a press keeps open has its own focus and dismissal rules.
const reading = new WeakMap<Document, () => void>()
</script>

<script setup lang="ts">
/**
 * The one sign of an explanation: a quiet «i» beside the words it explains. The pointer resting
 * on it or a press opens the explanation over the page, and a press pins it there. The sign
 * answers a finger past its glyph and changes nothing under the pointer: it is no command.
 *
 * Words that explain themselves draw their own trigger in the slot (`WhyWords`) and take the
 * pointer's part from it (`hover`).
 */
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/vue'
import { useTimeoutFn } from '@vueuse/core'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useArrival } from '@/shared/ui/arrival.ts'
import { leaveByTab } from '@/shared/ui/leaveByTab.ts'
import { dismissOnSuspension } from '@/shared/ui/overlayScope.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    /**
     * What the control is called: the default trigger's name, and the name of the
     * panel when it is a dialog.
     */
    label: string
    /**
     * Whether the control opens the panel now. Where it does not, the consumer
     * presses the control for its own action, and the control is no popup.
     */
    active?: boolean
    /**
     * The panel holds a control. It is then a dialog: a press that opens it, or keeps one the
     * pointer opened, puts focus in it, and Escape gives focus back to its control. A press on
     * what it holds keeps it as well.
     */
    interactive?: boolean
    /**
     * Where the panel opens while there is room: over its control, or under it where what the
     * reader came by stands right above, as a card's title does over its facts.
     */
    side?: 'bottom' | 'top'
  }>(),
  { active: true, interactive: false, side: 'top' },
)

const panelId = useId()
const isOpen = ref(false)
/**
 * The popup state of the control, given only while it opens the panel: an
 * absent attribute is `undefined`, so a control that does not open is no popup.
 */
const popup = computed(() =>
  props.active
    ? { controls: isOpen.value ? panelId : undefined, expanded: isOpen.value }
    : { controls: undefined, expanded: undefined },
)
const panelRole = computed(() => (props.interactive ? 'dialog' : 'tooltip'))
const panelName = computed(() => (props.interactive ? props.label : undefined))
const arrival = useArrival(() => isOpen.value, 'still')
/** The control that opened the panel; focus returns to it. */
const anchor = ref<HTMLElement | null>(null)
const root = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)

/** Opened by a press or a key, it stays until it is closed; the pointer's leaves with it. */
const pinned = ref(false)
/** How long it stays after the pointer leaves, for the pointer to reach it. */
const LINGER_MS = 300
const { start: leaveSoon, stop: stay } = useTimeoutFn(() => close(), LINGER_MS, {
  immediate: false,
})

/** Opens the panel from the control that asked, pins one the pointer opened, or closes it. */
function toggle(event?: Event) {
  if (isOpen.value && pinned.value) {
    close()
    return
  }
  keep()
  if (!isOpen.value) open(event)
}

/** Keeps an open panel past the pointer. A kept dialog is no reading panel another one replaces. */
function keep() {
  pinned.value = true
  if (props.interactive) release()
}

function open(event?: Event) {
  stay()
  anchor.value =
    (event?.currentTarget as HTMLElement | null | undefined) ??
    (document.activeElement as HTMLElement | null)
  const owner = root.value?.ownerDocument
  if (owner && !(props.interactive && pinned.value)) {
    reading.get(owner)?.()
    reading.set(owner, close)
  }
  isOpen.value = true
}

function release() {
  const owner = root.value?.ownerDocument
  if (owner && reading.get(owner) === close) reading.delete(owner)
}
onBeforeUnmount(release)

/** The pointer's part: a mouse resting on the control opens the panel, and may move onto it. */
const hover = {
  pointerenter: (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || !props.active) return
    stay()
    if (!isOpen.value) open(event)
  },
  pointerleave: (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && isOpen.value && !pinned.value) leaveSoon()
  },
}

/** Closes the panel; focus goes back to the control that opened it when asked. */
function close(restoreFocus = false) {
  stay()
  release()
  pinned.value = false
  isOpen.value = false
  if (restoreFocus) placeFocus(anchor.value)
}

dismissOnSuspension(
  () => isOpen.value,
  () => close(),
)

/**
 * Escape closes an open panel and returns focus to the control that opened it. A closed one
 * lets the key go on to the dialog or panel around it.
 */
function dismiss(event: KeyboardEvent) {
  if (!isOpen.value) return
  event.stopPropagation()
  close(true)
}

/**
 * Focus leaving both the control and its panel closes the panel. A control taken away under the
 * focus, as a question is once answered, is no leaving: the panel stays with what the answer came
 * to, and focus nobody took goes back to the control that opened it.
 */
async function closeWhenFocusLeaves(event: FocusEvent) {
  const { relatedTarget: next, target: left } = event
  if (next instanceof Node && (root.value?.contains(next) || panel.value?.contains(next))) return
  if (next === null && left instanceof Node) {
    await nextTick()
    if (!left.isConnected) {
      if (isOpen.value && focusOnNothing()) placeFocus(anchor.value)
      return
    }
  }
  close()
}

/**
 * Tab past the last control of the panel goes on from the control that opened it, since the
 * panel itself stands at the page's end; Shift+Tab from the first goes back to that control.
 */
function leavePanel(event: KeyboardEvent) {
  const stops = [
    ...(panel.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], [tabindex="0"]',
    ) ?? []),
  ]
  if (stops.length && document.activeElement !== stops.at(event.shiftKey ? 0 : -1)) return
  if (leaveByTab(event, anchor.value, close) && event.shiftKey) event.preventDefault()
}

/** The panel's distance from its control, and the margin it keeps from the viewport's edges. */
const GAP = 8
const GUTTER = 12

/**
 * Centred on its control on the side asked for (`side`), on the other where there is no room, and
 * kept inside the viewport on both axes. `autoUpdate` measures again when the window, a scrolled ancestor
 * or either box changes size.
 */
const { x, y } = useFloating(anchor, panel, {
  open: isOpen,
  placement: () => props.side,
  strategy: 'fixed',
  whileElementsMounted: autoUpdate,
  middleware: [
    offset(GAP),
    flip({ padding: GUTTER, crossAxis: false }),
    shift({ padding: GUTTER, crossAxis: true }),
  ],
})

const panelStyle = computed(() => ({
  left: `${Math.round(x.value)}px`,
  top: `${Math.round(y.value)}px`,
}))

watch(
  () => isOpen.value && pinned.value,
  async (kept) => {
    if (!kept) return
    await nextTick()
    // A dialog's first control takes focus, so the keyboard reaches it at once; a tooltip, and a
    // dialog the pointer only rests by, never do.
    const held = panel.value
    if (props.interactive && !held?.contains(document.activeElement))
      placeFocus(held?.querySelector('button'))
  },
)

defineExpose({ close })
</script>

<template>
  <!-- A wrapper watching focus leave its subtree and Escape leave the control or -->
  <!-- its panel. The panel is teleported, so it watches its own focus and keys. -->
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
  <span
    ref="root"
    class="info-tip"
    @focusout="closeWhenFocusLeaves"
    @keydown.esc="dismiss"
  >
    <slot
      name="trigger"
      :toggle="toggle"
      :popup="popup"
      :hover="hover"
    >
      <button
        type="button"
        class="info-tip-trigger reach reach-box"
        :aria-label="props.label"
        :aria-controls="popup.controls"
        :aria-expanded="popup.expanded"
        v-on="hover"
        @click="toggle"
      >
        <VIcon
          name="info"
          :size="16"
        />
      </button>
    </slot>
    <Teleport to="body">
      <!-- The panel's role is its kind: a dialog holds a control, a tooltip reads. Pinned open by -->
      <!-- a press, it is a popup over the page: no hint under it speaks (`underPopup`). -->
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
      <div
        v-if="isOpen"
        :id="panelId"
        ref="panel"
        class="info-tip-panel"
        :data-arrive="arrival"
        :role="panelRole"
        :aria-label="panelName"
        :style="panelStyle"
        data-popup-surface
        v-on="hover"
        @focusout="closeWhenFocusLeaves"
        @keydown.esc="dismiss"
        @keydown.tab="leavePanel"
        @pointerdown="keep"
      >
        <slot />
      </div>
    </Teleport>
  </span>
</template>

<style scoped>
.info-tip {
  position: relative;
  display: inline-flex;
  vertical-align: middle;
}

/* A glyph beside words, in a box no taller than their line needs: no ground of its own, at rest
   or under the pointer, since what answers it is the explanation. The box takes the glyph's own
   room in the line, so the gap a row gives is the gap seen: with the box's inset added to it the
   glyph stood 10 to 14px from its words, by the row. At the end of a row the inset stays: the box
   stood past the row's edge without it, and what the row lies in scrolled sideways by that much. */
.info-tip-trigger {
  display: inline-grid;
  place-items: center;
  inline-size: var(--size-control-inline);
  min-inline-size: 0;
  block-size: var(--size-control-inline);
  min-block-size: 0;
  padding: 0;
  margin-inline: calc(-1 * var(--space-1) - var(--space-half));
  border: 0;
  color: var(--color-text-muted);
  background: none;
  border-radius: var(--radius-control);
  cursor: help;

  .info-tip:last-child > & {
    margin-inline-end: 0;
  }
}

.info-tip-panel {
  position: fixed;
  z-index: 120;
  inline-size: min(20rem, calc(100vw - 2rem));
  padding: var(--space-3);
  border: 1px solid var(--color-tooltip-border);
  color: var(--color-tooltip-text);
  font: var(--font-detail);
  text-align: start;
  background: var(--color-tooltip-surface);
  border-radius: var(--radius-control);
  box-shadow: 0 12px 28px var(--color-shadow);
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
