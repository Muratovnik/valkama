import { shallowRef, watch } from 'vue'

import { focusOnNothing, grantFocus } from '@/shared/lib/focusRight.ts'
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
 * Where focus goes once the cards of a view have been gone through in a tab of their own. The view
 * gives focus back to the tile the first card was opened from, which is behind the reader by then,
 * and which a decision may have taken away.
 *
 * `returnToView` lands on the card the reader went on to (`visit`), and `endReview` on the words
 * that say nothing is left (`empty`) once the last finding is decided, unless the reader has moved
 * focus meanwhile. The words can be drawn before the card has closed: the view under a card in a
 * tab of its own is inert, and a focus asked for then is lost, so both wait. A change of `place`
 * ends the wait.
 */
export function useReviewEnd(
  view: {
    empty: () => HTMLElement | undefined
    returnToView: () => void
    workspace: () => HTMLElement | null
  },
  place: () => unknown,
) {
  const { empty, workspace } = view
  const ended = shallowRef<FocusRight | null>(null)
  const returning = shallowRef<FocusRight | null>(null)
  watch(place, () => {
    ended.value = null
    returning.value = null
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
  /** The keyboard walking the tab strip stays there; the place waits for the next return. */
  function land(right: FocusRight, root: HTMLElement) {
    returning.value = null
    if (!focusOnNothing() && !root.contains(document.activeElement)) return
    const words = empty()
    right.take(() => (words ? placeFocus(words) : view.returnToView()))
  }
  watch(
    returning,
    (right, _, onCleanup) => {
      const root = workspace()
      if (right && root) onCleanup(onceReachable(root, () => land(right, root)))
    },
    { flush: 'post' },
  )
  return {
    endReview: () => {
      ended.value = grantFocus()
    },
    returnToView: () => {
      returning.value = grantFocus()
    },
  }
}
