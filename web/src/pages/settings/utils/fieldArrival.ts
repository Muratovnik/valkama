import { onMounted, watch } from 'vue'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

/**
 * Gives the focus to the control Diagnostics sent the reader to, once it stands on the page.
 * A reader who moved somewhere else while its value was read keeps that focus.
 *
 * `standing` names what stands there now and is empty while nothing does, so the focus moves
 * on when a failed read's Retry gives way to the control.
 */
export function useFieldArrival(
  focused: () => boolean,
  standing: () => string,
  find: () => unknown,
) {
  const enteredFrom = typeof document === 'undefined' ? null : document.activeElement
  function arrive() {
    if (!focused() || !standing()) return
    if (!focusOnNothing() && document.activeElement !== enteredFrom) return
    const next = find()
    if (next instanceof HTMLElement) placeFocus(next)
  }
  // What an earlier visit read stands from the first frame, and nothing changes after it.
  onMounted(arrive)
  watch([focused, standing], arrive, { flush: 'post' })
}
