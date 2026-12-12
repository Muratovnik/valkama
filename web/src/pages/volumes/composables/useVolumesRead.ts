/**
 * The read of the Volumes page: one answer of `GET /api/planning/volumes` for the page's scope,
 * period and filter, held as one state the page's shared panel draws (`PlatformStatePanel`).
 *
 * Once something is drawn, a read again of the same view replaces it when its answer lands, so
 * nothing blinks; a read of another view keeps the last one drawn and dimmed (`pending`) until its
 * answer lands, so the last view is never shown as the current one. A read again that fails keeps
 * what is drawn and says it could not refresh; a first read that fails is the shared error panel
 * with its retry. A newer read stops an older one still under way.
 *
 * A scope with no work in it — no number above zero, no goal and nothing outside goals — is the
 * panel's empty state: «There is no work in this scope», unless a source was not read: then it may
 * hold work the read could not see, and the page draws its zeros under the words that say so.
 */
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { coverageIncomplete } from '@/shared/api/planningTarget.ts'
import { uiDegraded, uiEmpty, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { readVolumes } from '@/shared/api/volumesReadApi.ts'
import type { Volumes, VolumesQuery } from '@/shared/api/volumesReadApi.ts'

/** Whether a read holds work (a number, a goal, a task outside goals) or may: a source unread. */
function holdsWork(volumes: Volumes): boolean {
  const { categories, waiting_owner } = volumes.counts
  return (
    coverageIncomplete(volumes.coverage) ||
    categories.some((row) => row.tasks + (row.goals ?? 0) + (row.stages ?? 0) > 0) ||
    waiting_owner.count > 0 ||
    Boolean(volumes.counts.unattached_commits) ||
    volumes.goals.length > 0 ||
    volumes.outside.tasks > 0
  )
}

export function useVolumesRead(options: {
  /** What the read asks; null for a period that cannot be read yet. */
  query: () => VolumesQuery | null
  /** The view the read is of, its scope with it: a read again keeps it, another view does not. */
  view: () => unknown
}) {
  const state = shallowRef<PlatformUiState<Volumes>>(uiLoading())
  /** The last view is drawn, dimmed, while another view's answer is on its way. */
  const pending = ref(false)
  const reading = ref(false)
  let controller: AbortController | null = null
  let shownKey: string | null = null
  onScopeDispose(() => controller?.abort())

  const drawn = () => {
    const now = state.value
    return now.status === 'ready' || now.status === 'degraded' ? now.payload : null
  }

  async function read() {
    controller?.abort()
    const asked = new AbortController()
    controller = asked
    const wanted = options.query()
    if (wanted === null) {
      reading.value = false
      pending.value = false
      shownKey = null
      state.value = uiEmpty('volumes.incomplete')
      return null
    }
    const key = JSON.stringify(options.view())
    pending.value = drawn() !== null && key !== shownKey
    if (drawn() === null) state.value = uiLoading()
    reading.value = true
    try {
      const volumes = await readVolumes(wanted, asked.signal)
      if (asked.signal.aborted) return null
      pending.value = false
      shownKey = key
      state.value = holdsWork(volumes) ? uiReady(volumes) : uiEmpty('volumes.empty')
      return true
    } catch {
      if (asked.signal.aborted) return null
      pending.value = false
      const kept = key === shownKey ? drawn() : null
      state.value = kept
        ? uiDegraded(kept, new Date().toISOString(), 'volumes.refreshFailed')
        : uiError('volumes.failed')
      return false
    } finally {
      if (!asked.signal.aborted) reading.value = false
    }
  }

  watch(() => JSON.stringify(options.view()), read, { immediate: true })

  return {
    pending: computed(() => pending.value),
    reading: computed(() => reading.value),
    /** Read the view on show again. */
    refresh: read,
    state: computed(() => state.value),
  }
}
