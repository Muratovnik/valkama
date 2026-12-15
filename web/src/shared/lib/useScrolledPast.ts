import { ref } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useIntersectionObserver } from '@vueuse/core'

/**
 * Whether an element has gone past the top of the scroller it stands in.
 *
 * The end crosses once the element has gone. Its start crosses once the scroller
 * begins to clip it, so a replacement control can appear while the original is still
 * readable. An element below the fold has not crossed either edge. The browser
 * reports the crossing, so nothing runs per scrolled pixel.
 */
export function useScrolledPast(
  target: MaybeRefOrGetter<HTMLElement | null | undefined>,
  scroller: MaybeRefOrGetter<HTMLElement | null | undefined>,
  edge: 'start' | 'end' = 'end',
) {
  const past = ref(false)
  const fromStart = edge === 'start'
  useIntersectionObserver(
    target,
    (entries) => {
      const entry = entries.at(-1)
      if (!entry) return
      const top = entry.rootBounds?.top ?? 0
      past.value = fromStart
        ? entry.boundingClientRect.top < top
        : !entry.isIntersecting && entry.boundingClientRect.bottom <= top
    },
    { root: scroller, threshold: fromStart ? 1 : 0 },
  )
  return past
}
