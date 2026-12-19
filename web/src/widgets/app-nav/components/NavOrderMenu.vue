<script setup lang="ts">
/**
 * Drag between data-nav-order peers only. Their data-nav-index counts even
 * conversations hidden by the preview. Commit through the same move as the menu.
 */
import { computed, nextTick, onBeforeUnmount } from 'vue'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  entries: readonly MenuEntry[]
  label: string
  size: 'default' | 'inline'
  drag?: { bucket: string; index: number; sequence: string; move: (to: number) => void }
}>()
const icon = computed(() => (props.drag ? 'grip-vertical' : 'more'))
const glyphSize = computed(() => (props.size === 'default' ? 20 : 16))
let press: PointerEvent | undefined
let target: HTMLElement | undefined
let moved = false
let sequence = ''

function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement))
    return
  moved = false
  if (!props.drag) return
  press = event
  sequence = props.drag.sequence
  event.currentTarget.setPointerCapture(event.pointerId)
  window.addEventListener('keydown', escape, true)
  window.addEventListener('blur', cancel)
}

function point(event: PointerEvent) {
  if (!press || event.pointerId !== press.pointerId) return
  const { clientX: x, clientY: y } = event
  if (!moved && Math.hypot(x - press.clientX, y - press.clientY) < 5) return
  moved = true
  target?.removeAttribute('data-nav-drop')
  const drag = props.drag
  target =
    drag && drag.sequence === sequence
      ? (document
          .elementFromPoint(x, y)
          ?.closest<HTMLElement>(`[data-nav-order="${drag.bucket}"]`) ?? undefined)
      : undefined
  if (!target || !drag) return
  const to = Number(target.dataset.navIndex)
  if (to !== drag.index) target.dataset.navDrop = to < drag.index ? 'before' : 'after'
}

function cancel() {
  target?.removeAttribute('data-nav-drop')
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
  if (press?.pointerId !== event.pointerId) return
  point(event)
  const button = event.currentTarget
  if (target && button instanceof HTMLElement) {
    props.drag?.move(Number(target.dataset.navIndex))
    void nextTick(() => placeFocus(button))
  }
  cancel()
}

function click(event: MouseEvent) {
  if (moved && event.detail) event.preventDefault()
}
</script>

<template>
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
</template>

<style scoped>
.order-grip {
  touch-action: none;
  cursor: grab;
  user-select: none;

  &:active {
    cursor: grabbing;
  }
}
</style>
