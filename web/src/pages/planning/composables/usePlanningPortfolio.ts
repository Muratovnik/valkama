import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { fetchPlatformPlanning } from '@/shared/api/platformPlanningApi.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import { uiDegraded, uiError, uiLoading } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'

/** Every space this workstation has, read once and again on a refresh. */
export function usePlanningPortfolio() {
  const { t } = useI18n()
  const state = ref<PlatformUiState<PlatformPlanningReady>>(uiLoading())
  let generation = 0
  /** Time of the last accepted directory response, preserved through retries. */
  let observedAt: string | null = null
  function invalidate() {
    generation += 1
  }
  /**
   * Read the directory. The first read starts from loading; a refresh of the one
   * on screen keeps what it shows — its spaces marked stale, or its empty
   * state — until the answer lands, and a refresh that fails keeps the
   * spaces with the failure said above them. It used to start every read
   * from loading, so each refresh replaced the whole directory with the
   * loading panel and built it again.
   */
  async function load() {
    const current = ++generation
    const held =
      observedAt !== null && 'payload' in state.value
        ? { payload: state.value.payload, at: observedAt }
        : null
    if (observedAt === null) state.value = uiLoading()
    else if (held) state.value = uiDegraded(held.payload, held.at)
    try {
      const payload = await fetchPlatformPlanning()
      if (current !== generation) return
      state.value = payload.state
      observedAt =
        payload.state.status === 'degraded' ? payload.state.observed_at : new Date().toISOString()
    } catch (error) {
      if (current !== generation) return
      const message = failureMessage(typedFailure(error))
      const reason = t(message.key, message.params ?? {})
      state.value = held ? uiDegraded(held.payload, held.at, reason) : uiError(reason)
    }
  }
  /** Read it for a person who asked: a read that did not land is an error to say. */
  async function refresh() {
    await load()
    if (!['empty', 'ready'].includes(state.value.status))
      throw new Error('Planning directory refresh failed')
  }
  onBeforeUnmount(invalidate)
  return { state, load, invalidate, refresh }
}
