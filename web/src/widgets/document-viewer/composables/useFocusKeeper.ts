import type { Ref } from 'vue'

/**
 * Keeps focus in the viewer when what held it goes. A new state takes controls and text
 * away under the reader — Refresh to a refusal or a deleted file, Back to a document with
 * nothing behind it, a new text in place of the old — and the browser then drops focus on
 * the page itself. Escape pressed there is the window's and not the viewer's: it asked to
 * close the card behind a document still open.
 *
 * It acts only on focus the viewer had and lost to nothing, so it takes it from nobody. A
 * move that would take focus from where the reader stands asks the viewer's `focusRight`.
 */
import { useEventListener, useMutationObserver } from '@vueuse/core'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'

export function useFocusKeeper(root: Ref<HTMLElement | null>, landing: () => void) {
  let held: Element | null = null
  const note = ({ target }: FocusEvent) => {
    held = target instanceof Element ? target : null
  }
  // Focus that left a control still there went where the reader sent it, not to nothing.
  const leave = ({ target }: FocusEvent) => {
    queueMicrotask(() => {
      if (held === target && held?.isConnected) held = null
    })
  }
  const lostToNothing = () => held !== null && !held.isConnected && focusOnNothing()
  useEventListener(root, 'focusin', note)
  useEventListener(root, 'focusout', leave)
  useMutationObserver(
    root,
    () => {
      if (!lostToNothing()) return
      held = null
      landing()
    },
    { childList: true, subtree: true },
  )
}
