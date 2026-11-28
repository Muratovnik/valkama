/**
 * A pan holds the pointer on the field's pane until the button is let go.
 *
 * Without that the browser asks, on every move of a pointer that is panning, which of the
 * field's cards, frames and lines lies under it, and on a field of many hundred of them that
 * question takes a few milliseconds a move: as much as a frame has. A pointer held by the pane
 * is the pane's, so nothing is asked. It is taken only once the press is a drag: Vue Flow pans
 * it (the pane's `dragging`) and it has slipped further than a press may (`PRESS_SLOP`), so a
 * press that slips a pixel or two still lands on the frame or card it was made on. The browser
 * gives the pointer back when the button is let go, as it does with every held pointer.
 */
import type { MaybeRefOrGetter } from 'vue'
import { toValue } from 'vue'

import { useEventListener } from '@vueuse/core'

import { PRESS_SLOP } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

/** Vue Flow's pane, and the class it carries while a press pans it. */
const PANE = '.vue-flow__pane'
const PANNING = 'dragging'

export function useGraphPanCapture(field: MaybeRefOrGetter<HTMLElement | null>) {
  /** Where the pointer that is down went down, until it is let go. */
  let press: { id: number; x: number; y: number } | null = null

  const listen = { capture: true, passive: true }
  useEventListener(
    field,
    'pointerdown',
    (event: PointerEvent) => {
      press = { id: event.pointerId, x: event.clientX, y: event.clientY }
    },
    listen,
  )
  useEventListener(field, ['pointerup', 'pointercancel'], () => (press = null), listen)
  useEventListener(
    field,
    'pointermove',
    (event: PointerEvent) => {
      if (event.buttons === 0 || press?.id !== event.pointerId) return
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= PRESS_SLOP) return
      const pane = toValue(field)?.querySelector<HTMLElement>(PANE)
      if (!pane?.classList.contains(PANNING) || pane.hasPointerCapture(event.pointerId)) return
      try {
        pane.setPointerCapture(event.pointerId)
      } catch {
        // A pointer the browser no longer counts as pressed cannot be held: nothing to do.
      }
    },
    listen,
  )
}
