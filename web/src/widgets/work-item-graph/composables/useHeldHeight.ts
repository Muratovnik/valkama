/**
 * The strip above the field keeps the height it had while the field is laid out anew.
 *
 * A new layout, such as the one a switch from the open work to all of it starts, clears the
 * field, and with it every word of the key that names what the field drew: the strip lost a
 * row, the field under it rose, and it fell back when the layout landed, seconds later on a
 * large space. Held at its last height until the layout lands, the strip moves the field at
 * most once, and not at all when the key says as much after as before. A first layout has
 * no height before it to keep.
 */
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useResizeObserver } from '@vueuse/core'

export function useHeldHeight(
  element: Readonly<Ref<HTMLElement | null>>,
  hold: Readonly<Ref<boolean>>,
) {
  /** The height the strip last had while nothing held it. */
  let last = 0
  useResizeObserver(element, ([entry]) => {
    if (!hold.value && entry) last = entry.borderBoxSize[0]?.blockSize ?? 0
  })
  const held = ref<number | null>(null)
  watch(hold, (holding) => {
    held.value = holding && last > 0 ? last : null
  })
  return computed(() => (held.value === null ? undefined : { minHeight: `${held.value}px` }))
}
