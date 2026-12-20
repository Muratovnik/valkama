import { onBeforeUpdate, onUpdated, useTemplateRef } from 'vue'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'

/**
 * A read can replace an action with a waiting message, a receipt can remove
 * a row without a wait. Check ownership at the render that removes it, so
 * moving elsewhere while the request runs always wins.
 */
export function useResultFocus(
  destination: (panel: HTMLElement, index: number) => HTMLElement | null,
) {
  const root = useTemplateRef<HTMLElement>('root')
  let held: Element | null = null
  let index = 0
  onBeforeUpdate(() => {
    const active = document.activeElement
    const panel = root.value
    held = active && panel?.contains(active) ? active : null
    if (held && panel) {
      const row = held.closest('li')
      index = row ? Array.from(panel.querySelectorAll('li')).indexOf(row) : 0
    }
  })
  onUpdated(() => {
    if (held && !held.isConnected && root.value && focusOnNothing()) {
      moveFocus(destination(root.value, index))
    }
    held = null
  })
  return root
}
