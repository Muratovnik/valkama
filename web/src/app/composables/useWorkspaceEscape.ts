import type { Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import type { Entry } from '@/app/composables/workspaceEntry.ts'

import { isNoPlace } from '@/shared/lib/focusRight.ts'
import { overlayTop, popupOpen } from '@/shared/ui/overlayStack.ts'

/**
 * Escape belongs to the reader under focus. A selected reader also takes
 * the key from the strip, or when a disabled control has lost focus.
 * A drag, an open menu or a dialog takes the first Escape.
 */
export function useWorkspaceEscape(
  current: Readonly<Ref<Entry | undefined>>,
  close: (key: string) => void,
) {
  useEventListener(window, 'keydown', (event) => {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      event.isComposing ||
      overlayTop() !== null ||
      popupOpen()
    )
      return
    const target = event.target instanceof Element ? event.target : null
    const key = target?.closest<HTMLElement>('[data-workspace-reader]')?.dataset.workspaceReader
    const strip = target?.closest<HTMLElement>('[data-workspace-tabs]')
    if (key) close(key)
    else if (strip?.dataset.selectedReader) close(strip.dataset.selectedReader)
    else if (isNoPlace(target) && current.value && current.value.kind !== 'module')
      close(current.value.key)
  })
}
