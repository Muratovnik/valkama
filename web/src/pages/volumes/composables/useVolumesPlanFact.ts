/**
 * How agents' estimates went, for the page's scope and filter of tasks: read on its own, since it
 * takes no period, so another period asks nothing. A read again keeps what is shown until its
 * answer lands; another scope or filter starts from the wait.
 */
import { computed, shallowRef } from 'vue'

import { usePeriodRead } from '@/widgets/period-bar/composables/usePeriodRead.ts'

import { readPlanFact } from '@/shared/api/planFactApi.ts'
import type { PlanFactComparison } from '@/shared/api/planFactApi.ts'
import { uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import type { VolumesTasks } from '@/shared/api/volumesReadApi.ts'

export function useVolumesPlanFact(tasks: () => VolumesTasks) {
  const state = shallowRef<PlatformUiState<PlanFactComparison>>(uiLoading())
  let shown = ''

  async function read(signal: AbortSignal) {
    const asked = tasks()
    const key = JSON.stringify(asked)
    if (key !== shown || state.value.status !== 'ready') state.value = uiLoading()
    shown = key
    try {
      const answer = await readPlanFact(asked, signal)
      if (signal.aborted) return null
      state.value = uiReady(answer)
      return true
    } catch {
      if (signal.aborted) return null
      state.value = uiError('volumes.planFact.failed')
      return false
    }
  }

  const { refresh } = usePeriodRead(tasks, read)
  return { state: computed(() => state.value), refresh }
}
