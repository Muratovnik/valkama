import { ref } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useIntersectionObserver, useResizeObserver } from '@vueuse/core'

/**
 * Whether an element has gone past the top of the scroller it stands in.
 *
 * The end crosses once the element has gone. Its start crosses once the scroller
 * begins to clip it, so a replacement control can appear while the original is still
 * readable. An element below the fold has not crossed either edge. The browser
 * reports the crossing, so nothing runs per scrolled pixel.
 *
 * A box hidden when the browser measures it has no place, and a hidden box reads like
 * one wholly scrolled away. Shown again where it is already scrolled away, it crosses
 * no threshold and nothing would report it. So a hidden box leaves the answer as it
 * was, and once the box has a size the observer starts over and measures it again.
 */
export function useScrolledPast(
  target: MaybeRefOrGetter<HTMLElement | null | undefined>,
  scroller: MaybeRefOrGetter<HTMLElement | null | undefined>,
  edge: 'start' | 'end' = 'end',
) {
  const past = ref(false)
  const fromStart = edge === 'start'
  let unplaced = false
  const { pause, resume } = useIntersectionObserver(
    target,
    (entries) => {
      const entry = entries.at(-1)
      if (!entry) return
      const root = entry.rootBounds
      const box = entry.boundingClientRect
      unplaced = !root || root.height === 0 || (box.width === 0 && box.height === 0)
      if (unplaced || !root) return
      past.value = fromStart ? box.top < root.top : !entry.isIntersecting && box.bottom <= root.top
    },
    { root: scroller, threshold: fromStart ? 1 : 0 },
  )
  useResizeObserver(target, () => {
    if (!unplaced) return
    pause()
    resume()
  })
  return past
}
