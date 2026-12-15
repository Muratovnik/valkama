import { ref, watch } from 'vue'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import { referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'

interface ComposerHost {
  canOpen: () => boolean
  hidden: () => boolean
  notify: (reference: string) => void
  refresh: () => Promise<void>
  show: (reference: string) => void
  space: () => PlanningSpaceRef | undefined
}

/** Keep the form in its own tab even when the response outlives its place on screen. */
export function usePlanningComposer(host: ComposerHost) {
  const composerOpen = ref(false)
  let refreshOnReturn: PlanningSpaceRef | undefined

  function openComposer() {
    if (!host.canOpen()) return false
    composerOpen.value = true
    return true
  }

  function itemCreated(reference: string) {
    composerOpen.value = false
    const space = host.space()
    const here = space?.space_key === referenceSpaceKey(reference)
    if (host.hidden()) {
      if (here) refreshOnReturn = space
      host.notify(reference)
      return
    }
    if (here) void host.refresh()
    host.show(reference)
  }

  watch(host.hidden, (hidden) => {
    if (hidden || !refreshOnReturn) return
    const target = refreshOnReturn
    refreshOnReturn = undefined
    const space = host.space()
    if (space && sameSpace(space, target)) void host.refresh()
  })

  return { composerOpen, itemCreated, openComposer }
}
