/** Every consumer remeasures on a font swap, even when its CSS font and box stay the same. */
import { shallowRef } from 'vue'

import { createSharedComposable, useEventListener } from '@vueuse/core'

export const useFontRevision = createSharedComposable(() => {
  const revision = shallowRef(0)
  useEventListener(
    () => (typeof document === 'undefined' ? undefined : document.fonts),
    'loadingdone',
    () => (revision.value += 1),
  )
  return revision
})
