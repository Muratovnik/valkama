import { shallowRef, watch } from 'vue'

import { grantFocus } from '@/shared/lib/focusRight.ts'
import type { FocusRight } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

/** Calls `ready` in the first frame `target` can take focus; the answer calls that off. */
function onceReachable(target: HTMLElement, ready: () => void) {
  let frame = 0
  const observer = new MutationObserver(look)
  function look() {
    observer.disconnect()
    cancelAnimationFrame(frame)
    const hidden = target.closest('[inert]')
    if (hidden) observer.observe(hidden, { attributeFilter: ['inert'] })
    else frame = requestAnimationFrame(ready)
  }
  look()
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}

/**
 * Where focus goes once the last finding of a triage review is decided. Its card closes onto the
 * tile it was opened from, and the board takes that tile away with the focus on it, so the words
 * that say nothing is left take the focus, unless the reader has moved it meanwhile.
 *
 * `empty` is that statement, while it is drawn. It can be drawn before the card has closed: the
 * board under a card in a tab of its own is inert, and a focus asked for then is lost. A change
 * of `place` ends the wait.
 */
export function useReviewEnd(empty: () => HTMLElement | undefined, place: () => unknown) {
  const ended = shallowRef<FocusRight | null>(null)
  watch(place, () => {
    ended.value = null
  })
  watch(
    [ended, empty],
    ([right, target], _, onCleanup) => {
      if (!right || !target) return
      const callOff = onceReachable(target, () => {
        ended.value = null
        right.take(() => placeFocus(target))
      })
      onCleanup(callOff)
    },
    { flush: 'post' },
  )
  return () => {
    ended.value = grantFocus()
  }
}
