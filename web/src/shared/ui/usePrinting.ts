/**
 * Whether the page is being printed. A printed page cannot scroll, so a list that draws only what
 * stands near its window draws all of it for the paper.
 */
import { shallowRef } from 'vue'

import { useEventListener } from '@vueuse/core'

export function usePrinting() {
  const printing = shallowRef(false)
  useEventListener(globalThis, 'beforeprint', () => {
    printing.value = true
  })
  useEventListener(globalThis, 'afterprint', () => {
    printing.value = false
  })
  return printing
}
