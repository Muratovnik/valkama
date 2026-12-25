<script setup lang="ts">
/**
 * The handle carries its data-order-row, even for an expanded section. Only
 * data-order-scope peers accept the drop. Their data-order-index counts hidden
 * entries too. The menu and the drag commit through the same move.
 * data-order-drop marks the receiving peer. data-order-ghost carries a copy
 * of the row outside its list, so scrolling never clips or moves it.
 * Where the row itself moves by its keys (`ORDER_KEYS`), the grip is `keyed`: no stop of Tab's,
 * and its menu opens from the row as well, by the right button, the menu key or Shift+F10. With a
 * stop at each grip, Tab took two presses for each section on its way through a rail of nineteen.
 */
import { computed, nextTick, onBeforeUnmount, shallowRef, useTemplateRef } from 'vue'

import { useEventListener } from '@vueuse/core'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { scrollBox } from '@/shared/lib/scrollBox.ts'
import { ghostPosition, markDragGhost } from '@/shared/ui/dragGhost.ts'
import type { MenuEntry, MenuPlace } from '@/shared/ui/menuEntries.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  entries: readonly MenuEntry[]
  label: string
  size: 'default' | 'inline' | 'compact'
  drag?: { bucket: string; index: number; sequence: string; move: (to: number) => void }
  keyed?: boolean
}>()
const menu = useTemplateRef<HTMLElement>('menu')
/** Where the row asked for the menu, while it is open. */
const asked = shallowRef<MenuPlace | null>(null)
const tabStop = computed(() => (props.keyed ? -1 : undefined))
useEventListener(
  () => (props.keyed ? menu.value?.closest<HTMLElement>('[data-order-row]') : null),
  'contextmenu',
  (event: MouseEvent) => {
    const from = event.target instanceof Element ? event.target : null
    const entry = from?.closest<HTMLElement>('[aria-keyshortcuts]')
    // A row can hold a list of rows of its own, whose menus are theirs.
    if (!entry || entry.closest('[data-order-row]') !== event.currentTarget) return
    event.preventDefault()
    const box =
      event.button < 0
        ? entry.getBoundingClientRect()
        : new DOMRect(event.clientX, event.clientY, 0, 0)
    asked.value = { getBoundingClientRect: () => box, returnTo: () => entry }
  },
)
const touch = computed(() => props.size === 'default')
/** A finger opens the menu first, so at its size the button reads as one, though it drags too. */
const icon = computed(() => (props.drag && !touch.value ? 'grip-vertical' : 'more'))
const glyphSize = computed(() => (touch.value ? 20 : 16))
let press:
  | {
      box: DOMRect
      origin: { pointerId: number; x: number; y: number }
      row: HTMLElement
      scope: string
      scroll: HTMLElement | null
      sequence: string
    }
  | undefined
let target: HTMLElement | undefined
let ghost: HTMLElement | undefined
let scrolling = 0
let moved = false

function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement))
    return
  if (press) return
  moved = false
  const row = event.currentTarget.closest<HTMLElement>('[data-order-row]')
  if (!props.drag || !row) return
  press = {
    origin: { pointerId: event.pointerId, x: event.clientX, y: event.clientY },
    row,
    box: row.getBoundingClientRect(),
    scope: props.drag.bucket,
    sequence: props.drag.sequence,
    scroll: scrollBox(row, true),
  }
  event.currentTarget.setPointerCapture(event.pointerId)
  window.addEventListener('keydown', escape, true)
  window.addEventListener('blur', cancel)
}

function autoScroll(box: HTMLElement, event: PointerEvent) {
  const { top, right, bottom, left } = box.getBoundingClientRect()
  const { clientX: x, clientY: y } = event
  if (x < left || x >= right || y < top || y >= bottom) return
  let step = 0
  if (y < top + 32) step = -12
  else if (y > bottom - 32) step = 12
  if (!step) return
  scrolling = requestAnimationFrame(() => {
    const before = box.scrollTop
    box.scrollTop += step
    if (box.scrollTop !== before) point(event)
  })
}

function carry(row: HTMLElement, box: DOMRect) {
  const copy = document.createElement('div')
  copy.dataset.orderGhost = ''
  // The list can set local sizes, including the space label and fold height.
  // Keep the list's overrides when the copy leaves it to float above the page.
  const list = getComputedStyle(row.parentElement ?? row)
  const body = getComputedStyle(document.body)
  for (const name of Array.from(list)) {
    if (!name.startsWith('--')) continue
    const value = list.getPropertyValue(name)
    if (value !== body.getPropertyValue(name)) copy.style.setProperty(name, value)
  }
  copy.style.width = `${box.width}px`
  copy.style.height = `${box.height}px`
  copy.append(row.cloneNode(true))
  markDragGhost(copy)
  document.body.append(copy)
  return copy
}

function point(event: PointerEvent) {
  if (!press || event.pointerId !== press.origin.pointerId) return
  cancelAnimationFrame(scrolling)
  const { row, origin, scroll, scope, sequence, box } = press
  const { clientX: x, clientY: y } = event
  if (!moved && Math.hypot(x - origin.x, y - origin.y) < 5) return
  moved = true
  const drag = props.drag
  if (!drag || drag.sequence !== sequence || drag.bucket !== scope || !row.isConnected) {
    cancel()
    return
  }
  ghost ??= carry(row, box)
  const position = ghostPosition(box, origin, event)
  ghost.style.transform = `translate(${position.x}px, ${position.y}px)`
  const peer = document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>(`[data-order-scope="${scope}"]`)
  if (target !== peer) {
    target?.removeAttribute('data-order-drop')
    target = peer && Number(peer.dataset.orderIndex) !== drag.index ? peer : undefined
    if (target) target.dataset.orderDrop = ''
  }
  if (scroll) autoScroll(scroll, event)
}

function cancel() {
  cancelAnimationFrame(scrolling)
  ghost?.remove()
  ghost = undefined
  target?.removeAttribute('data-order-drop')
  target = undefined
  press = undefined
  window.removeEventListener('keydown', escape, true)
  window.removeEventListener('blur', cancel)
}
onBeforeUnmount(cancel)

function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  moved = true
  cancel()
}

function finish(event: PointerEvent) {
  if (press?.origin.pointerId !== event.pointerId) return
  point(event)
  const button = event.currentTarget
  if (target && button instanceof HTMLElement) {
    props.drag?.move(Number(target.dataset.orderIndex))
    void nextTick(() => placeFocus(button))
  }
  cancel()
}

function click(event: MouseEvent) {
  if (moved && event.detail) event.preventDefault()
}
</script>

<template>
  <span
    ref="menu"
    class="order-menu"
  >
    <VMenu
      :entries="entries"
      :label="label"
    >
      <template #trigger>
        <VButton
          v-tooltip.name="label"
          variant="ghost"
          :size="size"
          :aria-label="label"
          :tabindex="tabStop"
          :class="{ 'order-grip': drag }"
          icon
          @pointerdown="start"
          @pointermove="point"
          @pointerup="finish"
          @lostpointercapture="cancel"
          @pointercancel="cancel"
          @click.capture="click"
        >
          <VIcon
            :name="icon"
            :size="glyphSize"
          />
        </VButton>
      </template>
    </VMenu>
    <VMenu
      v-if="asked"
      :at="asked"
      :entries="entries"
      :label="label"
      open
      @close="asked = null"
    />
  </span>
</template>

<style scoped>
.order-menu {
  display: flex;
  flex: none;
}

.order-grip {
  touch-action: none;
  cursor: grab;
  user-select: none;

  &:active {
    cursor: grabbing;
  }
}
</style>
