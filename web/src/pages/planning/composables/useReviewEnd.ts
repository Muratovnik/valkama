import { nextTick, shallowRef, watch } from 'vue'

import { grantFocus } from '@/shared/lib/focusRight.ts'
import type { FocusRight } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

/**
 * Where focus goes once the last finding of a triage review is decided. Its card closes onto the
 * tile it was opened from, and the read that follows takes that tile away with the focus on it,
 * so the words that say nothing is left take the focus, unless the reader has moved it meanwhile.
 *
 * `empty` is that statement, while it is drawn; a change of `place` ends the wait for it.
 */
export function useReviewEnd(empty: () => HTMLElement | undefined, place: () => unknown) {
  const ended = shallowRef<FocusRight | null>(null)
  watch(place, () => {
    ended.value = null
  })
  watch(
    [ended, empty],
    async ([right, target]) => {
      if (!right || !target) return
      ended.value = null
      await nextTick()
      right.take(() => placeFocus(target))
    },
    { flush: 'post' },
  )
  return () => {
    ended.value = grantFocus()
  }
}
