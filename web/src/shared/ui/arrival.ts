import { computed, shallowRef, watch } from 'vue'

import { pressedLast } from '@/shared/lib/pressFocus.ts'

/** Which way a part comes from as it opens (`motion.css`). */
export type Arrival = 'foot' | 'side' | 'still' | 'under'

/**
 * The `data-arrive` of a part that opens on request, bound to the part itself.
 *
 * A press of the pointer brings it in by the motion; a key brings it at once, since a reader on
 * the keys opens the same menu over and over and goes on before a motion would end. It is asked
 * once an opening: read again while the part stands, a key after a press would take the motion
 * away and the next press start it over. A part that is open as it is first drawn was opened by
 * no one, and comes with no motion, unless `mounted` says the press is what draws it.
 */
export function useArrival(open: () => boolean, from: Arrival, { mounted = false } = {}) {
  const pressed = shallowRef(false)
  watch(
    open,
    (is) => {
      if (is) pressed.value = pressedLast()
    },
    { flush: 'sync', immediate: mounted },
  )
  return computed(() => (pressed.value ? from : undefined))
}
