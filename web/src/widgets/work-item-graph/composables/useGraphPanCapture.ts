/**
 * A pan holds the pointer on the field's pane until the button is let go.
 *
 * Without that the browser asks, on every move of a pointer that is panning, which of the
 * field's cards, frames and lines lies under it, and on a field of many hundred of them that
 * question takes a few milliseconds a move: as much as a frame has. A pointer held by the pane
 * is the pane's, so nothing is asked. It is taken only once Vue Flow has called the press a
 * pan (the pane's `dragging`), so a press that does not move still lands on the card or the
 * header it was made on, and the pointer is given back when the button is let go, as the
 * browser does with every held pointer.
 */
import type { MaybeRefOrGetter } from 'vue'
import { toValue } from 'vue'

import { useEventListener } from '@vueuse/core'

/** Vue Flow's pane, and the class it carries while a press pans it. */
const PANE = '.vue-flow__pane'
const PANNING = 'dragging'

export function useGraphPanCapture(field: MaybeRefOrGetter<HTMLElement | null>) {
  useEventListener(
    field,
    'pointermove',
    (event: PointerEvent) => {
      if (event.buttons === 0) return
      const pane = toValue(field)?.querySelector<HTMLElement>(PANE)
      if (!pane?.classList.contains(PANNING) || pane.hasPointerCapture(event.pointerId)) return
      try {
        pane.setPointerCapture(event.pointerId)
      } catch {
        // A pointer the browser no longer counts as pressed cannot be held: nothing to do.
      }
    },
    { capture: true, passive: true },
  )
}
