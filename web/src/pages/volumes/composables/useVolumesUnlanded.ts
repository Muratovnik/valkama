/**
 * The closed cards whose code is not on the main branch, for the page's scope: read on its own,
 * since the server asks Git and the page's numbers do not wait for it. One read answers both the
 * number and its list. A read again keeps what is shown until its answer lands; another scope
 * starts from the wait.
 */
import { computed, ref, shallowRef } from 'vue'

import { usePeriodRead } from '@/widgets/period-bar/composables/usePeriodRead.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import { readUnlandedWork } from '@/shared/api/unlandedWorkApi.ts'
import type { UnlandedWork } from '@/shared/api/unlandedWorkApi.ts'

/** The number over the list: how many cards closed in the last thirty days, or why there is none
 * to show yet. */
export type UnlandedCount = number | 'failed' | 'reading'

export function useVolumesUnlanded(
  scope: () => { project: string | null; space: PlanningSpaceRef | null },
) {
  const state = shallowRef<PlatformUiState<UnlandedWork>>(uiLoading())
  const open = ref(false)
  let shown = ''

  async function read(signal: AbortSignal) {
    const { project, space } = scope()
    const key = JSON.stringify([space, project])
    if (key !== shown) open.value = false
    if (key !== shown || state.value.status !== 'ready') state.value = uiLoading()
    shown = key
    try {
      const work = await readUnlandedWork({ project, space: space?.space_key ?? null }, signal)
      if (signal.aborted) return null
      state.value = uiReady(work)
      return true
    } catch {
      if (signal.aborted) return null
      state.value = uiError('volumes.unlanded.failed')
      return false
    }
  }

  const { refresh } = usePeriodRead(scope, read)
  const count = computed<UnlandedCount>(() => {
    if (state.value.status === 'ready') return state.value.payload.recent
    return state.value.status === 'loading' ? 'reading' : 'failed'
  })
  /** How many open cards have all their code on the main branch, once the read says it. */
  const stillOpen = computed(() =>
    state.value.status === 'ready' ? state.value.payload.still_open.total : 0,
  )
  return { state, open, count, stillOpen, refresh }
}
