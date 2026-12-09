/**
 * One surface speaks at a time: the hint manager's (`hintManager.ts`) watch on what else takes
 * the reader. A surface claimed in `overlayStack` closes the hint, and so does a popup opening over
 * the hint's element (`underPopup`). A popup opens with no event the manager hears, from a key or
 * the page itself, so while a hint shows, what the page adds or opens is looked at. A hint the
 * pointer raised on a menu's button stayed up over the menu Enter opened under it.
 */
import { effectScope, watch } from 'vue'
import type { Ref } from 'vue'

import { overlayTop, underPopup } from '@/shared/ui/overlayStack.ts'

/** Closes the shown hint, with `close`, whenever another surface takes the reader; stops on abort. */
export function closeUnderPopups(
  shown: Readonly<Ref<{ readonly anchor: HTMLElement } | null>>,
  close: () => void,
  signal: AbortSignal,
) {
  const popups = new MutationObserver(() => {
    const now = shown.value
    if (now && underPopup(now.anchor)) close()
  })
  const scope = effectScope(true)
  scope.run(() => {
    watch(overlayTop, close)
    watch(shown, (now, before) => {
      if (now && !before)
        popups.observe(document.body, {
          attributeFilter: ['data-state'],
          childList: true,
          subtree: true,
        })
      else if (!now) popups.disconnect()
    })
  })
  signal.addEventListener('abort', () => {
    popups.disconnect()
    scope.stop()
  })
}
