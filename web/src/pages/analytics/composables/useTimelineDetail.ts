/**
 * The part of a timeline the reader zoomed to, read again once they rest on it and laid into the
 * whole (`withDetail`). A part the read before still tells finely enough asks nothing, nor does a
 * timeline the whole read told in full. What is on show stands while a part is read, and stays,
 * coarser, when the read fails, which `failed` says.
 */
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useDebounceFn } from '@vueuse/core'

import {
  detailSpan,
  holdsDetail,
  isCoarse,
  withDetail,
} from '@/pages/analytics/utils/timelineDetail.ts'

import type { TimelineRead } from '@/shared/api/analyticsTimelineApi.ts'
import type { Span } from '@/shared/ui/timelineGeometry.ts'

/** How long a zoom or a move has to rest before the part it came to is read. */
const RESTED = 250

export function useTimelineDetail(
  whole: Readonly<Ref<TimelineRead | null>>,
  read: (span: Span, signal: AbortSignal) => Promise<TimelineRead>,
) {
  const part = shallowRef<{ read: TimelineRead; span: Span } | null>(null)
  const looked = shallowRef<Span | null>(null)
  const failed = ref(false)
  let controller: AbortController | null = null

  async function load() {
    const now = whole.value
    const shown = looked.value
    if (!now || !shown || !isCoarse(now)) return
    if (part.value && holdsDetail(part.value.span, shown)) return
    const span = detailSpan(shown, { start: Date.parse(now.from), end: Date.parse(now.to) })
    controller?.abort()
    const request = new AbortController()
    controller = request
    failed.value = false
    try {
      const answer = await read(span, request.signal)
      if (!request.signal.aborted) part.value = { read: answer, span }
    } catch {
      if (!request.signal.aborted) failed.value = true
    }
  }
  const rested = useDebounceFn(load, RESTED)

  /** The part on show moved; null for the whole. */
  function look(span: Span | null) {
    looked.value = span
    if (span) void rested()
    else failed.value = false
  }
  // Another read of the whole is of other work or of a later moment, so the part is read anew.
  watch(whole, () => {
    controller?.abort()
    part.value = null
    failed.value = false
    void load()
  })
  onScopeDispose(() => {
    rested.cancel()
    controller?.abort()
  })

  return {
    failed,
    look,
    retry: load,
    shown: computed(() =>
      whole.value && part.value
        ? withDetail(whole.value, part.value.read, part.value.span)
        : whole.value,
    ),
  }
}
