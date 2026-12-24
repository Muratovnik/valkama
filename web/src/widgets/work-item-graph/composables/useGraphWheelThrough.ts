/**
 * A wheel over a hint that stands over the field zooms the field.
 *
 * A zoom moves the field under a pointer that stands still, so a header or a card comes to
 * rest under it and raises its hint there. The hint is drawn over the page rather than in the
 * field, and it took every turn of the wheel after that: the zoom stopped half way. A hint
 * holds nothing to scroll, so a turn over one is handed to the field where the field is the
 * next thing under it, and left alone where something else is, as a drawer over the field.
 */
import type { MaybeRefOrGetter } from 'vue'
import { toValue } from 'vue'

import { useEventListener } from '@vueuse/core'

/** The surface of any hint, as the page's hint manager marks it. */
const HINT = '[data-hint-surface]'

/** Hand a turn of the wheel to the drawing Vue Flow zooms inside `field`, instead of the page. */
export function handWheel(field: ParentNode | null | undefined, event: WheelEvent) {
  const drawing = field?.querySelector('.vue-flow__viewport')
  if (!drawing) return
  event.preventDefault()
  drawing.dispatchEvent(new WheelEvent(event.type, event))
}

export function useGraphWheelThrough(field: MaybeRefOrGetter<HTMLElement | null>) {
  useEventListener(
    document,
    'wheel',
    (event: WheelEvent) => {
      const hint = event.target instanceof Element ? event.target.closest(HINT) : null
      if (!hint) return
      const under = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((element) => !element.closest(HINT))
      const flow = toValue(field)?.querySelector('.vue-flow')
      if (under && flow?.contains(under)) handWheel(flow, event)
    },
    { passive: false },
  )
}
