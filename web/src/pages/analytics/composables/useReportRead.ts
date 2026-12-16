import { shallowRef, watch } from 'vue'

import type { PeriodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

export type ReportRead<Answer, Progress = never> =
  | { status: 'failed' }
  | { status: 'loading'; progress?: Progress }
  | { status: 'no-period' }
  | (Answer & { failedAgain: boolean; readAt: string; refreshing: boolean; status: 'ready' })

/**
 * A report keeps its last answer while the next is read. A different key dims that
 * answer and drops it on failure, so it never stands under another view's name.
 * The key names the view, while each refresh takes fresh bounds for live periods.
 */
export function useReportRead<Answer extends object, Progress = never>(options: {
  bounds: () => PeriodBounds | null
  key: () => string
  load: (
    bounds: PeriodBounds,
    signal: AbortSignal,
    progress: (value: Progress) => void,
  ) => Promise<Answer | null>
}) {
  const read = shallowRef<ReportRead<Answer, Progress>>({ status: 'loading' })
  const anew = shallowRef(false)
  let shownFor: string | null = null
  let reading: AbortController | null = null

  function cancel() {
    reading?.abort()
    reading = null
  }

  async function refresh() {
    cancel()
    const bounds = options.bounds()
    if (!bounds) {
      read.value = { status: 'no-period' }
      shownFor = null
      anew.value = false
      return null
    }
    const controller = new AbortController()
    reading = controller
    const { signal } = controller
    const key = options.key()
    const held = read.value
    anew.value = held.status === 'ready' && shownFor !== key
    read.value = held.status === 'ready' ? { ...held, refreshing: true } : { status: 'loading' }
    try {
      const answer = await options.load(bounds, signal, (progress) => {
        if (!signal.aborted && read.value.status === 'loading')
          read.value = { status: 'loading', progress }
      })
      if (signal.aborted || !answer) return null
      anew.value = false
      read.value = {
        ...answer,
        status: 'ready',
        readAt: new Date().toISOString(),
        refreshing: false,
        failedAgain: false,
      }
      shownFor = key
      return true
    } catch {
      if (signal.aborted) return null
      anew.value = false
      if (held.status === 'ready' && shownFor === key)
        read.value = { ...held, refreshing: false, failedAgain: true }
      else {
        read.value = { status: 'failed' }
        shownFor = null
      }
      return false
    }
  }

  watch(
    options.key,
    (_, __, onCleanup) => {
      onCleanup(cancel)
      void refresh()
    },
    { immediate: true },
  )

  return { anew, read, refresh }
}
